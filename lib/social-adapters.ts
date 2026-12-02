/** Instagram and Facebook Page publishing through the Meta Graph API. BUILT FROM META'S PUBLISHED FLOW, NOT LIVE-TESTED: no app review, no real account. Tokens go in the Authorization header. Only ever called by the publisher for owner-approved posts on a Connected account. */
import type { SocialProvider, OutPost } from './social';
const G = 'https://graph.facebook.com/v21.0';
async function post(f: typeof fetch, url: string, token: string, body: Record<string, string>) {
  const r = await f(url, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j: any = await r.json().catch(() => ({})); if (!r.ok) throw new Error(`Meta HTTP ${r.status}${j?.error?.message ? ': ' + String(j.error.message).split(token).join('***').slice(0, 160) : ''}`); return j;
}
/** signUrl turns a private storage path into a short-lived public image URL (Meta must fetch the image). */
export function instagramProvider(c: { access_token: string; ig_user_id: string }, signUrl: (path: string) => Promise<string>, f: typeof fetch = fetch): SocialProvider {
  return { platform: 'INSTAGRAM', async publish(p: OutPost) {
    if (!p.media_paths.length) throw new Error('Instagram needs an image'); if (p.media_paths.length > 1) throw new Error('Carousels are not supported yet: one image per post');
    const c1 = await post(f, `${G}/${encodeURIComponent(c.ig_user_id)}/media`, c.access_token, { image_url: await signUrl(p.media_paths[0]), caption: p.caption }); if (!c1.id) throw new Error('Meta: no creation id');
    const c2 = await post(f, `${G}/${encodeURIComponent(c.ig_user_id)}/media_publish`, c.access_token, { creation_id: String(c1.id) }); if (!c2.id) throw new Error('Meta: no media id'); return { external_id: String(c2.id) }; } };
}
export function facebookProvider(c: { access_token: string; page_id: string }, signUrl: (path: string) => Promise<string>, f: typeof fetch = fetch): SocialProvider {
  return { platform: 'FACEBOOK', async publish(p: OutPost) {
    if (p.media_paths.length > 1) throw new Error('Carousels are not supported yet: one image per post');
    const j = p.media_paths.length ? await post(f, `${G}/${encodeURIComponent(c.page_id)}/photos`, c.access_token, { url: await signUrl(p.media_paths[0]), caption: p.caption }) : await post(f, `${G}/${encodeURIComponent(c.page_id)}/feed`, c.access_token, { message: p.caption });
    const id = j.post_id ?? j.id; if (!id) throw new Error('Meta: no post id'); return { external_id: String(id) }; } };
}
