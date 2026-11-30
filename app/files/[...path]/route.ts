import { currentUserId } from '@/lib/auth';
import { withUser } from '@/lib/db';
import { readUpload } from '@/lib/storage';

// Authenticated, tenant-checked file access. A file is served only if a database row the caller can see (RLS) references it.
export async function GET(_: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const uid = await currentUserId();
  if (!uid) return new Response('Unauthorized', { status: 401 });
  const rel = (await params).path.join('/');
  const ok = await withUser(uid, async (q) => {
    const r = await q<any>(`select 1 from (select storage_path from inspection_photos union all select storage_path from vehicle_photos union all select storage_path from customer_documents union all select storage_path from vehicle_documents where storage_path is not null) x where storage_path = $1 limit 1`, [rel]);
    if (r.length > 0) return true;
    return (await q<any>(`select portal_doc_path_ok($1) ok`, [rel]).catch(() => []))[0]?.ok === true;
  });
  if (!ok) return new Response('Not found', { status: 404 });
  const f = await readUpload(rel);
  if (!f) return new Response('Not found', { status: 404 });
  return new Response(new Uint8Array(f.data), { headers: { 'content-type': f.type, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' } });
}
