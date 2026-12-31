// The dashboard's two windows: what a card's code may do, read before it is allowed, and the values a card has had.
const ui = require("@opencode/ui");
const M = require("./dashboard-model");
const Charts = require("./dashboard-charts");
const Fields = require("./fields");

const POINTS = 60; // of a history's chart

/** @param {any} deps { ctx, t, changed, doc, isDark, code, nameOf(card), when(ms), every(minutes), number(n), history(id), allow(id, sign), refuse(id), remove(id), fail(text) } */
module.exports = function createDialogs(deps) {
  const { t } = deps;
  const HISTORY = deps.pre === "mine" ? "mineHistory" : "dashHistory";
  const dialog = () => deps.ctx.GetService("Dialog");
  let open = null; // the card on screen, the code as it was when it opened, and a field for each key it asks for
  const known = new Map(); // key + site -> whether the user gave it

  const line = (words, key, more) => ui.text(words, { key, size: 12, color: "text-weak", wrap: true, w: "full", ...more });
  const page = (children) => ui.col({ key: "page", w: "full", gap: 14, pad: 18 }, children.filter((node) => node !== null));

  async function review(id) {
    const card = deps.doc().cards.find((item) => item.id === id);
    if (card?.update === undefined) {
      return;
    }
    open = { id, sign: M.signature(card.update), fields: Object.fromEntries(Object.keys(card.update.keys ?? {}).map((name) => [name, Fields.create(deps.ctx, "")])) };
    dialog().Open("dashCode", { id });
    for (const [name, site] of Object.entries(card.update.keys ?? {})) {
      known.set(name + "@" + site, (await deps.code.keyOf(name, site)) !== null);
    }
    deps.changed.Fire();
  }

  async function allow(card) {
    const mine = open;
    for (const [name, site] of Object.entries(card.update.keys ?? {})) {
      const typed = mine.fields[name].Text().trim();
      if (typed !== "") {
        if (!(await deps.code.setKey(name, site, typed))) {
          deps.fail(t("dashboard.code.noKeyring"));
          return;
        }
        mine.fields[name].SetText("");
        known.set(name + "@" + site, true);
      } else if (known.get(name + "@" + site) !== true) {
        deps.fail(t("dashboard.code.keyMissing", { name }));
        return;
      }
    }
    dialog().Close();
    deps.allow(card.id, mine.sign);
  }

  function code() {
    const card = deps.doc().cards.find((item) => item.id === open?.id);
    if (card?.update === undefined) {
      return page([line(t("dashboard.code.gone"), "gone")]);
    }
    const update = card.update;
    if (M.signature(update) !== open.sign) {
      // Its bot wrote it again meanwhile: what was read is not what would be allowed.
      return page([line(t("dashboard.code.changed"), "changed", { color: "status-warning" }), ui.row({ key: "do", w: "full", justify: "end" }, [ui.button({ key: "again", text: t("dashboard.code.read"), variant: "primary", onPress: () => review(card.id) })])]);
    }
    const list = (key, icon, title, items, color) => (items === undefined ? null : ui.row({ key, w: "full", gap: 10, align: "start" }, [
      ui.box({ key: "i", w: 16, h: 18, center: true, shrink: false }, [ui.icon(icon, { key: "i", size: 14, color: color ?? "text-weak" })]),
      ui.col({ key: "c", grow: 1, w: 0, minW: 0, gap: 2 }, [
        ui.text(title, { key: "t", size: 12, weight: "medium", color: color ?? "text-strong", wrap: true }),
        ...items.map((item, i) => ui.text(item, { key: "l" + String(i), size: 12, mono: true, color: "text-base", wrap: true, selectable: true })),
      ]),
    ]));
    const shown = (part) => (/[\s"]/.test(part) || part === "" ? JSON.stringify(part) : part);
    const keys = Object.entries(update.keys ?? {});
    const nothing = [update.reads, update.hosts, update.runs].every((item) => item === undefined);
    return page([
      ui.text(t("dashboard.code.heading", { title: card.title }), { key: "title", size: 15, weight: "semibold", color: "text-strong", wrap: true }),
      line(update.every === undefined ? t("dashboard.code.about.hand", { name: deps.nameOf(card) }) : t("dashboard.code.about", { name: deps.nameOf(card), every: deps.every(update.every) }), "about", { size: 13, color: "text-base" }),
      ui.col({ key: "may", w: "full", gap: 10, pad: 12, radius: 8, fill: "surface-1", border: "border-weak" }, [
        nothing ? line(t("dashboard.code.nothing"), "nothing", { color: "text-base" }) : null,
        list("reads", "folder", t("dashboard.code.reads"), update.reads),
        list("hosts", "globe", t("dashboard.code.hosts"), update.hosts),
        list("runs", "terminal", t("dashboard.code.runs"), update.runs?.map((item) => item.map(shown).join(" ")), "status-warning"),
        line(t(update.runs === undefined ? "dashboard.code.else" : "dashboard.code.else.runs"), "else"),
      ].filter((node) => node !== null)),
      ...keys.map(([name, site]) => ui.col({ key: "key:" + name, w: "full", gap: 5 }, [
        ui.text(t("dashboard.code.key", { name, site }), { key: "t", size: 12, weight: "medium", color: "text-strong", wrap: true }),
        ui.field({ key: "dash-key-" + name, editor: open.fields[name], w: "full", secure: true, placeholder: t(known.get(name + "@" + site) === true ? "dashboard.code.key.saved" : "dashboard.code.key.new") }),
        line(t("dashboard.code.key.where", { site }), "w"),
      ])),
      ui.col({ key: "code", w: "full", gap: 5 }, [
        ui.text(t("dashboard.code.text"), { key: "t", size: 12, weight: "medium", color: "text-strong" }),
        ui.box({ key: "box", w: "full", maxH: 260, scrollY: true, radius: 8, border: "border-weak" }, [ui.code({ key: "source", content: update.code, language: "javascript", lineNumbers: true, wrap: true, w: "full" })]),
      ]),
      ui.row({ key: "do", w: "full", gap: 8, justify: "end" }, [
        ui.button({ key: "no", text: t(card.approved === true ? "dashboard.code.stop" : "dashboard.code.no"), variant: "ghost", onPress: () => {
          dialog().Close();
          deps.refuse(card.id);
        } }),
        card.approved === true
          ? ui.button({ key: "close", text: t(keys.length > 0 ? "dashboard.save" : "dashboard.close"), variant: "primary", onPress: () => (keys.length > 0 ? allow(card) : dialog().Close()) })
          : ui.button({ key: "yes", text: t("dashboard.code.yes"), variant: "primary", onPress: () => allow(card) }),
      ]),
    ]);
  }

  // ---------------------------------------------------------------- history

  /** At most POINTS of them, the last of each stretch, so the newest is always there. */
  const fewer = (points) => (points.length <= POINTS ? points : Array.from({ length: POINTS }, (_, i) => points[Math.ceil(((i + 1) * points.length) / POINTS) - 1]));

  function past(props) {
    const card = deps.doc().cards.find((item) => item.id === props?.data?.id);
    const series = Object.entries(deps.history(props?.data?.id ?? "") ?? {}).filter(([, points]) => points.length > 1);
    if (card === undefined || series.length === 0) {
      return page([line(t("dashboard.nothing"), "none")]);
    }
    const unit = card.data.unit;
    const say = (value) => (typeof value !== "number" ? String(value) : unit === undefined ? deps.number(value) : unit === "%" ? deps.number(value) + "%" : /^[$€£¥]$/.test(unit) ? unit + deps.number(value) : deps.number(value) + " " + unit);
    const width = Math.max(260, (props.width ?? 480) - 36); // a medium dialog is 480 wide
    return page([ui.text(t("dashboard.history"), { key: "title", size: 15, weight: "semibold", color: "text-strong" }), ui.col({ key: "all", w: "full", gap: 18, maxH: 520, scrollY: true }, series.map(([name, points], i) => {
      const few = fewer(points);
      const values = points.map((point) => point[1]);
      return ui.col({ key: "s" + String(i), w: "full", gap: 6, shrink: false }, [
        ui.row({ key: "top", w: "full", gap: 8, align: "center" }, [
          ui.text(name === "" ? card.title : name, { key: "n", size: 13, weight: "semibold", color: "text-strong", grow: 1, w: 0, minW: 0, noWrap: true, truncate: true }),
          ui.text(t("dashboard.history.range", { low: say(Math.min(...values)), high: say(Math.max(...values)) }), { key: "r", size: 12, color: "text-weak", noWrap: true }),
        ]),
        Charts.draw({ kind: "line", labels: few.map((point) => deps.when(point[0])), series: [{ name: name === "" ? card.title : name, values: few.map((point) => point[1]) }], unit }, width, series.length === 1 ? 260 : 160, {
          dark: deps.isDark(), say, other: "", short: (value) => {
            const [size, letter] = M.compact(value);
            return deps.number(size) + letter;
          },
        }),
      ]);
    }))]);
  }

  return {
    review,
    showHistory: (id) => dialog().Open(HISTORY, { id }),
    specs: [
      { id: "dashCode", title: t("dashboard.code.title"), size: "medium", render: () => (deps.changed.Version(), Object.values(open?.fields ?? {}).forEach((field) => field.Version()), code()) },
      { id: HISTORY, title: t("dashboard.history"), size: "medium", render: (_view, props) => (deps.changed.Version(), past(props)) },
    ],
  };
};
