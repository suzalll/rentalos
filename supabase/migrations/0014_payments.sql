-- 0014: online payments. Money is recorded only from verified provider events (signature checked in app code). Redirects never confirm anything.
create table payment_links (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses on delete cascade,
  booking_id uuid not null references bookings,
  provider text not null check (provider in ('razorpay','fake')),
  provider_ref text not null, short_url text,
  amount bigint not null check (amount > 0),
  status text not null default 'CREATED' check (status in ('CREATED','PAID','EXPIRED','FAILED','CANCELLED','REFUNDED')),
  expires_at timestamptz not null,
  provider_payment_id text, method text, fee_paise bigint, tax_paise bigint, refunded_paise bigint not null default 0,
  needs_refund boolean not null default false, flag text,
  created_by uuid, created_at timestamptz not null default now(), paid_at timestamptz,
  unique (provider, provider_ref)
);
create index on payment_links (business_id, booking_id);
create table payment_events (
  id bigserial primary key, provider text not null, event_id text not null, business_id uuid, event_type text, result text,
  raw jsonb, received_at timestamptz not null default now(), unique (provider, event_id)
);
alter table payment_links enable row level security; alter table payment_events enable row level security;
create policy plinks_read on payment_links for select using (business_id = current_business_id() and is_ops());
-- payment_events: no policy, service side only (raw provider payloads)

create or replace function payment_due(p_biz uuid, p_booking uuid) returns jsonb language plpgsql security definer set search_path=public as $$
declare bf booking_financials%rowtype; begin perform _engine_enter(p_biz);
  select * into bf from booking_financials where booking_id = p_booking and business_id = p_biz; if not found then raise exception 'NOT_FOUND: booking'; end if;
  return jsonb_build_object('outstanding_paise', bf.outstanding, 'deposit_due_paise', greatest(bf.deposit_amount - bf.deposit_held, 0),
    'total_due_paise', bf.outstanding + greatest(bf.deposit_amount - bf.deposit_held, 0), 'status', bf.status); end $$;

create or replace function payment_register_link(p_biz uuid, p_booking uuid, p_provider text, p_ref text, p_url text, p_amount bigint, p_expires timestamptz) returns payment_links
language plpgsql security definer set search_path=public as $$
declare d jsonb; l payment_links; begin perform _engine_enter(p_biz);
  d := payment_due(p_biz, p_booking);
  if d->>'status' not in ('DRAFT','CONFIRMED','ACTIVE','OVERDUE') then raise exception 'INVALID_STATE: booking is %', d->>'status'; end if;
  if p_amount is null or p_amount <= 0 or p_amount > (d->>'total_due_paise')::bigint then raise exception 'VALIDATION: amount must be between 1 and the amount due (%)', d->>'total_due_paise'; end if;
  if p_expires <= now() then raise exception 'VALIDATION: expiry must be in the future'; end if;
  update payment_links set status = 'CANCELLED' where booking_id = p_booking and status = 'CREATED';  -- one live link per booking
  insert into payment_links(business_id, booking_id, provider, provider_ref, short_url, amount, expires_at, created_by) values (p_biz, p_booking, p_provider, p_ref, p_url, p_amount, p_expires, auth.uid()) returning * into l;
  return l; end $$;

create or replace function payment_verify_status(p_biz uuid, p_link uuid) returns jsonb language plpgsql security definer set search_path=public as $$
declare l payment_links; begin perform _engine_enter(p_biz); perform payment_expire_links(p_biz);
  select * into l from payment_links where id = p_link and business_id = p_biz; if not found then raise exception 'NOT_FOUND: payment link'; end if;
  return jsonb_build_object('status', l.status, 'amount_paise', l.amount, 'paid_at', l.paid_at, 'needs_refund', l.needs_refund); end $$;

create or replace function payment_expire_links(p_biz uuid) returns int language plpgsql security definer set search_path=public as $$
declare n int; begin update payment_links set status = 'EXPIRED' where business_id = p_biz and status = 'CREATED' and expires_at <= now(); get diagnostics n = row_count; return n; end $$;

-- service side only. p_type: paid | expired | failed | cancelled | refunded
create or replace function payment_apply_event(p_biz uuid, p_provider text, p_event_id text, p_type text, p_ref text, p_payment_id text, p_amount bigint, p_fee bigint, p_tax bigint, p_method text, p_raw jsonb) returns jsonb
language plpgsql security definer set search_path=public as $$
declare l payment_links; bf booking_financials%rowtype; adv bigint; dep bigint; m pay_method; res text; ev bigint; bk bookings; begin
  if auth.uid() is not null then raise exception 'FORBIDDEN: provider events are service side only' using errcode='42501'; end if;
  insert into payment_events(provider, event_id, event_type, raw) values (p_provider, p_event_id, p_type, p_raw) on conflict (provider, event_id) do nothing returning id into ev;
  if ev is null then return jsonb_build_object('result', 'DUPLICATE'); end if;
  select * into l from payment_links where provider = p_provider and provider_ref = p_ref and business_id = p_biz for update;  -- a shop's secret can only act on that shop's links
  if not found then update payment_events set result = 'UNKNOWN_LINK' where id = ev; return jsonb_build_object('result', 'UNKNOWN_LINK'); end if;
  update payment_events set business_id = l.business_id where id = ev;
  perform set_config('rentalos.biz', l.business_id::text, true);
  if p_type = 'paid' then
    if l.status = 'PAID' then res := 'ALREADY_PAID';
    elsif p_amount is distinct from l.amount then
      update payment_links set flag = 'AMOUNT_MISMATCH', needs_refund = true where id = l.id; res := 'AMOUNT_MISMATCH';
      insert into notifications(business_id, template, channel, booking_id, body, dedupe_key, status) values (l.business_id, 'PAYMENT_PROBLEM', 'IN_APP', l.booking_id, 'A payment of ' || p_amount || ' paise did not match the link amount. Nothing was recorded. Check the gateway dashboard.', 'pm:' || ev, 'PENDING_CONFIG');
    else
      select * into bf from booking_financials where booking_id = l.booking_id;
      if bf.status = 'CANCELLED' then
        update payment_links set status = 'PAID', paid_at = now(), provider_payment_id = p_payment_id, method = p_method, fee_paise = p_fee, tax_paise = p_tax, needs_refund = true, flag = 'BOOKING_CANCELLED' where id = l.id; res := 'PAID_BOOKING_CANCELLED';
        insert into notifications(business_id, template, channel, booking_id, body, dedupe_key, status) values (l.business_id, 'PAYMENT_NEEDS_REFUND', 'IN_APP', l.booking_id, 'Payment received for a cancelled booking. Refund it from the gateway dashboard.', 'pr:' || l.id, 'PENDING_CONFIG');
      else
        adv := least(p_amount, bf.outstanding); dep := p_amount - adv;
        if dep > greatest(bf.deposit_amount - bf.deposit_held, 0) then
          update payment_links set status = 'PAID', paid_at = now(), provider_payment_id = p_payment_id, needs_refund = true, flag = 'OVERPAID' where id = l.id; res := 'OVERPAID_NOT_RECORDED';
        else
          m := case when lower(coalesce(p_method,'')) = 'card' then 'CARD' else 'UPI' end;
          if adv > 0 then perform _post_ledger(l.booking_id, 'ADVANCE', adv, m, 'Online payment ' || p_payment_id || ' via ' || coalesce(p_method,'online')); end if;
          if dep > 0 then perform _post_ledger(l.booking_id, 'DEPOSIT_IN', dep, m, 'Online deposit ' || p_payment_id); end if;
          update payment_links set status = 'PAID', paid_at = now(), provider_payment_id = p_payment_id, method = p_method, fee_paise = p_fee, tax_paise = p_tax where id = l.id;
          res := 'RECORDED';
          select * into bk from bookings where id = l.booking_id;
          if bk.status = 'DRAFT' then
            begin perform _engine_confirm(l.business_id, l.booking_id, 'PAYMENT_VERIFIED'); res := 'RECORDED_AND_CONFIRMED';
            exception when others then
              update payment_links set needs_refund = true, flag = 'CONFIRM_FAILED' where id = l.id; res := 'RECORDED_CONFIRM_FAILED';
              insert into notifications(business_id, template, channel, booking_id, body, dedupe_key, status) values (l.business_id, 'PAYMENT_NEEDS_REFUND', 'IN_APP', l.booking_id, 'Payment received but the vehicle is no longer available. Refund it or offer other dates.', 'pc:' || l.id, 'PENDING_CONFIG');
            end;
          end if;
        end if;
      end if;
    end if;
  elsif p_type in ('expired','failed','cancelled') then
    update payment_links set status = upper(p_type) where id = l.id and status = 'CREATED'; res := upper(p_type);
  elsif p_type = 'refunded' then
    update payment_links set refunded_paise = least(refunded_paise + coalesce(p_amount,0), amount), status = case when refunded_paise + coalesce(p_amount,0) >= amount then 'REFUNDED' else status end where id = l.id; res := 'REFUND_NOTED';
    insert into notifications(business_id, template, channel, booking_id, body, dedupe_key, status) values (l.business_id, 'REFUND_NOTED', 'IN_APP', l.booking_id, 'A gateway refund of ' || coalesce(p_amount,0) || ' paise was reported. Record it in the ledger (deposit refund) so the books match.', 'rf:' || ev, 'PENDING_CONFIG');
  else res := 'IGNORED'; end if;
  update payment_events set result = res where id = ev;
  return jsonb_build_object('result', res, 'business_id', l.business_id, 'booking_id', l.booking_id); end $$;

create or replace function payment_reconcile(p_biz uuid) returns table(link_id uuid, reference text, status text, amount_paise bigint, fee_paise bigint, issue text)
language plpgsql security definer set search_path=public as $$
begin perform _engine_enter(p_biz); if auth.uid() is not null and not is_ops() then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  return query select l.id, b.reference, l.status, l.amount, l.fee_paise,
    case when l.status = 'PAID' and l.needs_refund then 'NEEDS_REFUND:' || coalesce(l.flag,'')
         when l.status = 'PAID' and not exists (select 1 from ledger_entries e where e.booking_id = l.booking_id and e.description like '%' || l.provider_payment_id || '%') then 'MISSING_LEDGER'
         when l.status = 'CREATED' and l.expires_at <= now() then 'EXPIRED_NOT_MARKED'
         when l.refunded_paise > 0 then 'REFUND_TO_RECORD' else 'OK' end
  from payment_links l join bookings b on b.id = l.booking_id where l.business_id = p_biz order by l.created_at desc; end $$;

revoke all on function payment_due(uuid,uuid), payment_register_link(uuid,uuid,text,text,text,bigint,timestamptz), payment_verify_status(uuid,uuid), payment_expire_links(uuid),
  payment_apply_event(uuid,text,text,text,text,text,bigint,bigint,bigint,text,jsonb), payment_reconcile(uuid) from public, anon, authenticated;
grant execute on function payment_due(uuid,uuid), payment_register_link(uuid,uuid,text,text,text,bigint,timestamptz), payment_verify_status(uuid,uuid), payment_reconcile(uuid) to authenticated, service_role;
grant execute on function payment_expire_links(uuid), payment_apply_event(uuid,text,text,text,text,text,bigint,bigint,bigint,text,jsonb) to service_role;
