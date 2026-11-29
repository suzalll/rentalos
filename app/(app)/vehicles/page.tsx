import Link from 'next/link';
import { requireCtx, run } from '@/lib/auth';
import { rupees } from '@/lib/format';
import { Badge, Card, Empty, PageHeader } from '@/components/ui';
import { Flash } from '@/components/flash';

export default async function Vehicles({ searchParams }: { searchParams: Promise<any> }) {
  const sp = await searchParams; const ctx = await requireCtx();
  const rows = await run(ctx, (q) => q<any>(
    `select * from vehicles_live where ($1::text = '' or live_status::text = $1) and ($2::text = '' or category::text = $2)
       and ($3::text = '' or name ilike '%'||$3||'%' or registration_no ilike '%'||$3||'%' or brand ilike '%'||$3||'%') order by name`,
    [sp.status || '', sp.category || '', sp.q || '']));
  return (
    <>
      <Flash sp={sp} />
      <PageHeader title="Vehicles" sub={`${rows.length} shown`} actions={ctx.role === 'OWNER' && <Link href="/vehicles/new" className="btn">+ Add vehicle</Link>} />
      <form className="mb-4 grid grid-cols-2 gap-2 md:grid-cols-4">
        <input name="q" defaultValue={sp.q} placeholder="Search name, plate, brand" className="inp col-span-2 md:col-span-1" aria-label="Search" />
        <select name="category" defaultValue={sp.category || ''} className="inp" aria-label="Category"><option value="">All categories</option>{['CAR', 'BIKE', 'SCOOTER', 'COMMERCIAL'].map((c) => <option key={c}>{c}</option>)}</select>
        <select name="status" defaultValue={sp.status || ''} className="inp" aria-label="Status"><option value="">All statuses</option>{['AVAILABLE', 'BOOKED', 'RENTED', 'MAINTENANCE', 'INACTIVE'].map((c) => <option key={c}>{c}</option>)}</select>
        <button className="btn btn-ghost">Filter</button>
      </form>
      {rows.length === 0 ? <Empty title="No vehicles match" hint="Try clearing filters, or add a vehicle." /> : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {rows.map((v: any) => (
            <Link key={v.id} href={`/vehicles/${v.id}`}><Card className="h-full transition hover:shadow-md">
              <div className="flex items-start justify-between gap-2"><div><div className="font-semibold">{v.name}</div><div className="text-xs text-slate-500">{[v.brand, v.model].filter(Boolean).join(' ') || v.category} · {v.registration_no}</div></div><Badge s={v.live_status} /></div>
              <div className="mt-3 grid grid-cols-3 gap-2 text-xs text-slate-600">
                <div><div className="text-slate-400">Hour</div><b>{rupees(v.rate_hour)}</b></div><div><div className="text-slate-400">Day</div><b>{rupees(v.rate_day)}</b></div><div><div className="text-slate-400">Week</div><b>{rupees(v.rate_week)}</b></div></div>
              <div className="mt-2 text-xs text-slate-500">Deposit {rupees(v.deposit)} · {v.odometer_km.toLocaleString('en-IN')} km</div>
            </Card></Link>))}
        </div>)}
    </>
  );
}
