import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireCtx, requireOwner, run } from '@/lib/auth';
import { guard, optStr, str } from '@/lib/actions';
import { dOnly, dt, rupees, toPaise } from '@/lib/format';
import { Badge, Card, Empty, Field, PageHeader, Stat, Table, Td } from '@/components/ui';
import { Submit } from '@/components/client';
import { VehiclePhotos } from '@/components/uploads';
import { Flash } from '@/components/flash';

async function update(id: string, fd: FormData) {
  'use server';
  const ctx = await requireOwner();
  await guard(`/vehicles/${id}`, async () => {
    await run(ctx, async (q) => {
      await q(`update vehicles set name=$2, model=$3, brand=$4, category=$5, registration_no=$6, description=$7, rate_hour=$8, rate_day=$9, rate_week=$10, deposit=$11 where id=$1`,
        [id, str(fd, 'name'), optStr(fd, 'model'), optStr(fd, 'brand'), str(fd, 'category'), str(fd, 'registration_no').toUpperCase(), optStr(fd, 'description'),
          toPaise(fd.get('rate_hour')), toPaise(fd.get('rate_day')), toPaise(fd.get('rate_week')), toPaise(fd.get('deposit'))]);
    });
    return 'Vehicle updated (new rates apply to future bookings only)';
  });
}
async function setStatus(id: string, fd: FormData) {
  'use server';
  const ctx = await requireOwner();
  await guard(`/vehicles/${id}`, async () => { await run(ctx, (q) => q(`update vehicles set status=$2 where id=$1`, [id, str(fd, 'status')])); return 'Status updated'; });
}
async function addDoc(id: string, fd: FormData) {
  'use server';
  const ctx = await requireOwner();
  await guard(`/vehicles/${id}`, async () => {
    if (!str(fd, 'doc_type')) throw new Error('VALIDATION: document type required');
    await run(ctx, (q) => q(`insert into vehicle_documents(business_id,vehicle_id,doc_type,doc_number,expires_on) values ($1,$2,$3,$4,$5)`, [ctx.business.id, id, str(fd, 'doc_type'), optStr(fd, 'doc_number'), optStr(fd, 'expires_on')]));
    return 'Document added';
  });
}
async function addMaint(id: string, fd: FormData) {
  'use server';
  const ctx = await requireOwner();
  await guard(`/vehicles/${id}`, async () => {
    if (!str(fd, 'title')) throw new Error('VALIDATION: title required');
    await run(ctx, (q) => q(`insert into maintenance_reminders(business_id,vehicle_id,title,due_on,due_odometer_km) values ($1,$2,$3,$4,$5)`, [ctx.business.id, id, str(fd, 'title'), optStr(fd, 'due_on'), optStr(fd, 'due_odometer_km')]));
    return 'Reminder added';
  });
}
async function doneMaint(id: string, mid: string) {
  'use server';
  const ctx = await requireOwner();
  await guard(`/vehicles/${id}`, async () => { await run(ctx, (q) => q(`update maintenance_reminders set done_at=now() where id=$1 and vehicle_id=$2`, [mid, id])); return 'Marked done'; });
}

export default async function VehicleDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<any> }) {
  const { id } = await params; const sp = await searchParams; const ctx = await requireCtx(); const tz = ctx.business.timezone;
  const d = await run(ctx, async (q) => {
    const [v] = await q<any>(`select * from vehicles_live where id=$1`, [id]);
    if (!v) return null;
    const hist = await q<any>(`select b.id, b.reference, b.status, b.start_at, b.expected_return_at, b.actual_return_at, c.full_name, f.base_amount, f.extra_charges
       from bookings b join customers c on c.id=b.customer_id join booking_financials f on f.booking_id=b.id where b.vehicle_id=$1 order by b.start_at desc limit 50`, [id]);
    const docs = await q<any>(`select * from vehicle_documents where vehicle_id=$1 order by expires_on nulls last`, [id]);
    const mnt = await q<any>(`select * from maintenance_reminders where vehicle_id=$1 order by done_at nulls first, due_on nulls last`, [id]);
    const [pnl] = ctx.role !== 'OWNER' ? [null] : await q<any>(`select * from vehicle_pnl('2000-01-01', current_date + 3650) where vehicle_id=$1`, [id]);
    return { v, hist, docs, mnt, pnl };
  });
  if (!d) notFound();
  const { v, hist, docs, mnt, pnl } = d; const owner = ctx.role === 'OWNER';
  const f = (n: string, val: any, type = 'text') => <input name={n} defaultValue={val ?? ''} type={type} className="inp" disabled={!owner} />;
  return (
    <>
      <Flash sp={sp} />
      <PageHeader title={v.name} sub={`${v.registration_no} · ${v.category}`} actions={<><Badge s={v.live_status} /><Link href={`/bookings/new?vehicle=${v.id}`} className="btn btn-sm">Book this vehicle</Link></>} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {owner && <Stat label="Lifetime revenue" value={rupees(pnl?.revenue)} sub="completed rentals, excl. deposits" />}
        {owner && <Stat label="Recorded expenses" value={rupees(pnl?.expenses)} />}
        {owner && <Stat label="Profit" value={rupees(pnl?.profit)} tone={Number(pnl?.profit) < 0 ? 'red' : 'green'} sub="revenue minus recorded expenses" />}
        <Stat label="Completed rentals" value={owner ? (pnl?.bookings_count ?? 0) : hist.filter((h: any) => h.status === 'COMPLETED').length} sub={`${v.odometer_km.toLocaleString('en-IN')} km`} />
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <h3 className="mb-3 font-semibold">Details and rates {!owner && <span className="text-xs font-normal text-slate-500">(owner can edit)</span>}</h3>
          <form action={update.bind(null, id)} className="grid gap-3 md:grid-cols-2">
            <Field label="Name">{f('name', v.name)}</Field><Field label="Registration">{f('registration_no', v.registration_no)}</Field>
            <Field label="Brand">{f('brand', v.brand)}</Field><Field label="Model">{f('model', v.model)}</Field>
            <Field label="Category"><select name="category" defaultValue={v.category} className="inp" disabled={!owner}>{['CAR', 'BIKE', 'SCOOTER', 'COMMERCIAL'].map((c) => <option key={c}>{c}</option>)}</select></Field>
            <Field label="Security deposit (₹)">{f('deposit', Number(v.deposit) / 100, 'number')}</Field>
            <Field label="Per hour (₹)">{f('rate_hour', Number(v.rate_hour) / 100, 'number')}</Field><Field label="Per day (₹)">{f('rate_day', Number(v.rate_day) / 100, 'number')}</Field>
            <Field label="Per week (₹)">{f('rate_week', Number(v.rate_week) / 100, 'number')}</Field>
            <div className="md:col-span-2"><Field label="Description"><textarea name="description" defaultValue={v.description ?? ''} rows={2} className="inp" disabled={!owner} /></Field></div>
            {owner && <div className="md:col-span-2"><Submit>Save changes</Submit></div>}
          </form>
        </Card>
        <Card>
          <h3 className="mb-3 font-semibold">Availability status</h3>
          <p className="mb-3 text-sm text-slate-600">Current: <Badge s={v.live_status} />{v.status === 'RENTED' && <span className="block pt-2 text-xs text-slate-500">Rented vehicles return to available only through the return inspection.</span>}</p>
          {owner && v.status !== 'RENTED' && (
            <form action={setStatus.bind(null, id)} className="flex gap-2"><select name="status" defaultValue={v.status} className="inp">{['AVAILABLE', 'MAINTENANCE', 'INACTIVE'].map((c) => <option key={c}>{c}</option>)}</select><Submit ghost>Set</Submit></form>)}
        </Card>
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <h3 className="mb-2 font-semibold">Documents and expiry</h3>
          {docs.length === 0 ? <p className="text-sm text-slate-500">No documents recorded.</p> : docs.map((x: any) => {
            const days = x.expires_on ? Math.ceil((+new Date(x.expires_on) - Date.now()) / 864e5) : null;
            return <div key={x.id} className="flex items-center justify-between border-b border-slate-100 py-2 text-sm"><span>{x.doc_type}{x.doc_number && <span className="text-slate-500"> · {x.doc_number}</span>}</span>
              <span>{x.expires_on ? dOnly(x.expires_on, tz) : 'no expiry'} {days !== null && <Badge s={days < 0 ? 'EXPIRED' : days <= 30 ? `${days}d left` : 'OK'} tone={days < 0 ? 'red' : days <= 30 ? 'amber' : 'green'} />}</span></div>; })}
          {owner && <form action={addDoc.bind(null, id)} className="mt-3 grid grid-cols-2 gap-2"><input name="doc_type" placeholder="Type (Insurance, PUC…)" className="inp" required /><input name="doc_number" placeholder="Number" className="inp" /><input name="expires_on" type="date" className="inp" aria-label="Expiry date" /><Submit ghost>Add document</Submit></form>}
        </Card>
        <Card>
          <h3 className="mb-2 font-semibold">Maintenance reminders</h3>
          {mnt.length === 0 ? <p className="text-sm text-slate-500">No reminders.</p> : mnt.map((m: any) => (
            <div key={m.id} className="flex items-center justify-between border-b border-slate-100 py-2 text-sm"><span className={m.done_at ? 'text-slate-400 line-through' : ''}>{m.title}{m.due_on && <span className="text-slate-500"> · {dOnly(m.due_on, tz)}</span>}</span>
              {owner && !m.done_at && <form action={doneMaint.bind(null, id, m.id)}><Submit ghost small>Done</Submit></form>}</div>))}
          {owner && <form action={addMaint.bind(null, id)} className="mt-3 grid grid-cols-2 gap-2"><input name="title" placeholder="e.g. Service due" className="inp" required /><input name="due_on" type="date" className="inp" aria-label="Due date" /><Submit ghost>Add reminder</Submit></form>}
        </Card>
      </div>
      <h3 className="mb-2 mt-6 font-semibold">Rental history</h3>
      {hist.length === 0 ? <Empty title="No rentals yet" /> : (
        <Table head={['Reference', 'Customer', 'Period', 'Status', 'Amount']}>{hist.map((b: any) => (
          <tr key={b.id}><Td><Link className="font-medium text-brand" href={`/bookings/${b.id}`}>{b.reference}</Link></Td><Td>{b.full_name}</Td><Td>{dt(b.start_at, tz)} → {dt(b.actual_return_at || b.expected_return_at, tz)}</Td><Td><Badge s={b.status} /></Td><Td>{rupees(Number(b.base_amount) + Number(b.extra_charges))}</Td></tr>))}</Table>)}
    <VehiclePhotos id={id} />
    </>
  );
}
