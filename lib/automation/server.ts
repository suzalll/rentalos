import { admin, withUser, isDemo, type Q } from '../db';
import { type Deps } from './runner';
import { getWaCreds } from '../whatsapp/service';
import { sendText } from '../whatsapp/meta';
import { loadAdsProvider } from '../ads/service';
import { syncAds } from '../ads/provider';
import { runPublisher } from '../social';
import { instagramProvider, facebookProvider } from '../social-adapters';
import { signedUrl } from '../storage';
import { decryptSecret } from '../secrets';
import { isConnected } from '../integrations/gate';
export const forceDry = () => isDemo || process.env.INTEGRATIONS_DRY_RUN === '1';
export function realDeps(): Deps {
  return { forceDry: forceDry(),
    ownerQ: async (biz, fn) => { const o = await admin((q) => q<any>(`select user_id from memberships where business_id=$1 and role='OWNER' limit 1`, [biz])); if (!o[0]) throw new Error('shop has no owner'); return withUser(o[0].user_id, fn); },
    whatsappSend: async (q, biz, phone, body) => { const c = await getWaCreds(q, biz); if (!c) return { ok: false, error: 'no credentials' }; return sendText(c, phone, body); },
    socialProviders: async (q, biz) => { const out: Record<string, any> = {};
      for (const [plat, prov] of [['INSTAGRAM', 'instagram'], ['FACEBOOK', 'facebook']] as const) { if (!(await isConnected(q, biz, prov))) continue; // not Connected: stays approved, nothing sent
        const r = await q<{ secret_enc: string }>(`select secret_enc from tenant_credentials where business_id=$1 and provider=$2`, [biz, prov]); if (!r[0]) continue; const c = JSON.parse(decryptSecret(r[0].secret_enc, biz, prov));
        out[plat] = plat === 'INSTAGRAM' ? instagramProvider(c, (p) => signedUrl(p)) : facebookProvider(c, (p) => signedUrl(p)); } return out; },
    publisher: (q, biz, p) => runPublisher(q, biz, p),
    adsSync: async (q, biz) => { const p = await loadAdsProvider(q, biz, 'META'); if (!p) return null; const to = new Date().toISOString().slice(0, 10); const from = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10); return syncAds(q, biz, p, from, to); },
  };
}
import { tickShop } from './schedule';
/** One scheduler pass over every shop. Called by the timer worker or by POST /api/automation/tick. */
export async function tick(now = new Date()) {
  return admin(async (q: Q) => { const shops = await q<{ id: string }>(`select id from businesses`); const out: any[] = [];
    for (const b of shops) { try { out.push({ shop: b.id, ...(await tickShop(q, b.id, now, realDeps())) }); } catch (e: any) { out.push({ shop: b.id, error: String(e?.message || e).slice(0, 200) }); } } // one shop failing never stops the others
    return out; });
}
