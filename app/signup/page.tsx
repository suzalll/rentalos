import { redirect } from 'next/navigation';
import { admin } from '@/lib/db';
export const dynamic = 'force-dynamic';
// Sign-up belongs to one shop. One shop: go to it. Several: choose a shop first.
export default async function S() {
  const r = await admin((q) => q<any>(`select business_id id from business_settings`));
  redirect(r.length === 1 ? `/signup/${r[0].id}` : r.length > 1 ? '/browse' : '/login');
}
