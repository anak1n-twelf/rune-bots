// A host for tests: signals, stores, images that decode off to the side, a server that answers from records, view.Memo
// with Rune's rules (a hit reuses the nodes of the last build, a memo nobody asks for is dropped) and a clock that only
// moves when told to. `openWindow()` runs the real init.js against it; the files a bot writes and the call feature are
// stubs.
const path = require("node:path");
const Module = require("node:module");

const ROOT = path.resolve(__dirname, "../..");
const realLoad = Module._load;
let host;

// Each host installs its own Date.now. Disposing one restores the clock it replaced, skipping any replaced
// clock that has itself been disposed already, so two live hosts never leave the patched clock behind.
const clockPrevious = new WeakMap();
const clockDisposed = new WeakSet();
function installClock(clock) {
  clockPrevious.set(clock, Date.now);
  Date.now = clock;
}
function restoreClock(clock) {
  clockDisposed.add(clock);
  if (Date.now !== clock) {
    return;
  }
  let previous = clockPrevious.get(clock);
  while (typeof previous === "function" && clockPrevious.has(previous) && clockDisposed.has(previous)) {
    previous = clockPrevious.get(previous);
  }
  Date.now = previous;
}

const isNode = (value) => value != null && typeof value === "object" && typeof value.type === "string" && Array.isArray(value.children);
const ui = new Proxy({}, {
  get: (_, type) => (...args) => {
    host.nodes += 1;
    const lists = args.filter((arg) => Array.isArray(arg)).flat(2);
    return {
      type,
      text: typeof args[0] === "string" ? args[0] : undefined,
      props: Object.assign({}, ...args.filter((arg) => arg != null && typeof arg === "object" && !Array.isArray(arg) && !isNode(arg))),
      children: [...args.filter(isNode), ...lists.filter(isNode)],
    };
  },
});

Module._load = function (request, ...rest) {
  if (request === "@opencode/ui") {
    return ui;
  }
  if (request === "@opencode/plugin") {
    return { defineWindow: (setup) => setup };
  }
  if (request === "./call/plugin") {
    return host?.callModule ?? null;
  }
  return realLoad.call(this, request, ...rest);
};

const settle = () => new Promise((done) => setImmediate(done));

function signal() {
  let version = 0;
  const all = new Set();
  return {
    all,
    Connect: (fn) => (all.add(fn), { Disconnect: () => all.delete(fn) }),
    Fire: (...args) => {
      version += 1;
      [...all].forEach((fn) => fn(...args));
    },
    Version: () => version,
  };
}

/** Every node under `node` (itself too) that passes `test`. */
function find(node, test) {
  if (!isNode(node)) {
    return [];
  }
  return [...(test(node) ? [node] : []), ...node.children.flatMap((child) => find(child, test))];
}

/** options: { bots?, prefs?, sessions?: { [id]: session }, secrets?: object | null, automations?, storeLists? } */
function createHost(options = {}) {
  let now = 1.8e12;
  const clockNow = () => now;
  installClock(clockNow);
  let queue = [];
  const events = [];
  const contributions = {};
  const stores = {};
  const services = {};
  const copy = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
  const memos = new Map();

  const h = {
    nodes: 0,
    svgs: 0,
    wakes: 0,
    builds: {},
    callModule: options.callModule ?? null,
    route: options.route ?? null,
    requests: [],
    resources: [],
    resourceVersions: {},
    keptTexts: options.keptTexts,
    toasts: [],
    opened: [],
    written: [],
    sessions: options.sessions ?? {},
    automations: options.automations ?? [],
    messages: options.messages ?? {},
    writtenBots: [],
    secrets: options.secrets === undefined ? {} : options.secrets,
    secretsRefuse: options.secretsRefuse === true,
    secretRefused: 0,
    images: new Map(),
    /** Called before a request answers: `(method, path) => answer | undefined`. */
    onRequest: undefined,
    store: (name) => stores[name].Get(),
    setStore: (name, value) => stores[name].Set(value),
    signalOf: (service) => services[service].Changed,
    listeners: () => events.reduce((n, event) => n + event.signal.all.size, 0),
    emit: (type, data) => events.filter((event) => type.startsWith(event.prefix)).forEach((event) => event.signal.Fire({ type, data })),
    spec: (kind, id) => contributions[kind + ":" + id],
    /** Draws a contribution as the host does after any code of the plugin ran. */
    render(kind, id, props) {
      const surface = kind + ":" + id;
      const cache = memos.get(surface) ?? new Map();
      memos.set(surface, cache);
      const used = new Set();
      const keep = (name) => {
        used.add(name);
        cache.get(name)?.nested.forEach(keep);
      };
      const running = [];
      const view = {
        dark: true,
        reducedMotion: false,
        Handler: (fn) => fn,
        Memo(key, version, build) {
          const outer = running[running.length - 1];
          const name = (outer ? outer.name + "/" : "") + key;
          if (used.has(name)) {
            throw new Error("Memo key used twice in one render: " + name);
          }
          outer?.nested.push(name);
          const last = cache.get(name);
          if (last !== undefined && last.version === version) {
            keep(name);
            return last.node;
          }
          h.builds[key] = (h.builds[key] ?? 0) + 1;
          const mine = { name, version, nested: [], node: undefined };
          used.add(name);
          running.push(mine);
          mine.node = build();
          running.pop();
          cache.set(name, mine);
          return mine.node;
        },
      };
      const out = contributions[surface].render(view, props ?? {});
      for (const name of [...cache.keys()]) {
        if (!used.has(name)) {
          cache.delete(name);
        }
      }
      return out;
    },
    /** Moves the clock, running what is due in order. `each` runs after every task, as a redraw would. */
    async run(seconds, each) {
      const until = now + seconds * 1000;
      await settle();
      for (;;) {
        queue = queue.filter((item) => !item.cancelled);
        queue.sort((a, b) => a.at - b.at);
        if (queue.length === 0 || queue[0].at > until) {
          break;
        }
        const next = queue.shift();
        now = Math.max(now, next.at);
        next.done();
        await settle();
        each?.(now);
      }
      now = until;
      await settle();
    },
    waiting: () => queue.filter((item) => !item.cancelled).length,
    count: (part) => h.requests.filter((request) => request.includes(part)).length,
    dispose() {
      services.disposing.Fire();
      restoreClock(clockNow);
    },
  };
  host = h;

  globalThis.task = {
    spawn: (fn) => {
      fn();
    },
    wait: (seconds) => new Promise((done) => queue.push({
      at: now + seconds * 1000,
      done: () => {
        h.wakes += 1;
        done();
      },
    })),
    delay: (seconds, fn, ...args) => {
      const item = { at: now + seconds * 1000, cancelled: false, done: () => fn(...args) };
      queue.push(item);
      return { cancel: () => { item.cancelled = true; } };
    },
    cancel: (handle) => {
      if (handle && typeof handle.cancel === "function") {
        handle.cancel();
      }
    },
  };

  // The store answers lists as index-keyed objects, not arrays (init.js getBots).
  const loose = (value) => {
    if (Array.isArray(value)) {
      return Object.fromEntries(value.map((entry, i) => [String(i), loose(entry)]));
    }
    return value !== null && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, loose(entry)])) : value;
  };
  const storeValue = (name, fallback) => {
    let value = copy(options[name] ?? fallback);
    let seen = options.looseLists ? loose(value) : value;
    let version = 0;
    const changed = signal();
    stores[name] = {
      Get: () => seen,
      Set: (next) => {
        value = copy(next);
        seen = options.looseLists ? loose(value) : value;
        version += 1;
        changed.Fire(seen);
      },
      Version: () => version,
      Changed: changed,
    };
    return stores[name];
  };

  const image = (src) => {
    const id = "img" + String(h.images.size + 1);
    h.images.set(id, { src, ready: now + 30 });
    return id;
  };
  const sources = new Map();
  let made = 0;
  function answer(method, route) {
    if (route === "/api/agent") {
      return { data: [...h.written.map((id) => ({ id })), ...(h.agents ?? [])] };
    }
    if (route.startsWith("/api/experimental/automation")) {
      return { data: h.automations };
    }
    if (route === "/api/skill") {
      return { data: h.skills ?? [] };
    }
    if (method === "POST" && route === "/api/session") {
      made += 1;
      const id = "ses_made" + String(made);
      h.sessions[id] = { id, directory: "D:/bots" };
      return { data: { id } };
    }
    const messages = /^\/api\/session\/([^/]+)\/message\?limit=(\d+)/.exec(route);
    if (messages !== null) {
      return { data: [...(h.messages[messages[1]] ?? [])].reverse().slice(0, Number(messages[2])) };
    }
    return { data: {} };
  }

  const disposing = signal();
  Object.assign(services, {
    disposing,
    I18n: { T: (key, args) => key + (args ? JSON.stringify(args) : ""), Date: (at) => String(at), Number: (value) => String(value), Locale: () => ({ id: "en" }), Changed: signal() },
    Theme: { Changed: signal(), IsDark: () => true, Resolve: () => "#000000ff" },
    Models: { Changed: signal(), List: () => [], Get: () => ({ contextLimit: 200000 }) },
    Server: {
      EncodeUri: encodeURIComponent,
      Invalidate() {},
      OnEvent: (prefix) => {
        const event = { prefix, signal: signal() };
        events.push(event);
        return event.signal;
      },
      Resource: (route, version) => {
        if (h.resourceVersions[route] !== version) {
          h.resourceVersions[route] = version;
          h.resources.push(route);
        }
        return { status: "ready", json: answer("GET", route), generation: h.resources.length };
      },
      RequestAsync: async (method, route, body) => {
        h.requests.push(method + " " + route);
        await settle();
        const given = await h.onRequest?.(method, route, body);
        return given ?? { ok: true, status: 200, json: answer(method, route) };
      },
    },
    Layout: { OpenPanel: (...args) => h.opened.push(["panel", ...args]), PanelState: () => "closed", OpenSession: (id) => h.opened.push(["session", id]) },
    Store: { Value: storeValue, Memory: storeValue },
    Toast: { Show: (toast) => h.toasts.push(toast) },
    Sessions: { Get: (id) => h.sessions[id] ?? null, Routed: () => null, Open: () => Object.values(h.sessions), SetOwner() {}, Changed: signal() },
    Process: options.process ?? {},
    System: { RandomId: () => "id", Reveal() {} },
    App: {
      Platform: "linux",
      RouteChanged: signal(),
      VisibilityChanged: signal(),
      Route: () => h.route,
      ...options.app,
    },
    Http: {},
    Dialog: { Open() {}, Close() {}, ConfirmAsync: async () => true },
    Images: {
      FromSvg: (svg) => {
        h.svgs += 1;
        return image(svg);
      },
      Load: (src) => {
        if (!sources.has(src)) {
          sources.set(src, image(src));
        }
        return sources.get(src);
      },
      State: (id) => {
        const found = h.images.get(id);
        return { status: found === undefined || found.gone ? "failed" : now >= found.ready ? "loaded" : "loading" };
      },
      Release: (id) => {
        const found = h.images.get(id);
        if (found !== undefined) {
          found.gone = true;
        }
      },
    },
  });
  Object.assign(services, options.services); // what only one test has, such as Embeds
  h.routeChanged = services.App.RouteChanged;
  if (h.secrets !== null) {
    services.Secrets = {
      Available: () => true,
      GetAsync: async (key) => h.secrets[key] ?? null,
      SetAsync: async (key, value) => {
        if (h.secretsRefuse) {
          h.secretRefused += 1;
          return false;
        }
        h.secrets[key] = value;
        return true;
      },
      DeleteAsync: async (key) => delete h.secrets[key],
    };
  }

  const editor = (initial) => {
    let text = h.keptTexts?.shift() ?? initial ?? ""; // after a reload Rune gives back the old texts, in order
    let version = 0;
    const changed = signal();
    const set = (next) => {
      text = next;
      version += 1;
      changed.Fire();
    };
    return { Text: () => text, SetText: set, Version: () => version, Changed: changed, Focus() {} };
  };
  const add = (kind) => (spec) => {
    contributions[kind + ":" + spec.id] = spec;
    return { Withdraw() {}, Refresh() {} };
  };
  const focus = signal();
  h.focus = (on) => focus.Fire(on);
  h.ctx = {
    id: "bots",
    contract: "1.22",
    GetService: (name) => {
      if (services[name] === undefined) {
        throw new Error("no service " + name);
      }
      return services[name];
    },
    CreateSignal: signal,
    CreateEditor: editor,
    Disposing: disposing,
    FocusChanged: focus,
    AddSlot: add("slot"),
    AddPanel: add("panel"),
    AddDialog: add("dialog"),
    AddSettingsPage: add("settings"),
    AddCommand: add("command"),
    AddMenuItem: add("menu"),
    AddMcpTool: (spec) => {
      contributions["tool:" + spec.name] = spec;
    },
  };
  return h;
}

function freshModule(name) {
  for (const file of Object.keys(require.cache)) {
    if (file.startsWith(ROOT + path.sep) && !file.includes(path.sep + "test" + path.sep) && !/base_prompts|_assets|oba_rig_|bloub_core/.test(file)) {
      delete require.cache[file];
    }
  }
  return require(path.join(ROOT, name));
}

/** Runs init.js in a new window. The bots' files and folders are stubs that record the agent ids written. */
async function openWindow(options) {
  const h = createHost(options);
  const setup = freshModule("init.js");
  const AgentFile = require(path.join(ROOT, "agentfile.js"));
  const Workspace = require(path.join(ROOT, "workspace.js"));
  h.AgentFile = AgentFile;
  Object.assign(AgentFile, {
    platform: async () => "linux",
    home: async () => "/home/u",
    memoryDir: () => "/home/u/bots",
    write: async (_process, bot) => {
      h.written.push(bot.agentId);
      h.writtenBots.push(JSON.parse(JSON.stringify(bot)));
      return null;
    },
    remove: async () => null,
    writeBotSkill: async () => null,
    ...options?.files,
  });
  Workspace.ensure = async () => null;
  setup(h.ctx);
  await settle();
  return h;
}

/** A bot record as the store holds it. */
const bot = (id, more) => ({
  id, agentId: id, name: id.toUpperCase(), owned: true, base: "build", avatarId: "cat", color: "#f8a01c", material: "solid", createdAt: 1,
  sessionId: "ses_" + id, directory: "/home/u/OpenCode Bots/" + id, memories: [], archive: [], history: [], skills: [], openWork: [], routineMeta: {}, ...more,
});

/** Presses the node with this text or label. */
const press = (tree, name) => {
  const hit = find(tree, (node) => typeof node.props.onPress === "function" && (node.props.text === name || node.props.label === name))[0];
  if (hit === undefined) {
    throw new Error("nothing to press named " + name);
  }
  return hit.props.onPress({ kind: "press" });
};

module.exports = { ROOT, bot, createHost, find, freshModule, openWindow, press, settle };
