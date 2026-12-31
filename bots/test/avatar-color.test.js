// Near-black avatar colours are drawn light enough to stand out; every other colour is left as it is.
const assert = require("node:assert/strict");
const Avatar = require("../avatar.js");

assert.equal(Avatar.legible("#2b2b33"), "#4e4e55");
assert.equal(Avatar.legible("#000000"), "#555555");
for (const color of Avatar.PALETTE.filter((c) => c !== "#2b2b33")) {
	assert.equal(Avatar.legible(color), color);
}
console.log("OK avatar colours");

const { test } = require("node:test");
const { openWindow, bot, find } = require("./support/host");

/** `n` pinned bots in the grid, all with a full-size face, and how to draw and read them. */
async function crowd(n, states = {}) {
  const ids = Array.from({ length: n }, (_, i) => "b" + String(i));
  const sessions = Object.fromEntries(ids.map((id) => ["ses_" + id, { id: "ses_" + id, busy: states[id] === "busy", status: states[id] ?? "idle" }]));
  const h = await openWindow({ bots: Object.fromEntries(ids.map((id, i) => [id, bot(id, { createdAt: i + 1, pinned: true })])), sessions, prefs: { sidebarLayout: "grid", mainBot: "b0" } });
  const draw = () => h.render("slot", "bots", {});
  const image = (id) => {
    const tile = find(draw(), (node) => node.type === "frame" && node.props.key === id)[0];
    const props = find(tile, (node) => node.type === "image")[0].props;
    return h.images.get(props.image)?.src ?? props.src;
  };
  const moves = async () => {
    const seen = Object.fromEntries(ids.map((id) => [id, new Set()]));
    await h.run(2, () => ids.forEach((id) => seen[id].add(image(id))));
    return ids.filter((id) => seen[id].size > 5);
  };
  draw();
  await h.run(1.5, draw);
  return { h, draw, image, moves, ids };
}

test("many avatars: ten all move, and past the budget some keep a full pace instead of all of them stopping", async () => {
  const few = await crowd(10);
  assert.equal((await few.moves()).length, 10);
  few.h.dispose();
  for (const n of [20, 28, 40]) {
    const many = await crowd(n);
    const before = many.h.svgs;
    assert.equal((await many.moves()).length, 14, String(n));
    assert.ok(many.h.svgs - before >= 14 * 20, "about twelve frames a second each");
    const live = [...many.h.images.values()].filter((one) => !one.gone && !one.src.startsWith("data:")).length;
    assert.ok(live <= 28, "live frames " + String(live));
    many.h.dispose();
  }
});

test("many avatars: a bot that starts to work or is under the pointer moves, and a still follows its state", async () => {
  const { h, draw, image, moves } = await crowd(40);
  assert.ok(!(await moves()).includes("b39"));
  h.sessions.ses_b39.busy = true;
  h.signalOf("Sessions").Fire();
  assert.ok((await moves()).includes("b39"), "at work");
  assert.ok(!(await moves()).includes("b38"));
  const tile = find(draw(), (n) => n.type === "frame" && n.props.key === "b37")[0];
  find(tile, (n) => n.props.key === "0:0")[0].props.onHover({ entered: true });
  assert.ok((await moves()).includes("b37"), "under the pointer");
  h.route = { kind: "session", sessionId: "ses_b38" };
  assert.ok((await moves()).includes("b38"), "its chat is open");
  h.dispose();

  const busy = Object.fromEntries(Array.from({ length: 40 }, (_, i) => ["b" + String(i), "busy"]));
  const all = await crowd(40, busy);
  const resting = all.ids.filter((id) => id !== "b0").at(-1);
  assert.ok(!(await all.moves()).includes(resting));
  const before = all.image(resting);
  all.h.sessions["ses_" + resting].busy = false;
  all.h.sessions["ses_" + resting].status = "idle";
  all.h.signalOf("Sessions").Fire();
  await all.h.run(0.3, all.draw);
  assert.notEqual(all.image(resting), before, "its picture is the one of its new state");
  all.h.dispose();
});

test("the drawn stills are kept by size: browsing every style does not fill the memory", () => {
  const { freshModule } = require("./support/host");
  const A = freshModule("avatar");
  const Bloub = freshModule("bloub");
  let drawn = 0;
  const draw = (id, material) => {
    const url = A.frame(id, material, A.defaultColor(id), { seed: 0, time: 0, state: "idle", age: 0 }, 68);
    drawn += url.length;
    return url;
  };
  for (const material of A.MATERIALS) {
    A.order.forEach((id) => draw(id, material));
  }
  for (const expression of Bloub.EXPRESSIONS) {
    Bloub.SHAPES.forEach((shape) => draw(Bloub.id(shape, expression, "sticker"), "flat"));
  }
  assert.ok(drawn > 8e6);
  assert.ok(A.cacheSize() <= 4e6 && A.cacheSize() > 2e6, String(A.cacheSize()));
});
