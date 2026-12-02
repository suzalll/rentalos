import type { Q } from './db';
import { REGISTRY } from './integrations/registry';
// Honest integration states from integration_status. CONNECTED only ever comes from a passed read-only live check.
export type IntState = 'NOT CONFIGURED' | 'CONFIGURED' | 'TESTING' | 'CONNECTED' | 'FAILED' | 'DISCONNECTED' | 'OWNER ONLY';
export const PROVIDERS: { key: string; name: string; note: string }[] = [
  ...REGISTRY.map((p) => ({ key: p.key, name: p.name, note: p.note })),
];
export type IntRow = { provider: string; status: IntState; detail: string | null; tested_at: string | null; hint: string | null; has_credentials: boolean };
export async function integrationRows(q: Q): Promise<Record<string, IntRow>> {
  const out: Record<string, IntRow> = {};
  for (const r of await q<any>(`select * from integration_overview()`)) out[r.provider] = { ...r, status: String(r.status).replace(/_/g, ' ') as IntState };
  return out;
}
export async function integrationStates(q: Q, owner: boolean): Promise<Record<string, IntState>> {
  const out: Record<string, IntState> = {};
  const all = [...PROVIDERS.map((p) => p.key), 'google_business'];
  if (!owner) { for (const k of all) out[k] = 'OWNER ONLY'; return out; }
  const rows = await integrationRows(q);
  for (const k of all) out[k] = rows[k]?.status ?? 'NOT CONFIGURED';
  return out;
}
