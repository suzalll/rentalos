import { admin } from '@/lib/db';
import { Submit } from '@/components/client';
import { redirect } from 'next/navigation';
import type { Metadata } from 'next';
export const metadata: Metadata = { title: 'Vehicle enquiry', description: 'Ask about a vehicle: check rates and send an enquiry. The team will confirm availability and contact you.', robots: { index: true, follow: true } };
export const dynamic = 'force-dynamic';
const UUID = /^[0-9a-f-]{36}$/i;
const CATS = ['CAR', 'BIKE', 'SCOOTER', 'COMMERCIAL'];
const rs = (p: any) => '₹' + (Number(p) / 100).toLocaleString('en-IN');

async function submit(biz: string, fd: FormData) {
  'use server';
  const cat = String(fd.get('cat') || '');
  const from = String(fd.get('from') || '') || null, to = String(fd.get('to') || '') || null;
  try {
    await admin((q) => q(`select submit_enquiry($1,$2,$3,$4,$5,$6,$7)`, [biz, String(fd.get('name') || ''), String(fd.get('phone') || ''), CATS.includes(cat) ? cat : null, from, to, String(fd.get('msg') || '')]));
  } catch (e: any) {
    const m = String(e.message).replace(/^.*VALIDATION:\s*/, '').slice(0, 120);
    redirect(`/enquire/${biz}?err=${encodeURIComponent(m)}`);
  }
  redirect(`/enquire/${biz}?done=1`);
}
export default async function Enquire({ params, searchParams }: { params: Promise<{ biz: string }>; searchParams: Promise<any> }) {
  const { biz } = await params; const sp = await searchParams;
  if (!UUID.test(biz)) return <main className="p-8">Page not found.</main>;
  const rates = await admin((q) => q<any>(`select * from public_rates($1)`, [biz]));
  if (!rates.length) return <main className="p-8">Page not found.</main>;
  return (
    <main className="mx-auto max-w-lg space-y-4 p-4">
      <h1 className="text-2xl font-extrabold">{rates[0].business_name}</h1>
      <p className="text-sm text-slate-600">Ask about a vehicle. This form sends an enquiry only. It does not book anything: the team will check availability and contact you.</p>
      <section className="rounded-2xl bg-white p-4 ring-1 ring-slate-200"><h2 className="font-semibold">Rates and deposits</h2>
        <ul className="mt-2 space-y-1 text-sm">{rates.map((r: any) => <li key={r.category}>{r.category}: from {rs(r.from_day)}/day, deposit from {rs(r.deposit)} ({r.vehicles} vehicles). Final price is confirmed by the team.</li>)}</ul></section>
      {sp.done ? <div role="status" className="rounded-xl bg-green-50 p-4 text-green-900 ring-1 ring-green-200">Thanks, your enquiry was received. Nothing is booked yet. The team will contact you to confirm availability.</div> :
      <form action={submit.bind(null, biz)} className="space-y-3 rounded-2xl bg-white p-4 ring-1 ring-slate-200">
        {sp.err && <div role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{sp.err}</div>}
        <label className="block text-sm font-medium">Your name<input name="name" required className="inp mt-1" /></label>
        <label className="block text-sm font-medium">Phone<input name="phone" required inputMode="tel" className="inp mt-1" /></label>
        <label className="block text-sm font-medium">Vehicle type<select name="cat" className="inp mt-1"><option value="">Not sure</option>{rates.map((r: any) => <option key={r.category}>{r.category}</option>)}</select></label>
        <div className="grid grid-cols-2 gap-2"><label className="block text-sm font-medium">From<input type="date" name="from" className="inp mt-1" /></label><label className="block text-sm font-medium">To<input type="date" name="to" className="inp mt-1" /></label></div>
        <label className="block text-sm font-medium">Message (optional)<textarea name="msg" rows={3} className="inp mt-1" /></label>
        <Submit>Send enquiry</Submit>
      </form>}
    </main>);
}
