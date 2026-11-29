import type { Q } from './db';
export type MonthRow = { ym: string; collected: number; earned: number; expenses: number; net: number; completed: number; made: number };
/** Last N months (business timezone), recorded data only. Net profit = earned revenue - expenses. */
export async function monthlyRows(q: Q, tz: string, n = 12): Promise<MonthRow[]> {
  const rows = await q<any>(`select to_char(m,'YYYY-MM') ym, r.rental_collected, r.earned_revenue, r.expenses,
      (select count(*) from bookings b where b.status='COMPLETED' and (b.actual_return_at at time zone $1)::date >= m::date and (b.actual_return_at at time zone $1)::date < (m + interval '1 month')::date) completed,
      (select count(*) from bookings b where b.status not in ('CANCELLED','DRAFT') and (b.created_at at time zone $1)::date >= m::date and (b.created_at at time zone $1)::date < (m + interval '1 month')::date) made
    from generate_series(date_trunc('month', (now() at time zone $1)::date) - (($2::int - 1) * interval '1 month'), date_trunc('month', (now() at time zone $1)::date), interval '1 month') m,
    lateral report_revenue(m::date, (m + interval '1 month' - interval '1 day')::date) r order by m`, [tz, n]);
  return rows.map((r: any) => ({ ym: r.ym, collected: Number(r.rental_collected), earned: Number(r.earned_revenue), expenses: Number(r.expenses), net: Number(r.earned_revenue) - Number(r.expenses), completed: Number(r.completed), made: Number(r.made) }));
}
