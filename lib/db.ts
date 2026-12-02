import fs from 'node:fs';
import path from 'node:path';

export type Q = <T = any>(sql: string, params?: any[]) => Promise<T[]>;
type Engine = { tx: <R>(fn: (q: Q) => Promise<R>) => Promise<R>; raw: Q };

const g = globalThis as any;
const MODE = process.env.DATABASE_MODE || 'demo';
export const isDemo = MODE === 'demo';
/** Local (scrypt) logins stored in demo_users. Always on in demo mode; in supabase mode only when AUTH_MODE=local (used for the labelled public demo). */
export const localAuth = isDemo || process.env.AUTH_MODE === 'local';
export const demoSeedAllowed = isDemo || process.env.ALLOW_DEMO_SEED === '1';

async function initDemo(): Promise<Engine> {
  const { PGlite } = await import('@electric-sql/pglite');
  const { btree_gist } = await import('@electric-sql/pglite/contrib/btree_gist');
  const dir = path.join(process.cwd(), '.data', 'pglite');
  fs.mkdirSync(dir, { recursive: true });
  const db = new PGlite(dir, { extensions: { btree_gist } });
  await db.waitReady;
  const has = await db.query(`select to_regclass('public.businesses') as t`);
  if (!(has.rows[0] as any).t) {
    await db.exec(`create schema if not exists auth;
      create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
      do $$ begin create role anon; exception when duplicate_object then null; end $$;
      do $$ begin create role service_role; exception when duplicate_object then null; end $$;
      grant usage on schema auth to authenticated, anon, service_role;
      grant execute on function auth.uid() to authenticated, anon, service_role;`);
    const mdir = path.join(process.cwd(), 'supabase', 'migrations');
    for (const f of fs.readdirSync(mdir).sort()) {
      await db.exec(fs.readFileSync(path.join(mdir, f), 'utf8').replace(/create extension if not exists pgcrypto;/g, ''));
      if (f.startsWith('0001')) await db.exec(`grant usage on schema public to authenticated; grant all on all tables in schema public to authenticated; grant all on all sequences in schema public to authenticated;`);
    }
    await db.exec(`grant all on all tables in schema public to authenticated; grant all on all sequences in schema public to authenticated;
      create table if not exists demo_users (user_id uuid primary key, email text unique not null, password_hash text not null);`);
  }
  return {
    raw: async (sql, params) => (await db.query(sql, params)).rows as any,
    tx: async (fn) => db.transaction(async (t) => fn(async (sql: string, params?: any[]) => (await t.query(sql, params)).rows as any)),
  };
}

async function initPg(): Promise<Engine> {
  const { Pool } = await import('pg');
  const e = process.env;
  const cfg: any = e.DATABASE_URL ? { connectionString: e.DATABASE_URL } : { host: e.DB_HOST, port: Number(e.DB_PORT || 5432), user: e.DB_USER, database: e.DB_NAME || 'postgres', password: e.DB_PASSWORD };
  const pool = new Pool({ ...cfg, max: 3, ssl: e.DB_SSL === 'off' ? undefined : { rejectUnauthorized: false } });
  return {
    raw: async (sql, params) => (await pool.query(sql, params)).rows,
    tx: async (fn) => {
      const c = await pool.connect();
      try {
        await c.query('begin');
        const r = await fn(async (sql: string, params?: any[]) => (await c.query(sql, params)).rows as any);
        await c.query('commit');
        return r;
      } catch (e) { await c.query('rollback'); throw e; } finally { c.release(); }
    },
  };
}

export async function engine(): Promise<Engine> {
  if (!g.__rentalos_engine) g.__rentalos_engine = (isDemo ? initDemo() : initPg());
  return g.__rentalos_engine;
}

/** Run queries as an authenticated user: RLS and role checks apply exactly as in production. */
export async function withUser<R>(userId: string, fn: (q: Q) => Promise<R>): Promise<R> {
  const e = await engine();
  return e.tx(async (q) => {
    await q(`select set_config('request.jwt.claim.sub', $1, true)`, [userId]);
    await q(`set local role authenticated`);
    return fn(q);
  });
}
/** Unscoped access: only for login lookups, seeding and service workflows. */
export async function admin<R>(fn: (q: Q) => Promise<R>): Promise<R> { const e = await engine(); return fn(e.raw); }

/** Friendly message from database errors raised by the business rules. */
export function friendlyError(e: any): string {
  const m = String(e?.message || e);
  const known = m.match(/(VEHICLE_NOT_AVAILABLE|VEHICLE_RENTED|VEHICLE_STATUS|CUSTOMER_RESTRICTED|VALIDATION|FORBIDDEN|OVERPAYMENT|INVALID_STATE|NOT_FOUND|NOT_AUTHORIZED|NOT_CONNECTED):\s*(.*)/);
  if (known) return known[2] || known[1];
  if (/violates check constraint|out of range|value too long/.test(m)) return 'A value is outside the allowed range. Please check the numbers.';
  if (/duplicate key/.test(m)) return 'That value already exists (duplicate).';
  if (/row-level security|permission denied/.test(m)) return 'You do not have permission to do that.';
  if (/append-only/.test(m)) return 'Financial records cannot be edited or deleted. Use an adjustment.';
  return 'Something went wrong. Please check the details and try again.';
}
