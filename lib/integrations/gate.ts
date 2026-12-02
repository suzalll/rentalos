import type { Q } from '../db';
/** Outbound actions (sending, charging, publishing, ad sync) run only when the owner's connection test passed. Saved-but-untested credentials do nothing. */
export async function isConnected(q: Q, biz: string, provider: string): Promise<boolean> {
  const r = await q<{ status: string }>(`select status from integration_status where business_id=$1 and provider=$2`, [biz, provider]);
  return r[0]?.status === 'CONNECTED';
}
