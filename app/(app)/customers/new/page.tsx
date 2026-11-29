import { requireCtx, run } from '@/lib/auth';
import { guard, optStr, str } from '@/lib/actions';
import { Card, Field, PageHeader } from '@/components/ui';
import { Submit } from '@/components/client';
import { Flash } from '@/components/flash';

async function create(fd: FormData) {
  'use server';
  const ctx = await requireCtx();
  const next = str(fd, 'next');
  await guard('/customers/new' + (next ? `?next=${encodeURIComponent(next)}` : ''), async () => {
    const phone = str(fd, 'phone').replace(/[\s-]/g, '');
    if (!str(fd, 'full_name')) throw new Error('VALIDATION: name is required');
    if (!/^\+?\d{7,15}$/.test(phone)) throw new Error('VALIDATION: enter a valid phone number (7-15 digits)');
    const email = optStr(fd, 'email'); if (email && !/^\S+@\S+\.\S+$/.test(email)) throw new Error('VALIDATION: invalid email');
    const id = await run(ctx, async (q) => (await q<any>(`insert into customers(business_id,full_name,phone,email,address,notes,birthday) values ($1,$2,$3,$4,$5,$6,$7) returning id`,
      [ctx.business.id, str(fd, 'full_name'), phone, email, optStr(fd, 'address'), optStr(fd, 'notes'), optStr(fd, 'birthday')]))[0].id);
    return { msg: 'Customer added', to: next ? `${next}${next.includes('?') ? '&' : '?'}customer=${id}` : `/customers/${id}` };
  });
}
export default async function NewCustomer({ searchParams }: { searchParams: Promise<any> }) {
  const sp = await searchParams; await requireCtx();
  return (<><Flash sp={sp} /><PageHeader title="New customer" sub="Only collect what you need." />
    <Card className="max-w-xl"><form action={create} className="grid gap-4">
      <input type="hidden" name="next" value={sp.next || ''} />
      <Field label="Full name *"><input name="full_name" required className="inp" autoComplete="off" /></Field>
      <Field label="Phone *" hint="Used for reminders and to spot repeat customers"><input name="phone" required inputMode="tel" className="inp" autoComplete="off" /></Field>
      <Field label="Email (optional)"><input name="email" type="email" className="inp" /></Field>
      <Field label="Address (if needed)"><input name="address" className="inp" /></Field>
      <Field label="Birthday (for offers, optional)"><input name="birthday" type="date" className="inp" /></Field>
      <Field label="Notes"><textarea name="notes" rows={2} className="inp" /></Field>
      <Submit>Save customer</Submit></form></Card></>);
}
