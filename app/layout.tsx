import './globals.css';
import type { Metadata, Viewport } from 'next';
export const metadata: Metadata = { title: 'RentalOS', description: 'Vehicle rental management' };
export const viewport: Viewport = { width: 'device-width', initialScale: 1 };
export default function Root({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body className="font-sans antialiased">{children}</body></html>;
}
