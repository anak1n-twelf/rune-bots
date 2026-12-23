// GrokClient: call logic for the xAI Grok Voice Agent Realtime API over a plain WebSocket.
// Same public API and the same events as CallClient / OpenAIClient / ElevenLabsClient, so the page can use any of them.
// No API key lives here: the server mints a short-lived client secret and sends the session object, and the browser
// connects straight to xAI. Audio is raw PCM16 mono at 24 kHz both ways.
const WS_URL = 'wss://api.x.ai/v1/realtime';
const RATE = 24000;
const POST = { 'x-rune-call': '1', 'content-type': 'application/json' };

function base64ToBytes(b64) {
  const bin = atob(String(b64 || ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToBase64(bytes) {
  let s = '';
  const CHUNK = 0x8000; // String.fromCharCode takes the arguments in chunks
  for (let i = 0; i < bytes.length; i += CHUNK) {
    s += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  }
  return btoa(s);
}

// The speaker toggle in the call page (aria-pressed="true" means muted) gates the agent's audio.
function speakerMuted() {
  const btn = document.getElementById('speaker');
  return !!btn && btn.getAttribute('aria-pressed') === 'true';
}

export class GrokClient extends EventTarget {
  #ws = null; #sid = null; #base = '';
  #live = false; #wasLive = false; #connected = false;
  #stream = null; #ctx = null; #proc = null; #src = null; #sink = null; #out = null;
  #muted = false; #playhead = 0; #nodes = new Set(); #polling = false;
  #seenApprovals = new Set(); #seenCalls = new Set(); #after = 0;

  constructor(base = '') { super(); this.#base = base; }
  get active() { return this.#live; }

  #emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }

  async #api(p, body) {
    const r = await fetch(this.#base + p, {
      method: body === undefined ? 'GET' : 'POST',
      headers: body === undefined ? { 'x-rune-call': '1' } : POST,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await r.json().catch(() => ({}));
    return { ok: r.ok, status: r.status, data };
  }

  voices() { return this.#api('/api/voices?provider=grok').then((r) => (r.ok && Array.isArray(r.data) ? r.data : [])); }

  async start({ runeBotId, model, voiceId, voiceModel, instructions } = {}) {
    if (this.#live) return;
    this.#live = true;
    this.#wasLive = true;
    this.#muted = false;
    this.#after = 0;
    this.#seenApprovals.clear();
    this.#seenCalls.clear();
    this.#emit('state', 'connecting');
    try {
      const r = await this.#api('/api/grok/session', { runeBotId, model, voiceId, voiceModel, instructions });
      if (!r.ok) { this.#emit('error', `session ${r.status}: ${JSON.stringify(r.data)}`); await this.stop(); return; }
      if (!this.#live) return;
      const sid = r.data?.session_id ?? null;
      const secret = typeof r.data?.client_secret === 'string' ? r.data.client_secret : '';
      this.#sid = sid;
      if (!sid || !secret) { this.#emit('error', 'the grok session is missing its client secret'); await this.stop(); return; }
      const ws = new WebSocket(WS_URL, ['xai-client-secret.' + secret]);
      this.#ws = ws;
      ws.onopen = () => this.#onOpen(r.data?.session ?? null);
      ws.onmessage = (e) => this.#onMessage(e?.data);
      ws.onerror = () => { if (this.#live) this.#emit('error', 'the grok connection failed'); };
      ws.onclose = () => {
        if (!this.#live) return;
        this.#emit('error', 'the grok connection was lost');
        this.#shutdown({ post: true });
      };
    } catch (e) {
      this.#emit('error', String(e?.message || e));
      await this.stop();
    }
  }

  async #onOpen(session) {
    if (!this.#live || this.#ws?.readyState !== WebSocket.OPEN) return;
    if (session) this.#send({ type: 'session.update', session });
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      if (!this.#live) { for (const t of stream.getTracks()) { try { t.stop(); } catch {} } return; }
      this.#stream = stream;
      const track = stream.getAudioTracks()[0] || null;
      if (track) this.#emit('track', { kind: 'mic', track });
      await this.#startAudio(stream);
      if (!this.#live) return;
      this.#connected = true;
      this.#emit('state', 'connected');
      this.#emit('agentState', 'listening');
      if (this.#sid) this.#poll(this.#sid).catch(() => {});
    } catch (e) {
      this.#emit('error', String(e?.message || e));
      await this.stop();
    }
  }

  // One AudioContext for both directions: the mic is resampled to 24 kHz and playback runs at 24 kHz natively.
  async #startAudio(stream) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    let ctx;
    try { ctx = new Ctx({ sampleRate: RATE }); } catch { ctx = new Ctx(); }
    this.#ctx = ctx;
    if (ctx.state === 'suspended') await ctx.resume().catch(() => {});
    const out = ctx.createGain();
    out.gain.value = speakerMuted() ? 0 : 1;
    out.connect(ctx.destination);
    this.#out = out;
    this.#playhead = 0;
    const src = ctx.createMediaStreamSource(stream);
    const proc = ctx.createScriptProcessor(4096, 1, 1);
    const sink = ctx.createGain(); // silent: the processor only needs a path to the destination to run
    sink.gain.value = 0;
    proc.onaudioprocess = (e) => this.#onMic(e);
    src.connect(proc);
    proc.connect(sink);
    sink.connect(ctx.destination);
    this.#src = src; this.#proc = proc; this.#sink = sink;
  }

  #onMic(e) {
    if (!this.#live || this.#muted || this.#ws?.readyState !== WebSocket.OPEN) return;
    const input = e?.inputBuffer?.getChannelData?.(0);
    if (!input || !input.length) return;
    this.#send({ type: 'input_audio_buffer.append', audio: this.#pcm16(input) });
  }

  #pcm16(input) {
    const rate = this.#ctx?.sampleRate || RATE;
    const n = rate === RATE ? input.length : Math.max(1, Math.floor(input.length * RATE / rate));
    const out = new Int16Array(n);
    for (let i = 0; i < n; i++) {
      const x = rate === RATE ? input[i] : input[Math.min(input.length - 1, Math.floor(i * rate / RATE))] || 0;
      const s = Math.max(-1, Math.min(1, x));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return bytesToBase64(new Uint8Array(out.buffer));
  }

  // Gapless playback: every delta is scheduled right after the previous one on the same AudioContext.
  #enqueue(b64) {
    const ctx = this.#ctx;
    if (!ctx || !this.#out || !b64) return;
    const bytes = base64ToBytes(b64);
    const count = bytes.byteLength >> 1;
    if (!count) return;
    const buffer = ctx.createBuffer(1, count, RATE);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < count; i++) data[i] = view.getInt16(i * 2, true) / 32768;
    this.#out.gain.value = speakerMuted() ? 0 : 1;
    const node = ctx.createBufferSource();
    node.buffer = buffer;
    node.connect(this.#out);
    const at = Math.max(this.#playhead, ctx.currentTime + 0.02);
    try { node.start(at); } catch { return; }
    this.#playhead = at + buffer.duration;
    this.#nodes.add(node);
    node.onended = () => {
      this.#nodes.delete(node);
      if (this.#live && this.#nodes.size === 0) this.#emit('agentState', 'listening');
    };
    this.#emit('agentState', 'speaking');
  }

  // Barge-in: the user started talking, so the queued agent audio goes away at once.
  #stopAudio() {
    for (const node of [...this.#nodes]) { try { node.onended = null; node.stop(); } catch {} }
    this.#nodes.clear();
    this.#playhead = 0;
  }

  #onMessage(raw) {
    let ev;
    try { ev = JSON.parse(typeof raw === 'string' ? raw : ''); } catch { return; }
    this.#emit('event', ev);
    switch (ev?.type) {
      case 'response.output_audio.delta':
      case 'response.audio.delta':
        this.#enqueue(ev.delta ?? ev.audio ?? '');
        break;
      case 'input_audio_buffer.speech_started':
        this.#stopAudio();
        this.#emit('agentState', 'listening');
        break;
      case 'conversation.item.input_audio_transcription.completed': {
        const text = ev.transcript ?? ev.text ?? '';
        if (String(text).trim()) this.#emit('transcript', { who: 'you', text });
        break;
      }
      case 'response.output_audio_transcript.done':
      case 'response.audio_transcript.done': {
        const text = String(ev.transcript ?? '');
        if (text.trim()) this.#emit('transcript', { who: 'agent', text });
        break;
      }
      case 'response.function_call_arguments.done':
        this.#onTool(ev);
        break;
      case 'error':
        this.#emit('error', ev?.error?.message ?? 'unknown error');
        break;
      default:
        break;
    }
  }

  async #onTool(ev) {
    const callId = ev?.call_id;
    if (!callId) return;
    if (this.#seenCalls.has(callId)) return; // one run and one answer per call id, however often the event is redelivered
    this.#seenCalls.add(callId);
    if (ev.name === 'end_call') {
      this.#send({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: callId, output: JSON.stringify({ status: 'done', summary: 'Call ended.' }) } });
      // Let the queued goodbye audio finish playing first: stop() tears down the socket and every scheduled node.
      const until = Date.now() + 4000;
      while (this.#live && this.#nodes.size && Date.now() < until) await new Promise((ok) => setTimeout(ok, 50));
      await this.stop();
      return;
    }
    if (ev.name !== 'think_with_opencode') return;
    let args = {};
    try { args = JSON.parse(ev.arguments || '{}') || {}; } catch { /* empty args */ }
    const question = typeof args.question === 'string' ? args.question : '';
    const context = typeof args.context === 'string' ? args.context : '';
    this.#emit('agentState', 'thinking');
    let res = null;
    try { res = this.#sid ? (await this.#api(`/api/grok/think/${this.#sid}`, { question, context })).data : null; } catch { res = null; }
    if (!this.#live) return;
    // Relay the server's own status/summary whenever it sent one (200 done, 400 rejected, 503 bridge down, ...);
    // error-shaped or empty bodies (404 {error}, {}) become a plain failure the model can say, never raw JSON.
    const output = JSON.stringify(
      res && typeof res === 'object' && typeof res.summary === 'string' && res.summary
        ? {
            status: typeof res.status === 'string' && res.status ? res.status : 'failed',
            summary: res.summary,
            ...(typeof res.note === 'string' && res.note ? { note: res.note } : {}),
          }
        : { status: 'failed', summary: 'I could not do that right now.' },
    );
    this.#send({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: callId, output } });
    this.#send({ type: 'response.create' });
  }

  // Long answers written by the OpenCode "thinking" tool arrive here (the voice only says the short summary).
  async #poll(sid) {
    if (this.#polling) return;
    this.#polling = true;
    try {
      while (this.#live && this.#sid === sid) {
        const r = await this.#api(`/api/answers/${sid}?after=${this.#after}`).catch(() => null);
        if (r?.ok && Array.isArray(r.data)) {
          for (const a of r.data) {
            this.#after = Math.max(this.#after, Number(a.id) || 0);
            this.#emit('answer', a);
          }
        }
        // Actions a bot is waiting on (e.g. a shell command): shown as cards the user allows or rejects.
        const ap = await this.#api(`/api/approvals/${sid}`).catch(() => null);
        if (ap?.ok && Array.isArray(ap.data)) {
          for (const q of ap.data) if (!this.#seenApprovals.has(q.id)) { this.#seenApprovals.add(q.id); this.#emit('approval', q); }
          this.#emit('approvals', ap.data.map((q) => q.id));
        }
        if (!this.#live || this.#sid !== sid) break;
        await new Promise((ok) => setTimeout(ok, 1500));
      }
    } finally { this.#polling = false; }
  }

  #send(msg) {
    const ws = this.#ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    try { ws.send(JSON.stringify(msg)); } catch { /* socket already going away */ }
  }

  setMuted(muted) {
    this.#muted = !!muted;
    for (const t of this.#stream?.getAudioTracks?.() || []) t.enabled = !this.#muted;
  }

  sendText(text) {
    const clean = String(text || '').trim();
    if (!clean || !this.#sid) return;
    this.#send({ type: 'conversation.item.create', item: { type: 'message', role: 'user', content: [{ type: 'input_text', text: clean }] } });
    this.#send({ type: 'response.create' });
  }

  decide(id, decision) {
    return this.#sid
      ? this.#api(`/api/approvals/${this.#sid}/${id}`, { decision: decision === 'once' ? 'once' : 'reject' }).then((r) => !!r.data?.ok)
      : Promise.resolve(false);
  }

  async stop() {
    const sid = this.#sid;
    this.#shutdown({ post: false });
    if (sid) { try { await this.#api(`/api/end/${sid}`, {}); } catch { /* best effort */ } }
  }

  #shutdown({ post }) {
    const sid = this.#sid;
    const had = this.#wasLive;
    this.#live = false;
    this.#wasLive = false;
    this.#connected = false;
    this.#sid = null;
    this.#muted = false;
    this.#polling = false;
    const ws = this.#ws; this.#ws = null;
    try { ws?.close(); } catch {}
    this.#stopAudio();
    this.#stopMic();
    this.#closeCtx();
    if (had) {
      this.#emit('agentState', 'idle');
      this.#emit('state', 'idle');
    }
    if (post && sid) this.#api(`/api/end/${sid}`, {}).catch(() => {});
  }

  #stopMic() {
    if (this.#proc) { try { this.#proc.onaudioprocess = null; this.#proc.disconnect(); } catch {} }
    if (this.#src) { try { this.#src.disconnect(); } catch {} }
    if (this.#sink) { try { this.#sink.disconnect(); } catch {} }
    this.#proc = this.#src = this.#sink = null;
    for (const t of this.#stream?.getTracks?.() || []) { try { t.stop(); } catch {} }
    this.#stream = null;
  }

  #closeCtx() {
    const ctx = this.#ctx;
    this.#ctx = null;
    this.#out = null;
    this.#playhead = 0;
    if (ctx) { try { ctx.close(); } catch {} }
  }
}
