-- 0012: tenant hardening. Manager role, shop status/plan/limits, branding, platform admin (MMU), team management, encrypted provider credentials.

-- shop settings ---------------------------------------------------------
alter table business_settings
  add column if not exists status text not null default 'ACTIVE',
  add column if not exists plan text not null default 'PRO',
  add column if not exists max_vehicles int not null default 50,
  add column if not exists max_staff int not null default 5,
  add column if not exists logo_url text, add column if not exists brand_color text, add column if not exists tagline text,
  add column if not exists whatsapp_number text, add column if not exists status_reason text;
alter table business_settings drop constraint if exists bs_status_chk;
alter table business_settings add constraint bs_status_chk check (status in ('ACTIVE','SUSPENDED'));
alter table business_settings drop constraint if exists bs_color_chk;
alter table business_settings add constraint bs_color_chk check (brand_color is null or brand_color ~ '^#[0-9a-fA-F]{6}$');
alter table business_settings drop constraint if exists bs_limits_chk;
alter table business_settings add constraint bs_limits_chk check (max_vehicles >= 0 and max_staff >= 0);
alter table business_settings drop constraint if exists bs_logo_chk;
alter table business_settings add constraint bs_logo_chk check (logo_url is null or logo_url ~ '^https://');

-- owners may not change their own status, plan or limits: platform only
create or replace function _guard_settings_platform() returns trigger language plpgsql as $$
begin
  if current_user in ('authenticated','anon') and (new.status is distinct from old.status or new.plan is distinct from old.plan
     or new.max_vehicles is distinct from old.max_vehicles or new.max_staff is distinct from old.max_staff or new.status_reason is distinct from old.status_reason) then
    raise exception 'FORBIDDEN: plan, limits and shop status are set by the platform' using errcode='42501'; end if;
  return new; end $$;
drop trigger if exists settings_platform_guard on business_settings;
create trigger settings_platform_guard before update on business_settings for each row execute function _guard_settings_platform();

-- roles ----------------------------------------------------------------
create or replace function is_ops() returns boolean language sql stable security definer set search_path=public as $$
  select coalesce((select role::text in ('OWNER','MANAGER') from memberships where user_id = auth.uid() limit 1), false) $$;
-- manager runs fleet and customer verification, same as owner; money visibility stays owner-only (is_owner)
do $$ declare t text; begin
  foreach t in array array['vehicles','vehicle_photos','vehicle_documents','maintenance_reminders'] loop
    execute format('create policy %I on %I for all using (business_id = current_business_id() and is_ops()) with check (business_id = current_business_id() and is_ops())', t||'_ops', t);
  end loop; end $$;
create policy cdocs_ops on customer_documents for all using (business_id = current_business_id() and is_ops()) with check (business_id = current_business_id() and is_ops());

-- shop suspension: no new records for a suspended shop ---------------------
create or replace function _shop_active_guard() returns trigger language plpgsql security definer set search_path=public as $$
begin
  if exists (select 1 from business_settings where business_id = new.business_id and status = 'SUSPENDED') then
    raise exception 'FORBIDDEN: this shop is suspended' using errcode='42501'; end if;
  return new; end $$;
do $$ declare t text; begin
  foreach t in array array['bookings','ledger_entries','vehicles','customers','expenses','customer_enquiries','customer_documents'] loop
    execute format('drop trigger if exists %I on %I', t||'_active_guard', t);
    execute format('create trigger %I before insert on %I for each row execute function _shop_active_guard()', t||'_active_guard', t);
  end loop; end $$;

-- usage limits ----------------------------------------------------------
create or replace function _limit_vehicles() returns trigger language plpgsql security definer set search_path=public as $$
declare lim int; n int;
begin
  select max_vehicles into lim from business_settings where business_id = new.business_id;
  select count(*) into n from vehicles where business_id = new.business_id and status <> 'INACTIVE';
  if lim is not null and n >= lim then raise exception 'LIMIT: your plan allows % vehicles. Archive one or ask the platform to raise the limit.', lim using errcode='23514'; end if;
  return new; end $$;
drop trigger if exists vehicles_limit on vehicles;
create trigger vehicles_limit before insert on vehicles for each row execute function _limit_vehicles();
create or replace function _limit_staff() returns trigger language plpgsql security definer set search_path=public as $$
declare lim int; n int;
begin
  if new.role::text = 'OWNER' then return new; end if;
  select max_staff into lim from business_settings where business_id = new.business_id;
  select count(*) into n from memberships where business_id = new.business_id and role::text <> 'OWNER';
  if lim is not null and n >= lim then raise exception 'LIMIT: your plan allows % team members.', lim using errcode='23514'; end if;
  return new; end $$;
drop trigger if exists memberships_limit on memberships;
create trigger memberships_limit before insert on memberships for each row execute function _limit_staff();

-- team management (owner only) ----------------------------------------------
create or replace function set_member_role(p_user uuid, p_role text) returns void language plpgsql security definer set search_path=public as $$
declare v_biz uuid := current_business_id();
begin
  if not is_owner() then raise exception 'FORBIDDEN: owner role required' using errcode='42501'; end if;
  if p_role not in ('MANAGER','STAFF') then raise exception 'VALIDATION: role must be MANAGER or STAFF'; end if;
  if p_user = auth.uid() then raise exception 'VALIDATION: you cannot change your own role'; end if;
  if not exists (select 1 from memberships where user_id = p_user and business_id = v_biz) then raise exception 'NOT_FOUND: team member not found'; end if;
  if exists (select 1 from memberships where user_id = p_user and role::text = 'OWNER') then raise exception 'VALIDATION: an owner role cannot be changed here'; end if;
  update memberships set role = p_role::member_role where user_id = p_user and business_id = v_biz;
end $$;
create or replace function remove_member(p_user uuid) returns void language plpgsql security definer set search_path=public as $$
declare v_biz uuid := current_business_id();
begin
  if not is_owner() then raise exception 'FORBIDDEN: owner role required' using errcode='42501'; end if;
  if p_user = auth.uid() then raise exception 'VALIDATION: you cannot remove yourself'; end if;
  if exists (select 1 from memberships where user_id = p_user and business_id = v_biz and role::text = 'OWNER') then raise exception 'VALIDATION: an owner cannot be removed here'; end if;
  delete from memberships where user_id = p_user and business_id = v_biz;
  if not found then raise exception 'NOT_FOUND: team member not found'; end if;
end $$;

-- platform (MMU) administration ------------------------------------------------
create table if not exists platform_admins (user_id uuid primary key, email text, created_at timestamptz not null default now());
alter table platform_admins enable row level security;  -- no policies: managed with the service role only
create table if not exists platform_audit (id bigserial primary key, actor uuid, action text not null, business_id uuid, detail jsonb, at timestamptz not null default now());
alter table platform_audit enable row level security;
create or replace function is_platform_admin() returns boolean language sql stable security definer set search_path=public as $$
  select exists (select 1 from platform_admins where user_id = auth.uid()) $$;
create or replace function _require_platform() returns void language plpgsql stable security definer set search_path=public as $$
begin if not is_platform_admin() then raise exception 'FORBIDDEN: platform admin only' using errcode='42501'; end if; end $$;

-- shop list: names, status, plan and counts only. No customer, booking or money data.
create or replace function platform_list_shops() returns table(business_id uuid, name text, slug text, status text, plan text, max_vehicles int, max_staff int, vehicles bigint, team bigint, bookings_30d bigint, created_at timestamptz)
language plpgsql stable security definer set search_path=public as $$
begin perform _require_platform();
  return query select s.business_id, s.display_name, s.slug, s.status, s.plan, s.max_vehicles, s.max_staff,
    (select count(*) from vehicles v where v.business_id = s.business_id and v.status <> 'INACTIVE'),
    (select count(*) from memberships m where m.business_id = s.business_id),
    (select count(*) from bookings b where b.business_id = s.business_id and b.created_at > now() - interval '30 days'),
    b0.created_at
  from business_settings s join businesses b0 on b0.id = s.business_id order by s.display_name;
end $$;
create or replace function platform_set_shop_status(p_biz uuid, p_status text, p_reason text default null) returns void language plpgsql security definer set search_path=public as $$
begin perform _require_platform();
  if p_status not in ('ACTIVE','SUSPENDED') then raise exception 'VALIDATION: status must be ACTIVE or SUSPENDED'; end if;
  if p_status = 'SUSPENDED' and length(trim(coalesce(p_reason,''))) < 3 then raise exception 'VALIDATION: a reason is required to suspend'; end if;
  update business_settings set status = p_status, status_reason = case when p_status = 'SUSPENDED' then trim(p_reason) else null end where business_id = p_biz;
  if not found then raise exception 'NOT_FOUND: shop not found'; end if;
  insert into platform_audit(actor, action, business_id, detail) values (auth.uid(), 'SET_STATUS', p_biz, jsonb_build_object('status', p_status, 'reason', p_reason));
end $$;
create or replace function platform_set_plan(p_biz uuid, p_plan text, p_max_vehicles int, p_max_staff int) returns void language plpgsql security definer set search_path=public as $$
begin perform _require_platform();
  if length(trim(coalesce(p_plan,''))) < 2 then raise exception 'VALIDATION: plan name required'; end if;
  if p_max_vehicles < 0 or p_max_staff < 0 then raise exception 'VALIDATION: limits cannot be negative'; end if;
  update business_settings set plan = trim(p_plan), max_vehicles = p_max_vehicles, max_staff = p_max_staff where business_id = p_biz;
  if not found then raise exception 'NOT_FOUND: shop not found'; end if;
  insert into platform_audit(actor, action, business_id, detail) values (auth.uid(), 'SET_PLAN', p_biz, jsonb_build_object('plan', p_plan, 'max_vehicles', p_max_vehicles, 'max_staff', p_max_staff));
end $$;
create or replace function platform_audit_list(p_limit int default 100) returns setof platform_audit language plpgsql stable security definer set search_path=public as $$
begin perform _require_platform(); return query select * from platform_audit order by id desc limit least(coalesce(p_limit,100), 500); end $$;

-- public lookups hide suspended shops
create or replace function public_shops() returns table(slug text, name text) language sql stable security definer set search_path=public as $$
  select s.slug, s.display_name from business_settings s where s.slug is not null and s.status = 'ACTIVE' order by s.display_name $$;
create or replace function shop_id_by_slug(p_slug text) returns uuid language sql stable security definer set search_path=public as $$
  select business_id from business_settings where lower(slug) = lower(p_slug) and status = 'ACTIVE' $$;

-- shop's own branding for its public page: safe fields only
create or replace function public_shop_profile(p_biz uuid) returns table(name text, tagline text, logo_url text, brand_color text, phone text, whatsapp_number text, address text)
language sql stable security definer set search_path=public as $$
  select display_name, tagline, logo_url, brand_color, phone, whatsapp_number, address from business_settings where business_id = p_biz and status = 'ACTIVE' $$;

-- per-shop provider credentials: ciphertext only (encrypted by the app before insert). No policy = no direct access for shop users.
create table if not exists tenant_credentials (
  business_id uuid not null references businesses on delete cascade,
  provider text not null check (provider ~ '^[a-z_]{2,30}$'),
  secret_enc text not null, hint text,
  updated_at timestamptz not null default now(), updated_by uuid,
  primary key (business_id, provider)
);
alter table tenant_credentials enable row level security;
create or replace function tenant_credentials_status() returns table(provider text, hint text, updated_at timestamptz) language plpgsql stable security definer set search_path=public as $$
begin if not is_owner() then raise exception 'FORBIDDEN: owner role required' using errcode='42501'; end if;
  return query select c.provider, c.hint, c.updated_at from tenant_credentials c where c.business_id = current_business_id(); end $$;
create or replace function _audit_nosecret() returns trigger language plpgsql security definer set search_path=public as $$
declare r record; begin
  r := case when tg_op='DELETE' then old else new end;
  insert into audit_logs(business_id, actor, action, table_name, record_id, detail)
  values (r.business_id, auth.uid(), tg_op, tg_table_name, r.provider, jsonb_build_object('provider', r.provider, 'hint', r.hint));
  return r; end $$;
create trigger audit_tenant_credentials after insert or update or delete on tenant_credentials for each row execute function _audit_nosecret();

revoke all on function is_ops(), set_member_role(uuid,text), remove_member(uuid), is_platform_admin(), _require_platform(), platform_list_shops(), platform_set_shop_status(uuid,text,text),
  platform_set_plan(uuid,text,int,int), platform_audit_list(int), public_shop_profile(uuid), tenant_credentials_status() from public;
grant execute on function is_ops(), set_member_role(uuid,text), remove_member(uuid), is_platform_admin(), platform_list_shops(), platform_set_shop_status(uuid,text,text),
  platform_set_plan(uuid,text,int,int), platform_audit_list(int), tenant_credentials_status() to authenticated, service_role;
grant execute on function public_shop_profile(uuid), public_shops(), shop_id_by_slug(text) to anon, authenticated, service_role;
