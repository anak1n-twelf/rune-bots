// node --test bots/test/team-chain.test.js
const { test } = require("node:test");
const assert = require("node:assert/strict");
const Team = require("../team");

test("B6: a finished bot-to-bot answer releases the answered bot from that chain", async () => {
  const bots = {
    a: { id: "a", agentId: "a", name: "Alpha", sessionId: "ses_a", base: "build", owned: true },
    b: { id: "b", agentId: "b", name: "Beta", sessionId: "ses_b", base: "build", owned: true },
  };
  const messages = { ses_a: [], ses_b: [] };
  let counter = 0;
  const server = {
    EncodeUri: encodeURIComponent,
    async RequestAsync(method, path) {
      if (method === "POST" && path.endsWith("/prompt")) {
        const sid = decodeURIComponent(path.slice("/api/session/".length, -"/prompt".length));
        const after = "msg_" + String(++counter).padStart(6, "0");
        const replyId = "msg_" + String(++counter).padStart(6, "0");
        messages[sid].push({ id: replyId, role: "assistant", content: [{ type: "text", text: "reply from " + sid }], time: { completed: Date.now() } });
        return { ok: true, json: { data: { id: after } } };
      }
      if (method === "GET" && path.includes("/message?")) {
        const sid = decodeURIComponent(path.slice("/api/session/".length, path.indexOf("/message?")));
        return { ok: true, json: { data: [...(messages[sid] ?? [])].reverse() } };
      }
      return { ok: true, json: { data: {} } };
    },
  };
  globalThis.task = { spawn: (fn) => fn(), wait: async () => 0 };
  Team.init({
    chat: { server },
    getBots: () => bots,
    getPrefs: () => ({}),
    saveBot: () => {},
    addMemory: () => {},
    editMemory: () => {},
    createBot: async () => null,
    changed: { Fire() {} },
    models: { List: () => [] },
    colorFor: () => "#000000",
    notify: () => {},
  });

  const first = await Team.ask("ses_a", "b", "Please check this", true);
  assert.equal(first[1], undefined, "A asks B");
  assert.match(String(first[0]), /replied/);

  // The answer is delivered and the exchange is over: when the user asks B to write to A, B is not "answering A"
  // any more, so the ask starts a fresh chain instead of being rejected as a ping-pong.
  const second = await Team.ask("ses_b", "a", "Now tell A the result", true);
  assert.equal(second[1], undefined, "B can message A after its own answer finished");
  assert.match(String(second[0]), /replied/);
});
