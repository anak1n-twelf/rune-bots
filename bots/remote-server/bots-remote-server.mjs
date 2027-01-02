// bots-remote: companion server for rune-bots "remote mode".
//
// Runs on the machine that hosts OpenCode (the VPS). The Rune UI plugin on the
// desktop app delegates every bot file write here over HTTP, so agent files,
// memory and bot workspaces live on the VPS filesystem — exactly where the
// connected OpenCode server reads them. Zero dependencies (Node 18+).
//
// Bind loopback by default and reach it through an SSH tunnel from the desktop:
//   ssh -L 8789:127.0.0.1:8789 user@your-vps
// then set the Rune Bots setting "Bots server (remote)" to http://127.0.0.1:8789
// with the same token. Never expose this port to the internet as-is: the token
// is the only auth, and there is no TLS unless you terminate it yourself.
//
// Env:
//   BOTS_REMOTE_TOKEN  (required, min 16 chars) shared secret, header x-bots-token
//   BOTS_REMOTE_HOST   (default 127.0.0.1)
//   BOTS_REMOTE_PORT   (default 8789; 0 = ephemeral, printed at startup)
//   BOTS_HOME          (default $HOME) base for .config/opencode and OpenCode Bots
//   BOTS_CONFIG_DIR    (default $BOTS_HOME/.config/opencode)
//   BOTS_ROOT          (default $BOTS_HOME/OpenCode Bots)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash, timingSafeEqual } from 'node:crypto';

const TOKEN = process.env.BOTS_REMOTE_TOKEN || '';
if (TOKEN.length < 16) {
  console.error('BOTS_REMOTE_TOKEN must be set (min 16 chars)');
  process.exit(1);
}
const HOST = process.env.BOTS_REMOTE_HOST || '127.0.0.1';
const PORT = Number(process.env.BOTS_REMOTE_PORT || 8789);
const HOME = process.env.BOTS_HOME || os.homedir();
const CONFIG_DIR = process.env.BOTS_CONFIG_DIR || path.join(HOME, '.config', 'opencode');
const BOTS_ROOT = process.env.BOTS_ROOT || path.join(HOME, 'OpenCode Bots');
const OPENCODE_URL = process.env.BOTS_OPENCODE_URL || '';
const OPENCODE_PASSWORD = process.env.BOTS_OPENCODE_PASSWORD || '';
const PLATFORM = process.platform === 'win32' ? 'windows' : 'linux';
const MAX_BODY = Number(process.env.BOTS_REMOTE_MAX_BODY) || 64 * 1024 * 1024;
const MAX_KNOWLEDGE_FILE = 524288;

const sha = (s) => createHash('sha256').update(String(s)).digest();
function authed(req) {
  const h = req.headers['x-bots-token'];
  return typeof h === 'string' && timingSafeEqual(sha(h), sha(TOKEN));
}

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const FILE_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;
const SKILL_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

function bad(msg) { const e = new Error(msg); e.status = 400; return e; }
function validId(id) { return typeof id === 'string' && ID_RE.test(id); }
function validFile(name) { return typeof name === 'string' && FILE_RE.test(name); }

function confined(base, target) {
  const root = path.resolve(base);
  const full = path.resolve(target);
  if (full !== root && !full.startsWith(root + path.sep)) throw bad('path outside base: ' + full);
  return full;
}
function isSymlink(p) { try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; } }
function rejectSymlink(p) { if (isSymlink(p)) throw bad('reparse point: ' + p); }
function rejectSymlinkChain(base, target) {
  const root = path.resolve(base);
  rejectSymlink(root);
  const rel = path.relative(root, path.resolve(target));
  if (!rel) return;
  let cur = root;
  for (const part of rel.split(path.sep)) {
    if (!part) continue;
    cur = path.join(cur, part);
    rejectSymlink(cur);
  }
}
function decodeB64(s) {
  if (typeof s !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(s)) throw bad('invalid base64');
  return Buffer.from(s, 'base64');
}
function writeAtomic(file, buf) {
  const tmp = file + '.tmp-' + process.pid;
  unlinkIfExists(tmp); // what was left there, or a link to somewhere else, is not written through
  fs.writeFileSync(tmp, buf, { flag: 'wx' });
  fs.renameSync(tmp, file);
}
function unlinkIfExists(file) {
  try { fs.unlinkSync(file); } catch (e) { if (e.code !== 'ENOENT') throw e; }
}
function rmdirIfEmpty(dir) {
  try { fs.rmdirSync(dir); } catch { /* not empty or missing: same as the shell backends */ }
}

function botDir(agentId) {
  if (!validId(agentId)) throw bad('invalid agent id');
  const botsDir = path.join(CONFIG_DIR, 'bots');
  const dir = confined(botsDir, path.join(botsDir, agentId));
  return { botsDir, dir, topics: path.join(dir, 'topics') };
}

function handleWritePack(body) {
  const { dir, topics } = botDir(body.botId);
  let mem = null;
  let arch = null;
  const topicFiles = [];
  for (const rawLine of String(body.pack ?? '').split('\n')) {
    const line = rawLine.replace(/\r$/, '');
    if (line === '') continue;
    const f = line.split('\t');
    if (f[0] === 'MEM' && f.length === 2) mem = decodeB64(f[1]);
    else if (f[0] === 'ARCHIVE' && f.length === 2) arch = decodeB64(f[1]);
    else if (f[0] === 'TOPIC' && f.length === 3) {
      if (!validFile(f[1])) throw bad('invalid topic file');
      topicFiles.push({ name: f[1], data: decodeB64(f[2]) });
    } else throw bad('unknown payload line');
  }
  if (mem === null || arch === null) throw bad('missing memory payload');
  rejectSymlink(path.join(CONFIG_DIR, 'bots'));
  rejectSymlink(dir);
  rejectSymlink(topics);
  fs.mkdirSync(topics, { recursive: true });
  rejectSymlink(dir);
  rejectSymlink(topics);
  writeAtomic(path.join(dir, 'MEMORY.md'), mem);
  writeAtomic(path.join(dir, 'archive.md'), arch);
  for (const t of topicFiles) writeAtomic(confined(topics, path.join(topics, t.name)), t.data);
  // Only now the topics the pack no longer has: a failure above leaves the old ones in place.
  const kept = new Set(topicFiles.map((t) => t.name.toLowerCase()));
  for (const entry of fs.readdirSync(topics)) {
    if (!entry.endsWith('.md') || kept.has(entry.toLowerCase())) continue;
    unlinkIfExists(confined(topics, path.join(topics, entry)));
  }
  return { ok: true };
}

function handleWriteAgent(body) {
  if (!validId(body.agentId)) throw bad('invalid agent id');
  const agentsDir = path.join(CONFIG_DIR, 'agents');
  rejectSymlink(agentsDir);
  fs.mkdirSync(agentsDir, { recursive: true });
  rejectSymlink(agentsDir);
  const file = confined(agentsDir, path.join(agentsDir, body.agentId + '.md'));
  writeAtomic(file, decodeB64(body.contentBase64));
  return { ok: true };
}

function handleRemove(body) {
  const { botsDir, dir, topics } = botDir(body.agentId);
  const agentsDir = path.join(CONFIG_DIR, 'agents');
  rejectSymlink(botsDir);
  rejectSymlink(agentsDir);
  rejectSymlink(dir);
  rejectSymlink(topics);
  unlinkIfExists(confined(agentsDir, path.join(agentsDir, body.agentId + '.md')));
  unlinkIfExists(confined(dir, path.join(dir, 'MEMORY.md')));
  unlinkIfExists(confined(dir, path.join(dir, 'archive.md')));
  if (fs.existsSync(topics)) {
    for (const entry of fs.readdirSync(topics)) {
      if (entry.endsWith('.md')) unlinkIfExists(confined(topics, path.join(topics, entry)));
    }
    rmdirIfEmpty(topics);
  }
  rmdirIfEmpty(dir);
  return { ok: true };
}

function knowledgeDir(agentId) {
  const { botsDir, dir } = botDir(agentId);
  const k = confined(botsDir, path.join(dir, 'knowledge'));
  return { botsDir, k };
}

function handleWriteKnowledge(body) {
  const { botsDir, k } = knowledgeDir(body.agentId);
  rejectSymlinkChain(botsDir, k);
  fs.mkdirSync(k, { recursive: true });
  rejectSymlinkChain(botsDir, k);
  const lines = Array.isArray(body.lines) ? body.lines : [];
  for (const line of lines) {
    const at = String(line).indexOf('\t');
    if (at <= 0) throw bad('invalid knowledge line');
    const name = String(line).slice(0, at);
    if (!validFile(name)) throw bad('invalid file');
    writeAtomic(confined(k, path.join(k, name)), decodeB64(String(line).slice(at + 1)));
  }
  return { ok: true };
}

function handleRemoveKnowledge(body) {
  const { botsDir, k } = knowledgeDir(body.agentId);
  if (!validFile(body.docName)) throw bad('invalid file');
  rejectSymlinkChain(botsDir, k);
  unlinkIfExists(confined(k, path.join(k, body.docName)));
  if (typeof body.indexBase64 === 'string' && body.indexBase64 !== '') {
    fs.mkdirSync(k, { recursive: true });
    writeAtomic(confined(k, path.join(k, 'index.md')), decodeB64(body.indexBase64));
  }
  return { ok: true };
}

function handleReadKnowledge(url) {
  const agentId = url.searchParams.get('agentId') || '';
  const { botsDir, k } = knowledgeDir(agentId);
  if (!fs.existsSync(k)) return { docs: [] };
  rejectSymlinkChain(botsDir, k);
  const docs = [];
  for (const entry of fs.readdirSync(k).sort()) {
    if (entry === 'index.md') continue;
    const full = confined(k, path.join(k, entry));
    const st = fs.lstatSync(full);
    if (!st.isFile() || st.size > MAX_KNOWLEDGE_FILE) continue;
    docs.push({ name: entry, size: st.size, content: fs.readFileSync(full, 'utf8') });
  }
  return { docs };
}

function handleWriteSkill(body) {
  if (typeof body.skillId !== 'string' || !SKILL_RE.test(body.skillId)) throw bad('invalid skill id');
  const skillsDir = path.join(CONFIG_DIR, 'skills');
  rejectSymlink(skillsDir);
  const dir = confined(skillsDir, path.join(skillsDir, body.skillId));
  rejectSymlink(dir);
  fs.mkdirSync(dir, { recursive: true });
  rejectSymlink(dir);
  writeAtomic(confined(dir, path.join(dir, 'SKILL.md')), decodeB64(body.contentBase64));
  return { ok: true };
}

function handleRemoveSkill(body) {
  if (typeof body.skillId !== 'string' || !SKILL_RE.test(body.skillId)) throw bad('invalid skill id');
  const skillsDir = path.join(CONFIG_DIR, 'skills');
  rejectSymlink(skillsDir);
  const dir = confined(skillsDir, path.join(skillsDir, body.skillId));
  if (!fs.existsSync(dir)) return { ok: true };
  if (isSymlink(dir)) { fs.unlinkSync(dir); return { ok: true }; }
  fs.rmSync(dir, { recursive: true, force: true });
  return { ok: true };
}

function handleEnsureDir(body) {
  if (typeof body.path !== 'string' || body.path === '') throw bad('invalid path');
  const target = confined(HOME, body.path);
  rejectSymlinkChain(HOME, target);
  fs.mkdirSync(target, { recursive: true });
  rejectSymlinkChain(HOME, target);
  if (!fs.statSync(target).isDirectory()) throw bad('not a directory: ' + target);
  return { ok: true, path: target };
}

// Connections: the document with the servers to add and what each bot may do, and the OpenCode plugin that reads it. An
// empty document takes both away. The document can hold app keys, so only this user reads it, and the user who owns the
// config folder when OpenCode runs as another one (through the group or ACL that already lets us write there).
function writePrivate(file, text) {
  const tmp = file + '.tmp-' + process.pid;
  unlinkIfExists(tmp);
  fs.writeFileSync(tmp, text, { mode: 0o600, flag: 'wx' });
  if (typeof process.getuid === 'function' && fs.statSync(CONFIG_DIR).uid !== process.getuid()) fs.chmodSync(tmp, 0o640);
  fs.renameSync(tmp, file);
}

function handleWriteConnections(body) {
  const { document, plugin } = body;
  if (typeof document !== 'string' || typeof plugin !== 'string') throw bad('invalid connections');
  const own = confined(CONFIG_DIR, path.join(CONFIG_DIR, 'rune-bots'));
  const plugins = confined(CONFIG_DIR, path.join(CONFIG_DIR, 'plugins'));
  const doc = path.join(own, 'connections.json');
  const js = path.join(plugins, 'rune-bots-connections.js');
  for (const target of [doc, js]) rejectSymlinkChain(CONFIG_DIR, target);
  if (document === '') {
    unlinkIfExists(js);
    unlinkIfExists(doc);
    return { ok: true };
  }
  let parsed = null;
  try { parsed = JSON.parse(document); } catch { /* refused below */ }
  if (parsed == null || !Array.isArray(parsed.services) || parsed.agents == null || typeof parsed.agents !== 'object' || plugin === '') {
    throw bad('invalid connections');
  }
  fs.mkdirSync(own, { recursive: true, mode: 0o700 });
  fs.mkdirSync(plugins, { recursive: true });
  writePrivate(doc, document);
  writeAtomic(js, plugin);
  return { ok: true };
}
// The plugin only needs these OpenCode calls while remote mode is on. Anything
// else is refused: the companion token must not become full control of the
// serve process (tools, MCP, arbitrary sessions).
const OC_ALLOW = [
  { method: 'GET', re: /^\/api\/agent$/ },
  { method: 'GET', re: /^\/api\/agent\/[^/?#]+$/ },
  { method: 'GET', re: /^\/api\/location(\?|$)/ },
  { method: 'GET', re: /^\/api\/session\/[^/?#]+\/message(\?|$)/ },
  { method: 'GET', re: /^\/api\/experimental\/automation(\?|$)/ },
  { method: 'POST', re: /^\/api\/session$/ },
  { method: 'POST', re: /^\/api\/session\/[^/?#]+\/(prompt|compact|interrupt|agent|move|model)$/ },
  { method: 'POST', re: /^\/api\/experimental\/automation$/ },
  { method: 'POST', re: /^\/api\/experimental\/automation\/[^/?#]+\/[a-z-]+$/ },
  { method: 'PATCH', re: /^\/api\/session\/[^/?#]+$/ },
  { method: 'PATCH', re: /^\/api\/project\/[^/?#]+$/ },
  { method: 'DELETE', re: /^\/api\/experimental\/automation\/[^/?#]+$/ },
  // Connections (see ownAccount below)
  { method: 'GET', re: /^\/api\/mcp$/ },
  { method: 'GET', re: /^\/api\/integration\/[^/?#]+(\/connect\/oauth\/[^/?#]+)?$/ },
  { method: 'POST', re: /^\/api\/integration\/[^/?#]+\/connect\/oauth(\/[^/?#]+\/complete)?$/ },
  { method: 'DELETE', re: /^\/api\/integration\/[^/?#]+\/connect\/oauth\/[^/?#]+$/ },
  { method: 'DELETE', re: /^\/api\/credential\/[^/?#]+$/ },
];
function ocAllowed(method, pathname) {
  return OC_ALLOW.some((entry) => entry.method === method && entry.re.test(pathname));
}

// The path exactly as it will reach OpenCode, or null. The URL parser (and so
// fetch) resolves "." / ".." segments, "%2e" and backslashes, so a path like
// /api/experimental/automation/../tool would pass the allowlist and land on
// another endpoint. Anything the parser would rewrite is refused instead, and
// percent-escapes are refused in the path (ids never need them).
function ocTarget(p) {
  if (typeof p !== 'string' || !p.startsWith('/') || p.startsWith('//')) return null;
  const raw = p.split(/[?#]/)[0];
  if (raw.includes('%')) return null;
  let u;
  try { u = new URL(p, 'http://opencode.invalid'); } catch { return null; }
  if (u.origin !== 'http://opencode.invalid' || u.pathname !== raw) return null;
  return { pathname: u.pathname, search: u.search };
}

// Signing in and out reaches the accounts OpenCode holds, and not all of them are the bots': a credential here can be
// the user's model provider. These calls pass only for the servers Connections added, whose names start with "bots_".
const OWN_INTEGRATION = /^\/api\/integration\/([^/]+)(?:\/connect\/oauth(?:\/[^/]+(?:\/complete)?)?)?$/;
const OWN_CREDENTIAL = /^\/api\/credential\/([^/]+)$/;
async function ownAccount(pathname) {
  const integration = OWN_INTEGRATION.exec(pathname);
  const credential = OWN_CREDENTIAL.exec(pathname);
  if (integration == null && credential == null) return true;
  const list = (await openCode('GET', '/api/mcp')).body?.data;
  const own = (Array.isArray(list) ? list : []).filter((item) => typeof item?.name === 'string' && item.name.startsWith('bots_') && typeof item.integrationID === 'string').map((item) => item.integrationID);
  if (integration != null) return own.includes(integration[1]);
  for (const id of new Set(own)) {
    const held = (await openCode('GET', '/api/integration/' + encodeURIComponent(id))).body?.data?.connections;
    if (Array.isArray(held) && held.some((item) => item?.id === credential[1])) return true;
  }
  return false;
}

async function openCode(method, target, body) {
  const headers = {};
  if (OPENCODE_PASSWORD) headers.authorization = 'Basic ' + Buffer.from('opencode:' + OPENCODE_PASSWORD).toString('base64');
  const hasBody = body != null && method !== 'GET';
  if (hasBody) headers['content-type'] = 'application/json';
  const upstream = await fetch(OPENCODE_URL.replace(/\/+$/, '') + target, {
    method,
    headers,
    body: hasBody ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(60000),
  });
  const text = await upstream.text();
  let parsed;
  try { parsed = JSON.parse(text); } catch { parsed = text; }
  return { status: upstream.status, body: parsed };
}

// Proxies one allowlisted OpenCode call to the local serve process. The serve
// password (if any) stays on this machine: the plugin only sends the companion
// token, never the serve password.
async function handleOc(body, finish) {
  const method = String(body.method || 'GET').toUpperCase();
  const target = ocTarget(body.path);
  if (!['GET', 'POST', 'PATCH', 'DELETE'].includes(method) || target == null) {
    return finish(400, { error: 'bad proxy request' });
  }
  const pathname = target.pathname;
  if (!ocAllowed(method, pathname)) {
    return finish(403, { error: 'path not allowed: ' + method + ' ' + pathname });
  }
  if (!OPENCODE_URL) {
    return finish(200, { status: 502, body: { error: 'opencode proxy not configured (set BOTS_OPENCODE_URL)' } });
  }
  try {
    if (!(await ownAccount(pathname)) || (target.search !== '' && (OWN_INTEGRATION.test(pathname) || OWN_CREDENTIAL.test(pathname)))) {
      return finish(403, { error: 'not an account of the bots: ' + method + ' ' + pathname });
    }
    return finish(200, await openCode(method, pathname + target.search, body.body));
  } catch (e) {
    return finish(200, { status: 502, body: { error: 'opencode unreachable: ' + String(e.message || e).slice(0, 160) } });
  }
}

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'content-type': 'application/json' });
  res.end(body);
}

const server = http.createServer((req, res) => {
  let url;
  try { url = new URL(req.url || '/', 'http://x'); } catch { return sendJson(res, 400, { error: 'bad request' }); }
  const route = req.method + ' ' + url.pathname;
  const finish = (code, obj) => { console.log(route + ' ' + code); sendJson(res, code, obj); };
  if (!authed(req)) return finish(401, { error: 'unauthorized' });
  const jsonBody = (done) => {
    // Joined as bytes: a character can be split between two chunks.
    let chunks = [];
    let bytes = 0;
    req.on('data', (d) => {
      bytes += d.length;
      if (bytes <= MAX_BODY) { chunks.push(d); return; }
      if (chunks) { chunks = null; res.once('finish', () => req.destroy()); finish(413, { error: 'too large' }); }
    });
    req.on('end', () => {
      if (!chunks) return;
      let body = null;
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { /* answered as bad json */ }
      done(body);
    });
  };
  try {
    if (route === 'GET /health') {
      return finish(200, { ok: true, home: HOME, configDir: CONFIG_DIR, defaultRoot: BOTS_ROOT, platform: PLATFORM, openCodeUrl: OPENCODE_URL || null, connections: OPENCODE_URL !== '' });
    }
    if (route === 'GET /knowledge') return finish(200, handleReadKnowledge(url));
    if (req.method !== 'POST') return finish(404, { error: 'not found' });
    jsonBody((body) => {
      if (body == null) return finish(400, { error: 'bad json' });
      try {
        if (route === 'POST /write-pack') return finish(200, handleWritePack(body));
        if (route === 'POST /write-agent') return finish(200, handleWriteAgent(body));
        if (route === 'POST /remove') return finish(200, handleRemove(body));
        if (route === 'POST /write-knowledge') return finish(200, handleWriteKnowledge(body));
        if (route === 'POST /remove-knowledge') return finish(200, handleRemoveKnowledge(body));
        if (route === 'POST /write-skill') return finish(200, handleWriteSkill(body));
        if (route === 'POST /remove-skill') return finish(200, handleRemoveSkill(body));
        if (route === 'POST /write-connections') return finish(200, handleWriteConnections(body));
        if (route === 'POST /ensure-dir') return finish(200, handleEnsureDir(body));
        if (route === 'POST /oc') return handleOc(body, finish);
        return finish(404, { error: 'not found' });
      } catch (e) {
        return finish(e.status || 500, { error: String(e.message || e).slice(0, 200) });
      }
    });
  } catch (e) {
    return finish(e.status || 500, { error: String(e.message || e).slice(0, 200) });
  }
});

server.listen(PORT, HOST, () => {
  console.log('bots-remote listening on http://' + HOST + ':' + server.address().port + ' configDir=' + CONFIG_DIR + ' botsRoot=' + BOTS_ROOT);
});
