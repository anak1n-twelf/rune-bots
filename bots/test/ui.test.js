// node --test bots/test/ui.test.js
// Regression tests for the Bots UI overhaul (performance, stale closures, token storage). They run the real init.js,
// view.js, panel.js, avatar.js and sprite.js against the host harness in test/support/host.js.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { openWindow, bot, find, press, settle, freshModule } = require("./support/host");

const Model = require("../model");

const first = (tree, test) => find(tree, test)[0];
const editorOf = (tree, key) => first(tree, (n) => n.props != null && n.props.key === key && n.props.editor != null)?.props.editor;
const frameOfBot = (tree, id) => first(tree, (n) => n.type === "frame" && n.props.key === id && typeof n.props.onPress === "function");
const imageOfTile = (tree, id) => {
  const tile = first(tree, (n) => n.type === "frame" && n.props.key === id);
  assert.ok(tile, "tile " + id);
  return first(tile, (n) => n.type === "image" && n.props.key === "body");
};
const directoryAnswer = (route) => {
  const marker = "location%5Bdirectory%5D=";
  const at = route.indexOf(marker);
  const directory = at >= 0 ? decodeURIComponent(route.slice(at + marker.length)) : "/home/u/OpenCode Bots/a";
  return { ok: true, status: 200, json: { data: { project: { id: "", directory, canonical: directory } } } };
};

test("P1: idle bots breathe while visible, and no animation runs without a visible avatar", async () => {
  const h = await openWindow({ bots: { a: bot("a"), b: bot("b") }, sessions: { ses_a: { id: "ses_a" }, ses_b: { id: "ses_b" } } });
  // Visible sidebar: idle bots must keep animating (the breathing behaviour is kept).
  let tree = h.render("slot", "bots", {});
  const svgsBefore = h.svgs;
  await h.run(1.2, () => {
    tree = h.render("slot", "bots", {});
  });
  assert.ok(h.svgs - svgsBefore >= 12, "visible idle bots keep requesting frames, got " + String(h.svgs - svgsBefore));

  // No visible avatar: only the settings page renders (its faces are stills). The clock must not fire animation.
  const h2 = await openWindow({ bots: { a: bot("a") }, sessions: { ses_a: { id: "ses_a" } } });
  h2.render("settings", "bots", { target: "layout" });
  await h2.run(0.2, () => { h2.render("settings", "bots", { target: "layout" }); });
  const svgsIdle = h2.svgs;
  const buildsIdle = { ...h2.builds };
  const wakesBefore = h2.wakes;
  await h2.run(2.4, () => { h2.render("settings", "bots", { target: "layout" }); });
  assert.equal(h2.svgs, svgsIdle, "no avatar frame work while no animated avatar is on screen");
  assert.deepEqual(h2.builds, buildsIdle, "no memo rebuilt in Settings while only stills are visible");
  // One look a second at most, instead of the old 12 Hz loop.
  assert.ok(h2.wakes - wakesBefore <= 5, "clock sleeps when no avatar is visible, wakes=" + String(h2.wakes - wakesBefore));
});

test("P2: Settings memoizes gallery, preview and rows; animation ticks do not rebuild it", async () => {
  const bots = {};
  for (const id of ["a", "b", "c", "d", "e"]) {
    bots[id] = bot(id);
  }
  const h = await openWindow({ bots, prefs: { sidebarLayout: "awake", sidebarSize: "medium", followPointer: true } });
  h.render("settings", "bots", { target: "layout" });
  await h.run(0.1, () => {});
  h.render("settings", "bots", { target: "layout" });
  const nodes = h.nodes;
  h.render("settings", "bots", { target: "layout" });
  assert.equal(h.nodes, nodes, "an unchanged Settings render creates no nodes");

  // Sidebar animating next to Settings must not create anything in Settings.
  let settingsNodes = 0;
  await h.run(0.8, () => {
    h.render("slot", "bots", {});
    const before = h.nodes;
    h.render("settings", "bots", { target: "layout" });
    settingsNodes += h.nodes - before;
  });
  assert.equal(settingsNodes, 0, "Settings stays cached while the sidebar animates");
});

test("B1: picking an avatar for bot B with the same look changes B, not A", async () => {
  const look = { avatarId: "cat", material: "solid", color: "#f8a01c" };
  const h = await openWindow({ bots: { a: bot("a", look), b: bot("b", look) }, prefs: { selected: "a" } });
  h.render("panel", "bots", { directory: "/home/u/OpenCode Bots/a" });
  await h.run(0.1, () => {});
  h.render("panel", "bots", { directory: "/home/u/OpenCode Bots/a" });
  h.setStore("prefs", { selected: "b" });
  const treeB = h.render("panel", "bots", { directory: "/home/u/OpenCode Bots/b" });
  const ghost = first(treeB, (n) => n.type === "frame" && n.props.key === "ghost" && typeof n.props.onPress === "function");
  assert.ok(ghost, "ghost cell");
  ghost.props.onPress({ kind: "press" });
  const bots = h.store("bots");
  assert.equal(bots.a.avatarId, look.avatarId, "bot A keeps its avatar");
  assert.equal(bots.b.avatarId, "ghost", "bot B takes the pick");
});

test("B2: creating a chat keeps changes made while it is being created", async () => {
  const a = bot("a", { sessionId: null, directory: "/home/u/OpenCode Bots/a" });
  const h = await openWindow({ bots: { a }, sessions: {} });
  let release = null;
  h.onRequest = async (method, route) => {
    if (route.startsWith("/api/location")) {
      return directoryAnswer(route);
    }
    if (method === "POST" && route === "/api/session") {
      return await new Promise((resolve) => {
        release = () => resolve({ ok: true, status: 200, json: { data: { id: "ses_new" } } });
      });
    }
    return undefined;
  };
  const tree = h.render("slot", "bots", {});
  frameOfBot(tree, "a").props.onPress({ kind: "press" });
  for (let i = 0; i < 6 && release == null; i++) {
    await settle();
  }
  assert.ok(release != null, "chat creation is in flight");
  h.setStore("bots", { ...h.store("bots"), a: { ...h.store("bots").a, name: "Renamed", serverKey: "srv-1" } });
  release();
  for (let i = 0; i < 12; i++) {
    await settle();
  }
  const saved = h.store("bots").a;
  assert.equal(saved.sessionId, "ses_new");
  assert.equal(saved.name, "Renamed", "concurrent rename survives chat creation");
  assert.equal(saved.serverKey, "srv-1", "concurrent serverKey survives chat creation");
});

test("B3: the panel phone pressed after a chat was created from the sidebar uses the current record", async () => {
  const a = bot("a", { sessionId: null, directory: "/home/u/OpenCode Bots/a" });
  let sent = 0;
  const callModule = {
    create: () => ({
      available: () => true,
      openWindow: async () => [true],
      openExternal: async () => true,
      calledInTab: () => {},
      getSettings: async () => [null],
      getKeys: async () => [null],
    }),
  };
  const h = await openWindow({
    bots: { a },
    sessions: {},
    prefs: { selected: "a", callOpenMode: "panel" },
    callModule,
  });
  h.onRequest = async (method, route) => {
    if (route.startsWith("/api/location")) {
      return directoryAnswer(route);
    }
    if (method === "POST" && /\/prompt$/.test(route)) {
      sent += 1;
      return { ok: true, status: 200, json: { data: {} } };
    }
    return undefined;
  };
  // Panel without a chat: once its icon has settled, its call-button memo keeps the old bot closure.
  h.render("panel", "bots", { directory: "/home/u/OpenCode Bots/a" });
  await h.run(0.05, () => {});
  h.render("panel", "bots", { directory: "/home/u/OpenCode Bots/a" });
  // The chat is created from the sidebar (same call openChat makes).
  const side = h.render("slot", "bots", {});
  frameOfBot(side, "a").props.onPress({ kind: "press" });
  for (let i = 0; i < 16; i++) {
    await settle();
  }
  assert.equal(h.store("bots").a.sessionId, "ses_made1");
  assert.equal(h.requests.filter((line) => line === "POST /api/session").length, 1, "one chat created");
  // Press the green phone in the panel rendered before the chat existed.
  const panel = h.render("panel", "bots", { directory: "/home/u/OpenCode Bots/a" });
  const call = first(panel, (n) => n.props != null && n.props.key === "call" && typeof n.props.onPress === "function");
  assert.ok(call, "call button");
  await call.props.onPress({ kind: "press" });
  for (let i = 0; i < 8; i++) {
    await settle();
  }
  const sessionCreates = () => h.requests.filter((line) => line === "POST /api/session").length;
  assert.equal(sessionCreates(), 1, "no second chat from a stale call button");
  assert.equal(sent, 1, "the call request went to the bot's existing chat");
});

test("B4: two bots with the same look do not share one animation stream", async () => {
  const look = { avatarId: "cat", material: "solid", color: "#f8a01c" };
  const h = await openWindow({
    bots: { a: bot("a", look), b: bot("b", look) },
    sessions: { ses_a: { id: "ses_a", busy: true, status: "busy" }, ses_b: { id: "ses_b", busy: false } },
  });
  let tree = h.render("slot", "bots", {});
  await h.run(0.3, () => {
    tree = h.render("slot", "bots", {});
  });
  tree = h.render("slot", "bots", {});
  const imageA = imageOfTile(tree, "a").props.image;
  const imageB = imageOfTile(tree, "b").props.image;
  assert.equal(typeof imageA, "string");
  assert.equal(typeof imageB, "string");
  assert.notEqual(imageA, imageB, "working bot and idle bot show their own frames");
  assert.notEqual(h.images.get(imageA).src, h.images.get(imageB).src);
});

test("P4: memory review of a chat not held here probes one message and reads 100 only when it moved", async () => {
  const h = await openWindow({ bots: { b: bot("b") }, sessions: {} });
  await h.run(15.6, () => {});
  assert.ok(h.count("/message?limit=1&") >= 1, "a one-message probe ran");
  assert.equal(h.count("/message?limit=100&"), 0, "no 100-message read while nothing changed");

  h.messages.ses_b = [
    { id: "msg_1", role: "user", text: "Please remember my colour" },
    { id: "msg_2", role: "assistant", text: "Noted <!-- remember color: green -->", time: { completed: 1000 } },
  ];
  await h.run(15.2, () => {});
  const memories = h.store("bots").b.memories;
  assert.ok(memories.some((entry) => entry.topic === "color" && /green/.test(entry.text)), "the remember comment taught a memory");
  assert.ok(h.count("/message?limit=100&") >= 1, "the full read happens once the probe sees a new message");
});

test("P4: a held chat whose memory read fails is retried on the next review", async () => {
  const session = { id: "ses_a", busy: false, status: "idle", messagesVersion: 1 };
  const h = await openWindow({ bots: { a: bot("a") }, sessions: { ses_a: session } });
  let failRead = true;
  h.onRequest = async (_method, route) => {
    if (route.includes("/message?limit=100&") && failRead) {
      return { ok: false, status: 500, json: { error: "boom" } };
    }
    return undefined;
  };
  h.messages.ses_a = [
    { id: "msg_1", role: "user", text: "Please remember my colour" },
    { id: "msg_2", role: "assistant", text: "Noted <!-- remember color: green -->", time: { completed: 1000 } },
  ];
  await h.run(3.2, () => {});
  assert.equal(failRead && h.count("/message?limit=100&") >= 1, true, "the first review tried to read the chat");
  failRead = false;
  await h.run(3.2, () => {});
  const memories = h.store("bots").a.memories;
  assert.ok(memories.some((entry) => entry.topic === "color" && /green/.test(entry.text)), "the next review read the chat again and learned the memory");
});

test("P5: typing in the Routines tab does not re-fetch automations", async () => {
  const h = await openWindow({
    bots: { a: bot("a") },
    prefs: { selected: "a" },
    sessions: { ses_a: { id: "ses_a", directory: "/home/u/OpenCode Bots/a" } },
  });
  let tree = h.render("panel", "bots", { directory: "/home/u/OpenCode Bots/a" });
  press(tree, "tab.routines");
  tree = h.render("panel", "bots", { directory: "/home/u/OpenCode Bots/a" });
  press(tree, "routines.add");
  tree = h.render("panel", "bots", { directory: "/home/u/OpenCode Bots/a" });
  const routinesFetches = () => h.resources.filter((route) => route.startsWith("/api/experimental/automation")).length;
  const afterOpen = routinesFetches();
  assert.ok(afterOpen >= 1, "opening the tab fetched the list");
  const editor = editorOf(tree, "rname");
  assert.ok(editor, "routine name field");
  for (const value of ["C", "Ca", "Caf", "Café"]) {
    editor.SetText(value);
    tree = h.render("panel", "bots", { directory: "/home/u/OpenCode Bots/a" });
  }
  assert.equal(routinesFetches(), afterOpen, "typing created no new automation fetch");
});

test("B5: saving an own skill does not throw and refreshes the skills list", async () => {
  const h = await openWindow({ bots: { a: bot("a", { skillsMode: "selected" }) }, prefs: { selected: "a" }, sessions: { ses_a: { id: "ses_a" } } });
  let tree = h.render("panel", "bots", { directory: "/home/u/OpenCode Bots/a" });
  press(tree, "tab.behavior");
  tree = h.render("panel", "bots", { directory: "/home/u/OpenCode Bots/a" });
  press(tree, "skills.own.add");
  tree = h.render("panel", "bots", { directory: "/home/u/OpenCode Bots/a" });
  editorOf(tree, "skillName").SetText("Reviewer");
  editorOf(tree, "skillDesc").SetText("Reviews code");
  editorOf(tree, "skillBody").SetText("Be thorough");
  tree = h.render("panel", "bots", { directory: "/home/u/OpenCode Bots/a" });
  const skillFetches = () => h.resources.filter((route) => route === "/api/skill").length;
  const before = skillFetches();
  await press(tree, "skills.own.save");
  for (let i = 0; i < 6; i++) {
    await settle();
  }
  assert.equal(h.store("bots").a.ownSkills.length, 1);
  assert.equal(h.store("bots").a.ownSkills[0].name, "Reviewer");
  tree = h.render("panel", "bots", { directory: "/home/u/OpenCode Bots/a" });
  assert.ok(skillFetches() > before, "the skills resource is read again after the save");
});

test("B9: editing open work schedules an agent-file write", async () => {
  const h = await openWindow({ bots: { a: bot("a") }, prefs: { selected: "a" }, sessions: { ses_a: { id: "ses_a", directory: "/home/u/OpenCode Bots/a" } } });
  let tree = h.render("panel", "bots", { directory: "/home/u/OpenCode Bots/a" });
  press(tree, "tab.chat");
  tree = h.render("panel", "bots", { directory: "/home/u/OpenCode Bots/a" });
  editorOf(tree, "work").SetText("Finish the report");
  tree = h.render("panel", "bots", { directory: "/home/u/OpenCode Bots/a" });
  const writesBefore = h.writtenBots.length;
  press(tree, "config.openWork.add");
  await h.run(0.8, () => {});
  assert.ok(h.writtenBots.length > writesBefore, "open work is written to the agent file");
  const last = h.writtenBots[h.writtenBots.length - 1];
  assert.ok((last.openWork ?? []).some((item) => item.text === "Finish the report"));
});

test("draft.busy resets when creating a bot throws", async () => {
  const h = await openWindow({ bots: {}, prefs: {} });
  let tree = h.render("dialog", "new", {});
  editorOf(tree, "name").SetText("Broken");
  h.onRequest = async (method, route) => {
    if (route === "/api/agent") {
      throw new Error("boom");
    }
    return undefined;
  };
  await press(tree, "new.create");
  for (let i = 0; i < 4; i++) {
    await settle();
  }
  tree = h.render("dialog", "new", {});
  assert.ok(find(tree, (n) => n.type === "button" && n.props.text === "new.create").length > 0, "create button is usable again");
});


test("new dialog: adopting by the canonical agent id cannot overwrite an existing bot", async () => {
  const original = bot("existing", {
    name: "Original",
    createdAt: 42,
    memories: [{ id: "m1", topic: "keep", text: "precious", origin: "manual", essential: true, at: 1 }],
  });
  const h = await openWindow({ bots: { existing: original }, prefs: {} });
  h.onRequest = async (method, route) => {
    if (method === "GET" && route === "/api/agent") {
      return { ok: true, status: 200, json: { data: [{ id: "existing", name: "alias" }] } };
    }
    if (route.startsWith("/api/location")) {
      return directoryAnswer(route);
    }
    return undefined;
  };
  let tree = h.render("dialog", "new", {});
  editorOf(tree, "agentId").SetText("alias");
  await press(tree, "new.create");
  for (let i = 0; i < 12; i++) {
    await settle();
  }
  const saved = h.store("bots").existing;
  assert.ok(saved, "the existing bot is still there");
  assert.equal(saved.name, "Original");
  assert.equal(saved.createdAt, 42);
  assert.equal(saved.memories[0].text, "precious");
  assert.ok(
    h.toasts.some((toast) => String(toast.description ?? "").includes("new.adoptAlreadyBot")),
    "the user is told the agent is already a bot",
  );
});

test("P1: session and tool events drive bot state; the end of working and done use timers, not polling", async () => {
  const session = { id: "ses_a", busy: false, status: "idle", messagesVersion: 1 };
  const h = await openWindow({ bots: { a: bot("a") }, sessions: { ses_a: session } });
  const list = () => h.spec("tool", "bots_list").call({}, { sessionId: "" });
  assert.equal(list().bots[0].status, "idle");
  session.busy = true;
  session.status = "busy";
  h.signalOf("Sessions").Fire(session);
  assert.equal(list().bots[0].status, "thinking", "a session event moved the bot to thinking without a render tick");
  await h.run(6, () => {});
  assert.equal(list().bots[0].status, "thinking", "it thinks for as long as it takes");
  const tool = (type) => h.emit(type, { sessionID: "ses_a", id: "call_1" });
  tool("session.tool.called");
  assert.equal(list().bots[0].status, "working", "a tool puts it to work");
  tool("session.tool.success");
  assert.equal(list().bots[0].status, "working", "a quick tool still shows");
  await h.run(4.3, () => {});
  assert.equal(list().bots[0].status, "thinking", "and then it thinks again");
  session.busy = false;
  session.status = "idle";
  h.signalOf("Sessions").Fire(session);
  assert.equal(list().bots[0].status, "done");
  await h.run(8.3, () => {});
  assert.equal(list().bots[0].status, "idle", "done returns to idle after 8 seconds");
});

test("B7: a subagent routine save waits for the write in flight instead of overlapping it", async () => {
  const releases = [];
  let active = 0;
  let maxActive = 0;
  const calls = [];
  const h = await openWindow({
    bots: { a: bot("a") },
    prefs: { selected: "a" },
    sessions: { ses_a: { id: "ses_a", directory: "/home/u/OpenCode Bots/a" } },
    files: {
      write: async (_process, record) => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        calls.push(JSON.parse(JSON.stringify(record)));
        await new Promise((resolve) => releases.push(resolve));
        active -= 1;
        return null;
      },
    },
  });
  for (let i = 0; i < 16 && releases.length === 0; i++) await settle();
  while (releases.length > 0) {
    releases.shift()();
    for (let i = 0; i < 4; i++) await settle();
  }
  for (let i = 0; i < 6; i++) await settle();
  active = 0;
  maxActive = 0;
  calls.length = 0;

  let tree = h.render("panel", "bots", { directory: "/home/u/OpenCode Bots/a" });
  editorOf(tree, "name").SetText("First");
  tree = h.render("panel", "bots", { directory: "/home/u/OpenCode Bots/a" });
  press(tree, "config.save");
  await h.run(0.7, () => {});
  assert.equal(calls.length, 1, "the debounced write started");
  assert.equal(active, 1);

  tree = h.render("panel", "bots", { directory: "/home/u/OpenCode Bots/a" });
  press(tree, "tab.routines");
  tree = h.render("panel", "bots", { directory: "/home/u/OpenCode Bots/a" });
  press(tree, "routines.add");
  tree = h.render("panel", "bots", { directory: "/home/u/OpenCode Bots/a" });
  editorOf(tree, "rname").SetText("Daily");
  editorOf(tree, "rprompt").SetText("Check things");
  tree = h.render("panel", "bots", { directory: "/home/u/OpenCode Bots/a" });
  const saving = press(tree, "routines.save");
  for (let i = 0; i < 10; i++) await settle();
  assert.equal(calls.length, 1, "the routine save did not start a second write while one is in flight");
  assert.equal(active, 1);
  assert.equal(maxActive, 1);
  releases.shift()();
  for (let i = 0; i < 12 && releases.length === 0; i++) await settle();
  assert.equal(calls.length, 2, "one follow-up pass with the latest record");
  assert.equal(calls[1].name, "First");
  releases.shift()();
  await saving;
  for (let i = 0; i < 6; i++) await settle();
  assert.equal(maxActive, 1, "writes never overlapped");
});

test("Model.withLists normalises knowledge and ownSkills lists", () => {
  const record = {
    id: "a",
    memories: { 0: { text: "m" } },
    knowledge: { 0: { name: "k.md", size: 1 } },
    ownSkills: { 0: { id: "sk", name: "S", body: "B" } },
  };
  const copy = Model.withLists(record);
  assert.ok(Array.isArray(copy.knowledge));
  assert.equal(copy.knowledge.length, 1);
  assert.ok(Array.isArray(copy.ownSkills));
  assert.equal(copy.ownSkills[0].id, "sk");
});

test("Model.buildTemplate leaves the bot's own skills out of the shared skill list", () => {
  const ownId = Model.skillSlug("a", "Reviewer");
  const record = bot("a", {
    skills: [ownId, "shared-skill"],
    ownSkills: [{ id: ownId, name: "Reviewer", description: "Reviews code", body: "Be thorough" }],
  });
  const out = Model.buildTemplate(record, [], record.ownSkills);
  assert.equal(out.template.ownSkills.length, 1);
  assert.equal(out.template.ownSkills[0].name, "Reviewer");
  assert.deepEqual(out.template.skills, ["shared-skill"], "only shared skills stay in the shared list");
});

test("recreating a bot with the same id starts with fresh panel state and memory review", async () => {
  const old = bot("bot-a", { name: "Old name", description: "Old desc", instructions: "Old instructions", sessionId: "ses_old", directory: "/home/u/OpenCode Bots/bot-a" });
  const oldSession = { id: "ses_old", directory: "/home/u/OpenCode Bots/bot-a", busy: false, status: "idle", messagesVersion: 1 };
  const h = await openWindow({ bots: { "bot-a": old }, prefs: { selected: "bot-a" }, sessions: { ses_old: oldSession } });
  let tree = h.render("panel", "bots", { directory: "/home/u/OpenCode Bots/bot-a" });
  const preview = first(tree, (n) => n.type === "select" && n.props.key === "preview");
  preview.props.onChange({ value: "done" });
  tree = h.render("panel", "bots", { directory: "/home/u/OpenCode Bots/bot-a" });
  assert.equal(editorOf(tree, "name").Text(), "Old name");
  assert.equal(first(tree, (n) => n.type === "select" && n.props.key === "preview").props.value, "done");
  await h.run(3.2, () => {});
  press(tree, "tab.chat");
  tree = h.render("panel", "bots", { directory: "/home/u/OpenCode Bots/bot-a" });
  const remove = first(tree, (n) => n.props != null && n.props.key === "remove-bot-a" && typeof n.props.onPress === "function");
  assert.ok(remove, "remove button");
  await remove.props.onPress({ kind: "press" });
  for (let i = 0; i < 8; i++) {
    await settle();
  }
  assert.equal(h.store("bots")["bot-a"], undefined, "the old bot is removed");
  const fresh = bot("bot-a", { name: "New name", description: "New desc", instructions: "New instructions", sessionId: "ses_new", directory: "/home/u/OpenCode Bots/bot-a" });
  h.sessions.ses_new = { id: "ses_new", directory: "/home/u/OpenCode Bots/bot-a", busy: false, status: "idle", messagesVersion: 1 };
  h.setStore("bots", { "bot-a": fresh });
  h.setStore("prefs", { ...h.store("prefs"), selected: "bot-a" });
  h.messages.ses_new = [
    { id: "msg_1", role: "user", text: "Please remember my colour" },
    { id: "msg_2", role: "assistant", text: "Noted <!-- remember color: blue -->", time: { completed: 1000 } },
  ];
  tree = h.render("panel", "bots", { directory: "/home/u/OpenCode Bots/bot-a" });
  press(tree, "tab.profile");
  tree = h.render("panel", "bots", { directory: "/home/u/OpenCode Bots/bot-a" });
  assert.equal(editorOf(tree, "name").Text(), "New name", "the name field shows the new bot");
  assert.equal(editorOf(tree, "description").Text(), "New desc", "the description field shows the new bot");
  assert.equal(first(tree, (n) => n.type === "select" && n.props.key === "preview").props.value, "", "the preview state is live again");
  await h.run(3.2, () => {});
  assert.ok(
    (h.store("bots")["bot-a"].memories ?? []).some((entry) => entry.topic === "color" && /blue/.test(entry.text)),
    "the new bot's chat is reviewed instead of being taken as seen",
  );
});

test("disposing two live hosts restores Date.now", async () => {
  const before = Date.now;
  const h1 = await openWindow({ bots: {}, prefs: {} });
  const h2 = await openWindow({ bots: {}, prefs: {} });
  h1.dispose();
  h2.dispose();
  assert.equal(Date.now, before, "the clock is restored after both hosts are disposed");
});

test("P6: Avatar.encode output is identical to per-character encoding", () => {
  const A = freshModule("avatar");
  const KEEP = /[A-Za-z0-9\-_.~!*'()\/:=,@ ]/;
  const reference = (text) => {
    let out = "";
    for (const character of text) {
      out += KEEP.test(character) ? character : encodeURIComponent(character);
    }
    return "data:image/svg+xml;utf8," + out;
  };
  const raw = '<svg viewBox="0 0 100 100" title="ñ€ 😀"><path d="M 10,10 L 90,90"/></svg>';
  assert.equal(A.encode(raw), reference(raw));
  const rig = A.rig("cat");
  const pose = require("../motion").pose({ seed: rig.seed, time: 0.1, state: "idle", mood: "neutral", age: 0.2 });
  for (const [avatarId, material, color] of [["cat", "solid", "#f8a01c"], ["ghost", "glass", "#1f7cf2"], ["rocket", "metal", "#f4f4f4"], ["bloub:ghost:happy", "flat", "#9b59b6"]]) {
    const svg = A.svg(avatarId, material, color, pose, 0.1, 72);
    assert.equal(A.encode(svg), reference(svg), avatarId + "/" + material);
  }
});


test("call settings load on the Settings route event, never by scheduling work in render", async () => {
  const callModule = {
    create: () => ({
      available: () => true,
      getSettings: async () => [{ options: {}, bots: {}, catalog: { models: [], voices: {}, voiceModels: {}, providers: {} } }, null],
      getKeys: async () => [{ keys: {} }, null],
    }),
  };
  const h = await openWindow({ bots: {}, prefs: {}, callModule });
  const realSetTimeout = globalThis.setTimeout;
  let scheduled = 0;
  globalThis.setTimeout = (...args) => {
    scheduled += 1;
    return realSetTimeout(...args);
  };
  try {
    h.render("settings", "bots", { target: "callOpenMode" });
  } finally {
    globalThis.setTimeout = realSetTimeout;
  }
  assert.equal(scheduled, 0, "rendering Settings schedules no timer");
  // The name Rune really reports: "<plugin id>.<page id>".
  h.routeChanged.Fire({ kind: "settings", settingsPage: "bots.bots" });
  for (let i = 0; i < 8; i++) {
    await settle();
  }
  const tree = h.render("settings", "bots", { target: "callOpenMode" });
  assert.ok(find(tree, (n) => n.type === "settingsList" && String(n.props.title).startsWith("call.keys.title")).length > 0, "call sections loaded after the route event");
});

test("S1: remote token migrates from prefs to Secrets and the field is secure", async () => {
  const h = await openWindow({
    bots: {},
    prefs: { botsRemoteUrl: "http://127.0.0.1:8789", botsRemoteToken: "old-secret" },
    secrets: {},
  });
  await settle();
  await settle();
  assert.equal(h.secrets["bots-remote-token"], "old-secret");
  assert.equal(h.store("prefs").botsRemoteToken, undefined, "plaintext token leaves prefs after the secret is confirmed");
  assert.equal(h.AgentFile.isRemote(), true);
  const tree = h.render("settings", "bots", { target: "remote" });
  const tokenField = first(tree, (n) => n.props != null && n.props.key === "botsRemoteToken");
  assert.ok(tokenField);
  assert.equal(tokenField.props.secure, true, "token field is masked");
  assert.equal(tokenField.props.editor.Text(), "old-secret");
});

test("S1: migration keeps the prefs token when Secrets refuses or is unavailable", async () => {
  const h = await openWindow({
    bots: {},
    prefs: { botsRemoteUrl: "http://127.0.0.1:8789", botsRemoteToken: "old-secret" },
    secrets: {},
  });
  // Re-run with a keyring that is present but refuses the write.
  const h2 = await openWindow({
    bots: {},
    prefs: { botsRemoteUrl: "http://127.0.0.1:8789", botsRemoteToken: "old-secret" },
    secrets: {},
    secretsRefuse: true,
  });
  await settle();
  await settle();
  assert.ok(h2.secretRefused >= 1, "the keyring refused the write");
  assert.equal(h2.secrets["bots-remote-token"], undefined, "nothing was stored");
  assert.equal(h2.store("prefs").botsRemoteToken, "old-secret", "the plaintext token is kept");
  const tree2 = h2.render("settings", "bots", { target: "remote" });
  assert.equal(first(tree2, (n) => n.props != null && n.props.key === "botsRemoteToken").props.secure, true);
  // And with no keyring at all.
  const h3 = await openWindow({
    bots: {},
    prefs: { botsRemoteUrl: "http://127.0.0.1:8789", botsRemoteToken: "old-secret" },
    secrets: null,
  });
  await settle();
  assert.equal(h3.store("prefs").botsRemoteToken, "old-secret");
  const tree3 = h3.render("settings", "bots", { target: "remote" });
  assert.equal(first(tree3, (n) => n.props != null && n.props.key === "botsRemoteToken").props.secure, true);
  h.dispose();
  h2.dispose();
  h3.dispose();
});

test("S1: saving remote settings stores the token in Secrets, or tells the user when there is no keyring", async () => {
  const h = await openWindow({ bots: {}, prefs: {}, secrets: {} });
  let tree = h.render("settings", "bots", { target: "remote" });
  editorOf(tree, "botsRemoteUrl").SetText("http://127.0.0.1:9000");
  editorOf(tree, "botsRemoteToken").SetText("new-secret");
  await press(tree, "settings.remote.save");
  for (let i = 0; i < 4; i++) {
    await settle();
  }
  assert.equal(h.secrets["bots-remote-token"], "new-secret");
  assert.equal(h.store("prefs").botsRemoteToken, undefined);
  assert.equal(h.store("prefs").botsRemoteUrl, "http://127.0.0.1:9000");
  // Clearing the URL removes both the preference and the stored secret.
  tree = h.render("settings", "bots", { target: "remote" });
  editorOf(tree, "botsRemoteUrl").SetText("");
  editorOf(tree, "botsRemoteToken").SetText("");
  await press(tree, "settings.remote.save");
  for (let i = 0; i < 4; i++) {
    await settle();
  }
  assert.equal(h.secrets["bots-remote-token"], undefined);
  assert.equal(h.store("prefs").botsRemoteUrl, undefined);

  const h2 = await openWindow({ bots: {}, prefs: {}, secrets: null });
  let tree2 = h2.render("settings", "bots", { target: "remote" });
  editorOf(tree2, "botsRemoteUrl").SetText("http://127.0.0.1:9001");
  editorOf(tree2, "botsRemoteToken").SetText("plain-secret");
  await press(tree2, "settings.remote.save");
  for (let i = 0; i < 4; i++) {
    await settle();
  }
  assert.equal(h2.store("prefs").botsRemoteToken, "plain-secret");
  assert.ok(h2.toasts.some((toast) => String(toast.description ?? "").includes("settings.remote.tokenPlain")), "the user is told the token is stored unencrypted");
  h.dispose();
  h2.dispose();
});

test("EdgeDock shows only where its program is installed", async () => {
  const signal = () => ({ Connect: () => ({ Disconnect() {} }) });
  const open = async (installed, prefs) => {
    const started = [];
    const asked = [];
    const h = await openWindow({
      bots: { a: bot("a") }, prefs, sessions: { ses_a: { id: "ses_a" } },
      app: { Platform: "windows", PluginDataDir: () => "C:\\data\\bots" },
      process: {
        RunAsync: async (spec) => {
          if (spec.program === "where.exe") asked.push(spec.args);
          return { ok: installed, stdout: "", stderr: "", error: "" };
        },
        Spawn: (spec) => {
          started.push(spec.program);
          return { Exited: signal(), Output: signal(), Write() {} };
        },
      },
    });
    for (let i = 0; i < 4; i++) {
      await settle();
    }
    const shown = find(h.render("settings", "bots", { target: "edgeDock" }), (n) => n.props.id === "edgeDock").length;
    h.dispose();
    return { shown, started, asked };
  };
  const missing = await open(false, { edgeDock: true });
  assert.equal(missing.shown, 0, "no switch without the program");
  assert.deepEqual(missing.started, [], "nothing is started without the program, even with the preference on");
  assert.deepEqual(missing.asked, [["/Q", "C:\\data\\bots:EdgeDock.Bots.v2.exe"]]);
  const off = await open(true, {});
  assert.equal(off.shown, 1);
  assert.deepEqual(off.started, [], "installed but off: shown, not started");
  const on = await open(true, { edgeDock: true });
  assert.equal(on.shown, 1);
  assert.deepEqual(on.started, ["C:\\data\\bots\\EdgeDock.Bots.v2.exe"]);
});
