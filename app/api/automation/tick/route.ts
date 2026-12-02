import { hit, clientIp, tooMany } from '@/lib/ratelimit';
import crypto from 'node:crypto';
import { tick } from '@/lib/automation/server';
/** Scheduler entry (cron or n8n). Same secret as the existing automation route. Dry-run unless the owner enabled LIVE, the provider is Connected and the owner approved that run. */
export async function POST(req: Request) {
  { const rl = hit(`auto:${clientIp(req.headers)}`, 30, 60_000); if (!rl.ok) return tooMany(rl.retryAfter); }
  const secret = process.env.N8N_WEBHOOK_SECRET; if (!secret) return Response.json({ error: 'automation secret not configured' }, { status: 503 });
  const a = Buffer.from(req.headers.get('x-automation-secret') || ''), b = Buffer.from(secret);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return Response.json({ error: 'forbidden' }, { status: 403 });
  const out = await tick(); return Response.json({ shops: out.length, results: out });
}
