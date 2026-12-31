// The sidebar layouts that show names: a chat list, a compact list, cards with names, and bots grouped by what they are
// doing. The layouts of faces (awake, pile, starters, recent, grid, teams, spotlight, orbit, dock) are in view.js, which hands its tile and its state over here.
//
// Every row is one target: the avatar inside it is passive (no press of its own), so a click never counts twice, which
// pressBot would read as a double click. Pinned bots keep their promise of being big: they are cards above the list.

const ui = require("@opencode/ui");

// Rows shown before the title says how many more All bots holds. Bots at work are never left out of the grouped layout.
const CHAT_ROWS = 8;
const NAME_ROWS = 12;
const CARD_CELLS = 9;
const CARD_COLS = 3;
const RECENT_ROWS = 8;

// Avatar size in a two-line row, a one-line row and a card, by the "Bot size" setting.
const CHAT_FACE = { 32: 26, 48: 34, 60: 44 };
const NAME_FACE = { 32: 16, 48: 20, 60: 26 };

/**
 * @param h { deps(), preview(), tile(view, bot, size, order, master, resting), act(fn), needsYou(state), isBusy(state), mark(state, size), news(bot), bubble(bot, room), tail(), newsMark(bot, size), spokenRow(bot, face, node), byNeed(bots) }
 */
module.exports = function lists(h) {
  const t = (key, args) => h.deps().t(key, args);

  function stateOf(bot) {
    return h.preview() ? bot.previewState ?? "idle" : h.deps().statusOf(bot);
  }

  function selected(bot) {
    return !h.preview() && bot.sessionId != null && h.deps().routedSession() === bot.sessionId;
  }

  /** What every pressable row and card shares. */
  function target(bot, more) {
    return {
      key: "row:" + bot.id,
      role: h.preview() ? undefined : "button",
      focusable: !h.preview(),
      label: bot.name + ", " + t("status." + stateOf(bot)),
      fill: selected(bot) ? "surface-selected" : undefined,
      hover: h.preview() ? undefined : "surface-hover",
      onPress: h.act(() => {
        h.deps().pressBot(bot);
      }),
      // The pointer is on the text, to the right of the face: the eyes go there.
      onHover: h.act((event) => {
        if (event.entered) {
          h.deps().setHover(bot.id, 1, 0);
        } else {
          h.deps().clearHover(bot.id);
        }
      }),
      ...more,
    };
  }

  function nameText(bot, more) {
    return ui.text(bot.name, { key: "name", size: 13, color: "text-strong", noWrap: true, truncate: true, ...more });
  }

  function dot(color, key) {
    return ui.box({ key: key ?? "dot", w: 7, h: 7, radius: 4, fill: color });
  }

  /** The state in words, or null for a bot at rest. The words carry it; the color only helps. */
  function stateText(bot) {
    const state = stateOf(bot);
    if (h.needsYou(state)) {
      return { text: t("status." + state), color: state === "blocked" ? "status-danger" : "status-warning" };
    }
    return h.isBusy(state) ? { text: t("status." + state), color: "text-weak" } : null;
  }

  /** The hour for today, the day for anything older. */
  function when(at) {
    const { i18n } = h.deps();
    // The host's own days: the runtime's Date works in UTC, where the evening is already tomorrow.
    const day = i18n.Date(at, "monthDay");
    return Date.now() - at < 86400000 && day === i18n.Date(Date.now(), "monthDay") ? i18n.Date(at, "time") : day;
  }

  /** What a bot is about right now: its state while it works or waits, else its last message, else what it is for. */
  function about(bot) {
    const state = stateText(bot);
    if (state != null) {
      return state;
    }
    const line = h.deps().lastLine(bot);
    const text = line != null
      ? (line.mine ? t("sidebar.list.you", { text: line.text }) : line.text)
      : bot.description != null && bot.description !== "" ? bot.description : t("sidebar.list.empty");
    return { text, color: "text-weak" };
  }

  /** Face, name and hour, and under them the last message (or the state while the bot works or waits). `lead` is given for a pinned or main bot over the list: full size and live. */
  function chatRow(view, bot, size, order, master, lead) {
    const big = lead !== undefined;
    const face = big ? size : CHAT_FACE[size] ?? CHAT_FACE[48];
    const line = h.deps().lastLine(bot);
    const { text, color } = about(bot);
    const top = [ui.box({ key: "who", grow: 1, minW: 0 }, [nameText(bot, { weight: "medium" })])];
    if (line != null && line.at != null) {
      top.push(ui.text(when(line.at), { key: "at", size: 11, color: "text-weaker", noWrap: true }));
    }
    const under = [ui.box({ key: "about", grow: 1, minW: 0 }, [
      ui.text(text, { key: "text", size: 12, color, noWrap: true, truncate: true }),
    ])];
    if (h.news(bot) !== null) {
      under.push(dot("accent"));
    }
    return ui.row(target(bot, { w: "full", h: Math.max(44, face + 12), px: 6, gap: 8, align: "center", radius: 8 }), [
      h.tile(view, bot, face, order, master, !big),
      ui.col({ key: "text", grow: 1, minW: 0, gap: 1 }, [
        ui.row({ key: "top", w: "full", gap: 6, align: "center" }, top),
        ui.row({ key: "under", w: "full", gap: 6, align: "center" }, under),
      ]),
    ]);
  }

  /** One line: face, name, and the state at the end. A new message is in its bubble over the face, or an icon on it. */
  function nameRow(view, bot, size, order, master) {
    const face = NAME_FACE[size] ?? NAME_FACE[48];
    const state = stateText(bot);
    const parts = [
      marked(bot, face, h.tile(view, bot, face, order, master, true)),
      ui.box({ key: "who", grow: 1, minW: 0 }, [nameText(bot)]),
    ];
    if (state != null) {
      parts.push(ui.text(state.text, { key: "state", size: 11, color: state.color, noWrap: true }));
    }
    return h.spokenRow(bot, face, ui.row(target(bot, { w: "full", h: face + 10, px: 6, gap: 8, align: "center", radius: 6 }), parts));
  }

  /** The face of a row, with the speech icon when its new message has no bubble. */
  function marked(bot, face, tile) {
    return h.news(bot) === null || h.bubble(bot, 200) !== null ? tile : ui.frame({ key: "face", w: face + 4, h: face + 4 }, [tile, ...h.newsMark(bot, face)]);
  }

  /** A big one as a row: the live face at full size and its name, nothing else. */
  function leadRow(view, bot, size, order, master, more) {
    return h.spokenRow(bot, size, ui.row(target(bot, { w: "full", h: size + 12, px: 6, gap: 8, align: "center", radius: 10, ...more }), [
      marked(bot, size, h.tile(view, bot, size, order, master, false)),
      ui.box({ key: "who", grow: 1, minW: 0 }, [nameText(bot, { weight: "medium" })]),
    ]));
  }

  /** Who needs the user: a titled list over every layout, each with its "!" and the reason in words. `tile` draws a face. */
  function needs(bots, face, tile) {
    return ui.col({ key: "needs-area", w: "full", px: 4, pb: 6, gap: 1 }, [
      ui.text(t("sidebar.group.needs"), { key: "title", size: 11, color: "text-weaker", px: 6, pt: 2, pb: 2, noWrap: true }),
      ...bots.map((bot) => ui.row(target(bot, { w: "full", h: Math.max(38, face + 8), px: 6, gap: 10, align: "center", radius: 10 }), [
        ui.frame({ key: "face", w: face + 4, h: face + 4 }, [tile(bot), ...h.mark(stateOf(bot), face)]),
        ui.col({ key: "text", grow: 1, minW: 0, gap: 1 }, [
          nameText(bot, { weight: "medium" }),
          ui.text(t(stateOf(bot) === "blocked" ? "status.blocked" : "sidebar.needsYou"), { key: "state", size: 11, color: stateText(bot).color, noWrap: true, truncate: true }),
        ]),
      ])),
    ]);
  }

  /** The face with its name under it. The big ones on top are always live; the rest of a grid is not (`resting`). */
  function card(view, bot, face, order, master, resting, more, room) {
    const says = h.bubble(bot, room);
    const children = [
      ...(says === null ? [] : [ui.col({ key: "says", gap: 1, align: "center" }, [says, h.tail()])]),
      ui.frame({ key: "face", w: face + 4, h: face + 4 }, [
        h.tile(view, bot, face, order, master, resting),
        ...h.mark(stateOf(bot), face),
        ...(says === null ? h.newsMark(bot, face) : []),
      ]),
      ui.box({ key: "who", w: "full", minW: 0 }, [nameText(bot, { size: 11, textAlign: "center", w: "full" })]),
    ];
    return ui.frame(target(bot, { minW: 0, radius: 10, ...more }), [
      ui.col({ key: "body", w: "full", minW: 0, gap: 3, px: 3, py: 5, align: "center" }, children),
    ]);
  }

  /** The big ones over the list: one or two as rows (`row`), on the list's own left edge; more, or without `row`, as cards. */
  function topCards(view, bots, size, order, isMaster, row) {
    if (bots.length === 0) {
      return [];
    }
    if (bots.length <= 2 && row !== undefined) {
      return [ui.col({ key: "top", w: "full", px: 4, pb: 2, gap: 1 }, bots.map((bot) => row(view, bot, size, order, isMaster(bot), {})))];
    }
    return [ui.row({ key: "top", w: "full", gap: 4, px: 6, pt: 2, pb: 4, wrap: true, justify: "center", align: "end" },
      bots.map((bot) => card(view, bot, size, order, isMaster(bot), false, { w: size + 24 }, size + 24)))];
  }

  /** The section's title. The whole line is the way into All bots, once and in the same place in every layout. `hidden`: the bots left out, counted, with a dot when one of them has a new message. */
  function header(hidden, openAll) {
    const news = hidden.some((bot) => h.news(bot) !== null);
    return ui.row({
      key: "all", w: "full", h: 26, pl: 10, pr: 8, gap: 4, align: "center", radius: 6,
      hover: h.preview() ? undefined : "surface-hover", role: "button", focusable: !h.preview(), label: t("fleet.title") + (news ? ", " + t("settings.news") : ""), help: t("fleet.title"), onPress: openAll,
    }, [
      ui.box({ key: "text", grow: 1, minW: 0 }, [ui.text(t("sidebar.title"), { key: "t", size: 11, weight: "semibold", color: "text-weaker", noWrap: true })]),
      ...(news ? [dot("accent", "news")] : []),
      ...(hidden.length > 0 ? [ui.text("+" + String(hidden.length), { key: "n", size: 11, color: "text-weaker", noWrap: true })] : []),
      ui.icon("chevron-right", { key: "go", size: 14, color: "text-weaker" }),
    ]);
  }

  const column = (rows) => ui.col({ key: "rows", w: "full", px: 4, gap: 1 }, rows);

  /** Splits off the big ones, and keeps `room` of the rest, in their order: one with a new message is not left out for one without. */
  function split(list, isBig, room) {
    const rest = list.filter((bot) => !isBig(bot));
    const kept = new Set(h.byNeed(rest).slice(0, room));
    return { big: list.filter(isBig), shown: rest.filter((bot) => kept.has(bot)), hidden: rest.filter((bot) => !kept.has(bot)) };
  }

  return {
    // The layouts that are lists. `cards` is the grid with names (view.js).
    ids: ["chats", "names", "status"],
    header, nameRow, nameText, card, leadRow, needs, dot,

    chats(view, list, size, order, isMaster, isPinned, openAll, _names, area) {
      const { big, shown, hidden } = split(list, (bot) => isMaster(bot) || isPinned(bot), CHAT_ROWS);
      return [
        header(hidden, openAll),
        ...topCards(view, big, size, order, isMaster, chatRow),
        ...area,
        column(shown.map((bot) => chatRow(view, bot, size, order, isMaster(bot)))),
      ];
    },

    names(view, list, size, order, isMaster, isPinned, openAll, _names, area) {
      const { big, shown, hidden } = split(list, isPinned, NAME_ROWS);
      return [
        header(hidden, openAll),
        ...topCards(view, big, size, order, isMaster, leadRow),
        ...area,
        column(shown.map((bot) => nameRow(view, bot, size, order, isMaster(bot)))),
      ];
    },

    cards(view, list, size, order, isMaster, isPinned, openAll, _names, area) {
      const { big, shown, hidden } = split(list, isPinned, CARD_CELLS);
      const face = Math.round(size * 0.8);
      const rows = [];
      for (let i = 0; i < shown.length; i += CARD_COLS) {
        const cells = shown.slice(i, i + CARD_COLS).map((bot) => card(view, bot, face, order, isMaster(bot), true, { grow: 1, w: 0 }, 70));
        while (cells.length < CARD_COLS) {
          cells.push(ui.box({ key: "gap" + String(cells.length), grow: 1, w: 0, minW: 0 }));
        }
        rows.push(ui.row({ key: "cards" + String(i / CARD_COLS), w: "full", gap: 2, align: "end" }, cells));
      }
      return [header(hidden, openAll), ...topCards(view, big, size, order, isMaster), ...area, column(rows)];
    },

    status(view, list, size, order, isMaster, isPinned, openAll, _names, area) {
      const big = list.filter(isPinned);
      const rest = list.filter((bot) => !isPinned(bot));
      const busy = rest.filter((bot) => h.isBusy(stateOf(bot)));
      const calm = split(rest.filter((bot) => !busy.includes(bot)), () => false, RECENT_ROWS);
      const rows = [];
      const group = (key, bots, row) => {
        if (bots.length > 0) {
          rows.push(ui.text(t("sidebar.group." + key), { key: "group:" + key, size: 11, color: "text-weaker", px: 6, pt: 6, pb: 2, noWrap: true }));
          rows.push(...bots.map((bot) => row(view, bot, size, order, isMaster(bot))));
        }
      };
      group("busy", busy, nameRow);
      group("recent", calm.shown, nameRow);
      return [header(calm.hidden, openAll), ...topCards(view, big, size, order, isMaster, leadRow), ...area, column(rows)];
    },
  };
};
