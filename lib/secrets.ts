import crypto from 'node:crypto';
/** AES-256-GCM for per-shop provider secrets. Key comes from CREDENTIAL_KEY (64 hex chars), server only. Never log or return plaintext. */
function key(): Buffer {
  const k = process.env.CREDENTIAL_KEY || '';
  if (!/^[0-9a-fA-F]{64}$/.test(k)) throw new Error('CREDENTIAL_KEY is not configured (64 hex characters)');
  return Buffer.from(k, 'hex');
}
export const secretsConfigured = () => /^[0-9a-fA-F]{64}$/.test(process.env.CREDENTIAL_KEY || '');
export function encryptSecret(plain: string, bizId: string, provider: string): string {
  const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  c.setAAD(Buffer.from(`${bizId}:${provider}`)); // binds ciphertext to one shop + provider
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return `v1.${iv.toString('base64')}.${c.getAuthTag().toString('base64')}.${enc.toString('base64')}`;
}
export function decryptSecret(blob: string, bizId: string, provider: string): string {
  const [v, iv, tag, enc] = blob.split('.'); if (v !== 'v1') throw new Error('bad secret format');
  const d = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'));
  d.setAAD(Buffer.from(`${bizId}:${provider}`)); d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(enc, 'base64')), d.final()]).toString('utf8');
}
