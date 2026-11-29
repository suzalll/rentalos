import Link from 'next/link';
import { requireCtx, run } from '@/lib/auth';
import { guard, optStr, str } from '@/lib/actions';
import { durationText, localInput, rupees, toPaise } from '@/lib/format';
import { Badge, Card, Empty, Field, PageHeader } from '@/components/ui';
import { Submit } from '@/components/client';
import { Flash } from '@/components/flash';

async function create(fd: FormData) {
  'use server';
  const ctx = await requireCtx();
  const start = str(fd, 'start'), end = str(fd, 'end');
  await guard(`/bookings/new?start=${start}&end=${end}`, async () => {
    if (!str(fd, 'customer') || !str(fd, 'vehicle')) throw new Error('VALIDATION: choose a customer and a vehicle');
    const dep = fd.get('deposit') !== null && String(fd.get('deposit')) !== '' ? toPaise(fd.get('deposit')) : null;
    const b = await run(ctx, async (q) => (await q<any>(
      `select * from create_booking($1,$2,($3::timestamp at time zone $5),($4::timestamp at time zone $5),$6,true,$7)`,
      [str(fd, 'customer'), str(fd, 'vehicle'), start, end, ctx.business.timezone, optStr(fd, 'notes'), dep]))[0]);
    return { msg: `Booking ${b.reference} confirmed`, to: `/bookings/${b.id}` };
  });
}

export default async function NewBooking({ searchParams }: { searchParams: Promise<any> }) {
  const sp = await searchParams; const ctx = await requireCtx(); const tz = ctx.business.timezone;
  const now = new Date();
  const start = sp.start || localInput(new Date(Math.ceil(+now / 36e5) * 36e5), tz);
  const end = sp.end || localInput(new Date(Math.ceil(+now / 36e5) * 36e5 + 864e5), tz);
  const valid = !!sp.start || true;
  const data = await run(ctx, async (q) => {
    const customers = await q<any>(`select id, full_name, phone, restricted from customers order by full_name`);
    let vehicles: any[] = [];
    let err = '';
    try {
      vehicles = await q<any>(
        `select v.*, calc_rental_amount(v.rate_hour,v.rate_day,v.rate_week,($1::timestamp at time zone $3),($2::timestamp at time zone $3)) as price,
           not exists (select 1 from bookings b where b.vehicle_id=v.id and b.status in ('CONFIRMED','ACTIVE','OVERDUE') and b.period && tstzrange(($1::timestamp at time zone $3),($2::timestamp at time zone $3),'[)'))
           and not (($1::timestamp at time zone $3) < now() and exists (select 1 from bookings b where b.vehicle_id=v.id and b.status in ('ACTIVE','OVERDUE'))) as free
         from vehicles v where v.status not in ('MAINTENANCE','INACTIVE') order by v.name`, [start, end, tz]);
    } catch (e: any) { err = String(e.message).replace(/^.*VALIDATION: /, ''); }
    return { customers, vehicles, err };
  }).catch(() => ({ customers: [] as any[], vehicles: [] as any[], err: 'Could not check availability' }));
  const dur = (() => { try { return durationText(start, end); } catch { return ''; } })();
  const free = data.vehicles.filter((v: any) => v.free), busy = data.vehicles.filter((v: any) => !v.free);
  return (
    <>
      <Flash sp={sp} />
      <PageHeader title="New walk-in booking" sub="Pick the dates first. Availability and price update automatically." />
      <Card className="mb-4"><form className="grid items-end gap-3 md:grid-cols-4">
        <Field label="Pickup"><input type="datetime-local" name="start" defaultValue={start} className="inp" required /></Field>
        <Field label="Expected return"><input type="datetime-local" name="end" defaultValue={end} className="inp" required /></Field>
        <input type="hidden" name="customer" value={sp.customer || ''} /><input type="hidden" name="vehicle" value={sp.vehicle || ''} />
        <div className="text-sm text-slate-500">{dur && `Duration ${dur}`}</div><button className="btn btn-ghost">Check availability</button></form></Card>
      {data.err ? <div role="alert" className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-700">{data.err}</div> : (
        <form action={create} className="grid gap-4 lg:grid-cols-3">
          <input type="hidden" name="start" value={start} /><input type="hidden" name="end" value={end} />
          <div className="space-y-3 lg:col-span-2">
            <h3 className="font-semibold">Available vehicles ({free.length})</h3>
            {free.length === 0 ? <Empty title="No vehicle is free for these dates" hint="Try different dates. Overlapping bookings are blocked by the system." /> :
              <div className="grid gap-2 sm:grid-cols-2">{free.map((v: any) => (
                <label key={v.id} className="cursor-pointer"><input type="radio" name="vehicle" value={v.id} defaultChecked={sp.vehicle === v.id} required className="peer sr-only" />
                  <div className="rounded-2xl bg-white p-3 ring-1 ring-slate-200 peer-checked:ring-2 peer-checked:ring-brand peer-focus-visible:ring-2"><div className="flex justify-between"><b>{v.name}</b><span className="font-bold text-brand">{rupees(v.price)}</span></div>
                    <div className="text-xs text-slate-500">{v.registration_no} · {v.category} · deposit {rupees(v.deposit)}</div></div></label>))}</div>}
            {busy.length > 0 && <details className="text-sm text-slate-500"><summary className="cursor-pointer">Unavailable for these dates ({busy.length})</summary><ul className="mt-1 list-disc pl-5">{busy.map((v: any) => <li key={v.id}>{v.name} ({v.registration_no}): already booked</li>)}</ul></details>}
          </div>
          <Card className="h-fit space-y-3">
            <Field label="Customer *"><select name="customer" defaultValue={sp.customer || ''} required className="inp"><option value="" disabled>Select customer…</option>{data.customers.map((c: any) => <option key={c.id} value={c.id} disabled={c.restricted}>{c.full_name} · {c.phone}{c.restricted ? ' (restricted)' : ''}</option>)}</select></Field>
            <Link href={`/customers/new?next=${encodeURIComponent(`/bookings/new?start=${start}&end=${end}`)}`} className="text-sm text-brand underline">+ New customer</Link>
            <Field label="Security deposit override (₹)" hint="Leave empty to use the vehicle's deposit"><input name="deposit" type="number" min="0" className="inp" /></Field>
            <Field label="Notes"><textarea name="notes" rows={2} className="inp" /></Field>
            <Submit>Confirm booking</Submit>
            <p className="text-xs text-slate-500">Availability is checked again by the database when you confirm.</p>
          </Card>
        </form>)}
    </>
  );
}
