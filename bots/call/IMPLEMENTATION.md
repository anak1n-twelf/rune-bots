# Voice calls with a bot — implementation notes

> Location: `bots/call/IMPLEMENTATION.md` (internal, never published with rune-bots). Last updated 2026-12-05.
>
> **Data location update:** Under Rune the call server reads and writes `.env`, `callsettings.json`, `projects.json`
> and `jobs.json` in the plugin data folder (`RUNE_CALL_DATA_DIR`, passed from `App:PluginDataDir()`):
> `%APPDATA%\rune-opencode\plugin-data\bots` on Windows and
> `${XDG_DATA_HOME:-$HOME/.local/share}/rune-opencode/plugin-data/bots` on Linux. Save keys in
> **Settings › Bots › Voice Calls** (recommended) or edit that data folder's `.env` by hand. `bots/call/.env` is only
> read when `server.mjs` runs standalone without `RUNE_CALL_DATA_DIR`; once the data folder's `.env` exists,
> `call/.env` is ignored, and a package install (`opencode plugin add`) replaces `call/` on every update.

How the call feature is built today, from the code, for whoever continues it. Read the other three documents
first and treat this file as the map of the machinery, not a repeat of them:

- [`DESIGN.md`](DESIGN.md) — the phone UI contract (`public/index.html` + `public/style.css`), the page API and the
  real-bot data source. Do not restate it in code changes; extend it there.
- [`GUIA.md`](GUIA.md) — step-by-step setup of Fish, the cloudflared tunnel, the Fish tools and the custom-LLM mode.
- [`README.md`](README.md) — the short "run it standalone" page.
- Provider-neutral interface draft: [`providers/CONTRACT.md`](providers/CONTRACT.md) (summarised in §6).

## 0. Current behaviour (2026-12-06, verified in Rune with real clicks)

- **Green phone in the bot header.** The panel header's right-hand control is a round green phone
  (`icons/call-green.svg`, `panel.js callButton`) instead of "Open chat". There is no Call tab any more.
- **Pressing it sends nothing to the agent.** The button is a `ui.image` with an invisible `ui.markdown` link laid over
  it. With Rune's setting **Settings › Browser › "Open links in OpenCode"** on, a link the user clicks in plugin UI is
  opened by Rune itself in the session's browser pane. The URL is `…/?bot=<id>&autocall=1`; the page reads `autocall`,
  removes it from the address bar and presses its own call button once the bot is loaded.
  - Rune draws a globe before every markdown link: the link starts 36 px left of the 40 px button, which is
    `clip:true`, so the globe is clipped away.
  - The call server is started in the background on the first render (`callUrlFor` → `deps.call.ensure`); until the
    URL is known the button is drawn at half opacity without the link.
  - A tab the user opened gets Rune's **"Always allow"** microphone option; an agent-opened tab only gets "Allow this
    time".
- **Why not `Browser.OpenAsync` from the plugin.** Third-party plugins are refused browser tab access while the
  session's native browser RPC is attached (host `native_browser_scope.rs` / `rpc/suppression.rs`). The agent's own
  browser tools are allowed, and so is a user-clicked link.
- **Asking the bot to call.** When the user asks in chat ("call me"), the bot runs `bots_call` with `autocall:true`
  and opens the URL with its browser tool, navigating an existing rune-call tab instead of opening another. The menu
  item and `mod+alt+c` also go through the bot (`askCall` sends a `[Call request]` message, hidden from the user-turn
  count).
- **Hanging up closes the call tab.** Rune ignores `window.close()`. The server counts hang-ups (`/api/end` →
  `ends` in `/api/health`); `plugin.js watchHangups` polls health once a second and, when the count grows, runs Rune's
  own `browser.close` command (`Commands.Run`). That command closes the *focused* browser tab, which is the call tab
  because the user just pressed hang up there. Caveat: switching to another browser tab within that second would
  close that one instead. Trace line: `hangup: closing the call tab`.
- **Responsive page.** `public/style.css` keeps one column down to 400 px of height (the two-column landscape layout
  is only for heights ≤ 400 px), adds a compact tier at ≤ 520 px (720p laptops, where Rune's pane is ~450–520 px
  high), and sizes the spectrum to leave room for the side buttons. Checked with no overlaps or clipping at
  380×430, 460×480, 560×620, 760×480, 640×900, 800×1000, 1280×620 and 700×360.
- **"Call" pill.** The header control is a 104 px pill: the word "Call" plus the green circle, all one link. Rune
  sizes a `ui.markdown` to its parent (it ignores `w`/`h` and a `right` pin), so the link sits in its own box
  (`call-hit`, pinned 36 px left, 140 px wide) and the pill (`clip:true`, radius 20) clips the globe away.
- **Settings › Bots** (`view.js`, verified in Rune):
  - per bot, a "Call settings" expander: provider, language, voice, model, instructions. Stored in
    `call/callsettings.json` (`/api/settings`), shared with the phone page. Every control key carries the bot id:
    shared keys made Rune mix up two open bots' dropdowns.
  - "Voice providers": masked key fields that write the data folder's `.env` under Rune (`call/.env` standalone; `/api/keys`, values never returned) and are applied
    in-process. The agent id rows are dropdowns of the account's agents by name (`/api/agents?provider=fish|elevenlabs`,
    Fish `GET /v1/agent/agents`, ElevenLabs `GET /v1/convai/agents`), with a refresh button and "Enter id manually".
    A node may be placed only once in Rune: the Clear button is a factory because the agent rows show it twice.
  - "Calls": close the tab on hang-up (on), dial on the green phone (on), captions at start (on), open the chat when a
    call starts (off).
- **Providers.** "Fish Audio": Fish's agent talks with its own model. "OpenCode (through Fish)": Fish is only the ears
  and voice; the bot's OpenCode model writes the answers (custom LLM through the tunnel). Fish agent calls are billed to
  the API wallet / one-time agent trial, not the fish.audio web plan's monthly credits; ElevenLabs agents draw on the
  plan's monthly credits.
- **Known host quirk.** Reloading the plugin from Extensions can leave the panel's Profile name fields showing another
  editor's text (e.g. "09:00") or empty; a Rune restart clears it. Don't press Save there after a reload.
- Sections below that describe the Call tab, `ui.browserSurface` or two buttons are the previous steps.

## 1. Purpose and status

A user talks to one of their real bots out loud. The bot keeps its identity, its model, its skills and its OpenCode
workspace; the voice provider only supplies ears, mouth and turn-taking. During the call the bot can hand a request to
its own OpenCode agent (`think_with_opencode`), the long answer appears in the call page's chat, and a short summary is
spoken. At hangup the same bot writes a short summary of the call into that chat.

Status:

- **Internal.** It lives only in this monorepo. Per `AGENTS.md`, `bots/call/` is dev-only: it is never copied into the
  public `rune-bots` repo, nor its locale keys, nor the `init.js` hooks (which is why `init.js` loads it with an
  optional `require` so the public tree works without the folder).
- **Optional at runtime.** `init.js` wraps `require("./call/plugin")` in try/catch; a missing folder, a broken module or
  a host without the services it needs leaves the rest of the plugin untouched.
- **Working pieces (observed on the user's machine):** the call page opens in Rune's embedded browser pane and paints
  the bot; the Fish path is the one that has been used for real calls. ElevenLabs and OpenAI paths exist and are
  covered by fakes in tests, but a full real call has not been verified with a real key (§11).
- **Reported failure:** the user says the call "did not work" with no further detail. The two concrete findings so far
  are the empty bridge token handed to the child (§5.2) and the second copy of the server holding `BRIDGE_PORT 8788`
  (§10, §11).

## 2. Architecture (text diagram)

```
Rune (official host, JavaScript plugin runtime)
  panel.js  callSection()                    bots panel -> "Call" tab, two buttons
  init.js   AddMenuItem("session.panel")     "+" menu of a session  (call-phone icon, ctx keybind)
  init.js   AddCommand("call", mod+alt+c)    command palette
  init.js   addTool("bots_call")             the bot starts the call itself (§8)
  init.js   (no token passed)                the server uses BRIDGE_TOOL_TOKEN from the data folder's .env (call/.env standalone) (§5.2)
        |
        v
call/plugin.js  create(ctx, {t, log, bridgeToken, callDir})
  findDir()  -> folder that holds server.mjs
  start()    -> system.FreePort() x2, Process.Spawn("node", server.mjs, env {PORT, OPENCODE_SERVE_PORT, [BRIDGE_TOOL_TOKEN]})
  ensurePort() -> health poll http://127.0.0.1:<port>/api/health (15 s, 150 ms steps)
  openCall(bot)     -> Browser:OpenAsync({url, sessionId, pane:"side"}) else System:OpenExternal(url)
  attach(bot)       -> same page opened in background, kept per bot (for an inline surface; unused today)
  openExternal(bot) -> System:OpenExternal(url)
        |
        |  http://127.0.0.1:<free port>/?bot=<botId>
        v
call/server.mjs  (node, zero dependencies)  +  call/lib/*.mjs
  HTTP (loopback only)                : page, /api/*, answers, approvals, hangup, provider sessions
  BRIDGE_PORT (default 8788)          : /fish/tools/think_with_opencode, /v1/chat/completions, bridge tools
  opencode serve (127.0.0.1:4578)     : private OpenCode server started by lib/ocserve.mjs
        |                                            |
        v                                            v
page in Rune's browser pane (public/)           voice provider cloud
  callclient.mjs        Fish / LiveKit  <-------  Fish Audio agent (LiveKit room, data channel)
  elevenlabs-provider   ElevenLabs SDK  <-------  ElevenLabs Agents (token from our server)
  openai-provider       WebRTC + DC    <-------  OpenAI Realtime (SDP answer from our server)
        |                                            |
        |  answers/approvals poller (/api/answers/:sid, /api/approvals/:sid)
        v                                            v
  chat card in the page  <---- lib/think.mjs (provider-neutral) <---- provider tool call / function call
                                    |
                                    v
                        the bot's real OpenCode agent
                        lib/runebots.mjs -> {agent, directory, permission}
                        lib/ocserve.mjs  -> POST /api/session ... /api/session/:id/prompt
```

Two processes per Rune window (the page server and its private `opencode serve`), plus one shared port for tool
callbacks. The provider keys never leave `call/server.mjs` and its modules; the page only ever sees short-lived
provider tokens/SDP/call ids.

## 3. How the plugin wires it (`init.js`, `panel.js`)

- `init.js:17` — `let Call = null; try { Call = require("./call/plugin"); } catch { Call = null; }`.
- `init.js:1659-1682` — `call = Call.create(ctx, { t, log })` (no bridge token on purpose, §5.2). `create` asks for `ctx.GetService` of
  `System`, `Process`, `Http`, `Browser`, `Toast`, `App`; missing ones make `available()` false, and then nothing is
  registered. `log` writes through `Console:Warn("bots call: " + message)`.
- `init.js:1686` — `viewDeps.call = call.available() ? call : null`, so `panel.js` only lists the tab when the feature
  really runs.
- `init.js:1688-1743` — `callBot(sessionId)` resolves the clicked session's bot, else the routed session's bot, else
  the sidebar's selected bot. Then `AddMenuItem({menu:"session.panel", id:"call", order:21, icon:"call-phone",
  keybind: ctx.id+".call"})` and `AddCommand({id:"call", bind:"mod+alt+c", requiresSession:true})`, both calling
  `call.openCall(bot)`.
- `panel.js:1195 callSection(view, bot)` — the Call tab body: `call.intro`, then **Open call** (`deps.call.openCall`)
  and **Open in browser** (`deps.call.openExternal`). No inline page here today (§11).
- `panel.js:1368-1418` — `tabs()` appends `"call"` only when `deps.call` exists; `body()` dispatches to
  `callSection` and gives the tab the whole body (`key:"callBody"`, no scroll).
- Locale keys: `call.menu`, `call.command`, `call.embed.*`, `call.open`, `call.openExternal`, `call.intro`,
  `call.browserMissing`, `call.dirNotFound`, `call.nodeMissing`, `call.portMissing`, `call.spawnFailed`,
  `call.notReady` in `locales/en.json` and `locales/es.json`.
- `call/callprefs.js` — deliberately inert: `read()` returns `{}`, `write(prefs)` hands the object back,
  `publicView()` returns `{}`. No secret is ever stored in host prefs; keys live in the data folder's `.env` under Rune (`call/.env` standalone) (§5).

## 4. Every file under `call/`

### 4.1 Entry points and config

| File | What it does |
|---|---|
| `plugin.js` | Rune side of the feature. Exports `create(ctx, deps)`. Internal helpers: `dirOf`, `moduleDir`, `findDir` (runtime often has neither `__dirname` nor `module.filename`, so it derives the candidate from `App:LogsDir()` → `<data>/rune-opencode/plugins/bots/call` and confirms it with a `node -e` one-liner), `callEnv` (only `PORT`, `OPENCODE_SERVE_PORT`, and `BRIDGE_TOOL_TOKEN` when the window has one), `trace` (§9), `healthy`, `start`, `stop`, `ensurePort`, `ensure`, `pageUrl` (`/?bot=<id>`), `findPage`/`attach`/`detach` (reuse or adopt an existing tab, `Browser:OpenAsync({background:true})`), `retry`, `openExternal`, `openCall` (default: `browser.Available()`, `OpenAsync({sessionId, pane:"side"})`, fallback to system browser), `available`. Returns `{ openCall, openExternal, ensure, attach, detach, retry, stop, available }`. One child per window, killed on `ctx.Disposing`. |
| `server.mjs` | The whole loopback server (see §4.2). Also installs `uncaughtException`/`unhandledRejection` logging and the boot trace line. Exports `{ server }` for tests; `isMain` (realpath comparison, because the plugin folder is a junction) gates `listen` and the bridge. |
| `agents.mjs` | Fish management CLI: `node agents.mjs` (list), `use <name>` (writes `FISH_AGENT_ID`), `publish <name>`, `clone <name> <new>` (adds a `customLlm` bot to `bots.json`), `llm <name> <https://tunnel>` (points the agent's custom LLM at `/v1/chat/completions`, runs Fish's own test, publishes only if it passes), `think <name> <https://tunnel>` (creates/updates the `think_with_opencode` webhook tool, attaches it, appends the `[[opencode-think]]` prompt rule, publishes). |
| `elevenlabs-agent.mjs` | `create <tunnel-url> [llm]` / `update <agent_id> <tunnel-url> [llm]`: builds `agentBody()` from `lib/elevenlabs.mjs` and calls `elevenClient.createAgent`/`updateAgent`. Prints the agent id for `ELEVENLABS_AGENT_ID`. **This is the step that must be re-run whenever the tunnel URL changes.** |
| `callprefs.js` | Inert prefs shim (see §3). |
| `bots.json` | Legacy Fish agent map `[{id,name,emoji,agentId?,customLlm?}]`: `default` (native Fish agent) and `nyx-oc` (custom LLM). A missing `agentId` falls back to `FISH_AGENT_ID`. Rune bots do **not** come from here. |
| `voices.json` | Curated voice catalog: `{id (Fish voice id), lang, name, gender, desc}`. The only voice ids the page may request; `server.mjs` answers 400 for anything else. |
| `.env.example` | Template for the keys below (`FISH_*`, `BRIDGE_TOOL_TOKEN`, optional `BRIDGE_PORT`, `OPENCODE_CLI`); copy it as `.env` in the plugin data folder (standalone: `call/.env`). |
| `.gitignore` | `.env`, `jobs.json`, `node_modules/`. |
| `fish-tools.json` | Reference payloads for the two Fish webhook tools (`run_opencode_task`, `opencode_status`) used by the legacy bridge mode; placeholders only. |
| `voice/.opencode/agents/{voice,deep}.md` | OpenCode agents used by `lib/ocserve.mjs` for the tool-less "generate" path (`deep` for long answers, `voice` as the default agent name). `opencode serve` is started with `cwd = call/voice`. |

### 4.2 `server.mjs` in detail

Top: trace log, then `loadConfig(dir)`, then a hard stop when `FISH_API_KEY` is missing (this is true even for
ElevenLabs/OpenAI-only setups, §11). State maps:

- `live` — sessions created by this process (so `/api/end` cannot touch a foreign id); `ended` — recently ended ids
  (kept readable for the chat, last 20); `openaiCalls` — our id → OpenAI call id for hangup.
- `answers = createAnswers()` — the per-call chat store (§7).
- `voices` (from `voices.json`), `promptCache` (Fish agent system prompt, 60 s), `sampleCache`,
  `elevenSampleCache`.
- `llmModels`/`defaultModel` — filled by the bridge block; `thinkApi` — set when the bridge starts.

Middleware: reject any `Host` that is not `127.0.0.1`/`localhost` (DNS rebinding), serve static files from `public/`
with a `startsWith(pub + sep)` traversal guard and `cache-control: no-store`, and require header `x-rune-call: 1` on
every non-GET method.

Routes:

| Route | Notes |
|---|---|
| `GET /api/health` | `{ok:true}`; what `plugin.js` polls. |
| `GET /api/test/:provider` | Settings "Test" buttons for `fish`, `elevenlabs`, `openai`, `opencode`; upstream bodies redacted (`[key]`), 8 s timeout. |
| `GET /api/bots` | `bots.json` without `agentId` (never leaks the agent id). |
| `GET /api/models` | `{models, default}` from `opencode models`. |
| `GET /api/runebots` | Real Rune bots (`lib/runebots.mjs`), whitelisted fields only. |
| `GET /api/voices` | `voices.json`, or the ElevenLabs/OpenAI name mapping with `?provider=`. |
| `GET /api/providers` | Which providers are configured (`fish`/`opencode` always true; `openai`/`elevenlabs` reflect keys). |
| `GET /api/voice-sample/:id` | Preview audio URL (Fish samples, or `preview_url` of the mapped ElevenLabs voice). |
| `GET /api/check` | Fish key check. |
| `POST /api/session` | Fish session. `{runeBotId, provider:"fish"\|"opencode", model, voiceId, instructions, dynamic_variables}`; legacy `{botId, model}` still works. Validates the voice, resolves the "model that thinks" (a listed model else `bot.model`), builds the persona override (§6.2), calls `fish.createSession`, records `answers.setModel`/`setBot`. |
| `POST /api/openai/call` | Browser sends its SDP offer; server validates `v=0` and size, builds `buildSession(...)`, posts to `/v1/realtime/calls`, returns the answer SDP + `first_message`, mints `oa_<uuid>` id, records the thinking model/bot. |
| `POST /api/elevenlabs/session` | Mints a conversation token, returns `{session_id: "el_<uuid>", conversation_token, overrides, dynamic_variables:{rune_first}}`. The browser then talks straight to ElevenLabs. |
| `POST /api/(openai\|elevenlabs)/think/:sid` | The voice model asked to think. Only for `live` ids; 503 when `thinkApi` is null. Aborts the run when the caller disconnects. |
| `GET/POST /api/approvals/:sid[/:id]` | Pending bot actions and the user's `once`/`reject` decision. |
| `GET /api/answers/:sid` | Chat items after `?after=` (works for `live` and recently `ended`). |
| `POST /api/end/:sid` | Hangup: OpenAI `hangup(callId)`, `el_*` nothing (browser disconnects), otherwise `fish.endSession`. Moves the id to `ended`, then fires `thinkApi.endCall(sid, {transcript})` **without awaiting**. |
| `GET /api/transcript/:sid` | Fish session transcript. |

Bridge block (`if (isMain && process.env.BRIDGE_TOOL_TOKEN)`): reads optional `projects.json`, resolves the OpenCode CLI
(`defaultCli()`: `OPENCODE_CLI`, else the desktop app's bundled exe on Windows, else `opencode` on PATH), creates
`createBridge({token, projects, run: cliRunner({cli}), storeFile: jobs.json})`, lists models, starts `opencode serve`
on `OPENCODE_SERVE_PORT` (default 4578) via `lib/ocserve.mjs`, then `createLlm` and `createThink`, and listens on
`BRIDGE_PORT` (default 8788) with a tiny router: `/v1/*` → LLM, `/fish/tools/think_with_opencode` → think, everything
else → bridge. A listen error only prints `bridge port N unavailable (EADDRINUSE): think/tools through the tunnel are
off in this process` — and because `thinkApi` is still set, the loopback `/api/*/think/:sid` routes keep working while
the tunnel points at the other process.

### 4.3 `lib/`

- **`config.mjs` — `loadConfig(dataDir)`.** Reads the data folder's `.env` (standalone: `call/.env`) line by line and sets `process.env[KEY]` **only when it is not
  already set**, so the in-app child env wins over the file; then `bots.json`. Returns
  `{key, defaultAgent, port: PORT || 8787, api: FISH_API_BASE || https://api.fish.audio, bots}`. The line regex is
  `^[A-Z_]+` — a name with a digit would be ignored.
- **`fish.mjs` — `fishClient({key, api})`.** `check()`, `createSession(agentId, extra)`, `endSession(id)`,
  `agentConfig(id)`, `getSession(id)`. The key never leaves this module.
- **`bridge.mjs` — `createBridge`, `cliRunner`, `speakable`.** Allowlisted project jobs (`projects.json` keys), max 2
  parallel, `jobs.json` persistence (a `running` job is failed on restart), Bearer token compared with
  `timingSafeEqual` over sha256, `speakable()` strips ANSI/code and caps the spoken summary. Legacy path; the current
  think tool goes through `think.handler`, not here.
- **`ocserve.mjs` — `startOpenCode`, `listModels`.** Spawns `opencode serve --hostname 127.0.0.1 --port <n>` and reads
  the generated password from stdout. `run({model, agent, directory, text, signal, permissions, onPermission,
  onDenied, pollMs})` creates a session with the model, agent, `location.directory` and permission rules, sends the
  prompt, then polls `/api/experimental/session/:id/wait` plus `/api/session/:id/permission`, replying `once`/`reject`;
  a rejected permission is reported through `onDenied` and the agent is told not to retry. `generate(model, prompt,
  signal, agent)` is the one-shot, tool-less path on a cached session. `stop()` kills the child.
- **`think.mjs`** — the brain (§7).
- **`runebots.mjs` — `loadRuneBots`, `runeBotRuntime`, `runeDataDir`, `runeAgentsDir`.** Copies `opencode.sqlite`
  (+ `-wal`) to a temp dir and opens it read-only with `node:sqlite`, reads
  `state / plugin.bots / bots`, and exposes exactly `id, name, description, avatarId, material, color, model, pinned`.
  Fallback: `~/.config/opencode/agents/bot-*.md` frontmatter. `runeBotRuntime(id)` is server-only and returns
  `{agent: id, directory, permission: "full"|"ask"}` — this is how a bot is run as itself. 30 s cache;
  `RUNE_OPENCODE_DIR` overrides the data dir for tests. Data dir by platform: `%APPDATA%\rune-opencode` on Windows, `~/Library/Application Support/rune-opencode` on macOS, `$XDG_DATA_HOME/rune-opencode` (default `~/.local/share/rune-opencode`) on Linux.
- **`persona.mjs` — `buildPersona`, `cleanInstructions`, `sharedPart`.** One Fish agent serves every bot: identity,
  language rule, the user's per-bot instructions and (when the agent prompt exists) its shared part minus the
  "Eres Nyx…" line become `{system_prompt, first_message}` overrides. `STYLE` is the fallback voice style for
  providers with no agent prompt of their own. `cleanInstructions` strips control characters and caps at 2000 chars.
- **`llm.mjs` — `createLlm`, `buildPrompt`.** OpenAI-compatible `POST /v1/chat/completions` for Fish "custom LLM":
  Bearer auth, 500 KB cap, 9 s timeout, SSE deltas split per sentence, `FALLBACK` apology on timeout, usage chunk when
  asked. Used by `agents.mjs llm` setups.
- **`openai.mjs` — `openaiClient`, `buildSession`, `openaiVoices`, `THINK_TOOL`, `END_TOOL`.** Fish voice id → OpenAI
  built-in voice; session uses `gpt-realtime-2.1`, `semantic_vad` with interruption, `gpt-4o-mini-transcribe` for input,
  and both function tools. `createCall` posts multipart `sdp`+`session` and returns the answer SDP and call id from
  `Location`; `hangup` posts `/hangup`. Errors are redacted.
- **`elevenlabs.mjs` — `elevenClient`, `agentBody`, `buildOverrides`, `elevenVoices`, `ELEVEN_VOICES`.** Premade voice
  mapping (unverified by ear), per-call `overrides` (prompt, language, `tts.voiceId`), the `think_with_opencode` webhook
  tool (`pre_tool_speech: "force"`, `execution_mode: "immediate"`, 300 s, `fish_session_id` bound to the `rune_sid`
  dynamic variable), the agent body with `end_call` + `language_detection` built-ins, `{{rune_first}}` greeting,
  language presets and the platform override toggles. `conversationToken`, `createAgent`, `updateAgent`; upstream text
  is redacted before it can echo the key.

### 4.4 `public/` (the page)

- `index.html` + `style.css` — the phone design; the hooks `#phone[data-state]`, `[data-agent]`, `--bot`, `#call`,
  `#mute`, `#speaker`, `#botSheet`, `#brainSheet`, `#chatSheet`, `#log`, `#captionText`, `#answersBadge` are specified in
  `DESIGN.md`.
- `app.mjs` — one facade over three clients (`clients = {fish: CallClient, openai: OpenAIClient, elevenlabs:
  ElevenLabsClient}`), `pick(provider)`, `store` (bots, models, voices, provider, model, state, answers, per-bot voice
  and instructions in `localStorage` under `rune-call.cfg.<botId>`), the sheets, captions, the answers/approval cards,
  the provider picker (hides providers `/api/providers` reports as unavailable) and the start/stop wiring.
- `callclient.mjs` — `CallClient` for Fish over LiveKit (`https://esm.sh/livekit-client@2.26.2`): `start` posts
  `/api/session`, connects the room, enables the mic, emits `track`; reads `lk.transcription` text streams (interim
  captions, final log lines — Fish never sends `final=true` for agent text), `lk.agent.state` →
  `agentState`, `session.ended`/participant-left → `ended`; `stop()` publishes `user.hangup`, disconnects and calls
  `/api/end/:sid`; `decide`, `setMuted`, `sendText` (data channel `client-event`); `#poll` reads `/api/answers` and
  `/api/approvals` every 1.5 s.
- `elevenlabs-provider.mjs` — `ElevenLabsClient`: own `getUserMedia` capture, `/api/elevenlabs/session`, then
  `Conversation.startSession({conversationToken, overrides, dynamicVariables:{rune_sid}})` from
  `https://esm.sh/@elevenlabs/client@0.16.0` (lazy, swappable in tests); maps SDK callbacks to the same events, adds a
  synthesised `thinking` state around tool calls, and ends the session on `stop()`.
- `openai-provider.mjs` — `OpenAIClient`: raw `RTCPeerConnection` + `oai-events` data channel, SDP offer → server →
  answer; `#greet` emulates the first message with `conversation.item.create` + `response.create`; handles
  `function_call` for `think_with_opencode` (POSTs `/api/openai/think/:sid`, replies with
  `function_call_output`, then `response.create`) and `end_call`; detects `connection_lost`.
- `spectrum.mjs` — the audio visualiser; takes a real track when the provider exposes one, else analyser data.
- `botavatar.mjs` + `avatar/` — the bot SVG renderer ported from the plugin's `avatar.js`/`oba_rig_*` (see `DESIGN.md`).

## 5. Configuration

### 5.1 Keys (names only, values never in this file)

The plugin data folder's `.env` under Rune (`RUNE_CALL_DATA_DIR`; standalone without it: `call/.env`, git-ignored; `config.mjs` loads it, child env wins):

| Key | Used for |
|---|---|
| `FISH_API_KEY` | Fish REST auth. **Required**: the server exits without it. |
| `FISH_AGENT_ID` | Default Fish agent (fallback for `bots.json` entries without `agentId`). |
| `FISH_API_BASE` | Optional API base (tests point it at a fake). |
| `BRIDGE_TOOL_TOKEN` | Bearer token for the bridge/think/LLM ports and the webhook tools; ≥16 chars. Also required for the bridge block to start at all. |
| `BRIDGE_PORT` | Public tunnel target; default **8788**. |
| `OPENCODE_SERVE_PORT` | Private `opencode serve`; default 4578. The plugin also passes a free port in the child env. |
| `OPENCODE_CLI` | Path to the OpenCode CLI; default: bundled `opencode-cli.exe` on Windows, `opencode` on PATH elsewhere. |
| `PORT` | Page server port; the plugin always passes a free one. Default 8787 when started by hand. |
| `LLM_DEFAULT_MODEL` | Default reasoning model; else the first of `opencode models`. |
| `OPENAI_API_KEY` | Enables the OpenAI Realtime provider and `/api/test/openai`. |
| `ELEVENLABS_API_KEY`, `ELEVENLABS_AGENT_ID` | Enable the ElevenLabs provider (both needed). |
| `RUNE_OPENCODE_DIR` | Test/oversight override for Rune's data dir (never set in the profile). |

`call/ENV-KEYS-PRESENT.txt` is a redacted inventory of which of these exist on the user's machine (values stripped).

### 5.2 Ports and the two tokens

- Page server: a free port from `System:FreePort()`, passed as `PORT`; the plugin health-polls `/api/health`.
- Second free port: `OPENCODE_SERVE_PORT` for the private `opencode serve`.
- `BRIDGE_PORT` (8788): the only port that is ever tunnelled.
- Token: **one source of truth, the data folder's `.env` `BRIDGE_TOOL_TOKEN` (standalone: `call/.env`)**. The Fish webhook tool (`agents.mjs think`) and the
  ElevenLabs agent tool (`elevenlabs-agent.mjs`) are registered with that value, so a per-window token would make
  them answer 401. `init.js` therefore does **not** pass `getBridgeToken` to `Call.create` (the helper still exists,
  unused, for a future handshake). `plugin.js` accepts `getBridgeToken` or `bridgeToken` if one is ever passed, and
  the child env would then win over `.env`. `server.mjs` logs `boot port=… token=<length>` **before** `loadConfig`
  reads `.env`, so `token=0` there is expected.
- `GET /api/health` answers `{ok, bridge, bridgeError, think}`: `bridge:false` with `bridgeError` such as
  `EADDRINUSE on port 8788` or `BRIDGE_TOOL_TOKEN is not set` tells you the tunnel tools are off; `think:false` means the
  bot cannot think in this process. `/api/providers` also carries `think`.

### 5.3 Tunnel and ElevenLabs agent

Fish and ElevenLabs cannot reach `127.0.0.1`; only the bridge port is exposed:

```
cloudflared tunnel --url http://127.0.0.1:8788     -> https://<random>.trycloudflare.com
node agents.mjs think "<agent name>" https://<tunnel>          # Fish: webhook tool + prompt rule + publish
node elevenlabs-agent.mjs update <agent_id> https://<tunnel>   # ElevenLabs: webhook tool URL
```

The tunnel URL changes on every restart, and both steps must be repeated (or the provider will call a dead host). The
page server and `opencode serve` are never tunnelled. OpenAI needs no tunnel at all: the browser calls our loopback
server, which posts the SDP.

### 5.4 Runtime

- Node **20+** for `server.mjs` (no dependencies, `fetch`/`FormData` built in). The Rune-bot database path needs
  **Node 22+** (`node:sqlite`); `lib/runebots.mjs` loads it lazily, so older Node degrades to the `bot-*.md` fallback.
  The machine this was written on runs Node v26.
- The page loads `livekit-client` and `@elevenlabs/client` from **esm.sh** at runtime: the embedded browser needs
  internet access and must allow the CDN.
- `node` must be on `PATH` for the plugin's `Process.Spawn("node", …)`; otherwise the tab says `call.nodeMissing`.

## 6. Provider contract

`providers/CONTRACT.md` is DRAFT v0 and is the source of truth for the intended shape; this is the summary plus what
the code actually does.

### 6.1 Two interfaces

- **`CallProvider` (browser)** — one per provider, extending `EventTarget`: `start(req)`, `stop()` (must end the
  provider session so billing stops), `setMuted`, `sendText`, `decide(approvalId, decision)`, optional
  `audioLevels()`, `capabilities`; events `state`, `agentState`, `transcript`, `track`, `ended` (with `EndReason`),
  `answer`, `approval`, `approvals`, `error`. Implementations: `public/callclient.mjs` (fish),
  `public/elevenlabs-provider.mjs`, `public/openai-provider.mjs`. The page never reads a key; it gets a token, SDP or
  call id.
- **`ProviderServer` (node)** — `catalog()`, `createSession({persona, callId})`, `endSession(providerSessionId)`,
  `parseToolCall(req)`, `toolReply(result)`. Today this is not a literal class hierarchy: each provider is a route group
  in `server.mjs` (`/api/session`, `/api/openai/call`, `/api/elevenlabs/session`) plus its own `lib/*.mjs` adapter, and
  the think result is the shared shape `{status: "done"|"working"|"failed", summary, note}` returned by
  `createThink.execute`.

### 6.2 Shared persona

`lib/persona.mjs buildPersona(bot, lang, instructions, agentPrompt)` returns `{system_prompt, first_message}` in our
voice-catalog terms; each adapter maps it (Fish `overrides`, ElevenLabs `overrides.agent.prompt` + `tts.voiceId`,
OpenAI `session.instructions` + `audio.output.voice`). One persona builder, three transports — that is the practical
part of the contract that is implemented.

### 6.3 Behaviour the contract requires of every provider (`CONTRACT.md` §4)

1. Speaks the persona's first message in the chosen language and voice. (OpenAI has no field: emulated.)
2. Says one short sentence before the think tool, then speaks only `summary`.
3. A tool call may take ~290 s and the conversation must survive it (Fish webhook `background` 290 s; ElevenLabs
   `response_timeout_secs` 300 and `pre_tool_speech: force`; our own `replyMs` 25 s makes the voice say it is still
   working).
4. Reports final transcripts, agent state and an end reason.
5. Hangup on either side closes the provider session.
6. The browser never receives our API key.

The per-provider table in `CONTRACT.md` §5 records the measured differences (session mint, first message, think tool,
raw tracks, thinking state, hangup, billing). Keep it updated when an adapter changes; the two naming traps there
(`openai` = Realtime, not GPT-Live; `fish_session_id` vs our own call id) are real.

## 7. The bot's brain: session, single-flight, summary (`lib/think.mjs`)

`createAnswers({maxSessions, maxPerSession})` is the per-call chat store: `setModel`, `setBot`, `add`, `list(after)`,
`requestApproval`/`pendingApprovals`/`decideApproval` (a card in the page chat; no answer in 120 s means `reject`;
"always" deliberately does not exist). Sessions are evicted oldest-first past the cap.

`createThink({generate, run, botFor, answers, token, models, defaultModel, timeoutMs, replyMs, runMs, maxRuns,
openSession, closeSession, summaryMs, maxSessions})` keeps:

- `sessions: sid -> {id, bot, at}` — **the call's bot session**;
- `flight: sid -> {at, promise}` — **the single-flight lock**.

Flow of `execute({sid, question, context, signal})`:

1. Validate (non-empty, ≤4000 chars; context ≤3000). Resolve the model: `answers.model(sid)` if it is a listed model,
   else `defaultModel`.
2. `bot = botFor(answers.bot(sid))` — the server maps the id through `runeBotRuntime` to `{agent, directory,
   permission}` plus the bot's name. No bot (plain page, no `runeBotId`) falls back to the tool-less `generate` path
   with `buildDeepPrompt`.
3. **Single-flight:** if `flight.has(sid)`, answer immediately in character with `STILL_WORKING` and do not start a
   second run. Globally at most `maxRuns` (3) bot runs at a time.
4. `sessionFor(sid, bot)` binds/creates the call's session id (key `agent|directory`), then
   `run({model, agent, directory, sessionId, permissions, text, signal, onPermission, onDenied})` with
   `buildBotPrompt` and, for `permission === "ask"`, `ASK_RULES` (edit/write/patch/apply_patch denied,
   shell/bash ask).
5. Wait at most `replyMs` (25 s). Done → `answers.add(sid, item)` and return `{status:"done", summary}`. Certificate
   late → return `{status:"working"}` and post the item to the chat when it lands. Error → `{status:"failed"}`. A
   denied action replaces the spoken summary with "I did not do it" so the bot can never claim success it did not get.
6. `runMs` (900 s) aborts the run.

`endCall(sid, {transcript})`: waits ≤5 s for a late think, builds the lines (`callLines(transcript, answers.list(sid))`),
asks the same bot for a 3–6 line summary (`buildSummaryPrompt`, marked by `SUMMARY_MARK`), stores it as
`kind: "call-summary"`, and **always** drops the call's session in `finally`. Never throws, capped by `summaryMs`
(60 s). `server.mjs` calls it fire-and-forget on `/api/end/:sid`, so the hangup request returns immediately.

`handler(req, res)` is the Fish webhook entry (`POST /fish/tools/think_with_opencode`, Bearer + `timingSafeEqual` over
sha256, 50 KB cap, unwraps a `parameters` envelope, `q.fish_session_id ?? q.rune_sid` as the call id). It is mounted
on the bridge port; `/api/(openai|elevenlabs)/think/:sid` gives the same `execute` to the other two providers.

`splitAnswer`, `buildDeepPrompt`, `buildBotPrompt`, `buildSummaryPrompt`, `callLines`, `ASK_RULES` and `SUMMARY_MARK`
are exported so tests (and any adapter) can use them directly.

**Session reuse (fixed 2026-12-05):** `lib/ocserve.mjs` exports `createSession({model, agent, directory,
permissions})`, and `run({..., sessionId})` prompts that existing session instead of creating one. `server.mjs` passes
`openSession: (o) => oc.createSession(o)` to `createThink`, so `sessionFor()` creates the call's OpenCode session once
and every think of the call, plus the hangup summary, run in it: the bot carries the whole call in one agent
conversation. `test/sessions.test.mjs` asserts `createSession` is called once per call and `run` receives its id.

## 8. The `bots_call` tool

`init.js:1474-1491`, registered with the rest of the `bots_*` tools:

```js
addTool({
  name: "bots_call",
  description: "Start a real phone-style voice call with the user, as yourself … Never claim you cannot call …",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  call: async (_args, context) => {
    const feature = call;
    if (feature == null) throw new Error("Calls are not available in this install.");
    const me = Object.values(getBots()).find((b) => b.sessionId === context.sessionId);
    if (me == null) throw new Error("This session does not belong to a bot.");
    task.spawn(async () => { try { await feature.openCall(me); } catch (e) { deps.log("bots_call: " + errorText(e)); } });
    return "The call screen is opening in the user's Rune browser pane now. … tell the user to press the green button …";
  },
});
```

It refuses sessions that are not bots and reuses the same `openCall` path as the menu/command (side pane of the bot's
session, else the system browser). Opening can take several seconds (node start, health poll), and the host fails an
MCP tool after 30 s, so the opening runs as its own task and the tool answers at once. It does not place the call by
itself: the user still presses the green button, which is where microphone permission is granted.

## 9. Tests

There is no test runner and no `package.json` in `call/`: each file is a standalone script that imports the module,
uses a fake (`fetch`, `http.createServer`, fake SDK, fake WebRTC/DOM, fake `run`) and ends by printing `OK …`. Run them
from `bots/call` on Node 20+ (Node 22+ for the one that touches `node:sqlite`):

```
cd bots/call
node test/server.test.mjs
node test/sessions.test.mjs
... etc.
```

| File | Covers |
|---|---|
| `test/server.test.mjs` | Boots the real `server.mjs` against a fake Fish API: `/` serves the page, `Host` rebinding blocked, traversal 404, `x-rune-call` required, legacy `/api/session`, foreign `/api/end` 404, `/api/bots` never leaks the agent id. |
| `test/plugin.test.mjs` | `call/plugin.js` with a fake ctx/Process/Browser: ports-only env plus bridge token, no secrets, `ensure`/`attach` page and `?bot=` URL, background page, side-pane and system-browser fallbacks, five failure reasons, retry respawns once, `stop` kills, `callprefs` has no secrets. |
| `test/sessions.test.mjs` | `createThink` with a fake `run`/`botFor`: one session id per call reused across thinks, different per call, single-flight lock, summary at hangup, session dropped, parallel calls. |
| `test/botthink.test.mjs` | The bot path end to end at the unit level: prompt contents, denial handling, approvals via `think` (`once` approved → the run speaks its own summary). |
| `test/think.test.mjs` | `createThink` with a fake generator: `RESUMEN:` splitting, webhook auth, bounded sessions, `buildDeepPrompt`. |
| `test/llm.test.mjs` | `createLlm`: SSE shape, auth, timeout fallback (`FALLBACK`), `buildPrompt`. |
| `test/bridge.test.mjs` | `createBridge`/`speakable`: token length, allowlist, task refs, status 404, output cap. |
| `test/persona.test.mjs` | `node:test` cases for `buildPersona`, `cleanInstructions`, `sharedPart`. |
| `test/runebots.test.mjs` | Builds its own temp SQLite databases and an agents dir: whitelist, pinned order, fallback, caching, `runeBotRuntime`. Never reads Rune's real DB. |
| `test/elevenlabs.test.mjs` | `lib/elevenlabs.mjs`: voice map, `agentBody` shape, token/create/update clients, key redaction (15 blocks). |
| `test/openai.test.mjs` | `lib/openai.mjs`: voice map, tools, `buildSession`, `createCall` multipart + `Location`, `hangup` (9 blocks). |
| `test/elevenlabs-provider.test.mjs` | `public/elevenlabs-provider.mjs` with a fake SDK and browser globals: session POST body/headers, `startSession` args, mic/agent tracks, transcript/mode/thinking mapping, disconnect reasons, mute/text/decide, stop → `/api/end` even on throw, no credentials in any request. |
| `test/openai-provider.test.mjs` | `public/openai-provider.mjs` with fake WebRTC/DOM: offer body, track/event mapping, think round-trip and gating, `sendText`, stop → `/api/end`, `end_call`, `connection_lost`, no auth headers. |

The comment headers of `runebots.test.mjs` still say `web/test/…` from the standalone copy; the tests themselves work
from `call/test/`.

Plugin-side verification (per `AGENTS.md`) is separate: `powershell -ExecutionPolicy Bypass -File dev/check.ps1 -Only
bots -Root <unique per agent>`, then a visual check in an isolated Rune instance.

## 10. Debugging

Two append-only traces, both best effort, both in `%TEMP%`:

- **`%TEMP%/rune-call-trace.log`** — written by `call/plugin.js trace()`, which shells out to `node -e` to append one
  timestamped line per step (it runs even when the plugin half cannot log through the host). Steps:
  `start: begin`, `start: folder=<path>`, `start: spawned handle=… err=… port=…`, `start: exited <error>`,
  `start: up=true|false`, `openExternal failed: …`, `browser unusable: service=… engine=…`, `OpenAsync failed: …`.
  The bridge token length goes to the host log (`Console:Warn("bots call: …")`), never the token.
  A start that fails after `spawned handle=true` points at the child (see the server log); `folder=null` means
  `findDir()` failed; `browser unusable` means the host has no browser engine and the system-browser fallback ran.
- **`%TEMP%/rune-call-server.log`** — written by `server.mjs`: `boot port=<PORT> token=<length>`,
  `uncaught <stack>`, `rejection <stack>`. `token=0` is expected (it is logged before `.env` is loaded, §5.2).
  The console output (`stdout`/`stderr` of the child) is where `bridge port N unavailable (EADDRINUSE)…`,
  `Custom LLM desactivado: <message>`, `think[bot …] …ms …ch denied=N`, `think[summary …]`, `llm <model> …ms` and
  `rune-call: http://127.0.0.1:<port>/` go; the plugin's `Process.Spawn` handle does not pipe them anywhere visible,
  so read them by starting the server by hand when diagnosing.

Other levers:

- Open the page server directly in the system browser (the **Open in browser** button, or the URL from the trace) and
  use devtools there: the `CallClient`/provider errors surface as an `error` event logged in the page's `#log`.
- `GET /api/health` (`bridge`, `bridgeError`, `think`), `GET /api/providers`, `GET /api/test/{fish,elevenlabs,openai,opencode}`, `GET /api/check` answer
  "is this piece configured" without placing a call.
- `POST /api/end/:sid` is idempotent-ish (404 for a foreign id) and safe to call when a call is stuck.
- The plugin's own messages (`call.*` locale keys) go to `Console:Warn("bots call: …")` and a toast when the feature
  opened itself.
- Never point a debugging run at the real Rune database writes: `lib/runebots.mjs` only ever reads a copy.

## 11. Known limits and open issues

1. **Inline page not used.** `plugin.js attach()` (background tab, `ui.browserSurface` in the panel) exists but
   `panel.js callSection()` only shows two buttons, so the call leaves the panel and opens in the side pane or the
   system browser. The inline surface was measured as not working on the official host and is not wired up.
2. **Bridge token comes only from the data folder's `.env` (standalone: `call/.env`).** There is no per-window rotation; that is deliberate while the provider
   webhooks are registered with the `.env` value (§5.2). The earlier bug where `init.js` passed `getBridgeToken` and
   `plugin.js` read `bridgeToken` is fixed, but the token is intentionally not passed.
3. **`BRIDGE_PORT 8788` conflicts with another running copy.** Another standalone server (started by hand) still holds 8787/8788; the plugin's child then logs `bridge port 8788 unavailable (EADDRINUSE)` and
   the tunnel reaches the *other* process (whose think does not know this page's calls). `/api/health` now reports
   it (`bridge:false`, `bridgeError: "EADDRINUSE on port 8788"`); the panel does not show it yet. Stop the other copy
   before calling through Fish or ElevenLabs.
4. **Per-call session**: fixed (§7).
5. **Mic permission inside Rune's embedded browser is unverified.** The page calls `getUserMedia` (LiveKit
   `setMicrophoneEnabled`, or the provider's own capture); whether the embedded browser grants it silently, prompts, or
   refuses is untested. The system-browser fallback is the known-good path.
6. **OpenAI path untested with a real key.** `public/openai-provider.mjs` and `lib/openai.mjs` are covered only by
   fakes (offer/answer shape, function calls, `end_call`). The model name `gpt-realtime-2.1`, `semantic_vad` fields and
   the `Location`-based call id all come from docs, not from a live call.
7. **ElevenLabs agent schema is best effort.** `lib/elevenlabs.mjs agentBody()` says so itself; the premade voice
   mapping is "picked by gender/language" and the first real reply from `agents/create` may need schema fixes. The
   `elevenlabs-agent.mjs` update step must be re-run on every tunnel change.
8. **Provider keys are plain text in the data folder's `.env` (standalone: `call/.env`).** No host Secrets, no OS keychain, no per-window rotation; the file is
   git-ignored and never sent to the page, but it is readable by any process of the user.
9. **Fish is required to boot.** `server.mjs` exits without `FISH_API_KEY` even if only ElevenLabs/OpenAI are wanted,
   and `/api/session` (which the page always needs for bot data) is Fish-shaped.
   Start errors (microphone refused, provider start failure) are now shown in the page's caption, with a hint for the
   microphone case, instead of only in the hidden chat.
10. **The page needs the esm.sh CDN** for `livekit-client` and `@elevenlabs/client`; offline or blocked-CDN hosts show a
    broken page, not a clear error.
11. **No dependency on the legacy bridge in normal use.** `lib/bridge.mjs`, `projects.json`, `fish-tools.json` and the
    `run_opencode_task`/`opencode_status` tools are the old mode; the current think tool does not go through them, but
    the bridge port still exists and the token minimum (16 chars) is enforced there.
12. **Spanish-first.** Persona/style prompts and several user-visible strings inside the server (`still working`,
    failure summaries) are Spanish; the page UI strings are English. The English language preset exists
    (`lib/persona.mjs LANG.en`) but the server-side strings are not translated.
13. **`ended` ids are readable only for a while** (last 20, no timer), so a very busy window loses old call chats and
    their summaries from the page's view.
14. **The call tab's own state is not shown.** `call.embed.loading`/`call.embed.failed`/`call.embed.retry` exist in the
    locale files but the panel does not render a loading or retry state; the reason arrives as a toast.

## 12. Next steps toward a more native in-app call

1. **Make the call a real panel surface.** Wire `plugin.js attach()` into `panel.js callSection()` with
   `ui.browserSurface` (and keep **Open in browser** as the fallback), so the page lives in the bot's tab instead of
   stealing the side pane. Precondition: verify mic permission inside the embedded browser (issue 5) — if the host
   cannot grant it, keep the current side-pane design and say so in the tab.
2. **(Done) per-call session** — see §7.
3. **One token, end to end.** If per-window tokens are wanted, generate one (node:crypto in the child or a
   `/api/bridge-token` handshake) and re-register the Fish/ElevenLabs tools with it automatically; until then keep
   the data folder's `.env` (standalone: `call/.env`) as the only source.
4. **Own the bridge port.** Ask the host for a free port, write it to the ElevenLabs agent automatically, or detect
   `EADDRINUSE` and surface it in the Call tab (not just the child's console) with a "close the other copy" hint;
   ideally refuse to start a second copy instead of half-working.
5. **Kill the legacy copy for good** and give the bridge a health endpoint so the tunnel setup can verify it in one
   request (`/fish/tools/health` with the Bearer token).
6. **Native hangup and state.** Let the panel/menu close the call (a `call.stop()` that also calls `/api/end` and closes
   the tab), and mirror `data-state` into the panel row so the app shows "in a call" where it shows the bot.
7. **Chat integration.** The call summary already lands in `answers`; surface the same item in the bot's real Rune chat
   (write through the plugin's chat layer) so the call leaves a durable trace where the user reads everything else.
8. **Secrets out of `.env`.** Move provider keys to the host credential/Secrets service when it exists, keep the
   data folder's `.env` (standalone: `call/.env`) only for development, and never log lengths/prefixes of anything secret.
9. **Verify the two unproven providers.** One real OpenAI call and one real ElevenLabs call, then fix
   `lib/openai.mjs buildSession` / `lib/elevenlabs.mjs agentBody` and the voice mappings against what the APIs accept;
   record the measured first-message latency and tool round-trip in `CONTRACT.md` §5.
10. **Translate the server strings and the page** through i18n so the call follows the app language, and delete the
    unused `call.embed.*` keys or finally use them.
