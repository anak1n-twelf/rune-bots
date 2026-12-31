const test = require("node:test");
const assert = require("node:assert/strict");
const sync = require("../prompt-sync");

// A pending entry as plan() leaves it, used as the starting point for several cases.
function withPending() {
	return { "bot-a": { pendingSince: 100, reasons: ["memory-auto"] } };
}

test("exports exactly the documented constants and functions", () => {
	assert.deepEqual(Object.keys(sync).sort(), ["CACHE_TTL_S", "DEFERRED", "IMMEDIATE", "clear", "due", "pending", "plan", "urgent"]);
	assert.deepEqual(sync.IMMEDIATE, [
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
	]);
	assert.deepEqual(sync.DEFERRED, ["memory-auto", "openwork", "memory-compact", "profile"]);
	assert.equal(sync.CACHE_TTL_S, 600);
});

test("every immediate reason writes now, even mid-session, and clears the pending entry", () => {
	for (const reason of sync.IMMEDIATE) {
		const result = sync.plan(withPending(), {
			botId: "bot-a",
			reason: reason,
			now: 200,
			idleS: 0,
			busy: true,
			hasSession: true,
		});
		assert.equal(result.write, true, reason);
		assert.equal(sync.pending(result.state, "bot-a"), null, reason);
	}
});

test("an immediate reason on an empty state writes and leaves no pending entry", () => {
	const result = sync.plan({}, { botId: "bot-a", reason: "instructions", now: 1, idleS: 0, busy: true, hasSession: true });
	assert.equal(result.write, true);
	assert.deepEqual(result.state, {});
});

test("a deferred reason with an active session does not write and becomes pending", () => {
	const result = sync.plan({}, {
		botId: "bot-a",
		reason: "memory-auto",
		now: 100,
		idleS: 0,
		busy: true,
		hasSession: true,
	});
	assert.equal(result.write, false);
	assert.deepEqual(sync.pending(result.state, "bot-a"), { since: 100, reasons: ["memory-auto"] });
});

test("a deferred reason with a live but recently used session does not write", () => {
	const result = sync.plan({}, {
		botId: "bot-a",
		reason: "openwork",
		now: 100,
		idleS: sync.CACHE_TTL_S - 1,
		busy: false,
		hasSession: true,
	});
	assert.equal(result.write, false);
	assert.deepEqual(sync.pending(result.state, "bot-a"), { since: 100, reasons: ["openwork"] });
});

test("a deferred reason writes once the session has been idle for the TTL", () => {
	const atTtl = sync.plan(withPending(), {
		botId: "bot-a",
		reason: "memory-auto",
		now: 200,
		idleS: sync.CACHE_TTL_S,
		busy: false,
		hasSession: true,
	});
	assert.equal(atTtl.write, true);
	assert.equal(sync.pending(atTtl.state, "bot-a"), null);

	const pastTtl = sync.plan(withPending(), {
		botId: "bot-a",
		reason: "memory-compact",
		now: 200,
		idleS: sync.CACHE_TTL_S + 3600,
		busy: false,
		hasSession: true,
	});
	assert.equal(pastTtl.write, true);
	assert.equal(sync.pending(pastTtl.state, "bot-a"), null);
});

test("a busy session never becomes due by idle time alone", () => {
	const result = sync.plan(withPending(), {
		botId: "bot-a",
		reason: "memory-auto",
		now: 200,
		idleS: 99999,
		busy: true,
		hasSession: true,
	});
	assert.equal(result.write, false);
	assert.deepEqual(sync.pending(result.state, "bot-a"), { since: 100, reasons: ["memory-auto"] });
});

test("a deferred reason writes immediately when there is no session to protect", () => {
	const result = sync.plan(withPending(), {
		botId: "bot-a",
		reason: "memory-auto",
		now: 200,
		idleS: 0,
		busy: true,
		hasSession: false,
	});
	assert.equal(result.write, true);
	assert.equal(sync.pending(result.state, "bot-a"), null);
});

test("an unknown reason is treated as immediate (safe by default)", () => {
	const result = sync.plan(withPending(), {
		botId: "bot-a",
		reason: "something-new",
		now: 200,
		idleS: 0,
		busy: true,
		hasSession: true,
	});
	assert.equal(result.write, true);
	assert.equal(sync.pending(result.state, "bot-a"), null);
});

test("repeated deferred reasons keep the first pendingSince and never duplicate reasons", () => {
	let result = sync.plan({}, { botId: "bot-a", reason: "memory-auto", now: 100, idleS: 0, busy: true, hasSession: true });
	result = sync.plan(result.state, { botId: "bot-a", reason: "memory-auto", now: 200, idleS: 0, busy: true, hasSession: true });
	assert.deepEqual(sync.pending(result.state, "bot-a"), { since: 100, reasons: ["memory-auto"] });

	result = sync.plan(result.state, { botId: "bot-a", reason: "openwork", now: 300, idleS: 0, busy: true, hasSession: true });
	result = sync.plan(result.state, { botId: "bot-a", reason: "memory-auto", now: 400, idleS: 0, busy: true, hasSession: true });
	assert.equal(result.write, false);
	assert.deepEqual(sync.pending(result.state, "bot-a"), { since: 100, reasons: ["memory-auto", "openwork"] });
});

test("pending entries are per bot: writing one bot keeps the others pending", () => {
	const state = {
		"bot-a": { pendingSince: 100, reasons: ["memory-auto"] },
		"bot-b": { pendingSince: 50, reasons: ["openwork"] },
	};
	const result = sync.plan(state, { botId: "bot-a", reason: "user", now: 200, idleS: 0, busy: true, hasSession: true });
	assert.equal(result.write, true);
	assert.equal(sync.pending(result.state, "bot-a"), null);
	assert.deepEqual(sync.pending(result.state, "bot-b"), { since: 50, reasons: ["openwork"] });
});

test("plan never mutates the incoming state", () => {
	const state = {
		"bot-a": { pendingSince: 100, reasons: ["memory-auto"] },
		"bot-b": { pendingSince: 50, reasons: ["openwork"] },
	};
	const snapshot = JSON.stringify(state);

	const deferred = sync.plan(state, { botId: "bot-a", reason: "openwork", now: 200, idleS: 0, busy: true, hasSession: true });
	assert.equal(JSON.stringify(state), snapshot);
	assert.notEqual(deferred.state, state);
	assert.notEqual(deferred.state["bot-a"], state["bot-a"]);
	assert.notEqual(deferred.state["bot-a"].reasons, state["bot-a"].reasons);

	const immediate = sync.plan(state, { botId: "bot-a", reason: "model", now: 200, idleS: 0, busy: true, hasSession: true });
	assert.equal(JSON.stringify(state), snapshot);
	assert.notEqual(immediate.state, state);
});

test("due is true right after compaction, even while busy", () => {
	assert.equal(sync.due(withPending(), { botId: "bot-a", now: 200, idleS: 0, busy: true, compacted: true }), true);
});

test("due is true after the TTL idle and false before it or while busy", () => {
	assert.equal(sync.due(withPending(), { botId: "bot-a", now: 200, idleS: sync.CACHE_TTL_S, busy: false, compacted: false }), true);
	assert.equal(sync.due(withPending(), { botId: "bot-a", now: 200, idleS: sync.CACHE_TTL_S - 1, busy: false, compacted: false }), false);
	assert.equal(sync.due(withPending(), { botId: "bot-a", now: 200, idleS: 99999, busy: true, compacted: false }), false);
	// Only a real boolean true counts as compacted; a truthy stand-in must not flush early.
	assert.equal(sync.due(withPending(), { botId: "bot-a", now: 200, idleS: 0, busy: true, compacted: "true" }), false);
});

test("due is false when nothing is pending, whatever the flags say", () => {
	assert.equal(sync.due({}, { botId: "bot-a", now: 200, idleS: 99999, busy: false, compacted: true }), false);
	assert.equal(sync.due(withPending(), { botId: "bot-b", now: 200, idleS: 99999, busy: false, compacted: true }), false);
});

test("clear removes only that bot and does not mutate the input", () => {
	const state = {
		"bot-a": { pendingSince: 100, reasons: ["memory-auto"] },
		"bot-b": { pendingSince: 50, reasons: ["openwork"] },
	};
	const cleared = sync.clear(state, "bot-a");
	assert.notEqual(cleared, state);
	assert.equal(sync.pending(cleared, "bot-a"), null);
	assert.deepEqual(sync.pending(cleared, "bot-b"), { since: 50, reasons: ["openwork"] });
	assert.deepEqual(sync.pending(state, "bot-a"), { since: 100, reasons: ["memory-auto"] });
	assert.deepEqual(sync.clear(state, "bot-missing"), state);
});

test("pending returns null for unknown bots and a copy of the reasons for known ones", () => {
	assert.equal(sync.pending({}, "bot-a"), null);
	assert.equal(sync.pending(withPending(), "bot-b"), null);

	const state = withPending();
	const seen = sync.pending(state, "bot-a");
	assert.deepEqual(seen, { since: 100, reasons: ["memory-auto"] });
	seen.reasons.push("openwork");
	assert.deepEqual(sync.pending(state, "bot-a"), { since: 100, reasons: ["memory-auto"] });
});

test("a write that failed for an immediate reason is due at once; a learned fact still waits", () => {
	const at = { botId: "bot-a", now: 200, idleS: 0, busy: true, compacted: false };
	const failed = { "bot-a": { pendingSince: 0, reasons: ["memory-auto", "permission"] } };
	assert.equal(sync.urgent(failed, "bot-a"), true);
	assert.equal(sync.due(failed, at), true);
	assert.equal(sync.urgent(withPending(), "bot-a"), false);
	assert.equal(sync.due(withPending(), at), false);
	assert.equal(sync.urgent({}, "bot-a"), false);
});
