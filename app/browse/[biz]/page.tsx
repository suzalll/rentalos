import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { admin, withUser } from '@/lib/db';
import { throttle, portalMe } from '@/lib/portal';
import { Submit } from '@/components/client';
const UUID = /^[0-9a-f-]{36}$/i;
export async function generateMetadata({ params }: { params: Promise<{ biz: string }> }): Promise<Metadata> {
  const { biz } = await params;
  const prof = UUID.test(biz) ? ((await admin((q: any) => q(`select * from public_shop_profile($1)`, [biz])).catch(() => [])) as any[])[0] : null;
  const name = prof?.name || 'Vehicle rental';
  return { title: `Rent a bike, scooter or car | ${name}`, description: `See available vehicles, rates and deposits at ${name}, and send a booking request. No sign-in needed.`, robots: { index: !!prof, follow: true }, alternates: { canonical: `/browse/${biz}` } };
}
export const dynamic = 'force-dynamic';
const rs = (p: any) => '₹' + (Number(p) / 100).toLocaleString('en-IN');

async function request(biz: string, fd: FormData) {
  'use server';
  const back = (q: string) => redirect(`/browse/${biz}?${q}#request`);
  // honeypot: real people never fill this hidden field. Pretend success so bots learn nothing.
  if (String(fd.get('website') || '') !== '') redirect(`/browse/${biz}?done=1`);
  const h = await headers(); const ip = (h.get('x-forwarded-for') || 'local').split(',')[0].trim();
  if (!throttle('req:' + ip, 5, 10 * 60_000)) back('err=' + encodeURIComponent('Too many requests from your network. Please wait a few minutes or call us.'));
  const vehicle = String(fd.get('vehicle') || '') || null;
  let uid: string | null = null; try { uid = (await portalMe())?.uid ?? null; } catch {}
  try {
    // anonymous requests run as the public role; signed-in customers are recorded on the request
    await (uid ? (f: any) => withUser(uid!, f) : admin)((q: any) => q(`select portal_request_booking($1,$2,$3,$4,$5,$6,$7)`, [biz, vehicle && UUID.test(vehicle) ? vehicle : null, String(fd.get('name') || ''), String(fd.get('phone') || ''), String(fd.get('from') || '') || null, String(fd.get('to') || '') || null, String(fd.get('msg') || '')]));
  } catch (e: any) {
    back('err=' + encodeURIComponent(String(e.message).replace(/^.*VALIDATION:\s*/, '').slice(0, 140)));
  }
  redirect(`/browse/${biz}?done=1`);
}

export default async function BrowsePage({ params, searchParams }: { params: Promise<{ biz: string }>; searchParams: Promise<any> }) {
  const { biz } = await params; const sp = await searchParams;
  if (!UUID.test(biz)) return <main className="p-8">Page not found.</main>;
  const from = /^\d{4}-\d{2}-\d{2}$/.test(sp.from || '') ? sp.from : null, to = /^\d{4}-\d{2}-\d{2}$/.test(sp.to || '') ? sp.to : null;
  const name = (await admin((q) => q<any>(`select display_name from business_settings where business_id=$1`, [biz])))[0]?.display_name;
  if (!name) return <main className="p-8">Page not found.</main>;
  const vs = await admin((q) => q<any>(`select * from public_vehicles($1,$2,$3)`, [biz, from && to ? from + 'T00:00:00+05:30' : null, from && to ? to + 'T23:59:59+05:30' : null]));
  const me = await portalMe().catch(() => null);
  return (
    <main className="mx-auto max-w-3xl space-y-5 p-4">
      <header className="flex items-center justify-between gap-2"><div><h1 className="text-2xl font-extrabold tracking-tight">{name}</h1><p className="text-sm text-slate-600">Browse vehicles and send a booking request. No sign-in needed.</p></div>
        <a href={me ? '/my' : '/login'} className="shrink-0 rounded-lg px-3 py-2 text-sm font-medium text-brand ring-1 ring-indigo-200">{me ? 'My bookings' : 'Sign in'}</a></header>
      <form className="grid grid-cols-2 gap-2 rounded-2xl bg-white p-4 ring-1 ring-slate-200 sm:grid-cols-3" action={`/browse/${biz}`}>
        <label className="text-sm font-medium">From<input type="date" name="from" defaultValue={from || ''} className="inp mt-1" /></label>
        <label className="text-sm font-medium">To<input type="date" name="to" defaultValue={to || ''} className="inp mt-1" /></label>
        <button className="col-span-2 self-end rounded-lg bg-brand px-4 py-2.5 text-sm font-semibold text-white sm:col-span-1">Check availability</button>
      </form>
      <ul className="grid gap-3 sm:grid-cols-2">{vs.map((v: any) => (
        <li key={v.id} className="rounded-2xl bg-white p-4 ring-1 ring-slate-200">
          <div className="flex items-start justify-between gap-2"><div><div className="font-semibold">{v.name}</div><div className="text-xs text-slate-500">{v.category}</div></div>
            {from && to ? <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${v.available ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700'}`}>{v.available ? 'Available for your dates' : 'Unavailable for these dates'}</span> : <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">Pick dates to check</span>}</div>
          {v.description && <p className="mt-2 text-sm text-slate-600">{v.description}</p>}
          <p className="mt-2 text-sm">{rs(v.rate_day)}/day{Number(v.rate_hour) ? ` · ${rs(v.rate_hour)}/hr` : ''} · deposit {rs(v.deposit)}</p>
        </li>))}</ul>
      <p className="text-xs text-slate-500">Prices are indicative. The team confirms availability and the final price. Sending a request does not book anything.</p>
      <section id="request" className="scroll-mt-4">
        {sp.done ? <div role="status" className="rounded-xl bg-green-50 p-4 text-green-900 ring-1 ring-green-200">Thanks, your request was received. Nothing is booked yet. The team will contact you to confirm.</div> :
        <form action={request.bind(null, biz)} className="space-y-3 rounded-2xl bg-white p-4 ring-1 ring-slate-200">
          <h2 className="font-semibold">Send a booking request</h2>
          {sp.err && <div role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{sp.err}</div>}
          <label className="block text-sm font-medium">Your name<input name="name" required defaultValue={me?.full_name || ''} className="inp mt-1" /></label>
          <label className="block text-sm font-medium">Phone<input name="phone" required inputMode="tel" defaultValue={me?.phone || ''} className="inp mt-1" /></label>
          <label className="block text-sm font-medium">Vehicle<select name="vehicle" className="inp mt-1"><option value="">Not sure</option>{vs.map((v: any) => <option key={v.id} value={v.id}>{v.name}</option>)}</select></label>
          <div className="grid grid-cols-2 gap-2"><label className="block text-sm font-medium">From<input type="date" name="from" required defaultValue={from || ''} className="inp mt-1" /></label><label className="block text-sm font-medium">To<input type="date" name="to" required defaultValue={to || ''} className="inp mt-1" /></label></div>
          <label className="block text-sm font-medium">Message (optional)<textarea name="msg" rows={3} maxLength={500} className="inp mt-1" /></label>
          <div aria-hidden="true" style={{ position: 'absolute', left: '-9999px' }}><label>Website<input name="website" tabIndex={-1} autoComplete="off" /></label></div>
          <Submit>Send request</Submit>
        </form>}
      </section>
    </main>);
}
