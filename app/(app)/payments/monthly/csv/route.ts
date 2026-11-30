import { currentUserId, requireCtx, run } from '@/lib/auth';
import { monthlyRows } from '@/lib/monthly';

export async function GET() {
  if (!(await currentUserId())) return new Response('Unauthorized', { status: 401 });
  const ctx = await requireCtx();
  if (ctx.role !== 'OWNER') return new Response('Forbidden: owner only', { status: 403 });
  const rows = await run(ctx, (q) => monthlyRows(q, ctx.business.timezone, 12));
  const r = (p: number) => (p / 100).toFixed(2);
  const lines = ['month,income_collected_inr,earned_revenue_inr,expenses_inr,net_profit_inr,rentals_completed,bookings_made'];
  for (const x of rows) lines.push([x.ym, r(x.collected), r(x.earned), r(x.expenses), r(x.net), x.completed, x.made].join(','));
  return new Response(lines.join('\n') + '\n', { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="rentalos-monthly-profit.csv"', 'cache-control': 'no-store' } });
}
