// CallClient: all call logic, no DOM beyond audio elements. Reusable by the Rune plugin page.
async function micPermission() {
  try { return (await navigator.permissions.query({ name: 'microphone' })).state; } catch (e) { return 'unknown: ' + String(e?.message || e); }
}
export class CallClient extends EventTarget {
  // Loaded for the call, so a page whose copy fails to load still works with the other providers.
  static loader = () => import('./vendor/livekit-client.mjs');
  #room = null; #sid = null; #base; #starting = false;
  #turn = 0; // grows on each start and each end: a start that finds another number was hung up while it waited
  constructor(base = '') { super(); this.#base = base; }
  get active() { return !!this.#room; }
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
  async start({ runeBotId, provider, model, voiceId, voiceModel, instructions } = {}) {
    if (this.#room || this.#starting) return;
    this.#starting = true;
    const turn = ++this.#turn;
    const gone = () => this.#turn !== turn;
    try { await this.#start({ runeBotId, provider, model, voiceId, voiceModel, instructions }, gone); } finally { if (!gone()) this.#starting = false; }
  }
  async #start({ runeBotId, provider, model, voiceId, voiceModel, instructions }, gone) {
    this.#emit('state', 'connecting');
    let Room, RoomEvent;
    try { ({ Room, RoomEvent } = await CallClient.loader()); } // before the session, which is billed once it exists
    catch (e) { if (gone()) return; this.#emit('error', `voice library: ${String(e?.message || e)}`); this.#emit('state', 'idle'); return; }
    if (gone()) return;
    const r = await this.#api('/api/session', { runeBotId, provider, model, voiceId, voiceModel, instructions });
    if (gone()) { if (r.ok && r.data.session_id) await this.#api(`/api/end/${r.data.session_id}`, {}).catch(() => {}); return; } // hung up while it was made: end what is billed
    if (!r.ok) { this.#emit('error', `session ${r.status}: ${JSON.stringify(r.data)}`); this.#emit('state', 'idle'); return; }
    this.#sid = r.data.session_id;
    const room = new Room({ audioCaptureDefaults: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    this.#room = room;
    room.on(RoomEvent.DataReceived, (p, _pp, _k, topic) => {
      if (topic !== 'agent-event') return;
      let ev; try { ev = JSON.parse(new TextDecoder().decode(p)); } catch { return; }
      this.#emit('event', ev);
      // The agent (or Fish) ended the call: hang up on our side too instead of staying "listening".
      if (ev?.type === 'session.ended') { this.#end(ev.reason || 'agent_hangup'); return; }
      // Fish Client Tools (zero-tunnel): the agent invokes think_with_opencode over LiveKit and expects client_tool.result.
      if (ev?.type === 'client_tool.call') this.#handleClientTool(room, ev);
    });
    // The agent leaving the room means the call is over, even when no session.ended message arrived.
    room.on(RoomEvent.ParticipantDisconnected, () => {
      setTimeout(() => { if (this.#room === room && room.remoteParticipants.size === 0) this.#end('agent_left'); }, 1500);
    });
    // Fish sends the agent's text with lk.transcription_final="false" and never a final=true copy (measured), and the user's
    // placeholder "You" the same way. So: the user's text counts only when final; the agent's text is shown as a caption at
    // once (interim) and logged once it stops changing for a moment.
    const segs = new Map(); // segment id -> { text, timer }
    room.registerTextStreamHandler('lk.transcription', async (reader, part) => {
      const attrs = reader.info.attributes || {};
      const final = attrs['lk.transcription_final'] === 'true';
      const text = (await reader.readAll()).trim();
      if (!text) return;
      const mine = part.identity === room.localParticipant.identity;
      if (mine) { if (final) this.#emit('transcript', { who: 'you', text }); return; }
      const id = attrs['lk.segment_id'] || 'seg', seg = segs.get(id) || { text: '', timer: 0, done: false };
      segs.set(id, seg);
      if (seg.done) return;
      const flush = () => { clearTimeout(seg.timer); seg.done = true; this.#emit('transcript', { who: 'agent', text: seg.text }); if (segs.size > 50) segs.delete(segs.keys().next().value); };
      if (seg.text !== text) { if (!seg.text) this.#emit('transcript', { who: 'agent', text, interim: true }); seg.text = text; }
      clearTimeout(seg.timer);
      if (final) flush(); else seg.timer = setTimeout(flush, 1200);
    });
    room.on(RoomEvent.ParticipantAttributesChanged, (c, p) => { if ('lk.agent.state' in c) this.#emit('agentState', p.attributes['lk.agent.state']); });
    room.on(RoomEvent.TrackSubscribed, (t) => { if (t.kind === 'audio') { const el = t.attach(); el.dataset.agent = '1'; document.body.appendChild(el); this.#emit('track', { kind: 'agent', track: t.mediaStreamTrack }); } });
    room.on(RoomEvent.Disconnected, () => { if (this.#room === room) this.#cleanup(); });
    try {
      await room.connect(r.data.livekit_url, r.data.token);
      if (gone()) { await room.disconnect(); return; }
      this.#diag('mic: asking', { permission: await micPermission() });
      const askedAt = Date.now();
      const mic = await room.localParticipant.setMicrophoneEnabled(true).catch((e) => {
        this.#diag('mic: failed', { name: e?.name, message: String(e?.message || e), ms: Date.now() - askedAt, permission: 'see next' });
        throw e;
      });
      if (this.#room !== room) { mic?.track?.stop?.(); await room.disconnect(); return; }
      const track = mic?.track?.mediaStreamTrack;
      this.#diag('mic: on', { ms: Date.now() - askedAt, label: track?.label, state: track?.readyState, muted: track?.muted, enabled: track?.enabled, settings: track?.getSettings?.() });
      if (track) { this.#emit('track', { kind: 'mic', track }); this.#meter(track); }
      // A page that dialed by itself may not play sound until it has the microphone: start the agent's voice now.
      await room.startAudio().catch((e) => this.#diag('audio: blocked', { message: String(e?.message || e) }));
      if (this.#room !== room) return;
      this.#diag('audio: ready', { canPlay: room.canPlaybackAudio });
      this.#emit('state', 'connected');
      this.#poll(this.#sid);
    } catch (e) { if (gone()) return; this.#emit('error', String(e.message || e)); await this.stop(); }
  }
  // Zero-tunnel Fish Client Tool handler: executes think_with_opencode locally and replies over LiveKit client-event.
  async #handleClientTool(room, ev) {
    const callId = ev?.callId ?? ev?.call_id ?? '';
    const toolName = ev?.toolName ?? ev?.tool_name ?? ev?.name ?? '';
    const expects = ev?.expectsResponse !== false && ev?.expects_response !== false;
    const reply = async (payload, isError = false) => {
      if (!expects || !callId || this.#room !== room) return;
      const msg = isError
        ? { type: 'client_tool.result', callId, isError: true, result: payload }
        : { type: 'client_tool.result', callId, result: payload };
      try { await room.localParticipant.publishData(new TextEncoder().encode(JSON.stringify(msg)), { reliable: true, topic: 'client-event' }); } catch {}
    };
    if (toolName !== 'think_with_opencode') {
      await reply({ error: `unsupported tool: ${toolName}` }, true);
      return;
    }
    const sid = this.#sid;
    if (!sid) { await reply({ status: 'failed', summary: 'No hay una sesión activa.' }, true); return; }
    let args = ev?.params ?? ev?.arguments ?? ev?.parameters ?? {}; // Fish wire protocol: client_tool.call carries `params`
    if (typeof args === 'string') { try { args = JSON.parse(args); } catch { args = {}; } }
    const question = typeof args?.question === 'string' ? args.question : '';
    const context = typeof args?.context === 'string' ? args.context : '';
    this.#diag('client_tool: call', { tool: toolName, argsKeys: Object.keys(args || {}), questionLen: question.length });
    this.#emit('agentState', 'thinking');
    const tr = await this.#api(`/api/fish/think/${sid}`, { question, context }).catch(() => null);
    this.#diag('client_tool: result', { ok: !!tr?.ok, status: tr?.ok ? tr.data?.status : tr?.status || null });
    if (tr?.ok && tr.data && typeof tr.data === 'object') {
      await reply({ status: tr.data.status, summary: tr.data.summary, note: tr.data.note }, false);
    } else {
      await reply({ status: 'failed', summary: 'No pude hacerlo ahora mismo.' }, true);
    }
  }
  // Microphone diagnostics (dev): what the browser granted and how loud the input is, sent to the server's diag log.
  #diag(event, data) { this.#api('/api/diag', { event, ...data }).catch(() => {}); }
  #meter(track) {
    let ctx; try { ctx = new AudioContext(); } catch (e) { this.#diag('mic: meter failed', { message: String(e?.message || e) }); return; }
    const src = ctx.createMediaStreamSource(new MediaStream([track])), an = ctx.createAnalyser();
    an.fftSize = 1024; src.connect(an);
    const buf = new Float32Array(an.fftSize); let n = 0, peak = 0;
    const tick = setInterval(() => {
      an.getFloatTimeDomainData(buf);
      for (const v of buf) peak = Math.max(peak, Math.abs(v));
      if (++n % 10 === 0) { this.#diag('mic: level', { second: n / 10, peak: Math.round(peak * 1000) / 1000, state: track.readyState, muted: track.muted, ctx: ctx.state }); peak = 0; }
      if (n >= 150 || track.readyState === 'ended' || !this.#room) { clearInterval(tick); ctx.close().catch(() => {}); }
    }, 100);
  }
  // Long answers written by the OpenCode "thinking" tool arrive here (the voice only says the short summary).
  async #poll(sid) {
    let after = 0; const seen = new Set();
    while (this.#sid === sid) {
      const r = await this.#api(`/api/answers/${sid}?after=${after}`).catch(() => null);
      if (r?.ok && Array.isArray(r.data)) for (const a of r.data) {
        after = Math.max(after, a.id); this.#emit('answer', a);
        // A result that landed after the tool answered "still working": nothing tells the voice agent, so the user
        // waited in silence. Hand it the short summary as a message so it says it now.
        if (a.late && typeof a.summary === 'string' && a.summary.trim() && this.#sid === sid) {
          Promise.resolve(this.sendText(`[Resultado listo de think_with_opencode] ${a.summary.trim()}\nCuéntaselo ahora al usuario, muy breve y con tus palabras; los detalles ya están en el chat.`)).catch(() => {});
        }
      }
      // Actions a bot is waiting on (e.g. a shell command): shown as cards the user allows or rejects.
      const ap = await this.#api(`/api/approvals/${sid}`).catch(() => null);
      if (ap?.ok && Array.isArray(ap.data)) {
        for (const q of ap.data) if (!seen.has(q.id)) { seen.add(q.id); this.#emit('approval', q); }
        this.#emit('approvals', ap.data.map((q) => q.id)); // ids still pending: the page expires the rest
      }
      await new Promise((ok) => setTimeout(ok, 1500));
    }
  }
  #end(reason) { if (!this.#room) return; this.#emit('ended', { reason }); this.stop(); }
  async stop() {
    const room = this.#room;
    this.#turn++;
    if (!room && this.#starting) { this.#starting = false; this.#emit('state', 'idle'); return; } // still calling: the start sees the new number and gives up
    this.#starting = false;
    if (room) {
      // Tell Fish we are hanging up so the session closes right away (best effort).
      try { await room.localParticipant.publishData(new TextEncoder().encode(JSON.stringify({ type: 'user.hangup' })), { reliable: true, topic: 'client-event' }); } catch {}
      await room.disconnect();
    }
    if (this.#room === room) this.#cleanup();
  }
  #cleanup() {
    this.#starting = false;
    if (this.#sid) this.#api(`/api/end/${this.#sid}`, {});
    document.querySelectorAll('audio[data-agent]').forEach((a) => a.remove());
    const was = this.#room; this.#room = this.#sid = null; if (was) this.#emit('state', 'idle');
  }
  decide(id, decision) { return this.#sid ? this.#api(`/api/approvals/${this.#sid}/${id}`, { decision: decision === 'once' ? 'once' : 'reject' }).then((r) => !!r.data?.ok) : Promise.resolve(false); }
  async setMuted(m) { await this.#room?.localParticipant.setMicrophoneEnabled(!m); }
  sendText(text) { return this.#room?.localParticipant.publishData(new TextEncoder().encode(JSON.stringify({ type: 'user.message', text })), { reliable: true, topic: 'client-event' }); }
}
