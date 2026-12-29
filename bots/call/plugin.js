"use strict";

const PLUGIN_VERSION = "0.18.0";

// Node probe used by findDir when the runtime exposes no module path. It picks the call folder that belongs to the
// running plugin version: a cached package whose package.json version matches (highest generation wins), otherwise a
// manual copy whose plugin.toml version matches; a leftover manual copy never beats a matching package. When nothing
// matches it falls back to the old order (newest cache copy, else first manual copy).
function locateScript(candidates, version) {
	return [
		"const fs=require('fs'),os=require('os'),p=require('path');",
		"const c=JSON.parse(process.argv[1]),want=process.argv[2]||'';",
		"const has=(f)=>fs.existsSync(f);",
		"const call=x=>p.join(x,'server.mjs');",
		"const manual=c.filter(x=>has(call(x)));",
		"try{const d=process.env.XDG_DATA_HOME||p.join(os.homedir(),'.local','share');",
		"const x=p.join(d,'rune-opencode','plugins','bots','call');if(!manual.includes(x)&&has(call(x)))manual.push(x)}catch(e){}",
		"const hits=[];",
		"try{const cache=process.env.XDG_CACHE_HOME||p.join(os.homedir(),'.cache');",
		"const npm=p.join(cache,'opencode','npm');",
		"for(const key of fs.readdirSync(npm)){const kd=p.join(npm,key);let gens=[];try{gens=fs.readdirSync(kd)}catch(e){continue}",
		"for(const gen of gens){const pkg=p.join(kd,gen,'node_modules','rune-bots'),cand=p.join(pkg,'bots','call');",
		"try{if(!has(call(cand)))continue;let v='';try{v=JSON.parse(fs.readFileSync(p.join(pkg,'package.json'),'utf8')).version||''}catch(e){}",
		"hits.push({cand,v,n:Number(gen)||0})}catch(e){}}}}catch(e){}",
		"const cacheMatch=hits.filter(h=>h.v===want).sort((a,b)=>b.n-a.n)[0];",
		"const manualMatch=manual.find(x=>{try{const t=fs.readFileSync(p.join(x,'..','plugin.toml'),'utf8');",
		"const m=/^version\\s*=\\s*\"([^\"]+)\"/m.exec(t);return m&&m[1]===want}catch(e){return false}});",
		"const newest=hits.slice().sort((a,b)=>b.n-a.n)[0];",
		"process.stdout.write(cacheMatch?cacheMatch.cand:manualMatch||(newest?newest.cand:manual[0]||''))",
	].join("");
}

// Internal, optional: the phone UI that lives in call/ as a Rune feature of the bots plugin. init.js loads this module
// inside a try/catch, so deleting call/ (or an older host without one of these services) leaves every other
// registration untouched.
//
// The host gives a plugin no API for its own folder: App:PluginDataDir is the data folder, not the plugin folder. So
// the call folder is resolved from this module's location (`__dirname`, else `module.filename`), which the JS runtime
// normally provides; without either one the feature reports "could not find the call folder" instead of guessing.
//
// The child's environment carries the two ports, the per-window bridge token and the plugin's data folder
// (RUNE_CALL_DATA_DIR, from App:PluginDataDir), and nothing else: the provider keys and agent ids live in that data
// folder's .env, which call/lib/config.mjs loads itself when the server starts. No key ever travels through this
// module.

function dirOf(filename) {
	const text = String(filename);
	const cut = Math.max(text.lastIndexOf("/"), text.lastIndexOf("\\"));
	return cut > 0 ? text.slice(0, cut) : null;
}

// The app's data folder inside one of the paths it reports. Stable and beta builds add their channel to its name
// (rune-opencode.stable). Null when the path is not in it.
function dataRoot(value) {
	return typeof value === "string" ? /^(.*?[\\/]rune-opencode(?:\.[\w-]+)?)(?:[\\/]|$)/i.exec(value)?.[1] ?? null : null;
}

function moduleDir() {
	try {
		if (typeof __dirname === "string" && __dirname !== "") {
			return __dirname;
		}
	} catch (e) {
		// No __dirname in this runtime: try the module record below.
	}
	try {
		if (typeof module === "object" && module != null && typeof module.filename === "string" && module.filename !== "") {
			return dirOf(module.filename);
		}
	} catch (e) {
		// No module.filename either: findDir() returns null and the feature declines to start.
	}
	return null;
}

function joinPath(dir, name) {
	const base = String(dir).replace(/[\\/]+$/, "");
	return base + (base.includes("\\") ? "\\" : "/") + name;
}

// task.wait is the host's frame clock (init.js uses it); plain Node, where the test runs, has no task global.
function sleep(seconds) {
	try {
		if (typeof task !== "undefined" && task != null && typeof task.wait === "function") {
			return task.wait(seconds);
		}
	} catch (e) {
		// Fall through to the timer.
	}
	return new Promise((resolve) => setTimeout(resolve, Math.max(0, seconds) * 1000));
}

const HEALTH_TIMEOUT_MS = 15000;
const HEALTH_STEP_MS = 150;
const ERROR_LIMIT = 120;
// The lines the server and this module exchange through its stdin and stdout (lib/feeds.mjs has the same two).
const EVENT_PREFIX = "@rune-call ";
const BOTS_PREFIX = "@rune-bots ";
// What the server needs of a bot: how it looks on the page, and where its agent runs.
const BOT_FIELDS = ["id", "name", "description", "avatarId", "material", "color", "model", "pinned", "directory", "sessionId", "permission"];
const COUNTERS = ["ends", "closes", "callLogs", "liveAnswers", "settings"];
const DEFAULT_OPTIONS = Object.freeze({ closeOnHangup: true, autoDial: true, captions: true, openChat: false });

function create(ctx, deps) {
	const options = deps != null ? deps : {};
	const t = typeof options.t === "function" ? options.t : (key) => key;
	const log = typeof options.log === "function" ? options.log : () => {};
	const focusSession = typeof options.focusSession === "function" ? options.focusSession : null;
	const routedSessionId = typeof options.routedSessionId === "function" ? options.routedSessionId : null;
	// The bridge token the call server puts in front of the OpenCode tools it exposes, made once per window by init.js,
	// which passes it as `getBridgeToken`. A plain `bridgeToken` (function or string) is still accepted for older
	// callers. It is not a provider key: those are read from the plugin data folder's .env (standalone: call/.env)
	// by the server itself.
	const bridgeToken =
		typeof options.getBridgeToken === "function"
			? options.getBridgeToken
			: typeof options.bridgeToken === "function"
				? options.bridgeToken
				: typeof options.bridgeToken === "string"
					? () => options.bridgeToken
					: null;
	// A folder override exists for the test: the real runtime resolves the folder from this module's location.
	const dirOverride = typeof options.callDir === "function" ? options.callDir : null;
	const healthTimeoutMs =
		typeof options.healthTimeoutMs === "number" && options.healthTimeoutMs > 0 ? options.healthTimeoutMs : HEALTH_TIMEOUT_MS;
	const healthStepMs = typeof options.healthStepMs === "number" && options.healthStepMs >= 0 ? options.healthStepMs : HEALTH_STEP_MS;
	const onCallEnded = typeof options.onCallEnded === "function" ? options.onCallEnded : null;
	const onAnswer = typeof options.onAnswer === "function" ? options.onAnswer : null;
	const fixedPort = typeof options.fixedPort === "number" && options.fixedPort > 0 ? options.fixedPort : 0;

	// Every host service comes from ctx.GetService inside create, so a fake ctx is enough to test the module. Older
	// hosts throw for a service they do not have: null then, and available() turns the feature off.
	function service(name) {
		try {
			return ctx != null && typeof ctx.GetService === "function" ? ctx.GetService(name) : null;
		} catch (e) {
			return null;
		}
	}

	const system = service("System");
	const processService = service("Process");
	const http = service("Http");
	const browser = service("Browser");
	const toast = service("Toast");
	const commands = service("Commands");
	// The plugin's own bots, sent to the server so it never has to read the app's database for them.
	let botStore = null;
	try {
		const store = service("Store");
		botStore = store != null && typeof store.Value === "function" ? store.Value("bots", {}) : null;
	} catch (e) {
		botStore = null;
	}
	// Only to know where Rune is on the screen, so the call window opens over it.
	const windowsService = service("Windows");

	let child = null;
	let port = null;
	// The bots line the running server got last, so a change it does not use (a memory, a routine) sends nothing.
	let sentBots = null;
	let botsQueued = false;
	// Incremented by stop() so an in-flight start() cannot assign a stale child/port after a reset.
	let runId = 0;
	// Last call options seen from the server (callsettings.json), so render code can read them synchronously.
	let callOptions = { ...DEFAULT_OPTIONS };
	let starting = null;
	let disposed = false;
	let dir = null;
	let dirRead = false;
	/** The page each bot's call tab shows, so a redraw reuses it instead of opening another. */
	const pages = new Map();

	function callDir() {
		if (!dirRead) {
			dirRead = true;
			dir = moduleDir();
		}
		return dir;
	}

	// The runtime gives a plugin neither __dirname nor module.filename (measured on the official app), so outside Node
	// the call folder is looked up by locateScript(PLUGIN_VERSION): a cached package whose package.json version matches
	// the running plugin wins over a leftover manual copy, and manual copies match by their plugin.toml version. Host
	// paths give the manual install candidates (<data>/rune-opencode/plugins/<id> from LogsDir/PluginDataDir and the
	// Linux XDG data folder). Cache copies live in OpenCode's npm cache:
	// <cache>/opencode/npm/<key>/<generation>/node_modules/rune-bots, where <cache> is XDG_CACHE_HOME or ~/.cache.
	async function findDir() {
		if (dirOverride != null) {
			const value = dirOverride();
			return typeof value === "string" && value !== "" ? value : null;
		}
		const direct = callDir();
		if (direct != null) {
			return direct;
		}
		const app = service("App");
		const roots = [];
		for (const name of ["LogsDir", "PluginDataDir"]) {
			let value = null;
			try {
				value = app != null && typeof app[name] === "function" ? app[name]() : null;
			} catch (e) {
				value = null;
			}
			const root = dataRoot(value);
			if (root != null && !roots.includes(root)) {
				roots.push(root);
			}
		}
		if (roots.length === 0 || processService == null || typeof processService.RunAsync !== "function") {
			return null;
		}
		const candidates = roots.map((root) => {
			const sep = root.includes("\\") ? "\\" : "/";
			return root + sep + ["plugins", "bots", "call"].join(sep);
		});
		try {
			const script = locateScript(candidates, PLUGIN_VERSION);
			const out = await processService.RunAsync({
				program: "node",
				args: ["-e", script, JSON.stringify(candidates), PLUGIN_VERSION],
			});
			const text = out != null && out.ok === true && typeof out.stdout === "string" ? out.stdout.trim() : "";
			if (text !== "") {
				dir = text;
				return text;
			}
		} catch (e) {
			// node missing or the call failed: the caller reports it.
		}
		return null;
	}

	// Spawning may fail for reasons the plugin cannot fix (no node on PATH, a refused spawn). A failure is a reason
	// record `{ key, args }`: text() turns it into the localized line the panel shows under Retry, and the toast and
	// the host log get the same line when the feature opened on its own (the menu item and the command).
	function fail(key, args) {
		return { key, args };
	}

	function textOf(value) {
		if (value == null) {
			return t("call.notReady");
		}
		if (typeof value === "string") {
			return value;
		}
		return value.args == null ? t(value.key) : t(value.key, value.args);
	}

	function report(value) {
		const message = textOf(value);
		push(message);
	}

	function push(message) {
		try {
			log(message);
		} catch (e) {
			// Logging is best effort.
		}
		if (toast == null || typeof toast.Show !== "function") {
			return;
		}
		try {
			toast.Show({ title: t("call.menu"), description: message, variant: "error" });
		} catch (e) {
			// A toast that cannot show is not a failure of the feature.
		}
	}

	function cut(text, limit) {
		const value = String(text ?? "");
		return value.length > limit ? value.slice(0, limit) : value;
	}

	// A program that never started reports through Exited as "not found" when node is not on PATH; anything else is
	// the system refusing the spawn, and its own text is what the user needs.
	function reasonForError(text) {
		return /ENOENT|not found|no such file/i.test(text) ? "call.nodeMissing" : "call.spawnFailed";
	}

	function errorReason(text) {
		const reason = reasonForError(text);
		return reason === "call.spawnFailed" ? fail(reason, { error: cut(text, ERROR_LIMIT) }) : fail(reason);
	}

	// The plugin's persistent data folder (App:PluginDataDir), where the call server keeps .env, callsettings.json and
	// the other files the user saves. Never inside the plugin folder, which changes on every update.
	function pluginDataDir() {
		const app = service("App");
		try {
			const value = app != null && typeof app.PluginDataDir === "function" ? app.PluginDataDir() : null;
			return typeof value === "string" && value !== "" ? value : null;
		} catch (e) {
			return null;
		}
	}

	// The child's environment: the two ports, the data folder and, when the window has one, the bridge token. The
	// provider keys are not here on purpose: the data folder's .env holds them and the server loads that file.
	function callEnv(page, serve) {
		const out = { PORT: String(page), OPENCODE_SERVE_PORT: String(serve) };
		const data = pluginDataDir();
		if (data != null) {
			out.RUNE_CALL_DATA_DIR = data;
		}
		let token = null;
		try {
			token = bridgeToken != null ? bridgeToken() : null;
		} catch (e) {
			token = null;
		}
		if (typeof token === "string" && token !== "") {
			out.BRIDGE_TOOL_TOKEN = token;
		}
		return out;
	}

	// Opt-in trace (zero cost by default; never spawns a child node process per line).
	const traceEnabled = options.trace === true;
	function trace(message) {
		if (!traceEnabled || typeof log !== "function") {
			return;
		}
		try {
			log(String(message).slice(0, 400));
		} catch (e) {
			// Tracing is best effort.
		}
	}

	async function healthOf(value) {
		if (http == null || typeof http.FetchAsync !== "function") {
			return null;
		}
		try {
			const answer = await http.FetchAsync({
				url: `http://127.0.0.1:${value}/api/health`,
				method: "GET",
				timeout: 2,
			});
			return answer != null && answer.ok === true && answer.json != null && answer.json.ok === true ? answer.json : null;
		} catch (e) {
			return null;
		}
	}

	// With `serve`, the server must also be the one this window started: it repeats the port it was given for OpenCode,
	// and another window may have taken the same address a moment earlier.
	async function healthy(value, serve) {
		const health = await healthOf(value);
		return health != null && (serve == null || health.serve == null || health.serve === serve);
	}

	function botsLine() {
		if (botStore == null) {
			return null;
		}
		try {
			const out = {};
			for (const [id, bot] of Object.entries(botStore.Get() ?? {})) {
				if (typeof bot !== "object" || bot === null) {
					continue;
				}
				out[id] = {};
				for (const name of BOT_FIELDS) {
					if (bot[name] != null) {
						out[id][name] = bot[name];
					}
				}
			}
			return BOTS_PREFIX + JSON.stringify(out);
		} catch (e) {
			return null;
		}
	}

	async function sendBots() {
		if (child == null || botsQueued) {
			return;
		}
		botsQueued = true;
		await sleep(0.25);
		botsQueued = false;
		const line = botsLine();
		if (child == null || line == null || line === sentBots) {
			return;
		}
		try {
			if (child.Write(line + "\n") !== false) {
				sentBots = line;
			}
		} catch (e) {
			trace("bots: write failed " + String(e));
		}
	}

	// One child per window: the first ensure() starts it and later ones reuse it until stop(). Returns
	// `[port, null]`, or `[null, reason]` with the localized reason the caller shows.
	async function start() {
		const myRun = runId;
		if (system == null || typeof system.FreePort !== "function") {
			return [null, fail("call.portMissing")];
		}
		if (processService == null || typeof processService.Spawn !== "function") {
			return [null, fail("call.nodeMissing")];
		}
		trace('start: begin');
		const folder = await findDir();
		trace('start: folder=' + folder);
		if (folder == null) {
			return [null, fail("call.dirNotFound")];
		}
		// Prefer a stable origin (127.0.0.1:<fixedPort>) when available so Rune's "Always allow" mic permission
		// persists across restarts; fall back to an ephemeral port if another window already holds it.
		if (fixedPort > 0 && !(await healthy(fixedPort))) {
			const result = await launch(folder, fixedPort, myRun);
			if (result != null) {
				return result;
			}
			if (disposed || runId !== myRun) {
				return [null, fail("call.notReady")];
			}
			trace('start: ' + fixedPort + ' is taken, using a free port');
		}
		return (await launch(folder, system.FreePort(), myRun)) ?? [null, fail("call.notReady")];
	}

	// Starts the server on `page` and waits until it answers. Null when it ran and left again by itself, as it does
	// when the address is taken.
	async function launch(folder, page, myRun) {
		const serve = system.FreePort();
		if (typeof page !== "number" || typeof serve !== "number" || page === serve) {
			return [null, fail("call.portMissing")];
		}
		const spec = {
			program: "node",
			args: [joinPath(folder, "server.mjs")],
			env: callEnv(page, serve),
			cwd: folder,
		};
		const line = botsLine();
		if (line != null) {
			spec.stdin = line + "\n";
			spec.keepStdin = true;
		}
		let handle = null;
		let spawnError = null;
		try {
			handle = processService.Spawn(spec);
		} catch (e) {
			spawnError = e != null && e.message != null ? String(e.message) : String(e);
		}
		trace('start: spawned handle=' + (handle != null) + ' err=' + spawnError + ' port=' + page);
		if (handle == null) {
			const text = spawnError ?? "";
			return [null, errorReason(text)];
		}
		const watcher = watchServer(page, myRun);
		// A handle exists even for a program that never started (node missing): Exited then carries the error.
		let exited = null;
		try {
			if (handle.Exited != null && typeof handle.Exited.Connect === "function") {
				handle.Exited.Connect((exit) => {
					exited = exit ?? {};
					// The server can go away later (idle, killed, crashed): forget it, so the next call starts a new one
					// instead of handing out a page whose every fetch fails.
					if (child === handle) {
						trace("server exited; next call restarts it");
						runId++;
						child = null;
						port = null;
					}
				});
			}
		} catch (e) {
			// Without the signal the health poll alone decides.
		}
		let listening = false;
		try {
			if (handle.Output != null && typeof handle.Output.Connect === "function") {
				handle.Output.Connect((_stream, chunk) => watcher.read(chunk));
				listening = true;
			}
		} catch (e) {
			// Without the output the watcher asks /api/health.
		}
		const deadline = Date.now() + healthTimeoutMs;
		let up = false;
		let stepMs = healthStepMs;
		while (!disposed && runId === myRun && exited == null && Date.now() < deadline) {
			if (await healthy(page, serve)) {
				up = true;
				break;
			}
			await sleep(stepMs / 1000);
			stepMs = Math.min(stepMs * 1.5, 500);
		}
		trace('start: up=' + up);
		if (!up || exited != null || disposed || runId !== myRun) {
			try {
				if (typeof handle.Kill === "function") {
					handle.Kill();
				}
			} catch (e) {
				// Already gone.
			}
			if (exited != null && exited.error == null) {
				return null;
			}
			return [null, exited != null ? errorReason(String(exited.error)) : fail("call.notReady")];
		}
		child = handle;
		port = page;
		sentBots = line;
		sendBots();
		watcher.begin(listening);
		return [page, null];
	}

	// Follows what happens on the page: answers and finished calls go to the bot's chat, a hang-up closes the call tab,
	// and a change of the call options is read again. The server prints a line with its counters on each change; a host
	// that does not pass the output on makes this ask /api/health instead.
	function watchServer(value, myRun) {
		const wanted = onAnswer != null || onCallEnded != null || (commands != null && typeof commands.Run === "function");
		const seen = { ends: 0, closes: 0, callLogs: 0, liveAnswers: 0, settings: 0 };
		let latest = null;
		let running = false;
		let begun = false;
		let heard = false;
		const alive = () => !disposed && runId === myRun && port === value;

		function read(chunk) {
			for (const line of String(chunk).split("\n")) {
				if (!line.startsWith(EVENT_PREFIX)) {
					continue;
				}
				try {
					latest = JSON.parse(line.slice(EVENT_PREFIX.length));
					heard = true;
				} catch (e) {
					trace("event: unreadable line");
				}
			}
			run();
		}

		async function run() {
			if (running || !begun || latest == null) {
				return;
			}
			running = true;
			try {
				while (latest != null && alive()) {
					const next = latest;
					latest = null;
					if (!(await take(next))) {
						// The server holds what was not read; ask again even if nothing else happens.
						await sleep(1);
						latest = latest ?? next;
					}
				}
			} finally {
				running = false;
			}
		}

		// Reads the items after the last one seen and hands each to `deliver`. False when they could not be read.
		async function drain(name, path, count, deliver) {
			if (deliver == null || !(count > seen[name])) {
				return true;
			}
			const [json] = await request(value, "GET", `${path}?since=${seen[name]}`);
			if (json == null || !Array.isArray(json.items)) {
				return false;
			}
			seen[name] = typeof json.next === "number" ? json.next : count;
			for (const item of json.items) {
				try {
					await deliver(item);
				} catch (e) {
					trace(name + ": delivery failed " + String(e));
				}
			}
			return true;
		}

		async function take(next) {
			const grew = (name) => {
				const more = typeof next[name] === "number" && next[name] > seen[name];
				if (more) {
					seen[name] = next[name];
				}
				return more;
			};
			if (grew("settings")) {
				await request(value, "GET", "/api/settings");
			}
			if (grew("closes")) {
				closeCallTab(value, next.bot, "close");
			}
			if (grew("ends")) {
				hungUp(next.bot);
			}
			const answers = await drain("liveAnswers", "/api/live-answers", next.liveAnswers, onAnswer);
			const logs = await drain("callLogs", "/api/call-log", next.callLogs, onCallEnded);
			return answers && logs;
		}

		// Not awaited: the transcript should not wait for the tab to close.
		async function hungUp(botId) {
			// The option may have been changed from the page itself: read it fresh before closing.
			await request(value, "GET", "/api/settings");
			if (callOptions.closeOnHangup === false) {
				trace("hangup: closeOnHangup is off, the tab stays");
				return;
			}
			await sleep(0.8);
			closeCallTab(value, botId, "hangup");
		}

		async function begin(listening) {
			if (!wanted) {
				return;
			}
			begun = true;
			await request(value, "GET", "/api/settings");
			run();
			// The server prints its counters as it starts listening: a host that passes the output on has them by now.
			for (let wait = 0; listening && wait < 8 && !heard && alive(); wait++) {
				await sleep(0.25);
			}
			while (!heard && alive()) {
				const health = await healthOf(value);
				if (health != null && COUNTERS.some((name) => typeof health[name] === "number" && health[name] > seen[name])) {
					latest = health;
					await run();
				}
				await sleep(0.8);
			}
		}

		return { read, begin };
	}

	// The call's own tab: the one opened for `botId`, or the only page of this server. Null when there is none, and
	// undefined when the host lists no pages at all.
	function callTab(value, botId) {
		const origin = `http://127.0.0.1:${value}/`;
		let list = null;
		try {
			list = browser != null && typeof browser.Tabs === "function" ? browser.Tabs() : null;
		} catch (e) {
			list = null;
		}
		const count = list != null && typeof list.length === "number" ? list.length : 0;
		const mine = [];
		for (let index = 0; index < count; index++) {
			try {
				const url = String(list[index].Url() ?? "");
				if (list[index].IsOpen() !== false && url.startsWith(origin)) {
					mine.push([list[index], url]);
				}
			} catch (e) {
				// A closing tab.
			}
		}
		const own = mine.find(([, url]) => botId && url.split(/[?&#]/).includes("bot=" + encodeURIComponent(botId)));
		if (own != null) {
			return own[0];
		}
		return mine.length === 1 ? mine[0][0] : count === 0 ? undefined : null;
	}

	// Rune's browser ignores the page's own window.close(), and a window of the system browser closes itself.
	function closeCallTab(value, botId, why) {
		if (surface !== "tab") {
			return;
		}
		const tab = callTab(value, botId);
		trace(why + ": closing the call tab, found=" + (tab != null));
		try {
			if (tab != null) {
				tab.Close();
			} else if (tab === undefined && commands != null && typeof commands.Run === "function") {
				// The host tells of no page: its own command closes the focused browser tab.
				commands.Run("browser.close");
			}
		} catch (e) {
			trace(why + ": close failed " + String(e));
		}
	}
	function takeOptions(json) {
		if (json != null && json.options != null && typeof json.options === "object") {
			const next = { ...DEFAULT_OPTIONS };
			for (const name of Object.keys(DEFAULT_OPTIONS)) {
				if (typeof json.options[name] === "boolean") {
					next[name] = json.options[name];
				}
			}
			callOptions = next;
		}
	}

	// One request to the call server. Answers `[json, null]` or `[null, reason]`. POSTs carry the x-rune-call header the
	// server requires. The body is never traced or logged (it may hold provider keys).
	async function request(value, method, path, body, timeout) {
		if (http == null || typeof http.FetchAsync !== "function") {
			return [null, t("call.notReady")];
		}
		const spec = { url: `http://127.0.0.1:${value}${path}`, method, timeout: timeout != null ? timeout : 5, headers: {} };
		if (method !== "GET") {
			spec.headers["x-rune-call"] = "1";
			spec.json = body != null ? body : {};
		}
		try {
			const answer = await http.FetchAsync(spec);
			if (answer != null && answer.ok !== true && path === "/api/voice-preview" && answer.json != null && typeof answer.json.reason === "string") {
				return [null, t("call.voice.try.failed", { reason: answer.json.reason.slice(0, 60) })];
			}
			if (answer == null || answer.ok !== true || answer.json == null) {
				return [null, t("call.settingsFailed", { status: answer != null ? String(answer.status) : "?" })];
			}
			if (path === "/api/settings") {
				takeOptions(answer.json);
			}
			return [answer.json, null];
		} catch (e) {
			return [null, t("call.settingsFailed", { status: "error" })];
		}
	}

	// The settings API for Rune's Settings page: each call starts the server first through the usual ensure path.
	async function api(method, path, body, timeout) {
		const [value, why] = await ensurePort();
		if (value == null) {
			return [null, textOf(why)];
		}
		return await request(value, method, path, body, timeout);
	}

	function getSettings() {
		return api("GET", "/api/settings");
	}

	function saveSettings(patch) {
		return api("POST", "/api/settings", patch);
	}

	// Answers only `{ keys: { NAME: boolean } }`: the server never sends a key value back.
	function getKeys() {
		return api("GET", "/api/keys");
	}

	// values: { NAME: "value" } to set, { NAME: null } to clear. The server writes the data folder's .env and reloads in-process.
	function saveKeys(values) {
		return api("POST", "/api/keys", values);
	}

	// provider: "fish" | "elevenlabs". Answers `{ ok, agents: [{ id, name }], current, reason? }`: agent names and the
	// current agent id only, never a key.
	function getAgents(provider) {
		return api("GET", `/api/agents?provider=${encodeURIComponent(provider)}`);
	}

	// "Try voice": the server fetches the sample and plays it on this computer (Rune plugins have no audio API).
	// voiceId "" plays the voice the call would use by default for botId. Answers `{ ok, voiceId }` or `[null, reason]`.
	// Fetching a sample can take a few seconds, hence the longer timeout.
	function previewVoice(provider, voiceId, botId) {
		return api("POST", "/api/voice-preview", { provider, voiceId: voiceId != null ? voiceId : "", botId }, 25);
	}

	function stopVoicePreview() {
		return api("POST", "/api/voice-preview/stop", {}, 5);
	}

	function currentOptions() {
		return { ...callOptions };
	}

	async function ensurePort() {
		if (disposed) {
			return [null, fail("call.notReady")];
		}
		if (port != null && child != null) {
			if (await healthy(port)) {
				return [port, null];
			}
			// Running on paper only (no Exited signal reached us): start a fresh one.
			trace("server not answering on " + port + "; restarting");
			stop();
		}
		if (starting != null) {
			return await starting;
		}
		starting = (async () => {
			try {
				return await start();
			} catch (e) {
				return [null, errorReason(e != null && e.message != null ? String(e.message) : String(e))];
			}
		})();
		try {
			return await starting;
		} finally {
			starting = null;
		}
	}

	function pageUrl(value, bot) {
		return `http://127.0.0.1:${value}/?bot=${encodeURIComponent(bot.id)}`;
	}

	// The call tab's entry point: the child (started on first use) and the page it serves for this bot. The second
	// value is a localized reason when there is no URL, so the tab can say why and offer Retry.
	async function ensure(bot) {
		if (bot == null || typeof bot.id !== "string" || bot.id === "") {
			return [null, t("call.notReady")];
		}
		if (!available()) {
			return [null, t("call.notReady")];
		}
		const [value, why] = await ensurePort();
		if (value == null) {
			return [null, textOf(why)];
		}
		return [pageUrl(value, bot), null];
	}

	// A page already showing this bot's URL (from an earlier render or a reloaded plugin) is adopted, not duplicated.
	// Rune's embedded browser, made ready on demand: Available() only says the build has an engine, so the engine is
	// started with Prepare() and its state polled until it runs (or a final state). Returns null when ready, else the
	// localized reason. Every step goes to the dev trace.
	function engineState() {
		try {
			const engine = browser != null && typeof browser.Engine === "function" ? browser.Engine() : null;
			return engine != null && typeof engine.state === "string" ? engine : { state: "unknown" };
		} catch (e) {
			return { state: "error", message: e != null && e.message != null ? String(e.message) : String(e) };
		}
	}

	async function ensureEngine() {
		if (browser == null || typeof browser.OpenAsync !== "function") {
			trace("engine: no Browser service");
			return t("call.browserMissing");
		}
		let available = null;
		try {
			available = typeof browser.Available === "function" ? browser.Available() : null;
		} catch (e) {
			available = "error";
		}
		let engine = engineState();
		trace("engine: available=" + available + " state=" + engine.state);
		if (engine.state === "ready") {
			return null;
		}
		if (engine.state === "unsupported") {
			return t("call.browserMissing");
		}
		try {
			if (typeof browser.Prepare === "function") {
				browser.Prepare(30);
			}
		} catch (e) {
			trace("engine: Prepare failed " + (e != null && e.message != null ? e.message : String(e)));
		}
		const deadline = Date.now() + 20000;
		while (!disposed && Date.now() < deadline) {
			await sleep(0.25);
			engine = engineState();
			if (engine.state === "ready" || engine.state === "failed" || engine.state === "unsupported" || engine.state === "paused") {
				break;
			}
		}
		trace("engine: after wait state=" + engine.state + (engine.message ? " message=" + engine.message : ""));
		if (engine.state === "ready" || engine.state === "starting" || engine.state === "unknown") {
			return null; // "starting"/"unknown": let OpenAsync try; it waits for its tab itself
		}
		return t("call.engineState", { state: engine.state + (engine.message ? ": " + engine.message : "") });
	}

	// Opens the page in a tab of the bot's session (background: the keyboard stays where it is). Returns
	// `[tab, null]` or `[null, reason]`. A nil result is retried once without a session (routed session).
	async function openPage(bot, url, spec) {
		const why = await ensureEngine();
		if (why != null) {
			return [null, why];
		}
		// The host only lets a third-party plugin open a page in the active session: bring the bot's chat forward.
		if (routedSessionId != null && bot.sessionId != null) {
			let routed = routedSessionId();
			if (routed !== bot.sessionId && focusSession != null) {
				let focused = false;
				try {
					focused = focusSession(bot.sessionId) === true;
				} catch (e) {
					focused = false;
				}
				for (let wait = 0; wait < 12 && routedSessionId() !== bot.sessionId; wait++) {
					await sleep(0.15);
				}
				trace("route: was=" + routed + " bot=" + bot.sessionId + " focused=" + focused + " now=" + routedSessionId());
			} else {
				trace("route: already on the bot session " + routed);
			}
		}
		const attempts = [
			{ url, sessionId: bot.sessionId, ...spec },
			{ url, ...spec },
		];
		let last = null;
		for (const attempt of attempts) {
			try {
				const tab = await browser.OpenAsync(attempt);
				trace("OpenAsync session=" + (attempt.sessionId != null) + " -> " + (tab == null ? "nil" : typeof tab + " id=" + (typeof tab.Id === "function" ? tab.Id() : tab.Id)));
				if (tab != null) {
					return [tab, null];
				}
				// Observed on the official host: OpenAsync answers nil although the page opens. Look the tab up by URL.
				for (let wait = 0; wait < 12; wait++) {
					const found = findPage(bot, url) ?? findAnyPage(url);
					if (found != null) {
						trace("OpenAsync nil, found tab by url after " + wait * 250 + "ms");
						return [found, null];
					}
					await sleep(0.25);
				}
				trace("OpenAsync nil and no tab: " + describeTabs());
			} catch (e) {
				last = e != null && e.message != null ? String(e.message) : String(e);
				trace("OpenAsync session=" + (attempt.sessionId != null) + " failed: " + last);
			}
		}
		return [null, last != null ? t("call.openFailed", { error: last.slice(0, 120) }) : t("call.openFailed", { error: "no tab" })];
	}

	// Every open page, by URL, in any session (OpenAsync may open it in the routed session instead of the bot's).
	function findAnyPage(url) {
		if (browser == null || typeof browser.Tabs !== "function") {
			return null;
		}
		let list = null;
		try {
			list = browser.Tabs();
		} catch (e) {
			return null;
		}
		const count = list != null && typeof list.length === "number" ? list.length : 0;
		for (let index = 0; index < count; index++) {
			const tab = list[index];
			try {
				if (tab != null && tab.IsOpen() !== false && String(tab.Url() ?? "") === url) {
					return tab;
				}
			} catch (e) {
				// A closing tab.
			}
		}
		return null;
	}

	function describeTabs() {
		try {
			const list = browser != null && typeof browser.Tabs === "function" ? browser.Tabs() : null;
			const count = list != null && typeof list.length === "number" ? list.length : -1;
			const urls = [];
			for (let index = 0; index < Math.min(count, 6); index++) {
				try {
					urls.push(String(list[index].Url()));
				} catch (e) {
					urls.push("?");
				}
			}
			return "tabs=" + count + " typeof=" + typeof list + " " + urls.join(" | ");
		} catch (e) {
			return "tabs error " + (e != null && e.message != null ? e.message : String(e));
		}
	}

	function findPage(bot, url) {
		if (browser == null || typeof browser.Tabs !== "function") {
			return null;
		}
		let list = null;
		try {
			list = browser.Tabs(bot.sessionId);
		} catch (e) {
			return null;
		}
		const count = list != null && typeof list.length === "number" ? list.length : 0;
		for (let index = 0; index < count; index++) {
			const tab = list[index];
			if (tab == null) {
				continue;
			}
			try {
				if (tab.IsOpen() === false) {
					continue;
				}
			} catch (e) {
				continue;
			}
			let current = "";
			try {
				current = String(tab.Url() ?? "");
			} catch (e) {
				current = "";
			}
			if (current === url) {
				return tab;
			}
		}
		return null;
	}

	// The panel's inline surface: the page's tab, created the first time the tab is shown and drawn with
	// ui.browserSurface. It opens in the background so the keyboard stays in the panel. Returns `[tab, null]`, or
	// `[null, reason]` when the host has no browser engine or the server could not start.
	async function attach(bot) {
		const [url, why] = await ensure(bot);
		if (url == null) {
			return [null, why];
		}
		const known = pages.get(bot.id);
		if (known != null) {
			let open = true;
			try {
				open = known.IsOpen() !== false;
			} catch (e) {
				open = false;
			}
			if (open) {
				// A restarted server may sit on another port: move the page there instead of keeping a dead origin.
				try {
					const at = typeof known.Url === "function" ? String(known.Url() || "") : "";
					const origin = url.replace(/^(https?:\/\/[^/]+).*$/, "$1");
					if (at !== "" && !at.startsWith(origin + "/") && typeof known.Navigate === "function") {
						known.Navigate(url);
					}
				} catch (e) {
					// Keep the tab as it is.
				}
				return [known, null];
			}
			pages.delete(bot.id);
		}
		let tab = findPage(bot, url);
		if (tab == null) {
			const [opened, reason] = await openPage(bot, url, { background: true });
			if (opened == null) {
				return [null, reason];
			}
			tab = opened;
		}
		pages.set(bot.id, tab);
		return [tab, null];
	}

	// Forgets and closes the page a bot's tab was showing, so Retry starts from a clean one.
	function detach(bot) {
		if (bot == null || typeof bot.id !== "string") {
			return;
		}
		const tab = pages.get(bot.id);
		pages.delete(bot.id);
		if (tab == null) {
			return;
		}
		try {
			if (typeof tab.Close === "function") {
				tab.Close();
			}
		} catch (e) {
			// Already closed.
		}
	}

	// Retry from the tab: a child that failed (or hung) has nothing worth keeping, so it is stopped and the next
	// attach starts both again.
	async function retry(bot) {
		detach(bot);
		stop();
		return await attach(bot);
	}

	// ---- Call window -------------------------------------------------------------------------------------------------
	// One phone-sized window of the system's own browser in app mode (no tabs, no address bar), centered over Rune; the
	// call server starts it (lib/appwindow.mjs). It can't be a Rune window: the page inside one lives in a private browser
	// context, which never receives the saved microphone permission and never asks for it.
	const WINDOW_WIDTH = 400;
	const WINDOW_HEIGHT = 780;
	// Optional phone frames (Devices.css, MIT, vendored in public/devices; the page draws them for ?frame=<id>).
	// Device sizes in CSS px: the window keeps the 780-point height and takes the device's proportions, and the page
	// zooms the device to fit. Without a frame the page fills the window.
	const FRAMES = {
		"iphone-14-pro": { width: 428, height: 868 },
		"google-pixel-6-pro": { width: 404, height: 862 },
		"galaxy-s8": { width: 380, height: 828 },
		"iphone-8": { width: 419, height: 871 },
	};
	const FRAME_MARGIN = 12;
	function frameOf(id) {
		return typeof id === "string" && Object.prototype.hasOwnProperty.call(FRAMES, id) ? id : null;
	}
	function windowSize(frame) {
		const device = frame != null ? FRAMES[frame] : null;
		if (device == null) {
			return { width: WINDOW_WIDTH, height: WINDOW_HEIGHT };
		}
		const inner = WINDOW_HEIGHT - FRAME_MARGIN * 2;
		return { width: Math.round((inner * device.width) / device.height) + FRAME_MARGIN * 2, height: WINDOW_HEIGHT };
	}
	// Where the last call was opened: "browser" pages close themselves, Rune's own tab is closed by closeCallTab().
	let surface = "tab";

	// The monitor that holds Rune's window and Rune's window itself, both in logical points. Displays() and
	// ParentBounds() answer physical pixels with the monitor's `scale` (seen live: 3440 wide at 1.25), while
	// Windows.Open takes logical points. null when the host gives no displays.
	function screenAndParent() {
		let parent = null;
		let displays = null;
		if (windowsService == null) {
			return null;
		}
		try {
			parent = typeof windowsService.ParentBounds === "function" ? windowsService.ParentBounds() : null;
		} catch (e) {
			parent = null;
		}
		try {
			displays = typeof windowsService.Displays === "function" ? windowsService.Displays() : null;
		} catch (e) {
			displays = null;
		}
		const list = Array.isArray(displays) ? displays.filter((d) => d != null && typeof d.x === "number" && typeof d.width === "number") : [];
		if (list.length === 0) {
			return null;
		}
		const hasParent = parent != null && typeof parent.x === "number" && typeof parent.width === "number";
		let display = null;
		if (hasParent) {
			const cx = parent.x + parent.width / 2;
			const cy = parent.y + (parent.height ?? 0) / 2;
			display = list.find((d) => cx >= d.x && cx <= d.x + d.width && cy >= d.y && cy <= d.y + (d.height ?? 0)) ?? null;
		}
		display = display ?? list.find((d) => d.primary === true) ?? list[0];
		const s = typeof display.scale === "number" && display.scale > 0 ? display.scale : 1;
		const work = {
			x: (typeof display.workX === "number" ? display.workX : display.x) / s,
			y: (typeof display.workY === "number" ? display.workY : display.y) / s,
			width: (typeof display.workWidth === "number" ? display.workWidth : display.width) / s,
			height: (typeof display.workHeight === "number" ? display.workHeight : display.height ?? WINDOW_HEIGHT * s) / s,
		};
		const ps = hasParent && typeof parent.scale === "number" && parent.scale > 0 ? parent.scale : s;
		const frame = hasParent
			? { x: parent.x / ps, y: parent.y / ps, width: parent.width / ps, height: (parent.height ?? work.height * ps) / ps }
			: work;
		return { work, frame };
	}

	// Centered over Rune's window, clamped to it.
	function placement(frame) {
		const area = screenAndParent();
		if (area == null) {
			return null;
		}
		const box = area.frame;
		const size = windowSize(frame);
		const width = Math.round(Math.min(size.width, box.width - 24));
		const height = Math.round(Math.min(size.height, box.height - 48));
		return { x: Math.round(box.x + (box.width - width) / 2), y: Math.round(box.y + (box.height - height) / 2), width, height };
	}

	// Opens the call page in its own browser window, in the phone frame `opts.frame` (an id of FRAMES; anything else:
	// none). A window that is already open hangs up and closes by itself (public/appwindow.mjs). Returns `[true, null]`,
	// or `[false, reason]` when no browser can do it, so the caller can fall back.
	async function openWindow(bot, opts) {
		const [url, why] = await ensure(bot);
		if (url == null) {
			return [false, why ?? t("call.notReady")];
		}
		const frame = frameOf(opts != null ? opts.frame : null);
		const [answer, failed] = await request(port, "POST", "/api/open-window", {
			bot: bot.id,
			autocall: callOptions.autoDial !== false,
			frame,
			...(placement(frame) ?? windowSize(frame)),
		});
		if (answer == null || answer.opened !== true) {
			trace("window: not opened " + String(failed ?? "no browser found"));
			return [false, failed ?? t("call.window.failed")];
		}
		surface = "browser";
		trace("window: opened for " + bot.id);
		return [true, null];
	}

	// The menu item and the command: the same page in the session's side region, or the system browser when this build
	// has no embedded one.
	// Opens the call page in the system browser. Returns true when it was handed over.
	async function openExternal(bot) {
		const [url, why] = await ensure(bot);
		if (url == null) {
			if (why != null) {
				report(why);
			}
			return false;
		}
		const target = callOptions.autoDial !== false ? url + "&autocall=1" : url;
		try {
			if (system != null && typeof system.OpenExternal === "function") {
				system.OpenExternal(target);
				surface = "browser";
				return true;
			}
		} catch (e) {
			trace("openExternal failed: " + (e != null && e.message != null ? e.message : String(e)));
		}
		report(t("call.notReady"));
		return false;
	}

	// Opens the call page in a tab of Rune's own browser pane (side region of the bot's session). Never falls back to
	// the system browser by itself: the user asked for the call to stay inside the app. Returns true when it opened.
	async function openCall(bot) {
		const [url, why] = await ensure(bot);
		if (url == null) {
			if (why != null) {
				report(why);
			}
			return false;
		}
		const target = callOptions.autoDial !== false ? url + "&autocall=1" : url;
		surface = "tab";
		const [tab, reason] = await openPage(bot, target, { pane: "side" });
		if (tab == null) {
			report(reason);
			return false;
		}
		return true;
	}

	// The bot opens the page in Rune's own pane (init.js askCall).
	function calledInTab() {
		surface = "tab";
	}

	function stop() {
		runId++;
		starting = null;
		port = null;
		const handle = child;
		child = null;
		if (handle == null) {
			return;
		}
		try {
			if (typeof handle.Kill === "function") {
				handle.Kill();
			}
		} catch (e) {
			// The host kills it when the plugin goes away anyway.
		}
	}

	function available() {
		return !disposed && system != null && processService != null && http != null;
	}

	try {
		if (ctx != null && ctx.Disposing != null && typeof ctx.Disposing.Connect === "function") {
			ctx.Disposing.Connect(() => {
				disposed = true;
				stop();
			});
		}
	} catch (e) {
		// Without Disposing the host still kills the child when the plugin half goes away.
	}

	try {
		botStore?.Changed?.Connect(() => {
			sendBots();
		});
	} catch (e) {
		// Without the signal the server keeps the bots it got when it started.
	}

	return {
		openCall,
		openExternal,
		openWindow,
		calledInTab,
		ensure,
		attach,
		detach,
		retry,
		stop,
		available,
		getSettings,
		saveSettings,
		getKeys,
		saveKeys,
		getAgents,
		previewVoice,
		stopVoicePreview,
		options: currentOptions,
	};
}

module.exports = { create, dataRoot, locateScript, PLUGIN_VERSION };
