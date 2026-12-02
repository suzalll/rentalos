import { requireOwner, run } from '@/lib/auth';
import { act } from '@/lib/act';
import { dOnly, rupees } from '@/lib/format';
import { Badge, Card, Empty, Field, PageHeader, Table, Td } from '@/components/ui';
import { Notice, Section, ActBtn } from '@/components/ui2';
import { Flash } from '@/components/flash';
export const dynamic = 'force-dynamic';
async function newPartner(fd: FormData) { 'use server'; await act('/growth', 'Partner added.', (q) => q(`select partner_create($1,$2,$3,$4,$5,$6,$7)`, [String(fd.get('name')), String(fd.get('kind')), String(fd.get('code')), Number(fd.get('pct') || 0), Math.round(Number(fd.get('flat') || 0) * 100), String(fd.get('contact') || '') || null, String(fd.get('phone') || '') || null])); }
async function paid(fd: FormData) { 'use server'; await act('/growth', 'Marked paid. Pay the partner outside RentalOS.', (q) => q(`select partner_mark_paid($1)`, [String(fd.get('id'))])); }
async function rewarded(fd: FormData) { 'use server'; await act('/growth', 'Marked rewarded. Give the reward yourself.', (q) => q(`select referral_mark_rewarded($1)`, [String(fd.get('id'))])); }
async function reward(fd: FormData) { 'use server'; await act('/growth', 'Referral reward saved.', (q, ctx) => q(`update business_settings set referral_reward_paise=$1 where business_id=$2`, [Math.round(Number(fd.get('r')) * 100), ctx.business.id])); }
async function gen() { 'use server'; await act('/growth', (r: any) => `Candidates checked: ${JSON.stringify(r?.[0]?.n ?? {}).replace(/[{}"]/g, '')}. Review them under Approvals, Customer messages.`, (q) => q(`select retention_generate() n`)); }
export default async function Growth({ searchParams }: { searchParams: Promise<any> }) {
  const sp = await searchParams; const ctx = await requireOwner();
  const to = new Date(), from = new Date(Date.now() - 90 * 864e5); const f = (x: Date) => x.toISOString().slice(0, 10);
  const d = await run(ctx, async (q) => ({ rep: await q<any>(`select * from partner_report($1,$2)`, [f(from), f(to)]),
    com: await q<any>(`select pc.id, pc.amount_paise, pc.status, p.name, b.reference from partner_commissions pc join partners p on p.id=pc.partner_id join bookings b on b.id=pc.booking_id where pc.status='ACCRUED' order by pc.created_at limit 50`),
    refs: await q<any>(`select r.id, r.status, r.reward_paise, r.created_at, a.full_name referrer, b.full_name referee from referrals r join customers a on a.id=r.referrer_customer_id join customers b on b.id=r.referee_customer_id order by r.created_at desc limit 50`),
    reward: (await q<any>(`select referral_reward_paise r from business_settings limit 1`))[0].r,
    queue: (await q<any>(`select status, count(*)::int n from outreach_queue group by 1`)) }));
  return (<><Flash sp={sp} /><PageHeader title="Growth: partners, referrals, retention" sub="Last 90 days, from your own bookings" />
    <Notice tone="slate">Nothing here pays anyone or messages a customer. Commissions and rewards are records for you to settle. Customer messages go to the approval queue and only to customers who opted in.</Notice>
    <Section title="B2B partners">{d.rep.length === 0 ? <Empty title="No partners yet" /> : <Table head={['Partner', 'Type', 'Leads', 'Bookings', 'Completed', 'Revenue', 'Commission']}>{d.rep.map((r: any) => <tr key={r.partner_id}><Td>{r.name}</Td><Td>{r.kind}</Td><Td>{r.leads}</Td><Td>{r.bookings}</Td><Td>{r.completed}</Td><Td>{rupees(r.revenue_paise)}</Td><Td>{rupees(r.commission_paise)}</Td></tr>)}</Table>}
      <Card className="mt-3"><form action={newPartner} className="grid gap-2 md:grid-cols-4"><Field label="Name"><input name="name" required className="inp" /></Field><Field label="Type"><select name="kind" className="inp">{['HOTEL', 'HOSTEL', 'RESORT', 'TRAVEL_AGENCY', 'TOUR_OPERATOR', 'CORPORATE', 'WEDDING_PLANNER', 'EVENT_ORGANISER', 'OTHER'].map((k) => <option key={k}>{k}</option>)}</select></Field>
        <Field label="Code (4-12 letters/digits)"><input name="code" required pattern="[A-Za-z0-9]{4,12}" className="inp" /></Field><Field label="Commission % (max 30)"><input name="pct" type="number" min={0} max={30} step="0.5" defaultValue={0} className="inp" /></Field>
        <Field label="Flat per booking (₹)"><input name="flat" type="number" min={0} defaultValue={0} className="inp" /></Field><Field label="Contact"><input name="contact" className="inp" /></Field><Field label="Phone"><input name="phone" className="inp" /></Field><div className="flex items-end"><button className="btn">Add partner</button></div></form></Card></Section>
    <Section title="Commissions to settle">{d.com.length === 0 ? <Empty title="Nothing accrued" /> : <Table head={['Partner', 'Booking', 'Amount', '']}>{d.com.map((c: any) => <tr key={c.id}><Td>{c.name}</Td><Td>{c.reference}</Td><Td>{rupees(c.amount_paise)}</Td><Td><ActBtn action={paid} fields={{ id: c.id }} label="Mark paid" ghost /></Td></tr>)}</Table>}</Section>
    <Section title="Referrals" hint="A reward is recorded when the friend completes a first booking."><Card className="mb-3"><form action={reward} className="flex flex-wrap items-end gap-2"><label className="text-sm">Reward per qualified referral (₹)<input name="r" type="number" min={0} defaultValue={Number(d.reward) / 100} className="inp" /></label><button className="btn btn-ghost">Save</button></form></Card>
      {d.refs.length === 0 ? <Empty title="No referrals yet" /> : <Table head={['Referrer', 'Friend', 'Status', 'Reward', '']}>{d.refs.map((r: any) => <tr key={r.id}><Td>{r.referrer}</Td><Td>{r.referee}</Td><Td><Badge s={r.status} /></Td><Td>{rupees(r.reward_paise)}</Td><Td>{r.status === 'QUALIFIED' && <ActBtn action={rewarded} fields={{ id: r.id }} label="Mark rewarded" ghost />}</Td></tr>)}</Table>}</Section>
    <Section title="Retention" hint="Finds abandoned enquiries, review requests and come-back candidates."><ActBtn action={gen} label="Find candidates" small={false} /><p className="mt-2 text-xs text-slate-500">Queue: {d.queue.length ? d.queue.map((x: any) => `${x.n} ${x.status.toLowerCase().replace(/_/g, ' ')}`).join(', ') : 'empty'}. Review under Approvals.</p></Section></>);
}
