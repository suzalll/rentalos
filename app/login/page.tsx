import { redirect } from 'next/navigation';
import { headers } from 'next/headers';
import { hit, clientIp } from '@/lib/ratelimit';
import { currentUserId, startSession, verifyLogin } from '@/lib/auth';
import { demoSeedAllowed as isDemo } from '@/lib/db';
import { Submit } from '@/components/client';
import type { Metadata } from 'next';
export const metadata: Metadata = { title: 'Sign in', description: 'Sign in to RentalOS to manage your fleet, bookings and payments.', robots: { index: true, follow: true } };
export const dynamic = 'force-dynamic';

async function login(fd: FormData) {
  'use server';
  const email = String(fd.get('email') || '').trim(), pw = String(fd.get('password') || '');
  const ip = clientIp(await headers()); if (!hit(`login:ip:${ip}`, 20, 300_000).ok || !hit(`login:em:${email.toLowerCase()}`, 8, 300_000).ok) redirect('/login?err=Too+many+attempts.+Wait+a+few+minutes');
  let uid: string | null = null;
  try { uid = email && pw ? await verifyLogin(email, pw) : null; } catch { redirect('/login?err=Sign-in+is+not+configured'); }
  if (!uid) redirect('/login?err=Wrong+email+or+password');
  await startSession(uid);
  redirect('/');  // customers are sent on to /my by requireCtx
}
export default async function Login({ searchParams }: { searchParams: Promise<{ err?: string; suspended?: string }> }) {
  if (await currentUserId()) redirect('/');
  const { err, suspended } = await searchParams;
  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <form action={login} className="w-full max-w-sm space-y-4 rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
        <div><div className="text-2xl font-extrabold tracking-tight text-brand">RentalOS</div><p className="text-sm text-slate-500">Sign in to manage your fleet.</p></div>
        {suspended && <div role="alert" className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">This shop account is suspended. Please contact the platform team.</div>}
        {err && <div role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{err}</div>}
        <label className="block text-sm font-medium">Email<input name="email" type="email" required autoComplete="username" className="inp mt-1" /></label>
        <label className="block text-sm font-medium">Password<input name="password" type="password" required autoComplete="current-password" className="inp mt-1" /></label>
        <Submit>Sign in</Submit>
        <p className="text-center text-xs text-slate-500">Customer? <a href="/browse" className="font-medium text-brand underline">Browse vehicles</a> or <a href="/signup" className="font-medium text-brand underline">create an account</a> to see your bookings.</p>
        {isDemo && <p className="rounded-lg bg-amber-50 p-2 text-xs text-amber-800">Demo environment. Owner: owner@demo.rentalos / Demo@2026 &nbsp; Staff: staff@demo.rentalos / Demo@2026</p>}
      </form>
    </div>
  );
}
