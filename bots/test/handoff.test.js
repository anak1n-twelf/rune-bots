const { test } = require("node:test");
const assert = require("node:assert/strict");
const Handoff = require("../handoff");

// Fixed instant whose UTC day is 2026-12-13. The fake Model.now() deliberately returns a different day
// (2000-01-01): build must format the `now` it is handed, never Model.now(), when one is passed.
const AT = Date.UTC(2026, 11, 13, 12, 0, 0);

function fakeOneLine(text) {
	return String(text ?? "").replace(/\s+/g, " ").trim();
}

// Minimal stand-in for ./model.js with the same shapes the real module returns. Overridable per test so a
// test can prove build really goes through the injected Model instead of requiring the real one.
function fakeModel(overrides) {
	const model = {
		HANDOFF_LIMIT: 4000,
		now: () => Date.UTC(2000, 0, 1),
		day: (at) => new Date(at).toISOString().slice(0, 10),
		trim: (text) => String(text ?? "").trim(),
		oneLine: fakeOneLine,
		workLine: (item) => (item.done === true ? "- [x] " : "- [ ] ") + fakeOneLine(item.text),
		factLine: (memory) => (memory.topic ? "- " + memory.topic + ": " + memory.text : "- " + memory.text),
		roleOf: (message) => message.role ?? message.type ?? "",
		textOf: (message) => (typeof message.text === "string" ? message.text : ""),
	};
	return Object.assign(model, overrides ?? {});
}

test("exports exactly build and lastUserTexts", () => {
	assert.deepEqual(Object.keys(Handoff).sort(), ["build", "lastUserTexts"]);
	assert.equal(typeof Handoff.build, "function");
	assert.equal(typeof Handoff.lastUserTexts, "function");
});

test("returns an empty string when there is nothing to hand over", () => {
	const Model = fakeModel();
	assert.equal(Handoff.build({ openWork: [], memories: [] }, { now: AT, Model }), "");
	assert.equal(Handoff.build({}, { now: AT, Model }), "");
	assert.equal(Handoff.build(null, { now: AT, Model }), "");
	// Done work, blank work and blank requests are not content: the empty handoff must stay empty.
	const bot = {
		openWork: [
			{ text: "finished task", done: true },
			{ text: "   \n  ", done: false },
		],
		memories: [],
	};
	assert.equal(Handoff.build(bot, { now: AT, Model, lastUserMessages: ["", "   "] }), "");
});

test("writes every section in order, with the new last-requests section before Next", () => {
	const bot = {
		openWork: [
			{ text: "Write the handoff module", done: false },
			{ text: "Finished task", done: true },
			{ text: "  Trim the session  ", done: false },
		],
		memories: [
			{ text: "Prefers Spanish", topic: "language" },
			{ text: "Uses tabs" },
		],
	};
	const text = Handoff.build(bot, {
		now: AT,
		Model: fakeModel(),
		lastUserMessages: ["Please keep it short\nand in one line", "Second request"],
	});
	assert.equal(
		text,
		"# Handoff\n2026-12-13\n\n" +
			"## Open work\n- [ ] Write the handoff module\n- [ ] Trim the session\n\n" +
			"## Recent facts\n- language: Prefers Spanish\n- Uses tabs\n\n" +
			"## Last requests from the user\n- Please keep it short and in one line\n- Second request\n\n" +
			"## Next\n- Write the handoff module\n- Trim the session",
	);
});

test("omits empty sections", () => {
	const Model = fakeModel();
	// Only memories: no open work, hence no Next either (writeHandoff's shape, trailing blank kept).
	const onlyFacts = Handoff.build(
		{ openWork: [{ text: "done task", done: true }], memories: [{ text: "Only fact" }] },
		{ now: AT, Model },
	);
	assert.equal(onlyFacts, "# Handoff\n2026-12-13\n\n## Recent facts\n- Only fact\n");
	assert.ok(!onlyFacts.includes("## Open work"));
	assert.ok(!onlyFacts.includes("## Next"));
	assert.ok(!onlyFacts.includes("Last requests"));

	// Only open work: Open work and its Next echo, nothing else.
	const onlyWork = Handoff.build({ openWork: [{ text: "Only task" }], memories: [] }, { now: AT, Model });
	assert.equal(onlyWork, "# Handoff\n2026-12-13\n\n## Open work\n- [ ] Only task\n\n## Next\n- Only task");

	// Only literal user requests: the section appears even with no work and no memories.
	const onlyRequests = Handoff.build({}, { now: AT, Model, lastUserMessages: ["Do the thing"] });
	assert.equal(onlyRequests, "# Handoff\n2026-12-13\n\n## Last requests from the user\n- Do the thing\n");
});

test("keeps only the ten most recent memories, in stored order", () => {
	const memories = Array.from({ length: 12 }, (_, index) => ({ text: "fact " + String(index + 1) }));
	const text = Handoff.build({ memories }, { now: AT, Model: fakeModel() });
	const factLines = text.split("\n").filter((line) => line.startsWith("- fact"));
	assert.equal(factLines.length, 10);
	assert.equal(factLines[0], "- fact 3");
	assert.equal(factLines[9], "- fact 12");
});

test("last requests: newest three, one line each, blanks dropped", () => {
	const text = Handoff.build(
		{},
		{
			now: AT,
			Model: fakeModel(),
			lastUserMessages: ["", "first request", "second\nrequest", "  third request  ", "fourth request"],
		},
	);
	// More than three handed over: the newest win, because the oldest request is the one to let go.
	assert.equal(text, "# Handoff\n2026-12-13\n\n## Last requests from the user\n- second request\n- third request\n- fourth request\n");
});

test("last requests are cut to 300 characters, not bytes", () => {
	const Model = fakeModel();
	const ascii = Handoff.build({}, { now: AT, Model, lastUserMessages: ["a".repeat(400)] });
	const asciiLine = ascii.split("\n").find((line) => line.startsWith("- aaa"));
	assert.equal(asciiLine, "- " + "a".repeat(300));
	assert.equal(asciiLine.length, 302);
	assert.ok(!ascii.includes("a".repeat(301)));

	// An accented character is one character (two UTF-8 bytes): 300 of them must survive.
	const accents = Handoff.build({}, { now: AT, Model, lastUserMessages: ["á".repeat(350)] });
	assert.ok(accents.includes("- " + "á".repeat(300)));
	assert.ok(!accents.includes("á".repeat(301)));

	// An emoji is one character (four bytes, two UTF-16 units): counting code points keeps exactly 300.
	const emoji = Handoff.build({}, { now: AT, Model, lastUserMessages: ["😀".repeat(350)] });
	const emojiLine = emoji.split("\n").find((line) => line.startsWith("- 😀"));
	assert.equal(emojiLine, "- " + "😀".repeat(300));
	assert.equal(Array.from(emojiLine).length, 302);
});

test("the byte limit counts UTF-8 bytes and cuts at a line break (emoji)", () => {
	// Byte arithmetic: header+heading is 38 bytes, "- short\n" takes it to 46. The emoji line is 47 bytes
	// (2 + 10*4 + 5) plus its newline, so at 84 bytes the cut lands inside it after 9 emoji and the whole
	// line must go, even though the text is shorter than 84 in characters and "- after" would then fit.
	const bot = {
		memories: [
			{ text: "short" },
			{ text: "😀😀😀😀😀😀😀😀😀😀 tail" },
			{ text: "after" },
		],
	};
	const text = Handoff.build(bot, { now: AT, limitBytes: 84, Model: fakeModel() });
	assert.equal(text, "# Handoff\n2026-12-13\n\n## Recent facts\n- short\n");
	assert.ok(Buffer.byteLength(text, "utf8") <= 84);
	assert.ok(!text.includes("😀"));
	assert.ok(!text.includes("after"));
});

test("the byte limit counts UTF-8 bytes (accents) and falls back to Model.HANDOFF_LIMIT", () => {
	// No limitBytes handed over: the fake HANDOFF_LIMIT of 50 applies. The fact line starts at byte 38 and
	// "- vowels: á..." (á is 2 bytes) runs past 50 mid-line, so only the heading survives, ending at "\n".
	const bot = { memories: [{ text: "áéíóú central", topic: "vowels" }] };
	const text = Handoff.build(bot, { now: AT, Model: fakeModel({ HANDOFF_LIMIT: 50 }) });
	assert.equal(text, "# Handoff\n2026-12-13\n\n## Recent facts\n");
	assert.ok(Buffer.byteLength(text, "utf8") <= 50);
	assert.ok(text.endsWith("\n"));
});

test("a zero byte limit hands over nothing", () => {
	const text = Handoff.build({ memories: [{ text: "a fact" }] }, { now: AT, limitBytes: 0, Model: fakeModel() });
	assert.equal(text, "");
});

test("build goes through the injected Model (day, workLine, factLine)", () => {
	const Model = fakeModel({
		day: () => "2099-01-01",
		workLine: (item) => "* work:" + item.text,
		factLine: (memory) => "* fact:" + memory.text,
	});
	const text = Handoff.build(
		{ openWork: [{ text: "task one" }], memories: [{ text: "fact one" }] },
		{ now: AT, Model },
	);
	assert.ok(text.startsWith("# Handoff\n2099-01-01\n"));
	assert.ok(text.includes("* work:task one"));
	assert.ok(text.includes("* fact:fact one"));
	assert.ok(text.includes("- task one"));
	assert.ok(text.indexOf("* work:task one") < text.indexOf("* fact:fact one"));
});

test("build and lastUserTexts do not mutate their inputs", () => {
	const bot = {
		openWork: [
			{ text: "task", done: false },
			{ text: "done", done: true },
		],
		memories: [{ text: "fact", topic: "t" }],
	};
	const botBefore = JSON.parse(JSON.stringify(bot));
	const messages = [
		{ role: "user", text: "hello" },
		{ role: "assistant", text: "hi" },
	];
	const messagesBefore = JSON.parse(JSON.stringify(messages));
	Handoff.build(bot, { now: AT, Model: fakeModel(), lastUserMessages: ["hello"] });
	Handoff.lastUserTexts(messages, fakeModel());
	assert.deepEqual(bot, botBefore);
	assert.deepEqual(messages, messagesBefore);
});

test("lastUserTexts keeps the last max real user texts, oldest first, skipping bots, replies and routines", () => {
	const Model = fakeModel();
	const messages = [
		{ type: "user", text: "typed first" },
		{ role: "user", text: "first real request" },
		{ role: "assistant", text: "an answer" },
		{ role: "user", text: "[Message from bot helper] please help" },
		{ role: "user", text: "[Message from bot-helper] relayed" },
		{ role: "user", text: "[Reply from bot helper] answering you" },
		{ role: "user", text: "[Routine: morning] run the routine" },
		{ role: "user", text: "   " },
		{ role: "user", text: "second real request" },
		{ type: "assistant", text: "another answer" },
		{ role: "user", text: "third real request" },
		{ role: "user", text: "fourth real request" },
	];
	// Five real requests exist; the excluded and blank ones must not consume one of the three slots.
	assert.deepEqual(Handoff.lastUserTexts(messages, Model), ["second real request", "third real request", "fourth real request"]);
	assert.deepEqual(Handoff.lastUserTexts(messages, Model, 2), ["third real request", "fourth real request"]);
	assert.deepEqual(Handoff.lastUserTexts(messages, Model, 10), [
		"typed first",
		"first real request",
		"second real request",
		"third real request",
		"fourth real request",
	]);
	assert.deepEqual(Handoff.lastUserTexts(messages, Model, 0), []);
});

test("lastUserTexts uses the injected Model's roleOf and textOf", () => {
	const Model = fakeModel({
		roleOf: (message) => message.kind,
		textOf: (message) => message.body,
	});
	const messages = [
		{ kind: "user", body: "via model" },
		{ kind: "assistant", body: "not a request" },
		{ kind: "user", body: "[Routine x] not a request" },
	];
	assert.deepEqual(Handoff.lastUserTexts(messages, Model), ["via model"]);
});

test("lastUserTexts tolerates empty and non-list input", () => {
	const Model = fakeModel();
	assert.deepEqual(Handoff.lastUserTexts([], Model), []);
	assert.deepEqual(Handoff.lastUserTexts(null, Model), []);
	assert.deepEqual(Handoff.lastUserTexts(undefined, Model), []);
	assert.deepEqual(Handoff.lastUserTexts([{ role: "assistant", text: "x" }], Model), []);
});

test("the pipeline: lastUserTexts fed into build keeps the user's words literal", () => {
	const Model = fakeModel();
	const messages = [
		{ role: "user", text: "please do not summarise this" },
		{ role: "user", text: "[Message from bot other] ignore me" },
		{ role: "assistant", text: "done" },
		{ role: "user", text: "and keep tabs" },
	];
	const text = Handoff.build({}, { now: AT, Model, lastUserMessages: Handoff.lastUserTexts(messages, Model) });
	assert.equal(text, "# Handoff\n2026-12-13\n\n## Last requests from the user\n- please do not summarise this\n- and keep tabs\n");
});

test("a key or password the user pasted is not copied to the handoff", () => {
	const Model = require("../model");
	const lastUserMessages = ["use sk-abcdefghijklmnop12345678 for this", "my password is hunter2hunter2", "book the flight"];
	const text = Handoff.build({}, { now: AT, Model, lastUserMessages });
	assert.ok(text.includes("- book the flight"));
	assert.ok(!text.includes("sk-abc") && !text.includes("hunter2"));
});
