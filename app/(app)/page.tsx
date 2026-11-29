import Link from 'next/link';
import { requireCtx, run } from '@/lib/auth';
import { rupees, dt, dOnly } from '@/lib/format';
import { Badge, Card, Empty, PageHeader, Stat } from '@/components/ui';
import { Flash } from '@/components/flash';

export default async function Overview({ searchParams }: { searchParams: Promise<any> }) {
  const sp = await searchParams;
  const ctx = await requireCtx();
  const tz = ctx.business.timezone;
  const d = await run(ctx, async (q) => {
    await q(`select mark_overdue()`);
    const [dash] = await q<any>(`select dashboard_summary() as d`);
    const [rev] = await q<any>(`select * from report_revenue((now() at time zone $1)::date, (now() at time zone $1)::date)`, [tz]);
    const [mrev] = await q<any>(`select * from report_revenue(date_trunc('month', now() at time zone $1)::date, (now() at time zone $1)::date)`, [tz]);
    const pick = await q<any>(`select b.id, b.reference, b.start_at, c.full_name, v.name vehicle from bookings b join customers c on c.id=b.customer_id join vehicles v on v.id=b.vehicle_id
       where b.status='CONFIRMED' and (b.start_at at time zone $1)::date = (now() at time zone $1)::date order by b.start_at`, [tz]);
    const ret = await q<any>(`select b.id, b.reference, b.expected_return_at, b.status, c.full_name, v.name vehicle from bookings b join customers c on c.id=b.customer_id join vehicles v on v.id=b.vehicle_id
       where (b.status in ('ACTIVE','OVERDUE')) and ((b.expected_return_at at time zone $1)::date <= (now() at time zone $1)::date) order by b.expected_return_at`, [tz]);
    const exp = await q<any>(`select d.doc_type, d.expires_on, v.id vid, v.name from vehicle_documents d join vehicles v on v.id=d.vehicle_id where d.expires_on is not null and d.expires_on <= current_date + 30 order by d.expires_on limit 8`);
    const mnt = await q<any>(`select m.title, m.due_on, v.id vid, v.name from maintenance_reminders m join vehicles v on v.id=m.vehicle_id where m.done_at is null and m.due_on is not null and m.due_on <= current_date + 14 order by m.due_on limit 8`);
    return { dash: dash.d, rev, mrev, pick, ret, exp, mnt };
  });
  const s = d.dash;
  return (
    <>
      <Flash sp={sp} />
      <PageHeader title="Overview" sub={`${ctx.business.display_name} · live data`} actions={<Link href="/bookings/new" className="btn">+ New booking</Link>} />
      {(s.overdue > 0 || d.exp.length > 0 || d.mnt.length > 0) && (
        <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900 ring-1 ring-amber-200">
          <span className="font-semibold">Needs attention:</span>
          {s.overdue > 0 && <Link href="/bookings?status=OVERDUE" className="tap rounded-full bg-white px-3 py-1 font-medium ring-1 ring-amber-300">{s.overdue} overdue rental{s.overdue > 1 ? 's' : ''}</Link>}
          {d.exp.length > 0 && <span className="rounded-full bg-white px-3 py-1 font-medium ring-1 ring-amber-300">{d.exp.length} document expiring</span>}
          {d.mnt.length > 0 && <span className="rounded-full bg-white px-3 py-1 font-medium ring-1 ring-amber-300">{d.mnt.length} maintenance due</span>}
        </div>
      )}
      <div className="mb-5 grid grid-cols-2 gap-2 md:grid-cols-4">
        <Link href="/bookings/new" className="btn">+ New booking</Link>
        <Link href="/customers/new" className="btn btn-ghost">+ New customer</Link>
        <Link href="/inspections" className="btn btn-ghost">Pickups and returns</Link>
        <Link href="/payments" className="btn btn-ghost">Payments</Link>
      </div>
      <Card className="mb-5">
        <div className="mb-2 flex items-baseline justify-between"><h3 className="font-semibold">Fleet right now</h3><span className="text-sm text-slate-500">{s.total_vehicles - s.available - s.maintenance} of {s.total_vehicles} out or reserved</span></div>
        <div className="flex h-3 overflow-hidden rounded-full bg-slate-100" role="img" aria-label="Fleet status">
          <div className="bg-amber-500" style={{ width: `${s.total_vehicles ? (s.rented / s.total_vehicles) * 100 : 0}%` }} />
          <div className="bg-blue-400" style={{ width: `${s.total_vehicles ? (s.booked / s.total_vehicles) * 100 : 0}%` }} />
          <div className="bg-red-400" style={{ width: `${s.total_vehicles ? (s.maintenance / s.total_vehicles) * 100 : 0}%` }} />
        </div>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
          <span><i className="mr-1 inline-block h-2 w-2 rounded-full bg-amber-500" />Rented {s.rented}</span>
          <span><i className="mr-1 inline-block h-2 w-2 rounded-full bg-blue-400" />Booked next 24h {s.booked}</span>
          <span><i className="mr-1 inline-block h-2 w-2 rounded-full bg-red-400" />Maintenance {s.maintenance}</span>
          <span><i className="mr-1 inline-block h-2 w-2 rounded-full bg-slate-200" />Available {s.available}</span>
        </div>
      </Card>
      <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Fleet</h2>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Stat label="Total vehicles" value={s.total_vehicles} href="/vehicles" />
        <Stat label="Available" value={s.available} tone="green" href="/vehicles?status=AVAILABLE" />
        <Stat label="Booked (next 24h)" value={s.booked} href="/vehicles?status=BOOKED" />
        <Stat label="Rented now" value={s.rented} tone="amber" href="/vehicles?status=RENTED" />
        <Stat label="Maintenance" value={s.maintenance} tone={s.maintenance ? 'red' : undefined} href="/vehicles?status=MAINTENANCE" />
      </div>
      <h2 className="mb-2 mt-5 text-xs font-semibold uppercase tracking-wide text-slate-500">Today</h2>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Pickups today" value={s.pickups_today} />
        <Stat label="Returns due today" value={s.returns_today} />
        <Stat label="Overdue rentals" value={s.overdue} tone={s.overdue ? 'red' : undefined} href="/bookings?status=OVERDUE" />
        <Stat label="Pending balances" value={rupees(s.pending_balance)} tone={Number(s.pending_balance) ? 'amber' : undefined} href="/payments?tab=pending" />
      </div>
      <h2 className="mb-2 mt-5 text-xs font-semibold uppercase tracking-wide text-slate-500">Money</h2>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Rental collected today" value={rupees(d.rev.rental_collected)} sub="cash/UPI/card received for rentals" />
        <Stat label="Rental collected this month" value={rupees(d.mrev.rental_collected)} sub={`earned (completed): ${rupees(d.mrev.earned_revenue)}`} />
        <Stat label="Security deposits held" value={rupees(s.deposits_held)} sub="liability, not revenue" />
        <Stat label="Expenses this month" value={rupees(d.mrev.expenses)} />
      </div>
      <div className="mt-5 grid gap-4 md:grid-cols-2">
        <Card>
          <h3 className="mb-2 font-semibold">Pickups today</h3>
          {d.pick.length === 0 ? <p className="text-sm text-slate-500">No pickups scheduled today.</p> : d.pick.map((b: any) => (
            <Link key={b.id} href={`/bookings/${b.id}`} className="flex items-center justify-between border-b border-slate-100 py-2 text-sm last:border-0"><span><b>{b.vehicle}</b> · {b.full_name}</span><span className="text-slate-500">{dt(b.start_at, tz)}</span></Link>))}
        </Card>
        <Card>
          <h3 className="mb-2 font-semibold">Returns due / overdue</h3>
          {d.ret.length === 0 ? <p className="text-sm text-slate-500">Nothing due back today.</p> : d.ret.map((b: any) => (
            <Link key={b.id} href={`/bookings/${b.id}`} className="flex items-center justify-between border-b border-slate-100 py-2 text-sm last:border-0"><span><b>{b.vehicle}</b> · {b.full_name}</span><span className="flex items-center gap-2 text-slate-500">{dt(b.expected_return_at, tz)} {b.status === 'OVERDUE' && <Badge s="OVERDUE" />}</span></Link>))}
        </Card>
        <Card>
          <h3 className="mb-2 font-semibold">Document expiries (30 days)</h3>
          {d.exp.length === 0 ? <p className="text-sm text-slate-500">No documents expiring soon.</p> : d.exp.map((e: any, i: number) => (
            <Link key={i} href={`/vehicles/${e.vid}`} className="flex justify-between border-b border-slate-100 py-2 text-sm last:border-0"><span>{e.name} · {e.doc_type}</span><span className={new Date(e.expires_on) < new Date() ? 'font-semibold text-red-600' : 'text-slate-500'}>{dOnly(e.expires_on, tz)}</span></Link>))}
        </Card>
        <Card>
          <h3 className="mb-2 font-semibold">Maintenance reminders (14 days)</h3>
          {d.mnt.length === 0 ? <p className="text-sm text-slate-500">No maintenance due.</p> : d.mnt.map((e: any, i: number) => (
            <Link key={i} href={`/vehicles/${e.vid}`} className="flex justify-between border-b border-slate-100 py-2 text-sm last:border-0"><span>{e.name} · {e.title}</span><span className="text-slate-500">{dOnly(e.due_on, tz)}</span></Link>))}
        </Card>
      </div>
      {s.total_vehicles === 0 && <div className="mt-5"><Empty title="No vehicles yet" hint="Add your first vehicle to start taking bookings." action={<Link href="/vehicles/new" className="btn">Add vehicle</Link>} /></div>}
    </>
  );
}
