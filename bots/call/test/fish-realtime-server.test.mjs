// node test/fish-realtime-server.test.mjs — the real server against a fake Fish API (FISH_API_BASE).
// Own temp Rune database, .env and settings: never reads the real call/.env or Rune's data, no key needed.
import http from 'node:http';
import net from 'node:net';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { encodeFrame, createFrameParser } from '../lib/fish-realtime-relay.mjs';

const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const KEY = 'sk-fake-FISH-REALTIME-0123456789';
const seen = [];
const fake = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, body: Buffer.concat(chunks).toString('utf8') });
    res.setHeader('content-type', 'application/json');
    if (/^\/v1\/agent\/agents\/[^/]+\/config$/.test(req.url)) {
      return res.end(JSON.stringify({ mode: 'pipeline', prompt: { system_prompt: 'Eres Nyx, un asistente de voz personal.\n\n[[opencode-think]]\nUsa think_with_opencode para preguntas que requieran razonar.' } }));
    }
    res.end('{}');
  });
});
// WebSocket upgrades never reach the request handler: record the headers here and refuse the upgrade.
fake.on('upgrade', (req, socket) => {
  seen.push({ method: 'GET', url: req.url, auth: req.headers.authorization, upgrade: true });
  socket.write('HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
  socket.destroy();
});
await new Promise((r) => fake.listen(0, '127.0.0.1', r));

const tmp = mkdtempSync(path.join(tmpdir(), 'rune-call-frt-test-'));
const db = new DatabaseSync(path.join(tmp, 'opencode.sqlite'));
db.exec('CREATE TABLE state (name TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (name, key))');
db.prepare('INSERT INTO state (name, key, value) VALUES (?, ?, ?)').run('plugin.bots', 'bots', JSON.stringify({ 'bot-live': { id: 'bot-live', name: 'Lumi', model: 'opencode/x' } }));
db.close();
const envFile = path.join(tmp, '.env');
writeFileSync(envFile, '');
process.env.RUNE_OPENCODE_DIR = tmp;
process.env.RUNE_CALL_ENV_FILE = envFile;
process.env.RUNE_CALL_SETTINGS_FILE = path.join(tmp, 'callsettings.json');
for (const k of ['OPENAI_API_KEY', 'ELEVENLABS_API_KEY', 'ELEVENLABS_AGENT_ID', 'XAI_API_KEY', 'BRIDGE_TOOL_TOKEN']) delete process.env[k];
process.env.FISH_API_KEY = KEY; process.env.FISH_AGENT_ID = 'fa1'; process.env.FISH_API_BASE = 'http://127.0.0.1:' + fake.address().port;

const { server } = await import('../server.mjs');
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port, base = 'http://127.0.0.1:' + port;
const H = { 'x-rune-call': '1', 'content-type': 'application/json' };
const bodies = [];
const post = async (p, body) => { const r = await fetch(base + p, { method: 'POST', headers: H, body: JSON.stringify(body) }); const text = await r.text(); bodies.push(text); return { status: r.status, text, json: JSON.parse(text || '{}') }; };
const getJson = async (p) => { const r = await fetch(base + p); const text = await r.text(); bodies.push(text); return { status: r.status, json: JSON.parse(text || '{}') }; };
const ES = '692eb1e1023242219dc8caae8c56fb12';

// raw WebSocket dial (as a browser would)
function wsDial(wsPath, { host = '127.0.0.1' } = {}) {
  return new Promise((resolve) => {
    const sock = net.connect(port, '127.0.0.1');
    let raw = Buffer.alloc(0), done = false;
    const client = { status: 0, messages: [], socket: sock, closed: false };
    const parser = createFrameParser({ onText: (t) => client.messages.push(t), onClose: (c) => { client.closeCode = c; }, onError: () => {} });
    sock.on('connect', () => sock.write('GET ' + wsPath + ' HTTP/1.1\r\nHost: ' + host + ':' + port + '\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n')); // gitleaks:allow (the sample nonce of RFC 6455)
    sock.on('data', (chunk) => {
      if (!done) {
        raw = Buffer.concat([raw, chunk]);
        const i = raw.indexOf('\r\n\r\n'); if (i < 0) return;
        done = true;
        client.status = Number((raw.subarray(0, i).toString().match(/^HTTP\/1\.1 (\d+)/) || [])[1] || 0);
        const rest = raw.subarray(i + 4); if (rest.length && client.status === 101) parser(rest);
        resolve(client); return;
      }
      parser(chunk);
    });
    sock.on('close', () => { client.closed = true; });
    sock.on('error', () => {});
    setTimeout(() => resolve(client), 1500);
  });
}

// 1. Providers and settings catalog advertise Fish Realtime (same Fish key)
const prov = await getJson('/api/providers');
assert.equal(prov.json.fish, true); assert.equal(prov.json['fish-realtime'], true, 'available with the Fish key');
assert.equal(prov.json.think, false);
const settings = await getJson('/api/settings');
assert.equal(settings.json.catalog.providers['fish-realtime'], true);
assert.ok(settings.json.catalog.voices['fish-realtime'].some((v) => v.id === ES), 'same Fish voices');
assert.deepEqual(settings.json.catalog.voiceModels['fish-realtime'], ['realtime-1-mini']);
const voices = await getJson('/api/voices?provider=fish-realtime');
assert.ok(voices.json.some((v) => v.id === ES));
// per-bot settings accept the new provider id
const saved = await post('/api/settings', { bots: { 'bot-live': { provider: 'fish-realtime', voiceId: ES } } });
assert.equal(saved.status, 200);
assert.equal(saved.json.bots['bot-live'].provider, 'fish-realtime');
assert.equal(saved.json.bots['bot-live'].lang, 'es', 'voice decides the language');

// 2. Session mint: validation and response shape
assert.equal((await fetch(base + '/api/fish-realtime/session', { method: 'POST', body: '{}' })).status, 403, 'needs the x-rune-call header');
assert.equal((await post('/api/fish-realtime/session', { runeBotId: 'nope', voiceId: ES })).status, 400, 'unknown rune bot');
const minted = await post('/api/fish-realtime/session', { runeBotId: 'bot-live', model: 'opencode/x', voiceId: ES, instructions: 'Sé breve.' });
assert.equal(minted.status, 200, minted.text);
const sid = minted.json.session_id;
assert.match(sid, /^fr_[0-9a-f]{16}$/);
assert.equal(minted.json.model, 'realtime-1-mini');
assert.equal(minted.json.first_message, '¡Hola! Soy Lumi. ¿En qué te puedo ayudar?');
assert.equal(minted.json.input_rate, 24000); assert.equal(minted.json.output_rate, 24000);
const wsUrl = new URL(minted.json.ws_url, 'http://x');
assert.equal(wsUrl.pathname, '/api/fish-realtime/ws');
assert.equal(wsUrl.searchParams.get('sid'), sid);
assert.match(wsUrl.searchParams.get('t'), /^[0-9a-f]{48}$/);
assert.ok(!minted.text.includes(KEY), 'key never in the response');
assert.ok(!minted.text.includes('system_prompt'), 'the persona prompt stays on the server');
// the persona pulled the shared Fish agent prompt (with the think-tool rule) for this bot
let promptCall = null;
for (let i = 0; i < 20 && !promptCall; i++) { promptCall = seen.find((s) => s.url === '/v1/agent/agents/fa1/config'); if (!promptCall) await tick(25); }
assert.ok(promptCall, 'agent config fetched for the shared prompt');
assert.equal(promptCall.auth, 'Bearer ' + KEY);
// live session: answers/approvals endpoints work for the call id
assert.deepEqual((await getJson('/api/answers/' + sid)).json, []);
const think = await post('/api/fish-realtime/think/' + sid, { question: 'hola', context: '' });
assert.equal(think.status, 503, 'no bridge in this imported server: the tool answers with a speakable failure');
assert.equal(think.json.status, 'failed');
assert.match(think.json.summary, /thinking bridge is not running/i);

// 3. Relay handshake: bad token refused, good token accepted once (upstream points at the fake HTTP API, so it fails
//    cleanly and the browser gets an error event before the socket closes)
let c = await wsDial(wsUrl.pathname + '?sid=' + sid + '&t=' + '0'.repeat(48));
assert.equal(c.status, 403, 'wrong token refused'); c.socket.destroy();
c = await wsDial(wsUrl.pathname + '?sid=' + sid + '&t=' + encodeURIComponent(wsUrl.searchParams.get('t')), { host: 'evil.com' });
assert.equal(c.status, 403, 'foreign Host refused'); c.socket.destroy();
c = await wsDial(wsUrl.pathname + '?sid=' + sid + '&t=' + wsUrl.searchParams.get('t'));
assert.equal(c.status, 101, 'good handshake');
// upstream is opened through Node's WebSocket with headers (the fake API refused the upgrade with 401)
for (let i = 0; i < 60 && !c.messages.length; i++) await tick(50);
const upUrl = seen.find((s) => s.url.startsWith('/v1/realtime'));
assert.ok(upUrl, 'upstream upgrade request reached the Fish API');
assert.equal(upUrl.url, '/v1/realtime?model=realtime-1-mini', 'model in the query, as the docs require');
assert.equal(upUrl.auth, 'Bearer ' + KEY, 'key sent in the Authorization upgrade header, never the URL');
assert.ok(c.messages.length >= 1, 'browser told about the failure');
const firstErr = JSON.parse(c.messages[0]);
assert.equal(firstErr.type, 'error');
assert.match(firstErr.error.message, /FISH_API_KEY/);
c.socket.destroy();
// token is single use
const again = await wsDial(wsUrl.pathname + '?sid=' + sid + '&t=' + wsUrl.searchParams.get('t'));
assert.equal(again.status, 403, 'relay token is single use'); again.socket.destroy();

// 4. Hanging up: /api/end closes our Fish Realtime session without calling the Voice Agents session endpoint
const before = seen.length;
const ended = await post('/api/end/' + sid, {});
assert.equal(ended.status, 200); assert.equal(ended.json.status, 200);
await tick(50);
assert.ok(!seen.slice(before).some((s) => s.url.includes('/v1/agent/sessions')), 'no Fish agent session end for a realtime id');
assert.equal((await getJson('/api/health')).json.ends, 1, 'hang-up counted for the plugin tab logic');
assert.equal((await fetch(base + '/api/answers/' + sid)).status, 200, 'ended session chat remains readable for a while');
assert.equal((await post('/api/fish-realtime/think/' + sid, { question: 'x' })).status, 404, 'ended session is no longer live');

// 5. A minted token that is never used is cleaned up by /api/end too
const m2 = await post('/api/fish-realtime/session', { runeBotId: 'bot-live', voiceId: ES });
assert.equal(m2.status, 200);
const u2 = new URL(m2.json.ws_url, 'http://x');
assert.equal((await post('/api/end/' + m2.json.session_id, {})).status, 200);
const c2 = await wsDial(u2.pathname + u2.search);
assert.equal(c2.status, 403, 'ended before connecting: relay token dead'); c2.socket.destroy();

// 6. Without a Fish key the provider is off and the session route answers 503
assert.equal((await post('/api/keys', { FISH_API_KEY: '' })).status, 200);
const off = await getJson('/api/providers');
assert.equal(off.json['fish-realtime'], false); assert.equal(off.json.fish, false);
const denied = await post('/api/fish-realtime/session', { runeBotId: 'bot-live', voiceId: ES });
assert.equal(denied.status, 503);

for (const b of bodies) assert.ok(!b.includes(KEY), 'no answer ever carries the Fish key');
server.close(); fake.close();
try { rmSync(tmp, { recursive: true, force: true }); } catch {}
console.log('fish-realtime-server.test.mjs: all assertions passed');
process.exit(0);
