import crypto from 'node:crypto';
/** Razorpay adapter. BUILT, NOT LIVE-TESTED: verified only against Razorpay's documented request and signature format with a mocked network. */
export type RzpCreds = { key_id: string; key_secret: string; webhook_secret: string };
export type LinkResult = { provider_ref: string; short_url: string };
export type ProviderEvent = { event_id: string; type: 'paid' | 'expired' | 'failed' | 'cancelled' | 'refunded' | 'ignored'; ref: string; payment_id: string; amount: number; fee: number; tax: number; method: string };

/** Webhook signature: hex HMAC-SHA256 of the RAW request body with the webhook secret. */
export function verifyWebhookSignature(rawBody: string, signature: string | null, webhookSecret: string): boolean {
  if (!signature || !webhookSecret) return false;
  const expected = crypto.createHmac('sha256', webhookSecret).update(rawBody, 'utf8').digest('hex');
  const a = Buffer.from(expected), b = Buffer.from(signature.trim());
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function createPaymentLink(creds: RzpCreds, o: { amountPaise: number; reference: string; description: string; customerName: string; customerPhone: string; expiresAt: Date }, f: typeof fetch = fetch): Promise<LinkResult> {
  const expire_by = Math.floor(o.expiresAt.getTime() / 1000);
  if (expire_by < Math.floor(Date.now() / 1000) + 16 * 60) throw new Error('VALIDATION: Razorpay needs an expiry at least 15 minutes ahead');
  const r = await f('https://api.razorpay.com/v1/payment_links', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Basic ' + Buffer.from(`${creds.key_id}:${creds.key_secret}`).toString('base64') },
    body: JSON.stringify({ amount: o.amountPaise, currency: 'INR', accept_partial: false, reference_id: o.reference, description: o.description.slice(0, 2000),
      customer: { name: o.customerName, contact: o.customerPhone }, notify: { sms: false, email: false }, reminder_enable: false, expire_by }),
  });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok || !j.id || !j.short_url) throw new Error('Payment provider rejected the link request');
  return { provider_ref: j.id, short_url: j.short_url };
}

export function parseWebhook(rawBody: string, eventIdHeader: string | null): ProviderEvent {
  const e = JSON.parse(rawBody); const ev: string = e.event || '';
  const link = e.payload?.payment_link?.entity, pay = e.payload?.payment?.entity, ref = e.payload?.refund?.entity;
  const base = { event_id: eventIdHeader || '', ref: link?.id || '', payment_id: pay?.id || '', amount: Number(pay?.amount ?? link?.amount ?? 0), fee: Number(pay?.fee ?? 0), tax: Number(pay?.tax ?? 0), method: String(pay?.method || '') };
  if (!base.event_id) throw new Error('missing event id');
  if (ev === 'payment_link.paid') return { ...base, type: 'paid' };
  if (ev === 'payment_link.expired') return { ...base, type: 'expired' };
  if (ev === 'payment_link.cancelled') return { ...base, type: 'cancelled' };
  if (ev === 'payment.failed') return { ...base, type: 'failed' };
  if (ev === 'refund.processed') return { ...base, ref: link?.id || ref?.notes?.payment_link_id || '', amount: Number(ref?.amount ?? 0), type: 'refunded' };
  return { ...base, type: 'ignored' };
}
