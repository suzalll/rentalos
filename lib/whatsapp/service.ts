import { admin, type Q } from '../db';
import { decryptSecret } from '../secrets';
import { verifySignature, verifyChallenge, parseInbound, sendText, type WaCreds } from './meta';
import { handleMessage, type Tools } from './bot';
import { isConnected } from '../integrations/gate';
import { toolCreatePaymentLink } from '../payments/service';

export async function getWaCreds(q: Q, biz: string): Promise<WaCreds | null> {
  const r = await q<{ secret_enc: string }>(`select secret_enc from tenant_credentials where business_id=$1 and provider='whatsapp'`, [biz]);
  if (!r.length) return null;
  const c = JSON.parse(decryptSecret(r[0].secret_enc, biz, 'whatsapp'));
  return c.access_token && c.phone_number_id && c.app_secret && c.verify_token ? c : null;
}
export function toolsFor(q: Q, biz: string): Tools {
  return {
    search: (cat, s, e) => q<any>(`select * from engine_search_vehicles($1,$2,$3,$4,5)`, [biz, s, e, cat]),
    hold: async (v, s, e) => { try { return (await q<any>(`select * from engine_create_hold($1,$2,$3,$4,'WHATSAPP')`, [biz, v, s, e]))[0]; } catch (err: any) { return { error: String(err.message) }; } },
    book: async (h, n, p) => (await q<any>(`select * from engine_create_booking($1,$2,$3,$4,'WHATSAPP')`, [biz, h, n, p]))[0],
    requestApproval: async (b) => { await q(`select engine_request_owner_approval($1,$2,'via WhatsApp')`, [biz, b]); },
    paymentLink: async (b) => { try { const r = await toolCreatePaymentLink(q, biz, b); return r.ok ? { url: r.url, amount_paise: r.amount_paise } : null; } catch { return null; } },
    policy: async () => (await q<any>(`select engine_get_rental_policy($1) p`, [biz]))[0].p,
    info: async () => (await q<any>(`select engine_get_business_info($1) i`, [biz]))[0].i,
  };
}

/** Process one inbound message end to end. Replies only when the chat is in BOT mode and the customer has not opted out. */
export async function processInbound(q: Q, biz: string, m: { wamid: string; from: string; name: string; text: string }, f: typeof fetch = fetch) {
  const rec = (await q<any>(`select wa_record_inbound($1,$2,$3,$4) r`, [biz, m.from, m.wamid, m.text]))[0].r;
  if (rec.action !== 'BOT') return rec.action;
  const conv = (await q<any>(`select * from wa_conversations where id=$1`, [rec.conversation_id]))[0];
  const out = await handleMessage({ state: conv.state, unknown_count: conv.unknown_count, phone: conv.phone }, m.text, m.name, toolsFor(q, biz));
  await q(`select wa_set_state($1,$2,$3::jsonb,$4)`, [biz, conv.id, JSON.stringify(out.state), out.unknown]);
  const msg = (await q<any>(`select * from wa_queue_outbound($1,$2,$3,'BOT')`, [biz, conv.id, out.reply]))[0];
  if (msg.status === 'QUEUED') await deliver(q, biz, msg.id, conv.phone, out.reply, f);
  if (out.handoff) await q(`select wa_handoff_to_human($1,$2,$3)`, [biz, conv.id, out.handoff]);
  return 'BOT_REPLIED';
}
export async function deliver(q: Q, biz: string, msgId: string, phone: string, body: string, f: typeof fetch = fetch) {
  const creds = (await isConnected(q, biz, 'whatsapp')) ? await getWaCreds(q, biz).catch(() => null) : null;
  if (!creds) { await q(`select wa_mark_pending_config($1,$2)`, [biz, msgId]); return 'PENDING_CONFIG'; }
  const r = await sendText(creds, phone, body, f);
  await q(`select wa_mark_sent($1,$2,$3,$4,$5)`, [biz, msgId, r.ok, r.wamid ?? null, r.error ?? null]);
  return r.ok ? 'SENT' : 'FAILED';
}
export async function handleWebhookGet(slug: string, query: URLSearchParams) {
  return admin(async (q) => { const biz = (await q<any>(`select shop_id_by_slug($1) id`, [slug]))[0]?.id; const c = biz ? await getWaCreds(q, biz).catch(() => null) : null;
    const ch = c ? verifyChallenge(query, c.verify_token) : null; return ch ? { status: 200, body: ch } : { status: 403, body: 'forbidden' }; });
}
export async function handleWebhookPost(slug: string, raw: string, sig: string | null) {
  return admin(async (q) => {
    const biz = (await q<any>(`select shop_id_by_slug($1) id`, [slug]))[0]?.id; if (!biz) return { status: 404, body: 'unknown' };
    const c = await getWaCreds(q, biz).catch(() => null); if (!c) return { status: 404, body: 'not configured' };
    if (!verifySignature(raw, sig, c.app_secret)) return { status: 401, body: 'bad signature' };
    let payload; try { payload = JSON.parse(raw); } catch { return { status: 400, body: 'bad json' }; }
    for (const m of parseInbound(payload)) { try { await processInbound(q, biz, m); } catch (e) { console.error('wa inbound failed', String((e as Error).message).slice(0, 100)); } }
    return { status: 200, body: 'ok' };
  });
}
