// The dashboard's data, with no host in it: what a card may hold, who may change it, and where it goes on the grid.
// dashboard.js keeps it in the store and gives the bots their tools; dashboard-view.js draws it.
//
// The document is { v, home?, homes?, tabs: [{ id, name, bot?, project?, quiet? }], cards: [card] }. It holds several Fridges:
// General and one for each bot. `bot` says whose a tab is, and a card's `in` whose Fridge it is in ("" or none: General),
// which is not who keeps it up to date (`owner`). `home` is the name the user gave General's first page, `homes` the ones
// of the bots', `project` the only one a tab is shown in, and `quiet` keeps it off the sidebar. The order of `cards` is the order on the grid. It is saved
// as one JSON text: the store hands lists back as index-keyed objects, and a card's data is lists inside lists.

const D = {};

D.COLS = 12;
D.ROW = 40; // points of one row, without the gap
D.GAP = 10;
D.MIN = { w: 2, h: 2 };
D.MAX_H = 24;
D.MAX_CARDS = 1000; // the document is one store value, rewritten on every change
const MAX_TEXT = 8000;
D.MAX_TEXT = MAX_TEXT;
const MAX_PROGRAM = 20000;
const MAX_PAGE = 200000; // a free card's html, and its values
D.MAX_SAVED = 100000;

// [columns, rows] by name, for the card's menu.
D.SIZES = { small: [3, 3], wide: [6, 3], tall: [3, 6], large: [6, 6], full: [12, 6], fullTall: [12, 10] };
const DEFAULT_SIZE = { number: [3, 3], stats: [6, 3], chart: [6, 6], table: [6, 6], list: [4, 6], text: [6, 6], progress: [4, 4], gauge: [3, 4], status: [4, 5],
  timeline: [4, 7], calendar: [7, 8], heatmap: [8, 5], board: [12, 7], todo: [4, 6], countdown: [4, 3], callout: [6, 3], funnel: [5, 6], ranking: [4, 6],
  links: [4, 5], buttons: [4, 3], image: [4, 6], betterui: [6, 8], app: [6, 8] };
D.TYPES = Object.keys(DEFAULT_SIZE);
/** How each type's data looks, for the bots. The skill (dashboard-skill.js) says when to use which. */
D.FORMATS = {
  number: "{value, label?, unit?, delta?, good?: up|down, trend?: [numbers]}",
  stats: "{items: [1-6 of the number format, each with label]}",
  chart: "{kind: bar|column|line|area|donut, labels, series: [{name, values}], unit?, stacked? (column)}; bar is horizontal; one unit per chart",
  table: "{columns: [names], rows: [[cells]]}",
  list: "{items: [{text, note?, done?}], ordered?}; the user may cross off, change, add and remove lines",
  text: "{markdown}",
  progress: "{items: [{label, value, max?, unit?}]}",
  gauge: "{value, min?, max?, warn?, bad?, label?, unit?}; bad below warn means low is bad",
  status: "{items: [{label, state: ok|warn|down|busy|off, note?}]}",
  timeline: "{items: [{when, title, note?, state?: done|now|next}]}",
  calendar: "{month?: 2026-12, events: [{date: 2026-12-30, title, color?: 1-8}]}; without month, the current one",
  heatmap: "{from: 2026-01-01, values: [one per day], unit?} or {rows: [names], columns: [names], values: [[numbers]], unit?}",
  board: "{columns: [{name, cards: [{title, note?, tag?}]}]}",
  todo: "{items: [{text, note?, done?}]}; the user ticks them: read the card to see what is done",
  countdown: "{to: 2027-01-15T18:00:00-06:00, label?}",
  callout: "{text, by?, tone?: info|good|warn|bad}",
  funnel: "{items: [{label, value}], unit?}, first step first",
  ranking: "{items: [{label, value, delta?, note?}], unit?}, best first",
  links: "{items: [{title, url, note?}]}",
  buttons: "{items: [{label, ask}]}; a press sends you ask as a message",
  image: "{file, fit?: contain|cover}: file is the whole path of a picture on this computer; the card keeps a copy. The title is its caption. From the web, download it first",
  betterui: "{program}: a BetterUI program (its syntax is in the betterui skill) for what the others cannot show; no title inside, no text fields, no videos",
  app: "{html, values?, hosts?}: a page you program, for anything the others cannot do. html: a whole page in one text, with its CSS and JavaScript inside; it reads card.values. values: any JSON, sent alone to update it. hosts: names it reads from over https, which the user must allow",
};
/** How each type takes a change without sending all its data again: the types not here take `data` alone. */
D.EDITS = {
  "stats, list, todo, progress, status, timeline, funnel, ranking, links, buttons": "items, named by their label, text or title",
  calendar: "events, named by their title",
  table: "rows, named by their first cell; set takes the whole row",
  board: "cards, named by their title; add takes {column, title, note?, tag?}; set with column moves the card",
  chart: "points: add and set take [{label, values: [one per series]}], remove takes labels",
  heatmap: "days (only with from): add takes numbers",
  number: "add takes [new value]: the old one goes to the trend",
};
/** The copy of a picture, in the plugin's folder: dashboard-pictures.js makes it before the card is written. */
D.PICTURE = /^p[a-z0-9]{8,40}\.img$/;
D.CHARTS = ["bar", "column", "line", "area", "donut"];

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

// Lists that crossed the host as { "0": …, "1": … } are lists again.
function plain(value) {
  if (Array.isArray(value)) {
    return value.map(plain);
  }
  if (!isObject(value)) {
    return value;
  }
  const keys = Object.keys(value);
  if (keys.length > 0 && keys.every((key, i) => key === String(i))) {
    return keys.map((key) => plain(value[key]));
  }
  return Object.fromEntries(keys.map((key) => [key, plain(value[key])]));
}
D.plain = plain;
D.given = (value) => given(value);

D.empty = () => ({ v: 1, tabs: [], cards: [] });

/** A saved card that can be drawn. One without a size would have no place on the grid. */
const whole = (card) => isObject(card) && typeof card.id === "string" && isObject(card.data) && card.w > 0 && card.h > 0;

/** The saved text as a document. Text that cannot be read is an empty dashboard, never an error on screen. */
D.read = (text, bots = []) => {
  let doc = null;
  try {
    doc = typeof text === "string" && text !== "" ? JSON.parse(text) : null;
  } catch {
    // Not a document.
  }
  if (!isObject(doc) || !Array.isArray(doc.cards)) {
    return bots.length === 0 ? D.empty() : { ...D.empty(), v: 2 };
  }
  const tabs = Array.isArray(doc.tabs) ? doc.tabs.filter((tab) => isObject(tab) && typeof tab.id === "string" && typeof tab.name === "string") : [];
  const known = new Map(tabs.map((tab) => [tab.id, tab.bot]));
  const made = {
    v: doc.v === 2 ? 2 : 1,
    ...(typeof doc.home === "string" && doc.home !== "" ? { home: doc.home } : {}),
    ...(isObject(doc.homes) ? { homes: doc.homes } : {}),
    tabs,
    cards: doc.cards.filter(whole).map((card) => {
      const tab = known.has(card.tab) ? card.tab : "";
      const place = tab === "" ? card.in : known.get(tab) ?? (doc.v === 2 ? "" : undefined); // a tab says whose it is
      return tab === card.tab && place === card.in ? card : given({ ...card, tab, in: place });
    }),
  };
  // Without bots there is one Fridge, and nothing to share out. None read yet is not the same as none left.
  return bots.length === 0 ? made : adopt(made.v === 2 ? made : split(made, bots), bots);
};

/** Whose Fridge a card is in: a bot's id, or "" for General. */
const fridge = (card) => card.in ?? "";
D.fridge = fridge;
/** The same for a tab. */
D.tabOwner = (tab) => tab.bot ?? "";

/** What the user called the first page of a Fridge, or undefined. */
D.homeName = (doc, place = "") => (place === "" ? doc.home : Object.hasOwn(doc.homes ?? {}, place) ? doc.homes[place] : undefined);
D.nameHome = (doc, place, name) => (place === "" ? { ...doc, home: name } : { ...doc, homes: { ...doc.homes, [place]: name } });

/**
 * A document of before each bot had its own Fridge: the tabs were everybody's, and a bot's page only hid the cards of others.
 * Each card goes to the Fridge of its bot. A tab two bots used becomes one for each.
 */
function split(doc, bots) {
  const placeOf = (card) => (bots.includes(card.owner?.bot) ? card.owner.bot : "");
  const taken = new Set(doc.tabs.map((tab) => tab.id));
  const first = doc.cards.filter((card) => card.tab === "").map(placeOf);
  const tabs = [];
  const goes = new Map(); // old tab + Fridge -> new tab
  for (const tab of doc.tabs) {
    const inside = doc.cards.filter((card) => card.tab === tab.id);
    const places = [...new Set(inside.map(placeOf))];
    for (const [i, place] of (places.length === 0 ? [""] : places).entries()) {
      // A page called as its bot is that bot's first one.
      const called = inside.find((card) => placeOf(card) === place)?.owner?.name;
      if (place !== "" && !first.includes(place) && called?.toLowerCase() === tab.name.toLowerCase()) {
        goes.set(tab.id + "\n" + place, "");
        continue;
      }
      const id = i === 0 ? tab.id : freeId(tab.id, taken);
      taken.add(id);
      goes.set(tab.id + "\n" + place, id);
      tabs.push(given({ ...tab, id, bot: place === "" ? undefined : place }));
    }
  }
  // The name of the first page was for whoever had it alone.
  const { home, ...rest } = doc;
  const alone = first.length > 0 && first[0] !== "" && first.every((place) => place === first[0]) ? first[0] : "";
  return {
    ...rest, v: 2, tabs, ...(home === undefined ? {} : alone === "" ? { home } : { homes: { [alone]: home } }),
    cards: doc.cards.map((card) => ({ ...card, in: placeOf(card), tab: card.tab === "" ? "" : goes.get(card.tab + "\n" + placeOf(card)) })),
  };
}

/** The Fridges of bots that are gone go to General: their tabs as they are, and their first page as a tab with the bot's name. */
function adopt(doc, bots) {
  const gone = new Set([...doc.tabs.map(D.tabOwner), ...doc.cards.map(fridge)].filter((place) => place !== "" && !bots.includes(place)));
  let next = doc;
  for (const place of gone) {
    next = { ...next, tabs: next.tabs.map((tab) => (tab.bot === place ? given({ ...tab, bot: undefined }) : tab)) };
    const loose = next.cards.filter((card) => fridge(card) === place && card.tab === "");
    let id = "";
    if (loose.length > 0) {
      const name = D.homeName(doc, place) ?? loose.find((card) => card.owner?.bot === place)?.owner.name ?? place;
      id = freeId(slug(name), new Set(next.tabs.map((tab) => tab.id)));
      next = { ...next, tabs: [...next.tabs, { id, name: String(name).slice(0, 32) }] };
    }
    next = { ...next, cards: next.cards.map((card) => (fridge(card) === place ? { ...card, in: "", tab: card.tab === "" ? id : card.tab } : card)) };
  }
  return next;
}

/** Saved text that is there but cannot be read, or not all of it: it is put aside before anything is written over it. */
D.broken = (text) => {
  if (typeof text !== "string" || text === "") {
    return false;
  }
  try {
    const doc = JSON.parse(text);
    return !isObject(doc) || !Array.isArray(doc.cards) || !doc.cards.every(whole);
  } catch {
    return true;
  }
};

/** A moment as milliseconds. A day alone is the user's midnight, not Greenwich's. */
D.moment = (to) => {
  const alone = /^(\d{4})-(\d\d)-(\d\d)$/.exec(to);
  return alone === null ? Date.parse(to) : new Date(Number(alone[1]), Number(alone[2]) - 1, Number(alone[3])).getTime();
};

/** Older than its bot said it may get. */
D.stale = (card, now) => card.fresh !== undefined && now - card.updated > card.fresh * 60000;

// ---------------------------------------------------------------- what a card may hold

class Bad extends Error {}
const bad = (path, why) => {
  throw new Bad(path + ": " + why);
};

function text(value, path, max, optional) {
  if (value === undefined || value === null) {
    if (optional) {
      return undefined;
    }
    bad(path, "is missing. Send a text.");
  }
  if (typeof value !== "string" && typeof value !== "number") {
    bad(path, "must be a text.");
  }
  const out = String(value).trim();
  if (out.length > max) {
    bad(path, String(out.length) + " characters, the limit is " + String(max) + ". Shorten it.");
  }
  if (!optional && out === "") {
    bad(path, "is empty.");
  }
  return out;
}

function number(value, path) {
  // "16797" and "16797.5" are numbers a model wrote as text. "16,797" is not guessed: it means two things.
  const out = typeof value === "string" && /^\s*-?\d+(\.\d+)?\s*$/.test(value) ? Number(value) : value;
  if (typeof out !== "number" || !Number.isFinite(out)) {
    bad(path, "must be a plain number such as 16797.5, without separators or units.");
  }
  return out;
}

function list(sent, path, min, max) {
  // An empty list crosses the host as an empty object.
  const value = isObject(sent) && Object.keys(sent).length === 0 ? [] : sent;
  if (!Array.isArray(value)) {
    bad(path, "must be a list.");
  }
  if (value.length < min || value.length > max) {
    bad(path, String(value.length) + " items, it takes " + String(min) + " to " + String(max) + ".");
  }
  return value;
}

function only(value, path, names) {
  if (!isObject(value)) {
    bad(path, "must be an object with " + names.join(", ") + ".");
  }
  const extra = Object.keys(value).filter((name) => !names.includes(name));
  if (extra.length > 0) {
    bad(path + "." + extra[0], "is not a field here. Fields: " + names.join(", ") + ".");
  }
  return value;
}

/** Drops the fields that were not given, so a saved card holds no empty ones. */
const given = (value) => Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined));

const FIGURE = ["value", "label", "unit", "delta", "good", "trend"];
function figure(value, path) {
  only(value, path, FIGURE);
  if (value.good !== undefined && value.good !== "up" && value.good !== "down") {
    bad(path + ".good", 'must be "up" or "down": the direction that is good news.');
  }
  const numeric = typeof value.value === "number" || (typeof value.value === "string" && /^\s*-?\d+(\.\d+)?\s*$/.test(value.value));
  return given({
    value: numeric ? number(value.value, path + ".value") : text(value.value, path + ".value", 24),
    label: text(value.label, path + ".label", 60, true),
    unit: text(value.unit, path + ".unit", 12, true),
    delta: value.delta === undefined || value.delta === null ? undefined
      : typeof value.delta === "number" ? number(value.delta, path + ".delta") : text(value.delta, path + ".delta", 32),
    good: value.good,
    trend: value.trend === undefined || value.trend === null ? undefined
      : list(value.trend, path + ".trend", 2, 120).map((item, i) => number(item, path + ".trend[" + String(i) + "]")),
  });
}

/** { items } with every one read by `one`. */
function rows(data, most, one, least = 1) {
  only(data, "data", ["items"]);
  return { items: list(data.items, "data.items", least, most).map((item, i) => one(item, "data.items[" + String(i) + "]", i)) };
}

const oneOf = (value, path, names) => (names.includes(value) ? value : bad(path, "must be one of " + names.join(", ") + "."));

// 2026-02-31 is read as the 3rd of March by some engines.
function realDay(value) {
  const at = Date.parse(value + "T00:00:00Z");
  return Number.isFinite(at) && new Date(at).toISOString().slice(0, 10) === value;
}

function day(value, path) {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\d$/.test(value) || !realDay(value)) {
    bad(path, "must be a day such as 2026-12-30.");
  }
  return value;
}

/** The line with these words before the change. Of two equal ones, each keeps its own. */
const before = (old, i, words) => (old?.items?.[i]?.text === words ? old.items[i] : old?.items?.find((line) => line.text === words));

const DATA = {
  number: (data) => figure(data, "data"),

  stats(data) {
    only(data, "data", ["items"]);
    return { items: list(data.items, "data.items", 1, 6).map((item, i) => {
      const path = "data.items[" + String(i) + "]";
      const out = figure(item, path);
      if (out.label === undefined || out.label === "") {
        bad(path + ".label", "is missing: say what the number is.");
      }
      return out;
    }) };
  },

  chart(data) {
    only(data, "data", ["kind", "labels", "series", "values", "unit", "stacked"]);
    if (!D.CHARTS.includes(data.kind)) {
      bad("data.kind", "must be one of " + D.CHARTS.join(", ") + ".");
    }
    const labels = list(data.labels, "data.labels", 1, 60).map((item, i) => text(item, "data.labels[" + String(i) + "]", 40));
    const given2 = data.series === undefined && data.values !== undefined ? [{ values: data.values }] : data.series;
    const series = list(given2, "data.series", 1, data.kind === "donut" ? 1 : 8).map((item, i) => {
      const path = "data.series[" + String(i) + "]";
      only(item, path, ["name", "values"]);
      const values = list(item.values, path + ".values", 1, 60).map((v, k) => {
        const n = number(v, path + ".values[" + String(k) + "]");
        if (data.kind === "donut" && n < 0) {
          bad(path + ".values[" + String(k) + "]", "is negative: a donut shows parts of a whole. Use bar.");
        }
        return n;
      });
      if (values.length !== labels.length) {
        bad(path + ".values", String(values.length) + " values for " + String(labels.length) + " labels. They must be the same count.");
      }
      return given({ name: text(item.name, path + ".name", 40, true), values });
    });
    if (series.length > 1 && series.some((item) => !item.name)) {
      bad("data.series", "with more than one series each needs a name.");
    }
    const stacked = data.stacked === true && data.kind === "column" && series.length > 1;
    if (stacked && series.some((item) => item.values.some((value) => value < 0))) {
      bad("data.stacked", "takes no negative values.");
    }
    return given({ kind: data.kind, labels, series, unit: text(data.unit, "data.unit", 12, true), stacked: stacked ? true : undefined });
  },

  table(data) {
    only(data, "data", ["columns", "rows"]);
    const columns = list(data.columns, "data.columns", 1, 10).map((item, i) => text(item, "data.columns[" + String(i) + "]", 40));
    const rows = list(data.rows, "data.rows", 0, 200).map((row, i) => {
      const path = "data.rows[" + String(i) + "]";
      const cells = list(row, path, 0, 60);
      if (cells.length !== columns.length) {
        bad(path, String(cells.length) + " cells for " + String(columns.length) + " columns.");
      }
      return cells.map((cell, k) => (typeof cell === "number" ? number(cell, path) : text(cell, path + "[" + String(k) + "]", 200, true) ?? ""));
    });
    return { columns, rows };
  },

  list(data, old) {
    only(data, "data", ["items", "ordered"]);
    return given({
      items: list(data.items, "data.items", 0, 500).map((sent, i) => {
        const path = "data.items[" + String(i) + "]";
        const item = typeof sent === "string" ? { text: sent } : sent;
        only(item, path, ["text", "note", "done", "by"]);
        const words = text(item.text, path + ".text", 300);
        const was = before(old, i, words); // what the user crossed off stays so
        return given({ text: words, note: text(item.note, path + ".note", 200, true), done: typeof item.done === "boolean" ? item.done : was?.done, by: was?.by });
      }),
      ordered: data.ordered === true ? true : undefined,
    });
  },

  text(data) {
    only(data, "data", ["markdown"]);
    return { markdown: text(data.markdown, "data.markdown", MAX_TEXT) };
  },

  progress(data) {
    only(data, "data", ["items"]);
    return { items: list(data.items, "data.items", 1, 20).map((item, i) => {
      const path = "data.items[" + String(i) + "]";
      only(item, path, ["label", "value", "max", "unit"]);
      const max = item.max === undefined ? 100 : number(item.max, path + ".max");
      if (max <= 0) {
        bad(path + ".max", "must be more than 0.");
      }
      return given({ label: text(item.label, path + ".label", 60), value: number(item.value, path + ".value"), max, unit: text(item.unit, path + ".unit", 12, true) });
    }) };
  },

  gauge(data) {
    only(data, "data", ["value", "min", "max", "warn", "bad", "label", "unit"]);
    const min = data.min === undefined ? 0 : number(data.min, "data.min");
    const max = data.max === undefined ? 100 : number(data.max, "data.max");
    if (max <= min) {
      bad("data.max", "must be more than min.");
    }
    const limit = (name) => (data[name] === undefined || data[name] === null ? undefined : number(data[name], "data." + name));
    return given({ value: number(data.value, "data.value"), min, max, warn: limit("warn"), bad: limit("bad"), label: text(data.label, "data.label", 60, true), unit: text(data.unit, "data.unit", 12, true) });
  },

  status: (data) => rows(data, 60, (item, path) => {
    only(item, path, ["label", "state", "note"]);
    return given({ label: text(item.label, path + ".label", 60), state: oneOf(item.state, path + ".state", ["ok", "warn", "down", "busy", "off"]), note: text(item.note, path + ".note", 120, true) });
  }),

  timeline: (data) => rows(data, 60, (item, path) => {
    only(item, path, ["when", "title", "note", "state"]);
    return given({
      when: text(item.when, path + ".when", 30), title: text(item.title, path + ".title", 120), note: text(item.note, path + ".note", 300, true),
      state: item.state === undefined ? "next" : oneOf(item.state, path + ".state", ["done", "now", "next"]),
    });
  }),

  calendar(data) {
    only(data, "data", ["month", "events"]);
    if (data.month !== undefined && !/^\d{4}-(0[1-9]|1[0-2])$/.test(data.month)) {
      bad("data.month", "must look like 2026-12. Leave it out for the current month.");
    }
    return given({ month: data.month, events: list(data.events, "data.events", 0, 300).map((item, i) => {
      const path = "data.events[" + String(i) + "]";
      only(item, path, ["date", "title", "color"]);
      return given({ date: day(item.date, path + ".date"), title: text(item.title, path + ".title", 80), color: item.color === undefined ? undefined : clamp(Math.round(number(item.color, path + ".color")), 1, 8) });
    }) });
  },

  heatmap(data) {
    only(data, "data", ["from", "values", "rows", "columns", "unit"]);
    const unit = text(data.unit, "data.unit", 12, true);
    if (data.from !== undefined) {
      return given({ from: day(data.from, "data.from"), values: list(data.values, "data.values", 1, 400).map((item, i) => number(item, "data.values[" + String(i) + "]")), unit });
    }
    const names = (key, most) => list(data[key], "data." + key, 1, most).map((item, i) => text(item, "data." + key + "[" + String(i) + "]", 24));
    const [across, down] = [names("columns", 31), names("rows", 31)];
    const values = list(data.values, "data.values", down.length, down.length).map((row, i) => list(row, "data.values[" + String(i) + "]", across.length, across.length)
      .map((item, k) => number(item, "data.values[" + String(i) + "][" + String(k) + "]")));
    return given({ rows: down, columns: across, values, unit });
  },

  board(data) {
    only(data, "data", ["columns"]);
    return { columns: list(data.columns, "data.columns", 1, 8).map((column, i) => {
      const path = "data.columns[" + String(i) + "]";
      only(column, path, ["name", "cards"]);
      return { name: text(column.name, path + ".name", 40), cards: list(column.cards ?? [], path + ".cards", 0, 60).map((item, k) => {
        const at = path + ".cards[" + String(k) + "]";
        if (typeof item === "string") {
          return { title: text(item, at, 120) };
        }
        only(item, at, ["title", "note", "tag"]);
        return given({ title: text(item.title, at + ".title", 120), note: text(item.note, at + ".note", 200, true), tag: text(item.tag, at + ".tag", 24, true) });
      }) };
    }) };
  },

  todo: (data, old) => rows(data, 500, (sent, path, i) => {
    const item = typeof sent === "string" ? { text: sent } : sent;
    only(item, path, ["text", "note", "done", "by"]);
    const words = text(item.text, path + ".text", 300);
    // The user ticks these. A bot that rewrites the list without saying done does not untick them.
    const was = before(old, i, words);
    const done = typeof item.done === "boolean" ? item.done : was?.done;
    return given({ text: words, note: text(item.note, path + ".note", 200, true), done: done === true ? true : undefined, by: was?.by });
  }, 0),

  countdown(data) {
    only(data, "data", ["to", "label"]);
    const to = text(data.to, "data.to", 40);
    if (!/^\d{4}-\d\d-\d\d/.test(to) || !Number.isFinite(D.moment(to)) || !realDay(to.slice(0, 10))) {
      bad("data.to", "must be a date and time with its zone, such as 2027-01-15T18:00:00-06:00.");
    }
    return given({ to, label: text(data.label, "data.label", 80, true) });
  },

  callout(data) {
    only(data, "data", ["text", "by", "tone"]);
    return given({ text: text(data.text, "data.text", 1000), by: text(data.by, "data.by", 80, true), tone: data.tone === undefined ? undefined : oneOf(data.tone, "data.tone", ["info", "good", "warn", "bad"]) });
  },

  funnel(data) {
    only(data, "data", ["items", "unit"]);
    return given({ ...rows({ items: data.items }, 12, (item, path) => {
      only(item, path, ["label", "value"]);
      const value = number(item.value, path + ".value");
      return { label: text(item.label, path + ".label", 60), value: value < 0 ? bad(path + ".value", "is negative.") : value };
    }, 2), unit: text(data.unit, "data.unit", 12, true) });
  },

  ranking(data) {
    only(data, "data", ["items", "unit"]);
    return given({ ...rows({ items: data.items }, 100, (item, path) => {
      only(item, path, ["label", "value", "delta", "good", "note"]);
      const { value, delta, good } = figure(given({ value: item.value, delta: item.delta, good: item.good }), path);
      return given({ label: text(item.label, path + ".label", 80), value, delta, good, note: text(item.note, path + ".note", 120, true) });
    }), unit: text(data.unit, "data.unit", 12, true) });
  },

  links: (data) => rows(data, 60, (item, path) => {
    only(item, path, ["title", "url", "note"]);
    const url = text(item.url, path + ".url", 1000);
    if (!/^https?:\/\/[^\s]+$/.test(url)) {
      bad(path + ".url", "must start with https:// or http://.");
    }
    return given({ title: text(item.title, path + ".title", 100), url, note: text(item.note, path + ".note", 120, true) });
  }),

  buttons: (data) => rows(data, 12, (item, path) => {
    only(item, path, ["label", "ask"]);
    return { label: text(item.label, path + ".label", 40), ask: text(item.ask, path + ".ask", 500) };
  }),

  image(data, old) {
    only(data, "data", ["file", "fit"]);
    const file = data.file ?? old?.file;
    if (typeof file !== "string" || !D.PICTURE.test(file)) {
      bad("data.file", "must be the whole path of a picture on this computer.");
    }
    return given({ file, fit: data.fit === undefined ? old?.fit : oneOf(data.fit, "data.fit", ["contain", "cover"]) });
  },

  betterui(data) {
    only(data, "data", ["program"]);
    // Models paste it as it goes in a reply, inside its comment.
    const program = String(data.program ?? "").replace(/^\s*<!--\s*betterui\s*/i, "").replace(/\s*-->\s*$/, "");
    return { program: text(program, "data.program", MAX_PROGRAM) };
  },

  /** A page the bot programs. What is not sent stays, so an hourly update is only its values. */
  app(data, old) {
    only(data, "data", ["html", "values", "hosts"]);
    const html = data.html === undefined && old !== undefined ? old.html : text(data.html, "data.html", MAX_PAGE);
    const framed = /<(iframe|frame|object|embed)\b/i.exec(html);
    if (framed !== null) {
      bad("data.html", "holds <" + framed[1] + ">, which does not work in a card. Draw it in the page itself, or use a link.");
    }
    const values = data.values === undefined ? old?.values : data.values;
    const long = JSON.stringify(values ?? null).length;
    if (long > MAX_PAGE) {
      bad("data.values", String(long) + " characters, the limit is " + String(MAX_PAGE) + ". Send only what the card shows.");
    }
    const hosts = data.hosts === undefined ? old?.hosts : list(data.hosts, "data.hosts", 0, 20).map((item, i) => {
      const path = "data.hosts[" + String(i) + "]";
      return siteName(item, path);
    });
    return given({ html, values, hosts: hosts === undefined || hosts.length === 0 ? undefined : [...new Set(hosts)] });
  },
};

// Keys and tokens by their known shapes. A dashboard is the first thing on screen in a shared one.
const SECRET = /\b(sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[A-Z0-9]{16}|AIza[A-Za-z0-9_-]{35})/;

const FIELDS = ["id", "type", "title", "general", "tab", "w", "h", "position", "how", "fresh", "data", "edit", "update", "note"];
D.PAPERS = ["yellow", "pink", "blue", "green", "orange", "white", "theme"];

/** The look of a paper note, as a bot asks for it. Where the user left it stays. */
function noted(value, old) {
  if (value === false || value === null) {
    return undefined;
  }
  if (value === true) {
    return old ?? {};
  }
  only(isObject(value) ? value : bad("note", "must be true, false or {paper?, loose?, turn?}."), "note", ["paper", "loose", "turn"]);
  return given({
    ...old,
    paper: value.paper === undefined ? old?.paper : oneOf(value.paper, "note.paper", D.PAPERS),
    free: value.loose === undefined ? old?.free : value.loose === true || undefined,
    turn: value.turn === undefined ? old?.turn : clamp(number(value.turn, "note.turn"), -14, 14),
  });
}

/** "30m", "6h" or "1d" in minutes. An empty text takes it away. */
function freshness(value, path = "fresh") {
  if (value === "" || value === null) {
    return undefined;
  }
  const parts = /^\s*(\d+)\s*(m|h|d)\s*$/i.exec(String(value));
  if (parts === null || Number(parts[1]) === 0 || parts[1].length > 6) {
    bad(path, 'must look like "30m", "6h" or "1d"' + (path === "fresh" ? ": how old the data may get before it misleads." : "."));
  }
  return Number(parts[1]) * { m: 1, h: 60, d: 1440 }[parts[2].toLowerCase()];
}

// ---------------------------------------------------------------- code that updates a card

const siteName = (item, path) => {
  const name = text(item, path, 200).toLowerCase().replace(/^https:\/\//, "").replace(/\/$/, "");
  return /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/.test(name) ? name : bad(path, "must be a host name such as api.github.com: no path, no port, no address of this computer.");
};

/** The code a bot wrote to update its card, and all it may reach: { code, every?, reads?, hosts?, keys?, runs? }. What is not sent stays. */
function updater(sent, old) {
  if (sent === null || sent === "" || sent === false) {
    return undefined;
  }
  only(isObject(sent) ? sent : bad("update", "must be an object with code, or null to take it away."), "update", ["code", "every", "reads", "hosts", "keys", "runs"]);
  const each = (key, max, check) => {
    if (sent[key] === undefined) {
      return old?.[key];
    }
    const items = sent[key] === null ? [] : list(sent[key], "update." + key, 0, max).map((item, i) => check(item, "update." + key + "[" + String(i) + "]"));
    return items.length === 0 ? undefined : items;
  };
  const hosts = each("hosts", 20, siteName);
  const keys = sent.keys === undefined ? old?.keys : sent.keys === null ? undefined : isObject(sent.keys) ? sent.keys : bad("update.keys", 'must be an object such as {"GITHUB_TOKEN": "api.github.com"}: the name and the host it is for, never the key.');
  for (const [name, site] of Object.entries(keys ?? {})) {
    if (!/^[A-Z][A-Z0-9_]{0,50}$/.test(name)) {
      bad("update.keys", '"' + name + '" must be a name in capitals such as GITHUB_TOKEN.');
    }
    if (!(hosts ?? []).includes(site)) {
      bad("update.keys." + name, "must be one of update.hosts: the only site the key is sent to.");
    }
  }
  return given({
    code: sent.code === undefined && old !== undefined ? old.code : text(sent.code, "update.code", 50000),
    every: sent.every === undefined ? old?.every : freshness(sent.every, "update.every"),
    // Node takes the path as it is written: nothing in it may mean more than it says.
    reads: each("reads", 20, (item, path) => {
      const at = text(item, path, 500);
      return /^([A-Za-z]:[\\/]|\/(?!\/))/.test(at) && !/[*\n]|(^|[\\/])\.\.([\\/]|$)/.test(at) ? at : bad(path, "must be the whole path of a file or folder on this computer, without .. or *.");
    }),
    hosts: hosts === undefined ? undefined : [...new Set(hosts)],
    keys: keys === undefined || Object.keys(keys).length === 0 ? undefined : keys,
    runs: each("runs", 20, (item, path) => (Array.isArray(item) && item.length > 0 ? item.map((part, k) => (typeof part === "string" && part.length <= 2000 ? part : bad(path + "[" + String(k) + "]", "must be a text."))) : bad(path, 'must be one whole command as a list, such as ["git", "-C", "D:/app", "log", "--oneline"].'))),
  });
}

/** All that the user reads before allowing it. A change in any of it needs a new yes. */
D.signature = (update) => JSON.stringify([update.code, update.every, update.reads, update.hosts, Object.entries(update.keys ?? {}).sort(), update.runs]);

// ---------------------------------------------------------------- the values a card has had

/** The figures of a card by name: [[name, number]]. The only one of a card has no name. */
D.figures = (card) => {
  const one = (name, value) => (typeof value === "number" && Number.isFinite(value) ? [[name, value]] : []);
  return card.type === "number" || card.type === "gauge" ? one("", card.data.value)
    : ["stats", "progress", "ranking", "funnel"].includes(card.type) ? card.data.items.flatMap((item) => one(item.label, item.value)) : [];
};

const HOUR = 3600000;
/** Everything for six hours; then the last of each quarter of an hour for a week, of each six hours for three months, and of each day. */
function thin(points, now) {
  const step = (at) => (now - at < 6 * HOUR ? 1 : now - at < 168 * HOUR ? HOUR / 4 : now - at < 2160 * HOUR ? 6 * HOUR : 24 * HOUR);
  return points.filter(([at], i) => i === points.length - 1 || step(at) === 1 || Math.floor(at / step(at)) !== Math.floor(points[i + 1][0] / step(at)));
}

D.readHistory = (saved) => {
  try {
    const all = JSON.parse(saved);
    return isObject(all) ? all : {};
  } catch {
    return {};
  }
};

/** `all` ({ card id: { name: [[when, value]] } }) with what a card says now. */
D.record = (all, card, was) => {
  const figures = D.figures(card);
  if (figures.length === 0) {
    return all;
  }
  const mine = { ...all[card.id] };
  // The first time, also what it said before.
  const before = Object.keys(mine).length === 0 && was !== undefined && was.type === card.type ? D.figures(was) : [];
  for (const [name, value] of before) {
    mine[name] = [[was.updated, value]];
  }
  for (const [name, value] of figures) {
    const points = mine[name] ?? [];
    const n = points.length;
    // A value that does not move is its first and its last time.
    // An earlier version put back is not news.
    if (n > 0 && points[n - 1][0] > card.updated) {
      continue;
    }
    const still = n > 1 && points[n - 1][1] === value && points[n - 2][1] === value;
    mine[name] = thin([...(still ? points.slice(0, -1) : points), [card.updated, value]], card.updated);
  }
  return { ...all, [card.id]: mine };
};

// ---------------------------------------------------------------- a change to part of a card

const NAMED = { stats: "label", list: "text", todo: "text", progress: "label", status: "label", timeline: "title", funnel: "label", ranking: "label", links: "title", buttons: "label" };
const same = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

/**
 * One list with things added, changed and removed by name. `name(item)` is what an item is called and `merge(old, new)`
 * how a change joins it.
 */
function amend(items, edit, name, merge) {
  let out = [...items];
  const find = (wanted, path) => {
    const at = out.findIndex((item) => same(name(item), wanted));
    if (at < 0) {
      const all = out.map((item) => '"' + String(name(item)) + '"');
      bad(path, 'there is no "' + String(wanted) + '". There are: ' + (all.slice(0, 30).join(", ") || "none") + (all.length > 30 ? "…" : "") + ".");
    }
    return at;
  };
  edit.remove.forEach((wanted, i) => {
    out.splice(find(wanted, "edit.remove[" + String(i) + "]"), 1);
  });
  edit.set.forEach((item, i) => {
    const at = find(name(item), "edit.set[" + String(i) + "]");
    out[at] = merge(out[at], item);
  });
  out = edit.top ? [...edit.add, ...out] : [...out, ...edit.add];
  // What is dropped is the end nothing was added to: the oldest.
  return edit.keep === undefined ? out : edit.top ? out.slice(0, edit.keep) : out.slice(-edit.keep);
}

/** A card's data with `sent` ({ add, set, remove, top, keep }) done to it, still to be checked as any other data. */
D.edit = (type, data, sent) => {
  only(sent, "edit", ["add", "set", "remove", "top", "keep"]);
  const part = (key) => (sent[key] === undefined || sent[key] === null ? [] : Array.isArray(sent[key]) ? sent[key] : isObject(sent[key]) && Object.keys(sent[key]).length === 0 ? [] : [sent[key]]);
  const edit = { add: part("add"), set: part("set"), remove: part("remove"), top: sent.top === true, keep: sent.keep === undefined ? undefined : Math.max(1, Math.round(number(sent.keep, "edit.keep"))) };
  if (edit.add.length + edit.set.length + edit.remove.length === 0 && edit.keep === undefined) {
    bad("edit", "is empty. Send add, set or remove.");
  }
  const never = (...keys) => keys.forEach((key) => edit[key].length > 0 && bad("edit." + key, "does not work on a " + type + " card. Send data."));
  const objects = (key) => edit[key].forEach((item, i) => isObject(item) || bad("edit." + key + "[" + String(i) + "]", "must be an object."));
  if (NAMED[type] !== undefined) {
    const key = NAMED[type];
    objects("set");
    return { ...data, items: amend(data.items, edit, (item) => (isObject(item) ? item[key] : item), (was, item) => ({ ...was, ...item, [key]: was[key] })) };
  }
  if (type === "calendar") {
    objects("set");
    return { ...data, events: amend(data.events, edit, (item) => item?.title, (was, item) => ({ ...was, ...item })) };
  }
  if (type === "table") {
    return { ...data, rows: amend(data.rows, edit, (row) => (Array.isArray(row) ? row[0] : row), (_, row) => row) };
  }
  if (type === "board") {
    objects("add");
    objects("set");
    let columns = data.columns.map((column) => ({ ...column, cards: [...column.cards] }));
    const column = (name, path) => columns.find((item) => same(item.name, name)) ?? bad(path, 'there is no column "' + String(name) + '". There are: ' + columns.map((item) => item.name).join(", ") + ".");
    const pull = (title, path) => {
      for (const from of columns) {
        const at = from.cards.findIndex((item) => same(item.title, title));
        if (at >= 0) {
          return [from, at];
        }
      }
      return bad(path, 'there is no card "' + String(title) + '" on the board.');
    };
    edit.remove.forEach((title, i) => {
      const [from, at] = pull(title, "edit.remove[" + String(i) + "]");
      from.cards.splice(at, 1);
    });
    edit.set.forEach(({ column: name, ...item }, i) => {
      const path = "edit.set[" + String(i) + "]";
      const [from, at] = pull(item.title, path);
      const next = { ...from.cards[at], ...item, title: from.cards[at].title };
      const to = name === undefined ? from : column(name, path + ".column");
      if (to === from) {
        from.cards[at] = next;
      } else {
        from.cards.splice(at, 1);
        to.cards.push(next);
      }
    });
    edit.add.forEach(({ column: name, ...item }, i) => {
      const to = name === undefined ? columns[0] : column(name, "edit.add[" + String(i) + "].column");
      to.cards = edit.top ? [item, ...to.cards] : [...to.cards, item];
    });
    if (edit.keep !== undefined) {
      columns = columns.map((item) => ({ ...item, cards: edit.top ? item.cards.slice(0, edit.keep) : item.cards.slice(-edit.keep) }));
    }
    return { ...data, columns };
  }
  if (type === "chart") {
    objects("add");
    objects("set");
    [...edit.add, ...edit.set].forEach((point) => (Array.isArray(point.values) && point.values.length === data.series.length)
      || bad("edit", "each point takes values with " + String(data.series.length) + " number(s), one per series: " + data.series.map((item, i) => item.name ?? "series " + String(i + 1)).join(", ") + "."));
    const points = amend(data.labels.map((label, i) => ({ label, values: data.series.map((item) => item.values[i]) })), edit, (point) => (isObject(point) ? point.label : point), (_, point) => point);
    return { ...data, labels: points.map((point) => point.label), series: data.series.map((item, k) => ({ ...item, values: points.map((point) => point.values[k]) })) };
  }
  if (type === "heatmap" && data.from !== undefined) {
    never("set", "remove");
    const values = [...data.values, ...edit.add];
    const gone = edit.keep === undefined ? 0 : Math.max(0, values.length - edit.keep);
    return { ...data, from: new Date(Date.parse(data.from + "T00:00:00Z") + gone * 86400000).toISOString().slice(0, 10), values: values.slice(gone) };
  }
  if (type === "number") {
    never("set", "remove");
    const values = edit.add.map((value, i) => number(value, "edit.add[" + String(i) + "]"));
    const before = data.trend ?? (typeof data.value === "number" ? [data.value] : []);
    const trend = [...before, ...values].slice(-(edit.keep ?? 30));
    // The change that was written for the old value says nothing about the new one.
    const { delta, ...rest } = data;
    return given({ ...rest, value: values.length === 0 ? data.value : values[values.length - 1], delta: values.length === 0 ? delta : undefined, trend: trend.length > 1 ? trend : undefined });
  }
  return bad("edit", "does not work on a " + type + " card. Send data.");
};

// ---------------------------------------------------------------- changes

function slug(name) {
  const out = String(name).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32);
  return out === "" ? "card" : out;
}

function freeId(base, taken) {
  let id = base;
  // Ids are the names of objects' fields: "constructor" is one in every object.
  for (let n = 2; taken.has(id) || id in {}; n += 1) {
    id = base + "-" + String(n);
  }
  return id;
}

/** The tab called `name` (any case) in a Fridge and the document with it, made if it was not there. "" is the first page. */
D.tab = (doc, name, place = "") => {
  const wanted = String(name ?? "").trim().slice(0, 32);
  if (wanted === "" || wanted.toLowerCase() === D.homeName(doc, place)?.toLowerCase()) {
    return [doc, ""];
  }
  const own = doc.tabs.filter((tab) => D.tabOwner(tab) === place);
  const found = own.find((tab) => tab.id === wanted) ?? own.find((tab) => tab.name.toLowerCase() === wanted.toLowerCase());
  if (found !== undefined) {
    return [doc, found.id];
  }
  const id = freeId(slug(wanted), new Set(doc.tabs.map((tab) => tab.id)));
  return [{ ...doc, tabs: [...doc.tabs, given({ id, name: wanted, bot: place === "" ? undefined : place })] }, id];
};

/**
 * Who may change a card: the main bot, any card; a bot or a session, its own, and those whose bot is gone.
 * `caller` is { bot } or { session }, plus `main` and `bots` (the ids that exist). `in` is the Fridge its new cards go to when
 * that is not its own.
 */
D.may = (card, caller) => {
  const owner = card.owner ?? {};
  return caller.main === true
    || (owner.bot !== undefined && (owner.bot === caller.bot || !caller.bots.includes(owner.bot)))
    || (owner.session !== undefined && owner.session === caller.session)
    || (owner.bot === undefined && owner.session === undefined);
};

/** Puts one card a bot sent in the document: a new one, or the fields given over the one with its id. */
D.write = (doc, sent, caller, now) => {
  const args = plain(sent);
  only(args, "card", FIELDS);
  const old = args.id === undefined ? undefined : doc.cards.find((card) => card.id === args.id);
  if (old !== undefined && !D.may(old, caller)) {
    bad("id", '"' + old.id + '" belongs to ' + (old.owner?.name ?? "another bot") + ". Ask that bot, or make a card of your own without this id.");
  }
  if (old === undefined && args.id !== undefined && args.type === undefined) {
    const mine = doc.cards.filter((card) => D.may(card, caller)).map((card) => card.id);
    bad("id", 'there is no card "' + String(args.id) + '". ' + (mine.length === 0 ? "You have none yet: a new one needs type, title and data." : "Yours: " + mine.slice(0, 40).join(", ") + "."));
  }
  if (old === undefined && doc.cards.length >= D.MAX_CARDS) {
    bad("cards", "the dashboard is full (" + String(D.MAX_CARDS) + "). Remove some first.");
  }
  const type = args.type ?? old?.type;
  if (!Object.hasOwn(DATA, type ?? "")) {
    bad("type", "must be one of " + D.TYPES.filter((name) => name !== "betterui" || caller.betterui === true).join(", ") + ".");
  }
  if (type === "betterui" && caller.betterui !== true) {
    bad("type", "betterui needs the BetterUI plugin, which is not on. Use another type.");
  }
  if (args.edit !== undefined) {
    if (args.data !== undefined) {
      bad("edit", "goes without data: send the whole data, or edit a part of it.");
    }
    if (old === undefined || type !== old.type) {
      bad("edit", "changes a card that exists. Send type, title and data for a new one.");
    }
    args.data = D.edit(type, old.data, isObject(args.edit) ? args.edit : bad("edit", "must be an object with add, set or remove."));
  } else if (args.data !== undefined && old?.touched !== undefined && old.touched > (caller.readAt?.(old.id) ?? 0)) {
    bad("data", "the user changed this card since you last read it, and this would undo it. Read it again (id: " + old.id + "), or use edit to change only a part.");
  }
  if (args.data === undefined && (old === undefined || type !== old.type)) {
    bad("data", "is missing for a " + type + " card.");
  }
  const data = args.data === undefined ? old.data : DATA[type](isObject(args.data) ? args.data : bad("data", "must be an object."), old?.type === type ? old.data : undefined);
  const title = args.title === undefined || old?.named === true ? old?.title ?? "" : text(args.title, "title", 80, true) ?? "";
  if (title === "" && old === undefined) {
    bad("title", "is missing: say what the card shows.");
  }
  const fresh = args.fresh === undefined ? old?.fresh : freshness(args.fresh);
  const how = args.how === undefined ? old?.how : text(args.how, "how", 1000, true);
  const update = args.update === undefined ? old?.update : updater(args.update, old?.update);
  const secret = SECRET.exec(JSON.stringify([title, how ?? "", data, update ?? ""]));
  if (secret !== null) {
    bad("card", "holds what looks like a key or token (" + secret[0].slice(0, 6) + "…). Leave it out." + (update === undefined ? "" : " Code gets keys by name, with update.keys."));
  }

  const notes = old?.named === true && args.title !== undefined && args.title !== old.title ? ["title kept: the user renamed this card"] : [];
  if (args.update !== undefined && update !== undefined && old?.refused === true) {
    notes.push("the user turned this card's code off before: keep it only if they asked for it again");
  }
  let next = doc;
  let place = old === undefined ? caller.in ?? caller.bot : old.in;
  let { tab, w, h } = old ?? { tab: "", w: DEFAULT_SIZE[type][0], h: DEFAULT_SIZE[type][1] };
  // Back to its own: the Fridge of the bot that keeps it, whoever asks.
  const wanted = args.general === undefined ? place : args.general === true ? "" : args.general === false ? old?.owner?.bot ?? caller.bot ?? place : bad("general", "must be true or false.");
  const moves = old !== undefined && (wanted ?? "") !== (place ?? "");
  const placed = moves || args.tab !== undefined || args.w !== undefined || args.h !== undefined || args.position !== undefined;
  if (old?.arranged === true && placed) {
    // The user put it there. A bot that updates its numbers every hour must not undo that every hour.
    notes.push("place and size kept: the user arranged this card");
  } else {
    if (moves) {
      tab = "";
    }
    place = wanted;
    if (args.tab !== undefined) {
      const name = text(args.tab, "tab", 32, true);
      // A bot that names its page after itself means the first one.
      [next, tab] = D.tab(next, place !== undefined && place !== "" && place === caller.bot && name?.toLowerCase() === caller.name?.toLowerCase() ? "" : name, place);
    }
    w = args.w === undefined ? w : clamp(Math.round(number(args.w, "w")), D.MIN.w, D.COLS);
    h = args.h === undefined ? h : clamp(Math.round(number(args.h, "h")), D.MIN.h, D.MAX_H);
  }
  const card = given({
    id: old?.id ?? freeId(slug(args.id ?? title), new Set(doc.cards.map((item) => item.id))),
    type, title, in: place, tab, w, h, how, fresh, data, update,
    // The user's yes, for this code and these permissions only, on this kind of card.
    approved: update !== undefined && old?.type === type && old?.approved === true && old.update !== undefined && D.signature(update) === D.signature(old.update) ? true : undefined,
    refused: old?.refused,
    owner: old !== undefined && caller.main === true && old.owner?.bot !== caller.bot ? old.owner : given({ bot: caller.bot, session: caller.session, name: caller.name }),
    arranged: old?.arranged, named: old?.named, touched: old?.type === type ? old.touched : undefined,
    // The user's: what the page keeps, and the hosts it may read from.
    saved: type === "app" && old?.type === type ? old.saved : undefined,
    allowed: type === "app" && old?.type === type ? old.allowed : undefined,
    note: args.note === undefined ? old?.note : noted(args.note, old?.note),
    created: old?.created ?? now,
    updated: args.data === undefined && old !== undefined ? old.updated : now,
  });
  let cards = old === undefined ? [...next.cards, card] : next.cards.map((item) => (item.id === card.id ? card : item));
  if (args.position !== undefined && old?.arranged !== true) {
    cards = D.place(cards, card.id, Math.round(number(args.position, "position")) - 1);
  }
  return [{ ...next, cards }, card, notes];
};

D.Bad = Bad;

/** `cards` with one of them at `index` among those of its page. */
D.place = (cards, id, index, seen = () => true) => {
  const moved = cards.find((card) => card.id === id);
  if (moved === undefined) {
    return cards;
  }
  const rest = cards.filter((card) => card.id !== id);
  const peers = rest.filter((card) => card.tab === moved.tab && fridge(card) === fridge(moved) && seen(card));
  const before = peers[clamp(index, 0, peers.length)];
  // Last among the cards in view is right after the last of them, not after the ones that are not shown.
  const at = before !== undefined ? rest.indexOf(before) : peers.length > 0 ? rest.indexOf(peers[peers.length - 1]) + 1 : rest.length;
  return [...rest.slice(0, at), moved, ...rest.slice(at)];
};

D.patch = (doc, id, change) => ({ ...doc, cards: doc.cards.map((card) => (card.id === id ? { ...card, ...change } : card)) });

// ---------------------------------------------------------------- what the user does inside a card

/** The document with a card's data changed by the user's own hand. `mark` when a bot could undo it without knowing. */
D.byHand = (doc, id, type, change, now, mark = true) => {
  const card = doc.cards.find((item) => item.id === id);
  if (card === undefined || card.type !== type) {
    return doc;
  }
  const data = change(card.data);
  return data === card.data ? doc : D.patch(doc, id, mark ? { data, touched: now } : { data });
};

const lineAt = (data, index, words) => (data.items[index]?.text === words ? index : data.items.findIndex((item) => item.text === words));

/** Ticks or unticks a line. The list may have changed under the pointer: it is found by its words, then by its place. */
D.tick = (data, index, words) => {
  const at = lineAt(data, index, words);
  // A list whose lines all have a circle keeps it.
  const open = data.items.some((item, i) => i !== at && item.done === false) ? false : undefined;
  return at < 0 ? data : { ...data, items: data.items.map((item, i) => (i === at ? given({ ...item, done: item.done ? open : true }) : item)) };
};

/** Other words for a line, with its note and its tick. */
D.reword = (data, index, was, words) => {
  const at = lineAt(data, index, was);
  const line = String(words).trim().slice(0, 300);
  return at < 0 || line === "" || line === was ? data : { ...data, items: data.items.map((item, i) => (i === at ? { ...item, text: line } : item)) };
};

D.dropLine = (data, index, words) => {
  const at = lineAt(data, index, words);
  return at < 0 ? data : { ...data, items: data.items.filter((_, i) => i !== at) };
};

/** A line at the end of a list or a to-do. */
D.addLine = (data, words) => {
  const line = String(words).trim().slice(0, 300);
  return line === "" ? data : { ...data, items: [...data.items, { text: line, by: "user" }] };
};

D.clearDone = (data) => (data.items.some((item) => item.done) ? { ...data, items: data.items.filter((item) => !item.done) } : data);

/** Moves a board's card to the end of another column. */
D.moveOnBoard = (data, title, from, to) => {
  const at = data.columns[from]?.cards.findIndex((item) => item.title === title) ?? -1;
  if (at < 0 || from === to || data.columns[to] === undefined) {
    return data;
  }
  const item = data.columns[from].cards[at];
  return { ...data, columns: data.columns.map((column, i) => (i === from ? { ...column, cards: column.cards.filter((_, k) => k !== at) } : i === to ? { ...column, cards: [...column.cards, item] } : column)) };
};

// ---------------------------------------------------------------- earlier versions

const PAST_EACH = 5; // versions kept of one card
const PAST_CHARS = 2000000;

/** The list of earlier versions, newest first: { at, by, gone?, card }. */
D.past = (text) => {
  try {
    const all = JSON.parse(text);
    return Array.isArray(all) ? all.filter((item) => isObject(item) && isObject(item.card) && typeof item.card.id === "string") : [];
  } catch {
    return [];
  }
};

/** `past` with these added, the oldest left out when a card has many or they are too long. */
D.keepPast = (past, more) => {
  const count = Object.create(null);
  let room = PAST_CHARS;
  return [...more, ...past].filter((item) => {
    count[item.card.id] = (count[item.card.id] ?? 0) + 1;
    room -= JSON.stringify(item).length;
    return count[item.card.id] <= PAST_EACH && room >= 0;
  });
};

/** Puts an earlier version back: in its place if the card is there, at the end if it was removed. */
D.restore = (doc, version) => {
  const { card } = version;
  const now = doc.cards.find((item) => item.id === card.id);
  if (now !== undefined) {
    return D.patch(doc, card.id, { type: card.type, title: card.title, data: card.data, how: card.how, updated: card.updated, touched: Date.now(), ...(card.type === now.type ? {} : { approved: undefined }) });
  }
  // One removed before each bot had its own Fridge says only who kept it.
  const tab = doc.tabs.find((item) => item.id === card.tab);
  const place = tab === undefined ? card.in ?? (doc.v === 2 ? card.owner?.bot : undefined) : tab.bot ?? (doc.v === 2 ? "" : undefined);
  return { ...doc, cards: [...doc.cards, given({ ...card, in: place, tab: tab?.id ?? "" })] };
};

D.remove = (doc, id) => ({ ...doc, cards: doc.cards.filter((card) => card.id !== id) });

/** The project of a session as { id, name }, or null: a folder outside any project counts as one. */
D.projectOf = (session) => {
  const folder = String(session?.directory ?? "").replace(/[\\/]+$/, "");
  return folder === "" ? null : { id: session.projectId && session.projectId !== "global" ? session.projectId : folder, name: folder.split(/[\\/]/).pop() };
};

/** General's pages to offer while `project` ({ id, name } or null) is the one of the open chat: the first, and the tabs of any or of this one. */
D.boards = (doc, project) => [{ id: "", name: doc.home }, ...doc.tabs.filter((tab) => D.tabOwner(tab) === "" && (tab.project === undefined || tab.project.id === project?.id))];

/** A tab one place before (-1) or after (1) among those in `shown`: the ones out of sight do not count. */
D.moveTab = (doc, id, step, shown = doc.tabs) => {
  const ids = shown.map((tab) => tab.id);
  const other = ids[ids.indexOf(id) + step];
  if (!ids.includes(id) || other === undefined) {
    return doc;
  }
  const tabs = doc.tabs.filter((tab) => tab.id !== id);
  tabs.splice(tabs.findIndex((tab) => tab.id === other) + (step > 0 ? 1 : 0), 0, doc.tabs.find((tab) => tab.id === id));
  return { ...doc, tabs };
};

D.patchTab = (doc, id, change) => ({ ...doc, tabs: doc.tabs.map((tab) => (tab.id === id ? given({ ...tab, ...change }) : tab)) });

/** Removes a tab. Its cards go to the first page of the same Fridge: only the user removes cards, one by one. */
D.removeTab = (doc, id) => ({
  ...doc,
  tabs: doc.tabs.filter((tab) => tab.id !== id),
  cards: doc.cards.map((card) => (card.tab === id ? { ...card, tab: "" } : card)),
});

// ---------------------------------------------------------------- the grid

/** How many columns fit. The saved size always counts twelve; a narrow page only draws it on fewer. */
D.columns = (width) => (width >= 900 ? 12 : width >= 520 ? 6 : width >= 320 ? 2 : 1);

// Halves go to the even number, so 3 + 9 and 5 + 7 still share a row of six.
const halfEven = (w) => (w % 2 === 0 ? w / 2 : 2 * Math.round(w / 4));

/** A saved width on a grid of `cols`. */
D.span = (w, cols) => (cols === 12 ? w : cols === 6 ? Math.max(2, halfEven(w)) : cols === 2 ? (w <= 4 ? 1 : 2) : 1);

/** The saved width for a card the user drew `span` columns wide on a grid of `cols`. */
D.unspan = (span, cols) => clamp(Math.round((span * D.COLS) / cols), D.MIN.w, D.COLS);

// The grid's rows as bit masks of taken columns.
function firstPlace(rows, w, h, cols) {
  const mask = (1 << w) - 1;
  // The grid only fills up, so a size never fits above where it last did. Without this a page of 300 cards takes 40 ms.
  const size = w * 100 + h;
  rows.from = rows.from ?? {};
  for (let y = rows.from[size] ?? 0; ; y += 1) {
    for (let x = 0; x + w <= cols; x += 1) {
      let free = true;
      for (let r = y; free && r < y + h; r += 1) {
        free = ((rows[r] ?? 0) & (mask << x)) === 0;
      }
      if (free) {
        rows.from[size] = y;
        return [x, y];
      }
    }
  }
}

function take(rows, x, y, w, h) {
  const mask = ((1 << w) - 1) << x;
  for (let r = y; r < y + h; r += 1) {
    rows[r] = (rows[r] ?? 0) | mask;
  }
}

/** Each card in order takes the highest free place, then the leftmost: { id: { x, y, w, h } } and the rows used. */
D.pack = (cards, cols) => {
  const rows = [];
  const at = {};
  for (const card of cards) {
    const w = D.span(card.w, cols);
    const [x, y] = firstPlace(rows, w, card.h, cols);
    take(rows, x, y, w, card.h);
    at[card.id] = { x, y, w, h: card.h };
  }
  return { at, rows: rows.length };
};

/** The index among the other cards whose place is nearest to where the card is being held (`x`, `y`, in cells). */
D.indexAt = (cards, id, x, y, cols) => {
  const moved = cards.find((card) => card.id === id);
  const others = cards.filter((card) => card.id !== id);
  const w = D.span(moved.w, cols);
  const rows = [];
  let best = 0;
  let least = Infinity;
  for (let i = 0; i <= others.length; i += 1) {
    const [px, py] = firstPlace(rows, w, moved.h, cols);
    const far = (px - x) ** 2 + (py - y) ** 2;
    if (far < least) {
      least = far;
      best = i;
    }
    if (i < others.length) {
      const other = others[i];
      const ow = D.span(other.w, cols);
      const [ox, oy] = firstPlace(rows, ow, other.h, cols);
      take(rows, ox, oy, ow, other.h);
    }
  }
  return best;
};

// ---------------------------------------------------------------- numbers

/** 16797 as [16.8, "K"], for an axis. Below ten thousand the number says itself. */
D.compact = (value) => {
  const [unit, name] = [[1e9, "B"], [1e6, "M"], [1e3, "K"]].find(([size]) => Math.abs(value) >= Math.max(size, 10000)) ?? [1, ""];
  return [name === "" ? Number(value.toPrecision(10)) : Math.round((value / unit) * 10) / 10, name];
};

/** Round steps from 0 (or below it) to past the largest value: [low, high, step]. */
D.scale = (values, count) => {
  if (values.every((value) => value === 0)) {
    return [0, 1, 0.25];
  }
  const low = Math.min(0, ...values);
  const high = Math.max(0, ...values);
  const raw = (high - low || 1) / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((n) => n * power).find((n) => n >= raw * 0.999999);
  return [Math.floor(low / step) * step, Math.ceil(high / step) * step || step, step];
};

module.exports = D;
