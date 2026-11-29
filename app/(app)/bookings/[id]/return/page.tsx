import { notFound, redirect } from 'next/navigation';
import { requireCtx, run } from '@/lib/auth';
import { PageHeader, Card } from '@/components/ui';
import { Submit } from '@/components/client';
import { Flash } from '@/components/flash';
import { InspectionFields } from '@/components/inspection';
import { dtFull, rupees } from '@/lib/format';
import { submitInspection } from '@/lib/inspection-actions';

async function submit(id: string, fd: FormData) { 'use server'; await submitInspection('RETURN', id, fd); }

export default async function Return({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<any> }) {
  const { id } = await params; const sp = await searchParams; const ctx = await requireCtx();
  const d = await run(ctx, async (q) => {
    const [b] = await q<any>(`select b.*, v.name vname, v.odometer_km, c.full_name from bookings b join vehicles v on v.id=b.vehicle_id join customers c on c.id=b.customer_id where b.id=$1`, [id]);
    return b && { ...b, fee: (await q<any>(`select calc_late_fee($1,$2,$3,now(),$4,$5) fee`, [b.rate_hour, b.rate_day, b.expected_return_at, ctx.business.late_grace_minutes, ctx.business.late_fee_multiplier_bps]))[0].fee };
  });
  if (!d) notFound();
  if (!['ACTIVE', 'OVERDUE'].includes(d.status)) redirect(`/bookings/${id}?err=${encodeURIComponent('This booking is not currently rented out')}`);
  return (<><Flash sp={sp} /><PageHeader title="Return inspection" sub={`${d.reference} · ${d.vname} · ${d.full_name}`} />
    {Number(d.fee) > 0 && <div className="mb-4 max-w-2xl rounded-xl bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200">Expected return was {dtFull(d.expected_return_at, ctx.business.timezone)}. A late charge of <b>{rupees(d.fee)}</b> will be added automatically (the owner can waive it with an adjustment).</div>}
    <Card className="max-w-2xl"><form action={submit.bind(null, id)}><InspectionFields kind="RETURN" lastOdo={d.odometer_km} /><div className="mt-4"><Submit>Complete return</Submit></div></form>
      <p className="mt-3 text-xs text-slate-500">Damage is recorded as evidence only. No charge is added automatically for damage; the owner reviews and adds it on the booking.</p></Card></>);
}
