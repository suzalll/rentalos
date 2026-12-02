-- 0021: honest integration status per shop and provider. Written only by the server (service connection) after a real check; shop users can only read their own rows.
create table integration_status (
  business_id uuid not null references businesses on delete cascade, provider text not null check (provider ~ '^[a-z_]{2,30}$'),
  status text not null default 'NOT_CONFIGURED' check (status in ('NOT_CONFIGURED','CONFIGURED','TESTING','CONNECTED','FAILED','DISCONNECTED')),
  detail text, tested_at timestamptz, updated_at timestamptz not null default now(), primary key (business_id, provider)
);
alter table integration_status enable row level security;
create policy integration_status_read on integration_status for select using (business_id = current_business_id() and is_owner());
-- visible to the owner: status plus masked hint only. Never the ciphertext.
create or replace function integration_overview() returns table(provider text, status text, detail text, tested_at timestamptz, hint text, has_credentials boolean)
language plpgsql stable security definer set search_path=public as $$
declare biz uuid := current_business_id(); begin
  if not is_owner() then raise exception 'FORBIDDEN: owner role required' using errcode='42501'; end if;
  return query select p.provider, coalesce(s.status, 'CONFIGURED'), s.detail, s.tested_at, c.hint, c.provider is not null
    from (select i.provider from integration_status i where i.business_id = biz union select tc.provider from tenant_credentials tc where tc.business_id = biz) p
    left join integration_status s on s.business_id = biz and s.provider = p.provider left join tenant_credentials c on c.business_id = biz and c.provider = p.provider; end $$;
revoke all on function integration_overview() from public, anon; grant execute on function integration_overview() to authenticated, service_role;
