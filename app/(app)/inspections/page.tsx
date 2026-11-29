import Link from 'next/link';
import { requireCtx, run } from '@/lib/auth';
import { dtFull } from '@/lib/format';
import { Badge, Card, Empty, PageHeader } from '@/components/ui';
import { Flash } from '@/components/flash';

export default async function Inspections({ searchParams }: { searchParams: Promise<any> }) {
  const sp = await searchParams; const ctx = await requireCtx(); const tz = ctx.business.timezone;
  const d = await run(ctx, async (q) => ({
    due: await q<any>(`select b.id,b.reference,b.status,v.name vname,c.full_name,b.start_at,b.expected_return_at from bookings b join vehicles v on v.id=b.vehicle_id join customers c on c.id=b.customer_id where b.status in ('CONFIRMED','ACTIVE','OVERDUE') order by b.start_at`),
    done: await q<any>(`select i.*, b.reference, b.id bid, v.name vname, (select count(*) from inspection_photos p where p.inspection_id=i.id) photos from inspections i join bookings b on b.id=i.booking_id join vehicles v on v.id=i.vehicle_id order by i.created_at desc limit 50`),
  }));
  return (<><Flash sp={sp} /><PageHeader title="Inspections" sub="Pickup and return checks with photos and customer acknowledgement" />
    <h3 className="mb-2 font-semibold">Waiting for pickup or return</h3>
    {d.due.length === 0 ? <Empty title="Nothing waiting" /> : <div className="grid gap-2 md:grid-cols-2">{d.due.map((b: any) => (<Card key={b.id} className="flex items-center justify-between gap-2 text-sm"><div><b>{b.vname}</b> · {b.full_name}<div className="text-xs text-slate-500">{b.reference} · {b.status === 'CONFIRMED' ? 'pickup ' + dtFull(b.start_at, tz) : 'due ' + dtFull(b.expected_return_at, tz)}</div></div>
      <Link className="btn btn-sm" href={`/bookings/${b.id}/${b.status === 'CONFIRMED' ? 'pickup' : 'return'}`}>{b.status === 'CONFIRMED' ? 'Pickup' : 'Return'}</Link></Card>))}</div>}
    <h3 className="mb-2 mt-6 font-semibold">Recent inspections</h3>
    {d.done.length === 0 ? <Empty title="No inspections yet" /> : <div className="grid gap-2 md:grid-cols-2">{d.done.map((i: any) => (<Link key={i.id} href={`/bookings/${i.bid}`}><Card className="text-sm"><div className="flex justify-between"><b>{i.type} · {i.vname}</b><Badge s={i.type} tone={i.type === 'PICKUP' ? 'blue' : 'green'} /></div><div className="text-xs text-slate-500">{i.reference} · {dtFull(i.created_at, tz)} · {i.odometer_km} km · fuel {i.fuel_level}% · {i.photos} photos</div>{i.damage_notes && <div className="mt-1 text-amber-700">Damage: {i.damage_notes}</div>}</Card></Link>))}</div>}</>);
}
