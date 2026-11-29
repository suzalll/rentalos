-- Business logic as Postgres functions. All write paths for bookings, ledger and inspections go through here.

-- guards -------------------------------------------------------------------
create or replace function _biz() returns uuid language plpgsql stable security definer set search_path=public as $$
declare b uuid; begin
  b := current_business_id();
  if b is null then raise exception 'NOT_AUTHORIZED: no business membership' using errcode='42501'; end if;
  return b; end $$;
create or replace function _require_owner() returns void language plpgsql stable security definer set search_path=public as $$
begin if not is_owner() then raise exception 'FORBIDDEN: owner role required' using errcode='42501'; end if; end $$;

-- ledger is append-only -------------------------------------------------------
create or replace function _block_mutation() returns trigger language plpgsql as $$
begin raise exception '% is append-only: use a traceable adjustment instead', tg_table_name using errcode='42501'; end $$;
create trigger ledger_no_update before update or delete on ledger_entries for each row execute function _block_mutation();
create trigger audit_no_update before update or delete on audit_logs for each row execute function _block_mutation();
create trigger status_hist_no_update before update or delete on booking_status_history for each row execute function _block_mutation();

-- direction must match type
alter table ledger_entries add constraint ledger_direction_ok check (
  (type in ('RENTAL_PAYMENT','ADVANCE','DEPOSIT_IN','ADDITIONAL_CHARGE','LATE_FEE') and direction = 1) or
  (type in ('DEPOSIT_REFUND','EXPENSE') and direction = -1) or
  (type = 'ADJUSTMENT' and reverses_id is not null));

-- audit -------------------------------------------------------------------------
create or replace function _audit() returns trigger language plpgsql security definer set search_path=public as $$
declare r record; d jsonb; begin
  r := case when tg_op='DELETE' then old else new end;
  d := case when tg_op='UPDATE' then jsonb_build_object('old', to_jsonb(old), 'new', to_jsonb(new)) else to_jsonb(r) end;
  insert into audit_logs(business_id, actor, action, table_name, record_id, detail)
  values (coalesce((to_jsonb(r)->>'business_id')::uuid, (to_jsonb(r)->>'id')::uuid), auth.uid(), tg_op, tg_table_name, to_jsonb(r)->>'id', d);
  return r; end $$;
create trigger audit_vehicles after insert or update or delete on vehicles for each row execute function _audit();
create trigger audit_customers after insert or update or delete on customers for each row execute function _audit();
create trigger audit_bookings after insert or update or delete on bookings for each row execute function _audit();
create trigger audit_ledger after insert on ledger_entries for each row execute function _audit();
create trigger audit_settings after insert or update on business_settings for each row execute function _audit();
create trigger audit_memberships after insert or update or delete on memberships for each row execute function _audit();
create trigger audit_customer_docs after insert or update or delete on customer_documents for each row execute function _audit();

-- vehicle status protection --------------------------------------------------------
create or replace function _guard_vehicle_status() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' and new.status is distinct from old.status then
    if current_user in ('authenticated','anon') then
      if old.status = 'RENTED' then
        raise exception 'VEHICLE_RENTED: a rented vehicle cannot be changed manually; complete the return first' using errcode='23514'; end if;
      if new.status = 'RENTED' then
        raise exception 'VEHICLE_STATUS: RENTED is set only by pickup inspection' using errcode='23514'; end if;
    end if;
    if new.status in ('MAINTENANCE','INACTIVE') and exists (
        select 1 from bookings b where b.vehicle_id = new.id and b.status in ('ACTIVE','OVERDUE')) then
      raise exception 'VEHICLE_RENTED: vehicle has an active rental' using errcode='23514'; end if;
  end if;
  new.updated_at := now();
  return new; end $$;
create trigger vehicles_status_guard before update on vehicles for each row execute function _guard_vehicle_status();

-- customer restriction / verification only by owner -------------------------------------
create or replace function _guard_customer() returns trigger language plpgsql as $$
begin
  if tg_op='UPDATE' and (new.restricted is distinct from old.restricted or new.restricted_reason is distinct from old.restricted_reason) then
    if auth.uid() is not null and not is_owner() then
      raise exception 'FORBIDDEN: only the owner can restrict or unrestrict customers' using errcode='42501'; end if;
    if new.restricted and coalesce(btrim(new.restricted_reason),'') = '' then
      raise exception 'VALIDATION: a reason is required to restrict a customer' using errcode='22023'; end if;
  end if;
  return new; end $$;
create trigger customers_guard before update on customers for each row execute function _guard_customer();

-- pricing -----------------------------------------------------------------------------
create or replace function calc_rental_amount(p_hour bigint, p_day bigint, p_week bigint, p_start timestamptz, p_end timestamptz)
returns bigint language plpgsql immutable as $$
declare mins numeric; hrs int; weeks int; r int; days int; rh int; day_cost bigint; week_cost bigint; hour_cost bigint; rest bigint;
begin
  if p_end <= p_start then raise exception 'VALIDATION: return must be after start' using errcode='22023'; end if;
  if p_hour = 0 and p_day = 0 and p_week = 0 then raise exception 'VALIDATION: vehicle has no rental rate configured' using errcode='22023'; end if;
  mins := extract(epoch from (p_end - p_start)) / 60;
  hrs := ceil(mins / 60.0);
  day_cost := case when p_day > 0 then p_day else 24 * p_hour end;
  week_cost := case when p_week > 0 then p_week else 7 * day_cost end;
  weeks := hrs / 168; r := hrs % 168; days := r / 24; rh := r % 24;
  hour_cost := case when rh = 0 then 0 when p_hour > 0 then least(rh * p_hour, day_cost) else day_cost end;
  rest := least(days * day_cost + hour_cost, week_cost);
  return weeks * week_cost + rest;
end $$;

create or replace function calc_late_fee(p_hour bigint, p_day bigint, p_expected timestamptz, p_actual timestamptz, p_grace_min int, p_mult_bps int)
returns bigint language plpgsql immutable as $$
declare late_min numeric; hrs int; unit bigint; begin
  late_min := extract(epoch from (p_actual - p_expected)) / 60;
  if late_min <= p_grace_min then return 0; end if;
  hrs := ceil(late_min / 60.0);
  unit := case when p_hour > 0 then p_hour else ceil(p_day / 24.0) end;
  return (hrs * unit * p_mult_bps / 10000)::bigint;
end $$;

-- status history helper -------------------------------------------------------------------
create or replace function _set_booking_status(p_id uuid, p_to booking_status, p_reason text default null)
returns void language plpgsql security definer set search_path=public as $$
declare old_s booking_status; b uuid; begin
  select status, business_id into old_s, b from bookings where id = p_id;
  update bookings set status = p_to, updated_at = now() where id = p_id;
  insert into booking_status_history(business_id, booking_id, from_status, to_status, changed_by, reason)
  values (b, p_id, old_s, p_to, auth.uid(), p_reason);
end $$;

-- friendly overlap error
create or replace function _conflict_msg() returns text language sql immutable as $$ select 'VEHICLE_NOT_AVAILABLE: this vehicle is already booked for an overlapping period'::text $$;

-- bookings ------------------------------------------------------------------------------------
create or replace function create_booking(p_customer uuid, p_vehicle uuid, p_start timestamptz, p_end timestamptz,
  p_notes text default null, p_confirm boolean default true, p_deposit bigint default null)
returns bookings language plpgsql security definer set search_path=public as $$
declare biz uuid := _biz(); v vehicles; c customers; bk bookings; amt bigint; ref text; begin
  select * into c from customers where id = p_customer and business_id = biz;
  if not found then raise exception 'NOT_FOUND: customer' using errcode='02000'; end if;
  if c.restricted then raise exception 'CUSTOMER_RESTRICTED: this customer is restricted' using errcode='23514'; end if;
  select * into v from vehicles where id = p_vehicle and business_id = biz for update;
  if not found then raise exception 'NOT_FOUND: vehicle' using errcode='02000'; end if;
  if v.status in ('MAINTENANCE','INACTIVE') then raise exception 'VEHICLE_NOT_AVAILABLE: vehicle is %', v.status using errcode='23514'; end if;
  if p_deposit is not null and p_deposit < 0 then raise exception 'VALIDATION: deposit cannot be negative' using errcode='22023'; end if;
  if p_start < now() and exists (select 1 from bookings x where x.vehicle_id = p_vehicle and x.status in ('ACTIVE','OVERDUE')) then
    raise exception 'VEHICLE_NOT_AVAILABLE: vehicle is currently out on another rental' using errcode='23514'; end if;
  amt := calc_rental_amount(v.rate_hour, v.rate_day, v.rate_week, p_start, p_end);
  ref := (select booking_prefix from business_settings where business_id = biz) || '-' || to_char(now(),'YYMMDD') || '-' || lpad(nextval('booking_ref_seq')::text, 4, '0');
  begin
    insert into bookings(business_id, reference, customer_id, vehicle_id, status, start_at, expected_return_at,
      rate_hour, rate_day, rate_week, base_amount, deposit_amount, notes, created_by)
    values (biz, ref, p_customer, p_vehicle, (case when p_confirm then 'CONFIRMED' else 'DRAFT' end)::booking_status, p_start, p_end,
      v.rate_hour, v.rate_day, v.rate_week, amt, coalesce(p_deposit, v.deposit), p_notes, auth.uid())
    returning * into bk;
  exception when exclusion_violation then raise exception '%', _conflict_msg() using errcode='23P01'; end;
  insert into booking_status_history(business_id, booking_id, from_status, to_status, changed_by)
  values (biz, bk.id, null, bk.status, auth.uid());
  return bk;
end $$;

create or replace function confirm_booking(p_booking uuid) returns bookings language plpgsql security definer set search_path=public as $$
declare biz uuid := _biz(); bk bookings; v vehicles; begin
  select * into bk from bookings where id = p_booking and business_id = biz for update;
  if not found then raise exception 'NOT_FOUND: booking' using errcode='02000'; end if;
  if bk.status <> 'DRAFT' then raise exception 'INVALID_STATE: only DRAFT bookings can be confirmed' using errcode='23514'; end if;
  select * into v from vehicles where id = bk.vehicle_id for update;
  if v.status in ('MAINTENANCE','INACTIVE') then raise exception 'VEHICLE_NOT_AVAILABLE: vehicle is %', v.status using errcode='23514'; end if;
  if exists (select 1 from customers where id = bk.customer_id and restricted) then
    raise exception 'CUSTOMER_RESTRICTED: this customer is restricted' using errcode='23514'; end if;
  begin perform _set_booking_status(p_booking, 'CONFIRMED');   -- availability rechecked by the exclusion constraint
  exception when exclusion_violation then raise exception '%', _conflict_msg() using errcode='23P01'; end;
  select * into bk from bookings where id = p_booking; return bk;
end $$;

create or replace function cancel_booking(p_booking uuid, p_reason text) returns bookings language plpgsql security definer set search_path=public as $$
declare biz uuid := _biz(); bk bookings; begin
  if coalesce(btrim(p_reason),'') = '' then raise exception 'VALIDATION: cancellation reason required' using errcode='22023'; end if;
  select * into bk from bookings where id = p_booking and business_id = biz for update;
  if not found then raise exception 'NOT_FOUND: booking' using errcode='02000'; end if;
  if bk.status not in ('DRAFT','CONFIRMED') then raise exception 'INVALID_STATE: only DRAFT or CONFIRMED bookings can be cancelled' using errcode='23514'; end if;
  update bookings set cancelled_at = now(), cancel_reason = p_reason where id = p_booking;
  perform _set_booking_status(p_booking, 'CANCELLED', p_reason);
  select * into bk from bookings where id = p_booking; return bk;
end $$;

create or replace function request_extension(p_booking uuid, p_new_return timestamptz, p_note text default null)
returns extension_requests language plpgsql security definer set search_path=public as $$
declare biz uuid := _biz(); bk bookings; er extension_requests; begin
  select * into bk from bookings where id = p_booking and business_id = biz;
  if not found then raise exception 'NOT_FOUND: booking' using errcode='02000'; end if;
  if bk.status not in ('CONFIRMED','ACTIVE','OVERDUE') then raise exception 'INVALID_STATE: cannot extend a % booking', bk.status using errcode='23514'; end if;
  if p_new_return <= bk.expected_return_at then raise exception 'VALIDATION: new return must be after current return' using errcode='22023'; end if;
  insert into extension_requests(business_id, booking_id, requested_return_at, note) values (biz, p_booking, p_new_return, p_note) returning * into er;
  return er;
end $$;

create or replace function decide_extension(p_request uuid, p_approve boolean, p_note text default null)
returns extension_requests language plpgsql security definer set search_path=public as $$
declare biz uuid := _biz(); er extension_requests; bk bookings; new_base bigint; begin
  perform _require_owner();
  select * into er from extension_requests where id = p_request and business_id = biz for update;
  if not found then raise exception 'NOT_FOUND: extension request' using errcode='02000'; end if;
  if er.status <> 'PENDING' then raise exception 'INVALID_STATE: request already decided' using errcode='23514'; end if;
  if p_approve then
    select * into bk from bookings where id = er.booking_id for update;
    if bk.status not in ('CONFIRMED','ACTIVE','OVERDUE') then raise exception 'INVALID_STATE: booking is %', bk.status using errcode='23514'; end if;
    new_base := calc_rental_amount(bk.rate_hour, bk.rate_day, bk.rate_week, bk.start_at, er.requested_return_at);
    begin
      update bookings set expected_return_at = er.requested_return_at, base_amount = new_base, updated_at = now() where id = bk.id; -- availability rechecked here
    exception when exclusion_violation then raise exception '%', _conflict_msg() using errcode='23P01'; end;
    if bk.status = 'OVERDUE' and er.requested_return_at > now() then perform _set_booking_status(bk.id, 'ACTIVE', 'extension approved'); end if;
    update extension_requests set status='APPROVED', extra_amount = new_base - bk.base_amount, decided_by = auth.uid(), decided_at = now(), note = coalesce(p_note, note) where id = p_request returning * into er;
  else
    update extension_requests set status='REJECTED', decided_by = auth.uid(), decided_at = now(), note = coalesce(p_note, note) where id = p_request returning * into er;
  end if;
  return er;
end $$;

-- ledger ----------------------------------------------------------------------------------------
create or replace view booking_financials with (security_invoker = true) as
with eff as (
  select l.booking_id,
         case when l.type = 'ADJUSTMENT' then o.type else l.type end as eff_type,
         l.amount * l.direction as signed
  from ledger_entries l left join ledger_entries o on o.id = l.reverses_id
  where l.booking_id is not null)
select b.id as booking_id, b.business_id, b.reference, b.status, b.base_amount, b.deposit_amount,
  coalesce(sum(signed) filter (where eff_type in ('ADDITIONAL_CHARGE','LATE_FEE')),0)::bigint as extra_charges,
  coalesce(sum(signed) filter (where eff_type in ('RENTAL_PAYMENT','ADVANCE')),0)::bigint as paid,
  (b.base_amount + coalesce(sum(signed) filter (where eff_type in ('ADDITIONAL_CHARGE','LATE_FEE')),0)
     - coalesce(sum(signed) filter (where eff_type in ('RENTAL_PAYMENT','ADVANCE')),0))::bigint as outstanding,
  (coalesce(sum(signed) filter (where eff_type = 'DEPOSIT_IN'),0)
     + coalesce(sum(signed) filter (where eff_type = 'DEPOSIT_REFUND'),0))::bigint as deposit_held
from bookings b left join eff on eff.booking_id = b.id
group by b.id;

create or replace function _post_ledger(p_booking uuid, p_type ledger_type, p_amount bigint, p_method pay_method, p_desc text, p_reverses uuid default null, p_dir smallint default null, p_vehicle uuid default null)
returns ledger_entries language plpgsql security definer set search_path=public as $$
declare biz uuid := _biz(); e ledger_entries; d smallint; begin
  if p_amount is null or p_amount <= 0 then raise exception 'VALIDATION: amount must be positive' using errcode='22023'; end if;
  d := coalesce(p_dir, case when p_type in ('DEPOSIT_REFUND','EXPENSE') then -1 else 1 end);
  insert into ledger_entries(business_id, booking_id, vehicle_id, type, amount, direction, method, description, reverses_id, created_by)
  values (biz, p_booking, p_vehicle, p_type, p_amount, d, p_method, p_desc, p_reverses, auth.uid()) returning * into e;
  return e; end $$;

create or replace function record_payment(p_booking uuid, p_type ledger_type, p_amount bigint, p_method pay_method, p_desc text default null)
returns ledger_entries language plpgsql security definer set search_path=public as $$
declare biz uuid := _biz(); bf booking_financials%rowtype; begin
  if p_type not in ('RENTAL_PAYMENT','ADVANCE','DEPOSIT_IN') then raise exception 'VALIDATION: use record_payment for rental payments, advances or deposits only' using errcode='22023'; end if;
  perform 1 from bookings where id = p_booking and business_id = biz for update;
  if not found then raise exception 'NOT_FOUND: booking' using errcode='02000'; end if;
  select * into bf from booking_financials where booking_id = p_booking;
  if bf.status = 'CANCELLED' and p_type <> 'DEPOSIT_IN' then raise exception 'INVALID_STATE: booking is cancelled' using errcode='23514'; end if;
  if bf.status = 'CANCELLED' then raise exception 'INVALID_STATE: booking is cancelled' using errcode='23514'; end if;
  if p_type in ('RENTAL_PAYMENT','ADVANCE') and p_amount > bf.outstanding then
    raise exception 'OVERPAYMENT: amount % exceeds outstanding %', p_amount, bf.outstanding using errcode='23514'; end if;
  if p_type = 'DEPOSIT_IN' and p_amount + bf.deposit_held > bf.deposit_amount then
    raise exception 'OVERPAYMENT: deposit would exceed required deposit %', bf.deposit_amount using errcode='23514'; end if;
  return _post_ledger(p_booking, p_type, p_amount, p_method, p_desc);
end $$;

create or replace function refund_deposit(p_booking uuid, p_amount bigint, p_method pay_method, p_desc text default null)
returns ledger_entries language plpgsql security definer set search_path=public as $$
declare biz uuid := _biz(); bf booking_financials%rowtype; begin
  perform _require_owner();
  perform 1 from bookings where id = p_booking and business_id = biz for update;
  if not found then raise exception 'NOT_FOUND: booking' using errcode='02000'; end if;
  select * into bf from booking_financials where booking_id = p_booking;
  if bf.status not in ('COMPLETED','CANCELLED') then raise exception 'INVALID_STATE: deposit can be refunded only after completion or cancellation' using errcode='23514'; end if;
  if p_amount > bf.deposit_held then raise exception 'OVERPAYMENT: refund % exceeds deposit held %', p_amount, bf.deposit_held using errcode='23514'; end if;
  return _post_ledger(p_booking, 'DEPOSIT_REFUND', p_amount, p_method, coalesce(p_desc,'Deposit refund'));
end $$;

create or replace function add_charge(p_booking uuid, p_amount bigint, p_desc text)
returns ledger_entries language plpgsql security definer set search_path=public as $$
declare biz uuid := _biz(); begin
  perform _require_owner();
  if coalesce(btrim(p_desc),'') = '' then raise exception 'VALIDATION: description required' using errcode='22023'; end if;
  perform 1 from bookings where id = p_booking and business_id = biz and status <> 'CANCELLED';
  if not found then raise exception 'NOT_FOUND: booking (or cancelled)' using errcode='02000'; end if;
  return _post_ledger(p_booking, 'ADDITIONAL_CHARGE', p_amount, null, p_desc);
end $$;

create or replace function adjust_ledger(p_entry uuid, p_amount bigint, p_reason text)
returns ledger_entries language plpgsql security definer set search_path=public as $$
declare biz uuid := _biz(); o ledger_entries; already bigint; begin
  perform _require_owner();
  if coalesce(btrim(p_reason),'') = '' then raise exception 'VALIDATION: reason required' using errcode='22023'; end if;
  select * into o from ledger_entries where id = p_entry and business_id = biz;
  if not found then raise exception 'NOT_FOUND: ledger entry' using errcode='02000'; end if;
  if o.type = 'ADJUSTMENT' then raise exception 'INVALID_STATE: cannot adjust an adjustment' using errcode='23514'; end if;
  select coalesce(sum(amount),0) into already from ledger_entries where reverses_id = p_entry;
  if p_amount + already > o.amount then raise exception 'VALIDATION: adjustment exceeds original amount' using errcode='22023'; end if;
  return _post_ledger(o.booking_id, 'ADJUSTMENT', p_amount, o.method, p_reason, p_entry, (-o.direction)::smallint, o.vehicle_id);
end $$;

create or replace function record_expense(p_vehicle uuid, p_category text, p_desc text, p_amount bigint, p_method pay_method, p_date date default current_date)
returns expenses language plpgsql security definer set search_path=public as $$
declare biz uuid := _biz(); le ledger_entries; ex expenses; begin
  if coalesce(btrim(p_category),'') = '' then raise exception 'VALIDATION: category required' using errcode='22023'; end if;
  if p_vehicle is not null then perform 1 from vehicles where id = p_vehicle and business_id = biz;
    if not found then raise exception 'NOT_FOUND: vehicle' using errcode='02000'; end if; end if;
  le := _post_ledger(null, 'EXPENSE', p_amount, p_method, p_category || coalesce(': ' || p_desc,''), null, null, p_vehicle);
  insert into expenses(business_id, vehicle_id, category, description, amount, method, spent_on, ledger_id, created_by)
  values (biz, p_vehicle, p_category, p_desc, p_amount, p_method, p_date, le.id, auth.uid()) returning * into ex;
  return ex; end $$;

-- inspections / pickup / return ----------------------------------------------------------------------------
create or replace function pickup_vehicle(p_booking uuid, p_odometer int, p_fuel smallint, p_checklist jsonb, p_damage text, p_ack boolean, p_ack_name text)
returns inspections language plpgsql security definer set search_path=public as $$
declare biz uuid := _biz(); bk bookings; v vehicles; i inspections; begin
  select * into bk from bookings where id = p_booking and business_id = biz for update;
  if not found then raise exception 'NOT_FOUND: booking' using errcode='02000'; end if;
  if bk.status <> 'CONFIRMED' then raise exception 'INVALID_STATE: only CONFIRMED bookings can be picked up (is %)', bk.status using errcode='23514'; end if;
  if not coalesce(p_ack,false) or coalesce(btrim(p_ack_name),'') = '' then raise exception 'VALIDATION: customer handover acknowledgement required' using errcode='22023'; end if;
  select * into v from vehicles where id = bk.vehicle_id for update;
  if v.status <> 'AVAILABLE' and v.status <> 'BOOKED' then raise exception 'VEHICLE_NOT_AVAILABLE: vehicle is %', v.status using errcode='23514'; end if;
  if p_odometer < v.odometer_km then raise exception 'VALIDATION: odometer % is below last recorded %', p_odometer, v.odometer_km using errcode='22023'; end if;
  if exists (select 1 from bookings x where x.vehicle_id = bk.vehicle_id and x.status in ('ACTIVE','OVERDUE')) then
    raise exception 'VEHICLE_NOT_AVAILABLE: vehicle still out on another rental' using errcode='23514'; end if;
  insert into inspections(business_id, booking_id, vehicle_id, type, odometer_km, fuel_level, checklist, damage_notes, customer_ack, customer_ack_name, customer_ack_at, staff_id)
  values (biz, p_booking, bk.vehicle_id, 'PICKUP', p_odometer, p_fuel, coalesce(p_checklist,'{}'), p_damage, true, p_ack_name, now(), auth.uid()) returning * into i;
  update vehicles set status = 'RENTED', odometer_km = p_odometer where id = bk.vehicle_id;
  perform _set_booking_status(p_booking, 'ACTIVE', 'pickup');
  return i; end $$;

create or replace function return_vehicle(p_booking uuid, p_odometer int, p_fuel smallint, p_checklist jsonb, p_damage text, p_ack boolean, p_ack_name text, p_at timestamptz default now())
returns inspections language plpgsql security definer set search_path=public as $$
declare biz uuid := _biz(); bk bookings; pk inspections; i inspections; s business_settings; fee bigint; begin
  select * into bk from bookings where id = p_booking and business_id = biz for update;
  if not found then raise exception 'NOT_FOUND: booking' using errcode='02000'; end if;
  if bk.status not in ('ACTIVE','OVERDUE') then raise exception 'INVALID_STATE: only ACTIVE or OVERDUE bookings can be returned (is %)', bk.status using errcode='23514'; end if;
  if not coalesce(p_ack,false) or coalesce(btrim(p_ack_name),'') = '' then raise exception 'VALIDATION: customer acknowledgement required' using errcode='22023'; end if;
  select * into pk from inspections where booking_id = p_booking and type = 'PICKUP';
  if p_odometer < pk.odometer_km then raise exception 'VALIDATION: return odometer % is below pickup odometer %', p_odometer, pk.odometer_km using errcode='22023'; end if;
  if p_at < bk.start_at then raise exception 'VALIDATION: return before start' using errcode='22023'; end if;
  insert into inspections(business_id, booking_id, vehicle_id, type, odometer_km, fuel_level, checklist, damage_notes, customer_ack, customer_ack_name, customer_ack_at, staff_id)
  values (biz, p_booking, bk.vehicle_id, 'RETURN', p_odometer, p_fuel, coalesce(p_checklist,'{}'), p_damage, true, p_ack_name, now(), auth.uid()) returning * into i;
  select * into s from business_settings where business_id = biz;
  fee := calc_late_fee(bk.rate_hour, bk.rate_day, bk.expected_return_at, p_at, s.late_grace_minutes, s.late_fee_multiplier_bps);
  update bookings set actual_return_at = p_at where id = p_booking;
  if fee > 0 then
    perform _post_ledger(p_booking, 'LATE_FEE', fee, null, 'Late return charge (auto-calculated)');
  end if;
  update vehicles set status = 'AVAILABLE', odometer_km = p_odometer where id = bk.vehicle_id;
  perform _set_booking_status(p_booking, 'COMPLETED', 'returned');
  return i; end $$;

create or replace function mark_overdue(p_business uuid default null) returns int language plpgsql security definer set search_path=public as $$
declare n int := 0; r record; begin
  for r in select id from bookings where status = 'ACTIVE' and expected_return_at < now()
           and business_id = coalesce(p_business, current_business_id(), business_id) loop
    perform _set_booking_status(r.id, 'OVERDUE', 'past expected return'); n := n + 1; end loop;
  return n; end $$;

-- reports -------------------------------------------------------------------------------------------------
-- collected = cash received for rental (payments + advances), net of adjustments, by transaction date
-- earned    = base + extra charges of COMPLETED bookings, by actual return date (accrual view)
-- deposits are never in either number
create or replace function report_revenue(p_from date, p_to date)
returns table(rental_collected bigint, earned_revenue bigint, deposits_collected bigint, deposits_refunded bigint, expenses bigint, charges_raised bigint)
language plpgsql stable security invoker set search_path=public as $$
declare biz uuid := _biz(); begin
  return query
  with eff as (
    select case when l.type = 'ADJUSTMENT' then o.type else l.type end as eff_type, l.amount * l.direction as signed
    from ledger_entries l left join ledger_entries o on o.id = l.reverses_id
    where l.business_id = biz and l.txn_at >= p_from::timestamptz and l.txn_at < (p_to + 1)::timestamptz)
  select
    coalesce(sum(signed) filter (where eff_type in ('RENTAL_PAYMENT','ADVANCE')),0)::bigint,
    coalesce((select sum(bf.base_amount + bf.extra_charges) from booking_financials bf join bookings b on b.id = bf.booking_id
       where b.business_id = biz and b.status = 'COMPLETED' and b.actual_return_at >= p_from::timestamptz and b.actual_return_at < (p_to + 1)::timestamptz),0)::bigint,
    coalesce(sum(signed) filter (where eff_type = 'DEPOSIT_IN'),0)::bigint,
    coalesce(-sum(signed) filter (where eff_type = 'DEPOSIT_REFUND'),0)::bigint,
    coalesce(-sum(signed) filter (where eff_type = 'EXPENSE'),0)::bigint,
    coalesce(sum(signed) filter (where eff_type in ('ADDITIONAL_CHARGE','LATE_FEE')),0)::bigint
  from eff; end $$;

create or replace function vehicle_pnl(p_from date, p_to date)
returns table(vehicle_id uuid, name text, registration_no text, revenue bigint, expenses bigint, profit bigint, bookings_count bigint)
language plpgsql stable security invoker set search_path=public as $$
declare biz uuid := _biz(); begin
  return query
  with x as (
    select v.id as vid, v.name as vname, v.registration_no as reg,
      coalesce((select sum(bf.base_amount + bf.extra_charges) from booking_financials bf join bookings b on b.id = bf.booking_id
        where b.vehicle_id = v.id and b.status = 'COMPLETED' and b.actual_return_at >= p_from::timestamptz and b.actual_return_at < (p_to + 1)::timestamptz),0)::bigint as rev,
      coalesce((select sum(e.amount) from expenses e where e.vehicle_id = v.id and e.spent_on between p_from and p_to),0)::bigint as exp,
      (select count(*) from bookings b where b.vehicle_id = v.id and b.status = 'COMPLETED' and b.actual_return_at >= p_from::timestamptz and b.actual_return_at < (p_to + 1)::timestamptz) as cnt
    from vehicles v where v.business_id = biz)
  select vid, vname, reg, rev, exp, rev - exp, cnt from x order by vname;
end $$;

-- live status: stored status, plus BOOKED when a confirmed booking starts within 24h
create or replace view vehicles_live with (security_invoker = true) as
select v.*, case when v.status = 'AVAILABLE' and exists (select 1 from bookings b where b.vehicle_id = v.id and b.status = 'CONFIRMED'
        and b.start_at <= now() + interval '24 hours' and b.expected_return_at > now()) then 'BOOKED'::vehicle_status else v.status end as live_status
from vehicles v;

create or replace function dashboard_summary() returns jsonb language plpgsql stable security invoker set search_path=public as $$
declare biz uuid := _biz(); r jsonb; tz text; d date; begin
  select timezone into tz from business_settings where business_id = biz;
  d := (now() at time zone coalesce(tz,'Asia/Kolkata'))::date;
  select jsonb_build_object(
    'total_vehicles', (select count(*) from vehicles where business_id = biz and status <> 'INACTIVE'),
    'available', (select count(*) from vehicles_live where business_id = biz and live_status = 'AVAILABLE'),
    'booked', (select count(*) from vehicles_live where business_id = biz and live_status = 'BOOKED'),
    'booked_today', (select count(distinct vehicle_id) from bookings where business_id = biz and status = 'CONFIRMED' and (start_at at time zone coalesce(tz,'Asia/Kolkata'))::date = d),
    'rented', (select count(*) from vehicles where business_id = biz and status = 'RENTED'),
    'maintenance', (select count(*) from vehicles where business_id = biz and status = 'MAINTENANCE'),
    'pickups_today', (select count(*) from bookings where business_id = biz and status = 'CONFIRMED' and (start_at at time zone coalesce(tz,'Asia/Kolkata'))::date = d),
    'returns_today', (select count(*) from bookings where business_id = biz and status in ('ACTIVE','OVERDUE') and (expected_return_at at time zone coalesce(tz,'Asia/Kolkata'))::date = d),
    'overdue', (select count(*) from bookings where business_id = biz and (status = 'OVERDUE' or (status = 'ACTIVE' and expected_return_at < now()))),
    'pending_balance', (select coalesce(sum(outstanding),0) from booking_financials where business_id = biz and status in ('ACTIVE','OVERDUE','COMPLETED') and outstanding > 0),
    'deposits_held', (select coalesce(sum(deposit_held),0) from booking_financials where business_id = biz),
    'expiring_documents', (select count(*) from vehicle_documents where business_id = biz and expires_on is not null and expires_on <= d + 30),
    'maintenance_due', (select count(*) from maintenance_reminders where business_id = biz and done_at is null and due_on is not null and due_on <= d + 14)
  ) into r;
  return r; end $$;
