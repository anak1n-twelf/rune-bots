// node --test bots/test/dashboard-model.test.js
const { test } = require("node:test");
const assert = require("node:assert/strict");
const D = require("../dashboard-model");

const nyx = { bot: "nyx", name: "Nyx", bots: ["nyx", "ada"] };
const ada = { bot: "ada", name: "Ada", bots: ["nyx", "ada"] };
const put = (doc, card, caller = nyx, now = 5) => D.write(doc, card, caller, now);
const number = (title, more) => ({ type: "number", title, data: { value: 1 }, ...more });
const fails = (card, words, caller) => assert.throws(() => put(D.empty(), card, caller), (error) => error instanceof D.Bad && words.test(error.message));
const c = (id, w, h, tab = "") => ({ id, w, h, tab });
const xy = (cards, cols = 12) => Object.fromEntries(Object.entries(D.pack(cards, cols).at).map(([id, p]) => [id, [p.x, p.y]]));

test("a new card gets an id from its title, a size for its type and its bot", () => {
  const [doc, card] = put(D.empty(), number("Vistas día"));
  assert.deepEqual([card.id, card.w, card.h, card.owner.bot, card.updated], ["vistas-dia", 3, 3, "nyx", 5]);
  const [, second] = put(doc, number("Vistas día"));
  assert.equal(second.id, "vistas-dia-2");
});

test("an update changes only what it brings", () => {
  const [doc, card] = put(D.empty(), number("A", { w: 6, how: "ask X" }));
  const [next, same] = put(doc, { id: card.id, data: { value: 2 } }, nyx, 9);
  assert.equal(next.cards.length, 1);
  assert.deepEqual([same.w, same.how, same.title, same.data.value, same.updated, same.created], [6, "ask X", "A", 2, 9, 5]);
  const [, renamed] = put(next, { id: card.id, title: "B" }, nyx, 20);
  assert.equal(renamed.updated, 9, "a new title does not make old numbers new");
});

test("a bot changes its own cards, the main bot any, and a card without its bot is anybody's", () => {
  const [doc, card] = put(D.empty(), number("A"));
  assert.throws(() => put(doc, { id: card.id, title: "x" }, ada), /belongs to Nyx/);
  const [, byMain] = put(doc, { id: card.id, title: "x" }, { ...ada, main: true });
  assert.equal(byMain.owner.bot, "nyx", "the main bot does not take it over");
  const [, taken] = put(doc, { id: card.id, title: "x" }, { ...ada, bots: ["ada"] });
  assert.equal(taken.owner.bot, "ada");
  assert.throws(() => put(doc, { id: card.id, title: "x" }, { session: "s1", bots: ["nyx"] }), /belongs to Nyx/);
});

test("a card the user arranged keeps its place, size and tab", () => {
  const [doc, card] = put(D.empty(), number("A"));
  const [next, kept, notes] = put(D.patch(doc, card.id, { w: 12, arranged: true }), { id: card.id, w: 3, tab: "Sales", data: { value: 3 } });
  assert.deepEqual([kept.w, kept.tab, kept.data.value, next.tabs.length], [12, "", 3, 0]);
  assert.equal(notes.length, 1);
});

test("a refused card says the field and what to do", () => {
  fails({ type: "number", data: { value: 1 } }, /^title: is missing/);
  fails(number("A", { data: { value: 1, caption: "x" } }), /data\.caption: is not a field here\. Fields: value/);
  fails({ type: "chart", title: "A", data: { kind: "bar", labels: ["a", "b"], values: [1] } }, /1 values for 2 labels/);
  fails({ type: "chart", title: "A", data: { kind: "bar", labels: ["a"], values: ["16,797"] } }, /plain number/);
  fails({ type: "chart", title: "A", data: { kind: "donut", labels: ["a"], values: [-1] } }, /negative/);
  fails({ type: "chart", title: "A", data: { kind: "line", labels: ["a"], series: [{ values: [1] }, { values: [2] }] } }, /needs a name/);
  fails({ type: "table", title: "A", data: { columns: ["a", "b"], rows: [["1"]] } }, /1 cells for 2 columns/);
  fails({ type: "pie", title: "A", data: {} }, /^type: must be one of number(?!.*betterui)/);
  fails({ type: "text", title: "A", data: { markdown: "ghp_" + "a".repeat(36) } }, /key or token/);
});

test("betterui exists only with its plugin, and takes the program as it goes in a reply", () => {
  const card = { type: "betterui", title: "A", data: { program: "<!--betterui\nroot = Card(\"x\")\n-->" } };
  fails(card, /needs the BetterUI plugin/);
  assert.equal(put(D.empty(), card, { ...nyx, betterui: true })[1].data.program, 'root = Card("x")');
});

test("lists that crossed the host as numbered objects are read as lists", () => {
  const [, card] = put(D.empty(), { type: "table", title: "A", data: { columns: { 0: "a" }, rows: { 0: { 0: "x" }, 1: { 0: 2 } } } });
  assert.deepEqual(card.data, { columns: ["a"], rows: [["x"], [2]] });
});

test("a tab is made once whatever its case, and removing it keeps its cards", () => {
  let [doc] = put(D.empty(), number("A", { tab: "Ventas" }));
  [doc] = put(doc, number("B", { tab: "ventas" }));
  assert.deepEqual(doc.tabs, [{ id: "ventas", name: "Ventas", bot: "nyx" }]);
  const gone = D.removeTab(doc, "ventas");
  assert.deepEqual([gone.tabs.length, gone.cards.map((card) => card.tab)], [0, ["", ""]]);
});

test("a document survives being saved; broken text is an empty dashboard", () => {
  const [doc] = put(D.empty(), number("A", { tab: "T" }));
  assert.deepEqual(D.read(JSON.stringify(doc)), JSON.parse(JSON.stringify(doc)));
  for (const text of ["", "{", "[]", undefined, '{"cards":{}}']) {
    assert.deepEqual(D.read(text), D.empty());
  }
});

const old = (id, tab, bot, name = bot) => ({ id, type: "number", title: id, data: { value: 1 }, tab, w: 3, h: 3, owner: bot === undefined ? { session: "s", name: "Work" } : { bot, name }, updated: 1, created: 1 });
const where = (doc) => Object.fromEntries(doc.cards.map((card) => [card.id, card.in + "/" + card.tab]));

test("a document of before is shared out: each bot's cards to its own Fridge, with its own tabs", () => {
  const before = { v: 1, home: "X Growth", tabs: [{ id: "models", name: "Models" }, { id: "hemo", name: "Hemo" }, { id: "sales", name: "Sales" }, { id: "empty", name: "Empty" }], cards: [
    old("x1", "", "x"), old("x2", "", "x"), old("d1", "models", "d"), old("h1", "hemo", "h", "Hemo"), old("s1", "sales", "x"), old("s2", "sales", "d"), old("s3", "sales"), old("g1", "models", "gone", "Gone"),
  ] };
  const doc = D.read(JSON.stringify(before), ["x", "d", "h"]);
  assert.equal(doc.cards.length, before.cards.length, "none is lost");
  assert.deepEqual([doc.v, doc.home, doc.homes], [2, undefined, { x: "X Growth" }], "the name goes with whoever had that page alone");
  const at = where(doc);
  assert.deepEqual([at.x1, at.d1, at.h1], ["x/", "d/models", "h/"], "a tab called as its bot is its first page");
  assert.equal(new Set([at.s1, at.s2, at.s3]).size, 3, "a tab of several becomes one for each");
  assert.deepEqual(doc.tabs.filter((tab) => tab.name === "Sales").map(D.tabOwner).sort(), ["", "d", "x"]);
  assert.match(at.g1, /^\/./, "a bot that was gone already: General");
  const again = JSON.stringify(doc);
  assert.deepEqual(D.read(again, ["x", "d", "h"]), JSON.parse(again), "and only once");
  assert.deepEqual(where(D.read(JSON.stringify(before))), Object.fromEntries(before.cards.map((card) => [card.id, "undefined/" + card.tab])), "no bots read yet: nothing moves");
});

test("the Fridge of a deleted bot goes to General, in a tab with its name", () => {
  const before = D.read(JSON.stringify({ v: 1, tabs: [{ id: "t", name: "T" }], cards: [old("a", "", "x", "Xavi"), old("b", "t", "x", "Xavi"), old("c", "", "d")] }), ["x", "d"]);
  const doc = D.read(JSON.stringify(before), ["d"]);
  assert.deepEqual(where(doc), { a: "/xavi", b: "/t", c: "d/" });
  assert.deepEqual(doc.tabs.map((tab) => [tab.name, D.tabOwner(tab)]), [["T", ""], ["Xavi", ""]]);
});

test("two Fridges can have a tab with one name, and deleting one leaves its cards in its own", () => {
  let [doc] = put({ ...D.empty(), v: 2 }, number("A", { tab: "Sales" }));
  [doc] = put(doc, number("B", { tab: "sales" }), { bot: "ada", name: "Ada", bots: ["nyx", "ada"] });
  assert.deepEqual(doc.tabs.map((tab) => tab.bot), ["nyx", "ada"]);
  const gone = D.read(JSON.stringify(D.removeTab(doc, doc.tabs[1].id)), ["nyx", "ada"]);
  assert.deepEqual(where(gone), { a: "nyx/sales", b: "ada/" });
});

test("General is only when asked, and its card comes back", () => {
  let [doc] = put({ ...D.empty(), v: 2 }, number("A", { general: true, tab: "Week" }));
  assert.deepEqual([doc.cards[0].in, doc.tabs[0].bot], ["", undefined]);
  [doc] = put(doc, { id: "a", data: { value: 2 } });
  assert.equal(doc.cards[0].in, "", "an update does not move it");
  [doc] = put(doc, { id: "a", general: false });
  assert.deepEqual([doc.cards[0].in, doc.cards[0].tab], ["nyx", ""]);
  doc = D.patch(doc, "a", { arranged: true });
  const [kept, , notes] = put(doc, { id: "a", general: true });
  assert.equal(kept.cards[0].in, "nyx");
  assert.match(notes.join(), /arranged/);
});

test("cards fill the first free place", () => {
  assert.deepEqual(xy([c("a", 4, 2), c("b", 8, 2), c("c", 4, 2)]), { a: [0, 0], b: [4, 0], c: [0, 2] });
  assert.deepEqual(xy([c("a", 4, 3), c("b", 8, 2), c("c", 4, 2), c("d", 12, 2), c("e", 3, 2)]), { a: [0, 0], b: [4, 0], c: [4, 2], d: [0, 4], e: [8, 2] });
});

test("no two cards ever overlap, at any width", () => {
  let seed = 7;
  const next = (n) => (seed = (seed * 48271) % 2147483647) % n;
  for (const cols of [12, 6, 2, 1]) {
    const { at, rows } = D.pack(Array.from({ length: 60 }, (_, i) => c("k" + i, 2 + next(11), 2 + next(8))), cols);
    const taken = new Set();
    for (const p of Object.values(at)) {
      assert.ok(p.x >= 0 && p.x + p.w <= cols && p.y + p.h <= rows);
      for (let x = p.x; x < p.x + p.w; x += 1) {
        for (let y = p.y; y < p.y + p.h; y += 1) {
          assert.ok(!taken.has(x + ":" + y));
          taken.add(x + ":" + y);
        }
      }
    }
  }
});

test("a card held over a place goes to the index that puts it there", () => {
  const cards = [c("a", 4, 2), c("b", 4, 2), c("d", 4, 2), c("e", 4, 2)];
  assert.equal(D.indexAt(cards, "e", 0, 0, 12), 0);
  assert.equal(D.indexAt(cards, "a", 8, 0, 12), 2);
  assert.equal(D.indexAt(cards, "a", 0, 2, 12), 3);
  assert.deepEqual(D.place(cards, "e", 0).map((card) => card.id), ["e", "a", "b", "d"]);
  assert.deepEqual(D.place([c("x", 3, 3, "t"), ...cards], "a", 99).map((card) => card.id), ["x", "b", "d", "e", "a"]);
});

test("numbers and axes", () => {
  assert.deepEqual([D.compact(16797), D.compact(-2500000), D.compact(8000)], [[16.8, "K"], [-2.5, "M"], [8000, ""]]);
  assert.deepEqual(D.scale([16797], 4), [0, 20000, 5000]);
  assert.deepEqual(D.scale([0, 0], 4), [0, 1, 0.25]);
  const [low, high] = D.scale([-3, 7], 4);
  assert.ok(low <= -3 && high >= 7);
});

// ---------------------------------------------------------------- part of a card

const NYX = { bot: "nyx", name: "Nyx", bots: ["nyx", "ada"] };
const make = (type, data) => D.write(D.empty(), { type, title: "T", data }, NYX, 1)[0];
const change = (doc, edit, caller = NYX) => D.write(doc, { id: "t", edit }, caller, 2)[1].data;
const refused = (run, words) => assert.throws(run, (error) => error instanceof D.Bad && words.test(error.message));

test("edit adds, changes and removes by name, and leaves the rest", () => {
  const todo = make("todo", { items: [{ text: "Call Ana", done: true }, "Pay"] });
  assert.deepEqual(change(todo, { add: ["Rest"], set: [{ text: "pay", note: "by card" }] }).items, [{ text: "Call Ana", done: true }, { text: "Pay", note: "by card" }, { text: "Rest" }]);
  assert.deepEqual(change(todo, { add: ["New"], remove: ["Pay"], top: true, keep: 2 }).items.map((i) => i.text), ["New", "Call Ana"]);
  refused(() => change(todo, { remove: ["Nothing"] }), /no "Nothing".*"Call Ana", "Pay"/);
  refused(() => change(todo, {}), /empty/);
  refused(() => D.write(todo, { id: "t", edit: { add: ["x"] }, data: { items: [] } }, NYX, 2), /without data/);
});

test("edit works on every kind that says so, and its result is checked as data is", () => {
  const board = make("board", { columns: [{ name: "Doing", cards: [{ title: "Page", note: "n" }] }, { name: "Done", cards: [] }] });
  assert.deepEqual(change(board, { set: [{ title: "Page", column: "done" }], add: [{ title: "Logo", column: "Doing" }] }).columns.map((c) => c.cards), [[{ title: "Logo" }], [{ title: "Page", note: "n" }]]);
  refused(() => change(board, { set: [{ title: "Page", column: "Nope" }] }), /Doing, Done/);
  const chart = make("chart", { kind: "line", labels: ["W1", "W2"], series: [{ name: "a", values: [1, 2] }, { name: "b", values: [3, 4] }] });
  const next = change(chart, { add: [{ label: "W3", values: [5, 6] }], keep: 2 });
  assert.deepEqual([next.labels, next.series.map((s) => s.values)], [["W2", "W3"], [[2, 5], [4, 6]]]);
  refused(() => change(chart, { add: [{ label: "W3", values: [5] }] }), /2 number.*a, b/);
  const number = make("number", { value: 440, delta: "+3%" });
  assert.deepEqual(change(number, { add: [447, 500] }), { value: 500, trend: [440, 447, 500] });
  assert.deepEqual(change(make("table", { columns: ["n", "v"], rows: [["a", 1], ["b", 2]] }), { set: [["b", 3]], add: [["c", 4]], remove: ["a"] }).rows, [["b", 3], ["c", 4]]);
  assert.deepEqual(change(make("heatmap", { from: "2026-02-27", values: [1, 2, 3] }), { add: [4], keep: 2 }), { from: "2026-03-01", values: [3, 4] });
  assert.deepEqual(change(make("calendar", { events: [{ date: "2026-12-30", title: "A" }] }), { set: [{ title: "A", date: "2026-12-31" }] }).events, [{ date: "2026-12-31", title: "A" }]);
  refused(() => change(make("text", { markdown: "x" }), { add: ["y"] }), /Send data/);
  for (const types of Object.keys(D.EDITS)) {
    types.split(", ").forEach((type) => assert.ok(D.TYPES.includes(type), type));
  }
});

test("what the user did inside a card is not undone by a bot that has not seen it", () => {
  let doc = make("todo", { items: ["Pay"] });
  doc = D.byHand(doc, "t", "todo", (data) => D.addLine(data, "Buy milk"), 50);
  refused(() => D.write(doc, { id: "t", data: { items: ["Pay"] } }, { ...NYX, readAt: () => 40 }, 60), /user changed this card/);
  assert.deepEqual(change(doc, { add: ["Rest"] }).items.map((i) => [i.text, i.by]), [["Pay", undefined], ["Buy milk", "user"], ["Rest", undefined]]);
  assert.equal(D.write(doc, { id: "t", data: { items: ["Pay", "Buy milk"] } }, { ...NYX, readAt: () => 55 }, 60)[1].data.items[1].by, "user");
});

test("two equal lines are ticked one by one, and cleared", () => {
  const data = { items: [{ text: "Call" }, { text: "Call" }] };
  const once = D.tick(data, 1, "Call");
  assert.deepEqual(once.items, [{ text: "Call" }, { text: "Call", done: true }]);
  assert.deepEqual(D.clearDone(once).items, [{ text: "Call" }]);
  assert.equal(D.tick(data, 5, "Gone"), data);
});

test("dates: no 31 of February, and a day alone is the user's midnight", () => {
  refused(() => make("calendar", { events: [{ date: "2026-02-31", title: "x" }] }), /must be a day/);
  refused(() => make("countdown", { to: "2027-02-30" }), /data.to/);
  assert.equal(new Date(D.moment("2027-01-15")).getHours(), 0);
  assert.equal(new Date(D.moment("2027-01-15")).getDate(), 15);
});

test("a wrong id is not a new card, freshness is read, and a renamed card keeps its name", () => {
  const doc = make("number", { value: 1 });
  refused(() => D.write(doc, { id: "typo", data: { value: 2 } }, NYX, 2), /no card "typo". Yours: t/);
  const [fresh, card] = D.write(doc, { id: "t", fresh: "6h" }, NYX, 2);
  assert.equal(card.fresh, 360);
  assert.equal(D.stale(card, card.updated + 359 * 60000), false);
  assert.equal(D.stale(card, card.updated + 361 * 60000), true);
  assert.equal(D.write(fresh, { id: "t", fresh: "" }, NYX, 3)[1].fresh, undefined);
  refused(() => D.write(doc, { id: "t", fresh: "soon" }, NYX, 2), /30m/);
  assert.equal(D.write(D.patch(doc, "t", { title: "Mine", named: true }), { id: "t", title: "Theirs" }, NYX, 2)[1].title, "Mine");
});

test("what a broken or odd card could do: hang the page, run for ever, lose its versions", () => {
  const good = { id: "a", type: "number", data: { value: 1 }, tab: "", w: 4, h: 3 };
  const text = JSON.stringify({ v: 1, tabs: [], cards: [good, { id: "b", type: "number", data: { value: 1 } }] });
  assert.deepEqual(D.read(text).cards.map((card) => card.id), ["a"], "a card without a size has no place");
  assert.equal(D.broken(text), true, "and the text is put aside before it is written over");
  assert.equal(D.broken(JSON.stringify({ v: 1, tabs: [], cards: [good] })), false);
  fails({ type: "number", title: "X", data: { value: 1 }, fresh: "9".repeat(309) + "d" }, /fresh/);
  const [doc, card] = put(D.empty(), { type: "number", title: "Constructor", data: { value: 1 } });
  assert.equal(card.id, "constructor-2");
  assert.equal(doc.cards.length, 1);
  assert.equal(D.keepPast([], [{ at: 1, card: { id: "constructor" } }]).length, 1);
});

test("the time zone is read from dates in numbers too, at any hour of the year", () => {
  const { offsetAt } = require("../wallclock");
  const styles = {
    "1/2/2027, 0:00": (d) => (d.getUTCMonth() + 1) + "/" + d.getUTCDate() + "/" + d.getUTCFullYear(),
    "2/1/2027, 0:00": (d) => d.getUTCDate() + "/" + (d.getUTCMonth() + 1) + "/" + d.getUTCFullYear(),
    "Jan 2, 0:00": (d) => d.toUTCString().slice(8, 11) + " " + d.getUTCDate(),
  };
  for (const zone of [-720, -300, 0, 330, 600, 660, 780, 840]) {
    for (const [name, date] of Object.entries(styles)) {
      const format = (at) => {
        const d = new Date(at + zone * 60000);
        return date(d) + ", " + d.getUTCHours() + ":" + String(d.getUTCMinutes()).padStart(2, "0");
      };
      for (let at = Date.UTC(2027, 0, 1); at < Date.UTC(2028, 0, 1); at += 3600000 * 5) {
        // Twelve hours behind and twelve ahead are the same text some days: only what is sure is asked.
        if (Math.abs(zone) < 720 || zone > 720) {
          assert.equal(offsetAt(format, at), zone, name + " " + new Date(at).toISOString());
        }
      }
    }
  }
});

test("a version put back is the user's, and is not a new figure", () => {
  const [doc, card] = put(D.empty(), { type: "number", title: "X", data: { value: 1 } });
  const later = D.patch(doc, card.id, { data: { value: 2 }, updated: card.updated + 1000 });
  const back = D.restore(later, { card });
  assert.equal(back.cards[0].data.value, 1);
  assert.throws(() => put(back, { id: card.id, data: { value: 9 } }), /the user changed this card/);
  const all = { [card.id]: { "": [[card.updated, 1], [card.updated + 1000, 2]] } };
  assert.deepEqual(D.record(all, back.cards[0], later.cards[0])[card.id][""], all[card.id][""]);
});

test("two equal tasks keep each its own tick when the list is written again", () => {
  const [doc, card] = put(D.empty(), { type: "todo", title: "T", data: { items: ["Pay rent", { text: "Pay rent", done: true }] } });
  assert.deepEqual(put(doc, { id: card.id, data: { items: ["Pay rent", "Pay rent"] } })[1].data.items.map((item) => item.done === true), [false, true]);
});

test("the yes to a card's code does not pass to another kind of card", () => {
  const [doc, card] = put(D.empty(), { type: "number", title: "X", data: { value: 1 }, update: { code: "1" } });
  const allowed = D.patch(doc, card.id, { approved: true });
  assert.equal(put(allowed, { id: card.id, data: { value: 2 } })[1].approved, true);
  assert.equal(put(allowed, { id: card.id, type: "text", data: { markdown: "x" } })[1].approved, undefined);
});

test("earlier versions are bounded and come back, also a removed card", () => {
  const doc = make("number", { value: 1 });
  let past = [];
  for (let i = 0; i < 9; i += 1) {
    past = D.keepPast(past, [{ at: i, by: "Nyx", card: { ...doc.cards[0], data: { value: i } } }]);
  }
  assert.deepEqual(past.map((item) => item.at), [8, 7, 6, 5, 4]);
  assert.deepEqual(D.past(JSON.stringify(past)), JSON.parse(JSON.stringify(past)));
  assert.deepEqual(D.past("{"), []);
  assert.equal(D.restore(doc, past[0]).cards[0].data.value, 8);
  assert.equal(D.restore(D.empty(), { card: { ...doc.cards[0], tab: "gone" } }).cards[0].tab, "");
  assert.equal(D.broken('{"v":1,"cards":['), true);
  assert.equal(D.broken(""), false);
});
