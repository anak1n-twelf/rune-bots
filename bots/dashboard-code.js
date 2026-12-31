// The code that brings a card up to date by itself. A bot writes it, the user allows it once, and it runs here without a
// model. It runs in Node with everything shut (--permission): it can read the folders the user allowed and nothing else.
// For a web address, a command or a key it asks this file, which only does what is on the card's list, so what the user
// reads before allowing it is all it can do.
const M = require("./dashboard-model");

const TIME_S = 120; // a run longer than this is stopped
const LOOK_S = 15; // how often it is seen what is due
const AT_ONCE = 3;
const REQUESTS = 6; // of one run, at the same time
const MAX_OUT = 20000000; // characters one run may say
const NODE = 25; // the first Node that can shut the internet too

// Runs inside Node. Told `start`, it runs the code as a module and says `done` or `error`; in between it asks for things.
const RUNNER = `
const files = require("node:fs"), { inspect } = require("node:util");
const say = (m, then) => process.stdout.write(JSON.stringify(m) + "\\n", then);
const waiting = new Map();
let count = 0, answer = null, buffer = "";
const ask = (m) => new Promise((yes, no) => { count += 1; waiting.set(count, { yes, no }); say({ ...m, id: count }); });
const end = (m) => say(m, () => process.exit(0));
const text = (v) => typeof v === "string" ? v : inspect(v, { depth: 3 });
const place = (e) => (/data:text\\/javascript[^\\n]*?:(\\d+):\\d+\\)?$/m.exec(String(e && e.stack)) || [])[1];
const failed = (e) => { const line = place(e); end({ type: "error", text: String(e && e.message || e).split("\\n")[0].slice(0, 500) + (line ? " (line " + line + ")" : "") }); };
async function begin(start) {
  const card = {
    data: start.data, title: start.title, history: start.history,
    save(data) { answer = { data }; },
    edit(edit) { answer = { edit }; },
    read: (path) => files.readFileSync(path, "utf8"),
    async fetch(url, options = {}) {
      const r = await ask({ type: "fetch", url: String(url), method: options.method, headers: options.headers && Object.fromEntries(options.headers.entries ? options.headers.entries() : Object.entries(options.headers)), body: options.body === undefined || options.body === null ? undefined : String(options.body) });
      return { ok: r.ok, status: r.status, headers: { get: (name) => r.headers[String(name).toLowerCase()] ?? null }, text: async () => r.text, json: async () => JSON.parse(r.text) };
    },
    run: (...command) => ask({ type: "run", command: command.flat().map(String) }),
  };
  globalThis.card = card;
  globalThis.fetch = card.fetch;
  for (const level of ["log", "info", "warn", "error", "debug"]) console[level] = (...a) => say({ type: "log", text: a.map(text).join(" ").slice(0, 500) });
  for (const name of Object.keys(process.env)) delete process.env[name];
  // Node's permissions do not reach these: sqlite opens any file, and the others change how the rest is guarded.
  // Compared by hand: the code could change what a method such as test() or includes() says.
  const SHUT = ["sqlite", "module", "v8", "vm", "wasi", "inspector", "inspector/promises", "repl", "trace_events", "test", "test/reporters"];
  const shut = (name) => { for (let i = 0; i < SHUT.length; i += 1) if (name === SHUT[i] || name === "node:" + SHUT[i]) throw new Error(name + " cannot be used here"); };
  Object.freeze(SHUT);
  require("node:module").registerHooks({ resolve(name, context, next) { shut(name); const found = next(name, context); shut(found.url); return found; } });
  for (const name of ["kill", "_kill", "_debugProcess", "_debugEnd", "_startProfilerIdleNotifier", "binding", "_linkedBinding", "dlopen", "mainModule", "report", "getBuiltinModule"]) { try { Object.defineProperty(process, name, { value: undefined }); } catch {} }
  for (const name of ["require", "module", "exports"]) delete globalThis[name];
  try {
    await import("data:text/javascript;charset=utf-8," + encodeURIComponent(start.code));
    if (answer === null) throw new Error("the code ended without calling card.save(data) or card.edit(change)");
    end({ type: "done", ...answer });
  } catch (e) { failed(e); }
}
process.on("uncaughtException", failed);
process.on("unhandledRejection", failed);
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  for (let at; (at = buffer.indexOf("\\n")) >= 0;) {
    const m = JSON.parse(buffer.slice(0, at));
    buffer = buffer.slice(at + 1);
    if (m.start) begin(m.start);
    else { const one = waiting.get(m.id); waiting.delete(m.id); if (one) m.error === undefined ? one.yes(m.value) : one.no(new Error(m.error)); }
  }
});
say({ type: "hello", version: process.versions.node, shut: process.permission !== undefined && !process.permission.has("net") });
`;

/** The host of an https address, or null for any other. Written by hand: what looks odd is refused, not guessed. */
function hostOf(url) {
  const parts = /^https:\/\/([a-z0-9.-]+)(?::443)?(?:[/?#]|$)/i.exec(url);
  return parts === null || /[\s\\]/.test(url) ? null : parts[1].toLowerCase();
}

/**
 * @param {any} host { ctx, log, changed, disposed(), on(), cards(), card(id), history(id), apply(id, sign, out, startedAt) }
 */
module.exports = function createCode(host) {
  const service = (name) => {
    try {
      return host.ctx.GetService(name);
    } catch {
      return null;
    }
  };
  // Shared by every window and gone with the app: { id: { at, by, busy?, error?, node? } }.
  const store = service("Store");
  const runs = typeof store?.Memory === "function" ? store.Memory("dashboardRuns", {}) : null;
  const own = {};
  const me = String(service("System")?.RandomId?.() ?? Date.now()) + String(Date.now());
  const stateOf = (id) => (runs === null ? own : runs.Get() ?? {})[id];
  function setState(id, state) {
    if (runs === null) {
      own[id] = state;
    } else {
      runs.Set({ ...runs.Get(), [id]: state });
    }
    host.changed.Fire();
  }
  runs?.Changed.Connect(() => host.changed.Fire());

  const busy = (state) => state?.busy === true && Date.now() - state.at < (TIME_S + 30) * 1000;

  // ---------------------------------------------------------------- keys

  // One key for each site and name, whichever card asks for it. No card, bot or file ever holds it.
  const keyId = (name, site) => "dash." + site + "." + name;
  const keyring = () => {
    const secrets = service("Secrets");
    return secrets !== null && secrets !== undefined && secrets.Available() === true ? secrets : null;
  };
  async function keyOf(name, site) {
    try {
      return (await keyring()?.GetAsync(keyId(name, site))) ?? null;
    } catch {
      return null;
    }
  }

  // ---------------------------------------------------------------- what the code asks for

  async function reach(update, m) {
    const site = hostOf(m.url);
    if (site === null || !(update.hosts ?? []).includes(site)) {
      throw new Error((site ?? m.url.slice(0, 80)) + " is not in update.hosts: name it there, over https, and the user will be asked again");
    }
    const method = String(m.method ?? "GET").toUpperCase();
    if (!["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"].includes(method)) {
      throw new Error("fetch cannot use the method " + method);
    }
    const values = [];
    for (const [name, where] of Object.entries(update.keys ?? {})) {
      if (JSON.stringify([m.url, m.headers ?? {}, m.body ?? ""]).includes("{{" + name + "}}")) {
        if (where !== site) {
          throw new Error("the key " + name + " is only for " + where);
        }
        const value = await keyOf(name, where);
        if (value === null) {
          throw new Error("the user has not given the key " + name);
        }
        values.push([name, value]);
      }
    }
    const fill = (text) => values.reduce((out, [name, value]) => out.split("{{" + name + "}}").join(value), String(text));
    // The site may repeat the key as it is, or as it went in the address.
    const forms = (value) => [...new Set([encodeURIComponent(value), encodeURIComponent(value).replace(/%20/g, "+"), encodeURI(value), JSON.stringify(value).slice(1, -1), value])].sort((a, b) => b.length - a.length);
    const hide = (text) => values.reduce((out, [name, value]) => forms(value).reduce((now, form) => now.split(form).join("{{" + name + "}}"), out), String(text));
    const url = values.reduce((out, [name, value]) => out.split("{{" + name + "}}").join(encodeURIComponent(value)), m.url);
    const response = await service("Http").FetchAsync({
      url, method, timeout: 60, headers: Object.fromEntries(Object.entries(m.headers ?? {}).map(([name, value]) => [name, fill(value)])),
      ...(m.body === undefined || method === "GET" || method === "HEAD" ? {} : { body: fill(m.body) }),
    });
    if (response.status === 0) {
      throw new Error(site + " did not answer" + (response.error ? ": " + hide(response.error) : ""));
    }
    return { ok: response.ok, status: response.status, headers: Object.fromEntries(Object.entries(response.headers ?? {}).map(([name, value]) => [name, hide(value)])), text: hide(response.text ?? "") };
  }

  async function command(update, m) {
    const wanted = JSON.stringify(m.command);
    if (!(update.runs ?? []).some((item) => JSON.stringify(item) === wanted)) {
      throw new Error("this command is not in update.runs, where each one goes whole: " + wanted.slice(0, 200));
    }
    const [program, ...args] = m.command;
    const out = await service("Process").RunAsync({ program, args, timeout: 60 });
    if (out.error) {
      throw new Error(program + " could not start: " + out.error);
    }
    return { ok: out.ok, code: out.code ?? null, stdout: out.stdout, stderr: out.stderr };
  }

  // ---------------------------------------------------------------- a run

  /** Runs a card's code: { data } or { edit } with what it answered, or { error, node? } (node: Node itself is missing). */
  function execute(card) {
    const update = card.update;
    return new Promise((resolve) => {
      let ended = false;
      let buffer = "";
      let said = 0;
      let started = false;
      let noise = "";
      let handle = null;
      const finish = (out) => {
        if (!ended) {
          ended = true;
          resolve(out);
          try {
            handle?.Kill();
          } catch {
            // It had already gone.
          }
        }
      };
      // A few at a time: code that asks for a thousand things does not start a thousand programs.
      const queue = [];
      let working = 0;
      const next = () => {
        while (!ended && working < REQUESTS && queue.length > 0) {
          working += 1;
          queue.shift()().finally(() => {
            working -= 1;
            next();
          });
        }
      };
      const reply = (id, start) => {
        queue.push(() => answer(id, start()));
        next();
      };
      const answer = (id, work) => work.then((value) => ({ id, value }), (error) => ({ id, error: String(error?.message ?? error) })).then((out) => {
        if (!ended) {
          handle.Write(JSON.stringify(out) + "\n");
        }
      });
      const hear = (m) => {
        if (m.type === "hello") {
          if (parseInt(m.version, 10) < NODE || m.shut !== true) {
            finish({ error: "Node.js " + String(m.version), node: true });
          } else if (!started) {
            started = true;
            handle.Write(JSON.stringify({ start: { code: update.code, data: card.data, title: card.title, history: host.history(card.id) } }) + "\n");
          }
        } else if (m.type === "fetch") {
          reply(m.id, () => reach(update, m));
        } else if (m.type === "run") {
          reply(m.id, () => command(update, m));
        } else if (m.type === "log") {
          noise = String(m.text);
        } else if (m.type === "done") {
          finish(m.edit === undefined ? { data: m.data } : { edit: m.edit });
        } else if (m.type === "error") {
          finish({ error: String(m.text) + (noise === "" ? "" : " · " + noise.slice(0, 200)) });
        }
      };
      try {
        handle = service("Process").Spawn({
          program: "node", keepStdin: true, timeout: TIME_S, env: { NODE_OPTIONS: "" },
          args: ["--permission", ...(update.reads ?? []).map((path) => "--allow-fs-read=" + path), "--no-warnings", "--max-old-space-size=256", "-e", RUNNER],
        });
        handle.Output.Connect((stream, chunk) => {
          if (ended) {
            return;
          }
          said += chunk.length;
          if (said > MAX_OUT) {
            finish({ error: "the code said too much" });
            return;
          }
          if (stream !== "stdout") {
            noise = (noise + chunk).slice(-400);
            return;
          }
          buffer += chunk;
          for (let at = buffer.indexOf("\n"); at >= 0 && !ended; at = buffer.indexOf("\n")) {
            const line = buffer.slice(0, at);
            buffer = buffer.slice(at + 1);
            let m = null;
            try {
              m = JSON.parse(line);
            } catch {
              noise = line.slice(0, 400);
            }
            if (m !== null && typeof m === "object") {
              hear(m);
            }
          }
        });
        handle.Exited.Connect((exit) => {
          // Its last words may still be on their way.
          task.delay(0.2, () => {
            if (exit.timedOut) {
              finish({ error: "it took more than " + String(TIME_S) + " seconds" });
            } else if (!started) {
              finish({ error: String(exit.error ?? noise).slice(0, 200), node: true });
            } else {
              finish({ error: "it ended without an answer" + (noise === "" ? "" : ": " + noise.trim().slice(0, 300)) });
            }
          });
        });
      } catch (error) {
        finish({ error: String(error), node: true });
      }
    });
  }

  const ready = (card) => card?.update !== undefined && card.approved === true;

  /** Runs the code of a card the user allowed. Only one window does, and never twice at a time. */
  async function run(id) {
    const card = host.card(id);
    if (!ready(card) || busy(stateOf(id))) {
      return;
    }
    const at = Date.now();
    setState(id, { at, by: me, busy: true });
    // Every window looks at the clock at the same moment: the last to sign does it.
    await task.wait(0.3);
    if (stateOf(id)?.by !== me || stateOf(id)?.at !== at || host.disposed()) {
      return;
    }
    let out;
    try {
      out = await execute(card);
      if (out.error === undefined) {
        const refused = host.apply(id, M.signature(card.update), out, at);
        out = refused === null ? {} : { error: refused };
      }
    } catch (error) {
      out = { error: String(error?.message ?? error) };
    }
    if (host.disposed()) {
      return;
    }
    if (out.error !== undefined) {
      host.log("dashboard code of " + id + ": " + out.error);
    }
    setState(id, M.given({ at, by: me, error: out.error, node: out.node }));
  }

  const due = (card, now) => ready(card) && card.update.every !== undefined && !busy(stateOf(card.id))
    && now - Math.max(card.updated, stateOf(card.id)?.at ?? 0) >= card.update.every * 60000;

  let looking = false;
  /** Runs what is due, and looks again in a while for as long as there is something to run. */
  function look() {
    if (looking || host.disposed() || !host.on() || !host.cards().some((card) => ready(card) && card.update.every !== undefined)) {
      return;
    }
    looking = true;
    const running = host.cards().filter((card) => busy(stateOf(card.id))).length;
    host.cards().filter((card) => due(card, Date.now())).slice(0, Math.max(0, AT_ONCE - running)).forEach((card) => task.spawn(() => run(card.id)));
    task.delay(LOOK_S, () => {
      looking = false;
      look();
    });
  }

  return {
    run, look, ready, hostOf,
    running: (id) => busy(stateOf(id)),
    /** Why its last run failed: { text, node }, or null. */
    error(id) {
      const state = stateOf(id);
      return state?.error === undefined || busy(state) ? null : { text: state.error, node: state.node === true };
    },
    forget(id) {
      if (stateOf(id) !== undefined) {
        setState(id, undefined);
      }
    },
    /** What it is doing, for its bot. */
    say(card) {
      const state = stateOf(card.id);
      return card.approved !== true ? "waiting: the user has to press Review on the card and allow it"
        : busy(state) ? "running now" : state?.error !== undefined ? "FAILED: " + (state.node ? "the computer needs Node.js " + String(NODE) + " or newer (" + state.error + ")" : state.error)
          : card.update.every === undefined ? "allowed, runs when the user presses update" : "allowed and running by itself";
    },
    keyring, keyOf,
    setKey: async (name, site, value) => (await keyring()?.SetAsync(keyId(name, site), value)) === true,
  };
};
module.exports.RUNNER = RUNNER;
module.exports.NODE = NODE;
