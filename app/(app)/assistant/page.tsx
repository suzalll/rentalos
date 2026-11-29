import { requireCtx, run } from '@/lib/auth';
import { answer, dailySummary, SUGGESTIONS } from '@/lib/assistant';
import { Card, PageHeader, Badge } from '@/components/ui';
import { Submit } from '@/components/client';
import { integrationStatus } from '@/lib/integrations';

export default async function Assistant({ searchParams }: { searchParams: Promise<{ q?: string; summary?: string }> }) {
  const sp = await searchParams; const ctx = await requireCtx();
  const llm = integrationStatus().find((i) => i.name.startsWith('AI'))!;
  const res = sp.q ? await run(ctx, (q) => answer(sp.q!.slice(0, 300), { q, tz: ctx.business.timezone, role: ctx.role })) : null;
  const summary = sp.summary ? await run(ctx, (q) => dailySummary({ q, tz: ctx.business.timezone, role: ctx.role, business: ctx.business.display_name })) : null;
  return (<><PageHeader title="AI Assistant" sub="Answers come only from your verified business data. It is read-only." actions={<Badge s={llm.state} tone="amber" />} />
    <div className="grid gap-4 lg:grid-cols-3"><Card className="lg:col-span-2">
      <form className="flex gap-2"><input name="q" defaultValue={sp.q} placeholder="Ask about vehicles, bookings, payments…" className="inp" aria-label="Question" required maxLength={300} /><Submit>Ask</Submit></form>
      <div className="mt-3 flex flex-wrap gap-2">{SUGGESTIONS.map((s) => <a key={s} href={`/assistant?q=${encodeURIComponent(s)}`} className="rounded-full bg-slate-100 px-3 py-1.5 text-xs text-slate-700 hover:bg-slate-200">{s}</a>)}</div>
      {res && <div className="mt-4 rounded-xl bg-slate-50 p-4 text-sm"><div className="whitespace-pre-line">{res.text}</div><div className="mt-3 border-t pt-2 text-xs text-slate-500">Date range: {res.range} · Source: {res.source} · Mode: {res.mode === 'rules' ? 'built-in (no AI key)' : 'AI'}</div></div>}
    </Card>
    <Card><h3 className="mb-2 font-semibold">Daily business summary</h3><p className="mb-3 text-sm text-slate-600">Generated from today's real records.</p><a href="/assistant?summary=1" className="btn btn-ghost btn-sm">Generate today's summary</a>
      {summary && <pre className="mt-3 whitespace-pre-wrap rounded-xl bg-slate-50 p-3 text-xs">{summary}</pre>}</Card></div>
    <p className="mt-4 text-xs text-slate-500">The assistant uses fixed read-only queries. It cannot edit bookings or financial records, and it states when it cannot answer.</p></>);
}
