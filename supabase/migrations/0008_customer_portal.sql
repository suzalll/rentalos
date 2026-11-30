-- 0008: customer portal. Customers are a third kind of login, kept OUT of memberships so no staff/owner policy can match them.
-- Customers have NO direct table access (RLS finds no membership). They use only the whitelisted functions below.
create table portal_accounts (
  user_id uuid primary key,
  business_id uuid not null references businesses on delete cascade,
  customer_id uuid references customers on delete set null,   -- set by staff after verifying the person; never self-linked
  full_name text not null, phone text, email text,
  created_at timestamptz not null default now()
);
create unique index portal_accounts_email_uq on portal_accounts (lower(email)) where email is not null;
alter table portal_accounts enable row level security;
create policy pa_own on portal_accounts for select using (user_id = auth.uid());
create policy pa_staff on portal_accounts for select using (business_id = current_business_id());
alter table customer_enquiries add column if not exists vehicle_id uuid references vehicles on delete set null;
alter table customer_enquiries add column if not exists portal_user uuid;

create or replace function _portal_acct() returns portal_accounts language sql stable security definer set search_path=public as $$
  select * from portal_accounts where user_id = auth.uid() $$;

-- account creation: service-side only (the app creates the login, then calls this). Rate limited.
create or replace function _portal_create_account(p_user uuid, p_biz uuid, p_name text, p_phone text, p_email text) returns void
language plpgsql security definer set search_path=public as $$
begin
  if not exists (select 1 from businesses where id = p_biz) then raise exception 'NOT_FOUND: business'; end if;
  if length(trim(coalesce(p_name,''))) < 2 then raise exception 'VALIDATION: name is required'; end if;
  if coalesce(p_email,'') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'VALIDATION: a valid email is required'; end if;
  if (select count(*) from portal_accounts where business_id = p_biz and created_at > now() - interval '1 hour') >= 20 then raise exception 'VALIDATION: too many sign-ups right now, please try later'; end if;
  insert into portal_accounts(user_id, business_id, full_name, phone, email) values (p_user, p_biz, left(trim(p_name),120), left(regexp_replace(coalesce(p_phone,''), '[^0-9+]', '', 'g'),20), lower(trim(p_email)));
end $$;

create or replace function portal_me() returns table(full_name text, phone text, email text, linked boolean)
language sql stable security definer set search_path=public as $$
  select a.full_name, a.phone, a.email, a.customer_id is not null from portal_accounts a where a.user_id = auth.uid() $$;

create or replace function portal_my_bookings() returns table(reference text, status text, vehicle text, start_at timestamptz, expected_return_at timestamptz, actual_return_at timestamptz, total bigint, paid bigint, outstanding bigint, deposit_held bigint)
language sql stable security definer set search_path=public as $$
  select b.reference, b.status::text, v.name, b.start_at, b.expected_return_at, b.actual_return_at,
         (f.base_amount + f.extra_charges)::bigint, f.paid::bigint, f.outstanding::bigint, f.deposit_held::bigint
  from portal_accounts a join bookings b on b.customer_id = a.customer_id and b.business_id = a.business_id
  join vehicles v on v.id = b.vehicle_id join booking_financials f on f.booking_id = b.id
  where a.user_id = auth.uid() and a.customer_id is not null order by b.start_at desc $$;

create or replace function portal_my_payments() returns table(txn_at timestamptz, booking_ref text, kind text, amount bigint, method text)
language sql stable security definer set search_path=public as $$
  select l.txn_at, b.reference, l.type::text, (l.amount * l.direction)::bigint, l.method::text
  from portal_accounts a join bookings b on b.customer_id = a.customer_id and b.business_id = a.business_id
  join ledger_entries l on l.booking_id = b.id
  where a.user_id = auth.uid() and a.customer_id is not null and l.type <> 'EXPENSE' order by l.txn_at desc $$;

create or replace function portal_my_documents() returns table(id uuid, doc_type text, created_at timestamptz)
language sql stable security definer set search_path=public as $$
  select d.id, d.doc_type, d.created_at from portal_accounts a join customer_documents d on d.customer_id = a.customer_id
  where a.user_id = auth.uid() and a.customer_id is not null order by d.created_at desc $$;

-- public catalogue: no registration numbers, odometer, documents, maintenance or finance. Availability is computed, not stored status.
create or replace function public_vehicles(p_biz uuid, p_from timestamptz default null, p_to timestamptz default null)
returns table(id uuid, name text, brand text, model text, category vehicle_category, description text, rate_hour bigint, rate_day bigint, rate_week bigint, deposit bigint, available boolean)
language sql stable security definer set search_path=public as $$
  select v.id, v.name, v.brand, v.model, v.category, v.description, v.rate_hour, v.rate_day, v.rate_week, v.deposit,
    (v.status = 'AVAILABLE' and not exists (select 1 from bookings b where b.vehicle_id = v.id and b.status in ('CONFIRMED','ACTIVE','OVERDUE')
       and p_from is not null and p_to is not null and b.start_at < p_to and b.expected_return_at > p_from))
  from vehicles v where v.business_id = p_biz and v.status <> 'INACTIVE' order by v.category, v.name $$;

-- booking request (an enquiry, never a booking). Spam limits live here, not only in the app.
create or replace function portal_request_booking(p_biz uuid, p_vehicle uuid, p_name text, p_phone text, p_from date, p_to date, p_msg text)
returns uuid language plpgsql security definer set search_path=public as $$
declare v_id uuid; v_phone text := regexp_replace(coalesce(p_phone,''), '[^0-9+]', '', 'g'); v_cat vehicle_category; v_vname text;
begin
  if not exists (select 1 from businesses where id = p_biz) then raise exception 'NOT_FOUND: business'; end if;
  if length(trim(coalesce(p_name,''))) < 2 or length(v_phone) < 8 or length(v_phone) > 15 then raise exception 'VALIDATION: name and a valid phone are required'; end if;
  if p_from is null or p_to is null or p_from < current_date or p_to < p_from or p_to - p_from > 60 then raise exception 'VALIDATION: choose valid dates (not in the past, up to 60 days)'; end if;
  if length(coalesce(p_msg,'')) > 500 then raise exception 'VALIDATION: message is too long'; end if;
  select category, name into v_cat, v_vname from vehicles where id = p_vehicle and business_id = p_biz and status <> 'INACTIVE';
  if p_vehicle is not null and v_cat is null then raise exception 'VALIDATION: vehicle not found'; end if;
  if (select count(*) from customer_enquiries where business_id = p_biz and phone = v_phone and created_at > now() - interval '1 hour') >= 3 then raise exception 'VALIDATION: too many requests from this number, please call us'; end if;
  if (select count(*) from customer_enquiries where business_id = p_biz and phone = v_phone and created_at > now() - interval '1 day') >= 8 then raise exception 'VALIDATION: daily limit reached, please call us'; end if;
  if (select count(*) from customer_enquiries where business_id = p_biz and created_at > now() - interval '1 hour') >= 30 then raise exception 'VALIDATION: too many enquiries right now, please call us'; end if;
  insert into customer_enquiries(business_id, name, phone, vehicle_category, vehicle_id, from_date, to_date, message, source, portal_user)
  values (p_biz, left(trim(p_name),120), v_phone, v_cat, p_vehicle, p_from, p_to, left(p_msg,500), 'WEB', auth.uid()) returning id into v_id;
  insert into notifications(business_id, template, channel, recipient, payload, body, dedupe_key, status)
  values (p_biz, 'NEW_ENQUIRY', 'IN_APP', null, jsonb_build_object('enquiry_id', v_id),
    'Booking request from ' || left(trim(p_name),120) || ' (' || v_phone || ')' || coalesce(' for ' || v_vname, '') || ' from ' || p_from || ' to ' || p_to || '. Not a booking: please confirm availability and call back.', 'enq:' || v_id, 'PENDING_CONFIG');
  return v_id;
end $$;

-- staff links a portal account to the customer record after checking who the person is
create or replace function link_portal_account(p_user uuid, p_customer uuid) returns void
language plpgsql security definer set search_path=public as $$
declare biz uuid := current_business_id();
begin
  if biz is null then raise exception 'FORBIDDEN: staff only' using errcode='42501'; end if;
  if not exists (select 1 from portal_accounts where user_id = p_user and business_id = biz) then raise exception 'NOT_FOUND: account'; end if;
  if p_customer is not null and not exists (select 1 from customers where id = p_customer and business_id = biz) then raise exception 'NOT_FOUND: customer'; end if;
  update portal_accounts set customer_id = p_customer where user_id = p_user;
end $$;

revoke all on function _portal_acct(), _portal_create_account(uuid,uuid,text,text,text), portal_me(), portal_my_bookings(), portal_my_payments(), portal_my_documents(),
  public_vehicles(uuid,timestamptz,timestamptz), portal_request_booking(uuid,uuid,text,text,date,date,text), link_portal_account(uuid,uuid) from public;
grant execute on function public_vehicles(uuid,timestamptz,timestamptz), portal_request_booking(uuid,uuid,text,text,date,date,text) to anon, authenticated, service_role;
grant execute on function portal_me(), portal_my_bookings(), portal_my_payments(), portal_my_documents(), link_portal_account(uuid,uuid) to authenticated, service_role;
grant execute on function _portal_create_account(uuid,uuid,text,text,text) to service_role;
grant select on portal_accounts to authenticated;

-- mark_overdue fix: with no membership the old coalesce fell through to ALL businesses. Signed-in users are now pinned to their own business.
create or replace function mark_overdue(p_business uuid default null) returns int language plpgsql security definer set search_path=public as $$
declare n int := 0; r record; b uuid := p_business; begin
  if auth.uid() is not null then
    b := current_business_id();
    if b is null then raise exception 'FORBIDDEN: staff only' using errcode='42501'; end if;
  end if;
  for r in select id from bookings where status = 'ACTIVE' and expected_return_at < now() and business_id = coalesce(b, business_id) loop
    perform _set_booking_status(r.id, 'OVERDUE', 'past expected return'); n := n + 1; end loop;
  return n; end $$;
