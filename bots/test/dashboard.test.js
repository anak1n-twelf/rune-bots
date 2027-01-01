// node --test bots/test/dashboard.test.js
// The dashboard in a window: who gets it, whose card is whose, what the user's hands do, and the cards BetterUI draws.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { ROOT, bot, find, openWindow, settle } = require("./support/host");

const bots = () => ({ nyx: bot("nyx"), ada: bot("ada", { createdAt: 2 }) });
const sessions = () => ({
  ses_nyx: { id: "ses_nyx", agent: "nyx", messagesVersion: 1 }, ses_ada: { id: "ses_ada", agent: "ada", messagesVersion: 1 },
  ses_child: { id: "ses_child", agent: "general", parentId: "ses_ada" }, ses_other: { id: "ses_other", agent: "build", title: "Work" },
});
const open = (more) => openWindow({ bots: bots(), sessions: sessions(), prefs: { mainBot: "nyx" }, ...more });
const write = (h, args, sessionId = "ses_nyx") => h.spec("tool", "bots_dashboard_write").call(args, { sessionId });
const read = async (h, args = {}, sessionId = "ses_nyx") => JSON.parse(await h.spec("tool", "bots_dashboard_read").call(args, { sessionId }));
const number = (title, more) => ({ type: "number", title, data: { value: 1 }, ...more });
const page = (h, width = 1200) => h.render("panel", "dashboard", { sessionId: "ses_nyx", width, height: 800, active: true });
const box = (tree, id) => find(tree, (n) => n.props.key === "card:" + id)[0];
const saved = (h) => JSON.parse(h.store("dashboard"));

test("without bots there is no dashboard anywhere", async () => {
  const h = await openWindow({ bots: {} });
  assert.equal(h.spec("panel", "dashboard").enabled("x"), false);
  assert.equal(h.spec("command", "dashboard").hidden(), true);
  assert.equal(find(h.render("slot", "bots", {}), (n) => n.props.key === "dashboard").length, 0);
  await assert.rejects(write(h, { cards: [number("A")] }), /none yet/);
  h.dispose();
});

test("the user can take it off the sidebar, or turn it off with everything it has", async () => {
  const h = await open({ files: { writeBotSkill: async () => null, removeBotSkill: async () => null } });
  await write(h, { cards: [number("A")] });
  const row = () => find(h.render("slot", "bots", {}), (n) => n.props.key === "dashboard").length;
  const choose = async (value) => {
    find(h.render("settings", "bots", { target: "dashboard" }), (n) => n.type === "select" && n.props.key === "dashboard")[0].props.onChange({ value });
    await settle();
  };
  assert.equal(row(), 1);
  await choose("panel");
  assert.equal(row(), 0);
  assert.equal(h.spec("panel", "dashboard").enabled("x"), true);
  assert.equal((await read(h)).cards.length, 1);
  await choose("off");
  assert.equal(row(), 0);
  assert.equal(h.spec("panel", "dashboard").enabled("x"), false);
  assert.equal(h.spec("command", "dashboard").hidden(), true);
  await assert.rejects(write(h, { cards: [number("B")] }), /turned Fridge, the dashboard, off/);
  assert.equal(h.store("dashboardSkill"), "", "its skill goes too");
  assert.equal(saved(h).cards.length, 1, "the cards stay");
  await choose("on");
  assert.equal(row(), 1);
  assert.equal((await read(h)).cards.length, 1);
  h.dispose();
});

test("the menu of its row hides it, and the notice brings it back", async () => {
  const h = await open();
  const row = () => find(h.render("slot", "bots", {}), (n) => n.props.key === "dashboard")[0];
  withMenu(h, () => "hide");
  find(h.render("slot", "bots", {}), (n) => n.props.key === "dashboard-menu")[0].props.onPress();
  await settle();
  assert.equal(row(), undefined);
  h.toasts.at(-1).actions[0].run();
  assert.ok(row());
  h.dispose();
});

test("after a reload no field keeps the text of another bot", async () => {
  const h = await openWindow({ bots: bots(), keptTexts: Array.from({ length: 60 }, () => "X") });
  const id = Object.keys(bots())[0];
  const field = find(h.render("panel", "bots", {}), (n) => n.type === "field" && n.props.key === "name")[0];
  assert.equal(field.props.editor.Text(), bots()[id].name);
  h.dispose();
});

test("the prompt speaks of the dashboard only while it is on", () => {
  const Model = require("../model");
  const body = (dashboard) => Model.agentBody(bot("nyx"), "/m", false, { profile: [], dashboard });
  assert.match(body(true), /bots_dashboard_write/);
  assert.doesNotMatch(body(false), /bots_dashboard/);
  assert.notEqual(Model.promptStamp([], false), Model.promptStamp([]), "each bot's file is brought up to date");
});

test("with bots it is offered, counted in the sidebar, and drawn", async () => {
  const h = await open();
  assert.equal(h.spec("panel", "dashboard").enabled("x"), true);
  assert.equal(h.spec("command", "dashboard").hidden(), false);
  assert.ok(Number.isInteger(h.spec("panel", "dashboard").order), "the app does not load a plugin with a fraction here");
  assert.ok(find(page(h), (n) => n.props.key === "empty")[0]);
  await write(h, { cards: [number("A"), number("B")] });
  const line = find(h.render("slot", "bots", {}), (n) => n.props.key === "b:nyx")[0];
  assert.ok(find(line, (n) => n.text === "2")[0], "on its bot's line");
  assert.ok(box(page(h), "a") && box(page(h), "b"));
  h.dispose();
});

test("a card is its bot's: others are refused, the main bot is not, and a subagent works for its bot", async () => {
  const h = await open();
  await write(h, { cards: [number("Mine")] }, "ses_child");
  assert.equal(saved(h).cards[0].owner.bot, "ada");
  await write(h, { cards: [number("Main's")] });
  await assert.rejects(write(h, { cards: [{ id: "main-s", title: "x" }] }, "ses_ada"), /REFUSED/);
  await write(h, { cards: [{ id: "mine", data: { value: 2 } }] });
  assert.equal(saved(h).cards[0].data.value, 2);
  assert.equal(saved(h).cards[0].owner.bot, "ada", "the main bot's update does not take the card");
  await write(h, { cards: [number("Loose")] }, "ses_other");
  assert.equal((await read(h)).cards[2].owner, "Work");
  h.dispose();
});

test("one bad card does not lose the good ones", async () => {
  const h = await open();
  const said = await write(h, { cards: [number("Good"), { type: "number", title: "Bad", data: {} }] });
  assert.match(said, /saved good[\s\S]*REFUSED/);
  assert.equal(saved(h).cards.length, 1);
  h.dispose();
});

test("dragging moves and resizes, and a later update by the bot keeps both", async () => {
  const h = await open();
  await write(h, { cards: [number("A"), number("B"), number("C")] });
  const drag = (key, id, dx, dy) => {
    const at = () => find(box(page(h), id), (n) => n.props.key === key)[0].props.onDrag;
    at()({ phase: "down" });
    at()({ phase: "move", dx: dx / 2, dy: dy / 2 });
    page(h);
    at()({ phase: "up", dx, dy });
  };
  drag("title", "a", 700, 0);
  assert.deepEqual(saved(h).cards.map((c) => c.id), ["b", "c", "a"]);
  const before = saved(h).cards.find((c) => c.id === "b");
  drag("corner", "b", 300, 130);
  const after = saved(h).cards.find((c) => c.id === "b");
  assert.ok(after.w > before.w && after.h > before.h, JSON.stringify([before, after]));
  await write(h, { cards: [{ id: "b", w: 2, h: 2, position: 3, data: { value: 9 } }] });
  const now = saved(h).cards;
  assert.deepEqual([now[0].id, now[0].w, now[0].h, now[0].data.value], ["b", after.w, after.h, 9]);
  // A click is not a drag.
  const text = h.store("dashboard");
  const handle = find(box(page(h), "a"), (n) => n.props.key === "title")[0].props.onDrag;
  handle({ phase: "down" });
  handle({ phase: "up", dx: 1, dy: 1 });
  assert.equal(h.store("dashboard"), text);
  h.dispose();
});

test("asking for an update writes to the card's bot as a routine, once", async () => {
  const h = await open();
  await write(h, { cards: [number("A", { how: "count the stars" })] }, "ses_ada");
  const ask = () => find(box(page(h), "a"), (n) => n.props.key === "ask")[0];
  const sent = [];
  const server = h.ctx.GetService("Server");
  const real = server.RequestAsync;
  server.RequestAsync = (method, url, body, ...rest) => {
    if (/\/prompt$/.test(url)) {
      sent.push([url, body.text]);
    }
    return real(method, url, body, ...rest);
  };
  ask().props.onPress({});
  await h.run(3);
  assert.equal(sent.length, 1);
  assert.match(sent[0][0], /ses_ada/);
  assert.match(sent[0][1], /^\[Routine: .*dashboard\.prompt\.update.*count the stars/);
  assert.equal(ask(), undefined, "while it waits there is nothing to press");
  h.dispose();
});

test("a removed card comes back where it was", async () => {
  const h = await open();
  await write(h, { cards: [number("A"), number("B")] });
  const service = h.ctx.GetService;
  h.ctx.GetService = (name) => (name === "Menu" ? { OpenAsync: async () => "remove" } : service(name));
  await find(box(page(h), "a"), (n) => n.props.key === "dash-menu:a")[0].props.onPress({});
  await settle();
  assert.deepEqual(saved(h).cards.map((c) => c.id), ["b"]);
  h.toasts.at(-1).actions[0].run();
  assert.deepEqual(saved(h).cards.map((c) => c.id), ["a", "b"]);
  h.dispose();
});

test("tabs: a bot makes one, and the page shows its cards", async () => {
  const h = await open();
  await write(h, { cards: [number("A"), number("B", { tab: "Sales" })] });
  const tabs = () => find(page(h), (n) => n.type === "tabs")[0];
  assert.equal(tabs().props.items.length, 2);
  tabs().props.onChange({ value: tabs().props.items[1].id });
  assert.ok(box(page(h), "b"));
  assert.equal(box(page(h), "a"), undefined);
  h.dispose();
});

test("BetterUI cards need BetterUI", async () => {
  const h = await open();
  assert.equal((await read(h)).formats.betterui, undefined);
  await assert.rejects(write(h, { cards: [{ type: "betterui", title: "X", data: { program: "root = Card(\"A\", [])" } }] }), /REFUSED/);
  h.dispose();
});

const SAMPLES = {
  number: { value: 1 }, stats: { items: [{ label: "a", value: 1 }] }, chart: { kind: "column", stacked: true, labels: ["a", "b"], series: [{ name: "x", values: [1, 0] }, { name: "y", values: [2, 0] }] },
  table: { columns: ["a"], rows: [["b"]] }, list: { items: ["a"] }, text: { markdown: "a" }, progress: { items: [{ label: "a", value: 1 }] },
  gauge: { value: 5, warn: 30, bad: 10, label: "x" }, status: { items: [{ label: "a", state: "ok" }, { label: "b", state: "down", note: "n" }] },
  timeline: { items: [{ when: "now", title: "a", state: "now" }, { when: "later", title: "b", note: "n" }] },
  calendar: { month: "2027-02", events: [{ date: "2027-02-28", title: "Last" }, { date: "2027-03-01", title: "Other month" }] },
  heatmap: { from: "2026-01-01", values: Array.from({ length: 365 }, (_, i) => i % 5) }, board: { columns: [{ name: "a", cards: ["b", { title: "c", tag: "t" }] }] },
  todo: { items: ["a", { text: "b", done: true }] }, countdown: { to: "2030-01-01T00:00:00Z", label: "x" }, callout: { text: "a", tone: "warn" },
  funnel: { items: [{ label: "a", value: 0 }, { label: "b", value: 0 }] }, ranking: { items: [{ label: "a", value: 2, delta: -1 }] },
  app: { html: "<p>hi</p><script>card.onChange(() => 1)</script>", values: { a: [1, 2] }, hosts: ["api.github.com"] },
  links: { items: [{ title: "a", url: "https://example.com/x" }] }, buttons: { items: [{ label: "Go", ask: "Do the thing" }] }, image: { file: "pabcdefgh12.img" },
};

test("every type is taken, drawn at its size and at the smallest, and taught by the skill", async () => {
  const M = require("../dashboard-model");
  const { text } = require("../dashboard-skill");
  assert.deepEqual(Object.keys(M.FORMATS).sort(), [...M.TYPES].sort());
  assert.deepEqual(Object.keys(SAMPLES).sort(), M.TYPES.filter((type) => type !== "betterui").sort());
  for (const [type, data] of Object.entries(SAMPLES)) {
    const h = await open();
    await write(h, { cards: [{ type, title: "Big", data }, { type, title: "Small", data, w: 2, h: 2 }] });
    for (const width of [1200, 340]) {
      const tree = page(h, width);
      assert.ok(box(tree, "big") && box(tree, "small"), type);
      const numbers = find(tree, (n) => [n.props.w, n.props.h, n.props.pin?.left, n.props.pin?.top].some((v) => Number.isNaN(v) || v === Infinity || (typeof v === "number" && v < -8)));
      assert.deepEqual(numbers.map((n) => [type, width, n.props.key, n.props.w, n.props.h, n.props.pin]), []);
    }
    assert.ok(text.includes("| `" + type + "` |"), type);
    h.dispose();
  }
});

test("the user ticks a to-do, the bot sees it, and rewriting the list keeps it", async () => {
  const h = await open();
  await write(h, { cards: [{ type: "todo", title: "T", data: { items: ["Buy milk", "Call Ana"] } }] });
  find(box(page(h), "t"), (n) => n.props.role === "checkbox" && n.props.label === "Call Ana")[0].props.onPress({});
  assert.equal((await read(h, { id: "t" })).data.items[1].done, true);
  await write(h, { cards: [{ id: "t", data: { items: ["Call Ana", "New"] } }] });
  assert.deepEqual(saved(h).cards[0].data.items, [{ text: "Call Ana", done: true }, { text: "New" }]);
  h.dispose();
});

test("a button writes to the card's bot, marked so that it teaches no memory", async () => {
  const h = await open();
  await write(h, { cards: [{ type: "buttons", title: "B", data: SAMPLES.buttons }] });
  const sent = [];
  h.onRequest = (method, url, body) => {
    if (/\/prompt$/.test(url)) {
      sent.push(body.text);
    }
  };
  find(box(page(h), "b"), (n) => n.type === "button")[0].props.onPress({});
  await h.run(3);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /^\[Routine: .*Do the thing/);
  h.dispose();
});

test("General and one Fridge for each bot: its tabs, its order, and all of them together", async () => {
  const h = await open();
  await write(h, { cards: [number("N1"), number("N2"), number("N3", { tab: "Work" })] });
  await write(h, { cards: [number("A1"), number("A2"), number("A3", { tab: "Work" })] }, "ses_ada");
  await write(h, { cards: [number("Loose")] }, "ses_other");
  const chip = (id) => find(page(h), (n) => n.props.key === "p:" + id)[0];
  const ids = () => find(page(h), (n) => String(n.props.key).startsWith("card:")).map((n) => n.props.key.slice(5));
  const tabs = () => find(page(h), (n) => n.type === "tabs")[0]?.props.items.map((item) => item.label + ":" + item.badge);
  assert.deepEqual(ids(), ["loose"], "General has what is no bot's");
  assert.equal(tabs(), undefined, "one page alone needs no tabs");
  chip("ada").props.onPress({});
  assert.deepEqual(ids(), ["a1", "a2"]);
  assert.deepEqual(tabs(), ["ADA:2", "Work:1"]);
  const at = () => find(box(page(h), "a1"), (n) => n.props.key === "title")[0].props.onDrag;
  at()({ phase: "down" });
  at()({ phase: "move", dx: 200, dy: 0 });
  page(h);
  at()({ phase: "up", dx: 330, dy: 0 });
  assert.deepEqual(ids().sort(), ["a1", "a2"]);
  assert.ok(saved(h).cards.findIndex((card) => card.id === "a2") < saved(h).cards.findIndex((card) => card.id === "a1"));
  const before = h.store("dashboard");
  withMenu(h, () => "together");
  find(page(h), (n) => n.props.key === "dash-tab-menu")[0].props.onPress({});
  await settle();
  assert.deepEqual(ids(), ["loose", "n1", "n2", "n3", "a2", "a1", "a3"]);
  assert.equal(find(box(page(h), "a1"), (n) => typeof n.props.onDrag === "function").length, 0, "there it is only looked at");
  assert.equal(h.store("dashboard"), before);
  find(page(h), (n) => n.props.key === "back")[0].props.onPress({});
  assert.deepEqual(ids(), ["loose"]);
  h.setStore("bots", { nyx: bots().nyx });
  assert.deepEqual(ids(), ["loose"]);
  assert.deepEqual(tabs(), ["dashboard.home:1", "Work:1", "ADA:2"], "the Fridge of a deleted bot is General's now");
  h.dispose();
});

test("a card goes to General from its menu and back, and its bot still keeps it up to date", async () => {
  const h = await open();
  await write(h, { cards: [number("A"), number("B")] }, "ses_ada");
  let pick = "fridge:";
  withMenu(h, () => pick);
  const menuOf = async (id) => {
    find(box(page(h), id), (n) => n.props.key === "dash-menu:" + id)[0].props.onPress({});
    await settle();
  };
  await menuOf("a");
  assert.equal(saved(h).cards.find((item) => item.id === "a").in, "");
  assert.equal(box(page(h), "a"), undefined);
  await write(h, { cards: [{ id: "a", data: { value: 9 } }] }, "ses_ada");
  const a = saved(h).cards.find((item) => item.id === "a");
  assert.deepEqual([a.in, a.data.value, a.owner.bot], ["", 9, "ada"]);
  assert.equal((await read(h, {}, "ses_ada")).cards.find((item) => item.id === "a").fridge, "General");
  find(page(h), (n) => n.props.key === "p:")[0].props.onPress({});
  assert.ok(box(page(h), "a"));
  pick = "fridge:ada";
  await menuOf("a");
  assert.equal(saved(h).cards.find((item) => item.id === "a").in, "ada");
  h.dispose();
});

test("a bot whose cards are all in a tab opens on it, and one without cards offers to start with it", async () => {
  const h = await open();
  await write(h, { cards: [number("N", { tab: "Work" })] });
  const chip = (id) => find(page(h), (n) => n.props.key === "p:" + id)[0];
  chip("ada").props.onPress({});
  const start = find(page(h), (n) => n.props.key === "start")[0];
  assert.match(start.props.text, /ada/i);
  chip("nyx").props.onPress({});
  assert.ok(box(page(h), "n"));
  h.dispose();
});

test("the strip over a bot's chat opens that bot's panel, and its button that bot's page", async () => {
  const h = await open({ prefs: { mainBot: "nyx", selected: "ada" } });
  await write(h, { cards: [number("N")] });
  await write(h, { cards: [number("A")] }, "ses_ada");
  find(page(h), (n) => n.props.key === "p:ada")[0].props.onPress({});
  assert.ok(box(page(h), "a"));
  const strip = h.render("slot", "composerBot", { sessionId: "ses_nyx" });
  find(strip, (n) => typeof n.props.onPress === "function" && /panel/i.test(JSON.stringify([n.props.key, n.props.text, n.props.label])))[0].props.onPress({});
  const panel = h.render("panel", "bots", { sessionId: "ses_nyx", width: 700, height: 800, active: true });
  const inPanel = () => h.render("panel", "bots", { sessionId: "ses_nyx", width: 700, height: 800, active: true });
  find(panel, (n) => n.props.key === "dashboard")[0].props.onPress({});
  assert.ok(box(inPanel(), "n"), "its own cards inside its panel");
  assert.equal(box(inPanel(), "a"), undefined);
  assert.equal(find(inPanel(), (n) => n.props.key === "p:")[0], undefined, "no choice of bots there");
  assert.ok(box(page(h), "a"), "the big page stays where it was");
  find(inPanel(), (n) => n.props.key === "full")[0].props.onPress({});
  assert.ok(box(page(h), "n"));
  assert.equal(box(page(h), "a"), undefined);
  find(inPanel(), (n) => n.props.key === "profile")[0].props.onPress({});
  h.dispose();
});

test("forty bots with three hundred cards: the bots that fit, the rest in a menu, and only the cards on screen", async () => {
  const many = Object.fromEntries(Array.from({ length: 40 }, (_, i) => ["b" + String(i), bot("b" + String(i), { createdAt: i + 1 })]));
  const h = await openWindow({ bots: many, sessions: Object.fromEntries(Object.keys(many).map((id) => ["ses_" + id, { id: "ses_" + id, agent: id }])), prefs: { mainBot: "b0" } });
  for (let i = 0; i < 30; i += 1) {
    await write(h, { cards: Array.from({ length: 10 }, (_, k) => number("C" + String(k))) }, "ses_b" + String(i));
  }
  assert.equal(saved(h).cards.length, 300);
  const chips = () => find(page(h), (n) => /^p:b/.test(n.props.key)).map((n) => n.props.key.slice(2));
  assert.ok(chips().length > 3 && chips().length < 20, String(chips().length));
  assert.equal(find(page(h), (n) => n.props.key === "dash-people")[0].props.text, "+" + String(40 - chips().length));
  const drawn = () => find(page(h), (n) => String(n.props.key).startsWith("card:")).map((n) => n.props.key);
  const top = drawn();
  assert.ok(top.length < 80, String(top.length));
  withMenu(h, () => "together");
  find(page(h), (n) => n.props.key === "dash-tab-menu")[0].props.onPress({});
  await settle();
  const first = drawn();
  assert.ok(first.length < 80, String(first.length));
  find(page(h), (n) => n.props.key === "page:@all:")[0].props.onScroll({ y: 6000, maxY: 20000 });
  assert.ok(drawn().some((key) => !first.includes(key)), "further down, other cards");
  const { pack } = require("../dashboard-model");
  const { at } = pack(saved(h).cards, 12);
  const taken = new Set();
  for (const p of Object.values(at)) {
    for (let y = p.y; y < p.y + p.h; y += 1) {
      for (let x = p.x; x < p.x + p.w; x += 1) {
        assert.ok(!taken.has(x + ":" + y), "no two cards in one place");
        taken.add(x + ":" + y);
      }
    }
  }
  h.dispose();
});

test("wrong data says the field", async () => {
  const h = await open();
  const no = (type, data, why) => assert.rejects(write(h, { cards: [{ type, title: "x", data }] }), why);
  await no("calendar", { events: [{ date: "30/12", title: "a" }] }, /data\.events\[0\]\.date/);
  await no("status", { items: [{ label: "a", state: "green" }] }, /one of ok, warn/);
  await no("heatmap", { rows: ["a"], columns: ["b", "c"], values: [[1]] }, /data\.values\[0\]/);
  await no("links", { items: [{ title: "a", url: "javascript:alert(1)" }] }, /https/);
  await no("countdown", { to: "tomorrow" }, /data\.to/);
  h.dispose();
});

test("the skill is written once while there are bots, and goes with the last one", async () => {
  const wrote = [];
  const files = { writeBotSkill: async (_, id, text) => { wrote.push([id, text]); return null; }, removeBotSkill: async (_, id) => { wrote.push([id]); return null; } };
  const h = await open({ files });
  await settle();
  assert.equal(wrote.length, 1);
  assert.match(wrote[0][1], /^---\nname: bots-dashboard\ndescription: "/);
  h.setStore("bots", { nyx: bots().nyx });
  await settle();
  assert.equal(wrote.length, 1);
  h.setStore("bots", {});
  await settle();
  assert.deepEqual(wrote[1], ["bots-dashboard"]);
  h.dispose();
  const none = await openWindow({ bots: {}, files });
  await settle();
  assert.equal(wrote.length, 2);
  none.dispose();
});

test("every key and icon the dashboard names exists", () => {
  const source = ["dashboard.js", "dashboard-view.js", "dashboard-charts.js", "dashboard-cards.js"].map((f) => fs.readFileSync(path.join(ROOT, f), "utf8")).join("\n");
  const [en, es] = ["en", "es"].map((l) => JSON.parse(fs.readFileSync(path.join(ROOT, "locales", l + ".json"), "utf8")));
  for (const [, key] of source.matchAll(/"(dashboard\.[A-Za-z.]*[A-Za-z])"/g)) {
    assert.ok(en[key] && es[key], key);
  }
  assert.ok(fs.existsSync(path.join(ROOT, "icons/dashboard.svg")) && fs.existsSync(path.join(ROOT, "icons/grip.svg")));
});

const withMenu = (h, answer) => {
  const service = h.ctx.GetService;
  const seen = [];
  h.ctx.GetService = (name) => (name === "Menu" ? { OpenAsync: async (spec) => (seen.push(spec), answer(spec)) } : service(name));
  return seen;
};
const sending = (h) => {
  const sent = [];
  h.onRequest = (method, url, body) => {
    if (/\/prompt$/.test(url)) {
      sent.push([url, body.text]);
    }
  };
  return sent;
};

test("reading is short: formats only when asked, and only one's own cards or one tab", async () => {
  const h = await open();
  await write(h, { cards: [number("A"), number("B", { tab: "Sales" })] });
  await write(h, { cards: [number("C")] }, "ses_ada");
  assert.equal(typeof (await read(h)).formats, "string");
  assert.deepEqual(Object.keys((await read(h, { formats: ["chart", "nope"] })).formats), ["chart"]);
  assert.deepEqual((await read(h, { mine: true }, "ses_ada")).cards.map((c) => c.id), ["c"]);
  assert.deepEqual((await read(h, { tab: "sales" })).cards.map((c) => c.id), ["b"]);
  h.dispose();
});

test("lists sent as JSON text are taken, and a refusal brings the format", async () => {
  const h = await open();
  await write(h, { cards: JSON.stringify([{ ...number("A"), data: JSON.stringify({ value: 7 }) }]) });
  assert.equal(saved(h).cards[0].data.value, 7);
  await assert.rejects(write(h, { cards: [{ type: "chart", title: "X", data: { kind: "pie" } }] }), /REFUSED.*Format of chart: \{kind/);
  h.dispose();
});

test("a bot's change can be undone, and what it removed comes back", async () => {
  const h = await open();
  await write(h, { cards: [number("A")] });
  await write(h, { cards: [{ id: "a", data: { value: 2 } }] });
  const menu = withMenu(h, () => "past:0");
  await find(box(page(h), "a"), (n) => n.props.key === "dash-menu:a")[0].props.onPress({});
  await settle();
  assert.equal(menu[0].items.find((item) => item.id === "past").children[0].detail, "NYX");
  assert.equal(saved(h).cards[0].data.value, 1);
  await write(h, { remove: ["a"] });
  assert.equal(saved(h).cards.length, 0);
  h.ctx.GetService("Menu").OpenAsync = undefined;
  withMenu(h, () => "gone:0");
  await find(page(h), (n) => n.props.key === "dash-tab-menu")[0].props.onPress({});
  await settle();
  assert.equal(saved(h).cards[0].id, "a");
  h.dispose();
});

test("a whole page is asked for with one message per bot", async () => {
  const h = await open();
  await write(h, { cards: [number("A", { how: "one" }), number("B", { how: "two" }), number("No source")] });
  await write(h, { cards: [number("C", { how: "three" })] }, "ses_ada");
  withMenu(h, () => "together");
  find(page(h), (n) => n.props.key === "dash-tab-menu")[0].props.onPress({});
  await settle();
  const sent = sending(h);
  find(page(h), (n) => n.props.key === "all")[0].props.onPress({});
  await h.run(3);
  assert.equal(sent.length, 2);
  const nyx = sent.find(([url]) => url.includes("ses_nyx"))[1];
  assert.match(nyx, /^\[Routine: [\s\S]*id: a\)[\s\S]*one[\s\S]*id: b\)[\s\S]*two/);
  assert.doesNotMatch(nyx, /no-source/);
  assert.equal(find(page(h), (n) => n.props.key === "all").length, 0, "while all are on their way there is nothing to press");
  h.dispose();
});

test("a turn that ends without the update says so instead of turning for ten minutes", async () => {
  const h = await open();
  await write(h, { cards: [number("A", { how: "one" })] });
  const mark = (key) => find(box(page(h), "a"), (n) => n.props.key === key)[0];
  mark("ask").props.onPress({});
  await h.run(1);
  assert.ok(mark("asking"));
  h.sessions.ses_nyx = { ...h.sessions.ses_nyx, busy: true };
  h.signalOf("Sessions").Fire("ses_nyx");
  h.sessions.ses_nyx = { ...h.sessions.ses_nyx, busy: false };
  h.signalOf("Sessions").Fire("ses_nyx");
  await h.run(2);
  assert.ok(mark("asking"), "a chat rests a moment between two turns");
  await h.run(4);
  assert.ok(mark("failed"));
  await write(h, { cards: [{ id: "a", data: { value: 2 } }] });
  assert.equal(mark("failed"), undefined);
  h.dispose();
});

test("the user adds a task and moves a card on a board; the bot sees both", async () => {
  const h = await open();
  await write(h, { cards: [{ type: "todo", title: "Tasks", data: { items: ["Pay"] } }, { type: "board", title: "Work", data: { columns: [{ name: "Doing", cards: ["Page"] }, { name: "Done", cards: [] }] } }] });
  find(box(page(h), "tasks"), (n) => n.props.key === "add")[0].props.onPress({});
  const field = find(box(page(h), "tasks"), (n) => n.type === "field")[0];
  field.props.editor.SetText("Buy milk");
  field.props.onSubmit();
  assert.deepEqual(saved(h).cards[0].data.items, [{ text: "Pay" }, { text: "Buy milk", by: "user" }]);
  assert.ok(find(box(page(h), "tasks"), (n) => n.text === "Buy milk")[0], "drawn at once");
  await assert.rejects(write(h, { cards: [{ id: "tasks", data: { items: ["Pay"] } }] }), /user changed this card/);
  await read(h, { id: "tasks" });
  await h.run(1);
  await write(h, { cards: [{ id: "tasks", data: { items: ["Buy milk"] } }] });
  const column = (i) => find(box(page(h), "work"), (n) => n.props.key === "c" + String(i) && n.type === "col")[0];
  const held = find(column(0), (n) => n.props.key === "board:work:0:0")[0];
  held.props.onDrag({ phase: "down" });
  held.props.onDrag({ phase: "move", dx: 900, dy: 0 });
  assert.equal(column(1).props.border, "accent", "where it would land is marked");
  held.props.onDrag({ phase: "up", dx: 900, dy: 0 });
  assert.deepEqual(saved(h).cards[1].data.columns.map((c) => c.cards.length), [0, 1]);
  assert.ok(find(column(1), (n) => n.text === "Page")[0]);
  h.dispose();
});

test("old data says its age, and an unreadable dashboard is put aside before writing", async () => {
  const h = await open();
  await write(h, { cards: [number("A", { fresh: "1h" })] });
  assert.equal(find(box(page(h), "a"), (n) => n.props.key === "age").length, 0);
  page(h);
  await h.run(3 * 3600);
  assert.match(find(box(page(h), "a"), (n) => n.props.key === "age")[0].text, /age\.h.*3/);
  h.setStore("dashboard", '{"v":1,"cards":[{"id":"precious"');
  await write(h, { cards: [number("B")] });
  assert.match(h.store("dashboardLost"), /precious/);
  h.dispose();
});

// ---------------------------------------------------------------- free cards

/** The app's web engine, by hand: what was made, what it was told, and a way for a page to speak. */
function engine() {
  const wire = () => {
    const all = [];
    return { Connect: (fn) => all.push(fn), Fire: (...args) => all.forEach((fn) => fn(...args)) };
  };
  const e = { made: [], closed: [], posts: [], said: {}, Message: wire(), Changed: wire(), Available: () => true };
  e.CreateAsync = async (spec) => "embed-" + String(e.made.push(spec));
  e.Close = (id) => e.closed.push(id);
  e.PostMessage = (id, message) => {
    if (message.type === "load") {
      e.said[id] = (e.said[id] ?? []).filter((m) => m.type !== "ready"); // the page empties its list when it gets its card
    }
    e.posts.push([id, message]);
  };
  e.State = () => ({ status: "ready" });
  e.EvalAsync = async (id) => JSON.stringify(e.said[id] ?? []);
  return e;
}
const APP = { type: "app", title: "App", data: { html: "<p>1</p>", values: { n: 1 }, hosts: ["api.github.com"] } };

test("a free card: its page is loaded, updated by values alone, keeps what it saves, and is run before the bot is answered", async () => {
  const e = engine();
  const h = await open({ services: { Embeds: e } });
  e.said["embed-1"] = [{ type: "ready" }];
  const writing = write(h, { cards: [APP] });
  await h.run(1);
  page(h);
  await h.run(1);
  assert.deepEqual(e.posts.map(([, m]) => [m.type, m.html, m.values, m.saved]), [["load", "<p>1</p>", { n: 1 }, null]]);
  e.said["embed-1"] = [{ type: "error", text: "x is not defined (line 3)" }, { type: "loaded", empty: false }];
  await h.run(4);
  assert.match(await writing, /app: ERRORS while running: x is not defined \(line 3\).*press Allow.*api\.github\.com/s);
  assert.deepEqual((await read(h, { id: "app" })).errors, ["x is not defined (line 3)"]);
  assert.ok(find(box(page(h), "app"), (n) => n.props.key === "fix")[0]);

  e.Message.Fire("embed-1", { type: "save", value: { k: 1 } });
  e.Message.Fire("embed-other", { type: "save", value: { k: 9 } });
  await h.run(1);
  assert.deepEqual(saved(h).cards[0].saved, { k: 1 });

  const again = write(h, { cards: [{ id: "app", data: { values: { n: 2 } } }] });
  await h.run(4);
  await again;
  page(h);
  const card = saved(h).cards[0];
  assert.deepEqual([card.data.html, card.data.values, card.data.hosts, card.saved], ["<p>1</p>", { n: 2 }, ["api.github.com"], { k: 1 }]);
  assert.deepEqual(e.posts.at(-1)[1].values, { n: 2 });
  assert.equal(e.posts.at(-1)[1].type, "change", "the page is not started again for new values");
  h.dispose();
});

test("a free card has no internet until the user allows its hosts, and its policy says so", async () => {
  const e = engine();
  const h = await open({ services: { Embeds: e } });
  e.said["embed-1"] = [{ type: "ready" }, { type: "loaded" }];
  const writing = write(h, { cards: [APP] });
  await h.run(5);
  await writing;
  const policy = (html) => /Content-Security-Policy" content="([^"]*)"/.exec(html)[1];
  assert.match(policy(e.made[0].html), /default-src 'none'.*connect-src 'none'; frame-src blob:; form-action 'none'/);
  assert.ok(!policy(e.made[0].html).includes("github"));
  assert.ok(e.made[0].html.includes('\\"sandbox\\", \\"allow-scripts allow-forms\\"') || e.made[0].html.includes('"sandbox", "allow-scripts allow-forms"'));
  find(box(page(h), "app"), (n) => n.props.key === "yes")[0].props.onPress({});
  await h.run(1);
  page(h);
  await h.run(1);
  assert.equal(e.closed.length, e.made.length - 1, "every page made under the old policy is closed");
  assert.match(policy(e.made.at(-1).html), /connect-src https:\/\/api\.github\.com;/);
  assert.equal(find(box(page(h), "app"), (n) => n.props.key === "yes").length, 0);
  // Another host needs another yes, and the bot cannot give it.
  const more = write(h, { cards: [{ id: "app", data: { hosts: ["api.github.com", "evil.example.com"] } }] });
  await h.run(30);
  await more;
  assert.ok(find(box(page(h), "app"), (n) => n.props.key === "yes")[0]);
  await assert.rejects(write(h, { cards: [{ id: "app", allowed: ["evil.example.com"] }] }), /not a field/);
  h.dispose();
});

test("a free card's code: frames and odd hosts are refused, and one press sends one message", async () => {
  const e = engine();
  const h = await open({ services: { Embeds: e } });
  for (const data of [{ html: "<IFRAME src=x>" }, { html: "<p>", hosts: ["localhost"] }, { html: "<p>", hosts: ["127.0.0.1"] }, { html: "<p>", hosts: ["a.com/x"] }, { html: "<p>", hosts: ["a.com; img-src *"] }, {}]) {
    await assert.rejects(write(h, { cards: [{ type: "app", title: "Bad", data }] }), /REFUSED/, JSON.stringify(data));
  }
  e.said["embed-1"] = [{ type: "ready" }, { type: "loaded" }];
  const writing = write(h, { cards: [{ ...APP, data: { html: "<p>1</p>" } }] });
  await h.run(5);
  await writing;
  page(h);
  await h.run(1);
  const id = "embed-" + String(e.made.length);
  e.Message.Fire(id, { type: "ask", text: "hello" });
  e.Message.Fire(id, { type: "ask", text: "hello" });
  await h.run(3);
  assert.equal(h.requests.filter((line) => /ses_nyx\/prompt$/.test(line)).length, 1);
  h.dispose();
});

/** The Fridge plugin as Bots sees it: the user's own boards, lent. */
function lender(cards) {
  const texts = { dashboard: JSON.stringify({ v: 1, tabs: [{ id: "trip", name: "Trip" }], cards }) };
  const given = {};
  const calls = [];
  let state = "active";
  let generation = 1;
  const watching = [];
  const value = {
    version: 2, t: (key) => "F:" + key, states: () => ({}), read: (name) => texts[name] ?? "",
    write: (name, text) => { texts[name] = text; }, run: (id) => calls.push(["run", id]), review: (id) => calls.push(["review", id]),
  };
  const missing = { State: () => "missing", Get: () => null, Generation: () => 0, Changed: { Connect() {} } };
  return {
    texts, given, calls,
    set(next) {
      state = next;
      generation += 1;
      watching.forEach((fn) => fn());
    },
    services: { Contracts: {
      Provide: (id, what) => { given[id] = what; return { Withdraw() {} }; },
      Use: (id) => (id === "fridge" ? { State: () => state, Get: () => value, Generation: () => generation, Changed: { Connect: (fn) => watching.push(fn) } } : missing),
    } },
  };
}
const card = (id, more) => ({ id, type: "number", title: id, data: { value: 1 }, tab: "", w: 3, h: 3, updated: 1, created: 1, owner: { session: "ses_other", name: "Work" }, ...more });
const chips = (h) => find(page(h), (n) => String(n.props.key).startsWith("p:")).map((n) => n.props.label);
const press = (h, key) => find(page(h), (n) => n.props.key === key)[0].props.onPress();
const row = (h) => find(h.render("slot", "bots", {}), (n) => n.props.key === "dashboard")[0];

test("with Fridge there is one General: the user's own boards, and what the bots put there", async () => {
  const f = lender([card("flight", { tab: "trip" }), card("hotel", { tab: "trip" })]);
  const h = await open({ services: f.services });
  await write(h, { cards: [number("A"), number("Shared", { general: true })] });
  const tabs = () => find(page(h), (n) => n.type === "tabs")[0];
  const names = () => tabs().props.items.map((item) => item.label + ":" + item.badge);
  find(h.render("slot", "bots", {}), (n) => n.props.key === "dash-fold")[0].props.onPress();
  assert.equal(find(row(h), (n) => n.props.key === "n")[0].text, "4", "folded, the row counts them all");
  assert.deepEqual(chips(h), ["dashboard.home", "NYX", "ADA"]);
  assert.ok(box(page(h), "flight") && box(page(h), "hotel"), "it opens on the board with cards");
  const all = ["F:dashboard.home:0", "Trip:2", "dashboard.fromBots:1"];
  assert.deepEqual(names(), all);
  tabs().props.onChange({ value: tabs().props.items[2].id });
  assert.ok(box(page(h), "shared"));
  assert.equal(box(page(h), "flight"), undefined);
  assert.deepEqual(names(), all, "the same row of tabs on both sides");
  tabs().props.onChange({ value: tabs().props.items[1].id });
  assert.ok(box(page(h), "flight"));
  press(h, "p:nyx");
  assert.ok(box(page(h), "a"));
  assert.equal(box(page(h), "flight"), undefined);
  press(h, "p:");
  assert.ok(box(page(h), "flight"));
  h.dispose();
});

test("the sidebar lists General and the bots with cards, and the user can fold it", async () => {
  const f = lender([card("flight", { tab: "trip" })]);
  const h = await open({ services: f.services });
  await write(h, { cards: [number("A")] }, "ses_ada");
  const side = () => h.render("slot", "bots", {});
  const list = () => find(side(), (n) => String(n.props.key).startsWith("b:")).map((n) => n.props.key);
  assert.deepEqual(list(), ["b:general", "b:ada"], "General always, and no bot without cards");
  find(side(), (n) => n.props.key === "b:ada")[0].props.onPress();
  await settle();
  assert.ok(box(page(h), "a"));
  find(side(), (n) => n.props.key === "b:general")[0].props.onPress();
  await settle();
  assert.ok(box(page(h), "flight"));
  find(side(), (n) => n.props.key === "dash-fold")[0].props.onPress();
  assert.deepEqual(list(), []);
  assert.equal(h.store("prefs").dashboardFolded, true);
  h.dispose();
});

test("every kind of card is drawn at every size, also with odd figures", async () => {
  const values = [[0, 0, 0], [0.01, 0.02, 0.03], [-5, 0, 5], [-3, -2, -1], [1e12, 1, 1234567890.12]];
  const labels = ["a", "b", "c"];
  const long = "x".repeat(40);
  const cards = [
    ...["line", "column", "bar", "area"].flatMap((kind) => values.map((one) => ({ type: "chart", data: { kind, labels, series: [{ name: "s", values: one }] } }))),
    ...["line", "bar"].map((kind) => ({ type: "chart", data: { kind, labels, series: Array.from({ length: 8 }, (_, i) => ({ name: long.slice(1) + String(i), values: [1, 2, 3] })) } })),
    { type: "chart", data: { kind: "line", labels: ["a"], series: [{ name: "s", values: [4] }] } },
    { type: "chart", data: { kind: "donut", labels, series: [{ name: "s", values: [0, 0, 0] }] } },
    { type: "gauge", data: { value: 1234567890.12, unit: "$" } }, { type: "gauge", data: { value: -5, min: 0, max: 10 } },
    { type: "calendar", data: { month: "2027-01", events: [{ date: "2027-01-05", title: "Dentist" }] } },
    { type: "todo", data: { items: [{ text: "Done", done: true }, "Open"] } }, { type: "progress", data: { items: [{ label: "x", value: 0 }] } },
    { type: "number", data: { value: -0.001, trend: [1, 1, 1] } }, { type: "stats", data: { items: [{ label: long, value: 1e15 }] } },
  ].map((card, i) => ({ ...card, title: "C" + String(i) }));
  const h = await open();
  for (let i = 0; i < cards.length; i += 12) {
    await write(h, { cards: cards.slice(i, i + 12) });
  }
  const bad = [];
  for (const width of [380, 700, 1300]) {
    const tree = page(h, width);
    find(tree, (n) => ["w", "h", "size"].some((name) => typeof n.props?.[name] === "number" && !(n.props[name] >= 0))).forEach((n) => bad.push([width, n.props.key, n.props.w, n.props.h]));
    assert.ok(find(tree, (n) => /Dentist/.test(n.props?.label ?? "")).length > 0, "a date says what is on it");
    assert.ok(find(tree, (n) => n.props?.role === "img" && /a, s: /.test(n.props.label)).length > 0, "a chart says its figures");
  }
  assert.deepEqual(bad, [], "no part has a negative size");
  h.dispose();
});

test("the dots of the row: fold, a new board of the user's, update everything", async () => {
  const f = lender([card("flight", { tab: "trip", how: "the airline's page" })]);
  const h = await open({ services: f.services });
  await write(h, { cards: [number("A", { how: "sales.csv" })] });
  const service = h.ctx.GetService;
  let answer = null;
  let items = [];
  h.ctx.GetService = (name) => (name === "Menu" ? { OpenAsync: async (spec) => { items = spec.items; return answer; } } : service(name));
  const pick = async (id) => {
    answer = id;
    find(h.render("slot", "bots", {}), (n) => n.props.key === "dashboard-menu")[0].props.onPress();
    await settle();
    await h.run(2);
  };
  await pick(null);
  assert.deepEqual(items.map((item) => item.id ?? "-"), ["list", "-", "add", "update", "full", "-", "hide"]);
  assert.equal(items.find((item) => item.id === "update").detail, "2", "the user's and the bots'");
  assert.equal(items[0].checked, true);
  await pick("list");
  assert.equal(h.store("prefs").dashboardFolded, true);
  await pick("add");
  const name = find(page(h), (n) => n.props.key === "mine-dash-name")[0];
  name.props.editor.SetText("Home");
  name.props.onSubmit();
  assert.deepEqual(JSON.parse(f.texts.dashboard).tabs.map((tab) => tab.name), ["Trip", "Home"]);
  await pick("update");
  assert.deepEqual(h.requests.filter((line) => /prompt$/.test(line)).map((line) => /ses_\w+/.exec(line)[0]).sort(), ["ses_nyx", "ses_other"]);
  h.dispose();
});

test("what the user does on their own boards is kept by Fridge, never by Bots", async () => {
  const f = lender([card("flight")]);
  const h = await open({ services: f.services });
  assert.ok(box(page(h), "flight"), "with nothing from the bots it opens on the user's");
  const service = h.ctx.GetService;
  h.ctx.GetService = (name) => (name === "Menu" ? { OpenAsync: async () => "remove" } : service(name));
  press(h, "mine-dash-menu:flight");
  await settle();
  await settle();
  assert.deepEqual(JSON.parse(f.texts.dashboard).cards, []);
  assert.equal(JSON.parse(f.texts.dashboardPast).length, 1);
  assert.equal(h.store("dashboard") ?? "", "");
  h.toasts.at(-1).actions[0].run();
  assert.equal(JSON.parse(f.texts.dashboard).cards[0].id, "flight");
  f.texts.dashboard = JSON.stringify({ v: 1, tabs: [], cards: [card("flight"), card("train")] });
  f.set("active");
  assert.ok(box(page(h), "train"), "a chat's new card shows at once");
  h.dispose();
});

test("Fridge going away takes only the user's boards, and a contract given again takes nothing", async () => {
  const f = lender([card("flight")]);
  const h = await open({ services: f.services });
  await write(h, { cards: [number("A")] });
  press(h, "p:");
  f.set("missing");
  assert.ok(box(page(h), "flight"), "a moment is not gone");
  f.set("active");
  await h.run(3);
  assert.ok(box(page(h), "flight"));
  f.set("missing");
  await h.run(3);
  assert.equal(box(page(h), "flight"), undefined);
  press(h, "p:nyx");
  assert.ok(box(page(h), "a"));
  assert.ok(row(h));
  h.dispose();
});

test("beside Fridge, chats without a bot are sent to the user's boards, and Fridge knows who is a bot", async () => {
  const f = lender([]);
  const h = await open({ services: f.services });
  await write(h, { cards: [number("A")] });
  await assert.rejects(write(h, { cards: [number("B")] }, "ses_other"), /fridge_write/);
  assert.equal((await read(h, {}, "ses_other")).cards.length, 1, "it may still read");
  const said = () => f.given["bots.dashboard"];
  assert.deepEqual([said().version, said().on], [2, true]);
  assert.equal(said().isBot("ses_nyx"), true);
  assert.equal(said().isBot("ses_other", "build"), false);
  h.setStore("prefs", { mainBot: "nyx", dashboard: "panel" });
  assert.equal(said().on, true, "without its row it is still one page");
  assert.equal(row(h), undefined);
  h.setStore("prefs", { mainBot: "nyx", dashboard: "off" });
  assert.equal(said().on, false, "turned off here, Fridge has its own page again");
  h.dispose();
});

test("with one bot: General and that bot", async () => {
  const f = lender([card("flight")]);
  const h = await open({ services: f.services, bots: { nyx: bot("nyx") } });
  assert.equal(chips(h).length, 2);
  await write(h, { cards: [number("A")] });
  press(h, "p:nyx");
  assert.ok(box(page(h), "a"));
  h.dispose();
});

test("a card on another tab is not hidden behind an empty first page", async () => {
  const h = await open();
  assert.equal(find(page(h), (n) => n.props.key === "empty").length, 1);
  await write(h, { cards: [number("A", { tab: "Work" })] });
  assert.ok(box(page(h), "a"));
  await write(h, { cards: [number("B")] });
  find(page(h), (n) => n.type === "tabs")[0].props.onChange({ value: "~" });
  assert.ok(box(page(h), "b"));
  assert.equal(box(page(h), "a"), undefined, "the user's choice stays");
  h.dispose();
});
