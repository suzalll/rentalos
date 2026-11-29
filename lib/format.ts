export const rupees = (paise: number | string | bigint | null | undefined) => {
  const n = Number(paise ?? 0) / 100;
  return '₹' + n.toLocaleString('en-IN', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
};
export const toPaise = (v: FormDataEntryValue | null) => {
  const n = Number(String(v ?? '').replace(/,/g, ''));
  if (!isFinite(n) || n < 0) throw new Error('VALIDATION: invalid amount');
  return Math.round(n * 100);
};
export const dt = (v: string | Date | null | undefined, tz = 'Asia/Kolkata') =>
  v ? new Date(v).toLocaleString('en-IN', { timeZone: tz, day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true }) : '-';
export const dtFull = (v: string | Date | null | undefined, tz = 'Asia/Kolkata') =>
  v ? new Date(v).toLocaleString('en-IN', { timeZone: tz, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true }) : '-';
export const dOnly = (v: string | Date | null | undefined, tz = 'Asia/Kolkata') =>
  v ? new Date(v).toLocaleDateString('en-IN', { timeZone: tz, day: '2-digit', month: 'short', year: 'numeric' }) : '-';
export const durationText = (a: string, b: string) => {
  const h = Math.ceil((+new Date(b) - +new Date(a)) / 3600000);
  const d = Math.floor(h / 24), r = h % 24;
  return [d ? `${d}d` : '', r ? `${r}h` : ''].filter(Boolean).join(' ') || '0h';
};
/** datetime-local value (no tz) for "now + hours" in the business tz */
export function localInput(date: Date, tz: string) {
  const p = new Intl.DateTimeFormat('sv-SE', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(date);
  return p.replace(' ', 'T');
}
export const statusTone: Record<string, string> = {
  AVAILABLE: 'green', BOOKED: 'blue', RENTED: 'amber', MAINTENANCE: 'red', INACTIVE: 'gray',
  DRAFT: 'gray', CONFIRMED: 'blue', CANCELLED: 'gray', ACTIVE: 'amber', COMPLETED: 'green', OVERDUE: 'red',
};
