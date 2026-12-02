// Timer worker: calls the scheduler pass once a minute. Run it as its own always-on process (not on a serverless host), or call POST /api/automation/tick from a cron every minute instead.
import { tick, forceDry } from '../lib/automation/server';
let stop = false; for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { stop = true; });
const every = Number(process.env.SCHEDULER_INTERVAL_SECONDS || 60) * 1000;
console.log(`scheduler started, every ${every / 1000}s, external actions ${forceDry() ? 'forced dry-run' : 'gated by owner approval'}`);
async function main() {
while (!stop) {
  const t0 = Date.now();
  try { const r = await tick(); const ran = r.flatMap((x: any) => x.results ?? []).length; console.log(new Date().toISOString(), `shops=${r.length} ran=${ran}`); } catch (e: any) { console.error(new Date().toISOString(), 'tick failed', String(e?.message || e).slice(0, 200)); }
  const wait = Math.max(1000, every - (Date.now() - t0)); for (let i = 0; i < wait && !stop; i += 500) await new Promise((r) => setTimeout(r, 500));
}
console.log('scheduler stopped');
}
main().then(() => process.exit(0));