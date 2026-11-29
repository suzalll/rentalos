import './globals.css';
import type { Metadata, Viewport } from 'next';
// Run server code next to the Supabase database (Singapore) to avoid cross-ocean round trips per query.
export const preferredRegion = 'sin1';
export const metadata: Metadata = { title: 'RentalOS', description: 'Vehicle rental management' };
export const viewport: Viewport = { width: 'device-width', initialScale: 1 };
export default function Root({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body className="font-sans antialiased">{children}</body></html>;
}
