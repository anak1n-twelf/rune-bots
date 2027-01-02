// node --test bots/test/connections.test.js
// The catalog's rules, the server half run as OpenCode runs it (a real module with a fake ctx), both file writers, and
// the whole sign-in through the real panel.
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { pathToFileURL } = require("node:url");
const { openWindow, bot, find, press, settle } = require("./support/host");
const Connections = require("../connections");
const Gmail = require("../connections-gmail");
const Model = require("../model");
const serverText = require("../connections-server");

const roots = [];
after(() => roots.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));
const temp = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bots-connections-"));
  roots.push(dir);
  return dir;
};
const KEYS = { google: { id: "1.apps.googleusercontent.com", secret: "s3" } };

test("a tool counts as reading only when the vendor or its name says so", () => {
  for (const [tool, names] of [["notion-search", ["notion"]], ["notion-fetch", ["notion"]], ["slack_read_channel", ["slack"]], ["list_issues"], ["getUser"], ["search_docs"]]) {
    assert.equal(Connections.isRead(tool, null, names), true, tool);
  }
  for (const tool of ["notion-create-pages", "slack_send_message", "slack_get_file_upload_url", "COMPOSIO_MULTI_EXECUTE_TOOL", "searchAndDelete", "mystery",
    "mark_as_read", "mark_thread_read", "mark_all_notifications_read", "slack_mark_read", "query_and_tag", "search_and_destroy", "execute_sql", "query_database", "star_read_item"]) {
    assert.equal(Connections.isRead(tool, null, ["slack", "notion"]), false, tool);
  }
  assert.equal(Connections.isRead("get_secret_thing", ["get_thread"]), false, "a vendor list beats the name");
  const github = Connections.byId("github").reads;
  assert.ok(github.includes("pull_request_read") && !github.includes("mark_all_notifications_read"));
});

test("a tool that hands over keys or a way in is asked about, even for a read-only bot; ordinary reads are not", async () => {
  for (const tool of ["get_access_to_vercel_url", "get_connection_string", "get_publishable_keys", "list_api_keys", "getSecret", "read_env", "fetch_token"]) {
    assert.equal(Connections.isSensitive(tool), true, tool);
  }
  for (const tool of ["get_key_results", "list_keyframes", "list_connections", "get_accessibility_report", "search_docs", "get_tokenizer"]) {
    assert.equal(Connections.isSensitive(tool), false, tool);
  }
  assert.equal(Connections.isSensitive("get_access_info", ["get_access_info"]), false, "a vendor list we read decides alone");
  const bots = { r: bot("r", { connections: { vercel: "read" } }), k: bot("k", { connections: { vercel: "ask" } }), f: bot("f", { connections: { vercel: "full" } }) };
  const half = await serverHalf(Connections.document(["vercel"], bots, KEYS));
  for (const agent of [bots.r.agentId, bots.k.agentId]) {
    assert.equal(half.ask(agent, "bots_vercel_get_access_to_vercel_url"), "ask", agent);
    assert.equal(half.ask(agent, "bots_vercel_get_key_results"), "allow", agent);
  }
  assert.equal(half.ask(bots.f.agentId, "bots_vercel_get_access_to_vercel_url"), "allow", "full access was the user's choice");
  half.cleanup?.();
});

test("the mail services never hand a bot credentials, browsers or sign-ups", () => {
  for (const id of ["agentmail", "nightmail"]) {
    const service = Connections.byId(id);
    assert.ok(service.blocked.length > 0 && service.blocked.every((tool) => !service.reads.includes(tool)), id);
    for (const level of ["read", "ask", "full"]) {
      const rules = Connections.rules(bot("a", { connections: { [id]: level } }));
      for (const tool of service.blocked) {
        assert.deepEqual(rules.filter(([name]) => name === "bots_" + id + "_" + tool).pop(), ["bots_" + id + "_" + tool, "deny"]);
      }
    }
  }
  assert.ok(Connections.byId("agentmail").reads.includes("get_message") && !Connections.byId("agentmail").reads.includes("send_message"));
  assert.ok(Connections.byId("nightmail").reads.includes("waitForMessage") && !Connections.byId("nightmail").reads.includes("sendEmail"));
});

test("a read-only bot never goes past reading, and nothing is granted by default", () => {
  assert.equal(Connections.level(bot("a"), "gmail"), "off");
  assert.equal(Connections.level(bot("a", { connections: { gmail: "full" }, permission: "readonly" }), "gmail"), "read");
  assert.equal(Connections.level(bot("a", { connections: { gmail: "root" } }), "gmail"), "off");
});

test("the agent file: read-only hides writing tools, the last rules win, and the prompt names the service", () => {
  const text = Model.agentMarkdown(bot("a", { connections: { gmail: "read" }, permission: "ask" }), "/home/u/bots/a", false, {});
  const deny = text.indexOf("action: bots_gmail_*");
  assert.ok(deny > text.indexOf("action: read"));
  assert.ok(text.indexOf("action: bots_gmail_get_thread") > deny);
  assert.ok(!text.includes("bots_gmail_send_message"));
  assert.match(text, /## Connected services[\s\S]*Gmail \(`bots_gmail`\): read only/);
  assert.ok(!Model.agentMarkdown(bot("a"), "/home/u/bots/a", false, {}).includes("Connected services"));
});

test("a read-only bot cannot delegate to a subagent, by the name V2 uses", () => {
  assert.match(Model.agentMarkdown(bot("a", { permission: "readonly" }), "/x", false, {}), /action: subagent\n\s+resource: "\*"\n\s+effect: deny/);
});

test("templates never carry a bot's connections", () => {
  assert.ok(!JSON.stringify(Model.buildTemplate(bot("a", { connections: { gmail: "full" } }), [], [])).includes("gmail"));
});

async function serverHalf(document, extra = {}) {
  const root = temp();
  fs.mkdirSync(path.join(root, "rune-bots"));
  fs.mkdirSync(path.join(root, "plugins"));
  const file = path.join(root, "rune-bots", "connections.json");
  const save = (doc) => fs.writeFileSync(file, JSON.stringify(doc));
  save(document);
  const js = path.join(root, "plugins", "half.mjs");
  fs.writeFileSync(js, serverText);
  const plugin = (await import(pathToFileURL(js).href)).default;
  let hook;
  let transform;
  let reloads = 0;
  let push;
  const pending = [];
  const tools = {};
  const events = async function* () {
    for (;;) {
      yield await new Promise((resolve) => { push = resolve; });
    }
  };
  const tell = async (type, data) => {
    push({ type, data });
    await new Promise((resolve) => setImmediate(resolve));
  };
  const cleanup = await plugin.setup({
    permission: { hook: async (_name, run) => { hook = run; }, list: async () => pending, assert: extra.assert ?? (async () => {}) },
    mcp: {
      transform: async (run) => { transform = run; },
      reload: async () => { reloads += 1; },
      list: extra.mcpList ?? (async () => ({ data: [] })),
    },
    tool: {
      transform: async (run) => {
        run({ add: (tool) => { tools[tool.name] = tool; } });
      },
    },
    integration: extra.integration,
    session: extra.session,
    event: { subscribe: events },
  });
  const servers = () => {
    const out = {};
    transform({ set: (name, config) => { out[name] = config; } });
    return out;
  };
  const ask = (agent, action, effect = "allow", resources = ["*"], from = {}) => {
    const event = { agent, action, effect, resources, ...from };
    hook(event);
    return event.effect;
  };
  return { save, file, root, servers, ask, tell, pending, hook: (event) => hook(event), tools: () => tools, cleanup, reloads: () => reloads };
}

test("the server half refuses every agent without a grant and follows each level", async () => {
  const bots = {
    r: bot("r", { connections: { gmail: "read", notion: "read" } }),
    k: bot("k", { connections: { gmail: "ask" } }),
    f: bot("f", { connections: { gmail: "full" } }),
  };
  const half = await serverHalf(Connections.document(["gmail", "notion"], bots, KEYS));
  try {
    assert.deepEqual(Object.keys(half.servers()), ["bots_gmail", "bots_notion"]);
    assert.equal(half.servers().bots_gmail.oauth.client_secret, "s3");
    const table = (agent) => [half.ask(agent, "bots_gmail_get_thread"), half.ask(agent, "bots_gmail_send_message")].join();
    assert.equal(table(bots.r.agentId), "allow,deny");
    assert.equal(table(bots.k.agentId), "allow,ask");
    assert.equal(table(bots.f.agentId), "allow,allow");
    for (const other of ["build", "general", undefined, "constructor", "__proto__"]) {
      assert.equal(table(other), "deny,deny", String(other));
    }
    assert.equal(half.ask(bots.r.agentId, "bots_notion_notion-search"), "allow");
    assert.equal(half.ask(bots.r.agentId, "bots_notion_notion-create-pages"), "deny");
    assert.equal(half.ask("build", "shell", "ask"), "ask", "other actions are left alone");
    assert.equal(half.ask("build", "github_create_issue"), "allow", "the user's own servers are left alone");
    assert.equal(half.ask(bots.f.agentId, "read", "allow", ["C:\\u\\.config\\opencode\\rune-bots\\connections.json"]), "deny");
    // A lower level holds on the very next call; a missing file grants nothing.
    half.save(Connections.document(["gmail"], { f: bot("f", { connections: { gmail: "read" } }) }, KEYS));
    assert.equal(half.ask(bots.f.agentId, "bots_gmail_send_message"), "deny");
    fs.rmSync(half.file);
    assert.equal(half.ask(bots.f.agentId, "bots_gmail_get_thread"), "deny");
  } finally {
    half.cleanup();
  }
});

const gitSh = "C:\\Program Files\\Git\\usr\\bin\\sh.exe";
const sh = process.platform !== "win32" ? "sh" : fs.existsSync(gitSh) ? gitSh : null;
for (const [platform, skip] of [["windows", process.platform === "win32" ? false : "PowerShell scripts are for Windows"], ["linux", sh ? false : "no sh here"]]) {
  test(platform + ": the two files are written, replaced and removed", { skip }, async () => {
    const FILE = require.resolve("../agentfile");
    delete require.cache[FILE];
    const F = require(FILE);
    F.setPlatform(platform);
    const home = temp();
    const service = {
      async RunAsync(spec) {
        const env = { ...process.env, USERPROFILE: home, HOME: home.replace(/\\/g, "/"), ...spec.env };
        delete env.XDG_CONFIG_HOME;
        if (spec.program === "sh" && process.platform === "win32") env.PATH = path.dirname(sh) + ";" + env.PATH;
        const out = spawnSync(spec.program === "sh" ? sh : spec.program, spec.args, { env, input: spec.stdin ?? "", encoding: "utf8" });
        return { ok: out.status === 0, stdout: out.stdout ?? "", stderr: out.stderr ?? "" };
      },
    };
    const base = path.join(home, ".config", "opencode");
    const doc = path.join(base, "rune-bots", "connections.json");
    const js = path.join(base, "plugins", "rune-bots-connections.js");
    const text = JSON.stringify(Connections.document(["gmail"], {}, KEYS));
    assert.equal(await F.writeConnections(service, text, serverText), undefined);
    assert.equal(fs.readFileSync(doc, "utf8"), text);
    assert.equal(fs.readFileSync(js, "utf8"), serverText);
    fs.writeFileSync(path.join(base, "plugins", "mine.js"), "x");
    assert.equal(await F.writeConnections(service, "", ""), undefined);
    assert.ok(!fs.existsSync(doc) && !fs.existsSync(js));
    assert.ok(fs.existsSync(path.join(base, "plugins", "mine.js")), "the user's own plugins stay");
  });
}

// A server that lists what was last written, and signs in after `polls` looks.
async function connected(options = {}) {
  const h = await openWindow({ bots: { a: bot("a"), b: bot("b") }, prefs: { selected: "a" }, sessions: { ses_a: { id: "ses_a" }, ses_b: { id: "ses_b" } }, ...options.host });
  const s = { written: [], opened: [], credentials: {}, polls: options.polls ?? 1, status: options.status ?? "complete", deleted: [], pasted: [] };
  h.AgentFile.writeConnections = async (_process, document) => {
    s.written.push(document === "" ? null : JSON.parse(document));
    return undefined;
  };
  h.ctx.GetService("System").OpenExternal = (url) => s.opened.push(url);
  const names = () => (s.written.at(-1)?.services ?? []).map((service) => service.name);
  h.onRequest = async (method, route, body) => {
    const ok = (data) => ({ ok: true, status: 200, json: { data } });
    if (route === "/api/mcp") {
      return ok(names().map((name) => ({ name, integrationID: "mcp_" + name, status: { status: "connected" } })));
    }
    const one = /^\/api\/integration\/mcp_(\w+?)(\/connect\/oauth(\/con_1(?:\/complete)?)?)?$/.exec(route);
    if (one != null) {
      if (one[3]?.endsWith("/complete")) {
        s.pasted.push(body.code);
        if (!body.code.includes("state=s&")) {
          return { ok: false, status: 400, error: "This URL belongs to a different sign-in" };
        }
        s.polls = 1;
        return ok(null);
      }
      if (one[3]) {
        if (method === "DELETE") {
          s.deleted.push(route);
          return ok(null);
        }
        s.polls -= 1;
        if (s.polls <= 0 && s.status === "complete") {
          s.credentials[one[1]] = [{ type: "credential", id: "cred_" + one[1] }];
        }
        return ok({ status: s.polls > 0 ? "pending" : s.status, message: "no" });
      }
      if (one[2]) {
        return ok({ attemptID: "con_1", url: options.url ?? "https://vendor.example/authorize", ...(options.paste ? { paste: true } : {}) });
      }
      return ok({ methods: [{ id: "m", type: "oauth" }], connections: s.credentials[one[1]] ?? [] });
    }
    if (route.startsWith("/api/credential/")) {
      s.deleted.push(route);
      s.credentials = {};
      return ok(null);
    }
    return undefined;
  };
  const draw = () => h.render("panel", "bots", { directory: "/home/u/OpenCode Bots/a" });
  press(draw(), "tab.connections");
  // The tab first, then the gallery it opens.
  const gallery = () => h.render("dialog", "connect", {});
  const button = (key) => [draw(), gallery()].flatMap((tree) => (tree == null ? [] : find(tree, (n) => n.props != null && n.props.key === key)))[0];
  button("open-gallery").props.onPress();
  return { h, s, draw, gallery, button };
}

test("connecting Notion from a bot: browser sign-in, then this bot only, asking before changes", async () => {
  const { h, s, button } = await connected();
  button("connect-notion").props.onPress();
  await h.run(4, () => {});
  assert.deepEqual(s.opened, ["https://vendor.example/authorize"]);
  assert.deepEqual(h.store("bots").a.connections, { notion: "ask" });
  assert.equal(h.store("bots").b.connections, undefined);
  assert.deepEqual(Object.values(h.store("prefs").connections), ["notion"]);
  assert.deepEqual(s.written.at(-1).agents, { [h.store("bots").a.agentId]: { bots_notion: "ask" } });
  assert.equal(button("level-notion").props.value, "ask");
  button("level-notion").props.onChange({ value: "read" });
  await h.run(1, () => {});
  assert.deepEqual(Object.values(s.written.at(-1).agents), [{ bots_notion: "read" }]);
  // Disconnecting asks first, signs out and leaves no access behind.
  const dialog = h.ctx.GetService("Dialog");
  dialog.ConfirmAsync = async () => false;
  await button("disconnect-notion").props.onPress();
  assert.deepEqual(s.deleted, []);
  dialog.ConfirmAsync = async () => true;
  button("disconnect-notion").props.onPress();
  await h.run(1, () => {});
  assert.deepEqual(s.deleted, ["/api/credential/cred_bots_notion"]);
  assert.deepEqual(h.store("bots").a.connections, {});
  assert.equal(s.written.at(-1), null);
});

for (const [name, options, act] of [
  ["a sign-in that fails", { status: "failed" }, null],
  ["a cancelled sign-in", { polls: 99 }, "cancel-notion"],
  ["a sign-in page that is not https", { url: "file:///c:/x.exe" }, null],
]) {
  test(name + " grants nothing and leaves no server behind", async () => {
    const { h, s, button } = await connected(options);
    button("connect-notion").props.onPress();
    await h.run(2, () => {});
    if (act != null) {
      button(act).props.onPress();
    }
    await h.run(4, () => {});
    assert.equal(h.store("bots").a.connections, undefined);
    assert.equal(s.written.at(-1), null);
    assert.ok(!s.opened.some((url) => !url.startsWith("https://")));
    assert.ok(button("connect-notion"), "the button is back");
  });
}

test("Google asks for the app keys once, keeps them in the keyring and never in the store", async () => {
  const { h, s, button, draw } = await connected({ host: { secrets: {} } });
  button("connect-gmail").props.onPress();
  await h.run(1, () => {});
  assert.equal(s.written.length, 0);
  assert.equal(button("clientSecret").props.secure, true);
  button("clientId").props.editor.SetText("wrong");
  button("clientSecret").props.editor.SetText("top-secret");
  await button("save").props.onPress();
  assert.deepEqual(h.secrets, {});
  button("clientId").props.editor.SetText(" 9.apps.googleusercontent.com ");
  button("save").props.onPress();
  await h.run(5, () => {});
  assert.equal(s.written.at(-1).services[0].config.oauth.client_id, "9.apps.googleusercontent.com");
  assert.ok(!JSON.stringify([h.store("bots"), h.store("prefs")]).includes("top-secret"));
  s.polls = 1;
  button("connect-calendar").props.onPress();
  await h.run(5, () => {});
  assert.deepEqual(h.store("bots").a.connections, { gmail: "ask", calendar: "ask" });
  draw();
  await settle();
});

test("the gallery sorts every service once, finds them by name or use, and shows its logo", async () => {
  assert.deepEqual(Object.values(Connections.GROUPS).flat().sort(), Connections.CATALOG.map((service) => service.id).sort());
  const logos = require("../connections-logos");
  for (const service of Connections.CATALOG) {
    assert.ok(service.url.startsWith("https://"), service.id);
    assert.ok(logos[service.id], service.id);
  }
  const { h, gallery, button } = await connected();
  const shown = () => find(gallery(), (n) => typeof n.props?.key === "string" && n.props.key.startsWith("card-")).map((n) => n.props.key.slice(5));
  assert.ok(!shown().includes("dropbox"), "a long group is cut");
  button("all-productivity").props.onPress();
  assert.deepEqual(shown(), Connections.GROUPS.productivity);
  button("query").props.editor.SetText("  FIGMA ");
  assert.deepEqual(shown(), ["figma"]);
  button("query").props.editor.SetText("zzz");
  assert.deepEqual(shown(), []);
  button("chip-all").props.onPress();
  assert.ok(shown().includes("gmail"));
  // Signed in for one bot: the other is offered it, without another sign-in.
  button("connect-notion").props.onPress();
  await h.run(4, () => {});
  assert.ok(button("on-notion"));
});

test("one answer covers the rest of the same run of a change that can be undone, and nothing else", async () => {
  const half = await serverHalf(Connections.document(["gmail"], { k: bot("k", { connections: { gmail: "ask" } }) }, KEYS));
  const run = (id) => ({ sessionID: "ses_1", source: { type: "tool", messageID: "msg_1", id } });
  const ask = (tool, id) => half.ask("k", "bots_gmail_" + tool, "allow", ["*"], run(id));
  const answer = async (tool, id, reply) => {
    await half.tell("permission.asked", { id: "per_" + tool + id, action: "bots_gmail_" + tool, ...run(id) });
    await half.tell("permission.replied", { sessionID: "ses_1", requestID: "per_" + tool + id, reply });
  };
  assert.equal(ask("label_message", "a"), "ask");
  await answer("label_message", "a", "once");
  assert.equal(ask("label_message", "a"), "allow");
  assert.equal(ask("label_thread", "a"), "ask", "another tool");
  assert.equal(ask("label_message", "b"), "ask", "another run");
  assert.equal(half.ask("k", "bots_gmail_label_message"), "ask", "no run to tie it to");
  await answer("send_message", "a", "once");
  assert.equal(ask("send_message", "a"), "ask", "sending is always asked");
  await answer("label_message", "b", "reject");
  assert.equal(ask("label_message", "b"), "deny");
  assert.equal(ask("label_message", "a"), "allow");
  half.save(Connections.document(["gmail"], { k: bot("k", { connections: { gmail: "read" } }) }, KEYS));
  assert.equal(ask("label_message", "a"), "deny", "lowering the access beats an earlier yes");
  half.cleanup();
});

test("ten calls started at once ask one question, and a question that vanishes is asked again by one of them", async () => {
  const half = await serverHalf(Connections.document(["gmail"], { k: bot("k", { connections: { gmail: "ask" } }) }, KEYS));
  const action = "bots_gmail_label_message";
  const start = (id) => Array.from({ length: 10 }, () => {
    const event = { agent: "k", action, effect: "allow", resources: ["*"], sessionID: "ses_1", source: { type: "tool", messageID: "msg_1", id } };
    const call = { event, done: false };
    call.end = Promise.resolve(half.hook(event)).then(() => { call.done = true; });
    return call;
  });
  const asks = (calls) => calls.filter((call) => call.done && call.event.effect === "ask").length;
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const [yes, no, lost] = ["a", "b", "c"].map(start);
  for (const id of ["a", "b"]) {
    const request = { id: "per_" + id, action, sessionID: "ses_1", source: { type: "tool", messageID: "msg_1", id } };
    half.pending.push(request);
    await half.tell("permission.asked", request);
  }
  for (let i = 0; i < 100 && asks(lost) < 2; i += 1) {
    await wait(50);
  }
  assert.deepEqual([asks(yes), asks(no)], [1, 1], "the others are still waiting");
  assert.equal(asks(lost), 2, "nobody is asking any more: one more, not nine");
  for (const [id, reply] of [["a", "once"], ["b", "reject"], ["c", "once"]]) {
    await half.tell("permission.asked", { id: "per_" + id, action, sessionID: "ses_1", source: { type: "tool", messageID: "msg_1", id } });
    await half.tell("permission.replied", { sessionID: "ses_1", requestID: "per_" + id, reply });
  }
  await Promise.all([...yes, ...no, ...lost].map((call) => call.end));
  assert.equal(yes.filter((call) => call.event.effect === "allow").length, 9);
  assert.equal(no.filter((call) => call.event.effect === "deny").length, 9);
  assert.equal(lost.filter((call) => call.event.effect === "allow").length, 8);
  half.cleanup();
});

test("Trash asks the user on Ask, and Google's own question never overrides the access", async () => {
  const levels = { r: "read", k: "ask", f: "full" };
  const half = await serverHalf(Connections.document(["gmail"], Object.fromEntries(Object.keys(levels).map((id) => [id, bot(id, { connections: { gmail: levels[id] } })])), KEYS));
  const trash = (agent) => half.ask(agent, "bots_gmail_trash_thread");
  assert.deepEqual([trash("k"), trash("f"), trash("r"), trash("build")], ["ask", "allow", "deny", "deny"]);
  assert.equal(half.ask("k", "bots_gmail_send_message"), "ask");
  assert.equal(half.ask("k", "bots_gmail_apply_sensitive_thread_label"), "ask");
  const lines = Connections.promptLines(bot("a", { connections: { gmail: "ask" } })).join("\n");
  assert.match(lines, /Never answer or get around Google's own confirmation dialogs/);
  assert.match(lines, /bots_gmail_trash_threads/);
  assert.match(lines, /bots_gmail_restore_batch/);
  assert.ok(!lines.includes("about three"));
  assert.ok(!lines.includes("mail.google.com/mail/#search"));
  const read = Connections.promptLines(bot("a", { connections: { gmail: "read" } })).join("\n");
  assert.ok(!read.includes("bots_gmail_trash_threads"));
  assert.match(Connections.promptLines(bot("a", { connections: { gmail: "full" } })).join("\n"), /bots_gmail_trash_threads/);
  half.cleanup();
});

test("the server half adds the native Gmail tools and lets only granted bots reach them", async () => {
  const half = await serverHalf(Connections.document(["gmail"], { r: bot("r", { connections: { gmail: "read" } }), k: bot("k", { connections: { gmail: "ask" } }), f: bot("f", { connections: { gmail: "full" } }) }, KEYS));
  try {
    const tools = half.tools();
    assert.deepEqual(Object.keys(tools).sort(), ["bots_gmail_restore_batch", "bots_gmail_trash_threads"]);
    assert.equal(tools.bots_gmail_trash_threads.options.codemode, false);
    for (const tool of Object.values(tools)) {
      assert.equal(typeof tool.execute, "function");
      assert.equal(tool.input.type, "object");
    }
    const allowed = (agent, action) => half.ask(agent, action);
    assert.deepEqual([allowed("k", "bots_gmail_trash_threads"), allowed("f", "bots_gmail_trash_threads")], ["allow", "allow"]);
    assert.deepEqual([allowed("k", "bots_gmail_restore_batch"), allowed("f", "bots_gmail_restore_batch")], ["allow", "allow"]);
    for (const other of ["r", "build", "general", undefined, "constructor", "__proto__"]) {
      assert.equal(allowed(other, "bots_gmail_trash_threads"), "deny", String(other));
      assert.equal(allowed(other, "bots_gmail_restore_batch"), "deny", String(other));
    }
    assert.equal(half.ask("k", "read", "allow", ["C:\\u\\.config\\opencode\\rune-bots\\gmail-batches.json"]), "deny");
    assert.equal(half.ask("k", "edit", "allow", ["/home/u/.config/opencode/rune-bots/gmail-batches.json"]), "deny");
    half.save(Connections.document(["gmail"], { k: bot("k", { connections: { gmail: "read" } }) }, KEYS));
    assert.equal(half.ask("k", "bots_gmail_trash_threads"), "deny");
  } finally {
    half.cleanup();
  }
  // Without Gmail in the document the native tools must still be refused, never left to the default rule.
  const other = await serverHalf(Connections.document(["notion"], { k: bot("k", { connections: { notion: "ask" } }) }, KEYS));
  try {
    assert.equal(other.ask("k", "bots_gmail_trash_threads"), "deny");
    assert.equal(other.ask("k", "bots_gmail_restore_batch"), "deny");
    assert.equal(other.ask("k", "bots_notion_notion-search"), "allow", "other services keep working");
  } finally {
    other.cleanup();
  }
});

test("nothing that sends, shares or deletes for good is ever grouped", () => {
  for (const service of Connections.CATALOG) {
    for (const tool of service.grouped ?? []) {
      assert.match(tool, /^(un)?(trash|mark|label)_|^update_message_labels$/, service.id + " " + tool);
    }
  }
});

test("a bot is told to ask before reaching a connected account any other way", () => {
  const lines = (connections) => Connections.promptLines(bot("a", { connections })).join("\n");
  assert.match(lines({ notion: "full" }), /do not open the account in a browser.*wait for the user's yes/);
  assert.ok(!lines({ notion: "full" }).includes("empty Spam"));
  assert.match(lines({ gmail: "ask" }), /cannot search Spam, delete forever/);
  assert.equal(lines({}), "");
});

test("every service and state has its words in both languages", () => {
  const en = require("../locales/en.json");
  const es = require("../locales/es.json");
  const keys = [
    ...Connections.CATALOG.map((service) => "connections.about." + service.id),
    ...Object.keys(Connections.GROUPS).map((id) => "connections.group." + id),
    ...Connections.LEVELS.map((level) => "connections.level." + level),
    ...Object.keys(Connections.CLIENTS).flatMap((kind) => ["steps.", "open.", "invalid."].map((part) => "connections.client." + part + kind)),
    ...["loading", "starting", "browser", "signin", "failed"].map((state) => "connections.status." + state),
    ...["step1", "step2", "step3", "label", "finish", "sending", "invalid", "unsupported", "busy"].map((part) => "connections.paste." + part),
  ];
  for (const key of keys) {
    assert.ok(en[key] && es[key], key);
  }
});

// A Gmail account that answers like the REST API does, an OpenCode session whose form the test answers, and the
// connection/token pair OpenCode already holds for the Gmail MCP server.
function mail(id, labels = ["INBOX"], headers = {}) {
  return {
    id,
    messages: [{
      id: "m_" + id,
      labelIds: labels,
      internalDate: "1700000000000",
      payload: { headers: [
        { name: "From", value: headers.from ?? "Sender " + id + " <" + id + "@example.com>" },
        { name: "Subject", value: headers.subject ?? "Subject " + id },
      ] },
    }],
  };
}

function gmailHarness(options = {}) {
  const dir = temp();
  const folder = pathToFileURL(dir + path.sep);
  const threads = {};
  const calls = { get: [], trash: [], untrash: [], other: [], resolve: 0 };
  const state = {
    tokens: options.tokens ?? ["tok-1"],
    form: null,
    polls: 0,
    answerDelayPolls: options.answerDelayPolls ?? 1,
    answer: options.answer ?? { decision: "all" },
    cancelledForm: null,
    assertCalls: [],
    scope: options.scope ?? "https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.modify",
    fail: options.fail ?? {},
    failTrash: options.failTrash ?? {},
    unauthorizedOnce: options.unauthorizedOnce ?? false,
  };
  const ctx = {
    mcp: { list: async () => ({ data: options.noServer ? [] : [{ name: "bots_gmail", status: { status: "connected" }, integrationID: "mcp_test" }] }) },
    integration: {
      connection: {
        active: async (id) => (id === "mcp_test" ? { type: "credential", id: "cred_1", label: "bots_gmail", method: "oauth" } : undefined),
        resolve: async () => {
          calls.resolve += 1;
          if (options.resolveFail && calls.resolve <= options.resolveFail) throw new Error("Schema validation failed");
          return { type: "oauth", access: state.tokens[Math.min(calls.resolve - 1, state.tokens.length - 1)], metadata: { scope: state.scope } };
        },
      },
    },
    permission: { assert: async (request) => { state.assertCalls.push(request); if (options.onAssert) return options.onAssert(request); } },
    session: {
      form: {
        create: async (payload) => { state.form = payload; state.onForm?.(); return { data: { id: "form_1" } }; },
        get: async () => {
          state.polls += 1;
          if (state.polls < state.answerDelayPolls) return { data: { state: { status: "pending" } } };
          return { data: { state: { status: "answered", answer: state.answer } } };
        },
        cancel: async (payload) => { state.cancelledForm = payload; return { data: null }; },
      },
    },
  };
  const tools = Gmail.createGmailTools(ctx, {
    readFileSync: options.readFileSync ?? fs.readFileSync,
    writeFileSync: fs.writeFileSync,
    renameSync: fs.renameSync,
    folder,
    TRASH_TOOL: Connections.NATIVE.gmail.trash,
    RESTORE_TOOL: Connections.NATIVE.gmail.restore,
    waitMs: 1,
    approvalMs: options.approvalMs ?? 300,
    recheckMs: options.recheckMs,
    now: (() => { let tick = 1000000; return () => (tick += 1); })(),
  });
  let refreshed = false;
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const fetchStub = async (url, init = {}) => {
    const method = init.method ?? "GET";
    const auth = (init.headers ?? {}).Authorization ?? (init.headers ?? {}).authorization ?? "";
    const pathname = new URL(url).pathname.replace(/^\/gmail\/v1/, "");
    if (method === "GET") {
      const one = /^\/users\/me\/threads\/([^/]+)$/.exec(pathname);
      if (one) {
        const id = decodeURIComponent(one[1]);
        calls.get.push({ id, auth });
        if (state.fail[id]) return json(state.fail[id].status, state.fail[id].body ?? { error: { message: "failed" } });
        if (!threads[id]) return json(404, { error: { message: "Requested entity was not found." } });
        return json(200, threads[id]);
      }
    }
    const one = /^\/users\/me\/threads\/([^/]+)\/(trash|untrash)$/.exec(pathname);
    if (method === "POST" && one) {
      const id = decodeURIComponent(one[1]);
      if (one[2] === "trash") {
        if (state.unauthorizedOnce && !refreshed) { refreshed = true; return json(401, { error: { message: "Invalid Credentials" } }); }
        calls.trash.push({ id, auth });
        if (state.failTrash[id]) return json(state.failTrash[id].status, state.failTrash[id].body ?? { error: { message: "failed" } });
        return json(200, { id, messages: [] });
      }
      calls.untrash.push({ id, auth });
      if (state.failTrash[id] && state.failTrash[id].untrash) return json(state.failTrash[id].status, state.failTrash[id].body ?? { error: { message: "failed" } });
      return json(200, { id, messages: [] });
    }
    calls.other.push({ method, pathname });
    return json(404, { error: { message: "unexpected route " + method + " " + pathname } });
  };
  const context = { sessionID: "ses_1", agent: "k", messageID: "msg_1", id: "call_1", signal: new AbortController().signal };
  const run = async (tool, input, use = context) => {
    const previous = globalThis.fetch;
    globalThis.fetch = fetchStub;
    try {
      return JSON.parse((await tool.execute(input, use)).content);
    } finally {
      globalThis.fetch = previous;
    }
  };
  return { dir, threads, calls, state, tools, run, context };
}

test("Gmail batch: one request covers the whole list and 'approve without flagged' moves only the safe ones", async () => {
  const h = gmailHarness({ answer: { decision: "safe" } });
  Object.assign(h.threads, {
    t1: mail("t1"),
    t2: mail("t2", ["INBOX", "STARRED"]),
    t3: mail("t3", ["INBOX", "SENT"]),
    t4: mail("t4", ["TRASH"]),
  });
  const out = await h.run(h.tools.trashTool, { threads: ["t1", "t2", "t3", "t4", "t1"], reason: "Newsletters de más de 30 días", lang: "es" });
  assert.deepEqual(h.calls.trash.map((call) => call.id), ["t1"]);
  assert.equal(out.approved, true);
  assert.equal(out.moved, 1);
  assert.equal(out.left_flagged, 2);
  assert.equal(out.skipped_already_in_trash, 1);
  assert.match(out.batch, /^g-/);
  const form = h.state.form;
  assert.equal(form.title, "Mover 3 hilos a la Papelera");
  assert.equal(form.fields.length, 1);
  assert.equal(form.fields[0].custom, false);
  assert.deepEqual(form.fields[0].options.map((option) => option.value), ["all", "safe", "cancel"]);
  assert.equal(form.fields[0].options[0].label, "Aprobar todos (3)");
  assert.equal(form.fields[0].options[1].label, "Aprobar sin los marcados (1)");
  assert.match(form.fields[0].description, /Motivo \(según el bot\): Newsletters de más de 30 días/);
  assert.match(form.fields[0].description, /Marcados \(2\)/);
  assert.match(form.fields[0].description, /1 hilo que ya estaba en la Papelera/);
  assert.match(form.fields[0].description, /Sender t2/);
  assert.equal(h.calls.get.length, 4, "each unique id is read once");
  const manifest = JSON.parse(fs.readFileSync(path.join(h.dir, "gmail-batches.json"), "utf8"));
  assert.equal(manifest.length, 1);
  assert.deepEqual(manifest[0].ids, ["t1"]);
  assert.equal(manifest[0].moved, 1);
  assert.equal(h.state.assertCalls[0].action, Connections.NATIVE.gmail.trash);
  assert.deepEqual(h.state.assertCalls[0].resources, ["4 thread(s)"]);
});

test("Gmail batch: approve all moves the flagged ones too, and restore undoes the whole batch", async () => {
  const h = gmailHarness({ answer: { decision: "all" } });
  Object.assign(h.threads, { t1: mail("t1"), t2: mail("t2", ["INBOX", "IMPORTANT"]), t3: mail("t3", ["INBOX", "SENT"]) });
  const out = await h.run(h.tools.trashTool, { threads: ["t1", "t2", "t3"], reason: "Promociones viejas", lang: "en" });
  assert.deepEqual(h.calls.trash.map((call) => call.id), ["t1", "t2", "t3"]);
  assert.equal(out.moved, 3);
  assert.equal(out.left_flagged, 0);
  assert.equal(h.state.form.title, "Move 3 threads to Trash");
  assert.match(h.state.form.fields[0].description, /Reason \(stated by the bot\): Promociones viejas/);
  assert.match(h.state.form.fields[0].description, /Flagged \(2\)/);
  assert.equal(h.state.form.fields[0].options[1].value, "safe");
  // Restoring asks first too; cancelling leaves everything in Trash.
  h.state.answer = { decision: "cancel" };
  const stopped = await h.run(h.tools.restoreTool, { lang: "es" });
  assert.equal(stopped.approved, false);
  assert.equal(h.calls.untrash.length, 0);
  assert.equal(h.state.form.title, "Restaurar 3 hilos de la Papelera");
  assert.deepEqual(h.state.form.fields[0].options.map((option) => option.value), ["restore", "cancel"]);
  assert.match(h.state.form.fields[0].description, /Motivo \(según el bot\): Promociones viejas/);
  // Approving the restore form takes the batch out of Trash.
  h.state.answer = { decision: "restore" };
  const undone = await h.run(h.tools.restoreTool, { lang: "es" });
  assert.equal(undone.approved, true);
  assert.equal(undone.restored, 3);
  assert.deepEqual(h.calls.untrash.map((call) => call.id), ["t1", "t2", "t3"]);
  assert.equal(undone.batch, out.batch);
  assert.equal(h.state.assertCalls[1].action, Connections.NATIVE.gmail.restore);
  const manifest = JSON.parse(fs.readFileSync(path.join(h.dir, "gmail-batches.json"), "utf8"));
  assert.equal(manifest[0].restored, true);
  await assert.rejects(() => h.run(h.tools.restoreTool, {}), /no batch of moved threads/);
  await assert.rejects(() => h.run(h.tools.restoreTool, { batch: "nope" }), /No batch found/);
});

test("Gmail batch: cancel, other answers and timeouts move nothing and leave no undo record", async () => {
  for (const [name, answer, expected] of [["cancel", { decision: "cancel" }, /cancel/i], ["other", { decision: "solo los de ayer" }, /solo los de ayer/]]) {
    const h = gmailHarness({ answer });
    Object.assign(h.threads, { t1: mail("t1") });
    const out = await h.run(h.tools.trashTool, { threads: ["t1"], reason: "r", lang: "es" });
    assert.equal(out.approved, false, name);
    assert.equal(out.moved, 0, name);
    assert.equal(h.calls.trash.length, 0, name);
    assert.match(out.message, expected, name);
    assert.ok(!fs.existsSync(path.join(h.dir, "gmail-batches.json")), name + " leaves no undo file");
  }
  const h = gmailHarness({ approvalMs: 25, answerDelayPolls: 9999 });
  Object.assign(h.threads, { t1: mail("t1") });
  const out = await h.run(h.tools.trashTool, { threads: ["t1"], reason: "r", lang: "es" });
  assert.equal(out.approved, false);
  assert.match(out.message, /no respondió a tiempo/);
  assert.equal(h.state.cancelledForm.formID, "form_1");
  assert.equal(h.calls.trash.length, 0);
});

test("Gmail batch: failed and unreadable threads are reported, and the rest still moves", async () => {
  const h = gmailHarness({ answer: { decision: "all" } });
  Object.assign(h.threads, { t1: mail("t1"), t2: mail("t2"), t3: mail("t3") });
  h.state.failTrash.t2 = { status: 404, body: { error: { message: "Not found" } } };
  const out = await h.run(h.tools.trashTool, { threads: ["t1", "t2", "t3", "gone"], reason: "limpieza", lang: "es" });
  assert.equal(out.moved, 2);
  assert.equal(out.approved, true);
  assert.deepEqual(h.calls.trash.map((call) => call.id).sort(), ["t1", "t2", "t3"]);
  assert.deepEqual(out.failed.map((item) => item.id), ["t2"]);
  assert.deepEqual(out.unreadable.map((item) => item.id), ["gone"]);
  assert.equal(h.state.form.title, "Mover 3 hilos a la Papelera");
  const manifest = JSON.parse(fs.readFileSync(path.join(h.dir, "gmail-batches.json"), "utf8"));
  assert.deepEqual(manifest[0].ids, ["t1", "t2", "t3"]);
  assert.deepEqual(manifest[0].ok, ["t1", "t3"], "only the threads that really moved are restored");
  // A completed batch restores its successful ids, not the one whose trash call failed.
  h.state.answer = { decision: "restore" };
  const back = await h.run(h.tools.restoreTool, { lang: "en" });
  assert.equal(back.restored, 2);
  assert.deepEqual(h.calls.untrash.map((call) => call.id), ["t1", "t3"]);

  const h2 = gmailHarness();
  await assert.rejects(() => h2.run(h2.tools.trashTool, { threads: ["gone"], reason: "r", lang: "en" }), /Could not read any of those Gmail threads/);
  assert.equal(h2.state.form, null);

  const h3 = gmailHarness();
  Object.assign(h3.threads, { z: mail("z", ["TRASH"]) });
  const none = await h3.run(h3.tools.trashTool, { threads: ["z"], reason: "r", lang: "en" });
  assert.equal(none.approved, false);
  assert.equal(none.skipped_already_in_trash, 1);
  assert.equal(h3.state.form, null, "nothing to approve when all are already in Trash");
});

test("Gmail batch: threads Gmail never answered for stay in the undo, and the message says what really happened", async () => {
  const h = gmailHarness({ answer: { decision: "all" } });
  Object.assign(h.threads, { t1: mail("t1"), t2: mail("t2"), t3: mail("t3") });
  h.state.failTrash.t2 = { status: 503 };
  h.state.failTrash.t3 = { status: 404 };
  const out = await h.run(h.tools.trashTool, { threads: ["t1", "t2", "t3"], reason: "r", lang: "en" });
  assert.equal(out.unconfirmed, 1);
  assert.match(out.message, /Moved 1 of 3 to Trash\..*refused 1.*did not answer for 1/);
  h.state.answer = { decision: "restore" };
  await h.run(h.tools.restoreTool, { lang: "en" });
  assert.deepEqual(h.calls.untrash.map((call) => call.id).sort(), ["t1", "t2"]);

  const none = gmailHarness({ answer: { decision: "all" } });
  Object.assign(none.threads, { t1: mail("t1") });
  none.state.failTrash.t1 = { status: 403 };
  const failed = await none.run(none.tools.trashTool, { threads: ["t1"], reason: "r", lang: "en" });
  assert.equal(failed.moved, 0);
  assert.match(failed.message, /^Nothing was confirmed as moved/);
  assert.doesNotMatch(failed.message, /Undo with/);
});

test("Gmail batch: a record file that cannot be read stops the cleanup instead of being replaced", async () => {
  // Another program holds the file: reading fails, and not because there is nothing there.
  const busy = (file, ...rest) => {
    if (String(file).includes("gmail-batches.json")) throw Object.assign(new Error("busy"), { code: "EBUSY" });
    return fs.readFileSync(file, ...rest);
  };
  const h = gmailHarness({ answer: { decision: "all" }, readFileSync: busy });
  Object.assign(h.threads, { t1: mail("t1") });
  const record = path.join(h.dir, "gmail-batches.json");
  fs.writeFileSync(record, "[1]");
  const said = await h.run(h.tools.trashTool, { threads: ["t1"], reason: "r", lang: "en" }).then((out) => JSON.stringify(out), (error) => error.message);
  assert.match(said, /nothing was moved/);
  assert.equal(h.calls.trash.length, 0);
  assert.equal(fs.readFileSync(record, "utf8"), "[1]", "the earlier batches are still there");
});

test("Gmail batch: reuses the stored connection, retries a 401 with a fresh token, and refuses a read-only grant", async () => {
  const h = gmailHarness({ answer: { decision: "all" }, tokens: ["tok-1", "tok-2"], unauthorizedOnce: true, resolveFail: 1 });
  Object.assign(h.threads, { t1: mail("t1") });
  const out = await h.run(h.tools.trashTool, { threads: ["t1"], reason: "r", lang: "en" });
  assert.equal(out.moved, 1);
  assert.deepEqual(h.calls.trash.map((call) => call.auth), ["Bearer tok-2"], "the retried call uses the refreshed token");
  assert.ok(h.calls.resolve >= 3, "resolve is retried after a transient failure and again after a 401");

  for (const scope of ["https://www.googleapis.com/auth/gmail.readonly", ""]) {
    const ro = gmailHarness({ scope });
    Object.assign(ro.threads, { t1: mail("t1") });
    await assert.rejects(() => ro.run(ro.tools.trashTool, { threads: ["t1"], reason: "r", lang: "en" }), /no write permission/);
    assert.equal(ro.calls.trash.length, 0);
  }

  const off = gmailHarness({ noServer: true });
  await assert.rejects(() => off.run(off.tools.trashTool, { threads: ["t1"], reason: "r", lang: "en" }), /not connected/);

  // A batch where every trash call failed is complete with zero moved threads: restoring it touches nothing.
  const none = gmailHarness({ answer: { decision: "all" } });
  Object.assign(none.threads, { t1: mail("t1") });
  none.state.failTrash.t1 = { status: 404, body: { error: { message: "Not found" } } };
  const zero = await none.run(none.tools.trashTool, { threads: ["t1"], reason: "r", lang: "en" });
  assert.equal(zero.moved, 0);
  none.state.answer = { decision: "restore" };
  const nothing = await none.run(none.tools.restoreTool, { lang: "en" });
  assert.equal(nothing.restored, 0);
  assert.equal(none.calls.untrash.length, 0, "a batch with nothing moved never untrashes anything");

  const bad = gmailHarness();
  await assert.rejects(() => bad.run(bad.tools.trashTool, { threads: [], reason: "r", lang: "en" }), /No Gmail thread/);
  await assert.rejects(() => bad.run(bad.tools.trashTool, { threads: ["../x"], reason: "r", lang: "en" }), /Invalid Gmail thread id/);
  await assert.rejects(() => bad.run(bad.tools.trashTool, { threads: Array.from({ length: 501 }, (_, i) => "t" + i), reason: "r", lang: "en" }), /Too many threads/);
});

test("Gmail batch: the generated server half passes its own tools through the one permission check", async () => {
  const forms = [];
  const session = {
    form: {
      create: async (payload) => { forms.push(payload); return { data: { id: "form_live" } }; },
      get: async () => ({ data: { state: { status: "answered", answer: { decision: "cancel" } } } }),
      cancel: async () => ({ data: null }),
    },
  };
  const mcpList = async () => ({ data: [{ name: "bots_gmail", status: { status: "connected" }, integrationID: "mcp_live" }] });
  let hooks = 0;
  const half = await serverHalf(Connections.document(["gmail"], { k: bot("k", { connections: { gmail: "ask" } }) }, KEYS), {
    session,
    mcpList,
    integration: {
      connection: {
        active: async () => ({ type: "credential", id: "cred" }),
        resolve: async () => ({ type: "oauth", access: "tok", metadata: { scope: "https://www.googleapis.com/auth/gmail.modify" } }),
      },
    },
    assert: async (request) => {
      hooks += 1;
      const event = { agent: request.agent, action: request.action, effect: "allow", resources: request.resources };
      half.hook(event);
      assert.notEqual(event.effect, "deny", "the generated permission hook must allow the tool for this bot");
    },
  });
  const patchFetch = async () => new Response(JSON.stringify({ id: "t1", messages: [{ id: "m1", labelIds: ["INBOX"], payload: { headers: [{ name: "From", value: "A <a@x>" }, { name: "Subject", value: "Hola" }] } }] }), { status: 200 });
  const previous = globalThis.fetch;
  globalThis.fetch = patchFetch;
  try {
    const result = JSON.parse((await half.tools().bots_gmail_trash_threads.execute({ threads: ["t1"], reason: "prueba", lang: "es" }, { sessionID: "ses_1", agent: "k", messageID: "msg_1", id: "call_1", signal: new AbortController().signal })).content);
    assert.equal(result.approved, false);
    assert.equal(forms.length, 1);
    assert.equal(forms[0].fields[0].options.length, 2, "no flagged items means approve all or cancel");
    assert.equal(hooks, 1);
  } finally {
    globalThis.fetch = previous;
    half.cleanup();
  }
});

test("Gmail batch: a long list offers 'view the full list' first and moves nothing until approved", async () => {
  const h = gmailHarness({ answer: { decision: "review" } });
  Object.assign(h.threads, {
    t1: mail("t1"), t2: mail("t2"), t3: mail("t3"), t4: mail("t4", ["INBOX", "STARRED"]), t5: mail("t5"), t6: mail("t6", ["INBOX", "IMPORTANT"]),
  });
  const ids = ["t1", "t2", "t3", "t4", "t5", "t6"];
  const review = await h.run(h.tools.trashTool, { threads: ids, reason: "Promociones viejas", lang: "es" });
  assert.equal(review.approved, false);
  assert.equal(review.needs_review, true);
  assert.equal(review.moved, 0);
  assert.equal(review.items.length, 6);
  assert.deepEqual(review.items.map((item) => item.id), ids);
  assert.deepEqual(review.items[3].flags, ["starred"]);
  assert.deepEqual(review.items[5].flags, ["important"]);
  assert.equal(h.calls.trash.length, 0);
  assert.ok(!fs.existsSync(path.join(h.dir, "gmail-batches.json")));
  const form = h.state.form;
  assert.equal(form.title, "Mover 6 hilos a la Papelera");
  assert.deepEqual(form.fields[0].options.map((option) => option.value), ["all", "safe", "review", "cancel"]);
  assert.equal(form.fields[0].options[2].label, "Ver la lista completa (6)");
  assert.match(form.fields[0].description, /6 hilos para mover · 2 marcados \(1 importante, 1 destacado\)/);
  assert.match(form.fields[0].description, /lista completa/);
  // After showing the list, the bot calls again with the same threads and the user approves.
  h.state.answer = { decision: "all" };
  const done = await h.run(h.tools.trashTool, { threads: ids, reason: "Promociones viejas", lang: "es" });
  assert.equal(done.approved, true);
  assert.equal(done.moved, 6);
  assert.deepEqual(h.calls.trash.map((call) => call.id), ids);
  // A short list shows every item in the request itself, so there is no review option.
  const small = gmailHarness({ answer: { decision: "cancel" } });
  Object.assign(small.threads, { a: mail("a"), b: mail("b"), c: mail("c") });
  await small.run(small.tools.trashTool, { threads: ["a", "b", "c"], reason: "r", lang: "en" });
  assert.deepEqual(small.state.form.fields[0].options.map((option) => option.value), ["all", "cancel"]);
});

test("read-only really lowers the access: going back to Ask does not bring it back", async () => {
  const h = await openWindow({ bots: { a: bot("a", { permission: "ask", connections: { gmail: "full", notion: "ask" } }) }, prefs: { selected: "a", mainBot: "a" }, sessions: { ses_a: { id: "ses_a" } } });

  const base = (value) => {
    const tree = h.render("panel", "bots", { directory: "/home/u/OpenCode Bots/a" });
    press(tree, "tab.behavior");
    const select = find(h.render("panel", "bots", { directory: "/home/u/OpenCode Bots/a" }), (n) => n.props?.key === "base")[0];
    select.props.onChange({ value });
  };
  base("plan");
  assert.equal(h.store("bots").a.permission, "readonly");
  assert.deepEqual(h.store("bots").a.connections, { gmail: "read", notion: "read" });
  base("build");
  assert.equal(h.store("bots").a.permission, "ask");
  assert.deepEqual(h.store("bots").a.connections, { gmail: "read", notion: "read" });
  h.dispose();
});

test("a bot stored read-only with a wider access from before does not get it back either", async () => {
  const h = await openWindow({ bots: { a: bot("a", { permission: "readonly", base: "plan", connections: { gmail: "full" } }) }, prefs: { selected: "a" }, sessions: { ses_a: { id: "ses_a" } } });
  press(h.render("panel", "bots", { directory: "/home/u/OpenCode Bots/a" }), "tab.behavior");
  find(h.render("panel", "bots", { directory: "/home/u/OpenCode Bots/a" }), (n) => n.props?.key === "base")[0].props.onChange({ value: "build" });
  assert.deepEqual(h.store("bots").a.connections, { gmail: "read" });
  h.dispose();
});

test("the server half: unknown reads ask, broken records and vanished services are refused, its files stay closed", async () => {
  const half = await serverHalf(Connections.document(["github", "slack"], { r: bot("r", { connections: { github: "read", slack: "read" } }), k: bot("k", { connections: { github: "ask", slack: "ask" } }) },
    { github: { id: "g", secret: "s" }, slack: { id: "g", secret: "s" } }));
  try {
    assert.deepEqual(["r", "k"].map((id) => half.ask(id, "bots_github_mark_all_notifications_read")), ["deny", "ask"]);
    assert.deepEqual(["r", "k"].map((id) => half.ask(id, "bots_github_list_issues")), ["allow", "allow"]);
    assert.deepEqual(["r", "k"].map((id) => half.ask(id, "bots_slack_slack_mark_read")), ["deny", "ask"]);
    assert.equal(half.ask("r", "bots_slack_slack_read_channel"), "allow");
    assert.equal(half.ask("k", "bots_notion_notion-search"), "deny", "a service that is not connected now");
    for (const name of ["connections.json", "connections.json.tmp-12", "gmail-batches.corrupt.json", "gmail-batches.json.tmp"]) {
      assert.equal(half.ask("k", "read", "allow", ["/u/.config/opencode/rune-bots/" + name]), "deny", name);
    }
    const event = { agent: "k", action: "read", effect: "allow" };
    half.hook(event);
    assert.equal(event.effect, "allow", "no resources is not an error");
    half.save({ services: [null, { name: "bots_github", config: {} }], agents: { k: null } });
    assert.equal(half.ask("k", "bots_github_list_issues"), "deny");
    fs.rmSync(half.file);
    assert.deepEqual(Object.keys(half.servers()), ["bots_github"], "as last read");
    assert.equal(half.ask("k", "bots_github_list_issues"), "deny");
    assert.deepEqual(half.servers(), {}, "no document, no servers");
  } finally {
    half.cleanup();
  }
});

test("saved app keys can be replaced, which signs in again, and deleted once nothing uses them", async () => {
  const { h, s, button } = await connected({ host: { secrets: {} } });
  const type = (id, secret) => {
    button("clientId").props.editor.SetText(id);
    button("clientSecret").props.editor.SetText(secret);
  };
  button("connect-gmail").props.onPress();
  await h.run(1, () => {});
  type("1.apps.googleusercontent.com", "wrong");
  s.status = "failed";
  button("save").props.onPress();
  await h.run(8, () => {});
  assert.equal(h.store("bots").a.connections, undefined, "the wrong keys connected nothing");
  // The way back in, which did not exist.
  button("keys-gmail").props.onPress();
  assert.ok(button("saved") && button("clear"));
  type("1.apps.googleusercontent.com", "right");
  s.status = "complete";
  s.polls = 1;
  button("save").props.onPress();
  await h.run(8, () => {});
  assert.deepEqual(h.store("bots").a.connections, { gmail: "ask" });
  assert.equal(s.written.at(-1).services[0].config.oauth.client_secret, "right");
  // Replacing them while connected signs in again; deleting them is not offered.
  const opened = s.opened.length;
  button("keys-gmail").props.onPress();
  assert.equal(button("clear"), undefined);
  type("2.apps.googleusercontent.com", "newer");
  s.polls = 1;
  button("save").props.onPress();
  await h.run(8, () => {});
  assert.equal(s.opened.length, opened + 1);
  button("disconnect-gmail").props.onPress();
  await h.run(2, () => {});
  button("keys-gmail").props.onPress();
  button("clear").props.onPress();
  await h.run(1, () => {});
  assert.deepEqual(h.secrets, {});
  h.dispose();
});

test("replacing shared app keys names the other services first, and a no keeps the old keys", async () => {
  const { h, s, button } = await connected({ host: { secrets: {} } });
  const type = (id) => {
    button("clientId").props.editor.SetText(id);
    button("clientSecret").props.editor.SetText("x");
  };
  button("connect-gmail").props.onPress();
  await h.run(1, () => {});
  type("1.apps.googleusercontent.com");
  button("save").props.onPress();
  await h.run(8, () => {});
  s.polls = 1;
  button("connect-drive").props.onPress();
  await h.run(8, () => {});
  const asked = [];
  h.ctx.GetService("Dialog").ConfirmAsync = async (question) => { asked.push(question); return false; };
  const before = JSON.stringify(h.secrets);
  button("keys-gmail").props.onPress();
  type("2.apps.googleusercontent.com");
  button("save").props.onPress();
  await h.run(2, () => {});
  assert.equal(asked.length, 1);
  assert.match(asked[0].body, /Google Drive/);
  assert.equal(JSON.stringify(h.secrets), before, "nothing was saved");
  h.dispose();
});

test("disconnecting changes nothing here until OpenCode has forgotten the session", async () => {
  const { h, s, button } = await connected();
  button("connect-notion").props.onPress();
  await h.run(4, () => {});
  const answer = h.onRequest;
  const down = (part) => { h.onRequest = async (method, route, body) => (route.startsWith(part) && (part !== "/api/credential" || method === "DELETE") ? { ok: false, status: 503, error: "down" } : answer(method, route, body)); };
  for (const part of ["/api/mcp", "/api/credential"]) {
    down(part);
    button("disconnect-notion").props.onPress();
    await h.run(1, () => {});
    assert.deepEqual(h.store("bots").a.connections, { notion: "ask" }, part);
    assert.match(h.toasts.at(-1).description, /connections\.disconnectFailed/);
  }
  // OpenCode does not list it: a second question, and only a yes removes it.
  h.onRequest = async (method, route, body) => (route === "/api/mcp" ? { ok: true, status: 200, json: { data: [] } } : answer(method, route, body));
  const asked = [];
  h.ctx.GetService("Dialog").ConfirmAsync = async (dialog) => { asked.push(dialog.title); return asked.length !== 2; };
  button("disconnect-notion").props.onPress();
  await h.run(1, () => {});
  assert.equal(asked.length, 2);
  assert.deepEqual(h.store("bots").a.connections, { notion: "ask" });
  button("disconnect-notion").props.onPress();
  await h.run(1, () => {});
  assert.deepEqual(h.store("bots").a.connections, {});
  assert.equal(s.written.at(-1), null);
  h.dispose();
});

test("an app that closed during a sign-in cleans up on the next start", async () => {
  const written = [];
  const writeConnections = async (_process, document) => { written.push(document); return undefined; };
  const h = await openWindow({ bots: { a: bot("a") }, prefs: { selected: "a", connectionsPending: 1.8e9 - 5000 }, sessions: { ses_a: { id: "ses_a" } }, files: { writeConnections } });
  await h.run(3, () => {});
  assert.deepEqual(written, [""]);
  assert.equal(h.store("prefs").connectionsPending, undefined);
  h.dispose();
  // One that may still be running in another window is left alone until it cannot be.
  const other = await openWindow({ bots: { a: bot("a") }, prefs: { selected: "a", connectionsPending: 1.8e9 - 10 }, sessions: { ses_a: { id: "ses_a" } }, files: { writeConnections } });
  await other.run(30, () => {});
  assert.equal(written.length, 1);
  await other.run(700, () => {});
  assert.equal(written.length, 2);
  other.dispose();
  // Nobody who never connected anything gets a write.
  const none = await openWindow({ bots: { a: bot("a") }, prefs: { selected: "a" }, sessions: { ses_a: { id: "ses_a" } }, files: { writeConnections } });
  await none.run(30, () => {});
  assert.equal(written.length, 2);
  none.dispose();
});

test("a locked keyring keeps what is on disk and says so", async () => {
  const written = [];
  const h = await openWindow({
    bots: { a: bot("a", { connections: { gmail: "ask" } }) }, prefs: { selected: "a", connections: ["gmail"] }, sessions: { ses_a: { id: "ses_a" } }, secrets: null,
    files: { writeConnections: async (_process, document) => { written.push(document); return undefined; } },
  });
  h.onRequest = async (_method, route) => (route === "/api/mcp" ? { ok: true, status: 200, json: { data: [] } } : undefined);
  await h.run(3, () => {});
  assert.deepEqual(written, [], "the document of the last run stays");
  press(h.render("panel", "bots", { directory: "/home/u/OpenCode Bots/a" }), "tab.connections");
  await h.run(1, () => {});
  const status = find(h.render("panel", "bots", { directory: "/home/u/OpenCode Bots/a" }), (n) => n.props?.key === "status")[0];
  assert.match(status.text, /connections\.status\.failed.*connections\.keyringLocked/);
  h.dispose();
});

test("a sign-in left open in the browser ends by itself", async () => {
  const { h, s, button } = await connected({ polls: 1e6 });
  button("connect-notion").props.onPress();
  await h.run(620, () => {});
  assert.match(h.toasts.at(-1).description, /connections\.signinFailed.*connections\.signinTimeout/);
  assert.ok(s.deleted.some((route) => route.endsWith("/con_1")), "the attempt is closed");
  assert.ok(button("connect-notion"));
  h.dispose();
});

test("cancelling just as the sign-in finishes leaves no session behind", async () => {
  const { h, s, button } = await connected({ polls: 2 });
  button("connect-notion").props.onPress();
  await h.run(2, () => {});
  const answer = h.onRequest;
  h.onRequest = async (method, route, body) => {
    const out = await answer(method, route, body);
    if (method === "GET" && route.endsWith("/con_1")) {
      button("cancel-notion")?.props.onPress();
    }
    return out;
  };
  await h.run(4, () => {});
  assert.deepEqual(s.deleted, ["/api/credential/cred_bots_notion"]);
  assert.equal(h.store("bots").a.connections, undefined);
  assert.equal(s.written.at(-1), null);
  h.dispose();
});

test("Gmail undo: a restore that was stopped can be finished, without touching what is already back", async () => {
  const h = gmailHarness({ answer: { decision: "all" } });
  const ids = Array.from({ length: 12 }, (_, i) => "t" + i);
  for (const id of ids) h.threads[id] = mail(id);
  await h.run(h.tools.trashTool, { threads: ids, reason: "r", lang: "en" });
  h.state.answer = { decision: "restore" };
  const stop = new AbortController();
  const push = h.calls.untrash.push.bind(h.calls.untrash);
  h.calls.untrash.push = (item) => { const n = push(item); if (n === 4) stop.abort(); return n; };
  const half = await h.run(h.tools.restoreTool, { lang: "en" }, { ...h.context, signal: stop.signal });
  h.calls.untrash.push = push;
  assert.equal(half.restored, 4);
  assert.equal(half.left_in_trash, 8);
  assert.match(half.message, /still in Trash/);
  const rest = await h.run(h.tools.restoreTool, { lang: "en" });
  assert.equal(rest.restored, 8);
  assert.equal(rest.left_in_trash, 0);
  assert.deepEqual(h.calls.untrash.map((call) => call.id), ids, "each thread once");
  await assert.rejects(() => h.run(h.tools.restoreTool, {}), /no batch of moved threads/);
});

test("Gmail undo: a cleanup cut off by a crash restores only what it could have moved", async () => {
  const h = gmailHarness({ answer: { decision: "all" } });
  const ids = Array.from({ length: 12 }, (_, i) => "t" + i);
  for (const id of ids) h.threads[id] = mail(id);
  const file = path.join(h.dir, "gmail-batches.json");
  let crashed;
  const push = h.calls.trash.push.bind(h.calls.trash);
  h.calls.trash.push = (item) => { const n = push(item); if (n === 6) crashed = fs.readFileSync(file, "utf8"); return n; };
  await h.run(h.tools.trashTool, { threads: ids, reason: "r", lang: "en" });
  fs.writeFileSync(file, crashed);
  h.state.answer = { decision: "restore" };
  const out = await h.run(h.tools.restoreTool, { lang: "en" });
  assert.equal(out.restored, 8);
  assert.deepEqual(h.calls.untrash.map((call) => call.id), ids.slice(0, 8));
});

test("Gmail request: a long list names every sender, rare ones first, and says when it is not the list shown", async () => {
  const h = gmailHarness({ answer: { decision: "review" } });
  const ids = Array.from({ length: 9 }, (_, i) => "t" + i);
  for (const id of ids) h.threads[id] = mail(id, ["INBOX"], { from: "News <news@example.com>" });
  h.threads.t8 = mail("t8", ["INBOX"], { from: "My bank <bank@example.com>" });
  await h.run(h.tools.trashTool, { threads: ids.slice(0, 8), reason: "r", lang: "en" });
  h.state.answer = { decision: "cancel" };
  await h.run(h.tools.trashTool, { threads: ids, reason: "r", lang: "en" });
  const text = h.state.form.fields[0].description;
  assert.match(text, /Senders \(2\): My bank <bank@example\.com>; News <news@example\.com> \(8\)/);
  assert.match(text, /Careful: 1 of these was not in the list you were shown/);
});

test("Gmail request: a thread that got a star while the question was open is left out", async () => {
  const h = gmailHarness({ answer: { decision: "all" }, recheckMs: 0 });
  Object.assign(h.threads, { t1: mail("t1"), t2: mail("t2"), t3: mail("t3", ["INBOX", "STARRED"]) });
  h.state.onForm = () => { h.threads.t2 = mail("t2", ["INBOX", "STARRED"]); };
  const out = await h.run(h.tools.trashTool, { threads: ["t1", "t2", "t3"], reason: "r", lang: "en" });
  assert.deepEqual(h.calls.trash.map((call) => call.id), ["t1", "t3"]);
  assert.equal(out.left_out_because_they_changed, 1);
});

test("the main bot cannot widen a connection by changing the permission, and cannot change itself", async () => {
  for (const target of ["b"]) {
    const h = await openWindow({
      bots: { main: bot("main", { permission: "readonly", connections: { gmail: "full" } }), b: bot("b", { permission: "readonly", connections: { gmail: "full" } }) },
      prefs: { selected: "main", mainBot: "main" }, sessions: { ses_main: { id: "ses_main" }, ses_b: { id: "ses_b" } },
    });
    const tool = h.spec("tool", "bots_update");
    await (tool.call ?? tool.run ?? tool.onCall)({ bot: target, permission: "ask" }, { sessionId: "ses_main" });
    assert.equal(h.store("bots")[target].permission, "ask", target);
    assert.deepEqual(h.store("bots")[target].connections, { gmail: "read" }, target);
    h.dispose();
  }
});

test("the main bot cannot change itself", async () => {
  const h = await openWindow({
    bots: { main: bot("main", { permission: "readonly" }) },
    prefs: { selected: "main", mainBot: "main" }, sessions: { ses_main: { id: "ses_main" } },
  });
  const tool = h.spec("tool", "bots_update");
  await assert.rejects(async () => (tool.call ?? tool.run ?? tool.onCall)({ bot: "main", permission: "ask" }, { sessionId: "ses_main" }), /cannot change itself/);
  assert.equal(h.store("bots").main.permission, "readonly");
  h.dispose();
});

test("an adopted agent gets no grant, because every session running it would share it", () => {
  const document = Connections.document(["gmail"], {
    mine: bot("mine", { connections: { gmail: "full" } }),
    build: bot("build", { owned: false, connections: { gmail: "full" } }),
  }, KEYS);
  assert.deepEqual(Object.keys(document.agents), ["mine"]);
});

test("a turn that read outside content is told apart from one that only used the workspace", () => {
  const used = (name) => Model.usedOutsideTools({ type: "assistant", content: [{ type: "tool", name }] });
  assert.deepEqual(["execute", "webfetch", "shell", "bots_gmail_get_thread"].map(used), [true, true, true, true]);
  assert.deepEqual(["read", "grep", "edit"].map(used), [false, false, false]);
  assert.equal(Model.usedOutsideTools({ type: "assistant", content: [{ type: "text", text: "hi" }] }), false);
});

test("only the main bot's file asks before it changes or creates a bot", () => {
  const rules = (main) => Model.agentFrontmatter(bot("m"), "C:\\mem", main).includes("rune_bots_update");
  assert.deepEqual([rules(true), rules(false)], [true, false]);
});

test("a skill from an MCP server allows its versioned form too", () => {
  // OpenCode checks an MCP skill by "server:name" and by "server:name@version"; the exact rule covers only the first.
  const file = Model.agentFrontmatter(bot("m", { skillsMode: "selected", skills: ["browse:browse", "x-posting"] }), "C:\\mem", false);
  assert.match(file, /- action: skill\n    resource: "browse:browse@\*"\n    effect: allow/);
  assert.doesNotMatch(file, /resource: "x-posting@\*"/);
});

test("a blocked tool is refused at every level, Full access included", async () => {
  const levels = ["read", "ask", "full"];
  const half = await serverHalf(Connections.document(["nightmail"], Object.fromEntries(levels.map((level) => [level, bot(level, { connections: { nightmail: level } })])), {}));
  try {
    for (const tool of ["createApiKey", "createInboxConnection", "createWebhook", "createInboundWebhook"]) {
      assert.deepEqual(levels.map((level) => half.ask(level, "bots_nightmail_" + tool)), ["deny", "deny", "deny"], tool);
    }
    assert.deepEqual(levels.map((level) => half.ask(level, "bots_nightmail_getInboxMessage")), ["allow", "allow", "allow"]);
    assert.deepEqual(levels.map((level) => half.ask(level, "bots_nightmail_sendEmail")), ["deny", "ask", "allow"]);
  } finally {
    half.cleanup();
  }
});

test("a bots server: the browser is elsewhere, so the address it ends on is pasted, from the gallery", async () => {
  const { h, s, button } = await connected({ polls: 999, paste: true });
  h.AgentFile.isRemote = () => true;
  h.AgentFile.remoteConnections = async () => false;
  button("open-gallery").props.onPress();
  press(h.render("panel", "bots", { directory: "/home/u/OpenCode Bots/a" }), "tab.connections");
  await h.run(1, () => {});
  assert.equal(button("open-gallery"), undefined, "an old bots server only says so");
  h.AgentFile.remoteConnections = async () => true;
  press(h.render("panel", "bots", { directory: "/home/u/OpenCode Bots/a" }), "tab.connections");
  await h.run(1, () => {});
  button("open-gallery").props.onPress();
  button("connect-notion").props.onPress();
  await h.run(2, () => {});
  assert.deepEqual(s.opened, ["https://vendor.example/authorize"]);
  const fields = () => find(h.render("dialog", "connect", {}), (n) => n.props?.key === "redirect");
  fields()[0].props.editor.SetText("nonsense");
  await button("paste-finish").props.onPress();
  assert.deepEqual(s.pasted, [], "what is not an address is not sent");
  fields()[0].props.editor.SetText("http://127.0.0.1:5000/callback?state=other&code=c");
  const finish = () => find(h.render("dialog", "connect", {}), (n) => n.props?.key === "paste-finish")[0].props.onPress();
  await finish();
  assert.ok(fields()[0], "a wrong address keeps the sign-in waiting");
  fields()[0].props.editor.SetText(" http://127.0.0.1:5000/callback?state=s&code=c ");
  await finish();
  await h.run(4, () => {});
  assert.deepEqual(s.pasted, ["http://127.0.0.1:5000/callback?state=other&code=c", "http://127.0.0.1:5000/callback?state=s&code=c"]);
  assert.deepEqual(h.store("bots").a.connections, { notion: "ask" });
  assert.equal(fields().length, 0);
  assert.ok(!JSON.stringify([h.store("bots"), h.store("prefs")]).includes("code=c"));
});

test("a bots server whose OpenCode cannot take the address opens no page", async () => {
  const { h, s, button } = await connected({ polls: 999 });
  h.AgentFile.isRemote = () => true;
  h.AgentFile.remoteConnections = async () => true;
  press(h.render("panel", "bots", { directory: "/home/u/OpenCode Bots/a" }), "tab.connections");
  await h.run(1, () => {});
  button("connect-notion").props.onPress();
  await h.run(4, () => {});
  assert.deepEqual(s.opened, []);
  assert.equal(h.store("bots").a.connections, undefined);
  assert.equal(s.written.at(-1), null);
});

test("with a bots server the connections are written there", async () => {
  const file = require.resolve("../agentfile");
  delete require.cache[file];
  const F = require(file);
  const sent = [];
  let connections;
  F.setHttp({ FetchAsync: async ({ url, json }) => {
    sent.push([url, json]);
    return { ok: true, json: { ok: true, configDir: "/c", home: "/h", connections } };
  } });
  F.setRemote({ url: "http://127.0.0.1:8789", token: "t" });
  assert.equal(await F.remoteConnections(), false);
  connections = true;
  assert.equal(await F.remoteConnections(), true, "asked again once the server is updated");
  assert.equal(await F.writeConnections({}, "{}", "half"), undefined);
  assert.deepEqual(sent.at(-1), ["http://127.0.0.1:8789/write-connections", { document: "{}", plugin: "half" }]);
  delete require.cache[file];
});

/** A bot's Connections on a bots server, with Notion's page open and waiting for its address. */
async function pasting(options) {
  const all = await connected({ polls: 999, paste: true, ...options });
  const { h, button } = all;
  h.AgentFile.isRemote = () => true;
  h.AgentFile.remoteConnections = async () => true;
  const tab = () => press(h.render("panel", "bots", { directory: "/home/u/OpenCode Bots/a" }), "tab.connections");
  tab();
  await h.run(1, () => {});
  button("connect-notion").props.onPress();
  await h.run(2, () => {});
  const inGallery = (key) => find(h.render("dialog", "connect", {}), (n) => n.props?.key === key)[0];
  return { ...all, tab, inGallery };
}
const ADDRESS = "http://127.0.0.1:5000/callback?state=s&code=c";

test("cancelling while the address is being sent leaves no session behind", async () => {
  const { h, s, inGallery } = await pasting();
  const answer = h.onRequest;
  let release;
  h.onRequest = async (method, route, body) => {
    if (route.endsWith("/complete")) {
      await new Promise((resolve) => { release = resolve; });
      s.credentials.bots_notion = [{ type: "credential", id: "cred_bots_notion" }];
      return { ok: true, status: 204 };
    }
    return answer(method, route, body);
  };
  inGallery("redirect").props.editor.SetText(ADDRESS);
  inGallery("paste-finish").props.onPress();
  await h.run(0.5, () => {});
  inGallery("paste-cancel").props.onPress();
  await h.run(4, () => {});
  assert.deepEqual(s.deleted, [], "nothing is decided while the answer is on its way");
  release();
  await h.run(4, () => {});
  await settle();
  assert.ok(s.deleted.includes("/api/credential/cred_bots_notion"), "the session it made is closed");
  assert.equal(h.store("bots").a.connections, undefined);
  assert.equal(s.written.at(-1), null);
});

test("one sign-in at a time with a bots server, and a short cut does not end it", async () => {
  const { h, s, inGallery, button } = await pasting();
  const answer = h.onRequest;
  h.onRequest = async () => ({ ok: false, status: 0, error: "down" });
  await h.run(8, () => {});
  h.onRequest = answer;
  await h.run(2, () => {});
  assert.ok(inGallery("redirect"), "still waiting for the address");
  inGallery("redirect").props.editor.SetText(ADDRESS);
  const before = s.opened.length;
  inGallery("paste-cancel").props.onPress();
  await h.run(4, () => {});
  button("connect-notion").props.onPress();
  await h.run(2, () => {});
  assert.equal(inGallery("redirect").props.editor.Text(), "", "an old address is not offered again");
  assert.equal(s.opened.length, before + 1);
});

test("saving the same server keeps a sign-in open; moving to another ends it where it was started", async () => {
  const { h, s, inGallery } = await pasting();
  h.setStore("prefs", { ...h.store("prefs"), botsRemoteUrl: "http://127.0.0.1:1" });
  const settings = (key) => find(h.render("settings", "bots", { target: "remote" }), (n) => n.props?.key === key)[0];
  const save = async (url) => {
    settings("botsRemoteUrl").props.editor.SetText(url);
    settings("botsRemoteUrl").props.onSubmit();
    await h.run(1, () => {});
    await settle();
  };
  await save("http://127.0.0.1:1/");
  assert.ok(inGallery("redirect"), "the same server: still waiting for the address");
  assert.deepEqual(s.deleted, []);
  const answer = h.onRequest;
  const calls = [];
  h.onRequest = async (method, route, body) => {
    calls.push([method, route, h.store("prefs").botsRemoteUrl]);
    return answer(method, route, body);
  };
  s.credentials.bots_notion = [{ type: "credential", id: "cred_bots_notion" }];
  await save("http://127.0.0.1:2");
  await h.run(4, () => {});
  await settle();
  const ended = calls.filter(([method]) => method === "DELETE");
  assert.deepEqual(ended.map(([, route, at]) => [route, at]), [
    ["/api/integration/mcp_bots_notion/connect/oauth/con_1", "http://127.0.0.1:1"],
    ["/api/credential/cred_bots_notion", "http://127.0.0.1:1"],
  ]);
  assert.equal(h.store("prefs").botsRemoteUrl, "http://127.0.0.1:2");
  assert.equal(h.store("bots").a.connections, undefined);
  assert.equal(inGallery("redirect"), undefined);
  assert.equal(s.written.at(-1), null, "nothing of the one left open reaches the new server");
});

test("the tab says where the access is kept, and that auto-accept answers for you", async () => {
  const local = await connected();
  const words = (all) => find(all.h.render("panel", "bots", { directory: "/home/u/OpenCode Bots/a" }), (n) => typeof n.props?.key === "string" && n.props.key.startsWith("note")).map((n) => JSON.stringify(n)).join("\n");
  local.button("connect-notion").props.onPress();
  await local.h.run(4, () => {});
  const here = words(local);
  assert.match(here, /"connections\.note"/);
  assert.match(here, /"connections\.note\.ask"/);
  local.h.AgentFile.isRemote = () => true;
  local.h.AgentFile.remoteConnections = async () => true;
  local.h.AgentFile.writeConnections = async () => undefined;
  // Drawn again when something changes, as the server does when it is set.
  local.button("level-notion").props.onChange({ value: "read" });
  await local.h.run(1, () => {});
  const there = words(local);
  assert.match(there, /"connections\.note\.remote"/);
  assert.doesNotMatch(there, /"connections\.note"/);
  assert.doesNotMatch(there, /"connections\.note\.ask"/, "nothing left to ask");
});
