import Link from 'next/link';
import { requireCtx, run } from '@/lib/auth';
import { dt, rupees } from '@/lib/format';
import { Card, Empty, PageHeader, Stat, Table, Td, Badge } from '@/components/ui';
import { Flash } from '@/components/flash';

export default async function Payments({ searchParams }: { searchParams: Promise<any> }) {
  const sp = await searchParams; const ctx = await requireCtx(); const tz = ctx.business.timezone;
  const tab = ['ledger', 'reports', 'pending'].includes(sp.tab) ? sp.tab : 'ledger';
  const today = new Date().toLocaleDateString('en-CA', { timeZone: tz });
  const from = /^\d{4}-\d{2}-\d{2}$/.test(sp.from || '') ? sp.from : today.slice(0, 8) + '01';
  const to = /^\d{4}-\d{2}-\d{2}$/.test(sp.to || '') ? sp.to : today;
  const d = await run(ctx, async (q) => {
    if (tab === 'ledger') return { ledger: await q<any>(`select l.*, b.reference, o.type orig_type from ledger_entries l left join bookings b on b.id=l.booking_id left join ledger_entries o on o.id=l.reverses_id
      where (l.txn_at at time zone $3)::date between $1 and $2 and ($4::text='' or l.type::text=$4) order by l.txn_no desc limit 300`, [from, to, tz, sp.type || '']) };
    if (tab === 'pending') return { pending: await q<any>(`select b.id,b.reference,b.status,c.full_name,c.phone,v.name vname,f.outstanding from booking_financials f join bookings b on b.id=f.booking_id join customers c on c.id=b.customer_id join vehicles v on v.id=b.vehicle_id where f.outstanding>0 and f.status in ('ACTIVE','OVERDUE','COMPLETED') order by f.outstanding desc`) };
    const [r] = await q<any>(`select * from report_revenue($1,$2)`, [from, to]);
    const pnl = await q<any>(`select * from vehicle_pnl($1,$2)`, [from, to]);
    const daily = await q<any>(`select (l.txn_at at time zone $3)::date d, sum(l.amount*l.direction) filter (where coalesce(o.type,l.type) in ('RENTAL_PAYMENT','ADVANCE')) collected
      from ledger_entries l left join ledger_entries o on o.id=l.reverses_id where (l.txn_at at time zone $3)::date between $1 and $2 group by 1 having sum(l.amount*l.direction) filter (where coalesce(o.type,l.type) in ('RENTAL_PAYMENT','ADVANCE')) <> 0 order by 1 desc limit 62`, [from, to, tz]);
    return { r, pnl, daily };
  });
  const tabs = ['ledger', 'reports', 'pending'].map((t) => <Link key={t} href={`/payments?tab=${t}&from=${from}&to=${to}`} className={`rounded-lg px-4 py-1.5 capitalize ${tab === t ? 'bg-white shadow-sm' : 'text-slate-600'}`}>{t}</Link>);
  const dateForm = (<form className="mb-4 flex flex-wrap items-end gap-2"><input type="hidden" name="tab" value={tab} /><label className="text-xs">From<input type="date" name="from" defaultValue={from} className="inp block" /></label><label className="text-xs">To<input type="date" name="to" defaultValue={to} className="inp block" /></label>
    {tab === 'ledger' && <select name="type" defaultValue={sp.type || ''} className="inp max-w-[200px]" aria-label="Type"><option value="">All types</option>{['RENTAL_PAYMENT', 'ADVANCE', 'DEPOSIT_IN', 'DEPOSIT_REFUND', 'ADDITIONAL_CHARGE', 'LATE_FEE', 'EXPENSE', 'ADJUSTMENT'].map((x) => <option key={x}>{x}</option>)}</select>}<button className="btn btn-ghost">Apply</button></form>);
  return (<><Flash sp={sp} /><PageHeader title="Payments and finance" />
    <div className="mb-4 flex w-fit gap-1 rounded-xl bg-slate-200/60 p-1 text-sm font-medium">{tabs}</div>
    {tab !== 'pending' && dateForm}
    {tab === 'ledger' && (d.ledger!.length === 0 ? <Empty title="No transactions in this range" /> :
      <Table head={['Txn', 'Date', 'Booking', 'Type', 'Amount', 'Method', 'Note']}>{d.ledger!.map((l: any) => (<tr key={l.id}><Td>#{l.txn_no}</Td><Td>{dt(l.txn_at, tz)}</Td><Td>{l.booking_id ? <Link className="text-brand" href={`/bookings/${l.booking_id}`}>{l.reference}</Link> : '-'}</Td>
        <Td>{l.type === 'ADJUSTMENT' ? `ADJUSTMENT of ${String(l.orig_type).replace('_', ' ')}` : l.type.replace('_', ' ')}</Td><Td className={l.direction < 0 ? 'text-red-600' : ''}>{l.direction < 0 ? '-' : ''}{rupees(l.amount)}</Td><Td>{l.method ?? '-'}</Td><Td className="max-w-[260px]">{l.description}</Td></tr>))}</Table>)}
    {tab === 'pending' && (d.pending!.length === 0 ? <Empty title="No pending balances" hint="Every active and completed booking is fully paid." /> :
      <Table head={['Booking', 'Customer', 'Vehicle', 'Status', 'Outstanding']}>{d.pending!.map((p: any) => (<tr key={p.id}><Td><Link className="font-medium text-brand" href={`/bookings/${p.id}`}>{p.reference}</Link></Td><Td>{p.full_name} · {p.phone}</Td><Td>{p.vname}</Td><Td><Badge s={p.status} /></Td><Td className="font-semibold">{rupees(p.outstanding)}</Td></tr>))}</Table>)}
    {tab === 'reports' && d.r && (<>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        <Stat label="Rental collected" value={rupees(d.r.rental_collected)} sub="payments + advances, net of corrections" />
        <Stat label="Earned revenue" value={rupees(d.r.earned_revenue)} sub="completed rentals incl. late fees and extra charges" />
        <Stat label="Charges raised" value={rupees(d.r.charges_raised)} sub="late fees + additional charges" />
        <Stat label="Deposits collected" value={rupees(d.r.deposits_collected)} sub="liability, not revenue" />
        <Stat label="Deposits refunded" value={rupees(d.r.deposits_refunded)} />
        <Stat label="Expenses" value={rupees(d.r.expenses)} tone={Number(d.r.expenses) ? 'amber' : undefined} />
      </div>
      <p className="mt-2 text-xs text-slate-500">Collected = cash actually received in the period. Earned = value of rentals completed in the period. Deposits and refunds are never included in either.</p>
      <h3 className="mb-2 mt-5 font-semibold">Vehicle-wise profit and loss</h3>
      <Table head={['Vehicle', 'Rentals', 'Revenue', 'Expenses', 'Profit']}>{d.pnl!.map((p: any) => (<tr key={p.vehicle_id}><Td><Link href={`/vehicles/${p.vehicle_id}`} className="text-brand">{p.name}</Link> <span className="text-xs text-slate-400">{p.registration_no}</span></Td><Td>{p.bookings_count}</Td><Td>{rupees(p.revenue)}</Td><Td>{rupees(p.expenses)}</Td><Td className={Number(p.profit) < 0 ? 'font-semibold text-red-600' : 'font-semibold'}>{rupees(p.profit)}</Td></tr>))}</Table>
      <h3 className="mb-2 mt-5 font-semibold">Daily rental collections</h3>
      {d.daily!.length === 0 ? <p className="text-sm text-slate-500">No collections in this range.</p> : <Table head={['Date', 'Collected']}>{d.daily!.map((x: any) => (<tr key={String(x.d)}><Td>{new Date(x.d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' })}</Td><Td>{rupees(x.collected)}</Td></tr>))}</Table>}</>)}
  </>);
}
