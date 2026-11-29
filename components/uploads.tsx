import { requireCtx, requireOwner, run } from '@/lib/auth';
import { guard } from '@/lib/actions';
import { saveUpload } from '@/lib/storage';
import { Card } from '@/components/ui';
import { Submit } from '@/components/client';

async function addCustomerDoc(id: string, fd: FormData) {
  'use server';
  const ctx = await requireOwner();
  await guard(`/customers/${id}`, async () => {
    const f = fd.get('file'); if (!(f instanceof File) || f.size === 0) throw new Error('VALIDATION: choose a file');
    const type = String(fd.get('doc_type') || '').trim(); if (!['ID proof', 'Driving licence', 'Address proof', 'Other'].includes(type)) throw new Error('VALIDATION: choose a document type');
    const rel = await saveUpload(f, ctx.business.id, 'customer-docs');
    await run(ctx, (q) => q(`insert into customer_documents(business_id,customer_id,doc_type,storage_path) values ($1,$2,$3,$4)`, [ctx.business.id, id, type, rel]));
    return 'Document uploaded (private, owner only)';
  });
}
async function addVehiclePhoto(id: string, fd: FormData) {
  'use server';
  const ctx = await requireCtx();
  await guard(`/vehicles/${id}`, async () => {
    const f = fd.get('file'); if (!(f instanceof File) || f.size === 0) throw new Error('VALIDATION: choose a photo');
    if (!f.type.startsWith('image/')) throw new Error('VALIDATION: photos must be JPG, PNG or WebP');
    const rel = await saveUpload(f, ctx.business.id, 'vehicle-photos');
    await run(ctx, (q) => q(`insert into vehicle_photos(business_id,vehicle_id,storage_path) values ($1,$2,$3)`, [ctx.business.id, id, rel]));
    return 'Photo uploaded';
  });
}
export async function CustomerIdDocs({ id, owner }: { id: string; owner: boolean }) {
  if (!owner) return null; // RLS also blocks non-owners
  const ctx = await requireCtx();
  const docs = await run(ctx, (q) => q<any>(`select * from customer_documents where customer_id=$1 order by created_at desc`, [id]));
  return (<Card className="mt-4"><h3 className="mb-2 font-semibold">ID and licence documents <span className="text-xs font-normal text-slate-500">(owner only, private)</span></h3>
    {docs.length === 0 ? <p className="text-sm text-slate-500">No documents uploaded.</p> : <ul className="mb-3 space-y-1 text-sm">{docs.map((d: any) => <li key={d.id}>{d.doc_type}: <a className="text-brand underline" target="_blank" href={`/files/${d.storage_path}`}>view</a></li>)}</ul>}
    <form action={addCustomerDoc.bind(null, id)} className="flex flex-wrap items-end gap-2"><select name="doc_type" className="inp w-auto"><option>ID proof</option><option>Driving licence</option><option>Address proof</option><option>Other</option></select><input type="file" name="file" accept="image/*,application/pdf" required className="text-sm" /><Submit small>Upload</Submit></form></Card>);
}
export async function VehiclePhotos({ id }: { id: string }) {
  const ctx = await requireCtx();
  const ph = await run(ctx, (q) => q<any>(`select * from vehicle_photos where vehicle_id=$1 order by created_at desc`, [id]));
  return (<Card className="mt-4"><h3 className="mb-2 font-semibold">Photos</h3>
    {ph.length === 0 ? <p className="text-sm text-slate-500">No photos yet.</p> : <div className="mb-3 flex flex-wrap gap-2">{ph.map((p: any) => <a key={p.id} href={`/files/${p.storage_path}`} target="_blank"><img src={`/files/${p.storage_path}`} alt="Vehicle photo" className="h-24 w-32 rounded-lg object-cover ring-1 ring-slate-200" /></a>)}</div>}
    <form action={addVehiclePhoto.bind(null, id)} className="flex flex-wrap items-end gap-2"><input type="file" name="file" accept="image/*" required className="text-sm" /><Submit small>Upload photo</Submit></form></Card>);
}
