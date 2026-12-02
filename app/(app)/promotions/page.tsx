import { requireOwner, run } from '@/lib/auth';
import { act } from '@/lib/act';
import { dOnly, rupees } from '@/lib/format';
import { Badge, Card, Empty, PageHeader } from '@/components/ui';
import { Notice, ActBtn } from '@/components/ui2';
import { Flash } from '@/components/flash';
export const dynamic = 'force-dynamic';
async function suggest() { 'use server'; await act('/promotions', (r: any) => Number(r?.[0]?.n) > 0 ? `${Number(r[0].n)} new suggestion(s).` : 'No new suggestions. No idle vehicle needs a promotion right now.', (q) => q(`select promo_suggest() n`)); }
async function decide(fd: FormData) { 'use server'; const id = String(fd.get('id')), ok = fd.get('ok') === '1'; await act('/promotions', ok ? 'Promotion approved. It applies to new bookings in its dates.' : 'Rejected.', (q) => q(`select promo_decide($1,$2)`, [id, ok])); }
export default async function Promotions({ searchParams }: { searchParams: Promise<any> }) {
  const sp = await searchParams; const ctx = await requireOwner();
  const d = await run(ctx, async (q) => { const rows = await q<any>(`select p.*, v.name vname from promotions p join vehicles v on v.id=p.vehicle_id order by p.created_at desc limit 60`);
    for (const r of rows) if (r.status === 'APPROVED' || r.status === 'ENDED') r.result = (await q<any>(`select promo_result($1) r`, [r.id]))[0].r; return rows; });
  return (<><Flash sp={sp} /><PageHeader title="Promotions and revenue manager" sub="Suggestions need your approval. Nothing changes a price on its own." actions={<ActBtn action={suggest} label="Refresh suggestions" small={false} />} />
    <Notice tone="slate">Suggestions are rules over your own bookings. Expected impact is an estimate and says so when there is too little history. Results compare against the same vehicle's previous 28 days.</Notice>
    {d.length === 0 ? <Empty title="No promotions yet" hint="Press Refresh suggestions to look for idle vehicles." /> : <div className="space-y-3">{d.map((p: any) => (<Card key={p.id}>
      <div className="flex flex-wrap items-start justify-between gap-3"><div><div className="font-semibold">{p.vname}: {p.discount_pct}% off</div><div className="text-xs text-slate-500">{dOnly(p.from_date)} to {dOnly(p.to_date)}</div><div className="mt-1 text-sm text-slate-700">{p.reason}</div>
        {p.expected && Object.keys(p.expected).length > 0 && <div className="mt-1 text-xs text-slate-500">Expected: {Object.entries(p.expected).map(([k, v]) => `${k.replace(/_/g, ' ')} ${k.includes('paise') ? rupees(v as any) : String(v)}`).join(' · ')}</div>}</div>
        <div className="flex items-center gap-2"><Badge s={p.status} tone={p.status === 'APPROVED' ? 'green' : p.status === 'PROPOSED' ? 'amber' : 'gray'} />
          {p.status === 'PROPOSED' && <><ActBtn action={decide} fields={{ id: p.id, ok: '1' }} label="Approve" /><ActBtn action={decide} fields={{ id: p.id, ok: '0' }} label="Reject" ghost /></>}</div></div>
      {p.result && <div className="mt-2 rounded-lg bg-slate-50 p-2 text-xs text-slate-700">Actual: {p.result.promo_bookings} booking(s), {rupees(p.result.revenue_paise)} revenue. Baseline expected {p.result.baseline_expected_bookings}; incremental estimate {p.result.incremental_estimate}. <span className="text-slate-500">{p.result.note}</span></div>}</Card>))}</div>}</>);
}
