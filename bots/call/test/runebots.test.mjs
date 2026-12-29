// node web/test/runebots.test.mjs — builds its own temp databases; never reads Rune's real one.
import assert from 'node:assert/strict';
import http from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { loadRuneBots, runeDataDir } from '../lib/runebots.mjs';

const FIELDS = ['id', 'name', 'description', 'avatarId', 'material', 'color', 'model', 'pinned'];
const root = mkdtempSync(path.join(tmpdir(), 'runebots-test-'));
const open = [];
const mk = (name) => { const d = path.join(root, name); mkdirSync(d, { recursive: true }); return d; };
const writeBots = (db, bots) => db.prepare('INSERT OR REPLACE INTO state (name, key, value) VALUES (?, ?, ?)').run('plugin.bots', 'bots', JSON.stringify(bots));

// A database shaped like Rune's: `state` rows, WAL mode, connection left open so rows may live only in the -wal.
function buildDb(dir, bots) {
  const db = new DatabaseSync(path.join(dir, 'opencode.sqlite'));
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('CREATE TABLE IF NOT EXISTS state (name TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (name, key))');
  writeBots(db, bots);
  open.push(db);
  return db;
}

// 1. Whitelist, pinned first, extra Rune fields never exposed.
const dbA = mk('db-a');
buildDb(dbA, {
  'bot-late': {
    id: 'bot-late', name: 'Late', description: 'Second', avatarId: 'egg', material: 'glass',
    color: '#f8a01c', model: 'opencode-go/hy4-flash', pinned: false, directory: 'D:\\Bots\\bot-late',
    instructions: 'nope', sessionId: 'ses_secret_late', memories: [{ text: 'x' }], history: [],
  },
  'bot-pinned': {
    id: 'bot-pinned', name: 'Pinned', description: 'First', avatarId: 'cat', material: 'fuzzy',
    color: '#2b2b33', model: 'opencode-go/hy4-flash', pinned: true, sessionId: 'ses_secret_pinned',
  },
});
assert.ok(existsSync(path.join(dbA, 'opencode.sqlite-wal')), 'rows are still in the live -wal');
const botsA = loadRuneBots({ dbDir: dbA, agentsDir: mk('agents-a') });
assert.deepEqual(botsA.map((b) => b.id), ['bot-pinned', 'bot-late'], 'pinned first');
assert.deepEqual(botsA[0], {
  id: 'bot-pinned', name: 'Pinned', description: 'First', avatarId: 'cat', material: 'fuzzy',
  color: '#2b2b33', model: 'opencode-go/hy4-flash', pinned: true,
}, 'whitelisted record');
for (const b of botsA) assert.deepEqual(Object.keys(b), FIELDS, 'whitelist only');
const blob = JSON.stringify(botsA);
for (const leak of ['ses_secret', 'D:\\\\Bots', 'nope', 'memories', 'directory', 'history']) assert.ok(!blob.includes(leak), 'no leak: ' + leak);

// 2. 30 s cache, then expiry, with a fresh escape hatch.
const dbB = mk('db-b'); const linkB = buildDb(dbB, { 'bot-a': { id: 'bot-a', name: 'A', pinned: false } });
const agentsB = mk('agents-b'), t0 = 1_000_000;
const at = (ms) => () => t0 + ms;
assert.deepEqual(loadRuneBots({ dbDir: dbB, agentsDir: agentsB, now: at(0) }).map((b) => b.id), ['bot-a']);
writeBots(linkB, { 'bot-b': { id: 'bot-b', name: 'B', pinned: false } });
assert.deepEqual(loadRuneBots({ dbDir: dbB, agentsDir: agentsB, now: at(29_999) }).map((b) => b.id), ['bot-a'], 'cached for 30 s');
assert.deepEqual(loadRuneBots({ dbDir: dbB, agentsDir: agentsB, now: at(30_000) }).map((b) => b.id), ['bot-b'], 'cache expires at 30 s');
writeBots(linkB, { 'bot-c': { id: 'bot-c', name: 'C', pinned: false } });
assert.deepEqual(loadRuneBots({ dbDir: dbB, agentsDir: agentsB, now: at(30_000) }).map((b) => b.id), ['bot-b'], 'still cached');
assert.deepEqual(loadRuneBots({ dbDir: dbB, agentsDir: agentsB, now: at(30_000), fresh: true }).map((b) => b.id), ['bot-c'], 'fresh ignores cache');

// 3. Frontmatter fallback when the database is missing, empty or corrupt.
const agentsC = mk('agents-c');
writeFileSync(path.join(agentsC, 'bot-fuzzy-nyx.md'), [
  '---', 'description: "Universe Commander"', 'mode: all', 'model: "opencode-go/hy4-flash"', 'color: "#2b2b33"',
  'permissions:', '  - action: edit', '    resource: "*"', '---', '', 'You are opencode.', '',
].join('\n'));
writeFileSync(path.join(agentsC, 'bot-bonni-e.md'), [
  '---', 'description: Pspspspsps', 'model: opencode-go/hy4-flash', 'color: "#ec4899"', '---', 'body', '',
].join('\n'));
writeFileSync(path.join(agentsC, 'notes.md'), '---\ndescription: not a bot\n---\n');

const fb = loadRuneBots({ dbDir: path.join(root, 'no-db'), agentsDir: agentsC });
assert.deepEqual(fb.map((b) => b.id), ['bot-bonni-e', 'bot-fuzzy-nyx'], 'fallback lists bot-*.md only');
assert.deepEqual(fb[1], {
  id: 'bot-fuzzy-nyx', name: 'Fuzzy Nyx', description: 'Universe Commander', avatarId: 'cat',
  material: 'solid', color: '#2b2b33', model: 'opencode-go/hy4-flash', pinned: false,
}, 'frontmatter parsed');
for (const b of fb) assert.deepEqual(Object.keys(b), FIELDS);

const bad = mk('db-bad'); writeFileSync(path.join(bad, 'opencode.sqlite'), 'not a database');
assert.deepEqual(loadRuneBots({ dbDir: bad, agentsDir: agentsC }).map((b) => b.id), ['bot-bonni-e', 'bot-fuzzy-nyx'], 'corrupt database falls back');

const empty = mk('db-empty');
open.push(new DatabaseSync(path.join(empty, 'opencode.sqlite')));
open.at(-1).exec('CREATE TABLE state (name TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL)');
assert.equal(loadRuneBots({ dbDir: empty, agentsDir: agentsC }).length, 2, 'empty database falls back');

// 4. HTTP routes on a real server instance, pointed at this test's database.
const dbRoutes = mk('db-routes');
buildDb(dbRoutes, {
  'bot-fuzzy-nyx': {
    id: 'bot-fuzzy-nyx', name: 'Fuzzy Nyx', description: 'Universe Commander', avatarId: 'cat',
    material: 'fuzzy', color: '#2b2b33', model: 'opencode-go/hy4-flash', pinned: false, sessionId: 'ses_xyz',
  },
  'bot-pinned': {
    id: 'bot-pinned', name: 'Pinned', description: 'Third', avatarId: 'bunny', material: 'solid',
    color: '#ec4899', model: 'opencode-go/hy4-flash', pinned: true,
  },
});
process.env.RUNE_OPENCODE_DIR = dbRoutes;
assert.equal(runeDataDir(), dbRoutes, 'test database in use');
assert.equal(runeDataDir({ APPDATA: 'C:\\r', RUNE_CALL_DATA_DIR: 'C:\\r\\rune-opencode.stable\\plugin-data\\bots' }), 'C:\\r\\rune-opencode.stable', 'the folder of the running channel');
process.env.FISH_API_KEY = 'k'; process.env.FISH_AGENT_ID = 'ag-fish';
const calls = [];
const fake = http.createServer((req, res) => {
  let raw = ''; req.on('data', (d) => { raw += d; });
  req.on('end', () => {
    calls.push({ url: req.url, auth: req.headers.authorization, body: raw ? JSON.parse(raw) : {} });
    res.setHeader('content-type', 'application/json');
    if (req.url === '/v1/agent/sessions') { res.statusCode = 201; return res.end(JSON.stringify({ session_id: 's' + calls.length })); }
    res.end('{}');
  });
});
await new Promise((r) => fake.listen(0, '127.0.0.1', r));
process.env.FISH_API_BASE = `http://127.0.0.1:${fake.address().port}`;
const { server } = await import('../server.mjs');
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const H = { 'x-rune-call': '1', 'content-type': 'application/json' };
const post = (body) => fetch(base + '/api/session', { method: 'POST', headers: H, body: JSON.stringify(body) });
const suite = JSON.parse(readFileSync(new URL('../bots.json', import.meta.url), 'utf8'));
const ocBot = suite.find((b) => b.customLlm);

const listed = await (await fetch(base + '/api/runebots')).json();
assert.deepEqual(listed.map((b) => b.id), ['bot-pinned', 'bot-fuzzy-nyx'], 'GET /api/runebots, pinned first');
assert.deepEqual(Object.keys(listed[1]), FIELDS);
assert.equal(listed[1].sessionId, undefined, 'no session id over http');

const r1 = await post({ runeBotId: 'bot-fuzzy-nyx', provider: 'opencode', model: 'nope/not-a-model' });
assert.equal(r1.status, 201);
assert.equal(calls.at(-1).auth, 'Bearer k');
assert.equal(calls.at(-1).body.agent_id, ocBot.agentId, 'opencode provider uses the customLlm agent');
assert.equal(calls.at(-1).body.llm_extra_body.model, 'opencode-go/hy4-flash', 'falls back to the bot model');
assert.match((await r1.json()).session_id, /^s\d+$/);
assert.match(calls.at(-1).body.overrides.system_prompt, /Eres Fuzzy Nyx/, 'the bot persona replaces the single agent identity');
assert.match(calls.at(-1).body.overrides.first_message, /Fuzzy Nyx/);

const rv = await post({ runeBotId: 'bot-fuzzy-nyx', provider: 'fish', voiceId: '933563129e564b19a115bedd57b7406a', instructions: 'Habla como un capitán.' });
assert.equal(rv.status, 201);
const ov = calls.at(-1).body.overrides;
assert.equal(ov.voice_id, '933563129e564b19a115bedd57b7406a');
assert.equal(ov.language, 'en', 'language follows the voice');
assert.match(ov.system_prompt, /Habla como un capitán\./);
assert.match(ov.system_prompt, /Speak English by default/);
assert.equal((await post({ runeBotId: 'bot-fuzzy-nyx', provider: 'fish', voiceId: 'not-in-catalog' })).status, 400, 'voices outside voices.json are refused');

const r2 = await post({ runeBotId: 'bot-fuzzy-nyx', provider: 'fish', model: 'nope/not-a-model' });
assert.equal(r2.status, 201);
assert.equal(calls.at(-1).body.agent_id, 'ag-fish', 'fish provider uses the native agent');
assert.equal(calls.at(-1).body.llm_extra_body, undefined, 'no custom llm for the native agent');

const r3 = await post({ botId: 'default', model: 'opencode-go/hy4-flash' });
assert.equal(r3.status, 201);
assert.equal(calls.at(-1).body.agent_id, 'ag-fish', 'old {botId, model} body still works');
assert.equal(calls.at(-1).body.llm_extra_body, undefined);

const r4 = await post({ botId: ocBot.id, model: 'opencode-go/hy4-flash', dynamic_variables: { who: 'nyx' } });
assert.equal(r4.status, 201);
assert.deepEqual(calls.at(-1).body.dynamic_variables, { who: 'nyx' }, 'old body keeps dynamic_variables');

assert.equal((await post({ runeBotId: 'bot-nope', provider: 'fish' })).status, 400, 'unknown rune bot');
assert.equal((await post({ runeBotId: 'bot-fuzzy-nyx', provider: 'gpt' })).status, 400, 'unknown provider');
assert.equal((await fetch(base + '/api/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 403, 'header still required');

server.close(); fake.close();
for (const db of open) { try { db.close(); } catch {} }
rmSync(root, { recursive: true, force: true });
console.log('OK runebots');
