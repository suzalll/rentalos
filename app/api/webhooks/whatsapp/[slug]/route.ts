import { hit, clientIp, tooMany } from '@/lib/ratelimit';
import { handleWebhookGet, handleWebhookPost } from '@/lib/whatsapp/service';
export const dynamic = 'force-dynamic';
export async function GET(req: Request, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params; const rl = hit(`wag:${slug}:${clientIp(req.headers)}`, 60, 60_000); if (!rl.ok) return tooMany(rl.retryAfter); const r = await handleWebhookGet(slug, new URL(req.url).searchParams); return new Response(r.body, { status: r.status });
}
export async function POST(req: Request, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params; const rl = hit(`wa:${slug}:${clientIp(req.headers)}`, 300, 60_000); if (!rl.ok) return tooMany(rl.retryAfter); const raw = await req.text(); if (raw.length > 500_000) return new Response('too large', { status: 413 });
  const r = await handleWebhookPost(slug, raw, req.headers.get('x-hub-signature-256')); return new Response(r.body, { status: r.status });
}
