-- 0018: retention, referrals, B2B partners. Outreach is consent-based and always waits for owner approval. No message is sent from here.
alter table business_settings add column if not exists referral_reward_paise bigint not null default 0 check (referral_reward_paise >= 0);
alter table customers add column if not exists referral_code text;
create unique index if not exists customers_referral_code_uq on customers (business_id, referral_code) where referral_code is not null;
create table partners (
  id uuid primary key default gen_random_uuid(), business_id uuid not null references businesses on delete cascade,
  name text not null, kind text not null check (kind in ('HOTEL','HOSTEL','RESORT','TRAVEL_AGENCY','TOUR_OPERATOR','CORPORATE','WEDDING_PLANNER','EVENT_ORGANISER','OTHER')),
  contact_name text, phone text, email text, code text not null check (code ~ '^[A-Z0-9]{4,12}$'),
  commission_pct numeric not null default 0 check (commission_pct between 0 and 30), commission_flat_paise bigint not null default 0 check (commission_flat_paise >= 0),
  status text not null default 'ACTIVE' check (status in ('ACTIVE','PAUSED')), created_at timestamptz not null default now(), unique (business_id, code), unique (id, business_id)
);
alter table bookings add column if not exists partner_id uuid references partners, add column if not exists referrer_customer_id uuid;
alter table customer_enquiries add column if not exists partner_id uuid references partners;
create table partner_commissions (
  id uuid primary key default gen_random_uuid(), business_id uuid not null references businesses on delete cascade, partner_id uuid not null references partners,
  booking_id uuid not null unique references bookings, amount_paise bigint not null check (amount_paise >= 0), status text not null default 'ACCRUED' check (status in ('ACCRUED','PAID','VOID')), created_at timestamptz not null default now(), paid_at timestamptz
);
create table referrals (
  id uuid primary key default gen_random_uuid(), business_id uuid not null references businesses on delete cascade,
  referrer_customer_id uuid not null, referee_customer_id uuid not null, booking_id uuid unique references bookings,
  status text not null default 'PENDING' check (status in ('PENDING','QUALIFIED','REWARDED','VOID')), reward_paise bigint not null default 0, created_at timestamptz not null default now(), unique (business_id, referee_customer_id)
);
create table outreach_queue (
  id uuid primary key default gen_random_uuid(), business_id uuid not null references businesses on delete cascade, kind text not null,
  customer_id uuid not null, booking_id uuid, phone text not null, body text not null, dedupe_key text not null,
  status text not null default 'PENDING_APPROVAL' check (status in ('PENDING_APPROVAL','APPROVED','REJECTED','SKIPPED_NO_CONSENT','SENT')),
  created_at timestamptz not null default now(), decided_at timestamptz, unique (business_id, dedupe_key)
);
do $$ declare t text; begin foreach t in array array['partners','partner_commissions','referrals','outreach_queue'] loop
  execute format('alter table %I enable row level security', t);
  execute format('create policy %I on %I for select using (business_id = current_business_id() and is_owner())', t||'_read', t); end loop; end $$;

create or replace function partner_create(p_name text, p_kind text, p_code text, p_pct numeric, p_flat bigint, p_contact text default null, p_phone text default null) returns partners
language plpgsql security definer set search_path=public as $$
declare p partners; begin if not is_owner() then raise exception 'FORBIDDEN: owner role required' using errcode='42501'; end if;
  if length(trim(coalesce(p_name,''))) < 2 then raise exception 'VALIDATION: partner name required'; end if;
  insert into partners(business_id, name, kind, code, commission_pct, commission_flat_paise, contact_name, phone) values (_biz(), trim(p_name), p_kind, upper(p_code), p_pct, p_flat, p_contact, p_phone) returning * into p; return p; end $$;

-- tag a booking with a partner code (staff or channels). Paused partners earn nothing.
create or replace function booking_set_partner(p_booking uuid, p_code text) returns void language plpgsql security definer set search_path=public as $$
declare biz uuid := _biz(); p partners; begin
  select * into p from partners where business_id = biz and code = upper(p_code) and status = 'ACTIVE'; if not found then raise exception 'NOT_FOUND: partner code'; end if;
  update bookings set partner_id = p.id where id = p_booking and business_id = biz and status in ('DRAFT','CONFIRMED'); if not found then raise exception 'NOT_FOUND: booking'; end if; end $$;

create or replace function customer_referral_code(p_customer uuid) returns text language plpgsql security definer set search_path=public as $$
declare biz uuid := _biz(); c text; begin select referral_code into c from customers where id = p_customer and business_id = biz; if not found then raise exception 'NOT_FOUND: customer'; end if;
  if c is null then loop c := upper(substr(md5(random()::text || p_customer::text), 1, 6)); begin update customers set referral_code = c where id = p_customer; exit; exception when unique_violation then null; end; end loop; end if; return c; end $$;
create or replace function booking_set_referrer(p_booking uuid, p_code text) returns void language plpgsql security definer set search_path=public as $$
declare biz uuid := _biz(); ref customers; bk bookings; begin
  select * into ref from customers where business_id = biz and referral_code = upper(p_code); if not found then raise exception 'NOT_FOUND: referral code'; end if;
  select * into bk from bookings where id = p_booking and business_id = biz; if not found then raise exception 'NOT_FOUND: booking'; end if;
  if ref.id = bk.customer_id then raise exception 'VALIDATION: you cannot refer yourself'; end if;
  if exists (select 1 from bookings b where b.customer_id = bk.customer_id and b.business_id = biz and b.id <> p_booking and b.status in ('CONFIRMED','ACTIVE','OVERDUE','COMPLETED')) then raise exception 'VALIDATION: referral applies to a first booking only'; end if;
  insert into referrals(business_id, referrer_customer_id, referee_customer_id, booking_id) values (biz, ref.id, bk.customer_id, p_booking);
  update bookings set referrer_customer_id = ref.id where id = p_booking; end $$;

-- when a booking completes: partner commission accrues; referral qualifies and records the owner-set reward. No money moves automatically.
create or replace function _on_booking_completed() returns trigger language plpgsql security definer set search_path=public as $$
declare p partners; r referrals; rw bigint; begin
  if new.status = 'COMPLETED' and old.status is distinct from 'COMPLETED' then
    if new.partner_id is not null then select * into p from partners where id = new.partner_id;
      insert into partner_commissions(business_id, partner_id, booking_id, amount_paise) values (new.business_id, p.id, new.id, round(new.base_amount * p.commission_pct / 100.0) + p.commission_flat_paise) on conflict do nothing; end if;
    select * into r from referrals where booking_id = new.id and status = 'PENDING';
    if found then select referral_reward_paise into rw from business_settings where business_id = new.business_id; update referrals set status = 'QUALIFIED', reward_paise = rw where id = r.id; end if;
  end if; return new; end $$;
drop trigger if exists bookings_completed_hook on bookings;
create trigger bookings_completed_hook after update of status on bookings for each row execute function _on_booking_completed();

create or replace function partner_mark_paid(p_commission uuid) returns void language plpgsql security definer set search_path=public as $$
begin if not is_owner() then raise exception 'FORBIDDEN: owner role required' using errcode='42501'; end if;
  update partner_commissions set status = 'PAID', paid_at = now() where id = p_commission and business_id = _biz() and status = 'ACCRUED'; if not found then raise exception 'NOT_FOUND: commission'; end if; end $$;
create or replace function referral_mark_rewarded(p_referral uuid) returns void language plpgsql security definer set search_path=public as $$
begin if not is_owner() then raise exception 'FORBIDDEN: owner role required' using errcode='42501'; end if;
  update referrals set status = 'REWARDED' where id = p_referral and business_id = _biz() and status = 'QUALIFIED'; if not found then raise exception 'NOT_FOUND: referral'; end if; end $$;

create or replace function partner_report(p_from date, p_to date) returns table(partner_id uuid, name text, kind text, leads bigint, bookings bigint, completed bigint, revenue_paise bigint, commission_paise bigint, repeat_customers bigint)
language plpgsql security definer set search_path=public as $$
declare biz uuid := _biz(); begin if not is_owner() then raise exception 'FORBIDDEN: owner role required' using errcode='42501'; end if;
  return query select p.id, p.name, p.kind,
    (select count(*) from customer_enquiries e where e.partner_id = p.id and e.created_at::date between p_from and p_to),
    (select count(*) from bookings b where b.partner_id = p.id and b.status in ('CONFIRMED','ACTIVE','OVERDUE','COMPLETED') and b.created_at::date between p_from and p_to),
    (select count(*) from bookings b where b.partner_id = p.id and b.status = 'COMPLETED' and b.created_at::date between p_from and p_to),
    (select coalesce(sum(b.base_amount),0)::bigint from bookings b where b.partner_id = p.id and b.status = 'COMPLETED' and b.created_at::date between p_from and p_to),
    (select coalesce(sum(c.amount_paise),0)::bigint from partner_commissions c join bookings b on b.id = c.booking_id where c.partner_id = p.id and c.status <> 'VOID' and b.created_at::date between p_from and p_to),
    (select count(*) from (select b.customer_id from bookings b where b.partner_id = p.id and b.status = 'COMPLETED' group by b.customer_id having count(*) > 1) x)
  from partners p where p.business_id = biz order by p.name; end $$;

-- retention: candidates are generated from real data; each needs consent (wa_contacts OPT_IN) and then the owner's approval
create or replace function _enqueue(p_biz uuid, p_kind text, p_cust uuid, p_booking uuid, p_phone text, p_body text, p_key text) returns int language plpgsql security definer set search_path=public as $$
declare ok boolean; begin
  select exists (select 1 from wa_contacts w where w.business_id = p_biz and right(regexp_replace(w.phone,'[^0-9]','','g'), 10) = right(regexp_replace(p_phone,'[^0-9]','','g'), 10) and w.consent = 'OPT_IN' and not exists (select 1 from wa_contacts o where o.business_id = p_biz and right(regexp_replace(o.phone,'[^0-9]','','g'), 10) = right(regexp_replace(p_phone,'[^0-9]','','g'), 10) and o.consent = 'OPT_OUT')) into ok;
  insert into outreach_queue(business_id, kind, customer_id, booking_id, phone, body, dedupe_key, status) values (p_biz, p_kind, p_cust, p_booking, p_phone, p_body, p_key, case when ok then 'PENDING_APPROVAL' else 'SKIPPED_NO_CONSENT' end) on conflict (business_id, dedupe_key) do nothing;
  return case when found then 1 else 0 end; end $$;

create or replace function retention_generate() returns jsonb language plpgsql security definer set search_path=public as $$
declare biz uuid := _biz(); r record; res jsonb := '{}'::jsonb; n int; nm text; begin
  if not is_owner() then raise exception 'FORBIDDEN: owner role required' using errcode='42501'; end if;
  select display_name into nm from business_settings where business_id = biz;
  n := 0; for r in select e.id, e.name, e.phone, c.id cid from customer_enquiries e join customers c on c.business_id = e.business_id and c.phone = e.phone
      where e.business_id = biz and e.status = 'NEW' and e.created_at between now() - interval '7 days' and now() - interval '24 hours' loop
    n := n + _enqueue(biz, 'ABANDONED_ENQUIRY', r.cid, null, r.phone, format('Hi %s, you asked about a rental at %s. Is it still useful? Reply here and we will check availability for you.', r.name, nm), 'ae:' || r.id); end loop;
  res := res || jsonb_build_object('abandoned_enquiry', n);
  n := 0; for r in select b.id, c.id cid, c.full_name, c.phone from bookings b join customers c on c.id = b.customer_id where b.business_id = biz and b.status = 'DRAFT' and b.created_at between now() - interval '3 days' and now() - interval '1 hour'
      and not exists (select 1 from booking_holds h where h.booking_id = b.id and h.status = 'ACTIVE' and h.expires_at > now()) loop
    n := n + _enqueue(biz, 'ABANDONED_BOOKING', r.cid, r.id, r.phone, format('Hi %s, your booking request at %s was not completed. Want us to check the same dates again?', r.full_name, nm), 'ab:' || r.id); end loop;
  res := res || jsonb_build_object('abandoned_booking', n);
  n := 0; for r in select b.id, c.id cid, c.full_name, c.phone from bookings b join customers c on c.id = b.customer_id where b.business_id = biz and b.status = 'COMPLETED' and b.actual_return_at between now() - interval '3 days' and now() - interval '2 hours' loop
    n := n + _enqueue(biz, 'REVIEW_REQUEST', r.cid, r.id, r.phone, format('Hi %s, thanks for riding with %s. How was your rental? A short review helps us a lot.', r.full_name, nm), 'rv:' || r.id); end loop;
  res := res || jsonb_build_object('review_request', n);
  n := 0; for r in select b.id, c.id cid, c.full_name, c.phone from bookings b join customers c on c.id = b.customer_id where b.business_id = biz and b.status = 'ACTIVE' and b.expected_return_at between now() and now() + interval '6 hours'
      and not exists (select 1 from bookings x where x.vehicle_id = b.vehicle_id and x.id <> b.id and x.status in ('CONFIRMED','ACTIVE') and x.period && tstzrange(b.expected_return_at, b.expected_return_at + interval '1 day')) loop
    n := n + _enqueue(biz, 'EXTENSION_OFFER', r.cid, r.id, r.phone, format('Hi %s, your rental ends soon. Want to extend? Reply here and we will confirm if the vehicle is free.', r.full_name), 'ex:' || r.id); end loop;
  res := res || jsonb_build_object('extension_offer', n);
  n := 0; for r in select c.id cid, c.full_name, c.phone from customers c where c.business_id = biz and (select count(*) from bookings b where b.customer_id = c.id and b.status = 'COMPLETED') >= 1
      and not exists (select 1 from bookings b where b.customer_id = c.id and b.status in ('CONFIRMED','ACTIVE','OVERDUE','COMPLETED') and b.start_at > now() - interval '60 days') loop
    n := n + _enqueue(biz, 'REPEAT_CUSTOMER', r.cid, null, r.phone, format('Hi %s, it has been a while. Planning another ride? Tell us the dates and we will check availability.', r.full_name), 'rp:' || r.cid || ':' || to_char(now(),'YYYYMM')); end loop;
  res := res || jsonb_build_object('repeat_customer', n);
  res := res || jsonb_build_object('skipped_no_consent', (select count(*) from outreach_queue where business_id = biz and status = 'SKIPPED_NO_CONSENT'));
  return res; end $$;

create or replace function retention_decide(p_id uuid, p_approve boolean) returns void language plpgsql security definer set search_path=public as $$
begin if not is_owner() then raise exception 'FORBIDDEN: owner role required' using errcode='42501'; end if;
  update outreach_queue set status = case when p_approve then 'APPROVED' else 'REJECTED' end, decided_at = now() where id = p_id and business_id = _biz() and status = 'PENDING_APPROVAL'; if not found then raise exception 'NOT_FOUND: queue item'; end if; end $$;

revoke all on function partner_create(text,text,text,numeric,bigint,text,text), booking_set_partner(uuid,text), customer_referral_code(uuid), booking_set_referrer(uuid,text), partner_mark_paid(uuid), referral_mark_rewarded(uuid),
  partner_report(date,date), _enqueue(uuid,text,uuid,uuid,text,text,text), retention_generate(), retention_decide(uuid,boolean), _on_booking_completed() from public, anon;
grant execute on function partner_create(text,text,text,numeric,bigint,text,text), booking_set_partner(uuid,text), customer_referral_code(uuid), booking_set_referrer(uuid,text), partner_mark_paid(uuid), referral_mark_rewarded(uuid),
  partner_report(date,date), retention_generate(), retention_decide(uuid,boolean) to authenticated, service_role;
