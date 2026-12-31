// The dashboard's ready-made cards beyond numbers, charts, tables and text: gauges, states, plans, dates and buttons.
// Each one is (card, w, h) => node, in exactly the room it is given. dashboard-view.js draws the rest of the card.
const { ui } = require("./dashboard-paper");
const M = require("./dashboard-model");
const Charts = require("./dashboard-charts");
const Wallclock = require("./wallclock");

const DAY = 86400000;

/** @param {any} deps { t, isDark, edit(change), open(url), press(id, key, text), pressed(id, key), twice(what, one, two), writing(id, line), write(id, line, text), lineField(card), writeText(card), textField(card, w, h), ground(card), onPaper(), lifted(id), lift(what), say(unit), date(ms), day(ms), change(item, key), nothing() } */
module.exports = function createCards(deps) {
  const { t } = deps;
  const hues = () => Charts.hues(deps.isDark());
  const words = (text, key, more) => ui.text(text, { key, size: 13, color: "text-base", ...more });
  const line = (text, key, more) => words(text, key, { noWrap: true, truncate: true, ...more });
  const small = (text, key, more) => line(text, key, { size: 11, color: "text-weak", ...more });
  const page = (w, h, gap, items) => ui.col({ key: "body", w, h, gap, scrollY: true }, items.length === 0 ? [deps.nothing()] : items);
  const dot = (fill, size = 8) => ui.box({ key: "dot", w: size, h: size, radius: size / 2, fill, shrink: false });
  const STATE = { ok: "status-success", warn: "status-warning", down: "status-danger", busy: "accent", off: "text-weaker" };
  const TONE = { info: "accent", good: "status-success", warn: "status-warning", bad: "status-danger" };

  // A date without a time zone is one on this computer's clock, which the runtime's Date does not know.
  const moment = (to) => {
    const at = M.moment(to);
    if (/T.*(Z|[+-]\d\d:?\d\d)$/i.test(to)) {
      return at;
    }
    return Wallclock.instant(deps.date, at - new Date(at).getTimezoneOffset() * 60000) ?? at;
  };

  // ---- lines the user changes: those of a list and of a to-do

  const cross = (card, item, i) => deps.edit((doc) => M.byHand(doc, card.id, card.type, (data) => M.tick(data, i, item.text), Date.now(), false));
  const circle = (item) => (item.done ? ui.icon("circle-check", { key: "mark", size: 16, color: "status-success" }) : ui.box({ key: "mark", w: 14, h: 14, m: 1, mt: 2, radius: 7, border: "text-weaker", shrink: false }));
  const button = (key, icon, label, onPress) => ui.box({ key, w: 20, h: 20, center: true, shrink: false, radius: 5, hover: "surface-hover", cursor: "pointer", role: "button", focusable: true, label, help: label, onPress }, [ui.icon(icon, { key: "i", size: 14, color: "text-base" })]);
  /** What shows over the content while the pointer is on it, so it takes no room from it. */
  const over = (card, pin, items) => ui.row({ key: "over", pin, gap: 1, px: 1, radius: 6, fill: deps.ground(card), revealOnHover: true }, items);
  const corner = (card, item) => over(card, { right: 0, bottom: 0 }, [item]);
  const field = (card) => ui.box({ key: "new", w: "full", shrink: false }, [deps.lineField(card)]);
  const adder = (card, label) => ui.row({ key: "add", w: "full", h: 26, gap: 8, px: 4, align: "center", radius: 6, shrink: false, hover: "surface-hover", role: "button", focusable: true, label, onPress: () => deps.write(card.id, null, "") }, [
    ui.box({ key: "i", w: 16, center: true, shrink: false }, [words("+", "t", { color: "text-weak" })]), line(label, "t", { size: 12, color: "text-weak" }),
  ]);

  /** One line: its mark, its words, and over their end what can be done with it. */
  function lineOf(card, item, i, row, mark, more) {
    const key = "i" + String(i);
    if (deps.writing(card.id, i)) {
      return ui.box({ key, w: "full", py: 2, shrink: false }, [field(card)]);
    }
    return ui.box({ key, w: "full", shrink: false, hoverGroup: true }, [
      ui.row({ key: "line", w: "full", gap: 8, py: 4, radius: 6, align: "start", ...row }, [
        ...mark,
        ui.col({ key: "text", grow: 1, w: 0, minW: 0, gap: 1 }, [
          item.done ? ui.rich([{ text: item.text, strike: true }], { key: "t", size: 13, wrap: true, color: "text-weaker" }) : words(item.text, "t", { wrap: true, selectable: card.type === "list" ? true : undefined }),
          ...(item.note ? [words(item.note, "n", { size: 12, wrap: true, color: item.done ? "text-weaker" : "text-weak" })] : []),
        ]),
      ]),
      over(card, { right: 2, top: 3 }, [
        ...more,
        button("edit", "edit", t("dashboard.line.edit"), () => deps.write(card.id, i, item.text)),
        button("drop", "xmark-small", t("dashboard.line.drop"), () => deps.edit((doc) => M.byHand(doc, card.id, card.type, (data) => M.dropLine(data, i, item.text), Date.now()))),
      ]),
    ]);
  }

  return {
    gauge(card, w, h) {
      const { value, min, max, warn, bad, label, unit } = card.data;
      const share = Math.max(0, Math.min(1, (value - min) / (max - min)));
      const over = (limit) => limit !== undefined && (bad !== undefined && warn !== undefined && bad < warn ? value <= limit : value >= limit);
      const color = over(bad) ? "status-danger" : over(warn) ? "status-warning" : hues()[0];
      const foot = label ? 20 : 0;
      const size = Math.max(60, Math.min(w, (h - foot) / 0.69, 260));
      const ring = Math.max(8, size * 0.085);
      const radius = size / 2 - ring / 2 - 1;
      const tall = size * 0.69;
      // From lower left to lower right, over the top.
      const arc = (from, to) => Array.from({ length: 49 }, (_, i) => {
        const angle = Math.PI * (1.08 - 1.16 * (from + ((to - from) * i) / 48));
        return [size / 2 + Math.cos(angle) * radius, size / 2 - Math.sin(angle) * radius];
      });
      const shapes = [{ kind: "polyline", points: arc(0, 1), color: "surface-3", width: ring, cap: "round", join: "round" }];
      if (share > 0) {
        shapes.push({ kind: "polyline", points: arc(0, share), color, width: ring, cap: "round", join: "round" });
      }
      return ui.col({ key: "body", w, h, center: true, gap: 2 }, [
        ui.box({ key: "dial", w: size, h: tall }, [
          ui.canvas({ key: "c", w: size, h: tall, viewBox: [size, tall], shapes }),
          ui.box({ key: "value", pin: { left: 0, top: size * 0.33 }, w: size, h: size * 0.18 }, [
            ui.text(deps.say(unit)(value), { key: "t", size: Math.max(11, Math.min(Math.max(15, Math.round(size * 0.13)), (size * 0.75) / (deps.say(unit)(value).length * 0.62))), weight: "semibold", color: "text-strong", w: "full", textAlign: "center", noWrap: true, truncate: true, help: deps.say(unit)(value) }),
          ]),
        ]),
        ...(label ? [small(label, "label", { size: 12, textAlign: "center" })] : []),
      ]);
    },

    status: (card, w, h) => page(w, h, 9, card.data.items.map((item, i) => ui.row({ key: "i" + String(i), w: "full", gap: 9, align: "center" }, [
      dot(STATE[item.state]),
      line(item.label, "label", { shrink: false, maxW: w * 0.55 }),
      small(item.note ?? "", "note", { grow: 1, w: 0, textAlign: "end", size: 12, help: item.note }),
      small(t("dashboard.state." + item.state), "state", { size: 12, color: item.state === "off" ? "text-weak" : STATE[item.state], shrink: false }),
    ]))),

    timeline: (card, w, h) => page(w, h, 0, card.data.items.map((item, i, all) => {
      const now = item.state === "now";
      const done = item.state === "done";
      return ui.row({ key: "i" + String(i), w: "full", gap: 10, align: "stretch" }, [
        ui.col({ key: "rail", w: 12, align: "center", shrink: false }, [
          ui.box({ key: "s", h: 5, w: 1 }),
          ui.box({ key: "dot", w: 10, h: 10, radius: 5, fill: now ? "accent" : done ? "text-weaker" : undefined, border: now ? "accent" : "text-weaker", borderWidth: 1.5 }),
          ...(i === all.length - 1 ? [] : [ui.box({ key: "l", w: 1, grow: 1, fill: "border-weak" })]),
        ]),
        ui.col({ key: "text", grow: 1, w: 0, gap: 1, pb: 13 }, [
          ui.row({ key: "top", w: "full", gap: 8 }, [
            words(item.title, "title", { grow: 1, w: 0, wrap: true, weight: now ? "semibold" : "regular", color: now ? "text-strong" : done ? "text-weak" : "text-base" }),
            small(item.when, "when", { shrink: false, size: 12 }),
          ]),
          ...(item.note ? [words(item.note, "note", { size: 12, color: "text-weak", wrap: true })] : []),
        ]),
      ]);
    })),

    calendar(card, w, h) {
      const now = Date.now();
      const today = new Date(now + (Wallclock.offsetAt(deps.date, now) ?? 0) * 60000).toISOString().slice(0, 10);
      const month = card.data.month ?? today.slice(0, 7);
      const [year, number] = month.split("-").map(Number);
      const first = Date.UTC(year, number - 1, 1);
      const lead = (new Date(first).getUTCDay() + 6) % 7;
      const count = Math.round((Date.UTC(year, number, 1) - first) / DAY);
      const rows = Math.ceil((lead + count) / 7);
      const cell = w / 7;
      const tall = Math.max(22, (h - 44) / rows);
      const lines = Math.max(0, Math.floor((tall - 20) / 15));
      const roomy = cell >= 58 && lines > 0;
      const days = [];
      for (let d = 1; d <= count; d += 1) {
        const date = month + "-" + String(d).padStart(2, "0");
        const events = card.data.events.filter((event) => event.date === date);
        const at = lead + d - 1;
        days.push(ui.col({ key: "d" + String(d), pin: { left: (at % 7) * cell, top: 44 + Math.floor(at / 7) * tall }, w: cell - 2, h: tall - 2, px: 3, pt: 2, gap: 1, radius: 5, clip: true,
          align: roomy ? "stretch" : "center", hover: events.length > 0 ? "surface-hover" : undefined, help: events.length > 0 ? events.map((event) => event.title).join("\n") : undefined,
          ...(events.length > 0 ? { role: "group", focusable: true, label: date + ": " + events.map((event) => event.title).join(", ") } : {}) }, [
          ui.box({ key: "n", w: 18, h: 17, radius: 9, center: true, fill: date === today ? "accent" : undefined }, [
            ui.text(String(d), { key: "t", size: 11, color: date === today ? "text-on-accent" : events.length > 0 ? "text-strong" : "text-weak", weight: events.length > 0 || date === today ? "semibold" : "regular" }),
          ]),
          ...(events.length === 0 ? [] : roomy
            ? events.slice(0, events.length > lines ? Math.max(1, lines - 1) : lines).map((event, i) => ui.row({ key: "e" + String(i), w: "full", gap: 3, align: "center" }, [
              dot(hues()[(event.color ?? 1) - 1], 5), small(event.title, "t", { size: 10.5, color: "text-base", grow: 1, w: 0 }),
            ])).concat(events.length > lines ? [small("+" + String(events.length - Math.max(1, lines - 1)), "more", { size: 10 })] : [])
            : [ui.row({ key: "dots", gap: 2 }, events.slice(0, 3).map((event, i) => ui.box({ key: "o" + String(i), w: 4, h: 4, radius: 2, fill: hues()[(event.color ?? 1) - 1] })))]),
        ]));
      }
      return ui.box({ key: "body", w, h, scrollY: rows * tall + 44 > h + 1 }, [ui.box({ key: "in", w, h: rows * tall + 44 }, [
        ui.box({ key: "month", pin: { left: 3, top: 0 }, w: w - 6, h: 18 }, [line(t("dashboard.months").split(",")[number - 1] + " " + String(year), "t", { size: 12, weight: "medium" })]),
        ...t("dashboard.weekdays").split(",").map((name, i) => ui.box({ key: "w" + String(i), pin: { left: i * cell, top: 24 }, w: cell - 2, h: 16 }, [small(name, "t", { size: 10.5, w: "full", textAlign: roomy ? "start" : "center", px: 6 })])),
        ...days,
      ])]);
    },

    heatmap(card, w, h) {
      const data = card.data;
      const daily = data.from !== undefined;
      let cells;
      let cols;
      let rows;
      let names = [];
      let heads = [];
      if (daily) {
        const from = Date.parse(data.from + "T00:00:00Z");
        const lead = (new Date(from).getUTCDay() + 6) % 7;
        cells = data.values.map((value, i) => ({ x: Math.floor((lead + i) / 7), y: (lead + i) % 7, value, name: deps.day(from + i * DAY + DAY / 2) }));
        cols = Math.ceil((lead + data.values.length) / 7);
        rows = 7;
        names = t("dashboard.weekdays").split(",").map((name, i) => (i % 2 === 0 ? name : ""));
      } else {
        cells = data.values.flatMap((row, y) => row.map((value, x) => ({ x, y, value, name: data.rows[y] + ", " + data.columns[x] })));
        cols = data.columns.length;
        rows = data.rows.length;
        names = data.rows;
        heads = data.columns;
      }
      const high = Math.max(...cells.map((cell) => cell.value), 0) || 1;
      const left = Math.min(w * 0.3, Math.max(...names.map((name) => name.length)) * 7 + 10);
      const top = heads.length > 0 ? 18 : 0;
      const wide = (w - left) / cols;
      const tall = (h - top) / rows;
      const sw = daily ? Math.max(5, Math.min(wide, tall, 22)) : Math.max(8, wide);
      const sh = daily ? sw : Math.max(14, Math.min(tall, 40));
      const every = Math.max(1, Math.ceil((Math.max(0, ...heads.map((name) => name.length)) * 6 + 6) / sw));
      // The last weeks are the news: a long history starts scrolled out on the left.
      const skip = daily ? Math.max(0, cols - Math.floor((w - left) / sw)) : 0;
      const hue = hues()[0];
      const shade = (value) => (value <= 0 ? "surface-3" : hue + ["40", "73", "a6", "d9", "ff"][Math.min(4, Math.ceil((value / high) * 5) - 1)]);
      const number = deps.say(data.unit);
      return ui.box({ key: "body", w, h, scrollY: true }, [ui.box({ key: "in", w, h: top + rows * sh }, [
        ...heads.map((name, i) => (i % every === 0 ? ui.box({ key: "h" + String(i), pin: { left: left + i * sw, top: 0 }, w: sw * every, h: 16 }, [small(name, "t", { size: 10.5 })]) : null)).filter((node) => node !== null),
        ...names.map((name, i) => ui.box({ key: "n" + String(i), pin: { left: 0, top: top + i * sh + sh / 2 - 8 }, w: left - 6, h: 16 }, [small(name, "t", { size: 10.5 })])),
        ...cells.filter((cell) => cell.x >= skip).map((cell) => ui.box({
          key: "c" + String(cell.x) + ":" + String(cell.y), pin: { left: left + (cell.x - skip) * sw, top: top + cell.y * sh }, w: sw - 2, h: sh - 2, radius: Math.min(4, sw / 4), fill: shade(cell.value), help: cell.name + ": " + number(cell.value),
        })),
      ])]);
    },

    board(card, w, h) {
      const columns = card.data.columns;
      const wide = Math.max(150, Math.floor((w - (columns.length - 1) * 8) / columns.length));
      const base = "board:" + card.id;
      const move = (title, from, to) => deps.edit((doc) => M.byHand(doc, card.id, "board", (data) => M.moveOnBoard(data, title, from, to), Date.now()));
      const lift = deps.lifted(card.id);
      // The column under the pointer follows from how far it went: `dx` counts from where it was pressed.
      const drag = (title, i, k) => (event) => {
        const dx = event.dx ?? 0;
        const now = deps.lifted(card.id);
        if (event.phase === "down") {
          return;
        }
        if (event.phase !== "up") {
          const to = Math.max(0, Math.min(columns.length - 1, i + Math.round(dx / (wide + 8))));
          if (now !== null ? now.to !== to : Math.abs(dx) + Math.abs(event.dy ?? 0) >= 4) {
            deps.lift({ id: card.id, i, k, to });
          }
        } else if (now !== null) {
          deps.lift(null);
          if (event.cancelled !== true) {
            move(title, i, now.to);
          }
        }
      };
      return ui.box({ key: "body", w, h, scrollX: wide * columns.length + (columns.length - 1) * 8 > w + 1 }, [ui.row({ key: "cols", h, gap: 8, align: "start" }, columns.map((column, i) => ui.col({ key: "c" + String(i), w: wide, h, shrink: false, radius: 8, fill: "surface-2", border: lift !== null && lift.to === i && lift.i !== i ? "accent" : undefined, pad: 8, gap: 6 }, [
        ui.row({ key: "head", w: "full", gap: 6, align: "center" }, [dot(hues()[i % 8], 7), line(column.name, "n", { size: 12, weight: "medium", grow: 1, w: 0 }), small(String(column.cards.length), "count")]),
        ui.col({ key: "cards", w: "full", grow: 1, h: 0, gap: 6, scrollY: true }, column.cards.map((item, k) => ui.col({
          key: base + ":" + String(i) + ":" + String(k), w: "full", shrink: false, radius: 6, cursor: "grab", onDrag: drag(item.title, i, k), opacity: lift !== null && lift.i === i && lift.k === k ? 0.5 : undefined, hover: "surface-hover", role: "button", focusable: true, label: item.title,
          // Without a mouse, or in a narrow card: the same from a menu.
          onPress: () => deps.lifted(card.id) === null && deps.pick(base + ":" + String(i) + ":" + String(k), columns.map((to, n) => ({ id: String(n), title: to.name, checked: n === i })), (id) => move(item.title, i, Number(id))), fill: deps.isDark() ? "surface-3" : "bg-base", border: "border-weak", px: 8, py: 6, gap: 2 }, [
          words(item.title, "t", { size: 12, wrap: true }),
          ...(item.note ? [words(item.note, "n", { size: 11, wrap: true, color: "text-weak" })] : []),
          ...(item.tag ? [ui.row({ key: "tag" }, [ui.box({ key: "b", px: 5, py: 1, radius: 4, fill: "surface-2" }, [small(item.tag, "t", { size: 10.5 })])])] : []),
        ]))),
      ])))]);
    },

    todo(card, w, h) {
      const items = card.data.items;
      const done = items.filter((item) => item.done).length;
      return ui.col({ key: "body", w, h, gap: 8 }, [
        ui.row({ key: "bar", w: "full", gap: 8, align: "center" }, [
          ui.box({ key: "track", w: Math.max(10, w - 56), h: 5, radius: 3, fill: "surface-3" }, [ui.box({ key: "fill", w: Math.max(10, w - 56) * (items.length === 0 ? 0 : done / items.length), h: 5, radius: 3, fill: "status-success" })]),
          small(String(done) + "/" + String(items.length), "n"),
        ]),
        deps.writing(card.id, null) ? field(card) : adder(card, t("dashboard.todo.add")),
        ui.col({ key: "items", w, grow: 1, h: 0, gap: 2, scrollY: true }, items.length === 0 ? [deps.nothing()] : items.map((item, i) => {
          const tick = () => cross(card, item, i);
          // The second press of a double click takes back the tick of the first.
          const press = deps.twice(card.id + ":" + String(i), tick, () => {
            tick();
            deps.write(card.id, i, item.text);
          });
          return lineOf(card, item, i, { px: 4, hover: "surface-hover", role: "checkbox", label: (item.done ? "✓ " : "") + item.text, focusable: true, onPress: press }, [circle(item)], []);
        })),
      ]);
    },

    list(card, w, h) {
      const { items, ordered } = card.data;
      const marks = items.some((item) => item.done !== undefined);
      const mark = (item, i) => (item.done !== undefined ? circle(item)
        : ordered ? words(String(i + 1) + ".", "mark", { color: "text-weaker" }) : ui.box({ key: "mark", w: marks ? 16 : 5, h: 19, center: true }, [ui.box({ key: "dot", w: 5, h: 5, radius: 3, fill: "text-weaker" })]));
      const writing = deps.writing(card.id, null);
      return ui.box({ key: "body", w, h }, [
        ui.col({ key: "all", w, h, gap: 4 }, [
          items.length === 0 ? null : ui.col({ key: "items", w, grow: 1, h: 0, scrollY: true }, items.map((item, i) => lineOf(card, item, i, { onPress: deps.twice(card.id + ":" + String(i), null, () => deps.write(card.id, i, item.text)) }, [mark(item, i)], [
            button("done", "check-small", t(item.done ? "dashboard.line.open" : "dashboard.line.done"), () => cross(card, item, i)),
          ]))),
          writing ? field(card) : items.length === 0 ? adder(card, t("dashboard.line.add")) : null,
        ].filter((node) => node !== null)),
        writing || items.length === 0 ? null : corner(card, button("add", "plus-small", t("dashboard.line.add"), () => deps.write(card.id, null, ""))),
      ].filter((node) => node !== null));
    },

    text(card, w, h) {
      if (deps.writing(card.id, "text")) {
        return deps.textField(card, w, h);
      }
      return ui.box({ key: "body", w, h }, [
        ui.box({ key: "words", w, h, scrollY: true, onPress: deps.twice(card.id, null, () => deps.writeText(card)) }, [card.data.markdown === "" ? deps.nothing() : ui.markdown({ key: "md", source: card.data.markdown, size: 13, w: "full", ...(deps.onPaper() ? { open: deps.open } : {}) })]),
        corner(card, button("edit", "edit", t("dashboard.line.edit"), () => deps.writeText(card))),
      ]);
    },

    countdown(card, w, h) {
      const left = moment(card.data.to) - Date.now();
      const past = left <= 0;
      const minutes = Math.floor(Math.abs(left) / 60000);
      const parts = [[Math.floor(minutes / 1440), "days"], [Math.floor(minutes / 60) % 24, "hours"], [minutes % 60, "minutes"]];
      const shown = parts[0][0] > 0 ? parts : parts.slice(1);
      const size = Math.max(20, Math.min(44, w / (shown.length * 2.4), h * 0.42));
      return ui.col({ key: "body", w, h, center: true, gap: 8 }, [
        past ? ui.text(t("dashboard.past"), { key: "past", size: 22, weight: "semibold", color: "text-strong" })
          : ui.row({ key: "parts", gap: size * 0.5 }, shown.map(([n, name]) => ui.col({ key: name, align: "center", gap: 0 }, [
            ui.text(String(n), { key: "n", size, weight: "semibold", color: "text-strong" }), small(t("dashboard." + name), "u"),
          ]))),
        small((card.data.label ? card.data.label + " · " : "") + deps.date(moment(card.data.to)), "label", { size: 12, textAlign: "center", w: "full" }),
      ]);
    },

    callout(card, w, h) {
      const color = TONE[card.data.tone ?? "info"];
      return ui.row({ key: "body", w, h, gap: 12, align: "stretch" }, [
        ui.box({ key: "bar", w: 3, radius: 2, fill: color, shrink: false }),
        ui.col({ key: "in", grow: 1, w: 0, h, gap: 6, scrollY: true, justify: "center" }, [
          words(card.data.text, "t", { size: h >= 110 && card.data.text.length < 140 ? 17 : 14, wrap: true, color: "text-strong", selectable: true }),
          ...(card.data.by ? [small(card.data.by, "by", { size: 12 })] : []),
        ]),
      ]);
    },

    funnel(card, w, h) {
      const items = card.data.items;
      const top = Math.max(...items.map((item) => item.value)) || 1;
      const row = Math.max(34, Math.min(58, h / items.length));
      return page(w, h, 0, items.map((item, i) => {
        const before = i === 0 ? null : items[i - 1].value;
        const long = Math.max(3, (item.value / top) * w);
        return ui.col({ key: "i" + String(i), w: "full", h: row, gap: 4, shrink: false }, [
          ui.row({ key: "top", w: "full", gap: 8 }, [
            line(item.label, "l", { size: 12, grow: 1, w: 0 }),
            ...(before ? [small(String(Math.round((item.value / before) * 100)) + "%", "share", { size: 12, help: t("dashboard.ofBefore") })] : []),
            line(deps.say(card.data.unit)(item.value), "v", { size: 12, weight: "medium", color: "text-strong" }),
          ]),
          ui.box({ key: "bar", w: long, h: Math.max(8, Math.min(20, row - 26)), radius: 4, fill: hues()[0], opacity: 1 - (i / items.length) * 0.55 }),
        ]);
      }));
    },

    ranking: (card, w, h) => page(w, h, 2, card.data.items.map((item, i) => ui.row({ key: "i" + String(i), w: "full", gap: 10, py: 5, align: "center", shrink: false }, [
      ui.box({ key: "n", w: 20, h: 20, radius: 6, center: true, fill: i < 3 ? hues()[0] + ["ff", "a6", "66"][i] : "surface-2", shrink: false }, [ui.text(String(i + 1), { key: "t", size: 11, weight: "semibold", color: i === 0 ? "#ffffff" : i < 3 ? "text-strong" : "text-weak" })]),
      ui.col({ key: "text", grow: 1, w: 0 }, [line(item.label, "l", { help: item.label }), ...(item.note ? [small(item.note, "n")] : [])]),
      ...(deps.change(item, "delta") === null ? [] : [deps.change(item, "delta")]),
      line(deps.say(card.data.unit)(item.value), "v", { weight: "medium", color: "text-strong", shrink: false }),
    ]))),

    links: (card, w, h) => page(w, h, 2, card.data.items.map((item, i) => ui.row({
      key: "i" + String(i), w: "full", gap: 9, px: 6, py: 6, radius: 6, align: "center", shrink: false, hover: "surface-hover", role: "link", focusable: true, label: item.title, help: item.url, onPress: () => deps.open(item.url),
    }, [
      ui.icon("link", { key: "i", size: 15, color: "text-weak" }),
      ui.col({ key: "text", grow: 1, w: 0 }, [line(item.title, "t"), small(item.note ?? item.url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/.*$/, ""), "n")]),
    ]))),

    buttons: (card, w, h) => page(w, h, 0, [ui.row({ key: "row", w: "full", gap: 8, wrap: true, shrink: false }, card.data.items.map((item, i) => {
      const sent = deps.pressed(card.id, i);
      return ui.button({ key: "b" + String(i), text: sent ? t("dashboard.sent") : item.label, help: item.ask, disabled: sent, variant: i === 0 ? "primary" : "secondary", onPress: () => deps.press(card.id, i, item.ask) });
    }))]),
  };
};
