const assert = require("node:assert/strict");
const { test } = require("node:test");

const Bloub = require("../bloub");
const Avatar = require("../avatar");
const Model = require("../model");
const Motion = require("../motion");

test("ids round-trip and fall back for unknown parts", () => {
  assert.equal(Bloub.id("ghost", "happy"), "bloub:ghost:happy");
  assert.deepEqual(Bloub.parse("bloub:ghost:happy"), { shape: "ghost", expression: "happy" });
  assert.deepEqual(Bloub.parse("bloub:nope:nope"), { shape: "circle", expression: "neutral" });
  assert.equal(Bloub.is("cat"), false);
  assert.equal(Bloub.valid("bloub:ghost:happy"), true);
  assert.equal(Bloub.valid("bloub:ghost"), false);
  assert.equal(Bloub.valid("bloub:ghost:happy:extra"), false);
  assert.equal(Bloub.valid("bloub:blob:happy"), false);
});

test("the catalog has the 16 flat shapes and 16 expressions", () => {
  assert.equal(Bloub.SHAPES.length, 16);
  assert.deepEqual(Bloub.SHAPES.slice(-2), ["spark", "flower"], "new shapes go last: a color is picked by position");
  assert.equal(Bloub.EXPRESSIONS.length, 16);
});

test("Model.isAvatar accepts both families and nothing else", () => {
  assert.equal(Model.isAvatar("cat"), true);
  assert.equal(Model.isAvatar("bloub:octopus:shy"), true);
  assert.equal(Model.isAvatar("bloub:octopus:grumpy"), false);
  assert.equal(Model.isAvatar("dog"), false);
  assert.equal(Model.isAvatar(undefined), false);
});

test("names and default colors route by family", () => {
  assert.equal(Avatar.name("bloub:ghost:neutral"), "Bloub Ghost");
  assert.equal(Avatar.name("bloub:ghost:happy"), "Bloub Ghost · Happy");
  assert.match(Avatar.defaultColor("bloub:ghost:happy"), /^#[0-9a-f]{6}$/);
  assert.equal(Avatar.name("cat"), Avatar.rig("cat").name);
  assert.equal(Avatar.isBloub("bloub:circle:neutral"), true);
  assert.equal(Avatar.isBloub("cat"), false);
});

test("every shape draws every bot state as a well-formed SVG", () => {
  for (const shape of Bloub.SHAPES) {
    for (const state of Motion.STATES) {
      const svg = Bloub.svg(Bloub.id(shape, "curious"), "#1f7cf2", { state, time: 2.5, age: 1.2 }, 64);
      assert.ok(svg.startsWith("<svg "), shape + "/" + state);
      assert.ok(svg.endsWith("</svg>"));
      assert.ok(!svg.includes("NaN"), shape + "/" + state + " has NaN");
      assert.ok(!svg.includes("undefined"), shape + "/" + state + " has undefined");
      assert.ok(!svg.includes("color-mix"), "the host renderer has no color-mix");
    }
  }
});

test("frames are a pure function of the input", () => {
  const input = { state: "working", time: 3.25, age: 0.9, gaze: { x: 0.5, y: -0.2, weight: 1 }, blend: { state: "idle", t: 0.4, age: 5 } };
  const a = Bloub.svg("bloub:cloud:proud", "#f2384b", input, 64);
  const b = Bloub.svg("bloub:cloud:proud", "#f2384b", { ...input }, 64);
  assert.equal(a, b);
});

test("a still uses Bloub's preview moment instead of t = 0", () => {
  const still = Bloub.svg("bloub:circle:neutral", "#1f7cf2", { state: "thinking", time: 0, age: 0 }, 64);
  assert.ok(still.includes("<circle"), "thinking dots are drawn");
});

test("the gaze moves the eyes the same way as Open Bot Avatar (x right, y down)", () => {
  const eyeX = (svg) => {
    const xs = [...svg.matchAll(/matrix\([^,]+,[^,]+,[^,]+,[^,]+,([-0-9.]+),([-0-9.]+)\)/g)].map((m) => Number(m[1]));
    return xs.reduce((sum, x) => sum + x, 0) / xs.length;
  };
  const base = { state: "idle", time: 2, age: 2 };
  const left = Bloub.svg("bloub:circle:neutral", "#1f7cf2", { ...base, gaze: { x: -1, y: 0, weight: 1 } }, 64);
  const right = Bloub.svg("bloub:circle:neutral", "#1f7cf2", { ...base, gaze: { x: 1, y: 0, weight: 1 } }, 64);
  assert.ok(eyeX(right) > eyeX(left));
});

test("Avatar.frame serves Bloub ids as SVG data URLs and ignores the material", () => {
  const input = { state: "idle", time: 1, age: 1 };
  const flat = Avatar.frame("bloub:ghost:happy", "flat", "#8b5cf6", input, 64);
  const metal = Avatar.frame("bloub:ghost:happy", "metal", "#8b5cf6", input, 64);
  assert.ok(flat.startsWith("data:image/svg+xml;utf8,"));
  assert.equal(decodeURIComponent(flat), decodeURIComponent(metal));
});

const Plush = require("../bloub_plush");

test("plush ids: characters and felt shapes, with an own face", () => {
  assert.equal(Plush.CHARACTERS.join(","), "nexo,vita,cloe,malu,yoshi,fred");
  assert.equal(Plush.BODIES.length, 22);
  assert.equal(Plush.FACES[0], "own");
  assert.equal(Model.isAvatar("plush:nexo:own"), true);
  assert.equal(Model.isAvatar("plush:ghost:happy"), true);
  assert.equal(Model.isAvatar("plush:dog:own"), false);
  assert.equal(Bloub.is("plush:nexo:own"), true);
  assert.equal(Bloub.isFlat("plush:nexo:own"), false);
  assert.equal(Avatar.isBloub("plush:nexo:own"), true);
  assert.equal(Avatar.name("plush:nexo:own"), "Nexo");
  assert.equal(Avatar.name("plush:ghost:happy"), "Plush Ghost · Happy");
  assert.equal(Avatar.defaultColor("plush:nexo:own"), "#ff6a1a");
  for (const body of Plush.BODIES) {
    assert.ok(Avatar.PALETTE.includes(Avatar.defaultColor(Plush.id(body, "own"))), body + " defaults to a palette color");
  }
});

test("every plush body draws every bot state with its textures inline", () => {
  for (const body of Plush.BODIES) {
    for (const state of Motion.STATES) {
      const svg = Bloub.svg(Plush.id(body, "own"), "#1f7cf2", { state, time: 2.5, age: 1.2 }, 64);
      assert.ok(svg.startsWith("<svg ") && svg.endsWith("</svg>"), body + "/" + state);
      assert.ok(!svg.includes("NaN") && !svg.includes("undefined"), body + "/" + state);
      assert.ok(svg.includes("data:image/webp;base64,"), body + " has its texture");
      assert.ok(!svg.includes("mix-blend-mode") && !svg.includes("color-mix"));
    }
  }
});

test("felt shapes and characters take the bot color; a character in its own color keeps its paint", () => {
  const shape = Bloub.svg("plush:ghost:own", "#ff0000", { state: "idle", time: 1, age: 1 }, 64);
  const other = Bloub.svg("plush:ghost:own", "#00ff00", { state: "idle", time: 1, age: 1 }, 64);
  assert.ok(shape.includes("feColorMatrix") && !shape.includes("feComponentTransfer"));
  assert.notEqual(shape, other);
  const input = { state: "idle", time: 1, age: 1 };
  const own = Bloub.svg("plush:nexo:own", Avatar.defaultColor("plush:nexo:own"), input, 64);
  assert.ok(!own.includes("feColorMatrix"), "own color draws the painted texture untouched");
  const blue = Bloub.svg("plush:nexo:own", "#1f7cf2", input, 64);
  const green = Bloub.svg("plush:nexo:own", "#1fbf68", input, 64);
  assert.ok(blue.includes("feColorMatrix") && blue !== green, "any other color recolors it");
});

test("thinking shows the felt dots and waiting the badge", () => {
  const thinking = Bloub.svg("plush:nexo:own", "", { state: "thinking", time: 2, age: 1 }, 64);
  assert.equal((thinking.match(/<use href="#ball"/g) ?? []).length, 3);
  const waiting = Bloub.svg("plush:nexo:own", "", { state: "waiting", time: 2, age: 1 }, 64);
  assert.equal((waiting.match(/<use href="#ball"/g) ?? []).length, 1);
});

test("plush frames are a pure function of the input", () => {
  const input = { state: "blocked", time: 4.2, age: 0.3, blend: { state: "working", t: 0.5, age: 2 } };
  assert.equal(Bloub.svg("plush:vita:curious", "", input, 64), Bloub.svg("plush:vita:curious", "", { ...input }, 64));
});

test("a plush coat takes the color it is given", () => {
  const Tint = require("../plush_tint");
  for (const color of Avatar.PALETTE) {
    const want = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255);
    const got = Tint.coatLines(color).map(([a, b]) => a * Tint.COAT_GRAY + b);
    got.forEach((v, i) => assert.ok(Math.abs(v - want[i]) < 0.11, color + " gives " + got.map((x) => x.toFixed(2))));
  }
  assert.notEqual(Tint.coatFilter("t", "#1f7cf2"), Tint.filter("t", "#1f7cf2"), "the two tints do not share a cache entry");
});

test("a bot that still says fuzzy is drawn in Plush, in the app and on the call page", async () => {
  const input = { state: "idle", time: 1, age: 1 };
  assert.ok(!Avatar.MATERIALS.includes("fuzzy"));
  assert.equal(Avatar.material("fuzzy"), "plush");
  assert.equal(Avatar.material(undefined), "solid");
  assert.equal(decodeURIComponent(Avatar.frame("cat", "fuzzy", "#8b5cf6", input, 64)), decodeURIComponent(Avatar.frame("cat", "plush", "#8b5cf6", input, 64)));
  const { renderBotAvatar } = await import("../call/public/botavatar.mjs");
  const look = { avatarId: "cat", color: "#8b5cf6" };
  assert.equal(renderBotAvatar({ ...look, material: "fuzzy" }, { size: 64, time: 1 }), renderBotAvatar({ ...look, material: "plush" }, { size: 64, time: 1 }));
});
