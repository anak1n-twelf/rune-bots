// Plain node:assert checks for call/plugin.js and call/callprefs.js. Run with `node call/test/plugin.test.mjs`.
//
// The feature no longer carries provider keys: the child's environment is the two ports plus the window's bridge token,
// and the keys live in the data folder's .env (standalone: call/.env), which the server loads itself. What these checks pin down is that split, the page the
// tab embeds (`ensure` / `attach`), and one localized reason per failure.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
const plugin = require("../plugin.js");
const callprefs = require("../callprefs.js");

const bots = { b1: { id: "b1", sessionId: "s1" } };

function makeCtx(parts) {
	const services = {
		System: parts.system,
		Process: parts.process,
		Http: parts.http,
		Browser: parts.browser,
		Toast: parts.toast,
		Store: parts.store,
		Commands: parts.commands,
		App: parts.app,
	};
	const disposing = {
		connected: [],
		Connect(fn) {
			this.connected.push(fn);
		},
	};
	return {
		Disposing: disposing,
		GetService(name) {
			if (Object.prototype.hasOwnProperty.call(services, name) && services[name] != null) {
				return services[name];
			}
			throw new Error("no such service: " + name);
		},
	};
}

function makeSystem(ports) {
	const calls = { free: 0, external: [] };
	return {
		calls,
		FreePort() {
			const value = ports[calls.free];
			calls.free += 1;
			return value == null ? null : value;
		},
		OpenExternal(url) {
			calls.external.push(url);
		},
	};
}

function makeProcess(fail) {
	const state = { spawns: [], kills: 0 };
	return {
		state,
		Spawn(spec) {
			if (fail) {
				throw new Error(fail);
			}
			state.spawns.push(spec);
			return {
				Id: state.spawns.length,
				Running: () => true,
				Write: () => false,
				Kill: () => {
					state.kills += 1;
				},
				WaitAsync: async () => ({ code: 0, timedOut: false, killed: true }),
				Exited: { Connect: () => {} },
			};
		},
	};
}

function makeHttp(order, ok) {
	const state = { requests: [] };
	return {
		state,
		async FetchAsync(request) {
			state.requests.push(request);
			order.push("health");
			return { ok, status: ok ? 200 : 503, headers: {}, text: "", json: ok ? { ok: true } : null };
		},
	};
}

// A page of the host's browser engine. `Close` ends it, as the host's does.
function makeTab(url) {
	const state = { closes: 0, url };
	return {
		Id: "tab:" + url,
		state,
		IsOpen() {
			return state.closes === 0;
		},
		Url() {
			return state.url;
		},
		Navigate(next) {
			state.url = next;
		},
		Close() {
			state.closes += 1;
		},
	};
}

function makeBrowser(order, options) {
	const settings = options != null ? options : {};
	const state = { opens: [], availableCalls: 0, tabs: [] };
	return {
		state,
		Available() {
			state.availableCalls += 1;
			return settings.available !== false;
		},
		Engine() {
			return { state: settings.engine ?? (settings.available === false ? "unsupported" : "ready") };
		},
		Tabs() {
			return state.tabs;
		},
		async OpenAsync(spec) {
			if (settings.fail) {
				throw new Error("browser refused");
			}
			state.opens.push(spec);
			const tab = makeTab(spec.url);
			state.tabs.push(tab);
			order.push("open");
			return tab;
		},
	};
}

function makeToast(state) {
	return {
		Show(spec) {
			state.push(spec);
		},
	};
}

// t with placeholders, so a spawn failure's text can be checked.
function tArgs(key, args) {
	if (args == null) {
		return key;
	}
	return key + "|" + Object.keys(args).sort().map((name) => args[name]).join(",");
}

// ensure() starts one child on both free ports and answers [url, null]; attach() opens that page in the background and
// reuses it while its tab lives; openCall() still opens the same page in the session's side region.
{
	const order = [];
	const logged = [];
	const toasts = [];
	const system = makeSystem([4501, 4578]);
	const processService = makeProcess(false);
	const http = makeHttp(order, true);
	const browser = makeBrowser(order, {});
	const ctx = makeCtx({ system, process: processService, http, browser, toast: makeToast(toasts) });
	const call = plugin.create(ctx, { t: (key) => key, log: (line) => logged.push(line) });

	assert.equal(call.available(), true);

	const [url, why] = await call.ensure(bots.b1);
	assert.equal(url, "http://127.0.0.1:4501/?bot=b1");
	assert.equal(why, null);
	assert.deepEqual(order, ["health"], "the health poll runs before the page is shown");
	assert.equal(processService.state.spawns.length, 1, "one child per window");
	assert.equal(system.calls.free, 2, "FreePort for both ports");

	const spec = processService.state.spawns[0];
	assert.equal(spec.program, "node");
	assert.equal(spec.args.length, 1);
	assert.match(spec.args[0], /[\\/]call[\\/]server\.mjs$/);
	assert.match(spec.cwd, /[\\/]call$/);
	assert.equal(spec.env.PORT, "4501");
	assert.equal(spec.env.OPENCODE_SERVE_PORT, "4578");
	assert.deepEqual(Object.keys(spec.env).sort(), ["OPENCODE_SERVE_PORT", "PORT"], "only the ports: keys come from the data folder's .env (standalone: call/.env)");
	assert.doesNotMatch(JSON.stringify(spec.env), /FISH_|ELEVENLABS_|OPENAI_|API_KEY|AGENT_ID|secret|password/i, "no provider key in the spawn env");
	assert.equal(http.state.requests[0].url, "http://127.0.0.1:4501/api/health");

	const [again, againWhy] = await call.ensure(bots.b1);
	assert.equal(again, url);
	assert.equal(againWhy, null);
	assert.equal(order.filter((step) => step === "health").length, 2, "the second ensure checks the running child once and reuses it");
	assert.equal(processService.state.spawns.length, 1);

	const [tab, tabWhy] = await call.attach(bots.b1);
	assert.equal(tabWhy, null);
	assert.equal(tab.Url(), url);
	assert.equal(browser.state.opens.length, 1);
	const opened = browser.state.opens[0];
	assert.equal(opened.url, url);
	assert.equal(opened.sessionId, "s1");
	assert.equal(opened.background, true, "the panel keeps the keyboard");
	assert.equal(opened.pane, undefined, "the inline page is not asked to sit in a side pane");

	const [sameTab] = await call.attach(bots.b1);
	assert.equal(sameTab, tab, "a redraw reuses the open page");
	assert.equal(browser.state.opens.length, 1);

	await call.openCall(bots.b1);
	assert.equal(browser.state.opens.length, 2, "the menu item and the command open the side region");
	assert.equal(browser.state.opens[1].pane, "side");
	assert.equal(browser.state.opens[1].sessionId, "s1");

	call.stop();
	assert.equal(processService.state.kills, 1, "stop kills the child");
	assert.deepEqual(toasts, []);
	assert.deepEqual(logged, []);

	ctx.Disposing.connected[0]();
}

// The window's bridge token is the only extra value the child gets, and it arrives as init.js passes it, through
// options.getBridgeToken; a legacy getCallEnv is ignored, so no key string can reach the child, a toast or the log.
{
	const order = [];
	const logged = [];
	const toasts = [];
	const system = makeSystem([4511, 4579]);
	const processService = makeProcess(false);
	const http = makeHttp(order, true);
	const browser = makeBrowser(order, {});
	const ctx = makeCtx({ system, process: processService, http, browser, toast: makeToast(toasts) });
	const secrets = {
		FISH_API_KEY: "fish-secret-123",
		ELEVENLABS_API_KEY: "eleven-secret-456",
		OPENAI_API_KEY: "sk-secret-789",
	};
	const call = plugin.create(ctx, {
		t: (key) => key,
		log: (line) => logged.push(line),
		getBridgeToken: () => "bridge-token-abc",
		getCallEnv: () => ({ ...secrets }),
	});

	await call.ensure(bots.b1);
	const spec = processService.state.spawns[0];
	assert.deepEqual(Object.keys(spec.env).sort(), ["BRIDGE_TOOL_TOKEN", "OPENCODE_SERVE_PORT", "PORT"]);
	assert.equal(spec.env.BRIDGE_TOOL_TOKEN, "bridge-token-abc", "options.getBridgeToken reaches the child env");

	const leaked = JSON.stringify({ env: spec.env, logged, toasts });
	for (const value of Object.values(secrets)) {
		assert.equal(leaked.includes(value), false, "no provider key in the child env, the log or the toasts");
	}
	assert.deepEqual(toasts, []);
	assert.deepEqual(logged, []);

	call.stop();
}

// An empty bridge token is left out rather than passed as an empty string, and one that throws is treated the same.
{
	const order = [];
	const system = makeSystem([4521, 4579, 4522, 4580]);
	const processService = makeProcess(false);
	const ctx = makeCtx({
		system,
		process: processService,
		http: makeHttp(order, true),
		browser: makeBrowser(order, {}),
	});
	const call = plugin.create(ctx, { t: (key) => key, getBridgeToken: () => "" });
	await call.ensure(bots.b1);
	assert.deepEqual(Object.keys(processService.state.spawns[0].env).sort(), ["OPENCODE_SERVE_PORT", "PORT"]);
	call.stop();

	const throwing = plugin.create(ctx, {
		t: (key) => key,
		getBridgeToken: () => {
			throw new Error("no random source");
		},
	});
	await throwing.ensure(bots.b1);
	assert.deepEqual(Object.keys(processService.state.spawns[1].env).sort(), ["OPENCODE_SERVE_PORT", "PORT"]);
	throwing.stop();
}

// An older caller's `bridgeToken` still works, and getBridgeToken wins when both are given.
{
	const order = [];
	const system = makeSystem([4531, 4579, 4532, 4579]);
	const processService = makeProcess(false);
	const ctx = makeCtx({
		system,
		process: processService,
		http: makeHttp(order, true),
		browser: makeBrowser(order, {}),
	});
	const legacy = plugin.create(ctx, { t: (key) => key, bridgeToken: "legacy-token-1" });
	await legacy.ensure(bots.b1);
	assert.equal(processService.state.spawns[0].env.BRIDGE_TOOL_TOKEN, "legacy-token-1");
	legacy.stop();

	const both = plugin.create(ctx, {
		t: (key) => key,
		bridgeToken: "legacy-token-2",
		getBridgeToken: () => "fresh-token-2",
	});
	await both.ensure(bots.b1);
	assert.equal(processService.state.spawns[1].env.BRIDGE_TOOL_TOKEN, "fresh-token-2", "getBridgeToken wins");
	both.stop();
}

// Each failure has its own localized reason: could not find the folder, node missing, no free port, the host refusing
// the spawn (its own text, cut to 120 characters), and a server that never became healthy.
{
	const reasons = [];

	// The call folder cannot be found.
	{
		const toasts = [];
		const logged = [];
		const ctx = makeCtx({
			system: makeSystem([4551, 4583]),
			process: makeProcess(false),
			http: makeHttp([], true),
			browser: makeBrowser([], {}),
			toast: makeToast(toasts),
		});
		const call = plugin.create(ctx, {
			t: (key) => key,
			log: (line) => logged.push(line),
			callDir: () => null,
		});
		const [url, why] = await call.ensure(bots.b1);
		assert.equal(url, null);
		assert.equal(why, "call.dirNotFound");
		assert.deepEqual(logged, [], "a reason the tab shows is not also logged");
		assert.deepEqual(toasts, []);
		reasons.push(why);
	}

	// node is not on PATH: the spawn throws ENOENT.
	{
		const system = makeSystem([4561, 4584]);
		const processService = makeProcess("spawn node ENOENT");
		const ctx = makeCtx({ system, process: processService, http: makeHttp([], true), browser: makeBrowser([], {}) });
		const call = plugin.create(ctx, { t: (key) => key });
		const [url, why] = await call.ensure(bots.b1);
		assert.equal(url, null);
		assert.equal(why, "call.nodeMissing");
		reasons.push(why);
	}

	// No free port.
	{
		const ctx = makeCtx({
			system: makeSystem([]),
			process: makeProcess(false),
			http: makeHttp([], true),
			browser: makeBrowser([], {}),
		});
		const call = plugin.create(ctx, { t: (key) => key });
		const [url, why] = await call.ensure(bots.b1);
		assert.equal(url, null);
		assert.equal(why, "call.portMissing");
		reasons.push(why);
	}

	// The system refuses the spawn: the host's text comes with it, cut to 120 characters.
	{
		const error = "x".repeat(200);
		const ctx = makeCtx({
			system: makeSystem([4571, 4585]),
			process: makeProcess("spawn node " + error),
			http: makeHttp([], true),
			browser: makeBrowser([], {}),
		});
		const call = plugin.create(ctx, { t: tArgs });
		const [url, why] = await call.ensure(bots.b1);
		assert.equal(url, null);
		assert.equal(why, "call.spawnFailed|" + ("spawn node " + error).slice(0, 120));
		assert.equal(why.length, "call.spawnFailed|".length + 120, "the host's text is cut to 120 characters");
		reasons.push(why);
	}

	// The server never answers its health check.
	{
		const http = {
			async FetchAsync() {
				return { ok: false, status: 503, headers: {}, text: "", json: null };
			},
		};
		const ctx = makeCtx({
			system: makeSystem([4581, 4586]),
			process: makeProcess(false),
			http,
			browser: makeBrowser([], {}),
		});
		const call = plugin.create(ctx, { t: (key) => key, healthTimeoutMs: 40, healthStepMs: 5 });
		const [url, why] = await call.ensure(bots.b1);
		assert.equal(url, null);
		assert.equal(why, "call.notReady");
		reasons.push(why);
	}

	assert.equal(new Set(reasons).size, 5, "every failure reason has its own line");
}

// Opening from the menu item reports its failure once, as a toast, and does not throw into the caller.
{
	const logged = [];
	const toasts = [];
	const ctx = makeCtx({
		system: makeSystem([4601, 4602]),
		process: makeProcess("spawn node ENOENT"),
		http: makeHttp([], true),
		browser: makeBrowser([], {}),
		toast: makeToast(toasts),
	});
	const call = plugin.create(ctx, { t: (key) => key, log: (line) => logged.push(line) });
	await assert.doesNotReject(() => call.openCall(bots.b1));
	assert.equal(toasts.length, 1);
	assert.equal(toasts[0].description, "call.nodeMissing");
	assert.deepEqual(logged, ["call.nodeMissing"]);
}

// Without a browser engine the tab and openCall say why; the system browser is never opened automatically.
{
	const order = [];
	const system = makeSystem([4611, 4612]);
	const processService = makeProcess(false);
	const http = makeHttp(order, true);
	const browser = makeBrowser(order, { available: false });
	const toasts = [];
	const ctx = makeCtx({ system, process: processService, http, browser, toast: makeToast(toasts) });
	const call = plugin.create(ctx, { t: (key) => key });

	const [tab, why] = await call.attach(bots.b1);
	assert.equal(tab, null);
	assert.equal(why, "call.browserMissing");
	assert.equal(browser.state.opens.length, 0);

	assert.equal(await call.openCall(bots.b1), false);
	assert.deepEqual(system.calls.external, [], "never falls back to the system browser by itself");
	assert.deepEqual(toasts.map((x) => x.description), ["call.browserMissing"]);
	call.stop();
}

// A page the session already shows for this bot is adopted instead of opened again; a closed one is not.
{
	const order = [];
	const system = makeSystem([4621, 4622]);
	const browser = makeBrowser(order, {});
	const existing = makeTab("http://127.0.0.1:4621/?bot=b1");
	browser.state.tabs.push(existing);
	const ctx = makeCtx({ system, process: makeProcess(false), http: makeHttp(order, true), browser });
	const call = plugin.create(ctx, { t: (key) => key });

	const [tab] = await call.attach(bots.b1);
	assert.equal(tab, existing);
	assert.equal(browser.state.opens.length, 0, "the open page is reused");

	call.detach(bots.b1);
	assert.equal(existing.state.closes, 1, "detach closes the page");

	const [fresh] = await call.attach(bots.b1);
	assert.notEqual(fresh, existing, "a closed page is not adopted");
	assert.equal(browser.state.opens.length, 1);
	call.stop();
}

// Retry from the tab: the page is closed, the failed child stopped, and one new child with fresh ports takes over.
{
	const order = [];
	const system = makeSystem([4631, 4632, 4633, 4634]);
	const processService = makeProcess(false);
	const browser = makeBrowser(order, {});
	const ctx = makeCtx({ system, process: processService, http: makeHttp(order, true), browser });
	const call = plugin.create(ctx, { t: (key) => key });

	const [first] = await call.attach(bots.b1);
	assert.equal(processService.state.spawns.length, 1);

	const [second, why] = await call.retry(bots.b1);
	assert.equal(why, null);
	assert.equal(first.state.closes, 1, "the old page is closed");
	assert.equal(processService.state.kills, 1, "the failed child is stopped");
	assert.equal(processService.state.spawns.length, 2, "retry respawns exactly once");
	assert.equal(processService.state.spawns[1].env.PORT, "4633", "the new child gets fresh ports");
	assert.equal(second.Url(), "http://127.0.0.1:4633/?bot=b1");
	assert.equal(system.calls.free, 4);

	call.stop();
}

// Settings API: POSTs carry x-rune-call and a json body; key values are never traced; options are cached; and with
// closeOnHangup off a hang-up does not run browser.close (with it on, it does).
for (const closeOnHangup of [false, true]) {
	const requests = [];
	const runs = [];
	const traced = [];
	let ends = 0;
	const http = {
		async FetchAsync(req) {
			requests.push(req);
			if (req.url.endsWith("/api/health")) {
				return { ok: true, status: 200, json: { ok: true, ends } };
			}
			if (req.url.endsWith("/api/settings")) {
				return { ok: true, status: 200, json: { options: { closeOnHangup, autoDial: false, captions: true, openChat: false }, bots: {} } };
			}
			if (req.url.includes("/api/agents?")) {
				return { ok: true, status: 200, json: { ok: true, agents: [{ id: "ag_1", name: "Nyx" }], current: "ag_1" } };
			}
			if (req.url.endsWith("/api/keys")) {
				return { ok: true, status: 200, json: { ok: true, keys: { OPENAI_API_KEY: true } } };
			}
			if (req.url.endsWith("/api/voice-preview")) {
				return req.json.provider === "fish" ? { ok: true, status: 200, json: { ok: true, voiceId: "a".repeat(32) } } : { ok: false, status: 503, json: { ok: false, reason: "no key" } };
			}
			return { ok: false, status: 404, json: null };
		},
	};
	const processService = makeProcess(false);
	processService.RunAsync = async (spec) => {
		traced.push(spec.args.join(" "));
		return { ok: true, stdout: "" };
	};
	const services = { System: makeSystem([4701, 4702]), Process: processService, Http: http, Browser: makeBrowser([], {}), Commands: { Run: (name) => runs.push(name) } };
	const ctx = { GetService: (name) => services[name] };
	const call = plugin.create(ctx, { t: (key) => key, callDir: () => "/x/call" });
	assert.deepEqual(call.options(), { closeOnHangup: true, autoDial: true, captions: true, openChat: false }, "defaults before the first read");
	const [keys, why] = await call.saveKeys({ OPENAI_API_KEY: "sk-fake-plugin-123" });
	assert.equal(why, null);
	assert.deepEqual(keys.keys, { OPENAI_API_KEY: true });
	const post = requests.find((r) => r.url.endsWith("/api/keys"));
	assert.equal(post.method, "POST");
	assert.equal(post.headers["x-rune-call"], "1");
	assert.deepEqual(post.json, { OPENAI_API_KEY: "sk-fake-plugin-123" });
	const [agents, agentsWhy] = await call.getAgents("elevenlabs");
	assert.equal(agentsWhy, null);
	assert.deepEqual(agents.agents, [{ id: "ag_1", name: "Nyx" }]);
	const agentsReq = requests.find((r) => r.url.includes("/api/agents?"));
	assert.equal(agentsReq.method, "GET");
	assert.ok(agentsReq.url.endsWith("/api/agents?provider=elevenlabs"), "provider in the query");
	const [pv, pvWhy] = await call.previewVoice("fish", "", "bot-a");
	assert.equal(pvWhy, null);
	assert.equal(pv.ok, true);
	const pvReq = requests.find((r) => r.url.endsWith("/api/voice-preview"));
	assert.equal(pvReq.method, "POST");
	assert.equal(pvReq.headers["x-rune-call"], "1");
	assert.deepEqual(pvReq.json, { provider: "fish", voiceId: "", botId: "bot-a" });
	assert.ok(pvReq.timeout > 5, "a sample download gets more than the usual 5 s");
	const [pvBad, pvBadWhy] = await call.previewVoice("openai", "a".repeat(32), "bot-a");
	assert.equal(pvBad, null);
	assert.equal(pvBadWhy, "call.voice.try.failed", "the server's short reason becomes the localized failure text");
	const [settings] = await call.getSettings();
	assert.equal(settings.options.autoDial, false);
	assert.equal(call.options().autoDial, false, "options cached for the panel");
	await new Promise((resolve) => setTimeout(resolve, 300)); // the watcher has read ends=0 by now
	ends = 1;
	await new Promise((resolve) => setTimeout(resolve, 2600));
	assert.deepEqual(runs, closeOnHangup ? ["browser.close"] : [], "closeOnHangup decides whether the tab closes");
	assert.ok(!traced.some((line) => line.includes("sk-fake-plugin-123")), "no key in the trace");
	call.stop();
}

// The prefs helper holds nothing any more, so no key can be stored there or come back to the panel.
{
	const base = { sidebarSize: "medium", call: { fishKey: "fish-key-1", provider: "elevenlabs" } };
	assert.deepEqual(callprefs.read(base), {}, "an old record reads as empty");
	assert.deepEqual(callprefs.publicView(base), {});
	assert.equal(callprefs.write(base).call.fishKey, "fish-key-1", "write leaves the caller's object as it was");
	assert.deepEqual(callprefs.write(base, "fishKey", "fish-key-2"), base, "write stores no key");
	assert.deepEqual(callprefs.read(null), {});
	assert.deepEqual(callprefs.write(null), {});
}

// A server that goes away after it came up is not handed out again: an exit, or a dead health check, starts a new one.
{
	const order = [];
	const system = makeSystem([4601, 4678, 4602, 4679, 4603, 4680]);
	const exits = [];
	const processService = makeProcess(false);
	const spawn = processService.Spawn;
	processService.Spawn = (spec) => { const h = spawn(spec); h.Exited = { Connect: (fn) => exits.push(fn) }; return h; };
	let alive = true;
	const http = { async FetchAsync() { order.push("health"); return alive ? { ok: true, status: 200, json: { ok: true } } : { ok: false, status: 0, json: null }; } };
	const ctx = makeCtx({ system, process: processService, http, browser: makeBrowser(order, {}), toast: makeToast([]) });
	const call = plugin.create(ctx, { t: (key) => key, log: () => {} });
	const [first] = await call.ensure(bots.b1);
	assert.ok(first);
	for (const fn of exits) fn({ code: 1 });
	const [second] = await call.ensure(bots.b1);
	assert.ok(second);
	assert.equal(processService.state.spawns.length, 2, "an exited server is replaced");
	alive = false;
	const pending = call.ensure(bots.b1);
	setTimeout(() => { alive = true; }, 20);
	const [third] = await pending;
	assert.ok(third);
	assert.equal(processService.state.spawns.length, 3, "a server that stopped answering is replaced");
}


// The app's bots travel to the server over stdin (no database copy), server events arrive on stdout without polling,
// and a hang-up closes this bot's own tab, not whatever tab has the keyboard.
{
	const answers = [];
	const ended = [];
	const runs = [];
	const writes = [];
	const kills = [];
	const specs = [];
	const outputs = [];
	const storeListeners = [];
	let healthCalls = 0;
	const state = { ends: 0, closes: 0, callLogs: 0, liveAnswers: 0, settings: 0, bot: "" };
	const logs = [], liveItems = [];
	const settings = { options: { closeOnHangup: true, autoDial: true, captions: true, openChat: false }, bots: {} };
	const http = {
		async FetchAsync(req) {
			const reply = (json, ok = true, status = 200) => ({ ok, status, headers: {}, text: "", json });
			if (req.url.endsWith("/api/health")) { healthCalls += 1; return reply({ ok: true, ...state }); }
			if (req.url.endsWith("/api/settings")) return reply(settings);
			if (req.url.includes("/api/live-answers?since=")) {
				const since = Number(req.url.split("since=")[1]) || 0;
				return reply({ items: liveItems.filter((item) => item.id > since), next: state.liveAnswers });
			}
			if (req.url.includes("/api/call-log?since=")) {
				const since = Number(req.url.split("since=")[1]) || 0;
				return reply({ items: logs.filter((item) => item.id > since), next: state.callLogs });
			}
			return reply({}, false, 404);
		},
	};
	let botData = {
		b1: { id: "b1", name: "Nyx", description: "d", avatarId: "cat", color: "#fff", model: "m", directory: "/bots/b1", sessionId: "s1", permission: "ask", instructions: "secret", memories: [{ text: "private" }] },
		b2: { id: "b2", name: "Other", avatarId: "dog", color: "#000", model: "m", directory: "/bots/b2", sessionId: "s2", permission: "full" },
	};
	const store = {
		Value() {
			return { Get: () => botData, Changed: { Connect: (fn) => { storeListeners.push(fn); return { Disconnect: () => {} }; } } };
		},
	};
	let spawnCount = 0;
	const processService = {
		Spawn(spec) {
			spawnCount += 1;
			specs.push(spec);
			return {
				Id: spawnCount,
				Running: () => true,
				Write: (text) => { writes.push(text); return true; },
				Kill: () => kills.push(spawnCount),
				WaitAsync: async () => ({ code: 0, timedOut: false, killed: true }),
				Exited: { Connect: () => {} },
				Output: { Connect: (fn) => { outputs.push(fn); return { Disconnect: () => {} }; } },
			};
		},
	};
	const tabMine = makeTab("http://127.0.0.1:5011/?bot=b1");
	const tabOther = makeTab("http://127.0.0.1:5011/?bot=b2");
	const browser = makeBrowser([], {});
	browser.state.tabs.push(tabOther, tabMine);
	const ctx = makeCtx({ system: makeSystem([5011, 5012]), process: processService, http, browser, store, commands: { Run: (name) => runs.push(name) } });
	const call = plugin.create(ctx, {
		t: (key) => key,
		onAnswer: (item) => answers.push(item),
		onCallEnded: (entry) => ended.push(entry),
	});

	const [url, why] = await call.ensure(bots.b1);
	assert.equal(why, null);
	assert.equal(url, "http://127.0.0.1:5011/?bot=b1");
	assert.equal(specs.length, 1);
	assert.equal(specs[0].keepStdin, true, "stdin stays open for later bot changes");
	assert.ok(specs[0].stdin.startsWith("@rune-bots ") && specs[0].stdin.endsWith("\n"), "the bots arrive as one stdin line");
	const sent = JSON.parse(specs[0].stdin.slice("@rune-bots ".length));
	assert.equal(sent.b1.name, "Nyx");
	assert.equal(sent.b1.directory, "/bots/b1");
	assert.equal(sent.b1.sessionId, "s1");
	assert.ok(!specs[0].stdin.includes("secret") && !specs[0].stdin.includes("private"), "instructions and memories stay out of the line");
	await new Promise((resolve) => setTimeout(resolve, 30));
	assert.ok(outputs.length === 1 && storeListeners.length === 1, "stdout and the bot store are wired");
	assert.equal(healthCalls, 1, "one health check while starting");

	// The server prints what changed; the plugin fetches only the new items.
	liveItems.push({ id: 1, botId: "b1", text: "long answer" });
	logs.push({ id: 1, botId: "b1", botName: "Nyx", provider: "fish", durationSec: 5, transcript: [{ who: "you", text: "hola" }], endedAt: 1 });
	Object.assign(state, { liveAnswers: 1, callLogs: 1 });
	outputs[0](null, "@rune-call " + JSON.stringify(state) + "\n");
	await new Promise((resolve) => setTimeout(resolve, 80));
	assert.deepEqual(answers.map((a) => a.id), [1], "a finished answer reaches onAnswer");
	assert.equal(ended.length, 1, "a finished call log reaches onCallEnded");
	assert.equal(ended[0].botId, "b1");
	assert.equal(healthCalls, 1, "no health polling when stdout events arrive");

	// A hang-up closes the tab of that bot, not another tab that happens to be focused.
	Object.assign(state, { ends: 1, bot: "b1" });
	outputs[0](null, "@rune-call " + JSON.stringify(state) + "\n");
	await new Promise((resolve) => setTimeout(resolve, 1150));
	assert.equal(tabMine.state.closes, 1, "this bot's call tab is closed by Close()");
	assert.equal(tabOther.state.closes, 0, "the other bot's tab stays open");
	assert.deepEqual(runs, [], "the focused-tab browser.close command is not needed when Tabs() knows the page");
	assert.equal(healthCalls, 1, "still no polling");

	// A store change the server does not use sends nothing; a visible one goes over stdin.
	botData = { ...botData, b1: { ...botData.b1, instructions: "changed", memories: [] } };
	for (const fn of storeListeners) fn();
	await new Promise((resolve) => setTimeout(resolve, 350));
	assert.equal(writes.length, 0, "memory or instruction edits are not sent");
	botData = { ...botData, b1: { ...botData.b1, name: "Nyx 2" } };
	for (const fn of storeListeners) fn();
	await new Promise((resolve) => setTimeout(resolve, 400));
	assert.equal(writes.length, 1, "a visible edit is sent once");
	const updated = JSON.parse(writes[0].trim().slice("@rune-bots ".length));
	assert.equal(updated.b1.name, "Nyx 2");
	assert.ok(!writes[0].includes("changed"), "instructions still stay out");
	call.stop();
	assert.deepEqual(kills, [1]);
}


// With the serve port echoed in /api/health, a server started by another window on the same page port is not adopted.
{
	const specs = [];
	const processService = {
		Spawn(spec) {
			specs.push(spec);
			return {
				Id: specs.length, Running: () => true, Write: () => false, Kill: () => { specs.killed = (specs.killed ?? 0) + 1; },
				WaitAsync: async () => ({ code: 0 }), Exited: { Connect: () => {} },
				Output: { Connect: () => ({ Disconnect: () => {} }) },
			};
		},
	};
	const http = {
		async FetchAsync() {
			return { ok: true, status: 200, headers: {}, text: "", json: { ok: true, serve: 9999 } };
		},
	};
	const ctx = makeCtx({ system: makeSystem([5111, 5112, 5113, 5114]), process: processService, http, browser: makeBrowser([], {}) });
	const call = plugin.create(ctx, { t: (key) => key, healthTimeoutMs: 40, healthStepMs: 5 });
	const [url, why] = await call.ensure(bots.b1);
	assert.equal(url, null);
	assert.equal(why, "call.notReady", "a foreign server on our port is not trusted");
	assert.equal(specs.length, 1, "it does not silently fall back to the foreign server");
	assert.equal(specs.killed, 1, "our own failed child is stopped");
}

// The plugin's persistent data folder (App:PluginDataDir) reaches the call server as RUNE_CALL_DATA_DIR, so the files
// the user saves (.env, callsettings.json) never live inside the plugin folder that a package update replaces.
{
	const order = [];
	const system = makeSystem([5211, 5212]);
	const processService = makeProcess(false);
	const ctx = makeCtx({
		system,
		process: processService,
		http: makeHttp(order, true),
		browser: makeBrowser(order, {}),
		app: { PluginDataDir: () => "D:/data/plugin-data/bots" },
	});
	const call = plugin.create(ctx, { t: (key) => key });
	const [, why] = await call.ensure(bots.b1);
	assert.equal(why, null);
	const spec = processService.state.spawns[0];
	assert.equal(spec.env.RUNE_CALL_DATA_DIR, "D:/data/plugin-data/bots");
	assert.deepEqual(Object.keys(spec.env).sort(), ["OPENCODE_SERVE_PORT", "PORT", "RUNE_CALL_DATA_DIR"], "still no keys in the env");
	call.stop();
}

// The data folder of every channel, on every system.
assert.equal(plugin.dataRoot("C:\\Users\\x\\AppData\\Roaming\\rune-opencode\\plugin-data\\bots"), "C:\\Users\\x\\AppData\\Roaming\\rune-opencode");
assert.equal(plugin.dataRoot("C:\\Users\\x\\AppData\\Roaming\\rune-opencode.stable\\plugin-data\\bots"), "C:\\Users\\x\\AppData\\Roaming\\rune-opencode.stable");
assert.equal(plugin.dataRoot("/Users/x/Library/Application Support/rune-opencode.beta/plugin-data/bots"), "/Users/x/Library/Application Support/rune-opencode.beta");
assert.equal(plugin.dataRoot("/Users/x/Library/Logs/opencode-rune"), null);

// findDir's Node probe picks the call folder for the running version, not by mtime and not a leftover manual copy.
{
	const root = mkdtempSync(path.join(tmpdir(), "rune-call-locate-"));
	try {
		const manualCall = path.join(root, "data", "rune-opencode", "plugins", "bots", "call");
		const cache = path.join(root, "cache");
		const npm = path.join(cache, "opencode", "npm");
		const makeDir = (dir) => { mkdirSync(dir, { recursive: true }); writeFileSync(path.join(dir, "server.mjs"), ""); };
		const makeCache = (key, gen, version, at) => {
			const pkg = path.join(npm, key, String(gen), "node_modules", "rune-bots");
			makeDir(path.join(pkg, "bots", "call"));
			writeFileSync(path.join(pkg, "package.json"), JSON.stringify({ name: "rune-bots", version }));
			utimesSync(pkg, new Date(at), new Date(at));
			return path.join(pkg, "bots", "call");
		};
		const run = (candidates, version, envDirs) => execFileSync(process.execPath, ["-e", plugin.locateScript(candidates, version), JSON.stringify(candidates), version], {
			env: { ...process.env, HOME: root, USERPROFILE: root, XDG_DATA_HOME: envDirs.data || path.join(root, "no-data"), XDG_CACHE_HOME: envDirs.cache || path.join(root, "no-cache") },
			encoding: "utf8",
		});

		// A leftover zip/old manual copy next to a package, plus a newer failed update generation: the running version wins.
		makeDir(manualCall);
		writeFileSync(path.join(root, "data", "rune-opencode", "plugins", "bots", "plugin.toml"), 'id = "bots"\nversion = "0.12.0"\n');
		const oldCache = makeCache("git-rune-bots-test", 100, plugin.PLUGIN_VERSION, 1000);
		makeCache("git-rune-bots-test", 200, "99.0.0", 2000);
		assert.equal(run([manualCall], plugin.PLUGIN_VERSION, { data: path.join(root, "data"), cache }), oldCache, "package matching the running version beats a newer generation and the manual copy");
		// An update that keeps the same version picks the highest generation (the installed one), not mtime.
		const gen300 = makeCache("git-rune-bots-test", 300, plugin.PLUGIN_VERSION, 500);
		assert.equal(run([manualCall], plugin.PLUGIN_VERSION, { data: path.join(root, "data"), cache }), gen300, "highest generation among same-version copies");

		// Manual install only: its plugin.toml version must match the running plugin.
		const manualOnly = path.join(root, "manual-data", "rune-opencode", "plugins", "bots", "call");
		makeDir(manualOnly);
		writeFileSync(path.join(root, "manual-data", "rune-opencode", "plugins", "bots", "plugin.toml"), 'id = "bots"\nversion = "' + plugin.PLUGIN_VERSION + '"\n');
		assert.equal(run([manualOnly], plugin.PLUGIN_VERSION, { data: path.join(root, "manual-data") }), manualOnly, "manual copy matches by plugin.toml version");
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
}

console.log(
	"OK call/plugin: ports-only env plus the bridge token from getBridgeToken, no getCallEnv secrets, ensure/attach " +
		"page for the tab, ?bot= URL, background page, side-pane and system-browser fallbacks, five failure reasons, " +
		"retry respawns once, stop kills, no prefs secrets, bots over stdin, stdout events without polling, own-tab close",
);
