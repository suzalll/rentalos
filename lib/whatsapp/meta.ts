import crypto from 'node:crypto';
/** Meta WhatsApp Cloud API adapter. BUILT, NOT LIVE-TESTED: checked against Meta's documented formats with a mocked network. */
export type WaCreds = { access_token: string; phone_number_id: string; app_secret: string; verify_token: string };
export const GRAPH_VERSION = 'v21.0';

export function verifySignature(raw: string, header: string | null, appSecret: string): boolean {
  if (!header || !appSecret || !header.startsWith('sha256=')) return false;
  const exp = Buffer.from(crypto.createHmac('sha256', appSecret).update(raw, 'utf8').digest('hex')); const got = Buffer.from(header.slice(7));
  return exp.length === got.length && crypto.timingSafeEqual(exp, got);
}
/** GET webhook verification handshake: returns the challenge only if the verify token matches. */
export function verifyChallenge(q: URLSearchParams, verifyToken: string): string | null {
  const a = Buffer.from(q.get('hub.verify_token') || ''), b = Buffer.from(verifyToken || '');
  if (q.get('hub.mode') !== 'subscribe' || !verifyToken || a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return q.get('hub.challenge');
}
export type Inbound = { wamid: string; from: string; name: string; text: string };
export function parseInbound(payload: any): Inbound[] {
  const out: Inbound[] = [];
  for (const e of payload?.entry || []) for (const c of e.changes || []) {
    const v = c.value || {}; const names: Record<string, string> = {};
    for (const ct of v.contacts || []) names[ct.wa_id] = ct.profile?.name || '';
    for (const m of v.messages || []) {
      const text = m.type === 'text' ? m.text?.body : m.type === 'button' ? m.button?.text : m.type === 'interactive' ? (m.interactive?.button_reply?.title || m.interactive?.list_reply?.title) : null;
      out.push({ wamid: String(m.id || ''), from: String(m.from || ''), name: names[m.from] || '', text: text ?? '[unsupported message type]' });
    }
  }
  return out.filter((m) => m.wamid && m.from);
}
export async function sendText(c: WaCreds, to: string, body: string, f: typeof fetch = fetch): Promise<{ ok: boolean; wamid?: string; error?: string }> {
  const r = await f(`https://graph.facebook.com/${GRAPH_VERSION}/${c.phone_number_id}/messages`, {
    method: 'POST', headers: { authorization: `Bearer ${c.access_token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to: to.replace(/[^0-9]/g, ''), type: 'text', text: { preview_url: false, body } }) });
  const j: any = await r.json().catch(() => ({}));
  return r.ok && j.messages?.[0]?.id ? { ok: true, wamid: j.messages[0].id } : { ok: false, error: String(j.error?.message || 'send failed').slice(0, 200) };
}
export async function sendTemplate(c: WaCreds, to: string, name: string, lang: string, params: string[], f: typeof fetch = fetch) {
  const r = await f(`https://graph.facebook.com/${GRAPH_VERSION}/${c.phone_number_id}/messages`, {
    method: 'POST', headers: { authorization: `Bearer ${c.access_token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', to: to.replace(/[^0-9]/g, ''), type: 'template', template: { name, language: { code: lang }, components: params.length ? [{ type: 'body', parameters: params.map((t) => ({ type: 'text', text: t })) }] : [] } }) });
  const j: any = await r.json().catch(() => ({}));
  return r.ok && j.messages?.[0]?.id ? { ok: true, wamid: j.messages[0].id as string } : { ok: false, error: String(j.error?.message || 'send failed').slice(0, 200) };
}
