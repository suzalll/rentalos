import { redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { Flash } from '@/components/flash';
import { withUser, admin } from '@/lib/db';
import { requirePortal } from '@/lib/portal';
import { guard } from '@/lib/actions';
import { saveUpload } from '@/lib/storage';
import { Submit } from '@/components/client';

async function upload(fd: FormData) {
  'use server';
  const me = await requirePortal();
  await guard('/my', async () => {
    const f = fd.get('file'); if (!(f instanceof File) || f.size === 0) throw new Error('VALIDATION: choose a file');
    if (f.size > 5 * 1024 * 1024) throw new Error('VALIDATION: file is larger than 5 MB');
    const biz = (await admin((q) => q<any>(`select business_id from portal_accounts where user_id=$1`, [me.uid])))[0]?.business_id;
    if (!me.linked || !biz) throw new Error('VALIDATION: your account is not linked to a rental record yet');
    const rel = await saveUpload(f, biz, 'portal-docs');
    await withUser(me.uid, (q) => q(`select portal_add_document($1,$2)`, [String(fd.get('doc_type') || ''), rel]));
    return 'Document uploaded. The owner will review it.';
  });
}
async function cancel(fd: FormData) {
  'use server';
  const me = await requirePortal();
  await guard('/my', async () => {
    await withUser(me.uid, (q) => q(`select portal_request_cancel($1,$2)`, [String(fd.get('ref') || ''), String(fd.get('reason') || '')]));
    return 'Cancellation requested. The team will confirm. Nothing is refunded until they approve.';
  });
}
export const metadata: Metadata = { title: 'My bookings', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';
const rs = (p: any) => '₹' + (Number(p) / 100).toLocaleString('en-IN');
const dt = (d: any) => d ? new Date(d).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Calcutta' }) : '-';

export default async function My({ searchParams }: { searchParams: Promise<any> }) {
  const sp = await searchParams;
  const me = await requirePortal();
  const { bookings, pays, docs, creq } = await withUser(me.uid, async (q) => ({
    bookings: await q<any>(`select * from portal_my_bookings()`), pays: await q<any>(`select * from portal_my_payments()`), docs: await q<any>(`select * from portal_my_documents()`), creq: await q<any>(`select * from portal_my_cancel_requests()`) }));
  const shop = (await admin((q) => q<any>(`select business_id from portal_accounts where user_id=$1`, [me.uid])))[0]?.business_id;
  const due = bookings.reduce((s: number, b: any) => s + Number(b.outstanding || 0), 0);
  return (
    <main className="mx-auto max-w-2xl space-y-4 p-4">
      <Flash sp={sp} />
      <header className="flex items-center justify-between gap-2"><div><h1 className="text-xl font-extrabold">Hi, {me.full_name}</h1><p className="text-xs text-slate-500">{me.email}</p></div>
        <div className="flex gap-2">{shop && <a href={`/browse/${shop}`} className="rounded-lg px-3 py-2 text-sm font-medium text-brand ring-1 ring-indigo-200">Browse</a>}
          <form action="/logout" method="post"><button className="rounded-lg px-3 py-2 text-sm ring-1 ring-slate-300">Sign out</button></form></div></header>
      {!me.linked && <div className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900 ring-1 ring-amber-200">Your account is not linked to a rental record yet. After the team verifies who you are, your bookings, dues and documents will show here. You can still send booking requests.</div>}
      {me.linked && <div className="rounded-2xl bg-white p-4 ring-1 ring-slate-200"><div className="text-xs text-slate-500">Total due</div><div className={`text-2xl font-extrabold ${due > 0 ? 'text-red-600' : 'text-green-700'}`}>{rs(due)}</div></div>}
      <section className="space-y-2"><h2 className="font-semibold">My bookings</h2>
        {!bookings.length ? <p className="text-sm text-slate-500">No bookings yet.</p> : bookings.map((b: any) => (
          <div key={b.reference} className="rounded-2xl bg-white p-4 ring-1 ring-slate-200"><div className="flex justify-between gap-2"><div className="font-semibold">{b.vehicle}</div><span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs">{b.status}</span></div>
            <div className="text-xs text-slate-500">{b.reference} · {dt(b.start_at)} to {dt(b.expected_return_at)}</div>
            <div className="mt-2 grid grid-cols-2 gap-1 text-sm"><span>Total</span><span className="text-right">{rs(b.total)}</span><span>Paid</span><span className="text-right">{rs(b.paid)}</span><span>Due</span><span className="text-right font-medium">{rs(b.outstanding)}</span><span>Deposit held</span><span className="text-right">{rs(b.deposit_held)}</span></div>
            {(() => { const r = creq.find((c: any) => c.reference === b.reference); if (r) return <p className="mt-2 rounded-lg bg-slate-50 p-2 text-xs text-slate-600">Cancellation request: {r.status === 'PENDING' ? 'waiting for the team' : r.status === 'APPROVED' ? 'approved' : 'declined, please call us'}</p>;
              if (b.status === 'CONFIRMED' && new Date(b.start_at) > new Date()) return <form action={cancel} className="mt-2 flex flex-wrap gap-2"><input type="hidden" name="ref" value={b.reference} /><input name="reason" required minLength={3} maxLength={300} placeholder="Reason for cancelling" className="inp min-w-0 flex-1" aria-label="Reason" /><Submit ghost small confirm="Send a cancellation request for this booking?">Request cancellation</Submit></form>; return null; })()}</div>))}</section>
      <section className="space-y-2"><h2 className="font-semibold">My payments</h2>
        {!pays.length ? <p className="text-sm text-slate-500">No payments yet.</p> : <ul className="divide-y rounded-2xl bg-white ring-1 ring-slate-200">{pays.map((p: any, i: number) => <li key={i} className="flex justify-between gap-2 p-3 text-sm"><span>{p.kind} · {p.booking_ref}<br /><span className="text-xs text-slate-500">{dt(p.txn_at)} · {p.method}</span></span><span>{rs(p.amount)}</span></li>)}</ul>}</section>
      <section className="space-y-2"><h2 className="font-semibold">My documents</h2>
        {!docs.length ? <p className="text-sm text-slate-500">No documents on file.</p> : <ul className="divide-y rounded-2xl bg-white ring-1 ring-slate-200">{docs.map((d: any) => <li key={d.id} className="p-3 text-sm">{d.doc_type} <span className="text-xs text-slate-500">added {dt(d.created_at)}</span></li>)}</ul>}
        {me.linked ? <form action={upload} className="flex flex-wrap items-end gap-2 rounded-2xl bg-white p-3 ring-1 ring-slate-200"><select name="doc_type" className="inp w-auto"><option>ID proof</option><option>Driving licence</option><option>Address proof</option></select><input type="file" name="file" accept="image/jpeg,image/png,image/webp,application/pdf" required className="max-w-full text-sm" /><Submit small>Upload</Submit><p className="w-full text-xs text-slate-500">JPG, PNG, WebP or PDF, up to 5 MB. Private: only the owner can open it.</p></form> : null}</section>
    </main>);
}
