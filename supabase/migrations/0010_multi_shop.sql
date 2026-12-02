-- 0010: multi-shop. Each shop gets a public slug. Shops are created only by the platform operator (service side), never by shop users.
alter table business_settings add column if not exists slug text;
create unique index if not exists business_settings_slug_uq on business_settings (lower(slug)) where slug is not null;
alter table business_settings drop constraint if exists business_settings_slug_chk;
alter table business_settings add constraint business_settings_slug_chk check (slug is null or slug ~ '^[a-z0-9][a-z0-9-]{2,39}$');

create or replace function create_shop(p_name text, p_slug text, p_owner uuid, p_owner_name text, p_phone text default null) returns uuid
language plpgsql security definer set search_path=public as $$
declare v_id uuid := gen_random_uuid();
begin
  if length(trim(coalesce(p_name,''))) < 2 then raise exception 'VALIDATION: shop name is required'; end if;
  if lower(coalesce(p_slug,'')) !~ '^[a-z0-9][a-z0-9-]{2,39}$' then raise exception 'VALIDATION: slug must be 3-40 chars: a-z, 0-9, dash'; end if;
  if exists (select 1 from business_settings where lower(slug) = lower(p_slug)) then raise exception 'VALIDATION: slug already taken'; end if;
  if p_owner is null then raise exception 'VALIDATION: owner user is required'; end if;
  if exists (select 1 from memberships where user_id = p_owner) then raise exception 'VALIDATION: this login already belongs to a shop'; end if;
  insert into businesses(id, name) values (v_id, trim(p_name));
  insert into business_settings(business_id, display_name, slug, phone, demo_mode) values (v_id, trim(p_name), lower(p_slug), p_phone, false);
  insert into memberships(user_id, business_id, role, full_name) values (p_owner, v_id, 'OWNER', coalesce(nullif(trim(p_owner_name),''), 'Owner'));
  return v_id;
end $$;

-- public lookups: only name and slug, nothing else
create or replace function public_shops() returns table(slug text, name text) language sql stable security definer set search_path=public as $$
  select s.slug, s.display_name from business_settings s where s.slug is not null order by s.display_name $$;
create or replace function shop_id_by_slug(p_slug text) returns uuid language sql stable security definer set search_path=public as $$
  select business_id from business_settings where lower(slug) = lower(p_slug) $$;

revoke all on function create_shop(text,text,uuid,text,text), public_shops(), shop_id_by_slug(text) from public;
revoke all on function create_shop(text,text,uuid,text,text) from anon, authenticated;
grant execute on function create_shop(text,text,uuid,text,text) to service_role;
grant execute on function public_shops(), shop_id_by_slug(text) to anon, authenticated, service_role;

update business_settings set slug = 'demo-rentals' where slug is null and display_name like 'Demo Rentals%' and not exists (select 1 from business_settings x where x.slug = 'demo-rentals');
