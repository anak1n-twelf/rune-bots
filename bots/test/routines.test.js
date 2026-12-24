// node --test bots/test/routines.test.js
// Routine schedules: "every N hours" only takes whole hours, and reading a trigger back keeps working.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const Routines = require("../routines");

test("every N hours accepts only whole hours from 1 to 168", () => {
  for (const bad of ["0.5", "1.5", "0", "-1", "-2.5", "169", "abc", "", "   ", "1e-1"]) {
    assert.deepEqual(Routines.trigger({ kind: "hours", value: bad }), [undefined, "hours"], JSON.stringify(bad));
  }
  assert.deepEqual(Routines.trigger({ kind: "hours", value: "1" }), [{ type: "every", every: "1 hour" }, undefined]);
  assert.deepEqual(Routines.trigger({ kind: "hours", value: " 24 " }), [{ type: "every", every: "24 hours" }, undefined]);
  assert.deepEqual(Routines.trigger({ kind: "hours", value: "168" }), [{ type: "every", every: "168 hours" }, undefined]);
});

test("a trigger with whole hours reads back as an hours schedule", () => {
  const [trigger, why] = Routines.trigger({ kind: "hours", value: "2" });
  assert.equal(why, undefined);
  assert.deepEqual(Routines.fromTrigger(trigger), { kind: "hours", value: "2" });
});

test("daily, weekly, once and cron schedules still map as before", () => {
  assert.deepEqual(Routines.trigger({ kind: "daily", time: "09:05" }), [{ type: "cron", cron: "5 9 * * *" }, undefined]);
  assert.deepEqual(Routines.trigger({ kind: "weekdays", time: "9:05" }), [{ type: "cron", cron: "5 9 * * 1-5" }, undefined]);
  assert.deepEqual(Routines.trigger({ kind: "weekly", time: "18:30", weekday: "5" }), [{ type: "cron", cron: "30 18 * * 5" }, undefined]);
  assert.deepEqual(Routines.trigger({ kind: "once", value: "2026-12-24 08:00" }), [{ type: "at", at: "2026-12-24T08:00" }, undefined]);
  assert.deepEqual(Routines.trigger({ kind: "cron", value: "*/5 * * * *" }), [{ type: "cron", cron: "*/5 * * * *" }, undefined]);
  assert.deepEqual(Routines.trigger({ kind: "daily", time: "25:00" }), [undefined, "time"]);
  assert.deepEqual(Routines.trigger({ kind: "cron", value: "* * *" }), [undefined, "cron"]);
  assert.deepEqual(Routines.fromTrigger({ type: "cron", cron: "0 7 * * 1-5" }), { kind: "weekdays", time: "07:00" });
  assert.deepEqual(Routines.fromTrigger({ type: "every", every: "3 hours" }), { kind: "hours", value: "3" });
});
