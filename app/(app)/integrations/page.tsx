import { requireOwner, run } from '@/lib/auth';
import { act } from '@/lib/act';
import { guard } from '@/lib/actions';
import Link from 'next/link';
import { integrationRows, PROVIDERS } from '@/lib/integration-state';
import { Badge, Card, PageHeader, Table, Td } from '@/components/ui';
import { IntBadge, Notice, Section, ActBtn } from '@/components/ui2';
import { JOBS, enqueue, runDue } from '@/lib/automation/runner';
import { realDeps, forceDry } from '@/lib/automation/server';
import { admin } from '@/lib/db';
import { Flash } from '@/components/flash';
export const dynamic = 'force-dynamic';
async function role(fd: FormData) { 'use server'; await act('/integrations', 'Role updated.', (q) => q(`select set_member_role($1,$2)`, [String(fd.get('u')), String(fd.get('r'))])); }
async function remove(fd: FormData) { 'use server'; await act('/integrations', 'Member removed.', (q) => q(`select remove_member($1)`, [String(fd.get('u'))])); }
async function setMode(fd: FormData) { 'use server'; const j = String(fd.get('job')); const def = JOBS.find((x) => x.key === j); const live = fd.get('mode') === 'LIVE';
  await act('/integrations', live ? 'Live mode on. Each run still needs your approval.' : 'Set to dry run.', (q) => q(`select automation_set($1,true,$2,$3)`, [j, live ? 'LIVE' : 'DRY_RUN', def?.external ? def.provider ?? null : null])); }
async function decide(fd: FormData) { 'use server'; const ok = fd.get('ok') === '1'; await act('/integrations', ok ? 'Approved. It runs on the next tick.' : 'Rejected.', (q) => q(`select automation_decide($1,$2)`, [String(fd.get('id')), ok])); }
async function runNow(fd: FormData) { 'use server'; const j = String(fd.get('job')); const ctx = await requireOwner();
  return guard('/integrations', async () => { // not inside the user transaction: the runner opens its own connections
    const r: any = await admin(async (aq) => { const e = await enqueue(aq, ctx.business.id, j, `manual:${Date.now()}`); if (e.status === 'SKIPPED') return { status: 'skipped (disabled)' }; if (e.status === 'PENDING_APPROVAL') return { status: 'waiting for your approval' }; const out = await runDue(aq, ctx.business.id, realDeps()); return out.find((x: any) => x.job === j) ?? { status: e.status }; });
    return `Ran ${j}: ${r.status}.`; }); }
export default async function Integrations({ searchParams }: { searchParams: Promise<any> }) {
  const sp = await searchParams; const ctx = await requireOwner();
  const d = await run(ctx, async (q) => ({ rows: await integrationRows(q), team: await q<any>(`select user_id, full_name, role from memberships order by role, full_name`),
    set: await q<any>(`select job_key, enabled, mode from automation_settings`), last: await q<any>(`select distinct on (job_key) job_key, status, mode, finished_at, error, log from automation_runs order by job_key, created_at desc`), wait: await q<any>(`select id, job_key, created_at from automation_runs where status='PENDING_APPROVAL' order by created_at`), alerts: await q<any>(`select job_key, message, created_at from automation_alerts where not acknowledged order by created_at desc limit 5`) }));
  return (<><Flash sp={sp} /><PageHeader title="Integrations and team" />
    <Notice>Connected appears only after a read-only check passes against the real provider. Configured means saved but not verified. In demo and dry-run environments nothing can show Connected. Keys are encrypted per shop and are never shown again.</Notice>
    <Section title="Integrations"><Table head={['Integration', 'State', 'Last check', '']}>{PROVIDERS.map((p) => { const r = d.rows[p.key]; return <tr key={p.key}><Td>{p.name}</Td><Td><IntBadge s={r?.status ?? 'NOT CONFIGURED'} /></Td><Td className="max-w-[320px] text-slate-600">{r?.detail ?? p.note}</Td><Td><Link className="btn btn-ghost btn-sm" href={`/integrations/${p.key}`}>Configure</Link></Td></tr>; })}</Table></Section>
    <Section title="Automation jobs" hint={forceDry() ? 'This environment is dry-run only. Live mode cannot run here.' : 'Jobs that touch the outside world stay in dry run until you switch them to live, the provider is Connected, and you approve each run.'}>
      {d.alerts.length > 0 && <Notice>{d.alerts.map((a: any) => a.message).join(' | ')}</Notice>}
      {d.wait.length > 0 && <Table head={['Waiting for your approval', '']}>{d.wait.map((w: any) => <tr key={w.id}><Td>{JOBS.find((j) => j.key === w.job_key)?.title ?? w.job_key}</Td><Td><ActBtn action={decide} fields={{ id: w.id, ok: '1' }} label="Approve" /> <ActBtn action={decide} fields={{ id: w.id, ok: '0' }} label="Reject" ghost danger /></Td></tr>)}</Table>}
      <Table head={['Job', 'Effect', 'Mode', 'Last run', '']}>{JOBS.map((j) => { const st = d.set.find((x: any) => x.job_key === j.key); const l = d.last.find((x: any) => x.job_key === j.key); const mode = st?.mode ?? 'DRY_RUN';
        return <tr key={j.key}><Td>{j.title}</Td><Td className="text-slate-600">{j.external ? 'Outside world (gated)' : 'Internal drafts only'}</Td>
          <Td>{j.external ? <form action={setMode} className="flex gap-2"><input type="hidden" name="job" value={j.key} /><select name="mode" aria-label={`Mode for ${j.title}`} defaultValue={mode} className="inp w-40"><option value="DRY_RUN">Dry run</option><option value="LIVE">Live</option></select><button className="btn btn-ghost btn-sm">Save</button></form> : <Badge s="Internal" tone="slate" />}</Td>
          <Td className="max-w-[260px] text-slate-600">{l ? `${l.status}${l.mode === 'DRY_RUN' && j.external ? ' (dry run)' : ''}${l.error ? ': ' + l.error : ''}` : 'Never run'}</Td>
          <Td><ActBtn action={runNow} fields={{ job: j.key }} label={j.external ? 'Dry run now' : 'Run now'} ghost /></Td></tr>; })}</Table></Section>
    <Section title="Staff permissions" hint="Owner: everything. Manager: approvals, WhatsApp, voice, no profit or settings. Staff: bookings, customers, WhatsApp inbox, no financial reports.">
      <Table head={['Name', 'Role', '']}>{d.team.map((t: any) => <tr key={t.user_id}><Td>{t.full_name}</Td><Td>{t.role === 'OWNER' ? <Badge s="OWNER" tone="blue" /> : <form action={role} className="flex gap-2"><input type="hidden" name="u" value={t.user_id} /><select name="r" aria-label={`Role for ${t.full_name}`} defaultValue={t.role} className="inp w-40"><option>STAFF</option><option>MANAGER</option></select><button className="btn btn-ghost btn-sm">Save</button></form>}</Td>
        <Td>{t.role !== 'OWNER' && <ActBtn action={remove} fields={{ u: t.user_id }} label="Remove" ghost danger />}</Td></tr>)}</Table></Section></>);
}
