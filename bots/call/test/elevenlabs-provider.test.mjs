// node test/elevenlabs-provider.test.mjs  (fake SDK + fake browser globals, no server, no network)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

// ---------- fake browser -------------------------------------------------------
const define = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
// Must extend Event: node's EventTarget only dispatches real Event instances.
define('CustomEvent', class CustomEvent extends Event { constructor(type, init = {}) { super(type); this.detail = init.detail; } });

const ops = [];   // 'startSession' / 'endSession' / 'api-end', in order
const calls = [];
const gum = [];
const mics = [];
define('navigator', {
  mediaDevices: {
    getUserMedia: async (c) => {
      gum.push(c);
      const track = { kind: 'audio', enabled: true, stopped: false, stop() { this.stopped = true; } };
      mics.push(track);
      return { getAudioTracks: () => [track], getTracks: () => [track] };
    },
  },
});

const bins = new Uint8Array([1, 2, 3, 4]);
let sessionStatus = 200;
let sessionReply = {
  session_id: 'conv_1',
  conversation_token: 'tok-1',
  overrides: { agent: { prompt: { prompt: 'be nice' } }, tts: { voiceId: 'voice-y' } },
};

define('fetch', async (url, init = {}) => {
  calls.push({ url, method: init.method || 'GET', headers: init.headers || {}, body: init.body ? JSON.parse(init.body) : undefined });
  const reply = (o, status = 200) => ({ ok: status < 400, status, json: async () => o });
  if (url === '/api/elevenlabs/session') return reply(sessionReply, sessionStatus);
  if (url.startsWith('/api/end/')) { ops.push('api-end'); return reply({ ok: true }); }
  if (/^\/api\/approvals\/[^/?]+\/[^/?]+/.test(url)) return reply({ ok: true });
  if (url.startsWith('/api/answers/')) return reply([]);
  if (url.startsWith('/api/approvals/')) return reply([]);
  return reply({});
});

// ---------- fake SDK ------------------------------------------------------------
let sessionArgs = null;
let nextConversation = null;
const loader = async () => ({
  Conversation: {
    async startSession(args) { ops.push('startSession'); sessionArgs = args; return nextConversation; },
  },
});
const makeConv = ({ throwOnEnd = false } = {}) => ({
  muted: [], sent: [], ended: 0, bins,
  async endSession() { ops.push('endSession'); if (throwOnEnd) throw new Error('session already gone'); this.ended++; },
  setMicMuted(m) { this.muted.push(m); },
  sendUserMessage(t) { this.sent.push(t); },
  getOutputByteFrequencyData() { return this.bins; },
});

const { ElevenLabsClient, cleanAgentText } = await import('../public/elevenlabs-provider.mjs');
ElevenLabsClient.loader = loader; // the default would import the real SDK

const EVENTS = ['state', 'agentState', 'transcript', 'track', 'event', 'answer', 'approval', 'approvals', 'ended', 'error'];
const watch = (client) => { const log = []; for (const t of EVENTS) client.addEventListener(t, (e) => log.push({ type: t, detail: e.detail })); return log; };
const of = (log, type) => log.filter((e) => e.type === type).map((e) => e.detail);
const call = (url) => calls.find((c) => c.url === url);

// ---------- surface --------------------------------------------------------------
const client = new ElevenLabsClient();
const log = watch(client);
assert.ok(client instanceof EventTarget);
assert.equal(client.active, false);
for (const m of ['runebots', 'models', 'voices', 'voiceSample', 'start', 'stop', 'setMuted', 'sendText', 'decide']) {
  assert.equal(typeof client[m], 'function', `${m} is part of the public API`);
}

// ---------- start: session POST + startSession args -------------------------------
const conv = makeConv();
nextConversation = conv;
await client.start({ runeBotId: 'bot-1', model: 'model-x', voiceId: 'voice-y', instructions: 'be nice' });
assert.equal(client.active, true, 'active while the call is up');

const sessionCall = call('/api/elevenlabs/session');
assert.equal(sessionCall.method, 'POST');
assert.deepEqual(sessionCall.body, { runeBotId: 'bot-1', model: 'model-x', voiceId: 'voice-y', instructions: 'be nice' });
assert.equal(sessionCall.headers['x-rune-call'], '1');
assert.equal(sessionCall.headers['content-type'], 'application/json');
assert.deepEqual(gum[0], { audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });

const micEvents = of(log, 'track').filter((t) => t.kind === 'mic');
assert.equal(micEvents.length, 1);
assert.equal(micEvents[0].track, mics[0], 'our own capture is the mic track');
assert.deepEqual(of(log, 'state'), ['connecting'], 'connected waits for the SDK callback');
assert.equal(of(log, 'track').some((t) => t.kind === 'agent'), false, 'agent track comes with connect');

assert.ok(sessionArgs, 'startSession was called');
assert.equal(sessionArgs.conversationToken, 'tok-1');
assert.equal(sessionArgs.connectionType, 'webrtc');
assert.deepEqual(sessionArgs.overrides, sessionReply.overrides, 'overrides passed through untouched');
assert.deepEqual(sessionArgs.dynamicVariables, { rune_sid: 'conv_1' });
for (const k of ['onConnect', 'onDisconnect', 'onMessage', 'onModeChange', 'onStatusChange', 'onError', 'onDebug']) {
  assert.equal(typeof sessionArgs[k], 'function', `${k} callback registered`);
}

// ---------- connect: state + spectrum-only agent track ----------------------------
sessionArgs.onConnect({ conversationId: 'conv_1' });
sessionArgs.onStatusChange({ status: 'connected' }); // the same state must not be emitted twice
assert.deepEqual(of(log, 'state'), ['connecting', 'connected']);
const agentEvents = of(log, 'track').filter((t) => t.kind === 'agent');
assert.equal(agentEvents.length, 1, 'one agent track per call');
assert.equal(agentEvents[0].track, null, 'the SDK exposes no agent MediaStreamTrack');
assert.deepEqual(agentEvents[0].read(), bins, 'read() returns the SDK frequency bins');
assert.equal(agentEvents[0].read()[3], 4);

// ---------- transcripts and modes -------------------------------------------------
sessionArgs.onMessage({ role: 'user', message: 'hola' });
sessionArgs.onMessage({ role: 'user', message: '   ' });
sessionArgs.onMessage({ role: 'agent', message: 'Hola!' });
assert.deepEqual(of(log, 'transcript'), [{ who: 'you', text: 'hola' }, { who: 'agent', text: 'Hola!' }], 'empty message dropped');

// ---------- leaked thinking artifacts are stripped from agent text ------------------
assert.equal(cleanAgentText('y_thought Voy a buscar los estrenos de Netflix.'), 'Voy a buscar los estrenos de Netflix.');
assert.equal(cleanAgentText('<thought>internal</thought> Hola'), 'Hola');
assert.equal(cleanAgentText('<THINKING>ruido</THINKING> Quedan estrenos'), 'Quedan estrenos');
assert.equal(cleanAgentText('y_thought: pensando en voz alta'), 'pensando en voz alta');
assert.equal(cleanAgentText('thought: hola'), 'hola');
assert.equal(cleanAgentText('<thought>solo pensamiento</thought>'), '', 'nothing left after cleaning');
assert.equal(cleanAgentText('Esto es normal.'), 'Esto es normal.');
assert.equal(cleanAgentText(undefined), '');

const leaked = [];
const onTranscript = (e) => leaked.push(e.detail);
client.addEventListener('transcript', onTranscript);
sessionArgs.onMessage({ role: 'agent', message: 'y_thought Voy a buscar los estrenos de Netflix.' });
sessionArgs.onMessage({ role: 'agent', message: '<thought>internal</thought> Hola' });
sessionArgs.onMessage({ role: 'agent', message: 'Esto es normal.' });
sessionArgs.onMessage({ role: 'agent', message: '<thought>nada más</thought>' }); // empty after cleaning: no transcript
sessionArgs.onMessage({ role: 'user', message: 'y_thought Hola' }); // user text is untouched
client.removeEventListener('transcript', onTranscript);
assert.deepEqual(leaked, [
  { who: 'agent', text: 'Voy a buscar los estrenos de Netflix.' },
  { who: 'agent', text: 'Hola' },
  { who: 'agent', text: 'Esto es normal.' },
  { who: 'you', text: 'y_thought Hola' },
]);

sessionArgs.onModeChange({ mode: 'speaking' });
sessionArgs.onModeChange({ mode: 'listening' });
assert.deepEqual(of(log, 'agentState'), ['speaking', 'listening']);

// ---------- thinking synthesis ----------------------------------------------------
sessionArgs.onDebug({ type: 'agent_tool_request', tool_name: 'think_with_opencode', tool_call_id: 't1' });
sessionArgs.onDebug({ type: 'agent_tool_request', tool_name: 'think_with_opencode', tool_call_id: 't1' });
assert.deepEqual(of(log, 'agentState'), ['speaking', 'listening', 'thinking'], 'one thinking per turn');
assert.equal(of(log, 'event').length, 2, 'every raw debug event is forwarded');

// the next mode change clears it
sessionArgs.onModeChange({ mode: 'speaking' });
sessionArgs.onDebug({ type: 'agent_tool_response', tool_name: 'think_with_opencode' });
assert.deepEqual(of(log, 'agentState'), ['speaking', 'listening', 'thinking', 'speaking', 'thinking']);

// a tool request without a name still means thinking, an unrelated debug event does not
sessionArgs.onModeChange({ mode: 'listening' });
sessionArgs.onDebug({ type: 'agent_tool_request', event_id: 'e9' });
assert.equal(of(log, 'agentState').at(-1), 'thinking');
sessionArgs.onModeChange({ mode: 'listening' });
sessionArgs.onDebug({ type: 'user_transcript', message: 'hola' });
assert.equal(of(log, 'agentState').at(-1), 'listening');

// ---------- mute, text, decide -----------------------------------------------------
client.setMuted(true);
assert.deepEqual(conv.muted, [true], 'setMicMuted delegated to the SDK');
assert.equal(mics[0].enabled, false, 'own mic track muted too');
client.setMuted(false);
assert.deepEqual(conv.muted, [true, false]);
assert.equal(mics[0].enabled, true);

client.sendText('escribe esto');
assert.deepEqual(conv.sent, ['escribe esto'], 'sendUserMessage delegated to the SDK');

assert.equal(await client.decide('q1', 'once'), true);
assert.deepEqual(call('/api/approvals/conv_1/q1').body, { decision: 'once' });

// ---------- errors ------------------------------------------------------------------
sessionArgs.onError('boom');
assert.deepEqual(of(log, 'error'), ['boom']);

// ---------- stop: endSession, then /api/end, then idle -------------------------------
const beforeStop = ops.length;
await client.stop();
assert.equal(client.active, false);
assert.deepEqual(ops.slice(beforeStop), ['endSession', 'api-end'], 'billing ends first, then our tracking endpoint');
assert.equal(conv.ended, 1);
assert.equal(mics[0].stopped, true, 'own mic stopped');
assert.deepEqual(of(log, 'state'), ['connecting', 'connected', 'idle']);
assert.equal(of(log, 'ended').length, 0, 'stop() itself is not a hangup');
assert.equal(call('/api/end/conv_1').method, 'POST');

// ---------- onDisconnect reasons -----------------------------------------------------
const second = new ElevenLabsClient();
const log2 = watch(second);
const conv2 = makeConv();
nextConversation = conv2;
await second.start({ runeBotId: 'bot-2' });
sessionArgs.onConnect({});
assert.deepEqual(of(log2, 'state'), ['connecting', 'connected']);
sessionArgs.onDisconnect({ reason: 'user', closeCode: 1000 });
assert.deepEqual(of(log2, 'ended'), [{ reason: 'user_hangup' }]);
assert.equal(second.active, false);
assert.deepEqual(of(log2, 'state').at(-1), 'idle');
assert.equal(mics[1].stopped, true, 'mic stopped on disconnect');

const third = new ElevenLabsClient();
const log3 = watch(third);
nextConversation = makeConv();
await third.start({ runeBotId: 'bot-3' });
sessionArgs.onStatusChange({ status: 'connected' }); // connect can arrive through the status callback
assert.deepEqual(of(log3, 'state'), ['connecting', 'connected']);
sessionArgs.onDisconnect({ reason: 'error', closeCode: 1006 });
assert.deepEqual(of(log3, 'ended'), [{ reason: 'connection_lost' }]);
assert.equal(third.active, false);

const fourth = new ElevenLabsClient();
const log4 = watch(fourth);
nextConversation = makeConv();
await fourth.start({ runeBotId: 'bot-4' });
sessionArgs.onConnect({});
sessionArgs.onDisconnect({ reason: 'agent' });
assert.deepEqual(of(log4, 'ended'), [{ reason: 'agent_hangup' }]);
assert.deepEqual(of(log4, 'state').at(-1), 'idle');

// ---------- stop() still hits /api/end when endSession throws -------------------------
const fifth = new ElevenLabsClient();
const log5 = watch(fifth);
const conv5 = makeConv({ throwOnEnd: true });
nextConversation = conv5;
await fifth.start({ runeBotId: 'bot-5' });
const beforeFifth = ops.length;
await fifth.stop();
assert.deepEqual(ops.slice(beforeFifth), ['endSession', 'api-end'], 'endSession failure does not skip the tracking call');
assert.equal(fifth.active, false);
assert.equal(mics.at(-1).stopped, true);
assert.deepEqual(of(log5, 'state').at(-1), 'idle');
assert.equal(of(log5, 'error').length, 0, 'endSession errors are swallowed, not reported as call errors');

// ---------- failed session POST -------------------------------------------------------
sessionStatus = 500;
sessionReply = { error: 'nope' };
const sixth = new ElevenLabsClient();
const log6 = watch(sixth);
await sixth.start({ runeBotId: 'bot-6' });
assert.ok(of(log6, 'error')[0].startsWith('session 500'), `error carries the status: ${of(log6, 'error')[0]}`);
assert.equal(sixth.active, false);
assert.deepEqual(of(log6, 'state'), ['connecting', 'idle']);
sessionStatus = 200;
sessionReply = { session_id: 'conv_1', conversation_token: 'tok-1', overrides: {} };

// ---------- hung up while the session was still opening ---------------------------------
{
  const late = makeConv();
  let open;
  nextConversation = new Promise((resolve) => { open = () => resolve(late); });
  const client7 = new ElevenLabsClient();
  const log7 = watch(client7);
  const starting = client7.start({ runeBotId: 'bot-7' });
  while (ops.at(-1) !== 'startSession') await tick(1);
  await client7.stop();
  open();
  await starting;
  assert.equal(late.ended, 1, 'a session that opens after the hang-up is closed');
  sessionArgs.onConnect({});
  assert.deepEqual(of(log7, 'state'), ['connecting', 'idle'], 'it never shows as connected');
  assert.equal(client7.active, false);
}

// ---------- no key leakage -------------------------------------------------------------
const src = readFileSync(new URL('../public/elevenlabs-provider.mjs', import.meta.url), 'utf8');
assert.ok(/static loader\s*=/.test(src), 'the SDK is loaded through the swappable static loader');
assert.ok(/static loader = \(\) => import\('\.\/vendor\/elevenlabs-client\.mjs'\)/.test(src), 'the loader points at the vendored official SDK');
assert.ok(!/https?:\/\//.test(src), 'no remote script URL in the provider');
assert.ok(!/authorization/i.test(src), 'no auth header anywhere in the provider');
assert.ok(!/xi-api-key/i.test(src), 'no ElevenLabs key header in the browser provider');
assert.ok(!/API_KEY|apiKey\s*[:=]|sk-[A-Za-z0-9]{8}/i.test(src), 'no key material in the provider');
for (const c of calls) for (const k of Object.keys(c.headers)) assert.ok(!/auth/i.test(k), `no auth header on ${c.url}`);
assert.ok(!JSON.stringify(calls).match(/authorization|xi-api-key/i), 'no credentials in any request');

console.log('OK elevenlabs-provider: session POST, startSession args, mic/agent tracks, transcript/mode/thinking mapping, disconnect reasons, mute/text/decide, stop -> endSession + /api/end (also on throw), leaked-thinking cleanup, no key leakage');
