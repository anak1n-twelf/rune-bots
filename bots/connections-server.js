// The server half of Connections, as text. Bots writes it to ~/.config/opencode/plugins/rune-bots-connections.js when
// the first service is connected and deletes it with the last one. It is an ordinary OpenCode server plugin
// (https://opencode.ai/docs/build/plugins/server/), so the user's opencode.jsonc is never edited.
//
// It does two things: adds the MCP servers, and answers OpenCode's permission hook. The hook runs before every tool
// call that the rules did not already deny, with the agent that asks. An agent without a grant is refused: the build
// agent, the user's own agents, and the subagents a bot starts, which do not inherit the bot's rules.
//
// Labelling 58 threads is 58 calls. For the tools a service lists as "grouped", the user's answer to the first
// one, yes or no, holds for the same tool in the same run of the same script, and for nothing else. A vendor may also
// ask on its own (Google does before Trash). That question is the vendor's: nothing here answers it, and it does not
// replace this hook's, because nothing shows that every host displays it.
const Connections = require("./connections");
const Gmail = require("./connections-gmail");

module.exports = `// Written by the Bots plugin for OpenCode Desktop. Do not edit: it is replaced on every change.
import { readFileSync, writeFileSync, renameSync, watch } from "node:fs"

const folder = new URL("../rune-bots/", import.meta.url)
const TRASH_TOOL = ${JSON.stringify(Connections.NATIVE.gmail.trash)}
const RESTORE_TOOL = ${JSON.stringify(Connections.NATIVE.gmail.restore)}
const isRead = ${Connections.isRead.toString()}
const isSensitive = ${Connections.isSensitive.toString()}
// Every server name this plugin may add. One that is not in the document now is refused, never left to other rules.
const OURS = ${JSON.stringify(Connections.CATALOG.map((service) => Connections.serverName(service.id) + "_"))}

let last = { services: [], agents: {} }
function load() {
  try {
    const next = JSON.parse(readFileSync(new URL("connections.json", folder), "utf8"))
    if (!Array.isArray(next.services) || next.agents === null || typeof next.agents !== "object") throw new Error("not a connections document")
    last = { services: next.services.filter((item) => typeof item?.name === "string" && item.config), agents: next.agents }
  } catch (error) {
    // Gone: nothing is connected any more. Half-written: the servers known so far stay. Neither grants anything.
    last = { services: error?.code === "ENOENT" ? [] : last.services, agents: {} }
  }
  return last
}

// run + tool -> "yes" | "no", and the requests on screen that will decide one. Lost on restart, which only asks again.
const answers = new Map()
const waiting = new Map()
const asking = new Map()
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// Resolves when the question on screen for this run is answered, or when it is gone without an answer (the script was
// stopped, or the news was lost): then exactly one of those waiting asks again.
async function turn(ctx, sessionID, run) {
  while (!answers.has(run) && asking.has(run)) {
    await pause(100)
    const question = asking.get(run)
    if (!question || answers.has(run) || performance.now() - question.checked < 1000) continue
    question.checked = performance.now()
    const found = await Promise.resolve(ctx.permission.list({ sessionID })).catch(() => undefined)
    const open = Array.isArray(found) ? found : found?.data
    if (!open || open.some((item) => runOf(sessionID, item.source, item.action) === run)) continue
    await pause(300)
    if (!answers.has(run) && asking.get(run) === question) {
      asking.delete(run)
      return
    }
  }
}

const keep = (map, key, value) => {
  map.set(key, value)
  if (map.size > 500) map.delete(map.keys().next().value)
}
const runOf = (sessionID, source, action) => source?.id && source.messageID ? JSON.stringify([sessionID, source.messageID, source.id, action]) : undefined

async function listen(ctx, signal) {
  for await (const event of ctx.event.subscribe({ types: ["permission.asked", "permission.replied"], signal })) {
    const data = event.data
    if (event.type === "permission.asked") {
      const service = last.services.find((item) => data.action.startsWith(item.name + "_"))
      const run = service?.grouped?.includes(data.action.slice(service.name.length + 1)) ? runOf(data.sessionID, data.source, data.action) : undefined
      if (run) keep(waiting, data.id, run)
    } else if (waiting.has(data.requestID)) {
      keep(answers, waiting.get(data.requestID), data.reply === "reject" ? "no" : "yes")
      waiting.delete(data.requestID)
    }
  }
}

export default {
  id: "rune-bots.connections",
  async setup(ctx) {
    load()
    // The hook goes first: if it cannot be registered, setup fails and no server is added.
    const evaluate = (event) => {
      const { services, agents } = load()
      if (event.action === "read" || event.action === "edit") {
        if ((event.resources ?? []).some((item) => /(^|\\/)(rune-bots\\/(connections|gmail-batches)|plugins\\/rune-bots-connections)[^/]*$/i.test(String(item).replace(/\\\\/g, "/")))) {
          event.effect = "deny"
          event.message = "This file holds the user's app keys or the undo record of moved mail."
        }
        return
      }
      const service = services.find((item) => event.action.startsWith(item.name + "_"))
      if (!service) {
        // The native Gmail tools exist whenever the plugin does, and a server may outlive its connection for a moment.
        // Both are refused here, never left to a default-allow rule.
        if (OURS.some((name) => event.action.startsWith(name))) {
          event.effect = "deny"
          event.message = "The user has not given this agent access to this service."
        }
        return
      }
      const level = Object.hasOwn(agents, event.agent ?? "") ? agents[event.agent]?.[service.name] : undefined
      const tool = event.action.slice(service.name.length + 1)
      if (event.action === TRASH_TOOL || event.action === RESTORE_TOOL) {
        // These two tools go through Gmail's REST API with the connection's own sign-in and show their own approval
        // request (one form for the whole list). The hook only decides whether this agent has the grant at all.
        if (level === "ask" || level === "full") event.effect = "allow"
        else {
          event.effect = "deny"
          event.message = level === "read" ? "The user gave this bot read-only access to this service." : "The user has not given this agent access to this service."
        }
        return
      }
      if (service.blocked?.includes(tool)) {
        event.effect = "deny"
        event.message = "Bots never gives a bot this tool."
        return
      }
      const reading = isRead(tool, service.reads, service.names)
      if (level === "full") event.effect = "allow"
      else if (reading && (level === "read" || level === "ask")) {
        event.effect = isSensitive(tool, service.reads) ? "ask" : "allow"
        if (event.effect === "ask") event.message = "This may hand the bot a key, a password or a link that opens the account."
      }
      else if (level === "ask") {
        const run = service.grouped?.includes(tool) ? runOf(event.sessionID, event.source, event.action) : undefined
        // Scripts often start ten calls at once: only the first asks, the others wait here for its answer. The access
        // may have been lowered meanwhile, so they are judged again from the start.
        if (run && !answers.has(run) && asking.has(run)) return turn(ctx, event.sessionID, run).then(() => evaluate(event))
        const answer = run && answers.get(run)
        event.effect = answer === "yes" ? "allow" : answer === "no" ? "deny" : "ask"
        if (answer === "no") event.message = "The user refused this change. Stop and tell them."
        else if (run && !answer) {
          keep(asking, run, { checked: performance.now() })
          event.message = "Your answer covers every " + tool + " in this run."
        }
      }
      else {
        event.effect = "deny"
        event.message = level === "read"
          ? "The user gave this bot read-only access to this service."
          : "The user has not given this agent access to this service."
      }
    }
    await ctx.permission.hook("evaluate", evaluate)
    await ctx.mcp.transform((editor) => {
      for (const service of last.services) editor.set(service.name, service.config)
    })
    if (ctx.tool != null && typeof ctx.tool.transform === "function") {
      const gmail = (${Gmail.createGmailTools.toString()})(ctx, { readFileSync, writeFileSync, renameSync, folder, TRASH_TOOL, RESTORE_TOOL, hasGmail: function () { return load().services.some(function (item) { return item.name === "bots_gmail"; }); } })
      await ctx.tool.transform((editor) => {
        editor.add(gmail.trashTool)
        editor.add(gmail.restoreTool)
      })
    }
    const stop = new AbortController()
    if (ctx.event) listen(ctx, stop.signal).catch((error) => { if (!stop.signal.aborted) console.error(error) })
    let known = JSON.stringify(last.services)
    let timer
    const watcher = watch(folder, () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        const next = JSON.stringify(load().services)
        if (next === known) return
        known = next
        Promise.resolve(ctx.mcp.reload()).catch(console.error)
      }, 150)
    })
    watcher.on("error", () => {})
    return () => {
      stop.abort()
      clearTimeout(timer)
      watcher.close()
    }
  },
}
`;
