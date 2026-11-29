import { requireCtx, run } from '@/lib/auth';
import { guard } from '@/lib/actions';
import { dt } from '@/lib/format';
import { Badge, Card, Empty, PageHeader } from '@/components/ui';
import { Submit } from '@/components/client';
import { Flash } from '@/components/flash';

async function setStatus(id: string, fd: FormData) {
  'use server';
  const ctx = await requireCtx();
  const st = String(fd.get('status'));
  if (!['NEW', 'CONTACTED', 'CONVERTED', 'CLOSED'].includes(st)) return;
  await guard('/enquiries', async () => { await run(ctx, (q) => q(`update customer_enquiries set status=$2 where id=$1`, [id, st])); return 'Enquiry updated'; });
}
export default async function Enquiries({ searchParams }: { searchParams: Promise<any> }) {
  const sp = await searchParams; const ctx = await requireCtx(); const tz = ctx.business.timezone;
  const rows = await run(ctx, (q) => q<any>(`select * from customer_enquiries order by created_at desc limit 100`));
  return (<><Flash sp={sp} /><PageHeader title="Enquiries" sub={`Public enquiry page: /enquire/${ctx.business.id}`} />
    {rows.length === 0 ? <Empty title="No enquiries yet" hint="Share the public enquiry link with customers." /> : <div className="space-y-2">{rows.map((e: any) => (
      <Card key={e.id} className="text-sm"><div className="flex flex-wrap items-center justify-between gap-2"><span className="font-semibold">{e.name} · {e.phone}</span><span className="flex items-center gap-2"><Badge s={e.status} /><span className="text-xs text-slate-400">{dt(e.created_at, tz)}</span></span></div>
      <p className="text-slate-600">{e.vehicle_category || 'Any vehicle'}{e.from_date ? ` · ${String(e.from_date).slice(0, 10)}` : ''}{e.to_date ? ` to ${String(e.to_date).slice(0, 10)}` : ''}</p>{e.message && <p className="mt-1">{e.message}</p>}
      <form action={setStatus.bind(null, e.id)} className="mt-2 flex gap-2"><select name="status" defaultValue={e.status} className="inp w-auto">{['NEW', 'CONTACTED', 'CONVERTED', 'CLOSED'].map((s) => <option key={s}>{s}</option>)}</select><Submit ghost small>Update</Submit></form></Card>))}</div>}</>);
}
