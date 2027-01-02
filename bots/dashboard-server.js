// The Fridge's tools for every chat, as the text of an OpenCode server plugin (https://opencode.ai/docs/build/plugins/server/).
//
// The tools a plugin gives through the app reach only the folder of the chat on screen, so a bot that works behind, in a
// routine or right after the app starts, had no Fridge. This half gives the same tools, under the same names, to every
// folder. It keeps no cards: each call is told to the app, which takes it, does it and answers (dashboard-bridge.js).

/** What runs in the server. Written out as text below, so it may use only its arguments and what Node has. */
function half(given) {
  const any = { type: "object" };
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  return {
    id: given.id,
    async setup(ctx) {
      if (typeof ctx.rpc?.register !== "function" || typeof ctx.tool?.transform !== "function") {
        return undefined; // an older OpenCode: the app's own tools stay as they were
      }
      // Every folder loads a copy of this, and OpenCode loads them again when any plugin changes. What is waiting is kept
      // for all of them, so a call that began in an older copy is still found, and told by the newest.
      const shared = globalThis[Symbol.for(given.id)] ??= { calls: new Map(), voices: new Map(), count: 0 };
      const calls = shared.calls; // id -> { what, taken, settle }
      const place = ctx.location?.directory;
      const rpc = await ctx.rpc.register({
        id: given.id,
        methods: { hello: { input: any, output: any }, take: { input: any, output: any }, done: { input: any, output: any } },
        events: { call: { schema: any } },
      }, {
        hello: async () => ({ version: given.version }),
        // The first window that asks gets the call; for the others it is gone.
        take: async ({ id }) => {
          const call = calls.get(id);
          if (call === undefined || call.taken) {
            return { call: null };
          }
          call.taken = true;
          return { call: call.what };
        },
        done: async ({ id, text, error }) => {
          calls.get(id)?.settle(typeof error === "string" ? { error } : { text: String(text ?? "") });
          return {};
        },
      });

      shared.voices.set(place, rpc);

      async function run(tool, input, context) {
        // The name the app's own tool has, so the rules that allow, ask or deny it go on working.
        await ctx.permission?.assert?.({
          sessionID: context.sessionID, agent: context.agent, source: { type: "tool", messageID: context.messageID, id: context.id },
          action: given.namespace + "_" + tool, resources: ["*"], save: ["*"],
        });
        shared.count += 1;
        const id = Date.now().toString(36) + "-" + String(shared.count) + "-" + Math.random().toString(36).slice(2, 8);
        let answer = null;
        let wake = () => {};
        const call = { taken: false, what: { tool, args: input ?? {}, sessionID: context.sessionID, directory: place }, settle: (value) => { answer = value; wake(); } };
        const stopped = () => call.settle({ error: "Stopped." });
        calls.set(id, call);
        context.signal?.addEventListener("abort", stopped);
        try {
          const start = Date.now();
          // Said again until somebody takes it: a window may be starting, or its connection may have just dropped.
          while (answer === null && !call.taken && Date.now() - start < given.takeMs) {
            try {
              await shared.voices.get(place).events.emit("call", { id, agent: context.agent, directory: place });
            } catch {
              // Being loaded again: the next round has the new one.
            }
            await Promise.race([new Promise((resolve) => { wake = resolve; }), pause(given.againMs)]);
          }
          if (answer === null && !call.taken) {
            throw new Error(given.closed);
          }
          const end = Date.now() + given.doneMs;
          while (answer === null && Date.now() < end) {
            await Promise.race([new Promise((resolve) => { wake = resolve; }), pause(1000)]);
          }
          if (answer === null) {
            throw new Error(given.slow);
          }
          if (answer.error !== undefined) {
            throw new Error(answer.error);
          }
          return { content: answer.text };
        } finally {
          calls.delete(id);
          context.signal?.removeEventListener("abort", stopped);
        }
      }

      await ctx.tool.transform((editor) => {
        for (const tool of given.tools) {
          editor.add({ name: tool.name, description: tool.description, input: tool.inputSchema, options: { namespace: given.namespace, codemode: true }, execute: (input, context) => run(tool.name, input, context) });
        }
      });
      return undefined;
    },
  };
}

const hash = (text) => {
  let value = 5381;
  for (let i = 0; i < text.length; i += 1) {
    value = ((value * 33) ^ text.charCodeAt(i)) >>> 0;
  }
  return value.toString(36);
};
/** Only ASCII, so no shell or code page can change it on its way to the disk. */
const ascii = (text) => text.replace(/[^\x00-\x7f]/g, (char) => "\\u" + char.charCodeAt(0).toString(16).padStart(4, "0"));

/**
 * The server half for these tools: { version, text }.
 * @param {{ id: string, name: string, tools: any[], takeMs?: number, againMs?: number, doneMs?: number }} spec `name` is the plugin's, for the user
 */
function make(spec) {
  const given = {
    id: spec.id,
    namespace: "rune",
    tools: spec.tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
    takeMs: spec.takeMs ?? 12000, againMs: spec.againMs ?? 1500, doneMs: spec.doneMs ?? 90000,
    closed: "The Fridge did not answer, so nothing was read or changed. It is kept by OpenCode Desktop: ask the user to open the app, with the " + spec.name + " plugin on, and try again.",
    slow: "The Fridge took this call but did not finish it in time. Read the card before you send it again: it may be there already.",
  };
  const body = "export default (" + half.toString() + ")";
  const version = hash(body + JSON.stringify(given));
  return {
    version,
    text: ascii("// Written by the " + spec.name + " plugin for OpenCode Desktop. Do not edit: it is replaced on every change.\n" + body + "(" + JSON.stringify({ ...given, version }, null, 1) + ");\n"),
  };
}

module.exports = { make, ascii };
