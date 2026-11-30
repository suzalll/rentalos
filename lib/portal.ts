import { redirect } from 'next/navigation';
import { currentUserId } from './auth';
import { withUser } from './db';

export type PortalMe = { uid: string; full_name: string; phone: string; email: string; linked: boolean };
/** The signed-in customer (portal account) or null. Customers have no membership and no table access: only whitelisted functions. */
export async function portalMe(): Promise<PortalMe | null> {
  const uid = await currentUserId();
  if (!uid) return null;
  const r = await withUser(uid, (q) => q<any>(`select * from portal_me()`));
  return r[0] ? { uid, ...r[0] } : null;
}
export async function requirePortal(): Promise<PortalMe> {
  const m = await portalMe();
  if (!m) redirect('/login');
  return m;
}

/** Light in-memory throttle for the public form (per IP). The hard limits live in the database. */
const hits = new Map<string, number[]>();
export function throttle(key: string, max: number, windowMs: number): boolean {
  const now = Date.now(); const a = (hits.get(key) || []).filter((t) => now - t < windowMs);
  if (a.length >= max) { hits.set(key, a); return false; }
  a.push(now); hits.set(key, a);
  if (hits.size > 5000) hits.clear();
  return true;
}
