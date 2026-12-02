import type { Q } from '../db';
import { JOBS, enqueue, runDue, type Deps } from './runner';
/** When each job is due. Daily jobs use the shop's own timezone; interval jobs use fixed UTC slots. */
export type Sched = { kind: 'daily'; at: string } | { kind: 'every'; minutes: number };
export const SCHEDULE: Record<string, Sched> = {
  promotion_schedule: { kind: 'daily', at: '06:00' }, daily_brief: { kind: 'daily', at: '08:00' }, retention_referral: { kind: 'daily', at: '10:00' }, ad_sync_report: { kind: 'daily', at: '06:30' },
  booking_reminders: { kind: 'every', minutes: 60 }, whatsapp_followups: { kind: 'every', minutes: 30 }, social_publish: { kind: 'every', minutes: 15 }, housekeeping: { kind: 'every', minutes: 15 },
};
/** The slot that is due now, or null. A slot id is stable, so the same slot can never be queued twice, and after downtime only the latest slot is queued (no flood of missed runs). */
export function currentSlot(s: Sched, now: Date, tz: string): string | null {
  if (s.kind === 'every') return String(Math.floor(now.getTime() / (s.minutes * 60000)));
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now).map((p) => [p.type, p.value]));
  const hhmm = `${parts.hour}:${parts.minute}`; return hhmm >= s.at ? `${parts.year}-${parts.month}-${parts.day}` : null;
}
/** A run left RUNNING by a crashed worker goes back to the queue (or fails and alerts if attempts are used up). */
export async function recoverStuck(q: Q, biz: string, now: Date, staleMinutes = 10) {
  const cut = new Date(now.getTime() - staleMinutes * 60000).toISOString();
  const stuck = await q<any>(`select id, job_key, attempts, max_attempts from automation_runs where business_id=$1 and status='RUNNING' and started_at < $2`, [biz, cut]); let requeued = 0, failed = 0;
  for (const r of stuck) {
    if (Number(r.attempts) >= Number(r.max_attempts)) { await q(`update automation_runs set status='FAILED', finished_at=now(), error='worker stopped mid-run' where id=$1 and business_id=$2 and status='RUNNING'`, [r.id, biz]); await q(`insert into automation_alerts(business_id, run_id, job_key, message) values ($1,$2,$3,'Job stopped mid-run and used all attempts')`, [biz, r.id, r.job_key]); failed++; }
    else { await q(`update automation_runs set status='QUEUED', next_attempt_at=now(), error='worker stopped mid-run, requeued' where id=$1 and business_id=$2 and status='RUNNING'`, [r.id, biz]); requeued++; } }
  return { requeued, failed };
}
/** One scheduler pass for one shop: recover, queue due slots, run what is due. */
export async function tickShop(q: Q, biz: string, now: Date, deps: Deps) {
  const tz = (await q<any>(`select timezone from business_settings where business_id=$1`, [biz]))[0]?.timezone || 'UTC';
  const rec = await recoverStuck(q, biz, now); const queued: string[] = [];
  for (const j of JOBS) { const slot = currentSlot(SCHEDULE[j.key], now, tz); if (!slot) continue; const r: any = await enqueue(q, biz, j.key, `${j.key}:${slot}`); if (r.created) queued.push(j.key); }
  return { recovered: rec, queued, results: await runDue(q, biz, deps) };
}
