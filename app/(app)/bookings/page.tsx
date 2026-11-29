import Link from 'next/link';
import { requireCtx, run } from '@/lib/auth';
import { dt, rupees } from '@/lib/format';
import { Badge, Empty, PageHeader, Table, Td } from '@/components/ui';
import { Flash } from '@/components/flash';

const barTone: Record<string, string> = { CONFIRMED: 'bg-blue-500', ACTIVE: 'bg-amber-500', OVERDUE: 'bg-red-500', COMPLETED: 'bg-emerald-500', DRAFT: 'bg-slate-400', CANCELLED: 'bg-slate-300' };
const ymd = (d: Date) => d.toISOString().slice(0, 10);

export default async function Bookings({ searchParams }: { searchParams: Promise<any> }) {
  const sp = await searchParams; const ctx = await requireCtx(); const tz = ctx.business.timezone;
  const view = sp.view === 'calendar' ? 'calendar' : 'list';
  const tabs = (
    <div className="mb-4 flex gap-1 rounded-xl bg-slate-200/60 p-1 text-sm font-medium w-fit">
      {[['list', 'List'], ['calendar', 'Calendar']].map(([k, l]) => <Link key={k} href={k === 'list' ? '/bookings' : '/bookings?view=calendar&mode=week'} className={`rounded-lg px-4 py-1.5 ${view === k ? 'bg-white shadow-sm' : 'text-slate-600'}`}>{l}</Link>)}
    </div>);

  if (view === 'list') {
    const rows = await run(ctx, async (q) => { await q(`select mark_overdue()`); return q<any>(
      `select b.id,b.reference,b.status,b.start_at,b.expected_return_at,c.full_name,v.name vehicle,f.base_amount,f.extra_charges,f.outstanding
       from bookings b join customers c on c.id=b.customer_id join vehicles v on v.id=b.vehicle_id join booking_financials f on f.booking_id=b.id
       where ($1::text='' or b.status::text=$1) and ($2::text='' or b.reference ilike '%'||$2||'%' or c.full_name ilike '%'||$2||'%' or v.name ilike '%'||$2||'%' or v.registration_no ilike '%'||$2||'%')
       order by b.start_at desc limit 200`, [sp.status || '', sp.q || '']); });
    return (<><Flash sp={sp} /><PageHeader title="Bookings" actions={<Link href="/bookings/new" className="btn">+ New booking</Link>} />{tabs}
      <form className="mb-4 flex gap-2"><input name="q" defaultValue={sp.q} placeholder="Search reference, customer, vehicle" className="inp" aria-label="Search" />
        <select name="status" defaultValue={sp.status || ''} className="inp max-w-[170px]" aria-label="Status"><option value="">All statuses</option>{['DRAFT', 'CONFIRMED', 'ACTIVE', 'OVERDUE', 'COMPLETED', 'CANCELLED'].map((s) => <option key={s}>{s}</option>)}</select><button className="btn btn-ghost">Go</button></form>
      {rows.length === 0 ? <Empty title="No bookings found" action={<Link href="/bookings/new" className="btn">Create booking</Link>} /> :
        <Table head={['Reference', 'Customer', 'Vehicle', 'Pickup → Return', 'Status', 'Total', 'Balance']}>{rows.map((b: any) => (
          <tr key={b.id}><Td><Link href={`/bookings/${b.id}`} className="font-medium text-brand">{b.reference}</Link></Td><Td>{b.full_name}</Td><Td>{b.vehicle}</Td><Td>{dt(b.start_at, tz)} → {dt(b.expected_return_at, tz)}</Td><Td><Badge s={b.status} /></Td><Td>{rupees(Number(b.base_amount) + Number(b.extra_charges))}</Td><Td>{b.status === 'CANCELLED' ? '-' : rupees(b.outstanding)}</Td></tr>))}</Table>}</>);
  }

  // calendar timeline: vehicles x time
  const mode: 'day' | 'week' | 'month' = ['day', 'week', 'month'].includes(sp.mode) ? sp.mode : 'week';
  const base = sp.date && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) ? new Date(sp.date + 'T00:00:00Z') : new Date(new Date().toLocaleDateString('en-CA', { timeZone: tz }) + 'T00:00:00Z');
  let from = new Date(base), to = new Date(base);
  if (mode === 'day') to.setUTCDate(to.getUTCDate() + 1);
  else if (mode === 'week') { const dow = (from.getUTCDay() + 6) % 7; from.setUTCDate(from.getUTCDate() - dow); to = new Date(from); to.setUTCDate(to.getUTCDate() + 7); }
  else { from.setUTCDate(1); to = new Date(from); to.setUTCMonth(to.getUTCMonth() + 1); }
  const step = (n: number) => { const x = new Date(from); if (mode === 'day') x.setUTCDate(x.getUTCDate() + n); else if (mode === 'week') x.setUTCDate(x.getUTCDate() + 7 * n); else x.setUTCMonth(x.getUTCMonth() + n); return ymd(x); };
  const data = await run(ctx, async (q) => {
    const vs = await q<any>(`select id,name,registration_no,live_status from vehicles_live where status<>'INACTIVE' order by name`);
    const bs = await q<any>(`select b.id,b.reference,b.status,b.vehicle_id, b.start_at, b.expected_return_at, c.full_name,
      extract(epoch from (b.start_at - ($1::timestamp at time zone $3)))::float s_off, extract(epoch from (b.expected_return_at - ($1::timestamp at time zone $3)))::float e_off
      from bookings b join customers c on c.id=b.customer_id where b.status in ('CONFIRMED','ACTIVE','OVERDUE','COMPLETED') and tstzrange(b.start_at, b.expected_return_at) && tstzrange(($1::timestamp at time zone $3), ($2::timestamp at time zone $3))`, [ymd(from), ymd(to), tz]);
    return { vs, bs };
  });
  const span = (+to - +from) / 1000;
  const cols: string[] = [];
  if (mode === 'day') for (let h = 0; h < 24; h += 2) cols.push(`${String(h).padStart(2, '0')}:00`);
  else for (let t = new Date(from); t < to; t.setUTCDate(t.getUTCDate() + 1)) cols.push(t.toLocaleDateString('en-IN', { day: '2-digit', weekday: mode === 'week' ? 'short' : undefined, timeZone: 'UTC' }));
  const label = mode === 'month' ? from.toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : `${from.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', timeZone: 'UTC' })}${mode === 'week' ? ' – ' + new Date(+to - 864e5).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', timeZone: 'UTC' }) : ''}`;
  const minW = mode === 'month' ? 1100 : mode === 'week' ? 760 : 720;
  return (<><Flash sp={sp} /><PageHeader title="Bookings" actions={<Link href="/bookings/new" className="btn">+ New booking</Link>} />{tabs}
    <div className="mb-3 flex flex-wrap items-center gap-2">
      {(['day', 'week', 'month'] as const).map((m) => <Link key={m} href={`/bookings?view=calendar&mode=${m}&date=${ymd(from)}`} className={`btn btn-sm ${mode === m ? '' : 'btn-ghost'}`}>{m[0].toUpperCase() + m.slice(1)}</Link>)}
      <span className="mx-2 flex items-center gap-1"><Link className="btn btn-ghost btn-sm" aria-label="Previous" href={`/bookings?view=calendar&mode=${mode}&date=${step(-1)}`}>‹</Link><b className="min-w-[130px] text-center text-sm">{label}</b><Link className="btn btn-ghost btn-sm" aria-label="Next" href={`/bookings?view=calendar&mode=${mode}&date=${step(1)}`}>›</Link></span>
      <Link className="btn btn-ghost btn-sm" href={`/bookings?view=calendar&mode=${mode}`}>Today</Link></div>
    <div className="overflow-x-auto rounded-2xl bg-white shadow-sm ring-1 ring-slate-200"><div style={{ minWidth: minW }}>
      <div className="flex border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase text-slate-500"><div className="w-36 shrink-0 px-3 py-2">Vehicle</div><div className="relative flex flex-1">{cols.map((c, i) => <div key={i} className="flex-1 border-l border-slate-200 py-2 text-center">{c}</div>)}</div></div>
      {data.vs.map((v: any) => (
        <div key={v.id} className="flex border-b border-slate-100 last:border-0"><Link href={`/vehicles/${v.id}`} className="w-36 shrink-0 px-3 py-3 text-sm"><div className="truncate font-medium">{v.name}</div><div className="truncate text-xs text-slate-400">{v.registration_no}</div></Link>
          <div className="relative flex-1" style={{ minHeight: 48 }}>
            <div className="absolute inset-0 flex">{cols.map((_, i) => <div key={i} className="flex-1 border-l border-slate-100" />)}</div>
            {data.bs.filter((b: any) => b.vehicle_id === v.id).map((b: any) => {
              const l = Math.max(0, (b.s_off / span) * 100), r = Math.min(100, (b.e_off / span) * 100);
              return <Link key={b.id} href={`/bookings/${b.id}`} title={`${b.reference} · ${b.full_name} · ${dt(b.start_at, tz)} → ${dt(b.expected_return_at, tz)}`} className={`absolute top-2 h-8 overflow-hidden rounded-md px-1.5 py-1 text-[11px] font-medium leading-6 text-white ${barTone[b.status]}`} style={{ left: `${l}%`, width: `${Math.max(1.5, r - l)}%` }}>{b.full_name}</Link>; })}
          </div></div>))}
      {data.vs.length === 0 && <div className="p-6 text-sm text-slate-500">Add vehicles to see the calendar.</div>}
    </div></div>
    <div className="mt-3 flex flex-wrap gap-3 text-xs text-slate-600">{['CONFIRMED', 'ACTIVE', 'OVERDUE', 'COMPLETED'].map((s) => <span key={s} className="flex items-center gap-1"><i className={`inline-block size-3 rounded ${barTone[s]}`} />{s}</span>)}</div></>);
      }
