// Decides when a bot's agent file (~/.config/opencode/agents/<id>.md) may be rewritten.
//
// Why this exists: that file is the bot's system prompt (frontmatter plus Model.agentBody).
// OpenCode reloads it when it changes, so the next turn loses the cached prompt for the whole
// session -- up to hundreds of thousands of tokens that the subscription then pays for again.
// A fact learned automatically from the chat is already in that session's context, so putting
// it in the prompt right away buys nothing and costs the cache. Those changes are therefore
// frozen during the session and written only when an immediate reason arrives, when there is
// no session to protect, when the session has been idle past the cache TTL (so there is no
// warm cache left to lose), or when a compaction / new session makes the rewrite free anyway.
//
// All functions are pure: they never mutate the incoming state and return a new one.

const IMMEDIATE = [
	"load",
	"user",
	"instructions",
	"model",
	"permission",
	"skills",
	"connections",
	"main",
	"knowledge",
	"handoff",
	"new-session",
	"compacted",
];

const DEFERRED = ["memory-auto", "openwork", "memory-compact", "profile"];

// Seconds a session may sit idle before rewriting its prompt stops costing a warm cache:
// after this idle gap the cached prefix is gone either way, so the deferred write is free.
const CACHE_TTL_S = 600;

function baseState(state) {
	return typeof state === "object" && state !== null ? state : {};
}

function idleExpired(busy, idleS) {
	return !busy && idleS >= CACHE_TTL_S;
}

// Reasons without duplicates, in first-seen order: a pending entry is a queue of distinct
// causes, and listing the same cause twice would only obscure what is actually waiting.
function copyReasons(entry, reason) {
	const reasons = [];
	const list = entry !== null && Array.isArray(entry.reasons) ? entry.reasons : [];
	for (const item of list) {
		if (!reasons.includes(item)) {
			reasons.push(item);
		}
	}
	if (reason != null && !reasons.includes(reason)) {
		reasons.push(reason);
	}
	return reasons;
}

// plan(state, { botId, reason, now, idleS, busy, hasSession }) -> { state, write }
//
// Write now when the reason is immediate (the user just changed configuration the next turn
// must obey), when there is no session whose cache could be lost, or when the session has
// been idle past the TTL. A deferred reason in any other case only records the pending
// change, keeping the first pendingSince so the age of the oldest unwritten change is known.
//
// An unknown reason is deliberately treated as immediate: failing to apply a configuration
// change the user asked for is worse than paying one cache miss, because a caller can always
// misspell a deferred reason and the safe failure is the one that still writes.
function plan(state, options) {
	const opts = typeof options === "object" && options !== null ? options : {};
	const next = { ...baseState(state) };
	const botId = opts.botId;
	const reason = opts.reason;
	const deferred = DEFERRED.includes(reason);
	const write = !deferred || opts.hasSession === false || idleExpired(opts.busy, opts.idleS);
	if (write) {
		if (botId != null) {
			delete next[botId];
		}
		return { state: next, write: true };
	}
	if (botId == null) {
		return { state: next, write: false };
	}
	const existing = typeof next[botId] === "object" && next[botId] !== null ? next[botId] : null;
	// The first deferred change stamps the entry; later ones only add their reason, so
	// pendingSince always says how long the oldest unwritten change has been waiting.
	const pendingSince =
		existing !== null && typeof existing.pendingSince === "number"
			? existing.pendingSince
			: typeof opts.now === "number"
				? opts.now
				: 0;
	next[botId] = { pendingSince: pendingSince, reasons: copyReasons(existing, reason) };
	return { state: next, write: false };
}

// due(state, { botId, now, idleS, busy, compacted }) -> boolean
//
// True when there is a pending change and writing it now is safe: its reason is an immediate one (a write that failed), the session was
// or the session was
// compacted (its context -- and with it the cached prompt -- was already reset, so the
// cache loss has already been paid), or the session has been idle past the TTL. `now` is
// accepted so callers can pass the same clock context as plan(); the idle decision itself
// is made from idleS, which the caller measures from the session's last activity.
function due(state, options) {
	const opts = typeof options === "object" && options !== null ? options : {};
	if (opts.botId == null) {
		return false;
	}
	const entry = baseState(state)[opts.botId];
	if (typeof entry !== "object" || entry === null) {
		return false;
	}
	return urgent(state, opts.botId) || opts.compacted === true || idleExpired(opts.busy, opts.idleS);
}

// Whether a pending change is one the next turn must obey: only a write that failed leaves such a reason waiting.
function urgent(state, botId) {
	const entry = pending(state, botId);
	return entry !== null && entry.reasons.some((reason) => !DEFERRED.includes(reason));
}

// clear(state, botId) -> state without that bot's pending entry (after its write landed).
function clear(state, botId) {
	const next = { ...baseState(state) };
	if (botId != null) {
		delete next[botId];
	}
	return next;
}

// pending(state, botId) -> { since, reasons } | null
// The reasons array is a copy, so a caller sorting or trimming it cannot rewrite the state.
function pending(state, botId) {
	if (botId == null) {
		return null;
	}
	const entry = baseState(state)[botId];
	if (typeof entry !== "object" || entry === null) {
		return null;
	}
	return {
		since: entry.pendingSince,
		reasons: Array.isArray(entry.reasons) ? [...entry.reasons] : [],
	};
}

module.exports = { IMMEDIATE, DEFERRED, CACHE_TTL_S, plan, due, urgent, clear, pending };
