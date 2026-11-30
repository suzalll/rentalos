import Link from 'next/link';
import { requireOwner, run } from '@/lib/auth';
import { rupees, dt } from '@/lib/format';
import { waLink, duesMessage } from '@/lib/money';
import { Card, PageHeader, Stat } from '@/components/ui';
import { CopyBtn } from '@/components/copy';

export default async function Today() {
  const ctx = await requireOwner(); const tz = ctx.business.timezone; const shop = ctx.business.display_name;
  const d = await run(ctx, async (q) => {
    await q(`select mark_overdue()`);
    const methods = await q<any>(`select coalesce(l.method::text,'OTHER') method, sum(l.amount*l.direction)::bigint amt from ledger_entries l left join ledger_entries o on o.id=l.reverses_id
      where (l.txn_at at time zone $1)::date = (now() at time zone $1)::date and coalesce(o.type,l.type) in ('RENTAL_PAYMENT','ADVANCE') group by 1 having sum(l.amount*l.direction) <> 0 order by 2 desc`, [tz]);
    const [dep] = await q<any>(`select coalesce(sum(l.amount*l.direction),0)::bigint amt from ledger_entries l left join ledger_entries o on o.id=l.reverses_id
      where (l.txn_at at time zone $1)::date = (now() at time zone $1)::date and coalesce(o.type,l.type) = 'DEPOSIT_IN'`, [tz]);
    const [exp] = await q<any>(`select coalesce(sum(amount),0)::bigint amt from expenses where spent_on = (now() at time zone $1)::date`, [tz]);
    const dues = await q<any>(`select b.id,b.reference,b.status,c.full_name,c.phone,v.name vname,f.outstanding from booking_financials f join bookings b on b.id=f.booking_id join customers c on c.id=b.customer_id join vehicles v on v.id=b.vehicle_id
      where f.outstanding>0 and f.status in ('ACTIVE','OVERDUE','COMPLETED') order by f.outstanding desc`);
    const rets = await q<any>(`select b.id,b.reference,b.expected_return_at,c.full_name,v.name vname from bookings b join customers c on c.id=b.customer_id join vehicles v on v.id=b.vehicle_id
      where b.status in ('ACTIVE','OVERDUE','CONFIRMED') and (b.expected_return_at at time zone $1)::date = (now() at time zone $1)::date + 1 order by b.expected_return_at`, [tz]);
    return { methods, dep, exp, dues, rets };
  });
  const total = d.methods.reduce((a: number, m: any) => a + Number(m.amt), 0);
  const dueTotal = d.dues.reduce((a: number, x: any) => a + Number(x.outstanding), 0);
  const day = new Date().toLocaleDateString('en-IN', { timeZone: tz, weekday: 'long', day: '2-digit', month: 'short', year: 'numeric' });
  const split = d.methods.length ? d.methods.map((m: any) => `${m.method} ${rupees(m.amt)}`).join(', ') : 'no payments yet';
  const summary = [`*Aaj ka hisaab* - ${shop}`, day, '',
    `Collection: ${rupees(total)} (${split})`, `Kharcha (expenses): ${rupees(d.exp.amt)}`, `Pending dues: ${rupees(dueTotal)} (${d.dues.length} booking${d.dues.length === 1 ? '' : 's'})`,
    `Kal return: ${d.rets.length ? d.rets.map((r: any) => `${r.vname} (${r.full_name}, ${dt(r.expected_return_at, tz).split(', ')[1] ?? ''})`).join('; ') : 'koi nahi'}`].join('\n');
  return (
    <>
      <PageHeader title="Aaj ka hisaab" sub={`${day} · recorded entries only`} actions={<>
        <a className="btn" href={`https://wa.me/?text=${encodeURIComponent(summary)}`} target="_blank" rel="noopener noreferrer">Share on WhatsApp</a>
        <CopyBtn text={summary} /></>} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Collected today" value={rupees(total)} tone={total ? 'green' : undefined} sub="rental payments + advances" />
        <Stat label="Expenses today" value={rupees(d.exp.amt)} />
        <Stat label="Pending dues" value={rupees(dueTotal)} tone={dueTotal ? 'amber' : undefined} href="/payments?tab=pending" sub={`${d.dues.length} booking${d.dues.length === 1 ? '' : 's'}`} />
        <Stat label="Deposits taken today" value={rupees(d.dep.amt)} sub="liability, not income" />
      </div>
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <Card>
          <h3 className="mb-2 font-semibold">Collection by method</h3>
          {d.methods.length === 0 ? <p className="text-sm text-slate-500">No rental payments recorded today.</p> : d.methods.map((m: any) => (
            <div key={m.method} className="flex items-center justify-between border-b border-slate-100 py-2 text-sm last:border-0"><span className="font-medium">{m.method}</span><span className="font-semibold">{rupees(m.amt)}</span></div>))}
        </Card>
        <Card>
          <h3 className="mb-2 font-semibold">Vehicles returning tomorrow</h3>
          {d.rets.length === 0 ? <p className="text-sm text-slate-500">Nothing due back tomorrow.</p> : d.rets.map((r: any) => (
            <Link key={r.id} href={`/bookings/${r.id}`} className="flex items-center justify-between border-b border-slate-100 py-2 text-sm last:border-0"><span><b>{r.vname}</b> · {r.full_name}</span><span className="text-slate-500">{dt(r.expected_return_at, tz)}</span></Link>))}
        </Card>
      </div>
      <Card className="mt-4">
        <h3 className="mb-2 font-semibold">Pending dues</h3>
        {d.dues.length === 0 ? <p className="text-sm text-slate-500">No pending balances.</p> : d.dues.slice(0, 12).map((x: any) => (
          <div key={x.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 py-2 text-sm last:border-0">
            <Link href={`/bookings/${x.id}`} className="min-w-0"><b>{x.full_name}</b> <span className="text-slate-500">· {x.vname} · {x.reference}</span></Link>
            <span className="flex items-center gap-2"><b className="text-amber-700">{rupees(x.outstanding)}</b>
              <a className="btn btn-ghost btn-sm" target="_blank" rel="noopener noreferrer" href={waLink(x.phone, duesMessage({ name: x.full_name, shop, amount: x.outstanding, vehicle: x.vname, ref: x.reference }))}>Remind</a></span>
          </div>))}
        {d.dues.length > 12 && <Link href="/payments?tab=pending" className="mt-2 block text-sm text-brand">See all {d.dues.length} dues</Link>}
      </Card>
      <p className="mt-3 text-xs text-slate-500">Share and Remind open WhatsApp with the message ready. You press send yourself. Nothing is sent automatically.</p>
    </>
  );
}
