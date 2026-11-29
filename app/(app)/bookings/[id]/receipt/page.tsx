import { notFound } from 'next/navigation';
import { requireCtx, run } from '@/lib/auth';
import { dtFull, rupees } from '@/lib/format';
import { PrintButton } from '@/components/client';
import Link from 'next/link';

export default async function Receipt({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<any> }) {
  const { id } = await params; const sp = await searchParams; const ctx = await requireCtx(); const tz = ctx.business.timezone; const B = ctx.business;
  const d = await run(ctx, async (q) => {
    const [b] = await q<any>(`select b.*, c.full_name, c.phone, v.name vname, v.registration_no, f.extra_charges, f.paid, f.outstanding, f.deposit_held from bookings b join customers c on c.id=b.customer_id join vehicles v on v.id=b.vehicle_id join booking_financials f on f.booking_id=b.id where b.id=$1`, [id]);
    if (!b) return null;
    const ledger = await q<any>(`select l.*, o.type orig_type from ledger_entries l left join ledger_entries o on o.id=l.reverses_id where l.booking_id=$1 order by l.txn_no`, [id]);
    return { b, ledger };
  });
  if (!d) notFound();
  const { b, ledger } = d; const invoice = sp.type === 'invoice';
  const sub = Number(b.base_amount) + Number(b.extra_charges);
  const tax = B.tax_enabled ? Math.round((sub * B.tax_rate_bps) / 10000) : 0;
  return (
    <div className="mx-auto max-w-2xl rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200 print:shadow-none print:ring-0">
      <div className="no-print mb-4 flex flex-wrap gap-2"><Link href={`/bookings/${id}`} className="btn btn-ghost btn-sm">← Back</Link><Link href={`/bookings/${id}/receipt?type=${invoice ? 'receipt' : 'invoice'}`} className="btn btn-ghost btn-sm">Show {invoice ? 'receipt' : 'invoice'}</Link><PrintButton /><a className="btn btn-sm" href={`/bookings/${id}/receipt/pdf?type=${invoice ? 'invoice' : 'receipt'}`}>Download PDF</a></div>
      <div className="flex justify-between border-b pb-4"><div><div className="text-xl font-extrabold">{B.display_name}</div><div className="text-xs text-slate-500">{[B.address, B.phone, B.email].filter(Boolean).join(' · ')}</div>{B.tax_enabled && B.tax_label && <div className="text-xs text-slate-500">{B.tax_label}</div>}</div>
        <div className="text-right"><div className="text-lg font-bold uppercase">{invoice ? 'Invoice' : 'Receipt'}</div><div className="text-sm">{b.reference}</div><div className="text-xs text-slate-500">{dtFull(new Date(), tz)}</div></div></div>
      <div className="grid grid-cols-2 gap-4 py-4 text-sm"><div><div className="text-xs uppercase text-slate-500">Customer</div><div className="font-medium">{b.full_name}</div><div>{b.phone}</div></div>
        <div><div className="text-xs uppercase text-slate-500">Vehicle</div><div className="font-medium">{b.vname}</div><div>{b.registration_no}</div></div>
        <div><div className="text-xs uppercase text-slate-500">Pickup</div>{dtFull(b.start_at, tz)}</div><div><div className="text-xs uppercase text-slate-500">Return</div>{dtFull(b.actual_return_at || b.expected_return_at, tz)}</div></div>
      <table className="w-full text-sm"><tbody>
        <tr className="border-t"><td className="py-2">Rental charges</td><td className="py-2 text-right">{rupees(b.base_amount)}</td></tr>
        {ledger.filter((l: any) => (l.type === 'ADDITIONAL_CHARGE' || l.type === 'LATE_FEE')).map((l: any) => <tr key={l.id} className="border-t"><td className="py-2">{l.description || l.type}</td><td className="py-2 text-right">{rupees(l.amount)}</td></tr>)}
        {tax > 0 && <tr className="border-t"><td className="py-2">{B.tax_label || 'Tax'} ({(B.tax_rate_bps / 100).toFixed(2)}%, informational, not in balance)</td><td className="py-2 text-right">{rupees(tax)}</td></tr>}
        <tr className="border-t-2 font-bold"><td className="py-2">Total</td><td className="py-2 text-right">{rupees(sub)}</td></tr></tbody></table>
      <h4 className="mb-1 mt-4 text-xs font-semibold uppercase text-slate-500">Payments and deposit</h4>
      <table className="w-full text-sm"><tbody>{ledger.filter((l: any) => ['RENTAL_PAYMENT', 'ADVANCE', 'DEPOSIT_IN', 'DEPOSIT_REFUND', 'ADJUSTMENT'].includes(l.type)).map((l: any) => <tr key={l.id} className="border-t"><td className="py-1.5">#{l.txn_no} · {l.type === 'ADJUSTMENT' ? `Adjustment (${l.description})` : l.type.replace('_', ' ')} {l.method && `(${l.method})`}<div className="text-xs text-slate-500">{dtFull(l.txn_at, tz)}</div></td><td className="py-1.5 text-right">{l.direction < 0 ? '-' : ''}{rupees(l.amount)}</td></tr>)}</tbody></table>
      <div className="mt-3 space-y-1 border-t-2 pt-3 text-sm"><div className="flex justify-between"><span>Rental paid</span><b>{rupees(b.paid)}</b></div><div className="flex justify-between"><span>Balance due</span><b>{rupees(b.outstanding)}</b></div><div className="flex justify-between text-slate-600"><span>Security deposit held (refundable, not part of rental)</span><span>{rupees(b.deposit_held)}</span></div></div>
      {B.terms && <p className="mt-4 whitespace-pre-line border-t pt-3 text-xs text-slate-500">{B.terms}</p>}
      <p className="mt-4 text-center text-xs text-slate-400">Thank you for choosing {B.display_name}.</p>
    </div>
  );
}
