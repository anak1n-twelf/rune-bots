// node test/fish-realtime.test.mjs  (session builder, upstream opener, RFC6455 codec and loopback relay; no key, no network)
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { readFileSync } from 'node:fs';
import { buildFishRealtimeSession, fishRealtimeUrl, openFishRealtime, fishRealtimeVoices, FISH_REALTIME_MODEL, FISH_REALTIME_RATE } from '../lib/fish-realtime.mjs';
import { acceptKey, encodeFrame, createFrameParser, attachFishRealtimeRelay } from '../lib/fish-realtime-relay.mjs';
import { THINK_TOOL, END_TOOL } from '../lib/openai.mjs';

const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const VOICES = JSON.parse(readFileSync(new URL('../voices.json', import.meta.url), 'utf8'));
const VOICE = VOICES.find((v) => v.lang === 'es');

// ---------- session builder -----------------------------------------------------
assert.equal(FISH_REALTIME_MODEL, 'realtime-1-mini');
assert.equal(FISH_REALTIME_RATE, 24000);
const s = buildFishRealtimeSession({ persona: { system_prompt: 'Eres Nyx.' }, lang: 'es', voice: VOICE.id });
assert.equal(s.type, 'realtime');
assert.equal(s.instructions, 'Eres Nyx.');
assert.deepEqual(s.tools, [THINK_TOOL, END_TOOL]);
assert.equal(s.tool_choice, 'auto');
assert.deepEqual(s.output_modalities, ['audio']);
assert.deepEqual(s.audio.input.format, { type: 'audio/pcm', rate: 24000 });
assert.deepEqual(s.audio.output.format, { type: 'audio/pcm', rate: 24000 });
assert.equal(s.audio.output.voice, VOICE.id, 'Fish voices are library ids, not remapped');
assert.deepEqual(s.audio.input.turn_detection, { type: 'semantic_vad', eagerness: 'low', create_response: true, interrupt_response: true });
assert.deepEqual(s.audio.input.transcription, { language: 'es' });
assert.deepEqual(s.fish, { language: 'auto', thinking: true, include_reasoning: false, audio_lead_ms: 100, clock: 'wall' });
assert.equal(buildFishRealtimeSession({ persona: {}, lang: 'en', voice: VOICE.id }).audio.input.transcription.language, 'en');
assert.equal(buildFishRealtimeSession({ persona: {}, lang: 'fr', voice: VOICE.id }).audio.input.transcription.language, 'es', 'unknown lang falls back to es');
assert.equal(buildFishRealtimeSession({ persona: {}, voice: VOICE.id, rate: 48000 }).audio.input.format.rate, 48000);
assert.equal(buildFishRealtimeSession({ persona: {}, voice: VOICE.id, rate: 100 }).audio.input.format.rate, 24000, 'out-of-range rate falls back');
assert.throws(() => buildFishRealtimeSession({ persona: {}, voice: 'alloy' }), /Unknown voice id/);
assert.deepEqual(fishRealtimeVoices().map((v) => v.id), VOICES.map((v) => v.id), 'catalog passes through');

// ---------- upstream url / opener ------------------------------------------------
assert.equal(fishRealtimeUrl(), 'wss://api.fish.audio/v1/realtime?model=realtime-1-mini');
assert.equal(fishRealtimeUrl('https://api.fish.audio/'), 'wss://api.fish.audio/v1/realtime?model=realtime-1-mini');
assert.equal(fishRealtimeUrl('http://127.0.0.1:9999'), 'ws://127.0.0.1:9999/v1/realtime?model=realtime-1-mini');
let opened = null;
class FakeUpstream { constructor(url, opts) { opened = { url, opts, sent: [], closed: false }; } send(x) { opened.sent.push(x); } close(c) { opened.closed = c; } }
openFishRealtime({ key: 'sk-test', api: 'https://api.fish.audio', WebSocketImpl: FakeUpstream });
assert.equal(opened.url, 'wss://api.fish.audio/v1/realtime?model=realtime-1-mini');
assert.equal(opened.opts.headers.Authorization, 'Bearer sk-test', 'key travels in the upgrade headers, never the URL');
assert.throws(() => openFishRealtime({ key: 'k', WebSocketImpl: null }), /WebSocket is not available/);

// ---------- RFC 6455 codec --------------------------------------------------------
assert.equal(acceptKey('dGhlIHNhbXBsZSBub25jZQ=='), 's3pPLMBiTxaQ9kYGzzhZRbK+xOo=', 'RFC 6455 example');
for (const [label, text] of [['small', 'hola'], ['medium', 'x'.repeat(300)], ['large', JSON.stringify({ d: 'y'.repeat(70000) })]]) {
  for (const mask of [false, true]) {
    const seen = [];
    const push = createFrameParser({ onText: (t) => seen.push(t) });
    const frame = encodeFrame(text, 0x1, { mask });
    for (let i = 0; i < frame.length; i += 7) push(frame.subarray(i, i + 7)); // byte-dribbled: parser must reassemble
    assert.deepEqual(seen, [text], label + (mask ? ' masked' : ' plain'));
  }
}
// fragmented message + ping + unknown opcode + close
{
  const texts = [], pings = [], closes = [];
  const push = createFrameParser({ onText: (t) => texts.push(t), onPing: (p) => pings.push(p.toString()), onClose: (c) => closes.push(c) });
  const frag = (data, op, fin) => { const f = encodeFrame(data, op, { mask: true }); if (!fin) f[0] &= 0x7f; return f; };
  push(frag('Ho', 0x1, false)); push(frag('la', 0x0, true)); push(encodeFrame('hi', 0x9, { mask: true })); push(encodeFrame('x', 0x3, { mask: true })); push(encodeFrame(Buffer.from([0x03, 0xe8]), 0x8, { mask: true }));
  assert.deepEqual(texts, ['Hola']); assert.deepEqual(pings, ['hi']); assert.deepEqual(closes, [1000]);
}
// oversized frame is refused
{
  let err = null;
  const push = createFrameParser({ onText: () => {}, onError: (e) => { err = e; }, max: 10 });
  push(encodeFrame('x'.repeat(11), 0x1, { mask: true }));
  assert.match(String(err?.message), /too large/);
}

// ---------- relay over a real loopback HTTP server + raw TCP browser ---------------
const sessions = new Map();
const upstreams = [];
function makeUpstream() {
  const up = { sent: [], closedWith: null, send(x) { this.sent.push(x); }, close(c) { if (this.closedWith != null) return; this.closedWith = c; queueMicrotask(() => this.onclose?.({ code: c ?? 1000 })); } };
  upstreams.push(up);
  return up;
}
let connectCalls = 0;
const server = http.createServer((req, res) => { res.writeHead(404); res.end(); });
const detach = attachFishRealtimeRelay(server, {
  path: '/api/fish-realtime/ws',
  authorize: (sid, token) => {
    const s = sessions.get(sid);
    if (!s || s.used || token !== s.token) return null;
    s.used = true; return s;
  },
  connect: () => { connectCalls += 1; return makeUpstream(); },
  initial: (sess) => [JSON.stringify({ type: 'session.update', session: sess.session })],
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

// raw WebSocket client (writes masked frames like a browser, reads unmasked server frames)
function wsDial(path, { host = '127.0.0.1' } = {}) {
  return new Promise((resolve) => {
    const sock = net.connect(port, '127.0.0.1');
    let raw = Buffer.alloc(0), done = false, status = 0;
    const client = { status: 0, messages: [], pongs: [], closeCode: null, closed: false, socket: sock };
    const parser = createFrameParser({
      onText: (t) => client.messages.push(t),
      onPing: () => {},
      onClose: (c) => { client.closeCode = c; },
      onError: () => {},
    });
    // server -> client frames are unmasked; capture pong opcodes with a tiny tap parser is overkill: pongs are checked via onText absence
    sock.on('connect', () => sock.write(
      'GET ' + path + ' HTTP/1.1\r\n' +
      'Host: ' + host + ':' + port + '\r\n' +
      'Upgrade: websocket\r\nConnection: Upgrade\r\n' +
      'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n')); // gitleaks:allow (the sample nonce of RFC 6455)
    sock.on('data', (chunk) => {
      if (!done) {
        raw = Buffer.concat([raw, chunk]);
        const i = raw.indexOf('\r\n\r\n');
        if (i < 0) return;
        const head = raw.subarray(0, i).toString();
        status = Number((head.match(/^HTTP\/1\.1 (\d+)/) || [])[1] || 0);
        client.status = status; client.head = head; done = true;
        const rest = raw.subarray(i + 4);
        if (rest.length && status === 101) parser(rest);
        resolve(client);
        return;
      }
      parser(chunk);
    });
    sock.on('close', () => { client.closed = true; });
    sock.on('error', () => {});
    client.sendRaw = (text) => sock.write(encodeFrame(text, 0x1, { mask: true }));
    client.sendPing = (text) => sock.write(encodeFrame(text, 0x9, { mask: true }));
    client.sendClose = (code) => { const p = Buffer.alloc(2); p.writeUInt16BE(code, 0); sock.write(encodeFrame(p, 0x8, { mask: true })); };
    setTimeout(() => { if (!done) { client.status = status; resolve(client); } }, 1500);
  });
}

// no session / wrong token / foreign host -> refused before any upstream connect
sessions.set('fr_ok', { token: 'tok_ok', used: false, session: { type: 'realtime', instructions: 'Hola' } });
let c = await wsDial('/api/fish-realtime/ws?sid=fr_missing&t=x'); assert.equal(c.status, 403); c.socket.destroy();
c = await wsDial('/api/fish-realtime/ws?sid=fr_ok&t=wrong'); assert.equal(c.status, 403, 'bad token refused'); c.socket.destroy();
c = await wsDial('/api/fish-realtime/ws?sid=fr_ok&t=tok_ok', { host: 'evil.com' }); assert.equal(c.status, 403, 'DNS rebinding host refused'); c.socket.destroy();
c = await wsDial('/other?sid=fr_ok&t=tok_ok'); assert.equal(c.status, 0, 'unknown upgrade paths are dropped'); c.socket.destroy();
assert.equal(connectCalls, 0, 'refused handshakes never open the upstream socket');

// good handshake: 101 + RFC accept header, single use
c = await wsDial('/api/fish-realtime/ws?sid=fr_ok&t=tok_ok');
assert.equal(c.status, 101);
assert.ok(c.head.includes('Sec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK+xOo='), 'RFC 6455 accept header');
assert.equal(connectCalls, 1);
const up = upstreams[0];
// queued browser events wait for upstream open and follow the injected session.update
c.sendRaw(JSON.stringify({ type: 'response.create', response: { instructions: 'hi' } }));
await tick();
assert.deepEqual(up.sent, [], 'nothing sent upstream before it opens');
up.onopen();
assert.equal(up.sent.length, 2);
assert.deepEqual(JSON.parse(up.sent[0]), { type: 'session.update', session: { type: 'realtime', instructions: 'Hola' } });
assert.equal(up.sent[1], JSON.stringify({ type: 'response.create', response: { instructions: 'hi' } }));
// upstream -> browser
up.onmessage({ data: JSON.stringify({ type: 'session.updated', session: { type: 'realtime' } }) });
up.onmessage({ data: 'plain-string-frame' });
await tick();
assert.equal(c.messages.length, 2);
assert.equal(JSON.parse(c.messages[0]).type, 'session.updated');
assert.equal(c.messages[1], 'plain-string-frame', 'raw text is forwarded untouched');
// browser -> upstream after open, including a large frame and a ping -> pong (a pong is not delivered as text)
const big = JSON.stringify({ type: 'input_audio_buffer.append', audio: 'A'.repeat(70000) });
c.sendRaw(big);
c.sendPing('hello');
await tick();
assert.equal(up.sent[up.sent.length - 1], big, 'large masked frames survive the relay');
assert.equal(c.messages.length, 2, 'pong never leaks into text messages');
assert.equal(sessions.get('fr_ok').close != null, true, 'session got a close() hook for /api/end');
// token is single use
const again = await wsDial('/api/fish-realtime/ws?sid=fr_ok&t=tok_ok');
assert.equal(again.status, 403, 'relay token is single use'); again.socket.destroy();

// server-side hang-up (POST /api/end): closes upstream, tells the browser, stops billing
sessions.get('fr_ok').close();
await tick(60);
assert.equal(up.closedWith, 1000, 'upstream closed with 1000');
assert.equal(c.closed, true, 'browser socket closed too');

// browser hangs up: upstream socket is closed
sessions.set('fr_b', { token: 'tb', used: false, session: { type: 'realtime' } });
const cb = await wsDial('/api/fish-realtime/ws?sid=fr_b&t=tb'); assert.equal(cb.status, 101);
const upb = upstreams[upstreams.length - 1];
upb.onopen(); await tick(20);
cb.socket.destroy(); // abrupt close
for (let i = 0; i < 20 && upb.closedWith == null; i++) await tick(50);
assert.equal(upb.closedWith, 1000, 'browser closing the relay closes the upstream socket');

// browser close frames: a normal hang-up echoes 1000, an abnormal one surfaces as 1011 (never the reserved codes)
sessions.set('fr_e', { token: 'te', used: false, session: { type: 'realtime' } });
const ce = await wsDial('/api/fish-realtime/ws?sid=fr_e&t=te'); assert.equal(ce.status, 101);
upstreams[upstreams.length - 1].onopen(); await tick(20);
ce.sendClose(1008);
for (let i = 0; i < 20 && ce.closeCode == null; i++) await tick(50);
assert.equal(ce.closeCode, 1011, 'abnormal browser close is not reported as a clean hang-up');
sessions.set('fr_f', { token: 'tf', used: false, session: { type: 'realtime' } });
const cf = await wsDial('/api/fish-realtime/ws?sid=fr_f&t=tf'); assert.equal(cf.status, 101);
upstreams[upstreams.length - 1].onopen(); await tick(20);
cf.sendClose(1000);
for (let i = 0; i < 20 && cf.closeCode == null; i++) await tick(50);
assert.equal(cf.closeCode, 1000, 'clean browser close stays 1000');

// upstream failure: error event reaches the browser before the close
sessions.set('fr_c', { token: 'tc', used: false, session: { type: 'realtime' } });
const cc = await wsDial('/api/fish-realtime/ws?sid=fr_c&t=tc'); assert.equal(cc.status, 101);
const upc = upstreams[upstreams.length - 1];
upc.onerror(new Error('401'));
upc.onclose({ code: 1006 });
await tick(60);
assert.equal(JSON.parse(cc.messages[0]).type, 'error');
assert.match(JSON.parse(cc.messages[0]).error.message, /FISH_API_KEY/);
assert.equal(cc.closed, true);

// an upstream that fails to open at all still gets an error event + close to the browser
sessions.set('fr_d', { token: 'td', used: false, session: { type: 'realtime' } });
const upD = makeUpstream();
let calls = 0;
detach(); // swap handler for a throwing connect
appendThrowingRelay: {
  const srv2 = http.createServer((req, res) => { res.writeHead(404); res.end(); });
  attachFishRealtimeRelay(srv2, {
    path: '/api/fish-realtime/ws',
    authorize: (sid, token) => (sid === 'fr_d' && token === 'td' ? { session: {} } : null),
    connect: () => { throw new Error('boom'); },
  });
  await new Promise((r) => srv2.listen(0, '127.0.0.1', r));
  const p2 = srv2.address().port;
  const c2 = await new Promise((resolve) => {
    const sock = net.connect(p2, '127.0.0.1');
    let raw = Buffer.alloc(0), done = false;
    const cl = { status: 0, messages: [], socket: sock };
    const parser = createFrameParser({ onText: (t) => cl.messages.push(t) });
    sock.on('connect', () => sock.write('GET /api/fish-realtime/ws?sid=fr_d&t=td HTTP/1.1\r\nHost: 127.0.0.1:' + p2 + '\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n')); // gitleaks:allow (the sample nonce of RFC 6455)
    sock.on('data', (chunk) => {
      if (!done) { raw = Buffer.concat([raw, chunk]); const i = raw.indexOf('\r\n\r\n'); if (i < 0) return; done = true; cl.status = Number((raw.subarray(0, i).toString().match(/HTTP\/1\.1 (\d+)/) || [])[1] || 0); const rest = raw.subarray(i + 4); if (rest.length) parser(rest); resolve(cl); return; }
      parser(chunk);
    });
    sock.on('error', () => {});
    setTimeout(() => resolve(cl), 800);
  });
  assert.equal(c2.status, 101);
  await tick(60);
  assert.equal(JSON.parse(c2.messages[0]).type, 'error');
  assert.match(JSON.parse(c2.messages[0]).error.message, /could not be reached/);
  srv2.close();
}

server.close();
console.log('fish-realtime.test.mjs: all assertions passed');
process.exit(0);
