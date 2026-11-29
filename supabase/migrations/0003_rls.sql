-- Row Level Security: every table is tenant-scoped. Writes to bookings/ledger/inspections only via functions.
do $$ declare t text; begin
  foreach t in array array['businesses','business_settings','memberships','vehicles','vehicle_photos','vehicle_documents','maintenance_reminders',
    'customers','customer_documents','customer_feedback','bookings','booking_status_history','extension_requests','ledger_entries','expenses',
    'inspections','inspection_photos','notifications','customer_enquiries','audit_logs'] loop
    execute format('alter table %I enable row level security', t);
  end loop; end $$;

create policy biz_read on businesses for select using (id = current_business_id());
create policy settings_read on business_settings for select using (business_id = current_business_id());
create policy settings_write on business_settings for update using (business_id = current_business_id() and is_owner()) with check (business_id = current_business_id());
create policy mem_read on memberships for select using (business_id = current_business_id());
create policy mem_owner_write on memberships for all using (business_id = current_business_id() and is_owner()) with check (business_id = current_business_id());

-- read-only for all members
do $$ declare t text; begin
  foreach t in array array['booking_status_history','extension_requests','ledger_entries','inspections','inspection_photos','notifications','expenses'] loop
    execute format('create policy %I on %I for select using (business_id = current_business_id())', t||'_read', t);
  end loop; end $$;
create policy audit_read on audit_logs for select using (business_id = current_business_id() and is_owner());

-- bookings: members read; writes via functions only
create policy bookings_read on bookings for select using (business_id = current_business_id());
-- bookings notes can be edited by members (not status/amounts: guarded by trigger below)
create policy bookings_note on bookings for update using (business_id = current_business_id()) with check (business_id = current_business_id());
create or replace function _guard_booking_direct() returns trigger language plpgsql as $$
begin
  if current_user in ('authenticated','anon') then
    if new.status is distinct from old.status or new.base_amount is distinct from old.base_amount or new.start_at is distinct from old.start_at
       or new.expected_return_at is distinct from old.expected_return_at or new.vehicle_id is distinct from old.vehicle_id
       or new.customer_id is distinct from old.customer_id or new.deposit_amount is distinct from old.deposit_amount or new.actual_return_at is distinct from old.actual_return_at then
      raise exception 'FORBIDDEN: change bookings through the booking functions' using errcode='42501'; end if;
  end if; return new; end $$;
create trigger bookings_direct_guard before update on bookings for each row execute function _guard_booking_direct();

-- fleet: members read; owner writes
do $$ declare t text; begin
  foreach t in array array['vehicles','vehicle_photos','vehicle_documents','maintenance_reminders'] loop
    execute format('create policy %I on %I for select using (business_id = current_business_id())', t||'_read', t);
    execute format('create policy %I on %I for all using (business_id = current_business_id() and is_owner()) with check (business_id = current_business_id() and is_owner())', t||'_owner', t);
  end loop; end $$;

-- customers: members read/insert/update (restriction fields guarded by trigger); delete owner only
create policy customers_read on customers for select using (business_id = current_business_id());
create policy customers_ins on customers for insert with check (business_id = current_business_id());
create policy customers_upd on customers for update using (business_id = current_business_id()) with check (business_id = current_business_id());
create policy customers_del on customers for delete using (business_id = current_business_id() and is_owner());
create policy cfeed_read on customer_feedback for select using (business_id = current_business_id());
create policy cfeed_ins on customer_feedback for insert with check (business_id = current_business_id());
-- identity document images: owner only
create policy cdocs_owner on customer_documents for all using (business_id = current_business_id() and is_owner()) with check (business_id = current_business_id() and is_owner());

-- enquiries: members read/update/insert
create policy enq_read on customer_enquiries for select using (business_id = current_business_id());
create policy enq_ins on customer_enquiries for insert with check (business_id = current_business_id());
create policy enq_upd on customer_enquiries for update using (business_id = current_business_id()) with check (business_id = current_business_id());

-- views must not be callable by anon; function exposure
revoke all on all functions in schema public from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function create_booking, confirm_booking, cancel_booking, request_extension, decide_extension, record_payment, refund_deposit,
      add_charge, adjust_ledger, record_expense, pickup_vehicle, return_vehicle, mark_overdue, report_revenue, vehicle_pnl, dashboard_summary,
      calc_rental_amount, calc_late_fee, _biz, current_business_id, is_owner, current_role_name to authenticated;
  end if; end $$;

-- views are security_invoker, so RLS above applies through them
