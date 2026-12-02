import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import crypto from 'node:crypto';
import { admin, isDemo, localAuth, withUser, Q } from './db';

const COOKIE = 'ros_session';
const secret = () => {
  const s = process.env.SESSION_SECRET || (isDemo ? 'demo-only-secret-change-me' : '');
  if (!s) throw new Error('SESSION_SECRET is required');
  return s;
};
const sign = (v: string) => crypto.createHmac('sha256', secret()).update(v).digest('hex');

export function hashPassword(pw: string) {
  const salt = crypto.randomBytes(16).toString('hex');
  return salt + ':' + crypto.scryptSync(pw, salt, 32).toString('hex');
}
function checkPassword(pw: string, stored: string) {
  const [salt, h] = stored.split(':');
  const x = crypto.scryptSync(pw, salt, 32);
  const y = Buffer.from(h, 'hex');
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/** Returns the authenticated user id or null. Demo mode: local users. Supabase mode: GoTrue password grant (needs SUPABASE_URL/ANON_KEY). */
export async function verifyLogin(email: string, password: string): Promise<string | null> {
  if (localAuth) {
    const rows = await admin((q) => q<{ user_id: string; password_hash: string }>(`select user_id, password_hash from demo_users where lower(email)=lower($1)`, [email]));
    if (!rows[0]) { crypto.scryptSync(password, 'x', 32); return null; }
    return checkPassword(password, rows[0].password_hash) ? rows[0].user_id : null;
  }
  const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error('Supabase auth is not configured');
  const r = await fetch(`${url}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: key, 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
  if (!r.ok) return null;
  const j: any = await r.json();
  return j?.user?.id ?? null;
}

export async function startSession(uid: string) {
  const exp = Date.now() + 1000 * 60 * 60 * 12;
  const v = `${uid}.${exp}`;
  (await cookies()).set(COOKIE, `${v}.${sign(v)}`, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 60 * 60 * 12 });
}
export async function endSession() { (await cookies()).delete(COOKIE); }

export async function currentUserId(): Promise<string | null> {
  const c = (await cookies()).get(COOKIE)?.value;
  if (!c) return null;
  const parts = c.split('.');
  if (parts.length !== 3) return null;
  const v = `${parts[0]}.${parts[1]}`;
  const ok = crypto.timingSafeEqual(Buffer.from(sign(v)), Buffer.from(parts[2].padEnd(64, '0').slice(0, 64)));
  if (!ok || Number(parts[1]) < Date.now()) return null;
  return parts[0];
}

export type Ctx = { uid: string; role: 'OWNER' | 'MANAGER' | 'STAFF'; name: string; business: { id: string; display_name: string; currency: string; timezone: string; demo_mode: boolean; tax_enabled: boolean; tax_label: string | null; tax_rate_bps: number; address: string | null; phone: string | null; email: string | null; terms: string | null; late_grace_minutes: number; late_fee_multiplier_bps: number } };

export async function requireCtx(): Promise<Ctx> {
  const uid = await currentUserId();
  if (!uid) redirect('/login');
  const ctx = await withUser(uid, async (q) => {
    const m = await q<any>(`select m.role, m.full_name, s.* from memberships m join business_settings s on s.business_id = m.business_id where m.user_id = auth.uid() limit 1`);
    return m[0];
  });
  if (!ctx) {
    const pa = await withUser(uid, (q) => q<any>(`select 1 from portal_me()`)).catch(() => []);
    if (pa.length) redirect('/my');
    const pl = await withUser(uid, (q) => q<any>(`select is_platform_admin() a`)).catch(() => []);
    if (pl[0]?.a) redirect('/platform');
    await endSession(); redirect('/login');
  }
  if (ctx.status === 'SUSPENDED') { await endSession(); redirect('/login?suspended=1'); }
  return { uid, role: ctx.role, name: ctx.full_name || 'User', business: { id: ctx.business_id, display_name: ctx.display_name, currency: ctx.currency, timezone: ctx.timezone, demo_mode: ctx.demo_mode, tax_enabled: ctx.tax_enabled, tax_label: ctx.tax_label, tax_rate_bps: ctx.tax_rate_bps, address: ctx.address, phone: ctx.phone, email: ctx.email, terms: ctx.terms, late_grace_minutes: ctx.late_grace_minutes, late_fee_multiplier_bps: ctx.late_fee_multiplier_bps } };
}
export async function requireOwner(): Promise<Ctx> {
  const c = await requireCtx();
  if (c.role !== 'OWNER') redirect('/?denied=owner');
  return c;
}
export async function run<R>(ctx: Ctx, fn: (q: Q) => Promise<R>) { return withUser(ctx.uid, fn); }
