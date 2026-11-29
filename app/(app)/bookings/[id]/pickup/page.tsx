import { notFound, redirect } from 'next/navigation';
import { requireCtx, run } from '@/lib/auth';
import { submitInspection } from '@/lib/inspection-actions';
import { PageHeader, Card } from '@/components/ui';
import { Submit } from '@/components/client';
import { Flash } from '@/components/flash';
import { InspectionFields } from '@/components/inspection';

async function submit(id: string, fd: FormData) { 'use server'; await submitInspection('PICKUP', id, fd); }

export default async function Pickup({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<any> }) {
  const { id } = await params; const sp = await searchParams; const ctx = await requireCtx();
  const d = await run(ctx, async (q) => { const [b] = await q<any>(`select b.*, v.name vname, v.odometer_km, c.full_name from bookings b join vehicles v on v.id=b.vehicle_id join customers c on c.id=b.customer_id where b.id=$1`, [id]); return b; });
  if (!d) notFound();
  if (d.status !== 'CONFIRMED') redirect(`/bookings/${id}?err=${encodeURIComponent('Only confirmed bookings can be picked up')}`);
  return (<><Flash sp={sp} /><PageHeader title="Pickup inspection" sub={`${d.reference} · ${d.vname} · ${d.full_name}`} />
    <Card className="max-w-2xl"><form action={submit.bind(null, id)}><InspectionFields kind="PICKUP" lastOdo={d.odometer_km} /><div className="mt-4"><Submit>Complete pickup</Submit></div></form></Card></>);
}
