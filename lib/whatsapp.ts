/** WhatsApp Business Cloud API (official). Inactive until WHATSAPP_TOKEN and WHATSAPP_PHONE_NUMBER_ID are set. Never claims a send it did not make. */
export type Delivery = { state: 'SENT' | 'FAILED' | 'PENDING_CONFIG'; error?: string };
export const whatsappConfigured = () => !!(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID);
export async function sendWhatsApp(to: string | null, body: string): Promise<Delivery> {
  if (!whatsappConfigured()) return { state: 'PENDING_CONFIG' };
  if (!to) return { state: 'FAILED', error: 'no recipient phone' };
  const phone = to.replace(/[^\d]/g, '');
  try {
    const r = await fetch(`https://graph.facebook.com/v20.0/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
      method: 'POST', headers: { Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', to: phone.length === 10 ? '91' + phone : phone, type: 'text', text: { body } }),
    });
    if (!r.ok) return { state: 'FAILED', error: `HTTP ${r.status}` };
    return { state: 'SENT' };
  } catch (e: any) { return { state: 'FAILED', error: String(e?.message || e).slice(0, 200) }; }
}
