// The real rune-bots, read from Rune's own OpenCode database.
// %APPDATA%\rune-opencode\opencode.sqlite is opened read-only; only if that fails is it copied (with its -wal)
// to a throwaway directory and the copy opened instead. Rune's rows are never modified.
// Fallback: the frontmatter of %USERPROFILE%\.config\opencode\agents\bot-*.md.
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url); // node:sqlite is Node 22+, loaded only when needed

/** Rune's data directory. RUNE_OPENCODE_DIR overrides it (tests point it at their own temp copy). */
export function runeDataDir(env = process.env) {
  if (env.RUNE_OPENCODE_DIR) return env.RUNE_OPENCODE_DIR;
  if (env.APPDATA) return path.join(env.APPDATA, 'rune-opencode');
  if (process.platform === 'darwin') return path.join(homedir(), 'Library', 'Application Support', 'rune-opencode');
  return path.join(env.XDG_DATA_HOME || path.join(homedir(), '.local', 'share'), 'rune-opencode');
}

/** Where OpenCode keeps `bot-*.md` agents, used when Rune's database can't be read. */
export function runeAgentsDir() {
  return path.join(homedir(), '.config', 'opencode', 'agents');
}

const text = (v, max = 400) => {
  if (typeof v === 'number' && Number.isFinite(v)) v = String(v);
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
};

/** Whitelist: these eight fields and nothing else (never directory, sessionId, instructions, memories). */
function shape(id, rec) {
  return {
    id,
    name: text(rec.name) || id,
    description: text(rec.description),
    avatarId: text(rec.avatarId, 40) || 'cat',
    material: text(rec.material, 40) || 'solid',
    color: text(rec.color, 32),
    model: text(rec.model, 120),
    pinned: rec.pinned === true,
  };
}

const pinnedFirst = (a, b) => Number(b.pinned) - Number(a.pinned);

const SELECT_BOTS = "SELECT value FROM state WHERE name = 'plugin.bots' AND key = 'bots'";

function queryBots(file) {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const row = db.prepare(SELECT_BOTS).get();
    return row?.value ? JSON.parse(String(row.value)) : {};
  } finally {
    db.close();
  }
}

// OpenCode's database holds every session and message (it can weigh hundreds of MB), and we need one row of it.
// The live file is opened read-only, which SQLite allows next to Rune's own connection in WAL mode; only if that
// fails is it copied (with its -wal) to a throwaway directory, as before.
function readRaw(dbDir) {
  const src = path.join(dbDir, 'opencode.sqlite');
  if (!existsSync(src)) throw new Error(`no rune database at ${src}`);
  try {
    return queryBots(src);
  } catch {
    return readCopy(src);
  }
}

function readCopy(src) {
  const tmp = mkdtempSync(path.join(tmpdir(), 'rune-call-bots-'));
  try {
    const copy = path.join(tmp, 'opencode.sqlite');
    copyFileSync(src, copy);
    if (existsSync(src + '-wal')) copyFileSync(src + '-wal', copy + '-wal'); // rows not checkpointed yet
    return queryBots(copy);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

function normalize(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [];
  const bots = [];
  for (const [key, rec] of Object.entries(raw)) {
    if (!rec || typeof rec !== 'object' || Array.isArray(rec)) continue;
    const id = text(rec.id, 120) || text(key, 120);
    if (id) bots.push(shape(id, rec));
  }
  return bots.sort(pinnedFirst);
}

const nameFromId = (id) =>
  id.replace(/^bot-/i, '').split(/[-_.\s]+/).filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1)).join(' ') || id;

function frontmatter(md) {
  const fm = {};
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(md);
  if (!m) return fm;
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z_][A-Za-z0-9_-]*)\s*:\s*(.*)$/.exec(line); // top-level scalars only
    if (kv && kv[2].trim()) fm[kv[1]] = kv[2].trim().replace(/^(["'])(.*)\1$/, '$2').trim();
  }
  return fm;
}

function fromAgents(agentsDir) {
  if (!existsSync(agentsDir)) return [];
  const bots = [];
  for (const file of readdirSync(agentsDir).sort()) {
    if (!/^bot-.+\.md$/i.test(file)) continue;
    let fm;
    try { fm = frontmatter(readFileSync(path.join(agentsDir, file), 'utf8')); } catch { continue; }
    const id = file.slice(0, -3);
    bots.push(shape(id, {
      name: nameFromId(id), description: fm.description, color: fm.color, model: fm.model,
      avatarId: 'cat', material: 'fuzzy', pinned: false,
    }));
  }
  return bots.sort(pinnedFirst);
}

/**
 * SERVER-SIDE ONLY (never sent to the page): how to run a bot as the real OpenCode agent: its id is the agent name,
 * `directory` is its workspace and `permission` is Rune's mode for it ("full" or "ask").
 * Answered from the snapshot `loadRuneBots` took when the call page opened: a call never reads the database.
 * @returns {{agent:string, directory:string, permission:string, sessionId:string} | null}
 */
export function runeBotRuntime(id, o = {}) {
  const raw = snapshot(o).raw;
  const rec = Object.hasOwn(raw || {}, id) ? raw[id] : Object.values(raw || {}).find((r) => r && r.id === id);
  if (!rec || typeof rec !== 'object') return null;
  const directory = typeof rec.directory === 'string' && path.isAbsolute(rec.directory) ? rec.directory : '';
  const sessionId = typeof rec.sessionId === 'string' && rec.sessionId.trim() !== '' ? rec.sessionId.trim() : '';
  return { agent: id, directory, permission: rec.permission === 'full' ? 'full' : 'ask', sessionId };
}

// The bots are read ONCE, when a call page opens (GET /api/runebots asks with `fresh`), and that snapshot serves
// the whole call: a bot does not change while you talk to it. Nothing polls the database.
const snapshots = new Map(); // "<dbDir>|<agentsDir>" -> { raw, bots }
function snapshot(o = {}) {
  const dbDir = o.dbDir || runeDataDir();
  const agentsDir = o.agentsDir || runeAgentsDir();
  const key = `${path.resolve(dbDir)}|${path.resolve(agentsDir)}`;
  const hit = snapshots.get(key);
  if (hit && !o.fresh) return hit;
  let raw = {}, bots = [];
  try { raw = readRaw(dbDir); bots = normalize(raw); } catch { raw = {}; bots = []; }
  if (!bots.length) { try { bots = fromAgents(agentsDir); } catch { bots = []; } }
  const snap = { raw, bots };
  snapshots.set(key, snap);
  return snap;
}

/**
 * Real rune-bots, pinned first, whitelisted fields only, from the current snapshot (`fresh` reads the database again).
 * @param {{dbDir?:string, agentsDir?:string, fresh?:boolean}} [o]
 * @returns {Array<{id:string, name:string, description:string, avatarId:string, material:string, color:string, model:string, pinned:boolean}>}
 */
export function loadRuneBots(o = {}) {
  return snapshot(o).bots;
}
