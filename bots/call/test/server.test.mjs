// Runs the real server against a fake Fish API. No key needed: node test/server.test.mjs
import http from 'node:http'; import assert from 'node:assert/strict';
const seen = [];
const fake = http.createServer((req, res) => {
  seen.push(`${req.method} ${req.url} ${req.headers.authorization}`); res.setHeader('content-type', 'application/json');
  if (req.url === '/v1/agent/sessions') { res.statusCode = 201; return res.end(JSON.stringify({ session_id: 's1', livekit_url: 'wss://x', token: 't' })); }
  if (req.url.endsWith('/end')) { res.statusCode = 204; return res.end(); }
  if (req.url === '/v1/agent/agents') return res.end(JSON.stringify({ agents: [{ agent_id: 'fa1', name: 'Nyx', status: 'active' }, { agent_id: 'fa2', name: '' }], has_more: true, next_cursor: 'c2', total: 3 }));
  if (req.url === '/model/692eb1e1023242219dc8caae8c56fb12') return res.end(JSON.stringify({ samples: [{ audio: 'http://insecure.example/x.mp3' }, { audio: 'https://cdn.example/fish-verity.mp3' }] }));
  if (req.url === '/v1/agent/agents?cursor=c2') return res.end(JSON.stringify({ agents: [{ agent_id: 'fa3', name: 'Echo' }], has_more: false, next_cursor: null, total: 3 }));
  res.end('{}');
});
await new Promise((r) => fake.listen(0, '127.0.0.1', r));
const elSeen = [];
let elStatus = 200;
const fakeEl = http.createServer((req, res) => {
  elSeen.push(`${req.method} ${req.url} ${req.headers['xi-api-key']}`); res.setHeader('content-type', 'application/json');
  if (elStatus !== 200) { res.statusCode = elStatus; return res.end(JSON.stringify({ detail: `bad key ${req.headers['xi-api-key']}` })); }
  if (req.url === '/v1/voices/cgSgspJ2msm6clMCkdW9') return res.end(JSON.stringify({ preview_url: 'https://cdn.example/el-jessica.mp3' }));
  if (req.url === '/v1/convai/agents?page_size=100') return res.end(JSON.stringify({ agents: [{ agent_id: 'ea1', name: 'Support' }], has_more: true, next_cursor: 'n 2' }));
  if (req.url === '/v1/convai/agents?page_size=100&cursor=n%202') return res.end(JSON.stringify({ agents: [{ agent_id: 'ea2', name: 'Sales' }], has_more: false, next_cursor: null }));
  res.statusCode = 404; res.end('{}');
});
await new Promise((r) => fakeEl.listen(0, '127.0.0.1', r));
process.env.ELEVENLABS_API_BASE = `http://127.0.0.1:${fakeEl.address().port}`;
// The .env and settings files go to a temp folder: the real call/.env is never read or written by this test.
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs'; import { tmpdir } from 'node:os'; import path from 'node:path';
const tmp = mkdtempSync(path.join(tmpdir(), 'rune-call-test-'));
const envFile = path.join(tmp, '.env'), settingsFile = path.join(tmp, 'callsettings.json');
writeFileSync(envFile, '# keep this comment\r\nFISH_AGENT_ID=ag\r\nOTHER=1\r\n');
process.env.RUNE_CALL_DATA_DIR = tmp; // .env and callsettings.json resolve inside the plugin data folder
process.env.USERPROFILE = tmp; process.env.HOME = tmp; // call transcripts (calls/) and agent fallbacks stay in the test folder
for (const k of ['OPENAI_API_KEY', 'ELEVENLABS_API_KEY', 'ELEVENLABS_AGENT_ID', 'XAI_API_KEY']) delete process.env[k];
process.env.FISH_API_KEY = 'k'; process.env.FISH_AGENT_ID = 'ag'; process.env.FISH_API_BASE = `http://127.0.0.1:${fake.address().port}`;
const { server } = await import('../server.mjs'); await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port, base = `http://127.0.0.1:${port}`, H = { 'x-rune-call': '1', 'content-type': 'application/json' };
const raw = (host) => new Promise((ok) => http.get({ host: '127.0.0.1', port, path: '/', headers: { host } }, (r) => { r.resume(); ok(r.statusCode); }));
const home = await fetch(base + '/');
const csp = home.headers.get('content-security-policy') || '';
assert.equal(home.status, 200);
assert.match(csp, /default-src 'self'/);
assert.match(csp, /script-src 'self' blob:/, 'the page runs only its own scripts');
assert.ok(!/unsafe-eval|https?:\/\/[^;]*script/.test(csp.replace("connect-src 'self' https: wss:", '')), 'no remote script source allowed');
assert.match(csp, /object-src 'none'/);
assert.equal(home.headers.get('x-content-type-options'), 'nosniff');
assert.equal(await raw('evil.com'), 403, 'rebinding host blocked');
assert.equal((await fetch(base + '/..%2fserver.mjs')).status, 404, 'no traversal');
assert.equal((await fetch(base + '/api/session', { method: 'POST' })).status, 403, 'needs header');
const s = await (await fetch(base + '/api/session', { method: 'POST', headers: H, body: '{"botId":"default"}' })).json();
assert.equal(s.session_id, 's1'); assert.ok(seen.some((x) => x.endsWith('Bearer k')));
// health tells the plugin why the thinking tools are off, and providers only claims think when it really works
const health = await (await fetch(base + '/api/health')).json();
assert.deepEqual(Object.keys(health).sort(), ['bridge', 'bridgeError', 'callLogs', 'closes', 'ends', 'liveAnswers', 'ok', 'think']);
assert.equal(health.ends, 0, 'no hang-ups yet');
assert.equal(health.closes, 0, 'no explicit closes yet');
assert.equal(health.callLogs, 0, 'no call logs yet');
assert.equal((await fetch(base + '/api/open-window', { method: 'POST' })).status, 403, 'other sites cannot open windows');
assert.equal((await (await fetch(base + '/api/close', { method: 'POST', headers: H })).json()).closes, 1);
assert.equal((await (await fetch(base + '/api/health')).json()).closes, 1, 'explicit close is counted');
const logPost = await (await fetch(base + '/api/call-log', { method: 'POST', headers: H, body: JSON.stringify({ botId: 'b1', botName: 'Nyx', provider: 'fish', durationSec: 42, transcript: [{ who: 'you', text: 'Hola' }, { who: 'agent', text: 'Hola!' }] }) })).json();
assert.equal(logPost.ok, true); assert.equal(logPost.total, 1);
const logGet = await (await fetch(base + '/api/call-log?since=0')).json();
assert.equal(logGet.items.length, 1); assert.equal(logGet.items[0].transcript.length, 2); assert.equal(logGet.next, 1);
assert.equal((await fetch(base + '/fonts/OpenMono-Regular.ttf')).headers.get('content-type'), 'font/ttf');
assert.equal(health.ok, true); assert.equal(health.bridge, false, 'no bridge in an imported server'); assert.equal(health.think, false);
assert.equal(typeof health.bridgeError, 'string'); assert.ok(health.bridgeError.length > 0, 'a reason is reported');
const providers = await (await fetch(base + '/api/providers')).json();
assert.equal(providers.opencode, true); assert.equal(providers.think, false, 'think is false while the bridge is off');
assert.equal((await fetch(base + '/api/end/zzz', { method: 'POST', headers: H })).status, 404, 'foreign id');
assert.equal((await (await fetch(base + '/api/end/s1', { method: 'POST', headers: H })).json()).status, 204);
assert.equal((await (await fetch(base + '/api/health')).json()).ends, 1, 'the hang-up is counted (the plugin closes the call tab on it)');
assert.ok(!JSON.stringify(await (await fetch(base + '/api/bots')).json()).includes('"k"'));

// Settings: defaults, POST needs the header, roundtrip, sanitizing, voice decides the language, null resets a bot.
const evil = (p, method = 'GET', body) => new Promise((ok) => { const r = http.request({ host: '127.0.0.1', port, path: p, method, headers: { host: 'evil.com', 'x-rune-call': '1' } }, (x) => { x.resume(); ok(x.statusCode); }); r.end(body); });
assert.equal(existsSync(new URL('../.env', import.meta.url)), false, 'nothing is written into the plugin folder');
const s0 = await (await fetch(base + '/api/settings')).json();
assert.deepEqual(s0.options, { closeOnHangup: true, autoDial: true, captions: true, openChat: false });
assert.deepEqual(s0.bots, {});
assert.equal(s0.catalog.voices.fish.length > 0, true); assert.equal(s0.catalog.providers.openai, false); assert.equal(s0.catalog.providers.grok, false);
assert.equal((await fetch(base + '/api/settings', { method: 'POST', body: '{"options":{"closeOnHangup":false}}' })).status, 403, 'settings POST needs the header');
assert.equal(await evil('/api/settings'), 403, 'settings GET checks the host');
assert.equal(await evil('/api/keys', 'POST', '{}'), 403, 'keys POST checks the host');
const es = '692eb1e1023242219dc8caae8c56fb12';
const post = (p, body) => fetch(base + p, { method: 'POST', headers: H, body: JSON.stringify(body) });
const s1 = await (await post('/api/settings', { options: { closeOnHangup: false, autoDial: 'no', bogus: true }, bots: { 'bot-a': { provider: 'openai', voiceId: es, lang: 'en', instructions: 'Be brief.', model: 'opencode/x', extra: 1 }, '../bad': { provider: 'fish' } } })).json();
assert.deepEqual(s1.options, { closeOnHangup: false, autoDial: true, captions: true, openChat: false }, 'only known booleans are taken');
assert.deepEqual(s1.bots, { 'bot-a': { provider: 'openai', model: 'opencode/x', voiceModel: '', voiceId: es, lang: 'es', instructions: 'Be brief.' } }, 'voice decides lang, bad ids dropped');
await post('/api/settings', { bots: { 'bot-a': { instructions: 'Longer.' }, 'bot-b': { provider: 'nope', voiceId: 'nope' } } });
const s2 = await (await fetch(base + '/api/settings')).json();
assert.equal(s2.bots['bot-a'].instructions, 'Longer.'); assert.equal(s2.bots['bot-a'].provider, 'openai', 'a partial update keeps the rest');
assert.deepEqual(s2.bots['bot-b'], { provider: 'fish', model: '', voiceModel: '', voiceId: '', lang: '', instructions: '' });
assert.equal(s2.options.closeOnHangup, false, 'persisted');
assert.deepEqual(JSON.parse(readFileSync(settingsFile, 'utf8')).bots['bot-a'].instructions, 'Longer.');
assert.equal(existsSync(settingsFile), true, 'settings are saved in the data folder');
assert.equal(existsSync(new URL('../callsettings.json', import.meta.url)), false, 'never in the plugin folder');
await post('/api/settings', { bots: { 'bot-b': null } });
assert.equal((await (await fetch(base + '/api/settings')).json()).bots['bot-b'], undefined, 'null resets a bot');

// Keys: GET answers booleans only; POST needs the header, merges into the temp .env, reloads the providers and never
// sends a value back.
const FAKE = 'sk-fake-OPENAI-0123456789', FAKE_EL = 'el-fake-KEY-abcdef', FAKE_AG = 'agent_fake_42';
const bodies = [];
const grab = async (r) => { const t = await r.text(); bodies.push(t); return { status: r.status, json: t ? JSON.parse(t) : null }; };
const k0 = await grab(await fetch(base + '/api/keys'));
assert.deepEqual(k0.json.keys, { FISH_API_KEY: true, FISH_AGENT_ID: true, OPENAI_API_KEY: false, ELEVENLABS_API_KEY: false, ELEVENLABS_AGENT_ID: false, XAI_API_KEY: false });
for (const v of Object.values(k0.json.keys)) assert.equal(typeof v, 'boolean');
assert.equal((await grab(await fetch(base + '/api/keys', { method: 'POST', body: JSON.stringify({ OPENAI_API_KEY: FAKE }) }))).status, 403, 'keys POST needs the header');
assert.equal((await grab(await post('/api/keys', { NOT_A_KEY: FAKE }))).status, 400, 'unknown names refused');
assert.equal((await grab(await post('/api/keys', { OPENAI_API_KEY: 'has space ' + FAKE }))).status, 400, 'bad value refused');
assert.equal((await grab(await post('/api/keys', { OPENAI_API_KEY: 'x\n' + FAKE }))).status, 400, 'no newline injection');
const k1 = await grab(await post('/api/keys', { OPENAI_API_KEY: FAKE, ELEVENLABS_API_KEY: FAKE_EL, ELEVENLABS_AGENT_ID: FAKE_AG }));
assert.equal(k1.status, 200); assert.equal(k1.json.keys.OPENAI_API_KEY, true); assert.equal(k1.json.keys.ELEVENLABS_AGENT_ID, true);
let env = readFileSync(envFile, 'utf8');
assert.equal(env, `# keep this comment\r\nFISH_AGENT_ID=ag\r\nOTHER=1\r\nOPENAI_API_KEY=${FAKE}\r\nELEVENLABS_API_KEY=${FAKE_EL}\r\nELEVENLABS_AGENT_ID=${FAKE_AG}\r\n`, 'merged, comments and other lines kept, CRLF kept');
const p1 = await grab(await fetch(base + '/api/providers'));
assert.equal(p1.json.openai, true, 'new key picked up without a restart'); assert.equal(p1.json.elevenlabs, true);
await grab(await fetch(base + '/api/settings'));
const k2 = await grab(await post('/api/keys', { OPENAI_API_KEY: '' }));
assert.equal(k2.json.keys.OPENAI_API_KEY, false, 'cleared');
env = readFileSync(envFile, 'utf8');
assert.ok(env.includes('\r\nOPENAI_API_KEY=\r\n') && !env.includes(FAKE), 'clear empties the line in place');
assert.equal((await grab(await fetch(base + '/api/providers'))).json.openai, false, 'clear applied in-process');
await grab(await fetch(base + '/api/keys')); await grab(await fetch(base + '/api/health'));
for (const b of bodies) for (const secret of [FAKE, FAKE_EL, FAKE_AG]) assert.ok(!b.includes(secret), 'no response ever carries a key value');
assert.equal(process.env.OPENAI_API_KEY, undefined);

// Agents: names + the current id for Settings' dropdown, both providers, pages followed, no key ever in an answer.
const FISH_K = 'fish-fake-KEY-998877';
const ab = [];
const agents = async (p, init) => { const r = await fetch(base + '/api/agents' + (p ? `?provider=${p}` : ''), init); const t = await r.text(); ab.push(t); return { status: r.status, json: JSON.parse(t) }; };
await grab(await post('/api/keys', { FISH_API_KEY: FISH_K, FISH_AGENT_ID: 'fa3' }));
const fa = await agents('fish');
assert.equal(fa.status, 200);
assert.deepEqual(fa.json, { ok: true, agents: [{ id: 'fa1', name: 'Nyx' }, { id: 'fa2', name: 'fa2' }, { id: 'fa3', name: 'Echo' }], current: 'fa3' }, 'fish: both pages, empty name falls back to the id');
assert.ok(seen.includes(`GET /v1/agent/agents?cursor=c2 Bearer ${FISH_K}`), 'fish cursor followed with the saved key');
const ea = await agents('elevenlabs');
assert.deepEqual(ea.json, { ok: true, agents: [{ id: 'ea1', name: 'Support' }, { id: 'ea2', name: 'Sales' }], current: FAKE_AG }, 'elevenlabs: both pages, current from env');
assert.ok(elSeen.includes(`GET /v1/convai/agents?page_size=100&cursor=n%202 ${FAKE_EL}`), 'elevenlabs cursor followed with xi-api-key');
await grab(await post('/api/keys', { ELEVENLABS_AGENT_ID: 'ea2' }));
assert.equal((await agents('elevenlabs')).json.current, 'ea2', 'current follows a saved id without a restart');
elStatus = 401;
assert.deepEqual((await agents('elevenlabs')).json, { ok: false, reason: 'HTTP 401', agents: [], current: 'ea2' }, 'upstream error -> short reason, its body (which echoes the key) is not passed on');
elStatus = 200;
await grab(await post('/api/keys', { ELEVENLABS_API_KEY: '', ELEVENLABS_AGENT_ID: '' }));
assert.deepEqual((await agents('elevenlabs')).json, { ok: false, reason: 'no key', agents: [], current: null }, 'no key');
await grab(await post('/api/keys', { FISH_API_KEY: '' }));
assert.deepEqual((await agents('fish')).json, { ok: false, reason: 'no key', agents: [], current: 'fa3' }, 'fish: no key, current still reported');
assert.equal((await agents('openai')).status, 400, 'unknown provider');
assert.equal((await agents('')).status, 400, 'missing provider');
assert.equal(await evil('/api/agents?provider=fish'), 403, 'agents checks the host');
assert.equal((await fetch(base + '/api/agents?provider=fish', { method: 'POST', body: '{}' })).status, 403, 'a POST without the header is refused');
for (const b of ab.concat(bodies)) for (const secret of [FAKE, FAKE_EL, FISH_K, 'Bearer']) assert.ok(!b.includes(secret), 'no agents answer carries a key');

// Voice preview ("Try voice" in Settings): POST only with the header and a local host, ids validated, the sample is
// downloaded and handed to the player. The player and the download are injected: nothing plays and nothing leaves.
const { setPreviewDeps } = await import('../server.mjs');
const downloads = [], played = [], stops = [];
let failDownload = false;
setPreviewDeps({
  download: async (spec) => { downloads.push(spec); if (failDownload) throw new Error('boom'); return Buffer.from('ID3-fake-audio'); },
  play: async (file) => {
    const entry = { file, bytes: readFileSync(file, 'utf8') }; played.push(entry);
    let end; const done = new Promise((ok) => { end = ok; });
    return { done, stop: () => { stops.push(file); end(); } };
  },
});
const pb = [];
const preview = async (body, init) => { const r = await fetch(base + '/api/voice-preview', init || { method: 'POST', headers: H, body: JSON.stringify(body) }); const t = await r.text(); pb.push(t); return { status: r.status, json: JSON.parse(t) }; };
const ES_VOICE = '692eb1e1023242219dc8caae8c56fb12';
assert.equal((await fetch(base + '/api/voice-preview', { method: 'POST', body: JSON.stringify({ provider: 'fish', voiceId: ES_VOICE }) })).status, 403, 'preview needs the header');
assert.equal(await evil('/api/voice-preview', 'POST', JSON.stringify({ provider: 'fish', voiceId: ES_VOICE })), 403, 'preview checks the host');
assert.equal((await fetch(base + '/api/voice-preview')).status, 404, 'GET is not a preview');
assert.deepEqual((await preview({ provider: 'fish', voiceId: 'zz' })), { status: 400, json: { ok: false, reason: 'bad voice' } }, 'bad id refused');
assert.equal((await preview({ provider: 'fish', voiceId: '../../etc/passwd' })).status, 400, 'path-like id refused');
assert.equal((await preview({ provider: 'fish', voiceId: ES_VOICE.toUpperCase() })).status, 400, 'only lowercase hex');
assert.equal((await preview({ provider: 'fish', voiceId: 'f'.repeat(32) })).json.reason, 'unknown voice', 'a well-formed id must be a catalog voice');
assert.equal((await preview({ provider: 'opencode', voiceId: ES_VOICE })).json.reason, 'unknown provider', 'opencode is not a voice');
assert.equal((await preview({ provider: 'fish', voiceId: ES_VOICE, botId: 'a;rm -rf /' })).json.reason, 'bad bot');
assert.deepEqual((await preview({ provider: 'fish', voiceId: ES_VOICE })), { status: 503, json: { ok: false, reason: 'no key' } }, 'fish key was cleared above');
assert.equal(downloads.length + played.length, 0, 'nothing fetched or played for a refused request');
const PV_FISH = 'fish-preview-KEY-1', PV_EL = 'el-preview-KEY-2', PV_OA = 'sk-preview-KEY-3';
await grab(await post('/api/keys', { FISH_API_KEY: PV_FISH, ELEVENLABS_API_KEY: PV_EL, OPENAI_API_KEY: PV_OA }));
const f1 = await preview({ provider: 'fish', voiceId: ES_VOICE, botId: 'bot-a' });
assert.deepEqual(f1, { status: 200, json: { ok: true, voiceId: ES_VOICE } });
assert.deepEqual(downloads.at(-1), { url: 'https://cdn.example/fish-verity.mp3' }, 'the https sample, no key attached');
assert.ok(seen.includes(`GET /model/${ES_VOICE} Bearer ${PV_FISH}`), 'sample looked up with the saved Fish key');
assert.equal(played.at(-1).bytes, 'ID3-fake-audio'); assert.match(played.at(-1).file, /rune-voice-\d+-\d+\.mp3$/, 'temp file name is built here, never from the request');
const firstFile = played.at(-1).file;
const d1 = await preview({ provider: 'fish', voiceId: '', botId: 'bot-not-in-rune' });
assert.equal(d1.json.ok, true); assert.equal(d1.json.voiceId, ES_VOICE, 'default voice = what the page would pick (first Spanish voice for an unlisted bot)');
assert.deepEqual(stops, [firstFile], 'one preview at a time: the new one stopped the old');
await new Promise((r) => setTimeout(r, 700));
assert.equal(existsSync(firstFile), false, 'the temp file of the stopped preview is removed');
const e1 = await preview({ provider: 'elevenlabs', voiceId: ES_VOICE });
assert.equal(e1.json.ok, true); assert.deepEqual(downloads.at(-1), { url: 'https://cdn.example/el-jessica.mp3' });
assert.ok(elSeen.includes(`GET /v1/voices/cgSgspJ2msm6clMCkdW9 ${PV_EL}`));
const o1 = await preview({ provider: 'openai', voiceId: ES_VOICE });
assert.equal(o1.json.ok, true);
const oSpec = downloads.at(-1);
assert.equal(oSpec.url, 'https://api.openai.com/v1/audio/speech'); assert.equal(oSpec.headers.authorization, `Bearer ${PV_OA}`, 'the key goes upstream in the header only');
assert.equal(JSON.parse(oSpec.body).voice, 'marin', 'the OpenAI voice mapped from the catalog id');
const lu1 = await preview({ provider: 'openai', voiceId: 'openai-luciernaga' });
assert.equal(lu1.json.ok, true, 'the GPT-Live-only voice can be previewed');
assert.equal(JSON.parse(downloads.at(-1).body).voice, 'marin', 'preview sends a real TTS voice for Luciérnaga, never undefined');
failDownload = true;
const before = played.length;
assert.deepEqual(await preview({ provider: 'fish', voiceId: ES_VOICE }), { status: 502, json: { ok: false, reason: 'download failed' } });
assert.equal(played.length, before, 'nothing played when the download failed');
failDownload = false;
for (const b of pb) for (const secret of [PV_FISH, PV_EL, PV_OA, 'Bearer', 'cdn.example']) assert.ok(!b.includes(secret), 'no preview answer carries a key or the upstream URL');
for (const p of played) rmSync(p.file, { force: true }); // the last preview was never stopped: its temp file goes here
console.log('OK', seen.length, 'fake calls;', elSeen.length, 'fake ElevenLabs calls; settings + keys + agents + voice preview'); server.close(); fake.close(); fakeEl.close(); rmSync(tmp, { recursive: true, force: true });
