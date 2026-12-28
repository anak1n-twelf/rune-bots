// The sidebar layouts that show names: a chat list, a compact list, cards with names, and bots grouped by what they are
// doing. The icon-only layouts (awake, grid, pack, teams) are in view.js, which hands its tile and its state over here.
//
// Every row is one target: the avatar inside it is passive (no press of its own), so a click never counts twice, which
// pressBot would read as a double click. Pinned bots keep their promise of being big: they are cards above the list.

const ui = require("@opencode/ui");

// Rows shown before the last one says how many more All bots holds. Bots that need the user or work are never left out
// of the grouped layout.
const CHAT_ROWS = 8;
const NAME_ROWS = 12;
const CARD_CELLS = 9;
const CARD_COLS = 3;
const RECENT_ROWS = 8;

// Avatar size in a two-line row, a one-line row and a card, by the "Bot size" setting.
const CHAT_FACE = { 32: 26, 48: 34, 60: 44 };
const NAME_FACE = { 32: 16, 48: 20, 60: 26 };

/**
 * @param h { deps(), preview(), tile(view, bot, size, order, master, resting), act(fn), needsYou(state), isBusy(state) }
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

  function dot(color) {
    return ui.box({ key: "dot", w: 7, h: 7, radius: 4, fill: color });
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
    const day = (ms) => new Date(ms).toDateString();
    return h.deps().i18n.Date(at, day(at) === day(Date.now()) ? "time" : "monthDay");
  }

  /** Face, name and hour, and under them the last message (or the state while the bot works or waits). */
  function chatRow(view, bot, size, order, master) {
    const face = CHAT_FACE[size] ?? CHAT_FACE[48];
    const line = h.deps().lastLine(bot);
    const state = stateText(bot);
    const about = line != null
      ? (line.mine ? t("sidebar.list.you", { text: line.text }) : line.text)
      : bot.description != null && bot.description !== "" ? bot.description : t("sidebar.list.empty");
    const top = [ui.box({ key: "who", grow: 1, minW: 0 }, [nameText(bot, { weight: "medium" })])];
    if (line != null && line.at != null) {
      top.push(ui.text(when(line.at), { key: "at", size: 11, color: "text-weaker", noWrap: true }));
    }
    const under = [ui.box({ key: "about", grow: 1, minW: 0 }, [
      ui.text(state != null ? state.text : about, { key: "text", size: 12, color: state != null ? state.color : "text-weak", noWrap: true, truncate: true }),
    ])];
    if (line != null && line.unread) {
      under.push(dot("accent"));
    }
    return ui.row(target(bot, { w: "full", h: Math.max(44, face + 12), px: 6, gap: 8, align: "center", radius: 8 }), [
      h.tile(view, bot, face, order, master, true),
      ui.col({ key: "text", grow: 1, minW: 0, gap: 1 }, [
        ui.row({ key: "top", w: "full", gap: 6, align: "center" }, top),
        ui.row({ key: "under", w: "full", gap: 6, align: "center" }, under),
      ]),
    ]);
  }

  /** One line: face, name, and the state or an unread dot at the end. */
  function nameRow(view, bot, size, order, master) {
    const face = NAME_FACE[size] ?? NAME_FACE[48];
    const line = h.deps().lastLine(bot);
    const state = stateText(bot);
    const parts = [
      h.tile(view, bot, face, order, master, true),
      ui.box({ key: "who", grow: 1, minW: 0 }, [nameText(bot)]),
    ];
    if (state != null) {
      parts.push(ui.text(state.text, { key: "state", size: 11, color: state.color, noWrap: true }));
    } else if (line != null && line.unread) {
      parts.push(dot("accent"));
    }
    return ui.row(target(bot, { w: "full", h: face + 10, px: 6, gap: 8, align: "center", radius: 6 }), parts);
  }

  /** The face with its name under it. The big ones on top are always live; the rest of a grid is not (`resting`). */
  function card(view, bot, face, order, master, resting, more) {
    const line = h.deps().lastLine(bot);
    const state = stateText(bot);
    const color = state != null && h.needsYou(stateOf(bot)) ? state.color : line != null && line.unread ? "accent" : null;
    const children = [
      h.tile(view, bot, face, order, master, resting),
      ui.box({ key: "who", w: "full", minW: 0 }, [nameText(bot, { size: 11, textAlign: "center", w: "full" })]),
    ];
    if (color != null) {
      children.push(ui.box({ key: "mark", pin: { top: 5, left: 5 }, w: 7, h: 7, radius: 4, fill: color }));
    }
    return ui.frame(target(bot, { minW: 0, radius: 10, ...more }), [
      ui.col({ key: "body", w: "full", minW: 0, gap: 3, px: 3, py: 5, align: "center" }, children.slice(0, 2)),
      ...children.slice(2),
    ]);
  }

  /** The big ones, centred over the list. */
  function topCards(view, bots, size, order, isMaster) {
    if (bots.length === 0) {
      return [];
    }
    return [ui.row({ key: "top", w: "full", gap: 4, px: 6, pt: 2, pb: 4, wrap: true, justify: "center", align: "start" },
      bots.map((bot) => card(view, bot, size, order, isMaster(bot), false, { w: size + 24 })))];
  }

  /** The way into All bots, which every layout has exactly once. */
  function allRow(more, openAll) {
    return ui.row({
      key: "all", w: "full", h: 28, px: 8, gap: 6, align: "center", radius: 6,
      hover: h.preview() ? undefined : "surface-hover", role: "button", focusable: !h.preview(), label: t("fleet.title"), onPress: openAll,
    }, [
      ui.box({ key: "text", grow: 1, minW: 0 }, [ui.text(t("fleet.title"), { key: "t", size: 12, color: "text-weak", noWrap: true, truncate: true })]),
      ...(more > 0 ? [ui.text("+" + String(more), { key: "n", size: 11, color: "text-weaker", noWrap: true })] : []),
      ui.icon("chevron-right", { key: "go", size: 14, color: "text-weaker" }),
    ]);
  }

  const column = (rows) => ui.col({ key: "rows", w: "full", px: 4, gap: 1 }, rows);

  /** Splits off the big ones, and keeps the first `room` of the rest. One left over is shown: "+1" takes the same room. */
  function split(list, isBig, room) {
    const rest = list.filter((bot) => !isBig(bot));
    const shown = rest.length <= room + 1 ? rest : rest.slice(0, room);
    return { big: list.filter(isBig), shown, more: rest.length - shown.length };
  }

  return {
    ids: ["chats", "names", "cards", "status"],

    chats(view, list, size, order, isMaster, isPinned, openAll) {
      const { big, shown, more } = split(list, (bot) => isMaster(bot) || isPinned(bot), CHAT_ROWS);
      return [
        ...topCards(view, big, size, order, isMaster),
        column([...shown.map((bot) => chatRow(view, bot, size, order, isMaster(bot))), allRow(more, openAll)]),
      ];
    },

    names(view, list, size, order, isMaster, isPinned, openAll) {
      const { big, shown, more } = split(list, isPinned, NAME_ROWS);
      return [
        ...topCards(view, big, size, order, isMaster),
        column([...shown.map((bot) => nameRow(view, bot, size, order, isMaster(bot))), allRow(more, openAll)]),
      ];
    },

    cards(view, list, size, order, isMaster, isPinned, openAll) {
      const { big, shown, more } = split(list, isPinned, CARD_CELLS - 1);
      const face = Math.round(size * 0.8);
      const rows = [];
      for (let i = 0; i < shown.length; i += CARD_COLS) {
        const cells = shown.slice(i, i + CARD_COLS).map((bot) => card(view, bot, face, order, isMaster(bot), true, { grow: 1, w: 0 }));
        while (cells.length < CARD_COLS) {
          cells.push(ui.box({ key: "gap" + String(cells.length), grow: 1, w: 0, minW: 0 }));
        }
        rows.push(ui.row({ key: "cards" + String(i / CARD_COLS), w: "full", gap: 2, align: "start" }, cells));
      }
      return [...topCards(view, big, size, order, isMaster), column([...rows, allRow(more, openAll)])];
    },

    status(view, list, size, order, isMaster, isPinned, openAll) {
      const big = list.filter(isPinned);
      const rest = list.filter((bot) => !isPinned(bot));
      const needs = rest.filter((bot) => h.needsYou(stateOf(bot)));
      const busy = rest.filter((bot) => h.isBusy(stateOf(bot)));
      const calm = split(rest.filter((bot) => !needs.includes(bot) && !busy.includes(bot)), () => false, RECENT_ROWS);
      const rows = [];
      const group = (key, bots, row) => {
        if (bots.length > 0) {
          rows.push(ui.text(t("sidebar.group." + key), { key: "group:" + key, size: 11, color: "text-weaker", px: 6, pt: 6, pb: 2, noWrap: true }));
          rows.push(...bots.map((bot) => row(view, bot, size, order, isMaster(bot))));
        }
      };
      group("needs", needs, nameRow);
      group("busy", busy, nameRow);
      group("recent", calm.shown, nameRow);
      return [...topCards(view, big, size, order, isMaster), column([...rows, allRow(calm.more, openAll)])];
    },
  };
};
