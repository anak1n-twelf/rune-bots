// The "bots.sessions" contract value: the bot chats' session ids, sorted and unique, skipping bots without a chat.
const test = require("node:test");
const assert = require("node:assert/strict");
const Model = require("../model.js");

test("botSessionIds lists each bot chat once, sorted", () => {
	const bots = {
		b: { id: "b", sessionId: "ses_b" },
		a: { id: "a", sessionId: "ses_a" },
		none: { id: "none" },
		empty: { id: "empty", sessionId: "" },
		dup: { id: "dup", sessionId: "ses_a" },
	};
	assert.deepEqual(Model.botSessionIds(bots), ["ses_a", "ses_b"]);
	assert.deepEqual(Model.botSessionIds(null), []);
	assert.deepEqual(Model.botSessionIds([{ sessionId: "x" }]), ["x"]);
});
