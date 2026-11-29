import { redirect, unstable_rethrow } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { friendlyError } from './db';

/** Run a server action body; on success redirect with ?ok=, on failure redirect back with ?err= (never a stack trace). */
export async function guard(back: string, fn: () => Promise<string | { msg: string; to?: string } | void>): Promise<never> {
  let msg = 'Saved'; let to = back;
  try {
    const r = await fn();
    if (typeof r === 'string') msg = r; else if (r) { msg = r.msg; if (r.to) to = r.to; }
  } catch (e: any) {
    unstable_rethrow(e);
    if (process.env.NODE_ENV !== 'production') console.error('[action error]', e?.message);
    const sep = back.includes('?') ? '&' : '?';
    redirect(`${back}${sep}err=${encodeURIComponent(friendlyError(e))}`);
  }
  revalidatePath('/', 'layout');
  const sep = to.includes('?') ? '&' : '?';
  redirect(`${to}${sep}ok=${encodeURIComponent(msg)}`);
}
export const str = (fd: FormData, k: string) => String(fd.get(k) ?? '').trim();
export const optStr = (fd: FormData, k: string) => { const v = str(fd, k); return v === '' ? null : v; };
