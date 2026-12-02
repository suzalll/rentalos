import { hit, clientIp, tooMany } from '@/lib/ratelimit';
import crypto from 'node:crypto';
import { admin } from '@/lib/db';
import { sendWhatsApp } from '@/lib/whatsapp';

const TEMPLATES = ['BOOKING_CONFIRMATION', 'PICKUP_REMINDER', 'RETURN_REMINDER', 'OVERDUE_ALERT', 'PENDING_PAYMENT', 'DOC_EXPIRY', 'MAINTENANCE_REMINDER', 'RECEIPT', 'DAILY_REPORT', 'WEEKLY_REPORT'];
const MAX_ATTEMPTS = 3;

function authorized(req: Request) {
  const secret = process.env.N8N_WEBHOOK_SECRET; if (!secret) return 'unconfigured' as const;
  const got = req.headers.get('x-automation-secret') || '';
  const a = Buffer.from(got), b = Buffer.from(secret);
  return a.length === b.length && crypto.timingSafeEqual(a, b) ? ('ok' as const) : ('denied' as const);
}
/** One automation run: generate (dedupe-safe) -> attempt delivery -> record status. Called by n8n on a schedule. */
export async function POST(req: Request) {
  { const rl = hit(`auto:${clientIp(req.headers)}`, 30, 60_000); if (!rl.ok) return tooMany(rl.retryAfter); }
  const auth = authorized(req);
  if (auth === 'unconfigured') return Response.json({ error: 'automation secret not configured' }, { status: 503 });
  if (auth === 'denied') return Response.json({ error: 'forbidden' }, { status: 403 });
  const { template } = await req.json().catch(() => ({}));
  if (!TEMPLATES.includes(template)) return Response.json({ error: 'unknown template' }, { status: 400 });
  const out = await admin(async (q) => {
    const bizs = await q<{ id: string }>(`select id from businesses`);
    let generated = 0, sent = 0, pendingConfig = 0, failed = 0, retried = 0;
    for (const b of bizs) {
      generated += Number((await q<any>(`select generate_notifications($1,$2) n`, [b.id, template]))[0].n);
      const due = await q<any>(`select * from notifications where business_id=$1 and template=$2 and channel='WHATSAPP' and (status in ('PENDING','PENDING_CONFIG') or (status='FAILED' and attempts < $3 and next_attempt_at <= now())) order by created_at limit 100`, [b.id, template, MAX_ATTEMPTS]);
      for (const n of due) {
        const d = await sendWhatsApp(n.recipient, n.body);
        if (d.state === 'SENT') { await q(`update notifications set status='SENT', attempts=attempts+1, sent_at=now(), last_error=null where id=$1`, [n.id]); sent++; }
        else if (d.state === 'PENDING_CONFIG') { await q(`update notifications set status='PENDING_CONFIG' where id=$1`, [n.id]); pendingConfig++; }
        else { const att = n.attempts + 1; await q(`update notifications set status='FAILED', attempts=$2, last_error=$3, next_attempt_at=now() + ($2 * interval '10 minutes') where id=$1`, [n.id, att, d.error]); failed++; if (n.status === 'FAILED') retried++; }
      }
    }
    return { template, generated, sent, pendingConfig, failed, retried };
  });
  return Response.json(out);
}
