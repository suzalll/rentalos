/* Demo seed. Creates a clearly identified DEMO business with sample data through the real business functions. Demo mode only. */
import { admin, withUser, demoSeedAllowed, isDemo, engine } from '../lib/db';
import { hashPassword } from '../lib/auth';
import crypto from 'node:crypto';

import fs from 'node:fs';
import path from 'node:path';

/** supabase mode: apply supabase/migrations once each (tracked in _rentalos_migrations). Demo mode migrates itself. */
async function migrate() {
  if (isDemo) return;
  const e = await engine();
  await e.raw(`create table if not exists _rentalos_migrations (name text primary key, applied_at timestamptz not null default now())`);
  const done = new Set((await e.raw<{ name: string }>(`select name from _rentalos_migrations`)).map((r) => r.name));
  const dir = path.join(process.cwd(), 'supabase', 'migrations');
  for (const f of fs.readdirSync(dir).sort()) {
    if (done.has(f)) continue;
    console.log('applying', f);
    await e.tx(async (q) => { await q(fs.readFileSync(path.join(dir, f), 'utf8')); await q(`insert into _rentalos_migrations(name) values ($1)`, [f]); });
  }
  console.log('migrations up to date');
}
const H = 3600e3;
const hourNow = Math.floor(Date.now() / H) * H;
const at = (hoursFromNow: number) => new Date(hourNow + hoursFromNow * H).toISOString();
const R = (n: number) => n * 100;

async function main() {
  await engine();
  await migrate();
  if (!demoSeedAllowed) { console.log('Demo seed skipped (set ALLOW_DEMO_SEED=1 for labelled demo data).'); return; }
  const exists = await admin((q) => q<any>(`select 1 from businesses limit 1`));
  if (exists.length) { console.log('Already seeded.'); return; }
  const biz = crypto.randomUUID(), owner = crypto.randomUUID(), staff = crypto.randomUUID();
  await admin(async (q) => {
    await q(`insert into businesses(id,name) values ($1,'Demo Rentals')`, [biz]);
    await q(`insert into business_settings(business_id,display_name,address,phone,email,demo_mode,terms) values ($1,'Demo Rentals (sample data)','12 Main Road, Sample City','+91 90000 00000','hello@demo.rentalos',true,$2)`, [biz, 'Vehicle must be returned in the condition recorded at pickup.\nLate returns are charged hourly after the grace period.\nSecurity deposit is refundable after return inspection.']);
    await q(`insert into memberships(user_id,business_id,role,full_name) values ($1,$3,'OWNER','Demo Owner'),($2,$3,'STAFF','Demo Staff')`, [owner, staff, biz]);
    await q(`insert into demo_users(user_id,email,password_hash) values ($1,'owner@demo.rentalos',$3),($2,'staff@demo.rentalos',$3)`, [owner, staff, hashPassword('Demo@2026')]);
  });
  const O = <T,>(fn: (q: any) => Promise<T>) => withUser(owner, fn);
  const S = <T,>(fn: (q: any) => Promise<T>) => withUser(staff, fn);

  const vdefs: any[] = [
    ['Maruti Swift Dzire', 'Dzire VXi', 'Maruti', 'CAR', 'DL01CA1001', 150, 1800, 10500, 5000, 24000],
    ['Toyota Innova Crysta', 'Crysta GX', 'Toyota', 'CAR', 'DL01CB2002', 250, 3000, 18000, 10000, 41000],
    ['Mahindra Bolero Pickup', 'Maxx', 'Mahindra', 'COMMERCIAL', 'DL01GC3003', 0, 3500, 21000, 10000, 63000],
    ['Tata Ace Mini Truck', 'Ace Gold', 'Tata', 'COMMERCIAL', 'DL01GD4004', 200, 2500, 15000, 8000, 38000],
    ['Royal Enfield Classic 350', 'Classic 350', 'Royal Enfield', 'BIKE', 'DL01BE5005', 100, 1200, 7000, 3000, 12000],
    ['Bajaj Pulsar 150', 'Pulsar 150', 'Bajaj', 'BIKE', 'DL01BP6006', 60, 700, 4000, 2000, 18000],
    ['Honda Activa 6G', 'Activa 6G', 'Honda', 'SCOOTER', 'DL01SA7007', 40, 450, 2500, 1500, 9000],
    ['TVS Jupiter', 'Jupiter ZX', 'TVS', 'SCOOTER', 'DL01SJ8008', 40, 450, 2500, 1500, 7000],
  ];
  const V: Record<string, string> = {}; const odo: Record<string, number> = {};
  for (const [name, model, brand, cat, reg, h, d, w, dep, km] of vdefs) {
    const id = (await O((q) => q(`insert into vehicles(business_id,name,model,brand,category,registration_no,rate_hour,rate_day,rate_week,deposit,odometer_km,description) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'Demo vehicle') returning id`, [biz, name, model, brand, cat, reg, R(h), R(d), R(w), R(dep), km])))[0].id;
    V[reg] = id; odo[reg] = km;
  }
  const doc = (reg: string, type: string, no: string, days: number) => O((q) => q(`insert into vehicle_documents(business_id,vehicle_id,doc_type,doc_number,expires_on) values ($1,$2,$3,$4,current_date + $5::int)`, [biz, V[reg], type, no, days]));
  for (const reg of Object.keys(V)) { await doc(reg, 'Insurance', 'INS-' + reg.slice(-4), 120 + Math.floor(Math.random() * 200)); await doc(reg, 'PUC', 'PUC-' + reg.slice(-4), 60 + Math.floor(Math.random() * 100)); }
  await doc('DL01CA1001', 'Insurance (renewal)', 'INS-1001R', 12);
  await doc('DL01GC3003', 'PUC (renewal)', 'PUC-3003R', -3);
  await O((q) => q(`insert into maintenance_reminders(business_id,vehicle_id,title,due_on) values ($1,$2,'Oil change and service',current_date+6),($1,$3,'Tyre rotation',current_date+30)`, [biz, V['DL01BE5005'], V['DL01CB2002']]));

  const cdefs = [['Rahul Verma', '9810011001'], ['Priya Singh', '9810011002'], ['Amit Khanna', '9810011003'], ['Sneha Kapoor', '9810011004'], ['Vikram Joshi', '9810011005'], ['Neha Gupta', '9810011006'], ['Arjun Mehta', '9810011007'], ['Kabir Sharma', '9810011008']];
  const C: string[] = [];
  for (const [n, p] of cdefs) C.push((await S((q) => q(`insert into customers(business_id,full_name,phone,id_verified,licence_verified) values ($1,$2,$3,true,true) returning id`, [biz, n, p])))[0].id);

  const book = async (c: number, reg: string, s: number, e: number, opts: { confirm?: boolean } = {}) =>
    (await S((q) => q(`select * from create_booking($1,$2,$3,$4,'Walk-in',$5)`, [C[c], V[reg], at(s), at(e), opts.confirm ?? true])))[0];
  const pick = (b: any, reg: string, mins = 0) => S((q) => q(`select pickup_vehicle($1,$2,75::smallint,$3::jsonb,$4,true,'Customer')`, [b.id, odo[reg], '{"Tyres":"OK","Body / exterior":"OK"}', 'Minor existing scratch on rear bumper']));
  const ret = async (b: any, reg: string, atH: number, km: number) => { odo[reg] += km; await S((q) => q(`select return_vehicle($1,$2,50::smallint,$3::jsonb,$4,true,'Customer',$5)`, [b.id, odo[reg], '{"Tyres":"OK","Body / exterior":"OK"}', null, at(atH)])); };
  const payAll = async (b: any, adv: number) => {
    await S((q) => q(`select record_payment($1,'DEPOSIT_IN',$2,'CASH','Deposit')`, [b.id, b.deposit_amount]));
    if (adv > 0) await S((q) => q(`select record_payment($1,'ADVANCE',$2,'UPI','Advance')`, [b.id, adv]));
  };
  const settle = async (b: any) => { const f = (await S((q) => q(`select * from booking_financials where booking_id=$1`, [b.id])))[0]; if (Number(f.outstanding) > 0) await S((q) => q(`select record_payment($1,'RENTAL_PAYMENT',$2,'CASH','Balance')`, [b.id, f.outstanding])); };
  const refund = async (b: any) => { const f = (await S((q) => q(`select * from booking_financials where booking_id=$1`, [b.id])))[0]; await O((q) => q(`select refund_deposit($1,$2,'CASH','Deposit returned')`, [b.id, f.deposit_held])); };

  // history (past completed rentals)
  const hist: [number, string, number, number, number, number][] = [
    [0, 'DL01CA1001', -24 * 24, -24 * 22, 380, 0], [1, 'DL01CB2002', -24 * 20, -24 * 17, 520, 0], [2, 'DL01BE5005', -24 * 18, -24 * 16, 210, 0],
    [3, 'DL01SA7007', -24 * 15, -24 * 14, 60, 0], [4, 'DL01CA1001', -24 * 12, -24 * 9, 600, 3], [0, 'DL01BP6006', -24 * 10, -24 * 8, 190, 0],
    [5, 'DL01GC3003', -24 * 9, -24 * 7, 140, 0], [6, 'DL01SJ8008', -24 * 6, -24 * 5, 55, 0], [7, 'DL01BE5005', -24 * 5, -24 * 3, 220, 0],
    [1, 'DL01CB2002', -24 * 4, -24 * 2, 410, 0],
  ];
  for (const [c, reg, s, e, km, lateH] of hist) {
    const b = await book(c, reg, s, e); await payAll(b, Math.round(Number(b.base_amount) / 2));
    await pick(b, reg); await ret(b, reg, e + lateH, km); await settle(b);
    if (lateH === 0) await refund(b);
  }
  // active now (Innova, due tomorrow), overdue (Pulsar, due 3h ago), confirmed today and tomorrow, one cancelled
  const act = await book(2, 'DL01CB2002', -20, 28); await payAll(act, R(2000)); await pick(act, 'DL01CB2002');
  const od = await book(6, 'DL01BP6006', -30, -3); await payAll(od, R(300)); await pick(od, 'DL01BP6006');
  const t1 = await book(3, 'DL01CA1001', 3, 27); await payAll(t1, R(1000));
  const t2 = await book(0, 'DL01BE5005', 20, 44); await payAll(t2, R(500));
  const cx = await book(5, 'DL01SA7007', 50, 70); await S((q) => q(`select cancel_booking($1,'Customer changed plans')`, [cx.id]));
  await O((q) => q(`update vehicles set status='MAINTENANCE' where id=$1`, [V['DL01GD4004']]));
  await O((q) => q(`select record_expense($1,'Service','Full service',$2,'CASH',current_date - 5)`, [V['DL01CA1001'], R(2400)]));
  await O((q) => q(`select record_expense($1,'Fuel','Fuel for pickup',$2,'CASH',current_date - 3)`, [V['DL01GC3003'], R(900)]));
  await O((q) => q(`select record_expense(null,'Office','Shop rent (sample)',$1,'UPI',current_date - 2)`, [R(8000)]));
  await O((q) => q(`select mark_overdue()`));
  // sample customer enquiry
  await admin((q) => q(`insert into customer_enquiries(business_id,name,phone,vehicle_category,from_date,to_date,message,source) values ($1,'Walk-in enquiry','9810099999','SCOOTER',current_date+2,current_date+4,'Asked about weekly scooter rates','WEB')`, [biz]));
  // backdate ledger and history timestamps so reports look realistic (demo seed only)
  await admin(async (q) => {
    await q(`alter table ledger_entries disable trigger ledger_no_update`);
    await q(`update ledger_entries l set txn_at = case
        when l.type in ('DEPOSIT_IN','ADVANCE') then b.start_at
        else coalesce(b.actual_return_at, b.start_at) end from bookings b where b.id = l.booking_id and b.start_at < now() - interval '1 hour'`);
    await q(`alter table ledger_entries enable trigger ledger_no_update`);
  });
  console.log('Seeded demo business. Login owner@demo.rentalos / Demo@2026');
}
main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
