import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireCtx, requireOwner, run } from '@/lib/auth';
import { guard, optStr, str } from '@/lib/actions';
import { dOnly, dt, rupees } from '@/lib/format';
import { Badge, Card, Empty, Field, PageHeader, Stat, Table, Td } from '@/components/ui';
import { Submit } from '@/components/client';
import { CustomerIdDocs } from '@/components/uploads';
import { Flash } from '@/components/flash';

async function update(id: string, fd: FormData) {
  'use server';
  const ctx = await requireCtx();
  await guard(`/customers/${id}`, async () => {
    const email = optStr(fd, 'email'); if (email && !/^\S+@\S+\.\S+$/.test(email)) throw new Error('VALIDATION: invalid email');
    await run(ctx, (q) => q(`update customers set full_name=$2, phone=$3, email=$4, address=$5, notes=$6, preferences=$7, id_verified=$8, licence_verified=$9 where id=$1`,
      [id, str(fd, 'full_name'), str(fd, 'phone'), email, optStr(fd, 'address'), optStr(fd, 'notes'), optStr(fd, 'preferences'), fd.get('id_verified') === 'on', fd.get('licence_verified') === 'on']));
    return 'Customer updated';
  });
}
async function restrict(id: string, on: boolean, fd: FormData) {
  'use server';
  const ctx = await requireOwner();
  await guard(`/customers/${id}`, async () => {
    await run(ctx, (q) => q(`update customers set restricted=$2, restricted_reason=$3 where id=$1`, [id, on, on ? str(fd, 'reason') : null]));
    return on ? 'Customer restricted (audit logged)' : 'Restriction removed (audit logged)';
  });
}
async function feedback(id: string, fd: FormData) {
  'use server';
  const ctx = await requireCtx();
  await guard(`/customers/${id}`, async () => {
    await run(ctx, (q) => q(`insert into customer_feedback(business_id,customer_id,rating,comment) values ($1,$2,$3,$4)`, [ctx.business.id, id, Number(str(fd, 'rating')), optStr(fd, 'comment')]));
    return 'Feedback saved';
  });
}

export default async function CustomerDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<any> }) {
  const { id } = await params; const sp = await searchParams; const ctx = await requireCtx(); const tz = ctx.business.timezone; const owner = ctx.role === 'OWNER';
  const d = await run(ctx, async (q) => {
    const [c] = await q<any>(`select * from customers where id=$1`, [id]); if (!c) return null;
    const hist = await q<any>(`select b.id,b.reference,b.status,b.start_at,b.expected_return_at,v.name vehicle,f.base_amount,f.extra_charges,f.paid,f.outstanding from bookings b join vehicles v on v.id=b.vehicle_id join booking_financials f on f.booking_id=b.id where b.customer_id=$1 order by b.start_at desc`, [id]);
    const pays = await q<any>(`select l.txn_no,l.txn_at,l.type,l.amount,l.direction,l.method,b.reference from ledger_entries l join bookings b on b.id=l.booking_id where b.customer_id=$1 order by l.txn_at desc limit 50`, [id]);
    const fb = await q<any>(`select * from customer_feedback where customer_id=$1 order by created_at desc`, [id]);
    return { c, hist, pays, fb };
  });
  if (!d) notFound();
  const { c, hist, pays, fb } = d;
  const done = hist.filter((h: any) => h.status === 'COMPLETED').length;
  return (
    <>
      <Flash sp={sp} />
      <PageHeader title={c.full_name} sub={`${c.phone}${c.email ? ' · ' + c.email : ''} · customer since ${dOnly(c.created_at, tz)}`}
        actions={<>{c.restricted && <Badge s="RESTRICTED" tone="red" />}{done >= 2 && <Badge s="REPEAT CUSTOMER" tone="green" />}{!c.restricted && <Link href={`/bookings/new?customer=${c.id}`} className="btn btn-sm">New booking</Link>}</>} />
      {c.restricted && <div role="alert" className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-700 ring-1 ring-red-200">Restricted: {c.restricted_reason}. New bookings are blocked.</div>}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Completed rentals" value={done} /><Stat label="Total billed" value={rupees(hist.reduce((s: number, h: any) => s + Number(h.base_amount) + Number(h.extra_charges), 0))} />
        <Stat label="Outstanding" value={rupees(hist.filter((h: any) => ['ACTIVE', 'OVERDUE', 'COMPLETED'].includes(h.status)).reduce((s: number, h: any) => s + Math.max(0, Number(h.outstanding)), 0))} />
        <Stat label="Avg feedback" value={fb.length ? (fb.reduce((s: number, f: any) => s + (f.rating || 0), 0) / fb.length).toFixed(1) : '-'} sub={`${fb.length} reviews`} />
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2"><h3 className="mb-3 font-semibold">Details</h3>
          <form action={update.bind(null, id)} className="grid gap-3 md:grid-cols-2">
            <Field label="Name"><input name="full_name" defaultValue={c.full_name} className="inp" required /></Field><Field label="Phone"><input name="phone" defaultValue={c.phone} className="inp" required /></Field>
            <Field label="Email"><input name="email" defaultValue={c.email ?? ''} className="inp" /></Field><Field label="Address"><input name="address" defaultValue={c.address ?? ''} className="inp" /></Field>
            <Field label="Notes"><textarea name="notes" defaultValue={c.notes ?? ''} rows={2} className="inp" /></Field><Field label="Preferences"><textarea name="preferences" defaultValue={c.preferences ?? ''} rows={2} className="inp" /></Field>
            <label className="flex min-h-[44px] items-center gap-2 text-sm"><input type="checkbox" name="id_verified" defaultChecked={c.id_verified} className="size-5" /> Identity verified</label>
            <label className="flex min-h-[44px] items-center gap-2 text-sm"><input type="checkbox" name="licence_verified" defaultChecked={c.licence_verified} className="size-5" /> Driving licence verified</label>
            <div className="md:col-span-2"><Submit>Save</Submit></div></form></Card>
        <Card><h3 className="mb-3 font-semibold">Restriction</h3>
          {!owner ? <p className="text-sm text-slate-500">Only the owner can restrict or unrestrict customers.</p> : c.restricted ?
            <form action={restrict.bind(null, id, false)}><p className="mb-3 text-sm">Reason: {c.restricted_reason}</p><Submit ghost confirm="Remove restriction for this customer?">Remove restriction</Submit></form> :
            <form action={restrict.bind(null, id, true)} className="space-y-2"><input name="reason" required placeholder="Reason (required)" className="inp" /><Submit danger confirm="Restrict this customer from new bookings?">Restrict customer</Submit></form>}
          <p className="mt-3 text-xs text-slate-500">Changes are recorded in the audit log.</p></Card>
      </div>
      <h3 className="mb-2 mt-6 font-semibold">Rental history</h3>
      {hist.length === 0 ? <Empty title="No rentals yet" /> : <Table head={['Reference', 'Vehicle', 'Period', 'Status', 'Billed', 'Balance']}>{hist.map((b: any) => (
        <tr key={b.id}><Td><Link className="font-medium text-brand" href={`/bookings/${b.id}`}>{b.reference}</Link></Td><Td>{b.vehicle}</Td><Td>{dt(b.start_at, tz)} → {dt(b.expected_return_at, tz)}</Td><Td><Badge s={b.status} /></Td><Td>{rupees(Number(b.base_amount) + Number(b.extra_charges))}</Td><Td>{rupees(b.outstanding)}</Td></tr>))}</Table>}
      <h3 className="mb-2 mt-6 font-semibold">Payment history</h3>
      {pays.length === 0 ? <p className="text-sm text-slate-500">No payments recorded.</p> : <Table head={['Txn', 'Date', 'Booking', 'Type', 'Amount', 'Method']}>{pays.map((p: any) => (
        <tr key={p.txn_no}><Td>#{p.txn_no}</Td><Td>{dt(p.txn_at, tz)}</Td><Td>{p.reference}</Td><Td>{p.type.replace('_', ' ')}</Td><Td className={p.direction < 0 ? 'text-red-600' : ''}>{p.direction < 0 ? '-' : ''}{rupees(p.amount)}</Td><Td>{p.method ?? '-'}</Td></tr>))}</Table>}
      <h3 className="mb-2 mt-6 font-semibold">Feedback</h3>
      <Card>{fb.map((f: any) => <div key={f.id} className="border-b border-slate-100 py-2 text-sm last:border-0">{'★'.repeat(f.rating || 0)}{'☆'.repeat(5 - (f.rating || 0))} <span className="text-slate-600">{f.comment}</span> <span className="text-xs text-slate-400">{dOnly(f.created_at, tz)}</span></div>)}
        <form action={feedback.bind(null, id)} className="mt-3 flex flex-wrap gap-2"><select name="rating" className="inp max-w-[110px]" aria-label="Rating">{[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{n} ★</option>)}</select><input name="comment" placeholder="Comment" className="inp flex-1" /><Submit ghost>Add feedback</Submit></form></Card>
    <CustomerIdDocs id={id} owner={owner} />
    </>
  );
}
