"use strict";

// What the plugin loads and makes when OpenCode starts: the host stops it at 250 ms, and every start pays for it.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

test("the names of the Bloub avatars are the ones its engine draws", () => {
  const Ids = require("../bloub_ids");
  const Core = require("../bloub_core");
  const ids = (list) => list.map((item) => item.id);
  assert.deepEqual(Ids.SHAPES, ids(Core.SHAPES));
  assert.deepEqual(Ids.EXPRESSIONS, ids(Core.EXPRESSIONS));
  assert.deepEqual(Ids.CHARACTERS, ids(Core.PLUSH_CHARACTERS));
  assert.equal(Ids.BODY_RADIUS, Core.BODY_RADIUS);
  assert.equal(Ids.HALF_VIEWBOX, Core.HALF_VIEWBOX);
});

test("lists and checks of avatars do not load the Bloub engine", () => {
  const code = 'const M = require("./model"), B = require("./bloub");'
    + 'if (!M.isAvatar("bloub:ghost:happy") || !M.isAvatar("plush:nexo:own") || M.isAvatar("bloub:no:happy")) throw new Error("ids");'
    + 'B.name("plush:ghost:happy"); B.defaultColor("bloub:ghost:happy");'
    + 'const loaded = () => Object.keys(require.cache).some((file) => file.endsWith("bloub_core.js"));'
    + 'if (loaded()) throw new Error("loaded too early");'
    + 'B.svg("bloub:ghost:happy", "#1f7cf2", { state: "idle", time: 1, age: 1 }, 64); if (!loaded()) throw new Error("not loaded");';
  execFileSync(process.execPath, ["-e", code], { cwd: path.join(__dirname, ".."), stdio: "pipe" });
});
