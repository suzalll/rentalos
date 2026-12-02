import { redirect } from 'next/navigation';
import { admin } from '@/lib/db';
export const dynamic = 'force-dynamic';
// One shop: go straight to it. Several shops: let the visitor choose.
export default async function Browse() {
  const shops = await admin((q) => q<any>(`select s.slug, s.display_name name, s.business_id id from business_settings s order by s.display_name`));
  if (!shops.length) return <main className="p-8">Page not found.</main>;
  if (shops.length === 1) redirect(`/browse/${shops[0].id}`);
  return (<main className="mx-auto max-w-md space-y-3 p-4"><h1 className="text-2xl font-extrabold">Choose a rental shop</h1>
    <ul className="space-y-2">{shops.map((s: any) => <li key={s.id}><a href={s.slug ? `/s/${s.slug}` : `/browse/${s.id}`} className="block rounded-2xl bg-white p-4 font-medium ring-1 ring-slate-200">{s.name}</a></li>)}</ul></main>);
}
