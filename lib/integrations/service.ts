import type { Q } from '../db';
import { encryptSecret, decryptSecret, secretsConfigured } from '../secrets';
import { buildHint, providerDef, testConnection, validateCreds, type TestResult } from './registry';
/** Server side only. Callers must already have verified the user is the shop owner. Secrets never leave this file in a return value. */
export type SaveResult = { ok: boolean; errors?: Record<string, string>; message: string };
const setStatus = (q: Q, biz: string, provider: string, status: string, detail: string | null, tested = false) =>
  q(`insert into integration_status(business_id, provider, status, detail, tested_at) values ($1,$2,$3,$4, case when $5 then now() end)
     on conflict (business_id, provider) do update set status=$3, detail=$4, tested_at = case when $5 then now() else integration_status.tested_at end, updated_at=now()`, [biz, provider, status, detail, tested]);
export async function saveCredentials(q: Q, biz: string, provider: string, values: Record<string, string>, keep: Record<string, string> = {}): Promise<SaveResult> {
  if (!providerDef(provider)) return { ok: false, message: 'Unknown provider' };
  if (!secretsConfigured()) return { ok: false, message: 'Saving is disabled: the server has no CREDENTIAL_KEY.' };
  const merged: Record<string, string> = {};
  // blank secret fields keep the stored value (masked fields are never sent back to the browser)
  let old: Record<string, string> = {}; const cur = await q<{ secret_enc: string }>(`select secret_enc from tenant_credentials where business_id=$1 and provider=$2`, [biz, provider]);
  if (cur[0]) { try { old = JSON.parse(decryptSecret(cur[0].secret_enc, biz, provider)); } catch { old = {}; } }
  for (const f of providerDef(provider)!.fields) merged[f.key] = (values[f.key] ?? '').trim() || old[f.key] || '';
  const errors = validateCreds(provider, merged); if (Object.keys(errors).length) return { ok: false, errors, message: 'Fix the highlighted fields.' };
  const enc = encryptSecret(JSON.stringify(merged), biz, provider);
  await q(`insert into tenant_credentials(business_id, provider, secret_enc, hint) values ($1,$2,$3,$4) on conflict (business_id, provider) do update set secret_enc=$3, hint=$4, updated_at=now()`, [biz, provider, enc, buildHint(provider, merged)]);
  await setStatus(q, biz, provider, 'CONFIGURED', 'Saved. Not tested yet.');
  return { ok: true, message: 'Saved and encrypted. Run the connection test next.' };
}
export async function runTest(q: Q, biz: string, provider: string, live: boolean, f?: typeof fetch): Promise<TestResult> {
  const cur = await q<{ secret_enc: string }>(`select secret_enc from tenant_credentials where business_id=$1 and provider=$2`, [biz, provider]);
  if (!cur[0]) return { ok: false, detail: 'Nothing saved to test.', kind: 'UNSUPPORTED' };
  await setStatus(q, biz, provider, 'TESTING', 'Testing...');
  let creds: Record<string, string>; try { creds = JSON.parse(decryptSecret(cur[0].secret_enc, biz, provider)); } catch { await setStatus(q, biz, provider, 'FAILED', 'Saved credentials could not be read. Enter them again.', true); return { ok: false, detail: 'Saved credentials could not be read.', kind: 'UNSUPPORTED' }; }
  const r = await testConnection(provider, creds, { live, f });
  await setStatus(q, biz, provider, r.ok ? 'CONNECTED' : r.kind === 'LIVE' ? 'FAILED' : 'CONFIGURED', r.detail, true);
  return r;
}
export async function disconnect(q: Q, biz: string, provider: string) {
  await q(`delete from tenant_credentials where business_id=$1 and provider=$2`, [biz, provider]);
  await setStatus(q, biz, provider, 'DISCONNECTED', 'Credentials removed. Nothing will run for this provider.');
}
