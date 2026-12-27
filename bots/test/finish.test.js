const assert = require("node:assert/strict");
const { test } = require("node:test");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const Avatar = require("../avatar");
const Bloub = require("../bloub");
const Finish = require("../finish");
const Model = require("../model");
const Motion = require("../motion");

const bots = path.join(__dirname, "..");
const draw = (id, material, color, input, size) => decodeURIComponent(Avatar.frame(id, material, color, input, size ?? 64).slice("data:image/svg+xml;utf8,".length));

function wellFormed(svg, what) {
  assert.ok(svg.startsWith("<svg ") && svg.endsWith("</svg>"), what);
  assert.ok(!/NaN|undefined|Infinity|null/.test(svg), what + " has a bad value");
  // Every reference resolves, and no id is defined twice.
  const ids = Array.from(svg.matchAll(/ id="([^"]+)"/g), (m) => m[1]);
  assert.equal(new Set(ids).size, ids.length, what + " repeats an id");
  for (const [, a, b] of svg.matchAll(/url\(#([^)]+)\)|href="#([^"]+)"/g)) {
    assert.ok(ids.includes(a ?? b), what + " misses #" + (a ?? b));
  }
  const open = [];
  for (const [, close, tag, empty] of svg.matchAll(/<(\/?)([a-zA-Z]+)[^>]*?(\/?)>/g)) {
    if (close) {
      assert.equal(open.pop(), tag, what);
    } else if (!empty) {
      open.push(tag);
    }
  }
  assert.equal(open.length, 0, what);
}

test("sticker and matrix ids are valid, named and parsed", () => {
  for (const style of Finish.STYLES) {
    const id = Bloub.id("ghost", "happy", style);
    assert.equal(id, style + ":ghost:happy");
    assert.equal(Model.isAvatar(id), true);
    assert.equal(Model.isAvatar(style + ":ghost:own"), false);
    assert.equal(Model.isAvatar(style + ":dog:happy"), false);
    assert.equal(Bloub.isFlat(id), false);
    assert.equal(Bloub.style(id), style);
    assert.deepEqual(Bloub.parse(id), { shape: "ghost", expression: "happy" });
    assert.equal(Avatar.defaultColor(id), Avatar.defaultColor("bloub:ghost:happy"));
  }
  assert.equal(Avatar.name("sticker:ghost:happy"), "Sticker Ghost · Happy");
  assert.equal(Avatar.name("matrix:ghost:neutral"), "Matrix Ghost");
});

test("a style change between any two styles keeps the shape and the expression", () => {
  for (const from of Bloub.STYLES) {
    for (const to of Bloub.STYLES) {
      const id = Bloub.withStyle("bloub:cloud:proud", from);
      assert.equal(Bloub.withStyle(id, to), Bloub.withStyle("bloub:cloud:proud", to), from + " to " + to);
    }
  }
  assert.equal(Bloub.withStyle("plush:nexo:own", "sticker"), "sticker:squircle:neutral");
});

test("every Bloub shape draws every state in both finishes", () => {
  for (const style of Finish.STYLES) {
    for (const shape of Bloub.SHAPES) {
      for (const state of Motion.STATES) {
        wellFormed(draw(Bloub.id(shape, "curious", style), "flat", "#1f7cf2", { state, time: 2.5, age: 1.2 }), [style, shape, state].join("/"));
      }
    }
  }
});

test("every Open Bot Avatar draws every state in both finishes, also while changing state", () => {
  for (const style of Finish.STYLES) {
    for (const id of Avatar.order) {
      for (const state of Motion.STATES) {
        wellFormed(draw(id, style, "#8b5cf6", { state, time: 2.5, age: 1.2 }), [style, id, state].join("/"));
      }
      for (const t of [0.2, 0.5, 0.8]) {
        wellFormed(draw(id, style, "#8b5cf6", { state: "thinking", time: 2.5, age: t * 0.4, blend: { state: "idle", t, age: 3 } }), [style, id, "blend", t].join("/"));
      }
    }
  }
});

test("the finishes take the color, move, and stay a pure function of the input", () => {
  for (const [id, material] of [["sticker:ghost:happy", "flat"], ["matrix:ghost:happy", "flat"], ["cat", "sticker"], ["cat", "matrix"]]) {
    const input = { state: "idle", time: 2, age: 2 };
    const seen = new Set(Avatar.PALETTE.map((color) => draw(id, material, color, input)));
    assert.equal(seen.size, Avatar.PALETTE.length, id + " " + material);
    assert.notEqual(draw(id, material, "#1f7cf2", input), draw(id, material, "#1f7cf2", { ...input, time: 4, age: 4 }));
  }
  const input = { state: "working", time: 3.25, age: 0.9, blend: { state: "idle", t: 0.4, age: 5 } };
  assert.equal(Bloub.svg("matrix:cloud:proud", "#f2384b", input, 64), Bloub.svg("matrix:cloud:proud", "#f2384b", { ...input }, 64));
});

test("path points follow absolute, relative, smooth and arc commands", () => {
  assert.deepEqual(Finish.pathPoints("M1 2L3 4Z"), [[1, 2], [3, 4]]);
  assert.deepEqual(Finish.pathPoints("M10 10l5-5 5 5zl1 1"), [[10, 10], [15, 5], [20, 10], [11, 11]]);
  assert.deepEqual(Finish.pathPoints("M0 0A5 5 0 0110 0"), [[0, 0], [10, 0]]);
  assert.deepEqual(Finish.pathPoints("M0 0q2 4 4 0t4 0"), [[0, 0], [2, 2], [4, 0], [6, -2], [8, 0]]);
});

test("the voice call page draws the finishes from a generated copy", async () => {
  const { convert } = await import(pathToFileURL(path.join(bots, "tools", "bloub-port", "finish.mjs")).href);
  const copy = readFileSync(path.join(bots, "call", "public", "avatar", "finish.mjs"), "utf8").replace(/\r\n/g, "\n");
  assert.equal(copy, convert(readFileSync(path.join(bots, "finish.js"), "utf8")), "run node bots/tools/bloub-port/finish.mjs");
  const { renderBotAvatar, MATERIALS } = await import(pathToFileURL(path.join(bots, "call", "public", "botavatar.mjs")).href);
  assert.deepEqual(MATERIALS, Avatar.MATERIALS);
  for (const material of Finish.STYLES) {
    for (const pose of ["idle", "listening", "thinking", "speaking"]) {
      wellFormed(renderBotAvatar({ avatarId: "cat", material, color: "#8b5cf6" }, { size: 256, pose, time: 3 }), material + "/" + pose);
    }
  }
});
