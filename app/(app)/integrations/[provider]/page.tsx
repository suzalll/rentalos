import { notFound } from 'next/navigation';
import Link from 'next/link';
import { requireOwner, run } from '@/lib/auth';
import { guard } from '@/lib/actions';
import { admin, isDemo } from '@/lib/db';
import { integrationRows } from '@/lib/integration-state';
import { providerDef } from '@/lib/integrations/registry';
import { saveCredentials, runTest, disconnect } from '@/lib/integrations/service';
import { secretsConfigured } from '@/lib/secrets';
import { dt } from '@/lib/format';
import { Card, Field, PageHeader } from '@/components/ui';
import { IntBadge, Notice } from '@/components/ui2';
import { Flash } from '@/components/flash';
export const dynamic = 'force-dynamic';
// Live read-only checks only run outside demo mode. Demo and local environments never call real providers.
const LIVE = !isDemo && process.env.INTEGRATIONS_DRY_RUN !== '1';

async function save(fd: FormData) { 'use server'; const ctx = await requireOwner(); const provider = String(fd.get('provider')); const back = `/integrations/${provider}`;
  const values: Record<string, string> = {}; for (const f of providerDef(provider)?.fields ?? []) values[f.key] = String(fd.get(f.key) ?? '');
  await guard(back, async () => { const r = await admin((q) => saveCredentials(q, ctx.business.id, provider, values)); if (!r.ok) throw new Error('VALIDATION: ' + (r.errors ? Object.entries(r.errors).map(([k, v]) => `${k}: ${v}`).join('; ') : r.message)); return r.message; }); }
async function test(fd: FormData) { 'use server'; const ctx = await requireOwner(); const provider = String(fd.get('provider'));
  await guard(`/integrations/${provider}`, async () => { const r = await admin((q) => runTest(q, ctx.business.id, provider, LIVE)); return r.detail; }); }
async function remove(fd: FormData) { 'use server'; const ctx = await requireOwner(); const provider = String(fd.get('provider'));
  await guard(`/integrations/${provider}`, async () => { await admin((q) => disconnect(q, ctx.business.id, provider)); return 'Disconnected. Credentials deleted.'; }); }

export default async function ProviderPage({ params, searchParams }: { params: Promise<{ provider: string }>; searchParams: Promise<any> }) {
  const { provider } = await params; const sp = await searchParams; const def = providerDef(provider); if (!def) notFound();
  const ctx = await requireOwner();
  const row = (await run(ctx, (q) => integrationRows(q)))[provider];
  const status = row?.status ?? 'NOT CONFIGURED';
  return (<><Flash sp={sp} /><PageHeader title={def.name} sub="Credentials are encrypted on the server for this shop only" actions={<IntBadge s={status} />} />
    <p className="mb-3 text-sm"><Link className="text-brand" href="/integrations">Back to integrations</Link></p>
    {!secretsConfigured() && <Notice>This server has no CREDENTIAL_KEY, so saving is disabled. Set it in the server environment first.</Notice>}
    {!LIVE && <Notice tone="slate">This environment is a demo or dry run. The test checks format only and never contacts the provider, so nothing can show Connected here.</Notice>}
    <Notice tone="slate">{def.note} {row?.detail && <>Last result: {row.detail}{row.tested_at && ` (${dt(row.tested_at, ctx.business.timezone)})`}</>}</Notice>
    <Card><form action={save} className="grid gap-3 md:grid-cols-2"><input type="hidden" name="provider" value={provider} />
      {def.fields.map((f) => <Field key={f.key} label={f.label} hint={f.help}><input name={f.key} type={f.secret ? 'password' : 'text'} autoComplete="off" spellCheck={false} className="inp" placeholder={row?.has_credentials ? 'Saved. Leave blank to keep.' : ''} /></Field>)}
      <div className="md:col-span-2"><button className="btn">Save credentials</button></div></form>
      {row?.hint && <p className="mt-3 text-xs text-slate-500">Saved (masked): {row.hint}</p>}</Card>
    <div className="mt-4 flex flex-wrap gap-2">
      <form action={test}><input type="hidden" name="provider" value={provider} /><button className="btn btn-ghost" disabled={!row?.has_credentials}>{status === 'CONNECTED' ? 'Re-test connection' : 'Test connection'}</button></form>
      <form action={remove}><input type="hidden" name="provider" value={provider} /><button className="btn btn-ghost btn-danger" disabled={!row?.has_credentials}>Disconnect and delete credentials</button></form></div></>);
}
