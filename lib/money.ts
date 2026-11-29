/** Helpers for WhatsApp click-to-chat links (wa.me). No API, nothing is sent automatically: the user taps and sends it themselves. */
export function waPhone(phone: string | null | undefined): string | null {
  const d = String(phone ?? '').replace(/[^\d]/g, '');
  if (d.length === 10) return '91' + d;
  if (d.length === 12 && d.startsWith('91')) return d;
  if (d.length >= 11 && d.length <= 15) return d;
  return null;
}
export const waLink = (phone: string | null | undefined, text: string) => {
  const p = waPhone(phone);
  return `https://wa.me/${p ?? ''}?text=${encodeURIComponent(text)}`;
};
const inr = (paise: number | string) => '₹' + (Number(paise) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });
export function duesMessage(o: { name: string; shop: string; amount: number | string; vehicle?: string; ref?: string }) {
  return `Namaste ${o.name} ji, ${o.shop} se message hai. ${o.vehicle ? o.vehicle + ' ' : ''}${o.ref ? `(booking ${o.ref}) ` : ''}ka ${inr(o.amount)} balance baaki hai. Kripya jaldi clear kar dein. Payment ho jaye toh yahin bata dena. Dhanyavaad!`;
}
export const monthLabel = (ym: string) => new Date(ym + '-01T00:00:00Z').toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });
