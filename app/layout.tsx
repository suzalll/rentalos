import './globals.css';
import type { Metadata, Viewport } from 'next';
// Run server code next to the Supabase database (Singapore) to avoid cross-ocean round trips per query.
export const preferredRegion = 'sin1';
const SITE = 'https://rentalos-chi.vercel.app';
const DESC = 'RentalOS is a simple rental management tool for cars, bikes and scooters: bookings, customers, payments, deposits and fleet status in one place.';
const ICON = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#3b4cca"/><text x="32" y="45" font-family="Arial,sans-serif" font-size="38" font-weight="700" text-anchor="middle" fill="#fff">R</text></svg>');
export const metadata: Metadata = {
  metadataBase: new URL(SITE),
  title: { default: 'RentalOS | Vehicle rental management', template: '%s | RentalOS' },
  description: DESC,
  applicationName: 'RentalOS',
  icons: { icon: ICON, apple: ICON },
  openGraph: { type: 'website', siteName: 'RentalOS', title: 'RentalOS | Vehicle rental management', description: DESC, url: SITE, locale: 'en_IN' },
  twitter: { card: 'summary', title: 'RentalOS | Vehicle rental management', description: DESC },
  // The dashboard is private. Public pages (login, enquiry form) switch indexing back on in their own metadata.
  robots: { index: false, follow: false },
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1 };
export default function Root({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body className="font-sans antialiased">{children}</body></html>;
}
