-- 0013: unified booking engine. One set of rules for web, WhatsApp, voice and staff.
-- Holds block a vehicle for a short time. AI/channel bookings are created DRAFT and become CONFIRMED only through engine_confirm_booking (verified payment or owner approval).
alter table business_settings add column if not exists hold_minutes int not null default 15;
alter table business_settings drop constraint if exists bs_hold_chk;
alter table business_settings add constraint bs_hold_chk check (hold_minutes between 5 and 60);
alter table bookings add column if not exists source text not null default 'STAFF', add column if not exists utm jsonb, add column if not exists hold_id uuid;
alter table bookings drop constraint if exists bookings_source_chk;
alter table bookings add constraint bookings_source_chk check (source in ('STAFF','WEB','WHATSAPP','VOICE','PORTAL'));

create table booking_holds (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses on delete cascade,
  vehicle_id uuid not null, start_at timestamptz not null, end_at timestamptz not null,
  source text not null check (source in ('WEB','WHATSAPP','VOICE','PORTAL','STAFF')),
  status text not null default 'ACTIVE' check (status in ('ACTIVE','CONVERTED','EXPIRED','RELEASED')),
  booking_id uuid, expires_at timestamptz not null, created_at timestamptz not null default now(),
  period tstzrange generated always as (tstzrange(start_at, end_at, '[)')) stored,
  check (end_at > start_at),
  foreign key (vehicle_id, business_id) references vehicles (id, business_id),
  constraint no_overlapping_holds exclude using gist (vehicle_id with =, period with &&) where (status = 'ACTIVE')
);
create index on booking_holds (business_id, status, expires_at);
alter table booking_holds enable row level security;
create policy holds_read on booking_holds for select using (business_id = current_business_id());

create table booking_approvals (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses on delete cascade,
  booking_id uuid not null references bookings on delete cascade,
  channel text not null, note text, status text not null default 'PENDING' check (status in ('PENDING','APPROVED','REJECTED')),
  requested_at timestamptz not null default now(), decided_by uuid, decided_at timestamptz
);
create unique index booking_approvals_one_pending on booking_approvals (booking_id) where status = 'PENDING';
alter table booking_approvals enable row level security;
create policy approvals_read on booking_approvals for select using (business_id = current_business_id());

-- service context: channels have no JWT. Staff context uses the JWT. Anon can never reach the engine.
create or replace function _biz() returns uuid language plpgsql stable security definer set search_path=public as $$
declare b uuid; begin
  b := current_business_id();
  if b is null and auth.uid() is null then b := nullif(current_setting('rentalos.biz', true), '')::uuid; end if;
  if b is null then raise exception 'NOT_AUTHORIZED: no business membership' using errcode='42501'; end if;
  return b; end $$;
create or replace function _engine_enter(p_biz uuid) returns void language plpgsql security definer set search_path=public as $$
begin
  if p_biz is null or not exists (select 1 from businesses where id = p_biz) then raise exception 'NOT_FOUND: business'; end if;
  if auth.uid() is not null then
    if current_business_id() is distinct from p_biz then raise exception 'NOT_AUTHORIZED: wrong business' using errcode='42501'; end if;
  elsif session_user = 'anon' or current_user = 'anon' then raise exception 'NOT_AUTHORIZED' using errcode='42501';
  else perform set_config('rentalos.biz', p_biz::text, true); end if;
  if exists (select 1 from business_settings where business_id = p_biz and status = 'SUSPENDED') then raise exception 'FORBIDDEN: this shop is suspended' using errcode='42501'; end if;
end $$;

-- holds never block the booking they belong to; they do block everyone else
create or replace function _bookings_respect_holds() returns trigger language plpgsql security definer set search_path=public as $$
declare mins int;
begin
  if new.status in ('CONFIRMED','ACTIVE','OVERDUE') and (tg_op = 'INSERT' or old.status is distinct from new.status) then
    select ceil(extract(epoch from (min(h.expires_at) - now())) / 60) into mins from booking_holds h
      where h.vehicle_id = new.vehicle_id and h.status = 'ACTIVE' and h.expires_at > now() and h.period && tstzrange(new.start_at, new.expected_return_at, '[)')
        and h.id is distinct from new.hold_id and h.booking_id is distinct from new.id;
    if mins is not null then raise exception 'VEHICLE_NOT_AVAILABLE: this vehicle is on hold for another customer for about % more minute(s)', greatest(mins,1) using errcode='23514'; end if;
  end if; return new; end $$;
drop trigger if exists bookings_holds_guard on bookings;
create trigger bookings_holds_guard before insert or update of status on bookings for each row execute function _bookings_respect_holds();

create or replace function _expire_holds(p_biz uuid) returns void language sql security definer set search_path=public as $$
  update booking_holds set status = 'EXPIRED' where business_id = p_biz and status = 'ACTIVE' and expires_at <= now() $$;

-- tools ---------------------------------------------------------------------
create or replace function engine_get_business_info(p_biz uuid) returns jsonb language plpgsql security definer set search_path=public as $$
declare r jsonb; begin perform _engine_enter(p_biz);
  select jsonb_build_object('name', display_name, 'phone', phone, 'whatsapp', whatsapp_number, 'address', address, 'timezone', timezone, 'currency', currency, 'tagline', tagline)
  into r from business_settings where business_id = p_biz; return r; end $$;

create or replace function engine_get_rental_policy(p_biz uuid) returns jsonb language plpgsql security definer set search_path=public as $$
declare r jsonb; begin perform _engine_enter(p_biz);
  select jsonb_build_object('terms', terms, 'late_grace_minutes', late_grace_minutes, 'late_fee_multiplier_bps', late_fee_multiplier_bps,
    'hold_minutes', hold_minutes, 'deposit_note', 'Deposit is per vehicle and refundable after the return inspection.',
    'cancellation_note', 'Cancellation is a request that the shop approves.', 'confirmation_note', 'A booking is confirmed only after the shop approves it or payment is verified.')
  into r from business_settings where business_id = p_biz; return r; end $$;

create or replace function engine_check_availability(p_biz uuid, p_vehicle uuid, p_start timestamptz, p_end timestamptz) returns jsonb
language plpgsql security definer set search_path=public as $$
declare v vehicles; begin perform _engine_enter(p_biz); perform _expire_holds(p_biz);
  if p_end <= p_start then return jsonb_build_object('available', false, 'reason', 'INVALID_DATES'); end if;
  select * into v from vehicles where id = p_vehicle and business_id = p_biz;
  if not found then return jsonb_build_object('available', false, 'reason', 'NOT_FOUND'); end if;
  if v.status in ('MAINTENANCE','INACTIVE') then return jsonb_build_object('available', false, 'reason', 'VEHICLE_' || v.status); end if;
  if exists (select 1 from bookings b where b.vehicle_id = p_vehicle and b.status in ('CONFIRMED','ACTIVE','OVERDUE') and b.period && tstzrange(p_start, p_end, '[)')) then
    return jsonb_build_object('available', false, 'reason', 'BOOKED'); end if;
  if p_start < now() and exists (select 1 from bookings x where x.vehicle_id = p_vehicle and x.status in ('ACTIVE','OVERDUE')) then
    return jsonb_build_object('available', false, 'reason', 'OUT_ON_RENTAL'); end if;
  if exists (select 1 from booking_holds h where h.vehicle_id = p_vehicle and h.status = 'ACTIVE' and h.expires_at > now() and h.period && tstzrange(p_start, p_end, '[)')) then
    return jsonb_build_object('available', false, 'reason', 'ON_HOLD'); end if;
  return jsonb_build_object('available', true, 'reason', 'OK'); end $$;

create or replace function engine_calculate_price(p_biz uuid, p_vehicle uuid, p_start timestamptz, p_end timestamptz) returns jsonb
language plpgsql security definer set search_path=public as $$
declare v vehicles; amt bigint; begin perform _engine_enter(p_biz);
  select * into v from vehicles where id = p_vehicle and business_id = p_biz; if not found then raise exception 'NOT_FOUND: vehicle'; end if;
  amt := calc_rental_amount(v.rate_hour, v.rate_day, v.rate_week, p_start, p_end);
  return jsonb_build_object('rental_paise', amt, 'deposit_paise', v.deposit, 'total_due_paise', amt + v.deposit, 'currency', 'INR', 'discount_paise', 0); end $$;

create or replace function engine_search_vehicles(p_biz uuid, p_start timestamptz, p_end timestamptz, p_category text default null, p_limit int default 10)
returns table(vehicle_id uuid, name text, brand text, model text, category text, rental_paise bigint, deposit_paise bigint)
language plpgsql security definer set search_path=public as $$
begin perform _engine_enter(p_biz); perform _expire_holds(p_biz);
  return query select v.id, v.name, v.brand, v.model, v.category::text, calc_rental_amount(v.rate_hour, v.rate_day, v.rate_week, p_start, p_end), v.deposit
  from vehicles v where v.business_id = p_biz and (p_category is null or v.category::text = upper(p_category))
    and (engine_check_availability(p_biz, v.id, p_start, p_end)->>'available')::boolean order by 6 limit least(greatest(p_limit,1),25);
end $$;

create or replace function engine_get_vehicle_details(p_biz uuid, p_vehicle uuid) returns jsonb language plpgsql security definer set search_path=public as $$
declare r jsonb; begin perform _engine_enter(p_biz);
  select jsonb_build_object('vehicle_id', id, 'name', name, 'brand', brand, 'model', model, 'category', category, 'description', description,
    'rate_hour_paise', rate_hour, 'rate_day_paise', rate_day, 'rate_week_paise', rate_week, 'deposit_paise', deposit)
  into r from vehicles where id = p_vehicle and business_id = p_biz and status <> 'INACTIVE';
  if r is null then raise exception 'NOT_FOUND: vehicle'; end if; return r; end $$;

create or replace function engine_create_hold(p_biz uuid, p_vehicle uuid, p_start timestamptz, p_end timestamptz, p_source text) returns booking_holds
language plpgsql security definer set search_path=public as $$
declare a jsonb; h booking_holds; mins int; begin perform _engine_enter(p_biz); perform _expire_holds(p_biz);
  if p_start < now() - interval '5 minutes' then raise exception 'VALIDATION: start time is in the past'; end if;
  if p_end - p_start > interval '60 days' then raise exception 'VALIDATION: rentals longer than 60 days need the shop'; end if;
  perform 1 from vehicles where id = p_vehicle and business_id = p_biz for update;
  a := engine_check_availability(p_biz, p_vehicle, p_start, p_end);
  if not (a->>'available')::boolean then raise exception 'VEHICLE_NOT_AVAILABLE: not available (%)', a->>'reason' using errcode='23514'; end if;
  select hold_minutes into mins from business_settings where business_id = p_biz;
  begin insert into booking_holds(business_id, vehicle_id, start_at, end_at, source, expires_at) values (p_biz, p_vehicle, p_start, p_end, p_source, now() + make_interval(mins => mins)) returning * into h;
  exception when exclusion_violation then raise exception 'VEHICLE_NOT_AVAILABLE: not available (ON_HOLD)' using errcode='23P01'; end;
  return h; end $$;

create or replace function engine_release_hold(p_biz uuid, p_hold uuid) returns void language plpgsql security definer set search_path=public as $$
begin perform _engine_enter(p_biz);
  update booking_holds set status = 'RELEASED' where id = p_hold and business_id = p_biz and status = 'ACTIVE' and booking_id is null;
  if not found then raise exception 'NOT_FOUND: no active hold to release'; end if; end $$;

-- turns a hold into a DRAFT booking (not confirmed). The hold keeps blocking the vehicle for the payment window.
create or replace function engine_create_booking(p_biz uuid, p_hold uuid, p_name text, p_phone text, p_source text, p_utm jsonb default null) returns bookings
language plpgsql security definer set search_path=public as $$
declare h booking_holds; c customers; bk bookings; ph text := regexp_replace(coalesce(p_phone,''), '[^0-9+]', '', 'g'); mins int; begin
  perform _engine_enter(p_biz); perform _expire_holds(p_biz);
  if length(trim(coalesce(p_name,''))) < 2 or length(ph) < 8 or length(ph) > 15 then raise exception 'VALIDATION: name and a valid phone are required'; end if;
  if p_source not in ('WEB','WHATSAPP','VOICE','PORTAL','STAFF') then raise exception 'VALIDATION: bad source'; end if;
  select * into h from booking_holds where id = p_hold and business_id = p_biz for update;
  if not found then raise exception 'NOT_FOUND: hold'; end if;
  if h.status <> 'ACTIVE' or h.expires_at <= now() then raise exception 'INVALID_STATE: this hold has expired, please check availability again'; end if;
  if h.booking_id is not null then raise exception 'INVALID_STATE: this hold already has a booking'; end if;
  select * into c from customers where business_id = p_biz and phone = ph limit 1;
  if not found then insert into customers(business_id, full_name, phone) values (p_biz, left(trim(p_name),120), ph) returning * into c; end if;
  bk := create_booking(c.id, h.vehicle_id, h.start_at, h.end_at, 'Channel booking, awaiting approval or payment', false);
  update bookings set source = p_source, utm = p_utm, hold_id = h.id where id = bk.id returning * into bk;
  select hold_minutes into mins from business_settings where business_id = p_biz;
  update booking_holds set booking_id = bk.id, expires_at = now() + make_interval(mins => greatest(mins, 15)) where id = h.id;
  return bk; end $$;

create or replace function engine_request_owner_approval(p_biz uuid, p_booking uuid, p_note text default null) returns uuid
language plpgsql security definer set search_path=public as $$
declare bk bookings; aid uuid; begin perform _engine_enter(p_biz);
  select * into bk from bookings where bookings.id = p_booking and bookings.business_id = p_biz; if not found then raise exception 'NOT_FOUND: booking'; end if;
  if bk.status <> 'DRAFT' then raise exception 'INVALID_STATE: only DRAFT bookings need approval'; end if;
  insert into booking_approvals(business_id, booking_id, channel, note) values (p_biz, p_booking, bk.source, left(p_note,300)) returning booking_approvals.id into aid;
  insert into notifications(business_id, template, channel, recipient, booking_id, payload, body, dedupe_key, status)
  values (p_biz, 'APPROVAL_NEEDED', 'IN_APP', null, p_booking, jsonb_build_object('approval_id', aid), 'Booking ' || bk.reference || ' from ' || bk.source || ' needs your approval.', 'appr:' || aid, 'PENDING_CONFIG');
  return aid; end $$;

-- confirmation basis: OWNER_APPROVED (decide) or PAYMENT_VERIFIED (called by the verified payment flow, service side only)
create or replace function _engine_confirm(p_biz uuid, p_booking uuid, p_basis text) returns bookings language plpgsql security definer set search_path=public as $$
declare bk bookings; begin
  select * into bk from bookings where id = p_booking and business_id = p_biz for update; if not found then raise exception 'NOT_FOUND: booking'; end if;
  if bk.status = 'CONFIRMED' then return bk; end if;
  if bk.status <> 'DRAFT' then raise exception 'INVALID_STATE: booking is %', bk.status; end if;
  update booking_holds set status = 'CONVERTED' where id = bk.hold_id and status = 'ACTIVE';
  bk := confirm_booking(p_booking);
  insert into booking_status_history(business_id, booking_id, from_status, to_status, changed_by, reason) values (p_biz, p_booking, 'DRAFT', 'CONFIRMED', auth.uid(), p_basis);
  return bk; end $$;
create or replace function engine_confirm_booking(p_biz uuid, p_booking uuid, p_basis text) returns bookings language plpgsql security definer set search_path=public as $$
begin perform _engine_enter(p_biz);
  if p_basis = 'PAYMENT_VERIFIED' then
    if auth.uid() is not null then raise exception 'FORBIDDEN: payment confirmation is service side only' using errcode='42501'; end if;
    if not exists (select 1 from ledger_entries l where l.booking_id = p_booking and l.business_id = p_biz and l.type in ('ADVANCE','RENTAL_PAYMENT','DEPOSIT_IN')) then
      raise exception 'INVALID_STATE: no verified payment recorded for this booking'; end if;
  elsif p_basis = 'OWNER_APPROVED' then
    if auth.uid() is null or not is_ops() then raise exception 'FORBIDDEN: owner or manager approval required' using errcode='42501'; end if;
  else raise exception 'VALIDATION: unknown confirmation basis'; end if;
  return _engine_confirm(p_biz, p_booking, p_basis); end $$;

create or replace function decide_booking_approval(p_id uuid, p_approve boolean, p_reason text default null) returns void language plpgsql security definer set search_path=public as $$
declare a booking_approvals; biz uuid := _biz(); begin
  if not is_ops() then raise exception 'FORBIDDEN: owner or manager required' using errcode='42501'; end if;
  select * into a from booking_approvals where id = p_id and business_id = biz and status = 'PENDING' for update;
  if not found then raise exception 'NOT_FOUND: approval request'; end if;
  if p_approve then perform _engine_confirm(biz, a.booking_id, 'OWNER_APPROVED'); update booking_approvals set status='APPROVED', decided_by=auth.uid(), decided_at=now() where id=p_id;
  else perform engine_cancel_booking(biz, a.booking_id, coalesce(nullif(trim(p_reason),''), 'Not approved by shop')); update booking_approvals set status='REJECTED', decided_by=auth.uid(), decided_at=now() where id=p_id; end if;
end $$;

create or replace function engine_cancel_booking(p_biz uuid, p_booking uuid, p_reason text) returns bookings language plpgsql security definer set search_path=public as $$
declare bk bookings; begin perform _engine_enter(p_biz);
  select * into bk from bookings where id = p_booking and business_id = p_biz for update; if not found then raise exception 'NOT_FOUND: booking'; end if;
  if bk.status = 'DRAFT' then
    bk := cancel_booking(p_booking, p_reason);
    update booking_holds set status = 'RELEASED' where id = bk.hold_id and status = 'ACTIVE';
    update booking_approvals set status = 'REJECTED', decided_at = now() where booking_id = p_booking and status = 'PENDING';
    return bk;
  end if;
  if auth.uid() is null then raise exception 'FORBIDDEN: a confirmed booking is cancelled by the shop; the channel can only send a cancel request' using errcode='42501'; end if;
  return cancel_booking(p_booking, p_reason); end $$;

revoke all on function _engine_enter(uuid), _engine_confirm(uuid,uuid,text), _expire_holds(uuid), _bookings_respect_holds() from public;
revoke all on function engine_get_business_info(uuid), engine_get_rental_policy(uuid), engine_check_availability(uuid,uuid,timestamptz,timestamptz), engine_calculate_price(uuid,uuid,timestamptz,timestamptz),
  engine_search_vehicles(uuid,timestamptz,timestamptz,text,int), engine_get_vehicle_details(uuid,uuid), engine_create_hold(uuid,uuid,timestamptz,timestamptz,text), engine_release_hold(uuid,uuid),
  engine_create_booking(uuid,uuid,text,text,text,jsonb), engine_request_owner_approval(uuid,uuid,text), engine_confirm_booking(uuid,uuid,text), engine_cancel_booking(uuid,uuid,text), decide_booking_approval(uuid,boolean,text) from public, anon;
grant execute on function engine_get_business_info(uuid), engine_get_rental_policy(uuid), engine_check_availability(uuid,uuid,timestamptz,timestamptz), engine_calculate_price(uuid,uuid,timestamptz,timestamptz),
  engine_search_vehicles(uuid,timestamptz,timestamptz,text,int), engine_get_vehicle_details(uuid,uuid), engine_create_hold(uuid,uuid,timestamptz,timestamptz,text), engine_release_hold(uuid,uuid),
  engine_create_booking(uuid,uuid,text,text,text,jsonb), engine_request_owner_approval(uuid,uuid,text), engine_confirm_booking(uuid,uuid,text), engine_cancel_booking(uuid,uuid,text), decide_booking_approval(uuid,boolean,text) to authenticated, service_role;
grant execute on function _biz() to authenticated, service_role;
