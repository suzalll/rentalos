// Social publishing. Provider interface + fake for tests. Real adapters (Instagram/Facebook Graph API, Google Business Profile API) need an approved app and owner OAuth: PENDING_CONFIG, NOT live-tested.
import type { Q } from './db';
export type OutPost = { id: string; caption: string; media_paths: string[] };
export interface SocialProvider { platform: string; publish(p: OutPost): Promise<{ external_id: string }> }
/** Publishes only what the database returns as approved and due. Failures are recorded, never retried silently. */
export async function runPublisher(q: Q, bizId: string, providers: Record<string, SocialProvider | undefined>) {
  const due = await q<any>(`select p.*, a.platform from social_due($1) p join social_accounts a on a.id = p.account_id`, [bizId]);
  let published = 0, failed = 0;
  for (const p of due) {
    const prov = providers[p.platform];
    if (!prov) continue; // not configured: stays approved, nothing sent
    try { const r = await prov.publish({ id: p.id, caption: p.caption, media_paths: p.media_paths }); await q(`select social_mark_result($1,$2,true,$3,null)`, [bizId, p.id, r.external_id]); published++; }
    catch (e: any) { await q(`select social_mark_result($1,$2,false,null,$3)`, [bizId, p.id, String(e?.message || e)]); failed++; }
  }
  return { published, failed };
}
