import Link from 'next/link';
import { requireCtx, run } from '@/lib/auth';
import { rupees } from '@/lib/format';
import { Badge, Empty, PageHeader, Table, Td } from '@/components/ui';
import { Flash } from '@/components/flash';

export default async function Customers({ searchParams }: { searchParams: Promise<any> }) {
  const sp = await searchParams; const ctx = await requireCtx();
  const rows = await run(ctx, (q) => q<any>(
    `select c.*, (select count(*) from bookings b where b.customer_id=c.id and b.status not in ('DRAFT','CANCELLED')) trips,
       (select coalesce(sum(f.outstanding),0) from booking_financials f join bookings b on b.id=f.booking_id where b.customer_id=c.id and f.status in ('ACTIVE','OVERDUE','COMPLETED') and f.outstanding>0) owed
     from customers c where ($1::text='' or c.full_name ilike '%'||$1||'%' or c.phone ilike '%'||$1||'%') and ($2::text='' or ($2='restricted' and c.restricted) or ($2='repeat' and (select count(*) from bookings b where b.customer_id=c.id and b.status='COMPLETED')>=2))
     order by c.created_at desc limit 200`, [sp.q || '', sp.f || '']));
  return (
    <>
      <Flash sp={sp} />
      <PageHeader title="Customers" sub={`${rows.length} shown`} actions={<Link href="/customers/new" className="btn">+ New customer</Link>} />
      <form className="mb-4 flex gap-2"><input name="q" defaultValue={sp.q} placeholder="Search name or phone" className="inp" aria-label="Search" />
        <select name="f" defaultValue={sp.f || ''} className="inp max-w-[160px]" aria-label="Filter"><option value="">All</option><option value="repeat">Repeat customers</option><option value="restricted">Restricted</option></select><button className="btn btn-ghost">Go</button></form>
      {rows.length === 0 ? <Empty title="No customers found" action={<Link href="/customers/new" className="btn">Add customer</Link>} /> : (
        <Table head={['Name', 'Phone', 'Rentals', 'Owes', 'Flags']}>{rows.map((c: any) => (
          <tr key={c.id}><Td><Link href={`/customers/${c.id}`} className="font-medium text-brand">{c.full_name}</Link></Td><Td>{c.phone}</Td><Td>{c.trips}{c.trips >= 2 && <span className="ml-1 text-xs text-emerald-600">repeat</span>}</Td><Td>{Number(c.owed) ? rupees(c.owed) : '-'}</Td>
            <Td className="space-x-1">{c.restricted && <Badge s="RESTRICTED" tone="red" />}{c.id_verified && <Badge s="ID ✓" tone="green" />}{c.licence_verified && <Badge s="DL ✓" tone="green" />}</Td></tr>))}</Table>)}
    </>
  );
}
