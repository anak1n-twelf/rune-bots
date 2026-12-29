// The list of skills a bot may use (skills-view.js).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { openWindow, bot, find, press } = require("./support/host");
const View = require("../skills-view");

const SKILLS = [
  { id: "report", name: "Report", description: "Report a bug" },
  { id: "ai-video", name: "ai-video", description: "Plan a video" },
  { id: "brand", name: "brand-profile", description: "Use FIRST, before any video or post" },
  { id: "plain" },
];

test("filter: every word, names first, by name", () => {
  const list = View.usable([...SKILLS, null, { name: "no id" }]);
  assert.deepEqual(list.map((s) => s.id), ["ai-video", "brand", "plain", "report"]);
  assert.deepEqual(View.matching(list, "VIDEO").map((s) => s.id), ["ai-video", "brand"]);
  assert.deepEqual(View.matching(list, " post  first ").map((s) => s.id), ["brand"]);
  assert.deepEqual(View.matching(list, "zzz"), []);
  assert.equal(View.matching(list, " ").length, 4);
});

test("a switch for each skill, tabs with their count, and two quick presses both count", async () => {
  const h = await openWindow({ bots: { a: bot("a", { owned: true, skillsMode: "selected", skills: ["report", "gone"] }) }, prefs: { selected: "a" }, sessions: { ses_a: { id: "ses_a", busy: false, status: "idle", directory: "/home/u/OpenCode Bots/a" } } });
  h.skills = SKILLS;
  const draw = () => h.render("panel", "bots", { directory: "/home/u/OpenCode Bots/a" });
  press(draw(), "tab.behavior");
  const rows = () => find(draw(), (n) => typeof n.props?.key === "string" && n.props.key.startsWith("skill-"));
  const control = (row, type) => find(row, (n) => n.type === type)[0];
  assert.deepEqual(rows().map((r) => [r.props.key, control(r, "switch").props.checked]), [["skill-ai-video", false], ["skill-brand", false], ["skill-plain", false], ["skill-report", true]]);
  const drawn = rows();
  control(drawn[0], "switch").props.onChange({ checked: true });
  control(drawn[1], "switch").props.onChange({ checked: true });
  assert.deepEqual(h.store("bots").a.skills, ["report", "gone", "ai-video", "brand"]);
  find(rows()[3], (n) => n.props?.key === "words")[0].props.onPress({});
  assert.deepEqual(h.store("bots").a.skills, ["gone", "ai-video", "brand"], "the words turn it off too");
  const tab = (id) => find(draw(), (n) => n.props?.key === "show-" + id)[0];
  assert.match(tab("on").props.text, /"count":2/);
  tab("on").props.onPress({});
  assert.deepEqual(rows().map((r) => r.props.key), ["skill-ai-video", "skill-brand"]);
  tab("off").props.onPress({});
  assert.deepEqual(rows().map((r) => r.props.key), ["skill-plain", "skill-report"]);
});

test("a skill blocked in the settings is not listed, unless this bot has it on", async () => {
  const deny = (resource) => ({ action: "skill", resource, effect: "deny" });
  const is = (id, rules, path) => View.blocked({ id, path }, rules);
  assert.equal(is("docs", [deny("docs")]), true);
  assert.equal(is("docs", [deny("*"), { action: "skill", resource: "docs", effect: "allow" }]), false, "the last one decides");
  assert.equal(is("hf-space", [deny("hf-*")]), true);
  assert.equal(is("docs", [deny("doc")]), false);
  assert.equal(is("browser", [deny("browser")], "skill://browser/SKILL.md"), false);

  const h = await openWindow({ bots: { a: bot("a", { owned: true, skillsMode: "selected", skills: ["report"] }) }, prefs: { selected: "a" }, sessions: { ses_a: { id: "ses_a", busy: false, status: "idle", directory: "/home/u/OpenCode Bots/a" } } });
  h.skills = SKILLS;
  h.agents = [{ id: "build", permissions: [deny("report"), deny("plain")] }];
  const draw = () => h.render("panel", "bots", { directory: "/home/u/OpenCode Bots/a" });
  press(draw(), "tab.behavior");
  const tree = draw();
  assert.deepEqual(find(tree, (n) => typeof n.props?.key === "string" && n.props.key.startsWith("skill-")).map((r) => r.props.key), ["skill-ai-video", "skill-brand", "skill-report"]);
  assert.equal(find(tree, (n) => n.props?.key === "hidden").length, 1);
});
