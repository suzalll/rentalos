/** WhatsApp assistant brain. Rules-based (no LLM needed). Every price, date and availability line comes from engine tool results, never from free text.
 *  An LLM can be added later only as a text polisher behind validateReply(). Not wired, not tested against a real model. */
export type Vehicle = { vehicle_id: string; name: string; category: string; rental_paise: number | string; deposit_paise: number | string };
export type Tools = {
  search(category: string | null, startISO: string, endISO: string): Promise<Vehicle[]>;
  hold(vehicleId: string, startISO: string, endISO: string): Promise<{ id: string } | { error: string }>;
  book(holdId: string, name: string, phone: string): Promise<{ id: string; reference: string; status: string }>;
  requestApproval(bookingId: string): Promise<void>;
  paymentLink(bookingId: string): Promise<{ url: string; amount_paise: number } | null>;
  policy(): Promise<{ hold_minutes: number; late_grace_minutes: number; terms: string | null }>;
  info(): Promise<{ name: string; phone: string | null; address: string | null }>;
};
export type Conv = { state: any; unknown_count: number; phone: string };
export type Out = { reply: string; state: any; unknown: number; handoff?: string };

export const inr = (paise: number | string) => '₹' + (Number(paise) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const IST = 5.5 * 3600e3;
const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** Understands: aaj/today, kal/tomorrow, parso, 12/12, 12 dec, "2 din", "3 days". Times default to 10:00 IST. Returns null if no date is clear. */
export function parseDates(text: string, now: Date): { start: string; end: string } | null {
  const t = text.toLowerCase(); const ist = new Date(now.getTime() + IST); const y = ist.getUTCFullYear();
  let d: Date | null = null; const base = Date.UTC(y, ist.getUTCMonth(), ist.getUTCDate());
  if (/\b(aaj|today)\b/.test(t)) d = new Date(base);
  else if (/\b(parso|day after tomorrow)\b/.test(t)) d = new Date(base + 2 * 864e5);
  else if (/\b(kal|tomorrow)\b/.test(t)) d = new Date(base + 864e5);
  else {
    let m = t.match(/\b(\d{1,2})[\/\-](\d{1,2})(?:[\/\-](\d{2,4}))?\b/);
    if (m) { const yy = m[3] ? (Number(m[3]) < 100 ? 2000 + Number(m[3]) : Number(m[3])) : y; d = new Date(Date.UTC(yy, Number(m[2]) - 1, Number(m[1]))); if (Number(m[2]) > 12 || Number(m[1]) > 31) d = null; }
    else { m = t.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/); if (m) d = new Date(Date.UTC(y, MON.indexOf(m[2]), Number(m[1]))); }
    if (d && d.getTime() < base - 864e5 && !/\d{4}/.test(t)) d = new Date(Date.UTC(d.getUTCFullYear() + 1, d.getUTCMonth(), d.getUTCDate()));
  }
  if (!d || isNaN(d.getTime()) || d.getTime() < base) return null;
  const dm = t.match(/\b(\d{1,2})\s*(din|day|days|raat|night|nights)\b/); const n = dm ? Math.min(Math.max(Number(dm[1]), 1), 60) : 1;
  const start = new Date(d.getTime() + 10 * 3600e3 - IST); const end = new Date(start.getTime() + n * 864e5);
  return { start: start.toISOString(), end: end.toISOString() };
}
function category(t: string): string | null {
  if (/\b(scooty|scooter|activa|jupiter|access)\b/.test(t)) return 'SCOOTER';
  if (/\b(bike|bullet|motorcycle|splendor|pulsar|royal enfield|himalayan)\b/.test(t)) return 'BIKE';
  if (/\b(car|swift|i20|innova|thar|suv|sedan)\b/.test(t)) return 'CAR';
  return null;
}
const ist = (iso: string) => new Date(new Date(iso).getTime() + IST).toISOString().slice(0, 16).replace('T', ' ');
const MENU = 'Namaste! Main shop ka booking assistant hoon. Batayein: kaunsi gaadi (bike/scooter/car) aur kaunsi date se, kitne din ke liye? Example: "scooter kal 2 din".\nFor a person, reply HUMAN. To stop messages, reply STOP.';

export async function handleMessage(conv: Conv, text: string, profileName: string, tools: Tools, now = new Date()): Promise<Out> {
  const t = text.toLowerCase().trim(); const st = { ...(conv.state || {}) };
  const done = (reply: string, state = st, unknown = 0, handoff?: string): Out => ({ reply, state, unknown, handoff });
  if (/\b(human|insaan|owner|manager|staff|baat karo|call me|talk to)\b/.test(t)) return done('Theek hai, main shop ke kisi vyakti ko bula raha hoon. Woh jaldi reply karenge.', {}, 0, 'Customer asked for a person');
  if (/\b(refund|complaint|accident|damage|police|fir|challan|breakdown|extend|extension|cancel)\b/.test(t)) return done('Yeh baat shop ke staff handle karenge. Main unhe bata raha hoon, woh aapko reply karenge.', {}, 0, 'Needs staff: ' + t.slice(0, 80));
  if (/\b(terms|policy|rules|deposit|late fee|kyc|documents?|licen[cs]e)\b/.test(t) && !st.pick) {
    const p = await tools.policy();
    return done(`Rules:\n- Hold: choose a vehicle and we keep it for ${p.hold_minutes} minutes.\n- Late return: ${p.late_grace_minutes} min grace, then hourly charge.\n- Deposit is per vehicle and refundable after return inspection.\n- Please carry ID and driving licence.\n${p.terms ? '\nShop terms:\n' + p.terms.slice(0, 600) : ''}\n\nBooking confirm tabhi hoti hai jab shop approve kare ya payment verify ho.`);
  }
  // choosing from the list we offered
  if (st.step === 'PICK' && /^\s*[1-9]\s*$/.test(t)) {
    const v = (st.options || [])[Number(t) - 1]; if (!v) return done('Please reply with one of the numbers shown.', st);
    const h = await tools.hold(v.vehicle_id, st.start, st.end);
    if ('error' in h) return done('Sorry, yeh abhi kisi aur ne le li. Nayi date ya dusri gaadi try karein.', { category: st.category }, 0);
    const b = await tools.book(h.id, profileName || 'WhatsApp customer', conv.phone);
    await tools.requestApproval(b.id);
    const pay = await tools.paymentLink(b.id);
    const lines = [`Booking request ${b.reference}: ${v.name}, ${ist(st.start)} to ${ist(st.end)} (IST).`, `Rent ${inr(v.rental_paise)} + deposit ${inr(v.deposit_paise)}.`, 'Gaadi aapke liye hold hai, but booking abhi CONFIRMED nahi hai.'];
    lines.push(pay ? `Confirm karne ke liye ${inr(pay.amount_paise)} yahan pay karein: ${pay.url}\nPayment verify hote hi confirmation aayega.` : 'Shop aapki request check karke confirm karega. Aapko yahin message aayega.');
    return done(lines.join('\n'), {}, 0);
  }
  const cat = category(t) ?? st.category ?? null; const dates = parseDates(text, now);
  if (cat && dates) {
    const found = await tools.search(cat, dates.start, dates.end);
    if (!found.length) return done(`Sorry, ${ist(dates.start)} se ${ist(dates.end)} ke liye koi ${cat.toLowerCase()} available nahi hai. Dusri date try karein ya HUMAN likhein.`, { category: cat });
    const options = found.slice(0, 5);
    return done(`Available (${ist(dates.start)} to ${ist(dates.end)} IST):\n` + options.map((v, i) => `${i + 1}. ${v.name}: ${inr(v.rental_paise)} + deposit ${inr(v.deposit_paise)}`).join('\n') + '\nNumber bhejein book karne ke liye (e.g. 1).', { step: 'PICK', options, start: dates.start, end: dates.end, category: cat });
  }
  if (cat && !dates) return done(`${cat === 'CAR' ? 'Car' : cat === 'BIKE' ? 'Bike' : 'Scooter'} ke liye kaunsi date aur kitne din? Example: "kal 2 din" ya "15 dec 3 din".`, { category: cat });
  if (/\b(hi|hello|hey|namaste|hii|helo|good (morning|evening))\b/.test(t)) { const i = await tools.info(); return done(`${i.name}\n${MENU}`); }
  if (conv.unknown_count + 1 >= 2) return done('Mujhe samajh nahi aaya. Main shop ke vyakti ko bula raha hoon.', {}, 0, 'Assistant could not understand twice');
  return done(MENU, st, conv.unknown_count + 1);
}

/** Guard for any model-written text: every rupee figure must appear in the tool data, and "confirmed" is allowed only for a confirmed booking. */
export function validateReply(text: string, allowedPaise: number[], bookingConfirmed: boolean): boolean {
  const allowed = new Set(allowedPaise.map((p) => Math.round(p / 100)));
  for (const m of text.matchAll(/(?:₹|rs\.?\s?|inr\s?)\s?([\d,]+(?:\.\d+)?)/gi)) if (!allowed.has(Math.round(Number(m[1].replace(/,/g, ''))))) return false;
  const t = text.replace(/(?:not|nahi|n't)\s+(?:yet\s+)?confirmed|confirmed\s+(?:nahi|not)/gi, ' ');
  if (!bookingConfirmed && /\b(booking|booked|reservation)\b[^.\n]{0,40}\b(is |has been |ho gayi|confirmed|done)\b/i.test(t) && /confirmed|confirm ho gayi|booking done/i.test(t)) return false;
  return true;
}
