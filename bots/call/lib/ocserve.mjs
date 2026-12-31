// Starts a private `opencode serve` (loopback, random password) and wraps the calls we need.
import { spawn, execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { homedir } from 'node:os';
import { childEnv } from './childenv.mjs';
// Where the desktop apps keep their CLI on Windows, under %LOCALAPPDATA%\Programs. The current installers put it in the
// app folder; older ones used its resources folder.
const WINDOWS_CLI = [
  ['OpenCode Rune', 'opencode-cli.exe'],
  ['ai.opencode.desktop', 'opencode-cli.exe'],
  ['ai.opencode.desktop', 'resources', 'opencode-cli.exe'],
];
// The macOS apps carry it inside, in /Applications or the user's own Applications folder.
const MAC_APPS = ['OpenCode.app', 'OpenCode Dev.app', 'OpenCode Beta.app', 'OpenCode (Rune).app'];
/** The OpenCode CLI to run: $OPENCODE_CLI, else a desktop app's own one (Windows, macOS), else `opencode` on PATH. */
export function defaultCli({ env = process.env, platform = process.platform, exists = existsSync, home = homedir() } = {}) {
  const fromEnv = typeof env.OPENCODE_CLI === 'string' ? env.OPENCODE_CLI.trim() : '';
  if (fromEnv) return fromEnv;
  if (platform === 'win32' && env.LOCALAPPDATA) {
    const found = WINDOWS_CLI.map((parts) => path.win32.join(env.LOCALAPPDATA, 'Programs', ...parts)).find((file) => exists(file));
    if (found) return found;
  }
  if (platform === 'darwin') {
    const inside = MAC_APPS.flatMap((app) => ['/Applications', path.posix.join(home, 'Applications')].map((dir) => path.posix.join(dir, app, 'Contents/Resources/opencode-cli')));
    const found = [...inside, path.posix.join(home, '.opencode/bin/opencode')].find((file) => exists(file));
    if (found) return found;
  }
  return 'opencode';
}
/** `onExit` runs once if the server goes away after it had started (not after `stop()`). */
export function startOpenCode({ cli, cwd, port = 4578, agent = 'voice', onExit }) {
  return new Promise((resolve, reject) => {
    const p = spawn(cli, ['serve', '--hostname', '127.0.0.1', '--port', String(port)], { cwd, env: childEnv(), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let buf = '', done = false;
    const timer = setTimeout(() => { if (!done) { p.kill(); reject(new Error(`opencode serve no arrancó (cli: ${cli})`)); } }, 30000);
    const on = (d) => { if (done) return; buf += d; const m = /password (\S+)/.exec(buf); if (m && !done) { done = true; clearTimeout(timer); resolve(api(`http://127.0.0.1:${port}`, m[1], p, agent)); } };
    p.stdout.on('data', on); p.stderr.on('data', on);
    p.on('error', (e) => { clearTimeout(timer); reject(e); });
    const kills = ['SIGINT', 'SIGTERM', 'exit'].map((sig) => [sig, () => { try { p.kill(); } catch {} if (sig !== 'exit') process.exit(0); }]);
    for (const [sig, fn] of kills) process.once(sig, fn);
    p.on('exit', () => {
      for (const [sig, fn] of kills) process.off(sig, fn);
      if (!done) { clearTimeout(timer); reject(new Error(`opencode serve terminó antes de arrancar (cli: ${cli})`)); return; }
      if (!p.killed) onExit?.();
    });
  });
}
/**
 * Keeps an OpenCode server running: `start(onExit)` starts one, `onUp(client)` and `onDown()` follow its life. A server
 * that dies is started again after 1 s, then 2, 4... up to a minute; one that lasted a minute starts the count over.
 * The first start is not retried (a missing CLI stays missing): it rejects, as startOpenCode does.
 */
export async function keepOpenCode({ start, onUp, onDown, baseMs = 1000, maxMs = 60000, maxTries = 10, now = Date.now, wait = (ms) => new Promise((ok) => setTimeout(ok, ms)) }) {
  let stopped = false, current = null, upAt = 0, tries = 0;
  const up = async () => { current = await start(down); upAt = now(); if (stopped) current.stop(); else onUp(current); };
  async function down() {
    if (stopped) return;
    current = null;
    onDown('opencode serve stopped');
    if (now() - upAt >= maxMs) tries = 0;
    while (!stopped && tries < maxTries) {
      await wait(Math.min(maxMs, baseMs * 2 ** tries++));
      if (stopped) return;
      try { await up(); return; } catch (e) { onDown(String(e?.message || e)); }
    }
  }
  await up();
  return { stop: () => { stopped = true; current?.stop(); } };
}
export function api(base, pw, proc, agent) {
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
   * Permission requests nobody can approve by voice are rejected, and reported through `onDenied`. A form (a question,
   * Gmail's list to approve) has no card in a call: it is cancelled at once, never answered, and told to `onForm`.
   * Resolves with the agent's final reply text. `signal` aborts and interrupts the session.
   * With `sessionId` the call already owns a session (created once by `createSession`) and is just prompted,
   * keeping what that creation set; without it a session is created here, as before.
   */
  async function run({ model, agent: ag = agent, directory, text, signal, onDenied, onPermission, onForm, permissions, sessionId, pollMs = 800 }) {
    const id = sessionId ? String(sessionId) : await createSession({ model, agent: ag, directory, permissions });
    const newest = (limit) => get(`/api/session/${id}/message?type=assistant&order=desc&limit=${limit}`, signal);
    // A session that already has turns: its last reply is not the answer to this prompt.
    const before = sessionId ? await newest(1).then((m) => (Array.isArray(m) ? m[0]?.id : undefined), () => undefined) : undefined;
    // Forms that were open before this prompt belong to the chat: only new ones are this run's to cancel. Not knowing
    // which were there, none is touched.
    const formsOf = () => get(`/api/session/${id}/form`, signal).then((f) => (Array.isArray(f) ? f : []));
    const formsSeen = await formsOf().then((f) => new Set(f.map((x) => x?.id)), () => null);
    const stop = () => call(`/api/session/${id}/interrupt`, {}).catch(() => {});
    signal?.addEventListener('abort', stop, { once: true });
    await call(`/api/session/${id}/prompt`, { text }, signal);
    const denied = new Set();
    let waiting = null; let waitDone = true; let idle = 0;
    let waitFailed = false; let lost = 0; let settled = 0; let settledId;
    for (;;) {
      if (signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
      // `wait` does not return while the agent is blocked on a permission, so permissions are polled alongside it.
      if (waitDone) {
        waitDone = false;
        // Without `wait` nothing says when the agent finished (and a failed call returns at once): poll at the usual pace.
        waiting = call(`/api/experimental/session/${id}/wait`, {}, signal).then(() => { waitFailed = false; }, async (e) => { if (signal?.aborted) throw e; waitFailed = true; await sleep(pollMs); }).finally(() => { waitDone = true; });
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
      for (const form of formsSeen ? await formsOf().catch(() => []) : []) {
        if (!form?.id || formsSeen.has(form.id) || (form.state?.status && form.state.status !== 'pending')) continue;
        formsSeen.add(form.id);
        await fetch(`${base}/api/session/${id}/form/${form.id}`, { method: 'DELETE', headers: { authorization: auth }, signal })
          .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); onForm?.(form); })
          .catch((e) => { formsSeen.delete(form.id); if (signal?.aborted) throw e; }); // still open: tried again on the next round
      }
      if (!waitDone) continue; // still running
      const listed = await newest(3).catch(() => null);
      if (waitFailed && listed === null) { if (++lost >= 5) throw new Error('opencode stopped answering'); continue; }
      lost = 0;
      const all = Array.isArray(listed) ? listed : [];
      const old = before === undefined ? -1 : all.findIndex((m) => m?.id === before);
      const msgs = old < 0 ? all : all.slice(0, old);
      const last = msgs[0] || null;
      if (waitFailed) { // a finished step may not be the last one: accept it once it has stayed the newest for a while
        if (!last?.time?.completed || pending.length) { settled = 0; continue; }
        if (settledId !== last.id) { settledId = last.id; settled = 0; }
        if (++settled < 4) continue;
      }
      if (last?.error && !pending.length) throw new Error(String(last.error.message || last.error.type || 'the step failed'));
      if (last && last.time?.completed && !pending.length) { const out = textOf(last) || textOf(msgs.find((m) => textOf(m))); if (out) return out; }
      if (before !== undefined && !last) await sleep(pollMs); // the turn may not have started yet
      if (++idle > 6 && (last?.time?.completed || (before !== undefined && !last))) return textOf(last); // the agent is idle and has nothing more to say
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
    stop: () => proc.kill(),
  };
}
export const listModels = (cli) => new Promise((ok) => execFile(cli, ['models'], { env: childEnv(), windowsHide: true, timeout: 20000 }, (e, out) => {
  if (e) { console.error(`listModels: failed to list models (cli: ${cli}): ${String(e.message || e).replace(/\s+/g, ' ')}`); return ok([]); }
  const models = String(out || '').split(/\r?\n/).map((s) => s.trim()).filter((s) => /^opencode(-go)?\/[\w.-]+$/.test(s));
  if (!models.length) console.error(`listModels: no models listed (cli: ${cli})`);
  return ok(models);
}));
