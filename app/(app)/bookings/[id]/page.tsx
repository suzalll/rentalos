import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireCtx, requireOwner, run } from '@/lib/auth';
import { guard, optStr, str } from '@/lib/actions';
import { waLink, duesMessage } from '@/lib/money';
import { dt, dtFull, durationText, rupees, toPaise } from '@/lib/format';
import { Badge, Card, Field, PageHeader, Stat, Table, Td } from '@/components/ui';
import { Submit } from '@/components/client';
import { Flash } from '@/components/flash';

const back = (id: string) => `/bookings/${id}`;
async function confirmB(id: string) { 'use server'; const c = await requireCtx(); await guard(back(id), async () => { await run(c, (q) => q(`select confirm_booking($1)`, [id])); return 'Booking confirmed'; }); }
async function cancelB(id: string, fd: FormData) { 'use server'; const c = await requireCtx(); await guard(back(id), async () => { await run(c, (q) => q(`select cancel_booking($1,$2)`, [id, str(fd, 'reason')])); return 'Booking cancelled'; }); }
async function pay(id: string, fd: FormData) { 'use server'; const c = await requireCtx(); await guard(back(id), async () => {
  await run(c, (q) => q(`select record_payment($1,$2::ledger_type,$3,$4::pay_method,$5)`, [id, str(fd, 'type'), toPaise(fd.get('amount')), str(fd, 'method'), optStr(fd, 'desc')])); return 'Payment recorded'; }); }
async function refund(id: string, fd: FormData) { 'use server'; const c = await requireOwner(); await guard(back(id), async () => { await run(c, (q) => q(`select refund_deposit($1,$2,$3::pay_method,$4)`, [id, toPaise(fd.get('amount')), str(fd, 'method'), optStr(fd, 'desc')])); return 'Deposit refund recorded'; }); }
async function charge(id: string, fd: FormData) { 'use server'; const c = await requireOwner(); await guard(back(id), async () => { await run(c, (q) => q(`select add_charge($1,$2,$3)`, [id, toPaise(fd.get('amount')), str(fd, 'desc')])); return 'Charge added'; }); }
async function adjust(id: string, entry: string, fd: FormData) { 'use server'; const c = await requireOwner(); await guard(back(id), async () => { await run(c, (q) => q(`select adjust_ledger($1,$2,$3)`, [entry, toPaise(fd.get('amount')), str(fd, 'reason')])); return 'Adjustment recorded (original entry kept)'; }); }
async function reqExt(id: string, fd: FormData) { 'use server'; const c = await requireCtx(); await guard(back(id), async () => { await run(c, (q) => q(`select request_extension($1, ($2::timestamp at time zone $3), $4)`, [id, str(fd, 'new_return'), c.business.timezone, optStr(fd, 'note')])); return 'Extension requested'; }); }
async function decide(id: string, er: string, ok: boolean) { 'use server'; const c = await requireOwner(); await guard(back(id), async () => { await run(c, (q) => q(`select decide_extension($1,$2)`, [er, ok])); return ok ? 'Extension approved and price updated' : 'Extension rejected'; }); }

export default async function BookingDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<any> }) {
  const { id } = await params; const sp = await searchParams; const ctx = await requireCtx(); const tz = ctx.business.timezone; const owner = ctx.role === 'OWNER';
  const d = await run(ctx, async (q) => {
    const [b] = await q<any>(`select b.*, c.full_name, c.phone, v.name vname, v.registration_no, v.category, f.extra_charges, f.paid, f.outstanding, f.deposit_held from bookings b join customers c on c.id=b.customer_id join vehicles v on v.id=b.vehicle_id join booking_financials f on f.booking_id=b.id where b.id=$1`, [id]);
    if (!b) return null;
    const ledger = await q<any>(`select l.*, o.type orig_type from ledger_entries l left join ledger_entries o on o.id=l.reverses_id where l.booking_id=$1 order by l.txn_no`, [id]);
    const ext = await q<any>(`select * from extension_requests where booking_id=$1 order by created_at desc`, [id]);
    const insp = await q<any>(`select i.*, (select json_agg(p.storage_path) from inspection_photos p where p.inspection_id=i.id) photos from inspections i where i.booking_id=$1 order by i.created_at`, [id]);
    const hist = await q<any>(`select * from booking_status_history where booking_id=$1 order by id`, [id]);
    return { b, ledger, ext, insp, hist };
  });
  if (!d) notFound();
  const { b, ledger, ext, insp, hist } = d;
  const active = ['ACTIVE', 'OVERDUE'].includes(b.status);
  const canPay = b.status !== 'CANCELLED' && b.status !== 'DRAFT';
  const total = Number(b.base_amount) + Number(b.extra_charges);
  return (
    <>
      <Flash sp={sp} />
      <PageHeader title={b.reference} sub={`${b.vname} (${b.registration_no}) · ${durationText(b.start_at, b.expected_return_at)}`}
        actions={<><Badge s={b.status} />
          {b.status === 'DRAFT' && <form action={confirmB.bind(null, id)}><Submit small>Confirm booking</Submit></form>}
          {b.status === 'CONFIRMED' && <Link href={`${back(id)}/pickup`} className="btn btn-sm">Start pickup</Link>}
          {active && <Link href={`${back(id)}/return`} className="btn btn-sm">Process return</Link>}
          {b.status !== 'CANCELLED' && Number(b.outstanding) > 0 && <a className="btn btn-ghost btn-sm" target="_blank" rel="noopener noreferrer" href={waLink(b.phone, duesMessage({ name: b.full_name, shop: ctx.business.display_name, amount: b.outstanding, vehicle: b.vname, ref: b.reference }))}>WhatsApp dues reminder</a>}
          <Link href={`${back(id)}/receipt`} className="btn btn-ghost btn-sm">Receipt / invoice</Link></>} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Rental total" value={rupees(total)} sub={`base ${rupees(b.base_amount)}${Number(b.extra_charges) ? ` + extras ${rupees(b.extra_charges)}` : ''}`} />
        <Stat label="Paid" value={rupees(b.paid)} />
        <Stat label="Outstanding" value={b.status === 'CANCELLED' ? '-' : rupees(b.outstanding)} tone={Number(b.outstanding) > 0 && b.status !== 'CANCELLED' ? 'amber' : 'green'} />
        <Stat label="Deposit held" value={rupees(b.deposit_held)} sub={`required ${rupees(b.deposit_amount)} · not revenue`} />
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2 text-sm">
          <h3 className="mb-2 font-semibold">Booking details</h3>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
            <dt className="text-slate-500">Customer</dt><dd><Link href={`/customers/${b.customer_id}`} className="font-medium text-brand">{b.full_name}</Link> · {b.phone}</dd>
            <dt className="text-slate-500">Vehicle</dt><dd><Link href={`/vehicles/${b.vehicle_id}`} className="font-medium text-brand">{b.vname}</Link></dd>
            <dt className="text-slate-500">Pickup</dt><dd>{dtFull(b.start_at, tz)}</dd>
            <dt className="text-slate-500">Expected return</dt><dd>{dtFull(b.expected_return_at, tz)}</dd>
            <dt className="text-slate-500">Actual return</dt><dd>{dtFull(b.actual_return_at, tz)}</dd>
            <dt className="text-slate-500">Rates (locked at booking)</dt><dd>{rupees(b.rate_hour)}/h · {rupees(b.rate_day)}/day · {rupees(b.rate_week)}/wk</dd>
            {b.notes && <><dt className="text-slate-500">Notes</dt><dd>{b.notes}</dd></>}
            {b.cancel_reason && <><dt className="text-slate-500">Cancelled because</dt><dd>{b.cancel_reason}</dd></>}
          </dl>
        </Card>
        <Card className="space-y-4">
          {canPay && <form action={pay.bind(null, id)} className="space-y-2"><h3 className="font-semibold">Record payment</h3>
            <select name="type" className="inp" aria-label="Type"><option value="ADVANCE">Advance</option><option value="RENTAL_PAYMENT">Rental payment / balance</option><option value="DEPOSIT_IN">Security deposit</option></select>
            <div className="flex gap-2"><input name="amount" type="number" min="1" step="any" required placeholder="Amount ₹" className="inp" aria-label="Amount" /><select name="method" className="inp max-w-[110px]" aria-label="Method"><option>CASH</option><option>UPI</option><option>CARD</option></select></div>
            <Submit>Record</Submit></form>}
          {['DRAFT', 'CONFIRMED'].includes(b.status) && <form action={cancelB.bind(null, id)} className="space-y-2 border-t pt-3"><h3 className="font-semibold">Cancel booking</h3><input name="reason" required placeholder="Reason" className="inp" /><Submit danger confirm="Cancel this booking? Any payments stay in the ledger and must be refunded separately.">Cancel booking</Submit></form>}
        </Card>
      </div>
      {owner && (<div className="mt-4 grid gap-4 md:grid-cols-2">
        <Card><form action={charge.bind(null, id)} className="space-y-2"><h3 className="font-semibold">Add charge (damage, extra)</h3><div className="flex gap-2"><input name="amount" type="number" min="1" step="any" required placeholder="₹" className="inp max-w-[120px]" /><input name="desc" required placeholder="Description" className="inp" /></div><Submit ghost>Add charge</Submit></form></Card>
        {['COMPLETED', 'CANCELLED'].includes(b.status) && Number(b.deposit_held) > 0 && <Card><form action={refund.bind(null, id)} className="space-y-2"><h3 className="font-semibold">Refund deposit (held {rupees(b.deposit_held)})</h3>
          <div className="flex gap-2"><input name="amount" type="number" min="1" step="any" required defaultValue={Number(b.deposit_held) / 100} className="inp max-w-[140px]" /><select name="method" className="inp max-w-[110px]"><option>CASH</option><option>UPI</option><option>CARD</option></select></div><Submit ghost confirm="Record this deposit refund?">Refund</Submit></form></Card>}
      </div>)}
      {['CONFIRMED', 'ACTIVE', 'OVERDUE'].includes(b.status) && (
        <Card className="mt-4"><h3 className="mb-2 font-semibold">Extension</h3>
          {ext.map((e: any) => <div key={e.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 py-2 text-sm"><span>Until {dtFull(e.requested_return_at, tz)} · <Badge s={e.status} tone={e.status === 'APPROVED' ? 'green' : e.status === 'REJECTED' ? 'red' : 'amber'} />{e.extra_amount != null && ` +${rupees(e.extra_amount)}`}</span>
            {owner && e.status === 'PENDING' && <span className="flex gap-2"><form action={decide.bind(null, id, e.id, true)}><Submit small>Approve</Submit></form><form action={decide.bind(null, id, e.id, false)}><Submit small ghost>Reject</Submit></form></span>}</div>)}
          <form action={reqExt.bind(null, id)} className="mt-3 flex flex-wrap gap-2"><input type="datetime-local" name="new_return" required className="inp max-w-[240px]" aria-label="New return" /><input name="note" placeholder="Note" className="inp max-w-[220px]" /><Submit ghost>Request extension</Submit></form>
          <p className="mt-2 text-xs text-slate-500">Availability is rechecked when the owner approves.</p></Card>)}
      <h3 className="mb-2 mt-6 font-semibold">Payment ledger</h3>
      {ledger.length === 0 ? <p className="text-sm text-slate-500">No transactions yet.</p> : <Table head={['Txn', 'Date', 'Type', 'Amount', 'Method', 'Note', ...(owner ? [''] : [])]}>{ledger.map((l: any) => (
        <tr key={l.id}><Td>#{l.txn_no}</Td><Td>{dt(l.txn_at, tz)}</Td><Td>{l.type === 'ADJUSTMENT' ? `ADJUSTMENT of ${String(l.orig_type).replace('_', ' ')}` : l.type.replace('_', ' ')}</Td><Td className={l.direction < 0 ? 'text-red-600' : ''}>{l.direction < 0 ? '-' : ''}{rupees(l.amount)}</Td><Td>{l.method ?? '-'}</Td><Td className="max-w-[240px]">{l.description}</Td>
          {owner && <Td>{l.type !== 'ADJUSTMENT' && l.type !== 'EXPENSE' && <details><summary className="cursor-pointer text-xs text-brand">Correct</summary><form action={adjust.bind(null, id, l.id)} className="mt-1 flex flex-col gap-1"><input name="amount" type="number" min="1" step="any" required placeholder="Amount to reverse ₹" className="inp" /><input name="reason" required placeholder="Reason" className="inp" /><Submit small danger confirm="Record a reversing adjustment?">Adjust</Submit></form></details>}</Td>}</tr>))}</Table>}
      <h3 className="mb-2 mt-6 font-semibold">Inspections</h3>
      {insp.length === 0 ? <p className="text-sm text-slate-500">No inspections recorded yet.</p> : <div className="grid gap-3 md:grid-cols-2">{insp.map((i: any) => (
        <Card key={i.id} className="text-sm"><div className="mb-1 flex justify-between"><b>{i.type}</b><span className="text-slate-500">{dtFull(i.created_at, tz)}</span></div>
          <div>Odometer {i.odometer_km.toLocaleString('en-IN')} km · Fuel {i.fuel_level}%</div>
          <div className="mt-1 text-slate-600">Issues: {Object.entries(i.checklist).filter(([, v]) => v !== 'OK').map(([k]) => k).join(', ') || 'none flagged'}</div>
          {i.damage_notes && <div className="mt-1">Damage notes: {i.damage_notes}</div>}
          <div className="mt-1 text-slate-600">Acknowledged by {i.customer_ack_name}</div>
          {i.photos && <div className="mt-2 flex flex-wrap gap-2">{i.photos.map((p: string) => <a key={p} href={`/files/${p}`} target="_blank"><img src={`/files/${p}`} alt="inspection photo" className="size-20 rounded-lg object-cover ring-1 ring-slate-200" /></a>)}</div>}</Card>))}</div>}
      <h3 className="mb-2 mt-6 font-semibold">Status history</h3>
      <Card className="text-sm">{hist.map((h: any) => <div key={h.id} className="flex justify-between border-b border-slate-100 py-1.5 last:border-0"><span>{h.from_status ?? '–'} → <b>{h.to_status}</b>{h.reason && <span className="text-slate-500"> · {h.reason}</span>}</span><span className="text-slate-500">{dtFull(h.changed_at, tz)}</span></div>)}</Card>
    </>
  );
}
