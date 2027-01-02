"use strict";

// In Psychoscript charCodeAt(i) on a long text with characters outside ASCII walks from its start, so a loop over 17 KB
// passed the host's 250 ms and the plugin did not start (issue #14). Node does not show it: count the calls instead.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const Utf8 = require("../utf8");
const Skill = require("../dashboard-skill");

function longReads(run) {
  const real = String.prototype.charCodeAt;
  let count = 0;
  String.prototype.charCodeAt = function charCodeAt(i) {
    if (this.length > 1000) count += 1;
    return real.call(this, i);
  };
  try {
    run();
  } finally {
    String.prototype.charCodeAt = real;
  }
  return count;
}

const LONG = "canción × 😀. ".repeat(1500);

test("long texts are not read character by character", () => {
  assert.equal(longReads(() => Skill.make(Skill.WORDS)), 0);
  assert.equal(longReads(() => Utf8.byteLength(LONG)), 0);
  assert.equal(longReads(() => Utf8.encode(LONG)), 0);
  assert.equal(longReads(() => Utf8.cut(LONG, 20000)), 0);
});

test("the lengths, cuts and base64 are the ones of UTF-8", async () => {
  const bytes = Buffer.from(LONG, "utf8");
  assert.equal(Utf8.byteLength(LONG), bytes.length);
  assert.deepEqual(Utf8.encode(LONG), [...bytes]);
  assert.equal(Utf8.base64(LONG), bytes.toString("base64"));
  assert.equal(await Utf8.base64Async(LONG), bytes.toString("base64"));
  for (let limit = 0; limit < 40; limit += 1) {
    const cut = Utf8.cut(LONG, limit);
    assert.ok(LONG.startsWith(cut) && Buffer.byteLength(cut) <= limit && Buffer.byteLength(cut) > limit - 4);
  }
});

test("the skill keeps its version, so nobody's copy is written again", () => {
  assert.equal(Skill.version, "17516-1905941343");
});
