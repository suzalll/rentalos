/** Real provider adapters for the voice interfaces. BUILT FROM THE PROVIDERS' PUBLISHED API DOCS, NOT LIVE-TESTED: no Sarvam or Exotel account was used, tests run on a fake network only.
 *  Secrets go in headers or basic auth, never in URLs, and error text never echoes them. */
import type { Stt, Tts, Telephony } from './voice';
const LANG = { hi: 'hi-IN', en: 'en-IN', hinglish: 'hi-IN' } as const;
const clean = (m: string, ...secrets: string[]) => secrets.filter(Boolean).reduce((t, s) => t.split(s).join('***'), m).slice(0, 200);
export function sarvamStt(key: string, f: typeof fetch = fetch): Stt {
  return { async transcribe(audio, lang) {
    const fd = new FormData(); fd.append('file', new Blob([audio as BlobPart], { type: 'audio/wav' }), 'audio.wav'); fd.append('model', 'saaras:v4'); fd.append('language_code', LANG[lang]); fd.append('mode', lang === 'hinglish' ? 'codemix' : 'transcribe');
    const r = await f('https://api.sarvam.ai/speech-to-text', { method: 'POST', headers: { 'api-subscription-key': key }, body: fd });
    if (!r.ok) throw new Error(clean(`Sarvam STT HTTP ${r.status}`, key)); const j: any = await r.json(); if (typeof j.transcript !== 'string') throw new Error('Sarvam STT: no transcript in response'); return j.transcript; } };
}
export function sarvamTts(key: string, speaker = 'shubh', f: typeof fetch = fetch): Tts {
  return { async speak(text, lang) {
    if (!text || text.length > 2500) throw new Error('Sarvam TTS: text must be 1 to 2500 characters');
    const r = await f('https://api.sarvam.ai/text-to-speech', { method: 'POST', headers: { 'api-subscription-key': key, 'content-type': 'application/json' }, body: JSON.stringify({ text, language_code: LANG[lang], speaker, model: 'bulbul:v3' }) });
    if (!r.ok) throw new Error(clean(`Sarvam TTS HTTP ${r.status}`, key)); const j: any = await r.json(); if (!Array.isArray(j.audios) || !j.audios.length) throw new Error('Sarvam TTS: no audio in response');
    return new Uint8Array(Buffer.from(j.audios.join(''), 'base64')); } };
}
export type ExotelCreds = { account_sid: string; api_key: string; api_token: string; exophone: string };
/** Exotel Voice v1. Verified call: Connect Two Numbers. Forwarding an inbound call to the shop phone and hang-up are set in the Exotel call flow (applets), not by this API, so those two throw instead of pretending. */
export function exotelTelephony(c: ExotelCreds, f: typeof fetch = fetch): Telephony & { connectCall(from: string, to: string, timeoutSeconds?: number, statusCallback?: string): Promise<{ sid?: string }> } {
  const auth = 'Basic ' + Buffer.from(`${c.api_key}:${c.api_token}`).toString('base64');
  return {
    async connectCall(from, to, timeoutSeconds, statusCallback) {
      const body = new URLSearchParams({ From: from, To: to, CallerId: c.exophone }); if (timeoutSeconds) body.set('TimeOut', String(timeoutSeconds)); if (statusCallback) body.set('StatusCallback', statusCallback);
      const r = await f(`https://api.exotel.com/v1/Accounts/${encodeURIComponent(c.account_sid)}/Calls/connect.json`, { method: 'POST', headers: { authorization: auth, 'content-type': 'application/x-www-form-urlencoded' }, body });
      if (!r.ok) throw new Error(clean(`Exotel HTTP ${r.status}`, c.api_key, c.api_token)); const j: any = await r.json().catch(() => ({})); return { sid: j?.Call?.Sid };
    },
    async forwardTo() { throw new Error('PENDING_CONFIG: inbound forwarding is set in the Exotel call flow, not through this adapter'); },
    async hangup() { throw new Error('PENDING_CONFIG: hang-up is not supported by this adapter'); },
  };
}
