// The busy spinner on a bot's sidebar icon (radar.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

const realLoad = Module._load;
const make = (type) => (props, children) => ({ type, props, children: children ?? [] });
Module._load = function load(request, ...rest) {
  return request === "@opencode/ui" ? { box: make("box"), canvas: make("canvas") } : realLoad.call(this, request, ...rest);
};
const Radar = require("../radar");
Module._load = realLoad;

const shapes = (node) => node.children.flatMap((layer) => layer.props.shapes);

test("every frame draws the 25 dots inside the box, in the theme's color", () => {
  for (const size of [12, 16, 18]) {
    for (let frame = 0; frame < Radar.FRAMES; frame += 1) {
      const all = shapes(Radar.node({ key: "busy" }, size, (frame + 0.5) * (1.8 / Radar.FRAMES)));
      assert.equal(all.length, 25);
      for (const { rect, fill } of all) {
        assert.ok(rect[0] >= 0 && rect[1] >= 0 && rect[0] + rect[2] <= size && rect[1] + rect[3] <= size);
        assert.equal(fill, "text-strong");
      }
    }
  }
});

test("the head starts at twelve o'clock, the centre is steady and the loop closes", () => {
  const at = (gx, gy) => Radar.DOTS[(gy + 2) * 5 + gx + 2];
  assert.equal(Radar.opacity(at(0, -2), 0), 1);
  assert.equal(Radar.opacity(at(2, 0), 0.25), 1);
  assert.ok(Radar.opacity(at(0, 2), 0) < 0.25);
  assert.equal(Radar.opacity(at(0, 0), 0.1), Radar.opacity(at(0, 0), 0.7));
  assert.deepEqual(Radar.node({ key: "a" }, 16, 100.05), Radar.node({ key: "a" }, 16, 101.85));
});
