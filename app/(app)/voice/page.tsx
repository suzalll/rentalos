import { redirect } from 'next/navigation';
import { requireCtx, run } from '@/lib/auth';
import { act } from '@/lib/act';
import { integrationStates } from '@/lib/integration-state';
import { dt } from '@/lib/format';
import { Badge, Card, Empty, PageHeader, Stat, Table, Td } from '@/components/ui';
import { IntBadge, Notice, Section } from '@/components/ui2';
import { Flash } from '@/components/flash';
export const dynamic = 'force-dynamic';
async function save(fd: FormData) { 'use server';
  await act('/voice', 'Voice settings saved. Nothing is live until a provider is configured.', (q, ctx) => { if (ctx.role !== 'OWNER') throw new Error('FORBIDDEN: owner role required');
    return q(`update business_settings set voice_enabled=$1, voice_ring_seconds=$2, voice_recording_enabled=$3, voice_retention_days=$4, voice_disclosure=$5 where business_id=$6`,
      [fd.get('en') === 'on', Number(fd.get('ring')), fd.get('rec') === 'on', Number(fd.get('days')), String(fd.get('disc') || ''), ctx.business.id]); }); }
export default async function Voice({ searchParams }: { searchParams: Promise<any> }) {
  const sp = await searchParams; const ctx = await requireCtx(); if (ctx.role === 'STAFF') redirect('/?denied=owner'); const tz = ctx.business.timezone; const owner = ctx.role === 'OWNER';
  const now = new Date();
  const d = await run(ctx, async (q) => ({
    calls: await q<any>(`select * from call_logs order by started_at desc limit 100`),
    s: (await q<any>(`select voice_enabled, voice_ring_seconds, voice_recording_enabled, voice_retention_days, voice_disclosure from business_settings limit 1`))[0],
    usage: await q<any>(`select voice_usage($1,$2) u`, [now.getFullYear(), now.getMonth() + 1]).then((r) => r[0]?.u).catch(() => null),
    st: await integrationStates(q, owner) }));
  const missed = d.calls.filter((c: any) => c.outcome === 'MISSED').length, transferred = d.calls.filter((c: any) => c.outcome === 'AI_TRANSFERRED').length;
  return (<><Flash sp={sp} /><PageHeader title="Voice centre" sub="Call log, routing and recording consent" actions={<IntBadge s={d.st.voice} />} />
    <Notice>Voice provider is a <b>fake adapter</b>, not live-tested. Entries below are real rows in your call log; none come from a live phone line yet. Outcome names such as AI_HANDLED are the schema's labels for a future provider.</Notice>
    <div className="mb-5 grid grid-cols-2 gap-2 md:grid-cols-4"><Stat label="Calls logged" value={d.calls.length} /><Stat label="Missed" value={missed} tone={missed ? 'amber' : undefined} /><Stat label="Handed to a person" value={transferred} />
      <Stat label="Recordings with consent" value={d.calls.filter((c: any) => c.recording_url && c.recording_consent).length} /></div>
    <Section title="Call log">{d.calls.length === 0 ? <Empty title="No calls recorded" hint="Calls appear here once a voice provider posts them." /> :
      <Table head={['When', 'From', 'Outcome', 'Duration', 'Recording', 'Summary']}>{d.calls.map((c: any) => (<tr key={c.id}><Td>{dt(c.started_at, tz)}</Td><Td>{c.from_phone ?? '-'}</Td><Td><Badge s={c.outcome} tone={c.outcome === 'MISSED' ? 'red' : c.outcome === 'AI_TRANSFERRED' ? 'amber' : 'gray'} /></Td><Td>{c.duration_s}s</Td>
        <Td>{c.recording_url ? (c.recording_consent ? <Badge s="CONSENT GIVEN" tone="green" /> : <Badge s="NO CONSENT" tone="red" />) : 'None'}{c.recording_expires_at && <div className="text-[11px] text-slate-500">deletes {dt(c.recording_expires_at, tz)}</div>}</Td><Td className="max-w-[280px]">{c.summary ?? '-'}</Td></tr>))}</Table>}</Section>
    <Section title="Routing and recording settings" hint={owner ? 'Owner only' : 'View only. The owner changes these.'}>
      <Card><form action={save} className="grid gap-3 md:grid-cols-2">
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="en" defaultChecked={d.s.voice_enabled} disabled={!owner} /> Voice answering enabled</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="rec" defaultChecked={d.s.voice_recording_enabled} disabled={!owner} /> Record calls (only with caller consent)</label>
        <label className="text-sm">Ring the shop first for (seconds)<input name="ring" type="number" min={5} max={60} defaultValue={d.s.voice_ring_seconds} disabled={!owner} className="inp" /></label>
        <label className="text-sm">Keep recordings (days)<input name="days" type="number" min={1} max={365} defaultValue={d.s.voice_retention_days} disabled={!owner} className="inp" /></label>
        <label className="text-sm md:col-span-2">Disclosure played to callers<textarea name="disc" defaultValue={d.s.voice_disclosure} disabled={!owner} rows={2} className="inp" /></label>
        {owner && <button className="btn w-fit">Save settings</button>}</form></Card></Section>
    {d.usage && <Section title="This month's usage"><Card><pre className="whitespace-pre-wrap text-xs text-slate-600">{JSON.stringify(d.usage, null, 1)}</pre></Card></Section>}</>);
}
