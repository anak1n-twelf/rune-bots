# Voice provider contract (DRAFT v0, to be refined with research/mp-*.md)

One call UI, many voice providers. The page (`app.js`) only talks to a `CallProvider`; the server only talks to a
`ProviderServer`. Everything provider-specific lives behind these two interfaces, one pair per provider.

```
page (app.js, spectrum.js)
   |  CallProvider  (browser)           fish | elevenlabs | openai | opencode
   v
our server (server.mjs)
   |  ProviderServer (node)             mints the session, applies persona, adapts the think tool
   v
provider cloud  --webhook/function call-->  think tool (lib/think.mjs)  -->  real Bots bot (OpenCode)
```

## 1. Shared types

```ts
type Persona = {            // built once per call by lib/persona.mjs, identical for every provider
  botName: string;
  language: 'en' | 'es';
  voiceId: string;          // id from OUR catalog (voices.json), mapped to the provider's own id by the adapter
  systemPrompt: string;     // identity + instructions + language rule + think-tool rule
  firstMessage: string;
};
type CallState  = 'idle' | 'connecting' | 'connected';
type AgentState = 'listening' | 'thinking' | 'speaking' | 'idle';
type EndReason  = 'user_hangup' | 'agent_hangup' | 'conversation_timeout' | 'connection_lost' | 'internal_error' | 'escalated' | 'agent_left';
```

## 2. CallProvider (browser side) - what the UI may rely on

```ts
interface CallProvider extends EventTarget {
  readonly id: 'fish' | 'elevenlabs' | 'openai' | 'opencode';
  readonly capabilities: {            // the UI hides what a provider cannot do instead of faking it
    voices: boolean;                  // per-session voice override
    languages: boolean;
    typedMessages: boolean;           // sendText
    rawTracks: boolean;               // false => spectrum uses analyser data via audioLevels()
    thinkTool: boolean;               // can call think_with_opencode
  };
  start(req: { runeBotId: string; voiceId: string; language: 'en'|'es'; instructions: string; model?: string }): Promise<void>;
  stop(): Promise<void>;              // MUST end the provider session so billing stops
  setMuted(muted: boolean): Promise<void>;
  sendText(text: string): Promise<void> | void;
  decide(approvalId: number, decision: 'once' | 'reject'): Promise<boolean>;   // shared, goes to OUR server
  audioLevels?(): { mic: Uint8Array; agent: Uint8Array } | null;               // only when rawTracks is false
  // events (CustomEvent.detail):
  //  'state'      CallState
  //  'agentState' AgentState
  //  'transcript' { who: 'you' | 'agent', text: string }          final text only
  //  'track'      { kind: 'mic' | 'agent', track: MediaStreamTrack }   when rawTracks
  //  'ended'      { reason: EndReason }
  //  'answer'     { id, model, by, question, text, summary }       long answers   (shared poller)
  //  'approval' / 'approvals'                                       shared poller
  //  'error'      string
}
```

Shared (not per provider): the answers poller, the approvals poller and `decide()`. They talk to OUR server, keyed by
OUR call id, so they live in a base class `BaseCallProvider` that every adapter extends.

## 3. ProviderServer (node side)

```ts
interface ProviderServer {
  readonly id: string;
  catalog(): VoiceEntry[];                                   // voices this provider offers, in OUR ids
  createSession(p: { persona: Persona; callId: string }):    // callId = our id (used by answers/approvals/think)
    Promise<{ clientConfig: object /* what the browser needs to connect, short-lived */; providerSessionId: string }>;
  endSession(providerSessionId: string): Promise<void>;
  // The think tool arrives differently per provider (webhook body, function-call args). The adapter normalizes it:
  parseToolCall(req): { question: string; context: string; callId: string } | null;
  toolReply(result: ThinkResult): object;                    // shape the provider expects back
}
type ThinkResult = { status: 'done' | 'working' | 'failed'; summary: string; note: string };
```

`lib/think.mjs` stays provider-neutral: it takes `{question, context, callId}` and returns `ThinkResult`.
Today `fish_session_id` is used as the call id; that becomes `callId` (ours), mapped to the provider session.

## 4. Behaviour every provider must reproduce (the "same experience" checklist)

1. Speaks the persona's first message in the chosen language and voice.
2. Says ONE short natural sentence before calling the think tool, then speaks only `summary` after the result.
3. A tool call can take up to ~290 s; the conversation must stay alive (or the provider must tolerate the wait).
4. Reports final transcripts of both sides, agent state, and the end reason.
5. Hangup from either side ends the provider session.
6. The browser never receives our API key.

## 5. Per-provider notes (verified against the worker research + official docs, 2026-12)

| | fish | elevenlabs | openai (Realtime) | openai (GPT-Live) | opencode-only |
|---|---|---|---|---|---|
| session mint | `POST /v1/agent/sessions` -> LiveKit url+token | signed URL / conversation token (server, xi-api-key) | `POST /v1/realtime/client_secrets`, browser WebRTC SDP | browser SDP -> our server -> `POST /v1/live/sessions` (201, session.id + SDP answer) | none: our own mic -> STT -> OpenCode -> TTS loop |
| persona | session `overrides` (first_message, system_prompt, voice_id, language) | overrides, need Security toggles enabled per field | `session.update` instructions + voice | `session.instructions` | ours |
| first message | override (greeting mode quirk, unverified by ear) | `first_message` override | NO field: emulate with `conversation.item.create` + `response.create` on channel open | NO field: same emulation | ours |
| think tool | webhook tool, background up to 300 s | webhook tool, `pre_tool_speech: force`, cap 300 s | function calling over data channel (we run it, reply with function_call_output) | delegation guide (`live-delegation`), format UNVERIFIED | direct |
| raw tracks (spectrum) | yes | no -> analyser fallback | yes (WebRTC tracks) | yes | n/a |
| thinking state | agent state | synthesise from tool events | synthesise from function-call events | UNVERIFIED | ours |
| hangup | `user.hangup` + delete | `end_call` tool must be added; `endSession()` | close PC / `/hangup` | send `session.close`, wait `session.closed` (has `usage`) | ours |
| billing | per minute | per minute | tokens | per voice-minute, 15 s billed at init | TTS only |

Naming trap: OpenAI "GPT-Live" (`gpt-live-1.1`, `/v1/live/sessions`) is a different product from the Realtime API
(`gpt-realtime-*`). The adapter id `openai` = Realtime; `openai-live` can be added later behind the same interface.

Open: where "opencode-only" gets its ears and mouth (browser SpeechRecognition + a TTS provider, or Fish/ElevenLabs TTS only).
