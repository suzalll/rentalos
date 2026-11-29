import { spawn } from 'node:child_process';
import puppeteer from 'puppeteer-core';
const PORT = 3100, BASE = `http://localhost:${PORT}`;
const srv = spawn('npx', ['next', 'start', '-p', String(PORT)], { env: { ...process.env, DATABASE_MODE: 'demo' }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; srv.stdout.on('data', (d) => (log += d)); srv.stderr.on('data', (d) => (log += d));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; i < 60; i++) { try { const r = await fetch(BASE + '/login'); if (r.ok) break; } catch {} await sleep(1000); }
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const results = [];
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 900 });
  await page.goto(BASE + '/login', { waitUntil: 'networkidle2', timeout: 90000 });
  await page.type('input[name=email]', 'owner@demo.rentalos'); await page.type('input[name=password]', 'Demo@2026');
  await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle2', timeout: 90000 }), page.click('button[type=submit]')]);
  const pages = ['/', '/vehicles', '/vehicles/new', '/bookings', '/bookings?view=calendar&mode=week', '/bookings?view=calendar&mode=month', '/bookings?view=calendar&mode=day', '/bookings/new', '/customers', '/customers/new', '/payments', '/payments?tab=reports', '/payments?tab=pending', '/inspections', '/expenses', '/documents', '/assistant', '/assistant?q=Which+vehicles+are+available%3F', '/settings'];
  for (const p of pages) {
    const r = await page.goto(BASE + p, { waitUntil: 'networkidle2', timeout: 90000 });
    const txt = await page.evaluate(() => document.body.innerText);
    const bad = r.status() !== 200 || /Application error|Internal Server Error|Unhandled Runtime Error|This page couldn.t load/.test(txt);
    results.push([p, r.status(), bad ? 'FAIL' : 'ok']);
    if (bad) console.log('FAIL', p, txt.slice(0, 300));
  }
  console.table(results);
  await page.goto(BASE + '/', { waitUntil: 'networkidle2' }); await page.screenshot({ path: '/downloads/shots/overview-desktop.png' });
  await page.goto(BASE + '/bookings?view=calendar&mode=week', { waitUntil: 'networkidle2' }); await page.screenshot({ path: '/downloads/shots/calendar-desktop.png' });
  const m = await browser.newPage(); await m.setViewport({ width: 390, height: 844, isMobile: true, deviceScaleFactor: 2 });
  await m.setCookie(...(await page.cookies()));
  for (const [n, p] of [['overview', '/'], ['vehicles', '/vehicles'], ['bookings-new', '/bookings/new']]) { await m.goto(BASE + p, { waitUntil: 'networkidle2' }); await m.screenshot({ path: `/downloads/shots/${n}-mobile.png` }); }
} finally { await browser.close(); srv.kill('SIGTERM'); }
if (results.some((r) => r[2] !== 'ok')) { console.log(log.slice(-3000)); process.exit(1); }
