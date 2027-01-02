// The dashboard: one page of cards the bots fill and the user arranges. The `dashboard*.js` files know nothing of the rest
// of Bots: what they need comes in `host`, because the Fridge plugin is these same files without bots (its tools/sync.mjs
// copies them). This half keeps it in the store, says who is
// calling a tool, asks a bot to bring a card up to date, and replays the cards the BetterUI plugin draws.
const ui = require("@opencode/ui");
const M = require("./dashboard-model");
const createView = require("./dashboard-view");
const Skill = require("./dashboard-skill");
const createApps = require("./dashboard-apps");
const createCode = require("./dashboard-code");
const createDialogs = require("./dashboard-dialogs");
const Pictures = require("./dashboard-pictures");
const Note = require("./dashboard-note");

/** A programmed page that seems to be drawing paper notes. */
const NOTES = /fridge|nevera|refrigerador|frigor|sticky|post-?it|magnet|im[aá]n(es)?\b|notas\b/i;

const PANEL = "dashboard";
const CARDS = "betterui.cards"; // the contract BetterUI provides (gptui/cards.js)
const ASK_S = 600; // after this an update that never came stops spinning
const REST_S = 4; // a chat this long at rest is over: between two turns it rests a moment
const PRESS_S = 3; // one press on a button of a card, one message
/** What the bots' tools are called and say. Fridge has its own. */
const WORDS = {
  ...Skill.WORDS,
  off: "The user has turned Fridge, the dashboard, off, so its cards cannot be read or changed. Answer in the chat. Only the user can turn it on: Settings > Bots > Sidebar > Fridge.",
  nobody: "The dashboard belongs to the user's bots and there are none yet. The user can create one in Bots.",
  another: "another bot",
};
const NEEDS = ["links", "buttons", "countdown"]; // cards with nothing to bring up to date

/** What a model sent as JSON text, or as it is. */
function sentJson(value) {
  if (typeof value !== "string" || !/^\s*[[{]/.test(value)) {
    return value;
  }
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

/** A tree BetterUI recorded, built with this plugin's own `ui`: nodes do not cross between plugins, plain data does. */
function replay(value, press) {
  if (Array.isArray(value)) {
    return value.map((item) => replay(item, press));
  }
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (typeof value.$ui === "string") {
    if (typeof ui[value.$ui] !== "function") {
      throw new Error("ui." + value.$ui + " is not in this version of OpenCode");
    }
    return ui[value.$ui](...(value.a ?? []).map((item) => replay(item, press)));
  }
  if (value.$on !== undefined) {
    return (event) => press(value.$on, event);
  }
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, replay(item, press)]));
}

/**
 * @param {any} host { ctx, deps, t, i18n, toast, sessions, layout, getBots, isMain, openChat, send, face, memo, fail, disposed }.
 *   Without bots: `anyone` lets every chat fill it, `here()` is the chat on screen as { session, name }, `anyChat()` opens
 *   one when none is, `words` and `icon` replace the bots' own, `sidebar` offers to keep a tab out of it, and `guest`
 *   says that another plugin shows these pages now, so this one keeps its own put away.
 *   With `lent` ({ value(name), code, review }) the cards are another plugin's: it keeps, runs and allows them (lent.js).
 *   `mine()` is such a dashboard to show beside the bots' own, and `frame` what the two share
 */
module.exports = function createDashboard(host) {
  const { ctx, t, sessions, getBots } = host;
  const W = host.words ?? WORDS;
  const mark = W.mark ?? "[Routine: " + t("dashboard.title") + "] ";
  const value = (name) => (host.lent === undefined ? ctx.GetService("Store").Value(name, "") : host.lent.value(name));
  const saved = value("dashboard");
  const changed = ctx.CreateSignal();
  const before = value("dashboardPast"); // earlier versions of the cards the bots changed or removed
  const values = value("dashboardHistory"); // the figures each card has had
  const lost = value("dashboardLost"); // a saved dashboard that could not be read
  const asked = new Map(); // card id -> { at, session, busy, rest }: its bot was asked to update it
  const missed = new Map(); // card id -> when its bot finished without updating it
  const pressed = new Map(); // card id + button -> when
  const reads = new Map(); // who + card id -> when that bot last read it
  let cache = { version: undefined, ids: "", doc: M.empty() };
  let themes = 0;

  /** The user can turn it off in Settings; without bots there is nobody to fill it. The cards stay saved either way. */
  const on = () => host.mode() !== "off" && (host.anyone === true || Object.keys(getBots()).length > 0);

  let theme = null;
  try {
    theme = ctx.GetService("Theme");
    theme.Changed.Connect(() => {
      themes += 1;
      changed.Fire();
    });
  } catch {
    // Without the service the page draws as in a dark theme.
  }

  const bots = () => Object.values(getBots());
  const isDark = () => theme === null || theme.IsDark() !== false;

  function doc() {
    const version = saved.Version();
    // The Fridge of a bot that is gone goes to General, so who there is counts too.
    const ids = Object.keys(getBots());
    if (cache.version !== version || cache.ids !== ids.join()) {
      cache = { version, ids: ids.join(), doc: M.read(saved.Get(), ids), broken: M.broken(saved.Get()) };
    }
    return cache.doc;
  }

  let histories = { version: undefined, all: {} };
  function historyAll() {
    if (histories.version !== values.Version()) {
      histories = { version: values.Version(), all: M.readHistory(values.Get()) };
    }
    return histories.all;
  }
  /** Keeps the figures of the cards that have new data, whoever brought them. */
  function record(was, next) {
    const old = new Map(was.cards.map((card) => [card.id, card]));
    const all = historyAll();
    let now = all;
    for (const card of next.cards) {
      const before = old.get(card.id);
      if (before?.updated !== card.updated || before.data !== card.data) {
        now = M.record(now, card, before);
      }
    }
    if (now !== all) {
      // Those of a card that cannot come back go with it.
      const there = new Set([...next.cards.map((card) => card.id), ...past().map((item) => item.card.id)]);
      now = Object.fromEntries(Object.entries(now).filter(([id]) => there.has(id)));
      values.Set(JSON.stringify(now));
      histories = { version: values.Version(), all: now };
    }
  }

  function save(next) {
    record(doc(), next);
    const text = saved.Get();
    if (cache.version !== saved.Version() ? M.broken(text) : cache.broken) {
      lost.Set(text); // never written over: it may be all the user had
    }
    saved.Set(JSON.stringify(next)); // `Changed` redraws
    // What was just written is not read back: with free cards the text is long.
    cache = { version: saved.Version(), ids: Object.keys(getBots()).join(), doc: next, broken: false };
  }

  const past = () => M.past(before.Get());
  const remember = (more) => before.Set(JSON.stringify(M.keepPast(past(), more)));

  /** Puts an earlier version back; what it replaces can come back too. */
  function restore(version) {
    const now = doc().cards.find((card) => card.id === version.card.id);
    const rest = past().filter((item) => !(item.at === version.at && item.card.id === version.card.id));
    before.Set(JSON.stringify(M.keepPast(rest, now === undefined ? [] : [{ at: Date.now(), by: t("dashboard.you"), card: now }])));
    save(M.restore(doc(), version));
  }

  // Another window's change, or this one's.
  saved.Changed.Connect(() => changed.Fire());

  // ---------------------------------------------------------------- BetterUI's cards

  let live = null;
  let watching = null;
  function provider() {
    const value = live !== null && live.State() === "active" ? live.Get() : null;
    return value !== null && value !== undefined && value.version === 1 ? value : null;
  }
  function watch() {
    const value = provider();
    const generation = value === null ? null : live.Generation();
    if (generation === watching) {
      return;
    }
    watching = generation;
    if (value !== null) {
      value.watch(() => {
        // A provider that was reloaded may still say one last thing.
        if (watching === generation && !host.disposed()) {
          changed.Fire();
        }
      });
    }
  }
  try {
    live = ctx.GetService("Contracts").Use(CARDS);
    live.Changed.Connect(() => {
      watch();
      changed.Fire();
    });
    watch();
  } catch {
    // No contracts in this version: BetterUI cards stay off.
  }

  const betterui = {
    on: () => provider() !== null,
    version: (card) => (provider() === null ? "off" : [live.Generation(), provider().revision(card.id, card.data.program)].join(":")),
    /** The card as nodes, or null when BetterUI is off or cannot draw it. */
    draw(card, width) {
      const value = provider();
      if (value === null) {
        return null;
      }
      try {
        const out = value.draw(card.id, card.data.program, width);
        if (out.tree === undefined || out.tree === null) {
          return null;
        }
        return replay(M.plain(out.tree), (index, event) => {
          const text = value.fire(card.id, index, event === undefined ? {} : JSON.parse(JSON.stringify(event)));
          if (typeof text === "string" && text !== "") {
            answer(card.id, text);
          }
        });
      } catch (error) {
        host.deps.log("dashboard: " + String(error));
        return null;
      }
    },
  };

  // ---------------------------------------------------------------- whose card it is

  const botOf = (card) => (card.owner?.bot === undefined ? null : getBots()[card.owner.bot] ?? null);
  const mainBot = () => bots().find((bot) => host.isMain(bot)) ?? bots()[0] ?? null;

  /** Whose name a card carries: its bot's, or the chat's as it is called now. */
  const ownerName = (card) => botOf(card)?.name ?? (card.owner?.session === undefined ? undefined : sessions.Get(card.owner.session)?.title) ?? card.owner?.name;

  /** Who brings a card up to date: its bot, the session that made it, or the main bot when its own is gone. */
  function keeper(card) {
    const bot = botOf(card);
    if (bot !== null) {
      return { bot, name: bot.name };
    }
    if (card.owner?.session !== undefined && sessions.Get(card.owner.session) != null) {
      return { session: card.owner.session, name: ownerName(card) ?? "OpenCode" };
    }
    const main = mainBot();
    return main !== null ? { bot: main, name: main.name } : host.here?.() ?? null;
  }

  /** OpenCode refuses a plugin's tools to a session without a tab: gives it one, behind the one on screen. */
  async function list(session) {
    const open = () => sessions.Open().some((item) => item.id === session);
    try {
      if (!open()) {
        service("Tabs")?.Open({ sessionId: session, focus: false });
        for (let i = 0; i < 20 && !open(); i += 1) {
          await task.wait(0.1);
        }
      }
    } catch {
      // Without tabs the message still goes out.
    }
  }

  /** Sends a message to the card's keeper. The session it went to, or null when it did not go out. */
  async function tell(id, text) {
    const card = doc().cards.find((item) => item.id === id);
    const who = card === undefined ? null : keeper(card);
    if (who === null) {
      return null;
    }
    let session = who.session;
    if (who.bot !== undefined) {
      if (who.bot.sessionId == null) {
        await host.openChat(who.bot);
      }
      session = getBots()[who.bot.id]?.sessionId;
    }
    if (session != null) {
      await list(session);
    }
    const err = session == null ? t("dashboard.noChat", { name: who.name }) : await host.send(session, text);
    if (err != null) {
      host.fail(err);
      return null;
    }
    return session;
  }

  /** A press on a card says what its bot wrote, not what the user typed: it goes with a routine's mark, so it teaches nothing. */
  function answer(id, text) {
    const card = doc().cards.find((item) => item.id === id);
    if (card !== undefined) {
      tell(id, mark + t("dashboard.prompt.answer", { title: card.title, id, text }));
    }
  }

  /** A button of a card: at once it says it was pressed, and pressing again sends nothing. */
  const justPressed = (id, key) => Date.now() - (pressed.get(id + ":" + key) ?? 0) < PRESS_S * 1000;
  function press(id, key, text) {
    if (justPressed(id, key)) {
      return;
    }
    pressed.set(id + ":" + key, Date.now());
    changed.Fire();
    task.delay(PRESS_S + 0.1, () => {
      pressed.delete(id + ":" + key);
      if (!host.disposed()) {
        changed.Fire();
      }
    });
    answer(id, text);
  }

  const asking = (card) => {
    if (code.running(card.id)) {
      return true;
    }
    const one = asked.get(card.id);
    return one !== undefined && card.updated <= one.at && Date.now() - one.at < ASK_S * 1000;
  };
  /** Its bot finished, or never answered, and the card is as it was. */
  const failed = (card) => {
    const at = missed.get(card.id);
    return at !== undefined && card.updated <= at;
  };

  // The end of the bot's turn is the end of the wait, whatever it did.
  function follow() {
    for (const [id, one] of [...asked]) {
      const card = doc().cards.find((item) => item.id === id);
      if (card === undefined || card.updated > one.at) {
        asked.delete(id);
      } else if (one.session !== undefined) {
        const busy = host.busy(sessions.Get(one.session));
        if (busy) {
          one.busy = true;
          one.rest = undefined;
        } else if (one.busy && one.rest === undefined) {
          const rest = {};
          one.rest = rest;
          task.delay(REST_S, () => {
            if (!host.disposed() && asked.get(id) === one && one.rest === rest) {
              asked.delete(id);
              missed.set(id, one.at);
              changed.Fire();
            }
          });
        }
      }
    }
  }
  sessions.Changed.Connect(() => {
    if (asked.size > 0) {
      follow();
    }
  });

  const how = (card) => (card.how ? " " + t("dashboard.prompt.how", { how: card.how }) : "");

  /** Asks for these cards, with one message to each bot whatever the number of its cards. */
  async function askAll(ids, bot = false) {
    const groups = new Map();
    for (const id of ids) {
      const card = doc().cards.find((item) => item.id === id);
      if (!bot && code.ready(card)) {
        task.spawn(() => code.run(id)); // it needs no bot
        continue;
      }
      const who = card === undefined || asking(card) ? null : keeper(card);
      if (who !== null) {
        const key = who.bot?.id ?? who.session;
        groups.set(key, [...(groups.get(key) ?? []), card]);
      }
    }
    await Promise.all([...groups.values()].map(async (cards) => {
      const one = { at: Date.now(), session: undefined, busy: false, rest: undefined };
      for (const card of cards) {
        asked.set(card.id, { ...one });
        missed.delete(card.id);
      }
      changed.Fire();
      // The prefix of a routine: a turn the user did not write teaches the bot no memories.
      const text = mark + (cards.length === 1
        ? t("dashboard.prompt.update", { title: cards[0].title, id: cards[0].id }) + how(cards[0])
        : t("dashboard.prompt.updateAll", { count: cards.length }) + "\n" + cards.map((card) => "- “" + card.title + "” (id: " + card.id + ")." + how(card)).join("\n"));
      const session = await tell(cards[0].id, text);
      for (const card of cards) {
        const mine = asked.get(card.id);
        if (session === null) {
          asked.delete(card.id);
        } else if (mine !== undefined) {
          mine.session = session;
        }
      }
      changed.Fire();
      if (session !== null) {
        follow();
        task.delay(ASK_S + 1, () => {
          if (host.disposed()) {
            return;
          }
          for (const card of cards) {
            if (asked.get(card.id)?.at === one.at) {
              asked.delete(card.id);
              missed.set(card.id, one.at);
            }
          }
          changed.Fire();
        });
      }
    }));
  }
  const askBot = (id) => askAll([id], true);
  const ask = (id) => askAll([id]);
  /** Which of these an update can do something for: they say where their data comes from. */
  const askable = (cards) => cards.filter((card) => code.ready(card) || (card.how && !NEEDS.includes(card.type)));

  /** What a free card's page said went wrong, to its bot. */
  function fix(id, errors) {
    const card = doc().cards.find((item) => item.id === id);
    if (card !== undefined) {
      tell(id, mark + t("dashboard.prompt.fix", { title: card.title, id, errors: errors.join(" | ") }));
    }
  }

  // ---------------------------------------------------------------- cards that update themselves

  const code = host.lent?.code ?? createCode({
    ctx, changed, on, log: host.deps.log, disposed: host.disposed,
    cards: () => doc().cards,
    card: (id) => doc().cards.find((card) => card.id === id),
    history: (id) => historyAll()[id] ?? {},
    /** What a card's code answered, with the same checks as a bot's. Why it was refused, or null. */
    apply(id, sign, out, startedAt) {
      const now = doc();
      const card = now.cards.find((item) => item.id === id);
      if (!code.ready(card) || M.signature(card.update) !== sign) {
        return null; // changed or taken away while it ran: its answer is nobody's
      }
      const owner = card.owner ?? {};
      try {
        const sent = out.edit === undefined ? { data: out.data } : { edit: out.edit };
        const [next, made] = M.write(now, { id, ...M.plain(sent) }, { bot: owner.bot, session: owner.session, name: owner.name, main: true, bots: [], betterui: betterui.on(), readAt: () => startedAt }, Date.now());
        const broken = made.type === "betterui" ? provider()?.check(made.data.program) : undefined;
        if (typeof broken === "string" && broken !== "") {
          return "data.program: " + broken;
        }
        missed.delete(id);
        save(next);
        return null;
      } catch (error) {
        if (error instanceof M.Bad) {
          return error.message;
        }
        throw error;
      }
    },
  });
  const every = (minutes) => (minutes % 1440 === 0 ? t("dashboard.age.d", { n: minutes / 1440 }) : minutes % 60 === 0 ? t("dashboard.age.h", { n: minutes / 60 }) : t("dashboard.age.m", { n: minutes }));
  const dialogs = createDialogs({
    pre: host.lent === undefined ? "" : "mine",
    ctx, t, changed, doc, isDark, code, every, fail: host.fail,
    nameOf: (card) => ownerName(card) ?? t("dashboard.nobody"),
    when: (at) => host.i18n.Date(at, "monthDayTime"),
    number: (value) => host.i18n.Number(value, { maxFraction: 2 }),
    history: (id) => historyAll()[id],
    allow(id, sign) {
      const card = doc().cards.find((item) => item.id === id);
      if (card?.update === undefined || M.signature(card.update) !== sign) {
        return host.fail(t("dashboard.code.changed"));
      }
      code.forget(id);
      save(M.patch(doc(), id, { approved: true, refused: undefined }));
      code.look();
      task.spawn(() => code.run(id));
    },
    refuse(id) {
      code.forget(id);
      save(M.patch(doc(), id, { update: undefined, approved: undefined, refused: true }));
    },
  });
  changed.Connect(() => code.look());
  code.look();

  /** What its code said went wrong, to its bot. */
  function fixCode(id) {
    const card = doc().cards.find((item) => item.id === id);
    const error = code.error(id);
    if (card !== undefined && error !== null) {
      tell(id, mark + t("dashboard.prompt.fixCode", { title: card.title, id, errors: error.text }));
    }
  }

  function remove(id) {
    const was = doc();
    const at = was.cards.findIndex((card) => card.id === id);
    if (at < 0) {
      return;
    }
    const card = was.cards[at];
    remember([{ at: Date.now(), by: t("dashboard.you"), gone: true, card }]);
    save(M.remove(was, id));
    host.toast.Show({
      title: t("dashboard.removed", { title: card.title }),
      variant: "default",
      actions: [{ label: t("dashboard.undo"), run: () => {
        const now = doc();
        if (!now.cards.some((item) => item.id === id)) {
          const cards = [...now.cards.slice(0, at), card, ...now.cards.slice(at)];
          save({ ...now, cards: cards.map((item) => (item.tab === "" || now.tabs.some((tab) => tab.id === item.tab) ? item : { ...item, tab: "" })) });
        }
      } }],
    });
  }

  // ---------------------------------------------------------------- the page

  const service = (name) => {
    try {
      return ctx.GetService(name);
    } catch {
      return null;
    }
  };

  /** A card is being drawn now: its page of cards is the one open beside the chat. */
  const onScreen = (id) => [["all", PANEL], ["own", "bots"]].some(([view, panel]) => {
    try {
      return apps.has(view, id) && host.layout.PanelState(panel) === "visible";
    } catch {
      return false;
    }
  });
  const apps = createApps({
    onScreen,
    ctx, t, changed, disposed: host.disposed, theme, isDark, log: host.deps.log, ask: answer,
    card: (id) => doc().cards.find((card) => card.id === id && card.type === "app"),
    save: (id, value) => save(M.patch(doc(), id, { saved: value ?? undefined })),
    open: (url) => service("Links")?.Open({ href: url }),
  });

  const pictures = Pictures.create({ ctx, log: host.deps.log, changed, disposed: host.disposed, lent: host.lent?.picture });

  /** A picture from the clipboard ("paste") or from a file the user picks, on a card of its own. */
  async function addPicture(how, tab, place = "") {
    if (host.lent !== undefined) {
      host.lent.addPicture(how, tab);
      return;
    }
    let path = "";
    if (how === "file") {
      const picked = await service("Workspace")?.PickFileAsync({ title: t("dashboard.picture.file"), extensions: Pictures.KINDS });
      if (picked == null || picked.length === 0) {
        return;
      }
      path = String(picked[0]);
    }
    try {
      const file = await pictures.take(path);
      const title = path === "" ? t("dashboard.picture") : path.split(/[\\/]/).pop().replace(/\.[^.]+$/, "").slice(0, 80);
      const now = doc();
      const [next, card] = M.write(now, { type: "image", title, data: { file } }, { main: true, bots: [], in: place }, Date.now());
      save(M.patch(next, card.id, { tab: now.tabs.some((item) => item.id === tab && M.tabOwner(item) === place) ? tab : "" }));
    } catch (error) {
      const said = String(error?.message ?? error);
      host.fail(said === "NOTHING" ? t("dashboard.picture.none") : t("dashboard.picture.failed", { error: said }));
    }
  }
  if (host.lent === undefined) {
    task.delay(8, () => {
      const used = () => new Set([...doc().cards, ...past().map((item) => item.card)].filter((card) => card.type === "image").map((card) => card.data.file));
      pictures.tidy(used).catch((error) => host.deps.log("pictures: " + String(error)));
    });
  }

  const pageDeps = {
    pictures, addPicture,
    apps, fix, code, fixCode, every, review: host.lent?.review ?? dialogs.review, showHistory: dialogs.showHistory,
    history: (id) => historyAll()[id] ?? {},
    big: (id) => open(getBots()[id]),
    mine: host.mine, frame: host.frame ?? { full: null }, pre: host.lent === undefined ? undefined : "mine-",
    ctx, t, changed, doc, disposed: host.disposed, isDark, betterui, botOf, keeper, icon: host.icon, face: host.face, here: host.here, sidebar: host.sidebar,
    memo: host.memo ?? ((page, key, version, build) => page.Memo(key, version, build)),
    project: host.project ?? (() => null),
    nameOf: (card) => ownerName(card) ?? t("dashboard.nobody"),
    // Always in the same places: the main bot, then as they were made.
    bots: () => bots().sort((a, b) => (host.isMain(b) ? 1 : 0) - (host.isMain(a) ? 1 : 0) || (a.createdAt ?? 0) - (b.createdAt ?? 0)),
    mainBot, asking, failed, ask, askBot, askAll, askable, press, justPressed, remove,
    versions: (id) => past().filter((item) => item.card.id === id && item.gone !== true),
    removed: () => { // each once, and only those that are not back
      const there = new Set(doc().cards.map((card) => card.id));
      return past().filter((item) => item.gone === true && !there.has(item.card.id) && there.add(item.card.id));
    },
    pastVersion: () => before.Version(), restore,
    edit: (change) => save(change(doc())),
    number: (value) => host.i18n.Number(value, { maxFraction: 2 }),
    date: (at) => host.i18n.Date(at, "monthDayTime"),
    day: (at) => host.i18n.Date(at, "monthDayYear"),
    open: (url) => service("Links")?.Open({ href: url }),
    when: (at) => host.i18n.Date(at, "monthDayTime"),
    look: () => [themes, isDark() ? 1 : 0, host.i18n.Locale()?.id ?? ""].join(":"),
    menu: (spec) => service("Menu")?.OpenAsync(spec) ?? Promise.resolve(null),
    focus: (key) => task.delay(0.05, () => service("Layout")?.Focus?.(key)),
    command: (id) => service("Commands")?.Run(id) === true,
    start: async (bot) => {
      if (bot.session === undefined) {
        await host.openChat(bot);
      }
      const session = bot.session ?? getBots()[bot.id]?.sessionId;
      const err = session == null ? t("dashboard.noChat", { name: bot.name }) : await host.send(session, t("dashboard.prompt.start"));
      if (err != null) {
        host.fail(err);
      }
    },
  };
  const view = createView(pageDeps);
  const ownView = createView(pageDeps, true);

  /** Opens the page beside the open chat, or beside the bot's when no chat is open; with a bot, on its own cards; with a tab, on it. */
  async function open(only, tab) {
    if (!on()) {
      return;
    }
    if (tab !== undefined) {
      view.show(tab);
    }
    if (only !== undefined) {
      view.look(only.id);
    }
    if (host.guest?.() === true) {
      return host.showGuest(tab);
    }
    if (host.routedSession() == null && host.anyChat !== undefined) {
      const session = await host.anyChat();
      if (session !== null) {
        host.layout.OpenPanel(PANEL, { sessionId: session });
      }
      return;
    }
    if (host.routedSession() == null) {
      const bot = getBots()[only?.id] ?? mainBot();
      if (bot === null) {
        return;
      }
      await host.openChat(bot);
      const session = getBots()[bot.id]?.sessionId;
      host.layout.OpenPanel(PANEL, session == null ? undefined : { sessionId: session });
      return;
    }
    host.layout.OpenPanel(PANEL);
  }

  // ---------------------------------------------------------------- the bots' tools

  /** A session as { agent, parent }: from the app, or from the server for one the app has not read. */
  async function sessionOf(id) {
    const known = sessions.Get(id);
    if (known != null) {
      return { agent: known.agent, parent: known.parentId, title: known.title };
    }
    try {
      const response = await host.deps.server.RequestAsync("GET", "/api/session/" + host.deps.server.EncodeUri(id));
      const data = response?.body?.data ?? response?.data?.data ?? response?.data ?? response?.body;
      return data == null ? null : { agent: data.agent, parent: data.parentID ?? data.parentId, title: data.title };
    } catch {
      return null;
    }
  }

  /**
   * Who is calling. A subagent a bot started works for that bot, so its parents are followed; a routine runs in a session
   * of its own with the bot's agent. The session on screen (`targetSessionId`) proves nothing and is not used.
   */
  async function caller(context) {
    if (host.mode() === "off") {
      throw new Error(W.off);
    }
    const all = bots();
    if (all.length === 0 && host.anyone !== true) {
      throw new Error(W.nobody);
    }
    // Chats come and go: without bots, any of them may bring any card up to date.
    const base = { bots: all.map((bot) => bot.id), betterui: betterui.on(), main: host.anyone === true ? true : undefined };
    let id = context.sessionId;
    let title;
    for (let depth = 0; depth < 6; depth += 1) {
      const session = await sessionOf(id);
      const bot = all.find((item) => item.sessionId === id) ?? all.find((item) => session?.agent !== undefined && item.agentId === session.agent);
      if (bot !== undefined) {
        return { ...base, bot: bot.id, name: bot.name, main: host.isMain(bot) };
      }
      title = session?.title;
      if (session?.parent == null) {
        break;
      }
      id = session.parent;
    }
    return { ...base, session: id, name: String(title || "OpenCode").slice(0, 60) };
  }

  // ---------------------------------------------------------------- the skill

  // The skill is written once for each version of its text, and goes with the last bot or when the dashboard is turned off. One the user deleted stays
  // deleted until there is a new version.
  const taught = ctx.GetService("Store").Value("dashboardSkill", "");
  let teaching = false;
  async function teach() {
    if (teaching || host.skill === undefined) {
      return;
    }
    teaching = true;
    try {
      for (;;) {
        const wanted = on() ? Skill.version : "";
        if (host.disposed() || taught.Get() === wanted) {
          break;
        }
        const err = wanted === "" ? await host.skill.remove(Skill.NAME) : await host.skill.write(Skill.NAME, Skill.text);
        if (err != null) {
          host.deps.log("dashboard skill: " + String(err));
          break; // tried again at the next start
        }
        taught.Set(wanted);
        host.deps.server.Invalidate("/api/skill");
      }
    } catch (error) {
      host.deps.log("dashboard skill: " + String(error));
    } finally {
      teaching = false;
    }
  }
  const learnAgain = () => {
    if ((taught.Get() === "") === on()) {
      task.spawn(teach);
    }
  };
  host.botsChanged.Connect(learnAgain);
  let mode = host.mode();
  host.modeChanged.Connect(() => {
    if (mode !== host.mode()) {
      mode = host.mode();
      learnAgain();
      changed.Fire();
    }
  });
  task.spawn(teach);

  const reader = (me) => me.bot ?? me.session;
  let lesson = null; // the guide in this plugin's words, written when a bot asks for it
  const TOOLS = [
    {
      name: W.read,
      description: W.reads + " and cards (id, type, title, size, when updated; yours: true on those you may change, no tab when on the first page" + (W.general === undefined ? "" : ", fridge if not yours") + "). With id, one card with its data. With formats, how those card types' data looks. Read it before your first write, so you update a card instead of making a second one. " + W.learn,
      inputSchema: { type: "object", properties: {
        ...(host.skill === undefined ? { guide: { type: "boolean", description: "How to build it well: which card fits what, data formats, free cards, layouts and recipes." } } : {}),
        id: { type: "string", description: "One card, with its data." },
        mine: { type: "boolean", description: "Only the cards you may change." },
        tab: { type: "string", description: "Only this tab's cards." },
        formats: { type: "array", items: { type: "string" }, description: 'Card types to explain, such as ["chart", "table"]; ["all"] for every one.' },
      }, additionalProperties: false },
      async call(args, context) {
        const me = await caller(context);
        const other = host.elsewhere?.(me);
        if (args?.guide === true) {
          if (typeof other === "string" && me.bot === undefined) {
            throw new Error(other);
          }
          return (lesson ??= Skill.make(W)).body;
        }
        const now = doc();
        if (args?.id != null) {
          const card = now.cards.find((item) => item.id === args.id);
          if (card === undefined) {
            throw new Error('No card "' + String(args.id) + '". Cards: ' + (now.cards.map((item) => item.id).join(", ") || "none") + ".");
          }
          reads.set(reader(me) + ":" + card.id, Date.now());
          return JSON.stringify({ ...card, updated: new Date(card.updated).toISOString(), created: undefined, touched: undefined, note: Note.say(card), approved: undefined, refused: undefined,
            update: card.update === undefined ? undefined : { ...card.update, every: card.update.every === undefined ? undefined : String(card.update.every) + "m", state: code.say(card) },
            history: historyAll()[card.id], format: M.FORMATS[card.type], fresh: card.fresh === undefined ? undefined : String(card.fresh) + "m", stale: M.stale(card, Date.now()) || undefined, errors: card.type === "app" ? apps.errors(card.id) : undefined });
        }
        const types = [].concat(sentJson(args?.formats) ?? []).flatMap((name) => (name === "all" ? M.TYPES : [String(name)])).filter((name) => M.FORMATS[name] !== undefined && (name !== "betterui" || me.betterui));
        const mine = me.bot ?? "";
        const nameOf = (card) => now.tabs.find((tab) => tab.id === card.tab)?.name ?? M.homeName(now, M.fridge(card)) ?? "";
        const tabsIn = (place) => [M.homeName(now, place) ?? "", ...now.tabs.filter((tab) => M.tabOwner(tab) === place).map((tab) => tab.name)];
        const fridgeOf = (card) => (M.fridge(card) === mine ? undefined : M.fridge(card) === "" ? "General" : getBots()[M.fridge(card)]?.name);
        const wanted = typeof args?.tab === "string" ? args.tab.trim().toLowerCase() : null;
        // An empty list would read as "no cards": say that the tab, or the type, does not exist.
        if (wanted !== null && wanted !== "" && !now.cards.some((card) => nameOf(card).toLowerCase() === wanted) && !now.tabs.some((tab) => tab.name.toLowerCase() === wanted || tab.id === wanted)) {
          throw new Error('No tab "' + args.tab.trim() + '". Tabs: ' + (tabsIn(mine).filter((name) => name !== "").join(", ") || "none") + '. "" is the first page; leave tab out for every card.');
        }
        if (types.length === 0 && [].concat(sentJson(args?.formats) ?? []).length > 0) {
          throw new Error("No such card type: " + [].concat(sentJson(args.formats)).join(", ") + ". Types: " + M.TYPES.filter((name) => name !== "betterui" || me.betterui).join(", ") + ".");
        }
        return JSON.stringify({
          read: typeof other === "string" && me.bot === undefined ? other : undefined,
          tabs: tabsIn(mine),
          generalTabs: mine === "" ? undefined : tabsIn(""),
          projects: now.tabs.some((tab) => tab.project !== undefined) ? Object.fromEntries(now.tabs.filter((tab) => tab.project !== undefined).map((tab) => [tab.name, tab.project.name])) : undefined,
          cards: now.cards.filter((card) => (args?.mine !== true || M.may(card, me)) && (wanted === null || nameOf(card).toLowerCase() === wanted || card.tab === wanted)).map((card) => ({
            id: card.id, type: card.type, title: card.title, fridge: fridgeOf(card), tab: nameOf(card) || undefined, w: card.w, h: card.h,
            owner: ownerName(card), yours: M.may(card, me) || undefined, updated: new Date(card.updated).toISOString().slice(0, 16) + "Z", stale: M.stale(card, Date.now()) || undefined, note: Note.is(card) || undefined,
            update: card.update === undefined ? undefined : code.say(card),
          })),
          types: M.TYPES.filter((name) => name !== "betterui" || me.betterui).join(", "),
          formats: types.length === 0 ? 'Ask for the ones you need: formats: ["chart"]. ' + W.all : Object.fromEntries([...new Set(types)].map((name) => [name, M.FORMATS[name]])),
          grid: "12 columns; w 2-12, h 2-24 rows of 50 points. Each card takes the first free place, in order.",
        });
      },
    },
    {
      name: W.write,
      description: W.writes + ", or update and remove them. A card with an existing id is updated: send only what changes, and with edit only a part of its data. A new one needs type, title and data. Only when the user asked for a dashboard, a card or an update. Use real data you have checked, never invented. Returns one line per card: saved, or REFUSED with the field to correct; send only those again. In how, note where the data comes from, so you can update it later.",
      inputSchema: {
        type: "object",
        properties: {
          cards: { type: "array", items: { type: "object", properties: {
            id: { type: "string" }, type: { type: "string" }, title: { type: "string" }, data: { type: "object", description: 'By type; see ' + W.read + '({formats: ["<type>"]}).' },
            edit: { type: "object", description: "Instead of data, to change part of a card: what is not named stays.", properties: {
              add: { type: "array", items: {}, description: "New items, rows, events, points or numbers." },
              set: { type: "array", items: { type: "object" }, description: "Items found by their label, text or title, with the fields to change." },
              remove: { type: "array", items: { type: "string" }, description: "Items by their label, text or title." },
              top: { type: "boolean", description: "Add at the start." }, keep: { type: "integer", description: "Keep only this many, the newest." },
            } },
            update: { type: "object", description: "Code that updates the card by itself, once the user allows it. See " + W.where + ". null takes it away.", properties: {
              code: { type: "string" }, every: { type: "string", description: '"5m", "1h", "1d". Without it, only when the user presses update.' },
              reads: { type: "array", items: { type: "string" }, description: "Whole paths it reads." }, hosts: { type: "array", items: { type: "string" } },
              keys: { type: "object", description: 'Names of the keys the user will type, and their host: {"GITHUB_TOKEN": "api.github.com"}. Never the key.' },
              runs: { type: "array", items: { type: "array", items: { type: "string" } }, description: "Each command, as a list." },
            } },
            how: { type: "string", description: "Where the data comes from: command, file or address, and filter." },
            fresh: { type: "string", description: 'How old the data may get before it misleads: "30m", "6h", "1d". Older, the card says so.' }, tab: { type: "string", description: W.named },
            ...(W.general === undefined ? {} : { general: { type: "boolean", description: W.general } }),
            w: { type: "integer" }, h: { type: "integer" }, position: { type: "integer", description: "1 is first in its tab." },
            note: { description: "The look of a paper note, on a card of any type: true, or {paper: " + M.PAPERS.join("|") + ", loose: true (floats, and the user moves it anywhere; otherwise pinned on the grid), turn: degrees}. false takes it away. Only when the user asks for notes, sticky notes or a real fridge." },
          } } },
          remove: { type: "array", items: { type: "string" }, description: "Card ids." },
        },
        additionalProperties: false,
      },
      async call(args, context) {
        const me = await caller(context);
        const cards = M.plain(sentJson(args?.cards) ?? []);
        const gone = M.plain(sentJson(args?.remove) ?? []);
        me.readAt = (id) => reads.get(reader(me) + ":" + id) ?? 0;
        const list = (value) => (Array.isArray(value) ? value : Object.keys(value ?? {}).length === 0 ? [] : [value]);
        if (list(cards).length + list(gone).length === 0) {
          throw new Error('Nothing to do: send cards, such as {"cards": [{"type": "number", "title": "Open orders", "data": {"value": 12}}]}, or remove with card ids.');
        }
        if (me.bot === undefined && list(cards).some((card) => sentJson(card)?.id === undefined)) {
          const other = host.elsewhere?.(me);
          if (typeof other === "string" && other !== "") {
            throw new Error(other);
          }
        }
        // The copies of the pictures are made first.
        const lost = new Map();
        for (const raw of list(cards)) {
          const sent = sentJson(raw);
          const data = sentJson(sent?.data);
          const type = sent?.type ?? doc().cards.find((item) => item.id === sent?.id)?.type;
          if (type === "image" && typeof data?.file === "string" && !M.PICTURE.test(data.file)) {
            try {
              data.file = await pictures.take(data.file.trim());
              sent.data = data;
            } catch (error) {
              lost.set(raw, "data.file: " + String(error?.message ?? error) + ".");
            }
          }
        }
        // Nothing below waits, so two bots writing at once cannot lose each other's cards.
        let next = doc();
        const done = [];
        const pages = [];
        const old = [];
        const refused = [];
        for (const id of list(gone)) {
          const card = next.cards.find((item) => item.id === id);
          if (card === undefined || !M.may(card, me)) {
            refused.push(String(id) + ": " + (card === undefined
              ? "no such card. Yours: " + (next.cards.filter((item) => M.may(item, me)).slice(0, 40).map((item) => item.id).join(", ") || "none") + "."
              : "belongs to " + (card.owner?.name ?? W.another) + ". Ask that bot, or tell the user, who can remove any card."));
          } else {
            old.push({ at: Date.now(), by: me.name, gone: true, card });
            next = M.remove(next, id);
            done.push("removed " + id);
          }
        }
        for (const [i, raw] of list(cards).entries()) {
          const sent = sentJson(raw);
          if (sent !== null && typeof sent === "object") {
            for (const key of ["data", "edit", "update"]) {
              sent[key] = sent[key] === undefined ? undefined : M.plain(sentJson(sent[key]));
              if (sent[key] === undefined) {
                delete sent[key];
              }
            }
          }
          const was = next.cards.find((item) => item.id === sent?.id);
          try {
            if (lost.has(raw)) {
              throw new M.Bad(lost.get(raw));
            }
            const [after, card, notes] = M.write(next, sent, me, Date.now());
            const broken = card.type === "betterui" ? provider()?.check(card.data.program) : undefined;
            if (typeof broken === "string" && broken !== "") {
              throw new M.Bad("data.program: " + broken);
            }
            next = after;
            if (was !== undefined && was.data !== card.data) {
              // The version before this call, once, however many times it writes the card.
              if (!old.some((item) => item.card.id === was.id)) {
                old.push({ at: Date.now(), by: me.name, card: was });
              }
              missed.delete(card.id);
            }
            if (card.type === "app" && (sent.data !== undefined || sent.type !== undefined)) {
              pages.push(card.id);
            }
            if (sent.update !== undefined && card.update !== undefined) {
              code.forget(card.id);
              if (card.approved !== true) {
                notes.push("its code does not run until the user presses Review on the card and allows it: tell them");
              }
            }
            if (was === undefined && card.type === "app" && card.note === undefined && NOTES.test(card.title + " " + card.data.html)) {
              // A chat that read the skill long ago, or never, programs what the cards already do.
              notes.push("this is a page of code, not notes. If the user asked for notes or a fridge, remove it and send ordinary cards (list, todo, text…), one per subject, each with note: {loose: true, paper: \"yellow\"}: they can move those");
            }
            done.push("saved " + card.id + (notes.length > 0 ? " (" + notes.join("; ") + ")" : ""));
          } catch (error) {
            if (!(error instanceof M.Bad)) {
              throw error;
            }
            // With the format at hand the next try is right.
            const type = sent?.type ?? was?.type;
            const help = !/^(data|edit)/.test(error.message) || type === "betterui" ? "" : " Format of " + type + ": " + M.FORMATS[type];
            refused.push("cards[" + String(i) + "]" + (sent?.id ? " " + String(sent.id) : "") + ": " + error.message + help);
          }
        }
        if (old.length > 0) {
          remember(old);
        }
        if (done.length > 0) {
          save(next);
        }
        // A free card is run before the bot is answered, so it can correct what fails.
        const ran = await Promise.all([...new Set(pages)].map(async (id) => id + ": " + await apps.trial(id)));
        const said = [...done, ...ran, ...refused.map((line) => "REFUSED " + line)].join("\n");
        if (done.length === 0) {
          throw new Error(said);
        }
        return said;
      },
    },
  ];

  return {
    PANEL, TOOLS, open, on, dialogs: dialogs.specs,
    inSidebar: () => on() && host.mode() !== "panel",
    /** General's tabs as the sidebar lists them, the first page too: { id, name, count }. */
    boards() {
      const now = doc();
      const count = (tab) => now.cards.filter((card) => card.tab === tab.id && M.fridge(card) === "").length;
      const all = M.boards(now, host.project?.() ?? null).filter((tab) => tab.quiet !== true);
      // The first page is always there; empty beside others, it says nothing.
      return all.filter((tab) => tab.id !== "" || all.length === 1 || count(tab) > 0).map((tab) => ({ id: tab.id, name: tab.name ?? t("dashboard.home"), count: count(tab) }));
    },
    /** The same for another dashboard's row of tabs: also the ones kept off the sidebar. */
    pages: () => M.boards(doc(), host.project?.() ?? null).map((tab) => ({ id: tab.id, name: tab.name ?? t("dashboard.home"), count: doc().cards.filter((card) => card.tab === tab.id && M.fridge(card) === "").length })),
    /** How many cards General holds, the user's own among them. */
    general: () => doc().cards.filter((card) => M.fridge(card) === "").length + (host.mine?.()?.count() ?? 0),
    /** The bots with cards in their Fridge, as the sidebar lists them. */
    keepers: () => pageDeps.bots().map((bot) => ({ bot, count: doc().cards.filter((card) => M.fridge(card) === bot.id).length })).filter((item) => item.count > 0),
    /** One bot's page, for its own panel. */
    own(page, bot, width, height) {
      changed.Version();
      ownView.fieldVersion();
      return ownView.render(page, { bot: bot.id, width, height });
    },
    /** Above the composer: nothing, or the free cards being tried out, unseen. */
    stage: () => (changed.Version(), on() ? apps.stage() : undefined),
    count: () => doc().cards.length,
    version: () => String(changed.Version()) + ":" + String(saved.Version()),
    panel: {
      id: PANEL,
      title: t("dashboard.title"),
      // No description: the New tab list shows names alone. Right under Bots (19) and over Terminal; the host takes whole numbers only.
      icon: host.icon ?? "dashboard",
      order: 20,
      wide: true,
      width: 760,
      enabled: () => on() && host.guest?.() !== true,
      mobile: { title: t("dashboard.title"), order: 21, kind: "tab" },
      render: (page, props) => {
        changed.Version();
        view.fieldVersion();
        return view.render(page, props);
      },
    },
    changed, review: dialogs.review, kept: { dashboard: saved, dashboardPast: before, dashboardHistory: values, dashboardLost: lost }, cards: () => doc().cards,
    /** These pages under a row of another dashboard's, for `mine`. */
    draw(page, props) {
      changed.Version();
      view.fieldVersion();
      return view.render(page, props);
    },
    show: (tab) => view.show(tab),
    /** Asks for the name of a new tab, on the page that is open. */
    add: () => view.add(),
    /** The cards an update can bring something to now. */
    waiting: () => askable(doc().cards).filter((card) => !asking(card)).length,
    update: () => askAll(askable(doc().cards).map((card) => card.id)),
    /** Opens the page over the whole window. */
    async full() {
      await open();
      await task.wait(0.4); // the panel has to be there
      if (pageDeps.command("panel.full")) {
        await task.wait(0.4);
        pageDeps.frame.full = pageDeps.frame.width ?? null;
        changed.Fire();
      }
    },
    /** General; with a tab, on that one of the user's own boards. */
    openMine(tab) {
      if (tab !== undefined) {
        host.mine?.()?.show(tab);
      }
      const opened = open({ id: createView.GENERAL });
      if (tab !== undefined) {
        view.ownBoards();
      }
      return opened;
    },
    // For the tests.
    apps, ask, replay, caller, code, pictures, addPicture,
  };
};
