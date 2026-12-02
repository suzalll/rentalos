/** Voice receptionist logic behind replaceable provider interfaces. BUILT, NOT LIVE-TESTED: no Exotel, LiveKit or Sarvam account was used. Only the fake providers below ran. */
import { handleMessage, type Tools, type Conv } from '../whatsapp/bot';

export interface Telephony { forwardTo(callId: string, number: string, ringSeconds: number): Promise<void>; hangup(callId: string): Promise<void> }
export interface Stt { transcribe(audio: Uint8Array, lang: 'hi' | 'en' | 'hinglish'): Promise<string> }
export interface Tts { speak(text: string, lang: 'hi' | 'en' | 'hinglish'): Promise<Uint8Array> }

export type VoiceSettings = { voice_enabled: boolean; voice_ring_seconds: number; voice_disclosure: string; voice_recording_enabled: boolean };
export type RouteDecision = { action: 'RING_SHOP' | 'AI' | 'MISSED'; ringSeconds?: number; disclosure?: string };

/** Shop phone rings first. If nobody answers inside the ring window, hand to the assistant only when the shop enabled it. Never route when a provider says the shop answered. */
export function decideRouting(s: VoiceSettings, st: { elapsedRingSeconds: number; shopAnswered: boolean; humanRequested?: boolean }): RouteDecision {
  if (st.shopAnswered) return { action: 'RING_SHOP' };
  if (st.humanRequested) return { action: 'RING_SHOP', ringSeconds: s.voice_ring_seconds };
  if (st.elapsedRingSeconds < s.voice_ring_seconds) return { action: 'RING_SHOP', ringSeconds: s.voice_ring_seconds - st.elapsedRingSeconds };
  return s.voice_enabled ? { action: 'AI', disclosure: s.voice_disclosure } : { action: 'MISSED' };
}

export type CallSession = { conv: Conv; transcript: string[]; handoff?: string; disclosed: boolean };
export const newSession = (phone: string): CallSession => ({ conv: { state: {}, unknown_count: 0, phone }, transcript: [], disclosed: false });

/** One turn: caller audio in, spoken reply out. Uses the same engine tools and the same rules as WhatsApp, so prices and availability are never made up. */
export async function callTurn(sess: CallSession, audio: Uint8Array, stt: Stt, tts: Tts, tools: Tools, settings: VoiceSettings, name = 'Caller') {
  const heard = (await stt.transcribe(audio, 'hinglish')).trim();
  sess.transcript.push('Caller: ' + heard);
  if (/^\s*(0|zero)\s*$/.test(heard)) { sess.handoff = 'Caller pressed 0'; return { audio: await tts.speak('Theek hai, main aapko shop se connect kar raha hoon.', 'hinglish'), transfer: true, text: '' }; }
  const out = await handleMessage(sess.conv, heard, name, tools);
  sess.conv = { ...sess.conv, state: out.state, unknown_count: out.unknown };
  const text = (sess.disclosed ? '' : settings.voice_disclosure + ' ') + out.reply.replace(/\n+/g, '. ');
  sess.disclosed = true; sess.transcript.push('Assistant: ' + out.reply);
  if (out.handoff) sess.handoff = out.handoff;
  return { audio: await tts.speak(text, 'hinglish'), transfer: !!out.handoff, text };
}
export const summarize = (s: CallSession) => (s.handoff ? `Transferred to shop: ${s.handoff}. ` : '') + `${s.transcript.length} turns.`;
