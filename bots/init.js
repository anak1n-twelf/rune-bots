const Utf8 = require("./utf8");
// Bots: persistent bots built on OpenCode agents, after Rakazo and OpenBot. A bot is an agent with a face, one
// continuous session (opened in the main view), a memory, skills and routines (OpenCode automations). The plugin adds
// an icon-only left-sidebar section, a settings-style panel per bot, a new-bot dialog and a settings page.

const plugin = require("@opencode/plugin");
const Model = require("./model");
const Routines = require("./routines");
const Chat = require("./chat");
const View = require("./view");
const Avatar = require("./avatar");
const AgentFile = require("./agentfile");
const Workspace = require("./workspace");
const Team = require("./team");

// The phone feature in call/ is internal and optional: a missing folder, a broken module or an older host leaves the
// plugin exactly as it was (the .luau tree has no call feature on purpose).
let Call = null;
try {
	Call = require("./call/plugin");
} catch (e) {
	Call = null;
}

const PANEL = "bots";

// Seconds on a monotonic clock for animation and burst timing (the Luau code used os.clock).
function clock() {
	return Utf8.clock();
}

// Cuts `text` to at most `limit` UTF-8 bytes, never inside a character. Returns the whole text when it already fits.
function cutBytes(text, limit) {
	let bytes = 0;
	let out = "";
	for (const ch of text) {
		const code = ch.codePointAt(0);
		const size = code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
		if (bytes + size > limit) {
			break;
		}
		bytes += size;
		out += ch;
	}
	return out;
}

/**
 * @typedef {{ state: string, since: number, prev: string | null, prevAge: number, changed: number, busySince: number, wasBusy: boolean }} Live
 */

module.exports = plugin.defineWindow((ctx) => {
	const i18n = ctx.GetService("I18n");
	const server = ctx.GetService("Server");
	const layout = ctx.GetService("Layout");
	const store = ctx.GetService("Store");
	const toast = ctx.GetService("Toast");
	const sessions = ctx.GetService("Sessions");
	const process = ctx.GetService("Process");
	const models = ctx.GetService("Models");
	const system = ctx.GetService("System");

	// Pin the file and path backends from the host's OS before any bot write. "App" is absent on older hosts, so guard
	// the read: each backend then keeps its own PowerShell-first probe as the fallback. setPlatform ignores values it
	// does not know ("macos", "web"), so those also fall back to the probe.
	let value;
	try {
		const app = ctx.GetService("App");
		value = app != null ? app.Platform : undefined;
	} catch (e) {
		// No App service: the existing probe decides the backend. setPlatform below ignores undefined.
	}
	AgentFile.setPlatform(value);
	Workspace.setPlatform(value);
	try {
		AgentFile.setHttp(ctx.GetService("Http"));
	} catch (e) {
		// No Http service: remote bots mode stays unavailable; local files still work.
	}

	Avatar.setImages(ctx.GetService("Images"));

	function t(key, args) {
		return i18n.T(key, args);
	}

	// Everything the call feature says goes to one place: the host log, prefixed so a line is easy to find. Console may
	// be absent, so the read is guarded. Never given a secret: the bridge token is logged by length only.
	function logCall(message) {
		try {
			const con = ctx.GetService("Console");
			if (con != null && typeof con.Warn === "function") {
				con.Warn("bots call: " + message);
			}
		} catch (e) {
			// No Console service: nothing else to write to.
		}
	}

	const deps = { server, toast, t, models, log: logCall, remoteChat: (method, path, body, timeout) => AgentFile.remoteOpenCodeCall(method, path, body, timeout) };
	// The optional call feature (call/): created below, after every helper it needs exists.
	let call = null;
	const bots = store.Value("bots", {});
	const prefs = store.Value("prefs", { sidebarSize: "medium", followPointer: true, defaultMaterial: "solid", recent: [] });
	AgentFile.setRemote({ url: getPrefs().botsRemoteUrl, token: getPrefs().botsRemoteToken });
	const changed = ctx.CreateSignal();
	let agentsVersion = 0;
	const anim = ctx.CreateSignal();
	let disposed = false;
	ctx.Disposing.Connect(() => {
		disposed = true;
	});

	// The store hands records back as data objects: their lists (memories, archive, open work, skills, history) are
	// index-keyed, not arrays, so for...of, spread and .length fail on them. Every reader downstream gets plain arrays
	// from here instead. The result is cached while the store keeps returning the same value, so identity stays stable
	// and writeFiles can still tell "compaction changed nothing" by comparing references.
	let botsCache = { source: null, value: {} };
	function getBots() {
		const value = bots.Get();
		const source = typeof value === "object" && value !== null ? value : {};
		if (botsCache.source === source) {
			return botsCache.value;
		}
		const normalized = {};
		for (const [id, bot] of Object.entries(source)) {
			normalized[id] = typeof bot === "object" && bot !== null ? Model.withLists(bot) : bot;
		}
		botsCache = { source, value: normalized };
		return normalized;
	}

	function setBots(nextBots) {
		bots.Set(nextBots);
		changed.Fire();
	}

	// A record written by an older build or hand-edited may miss fields; fill them once on load so render never indexes
	// undefined. The store is written back only when something actually changed.
	function normalizeBots() {
		const all = getBots();
		const nextBots = {};
		let dirty = false;
		for (const [id, value] of Object.entries(all)) {
			if (typeof value !== "object" || value === null) {
				dirty = true;
				continue;
			}
			const bot = { ...value };
			if (typeof bot.name !== "string") {
				bot.name = id;
				dirty = true;
			}
			if (typeof bot.avatarId !== "string" || !Model.AVATARS.includes(bot.avatarId)) {
				bot.avatarId = "cat";
				dirty = true;
			}
			if (typeof bot.color !== "string") {
				bot.color = Avatar.defaultColor(bot.avatarId);
				dirty = true;
			}
			if (typeof bot.createdAt !== "number") {
				bot.createdAt = Model.now();
				dirty = true;
			}
			if (typeof bot.memories !== "object" || bot.memories === null) {
				bot.memories = [];
				dirty = true;
			}
			// Bots created before bases existed keep base undefined; they inherit Build like new bots.
			if (bot.owned === true && bot.base !== "build" && bot.base !== "plan") {
				bot.base = "build";
				dirty = true;
			}
			nextBots[id] = bot;
		}
		if (dirty) {
			setBots(nextBots);
		}
	}
	normalizeBots();

	function getPrefs() {
		const value = prefs.Get();
		return typeof value === "object" && value !== null ? value : {};
	}

	function setPref(key, value) {
		const nextPrefs = { ...getPrefs() };
		nextPrefs[key] = value;
		prefs.Set(nextPrefs);
		changed.Fire();
	}

	// The call server's bridge token, made once per window: it goes in front of the OpenCode tools the server exposes.
	// Provider keys are not here any more: they live in call/.env, which the server loads itself when it starts.
	let bridgeToken = "";

	// The host's own random id. Measured builds answer with nothing usable (no string at all, or one shorter than the 16
	// characters the server wants), so the value is checked rather than trusted: up to four are joined, each stripped to
	// [A-Za-z0-9], and only 16 or more are accepted.
	function hostToken() {
		let id = "";
		for (let attempt = 0; attempt < 4; attempt++) {
			let part = null;
			try {
				part = system.RandomId();
			} catch (e) {
				part = null;
			}
			if (typeof part === "string") {
				id += part.replace(/[^A-Za-z0-9]/g, "");
			}
			if (id.length >= 16) {
				break;
			}
		}
		return id;
	}

	// 24 random hex characters plus the clock's low bits: 32 characters, the shape the server expects, and nothing that
	// came from a provider key.
	function fallbackToken() {
		let hex = "";
		while (hex.length < 24) {
			hex += Math.floor(Math.random() * 0x100000000)
				.toString(16)
				.padStart(8, "0");
		}
		return (hex.slice(0, 24) + Date.now().toString(16).slice(-8)).slice(0, 32);
	}

	function getBridgeToken() {
		if (bridgeToken === "") {
			let token = "";
			try {
				token = hostToken();
			} catch (e) {
				token = "";
			}
			if (token.length < 16) {
				token = fallbackToken();
			}
			bridgeToken = token;
			// Length only, never the token itself: this is the shared host log.
			deps.log("bridge token length " + String(bridgeToken.length));
		}
		return bridgeToken;
	}

	function selectedBot() {
		const all = getBots();
		const id = getPrefs().selected;
		if (typeof id === "string" && all[id] != null) {
			return all[id];
		}
		const first = Object.values(all)[0];
		return first ?? null;
	}

	function updateBot(id, patch) {
		const all = getBots();
		const current = all[id];
		if (current == null) {
			return;
		}
		const nextBot = { ...current };
		for (const [key, value] of Object.entries(patch)) {
			nextBot[key] = value;
		}
		const nextBots = { ...all };
		nextBots[id] = nextBot;
		setBots(nextBots);
	}

	// Layout.OpenSession is fork-only: the official Rune 1.15 reports the same contract but has no such method. Probe
	// the call so the plugin stays natural to both hosts.
	function openSession(id) {
		try {
			layout.OpenSession(id);
			return true;
		} catch (e) {
			return false;
		}
	}

	// The official host exposes Tabs.Open, which opens/focuses a session tab and closes Settings; Layout.OpenSession is
	// fork-only. Prefer Tabs so clicking a bot always lands in its chat.
	function openTab(id) {
		let tabs;
		try {
			tabs = ctx.GetService("Tabs");
		} catch (e) {
			return false;
		}
		if (tabs == null || typeof tabs.Open !== "function") {
			return false;
		}
		let opened = true;
		let tabId;
		try {
			tabId = tabs.Open({ sessionId: id, focus: true });
		} catch (e) {
			opened = false;
		}
		return opened && tabId != null;
	}

	// A press on a bot that has no chat yet is "talk to it", not "open its settings": the chat is made first and
	// opened, exactly as the panel's Start chat button does. A second press while the first is still creating (the
	// host has to register the folder and the session) joins the one in flight instead of making a second chat.
	const starting = {};

	// Opening a chat is also what tells the sidebar which bots matter: the grid is capped, so the ones in view are the
	// main bot and the last ones used. One prefs write carries both, as before (recent list first, the newest on top,
	// never longer than a few screens' worth).
	function rememberBot(id) {
		const current = getPrefs();
		const recent = [id];
		for (const entry of Model.toList(current.recent)) {
			if (entry !== id && recent.length < 40) {
				recent.push(entry);
			}
		}
		prefs.Set({ ...current, selected: id, recent });
		changed.Fire();
	}

	// The key of the listed server that hosts remote bots: exact endpoint match
	// with the companion's reported OpenCode URL when possible, else the port,
	// else the only non-local server listed. Null when ambiguous or unavailable.
	async function remoteServerKey() {
		let servers;
		try {
			servers = ctx.GetService("Servers");
		} catch (e) {
			return null;
		}
		if (!servers || typeof servers.List !== "function") {
			return null;
		}
		const entries = servers.List() || [];
		const info = typeof AgentFile.remoteInfo === "function" ? await AgentFile.remoteInfo() : null;
		const wanted = info != null && typeof info.openCodeUrl === "string" ? info.openCodeUrl.replace(/\/+$/, "") : "";
		if (wanted !== "" && typeof servers.Endpoint === "function") {
			const endpointOf = (key) => {
				try {
					const ep = servers.Endpoint(key);
					return ep != null && typeof ep.url === "string" ? ep.url.replace(/\/+$/, "") : "";
				} catch (e) {
					return "";
				}
			};
			const byUrl = entries.filter((e) => endpointOf(e.key) === wanted);
			if (byUrl.length === 1) {
				return byUrl[0].key;
			}
			const port = (wanted.match(/:(\d+)\/?$/) || [])[1];
			if (port) {
				const byPort = entries.filter((e) => endpointOf(e.key).endsWith(":" + port));
				if (byPort.length === 1) {
					return byPort[0].key;
				}
			}
		}
		const remotes = entries.filter((e) => e != null && e.isLocal !== true);
		return remotes.length === 1 ? remotes[0].key : null;
	}

	// A bot's chat lives on its own server: switching the window to that server
	// before opening the tab is what makes the click land in the chat instead of
	// on a "session not found on this server" tab. No-op without a known key.
	async function connectBotServer(bot) {
		let servers;
		try {
			servers = ctx.GetService("Servers");
		} catch (e) {
			return;
		}
		if (!servers || typeof servers.Connect !== "function" || typeof servers.Current !== "function") {
			return;
		}
		let key = typeof bot.serverKey === "string" && bot.serverKey !== "" ? bot.serverKey : null;
		if (key == null) {
			if (!(typeof AgentFile.isRemote === "function" && AgentFile.isRemote())) {
				return;
			}
			key = await remoteServerKey();
			if (key != null && getBots()[bot.id] != null) {
				updateBot(bot.id, { serverKey: key });
			}
		}
		if (key == null || servers.Current() === key) {
			return;
		}
		try {
			servers.Connect(key);
		} catch (e) {}
	}

	async function openChat(bot) {
		await connectBotServer(bot);
		rememberBot(bot.id);
		if (bot.sessionId == null) {
			if (starting[bot.id] === true) {
				return;
			}
			starting[bot.id] = true;
			try {
				await startChat(bot);
			} catch (e) {
				fail(errorText(e));
			} finally {
				delete starting[bot.id];
			}
			return;
		}
		if (openTab(bot.sessionId)) {
			// The bot's settings tab is listed beside its chat without taking the view (Rakazo's right-hand panel).
			try {
				layout.OpenPanel(PANEL, { sessionId: bot.sessionId, background: true });
			} catch (e) {
				// Panel listing is cosmetic; the chat is already open.
			}
		} else if (openSession(bot.sessionId)) {
			try {
				layout.OpenPanel(PANEL, { sessionId: bot.sessionId, background: true });
			} catch (e) {
				// Same as above.
			}
		} else {
			let openedPanel = false;
			try {
				layout.OpenPanel(PANEL, { sessionId: bot.sessionId });
				openedPanel = true;
			} catch (e) {
				openedPanel = false;
			}
			if (!openedPanel) {
				try {
					layout.OpenPanel(PANEL);
				} catch (e) {
					// The chat itself is what matters; without a panel the bot still opens from its tab.
				}
			}
		}
	}

	async function writeFiles(bot) {
		const memories = bot.memories;
		if (memories != null) {
			const compacted = Model.compact(memories);
			if (compacted !== memories) {
				const copy = { ...bot };
				copy.memories = compacted;
				updateBot(bot.id, { memories: compacted });
				bot = copy;
			}
		}
		return await AgentFile.write(process, bot, getPrefs().mainBot === bot.id, {
			call: call != null && call.available() === true,
		});
	}

	// Serializes writes per bot: never two at once for the same id. A request that arrives while one runs marks the id
	// dirty; when it finishes, the latest record (re-read from the store) is written again. `fallback` covers a bot
	// created but not stored yet.
	const writing = {};
	const pendingWriteBots = {};
	async function writeBot(id, fallback) {
		if (writing[id]) {
			pendingWriteBots[id] = true;
			return null;
		}
		writing[id] = true;
		let err = null;
		let explicit = fallback;
		do {
			pendingWriteBots[id] = false;
			let bot = getBots()[id];
			if (bot == null && explicit != null) {
				bot = explicit;
				explicit = null;
			}
			if (bot == null) {
				break;
			}
			err = await writeFiles(bot);
		} while (pendingWriteBots[id]);
		delete writing[id];
		return err;
	}

	function refreshAgents() {
		agentsVersion += 1;
		changed.Fire();
	}

	// The parent folder from Settings, or %USERPROFILE%\OpenCode Bots the first time a bot needs one.
	// Returns [root, err].
	async function botsRoot() {
		// App is optional: resolve the shared platform before trim/isAbsolute below, which cannot yield.
		Workspace.setPlatform(await AgentFile.platform(process));
		const saved = getPrefs().botsRoot;
		let root = typeof saved === "string" ? Workspace.trim(saved) : "";
		if (typeof AgentFile.isRemote === "function" && AgentFile.isRemote() && root !== "" && !Workspace.isAbsolute(root)) {
			// A bots folder saved by local mode (e.g. a Windows path) is not a server
			// path: fall through to the companion default root instead of failing.
			root = "";
		}
		if (root === "") {
			root = await Workspace.defaultRoot(process);
			if (root === "") {
				return [null, t("workspace.noHome")];
			}
			const err = await Workspace.ensure(process, root);
			if (err != null) {
				return [null, err];
			}
			setPref("botsRoot", root);
		}
		if (!Workspace.isAbsolute(root)) {
			return [null, t("workspace.badRoot")];
		}
		return [root, null];
	}

	// Makes <root>\<agentId>, registers it, and refuses it when OpenCode still calls a parent the project.
	// `existing` keeps a bot in the folder it already has when the parent setting changes.
	// Returns [directory, err].
	async function prepareFolder(agentId, name, existing) {
		// Same reason as botsRoot: trim/join/same run before the first async refresh when a root is already saved.
		Workspace.setPlatform(await AgentFile.platform(process));
		if (!Workspace.safeChild(agentId)) {
			return [null, t("workspace.badRoot")];
		}
		let directory = typeof existing === "string" ? Workspace.trim(existing) : "";
		if (directory === "") {
			const [root, rootErr] = await botsRoot();
			if (rootErr != null || root == null) {
				return [null, rootErr];
			}
			directory = Workspace.join(root, agentId);
		}
		const made = await Workspace.ensure(process, directory);
		if (made != null) {
			return [null, made];
		}
		const [loc, locErr] = await Chat.location(deps, directory);
		if (locErr != null || loc == null) {
			return [null, locErr ?? t("workspace.notRegistered")];
		}
		const own = Workspace.same(loc.projectDirectory, directory) || Workspace.same(loc.canonical, directory);
		if (!own) {
			const parent = loc.projectDirectory !== "" ? loc.projectDirectory : loc.canonical;
			if (parent === "") {
				return [null, t("workspace.notRegistered")];
			}
			return [null, t("workspace.notOwn", { parent })];
		}
		if (loc.projectId !== "") {
			await Chat.renameProject(deps, loc.projectId, name);
		}
		return [directory, null];
	}

	function fail(message) {
		toast.Show({ title: t("toast.error"), description: message, variant: "error" });
	}

	async function startChat(bot) {
		await connectBotServer(bot);
		const [directory, folderErr] = await prepareFolder(bot.agentId, bot.name, bot.directory);
		if (folderErr != null || directory == null) {
			toast.Show({ title: t("toast.error"), description: folderErr ?? t("workspace.notRegistered"), variant: "error" });
			return;
		}
		const [sessionId, err] = await Chat.createSession(deps, bot.agentId, directory);
		if (err != null || sessionId == null) {
			toast.Show({ title: t("toast.error"), description: err ?? t("toast.noSession"), variant: "error" });
			return;
		}
		await Chat.renameSession(deps, sessionId, bot.name);
		const all = getBots();
		const nextBots = { ...all };
		const updated = { ...bot };
		updated.sessionId = sessionId;
		updated.directory = directory;
		nextBots[bot.id] = updated;
		setBots(nextBots);
		openChat(updated);
	}

	/** @type {Record<string, Live>} */
	const live = {};
	let hovered = null;

	function liveOf(bot) {
		let entry = live[bot.id];
		if (entry == null) {
			const now = clock();
			entry = { state: "idle", since: now, prev: null, prevAge: 0, changed: now - 10, busySince: 0, wasBusy: false };
			live[bot.id] = entry;
		}
		return entry;
	}

	function setState(entry, state, now) {
		if (entry.state !== state) {
			entry.prev = entry.state;
			entry.prevAge = now - entry.since;
			entry.state = state;
			entry.since = now;
			entry.changed = now;
		}
	}

	// The bot's state from its session: waiting while it needs the user, thinking then working while a turn runs,
	// done for a while after it, blocked when the turn failed, idle otherwise. "waiting" needs the detailed status
	// (1.15+); on 1.13 the busy and lastErrorStatus pair drives the rest as before.
	function tickLive() {
		const now = clock();
		let changed = false;
		let busyAny = false;
		for (const bot of Object.values(getBots())) {
			const entry = liveOf(bot);
			const before = entry.state;
			const session = bot.sessionId != null ? sessions.Get(bot.sessionId) : null;
			const status = session != null && typeof session.status === "string" ? session.status : null;
			const waiting = status === "waiting-permission" || status === "waiting-question";
			const busy = session != null && (session.busy === true || status === "busy");
			if (waiting) {
				if (!entry.wasBusy) {
					entry.busySince = now;
				}
				setState(entry, "waiting", now);
			} else if (busy) {
				// A turn resuming after a permission or a question starts its thinking beat again.
				if (!entry.wasBusy || entry.state === "waiting") {
					entry.busySince = now;
				}
				setState(entry, now - entry.busySince < 2.2 ? "thinking" : "working", now);
			} else if (entry.wasBusy) {
				const failed = status === "error" || (session != null && session.lastErrorStatus != null);
				setState(entry, failed ? "blocked" : "done", now);
			} else if (status === "error") {
				setState(entry, "blocked", now);
			} else if (entry.state === "waiting") {
				setState(entry, "idle", now);
			} else if (entry.state === "done" && now - entry.since > 8) {
				setState(entry, "idle", now);
			}
			if (entry.wasBusy !== (busy || waiting)) {
				changed = true;
			}
			entry.wasBusy = busy || waiting;
			if (entry.state !== before) {
				changed = true;
			}
			if (entry.wasBusy) {
				busyAny = true;
			}
		}
		if (Avatar.pending()) {
			// A requested frame is still decoding (or was just re-requested after the host evicted
			// its id): keep repainting until it settles, even with an idle fleet.
			busyAny = true;
		}
		return { changed: changed, busy: busyAny };
	}

	function statusOf(bot) {
		return liveOf(bot).state;
	}

	// Five clicks inside 1.2 s celebrate with the avatar's own `done` pose (spin, lift, ribbons).
	const bursts = {};
	function bumpBot(id) {
		const now = clock();
		let burst = bursts[id];
		if (burst == null || now - burst.last > 2.0) {
			burst = { count: 0, last: now, untilAt: 0 };
		}
		burst.count += 1;
		burst.last = now;
		if (burst.count >= 4 && burst.untilAt <= now) {
			burst.count = 0;
			burst.untilAt = now + 2.5;
		}
		bursts[id] = burst;
		anim.Fire();
	}

	// A press opens the chat; a second press on the same bot within DOUBLE_PRESS seconds also brings the bot's panel
	// (its settings tab beside the chat) to the front. Rune reports presses only, so the double click is timed here.
	const DOUBLE_PRESS = 0.4;
	const lastPress = {};
	function pressBot(bot) {
		const now = clock();
		const previous = lastPress[bot.id];
		const double = previous != null && now - previous <= DOUBLE_PRESS;
		if (double) {
			delete lastPress[bot.id];
		} else {
			lastPress[bot.id] = now;
		}
		bumpBot(bot.id);
		openChat(bot);
		if (double) {
			const sessionId = (getBots()[bot.id] ?? bot).sessionId;
			if (sessionId != null) {
				try {
					layout.OpenPanel(PANEL, { sessionId });
				} catch (e) {
					// The chat is already open; the panel is the extra.
				}
			}
		}
	}

	// Returns [state, age, blend]: the view reads it as `const [state, age, blend] = deps.animation(bot)`.
	function animation(bot) {
		const now = clock();
		const burst = bursts[bot.id];
		if (burst != null && burst.untilAt > now) {
			return ["done", now - (burst.untilAt - 2.5), null];
		}
		const entry = liveOf(bot);
		let blend = null;
		if (entry.prev != null && now - entry.changed < 0.4) {
			blend = { state: entry.prev, mood: "neutral", age: entry.prevAge, t: (now - entry.changed) / 0.4 };
		}
		return [entry.state, now - entry.since, blend];
	}

	// Where the pointer is over the bots row: which bot and which of its 3x3 cells. Rune reports only enter and leave,
	// so each tile is split into cells and the eyes follow the cell the pointer is in; the other bots look toward it.
	let pointer = null;
	function setHover(id, x, y) {
		if (id == null) {
			if (pointer != null) {
				pointer = null;
				hovered = null;
				anim.Fire();
			}
			return;
		}
		pointer = { id, x: x ?? 0, y: y ?? 0 };
		hovered = id;
		anim.Fire();
	}

	// The pointer over the bots section but not on a tile (the space around and between the bots, the heading). The
	// section-wide grid calls this; kept apart from `pointer` so a tile's leave and a band cell's enter, which can
	// arrive in either order, never cancel each other. The key identifies the cell, so a stale leave cannot clear a
	// newer enter.
	let band = null;
	function setBand(x, y, key) {
		if (x == null) {
			if (key == null || (band != null && band.key === key)) {
				band = null;
				anim.Fire();
			}
			return;
		}
		band = { key: key ?? "", x, y: y ?? 0 };
		anim.Fire();
	}

	// Only the tile that owns the pointer may clear it: moving between two cells fires leave and enter, and the leave
	// of the old cell must not undo the enter of the new one.
	function clearHover(id) {
		if (pointer != null && pointer.id === id) {
			pointer = null;
			hovered = null;
			anim.Fire();
		}
	}

	// `order` is the list of bot ids in the row, left to right.
	function gazeFor(bot, order) {
		if (getPrefs().followPointer === false) {
			return null;
		}
		const at = pointer;
		if (at == null) {
			const over = band;
			if (over == null) {
				return null;
			}
			// The tiles are one horizontal line: a bot looks toward the band cell from its own place on that line,
			// so the eyes reach the pointer in the empty space instead of only on the bot itself.
			// Positions are 1-based, as in the Luau source, so `index === 0` means "not in the row".
			let index = 0;
			for (let position = 0; position < order.length; position++) {
				if (order[position] === bot.id) {
					index = position + 1;
				}
			}
			if (index === 0 || order.length === 0) {
				return null;
			}
			const centre = ((index - 0.5) / order.length) * 2 - 1;
			const dx = (over.x - centre * 0.8) * 0.9;
			return {
				x: Math.max(-1, Math.min(1, dx)),
				y: over.y * 0.7,
				weight: 0.7,
			};
		}
		if (at.id === bot.id) {
			return { x: at.x, y: at.y, weight: 1 };
		}
		let mine = 0;
		let theirs = 0;
		for (let position = 0; position < order.length; position++) {
			const id = order[position];
			if (id === bot.id) {
				mine = position + 1;
			} else if (id === at.id) {
				theirs = position + 1;
			}
		}
		if (mine === 0 || theirs === 0) {
			return null;
		}
		return { x: theirs > mine ? 0.9 : -0.9, y: at.y * 0.5, weight: 0.8 };
	}

	// Waits until the server lists an agent whose file was just written (OpenCode watches its agents folder).
	async function waitAgent(id) {
		for (let attempt = 0; attempt < 20; attempt++) {
			server.Invalidate("/api/agent");
			const [json] = await Chat.request(deps, "GET", "/api/agent");
			for (const agent of Model.listOf(json)) {
				if (typeof agent === "object" && agent !== null && agent.id === id) {
					return true;
				}
			}
			await task.wait(0.5);
		}
		return false;
	}

	// Creates an owned bot: writes its files, waits for OpenCode to load the agent, then opens its session (or moves
	// spec.sessionId, an existing chat, onto the new agent). Async: it waits for the agent to load.
	async function createBot(spec) {
		const all = getBots();
		// An agent that already answers on /api/agent (made by hand, or a bot file from another install) is taken too:
		// its file must not be overwritten.
		const taken = {};
		for (const key of Object.keys(all)) {
			taken[key] = true;
		}
		server.Invalidate("/api/agent");
		const [json] = await Chat.request(deps, "GET", "/api/agent");
		for (const agent of Model.listOf(json)) {
			if (typeof agent === "object" && agent !== null && typeof agent.id === "string") {
				taken[agent.id] = true;
			}
		}
		// Adoption: an existing server agent (made by hand, or a bot file written by a
		// previous attempt whose record was never saved) becomes a bot as-is: its file
		// is left untouched and no wait for it to load is needed, because it already did.
		const adoptId = typeof spec.agentId === "string" ? spec.agentId.trim() : "";
		const adopting = adoptId !== "";
		let existingAgent = null;
		let canonicalId = adoptId;
		if (adopting) {
			if (adoptId.length > 64 || !/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(adoptId)) {
				fail(t("new.adoptInvalid"));
				return null;
			}
			if (all[adoptId] != null) {
				fail(t("new.adoptAlreadyBot"));
				return null;
			}
			// Resolved from the list already fetched above: the single-agent endpoint
			// is not supported by every server version, and some servers list agents
			// by name rather than id (match either, any case).
			const wanted = adoptId.toLowerCase();
			const listed = Model.listOf(json);
			existingAgent =
				(Array.isArray(listed) ? listed : []).find(
					(a) =>
						a != null &&
						typeof a === "object" &&
						((typeof a.id === "string" && a.id.toLowerCase() === wanted) ||
							(typeof a.name === "string" && a.name.toLowerCase() === wanted)),
				) ?? null;
			if (existingAgent == null) {
				fail(t("new.adoptNotFound"));
				return null;
			}
			// The record must point at the id the server uses, not at what was typed.
			const listedId = typeof existingAgent.id === "string" && existingAgent.id !== "" ? existingAgent.id : "";
			const listedName = typeof existingAgent.name === "string" && existingAgent.name !== "" ? existingAgent.name : "";
			canonicalId = listedId !== "" ? listedId : listedName !== "" ? listedName : adoptId;
		}
		const id = adopting ? canonicalId : Model.slug(spec.name, taken);
		const base = spec.base ?? "build";
		const bot = {
			id,
			agentId: id,
			base,
			sessionId: null,
			name: spec.name,
			avatarId: spec.avatarId,
			color: spec.color,
			material: spec.material,
			owned: true,
			description: spec.description ? spec.description : spec.name,
			instructions: spec.instructions,
			model: spec.model,
			permission: spec.permission ?? (base === "plan" ? "readonly" : "ask"),
			skillsMode: spec.skillsMode === "selected" ? "selected" : "all",
			skills: Array.isArray(spec.skills) ? spec.skills : [],
			ownSkills: Array.isArray(spec.ownSkills) ? spec.ownSkills : [],
			knowledge: Array.isArray(spec.knowledge) ? spec.knowledge : [],
			memories: spec.memories ?? [],
			history: [],
			routineMeta: spec.routineMeta ?? {},
			createdAt: spec.createdAt ?? Model.now(),
		};
		if (typeof AgentFile.isRemote === "function" && AgentFile.isRemote()) {
			const key = await remoteServerKey();
			if (key != null) {
				bot.serverKey = key;
			}
		}
		if (adopting) {
			bot.owned = false;
			bot.instructions = "";
			bot.model = Model.agentModel(existingAgent);
			if (!spec.avatarId) {
				bot.avatarId = "cat";
				bot.color = Avatar.defaultColor("cat");
			}
			if (!spec.name) {
				bot.name = canonicalId;
			}
			if (!spec.description) {
				bot.description = Model.agentDescription(existingAgent) || bot.name;
			}
		}
		const writeErr = await writeBot(id, bot);
		if (writeErr != null) {
			fail(writeErr);
			return null;
		}
		if (!adopting && !(await waitAgent(id))) {
			fail(t("toast.agentNotLoaded"));
			return null;
		}
		if (typeof spec.sessionId === "string") {
			const moveErr = await Chat.setAgent(deps, spec.sessionId, id);
			if (moveErr != null) {
				fail(moveErr);
				return null;
			}
			bot.sessionId = spec.sessionId;
		} else {
			const [directory, folderErr] = await prepareFolder(id, spec.name, null);
			if (folderErr != null || directory == null) {
				fail(folderErr ?? t("workspace.notRegistered"));
				const saved = { ...getBots() };
				saved[id] = bot;
				setBots(saved);
				refreshAgents();
				if (!spec.quiet) {
					setPref("selected", id);
				}
				return bot;
			}
			bot.directory = directory;
			const [sessionId, err] = await Chat.createSession(deps, id, directory);
			if (err != null || sessionId == null) {
				fail(err ?? t("toast.noSession"));
				return null;
			}
			await Chat.renameSession(deps, sessionId, spec.name);
			bot.sessionId = sessionId;
		}
		const nextBots = { ...getBots() };
		nextBots[id] = bot;
		setBots(nextBots);
		refreshAgents();
		if (!spec.quiet) {
			setPref("selected", id);
		}
		return bot;
	}

	// A bot adopted before adoption made copies: turn it into an owned one, keeping its chat, memory and routines.
	async function makeEditable(bot) {
		const [agentFound] = await Chat.agent(deps, bot.agentId);
		const agent = agentFound ?? {};
		const made = await createBot({
			name: bot.name,
			description: Model.agentDescription(agent),
			instructions: Model.agentInstructions(agent),
			model: Model.agentModel(agent),
			avatarId: bot.avatarId,
			color: bot.color,
			material: bot.material,
			memories: bot.memories,
			routineMeta: bot.routineMeta,
			sessionId: bot.sessionId,
			createdAt: bot.createdAt,
		});
		if (made != null) {
			const nextBots = { ...getBots() };
			delete nextBots[bot.id];
			setBots(nextBots);
			setPref("selected", made.id);
		}
		return made;
	}

	// Saves a bot and rewrites its files shortly after, once for a burst of edits.
	const pendingWrite = {};
	const pendingRename = {};
	function saveBot(id, patch, quiet) {
		const before = getBots()[id];
		if (before == null) {
			return;
		}
		if (patch.instructions != null && patch.instructions !== before.instructions && (before.instructions ?? "") !== "") {
			const history = [...(before.history ?? [])];
			history.unshift({ text: before.instructions ?? "", at: Model.now() });
			while (history.length > 10) {
				history.pop();
			}
			patch.history = history;
		}
		updateBot(id, patch);
		if (patch.name != null && patch.name !== before.name) {
			pendingRename[id] = true;
		}
		if (pendingWrite[id]) {
			return;
		}
		pendingWrite[id] = true;
		task.spawn(async () => {
			await task.wait(0.6);
			delete pendingWrite[id];
			const bot = getBots()[id];
			if (bot == null) {
				return;
			}
			if (pendingRename[id]) {
				delete pendingRename[id];
				const directory = bot.directory;
				const loc = typeof directory === "string" && directory !== "" ? (await Chat.location(deps, directory))[0] : null;
				if (
					loc != null &&
					typeof directory === "string" &&
					(Workspace.same(loc.projectDirectory, directory) || Workspace.same(loc.canonical, directory))
				) {
					await Chat.renameProject(deps, loc.projectId, bot.name);
				}
				if (bot.sessionId != null) {
					await Chat.renameSession(deps, bot.sessionId, bot.name);
				}
			}
			const err = await writeBot(id);
			server.Invalidate("/api/agent");
			refreshAgents();
			if (err != null) {
				fail(err);
			} else if (!quiet) {
				toast.Show({ title: t("toast.saved"), variant: "success" });
			}
		});
	}

	// Memory (Rakazo's MEMORY.md, OpenBot's agent memories). A topic key rewrites that fact and archives the old
	// line. Origin "manual" is the user's; automatic review and other bots do not replace or delete it.
	// Returns [saved, reason] with reason "secret" | "empty" | "protected".
	function addMemory(id, text, origin, by, topic) {
		const bot = getBots()[id];
		if (bot == null) {
			return [false, "empty"];
		}
		const [memories, archive, reason] = Model.remember(bot.memories ?? [], bot.archive ?? [], text, origin, topic, by);
		if (memories == null) {
			return [false, reason];
		}
		saveBot(id, { memories, archive }, origin !== "manual");
		return [true, null];
	}

	// Returns [saved, reason] with reason "empty" | "protected" | null.
	function editMemory(id, memoryId, patch, actor) {
		const bot = getBots()[id];
		if (bot == null) {
			return [false, "empty"];
		}
		const memories = [];
		let found = false;
		for (const memory of bot.memories ?? []) {
			if (memory.id === memoryId) {
				found = true;
				if (actor === "bot" && memory.origin === "manual") {
					return [false, "protected"];
				}
				if (patch != null) {
					const copy = { ...memory };
					for (const [key, value] of Object.entries(patch)) {
						copy[key] = value;
					}
					if (patch.essential != null && actor !== "bot") {
						copy.pinned = patch.essential === true;
					}
					memories.push(copy);
				}
			} else {
				memories.push(memory);
			}
		}
		if (!found) {
			return [false, null];
		}
		saveBot(id, { memories }, true);
		return [true, null];
	}

	// A turn is the user talking only when they wrote it: messages another bot sends, replies between bots and routine
	// runs are not the user and must never teach memories.
	function isUserTurn(message) {
		const text = Model.textOf(message);
		return !text.startsWith("[Message from bot ") && !text.startsWith("[Reply from bot ") && !text.startsWith("[Routine") && !text.startsWith("[Call request]");
	}

	// Learns the facts a bot writes at the end of a reply: the hidden <!-- remember topic: fact --> comment new replies
	// use, or the old <remember topic="..."> tag. Only a reply to the user's own message teaches; a reply to another bot
	// or to a routine does not. A session this window holds is read when its messages change; any other bot's session
	// (one a teammate or a routine talks to) every 15 s. The cursor only passes completed messages, so a reply still
	// streaming is read again once it is done.
	const reviewed = {};
	let reviewTick = 0;
	async function reviewMemories() {
		reviewTick += 1;
		for (const bot of Object.values(getBots())) {
			if (bot.sessionId != null) {
				const session = sessions.Get(bot.sessionId);
				let due = false;
				if (session != null) {
					due = !session.busy && reviewed[bot.id] !== session.messagesVersion;
					if (due) {
						reviewed[bot.id] = session.messagesVersion;
					}
				} else {
					due = reviewTick % 5 === 0;
				}
				if (due) {
					// 100, not 20: a long turn (many tool steps) can push the user message that started it out of a
					// smaller window, and then its final reply would not teach.
					const [messages] = await Chat.recent(deps, bot.sessionId, 100);
					const cursor = bot.memoryCursor ?? "";
					let newest = cursor;
					let userTurn = false;
					for (const message of messages) {
						const messageId = typeof message === "object" && message !== null ? String(message.id ?? "") : "";
						const role = Model.roleOf(message);
						// Only an assistant reply still streaming stops the scan, so the cursor does not pass it.
						const completed = typeof message.time === "object" && message.time !== null && message.time.completed != null;
						if (role === "assistant" && !completed) {
							break;
						}
						if (role === "user") {
							userTurn = isUserTurn(message);
						} else if (messageId > cursor && role === "assistant" && userTurn) {
							for (const fact of Model.rememberTags(Model.textOf(message))) {
								addMemory(bot.id, fact.text, "automatic", null, fact.topic);
							}
						}
						if (messageId > newest) {
							newest = messageId;
						}
					}
					if (newest !== cursor) {
						updateBot(bot.id, { memoryCursor: newest });
					}
				}
			}
		}
	}

	// The main bot (Rakazo's fleetManagement) may read and change the others; there is one at most. Both agent files
	// change: the main bot's prompt tells it so.
	function setMain(id) {
		const before = getPrefs().mainBot;
		setPref("mainBot", id);
		for (const botId of [before, id]) {
			const bot = typeof botId === "string" ? getBots()[botId] : null;
			if (bot != null) {
				task.spawn(async () => {
					await writeBot(bot.id);
					server.Invalidate("/api/agent");
				});
			}
		}
	}

	// What a new session must be told so a fresh chat does not start blind: the open work and the facts learned lately.
	// It lives in the record, not only in topics/handoff.md, so the agent file carries it; memory itself is only read.
	// Returns false when there is nothing to hand off.
	async function writeHandoff(bot) {
		const work = bot.openWork ?? [];
		const open = [];
		for (const item of work) {
			if (item.done !== true && Model.trim(item.text) !== "") {
				open.push(item);
			}
		}
		const memories = bot.memories ?? [];
		const recent = [];
		// The last ten memories (Luau: indices max(1, n - 9) .. n, here 0-based).
		for (let index = Math.max(0, memories.length - 10); index < memories.length; index++) {
			recent.push(memories[index]);
		}
		if (open.length === 0 && recent.length === 0) {
			return false;
		}
		const lines = ["# Handoff", Model.day(Model.now()), ""];
		if (open.length > 0) {
			lines.push("## Open work");
			for (const item of open) {
				lines.push(Model.workLine(item));
			}
			lines.push("");
		}
		if (recent.length > 0) {
			lines.push("## Recent facts");
			for (const memory of recent) {
				lines.push(Model.factLine(memory));
			}
			lines.push("");
		}
		if (open.length > 0) {
			lines.push("## Next");
			for (const item of open) {
				lines.push("- " + Model.oneLine(item.text));
			}
		}
		let text = lines.join("\n");
		// Model.HANDOFF_LIMIT is a byte budget, the same the memory gets: a brief, not a document. A long one is trimmed
		// at a line break so the markdown does not end mid-fact.
		const cut = cutBytes(text, Model.HANDOFF_LIMIT);
		if (cut !== text) {
			const lineEnd = cut.lastIndexOf("\n");
			text = lineEnd >= 0 ? cut.slice(0, lineEnd + 1) : cut;
		}
		updateBot(bot.id, { handoff: text, handoffAt: Model.now() });
		// Written before the session exists: the agent file the new session loads already carries the brief.
		await writeBot(bot.id);
		return true;
	}

	// Shared loader for OpenCode automations: Resource answers from cache and fetches in the background,
	// so handlers wait briefly for the read to land instead of mistaking "loading" for "no routines".
	async function loadAutomations(directory) {
		const version = changed.Version();
		let path = "/api/experimental/automation";
		if (typeof directory === "string" && directory !== "") {
			path = path + "?directory=" + server.EncodeUri(directory);
		}
		server.Invalidate("/api/experimental/automation");
		for (let attempt = 0; attempt < 30; attempt++) {
			if (server.Resource(path, version).status !== "loading") {
				break;
			}
			await task.wait(0.1);
		}
		return Chat.automations(deps, directory, version);
	}

	// Recreates a bot's active/paused routines on its new session (same schedule, prompt and paused state)
	// before removing the old ones, so routines keep landing in the bot's current chat.
	async function migrateAutomations(bot, oldSessionId, newSessionId, directory) {
		const meta = { ...(bot.routineMeta ?? {}) };
		if (oldSessionId == null || newSessionId == null || oldSessionId === newSessionId) {
			return meta;
		}
		const [automations, listErr] = await loadAutomations(directory);
		if (listErr != null) {
			const lower = listErr.toLowerCase();
			if (!(lower.includes("disabled") || lower.includes("403") || lower.includes("404"))) {
				fail(listErr);
			}
			return meta;
		}
		let changedMeta = false;
		for (const automation of automations) {
			if (typeof automation !== "object" || automation === null || typeof automation.id !== "string") {
				continue;
			}
			const owned = automation.sessionID === oldSessionId || meta[automation.id] != null;
			if (!owned || automation.status === "done") {
				continue;
			}
			const stored = meta[automation.id];
			const trigger = automation.trigger && typeof automation.trigger === "object" && typeof automation.trigger.type === "string"
				? automation.trigger
				: stored != null ? Routines.trigger(stored)[0] : null;
			const prompt = typeof automation.action === "object" && automation.action !== null && typeof automation.action.prompt === "string"
				? automation.action.prompt
				: "";
			if (trigger == null || prompt === "") {
				continue;
			}
			const runIn = Routines.runInOf(
				stored != null && stored.runIn != null
					? stored.runIn
					: (typeof automation.action === "object" && automation.action !== null && automation.action.to && automation.action.to.subagent != null ? "subagent" : "chat"),
			);
			const name = String(automation.name ?? automation.id);
			const [createErr, newId] = await Chat.createAutomation(
				deps,
				name,
				prompt,
				trigger,
				newSessionId,
				runIn,
				bot.agentId,
				directory,
			);
			if (createErr != null || typeof newId !== "string" || newId === "") {
				if (createErr != null) {
					fail(createErr);
				}
				continue;
			}
			const deleteErr = await Chat.deleteAutomation(deps, automation.id);
			if (deleteErr != null) {
				await Chat.deleteAutomation(deps, newId);
				fail(deleteErr);
				continue;
			}
			if (automation.status === "paused") {
				await Chat.automationAction(deps, "pause", newId);
			}
			const schedule = stored ?? Routines.fromTrigger(trigger);
			delete meta[automation.id];
			meta[newId] = {
				kind: schedule.kind,
				time: schedule.time,
				weekday: schedule.weekday,
				value: schedule.value,
				runIn,
			};
			changedMeta = true;
		}
		return changedMeta ? meta : (bot.routineMeta ?? {});
	}

	async function newConversation(bot) {
		const [directory, folderErr] = await prepareFolder(bot.agentId, bot.name, bot.directory);
		if (folderErr != null || directory == null) {
			fail(folderErr ?? t("workspace.notRegistered"));
			return;
		}
		const oldSessionId = bot.sessionId;
		await writeHandoff(bot);
		const [sessionId, err] = await Chat.createSession(deps, bot.agentId, directory);
		if (err != null || sessionId == null) {
			fail(err ?? t("toast.noSession"));
			return;
		}
		await Chat.renameSession(deps, sessionId, bot.name);
		let routineMeta = bot.routineMeta;
		try {
			routineMeta = await migrateAutomations(bot, oldSessionId, sessionId, directory);
		} catch (e) {
			fail(errorText(e));
		}
		updateBot(bot.id, { sessionId, directory, routineMeta });
		const fresh = getBots()[bot.id];
		if (fresh != null) {
			openChat(fresh);
		}
	}

	// Existing chats stay where they were until this runs. A bot that already has a folder keeps it.
	async function moveChat(bot) {
		if (bot.sessionId == null) {
			await startChat(bot);
			return;
		}
		const [directory, folderErr] = await prepareFolder(bot.agentId, bot.name, bot.directory);
		if (folderErr != null || directory == null) {
			fail(folderErr ?? t("workspace.notRegistered"));
			return;
		}
		const err = await Chat.moveSession(deps, bot.sessionId, directory);
		if (err != null) {
			fail(err);
			return;
		}
		await Chat.renameSession(deps, bot.sessionId, bot.name);
		updateBot(bot.id, { directory });
		toast.Show({ title: t("workspace.moved"), variant: "success" });
	}

	async function setRemoteBots(url, token) {
		const cleanUrl = typeof url === "string" ? url.trim().replace(/\/+$/, "") : "";
		const cleanToken = typeof token === "string" ? token.trim() : "";
		AgentFile.setRemote({ url: cleanUrl, token: cleanToken });
		setPref("botsRemoteUrl", cleanUrl === "" ? undefined : cleanUrl);
		setPref("botsRemoteToken", cleanToken === "" || cleanUrl === "" ? undefined : cleanToken);
		toast.Show({ title: t("toast.saved"), variant: "success" });
		return true;
	}

	async function setBotsRoot(path) {
		const root = Workspace.trim(path);
		if (root === "") {
			setPref("botsRoot", undefined);
			toast.Show({ title: t("toast.saved"), variant: "success" });
			return true;
		}
		if (typeof AgentFile.isRemote === "function" && AgentFile.isRemote() && (await AgentFile.platform(process)) === "linux" && !root.startsWith("/")) {
			fail(t("workspace.badRoot"));
			return false;
		}
		if (!Workspace.isAbsolute(root)) {
			fail(t("workspace.badRoot"));
			return false;
		}
		const err = await Workspace.ensure(process, root);
		if (err != null) {
			fail(err);
			return false;
		}
		setPref("botsRoot", root);
		toast.Show({ title: t("toast.saved"), variant: "success" });
		return true;
	}

	// Async: the host's folder picker is a Promise. Resolves to the picked path, or null.
	async function pickDirectory() {
		let workspace;
		try {
			workspace = ctx.GetService("Workspace");
		} catch (e) {
			fail(t("workspace.noPicker"));
			return null;
		}
		if (workspace == null) {
			fail(t("workspace.noPicker"));
			return null;
		}
		if (typeof workspace.PickDirectoryAsync !== "function") {
			fail(t("workspace.noPicker"));
			return null;
		}
		let path = null;
		let pickedOk = true;
		try {
			path = await workspace.PickDirectoryAsync({ title: t("workspace.pick") });
		} catch (e) {
			pickedOk = false;
		}
		if (pickedOk && typeof path === "string" && Workspace.trim(path) !== "") {
			return Workspace.trim(path);
		}
		return null;
	}

	async function runRoutine(bot, name, prompt) {
		if (bot.sessionId == null) {
			return;
		}
		// A routine run is not the user talking: the prefix keeps that turn from teaching memories.
		const body = prompt.startsWith("[Routine") ? prompt : "[Routine: " + name + "] " + prompt;
		const err = await Chat.send(deps, bot.sessionId, body);
		if (err != null) {
			fail(err);
		} else {
			toast.Show({ title: t("routines.ran", { name }), variant: "success" });
		}
	}

	function applyBehavior(bot) {
		saveBot(bot.id, {});
	}

	// Async: waits for the automation list to load before it deletes the bot's routines.
	async function removeBot(bot) {
		// Routines outlive the record: delete the bot's automations first so they stop firing. Errors are shown but do
		// not keep the bot from being removed.
		let directory = bot.directory;
		const sessionId = bot.sessionId;
		if ((typeof directory !== "string" || directory === "") && sessionId != null) {
			const session = sessions.Get(sessionId);
			directory = session != null && typeof session.directory === "string" ? session.directory : null;
		}
		const cleanupAutomations = async () => {
			const [automations, listErr] = await loadAutomations(directory);
			if (listErr != null) {
				// Automations off (403/404) means there is nothing to clean up; anything else is worth showing.
				const lower = listErr.toLowerCase();
				if (!(lower.includes("disabled") || lower.includes("403") || lower.includes("404"))) {
					fail(listErr);
				}
				return;
			}
			const meta = bot.routineMeta ?? {};
			for (const automation of automations) {
				if (typeof automation === "object" && automation !== null) {
					let owned = bot.sessionId != null && automation.sessionID === bot.sessionId;
					if (!owned && typeof automation.id === "string") {
						owned = meta[automation.id] != null;
					}
					if (owned && typeof automation.id === "string") {
						let deleted = true;
						let deleteErr = null;
						try {
							deleteErr = await Chat.deleteAutomation(deps, automation.id);
						} catch (e) {
							deleted = false;
							deleteErr = e;
						}
						if (!deleted) {
							fail(errorText(deleteErr));
						} else if (deleteErr != null) {
							fail(deleteErr);
						}
					}
				}
			}
		};
		try {
			await cleanupAutomations();
		} catch (e) {
			fail(errorText(e));
		}
		if (bot.owned === true) {
			const err = await AgentFile.remove(process, bot.agentId);
			if (err != null) {
				fail(err);
			}
		}
		const nextBots = { ...getBots() };
		delete nextBots[bot.id];
		delete live[bot.id];
		setBots(nextBots);
		setPref("selected", undefined);
		if (getPrefs().mainBot === bot.id) {
			setPref("mainBot", undefined);
		}
		server.Invalidate("/api/agent");
		refreshAgents();
	}

	// The message of a thrown error, or the value itself when it is not an Error.
	function errorText(e) {
		return e instanceof Error ? e.message : String(e);
	}

	// The BotRecord is the source of truth: rewrite every bot's files once on load, so a deleted or stale agent file
	// or MEMORY.md comes back.
	task.spawn(async () => {
		await AgentFile.home(process);
		for (const id of Object.keys(getBots())) {
			await writeBot(id);
		}
		server.Invalidate("/api/agent");
		refreshAgents();
	});

	task.spawn(async () => {
		while (!disposed) {
			await task.wait(3);
			try {
				await reviewMemories();
			} catch (e) {
				// Pcall-style: one bad session must not stop the review loop.
			}
		}
	});

	// Proactive compaction: at 65 % of the window the next turn spends its room on the old history, so the bot folds
	// it into a summary before the user has to think about it. Never in render, never while a turn runs, and at most
	// once every 10 minutes per session; 1.13 may not serve /compact (404) and the try swallows that quietly.
	const lastCompact = {};
	task.spawn(async () => {
		while (!disposed) {
			await task.wait(30);
			for (const bot of Object.values(getBots())) {
				const id = bot.sessionId;
				const session = id != null ? sessions.Get(id) : null;
				if (id != null && session != null && session.busy !== true) {
					const [used, limit] = Chat.contextOf(deps, session);
					// Wall-clock seconds: the CPU clock barely moves while the app waits between turns.
					const now = Math.floor(Date.now() / 1000);
					const last = lastCompact[id];
					if (limit > 0 && used / limit >= 0.65 && (last == null || now - last > 600)) {
						lastCompact[id] = now;
						try {
							await Chat.compact(deps, id);
						} catch (e) {
							// 404 on 1.13 is expected; ignore.
						}
					}
				}
			}
		}
	});

	// The 12 Hz animation clock only runs while the window has focus. The host reports focus changes; probe the signal
	// so the plugin also loads on a host without it.
	let focused = true;
	const focusSignal = ctx.FocusChanged;
	if (focusSignal != null && typeof focusSignal.Connect === "function") {
		try {
			focusSignal.Connect((hasFocus) => {
				focused = hasFocus;
				if (hasFocus) {
					const now = tickLive();
					if (now.changed || now.busy) {
						anim.Fire();
					}
				}
			});
		} catch (e) {
			// A host without focus reports: the clock simply keeps running.
		}
	}

	task.spawn(async () => {
		while (!disposed) {
			await task.wait(1 / 12);
			if (focused) {
				const any = Object.keys(getBots()).length > 0;
				if (any) {
					const now = tickLive();
					// An idle fleet has nothing to animate: firing here rebuilt every tile at 12 Hz for
					// a still picture (6-9 ms a tick). Fire only on a change, or while one is busy.
					if (now.changed || now.busy) {
						anim.Fire();
					}
				}
			}
		}
	});

	// Which slot the bot strip gets decides its shape: a wrapped grid in the sidebar, a single sideways row at the
	// window's bottom. 1.14 added sidebar sections; older builds keep the bottom slot.
	const contractMatch = /^(\d+)\.(\d+)/.exec(ctx.contract);
	const has114 = contractMatch != null && Number(contractMatch[1]) === 1 && Number(contractMatch[2]) >= 14;

	// Held in a variable so the optional call module can be attached after it is created (the panel reads deps.call).
	// --- Per-bot knowledge docs, bot-owned skills, and shareable templates ---
	async function uploadKnowledge(botId) {
		const bot = getBots()[botId];
		if (bot == null) {
			return false;
		}
		const [paths, pickErr] = await AgentFile.pickFiles(process, { title: t("knowledge.upload") });
		if (pickErr != null) {
			fail(pickErr);
			return false;
		}
		if (!Array.isArray(paths) || paths.length === 0) {
			return false;
		}
		const existing = Array.isArray(bot.knowledge) ? bot.knowledge.slice() : [];
		const room = Math.max(0, Model.KNOWLEDGE_MAX_FILES - existing.length);
		if (room === 0) {
			fail(t("knowledge.limit", { max: Model.KNOWLEDGE_MAX_FILES }));
			return false;
		}
		const [added, impErr] = await AgentFile.importKnowledgeFiles(process, bot.agentId, paths.slice(0, room));
		if (impErr != null) {
			fail(impErr);
			return false;
		}
		if (added.length === 0) {
			return false;
		}
		const byName = new Map();
		for (const d of existing) {
			if (d && typeof d.name === "string") {
				byName.set(d.name, d);
			}
		}
		for (const d of added) {
			byName.set(d.name, d);
		}
		const next = Array.from(byName.values()).slice(0, Model.KNOWLEDGE_MAX_FILES);
		const idxErr = await AgentFile.writeKnowledgeDocs(process, bot.agentId, [], next);
		if (idxErr != null) {
			fail(idxErr);
			return false;
		}
		await saveBot(botId, { knowledge: next }, true);
		toast.Show({ title: t("knowledge.title"), description: t("knowledge.uploaded", { n: added.length }), variant: "success" });
		return true;
	}

	async function addKnowledgeNote(botId, rawName, content) {
		const bot = getBots()[botId];
		if (bot == null) {
			return false;
		}
		const fname = Model.knowledgeFileName(rawName);
		const body = String(content ?? "").trim();
		if (fname === "" || body === "") {
			fail(t("knowledge.noteInvalid"));
			return false;
		}
		if (body.length > Model.KNOWLEDGE_MAX_BYTES) {
			fail(t("knowledge.tooLarge"));
			return false;
		}
		const existing = Array.isArray(bot.knowledge) ? bot.knowledge.slice() : [];
		const entry = { name: fname, size: body.length, summary: Model.knowledgeSummary(body), addedAt: Date.now() };
		const next = existing.filter((d) => d && d.name !== fname);
		if (next.length >= Model.KNOWLEDGE_MAX_FILES) {
			fail(t("knowledge.limit", { max: Model.KNOWLEDGE_MAX_FILES }));
			return false;
		}
		next.push(entry);
		const err = await AgentFile.writeKnowledgeDocs(process, bot.agentId, [{ name: fname, content: body }], next);
		if (err != null) {
			fail(err);
			return false;
		}
		await saveBot(botId, { knowledge: next }, true);
		toast.Show({ title: t("knowledge.title"), description: t("knowledge.saved", { name: fname }), variant: "success" });
		return true;
	}

	async function removeKnowledge(botId, name) {
		const bot = getBots()[botId];
		if (bot == null) {
			return false;
		}
		const next = (Array.isArray(bot.knowledge) ? bot.knowledge : []).filter((d) => d && d.name !== name);
		const err = await AgentFile.removeKnowledgeDoc(process, bot.agentId, name, next);
		if (err != null) {
			fail(err);
			return false;
		}
		await saveBot(botId, { knowledge: next }, true);
		return true;
	}

	async function createBotSkill(botId, spec) {
		const bot = getBots()[botId];
		if (bot == null) {
			return false;
		}
		const name = Model.trim(spec && spec.name ? spec.name : "");
		const description = Model.trim(spec && spec.description ? spec.description : "");
		const body = Model.trim(spec && spec.body ? spec.body : "");
		if (name === "" || body === "") {
			fail(t("skills.own.invalid"));
			return false;
		}
		const skillId = Model.skillSlug(bot.id, name);
		const md = Model.skillMarkdown(skillId, name, description || name, body);
		const err = await AgentFile.writeBotSkill(process, skillId, md);
		if (err != null) {
			fail(err);
			return false;
		}
		const own = (Array.isArray(bot.ownSkills) ? bot.ownSkills : []).filter((s) => s && s.id !== skillId);
		own.push({ id: skillId, name, description: description || name, body });
		const skills = (Array.isArray(bot.skills) ? bot.skills : []).filter((s) => s !== skillId);
		skills.push(skillId);
		server.Invalidate("/api/skill");
		await saveBot(botId, { ownSkills: own, skillsMode: "selected", skills }, true);
		toast.Show({ title: t("skills.title"), description: t("skills.own.created", { name }), variant: "success" });
		return true;
	}

	async function removeBotSkill(botId, skillId) {
		const bot = getBots()[botId];
		if (bot == null) {
			return false;
		}
		const err = await AgentFile.removeBotSkill(process, skillId);
		if (err != null) {
			fail(err);
			return false;
		}
		const own = (Array.isArray(bot.ownSkills) ? bot.ownSkills : []).filter((s) => s && s.id !== skillId);
		const skills = (Array.isArray(bot.skills) ? bot.skills : []).filter((s) => s !== skillId);
		server.Invalidate("/api/skill");
		await saveBot(botId, { ownSkills: own, skills }, true);
		return true;
	}

	async function exportTemplate(botId) {
		const bot = getBots()[botId];
		if (bot == null) {
			return false;
		}
		const [docs, readErr] = await AgentFile.readKnowledgePack(process, bot.agentId);
		if (readErr != null) {
			fail(readErr);
			return false;
		}
		const tpl = Model.buildTemplate(bot, docs, Array.isArray(bot.ownSkills) ? bot.ownSkills : []);
		const [dest, pickErr] = await AgentFile.pickSaveFile(process, bot.id + ".bot.json", t("template.export"));
		if (pickErr != null) {
			fail(pickErr);
			return false;
		}
		if (!dest) {
			return false;
		}
		const writeErr = await AgentFile.writeTextFile(process, dest, JSON.stringify(tpl, null, 2));
		if (writeErr != null) {
			fail(writeErr);
			return false;
		}
		toast.Show({ title: t("template.export"), description: t("template.exported", { name: bot.name }), variant: "success" });
		return true;
	}

	async function importTemplate() {
		const [paths, pickErr] = await AgentFile.pickFiles(process, {
			title: t("template.import"),
			filter: "Rune Bot Template (*.bot.json;*.json)|*.bot.json;*.json|All files (*.*)|*.*",
			multi: false,
		});
		if (pickErr != null) {
			fail(pickErr);
			return null;
		}
		if (!Array.isArray(paths) || paths.length === 0) {
			return null;
		}
		const [raw, readErr] = await AgentFile.readTextFile(process, paths[0]);
		if (readErr != null) {
			fail(readErr);
			return null;
		}
		const [tpl, parseErr] = Model.parseTemplate(raw);
		if (parseErr != null || tpl == null) {
			fail(parseErr ?? t("template.invalid"));
			return null;
		}
		const created = await createBot({
			name: tpl.name,
			description: tpl.description,
			instructions: tpl.instructions,
			avatarId: tpl.avatarId,
			material: tpl.material,
			color: tpl.color || Avatar.defaultColor(tpl.avatarId),
			base: tpl.base,
			permission: tpl.permission,
			skillsMode: tpl.skillsMode,
			skills: tpl.skills,
		});
		if (created == null) {
			return null;
		}
		const ownSkills = [];
		const skillIds = (Array.isArray(tpl.skills) ? tpl.skills : []).slice();
		for (const s of tpl.ownSkills ?? []) {
			const sid = Model.skillSlug(created.id, s.name);
			const md = Model.skillMarkdown(sid, s.name, s.description || s.name, s.body);
			const sErr = await AgentFile.writeBotSkill(process, sid, md);
			if (sErr == null) {
				ownSkills.push({ id: sid, name: s.name, description: s.description || s.name, body: s.body });
				if (!skillIds.includes(sid)) {
					skillIds.push(sid);
				}
			}
		}
		const knowledgeMeta = [];
		if ((tpl.knowledge ?? []).length > 0) {
			const now = Date.now();
			for (const d of tpl.knowledge) {
				knowledgeMeta.push({ name: d.name, size: d.content.length, summary: d.summary, addedAt: now });
			}
			await AgentFile.writeKnowledgeDocs(process, created.agentId, tpl.knowledge, knowledgeMeta);
		}
		if (ownSkills.length > 0 || knowledgeMeta.length > 0) {
			server.Invalidate("/api/skill");
			await saveBot(created.id, {
				ownSkills,
				skillsMode: ownSkills.length > 0 ? "selected" : tpl.skillsMode,
				skills: skillIds,
				knowledge: knowledgeMeta,
			}, true);
		}
		toast.Show({ title: t("template.import"), description: t("template.imported", { name: created.name }), variant: "success" });
		return created;
	}

	const viewDeps = {
		ctx,
		server,
		toast,
		sessions,
		panelId: PANEL,
		t,
		changed,
		getBots,
		getPrefs,
		setPref,
		selectedBot,
		refreshAgents,
		agentsVersion: () => agentsVersion,
		startChat,
		statusOf,
		animVersion: () => anim.Version(),
		openChat,
		updateBot,
		models,
		animation,
		bumpBot,
		pressBot,
		setHover,
		setBand,
		clearHover,
		hovered: () => hovered,
		createBot,
		applyBehavior,
		// Writes a bot's files now, without the debounced save's wait: the routine editor needs the agent file on
		// disk before it asks the host for a subagent automation.
		writeAgent: writeFiles,
		removeBot,
		gazeFor,
		saveBot,
		makeEditable,
		addMemory,
		editMemory,
		newConversation,
		moveChat,
		setBotsRoot,
		setRemoteBots,
		pickDirectory,
		system,
		runRoutine,
		i18n,
		process,
		memoryPath: (bot) => {
			// memoryDir already uses the platform's separator ("\" on Windows, "/" on Linux).
			const dir = AgentFile.memoryDir(process, bot.agentId);
			return dir + (dir.includes("\\") ? "\\" : "/") + "MEMORY.md";
		},
		setMain,
		isMain: Team.isMain,
		activity: Team.activity,
		uploadKnowledge,
		addKnowledgeNote,
		removeKnowledge,
		createBotSkill,
		removeBotSkill,
		exportTemplate,
		importTemplate,
		call: null,
	};
	const view = View.new(viewDeps);

	Team.init({
		chat: deps,
		getBots,
		getPrefs,
		saveBot,
		addMemory,
		editMemory,
		createBot,
		changed,
		models,
		colorFor: Avatar.defaultColor,
		notify: (title, description) => {
			toast.Show({ title, description, variant: "default" });
		},
	});

	// The bots' tools on the app's client MCP server. Every call checks who is calling (the bot whose session it is), so
	// a tool another agent sees cannot reach further than the rules below allow.
	function addTool(spec) {
		if (typeof ctx.AddMcpTool === "function") {
			ctx.AddMcpTool(spec);
		}
	}
	// Team functions return [text, err]; a non-null err is thrown so the MCP call fails with it.
	function result(text, err) {
		if (err != null) {
			throw new Error(err);
		}
		return text;
	}
	addTool({
		name: "bots_list",
		description:
			"List the user's bots (persistent agents with their own chat): id, name, what each does, whether it is busy, which one is the main bot, and which one you are.",
		inputSchema: { type: "object", properties: {}, additionalProperties: false },
		call: (_args, context) => {
			return Team.list(context.sessionId, statusOf);
		},
	});
	addTool({
		name: "bots_ask",
		description:
			"Send a message to another bot and get its reply. The bot answers in its own chat with its own memory and skills. Give it the context it needs. If it takes long, its reply is delivered to your chat later.",
		inputSchema: {
			type: "object",
			properties: {
				bot: { type: "string", description: "The bot's id or name, from bots_list." },
				message: { type: "string", description: "What you need from it, with enough context to act alone." },
				wait: {
					type: "boolean",
					description:
						"Wait up to 24 s for the reply (default true). False only sends it; the reply comes to your chat later.",
				},
			},
			required: ["bot", "message"],
			additionalProperties: false,
		},
		call: async (args, context) => {
			return result(...(await Team.ask(context.sessionId, args.bot, args.message, args.wait !== false)));
		},
	});
	addTool({
		name: "bots_call",
		description:
			"Start a real phone-style voice call with the user, as yourself: they talk out loud, they hear your voice, and you keep your OpenCode agent, tools and memory for the whole call. Use it when the user asks to talk by voice, or when talking is clearly better than typing. It returns the call page URL, which you then open with your browser tool in this session's pane; the user presses the green button to start. Never claim you cannot call or that voice is not available: use this tool.",
		inputSchema: {
			type: "object",
			properties: {
				autocall: {
					type: "boolean",
					description:
						"True only when the user asked for the call (for example a [Call request] from the green phone): the page then dials by itself. Leave it out when you start the call on your own, so the user presses the green button.",
				},
			},
			additionalProperties: false,
		},
		call: async (args, context) => {
			const feature = call;
			if (feature == null) {
				throw new Error("Calls are not available in this install.");
			}
			const all = Object.values(getBots());
			const me = all.find((b) => b.sessionId === context.sessionId);
			if (me == null) {
				throw new Error("This session does not belong to a bot.");
			}
			// Rune refuses third-party Browser.OpenAsync while the session's native browser is attached to the agent
			// (host surfaces/browser/rpc/suppression.rs), but the agent's own browser tool may open pages. So the
			// tool starts the call server (a second or two, well inside the host's 30 s cap) and hands the page's
			// URL to the agent, which opens it in this session's browser pane itself.
			const [base, why] = await feature.ensure(me);
			if (base == null) {
				throw new Error(why != null ? String(why) : "The call server did not start.");
			}
			// Settings › Bots › "Dial automatically" off: the user presses the green button in the page themselves.
			const dialOff = typeof feature.options === "function" && feature.options().autoDial === false;
			const auto = args != null && args.autocall === true && !dialOff;
			const url = auto ? base + (base.includes("?") ? "&" : "?") + "autocall=1" : base;
			return (
				"Call screen ready. Open this URL NOW with your built-in browser tool (Rune's browser, this session's side pane; " +
				"not the system browser, not curl). If a rune-call tab is already open, navigate that tab to it instead of opening a new one: " +
				url + " . It is a real phone-style voice call page for you. " +
				(auto
					? "It dials by itself as it loads: after it opens, tell the user in one short sentence that you are calling and to talk out loud."
					: "After it opens, tell the user in one short sentence to press the green button and talk out loud.") +
				" During the call you answer by voice and keep your tools and memory."
			);
		},
	});
	addTool({
		name: "bots_get",
		description:
			"Read a bot's settings: description, instructions, model, permission, skills and memories. The main bot may read any bot; others only themselves.",
		inputSchema: {
			type: "object",
			properties: { bot: { type: "string", description: "The bot's id or name." } },
			required: ["bot"],
			additionalProperties: false,
		},
		call: (args, context) => {
			const [value, err] = Team.get(context.sessionId, args.bot);
			if (err != null) {
				throw new Error(err);
			}
			return value;
		},
	});
	addTool({
		name: "bots_update",
		description:
			"Main bot only: change another bot. Pass only the fields to change. permission may be 'ask' or 'readonly' (full access is the user's decision). skills is a list of skill ids, or \"all\".",
		inputSchema: {
			type: "object",
			properties: {
				bot: { type: "string", description: "The bot's id or name." },
				name: { type: "string" },
				description: { type: "string" },
				instructions: { type: "string", description: "Its whole new system prompt." },
				model: { type: "string", description: "provider/model, or empty for the agent's default." },
				permission: { type: "string", enum: ["ask", "readonly"] },
				skills: { description: 'Skill ids it may use, or "all".' },
				addMemory: {
					type: "string",
					description:
						"A fact to add. Start with a topic key (editor: ...) to replace the previous fact with that key. A memory the user wrote is kept.",
				},
				removeMemory: {
					type: "string",
					description: "The id of a memory to remove, from bots_get. A memory the user wrote is kept.",
				},
			},
			required: ["bot"],
			additionalProperties: false,
		},
		call: (args, context) => {
			return result(...Team.update(context.sessionId, args));
		},
	});
	addTool({
		name: "bots_create",
		description:
			"Main bot only: create a new bot with its own chat. It inherits Build or Plan and starts with permission 'ask' (readonly for Plan).",
		inputSchema: {
			type: "object",
			properties: {
				name: { type: "string" },
				description: { type: "string", description: "What it does, one line." },
				instructions: { type: "string", description: "Its system prompt." },
				base: {
					type: "string",
					enum: ["build", "plan"],
					description: "Base prompt it inherits: Build or Plan (default build).",
				},
				avatar: { type: "string", description: "Optional Open Bot Avatar id, such as cat, ghost, rocket." },
			},
			required: ["name"],
			additionalProperties: false,
		},
		call: async (args, context) => {
			return result(...(await Team.create(context.sessionId, args)));
		},
	});

	if (has114) {
		ctx.AddSlot({ id: "bots", at: "sidebar.section", order: 10, render: view.sidebar });
	} else {
		ctx.AddSlot({ id: "bots", at: "window.bottom", render: view.sidebar });
	}

	ctx.AddPanel({
		id: PANEL,
		title: t("panel.title"),
		description: t("panel.description"),
		// Not "speech-bubble": that is the chat/session icon, and this tab is a roster of bots.
		icon: "brain",
		// The New tab card is the menu item below: the title alone, as Terminal and Open file.
		launcher: false,
		order: 20,
		width: 440,
		mobile: { title: t("panel.title"), order: 20, kind: "tab" },
		render: view.panel,
	});

	ctx.AddDialog({
		id: "new",
		title: t("new.title"),
		size: "medium",
		render: view.newDialog,
	});

	ctx.AddDialog({
		id: "fleet",
		title: t("fleet.title"),
		size: "medium",
		render: view.fleet,
	});

	ctx.AddSettingsPage({
		id: "bots",
		title: t("settings.title"),
		description: t("settings.description"),
		icon: "brain",
		entries: [
			{ id: "bots", title: t("settings.bots") },
			{ id: "gallery", title: t("settings.avatars") },
		],
		render: view.settings,
	});

	ctx.AddCommand({
		id: "new",
		title: t("command.new"),
		description: t("new.description"),
		keywords: "bots new create agent",
		run: () => {
			ctx.GetService("Dialog").Open("new");
		},
	});

	ctx.AddCommand({
		id: "switch",
		title: t("command.switch"),
		description: t("command.switch.description"),
		keywords: "bots switch fleet list all search",
		run: () => {
			ctx.GetService("Dialog").Open("fleet");
		},
	});

	ctx.AddCommand({
		id: "open",
		title: t("command.open"),
		description: t("command.open.description"),
		keywords: "bots agents adopt",
		bind: "mod+alt+b",
		requiresSession: true,
		run: () => {
			layout.OpenPanel(PANEL);
		},
	});

	ctx.AddMenuItem({
		menu: "session.panel",
		id: "open",
		order: 20,
		title: t("panel.title"),
		icon: "brain",
		keybind: `${ctx.id}.open`,
		opened: (sessionId) => {
			return layout.PanelState(PANEL, sessionId) !== "closed";
		},
		run: () => {
			layout.OpenPanel(PANEL);
		},
	});

	function routedSessionId() {
		try {
			const routed = sessions.Routed();
			return routed != null ? routed.id : null;
		} catch (e) {
			return null;
		}
	}

	function formatCallDuration(seconds) {
		const total = Math.max(0, Math.round(Number(seconds) || 0));
		const mins = Math.floor(total / 60);
		const secs = total % 60;
		return mins > 0 ? `${mins}m ${String(secs).padStart(2, "0")}s` : `${secs}s`;
	}

	async function postCallTranscript(entry) {
		if (entry == null) {
			return;
		}
		// Direct mode (opencode-local) already executes every turn inside the bot's active persistent session.
		if (entry.provider === "opencode-local") {
			return;
		}
		const all = getBots();
		const bot = (entry.botId && all[entry.botId]) || selectedBot();
		if (bot == null) {
			return;
		}
		const hadSession = bot.sessionId != null;
		if (!hadSession) {
			await openChat(bot);
		}
		const fresh = getBots()[bot.id] ?? bot;
		if (fresh.sessionId == null) {
			return;
		}
		openChat(fresh);
		const dur = formatCallDuration(entry.durationSec);
		// End-of-call visual summary: one native ```ui outline (host rune-ui renderer) before the prose,
		// so the call closes with a tidy card in the timeline instead of a wall of text. Parts only:
		// box/item {tone}/kv/chips, compact budgets, no invented colors or sizes.
		// Self-contained on purpose: the template below IS the syntax (host catalog: row/col/box/item/kv/
		// chips...), so the summary turn never depends on a `rune-ui` skill being installed. With the skill
		// missing, a bot once went hunting for it across disk and hung the run mid-summary (2026-12-09);
		// the no-tools instruction in the note is the guard. Keep the template in sync with the host skill.
		const uiNote = [
			"",
			"",
			"Antes de la transcripcion, incluye exactamente un bloque ```ui con el resumen visual de la llamada (outline nativo de Rune). Escribelo directamente con esta plantilla: NO cargues skills, NO uses herramientas ni leas archivos para buscar la sintaxis de ui; ya la tienes aqui. Rellena solo los textos <entre comillas angulares> y los datos kv; un item por punto acordado o pendiente; maximo 30 lineas; hijos indentados con 2 espacios; no inventes colores ni tamanos, el tono va solo entre llaves {done|proposal|risk|working}.",
			"```ui",
			"box Llamada de voz",
			"  item {done} <punto acordado o hecho>",
			"  item {proposal} <pendiente, si hay>",
			"  kv Duracion: <duracion>",
			"  kv Proveedor: <proveedor>",
			"  chips voz, resumen",
			"```",
			"Despues, el resumen en prosa (2-3 puntos) y la transcripcion literal en cita.",
		].join("\n");
		const lines = Array.isArray(entry.transcript) ? entry.transcript : [];
		const file = typeof entry.transcriptFile === "string" && entry.transcriptFile !== "" ? entry.transcriptFile : "";
		let prompt;
		if (file !== "") {
			// Compact 1-line prompt: the verbatim transcript lives in the bot's own calls/ folder (next to MEMORY.md).
			prompt = `📞 Llamada de voz (${dur} · ${entry.provider || "voice"}). Lee "${file}" y responde con un resumen breve (2-3 puntos) seguido de la transcripción literal en un bloque de cita Markdown.` + uiNote;
		} else if (lines.length > 0) {
			const formatted = lines
				.map((item) => `- **${item.who === "you" ? "You" : (bot.name || entry.botName || "Bot")}**: ${String(item.text || "").replace(/\s+/g, " ").trim()}`)
				.join("\n");
			prompt = `📞 Llamada de voz (${dur} · ${entry.provider || "voice"}). Resume en 2-3 puntos y muestra la transcripción:\n\n${formatted}` + uiNote;
		} else {
			prompt = `📞 Llamada de voz terminada (${dur} · ${entry.provider || "voice"}).`;
		}
		const err = await Chat.send(deps, fresh.sessionId, prompt);
		if (err != null) {
			logCall("postCallTranscript failed: " + String(err).slice(0, 160));
		}
	}

	async function postCallAnswer(entry) {
		if (entry == null || typeof entry.text !== "string" || entry.text.trim() === "") {
			return;
		}
		const all = getBots();
		const bot = (entry.botId && all[entry.botId]) || selectedBot();
		if (bot == null) {
			return;
		}
		if (bot.sessionId == null) {
			await openChat(bot);
		}
		const fresh = getBots()[bot.id] ?? bot;
		if (fresh.sessionId == null) {
			return;
		}
		const q = typeof entry.question === "string" && entry.question.trim() !== "" ? entry.question.trim() : "Voice call note";
		const prompt = `[Call note] During our active voice call, you looked up the answer to: "${q}".\n`
			+ "Post the full answer below cleanly in this chat for the user right now (keep all concrete titles, links, and details; do not add filler):\n\n"
			+ entry.text.trim();
		const err = await Chat.send(deps, fresh.sessionId, prompt, { displayText: `Voice call · ${q.slice(0, 80)}` });
		if (err != null) {
			logCall("postCallAnswer failed: " + String(err).slice(0, 160));
		}
	}

	// The call feature (call/) is internal and optional. `Call` is null when the folder is gone or its module failed
	// to load; create() sits in a try/catch for a host without one of the services it asks for. Only a host that can
	// really run it gets the two contributions: the + menu item for the clicked session and the palette command.
	call = null;
	if (Call != null && typeof Call.create === "function") {
		try {
			call = Call.create(ctx, {
				t,
				log: logCall,
				fixedPort: 48787,
				onCallEnded: postCallTranscript,
				onAnswer: postCallAnswer,
				// Rune lets a third-party plugin open a page only in the ACTIVE session (host browser.rs target_session),
				// so the call module brings the bot's own chat to the front first.
				focusSession: (id) => openTab(id) || openSession(id),
				routedSessionId,
				// No per-window bridge token on purpose: the ElevenLabs and Fish webhooks are registered with the one in
				// call/.env, so the server must keep using that one (it loads .env itself).
			});
		} catch (e) {
			call = null;
		}
	}

	// The panel lists the Call tab only when the optional module loaded and this host can run it; otherwise deps.call
	// stays null and the panel is exactly what it was.
	viewDeps.call = call != null && typeof call.available === "function" && call.available() === true ? call : null;

	// Rune refuses a third-party plugin's Browser.OpenAsync while the session's native browser is attached
	// (host surfaces/browser/rpc/suppression.rs), so the plugin cannot open the call page itself. The bot's own browser
	// tool can: every Call entry point asks the bot to start the call (bots_call returns the URL, the bot opens it in
	// this session's side pane, inside Rune). The "[Call request]" marker keeps the turn out of memory learning.
	const callingBots = new Set();
	async function askCall(bot) {
		if (bot == null || callingBots.has(bot.id)) {
			return;
		}
		callingBots.add(bot.id);
		try {
			// A bot without a chat gets one first (openChat starts and focuses it); otherwise just focus the existing chat.
			const hadSession = bot.sessionId != null;
			if (!hadSession) {
				await openChat(bot);
			}
			const fresh = getBots()[bot.id] ?? bot;
			if (fresh.sessionId == null) {
				return;
			}
			if (hadSession) {
				openChat(fresh);
			}
			const err = await Chat.send(
				deps,
				fresh.sessionId,
				"[Call request] The user pressed the green phone in the Bots panel: they are calling you now. Run your bots_call tool with autocall true and open the URL it returns with your browser tool in this session's pane (navigate the rune-call tab if one is already open, instead of opening another). The page dials by itself. Reply in one short sentence.",
			);
			if (err != null) {
				fail(err);
				logCall("ask bot failed: " + String(err).slice(0, 160));
			}
		} finally {
			callingBots.delete(bot.id);
		}
	}
	if (viewDeps.call != null) {
		viewDeps.askCall = askCall;
	}

	if (call != null && call.available()) {
		// The menu item gets the clicked session id; the command has none. Both fall back to the routed session's bot,
		// then to the bot the sidebar has selected, the way the plugin's other entries resolve "the current bot".
		const callBot = (sessionId) => {
			const all = getBots();
			const wants = (id) => {
				if (typeof id !== "string" || id === "") {
					return null;
				}
				for (const bot of Object.values(all)) {
					if (bot != null && bot.sessionId === id) {
						return bot;
					}
				}
				return null;
			};
			return wants(sessionId) ?? wants(routedSessionId()) ?? selectedBot();
		};
		ctx.AddMenuItem({
			menu: "session.panel",
			id: "call",
			order: 21,
			title: t("call.menu"),
			icon: "call-phone",
			keybind: `${ctx.id}.call`,
			run: (sessionId) => {
				const bot = callBot(sessionId);
				if (bot != null) {
					call.openCall(bot);
				}
			},
		});
		ctx.AddCommand({
			id: "call",
			title: t("call.command"),
			description: t("call.menu"),
			keywords: "bots call phone voice",
			bind: "mod+alt+c",
			requiresSession: true,
			run: () => {
				const bot = callBot(null);
				if (bot != null) {
					call.openCall(bot);
				}
			},
		});
	}
});
