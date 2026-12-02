import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { isDemo } from './db';

const ALLOWED: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };
const MAX = 8 * 1024 * 1024;
const root = () => path.join(process.cwd(), '.data', 'uploads');
export const storageConfigured = () => isDemo || !!(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_KEY);

/** Private storage. Demo: local disk (never served statically). Supabase: private bucket via server-side service key. */
export async function saveUpload(file: File, bizId: string, folder: string): Promise<string> {
  const ext = ALLOWED[file.type];
  if (!ext) throw new Error('VALIDATION: only JPG, PNG, WebP or PDF files are allowed');
  if (file.size > MAX) throw new Error('VALIDATION: file is larger than 8 MB');
  if (file.size === 0) throw new Error('VALIDATION: empty file');
  const rel = `${bizId}/${folder}/${crypto.randomUUID()}.${ext}`;
  const buf = Buffer.from(await file.arrayBuffer());
  if (isDemo) {
    const full = path.join(root(), rel); fs.mkdirSync(path.dirname(full), { recursive: true }); fs.writeFileSync(full, buf);
  } else {
    if (!storageConfigured()) throw new Error('VALIDATION: file storage is not configured');
    const r = await fetch(`${process.env.SUPABASE_URL}/storage/v1/object/rentalos-private/${rel}`, { method: 'POST', headers: { Authorization: `Bearer ${process.env.SUPABASE_SERVICE_KEY}`, 'content-type': file.type }, body: buf });
    if (!r.ok) throw new Error('VALIDATION: upload failed');
  }
  return rel;
}
export async function readUpload(rel: string): Promise<{ data: Buffer; type: string } | null> {
  if (rel.includes('..')) return null;
  const ext = rel.split('.').pop() || '';
  const type = Object.entries(ALLOWED).find(([, e]) => e === ext)?.[0] || 'application/octet-stream';
  if (isDemo) { const full = path.join(root(), rel); if (!full.startsWith(root()) || !fs.existsSync(full)) return null; return { data: fs.readFileSync(full), type }; }
  const r = await fetch(`${process.env.SUPABASE_URL}/storage/v1/object/rentalos-private/${rel}`, { headers: { Authorization: `Bearer ${process.env.SUPABASE_SERVICE_KEY}` } });
  if (!r.ok) return null;
  return { data: Buffer.from(await r.arrayBuffer()), type };
}
/** Short-lived URL for a private file (Supabase Storage sign endpoint). Needed so Meta can fetch an approved post image. Not available in demo mode. */
export async function signedUrl(rel: string, seconds = 300): Promise<string> {
  if (isDemo || !process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_KEY) throw new Error('PENDING_CONFIG: file storage is not configured for signed links');
  const r = await fetch(`${process.env.SUPABASE_URL}/storage/v1/object/sign/rentalos-private/${rel}`, { method: 'POST', headers: { Authorization: `Bearer ${process.env.SUPABASE_SERVICE_KEY}`, 'content-type': 'application/json' }, body: JSON.stringify({ expiresIn: seconds }) });
  if (!r.ok) throw new Error(`storage sign HTTP ${r.status}`); const j: any = await r.json(); if (!j.signedURL) throw new Error('storage sign: no URL'); return `${process.env.SUPABASE_URL}/storage/v1${j.signedURL}`;
}
