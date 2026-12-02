import { requireCtx } from '@/lib/auth';
import { Sidebar } from '@/components/nav';
export const dynamic = 'force-dynamic';
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireCtx();
  return (
    <div className="min-h-screen">
      <Sidebar name={ctx.name} role={ctx.role} biz={ctx.business.display_name} />
      <main className="mx-auto max-w-6xl px-4 pb-28 pt-5 md:ml-60 md:px-8 md:pb-10">
        {ctx.business.demo_mode && <div className="no-print mb-4 rounded-xl bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800 ring-1 ring-amber-200">DEMO ENVIRONMENT: sample data, not a real business.</div>}
        {children}
      </main>
    </div>
  );
}
