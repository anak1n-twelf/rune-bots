// Thinking or at work (activity.js), and the ribbons around a busy or finished bot (ribbons.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const Activity = require("../activity");
const Avatar = require("../avatar");
const Rigs = require("../oba_rigs");

const event = (type, id, sessionID = "ses_a") => ({ type, data: { sessionID, id } });

test("a tool shows the bot at work while it runs, and one whole turn at least", () => {
  const a = Activity.make();
  assert.equal(a.workingUntil("ses_a", 0), 0, "nothing known: thinking");
  a.note(event("session.tool.called", "t1"), 10);
  assert.equal(a.workingUntil("ses_a", 500), Infinity);
  assert.equal(a.workingUntil("ses_b", 10), 0, "only its own session");
  a.note(event("session.tool.success", "t1"), 10.2);
  assert.equal(a.workingUntil("ses_a", 10.3), 10 + Activity.SHOW_S);
  assert.equal(a.workingUntil("ses_a", 10 + Activity.SHOW_S), 0);
});

test("tools at the same time or in a row do not blink", () => {
  const a = Activity.make();
  a.note(event("session.tool.called", "t1"), 0);
  a.note(event("session.tool.called", "t2"), 1);
  a.note(event("session.tool.success", "t1"), 20);
  assert.equal(a.workingUntil("ses_a", 21), Infinity, "t2 still runs");
  a.note(event("session.tool.failed", "t2"), 30);
  assert.equal(a.workingUntil("ses_a", 30.5), 30 + Activity.REST_S);
  a.note(event("session.tool.called", "t3"), 30.8);
  assert.equal(a.workingUntil("ses_a", 31.5), Infinity);
});

test("a tool whose end was missed does not keep the bot at work for ever", () => {
  const a = Activity.make();
  a.note(event("session.tool.called", "t1"), 0);
  a.note(event("session.step.started"), 50);
  assert.equal(a.workingUntil("ses_a", 52), 0);
  a.note(event("session.tool.called", "t2"), 60);
  a.clear("ses_a");
  assert.equal(a.workingUntil("ses_a", 61), 0, "the turn ended");
  assert.equal(a.note(null, 1), false);
  assert.equal(a.note({ type: "session.tool.called" }, 1), false);
});

const looks = Rigs.order.flatMap((id) => Avatar.MATERIALS.map((material) => [id, material]))
  .concat([["plush:nexo:own", ""], ["plush:circle:neutral", ""]]);
const has = (svg) => svg.includes('id="rb0"');

test("every avatar and material wears its ribbons in a turn, and none between turns", () => {
  for (const [id, material] of looks) {
    const at = (state, age) => Avatar.encode && decodeURIComponent(Avatar.frame(id, material, "#8b5cf6", { state, time: 20 + age, age }, 40));
    let on = 0;
    for (let age = 0; age < 12; age += 0.25) {
      const svg = at("working", age);
      on += has(svg) ? 1 : 0;
      assert.ok(!/NaN|undefined|Infinity/.test(svg.replace(/base64,[^"]*/g, "")), [id, material, age].join(" "));
      assert.equal((svg.match(/<g[ >]/g) ?? []).length, (svg.match(/<\/g>/g) ?? []).length, "balanced " + id + " " + material);
    }
    assert.ok(on > 8 && on < 40, id + " " + material + " turns on " + on + " of 48 frames");
    assert.ok(has(at("done", 1.5)), "done celebrates");
    assert.ok(!has(at("done", 5.9)), "and rests before the bot goes back to idle");
    assert.ok(!has(at("thinking", 1.5)));
    assert.ok(!has(at("idle", 1.5)));
  }
});

test("a flat Bloub repeats its swirl for as long as it works", () => {
  const Bloub = require("../bloub");
  const swirls = (age) => Bloub.svg("bloub:circle:neutral", "#1f7cf2", { state: "working", time: 50 + age, age }, 40).includes("url(#a");
  assert.ok(swirls(0.6) && swirls(3.8) && swirls(32.6));
  assert.ok(!swirls(2.5));
});

test("the ribbons stay inside the picture", () => {
  const Ribbons = require("../ribbons");
  const { pose } = require("../motion");
  for (const seed of [1, 77, 4242]) {
    const round = Array.from({ length: 24 }, (_, i) => [50 + 44 * Math.cos(i), 50 + 44 * Math.sin(i)]);
    const rim = Ribbons.rim(round, 50, 50, seed);
    for (const state of ["working", "done"]) {
      for (let age = 0; age < 4; age += 1 / 12) {
        const p = pose({ seed, time: age, state, age });
        const svg = Ribbons.wrap("<svg></svg>", p, rim, seed, "#1f7cf2", { x: 50, y: 50, half: 50, unit: 1 });
        const m = /translate\((\S+) \S+\) scale\((\S+)\)/.exec(svg);
        if (m === null || p.ribbons < 1) continue;
        for (const [, x] of svg.matchAll(/[ML](-?[\d.]+) /g)) {
          const at = Number(m[1]) + Number(x) * Number(m[2]);
          assert.ok(at > -1 && at < 101, state + " " + seed + " x=" + at);
        }
      }
    }
  }
});
