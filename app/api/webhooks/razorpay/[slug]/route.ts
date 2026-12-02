import { hit, clientIp, tooMany } from '@/lib/ratelimit';
import { handleRazorpayWebhook } from '@/lib/payments/service';
export const dynamic = 'force-dynamic';
export async function POST(req: Request, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params; const rl = hit(`rzp:${slug}:${clientIp(req.headers)}`, 300, 60_000); if (!rl.ok) return tooMany(rl.retryAfter);
  const raw = await req.text();
  if (raw.length > 200_000) return new Response('too large', { status: 413 });
  const r = await handleRazorpayWebhook(slug, raw, req.headers.get('x-razorpay-signature'), req.headers.get('x-razorpay-event-id'));
  return new Response(r.body, { status: r.status });
}
