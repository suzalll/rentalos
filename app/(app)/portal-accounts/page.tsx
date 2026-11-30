import { requireCtx, run } from '@/lib/auth';
import { guard, str, optStr } from '@/lib/actions';
import { PageHeader, Empty } from '@/components/ui';
import { Flash } from '@/components/flash';
import { Submit } from '@/components/client';

async function link(fd: FormData) {
  'use server';
  const ctx = await requireCtx();
  await guard('/portal-accounts', async () => {
    await run(ctx, (q) => q(`select link_portal_account($1::uuid, $2::uuid)`, [str(fd, 'user'), optStr(fd, 'customer')]));
    return 'Saved';
  });
}
async function decide(fd: FormData) {
  'use server';
  const ctx = await requireCtx();
  await guard('/portal-accounts', async () => {
    const ok = str(fd, 'd') === 'approve';
    await run(ctx, (q) => q(`select decide_cancel_request($1::uuid, $2::boolean)`, [str(fd, 'id'), ok]));
    return ok ? 'Booking cancelled. Refund of any deposit or payment is still done by you in Payments.' : 'Request declined';
  });
}
export default async function PortalAccounts({ searchParams }: { searchParams: Promise<any> }) {
  const sp = await searchParams; const ctx = await requireCtx();
  const { accts, custs, reqs } = await run(ctx, async (q) => ({
    reqs: await q<any>(`select r.id, r.reason, r.created_at, b.reference, v.name vehicle, b.start_at, c.full_name from portal_cancel_requests r join bookings b on b.id=r.booking_id join vehicles v on v.id=b.vehicle_id join customers c on c.id=b.customer_id where r.status='PENDING' order by r.created_at`),
    accts: await q<any>(`select user_id, full_name, phone, email, customer_id, created_at from portal_accounts order by created_at desc limit 100`),
    custs: await q<any>(`select id, full_name, phone from customers order by full_name limit 500`) }));
  return (<>
    <Flash sp={sp} />
    <PageHeader title="Customer accounts" sub="Customers who signed up online. Link an account to a customer record only after you have checked who the person is (phone call or ID). Until linked, they see no bookings." />
    {reqs.length > 0 && <section className="mb-4 space-y-2"><h2 className="font-semibold">Cancellation requests</h2>{reqs.map((r: any) => (
      <div key={r.id} className="rounded-2xl bg-amber-50 p-4 ring-1 ring-amber-200"><div className="text-sm font-medium">{r.full_name}: {r.vehicle} ({r.reference})</div><div className="text-xs text-slate-600">Starts {new Date(r.start_at).toLocaleString('en-IN', { timeZone: 'Asia/Calcutta' })}. Reason: {r.reason}</div>
        <form action={decide} className="mt-2 flex gap-2"><input type="hidden" name="id" value={r.id} /><button name="d" value="approve" className="btn btn-sm">Approve and cancel</button><button name="d" value="decline" className="btn btn-ghost btn-sm">Decline</button></form></div>))}</section>}
    {!accts.length ? <Empty title="No customer sign-ups yet" /> : <ul className="space-y-3">{accts.map((a: any) => (
      <li key={a.user_id} className="rounded-2xl bg-white p-4 ring-1 ring-slate-200">
        <div className="font-medium">{a.full_name} <span className="text-xs text-slate-500">{a.phone} · {a.email}</span></div>
        <form action={link} className="mt-2 flex flex-wrap gap-2"><input type="hidden" name="user" value={a.user_id} />
          <select name="customer" defaultValue={a.customer_id || ''} className="inp max-w-xs" aria-label="Customer record"><option value="">Not linked</option>{custs.map((c: any) => <option key={c.id} value={c.id}>{c.full_name} ({c.phone})</option>)}</select>
          <Submit small>Save link</Submit></form></li>))}</ul>}
  </>);
}
