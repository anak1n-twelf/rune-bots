// rune-call UI: wires the "phone" design (see ../DESIGN.md) to CallClient.
import { CallClient } from './callclient.mjs';
import { OpenAIClient } from './openai-provider.mjs';
import { ElevenLabsClient } from './elevenlabs-provider.mjs';
import { GrokClient } from './grok-provider.mjs';
import { FishRealtimeClient } from './fish-realtime-provider.mjs';
import { inAppWindow, closeAppWindow, onlyOne } from './appwindow.mjs';
import { sendCallLog, leaveCall } from './calllog.mjs';
import { setPressed, resetMic, applySpeaker, approvalText, errorText, MIC_LABELS, SPEAKER_LABELS } from './callcontrols.mjs';
import { darkSelectAll, closeDarkSelect } from './darkselect.mjs';

const $ = (id) => document.getElementById(id);
darkSelectAll();
// One facade over the provider clients: they share the same API and events, so the page does not care which one runs.
const clients = { fish: new CallClient(), 'fish-realtime': new FishRealtimeClient(), openai: new OpenAIClient(), elevenlabs: new ElevenLabsClient(), grok: new GrokClient() };
let running = null; // the client that owns the live call
const pick = (p) => clients[clients[p] ? p : 'fish'];
const client = {
  addEventListener(type, fn) { for (const c of Object.values(clients)) c.addEventListener(type, fn); },
  runebots: () => clients.fish.runebots(),
  models: () => clients.fish.models(),
  voices: (provider) => (provider === 'openai' || provider === 'elevenlabs' || provider === 'grok' || provider === 'fish-realtime' ? fetch(`/api/voices?provider=${provider}`).then((r) => r.json()).catch(() => []) : clients.fish.voices()),
  providers: () => fetch('/api/providers').then((r) => r.json()).catch(() => ({})),
  voiceSample: (id, provider) => (provider === 'elevenlabs' ? fetch(`/api/voice-sample/${id}?provider=elevenlabs`).then((r) => r.json()).then((j) => j.url || '').catch(() => '') : clients.fish.voiceSample(id)),
  start(opts) { running = pick(opts.provider); return running.start(opts); },
  stop: () => running?.stop(),
  get sessionId() { return running?.sessionId ?? null; },
  setMuted: (m) => running?.setMuted(m),
  sendText: (t) => running?.sendText(t),
  decide: (id, d) => running?.decide(id, d),
};
onlyOne(() => client.stop());
const phone = $('phone');
const SHEETS = ['botSheet', 'brainSheet', 'chatSheet'];
const LS_BOT = 'rune-call.bot';
const AGENT_LABEL = { initializing: 'Thinking…', listening: 'Listening…', thinking: 'Thinking…', speaking: 'Speaking…' };
const MODEL_LABEL = { fish: 'Model that thinks', 'fish-realtime': 'Model that thinks', openai: 'Model that thinks', elevenlabs: 'Model that thinks', grok: 'Model that thinks' };
const BRAIN_HINT = {
  fish: "Fish's model (Gemma) talks; the bot's OpenCode model thinks in the background and leaves long answers in the chat. Fish bills the call per minute.",
  elevenlabs: "ElevenLabs' model talks; the bot's OpenCode model thinks in the background and leaves long answers in the chat. Uses your ElevenLabs monthly credits.",
  openai: "OpenAI's realtime model talks; the bot's OpenCode model thinks in the background and leaves long answers in the chat. OpenAI bills the call.",
  grok: "Grok's realtime voice model (xAI) talks; the bot's OpenCode model thinks in the background and leaves long answers in the chat. xAI bills the call.",
  'fish-realtime': "Fish Realtime1-Mini (open weights, Fish's hosted realtime API) talks and decides its own turns; the bot's OpenCode model thinks through long answers via think_with_opencode. Fish bills the session at $1.20/hour.",
};
const voiceOf = (p) => (p === 'openai' || p === 'elevenlabs' || p === 'grok' || p === 'fish-realtime' ? p : 'fish');

const DEFAULT_OPTIONS = { closeOnHangup: true, autoDial: true, captions: true, openChat: false };
const store = { bots: [], models: [], voices: [], voiceModels: {}, defaultModel: '', bot: null, provider: 'fish', model: '', state: 'idle', answers: 0, cfg: { voiceId: '', instructions: '', voiceModel: '' }, settings: { options: { ...DEFAULT_OPTIONS }, bots: {} }, avail: {} };

// Per-bot call settings (provider, model, voice, language, instructions) and the call options live on the server
// (/api/settings, callsettings.json), shared with Rune's Settings › Bots. Older builds kept voice + instructions in
// localStorage: that copy is moved to the server once and then removed.
const cfgKey = (bot) => `rune-call.cfg.${bot.id}`;
const langOf = (voiceId) => store.voices.find((v) => v.id === voiceId)?.lang || 'es';
// A bot's default persona follows the language of the voice it speaks with.
const defaultInstructions = (bot, lang) => (lang === 'en'
  ? `Your personality: ${bot.description || 'friendly and direct'}. Speak in short, natural sentences, in your own voice.`
  : `Tu personalidad: ${bot.description || 'cercana y directa'}. Habla en español con frases cortas y naturales, con tu propia voz.`);
const isDefaultInstructions = (bot, text) => text === defaultInstructions(bot, 'es') || text === defaultInstructions(bot, 'en');
const POST_HEADERS = { 'x-rune-call': '1', 'content-type': 'application/json' };
async function fetchSettings() {
  try {
    const j = await (await fetch('/api/settings')).json();
    store.settings = { options: { ...DEFAULT_OPTIONS, ...(j.options || {}) }, bots: j.bots && typeof j.bots === 'object' ? j.bots : {} };
    // The voice models each voice provider offers (catalog.voiceModels), read on every settings fetch.
    if (j.catalog && j.catalog.voiceModels && typeof j.catalog.voiceModels === 'object') store.voiceModels = j.catalog.voiceModels;
  } catch { /* keep what we have */ }
}
async function postSettings(patch) {
  try {
    const r = await fetch('/api/settings', { method: 'POST', headers: POST_HEADERS, body: JSON.stringify(patch), keepalive: true });
    if (!r.ok) return false;
    const j = await r.json();
    store.settings = { options: { ...DEFAULT_OPTIONS, ...(j.options || {}) }, bots: j.bots || {} };
    return true;
  } catch { return false; }
}
function savedFor(bot) {
  let saved = store.settings.bots[bot.id];
  if (!saved) {
    let old = null;
    try { old = JSON.parse(localStorage.getItem(cfgKey(bot)) || 'null'); } catch { /* ignore */ }
    if (old && typeof old === 'object') {
      saved = { voiceId: typeof old.voiceId === 'string' ? old.voiceId : '', instructions: typeof old.instructions === 'string' && !isDefaultInstructions(bot, old.instructions) ? old.instructions : '' };
      store.settings.bots[bot.id] = { ...saved };
      postSettings({ bots: { [bot.id]: saved } }).then((ok) => { if (ok) try { localStorage.removeItem(cfgKey(bot)); } catch { /* ignore */ } });
    }
  }
  return saved || {};
}
function defaultVoice(bot) {
  const es = store.voices.filter((v) => v.lang === 'es');
  const i = Math.max(0, store.bots.findIndex((b) => b.id === bot.id));
  return (es[i % (es.length || 1)] || store.voices[0])?.id || '';
}
function loadCfg(bot) {
  const saved = savedFor(bot);
  const voiceId = store.voices.some((v) => v.id === saved.voiceId) ? saved.voiceId : defaultVoice(bot);
  const instructions = typeof saved.instructions === 'string' && saved.instructions !== '' ? saved.instructions : defaultInstructions(bot, langOf(voiceId));
  const voiceModel = typeof saved.voiceModel === 'string' ? saved.voiceModel : '';
  return { voiceId, instructions, voiceModel, botId: bot.id };
}
// Changes made here go back to the server (debounced), so Rune's Settings shows them too.
let pending = null, pendingTimer = null;
function saveCfg(patch) {
  if (!store.bot) return;
  const id = store.bot.id;
  if (pending && pending.id !== id) flushCfg();
  pending = { id, patch: { ...(pending?.patch || {}), ...patch } };
  store.settings.bots[id] = { ...(store.settings.bots[id] || {}), ...patch };
  clearTimeout(pendingTimer);
  pendingTimer = setTimeout(flushCfg, 400);
}
function flushCfg() {
  clearTimeout(pendingTimer);
  if (!pending) return;
  const { id, patch } = pending;
  pending = null;
  postSettings({ bots: { [id]: patch } });
}
const instructionsToSave = () => (store.bot && isDefaultInstructions(store.bot, store.cfg.instructions) ? '' : store.cfg.instructions);
const voiceLang = () => langOf(store.cfg.voiceId);

function renderVoice() {
  const bot = store.bot;
  if (!bot) return;
  const lang = voiceLang();
  $('voiceBot').textContent = bot.name || bot.id;
  for (const b of $('lang').querySelectorAll('button')) b.setAttribute('aria-checked', String(b.dataset.value === lang));
  const select = $('voice');
  select.textContent = '';
  for (const v of store.voices.filter((x) => x.lang === lang)) {
    select.append(new Option(`${v.name} · ${v.gender === 'f' ? 'woman' : 'man'} · ${v.desc}`, v.id, false, v.id === store.cfg.voiceId));
  }
  $('instr').value = store.cfg.instructions;
}

// The voice model list belongs to the voice provider: "Provider default" plus that provider's models.
function renderVoiceModels() {
  const select = $('voiceModel');
  const models = (store.voiceModels[voiceOf(store.provider)] || []).filter((m) => m != null);
  const ids = models.map((m) => (typeof m === 'string' ? m : m.id)).filter((id) => typeof id === 'string' && id !== '');
  // A model the provider dropped goes back to its default (only for the bot whose settings are loaded).
  if (store.cfg.voiceModel && store.bot && store.cfg.botId === store.bot.id && !ids.includes(store.cfg.voiceModel)) {
    store.cfg.voiceModel = '';
    saveCfg({ voiceModel: '' });
  }
  const current = ids.includes(store.cfg.voiceModel) ? store.cfg.voiceModel : '';
  select.textContent = '';
  select.append(new Option('Provider default', '', false, current === ''));
  for (const m of models) {
    const id = typeof m === 'string' ? m : m.id;
    if (typeof id !== 'string' || !id) continue;
    select.append(new Option(typeof m === 'string' ? m : m.name || m.id, id, false, id === current));
  }
}

// botavatar.js is being written in parallel: until it loads, the design placeholder stays.
let mountAvatar = null;
try { ({ mountAvatar } = await import('./botavatar.mjs')); } catch { /* keep the placeholder SVG */ }

const avatarHandles = new Map();
const { createSpectrum } = await import('./spectrum.mjs');
const spectrum = createSpectrum($('spectrum'));

function destroyAvatarsIn(root) {
  for (const [el, handle] of avatarHandles) {
    if (!root.contains(el)) continue;
    handle?.destroy?.();
    avatarHandles.delete(el);
  }
}

function mountInto(el, bot, size, animate = true) {
  if (!el || !bot) return;
  const old = avatarHandles.get(el);
  old?.destroy?.();
  avatarHandles.delete(el);
  if (!mountAvatar) return; // leave whatever markup is already there (design placeholder)
  el.textContent = '';
  try {
    avatarHandles.set(el, mountAvatar(el, bot, { size, animate }));
  } catch {
    avatarHandles.delete(el);
  }
}

function log(cls, text) {
  const box = $('log');
  if (!box) return;
  const empty = $('logEmpty');
  if (empty) empty.hidden = true;
  const row = document.createElement('div');
  row.className = 'b ' + cls;
  row.textContent = text; // untrusted (agent / model text)
  box.append(row);
  box.scrollTop = box.scrollHeight;
}

let tick = null;
let startedAt = 0;
function startTimer() {
  startedAt = Date.now();
  $('timer').textContent = '00:00';
  clearInterval(tick);
  tick = setInterval(() => {
    const s = Math.floor((Date.now() - startedAt) / 1000);
    $('timer').textContent = String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  }, 500);
}
function stopTimer() { clearInterval(tick); tick = null; }

function setAgent(value) {
  const agent = value === 'listening' || value === 'thinking' || value === 'speaking' ? value : 'idle';
  phone.dataset.agent = agent;
  $('stateLabel').textContent = store.state === 'idle' ? 'Ready to call' : AGENT_LABEL[value] || 'Online';
  avatarHandles.get($('chipAvatar'))?.setPose?.(agent);
  spectrum.setMode(store.state === 'connecting' ? 'connecting' : agent);
}

function setState(value) {
  const prev = store.state;
  store.state = value;
  phone.dataset.state = value;
  $('callHint').textContent = value === 'idle' ? 'Tap to call' : value === 'connecting' ? 'Calling…' : 'Tap to hang up';
  $('call').setAttribute('aria-label', value === 'idle' ? 'Call' : 'Hang up');
  const live = value === 'connected';
  $('mute').disabled = !live;
  $('msg').disabled = !live;
  $('txt').querySelector('button').disabled = !live;
  $('botChip').disabled = value !== 'idle';
  if (live) {
    resetMic($('mute'));
    startTimer();
    setAgent(phone.dataset.agent);
    log('sys', 'Call started');
  } else {
    stopTimer();
    $('timer').textContent = store.bot?.description || '';
    if (value === 'idle') { spectrum.reset(); setAgent('idle'); }
    if (value === 'connecting') spectrum.setMode('connecting');
    if (prev === 'connecting' || prev === 'connected') log('sys', 'Call ended');
  }
}

function paintAnswers() {
  const badge = $('answersBadge');
  badge.textContent = String(store.answers);
  badge.hidden = store.answers <= 0;
}

function openSheet(id) {
  closeSheets();
  if (!id) return;
  $(id).hidden = false;
  $('scrim').hidden = false;
}
function closeSheets() {
  closeDarkSelect();
  for (const id of SHEETS) $(id).hidden = true;
  $('scrim').hidden = true;
}
function openChat() {
  openSheet('chatSheet');
  store.answers = 0;
  paintAnswers();
  $('log').scrollTop = $('log').scrollHeight;
}

const shortModel = (model) => (typeof model === 'string' && model ? model.split('/').pop() : '—');

function paintBot() {
  const bot = store.bot;
  if (!bot) return;
  if (/^#[0-9a-f]{3,8}$/i.test(bot.color || '')) phone.style.setProperty('--bot', bot.color);
  $('botName').textContent = bot.name || bot.id;
  if (store.state === 'idle') {
    $('timer').textContent = bot.description || '';
    $('captionText').textContent = `Hi, I'm ${bot.name || bot.id}. Tap the green button to call me.`;
  }
  spectrum.setColor(bot.color);
  mountInto($('chipAvatar'), bot, 76);
}

function renderBotList() {
  const list = $('botList');
  destroyAvatarsIn(list);
  list.textContent = '';
  for (const bot of store.bots) {
    const item = document.createElement('li');
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'bot-row';
    row.dataset.id = bot.id;
    row.setAttribute('aria-current', String(store.bot?.id === bot.id));

    const avatar = document.createElement('span');
    avatar.className = 'row-avatar';
    const text = document.createElement('span');
    text.className = 'row-text';
    const name = document.createElement('b');
    name.textContent = bot.name || bot.id;
    const description = document.createElement('small');
    description.textContent = bot.description || '';
    text.append(name, description);
    const model = document.createElement('span');
    model.className = 'row-model';
    model.textContent = shortModel(bot.model);
    row.append(avatar, text, model);

    row.addEventListener('click', () => { selectBot(bot.id); closeSheets(); });
    item.append(row);
    list.append(item);
    mountInto(avatar, bot, 44, false);
  }
}

function renderModels() {
  const select = $('model');
  const wanted = store.model || store.bot?.model || store.defaultModel || '';
  const models = store.models.slice();
  if (wanted && !models.includes(wanted)) models.unshift(wanted);
  select.textContent = '';
  for (const model of models) select.append(new Option(model, model, false, model === wanted));
  if (!models.length) select.append(new Option('(no models)', '', true, true));
  store.model = wanted;
  $('modelLabel').textContent = MODEL_LABEL[store.provider] || MODEL_LABEL.fish;
  $('brainHint').textContent = BRAIN_HINT[store.provider] || BRAIN_HINT.fish;
}

// Switches the provider and loads its voice list (ElevenLabs offers a subset). Does not save.
async function setProvider(value) {
  store.provider = voiceOf(value);
  for (const b of $('voiceProvider').querySelectorAll('button')) b.setAttribute('aria-checked', String(b.dataset.value === store.provider));
  stopSample(); $('voicePlay').hidden = store.provider === 'openai' || store.provider === 'grok'; // no preview audio for these
  const v = await client.voices(store.provider);
  if (Array.isArray(v) && v.length) store.voices = v;
  renderVoiceModels();
}

async function selectBot(id) {
  const bot = store.bots.find((b) => b.id === id);
  if (!bot) return;
  store.bot = bot;
  const saved = savedFor(bot);
  // A provider whose key was removed falls back to Fish for this call (the saved choice stays).
  const provider = saved.provider && store.avail[saved.provider] !== false ? saved.provider : 'fish';
  await setProvider(provider);
  store.cfg = loadCfg(bot);
  store.model = saved.model || bot.model || store.defaultModel || '';
  try { localStorage.setItem(LS_BOT, bot.id); } catch { /* storage may be blocked */ }
  paintBot();
  renderBotList();
  renderVoiceModels();
  renderModels();
  renderVoice();
}

async function init() {
  const [bots, models, voices] = await Promise.all([client.runebots(), client.models(), client.voices(), fetchSettings()]);
  store.voices = voices;
  const avail = await client.providers(); // hide providers whose key is not configured
  store.avail = avail || {};
  for (const b of $('voiceProvider').querySelectorAll('button')) if (avail[b.dataset.value] === false) b.hidden = true;
  if (store.settings.options.captions === false) setCaptions(false);
  store.bots = Array.isArray(bots) ? bots : [];
  store.models = Array.isArray(models?.models) ? models.models.filter((m) => typeof m === 'string') : [];
  store.defaultModel = typeof models?.default === 'string' ? models.default : store.models[0] || '';
  let saved = '';
  try { saved = new URLSearchParams(location.search).get('bot') || localStorage.getItem(LS_BOT) || ''; } catch { /* ignore */ } // ?bot=<id> comes from the plugin's phone button
  const bot = store.bots.find((b) => b.id === saved) || store.bots[0];
  if (bot) await selectBot(bot.id);
  else renderModels();
}

// Rune's Settings may have changed this bot's settings while the page sat in the background: re-read them when the
// page comes back, unless a call is running or a local edit is still on its way.
async function resync() {
  if (store.state !== 'idle' || pending || !store.bot) return;
  await fetchSettings();
  if (store.state === 'idle' && !pending && store.bot) await selectBot(store.bot.id);
}
// A bot's look (avatar, material, color, name) edited in Rune shows here without reopening the page, even mid-call.
const LOOK = ['name', 'description', 'avatarId', 'material', 'color'];
let lookBusy = false, lookAt = 0;
async function refreshLook() {
  // A hidden page still asks once a minute: the server leaves when no page uses it.
  if (lookBusy || (document.visibilityState === 'hidden' && Date.now() - lookAt < 60_000)) return;
  lookBusy = true;
  lookAt = Date.now();
  try {
    const fresh = await client.runebots();
    if (!Array.isArray(fresh) || !fresh.length) return;
    const changed = fresh.length !== store.bots.length || fresh.some((b) => {
      const old = store.bots.find((o) => o.id === b.id);
      return !old || LOOK.some((k) => old[k] !== b[k]);
    });
    if (!changed) return;
    for (const b of fresh) {
      const old = store.bots.find((o) => o.id === b.id);
      if (old) Object.assign(old, b); else store.bots.push(b);
    }
    store.bots = store.bots.filter((o) => fresh.some((b) => b.id === o.id) || o === store.bot);
    paintBot();
    renderBotList();
  } catch { /* server restarting: try again next tick */ } finally { lookBusy = false; }
}
setInterval(refreshLook, 4000);
window.addEventListener('focus', () => { resync(); refreshLook(); });
window.addEventListener('pagehide', () => {
  flushCfg(); // the tab may close right after an edit (hang-up closes it)
  // Closed in the middle of a call: the hang-up and the transcript go out now, or the call leaves no trace in the chat.
  if (store.state !== 'idle') leaveCall(client.sessionId, takeCallLog());
});
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') resync(); });

let callTranscript = [];
let callConnectedAt = 0;

client.addEventListener('state', (e) => setState(e.detail));
client.addEventListener('agentState', (e) => setAgent(e.detail));
client.addEventListener('track', (e) => {
  spectrum.attach(e.detail.kind, e.detail.track, e.detail.read);
  if (e.detail.kind === 'agent') applySpeaker($('speaker'), document.querySelectorAll('audio[data-agent]'));
});
client.addEventListener('transcript', (e) => {
  const { who, text, interim } = e.detail || {};
  if (!text) return;
  if (who !== 'you') $('captionText').textContent = text;
  if (interim) return; // caption only; the final copy goes to the chat log
  const role = who === 'you' ? 'you' : 'agent';
  callTranscript.push({ who: role, text: String(text).trim() });
  log(role, text);
});
client.addEventListener('answer', (e) => {
  const { model, question, text, by } = e.detail || {};
  if (text && String(text).trim()) {
    callTranscript.push({ who: 'agent', text: String(text).trim() });
  }
  const item = document.createElement('div');
  item.className = 'b ans';
  const head = document.createElement('div');
  head.className = 'ah';
  head.textContent = `🧠 ${by ? `${by} · ` : ''}${model || store.model} · ${question || ''}`;
  const body = document.createElement('div');
  body.className = 'at';
  body.textContent = text || ''; // textContent: model output is untrusted
  item.append(head, body);
  $('log').append(item);
  $('log').scrollTop = $('log').scrollHeight;
  store.answers += 1;
  paintAnswers();
});
const END_LABEL = {
  agent_hangup: 'The agent hung up', agent_left: 'The agent disconnected', conversation_timeout: 'Call ended due to inactivity',
  escalated: 'Call transferred', internal_error: 'The call ended because of an error', connection_lost: 'Connection lost',
};
client.addEventListener('ended', (e) => {
  const text = END_LABEL[e.detail?.reason] || 'The call ended';
  $('captionText').textContent = text;
  log('sys', text);
});
// A bot wants to run something that needs the user's OK: a card in the chat with Allow once / Reject.
const approvalCards = new Map(); // id -> { item, status, buttons }
function settleCard(id, text) {
  const card = approvalCards.get(id);
  if (!card || card.settled) return;
  card.settled = true;
  for (const b of card.buttons) b.disabled = true;
  card.status.textContent = text;
}
client.addEventListener('approval', (e) => {
  const q = e.detail || {};
  const item = document.createElement('div');
  item.className = 'b apr';
  const head = document.createElement('div');
  head.className = 'ah';
  head.textContent = `⚠ ${q.bot || 'The bot'} needs your OK`; // untrusted text: textContent only
  const what = document.createElement('pre');
  what.className = 'aw';
  what.textContent = approvalText(q);
  what.tabIndex = 0; // it scrolls: the keyboard must reach the end too
  const actions = document.createElement('div');
  actions.className = 'apr-actions';
  const allow = document.createElement('button'); allow.type = 'button'; allow.className = 'apr-allow'; allow.textContent = 'Allow once';
  const reject = document.createElement('button'); reject.type = 'button'; reject.className = 'apr-reject'; reject.textContent = 'Reject';
  const status = document.createElement('span'); status.className = 'apr-status';
  actions.append(allow, reject, status);
  item.append(head, what, actions);
  $('log').append(item);
  approvalCards.set(q.id, { item, status, buttons: [allow, reject], settled: false });
  const decide = async (decision) => {
    const card = approvalCards.get(q.id);
    if (!card || card.settled) return;
    card.settled = true; // claimed now: a spoken answer cannot pick this card while the decision is in flight
    for (const b of [allow, reject]) b.disabled = true;
    const ok = await client.decide(q.id, decision).catch(() => false);
    card.status.textContent = !ok ? 'No longer waiting' : decision === 'once' ? 'Allowed' : 'Rejected';
    approvalCards.delete(q.id);
  };
  allow.addEventListener('click', () => decide('once'));
  reject.addEventListener('click', () => decide('reject'));
  $('captionText').textContent = 'Approval needed: allow or reject it in the chat.';
  openChat();
});
client.addEventListener('approvals', (e) => {
  const pending = new Set(e.detail || []);
  for (const id of [...approvalCards.keys()]) if (!pending.has(id)) { settleCard(id, 'Expired'); approvalCards.delete(id); }
});
client.addEventListener('state', (e) => { if (e.detail === 'idle') for (const id of [...approvalCards.keys()]) { settleCard(id, 'Call ended'); approvalCards.delete(id); } });
// Hanging up closes the call tab (the plugin opens it only for the call). A start that never connected keeps the tab,
// so its error stays readable. window.close() is a no-op where the browser refuses it.
let callStarted = false;
let callErrored = false;
function takeCallLog() {
  if (!callConnectedAt && callTranscript.length === 0) return null;
  const durationSec = callConnectedAt ? Math.max(0, Math.round((Date.now() - callConnectedAt) / 1000)) : 0;
  const transcript = callTranscript.slice();
  callTranscript = [];
  callConnectedAt = 0;
  if (transcript.length === 0 && durationSec < 2) return null;
  return {
    botId: store.bot?.id || '',
    botName: store.bot?.name || '',
    provider: store.provider || 'fish',
    durationSec,
    transcript,
  };
}
function flushCallLog() {
  const entry = takeCallLog();
  if (entry) sendCallLog(entry).then((ok) => { if (!ok) log('sys', '⚠ The transcript of this call could not be saved.'); });
}
client.addEventListener('state', (e) => {
  if (e.detail === 'connecting') { callStarted = true; callTranscript = []; callConnectedAt = 0; }
  if (e.detail === 'connected') { callStarted = true; callConnectedAt = Date.now(); }
  if (e.detail !== 'idle' || !callStarted) return;
  const failed = callErrored;
  callStarted = false;
  callErrored = false;
  flushCallLog();
  // Its own browser window closes itself; after an error it stays, so the reason can be read.
  if (inAppWindow && !failed && store.settings.options.closeOnHangup !== false) setTimeout(closeAppWindow, 800);
  // Do not call window.close() here: inside Rune's embedded WebView it destroys the renderer process
  // ("This page stopped working"). plugin.js closes the tab when the server tells it about the hang-up.
});
client.addEventListener('error', () => { callErrored = true; });
client.addEventListener('state', (e) => { if (e.detail === 'connected' && store.settings.options.openChat === true) openChat(); });
// Start errors must be visible: the chat is hidden by default, so they also go to the caption.
const MIC_HINT = 'Allow the microphone for this page (the mic icon in the address bar), then tap to call again.';
function callFailed(value) {
  const detail = errorText(value);
  const mic = /microphone|permission|denied|notallowed|mediadevices/i.test(detail); // getUserMedia rejected
  const lead = store.state === 'connected' ? 'Call error' : 'Could not start the call';
  $('captionText').textContent = mic ? `${lead}: the microphone is blocked. ${MIC_HINT}` : `${lead}: ${detail}`;
  log('sys', '⚠ ' + detail);
}
client.addEventListener('error', (e) => callFailed(e.detail));

$('call').addEventListener('click', () => {
  if (store.state !== 'idle') { client.stop(); return; }
  if (!store.bot) return;
  stopSample();
  client.start({ runeBotId: store.bot.id, provider: store.provider, model: store.model || undefined, voiceId: store.cfg.voiceId || undefined, voiceModel: store.cfg.voiceModel || undefined, instructions: store.cfg.instructions })
    .catch((err) => { callErrored = true; callFailed(err); });
});
$('close').addEventListener('click', () => {
  if (SHEETS.some((id) => !$(id).hidden)) { closeSheets(); return; }
  if (store.state !== 'idle') client.stop();
  // Ask the plugin to close Rune's browser tab cleanly (calling window.close() crashes the embedded WebView).
  if (inAppWindow) { setTimeout(closeAppWindow, 300); return; } // the call log goes out first (keepalive)
  fetch('/api/close', { method: 'POST', headers: POST_HEADERS, body: JSON.stringify({ botId: store.bot?.id || '' }) }).catch(() => {});
});
$('botChip').addEventListener('click', () => openSheet('botSheet'));
$('settings').addEventListener('click', () => { renderModels(); openSheet('brainSheet'); });
$('answersBtn').addEventListener('click', () => {
  if (!$('chatSheet').hidden) closeSheets();
  else openChat();
});
$('chatClose').addEventListener('click', closeSheets);
$('scrim').addEventListener('click', closeSheets);

const providerButtons = [...$('voiceProvider').querySelectorAll('button')].map((b) => [b, () => b.dataset.value]);
for (const [button, next] of providerButtons) {
  button.addEventListener('click', async () => {
    if (button.disabled) return;
    const p = setProvider(next());
    renderModels();
    await p;
    if (!store.voices.some((x) => x.id === store.cfg.voiceId)) store.cfg.voiceId = store.voices[0]?.id || '';
    renderVoice();
    saveCfg({ provider: store.provider, voiceId: store.cfg.voiceId });
  });
}
$('model').addEventListener('change', () => { store.model = $('model').value; saveCfg({ model: store.model }); });

for (const button of $('lang').querySelectorAll('button')) {
  button.addEventListener('click', () => {
    const first = store.voices.find((v) => v.lang === button.dataset.value);
    if (!first || first.lang === voiceLang()) return;
    store.cfg.voiceId = first.id;
    saveCfg({ voiceId: first.id, lang: first.lang });
    renderVoice();
  });
}
$('voice').addEventListener('change', () => { stopSample(); store.cfg.voiceId = $('voice').value; saveCfg({ voiceId: store.cfg.voiceId }); });
$('voiceModel').addEventListener('change', () => { store.cfg.voiceModel = $('voiceModel').value; saveCfg({ voiceModel: store.cfg.voiceModel }); });
$('instr').addEventListener('input', () => { store.cfg.instructions = $('instr').value; saveCfg({ instructions: instructionsToSave() }); });
$('instrReset').addEventListener('click', () => {
  if (!store.bot) return;
  store.cfg.instructions = defaultInstructions(store.bot, voiceLang());
  saveCfg({ instructions: '' });
  renderVoice();
});
let sample = null;
const stopSample = () => { if (sample) { sample.pause(); sample = null; } $('voicePlay').removeAttribute('aria-pressed'); $('voicePlay').setAttribute('aria-label', 'Play voice sample'); };
$('voicePlay').addEventListener('click', async () => {
  const button = $('voicePlay');
  if (sample) { stopSample(); return; } // second tap stops the preview
  button.setAttribute('aria-busy', 'true');
  try {
    const url = await client.voiceSample(store.cfg.voiceId, store.provider);
    if (url) {
      const audio = new Audio(url); sample = audio;
      audio.addEventListener('ended', () => { if (sample === audio) stopSample(); });
      await audio.play();
      button.setAttribute('aria-pressed', 'true'); button.setAttribute('aria-label', 'Stop voice sample');
    }
  } catch { stopSample(); /* sample unavailable or autoplay blocked */ }
  button.removeAttribute('aria-busy');
});

$('mute').addEventListener('click', async () => {
  const muted = $('mute').getAttribute('aria-pressed') !== 'true';
  setPressed($('mute'), muted, MIC_LABELS);
  try { await client.setMuted(muted); } catch (err) { log('sys', '⚠ ' + String(err?.message || err)); }
});
$('speaker').addEventListener('click', () => {
  setPressed($('speaker'), $('speaker').getAttribute('aria-pressed') !== 'true', SPEAKER_LABELS);
  applySpeaker($('speaker'), document.querySelectorAll('audio[data-agent]'));
});
function setCaptions(on) {
  phone.classList.toggle('captions-off', !on);
  $('toggleCaption').setAttribute('aria-pressed', String(!on));
  $('toggleCaption').setAttribute('aria-label', on ? 'Hide captions' : 'Show captions');
}
$('toggleCaption').addEventListener('click', () => setCaptions(phone.classList.contains('captions-off')));
$('txt').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = $('msg');
  const text = input.value.trim();
  if (!text || store.state !== 'connected') return;
  Promise.resolve(client.sendText(text)).catch((err) => log('sys', '⚠ ' + String(err?.message || err)));
  callTranscript.push({ who: 'you', text });
  log('you', text);
  input.value = '';
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && (SHEETS.some((id) => !$(id).hidden) || !$('scrim').hidden)) closeSheets();
});

$('mute').setAttribute('aria-pressed', 'false');
$('speaker').setAttribute('aria-pressed', 'false');
$('toggleCaption').setAttribute('aria-pressed', 'false');
setAgent('idle');
paintAnswers();

// ?autocall=1 comes from the plugin's green phone (the user asked for the call): dial as soon as the bot is loaded.
// The flag is dropped from the address first so a reload does not dial again.
let autocall = false;
try {
  const url = new URL(location.href);
  autocall = url.searchParams.get('autocall') === '1';
  if (autocall) { url.searchParams.delete('autocall'); history.replaceState(null, '', url); }
} catch { /* ignore */ }
init()
  .then(() => { if (autocall && store.settings.options.autoDial !== false && store.bot && store.state === 'idle') $('call').click(); })
  .catch((err) => log('sys', '⚠ ' + String(err?.message || err)));
