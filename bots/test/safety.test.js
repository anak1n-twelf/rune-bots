// node --test bots/test/safety.test.js
// Templates from other people, deletions that cannot be undone, and a bot whose first chat could not be created.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { openWindow, bot, find, press, settle } = require("./support/host");
const Model = require("../model");
const Avatar = require("../avatar");

test("a template keeps a plain colour and a known material, and nothing else", () => {
  const shared = Model.buildTemplate(bot("a"), [], []);
  const read = (look) => {
    const [template, err] = Model.parseTemplate(JSON.stringify({ ...shared, template: { ...shared.template, ...look } }));
    assert.equal(err ?? null, null);
    return [template.color, template.material];
  };
  for (const material of Avatar.MATERIALS) {
    assert.deepEqual(read({ color: "#F8a01c", material }), ["#F8a01c", material]);
  }
  assert.deepEqual(read({ color: "#F8a01c", material: "fuzzy" }), ["#F8a01c", "plush"]);
  assert.deepEqual(read({ color: '#fff"/><script>', material: "__proto__" }), ["", "solid"]);
  assert.deepEqual(read({ color: 7, material: null }), ["", "solid"]);
});

test("a memory is deleted on the second press, not the first", async () => {
  const memories = [{ id: "m1", text: "likes tea", origin: "manual", at: 1 }, { id: "m2", text: "likes jazz", origin: "manual", at: 2 }];
  const h = await openWindow({ bots: { a: bot("a", { memories }) }, prefs: { selected: "a" } });
  const draw = () => h.render("panel", "bots", { directory: "/home/u/OpenCode Bots/a" });
  draw();
  await h.run(0.1, () => {});
  press(draw(), "tab.memory");
  const kept = () => h.store("bots").a.memories.map((memory) => memory.id);
  const button = () => find(draw(), (n) => n.props != null && n.props.key === "forget-a-m1" && typeof n.props.onPress === "function")[0];
  assert.equal(button().props.icon, "trash");
  await button().props.onPress({ kind: "press" });
  assert.deepEqual(kept(), ["m1", "m2"]);
  assert.equal(button().props.text, "confirm.remove");
  await button().props.onPress({ kind: "press" });
  await settle();
  assert.deepEqual(kept(), ["m2"]);
});

test("a bot whose first chat fails is kept, so its files are not left behind", async () => {
  const h = await openWindow({ bots: {}, prefs: {} });
  const tree = h.render("dialog", "new", {});
  find(tree, (n) => n.props != null && n.props.key === "name" && n.props.editor != null)[0].props.editor.SetText("Broken");
  h.onRequest = async (method, route) => (method === "POST" && route === "/api/session" ? { ok: false, status: 500, error: "boom" } : undefined);
  const made = press(tree, "new.create");
  await h.run(3, () => {});
  await made;
  const saved = Object.values(h.store("bots"));
  assert.equal(saved.length, 1);
  assert.equal(saved[0].name, "Broken");
  assert.ok(saved[0].sessionId == null);
  assert.ok(h.toasts.some((toast) => toast.variant === "error"));
});

test("a failed routine is told once", async () => {
  const h = await openWindow({
    bots: { a: bot("a", { routineMeta: { r1: { kind: "daily", time: "09:00" } } }) }, prefs: {},
    automations: [{ id: "r1", name: "Report", lastOutcome: "failed", lastRunAt: 5 }],
  });
  await h.run(700, () => {});
  assert.equal(h.toasts.filter((toast) => toast.variant === "error" && /Report/.test(toast.description ?? "")).length, 1);
  h.dispose();
});

