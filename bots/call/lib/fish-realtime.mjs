// Fish Audio Realtime (Realtime1-Mini) wiring for Rune calls: voice catalog, the `session.update` payload and the
// server-side upstream socket opener. The Fish API key stays in this process: the browser only talks to our relay
// (lib/fish-realtime-relay.mjs), never to api.fish.audio.
// Docs: https://docs.fish.audio/api-reference/endpoint/websocket/realtime
import { readFileSync } from 'node:fs';
import { THINK_TOOL, END_TOOL } from './openai.mjs';

const VOICES = JSON.parse(readFileSync(new URL('../voices.json', import.meta.url), 'utf8'));

/** The only Realtime model Fish Audio serves on /v1/realtime (the open-weight Realtime1-Mini stack). */
export const FISH_REALTIME_MODEL = 'realtime-1-mini';
/** PCM16 mono rate used both ways (accepted range upstream: 8000-48000 Hz). */
export const FISH_REALTIME_RATE = 24000;

/** Voices are Fish Voice Library ids (32 lowercase hex), so the catalog passes through as is. */
export function fishRealtimeVoices(list = VOICES) {
  return list.map((v) => ({ ...v }));
}

/**
 * `session` object for the Realtime `session.update` event. Fields follow the Fish Realtime docs: only `eagerness`,
 * `create_response` and `interrupt_response` apply inside `turn_detection`; thinking stays on (recommended: the model
 * starts thinking before the caller finishes); caller transcripts come from transcribe-2-pro for the chat log.
 * @param {{persona:{system_prompt?:string}, lang?:'es'|'en', voice:string, rate?:number}} o
 * @returns {object}
 */
export function buildFishRealtimeSession({ persona = {}, lang = 'es', voice, rate = FISH_REALTIME_RATE } = {}) {
  if (typeof voice !== 'string' || !/^[0-9a-f]{32}$/.test(voice)) throw new Error(`Unknown voice id: ${String(voice)}`);
  const hz = Number(rate) >= 8000 && Number(rate) <= 48000 ? Math.round(Number(rate)) : FISH_REALTIME_RATE;
  const language = lang === 'en' ? 'en' : 'es';
  return {
    type: 'realtime',
    instructions: typeof persona.system_prompt === 'string' ? persona.system_prompt : '',
    tools: [THINK_TOOL, END_TOOL],
    tool_choice: 'auto',
    output_modalities: ['audio'],
    audio: {
      input: {
        format: { type: 'audio/pcm', rate: hz },
        turn_detection: { type: 'semantic_vad', eagerness: 'low', create_response: true, interrupt_response: true },
        transcription: { language },
      },
      output: { format: { type: 'audio/pcm', rate: hz }, voice },
    },
    // fish.language stays auto so the persona's own language rule can switch languages mid-call.
    fish: { language: 'auto', thinking: true, include_reasoning: false, audio_lead_ms: 100, clock: 'wall' },
  };
}

/** https://api.fish.audio -> wss://api.fish.audio/v1/realtime?model=realtime-1-mini (http -> ws for tests). */
export function fishRealtimeUrl(api = 'https://api.fish.audio', model = FISH_REALTIME_MODEL) {
  const base = String(api || 'https://api.fish.audio').trim().replace(/\/+$/, '').replace(/^http/i, 'ws');
  return `${base}/v1/realtime?model=${encodeURIComponent(model)}`;
}

/**
 * Opens the upstream socket authenticated with the server's key. Node 22+ ships a WebSocket client whose
 * constructor accepts request headers (the same option we rely on for the Authorization header).
 * @param {{key:string, api?:string, model?:string, WebSocketImpl?:Function}} o
 * @returns {WebSocket}
 */
export function openFishRealtime({ key, api = 'https://api.fish.audio', model = FISH_REALTIME_MODEL, WebSocketImpl = globalThis.WebSocket } = {}) {
  if (typeof WebSocketImpl !== 'function') throw new Error('WebSocket is not available in this Node.js runtime');
  return new WebSocketImpl(fishRealtimeUrl(api, model), { headers: { Authorization: `Bearer ${key}` } });
}
