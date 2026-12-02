import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireCtx, run } from '@/lib/auth';
import { act } from '@/lib/act';
import { dt, rupees } from '@/lib/format';
import { Badge, Card, Empty, PageHeader, Table, Td } from '@/components/ui';
import { Notice, Section, ActBtn, Tabs } from '@/components/ui2';
import { Flash } from '@/components/flash';
export const dynamic = 'force-dynamic';
async function decide(fd: FormData) { 'use server'; const id = String(fd.get('id')), ok = fd.get('ok') === '1';
  await act('/approvals', ok ? 'Approved. Booking confirmed.' : 'Rejected. Booking cancelled.', (q) => q(`select decide_booking_approval($1,$2,$3)`, [id, ok, ok ? null : 'Not approved by shop'])); }
async function outreach(fd: FormData) { 'use server'; const id = String(fd.get('id')), ok = fd.get('ok') === '1';
  await act('/approvals?tab=outreach', ok ? 'Approved. Nothing is sent automatically.' : 'Rejected.', (q) => q(`select retention_decide($1,$2)`, [id, ok])); }
export default async function Approvals({ searchParams }: { searchParams: Promise<any> }) {
  const sp = await searchParams; const ctx = await requireCtx(); if (ctx.role === 'STAFF') redirect('/?denied=owner'); const tz = ctx.business.timezone; const owner = ctx.role === 'OWNER';
  const tab = ['bookings', 'holds', 'payments', 'outreach'].includes(sp.tab) ? sp.tab : 'bookings';
  const d = await run(ctx, async (q) => ({
    appr: await q<any>(`select a.id, a.channel, a.note, a.requested_at, b.id bid, b.reference, b.start_at, b.expected_return_at, b.base_amount, c.full_name, c.phone, v.name vname from booking_approvals a join bookings b on b.id=a.booking_id join customers c on c.id=b.customer_id join vehicles v on v.id=b.vehicle_id where a.status='PENDING' order by a.requested_at`),
    done: await q<any>(`select a.status, a.decided_at, b.reference from booking_approvals a join bookings b on b.id=a.booking_id where a.status<>'PENDING' order by a.decided_at desc limit 10`),
    holds: await q<any>(`select h.id, h.source, h.start_at, h.end_at, h.expires_at, v.name vname from booking_holds h join vehicles v on v.id=h.vehicle_id where h.status='ACTIVE' order by h.expires_at`),
    links: await q<any>(`select l.id, l.status, l.amount, l.refunded_paise, l.needs_refund, l.flag, l.short_url, l.created_at, l.paid_at, b.reference, b.id bid from payment_links l join bookings b on b.id=l.booking_id order by l.created_at desc limit 60`),
    outq: owner ? await q<any>(`select o.id, o.kind, o.body, o.phone, o.status, c.full_name from outreach_queue o join customers c on c.id=o.customer_id where o.status in ('PENDING_APPROVAL','SKIPPED_NO_CONSENT') order by o.created_at desc limit 50`) : [] }));
  return (<><Flash sp={sp} /><PageHeader title="Approvals and payments" sub="Everything waiting for a decision" />
    <Tabs base="/approvals" cur={tab} tabs={[['bookings', `Bookings (${d.appr.length})`], ['holds', `Holds (${d.holds.length})`], ['payments', 'Payment links'], ...(owner ? [['outreach', 'Customer messages'] as [string, string]] : [])]} />
    {tab === 'bookings' && <>{d.appr.length === 0 ? <Empty title="Nothing waiting" hint="Bookings from the web, WhatsApp or voice that need your yes appear here." /> :
      <div className="space-y-3">{d.appr.map((a: any) => (<Card key={a.id}><div className="flex flex-wrap items-start justify-between gap-3"><div><div className="font-semibold"><Link className="text-brand" href={`/bookings/${a.bid}`}>{a.reference}</Link> · {a.vname}</div>
        <div className="text-sm text-slate-600">{a.full_name} · {a.phone} · via {a.channel}</div><div className="text-xs text-slate-500">{dt(a.start_at, tz)} to {dt(a.expected_return_at, tz)} · rental {rupees(a.base_amount)}</div>{a.note && <div className="mt-1 text-xs">{a.note}</div>}</div>
        <div className="flex gap-2"><ActBtn action={decide} fields={{ id: a.id, ok: '1' }} label="Approve and confirm" /><ActBtn action={decide} fields={{ id: a.id, ok: '0' }} label="Reject" ghost danger /></div></div></Card>))}</div>}
      {d.done.length > 0 && <p className="mt-4 text-xs text-slate-500">Recent decisions: {d.done.map((x: any) => `${x.reference} ${x.status.toLowerCase()}`).join(', ')}</p>}</>}
    {tab === 'holds' && (d.holds.length === 0 ? <Empty title="No active holds" hint="A hold keeps a vehicle for a short time while a customer pays or the shop approves." /> :
      <Table head={['Vehicle', 'Source', 'Dates', 'Expires']}>{d.holds.map((h: any) => <tr key={h.id}><Td>{h.vname}</Td><Td>{h.source}</Td><Td>{dt(h.start_at, tz)} to {dt(h.end_at, tz)}</Td><Td>{dt(h.expires_at, tz)}</Td></tr>)}</Table>)}
    {tab === 'payments' && <><Notice>Razorpay is built against a mocked network and is <b>not live-tested</b>. Rows below are real database records. Refunds and deposit returns are recorded on the booking page, where receipts are also available. A link flagged "needs refund" must be refunded by the shop; nothing refunds automatically.</Notice>
      {d.links.length === 0 ? <Empty title="No payment links yet" /> : <Table head={['Booking', 'Amount', 'Status', 'Refunded', 'Created', 'Flag']}>{d.links.map((l: any) => <tr key={l.id}><Td><Link className="text-brand" href={`/bookings/${l.bid}`}>{l.reference}</Link></Td><Td>{rupees(l.amount)}</Td><Td><Badge s={l.status} tone={l.status === 'PAID' ? 'green' : l.status === 'CREATED' ? 'blue' : 'gray'} /></Td><Td>{rupees(l.refunded_paise)}</Td><Td>{dt(l.created_at, tz)}</Td><Td>{l.needs_refund ? <Badge s="NEEDS REFUND" tone="red" /> : l.flag ?? '-'}</Td></tr>)}</Table>}</>}
    {tab === 'outreach' && owner && <><Notice tone="slate">Approving here records your decision only. Messages are not sent from this screen and only go to customers who opted in.</Notice>
      {d.outq.length === 0 ? <Empty title="No customer messages waiting" hint="Generate candidates on the Growth page." /> : <div className="space-y-2">{d.outq.map((o: any) => <Card key={o.id}><div className="flex flex-wrap items-start justify-between gap-2"><div className="text-sm"><div className="font-medium">{o.full_name} · {o.kind}</div><div className="text-slate-600">{o.body}</div></div>
        {o.status === 'PENDING_APPROVAL' ? <div className="flex gap-2"><ActBtn action={outreach} fields={{ id: o.id, ok: '1' }} label="Approve" /><ActBtn action={outreach} fields={{ id: o.id, ok: '0' }} label="Reject" ghost /></div> : <Badge s="NO CONSENT" tone="gray" />}</div></Card>)}</div>}</>}
  </>);
}
