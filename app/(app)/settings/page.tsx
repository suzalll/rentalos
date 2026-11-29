import { requireCtx, requireOwner, run } from '@/lib/auth';
import { guard, optStr, str } from '@/lib/actions';
import { Card, Field, PageHeader, Badge } from '@/components/ui';
import { Submit } from '@/components/client';
import { Flash } from '@/components/flash';
import { integrationStatus } from '@/lib/integrations';

async function save(fd: FormData) {
  'use server';
  const ctx = await requireOwner();
  await guard('/settings', async () => {
    const taxBps = Math.round(Number(str(fd, 'tax_rate') || 0) * 100);
    if (!str(fd, 'display_name')) throw new Error('VALIDATION: business name required');
    if (taxBps < 0 || taxBps > 10000) throw new Error('VALIDATION: tax rate must be 0-100%');
    await run(ctx, (q) => q(`update business_settings set display_name=$1,address=$2,phone=$3,email=$4,tax_enabled=$5,tax_label=$6,tax_rate_bps=$7,late_grace_minutes=$8,late_fee_multiplier_bps=$9,terms=$10,invoice_prefix=$11,booking_prefix=$12 where business_id=$13`,
      [str(fd, 'display_name'), optStr(fd, 'address'), optStr(fd, 'phone'), optStr(fd, 'email'), fd.get('tax_enabled') === 'on', optStr(fd, 'tax_label'), taxBps, Math.max(0, Number(str(fd, 'grace') || 0)), Math.round(Number(str(fd, 'late_mult') || 100) * 100), optStr(fd, 'terms'), str(fd, 'invoice_prefix') || 'INV', (str(fd, 'booking_prefix') || 'BK').toUpperCase(), ctx.business.id]));
    return 'Settings saved';
  });
}
export default async function Settings({ searchParams }: { searchParams: Promise<any> }) {
  const sp = await searchParams; const ctx = await requireCtx(); const B = ctx.business; const owner = ctx.role === 'OWNER';
  const s = await run(ctx, async (q) => (await q<any>(`select * from business_settings`))[0]);
  const team = await run(ctx, (q) => q<any>(`select full_name, role from memberships order by role, full_name`));
  const dis = !owner;
  return (<><Flash sp={sp} /><PageHeader title="Settings" sub={owner ? 'Business details, billing and rental policies' : 'View only. Ask the owner to change settings.'} />
    <div className="grid gap-4 lg:grid-cols-3"><Card className="lg:col-span-2"><form action={save} className="grid gap-3 md:grid-cols-2">
      <Field label="Business name"><input name="display_name" defaultValue={s.display_name} className="inp" disabled={dis} /></Field><Field label="Phone"><input name="phone" defaultValue={s.phone ?? ''} className="inp" disabled={dis} /></Field>
      <Field label="Address"><input name="address" defaultValue={s.address ?? ''} className="inp" disabled={dis} /></Field><Field label="Email"><input name="email" defaultValue={s.email ?? ''} className="inp" disabled={dis} /></Field>
      <Field label="Booking reference prefix"><input name="booking_prefix" defaultValue={s.booking_prefix} className="inp" disabled={dis} /></Field><Field label="Invoice prefix"><input name="invoice_prefix" defaultValue={s.invoice_prefix} className="inp" disabled={dis} /></Field>
      <Field label="Late fee grace (minutes)" hint="No late fee until this many minutes after the expected return"><input name="grace" type="number" min="0" defaultValue={s.late_grace_minutes} className="inp" disabled={dis} /></Field>
      <Field label="Late fee multiplier (%)" hint="100 = hourly rate per late hour"><input name="late_mult" type="number" min="0" step="any" defaultValue={s.late_fee_multiplier_bps / 100} className="inp" disabled={dis} /></Field>
      <label className="flex min-h-[44px] items-center gap-2 text-sm md:col-span-2"><input type="checkbox" name="tax_enabled" defaultChecked={s.tax_enabled} className="size-5" disabled={dis} />Show tax on invoices (optional; configure the label and rate that apply to you)</label>
      <Field label="Tax label (e.g. GST)"><input name="tax_label" defaultValue={s.tax_label ?? ''} className="inp" disabled={dis} /></Field><Field label="Tax rate (%)"><input name="tax_rate" type="number" min="0" max="100" step="any" defaultValue={s.tax_rate_bps / 100} className="inp" disabled={dis} /></Field>
      <div className="md:col-span-2"><Field label="Terms shown on receipts"><textarea name="terms" rows={4} defaultValue={s.terms ?? ''} className="inp" disabled={dis} /></Field></div>
      {owner && <div className="md:col-span-2"><Submit>Save settings</Submit></div>}</form></Card>
      <div className="space-y-4"><Card><h3 className="mb-2 font-semibold">Team</h3>{team.map((t: any, i: number) => <div key={i} className="flex justify-between border-b border-slate-100 py-1.5 text-sm last:border-0"><span>{t.full_name}</span><Badge s={t.role} tone={t.role === 'OWNER' ? 'blue' : 'gray'} /></div>)}<p className="mt-2 text-xs text-slate-500">Staff cannot refund deposits, restrict customers, adjust the ledger, edit the fleet or view ID documents.</p></Card>
        <Card><h3 className="mb-2 font-semibold">Integrations</h3>{integrationStatus().map((i) => <div key={i.name} className="flex items-center justify-between border-b border-slate-100 py-1.5 text-sm last:border-0"><span>{i.name}</span><Badge s={i.state} tone={i.state === 'CONNECTED' ? 'green' : 'amber'} /></div>)}<p className="mt-2 text-xs text-slate-500">Pending items are not active. No messages are sent until configured and tested.</p></Card></div></div></>);
}
