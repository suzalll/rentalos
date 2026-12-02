import type { Q } from '../db';
import { decryptSecret } from '../secrets';
import { isConnected } from '../integrations/gate';
import { metaProvider, type AdsProvider } from './provider';
export async function loadAdsProvider(q: Q, bizId: string, platform: 'META' | 'GOOGLE', f: typeof fetch = fetch): Promise<AdsProvider | null> {
  if (platform === 'GOOGLE' || !(await isConnected(q, bizId, 'meta_ads'))) return null;
  const r = await q<{ secret_enc: string }>(`select secret_enc from tenant_credentials where business_id=$1 and provider='meta_ads'`, [bizId]);
  if (!r.length) return null;
  const c = JSON.parse(decryptSecret(r[0].secret_enc, bizId, 'meta_ads'));
  return c.access_token && c.ad_account_id ? metaProvider(c, f) : null;
}
