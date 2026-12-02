import { redirect } from 'next/navigation';
import { admin } from '@/lib/db';
export const dynamic = 'force-dynamic';
// Short public link per shop: /s/<slug>
export default async function Shop({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!/^[a-z0-9-]{3,40}$/i.test(slug)) return <main className="p-8">Page not found.</main>;
  const r = await admin((q) => q<any>(`select shop_id_by_slug($1) id`, [slug]));
  if (!r[0]?.id) return <main className="p-8">Page not found.</main>;
  redirect(`/browse/${r[0].id}`);
}
