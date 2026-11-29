import Link from 'next/link';
import { requireCtx, run } from '@/lib/auth';
import { dOnly } from '@/lib/format';
import { Badge, Empty, PageHeader, Table, Td } from '@/components/ui';
import { Flash } from '@/components/flash';

export default async function Documents({ searchParams }: { searchParams: Promise<any> }) {
  const sp = await searchParams; const ctx = await requireCtx(); const tz = ctx.business.timezone;
  const rows = await run(ctx, (q) => q<any>(`select d.*, v.name vname, v.registration_no, (d.expires_on - current_date) days from vehicle_documents d join vehicles v on v.id=d.vehicle_id order by d.expires_on nulls last`));
  return (<><Flash sp={sp} /><PageHeader title="Vehicle documents" sub="Insurance, PUC and other expiries. Add documents from each vehicle page." />
    {rows.length === 0 ? <Empty title="No documents recorded" hint="Open a vehicle and add its insurance, PUC or permit." /> : <Table head={['Vehicle', 'Document', 'Number', 'Expires', 'Status']}>{rows.map((r: any) => (
      <tr key={r.id}><Td><Link className="text-brand" href={`/vehicles/${r.vehicle_id}`}>{r.vname}</Link> <span className="text-xs text-slate-400">{r.registration_no}</span></Td><Td>{r.doc_type}</Td><Td>{r.doc_number ?? '-'}</Td><Td>{r.expires_on ? dOnly(r.expires_on, tz) : '-'}</Td>
        <Td>{r.days == null ? <Badge s="NO EXPIRY" /> : r.days < 0 ? <Badge s={`EXPIRED ${-r.days}d ago`} tone="red" /> : r.days <= 30 ? <Badge s={`${r.days}d left`} tone="amber" /> : <Badge s="OK" tone="green" />}</Td></tr>))}</Table>}</>);
}
