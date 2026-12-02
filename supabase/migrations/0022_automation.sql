-- 0022: automation runner state. NOT approved for push. Jobs are written by the server runner; the owner can read them and approve or reject runs that would touch the outside world.
create table automation_settings (
  business_id uuid not null references businesses on delete cascade, job_key text not null check (job_key ~ '^[a-z_]{3,40}$'),
  enabled boolean not null default true, mode text not null default 'DRY_RUN' check (mode in ('DRY_RUN','LIVE')), updated_at timestamptz not null default now(),
  primary key (business_id, job_key));
create table automation_runs (
  id uuid primary key default gen_random_uuid(), business_id uuid not null references businesses on delete cascade, job_key text not null check (job_key ~ '^[a-z_]{3,40}$'),
  idempotency_key text not null check (length(idempotency_key) between 1 and 120), mode text not null check (mode in ('DRY_RUN','LIVE')),
  status text not null default 'QUEUED' check (status in ('QUEUED','PENDING_APPROVAL','RUNNING','SUCCEEDED','FAILED','SKIPPED','REJECTED')),
  attempts int not null default 0, max_attempts int not null default 3 check (max_attempts between 1 and 10), next_attempt_at timestamptz not null default now(),
  approved_by uuid, approved_at timestamptz, log jsonb not null default '[]'::jsonb, error text, started_at timestamptz, finished_at timestamptz, created_at timestamptz not null default now(),
  unique (business_id, job_key, idempotency_key));
create index automation_runs_due on automation_runs (business_id, status, next_attempt_at);
create table automation_alerts (
  id uuid primary key default gen_random_uuid(), business_id uuid not null references businesses on delete cascade, run_id uuid references automation_runs on delete set null,
  job_key text not null, message text not null, acknowledged boolean not null default false, created_at timestamptz not null default now());
do $$ declare t text; begin foreach t in array array['automation_settings','automation_runs','automation_alerts'] loop
  execute format('alter table %I enable row level security', t);
  execute format('create policy %I on %I for select using (business_id = current_business_id() and is_owner())', t || '_owner_read', t);
  execute format('revoke insert, update, delete on %I from public, anon, authenticated', t); end loop; end $$;
-- the owner decides on a run that needs approval
create or replace function automation_decide(p_run uuid, p_approve boolean) returns void language plpgsql security definer set search_path=public as $$
begin
  if not is_owner() then raise exception 'FORBIDDEN: owner role required' using errcode='42501'; end if;
  update automation_runs set status = case when p_approve then 'QUEUED' else 'REJECTED' end, approved_by = auth.uid(), approved_at = now(), next_attempt_at = now()
   where id = p_run and business_id = current_business_id() and status = 'PENDING_APPROVAL';
  if not found then raise exception 'NOT_FOUND: run waiting for approval'; end if; end $$;
-- the owner picks dry run or live per job. Live is refused unless the provider behind the job is Connected.
create or replace function automation_set(p_job text, p_enabled boolean, p_mode text, p_provider text) returns void language plpgsql security definer set search_path=public as $$
declare biz uuid := current_business_id(); begin
  if not is_owner() then raise exception 'FORBIDDEN: owner role required' using errcode='42501'; end if;
  if p_mode = 'LIVE' and p_provider is not null and not exists (select 1 from integration_status where business_id = biz and provider = p_provider and status = 'CONNECTED') then
    raise exception 'NOT_CONNECTED: connect and test % before going live', p_provider using errcode='P0001'; end if;
  insert into automation_settings(business_id, job_key, enabled, mode) values (biz, p_job, p_enabled, p_mode)
  on conflict (business_id, job_key) do update set enabled = p_enabled, mode = p_mode, updated_at = now(); end $$;
revoke all on function automation_decide(uuid,boolean), automation_set(text,boolean,text,text) from public, anon; grant execute on function automation_decide(uuid,boolean), automation_set(text,boolean,text,text) to authenticated, service_role;
-- housekeeping: the existing voice_purge_expired() is service-only and purges every shop at once. This per-shop version keeps the job tenant isolated.
create or replace function voice_purge_expired_biz(p_biz uuid) returns int language plpgsql security definer set search_path=public as $$
declare n int; begin update call_logs set recording_url = null, transcript = null, recording_consent = false where business_id = p_biz and recording_expires_at is not null and recording_expires_at <= now() and recording_url is not null; get diagnostics n = row_count; return n; end $$;
revoke all on function voice_purge_expired_biz(uuid) from public, anon, authenticated; grant execute on function voice_purge_expired_biz(uuid) to service_role;
-- attribution key: channels may send utm_campaign (the standard name). Attribution reads utm.campaign, so normalise it on every write. Found by the pilot journey test.
create or replace function _bookings_utm_norm() returns trigger language plpgsql as $$
begin
  if new.utm is not null and jsonb_typeof(new.utm) = 'object' and coalesce(new.utm->>'campaign', new.utm->>'utm_campaign') is not null then
    new.utm := new.utm || jsonb_build_object('campaign', lower(coalesce(new.utm->>'campaign', new.utm->>'utm_campaign'))); end if;
  return new; end $$;
drop trigger if exists bookings_utm_norm on bookings; create trigger bookings_utm_norm before insert or update of utm on bookings for each row execute function _bookings_utm_norm();
-- commercial configuration (platform level, service role only; shop users cannot read it). Prices are data, not code. Commissions and success fees stay OFF until approved in writing.
create table commercial_plans (
  key text primary key check (key ~ '^[A-Z0-9_]{3,30}$'), name text not null, setup_min_paise bigint not null check (setup_min_paise >= 0), setup_max_paise bigint not null, notes text,
  maintenance_billed_separately boolean not null default true, usage_billed_separately boolean not null default true, active boolean not null default true, updated_at timestamptz not null default now(),
  check (setup_max_paise >= setup_min_paise));
create table commercial_flags (
  key text primary key check (key in ('booking_commission','success_fee')), enabled boolean not null default false, approved_by text, approved_at timestamptz,
  check (not enabled or (approved_by is not null and approved_at is not null)));
alter table commercial_plans enable row level security; alter table commercial_flags enable row level security;
revoke all on commercial_plans, commercial_flags from public, anon, authenticated; grant all on commercial_plans, commercial_flags to service_role;
insert into commercial_plans(key, name, setup_min_paise, setup_max_paise, notes) values
  ('OPTION_1', 'Option 1', 1200000, 1800000, 'Setup range as given by the owner. Maintenance and third-party usage are billed separately.'),
  ('OPTION_2', 'Option 2', 2500000, 4000000, 'Setup range as given by the owner. Maintenance and third-party usage are billed separately.');
insert into commercial_flags(key, enabled) values ('booking_commission', false), ('success_fee', false);
