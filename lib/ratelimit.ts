/** Fixed-window limiter, in memory per server instance. Fine for one always-on server. On serverless hosting each instance has its own counters, so a shared store (Postgres or Redis) is needed before relying on it there. */
const buckets = new Map<string, { n: number; reset: number }>();
export function hit(key: string, max: number, windowMs: number, now = Date.now()): { ok: boolean; retryAfter: number } {
  if (buckets.size > 5000) for (const [k, v] of buckets) if (v.reset <= now) buckets.delete(k);
  const b = buckets.get(key); if (!b || b.reset <= now) { buckets.set(key, { n: 1, reset: now + windowMs }); return { ok: true, retryAfter: 0 }; }
  b.n++; return b.n <= max ? { ok: true, retryAfter: 0 } : { ok: false, retryAfter: Math.ceil((b.reset - now) / 1000) };
}
export const clientIp = (h: Headers) => (h.get('x-forwarded-for') || '').split(',')[0].trim() || h.get('x-real-ip') || 'unknown';
export const tooMany = (s: number) => new Response('too many requests', { status: 429, headers: { 'retry-after': String(s) } });
export const _reset = () => buckets.clear();
