// node test/fish-realtime-provider.test.mjs  (fake browser: WebSocket, WebAudio, fetch; no network, no server)
import assert from 'node:assert/strict';

const tick = (ms = 25) => new Promise((r) => setTimeout(r, ms));
const b64 = (bytes) => Buffer.from(bytes).toString('base64');
const pcm = (samples) => { const b = Buffer.alloc(samples.length * 2); samples.forEach((v, i) => b.writeInt16LE(v, i * 2)); return b.toString('base64'); };

// ---------- fake browser -------------------------------------------------------
const gum = [];
const micTrack = { kind: 'audio', enabled: true, stop() { this.stopped = true; } };
const micStream = { getAudioTracks: () => [micTrack], getTracks: () => [micTrack] };
const agentTrack = { kind: 'audio', fakeAgent: true };
class FakeNode { constructor() { this.out = []; } connect(n) { this.out.push(n); return n; } disconnect() {} }
class FakeGain extends FakeNode { constructor() { super(); this.gain = { value: 1 }; } }
class FakeProc extends FakeNode { constructor() { super(); this.onaudioprocess = null; } }
class FakeBuffer { constructor(ch, len, rate) { this.duration = len / rate; this.len = len; this.data = new Float32Array(len); } getChannelData() { return this.data; } }
class FakeSource extends FakeNode {
  constructor() { super(); this.startedAt = null; this.stopped = false; this.onended = null; }
  start(at) { this.startedAt = at; }
  stop() { this.stopped = true; }
}
class FakeAC {
  static last = null;
  constructor(opts = {}) {
    this.sampleRate = opts.sampleRate || 48000; this.state = 'running'; this.currentTime = 0;
    this.destination = new FakeNode(); this.closed = false; this.proc = null; this.sources = []; this.gains = []; this.tap = null;
    FakeAC.last = this;
  }
  resume() { return Promise.resolve(); }
  close() { this.closed = true; }
  createGain() { const g = new FakeGain(); this.gains.push(g); return g; }
  createMediaStreamDestination() { this.tap = { stream: { getAudioTracks: () => [agentTrack] } }; return this.tap; }
  createMediaStreamSource(stream) { this.mediaSource = { stream, connect() {}, disconnect() {} }; return this.mediaSource; }
  createScriptProcessor() { this.proc = new FakeProc(); return this.proc; }
  createBuffer(ch, len, rate) { return new FakeBuffer(ch, len, rate); }
  createBufferSource() { const s = new FakeSource(); this.sources.push(s); return s; }
}
class FakeWS {
  static OPEN = 1; static CONNECTING = 0; static CLOSED = 3; static last = null;
  constructor(url) { this.url = url; this.readyState = 0; this.sent = []; this.closed = false; FakeWS.last = this; }
  open() { this.readyState = 1; this.onopen?.(); }
  send(raw) { this.sent.push(JSON.parse(raw)); }
  close() { this.readyState = 3; this.closed = true; }
  deliver(ev) { this.onmessage?.({ data: JSON.stringify(ev) }); }
  fail() { this.onerror?.(new Error('x')); }
  drop(code = 1006) { this.readyState = 3; this.onclose?.({ code }); }
}
const define = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
define('CustomEvent', class CustomEvent extends Event { constructor(type, init = {}) { super(type); this.detail = init.detail; } });
define('WebSocket', FakeWS);
define('location', { protocol: 'http:', host: '127.0.0.1:8787' });
define('window', { AudioContext: FakeAC });
define('navigator', { mediaDevices: { getUserMedia: async (c) => { gum.push(c); return micStream; } } });
define('document', { getElementById: (id) => (id === 'speaker' ? { getAttribute: () => 'false' } : null) });

const calls = [];
let thinkBody = { status: 'done', summary: 'S1', note: 'N1' };
let thinkStatus = 200;
let sessionStatus = 200;
define('fetch', async (url, init = {}) => {
  calls.push({ url, method: init.method || 'GET', headers: init.headers || {}, body: init.body ? JSON.parse(init.body) : undefined });
  const reply = (o, status = 200) => ({ ok: status < 400, status, json: async () => o });
  if (url === '/api/fish-realtime/session') {
    if (sessionStatus !== 200) return reply({ error: 'no key' }, sessionStatus);
    return reply({ session_id: 'fr_test', model: 'realtime-1-mini', ws_url: '/api/fish-realtime/ws?sid=fr_test&t=tok', first_message: "Hi! I'm Nyx. How can I help you today?", input_rate: 24000, output_rate: 24000 });
  }
  if (url === '/api/fish-realtime/think/fr_test') return reply(thinkStatus === 200 ? thinkBody : { error: 'boom' }, thinkStatus);
  if (url.startsWith('/api/end/')) return reply({ status: 200 });
  if (url.startsWith('/api/answers/')) return reply([]);
  if (url.startsWith('/api/approvals/')) return reply([]);
  return reply({});
});

const { FishRealtimeClient } = await import('../public/fish-realtime-provider.mjs');
const EVENTS = ['state', 'agentState', 'transcript', 'track', 'event', 'answer', 'approval', 'approvals', 'ended', 'error'];
const watch = (client) => { const log = []; for (const t of EVENTS) client.addEventListener(t, (e) => log.push({ type: t, detail: e.detail })); return log; };
const of = (log, type) => log.filter((e) => e.type === type).map((e) => e.detail);
const call = (url) => calls.find((c) => c.url === url);

// ---------- start: session POST + relay socket -----------------------------------
const client = new FishRealtimeClient();
const log = watch(client);
assert.equal(client.active, false);
await client.start({ runeBotId: 'bot-fuzzy-nyx', model: 'model-x', voiceId: '692eb1e1023242219dc8caae8c56fb12', instructions: 'be nice' });
assert.equal(client.active, true, 'active while connecting');
const post = call('/api/fish-realtime/session');
assert.equal(post.method, 'POST');
assert.deepEqual(post.body, { runeBotId: 'bot-fuzzy-nyx', model: 'model-x', voiceId: '692eb1e1023242219dc8caae8c56fb12', instructions: 'be nice' });
assert.equal(post.headers['x-rune-call'], '1');
const ws = FakeWS.last;
assert.equal(ws.url, 'ws://127.0.0.1:8787/api/fish-realtime/ws?sid=fr_test&t=tok', 'relative ws_url becomes an absolute URL on our server');
assert.deepEqual(of(log, 'state'), ['connecting'], 'not connected until the upstream session is up');

// ---------- socket open: mic capture, 24 kHz audio path, greeting ----------------
ws.open();
await tick(40);
assert.deepEqual(gum[0], { audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
const tracks = of(log, 'track');
assert.equal(tracks.find((t) => t.kind === 'mic').track, micTrack, 'mic track emitted for the spectrum');
assert.equal(tracks.find((t) => t.kind === 'agent').track, agentTrack, 'agent audio tap emitted for the spectrum');
const ac = FakeAC.last;
assert.equal(ac.sampleRate, 24000);
assert.ok(ac.proc && typeof ac.proc.onaudioprocess === 'function', 'mic processor running');
assert.deepEqual(ws.sent[0], {
  type: 'response.create',
  response: { instructions: 'Say exactly this sentence and nothing else: "Hi! I\'m Nyx. How can I help you today?"', tools: [], tool_choice: 'none' },
}, 'greeting uses response.create with no tools');
assert.deepEqual(of(log, 'state'), ['connecting'], 'still connecting until Fish confirms the session');

// Fish echoes the updated session: now the call is connected
ws.deliver({ type: 'session.created', session: { type: 'realtime' } });
ws.deliver({ type: 'session.updated', session: { type: 'realtime', fish: { thinking: true } } });
await tick();
assert.deepEqual(of(log, 'state'), ['connecting', 'connected']);
assert.deepEqual(of(log, 'agentState'), ['listening']);
assert.ok(calls.some((c) => c.url === '/api/answers/fr_test?after=0'), 'answers poller started');

// ---------- microphone -> input_audio_buffer.append (PCM16 mono 24 kHz base64) ----
ac.proc.onaudioprocess({ inputBuffer: { getChannelData: () => new Float32Array([0, 0.5, -0.5, 1]) } });
const append = ws.sent.find((m) => m.type === 'input_audio_buffer.append');
assert.ok(append, 'mic chunk sent');
const bytes = Buffer.from(append.audio, 'base64');
assert.equal(bytes.length, 8);
assert.deepEqual([0, 1, 2, 3].map((i) => bytes.readInt16LE(i * 2)), [0, 16383, -16384, 32767]);

// ---------- agent audio deltas -> scheduled PCM16 playback ------------------------
ws.deliver({ type: 'response.created', response: { id: 'r1' } });
ws.deliver({ type: 'response.output_audio.delta', delta: pcm([1000, -1000, 2000, -2000]) });
assert.equal(ac.sources.length, 1, 'one buffer scheduled');
const first = ac.sources[0];
assert.equal(first.buffer.len, 4);
assert.ok(first.startedAt >= 0.02, 'scheduled slightly in the future');
assert.equal(first.buffer.data[0], 1000 / 32768);
assert.equal(first.buffer.data[1], -1000 / 32768);
assert.equal(of(log, 'agentState').at(-1), 'speaking');
first.onended?.();
assert.equal(of(log, 'agentState').at(-1), 'listening', 'listening again once playback drains');

// ---------- transcripts -----------------------------------------------------------
ws.deliver({ type: 'conversation.item.input_audio_transcription.completed', transcript: 'Hola, ¿qué tal?' });
ws.deliver({ type: 'response.output_audio_transcript.delta', delta: 'Estoy ' });
ws.deliver({ type: 'response.output_audio_transcript.delta', delta: 'muy bien.' });
ws.deliver({ type: 'response.output_audio_transcript.done', transcript: 'Estoy muy bien.' });
ws.deliver({ type: 'response.done', response: { status: 'completed', output: [] } });
const transcripts = of(log, 'transcript');
assert.deepEqual(transcripts.find((t) => t.who === 'you'), { who: 'you', text: 'Hola, ¿qué tal?' });
assert.deepEqual(transcripts.filter((t) => t.who === 'agent' && t.interim === true).map((t) => t.text), ['Estoy ', 'Estoy muy bien.']);
assert.deepEqual(transcripts.filter((t) => t.who === 'agent' && t.interim !== true), [{ who: 'agent', text: 'Estoy muy bien.' }]);

// a cancelled response's scheduled transcript is not logged as if the caller heard it
ws.deliver({ type: 'response.created', response: { id: 'r2' } });
ws.deliver({ type: 'response.output_audio_transcript.delta', delta: 'Esto nunca se dijo' });
ws.deliver({ type: 'response.output_audio_transcript.done', transcript: 'Esto nunca se dijo' });
ws.deliver({ type: 'response.done', response: { status: 'cancelled', status_details: { reason: 'turn_detected' } } });
assert.deepEqual(of(log, 'transcript').filter((t) => t.who === 'agent' && t.interim !== true).map((t) => t.text), ['Estoy muy bien.'], 'cancelled text is not logged');

// ---------- barge-in stops buffered playback --------------------------------------
ws.deliver({ type: 'response.output_audio.delta', delta: pcm([3000, 3000, 3000, 3000]) });
const second = ac.sources.at(-1);
assert.equal(second.stopped, false);
ws.deliver({ type: 'input_audio_buffer.speech_started' });
assert.equal(second.stopped, true, 'buffered audio dropped on speech_started');
assert.equal(of(log, 'agentState').at(-1), 'listening');
ws.deliver({ type: 'input_audio_buffer.speech_stopped' });
assert.equal(of(log, 'agentState').at(-1), 'thinking');

// ---------- think_with_opencode -> our server, then function_call_output ----------
const before = ws.sent.length;
ws.deliver({ type: 'response.function_call_arguments.done', call_id: 'call_1', name: 'think_with_opencode', arguments: JSON.stringify({ question: '¿Cuánto es 2+2?', context: 'cálculo' }) });
await tick(40);
const thinkCall = calls.find((c) => c.url === '/api/fish-realtime/think/fr_test');
assert.ok(thinkCall, 'think request went to our server');
assert.deepEqual(thinkCall.body, { question: '¿Cuánto es 2+2?', context: 'cálculo', call_id: 'call_1' });
const toolOut = ws.sent.slice(before).find((m) => m.type === 'conversation.item.create' && m.item?.type === 'function_call_output');
assert.ok(toolOut, 'tool output sent back');
assert.equal(toolOut.item.call_id, 'call_1');
assert.deepEqual(JSON.parse(toolOut.item.output), { status: 'done', summary: 'S1', note: 'N1' });
assert.ok(!ws.sent.slice(before).some((m) => m.type === 'response.create'), 'Fish continues by itself: no response.create after tool output');
// a redelivered call id is answered once
const count = ws.sent.length;
ws.deliver({ type: 'response.function_call_arguments.done', call_id: 'call_1', name: 'think_with_opencode', arguments: '{}' });
await tick(20);
assert.equal(ws.sent.length, count, 'duplicate call id ignored');

// error-shaped think answer -> plain failure summary the model can say out loud (never raw JSON)
thinkStatus = 503;
ws.deliver({ type: 'response.function_call_arguments.done', call_id: 'call_1b', name: 'think_with_opencode', arguments: JSON.stringify({ question: 'x' }) });
await tick(40);
thinkStatus = 200;
const failedOut = ws.sent.filter((m) => m.item?.call_id === 'call_1b')[0];
assert.deepEqual(JSON.parse(failedOut.item.output), { status: 'failed', summary: 'I could not do that right now.' });

// ---------- typed message ---------------------------------------------------------
client.sendText('Una pregunta escrita');
const msg = ws.sent.find((m) => m.type === 'conversation.item.create' && m.item?.type === 'message');
assert.deepEqual(msg.item, { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Una pregunta escrita' }] });
assert.equal(ws.sent.at(-1).type, 'response.create', 'text turn asks for a response');

// ---------- mute toggles the mic track --------------------------------------------
client.setMuted(true);
assert.equal(micTrack.enabled, false);
client.setMuted(false);
assert.equal(micTrack.enabled, true);

// ---------- end_call: say goodbye, then hang up -----------------------------------
const endedP = [];
client.addEventListener('ended', (e) => endedP.push(e.detail));
ws.deliver({ type: 'response.function_call_arguments.done', call_id: 'call_end', name: 'end_call', arguments: '{}' });
await tick(80);
assert.ok(ws.sent.some((m) => m.item?.call_id === 'call_end' && m.item?.type === 'function_call_output'));
assert.deepEqual(endedP, [{ reason: 'agent_hangup' }]);
assert.equal(client.active, false);
assert.equal(ws.closed, true, 'socket closed');
assert.equal(micTrack.stopped, true, 'mic released');
assert.equal(ac.closed, true, 'audio context closed');
assert.ok(calls.some((c) => c.url === '/api/end/fr_test' && c.method === 'POST'), 'server told to end the session (billing stops)');
assert.deepEqual(of(log, 'state').at(-1), 'idle');

// ---------- connection lost mid-call ----------------------------------------------
{
  const c2 = new FishRealtimeClient();
  const log2 = watch(c2);
  await c2.start({ runeBotId: 'bot-1', voiceId: 'v', instructions: '' });
  const ws2 = FakeWS.last;
  ws2.open(); await tick(30);
  ws2.deliver({ type: 'session.updated', session: {} }); await tick();
  assert.equal(c2.active, true);
  ws2.drop(1006);
  await tick(30);
  assert.ok(of(log2, 'error').some((e) => /lost/.test(e)), 'connection loss reported');
  assert.equal(c2.active, false);
  assert.equal(of(log2, 'state').at(-1), 'idle');
  assert.ok(calls.filter((c) => c.url === '/api/end/fr_test').length >= 2, 'server cleanup requested after a drop');
}

// ---------- error events and failed session POST ----------------------------------
{
  const c3 = new FishRealtimeClient();
  const log3 = watch(c3);
  await c3.start({ runeBotId: 'bot-1', voiceId: 'v', instructions: '' });
  const ws3 = FakeWS.last;
  ws3.open(); await tick(30);
  ws3.deliver({ type: 'error', error: { code: 'engine_failed', message: 'turn detector failed' } });
  assert.ok(of(log3, 'error').includes('turn detector failed'));
  await c3.stop();
  assert.equal(c3.active, false);

  sessionStatus = 503;
  const c4 = new FishRealtimeClient();
  const log4 = watch(c4);
  await c4.start({ runeBotId: 'bot-1', voiceId: 'v', instructions: '' });
  assert.ok(of(log4, 'error').some((e) => /^session 503/.test(e)), 'session failure surfaces');
  assert.equal(c4.active, false);
  assert.deepEqual(of(log4, 'state'), ['connecting', 'idle']);
  sessionStatus = 200;
}

console.log('fish-realtime-provider.test.mjs: all assertions passed');
process.exit(0);
