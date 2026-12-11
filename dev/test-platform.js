"use strict";
// Fake Process tests for the platform-aware file backend. No test framework: node dev/test-platform.js runs them all.
const assert = require("node:assert/strict");
const Module = require("node:module");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const AGENTFILE = path.resolve(__dirname, "..", "bots", "agentfile.js");
const AGENTFILE_LUAU = path.resolve(__dirname, "..", "bots", "agentfile.luau");
const WORKSPACE = path.resolve(__dirname, "..", "bots", "workspace.js");
const WORKSPACE_LUAU = path.resolve(__dirname, "..", "bots", "workspace.luau");
const INIT = path.resolve(__dirname, "..", "bots", "init.js");
const INIT_LUAU = path.resolve(__dirname, "..", "bots", "init.luau");
const PLUGIN_TOML = path.resolve(__dirname, "..", "bots", "plugin.toml");
const Model = require("../bots/model");

// The backend caches the detected platform, the home folder and the config folder. A fresh module per test keeps
// those caches from leaking between cases.
function freshAgentFile() {
  delete require.cache[require.resolve(AGENTFILE)];
  return require(AGENTFILE);
}

// workspace requires agentfile, so clear both first: the pair must share the same platform selection.
function freshPair() {
  freshAgentFile();
  delete require.cache[require.resolve(WORKSPACE)];
  return { F: require(AGENTFILE), W: require(WORKSPACE) };
}

// Decodes the script a PowerShell spec carries: specs use -EncodedCommand, so the
// script travels as UTF-16LE base64 and assertions must decode it to read it.
function psScript(spec) {
  if (!spec || !Array.isArray(spec.args)) return "";
  const at = spec.args.indexOf("-EncodedCommand");
  const encoded = at >= 0 ? spec.args[at + 1] : "";
  return typeof encoded === "string" ? Buffer.from(encoded, "base64").toString("utf16le") : "";
}

// RunAsync records every spec. `sh` is really executed, so the POSIX scripts and their file effects are tested;
// PowerShell (and any other program) is stubbed. `responses` can force a program to fail.
class FakeProcess {
  // `os` simulates $env:OS inside a PowerShell that did start: the probe script exits non-zero off Windows.
  constructor(responses = {}, options = {}) {
    this.specs = [];
    this.responses = responses;
    this.os = options.os;
  }

  async RunAsync(spec) {
    this.specs.push(spec);
    if (spec.program === "sh") {
      const result = spawnSync("sh", ["-c", spec.args[1]], {
        env: { ...process.env, ...spec.env },
        input: spec.stdin,
        encoding: "utf8",
      });
      if (result.error) {
        return { ok: false, stdout: "", stderr: String(result.error.message) };
      }
      return { ok: result.status === 0, stdout: result.stdout, stderr: result.stderr };
    }
    const override = this.responses[spec.program];
    if (override !== undefined) {
      return { ok: true, stdout: "", stderr: "", ...override };
    }
    const isProbe = spec.program === "powershell"
      && psScript(spec).includes("$env:OS -ne 'Windows_NT'");
    if (isProbe && this.os !== undefined) {
      return { ok: this.os === "Windows_NT", stdout: "", stderr: "" };
    }
    return { ok: true, stdout: "", stderr: "" };
  }
}

// Temporarily set (or delete, with undefined) environment variables for one test.
async function withEnv(values, body) {
  const saved = {};
  for (const [key, value] of Object.entries(values)) {
    saved[key] = process.env[key];
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
  try {
    return await body();
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  }
}

// init.js needs Rune host modules. Stub only those two imports and capture the deps handed to view.new so the private
// botsRoot/prepareFolder flow can be driven through startChat with no App service.
function loadInitDeps(ctx) {
  let deps;
  const stubs = {
    "@opencode/plugin": { defineWindow: (fn) => fn },
    "./view": { new: (nextDeps) => { deps = nextDeps; return {}; } },
  };
  const originalLoad = Module._load;
  const hadTask = Object.prototype.hasOwnProperty.call(globalThis, "task");
  const savedTask = globalThis.task;
  Module._load = function (request, parent, isMain) {
    if (parent && parent.filename === INIT && Object.prototype.hasOwnProperty.call(stubs, request)) {
      return stubs[request];
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  // Background file rewrites must not add process calls to this test's spec list.
  globalThis.task = { spawn() {}, wait: async () => {} };
  try {
    for (const file of [AGENTFILE, WORKSPACE, INIT]) {
      delete require.cache[require.resolve(file)];
    }
    require(INIT)(ctx);
  } finally {
    Module._load = originalLoad;
    delete require.cache[require.resolve(INIT)];
    if (hadTask) {
      globalThis.task = savedTask;
    } else {
      delete globalThis.task;
    }
  }
  return deps;
}

function fakeContext(state, processService) {
  const signal = () => ({ Fire() {}, Version: () => 0 });
  const services = {
    Store: {
      Value: (key, fallback) => ({
        Get: () => (Object.prototype.hasOwnProperty.call(state, key) ? state[key] : fallback),
        Set: (value) => { state[key] = value; },
      }),
    },
    I18n: { T: (key) => key },
    Process: processService,
    Server: {
      EncodeUri: (value) => encodeURIComponent(value),
      RequestAsync: async () => ({ ok: false, error: "stop" }),
      Resource: () => ({ status: "error", error: "stop" }),
    },
  };
  return {
    GetService: (name) => {
      if (name === "App") {
        throw new Error("no App service");
      }
      if (services[name] !== undefined) {
        return services[name];
      }
      return new Proxy({}, { get: () => () => undefined });
    },
    CreateSignal: signal,
    Disposing: { Connect() {} },
    FocusChanged: { Connect() {} },
    contract: "1.15",
    id: "bots",
    AddSlot() {}, AddPanel() {}, AddDialog() {}, AddSettingsPage() {}, AddCommand() {}, AddMenuItem() {},
  };
}

function sectionBetween(code, startText, endText) {
  const start = code.indexOf(startText);
  assert.ok(start >= 0, startText + " must be present");
  const end = code.indexOf(endText, start);
  assert.ok(end >= 0, endText + " must follow " + startText);
  return code.slice(start, end);
}

const tests = [];
function test(name, body) {
  tests.push([name, body]);
}

test("platform defaults to linux when powershell is unavailable", async () => {
  const F = freshAgentFile();
  const fake = new FakeProcess({ powershell: { ok: false, stderr: "not found" } });
  assert.equal(await F.platform(fake), "linux");
  assert.equal(fake.specs[0].program, "powershell"); // PowerShell-first, even on Linux
  assert.deepEqual(fake.specs[0].args, [
    "-NoProfile", "-NonInteractive", "-EncodedCommand",
    Buffer.from("exit [int]($env:OS -ne 'Windows_NT')", "utf16le").toString("base64"),
  ]);
  assert.equal(fake.specs[0].timeout, 20);
  assert.equal(await F.platform(fake), "linux");
  assert.equal(fake.specs.length, 1); // probed once, then cached
});

test("a running powershell on a non-Windows OS is classified as linux", async () => {
  const F = freshAgentFile();
  const fake = new FakeProcess({}, { os: "Linux" });
  assert.equal(await F.platform(fake), "linux");
  assert.equal(fake.specs.length, 1);
  assert.equal(fake.specs[0].program, "powershell");
  assert.ok(psScript(fake.specs[0]).includes("$env:OS -ne 'Windows_NT'"));
});

test("the powershell probe still selects windows on Windows_NT", async () => {
  const F = freshAgentFile();
  const fake = new FakeProcess({}, { os: "Windows_NT" });
  assert.equal(await F.platform(fake), "windows");
  assert.equal(fake.specs[0].program, "powershell");
});

test("setPlatform(\"windows\") pins the PowerShell backend", async () => {
  const F = freshAgentFile();
  F.setPlatform("windows");
  const fake = new FakeProcess();
  await F.write(fake, { agentId: "alpha", owned: false }, false);
  assert.ok(fake.specs.length > 0);
  assert.ok(fake.specs.every((spec) => spec.program === "powershell"));
  F.setPlatform("darwin"); // unknown values are ignored
  assert.equal(await F.platform(fake), "windows");
});

test("remote mode writes bot files over HTTP instead of spawning", async () => {
  const F = freshAgentFile();
  const calls = [];
  F.setHttp({
    FetchAsync: async (spec) => {
      calls.push(spec);
      return {
        ok: true, status: 200,
        json: { ok: true, home: "/home/tester", configDir: "/home/tester/.config/opencode", defaultRoot: "/home/tester/OpenCode Bots", platform: "linux" },
      };
    },
  });
  F.setRemote({ url: "http://127.0.0.1:8789/", token: "tok" });
  const fake = new FakeProcess();
  const err = await F.write(fake, { agentId: "alpha", owned: false, memories: [], archive: [] }, false);
  assert.equal(err, undefined);
  assert.equal(fake.specs.length, 0); // nothing spawned locally
  assert.deepEqual(calls.map((c) => c.url), ["http://127.0.0.1:8789/health", "http://127.0.0.1:8789/write-pack"]);
  assert.equal(calls[1].headers["x-bots-token"], "tok");
  assert.equal(calls[1].json.botId, "alpha");
  F.setRemote(null);
});

test("configDir honors XDG_CONFIG_HOME", async () => {
  const F = freshAgentFile();
  F.setPlatform("linux");
  await withEnv({ XDG_CONFIG_HOME: "/tmp/xdg" }, async () => {
    const fake = new FakeProcess();
    assert.equal(await F.configDir(fake), "/tmp/xdg/opencode");
  });
});

test("configDir falls back to $HOME/.config", async () => {
  const F = freshAgentFile();
  F.setPlatform("linux");
  await withEnv({ XDG_CONFIG_HOME: undefined, HOME: "/home/tester" }, async () => {
    const fake = new FakeProcess();
    assert.equal(await F.configDir(fake), "/home/tester/.config/opencode");
  });
});

const tempDirs = [];
function sandbox() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "rune-bots-platform-"));
  tempDirs.push(root);
  const config = path.join(root, "config");
  return { root, config, opencode: path.join(config, "opencode") };
}

function makeBot(overrides = {}) {
  return {
    id: "bot-alpha",
    agentId: "alpha",
    name: "Alpha",
    description: "Test bot",
    avatarId: "cat",
    color: "#ffffff",
    owned: true,
    instructions: "Be helpful.",
    memories: [],
    archive: [],
    openWork: [],
    skills: [],
    canTalk: true,
    permission: "ask",
    skillsMode: "all",
    createdAt: 0,
    ...overrides,
  };
}

test("the POSIX display fallback is never passed as CONFIG_DIR", async () => {
  const F = freshAgentFile();
  F.setPlatform("linux");
  F.configDir = async () => "~/.config/opencode"; // only the display string is available
  const fake = new FakeProcess();
  assert.equal(await F.write(fake, makeBot(), false), "no config folder");
  assert.equal(await F.remove(fake, "alpha"), "no config folder");
  assert.equal(fake.specs.some((spec) => spec.args && spec.args[1] && spec.args[1].includes("CONFIG_DIR")), false);
});

test("writes memory and agent file on linux", async () => {
  const F = freshAgentFile();
  F.setPlatform("linux");
  const sb = sandbox();
  const bot = makeBot();
  await withEnv({ XDG_CONFIG_HOME: sb.config, HOME: sb.config }, async () => {
    const fake = new FakeProcess();
    assert.equal(await F.write(fake, bot, true), undefined);
    const agent = path.join(sb.opencode, "agents", "alpha.md");
    const memory = path.join(sb.opencode, "bots", "alpha", "MEMORY.md");
    const archive = path.join(sb.opencode, "bots", "alpha", "archive.md");
    assert.equal(fs.readFileSync(agent, "utf8"), Model.agentMarkdown(bot, F.memoryDir(fake, "alpha"), true));
    assert.equal(fs.readFileSync(memory, "utf8"), Model.memoryMarkdown(bot));
    assert.equal(fs.readFileSync(archive, "utf8"), Model.archiveMarkdown(bot));
  });
});

test("rejects symlinked bot directory", async () => {
  const F = freshAgentFile();
  F.setPlatform("linux");
  const sb = sandbox();
  const outside = path.join(sb.root, "outside");
  fs.mkdirSync(outside, { recursive: true });
  await withEnv({ XDG_CONFIG_HOME: sb.config, HOME: sb.config }, async () => {
    const fake = new FakeProcess();
    assert.equal(await F.write(fake, makeBot(), false), undefined);
    const dir = path.join(sb.opencode, "bots", "alpha");
    fs.rmSync(dir, { recursive: true, force: true });
    fs.symlinkSync(outside, dir, "dir");
    const moved = makeBot({ memories: [{ id: "m1", text: "escaped", origin: "manual", essential: true, at: 0 }] });
    const err = await F.write(fake, moved, false);
    assert.ok(typeof err === "string" && err.length > 0, "write must fail on a symlinked bot directory");
    assert.equal(fs.existsSync(path.join(outside, "MEMORY.md")), false);
    assert.equal(fs.existsSync(path.join(outside, "topics")), false);
  });
});

test("accepts a dotted agent id on linux", async () => {
  const F = freshAgentFile();
  F.setPlatform("linux");
  const sb = sandbox();
  const agentId = "alpha..beta"; // valid: letters, digits, "_", "." and "-", starting with a letter
  await withEnv({ XDG_CONFIG_HOME: sb.config, HOME: sb.config }, async () => {
    const fake = new FakeProcess();
    assert.equal(await F.write(fake, makeBot({ agentId }), true), undefined);
    const agent = path.join(sb.opencode, "agents", agentId + ".md");
    const memory = path.join(sb.opencode, "bots", agentId, "MEMORY.md");
    assert.ok(fs.existsSync(agent));
    assert.ok(fs.existsSync(memory));
    assert.equal(await F.remove(fake, agentId), undefined);
    assert.equal(fs.existsSync(agent), false);
    assert.equal(fs.existsSync(memory), false);
  });
});

test("rejects symlinked agents directory on remove", async () => {
  const F = freshAgentFile();
  F.setPlatform("linux");
  const sb = sandbox();
  const outside = path.join(sb.root, "outside-agents");
  await withEnv({ XDG_CONFIG_HOME: sb.config, HOME: sb.config }, async () => {
    const fake = new FakeProcess();
    assert.equal(await F.write(fake, makeBot(), false), undefined);
    const agents = path.join(sb.opencode, "agents");
    fs.mkdirSync(outside, { recursive: true });
    const decoy = path.join(outside, "alpha.md");
    fs.writeFileSync(decoy, "must survive");
    fs.rmSync(agents, { recursive: true, force: true });
    fs.symlinkSync(outside, agents, "dir");
    const err = await F.remove(fake, "alpha");
    assert.ok(typeof err === "string" && err.includes("reparse point"), "remove must reject a symlinked agents directory");
    assert.equal(fs.readFileSync(decoy, "utf8"), "must survive");
  });
});
test("rejects traversal id", async () => {
  const F = freshAgentFile();
  F.setPlatform("linux");
  const fake = new FakeProcess();
  assert.equal(await F.remove(fake, "../evil"), "invalid agent id");
  assert.equal(fake.specs.length, 0);
});

test("round-trips unicode memory", async () => {
  const F = freshAgentFile();
  F.setPlatform("linux");
  const sb = sandbox();
  const text = "café\t—\nline";
  const memoryDoc = (topic) => ({ id: "m1", text, topic, origin: "manual", essential: true, at: 0 });
  await withEnv({ XDG_CONFIG_HOME: sb.config, HOME: sb.config }, async () => {
    const fake = new FakeProcess();
    assert.equal(await F.write(fake, makeBot({ memories: [memoryDoc("old")] }), false), undefined);
    const bot = makeBot({ memories: [memoryDoc("editor")] });
    assert.equal(await F.write(fake, bot, false), undefined);
    const dir = path.join(sb.opencode, "bots", "alpha");
    const expected = Buffer.from(Model.memoryMarkdown(bot), "utf8");
    assert.equal(Buffer.compare(fs.readFileSync(path.join(dir, "MEMORY.md")), expected), 0);
    assert.ok(fs.readFileSync(path.join(dir, "MEMORY.md"), "utf8").includes(text));
    const topicFile = path.join(dir, "topics", "editor.md");
    assert.equal(fs.readFileSync(topicFile, "utf8"), Model.topicMarkdown(memoryDoc("editor")));
    assert.equal(fs.existsSync(path.join(dir, "topics", "old.md")), false); // rewritten, not appended
  });
});

test("malformed payload leaves existing topic files intact", async () => {
  const F = freshAgentFile();
  F.setPlatform("linux");
  const sb = sandbox();
  const memory = { id: "m1", text: "keep me", topic: "editor", origin: "manual", essential: true, at: 0 };
  const bot = makeBot({ memories: [memory] });
  const realWritePack = Model.writePack;
  await withEnv({ XDG_CONFIG_HOME: sb.config, HOME: sb.config }, async () => {
    const fake = new FakeProcess();
    assert.equal(await F.write(fake, bot, false), undefined);
    const dir = path.join(sb.opencode, "bots", "alpha");
    const topicFile = path.join(dir, "topics", "editor.md");
    const before = fs.readFileSync(topicFile, "utf8");
    try {
      // Model.writePack always includes ARCHIVE; drop it to simulate a truncated payload.
      Model.writePack = () => "MEM\t" + Model.base64("replacement memory");
      const err = await F.write(fake, bot, false);
      assert.ok(typeof err === "string" && err.includes("missing memory payload"), "write must reject a truncated payload");
    } finally {
      Model.writePack = realWritePack;
    }
    assert.equal(fs.readFileSync(topicFile, "utf8"), before);
    assert.equal(fs.readFileSync(path.join(dir, "MEMORY.md"), "utf8"), Model.memoryMarkdown(bot));
  });
});
test("removes only the bot's files", async () => {
  const F = freshAgentFile();
  F.setPlatform("linux");
  const sb = sandbox();
  const alpha = makeBot();
  const beta = makeBot({ id: "bot-beta", agentId: "beta", name: "Beta" });
  await withEnv({ XDG_CONFIG_HOME: sb.config, HOME: sb.config }, async () => {
    const fake = new FakeProcess();
    assert.equal(await F.write(fake, alpha, true), undefined);
    assert.equal(await F.write(fake, beta, true), undefined);
    const agentA = path.join(sb.opencode, "agents", "alpha.md");
    const agentB = path.join(sb.opencode, "agents", "beta.md");
    const memoryA = path.join(sb.opencode, "bots", "alpha", "MEMORY.md");
    const memoryB = path.join(sb.opencode, "bots", "beta", "MEMORY.md");
    assert.equal(await F.remove(fake, "alpha"), undefined);
    assert.equal(fs.existsSync(agentA), false);
    assert.equal(fs.existsSync(memoryA), false);
    assert.equal(fs.existsSync(agentB), true);
    assert.equal(fs.existsSync(memoryB), true);
  });
});


// Pull a script constant back out of a source file by concatenating its quoted continuation lines. JS uses `+` and
// Luau uses `..`, but both use the same double-quoted literal syntax, so the assembled text can be compared exactly.
function scriptLiteral(code, name) {
  const lines = code.split("\n");
  const declaration = new RegExp("(?:const|local)\\s+" + name + "\\s*=\\s*(.*)");
  const start = lines.findIndex((line) => declaration.test(line));
  assert.ok(start >= 0, name + " must be declared");
  let text = lines[start].match(declaration)[1].trim().replace(/;$/, "");
  for (let i = start + 1; i < lines.length; i += 1) {
    const match = lines[i].trim().match(/^(?:\+|\.\.)\s+("(?:[^"\\]|\\.)*")\s*;?$/);
    if (match === null) {
      break;
    }
    text += match[1];
  }
  return text;
}

test("both backends expose the same platform API and POSIX scripts", () => {
  for (const file of [AGENTFILE, AGENTFILE_LUAU]) {
    const code = fs.readFileSync(file, "utf8");
    for (const token of [
      "setPlatform", "configDir", "POSIX_GUARD", "POSIX_WRITE", "POSIX_WRITE_AGENT", "POSIX_REMOVE",
      "POSIX_HOME", "POSIX_CONFIG", "XDG_CONFIG_HOME", "[ -L ", "base64 -d",
    ]) {
      assert.ok(code.includes(token), file + " must contain " + token);
    }
    assert.ok(/function\s+F\.setPlatform|F\.setPlatform\s*=/.test(code), file + " must export F.setPlatform");
    assert.ok(/function\s+F\.configDir|F\.configDir\s*=/.test(code), file + " must export F.configDir");
    assert.ok(/program\s*[:=]\s*["']sh["']/.test(code), file + " must dispatch to sh on POSIX");
  }
});

test("PowerShell script calls live inside a windows branch in both backends", () => {
  for (const file of [AGENTFILE, AGENTFILE_LUAU]) {
    const lines = fs.readFileSync(file, "utf8").split("\n");
    lines.forEach((line, index) => {
      if (!/program\s*[:=]\s*["']powershell["']/.test(line)) {
        return;
      }
      const around = lines.slice(Math.max(0, index - 8), index + 2).join("\n");
      assert.ok(/windows/i.test(around), file + ": PowerShell call on line " + (index + 1) + " is outside a windows branch");
    });
  }
});

test("POSIX scripts are identical in the JavaScript and Luau backends", () => {
  const js = fs.readFileSync(AGENTFILE, "utf8");
  const luau = fs.readFileSync(AGENTFILE_LUAU, "utf8");
  for (const name of ["POSIX_HOME", "POSIX_CONFIG", "POSIX_GUARD", "POSIX_WRITE", "POSIX_WRITE_AGENT", "POSIX_REMOVE"]) {
    assert.equal(scriptLiteral(luau, name), scriptLiteral(js, name), name + " must match the JavaScript script");
  }
});

// --- Workspace path helpers (Task 3) ---

test("workspace.setPlatform delegates to agentfile platform", async () => {
  const { F, W } = freshPair();
  W.setPlatform("linux");
  const fake = new FakeProcess();
  assert.equal(await F.platform(fake), "linux");
  assert.equal(fake.specs.length, 0); // the delegation selected the platform, so no probe runs
});

test("same is case-sensitive on linux", async () => {
  const { W } = freshPair();
  W.setPlatform("linux");
  assert.equal(W.same("/home/A/Bots", "/home/a/bots"), false);
  assert.equal(W.same("/home/u/bots", "/home/u/bots/"), true);
  W.setPlatform("windows");
  assert.equal(W.same("C:\\Users\\A\\Bots", "c:/users/a/bots/"), true);
});

test("isAbsolute recognizes POSIX paths", async () => {
  const { W } = freshPair();
  W.setPlatform("linux");
  assert.equal(W.isAbsolute("/home/u/bots"), true);
  assert.equal(W.isAbsolute("~/bots"), false);
  assert.equal(W.isAbsolute("C:\\bots"), false);
  W.setPlatform("windows");
  assert.equal(W.isAbsolute("C:\\bots"), true);
  assert.equal(W.isAbsolute("\\\\server\\share"), true);
});

test("join uses a forward slash on linux", async () => {
  const { W } = freshPair();
  W.setPlatform("linux");
  assert.equal(W.join("/home/u", "bots"), "/home/u/bots");
  assert.equal(W.join("/home/u/", "bots"), "/home/u/bots");
  W.setPlatform("windows");
  assert.equal(W.join("C:\\home\\u", "bots"), "C:\\home\\u\\bots");
  assert.equal(W.join("C:\\home\\u/", "bots"), "C:\\home\\u/bots");
});

test("defaultRoot on linux", async () => {
  const { W } = freshPair();
  W.setPlatform("linux");
  await withEnv({ HOME: "/home/tester", XDG_CONFIG_HOME: "/tmp/xdg" }, async () => {
    const fake = new FakeProcess();
    assert.equal(await W.defaultRoot(fake), "/home/tester/OpenCode Bots");
  });
});

test("ensure creates the directory on linux", async () => {
  const { W } = freshPair();
  W.setPlatform("linux");
  const sb = sandbox();
  const target = path.join(sb.root, "bots", "nested");
  const fake = new FakeProcess();
  assert.equal(await W.ensure(fake, target), undefined);
  assert.equal(fs.existsSync(target), true);
  assert.ok(fake.specs.every((spec) => spec.program === "sh"));
  assert.deepEqual(fake.specs[0].args, ["-c", 'mkdir -p "$BOT_DIR"']);
  assert.equal(fake.specs[0].env.BOT_DIR, target);
});

test("ensure keeps the PowerShell backend on windows", async () => {
  const { W } = freshPair();
  W.setPlatform("windows");
  const fake = new FakeProcess();
  assert.equal(await W.ensure(fake, "C:\\Bots"), undefined);
  assert.equal(fake.specs[0].program, "powershell");
  assert.ok(psScript(fake.specs[0]).includes("New-Item"));
});

test("saved POSIX root works with no App service before any async refresh", async () => {
  const sb = sandbox();
  const saved = path.join(sb.root, "OpenCode Bots");
  const fake = new FakeProcess({}, { os: "Linux" }); // PowerShell exists, but $env:OS is not Windows_NT
  const deps = loadInitDeps(fakeContext({ prefs: { botsRoot: saved }, bots: {} }, fake));
  await deps.startChat({ agentId: "alpha", name: "Alpha" });

  assert.equal(fake.specs[0].program, "powershell"); // probe still first, and classified linux
  assert.ok(psScript(fake.specs[0]).includes("$env:OS -ne 'Windows_NT'"));
  const mkdir = fake.specs.filter((spec) => spec.program === "sh" && spec.args[1] === 'mkdir -p "$BOT_DIR"');
  assert.ok(mkdir.length > 0, "the saved POSIX root must reach ensure, not workspace.badRoot");
  assert.equal(mkdir[0].env.BOT_DIR, saved + "/alpha"); // join used "/", not "\\"

  for (const [file, sections] of [
    [INIT, [["async function botsRoot()", "async function prepareFolder("], ["async function prepareFolder(", "function fail("]]],
    [INIT_LUAU, [["local function botsRoot", "local function prepareFolder"], ["local function prepareFolder", "function startChat"]]],
  ]) {
    const code = fs.readFileSync(file, "utf8");
    for (const [start, end] of sections) {
      const body = sectionBetween(code, start, end);
      const sync = body.search(/Workspace\.(trim|isAbsolute|join|same)\(/);
      assert.ok(sync >= 0, file + " " + start + " must use synchronous workspace helpers");
      assert.ok(body.indexOf("AgentFile.platform") >= 0 && body.indexOf("AgentFile.platform") < sync,
        file + " " + start + " must resolve the platform before the sync helpers");
      assert.ok(body.indexOf("Workspace.setPlatform(") >= 0 && body.indexOf("Workspace.setPlatform(") < sync,
        file + " " + start + " must pin Workspace before the sync helpers");
    }
  }
});

test("trim only strips the platform separator", async () => {
  const { W } = freshPair();
  W.setPlatform("linux");
  assert.equal(W.trim(" /home/u/bots/ "), "/home/u/bots");
  assert.equal(W.trim(" /home/u\\bots "), "/home/u\\bots");
  W.setPlatform("windows");
  assert.equal(W.trim(" C:\\home\\u\\ "), "C:\\home\\u");
});

test("workspace path helpers are mirrored in JavaScript and Luau", () => {
  for (const file of [WORKSPACE, WORKSPACE_LUAU]) {
    const code = fs.readFileSync(file, "utf8");
    for (const token of ["setPlatform", "AgentFile.platform", "AgentFile.home", "ENSURE_POSIX", "BOT_DIR", "mkdir -p"]) {
      assert.ok(code.includes(token), file + " must contain " + token);
    }
    assert.ok(/function\s+W\.setPlatform|W\.setPlatform\s*=/.test(code), file + " must export W.setPlatform");
    assert.ok(/program\s*[:=]\s*["']sh["']/.test(code), file + " must dispatch to sh on POSIX");
  }
  const js = fs.readFileSync(WORKSPACE, "utf8");
  const luau = fs.readFileSync(WORKSPACE_LUAU, "utf8");
  assert.equal(scriptLiteral(luau, "ENSURE_POSIX"), scriptLiteral(js, "ENSURE_POSIX"));
});

// --- Startup wiring and manifest (Task 4) ---

test("startup pins both backends from the App platform in both trees", () => {
  for (const file of [INIT, INIT_LUAU]) {
    const code = fs.readFileSync(file, "utf8");
    assert.ok(code.includes('GetService("App")'), file + " must read the App service");
    assert.ok(/\.Platform\b/.test(code), file + " must read App.Platform");
    assert.ok(/AgentFile\.setPlatform\s*\(/.test(code), file + " must call AgentFile.setPlatform");
    // Workspace caches its own platform for its synchronous path helpers, so both must be set at startup.
    assert.ok(/Workspace\.setPlatform\s*\(/.test(code), file + " must call Workspace.setPlatform");
  }
});

test("manifest declares Windows and Linux only", () => {
  const toml = fs.readFileSync(PLUGIN_TOML, "utf8");
  assert.ok(toml.includes('os = ["windows", "linux"]'), "plugin.toml must declare os = [\"windows\", \"linux\"]");
  assert.ok(!toml.includes("macos"), "plugin.toml must not declare macOS");
});

async function main() {
  let failed = 0;
  try {
    for (const [name, body] of tests) {
      try {
        await body();
        console.log("PASS " + name);
      } catch (error) {
        failed += 1;
        console.error("FAIL " + name + "\n  " + ((error && error.stack) || error));
      }
    }
  } finally {
    for (const dir of tempDirs) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
  console.log((tests.length - failed) + "/" + tests.length + " passed");
  if (failed > 0) {
    process.exitCode = 1;
  }
}

main();
