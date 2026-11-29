import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { currentUserId, requireCtx, run } from '@/lib/auth';

const rs = (p: any) => 'Rs ' + (Number(p) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const clean = (s: any) => String(s ?? '').replace(/[^\x20-\x7E]/g, '?');

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await currentUserId())) return new Response('Unauthorized', { status: 401 });
  const { id } = await params; const ctx = await requireCtx(); const B = ctx.business; const tz = B.timezone;
  const type = new URL(req.url).searchParams.get('type') === 'invoice' ? 'INVOICE' : 'RECEIPT';
  const d = await run(ctx, async (q) => {
    const [b] = await q<any>(`select b.*, c.full_name, c.phone, v.name vname, v.registration_no, f.extra_charges, f.paid, f.outstanding, f.deposit_held from bookings b join customers c on c.id=b.customer_id join vehicles v on v.id=b.vehicle_id join booking_financials f on f.booking_id=b.id where b.id=$1`, [id]);
    if (!b) return null;
    const ledger = await q<any>(`select * from ledger_entries where booking_id=$1 order by txn_no`, [id]);
    return { b, ledger };
  });
  if (!d) return new Response('Not found', { status: 404 });
  const { b, ledger } = d;
  const doc = await PDFDocument.create(); const page = doc.addPage([595, 842]);
  const f = await doc.embedFont(StandardFonts.Helvetica), fb = await doc.embedFont(StandardFonts.HelveticaBold);
  let y = 790; const L = 50, R = 545;
  const text = (t: string, x: number, size = 10, bold = false, right = false) => { const font = bold ? fb : f; const w = font.widthOfTextAtSize(clean(t), size); page.drawText(clean(t), { x: right ? x - w : x, y, size, font, color: rgb(0.06, 0.09, 0.16) }); };
  const dtt = (v: any) => new Date(v).toLocaleString('en-IN', { timeZone: tz, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true });
  text(B.display_name, L, 18, true); text(type, R, 16, true, true); y -= 16;
  text([B.address, B.phone, B.email].filter(Boolean).join('  |  '), L, 8); text(b.reference, R, 10, false, true); y -= 24;
  text(`Customer: ${b.full_name} (${b.phone})`, L); y -= 14; text(`Vehicle: ${b.vname} (${b.registration_no})`, L); y -= 14;
  text(`Pickup: ${dtt(b.start_at)}`, L); y -= 14; text(`Return: ${dtt(b.actual_return_at || b.expected_return_at)}`, L); y -= 24;
  page.drawLine({ start: { x: L, y: y + 8 }, end: { x: R, y: y + 8 }, thickness: 1, color: rgb(0.8, 0.82, 0.86) });
  text('Rental charges', L); text(rs(b.base_amount), R, 10, false, true); y -= 16;
  for (const l of ledger.filter((l: any) => l.type === 'ADDITIONAL_CHARGE' || l.type === 'LATE_FEE')) { text(l.description || l.type, L); text(rs(l.amount), R, 10, false, true); y -= 16; }
  text('Total', L, 11, true); text(rs(Number(b.base_amount) + Number(b.extra_charges)), R, 11, true, true); y -= 26;
  text('Payments and deposit', L, 9, true); y -= 15;
  for (const l of ledger.filter((l: any) => ['RENTAL_PAYMENT', 'ADVANCE', 'DEPOSIT_IN', 'DEPOSIT_REFUND', 'ADJUSTMENT'].includes(l.type))) {
    text(`#${l.txn_no} ${l.type.replace('_', ' ')} ${l.method ? '(' + l.method + ')' : ''}  ${dtt(l.txn_at)}`, L, 9); text((l.direction < 0 ? '-' : '') + rs(l.amount), R, 9, false, true); y -= 14; }
  y -= 10; text('Rental paid', L); text(rs(b.paid), R, 10, true, true); y -= 15;
  text('Balance due', L); text(rs(b.outstanding), R, 10, true, true); y -= 15;
  text('Security deposit held (refundable, not rental revenue)', L, 9); text(rs(b.deposit_held), R, 9, false, true); y -= 28;
  if (B.terms) for (const line of B.terms.split('\n').slice(0, 8)) { text(line.slice(0, 110), L, 8); y -= 11; }
  const bytes = await doc.save();
  return new Response(Buffer.from(bytes), { headers: { 'content-type': 'application/pdf', 'content-disposition': `inline; filename="${b.reference}-${type.toLowerCase()}.pdf"`, 'cache-control': 'private, no-store' } });
}
