'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
const allItems = [
  ['/', 'Overview', '◧'], ['/vehicles', 'Vehicles', '▣'], ['/bookings', 'Bookings', '▤'], ['/customers', 'Customers', '☺'], ['/portal-accounts', 'Customer logins', '⚿'], ['/today', 'Aaj ka hisaab', '☀'], ['/payments', 'Payments', '₹'], ['/notifications', 'Notifications', '✉'], ['/enquiries', 'Enquiries', '?'],
  ['/inbox', 'WhatsApp inbox', '☎'], ['/voice', 'Voice centre', '☏'], ['/approvals', 'Approvals', '✓'], ['/promotions', 'Promotions', '％'], ['/marketing', 'Marketing', '◎'], ['/growth', 'Growth', '↗'], ['/inspections', 'Inspections', '✔'], ['/expenses', 'Expenses', '≡'], ['/documents', 'Documents', '▢'], ['/assistant', 'AI Assistant', '✦'], ['/integrations', 'Integrations and team', '⛓'], ['/settings', 'Settings', '⚙'],
] as const;
const primary = ['/', '/vehicles', '/bookings', '/customers'];
const ownerOnly = ['/today', '/expenses', '/promotions', '/marketing', '/growth', '/integrations'];
const opsOnly = ['/voice', '/approvals'];
export function Sidebar({ name, role, biz }: { name: string; role: string; biz: string }) {
  const p = usePathname();
  const items = allItems.filter(([h]) => (role === 'OWNER' || !ownerOnly.includes(h)) && (role !== 'STAFF' || !opsOnly.includes(h)));
  const active = (h: string) => (h === '/' ? p === '/' : p.startsWith(h));
  return (
    <>
      <aside className="no-print fixed inset-y-0 left-0 hidden w-60 flex-col border-r border-slate-200 bg-white p-4 md:flex">
        <div className="mb-6"><div className="text-lg font-extrabold tracking-tight text-brand">RentalOS</div><div className="truncate text-xs text-slate-500">{biz}</div></div>
        <nav className="min-h-0 flex-1 space-y-1 overflow-y-auto pr-1">{items.map(([h, l, i]) => (
          <Link key={h} href={h} className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium ${active(h) ? 'bg-indigo-50 text-brand' : 'text-slate-600 hover:bg-slate-50'}`}><span className="w-5 text-center">{i}</span>{l}</Link>))}</nav>
        <form action="/logout" method="post" className="border-t pt-3 text-xs text-slate-500"><div className="font-medium text-slate-700">{name}</div><div>{role}</div><button className="mt-1 min-h-[36px] text-brand underline">Sign out</button></form>
      </aside>
      <nav className="no-print fixed inset-x-0 bottom-0 z-40 flex border-t border-slate-200 bg-white md:hidden" aria-label="Primary">
        {items.filter(([h]) => primary.includes(h)).map(([h, l, i]) => (
          <Link key={h} href={h} className={`flex min-h-[56px] flex-1 flex-col items-center justify-center text-[11px] font-medium ${active(h) ? 'text-brand' : 'text-slate-500'}`}><span className="text-lg leading-none">{i}</span>{l}</Link>))}
        <details className="relative flex-1"><summary className="flex min-h-[56px] cursor-pointer list-none flex-col items-center justify-center text-[11px] font-medium text-slate-500"><span className="text-lg leading-none">☰</span>More</summary>
          <div className="absolute bottom-14 right-1 max-h-[70vh] w-52 overflow-y-auto rounded-xl bg-white p-2 shadow-xl ring-1 ring-slate-200">{items.filter(([h]) => !primary.includes(h)).map(([h, l, i]) => (
            <Link key={h} href={h} className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-slate-700 hover:bg-slate-50"><span className="w-5 text-center">{i}</span>{l}</Link>))}
            <form action="/logout" method="post"><button className="w-full rounded-lg px-3 py-2.5 text-left text-sm text-red-600">Sign out</button></form></div></details>
      </nav>
    </>
  );
}
