// node --test bots/test/agentfile.test.js
// The scripts really run: PowerShell on Windows, sh where there is one (Git's on Windows). Everything is written in a
// temporary folder that stands in for the user's home.
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const Model = require("../model");
const FILE = require.resolve("../agentfile");

const gitSh = "C:\\Program Files\\Git\\usr\\bin\\sh.exe";
const sh = process.platform !== "win32" ? "sh" : fs.existsSync(gitSh) ? gitSh : null;
const noPowershell = process.platform === "win32" ? false : "PowerShell scripts are for Windows";

const roots = [];
after(() => roots.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

function fresh(platform) {
  delete require.cache[FILE];
  const F = require(FILE);
  F.setPlatform(platform);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "bots-agentfile-"));
  roots.push(home);
  const specs = [];
  const service = {
    async RunAsync(spec) {
      specs.push(spec);
      const env = { ...process.env, USERPROFILE: home, HOME: home.replace(/\\/g, "/"), ...spec.env };
      delete env.XDG_CONFIG_HOME;
      if (spec.program === "sh" && process.platform === "win32") env.PATH = path.dirname(sh) + ";" + env.PATH;
      const out = spawnSync(spec.program === "sh" ? sh : spec.program, spec.args, { env, input: spec.stdin ?? "", encoding: "utf8" });
      return { ok: out.status === 0, stdout: out.stdout ?? "", stderr: out.stderr ?? String(out.error) };
    },
  };
  const base = path.join(home, ".config", "opencode");
  return { F, home, base, specs, service, dir: path.join(base, "bots", "alpha"), agent: path.join(base, "agents", "alpha.md") };
}

const memory = (id, topic, text) => ({ id, topic, text, origin: "manual", essential: true, at: 0 });
const bot = (more = {}) => ({
  id: "bot-alpha", agentId: "alpha", name: "Álpha ñ", description: "Test", avatarId: "cat", color: "#ffffff", owned: true,
  instructions: "Sé útil. 日本 🐈", memories: [memory("m1", "editor", "café")], archive: [], openWork: [], skills: [],
  canTalk: true, permission: "ask", skillsMode: "all", createdAt: 0, ...more,
});
const files = (dir) => fs.readdirSync(dir, { recursive: true }).map(String).sort();

for (const [platform, skip] of [["windows", noPowershell], ["linux", sh ? false : "no sh here"], ["macos", sh ? false : "no sh here"]]) {
  test(platform + ": a save writes memory and agent file in one process", { skip }, async () => {
    const { F, base, dir, agent, specs, service } = fresh(platform);
    await F.home(service);
    specs.length = 0;
    assert.equal(await F.write(service, bot(), true), undefined);
    assert.equal(specs.filter((s) => s.stdin != null).length, 1);
    assert.equal(fs.readFileSync(path.join(dir, "MEMORY.md"), "utf8"), Model.memoryMarkdown(bot()));
    assert.equal(fs.readFileSync(path.join(dir, "archive.md"), "utf8"), Model.archiveMarkdown(bot()));
    assert.ok(fs.readFileSync(agent, "utf8").includes("Sé útil. 日本 🐈"));
    assert.deepEqual(files(base).filter((name) => name.includes(".tmp-")), []);
  });

  test(platform + ": a file that did not change is left alone and topics that are gone are deleted", { skip }, async () => {
    const { F, dir, agent, service } = fresh(platform);
    const same = () => bot({ memories: [memory("m2", "editor", "y")] });
    assert.equal(await F.write(service, same(), true), undefined);
    const past = new Date(2020, 1, 1);
    const topic = path.join(dir, "topics", "editor.md");
    const stale = path.join(dir, "topics", "old.md");
    fs.writeFileSync(stale, "stale");
    for (const file of [agent, topic]) fs.utimesSync(file, past, past);
    assert.equal(await F.write(service, same(), true), undefined);
    assert.deepEqual(fs.readdirSync(path.join(dir, "topics")), ["editor.md"]);
    assert.equal(fs.statSync(topic).mtimeMs, past.getTime());
    assert.equal(fs.statSync(agent).mtimeMs, past.getTime());
  });

  test(platform + ": a topic that cannot be written does not cost the others", { skip }, async () => {
    const { F, dir, service } = fresh(platform);
    assert.equal(await F.write(service, bot({ memories: [memory("m1", "keep", "precious")] }), true), undefined);
    fs.mkdirSync(path.join(dir, "topics", "blocked.md", "x"), { recursive: true }); // a folder where the file should go
    const pack = Model.writePack;
    try {
      const real = pack(bot({ memories: [] }));
      Model.writePack = () => real + "\nTOPIC\tblocked.md\t*not base64*";
      const err = await F.write(service, bot(), true);
      assert.ok(typeof err === "string" && err !== "");
    } finally {
      Model.writePack = pack;
    }
    assert.ok(fs.readFileSync(path.join(dir, "topics", "keep.md"), "utf8").includes("precious"));
  });

  test(platform + ": an agent file that is too large still saves the memory", { skip }, async () => {
    const { F, dir, agent, service } = fresh(platform);
    assert.equal(await F.write(service, bot({ instructions: "ñ".repeat(300000) }), true), "agent prompt is too large");
    assert.ok(fs.existsSync(path.join(dir, "MEMORY.md")));
    assert.equal(fs.existsSync(agent), false);
  });

  test(platform + ": knowledge, skills and removal", { skip }, async () => {
    const { F, base, dir, agent, service } = fresh(platform);
    assert.equal(await F.write(service, bot(), true), undefined);
    const docs = [{ name: "notes.md", content: "añadido 🐈", summary: "añadido", size: 1, addedAt: 0 }, { name: "empty.md", content: "", summary: "", size: 0, addedAt: 0 }];
    assert.equal(await F.writeKnowledgeDocs(service, "alpha", docs, docs), undefined);
    assert.equal(fs.readFileSync(path.join(dir, "knowledge", "notes.md"), "utf8"), "añadido 🐈");
    assert.equal(fs.readFileSync(path.join(dir, "knowledge", "empty.md"), "utf8"), "");
    assert.equal(await F.removeKnowledgeDoc(service, "alpha", "notes.md", []), undefined);
    assert.deepEqual(files(path.join(dir, "knowledge")), ["empty.md", "index.md"]);
    assert.equal(await F.writeBotSkill(service, "my-skill", "habilidad"), undefined);
    assert.equal(fs.readFileSync(path.join(base, "skills", "my-skill", "SKILL.md"), "utf8"), "habilidad");
    assert.equal(await F.removeBotSkill(service, "my-skill"), undefined);
    assert.equal(fs.existsSync(path.join(base, "skills", "my-skill")), false);
    assert.equal(await F.remove(service, "alpha"), undefined);
    assert.equal(fs.existsSync(agent), false);
    assert.equal(fs.existsSync(path.join(dir, "MEMORY.md")), false);
    assert.ok(fs.existsSync(path.join(dir, "knowledge", "empty.md")), "what the user added stays");
  });

  test(platform + ": empty payloads and empty skills are written", { skip }, async () => {
    const { F, base, dir, agent, service } = fresh(platform);
    const pack = Model.writePack;
    const markdown = Model.agentMarkdown;
    const index = Model.knowledgeIndex;
    try {
      Model.writePack = () => "MEM\t\nARCHIVE\t";
      assert.equal(await F.write(service, bot(), true), undefined);
      assert.equal(fs.readFileSync(path.join(dir, "MEMORY.md"), "utf8"), "");
      assert.equal(fs.readFileSync(path.join(dir, "archive.md"), "utf8"), "");
      Model.writePack = pack;
      Model.agentMarkdown = () => "";
      assert.equal(await F.write(service, bot(), true), undefined);
      assert.equal(fs.readFileSync(agent, "utf8"), "", "an empty agent file is written, not skipped");
      Model.agentMarkdown = markdown;
      assert.equal(await F.writeBotSkill(service, "empty-skill", ""), undefined);
      assert.equal(fs.readFileSync(path.join(base, "skills", "empty-skill", "SKILL.md"), "utf8"), "");
      Model.knowledgeIndex = () => "";
      assert.equal(await F.removeKnowledgeDoc(service, "alpha", "notes.md", []), undefined);
    } finally {
      Model.writePack = pack;
      Model.agentMarkdown = markdown;
      Model.knowledgeIndex = index;
    }
  });
}

test("windows: accents survive in file names and texts, both ways", { skip: noPowershell }, async () => {
  const { F, home, service } = fresh("windows");
  const file = path.join(home, "canción ñ.md");
  fs.writeFileSync(file, "árbol — 日本 🐈");
  assert.deepEqual(await F.readTextFile(service, file), ["árbol — 日本 🐈", undefined]);
  const [docs, err] = await F.importKnowledgeFiles(service, "alpha", [file]);
  assert.equal(err, undefined);
  assert.equal(docs.length, 1);
  assert.ok(docs[0].summary.includes("árbol — 日本 🐈"));
  const [read] = await F.readKnowledgePack(service, "alpha");
  assert.equal(read[0].content, "árbol — 日本 🐈");
  assert.equal(await F.writeTextFile(service, file, "nuevo ñ"), undefined);
  assert.equal(fs.readFileSync(file, "utf8"), "nuevo ñ");
});

for (const [platform, skip] of [["linux", sh ? false : "no sh here"], ["macos", sh ? false : "no sh here"]]) {
  test(platform + ": documents and templates go in and out through the app's dialogs", { skip }, async () => {
    const { F, home, dir, service } = fresh(platform);
    const asked = [];
    const file = path.join(home, "canción ñ.md");
    fs.writeFileSync(file, "\uFEFFárbol — 日本 🐈\n");
    F.setDialogs({
      PickFileAsync: async (options) => (asked.push(options), [file]),
      SaveFileAsAsync: async (name, content) => (asked.push([name, content]), true),
    });
    assert.deepEqual(await F.pickFiles(service, { title: "t", multi: false, extensions: ["json"] }), [[file], undefined]);
    assert.deepEqual(asked[0], { title: "t", multiple: false, extensions: ["json"] });
    assert.deepEqual(await F.saveTextFile(service, "a.bot.json", "t", "{}"), [true, undefined]);
    assert.deepEqual(asked[1], ["a.bot.json", "{}"]);

    assert.deepEqual(await F.readTextFile(service, file), ["árbol — 日本 🐈\n", undefined]);
    const [docs, err] = await F.importKnowledgeFiles(service, "alpha", [file]);
    assert.equal(err, undefined);
    assert.equal(docs.length, 1);
    assert.equal(await F.writeKnowledgeDocs(service, "alpha", [{ name: "two.md", content: "dos" }], docs), undefined);
    const [read, readErr] = await F.readKnowledgePack(service, "alpha");
    assert.equal(readErr, undefined);
    assert.deepEqual(read.map((doc) => [doc.name, doc.content]).sort(), [[docs[0].name, "árbol — 日本 🐈\n"], ["two.md", "dos"]].sort());
    assert.ok(fs.existsSync(path.join(dir, "knowledge", "index.md")));
    assert.deepEqual(await F.readKnowledgePack(service, "nobody"), [[], undefined]);

    assert.equal(await F.writeTextFile(service, file, "nuevo ñ"), undefined);
    assert.equal(fs.readFileSync(file, "utf8"), "nuevo ñ");
    const [, missing] = await F.readTextFile(service, path.join(home, "none.md"));
    assert.ok(missing.includes("not a file"));
    fs.writeFileSync(file, "x".repeat(2097153));
    const [, large] = await F.readTextFile(service, file);
    assert.ok(large.includes("too large"));
  });
}

test("an app without dialogs says so instead of failing", async () => {
  const { F, service } = fresh("macos");
  const [paths, pickErr] = await F.pickFiles(service, {});
  assert.deepEqual(paths, []);
  assert.ok(pickErr.includes("no file picker"));
  assert.equal((await F.saveTextFile(service, "a", "t", "x"))[0], false);
});

test("a dialog is not ended while the user is looking at it", async () => {
  const { F } = fresh("windows");
  const specs = [];
  const service = { RunAsync: async (spec) => (specs.push(spec), { ok: true, stdout: "", stderr: "" }) };
  await F.pickFiles(service, {});
  await F.pickSaveFile(service, "a.bot.json", "t");
  assert.ok(specs.length === 2 && specs.every((spec) => spec.timeout >= 600));
});

test("remote mode: this computer's scripts keep using this computer's shell", async () => {
  const { F } = fresh("windows");
  delete require.cache[require.resolve("../workspace")];
  const W = require("../workspace");
  const specs = [];
  const service = { RunAsync: async (spec) => (specs.push(spec), { ok: true, stdout: "text", stderr: "" }) };
  F.setHttp({ FetchAsync: async () => ({ ok: true, status: 200, json: { platform: "linux", home: "/root", configDir: "/root/.config/opencode" } }) });
  F.setRemote({ url: "http://127.0.0.1:1", token: "t" });
  W.setPlatform(await F.platform(service)); // what init.js does on connecting
  assert.equal(W.join("/a", "b"), "/a/b");
  assert.equal(await F.platform(service), "linux");
  assert.equal(await F.localPlatform(service), "windows");
  assert.deepEqual(await F.readTextFile(service, "C:\\a.md"), ["text", undefined]);
  assert.equal(specs[0].program, "powershell");
});

test("a home folder that could not be read is asked for again, and nothing is written with a made-up path", async () => {
  for (const platform of ["windows", "linux"]) {
    const { F } = fresh(platform);
    let works = false;
    const packs = [];
    const service = {
      RunAsync: async (spec) => {
        if (spec.stdin != null) packs.push(spec.stdin);
        return works ? { ok: true, stdout: platform === "windows" ? "C:\\Users\\u" : "/home/u", stderr: "" } : { ok: false, error: "timeout", stdout: "", stderr: "" };
      },
    };
    await F.home(service);
    assert.equal(await F.write(service, bot(), false), "no config folder");
    assert.deepEqual(packs, []);
    works = true;
    assert.equal(await F.write(service, bot(), false), undefined);
    const agent = Buffer.from(packs[0].split("AGENT\t")[1], "base64").toString();
    assert.ok(!agent.includes("~/.config"));
    assert.ok(agent.includes(platform === "windows" ? "C:\\\\Users\\\\u" : "/home/u"));
  }
});

test("documents whose names come out equal do not replace each other", async () => {
  const { F } = fresh("windows");
  const sent = [];
  const service = {
    RunAsync: async (spec) => {
      const items = JSON.parse(spec.stdin);
      sent.push(...items.map((item) => item.name));
      return { ok: true, stderr: "", stdout: JSON.stringify(items.map((item) => ({ name: item.name, size: 1, content: "x" }))) };
    },
  };
  const [first] = await F.importKnowledgeFiles(service, "alpha", ["C:\\文档.md", "C:\\報告.md"], []);
  assert.deepEqual(first.map((doc) => [doc.name, doc.source]), [["document.md", "文档.md"], ["document-2.md", "報告.md"]]);
  const [again] = await F.importKnowledgeFiles(service, "alpha", ["D:\\報告.md"], first);
  assert.equal(again[0].name, "document-2.md", "the same document is written again");
});
