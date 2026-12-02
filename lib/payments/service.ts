import { admin, type Q } from '../db';
import { decryptSecret } from '../secrets';
import { isConnected } from '../integrations/gate';
import { createPaymentLink, verifyWebhookSignature, parseWebhook, type RzpCreds } from './razorpay';

export async function getRazorpayCreds(q: Q, bizId: string): Promise<RzpCreds | null> {
  const r = await q<{ secret_enc: string }>(`select secret_enc from tenant_credentials where business_id=$1 and provider='razorpay'`, [bizId]);
  if (!r.length) return null;
  const c = JSON.parse(decryptSecret(r[0].secret_enc, bizId, 'razorpay'));
  return c.key_id && c.key_secret && c.webhook_secret ? c : null;
}

/** Tool: create_payment_link. Amount defaults to the full amount due and can never exceed it (checked again in the database). Service-side connection. */
export async function toolCreatePaymentLink(q: Q, bizId: string, bookingId: string, amountPaise?: number, f: typeof fetch = fetch) {
  const creds = (await isConnected(q, bizId, 'razorpay')) ? await getRazorpayCreds(q, bizId) : null;
  if (!creds) return { ok: false as const, error: 'PAYMENTS_NOT_CONFIGURED' };
  const due = (await q<any>(`select payment_due($1,$2) d`, [bizId, bookingId]))[0].d;
  const amount = amountPaise ?? Number(due.total_due_paise);
  const b = (await q<any>(`select b.reference, c.full_name, c.phone, v.name vname from bookings b join customers c on c.id=b.customer_id join vehicles v on v.id=b.vehicle_id where b.id=$1 and b.business_id=$2`, [bookingId, bizId]))[0];
  if (!b) return { ok: false as const, error: 'NOT_FOUND' };
  const mins = Math.max(20, Number((await q<any>(`select hold_minutes m from business_settings where business_id=$1`, [bizId]))[0].m) + 5);
  const expiresAt = new Date(Date.now() + mins * 60e3);
  const link = await createPaymentLink(creds, { amountPaise: amount, reference: b.reference, description: `${b.vname} rental ${b.reference}`, customerName: b.full_name, customerPhone: b.phone, expiresAt }, f);
  const row = (await q<any>(`select * from payment_register_link($1,$2,'razorpay',$3,$4,$5,$6)`, [bizId, bookingId, link.provider_ref, link.short_url, amount, expiresAt.toISOString()]))[0];
  return { ok: true as const, link_id: row.id, url: link.short_url, amount_paise: amount, expires_at: expiresAt.toISOString() };
}

/** Webhook entry: verify signature with THAT shop's secret, then apply. Returns an HTTP-style outcome. */
export async function handleRazorpayWebhook(slug: string, rawBody: string, signature: string | null, eventId: string | null) {
  return admin(async (q) => {
    const biz = (await q<any>(`select shop_id_by_slug($1) id`, [slug]))[0]?.id;
    if (!biz) return { status: 404, body: 'unknown shop' };
    const creds = await getRazorpayCreds(q, biz).catch(() => null);
    if (!creds) return { status: 404, body: 'not configured' };
    if (!verifyWebhookSignature(rawBody, signature, creds.webhook_secret)) return { status: 401, body: 'bad signature' };
    let ev; try { ev = parseWebhook(rawBody, eventId); } catch { return { status: 400, body: 'bad payload' }; }
    if (ev.type === 'ignored') return { status: 200, body: 'ignored' };
    const raw = JSON.parse(rawBody);
    const r = (await q<any>(`select payment_apply_event($10,'razorpay',$1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb) r`, [ev.event_id, ev.type, ev.ref, ev.payment_id, ev.amount, ev.fee, ev.tax, ev.method, JSON.stringify(raw), biz]))[0].r;
    return { status: 200, body: r.result };
  });
}
