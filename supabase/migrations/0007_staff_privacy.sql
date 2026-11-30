-- 0007: staff privacy. Staff must not see income, profit, expenses, monthly reports or per-vehicle profit.
-- Enforced in the database, not only in the UI.
-- 1) expenses: owner only. 2) ledger EXPENSE rows (and adjustments that reverse them): owner only; staff keep payment rows they need for bookings.
create or replace function _ledger_staff_visible(p_type text, p_reverses uuid) returns boolean language sql stable security definer set search_path=public as $$
  select p_type <> 'EXPENSE' and coalesce((select o.type::text from ledger_entries o where o.id = p_reverses), '') <> 'EXPENSE' $$;
grant execute on function _ledger_staff_visible(text, uuid) to authenticated;
drop policy if exists expenses_read on expenses;
create policy expenses_read on expenses for select using (business_id = current_business_id() and is_owner());
drop policy if exists ledger_entries_read on ledger_entries;
create policy ledger_entries_read on ledger_entries for select using (business_id = current_business_id() and (is_owner() or _ledger_staff_visible(type::text, reverses_id)));
-- 3) report functions and recording expenses: owner only
create or replace function report_revenue(p_from date, p_to date)
returns table(rental_collected bigint, earned_revenue bigint, deposits_collected bigint, deposits_refunded bigint, expenses bigint, charges_raised bigint)
language plpgsql stable security invoker set search_path=public as $$
declare biz uuid := _biz(); tz text := coalesce((select timezone from business_settings where business_id = _biz()), 'Asia/Kolkata'); begin
  if not is_owner() then raise exception 'FORBIDDEN: owner role required' using errcode='42501'; end if;
  return query
  with eff as (
    select case when l.type = 'ADJUSTMENT' then o.type else l.type end as eff_type, l.amount * l.direction as signed
    from ledger_entries l left join ledger_entries o on o.id = l.reverses_id
    where l.business_id = biz and l.txn_at >= (p_from::timestamp at time zone tz) and l.txn_at < ((p_to + 1)::timestamp at time zone tz))
  select
    coalesce(sum(signed) filter (where eff_type in ('RENTAL_PAYMENT','ADVANCE')),0)::bigint,
    coalesce((select sum(bf.base_amount + bf.extra_charges) from booking_financials bf join bookings b on b.id = bf.booking_id
       where b.business_id = biz and b.status = 'COMPLETED' and b.actual_return_at >= (p_from::timestamp at time zone tz) and b.actual_return_at < ((p_to + 1)::timestamp at time zone tz)),0)::bigint,
    coalesce(sum(signed) filter (where eff_type = 'DEPOSIT_IN'),0)::bigint,
    coalesce(-sum(signed) filter (where eff_type = 'DEPOSIT_REFUND'),0)::bigint,
    coalesce(-sum(signed) filter (where eff_type = 'EXPENSE'),0)::bigint,
    coalesce(sum(signed) filter (where eff_type in ('ADDITIONAL_CHARGE','LATE_FEE')),0)::bigint
  from eff; end $$;

create or replace function vehicle_pnl(p_from date, p_to date)
returns table(vehicle_id uuid, name text, registration_no text, revenue bigint, expenses bigint, profit bigint, bookings_count bigint)
language plpgsql stable security invoker set search_path=public as $$
declare biz uuid := _biz(); tz text := coalesce((select timezone from business_settings where business_id = _biz()), 'Asia/Kolkata'); begin
  if not is_owner() then raise exception 'FORBIDDEN: owner role required' using errcode='42501'; end if;
  return query
  with x as (
    select v.id as vid, v.name as vname, v.registration_no as reg,
      coalesce((select sum(bf.base_amount + bf.extra_charges) from booking_financials bf join bookings b on b.id = bf.booking_id
        where b.vehicle_id = v.id and b.status = 'COMPLETED' and b.actual_return_at >= (p_from::timestamp at time zone tz) and b.actual_return_at < ((p_to + 1)::timestamp at time zone tz)),0)::bigint as rev,
      coalesce((select sum(e.amount) from expenses e where e.vehicle_id = v.id and e.spent_on between p_from and p_to),0)::bigint as exp,
      (select count(*) from bookings b where b.vehicle_id = v.id and b.status = 'COMPLETED' and b.actual_return_at >= (p_from::timestamp at time zone tz) and b.actual_return_at < ((p_to + 1)::timestamp at time zone tz)) as cnt
    from vehicles v where v.business_id = biz)
  select vid, vname, reg, rev, exp, rev - exp, cnt from x order by vname;
end $$;


create or replace function record_expense(p_vehicle uuid, p_category text, p_desc text, p_amount bigint, p_method pay_method, p_date date default current_date)
returns expenses language plpgsql security definer set search_path=public as $$
declare biz uuid := _biz(); le ledger_entries; ex expenses; begin
  if not is_owner() then raise exception 'FORBIDDEN: owner role required' using errcode='42501'; end if;
  if coalesce(btrim(p_category),'') = '' then raise exception 'VALIDATION: category required' using errcode='22023'; end if;
  if p_vehicle is not null then perform 1 from vehicles where id = p_vehicle and business_id = biz;
    if not found then raise exception 'NOT_FOUND: vehicle' using errcode='02000'; end if; end if;
  le := _post_ledger(null, 'EXPENSE', p_amount, p_method, p_category || coalesce(': ' || p_desc,''), null, null, p_vehicle);
  insert into expenses(business_id, vehicle_id, category, description, amount, method, spent_on, ledger_id, created_by)
  values (biz, p_vehicle, p_category, p_desc, p_amount, p_method, p_date, le.id, auth.uid()) returning * into ex;
  return ex; end $$;
