import { requireCtx, run, type Ctx } from './auth';
import { guard } from './actions';
import type { Q } from './db';
/** Run one database call as the signed-in user (RLS applies), then redirect back with a message. All approval buttons go through this and call the existing database functions. */
export async function act(back: string, msg: string | ((r: any) => string), fn: (q: Q, ctx: Ctx) => Promise<unknown>): Promise<never> {
  const ctx = await requireCtx();
  return guard(back, async () => { const r = await run(ctx, (q) => fn(q, ctx)); return typeof msg === 'function' ? msg(r) : msg; });
}
export const isOps = (ctx: Ctx) => ctx.role !== 'STAFF';
