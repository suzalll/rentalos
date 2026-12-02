import type { Q } from './db';
import { rupees, dOnly, dt } from './format';

/**
 * Read-only business assistant. The model (if configured) can only choose among these fixed tools;
 * it never receives SQL access. Rules mode (no API key) routes questions to the same tools by keyword.
 * Every answer states its date range and data source, and never modifies data.
 */
export type Answer = { text: string; range: string; source: string; mode: 'rules' | 'llm' };
type Env = { q: Q; tz: string; role: 'OWNER' | 'MANAGER' | 'STAFF' };

const today = (tz: string) => new Date().toLocaleDateString('en-CA', { timeZone: tz });
const addDays = (ymd: string, n: number) => { const d = new Date(ymd + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const list = (rows: string[], empty: string) => (rows.length ? rows.map((r) => `• ${r}`).join('\n') : empty);

export const TOOLS: Record<string, { match: RegExp; ownerOnly?: boolean; run: (e: Env) => Promise<Answer> }> = {
  available_vehicles: {
    match: /(which|what|list|show).*(vehicle|car|bike|scooter).*(available|free)|available (vehicle|car|bike|scooter)/i,
    run: async ({ q }) => {
      const r = await q<any>(`select name, registration_no, category from vehicles_live where live_status='AVAILABLE' order by name`);
      return { text: `${r.length} vehicle(s) available right now:\n` + list(r.map((v) => `${v.name} (${v.registration_no}, ${v.category})`), 'None available.'), range: 'Right now', source: 'vehicles', mode: 'rules' };
    },
  },
  rented_today: {
    match: /(rented|out|on rent).*(today|now)|currently rented|who has.*(vehicle|car|bike)/i,
    run: async ({ q }) => {
      const r = await q<any>(`select v.name, c.full_name, b.expected_return_at, b.status from bookings b join vehicles v on v.id=b.vehicle_id join customers c on c.id=b.customer_id where b.status in ('ACTIVE','OVERDUE') order by b.expected_return_at`);
      return { text: `${r.length} vehicle(s) currently rented out:\n` + list(r.map((b) => `${b.name} with ${b.full_name}, due ${dt(b.expected_return_at)}${b.status === 'OVERDUE' ? ' (OVERDUE)' : ''}`), 'None.'), range: 'Right now', source: 'bookings (ACTIVE, OVERDUE)', mode: 'rules' };
    },
  },
  due_tomorrow: {
    match: /(due|return|returns|pickup|pickups|bookings?).*(tomorrow)|tomorrow/i,
    run: async ({ q, tz }) => {
      const t = addDays(today(tz), 1);
      const ret = await q<any>(`select v.name, c.full_name, b.expected_return_at from bookings b join vehicles v on v.id=b.vehicle_id join customers c on c.id=b.customer_id where b.status in ('ACTIVE','OVERDUE','CONFIRMED') and (b.expected_return_at at time zone $2)::date=$1`, [t, tz]);
      const pk = await q<any>(`select v.name, c.full_name, b.start_at from bookings b join vehicles v on v.id=b.vehicle_id join customers c on c.id=b.customer_id where b.status='CONFIRMED' and (b.start_at at time zone $2)::date=$1`, [t, tz]);
      return { text: `Due back tomorrow:\n` + list(ret.map((b) => `${b.name} from ${b.full_name} at ${dt(b.expected_return_at, tz)}`), 'No returns due.') + `\n\nPickups tomorrow:\n` + list(pk.map((b) => `${b.name} for ${b.full_name} at ${dt(b.start_at, tz)}`), 'No pickups.'), range: `${t} (tomorrow)`, source: 'bookings', mode: 'rules' };
    },
  },
  outstanding: {
    match: /(outstanding|owe|owes|pending|unpaid|balance|dues?)/i,
    run: async ({ q }) => {
      const r = await q<any>(`select c.full_name, c.phone, sum(f.outstanding) o from booking_financials f join bookings b on b.id=f.booking_id join customers c on c.id=b.customer_id where f.outstanding>0 and f.status in ('ACTIVE','OVERDUE','COMPLETED') group by c.id order by 3 desc`);
      return { text: `Customers with outstanding payments (${r.length}):\n` + list(r.map((c) => `${c.full_name} (${c.phone}): ${rupees(c.o)}`), 'No outstanding balances.') + (r.length ? `\nTotal: ${rupees(r.reduce((s, c) => s + Number(c.o), 0))}` : ''), range: 'All active and completed bookings, as of now', source: 'ledger balances', mode: 'rules' };
    },
  },
  deposits_held: {
    match: /deposit/i,
    run: async ({ q }) => {
      const [r] = await q<any>(`select coalesce(sum(deposit_held),0) h from booking_financials`);
      return { text: `Security deposits currently held: ${rupees(r.h)}. This is a liability owed back to customers, not revenue.`, range: 'As of now', source: 'ledger (deposits collected minus refunded)', mode: 'rules' };
    },
  },
  revenue_month: {
    match: /(revenue|income|earn|collection|collected|sales).*(month|this month)|monthly (revenue|income)|month.*(revenue|income)/i,
    ownerOnly: true,
    run: async ({ q, tz }) => {
      const t = today(tz); const from = t.slice(0, 8) + '01';
      const [r] = await q<any>(`select * from report_revenue($1,$2)`, [from, t]);
      return { text: `Rental revenue ${from} to ${t}:\n• Collected (cash/UPI/card received for rentals): ${rupees(r.rental_collected)}\n• Earned on completed rentals: ${rupees(r.earned_revenue)}\n• Deposits collected: ${rupees(r.deposits_collected)} and refunded: ${rupees(r.deposits_refunded)} (not revenue)\n• Expenses recorded: ${rupees(r.expenses)}`, range: `${from} to ${t}`, source: 'ledger and completed bookings', mode: 'rules' };
    },
  },
  revenue_today: {
    match: /(revenue|income|collected|collection|sales).*(today)|today.*(revenue|collected)/i,
    ownerOnly: true,
    run: async ({ q, tz }) => {
      const t = today(tz); const [r] = await q<any>(`select * from report_revenue($1,$1)`, [t]);
      return { text: `Today (${t}): rental collected ${rupees(r.rental_collected)}; deposits collected ${rupees(r.deposits_collected)} (not revenue); expenses ${rupees(r.expenses)}.`, range: t, source: 'ledger', mode: 'rules' };
    },
  },
  top_vehicles: {
    match: /(most|top|best|highest).*(revenue|vehicle|earn)|vehicle.*(revenue|profit)/i,
    ownerOnly: true,
    run: async ({ q, tz }) => {
      const t = today(tz); const from = t.slice(0, 8) + '01';
      const r = await q<any>(`select * from vehicle_pnl($1,$2) where revenue>0 order by revenue desc limit 5`, [from, t]);
      return { text: `Top vehicles by earned revenue (${from} to ${t}):\n` + list(r.map((v) => `${v.name}: ${rupees(v.revenue)} revenue, ${rupees(v.expenses)} expenses, profit ${rupees(v.profit)}`), 'No completed rentals in this period.'), range: `${from} to ${t}`, source: 'completed bookings and recorded expenses', mode: 'rules' };
    },
  },
  expiries: {
    match: /(expir|insurance|puc|document)/i,
    run: async ({ q, tz }) => {
      const r = await q<any>(`select v.name, d.doc_type, d.expires_on from vehicle_documents d join vehicles v on v.id=d.vehicle_id where d.expires_on is not null and d.expires_on <= current_date + 60 order by d.expires_on`);
      return { text: `Documents expired or expiring within 60 days:\n` + list(r.map((d) => `${d.name}: ${d.doc_type} ${new Date(d.expires_on) < new Date() ? 'EXPIRED' : 'expires'} ${dOnly(d.expires_on, tz)}`), 'None.'), range: 'Today to +60 days', source: 'vehicle documents', mode: 'rules' };
    },
  },
};

export const SUGGESTIONS = ['Which vehicles are available?', 'Which vehicles are rented today?', 'Which bookings are due tomorrow?', 'Which customers have outstanding payments?', 'How much rental revenue this month?', 'How much deposit money is held?', 'Which vehicles generated the most revenue?', 'Which vehicles have upcoming document expiries?'];

export async function answer(question: string, env: Env): Promise<Answer> {
  // order matters: more specific intents first
  const order = ['deposits_held', 'top_vehicles', 'revenue_month', 'revenue_today', 'expiries', 'outstanding', 'due_tomorrow', 'rented_today', 'available_vehicles'];
  for (const k of order) {
    const t = TOOLS[k];
    if (t.match.test(question)) {
      if (t.ownerOnly && env.role !== 'OWNER') return { text: 'Financial reports are available to the owner only.', range: '-', source: 'permissions', mode: 'rules' };
      return t.run(env);
    }
  }
  return { text: "I can't answer that from the verified data I'm allowed to read. Try one of the suggested questions. I never guess figures and I can't change bookings or payments.", range: '-', source: '-', mode: 'rules' };
}

export async function dailySummary(env: Env & { business: string }): Promise<string> {
  const { q, tz } = env; const t = today(tz);
  const [dash] = await q<any>(`select dashboard_summary() d`); const s = dash.d;
  const [r] = env.role === 'OWNER' ? await q<any>(`select * from report_revenue($1,$1)`, [t]) : [null];
  const od = await q<any>(`select v.name, c.full_name from bookings b join vehicles v on v.id=b.vehicle_id join customers c on c.id=b.customer_id where b.status='OVERDUE'`);
  return [`Daily summary for ${env.business} (${t})`,
    `Pickups today: ${s.pickups_today}. Returns due today: ${s.returns_today}. Rented now: ${s.rented}. Available: ${s.available}.`,
    `Overdue rentals: ${s.overdue}${od.length ? ' (' + od.map((o) => `${o.name}/${o.full_name}`).join(', ') + ')' : ''}.`,
    ...(r ? [`Payments collected today (cash in for rentals): ${rupees(r.rental_collected)}. This is collected cash, not calculated revenue. Deposits collected today: ${rupees(r.deposits_collected)} (not revenue).`] : []),
    `Outstanding balances: ${rupees(s.pending_balance)}. Deposits held: ${rupees(s.deposits_held)}.`,
    `Documents expiring within 30 days: ${s.expiring_documents}. Maintenance due within 14 days: ${s.maintenance_due}.`].join('\n');
}
