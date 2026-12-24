// OpenCode bridge: Fish webhook tools -> `opencode run` in allowlisted project dirs. Zero dependencies.
// Only /fish/tools/* is served here. This is the ONLY port that should ever be tunnelled.
import http from 'node:http';
import { spawn } from 'node:child_process';
import { timingSafeEqual, createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { childEnv } from './childenv.mjs';
import { readBody } from './body.mjs';

const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;
const sha = (s) => createHash('sha256').update(String(s)).digest();
export const speakable = (t, max = 600) => {
  const s = String(t).replace(ANSI, '').replace(/```[\s\S]*?```/g, ' (código omitido) ').replace(/[*_`#>|]/g, '').replace(/\s+/g, ' ').trim();
  return s.length > max ? '…' + s.slice(-max) : s;
};

/** Default runner: spawns the OpenCode CLI (stdin ignored, or `run` hangs). Returns { code, out }. */
export function cliRunner({ cli, timeoutMs = 280000 }) {
  return ({ dir, agent, model, task }) => new Promise((resolve) => {
    const args = ['run']; if (agent) args.push('--agent', agent); if (model) args.push('-m', model); args.push('--', task);
    const p = spawn(cli, args, { cwd: dir, env: childEnv(), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let out = ''; const add = (d) => { out += d; if (out.length > 2e5) out = out.slice(-1e5); };
    p.stdout.on('data', add); p.stderr.on('data', add);
    const timer = setTimeout(() => { p.kill(); out += '\n[timeout]'; }, timeoutMs);
    p.on('error', (e) => { clearTimeout(timer); resolve({ code: -1, out: `${cli}: ${String(e.message)}` }); });
    p.on('close', (code) => { clearTimeout(timer); resolve({ code, out }); });
  });
}

/**
 * @param {{token:string, projects:Record<string,{dir:string,agent?:string,model?:string}>, run:Function, maxParallel?:number, storeFile?:string}} o
 */
export function createBridge({ token, projects, run, maxParallel = 2, storeFile }) {
  if (!token || token.length < 16) throw new Error('BRIDGE_TOOL_TOKEN must be at least 16 characters');
  const jobs = new Map(); let seq = 0, running = 0;
  if (storeFile && existsSync(storeFile)) try {
    for (const j of JSON.parse(readFileSync(storeFile, 'utf8'))) { if (j.status === 'running') { j.status = 'failed'; j.summary = 'El puente se reinició durante la tarea.'; } jobs.set(j.task_ref, j); seq = Math.max(seq, Number(j.task_ref) || 0); }
  } catch {}
  const save = () => { if (storeFile) try { writeFileSync(storeFile, JSON.stringify([...jobs.values()].slice(-100))); } catch {} };
  const authed = (req) => { const m = /^Bearer (.+)$/.exec(req.headers.authorization || ''); return !!m && timingSafeEqual(sha(m[1]), sha(token)); };
  const json = (res, code, o) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
  const body = async (req) => { const raw = await readBody(req, 2e4); try { return JSON.parse(raw || '{}'); } catch { return null; } };

  async function start({ task, project_key, fish_session_id }) {
    const proj = Object.hasOwn(projects, String(project_key)) ? projects[project_key] : null;
    if (!proj || typeof proj.dir !== 'string') return { code: 400, body: { status: 'rejected', summary: `Proyecto no permitido. Opciones: ${Object.keys(projects).join(', ')}.` } };
    if (typeof task !== 'string' || !task.trim() || task.length > 2000) return { code: 400, body: { status: 'rejected', summary: 'Tarea vacía o demasiado larga.' } };
    if (running >= maxParallel) return { code: 429, body: { status: 'busy', summary: 'Ya hay tareas en curso. Espera a que termine alguna.' } };
    const ref = String(++seq); running++;
    const job = { task_ref: ref, project_key, task: task.trim(), fish_session_id: fish_session_id || null, status: 'running', summary: '', started: Date.now() };
    jobs.set(ref, job); save();
    run({ dir: proj.dir, agent: proj.agent, model: proj.model, task: job.task })
      .then(({ code, out }) => { job.status = code === 0 ? 'done' : 'failed'; job.summary = speakable(out) || (code === 0 ? 'Listo, sin salida de texto.' : 'Falló sin mensaje.'); })
      .catch((e) => { job.status = 'failed'; job.summary = speakable(e.message); })
      .finally(() => { running--; job.finished = Date.now(); save(); });
    return { code: 200, body: { task_ref: ref, status: 'running', summary: `Tarea ${ref} iniciada en ${project_key}.` } };
  }
  function status({ task_ref }) {
    const j = jobs.get(String(task_ref));
    if (!j) return { code: 404, body: { status: 'unknown', summary: 'No conozco esa tarea.' } };
    return { code: 200, body: { task_ref: j.task_ref, status: j.status, summary: j.status === 'running' ? `La tarea ${j.task_ref} sigue en curso.` : j.summary } };
  }
  const handler = async (req, res) => {
    try {
      if (req.method !== 'POST' || !authed(req)) return json(res, 401, { error: 'unauthorized' });
      const b = await body(req); if (!b) return json(res, 400, { error: 'bad json' });
      const r = req.url === '/fish/tools/run_opencode_task' ? await start(b) : req.url === '/fish/tools/opencode_status' ? status(b) : null;
      if (!r) return json(res, 404, { error: 'not found' });
      json(res, r.code, r.body);
    } catch (e) { json(res, e?.status === 413 ? 413 : 500, { error: e?.status === 413 ? 'too large' : 'internal' }); }
  };
  return { handler, jobs, server: () => http.createServer(handler) };
}
