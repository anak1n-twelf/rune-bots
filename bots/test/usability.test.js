// node --test bots/test/usability.test.js
// The journeys that were hard: making a bot with a name only, knowing what a bot waits for, correcting a memory,
// understanding a schedule before saving it, and deleting nothing with one press.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { openWindow, bot, find, press, settle } = require("./support/host");
const Panel = require("../panel");
const Wallclock = require("../wallclock");
const Routines = require("../routines");

const first = (tree, wanted) => find(tree, wanted)[0];
const byKey = (tree, key) => first(tree, (n) => n.props != null && n.props.key === key);
const byId = (tree, id) => first(tree, (n) => n.props != null && n.props.id === id);
const words = (tree) => find(tree, (n) => typeof n.text === "string").map((n) => n.text);
const open = (more, options) => openWindow({ bots: { a: bot("a", more) }, prefs: { selected: "a" }, sessions: { ses_a: { id: "ses_a" } }, ...options });
const panel = (h) => h.render("panel", "bots", { sessionId: "ses_a" });

test("a new bot asks for who it is; how it runs stays folded, with its consequence written when open", async () => {
  const h = await openWindow({ bots: {}, prefs: {} });
  const draw = () => h.render("dialog", "new", {});
  for (const key of ["agentId", "base", "model", "permission"]) {
    assert.equal(byKey(draw(), key), undefined, key);
  }
  press(draw(), "new.more");
  assert.equal(byId(draw(), "permission").props.description, "perm.ask.about");
  byKey(draw(), "base").props.onChange({ value: "plan" });
  assert.equal(byId(draw(), "permission").props.description, "perm.readonly.about");
  press(draw(), "new.less");
  assert.equal(byKey(draw(), "base"), undefined);
  h.dispose();
});

test("Enter in the name makes the bot", async () => {
  const h = await openWindow({ bots: {}, prefs: {} });
  const field = byKey(h.render("dialog", "new", {}), "name");
  field.props.editor.SetText("Lia");
  const made = field.props.onSubmit();
  await h.run(3, () => {});
  await made;
  assert.equal(Object.values(h.store("bots"))[0].name, "Lia");
  h.dispose();
});

test("the panel without bots says so and offers to make one", async () => {
  const h = await openWindow({ bots: {}, prefs: {} });
  const opened = [];
  h.ctx.GetService("Dialog").Open = (id) => opened.push(id);
  press(h.render("panel", "bots", {}), "new.create");
  assert.deepEqual(opened, ["new"]);
  h.dispose();
});

test("a memory is corrected in place, becomes the user's, and a secret is refused", async () => {
  const memories = [{ id: "m1", topic: "city", text: "Lima", origin: "automatic", essential: true, at: 1 }, { id: "m2", text: "likes jazz", origin: "automatic", at: 2 }];
  const h = await open({ memories });
  press(panel(h), "tab.memory");
  byKey(panel(h), "edit-m1").props.onPress();
  const field = () => first(panel(h), (n) => n.props?.key === "memory" && n.props.editor != null);
  assert.equal(field().props.editor.Text(), "city: Lima");
  field().props.editor.SetText("password: hunter2xyz9");
  await field().props.onSubmit();
  assert.equal(h.store("bots").a.memories[0].text, "Lima");
  field().props.editor.SetText("city: Quito");
  await field().props.onSubmit();
  const [one, two] = h.store("bots").a.memories;
  assert.deepEqual([one.id, one.topic, one.text, one.origin, one.essential], ["m1", "city", "Quito", "manual", true]);
  assert.equal(two.text, "likes jazz");
  assert.equal(h.store("bots").a.memories.length, 2);
  assert.equal(field().props.editor.Text(), "");
  h.dispose();
});

test("documents and own skills are deleted on the second press", async () => {
  const h = await open({ knowledge: [{ name: "guide.md", size: 10 }], ownSkills: [{ id: "s1", name: "Review" }] });
  for (const [tab, key] of [["tab.memory", "del-a-guide.md"], ["tab.behavior", "del-a-s1"]]) {
    press(panel(h), tab);
    byKey(panel(h), key).props.onPress();
    await settle();
    assert.equal(byKey(panel(h), key).props.text, "confirm.remove");
  }
  assert.equal(h.store("bots").a.knowledge.length, 1);
  assert.equal(h.store("bots").a.ownSkills.length, 1);
  h.dispose();
});

// The host's "monthDayTime" in a zone: the plugin runtime's own Date is always UTC.
const inZone = (timeZone, locale = "en-US") => (at) => new Intl.DateTimeFormat(locale, { timeZone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(at);

test("the time zone is read back from the host's dates, whatever they look like", () => {
  const at = Date.UTC(2026, 0, 1, 2, 30);
  for (const locale of ["en-US", "es-ES", "es-MX", "de-DE", "fr-FR", "pt-BR", "ja-JP"]) {
    for (const [zone, minutes] of [["America/New_York", -300], ["UTC", 0], ["Asia/Kolkata", 330], ["Pacific/Auckland", 780], ["Pacific/Honolulu", -600]]) {
      assert.equal(Wallclock.offsetAt(inZone(zone, locale), at), minutes, locale + " " + zone + " " + inZone(zone, locale)(at));
    }
  }
  assert.equal(Wallclock.offsetAt(() => "soon", at), undefined);
});

test("a one-time routine kept as an instant opens at the user's hour", () => {
  Routines.useClock(inZone("America/New_York"));
  try {
    assert.equal(Routines.fromTrigger({ type: "at", at: "2026-01-05T14:00:00Z" }).value, "2026-01-05T09:00");
    assert.equal(Routines.fromTrigger({ type: "at", at: "2026-07-05T14:00:00Z" }).value, "2026-07-05T10:00");
    assert.equal(Routines.fromTrigger({ type: "at", at: "2026-01-05T09:00" }).value, "2026-01-05T09:00");
  } finally {
    Routines.useClock(undefined);
  }
});

test("the next run of a schedule, in this computer's time", () => {
  const ny = inZone("America/New_York");
  const friday = Date.UTC(2026, 0, 2, 15, 0); // Friday 10:00 there
  const next = (schedule, now = friday) => {
    const at = Panel.nextRun(schedule, now, ny);
    return at === undefined ? undefined : new Date(at).toISOString().slice(0, 16);
  };
  assert.equal(next({ kind: "daily", time: "09:00" }), "2026-01-03T14:00");
  assert.equal(next({ kind: "daily", time: "11:30" }), "2026-01-02T16:30");
  assert.equal(next({ kind: "weekdays", time: "09:00" }), "2026-01-05T14:00");
  assert.equal(next({ kind: "weekly", weekday: "5", time: "09:00" }), "2026-01-09T14:00");
  assert.equal(next({ kind: "weekly", weekday: "0", time: "09:00" }), "2026-01-04T14:00");
  assert.equal(next({ kind: "once", value: "2026-01-01 09:00" }), "2026-01-01T14:00");
  assert.equal(next({ kind: "daily", time: "09:00" }, Date.UTC(2026, 2, 7, 15, 0)), "2026-03-08T13:00", "the clocks change that night");
  assert.equal(next({ kind: "daily", time: "09:00", tz: "Asia/Tokyo" }), undefined);
  assert.equal(next({ kind: "cron", value: "0 9 * * 1" }), undefined);
});

test("the routine editor says when it runs, and what is wrong, before saving", async () => {
  const h = await open({});
  h.ctx.GetService("I18n").Date = inZone("America/New_York");
  press(panel(h), "tab.routines");
  press(panel(h), "routines.add");
  const hint = () => words(byKey(panel(h), "routineEditor-control")).join("\n");
  assert.match(hint(), /routines\.next.*9:00/);
  byKey(panel(h), "time").props.editor.SetText("25:00");
  assert.match(hint(), /routines\.bad\.time/);
  byKey(panel(h), "kind").props.onChange({ value: "once" });
  byKey(panel(h), "value").props.editor.SetText("2001-01-01 09:00");
  assert.match(hint(), /routines\.past/);
  h.dispose();
});

test("a bot with a title still says when it needs the user", async () => {
  const h = await open({ description: "Keeps the books" }, { sessions: { ses_a: { id: "ses_a", status: "waiting-permission" } } });
  await h.run(1, () => panel(h));
  h.signalOf("Sessions").Fire("ses_a");
  await h.run(1, () => panel(h));
  assert.ok(words(panel(h)).some((text) => text.includes("status.waiting") && text.includes("Keeps the books")), words(panel(h)).slice(0, 5).join("|"));
  h.dispose();
});

test("dashboard: a countdown and the calendar's today follow this computer's clock", () => {
  const real = Date.now;
  Date.now = () => Date.UTC(2026, 0, 2, 2, 0); // January 1st, 21:00 in New York
  try {
    const cards = require("../dashboard-cards")({ t: (key) => key, isDark: () => true, date: inZone("America/New_York") });
    const left = (to) => ["hours", "minutes"].map((part) => first(byKey(cards.countdown({ data: { to } }, 300, 200), part), (n) => n.props?.key === "n").text);
    assert.deepEqual(left("2026-01-01T23:00"), ["2", "0"]);
    assert.deepEqual(left("2026-01-02"), ["3", "0"]);
    assert.deepEqual(left("2026-01-02T03:00Z"), ["1", "0"]);
    const today = find(cards.calendar({ data: { events: [] } }, 600, 400), (n) => n.props?.key === "n" && n.props.fill === "accent");
    assert.equal(first(today[0], (n) => n.props?.key === "t").text, "1");
  } finally {
    Date.now = real;
  }
});
