-- Public enquiry assistant: anonymous callers can ONLY read rates and submit an enquiry via these functions.
create or replace function public_rates(p_biz uuid) returns table(business_name text, category vehicle_category, from_day bigint, deposit bigint, vehicles int)
language sql security definer set search_path = public stable as $$
  select b.name, v.category, min(v.rate_day), min(v.deposit), count(*)::int
  from businesses b join vehicles v on v.business_id = b.id and v.status <> 'INACTIVE'
  where b.id = p_biz group by b.name, v.category order by v.category $$;

create or replace function submit_enquiry(p_biz uuid, p_name text, p_phone text, p_cat vehicle_category, p_from date, p_to date, p_msg text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_phone text := regexp_replace(coalesce(p_phone,''), '[^0-9+]', '', 'g');
begin
  if not exists (select 1 from businesses where id = p_biz) then raise exception 'NOT_FOUND: business'; end if;
  if length(trim(coalesce(p_name,''))) < 2 or length(v_phone) < 8 then raise exception 'VALIDATION: name and a valid phone are required'; end if;
  if p_from is not null and p_to is not null and p_to < p_from then raise exception 'VALIDATION: end date is before start date'; end if;
  if (select count(*) from customer_enquiries where business_id = p_biz and created_at > now() - interval '1 hour') >= 30 then raise exception 'VALIDATION: too many enquiries right now, please call us'; end if;
  insert into customer_enquiries(business_id, name, phone, vehicle_category, from_date, to_date, message, source)
  values (p_biz, left(trim(p_name),120), v_phone, p_cat, p_from, p_to, left(p_msg,1000), 'WEB') returning id into v_id;
  insert into notifications(business_id, template, channel, recipient, payload, body, dedupe_key, status)
  select p_biz, 'NEW_ENQUIRY', 'IN_APP', null, jsonb_build_object('enquiry_id', v_id),
    'New enquiry from ' || left(trim(p_name),120) || ' (' || v_phone || ')' || coalesce(' for ' || p_cat::text, '') || coalesce(' from ' || p_from::text, '') || coalesce(' to ' || p_to::text, '') || '. Not a booking: please confirm availability and call back.',
    'enq:' || v_id, 'PENDING_CONFIG';
  return v_id;
end $$;
revoke all on function public_rates(uuid), submit_enquiry(uuid,text,text,vehicle_category,date,date,text) from public;
grant execute on function public_rates(uuid), submit_enquiry(uuid,text,text,vehicle_category,date,date,text) to anon, authenticated, service_role;

-- Privileges for the app's database role (needed when the project's Data API auto-grants are off).
grant usage on schema public to authenticated;
grant all on all tables in schema public to authenticated;
grant all on all sequences in schema public to authenticated;
-- Local password logins (labelled demo deployment, AUTH_MODE=local). Not reachable by API roles.
create table if not exists demo_users (user_id uuid primary key, email text unique not null, password_hash text not null);
revoke all on demo_users from anon, authenticated;
