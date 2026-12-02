import Link from 'next/link';
import { requireCtx, run } from '@/lib/auth';
import { act } from '@/lib/act';
import { integrationStates } from '@/lib/integration-state';
import { dt } from '@/lib/format';
import { Badge, Card, Empty, PageHeader, Field } from '@/components/ui';
import { IntBadge, Notice, ActBtn } from '@/components/ui2';
import { Flash } from '@/components/flash';
export const dynamic = 'force-dynamic';

async function takeOver(fd: FormData) { 'use server'; const c = String(fd.get('c')); await act(`/inbox?c=${c}`, 'You now own this conversation. The bot is paused.', (q) => q(`select wa_take_over($1)`, [c])); }
async function resume(fd: FormData) { 'use server'; const c = String(fd.get('c')); await act(`/inbox?c=${c}`, 'Bot resumed.', (q) => q(`select wa_resume_bot($1)`, [c])); }
async function consent(fd: FormData) { 'use server'; const c = String(fd.get('c')), ph = String(fd.get('phone')), v = String(fd.get('v')); await act(`/inbox?c=${c}`, `Consent recorded: ${v}`, (q) => q(`select wa_set_consent($1,$2,'STAFF_RECORDED')`, [ph, v])); }
async function reply(fd: FormData) { 'use server'; const c = String(fd.get('c')), body = String(fd.get('body') || '').trim();
  await act(`/inbox?c=${c}`, 'Reply queued. It is only sent when WhatsApp is configured and the customer has opted in.', (q, ctx) => q(`select wa_queue_outbound($1,$2,$3,'HUMAN',null)`, [ctx.business.id, c, body])); }

export default async function Inbox({ searchParams }: { searchParams: Promise<any> }) {
  const sp = await searchParams; const ctx = await requireCtx(); const tz = ctx.business.timezone;
  const d = await run(ctx, async (q) => {
    const convs = await q<any>(`select c.id, c.phone, c.status, c.handoff_reason, c.last_inbound_at, cu.full_name, coalesce(w.consent,'UNKNOWN') consent,
        (select body from wa_messages m where m.conversation_id=c.id order by m.created_at desc limit 1) last_body,
        (select created_at from wa_messages m where m.conversation_id=c.id order by m.created_at desc limit 1) last_at
      from wa_conversations c left join customers cu on cu.id=c.customer_id left join wa_contacts w on w.business_id=c.business_id and w.phone=c.phone order by (c.status='HUMAN') desc, last_at desc nulls last limit 100`);
    const sel = convs.find((x: any) => x.id === sp.c) ?? convs[0];
    const msgs = sel ? await q<any>(`select direction, body, sent_by, status, created_at from wa_messages where conversation_id=$1 order by created_at limit 200`, [sel.id]) : [];
    const ctxInfo = sel?.phone ? await q<any>(`select b.reference, b.status, v.name vname, b.start_at from bookings b join customers c on c.id=b.customer_id join vehicles v on v.id=b.vehicle_id where right(regexp_replace(c.phone,'[^0-9]','','g'),10)=right(regexp_replace($1,'[^0-9]','','g'),10) order by b.created_at desc limit 5`, [sel.phone]) : [];
    const st = await integrationStates(q, ctx.role === 'OWNER');
    return { convs, sel, msgs, ctxInfo, st };
  });
  const { sel } = d; const wa = d.st.whatsapp;
  return (<><Flash sp={sp} /><PageHeader title="WhatsApp inbox" sub="Conversations from your own database" actions={<IntBadge s={wa} />} />
    <Notice>The assistant is <b>rules-based</b>. No AI model is connected. WhatsApp is not live-tested, so queued replies are not delivered until it is configured. Customers who send STOP are marked OPT_OUT and are never messaged.</Notice>
    {d.convs.length === 0 ? <Empty title="No conversations yet" hint="Conversations appear here when the WhatsApp webhook receives a message." /> :
    <div className="grid gap-4 md:grid-cols-[300px_1fr]">
      <div className="space-y-2">{d.convs.map((c: any) => (
        <Link key={c.id} href={`/inbox?c=${c.id}`} className={`block rounded-xl p-3 ring-1 ${sel?.id === c.id ? 'bg-indigo-50 ring-indigo-300' : 'bg-white ring-slate-200'}`}>
          <div className="flex items-center justify-between gap-2"><span className="truncate text-sm font-semibold">{c.full_name || c.phone}</span><Badge s={c.status} tone={c.status === 'HUMAN' ? 'amber' : c.status === 'BOT' ? 'blue' : 'gray'} /></div>
          <div className="truncate text-xs text-slate-500">{c.last_body ?? '-'}</div>{c.consent === 'OPT_OUT' && <div className="mt-1 text-[11px] font-semibold text-red-600">STOPPED, do not message</div>}</Link>))}</div>
      {sel && <div className="space-y-3">
        <Card><div className="flex flex-wrap items-center justify-between gap-2"><div><div className="font-semibold">{sel.full_name || 'Unknown customer'} · {sel.phone}</div>
          <div className="text-xs text-slate-500">Consent: <Badge s={sel.consent} tone={sel.consent === 'OPT_IN' ? 'green' : sel.consent === 'OPT_OUT' ? 'red' : 'gray'} />{sel.handoff_reason && <> · Handoff: {sel.handoff_reason}</>}</div></div>
          <div className="flex flex-wrap gap-2">{sel.status !== 'HUMAN' ? <ActBtn action={takeOver} fields={{ c: sel.id }} label="Take over from bot" /> : <ActBtn action={resume} fields={{ c: sel.id }} label="Hand back to bot" ghost />}
            {sel.consent !== 'OPT_IN' && sel.consent !== 'OPT_OUT' && <ActBtn action={consent} fields={{ c: sel.id, phone: sel.phone, v: 'OPT_IN' }} label="Record opt-in" ghost />}
            {sel.consent !== 'OPT_OUT' && <ActBtn action={consent} fields={{ c: sel.id, phone: sel.phone, v: 'OPT_OUT' }} label="Record STOP" ghost danger />}</div></div>
          {d.ctxInfo.length > 0 && <div className="mt-3 border-t pt-2 text-xs text-slate-600"><div className="mb-1 font-semibold">Customer bookings</div>{d.ctxInfo.map((b: any) => <div key={b.reference}>{b.reference} · {b.vname} · <Badge s={b.status} /></div>)}</div>}</Card>
        <Card className="max-h-[420px] space-y-2 overflow-y-auto">{d.msgs.map((m: any, i: number) => (
          <div key={i} className={`flex ${m.direction === 'IN' ? '' : 'justify-end'}`}><div className={`max-w-[80%] rounded-2xl px-3 py-2 text-sm ${m.direction === 'IN' ? 'bg-slate-100' : m.sent_by === 'HUMAN' ? 'bg-indigo-600 text-white' : 'bg-emerald-50 ring-1 ring-emerald-200'}`}>
            <div>{m.body}</div><div className="mt-1 text-[10px] opacity-70">{m.direction === 'IN' ? 'Customer' : m.sent_by} · {dt(m.created_at, tz)}{m.direction === 'OUT' && <> · {m.status}</>}</div></div></div>))}</Card>
        {sel.status === 'HUMAN' ? <Card><form action={reply} className="space-y-2"><input type="hidden" name="c" value={sel.id} /><Field label="Reply as staff"><textarea name="body" required maxLength={1000} rows={3} className="inp" /></Field><button className="btn">Queue reply</button></form></Card>
          : <Notice tone="slate">Take over to reply yourself. While the bot owns the conversation, staff replies are disabled.</Notice>}
      </div>}
    </div>}</>);
}
