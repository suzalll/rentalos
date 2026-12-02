-- 0015: WhatsApp (Meta Cloud API) data layer: consent, conversations, human handoff, outbound queue. Sending needs per-shop credentials; without them messages stay PENDING_CONFIG.
create table wa_contacts (
  business_id uuid not null references businesses on delete cascade, phone text not null,
  consent text not null default 'UNKNOWN' check (consent in ('UNKNOWN','OPT_IN','OPT_OUT')),
  consent_at timestamptz, consent_source text, primary key (business_id, phone)
);
create table wa_conversations (
  id uuid primary key default gen_random_uuid(), business_id uuid not null references businesses on delete cascade,
  phone text not null, customer_id uuid, status text not null default 'BOT' check (status in ('BOT','HUMAN','CLOSED')),
  human_user uuid, handoff_reason text, state jsonb not null default '{}'::jsonb, unknown_count int not null default 0,
  last_inbound_at timestamptz, created_at timestamptz not null default now(), unique (business_id, phone)
);
create table wa_messages (
  id uuid primary key default gen_random_uuid(), business_id uuid not null references businesses on delete cascade,
  conversation_id uuid not null references wa_conversations on delete cascade,
  direction text not null check (direction in ('IN','OUT')), wa_message_id text, body text not null, template text,
  sent_by text not null check (sent_by in ('CUSTOMER','BOT','HUMAN','SYSTEM')),
  status text not null default 'RECEIVED' check (status in ('RECEIVED','QUEUED','SENT','FAILED','PENDING_CONFIG','BLOCKED')), error text,
  created_at timestamptz not null default now()
);
create unique index wa_messages_wamid on wa_messages (business_id, wa_message_id) where wa_message_id is not null;
create index on wa_messages (conversation_id, created_at);
create table wa_templates (business_id uuid not null references businesses on delete cascade, name text not null, language text not null default 'en', category text not null check (category in ('UTILITY','MARKETING','AUTHENTICATION')),
  body text not null, meta_status text not null default 'NOT_SUBMITTED' check (meta_status in ('NOT_SUBMITTED','PENDING','APPROVED','REJECTED')), primary key (business_id, name, language));
do $$ declare t text; begin foreach t in array array['wa_contacts','wa_conversations','wa_messages','wa_templates'] loop
  execute format('alter table %I enable row level security', t);
  execute format('create policy %I on %I for select using (business_id = current_business_id() and is_ops())', t||'_read', t); end loop; end $$;
-- staff (not manager) may also work conversations: they take over chats at the counter
create policy wa_conv_staff on wa_conversations for select using (business_id = current_business_id());
create policy wa_msg_staff on wa_messages for select using (business_id = current_business_id());

-- inbound: idempotent on the Meta message id. STOP words opt the number out, START opts in. Opt-out never reaches the bot.
create or replace function wa_record_inbound(p_biz uuid, p_phone text, p_wamid text, p_body text) returns jsonb language plpgsql security definer set search_path=public as $$
declare ph text := regexp_replace(coalesce(p_phone,''), '[^0-9]', '', 'g'); c wa_conversations; w text := lower(trim(coalesce(p_body,''))); act text := 'BOT'; begin
  if auth.uid() is not null then raise exception 'FORBIDDEN: service side only' using errcode='42501'; end if;
  perform _engine_enter(p_biz);
  if length(ph) < 8 or length(ph) > 15 then raise exception 'VALIDATION: bad phone'; end if;
  insert into wa_conversations(business_id, phone, last_inbound_at) values (p_biz, '+' || ph, now()) on conflict (business_id, phone) do update set last_inbound_at = now() returning * into c;
  begin insert into wa_messages(business_id, conversation_id, direction, wa_message_id, body, sent_by) values (p_biz, c.id, 'IN', p_wamid, left(coalesce(p_body,''), 4000), 'CUSTOMER');
  exception when unique_violation then return jsonb_build_object('action', 'DUPLICATE', 'conversation_id', c.id); end;
  if w in ('stop','unsubscribe','cancel messages','band','band karo','stop karo') then
    insert into wa_contacts(business_id, phone, consent, consent_at, consent_source) values (p_biz, '+' || ph, 'OPT_OUT', now(), 'KEYWORD') on conflict (business_id, phone) do update set consent = 'OPT_OUT', consent_at = now(), consent_source = 'KEYWORD';
    act := 'OPTED_OUT';
  elsif w in ('start','subscribe','start karo') then
    insert into wa_contacts(business_id, phone, consent, consent_at, consent_source) values (p_biz, '+' || ph, 'OPT_IN', now(), 'KEYWORD') on conflict (business_id, phone) do update set consent = 'OPT_IN', consent_at = now(), consent_source = 'KEYWORD';
    act := 'OPTED_IN';
  elsif c.status = 'HUMAN' then act := 'HUMAN_HANDLING';
  elsif c.status = 'CLOSED' then update wa_conversations set status = 'BOT' where id = c.id; act := 'BOT'; end if;
  if act in ('HUMAN_HANDLING') then
    insert into notifications(business_id, template, channel, payload, body, dedupe_key, status) values (p_biz, 'WA_HUMAN_MESSAGE', 'IN_APP', jsonb_build_object('conversation_id', c.id), 'New WhatsApp message from ' || '+' || ph || ' in a chat you are handling.', 'wah:' || p_wamid, 'PENDING_CONFIG') on conflict do nothing; end if;
  return jsonb_build_object('action', act, 'conversation_id', c.id); end $$;

-- can we send? sessions (free text) only inside 24h of the customer's last message and never to opted-out numbers. Templates need an opt-in and an APPROVED template.
create or replace function wa_send_check(p_biz uuid, p_phone text, p_template text default null) returns text language plpgsql security definer set search_path=public as $$
declare cons text; last_in timestamptz; ph text := '+' || regexp_replace(coalesce(p_phone,''), '[^0-9]', '', 'g'); begin
  select consent into cons from wa_contacts where business_id = p_biz and phone = ph;
  if cons = 'OPT_OUT' then return 'BLOCKED_OPTED_OUT'; end if;
  select last_inbound_at into last_in from wa_conversations where business_id = p_biz and phone = ph;
  if p_template is null then
    if last_in is null or last_in < now() - interval '24 hours' then return 'BLOCKED_OUTSIDE_24H_WINDOW'; end if; return 'OK'; end if;
  if coalesce(cons,'UNKNOWN') <> 'OPT_IN' and not (last_in is not null and last_in >= now() - interval '24 hours') then return 'BLOCKED_NO_CONSENT'; end if;
  if not exists (select 1 from wa_templates where business_id = p_biz and name = p_template and meta_status = 'APPROVED') then return 'BLOCKED_TEMPLATE_NOT_APPROVED'; end if;
  return 'OK'; end $$;

create or replace function wa_queue_outbound(p_biz uuid, p_conv uuid, p_body text, p_by text, p_template text default null) returns wa_messages language plpgsql security definer set search_path=public as $$
declare c wa_conversations; chk text; m wa_messages; begin perform _engine_enter(p_biz);
  select * into c from wa_conversations where id = p_conv and business_id = p_biz; if not found then raise exception 'NOT_FOUND: conversation'; end if;
  if p_by not in ('BOT','HUMAN','SYSTEM') then raise exception 'VALIDATION: bad sender'; end if;
  if p_by = 'BOT' and c.status <> 'BOT' then raise exception 'FORBIDDEN: a person is handling this chat; the assistant must stay silent' using errcode='42501'; end if;
  if p_by = 'HUMAN' and auth.uid() is null then raise exception 'FORBIDDEN: only logged-in staff send as human' using errcode='42501'; end if;
  if length(trim(coalesce(p_body,''))) = 0 or length(p_body) > 4000 then raise exception 'VALIDATION: message length'; end if;
  chk := wa_send_check(p_biz, c.phone, p_template);
  insert into wa_messages(business_id, conversation_id, direction, body, template, sent_by, status, error) values (p_biz, p_conv, 'OUT', p_body, p_template, p_by, case when chk = 'OK' then 'QUEUED' else 'BLOCKED' end, case when chk = 'OK' then null else chk end) returning * into m;
  return m; end $$;

-- tool: handoff_to_human. Bot stops; staff are notified.
create or replace function wa_handoff_to_human(p_biz uuid, p_conv uuid, p_reason text) returns void language plpgsql security definer set search_path=public as $$
declare c wa_conversations; begin perform _engine_enter(p_biz);
  update wa_conversations set status = 'HUMAN', handoff_reason = left(p_reason, 300) where id = p_conv and business_id = p_biz returning * into c;
  if not found then raise exception 'NOT_FOUND: conversation'; end if;
  insert into notifications(business_id, template, channel, payload, body, dedupe_key, status) values (p_biz, 'WA_HANDOFF', 'IN_APP', jsonb_build_object('conversation_id', p_conv), 'WhatsApp chat with ' || c.phone || ' needs a person: ' || left(coalesce(p_reason,''), 120), 'wahd:' || p_conv || ':' || extract(epoch from now())::bigint, 'PENDING_CONFIG');
end $$;
create or replace function wa_take_over(p_conv uuid) returns void language plpgsql security definer set search_path=public as $$
begin update wa_conversations set status = 'HUMAN', human_user = auth.uid(), handoff_reason = coalesce(handoff_reason, 'Taken over by staff') where id = p_conv and business_id = _biz();
  if not found then raise exception 'NOT_FOUND: conversation'; end if; end $$;
create or replace function wa_resume_bot(p_conv uuid) returns void language plpgsql security definer set search_path=public as $$
begin update wa_conversations set status = 'BOT', human_user = null, unknown_count = 0 where id = p_conv and business_id = _biz();
  if not found then raise exception 'NOT_FOUND: conversation'; end if; end $$;
create or replace function wa_set_state(p_biz uuid, p_conv uuid, p_state jsonb, p_unknown int) returns void language plpgsql security definer set search_path=public as $$
begin perform _engine_enter(p_biz); update wa_conversations set state = coalesce(p_state,'{}'::jsonb), unknown_count = p_unknown where id = p_conv and business_id = p_biz; end $$;
create or replace function wa_set_consent(p_phone text, p_consent text, p_source text default 'STAFF_RECORDED') returns void language plpgsql security definer set search_path=public as $$
begin if not is_ops() then raise exception 'FORBIDDEN: owner or manager required' using errcode='42501'; end if;
  if p_consent not in ('OPT_IN','OPT_OUT') then raise exception 'VALIDATION: consent'; end if;
  insert into wa_contacts(business_id, phone, consent, consent_at, consent_source) values (_biz(), '+' || regexp_replace(p_phone,'[^0-9]','','g'), p_consent, now(), left(p_source,40))
  on conflict (business_id, phone) do update set consent = p_consent, consent_at = now(), consent_source = left(p_source,40); end $$;
create or replace function wa_mark_sent(p_biz uuid, p_msg uuid, p_ok boolean, p_wamid text, p_err text) returns void language plpgsql security definer set search_path=public as $$
begin perform _engine_enter(p_biz); update wa_messages set status = case when p_ok then 'SENT' else 'FAILED' end, wa_message_id = coalesce(p_wamid, wa_message_id), error = left(p_err, 300) where id = p_msg and business_id = p_biz and direction = 'OUT'; end $$;
create or replace function wa_mark_pending_config(p_biz uuid, p_msg uuid) returns void language plpgsql security definer set search_path=public as $$
begin perform _engine_enter(p_biz); update wa_messages set status = 'PENDING_CONFIG' where id = p_msg and business_id = p_biz and status = 'QUEUED'; end $$;

revoke all on function wa_record_inbound(uuid,text,text,text), wa_send_check(uuid,text,text), wa_queue_outbound(uuid,uuid,text,text,text), wa_handoff_to_human(uuid,uuid,text), wa_take_over(uuid), wa_resume_bot(uuid), wa_set_state(uuid,uuid,jsonb,int), wa_set_consent(text,text,text), wa_mark_sent(uuid,uuid,boolean,text,text), wa_mark_pending_config(uuid,uuid) from public, anon;
grant execute on function wa_record_inbound(uuid,text,text,text), wa_send_check(uuid,text,text), wa_set_state(uuid,uuid,jsonb,int), wa_mark_sent(uuid,uuid,boolean,text,text), wa_mark_pending_config(uuid,uuid) to service_role;
grant execute on function wa_queue_outbound(uuid,uuid,text,text,text), wa_handoff_to_human(uuid,uuid,text) to authenticated, service_role;
grant execute on function wa_take_over(uuid), wa_resume_bot(uuid), wa_set_consent(text,text,text) to authenticated, service_role;
