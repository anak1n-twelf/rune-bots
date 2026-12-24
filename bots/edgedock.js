const Chat = require("./chat");
const Model = require("./model");

// Attachments the dock may send: what Rune's own composer attaches (images, PDF, plain text). The dock already scaled and
// capped them; this is the second check before they reach the server.
const FILE_MIMES = { "image/png": true, "image/jpeg": true, "image/gif": true, "image/webp": true, "image/bmp": true, "application/pdf": true, "text/plain": true };
const MAX_FILES = 6;
const MAX_FILE_CHARS = 8000000;

/** @returns {Array<{uri: string, mime: string, name: string}>|null} null when anything is out of bounds. */
function cleanFiles(raw) {
	if (raw === undefined || raw === null) return [];
	const list = Model.toList(raw);
	if (list.length > MAX_FILES) return null;
	const out = [];
	let size = 0;
	for (const file of list) {
		if (typeof file !== "object" || file === null) return null;
		if (typeof file.data !== "string" || file.data === "" || typeof file.mime !== "string" || FILE_MIMES[file.mime] !== true) return null;
		size += file.data.length;
		if (size > MAX_FILE_CHARS) return null;
		let name = typeof file.name === "string" ? file.name.replace(/[\\/:*?"<>|]/g, "_").slice(0, 120) : "";
		if (name === "") name = "file";
		out.push({ uri: "data:" + file.mime + ";base64," + file.data, mime: file.mime, name });
	}
	return out;
}

// "provider/model" with an optional "#variant", as the model picker writes it.
function parseModel(value) {
	if (typeof value !== "string") return null;
	const slash = value.indexOf("/");
	if (slash <= 0) return null;
	const provider = value.slice(0, slash);
	let model = value.slice(slash + 1);
	let variant = "";
	const hash = model.indexOf("#");
	if (hash >= 0) {
		variant = model.slice(hash + 1);
		model = model.slice(0, hash);
	}
	if (!/^[A-Za-z0-9._-]{1,80}$/.test(provider) || model === "" || model.length > 200 || /[\s"'\\]/.test(model)) return null;
	if (variant !== "" && !/^[A-Za-z0-9._-]{1,40}$/.test(variant)) return null;
	return [provider, model, variant];
}

// Private, newline-delimited pipes to the child. Session IDs stay in Rune.
module.exports = function register(ctx, process, deps, getBots, selectedBot, fail, changed, getPrefs, setPref, tickLive, statusOf) {
	const app = ctx.GetService("App");
	if (!app || typeof app.PluginDataDir !== "function") return;
	let child = null;
	let layout = null;
	let theme;
	try { theme = ctx.GetService("Theme"); } catch {}
	function palette() {
		const colors = {};
		for (const token of ["background", "surface-1", "surface-2", "surface-3", "surface-hover",
			"text-strong", "text", "text-weak", "border-weak", "status-success", "status-warning",
			"status-danger", "status-info", "text-interactive", "icon-strong"]) {
			try { colors[token] = theme.Resolve(token); } catch {}
		}
		let dark = true;
		try { dark = theme.IsDark(); } catch {}
		return { kind: "theme", colors, dark };
	}
	ctx.Disposing.Connect(() => { child = null; });

	// The server pushes what a session is doing (text deltas, tool calls, turn end). The dock hears a short
	// "dirty" hint for the bot concerned and reads then, instead of asking over and over. Deltas are coalesced
	// to about ten a second; every other event goes straight through, so the end of a turn is never late.
	const STREAMING = { "session.text.delta": 1, "session.reasoning.delta": 1, "session.tool.input.delta": 1, "session.tool.progress": 1 };
	function onSessionEvent(event, hint) {
		if (!event || typeof event.type !== "string") return;
		const data = event.data;
		let sid = data && typeof data.sessionID === "string" ? data.sessionID : "";
		if (!sid && data) {
			for (const key of ["info", "message", "part", "session"]) {
				const value = data[key];
				if (value && typeof value.sessionID === "string") { sid = value.sessionID; break; }
				if ((key === "info" || key === "session") && value && typeof value.id === "string" && value.id.startsWith("ses_")) { sid = value.id; break; }
			}
		}
		if (sid) hint(sid, STREAMING[event.type] === 1);
	}

	function open(automatic) {
		if (child) {
			child.Write('{"kind":"show"}\n');
			return;
		}
		const dir = app.PluginDataDir();
		if (!dir) throw new Error("PluginDataDir");
		const proc = process.Spawn({ program: dir + "\\EdgeDock.Bots.v2.exe", cwd: dir, keepStdin: true });
		const startedAt = Date.now();
		// Followed only while this dock runs: every event of every session would run the plugin otherwise.
		const following = [];
		proc.Exited.Connect((exit) => {
			for (const connection of following.splice(0)) {
				try { connection.Disconnect(); } catch {}
			}
			if (child !== proc) return;
			child = null;
			layout = null;
			changed.Fire();
			if (exit.code === 2) {
				if (!automatic) fail(deps.t("dock.busy"));
			} else if (exit.error || exit.code !== 0) {
				// A dock that ran for a while and then died crashed; only an early exit points at a missing or broken exe.
				fail(deps.t(!exit.error && Date.now() - startedAt > 5000 ? "dock.crashed" : "dock.failed"));
			}
			else if (getPrefs().edgeDock) setPref("edgeDock", false);
		});
		if (!proc.Output || typeof proc.Write !== "function") {
			if (proc.Kill) proc.Kill();
			throw new Error("Process.Output");
		}
		child = proc;
		changed.Fire();
		const sessions = new Map();
		const lastHint = new Map();
		const hint = (sessionId, streaming) => {
			for (const [bot, session] of sessions) {
				if (session !== sessionId) continue;
				const now = Date.now();
				if (streaming && now - (lastHint.get(bot) ?? 0) < 60) return;
				lastHint.set(bot, now);
				reply({ kind: "dirty", id: bot });
				return;
			}
		};
		try { following.push(deps.server.OnEvent("session.").Connect((event) => onSessionEvent(event, hint))); } catch {}
		let roster = "", lastTheme = "", lastState = "";
		let previous = "";
		// The dock shows each bot's current model, and the catalog gives the names of the favorites it reads from Rune.
		let lastModels = "", catalogDirty = true;
		// Chats with pasted screenshots: megabytes per read, so they are read by fewer rows from then on. Kept per chat
		// and never raised again, or the history would swing between the two lengths once the images scroll out.
		const heavyChats = new Set();
		try { following.push(deps.models.Changed.Connect(() => { catalogDirty = true; })); } catch {}
		function currentModels(botList) {
			const now = {};
			let service = null;
			try { service = ctx.GetService("Sessions"); } catch {}
			if (!service) return now;
			for (const bot of botList) {
				try {
					const record = getBots()[bot.id];
					const session = service.Get(record.sessionId);
					if (session && typeof session.providerId === "string" && typeof session.modelId === "string") {
						now[bot.id] = session.providerId + "/" + session.modelId;
					} else if (typeof record.model === "string" && record.model.indexOf("/") > 0) {
						// A session with no turn yet has no model of its own: show the one the bot is set to.
						now[bot.id] = record.model.split("#")[0];
					}
				} catch {}
			}
			return now;
		}
		function catalog() {
			const out = [];
			try {
				for (const entry of deps.models.List()) {
					out.push({ k: entry.providerId + "/" + entry.modelId, n: entry.name, p: entry.providerName ?? entry.providerId });
				}
			} catch {}
			return out;
		}
		function reply(data) {
			if (child === proc) proc.Write(JSON.stringify(data) + "\n");
		}
		async function handle(request) {
			const { kind, id, text, seq } = request;
			const all = getBots();
			if (kind === "layout") {
				layout = { size: request.size, edge: request.edge, align: request.align, startup: request.startup };
				changed.Fire();
				return;
			}
			if (kind === "list" || kind === "sync") {
				// Sessions continue working while the user is in another application.
				tickLive();
				const look = palette();
				const signature = JSON.stringify(look);
				if (signature !== lastTheme || kind === "list") reply(look);
				lastTheme = signature;
				const bots = [];
				const states = {};
				const ids = [];
				for (const bot of Object.values(all)) {
					if (!bot || !bot.sessionId) continue;
					ids.push(bot.sessionId);
					states[bot.id] = statusOf(bot);
					bots.push({ id: bot.id, name: bot.name, color: bot.color, avatar: bot.avatarId });
				}
				const next = JSON.stringify([bots, ids]);
				if (kind === "list" || roster !== next) {
					roster = next;
					sessions.clear();
					for (const bot of bots) sessions.set(bot.id, all[bot.id].sessionId);
					reply({ kind: "list", bots, id: selectedBot()?.id, states });
				} else if (lastState !== JSON.stringify(states)) reply({ kind: "states", states });
				lastState = JSON.stringify(states);
				const current = currentModels(bots);
				const modelSignature = JSON.stringify(current);
				if (kind === "list" || catalogDirty || modelSignature !== lastModels) {
					const packet = { kind: "models", current };
					if (kind === "list" || catalogDirty) packet.catalog = catalog();
					catalogDirty = false;
					lastModels = modelSignature;
					reply(packet);
				}
				return;
			}
			const session = sessions.get(id);
			if (!session || all[id]?.sessionId !== session) {
				reply({ kind: "changed", id, seq });
				return;
			}
			if (kind === "stop") {
				const error = await Chat.stop(deps, session);
				reply({ kind: error ? "stopFailed" : "stopped", id });
			} else if (kind === "send") {
				const files = cleanFiles(request.files);
				if (files === null || typeof text !== "string" || (!text.trim() && files.length === 0) || text.length > 12000) throw new Error("Invalid message");
				const error = await Chat.send(deps, session, text, undefined, files);
				reply({ kind: error ? "failed" : "sent", id, seq });
			} else if (kind === "model") {
				const ref = parseModel(request.model);
				if (!ref) throw new Error("Invalid model");
				const error = await Chat.switchModel(deps, session, ref[0], ref[1], ref[2]);
				reply({ kind: error ? "modelFailed" : "modelSet", id, seq, model: request.model });
			} else if (kind === "read") {
				const [rows, error] = await Chat.recent(deps, session, heavyChats.has(session) ? 12 : 40);
				if (error) throw new Error("History");
				const messages = [];
				for (const row of rows) {
					const role = Model.roleOf(row);
					if (role !== "user" && role !== "assistant") continue;
					const raw = Model.textOf(row);
					let body = role === "assistant" ? Model.stripRemember(raw) : raw;
					if (role === "user" && row && row.files) {
						const names = [];
						for (const file of Model.toList(row.files)) {
							if (file && typeof file.data === "string" && file.data.length > 200000) heavyChats.add(session);
							if (file) names.push("📎 " + (typeof file.name === "string" && file.name !== "" ? file.name : "file"));
						}
						if (names.length > 0) body = (body ? body + "\n" : "") + names.join("\n");
					}
					if (body) messages.push({ role, text: body.length > 24000 ? body.slice(0, 24000) + "…" : body });
				}
				const snapshot = JSON.stringify([id, messages]);
				if (request.force || snapshot !== previous) {
					previous = snapshot;
					reply({ kind, id, messages, seq });
				} else reply({ kind: "same", id, seq });
			}
		}
		let pending = "";
		proc.Output.Connect((stream, chunk) => {
			if (child !== proc || stream !== "stdout") return;
			pending += chunk;
			const lines = pending.split("\n");
			pending = lines.pop();
			for (const line of lines) {
				if (!line.trim()) continue;
				let request;
				try { request = JSON.parse(line); } catch { continue; }
				if (!request) continue;
				task.spawn(async () => {
					try { await handle(request); }
					catch { reply({ kind: request.kind === "send" ? "failed" : request.kind === "model" ? "modelFailed" : "offline", id: request.id, seq: request.seq }); }
				});
			}
		});
	}
	function toggle(enabled, automatic) {
		try {
			if (enabled) open(automatic);
			else if (child) child.Write('{"kind":"quit"}\n');
			if (!automatic && getPrefs().edgeDock !== enabled) setPref("edgeDock", enabled);
		} catch {
			fail(deps.t("dock.failed"));
		}
	}
	ctx.AddCommand({
		id: "edgedock", title: deps.t("dock.open"), description: deps.t("dock.description"),
		keywords: "bots dock edgedock chat",
		run: () => toggle(true),
	});
	if (getPrefs().edgeDock === true) toggle(true, true);
	return {
		running: () => child != null, toggle, layout: () => layout,
		configure: (key, value) => {
			if (child) child.Write(JSON.stringify({ kind: "configure", key, value }) + "\n");
		},
	};
};
