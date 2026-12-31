// node --test bots/test/settings.test.js
// Settings › Bots: four short tabs, what each one holds, and how search lands on the right one.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { openWindow, bot, find, press, settle } = require("./support/host");

const rows = (tree) => find(tree, (n) => n.type === "settingsRow").map((n) => n.props.id);
const draw = (h, target) => h.render("settings", "bots", { target });
const callModule = {
  create: () => ({
    available: () => true,
    getSettings: async () => [{ options: {}, bots: {}, catalog: { models: [], voices: {}, voiceModels: {}, providers: {} } }, null],
    getKeys: async () => [{ keys: { FISH_API_KEY: true } }, null],
    getAgents: async () => [{ ok: false, reason: "none" }, null],
  }),
};
const seven = Object.fromEntries(Array.from({ length: 7 }, (_, i) => ["b" + i, bot("b" + i)]));

test("each tab is short and shows only its own rows", async () => {
  const h = await openWindow({ bots: seven, callModule });
  let tree = draw(h);
  assert.deepEqual(rows(tree), [...Object.keys(seven), "new", "material"]);
  assert.equal(find(tree, (n) => n.props.key === "remove" && n.props.icon === "trash").length, 7, "each bot can be removed from its row");
  press(tree, "settings.tab.sidebar");
  tree = draw(h);
  assert.deepEqual(rows(tree), ["layoutPreview", "layout", "dashboard", ...(rows(tree).includes("names") ? ["names"] : []), "fill", "needsPlace", "needsSize", "news", "size", "follow", "composerBot"]);
  press(tree, "settings.tab.advanced");
  assert.deepEqual(rows(draw(h)), ["root", "remote", "avatars"]);
  h.dispose();
});

test("removing a bot from its row asks first, and removes only that bot", async () => {
  const h = await openWindow({ bots: seven });
  const dialog = h.ctx.GetService("Dialog");
  const removeThird = async (answer) => {
    dialog.ConfirmAsync = async () => answer;
    find(draw(h), (n) => n.props.key === "remove")[2].props.onPress();
    for (let i = 0; i < 20; i++) {
      await settle();
    }
    return rows(draw(h));
  };
  const before = rows(draw(h));
  assert.deepEqual(await removeThird(false), before);
  assert.deepEqual(await removeThird(true), before.filter((_, i) => i !== 2));
  h.dispose();
});

test("a voice service is one line until it is opened, and only one is open", async () => {
  const h = await openWindow({ bots: {}, callModule });
  press(draw(h), "settings.tab.calls");
  for (let i = 0; i < 8; i++) {
    await settle();
  }
  const keys = () => rows(draw(h)).filter((id) => id.startsWith("key-"));
  assert.deepEqual(keys(), []);
  press(draw(h), "call.keys.change");
  assert.deepEqual(keys(), ["key-FISH_API_KEY", "key-FISH_AGENT_ID"]);
  press(draw(h), "call.keys.setup");
  assert.deepEqual(keys(), ["key-ELEVENLABS_API_KEY", "key-ELEVENLABS_AGENT_ID"]);
  press(draw(h), "call.keys.close");
  assert.deepEqual(keys(), []);
  h.dispose();
});

test("every search entry opens the tab that holds its row, and the user can then change tab", async () => {
  const h = await openWindow({ bots: seven, callModule });
  h.routeChanged.Fire({ kind: "settings", settingsPage: "bots.bots" });
  for (let i = 0; i < 8; i++) {
    await settle();
  }
  const entries = h.spec("settings", "bots").entries.map((entry) => entry.id).filter((id) => id !== "bots");
  assert.ok(entries.length >= 8);
  for (const id of entries) {
    assert.ok(rows(draw(h, id)).includes(id), id);
  }
  press(draw(h, "remote"), "settings.tab.bots");
  assert.ok(rows(draw(h, "remote")).includes("material"));
  h.dispose();
});

test("the avatars to pick wrap to the width of the panel, in both families", async () => {
  const h = await openWindow({ bots: { a: bot("a", { directory: "/home/u/OpenCode Bots/a" }) } });
  const draw = () => h.render("panel", "bots", { directory: "/home/u/OpenCode Bots/a" });
  for (const family of ["oba", "bloub"]) {
    press(draw(), "avatar.family." + family);
    const tiles = find(draw(), (n) => n.props.key === "tiles");
    assert.equal(tiles.length, 1);
    assert.equal(tiles[0].props.wrap, true);
    assert.ok(tiles[0].children.length >= 14);
  }
  h.dispose();
});

test("no calls tab without the call feature", async () => {
  const h = await openWindow({ bots: {} });
  assert.equal(find(draw(h), (n) => n.props.text === "settings.tab.calls" || n.text === "settings.tab.calls").length, 0);
  h.dispose();
});
