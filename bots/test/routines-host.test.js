// node --test bots/test/routines-host.test.js
// Routines against the server's rules: runs that fail, edits, moves to a new conversation and automations a bot made
// with OpenCode's own tool.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { openWindow, bot, find, press, settle } = require("./support/host");
const Routines = require("../routines");

const DIR = "/home/u/OpenCode Bots/a";
const PATH = "/api/experimental/automation";

async function lab({ automations, meta = {}, answer = () => undefined, messages }) {
  const sent = [];
  const h = await openWindow({
    bots: { a: bot("a", { routineMeta: meta, directory: DIR }) }, prefs: { selected: "a" }, automations, messages,
    sessions: { ses_a: { id: "ses_a", directory: DIR } },
  });
  h.onRequest = async (method, route, body) => {
    if (method !== "GET") {
      sent.push({ method, route, body });
    }
    if (route.startsWith("/api/location")) {
      return { ok: true, json: { data: { project: { id: "p", directory: DIR, canonical: DIR } } } };
    }
    return answer(method, route, body);
  };
  const draw = () => h.render("panel", "bots", { directory: DIR });
  draw();
  await h.run(0.1, () => {});
  press(draw(), "tab.routines");
  const settled = async () => {
    for (let i = 0; i < 30; i++) await settle();
  };
  return { h, sent, draw, settled, errors: () => h.toasts.filter((toast) => toast.variant === "error").map((toast) => toast.description) };
}
const routine = (more) => ({
  id: "aut_r", name: "Report", status: "active", sessionID: "ses_a", runCount: 1, trigger: { type: "cron", cron: "0 9 * * *" },
  action: { type: "prompt", prompt: "[Routine: Report] go", to: { subagent: "a" } }, ...more,
});

test("schedules the editor cannot express are kept as they are", () => {
  for (const trigger of [
    { type: "every", every: "30 minutes" }, { type: "every", every: "1 hour 30 minutes" }, { type: "every", every: "2 days" },
    { type: "event", server: "mail", event: "new" },
  ]) {
    const schedule = Routines.fromTrigger(trigger);
    assert.equal(schedule.kind, "raw", JSON.stringify(trigger));
    assert.equal(Routines.edited(schedule, schedule, trigger)[0], trigger);
  }
  assert.deepEqual(Routines.trigger({ kind: "raw", value: "30 minutes" }), [undefined, "raw"]);
});

test("a time zone and an exact instant survive an edit", () => {
  const cron = { type: "cron", cron: "0 9 * * 1", tz: "America/New_York" };
  const weekly = Routines.fromTrigger(cron);
  assert.equal(Routines.edited({ ...weekly }, weekly, cron)[0], cron);
  assert.deepEqual(Routines.edited({ kind: "daily", time: "10:00" }, weekly, cron)[0], { type: "cron", cron: "0 10 * * *", tz: "America/New_York" });
  const at = { type: "at", at: "2026-12-30T15:00:00.000Z" };
  const once = Routines.fromTrigger(at);
  const local = new Date(at.at);
  const two = (n) => String(n).padStart(2, "0");
  assert.equal(once.value, `${local.getFullYear()}-${two(local.getMonth() + 1)}-${two(local.getDate())}T${two(local.getHours())}:${two(local.getMinutes())}`);
  assert.equal(Routines.edited({ ...once, value: once.value.replace("T", " ") }, once, at)[0], at);
  assert.equal(Routines.fromTrigger({ type: "at", at: "2026-12-30T09:00" }).value, "2026-12-30T09:00");
});

test("Run now says when the run failed, and never moves it to the chat", async () => {
  const failed = await lab({ automations: [routine()], answer: (_m, route) => (route.endsWith("/run") ? { ok: true, json: { data: routine({ lastOutcome: "failed", lastOutput: "Agent a is primary-only" }) } } : undefined) });
  await press(failed.draw(), "routines.runNow");
  assert.deepEqual(failed.errors(), ["Agent a is primary-only"]);
  assert.ok(!failed.h.toasts.some((toast) => toast.variant === "success"));
  failed.h.dispose();
  const paused = await lab({ automations: [routine({ status: "paused" })], answer: (_m, route) => (route.endsWith("/run") ? { ok: false, status: 400, error: "Resume the automation before running it" } : undefined) });
  await press(paused.draw(), "routines.runNow");
  assert.deepEqual(paused.errors(), ["Resume the automation before running it"]);
  assert.ok(!paused.sent.some((request) => request.route.endsWith("/prompt")));
  paused.h.dispose();
});

test("an edit changes the routine in place and leaves its schedule and target alone", async () => {
  const x = await lab({ automations: [routine({ trigger: { type: "every", every: "30 minutes" }, action: { type: "prompt", prompt: "go", to: { subagent: "general", model: "acme/large" } } })] });
  press(x.draw(), "routines.editButton");
  const tree = x.draw();
  find(tree, (n) => n.props?.key === "rname")[0].props.editor.SetText("Renamed");
  await press(tree, "routines.save");
  await x.settled();
  const saved = x.sent.filter((request) => request.route.startsWith(PATH));
  assert.deepEqual(saved, [{
    method: "PATCH", route: PATH + "/aut_r",
    body: { name: "Renamed", action: { type: "prompt", prompt: "[Routine: Renamed] go", to: { subagent: "general", model: "acme/large" } } },
  }]);
  assert.equal(x.h.store("bots").a.routineMeta.aut_r.kind, "raw");
  x.h.dispose();
});

test("code a bot scheduled is run by the scheduler and has no prompt to edit", async () => {
  const x = await lab({ automations: [routine({ action: { type: "code", code: "return" } })] });
  assert.equal(find(x.draw(), (n) => n.props?.text === "routines.editButton").length, 0);
  await press(x.draw(), "routines.runNow");
  assert.deepEqual(x.sent.map((request) => request.route), [PATH + "/aut_r/run"]);
  x.h.dispose();
});

test("a routine left on an older session is still in the tab", async () => {
  const x = await lab({ automations: [routine({ sessionID: "ses_old" })], meta: { aut_r: { kind: "daily", time: "09:00", runIn: "subagent" } } });
  assert.equal(find(x.draw(), (n) => n.props?.text === "routines.runNow").length, 1);
  x.h.dispose();
});

async function renew(x) {
  const h = x.h;
  press(x.draw(), "tab.chat");
  await h.run(0.1, () => {});
  const done = press(x.draw(), "config.newConversation");
  await h.run(5, () => {});
  await done;
  await x.settled();
}

test("a new conversation that cannot read the routines says so and keeps them", async () => {
  const meta = { aut_r: { kind: "daily", time: "09:00", runIn: "subagent" } };
  const x = await lab({ automations: [routine()], meta, answer: (method, route) => (method === "GET" && route.startsWith(PATH) ? { ok: false, status: 0, error: "timed out" } : undefined) });
  await renew(x);
  assert.notEqual(x.h.store("bots").a.sessionId, "ses_a");
  assert.ok(x.errors().includes("timed out"));
  assert.deepEqual(x.h.store("bots").a.routineMeta, meta);
  x.h.dispose();
});

test("a paused routine that cannot be paused again is not moved, and code stays listed", async () => {
  const x = await lab({
    automations: [routine({ status: "paused" }), routine({ id: "aut_c", name: "Code", action: { type: "code", code: "return" } })],
    answer: (method, route) => {
      if (method === "POST" && route === PATH) return { ok: true, json: { data: { id: "aut_new" } } };
      if (route.endsWith("/pause")) return { ok: false, status: 500, error: "no pause" };
      return undefined;
    },
  });
  await renew(x);
  assert.deepEqual(x.sent.filter((request) => request.method === "DELETE").map((request) => request.route), [PATH + "/aut_new"]);
  assert.ok(x.errors().includes("no pause"));
  assert.deepEqual(Object.keys(x.h.store("bots").a.routineMeta).sort(), ["aut_c", "aut_r"]);
  assert.ok(x.h.toasts.some((toast) => /routines.stayed.*Code/.test(toast.title)));
  x.h.dispose();
});

test("a failure is told once for all windows and restarts, with why it stopped", async () => {
  const automations = [routine({ status: "paused", lastOutcome: "failed", lastOutput: "Agent a is primary-only" })];
  const one = await lab({ automations, meta: { aut_r: { kind: "daily", time: "09:00" } } });
  await one.h.run(700, () => {});
  assert.equal(one.errors().length, 1);
  assert.match(one.errors()[0], /Report.*routines.pausedBy.*primary-only/);
  const meta = one.h.store("bots").a.routineMeta;
  one.h.dispose();
  const two = await lab({ automations, meta });
  await two.h.run(700, () => {});
  assert.deepEqual(two.errors(), []);
  automations[0].status = "active"; // the user resumed it: not a new failure
  await two.h.run(400, () => {});
  assert.deepEqual(two.errors(), []);
  automations[0].status = "paused"; // it failed again
  await two.h.run(400, () => {});
  assert.equal(two.errors().length, 1);
  two.h.dispose();
});

test("a run whose model failed is a failed run, though the server says it was sent", async () => {
  const end = (more) => [
    { id: "msg_aut_r_1", type: "synthetic", text: "[Routine: Report] go" },
    { id: "msg_1", type: "assistant", content: [], time: { created: 1, completed: 2 }, ...more },
  ];
  const automations = [routine({ lastOutcome: "fired", lastRunAt: 5, lastOutput: "Started subagent" })];
  const meta = { aut_r: { kind: "daily", time: "09:00", runIn: "subagent" } };
  const bad = await lab({ automations, meta, messages: { ses_aut_r_1: end({ error: { type: "provider", message: "402 no credit" } }) } });
  await bad.h.run(700, () => {});
  assert.equal(bad.errors().length, 1);
  assert.match(bad.errors()[0], /402 no credit/);
  assert.ok(find(bad.draw(), (n) => /402 no credit/.test(n.text ?? "")).length > 0, "the tab shows the reason");
  bad.h.dispose();
  const good = await lab({ automations, meta, messages: { ses_aut_r_1: end({ content: [{ type: "text", text: "done" }] }) } });
  await good.h.run(700, () => {});
  assert.deepEqual(good.errors(), []);
  good.h.dispose();
});
