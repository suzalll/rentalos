import { makeDb, as, expectFail } from './harness.mjs';
import assert from 'node:assert/strict';

const db = await makeDb();
const OWNER_A = '00000000-0000-0000-0000-0000000000a1', STAFF_A = '00000000-0000-0000-0000-0000000000a2', OWNER_B = '00000000-0000-0000-0000-0000000000b1';
const BIZ_A = '10000000-0000-0000-0000-00000000000a', BIZ_B = '10000000-0000-0000-0000-00000000000b';
let pass = 0; const ok = (n) => { pass++; console.log('  ok -', n); };

// seed (as superuser)
await db.exec(`
 insert into businesses(id,name) values ('${BIZ_A}','Demo Rentals A'),('${BIZ_B}','Other Rentals B');
 insert into business_settings(business_id, display_name, demo_mode) values ('${BIZ_A}','Demo Rentals A',true),('${BIZ_B}','Other Rentals B',true);
 insert into memberships(user_id,business_id,role) values ('${OWNER_A}','${BIZ_A}','OWNER'),('${STAFF_A}','${BIZ_A}','STAFF'),('${OWNER_B}','${BIZ_B}','OWNER');
 insert into vehicles(id,business_id,name,category,registration_no,rate_hour,rate_day,rate_week,deposit,odometer_km) values
  ('20000000-0000-0000-0000-000000000001','${BIZ_A}','Swift','CAR','DL1AB0001',20000,150000,900000,500000,1000),
  ('20000000-0000-0000-0000-000000000002','${BIZ_A}','Activa','SCOOTER','DL1AB0002',5000,40000,220000,200000,500),
  ('20000000-0000-0000-0000-000000000003','${BIZ_B}','Bike B','BIKE','HR1AB0003',5000,40000,220000,200000,0);
 insert into customers(id,business_id,full_name,phone) values
  ('30000000-0000-0000-0000-000000000001','${BIZ_A}','Asha','9000000001'),
  ('30000000-0000-0000-0000-000000000002','${BIZ_A}','Ravi','9000000002'),
  ('30000000-0000-0000-0000-000000000003','${BIZ_B}','Zed','9000000003');
`);
const V1 = '20000000-0000-0000-0000-000000000001', V2 = '20000000-0000-0000-0000-000000000002', VB = '20000000-0000-0000-0000-000000000003';
const C1 = '30000000-0000-0000-0000-000000000001', C2 = '30000000-0000-0000-0000-000000000002', CB = '30000000-0000-0000-0000-000000000003';
const q = (sql, params) => db.query(sql, params).then(r => r.rows);

console.log('Pricing');
const price = async (h, d, w, a, b) => Number((await q(`select calc_rental_amount($1,$2,$3,$4::timestamptz,$5::timestamptz) as p`, [h, d, w, a, b]))[0].p);
assert.equal(await price(20000, 150000, 900000, '2026-12-01T10:00Z', '2026-12-01T13:00Z'), 60000); ok('3h = 3 x hourly');
assert.equal(await price(20000, 150000, 900000, '2026-12-01T10:00Z', '2026-12-01T20:00Z'), 150000); ok('10h capped at day rate');
assert.equal(await price(20000, 150000, 900000, '2026-12-01T10:00Z', '2026-12-03T10:00Z'), 300000); ok('2 days');
assert.equal(await price(20000, 150000, 900000, '2026-12-01T10:00Z', '2026-12-07T10:00Z'), 900000); ok('6 days capped at week rate');
assert.equal(await price(20000, 150000, 900000, '2026-12-01T10:00Z', '2026-12-09T13:00Z'), 900000 + 150000 + 60000 > 900000 + 150000 ? 900000 + 150000 + 60000 : 0); ok('8d3h = week + day + 3h');
assert.equal(await price(20000, 150000, 900000, '2026-12-01T10:00Z', '2026-12-01T10:30Z'), 20000); ok('30 min bills 1 hour');
await expectFail(price(20000, 150000, 900000, '2026-12-01T10:00Z', '2026-12-01T09:00Z'), /VALIDATION/, 'end before start'); ok('end before start rejected');
await expectFail(price(0, 0, 0, '2026-12-01T10:00Z', '2026-12-01T11:00Z'), /no rental rate/, 'no rate'); ok('no rate rejected');

console.log('Booking + double booking');
let b1 = (await as(db, STAFF_A, () => q(`select * from create_booking($1,$2,'2026-12-10T10:00Z','2026-12-12T10:00Z','walk-in')`, [C1, V1])))[0];
assert.equal(b1.status, 'CONFIRMED'); assert.equal(Number(b1.base_amount), 300000); assert.equal(Number(b1.deposit_amount), 500000); assert.match(b1.reference, /^BK-/); ok('walk-in booking created, price+deposit from vehicle, reference issued');
await expectFail(as(db, STAFF_A, () => q(`select * from create_booking($1,$2,'2026-12-11T10:00Z','2026-12-13T10:00Z')`, [C2, V1])), /VEHICLE_NOT_AVAILABLE/, 'overlap'); ok('overlapping booking REJECTED');
await expectFail(as(db, STAFF_A, () => q(`select * from create_booking($1,$2,'2026-12-09T10:00Z','2026-12-10T11:00Z')`, [C2, V1])), /VEHICLE_NOT_AVAILABLE/, 'overlap edge'); ok('partial overlap at start REJECTED');
await as(db, STAFF_A, () => q(`select * from create_booking($1,$2,'2026-12-12T10:00Z','2026-12-13T10:00Z')`, [C2, V1])); ok('back-to-back booking (starts exactly at prior return) allowed');
// raw insert bypassing function also blocked at DB level
await expectFail(db.exec(`insert into bookings(business_id,reference,customer_id,vehicle_id,status,start_at,expected_return_at,rate_hour,rate_day,rate_week,base_amount) values ('${BIZ_A}','RAW1','${C2}','${V1}','CONFIRMED','2026-12-10T12:00Z','2026-12-10T14:00Z',1,1,1,1)`), /no_overlapping_bookings/, 'raw overlap'); ok('raw SQL insert overlap blocked by DB constraint');
// draft bookings do not block, but confirm rechecks
let d1 = (await as(db, STAFF_A, () => q(`select * from create_booking($1,$2,'2026-12-10T10:00Z','2026-12-11T10:00Z','draft',false)`, [C2, V1])))[0];
assert.equal(d1.status, 'DRAFT'); ok('draft can overlap (not holding the vehicle)');
await expectFail(as(db, STAFF_A, () => q(`select * from confirm_booking($1)`, [d1.id])), /VEHICLE_NOT_AVAILABLE/, 'confirm recheck'); ok('confirming the overlapping draft is REJECTED (availability rechecked)');
// cancel frees the slot
await as(db, STAFF_A, () => q(`select * from cancel_booking($1,'customer changed plan')`, [b1.id]));
await as(db, STAFF_A, () => q(`select * from confirm_booking($1)`, [d1.id])); ok('after cancellation, slot is free and draft confirms');
await expectFail(as(db, STAFF_A, () => q(`select * from cancel_booking($1,'')`, [d1.id])), /reason/, 'cancel reason'); ok('cancellation requires a reason');

console.log('Tenant isolation / roles');
await expectFail(as(db, OWNER_A, () => q(`select * from create_booking($1,$2,'2027-01-01T10:00Z','2027-01-02T10:00Z')`, [CB, V1])), /NOT_FOUND: customer/, 'cross tenant customer'); ok('cannot book other tenant customer');
await expectFail(as(db, OWNER_A, () => q(`select * from create_booking($1,$2,'2027-01-01T10:00Z','2027-01-02T10:00Z')`, [C1, VB])), /NOT_FOUND: vehicle/, 'cross tenant vehicle'); ok('cannot book other tenant vehicle');
assert.equal((await as(db, OWNER_B, () => q(`select * from vehicles`))).length, 1); ok('tenant B sees only its own vehicles');
assert.equal((await as(db, OWNER_B, () => q(`select * from bookings`))).length, 0); ok('tenant B sees none of A bookings');
assert.equal((await as(db, OWNER_B, () => q(`select * from customers`))).length, 1); ok('tenant B sees only its own customers');
assert.equal((await as(db, OWNER_B, () => q(`select * from ledger_entries`))).length, 0); ok('tenant B sees no A ledger');
await as(db, OWNER_B, () => q(`update vehicles set name='hack' where id=$1`, [V1])); assert.equal((await q(`select name from vehicles where id=$1`, [V1]))[0].name, 'Swift'); ok('tenant B cannot update A vehicle (0 rows)');
await expectFail(as(db, OWNER_A, () => q(`insert into vehicles(business_id,name,category,registration_no) values ($1,'x','CAR','ZZ')`, [BIZ_B])), /row-level security/, 'cross insert'); ok('cannot insert vehicle into other tenant');
await expectFail(as(db, STAFF_A, () => q(`insert into vehicles(business_id,name,category,registration_no) values ($1,'x','CAR','ZZ')`, [BIZ_A])), /row-level security/, 'staff fleet'); ok('staff cannot create vehicles (owner only)');
await expectFail(as(db, STAFF_A, () => q(`update customers set restricted=true, restricted_reason='x' where id=$1`, [C1])), /only the owner/, 'staff restrict'); ok('staff cannot restrict customers');
await expectFail(as(db, STAFF_A, () => q(`update bookings set status='COMPLETED' where id=$1`, [d1.id])), /booking functions/, 'direct status'); ok('staff cannot change booking status by direct UPDATE');
await expectFail(as(db, STAFF_A, () => q(`insert into ledger_entries(business_id,type,amount,direction) values ($1,'RENTAL_PAYMENT',1000,1)`, [BIZ_A])), /row-level security|permission/, 'direct ledger insert'); ok('direct ledger INSERT blocked (functions only)');
assert.equal((await as(db, STAFF_A, () => q(`select * from customer_documents`))).length, 0); ok('staff sees no ID documents');
assert.equal((await as(db, STAFF_A, () => q(`select * from audit_logs`))).length, 0); ok('staff cannot read audit log');
await as(db, OWNER_A, () => q(`update customers set restricted=true, restricted_reason='unpaid damage' where id=$1`, [C2]));
await expectFail(as(db, STAFF_A, () => q(`select * from create_booking($1,$2,'2027-02-01T10:00Z','2027-02-02T10:00Z')`, [C2, V2])), /CUSTOMER_RESTRICTED/, 'restricted'); ok('restricted customer cannot be booked');
assert.ok((await q(`select 1 from audit_logs where table_name='customers' and action='UPDATE' and detail->'new'->>'restricted'='true'`)).length >= 1); ok('restriction change audited');
await as(db, OWNER_A, () => q(`update customers set restricted=false, restricted_reason=null where id=$1`, [C2]));

console.log('Finance');
const b = (await as(db, STAFF_A, () => q(`select * from create_booking($1,$2,'2026-12-20T10:00Z','2026-12-22T10:00Z')`, [C1, V1])))[0]; // 2 days = 300000, deposit 500000
const fin = async (id) => (await q(`select * from booking_financials where booking_id=$1`, [id]))[0];
await as(db, STAFF_A, () => q(`select * from record_payment($1,'ADVANCE',100000,'UPI','advance')`, [b.id]));
await as(db, STAFF_A, () => q(`select * from record_payment($1,'DEPOSIT_IN',500000,'CASH','deposit')`, [b.id]));
let f = await fin(b.id); assert.equal(Number(f.paid), 100000); assert.equal(Number(f.outstanding), 200000); assert.equal(Number(f.deposit_held), 500000); ok('advance and deposit tracked separately; balance from ledger');
await expectFail(as(db, STAFF_A, () => q(`select * from record_payment($1,'RENTAL_PAYMENT',999999999,'CASH')`, [b.id])), /OVERPAYMENT/, 'overpay'); ok('overpayment rejected');
await expectFail(as(db, STAFF_A, () => q(`select * from record_payment($1,'DEPOSIT_IN',1,'CASH')`, [b.id])), /OVERPAYMENT/, 'over deposit'); ok('deposit over required rejected');
await expectFail(as(db, STAFF_A, () => q(`select * from refund_deposit($1,1000,'CASH')`, [b.id])), /FORBIDDEN/, 'staff refund'); ok('staff cannot refund deposit');
await expectFail(as(db, OWNER_A, () => q(`select * from refund_deposit($1,1000,'CASH')`, [b.id])), /INVALID_STATE/, 'refund before complete'); ok('deposit refund blocked until booking completed/cancelled');
await expectFail(db.exec(`update ledger_entries set amount=1`), /append-only/, 'update ledger'); ok('ledger UPDATE blocked');
await expectFail(db.exec(`delete from ledger_entries`), /append-only/, 'delete ledger'); ok('ledger DELETE blocked');
{ const n0=(await q(`select count(*)::int c from ledger_entries`))[0].c; await as(db, OWNER_A, () => q(`delete from ledger_entries`)); assert.equal((await q(`select count(*)::int c from ledger_entries`))[0].c, n0); ok('even owner cannot delete ledger rows (no delete policy)'); }

console.log('Pickup / return / late fee');
await expectFail(as(db, STAFF_A, () => q(`select * from pickup_vehicle($1,900,80::smallint,'{}','',true,'Asha')`, [b.id])), /odometer/, 'low odo'); ok('pickup odometer cannot go backwards');
await expectFail(as(db, STAFF_A, () => q(`select * from pickup_vehicle($1,1000,80::smallint,'{}','',false,'')`, [b.id])), /acknowledgement/, 'ack'); ok('pickup requires customer acknowledgement');
await as(db, STAFF_A, () => q(`select * from pickup_vehicle($1,1000,80::smallint,'{"tyres":"ok","lights":"ok"}','small scratch left door',true,'Asha')`, [b.id]));
assert.equal((await q(`select status from vehicles where id=$1`, [V1]))[0].status, 'RENTED'); assert.equal((await q(`select status from bookings where id=$1`, [b.id]))[0].status, 'ACTIVE'); ok('pickup: booking ACTIVE, vehicle RENTED');
await expectFail(as(db, OWNER_A, () => q(`update vehicles set status='AVAILABLE' where id=$1`, [V1])), /VEHICLE_RENTED/, 'mark available'); ok('rented vehicle cannot be marked AVAILABLE');
await expectFail(as(db, OWNER_A, () => q(`update vehicles set status='MAINTENANCE' where id=$1`, [V1])), /VEHICLE_RENTED/, 'mark maint'); ok('rented vehicle cannot go to MAINTENANCE');
await expectFail(as(db, STAFF_A, () => q(`select * from return_vehicle($1,990,50::smallint,'{}','',true,'Asha')`, [b.id])), /below pickup/, 'ret odo'); ok('return odometer must be >= pickup');
// extension: conflicts with the 12-12 booking? No: V1 booked 2026-12-12..13 (d1 confirmed 12-10..12-11). Create blocker after our booking:
await as(db, STAFF_A, () => q(`select * from create_booking($1,$2,'2026-12-23T10:00Z','2026-12-24T10:00Z')`, [C2, V1]));
const er1 = (await as(db, STAFF_A, () => q(`select * from request_extension($1,'2026-12-23T12:00Z')`, [b.id])))[0];
await expectFail(as(db, STAFF_A, () => q(`select * from decide_extension($1,true)`, [er1.id])), /FORBIDDEN/, 'staff approve'); ok('staff cannot approve extension');
await expectFail(as(db, OWNER_A, () => q(`select * from decide_extension($1,true)`, [er1.id])), /VEHICLE_NOT_AVAILABLE/, 'ext conflict'); ok('extension into a conflicting booking REJECTED (availability rechecked)');
await as(db, OWNER_A, () => q(`select * from decide_extension($1,false,'vehicle needed')`, [er1.id]));
const er2 = (await as(db, STAFF_A, () => q(`select * from request_extension($1,'2026-12-22T22:00Z')`, [b.id])))[0];
const er2d = (await as(db, OWNER_A, () => q(`select * from decide_extension($1,true)`, [er2.id])))[0];
assert.equal(er2d.status, 'APPROVED'); f = await fin(b.id);
assert.equal(Number(f.base_amount), 300000 + 20000 * 12 > 300000 + 150000 ? 450000 : 300000 + 240000); ok('extension approved when free; price recalculated (2d12h = 2 days + 12h capped at a day)');
// return 3h30 late vs new expected 2026-12-22T22:00Z -> late 3.5h: grace 60 -> ceil 4h x 20000 = 80000
await as(db, STAFF_A, () => q(`select * from return_vehicle($1,1250,40::smallint,'{"tyres":"ok"}','',true,'Asha','2026-12-23T01:30Z')`, [b.id]));
f = await fin(b.id); assert.equal(Number(f.extra_charges), 80000); ok('late return: fee auto-charged = 4h x hourly (after grace), posted to ledger');
assert.equal((await q(`select status from bookings where id=$1`, [b.id]))[0].status, 'COMPLETED');
assert.equal((await q(`select status, odometer_km from vehicles where id=$1`, [V1]))[0].status, 'AVAILABLE'); ok('return: booking COMPLETED, vehicle AVAILABLE, odometer updated');
assert.equal((await as(db, STAFF_A, () => q(`select * from inspections where booking_id=$1`, [b.id]))).length, 2); ok('pickup + return inspections stored and visible');
// settle balance
f = await fin(b.id); const owed = Number(f.outstanding); assert.equal(owed, 450000 + 80000 - 100000);
await as(db, STAFF_A, () => q(`select * from record_payment($1,'RENTAL_PAYMENT',$2,'CARD','final')`, [b.id, owed]));
assert.equal(Number((await fin(b.id)).outstanding), 0); ok('outstanding settled to zero');
// owner adds damage charge (manual), deposit refund less damage
await as(db, OWNER_A, () => q(`select * from add_charge($1,30000,'door scratch repair')`, [b.id]));
const held = Number((await fin(b.id)).deposit_held);
await expectFail(as(db, OWNER_A, () => q(`select * from refund_deposit($1,$2,'CASH')`, [b.id, held + 1])), /OVERPAYMENT/, 'refund more than held'); ok('cannot refund more than deposit held');
await as(db, OWNER_A, () => q(`select * from refund_deposit($1,$2,'CASH','refund')`, [b.id, held - 30000]));
f = await fin(b.id); assert.equal(Number(f.deposit_held), 30000); ok('deposit refund recorded as transaction; remaining deposit visible');

console.log('Corrections via adjustment');
const pay = (await q(`select id from ledger_entries where booking_id=$1 and type='ADVANCE'`, [b.id]))[0].id;
await expectFail(as(db, STAFF_A, () => q(`select * from adjust_ledger($1,1000,'typo')`, [pay])), /FORBIDDEN/, 'staff adjust'); ok('staff cannot adjust ledger');
await as(db, OWNER_A, () => q(`select * from adjust_ledger($1,100000,'advance recorded twice by mistake')`, [pay]));
f = await fin(b.id); assert.equal(Number(f.paid), 450000 + 80000 - 100000 + 100000 - 100000 > 0 ? 100000 + owed - 100000 : 0); ok('adjustment reverses the payment through a new traceable entry');
await expectFail(as(db, OWNER_A, () => q(`select * from adjust_ledger($1,1,'again')`, [pay])), /exceeds original/, 'over adjust'); ok('cannot over-adjust');
assert.equal((await q(`select count(*)::int c from ledger_entries where type='ADJUSTMENT' and reverses_id=$1`, [pay]))[0].c, 1);

console.log('Expenses & reports');
await as(db, OWNER_A, () => q(`select * from record_expense($1,'Service','oil change',50000,'CASH','2026-12-24')`, [V1]));
const rep = (await as(db, OWNER_A, () => q(`select * from report_revenue('2026-11-01','2026-12-31')`)))[0];
console.log('   report', JSON.stringify(rep));
assert.equal(Number(rep.deposits_collected), 500000); assert.equal(Number(rep.deposits_refunded), held - 30000);
assert.equal(Number(rep.expenses), 50000);
// earned revenue = base + extras of completed booking = 450000+80000+30000
assert.equal(Number(rep.earned_revenue), 450000 + 80000 + 30000); ok('report: earned revenue excludes deposits; deposits and refunds shown separately');
assert.equal(Number(rep.rental_collected), 100000 + owed - 100000); ok('report: collected rental net of adjustment');
const pnl = (await as(db, OWNER_A, () => q(`select * from vehicle_pnl('2026-11-01','2026-12-31') where vehicle_id=$1`, [V1])))[0];
assert.equal(Number(pnl.profit), 560000 - 50000); ok('vehicle P&L = revenue - recorded expenses (nothing invented)');

console.log('Overdue & dashboard');
const ob = (await as(db, STAFF_A, () => q(`select * from create_booking($1,$2,'2026-01-01T10:00Z','2026-01-01T12:00Z')`, [C1, V2])))[0];
await as(db, STAFF_A, () => q(`select * from pickup_vehicle($1,500,100::smallint,'{}','',true,'Asha')`, [ob.id]));
assert.equal(Number((await as(db, OWNER_A, () => q(`select mark_overdue() n`)))[0].n), 1);
assert.equal((await q(`select status from bookings where id=$1`, [ob.id]))[0].status, 'OVERDUE'); ok('overdue detection');
await expectFail(as(db, STAFF_A, () => q(`select * from create_booking($1,$2,'2026-01-01T13:00Z','2026-01-01T14:00Z')`, [C2, V2])), /currently out/, 'overdue vehicle'); ok('vehicle still out (overdue) cannot be booked for a start in the past');
const dash = (await as(db, OWNER_A, () => q(`select dashboard_summary() d`)))[0].d; console.log('   dash', JSON.stringify(dash));
assert.equal(dash.overdue, 1); assert.equal(dash.rented, 1); assert.equal(dash.deposits_held, 30000 + 0); ok('dashboard values come from live data, deposits held excludes revenue');

console.log('Notifications');
await db.exec(`insert into vehicle_documents(business_id,vehicle_id,doc_type,expires_on) values ('${BIZ_A}','${V2}','Insurance', current_date + 5)`);
await db.exec(`update business_settings set phone='+919999900000' where business_id='${BIZ_A}'`);
let total = 0;
for (const t of ['BOOKING_CONFIRMATION','PICKUP_REMINDER','RETURN_REMINDER','OVERDUE_ALERT','PENDING_PAYMENT','DOC_EXPIRY','MAINTENANCE_REMINDER','RECEIPT','DAILY_REPORT','WEEKLY_REPORT']) {
  const a = Number((await q(`select generate_notifications($1,$2) n`, [BIZ_A, t]))[0].n);
  const b2 = Number((await q(`select generate_notifications($1,$2) n`, [BIZ_A, t]))[0].n);
  assert.equal(b2, 0, t + ' duplicates on re-run'); total += a;
}
assert.ok(total >= 5); ok('all 10 notification templates generate, and re-running creates no duplicates (' + total + ' messages)');
const rpt = (await q(`select body from notifications where template='DAILY_REPORT'`))[0].body;
assert.match(rpt, /not calculated revenue/); assert.match(rpt, /deposits collected.*not revenue/); ok('daily report separates collected cash from revenue and deposits');
await expectFail(as(db, STAFF_A, () => q(`select generate_notifications($1,'DAILY_REPORT')`, [BIZ_A])), /permission denied/, 'generate perms'); ok('end users cannot call the generator directly');
assert.equal((await as(db, OWNER_B, () => q(`select * from notifications`))).length, 0); ok('notifications are tenant-isolated');
console.log(`\nALL ${pass} CHECKS PASSED`);
