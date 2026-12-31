// node --test bots/test/dashboard-note.test.js
// Notes the user peels off the grid, and pictures.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { bot, find, openWindow, settle } = require("./support/host");

const write = (h, args) => h.spec("tool", "bots_dashboard_write").call(args, { sessionId: "ses_nyx" });
const saved = (h) => JSON.parse(h.store("dashboard"));
const page = (h, width = 900) => h.render("panel", "dashboard", { sessionId: "ses_nyx", width, height: 800, active: true });
const box = (tree, id) => find(tree, (n) => n.props.key === "card:" + id)[0];
const open = () => openWindow({ bots: { nyx: bot("nyx") }, sessions: { ses_nyx: { id: "ses_nyx", agent: "nyx", messagesVersion: 1 } }, prefs: { mainBot: "nyx" } });
const number = (title) => ({ type: "number", title, data: { value: 1 } });
const paper = (tree, id) => find(box(tree, id), (n) => n.props.key === "in")[0];
const drag = async (h, node, dx, dy) => {
  node.props.onDrag({ phase: "down" });
  for (const part of [0.5, 1]) { node.props.onDrag({ phase: "move", dx: dx * part, dy: dy * part }); }
  node.props.onDrag({ phase: "up", dx, dy });
  await settle();
};

/** Chooses this in the card's menu. */
const choose = async (h, id, picked) => {
  const service = h.ctx.GetService;
  h.ctx.GetService = (name) => (name === "Menu" ? { OpenAsync: async () => picked } : service(name));
  await find(box(page(h), id), (n) => String(n.props.key).includes("dash-menu:"))[0].props.onPress({});
  await settle();
};

const pin = async (h, id) => { find(box(page(h), id), (n) => n.props.key === "pin")[0].props.onPress(); await settle(); };

test("a card gets the note style where it is: pinned it stays, without the pin it goes anywhere", async () => {
  const h = await open();
  await write(h, { cards: [number("A"), number("B"), number("C")] });
  const ids = saved(h).cards.map((card) => card.id);
  const [a, b] = ids;
  const places = () => ids.map((id) => box(page(h), id).props.pin);
  const before = places();
  await choose(h, a, "note");
  assert.deepEqual(places(), before, "the style moves nothing");
  assert.equal(paper(page(h), a).props.onDrag, undefined, "pinned, nothing drags it");
  assert.equal(find(box(page(h), a), (n) => n.props.key === "title")[0].props.onDrag, undefined);
  await pin(h, a);
  assert.deepEqual(box(page(h), a).props.pin, before[0], "loose, it is where it was");
  assert.deepEqual(box(page(h), b).props.pin, before[0], "and the grid closes the gap");
  await drag(h, paper(page(h), a), 90, 210);
  const at = box(page(h), a).props.pin;
  assert.ok(Math.abs(at.left - before[0].left - 90) < 1 && at.top === before[0].top + 210);
  await write(h, { cards: [{ id: a, data: { value: 2 } }] });
  assert.deepEqual(box(page(h), a).props.pin, at, "a bot's update leaves it there");
  await drag(h, find(box(page(h), a), (n) => n.props.key === "turner")[0], 0, -60);
  assert.ok(box(page(h), a).props.rotate > 5);
  await pin(h, a);
  assert.deepEqual(places().map((p) => JSON.stringify(p)).sort(), before.map((p) => JSON.stringify(p)).sort(), "pinned, it shares the grid again");
  assert.equal(box(page(h), a).props.rotate ?? 0, 0);
  await choose(h, a, "note");
  assert.equal(saved(h).cards.find((card) => card.id === a).note, undefined);
  h.dispose();
});

test("a bot makes loose notes: each over its own place, and moving one leaves the others", async () => {
  const h = await open();
  const items = { items: ["one", "two"] };
  assert.match(await write(h, { cards: ["A", "B", "C"].map((title) => ({ type: "list", title, w: 4, data: items, note: { loose: true, paper: "blue" } })) }), /saved/i);
  const ids = saved(h).cards.map((card) => card.id);
  const before = ids.map((id) => box(page(h), id).props.pin);
  assert.equal(new Set(before.map((p) => JSON.stringify(p))).size, 3, "none covers another");
  assert.ok(ids.some((id) => box(page(h), id).props.rotate !== 0));
  await drag(h, paper(page(h), ids[0]), 100, 300);
  assert.deepEqual(ids.slice(1).map((id) => Math.round(box(page(h), id).props.pin.left)), before.slice(1).map((p) => Math.round(p.left)));
  const where = box(page(h), ids[0]).props.pin;
  await write(h, { cards: [{ id: ids[0], data: { items: ["three"] } }, { id: ids[1], note: { paper: "pink" } }] });
  assert.deepEqual(box(page(h), ids[0]).props.pin, where);
  const read = JSON.parse(await h.spec("tool", "bots_dashboard_read").call({ id: ids[1] }, { sessionId: "ses_nyx" }));
  assert.equal(read.note.paper, "pink");
  assert.equal(read.note.loose, true);
  await write(h, { cards: [{ id: ids[1], note: false }] });
  assert.equal(saved(h).cards[1].note, undefined);
  await assert.rejects(write(h, { cards: [{ id: ids[1], note: { paper: "plaid" } }] }), /note\.paper/);
  assert.deepEqual(Object.keys(require("../dashboard-note").PAPERS), require("../dashboard-model").PAPERS);
  h.dispose();
});

test("a page of code that draws notes is answered with how to make real ones", async () => {
  const h = await open();
  const app = (title, html, more) => write(h, { cards: [{ type: "app", title, data: { html }, ...more }] });
  assert.match(await app("Nevera de modelos", "<div class=door></div>"), /note: \{loose: true/);
  assert.match(await app("Models", "<div class='sticky-note'></div>"), /note: \{loose: true/);
  assert.doesNotMatch(await app("Clock", "<b>12:00</b>"), /note:/);
  const id = saved(h).cards[0].id;
  assert.doesNotMatch(await write(h, { cards: [{ id, data: { html: "<div class=door>2</div>" } }] }), /note:/, "once, not at every update");
  h.dispose();
});

test("a bot's page leaves out the first one when it has nothing there, and its cards keep off another's", async () => {
  const h = await openWindow({ bots: { nyx: bot("nyx"), x: bot("x") }, sessions: { ses_nyx: { id: "ses_nyx", agent: "nyx", messagesVersion: 1 }, ses_x: { id: "ses_x", agent: "x", messagesVersion: 1 } }, prefs: { mainBot: "nyx" } });
  const number = (title, more, sessionId = "ses_nyx") => h.spec("tool", "bots_dashboard_write").call({ cards: [{ type: "number", title, data: { value: 2 }, ...more }] }, { sessionId });
  await number("Followers", {}, "ses_x");
  await number("Shared");
  assert.equal(saved(h).cards[1].tab, "", "an unnamed first page is everybody's");
  await h.spec("tool", "bots_dashboard_write").call({ remove: ["shared"] }, { sessionId: "ses_nyx" });
  const service = h.ctx.GetService;
  h.ctx.GetService = (name) => (name === "Menu" ? { OpenAsync: async () => "rename" } : service(name));
  find(page(h), (n) => n.props.key === "dash-tab-menu")[0].props.onPress({});
  await settle();
  const name = find(page(h), (n) => n.props.key === "dash-name")[0];
  name.props.editor.SetText("X Growth");
  name.props.onSubmit({});
  assert.equal(saved(h).home, "X Growth");
  assert.match(await number("Models"), /on the page/);
  assert.notEqual(saved(h).cards.find((card) => card.id === "models").tab, "");
  await number("Prices");
  assert.equal(new Set(saved(h).cards.filter((card) => card.owner.bot === "nyx").map((card) => card.tab)).size, 1);
  const own = h.render("panel", "dashboard", { sessionId: "ses_nyx", width: 900, height: 800, active: true });
  const names = (tree) => find(tree, (n) => n.props.key === "t" && Array.isArray(n.props.items))[0].props.items.map((item) => item.label);
  assert.ok(names(own).includes("X Growth"), "everybody's page has them all");
  find(own, (n) => n.props.role === "tab" || n.props.role === "radio" || n.props.role === "button").find((n) => /nyx/i.test(String(n.props.label ?? n.props.key)))?.props.onPress?.({});
  assert.ok(!names(page(h)).includes("X Growth"), "a bot's, only where it has something");
  h.dispose();
});

const press = (node, label) => {
  const found = find(node, (n) => n.props.role === "button" && n.props.label === label)[0];
  assert.ok(found, label);
  found.props.onPress({});
};
const type = (h, words) => {
  const field = find(page(h), (n) => n.props.key === "dash-line")[0];
  field.props.editor.SetText(words);
  field.props.onSubmit({});
};

test("the user adds, rewords, crosses off and deletes the lines of a list, and the bot keeps it", async () => {
  const h = await open();
  await write(h, { cards: [{ type: "list", title: "Buy", data: { items: [{ text: "Milk", note: "2 l" }, "Bread"] } }] });
  const line = (i) => find(box(page(h), "buy"), (n) => n.props.key === "i" + String(i) && n.props.hoverGroup)[0];
  press(line(0), "dashboard.line.edit");
  type(h, "Oat milk");
  assert.equal(find(page(h), (n) => n.props.key === "dash-line").length, 0);
  assert.deepEqual(saved(h).cards[0].data.items[0], { text: "Oat milk", note: "2 l" });
  press(box(page(h), "buy"), "dashboard.line.add");
  type(h, "Eggs");
  type(h, "Salt");
  type(h, "");
  press(line(1), "dashboard.line.done");
  press(line(3), "dashboard.line.drop");
  assert.deepEqual(saved(h).cards[0].data.items.map((item) => [item.text, item.done, item.by]), [["Oat milk", undefined, undefined], ["Bread", true, undefined], ["Eggs", undefined, "user"]]);
  await assert.rejects(write(h, { cards: [{ id: "buy", data: { items: ["Milk"] } }] }), /the user changed this card/);
  await write(h, { cards: [{ id: "buy", edit: { add: ["Tea"] } }] });
  assert.deepEqual(saved(h).cards[0].data.items.map((item) => item.text), ["Oat milk", "Bread", "Eggs", "Tea"]);
  assert.equal(saved(h).cards[0].data.items[1].done, true);
  h.dispose();
});

test("a to-do's task is reworded with its tick, and a text is rewritten on the card", async () => {
  const h = await open();
  await write(h, { cards: [{ type: "todo", title: "T", data: { items: [{ text: "Pay", done: true }, "Call"] } }, { type: "text", title: "N", data: { markdown: "one" } }] });
  press(find(box(page(h), "t"), (n) => n.props.key === "i0" && n.props.hoverGroup)[0], "dashboard.line.edit");
  type(h, "Pay rent");
  assert.deepEqual(saved(h).cards[0].data.items[0], { text: "Pay rent", done: true });
  press(box(page(h), "n"), "dashboard.line.edit");
  const field = find(page(h), (n) => n.props.key === "dash-text")[0];
  assert.equal(field.props.editor.Text(), "one");
  field.props.editor.SetText("one\n\n- two");
  find(box(page(h), "n"), (n) => n.type === "button" && n.props.text === "dashboard.save")[0].props.onPress({});
  assert.equal(saved(h).cards[1].data.markdown, "one\n\n- two");
  await assert.rejects(write(h, { cards: [{ id: "n", data: { markdown: "x" } }] }), /the user changed this card/);
  h.dispose();
});

test("a double click edits a line, a task, a text and a title; one click only ticks", async () => {
  const h = await open();
  await write(h, { cards: [{ type: "todo", title: "T", data: { items: ["Pay"] } }, { type: "list", title: "L", data: { items: ["Milk"] } }, { type: "text", title: "N", data: { markdown: "one" } }] });
  const at = (id, key) => find(box(page(h), id), (n) => n.props.key === key && n.props.onPress !== undefined)[0].props.onPress({});
  const writing = (key) => find(page(h), (n) => n.props.key === key).length;
  at("t", "line");
  assert.equal(saved(h).cards[0].data.items[0].done, true);
  assert.equal(writing("dash-line"), 0);
  at("t", "line");
  assert.equal(saved(h).cards[0].data.items[0].done, undefined, "the tick of the first press is taken back");
  type(h, "Pay rent");
  assert.equal(saved(h).cards[0].data.items[0].text, "Pay rent");
  at("l", "line");
  assert.equal(writing("dash-line"), 0);
  at("l", "line");
  type(h, "Oat milk");
  assert.equal(saved(h).cards[1].data.items[0].text, "Oat milk");
  at("n", "words");
  at("n", "words");
  assert.equal(writing("dash-text"), 1);
  at("l", "title");
  at("l", "title");
  const name = find(box(page(h), "l"), (n) => n.props.key === "dash-name")[0];
  name.props.editor.SetText("Shopping");
  name.props.onSubmit({});
  assert.equal(saved(h).cards[1].title, "Shopping");
  h.dispose();
});

test("the corner a note is turned by stays under the hand", () => {
  const Note = require("../dashboard-note");
  const corner = (turn, w, h) => {
    const a = Math.atan2(h, -w / 2) + (turn * Math.PI) / 180;
    return [Math.cos(a) * Math.hypot(w / 2, h), Math.sin(a) * Math.hypot(w / 2, h)];
  };
  for (const [w, h] of [[200, 600], [400, 150], [300, 300]]) {
    for (const [from, to] of [[0, 9], [-6, 5], [12, -13]]) {
      const [x0, y0] = corner(from, w, h);
      const [x1, y1] = corner(to, w, h);
      assert.ok(Math.abs(Note.swing(from, w, h, x1 - x0, y1 - y0) - to) < 0.06, [w, h, from, to].join(" "));
    }
  }
  assert.equal(Note.swing(3, 200, 300, 0, 0), 3, "taking it does not move it");
  assert.equal(Note.swing(0, 200, 300, -900, 0), Note.MAX_TURN);
  assert.equal(Note.swing(0, 200, 300, 900, 0), -Note.MAX_TURN);
  assert.equal(Note.swing(1, 200, 300, 4, 0), 0, "almost straight is straight");
});

test("a picture comes from a file on this computer, never from the web or the network", async () => {
  const h = await open();
  for (const file of ["https://example.com/a.png", "//server/share/a.png", "\\\\server\\share\\a.png", "a.png", "C:/Users/ana/.env"]) {
    await assert.rejects(write(h, { cards: [{ type: "image", title: "A", data: { file } }] }), /data\.file/, file);
  }
  assert.ok(!String(h.store("dashboard") ?? "").includes("image"));
  h.dispose();
});
