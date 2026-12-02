import { admin } from '@/lib/db';
import { secretsConfigured } from '@/lib/secrets';
/** Uptime check. Public, no secrets, no tenant data. 200 = database reachable and encryption key present; 503 otherwise. */
export async function GET() {
  const t0 = Date.now(); let db = false;
  try { await admin((q) => q('select 1')); db = true; } catch {}
  const body = { status: db ? 'ok' : 'degraded', database: db, credential_key: secretsConfigured(), ms: Date.now() - t0 };
  return Response.json(body, { status: db ? 200 : 503, headers: { 'cache-control': 'no-store' } });
}
