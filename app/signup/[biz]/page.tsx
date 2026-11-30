import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import crypto from 'node:crypto';
import type { Metadata } from 'next';
import { admin, localAuth } from '@/lib/db';
import { hashPassword, startSession } from '@/lib/auth';
import { throttle } from '@/lib/portal';
import { Submit } from '@/components/client';
export const metadata: Metadata = { title: 'Create customer account', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';
const UUID = /^[0-9a-f-]{36}$/i;

async function signup(biz: string, fd: FormData) {
  'use server';
  const bad = (m: string) => redirect(`/signup/${biz}?err=${encodeURIComponent(m)}`);
  if (String(fd.get('website') || '') !== '') redirect('/login');
  const h = await headers(); const ip = (h.get('x-forwarded-for') || 'local').split(',')[0].trim();
  if (!throttle('su:' + ip, 5, 60 * 60_000)) bad('Too many sign-ups from your network. Please try later.');
  const name = String(fd.get('name') || '').trim(), phone = String(fd.get('phone') || '').trim(), email = String(fd.get('email') || '').trim().toLowerCase(), pw = String(fd.get('password') || '');
  if (!UUID.test(biz)) bad('Page not found');
  if (pw.length < 8) bad('Password must be at least 8 characters');
  let uid: string;
  try {
    if (localAuth) {
      // demo / local auth: customer login lives in demo_users; the portal account is created by a rate-limited service function
      uid = crypto.randomUUID();
      const dup = await admin((q) => q<any>(`select 1 from demo_users where lower(email)=$1`, [email]));
      if (dup.length) bad('An account with this email already exists');
      await admin(async (q) => {
        await q(`select _portal_create_account($1,$2,$3,$4,$5)`, [uid, biz, name, phone, email]);
        await q(`insert into demo_users(user_id,email,password_hash) values ($1,$2,$3)`, [uid, email, hashPassword(pw)]);
      });
    } else {
      // Supabase mode (GoTrue). Written but NOT tested locally: needs a real project and email-confirmation settings.
      const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_ANON_KEY;
      if (!url || !key) bad('Sign-up is not configured yet');
      const r = await fetch(`${url}/auth/v1/signup`, { method: 'POST', headers: { apikey: key!, 'content-type': 'application/json' }, body: JSON.stringify({ email, password: pw }) });
      const j: any = await r.json().catch(() => ({}));
      if (!r.ok || !(j?.user?.id || j?.id)) bad('Could not create the account');
      uid = j?.user?.id || j.id;
      await admin((q) => q(`select _portal_create_account($1,$2,$3,$4,$5)`, [uid, biz, name, phone, email]));
    }
  } catch (e: any) {
    if (e?.digest) throw e;
    bad(String(e.message).replace(/^.*(VALIDATION|NOT_FOUND):\s*/, '').slice(0, 140) || 'Could not create the account');
  }
  await startSession(uid!);
  redirect('/my');
}
export default async function Signup({ params, searchParams }: { params: Promise<{ biz: string }>; searchParams: Promise<{ err?: string }> }) {
  const { biz } = await params; const { err } = await searchParams;
  if (!UUID.test(biz)) return <main className="p-8">Page not found.</main>;
  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <form action={signup.bind(null, biz)} className="w-full max-w-sm space-y-3 rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
        <div><div className="text-2xl font-extrabold tracking-tight text-brand">Create your account</div><p className="text-sm text-slate-500">Optional. See your own bookings, dues and documents. You can browse and request without an account.</p></div>
        {err && <div role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{err}</div>}
        <label className="block text-sm font-medium">Full name<input name="name" required className="inp mt-1" /></label>
        <label className="block text-sm font-medium">Phone<input name="phone" required inputMode="tel" className="inp mt-1" /></label>
        <label className="block text-sm font-medium">Email<input name="email" type="email" required autoComplete="username" className="inp mt-1" /></label>
        <label className="block text-sm font-medium">Password (8+ characters)<input name="password" type="password" required minLength={8} autoComplete="new-password" className="inp mt-1" /></label>
        <div aria-hidden="true" style={{ position: 'absolute', left: '-9999px' }}><label>Website<input name="website" tabIndex={-1} autoComplete="off" /></label></div>
        <Submit>Create account</Submit>
        <p className="text-center text-xs text-slate-500">Staff and owner accounts are created by the business owner, not here. <a href="/login" className="text-brand underline">Sign in</a></p>
      </form>
    </div>);
}
