/** Local-auth only: creates a platform admin login. Usage: tsx scripts/new-platform-admin.ts email password */
import { admin, localAuth } from '../lib/db';
import { hashPassword } from '../lib/auth';
import crypto from 'node:crypto';
const [email, password] = process.argv.slice(2);
if (!localAuth) { console.error('Local auth is off. In Supabase mode create the user in Supabase Auth and insert its id into platform_admins.'); process.exit(1); }
if (!email || !password || password.length < 10) { console.error('usage: new-platform-admin <email> <password (10+ chars)>'); process.exit(1); }
const id = crypto.randomUUID();
await admin(async (q) => { await q(`insert into demo_users(user_id,email,password_hash) values ($1,$2,$3)`, [id, email.toLowerCase(), hashPassword(password)]); await q(`insert into platform_admins(user_id,email) values ($1,$2)`, [id, email.toLowerCase()]); });
console.log('platform admin created:', email);
process.exit(0);
