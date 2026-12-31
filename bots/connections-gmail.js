// Native Gmail cleanup tools for the generated server half. Everything lives inside createGmailTools so its source can be
// embedded in the server plugin (toString), like Connections.isRead. Keep it self-contained: it may only use its two
// arguments, standard globals (fetch, URL, JSON, Date, Math, Promise, setTimeout) and the helpers passed in env.
//
// Why REST and why here: Google's official Gmail MCP server asks the user to confirm every single thread moved to Trash
// and has no batch tool (developers.google.com/workspace/guides/mcp-elicitation). Gmail's own REST API, called with the
// same OAuth connection OpenCode already stores for the MCP server, has no such per-call dialog, so this plugin can show
// ONE request for a whole list and act on the user's answer. It only ever moves threads to Trash or restores them:
// nothing is deleted forever, and every batch keeps a local undo record.

function createGmailTools(ctx, env) {
  const readFileSync = env.readFileSync;
  const writeFileSync = env.writeFileSync;
  const renameSync = env.renameSync;
  const folder = env.folder;
  const TRASH_TOOL = env.TRASH_TOOL;
  const RESTORE_TOOL = env.RESTORE_TOOL;
  const API = "https://gmail.googleapis.com/gmail/v1";
  // Gmail's official quota is 6,000 units per minute per user: reading a thread's metadata costs 40 and trashing it
  // 20. 75 threads cost 4,500 units, which leaves room for the bot's own searches and retries in the same minute.
  const MAX_THREADS = 75;
  const KEEP_BATCHES = 20;
  const MOST_BATCHES = 200;
  const RECHECK_MS = typeof env.recheckMs === "number" ? env.recheckMs : 60000;
  const WAIT_MS = typeof env.waitMs === "number" ? env.waitMs : 700;
  const APPROVAL_MS = typeof env.approvalMs === "number" ? env.approvalMs : 600000;
  const now = typeof env.now === "function" ? env.now : function () { return Date.now(); };
  const batchesURL = new URL("gmail-batches.json", folder);
  const corruptURL = new URL("gmail-batches.corrupt.json", folder);

  const sleep = function (ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); };
  const errorText = function (error) { return String(error && error.message ? error.message : error); };
  const dataOf = function (value) { return value !== null && typeof value === "object" && value.data !== undefined ? value.data : value; };
  // Header values and the model's reason are shown to the user: drop C0/C1 controls, zero-width and bidi controls that
  // could reorder or hide text, collapse whitespace, and cap the length.
  const clean = function (value, max) {
    return String(value == null ? "" : value)
      .replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, max);
  };
  async function listOf(promise) {
    const value = dataOf(await promise);
    return Array.isArray(value) ? value : [];
  }

  // The token OpenCode already keeps for the Gmail MCP server. It is resolved on each call (and again after a 401), so
  // this plugin never stores or copies a credential.
  async function openGmail() {
    if (typeof env.hasGmail === "function" && !env.hasGmail()) {
      throw new Error("Gmail is not connected. Connect Gmail in the bot's Connections tab. The MCP Gmail tools (bots_gmail_*) still work one thread at a time with Google's own confirmation.");
    }
    const servers = await listOf(ctx.mcp.list());
    const server = servers.find(function (item) { return item != null && item.name === "bots_gmail"; });
    const integrationID = server && typeof server.integrationID === "string" ? server.integrationID : undefined;
    if (integrationID == null) {
      throw new Error("Gmail is not connected. Connect Gmail in the bot's Connections tab. The MCP Gmail tools (bots_gmail_*) still work one thread at a time with Google's own confirmation.");
    }
    let connection;
    try { connection = await ctx.integration.connection.active(integrationID); } catch (error) { connection = undefined; }
    if (connection == null) {
      throw new Error("Gmail is not signed in. Sign in to Gmail from the bot's Connections tab.");
    }
    let last;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      try {
        const credential = await ctx.integration.connection.resolve(connection);
        const token = credential && (credential.access !== undefined ? credential.access : credential.access_token !== undefined ? credential.access_token : credential.token !== undefined ? credential.token : typeof credential === "string" ? credential : undefined);
        if (typeof token === "string" && token.length > 0) {
          const scope = credential && credential.metadata && typeof credential.metadata.scope === "string" ? credential.metadata.scope : "";
          const scopes = scope.split(/\s+/).filter(Boolean);
          if (!scopes.includes("https://www.googleapis.com/auth/gmail.modify") && !scopes.includes("https://mail.google.com/")) {
            throw new Error("The Gmail connection has no write permission (gmail.modify). Reconnect Gmail from the Connections tab.");
          }
          return { token: token };
        }
        last = new Error("Gmail returned no access token.");
      } catch (error) {
        if (errorText(error).indexOf("no write permission") >= 0) throw error;
        last = error;
      }
      await sleep(250 * (attempt + 1));
    }
    throw last || new Error("Gmail is not available right now.");
  }

  // One Gmail REST call, with a token refresh on 401, abort support, and backoff on rate limits and server errors.
  async function call(session, method, path, body, tries) {
    const limit = typeof tries === "number" ? tries : 4;
    let last = { ok: false, status: 0, error: "Gmail request failed." };
    for (let attempt = 0; attempt < limit; attempt += 1) {
      if (session.signal && session.signal.aborted) return { ok: false, status: 0, error: "stopped" };
      let response;
      try {
        const headers = { Authorization: "Bearer " + session.token, Accept: "application/json" };
        const init = { method: method, headers: headers };
        if (body !== undefined) {
          headers["Content-Type"] = "application/json";
          init.body = JSON.stringify(body);
        }
        if (session.signal) init.signal = session.signal;
        response = await fetch(API + path, init);
      } catch (error) {
        if (session.signal && session.signal.aborted) return { ok: false, status: 0, error: "stopped" };
        last = { ok: false, status: 0, error: "network: " + errorText(error) };
        if (attempt + 1 < limit) { await sleep(500 * (attempt + 1)); continue; }
        return last;
      }
      const text = await response.text().catch(function () { return ""; });
      if (response.ok) {
        let json = null;
        try { json = text === "" ? null : JSON.parse(text); } catch (error) { json = null; }
        return { ok: true, status: response.status, json: json };
      }
      let message = text.slice(0, 300);
      try {
        const parsed = JSON.parse(text);
        if (parsed && parsed.error && parsed.error.message) message = String(parsed.error.message);
      } catch (error) { /* not JSON */ }
      const rate = /rate ?limit|quota|userrate/i.test(text);
      last = { ok: false, status: response.status, error: message || "Gmail refused the request." };
      if (response.status === 401 && attempt + 1 < limit) {
        try {
          const fresh = await openGmail();
          session.token = fresh.token;
        } catch (error) {
          return { ok: false, status: 401, error: errorText(error) };
        }
        continue;
      }
      if ((response.status === 429 || response.status >= 500 || (response.status === 403 && rate)) && attempt + 1 < limit) {
        const header = response.headers && typeof response.headers.get === "function" ? Number(response.headers.get("retry-after")) : NaN;
        const wait = Number.isFinite(header) && header > 0 ? Math.min(15000, header * 1000) : Math.min(8000, 1000 * Math.pow(2, attempt));
        await sleep(wait);
        continue;
      }
      return last;
    }
    return last;
  }

  function headerOf(message, name) {
    const headers = message && message.payload && Array.isArray(message.payload.headers) ? message.payload.headers : [];
    const found = headers.find(function (item) { return item != null && String(item.name).toLowerCase() === name; });
    return found != null && found.value != null ? clean(found.value, 600) : "";
  }

  // Facts about one thread, straight from Gmail: who sent the latest message, subject, and the labels that separate
  // important mail from junk. The model cannot fake these; they come from the thread itself. (Attachment names are not
  // in metadata format; the bot inspects those with get_thread before proposing a cleanup.)
  async function inspect(session, id) {
    const path = "/users/me/threads/" + encodeURIComponent(id) + "?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date";
    const got = await call(session, "GET", path);
    if (!got.ok) return { id: id, error: got.error, status: got.status };
    const thread = got.json || {};
    const messages = Array.isArray(thread.messages) ? thread.messages : [];
    const labels = new Set();
    for (const message of messages) {
      const ids = message && Array.isArray(message.labelIds) ? message.labelIds : [];
      for (const label of ids) labels.add(String(label));
    }
    const last = messages.length > 0 ? messages[messages.length - 1] : null;
    const first = messages.length > 0 ? messages[0] : null;
    const subject = (last && headerOf(last, "subject")) || (first && headerOf(first, "subject")) || "(no subject)";
    const from = (last && headerOf(last, "from")) || (first && headerOf(first, "from")) || "(unknown sender)";
    const starred = labels.has("STARRED");
    const important = labels.has("IMPORTANT");
    const replied = labels.has("SENT");
    return {
      id: typeof thread.id === "string" ? thread.id : id,
      from: from.slice(0, 90),
      subject: subject.slice(0, 120),
      starred: starred,
      important: important,
      replied: replied,
      unread: labels.has("UNREAD"),
      trash: labels.has("TRASH"),
      spam: labels.has("SPAM"),
      flagged: starred || important || replied,
    };
  }
  async function inspectAll(session, ids) {
    const out = [];
    for (let i = 0; i < ids.length; i += 4) {
      const chunk = ids.slice(i, i + 4);
      const got = await Promise.all(chunk.map(function (id) { return inspect(session, id); }));
      for (const item of got) out.push(item);
      if (session.signal && session.signal.aborted) break;
    }
    return out;
  }

  // Undo records: read-modify-write is synchronous (no await in the middle), and writes go to a sibling file first so a
  // crash cannot truncate the manifest. A manifest that exists but cannot be parsed is preserved, never overwritten.
  function readBatches() {
    let text;
    try { text = readFileSync(batchesURL, "utf8"); } catch (error) {
      if (error && error.code === "ENOENT") return [];
      // Busy or refused is not empty: writing now would erase every earlier batch.
      throw error;
    }
    if (String(text).trim() === "") return [];
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) return parsed.filter(function (item) { return item != null && typeof item.id === "string" && Array.isArray(item.ids); });
    } catch (error) { /* corrupt */ }
    try { renameSync(batchesURL, corruptURL); } catch (error) { /* keep it in place */ }
    throw new Error("The undo record gmail-batches.json was unreadable, so it was kept aside (gmail-batches.corrupt.json) instead of being overwritten. Nothing was moved.");
  }
  // Batches that can still be undone are kept past the usual number: only restored ones, and those Gmail has already
  // emptied from Trash, make room.
  function writeBatches(list) {
    const kept = list.slice(-MOST_BATCHES);
    while (kept.length > KEEP_BATCHES) {
      const old = kept.findIndex(function (item) { return item.restored === true || Date.now() - Date.parse(item.at) > 31 * 86400000; });
      if (old < 0) break;
      kept.splice(old, 1);
    }
    const temp = new URL("gmail-batches.json.tmp", folder);
    writeFileSync(temp, JSON.stringify(kept, null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
    renameSync(temp, batchesURL);
  }
  // Writes one batch into the record as it is on disk now.
  function saveBatch(batch) {
    const all = readBatches();
    const at = all.findIndex(function (item) { return item.id === batch.id; });
    if (at >= 0) all[at] = batch; else all.push(batch);
    writeBatches(all);
  }
  // Another program (an antivirus, a backup) may hold the file for a moment.
  async function keepBatch(batch) {
    for (let attempt = 0; ; attempt += 1) {
      try { return saveBatch(batch); } catch (error) {
        if (attempt >= 2 || error == null || error.code === undefined) throw error;
      }
      await sleep(100 * (attempt + 1));
    }
  }
  // What is left to take out of Trash. A batch cut off in the middle counts what it moved and the few that were on their
  // way, never the ones it had not reached. `unknown` got no answer from Gmail: it may have moved them, and taking out
  // of Trash one that is not there changes nothing.
  function pendingOf(batch) {
    const listOr = function (value) { return Array.isArray(value) ? value : []; };
    const moved = batch.done === true ? listOr(batch.ok).concat(listOr(batch.unknown)) : Array.isArray(batch.trying) ? listOr(batch.ok).concat(batch.trying) : batch.ids;
    const back = listOr(batch.back);
    return moved.filter(function (id) { return !back.includes(id); });
  }

  const WORDS = {
    en: {
      title: function (n) { return "Move " + n + " thread" + (n === 1 ? "" : "s") + " to Trash"; },
      question: "What should I do?",
      reason: "Reason (stated by the bot): ",
      recover: "They go to Trash and can be restored for 30 days. Nothing is deleted forever.",
      examples: "Examples: ",
      senders: function (n) { return "Senders (" + n + "): "; },
      added: function (n) { return "Careful: " + n + " of these " + (n === 1 ? "was" : "were") + " not in the list you were shown."; },
      flagged: function (n) { return "Flagged (" + n + "): "; },
      flagMore: function (n) { return " … (+" + n + " more)"; },
      star: "starred", important: "important", replied: "you sent mail in it",
      approveAll: function (n) { return "Approve all (" + n + ")"; },
      approveAllHint: function (n) { return "Moves the " + n + " thread" + (n === 1 ? "" : "s") + " above to Trash."; },
      approveSafe: function (n) { return "Approve without the flagged (" + n + ")"; },
      approveSafeHint: function (n, f) { return "Moves " + n + " and leaves the " + f + " flagged one" + (f === 1 ? "" : "s") + " untouched."; },
      total: function (n) { return n + " thread" + (n === 1 ? "" : "s") + " to move"; },
      markedLine: function (f, important, starred, replied) {
        if (f === 0) return "0 flagged";
        const parts = [];
        if (important > 0) parts.push(important + " important");
        if (starred > 0) parts.push(starred + " starred");
        if (replied > 0) parts.push(replied + " you sent mail in");
        return f + " flagged (" + parts.join(", ") + ")";
      },
      review: function (n) { return "View the full list (" + n + ")"; },
      reviewHint: "Shows every thread in the chat first; nothing is moved.",
      reviewNote: "Choose the full-list option to read every thread before deciding.",
      cancel: "Cancel",
      cancelHint: "Nothing changes.",
      cancelled: "The user cancelled the request. Nothing was moved. Ask the user what to change.",
      stopped: "The request was stopped before the user answered. Nothing was moved.",
      timedOut: "The user did not answer in time. Nothing was moved. Ask again when the user is ready.",
      other: function (text) { return "The user answered something else instead of choosing an option. Nothing was moved. Their answer: " + text; },
      unreadable: function (n) { return n + " thread" + (n === 1 ? "" : "s") + " could not be read and were left out."; },
      skipped: function (n) { return n + " thread" + (n === 1 ? "" : "s") + " already in Trash were skipped."; },
      restore: {
        title: function (n) { return "Restore " + n + " thread" + (n === 1 ? "" : "s") + " from Trash"; },
        detail: function (when) { return "The batch from " + when + " is in Trash. Restoring puts its threads back out of Trash."; },
        none: "(no reason was recorded)",
        confirm: function (n) { return "Restore (" + n + ")"; },
        confirmHint: function () { return "Moves the batch's trashed threads back out of Trash."; },
        cancelled: "The user cancelled the restore. Nothing changed.",
        stopped: "The restore request was stopped before the user answered. Nothing changed.",
        timedOut: "The user did not answer the restore request in time. Nothing changed.",
        other: function (text) { return "The user answered something else instead of choosing an option. Nothing changed. Their answer: " + text; },
        noneMoved: "No threads from that batch were moved to Trash.",
      },
    },
    es: {
      title: function (n) { return "Mover " + n + " hilo" + (n === 1 ? "" : "s") + " a la Papelera"; },
      question: "¿Qué hago?",
      reason: "Motivo (según el bot): ",
      recover: "Van a la Papelera y se pueden restaurar durante 30 días. No se borra nada para siempre.",
      examples: "Ejemplos: ",
      senders: function (n) { return "Remitentes (" + n + "): "; },
      added: function (n) { return "Atención: " + n + (n === 1 ? " de estos hilos no estaba" : " de estos hilos no estaban") + " en la lista que se te mostró."; },
      flagged: function (n) { return "Marcados (" + n + "): "; },
      flagMore: function (n) { return " … (+" + n + " más)"; },
      star: "destacado", important: "importante", replied: "tienes mensajes tuyos",
      approveAll: function (n) { return "Aprobar todos (" + n + ")"; },
      approveAllHint: function (n) { return "Mueve a la Papelera " + (n === 1 ? "el hilo de arriba" : "los " + n + " hilos de arriba") + "."; },
      approveSafe: function (n) { return "Aprobar sin los marcados (" + n + ")"; },
      approveSafeHint: function (n, f) { return "Mueve " + n + " y deja " + f + " hilo" + (f === 1 ? "" : "s") + " marcado" + (f === 1 ? "" : "s") + " sin tocar."; },
      total: function (n) { return n + " hilo" + (n === 1 ? "" : "s") + " para mover"; },
      markedLine: function (f, important, starred, replied) {
        if (f === 0) return "0 marcados";
        const parts = [];
        if (important > 0) parts.push(important + " importante" + (important === 1 ? "" : "s"));
        if (starred > 0) parts.push(starred + " destacado" + (starred === 1 ? "" : "s"));
        if (replied > 0) parts.push(replied + " con mensajes tuyos");
        return f + " marcado" + (f === 1 ? "" : "s") + " (" + parts.join(", ") + ")";
      },
      review: function (n) { return "Ver la lista completa (" + n + ")"; },
      reviewHint: "Muestra todos los hilos en el chat primero; no se mueve nada.",
      reviewNote: "Elige la opción de la lista completa para leer todos los hilos antes de decidir.",
      cancel: "Cancelar",
      cancelHint: "No se cambia nada.",
      cancelled: "El usuario canceló la solicitud. No se movió nada. Pregúntale qué cambiar.",
      stopped: "La solicitud se detuvo antes de que el usuario respondiera. No se movió nada.",
      timedOut: "El usuario no respondió a tiempo. No se movió nada. Pregúntale de nuevo cuando esté listo.",
      other: function (text) { return "El usuario respondió otra cosa en vez de elegir una opción. No se movió nada. Su respuesta: " + text; },
      unreadable: function (n) { return n + " hilo" + (n === 1 ? "" : "s") + " no se pudo leer y quedó fuera."; },
      skipped: function (n) { return n + " hilo" + (n === 1 ? "" : "s") + " que ya estaba" + (n === 1 ? "" : "n") + " en la Papelera se omitió."; },
      restore: {
        title: function (n) { return "Restaurar " + n + " hilo" + (n === 1 ? "" : "s") + " de la Papelera"; },
        detail: function (when) { return "El lote del " + when + " está en la Papelera. Restaurar devuelve sus hilos fuera de la Papelera."; },
        none: "(no se guardó motivo)",
        confirm: function (n) { return "Restaurar (" + n + ")"; },
        confirmHint: function () { return "Saca de la Papelera los hilos de ese lote que se movieron."; },
        cancelled: "El usuario canceló la restauración. No se cambió nada.",
        stopped: "La restauración se detuvo antes de que el usuario respondiera. No se cambió nada.",
        timedOut: "El usuario no respondió a tiempo. No se cambió nada.",
        other: function (text) { return "El usuario respondió otra cosa en vez de elegir una opción. No se cambió nada. Su respuesta: " + text; },
        noneMoved: "Ningún hilo de ese lote se llegó a mover a la Papelera.",
      },
    },
  };
  function flagsOf(item, w) {
    const list = [];
    if (item.starred) list.push(w.star);
    if (item.important) list.push(w.important);
    if (item.replied) list.push(w.replied);
    return list.join(", ");
  }

  // One native OpenCode form (the same surface as the question tool) and wait for its answer. Any unexpected answer is
  // returned as-is so callers treat it as no approval; nothing is ever inferred from a dismiss, timeout or odd string.
  async function askForm(context, payload, texts) {
    let form;
    try {
      form = dataOf(await ctx.session.form.create(payload));
    } catch (error) {
      throw new Error("Could not show the approval request: " + errorText(error));
    }
    const formID = form && form.id;
    if (formID == null) throw new Error("The approval request could not be created.");
    const deadline = now() + APPROVAL_MS;
    let lost = 0;
    for (;;) {
      if (context.signal && context.signal.aborted) {
        try { await ctx.session.form.cancel({ sessionID: context.sessionID, formID: formID, message: "Stopped" }); } catch (error) { /* gone */ }
        return { decision: "", message: texts.stopped };
      }
      if (now() > deadline) {
        try { await ctx.session.form.cancel({ sessionID: context.sessionID, formID: formID, message: "Timed out" }); } catch (error) { /* gone */ }
        return { decision: "", message: texts.timedOut };
      }
      await sleep(Math.min(WAIT_MS, Math.max(1, deadline - now())));
      let detail;
      try { detail = dataOf(await ctx.session.form.get({ sessionID: context.sessionID, formID: formID })); } catch (error) { detail = undefined; }
      if (detail == null) {
        lost += 1;
        if (lost >= 20) return { decision: "", message: texts.stopped };
        continue;
      }
      lost = 0;
      const state = detail.state || {};
      if (state.status === "answered") {
        const answer = state.answer || {};
        return { decision: typeof answer.decision === "string" ? answer.decision : "", message: texts.cancelled };
      }
      if (state.status === "cancelled") return { decision: "cancel", message: texts.cancelled };
    }
  }

  // session -> the threads last listed in its chat for the user to read
  const reviewed = new Map();

  async function askUser(context, plan) {
    const w = WORDS[plan.lang] || WORDS.en;
    // Only a few examples fit in the form without becoming a wall of text. When the list is longer, the form offers a
    // full-list choice instead: nothing moves, the tool returns every item so the bot can show it in the chat, and the
    // user decides on a second, identical request with the list already read.
    const EXAMPLES = 3;
    const FLAGGED_SHOWN = 4;
    const shownFlagged = plan.flagged.slice(0, FLAGGED_SHOWN);
    const examples = plan.valid.slice(0, EXAMPLES);
    const needsReview = plan.valid.length > examples.length || plan.flagged.length > shownFlagged.length;
    const counts = { important: 0, starred: 0, replied: 0 };
    for (const item of plan.flagged) {
      if (item.important) counts.important += 1;
      if (item.starred) counts.starred += 1;
      if (item.replied) counts.replied += 1;
    }
    const options = [{ value: "all", label: w.approveAll(plan.valid.length), description: w.approveAllHint(plan.valid.length) }];
    if (plan.flagged.length > 0 && plan.safe.length > 0) {
      options.push({ value: "safe", label: w.approveSafe(plan.safe.length), description: w.approveSafeHint(plan.safe.length, plan.flagged.length) });
    }
    if (needsReview) options.push({ value: "review", label: w.review(plan.valid.length), description: w.reviewHint });
    options.push({ value: "cancel", label: w.cancel, description: w.cancelHint });
    // Safety facts (reason, counts, flagged mail, skipped counts) come first and are never cut; examples fill the rest.
    const head = [];
    if (plan.reason !== "") head.push(w.reason + plan.reason.slice(0, 160));
    if (plan.added > 0) head.push(w.added(plan.added));
    head.push(w.recover);
    head.push(w.total(plan.valid.length) + " · " + w.markedLine(plan.flagged.length, counts.important, counts.starred, counts.replied));
    if (shownFlagged.length > 0) {
      const names = shownFlagged.map(function (item) { return item.from + " [" + flagsOf(item, w) + "]"; });
      head.push(w.flagged(plan.flagged.length) + names.join("; ") + (plan.flagged.length > names.length ? w.flagMore(plan.flagged.length - names.length) : ""));
    }
    if (plan.unreadable > 0) head.push(w.unreadable(plan.unreadable));
    if (plan.skipped > 0) head.push(w.skipped(plan.skipped));
    if (needsReview) head.push(w.reviewNote);
    const headText = head.join("\n").slice(0, 1300);
    // The bot chooses the order of the list, so in a long one its first threads say little: name every sender instead,
    // the ones with fewest threads first, as those are the likeliest to be there by mistake.
    const senders = new Map();
    for (const item of plan.valid) senders.set(item.from, (senders.get(item.from) || 0) + 1);
    const names = Array.from(senders).sort(function (a, b) { return a[1] - b[1]; }).map(function (pair) { return pair[0] + (pair[1] > 1 ? " (" + pair[1] + ")" : ""); });
    let exampleLine = plan.valid.length > examples.length ? w.senders(senders.size) + names.join("; ") : w.examples + examples.map(function (item) { return item.from + " — " + item.subject; }).join("; ");
    const room = Math.max(0, 1800 - headText.length - 1);
    if (exampleLine.length > room) exampleLine = room > 1 ? exampleLine.slice(0, room - 1) + "…" : "";
    const description = exampleLine === "" ? headText : headText + "\n" + exampleLine;
    const result = await askForm(context, {
      sessionID: context.sessionID,
      title: w.title(plan.valid.length),
      metadata: { tool: TRASH_TOOL, action: "trash", count: plan.valid.length, flagged: plan.flagged.length, skipped: plan.skipped, unreadable: plan.unreadable, lang: plan.lang },
      fields: [{ key: "decision", type: "string", title: w.question, description: description, required: true, custom: false, options: options }],
    }, w);
    if (result.decision === "all" || result.decision === "safe") return { decision: result.decision };
    if (result.decision === "review" && needsReview) return { decision: "review" };
    if (result.decision !== "" && result.decision !== "cancel") return { decision: "cancel", message: w.other(clean(result.decision, 300)) };
    return { decision: "cancel", message: result.message || w.cancelled };
  }

  async function askRestore(context, plan) {
    const w = WORDS[plan.lang] || WORDS.en;
    const r = w.restore;
    const when = plan.at ? String(plan.at).slice(0, 10) : "(?)";
    const description = (w.reason + (plan.reason || r.none) + "\n" + r.detail(when)).slice(0, 1800);
    const result = await askForm(context, {
      sessionID: context.sessionID,
      title: r.title(plan.count),
      metadata: { tool: RESTORE_TOOL, action: "restore", count: plan.count, batch: plan.batch, lang: plan.lang },
      fields: [{ key: "decision", type: "string", title: w.question, description: description, required: true, custom: false, options: [
        { value: "restore", label: r.confirm(plan.count), description: r.confirmHint() },
        { value: "cancel", label: w.cancel, description: w.cancelHint },
      ] }],
    }, r);
    if (result.decision === "restore") return { approved: true };
    if (result.decision !== "" && result.decision !== "cancel") return { approved: false, message: r.other(clean(result.decision, 300)) };
    return { approved: false, message: result.message || r.cancelled };
  }

  // Check the caller against the same bot connection rules as every other connected tool. For Ask and Full bots this
  // passes without a prompt, because these tools show their own one-request approval; read-only and ungranted agents
  // are refused by the permission hook.
  async function assertAllowed(context, action, resources) {
    if (typeof ctx.permission.assert !== "function") throw new Error("This OpenCode version cannot check permissions for " + action + ".");
    const request = { sessionID: context.sessionID, action: action, resources: resources, save: [] };
    if (context.agent) request.agent = context.agent;
    if (context.messageID && context.id) request.source = { type: "tool", messageID: context.messageID, id: context.id };
    await ctx.permission.assert(request);
  }

  const trashTool = {
    name: TRASH_TOOL,
    description: "Move a list of Gmail threads to Trash as one user-approved batch (up to 75 threads per call, Gmail API quota; split larger cleanups into lists of at most 75, each approved by the user). Use this for cleaning up Gmail instead of calling trash_thread/trash_message one by one. The user sees ONE approval request with the count, the reason you give, examples, and any starred, important or threads with messages from the user flagged; they choose to approve all, approve without the flagged ones, or cancel. When the list is long the request also offers to show the full list in the chat: if the result has needs_review: true, nothing was moved; show the user every item from items (sender, subject and flags, none omitted), then call this tool again with the same threads and reason so they can approve. Before calling: search the mailbox and read the candidates; apply the user's own instructions; leave out anything doubtful or that the user would not want lost (starred, important, threads the user wrote in, receipts, security, banking, legal, personal mail); skip threads already in Trash. Pass reason as the rule you applied, in the user's language, and lang as the user's language. The approval covers exactly that list. Trash is recoverable for 30 days; undo with " + RESTORE_TOOL + ".",
    input: {
      type: "object",
      properties: {
        threads: { type: "array", items: { type: "string" }, minItems: 1, maxItems: MAX_THREADS, description: "Gmail thread IDs to move to Trash" },
        reason: { type: "string", description: "The user's rule or request this cleanup follows, shown in the approval request, in the user's language" },
        lang: { type: "string", enum: ["es", "en"], description: "Language of the conversation with the user" },
      },
      required: ["threads", "reason"],
      additionalProperties: false,
    },
    options: { codemode: false },
    execute: async function (input, context) {
      const raw = input && Array.isArray(input.threads) ? input.threads : null;
      if (raw == null) throw new Error("threads must be a list of Gmail thread IDs.");
      const unique = [];
      const seen = new Set();
      for (const item of raw) {
        if (typeof item !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(item.trim())) throw new Error("Invalid Gmail thread id: " + String(item).slice(0, 60));
        const id = item.trim();
        if (!seen.has(id)) { seen.add(id); unique.push(id); }
      }
      if (unique.length === 0) throw new Error("No Gmail thread IDs were given.");
      if (unique.length > MAX_THREADS) throw new Error("Too many threads for one request (" + unique.length + "). The most is " + MAX_THREADS + " per call because of Gmail's API quota; split the cleanup into lists of at most " + MAX_THREADS + ", each approved by the user.");
      const lang = input.lang === "es" ? "es" : "en";
      const reason = typeof input.reason === "string" ? clean(input.reason, 300) : "";
      if (context == null || context.sessionID == null) throw new Error("No session to ask the user in.");
      await assertAllowed(context, TRASH_TOOL, [unique.length + " thread(s)"]);
      const session = await openGmail();
      session.signal = context.signal;
      const infos = await inspectAll(session, unique);
      const unreadable = infos.filter(function (item) { return item.error != null; });
      const found = infos.filter(function (item) { return item.error == null; });
      const already = found.filter(function (item) { return item.trash; });
      const valid = found.filter(function (item) { return !item.trash; });
      if (valid.length === 0) {
        if (found.length === 0) {
          throw new Error("Could not read any of those Gmail threads: " + unreadable[0].error + ". If Gmail's REST API is not enabled in the user's Google Cloud project, tell the user; the MCP trash tools still work one thread at a time with Google's own confirmation.");
        }
        return { content: JSON.stringify({ approved: false, moved: 0, skipped_already_in_trash: already.length, unreadable: unreadable.slice(0, 10).map(function (item) { return { id: item.id, error: item.error }; }), message: "Nothing was moved: every readable thread was already in Trash." }) };
      }
      const flagged = valid.filter(function (item) { return item.flagged; });
      const safe = valid.filter(function (item) { return !item.flagged; });
      // A list that is not the one just shown in the chat says so in the request.
      const seenBefore = reviewed.get(context.sessionID);
      const added = seenBefore ? valid.filter(function (item) { return !seenBefore.has(item.id); }).length : 0;
      const shownAt = now();
      const approval = await askUser(context, { added: added, lang: lang, reason: reason, valid: valid, flagged: flagged, safe: safe, skipped: already.length, unreadable: unreadable.length });
      const base = { skipped_already_in_trash: already.length, unreadable: unreadable.slice(0, 10).map(function (item) { return { id: item.id, error: item.error }; }) };
      if (approval.decision === "review") {
        reviewed.set(context.sessionID, new Set(valid.map(function (item) { return item.id; })));
        if (reviewed.size > 50) reviewed.delete(reviewed.keys().next().value);
        const items = valid.map(function (item) {
          const marks = [];
          if (item.important) marks.push("important");
          if (item.starred) marks.push("starred");
          if (item.replied) marks.push("sent_by_user");
          return { id: item.id, from: item.from, subject: item.subject, flagged: item.flagged, flags: marks };
        });
        return { content: JSON.stringify(Object.assign({
          approved: false,
          needs_review: true,
          moved: 0,
          count: items.length,
          flagged_count: flagged.length,
          items: items,
          message: "Nothing was moved. Show ALL " + items.length + " items to the user in a readable list (one line each: sender, subject, flags; omit none, do not shorten the list), then call " + TRASH_TOOL + " again with the same threads and reason so the user can approve or cancel. Do not add or remove threads unless the user asks.",
        }, base)) };
      }
      reviewed.delete(context.sessionID);
      if (approval.decision !== "all" && approval.decision !== "safe") {
        return { content: JSON.stringify(Object.assign({ approved: false, moved: 0, message: approval.message || "Nothing was moved." }, base)) };
      }
      let targets = approval.decision === "safe" ? safe : valid;
      let changed = 0;
      if (now() - shownAt > RECHECK_MS) {
        // The request was open for a while: a thread that got a star or an answer meanwhile is not what was approved.
        const fresh = new Map((await inspectAll(session, targets.map(function (item) { return item.id; }))).map(function (item) { return [item.id, item]; }));
        const same = targets.filter(function (item) {
          const next = fresh.get(item.id);
          return next != null && next.error == null && !next.trash && (item.flagged || !next.flagged);
        });
        changed = targets.length - same.length;
        targets = same;
        base.left_out_because_they_changed = changed;
      }
      if (targets.length === 0) {
        return { content: JSON.stringify(Object.assign({ approved: false, moved: 0, message: "No threads were left to move after leaving the flagged ones out." }, base)) };
      }
      const batch = { id: "g-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 7), at: new Date().toISOString(), reason: reason.slice(0, 200), ids: targets.map(function (item) { return item.id; }), ok: [], moved: 0, failed: [], done: false, restored: false };
      const moved = [];
      const failed = [];
      const unknown = [];
      let unsaved = "";
      for (let i = 0; i < targets.length; i += 4) {
        if (session.signal && session.signal.aborted) break;
        const chunk = targets.slice(i, i + 4);
        // The record goes first, so whatever moves can be undone even if the app closes in the middle.
        batch.ok = moved.slice();
        batch.trying = chunk.map(function (item) { return item.id; });
        try { await keepBatch(batch); } catch (error) {
          if (i === 0) throw new Error("Could not save the undo record; nothing was moved. " + errorText(error));
          unsaved = "The undo record could not be saved, so the rest was not moved. " + errorText(error);
          break;
        }
        const done = await Promise.all(chunk.map(async function (item) {
          const result = await call(session, "POST", "/users/me/threads/" + encodeURIComponent(item.id) + "/trash");
          return { id: item.id, result: result };
        }));
        for (const entry of done) {
          if (entry.result.ok) { moved.push(entry.id); continue; }
          if (entry.result.status === 0 || entry.result.status >= 500) unknown.push(entry.id);
          failed.push({ id: entry.id, status: entry.result.status, error: entry.result.error });
        }
      }
      batch.done = true;
      batch.ok = moved.slice();
      batch.moved = moved.length;
      batch.failed = failed.slice(0, 20);
      batch.unknown = unknown;
      delete batch.trying;
      try { await keepBatch(batch); } catch (error) { /* the record from the last step still has the ids */ }
      const undo = "Undo with " + RESTORE_TOOL + " (batch " + batch.id + ")";
      const said = [];
      if (unsaved !== "") said.push(unsaved);
      if (moved.length > 0) said.push("Moved " + moved.length + " of " + targets.length + " to Trash. " + undo + "; Gmail empties Trash after 30 days.");
      else said.push("Nothing was confirmed as moved to Trash. Tell the user it did not work.");
      if (failed.length > unknown.length) said.push("Gmail refused " + (failed.length - unknown.length) + "; see failed.");
      if (unknown.length > 0) said.push("Gmail did not answer for " + unknown.length + ", which may be in Trash" + (moved.length > 0 ? "; the undo covers them too." : ". " + undo + "."));
      const summary = Object.assign({
        approved: true,
        moved: moved.length,
        left_flagged: approval.decision === "safe" ? flagged.length : 0,
        failed: failed.slice(0, 10),
        unconfirmed: unknown.length,
        batch: batch.id,
        aborted: Boolean(session.signal && session.signal.aborted),
        message: said.join(" "),
      }, base);
      return { content: JSON.stringify(summary) };
    },
  };

  const restoreTool = {
    name: RESTORE_TOOL,
    description: "Restore (move back out of Trash) a batch of Gmail threads moved by " + TRASH_TOOL + ". Shows the user one approval request for that batch first. Omit batch to restore the newest batch that has not been restored yet; pass lang as the user's language.",
    input: {
      type: "object",
      properties: {
        batch: { type: "string", description: "Batch id returned by " + TRASH_TOOL + "; leave empty for the newest one" },
        lang: { type: "string", enum: ["es", "en"], description: "Language of the conversation with the user" },
      },
      additionalProperties: false,
    },
    options: { codemode: false },
    execute: async function (input, context) {
      const wanted = input && typeof input.batch === "string" ? input.batch.trim() : "";
      const lang = input && input.lang === "es" ? "es" : "en";
      if (context == null || context.sessionID == null) throw new Error("No session to restore a batch in.");
      await assertAllowed(context, RESTORE_TOOL, [wanted === "" ? "newest batch" : wanted.slice(0, 60)]);
      const batches = readBatches();
      let batch;
      if (wanted !== "") {
        batch = batches.find(function (item) { return item.id === wanted; });
      } else {
        for (let i = batches.length - 1; i >= 0; i -= 1) {
          if (batches[i].restored !== true && Array.isArray(batches[i].ids) && batches[i].ids.length > 0) { batch = batches[i]; break; }
        }
      }
      if (batch == null) throw new Error(wanted === "" ? "There is no batch of moved threads to restore." : "No batch found with id " + wanted.slice(0, 60) + ".");
      const ids = pendingOf(batch);
      const words = WORDS[lang] || WORDS.en;
      if (ids.length === 0) {
        batch.restored = true;
        batch.restoredAt = new Date().toISOString();
        try { saveBatch(batch); } catch (error) { /* nothing was changed */ }
        return { content: JSON.stringify({ restored: 0, failed: [], batch: batch.id, message: words.restore.noneMoved || "No threads from that batch were moved to Trash." }) };
      }
      const approval = await askRestore(context, { lang: lang, reason: batch.reason || "", at: batch.at || "", count: ids.length, batch: batch.id });
      if (!approval.approved) {
        return { content: JSON.stringify({ approved: false, restored: 0, batch: batch.id, message: approval.message || words.restore.cancelled }) };
      }
      const session = await openGmail();
      session.signal = context.signal;
      const ok = [];
      const failed = [];
      for (let i = 0; i < ids.length; i += 4) {
        if (session.signal && session.signal.aborted) break;
        const chunk = ids.slice(i, i + 4);
        const got = await Promise.all(chunk.map(async function (id) {
          const result = await call(session, "POST", "/users/me/threads/" + encodeURIComponent(id) + "/untrash");
          return { id: id, result: result };
        }));
        for (const entry of got) {
          if (entry.result.ok) ok.push(entry.id);
          else failed.push({ id: entry.id, status: entry.result.status, error: entry.result.error });
        }
      }
      // Restored means every thread is out of Trash. One that Gmail no longer has cannot come back and is not waited for,
      // unless none was found: then this is probably another account, and the batch stays as it was.
      const gone = failed.filter(function (item) { return item.status === 404; }).map(function (item) { return item.id; });
      batch.back = (Array.isArray(batch.back) ? batch.back : []).concat(ok);
      if (batch.back.length > 0) batch.back = batch.back.concat(gone);
      const left = pendingOf(batch).length;
      batch.restored = left === 0;
      batch.restoredAt = new Date().toISOString();
      batch.restoredCount = (batch.restoredCount || 0) + ok.length;
      try { saveBatch(batch); } catch (error) { /* the threads are already out of Trash; restoring them again is harmless */ }
      return { content: JSON.stringify({ approved: true, restored: ok.length, left_in_trash: left, failed: failed.slice(0, 10), batch: batch.id, aborted: Boolean(session.signal && session.signal.aborted), message: ok.length === 0 ? "Nothing could be restored." : left > 0 ? "Some threads are still in Trash. Call this tool again with the same batch to restore the rest." : "Threads moved back out of Trash." }) };
    },
  };

  return { trashTool: trashTool, restoreTool: restoreTool };
}

module.exports = { createGmailTools: createGmailTools };
