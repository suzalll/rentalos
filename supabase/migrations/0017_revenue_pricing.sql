-- 0017: AI revenue manager (rules over real data) and demand-aware promotions. Nothing here discounts anything without owner approval.
alter table business_settings
  add column if not exists promo_max_discount_pct int not null default 10, add column if not exists promo_min_margin_pct int not null default 20;
alter table business_settings drop constraint if exists bs_promo_chk;
alter table business_settings add constraint bs_promo_chk check (promo_max_discount_pct between 0 and 50 and promo_min_margin_pct between 0 and 95);
create table promotions (
  id uuid primary key default gen_random_uuid(), business_id uuid not null references businesses on delete cascade,
  vehicle_id uuid not null, from_date date not null, to_date date not null, discount_pct int not null check (discount_pct between 1 and 50),
  status text not null default 'PROPOSED' check (status in ('PROPOSED','APPROVED','REJECTED','ENDED')), reason text not null, expected jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(), decided_by uuid, decided_at timestamptz, check (to_date >= from_date),
  foreign key (vehicle_id, business_id) references vehicles (id, business_id)
);
alter table promotions enable row level security;
create policy promotions_owner on promotions for select using (business_id = current_business_id() and is_owner());
alter table bookings add column if not exists promo_id uuid references promotions;

create or replace function _promo_for(p_biz uuid, p_vehicle uuid, p_start timestamptz, p_end timestamptz) returns promotions language plpgsql stable security definer set search_path=public as $$
declare tz text; p promotions; begin select timezone into tz from business_settings where business_id = p_biz;
  select * into p from promotions where business_id = p_biz and vehicle_id = p_vehicle and status = 'APPROVED'
    and from_date <= (p_start at time zone tz)::date and to_date >= ((p_end - interval '1 second') at time zone tz)::date order by discount_pct desc limit 1;
  return p; end $$;

create or replace function engine_calculate_price(p_biz uuid, p_vehicle uuid, p_start timestamptz, p_end timestamptz) returns jsonb
language plpgsql security definer set search_path=public as $$
declare v vehicles; amt bigint; pr promotions; disc bigint := 0; begin perform _engine_enter(p_biz);
  select * into v from vehicles where id = p_vehicle and business_id = p_biz; if not found then raise exception 'NOT_FOUND: vehicle'; end if;
  amt := calc_rental_amount(v.rate_hour, v.rate_day, v.rate_week, p_start, p_end);
  pr := _promo_for(p_biz, p_vehicle, p_start, p_end); if pr.id is not null then disc := round(amt * pr.discount_pct / 100.0); end if;
  return jsonb_build_object('rental_paise', amt - disc, 'list_rental_paise', amt, 'deposit_paise', v.deposit, 'total_due_paise', amt - disc + v.deposit, 'currency', 'INR', 'discount_paise', disc, 'promotion_id', pr.id); end $$;

-- the booking carries the approved promotion price
create or replace function engine_create_booking(p_biz uuid, p_hold uuid, p_name text, p_phone text, p_source text, p_utm jsonb default null) returns bookings
language plpgsql security definer set search_path=public as $$
declare h booking_holds; c customers; bk bookings; pr promotions; ph text := regexp_replace(coalesce(p_phone,''), '[^0-9+]', '', 'g'); mins int; begin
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
  pr := _promo_for(p_biz, h.vehicle_id, h.start_at, h.end_at);
  update bookings set source = p_source, utm = p_utm, hold_id = h.id, promo_id = pr.id, base_amount = case when pr.id is null then base_amount else base_amount - round(base_amount * pr.discount_pct / 100.0) end where id = bk.id returning * into bk;
  select hold_minutes into mins from business_settings where business_id = p_biz;
  update booking_holds set booking_id = bk.id, expires_at = now() + make_interval(mins => greatest(mins, 15)) where id = h.id;
  return bk; end $$;

-- suggestions: only idle days on weekdays with weak demand, only if the discounted price still clears the margin floor, at most 3 per run
create or replace function promo_suggest() returns int language plpgsql security definer set search_path=public as $$
declare biz uuid := _biz(); s business_settings; tz text; total int; avgd numeric; v record; d date; made int := 0; ws date; we date; dow_n int; cost_day numeric; rental_days numeric; price_after numeric; disc int; margin numeric; cnt int; rows_ int := 0; begin
  if not is_owner() then raise exception 'FORBIDDEN: owner role required' using errcode='42501'; end if;
  select * into s from business_settings where business_id = biz; tz := s.timezone;
  select count(*) into total from bookings where business_id = biz and status in ('CONFIRMED','ACTIVE','OVERDUE','COMPLETED') and start_at > now() - interval '90 days' and start_at < now();
  if total < 10 or s.promo_max_discount_pct = 0 then return 0; end if;   -- not enough history to call any day weak
  avgd := total / 7.0;
  for v in select ve.id, ve.rate_day, ve.name,
      (select count(*) from bookings b where b.vehicle_id = ve.id and b.status in ('CONFIRMED','ACTIVE','OVERDUE','COMPLETED') and b.start_at > now() - interval '90 days') bk90
    from vehicles ve where ve.business_id = biz and ve.status not in ('INACTIVE','MAINTENANCE') and ve.rate_day > 0 order by 4 asc loop
    exit when made >= 3;
    select coalesce(sum(extract(epoch from (least(coalesce(b.actual_return_at, b.expected_return_at), now()) - greatest(b.start_at, now() - interval '90 days'))) / 86400.0), 0) into rental_days
      from bookings b where b.vehicle_id = v.id and b.status in ('ACTIVE','OVERDUE','COMPLETED') and b.expected_return_at > now() - interval '90 days';
    select coalesce(sum(amount), 0) / greatest(rental_days, 1) into cost_day from expenses where vehicle_id = v.id and spent_on > current_date - 90;
    disc := s.promo_max_discount_pct; price_after := v.rate_day * (100 - disc) / 100.0; margin := (price_after - cost_day) / price_after * 100;
    continue when margin < s.promo_min_margin_pct;
    ws := null; we := null;
    for d in select g::date from generate_series(((now() at time zone tz)::date + 1), ((now() at time zone tz)::date + 14), interval '1 day') g loop
      select count(*) into dow_n from bookings where business_id = biz and status in ('CONFIRMED','ACTIVE','OVERDUE','COMPLETED') and start_at > now() - interval '90 days' and start_at < now() and extract(dow from (start_at at time zone tz)) = extract(dow from d);
      select count(*) into cnt from bookings b where b.vehicle_id = v.id and b.status in ('CONFIRMED','ACTIVE','OVERDUE') and b.period && tstzrange((d::timestamp at time zone tz), ((d + 1)::timestamp at time zone tz), '[)');
      if dow_n < avgd * 0.8 and cnt = 0 and not exists (select 1 from booking_holds h where h.vehicle_id = v.id and h.status = 'ACTIVE' and h.period && tstzrange((d::timestamp at time zone tz), ((d + 1)::timestamp at time zone tz), '[)')) then
        if ws is null then ws := d; end if; we := d;
      elsif ws is not null then exit; end if;
    end loop;
    continue when ws is null;
    continue when exists (select 1 from promotions p where p.vehicle_id = v.id and p.status in ('PROPOSED','APPROVED') and p.from_date <= we and p.to_date >= ws);
    insert into promotions(business_id, vehicle_id, from_date, to_date, discount_pct, reason, expected)
    values (biz, v.id, ws, we, disc, format('%s has no booking from %s to %s, and those weekdays are weak: fewer than 80%% of the average bookings per weekday over the last 90 days (%s bookings in total).', v.name, ws, we, total),
      jsonb_build_object('price_before_paise', v.rate_day, 'price_after_paise', round(price_after), 'variable_cost_per_day_paise', round(cost_day), 'contribution_per_day_paise', round(price_after - cost_day), 'margin_pct', round(margin), 'basis', 'last 90 days of your own bookings and expenses'));
    made := made + 1;
  end loop;
  return made; end $$;

create or replace function promo_decide(p_id uuid, p_approve boolean) returns void language plpgsql security definer set search_path=public as $$
begin if not is_owner() then raise exception 'FORBIDDEN: owner role required' using errcode='42501'; end if;
  update promotions set status = case when p_approve then 'APPROVED' else 'REJECTED' end, decided_by = auth.uid(), decided_at = now() where id = p_id and business_id = _biz() and status = 'PROPOSED';
  if not found then raise exception 'NOT_FOUND: proposal'; end if; end $$;

-- attributed result and an honest incremental ESTIMATE (baseline = the vehicle's own booking rate in the 28 days before)
create or replace function promo_result(p_id uuid) returns jsonb language plpgsql security definer set search_path=public as $$
declare p promotions; biz uuid := _biz(); n int; rev bigint; base numeric; days int; begin
  if not is_owner() then raise exception 'FORBIDDEN: owner role required' using errcode='42501'; end if;
  select * into p from promotions where id = p_id and business_id = biz; if not found then raise exception 'NOT_FOUND: promotion'; end if;
  select count(*), coalesce(sum(base_amount),0) into n, rev from bookings where promo_id = p_id and status in ('CONFIRMED','ACTIVE','OVERDUE','COMPLETED');
  select count(*) / 28.0 into base from bookings where vehicle_id = p.vehicle_id and promo_id is null and status in ('CONFIRMED','ACTIVE','OVERDUE','COMPLETED') and start_at >= p.from_date - 28 and start_at < p.from_date;
  days := p.to_date - p.from_date + 1;
  return jsonb_build_object('promo_bookings', n, 'revenue_paise', rev, 'baseline_expected_bookings', round(base * days, 2), 'incremental_estimate', round(n - base * days, 2), 'note', 'Estimate only. Bookings that would have happened anyway are subtracted using the previous 28 days.'); end $$;

create or replace function daily_brief() returns jsonb language plpgsql security definer set search_path=public as $$
declare biz uuid := _biz(); own boolean := is_owner(); tz text; d date; r jsonb; recs jsonb := '[]'::jsonb; n int; fleet int; util numeric; ov int; enq int; pend bigint; idle int; conv numeric; avgv numeric; begin
  select timezone into tz from business_settings where business_id = biz; d := (now() at time zone tz)::date;
  select count(*) into fleet from vehicles where business_id = biz and status not in ('INACTIVE');
  select coalesce(sum(extract(epoch from (least(tstzrange_upper, now()) - greatest(tstzrange_lower, now() - interval '30 days')))) / 3600.0, 0) into util from (select upper(period) tstzrange_upper, lower(period) tstzrange_lower from bookings where business_id = biz and status in ('ACTIVE','OVERDUE','COMPLETED') and expected_return_at > now() - interval '30 days' and start_at < now()) x;
  util := case when fleet = 0 then 0 else round(util / (fleet * 24 * 30.0) * 100, 1) end;
  select count(*) into ov from bookings where business_id = biz and (status = 'OVERDUE' or (status = 'ACTIVE' and expected_return_at < now()));
  select count(*) into enq from customer_enquiries where business_id = biz and status = 'NEW' and created_at < now() - interval '2 hours';
  select coalesce(sum(outstanding),0) into pend from booking_financials where business_id = biz and status in ('ACTIVE','OVERDUE','COMPLETED') and outstanding > 0;
  select count(*) into idle from vehicles v where v.business_id = biz and v.status = 'AVAILABLE' and not exists (select 1 from bookings b where b.vehicle_id = v.id and b.status in ('CONFIRMED','ACTIVE','OVERDUE') and b.period && tstzrange(now(), now() + interval '3 days'));
  if ov > 0 then recs := recs || jsonb_build_object('action', 'Call the customers whose vehicles are overdue', 'why', ov || ' booking(s) are past the return time.', 'data', jsonb_build_object('overdue', ov), 'expected_impact_paise', null, 'risks', 'Late fees accrue hourly under your rules.', 'approval_required', false); end if;
  if enq > 0 then
    select count(*) filter (where status = 'CONVERTED') * 1.0 / nullif(count(*), 0) into conv from customer_enquiries where business_id = biz and created_at > now() - interval '90 days' having count(*) >= 10;
    select avg(base_amount) into avgv from bookings where business_id = biz and status in ('CONFIRMED','ACTIVE','OVERDUE','COMPLETED') and created_at > now() - interval '90 days';
    recs := recs || jsonb_build_object('action', 'Follow up on enquiries nobody has answered', 'why', enq || ' enquiries are still NEW after 2 hours.', 'data', jsonb_build_object('unanswered', enq, 'conversion_rate', conv, 'avg_booking_paise', round(avgv)),
      'expected_impact_paise', case when conv is not null and avgv is not null then round(enq * conv * avgv) end, 'risks', case when conv is null then 'Fewer than 10 enquiries in 90 days: no reliable conversion rate, so no estimate given.' else 'Estimate uses your own last 90 days; results vary.' end, 'approval_required', false); end if;
  if pend > 0 then recs := recs || jsonb_build_object('action', 'Collect pending balances', 'why', 'Customers owe money on active or completed bookings.', 'data', jsonb_build_object('pending_paise', pend), 'expected_impact_paise', pend, 'risks', 'Some dues may be disputed.', 'approval_required', false); end if;
  if idle > 0 and own then recs := recs || jsonb_build_object('action', 'Review promotion suggestions for idle vehicles', 'why', idle || ' available vehicle(s) have no booking in the next 3 days.', 'data', jsonb_build_object('idle', idle), 'expected_impact_paise', null, 'risks', 'Discounts reduce income per booking; each one needs your approval and respects your margin floor.', 'approval_required', true); end if;
  r := jsonb_build_object('date', d, 'pickups_today', (select count(*) from bookings where business_id = biz and status = 'CONFIRMED' and (start_at at time zone tz)::date = d),
    'returns_today', (select count(*) from bookings where business_id = biz and status in ('ACTIVE','OVERDUE') and (expected_return_at at time zone tz)::date = d),
    'upcoming_pickups_24h', (select count(*) from bookings where business_id = biz and status = 'CONFIRMED' and start_at between now() and now() + interval '24 hours'),
    'overdue', ov, 'idle_vehicles_3d', idle, 'unanswered_enquiries', enq, 'pending_payments_count', (select count(*) from booking_financials where business_id = biz and status in ('ACTIVE','OVERDUE','COMPLETED') and outstanding > 0),
    'fleet', fleet, 'utilisation_30d_pct', util, 'awaiting_approval', (select count(*) from booking_approvals where business_id = biz and status = 'PENDING'),
    'unconverted_leads', (select count(*) from customer_enquiries where business_id = biz and status in ('NEW','CONTACTED') and created_at > now() - interval '14 days'));
  if own then r := r || jsonb_build_object('expected_collections_paise', pend, 'revenue_30d_paise', (select coalesce(sum(amount),0) from ledger_entries where business_id = biz and type in ('RENTAL_PAYMENT','ADVANCE','LATE_FEE','ADDITIONAL_CHARGE') and direction = 1 and status = 'POSTED' and txn_at > now() - interval '30 days'),
    'expenses_30d_paise', (select coalesce(sum(amount),0) from expenses where business_id = biz and spent_on > current_date - 30)); end if;
  return r || jsonb_build_object('recommendations', recs, 'generated_at', now()); end $$;

revoke all on function _promo_for(uuid,uuid,timestamptz,timestamptz), promo_suggest(), promo_decide(uuid,boolean), promo_result(uuid), daily_brief() from public, anon;
grant execute on function promo_suggest(), promo_decide(uuid,boolean), promo_result(uuid), daily_brief() to authenticated, service_role;
grant execute on function engine_calculate_price(uuid,uuid,timestamptz,timestamptz), engine_create_booking(uuid,uuid,text,text,text,jsonb) to authenticated, service_role;
