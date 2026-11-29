-- 0006: report_revenue and vehicle_pnl read date ranges in the business timezone (they used the database timezone, which is UTC, so entries made between midnight and 05:30 IST fell on the previous day).
create or replace function report_revenue(p_from date, p_to date)
returns table(rental_collected bigint, earned_revenue bigint, deposits_collected bigint, deposits_refunded bigint, expenses bigint, charges_raised bigint)
language plpgsql stable security invoker set search_path=public as $$
declare biz uuid := _biz(); tz text := coalesce((select timezone from business_settings where business_id = _biz()), 'Asia/Kolkata'); begin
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
