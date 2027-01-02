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
// How many looks in a row may fail before a sign-in is given up. With a bots server it waits for the user to copy an
// address, over a network that can drop for a moment.
const MISSES = 3;
const REMOTE_MISSES = 20;
const LEAVE_S = 5;
// How often a locked keyring, and a service still loading, are looked at again.
const LOCKED_S = 30;
const LOADING_S = 4;
const LOADING_TRIES = 6;

/**
 * @param {{ deps: any, wait: (seconds: number) => Promise<void>, spawn: (run: () => any) => void, now: () => number, getBots: () => any,
 *   saveBot: Function, getPrefs: () => any, setPref: (key: string, value: any) => void, secrets: () => any, write: Function,
 *   isRemote: () => boolean, remoteSupport: () => Promise<boolean>, openUrl: (url: string) => void, changed: { Fire: () => void }, fail: (text: string) => void, t: Function,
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
  let supported = false;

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

  // A bots server has to know how to hold connections. Whatever it missed while it did not answer is written once it does.
  const usable = () => !host.isRemote() || supported;
  async function check() {
    const before = usable();
    supported = host.isRemote() && (await host.remoteSupport()) === true;
    if (usable() !== before) {
      host.changed.Fire();
    }
    return usable();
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
        if (host.disposed()) {
          return undefined;
        }
        // Asked every time with a bots server: one that is down says so sooner than a write that waits for it.
        if (host.isRemote() && !(await check())) {
          // Nothing changed yet at the start; a change that cannot be written has to be told.
          return initial ? undefined : t("connections.remote");
        }
        const list = enabled();
        for (const id of Object.keys(busy)) {
          if (busy[id].applied && !busy[id].moved && !list.includes(id)) {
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
    if (host.getPrefs().connectionsPending != null && usable() && !host.disposed() && !Object.values(busy).some((job) => job.applied)) {
      host.setPref("connectionsPending", undefined);
    }
  }

  // Brings the server half up to this version, and removes what a sign-in left if the app closed in the middle of it.
  async function start() {
    await check();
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
          const before = usable();
          if (!(await check())) {
            states = {};
            continue;
          }
          if (!before && enabled().length > 0) {
            await sync();
          }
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
    if (service == null || busy[id] != null || leaving[id] || !usable()) {
      return false;
    }
    const other = host.isRemote() ? Object.keys(busy)[0] : undefined;
    if (other != null) {
      // There is one place to paste an address.
      host.fail(t("connections.paste.busy", { name: Connections.byId(other).label }));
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
    if (host.isRemote()) {
      if (attempt.paste !== true) {
        host.fail(t("connections.paste.unsupported", { name: service.label }));
        await request("DELETE", one);
        return false;
      }
      job.paste = one + "/complete";
    }
    job.stage = "browser";
    host.changed.Fire();
    host.openUrl(attempt.url);
    const until = host.now() + SIGNIN_S;
    let misses = 0;
    // Nothing is left signed in by a sign-in that was given up: one that was there before stays.
    const dropNew = async () => {
      const now = await look(service.id);
      let problem = now.unreachable ? (now.error ?? "") : null;
      for (const credential of now.credentials) {
        if (!state.credentials.includes(credential)) {
          const [, kept] = await request("DELETE", "/api/credential/" + encode(credential));
          problem = kept ?? problem;
        }
      }
      if (problem != null) {
        host.fail(t("connections.disconnectFailed", { name: service.label, error: problem }));
      }
    };
    job.end = async () => {
      await request("DELETE", one);
      if (job.sent || job.moved) {
        await dropNew();
      }
    };
    for (;;) {
      await host.wait(POLL_S);
      if (job.moved) {
        // leave() ends it, and needs the server it signs out of until it is done.
        await job.ended;
        return false;
      }
      if (job.sending) {
        // The address is on its way: what it did is not known yet, so nothing can be cancelled or given up.
        continue;
      }
      const [answer, pollErr] = await request("GET", one);
      if (job.moved) {
        await job.ended;
        return false;
      }
      const status = dataOf(answer);
      if (status != null && status.status === "complete") {
        if (!stopped()) {
          return true;
        }
        // Cancelled just as it finished.
        await dropNew();
        return false;
      }
      misses = pollErr != null || status == null ? misses + 1 : 0;
      const over = host.now() >= until;
      const failed = misses >= (host.isRemote() ? REMOTE_MISSES : MISSES) || (status != null && (status.status === "failed" || status.status === "expired"));
      if (!stopped() && !over && !failed) {
        continue;
      }
      if (!stopped()) {
        host.fail(t("connections.signinFailed", { name: service.label, error: failed ? (pollErr ?? status?.message ?? "") : t("connections.signinTimeout") }));
      }
      await job.end();
      return false;
    }
  }

  // On a bots server the browser is on another machine than OpenCode, so the page it lands on never loads here. OpenCode
  // takes that page's address instead, and holds it to the same checks.
  async function finish(id, address) {
    const job = busy[id];
    if (job == null || job.paste == null || job.sending || job.cancelled) {
      return false;
    }
    const text = address.trim();
    if (!/^https?:\/\/\S+[?&]\S+$/i.test(text)) {
      host.fail(t("connections.paste.invalid"));
      return false;
    }
    job.sending = true;
    job.sent = true;
    host.changed.Fire();
    const [, err] = await request("POST", job.paste, { code: text });
    job.sending = false;
    if (job.cancelled) {
      return false;
    }
    if (err != null) {
      host.changed.Fire();
      host.fail(t("connections.signinFailed", { name: Connections.byId(id).label, error: err }));
      return false;
    }
    job.paste = undefined;
    job.stage = "starting";
    host.changed.Fire();
    return true;
  }

  // The bots are about to live somewhere else. A sign-in still open is ended where it was started: in the new place nobody
  // knows it. A server that does not answer is not waited for.
  async function leave() {
    await Promise.all(Object.values(busy).map(async (job) => {
      job.cancelled = true;
      job.moved = true;
      if (job.end != null) {
        job.ended = Promise.race([job.end(), host.wait(LEAVE_S)]);
        await job.ended;
      }
    }));
  }

  async function arrive() {
    await check();
    if (enabled().length > 0) {
      await sync(true);
    }
    await refresh();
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
    if (busy[id] != null || leaving[id] || !usable()) {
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
    available: usable,
    stateOf: (id) => {
      if (busy[id] != null) {
        return { status: busy[id].stage, paste: busy[id].paste != null, sending: busy[id].sending === true };
      }
      return enabled().includes(id) ? (states[id] ?? { status: "loading" }) : { status: "none" };
    },
    hasKeys: (kind) => keys[kind] === true,
    keysInUse: (kind) => usedBy(kind).length > 0,
    keyUsers: (kind) => usedBy(kind),
    connect,
    finish,
    cancel,
    disconnect,
    saveClient,
    clearClient,
    setLevel,
    refresh,
    sync,
    start,
    remote: () => host.isRemote(),
    leave,
    arrive,
    enabled,
    setup: (kind) => host.openUrl(Connections.CLIENTS[kind].setup),
  };
};
