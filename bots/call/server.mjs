import { tmpdir as __td } from 'node:os';
import { createLogger } from './lib/log.mjs';
const __lg = createLogger(__td() + '/rune-call-server.log');
process.on('uncaughtException', (e) => { __lg('uncaught ' + (e && e.stack || e)); process.exit(1); });
process.on('unhandledRejection', (e) => __lg('rejection ' + (e && e.stack || e)));
// rune-call web: loopback companion + call UI. Zero dependencies (Node 20+).
import http from 'node:http';
import { readFileSync, existsSync, statSync, writeFileSync, appendFileSync, unlinkSync, mkdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { homedir, tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { openAppWindow } from './lib/appwindow.mjs';
import { loadConfig, envPath } from './lib/config.mjs';
import { migrateCallData } from './lib/migrate.mjs';
import { loadSettings, saveSettings, keyStatus, parseKeys, writeKeys } from './lib/settings.mjs';
import { fishClient } from './lib/fish.mjs';
import { createBridge, cliRunner } from './lib/bridge.mjs';
import { startOpenCode, keepOpenCode, listModels, defaultCli } from './lib/ocserve.mjs';
import { childEnv } from './lib/childenv.mjs';
import { readBody } from './lib/body.mjs';
import { createInterface } from 'node:readline';
import { createFeed, createParts, eventLine, botsFromLine } from './lib/feeds.mjs';
import { createLlm } from './lib/llm.mjs';
import { createThink, createAnswers } from './lib/think.mjs';
import { cardInstructions } from './lib/cardprompt.mjs';
import { loadRuneBots, runeBotRuntime, setRuneBots } from './lib/runebots.mjs';
import { buildPersona, cleanInstructions, loadBotMemory } from './lib/persona.mjs';
import { openaiClient, openaiVoices, buildSession, buildLiveSession, OPENAI_VOICES } from './lib/openai.mjs';
import { elevenClient, elevenVoices, buildOverrides, ELEVEN_VOICES } from './lib/elevenlabs.mjs';
import { grokClient, grokVoices, buildGrokSession } from './lib/grok.mjs';
import { buildFishRealtimeSession, openFishRealtime, FISH_REALTIME_MODEL, FISH_REALTIME_RATE } from './lib/fish-realtime.mjs';
import { attachFishRealtimeRelay } from './lib/fish-realtime-relay.mjs';
import { randomUUID, randomBytes, timingSafeEqual } from 'node:crypto';
import { realpathSync } from 'node:fs';
// The plugin folder is a junction/symlink in Rune's data dir: compare real paths or the server believes it was imported.
const isMain = (() => { try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return process.argv[1] === fileURLToPath(import.meta.url); } })();
const dir = path.dirname(fileURLToPath(import.meta.url));
// Runtime files come from the plugin folder; everything the user saves (.env, call settings, projects, jobs) lives in
// the plugin's data folder (RUNE_CALL_DATA_DIR), outside a package folder that is replaced on every update. Standalone
// runs without the variable keep the old layout next to server.mjs.
const dataDir = process.env.RUNE_CALL_DATA_DIR || dir;
if (dataDir !== dir) {
  try {
    mkdirSync(dataDir, { recursive: true });
  } catch (e) {
    console.error('call data folder: ' + ((e && e.code) || 'error'));
  }
  // Earlier versions kept .env and settings inside the call folder. On first run with a data folder, copy the files
  // that are not there yet from the old call folder and from the old manual install (<data>/rune-opencode/plugins/bots/call).
  migrateCallData({
    dataDir,
    legacyDirs: [dir, path.join(path.dirname(path.dirname(dataDir)), 'plugins', 'bots', 'call')],
    log: (line) => { __lg(line); console.error(line); },
  });
}
const pub = path.join(dir, 'public');
// The app picks this port for the server it starts. Read before .env joins: only a server the app started has it, and
// /api/health repeats it, so a window can tell its own server from another window's on the same address.
const servePort = Number(process.env.OPENCODE_SERVE_PORT) || 0;
const cfg = loadConfig(dataDir, dir);
__lg('boot port=' + (process.env.PORT || cfg.port) + ' token=' + (process.env.BRIDGE_TOOL_TOKEN || '').length);
// No exit without a Fish key: the server must run so Rune's Settings can save the keys it is missing.
if (!cfg.key) console.error('FISH_API_KEY is not set: Fish calls are off until a key is saved (Settings › Bots or .env)');
let fish = fishClient(cfg);
const settingsFile = process.env.RUNE_CALL_SETTINGS_FILE || path.join(dataDir, 'callsettings.json');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
const send = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
const readJson = async (req, limit = 1e5) => { const b = await readBody(req, limit); try { return JSON.parse(b || '{}') ?? {}; } catch { return {}; } };
// The page only runs code from this folder. Worklets come as blobs the voice SDK builds itself; the voice services are reached over https/wss at addresses their APIs hand out per call.
const CSP = [
  "default-src 'self'", "script-src 'self' blob:", "worker-src 'self' blob:", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:", "font-src 'self'", "media-src 'self' blob: data: https:",
  "connect-src 'self' https: wss: ws://127.0.0.1:* ws://localhost:*",
  "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'self'",
].join('; ');
const agentFor = (botId) => { const b = cfg.bots.find((x) => x.id === botId) || cfg.bots[0]; return b.agentId || cfg.defaultAgent; };
let llmModels = [], defaultModel = process.env.LLM_DEFAULT_MODEL || 'opencode-go/deepseek-v4.1-flash';
const liveAnswers = createFeed(100); // think_with_opencode answers pushed live so the plugin can deliver them to the bot's real Rune chat
const answers = (() => {
  const store = createAnswers();
  const origAdd = store.add;
  store.add = (sid, item) => {
    const saved = origAdd(sid, item);
    if (saved && !saved.failed && saved.kind !== 'call-summary' && !saved.inPersistentSession && typeof saved.text === 'string' && saved.text.trim() !== '') {
      liveAnswers.push({
        botId: store.bot(sid) || '',
        by: saved.by || '',
        model: saved.model || '',
        question: saved.question || '',
        text: saved.text,
        summary: saved.summary || '',
        at: Date.now(),
      });
      announce();
    }
    return saved;
  };
  return store;
})(); // long answers written by the OpenCode model, shown in the page chat AND mirrored live to Rune chat
const openaiBase = process.env.OPENAI_API_BASE || 'https://api.openai.com'; // tests point this at a fake API
let openai = process.env.OPENAI_API_KEY ? openaiClient({ key: process.env.OPENAI_API_KEY, base: openaiBase }) : null; // OpenAI Realtime / GPT-Live provider (optional)
const elevenBase = process.env.ELEVENLABS_API_BASE || 'https://api.elevenlabs.io'; // tests point this at a fake API
let eleven = process.env.ELEVENLABS_API_KEY && process.env.ELEVENLABS_AGENT_ID ? elevenClient({ key: process.env.ELEVENLABS_API_KEY, base: elevenBase }) : null; // ElevenLabs Agents provider (optional)
const grokBase = process.env.XAI_API_BASE || 'https://api.x.ai'; // tests point this at a fake API
let grok = process.env.XAI_API_KEY ? grokClient({ key: process.env.XAI_API_KEY, api: grokBase }) : null; // xAI Grok Voice Agent provider (optional)
// Keys saved from Settings are applied in-process (no restart, so a live call survives): rebuild every client from process.env.
let fishApiBlockedUntil = 0; // skip redundant Fish ASR/TTS calls for 10 min after a 402 insufficient-credit response
function applyKeys() {
  cfg.key = process.env.FISH_API_KEY; cfg.defaultAgent = process.env.FISH_AGENT_ID;
  fish = fishClient(cfg);
  fishApiBlockedUntil = 0;
  openai = process.env.OPENAI_API_KEY ? openaiClient({ key: process.env.OPENAI_API_KEY, base: openaiBase }) : null;
  eleven = process.env.ELEVENLABS_API_KEY && process.env.ELEVENLABS_AGENT_ID ? elevenClient({ key: process.env.ELEVENLABS_API_KEY, base: elevenBase }) : null;
  grok = process.env.XAI_API_KEY ? grokClient({ key: process.env.XAI_API_KEY, api: grokBase }) : null;
  promptCache.clear(); sampleCache.clear(); elevenSampleCache.clear();
}
const openaiCalls = new Map(); // our session id -> OpenAI call id (for hangup)
const directSessions = new Map(); // our session id -> { runeBotId, botName, voiceId, lang, model, voiceModel, instructions }
const realtimeSessions = new Map(); // fr_... id -> pending browser relay token + Fish Realtime session (single use)
const REALTIME_SESSION_TTL = 2 * 60_000; // a relay token must be used within 2 min of POST /api/fish-realtime/session
let bridgeUp = false; // the tunnel port is listening
let thinkApi = null; // set when the bridge starts: provider-neutral think tool
let oc = null; // OpenCode serve client, set when the bridge starts
async function personaForCall(bot, lang, instructions, agentPromptText) {
  const memory = loadBotMemory(bot?.id);
  let recentChat = [];
  try {
    const rt = bot?.id ? runeBotRuntime(bot.id) : null;
    if (rt?.sessionId && typeof oc?.recentMessages === 'function') {
      let timer;
      recentChat = await Promise.race([
        oc.recentMessages(rt.sessionId, 8).catch(() => []),
        new Promise((ok) => { timer = setTimeout(() => ok([]), 2000); }),
      ]).finally(() => clearTimeout(timer));
      if (!Array.isArray(recentChat)) recentChat = [];
    }
  } catch {
    recentChat = [];
  }
  return buildPersona(bot, lang, cleanInstructions(instructions), agentPromptText, { memory, recentChat });
}
// Why the tools through the tunnel are off, if they are: /api/health tells the page (missing token, EADDRINUSE...).
const bridgeStatus = { ok: false, error: process.env.BRIDGE_TOOL_TOKEN ? 'the bridge is not running' : 'BRIDGE_TOOL_TOKEN is not set' };
const thinkReady = () => typeof thinkApi?.handler === 'function';
const live = new Set(); // sessions started here, so /api/end can't touch foreign ids
const ended = new Map(); // sessions that hung up here: their chat (incl. the call summary) stays readable for a while
let endsCount = 0; // hang-ups so far, in /api/health: the plugin closes the call tab when it grows
let settingsCount = 0; // saves of the call options, from the page or from Settings
let lastBot = ''; // whose call the newest hang-up or close was: the plugin closes that bot's tab
const botIdOf = (v) => (typeof v === 'string' && /^(?!\.{1,2}$)[\w.-]{1,120}$/.test(v) ? v : '');
// The plugin half reads these lines from our stdout (lib/feeds.mjs).
function announce() {
  if (isMain) process.stdout.write(eventLine({ ends: endsCount, closes: closeCount, callLogs: callLogs.last, liveAnswers: liveAnswers.last, settings: settingsCount, bot: lastBot }));
}
let closeCount = 0; // explicit close button presses, in /api/health: always closes the call tab immediately
const callLogs = createFeed(50); // completed call transcripts posted by the page so the plugin can deliver them into the bot's Rune chat
// Files the transcript of a finished call and queues it for the bot's chat.
function recordCall(body) {
  const raw = Array.isArray(body.transcript) ? body.transcript : [];
  const transcript = raw
    .filter((item) => item && typeof item.text === 'string' && item.text.trim() !== '')
    .slice(0, 300)
    .map((item) => ({ who: item.who === 'you' ? 'you' : 'agent', text: item.text.trim().slice(0, 2000) }));
  const entry = {
    botId: typeof body.botId === 'string' ? body.botId.slice(0, 120) : '',
    botName: typeof body.botName === 'string' ? body.botName.slice(0, 120) : '',
    provider: typeof body.provider === 'string' ? body.provider.slice(0, 40) : '',
    durationSec: typeof body.durationSec === 'number' && body.durationSec >= 0 ? Math.round(body.durationSec) : 0,
    endedAt: Date.now(),
    transcript,
    transcriptFile: '',
    cardFile: '',
  };
  // Save verbatim transcript under ~/.config/opencode/bots/<botId>/calls/ (same home as MEMORY.md)
  // so the chat prompt stays a single clean line instead of dumping a raw transcript wall.
  if (entry.botId && /^(?!\.{1,2}$)[\w.-]{1,80}$/.test(entry.botId) && transcript.length > 0) {
    try {
      const callsDir = path.join(homedir(), '.config', 'opencode', 'bots', entry.botId, 'calls');
      mkdirSync(callsDir, { recursive: true });
      const stamp = new Date(entry.endedAt).toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const file = path.join(callsDir, `${stamp}.md`);
      const md = [
        `# Voice call (${entry.durationSec}s · ${entry.provider || 'voice'})`,
        '',
        ...transcript.map((item) => `- **${item.who === 'you' ? 'You' : (entry.botName || entry.botId)}**: ${item.text}`),
        '',
      ].join('\n');
      writeFileSync(file, md, 'utf8');
      entry.transcriptFile = file;
      // The card instructions go in a file too: the chat shows the prompt's text as is, so it stays one line.
      const card = path.join(callsDir, `${stamp}.card.md`);
      writeFileSync(card, cardInstructions(entry), 'utf8');
      entry.cardFile = card;
    } catch { /* best effort */ }
  }
  const saved = callLogs.push(entry);
  announce();
  return saved;
}
const callParts = createParts({ onReady: recordCall });
// Curated voices (voices.json): the only voice ids a page may ask for. Fish accepts voice_id/language as per-session overrides.
const voices = JSON.parse(readFileSync(path.join(dir, 'voices.json'), 'utf8'));
// Voice/TTS models a page may pick per provider. Anything outside these lists is ignored, never forwarded upstream.
const VOICE_MODELS = Object.freeze({
  fish: ['drama-3', 's3-pro', 's2-pro', 's1', 'speech-1.6'],
  elevenlabs: ['eleven_v4_turbo', 'eleven_v4', 'eleven_v3_conversational', 'eleven_flash_v2_5', 'eleven_turbo_v2_5', 'eleven_multilingual_v2'],
  openai: ['gpt-live-1.1', 'gpt-live-1', 'gpt-realtime-2.1', 'gpt-realtime-2.1-mini', 'gpt-realtime-1.5', 'gpt-realtime-mini'],
  grok: ['grok-voice-latest', 'grok-voice-3.0'],
  'fish-realtime': ['realtime-1-mini'],
});
const allowedVoiceModel = (provider, v) => (typeof v === 'string' && Array.isArray(VOICE_MODELS[provider]) && VOICE_MODELS[provider].includes(v) ? v : '');
const promptCache = new Map(); // agentId -> { at, text }: the agent's own system prompt (shared rules + think tool)
async function agentPrompt(id) {
  const hit = promptCache.get(id); if (hit && Date.now() - hit.at < 60_000) return hit.text;
  const r = await fish.agentConfig(id);
  const text = r.ok && typeof r.data?.prompt?.system_prompt === 'string' ? r.data.prompt.system_prompt : '';
  promptCache.set(id, { at: Date.now(), text }); return text;
}
const elevenSampleCache = new Map();
async function elevenSample(id) { // preview_url of the premade ElevenLabs voice mapped to our voice id
  const vid = ELEVEN_VOICES[id]; if (!vid || !process.env.ELEVENLABS_API_KEY) return '';
  if (elevenSampleCache.has(vid)) return elevenSampleCache.get(vid);
  const r = await fetch(`${elevenBase}/v1/voices/${vid}`, { headers: { 'xi-api-key': process.env.ELEVENLABS_API_KEY } }).catch(() => null);
  const j = r?.ok ? await r.json().catch(() => ({})) : {};
  const u = typeof j.preview_url === 'string' && /^https:\/\//.test(j.preview_url) ? j.preview_url : '';
  if (u) elevenSampleCache.set(vid, u);
  return u;
}
const sampleCache = new Map();
async function voiceSample(id) { // public preview audio of a library voice; cached
  if (sampleCache.has(id)) return sampleCache.get(id);
  const r = await fetch(`${cfg.api}/model/${id}`, { headers: { authorization: `Bearer ${cfg.key}` } }).catch(() => null);
  const j = r?.ok ? await r.json().catch(() => ({})) : {};
  const url = (j.samples || []).map((s) => s.audio).find((u) => typeof u === 'string' && /^https:\/\//.test(u)) || '';
  if (url) sampleCache.set(id, url);
  return url;
}

// "Try voice" in Rune's Settings: Rune plugins have no audio API, so the server fetches the sample and plays it on
// this computer. Only one preview plays at a time; a newer request replaces the one before. The player and the
// download are injectable (tests never play audio).
const OPENAI_SAMPLE = { es: 'Hola, así sueno en una llamada.', en: 'Hi, this is how I sound on a call.' };
// Paths go in through the environment, never into the command text: nothing the caller sends reaches the script.
const PREVIEW_PS = [
  'Add-Type -AssemblyName PresentationCore',
  '$p = New-Object System.Windows.Media.MediaPlayer',
  '$p.Open([Uri]$env:RUNE_PREVIEW_FILE)',
  '$t = 0; while (-not $p.NaturalDuration.HasTimeSpan -and $t -lt 50) { Start-Sleep -Milliseconds 100; $t++ }',
  '$p.Play()',
  '$d = 15; if ($p.NaturalDuration.HasTimeSpan) { $d = [Math]::Min($p.NaturalDuration.TimeSpan.TotalSeconds, 30) }',
  'Start-Sleep -Milliseconds ([int](($d + 0.4) * 1000))',
  '$p.Stop(); $p.Close()',
].join('; ');
async function defaultDownload({ url, method = 'GET', headers = {}, body }) {
  const r = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const buf = Buffer.from(await r.arrayBuffer());
  if (!buf.length || buf.length > 8 * 1024 * 1024) throw new Error('bad audio size');
  return buf;
}
function defaultPlay(file) { // resolves with a stop() once the player has started; the temp file is removed on exit
  if (process.platform !== 'win32' && process.platform !== 'darwin') throw new Error('voice preview plays on Windows and macOS only');
  const env = childEnv({ RUNE_PREVIEW_FILE: file });
  const child = process.platform === 'darwin' ? spawn('/usr/bin/afplay', ['-t', '30', file], { env, stdio: 'ignore' }) : spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-Command', PREVIEW_PS], { env, windowsHide: true, stdio: 'ignore' });
  const done = new Promise((ok) => { child.on('exit', ok); child.on('error', ok); });
  return { done, stop: () => { try { child.kill(); } catch {} } };
}
const preview = { download: defaultDownload, play: defaultPlay, current: null, seq: 0 };
process.on('exit', () => { stopPreview(); if (preview.file) { try { unlinkSync(preview.file); } catch {} } }); // no sample keeps playing after the server
export function setPreviewDeps(o) { if (o.download) preview.download = o.download; if (o.play) preview.play = o.play; }
const voiceListFor = (p) => (p === 'openai' ? openaiVoices(voices) : p === 'elevenlabs' ? elevenVoices(voices) : p === 'grok' ? grokVoices(voices) : voices);
// The voice the page would use when none is saved (app.mjs defaultVoice): the bot's place among the Rune bots picks a Spanish voice.
function defaultVoiceFor(botId, p) {
  const list = voiceListFor(p), es = list.filter((v) => v.lang === 'es');
  const i = Math.max(0, loadRuneBots().findIndex((b) => b.id === botId));
  return (es[i % (es.length || 1)] || list[0])?.id || '';
}
function stopPreview() {
  const cur = preview.current; preview.current = null;
  if (cur) { try { cur.stop(); } catch {} }
}
// -> [status, body]. Bodies carry a short reason only, never a key or upstream text.
async function voicePreview({ provider, voiceId, botId } = {}) {
  if (provider !== 'fish' && provider !== 'elevenlabs' && provider !== 'openai') return [400, { ok: false, reason: 'unknown provider' }];
  if (voiceId !== undefined && voiceId !== '' && (typeof voiceId !== 'string' || !(/^[0-9a-f]{32}$/.test(voiceId) || (provider === 'openai' && voiceId === 'openai-luciernaga')))) return [400, { ok: false, reason: 'bad voice' }];
  if (botId !== undefined && (typeof botId !== 'string' || !/^(?!\.{1,2}$)[\w.-]{1,80}$/.test(botId))) return [400, { ok: false, reason: 'bad bot' }];
  const id = voiceId || defaultVoiceFor(botId, provider);
  const voice = voiceListFor(provider).find((v) => v.id === id);
  if (!voice) return [400, { ok: false, reason: 'unknown voice' }];
  let spec;
  if (provider === 'openai') {
    const key = process.env.OPENAI_API_KEY;
    if (!key) return [503, { ok: false, reason: 'no key' }];
    spec = { url: 'https://api.openai.com/v1/audio/speech', method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'gpt-4o-mini-tts', voice: OPENAI_VOICES[id] || 'marin', input: OPENAI_SAMPLE[voice.lang] || OPENAI_SAMPLE.en, response_format: 'mp3' }) }; // Luciérnaga is GPT-Live-only: preview with the default TTS voice, never undefined
  } else {
    if (provider === 'fish' ? !cfg.key : !process.env.ELEVENLABS_API_KEY) return [503, { ok: false, reason: 'no key' }];
    const u = provider === 'elevenlabs' ? await elevenSample(id) : await voiceSample(id);
    if (!u) return [502, { ok: false, reason: 'no sample' }];
    spec = { url: u };
  }
  const mine = ++preview.seq;
  let audio;
  try { audio = await preview.download(spec); } catch { return [502, { ok: false, reason: 'download failed' }]; }
  if (mine !== preview.seq) return [200, { ok: true, voiceId: id, superseded: true }]; // a newer click won
  stopPreview();
  const file = path.join(tmpdir(), `rune-voice-${process.pid}-${mine}.mp3`);
  writeFileSync(file, audio);
  const clean = () => { try { unlinkSync(file); } catch {} };
  let handle;
  try { handle = await preview.play(file); } catch { clean(); return [500, { ok: false, reason: 'player failed' }]; }
  preview.current = handle; preview.file = file;
  Promise.resolve(handle?.done).finally(() => { if (preview.current === handle) preview.current = null; setTimeout(clean, 500); });
  return [200, { ok: true, voiceId: id }];
}

// The app writes its bots to our stdin, one line each time one changes. Without them (started by hand) they are read
// from a copy of the app's database.
if (isMain && servePort) {
  process.stdin.on('error', () => {});
  createInterface({ input: process.stdin }).on('line', (line) => { const bots = botsFromLine(line); if (bots) setRuneBots(bots); });
}
let lastUse = Date.now();
export const server = http.createServer(async (req, res) => {
  try {
    const host = (req.headers.host || '').split(':')[0];
    if (host !== '127.0.0.1' && host !== 'localhost') { res.writeHead(403); return res.end(); } // DNS rebinding
    const url = new URL(req.url, 'http://x');
    if (url.pathname !== '/api/health' && !(url.pathname === '/api/settings' && req.method === 'GET')) lastUse = Date.now(); // those two are how the app watches us
    if (req.method === 'GET' && !url.pathname.startsWith('/api/')) {
      const full = path.join(pub, url.pathname === '/' ? 'index.html' : url.pathname.slice(1));
      if (!full.startsWith(pub + path.sep) || !existsSync(full)) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'content-type': MIME[path.extname(full)] || 'application/octet-stream', 'cache-control': 'no-store', 'content-security-policy': CSP, 'x-content-type-options': 'nosniff' });
      return res.end(readFileSync(full));
    }
    if (req.method !== 'GET' && req.headers['x-rune-call'] !== '1') return send(res, 403, { error: 'forbidden' }); // no cross-site posts
    if (url.pathname === '/api/health') return send(res, 200, { ok: true, bridge: bridgeStatus.ok, bridgeError: bridgeStatus.error, think: thinkReady(), ends: endsCount, closes: closeCount, callLogs: callLogs.last, liveAnswers: liveAnswers.last, ...(servePort ? { serve: servePort, settings: settingsCount } : {}) });
    if (url.pathname === '/api/open-window' && req.method === 'POST') return send(res, 200, { opened: await openAppWindow(server.address().port, await readJson(req)) }); // the call in a browser window of its own
    if (url.pathname === '/api/close' && req.method === 'POST') { closeCount++; lastBot = botIdOf((await readJson(req)).botId); announce(); return send(res, 200, { ok: true, closes: closeCount }); }
    if (url.pathname === '/api/live-answers' && req.method === 'GET') {
      const since = Math.max(0, Number(url.searchParams.get('since') || 0) || 0);
      return send(res, 200, liveAnswers.since(since));
    }
    if (url.pathname === '/api/call-log') {
      if (req.method === 'GET') {
        const since = Math.max(0, Number(url.searchParams.get('since') || 0) || 0);
        return send(res, 200, callLogs.since(since));
      }
      if (req.method === 'POST') {
        const entry = callParts.add(await readJson(req));
        return send(res, 200, entry ? { ok: true, id: entry.id, total: callLogs.size } : { ok: true, pending: true });
      }
    }
    const tp = url.pathname.match(/^\/api\/test\/(fish|elevenlabs|openai|grok|opencode)$/); // "Test" buttons of the settings: is this provider's key usable?
    if (tp && req.method === 'GET') {
      const get = async (u, headers) => { const r = await fetch(u, { headers, signal: AbortSignal.timeout(8000) }).catch((e) => ({ ok: false, status: 0, text: async () => String(e.message || e) })); return r; };
      const redact = (t) => String(t).replace(/\s+/g, ' ').slice(0, 160);
      let r;
      if (tp[1] === 'opencode') return send(res, 200, { ok: bridgeStatus.ok, detail: bridgeStatus.ok ? 'OpenCode bridge is up (remember: cloudflared tunnel must point to port ' + (process.env.BRIDGE_PORT || 8788) + ')' : 'OpenCode bridge offline: ' + bridgeStatus.error });
      if (tp[1] === 'fish') { const c = await fish.check(); return send(res, 200, { ok: c.ok, detail: c.ok ? 'Fish key works' : `Fish answered ${c.status}` }); }
      if (tp[1] === 'grok') {
        if (!grok) return send(res, 200, { ok: false, detail: 'no xAI key saved' });
        const c = await grok.check();
        return send(res, 200, { ok: c.ok, detail: c.ok ? 'xAI key works' : `xAI answered ${c.status}` });
      }
      if (tp[1] === 'elevenlabs') {
        const k = process.env.ELEVENLABS_API_KEY, a = process.env.ELEVENLABS_AGENT_ID;
        if (!k) return send(res, 200, { ok: false, detail: 'no ElevenLabs key saved' });
        r = await get(a ? `https://api.elevenlabs.io/v1/convai/agents/${encodeURIComponent(a)}` : 'https://api.elevenlabs.io/v1/convai/agents?page_size=1', { 'xi-api-key': k });
        const body = r.ok ? '' : redact(await r.text());
        return send(res, 200, { ok: r.ok, detail: r.ok ? (a ? 'key and agent id work' : 'key works (no agent id saved)') : `ElevenLabs ${r.status}: ${body.split(k).join('[key]')}` });
      }
      const k = process.env.OPENAI_API_KEY;
      if (!k) return send(res, 200, { ok: false, detail: 'no OpenAI key saved' });
      r = await get('https://api.openai.com/v1/models', { authorization: `Bearer ${k}` });
      const body = r.ok ? '' : redact(await r.text());
      return send(res, 200, { ok: r.ok, detail: r.ok ? 'OpenAI key works' : `OpenAI ${r.status}: ${body.split(k).join('[key]')}` });
    }
    if (url.pathname === '/api/bots') return send(res, 200, cfg.bots.map(({ id, name, emoji, customLlm }) => ({ id, name, emoji, customLlm: !!customLlm })));
    if (url.pathname === '/api/models') return send(res, 200, { models: llmModels, default: defaultModel });
    if (url.pathname === '/api/runebots' && req.method === 'GET') return send(res, 200, loadRuneBots());
    if (url.pathname === '/api/voices' && req.method === 'GET') return send(res, 200, voiceListFor(url.searchParams.get('provider')));
    if (url.pathname === '/api/voice-models' && req.method === 'GET') return send(res, 200, { voiceModels: VOICE_MODELS });
    if (url.pathname === '/api/providers' && req.method === 'GET') return send(res, 200, { fish: !!cfg.key, 'fish-realtime': !!cfg.key, 'opencode-local': !!cfg.key, opencode: !!cfg.key, openai: !!openai, elevenlabs: !!eleven, grok: !!grok, think: thinkReady() });
    if (url.pathname === '/api/diag' && req.method === 'POST') {
      const ev = await readJson(req);
      try { const f = path.join(tmpdir(), 'rune-call-diag.log'); if (existsSync(f) && statSync(f).size > 1e6) writeFileSync(f, ''); appendFileSync(f, new Date().toISOString() + ' ' + JSON.stringify(ev).slice(0, 2000) + String.fromCharCode(10)); } catch {}
      return send(res, 200, { ok: true });
    }
    // Per-bot call settings + call options, shared by Rune's Settings and the page. No secrets in here.
    if (url.pathname === '/api/settings') {
      if (req.method === 'GET') {
        return send(res, 200, { ...loadSettings(settingsFile, voices), catalog: {
          providers: { fish: !!cfg.key, 'fish-realtime': !!cfg.key, 'opencode-local': !!cfg.key, opencode: !!cfg.key, openai: !!openai, elevenlabs: !!eleven, grok: !!grok },
          voices: { fish: voices, 'fish-realtime': voices, openai: openaiVoices(voices), elevenlabs: elevenVoices(voices), grok: grokVoices(voices) }, voiceModels: VOICE_MODELS, models: llmModels, defaultModel,
        } });
      }
      if (req.method === 'POST') { const saved = saveSettings(settingsFile, await readJson(req), voices); settingsCount++; announce(); return send(res, 200, saved); }
    }
    // Provider keys: GET says only which are set; POST writes .env and reloads the clients. Values never come back.
    if (url.pathname === '/api/keys') {
      if (req.method === 'GET') return send(res, 200, { keys: keyStatus() });
      if (req.method === 'POST') {
        const keys = parseKeys(await readJson(req));
        if (!keys) return send(res, 400, { error: 'bad keys' });
        writeKeys(envPath(dataDir), keys);
        applyKeys();
        return send(res, 200, { ok: true, keys: keyStatus() });
      }
    }
    // The account's agents by name, so Settings can offer a dropdown instead of a pasted id. The current agent id is
    // not a secret; the API key is only sent upstream and never appears in the answer.
    if (url.pathname === '/api/agents' && req.method === 'GET') {
      const p = url.searchParams.get('provider');
      if (p !== 'fish' && p !== 'elevenlabs') return send(res, 400, { ok: false, reason: 'unknown provider', agents: [] });
      const key = p === 'fish' ? process.env.FISH_API_KEY : process.env.ELEVENLABS_API_KEY;
      const current = (p === 'fish' ? process.env.FISH_AGENT_ID : process.env.ELEVENLABS_AGENT_ID) || null;
      if (!key) return send(res, 200, { ok: false, reason: 'no key', agents: [], current });
      let r;
      try { r = p === 'fish' ? await fish.listAgents() : await elevenClient({ key, base: elevenBase }).listAgents(); } catch { r = { ok: false, status: 0 }; }
      if (!r.ok) return send(res, 200, { ok: false, reason: r.status ? `HTTP ${r.status}` : 'network error', agents: [], current });
      const agents = r.agents.map((a) => ({ id: String(a.id).slice(0, 200), name: String(a.name).slice(0, 120) })).filter((a) => !a.id.includes(key) && !a.name.includes(key));
      return send(res, 200, { ok: true, agents, current });
    }
    const vs = url.pathname.match(/^\/api\/voice-sample\/([0-9a-f]{32})$/);
    if (vs && voices.some((v) => v.id === vs[1])) {
      if (url.searchParams.get('provider') === 'elevenlabs') return send(res, 200, { url: await elevenSample(vs[1]) }); // the ElevenLabs voice it maps to, not the Fish one
      return send(res, 200, { url: await voiceSample(vs[1]) });
    }
    if (url.pathname === '/api/voice-preview' && req.method === 'POST') { const [code, body] = await voicePreview(await readJson(req)); return send(res, code, body); }
    if (url.pathname === '/api/voice-preview/stop' && req.method === 'POST') { preview.seq++; stopPreview(); return send(res, 200, { ok: true }); }
    if (url.pathname === '/api/check') { const r = await fish.check(); return send(res, 200, { status: r.status, ok: r.ok }); }
    // Direct zero-tunnel OpenCode voice mode: Fish ASR (outbound) -> local OpenCode bot -> Fish TTS (outbound).
    if (url.pathname === '/api/direct/start' && req.method === 'POST') {
      if (!cfg.key) return send(res, 503, { error: 'FISH_API_KEY is not set' });
      const { runeBotId, model, voiceId, instructions, voiceModel } = await readJson(req);
      const bot = loadRuneBots().find((b) => b.id === runeBotId);
      if (!bot) return send(res, 400, { error: 'unknown rune bot' });
      const voice = voices.find((x) => x.id === voiceId);
      const sid = `dir_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
      const thinking = llmModels.includes(model) ? model : (bot.model || '');
      live.add(sid);
      answers.setBot(sid, runeBotId);
      answers.setLang(sid, voice?.lang || 'es');
      if (thinking) answers.setModel(sid, thinking);
      directSessions.set(sid, {
        runeBotId,
        botName: bot.name || bot.id,
        voiceId: voice ? voice.id : '',
        lang: voice?.lang || 'es',
        model: thinking,
        voiceModel: allowedVoiceModel('fish', voiceModel),
        instructions: cleanInstructions(instructions),
      });
      return send(res, 200, { ok: true, session_id: sid });
    }
    if (url.pathname === '/api/direct/turn' && req.method === 'POST') {
      if (!cfg.key) return send(res, 503, { error: 'FISH_API_KEY is not set' });
      const body = await readJson(req, 8 * 1024 * 1024);
      const sid = typeof body.sessionId === 'string' ? body.sessionId : '';
      const sess = directSessions.get(sid);
      if (!sess) return send(res, 404, { error: 'unknown direct session' });
      let userText = typeof body.text === 'string' ? body.text.trim() : '';
      if (!userText && typeof body.audioBase64 === 'string' && body.audioBase64.length > 0) {
        const buf = Buffer.from(body.audioBase64, 'base64');
        const mime = typeof body.mime === 'string' && /^audio\/[\w.+-]+/.test(body.mime) ? body.mime : 'audio/webm';
        const ext = mime.includes('wav') ? 'wav' : mime.includes('mp4') ? 'mp4' : mime.includes('ogg') ? 'ogg' : 'webm';
        let asr = Date.now() < fishApiBlockedUntil
          ? { ok: false, status: 402, text: '' }
          : await fish.asr(buf, { mime, filename: `speech.${ext}`, language: sess.lang });
        if (asr.status === 402) fishApiBlockedUntil = Date.now() + 10 * 60_000;
        // If Fish ASR returns 402 (no Fish API balance) or fails, fall back to ElevenLabs Scribe or OpenAI Whisper.
        if (!asr.ok && process.env.ELEVENLABS_API_KEY) {
          try {
            const form = new FormData();
            form.append('file', new Blob([buf], { type: mime }), `speech.${ext}`);
            form.append('model_id', 'scribe_v1');
            if (sess.lang === 'es' || sess.lang === 'en') form.append('language_code', sess.lang === 'es' ? 'spa' : 'eng');
            const er = await fetch(`${elevenBase}/v1/speech-to-text`, {
              method: 'POST',
              headers: { 'xi-api-key': process.env.ELEVENLABS_API_KEY },
              body: form,
              signal: AbortSignal.timeout(30000),
            });
            const ed = await er.json().catch(() => ({}));
            if (er.ok && typeof ed?.text === 'string') asr = { ok: true, status: er.status, text: ed.text.trim() };
          } catch { /* fall through */ }
        }
        if (!asr.ok && process.env.OPENAI_API_KEY) {
          try {
            const form = new FormData();
            form.append('file', new Blob([buf], { type: mime }), `speech.${ext}`);
            form.append('model', 'whisper-1');
            if (sess.lang === 'es' || sess.lang === 'en') form.append('language', sess.lang);
            const or = await fetch('https://api.openai.com/v1/audio/transcriptions', {
              method: 'POST',
              headers: { authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
              body: form,
              signal: AbortSignal.timeout(30000),
            });
            const od = await or.json().catch(() => ({}));
            if (or.ok && typeof od?.text === 'string') asr = { ok: true, status: or.status, text: od.text.trim() };
          } catch { /* fall through */ }
        }
        if (!asr.ok) {
          __lg(`direct/turn asr failed status=${asr.status}`);
          const hint = asr.status === 402
            ? 'Fish API has no credits (402). Add API balance on fish.audio (separate from Agent minutes) or add an ElevenLabs/OpenAI key.'
            : `Fish ASR failed (${asr.status})`;
          return send(res, 502, { error: hint });
        }
        userText = asr.text;
      }
      if (!userText) return send(res, 200, { ok: true, empty: true });
      if (!thinkApi) return send(res, 503, { error: 'Local OpenCode engine is still starting. Try again in a moment.' });
      const ac = new AbortController(); res.on('close', () => { if (!res.writableEnded) ac.abort(); });
      const ctxHint = sess.instructions ? `Voice call instructions: ${sess.instructions}` : 'Voice call turn: answer concisely for speech; put detailed lists/code in the full response.';
      const r = await thinkApi.execute({ sid, question: userText, context: ctxHint, signal: ac.signal });
      const replyText = (r?.body?.summary || '').trim();
      if (!replyText) {
        __lg(`direct/turn empty reply status=${r?.body?.status}`);
        return send(res, 502, { error: 'No reply from OpenCode model' });
      }
      let tts = Date.now() < fishApiBlockedUntil
        ? { ok: false, status: 402, audio: null }
        : await fish.tts(replyText, { voiceId: sess.voiceId || undefined, model: sess.voiceModel || undefined });
      if (tts.status === 402) fishApiBlockedUntil = Date.now() + 10 * 60_000;
      // Fallback TTS if Fish returns 402 (no Fish API balance): ElevenLabs TTS -> OpenAI TTS -> browser speechSynthesis.
      if ((!tts.ok || !tts.audio) && process.env.ELEVENLABS_API_KEY) {
        try {
          const elVoice = elevenVoices(voices).find((v) => v.lang === sess.lang)?.elevenlabs || 'cgSgspJ2msm6clMCkdW9';
          const er = await fetch(`${elevenBase}/v1/text-to-speech/${encodeURIComponent(elVoice)}`, {
            method: 'POST',
            headers: { 'xi-api-key': process.env.ELEVENLABS_API_KEY, 'content-type': 'application/json', accept: 'audio/mpeg' },
            body: JSON.stringify({ text: replyText.slice(0, 1500), model_id: 'eleven_flash_v2_5' }),
            signal: AbortSignal.timeout(25000),
          });
          if (er.ok) tts = { ok: true, status: er.status, audio: Buffer.from(await er.arrayBuffer()), contentType: 'audio/mpeg' };
        } catch { /* fall through */ }
      }
      if ((!tts.ok || !tts.audio) && process.env.OPENAI_API_KEY) {
        try {
          const or = await fetch('https://api.openai.com/v1/audio/speech', {
            method: 'POST',
            headers: { authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'content-type': 'application/json' },
            body: JSON.stringify({ model: 'gpt-4o-mini-tts', voice: 'coral', input: replyText.slice(0, 1500), response_format: 'mp3' }),
            signal: AbortSignal.timeout(25000),
          });
          if (or.ok) tts = { ok: true, status: or.status, audio: Buffer.from(await or.arrayBuffer()), contentType: 'audio/mpeg' };
        } catch { /* fall through */ }
      }
      if (!tts.ok || !tts.audio) {
        return send(res, 200, { ok: true, userText, replyText, audioBase64: '', lang: sess.lang, ttsError: `Fish TTS failed (${tts.status})` });
      }
      return send(res, 200, { ok: true, userText, replyText, audioBase64: tts.audio.toString('base64'), mime: tts.contentType || 'audio/mpeg', lang: sess.lang });
    }
    if (url.pathname === '/api/session' && req.method === 'POST') {
      if (!cfg.key) return send(res, 503, { error: 'FISH_API_KEY is not set' });
      const { botId, runeBotId, provider, dynamic_variables, model, voiceId, instructions, voiceModel } = await readJson(req);
      const extra = dynamic_variables ? { dynamic_variables } : {};
      let voice = null;
      if (voiceId !== undefined) { // chosen voice -> per-session override; language always follows the voice
        voice = voices.find((x) => x.id === voiceId);
        if (!voice) return send(res, 400, { error: 'unknown voice' });
        extra.overrides = { voice_id: voice.id, language: voice.lang };
      }
      // Fish `/v1/agent/sessions` rejects `overrides.tts_model` (422 unknown_field); the agent's own TTS model applies.
      const wanted = llmModels.includes(model) ? model : ''; // the model that thinks, once validated
      let agent, thinking = wanted;
      if (provider || runeBotId) {
        const kind = provider || 'fish';
        if (kind !== 'fish' && kind !== 'opencode') return send(res, 400, { error: 'unknown provider' });
        const bot = loadRuneBots().find((b) => b.id === runeBotId);
        if (!bot) return send(res, 400, { error: 'unknown rune bot' });
        thinking = wanted || bot.model || ''; // the model that thinks: a listed model, else the bot's own
        if (kind === 'opencode') {
          if (isMain && !bridgeStatus.ok) {
            return send(res, 503, { error: 'OpenCode voice bridge is not ready (' + bridgeStatus.error + '). Start the cloudflared tunnel to port ' + (process.env.BRIDGE_PORT || 8788) + '.' });
          }
          agent = cfg.bots.find((b) => b.customLlm)?.agentId;
          extra.llm_extra_body = { model: thinking || defaultModel };
        } else agent = agentFor('default'); // native Fish agent, thinks with OpenCode on demand
      } else {
        agent = agentFor(botId);
        if (cfg.bots.find((x) => x.id === botId)?.customLlm && thinking) extra.llm_extra_body = { model: thinking };
      }
      if (!agent) return send(res, 400, { error: 'no agent id for this bot' });
      if (runeBotId) { // this bot's identity, instructions and language replace the agent's single "Nyx" persona
        const bot = loadRuneBots().find((b) => b.id === runeBotId);
        const persona = await personaForCall(bot, voice?.lang || 'es', instructions, await agentPrompt(agent));
        extra.overrides = { ...extra.overrides, ...persona };
      }
      const r = await fish.createSession(agent, extra);
      if (r.ok) {
        live.add(r.data.session_id); if (thinking) answers.setModel(r.data.session_id, thinking);
        if (runeBotId && provider !== 'opencode') answers.setBot(r.data.session_id, runeBotId); // Gemma talks; this bot thinks
        answers.setLang(r.data.session_id, voice?.lang || 'es');
      }
      return send(res, r.status, r.ok ? r.data : { error: r.data });
    }
    if (url.pathname === '/api/openai/call' && req.method === 'POST') { // browser sends its SDP offer; we own the call (key + session config stay here)
      if (!openai) return send(res, 503, { error: 'OPENAI_API_KEY is not set' });
      const { runeBotId, model, voiceId, instructions, sdp, voiceModel } = await readJson(req);
      const bot = loadRuneBots().find((b) => b.id === runeBotId);
      const oaList = openaiVoices(voices);
      const voice = oaList.find((x) => x.id === (voiceId || defaultVoiceFor(runeBotId, 'openai'))) || oaList[0];
      if (!bot) return send(res, 400, { error: 'unknown rune bot' });
      if (!voice) return send(res, 400, { error: 'unknown voice' });
      if (typeof sdp !== 'string' || !sdp.startsWith('v=0') || sdp.length > 60000) return send(res, 400, { error: 'bad sdp' });
      const persona = await personaForCall(bot, voice.lang, instructions, '');
      const rtModel = allowedVoiceModel('openai', voiceModel) || (/^gpt-(?:realtime|live)-[\w.-]+$/.test(model || '') ? model : undefined); // a picked voice model wins over the legacy field
      const isLive = voice.id === 'openai-luciernaga' || (typeof rtModel === 'string' && rtModel.startsWith('gpt-live-')); // GPT-Live instead of Realtime
      const r = isLive
        ? await openai.createLiveCall(sdp, buildLiveSession({ persona, lang: voice.lang, voice: voice.id, model: rtModel, backendModel: process.env.OPENAI_LIVE_BACKEND_MODEL })) // tools go to delegation.responses.tools
        : await openai.createCall(sdp, buildSession({ persona, lang: voice.lang, voice: voice.id, model: rtModel }));
      if (!r.ok) return send(res, r.status || 502, { error: r.error || 'openai call failed' });
      const sid = `${isLive ? 'live' : 'oa'}_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
      live.add(sid); if (r.callId && !isLive) openaiCalls.set(sid, r.callId);
      const thinking = llmModels.includes(model) ? model : (bot.model || '');
      if (thinking) answers.setModel(sid, thinking);
      answers.setBot(sid, runeBotId);
      answers.setLang(sid, voice.lang || 'es');
      return send(res, 200, { session_id: sid, sdp: r.sdp, first_message: persona.first_message, mode: isLive ? 'live' : 'realtime' });
    }
    if (url.pathname === '/api/elevenlabs/session' && req.method === 'POST') { // token + overrides; the browser connects straight to ElevenLabs
      if (!eleven) return send(res, 503, { error: 'ELEVENLABS_API_KEY / ELEVENLABS_AGENT_ID are not set' });
      const { runeBotId, model, voiceId, instructions, voiceModel } = await readJson(req);
      const bot = loadRuneBots().find((b) => b.id === runeBotId);
      const elList = elevenVoices(voices);
      const voice = elList.find((x) => x.id === (voiceId || defaultVoiceFor(runeBotId, 'elevenlabs'))) || elList[0];
      if (!bot) return send(res, 400, { error: 'unknown rune bot' });
      if (!voice) return send(res, 400, { error: 'unknown voice' });
      const persona = await personaForCall(bot, voice.lang, instructions, '');
      const r = await eleven.conversationToken(process.env.ELEVENLABS_AGENT_ID);
      if (!r.ok) return send(res, r.status || 502, { error: r.error || 'elevenlabs token failed' });
      const sid = `el_${randomUUID().replace(/-/g, '').slice(0, 16)}`; // our id: the agent's tool sends it back as rune_sid
      live.add(sid);
      const thinking = llmModels.includes(model) ? model : (bot.model || '');
      if (thinking) answers.setModel(sid, thinking);
      answers.setBot(sid, runeBotId);
      answers.setLang(sid, voice.lang || 'es');
      return send(res, 200, { session_id: sid, conversation_token: r.token, overrides: buildOverrides({ persona, lang: voice.lang, voice: voice.id, ttsModel: allowedVoiceModel('elevenlabs', voiceModel) }), dynamic_variables: { rune_first: persona.first_message } });
    }
    if (url.pathname === '/api/grok/session' && req.method === 'POST') { // short-lived client secret; the browser connects straight to xAI
      if (!grok) return send(res, 503, { error: 'XAI_API_KEY is not set' });
      const { runeBotId, model, voiceId, instructions, voiceModel } = await readJson(req);
      const bot = loadRuneBots().find((b) => b.id === runeBotId);
      const voice = voices.find((x) => x.id === (voiceId || defaultVoiceFor(runeBotId, 'grok'))) || voices[0];
      if (!bot) return send(res, 400, { error: 'unknown rune bot' });
      if (!voice) return send(res, 400, { error: 'unknown voice' });
      const persona = await personaForCall(bot, voice.lang, instructions, '');
      const r = await grok.createClientSecret();
      if (!r.ok) return send(res, r.status || 502, { error: r.error || 'grok client secret failed' });
      const sid = `gk_${randomUUID().replace(/-/g, '').slice(0, 16)}`; // our id: the voice model sends it back as rune_sid
      live.add(sid);
      const thinking = llmModels.includes(model) ? model : (bot.model || '');
      if (thinking) answers.setModel(sid, thinking);
      answers.setBot(sid, runeBotId);
      answers.setLang(sid, voice.lang || 'es');
      return send(res, 200, { session_id: sid, client_secret: r.secret, session: buildGrokSession({ persona, lang: voice.lang, voice: voice.id, model: allowedVoiceModel('grok', voiceModel) }) });
    }
    if (url.pathname === '/api/fish-realtime/session' && req.method === 'POST') { // key stays here: the browser gets a single-use loopback relay token
      if (!cfg.key) return send(res, 503, { error: 'FISH_API_KEY is not set' });
      const { runeBotId, model, voiceId, instructions } = await readJson(req);
      const bot = loadRuneBots().find((b) => b.id === runeBotId);
      const voice = voices.find((x) => x.id === (voiceId || defaultVoiceFor(runeBotId, 'fish'))) || voices[0];
      if (!bot) return send(res, 400, { error: 'unknown rune bot' });
      if (!voice) return send(res, 400, { error: 'unknown voice' });
      const agent = agentFor('default');
      const persona = await personaForCall(bot, voice.lang, instructions, agent ? await agentPrompt(agent) : '');
      let session;
      try { session = buildFishRealtimeSession({ persona, lang: voice.lang, voice: voice.id, rate: FISH_REALTIME_RATE }); }
      catch (e) { return send(res, 400, { error: String(e?.message || e) }); }
      const now = Date.now();
      for (const [id, s] of realtimeSessions) if (!s.used && now - s.createdAt > REALTIME_SESSION_TTL) realtimeSessions.delete(id);
      const sid = `fr_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
      const token = randomBytes(24).toString('hex');
      realtimeSessions.set(sid, { token, used: false, session, runeBotId, botName: bot.name || bot.id, voiceId: voice.id, lang: voice.lang, createdAt: now, close: null });
      live.add(sid);
      const thinking = llmModels.includes(model) ? model : (bot.model || '');
      if (thinking) answers.setModel(sid, thinking);
      answers.setBot(sid, runeBotId);
      answers.setLang(sid, voice.lang || 'es');
      return send(res, 200, { session_id: sid, model: FISH_REALTIME_MODEL, ws_url: `/api/fish-realtime/ws?sid=${sid}&t=${token}`, first_message: persona.first_message, input_rate: FISH_REALTIME_RATE, output_rate: FISH_REALTIME_RATE });
    }
    const ot = url.pathname.match(/^\/api\/(?:openai|elevenlabs|grok|fish-realtime|fish)\/think\/([\w-]+)$/);
    if (ot && req.method === 'POST' && live.has(ot[1])) { // the voice model called think_with_opencode
      if (!thinkApi) return send(res, 503, { status: 'failed', summary: 'The thinking bridge is not running.' });
      const { question, context } = await readJson(req);
      const ac = new AbortController(); res.on('close', () => { if (!res.writableEnded) ac.abort(); });
      const r = await thinkApi.execute({ sid: ot[1], question, context, signal: ac.signal });
      return send(res, r.code, r.body);
    }
    const ap = url.pathname.match(/^\/api\/approvals\/([\w-]+)(?:\/(\d+))?$/); // bot actions waiting for the user's OK (shown as chat cards)
    if (ap && live.has(ap[1])) {
      if (!ap[2] && req.method === 'GET') return send(res, 200, answers.pendingApprovals(ap[1]));
      if (ap[2] && req.method === 'POST') { const { decision } = await readJson(req); return send(res, 200, { ok: answers.decideApproval(ap[1], Number(ap[2]), decision === 'once' ? 'once' : 'reject') }); }
    }
    const a = url.pathname.match(/^\/api\/answers\/([\w-]+)$/);
    if (a && (live.has(a[1]) || ended.has(a[1]))) return send(res, 200, answers.list(a[1], Number(url.searchParams.get('after')) || 0));
    const m = url.pathname.match(/^\/api\/(end|transcript)\/([\w-]+)$/);
    if (m && live.has(m[2])) {
      if (m[1] === 'end' && req.method === 'POST') {
        const body = await readJson(req); // the page may send the call transcript; otherwise we rebuild it from what answers stored
        const oc = openaiCalls.get(m[2]);
        const isDirect = directSessions.delete(m[2]);
        const isLive = m[2].startsWith('live_'); // GPT-Live WebRTC: the browser sends session.close on the data channel (the /live/sessions/{id}/hangup route is SIP-only)
        const rt = realtimeSessions.get(m[2]); // Fish Realtime: closing the relay also closes the upstream socket and stops billing
        if (rt) { realtimeSessions.delete(m[2]); try { rt.close?.(); } catch {} }
        const r = isLive ? { status: 200 } : oc ? await openai.hangup(oc) : (isDirect || rt || m[2].startsWith('el_') || m[2].startsWith('gk_')) ? { status: 200 } : await fish.endSession(m[2]);
        openaiCalls.delete(m[2]); live.delete(m[2]); ended.set(m[2], Date.now()); endsCount += 1; lastBot = answers.bot(m[2]) || ''; announce(); while (ended.size > 20) ended.delete(ended.keys().next().value);
        // Best effort and never awaited: the same bot session writes the call summary into the chat after the hangup.
        Promise.resolve(thinkApi?.endCall?.(m[2], { transcript: body.transcript })).catch(() => {});
        return send(res, 200, { status: r.status });
      }
      if (m[1] === 'transcript') { const r = await fish.getSession(m[2]); return send(res, r.status, r.data); }
    }
    send(res, 404, { error: 'not found' });
  } catch (e) { if (!res.headersSent) send(res, e?.status === 413 ? 413 : 500, { error: String(e.message || e) }); }
});
// Fish Realtime relay: browser <-> loopback WebSocket <-> wss://api.fish.audio/v1/realtime (key never leaves the server).
attachFishRealtimeRelay(server, {
  path: '/api/fish-realtime/ws',
  authorize: (sid, token) => {
    const s = realtimeSessions.get(sid);
    if (!s || s.used || Date.now() - s.createdAt > REALTIME_SESSION_TTL) return null;
    const a = Buffer.from(String(token || ''), 'utf8'), b = Buffer.from(s.token, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    s.used = true;
    return s;
  },
  connect: () => openFishRealtime({ key: cfg.key, api: cfg.api, model: FISH_REALTIME_MODEL }),
  initial: (s) => [JSON.stringify({ type: 'session.update', session: s.session })],
});
if (isMain) server.listen(cfg.port, '127.0.0.1', () => { console.log(`rune-call: http://127.0.0.1:${cfg.port}/`); announce(); });

// A server the app started leaves when nobody uses it: opening Settings once would otherwise keep it, and its
// OpenCode, running until the app closes. The app starts another when it needs one. An open page asks for something
// every few seconds, so it counts as use. With the tunnel bridge on, calls come from outside: it stays.
if (isMain && servePort && !process.env.BRIDGE_TOOL_TOKEN) {
  const idleMs = Number(process.env.RUNE_CALL_IDLE_MS) || 10 * 60_000;
  let quiet = false; // seen idle once: after the computer sleeps an open page gets a moment to ask again
  const check = () => {
    const left = lastUse + idleMs - Date.now();
    const idle = left <= 0 && !thinkApi?.running() && !callParts.waiting;
    if (idle && quiet) { __lg('idle: leaving'); process.exit(0); }
    quiet = idle;
    setTimeout(check, idle ? Math.min(idleMs, 90_000) : Math.max(left, Math.min(idleMs, 30_000))).unref();
  };
  setTimeout(check, idleMs).unref();
}

// Local OpenCode engine for zero-tunnel Client Tools (think_with_opencode) and Direct mode (opencode-local).
if (isMain) {
  const cli = defaultCli();
  llmModels = await listModels(cli);
  if (!llmModels.includes(defaultModel)) defaultModel = llmModels[0];
  let llm = null;
  try {
    if (!llmModels.length) throw new Error('no se listaron modelos de OpenCode');
    // The thinking brain of a Rune bot is the bot itself: its real OpenCode agent, with its tools and skills, in its own folder.
    const botFor = (id) => { const rt = id && runeBotRuntime(id); return rt && rt.directory ? { ...rt, name: loadRuneBots().find((b) => b.id === id)?.name } : null; };
    const generate = (...a) => oc.generate(...a), run = (...a) => oc.run(...a); // `oc` changes when OpenCode is started again
    const think = createThink({ generate, run, botFor, answers, token: process.env.BRIDGE_TOOL_TOKEN || '', models: llmModels, defaultModel, openSession: (o) => oc.createSession(o) }); // one session per call
    const engine = await keepOpenCode({
      start: (onExit) => startOpenCode({ cli, cwd: path.join(dir, 'voice'), port: Number(process.env.OPENCODE_SERVE_PORT || 4578), onExit }),
      onUp: (client) => { oc = client; thinkApi = think; if (bridgeUp) { bridgeStatus.ok = true; bridgeStatus.error = null; } },
      onDown: (why) => { thinkApi = null; bridgeStatus.ok = false; bridgeStatus.error = why.slice(0, 160); __lg('opencode down: ' + why); },
    });
    process.on('exit', () => engine.stop());
    if (process.env.BRIDGE_TOOL_TOKEN) {
      llm = createLlm({ generate, token: process.env.BRIDGE_TOOL_TOKEN, models: llmModels, defaultModel });
    }
  } catch (e) { bridgeStatus.ok = false; bridgeStatus.error = String(e?.message || e).slice(0, 160); console.error('OpenCode engine desactivado:', e.message); }

  // Optional / legacy OpenCode bridge on its own port (only needed if using cloudflared tunnel webhooks or custom LLM).
  if (process.env.BRIDGE_TOOL_TOKEN) {
    const projFile = path.join(dataDir, 'projects.json');
    const projects = existsSync(projFile) ? JSON.parse(readFileSync(projFile, 'utf8')) : {};
    const bridge = createBridge({ token: process.env.BRIDGE_TOOL_TOKEN, projects, run: cliRunner({ cli }), storeFile: path.join(dataDir, 'jobs.json') });
    const port = Number(process.env.BRIDGE_PORT || 8788);
    http.createServer((req, res) => {
      const pathname = (req.url || '').split('?')[0]; // ignore any query string for the not-running checks below
      if (!thinkApi && pathname === '/fish/tools/think_with_opencode') return send(res, 503, { status: 'failed', summary: 'The thinking bridge is not running.' });
      if (!(llm && thinkApi) && pathname.startsWith('/v1/')) return send(res, 503, { status: 'failed', summary: 'The thinking bridge is not running.' });
      return pathname.startsWith('/v1/') && llm ? llm.handler(req, res) : pathname === '/fish/tools/think_with_opencode' ? thinkApi.handler(req, res) : bridge.handler(req, res);
    })
      .on('error', (e) => { bridgeStatus.ok = false; bridgeStatus.error = `${e.code || 'error'} on port ${port}`; console.error(`bridge port ${port} unavailable (${e.code}): think/tools through the tunnel are off in this process`); })
      .listen(port, '127.0.0.1', () => {
        bridgeUp = true;
        if (thinkApi) { bridgeStatus.ok = true; bridgeStatus.error = null; }
        else { bridgeStatus.ok = false; if (!bridgeStatus.error) bridgeStatus.error = 'the thinking bridge did not start'; }
        console.log(`public port: http://127.0.0.1:${port}  tools=/fish/tools/*  llm=${llm ? '/v1/chat/completions' : 'off'}  models=${llmModels.length}`);
      });
  }
}
