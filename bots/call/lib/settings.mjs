// Per-bot call settings + call options (callsettings.json) and the provider keys in .env.
// Keys are only ever written here: nothing in this module returns, logs or echoes a key value.
import { readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';

export const KEY_NAMES = ['FISH_API_KEY', 'FISH_AGENT_ID', 'OPENAI_API_KEY', 'ELEVENLABS_API_KEY', 'ELEVENLABS_AGENT_ID', 'XAI_API_KEY'];
export const PROVIDERS = ['fish', 'fish-realtime', 'opencode-local', 'opencode', 'openai', 'elevenlabs', 'grok'];
export const DEFAULT_OPTIONS = Object.freeze({ closeOnHangup: true, autoDial: true, captions: true, openChat: false });
const BOT_ID = /^[\w.-]{1,80}$/;
const MODEL = /^[\w.\/:@-]{0,200}$/;

function writeAtomic(file, text) {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, text, { mode: 0o600 }); // it may hold provider keys
  renameSync(tmp, file);
}

function cleanOptions(raw, base = DEFAULT_OPTIONS) {
  const out = { ...base };
  if (raw && typeof raw === 'object') for (const k of Object.keys(DEFAULT_OPTIONS)) if (typeof raw[k] === 'boolean') out[k] = raw[k];
  return out;
}

// One bot's entry, merged over what was stored. Unknown or malformed fields are dropped; a known voice decides the language.
function cleanBot(raw, base, voices) {
  const out = { provider: 'fish', model: '', voiceModel: '', voiceId: '', lang: '', instructions: '', ...base };
  if (!raw || typeof raw !== 'object') return out;
  if (PROVIDERS.includes(raw.provider)) out.provider = raw.provider;
  if (typeof raw.model === 'string' && MODEL.test(raw.model)) out.model = raw.model;
  if (typeof raw.voiceModel === 'string' && MODEL.test(raw.voiceModel)) out.voiceModel = raw.voiceModel;
  if (raw.lang === 'es' || raw.lang === 'en' || raw.lang === '') out.lang = raw.lang;
  if (typeof raw.voiceId === 'string' && (raw.voiceId === '' || raw.voiceId === 'openai-luciernaga' || voices.some((v) => v.id === raw.voiceId))) out.voiceId = raw.voiceId;
  if (raw.voiceId === 'openai-luciernaga') out.lang = 'es'; // GPT-Live voice: Mexican Spanish
  if (typeof raw.instructions === 'string') out.instructions = raw.instructions.slice(0, 2000);
  const voice = voices.find((v) => v.id === out.voiceId);
  if (voice) out.lang = voice.lang;
  return out;
}

// What is on disk before a save. A file that cannot be read now is not an empty one: saving over it would erase every
// bot's settings, so the save fails instead. One that is not JSON is kept aside, or nothing could be saved again.
function rawForSave(file) {
  let text;
  try { text = readFileSync(file, 'utf8'); } catch (e) { if (e?.code === 'ENOENT') return {}; throw e; }
  try { return JSON.parse(text) ?? {}; } catch { renameSync(file, `${file}.corrupt`); return {}; }
}

export function loadSettings(file, voices) {
  let raw = {};
  try { if (existsSync(file)) raw = JSON.parse(readFileSync(file, 'utf8')) ?? {}; } catch { raw = {}; }
  return shape(raw, voices);
}
function shape(raw, voices) {
  const bots = {};
  if (raw.bots && typeof raw.bots === 'object') for (const [id, b] of Object.entries(raw.bots)) if (BOT_ID.test(id)) bots[id] = cleanBot(b, {}, voices);
  return { options: cleanOptions(raw.options), bots };
}

// patch: { options?: {...}, bots?: { [id]: {...partial} | null } }. null resets that bot to the page defaults.
export function saveSettings(file, patch, voices) {
  const cur = shape(rawForSave(file), voices);
  if (patch && typeof patch === 'object') {
    if (patch.options) cur.options = cleanOptions(patch.options, cur.options);
    if (patch.bots && typeof patch.bots === 'object') for (const [id, b] of Object.entries(patch.bots)) {
      if (!BOT_ID.test(id)) continue;
      if (b === null) delete cur.bots[id];
      else cur.bots[id] = cleanBot(b, cur.bots[id], voices);
    }
  }
  writeAtomic(file, JSON.stringify(cur, null, 2) + '\n');
  return cur;
}

export const keyStatus = () => Object.fromEntries(KEY_NAMES.map((k) => [k, !!process.env[k]]));

// Validates { NAME: value | '' | null }: '' and null clear. Returns the normalized map, or null when anything is off.
export function parseKeys(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const out = {};
  for (const [k, v] of Object.entries(body)) {
    if (!KEY_NAMES.includes(k)) return null;
    if (v === null || v === '') out[k] = null;
    else if (typeof v === 'string' && /^[\x21-\x7e]{1,500}$/.test(v.trim())) out[k] = v.trim();
    else return null;
  }
  return Object.keys(out).length ? out : null;
}

// Merges the keys into the .env file: matching lines are rewritten in place (a clear leaves `NAME=`), missing ones are
// appended, every other line and comment stays as it was. Then process.env follows, so the server can reload.
export function writeKeys(file, keys) {
  const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text === '' ? [] : text.split(/\r?\n/);
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  const done = new Set();
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^\s*([A-Z_]+)\s*=/);
    if (m && Object.hasOwn(keys, m[1])) { lines[i] = `${m[1]}=${keys[m[1]] ?? ''}`; done.add(m[1]); }
  }
  for (const [k, v] of Object.entries(keys)) if (!done.has(k)) lines.push(`${k}=${v ?? ''}`);
  writeAtomic(file, lines.join(eol) + eol);
  for (const [k, v] of Object.entries(keys)) { if (v == null) delete process.env[k]; else process.env[k] = v; }
}
