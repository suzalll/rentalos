import { admin } from '@/lib/db';
const UUID = /^[0-9a-f-]{36}$/i;
// Structured data from the shop's own saved profile only. No ratings, reviews or prices are invented.
export default async function BrowseLayout({ children, params }: { children: React.ReactNode; params: Promise<{ biz: string }> }) {
  const { biz } = await params;
  const prof = UUID.test(biz) ? ((await admin((q: any) => q(`select * from public_shop_profile($1)`, [biz])).catch(() => [])) as any[])[0] : null;
  const ld = prof ? { '@context': 'https://schema.org', '@type': 'AutoRental', name: prof.name, ...(prof.phone ? { telephone: prof.phone } : {}), ...(prof.address ? { address: prof.address } : {}), ...(prof.logo_url ? { logo: prof.logo_url } : {}), url: `https://rentalos-chi.vercel.app/browse/${biz}` } : null;
  return <>{ld && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld).replace(/</g, '\\u003c') }} />}{children}</>;
}
