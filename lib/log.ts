/** Structured JSON logs, one line per event. Secret-looking keys and values are redacted before writing. */
const SECRET_KEY = /(secret|token|password|passwd|authorization|api[_-]?key|credential|cookie|cvv|card)/i;
const SECRET_VAL = /(Bearer\s+[A-Za-z0-9._-]{8,}|v1\.[A-Za-z0-9+/=]+\.[A-Za-z0-9+/=]+\.[A-Za-z0-9+/=]+|sk[-_][A-Za-z0-9]{10,}|[A-Fa-f0-9]{48,})/g;
export function redact(v: any, depth = 0): any {
  if (v == null || depth > 5) return v;
  if (typeof v === 'string') return v.replace(SECRET_VAL, '[redacted]').slice(0, 500);
  if (Array.isArray(v)) return v.slice(0, 20).map((x) => redact(x, depth + 1));
  if (typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, SECRET_KEY.test(k) ? '[redacted]' : redact(x, depth + 1)]));
  return v;
}
export function log(level: 'info' | 'warn' | 'error', event: string, fields: Record<string, any> = {}) {
  const line = JSON.stringify({ ts: new Date().toISOString(), level, event, ...redact(fields) });
  (level === 'error' ? process.stderr : process.stdout).write(line + '\n');
}
