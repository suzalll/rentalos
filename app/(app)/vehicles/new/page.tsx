import { requireOwner, run } from '@/lib/auth';
import { guard, optStr, str } from '@/lib/actions';
import { toPaise } from '@/lib/format';
import { PageHeader, Card, Field } from '@/components/ui';
import { Submit } from '@/components/client';
import { Flash } from '@/components/flash';

async function create(fd: FormData) {
  'use server';
  const ctx = await requireOwner();
  await guard('/vehicles/new', async () => {
    const name = str(fd, 'name'), reg = str(fd, 'registration_no').toUpperCase();
    if (!name || !reg) throw new Error('VALIDATION: name and registration number are required');
    const id = await run(ctx, async (q) => (await q<any>(
      `insert into vehicles(business_id,name,model,brand,category,registration_no,description,rate_hour,rate_day,rate_week,deposit,odometer_km,status)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) returning id`,
      [ctx.business.id, name, optStr(fd, 'model'), optStr(fd, 'brand'), str(fd, 'category'), reg, optStr(fd, 'description'),
        toPaise(fd.get('rate_hour')), toPaise(fd.get('rate_day')), toPaise(fd.get('rate_week')), toPaise(fd.get('deposit')), Number(str(fd, 'odometer_km') || 0), str(fd, 'status') || 'AVAILABLE']))[0].id);
    return { msg: 'Vehicle added', to: `/vehicles/${id}` };
  });
}
export default async function NewVehicle({ searchParams }: { searchParams: Promise<any> }) {
  const sp = await searchParams; await requireOwner();
  return (
    <>
      <Flash sp={sp} />
      <PageHeader title="Add vehicle" />
      <Card className="max-w-2xl"><form action={create} className="grid gap-4 md:grid-cols-2">
        <Field label="Vehicle name *"><input name="name" required className="inp" placeholder="e.g. Maruti Swift" /></Field>
        <Field label="Registration number *"><input name="registration_no" required className="inp" placeholder="e.g. DL01AB1234" /></Field>
        <Field label="Brand"><input name="brand" className="inp" /></Field><Field label="Model"><input name="model" className="inp" /></Field>
        <Field label="Category *"><select name="category" className="inp">{['CAR', 'BIKE', 'SCOOTER', 'COMMERCIAL'].map((c) => <option key={c}>{c}</option>)}</select></Field>
        <Field label="Odometer (km)"><input name="odometer_km" type="number" min="0" defaultValue="0" className="inp" /></Field>
        <Field label="Rate per hour (₹)"><input name="rate_hour" type="number" min="0" step="1" defaultValue="0" className="inp" /></Field>
        <Field label="Rate per day (₹)"><input name="rate_day" type="number" min="0" step="1" defaultValue="0" className="inp" /></Field>
        <Field label="Rate per week (₹)"><input name="rate_week" type="number" min="0" step="1" defaultValue="0" className="inp" /></Field>
        <Field label="Security deposit (₹)"><input name="deposit" type="number" min="0" step="1" defaultValue="0" className="inp" /></Field>
        <div className="md:col-span-2"><Field label="Description"><textarea name="description" rows={2} className="inp" /></Field></div>
        <div className="md:col-span-2"><Submit>Save vehicle</Submit></div>
      </form></Card>
    </>
  );
}
