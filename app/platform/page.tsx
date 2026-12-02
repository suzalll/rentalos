import { notFound, redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { currentUserId } from '@/lib/auth';
import { withUser, friendlyError } from '@/lib/db';

export const dynamic = 'force-dynamic';
async function act(fd: FormData) {
  'use server';
  const uid = await currentUserId(); if (!uid) redirect('/login');
  const kind = String(fd.get('kind')), biz = String(fd.get('biz'));
  try {
    await withUser(uid, async (q) => {
      if (kind === 'suspend') await q(`select platform_set_shop_status($1,'SUSPENDED',$2)`, [biz, String(fd.get('reason') || '')]);
      else if (kind === 'activate') await q(`select platform_set_shop_status($1,'ACTIVE')`, [biz]);
      else if (kind === 'plan') await q(`select platform_set_plan($1,$2,$3,$4)`, [biz, String(fd.get('plan')), Number(fd.get('mv')), Number(fd.get('ms'))]);
    });
  } catch (e) { redirect('/platform?err=' + encodeURIComponent(friendlyError(e))); }
  revalidatePath('/platform');
}
export default async function Platform({ searchParams }: { searchParams: Promise<{ err?: string }> }) {
  const uid = await currentUserId(); if (!uid) redirect('/login');
  const sp = await searchParams;
  const admin = await withUser(uid, (q) => q<any>(`select is_platform_admin() a`)).then((r) => r[0]?.a).catch(() => false);
  if (!admin) notFound();
  const shops = await withUser(uid, (q) => q<any>(`select * from platform_list_shops()`));
  const log = await withUser(uid, (q) => q<any>(`select * from platform_audit_list(20)`));
  return (
    <main className="mx-auto max-w-5xl space-y-4 p-4">
      <h1 className="text-xl font-semibold">Platform admin</h1>
      <p className="text-sm text-neutral-500">Shops, plans and limits only. No customer, booking or money data is shown here.</p>
      {sp.err && <p className="rounded bg-red-50 p-2 text-sm text-red-700">{sp.err}</p>}
      {shops.map((s: any) => (
        <section key={s.business_id} className="rounded border bg-white p-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <b>{s.name}</b><span>{s.slug ? `/s/${s.slug}` : 'no slug'}</span>
            <span className={s.status === 'ACTIVE' ? 'text-green-700' : 'text-red-700'}>{s.status}</span>
            <span>{s.plan}: {s.vehicles}/{s.max_vehicles} vehicles, {s.team}/{s.max_staff} team (+owner), {s.bookings_30d} bookings in 30 days</span>
          </div>
          <div className="mt-2 flex flex-wrap gap-3">
            <form action={act} className="flex gap-1"><input type="hidden" name="biz" value={s.business_id} /><input type="hidden" name="kind" value="plan" />
              <input name="plan" defaultValue={s.plan} className="w-24 border px-1" /><input name="mv" type="number" defaultValue={s.max_vehicles} className="w-16 border px-1" /><input name="ms" type="number" defaultValue={s.max_staff} className="w-16 border px-1" /><button className="btn">Save plan</button></form>
            {s.status === 'ACTIVE'
              ? <form action={act} className="flex gap-1"><input type="hidden" name="biz" value={s.business_id} /><input type="hidden" name="kind" value="suspend" /><input name="reason" placeholder="Reason" required className="border px-1" /><button className="btn">Suspend</button></form>
              : <form action={act}><input type="hidden" name="biz" value={s.business_id} /><input type="hidden" name="kind" value="activate" /><button className="btn">Activate</button></form>}
          </div>
        </section>
      ))}
      <h2 className="font-semibold">Recent platform actions</h2>
      <ul className="text-xs">{log.map((l: any) => <li key={l.id}>{new Date(l.at).toISOString()} {l.action} {JSON.stringify(l.detail)}</li>)}</ul>
    </main>
  );
}
