"use strict";

// The Fridge in every chat: the half that runs in the server, the app's side of it, and the file between them.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const Server = require("../dashboard-server");
const createBridge = require("../dashboard-bridge");

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (ready) => {
  for (let i = 0; i < 400 && !ready(); i += 1) {
    await wait(5);
  }
};
const SPEC = { name: "fridge_write", description: "Writes «cards» → 1", inputSchema: { type: "object", properties: { cards: { type: "array" } } } };

/** The server half in folders of its own, as OpenCode loads it: one copy for each. */
async function server(options = {}) {
  const made = Server.make({ id: "rune-fridge", name: "Fridge", tools: [SPEC], takeMs: 200, againMs: 30, doneMs: 200, ...options.times });
  const source = "data:text/javascript;base64," + Buffer.from(made.text).toString("base64");
  const plugin = (await import(source)).default;
  const folders = {};
  const listeners = new Set();
  const asked = [];
  const load = async (directory) => {
    if (folders[directory]) folders[directory].gone = true;
    const folder = folders[directory] = { tools: [], methods: null, gone: false };
    await plugin.setup({
      location: { directory },
      permission: { assert: async (request) => { asked.push(request); if (options.deny) throw new Error("denied by a rule"); } },
      tool: { transform: async (change) => change({ add: (tool) => folder.tools.push(tool) }) },
      rpc: { register: async (definition, methods) => {
        folder.methods = methods;
        return { events: { emit: async (name, data) => { if (folder.gone) throw new Error("disposed"); listeners.forEach((fn) => fn({ type: "rpc." + definition.id + "." + name, data })); } } };
      } },
    });
  };
  await load("D:/a");
  await load("D:/b");
  const call = (directory, input, more) => folders[directory].tools[0].execute(input, { sessionID: "ses_1", agent: "nyx-bot", messageID: "m", id: "t", ...more });
  return { made, folders, listeners, asked, call, load };
}

/** A window of the app beside that server. */
function app(there, options = {}) {
  const ran = [];
  const done = [];
  const disposing = [];
  let on = true;
  globalThis.task = { spawn: (fn) => Promise.resolve().then(fn), wait: (seconds) => wait(seconds >= 2 ? 2 : seconds * 1000) };
  const bridge = createBridge({
    ctx: {
      Disposing: { Connect: (fn) => disposing.push(fn) },
      GetService: (name) => ({ App: { Platform: options.platform ?? "windows" }, Process: {
        RunAsync: async (spec) => { ran.push(spec); return { ok: true }; },
        Spawn: (spec) => { ran.push(spec); },
      } })[name],
    },
    server: {
      OnEvent: (prefix) => ({ Connect: (fn) => there.listeners.add((event) => event.type.startsWith(prefix) && fn(event)) }),
      RpcAsync: async (id, method, input, where) => {
        await wait(1);
        if (options.installed === false || (options.absent ?? 0) > 0) {
          options.absent = (options.absent ?? 0) - 1;
          return { ok: false, status: 400, json: { type: "rpc.unavailable" } };
        }
        // Without a folder, the server's own; each folder knows only its calls.
        const folder = there.folders[where?.directory ?? Object.keys(there.folders)[0]];
        return { ok: true, json: { output: await folder.methods[method](input) } };
      },
    },
    id: "rune-fridge", name: "Fridge",
    tools: [{ ...SPEC, call: async (args, context) => { done.push([args, context]); return options.tool ? options.tool(args) : "saved"; } }],
    on: () => on, local: () => options.local !== false, knows: (agent) => options.knows !== false && agent === "nyx-bot", log: (text) => { throw new Error(text); }, disposed: () => false,
  });
  return { ran, done, disposing, bridge, turn: (value) => { on = value; bridge.keep(); } };
}

test("a call from a folder that is not on screen reaches the app and its answer comes back", async () => {
  const there = await server();
  const here = app(there);
  assert.deepEqual(await there.call("D:/b", { cards: [1] }), { content: "saved" });
  assert.deepEqual(here.done, [[{ cards: [1] }, { sessionId: "ses_1", directory: "D:/b" }]]);
  const [tool] = there.folders["D:/b"].tools;
  assert.deepEqual([tool.name, tool.options, tool.description], ["fridge_write", { namespace: "rune", codemode: true }, SPEC.description]);
  assert.match(there.made.text, /^[\x00-\x7f]*$/);
});

test("what the Fridge refuses reaches the bot as an error, with its reason", async () => {
  const there = await server();
  app(there, { tool: () => { throw new Error("REFUSED cards[0]: data.value: must be a number"); } });
  await assert.rejects(there.call("D:/a", {}), /REFUSED cards\[0\]: data\.value/);
});

test("several calls at once each get their own answer", async () => {
  const there = await server();
  app(there, { tool: async (args) => { await wait(20 - args.n * 3); return "n" + args.n; } });
  const answers = await Promise.all([1, 2, 3, 4, 5].map((n) => there.call(n % 2 ? "D:/a" : "D:/b", { n })));
  assert.deepEqual(answers.map((item) => item.content), ["n1", "n2", "n3", "n4", "n5"]);
});

test("a call goes on when OpenCode loads its plugins again in the middle", async () => {
  const there = await server({ times: { takeMs: 1000, doneMs: 1000 } });
  // Before anybody took it.
  const early = there.call("D:/b", {});
  await there.load("D:/b");
  const here = app(there, { tool: async () => { await wait(40); return "late"; } });
  assert.deepEqual(await early, { content: "late" });
  // While the app is doing it.
  const during = there.call("D:/b", {});
  await until(() => here.done.length === 2);
  await there.load("D:/b");
  assert.deepEqual(await during, { content: "late" });
});

test("with two windows a call is done once, by the one whose bot it is", async () => {
  const there = await server({ times: { takeMs: 1500 } });
  const other = app(there, { knows: false });
  const own = app(there);
  await there.call("D:/a", {});
  await wait(500);
  assert.deepEqual([own.done.length, other.done.length], [1, 0]);
});

test("a window that knows nobody takes it when it is alone", async () => {
  const there = await server({ times: { takeMs: 1500 } });
  const here = app(there, { knows: false });
  await there.call("D:/a", {});
  assert.equal(here.done.length, 1);
});

test("with the app closed, or stuck, the bot is told and nothing waits forever", async () => {
  const closed = await server();
  await assert.rejects(closed.call("D:/a", {}), /nothing was read or changed.*open the app/);
  const stuck = await server();
  app(stuck, { tool: () => new Promise(() => {}) });
  await assert.rejects(stuck.call("D:/a", {}), /did not finish it in time/);
  const stop = new AbortController();
  const waiting = (await server({ times: { takeMs: 5000 } })).call("D:/a", {}, { signal: stop.signal });
  setTimeout(() => stop.abort(), 20);
  await assert.rejects(waiting, /Stopped/);
});

test("the user's rules are asked first, by the name the app's own tool has", async () => {
  const there = await server({ deny: true });
  const here = app(there);
  await assert.rejects(there.call("D:/a", {}), /denied by a rule/);
  assert.equal(here.done.length, 0);
  assert.deepEqual([there.asked[0].action, there.asked[0].agent, there.asked[0].sessionID], ["rune_fridge_write", "nyx-bot", "ses_1"]);
});

test("an OpenCode without plugin RPC is left as it was", async () => {
  const made = Server.make({ id: "x", name: "X", tools: [SPEC] });
  const plugin = (await import("data:text/javascript;base64," + Buffer.from(made.text).toString("base64"))).default;
  await plugin.setup({ tool: { transform: () => assert.fail("no tools without a way to answer") } });
});

test("the file is written only when it is missing or of another version, and goes when the tools are turned off", async () => {
  const same = app(await server({ times: { takeMs: undefined, againMs: undefined, doneMs: undefined } }));
  await wait(150);
  assert.equal(same.ran.length, 0, "already there");
  same.turn(false);
  await until(() => same.ran.length > 0);
  assert.deepEqual(same.ran.map((spec) => [spec.env.FRIDGE_FILE, spec.stdin]), [["rune-fridge.js", ""]]);

  const missing = app(await server(), { installed: false });
  await until(() => missing.ran.length > 0);
  assert.equal(missing.ran.length, 1);
  assert.match(missing.ran[0].stdin, /^\/\/ Written by the Fridge plugin/);
  const late = await server({ times: { takeMs: undefined, againMs: undefined, doneMs: undefined } });
  const starting = app(late, { absent: 2 });
  await wait(200);
  assert.equal(starting.ran.length, 0, "the server was still loading it");
  missing.disposing[0]("reload");
  assert.equal(missing.ran.length, 1, "an update leaves it");
  missing.disposing[0]("disable");
  assert.deepEqual([missing.ran[1].stdin, missing.ran[1].detached], ["", true]);

  const remote = app(await server(), { installed: false, local: false });
  await wait(150);
  assert.equal(remote.ran.length, 0, "a server on another computer has other folders");
});

const sh = process.platform === "win32" ? "C:/Program Files/Git/bin/sh.exe" : "sh";
for (const platform of ["windows", "linux"]) {
  const skip = platform === "windows" ? process.platform !== "win32" : process.platform === "win32" && !fs.existsSync(sh);
  test(platform + ": the file is written, replaced and removed, and the user's stay", { skip }, () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "fridge-"));
    try {
      const folder = path.join(home, ".config", "opencode", "plugins");
      const file = path.join(folder, "rune-fridge.js");
      const run = (text) => {
        const spec = createBridge.writer(platform, "rune-fridge.js", text);
        const env = { ...process.env, USERPROFILE: home, HOME: home.replace(/\\/g, "/"), ...spec.env };
        delete env.XDG_CONFIG_HOME;
        const out = spawnSync(platform === "windows" ? "powershell" : sh, spec.args, { env, input: spec.stdin, encoding: "utf8" });
        assert.equal(out.status, 0, out.stderr);
      };
      run(""); // nothing there yet
      const { text } = Server.make({ id: "rune-fridge", name: "Fridge", tools: [SPEC] });
      run("old");
      fs.writeFileSync(path.join(folder, "mine.js"), "x");
      run(text);
      assert.equal(fs.readFileSync(file, "utf8"), text);
      const at = fs.statSync(file).mtimeMs;
      run(text);
      assert.equal(fs.statSync(file).mtimeMs, at, "the same text is not written again: OpenCode would load it again");
      run("");
      assert.deepEqual(fs.readdirSync(folder), ["mine.js"]);
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });
}
