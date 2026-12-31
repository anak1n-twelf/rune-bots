const { describe, test } = require("node:test");
const assert = require("node:assert/strict");

const Model = require("../model");

describe("badgeName", () => {
	test("collapses spacing and keeps short names as they are", () => {
		assert.equal(Model.badgeName("  Luna  "), "Luna");
		assert.equal(Model.badgeName("Luna   Bot"), "Luna Bot");
		assert.equal(Model.badgeName("Corta"), "Corta");
	});

	test("cuts long names to the badge width with an ellipsis", () => {
		assert.equal(Model.BADGE_MAX, 12);
		assert.equal(Model.badgeName("Un nombre bastante largo"), "Un nombre b…");
	});

	test("falls back to bot for missing names", () => {
		assert.equal(Model.badgeName(""), "bot");
		assert.equal(Model.badgeName("   "), "bot");
		assert.equal(Model.badgeName(null), "bot");
		assert.equal(Model.badgeName(42), "bot");
	});
});

describe("routeSessionId", () => {
	test("reads the session id on a session route", () => {
		assert.equal(Model.routeSessionId({ kind: "session", sessionId: "ses_1" }), "ses_1");
	});

	test("ignores other routes and empty routes", () => {
		assert.equal(Model.routeSessionId({ kind: "settings", sessionId: "ses_1" }), null);
		assert.equal(Model.routeSessionId({ kind: "home" }), null);
		assert.equal(Model.routeSessionId({ kind: "session", sessionId: "" }), null);
		assert.equal(Model.routeSessionId(null), null);
	});
});

describe("botForSession", () => {
	const bots = {
		a: { id: "a", sessionId: "ses_a" },
		b: { id: "b", sessionId: "ses_b" },
	};

	test("finds a bot by session id in a map or a list", () => {
		assert.equal(Model.botForSession(bots, "ses_b").id, "b");
		assert.equal(Model.botForSession(Object.values(bots), "ses_a").id, "a");
	});

	test("returns null for an unknown or missing session", () => {
		assert.equal(Model.botForSession(bots, "ses_x"), null);
		assert.equal(Model.botForSession(bots, ""), null);
		assert.equal(Model.botForSession(bots, null), null);
		assert.equal(Model.botForSession(null, "ses_a"), null);
	});
});

describe("botForAgent", () => {
	const x = { id: "x", agentId: "bot-x" };
	const cyber = { id: "c", agentId: "bot-cyber" };

	test("is the bot chosen in the composer, or the chat's own", () => {
		assert.equal(Model.botForAgent({ x, c: cyber }, "bot-cyber", x), cyber);
		assert.equal(Model.botForAgent({ x, c: cyber }, "bot-x", x), x);
		assert.equal(Model.botForAgent({ x, c: cyber }, "build", x), x);
		assert.equal(Model.botForAgent({ x, c: cyber }, null, x), x);
	});
});

describe("composerBotVisible", () => {
	test("is visible by default, including saved prefs without the key", () => {
		assert.equal(Model.composerBotVisible(undefined), true);
		assert.equal(Model.composerBotVisible(null), true);
		assert.equal(Model.composerBotVisible({}), true);
		assert.equal(Model.composerBotVisible({ followPointer: true }), true);
		assert.equal(Model.composerBotVisible({ composerBot: true }), true);
	});

	test("is hidden when the setting is off", () => {
		assert.equal(Model.composerBotVisible({ composerBot: false }), false);
	});
});

describe("mentionItems", () => {
	const bots = [
		{ id: "luna", name: "Luna", description: "Revisa\ncódigo" },
		{ id: "sol", name: "Sol" },
		{ id: "norte", name: "Norte", description: "Rutinas del equipo" },
		{ id: "", name: "Sin id" },
	];

	test("lists bots synchronously with the mention text and optional description", () => {
		assert.equal(Model.MENTION_PREFIX, "bot:");
		assert.deepEqual(Model.mentionItems(bots, ""), [
			{ id: "luna", label: "Luna", text: "@Luna", description: "Revisa código" },
			{ id: "sol", label: "Sol", text: "@Sol" },
			{ id: "norte", label: "Norte", text: "@Norte", description: "Rutinas del equipo" },
		]);
	});

	test("filters by name, id or description, ignoring case and the bot: prefix", () => {
		assert.deepEqual(Model.mentionItems(bots, "lu").map((i) => i.id), ["luna"]);
		assert.deepEqual(Model.mentionItems(bots, "NORTE").map((i) => i.id), ["norte"]);
		assert.deepEqual(Model.mentionItems(bots, "equipo").map((i) => i.id), ["norte"]);
		assert.deepEqual(Model.mentionItems(bots, "bot:lu").map((i) => i.id), ["luna"]);
		assert.deepEqual(Model.mentionItems(bots, "nadie"), []);
	});

	test("caps the list at 32 items", () => {
		const many = [];
		for (let i = 0; i < 40; i++) {
			many.push({ id: "b" + String(i), name: "Bot " + String(i) });
		}
		assert.equal(Model.MENTION_LIMIT, 32);
		assert.equal(Model.mentionItems(many, "").length, 32);
		assert.equal(Model.mentionItems(many, "", 5).length, 5);
		assert.equal(Model.mentionItems(many, "", 0).length, 0);
	});

	test("handles empty input without throwing", () => {
		assert.deepEqual(Model.mentionItems(null, "x"), []);
		assert.deepEqual(Model.mentionItems([null, 3, {}], ""), []);
	});
});
