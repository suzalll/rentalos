-- Notification generation. Idempotent: dedupe_key is unique per business, so re-running never duplicates a message.
-- Called only by trusted server code / n8n (not granted to end users).
create or replace function generate_notifications(p_business uuid, p_template text) returns int language plpgsql security definer set search_path=public as $$
declare n int := 0; tz text; owner_phone text; bname text; r record; begin
  select s.timezone, s.phone, s.display_name into tz, owner_phone, bname from business_settings s where s.business_id = p_business;
  if tz is null then raise exception 'NOT_FOUND: business'; end if;
  if p_template = 'BOOKING_CONFIRMATION' then
    for r in select b.id, c.id cid, c.phone, c.full_name, v.name vname, b.reference, b.start_at from bookings b join customers c on c.id=b.customer_id join vehicles v on v.id=b.vehicle_id
             where b.business_id=p_business and b.status='CONFIRMED' and b.created_at > now() - interval '7 days' loop
      insert into notifications(business_id,template,recipient,customer_id,booking_id,dedupe_key,body)
      values (p_business,p_template,r.phone,r.cid,r.id,'BC:'||r.id, format('Hi %s, your booking %s for %s is confirmed. Pickup: %s.', r.full_name, r.reference, r.vname, to_char(r.start_at at time zone tz,'DD Mon HH12:MI AM')))
      on conflict (business_id,dedupe_key) do nothing; if found then n := n+1; end if; end loop;
  elsif p_template = 'PICKUP_REMINDER' then
    for r in select b.id, c.id cid, c.phone, c.full_name, v.name vname, b.start_at from bookings b join customers c on c.id=b.customer_id join vehicles v on v.id=b.vehicle_id
             where b.business_id=p_business and b.status='CONFIRMED' and b.start_at between now() and now() + interval '3 hours' loop
      insert into notifications(business_id,template,recipient,customer_id,booking_id,dedupe_key,body)
      values (p_business,p_template,r.phone,r.cid,r.id,'PR:'||r.id, format('Reminder: your %s pickup is at %s. Please carry your ID and driving licence.', r.vname, to_char(r.start_at at time zone tz,'HH12:MI AM')))
      on conflict (business_id,dedupe_key) do nothing; if found then n := n+1; end if; end loop;
  elsif p_template = 'RETURN_REMINDER' then
    for r in select b.id, c.id cid, c.phone, v.name vname, b.expected_return_at from bookings b join customers c on c.id=b.customer_id join vehicles v on v.id=b.vehicle_id
             where b.business_id=p_business and b.status='ACTIVE' and b.expected_return_at between now() and now() + interval '3 hours' loop
      insert into notifications(business_id,template,recipient,customer_id,booking_id,dedupe_key,body)
      values (p_business,p_template,r.phone,r.cid,r.id,'RR:'||r.id, format('Reminder: %s is due back at %s. Late returns are charged hourly.', r.vname, to_char(r.expected_return_at at time zone tz,'HH12:MI AM')))
      on conflict (business_id,dedupe_key) do nothing; if found then n := n+1; end if; end loop;
  elsif p_template = 'OVERDUE_ALERT' then
    perform mark_overdue(p_business);
    for r in select b.id, c.full_name, c.phone, v.name vname, b.reference, b.expected_return_at from bookings b join customers c on c.id=b.customer_id join vehicles v on v.id=b.vehicle_id where b.business_id=p_business and b.status='OVERDUE' loop
      insert into notifications(business_id,template,recipient,booking_id,dedupe_key,body)
      values (p_business,p_template,owner_phone,r.id,'OD:'||r.id||':'||to_char(now() at time zone tz,'YYYYMMDD'), format('OVERDUE: %s (%s) with %s %s was due %s.', r.vname, r.reference, r.full_name, r.phone, to_char(r.expected_return_at at time zone tz,'DD Mon HH12:MI AM')))
      on conflict (business_id,dedupe_key) do nothing; if found then n := n+1; end if; end loop;
  elsif p_template = 'PENDING_PAYMENT' then
    for r in select b.id, c.id cid, c.phone, c.full_name, f.outstanding, b.reference from booking_financials f join bookings b on b.id=f.booking_id join customers c on c.id=b.customer_id where b.business_id=p_business and f.status='COMPLETED' and f.outstanding>0 loop
      insert into notifications(business_id,template,recipient,customer_id,booking_id,dedupe_key,body)
      values (p_business,p_template,r.phone,r.cid,r.id,'PP:'||r.id||':'||to_char(now() at time zone tz,'IYYY-IW'), format('Hi %s, a balance of Rs %s is pending for booking %s. Please pay at your earliest.', r.full_name, (r.outstanding/100.0)::numeric(12,2), r.reference))
      on conflict (business_id,dedupe_key) do nothing; if found then n := n+1; end if; end loop;
  elsif p_template = 'DOC_EXPIRY' then
    for r in select d.id, d.doc_type, d.expires_on, v.name vname from vehicle_documents d join vehicles v on v.id=d.vehicle_id where d.business_id=p_business and d.expires_on is not null and d.expires_on <= (now() at time zone tz)::date + 30 loop
      insert into notifications(business_id,template,recipient,dedupe_key,body)
      values (p_business,p_template,owner_phone,'DE:'||r.id||':'||case when r.expires_on < (now() at time zone tz)::date then 'expired' when r.expires_on <= (now() at time zone tz)::date + 7 then 'w1' else 'w4' end, format('%s: %s %s on %s.', r.vname, r.doc_type, case when r.expires_on < (now() at time zone tz)::date then 'EXPIRED' else 'expires' end, to_char(r.expires_on,'DD Mon YYYY')))
      on conflict (business_id,dedupe_key) do nothing; if found then n := n+1; end if; end loop;
  elsif p_template = 'MAINTENANCE_REMINDER' then
    for r in select m.id, m.title, m.due_on, v.name vname from maintenance_reminders m join vehicles v on v.id=m.vehicle_id where m.business_id=p_business and m.done_at is null and m.due_on is not null and m.due_on <= (now() at time zone tz)::date + 14 loop
      insert into notifications(business_id,template,recipient,dedupe_key,body)
      values (p_business,p_template,owner_phone,'MR:'||r.id, format('Maintenance due: %s for %s on %s.', r.title, r.vname, to_char(r.due_on,'DD Mon YYYY')))
      on conflict (business_id,dedupe_key) do nothing; if found then n := n+1; end if; end loop;
  elsif p_template = 'RECEIPT' then
    for r in select b.id, c.id cid, c.phone, c.full_name, b.reference, f.paid from bookings b join customers c on c.id=b.customer_id join booking_financials f on f.booking_id=b.id where b.business_id=p_business and b.status='COMPLETED' and b.actual_return_at > now() - interval '7 days' loop
      insert into notifications(business_id,template,recipient,customer_id,booking_id,dedupe_key,body,payload)
      values (p_business,p_template,r.phone,r.cid,r.id,'RC:'||r.id, format('Thank you %s. Your receipt for booking %s is ready (paid Rs %s).', r.full_name, r.reference, (r.paid/100.0)::numeric(12,2)), jsonb_build_object('receipt_path','/bookings/'||r.id||'/receipt'))
      on conflict (business_id,dedupe_key) do nothing; if found then n := n+1; end if; end loop;
  elsif p_template in ('DAILY_REPORT','WEEKLY_REPORT') then
    declare d1 date := (now() at time zone tz)::date; d0 date; collected bigint; deps bigint; exps bigint; rented int; pick int; ret int; od int; pend bigint; held bigint; body text;
    begin
      d0 := case when p_template='DAILY_REPORT' then d1 else d1 - 6 end;
      select coalesce(sum(l.amount*l.direction) filter (where coalesce(o.type,l.type) in ('RENTAL_PAYMENT','ADVANCE')),0),
             coalesce(sum(l.amount*l.direction) filter (where coalesce(o.type,l.type)='DEPOSIT_IN'),0),
             coalesce(-sum(l.amount*l.direction) filter (where coalesce(o.type,l.type)='EXPENSE'),0)
        into collected, deps, exps from ledger_entries l left join ledger_entries o on o.id=l.reverses_id where l.business_id=p_business and (l.txn_at at time zone tz)::date between d0 and d1;
      select count(*) into rented from vehicles where business_id=p_business and status='RENTED';
      select count(*) into pick from bookings where business_id=p_business and status='CONFIRMED' and (start_at at time zone tz)::date = d1;
      select count(*) into ret from bookings where business_id=p_business and status in ('ACTIVE','OVERDUE') and (expected_return_at at time zone tz)::date <= d1;
      select count(*) into od from bookings where business_id=p_business and status='OVERDUE';
      select coalesce(sum(outstanding),0), coalesce(sum(deposit_held),0) into pend, held from booking_financials where business_id=p_business and status in ('ACTIVE','OVERDUE','COMPLETED') ;
      body := format('%s report for %s (%s to %s): rental collected Rs %s (cash received, not calculated revenue); deposits collected Rs %s (not revenue); expenses recorded Rs %s. Rented now %s, pickups today %s, returns due %s, overdue %s. Outstanding Rs %s. Deposits held Rs %s.',
        case when p_template='DAILY_REPORT' then 'Daily' else 'Weekly' end, bname, d0, d1, (collected/100.0)::numeric(12,2), (deps/100.0)::numeric(12,2), (exps/100.0)::numeric(12,2), rented, pick, ret, od, (pend/100.0)::numeric(12,2), (held/100.0)::numeric(12,2));
      insert into notifications(business_id,template,recipient,dedupe_key,body)
      values (p_business,p_template,owner_phone,case when p_template='DAILY_REPORT' then 'DR:'||d1 else 'WR:'||to_char(d1,'IYYY-IW') end, body) on conflict (business_id,dedupe_key) do nothing;
      if found then n := n+1; end if;
    end;
  else raise exception 'VALIDATION: unknown template %', p_template; end if;
  return n;
end $$;
do $$ begin if exists (select 1 from pg_roles where rolname='service_role') then grant execute on function generate_notifications(uuid,text) to service_role; end if; end $$;
revoke execute on function generate_notifications(uuid,text) from public;

create or replace function mark_notification_manual(p_id uuid) returns void language plpgsql security definer set search_path=public as $$
begin
  update notifications set status='SENT', sent_at=now(), last_error='sent manually by staff' where id=p_id and business_id=_biz() and status<>'SENT';
end $$;
do $$ begin if exists (select 1 from pg_roles where rolname='authenticated') then grant execute on function mark_notification_manual(uuid) to authenticated; end if; end $$;
