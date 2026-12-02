import { requireOwner, run } from '@/lib/auth';
import { act } from '@/lib/act';
import { integrationStates } from '@/lib/integration-state';
import { dt, rupees } from '@/lib/format';
import { Badge, Card, Empty, Field, PageHeader, Stat, Table, Td } from '@/components/ui';
import { IntBadge, Notice, Section, ActBtn, Tabs } from '@/components/ui2';
import { Flash } from '@/components/flash';
export const dynamic = 'force-dynamic';
const B = (t: string) => `/marketing?tab=${t}`;
async function connect(fd: FormData) { 'use server'; await act(B('social'), 'Account added as PENDING_CONFIG. No login is stored here.', (q) => q(`select social_connect_account($1,$2)`, [String(fd.get('platform')), String(fd.get('label'))])); }
async function drafts(fd: FormData) { 'use server'; await act(B('social'), (r: any) => Number(r?.[0]?.n) > 0 ? `${Number(r[0].n)} draft(s) created from vehicles with real photos.` : 'No new drafts. Only available vehicles with a photo qualify, and existing drafts are not repeated.', (q) => q(`select social_generate_drafts($1) n`, [String(fd.get('id'))])); }
async function decide(fd: FormData) { 'use server'; const ok = fd.get('ok') === '1'; const w = String(fd.get('when') || '') || null;
  await act(B('social'), ok ? 'Approved. It is published only when the account is configured and the time arrives.' : 'Rejected.', (q) => q(`select social_decide($1,$2,$3)`, [String(fd.get('id')), ok, w])); }
async function edit(fd: FormData) { 'use server'; await act(B('social'), 'Caption saved. It needs approval again.', (q) => q(`select social_edit($1,$2)`, [String(fd.get('id')), String(fd.get('caption'))])); }
async function resched(fd: FormData) { 'use server'; await act(B('social'), 'Rescheduled.', (q) => q(`select social_reschedule($1,$2)`, [String(fd.get('id')), String(fd.get('when'))])); }
async function recommend() { 'use server'; const to = new Date(), from = new Date(Date.now() - 30 * 864e5); const f = (x: Date) => x.toISOString().slice(0, 10);
  await act(B('ads'), (r: any) => Number(r?.[0]?.n) > 0 ? `${Number(r[0].n)} new recommendation(s).` : 'No new recommendations. Nothing in your ad data calls for one.', (q) => q(`select ads_recommend($1,$2) n`, [f(from), f(to)])); }
async function adDecide(fd: FormData) { 'use server'; const ok = fd.get('ok') === '1'; await act(B('ads'), ok ? 'Recorded. Change the budget in the ad account yourself; nothing was changed for you.' : 'Rejected.', (q) => q(`select ads_decide($1,$2)`, [String(fd.get('id')), ok])); }
async function target(fd: FormData) { 'use server'; await act(B('ads'), 'Targets saved.', (q, ctx) => q(`update business_settings set ads_target_cpb_paise=$1, ads_min_spend_paise=$2 where business_id=$3`, [Math.round(Number(fd.get('cpb')) * 100), Math.round(Number(fd.get('min')) * 100), ctx.business.id])); }

export default async function Marketing({ searchParams }: { searchParams: Promise<any> }) {
  const sp = await searchParams; const ctx = await requireOwner(); const tz = ctx.business.timezone;
  const tab = ['social', 'ads'].includes(sp.tab) ? sp.tab : 'social';
  const to = new Date(), from = new Date(Date.now() - 30 * 864e5); const f = (x: Date) => x.toISOString().slice(0, 10);
  const d = await run(ctx, async (q) => ({ st: await integrationStates(q, true),
    accounts: await q<any>(`select * from social_accounts order by created_at`),
    posts: await q<any>(`select p.*, a.platform, v.name vname from social_posts p join social_accounts a on a.id=p.account_id left join vehicles v on v.id=p.vehicle_id order by p.created_at desc limit 60`),
    rep: await q<any>(`select * from ads_attribution_report($1,$2)`, [f(from), f(to)]),
    recs: await q<any>(`select r.*, c.name from ad_recommendations r join ad_campaigns c on c.id=r.campaign_id order by r.created_at desc limit 30`),
    s: (await q<any>(`select ads_target_cpb_paise, ads_min_spend_paise from business_settings limit 1`))[0] }));
  const tot = d.rep.reduce((a: any, r: any) => ({ s: a.s + Number(r.spend_paise), b: a.b + Number(r.confirmed_bookings), r: a.r + Number(r.revenue_paise) }), { s: 0, b: 0, r: 0 });
  return (<><Flash sp={sp} /><PageHeader title="Marketing command centre" sub="Social calendar, ads and attribution. Real data only." />
    <Tabs base="/marketing" cur={tab} tabs={[['social', 'Social and creatives'], ['ads', 'Ads and attribution']]} />
    {tab === 'social' && <>
      <Notice>Nothing is published without your approval. Creatives are your <b>real vehicle photos</b> and stored rates only. No discounts, reviews or claims are invented. Publishing adapters for Instagram, Facebook and Google Business are <b>not built or live-tested</b>, so approved posts wait.</Notice>
      <Section title="Accounts"><div className="grid gap-3 md:grid-cols-2">
        <Card>{d.accounts.length === 0 ? <div className="text-sm text-slate-500">No accounts added.</div> : d.accounts.map((a: any) => <div key={a.id} className="flex items-center justify-between border-b border-slate-100 py-2 text-sm last:border-0"><span>{a.platform} · {a.label}</span><span className="flex items-center gap-2"><IntBadge s={d.st[a.platform.toLowerCase()] ?? 'NOT CONFIGURED'} /><ActBtn action={drafts} fields={{ id: a.id }} label="Create drafts" ghost /></span></div>)}</Card>
        <Card><form action={connect} className="space-y-2"><Field label="Add account (OAuth later, never a password)"><select name="platform" className="inp"><option value="INSTAGRAM">Instagram</option><option value="FACEBOOK">Facebook</option><option value="GOOGLE_BUSINESS">Google Business</option></select></Field><Field label="Label"><input name="label" required className="inp" placeholder="@yourshop" /></Field><button className="btn btn-sm">Add</button></form></Card></div></Section>
      <Section title="Post calendar">{d.posts.length === 0 ? <Empty title="No posts yet" hint="Add an account, then create drafts from vehicles that have photos." /> : <div className="grid gap-3 md:grid-cols-2">{d.posts.map((p: any) => (
        <Card key={p.id} className="min-w-0"><div className="flex flex-col gap-3 sm:flex-row">{p.media_paths?.[0] && <img src={`/files/${p.media_paths[0]}`} alt={p.vname ?? 'vehicle'} className="h-24 w-24 shrink-0 rounded-lg bg-slate-100 object-cover" />}
          <div className="min-w-0 flex-1"><div className="mb-1 flex items-center gap-2"><Badge s={p.status} tone={p.status === 'APPROVED' ? 'green' : p.status === 'PENDING_APPROVAL' ? 'amber' : p.status === 'PUBLISHED' ? 'blue' : 'gray'} /><span className="text-xs text-slate-500">{p.platform}{p.scheduled_for && ` · ${dt(p.scheduled_for, tz)}`}</span></div>
            <form action={edit} className="space-y-1"><input type="hidden" name="id" value={p.id} /><textarea name="caption" aria-label="Caption" defaultValue={p.caption} rows={3} className="inp text-sm" disabled={p.status === 'PUBLISHED'} />{p.status !== 'PUBLISHED' && <button className="btn btn-ghost btn-sm">Save caption</button>}</form></div></div>
          {p.status === 'PENDING_APPROVAL' && <form action={decide} className="mt-2 flex flex-wrap items-end gap-2"><input type="hidden" name="id" value={p.id} /><label className="text-xs">Post at (optional)<input type="datetime-local" name="when" className="inp" /></label><button name="ok" value="1" className="btn btn-sm">Approve</button><button name="ok" value="0" className="btn btn-sm btn-ghost">Reject</button></form>}
          {p.status === 'APPROVED' && <form action={resched} className="mt-2 flex items-end gap-2"><input type="hidden" name="id" value={p.id} /><input type="datetime-local" name="when" aria-label="New post time" required className="inp" /><button className="btn btn-ghost btn-sm">Reschedule</button></form>}
          {p.error && <div className="mt-1 text-xs text-red-600">{p.error}</div>}</Card>))}</div>}</Section></>}
    {tab === 'ads' && <>
      <Notice>Meta Ads sync is built against mocked responses and Google Ads is an interface only. Figures below come from rows already in your database. With no ad data connected, this page stays empty. Approving a recommendation only records your decision, it never changes a campaign.</Notice>
      <div className="mb-4 grid grid-cols-2 gap-2 md:grid-cols-4"><Stat label="Spend (30d)" value={rupees(tot.s)} /><Stat label="Confirmed bookings" value={tot.b} /><Stat label="Cost per booking" value={tot.b ? rupees(Math.round(tot.s / tot.b)) : '-'} /><Stat label="ROAS" value={tot.s ? (tot.r / tot.s).toFixed(2) : '-'} sub="rental revenue / spend" /></div>
      <Section title="Campaigns and attribution (last 30 days)">{d.rep.length === 0 ? <Empty title="No campaigns" hint="Campaigns appear after an ad account is synced." /> :
        <Table head={['Campaign', 'Spend', 'Clicks', 'Bookings', 'Revenue', 'Cost/booking', 'ROAS', 'Contribution ROAS']}>{d.rep.map((r: any) => <tr key={r.campaign_id}><Td>{r.name}<div className="text-[11px] text-slate-500">{r.platform}</div></Td><Td>{rupees(r.spend_paise)}</Td><Td>{r.clicks}</Td><Td>{r.confirmed_bookings}</Td><Td>{rupees(r.revenue_paise)}</Td><Td>{r.cost_per_booking_paise != null ? rupees(r.cost_per_booking_paise) : '-'}</Td><Td>{r.roas ?? '-'}</Td><Td>{r.contribution_roas ?? '-'}</Td></tr>)}</Table>}</Section>
      <Section title="Recommendations" hint="Rules over your own numbers. Below your minimum spend it only says it needs more data."><div className="mb-2"><ActBtn action={recommend} label="Refresh recommendations" small={false} /></div>
        {d.recs.length === 0 ? <Empty title="None yet" /> : <div className="space-y-2">{d.recs.map((r: any) => <Card key={r.id}><div className="flex flex-wrap items-center justify-between gap-2"><div className="text-sm"><b>{r.kind.replace(/_/g, ' ')}</b> · {r.name}<div className="text-xs text-slate-600">{r.reason}</div></div>
          {r.status === 'PENDING_APPROVAL' ? <div className="flex gap-2">{r.kind !== 'NEEDS_MORE_DATA' && <ActBtn action={adDecide} fields={{ id: r.id, ok: '1' }} label="Approve" />}<ActBtn action={adDecide} fields={{ id: r.id, ok: '0' }} label={r.kind === 'NEEDS_MORE_DATA' ? 'Dismiss' : 'Reject'} ghost /></div> : <Badge s={r.status} />}</div></Card>)}</div>}</Section>
      <Section title="Targets"><Card><form action={target} className="flex flex-wrap items-end gap-3"><label className="text-sm">Target cost per booking (₹)<input name="cpb" type="number" min={0} step="1" defaultValue={Number(d.s.ads_target_cpb_paise) / 100} className="inp" /></label><label className="text-sm">Minimum spend before judging (₹)<input name="min" type="number" min={0} step="1" defaultValue={Number(d.s.ads_min_spend_paise) / 100} className="inp" /></label><button className="btn">Save</button></form></Card></Section></>}
  </>);
}
