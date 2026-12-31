// OpenAI Realtime (WebRTC) wiring for Rune calls: voice aliases, tool schemas and a thin calls client.
// The API key never leaves this module/process and is never echoed back to a caller.
import { readFileSync } from 'node:fs';

const VOICES = JSON.parse(readFileSync(new URL('../voices.json', import.meta.url), 'utf8'));

/** Fish voice id -> OpenAI built-in voice name. */
export const OPENAI_VOICES = {
  // English (4 women, 4 men)
  '933563129e564b19a115bedd57b7406a': 'marin',   // Sarah
  'e3cd384158934cc9a01029cd7d278634': 'coral',   // Laura
  'b347db033a6549378b48d00acb0d06cd': 'shimmer', // Selene
  'f48d143a59a946ab87c0130fd081f349': 'sage',    // Polo
  '8f0d80aa445544ff82d1237bbba7e270': 'cedar',   // Adam
  '0b74ead073f2474a904f69033535b98e': 'echo',    // Calm
  '536d3a5e000945adb7038665781a4aca': 'ash',     // Ethan
  'bf322df2096a46f18c579d0baa36f41d': 'verse',   // Adrian
  // Spanish (4 women, 4 men — plus Luciérnaga on gpt-live)
  '692eb1e1023242219dc8caae8c56fb12': 'marin',   // Verity
  'c11e80c135c3432a95d54519f43a2519': 'shimmer', // Vale
  '70fb19852a484f3eb1d040423e2a8be7': 'coral',   // Nagi
  'bfed5c0810a347dbb62e8ccce7f59c48': 'ballad',  // Sofía
  'a07c76649e39469e900195450f39eaf9': 'echo',    // Félix
  '5e503fc64ded446a9f8636b6009db547': 'ash',     // Verity (man)
  'a1fe2e1b6f324e27929d5088f2d09be3': 'cedar',   // Valentino
  'def180b161a3498db94025d5124fcb2a': 'alloy',   // Néstor
};

/** OpenAI GPT-Live voices that do not exist in the Fish catalog (appended to the list). */
export const OPENAI_EXTRA_VOICES = [
  { id: 'openai-luciernaga', name: 'Luciérnaga', lang: 'es', gender: 'f', desc: 'Mexican Spanish (gpt-live)' },
];

/**
 * The catalog as OpenAI voices: same entries, `name` replaced by the OpenAI voice name, `desc` kept,
 * plus the GPT-Live-only voices.
 * @param {Array<object>} [list] voices.json-shaped entries
 * @returns {Array<object>}
 */
export function openaiVoices(list = VOICES) {
  return [...list.map((v) => ({ ...v, name: OPENAI_VOICES[v.id] || v.name })), ...OPENAI_EXTRA_VOICES];
}

/** Reasoning tool: the model speaks a one-line preamble, thinks via opencode, then speaks only the summary. */
export const THINK_TOOL = {
  type: 'function',
  name: 'think_with_opencode',
  description:
    'Use this when you need reasoning, a lookup or a calculation before answering. ' +
    'BEFORE calling it you MUST ALWAYS say one short, natural sentence out loud, 12 words maximum, ' +
    'telling the user what you are about to check. ' +
    'AFTER the tool returns, speak only the returned summary, briefly: never read out the JSON, ' +
    'the tool name, the whole result or your intermediate steps.',
  parameters: {
    type: 'object',
    additionalProperties: false,
    required: ['question'],
    properties: {
      question: { type: 'string', description: "What the user wants, in their own words and language. If a name or word sounded unclear, say so here." },
      context: { type: 'string', description: 'What was said before that the request depends on (who, which file, which date), in a few lines.' },
    },
  },
};

/** End-of-call tool: the model hangs up once the user is done. */
export const END_TOOL = {
  type: 'function',
  name: 'end_call',
  description:
    'Hang up the call. Use it only when the user says goodbye, asks to end the call or clearly has nothing left to do.',
  parameters: {
    type: 'object',
    additionalProperties: false,
    properties: {
      reason: { type: 'string' },
    },
  },
};

/**
 * Session object for POST /v1/realtime/calls (the `session` multipart field).
 * @param {{persona:{system_prompt:string}, lang:'es'|'en', voice:string, model?:string}} o
 * @returns {object}
 */
export function buildSession({ persona = {}, lang = 'es', voice, model } = {}) {
  const openaiVoice = OPENAI_VOICES[voice];
  if (!openaiVoice) throw new Error(`Unknown voice id: ${String(voice)}`);
  return {
    type: 'realtime',
    model: model || 'gpt-realtime-2.1',
    instructions: persona.system_prompt,
    output_modalities: ['audio'],
    audio: {
      input: {
        turn_detection: {
          type: 'semantic_vad',
          eagerness: 'low',
          create_response: true,
          interrupt_response: true,
        },
        transcription: { model: 'gpt-4o-mini-transcribe', language: lang },
        noise_reduction: { type: 'near_field' },
      },
      output: { voice: openaiVoice },
    },
    tools: [THINK_TOOL, END_TOOL],
    tool_choice: 'auto',
    max_output_tokens: 4096,
  };
}

/**
 * GPT-Live has no `session.tools` (the API answers 400 unknown_parameter). Function tools live under
 * `session.delegation.responses.tools`: GPT-Live delegates to a Responses backend model, that backend calls
 * the functions, the browser runs them and returns `function_call_output` over the data channel.
 * Docs: https://developers.openai.com/api/docs/guides/live-delegation and
 * https://developers.openai.com/api/docs/guides/live-migration ("Adapt your function handlers").
 */
export const LIVE_BACKEND_MODEL = 'gpt-6-luna';

/** think_with_opencode as seen by the Live backend (it never speaks, so no "say a sentence first" rule here). */
export const LIVE_THINK_TOOL = {
  type: 'function',
  name: 'think_with_opencode',
  description:
    "Ask the user's own OpenCode assistant. Use it for every request that needs reasoning, facts, a lookup, " +
    'a calculation, the user\'s files or projects, or an action. Returns JSON {status, summary, note}: ' +
    'relay only `summary`.',
  parameters: THINK_TOOL.parameters,
};

/** end_call as seen by the Live backend. */
export const LIVE_END_TOOL = {
  type: 'function',
  name: 'end_call',
  description: END_TOOL.description,
  parameters: END_TOOL.parameters,
};

const LANG_NAME = { es: 'Spanish', en: 'English' };

/** Delegation policy appended to the persona: GPT-Live only knows what the backend can do from this text. */
function liveInstructions(systemPrompt) {
  const policy = [
    '# Delegation policy',
    "Backend tools: the backend can reason, look things up, calculate and act through the user's OpenCode assistant, and it can hang up this call.",
    'Delegate to the backend when the user asks anything that needs reasoning, facts, a lookup, a calculation or an action, and when the user says goodbye or asks to end the call (say a short farewell first, then delegate the hang-up).',
    'Do not delegate for greetings, small talk, a brief clarification, or repeating a backend result that is still current.',
    'Before delegating, say one short natural sentence (12 words maximum) about what you are going to check. When the result arrives, say only its short summary: never read out JSON, tool names or intermediate steps.',
  ].join('\n');
  return systemPrompt ? `${systemPrompt}\n\n${policy}` : policy;
}

function backendInstructions(lang) {
  return [
    'You are the backend of a live voice call. You never talk to the caller directly: your text is relayed to the voice model, which speaks it.',
    'For every delegated request that needs reasoning, facts, a lookup, a calculation or an action, call think_with_opencode once with the caller\'s question and short context from the conversation. Never answer from your own knowledge.',
    'When it returns, reply with only its summary in one or two short sentences, never JSON or tool names.',
    'If the caller said goodbye or asked to end the call, call end_call and reply with nothing else.',
    `The conversation language is ${LANG_NAME[lang] || LANG_NAME.es}.`,
  ].join('\n');
}

/**
 * Session object for POST /v1/live/sessions (GPT-Live, the `session` field next to `transport`).
 * No turn detection, transcription or audio format here: the live model owns the turns and WebRTC
 * negotiates the format. The greeting is a startup `developer` message in `input` (there is no
 * `response.create` greeting in GPT-Live); the browser waits for `session.started`.
 * @param {{persona:{system_prompt:string, first_message?:string}, lang:'es'|'en', voice:string, model?:string, backendModel?:string}} o
 * @returns {object}
 */
export function buildLiveSession({ persona = {}, lang = 'es', voice, model, backendModel } = {}) {
  const openaiVoice = voice === 'openai-luciernaga' ? 'luciernaga' : (OPENAI_VOICES[voice] || 'marin');
  const backend = typeof backendModel === 'string' && backendModel.trim() ? backendModel.trim() : LIVE_BACKEND_MODEL;
  const responses = {
    model: backend,
    instructions: backendInstructions(lang),
    tools: [LIVE_THINK_TOOL, LIVE_END_TOOL],
    tool_choice: 'auto',
    parallel_tool_calls: false, // one call at a time: the browser answers each call, then sends response.create
  };
  if (backend === LIVE_BACKEND_MODEL) responses.reasoning = { effort: 'low' }; // voice latency; only for the known default model
  const session = {
    model: model && model.startsWith('gpt-live-') ? model : 'gpt-live-1.1',
    instructions: liveInstructions(persona.system_prompt),
    audio: { output: { voice: openaiVoice } },
    delegation: { type: 'responses', responses },
  };
  if (persona.first_message) {
    session.input = [{
      type: 'message',
      role: 'developer',
      content: [{ type: 'input_text', text: `Greet the caller now. Say exactly this sentence and nothing else: "${persona.first_message}" Then pause and listen.` }],
    }];
  }
  return session;
}

const ERROR_LIMIT = 300;

/** Last path segment of a header value, ignoring query-less prefixes such as '/v1/realtime/calls/'. */
function lastSegment(value) {
  const s = String(value || '').split('?')[0].trim().replace(/\/+$/, '');
  const i = s.lastIndexOf('/');
  return i === -1 ? s : s.slice(i + 1);
}

/**
 * Minimal Realtime calls client (SDP offer in, answer SDP out).
 * @param {{key:string, fetch?:Function, base?:string}} o
 * @returns {{createCall:(sdpOffer:string, session:object)=>Promise<object>, hangup:(callId:string)=>Promise<object>}}
 */
export function openaiClient({ key, fetch = globalThis.fetch, base = 'https://api.openai.com' } = {}) {
  // Belt and braces: an upstream body must never be able to echo the key back out.
  const redact = (text) => {
    const s = String(text ?? '');
    return (key ? s.split(key).join('[redacted]') : s).slice(0, ERROR_LIMIT);
  };

  return {
    async createCall(sdpOffer, session) {
      const form = new FormData();
      form.set('sdp', sdpOffer);
      form.set('session', JSON.stringify(session));
      const r = await fetch(base + '/v1/realtime/calls', {
        method: 'POST',
        headers: { authorization: `Bearer ${key}` },
        body: form,
      });
      const text = await r.text();
      if (!r.ok) return { ok: false, status: r.status, sdp: '', callId: null, error: redact(text) };
      const location = typeof r.headers?.get === 'function' ? r.headers.get('location') : '';
      return { ok: true, status: r.status, sdp: text, callId: lastSegment(location), error: null };
    },

    async createLiveCall(sdpOffer, session) {
      const r = await fetch(base + '/v1/live/sessions', {
        method: 'POST',
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: JSON.stringify({ session, transport: { type: 'webrtc', sdp: sdpOffer } }),
      });
      const text = await r.text();
      if (!r.ok) return { ok: false, status: r.status, sdp: '', callId: null, error: redact(text) };
      let data = {};
      try { data = JSON.parse(text) || {}; } catch { data = {}; }
      return { ok: true, status: r.status, sdp: data?.transport?.sdp || '', callId: data?.session?.id || null, error: null };
    },

    async hangup(callId) {
      const r = await fetch(base + '/v1/realtime/calls/' + encodeURIComponent(callId) + '/hangup', {
        method: 'POST',
        headers: { authorization: `Bearer ${key}` },
      });
      await r.text().catch(() => '');
      return { ok: r.ok, status: r.status };
    },
  };
}
