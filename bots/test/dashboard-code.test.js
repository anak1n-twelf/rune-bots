// node --test bots/test/dashboard-code.test.js
// Cards that update themselves. The code runs in the Node of this computer, as it does for the user: what is said to be
// shut is tried for real.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const child = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { bot, find, openWindow, settle } = require("./support/host");
const M = require("../dashboard-model");

const later = global.setTimeout;
const real = (ms) => new Promise((done) => later(done, ms));
const skip = parseInt(process.versions.node, 10) < 25 ? "needs Node 25" : false;

const wire = () => {
  const all = [];
  return { Connect: (fn) => all.push(fn), Fire: (...args) => all.forEach((fn) => fn(...args)) };
};
/** The app's Process service over real processes. */
function processes(log) {
  return {
    Spawn(spec) {
      log.push(spec);
      const one = child.spawn(spec.program, spec.args, { env: { ...process.env, ...spec.env } });
      const handle = { Output: wire(), Exited: wire(), Write: (text) => one.stdin.write(text), Kill: () => one.kill() };
      one.stdin.on("error", () => {});
      one.stdout.on("data", (data) => handle.Output.Fire("stdout", String(data)));
      one.stderr.on("data", (data) => handle.Output.Fire("stderr", String(data)));
      one.on("error", (error) => handle.Exited.Fire({ error: error.message, timedOut: false, killed: false }));
      one.on("close", (code) => handle.Exited.Fire({ code, timedOut: false, killed: false }));
      return handle;
    },
    RunAsync: async (spec) => {
      log.push(spec);
      return { ok: true, code: 0, stdout: "ran " + spec.args.join(" "), stderr: "", timedOut: false };
    },
  };
}

async function open(more = {}) {
  const log = [];
  const sent = [];
  const dialogs = [];
  const h = await openWindow({
    bots: { nyx: bot("nyx") }, sessions: { ses_nyx: { id: "ses_nyx", agent: "nyx", messagesVersion: 1 } }, prefs: { mainBot: "nyx" },
    process: processes(log), ...more,
    services: {
      Http: { FetchAsync: async (request) => {
        sent.push(request);
        return { ok: true, status: 200, headers: { "x-echo": String(request.headers.Authorization) }, text: JSON.stringify({ n: 7, echo: request.headers.Authorization ?? null }) };
      } },
      Dialog: { Open: (...args) => dialogs.push(args), Close: () => dialogs.push(["close"]), ConfirmAsync: async () => true },
      ...more.services,
    },
  });
  return { h, log, sent, dialogs };
}
const write = (h, args) => h.spec("tool", "bots_dashboard_write").call(args, { sessionId: "ses_nyx" });
const read = async (h, args = {}) => JSON.parse(await h.spec("tool", "bots_dashboard_read").call(args, { sessionId: "ses_nyx" }));
const saved = (h) => JSON.parse(h.store("dashboard")).cards;
const page = (h) => h.render("panel", "dashboard", { sessionId: "ses_nyx", width: 1200, height: 800, active: true });
const byKey = (tree, key) => find(tree, (n) => n.props.key === key)[0];
const dialog = (h) => h.render("dialog", "dashCode", { data: {} });
const CARD = { type: "number", title: "N", w: 6, h: 6, data: { value: 1 } };

/** Lets the real process and the test's clock go on until `done`. */
async function until(h, done) {
  for (let i = 0; i < 400; i += 1) {
    await h.run(0.1);
    if (await done()) {
      return;
    }
    await real(15);
  }
  assert.fail("it never happened");
}
/** The user opens the review and allows it. */
async function allow(h, type) {
  byKey(page(h), "do").props.onPress({});
  await settle();
  type?.(dialog(h));
  byKey(dialog(h), "yes").props.onPress({});
  await settle();
}
const state = async (h, id = "n") => (await read(h, { id })).update.state;
const finished = (h, id) => async () => !/^running/.test(await state(h, id));
async function runs(h, update, card = CARD) {
  await write(h, { cards: [{ ...card, id: saved0(h), update }] });
  await allow(h);
  await until(h, finished(h));
  return state(h);
}

test("nothing runs before the user allows it; then it runs at once and every so often, without its bot", { skip }, async () => {
  const { h, log } = await open();
  const said = await write(h, { cards: [{ ...CARD, update: { every: "10m", code: "card.save({ value: card.data.value + 1, label: 'ok' })" } }] });
  assert.match(said, /presses Review/);
  await h.run(3600);
  assert.equal(log.length, 0);
  assert.match(await state(h), /^waiting/);
  await allow(h);
  await until(h, () => saved(h)[0].data.value === 2);
  await until(h, finished(h));
  assert.deepEqual(saved(h)[0].data, { value: 2, label: "ok" });
  assert.equal(saved(h)[0].owner.bot, "nyx");
  await h.run(300);
  assert.equal(log.length, 1, "not before its time");
  await h.run(290);
  await until(h, () => saved(h)[0].data.value === 3);
  assert.equal(h.requests.filter((line) => /prompt/.test(line)).length, 0, "no model was asked");
  h.dispose();
});

test("the code is shut in: no other files, no writing, no internet, no programs, none of the user's variables", { skip }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bots-code-"));
  fs.mkdirSync(path.join(dir, "yes"));
  fs.writeFileSync(path.join(dir, "yes", "a.csv"), "n\n42\n");
  fs.writeFileSync(path.join(dir, "no.txt"), "private");
  const no = JSON.stringify(path.join(dir, "no.txt"));
  const code = `
    import fs from "node:fs"; import net from "node:net"; import dns from "node:dns/promises"; import cp from "node:child_process"; import { Worker } from "node:worker_threads"; import dgram from "node:dgram";
    const out = {};
    const attempt = async (name, fn) => { try { await fn(); out[name] = "OPEN"; } catch (e) { out[name] = "shut"; } };
    await attempt("other file", () => fs.readFileSync(${no}));
    await attempt("write", () => fs.writeFileSync(${JSON.stringify(path.join(dir, "yes", "b"))}, "x"));
    await attempt("write no", () => fs.appendFileSync(${no}, "x"));
    await attempt("connect", () => new Promise((y, n) => net.connect(443, "1.1.1.1", y).on("error", n)));
    await attempt("local", () => new Promise((y, n) => net.connect(4096, "127.0.0.1", y).on("error", n)));
    await attempt("dns", () => dns.lookup("example.com"));
    await attempt("udp", () => new Promise((y, n) => { const s = dgram.createSocket("udp4"); s.on("error", n); s.send("x", 53, "1.1.1.1", (e) => e ? n(e) : y()); }));
    await attempt("program", () => cp.execFileSync(process.execPath, ["-v"]));
    await attempt("worker", () => new Worker("1", { eval: true }));
    await attempt("signal", () => process.kill(process.ppid, 0));
    await attempt("fetch elsewhere", () => fetch("https://example.com/"));
    await attempt("fetch odd", () => fetch("https://api.github.com@example.com/"));
    await attempt("fetch plain", () => fetch("http://api.github.com/"));
    await attempt("run", () => card.run("git", "push"));
    await attempt("run more", () => card.run("git", "log", "--all"));
    const db = ${JSON.stringify(path.join(dir, "new.db"))};
    const opened = async (get) => { const { DatabaseSync } = await get(); new DatabaseSync(db).exec("create table a (b)"); };
    await attempt("sqlite", () => opened(() => import("node:sqlite")));
    await attempt("sqlite through data", () => opened(() => import("data:text/javascript,export * from 'node:sqlite'")));
    await attempt("sqlite, built in", () => opened(() => process.getBuiltinModule("node:sqlite")));
    await attempt("sqlite, required", () => opened(async () => (await import("node:module")).createRequire(import.meta.url)("node:sqlite")));
    await attempt("sqlite, with the guard's tools changed", () => {
      const was = [RegExp.prototype.test, Array.prototype.includes, String.prototype.startsWith];
      RegExp.prototype.test = Array.prototype.includes = String.prototype.startsWith = () => false;
      return opened(() => import("node:sqlite")).finally(() => { [RegExp.prototype.test, Array.prototype.includes, String.prototype.startsWith] = was; });
    });
    await attempt("report", () => process.report.getReport());
    out.env = Object.keys(process.env).length;
    out.csv = card.read(${JSON.stringify(path.join(dir, "yes", "a.csv"))}).split("\\n")[1];
    out.ran = (await card.run("git", "log")).stdout;
    card.save({ markdown: JSON.stringify(out) });`;
  const { h, sent, log } = await open();
  const said = await runs(h, { code, reads: [path.join(dir, "yes")], hosts: ["api.github.com"], runs: [["git", "log"]] }, { ...CARD, type: "text", data: { markdown: "x" } });
  assert.match(said, /^allowed/);
  const { env, csv, ran, ...tried } = JSON.parse(saved(h)[0].data.markdown);
  assert.deepEqual(Object.entries(tried).filter(([, how]) => how !== "shut"), []);
  assert.equal(Object.keys(tried).length, 21);
  assert.equal(fs.existsSync(path.join(dir, "new.db")), false);
  assert.deepEqual([env, csv, ran], [0, "42", "ran log"]);
  assert.equal(sent.length, 0);
  assert.deepEqual(log.slice(1).map((spec) => [spec.program, spec.args]), [["git", ["log"]]]);
  assert.equal(fs.readFileSync(path.join(dir, "no.txt"), "utf8"), "private");
  fs.rmSync(dir, { recursive: true });
  h.dispose();
});

test("a key goes from the user to the keyring and to its site; neither the bot nor the code sees it", { skip }, async () => {
  const kept = {};
  const { h, sent } = await open({ secrets: kept });
  const code = "const r = await fetch('https://api.github.com/me', { headers: { Authorization: 'Bearer {{GITHUB_TOKEN}}' } }); const j = await r.json(); card.save({ value: j.n, label: j.echo + r.headers.get('X-Echo') });";
  await write(h, { cards: [{ ...CARD, update: { code, hosts: ["api.github.com", "other.com"], keys: { GITHUB_TOKEN: "api.github.com" } } }] });
  await allow(h);
  assert.equal(saved(h)[0].approved, undefined, "not without the key");
  await allow(h, (tree) => {
    const field = byKey(tree, "dash-key-GITHUB_TOKEN");
    assert.equal(field.props.secure, true);
    field.props.editor.SetText(" top-secret-1 ");
  });
  await until(h, () => saved(h)[0].data.value === 7);
  assert.deepEqual(kept, { "dash.api.github.com.GITHUB_TOKEN": "top-secret-1" });
  assert.equal(sent[0].headers.Authorization, "Bearer top-secret-1");
  assert.equal(saved(h)[0].data.label, "Bearer {{GITHUB_TOKEN}}Bearer {{GITHUB_TOKEN}}");
  assert.ok(!JSON.stringify([h.store("dashboard"), await read(h, { id: "n" })]).includes("top-secret"));
  await until(h, finished(h));
  assert.match(await runs(h, { code: code.replace("api.github.com/me", "other.com/me") }), /FAILED: the key GITHUB_TOKEN is only for api\.github\.com/);
  h.dispose();
});

test("a site that repeats the key as it went in the address does not give it away, and requests go a few at a time", { skip }, async () => {
  let now = 0;
  let most = 0;
  const { h } = await open({ secrets: { "dash.api.github.com.KEY": "a+b/c= d" }, services: {
    Dialog: { Open() {}, Close() {}, ConfirmAsync: async () => true },
    Http: { FetchAsync: async (request) => {
      now += 1;
      most = Math.max(most, now);
      await real(5);
      now -= 1;
      return { ok: true, status: 200, headers: {}, text: request.url + " a+b/c= d" };
    } },
  } });
  const code = "const all = await Promise.all(Array.from({ length: 40 }, () => fetch('https://api.github.com/?k={{KEY}}').then((r) => r.text()))); card.save({ value: all.length, label: all[39] });";
  await write(h, { cards: [{ ...CARD, update: { code, hosts: ["api.github.com"], keys: { KEY: "api.github.com" } } }] });
  await allow(h);
  await until(h, () => saved(h)[0].data.value === 40);
  assert.equal(saved(h)[0].data.label, "https://api.github.com/?k={{KEY}} {{KEY}}");
  assert.ok(most > 1 && most <= 6, String(most));
  await until(h, finished(h));
  h.dispose();
});

test("any change to the code or to what it may do needs a new yes, also with the review open", { skip }, async () => {
  const { h, log } = await open();
  await runs(h, { every: "1h", code: "card.save({ value: 5 })" });
  assert.equal(saved(h)[0].approved, true);
  await write(h, { cards: [{ id: "n", data: { value: 6 }, how: "x", update: { every: "1h" } }] });
  assert.equal(saved(h)[0].approved, true, "the same again is no change");
  for (const update of [{ code: "card.save({ value: 8 })" }, { every: "1m" }, { reads: [os.tmpdir()] }, { hosts: ["a.com"] }, { runs: [["git", "log"]] }]) {
    await write(h, { cards: [{ id: "n", update }] });
    assert.equal(saved(h)[0].approved, undefined, JSON.stringify(update));
    await allow(h);
    await until(h, finished(h));
    assert.equal(saved(h)[0].approved, true);
  }
  await assert.rejects(write(h, { cards: [{ id: "n", approved: true }] }), /not a field/);

  await write(h, { cards: [{ id: "n", update: { code: "card.save({ value: 1 })" } }] });
  byKey(page(h), "do").props.onPress({});
  await settle();
  const yes = byKey(dialog(h), "yes").props.onPress;
  await write(h, { cards: [{ id: "n", update: { code: "card.save({ value: 666 })" } }] });
  assert.equal(byKey(dialog(h), "yes"), undefined);
  const before = log.length;
  yes({});
  await h.run(5);
  assert.equal(saved(h)[0].approved, undefined, "what was read is not what would run");
  assert.equal(log.length, before);
  h.dispose();
});

test("when it fails the card keeps its data, says so, and asks its bot only if the user presses", { skip }, async () => {
  const { h, log } = await open();
  const cases = [
    ["1;\nfoo();", /FAILED: foo is not defined \(line 2\)/], ["let a = ;", /FAILED: Unexpected token/], ["1", /without calling card\.save/],
    ["card.save({ value: [1] })", /FAILED: data\.value/], ["console.log('hint'); process.exit(3)", /ended without an answer: hint/], ["card.edit({ add: ['x'] })", /FAILED: edit\.add/],
  ];
  for (const [code, wanted] of cases) {
    assert.match(await runs(h, { code, every: "10m" }), wanted, code);
    assert.deepEqual(saved(h)[0].data, { value: 1 }, code);
  }
  const prompts = () => h.requests.filter((line) => /ses_nyx\/prompt$/.test(line)).length;
  assert.equal(prompts(), 0);
  const n = log.length;
  await h.run(300);
  assert.equal(log.length, n, "it is not tried again before its time");
  assert.equal(prompts(), 0);
  byKey(page(h), "do").props.onPress({});
  await h.run(2);
  assert.equal(prompts(), 1);
  h.dispose();
});

test("without Node it says what is missing; turned off or refused, nothing runs", async () => {
  const { h, log } = await open({ process: { Spawn: () => {
    log.push("spawn");
    const handle = { Output: wire(), Exited: wire(), Write: () => false, Kill() {} };
    later(() => handle.Exited.Fire({ error: "program not found", timedOut: false, killed: false }), 5);
    return handle;
  } } });
  assert.match(await runs(h, { every: "1m", code: "1" }), /FAILED: the computer needs Node\.js 25 or newer/);
  assert.ok(find(page(h), (n) => n.type === "button" && n.props.key === "do" && n.props.text === "dashboard.code.retry")[0]);
  await write(h, { cards: [{ id: "n", update: { code: "2" } }] });
  byKey(page(h), "do").props.onPress({});
  await settle();
  byKey(dialog(h), "no").props.onPress({});
  const n = log.length;
  await h.run(600);
  assert.equal(log.length, n);
  assert.equal(saved(h)[0].update, undefined);
  assert.match(await write(h, { cards: [{ id: "n", update: { code: "3" } }] }), /turned this card's code off/);
  h.dispose();
});

test("what the code may ask for is checked when it is written", async () => {
  const { h } = await open();
  const bad = [
    { every: "1h" }, { code: "1", every: "soon" }, { code: "1", reads: ["../x"] }, { code: "1", reads: ["C:/a/../../b"] }, { code: "1", reads: ["C:/*"] }, { code: "1", reads: ["//server/share"] }, { code: "1", reads: ["~/x"] },
    { code: "1", hosts: ["localhost"] }, { code: "1", hosts: ["127.0.0.1"] }, { code: "1", hosts: ["a.com/x"] }, { code: "1", keys: { K: "a.com" } }, { code: "1", hosts: ["a.com"], keys: { "k y": "a.com" } },
    { code: "1", runs: ["git log"] }, { code: "1", runs: [[]] }, { code: "1", allow: true }, { code: "const k = 'ghp_" + "a".repeat(36) + "'" },
  ];
  for (const update of bad) {
    await assert.rejects(write(h, { cards: [{ ...CARD, update }] }), /REFUSED/, JSON.stringify(update));
  }
  const { hostOf } = { hostOf: require("../dashboard-code")({ ctx: { GetService: () => { throw new Error(); } }, changed: { Fire() {} } }).hostOf };
  assert.equal(hostOf("https://API.github.com:443/x?y"), "api.github.com");
  for (const url of ["https://a.com@b.com", "https://a.com\\@b.com", "https://a.com:8080/", "http://a.com", "https://a.com\n.b.com", " https://a.com", "file:///x", "https://"]) {
    assert.equal(hostOf(url), null, url);
  }
  h.dispose();
});

test("the values a card has had are kept, thinned with age, drawn and shown", async () => {
  const { h, dialogs } = await open({ services: { Menu: { OpenAsync: async (spec) => spec.items.find((item) => item.id === "history").id } } });
  for (const value of [10, 12, 12, 12, 15]) {
    await write(h, { cards: [{ ...CARD, id: saved0(h), data: { value } }] });
    await h.run(60);
  }
  const mine = (await read(h, { id: "n" })).history[""];
  assert.deepEqual(mine.map((point) => point[1]), [10, 12, 12, 15], "a value that stays is its first and last time");
  assert.ok(byKey(page(h), "card:n"));
  find(page(h), (n) => String(n.props.key).endsWith("dash-menu:n"))[0].props.onPress({});
  await settle();
  assert.deepEqual(dialogs.at(-1), ["dashHistory", { id: "n" }]);
  assert.ok(byKey(h.render("dialog", "dashHistory", { data: { id: "n" }, width: 600 }), "s0"));
  h.dispose();

  let all = {};
  const start = 1.7e12;
  for (let i = 0; i < 60 * 24 * 200; i += 5) {
    all = M.record(all, { id: "a", type: "number", updated: start + i * 60000, data: { value: i } });
  }
  assert.ok(all.a[""].length < 1500 && all.a[""].length > 900, String(all.a[""].length));
  assert.equal(all.a[""].at(-1)[1], 60 * 24 * 200 - 5);
  assert.ok(start + 86400000 > all.a[""][0][0], "the first day is still there");
});
const saved0 = (h) => (h.store("dashboard") === "" || h.store("dashboard") === undefined ? undefined : "n");
