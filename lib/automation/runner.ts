import type { Q } from '../db';
import { isConnected } from '../integrations/gate';
/** Job runner. Tenant isolated (every call takes one shop id), idempotent per (shop, job, key), retried with backoff, logged, alerts the owner on final failure.
 *  Jobs with outside effects (WhatsApp, social, ad sync) run DRY by default. They go live only when the owner set LIVE, the provider is CONNECTED, and the owner approved that run. */
export type Deps = {
  ownerQ: <R>(biz: string, fn: (q: Q) => Promise<R>) => Promise<R>; // runs fn as the shop owner so existing owner-only functions apply unchanged
  fetch?: typeof fetch;
  forceDry?: boolean; // demo or INTEGRATIONS_DRY_RUN: nothing external can run, whatever the settings say
  whatsappSend?: (q: Q, biz: string, phone: string, body: string) => Promise<{ ok: boolean; error?: string }>;
  socialProviders?: (q: Q, biz: string) => Promise<Record<string, any>>;
  adsSync?: (q: Q, biz: string) => Promise<{ campaigns: number; metric_rows: number } | null>;
  publisher?: (q: Q, biz: string, providers: Record<string, any>) => Promise<{ published: number; failed: number }>;
};
type Ctx = { q: Q; biz: string; live: boolean; deps: Deps; log: (m: string) => void };
export type JobDef = { key: string; title: string; external: boolean; provider?: string; run: (c: Ctx) => Promise<any> };
const n = async (q: Q, sql: string, p: any[]) => Number((await q<any>(sql, p))[0].c);
export const JOBS: JobDef[] = [
  { key: 'daily_brief', title: 'Daily brief', external: false, run: async (c) => { const b = await c.deps.ownerQ(c.biz, (oq) => oq<any>(`select daily_brief() b`)); c.log('brief computed, stored nowhere external'); return { recommendations: (b[0].b.recommendations ?? []).length }; } },
  { key: 'booking_reminders', title: 'Booking reminders (queue only)', external: false, run: async (c) => {
    // writes reminder rows as PENDING. Sending is a separate gated job.
    const out: Record<string, number> = {}; for (const t of ['PICKUP_REMINDER', 'RETURN_REMINDER', 'OVERDUE_ALERT', 'PENDING_PAYMENT']) out[t] = Number((await c.q<any>(`select generate_notifications($1,$2) n`, [c.biz, t]))[0].n); return out; } },
  { key: 'whatsapp_followups', title: 'WhatsApp follow-ups (approved queue)', external: true, provider: 'whatsapp', run: async (c) => {
    const rows = await c.q<any>(`select id, phone, body from outreach_queue where business_id=$1 and status='APPROVED' order by created_at limit 50`, [c.biz]);
    if (!c.live) return { would_send: rows.length, sent: 0 };
    if (!c.deps.whatsappSend) throw new Error('no sender configured');
    let sent = 0, failed = 0; for (const r of rows) { const d = await c.deps.whatsappSend(c.q, c.biz, r.phone, r.body); if (d.ok) { await c.q(`update outreach_queue set status='SENT' where id=$1 and business_id=$2 and status='APPROVED'`, [r.id, c.biz]); sent++; } else { failed++; c.log(`send failed for ${r.id}: ${d.error}`); } }
    if (failed && !sent) throw new Error(`all ${failed} sends failed`); return { sent, failed }; } },
  { key: 'retention_referral', title: 'Retention and referral candidates', external: false, run: async (c) => ({ generated: await c.deps.ownerQ(c.biz, (oq) => oq<any>(`select retention_generate() r`)).then((r) => r[0].r) }) },
  { key: 'promotion_schedule', title: 'Promotion suggestions and end dates', external: false, run: async (c) => {
    const ended = await c.q<any>(`update promotions set status='ENDED' where business_id=$1 and status='APPROVED' and to_date < current_date returning id`, [c.biz]);
    const made = await c.deps.ownerQ(c.biz, (oq) => oq<any>(`select promo_suggest() n`)); return { ended: ended.length, proposed: Number(made[0].n) }; } },
  { key: 'social_publish', title: 'Social publishing (approved posts)', external: true, provider: 'instagram', run: async (c) => {
    const due = await n(c.q, `select count(*)::int c from social_due($1)`, [c.biz]);
    if (!c.live) return { would_publish: due, published: 0 };
    if (!c.deps.socialProviders || !c.deps.publisher) throw new Error('no publisher configured');
    const provs = await c.deps.socialProviders(c.q, c.biz); return c.deps.publisher(c.q, c.biz, provs); } },
  { key: 'ad_sync_report', title: 'Ad sync and attribution report', external: true, provider: 'meta_ads', run: async (c) => {
    if (!c.live) return { would_sync: true, synced: 0 };
    if (!c.deps.adsSync) throw new Error('no ads sync configured'); const r = await c.deps.adsSync(c.q, c.biz); if (!r) throw new Error('ads provider unavailable'); return r; } },
  { key: 'housekeeping', title: 'Hold expiry, payment link expiry, voice purge', external: false, run: async (c) => {
    await c.q(`select _expire_holds($1)`, [c.biz]); const links = await c.q<any>(`select payment_expire_links($1) n`, [c.biz]); const voice = await c.q<any>(`select voice_purge_expired_biz($1) n`, [c.biz]);
    return { links_expired: Number(links[0].n), voice_purged: Number(voice[0].n) }; } },
];
const jobDef = (k: string) => JOBS.find((j) => j.key === k);
const BACKOFF_MIN = [5, 15, 60];

/** Create (or find) a run. Same key twice returns the same run and never a second one. */
export async function enqueue(q: Q, biz: string, jobKey: string, idemKey: string) {
  const job = jobDef(jobKey); if (!job) throw new Error('unknown job');
  const st = (await q<any>(`select enabled, mode from automation_settings where business_id=$1 and job_key=$2`, [biz, jobKey]))[0] ?? { enabled: true, mode: 'DRY_RUN' };
  if (!st.enabled) return { id: null, status: 'SKIPPED', reason: 'disabled' };
  const wantLive = job.external && st.mode === 'LIVE';
  const status = wantLive ? 'PENDING_APPROVAL' : 'QUEUED';
  const ins = await q<any>(`insert into automation_runs(business_id, job_key, idempotency_key, mode, status) values ($1,$2,$3,$4,$5) on conflict (business_id, job_key, idempotency_key) do nothing returning id, status`, [biz, jobKey, idemKey, wantLive ? 'LIVE' : 'DRY_RUN', status]);
  if (ins[0]) return { id: ins[0].id as string, status: ins[0].status as string, created: true };
  const ex = (await q<any>(`select id, status from automation_runs where business_id=$1 and job_key=$2 and idempotency_key=$3`, [biz, jobKey, idemKey]))[0];
  return { id: ex.id as string, status: ex.status as string, created: false };
}
/** Execute due runs for one shop. LIVE runs also re-check at run time that the provider is still CONNECTED. */
export async function runDue(q: Q, biz: string, deps: Deps) {
  const due = await q<any>(`select * from automation_runs where business_id=$1 and status in ('QUEUED') and next_attempt_at <= now() order by created_at limit 20`, [biz]);
  const results: any[] = [];
  for (const r of due) {
    const job = jobDef(r.job_key)!; const claimed = await q<any>(`update automation_runs set status='RUNNING', attempts=attempts+1, started_at=now() where id=$1 and business_id=$2 and status='QUEUED' returning attempts`, [r.id, biz]);
    if (!claimed[0]) continue; // another worker took it
    const attempts = Number(claimed[0].attempts); const lines: string[] = []; const log = (m: string) => lines.push(`${new Date().toISOString()} ${m}`);
    try {
      let live = r.mode === 'LIVE' && !deps.forceDry;
      if (live && !(r.approved_at && job.provider && (await isConnected(q, biz, job.provider)))) { live = false; log('live blocked (not approved or provider not Connected): ran as dry run'); }
      const out = await job.run({ q, biz, live, deps, log }); log(`done: ${JSON.stringify(out)}`);
      await q(`update automation_runs set status='SUCCEEDED', finished_at=now(), error=null, log=$3::jsonb where id=$1 and business_id=$2`, [r.id, biz, JSON.stringify(lines)]); results.push({ job: r.job_key, status: 'SUCCEEDED', out });
    } catch (e: any) {
      const msg = String(e?.message || e).slice(0, 300); log(`error: ${msg}`);
      if (attempts >= Number(r.max_attempts)) {
        await q(`update automation_runs set status='FAILED', finished_at=now(), error=$3, log=$4::jsonb where id=$1 and business_id=$2`, [r.id, biz, msg, JSON.stringify(lines)]);
        await q(`insert into automation_alerts(business_id, run_id, job_key, message) values ($1,$2,$3,$4)`, [biz, r.id, r.job_key, `${job.title} failed after ${attempts} attempts: ${msg}`]); results.push({ job: r.job_key, status: 'FAILED' });
      } else {
        const wait = BACKOFF_MIN[Math.min(attempts - 1, BACKOFF_MIN.length - 1)];
        await q(`update automation_runs set status='QUEUED', error=$3, log=$4::jsonb, next_attempt_at = now() + ($5 * interval '1 minute') where id=$1 and business_id=$2`, [r.id, biz, msg, JSON.stringify(lines), wait]); results.push({ job: r.job_key, status: 'RETRY' });
      }
    }
  }
  return results;
}
