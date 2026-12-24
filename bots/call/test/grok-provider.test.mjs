// node test/grok-provider.test.mjs  (fake WebSocket + WebAudio, no browser or network)
import assert from 'node:assert/strict';

const micTrack = { kind: 'audio', enabled: true, stop() { this.stopped = true; } };
const micStream = { getAudioTracks: () => [micTrack], getTracks: () => [micTrack] };
class FakeWS {
  static OPEN = 1;
  static last = null;
  constructor(url, protocols) {
    this.url = url; this.protocols = protocols; this.readyState = 0; this.sent = []; this.closed = false;
    FakeWS.last = this;
  }
  send(raw) { this.sent.push(JSON.parse(raw)); }
  close() { this.closed = true; this.readyState = 3; }
}
class FakeContext {
  constructor() { this.state = 'running'; this.destination = {}; this.currentTime = 0; this.closed = false; }
  createGain() { return { gain: { value: 1 }, connect() {}, disconnect() {} }; }
  createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
  createScriptProcessor() { return { connect() {}, disconnect() {}, onaudioprocess: null }; }
  close() { this.closed = true; }
}
const define = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
define('CustomEvent', class CustomEvent extends Event { constructor(type, init = {}) { super(type); this.detail = init.detail; } });
define('window', { AudioContext: FakeContext });
define('document', { getElementById: () => null });
define('navigator', { mediaDevices: { getUserMedia: async () => micStream } });
define('WebSocket', FakeWS);
const calls = [];
define('fetch', async (url, init = {}) => {
  calls.push({ url, method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : undefined });
  const reply = (o, status = 200) => ({ ok: status < 400, status, json: async () => o });
  if (url === '/api/grok/session') return reply({ session_id: 'gk_1', client_secret: 'secret-1', session: { voice: 'ara' } });
  if (url.startsWith('/api/answers/')) return reply([]);
  if (url.startsWith('/api/approvals/')) return reply([]);
  if (url.startsWith('/api/end/')) return reply({ ok: true });
  return reply({});
});

const { GrokClient } = await import('../public/grok-provider.mjs');
const client = new GrokClient();
const log = [];
for (const type of ['state', 'agentState', 'track', 'error']) client.addEventListener(type, (e) => log.push({ type, detail: e.detail }));
await client.start({ runeBotId: 'bot-1' });
const session = calls.find((c) => c.url === '/api/grok/session');
assert.deepEqual(session.body, { runeBotId: 'bot-1' });
const ws = FakeWS.last;
assert.ok(ws && ws.protocols[0] === 'xai-client-secret.secret-1', 'the client secret rides the WebSocket subprotocol');
ws.readyState = FakeWS.OPEN;
ws.onopen();
await new Promise((r) => setTimeout(r, 30));
const tracks = log.filter((e) => e.type === 'track').map((e) => e.detail);
assert.equal(tracks.length, 1);
assert.equal(tracks[0].kind, 'mic', 'the microphone reaches the spectrum as mic, the only kind it draws');
assert.equal(tracks[0].track, micTrack);
assert.deepEqual(log.filter((e) => e.type === 'state').map((e) => e.detail), ['connecting', 'connected']);
assert.deepEqual(log.filter((e) => e.type === 'agentState').map((e) => e.detail), ['listening']);
assert.equal(log.filter((e) => e.type === 'error').length, 0);
assert.ok(ws.sent.some((m) => m.type === 'session.update' && m.session.voice === 'ara'));
await client.stop();
assert.equal(client.active, false);
assert.ok(ws.closed && micTrack.stopped, 'stop closes the socket and releases the microphone');
console.log('OK grok-provider: session + secret subprotocol, microphone track emitted as mic, stop tears down');
