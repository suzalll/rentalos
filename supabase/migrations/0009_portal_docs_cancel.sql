-- 0009: customer document upload and cancellation REQUESTS (staff decide). Defaults chosen, see docs/PORTAL_DEFAULTS.md
create table if not exists portal_cancel_requests (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses on delete cascade,
  booking_id uuid not null references bookings on delete cascade,
  user_id uuid not null,
  reason text not null,
  status text not null default 'PENDING' check (status in ('PENDING','APPROVED','DECLINED')),
  created_at timestamptz not null default now(), decided_at timestamptz
);
create unique index if not exists pcr_one_pending on portal_cancel_requests(booking_id) where status = 'PENDING';
alter table portal_cancel_requests enable row level security;
drop policy if exists pcr_staff on portal_cancel_requests;
create policy pcr_staff on portal_cancel_requests for select using (business_id = current_business_id());
revoke all on portal_cancel_requests from anon, authenticated;
grant select on portal_cancel_requests to authenticated;

create or replace function portal_add_document(p_type text, p_path text) returns uuid
language plpgsql security definer set search_path=public as $$
declare a portal_accounts; v_id uuid;
begin
  select * into a from portal_accounts where user_id = auth.uid();
  if not found or a.customer_id is null then raise exception 'FORBIDDEN: your account is not linked to a rental record yet'; end if;
  if p_type not in ('ID proof','Driving licence','Address proof') then raise exception 'VALIDATION: choose a document type'; end if;
  if p_path is null or p_path !~ ('^' || a.business_id::text || '/portal-docs/[0-9a-f-]{36}\.(jpg|png|webp|pdf)$') then raise exception 'VALIDATION: invalid file'; end if;
  if (select count(*) from customer_documents where customer_id = a.customer_id) >= 10 then raise exception 'VALIDATION: document limit reached (10)'; end if;
  insert into customer_documents(business_id, customer_id, doc_type, storage_path) values (a.business_id, a.customer_id, p_type, p_path) returning id into v_id;
  return v_id;
end $$;

create or replace function portal_doc_path_ok(p_path text) returns boolean language sql stable security definer set search_path=public as $$
  select exists (select 1 from portal_accounts a join customer_documents d on d.customer_id = a.customer_id where a.user_id = auth.uid() and d.storage_path = p_path) $$;

create or replace function portal_request_cancel(p_ref text, p_reason text) returns uuid
language plpgsql security definer set search_path=public as $$
declare a portal_accounts; b bookings; v_id uuid;
begin
  select * into a from portal_accounts where user_id = auth.uid();
  if not found or a.customer_id is null then raise exception 'FORBIDDEN: your account is not linked to a rental record yet'; end if;
  select * into b from bookings where reference = p_ref and customer_id = a.customer_id and business_id = a.business_id;
  if not found then raise exception 'NOT_FOUND: booking'; end if;
  if b.status::text <> 'CONFIRMED' or b.start_at <= now() then raise exception 'VALIDATION: only confirmed bookings that have not started can be cancelled. Please call us.'; end if;
  if length(trim(coalesce(p_reason,''))) < 3 or length(p_reason) > 300 then raise exception 'VALIDATION: please give a short reason'; end if;
  if exists (select 1 from portal_cancel_requests where booking_id = b.id and status = 'PENDING') then raise exception 'VALIDATION: a cancellation request is already pending'; end if;
  insert into portal_cancel_requests(business_id, booking_id, user_id, reason) values (a.business_id, b.id, a.user_id, trim(p_reason)) returning id into v_id;
  insert into notifications(business_id, template, channel, recipient, customer_id, booking_id, payload, body, dedupe_key, status)
  values (a.business_id, 'CANCEL_REQUEST', 'IN_APP', null, a.customer_id, b.id, jsonb_build_object('request_id', v_id),
    'Cancellation request from ' || a.full_name || ' for ' || b.reference || '. Please review under Customer logins. Nothing is cancelled or refunded until you approve.', 'cancelreq:' || v_id, 'PENDING_CONFIG');
  return v_id;
end $$;

create or replace function portal_my_cancel_requests() returns table(reference text, status text, created_at timestamptz)
language sql stable security definer set search_path=public as $$
  select b.reference, r.status, r.created_at from portal_cancel_requests r join bookings b on b.id = r.booking_id where r.user_id = auth.uid() order by r.created_at desc $$;

create or replace function decide_cancel_request(p_id uuid, p_approve boolean) returns void
language plpgsql security definer set search_path=public as $$
declare biz uuid := current_business_id(); r portal_cancel_requests;
begin
  if biz is null then raise exception 'FORBIDDEN: staff only' using errcode='42501'; end if;
  select * into r from portal_cancel_requests where id = p_id and business_id = biz and status = 'PENDING' for update;
  if not found then raise exception 'NOT_FOUND: request'; end if;
  if p_approve then perform cancel_booking(r.booking_id, 'Customer request: ' || r.reason); end if;
  update portal_cancel_requests set status = case when p_approve then 'APPROVED' else 'DECLINED' end, decided_at = now() where id = p_id;
end $$;

revoke all on function portal_add_document(text,text), portal_doc_path_ok(text), portal_request_cancel(text,text), portal_my_cancel_requests(), decide_cancel_request(uuid,boolean) from public;
grant execute on function portal_add_document(text,text), portal_doc_path_ok(text), portal_request_cancel(text,text), portal_my_cancel_requests(), decide_cancel_request(uuid,boolean) to authenticated, service_role;
