// node --test bots/test/lists.test.js
// The sidebar layouts with names (lists.js) and the last line of each chat they show.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { openWindow, bot, find, settle } = require("./support/host");
const Model = require("../model");

const LAYOUTS = ["chats", "names", "cards", "status"];
const fleetOf = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => ["b" + i, bot("b" + i, { createdAt: i + 1 })]));
const sessionsOf = (bots) => Object.fromEntries(Object.values(bots).map((b) => [b.sessionId, { id: b.sessionId, messagesVersion: 1 }]));
const rowOf = (tree, id) => find(tree, (n) => n.props.key === "row:" + id)[0];
const texts = (tree) => find(tree, (n) => n.type === "text").map((n) => n.text);
const said = (id, type, text) => ({ id, type, text, time: { created: 1.8e12, completed: 1.8e12 } });
const open = (layout, bots, more) => openWindow({ bots, sessions: sessionsOf(bots), prefs: { sidebarLayout: layout, sidebarSize: "medium", mainBot: "b0" }, ...more });

for (const layout of LAYOUTS) {
  test(layout + ": every bot shown is named, has one press target, and All bots appears once", async () => {
    const h = await open(layout, fleetOf(4));
    const tree = h.render("slot", "bots", {});
    for (const id of ["b0", "b1", "b2", "b3"]) {
      const row = rowOf(tree, id);
      assert.ok(row, id + " has a row");
      assert.ok(texts(row).includes(id.toUpperCase()), id + " shows its name");
      assert.equal(find(row, (n) => typeof n.props.onPress === "function").length, 1, id + " has one press target");
    }
    assert.equal(find(tree, (n) => n.props.key === "all").length, 1);
    h.dispose();
  });

  test(layout + ": a large fleet is capped and the last row counts exactly the bots left out", async () => {
    const h = await open(layout, fleetOf(30));
    const tree = h.render("slot", "bots", {});
    const shown = find(tree, (n) => String(n.props.key).startsWith("row:")).length;
    assert.ok(shown < 30);
    assert.ok(texts(tree).includes("+" + String(30 - shown)));
    h.dispose();
  });

  test(layout + ": a pinned bot is a card above the list, and Settings previews it with nothing to press", async () => {
    const bots = fleetOf(4);
    bots.b2.pinned = true;
    const h = await open(layout, bots);
    const top = find(h.render("slot", "bots", {}), (n) => n.props.key === "top")[0];
    assert.ok(rowOf(top, "b2"));
    const preview = find(h.render("settings", "bots", { target: "layout" }), (n) => n.props.key === "preview" && n.type === "col")[0];
    assert.ok(find(preview, (n) => String(n.props.key).startsWith("row:")).length >= 4);
    assert.equal(find(preview, (n) => typeof n.props.onPress === "function").length, 0);
    h.dispose();
  });
}

test("chats: shows the last message, marks a reply that lands off screen, and opening the chat clears it", async () => {
  const bots = fleetOf(2);
  const h = await open("chats", bots, { messages: { ses_b1: [said("m1", "user", "Hola"), said("m2", "assistant", "**Listo** <!-- remember color: green -->")] } });
  await h.run(3.5);
  let row = rowOf(h.render("slot", "bots", {}), "b1");
  assert.ok(texts(row).includes("Listo"));
  assert.equal(find(row, (n) => n.props.key === "dot").length, 0, "what was there at start is not unread");
  h.messages.ses_b1.push(said("m3", "assistant", "Otra cosa"));
  h.sessions.ses_b1.messagesVersion = 2;
  await h.run(3.5);
  row = rowOf(h.render("slot", "bots", {}), "b1");
  assert.ok(texts(row).includes("Otra cosa"));
  assert.equal(find(row, (n) => n.props.key === "dot").length, 1);
  h.route = { kind: "session", sessionId: "ses_b1" };
  row = rowOf(h.render("slot", "bots", {}), "b1");
  assert.equal(row.props.fill, "surface-selected");
  assert.equal(find(row, (n) => n.props.key === "dot").length, 0);
  h.dispose();
});

test("a long list at rest draws no animation frames; the bot under the pointer does", async () => {
  const h = await open("names", fleetOf(13));
  h.render("slot", "bots", {});
  await h.run(0.5, () => h.render("slot", "bots", {}));
  const before = h.svgs;
  await h.run(1, () => h.render("slot", "bots", {}));
  assert.equal(h.svgs, before);
  rowOf(h.render("slot", "bots", {}), "b5").props.onHover({ entered: true });
  await h.run(1, () => h.render("slot", "bots", {}));
  assert.ok(h.svgs > before);
  h.dispose();
});

test("status: a waiting bot is in the Needs you list, ahead of the calm ones", async () => {
  const bots = fleetOf(3);
  const sessions = sessionsOf(bots);
  sessions.ses_b2.status = "waiting-question";
  const h = await openWindow({ bots, sessions, prefs: { sidebarLayout: "status", mainBot: "b0" } });
  await settle();
  const tree = h.render("slot", "bots", {});
  const keys = find(tree, (n) => /^(group:|row:)/.test(String(n.props.key))).map((n) => n.props.key);
  assert.deepEqual(keys, ["row:b2", "group:recent", "row:b0", "row:b1"]);
  h.dispose();
});

test("lastLine skips other bots, routines and wordless replies, and reads as plain text", () => {
  const isUser = (m) => !m.text.startsWith("[");
  const line = Model.lastLine([said("1", "user", "Mira"), said("2", "user", "[Routine: x] go"), said("3", "assistant", "")], isUser);
  assert.deepEqual([line.id, line.mine, line.text], ["1", true, "Mira"]);
  assert.equal(Model.plainLine("## Hola\n- **uno** [enlace](https://x.y)\n```js\nlet a_b = 1\n```"), "Hola uno enlace let a_b = 1");
  assert.equal(Model.lastLine([], isUser), null);
});
