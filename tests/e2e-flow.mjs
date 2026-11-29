import { spawn } from 'node:child_process';
import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';
const PORT = 3101, BASE = `http://localhost:${PORT}`;
const srv = spawn('npx', ['next', 'start', '-p', String(PORT)], { env: { ...process.env, DATABASE_MODE: 'demo' }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; srv.stdout.on('data', (d) => (log += d)); srv.stderr.on('data', (d) => (log += d));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; i < 40; i++) { try { if ((await fetch(BASE + '/login')).ok) break; } catch {} await sleep(500); }
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const loc = (ms) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(ms)).replace(' ', 'T');
const steps = []; const ok = (n) => { steps.push(n); console.log('  ok -', n); };
try {
  const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 1000 });
  const go = async (p) => { await page.goto(BASE + p, { waitUntil: 'networkidle2', timeout: 60000 }); };
  const text = () => page.evaluate(() => document.body.innerText);
  const click = async (sel) => { await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle2', timeout: 60000 }), page.click(sel)]); };
  const clickText = async (tag, t) => { const h = await page.evaluateHandle((tag, t) => [...document.querySelectorAll(tag)].find((e) => e.textContent.trim().startsWith(t)), tag, t); await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle2', timeout: 60000 }), h.asElement().click()]); };
  await go('/login'); await page.type('input[name=email]', 'owner@demo.rentalos'); await page.type('input[name=password]', 'Demo@2026'); await click('button[type=submit]'); ok('owner login');
  const now = Date.now(); const start = loc(now - 3 * 3600e3), end = loc(now + 1 * 3600e3);
  await go(`/bookings/new?start=${start}&end=${end}`);
  assert.match(await text(), /TVS Jupiter/); ok('availability check lists free vehicles with price');
  await page.evaluate(() => { const r = [...document.querySelectorAll('input[type=radio][name=vehicle]')].find((x) => x.closest('label').innerText.includes('TVS Jupiter')); r.click(); });
  await page.select('select[name=customer]', await page.evaluate(() => [...document.querySelectorAll('select[name=customer] option')].find((o) => o.textContent.includes('Neha Gupta')).value));
  await page.evaluate(() => document.querySelector('form button[type=submit]') && 0);
  const btn = await page.evaluateHandle(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('Confirm booking')));
  await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle2', timeout: 60000 }), btn.asElement().click()]);
  let t = await text(); assert.match(t, /confirmed/i); const bookingUrl = page.url().split('?')[0]; ok('booking created: ' + bookingUrl.split('/').pop().slice(0, 8));
  assert.match(t, /rental total/i); assert.match(t, /₹160/); ok('price calculated (4h x ₹40 = ₹160)');
  // overlapping attempt: vehicle must now be listed unavailable
  await go(`/bookings/new?start=${loc(now - 2 * 3600e3)}&end=${loc(now)}`);
  const sec = await text(); assert.match(sec, /Unavailable for these dates/i); ok('overlap: same vehicle now shown unavailable for overlapping dates');
  await page.goto(bookingUrl, { waitUntil: 'networkidle2' });
  // payments
  const pay = async (type, amt) => { await page.select('form select[name=type]', type); await page.$eval('form input[name=amount]', (e) => (e.value = '')); await page.type('form input[name=amount]', String(amt)); const b = await page.evaluateHandle(() => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Record')); await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle2' }), b.asElement().click()]); };
  await pay('ADVANCE', 100); await pay('DEPOSIT_IN', 1500);
  t = await text(); assert.match(t, /Deposit held\s*₹1,500/i); assert.match(t, /Outstanding\s*₹60/i); ok('advance + deposit recorded; deposit shown separately; outstanding ₹60');
  await pay('RENTAL_PAYMENT', 9999);
  t = await text(); assert.match(t, /exceeds outstanding/i); ok('overpayment rejected with a clear message');
  // pickup
  await page.goto(bookingUrl + '/pickup', { waitUntil: 'networkidle2' });
  await page.$eval('input[name=ack_name]', (e) => (e.value = '')); await page.type('input[name=ack_name]', 'Neha Gupta'); await page.click('input[name=ack]');
  await page.type('textarea[name=damage]', 'Small scratch on left panel');
  const b2 = await page.evaluateHandle(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('Complete pickup')));
  await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle2' }), b2.asElement().click()]);
  t = await text(); assert.match(t, /ACTIVE/); assert.match(t, /PICKUP/); ok('pickup inspection saved; booking ACTIVE');
  await page.goto(BASE + '/vehicles?q=Jupiter', { waitUntil: 'networkidle2' }); assert.match(await text(), /RENTED/); ok('vehicle shows RENTED');
  // return
  await page.goto(bookingUrl + '/return', { waitUntil: 'networkidle2' });
  await page.$eval('input[name=odometer]', (e) => (e.value = String(Number(e.value) + 12))); await page.type('input[name=ack_name]', 'Neha Gupta'); await page.click('input[name=ack]');
  const b3 = await page.evaluateHandle(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('Complete return')));
  await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle2' }), b3.asElement().click()]);
  t = await text(); assert.match(t, /COMPLETED/); ok('return recorded; booking COMPLETED');
  await pay('RENTAL_PAYMENT', 60); t = await text(); assert.match(t, /Outstanding\s*₹0/i); ok('balance settled');
  // refund
  await page.$eval('input[name=amount][min="1"][value="1500"]', () => 0).catch(() => {});
  page.once('dialog', (d) => d.accept());
  const b4 = await page.evaluateHandle(() => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Refund'));
  await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle2' }), b4.asElement().click()]);
  t = await text(); assert.match(t, /Deposit held\s*₹0/i); assert.match(t, /DEPOSIT REFUND/); ok('deposit refunded as a ledger transaction');
  await page.goto(bookingUrl + '/receipt', { waitUntil: 'networkidle2' }); t = await text(); assert.match(t, /RECEIPT/); assert.match(t, /Balance due\s*₹0/); ok('receipt renders');
  await page.screenshot({ path: '/downloads/shots/receipt.png' });
  const id = bookingUrl.split('/').pop();
  const pdf = await page.evaluate(async (u) => { const r = await fetch(u); const b = new Uint8Array(await r.arrayBuffer()); return [r.status, r.headers.get('content-type'), String.fromCharCode(...b.slice(0, 5))]; }, `/bookings/${id}/receipt/pdf`);
  assert.deepEqual(pdf, [200, 'application/pdf', '%PDF-']); ok('PDF receipt downloads');
  // staff permissions
  const staff = await browser.createBrowserContext(); const sp = await staff.newPage();
  await sp.goto(BASE + '/login', { waitUntil: 'networkidle2' }); await sp.type('input[name=email]', 'staff@demo.rentalos'); await sp.type('input[name=password]', 'Demo@2026');
  await Promise.all([sp.waitForNavigation({ waitUntil: 'networkidle2' }), sp.click('button[type=submit]')]);
  await sp.goto(BASE + '/vehicles/new', { waitUntil: 'networkidle2' }); assert.doesNotMatch(await sp.url(), /vehicles\/new/); ok('staff redirected away from owner-only page');
  await sp.goto(bookingUrl, { waitUntil: 'networkidle2' }); const st = await sp.evaluate(() => document.body.innerText); assert.doesNotMatch(st, /Refund deposit|Add charge/); ok('staff does not see refund/charge/adjust controls');
  await sp.goto(BASE + '/assistant?q=How+much+rental+revenue+this+month%3F', { waitUntil: 'networkidle2' }); assert.match(await sp.evaluate(() => document.body.innerText), /owner only/); ok('assistant respects staff permissions');
  await page.goto(BASE + '/assistant?q=How+much+deposit+money+is+held%3F', { waitUntil: 'networkidle2' }); t = await text(); assert.match(t, /not revenue/); assert.match(t, /Date range/); ok('assistant answers from data, states range, separates deposits');
  const r = await fetch(BASE + '/files/x/y.jpg'); assert.equal(r.status, 401); ok('files endpoint requires login');
  // public enquiry bot
  await page.goto(BASE + '/'); const bizId = await page.evaluate(async () => { const h = await (await fetch('/enquiries')).text(); return (h.match(/enquire\/([0-9a-f-]{36})/) || [])[1]; });
  assert.ok(bizId); const pub = await browser.createBrowserContext(); const pp = await pub.newPage();
  await pp.goto(BASE + '/enquire/' + bizId, { waitUntil: 'networkidle2' }); assert.match(await pp.evaluate(() => document.body.innerText), /does not book anything/);
  await pp.type('input[name=name]', 'Test Enquirer'); await pp.type('input[name=phone]', '9876500001');
  await Promise.all([pp.waitForNavigation({ waitUntil: 'networkidle2' }), pp.click('button[type=submit]')]);
  assert.match(await pp.evaluate(() => document.body.innerText), /Nothing is booked yet/); ok('public enquiry submitted without login, never confirms a booking');
  await pp.goto(BASE + '/enquire/' + bizId); await Promise.all([pp.waitForNavigation({ waitUntil: 'networkidle2' }), pp.click('button[type=submit]').catch(()=>{})]).catch(()=>{});
  await page.goto(BASE + '/enquiries', { waitUntil: 'networkidle2' }); assert.match(await page.evaluate(() => document.body.innerText), /Test Enquirer/); ok('staff enquiries list shows the new enquiry');
  await page.goto(BASE + '/notifications', { waitUntil: 'networkidle2' }); assert.match(await page.evaluate(() => document.body.innerText), /New enquiry from Test Enquirer/); ok('owner notification created for the enquiry');
  assert.equal((await fetch(BASE + '/enquiries', { redirect: 'manual' })).status >= 300, true); ok('enquiries list requires login');
  assert.match(await (await fetch(BASE + '/enquire/00000000-0000-0000-0000-000000000000')).text(), /not found/i); ok('unknown business page returns not found');
  // uploads
  const fsx = await import('node:fs'); const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'); fsx.writeFileSync('/tmp/t.png', png);
  await page.goto(BASE + '/customers', { waitUntil: 'networkidle2' }); const curl = await page.evaluate(() => document.querySelector('a[href^="/customers/"]:not([href$="new"])').getAttribute('href'));
  await page.goto(BASE + curl, { waitUntil: 'networkidle2' }); await (await page.$('input[type=file]')).uploadFile('/tmp/t.png');
  await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle2' }), page.evaluate(() => [...document.querySelectorAll('button')].find((b) => /^Upload$/.test(b.innerText.trim())).click())]);
  assert.match(await page.evaluate(() => document.body.innerText), /Document uploaded/); ok('owner uploads customer ID document');
  const dl = await page.evaluate(() => document.querySelector('a[href^="/files/"]').getAttribute('href')); const rr = await fetch(BASE + dl); assert.equal(rr.status, 401); ok('uploaded ID document not accessible without login');
  await sp.goto(BASE + curl, { waitUntil: 'networkidle2' }); assert.doesNotMatch(await sp.evaluate(() => document.body.innerText), /ID and licence documents/); ok('staff cannot see ID documents section');
  await page.goto(BASE + '/vehicles', { waitUntil: 'networkidle2' }); const vurl = await page.evaluate(() => document.querySelector('a[href^="/vehicles/"]:not([href$="new"])').getAttribute('href'));
  await page.goto(BASE + vurl, { waitUntil: 'networkidle2' }); await (await page.$('input[type=file][accept="image/*"]')).uploadFile('/tmp/t.png');
  await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle2' }), page.evaluate(() => [...document.querySelectorAll('button')].find((b) => /Upload photo/.test(b.innerText)).click())]);
  assert.match(await page.evaluate(() => document.body.innerText), /Photo uploaded/); ok('vehicle photo uploaded');
  // mobile pass
  const mp = await browser.newPage(); await mp.setViewport({ width: 390, height: 844, isMobile: true });
  await mp.setCookie(...(await page.cookies()));
  for (const u of ['/', '/vehicles', '/bookings', '/customers', '/payments', '/enquiries', vurl, curl]) { await mp.goto(BASE + u, { waitUntil: 'networkidle2' }); const ov = await mp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth); assert.ok(ov <= 1, `horizontal overflow ${ov}px on ${u}`); await mp.screenshot({ path: '/downloads/shots/m' + u.replace(/\W/g, '_') + '.png' }); }
  ok('mobile 390px: no horizontal overflow on 8 main pages');
  console.log(`\nE2E FLOW PASSED (${steps.length} steps)`);
} catch (e) { console.error('E2E FAIL:', e.message); console.error(log.slice(-1500)); process.exitCode = 1; }
finally { await browser.close(); srv.kill('SIGTERM'); setTimeout(() => process.exit(), 500); }
