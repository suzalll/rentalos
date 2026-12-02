import type { MetadataRoute } from 'next';
import { admin } from '@/lib/db';
export const dynamic = 'force-dynamic';
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const shops = (await admin((q: any) => q(`select slug from public_shops()`)).catch(() => [])) as any[];
  return shops.map((s: any) => ({ url: `https://rentalos-chi.vercel.app/s/${s.slug}` }));
}
