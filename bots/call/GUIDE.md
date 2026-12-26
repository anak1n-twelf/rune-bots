# Guide: connecting rune-call to Fish Audio (step by step)

[Español](GUIA.md) · [Agent Setup Guide](AGENT_SETUP_GUIDE.md) · [Implementation notes](IMPLEMENTATION.md)

Fish's menu names come from their documentation (docs.fish.audio); if something looks different in your dashboard, tell us.

This page walks through the **Fish Audio** provider only. `bots/call/` also speaks OpenAI Realtime/GPT-Live, ElevenLabs and Grok/xAI; see the [Agent Setup Guide](AGENT_SETUP_GUIDE.md) for those. Commands below are run from the repo root; the call folder is `bots/call`.

**The setup needs no tunnel.** Parts 1 and 2 give you a working call *and* a bot that can use OpenCode; nothing listens on a public port.

| What you want | Voice | Brain | Tunnel |
| --- | --- | --- | --- |
| Part 1 — just talk to your Fish agent | Fish Voice Agent | The agent's own model | No |
| Part 2 — Fish agent + your OpenCode bot (**recommended**) | Fish Voice Agent | Your local OpenCode bot, via the `think_with_opencode` **Client Tool** | No |

## Part 1: call your Fish agent (without OpenCode)

1. **Publish the agent.** In fish.audio › Voice Agents, open your agent and press *Publish*. Sessions always use the published version; without publishing you get error 409.
2. **Copy the Agent ID** (it is in the agent's URL or in its Deploy tab).
3. **Create an API key** in fish.audio › API Keys. It is a secret: it goes only in Rune **Settings › Bots › Voice Calls** (recommended) or the plugin data folder's `.env`, never in chat or in the page.
4. Under Rune paste the keys in **Settings › Bots › Voice Calls**. By hand, copy `bots/call/.env.example` as `.env` in the plugin data folder (`%APPDATA%\rune-opencode\plugin-data\bots` on Windows, `${XDG_DATA_HOME:-$HOME/.local/share}/rune-opencode/plugin-data/bots` on Linux) and fill in:

   Only for a standalone server run without `RUNE_CALL_DATA_DIR`: copy `bots/call/.env.example` to `bots/call/.env` instead.
   ```
   FISH_API_KEY=your_key
   FISH_AGENT_ID=your_agent_id
   ```
5. Start the server and open the page:
   ```powershell
   node bots/call/server.mjs
   ```
   On macOS/Linux the same command works from a bash/zsh terminal. Open http://127.0.0.1:8787/ in Chrome or Edge, press 📞 and allow the microphone.

   Or launch it from **Rune**: Settings › Bots, the green phone icon, or the command palette. Rune starts the server itself — stop any standalone `node bots/call/server.mjs` first so port 8787 is free (`EADDRINUSE`).
6. If it fails, open http://127.0.0.1:8787/api/check: `status: 200` means the key works, `status: 401` means the key is bad. A `409` while calling means the agent is not published; `402` means no credits; `429` means all lines are busy.

That is a complete call. Part 2 is what lets the same agent use your OpenCode bot.

## Part 2: connect your Fish agent to OpenCode (Client Tools — recommended)

Fish does not need to reach your machine. The **browser is the tool host**: Fish asks the page to run the tool over the LiveKit voice connection, the page calls the local server, and the answer goes back over that same connection. No public URL and no exposed ports — only the loopback server on 8787.

### 2.1 Add the Client Tool in Fish

1. In fish.audio › **Voice Agents**, open your agent and go to **Tools**.
2. Add a tool named **`think_with_opencode`** of type **Client Tool** (not a webhook or server tool).
3. Parameters:
   - **`question`** — `string`, **required**: what the caller wants to know or have done.
   - **`context`** — `string`, optional: one or two sentences of conversation context.
4. Keep **wait for response** enabled, so the agent speaks the tool's result.
5. Give it a description such as *"Asks OpenCode, the coding assistant, a question about the user's code, projects or files."*
6. **Publish the agent again.** New tools do not take effect until you publish.

### 2.2 Start the server and call

Use the same server as Part 1 (`FISH_API_KEY` + `FISH_AGENT_ID` in the plugin data folder's `.env` — `bots/call/.env` only standalone — then `node bots/call/server.mjs`, or launch from Rune) and call from the page. Pick your Fish agent as the voice provider; the bot you select supplies the OpenCode agent that thinks.

### 2.3 What happens on a call

1. Your microphone goes to the Fish Voice Agent, which does listening, turn-taking, interruptions and speech.
2. When the agent decides it needs code or project knowledge, it calls `think_with_opencode` with `question` (and optionally `context`).
3. Fish delivers a `client_tool.call` event over LiveKit; `public/callclient.mjs` picks it up.
4. The page posts to the local server: `POST /api/fish/think/:sid`.
5. The server runs the selected Rune bot's **real OpenCode agent** — its tools, skills, project folder and approval cards — for that call's session.
6. A short spoken summary comes back to the page and is sent to Fish as `client_tool.result`, so the agent says it out loud. The full answer appears in the call chat; it is trimmed to about 600 characters with no code so it reads well aloud.

Add this to the agent's prompt if it does not reach for the tool on its own:

> When the caller asks something about code, their projects or their files, confirm the project and the task, then use `think_with_opencode`. Say the task in one short sentence before calling it. When the result arrives, read only the summary in one or two sentences and mention that the detail is in the chat. Never read code out loud.

### 2.4 Check it works

Ask something that needs the project, e.g. "ask OpenCode what the README of this project says". A real answer with project context means the loop worked. If it does not:

| Symptom | Cause | Fix |
| --- | --- | --- |
| The agent never calls the tool, or says the call syntax out loud (`call:think_with_opencode{...}`) | Tool missing, added as a **webhook** (not a Client Tool), or the agent was not republished | Re-add it as a **Client Tool** (`question` required, `context` optional) and **Publish**. A webhook with an empty URL never answers over the voice channel |
| The call goes through but the agent says it cannot access the hardware/files, or answers generically | Older builds read the tool arguments from the wrong field (`params`) or did not resolve the real bot on Linux (database path) | Update the plugin, reload via **Settings › Extensions › Plugins › bots › Reload**, and confirm `client_tool: call` / `client_tool: result` with `ok:true` in `rune-call-diag.log` |
| "I could not do that right now" | The page could not reach the local server, or OpenCode is not available | Check http://127.0.0.1:8787/api/health (`think: true`) and the server console; set `OPENCODE_CLI` if the CLI is elsewhere |
| The bot answers but without project context | The selected bot has no project folder or agent attached | Pick the Rune bot that owns the project in the call page |

The OpenCode CLI is required for this part (default on Windows: the installed `OpenCode Rune\opencode-cli.exe` or `ai.opencode.desktop\opencode-cli.exe` under `%LOCALAPPDATA%\Programs`, then `opencode` on PATH; on Linux/macOS `opencode` on PATH; set `OPENCODE_CLI` in the plugin data folder's `.env` — or `bots/call/.env` standalone — only if it lives elsewhere). No npm install is involved.

That is the whole setup: Part 1 gives you the call, Part 2 lets the agent use the bot, and only the provider key is needed.

## Security

- The Fish key lives only in the plugin data folder's `.env` (or `bots/call/.env` standalone; already git-ignored).
- Parts 1 and 2 open no public port: the server binds to `127.0.0.1:8787` and the page talks to it locally.
- In every call the long answer stays in the call chat, summarised to ~600 characters without code before it is spoken.
