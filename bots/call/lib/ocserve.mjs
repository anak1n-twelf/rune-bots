// Starts a private `opencode serve` (loopback, random password) and wraps the calls we need.
import { spawn, execFile } from 'node:child_process';
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import path from 'node:path';
/** The OpenCode CLI to run: $OPENCODE_CLI, else the desktop app's bundled exe on Windows, else `opencode` on PATH. */
export function defaultCli({ env = process.env, platform = process.platform } = {}) {
  const fromEnv = typeof env.OPENCODE_CLI === 'string' ? env.OPENCODE_CLI.trim() : '';
  if (fromEnv) return fromEnv;
  if (platform === 'win32') return path.join(env.LOCALAPPDATA || '', 'Programs', 'ai.opencode.desktop', 'resources', 'opencode-cli.exe');
  return 'opencode';
}
// Every `opencode serve` this process started, killed when it exits. One set of signal handlers for all of them
// (a handler per start piled up once the server could be restarted on demand).
const children = new Set();
let hooked = false;
function hookExit() {
  if (hooked) return; hooked = true;
  const killAll = () => { for (const c of children) { try { c.kill(); } catch {} } };
  process.once('exit', killAll);
  for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => { killAll(); process.exit(0); });
}
export function startOpenCode({ cli, cwd, port = 4578, agent = 'voice' }) {
  return new Promise((resolve, reject) => {
    const p = spawn(cli, ['serve', '--hostname', '127.0.0.1', '--port', String(port)], { cwd, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let buf = '', done = false;
    const timer = setTimeout(() => { if (!done) { p.kill(); reject(new Error(`opencode serve no arrancó (cli: ${cli})`)); } }, 30000);
    const on = (d) => { if (done) return; buf += d; const m = /password (\S+)/.exec(buf); if (m && !done) { done = true; clearTimeout(timer); resolve(api(`http://127.0.0.1:${port}`, m[1], p, agent)); } };
    p.stdout.on('data', on); p.stderr.on('data', on);
    p.on('error', (e) => { clearTimeout(timer); reject(e); });
    p.on('exit', () => { if (!done) { clearTimeout(timer); reject(new Error(`opencode serve terminó antes de arrancar (cli: ${cli})`)); } });
    children.add(p); p.on('exit', () => children.delete(p)); hookExit();
  });
}
function api(base, pw, proc, agent) {
  const auth = 'Basic ' + Buffer.from('opencode:' + pw).toString('base64');
  const call = async (p, body, signal) => {
    const r = await fetch(base + p, { method: 'POST', headers: { authorization: auth, 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}), signal });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`opencode ${r.status} ${JSON.stringify(j).slice(0, 200)}`);
    return j.data ?? j;
  };
  const sessions = new Map(); // "provider/model" -> session id
  /**
   * Creates a real OpenCode session for a voice call: agent, model, directory and permissions are applied on
   * creation. Resolves with its id, which every later `run({ sessionId })` of that call prompts.
   */
  async function createSession({ model, agent: ag = agent, directory, permissions } = {}) {
    const i = model.indexOf('/'); if (i < 1) throw new Error('invalid model');
    const s = await call('/api/session', { agent: ag, model: { providerID: model.slice(0, i), id: model.slice(i + 1) }, ...(directory ? { location: { directory } } : {}), ...(permissions?.length ? { permissions } : {}) });
    return s.id;
  }
  async function sessionFor(model, ag = agent) {
    const key = `${ag}|${model}`;
    if (!sessions.has(key)) { // cache the promise so concurrent first turns share one session
      sessions.set(key, (async () => {
        const i = model.indexOf('/'); if (i < 1) throw new Error('modelo inválido');
        const s = await call('/api/session', {});
        await call(`/api/session/${s.id}/model`, { model: { providerID: model.slice(0, i), id: model.slice(i + 1) } });
        await call(`/api/session/${s.id}/agent`, { agent: ag });
        return s.id;
      })().catch((e) => { sessions.delete(key); throw e; }));
    }
    return sessions.get(key);
  }
  const get = async (p, signal) => {
    const r = await fetch(base + p, { headers: { authorization: auth }, signal });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`opencode ${r.status} ${JSON.stringify(j).slice(0, 200)}`);
    return j.data ?? j;
  };
  const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const textOf = (msg) => (msg?.content || []).filter((c) => c?.type === 'text' && typeof c.text === 'string').map((c) => c.text).join('\n').trim();
  /**
   * Runs the REAL agent loop (tools, skills, memory) of an OpenCode agent, e.g. a Rune bot, in its own directory.
   * Permission requests nobody can approve by voice are rejected, and reported through `onDenied`.
   * Resolves with the agent's final reply text. `signal` aborts and interrupts the session.
   * With `sessionId` the call already owns a session (created once by `createSession`) and is just prompted,
   * keeping what that creation set; without it a session is created here, as before.
   */
  async function run({ model, agent: ag = agent, directory, text, signal, onDenied, onPermission, permissions, sessionId, pollMs = 800 }) {
    const id = sessionId ? String(sessionId) : await createSession({ model, agent: ag, directory, permissions });
    const stop = () => call(`/api/session/${id}/interrupt`, {}).catch(() => {});
    signal?.addEventListener('abort', stop, { once: true });
    await call(`/api/session/${id}/prompt`, { text }, signal);
    const denied = new Set();
    let waiting = null; let waitDone = true; let idle = 0;
    for (;;) {
      if (signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
      // `wait` does not return while the agent is blocked on a permission, so permissions are polled alongside it.
      if (waitDone) {
        waitDone = false;
        waiting = call(`/api/experimental/session/${id}/wait`, {}, signal).catch((e) => { if (signal?.aborted) throw e; }).finally(() => { waitDone = true; });
      }
      await Promise.race([waiting, sleep(pollMs)]);
      const pending = await get(`/api/session/${id}/permission`, signal).catch(() => []);
      for (const req of Array.isArray(pending) ? pending : []) {
        if (denied.has(req.id)) continue; denied.add(req.id); // handled once; the agent stays blocked until we reply
        // The user answers from a card in the chat (`onPermission` resolves 'once' | 'reject'); no handler or an error means reject. Never "always".
        Promise.resolve(onPermission ? onPermission(req) : 'reject').catch(() => 'reject').then(async (d) => {
          const decision = d === 'once' ? 'once' : 'reject';
          await call(`/api/session/${id}/permission/${req.id}/reply`, decision === 'once' ? { decision } : { decision, message: 'The user rejected this, or did not answer in time. Do not retry; say what you could not do.' }).catch(() => {});
          if (decision === 'reject') onDenied?.(req);
        });
      }
      if (!waitDone) continue; // still running
      const msgs = await get(`/api/session/${id}/message?type=assistant&order=desc&limit=3`, signal).catch(() => []);
      const last = Array.isArray(msgs) ? msgs[0] : null;
      if (last && last.time?.completed && !pending.length) { const out = textOf(last) || textOf(msgs.find((m) => textOf(m))); if (out) return out; }
      if (++idle > 6 && last?.time?.completed) return textOf(last); // the agent is idle and has nothing more to say
    }
  }
  async function recentMessages(sessionId, limit = 8, signal) {
    if (!sessionId) return [];
    try {
      const n = Math.max(1, Math.min(50, Number(limit) || 8));
      const msgs = await get(`/api/session/${encodeURIComponent(sessionId)}/message?limit=${n}&order=desc`, signal);
      if (!Array.isArray(msgs)) return [];
      const out = [];
      for (const msg of msgs) {
        if (!msg || typeof msg !== 'object') continue;
        const raw = textOf(msg).replace(/<!--[\s\S]*?-->/g, ' ').replace(/\s+/g, ' ').trim();
        if (!raw) continue;
        const role = (msg.role === 'user' || msg.type === 'user') ? 'user' : 'assistant';
        out.push({ role, text: raw.slice(0, 350) });
      }
      return out.reverse();
    } catch {
      return [];
    }
  }
  return {
    run,
    createSession,
    recentMessages,
    generate: async (model, prompt, signal, ag) => { const id = await sessionFor(model, ag); return (await call(`/api/session/${id}/generate`, { prompt }, signal)).text; },
    pid: proc.pid,
    password: pw,
    base,
    stop: () => { try { proc.kill(); } catch {} },
  };
}
export const listModels = (cli) => new Promise((ok) => execFile(cli, ['models'], { windowsHide: true, timeout: 20000 }, (e, out) => {
  if (e) { console.error(`listModels: failed to list models (cli: ${cli}): ${String(e.message || e).replace(/\s+/g, ' ')}`); return ok([]); }
  const models = String(out || '').split(/\r?\n/).map((s) => s.trim()).filter((s) => /^opencode(-go)?\/[\w.-]+$/.test(s));
  if (!models.length) console.error(`listModels: no models listed (cli: ${cli})`);
  return ok(models);
}));

/**
 * `opencode serve` only while it is needed. It is a full OpenCode server (hundreds of MB), and it used to start with
 * the call server and stay up for as long as Rune was open, with or without a call. Now the first use starts it
 * (`warm()` starts it early, when a call page opens), and it stops after `idleMs` with nothing running through it.
 * The process it starts is noted in `pidFile`: when the call server is killed without running its exit handlers
 * (the host's Kill on Windows), the next start finds that one and stops it, but only once it answers with the
 * password noted next to it, so no other program with a recycled pid can be hit.
 * Same methods as the client `startOpenCode` resolves with.
 */
export function lazyOpenCode({ start, idleMs = 10 * 60_000, pidFile = '', now = Date.now, every = Math.min(60_000, idleMs) }) {
  let current = null; // Promise of the api
  let busy = 0;
  let lastUse = now();
  const forget = (api) => { if (pidFile) { try { const j = JSON.parse(readFileSync(pidFile, 'utf8')); if (j.pid === api.pid) rmSync(pidFile, { force: true }); } catch {} } };
  const ensure = () => {
    lastUse = now();
    if (!current) {
      current = start().then((api) => {
        // It holds the server's password, so only this user may read it. `mode` applies to new files only: remove any old one first.
        if (pidFile) { try { rmSync(pidFile, { force: true }); writeFileSync(pidFile, JSON.stringify({ pid: api.pid, base: api.base, password: api.password }), { mode: 0o600 }); } catch {} }
        return api;
      }, (e) => { current = null; throw e; });
    }
    return current;
  };
  const stop = async () => {
    const was = current; current = null;
    if (!was) return;
    try { const api = await was; api.stop(); forget(api); } catch {}
  };
  const timer = setInterval(() => { if (current && busy === 0 && now() - lastUse >= idleMs) stop(); }, every);
  timer.unref?.();
  const use = (name) => async (...args) => {
    busy += 1;
    try { const api = await ensure(); return await api[name](...args); } finally { busy -= 1; lastUse = now(); }
  };
  return {
    run: use('run'),
    createSession: use('createSession'),
    recentMessages: use('recentMessages'),
    generate: use('generate'),
    warm: () => { ensure().catch(() => {}); },
    running: () => current !== null,
    stop,
    close: () => { clearInterval(timer); return stop(); },
  };
}

/** Stops the `opencode serve` a killed call server left behind (see lazyOpenCode). Resolves true when it stopped one. */
export async function reapOrphan(pidFile, { kill = (pid) => process.kill(pid), fetchImpl = fetch } = {}) {
  let j;
  try { j = JSON.parse(readFileSync(pidFile, 'utf8')); } catch { return false; }
  rmSync(pidFile, { force: true });
  if (!j || !Number.isInteger(j.pid) || typeof j.base !== 'string' || typeof j.password !== 'string') return false;
  try {
    const auth = 'Basic ' + Buffer.from('opencode:' + j.password).toString('base64');
    const r = await fetchImpl(j.base + '/api/session', { headers: { authorization: auth }, signal: AbortSignal.timeout(1500) });
    if (!r.ok) return false; // something else holds that port now, or the password no longer matches: leave it
    kill(j.pid);
    return true;
  } catch {
    return false; // nothing answers: it is gone already
  }
}
