import { redirect } from 'next/navigation';
import { admin } from '@/lib/db';
export const dynamic = 'force-dynamic';
export default async function S() {
  const r = await admin((q) => q<any>(`select id from businesses order by created_at limit 1`));
  redirect(r[0] ? `/signup/${r[0].id}` : '/login');
}
