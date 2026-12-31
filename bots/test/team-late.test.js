// node --test bots/test/team-late.test.js
// Bots asking bots when things are slow, fail, or happen in another window: a small server of sessions and a clock that
// only moves with task.wait. `reply(session, message, say)` plays the model of each chat.
const { test, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const Utf8 = require("../utf8");

const realClock = Utf8.clock;
afterEach(() => {
  Utf8.clock = realClock;
});

const TEAM = require.resolve("../team");
function newWindow(deps) {
  delete require.cache[TEAM];
  const Team = require("../team");
  Team.init(deps);
  return Team;
}

function lab({ reply = () => {}, sessions = {}, onWait = () => {} } = {}) {
  let now = 1000;
  let last = 0;
  let disposed = false;
  Utf8.clock = () => now;
  const bots = {};
  for (const id of ["a", "b", "c"]) {
    bots[id] = { id, agentId: "agent-" + id, name: { a: "Alpha", b: "Beta", c: "Gamma" }[id], sessionId: "ses_" + id, owned: true };
  }
  const messages = {};
  const posts = [];
  const add = (sid, message) => {
    last += 1;
    const full = { id: "msg_" + String(last).padStart(6, "0"), time: { created: last }, ...message };
    (messages[sid] ??= []).push(full);
    return full.id;
  };
  const say = (sid, text, more) => add(sid, { type: "assistant", content: [{ type: "text", text }], time: { created: 1, completed: 2 }, ...more });
  const user = (sid, text) => add(sid, { type: "user", text });
  const server = {
    EncodeUri: encodeURIComponent,
    async RequestAsync(method, route, body) {
      if (route === "/api/skill") {
        return { ok: true, json: { data: [{ id: "pdf-tools" }, { id: "calendar" }] } };
      }
      const [, sid, rest] = /^\/api\/session\/([^/?]+)(.*)$/.exec(route);
      if (method === "POST") {
        const id = add(sid, { type: "user", text: body.text, metadata: body.metadata });
        posts.push({ sid, text: body.text });
        reply(sid, body.text, (text, more) => say(sid, text, more));
        return { ok: true, json: { data: { id } } };
      }
      if (rest === "") {
        return { ok: true, json: { data: { id: sid, agent: sessions[sid]?.agent, parentID: sessions[sid]?.parentId } } };
      }
      const limit = Number(/limit=(\d+)/.exec(rest)[1]);
      return { ok: true, json: { data: [...(messages[sid] ?? [])].reverse().slice(0, limit) } };
    },
  };
  globalThis.task = {
    spawn: (fn) => void fn(),
    wait: async (seconds) => {
      await new Promise((done) => setImmediate(done));
      now += seconds;
      onWait(now);
      return seconds;
    },
  };
  const prefs = { mainBot: "a" };
  const deps = {
    chat: { server }, getBots: () => bots, getPrefs: () => prefs, changed: { Fire() {} }, notify() {}, addMemory() {}, editMemory() {},
    sessions: { Get: (id) => sessions[id] ?? null }, disposed: () => disposed,
    models: { List: () => [{ providerId: "acme", modelId: "large-2" }, { providerId: "other", modelId: "tiny" }] },
    saveBot: (id, patch) => Object.assign(bots[id], patch),
  };
  const told = (sid) => posts.filter((post) => post.sid === sid).map((post) => post.text);
  const until = async (done, max = 4000) => {
    for (let i = 0; i < max && !done(); i++) await new Promise((next) => setImmediate(next));
  };
  return { bots, sessions, messages, posts, prefs, say, user, told, until, window: () => newWindow(deps), close: () => (disposed = true), now: () => now };
}

test("a routine's run and a subagent speak as their bot; a stranger does not", async () => {
  const h = lab({
    reply: (sid, _text, say) => sid === "ses_b" && say("done"),
    sessions: {
      ses_aut_r_1: { agent: "agent-a", parentId: "ses_a" },
      ses_helper: { agent: "general", parentId: "ses_a" },
      ses_other: { agent: "build" },
    },
  });
  const Team = h.window();
  assert.match((await Team.ask("ses_aut_r_1", "b", "hi", true))[0], /replied:\n\ndone/);
  assert.match((await Team.ask("ses_helper", "b", "hi", true))[0], /replied/);
  assert.match((await Team.ask("ses_other", "b", "hi", true))[1], /Only a bot/);
  const list = await Team.list("ses_aut_r_1", () => "idle");
  assert.deepEqual([list.you, list.youAreMain], ["a", true]);
  assert.equal((await Team.update("ses_aut_r_1", { bot: "b", description: "x" }))[1], undefined);
  assert.match((await Team.update("ses_helper", { bot: "b", description: "x" }))[1], /Only the main bot/);
  assert.match((await Team.update("ses_other", { bot: "b", description: "x" }))[1], /Only the main bot/);
  h.close();
});

test("a routine's run is not promised a reply that would come after it", async () => {
  const h = lab({ sessions: { ses_aut_r_1: { agent: "agent-a", parentId: "ses_a" } } });
  const [text] = await h.window().ask("ses_aut_r_1", "b", "hi", false);
  assert.match(text, /ends before its reply can reach you/);
  h.say("ses_b", "late");
  await h.until(() => false, 50);
  assert.deepEqual(h.told("ses_a"), []);
  h.close();
});

test("late replies keep the chain, so two bots cannot wake each other for ever", async () => {
  let Team;
  let blocked = 0;
  let asks = 0;
  const h = lab({
    reply: (sid, _text, say) => {
      if (sid === "ses_b") {
        say("done, what next?");
      } else if (asks < 40) {
        asks += 1;
        Team.ask("ses_a", "b", "next", false).then(([, err]) => (blocked += err === undefined ? 0 : 1));
      }
    },
  });
  Team = h.window();
  h.user("ses_a", "start");
  await Team.ask("ses_a", "b", "start", false);
  await h.until(() => blocked > 0);
  assert.equal(blocked, 1);
  assert.equal(h.told("ses_b").length, 8, "MAX_PER_CHAIN messages went out");
  h.user("ses_a", "again, please");
  assert.equal((await Team.ask("ses_a", "b", "fresh", false))[1], undefined, "the user's next message starts clean");
  h.close();
});

test("another window knows who is waiting and how deep the chain is", async () => {
  const h = lab();
  const one = h.window();
  h.user("ses_a", "go");
  await one.ask("ses_a", "b", "q", false);
  const two = h.window();
  assert.match((await two.ask("ses_b", "a", "back to you", false))[1], /waiting for your answer/);
  assert.equal((await two.ask("ses_b", "c", "q", false))[1], undefined);
  h.bots.d = { id: "d", agentId: "d", name: "Delta", sessionId: "ses_d", owned: true };
  h.bots.e = { id: "e", agentId: "e", name: "Epsilon", sessionId: "ses_e", owned: true };
  assert.equal((await h.window().ask("ses_c", "d", "q", false))[1], undefined);
  assert.match((await h.window().ask("ses_d", "e", "q", false))[1], /3 bots deep/);
  h.close();
});

test("only the answer to the message comes back, not what the bot says next", async () => {
  let step = 0;
  const h = lab({
    onWait: () => {
      if (++step === 3) {
        h.say("ses_b", "let me look", { content: [{ type: "text", text: "let me look" }, { type: "tool" }] });
        h.say("ses_b", "the answer");
        h.user("ses_b", "a private question");
        h.say("ses_b", "a private answer");
      }
    },
  });
  const [text] = await h.window().ask("ses_a", "b", "q", true);
  assert.equal(text, "Beta replied:\n\nthe answer");
  h.close();
});

test("a turn that fails is told at once, waiting or not", async () => {
  const broken = { content: [], error: { type: "provider", message: "402 no credit" } };
  let h = lab({ reply: (sid, _text, say) => sid === "ses_b" && say("", broken) });
  assert.match((await h.window().ask("ses_a", "b", "q", true))[1], /Beta could not answer: 402 no credit/);
  h.close();
  h = lab({ reply: (sid, _text, say) => sid === "ses_b" && say("", broken) });
  await h.window().ask("ses_a", "b", "q", false);
  await h.until(() => h.told("ses_a").length > 0);
  assert.match(h.told("ses_a")[0], /^\[Reply from bot Beta via Bots: it did not answer[^]*402 no credit/);
  h.close();
});

test("a bot at work is waited for past ten minutes; one that stopped is reported once", async () => {
  const h = lab({ sessions: { ses_b: { agent: "agent-b", busy: true } } });
  await h.window().ask("ses_a", "b", "q", false);
  await h.until(() => h.now() > 3000);
  assert.deepEqual(h.told("ses_a"), []);
  h.sessions.ses_b.busy = false;
  await h.until(() => h.told("ses_a").length > 0);
  await h.until(() => false, 50);
  assert.equal(h.told("ses_a").length, 1);
  assert.match(h.told("ses_a")[0], /no reply within 10 minutes/);
  h.close();
});

test("a late reply follows the asker to its new conversation", async () => {
  const h = lab();
  await h.window().ask("ses_a", "b", "q", false);
  h.bots.a.sessionId = "ses_new";
  h.say("ses_b", "here it is");
  await h.until(() => h.posts.length > 1);
  assert.deepEqual([h.told("ses_a").length, h.told("ses_new").length], [0, 1]);
  h.close();
});

test("what a bot had to ask a third one still reaches who asked first", async () => {
  const h = lab({ reply: (sid, text, say) => sid === "ses_b" && text.includes("Reply from bot Gamma") && say("final, with Gamma's part") });
  const Team = h.window();
  h.user("ses_a", "go");
  const first = Team.ask("ses_a", "b", "q", true);
  await h.until(() => h.told("ses_b").length === 1);
  await Team.ask("ses_b", "c", "part", false);
  h.say("ses_b", "I am waiting for Gamma");
  assert.match((await first)[0], /waiting for Gamma/);
  h.say("ses_c", "the part");
  await h.until(() => h.told("ses_a").length > 0);
  assert.equal(h.told("ses_a").length, 1);
  assert.match(h.told("ses_a")[0], /^\[Reply from bot Beta[^]*final, with Gamma's part/);
  h.close();
});

test("when the third bot answers in time to be part of the reply, it is sent once", async () => {
  const h = lab();
  const Team = h.window();
  h.user("ses_a", "go");
  await Team.ask("ses_a", "b", "q", false);
  await Team.ask("ses_b", "c", "part", false);
  h.say("ses_c", "the part");
  await h.until(() => h.told("ses_b").length === 2);
  h.say("ses_b", "everything");
  await h.until(() => h.told("ses_a").length > 0);
  await h.until(() => false, 100);
  assert.equal(h.told("ses_a").length, 1);
  h.close();
});

test("bots_update checks skills, models and names before it changes anything", async () => {
  const h = lab();
  const Team = h.window();
  const update = (args) => Team.update("ses_a", { bot: "b", ...args });
  const [, skill] = await update({ description: "x", skills: ["pdf"] });
  assert.match(skill, /Unknown skill 'pdf'.*Closest: pdf-tools/);
  assert.equal(h.bots.b.description, undefined, "nothing was changed");
  assert.equal((await update({ skills: '["pdf-tools"]' }))[1], undefined);
  assert.deepEqual([h.bots.b.skillsMode, h.bots.b.skills], ["selected", ["pdf-tools"]]);
  await update({ skills: "calendar" });
  assert.deepEqual(h.bots.b.skills, ["calendar"]);
  await update({ skills: "all" });
  assert.equal(h.bots.b.skillsMode, "all");
  assert.match((await update({ model: "acme/large" }))[1], /Unknown model.*Closest: acme\/large-2/);
  assert.match((await update({ name: "gamma" }))[1], /Another bot \(c\) is already named/);
  h.bots.c.name = "Beta"; // two bots that already share a name
  assert.match((await Team.update("ses_a", { bot: "Beta", description: "x" }))[1], /More than one bot.*b, c/);
  assert.match((await Team.ask("ses_a", "beta", "q", true))[1], /More than one bot.*b, c/);
  assert.equal((await update({ name: "Beta", description: "y" }))[1], undefined, "keeping its own name is not a rename");
  h.close();
});
