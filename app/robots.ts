import type { MetadataRoute } from 'next';
export default function robots(): MetadataRoute.Robots {
  return { rules: [{ userAgent: '*', allow: ['/browse/', '/s/'], disallow: ['/platform', '/api/', '/my', '/login', '/files'] }], sitemap: 'https://rentalos-chi.vercel.app/sitemap.xml' };
}
