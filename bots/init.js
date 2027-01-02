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
const Sprite = require("./sprite");
const DashboardModel = require("./dashboard-model");
const Activity = require("./activity");
const AgentFile = require("./agentfile");
const Workspace = require("./workspace");
const Team = require("./team");
const ContextPolicy = require("./context-policy");
const ContextLedger = require("./context-ledger");
const ContextRunner = require("./context-runner");
const ContextSettings = require("./context-settings");
const PromptSync = require("./prompt-sync");
const Handoff = require("./handoff");
const Connections = require("./connections");
const createBridge = require("./dashboard-bridge");
const createConnections = require("./connections-runner");
const BloodPi = require("./bloodpi");
const createDashboard = require("./dashboard");
const createLent = require("./lent");

// The phone feature in call/ is internal and optional: a missing folder, a broken module or an older host leaves the
// plugin exactly as it was.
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

/**
 * @typedef {{ state: string, since: number, prev: string | null, prevAge: number, changed: number, wasBusy: boolean }} Live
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
	// does not know ("web"), so those also fall back to the probe.
	let composerAgent = null;
	let appService = null;
	let value;
	try {
		appService = ctx.GetService("App");
		value = appService != null ? appService.Platform : undefined;
	} catch (e) {
		// No App service: the existing probe decides the backend. setPlatform below ignores undefined.
		appService = null;
	}
	AgentFile.setPlatform(value);
	Workspace.setPlatform(value);
	try {
		AgentFile.setDialogs(ctx.GetService("Workspace"));
	} catch (e) {
		// No Workspace service: Windows has its own dialogs; elsewhere importing and exporting say so.
	}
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

	// Settled once the bots server's token is in memory (it may have to come from the system keyring).
	let remoteReady = null;
	const deps = {
		server,
		toast,
		t,
		models,
		log: logCall,
		remoteChat: async (method, path, body, timeout) => {
			await remoteReady;
			return AgentFile.remoteOpenCodeCall(method, path, body, timeout);
		},
	};
	// The optional call feature (call/): created below, after every helper it needs exists.
	let call = null;
	// Optional BloodPi status export (off by default): created below, after statusOf exists.
	let bloodpi = null;
	const bots = store.Value("bots", {});
	const prefs = store.Value("prefs", { sidebarSize: "medium", followPointer: true, defaultMaterial: "solid", recent: [] });
	const changed = ctx.CreateSignal();
	let agentsVersion = 0;
	// Narrower than `changed`: a frame of the animated avatars, a bot's state (idle, working...), and the list of
	// routines the server holds. Only what depends on each builds (or is read) again.
	const anim = ctx.CreateSignal();
	const status = ctx.CreateSignal();
	const routines = ctx.CreateSignal();
	let disposed = false;
	// Set once the connections feature exists, below; the saves above it call this.
	let syncConnections = () => {};
	let focused = true;
	let clockOn = false;
	// How long the animation clock keeps its pace after the last render that drew an animated avatar.
	const AWAKE_S = 1;
	// One-shot timer for state changes time makes on its own (thinking -> working, done -> idle): no polling.
	let tickTimer = null;
	let tickTimerAt = 0;
	ctx.Disposing.Connect(() => {
		disposed = true;
		if (tickTimer != null) {
			try {
				task.cancel(tickTimer);
			} catch (e) {}
			tickTimer = null;
		}
	});

	// What every surface is written and coloured with: the interface language, the theme and the model catalog. Their
	// changes count here, so a memo's version carries one number for them.
	let envVersion = 0;
	for (const name of ["I18n", "Theme", "Models"]) {
		try {
			ctx.GetService(name).Changed.Connect(() => {
				envVersion += 1;
				status.Fire();
			});
		} catch (e) {
			// A host without the service or its signal: nothing to follow.
		}
	}

	// A store value's own version: it moves with every Set, from this window or another.
	function versionOf(stored, fallback) {
		return typeof stored.Version === "function" ? stored.Version() : fallback;
	}
	function dataVersion() {
		return String(versionOf(bots, "")) + "." + String(versionOf(prefs, ""));
	}

	// The bots server's token lives in the system keyring. Versions before 0.13 kept it in the prefs in clear: it moves
	// once, and leaves the prefs only after the keyring gives the same value back.
	const REMOTE_TOKEN_KEY = "bots-remote-token";
	let remoteToken = "";
	// Set as soon as the user saves remote settings, so a keyring read that started at load cannot overwrite them.
	let remoteTouched = false;
	function secretsService() {
		try {
			const secrets = ctx.GetService("Secrets");
			return secrets != null && secrets.Available() === true ? secrets : null;
		} catch (e) {
			return null;
		}
	}
	async function storeRemoteToken(token) {
		const secrets = secretsService();
		if (secrets == null) {
			return false;
		}
		try {
			return (await secrets.SetAsync(REMOTE_TOKEN_KEY, token)) === true && (await secrets.GetAsync(REMOTE_TOKEN_KEY)) === token;
		} catch (e) {
			return false;
		}
	}
	async function loadRemoteToken() {
		const saved = getPrefs();
		const old = typeof saved.botsRemoteToken === "string" ? saved.botsRemoteToken : "";
		const url = typeof saved.botsRemoteUrl === "string" ? saved.botsRemoteUrl : "";
		if (old !== "") {
			// Checked again after the wait: a token saved meanwhile is not this one to store or remove.
			if (!remoteTouched) {
				const stored = await storeRemoteToken(old);
				if (stored && !remoteTouched && getPrefs().botsRemoteToken === old) {
					setPref("botsRemoteToken", undefined);
				}
			}
			return;
		}
		const secrets = url !== "" ? secretsService() : null;
		if (secrets == null) {
			return;
		}
		let token = null;
		try {
			token = await secrets.GetAsync(REMOTE_TOKEN_KEY);
		} catch (e) {
			token = null;
		}
		if (typeof token === "string" && token !== "" && !remoteTouched && remoteToken === "" && getPrefs().botsRemoteUrl === url) {
			remoteToken = token;
			AgentFile.setRemote({ url, token });
			changed.Fire();
		}
	}
	{
		const saved = getPrefs();
		remoteToken = typeof saved.botsRemoteToken === "string" ? saved.botsRemoteToken : "";
		AgentFile.setRemote({ url: saved.botsRemoteUrl, token: remoteToken });
		const loading = loadRemoteToken();
		if (remoteToken === "") {
			remoteReady = loading;
		}
	}

	// The store hands records back as data objects: their lists (memories, archive, open work, skills, history) are
	// index-keyed, not arrays, so for...of, spread and .length fail on them. Every reader downstream gets plain arrays
	// from here instead. The result is cached while the store keeps returning the same value, so identity stays stable
	// and writeFiles can still tell "compaction changed nothing" by comparing references.
	let botsCache = { source: null, version: null, value: {} };
	function getBots() {
		const version = versionOf(bots, null);
		if (version !== null && botsCache.version === version) {
			return botsCache.value;
		}
		const value = bots.Get();
		const source = typeof value === "object" && value !== null ? value : {};
		if (botsCache.source === source) {
			botsCache.version = version;
			return botsCache.value;
		}
		const normalized = {};
		for (const [id, bot] of Object.entries(source)) {
			normalized[id] = typeof bot === "object" && bot !== null ? Model.withLists(bot) : bot;
		}
		botsCache = { source, version, value: normalized };
		return normalized;
	}

	function setBots(nextBots) {
		bots.Set(nextBots);
		changed.Fire();
		provideBotSessions();
		startClock();
	}

	// Contract "bots.sessions" ({version: 1, sessionIds}): the bot chats, so other plugins can tell them apart. The
	// separate Call plugin hides its own call entries there while Bots is on (Bots has its own Call for a bot). It goes
	// away by itself when Bots is turned off or reloads.
	let botSessionsShare = null;
	let botSessionsKey = null;
	function provideBotSessions() {
		const ids = Model.botSessionIds(getBots());
		const key = ids.join(",");
		if (key === botSessionsKey) {
			return;
		}
		botSessionsKey = key;
		try {
			botSessionsShare?.Withdraw?.();
		} catch (e) {
			// Already withdrawn.
		}
		botSessionsShare = null;
		try {
			const contracts = ctx.GetService("Contracts");
			if (contracts != null && typeof contracts.Provide === "function") {
				botSessionsShare = contracts.Provide("bots.sessions", { version: 1, sessionIds: ids });
			}
		} catch (e) {
			// A host without contracts: Call keeps showing its entries everywhere.
		}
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
			if (!Model.isAvatar(bot.avatarId)) {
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

	function selectedBot() {
		const all = getBots();
		const id = getPrefs().selected;
		if (typeof id === "string" && all[id] != null) {
			return all[id];
		}
		const first = Object.values(all)[0];
		return first ?? null;
	}

	// The stored record of a bot a view or an earlier step is holding: whatever it holds may be older than a change made
	// since (a chat created, a server key saved). Null once the bot was deleted.
	function fresh(bot) {
		return bot != null ? getBots()[bot.id] ?? null : null;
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
		await remoteReady;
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

	async function openChat(held) {
		let bot = fresh(held);
		if (bot == null) {
			return;
		}
		// Before the server is asked for, which can take seconds: the panel must not show the bot chosen before meanwhile.
		rememberBot(bot.id);
		await connectBotServer(bot);
		bot = fresh(bot);
		if (bot == null) {
			return;
		}
		if (bot.sessionId != null) {
			markBotOwner(bot, bot.sessionId);
		}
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

	// Background compaction state (context-runner.js): per-session policy state, the usage ledger and activity.
	let contextState = { policyBySession: {}, ledger: ContextLedger.empty(), lastActivity: {} };
	// Agent-file rewrites held back so the session's prompt cache survives (prompt-sync.js).
	let promptPending = {};
	// Bots whose session the host just folded: their held-back rewrite is free now.
	const foldedBots = {};
	// When a bot's session this window does not hold last showed new messages (reviewMemories reads those by HTTP).
	const externalActivity = {};

	// "on", "panel" (without its row in the sidebar) or "off".
	const dashboardMode = () => Model.dashboardMode(getPrefs());
	const stampNow = () => Model.promptStamp(profile(), dashboardMode() !== "off");

	async function writeFiles(bot) {
		const started = Math.floor(Date.now() / 1000);
		const stamp = stampNow();
		const err = await writeFilesNow(bot);
		if (err == null) {
			if (bot.owned === true && getBots()[bot.id]?.promptStamp !== stamp) {
				updateBot(bot.id, { promptStamp: stamp });
			}
			// Whatever this write carried is on disk now: a rewrite held back before it started has nothing left to do.
			const held = PromptSync.pending(promptPending, bot.id);
			if (held != null && (typeof held.since !== "number" || held.since < started)) {
				promptPending = PromptSync.clear(promptPending, bot.id);
				delete foldedBots[bot.id];
			}
		}
		return err;
	}

	async function writeFilesNow(bot) {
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
			profile: profile(),
			dashboard: dashboardMode() !== "off",
		});
	}

	// Serializes writes per bot: never two at once for the same id. A request that arrives while one runs asks for
	// another pass with the latest record and gets the same promise, so every caller waits for its change to be on disk
	// and hears about a failure. `fallback` covers a bot created but not stored yet.
	const writing = {};
	// Bots whose last write failed: how many in a row, and when flushPrompts may try again. Told once per streak.
	const writeFailures = {};
	const WRITE_RETRY_S = [60, 300, 900];
	// Bots being removed: a write asked for now would only put the files back after `AgentFile.remove`.
	const removing = {};
	function writeBot(id, fallback) {
		if (removing[id] === true) {
			return Promise.resolve(null);
		}
		const running = writing[id];
		if (running != null) {
			running.again = true;
			return running.done;
		}
		const job = { again: false, done: null };
		writing[id] = job;
		job.done = runWrites(id, job, fallback);
		return job.done;
	}

	async function runWrites(id, job, fallback) {
		let err = null;
		let explicit = fallback;
		try {
			await remoteReady;
			do {
				job.again = false;
				let bot = getBots()[id];
				if (bot == null && explicit != null) {
					bot = explicit;
					explicit = null;
				}
				if (bot == null) {
					break;
				}
				err = await writeFiles(bot);
			} while (job.again);
		} catch (e) {
			err = errorText(e);
		} finally {
			delete writing[id];
		}
		if (err == null) {
			delete writeFailures[id];
		} else {
			const count = (writeFailures[id]?.count ?? 0) + 1;
			const wait = WRITE_RETRY_S[Math.min(count, WRITE_RETRY_S.length) - 1];
			writeFailures[id] = { count, retryAt: Math.floor(Date.now() / 1000) + wait };
		}
		return err;
	}

	function refreshAgents() {
		agentsVersion += 1;
		changed.Fire();
	}

	// The parent folder from Settings, or %USERPROFILE%\OpenCode Bots the first time a bot needs one.
	// Returns [root, err].
	async function botsRoot() {
		await remoteReady;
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
		await remoteReady;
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

	// Sessions.SetOwner (contract 1.22) marks a bot's own chat with its short name so it stands out in session lists.
	// Older hosts without SetOwner keep working without a badge; bot chats never set hideFromList.
	function setSessionOwner(sessionId, spec) {
		if (typeof sessionId !== "string" || sessionId === "") {
			return;
		}
		try {
			if (sessions == null || typeof sessions.SetOwner !== "function") {
				return;
			}
			sessions.SetOwner(sessionId, spec);
		} catch (e) {
			// Host rejected the ownership annotation: the chat still works, only the badge is absent.
		}
	}

	function markBotOwner(bot, sessionId) {
		if (bot == null) {
			return;
		}
		const id = typeof sessionId === "string" && sessionId !== "" ? sessionId : bot.sessionId;
		if (typeof id !== "string" || id === "") {
			return;
		}
		setSessionOwner(id, { badge: Model.badgeName(bot.name) });
	}

	function clearBotOwner(sessionId) {
		if (typeof sessionId !== "string" || sessionId === "") {
			return;
		}
		for (const bot of Object.values(getBots())) {
			if (bot != null && bot.sessionId === sessionId) {
				return;
			}
		}
		setSessionOwner(sessionId, null);
	}

	async function startChat(held) {
		await connectBotServer(held);
		const bot = fresh(held);
		if (bot == null) {
			return;
		}
		const [directory, folderErr] = await prepareFolder(bot.agentId, bot.name, bot.directory);
		if (folderErr != null || directory == null) {
			toast.Show({ title: t("toast.error"), description: folderErr ?? t("workspace.notRegistered"), variant: "error" });
			return;
		}
		if (fresh(bot) == null) {
			return;
		}
		const [sessionId, err] = await Chat.createSession(deps, bot.agentId, directory);
		if (err != null || sessionId == null) {
			toast.Show({ title: t("toast.error"), description: err ?? t("toast.noSession"), variant: "error" });
			return;
		}
		await Chat.renameSession(deps, sessionId, bot.name);
		// Only what this step made: the rest of the record may have changed while the chat was being created.
		updateBot(bot.id, { sessionId, directory });
		const updated = fresh(bot);
		if (updated == null) {
			return;
		}
		markBotOwner(updated, sessionId);
		openChat(updated);
	}

	/** @type {Record<string, Live>} */
	const live = {};
	let hovered = null;

	function liveOf(bot) {
		let entry = live[bot.id];
		if (entry == null) {
			const now = clock();
			entry = { state: "idle", since: now, prev: null, prevAge: 0, changed: now - 10, wasBusy: false };
			live[bot.id] = entry;
		}
		return entry;
	}

	// One celebration and the rest after it; the avatar starts the next one at 6.2 s.
	const DONE_S = 6;
	const activity = Activity.make();

	function setState(entry, state, now) {
		if (entry.state !== state) {
			entry.prev = entry.state;
			entry.prevAge = now - entry.since;
			entry.state = state;
			entry.since = now;
			entry.changed = now;
		}
	}

	// The one timer tickLive needs: it is set only for a state that time changes by itself (a tool that ended
	// a moment ago, a done state returning to idle), always for the earliest such deadline.
	function scheduleTick(at) {
		const now = clock();
		const when = at <= now ? now + 0.05 : at;
		if (tickTimer != null) {
			if (tickTimerAt <= when) {
				return;
			}
			try {
				task.cancel(tickTimer);
			} catch (e) {}
		}
		tickTimerAt = when;
		tickTimer = task.delay(Math.max(0.05, when - now), () => {
			tickTimer = null;
			tickTimerAt = 0;
			if (!disposed) {
				tickLive();
			}
		});
	}

	// The bot's state from its session: waiting while it needs the user, working while a tool runs, thinking in the rest of a turn,
	// done for a while after it, blocked when the turn failed, idle otherwise. "waiting" needs the detailed status
	// (1.15+); on 1.13 the busy and lastErrorStatus pair drives the rest as before. Driven by Sessions.Changed and
	// by the deadlines scheduled here, never by a polling loop.
	function tickLive() {
		const now = clock();
		let moved = false;
		let nextAt = null;
		for (const bot of Object.values(getBots())) {
			const entry = liveOf(bot);
			const before = entry.state;
			const session = bot.sessionId != null ? sessions.Get(bot.sessionId) : null;
			const status = session != null && typeof session.status === "string" ? session.status : null;
			const waiting = status === "waiting-permission" || status === "waiting-question";
			const busy = session != null && (session.busy === true || status === "busy");
			let workingUntil = 0;
			if (waiting) {
				setState(entry, "waiting", now);
			} else if (busy) {
				workingUntil = activity.workingUntil(bot.sessionId, now);
				setState(entry, workingUntil > 0 ? "working" : "thinking", now);
			} else if (entry.wasBusy) {
				const failed = status === "error" || (session != null && session.lastErrorStatus != null);
				setState(entry, failed ? "blocked" : "done", now);
			} else if (status === "error") {
				setState(entry, "blocked", now);
			} else if (entry.state === "waiting") {
				setState(entry, "idle", now);
			} else if (entry.state === "done" && now - entry.since > DONE_S) {
				setState(entry, "idle", now);
			}
			entry.wasBusy = busy || waiting;
			if (!entry.wasBusy && bot.sessionId != null) {
				activity.clear(bot.sessionId);
			}
			if (entry.state !== before) {
				moved = true;
			}
			if (workingUntil > 0 && workingUntil < Infinity) {
				if (nextAt == null || workingUntil < nextAt) {
					nextAt = workingUntil;
				}
			} else if (entry.state === "done") {
				const due = entry.since + DONE_S + 0.05;
				if (due > now && (nextAt == null || due < nextAt)) {
					nextAt = due;
				}
			}
		}
		if (nextAt != null) {
			scheduleTick(nextAt);
		}
		if (moved) {
			status.Fire();
		}
		if (bloodpi != null) {
			bloodpi.notify();
		}
	}

	function statusOf(bot) {
		return liveOf(bot).state;
	}

	bloodpi = BloodPi.new(ctx, {
		enabled: () => getPrefs().bloodpi === true,
		bots: () => Object.values(getBots()),
		stateOf: (bot) => statusOf(bot),
		sessionOf: (bot) => {
			if (bot == null || bot.sessionId == null) {
				return null;
			}
			try {
				return sessions.Get(bot.sessionId);
			} catch (e) {
				return null;
			}
		},
	});
	try {
		changed.Connect(() => {
			if (bloodpi != null) {
				bloodpi.notify();
			}
		});
	} catch (e) {
		// No signal: tickLive and the module's own slow heartbeat still refresh it.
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
		startClock();
	}

	// A press opens the chat; a second press on the same bot within DOUBLE_PRESS seconds also brings the bot's panel
	// (its settings tab beside the chat) to the front. Rune reports presses only, so the double click is timed here.
	const DOUBLE_PRESS = 0.4;
	const lastPress = {};
	function pressBot(held) {
		const bot = fresh(held);
		if (bot == null) {
			return;
		}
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
		startClock();
	}

	// The pointer over the bots section but not on a tile (the space around and between the bots, the heading). The
	// section-wide grid calls this; kept apart from `pointer` so a tile's leave and a band cell's enter, which can
	// arrive in either order, never cancel each other. The key identifies the cell, so a stale leave cannot clear a
	// newer enter.
	let band = null;
	function setBand(x, y, key) {
		if (x == null) {
			if (band != null && (key == null || band.key === key)) {
				band = null;
				anim.Fire();
			}
			return;
		}
		band = { key: key ?? "", x, y: y ?? 0 };
		anim.Fire();
		startClock();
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
			if (all[canonicalId] != null) {
				fail(t("new.adoptAlreadyBot"));
				return null;
			}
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
		const loaded = adopting || (await waitAgent(id));
		if (typeof spec.sessionId === "string") {
			const moveErr = loaded ? await Chat.setAgent(deps, spec.sessionId, id) : t("toast.agentNotLoaded");
			if (moveErr != null) {
				fail(moveErr);
				// The chat stays with the agent it had, so the new one's files have no use.
				if (!adopting) {
					try {
						await AgentFile.remove(process, id);
					} catch (e) {
						fail(errorText(e));
					}
				}
				return null;
			}
			bot.sessionId = spec.sessionId;
		} else if (!loaded) {
			// As with the folder below: its files are written, so it is kept, and opening it asks for the chat again.
			fail(t("toast.agentNotLoaded"));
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
				// As with the folder above: its files are written, so it is kept, and opening it asks for the chat again.
				fail(err ?? t("toast.noSession"));
			} else {
				await Chat.renameSession(deps, sessionId, spec.name);
				bot.sessionId = sessionId;
			}
		}
		markBotOwner(bot, bot.sessionId);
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
	async function makeEditable(held) {
		const bot = fresh(held);
		if (bot == null) {
			return null;
		}
		const [agentFound, agentErr] = await Chat.agent(deps, bot.agentId);
		if (agentErr != null) {
			// Without it the copy would lose the agent's instructions, model and limits.
			fail(agentErr);
			return null;
		}
		const agent = agentFound ?? {};
		const permission = Model.agentReadOnly(agent) ? "readonly" : undefined;
		const made = await createBot({
			permission,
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
			// Everything the bot had, as it is now (the steps above take seconds), except what the copy defines itself.
			const { id, agentId, owned, base, sessionId, createdAt, description, instructions, model, permission: _permission, connections, promptStamp, ...rest } = fresh(bot) ?? bot;
			if ((rest.knowledge ?? []).length > 0) {
				const [docs, readErr] = await AgentFile.readKnowledgePack(process, bot.agentId);
				const listed = Model.listedDocs(docs, rest.knowledge);
				const docsErr = readErr ?? (await AgentFile.writeKnowledgeDocs(process, made.agentId, listed, rest.knowledge));
				if (docsErr != null) {
					fail(docsErr);
					rest.knowledge = [];
				}
			}
			const nextBots = { ...getBots() };
			delete nextBots[bot.id];
			setBots(nextBots);
			setPref("selected", made.id);
			if (getPrefs().mainBot === bot.id) {
				setMain(made.id);
			}
			// The old agent loses its access now, and the bot keeps what the user gave it.
			const held = Object.fromEntries(Connections.granted(bot).map((service) => [service.id, Connections.level(bot, service.id)]));
			if (Object.keys(held).length > 0) {
				rest.connections = permission === "readonly" ? Connections.readOnly(held) : held;
			} else {
				syncConnections();
			}
			saveBot(made.id, rest, true, "connections");
		}
		return made;
	}

	// The context preferences (compaction threshold, idle compaction, deferred prompt updates, teammate reply cap),
	// always read normalized so a hand-edited or older store never reaches the policy as garbage.
	function contextSettings() {
		return ContextSettings.normalize(getPrefs().context);
	}

	// Seconds since a bot's session last changed, as the compaction runner measured it; 0 when unknown, so an unseen
	// session counts as active and keeps its cache.
	function idleOf(bot) {
		const entry = bot != null && bot.sessionId != null ? contextState.lastActivity[bot.sessionId] : undefined;
		const at = entry != null && typeof entry.at === "number" ? entry.at : null;
		return at == null ? 0 : Math.max(0, Math.floor(Date.now() / 1000) - at);
	}

	// The busy rule tickLive uses: a turn running, or one waiting on the user (permission or question).
	function sessionBusy(session) {
		if (session == null) {
			return false;
		}
		const status = typeof session.status === "string" ? session.status : null;
		return session.busy === true || status === "busy" || status === "waiting-permission" || status === "waiting-question";
	}

	// Saves a bot and rewrites its files shortly after, once for a burst of edits. `reason` says why (prompt-sync.js):
	// what the bot learns on its own is held back while its session is warm; anything else is written at once.
	const pendingWrite = {};
	const pendingRename = {};
	const pendingReasons = {};
	function saveBot(id, patch, quiet, reason) {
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
		if (patch.permission !== undefined && (patch.permission === "readonly" || before.permission === "readonly") && before.connections != null) {
			patch.connections = Connections.readOnly(patch.connections ?? before.connections);
		}
		updateBot(id, patch);
		if (patch.connections !== undefined || patch.permission !== undefined) {
			syncConnections();
		}
		if (patch.name != null && patch.name !== before.name) {
			pendingRename[id] = true;
		}
		const reasons = pendingReasons[id] ?? [];
		reasons.push(typeof reason === "string" ? reason : "user");
		pendingReasons[id] = reasons;
		if (pendingWrite[id]) {
			return;
		}
		pendingWrite[id] = true;
		task.spawn(async () => {
			await task.wait(0.6);
			delete pendingWrite[id];
			const burst = pendingReasons[id] ?? [];
			delete pendingReasons[id];
			const bot = getBots()[id];
			if (bot == null) {
				return;
			}
			if (contextSettings().deferPrompt && !pendingRename[id]) {
				// One immediate reason in the burst makes the whole write immediate.
				const deferred = burst.length > 0 && burst.every((r) => PromptSync.DEFERRED.includes(r));
				const session = bot.sessionId != null ? sessions.Get(bot.sessionId) : null;
				const planned = PromptSync.plan(promptPending, {
					botId: id,
					reason: deferred ? burst[0] : "user",
					now: Math.floor(Date.now() / 1000),
					idleS: idleOf(bot),
					busy: sessionBusy(session),
					hasSession: bot.sessionId != null,
				});
				promptPending = planned.state;
				if (!planned.write) {
					// The record is saved; only the agent file waits. The fact is already in this session's context.
					return;
				}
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
				// Keep it pending so the context tick writes it again.
				promptPending = { ...promptPending, [id]: { pendingSince: 0, reasons: burst } };
				fail(err);
			} else if (!quiet) {
				toast.Show({ title: t("toast.saved"), variant: "success" });
			}
		});
	}

	// Memory (Rakazo's MEMORY.md, OpenBot's agent memories). A topic key rewrites that fact and archives the old
	// line. Origin "manual" is the user's; automatic review and other bots do not replace or delete it.
	// Returns [saved, reason] with reason "secret" | "empty" | "protected".
	function addMemory(id, text, origin, by, topic, confirmed) {
		const bot = getBots()[id];
		if (bot == null) {
			return [false, "empty"];
		}
		const [memories, archive, reason] = Model.remember(bot.memories ?? [], bot.archive ?? [], text, origin, topic, by, confirmed);
		if (memories == null) {
			return [false, reason];
		}
		saveBot(id, { memories, archive }, origin !== "manual", origin === "automatic" ? "memory-auto" : "user");
		return [true, null];
	}

	// What all the bots know about the user (Settings are one record, so it is one list for all). The bots' files catch up
	// in flushPrompts, when each chat rests. Returns [saved, reason] with reason "secret" | "empty" | "protected" | "full".
	const profile = () => Model.profileOf(getPrefs());
	function addProfile(text, origin, topic, confirmed) {
		const [next, reason] = Model.rememberProfile(profile(), text, origin, topic, confirmed);
		if (next == null) {
			return [false, reason];
		}
		setPref("profile", next);
		return [true, null];
	}
	function removeProfile(factId) {
		setPref("profile", profile().filter((fact) => fact.id !== factId));
	}
	// Moves one memory of a bot to the profile.
	function shareMemory(id, memoryId) {
		const memory = (getBots()[id]?.memories ?? []).find((entry) => entry.id === memoryId);
		if (memory == null) {
			return [false, null];
		}
		const result = addProfile(memory.text, memory.origin === "manual" ? "manual" : "automatic", memory.topic);
		if (result[0] || result[1] == null) {
			editMemory(id, memoryId, null);
		}
		return result;
	}

	// Keeps a fact a bot learned: in the profile when it is for everyone, else (or when the profile is full) its own.
	// `confirmed`: the user typed it or said yes, so it may change a line they wrote before.
	function learn(id, text, topic, shared, confirmed) {
		if (shared) {
			const [saved, reason] = addProfile(text, "automatic", topic, confirmed);
			if (saved || reason !== "full") {
				const rest = saved ? Model.withoutTopic(getBots()[id] ?? {}, topic) : undefined;
				if (rest != null) {
					saveBot(id, rest, true, "memory-auto");
				}
				return [saved, reason];
			}
		}
		return addMemory(id, text, "automatic", null, topic, confirmed);
	}
	// A fact the user's own words do not back, after outside tools or against a line of theirs: the user says yes (it
	// becomes a memory) or no (it is dropped).
	// Returns [saved, reason] like addMemory.
	function resolvePending(id, factId, keep) {
		const fact = (getBots()[id]?.pending ?? []).find((entry) => entry.id === factId);
		if (fact == null) {
			return [false, null];
		}
		const result = keep ? learn(id, fact.text, fact.topic, fact.shared === true, true) : [false, null];
		updateBot(id, { pending: (getBots()[id]?.pending ?? []).filter((entry) => entry.id !== factId) });
		return result;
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
	// What the newest message of a chat this window does not hold was when it was last read whole: its id and whether it
	// was finished. Every new message, and the end of a streaming one, changes it.
	const externalSeen = {};
	async function externalMoved(bot) {
		const [newest, err] = await Chat.recent(deps, bot.sessionId, 1);
		if (err != null) {
			return false;
		}
		const message = newest[newest.length - 1];
		if (typeof message !== "object" || message === null) {
			// No messages yet: there is nothing to scan and no newest message to remember as seen.
			delete externalSeen[bot.id];
			return false;
		}
		const time = typeof message === "object" && message !== null ? message.time : null;
		const done = typeof time === "object" && time !== null && time.completed != null;
		const seen = bot.sessionId + "|" + (typeof message === "object" && message !== null ? String(message.id ?? "") : "") + "|" + String(done);
		if (externalSeen[bot.id] === seen) {
			return false;
		}
		externalSeen[bot.id] = seen;
		return true;
	}
	// The last line of each bot's chat, for the sidebar layouts that show it. It comes from the reads below, so it costs
	// no request, and it is only kept in memory. A reply that lands while its chat is not the one on screen is unread.
	const lastLines = {};
	function noteLastLine(bot, messages) {
		const line = Model.lastLine(messages, isUserTurn);
		const before = lastLines[bot.id];
		if (line == null) {
			delete lastLines[bot.id];
		} else {
			const known = before != null && before.sessionId === bot.sessionId;
			const fresh = known && before.id !== line.id;
			line.sessionId = bot.sessionId;
			line.unread = known && !line.mine && (fresh || before.unread) && routedSessionId() !== bot.sessionId;
			lastLines[bot.id] = line;
		}
		if ((line?.id ?? "") !== (before?.id ?? "") || line?.text !== before?.text) {
			status.Fire();
		}
	}
	function lastLine(bot) {
		const line = lastLines[bot.id];
		if (line == null || line.sessionId !== bot.sessionId) {
			return null;
		}
		if (line.unread && routedSessionId() === bot.sessionId) {
			line.unread = false;
		}
		return line;
	}

	let reviewTick = 0;
	async function reviewMemories() {
		reviewTick += 1;
		for (const bot of Object.values(getBots())) {
			if (bot.sessionId != null) {
				const session = sessions.Get(bot.sessionId);
				let due = false;
				let reviewedVersion = null;
				if (session != null) {
					due = !session.busy && reviewed[bot.id] !== session.messagesVersion;
					if (due) {
						reviewedVersion = session.messagesVersion;
					}
				} else {
					due = (reviewTick === 1 || reviewTick % 5 === 0) && (await externalMoved(bot));
				}
				if (due) {
					// 100, not 20: a long turn (many tool steps) can push the user message that started it out of a
					// smaller window, and then its final reply would not teach.
					const [messages, readErr] = await Chat.recent(deps, bot.sessionId, 100);
					if (readErr != null) {
						// Not read: the next check must not take this chat as seen.
						delete externalSeen[bot.id];
						continue;
					}
					if (reviewedVersion != null) {
						reviewed[bot.id] = reviewedVersion;
					}
					noteLastLine(bot, messages);
					const cursor = bot.memoryCursor ?? "";
					let newest = cursor;
					const unread = Model.unreadFrom(messages, cursor);
					let asked = 0;
					let userTurn = false;
					// Once outside text is in a chat it stays in the bot's context, so it can be behind any later reply, not only
					// the one of its turn. The record keeps the session: the message itself leaves this window in time.
					let outside = bot.outsideSession === bot.sessionId;
					let said = "";
					for (const [index, message] of messages.entries()) {
						const messageId = typeof message === "object" && message !== null ? String(message.id ?? "") : "";
						const role = Model.roleOf(message);
						// Only an assistant reply still streaming stops the scan, so the cursor does not pass it.
						const completed = typeof message.time === "object" && message.time !== null && message.time.completed != null;
						if (role === "assistant" && !completed) {
							break;
						}
						if (role === "user") {
							userTurn = isUserTurn(message);
							said = Model.textOf(message);
						} else if (role === "synthetic") {
							// What the host or a plugin puts in the chat, such as a routine's prompt: a turn, but not the user's.
							userTurn = false;
							said = "";
						}
						outside = outside || (role === "assistant" && Model.usedOutsideTools(message));
						if (index >= unread && role === "assistant" && userTurn) {
							for (const fact of Model.rememberTags(Model.textOf(message))) {
								// After outside tools, somebody else's text may be behind the bot's wording (mail, a web page): only
								// the user's own sentence is kept without asking. For the rest, the user decides.
								const words = Model.userWords(fact.quote, said);
								const text = outside ? words : fact.text;
								if (text != null) {
									const [, reason] = learn(bot.id, text, fact.topic, fact.shared === true, words != null);
									if (reason !== "protected") {
										continue;
									}
								}
								const pending = Model.queueFact(getBots()[bot.id] ?? bot, fact.text, fact.topic, fact.shared === true ? profile() : undefined, true);
								if (pending != null) {
									updateBot(bot.id, { pending });
									asked += 1;
								}
							}
						}
						if (index >= unread && messageId !== "") {
							newest = messageId;
						}
					}
					if (asked > 0) {
						toast.Show({ title: t("memory.pending.toast", { name: bot.name }), description: t("memory.pending.toast.description"), variant: "default" });
					}
					if (outside && bot.outsideSession !== bot.sessionId) {
						updateBot(bot.id, { outsideSession: bot.sessionId });
					}
					if (newest !== cursor) {
						updateBot(bot.id, { memoryCursor: newest });
						if (session == null) {
							// Not held here, yet it moved: a held-back prompt rewrite must wait for this chat to rest.
							externalActivity[bot.id] = Math.floor(Date.now() / 1000);
						}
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
		// The user's own last requests travel word for word (handoff.js): a fresh chat must not lose what was asked.
		let lastUser = [];
		if (bot.sessionId != null) {
			// 100, as reviewMemories reads: a long tool turn can push the user's message out of a smaller window. A
			// failed read only loses the quotes; it must never block the new conversation.
			try {
				const [messages] = await Chat.recent(deps, bot.sessionId, 100);
				lastUser = Handoff.lastUserTexts(messages, Model, 3);
			} catch (e) {
				lastUser = [];
			}
		}
		// Model.HANDOFF_LIMIT is a byte budget, the same the memory gets: a brief, not a document.
		const text = Handoff.build(bot, { now: Model.now(), limitBytes: Model.HANDOFF_LIMIT, lastUserMessages: lastUser, Model });
		if (text === "") {
			return false;
		}
		updateBot(bot.id, { handoff: text, handoffAt: Model.now() });
		// Written before the session exists: the agent file the new session loads already carries the brief.
		const err = await writeBot(bot.id);
		if (err != null) {
			fail(err);
		}
		return true;
	}

	// The bot's automations as the server has them now. A read that fails is an error, never "no routines": moving or
	// removing a bot by an empty list would leave its routines running where nobody sees them.
	function loadAutomations(directory) {
		server.Invalidate("/api/experimental/automation");
		return Chat.automationsNow(deps, directory);
	}

	// The version of the routines list: it moves when the plugin changes one, when the Routines tab opens, and every
	// ROUTINES_S while something reads it, which is how a finished run shows up.
	const ROUTINES_S = 30;
	function routinesVersion() {
		return String(routines.Version()) + "." + String(Math.floor(clock() / ROUTINES_S));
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
				// Code, a command or an event: the server only makes those from a tool call the user allowed. It stays where it
				// is, and in the record, so the Routines tab still shows it and removing the bot removes it.
				meta[automation.id] = stored ?? Routines.fromTrigger(automation.trigger);
				changedMeta = true;
				toast.Show({ title: t("routines.stayed", { name: String(automation.name ?? automation.id) }), variant: "default" });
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
				automation.action?.to?.subagent ?? bot.agentId,
				directory,
				{ model: automation.action?.to?.model, expires: automation.expires },
			);
			if (createErr != null || typeof newId !== "string" || newId === "") {
				if (createErr != null) {
					fail(createErr);
				}
				meta[automation.id] = stored ?? { ...Routines.fromTrigger(trigger), runIn };
				changedMeta = true;
				continue;
			}
			// Paused before the old one goes: a routine the user stopped must never come back running.
			const pauseErr = automation.status === "paused" ? await Chat.automationAction(deps, "pause", newId) : null;
			if (pauseErr != null) {
				await Chat.deleteAutomation(deps, newId);
				fail(pauseErr);
				meta[automation.id] = stored ?? { ...Routines.fromTrigger(trigger), runIn };
				changedMeta = true;
				continue;
			}
			const deleteErr = await Chat.deleteAutomation(deps, automation.id);
			if (deleteErr != null) {
				await Chat.deleteAutomation(deps, newId);
				fail(deleteErr);
				meta[automation.id] = stored ?? { ...Routines.fromTrigger(trigger), runIn };
				changedMeta = true;
				continue;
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

	// A second press while the first is still at work joins it, instead of making a second chat.
	const renewing = {};
	async function newConversation(held) {
		const { id } = held;
		renewing[id] ??= renewChat(held);
		try {
			await renewing[id];
		} finally {
			delete renewing[id];
		}
	}

	async function renewChat(held) {
		let bot = fresh(held);
		if (bot == null) {
			return;
		}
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
		// The routines list may have changed while the hand-off was written and the session made.
		bot = fresh(bot);
		if (bot == null) {
			return;
		}
		markBotOwner(bot, sessionId);
		let routineMeta = bot.routineMeta;
		try {
			routineMeta = await migrateAutomations(bot, oldSessionId, sessionId, directory);
		} catch (e) {
			fail(errorText(e));
		}
		updateBot(bot.id, { sessionId, directory, routineMeta });
		routines.Fire();
		if (typeof oldSessionId === "string" && oldSessionId !== "" && oldSessionId !== sessionId) {
			clearBotOwner(oldSessionId);
		}
		openChat(bot);
	}

	// Existing chats stay where they were until this runs. A bot that already has a folder keeps it.
	async function moveChat(held) {
		const bot = fresh(held);
		if (bot == null) {
			return;
		}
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
		remoteTouched = true;
		const cleanUrl = typeof url === "string" ? url.trim().replace(/\/+$/, "") : "";
		const moves = cleanUrl !== (getPrefs().botsRemoteUrl ?? "");
		if (moves) {
			await connections.leave();
		}
		const cleanToken = typeof token === "string" ? token.trim() : "";
		remoteToken = cleanUrl === "" ? "" : cleanToken;
		AgentFile.setRemote({ url: cleanUrl, token: remoteToken });
		setPref("botsRemoteUrl", cleanUrl === "" ? undefined : cleanUrl);
		task.spawn(() => connections.arrive());
		if (remoteToken !== "" && !(await storeRemoteToken(remoteToken))) {
			// No keyring on this system: the prefs are the only place left, and the user is told.
			setPref("botsRemoteToken", cleanToken);
			toast.Show({ title: t("toast.saved"), description: t("settings.remote.tokenPlain"), variant: "default" });
			return true;
		}
		setPref("botsRemoteToken", undefined);
		if (remoteToken === "") {
			try {
				await secretsService()?.DeleteAsync(REMOTE_TOKEN_KEY);
			} catch (e) {
				// Nothing stored, or no keyring: there is no token to remove.
			}
		}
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

	async function runRoutine(held, name, prompt) {
		const bot = fresh(held);
		if (bot == null || bot.sessionId == null) {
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
	async function removeBot(held) {
		const bot = fresh(held);
		if (bot == null) {
			return;
		}
		// Routines outlive the record: delete the bot's automations first so they stop firing. If one cannot be deleted,
		// or the files cannot be removed, the bot stays so the user can try again.
		let directory = bot.directory;
		const sessionId = bot.sessionId;
		if ((typeof directory !== "string" || directory === "") && sessionId != null) {
			const session = sessions.Get(sessionId);
			directory = session != null && typeof session.directory === "string" ? session.directory : null;
		}
		let failed = false;
		const cleanupAutomations = async () => {
			const [automations, listErr] = await loadAutomations(directory);
			if (listErr != null) {
				// Automations off (403/404) means there is nothing to clean up; anything else is worth showing.
				const lower = listErr.toLowerCase();
				if (!(lower.includes("disabled") || lower.includes("403") || lower.includes("404"))) {
					fail(listErr);
					failed = true;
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
						if (deleteErr != null && !String(errorText(deleteErr)).includes("404")) {
							failed = true;
							fail(deleted ? deleteErr : errorText(deleteErr));
						}
					}
				}
			}
		};
		try {
			await cleanupAutomations();
		} catch (e) {
			failed = true;
			fail(errorText(e));
		}
		if (failed) {
			return;
		}
		if (bot.owned === true) {
			// A write still running would put the files back after they are removed; new ones are refused now.
			removing[bot.id] = true;
			await writing[bot.id]?.done;
			let err = null;
			try {
				err = await AgentFile.remove(process, bot.agentId);
			} catch (e) {
				err = errorText(e);
			}
			if (err != null) {
				delete removing[bot.id];
				fail(err);
				return;
			}
		}
		const nextBots = { ...getBots() };
		delete nextBots[bot.id];
		delete live[bot.id];
		delete bursts[bot.id];
		delete lastPress[bot.id];
		delete reviewed[bot.id];
		View.forgetBot(bot.id);
		// Per-bot bookkeeping of the context work: a bot made later with the same id must start clean.
		promptPending = PromptSync.clear(promptPending, bot.id);
		delete foldedBots[bot.id];
		delete externalActivity[bot.id];
		delete externalSeen[bot.id];
		delete pendingRename[bot.id];
		delete pendingReasons[bot.id];
		delete writeFailures[bot.id];
		setBots(nextBots);
		delete removing[bot.id];
		// A bot made later with the same id must not find this one's access.
		syncConnections();
		// Clear the deleted bot's session ownership after the record is gone (other bots sharing it keep theirs).
		clearBotOwner(sessionId);
		if (getPrefs().selected === bot.id) {
			setPref("selected", undefined);
		}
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
		let failed = null;
		for (const id of Object.keys(getBots())) {
			const err = await writeBot(id);
			if (err != null && getBots()[id] != null) {
				failed ??= err;
				promptPending = { ...promptPending, [id]: { pendingSince: 0, reasons: ["load"] } }; // flushPrompts tries again
			}
		}
		if (failed != null) {
			fail(failed); // once: when the disk or the server is out of reach, every bot fails the same way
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

	// A routine that fails only showed in the Routines tab, so nobody knew unless they opened it. Each failed run is
	// told once. The list is read every five minutes, and only for bots that have routines.
	// What was told is kept in the record (`routineMeta[id].seen`), so a restart or another window does not repeat it.
	async function reportFailedRoutines() {
		for (const bot of Object.values(getBots())) {
			if (Object.keys(bot.routineMeta ?? {}).length === 0) {
				continue;
			}
			const [automations, listErr] = await loadAutomations(bot.directory);
			if (listErr != null) {
				continue;
			}
			for (const automation of automations) {
				const id = automation?.id;
				const known = getBots()[bot.id]?.routineMeta?.[id];
				if (typeof id !== "string" || known == null) {
					continue;
				}
				const run = String(automation.lastRunAt ?? automation.runCount ?? "");
				const paused = automation.status === "paused";
				const outcome = String(automation.lastOutcome ?? "");
				const before = known.seen;
				const same = before != null && before.run === run && before.outcome === outcome;
				if (same && (before.paused === true) === paused) {
					continue;
				}
				let error;
				if (outcome === "failed") {
					error = String(automation.lastOutput ?? "");
				} else if (same) {
					error = before.error;
				} else if ((outcome === "fired" || outcome === "late") && typeof automation.lastRunAt === "number") {
					error = await runErrorOf(bot, automation);
					if (error === undefined && Date.now() - automation.lastRunAt < 86400000) {
						continue; // still at work: the next check looks again
					}
					error = error === "" ? undefined : error;
				} else {
					continue;
				}
				// Read again: another window may have told it while the messages were read.
				const meta = getBots()[bot.id]?.routineMeta ?? {};
				if (meta[id] == null || JSON.stringify(meta[id].seen) !== JSON.stringify(before)) {
					continue;
				}
				updateBot(bot.id, { routineMeta: { ...meta, [id]: { ...meta[id], seen: { run, outcome, paused, error } } } });
				// A routine the user resumed, or paused after a run that answered, is not a new failure.
				if (error !== undefined && !(same && (!paused || outcome !== "failed"))) {
					const why = paused ? t("routines.pausedBy", { reason: error }) : error;
					toast.Show({
						title: t("toast.routineFailed"),
						description: bot.name + ": " + String(automation.name ?? id) + (why === "" ? "" : ". " + why),
						variant: "error",
					});
				}
			}
		}
	}
	// Why the last run of a routine failed ("" when it answered, undefined while nothing says so). The server names the
	// run's message and, for a subagent, its session.
	async function runErrorOf(bot, automation) {
		const run = automation.id + "_" + String(automation.runCount);
		const to = automation.action?.to;
		const session = to?.subagent != null ? "ses_" + run : (to?.session ?? bot.sessionId);
		if (typeof session !== "string") {
			return undefined;
		}
		const [messages] = await Chat.recent(deps, session, 50);
		return Routines.runError(messages, "msg_" + run);
	}
	task.spawn(async () => {
		while (!disposed) {
			await task.wait(300);
			try {
				await reportFailedRoutines();
			} catch (e) {
				// The next check tries again.
			}
		}
	});

	// Proactive compaction (context-runner.js, context-policy.js): every turn resends the whole session, so a bot's chat
	// is folded once it reaches the smaller of a fixed cap (200k by default) and half the model window, or earlier when
	// it sits idle with 100k+ before the prompt cache expires. One request per check, never while a turn runs; a failure
	// backs off 60 s, 5 min, 15 min and shows in the panel instead of retrying silently forever.
	function onContextEvent(evt) {
		const bot = evt.botId != null ? getBots()[evt.botId] : null;
		const name = bot != null ? bot.name : "";
		if (evt.kind === "compact-failed") {
			// One toast per failure streak; the panel keeps the error and the next retry in view.
			if (evt.failures === 1) {
				toast.Show({ title: t("toast.compact.failed"), description: name + ": " + String(evt.error ?? ""), variant: "error" });
			}
		} else if (evt.kind === "host-compacted" || evt.kind === "compacted") {
			// A fold landed (ours, "compacted", or the host's own): a held-back prompt rewrite costs nothing extra now.
			if (evt.botId != null) {
				foldedBots[evt.botId] = true;
			}
		} else if (evt.kind === "compact-queued") {
			// Accepted; it lands with the bot's next turn. Nothing to say yet.
			return;
		} else if (evt.kind === "suggest-fresh") {
			toast.Show({ title: t("toast.fresh.suggest"), description: name, variant: "default" });
		}
		changed.Fire();
	}

	// Marks the agent files written with another profile (or older memory rules) as due. The mark is in the bot's record,
	// so a reload, or another window, does not lose it.
	function holdStalePrompts() {
		const stamp = stampNow();
		for (const bot of Object.values(getBots())) {
			const held = PromptSync.pending(promptPending, bot.id);
			if (bot.owned !== true || bot.promptStamp === stamp) {
				if (held != null && held.reasons.length === 1 && held.reasons[0] === "profile") {
					promptPending = PromptSync.clear(promptPending, bot.id);
				}
			} else if (held == null) {
				promptPending = { ...promptPending, [bot.id]: { pendingSince: Math.floor(Date.now() / 1000), reasons: ["profile"] } };
			}
		}
	}
	// Writes the agent files whose rewrite was held back, once it no longer costs a warm cache.
	async function flushPrompts() {
		holdStalePrompts();
		for (const id of Object.keys(promptPending)) {
			const bot = getBots()[id];
			if (bot == null) {
				promptPending = PromptSync.clear(promptPending, id);
				continue;
			}
			const session = bot.sessionId != null ? sessions.Get(bot.sessionId) : null;
			const busy = sessionBusy(session);
			if (busy && !PromptSync.urgent(promptPending, id)) {
				// Never mid-turn: the next step would pay for the whole prompt again. A fold stays noted for later.
				continue;
			}
			const now = Math.floor(Date.now() / 1000);
			if (writeFailures[id] != null && now < writeFailures[id].retryAt) {
				continue;
			}
			// A session this window does not hold has no measured activity: count from the later of when the change was
			// held back and when that chat last moved, so a busy chat elsewhere keeps its cache too.
			const held = PromptSync.pending(promptPending, id);
			let idleS = idleOf(bot);
			if (session == null) {
				const since = held != null && typeof held.since === "number" ? held.since : now;
				idleS = now - Math.max(since, externalActivity[id] ?? 0);
			}
			const due = PromptSync.due(promptPending, { botId: id, now, idleS, busy, compacted: foldedBots[id] === true });
			if (due || bot.sessionId == null || !contextSettings().deferPrompt) {
				// writeFiles clears the pending entry once the write lands; a failed write keeps it for the next check.
				const err = await writeBot(id);
				server.Invalidate("/api/agent");
				if (err != null && writeFailures[id]?.count === 1) {
					fail(err);
				}
			}
		}
		for (const id of Object.keys(foldedBots)) {
			if (promptPending[id] == null) {
				delete foldedBots[id];
			}
		}
	}

	task.spawn(async () => {
		while (!disposed) {
			await task.wait(30);
			try {
				const all = getBots();
				contextState = await ContextRunner.tick(
					{
						bots: all,
						getSession: (id) => sessions.Get(id),
						contextOf: (session) => Chat.contextOf(deps, session),
						compact: (id) => Chat.compact(deps, id),
						// When the session's last step ran (ms): idleness that survives reloads and other windows.
						activityAt: (session) =>
							typeof session.usageCreated === "number" && session.usageCreated > 0 ? Math.floor(session.usageCreated / 1000) : undefined,
						// Wall-clock seconds: the CPU clock barely moves while the app waits between turns.
						now: () => Math.floor(Date.now() / 1000),
						settings: contextSettings(),
						policy: ContextPolicy,
						ledger: ContextLedger,
						onEvent: onContextEvent,
					},
					contextState,
				);
				const liveSessions = [];
				for (const bot of Object.values(all)) {
					if (bot.sessionId != null) {
						liveSessions.push(bot.sessionId);
					}
				}
				// Sessions no bot owns any more (deleted bot, new conversation) leave all three maps.
				const keep = new Set(liveSessions);
				const only = (map) => {
					const out = {};
					for (const [key, value] of Object.entries(map ?? {})) {
						if (keep.has(key)) {
							out[key] = value;
						}
					}
					return out;
				};
				contextState = {
					...contextState,
					ledger: ContextLedger.prune(contextState.ledger, liveSessions),
					policyBySession: only(contextState.policyBySession),
					lastActivity: only(contextState.lastActivity),
				};
			} catch (e) {
				// One bad pass must not stop the loop; the next check reads everything again.
			}
			try {
				await flushPrompts();
			} catch (e) {
				// Same: a failed write is retried on the next check.
			}
		}
	});

	// The animation clock. It runs at 12 Hz only while the window has focus and a surface on screen draws an animated
	// avatar (Avatar.drawnAt); each tick asks those surfaces for a frame, and their memos build only the avatars again.
	// With no animated avatar drawn it only checks once a second whether one came back, and fires nothing. Without
	// focus, or without bots, it stops. The host reports focus changes; a host without them counts as focused.
	function startClock() {
		if (clockOn || disposed || !focused) {
			return;
		}
		clockOn = true;
		task.spawn(async () => {
			try {
				await runClock();
			} finally {
				clockOn = false;
			}
		});
	}

	async function runClock() {
		const startedAt = clock();
		let lastSweep = startedAt;
		let first = true;
		while (!disposed && focused && Object.keys(getBots()).length > 0) {
			const drawn = Avatar.drawnAt();
			const awake = drawn > 0 && clock() - drawn < AWAKE_S;
			await task.wait(first || awake ? 1 / 12 : 1);
			first = false;
			if (disposed || !focused) {
				return;
			}
			const now = clock();
			const shown = Avatar.drawnAt();
			if (shown > 0 && now - shown < AWAKE_S) {
				anim.Fire();
			}
			// Releases frames of sprites no surface drew for a while; never inside a render.
			if (now - lastSweep >= 1 && now - startedAt > Avatar.IDLE_S) {
				lastSweep = now;
				Avatar.sweep();
			}
		}
	}

	const focusSignal = ctx.FocusChanged;
	if (focusSignal != null && typeof focusSignal.Connect === "function") {
		try {
			focusSignal.Connect((hasFocus) => {
				focused = hasFocus;
				if (hasFocus) {
					tickLive();
					startClock();
				}
			});
		} catch (e) {
			// A host without focus reports: the clock simply keeps running.
		}
	}
	try {
		// Another window made the first bot.
		bots.Changed.Connect(() => {
			startClock();
		});
	} catch (e) {
		// No store signal: this window's own changes start the clock (setBots).
	}
	// A session changing is the event that moves a bot between idle, thinking, working, waiting, done and blocked.
	try {
		sessions.Changed.Connect(() => {
			tickLive();
		});
	} catch (e) {
		// A host without the signal still refreshes on every tool call, dock sync and focus change.
	}
	// Tools starting and ending move a busy bot between thinking and working. Without these events it stays on thinking.
	for (const type of Activity.EVENTS) {
		try {
			server.OnEvent(type, { allServers: true }).Connect((event) => {
				const id = event != null && event.data != null ? event.data.sessionID : null;
				if (id != null && Object.values(getBots()).some((bot) => bot.sessionId === id) && activity.note(event, clock())) {
					tickLive();
				}
			});
		} catch (e) {
			// Same.
		}
	}
	tickLive();
	startClock();

	// Which slot the bot strip gets decides its shape: a wrapped grid in the sidebar, a single sideways row at the
	// window's bottom. 1.14 added sidebar sections; older builds keep the bottom slot.
	const contractMatch = /^(\d+)\.(\d+)/.exec(ctx.contract);
	const has114 = contractMatch != null && Number(contractMatch[1]) === 1 && Number(contractMatch[2]) >= 14;

	// Held in a variable so the optional call module can be attached after it is created (the panel reads deps.call).
	// --- Per-bot knowledge docs, bot-owned skills, and shareable templates ---
	// One change of a bot's documents at a time: each reads the list, writes the files and their index, and saves the list.
	const docTurns = {};
	function docTurn(botId, change) {
		const turn = (docTurns[botId] ?? Promise.resolve()).then(() => {
			const bot = getBots()[botId];
			return bot == null ? false : change(bot);
		});
		docTurns[botId] = turn.catch(() => {});
		return turn;
	}

	async function uploadKnowledge(botId) {
		const [paths, pickErr] = await AgentFile.pickFiles(process, { title: t("knowledge.upload") });
		if (pickErr != null) {
			fail(pickErr);
			return false;
		}
		if (!Array.isArray(paths) || paths.length === 0) {
			return false;
		}
		return docTurn(botId, (bot) => importDocs(bot, paths));
	}

	async function importDocs(bot, paths) {
		const existing = Array.isArray(bot.knowledge) ? bot.knowledge.slice() : [];
		const room = Math.max(0, Model.KNOWLEDGE_MAX_FILES - existing.length);
		if (room === 0) {
			fail(t("knowledge.limit", { max: Model.KNOWLEDGE_MAX_FILES }));
			return false;
		}
		const [added, impErr] = await AgentFile.importKnowledgeFiles(process, bot.agentId, paths.slice(0, room), existing);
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
		saveBot(bot.id, { knowledge: next }, true);
		toast.Show({ title: t("knowledge.title"), description: t("knowledge.uploaded", { n: added.length }), variant: "success" });
		return true;
	}

	function addKnowledgeNote(botId, rawName, content) {
		return docTurn(botId, (bot) => saveNote(bot, rawName, content));
	}

	async function saveNote(bot, rawName, content) {
		const fname = Model.knowledgeName(rawName, bot.knowledge);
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
		const entry = { name: fname, source: Model.knowledgeSource(rawName), size: body.length, summary: Model.knowledgeSummary(body), addedAt: Date.now() };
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
		saveBot(bot.id, { knowledge: next }, true);
		toast.Show({ title: t("knowledge.title"), description: t("knowledge.saved", { name: fname }), variant: "success" });
		return true;
	}

	function removeKnowledge(botId, name) {
		return docTurn(botId, (bot) => removeDoc(bot, name));
	}

	async function removeDoc(bot, name) {
		const next = (Array.isArray(bot.knowledge) ? bot.knowledge : []).filter((d) => d && d.name !== name);
		const err = await AgentFile.removeKnowledgeDoc(process, bot.agentId, name, next);
		if (err != null) {
			fail(err);
			return false;
		}
		saveBot(bot.id, { knowledge: next }, true);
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
		// Only what the bot lists: its folder can hold the documents of a removed bot that had the same name.
		const tpl = Model.buildTemplate(bot, Model.listedDocs(docs, bot.knowledge), Array.isArray(bot.ownSkills) ? bot.ownSkills : []);
		const [saved, saveErr] = await AgentFile.saveTextFile(process, bot.id + ".bot.json", t("template.export"), JSON.stringify(tpl, null, 2));
		if (saveErr != null) {
			fail(saveErr);
		}
		if (!saved) {
			return false;
		}
		toast.Show({ title: t("template.export"), description: t("template.exported", { name: bot.name }), variant: "success" });
		return true;
	}

	async function importTemplate() {
		const [paths, pickErr] = await AgentFile.pickFiles(process, {
			title: t("template.import"),
			filter: "Rune Bot Template (*.bot.json;*.json)|*.bot.json;*.json|All files (*.*)|*.*",
			extensions: ["json"],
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
			} else {
				fail(sErr);
			}
		}
		let knowledgeMeta = [];
		if ((tpl.knowledge ?? []).length > 0) {
			const now = Date.now();
			for (const d of tpl.knowledge) {
				knowledgeMeta.push({ name: d.name, source: d.source, size: d.content.length, summary: d.summary, addedAt: now });
			}
			const docsErr = await AgentFile.writeKnowledgeDocs(process, created.agentId, tpl.knowledge, knowledgeMeta);
			if (docsErr != null) {
				fail(docsErr);
				knowledgeMeta = [];
			}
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

	// Services the bots may use, through OpenCode's own MCP client and sign-in (connections-runner.js).
	const connections = createConnections({
		deps,
		wait: (seconds) => task.wait(seconds),
		spawn: (run) => task.spawn(run),
		now: () => Date.now() / 1000,
		getBots,
		saveBot,
		getPrefs,
		setPref,
		secrets: secretsService,
		write: (document, plugin) => AgentFile.writeConnections(process, document, plugin),
		isRemote: () => typeof AgentFile.isRemote === "function" && AgentFile.isRemote(),
		remoteSupport: () => AgentFile.remoteConnections(),
		openUrl: (url) => system.OpenExternal(url),
		changed,
		fail,
		t,
		disposed: () => disposed,
	});
	syncConnections = () => {
		if (connections.enabled().length > 0) {
			task.spawn(() => connections.sync());
		}
	};
	// Brings the server half up to this version, and covers records changed while it could not be written.
	task.spawn(async () => {
		await remoteReady;
		await connections.start();
	});

	const viewDeps = {
		ctx,
		connections,
		server,
		toast,
		sessions,
		panelId: PANEL,
		t,
		changed,
		getBots,
		getPrefs,
		setPref,
		bloodpiChanged: (on) => {
			if (bloodpi != null) {
				bloodpi.changed(on);
			}
		},
		selectedBot,
		refreshAgents,
		agentsVersion: () => agentsVersion,
		startChat,
		statusOf,
		lastLine,
		routedSession: () => routedSessionId(),
		animVersion: () => anim.Version(),
		dataVersion,
		envVersion: () => envVersion,
		// Everything the surfaces read that is not a frame of an avatar, a text field or a server read.
		version: () => [changed.Version(), dataVersion(), envVersion, status.Version()].join("|"),
		routines,
		routinesVersion,
		remoteToken: () => remoteToken,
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
		writeAgent: (bot) => writeBot(bot.id),
		removeBot,
		gazeFor,
		saveBot,
		makeEditable,
		addMemory,
		resolvePending,
		profile,
		addProfile,
		removeProfile,
		shareMemory,
		editMemory,
		newConversation,
		// Context section of the panel: read-only status in render, settings through the prefs store.
		contextStatus: (bot) => {
			const session = bot.sessionId != null ? sessions.Get(bot.sessionId) : undefined;
			const [used, limit] = Chat.contextOf(deps, session);
			return ContextRunner.status(contextState, bot.sessionId, ContextPolicy, contextSettings(), used, limit);
		},
		contextSettings,
		setContextSetting: (key, value) => {
			setPref("context", ContextSettings.set(getPrefs().context, key, value));
		},
		ContextSettings,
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
		// Composer strip action: opens this bot's settings panel beside its chat, the same call the menu and sidebar make.
		composerAgent: () => composerAgent,
		openBotPanel: (held) => {
			const bot = fresh(held);
			const sessionId = bot != null && typeof bot.sessionId === "string" ? bot.sessionId : null;
			// The panel shows the selected bot, and a chat opened from a tab selects nobody.
			if (bot != null && getPrefs().selected !== bot.id) {
				rememberBot(bot.id);
			}
			try {
				if (sessionId != null) {
					layout.OpenPanel(PANEL, { sessionId });
				} else {
					layout.OpenPanel(PANEL);
				}
			} catch (e) {
				// The bot's chat stays usable even if the host refuses to open the panel.
			}
		},
		call: null,
	};
	// EdgeDock's program does not ship with the plugin, so its setting, command and automatic start exist only where
	// the program is installed in the Bots data folder. The view reads viewDeps.dock on each draw.
	if (value === "windows" && process && typeof process.Spawn === "function" && typeof appService.PluginDataDir === "function") {
		let closed = false;
		ctx.Disposing.Connect(() => {
			closed = true;
		});
		task.spawn(async () => {
			try {
				const dir = appService.PluginDataDir();
				if (!dir) {
					return;
				}
				// where.exe only answers with its exit code: 0 when the file is there.
				const out = await process.RunAsync({ program: "where.exe", args: ["/Q", dir + ":EdgeDock.Bots.v2.exe"], timeout: 10 });
				if (!out.ok || closed) {
					return;
				}
				viewDeps.dock = require("./edgedock")(ctx, process, deps, getBots, selectedBot, fail, changed, getPrefs, setPref, tickLive, statusOf);
				changed.Fire();
			} catch (e) {
				// Without an answer the dock stays hidden; the bots do not depend on it.
			}
		});
	}
	const view = View.new(viewDeps);

	Routines.useClock((at) => i18n.Date(at, "monthDayTime"));
	Team.init({
		chat: deps,
		sessions,
		disposed: () => disposed,
		getBots,
		getPrefs,
		saveBot,
		addMemory,
		resolvePending,
		profile,
		addProfile,
		removeProfile,
		shareMemory,
		editMemory,
		createBot,
		changed,
		models,
		colorFor: Avatar.defaultColor,
		notify: (title, description) => {
			toast.Show({ title, description, variant: "default" });
		},
	});

	// The page of cards the bots fill and the user arranges (dashboard.js), and beside it the user's own boards while the
	// Fridge plugin is on: it keeps those and lends them here (lent.js), so there is one Fridge for everything.
	const frame = { full: null };
	const boardHost = {
		ctx, deps, t, i18n, toast, sessions, layout, fail, openChat, frame,
		icon: "fridge",
		botsChanged: bots.Changed,
		mode: dashboardMode,
		modeChanged: prefs.Changed,
		busy: sessionBusy,
		routedSession: () => routedSessionId(),
		disposed: () => disposed,
		send: (session, text) => Chat.send(deps, session, text),
		project: () => DashboardModel.projectOf(sessions.Get(routedSessionId() ?? "")),
	};
	let contracts = null;
	let lent = null;
	try {
		contracts = ctx.GetService("Contracts");
		lent = createLent({
			...boardHost, live: contracts.Use("fridge"),
			here: () => {
				const session = sessions.Get(routedSessionId() ?? "");
				return session == null ? null : { session: session.id, name: session.title || "OpenCode" };
			},
		});
	} catch (e) {
		lent = null; // no contracts in this version: each keeps to itself
	}
	const boardFace = (bot) => Sprite.node({
		key: "who", avatar: bot.avatarId ?? "cat", material: bot.material ?? "solid", color: bot.color ?? Avatar.defaultColor(bot.avatarId),
		state: "idle", age: 0, size: 18, pad: 0, t: 0, still: true, label: bot.name,
	});
	const mine = () => (lent !== null && lent.on() ? lent.board : null);
	const dashboard = createDashboard({
		...boardHost, getBots, mine,
		isMain: Team.isMain,
		memo: Sprite.memo,
		face: boardFace,
		elsewhere: () => (mine() === null ? null : "This chat is not a bot's. Its cards go on the user's own boards: use fridge_write instead."),
		skill: {
			write: async (id, text) => { await remoteReady; return AgentFile.writeBotSkill(process, id, text); },
			remove: async (id) => { await remoteReady; return AgentFile.removeBotSkill(process, id); },
		},
	});
	// The Fridge's tools in every folder, and not only in that of the chat on screen.
	const bridge = createBridge({
		ctx, server, id: "rune-bots-fridge", name: "Bots", tools: dashboard.TOOLS,
		on: dashboard.on,
		local: async () => { await remoteReady; return !(typeof AgentFile.isRemote === "function" && AgentFile.isRemote()); },
		knows: (agent) => agent != null && Object.values(getBots()).some((bot) => bot.agentId === agent),
		log: deps.log,
		disposed: () => disposed,
	});
	bots.Changed.Connect(bridge.keep);
	prefs.Changed.Connect(bridge.keep);
	viewDeps.dashboard = { ...dashboard, mine, face: boardFace, count: () => dashboard.count() + (mine()?.count() ?? 0) };
	lent?.board.changed.Connect(() => {
		dashboard.changed.Fire();
		changed.Fire();
	});
	if (contracts !== null) {
		// A plain fact, given again when it changes: a signal of this plugin does not reach the other.
		let given = null;
		let said;
		const tell = () => {
			if (dashboard.on() !== said && !disposed) {
				said = dashboard.on();
				given?.Withdraw();
				given = contracts.Provide("bots.dashboard", {
					version: 2, on: said,
					open: (tab) => { dashboard.openMine(tab); },
					/** Whether a chat is a bot's, whose cards go on its own page. */
					isBot: (session, agent) => Object.values(getBots()).some((bot) => bot.sessionId === session || (agent != null && bot.agentId === agent)),
				});
			}
		};
		bots.Changed.Connect(tell);
		prefs.Changed.Connect(tell);
		tell();
	}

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
			"List the user's bots (persistent agents, each with its own chat): id, name, what it does, status now, and a note when something limits it. you is your own id. Use it to pick who to ask; skip it when you already know the bot's name.",
		inputSchema: { type: "object", properties: {}, additionalProperties: false },
		call: (_args, context) => {
			tickLive();
			return Team.list(context.sessionId, statusOf);
		},
	});
	addTool({
		name: "bots_ask",
		description:
			"Ask another bot to do or answer something, and get its reply. Use it when that bot's role, memory or connected accounts fit the task better than yours; not for what you can do yourself, and not to answer a bot that asked you (your normal reply goes back to it). Returns the reply, or says that it will come to this chat on its own: then do not ask again.",
		inputSchema: {
			type: "object",
			properties: {
				bot: { type: "string", description: "The bot's id or name, from bots_list." },
				message: { type: "string", description: "It cannot see your chat. Say the goal, the facts and paths it needs, what to leave alone, and what to send back. Example: 'Check F:/shop/orders.csv for orders without an invoice since 1 June. Do not change the file. Send back their numbers and the total.'" },
				wait: {
					type: "boolean",
					description:
						"Default true: wait up to 24 s. False for long work: it returns at once and the reply comes to this chat later.",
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
			"Start a voice call with the user, as yourself, with your tools and memory. Use it when the user asks to call or to talk by voice; never say you cannot. Returns the URL of the call page: open it with your browser tool in this session's pane (if it is `browse`, pass browser: \"in-app\").",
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
				"not the system browser, not curl; with `browse`, pass browser: \"in-app\"). If a rune-call tab is already open, navigate that tab to it instead of opening a new one: " +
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
			"Read a bot's settings: description, instructions, model, permission, skills, connected accounts and memories with their ids. The main bot may read any bot; others only themselves. Read a bot before you change its instructions or remove a memory.",
		inputSchema: {
			type: "object",
			properties: { bot: { type: "string", description: "The bot's id or name." } },
			required: ["bot"],
			additionalProperties: false,
		},
		call: async (args, context) => {
			const [value, err] = await Team.get(context.sessionId, args.bot);
			if (err != null) {
				throw new Error(err);
			}
			return value;
		},
	});
	addTool({
		name: "bots_update",
		description:
			"Main bot only: change another bot for good. Pass only the fields to change; the rest stays. The user is asked to approve each call, so put every change to a bot in one call and tell the user first what you will change. To have a bot do a task, use bots_ask instead.",
		inputSchema: {
			type: "object",
			properties: {
				bot: { type: "string", description: "The bot's id or name." },
				name: { type: "string" },
				description: { type: "string" },
				instructions: { type: "string", description: "Its whole new instructions: they replace the old ones, so read those with bots_get and keep what still holds." },
				model: { type: "string", description: "provider/model, or empty for the agent's default." },
				permission: { type: "string", enum: ["ask", "readonly"], description: "ask: the user approves edits and commands. readonly: none. Full access is only the user's to give." },
				skills: {
					description: 'The only skills it may use, by id, or "all".',
					anyOf: [{ type: "array", items: { type: "string" } }, { type: "string", enum: ["all"] }],
				},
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
		call: async (args, context) => {
			return result(...(await Team.update(context.sessionId, args)));
		},
	});
	addTool({
		name: "bots_create",
		description:
			"Main bot only: create a lasting new bot with its own chat, when the user wants one. For a single task ask a bot that exists, or do it yourself. The user is asked to approve it. It starts with permission 'ask' (readonly for Plan) and without connected accounts. Returns its id.",
		inputSchema: {
			type: "object",
			properties: {
				name: { type: "string" },
				description: { type: "string", description: "What it does, one line. The other bots choose by it who to ask." },
				instructions: { type: "string", description: "How it should work: its role, what it does and does not do, and how it answers. Memory and team rules are added by themselves." },
				base: {
					type: "string",
					enum: ["build", "plan"],
					description: "Base prompt it inherits: Build or Plan (default build).",
				},
				avatar: { type: "string", description: "Leave it out for an automatic one. Otherwise cat, ghost, rocket, star, book, mug or similar, or <style>:<shape>:<expression> with style bloub (flat), plush, sticker or matrix, such as plush:ghost:happy. plush also takes a character with its own face: plush:nexo:own (nexo, vita, cloe, malu, yoshi, fred). Shapes: circle, pebble, squircle, capsule, triangle, hexagon, cloud, droplet, square, diamond, pentagon, ghost, jellyfish, octopus, spark, flower. Expressions: neutral, attentive, surprised, excited, happy, laughing, angry, sad, scared, wary, confused, curious, proud, shy, unimpressed, sleepy." },
			},
			required: ["name"],
			additionalProperties: false,
		},
		call: async (args, context) => {
			return result(...(await Team.create(context.sessionId, args)));
		},
	});

	dashboard.TOOLS.forEach(addTool);

	if (has114) {
		ctx.AddSlot({ id: "bots", at: "sidebar.section", order: 10, render: view.sidebar });
	} else {
		ctx.AddSlot({ id: "bots", at: "window.bottom", render: view.sidebar });
	}

	// The agent chosen in the composer, for the strip: another bot can be picked in a bot's chat. OpenCode tells when its
	// picker closes but not when the agent changes in another way, so it is also asked twice a second in a bot's chat.
	let composer = null;
	try {
		composer = ctx.GetService("Composer");
	} catch (e) {
		// A host without it: the strip shows the chat's own bot.
	}
	function readAgent() {
		let agent = null;
		try {
			agent = composer.Active() === true ? composer.Agent() : null;
		} catch (e) {
			agent = null;
		}
		if (agent !== composerAgent) {
			composerAgent = agent;
			changed.Fire();
		}
	}
	if (composer != null && typeof composer.Agent === "function") {
		if (composer.PickerChanged != null) {
			composer.PickerChanged.Connect(readAgent);
		}
		task.spawn(async () => {
			while (!disposed) {
				await task.wait(0.5);
				if (!disposed && focused && Model.botForSession(getBots(), routedSessionId()) !== null) {
					readAgent();
				}
			}
		});
	}

	// Compact bot strip above the composer when the active session is a bot's chat (slot composer.before, contract
	// 1.22). Guarded: a host that rejects the slot still loads the rest of the plugin.
	if (typeof ctx.AddSlot === "function") {
		try {
			ctx.AddSlot({ id: "composerBot", at: "composer.before", order: 10, render: view.composerBefore });
		} catch (e) {
			// Slot rejected: the composer keeps its normal layout.
		}
	}

	// @bot: mentions (contract 1.22), synchronous from the in-memory bot records and capped by Model.mentionItems.
	if (typeof ctx.AddMentionProvider === "function") {
		try {
			ctx.AddMentionProvider({
				id: "bot",
				label: t("mention.bots"),
				icon: "brain",
				prefix: Model.MENTION_PREFIX,
				query: (text, _context) => {
					try {
						return Model.mentionItems(Object.values(getBots()), text);
					} catch (e) {
						// A broken record must never break the composer's mention lookup.
						return [];
					}
				},
			});
		} catch (e) {
			// Host rejected the provider: mentions keep their usual behavior.
		}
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

	ctx.AddPanel(dashboard.panel);
	try {
		ctx.AddSlot({ id: "dashboardStage", at: "composer.before", order: 11, render: () => dashboard.stage() });
	} catch {
		// Without this slot a free card is only tried out while the dashboard is open.
	}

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

	dashboard.dialogs.forEach((spec) => ctx.AddDialog(spec));
	lent?.board.dialogs.filter((spec) => spec.id === "mineHistory").forEach((spec) => ctx.AddDialog(spec));

	ctx.AddDialog({
		id: "connect",
		title: t("connections.open"),
		size: "large",
		render: view.connectDialog,
	});

	ctx.AddSettingsPage({
		id: "bots",
		title: t("settings.title"),
		description: t("settings.description"),
		icon: "brain",
		entries: [
			{ id: "bots", title: t("settings.bots") },
			// view.js opens the tab of the entry being revealed (SETTINGS_TAB_OF).
			{ id: "material", title: t("settings.material") },
			{ id: "dashboard", title: t("dashboard.title"), keywords: "dashboard cards hide disable tablero tarjetas ocultar desactivar" },
			{ id: "layout", title: t("settings.layout"), keywords: "sidebar names preview barra lateral diseño nombres" },
			{ id: "size", title: t("settings.size") },
			{ id: "follow", title: t("settings.follow") },
			{ id: "composerBot", title: t("settings.composerBot") },
			...(Call != null ? [{ id: "callOpenMode", title: t("call.openMode"), keywords: "voice keys phone voz claves llamadas" }] : []),
			{ id: "root", title: t("workspace.title") },
			{ id: "remote", title: t("settings.remote.title"), keywords: "vps token ssh tailscale" },
			...(getPrefs().bloodpi !== undefined ? [{ id: "bloodpi", title: t("bloodpi.send"), keywords: "bloodpi blood pi send enviar raspberry agents agentes" }] : []),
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

	ctx.AddCommand({
		id: "dashboard",
		title: t("dashboard.command"),
		description: t("dashboard.description"),
		keywords: "bots dashboard cards panel tablero tarjetas",
		hidden: () => !dashboard.on(),
		run: () => dashboard.open(),
	});

	ctx.AddMenuItem({
		menu: "session.panel",
		id: "open",
		order: 19,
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

	// The composer's + menu (contract 1.22). run() receives no session id, so this entry only opens the fleet dialog.
	if (typeof ctx.AddMenuItem === "function") {
		try {
			ctx.AddMenuItem({
				menu: "composer.add",
				id: "talk",
				order: 20,
				title: t("composer.add.talk"),
				icon: "brain",
				run: () => {
					try {
						ctx.GetService("Dialog").Open("fleet");
					} catch (e) {
						// Dialog unavailable: nothing opened.
					}
				},
			});
		} catch (e) {
			// Host rejected the menu item: the rest of the plugin still loads.
		}
	}

	// App.Route() (contract 1.22) reports the session the window shows. RouteChanged keeps a cached copy for a host
	// whose Route() cannot be read at a given moment; older hosts fall back to Sessions.Routed() as before.
	let routeSessionCache = null;
	let routeSeen = false;
	if (appService != null && appService.RouteChanged != null && typeof appService.RouteChanged.Connect === "function") {
		try {
			appService.RouteChanged.Connect((route) => {
				routeSessionCache = Model.routeSessionId(route);
				routeSeen = true;
				try {
					view.whenRoute(route);
				} catch (e) {}
			});
		} catch (e) {
			// No RouteChanged: Route() is read on demand and Sessions.Routed() stays the fallback.
		}
	}

	function currentRouteSession() {
		if (appService != null && typeof appService.Route === "function") {
			try {
				const id = Model.routeSessionId(appService.Route());
				routeSessionCache = id;
				routeSeen = true;
				return id;
			} catch (e) {
				if (routeSeen) {
					return routeSessionCache;
				}
			}
		}
		return routeSeen ? routeSessionCache : null;
	}

	function routedSessionId() {
		const fromRoute = currentRouteSession();
		if (routeSeen) {
			return fromRoute;
		}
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
		// With the BetterUI plugin running (it provides the "betterui" contract), the summary is a BetterUI card
		// instead: a hidden <!--betterui --> comment the chat doesn't show, drawn as a native card under the reply.
		// Both templates and the prompts are in the locale files (call.summary.*).
		let better = false;
		try {
			const contracts = ctx.GetService("Contracts");
			better = contracts != null && contracts.Use("betterui").State() === "active";
		} catch (e) {
			better = false;
		}
		const provider = entry.provider || "voice";
		const note = "\n\n" + t(better ? "call.summary.betterNote" : "call.summary.uiNote", { dur, provider });
		const lines = Array.isArray(entry.transcript) ? entry.transcript : [];
		const file = typeof entry.transcriptFile === "string" && entry.transcriptFile !== "" ? entry.transcriptFile : "";
		const card = typeof entry.cardFile === "string" && entry.cardFile !== "" ? entry.cardFile : "";
		let prompt;
		if (file !== "" && card !== "") {
			// One line: the chat shows this text as is, so the instructions and template live in the card file.
			prompt = t("call.summary.promptFiles", { dur, provider, file, card, section: better ? "BetterUI" : "Rune UI" });
		} else if (file !== "") {
			// Compact 1-line prompt: the verbatim transcript lives in the bot's own calls/ folder (next to MEMORY.md).
			prompt = t(better ? "call.summary.promptFileCard" : "call.summary.promptFileBrief", { dur, provider, file }) + note;
		} else if (lines.length > 0) {
			const formatted = lines
				.map((item) => `- **${item.who === "you" ? "You" : (bot.name || entry.botName || "Bot")}**: ${String(item.text || "").replace(/\s+/g, " ").trim()}`)
				.join("\n");
			prompt = t(better ? "call.summary.promptTranscriptCard" : "call.summary.promptTranscriptBrief", { dur, provider }) + "\n\n" + formatted + note;
		} else {
			prompt = t("call.summary.promptDone", { dur, provider });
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
	provideBotSessions();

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
				// the plugin data folder's .env (standalone: call/.env), so the server must keep using that one (it loads
				// .env itself).
			});
		} catch (e) {
			call = null;
		}
	}

	// The panel lists the Call tab only when the optional module loaded and this host can run it; otherwise deps.call
	// stays null and the panel is exactly what it was.
	viewDeps.call = call != null && typeof call.available === "function" && call.available() === true ? call : null;
	if (viewDeps.call != null && appService != null && typeof appService.Route === "function") {
		try {
			view.whenRoute(appService.Route());
		} catch (e) {
			// No route yet: App.RouteChanged reports it when the user opens Settings › Bots.
		}
	}

	// Rune refuses a third-party plugin's Browser.OpenAsync while the session's native browser is attached
	// (host surfaces/browser/rpc/suppression.rs), so the plugin cannot open the call page itself. The bot's own browser
	// tool can: every Call entry point asks the bot to start the call (bots_call returns the URL, the bot opens it in
	// this session's side pane, inside Rune). The "[Call request]" marker keeps the turn out of memory learning.
	const callingBots = new Set();
	async function askCall(held) {
		const bot = held != null ? getBots()[held.id] : null;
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
				"[Call request] The user pressed the green phone in the Bots panel: they are calling you now. Run your bots_call tool with autocall true and open the URL it returns with your browser tool in this session's pane (if it is `browse`, pass browser: \"in-app\"; navigate the rune-call tab if one is already open, instead of opening another). Reply in one short sentence.",
			);
			if (err != null) {
				fail(err);
				logCall("ask bot failed: " + String(err).slice(0, 160));
			}
		} finally {
			callingBots.delete(bot.id);
		}
	}
	// Settings › Bots › "Open calls in": where every Call entry (the green phone, the composer strip, the menus and the
	// command) shows the phone page. "window" (default): a window of its own from the system's browser, over Rune, which
	// asks for the microphone once and remembers it; without such a browser it is a normal page in the default one.
	// "panel": the bot opens it in its session's browser pane. "browser": the system browser. Anything else (an older
	// "inapp" or "dialog") means the window.
	const CALL_MODES = ["window", "panel", "browser"];
	function callMode() {
		const value = getPrefs().callOpenMode;
		return CALL_MODES.includes(value) ? value : "window";
	}
	async function startCall(held) {
		const bot = fresh(held);
		if (bot == null || call == null) {
			return;
		}
		const mode = callMode();
		if (mode === "browser") {
			await call.openExternal(bot);
			return;
		}
		if (mode === "window" && typeof call.openWindow === "function") {
			const [ok, why] = await call.openWindow(bot, { frame: getPrefs().callFrame });
			if (!ok) {
				logCall("call window failed: " + String(why ?? "?").slice(0, 160));
				await call.openExternal(bot);
			}
			return;
		}
		call.calledInTab?.();
		await askCall(bot);
	}
	if (viewDeps.call != null) {
		viewDeps.askCall = askCall;
		viewDeps.startCall = startCall;
		viewDeps.callMode = callMode;
		viewDeps.getPref = (key) => getPrefs()[key];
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
			icon: "phone-call",
			keybind: `${ctx.id}.call`,
			run: (sessionId) => {
				const bot = callBot(sessionId);
				if (bot != null) {
					startCall(bot);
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
					startCall(bot);
				}
			},
		});
		// composer.add has no session argument: resolve the active session from App.Route() (callBot keeps the
		// routed-session and selected-bot fallbacks), then use the same call flow as the session panel menu item.
		if (typeof ctx.AddMenuItem === "function") {
			try {
				ctx.AddMenuItem({
					menu: "composer.add",
					id: "call",
					order: 21,
					title: t("composer.add.call"),
					icon: "phone-call",
					run: () => {
						const bot = callBot(currentRouteSession());
						if (bot != null) {
							startCall(bot);
						}
					},
				});
			} catch (e) {
				// Host rejected the menu item: the session panel call entry and command still work.
			}
		}
	}
});
