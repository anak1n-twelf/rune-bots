// The user's own boards, shown beside the bots'. The Fridge plugin keeps them: it lends them here while both plugins are on,
// so there is one Fridge and neither loses anything when the other goes. This file makes its contract look like the store
// and the code runner that dashboard.js expects. Fridge goes on running and allowing its own cards: their keys never come here.
const createDashboard = require("./dashboard");
const M = require("./dashboard-model");

const NAMES = ["dashboard", "dashboardPast", "dashboardHistory", "dashboardLost"];
const GRACE_S = 1; // giving a contract again takes it away for a moment

/** @param {any} host what dashboard.js takes, without bots; and `live`, the contract Fridge provides */
module.exports = function createLent(host) {
  const { ctx, live } = host;
  let last = null;
  let lostAt = null;
  const texts = {};
  const versions = {};
  const changed = Object.fromEntries(NAMES.map((name) => [name, ctx.CreateSignal()]));
  let states = {};

  /** What Fridge gives, or null when it is off. */
  function fridge() {
    try {
      const value = live.State() === "active" ? live.Get() : null;
      if (value?.version === 2) {
        last = value;
        lostAt = null;
      }
    } catch {
      // As if it were not there.
    }
    return lostAt !== null && Date.now() - lostAt >= GRACE_S * 1000 ? null : last;
  }
  const call = (name, otherwise, ...args) => {
    try {
      const value = fridge();
      return value === null ? otherwise : value[name](...args) ?? otherwise;
    } catch (error) {
      host.deps.log("fridge: " + String(error));
      return otherwise;
    }
  };

  const get = (name) => {
    texts[name] ??= call("read", "", name);
    return texts[name];
  };
  const put = (name, text) => {
    texts[name] = text;
    versions[name] = (versions[name] ?? 0) + 1;
  };
  const value = (name) => ({
    Get: () => get(name),
    Version: () => versions[name] ?? 0,
    Changed: changed[name],
    Set(text) {
      put(name, text);
      call("write", undefined, name, text);
      changed[name].Fire();
    },
  });

  const code = {
    ready: (card) => card?.update !== undefined && card.approved === true,
    running: (id) => states[id]?.busy === true,
    error: (id) => (states[id]?.error === undefined ? null : { text: states[id].error, node: states[id].node === true }),
    run: (id) => call("run", undefined, id),
    say: () => "", look() {}, forget() {},
  };

  const board = createDashboard({
    ...host, getBots: () => ({}), isMain: () => false, anyone: true, icon: "fridge",
    t: (key, args) => call("t", key, key, args),
    lent: { value, code, review: (id) => call("review", undefined, id), picture: (name) => call("picture", "", name), addPicture: (how, tab) => call("addPicture", undefined, how, tab) },
  });

  /** Brings what Fridge changed: a chat's new card, a run that ended. */
  function look() {
    if (host.disposed()) {
      return;
    }
    if (live.State() !== "active" && lostAt === null && last !== null) {
      lostAt = Date.now();
      task.delay(GRACE_S + 0.1, look);
      return;
    }
    if (fridge() === null) {
      last = null;
      NAMES.forEach((name) => put(name, undefined));
      board.changed.Fire();
      return;
    }
    states = M.plain(call("states", {}));
    for (const name of NAMES) {
      const text = call("read", "", name);
      if (text !== texts[name]) {
        put(name, text);
        changed[name].Fire();
      }
    }
    board.changed.Fire();
  }
  live.Changed.Connect(look);
  look();

  return { board, on: () => fridge() !== null };
};
