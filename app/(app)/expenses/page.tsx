import { requireOwner, run } from '@/lib/auth';
import { guard, optStr, str } from '@/lib/actions';
import { dOnly, rupees, toPaise } from '@/lib/format';
import { Card, Empty, Field, PageHeader, Table, Td } from '@/components/ui';
import { Submit } from '@/components/client';
import { Flash } from '@/components/flash';

async function add(fd: FormData) {
  'use server';
  const ctx = await requireOwner();
  await guard('/expenses', async () => {
    await run(ctx, (q) => q(`select record_expense($1,$2,$3,$4,$5::pay_method,$6)`, [optStr(fd, 'vehicle'), str(fd, 'category'), optStr(fd, 'desc'), toPaise(fd.get('amount')), str(fd, 'method'), str(fd, 'date')]));
    return 'Expense recorded';
  });
}
export default async function Expenses({ searchParams }: { searchParams: Promise<any> }) {
  const sp = await searchParams; const ctx = await requireOwner(); const tz = ctx.business.timezone;
  const today = new Date().toLocaleDateString('en-CA', { timeZone: tz });
  const d = await run(ctx, async (q) => ({ vs: await q<any>(`select id,name,registration_no from vehicles order by name`),
    ex: await q<any>(`select e.*, v.name vname from expenses e left join vehicles v on v.id=e.vehicle_id order by e.spent_on desc, e.created_at desc limit 200`),
    cats: await q<any>(`select category, sum(amount) t from expenses where spent_on >= date_trunc('month', current_date) group by 1 order by 2 desc`) }));
  return (<><Flash sp={sp} /><PageHeader title="Expenses" sub="Only expenses you record are counted. Nothing is estimated." />
    <div className="grid gap-4 lg:grid-cols-3"><Card className="h-fit"><form action={add} className="space-y-3"><h3 className="font-semibold">Add expense</h3>
      <Field label="Category *"><input name="category" list="cats" required className="inp" placeholder="Fuel, Service, Insurance…" /><datalist id="cats">{['Fuel', 'Service', 'Repair', 'Insurance', 'Challan', 'Cleaning', 'Salary', 'Other'].map((c) => <option key={c} value={c} />)}</datalist></Field>
      <Field label="Amount (₹) *"><input name="amount" type="number" min="1" step="any" required className="inp" /></Field>
      <Field label="Vehicle (optional)"><select name="vehicle" className="inp"><option value="">General business expense</option>{d.vs.map((v: any) => <option key={v.id} value={v.id}>{v.name} · {v.registration_no}</option>)}</select></Field>
      <div className="grid grid-cols-2 gap-2"><Field label="Method"><select name="method" className="inp"><option>CASH</option><option>UPI</option><option>CARD</option></select></Field><Field label="Date"><input name="date" type="date" defaultValue={today} className="inp" /></Field></div>
      <Field label="Description"><input name="desc" className="inp" /></Field><Submit>Save expense</Submit></form></Card>
      <div className="lg:col-span-2">{d.cats.length > 0 && <p className="mb-3 text-sm text-slate-600">This month: {d.cats.map((c: any) => `${c.category} ${rupees(c.t)}`).join(' · ')}</p>}
        {d.ex.length === 0 ? <Empty title="No expenses recorded" /> : <Table head={['Date', 'Category', 'Vehicle', 'Amount', 'Method']}>{d.ex.map((e: any) => (<tr key={e.id}><Td>{dOnly(e.spent_on, tz)}</Td><Td>{e.category}{e.description && <div className="text-xs text-slate-500">{e.description}</div>}</Td><Td>{e.vname ?? '-'}</Td><Td>{rupees(e.amount)}</Td><Td>{e.method ?? '-'}</Td></tr>))}</Table>}</div></div></>);
}
