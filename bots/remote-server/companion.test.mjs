import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TOKEN = 'test-token-0123456789abcdef';
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bots-remote-test-'));
const configDir = path.join(home, '.config', 'opencode');
let base = '';
let child = null;
let upstream = null;
let upstreamAuth = '';
let upstreamPath = '';
const upstreamSeen = [];
let upstreamData = null;

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
function call(method, p, body, token) {
  const headers = { 'content-type': 'application/json' };
  if (token !== null) headers['x-bots-token'] = token || TOKEN;
  return fetch(base + p, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

before(async () => {
  upstream = http.createServer((req, res) => {
    upstreamAuth = req.headers.authorization || '';
    upstreamPath = req.url || '';
    upstreamSeen.push(req.method + ' ' + upstreamPath);
    res.writeHead(200, { 'content-type': 'application/json' });
    if (upstreamData != null) return res.end(JSON.stringify({ data: upstreamData[upstreamPath] ?? null }));
    res.end(JSON.stringify({ data: [{ id: 'bot-carlos', name: 'Bot-carlos' }] }));
  });
  await new Promise((r) => upstream.listen(0, '127.0.0.1', r));
  const upstreamUrl = 'http://127.0.0.1:' + upstream.address().port;
  const serverFile = fileURLToPath(new URL('./bots-remote-server.mjs', import.meta.url));
  child = spawn(process.execPath, [serverFile], {
    env: { ...process.env, BOTS_REMOTE_TOKEN: TOKEN, BOTS_REMOTE_PORT: '0', BOTS_HOME: home, BOTS_REMOTE_MAX_BODY: '2048', BOTS_OPENCODE_URL: upstreamUrl, BOTS_OPENCODE_PASSWORD: 'serve-pw' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  base = await new Promise((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => reject(new Error('server did not start: ' + buf)), 15000);
    child.stdout.on('data', (d) => {
      buf += d;
      const m = buf.match(/127\.0\.0\.1:(\d+)/);
      if (m) { clearTimeout(timer); resolve('http://127.0.0.1:' + m[1]); }
    });
    child.stderr.on('data', (d) => { buf += d; });
    child.on('exit', (code) => { clearTimeout(timer); reject(new Error('server exited ' + code + ': ' + buf)); });
  });
});

after(() => {
  if (child) child.kill();
  if (upstream) upstream.close();
  fs.rmSync(home, { recursive: true, force: true });
});

test('health requires the token and reports server paths', async () => {
  assert.equal((await call('GET', '/health', undefined, 'wrong-token-xxxxx')).status, 401);
  assert.equal((await call('GET', '/health', undefined, null)).status, 401);
  const r = await call('GET', '/health');
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.ok, true);
  assert.equal(j.configDir, configDir);
  assert.equal(j.home, home);
  assert.ok(j.defaultRoot.startsWith(home));
  assert.ok(typeof j.openCodeUrl === 'string' && j.openCodeUrl.startsWith('http://127.0.0.1:'));
});

test('write-pack writes memory, archive and topics; traversal is rejected', async () => {
  const pack = ['MEM\t' + b64('# Memory\n'), 'ARCHIVE\t' + b64('# Archive\n'), 'TOPIC\tdrinks.md\t' + b64('likes tea\n')].join('\n');
  assert.equal((await call('POST', '/write-pack', { botId: 'alpha', pack })).status, 200);
  const dir = path.join(configDir, 'bots', 'alpha');
  assert.equal(fs.readFileSync(path.join(dir, 'MEMORY.md'), 'utf8'), '# Memory\n');
  assert.equal(fs.readFileSync(path.join(dir, 'archive.md'), 'utf8'), '# Archive\n');
  assert.equal(fs.readFileSync(path.join(dir, 'topics', 'drinks.md'), 'utf8'), 'likes tea\n');
  assert.equal((await call('POST', '/write-pack', { botId: '../evil', pack })).status, 400);
  const evilPack = ['MEM\t' + b64('x'), 'ARCHIVE\t' + b64('y'), 'TOPIC\t../escape.md\t' + b64('z')].join('\n');
  assert.equal((await call('POST', '/write-pack', { botId: 'alpha', pack: evilPack })).status, 400);
  assert.equal(fs.existsSync(path.join(configDir, 'bots', 'escape.md')), false);
});

test('write-agent then remove deletes agent and memory files', async () => {
  assert.equal((await call('POST', '/write-agent', { agentId: 'alpha', contentBase64: b64('---\nmode: all\n') })).status, 200);
  const agent = path.join(configDir, 'agents', 'alpha.md');
  assert.equal(fs.readFileSync(agent, 'utf8'), '---\nmode: all\n');
  assert.equal((await call('POST', '/remove', { agentId: 'alpha' })).status, 200);
  assert.equal(fs.existsSync(agent), false);
  assert.equal(fs.existsSync(path.join(configDir, 'bots', 'alpha', 'MEMORY.md')), false);
});

test('ensure-dir confines to the server home', async () => {
  const inside = path.join(home, 'OpenCode Bots', 'beta');
  assert.equal((await call('POST', '/ensure-dir', { path: inside })).status, 200);
  assert.ok(fs.statSync(inside).isDirectory());
  const outside = path.join(home, '..', 'outside-bots-remote');
  assert.equal((await call('POST', '/ensure-dir', { path: outside })).status, 400);
});

test('knowledge write and read round-trip, skill write and remove', async () => {
  assert.equal((await call('POST', '/write-knowledge', { agentId: 'beta', lines: ['note.md\t' + b64('hello knowledge')] })).status, 200);
  const r = await call('GET', '/knowledge?agentId=beta');
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.docs.length, 1);
  assert.equal(j.docs[0].name, 'note.md');
  assert.equal(j.docs[0].content, 'hello knowledge');
  assert.equal((await call('POST', '/write-skill', { skillId: 'my-skill', contentBase64: b64('# Skill\n') })).status, 200);
  assert.equal(fs.readFileSync(path.join(configDir, 'skills', 'my-skill', 'SKILL.md'), 'utf8'), '# Skill\n');
  assert.equal((await call('POST', '/remove-skill', { skillId: 'my-skill' })).status, 200);
  assert.equal(fs.existsSync(path.join(configDir, 'skills', 'my-skill')), false);
});

test('oc proxy envelopes the upstream status/body and injects serve auth', async () => {
  const r = await call('POST', '/oc', { method: 'GET', path: '/api/agent' });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.status, 200);
  assert.equal(j.body.data[0].id, 'bot-carlos');
  const expected = 'Basic ' + Buffer.from('opencode:serve-pw').toString('base64');
  assert.equal(upstreamAuth, expected);
  const bad = await call('POST', '/oc', { method: 'GET', path: 'https://evil.example/api/agent' });
  assert.equal(bad.status, 400);
  const notAllowed = await call('POST', '/oc', { method: 'POST', path: '/api/mcp' });
  assert.equal(notAllowed.status, 403);
  const toolRun = await call('POST', '/oc', { method: 'POST', path: '/api/session/s1/shell' });
  assert.equal(toolRun.status, 403);
  const okSession = await call('POST', '/oc', { method: 'POST', path: '/api/session' });
  assert.equal(okSession.status, 200);
});

test('oc proxy refuses paths the URL parser would rewrite past the allowlist', async () => {
  const sneaky = [
    ['POST', '/api/experimental/automation/../tool'],
    ['POST', '/api/experimental/automation/%2e%2e/anything'],
    ['POST', '/api/experimental/automation/./run'],
    ['POST', '/api/session/../prompt'],
    ['PATCH', '/api/session/..'],
    ['GET', '/api/agent/..'],
    ['GET', '/api/agent/x\\..\\..\\mcp'],
    ['GET', '/api/agent/%2Fmcp'],
    ['GET', '/\\evil.example/api/agent'],
  ];
  for (const [method, p] of sneaky) {
    upstreamPath = '';
    const r = await call('POST', '/oc', { method, path: p });
    assert.equal(r.status, 400, method + ' ' + p);
    assert.equal(upstreamPath, '', 'must not reach OpenCode: ' + method + ' ' + p);
  }
  const ok = await call('POST', '/oc', { method: 'GET', path: '/api/location?directory=/srv/bots' });
  assert.equal(ok.status, 200);
  assert.equal(upstreamPath, '/api/location?directory=/srv/bots');
});

test('unknown route is 404 and bad token on POST is 401', async () => {
  assert.equal((await call('POST', '/nope', {})).status, 404);
  assert.equal((await call('POST', '/write-pack', { botId: 'alpha', pack: '' }, 'bad-token-xxxxxxxx')).status, 401);
});

test('knowledge and remove-skill refuse symlinked parents instead of following them out of the tree', async () => {
  const linkType = process.platform === 'win32' ? 'junction' : 'dir';
  const removeLink = (link) => (process.platform === 'win32' ? fs.rmdirSync(link) : fs.unlinkSync(link));
  const botsBase = path.join(configDir, 'bots');
  fs.mkdirSync(botsBase, { recursive: true });
  const outsideKnowledge = path.join(home, 'outside-knowledge');
  fs.mkdirSync(outsideKnowledge, { recursive: true });
  const linkedBot = path.join(botsBase, 'linked');
  fs.symlinkSync(outsideKnowledge, linkedBot, linkType);
  try {
    const r = await call('POST', '/write-knowledge', { agentId: 'linked', lines: ['note.md\t' + b64('escaped')] });
    assert.equal(r.status, 400, 'write-knowledge accepts no symlinked bot folder');
    assert.equal(fs.existsSync(path.join(outsideKnowledge, 'note.md')), false, 'nothing was written outside');
  } finally {
    removeLink(linkedBot);
  }
  const outsideSkills = path.join(home, 'outside-skills');
  fs.mkdirSync(path.join(outsideSkills, 'victim'), { recursive: true });
  fs.writeFileSync(path.join(outsideSkills, 'victim', 'SKILL.md'), 'keep');
  const skillsBase = path.join(configDir, 'skills');
  fs.rmSync(skillsBase, { recursive: true, force: true });
  fs.symlinkSync(outsideSkills, skillsBase, linkType);
  try {
    const r = await call('POST', '/remove-skill', { skillId: 'victim' });
    assert.equal(r.status, 400, 'remove-skill accepts no symlinked skills folder');
    assert.equal(fs.readFileSync(path.join(outsideSkills, 'victim', 'SKILL.md'), 'utf8'), 'keep', 'nothing outside was deleted');
  } finally {
    removeLink(skillsBase);
  }
});

// A character split across two TCP chunks must survive; the server joins the bytes before decoding.
test('a multibyte character split between request chunks is not corrupted', async () => {
  const folder = path.join(home, 'OpenCode Bots', 'café ñandú 🐈');
  const body = Buffer.from(JSON.stringify({ path: folder }), 'utf8');
  const cut = body.findIndex((byte) => byte >= 0xc0) + 1; // in the middle of the first 2-byte character
  assert.ok(cut > 0 && cut < body.length);
  const answer = await new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: Number(new URL(base).port), path: '/ensure-dir', method: 'POST', headers: { 'content-type': 'application/json', 'x-bots-token': TOKEN, 'content-length': body.length } }, (res) => {
      let data = ''; res.setEncoding('utf8'); res.on('data', (d) => { data += d; }); res.on('end', () => resolve({ status: res.statusCode, data }));
    });
    req.on('error', reject);
    req.write(body.subarray(0, cut));
    setTimeout(() => { req.write(body.subarray(cut)); req.end(); }, 20);
  });
  assert.equal(answer.status, 200, answer.data);
  assert.ok(fs.statSync(folder).isDirectory(), 'the folder name kept its accents and emoji');
});

test('a request body over the limit gets 413 and the server keeps serving', async () => {
  const huge = 'x'.repeat(3000);
  const status = await new Promise((resolve, reject) => {
    const body = Buffer.from(JSON.stringify({ botId: 'beta', pack: 'MEM\t' + b64(huge) + '\nARCHIVE\t' + b64('y') }));
    const req = http.request({ host: '127.0.0.1', port: Number(new URL(base).port), path: '/write-pack', method: 'POST', headers: { 'content-type': 'application/json', 'x-bots-token': TOKEN, 'content-length': body.length } }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
    req.on('error', reject);
    req.end(body);
  });
  assert.equal(status, 413);
  const health = await call('GET', '/health');
  assert.equal(health.status, 200, 'the server is still up after refusing the body');
});

test('connections: the document and the OpenCode plugin are written, private, and removed together', async () => {
  const document = JSON.stringify({ version: 1, services: [], agents: {} });
  const doc = path.join(configDir, 'rune-bots', 'connections.json');
  const js = path.join(configDir, 'plugins', 'rune-bots-connections.js');
  assert.equal((await (await call('GET', '/health')).json()).connections, true);
  for (const body of [{}, { document: 'x', plugin: 'y' }, { document: '{}', plugin: 'y' }, { document, plugin: '' }]) {
    assert.equal((await call('POST', '/write-connections', body)).status, 400);
  }
  assert.ok(!fs.existsSync(doc) && !fs.existsSync(js));
  assert.equal((await call('POST', '/write-connections', { document, plugin: '// half' })).status, 200);
  assert.deepEqual([fs.readFileSync(doc, 'utf8'), fs.readFileSync(js, 'utf8')], [document, '// half']);
  if (process.platform !== 'win32') assert.equal(fs.statSync(doc).mode & 0o777, 0o600);
  fs.writeFileSync(path.join(configDir, 'plugins', 'mine.js'), 'x');
  assert.equal((await call('POST', '/write-connections', { document: '', plugin: '' })).status, 200);
  assert.ok(!fs.existsSync(doc) && !fs.existsSync(js));
  assert.ok(fs.existsSync(path.join(configDir, 'plugins', 'mine.js')), "the user's own plugins stay");
});

test('oc proxy signs in and out only of the accounts Connections added', async () => {
  const oc = async (method, p, body) => {
    upstreamSeen.length = 0;
    const r = await call('POST', '/oc', { method, path: p, body });
    return [r.status, upstreamSeen.some((line) => line === method + ' ' + p)];
  };
  upstreamData = {
    '/api/mcp': [{ name: 'bots_notion', integrationID: 'mcp_ours' }, { name: 'notion', integrationID: 'mcp_mine' }, { name: 'bots_x' }],
    '/api/integration/mcp_ours': { connections: [{ id: 'cred_ours' }] },
  };
  for (const [method, p] of [
    ['GET', '/api/mcp'],
    ['GET', '/api/integration/mcp_ours'],
    ['POST', '/api/integration/mcp_ours/connect/oauth'],
    ['GET', '/api/integration/mcp_ours/connect/oauth/con_1'],
    ['POST', '/api/integration/mcp_ours/connect/oauth/con_1/complete'],
    ['DELETE', '/api/integration/mcp_ours/connect/oauth/con_1'],
    ['DELETE', '/api/credential/cred_ours'],
  ]) assert.deepEqual(await oc(method, p, {}), [200, true], method + ' ' + p);
  for (const [method, p] of [
    ['GET', '/api/credential'],
    ['POST', '/api/credential'],
    ['GET', '/api/integration'],
    ['GET', '/api/integration/mcp_mine'],
    ['POST', '/api/integration/mcp_mine/connect/oauth'],
    ['POST', '/api/integration/openai/connect/oauth'],
    ['POST', '/api/integration/mcp_ours/connect/key'],
    ['GET', '/api/integration/mcp_ours?location=x'],
    ['DELETE', '/api/credential/cred_model_provider'],
  ]) assert.deepEqual(await oc(method, p, {}), [403, false], method + ' ' + p);
  upstreamData = null;
});
