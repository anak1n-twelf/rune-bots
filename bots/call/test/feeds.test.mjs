// node test/feeds.test.mjs  (cursors that survive trimming, multi-part call logs, request bodies as bytes, child env)
import assert from 'node:assert/strict';
import http from 'node:http';
import { createFeed, eventLine, botsFromLine, createParts, EVENT_PREFIX, BOTS_PREFIX } from '../lib/feeds.mjs';
import { createAnswers } from '../lib/think.mjs';
import { readBody, BodyTooLarge } from '../lib/body.mjs';
import { childEnv, SECRET_NAMES } from '../lib/childenv.mjs';
import { callLogParts, sendCallLog } from '../public/calllog.mjs';

// ---------- feeds: ids keep growing after old items are dropped (H2) ------------------------------
const feed = createFeed(3);
for (let i = 1; i <= 5; i++) feed.push({ n: i });
assert.equal(feed.last, 5);
assert.equal(feed.size, 3);
assert.deepEqual(feed.since(0), { items: [{ id: 3, n: 3 }, { id: 4, n: 4 }, { id: 5, n: 5 }], next: 5 });
assert.deepEqual(feed.since(4), { items: [{ id: 5, n: 5 }], next: 5 }, 'a cursor older than the window still reads what is left');
assert.deepEqual(feed.since(5), { items: [], next: 5 });
assert.ok(eventLine({ ends: 1 }).startsWith(EVENT_PREFIX) && eventLine({ ends: 1 }).endsWith('\n'));
assert.ok(botsFromLine(BOTS_PREFIX + '{"b1":{"id":"b1"}}').b1.id === 'b1');
assert.equal(botsFromLine(BOTS_PREFIX + '[]'), null, 'an array is not a bots map');
assert.equal(botsFromLine(BOTS_PREFIX + '{bad'), null);
assert.equal(botsFromLine('other line'), null);

// think answers: ids never repeat once the per-call cap drops old ones
{
  const answers = createAnswers({ maxSessions: 2, maxPerSession: 3 });
  for (let i = 1; i <= 6; i++) answers.add('s', { question: 'q' + i, text: 't' + i });
  const items = answers.list('s');
  assert.deepEqual(items.map((i) => i.id), [4, 5, 6], 'monotonic ids after trimming');
  assert.deepEqual(answers.list('s', 4).map((i) => i.id), [5, 6], 'since=4 is not empty after a wrap');
  assert.equal(answers.list('s', 6).length, 0);
}

// ---------- multi-part call transcripts (H7) ------------------------------------------------------
{
  const ready = [];
  const parts = createParts({ onReady: (entry) => (ready.push(entry), entry), waitMs: 40 });
  assert.equal(parts.add({ callId: 'c1', part: 1, parts: 2, botId: 'b1', transcript: [{ who: 'agent', text: 'second' }] }), null);
  assert.equal(parts.waiting, 1);
  const done = parts.add({ callId: 'c1', part: 0, parts: 2, botId: 'b1', transcript: [{ who: 'you', text: 'first' }] });
  assert.deepEqual(done.transcript, [{ who: 'you', text: 'first' }, { who: 'agent', text: 'second' }], 'parts merged in order');
  assert.equal(done.botId, 'b1');
  assert.equal(parts.waiting, 0);
  const single = parts.add({ botId: 'b2', transcript: [] });
  assert.equal(single.botId, 'b2', 'a single part is ready at once');
  parts.add({ callId: 'lost', part: 0, parts: 2, botId: 'b3', transcript: [{ who: 'you', text: 'only half' }] });
  assert.equal(parts.waiting, 1);
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(parts.waiting, 0, 'a part that never comes does not keep the call open forever');
  assert.equal(ready.at(-1).transcript.length, 1);
}

// ---------- call log client: long calls go in small keepalive parts ------------------------------
{
  const transcript = [];
  for (let i = 0; i < 80; i++) transcript.push({ who: i % 2 ? 'agent' : 'you', text: ('línea ' + i + ' ñ🐈 ').repeat(240) });
  const bodies = callLogParts({ botId: 'b1', botName: 'Nyx', provider: 'fish', durationSec: 300, transcript }, 'call-1');
  assert.ok(bodies.length > 1, 'long transcripts are split: ' + bodies.length);
  assert.ok(bodies.every((b) => b.callId === 'call-1' && b.parts === bodies.length), 'every part carries the call id and count');
  const bytes = bodies.map((b) => new TextEncoder().encode(JSON.stringify(b)).length);
  assert.ok(bytes.every((n) => n <= 40 * 1024), 'each part fits the keepalive budget: ' + bytes.join(','));
  const lines = bodies.flatMap((b) => b.transcript);
  assert.equal(lines.length, transcript.length);
  assert.ok(lines.every((l) => l.text.length <= 2000), 'one line is capped at 2000 characters');
  assert.equal(bodies[0].transcript[0].text.slice(0, 8), 'línea 0 ', 'UTF-8 survives the split');
  assert.equal(bodies.flatMap((b) => b.part).join(','), bodies.map((_, i) => i).join(','));
  // sendCallLog: one POST per part, keepalive, retry without keepalive when the browser refuses it
  const sent = [];
  const ok = await sendCallLog({ botId: 'b1', transcript: [{ who: 'you', text: 'hola' }] }, {
    post: async (url, init) => { sent.push({ url, keepalive: init.keepalive, body: JSON.parse(init.body) }); return { ok: true }; },
    callId: 'cid',
  });
  assert.equal(ok, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, '/api/call-log');
  assert.equal(sent[0].keepalive, true);
  assert.equal(sent[0].body.callId, undefined, 'a single short call sends the legacy body with no parts fields');
  const retried = [];
  const ok2 = await sendCallLog({ transcript: [{ who: 'you', text: 'hola' }] }, {
    post: async (url, init) => {
      retried.push(init.keepalive);
      if (init.keepalive) throw new Error('keepalive quota');
      return { ok: true };
    },
    callId: 'cid2',
  });
  assert.equal(ok2, true);
  assert.deepEqual(retried, [true, false], 'a refused keepalive request is retried without it');
}

// ---------- readBody: bytes, not characters, and the split multibyte case (H12) -------------------
{
  const server = http.createServer(async (req, res) => {
    try { const text = await readBody(req, 64); res.writeHead(200, { 'content-type': 'text/plain' }); res.end(text); }
    catch (e) { res.writeHead(e instanceof BodyTooLarge ? 413 : 500); res.end('no'); }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const wire = Buffer.from(JSON.stringify({ text: 'ñandú 🐈 café' }), 'utf8');
  const cut = wire.indexOf(0xc3) + 1; // between the two bytes of ñ
  const answer = await new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/', headers: { 'content-type': 'application/json', 'content-length': wire.length } }, (res) => {
      let data = ''; res.setEncoding('utf8'); res.on('data', (d) => { data += d; }); res.on('end', () => resolve({ status: res.statusCode, data }));
    });
    req.on('error', reject);
    req.write(wire.subarray(0, cut));
    setTimeout(() => { req.write(wire.subarray(cut)); req.end(); }, 10);
  });
  assert.equal(answer.status, 200);
  assert.deepEqual(JSON.parse(answer.data), { text: 'ñandú 🐈 café' }, 'a character split between chunks is not corrupted');
  const big = await new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/', headers: { 'content-length': 200 } }, (res) => { res.resume(); resolve(res.statusCode); });
    req.on('error', reject);
    req.end(Buffer.alloc(200, 0x61));
  });
  assert.equal(big, 413, 'the limit is enforced in bytes with a real 413 answer');
  await new Promise((r) => server.close(r));
}

// ---------- childEnv: provider keys from call/.env never reach a child (H4) ------------------------
{
  const env = {
    PATH: 'C:\\bin', FISH_API_KEY: 'fish', ElevenLabs_Api_Key: 'el', XAI_API_KEY: 'xaienv',
    OPENAI_API_KEY: 'openaienv', BRIDGE_TOOL_TOKEN: 'bridge', OTHER: '1',
  };
  const out = childEnv({ EXTRA: 'x' }, { env, system: { OPENAI_API_KEY: 'openaissystem', XAI_API_KEY: 'xaisystem' } });
  assert.equal(out.PATH, 'C:\\bin', 'unrelated variables stay');
  assert.equal(out.OTHER, '1');
  assert.equal(out.EXTRA, 'x');
  assert.equal(out.FISH_API_KEY, undefined);
  assert.equal(out.ElevenLabs_Api_Key, undefined, 'Windows environment names are case-insensitive');
  assert.equal(out.BRIDGE_TOOL_TOKEN, undefined);
  assert.equal(out.OPENAI_API_KEY, 'openaissystem', 'a key set for the whole system still reaches OpenCode');
  assert.equal(out.XAI_API_KEY, 'xaisystem');
  assert.ok(SECRET_NAMES.includes('FISH_API_KEY') && SECRET_NAMES.includes('BRIDGE_TOOL_TOKEN'));
  // Module load order: the .env values loaded later must not become "inherited" system values.
  const saved = {};
  for (const k of ['FISH_API_KEY', 'OPENAI_API_KEY', 'ELEVENLABS_API_KEY']) { saved[k] = process.env[k]; delete process.env[k]; }
  try {
    process.env.FISH_API_KEY = 'from-dotenv';
    process.env.OPENAI_API_KEY = 'from-system';
    const fresh = await import('../lib/childenv.mjs?fresh=' + Date.now());
    process.env.ELEVENLABS_API_KEY = 'loaded-after';
    const got = fresh.childEnv();
    assert.equal(got.FISH_API_KEY, undefined, 'a value loaded with the module is stripped');
    assert.equal(got.OPENAI_API_KEY, 'from-system', 'a value present before it loaded is kept');
    assert.equal(got.ELEVENLABS_API_KEY, undefined, 'a value set afterwards is stripped');
  } finally {
    for (const k of Object.keys(saved)) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  }
}

console.log('OK feeds: monotonic cursors and answers, multi-part call logs, byte-safe bodies, child env without secrets');
