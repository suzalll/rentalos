// Provider field definitions, validation and READ-ONLY connection tests. No test sends a message, places a call, publishes or charges.
export type FieldDef = { key: string; label: string; secret: boolean; pattern?: RegExp; help: string; min?: number };
export type ProviderDef = { key: string; name: string; fields: FieldDef[]; testable: boolean; note: string };
const digits = (min: number, max: number) => new RegExp(`^[0-9]{${min},${max}}$`);
export const REGISTRY: ProviderDef[] = [
  { key: 'whatsapp', name: 'WhatsApp Cloud API (Meta)', testable: true, note: 'Test reads the phone number record. It sends no message.', fields: [
    { key: 'phone_number_id', label: 'Phone number ID', secret: false, pattern: digits(5, 20), help: 'Digits only, from Meta WhatsApp Manager.' },
    { key: 'access_token', label: 'Access token', secret: true, min: 20, help: 'Permanent system-user token.' },
    { key: 'app_secret', label: 'App secret', secret: true, min: 10, help: 'Used to verify webhook signatures.' },
    { key: 'verify_token', label: 'Webhook verify token', secret: true, min: 8, help: 'A string you choose and also enter in Meta.' }] },
  { key: 'razorpay', name: 'Razorpay', testable: true, note: 'Test reads one payment record. It creates no link and charges nothing.', fields: [
    { key: 'key_id', label: 'Key ID', secret: false, pattern: /^rzp_(test|live)_[A-Za-z0-9]{6,}$/, help: 'Starts with rzp_test_ or rzp_live_.' },
    { key: 'key_secret', label: 'Key secret', secret: true, min: 10, help: 'Shown once in the Razorpay dashboard.' },
    { key: 'webhook_secret', label: 'Webhook secret', secret: true, min: 6, help: 'The secret set on the webhook in Razorpay.' }] },
  { key: 'meta_ads', name: 'Meta Ads (read-only)', testable: true, note: 'Test reads the ad account name. It changes nothing.', fields: [
    { key: 'ad_account_id', label: 'Ad account ID', secret: false, pattern: digits(5, 20), help: 'Digits only, without act_.' },
    { key: 'access_token', label: 'Access token', secret: true, min: 20, help: 'Needs ads_read only.' }] },
  { key: 'google_ads', name: 'Google Ads', testable: false, note: 'No connection test is built, so this can be saved but never shows Connected.', fields: [
    { key: 'customer_id', label: 'Customer ID', secret: false, pattern: digits(10, 10), help: '10 digits, no dashes.' },
    { key: 'developer_token', label: 'Developer token', secret: true, min: 10, help: 'From the Google Ads API center.' },
    { key: 'refresh_token', label: 'OAuth refresh token', secret: true, min: 20, help: 'From your OAuth app.' }] },
  { key: 'voice', name: 'Voice and telephony provider', testable: false, note: 'Sarvam (speech) and Exotel (calls) adapters are built from their docs but no safe read-only test exists, so this can be saved and never shows Connected until one is verified with a real account.', fields: [
    { key: 'account_id', label: 'Account ID', secret: false, pattern: /^[A-Za-z0-9_-]{3,60}$/, help: 'Your provider account identifier.' },
    { key: 'api_key', label: 'API key', secret: true, min: 8, help: 'Provider API key.' },
    { key: 'api_token', label: 'API token', secret: true, min: 8, help: 'Provider API token.' },
    { key: 'caller_id', label: 'Shop phone number', secret: false, pattern: /^\+?[0-9]{8,15}$/, help: 'The number callers dial.' }] },
  { key: 'instagram', name: 'Instagram publishing', testable: true, note: 'Test reads the account username. It publishes nothing.', fields: [
    { key: 'ig_user_id', label: 'Instagram business account ID', secret: false, pattern: digits(5, 25), help: 'Digits only.' },
    { key: 'access_token', label: 'Access token', secret: true, min: 20, help: 'OAuth token from the owner.' }] },
  { key: 'facebook', name: 'Facebook publishing', testable: true, note: 'Test reads the page name. It publishes nothing.', fields: [
    { key: 'page_id', label: 'Page ID', secret: false, pattern: digits(5, 25), help: 'Digits only.' },
    { key: 'access_token', label: 'Page access token', secret: true, min: 20, help: 'OAuth token from the owner.' }] },
];
export const providerDef = (k: string) => REGISTRY.find((p) => p.key === k);
/** Returns field errors by key. Messages never contain the submitted value. */
export function validateCreds(provider: string, v: Record<string, string>): Record<string, string> {
  const def = providerDef(provider); const errs: Record<string, string> = {}; if (!def) return { _: 'Unknown provider' };
  for (const f of def.fields) { const x = (v[f.key] ?? '').trim();
    if (!x) errs[f.key] = 'Required';
    else if (f.pattern && !f.pattern.test(x)) errs[f.key] = 'Format looks wrong. ' + f.help;
    else if (f.min && x.length < f.min) errs[f.key] = `Too short (at least ${f.min} characters).`; }
  return errs;
}
export const maskValue = (s: string) => (s.length <= 4 ? '••••' : '••••' + s.slice(-4));
/** Hint stored next to the ciphertext: masked values only. */
export const buildHint = (provider: string, v: Record<string, string>) => (providerDef(provider)?.fields ?? []).map((f) => `${f.key}: ${f.secret ? maskValue(v[f.key] ?? '') : (f.key === 'key_id' || f.key === 'phone_number_id' || f.key.endsWith('_id') ? v[f.key] : maskValue(v[f.key] ?? ''))}`).join(' | ');
export type TestResult = { ok: boolean; detail: string; kind: 'LIVE' | 'DRY_RUN' | 'UNSUPPORTED' };
/** Read-only checks. In dry-run mode nothing leaves the server and the result can never be a pass. */
export async function testConnection(provider: string, v: Record<string, string>, opts: { live: boolean; f?: typeof fetch }): Promise<TestResult> {
  const def = providerDef(provider); if (!def) return { ok: false, detail: 'Unknown provider', kind: 'UNSUPPORTED' };
  if (!def.testable) return { ok: false, detail: 'No connection test exists for this provider yet. Saved, not verified.', kind: 'UNSUPPORTED' };
  if (!opts.live) return { ok: false, detail: 'Dry run: format checked, no request sent. This environment does not call real providers, so it cannot be marked Connected.', kind: 'DRY_RUN' };
  const f = opts.f ?? fetch; const G = 'https://graph.facebook.com/v21.0';
  let url = ''; const headers: Record<string, string> = {};
  if (provider === 'whatsapp') { url = `${G}/${v.phone_number_id}?fields=display_phone_number,verified_name`; headers.authorization = `Bearer ${v.access_token}`; }
  else if (provider === 'razorpay') { url = 'https://api.razorpay.com/v1/payments?count=1'; headers.authorization = 'Basic ' + Buffer.from(`${v.key_id}:${v.key_secret}`).toString('base64'); }
  else if (provider === 'meta_ads') { url = `${G}/act_${v.ad_account_id}?fields=name,account_status`; headers.authorization = `Bearer ${v.access_token}`; }
  else if (provider === 'instagram') { url = `${G}/${v.ig_user_id}?fields=username`; headers.authorization = `Bearer ${v.access_token}`; }
  else if (provider === 'facebook') { url = `${G}/${v.page_id}?fields=name`; headers.authorization = `Bearer ${v.access_token}`; }
  try { const r = await f(url, { method: 'GET', headers });
    return r.ok ? { ok: true, detail: 'Provider accepted the credentials (read-only check).', kind: 'LIVE' } : { ok: false, detail: `Provider rejected the check (HTTP ${r.status}).`, kind: 'LIVE' };
  } catch { return { ok: false, detail: 'Could not reach the provider.', kind: 'LIVE' }; }
}
