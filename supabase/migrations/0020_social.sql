-- 0020: social media studio. Drafts come from real vehicle data and real photos only. Nothing is published without owner approval. No passwords are stored; tokens live in tenant_credentials (encrypted).
create table social_accounts (
  id uuid primary key default gen_random_uuid(), business_id uuid not null references businesses on delete cascade,
  platform text not null check (platform in ('INSTAGRAM','FACEBOOK','GOOGLE_BUSINESS')), label text not null,
  status text not null default 'PENDING_CONFIG' check (status in ('PENDING_CONFIG','CONNECTED','DISCONNECTED')), created_at timestamptz not null default now(), unique (business_id, platform)
);
create table social_posts (
  id uuid primary key default gen_random_uuid(), business_id uuid not null references businesses on delete cascade,
  account_id uuid not null references social_accounts, vehicle_id uuid references vehicles, caption text not null check (length(caption) between 1 and 2200),
  media_paths text[] not null default '{}', scheduled_for timestamptz,
  status text not null default 'PENDING_APPROVAL' check (status in ('PENDING_APPROVAL','APPROVED','REJECTED','PUBLISHED','FAILED')),
  approved_by uuid, approved_at timestamptz, published_at timestamptz, external_id text, error text, dedupe_key text, created_at timestamptz not null default now(), unique (business_id, dedupe_key)
);
do $$ declare t text; begin foreach t in array array['social_accounts','social_posts'] loop
  execute format('alter table %I enable row level security', t);
  execute format('create policy %I on %I for select using (business_id = current_business_id() and is_owner())', t||'_read', t); end loop; end $$;
-- hard guard: PUBLISHED only from APPROVED with an approver; any caption or media edit after approval drops it back to pending
create or replace function _social_guard() returns trigger language plpgsql as $$
begin
  if new.status = 'PUBLISHED' and (old.status <> 'APPROVED' or new.approved_by is null) then raise exception 'VALIDATION: a post can only be published after owner approval'; end if;
  if old.status = 'APPROVED' and new.status = 'APPROVED' and (new.caption <> old.caption or new.media_paths <> old.media_paths) then new.status := 'PENDING_APPROVAL'; new.approved_by := null; new.approved_at := null; end if;
  return new; end $$;
create trigger social_guard before update on social_posts for each row execute function _social_guard();

create or replace function social_connect_account(p_platform text, p_label text) returns social_accounts language plpgsql security definer set search_path=public as $$
declare a social_accounts; begin if not is_owner() then raise exception 'FORBIDDEN: owner role required' using errcode='42501'; end if;
  insert into social_accounts(business_id, platform, label) values (current_business_id(), p_platform, p_label) on conflict (business_id, platform) do update set label = excluded.label returning * into a; return a; end $$;
-- drafts only for available vehicles that have a real photo. Caption uses stored name and the stored day rate; no discounts, claims or testimonials.
create or replace function social_generate_drafts(p_account uuid) returns int language plpgsql security definer set search_path=public as $$
declare biz uuid := current_business_id(); v record; n int := 0; cap text; shop text; begin
  if not is_owner() then raise exception 'FORBIDDEN: owner role required' using errcode='42501'; end if;
  if not exists (select 1 from social_accounts where id = p_account and business_id = biz) then raise exception 'NOT_FOUND: account'; end if;
  select name into shop from businesses where id = biz;
  for v in select ve.*, (select array_agg(storage_path order by created_at) from (select storage_path, created_at from vehicle_photos where vehicle_id = ve.id order by created_at limit 4) ph) paths
           from vehicles ve where ve.business_id = biz and ve.status = 'AVAILABLE' and exists (select 1 from vehicle_photos p where p.vehicle_id = ve.id) loop
    cap := v.name || ' available for rent at ' || shop || '.' || case when v.rate_day > 0 then ' From Rs ' || (v.rate_day / 100) || ' per day.' else '' end || ' Message us to check dates.';
    insert into social_posts(business_id, account_id, vehicle_id, caption, media_paths, dedupe_key) values (biz, p_account, v.id, cap, v.paths, 'veh:' || p_account || ':' || v.id) on conflict do nothing;
    if found then n := n + 1; end if; end loop; return n; end $$;
create or replace function social_edit(p_id uuid, p_caption text) returns void language plpgsql security definer set search_path=public as $$
begin if not is_owner() then raise exception 'FORBIDDEN: owner role required' using errcode='42501'; end if;
  update social_posts set caption = p_caption, status = 'PENDING_APPROVAL', approved_by = null, approved_at = null where id = p_id and business_id = current_business_id() and status in ('PENDING_APPROVAL','APPROVED','REJECTED');
  if not found then raise exception 'NOT_FOUND: editable post'; end if; end $$;
create or replace function social_decide(p_id uuid, p_approve boolean, p_when timestamptz default null) returns void language plpgsql security definer set search_path=public as $$
begin if not is_owner() then raise exception 'FORBIDDEN: owner role required' using errcode='42501'; end if;
  update social_posts set status = case when p_approve then 'APPROVED' else 'REJECTED' end, approved_by = case when p_approve then auth.uid() end, approved_at = case when p_approve then now() end, scheduled_for = coalesce(p_when, scheduled_for)
   where id = p_id and business_id = current_business_id() and status = 'PENDING_APPROVAL';
  if not found then raise exception 'NOT_FOUND: post awaiting approval'; end if; end $$;
create or replace function social_reschedule(p_id uuid, p_when timestamptz) returns void language plpgsql security definer set search_path=public as $$
begin if not is_owner() then raise exception 'FORBIDDEN: owner role required' using errcode='42501'; end if;
  update social_posts set scheduled_for = p_when where id = p_id and business_id = current_business_id() and status in ('PENDING_APPROVAL','APPROVED');
  if not found then raise exception 'NOT_FOUND: post'; end if; end $$;
-- service side: what the publisher job may send (approved, due, account connected)
create or replace function social_due(p_biz uuid) returns setof social_posts language sql security definer set search_path=public as $$
  select p.* from social_posts p join social_accounts a on a.id = p.account_id where p.business_id = p_biz and p.status = 'APPROVED' and a.status = 'CONNECTED' and coalesce(p.scheduled_for, now()) <= now() order by p.scheduled_for nulls first $$;
create or replace function social_mark_result(p_biz uuid, p_id uuid, p_ok boolean, p_external text, p_error text) returns void language plpgsql security definer set search_path=public as $$
begin update social_posts set status = case when p_ok then 'PUBLISHED' else 'FAILED' end, published_at = case when p_ok then now() end, external_id = p_external, error = left(p_error, 300) where id = p_id and business_id = p_biz and status = 'APPROVED';
  if not found then raise exception 'NOT_FOUND: approved post'; end if; end $$;
revoke all on function social_due(uuid), social_mark_result(uuid,uuid,boolean,text,text) from public, anon, authenticated;
grant execute on function social_due(uuid), social_mark_result(uuid,uuid,boolean,text,text) to service_role;
revoke all on function social_connect_account(text,text), social_generate_drafts(uuid), social_edit(uuid,text), social_decide(uuid,boolean,timestamptz), social_reschedule(uuid,timestamptz) from public;
grant execute on function social_connect_account(text,text), social_generate_drafts(uuid), social_edit(uuid,text), social_decide(uuid,boolean,timestamptz), social_reschedule(uuid,timestamptz) to authenticated, service_role;
