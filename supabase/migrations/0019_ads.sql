-- 0019: ads intelligence. Campaign + daily metrics (pulled by a provider adapter), attribution to bookings via utm, ROAS, recommendations that need owner approval.
-- Nothing here changes a budget or pauses a campaign on an ad platform. An approved recommendation is a recorded decision for the owner to apply.
alter table business_settings add column if not exists ads_target_cpb_paise bigint not null default 0 check (ads_target_cpb_paise >= 0), add column if not exists ads_min_spend_paise bigint not null default 100000 check (ads_min_spend_paise >= 0);
create table ad_campaigns (
  id uuid primary key default gen_random_uuid(), business_id uuid not null references businesses on delete cascade,
  platform text not null check (platform in ('META','GOOGLE')), external_id text not null, name text not null, utm_campaign text not null,
  status text not null default 'ACTIVE' check (status in ('ACTIVE','PAUSED','ENDED')), daily_budget_paise bigint not null default 0 check (daily_budget_paise >= 0),
  created_at timestamptz not null default now(), unique (business_id, platform, external_id), unique (business_id, utm_campaign)
);
create table ad_metrics_daily (
  campaign_id uuid not null references ad_campaigns on delete cascade, business_id uuid not null references businesses on delete cascade, day date not null,
  spend_paise bigint not null check (spend_paise >= 0), impressions bigint not null default 0 check (impressions >= 0), clicks bigint not null default 0 check (clicks >= 0),
  platform_leads bigint not null default 0, primary key (campaign_id, day)
);
create table ad_recommendations (
  id uuid primary key default gen_random_uuid(), business_id uuid not null references businesses on delete cascade, campaign_id uuid not null references ad_campaigns,
  kind text not null check (kind in ('PAUSE','REDUCE_BUDGET','INCREASE_BUDGET','NEEDS_MORE_DATA')), reason text not null, evidence jsonb not null,
  status text not null default 'PENDING_APPROVAL' check (status in ('PENDING_APPROVAL','APPROVED','REJECTED')), dedupe_key text not null,
  created_at timestamptz not null default now(), decided_at timestamptz, unique (business_id, dedupe_key)
);
do $$ declare t text; begin foreach t in array array['ad_campaigns','ad_metrics_daily','ad_recommendations'] loop
  execute format('alter table %I enable row level security', t);
  execute format('create policy %I on %I for select using (business_id = current_business_id() and is_owner())', t||'_read', t); end loop; end $$;

-- service-side ingestion (called by the sync job with the shop id; not exposed to logged-in users)
create or replace function ads_upsert_campaign(p_biz uuid, p_platform text, p_external text, p_name text, p_utm text, p_status text, p_budget bigint) returns uuid
language plpgsql security definer set search_path=public as $$
declare id uuid; begin
  insert into ad_campaigns(business_id, platform, external_id, name, utm_campaign, status, daily_budget_paise) values (p_biz, p_platform, p_external, p_name, lower(p_utm), p_status, p_budget)
  on conflict (business_id, platform, external_id) do update set name = excluded.name, status = excluded.status, daily_budget_paise = excluded.daily_budget_paise returning ad_campaigns.id into id; return id; end $$;
create or replace function ads_ingest_metrics(p_biz uuid, p_campaign uuid, p_day date, p_spend bigint, p_impr bigint, p_clicks bigint, p_leads bigint) returns void
language plpgsql security definer set search_path=public as $$
begin if not exists (select 1 from ad_campaigns where id = p_campaign and business_id = p_biz) then raise exception 'NOT_FOUND: campaign'; end if;
  insert into ad_metrics_daily(campaign_id, business_id, day, spend_paise, impressions, clicks, platform_leads) values (p_campaign, p_biz, p_day, p_spend, p_impr, p_clicks, p_leads)
  on conflict (campaign_id, day) do update set spend_paise = excluded.spend_paise, impressions = excluded.impressions, clicks = excluded.clicks, platform_leads = excluded.platform_leads; end $$;

-- attribution: bookings whose utm.campaign matches. Revenue = rental charge (base amount) of confirmed-or-later bookings. Deposits are never revenue.
-- Contribution = revenue minus partner commission. Spend with no bookings shows cost_per_booking NULL (never invented).
create or replace function ads_attribution_report(p_from date, p_to date) returns table(campaign_id uuid, platform text, name text, spend_paise bigint, clicks bigint, confirmed_bookings bigint, revenue_paise bigint, contribution_paise bigint, cost_per_booking_paise bigint, roas numeric, contribution_roas numeric)
language plpgsql stable security definer set search_path=public as $$
declare biz uuid := current_business_id(); begin
  if not is_owner() then raise exception 'FORBIDDEN: owner role required' using errcode='42501'; end if;
  return query
  with sp as (select m.campaign_id cid, sum(m.spend_paise) s, sum(m.clicks) c from ad_metrics_daily m where m.business_id = biz and m.day between p_from and p_to group by 1),
  bk as (select ac.id cid, count(*) n, coalesce(sum(b.base_amount),0) rev, coalesce(sum(pc.amount_paise),0) com
         from bookings b join ad_campaigns ac on ac.business_id = b.business_id and ac.utm_campaign = lower(b.utm->>'campaign')
         left join partner_commissions pc on pc.booking_id = b.id and pc.status <> 'VOID'
         where b.business_id = biz and b.status in ('CONFIRMED','ACTIVE','OVERDUE','COMPLETED') and b.created_at::date between p_from and p_to group by 1)
  select ac.id, ac.platform, ac.name, coalesce(sp.s,0)::bigint, coalesce(sp.c,0)::bigint, coalesce(bk.n,0)::bigint, coalesce(bk.rev,0)::bigint, (coalesce(bk.rev,0) - coalesce(bk.com,0))::bigint,
    case when coalesce(bk.n,0) > 0 then (coalesce(sp.s,0) / bk.n)::bigint end,
    case when coalesce(sp.s,0) > 0 then round(coalesce(bk.rev,0)::numeric / sp.s, 2) end,
    case when coalesce(sp.s,0) > 0 then round((coalesce(bk.rev,0) - coalesce(bk.com,0))::numeric / sp.s, 2) end
  from ad_campaigns ac left join sp on sp.cid = ac.id left join bk on bk.cid = ac.id where ac.business_id = biz order by coalesce(sp.s,0) desc; end $$;

-- rules-based analyst, real data only. Below the owner's minimum spend it says NEEDS_MORE_DATA and never recommends a change.
create or replace function ads_recommend(p_from date, p_to date) returns int language plpgsql security definer set search_path=public as $$
declare biz uuid := current_business_id(); r record; s business_settings; k text; why text; n int := 0; key text; begin
  if not is_owner() then raise exception 'FORBIDDEN: owner role required' using errcode='42501'; end if;
  select * into s from business_settings where business_id = biz;
  for r in select * from ads_attribution_report(p_from, p_to) x where x.spend_paise > 0 loop
    k := null;
    if r.spend_paise < s.ads_min_spend_paise then k := 'NEEDS_MORE_DATA'; why := 'Spend so far is below your minimum for judging a campaign.';
    elsif r.confirmed_bookings = 0 then k := 'PAUSE'; why := 'Spend passed your minimum with no confirmed bookings attributed.';
    elsif s.ads_target_cpb_paise > 0 and r.cost_per_booking_paise > s.ads_target_cpb_paise then k := 'REDUCE_BUDGET'; why := 'Cost per confirmed booking is above your target.';
    elsif s.ads_target_cpb_paise > 0 and r.cost_per_booking_paise <= s.ads_target_cpb_paise and r.contribution_roas >= 1 and r.confirmed_bookings >= 3 then k := 'INCREASE_BUDGET'; why := 'Cost per booking is within target and contribution ROAS is at least 1.'; end if;
    if k is not null then key := 'ads:' || r.campaign_id || ':' || k || ':' || p_from || ':' || p_to;
      insert into ad_recommendations(business_id, campaign_id, kind, reason, evidence, dedupe_key) values (biz, r.campaign_id, k, why,
        jsonb_build_object('spend_paise', r.spend_paise, 'confirmed_bookings', r.confirmed_bookings, 'revenue_paise', r.revenue_paise, 'cost_per_booking_paise', r.cost_per_booking_paise, 'roas', r.roas, 'contribution_roas', r.contribution_roas, 'from', p_from, 'to', p_to), key)
      on conflict do nothing; if found then n := n + 1; end if; end if; end loop; return n; end $$;
create or replace function ads_decide(p_id uuid, p_approve boolean) returns void language plpgsql security definer set search_path=public as $$
declare biz uuid := current_business_id(); rec ad_recommendations; begin
  if not is_owner() then raise exception 'FORBIDDEN: owner role required' using errcode='42501'; end if;
  select * into rec from ad_recommendations where id = p_id and business_id = biz; if not found then raise exception 'NOT_FOUND: recommendation'; end if;
  if rec.status <> 'PENDING_APPROVAL' then raise exception 'VALIDATION: already decided'; end if;
  if rec.kind = 'NEEDS_MORE_DATA' and p_approve then raise exception 'VALIDATION: nothing to approve, this is a note'; end if;
  update ad_recommendations set status = case when p_approve then 'APPROVED' else 'REJECTED' end, decided_at = now() where id = p_id; end $$;
revoke all on function ads_upsert_campaign(uuid,text,text,text,text,text,bigint), ads_ingest_metrics(uuid,uuid,date,bigint,bigint,bigint,bigint) from public, anon, authenticated;
grant execute on function ads_upsert_campaign(uuid,text,text,text,text,text,bigint), ads_ingest_metrics(uuid,uuid,date,bigint,bigint,bigint,bigint) to service_role;
revoke all on function ads_attribution_report(date,date), ads_recommend(date,date), ads_decide(uuid,boolean) from public;
grant execute on function ads_attribution_report(date,date), ads_recommend(date,date), ads_decide(uuid,boolean) to authenticated, service_role;
