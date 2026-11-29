import { requireCtx, run } from './auth';
import { guard, str } from './actions';
import { saveUpload } from './storage';
import { CHECKLIST } from '@/components/inspection';

export async function submitInspection(kind: 'PICKUP' | 'RETURN', id: string, fd: FormData) {
  const ctx = await requireCtx();
  await guard(`/bookings/${id}/${kind === 'PICKUP' ? 'pickup' : 'return'}`, async () => {
    const files = (fd.getAll('photos') as File[]).filter((f) => f && f.size > 0);
    const checked = new Set(fd.getAll('chk').map(String));
    const checklist = Object.fromEntries(CHECKLIST.map((c) => [c, checked.has(c) ? 'OK' : 'ISSUE']));
    const paths: string[] = [];
    for (const f of files.slice(0, 10)) paths.push(await saveUpload(f, ctx.business.id, `inspections/${id}`));
    const fn = kind === 'PICKUP' ? 'pickup_vehicle' : 'return_vehicle';
    await run(ctx, async (q) => {
      const [i] = await q<any>(`select * from ${fn}($1,$2,$3::smallint,$4::jsonb,$5,$6,$7)`, [id, Number(str(fd, 'odometer')), Number(str(fd, 'fuel')), JSON.stringify(checklist), str(fd, 'damage') || null, fd.get('ack') === 'on', str(fd, 'ack_name')]);
      for (const p of paths) await q(`insert into inspection_photos(business_id, inspection_id, storage_path) values ($1,$2,$3)`, [ctx.business.id, i.id, p]);
    });
    return { msg: kind === 'PICKUP' ? 'Pickup recorded. Vehicle is now rented.' : 'Return recorded. Booking completed.', to: `/bookings/${id}` };
  });
}
