// "Dos cerebros": Fish/Gemma conversa; para preguntas que requieren pensar llama a esta herramienta.
// El modelo de OpenCode escribe la respuesta larga (va al chat de la página) y devuelve un resumen corto para que Gemma lo diga.
import { timingSafeEqual, createHash } from 'node:crypto';
const sha = (s) => createHash('sha256').update(String(s)).digest();

/** In-memory store, keyed by Fish session id. Bounded. */
export function createAnswers({ maxSessions = 20, maxPerSession = 30 } = {}) {
  const map = new Map(); // sid -> { model, bot, lang, items: [], approvals: Map }
  let seq = 0;
  const slot = (sid) => {
    if (!map.has(sid)) { map.set(sid, { model: null, bot: null, lang: null, items: [], lastId: 0, approvals: new Map() }); if (map.size > maxSessions) map.delete(map.keys().next().value); }
    return map.get(sid);
  };
  return {
    setModel: (sid, model) => { slot(sid).model = model; },
    model: (sid) => map.get(sid)?.model ?? null,
    setBot: (sid, botId) => { slot(sid).bot = botId; },
    bot: (sid) => map.get(sid)?.bot ?? null,
    setLang: (sid, lang) => { slot(sid).lang = lang; },
    lang: (sid) => map.get(sid)?.lang ?? null,
    /**
     * A bot wants to do something that needs the user's OK (e.g. a shell command). Resolves 'once' or 'reject';
     * the page shows it as a card in the chat. No answer within `ms` means 'reject'. 'always' does not exist on purpose.
     */
    requestApproval: (sid, info, ms = 120000) => new Promise((ok) => {
      const s = slot(sid); const id = ++seq;
      const cut = (v, n) => String(v ?? '').slice(0, n);
      const entry = { id, action: cut(info.action, 40), bot: cut(info.bot, 60), resources: (Array.isArray(info.resources) ? info.resources : []).slice(0, 5).map((r) => cut(r, 400)), expiresAt: Date.now() + ms };
      const finish = (d) => { clearTimeout(entry.timer); s.approvals.delete(id); ok(d); };
      entry.timer = setTimeout(() => finish('reject'), ms); entry.finish = finish;
      s.approvals.set(id, entry);
    }),
    pendingApprovals: (sid) => [...(map.get(sid)?.approvals.values() || [])].map(({ id, action, bot, resources, expiresAt }) => ({ id, action, bot, resources, expiresAt })),
    decideApproval: (sid, id, decision) => { const e = map.get(sid)?.approvals.get(id); if (!e) return false; e.finish(decision === 'once' ? 'once' : 'reject'); return true; },
    add: (sid, a) => { const s = slot(sid); const item = { id: ++s.lastId, ts: Date.now(), ...a }; s.items.push(item); if (s.items.length > maxPerSession) s.items.shift(); return item; },
    list: (sid, after = 0) => (map.get(sid)?.items || []).filter((i) => i.id > after),
  };
}

export function buildDeepPrompt(question, context) {
  return `[Pregunta del usuario en una llamada de voz]\n${question}\n${context ? `\n[Contexto de la conversación]\n${context}\n` : ''}\n` +
    'Responde en español con una respuesta completa y bien estructurada (Markdown permitido), pensada para leerse en pantalla. ' +
    'Al final, en una línea nueva, escribe exactamente "RESUMEN:" seguido de un resumen de máximo 2 frases cortas, sin Markdown, apto para decirse en voz alta.';
}
// Rune's "ask" mode means "confirm before acting". Measured on OpenCode: `ask` makes shell commands raise a request,
// which the user answers from a card in the chat; the write tools never ask, so those are denied outright (the model
// then simply doesn't have them).
export const ASK_RULES = [
  ...['edit', 'write', 'patch', 'apply_patch'].map((action) => ({ action, resource: '*', effect: 'deny' })),
  ...['shell', 'bash'].map((action) => ({ action, resource: '*', effect: 'ask' })),
];

/** Prompt for the REAL bot (its own tools, skills and memory): it acts, then answers for the screen and for the voice. */
export function buildBotPrompt(question, context, readOnly = false, lang = '', date = '') {
  const today = date || new Date().toISOString().slice(0, 10);
  const langRule = lang === 'es'
    ? 'Reply strictly in Spanish (both the full screen answer and RESUMEN:).'
    : lang === 'en'
      ? 'Reply strictly in English (both the full screen answer and RESUMEN:).'
      : 'Reply in the language the user speaks.';
  return `[Request from a live voice call: a fast voice assistant that speaks for you passed you this]\n[Current date: ${today}]\n${question}\n${context ? `\n[Conversation so far]\n${context}\n` : ''}\n` +
    `Do what is asked as you normally would, using your tools and skills whenever they help. ${langRule} ` +
    (readOnly ? 'IMPORTANT: in this call you cannot edit or write files directly. To run a shell command, just call the shell tool normally: the user is asked to approve it automatically (do not look for an approval tool, and be patient: they may take a while or say no). If a command is rejected, do not retry it or look for workarounds: say clearly what you could not do. Never claim you created, changed or ran something unless a tool result confirmed it. ' : '') +
    'Write the complete answer for the screen (Markdown allowed). If something was blocked because it needs a permission nobody can grant during a call, say so plainly. ' +
    'At the very end, on a new line, write exactly "RESUMEN:" followed by at most 2 short spoken sentences with no Markdown: what you did or found.';
}
/** Marker of the summary prompt, so a provider/adapter can tell it apart from a normal think turn. */
export const SUMMARY_MARK = '[Fin de la llamada de voz]';
/** Compact prompt for the 3-6 line summary of the call, written by the same bot session. */
export function buildSummaryPrompt(lines) {
  return `${SUMMARY_MARK}\nThis voice call just ended. This is what was said:\n\n${lines}\n\n` +
    'Write a compact summary of the call in 3 to 6 short plain lines (no Markdown, no headings, no code): what the user asked, what you did or found, and anything left pending. ' +
    'Reply in the language the call used. Do not use tools.';
}
export function splitAnswer(raw) {
  const t = String(raw ?? '').trim();
  const i = t.lastIndexOf('RESUMEN:');
  if (i >= 0) { const summary = t.slice(i + 8).replace(/\s+/g, ' ').trim(); const text = t.slice(0, i).trim(); if (summary && text) return { text, summary: summary.slice(0, 400) }; }
  const flat = t.replace(/[*_`#>|]/g, '').replace(/\s+/g, ' ');
  return { text: t, summary: (flat.match(/^(?:[^.!?]+[.!?]+\s*){1,2}/)?.[0] || flat).slice(0, 300).trim() };
}

/** What the voice model is told when a second request arrives while the bot is still on the previous one. */
const STILL_WORKING = {
  summary: 'Sigo con tu petición anterior; dame un momento.',
  note: 'Di solo eso, muy breve, con tus palabras, y espera: todavía no hay nada nuevo que contar.',
};

/** Lines of the call for the summary prompt: the browser's transcript if it sent one, else what we stored in `answers`. */
export function callLines(transcript, items) {
  const lines = [];
  const push = (who, text) => { const t = String(text ?? '').replace(/\s+/g, ' ').trim(); if (t) lines.push(`${who}: ${t.slice(0, 600)}`); };
  if (typeof transcript === 'string') push('Usuario', transcript.slice(0, 4000));
  else if (Array.isArray(transcript)) for (const t of transcript.slice(0, 200)) {
    if (typeof t === 'string') push('Usuario', t);
    else if (t && typeof t.text === 'string') push(t.who === 'you' ? 'Usuario' : 'Bot', t.text);
  }
  if (!lines.length) for (const it of (Array.isArray(items) ? items.slice(-12) : [])) {
    if (it?.kind === 'call-summary' || !it) continue;
    if (it.question) push('Usuario', it.question);
    push('Bot', typeof it.summary === 'string' && it.summary ? it.summary : it.text);
  }
  return lines.join('\n').slice(0, 6000);
}

/**
 * `run` + `botFor` (optional) switch the thinking from a tool-less model call to the real Rune bot agent.
 * The bot may work longer than Fish waits: after `replyMs` the tool answers "still working" and the result is posted to the chat when it finishes.
 *
 * A call owns ONE OpenCode session, bound to the bot that started it (`answers.bot(sid)`): created lazily on the first
 * think, its id passed to `run({ sessionId })`, reused by every later think of that call (so the bot remembers the
 * previous turns) and by the hangup summary, then dropped when the call ends (`endCall`). `openSession`/`closeSession`
 * are optional adapters that really create/destroy the session (the server passes `oc.createSession`); without them no
 * session id is passed and `run` keeps creating its own session, so the API stays backward compatible.
 *
 * A call also runs one think at a time (`maxRuns` is the global cap): a second request while one is in flight answers
 * `status: 'working'` immediately instead of starting another run.
 */
export function createThink({ generate, run, botFor, answers, token, models, defaultModel, timeoutMs = 100000, replyMs = 25000, runMs = 900000, maxRuns = 3, openSession, closeSession, summaryMs = 60000, maxSessions = 20 }) {
  let active = 0;
  const sessions = new Map(); // sid -> { id, bot, at }: the bot session of this call
  const flight = new Map(); // sid -> { at, promise }: the think run in progress for this call
  const authed = (req) => { const m = /^Bearer (.+)$/.exec(req.headers.authorization || ''); return !!token && !!m && timingSafeEqual(sha(m[1]), sha(token)); };
  const json = (res, code, o) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(o)); };
  const botKey = (bot) => `${bot.agent || ''}|${bot.directory || ''}`;
  /**
   * The session of this call, created once on first use through `openSession` (or replaced if the call's bot
   * changed) and then reused by every think and by the summary. Empty string when no real session could be opened:
   * `run` then opens its own, exactly as before this adapter existed.
   */
  async function sessionFor(sid, bot, model, permissions) {
    // Use the bot's active persistent Rune session when available so voice turns live in the real chat
    // instead of creating stray throwaway sessions in the bot's folder. Never tracked in `sessions` so
    // dropSession() on hangup never closes the persistent chat.
    if (typeof bot?.sessionId === 'string' && bot.sessionId) {
      return bot.sessionId;
    }
    const key = botKey(bot);
    const hit = sessions.get(sid);
    if (hit && hit.bot === key) return hit.id;
    let id = '';
    if (openSession) {
      try { id = String((await openSession({ model, agent: bot.agent, directory: bot.directory, permissions })) || ''); }
      catch (e) { console.error('think[session]:', String(e?.message || e).slice(0, 160)); }
    }
    if (!id) return ''; // no session to reuse: the run creates its own (backward compatible)
    if (sessions.size >= maxSessions) sessions.delete(sessions.keys().next().value);
    sessions.set(sid, { id, bot: key, at: Date.now() });
    return id;
  }
  /** Forget the call's session (the conversation is over). */
  function dropSession(sid) {
    const s = sessions.get(sid); if (!s) return false;
    sessions.delete(sid);
    if (closeSession) { try { Promise.resolve(closeSession(s.id)).catch(() => {}); } catch { /* best effort */ } }
    return true;
  }
  /** Provider-neutral core: {sid, question, context} -> { code, body } (body is the tool result the voice provider expects). */
  async function execute({ sid, question, context, signal }) {
    sid = String(sid || 'none');
    question = typeof question === 'string' ? question.trim() : '';
    if (!question || question.length > 4000) return { code: 400, body: { status: 'rejected', summary: 'Pregunta vacía o demasiado larga.' } };
    context = typeof context === 'string' ? context.slice(0, 3000) : '';
    const asked = answers.model(sid); const model = models.includes(asked) ? asked : defaultModel;
    const bot = run && botFor ? botFor(answers.bot(sid)) : null;
    const ok = (body) => ({ code: 200, body });
    if (bot) { // the real bot works (tools, skills, memory); this call may outlive the provider's wait
      if (flight.has(sid)) return ok({ status: 'working', summary: STILL_WORKING.summary, note: STILL_WORKING.note }); // never two runs for one call
      if (active >= maxRuns) return ok({ status: 'failed', summary: 'Estoy ocupado con otras tareas ahora mismo.' });
      active++; const t1 = Date.now(); const denied = [];
      // Deliberately do NOT forward the caller's `signal` here (unlike the deep path below): handler/server callers
      // abort that signal when the HTTP response closes before `replyMs`, and this run must outlive the provider's
      // wait so its late result still lands via `answers.add`. Only the `runMs` cap cancels bot work.
      const ac = new AbortController(); const cap = setTimeout(() => ac.abort(), runMs);
      const entry = { at: Date.now() };
      flight.set(sid, entry);
      const work = (async () => {
        const sessionId = await sessionFor(sid, bot, model, bot.permission === 'ask' ? ASK_RULES : undefined); // created once, then reused by every turn of this call
        return run({ model, agent: bot.agent, directory: bot.directory, ...(sessionId ? { sessionId } : {}), permissions: bot.permission === 'ask' ? ASK_RULES : undefined, text: buildBotPrompt(question, context, bot.permission === 'ask', answers.lang?.(sid) || ''), signal: ac.signal, onPermission: (req) => answers.requestApproval(sid, { action: req?.action, resources: req?.resources, bot: bot.name || bot.agent }), onDenied: (r) => denied.push(String(r?.action ?? r?.permission ?? r?.tool ?? 'acción protegida')) });
      })()
        .then((raw) => {
          const { text, summary } = splitAnswer(raw);
          const note = denied.length ? `\n\n⚠ Not done (rejected, or not approved in time): ${[...new Set(denied)].join(', ')}` : '';
          const item = { model, by: bot.name || bot.agent, question, text: text + note, summary: denied.length ? 'No lo hice: la acción se rechazó o no se aprobó a tiempo. Los detalles están en el chat.' : summary, inPersistentSession: !!(bot && bot.sessionId) }; // a blocked run never speaks the model's own claim of success
          console.log(`think[bot ${bot.agent}] ${model} ${Date.now() - t1}ms ${text.length}ch denied=${denied.length}`);
          return item;
        })
        .finally(() => { active--; clearTimeout(cap); if (flight.get(sid) === entry) flight.delete(sid); });
      entry.promise = work;
      let waitTimer;
      const first = await Promise.race([work.then((item) => ({ item }), (error) => ({ error })), new Promise((ok) => { waitTimer = setTimeout(() => ok({ late: true }), replyMs); })]);
      clearTimeout(waitTimer);
      if (first.item) { answers.add(sid, first.item); return ok({ status: 'done', summary: first.item.summary, note: 'La respuesta completa ya está en el chat del usuario. Di solo este resumen, muy corto, y no repitas los detalles.' }); }
      if (first.error) { console.error('think[bot]:', first.error?.name, String(first.error?.message || first.error).slice(0, 200)); return ok({ status: 'failed', summary: 'No pude hacerlo ahora mismo.' }); }
      // late: the voice already said "still working"; the page hands it the result when it lands.
      work.then((item) => answers.add(sid, item && { ...item, late: true }), (e) => console.error('think[bot late]:', String(e?.message || e).slice(0, 200)));
      return ok({ status: 'working', summary: 'Sigo trabajando en ello; te dejo el resultado en el chat cuando termine.', note: 'Dile al usuario, con tus palabras y muy breve, que sigues con ello y que el resultado aparecerá en el chat.' });
    }
    const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), timeoutMs); const t0 = Date.now();
    if (signal?.aborted) ac.abort(); else signal?.addEventListener('abort', () => ac.abort(), { once: true }); // 'abort' never refires on an already-aborted signal
    try {
      const { text, summary } = splitAnswer(await generate(model, buildDeepPrompt(question, context), ac.signal, 'deep'));
      answers.add(sid, { model, question, text, summary });
      console.log(`think ${model} ${Date.now() - t0}ms ${text.length}ch`);
      return ok({ status: 'done', summary, note: 'La respuesta completa ya está en el chat del usuario. Di solo este resumen, muy corto, y no repitas los detalles.' });
    } catch (e) {
      console.error('think:', e?.name, String(e?.message || e).slice(0, 200));
      return ok({ status: 'failed', summary: 'No pude consultar al modelo ahora mismo.' });
    } finally { clearTimeout(timer); }
  }
  /**
   * End of a call: the call's own session writes a 3-6 line summary (a tool-less model call when the call ran in the
   * bot's persistent chat, so nothing is posted there) of what was said, kept in the call's answers as
   * `kind: 'call-summary'` for the call page. Never throws, bounded by `summaryMs` (60 s); the caller does not await it (hangup never waits).
   * Then the call's session is dropped.
   */
  async function endCall(sid, { transcript } = {}) {
    sid = String(sid || 'none');
    try {
      const bot = run && botFor ? botFor(answers.bot(sid)) : null;
      const pendingFlight = flight.get(sid)?.promise;
      if (pendingFlight) await Promise.race([pendingFlight.catch(() => {}), new Promise((ok) => setTimeout(ok, 5000))]); // let a late think land first, but not forever
      const lines = callLines(transcript, answers.list(sid));
      if (!bot || !lines) return null;
      const asked = answers.model(sid); const model = models.includes(asked) ? asked : defaultModel;
      const ac = new AbortController(); const cap = setTimeout(() => ac.abort(), summaryMs);
      try {
        // The summary is backend work: in the bot's persistent chat it would post the summary prompt and its reply as a
        // turn of their own (the plugin already posts the call card there), so it is a tool-less model call instead.
        const persistent = typeof bot.sessionId === 'string' && bot.sessionId !== '';
        let raw;
        if (persistent && generate) raw = await generate(model, buildSummaryPrompt(lines), ac.signal);
        else {
          const sessionId = await sessionFor(sid, bot, model); // the session of this call: its turns, then this summary
          raw = await run({ model, agent: bot.agent, directory: bot.directory, ...(sessionId ? { sessionId } : {}), text: buildSummaryPrompt(lines), signal: ac.signal });
        }
        const text = String(raw ?? '').replace(/\r/g, '').trim().slice(0, 1500);
        if (!text) return null;
        console.log(`think[summary ${bot.agent}] ${model} ${text.length}ch`);
        return answers.add(sid, { kind: 'call-summary', model, by: bot.name || bot.agent, question: 'Resumen de la llamada', text, summary: text.replace(/\s+/g, ' ').slice(0, 300) });
      } catch (e) {
        console.error('think[summary]:', e?.name, String(e?.message || e).slice(0, 200));
        return null;
      } finally { clearTimeout(cap); }
    } catch (e) {
      console.error('think[summary]:', String(e?.message || e).slice(0, 200));
      return null;
    } finally { dropSession(sid); }
  }
  async function handler(req, res) {
    try {
      let pathname; try { pathname = new URL(req.url, 'http://x').pathname; } catch { pathname = String(req.url || '').split('?')[0]; } // ignore any query string
      if (req.method !== 'POST' || pathname !== '/fish/tools/think_with_opencode') return json(res, 404, { error: 'not found' });
      if (!authed(req)) return json(res, 401, { error: 'unauthorized' });
      const chunks = []; let bytes = 0;
      for await (const c of req) { const buf = Buffer.from(c); chunks.push(buf); bytes += buf.length; if (bytes > 5e4) return json(res, 413, { error: 'too large' }); }
      const raw = Buffer.concat(chunks).toString('utf8'); // buffer first: per-chunk toString would corrupt UTF-8 split across chunks, and the cap is bytes
      let b; try { b = JSON.parse(raw || '{}'); } catch { return json(res, 400, { error: 'bad json' }); }
      if (!b || typeof b !== 'object' || Array.isArray(b)) b = {}; // JSON null/scalar/array would otherwise crash on `.parameters` and hang the reply
      const ac = new AbortController(); res.on('close', () => { if (!res.writableEnded) ac.abort(); });
      const q = b.parameters && typeof b.parameters === 'object' ? { ...b, ...b.parameters } : b; // some providers wrap the tool arguments in `parameters`
      // `q` already merges `b.parameters` over `b` (and sid is read after that merge), so nested `parameters.*` aliases are covered below.
      const r = await execute({ sid: q.fish_session_id ?? q.rune_sid ?? q.session_id ?? q.call_session_id, question: q.question, context: q.context, signal: ac.signal });
      json(res, r.code, r.body);
    } catch (e) { try { res.destroy(); } catch {} }
  }
  return { handler, execute, endCall, dropSession, running: () => active, busy: (sid) => flight.has(String(sid || 'none')), sessionId: (sid) => sessions.get(String(sid || 'none'))?.id ?? null };
}
