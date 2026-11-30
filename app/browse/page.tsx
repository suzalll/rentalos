import { redirect } from 'next/navigation';
import { admin } from '@/lib/db';
export const dynamic = 'force-dynamic';
// Single-shop deployment: send visitors to the shop's public page.
export default async function Browse() {
  const r = await admin((q) => q<any>(`select id from businesses order by created_at limit 1`));
  if (!r[0]) return <main className="p-8">Page not found.</main>;
  redirect(`/browse/${r[0].id}`);
}
