// node --test bots/test/edgedock.test.js
const { test } = require("node:test");
const assert = require("node:assert/strict");
const register = require("../edgedock");

function signal() {
  const set = new Set();
  return {
    Connect(fn) {
      set.add(fn);
      return { Disconnect() { set.delete(fn); } };
    },
    Fire(...args) {
      [...set].forEach((fn) => fn(...args));
    },
    size: () => set.size,
  };
}

const flush = async () => {
  for (let i = 0; i < 6; i++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
};

// Messages newest-first as the host returns them (Chat.recent reverses them back to oldest-first).
function messages(sessionId, heavyAt) {
  const list = [];
  for (let i = 40; i >= 1; i--) {
    const message = { id: "m" + String(i), role: i % 2 === 0 ? "assistant" : "user", text: "text " + String(i) };
    if (heavyAt !== undefined && i === heavyAt) {
      message.files = [{ data: "x".repeat(200001), name: "shot.png" }];
    }
    list.push(message);
  }
  return list;
}

test("P3/B8: EdgeDock follows server events only while open, and remembers heavy chats per session", async () => {
  const promises = [];
  globalThis.task = { spawn: (fn) => { promises.push(Promise.resolve().then(fn)); } };
  const sessions = signal();
  const models = signal();
  const disposing = signal();
  const procs = [];
  const limits = [];
  const prefs = { edgeDock: false };
  let onEventCalls = 0;

  const server = {
    EncodeUri: encodeURIComponent,
    OnEvent(prefix) {
      onEventCalls += 1;
      return sessions;
    },
  };
  const process = {
    Spawn() {
      const exited = signal();
      const outputs = [];
      const proc = {
        Exited: exited,
        exited,
        outputs,
        writes: [],
        Output: { Connect(fn) { outputs.push(fn); return { Disconnect() {} }; } },
        Write(line) { this.writes.push(line); },
      };
      procs.push(proc);
      return proc;
    },
  };
  const ctx = {
    Disposing: disposing,
    AddCommand() {},
    GetService(name) {
      if (name === "App") return { PluginDataDir: () => "/data/bots" };
      if (name === "Theme") return { Resolve: () => "#000000", IsDark: () => true };
      throw new Error("no service " + name);
    },
  };
  const deps = {
    t: (key) => key,
    models: { Changed: models, List: () => [] },
    server,
    remoteChat: async (method, path) => {
      const id = /\/api\/session\/([^/]+)\/message/.exec(path)?.[1] ?? "?";
      const limit = Number(/limit=(\d+)/.exec(path)?.[1] ?? 0);
      limits.push([id, limit]);
      return { ok: true, json: { data: id === "ses_a" ? messages("ses_a", 29) : messages("ses_b") } };
    },
  };
  const bots = {
    a: { id: "a", name: "A", sessionId: "ses_a", color: "#111111", avatarId: "cat" },
    b: { id: "b", name: "B", sessionId: "ses_b", color: "#222222", avatarId: "ghost" },
  };
  const controller = register(
    ctx,
    process,
    deps,
    () => bots,
    () => bots.a,
    (msg) => { throw new Error("fail: " + String(msg)); },
    { Fire() {} },
    () => prefs,
    (key, value) => { prefs[key] = value; },
    () => {},
    () => "idle",
  );

  // Closed at registration: no server event subscription, no catalog subscription.
  assert.equal(onEventCalls, 0, "no server event subscription before the dock opens");
  assert.equal(models.size(), 0, "no models subscription before the dock opens");

  controller.toggle(true);
  assert.equal(onEventCalls, 1);
  assert.equal(sessions.size(), 1);
  assert.equal(models.size(), 1);

  const send = async (proc, request) => {
    proc.outputs.forEach((fn) => fn("stdout", JSON.stringify(request) + "\n"));
    await flush();
  };
  const first = procs[0];
  await send(first, { kind: "list" });
  await send(first, { kind: "read", id: "a", seq: 1, force: true });
  await send(first, { kind: "read", id: "a", seq: 2, force: true });
  await send(first, { kind: "read", id: "a", seq: 3, force: true });
  await send(first, { kind: "read", id: "b", seq: 4, force: true });
  const seenLimits = limits.map((entry) => entry.join(":"));
  assert.deepEqual(seenLimits, ["ses_a:40", "ses_a:12", "ses_a:12", "ses_b:40"],
    "a chat with a heavy attachment keeps the short read without oscillating, and other chats keep 40");

  // Closing the dock drops both subscriptions; reopening does not pile up connections.
  first.exited.Fire({ code: 0 });
  assert.equal(sessions.size(), 0, "session subscription disconnected on exit");
  assert.equal(models.size(), 0, "models subscription disconnected on exit");
  controller.toggle(true);
  assert.equal(sessions.size(), 1, "one session subscription after reopening");
  assert.equal(models.size(), 1, "one models subscription after reopening");
  disposing.Fire();
});
