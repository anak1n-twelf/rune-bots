const assert = require("node:assert/strict");
const { test } = require("node:test");

const Avatar = require("../avatar");
const Bloub = require("../bloub");
const Motion = require("../motion");
const Assets = require("../oba_plush_assets");

const frame = (id, input, color) => decodeURIComponent(Avatar.frame(id, "plush", color ?? "#1f7cf2", { time: 2.5, age: 1.2, ...input }, 64));

test("every rig has a fur texture, plus the eye and the marks", () => {
  assert.deepEqual(Object.keys(Assets).sort(), [...Avatar.order, "eye", "ball", "bar"].sort());
});

test("Plush draws every rig in every state with what the host's SVG renderer supports", () => {
  for (const id of Avatar.order) {
    for (const state of Motion.STATES) {
      const svg = frame(id, { state });
      assert.ok(svg.includes("<svg ") && svg.endsWith("</svg>"), id + "/" + state);
      assert.ok(!/NaN|undefined|Infinity/.test(svg.replace(/base64,[^"]+/g, "")), id + "/" + state);
      assert.ok(svg.includes("data:image/webp;base64,") && svg.includes("feColorMatrix"));
      assert.ok(!/feTurbulence|feComponentTransfer|color-mix/.test(svg));
    }
  }
});

test("thinking turns the body into three felt balls, blocked into a bar and a ball", () => {
  const thinking = frame("cat", { state: "thinking" });
  assert.equal(thinking.split('<use href="#ball"').length - 1, 3);
  assert.ok(!thinking.includes('href="#eye"'), "the body is gone");
  const blocked = frame("cat", { state: "blocked" });
  assert.equal(blocked.split('<use href="#bar"').length - 1, 1);
  assert.equal(blocked.split('<use href="#ball"').length - 1, 1);
});

test("Plush takes the bot's color and follows the pointer", () => {
  assert.notEqual(frame("cat", { state: "idle" }, "#ff0000"), frame("cat", { state: "idle" }, "#00ff00"));
  const eyeX = (x) => Number(/<g transform="translate\(([-0-9.]+) [-0-9.]+\) scale\([-0-9.]+ 1\)">/.exec(frame("cat", { state: "idle", gaze: { x, y: 0, weight: 1 } }))[1]);
  assert.ok(eyeX(1) > eyeX(-1));
});

test("a still never catches a rig mid-blink", () => {
  // The star's own blink falls on time 0; its picker tile must match a frame with the eyes open.
  const heights = Avatar.order.map((id) => Number(/<use href="#eye"[^>]*scale\([-0-9.]+ ([-0-9.]+)\)"/.exec(frame(id, { state: "idle", time: 0, age: 0 }))[1]) / Avatar.rig(id).eyeScale);
  assert.ok(Math.min(...heights) > 12.9, String(Math.min(...heights)));
});

test("a Bloub changes style keeping its shape and expression", () => {
  assert.equal(Bloub.withStyle("bloub:ghost:happy", "plush"), "plush:ghost:happy");
  assert.equal(Bloub.withStyle("plush:ghost:happy", "flat"), "bloub:ghost:happy");
  assert.equal(Bloub.withStyle("plush:ghost:happy", "plush"), "plush:ghost:happy");
  for (const body of Bloub.Plush.BODIES) {
    assert.ok(Bloub.valid(Bloub.withStyle(Bloub.Plush.id(body, "own"), "flat")), body);
  }
});

test("the call page's copies match the plugin's modules", async () => {
  const { renderBotAvatar } = await import("../call/public/botavatar.mjs");
  const ObaPlush = require("../oba_plush");
  const rig = Avatar.rig("cat");
  const pose = Motion.pose({ seed: rig.seed, time: 3, state: "idle", mood: "neutral", age: 3 });
  assert.equal(renderBotAvatar({ avatarId: "cat", material: "plush", color: "#8b5cf6" }, { size: 64, time: 3 }), ObaPlush.svg(rig, pose, 3, 64, "#8b5cf6"));
});
