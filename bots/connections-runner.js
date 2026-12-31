// Runs the connections: writes the server half's document, starts OpenCode's own sign-in and follows it, and tells the
// panel where each service stands. OpenCode keeps the tokens; the only secrets here are the app keys Google, Slack and
// GitHub ask for, which live in the system keyring.

const Connections = require("./connections");
const serverPlugin = require("./connections-server");
const Chat = require("./chat");

const KEYRING = "bots-connection-";
const POLL_S = 1.5;
// How long OpenCode may take to load the server half and list a new server.
const APPEAR_S = 20;
// How long a sign-in may stay open in the browser.
const SIGNIN_S = 600;
// A sign-in noted longer ago than this belongs to an app that closed in the middle.
const STALE_S = SIGNIN_S + 60;
// How often a locked keyring, and a service still loading, are looked at again.
const LOCKED_S = 30;
const LOADING_S = 4;
const LOADING_TRIES = 6;

/**
 * @param {{ deps: any, wait: (seconds: number) => Promise<void>, spawn: (run: () => any) => void, now: () => number, getBots: () => any,
 *   saveBot: Function, getPrefs: () => any, setPref: (key: string, value: any) => void, secrets: () => any, write: Function,
 *   isRemote: () => boolean, openUrl: (url: string) => void, changed: { Fire: () => void }, fail: (text: string) => void, t: Function,
 *   disposed: () => boolean }} host
 */
module.exports = function create(host) {
  const { deps, t } = host;
  // id -> { status: "loading" | "ready" | "signin" | "failed", error?, credentials, known }
  let states = {};
  // id -> { stage: "starting" | "browser", integration?, attempt?, cancelled }
  const busy = {};
  // id -> true while it is being signed out
  const leaving = {};
  // google | slack | github -> whether their app keys are saved
  const keys = {};
  let queue = Promise.resolve();
  let refreshing = null;
  let again = false;
  let tries = 0;
  let following = false;
  let watching = false;

  const enabled = () => {
    const list = host.getPrefs().connections;
    return Array.isArray(list) ? list.filter((id) => Connections.byId(id) != null) : [];
  };
  const request = (method, path, body) => Chat.request(deps, method, path, body);
  const encode = (text) => deps.server.EncodeUri(text);
  const dataOf = (json) => (json != null && typeof json === "object" && json.data !== undefined ? json.data : json);

  // `locked` is a keyring that cannot be read right now, which is not the same as having no keys in it.
  async function client(kind) {
    const secrets = host.secrets();
    if (secrets == null) {
      return { value: null, locked: true };
    }
    let text;
    try {
      text = await secrets.GetAsync(KEYRING + kind);
    } catch (e) {
      return { value: null, locked: true };
    }
    try {
      const value = JSON.parse(text ?? "null");
      return { value: value != null && typeof value.id === "string" && typeof value.secret === "string" ? value : null, locked: false };
    } catch (e) {
      return { value: null, locked: false };
    }
  }

  // Once the keyring opens, the services left out for want of their keys come back.
  function watchKeyring() {
    if (watching) {
      return;
    }
    watching = true;
    host.spawn(async () => {
      do {
        await host.wait(LOCKED_S);
      } while (!host.disposed() && host.secrets() == null);
      watching = false;
      if (!host.disposed()) {
        await sync();
        await refresh();
      }
    });
  }

  // One write at a time, always with the latest records, plus the services whose sign-in is still running. Every change
  // is written, without remembering the last one: another window may have written since, and an unchanged file is left
  // alone by the writer anyway. The records are read again after each write, so a change made meanwhile, here or in
  // another window, is never left under an older document.
  function apply(initial) {
    const next = queue.then(async () => {
      let last;
      for (let round = 0; round < 3; round += 1) {
        if (host.isRemote() || host.disposed()) {
          return undefined;
        }
        const list = enabled();
        for (const id of Object.keys(busy)) {
          if (busy[id].applied && !list.includes(id)) {
            list.push(id);
          }
        }
        const clients = {};
        let locked = false;
        for (const id of list) {
          const kind = Connections.byId(id).client;
          if (kind != null && clients[kind] === undefined) {
            const key = await client(kind);
            clients[kind] = key.value;
            locked = locked || key.locked;
          }
        }
        if (locked) {
          watchKeyring();
          if (initial) {
            // Nothing changed yet: what the last run wrote is still right, and it has the keys.
            return undefined;
          }
        }
        const text = list.length === 0 ? "" : JSON.stringify(Connections.document(list, host.getBots(), clients), null, 2) + "\n";
        if (text === last) {
          return undefined;
        }
        const err = await host.write(text, text === "" ? "" : serverPlugin);
        if (err != null) {
          return err;
        }
        last = text;
      }
      return undefined;
    });
    queue = next.catch(() => undefined);
    return next.catch((e) => String(e));
  }

  // The policy follows the records: a level lowered here must hold on the bot's next tool call, so a write that fails is
  // tried again before giving up.
  async function sync(initial) {
    let err;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      err = await apply(initial === true);
      if (err == null || host.disposed()) {
        break;
      }
      if (attempt < 2) {
        await host.wait(attempt + 1);
      }
    }
    if (err != null) {
      host.fail(t("connections.writeFailed", { error: err }));
      return;
    }
    if (host.getPrefs().connectionsPending != null && !host.isRemote() && !host.disposed() && !Object.values(busy).some((job) => job.applied)) {
      host.setPref("connectionsPending", undefined);
    }
  }

  // Brings the server half up to this version, and removes what a sign-in left if the app closed in the middle of it.
  async function start() {
    if (enabled().length > 0) {
      await sync(true);
      return;
    }
    const since = host.getPrefs().connectionsPending;
    if (typeof since !== "number") {
      return;
    }
    const left = Math.min(STALE_S, since + STALE_S - host.now());
    if (left > 0) {
      // It may still be running in another window.
      await host.wait(left);
    }
    if (!host.disposed() && host.getPrefs().connectionsPending === since) {
      await sync();
    }
  }

  async function serverOf(id) {
    const [json, err] = await request("GET", "/api/mcp");
    if (err != null) {
      return [undefined, err];
    }
    const list = dataOf(json);
    return [Array.isArray(list) ? list.find((item) => item != null && item.name === Connections.serverName(id)) : undefined, undefined];
  }

  // Signed in means OpenCode holds a credential. The server's own status cannot say it: Google's answers "connected"
  // to anyone and only refuses the tool calls. `known` says that the list of credentials is the real one.
  async function look(id) {
    const [server, err] = await serverOf(id);
    if (err != null) {
      return { status: "failed", error: err, credentials: [], known: false, unreachable: true };
    }
    if (server == null || typeof server.integrationID !== "string") {
      const kind = Connections.byId(id).client;
      const key = kind != null ? await client(kind) : null;
      if (key != null && key.locked) {
        return { status: "failed", error: t("connections.keyringLocked"), credentials: [], known: false };
      }
      return { status: key != null && key.value == null ? "signin" : "loading", credentials: [], known: false };
    }
    const [json, infoErr] = await request("GET", "/api/integration/" + encode(server.integrationID));
    if (infoErr != null) {
      return { status: "failed", error: infoErr, credentials: [], known: false, unreachable: true };
    }
    const info = dataOf(json) ?? {};
    const credentials = (Array.isArray(info.connections) ? info.connections : []).filter((c) => c != null && typeof c.id === "string").map((c) => c.id);
    const method = (Array.isArray(info.methods) ? info.methods : []).find((m) => m != null && m.type === "oauth");
    const base = { credentials, known: true, integration: server.integrationID, method: method != null ? method.id : undefined };
    const status = server.status ?? {};
    if (credentials.length === 0 || status.status === "needs_auth") {
      return { ...base, status: "signin" };
    }
    if (status.status === "failed") {
      return { ...base, status: "failed", error: typeof status.error === "string" ? status.error : undefined };
    }
    return { ...base, status: status.status === "connected" ? "ready" : "loading" };
  }

  // A call that arrives while another runs makes it look once more: what it wants to see may be newer.
  function refresh(quiet) {
    if (quiet !== true) {
      tries = 0;
    }
    again = true;
    if (refreshing == null) {
      refreshing = (async () => {
        while (again && !host.disposed()) {
          again = false;
          const next = {};
          for (const id of enabled()) {
            next[id] = await look(id);
          }
          for (const kind of Object.keys(Connections.CLIENTS)) {
            keys[kind] = (await client(kind)).value != null;
          }
          states = next;
          host.changed.Fire();
        }
      })().catch(() => undefined).then(() => {
        refreshing = null;
        follow();
      });
    }
    return refreshing;
  }

  // "Connecting…" is looked at again on its own, and ends by saying that it did not work.
  function follow() {
    const loading = Object.keys(states).filter((id) => states[id].status === "loading");
    if (loading.length === 0 || following || host.disposed()) {
      return;
    }
    if (tries >= LOADING_TRIES) {
      for (const id of loading) {
        states[id] = { ...states[id], status: "failed", error: t("connections.notListed", { name: Connections.byId(id).label }) };
      }
      host.changed.Fire();
      return;
    }
    tries += 1;
    following = true;
    host.spawn(async () => {
      await host.wait(LOADING_S);
      following = false;
      if (!host.disposed()) {
        await refresh(true);
      }
    });
  }

  async function saveClient(kind, id, secret) {
    const key = { id: id.trim(), secret: secret.trim() };
    if (!Connections.validClient(kind, key.id, key.secret)) {
      host.fail(t("connections.client.invalid." + kind));
      return false;
    }
    const secrets = host.secrets();
    let stored = false;
    try {
      stored = secrets != null && (await secrets.SetAsync(KEYRING + kind, JSON.stringify(key))) === true;
    } catch (e) {
      stored = false;
    }
    if (!stored) {
      host.fail(t("connections.noKeyring"));
    } else {
      keys[kind] = true;
    }
    return stored;
  }

  const usedBy = (kind) => Connections.CATALOG.filter((service) => service.client === kind && (enabled().includes(service.id) || busy[service.id] != null));

  // Only once nothing uses them: a connected service cannot renew its access without them.
  async function clearClient(kind) {
    const used = usedBy(kind);
    if (used.length > 0) {
      host.fail(t("connections.client.inUse", { names: used.map((service) => service.label).join(", ") }));
      return false;
    }
    const secrets = host.secrets();
    let gone = false;
    try {
      gone = secrets != null && ((await secrets.DeleteAsync(KEYRING + kind)) === true || (await secrets.GetAsync(KEYRING + kind)) == null);
    } catch (e) {
      gone = false;
    }
    if (!gone) {
      host.fail(t("connections.keyringLocked"));
      return false;
    }
    keys[kind] = false;
    host.changed.Fire();
    return true;
  }

  // Returns "client" when the vendor's app keys are missing, true once signed in, false otherwise. `fresh` signs in even
  // if there is a session: it was made with the app keys that have just been replaced.
  async function connect(id, botId, fresh) {
    const service = Connections.byId(id);
    if (service == null || busy[id] != null || leaving[id] || host.isRemote()) {
      return false;
    }
    const job = { stage: "starting", cancelled: false, applied: false };
    busy[id] = job;
    host.changed.Fire();
    let done = false;
    try {
      if (service.client != null) {
        const key = await client(service.client);
        if (key.locked) {
          host.fail(t("connections.keyringLocked"));
          return false;
        }
        if (key.value == null) {
          return "client";
        }
      }
      if (!enabled().includes(id)) {
        // Written down first: if the app closes before the end, the next start removes what this leaves on disk.
        host.setPref("connectionsPending", Math.floor(host.now()));
      }
      job.applied = true;
      const err = await apply();
      if (err != null) {
        host.fail(t("connections.writeFailed", { error: err }));
        return false;
      }
      if (fresh === true) {
        // OpenCode has to load the new app keys first, or the page would open with the old ones.
        await host.wait(2);
      }
      let state = await look(id);
      const until = host.now() + APPEAR_S;
      while (state.integration == null && !job.cancelled && !host.disposed() && host.now() < until) {
        await host.wait(0.5);
        state = await look(id);
      }
      if (job.cancelled || host.disposed()) {
        return false;
      }
      if (state.integration == null || state.method == null) {
        host.fail(state.error ?? t("connections.notListed", { name: service.label }));
        return false;
      }
      if (fresh === true || state.status === "signin" || state.status === "failed") {
        done = await signIn(service, state, job);
      } else {
        done = true;
      }
      if (done) {
        const list = enabled();
        if (!list.includes(id)) {
          host.setPref("connections", [...list, id]);
        }
        const bot = host.getBots()[botId];
        if (bot != null && Connections.level(bot, id) === "off") {
          setLevel(bot, id, "ask");
        }
      }
      return done;
    } catch (e) {
      host.fail(String(e));
      return false;
    } finally {
      delete busy[id];
      if (job.applied) {
        // A sign-in that did not finish leaves nothing behind.
        await sync();
        await refresh();
      }
      host.changed.Fire();
    }
  }

  async function signIn(service, state, job) {
    const path = "/api/integration/" + encode(state.integration) + "/connect/oauth";
    const [json, err] = await request("POST", path, { methodID: state.method });
    const attempt = dataOf(json);
    if (err != null || attempt == null || typeof attempt.url !== "string" || !attempt.url.startsWith("https://")) {
      host.fail(t("connections.signinFailed", { name: service.label, error: err ?? "" }));
      return false;
    }
    const one = path + "/" + encode(attempt.attemptID);
    const stopped = () => job.cancelled || host.disposed();
    if (stopped()) {
      await request("DELETE", one);
      return false;
    }
    job.stage = "browser";
    host.changed.Fire();
    host.openUrl(attempt.url);
    const until = host.now() + SIGNIN_S;
    let misses = 0;
    for (;;) {
      await host.wait(POLL_S);
      const [answer, pollErr] = await request("GET", one);
      const status = dataOf(answer);
      if (status != null && status.status === "complete") {
        if (!stopped()) {
          return true;
        }
        // Cancelled just as it finished: the new session goes, one that was there before stays.
        for (const credential of (await look(service.id)).credentials) {
          if (!state.credentials.includes(credential)) {
            await request("DELETE", "/api/credential/" + encode(credential));
          }
        }
        return false;
      }
      misses = pollErr != null || status == null ? misses + 1 : 0;
      const over = host.now() >= until;
      const failed = misses >= 3 || (status != null && (status.status === "failed" || status.status === "expired"));
      if (!stopped() && !over && !failed) {
        continue;
      }
      if (!stopped()) {
        host.fail(t("connections.signinFailed", { name: service.label, error: failed ? (pollErr ?? status?.message ?? "") : t("connections.signinTimeout") }));
      }
      await request("DELETE", one);
      return false;
    }
  }

  function cancel(id) {
    if (busy[id] != null) {
      busy[id].cancelled = true;
    }
  }

  function setLevel(bot, id, level) {
    const now = host.getBots()[bot.id];
    const next = { ...(now?.connections ?? {}) };
    if (level === "off") {
      delete next[id];
    } else {
      next[id] = now?.permission === "readonly" ? "read" : level;
    }
    host.saveBot(bot.id, { connections: next }, true, "connections");
  }

  // Signs out for every bot. The grants go too: another account connected later starts from nothing. Nothing is removed
  // here until OpenCode has really forgotten the session; when it does not even list the service, the answer is
  // "unlisted" and the user decides (`force`).
  async function disconnect(id, force) {
    if (busy[id] != null || leaving[id] || host.isRemote()) {
      return false;
    }
    leaving[id] = true;
    const name = Connections.byId(id).label;
    try {
      const state = await look(id);
      if (state.unreachable) {
        host.fail(t("connections.disconnectFailed", { name, error: state.error ?? "" }));
        return false;
      }
      if (!state.known && force !== true) {
        return "unlisted";
      }
      for (const credential of state.credentials) {
        const [, err] = await request("DELETE", "/api/credential/" + encode(credential));
        if (err != null) {
          host.fail(t("connections.disconnectFailed", { name, error: err }));
          return false;
        }
      }
      host.setPref("connections", enabled().filter((other) => other !== id));
      for (const bot of Object.values(host.getBots())) {
        if (bot.connections != null && bot.connections[id] != null) {
          setLevel(bot, id, "off");
        }
      }
      await sync();
      return true;
    } finally {
      delete leaving[id];
      await refresh();
    }
  }

  return {
    available: () => !host.isRemote(),
    stateOf: (id) => {
      if (busy[id] != null) {
        return { status: busy[id].stage };
      }
      return enabled().includes(id) ? (states[id] ?? { status: "loading" }) : { status: "none" };
    },
    hasKeys: (kind) => keys[kind] === true,
    keysInUse: (kind) => usedBy(kind).length > 0,
    keyUsers: (kind) => usedBy(kind),
    connect,
    cancel,
    disconnect,
    saveClient,
    clearClient,
    setLevel,
    refresh,
    sync,
    start,
    enabled,
    setup: (kind) => host.openUrl(Connections.CLIENTS[kind].setup),
  };
};
