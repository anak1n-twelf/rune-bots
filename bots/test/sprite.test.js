// node --test bots/test/sprite.test.js
// The memo around avatars (sprite.js): a picture that was still decoding when a subtree was built must get drawn.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");

const status = {};
let seq = 0;

function loadSprite() {
  const file = path.join(__dirname, "..", "sprite.js");
  const plain = Module._load;
  Module._load = (request, ...rest) => {
    if (request === "@opencode/ui") {
      return {};
    }
    if (request === "./avatar") {
      return { imageStatus: (id) => status[id], touch() {}, loadStill: (src) => [src] };
    }
    return plain(request, ...rest);
  };
  try {
    delete require.cache[file];
    return require(file);
  } finally {
    Module._load = plain;
  }
}

/** The host's Memo: the same key and version give back the node of the last build. */
function hostView() {
  const cache = new Map();
  return {
    Memo(key, version, build) {
      const last = cache.get(key);
      if (last !== undefined && last.version === version) {
        return last.node;
      }
      const node = build();
      cache.set(key, { version, node });
      return node;
    },
  };
}

test("a new picture that was decoding when it replaced a loaded one is drawn once it is ready", () => {
  const S = loadSprite();
  const view = hostView();
  const draw = (src) => S.memo(view, "face", src, () => {
    seq += 1;
    return status[S.still(src)] === "loaded" ? src : "empty";
  });
  status.small = "loaded";
  assert.equal(draw("small"), "small");
  status.asleep = "loading";
  assert.equal(draw("asleep"), "empty");
  status.asleep = "loaded";
  assert.equal(draw("asleep"), "asleep");
  const builds = seq;
  assert.equal(draw("asleep"), "asleep");
  assert.equal(seq, builds, "nothing changed: no rebuild");
  status.asleep = "loading";
  assert.equal(draw("asleep"), "empty", "evicted by the host");
});
