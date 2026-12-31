// ElevenLabsClient: call logic for ElevenLabs Agents over WebRTC through the official SDK.
// Same public API and the same events as CallClient/OpenAIClient, so the page can use any of them.
// The SDK is loaded lazily (and swappable in tests) and no key lives here: the server mints a
// short-lived conversation token, so the device only ever gets that token.
// The model leaks its reasoning into the spoken text (<thought>, <thinking>, "y_thought ..."): drop it before the chat sees it.
const THOUGHT_BLOCK = /<(thought|thinking)>[\s\S]*?<\/\1>/gi;
const THOUGHT_LEAD = /^(?:y_thought\b[:\s-]*|thought\s*:\s*)/i;

export function cleanAgentText(raw) {
  let text = (typeof raw === 'string' ? raw : String(raw ?? '')).replace(THOUGHT_BLOCK, ' ');
  // One leaked prefix can hide another ("y_thought: thought: ..."), so peel them off until none is left.
  for (let i = 0; i < 5; i++) {
    const next = text.trim().replace(THOUGHT_LEAD, '');
    if (next === text) break;
    text = next;
  }
  return text.trim();
}

export class ElevenLabsClient extends EventTarget {
  static loader = () => import('./vendor/elevenlabs-client.mjs');

  #conv = null; #sid = null; #base = '';
  #live = false; #ended = false; #connected = false; #thinking = false; #polling = false;
  #stream = null; #mic = null;
  #turn = 0; // grows on each start and each end: a start that finds another number was hung up while it waited

  constructor(base = '') { super(); this.#base = base; }
  get active() { return this.#live; }
  get sessionId() { return this.#sid; }
  #emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
  async #api(p, body) {
    const r = await fetch(this.#base + p, { method: body === undefined ? 'GET' : 'POST', headers: { 'x-rune-call': '1', 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await r.json().catch(() => ({})); return { ok: r.ok, status: r.status, data };
  }
  runebots() { return this.#api('/api/runebots').then((r) => (r.ok && Array.isArray(r.data) ? r.data : [])); }
  models() { return this.#api('/api/models').then((r) => r.data); }
  voices() { return this.#api('/api/voices').then((r) => (r.ok && Array.isArray(r.data) ? r.data : [])); }
  voiceSample(id) { return this.#api(`/api/voice-sample/${id}`).then((r) => (r.ok ? r.data.url || '' : '')); }

  async start({ runeBotId, model, voiceId, voiceModel, instructions } = {}) {
    if (this.#live) return;
    this.#live = true;
    const turn = ++this.#turn;
    const gone = () => this.#turn !== turn;
    this.#emit('state', 'connecting');
    try {
      // Our own capture: the SDK keeps its mic stream private but the page needs a real track.
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      if (gone()) { for (const t of stream?.getTracks?.() || []) t.stop(); return; }
      this.#stream = stream;
      this.#mic = this.#stream?.getAudioTracks?.()[0] || null;
      if (this.#mic) this.#emit('track', { kind: 'mic', track: this.#mic });
      const r = await this.#api('/api/elevenlabs/session', { runeBotId, model, voiceId, voiceModel, instructions });
      const sid = r.data?.session_id ?? null;
      if (gone()) { if (r.ok && sid) await this.#api(`/api/end/${sid}`, {}).catch(() => {}); return; }
      if (!r.ok) { this.#emit('error', `session ${r.status}: ${JSON.stringify(r.data)}`); await this.stop(); return; }
      this.#sid = sid;
      const { Conversation } = await ElevenLabsClient.loader();
      if (gone()) return;
      const conv = await Conversation.startSession({
        conversationToken: r.data?.conversation_token ?? '',
        connectionType: 'webrtc',
        overrides: r.data?.overrides,
        dynamicVariables: { ...(r.data?.dynamic_variables || {}), rune_sid: sid }, // our sid last: it must be the one the think call sends back
        clientTools: {
          think_with_opencode: async (params) => {
            this.#think();
            const question = typeof params?.question === 'string' ? params.question : '';
            const context = typeof params?.context === 'string' ? params.context : '';
            const tr = await this.#api(`/api/elevenlabs/think/${sid}`, { question, context }).catch(() => null);
            // Relay the server's own status/summary whenever it sent one (200 done, 400 rejected, 503 bridge down, ...).
            const body = tr?.data && typeof tr.data === 'object' ? tr.data : null;
            const payload = body && typeof body.summary === 'string' && body.summary
              ? {
                  status: typeof body.status === 'string' && body.status ? body.status : 'failed',
                  summary: body.summary,
                  ...(typeof body.note === 'string' && body.note ? { note: body.note } : {}),
                }
              : { status: 'failed', summary: 'I could not do that right now.' };
            return JSON.stringify(payload);
          },
        },
        onConnect: () => { if (!gone()) this.#onConnect(); },
        onDisconnect: (info) => { if (!gone()) this.#onDisconnect(info); },
        onMessage: (m) => { if (!gone()) this.#onMessage(m); },
        onModeChange: (m) => { if (!gone()) this.#onMode(m); },
        onStatusChange: (s) => { if (!gone()) this.#onStatus(s); },
        onError: (m) => { if (!gone()) this.#onError(m); },
        onDebug: (e) => { if (!gone()) this.#onDebug(e); },
      });
      // Hung up while the session was opening: nobody else holds it, so it would keep the microphone and the bill running.
      if (gone()) { try { await conv?.endSession(); } catch {} return; }
      this.#conv = conv;
    } catch (e) {
      if (gone()) return;
      this.#emit('error', String(e?.message || e));
      await this.stop();
    }
  }

  #stopMic() {
    try { this.#mic?.stop(); } catch {}
    for (const t of this.#stream?.getTracks?.() || []) { try { t.stop(); } catch {} }
    this.#mic = this.#stream = null;
  }

  // The session is up: the SDK plays the agent's audio itself, so we hand over a spectrum reader.
  #onConnect() {
    if (!this.#live || this.#ended || this.#connected) return;
    this.#connected = true;
    this.#emit('state', 'connected');
    this.#emit('track', { kind: 'agent', track: null, read: () => this.#conv?.getOutputByteFrequencyData?.() ?? null });
    const sid = this.#sid;
    if (sid) this.#poll(sid).catch(() => {});
  }

  #onStatus(info) {
    // connected arrives on both onConnect and onStatusChange; onConnect dedupes.
    if (info?.status === 'connected') this.#onConnect();
  }

  #onMessage(m) {
    // The user's own words are shown as-is; the agent's may carry leaked thinking.
    const text = m?.role === 'user'
      ? (typeof m?.message === 'string' ? m.message : String(m?.message ?? ''))
      : cleanAgentText(m?.message);
    if (!text.trim()) return;
    this.#emit('transcript', { who: m?.role === 'user' ? 'you' : 'agent', text });
  }

  #onMode(m) {
    const mode = m?.mode;
    if (mode === 'speaking') { this.#thinking = false; this.#emit('agentState', 'speaking'); }
    else if (mode === 'listening') { this.#thinking = false; this.#emit('agentState', 'listening'); }
  }

  // There is no native "thinking" mode: it is synthesised from tool events and cleared by the next mode change.
  #think() {
    if (!this.#live || this.#thinking) return;
    this.#thinking = true;
    this.#emit('agentState', 'thinking');
  }

  #onDebug(ev) {
    if (!ev || typeof ev !== 'object') return;
    this.#emit('event', ev);
    const type = ev.type ?? ev.event_type ?? '';
    if (type === 'agent_tool_response') { this.#think(); return; }
    if (type === 'agent_tool_request') {
      const name = ev.tool_name ?? ev.toolName ?? ev.name ?? '';
      if (!name || String(name) === 'think_with_opencode') this.#think();
    }
  }

  #onError(m) { this.#emit('error', typeof m === 'string' ? m : String(m?.message || m)); }

  #onDisconnect(info) {
    if (!this.#live || this.#ended) return;
    const raw = info?.reason ?? '';
    const reason = raw === 'user' ? 'user_hangup' : raw === 'agent' ? 'agent_hangup' : 'connection_lost';
    this.#emit('ended', { reason });
    this.#cleanup();
  }

  // Long answers written by the OpenCode "thinking" tool arrive here (the voice only says the short summary).
  async #poll(sid) {
    if (this.#polling) return;
    this.#polling = true;
    let after = 0; const seen = new Set();
    try {
      while (this.#live && this.#sid === sid) {
        const r = await this.#api(`/api/answers/${sid}?after=${after}`).catch(() => null);
        if (r?.ok && Array.isArray(r.data)) for (const a of r.data) { after = Math.max(after, a.id); this.#emit('answer', a); }
        // Actions a bot is waiting on (e.g. a shell command): shown as cards the user allows or rejects.
        const ap = await this.#api(`/api/approvals/${sid}`).catch(() => null);
        if (ap?.ok && Array.isArray(ap.data)) {
          for (const q of ap.data) if (!seen.has(q.id)) { seen.add(q.id); this.#emit('approval', q); }
          this.#emit('approvals', ap.data.map((q) => q.id)); // ids still pending: the page expires the rest
        }
        await new Promise((ok) => setTimeout(ok, 1500));
      }
    } finally { this.#polling = false; }
  }

  #cleanup() {
    this.#turn++;
    const was = this.#live || !!this.#conv || !!this.#sid;
    const sid = this.#sid;
    this.#live = false; this.#ended = false; this.#connected = false; this.#thinking = false; this.#polling = false;
    this.#stopMic();
    this.#conv = this.#sid = null;
    if (sid) this.#api(`/api/end/${sid}`, {}).catch(() => {}); // ours: stop tracking; billing already stopped
    if (was) this.#emit('state', 'idle');
  }

  // Billing is per minute, so the session is ended on every path, even after an error.
  async stop() {
    this.#turn++;
    const conv = this.#conv; const sid = this.#sid;
    this.#ended = true; // the disconnect caused by endSession is not a hangup
    try { await conv?.endSession(); } catch {}
    this.#stopMic();
    this.#sid = null; // #cleanup must not post twice
    if (sid) { try { await this.#api(`/api/end/${sid}`, {}); } catch {} }
    this.#cleanup();
  }

  decide(id, decision) { return this.#sid ? this.#api(`/api/approvals/${this.#sid}/${id}`, { decision: decision === 'once' ? 'once' : 'reject' }).then((r) => !!r.data?.ok) : Promise.resolve(false); }

  setMuted(m) {
    const muted = !!m;
    try { this.#conv?.setMicMuted?.(muted); } catch {}
    if (this.#mic) this.#mic.enabled = !muted;
  }

  sendText(text) { try { this.#conv?.sendUserMessage?.(String(text)); } catch {} }
}
