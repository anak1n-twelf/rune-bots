// Handoff brief for a fresh conversation: the small text a bot carries over when it starts a new chat to drop a
// huge session (or when compaction fails or does not shrink it). It keeps only open work, recent facts and the
// user's last literal requests, inside a byte budget, so the new session starts informed without resending history.

function charBytes(code) {
	if (code < 0x80) return 1;
	if (code < 0x800) return 2;
	if (code < 0x10000) return 3;
	return 4;
}

// Manual UTF-8 counting instead of Buffer.byteLength: the Rune host has no Buffer (see utf8.js), and counting
// code points gives the same byte total in Node, so the limit means the same in tests and in the host.
function byteLength(text) {
	let total = 0;
	for (const ch of String(text)) {
		total += charBytes(ch.codePointAt(0));
	}
	return total;
}

// Longest prefix of `text` whose UTF-8 encoding fits in `limit` bytes, never half a character.
function cutBytes(text, limit) {
	let bytes = 0;
	let out = "";
	for (const ch of String(text)) {
		const size = charBytes(ch.codePointAt(0));
		if (bytes + size > limit) {
			break;
		}
		bytes += size;
		out += ch;
	}
	return out;
}

// Trims at a line break so the markdown never ends mid-line (the same rule writeHandoff used): the last newline
// inside the byte limit wins, and only when even the first line does not fit does the raw byte cut remain.
function trimToBytes(text, limit) {
	if (limit <= 0) {
		return "";
	}
	if (byteLength(text) <= limit) {
		return text;
	}
	const cut = cutBytes(text, limit);
	const lineEnd = cut.lastIndexOf("\n");
	return lineEnd >= 0 ? cut.slice(0, lineEnd + 1) : cut;
}

// A fresh array for a list-shaped value: the store can hand back index-keyed objects instead of arrays, and a
// copy keeps every caller here from ever mutating the bot or message list it was given.
function listOf(value) {
	if (Array.isArray(value)) {
		return value.slice();
	}
	if (value !== null && typeof value === "object") {
		return Object.values(value);
	}
	return [];
}

// The injected Model wins whenever it provides a helper; the fallbacks only cover a minimal double that omits
// one, and they mirror model.js so the output is the same either way.
function trimText(model, text) {
	const raw = typeof text === "string" ? text : String(text ?? "");
	if (model != null && typeof model.trim === "function") {
		const out = model.trim(raw);
		return typeof out === "string" ? out : String(out ?? "");
	}
	return raw.replace(/^[ \t\n\v\f\r]+/, "").replace(/[ \t\n\v\f\r]+$/, "");
}

function oneLineText(model, text) {
	const raw = typeof text === "string" ? text : String(text ?? "");
	if (model != null && typeof model.oneLine === "function") {
		const out = model.oneLine(raw);
		return typeof out === "string" ? out : String(out ?? "");
	}
	return trimText(null, raw.replace(/[\x00-\x1f\x7f]+/g, " "));
}

function dayText(model, at) {
	if (model != null && typeof model.day === "function") {
		const out = model.day(at);
		return typeof out === "string" ? out : String(out ?? "");
	}
	const date = new Date(Math.floor(Number(at) / 1000) * 1000);
	return Number.isNaN(date.getTime()) ? "" : date.toISOString().slice(0, 10);
}

function workLineText(model, item) {
	if (model != null && typeof model.workLine === "function") {
		const out = model.workLine(item);
		return typeof out === "string" ? out : String(out ?? "");
	}
	const done = item !== null && typeof item === "object" && item.done === true;
	const text = item !== null && typeof item === "object" ? item.text : "";
	return (done ? "- [x] " : "- [ ] ") + oneLineText(model, text);
}

function factLineText(model, memory) {
	if (model != null && typeof model.factLine === "function") {
		const out = model.factLine(memory);
		return typeof out === "string" ? out : String(out ?? "");
	}
	if (typeof memory === "string") {
		return "- " + memory;
	}
	if (memory === null || typeof memory !== "object") {
		return "- " + String(memory ?? "");
	}
	const topic = memory.topic !== null && memory.topic !== undefined && memory.topic !== false ? String(memory.topic) : "";
	const text = memory.text === null || memory.text === undefined ? "" : String(memory.text);
	return topic !== "" ? "- " + topic + ": " + text : "- " + text;
}

function roleOfText(model, message) {
	if (model != null && typeof model.roleOf === "function") {
		const out = model.roleOf(message);
		return out === null || out === undefined ? "" : String(out);
	}
	if (message === null || typeof message !== "object") {
		return "";
	}
	const infoRole = message.info !== null && typeof message.info === "object" ? message.info.role : undefined;
	for (const candidate of [message.type, message.role, infoRole]) {
		if (candidate !== null && candidate !== undefined && candidate !== false) {
			return String(candidate);
		}
	}
	return "";
}

function textOfText(model, message) {
	if (model != null && typeof model.textOf === "function") {
		const out = model.textOf(message);
		return typeof out === "string" ? out : String(out ?? "");
	}
	if (message === null || typeof message !== "object") {
		return "";
	}
	if (typeof message.text === "string") {
		return message.text;
	}
	const out = [];
	for (const field of ["content", "parts"]) {
		for (const part of listOf(message[field])) {
			if (part !== null && typeof part === "object" && part.type === "text" && typeof part.text === "string") {
				out.push(part.text);
			}
		}
	}
	if (out.length > 0) {
		return out.join("\n");
	}
	return typeof message.content === "string" ? message.content : "";
}

// Array.from iterates code points, so the limit counts characters (not UTF-16 units) and never splits an emoji.
function truncateChars(text, limit) {
	return Array.from(text).slice(0, limit).join("");
}

// Builds the handoff text, or "" when there is nothing to hand over. `Model` (the model.js module) is injected
// through the options rather than required here, so tests can pass a double. Sections appear in a fixed order
// and empty ones are omitted, exactly as writeHandoff did, plus the user's literal last requests before Next:
// those words are never summarised, because a paraphrase can lose what was actually asked for.
function build(bot, options) {
	const opts = options !== null && typeof options === "object" ? options : {};
	const Model = opts.Model ?? null;
	if (bot === null || typeof bot !== "object") {
		return "";
	}

	const open = [];
	for (const item of listOf(bot.openWork)) {
		if (item === null || typeof item !== "object") {
			continue;
		}
		if (item.done === true) {
			continue;
		}
		if (trimText(Model, item.text) === "") {
			continue;
		}
		open.push(item);
	}

	const workLines = [];
	const nextLines = [];
	for (const item of open) {
		const line = workLineText(Model, item);
		if (line.trim() !== "") {
			workLines.push(line);
		}
		const text = oneLineText(Model, item.text);
		if (text !== "") {
			nextLines.push("- " + text);
		}
	}

	// The last ten memories in stored order (oldest of those first), as writeHandoff took indices n-10..n.
	const factLines = [];
	for (const memory of listOf(bot.memories).slice(-10)) {
		if (memory === null || memory === undefined) {
			continue;
		}
		const line = factLineText(Model, memory);
		if (line.trim() !== "") {
			factLines.push(line);
		}
	}

	const requestTexts = [];
	for (const raw of listOf(opts.lastUserMessages)) {
		if (typeof raw !== "string") {
			continue;
		}
		const text = oneLineText(Model, raw);
		// A key or password pasted in the chat must not be copied to the bot's files.
		if (text === "" || (Model != null && typeof Model.looksLikeSecret === "function" && Model.looksLikeSecret(text))) {
			continue;
		}
		requestTexts.push(truncateChars(text, 300));
	}
	// At most three, and the newest ones if more were handed over, kept in their original (old to new) order.
	const requestLines = requestTexts.slice(-3).map((text) => "- " + text);

	if (workLines.length === 0 && factLines.length === 0 && requestLines.length === 0 && nextLines.length === 0) {
		return "";
	}

	let at = opts.now;
	if (at === null || at === undefined) {
		at = Date.now();
		if (Model != null && typeof Model.now === "function") {
			const fromModel = Model.now();
			if (fromModel !== null && fromModel !== undefined) {
				at = fromModel;
			}
		}
	}

	let limit = 4000;
	if (typeof opts.limitBytes === "number" && Number.isFinite(opts.limitBytes)) {
		limit = opts.limitBytes;
	} else if (Model != null && typeof Model.HANDOFF_LIMIT === "number" && Number.isFinite(Model.HANDOFF_LIMIT)) {
		limit = Model.HANDOFF_LIMIT;
	}
	limit = Math.max(0, Math.floor(limit));

	const lines = ["# Handoff", dayText(Model, at), ""];
	if (workLines.length > 0) {
		lines.push("## Open work");
		for (const line of workLines) {
			lines.push(line);
		}
		lines.push("");
	}
	if (factLines.length > 0) {
		lines.push("## Recent facts");
		for (const line of factLines) {
			lines.push(line);
		}
		lines.push("");
	}
	if (requestLines.length > 0) {
		lines.push("## Last requests from the user");
		for (const line of requestLines) {
			lines.push(line);
		}
		lines.push("");
	}
	if (nextLines.length > 0) {
		lines.push("## Next");
		for (const line of nextLines) {
			lines.push(line);
		}
	}
	return trimToBytes(lines.join("\n"), limit);
}

// The texts of the last `max` messages that are really the user speaking, oldest first. Messages another bot or
// a routine sent arrive in the user role too, so they are recognised by their prefix and never count as requests
// (and never take one of the `max` slots). Exactly the three prefixes named for this helper are excluded.
function lastUserTexts(messages, Model, max = 3) {
	const wanted = typeof max === "number" && Number.isFinite(max) ? Math.floor(max) : 3;
	if (wanted <= 0) {
		return [];
	}
	const texts = [];
	for (const message of listOf(messages)) {
		if (message === null || message === undefined) {
			continue;
		}
		if (roleOfText(Model, message) !== "user") {
			continue;
		}
		const text = textOfText(Model, message);
		if (typeof text !== "string" || text.trim() === "") {
			continue;
		}
		if (
			text.startsWith("[Message from bot") ||
			text.startsWith("[Reply from bot") ||
			text.startsWith("[Routine") ||
			text.startsWith("[Call request]")
		) {
			continue;
		}
		texts.push(text);
	}
	return texts.slice(-wanted);
}

module.exports = { build, lastUserTexts };
