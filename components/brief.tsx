import Link from 'next/link';
import { rupees } from '@/lib/format';
import { Card } from './ui';
const LINKS: Record<string, string> = { overdue: '/bookings?status=OVERDUE', unanswered: '/enquiries', pending_paise: '/payments?tab=pending', idle: '/promotions' };
/** Daily brief from the database function daily_brief(). Owners get money figures; staff and managers never receive them from the function. */
export function BriefPanel({ b, owner }: { b: any; owner: boolean }) {
  const kpi = (l: string, v: React.ReactNode, href?: string, warn?: boolean) => { const i = <div className={`rounded-xl p-3 ring-1 ${warn ? 'bg-amber-50 ring-amber-200' : 'bg-white ring-slate-200'}`}><div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">{l}</div><div className="text-xl font-bold">{v}</div></div>; return href ? <Link key={l} href={href} className="tap">{i}</Link> : <div key={l}>{i}</div>; };
  const recs: any[] = b.recommendations ?? [];
  return (
    <section aria-label="Daily brief" className="mb-5">
      <div className="mb-2 flex items-baseline justify-between"><h2 className="text-base font-semibold tracking-tight">Daily brief</h2><span className="text-xs text-slate-500">{b.date} · computed from your own records</span></div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {kpi('Pickups today', b.pickups_today, '/inspections')}{kpi('Returns today', b.returns_today, '/inspections')}
        {kpi('Fleet utilisation (30d)', `${b.utilisation_30d_pct}%`)}{kpi('Awaiting approval', b.awaiting_approval, '/approvals', b.awaiting_approval > 0)}
        {kpi('Overdue', b.overdue, '/bookings?status=OVERDUE', b.overdue > 0)}{kpi('Unanswered enquiries', b.unanswered_enquiries, '/enquiries', b.unanswered_enquiries > 0)}
        {owner && b.revenue_30d_paise != null && kpi('Revenue (30d)', rupees(b.revenue_30d_paise), '/payments?tab=reports')}
        {owner && b.expected_collections_paise != null && kpi('Expected collections', rupees(b.expected_collections_paise), '/payments?tab=pending')}
      </div>
      {recs.length > 0 && <Card className="mt-3"><div className="mb-1 text-sm font-semibold">Recommendations <span className="font-normal text-slate-500">(rules-based, from your data)</span></div>
        <ul className="space-y-2">{recs.map((r, i) => { const key = Object.keys(r.data ?? {}).find((k) => LINKS[k]); return (
          <li key={i} className="rounded-lg bg-slate-50 p-2 text-sm"><div className="font-medium">{key ? <Link className="text-brand" href={LINKS[key]}>{r.action}</Link> : r.action}</div><div className="text-xs text-slate-600">{r.why}</div>
            {r.expected_impact_paise != null && <div className="text-xs text-slate-600">Possible impact: {rupees(r.expected_impact_paise)}</div>}{r.risks && <div className="text-xs text-slate-500">Risk: {r.risks}</div>}</li>); })}</ul></Card>}
    </section>);
}
