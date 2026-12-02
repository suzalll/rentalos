-- 0016: voice receptionist data layer: call log, routing settings, recording consent and retention. Provider calls are adapters in app code (not live-tested).
alter table business_settings
  add column if not exists voice_enabled boolean not null default false,
  add column if not exists voice_ring_seconds int not null default 20,
  add column if not exists voice_recording_enabled boolean not null default false,
  add column if not exists voice_retention_days int not null default 30,
  add column if not exists voice_disclosure text not null default 'This call may be handled by an automated assistant. Press 0 any time to reach a person.';
alter table business_settings drop constraint if exists bs_voice_chk;
alter table business_settings add constraint bs_voice_chk check (voice_ring_seconds between 5 and 60 and voice_retention_days between 1 and 365);
create table call_logs (
  id uuid primary key default gen_random_uuid(), business_id uuid not null references businesses on delete cascade,
  provider text not null, provider_call_id text not null, from_phone text, started_at timestamptz not null default now(), duration_s int not null default 0,
  outcome text not null check (outcome in ('ANSWERED_BY_SHOP','AI_HANDLED','AI_TRANSFERRED','MISSED','VOICEMAIL')),
  summary text, transcript text, recording_url text, recording_consent boolean not null default false, recording_expires_at timestamptz,
  booking_id uuid, provider_cost_paise bigint, unique (provider, provider_call_id)
);
alter table call_logs enable row level security;
create policy call_logs_read on call_logs for select using (business_id = current_business_id() and is_ops());
create or replace function voice_record_call(p_biz uuid, p_provider text, p_call_id text, p_from text, p_started timestamptz, p_duration int, p_outcome text, p_summary text, p_transcript text, p_recording_url text, p_consent boolean, p_cost bigint) returns uuid
language plpgsql security definer set search_path=public as $$
declare s business_settings; id uuid; keep boolean; begin
  if auth.uid() is not null then raise exception 'FORBIDDEN: service side only' using errcode='42501'; end if;
  select * into s from business_settings where business_id = p_biz; if not found then raise exception 'NOT_FOUND: business'; end if;
  keep := coalesce(p_consent,false) and s.voice_recording_enabled and p_recording_url is not null;  -- no consent, no recording stored
  insert into call_logs(business_id, provider, provider_call_id, from_phone, started_at, duration_s, outcome, summary, transcript, recording_url, recording_consent, recording_expires_at, provider_cost_paise)
  values (p_biz, p_provider, p_call_id, left(regexp_replace(coalesce(p_from,''), '[^0-9+]', '', 'g'), 16), coalesce(p_started, now()), greatest(coalesce(p_duration,0),0), p_outcome, left(p_summary, 2000), case when keep then left(p_transcript, 20000) else null end,
    case when keep then p_recording_url end, keep, case when keep then now() + make_interval(days => s.voice_retention_days) end, p_cost)
  on conflict (provider, provider_call_id) do nothing returning call_logs.id into id;
  return id; end $$;
create or replace function voice_purge_expired() returns int language plpgsql security definer set search_path=public as $$
declare n int; begin update call_logs set recording_url = null, transcript = null, recording_consent = false where recording_expires_at is not null and recording_expires_at <= now() and recording_url is not null; get diagnostics n = row_count; return n; end $$;
create or replace function voice_usage(p_year int, p_month int) returns jsonb language plpgsql security definer set search_path=public as $$
declare biz uuid := _biz(); begin if not is_owner() then raise exception 'FORBIDDEN: owner role required' using errcode='42501'; end if;
  return (select jsonb_build_object('calls', count(*), 'ai_handled', count(*) filter (where outcome like 'AI%'), 'missed', count(*) filter (where outcome = 'MISSED'), 'minutes', round(coalesce(sum(duration_s),0)/60.0, 1), 'provider_cost_paise', sum(provider_cost_paise))
    from call_logs where business_id = biz and started_at >= make_date(p_year, p_month, 1) and started_at < make_date(p_year, p_month, 1) + interval '1 month'); end $$;
revoke all on function voice_record_call(uuid,text,text,text,timestamptz,int,text,text,text,text,boolean,bigint), voice_purge_expired(), voice_usage(int,int) from public, anon;
grant execute on function voice_record_call(uuid,text,text,text,timestamptz,int,text,text,text,text,boolean,bigint), voice_purge_expired() to service_role;
grant execute on function voice_usage(int,int) to authenticated, service_role;
