import { PGlite } from '@electric-sql/pglite';
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));

export async function makeDb() {
  const db = new PGlite({ extensions: { btree_gist } });
  await db.exec(`
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create role authenticated; create role anon; create role service_role; grant usage on schema auth to authenticated, anon, service_role; grant execute on function auth.uid() to authenticated, anon, service_role;
  `);
  const dir = path.join(here, '../supabase/migrations');
  for (const f of fs.readdirSync(dir).sort()) {
    let sql = fs.readFileSync(path.join(dir, f), 'utf8').replace(/create extension if not exists pgcrypto;/g, '');
    await db.exec(sql);
    if (f.startsWith('0001')) await db.exec(`grant usage on schema public to authenticated; grant all on all tables in schema public to authenticated; grant all on all sequences in schema public to authenticated;`);
  }
  await db.exec(`grant all on all tables in schema public to authenticated; grant all on all sequences in schema public to authenticated;`);
  return db;
}
// run fn as a given user (RLS applies)
export async function as(db, uid, fn) {
  await db.exec(`select set_config('request.jwt.claim.sub','${uid}', false); set role authenticated;`);
  try { return await fn(db); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub','', false);`); }
}
export async function expectFail(p, re, label) {
  try { await p; } catch (e) { if (re.test(String(e.message))) return; throw new Error(`${label}: wrong error: ${e.message}`); }
  throw new Error(`${label}: expected failure matching ${re}, but succeeded`);
}
