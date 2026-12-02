/** Operator-only: create a new shop with its owner login. Usage: npx tsx scripts/new-shop.ts "Shop Name" shop-slug owner@email 'Owner Name' 'TempPassword' */
import crypto from 'node:crypto';
import { admin, localAuth } from '../lib/db';
import { hashPassword } from '../lib/auth';
const [name, slug, email, ownerName, pw] = process.argv.slice(2);
if (!name || !slug || !email || !pw) { console.error('usage: new-shop.ts "Shop Name" slug owner@email "Owner Name" Password'); process.exit(1); }
if (!localAuth) { console.error('Supabase auth mode: create the owner in Supabase Auth first (not automated, untested), then call create_shop(name, slug, user_id, owner_name).'); process.exit(2); }
if (pw.length < 10) { console.error('Use a password of 10+ characters. The owner must change it after first login.'); process.exit(1); }
async function main() {
const uid = crypto.randomUUID();
const id = await admin(async (q) => {
  if ((await q(`select 1 from demo_users where lower(email)=lower($1)`, [email])).length) throw new Error('email already in use');
  const r = await q<any>(`select create_shop($1,$2,$3,$4) id`, [name, slug, uid, ownerName || 'Owner']);
  await q(`insert into demo_users(user_id,email,password_hash) values ($1,$2,$3)`, [uid, email.toLowerCase(), hashPassword(pw)]);
  return r[0].id;
});
console.log(JSON.stringify({ shop_id: id, slug, public_link: `/s/${slug}`, owner: email }));
}
main().then(() => process.exit(0), (e) => { console.error(String(e.message || e).replace(/^.*VALIDATION:\s*/, '')); process.exit(1); });
