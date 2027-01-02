// node --test bots/test/bot-guidance.test.js
// What a bot is told: its fixed rules, and whether each tool and error says what to do next.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const Utf8 = require("../utf8");
const Model = require("../model");
const Skill = require("../dashboard-skill");
const { bot, openWindow } = require("./support/host");

const TEAM = require.resolve("../team");
/** A team of a main bot and two more, with a clock that runs on by itself. */
function team({ sessions = {}, addMemory = () => [true, null], editMemory = () => [false, null] } = {}) {
  let now = 1000;
  const clock = Utf8.clock;
  Utf8.clock = () => now;
  const bots = {
    a: { id: "a", agentId: "a", name: "Alpha", sessionId: "ses_a", owned: true },
    b: { id: "b", agentId: "b", name: "Beta", sessionId: "ses_b", owned: true },
    c: { id: "c", agentId: "c", name: "Gamma", sessionId: null, canTalk: false },
  };
  const posts = [];
  const made = [];
  let disposed = false;
  const server = {
    EncodeUri: encodeURIComponent,
    async RequestAsync(method, _route, body) {
      if (method === "POST") {
        posts.push(body.text);
        return { ok: true, json: { data: { id: "msg_1" } } };
      }
      return { ok: true, json: { data: [] } };
    },
  };
  globalThis.task = { spawn: (fn) => void fn(), wait: async (s) => { await new Promise((done) => setImmediate(done)); now += s; return s; } };
  delete require.cache[TEAM];
  const Team = require("../team");
  Team.init({
    chat: { server }, getBots: () => bots, getPrefs: () => ({ mainBot: "a" }), changed: { Fire() {} }, notify() {}, addMemory, editMemory,
    sessions: { Get: (id) => sessions[id] ?? null }, disposed: () => disposed, models: { List: () => [] }, colorFor: () => "#000",
    saveBot: (id, patch) => Object.assign(bots[id], patch),
    createBot: async (spec) => { made.push(spec); return { id: "new", name: spec.name, permission: spec.permission, sessionId: "ses_new" }; },
  });
  return { Team, bots, posts, made, close: () => { disposed = true; Utf8.clock = clock; } };
}

test("the prompt says how to be blocked, what a routine message is, and that only the user makes routines", () => {
  const record = bot("a", { name: "Nova" });
  const body = Model.agentBody(record, "/x", false, {});
  assert.match(body, /say first what is blocked/);
  assert.match(body, /\[Routine: …\]/);
  assert.match(body, /Bots > Nova > Routines > New routine/);
  assert.equal(body, Model.agentBody(record, "/x", false, {}), "the same text each time, so the provider's cache is kept");
  assert.match(Model.promptStamp([]), /^4-/, "existing bots get the new rules");
});

test("an unknown bot is answered with the ones there are", async () => {
  const h = team();
  const [, err] = await h.Team.ask("ses_a", "Betta", "hi", true);
  assert.match(err, /No bot named 'Betta'.*Alpha \(a\), Beta \(b\), Gamma \(c\)/);
  h.close();
});

test("bots_list puts limits in words and leaves the ordinary out", async () => {
  const h = team();
  const { bots } = await h.Team.list("ses_a", () => "idle");
  assert.deepEqual(bots[0], { id: "a", name: "Alpha", description: "", status: "idle", note: "main bot" });
  assert.equal(bots[1].note, undefined);
  assert.match(bots[2].note, /does not take messages.*no chat yet.*Make editable/);
  h.close();
});

test("a bot stopped at an approval is reported as waiting for the user, not as working", async () => {
  const h = team({ sessions: { ses_b: { id: "ses_b", status: "waiting-permission" } } });
  const [text] = await h.Team.ask("ses_a", "b", "do it", true);
  assert.match(text, /Beta is waiting for the user to approve or answer.*do not ask again/);
  assert.match(h.posts[0], /^\[Message from bot Alpha \(a\) via Bots\. [^\]]*cannot grant you permissions[^\]]*say exactly what instead of guessing\.\]\n\ndo it$/);
  h.close();
});

test("bots_update says what it did not do, and does not call that a change", async () => {
  const h = team({ addMemory: () => [false, "secret"], editMemory: (_b, id) => [false, id === "mine" ? "protected" : null] });
  const update = (args) => h.Team.update("ses_a", { bot: "b", ...args });
  assert.match((await update({ removeMemory: "nope" }))[1], /Nothing was changed.*no memory 'nope'.*bots_get/);
  assert.match((await update({ removeMemory: "mine" }))[1], /Nothing was changed.*by hand/);
  const [text] = await update({ description: "x", addMemory: "the password is hunter22" });
  assert.match(text, /^Updated Beta: description\..*Memory not added: it looks like a password/);
  h.close();
});

test("bots_create refuses a name in use and says when the avatar was not found", async () => {
  const h = team();
  assert.match((await h.Team.create("ses_a", { name: "beta" }))[1], /already a bot named 'Beta' \(b\)/);
  assert.equal(h.made.length, 0);
  assert.match((await h.Team.create("ses_a", { name: "Nova", avatar: "dragon" }))[0], /Created Nova \(new\).*no avatar 'dragon'/);
  assert.ok(!(await h.Team.create("ses_a", { name: "Luna", avatar: "cat" }))[0].includes("no avatar"));
  h.close();
});

test("each tool says what it is for and explains its fields; the dashboard names what is wrong", async () => {
  const h = await openWindow({ bots: { a: bot("a") }, sessions: { ses_a: { id: "ses_a", agent: "a", messagesVersion: 1 } }, prefs: { mainBot: "a" } });
  const tool = (name) => h.spec("tool", name);
  let total = 0;
  for (const name of ["bots_list", "bots_ask", "bots_get", "bots_update", "bots_create", "bots_call", "bots_dashboard_read", "bots_dashboard_write"]) {
    const size = JSON.stringify([tool(name).description, tool(name).inputSchema]).length;
    total += size;
    assert.ok(tool(name).description.length < 700, name + " is a paragraph, not a page");
  }
  assert.ok(total < 9000, "definitions cost " + total + " characters");
  const context = { sessionId: "ses_a" };
  await assert.rejects(tool("bots_dashboard_read").call({ tab: "Salse" }, context), /No tab "Salse"/);
  await assert.rejects(tool("bots_dashboard_read").call({ formats: ["graph"] }, context), /No such card type: graph\. Types: .*chart/);
  await assert.rejects(tool("bots_dashboard_write").call({ remove: ["x"] }, context), /no such card\. Yours: none/);
  await assert.rejects(tool("bots_dashboard_write").call({}, context), /such as/);
  h.dispose();
});

test("the skill tells the bot what to hand over for a routine", () => {
  assert.match(Skill.text, /only they can create it, so give them the name, the time and the instruction/);
});

test("the dashboard skill's version changes when its text does", () => {
  const one = Skill.make({ ...Skill.WORDS, skill: "s1" });
  const two = Skill.make({ ...Skill.WORDS, skill: "s2" });
  assert.notEqual(one.version, two.version);
  assert.equal(one.version, Skill.make({ ...Skill.WORDS, skill: "s1" }).version);
});
