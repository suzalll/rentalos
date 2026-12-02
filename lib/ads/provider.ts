// Ads connectors. Interface + Meta Marketing API insights adapter (read-only) + fake for tests. NOT live-tested: no ad account exists.
// Google Ads is an interface slot only (needs a developer token and OAuth app); it reports PENDING_CONFIG.
import type { Q } from '../db';
export type CampaignRow = { external_id: string; name: string; status: 'ACTIVE' | 'PAUSED' | 'ENDED'; daily_budget_paise: number; utm_campaign: string };
export type MetricRow = { external_id: string; day: string; spend_paise: number; impressions: number; clicks: number; platform_leads: number };
export interface AdsProvider { platform: 'META' | 'GOOGLE'; fetch(from: string, to: string): Promise<{ campaigns: CampaignRow[]; metrics: MetricRow[] }> }

const toPaise = (v: string | number) => Math.round(Number(v) * 100); // account currency assumed INR; owner confirms when connecting
export function metaProvider(c: { access_token: string; ad_account_id: string }, f: typeof fetch = fetch): AdsProvider {
  const base = 'https://graph.facebook.com/v19.0';
  const get = async (path: string, params: Record<string, string>) => {
    const u = new URL(base + path); Object.entries({ ...params, access_token: c.access_token }).forEach(([k, v]) => u.searchParams.set(k, v));
    const r = await f(u.toString()); if (!r.ok) throw new Error('META_ADS_HTTP_' + r.status); return r.json() as Promise<any>;
  };
  return { platform: 'META', async fetch(from, to) {
    const cs = await get(`/act_${c.ad_account_id}/campaigns`, { fields: 'id,name,status,daily_budget', limit: '200' });
    const campaigns: CampaignRow[] = (cs.data || []).map((x: any) => ({ external_id: x.id, name: x.name, status: x.status === 'ACTIVE' ? 'ACTIVE' : x.status === 'PAUSED' ? 'PAUSED' : 'ENDED',
      daily_budget_paise: x.daily_budget ? Number(x.daily_budget) : 0, utm_campaign: String(x.name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') }));
    const ins = await get(`/act_${c.ad_account_id}/insights`, { level: 'campaign', time_increment: '1', fields: 'campaign_id,spend,impressions,clicks,actions', time_range: JSON.stringify({ since: from, until: to }), limit: '500' });
    const metrics: MetricRow[] = (ins.data || []).map((x: any) => ({ external_id: x.campaign_id, day: x.date_start, spend_paise: toPaise(x.spend || 0), impressions: Number(x.impressions || 0), clicks: Number(x.clicks || 0),
      platform_leads: Number((x.actions || []).find((a: any) => a.action_type === 'lead')?.value || 0) }));
    return { campaigns, metrics };
  } };
}
export function googleProvider(): AdsProvider { return { platform: 'GOOGLE', async fetch() { throw new Error('PENDING_CONFIG: Google Ads needs a developer token and OAuth app'); } }; }

/** Pull campaigns + metrics from a provider into the database. Read-only toward the ad platform. */
export async function syncAds(q: Q, bizId: string, p: AdsProvider, from: string, to: string) {
  const { campaigns, metrics } = await p.fetch(from, to); const ids = new Map<string, string>();
  for (const c of campaigns) ids.set(c.external_id, (await q<any>(`select ads_upsert_campaign($1,$2,$3,$4,$5,$6,$7) id`, [bizId, p.platform, c.external_id, c.name, c.utm_campaign, c.status, c.daily_budget_paise]))[0].id);
  let n = 0; for (const m of metrics) { const id = ids.get(m.external_id); if (!id) continue; await q(`select ads_ingest_metrics($1,$2,$3,$4,$5,$6,$7)`, [bizId, id, m.day, m.spend_paise, m.impressions, m.clicks, m.platform_leads]); n++; }
  return { campaigns: campaigns.length, metric_rows: n };
}
