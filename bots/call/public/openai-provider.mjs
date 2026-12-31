// OpenAIClient: call logic for the OpenAI Realtime API over native WebRTC.
// Same public API and the same events as CallClient, so the page can use either one.
// No external imports: WebRTC, fetch, CustomEvent and the DOM come from the browser. No API key lives here:
// the server posts the SDP to OpenAI and hands back the answer.
export class OpenAIClient extends EventTarget {
  #pc = null; #dc = null; #sid = null; #base;
  #live = false; #open = false; #greeted = false;
  #stream = null; #mic = null; #audio = [];
  #firstMessage = ''; #lostTimer = null; #mode = 'realtime';
  #responseActive = false; #queued = []; #doneWaiters = []; #seenCalls = new Set();
  // GPT-Live: captions arrive as deltas with no "done" event, the session ends with session.close -> session.closed.
  #captions = { you: '', agent: '' }; #captionTimers = {}; #quietWaiters = []; #closed = false; #closing = false; #closedWaiters = [];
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
    this.#emit('state', 'connecting');
    try {
      this.#stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      if (!this.#live) { this.#stopMic(); return; }
      const tracks = this.#stream?.getAudioTracks?.() || [];
      this.#mic = tracks[0] || null;
      if (this.#mic) this.#emit('track', { kind: 'mic', track: this.#mic });
      const pc = new RTCPeerConnection();
      this.#pc = pc;
      // The data channel must exist before the offer so its m-line is negotiated.
      const dc = pc.createDataChannel('oai-events');
      this.#dc = dc;
      dc.onmessage = (m) => this.#onEvent(m?.data);
      // GPT-Live answers only after `session.started`, so the greeting waits for it there.
      dc.onopen = () => { this.#open = true; if (this.#mode !== 'live') this.#greet(); };
      pc.ontrack = (e) => this.#onTrack(e);
      pc.onconnectionstatechange = () => this.#onConnection(pc);
      if (this.#mic && this.#stream) pc.addTrack(this.#mic, this.#stream);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await this.#iceComplete(pc, 4000);
      if (this.#pc !== pc) return; // hung up while calling
      const r = await this.#api('/api/openai/call', { runeBotId, model, voiceId, voiceModel, instructions, sdp: pc.localDescription?.sdp ?? '' });
      if (this.#pc !== pc) { if (r.ok && r.data?.session_id) await this.#api(`/api/end/${r.data.session_id}`, {}).catch(() => {}); return; } // the call exists: end it, quietly
      if (!r.ok) { this.#emit('error', `call ${r.status}: ${JSON.stringify(r.data)}`); await this.stop(); return; }
      this.#mode = r.data?.mode === 'live' ? 'live' : 'realtime';
      this.#sid = r.data?.session_id ?? null;
      this.#firstMessage = typeof r.data?.first_message === 'string' ? r.data.first_message : '';
      await pc.setRemoteDescription({ type: 'answer', sdp: r.data?.sdp ?? '' });
      if (this.#sid) this.#poll(this.#sid);
      if (this.#mode !== 'live' && dc.readyState === 'open') { this.#open = true; this.#greet(); }
    } catch (e) {
      if (!this.#live) return; // hung up: the closed connection is what failed
      this.#emit('error', String(e?.message || e));
      await this.stop();
    }
  }

  #stopMic() {
    try { this.#mic?.stop(); } catch {}
    for (const t of this.#stream?.getTracks?.() || []) { try { t.stop(); } catch {} }
    this.#mic = this.#stream = null;
  }

  // Resolve once ICE gathering is done (or after `ms`, with whatever candidates exist).
  #iceComplete(pc, ms) {
    if (pc.iceGatheringState === 'complete') return Promise.resolve();
    return new Promise((ok) => {
      let timer = null;
      const done = () => { clearTimeout(timer); try { pc.removeEventListener('icegatheringstatechange', check); } catch {} ok(); };
      const check = () => { if (pc.iceGatheringState === 'complete') done(); };
      timer = setTimeout(done, ms);
      pc.addEventListener('icegatheringstatechange', check);
    });
  }

  #onTrack(e) {
    const track = e?.track || e?.streams?.[0]?.getAudioTracks?.()[0] || null;
    if (!track || track.kind !== 'audio') return;
    if (this.#audio.length) return; // one agent element per call: guard duplicates
    const el = document.createElement('audio');
    el.autoplay = true; el.hidden = true; el.dataset.agent = '1';
    try { el.srcObject = new MediaStream([track]); } catch { /* ontrack already routes the audio */ }
    document.body.appendChild(el);
    const p = el.play?.(); if (p?.catch) p.catch(() => {});
    this.#audio.push(el);
    this.#emit('track', { kind: 'agent', track });
  }

  #onConnection(pc) {
    if (this.#pc !== pc) return;
    const s = pc.connectionState;
    if (s === 'failed') { this.#end('connection_lost'); return; }
    if (s === 'disconnected') {
      clearTimeout(this.#lostTimer);
      this.#lostTimer = setTimeout(() => { if (this.#pc === pc && pc.connectionState !== 'connected') this.#end('connection_lost'); }, 3000);
    } else if (s === 'connected') { clearTimeout(this.#lostTimer); this.#lostTimer = null; }
  }

  // The session is up: say the greeting the server asked for, then mark the call connected.
  #greet() {
    if (!this.#open || !this.#sid || this.#greeted) return;
    this.#greeted = true;
    // GPT-Live greets from the startup `developer` message the server put in session.input: no response.create.
    if (this.#mode === 'live') { this.#emit('state', 'connected'); return; }
    this.#send({ type: 'response.create', response: { instructions: `Say exactly this sentence and nothing else: "${this.#firstMessage}"`, tools: [], tool_choice: 'none' } });
    this.#emit('state', 'connected');
  }

  #send(msg) {
    const dc = this.#dc;
    if (!dc || dc.readyState !== 'open') return;
    try { dc.send(JSON.stringify(msg)); } catch {}
  }

  // Never send response.create while a response is running: queue it for response.done.
  #sendWhenFree(msg) {
    if (!this.#responseActive) { this.#send(msg); return; }
    this.#queued.push(msg);
  }
  #flush() { for (const m of this.#queued.splice(0)) this.#send(m); }

  #waitDone(ms) {
    return new Promise((ok) => {
      const fire = () => { clearTimeout(timer); this.#doneWaiters = this.#doneWaiters.filter((w) => w !== fire); ok(); };
      const timer = setTimeout(fire, ms);
      this.#doneWaiters.push(fire);
    });
  }

  #onEvent(raw) {
    let ev;
    try { ev = typeof raw === 'string' ? JSON.parse(raw) : JSON.parse(new TextDecoder().decode(raw)); } catch { return; }
    this.#emit('event', ev);
    switch (ev?.type) {
      case 'session.started': this.#open = true; this.#greet(); break; // GPT-Live: the session is up
      case 'input_audio_buffer.speech_started': this.#emit('agentState', 'listening'); break;
      case 'input_audio_buffer.speech_stopped': this.#emit('agentState', 'thinking'); break;
      case 'conversation.item.input_audio_transcription.completed': {
        const text = ev.transcript ?? ev.text ?? '';
        if (String(text).trim()) this.#emit('transcript', { who: 'you', text });
        break;
      }
      case 'response.created': this.#responseActive = true; this.#emit('agentState', 'thinking'); break;
      case 'response.done':
        this.#responseActive = false;
        this.#flush();
        for (const w of [...this.#doneWaiters]) w();
        break;
      case 'output_audio_buffer.started': this.#emit('agentState', 'speaking'); break;
      case 'output_audio_buffer.stopped':
      case 'output_audio_buffer.cleared': this.#emit('agentState', 'listening'); break;
      case 'response.output_audio_transcript.done': this.#emit('transcript', { who: 'agent', text: String(ev.transcript ?? '') }); break;
      case 'response.function_call_arguments.done': this.#onTool(ev); break;
      case 'error': this.#emit('error', ev?.error?.message ?? 'unknown error'); break;
      // ---- GPT-Live (https://developers.openai.com/api/docs/guides/live-conversations) ----
      case 'session.input_transcript.delta': this.#caption('you', ev.delta); break;
      case 'session.output_transcript.delta': this.#caption('agent', ev.delta); break;
      case 'session.delegation.created': this.#emit('agentState', 'thinking'); break;
      case 'response.event': this.#onResponseEvent(ev); break; // Responses-delegation backend events, wrapped
      case 'session.closed': this.#onClosed(ev); break;
    }
  }

  // Transcript deltas have no turn-complete event: show them as interim captions and commit a line after a pause.
  #caption(who, delta) {
    if (typeof delta !== 'string' || !delta) return;
    if (!this.#captions[who]) this.#emit('agentState', who === 'agent' ? 'speaking' : 'listening');
    this.#captions[who] += delta;
    this.#emit('transcript', { who, text: this.#captions[who], interim: true });
    clearTimeout(this.#captionTimers[who]);
    this.#captionTimers[who] = setTimeout(() => this.#commitCaption(who), 1200);
  }
  #commitCaption(who) {
    clearTimeout(this.#captionTimers[who]); this.#captionTimers[who] = null;
    const text = this.#captions[who].trim();
    this.#captions[who] = '';
    if (text) this.#emit('transcript', { who, text });
    if (who === 'agent') { if (text) this.#emit('agentState', 'listening'); for (const w of this.#quietWaiters.splice(0)) w(); }
  }

  // Resolve once the agent has stopped talking (its caption was committed), or after `ms`.
  #waitQuiet(ms) {
    if (!this.#captions.agent) return Promise.resolve();
    return new Promise((ok) => {
      const fire = () => { clearTimeout(timer); this.#quietWaiters = this.#quietWaiters.filter((w) => w !== fire); ok(); };
      const timer = setTimeout(fire, ms);
      this.#quietWaiters.push(fire);
    });
  }

  // The backend's function calls arrive as nested `response.output_item.done` items (call_id, name, arguments).
  #onResponseEvent(env) {
    const e = env?.event;
    if (e?.type !== 'response.output_item.done' || e.item?.type !== 'function_call') return;
    this.#onTool({ name: e.item.name, call_id: e.item.call_id, arguments: e.item.arguments });
  }

  // Function results: Realtime uses conversation.item.create; GPT-Live uses response.item.create + response.create.
  #toolOutput(callId, output) {
    const item = { type: 'function_call_output', call_id: callId, output };
    this.#send({ type: this.#mode === 'live' ? 'response.item.create' : 'conversation.item.create', item });
  }

  #onClosed(ev) {
    this.#closed = true;
    for (const w of this.#closedWaiters.splice(0)) w();
    if (this.#closing) return; // our own session.close: stop() is already tearing down
    const r = ev?.reason;
    this.#end(r === 'expired' ? 'conversation_timeout' : r === 'connection_lost' ? 'connection_lost' : r === 'remote_hangup' ? 'agent_left' : (r || 'agent_left'));
  }

  // GPT-Live graceful close: send session.close and wait (briefly) for session.closed so billing stops cleanly.
  async #closeLive(ms) {
    if (this.#mode !== 'live' || this.#closed || this.#closing || this.#dc?.readyState !== 'open') return;
    this.#closing = true;
    const done = new Promise((ok) => {
      const fire = () => { clearTimeout(timer); ok(); };
      const timer = setTimeout(fire, ms);
      this.#closedWaiters.push(fire);
    });
    this.#send({ type: 'session.close' });
    await done;
  }

  #turnDetection(createResponse) {
    if (this.#mode === 'live') return; // GPT-Live rejects turn_detection in session.update: it owns the turns
    this.#send({
      type: 'session.update',
      session: { type: 'realtime', audio: { input: { turn_detection: { type: 'semantic_vad', eagerness: 'low', create_response: !!createResponse, interrupt_response: !!createResponse } } } },
    });
  }

  async #onTool(ev) {
    const callId = ev?.call_id;
    if (!callId) return;
    if (this.#seenCalls.has(callId)) return; // one run and one answer per call id, however often the event is redelivered
    this.#seenCalls.add(callId);
    if (ev.name === 'think_with_opencode') {
      let args = {};
      try { args = JSON.parse(ev.arguments || '{}') || {}; } catch {}
      const question = typeof args.question === 'string' ? args.question : '';
      const context = typeof args.context === 'string' ? args.context : '';
      this.#emit('agentState', 'thinking');
      // While the long tool runs, the user talking must not trigger a reply.
      this.#turnDetection(false);
      let r = null;
      try { r = this.#sid ? await this.#api(`/api/openai/think/${this.#sid}`, { question, context, call_id: callId }) : null; } catch { r = null; }
      if (!this.#live) return;
      this.#turnDetection(true);
      // Relay the server's own status/summary whenever it sent one (200 done, 400 rejected, 503 bridge down, ...):
      // the voice model must be able to say why, in its own words, instead of a generic failure or raw JSON.
      const body = r?.data && typeof r.data === 'object' ? r.data : null;
      let output;
      if (body && typeof body.summary === 'string' && body.summary) {
        output = JSON.stringify({
          status: typeof body.status === 'string' && body.status ? body.status : 'failed',
          summary: body.summary,
          ...(typeof body.note === 'string' && body.note ? { note: body.note } : {}),
        });
      } else {
        output = JSON.stringify({ status: 'failed', summary: 'I could not do that right now.' });
      }
      this.#toolOutput(callId, output);
      // GPT-Live: an accepted response.create waits for the running backend response itself, so no gating.
      if (this.#mode === 'live') this.#send({ type: 'response.create' });
      else this.#sendWhenFree({ type: 'response.create' });
      return;
    }
    if (ev.name === 'end_call') {
      this.#toolOutput(callId, JSON.stringify({ status: 'done', summary: 'Call ended.' }));
      // let the goodbye finish (or give up after 4 s); GPT-Live has no response.done, so wait for its speech to stop
      await (this.#mode === 'live' ? this.#waitQuiet(4000) : this.#waitDone(4000));
      this.#end('agent_hangup');
    }
  }

  // Long answers written by the OpenCode "thinking" tool arrive here (the voice only says the short summary).
  async #poll(sid) {
    let after = 0; const seen = new Set();
    while (this.#sid === sid) {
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
  }
  #end(reason) { if (!this.#live) return; this.#emit('ended', { reason }); this.stop(); }
  async stop() {
    const sid = this.#sid;
    try { await this.#closeLive(2000); } catch {}
    for (const who of ['you', 'agent']) if (this.#captions[who]) this.#commitCaption(who); // keep the last words in the log
    try { this.#dc?.close(); } catch {}
    try { this.#pc?.close(); } catch {}
    this.#stopMic();
    // The server endpoint also hangs up the OpenAI call.
    if (sid) { try { await this.#api(`/api/end/${sid}`, {}); } catch {} }
    this.#cleanup();
  }
  #cleanup() {
    const was = this.#live;
    this.#live = false;
    clearTimeout(this.#lostTimer); this.#lostTimer = null;
    this.#pc = this.#dc = this.#sid = null;
    this.#open = this.#greeted = this.#responseActive = false;
    this.#queued = []; this.#doneWaiters = []; this.#seenCalls.clear();
    for (const who of ['you', 'agent']) { clearTimeout(this.#captionTimers[who]); this.#captions[who] = ''; }
    this.#captionTimers = {}; this.#quietWaiters = []; this.#closedWaiters = [];
    this.#closed = this.#closing = false; this.#mode = 'realtime';
    for (const el of this.#audio.splice(0)) { try { el.pause?.(); el.srcObject = null; el.remove(); } catch {} }
    if (was) this.#emit('state', 'idle');
  }
  decide(id, decision) { return this.#sid ? this.#api(`/api/approvals/${this.#sid}/${id}`, { decision: decision === 'once' ? 'once' : 'reject' }).then((r) => !!r.data?.ok) : Promise.resolve(false); }
  setMuted(m) { if (this.#mic) this.#mic.enabled = !m; }
  sendText(text) {
    if (!this.#dc || this.#dc.readyState !== 'open') return;
    if (this.#mode === 'live') { // GPT-Live: typed text goes in as context with a reply request (live-delegation guide)
      this.#send({ type: 'session.thinking.append', delegation_id: null, content: `The caller typed ${JSON.stringify(String(text))}. Reply aloud now.` });
      return;
    }
    this.#send({ type: 'conversation.item.create', item: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] } });
    this.#sendWhenFree({ type: 'response.create' });
  }
}
