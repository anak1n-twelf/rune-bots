// The dashboard's page: tabs on top and the grid of cards, which the user drags, resizes and sorts into tabs.
// What a card may hold and where it goes is dashboard-model.js; saving and the bots' tools are dashboard.js.
const Paper = require("./dashboard-paper");
const Note = require("./dashboard-note");
const Fields = require("./fields");
const M = require("./dashboard-model");
const Charts = require("./dashboard-charts");
const createCards = require("./dashboard-cards");

/** The mark in the corner that turns a note: a bend with an arrow at each end. */
const TURN = [[[6, 6], [6.8, 10], [9, 13], [12, 15.2], [16, 16]], [[3.6, 8.6], [6, 6], [8.6, 8.2]], [[13.4, 13.6], [16, 16], [13.6, 18.6]]]
  .map((points) => ({ kind: "polyline", points, color: "text-weaker", width: 1.5, cap: "round", join: "round" }));

const { ui } = Paper; // in the theme's colours, or in ink on a sheet of paper

const HOME = "~"; // the first page's id in ui.tabs, which takes no empty one; "" in the document. No tab the user names can get it
const PAGE = 14;
const PAD = 14;
const HEAD = 26;
const STRIP = 34; // what a card that updates itself has to say
const COMPOSER = 190; // on a full page the composer floats over the end of the grid
const NAME = 130; // a bot's name in the row of bots is cut after this
const DOUBLE = 500; // ms between the two presses of a double click
const PAGES = 8; // up to this many free cards run at once wherever they are on the page
const WHOLE = 40; // up to this many cards a page is drawn whole; a longer one, only around what is on screen
const GENERAL = ""; // instead of a bot: the Fridge of none. With the Fridge plugin on, the boards it keeps are there too
const ALL = "@all"; // every bot's cards on one page, only to look at
const isHome = (id) => id === HOME || id === "";

/**
 * @param {any} deps see dashboard.js
 * @param {boolean} [own] the page of one bot, inside its panel: `props.bot` says which, and nobody else can be chosen
 */
module.exports = function createView(deps, own = false) {
  const pre = own ? "own-" : deps.pre ?? "";
  const { t } = deps;
  let tab = "";
  // Whose Fridge is on the page: a bot's id, GENERAL or ALL.
  let who = GENERAL;
  let side = ""; // in General, with the Fridge plugin on: "mine", its boards; "bots", the cards kept here; "", the ones with cards
  let beside = []; // the tabs of the other half of General, drawn with this one's: { id, name, count, press }
  let together = null; // shows ALL, from the page's menu
  let chosen = false; // until the user picks a tab, the page opens on one with cards
  let picked = false; // the same with whose cards they are
  // The card in the user's hand: { id, mode: "move" | "size", left, top, w, h, index | spanW, spanH }, in points and cells.
  let held = null;
  // Where the last drawing put things. The handlers of a memoized card outlive the drawing that made them.
  let grid = { cols: 12, cell: 60, at: {} };
  let scrolled = {}; // page -> how far down it is, in points
  let naming = null; // null, or the tab being named: { id } to rename, { card } to move a card to a new one, {}
  let field = null;
  let writing = null; // what the user is writing in: { id, index, was }, a card and its line (null, a new one) or "text"
  let line = null;
  let long = null; // the field of a text card
  let lifted = null; // the card of a board in the user's hand: { id, i, k, to }, its column, its place and the column it is over
  const frame = deps.frame; // { full }: the width the page had when it was made full, or null
  let visiting = ""; // a tab of another project the user asked to see

  const isDark = () => !Paper.on() && deps.isDark(); // paper is light whatever the theme is
  const laid = (cards) => cards.filter((card) => !Note.placed(card)); // these take a place on the grid; the rest are notes the user left over it
  const cover = (card) => (card.data.fit ?? (Note.is(card) ? "cover" : "contain")) === "cover";

  let pressed = { what: "", at: 0 };
  /** A press handler: `one` at each press, `two` at the second of a double click. The app only tells of presses. */
  const twice = (what, one, two) => () => {
    const again = pressed.what === what && Date.now() - pressed.at <= DOUBLE;
    pressed = again ? { what: "", at: 0 } : { what, at: Date.now() };
    (again ? two : one)?.();
  };

  /** What a card is painted with. */
  const ground = (card) => (Paper.on() ? Note.PAPERS[Note.paper(card)] : deps.isDark() ? "surface-1" : "bg-base");

  const redraw = () => deps.changed.Fire();
  const plain = deps.number;
  const seen = (card) => who === ALL || M.fridge(card) === who;
  const onGrid = (card) => seen(card) && !Note.placed(card);
  const cardsOf = (doc, id) => doc.cards.filter((card) => card.tab === id && seen(card));
  /** All of them in the order of the Fridges, with loose notes back on the grid: each was left somewhere on its own page. */
  const everyCard = (doc) => [GENERAL, ...deps.bots().map((bot) => bot.id)].flatMap((id) => doc.cards.filter((card) => M.fridge(card) === id))
    .map((card) => (Note.free(card) ? { ...card, note: { ...card.note, free: undefined, at: undefined } } : card));
  /** The tabs of one Fridge, without those of another project. */
  const tabsOf = (doc, place = who) => {
    const here = deps.project()?.id;
    return doc.tabs.filter((item) => M.tabOwner(item) === place && (item.project === undefined || item.project.id === here || item.id === visiting));
  };
  /** A first page with nothing on it says nothing beside others with cards. General's stays, unless the other half has one. */
  const homeOf = (doc) => (who === GENERAL && beside.length === 0) || deps.pre !== undefined || cardsOf(doc, "").length > 0 || !tabsOf(doc).some((item) => cardsOf(doc, item.id).length > 0);
  const homeName = (doc, place = who) => M.homeName(doc, place) ?? (place === GENERAL ? t(!own && (deps.mine?.() ?? null) !== null ? "dashboard.fromBots" : "dashboard.home") : deps.bots().find((bot) => bot.id === place)?.name ?? t("dashboard.home"));
  /** The half of General that is kept here, as tabs for the other one. */
  const generalPages = (doc) => [
    ...(doc.cards.some((card) => M.fridge(card) === GENERAL && card.tab === "") ? [{ id: "", name: homeName(doc, GENERAL) }] : []),
    ...tabsOf(doc, GENERAL).map((item) => ({ id: item.id, name: item.name })),
  ].map((item) => ({ ...item, count: doc.cards.filter((card) => M.fridge(card) === GENERAL && card.tab === item.id).length, press: () => {
    who = GENERAL;
    side = "bots";
    tab = item.id;
    chosen = true;
    redraw();
  } }));

  // ---------------------------------------------------------------- what a card shows

  const say = (unit) => (value) => {
    const out = typeof value === "number" ? plain(value) : String(value);
    return unit === undefined || unit === "" ? out : /^[$€£¥]$/.test(unit) ? unit + out : unit === "%" ? out + "%" : out + " " + unit;
  };

  function change(item, key) {
    if (item.delta === undefined || item.delta === "") {
      return null;
    }
    const text = typeof item.delta === "number" ? (item.delta > 0 ? "+" : "") + plain(item.delta) : item.delta;
    const way = /^\s*[-−]/.test(text) ? "down" : /[1-9]/.test(text) ? "up" : "";
    const tone = way === "" ? null : way === (item.good ?? "up") ? "success" : "danger";
    return ui.box({ key, px: 6, py: 1, radius: 5, fill: tone === null ? "surface-2" : "status-" + tone + "-bg" }, [
      ui.text(text, { key: "t", size: 11, weight: "medium", color: tone === null ? "text-weak" : "status-" + tone, noWrap: true }),
    ]);
  }

  function amount(item, size) {
    return ui.text(say(item.unit)(item.value), { key: "value", size, weight: "semibold", color: "text-strong", noWrap: true, truncate: true });
  }

  const BODY = {
    number(card, w, h) {
      const data = card.data;
      // Without a trend of its own, the values it has had.
      const kept = deps.history(card.id)[""] ?? [];
      const trend = data.trend ?? (kept.length > 2 ? kept.slice(-60).map((point) => point[1]) : undefined);
      const under = [change(data, "delta"), data.label ? ui.text(data.label, { key: "label", size: 12, color: "text-weak", noWrap: true, truncate: true }) : null].filter((node) => node !== null);
      const room = h - 36 - (under.length > 0 ? 24 : 0);
      return ui.col({ key: "body", w, h, gap: 4 }, [
        amount(data, h >= 150 ? 34 : 28),
        ...(under.length > 0 ? [ui.row({ key: "under", w: "full", gap: 7, align: "center" }, under)] : []),
        ...(trend !== undefined && room >= 18 ? [ui.spacer({ key: "s" }), Charts.spark(trend, w, Math.min(room - 4, 90), Charts.hues(isDark())[0])] : []),
      ]);
    },

    stats(card, w, h) {
      const items = card.data.items;
      const across = Math.max(1, Math.min(items.length, Math.floor((w + 16) / 116)));
      const cell = (w - (across - 1) * 16) / across;
      return ui.row({ key: "body", w, h, wrap: true, gap: 16, scrollY: true }, items.map((item, i) => ui.col({ key: "i" + String(i), w: Math.floor(cell), gap: 3 }, [
        amount(item, cell >= 150 ? 30 : 24),
        ui.text(item.label, { key: "label", size: 12, color: "text-weak", noWrap: true, truncate: true, help: item.label }),
        ...(change(item, "delta") === null ? [] : [ui.row({ key: "under" }, [change(item, "delta")])]),
        ...(item.trend !== undefined && h >= 120 ? [Charts.spark(item.trend, Math.floor(cell), 32, Charts.hues(isDark())[0])] : []),
      ])));
    },

    chart: (card, w, h) => Charts.draw(card.data, w, h, {
      dark: isDark(), say: say(card.data.unit), short: (value) => {
        const [size, unit] = M.compact(value);
        return plain(size) + unit;
      }, other: t("dashboard.other"),
    }),

    table(card, w, h) {
      const { columns, rows } = card.data;
      const numeric = columns.map((_, i) => rows.length > 0 && rows.every((row) => typeof row[i] === "number" || row[i] === ""));
      // A column is as wide as its longest cell asks, and no narrower than a word.
      const need = columns.map((name, i) => Math.max(5, Math.min(34, Math.max(name.length, ...rows.map((row) => String(row[i]).length)))));
      const all = need.reduce((sum, n) => sum + n, 0);
      const wide = Math.max(w, all * 6.6 + columns.length * 12);
      const line = (cells, key, head) => ui.row({ key, w: wide, h: head ? 26 : 30, gap: 12, align: "center" }, cells.map((cell, i) => ui.box({ key: "c" + String(i), w: Math.floor(((wide - 12 * (columns.length - 1)) * need[i]) / all) }, [
        ui.text(typeof cell === "number" ? plain(cell) : cell, {
          key: "t", size: 12, w: "full", noWrap: true, truncate: true, textAlign: numeric[i] ? "end" : "start",
          color: head ? "text-weak" : "text-base", weight: head ? "medium" : "regular", help: String(cell).length > need[i] ? String(cell) : undefined,
        }),
      ])));
      return ui.box({ key: "body", w, h, scrollX: wide > w + 1 }, [ui.col({ key: "table", w: wide, h }, [
        line(columns, "head", true),
        ui.divider({ key: "rule" }),
        ui.col({ key: "rows", w: wide, h: h - 27, scrollY: true }, rows.length === 0 ? [nothing()] : rows.map((row, i) => line(row, "r" + String(i), false))),
      ])]);
    },

    progress(card, w, h) {
      const hue = Charts.hues(isDark())[0];
      return ui.col({ key: "body", w, h, gap: 12, scrollY: true }, card.data.items.map((item, i) => ui.col({ key: "i" + String(i), w: "full", gap: 5 }, [
        ui.row({ key: "top", w: "full", gap: 8, align: "center" }, [
          ui.text(item.label, { key: "label", size: 12, color: "text-base", grow: 1, minW: 0, noWrap: true, truncate: true }),
          ui.text(item.max === 100 && item.unit === undefined ? plain(item.value) + "%" : plain(item.value) + " / " + say(item.unit)(item.max), { key: "value", size: 12, color: "text-weak", noWrap: true }),
        ]),
        ui.box({ key: "track", w, h: 6, radius: 3, fill: "surface-3" }, [ui.box({ key: "bar", w: Math.max(0, Math.min(1, item.value / item.max)) * w, h: 6, radius: 3, fill: hue })]),
      ])));
    },

    betterui(card, w, h) {
      const drawn = deps.betterui.draw(card, w);
      return ui.box({ key: "body", w, h, scrollY: true }, [drawn ?? ui.col({ key: "off", w: "full", h: "full", center: true, gap: 6 }, [
        ui.text(t(deps.betterui.on() ? "dashboard.betterui.failed" : "dashboard.betterui.off"), { key: "t", size: 12, color: "text-weak", wrap: true, textAlign: "center" }),
      ])]);
    },
  };

  BODY.image = (card, w, h) => {
    const picture = deps.pictures.get(card.data.file);
    return picture.status === "ready"
      ? ui.image({ key: "picture", image: picture.id, w, h, fit: cover(card) ? "cover" : "contain", radius: Paper.on() ? 1 : 6, preview: true, label: card.title })
      : ui.col({ key: "body", w, h, center: true, fill: Paper.on() ? "surface-2" : undefined }, [picture.status === "failed" ? ui.text(t("dashboard.picture.lost"), { key: "t", size: 12, color: "text-weak", wrap: true, textAlign: "center" })
        : ui.box({ key: "turn", w: 16, h: 16, loop: "spin:1.4" }, [ui.icon("refresh", { key: "i", size: 16, color: "text-weaker" })])]);
  };

  BODY.app = (card, w, h) => {
    const note = (key, words, ...more) => ui.row({ key, w, h: 34, gap: 8, pr: 2, align: "center" }, [ui.text(words, { key: "t", size: 12, color: "text-weak", grow: 1, w: 0, minW: 0, noWrap: true, truncate: true, help: words }), ...more]);
    const small = (key, label, onPress) => ui.button({ key, text: label, size: "small", variant: "secondary", onPress });
    const tight = w < 300;
    if (!deps.apps.able()) {
      return ui.col({ key: "body", w, h, center: true }, [ui.text(t("dashboard.app.off"), { key: "t", size: 12, color: "text-weak", wrap: true, textAlign: "center" })]);
    }
    const page = deps.apps.get(card);
    const errors = deps.apps.errors(card.id);
    const above = deps.apps.allowed(card) ? null : note("allow", t("dashboard.app.asks", { hosts: card.data.hosts.join(", ") }), small("yes", t("dashboard.app.allow"), () => commit((now) => M.patch(now, card.id, { allowed: card.data.hosts }))));
    const below = errors.length === 0 ? null : note("errors", t("dashboard.app.error", { error: errors[0] }), tight ? tool("fix", "wrench", t("dashboard.app.fix"), () => deps.fix(card.id, errors)) : small("fix", t("dashboard.app.fix"), () => deps.fix(card.id, errors)));
    const room = h - (above === null ? 0 : 34) - (below === null ? 0 : 34);
    return ui.col({ key: "body", w, h }, [
      above,
      page.failed ? ui.col({ key: "failed", w, h: room, center: true, gap: 8 }, [ui.text(t("dashboard.app.failed"), { key: "t", size: 12, color: "text-weak", wrap: true, textAlign: "center" }), small("again", t("dashboard.app.reload"), () => deps.apps.reload(card.id))])
        : page.embed === null ? ui.col({ key: "wait", w, h: room, center: true }, [ui.box({ key: "turn", w: 16, h: 16, loop: "spin:1.4" }, [ui.icon("refresh", { key: "i", size: 16, color: "text-weaker" })])])
          : ui.embed({ key: "page:" + page.embed, embed: page.embed, w, h: room, radius: 6, label: card.title }),
      below,
    ].filter((node) => node !== null));
  };

  Object.assign(BODY, createCards({ t, isDark, edit: (change) => commit(change), open: deps.open, press: deps.press, pressed: deps.justPressed, pick,
    lifted: (id) => (lifted?.id === id ? lifted : null),
    lift: (what) => {
      lifted = what;
      redraw();
    },
    twice, writing: (id, index) => writing?.id === id && writing.index === index, write, lineField, writeText, textField, onPaper: () => Paper.on(),
    ground, say, date: deps.date, day: deps.day, change, nothing }));

  /** The line in the field, new or being changed, goes to its card. Without words nothing changes. */
  function keepLine() {
    const { id, index, was } = writing ?? {};
    if (typeof index === "string" || id === undefined) {
      return false;
    }
    const words = line.Text().trim();
    if (words === "" || words === was) {
      return false;
    }
    commit((doc) => M.byHand(doc, id, doc.cards.find((card) => card.id === id)?.type, (data) => (index === null ? M.addLine(data, words) : M.reword(data, index, was, words)), Date.now()));
    return true;
  }

  function stopWriting() {
    writing = null;
    redraw();
  }

  /** Opens the field on a line of a list or a to-do; `index` null is a new one. What was being written elsewhere is kept. */
  function write(id, index, text) {
    keepLine();
    line = line ?? Fields.create(deps.ctx, "");
    line.SetText(text);
    writing = { id, index, was: text };
    redraw();
    deps.focus(pre + "dash-line");
  }

  /** Enter keeps the line. After a new one it waits for the next; an empty one ends. */
  function lineField(card) {
    const fresh = writing.index === null;
    return ui.row({ key: "row", w: "full", gap: 4, align: "center" }, [
      ui.box({ key: "box", grow: 1, w: 0, minW: 0 }, [ui.field({ key: pre + "dash-line", editor: line, w: "full", placeholder: fresh ? t(card.type === "todo" ? "dashboard.todo.new" : "dashboard.line.new") : undefined, onSubmit: () => {
        if (keepLine() && fresh) {
          line.SetText("");
          deps.focus(pre + "dash-line");
        } else {
          stopWriting();
        }
      } })]),
      tool("done", "xmark-small", t("dashboard.cancel"), stopWriting),
    ]);
  }

  function writeText(card) {
    keepLine();
    long = long ?? Fields.create(deps.ctx, "");
    long.SetText(card.data.markdown);
    writing = { id: card.id, index: "text" };
    redraw();
    deps.focus(pre + "dash-text");
  }

  function textField(card, w, h) {
    const save = () => {
      const words = long.Text();
      writing = null;
      commit((doc) => M.byHand(doc, card.id, "text", (data) => (words === data.markdown ? data : { ...data, markdown: words.slice(0, M.MAX_TEXT) }), Date.now()));
      redraw();
    };
    return ui.col({ key: "body", w, h, gap: 6 }, [
      ui.box({ key: "hit", w: "full", grow: 1, h: 0, minH: 0, cursor: "text", onPress: () => deps.focus(pre + "dash-text") }, [ui.field({ key: pre + "dash-text", editor: long, multiline: true, w: "full", h: Math.max(30, h - 32), onSubmit: save })]),
      ui.row({ key: "do", w: "full", gap: 6, justify: "end" }, [
        ui.button({ key: "no", text: t("dashboard.cancel"), size: "small", variant: "ghost", onPress: stopWriting }),
        ui.button({ key: "yes", text: t("dashboard.save"), size: "small", variant: "primary", onPress: save }),
      ]),
    ]);
  }

  async function pick(anchorKey, items, then) {
    const picked = await deps.menu({ anchorKey, minWidth: 160, items });
    if (typeof picked === "string") {
      then(picked);
    }
  }

  // A page with a countdown, or with data that gets old, moves on by itself.
  let clock = false;
  function tick(cards) {
    if (clock || !cards.some((card) => card.type === "countdown" || card.fresh !== undefined)) {
      return;
    }
    clock = true;
    task.delay(30, () => {
      clock = false;
      if (!deps.disposed()) {
        redraw();
      }
    });
  }

  function nothing() {
    return ui.text(t("dashboard.nothing"), { key: "none", size: 12, color: "text-weaker", py: 6 });
  }

  // ---------------------------------------------------------------- moving and resizing

  function commit(change) {
    deps.edit((doc) => change(doc));
  }

  /** Out with the pin: the note is loose where it was, and the user takes it from there. */
  const loosen = (doc, id) => (grid.at[id] === undefined ? doc : Note.put(settle(doc, id), id, grid.at[id], grid.cols, frame.width));

  /** The other loose notes of the page, where they are now: moving one must not move them. */
  const settle = (doc, id) => cardsOf(doc, tab).reduce((next, card) => (card.id === id || !Note.free(card) || Note.placed(card) || grid.at[card.id] === undefined ? next
    : Note.change(next, card.id, { at: { [grid.cols]: Note.keep(grid.at[card.id], frame.width) } })), doc);

  /** In with the pin: it takes the place on the grid nearest to where it lies, and stays there. */
  function pin(doc, id) {
    const at = grid.at[id];
    const next = Note.change(doc, id, { free: undefined, at: undefined });
    const index = at === undefined ? null : M.indexAt(laid(cardsOf(next, tab)), id, at.left / (grid.cell + M.GAP), at.top / (M.ROW + M.GAP), grid.cols);
    return index === null ? next : M.patch({ ...next, cards: M.place(next.cards, id, index, onGrid) }, id, { arranged: true });
  }

  function drag(id, mode, event) {
    const at = grid.at[id];
    if (event.phase === "down") {
      if (at !== undefined) {
        held = { id, mode, ox: at.left, oy: at.top, left: at.left, top: at.top, w: at.width, h: at.height, ow: at.width, oh: at.height, index: null, turn: Note.turn(deps.doc().cards.find((card) => card.id === id) ?? { id, w: 4 }), sway: 0, x: 0, spanW: at.w, spanH: at.h, moved: false };
      }
      return;
    }
    if (held === null || held.id !== id) {
      return;
    }
    const dx = event.dx ?? 0;
    const dy = event.dy ?? 0;
    const note = deps.doc().cards.some((card) => card.id === id && Note.free(card));
    if (!held.moved && Math.abs(dx) + Math.abs(dy) < 4) {
      if (event.phase === "up") {
        held = null;
        if (note) {
          commit((now) => Note.change(now, id, { z: Note.top(now.cards) })); // a press brings it to the front
        }
      }
      return;
    }
    held.moved = true;
    const stepX = grid.cell + M.GAP;
    const stepY = M.ROW + M.GAP;
    const doc = deps.doc();
    if (note && mode === "turn") {
      held.angle = Note.swing(held.turn, held.w, held.h, dx, dy);
    } else if (note && mode === "move") {
      // It hangs from the hand: it swings against the way it goes.
      held.sway = Math.max(-7, Math.min(7, held.sway * 0.7 + (dx - held.x) * 0.22));
      held.x = dx;
      held.left = Math.max(0, Math.min(frame.width - held.w, held.ox + dx));
      held.top = Math.max(0, held.oy + dy);
    } else if (mode === "move") {
      held.left = held.ox + dx;
      held.top = held.oy + dy;
      const cell = [Math.round(held.left / stepX), Math.round(held.top / stepY)].join(":");
      if (cell !== held.cell) {
        held.cell = cell;
        held.index = M.indexAt(laid(cardsOf(doc, tab)), id, held.left / stepX, held.top / stepY, grid.cols);
      }
    } else {
      held.w = Math.max(stepX - M.GAP, held.ow + dx);
      held.h = Math.max(M.MIN.h * stepY - M.GAP, held.oh + dy);
      held.spanW = Math.max(M.span(M.MIN.w, grid.cols), Math.min(grid.cols, Math.round((held.w + M.GAP) / stepX)));
      held.spanH = Math.max(M.MIN.h, Math.min(M.MAX_H, Math.round((held.h + M.GAP) / stepY)));
    }
    if (event.phase === "up") {
      const last = held;
      held = null;
      if (event.cancelled !== true) {
        commit((now) => {
          if (note) {
            const card = now.cards.find((item) => item.id === id);
            if (card === undefined) {
              return now;
            }
            if (last.mode === "turn") {
              return Note.change(now, id, { turn: last.angle, z: Note.top(now.cards) });
            }
            if (last.mode === "move") {
              return Note.put(settle(now, id), id, { left: last.left, top: last.top, width: last.w }, grid.cols, frame.width);
            }
            const w = last.spanW === M.span(card.w, grid.cols) ? card.w : M.unspan(last.spanW, grid.cols);
            return Note.put(M.patch(settle(now, id), id, { w, h: last.spanH, arranged: true }), id, { left: last.left, top: last.top, width: last.spanW * stepX - M.GAP }, grid.cols, frame.width);
          }
          if (last.mode === "move") {
            return last.index === null ? now : M.patch({ ...now, cards: M.place(now.cards, id, last.index, onGrid) }, id, { arranged: true });
          }
          const card = now.cards.find((item) => item.id === id);
          // A width the user did not change on a narrow page is not rounded to what that page can show.
          return card === undefined ? now : M.patch(now, id, { w: last.spanW === M.span(card.w, grid.cols) ? card.w : M.unspan(last.spanW, grid.cols), h: last.spanH, arranged: true });
        });
      }
    }
    redraw();
  }

  async function menu(id) {
    const doc = deps.doc();
    const card = doc.cards.find((item) => item.id === id);
    if (card === undefined) {
      return;
    }
    const keeper = deps.keeper(card);
    const flat = who === ALL;
    const place = M.fridge(card);
    // The other Fridge it can be in: General, or its bot's when it is there.
    const to = deps.bots().length === 0 ? undefined : place !== GENERAL ? GENERAL : deps.botOf(card)?.id;
    const peers = laid(cardsOf(doc, card.tab));
    const at = peers.indexOf(card);
    const versions = deps.versions(id);
    const picked = await deps.menu({
      anchorKey: pre + "dash-menu:" + id,
      minWidth: 190,
      items: [
        ...Object.entries(M.SIZES).map(([name, [w, h]]) => ({ id: "size:" + name, title: t("dashboard.size." + name), checked: card.w === w && card.h === h })),
        { kind: "separator" },
        ...(flat ? [] : [{ id: "note", title: t("dashboard.note.style"), checked: Note.is(card) }]),
        ...(!Note.is(card) || flat ? [] : [{ id: "pin", title: t("dashboard.note.pinned"), checked: !Note.free(card) }]),
        ...(!Note.is(card) || Note.fixed(card) || flat ? [] : [
          { id: "paper", title: t("dashboard.note.paper"), children: Object.keys(Note.PAPERS).map((name) => ({ id: "paper:" + name, title: t("dashboard.note.paper." + name), checked: Note.paper(card) === name })) },
          ...(Note.free(card) ? [{ id: "turn", title: t("dashboard.note.straight"), checked: Note.turn(card) === 0 }] : []),
        ]),
        ...(card.type !== "image" ? [] : [{ id: "fit", title: t("dashboard.picture.whole"), checked: !cover(card) }]),
        ...(Note.free(card) || flat ? [] : [{ id: "place", title: t("dashboard.place"), children: [
          { id: "place:0", title: t("dashboard.place.first"), enabled: at > 0 },
          { id: "place:" + String(at - 1), title: t("dashboard.place.before"), enabled: at > 0 },
          { id: "place:" + String(at + 1), title: t("dashboard.place.after"), enabled: at < peers.length - 1 },
        ] }]),
        { id: "tab", title: t("dashboard.moveTo"), children: [
          { id: "tab:", title: homeName(doc, place), checked: card.tab === "" },
          ...tabsOf(doc, place).map((item) => ({ id: "tab:" + item.id, title: item.name, checked: card.tab === item.id })),
          { kind: "separator" },
          { id: "newtab", title: t("dashboard.newTab"), icon: "plus" },
        ] },
        ...(to === undefined ? [] : [{ id: "fridge:" + to, title: to === GENERAL ? t("dashboard.moveToGeneral") : t("dashboard.moveToFridge", { name: deps.botOf(card).name }), icon: "fridge" }]),
        { id: "name", title: t("dashboard.renameTab"), icon: "edit" },
        ...(versions.length === 0 ? [] : [{ id: "past", title: t("dashboard.past.title"), children: versions.map((item, i) => ({ id: "past:" + String(i), title: deps.when(item.at), detail: item.by })) }]),
        ...((card.type === "todo" || card.type === "list") && card.data.items.some((item) => item.done) ? [{ id: "clear", title: t("dashboard.todo.clear") }] : []),
        ...(Object.values(deps.history(id)).some((points) => points.length > 1) ? [{ id: "history", title: t("dashboard.history") }] : []),
        ...(card.update === undefined ? [] : [{ id: "code", title: t(card.approved === true ? "dashboard.code.see" : "dashboard.code.review"), icon: "code", detail: card.approved === true && card.update.every !== undefined ? t("dashboard.code.every", { every: deps.every(card.update.every) }) : undefined }]),
        ...(!deps.code.ready(card) ? [] : [{ id: "run", title: t("dashboard.code.now"), icon: "refresh" }]),
        ...(card.type !== "app" ? [] : [{ id: "reload", title: t("dashboard.app.reload"), icon: "refresh" }]),
        ...((card.allowed ?? []).length === 0 ? [] : [{ id: "cut", title: t("dashboard.app.cut"), detail: card.allowed.join(", ") }]),
        ...(keeper === null ? [] : [{ id: "ask", title: t("dashboard.ask", { name: keeper.name }), icon: "refresh" }]),
        { id: "remove", title: t("dashboard.remove"), icon: "trash", danger: true },
      ],
    });
    if (typeof picked !== "string") {
      return;
    }
    const [what, value] = [picked.split(":")[0], picked.slice(picked.indexOf(":") + 1)];
    if (what === "size") {
      commit((now) => M.patch(now, id, { w: M.SIZES[value][0], h: M.SIZES[value][1], arranged: true }));
    } else if (what === "place") {
      commit((now) => M.patch({ ...now, cards: M.place(now.cards, id, Number(value), onGrid) }, id, { arranged: true }));
    } else if (what === "note") {
      commit((now) => (Note.is(card) ? Note.back(Note.free(card) ? pin(now, id) : now, [id]) : Note.change(now, id, {})));
    } else if (what === "pin") {
      commit((now) => (Note.free(card) ? pin(now, id) : loosen(now, id)));
    } else if (what === "paper") {
      commit((now) => Note.change(now, id, { paper: value }));
    } else if (what === "turn") {
      commit((now) => Note.change(now, id, { turn: Note.turn(card) === 0 ? 1.5 : 0 }));
    } else if (what === "fit") {
      commit((now) => M.byHand(now, id, "image", (data) => ({ ...data, fit: cover(card) ? "contain" : "cover" }), Date.now(), false));
    } else if (what === "tab") {
      commit((now) => M.patch(now, id, { tab: value, arranged: true }));
    } else if (what === "fridge") {
      commit((now) => M.patch(now, id, { in: value, tab: "", arranged: true }));
    } else if (what === "name") {
      startNaming({ title: id }, card.title);
    } else if (what === "past") {
      deps.restore(versions[Number(value)]);
    } else if (what === "clear") {
      commit((now) => M.byHand(now, id, card.type, M.clearDone, Date.now()));
    } else if (what === "newtab") {
      startNaming({ card: id, place }, "");
    } else if (what === "reload") {
      deps.apps.reload(id);
    } else if (what === "cut") {
      commit((now) => M.patch(now, id, { allowed: undefined }));
    } else if (what === "history") {
      deps.showHistory(id);
    } else if (what === "code") {
      deps.review(id);
    } else if (what === "run") {
      deps.code.run(id);
    } else if (what === "ask") {
      deps.askBot(id);
    } else if (what === "remove") {
      deps.remove(id);
    }
  }

  // ---------------------------------------------------------------- tabs

  function startNaming(what, text) {
    if (field === null) {
      field = Fields.create(deps.ctx, "");
    }
    field.SetText(text);
    naming = what;
    redraw();
    deps.focus(pre + "dash-name");
  }

  function finishNaming() {
    const name = field.Text().trim();
    const what = naming;
    naming = null;
    if (name !== "" && what !== null) {
      commit((doc) => {
        if (what.title !== undefined) {
          return M.patch(doc, what.title, { title: name.slice(0, 80), named: true });
        }
        if (what.id === "") {
          return M.nameHome(doc, what.place, name.slice(0, 32));
        }
        if (what.id !== undefined) {
          return { ...doc, tabs: doc.tabs.map((item) => (item.id === what.id ? { ...item, name: name.slice(0, 32) } : item)) };
        }
        const [next, id] = M.tab(doc, name, what.place);
        tab = who === what.place ? id : tab;
        return what.card === undefined ? next : M.patch(next, what.card, { tab: id, arranged: true });
      });
    }
    redraw();
  }

  /** What can be done with the page on screen: its tab, and the cards that were removed. */
  async function pageMenu(id) {
    const gone = deps.removed().slice(0, 20);
    const doc = deps.doc();
    const now = doc.tabs.find((item) => item.id === id);
    const shown = tabsOf(doc);
    const at = shown.indexOf(now);
    const here = deps.project();
    const away = doc.tabs.filter((item) => M.tabOwner(item) === who && !shown.includes(item) && item.project !== undefined && item.project.id !== here?.id);
    const only = now?.project ?? here;
    const cards = cardsOf(doc, id);
    const picked = await deps.menu({ anchorKey: pre + "dash-tab-menu", items: [
      { id: "new", title: t("dashboard.note.new") },
      { id: "paste", title: t("dashboard.picture.paste") },
      { id: "file", title: t("dashboard.picture.file") },
      ...(cards.every(Note.is) ? [] : [{ id: "peel", title: t("dashboard.note.all") }]),
      ...(cards.some(Note.is) ? [{ id: "back", title: t("dashboard.note.none") }] : []),
      { kind: "separator" },
      ...(strip(doc).length < 2 ? [] : [{ id: "rename", title: t("dashboard.renameTab"), icon: "edit" }]),
      ...(at > 0 ? [{ id: "move:-1", title: t("dashboard.tab.before") }] : []),
      ...(at >= 0 && at < shown.length - 1 ? [{ id: "move:1", title: t("dashboard.tab.after") }] : []),
      ...(now === undefined || only === null ? [] : [{ id: "project", title: t("dashboard.tab.project", { name: only.name }), checked: now.project !== undefined }]),
      ...(now === undefined || deps.sidebar !== true ? [] : [{ id: "quiet", title: t("dashboard.tab.sidebar"), checked: now.quiet !== true }]),
      ...(away.length === 0 ? [] : [{ id: "away", title: t("dashboard.tab.away"), children: away.map((item) => ({ id: "away:" + item.id, title: item.name, detail: item.project.name })) }]),
      ...(gone.length === 0 ? [] : [{ id: "gone", title: t("dashboard.gone"), children: gone.map((item, i) => ({ id: "gone:" + String(i), title: item.card.title, detail: deps.when(item.at) + " · " + item.by })) }]),
      ...(together === null ? [] : [{ id: "together", title: t("dashboard.together") }]),
      ...(id === "" || strip(doc).length < 2 ? [] : [{ id: "delete", title: t("dashboard.deleteTab"), icon: "trash", danger: true, detail: t("dashboard.deleteTab.detail") }]),
    ] });
    if (picked === "paste" || picked === "file") {
      deps.addPicture(picked, tab, who);
    } else if (picked === "together") {
      together();
    } else if (picked === "new") {
      commit((next) => {
        const [written, card] = M.write(next, { type: "todo", title: t("dashboard.note.new"), w: 4, h: 5, tab: now?.name, data: { items: [] } }, { main: true, bots: [], in: who }, Date.now());
        const cols = M.columns(frame.width);
        const wide = M.span(4, cols) * ((frame.width + M.GAP) / cols) - M.GAP;
        return Note.put(written, card.id, { left: (frame.width - wide) / 2, top: 24, width: wide }, cols, frame.width);
      });
    } else if (picked === "peel") {
      commit((next) => cards.reduce((made, card) => (Note.is(card) ? made : Note.change(made, card.id, {})), next));
    } else if (picked === "back") {
      commit((next) => Note.back(next, cards.map((card) => card.id)));
    } else if (picked === "rename") {
      startNaming({ id, place: who }, now?.name ?? homeName(doc));
    } else if (picked === "delete") {
      tab = "";
      commit((doc) => M.removeTab(doc, id));
      redraw();
    } else if (picked === "project") {
      visiting = id; // it stays on screen, also when it is of another project
      commit((next) => M.patchTab(next, id, { project: now.project === undefined ? here : undefined }));
    } else if (picked === "quiet") {
      commit((next) => M.patchTab(next, id, { quiet: now.quiet === true ? undefined : true }));
    } else if (typeof picked === "string" && picked.startsWith("move:")) {
      commit((next) => M.moveTab(next, id, Number(picked.slice(5)), shown));
    } else if (typeof picked === "string" && picked.startsWith("away:")) {
      show(picked.slice(5));
    } else if (typeof picked === "string" && picked.startsWith("gone:")) {
      deps.restore(gone[Number(picked.slice(5))]);
    }
  }

  const tool = (key, icon, label, onPress, more) => ui.iconButton({ key, icon, label, help: label, variant: "ghost-muted", size: "small", onPress, ...more });

  /** The tabs of the page: this Fridge's, and the other half's when it is General. */
  function strip(doc) {
    const own = [...(homeOf(doc) ? [{ id: HOME, name: homeName(doc), count: cardsOf(doc, "").length }] : []), ...tabsOf(doc).map((item) => ({ id: item.id, name: item.name, count: cardsOf(doc, item.id).length }))];
    const others = beside.map((item) => ({ ...item, id: "@:" + item.id }));
    return deps.pre === undefined ? [...others, ...own] : [...own, ...others]; // the user's own boards always go first
  }

  /** A new tab. In General it is one of the user's own boards when there is where to keep it. */
  function addTab() {
    const mine = own || who !== GENERAL ? null : deps.mine?.() ?? null;
    if (mine !== null) {
      side = "mine";
      mine.add();
      redraw();
      return;
    }
    who = who === ALL ? GENERAL : who;
    startNaming({ place: who }, "");
  }

  function top(doc, width) {
    const tabs = strip(doc);
    if (frame.full !== null && width < frame.full - 120) {
      frame.full = null;
    }
    const bar = naming !== null && naming.title === undefined
      ? ui.row({ key: "naming", grow: 1, w: 0, gap: 6, align: "center" }, [
        ui.box({ key: "box", w: Math.min(220, width - 130) }, [ui.field({ key: pre + "dash-name", editor: field, w: "full", placeholder: t("dashboard.tabName"), onSubmit: finishNaming })]),
        ui.button({ key: "ok", text: t("dashboard.save"), size: "small", variant: "secondary", onPress: finishNaming }),
        tool("no", "xmark-small", t("dashboard.cancel"), () => {
          naming = null;
          redraw();
        }),
      ])
      : who === ALL ? ui.row({ key: "all-bots", grow: 1, w: 0, gap: 4, align: "center" }, [
        ui.text(t("dashboard.together"), { key: "t", size: 12, weight: "medium", color: "text-base", noWrap: true, truncate: true }),
        tool("back", "xmark-small", t("dashboard.cancel"), () => look(GENERAL)),
      ])
      : ui.row({ key: "strip", grow: 1, w: 0, gap: 4, align: "center" }, [
        // One alone needs no name: it is the whole Fridge.
        ...(tabs.length < 2 ? [] : [ui.box({ key: "tabs", shrink: true, minW: 0, scrollX: true }, [ui.tabs({
          key: "t", size: "small", value: tab === "" ? HOME : tab,
          items: tabs.map((item) => ({ id: item.id, label: item.name, badge: String(item.count) })),
          onChange: (event) => {
            const other = tabs.find((item) => item.id === event.value && item.press !== undefined);
            if (other !== undefined) {
              other.press();
              return;
            }
            tab = isHome(event.value) ? "" : event.value;
            chosen = true;
            redraw();
          },
        })])]),
        tool(pre + "dash-tab-menu", "outline-dots", t("dashboard.tabOptions"), () => pageMenu(tab), { menuTrigger: true }),
        tool("add", "plus", t("dashboard.newTab"), addTab),
      ]);
    const old = deps.askable(who === ALL ? doc.cards : cardsOf(doc, tab));
    const waiting = old.filter((card) => deps.asking(card)).length;
    return ui.row({ key: "top", w: "full", h: 32, gap: 8, align: "center" }, [
      bar,
      ...(old.length === 0 ? [] : [waiting === old.length
        ? ui.box({ key: "waiting", w: 24, h: 24, center: true, help: t("dashboard.asking") }, [ui.box({ key: "turn", w: 14, h: 14, loop: "spin:1.4" }, [ui.icon("refresh", { key: "i", size: 14, color: "accent" })])])
        : tool("all", "refresh", t("dashboard.askAll", { count: old.length - waiting }), () => deps.askAll(old.map((card) => card.id)))]),
      own ? tool("full", "outline-maximize", t("dashboard.big"), () => deps.big(who)) : tool("full", frame.full === null ? "outline-maximize" : "split", t(frame.full === null ? "dashboard.full" : "dashboard.split"), () => {
        const wanted = frame.full === null;
        if (deps.command(wanted ? "panel.full" : "panel.split")) {
          frame.full = wanted ? width : null;
          redraw();
        }
      }),
    ]);
  }

  // ---------------------------------------------------------------- whose cards

  /** Opens one of General's tabs, also one of another project. */
  function show(id) {
    who = GENERAL;
    picked = true;
    tab = id;
    chosen = true;
    visiting = id;
    redraw();
  }

  function look(id) {
    who = id;
    picked = true;
    side = "";
    const doc = deps.doc();
    // One whose cards are all in other tabs opens on the first of them.
    if (!tabsOf(doc).some((item) => item.id === tab) || cardsOf(doc, tab).length === 0) {
      tab = ["", ...tabsOf(doc).map((item) => item.id)].find((item) => cardsOf(doc, item).length > 0) ?? "";
    }
    redraw();
  }

  const small = (bot) => deps.face(bot);

  /** General, then each bot. Without bots there is nothing to choose. */
  function people(view, doc, width) {
    const all = deps.bots();
    const mine = deps.mine?.() ?? null;
    if (all.length === 0) {
      return null;
    }
    const general = t("dashboard.home");
    const count = {};
    for (const card of doc.cards) {
      const id = M.fridge(card);
      count[id] = (count[id] ?? 0) + 1;
    }
    const shared = (count[GENERAL] ?? 0) + (mine?.count() ?? 0);
    // Those that fit, and the rest in a menu. When not all do, the ones with cards go first.
    const wide = (bot) => 16 + 24 + Math.min(NAME, bot.name.length * 7) + (count[bot.id] === undefined ? 0 : 8 + String(count[bot.id]).length * 7) + 2;
    let room = width - 60 - general.length * 7;
    let shown = all;
    if (all.reduce((sum, bot) => sum + wide(bot), 0) > room) {
      const order = [...all.filter((bot) => count[bot.id] !== undefined), ...all.filter((bot) => count[bot.id] === undefined)];
      const chosen = all.find((bot) => bot.id === who);
      room -= 60 + (chosen === undefined ? 0 : wide(chosen));
      let full = false;
      shown = order.filter((bot) => {
        if (bot === chosen) {
          return true;
        }
        full = full || wide(bot) > room;
        room -= full ? 0 : wide(bot);
        return !full;
      });
    }
    const out = all.filter((bot) => !shown.includes(bot));
    const version = [who, deps.look(), shared, shown.length, ...all.map((bot) => [bot.id, bot.name, bot.avatarId, bot.material, bot.color, count[bot.id] ?? 0].join(","))].join("|");
    const chip = (id, name, face, n) => ui.row({
      key: "p:" + id, h: 28, px: 8, gap: 6, radius: 8, align: "center", shrink: false, role: "tab", selected: who === id, focusable: true, label: name,
      fill: who === id ? "surface-2" : undefined, border: who === id ? "border-base" : undefined, hover: "surface-hover", onPress: () => look(id),
    }, [
      ...(face === null ? [] : [face]),
      ui.text(name, { key: "n", size: 12, weight: who === id ? "medium" : "regular", color: who === id ? "text-strong" : n === 0 ? "text-weak" : "text-base", noWrap: true, truncate: true, maxW: NAME }),
      ...(n === 0 ? [] : [ui.text(String(n), { key: "c", size: 11, color: "text-weak" })]),
    ]);
    return deps.memo(view, "dash:people", version, () => ui.row({ key: "people", w: "full", gap: 2, align: "center", clip: true, role: "group", label: t("dashboard.whose") }, [
      chip(GENERAL, general, ui.icon("fridge", { key: "i", size: 14, color: who === GENERAL ? "text-strong" : "text-weak" }), shared),
      ...shown.map((bot) => chip(bot.id, bot.name, small(bot), count[bot.id] ?? 0)),
      ...(out.length === 0 ? [] : [ui.button({ key: "dash-people", text: "+" + String(out.length), help: t("dashboard.moreBots"), size: "small", variant: "ghost", menuTrigger: true, onPress: async () => {
        const entry = (bot) => ({ id: bot.id, title: bot.name, detail: count[bot.id] === undefined ? undefined : String(count[bot.id]) });
        const byName = (list) => list.sort((a, b) => (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1)).map(entry);
        const [busy, idle] = [byName(out.filter((bot) => count[bot.id] !== undefined)), byName(out.filter((bot) => count[bot.id] === undefined))];
        const picked = await deps.menu({ anchorKey: "dash-people", align: "end", minWidth: 180, items: [...busy, ...(busy.length > 0 && idle.length > 0 ? [{ kind: "separator" }] : []), ...idle] });
        if (typeof picked === "string") {
          look(picked);
        }
      } })]),
    ]));
  }

  // ---------------------------------------------------------------- the page

  function face(card) {
    const bot = deps.botOf(card);
    if (deps.face === undefined) {
      return null; // without bots there is nobody to tell apart
    }
    if (bot === null) {
      return ui.icon("prompt", { key: "who", size: 14, color: "text-weaker" });
    }
    return small(bot);
  }

  /** 5400000 as "1 h": the largest unit that says it. */
  function agoOf(ms) {
    const minutes = Math.max(1, Math.floor(ms / 60000));
    return minutes < 60 ? t("dashboard.age.m", { n: minutes }) : minutes < 1440 ? t("dashboard.age.h", { n: Math.floor(minutes / 60) }) : t("dashboard.age.d", { n: Math.floor(minutes / 1440) });
  }

  function cardNode(view, card, width, height, sheet = null) {
    const id = card.id;
    const asking = deps.asking(card);
    const keeper = deps.keeper(card);
    const w = Math.floor(width - PAD * 2);
    const live = card.type === "countdown" ? Math.floor(Date.now() / 60000) : card.type === "calendar" ? Math.floor(Date.now() / 3600000) : card.type === "todo" || card.type === "list" ? [card.data.items.map((item) => (item.done ? 1 : 0)).join(""), card.touched ?? 0, writing?.id === id ? String(writing.index) + "+" + String(line.Version()) : ""].join(":")
      : card.type === "text" ? [card.touched ?? 0, writing?.id === id ? "+" + String(long.Version()) : ""].join(":")
      : card.type === "board" ? [card.touched ?? 0, lifted?.id === id ? lifted.to : ""].join(":") : card.type === "buttons" ? card.data.items.map((_, i) => (deps.justPressed(id, i) ? 1 : 0)).join("") : "";
    // A card that updates itself: what it waits for, or what went wrong. A low card says it with an icon in its title.
    const wants = card.update !== undefined && card.approved !== true;
    const wrong = deps.code.ready(card) && !asking ? deps.code.error(id) : null;
    const notice = wants ? { text: t("dashboard.code.wants"), label: t("dashboard.code.review"), icon: "refresh", color: "accent", press: () => deps.review(id) }
      : wrong === null ? null : wrong.node ? { text: t("dashboard.code.node", { error: wrong.text }), label: t("dashboard.code.retry"), icon: "warning", color: "status-warning", press: () => deps.code.run(id) }
        : { text: t("dashboard.code.failed", { error: wrong.text }), label: t("dashboard.app.fix"), icon: "warning", color: "status-warning", press: () => deps.fixCode(id) };
    const strip = notice !== null && height >= 200 && width >= 240;
    const h = Math.floor(height - PAD * 2 - HEAD) - (strip ? STRIP : 0);
    const failed = !asking && deps.failed(card);
    const stale = M.stale(card, Date.now());
    const age = stale ? agoOf(Date.now() - card.updated) : "";
    const renaming = naming?.title === id;
    const flat = who === ALL; // only to look at: each card is arranged in its own Fridge
    const version = [flat ? 1 : 0, live, renaming ? "name" + String(field.Version()) : "", wants ? 1 : 0, wrong === null ? "" : wrong.text, card.approved === true ? card.update.every ?? 0 : "", card.updated, card.title, card.type, w, h, asking ? 1 : failed ? 2 : 0, age, card.how ?? "", deps.nameOf(card), keeper?.name ?? "", deps.look(), sheet ?? "", Note.free(card) ? 1 : 0, card.type === "image" ? deps.pictures.version(card.data.file) + String(card.data.fit) : "", card.type === "betterui" ? deps.betterui.version(card) : card.type === "app" ? deps.apps.version(card) : ""].join("|");
    return deps.memo(view, pre + "dash:" + id, version, () => Paper.ink(sheet !== null && sheet !== "theme", () => {
      const about = card.title + "\n" + t("dashboard.updated", { when: deps.when(card.updated), name: deps.nameOf(card) }) + (card.how ? "\n" + t("dashboard.source", { how: card.how }) : "") + (deps.code.ready(card) && card.update.every !== undefined ? "\n" + t("dashboard.code.every", { every: deps.every(card.update.every) }) : "");
      const move = (event) => drag(id, "move", event);
      const paper = sheet === "theme" ? null : sheet;
      const stuck = flat || (sheet !== null && !Note.free(card)); // pinned: nothing drags it
      const skin = paper === null ? { radius: 12, fill: deps.isDark() ? "surface-1" : "bg-base", border: sheet === null ? "border-weak" : "border-base", clip: 12 } : { radius: 4, fill: Note.PAPERS[paper], clip: 4, onDrag: stuck ? undefined : move };
      const photo = paper !== null && card.type === "image";
      const hidden = [
        tool(pre + "dash-menu:" + id, "outline-dots", t("dashboard.options"), () => menu(id), { menuTrigger: true }),
        asking || failed ? null : deps.code.ready(card) ? tool("ask", "refresh", t("dashboard.code.now"), () => deps.code.run(id))
          : keeper === null ? null : tool("ask", "refresh", t("dashboard.ask", { name: keeper.name }), () => deps.ask(id)),
      ].filter((node) => node !== null);
      const state = asking
        ? ui.box({ key: "asking", w: 20, h: 20, center: true, help: t("dashboard.asking") }, [ui.box({ key: "turn", w: 14, h: 14, loop: "spin:1.4" }, [ui.icon("refresh", { key: "i", size: 14, color: "accent" })])])
        : failed ? ui.box({ key: "failed", w: 20, h: 20, center: true, radius: 5, hover: "surface-hover", role: "button", focusable: true, label: t("dashboard.missed", { name: keeper?.name ?? "" }), help: t("dashboard.missed", { name: keeper?.name ?? "" }), onPress: () => deps.ask(id) }, [ui.icon("refresh", { key: "i", size: 14, color: "status-warning" })]) : null;
      // Those that only show under the pointer lie over the end of the title instead of keeping room from it.
      const order = (nodes) => (photo ? [nodes[2], nodes[0]] : nodes); // the caption of a photo goes under it
      return ui.box({ key: "in", w: "full", h: "full", hoverGroup: true, ...skin }, [
        ui.col({ key: "col", w: "full", h: "full", pad: PAD, gap: photo ? 8 : undefined }, order([
          ui.row({ key: "head", w: "full", h: HEAD, pb: 8, gap: 7, align: "center" }, [
            face(card),
            renaming ? ui.box({ key: "rename", grow: 1, w: 0, minW: 0, h: "full" }, [ui.row({ key: "row", pin: { left: 0, top: -7 }, w: "full", gap: 4, align: "center" }, [
              ui.box({ key: "box", grow: 1, w: 0, minW: 0 }, [ui.field({ key: pre + "dash-name", editor: field, w: "full", placeholder: t("dashboard.cardName"), onSubmit: finishNaming })]),
              tool("no", "xmark-small", t("dashboard.cancel"), () => {
                naming = null;
                redraw();
              }),
            ])]) : ui.box({ key: "name", grow: 1, w: 0, minW: 0, h: "full" }, [
              ui.box({ key: "title", w: "full", h: "full", cursor: stuck ? undefined : "grab", onDrag: stuck ? undefined : move, onPress: twice("title:" + id, null, () => startNaming({ title: id }, card.title)), help: about }, [
              ui.text(card.title, { key: "t", size: 13, weight: "semibold", color: "text-strong", noWrap: true, truncate: true }),
            ]),
              ui.row({ key: "tools", pin: { right: 0, top: -3 }, radius: 6, fill: ground(card), align: "center", revealOnHover: true }, hidden),
            ]),
            paper !== null || stuck ? null : ui.box({ key: "grip", w: 18, h: 18, center: true, cursor: "grab", revealOnHover: true, onDrag: move, help: t("dashboard.drag") }, [ui.icon("grip", { key: "i", size: 14, color: "text-weaker" })]),
            stale ? ui.text(age, { key: "age", size: 11, color: "status-warning", noWrap: true, shrink: false, help: t("dashboard.stale", { when: deps.when(card.updated) }) }) : null,
            notice !== null && !strip ? ui.box({ key: "notice", w: 20, h: 20, center: true, shrink: false, radius: 5, hover: "surface-hover", role: "button", focusable: true, label: notice.label, help: notice.text + "\n" + notice.label, onPress: notice.press }, [ui.icon(notice.icon, { key: "i", size: 14, color: notice.color })]) : null,
            state,
            sheet === null || flat ? null : ui.box({ key: "pin", w: 24, h: 24, center: true, shrink: false, radius: 6, hover: "surface-hover", cursor: "pointer", role: "button", focusable: true, label: t(stuck ? "dashboard.note.unpin" : "dashboard.note.pin"), help: t(stuck ? "dashboard.note.unpin" : "dashboard.note.pin"), onPress: () => commit((now) => (stuck ? loosen(now, id) : pin(now, id))) }, [
              ui.icon(stuck ? "pin-filled" : "pin", { key: "i", size: 18, color: stuck ? "accent" : "text-base" }),
            ]),
          ].filter((node) => node !== null)),
          strip ? ui.row({ key: "notice", w, h: STRIP, gap: 8, align: "center" }, [
            ui.icon(notice.icon, { key: "i", size: 14, color: notice.color }),
            ui.text(notice.text, { key: "t", size: 12, color: "text-weak", grow: 1, w: 0, minW: 0, noWrap: true, truncate: true, help: notice.text }),
            ui.button({ key: "do", text: notice.label, size: "small", variant: "secondary", onPress: notice.press }),
          ]) : null,
          ui.box({ key: "content", w, h: photo ? h - 4 : h, clip: true }, [BODY[card.type]?.(card, w, photo ? h - 4 : h) ?? ui.text(t("dashboard.unknown"), { key: "u", size: 12, color: "text-weak", wrap: true })]),
        ].filter((node) => photo || node !== null))),
        flat ? null : ui.box({ key: "corner", pin: { right: 0, bottom: 0 }, w: 20, h: 20, cursor: "nwse-resize", revealOnHover: true, help: t("dashboard.resize"), onDrag: (event) => drag(id, "size", event) }, [
          ui.canvas({ key: "c", w: 20, h: 20, viewBox: [20, 20], shapes: [{ kind: "polyline", points: [[14, 8], [14, 14], [8, 14]], color: "text-weaker", width: 1.5, cap: "round", join: "round" }] }),
        ]),
        sheet === null || stuck || Note.fixed(card) ? null : ui.box({ key: "turner", pin: { left: 0, bottom: 0 }, w: 36, h: 36, cursor: "grab", revealOnHover: true, help: t("dashboard.note.turn"), onPress: twice("turn:" + id, null, () => commit((now) => Note.change(now, id, { turn: 0 }))), onDrag: (event) => drag(id, "turn", event) }, [ui.box({ key: "mark", pin: { left: 3, bottom: 3 }, w: 22, h: 22 }, [ui.canvas({ key: "c", w: 22, h: 22, viewBox: [22, 22], shapes: TURN })])]),
      ].filter((node) => node !== null));
    }));
  }

  function empty() {
    const mine = deps.bots().find((item) => item.id === who);
    const shared = mine === undefined && deps.bots().length > 0; // General, which a bot fills only when asked
    const bot = mine ?? deps.mainBot() ?? deps.here?.() ?? null;
    return ui.col({ key: "empty", w: "full", py: 60, gap: 10, center: true }, [
      ui.icon(deps.icon ?? "dashboard", { key: "i", size: 28, color: "text-weaker" }),
      ui.text(tab !== "" ? t("dashboard.emptyTab") : mine !== undefined ? t("dashboard.emptyBot", { name: mine.name }) : t(shared ? "dashboard.emptyGeneral" : "dashboard.empty"), { key: "t", size: 14, weight: "medium", color: "text-strong" }),
      ui.text(mine !== undefined ? t("dashboard.emptyBot.detail", { name: mine.name }) : t(shared ? "dashboard.emptyGeneral.detail" : "dashboard.empty.detail"), { key: "d", size: 12, color: "text-weak", wrap: true, maxW: 380, textAlign: "center" }),
      ...(bot === null || tab !== "" || shared ? [] : [ui.button({ key: "start", text: t("dashboard.start", { name: bot.name }), variant: "secondary", onPress: () => deps.start(bot) })]),
    ]);
  }

  return {
    render(view, props) {
      const doc = deps.doc();
      const all = deps.bots();
      const mine = own ? null : deps.mine?.() ?? null;
      if (own) {
        who = props.bot;
      } else if (who !== ALL && !all.some((bot) => bot.id === who)) {
        who = GENERAL;
      }
      if (!own && !picked && all.length > 0) {
        // Until the user chooses, it opens where there are cards: General, then the bots'. With none, where one can be asked for.
        const busy = (mine?.count() ?? 0) > 0 ? GENERAL : [GENERAL, ...all.map((bot) => bot.id)].find((id) => doc.cards.some((card) => M.fridge(card) === id));
        who = busy ?? (mine === null ? deps.mainBot().id : GENERAL);
        picked = busy !== undefined;
      }
      if (props.beside !== undefined) {
        ({ beside, together } = props);
      } else {
        together = own || all.length < 2 ? null : () => look(ALL);
        beside = [];
      }
      if (who === GENERAL && mine !== null) {
        const pages = generalPages(doc);
        if (side === "" || pages.length === 0) {
          side = mine.count() === 0 && pages.some((item) => item.count > 0) ? "bots" : "mine";
        }
        if (side === "mine") {
          return mine.draw(view, { ...props, beside: pages, together, bar: people(view, doc, Math.max(200, (props.width ?? 700) - PAGE * 2)) });
        }
        beside = mine.pages().map((item) => ({ ...item, press: () => {
          side = "mine";
          mine.show(item.id);
          redraw();
        } }));
      }
      if (tab !== "" && !tabsOf(doc).some((item) => item.id === tab)) {
        tab = "";
      }
      if (tab === "" && who !== ALL && !homeOf(doc)) {
        tab = tabsOf(doc).find((item) => cardsOf(doc, item.id).length > 0)?.id ?? "";
      }
      // An empty first page would hide the cards of the others until the user looks for them.
      if (!chosen) {
        const first = ["", ...tabsOf(doc).map((item) => item.id)].find((id) => cardsOf(doc, id).length > 0);
        if (first !== undefined && cardsOf(doc, tab).length === 0) {
          tab = first;
        }
        chosen = first !== undefined && !own;
      }
      const width = Math.max(200, (props.width ?? 700) - PAGE * 2);
      frame.width = width;
      const cols = M.columns(width);
      const cell = (width - (cols - 1) * M.GAP) / cols;
      const cards = who === ALL ? everyCard(doc) : cardsOf(doc, tab);
      tick(cards);
      const moving = held !== null && held.moved ? held : null;
      let shown = laid(cards);
      if (moving?.mode === "move" && moving.index !== null) {
        shown = M.place(shown, moving.id, moving.index, seen);
      }
      const { at, rows } = M.pack(shown.map((card) => (moving?.mode === "size" && moving.id === card.id ? { ...card, w: moving.spanW === M.span(card.w, cols) ? card.w : M.unspan(moving.spanW, cols), h: moving.spanH } : card)), cols);
      for (const place of Object.values(at)) {
        Object.assign(place, {
          left: place.x * (cell + M.GAP), top: place.y * (M.ROW + M.GAP),
          width: place.w * (cell + M.GAP) - M.GAP, height: place.h * (M.ROW + M.GAP) - M.GAP,
        });
      }
      const notes = cards.filter(Note.free).sort((a, b) => (a.note.z ?? 0) - (b.note.z ?? 0));
      Object.assign(at, Note.places(notes.filter(Note.placed), cols, cell, width));
      grid = { cols, cell, at };
      const nodes = [];
      const running = [];
      const key = "page:" + who + ":" + tab;
      const tall = Math.max(400, props.height ?? 1000);
      const from = Math.min(scrolled[key] ?? 0, Math.max(0, rows * (M.ROW + M.GAP) - tall));
      // The top is always drawn: a page the host shows again from the top must not be blank.
      // Each free card is a web page of its own: past a few, only those around the screen run.
      const long = cards.length > WHOLE || cards.filter((card) => card.type === "app").length > PAGES;
      const near = (place, card) => (cards.length <= WHOLE && (!long || card.type !== "app")) || place.top < tall || (place.top + place.height > from - tall && place.top < from + tall * 2);
      const ghost = moving === null || notes.some((card) => card.id === moving.id) ? undefined : at[moving.id];
      if (ghost !== undefined) {
        nodes.push(ui.box({ key: "slot", pin: { left: ghost.left, top: ghost.top }, w: ghost.width, h: ghost.height, radius: 12, border: "accent", borderWidth: 1.5, opacity: 0.6, layout: true }));
      }
      // Always in the saved order: a card that changes place among its siblings in mid-drag would drop the pointer.
      for (const card of cards.filter((item) => !Note.free(item))) {
        const place = at[card.id];
        const mine = moving !== null && moving.id === card.id;
        if (!mine && !near(place, card)) {
          continue;
        }
        if (card.type === "app") {
          running.push(card.id);
          deps.apps.get(card);
        }
        const box = mine ? { left: moving.left, top: moving.top, width: moving.w, height: moving.h } : place;
        // While it is being resized the card's inside is drawn for whole cells, so a chart is not drawn again at every point.
        nodes.push(ui.box({
          key: "card:" + card.id, pin: { left: box.left, top: box.top }, w: box.width, h: box.height, radius: 12,
          layout: mine ? undefined : true, raise: mine ? true : undefined, shadow: mine ? "floating" : undefined, opacity: mine && moving.mode === "move" ? 0.92 : undefined,
        }, [cardNode(view, card, place.width, place.height, Note.is(card) ? Note.paper(card) : null)]));
      }
      for (const card of notes) {
        const place = at[card.id];
        const mine = moving !== null && moving.id === card.id;
        const lift = mine && moving.mode === "move";
        const turning = mine && moving.mode === "turn"; // it follows the hand at once, without a spring
        if (card.type === "app") {
          running.push(card.id);
          deps.apps.get(card);
        }
        nodes.push(ui.box({
          key: "card:" + card.id, pin: { left: lift ? moving.left : place.left, top: lift ? moving.top : place.top }, w: mine ? moving.w : place.width, h: mine ? moving.h : place.height,
          rotate: mine && moving.angle !== undefined ? moving.angle : Note.turn(card) * (lift ? 0.5 : 1) + (lift ? moving.sway : 0), origin: { x: 0.5, y: 0 },
          scale: lift ? 1.02 : 1, bounce: turning ? undefined : 0.2, raise: lift || turning ? true : undefined, radius: Note.paper(card) === "theme" ? 12 : 4, shadow: lift ? "overlay" : "floating",
        }, [cardNode(view, card, place.width, place.height, Note.paper(card))]));
      }
      deps.apps.shown(own ? "own" : "all", running);
      const bottom = Math.max(rows * (M.ROW + M.GAP), ...notes.map((card) => at[card.id].top + at[card.id].height + 12), moving === null ? 0 : moving.top + moving.h);
      return ui.col({ key: "dashboard", w: "full", h: "full" }, [
        ui.box({ key: "bar", w: "full", px: PAGE, pt: 10, pb: 8 }, [ui.col({ key: "bars", w: "full", gap: 6 }, [props.bar ?? (own ? null : people(view, doc, width)), top(doc, width)].filter((node) => node !== null))]),
        ui.col({ key, w: "full", grow: 1, minH: 0, h: 0, scrollY: true, onScroll: !long ? undefined : (event) => {
          const y = event.y ?? (event.fy ?? 0) * (event.maxY ?? 0);
          if (Math.abs(y - (scrolled[key] ?? 0)) > tall / 2) {
            scrolled[key] = y;
            redraw();
          }
        }, px: PAGE, pt: notes.length === 0 ? undefined : 6, pb: frame.full !== null || width > 980 ? COMPOSER : PAGE }, [
          cards.length === 0 ? empty() : ui.box({ key: "grid", w: width, h: bottom, shrink: false }, nodes),
        ]),
      ]);
    },
    /** Whose Fridge to show: a bot's id, or GENERAL. */
    look, show,
    /** In General, the boards of the Fridge plugin. */
    ownBoards() {
      side = "mine";
      redraw();
    },
    /** Asks for the name of a new tab. */
    add: addTab,
    fieldVersion: () => (field === null ? 0 : field.Version()) + (line === null ? 0 : line.Version()) + (long === null ? 0 : long.Version()),
  };
};
module.exports.GENERAL = GENERAL;
