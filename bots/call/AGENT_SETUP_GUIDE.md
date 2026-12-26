# Voice Calls Setup Guide (for OpenCode Agents & Users)

> **Purpose:** This guide is written so an **OpenCode agent** (or a user directly) can configure, test, and troubleshoot **Rune-Bots Voice Calls** (`bots/call/`) step by step.
>
> **Zero-tunnel:** all four providers run their OpenCode tool (`think_with_opencode`) **as a Client Tool inside the browser**. No tunnel, no public URL and no bridge secret are needed for a working call. Only API keys.

## Paste this into an OpenCode agent

```text
Help me configure Rune-Bots Voice Calls (bots/call/) in this repo by following bots/call/AGENT_SETUP_GUIDE.md step by step.
Context: OS <Windows|Linux|macOS>; provider I want <Fish Audio|OpenAI|Grok|xAI|ElevenLabs>; calling from <inside Rune|standalone browser>.
Rules:
- Read the guide first, then ask me only for what is missing (API keys, agent IDs).
- Never print, echo, log or commit secrets: keys go in Rune Settings › Bots › Voice Calls (recommended), or by hand in `.env` inside the plugin data folder (`%APPDATA%\rune-opencode\plugin-data\bots` on Windows; `${XDG_DATA_HOME:-$HOME/.local/share}/rune-opencode/plugin-data/bots` on Linux), nowhere else. `bots/call/.env` is only for a standalone server run without `RUNE_CALL_DATA_DIR`.
- Everything runs on loopback: do not expose port 8787 publicly and do not open any other port.
- Check port 8787 before starting anything; never leave a second server.mjs running.
- Give me one exact command or URL per step, and stop and explain if a step fails.
```

**Other docs:** [Spanish version of this guide](AGENT_SETUP_GUIDE.es.md) · [Step-by-step Fish Audio walkthrough](GUIDE.md) ([Español](GUIA.md)) · [Implementation notes](IMPLEMENTATION.md)

---

## 1. Quick Overview

Rune-Bots Voice Calls lets a user talk in real time with any of their bots inside OpenCode Rune (via the `bots_call` tool, the green phone icon, or the command palette) or standalone at `http://127.0.0.1:8787/`.

**Supported voice providers — none of them needs a tunnel:**
| Provider | Env vars required | Best for |
| --- | --- | --- |
| **OpenAI** (Realtime & GPT-Live) | `OPENAI_API_KEY` | Simplest setup; WebRTC + native `think_with_opencode` tool |
| **Grok / xAI** | `XAI_API_KEY` | Fast WebSocket voice agent; 5 built-in xAI voices |
| **ElevenLabs** (Agents) | `ELEVENLABS_API_KEY` + `ELEVENLABS_AGENT_ID` | High-quality multilingual voices |
| **Fish Audio** (default) | `FISH_API_KEY` + `FISH_AGENT_ID` | Custom voice cloning & Fish Voice Agents |

---

## 2. How the Zero-Tunnel Path Works (Client Tools)

The browser **is** the tool host: the voice provider asks the page to run `think_with_opencode`, the page posts to the local server, and the answer goes back to the provider over the same real-time channel. Nothing listens on a public port.

| Provider | Where `think_with_opencode` runs | Local route the page calls | Env vars |
| --- | --- | --- | --- |
| **OpenAI** (Realtime & GPT-Live) | `public/openai-provider.mjs` (tool call → local fetch) | `POST /api/openai/think/:sid` | `OPENAI_API_KEY` |
| **Grok / xAI** | `public/grok-provider.mjs` (tool call → local fetch) | `POST /api/grok/think/:sid` | `XAI_API_KEY` |
| **ElevenLabs Agents** | `public/elevenlabs-provider.mjs` → WebRTC SDK `clientTools: { think_with_opencode }` | `POST /api/elevenlabs/think/:sid` | `ELEVENLABS_API_KEY` + `ELEVENLABS_AGENT_ID` |
| **Fish Audio** (Fish Agent with Client Tool) | `public/callclient.mjs` over LiveKit (`client_tool.call` → `client_tool.result`) | `POST /api/fish/think/:sid` | `FISH_API_KEY` + `FISH_AGENT_ID` |

---

## 3. Prerequisites Check (Agent Step 1)

Before configuring, an OpenCode agent should verify:

1. **Node.js 20+** (Node **22+** recommended: `lib/runebots.mjs` reads the bot list through `node:sqlite`, and falls back to reading `bot-*.md` frontmatter on older Node):
   ```powershell
   node -v
   ```
2. **No external `npm install` needed:** `bots/call/` uses zero npm packages on the server (only `node:*` builtins). The browser UI loads `livekit-client@2.26.2` and `@elevenlabs/client@0.16.0` from its own `public/vendor/` copies (pinned versions with integrity hashes in `public/vendor/README.md`); no CDN is used.
3. **OpenCode CLI** (needed for `think_with_opencode`):
   - Default on Windows: the bundled `opencode-cli.exe`, probed in this order: `%LOCALAPPDATA%\Programs\OpenCode Rune\opencode-cli.exe`, `%LOCALAPPDATA%\Programs\ai.opencode.desktop\opencode-cli.exe`, `%LOCALAPPDATA%\Programs\ai.opencode.desktop\resources\opencode-cli.exe`; if none exists, `opencode` on PATH
   - Default on Linux/macOS: `opencode` on PATH. Set `OPENCODE_CLI=/path/to/opencode` in the plugin data folder's `.env` (standalone: `bots/call/.env`) only if it is not on PATH.
4. **Nothing else.** No tunnel binary and no extra port.

---

## 4. Configure keys and `.env` (Agent Step 2)

Under Rune the recommended way is **Settings › Bots › Voice Calls**, which writes `.env` in the plugin data folder and applies keys in-process. By hand, edit `.env` in the plugin data folder (never commit it; use `bots/call/.env.example` as the template):

- Windows: `%APPDATA%\rune-opencode\plugin-data\bots\.env`
- Linux: `${XDG_DATA_HOME:-$HOME/.local/share}/rune-opencode/plugin-data/bots/.env`

Once that data folder's `.env` exists, `bots/call/.env` is ignored; in a package install `bots/call/` is replaced on every update. Use `bots/call/.env` only when `server.mjs` is run standalone without `RUNE_CALL_DATA_DIR` (see the standalone notes in `README.md`).

1. Ask the user which provider(s) they want to use and fill **only** the relevant keys, in Settings or in the data folder's `.env`:

### Option A: OpenAI Realtime / GPT-Live (Recommended for simplest setup)
```env
OPENAI_API_KEY=sk-...
```
No agent ID and nothing else are required.

### Option B: Grok / xAI Voice
```env
XAI_API_KEY=xai-...
```
Nothing else required.

### Option C: ElevenLabs Agents
```env
ELEVENLABS_API_KEY=xi-...
ELEVENLABS_AGENT_ID=agent_...
```
`ELEVENLABS_API_KEY` and `ELEVENLABS_AGENT_ID` are required together; otherwise ElevenLabs stays disabled.

Then, in the **ElevenLabs dashboard** for that agent:
1. Add a tool named **`think_with_opencode`** of type **Client Tool** (not a webhook / server tool).
2. Parameters: **`question`** — required, `string`; **`context`** — optional, `string`.
3. Keep **wait for response** enabled (`true`), so the agent speaks the tool's result.
4. Save. `public/elevenlabs-provider.mjs` registers the matching `clientTools` entry when the WebRTC session starts, so the page answers it locally via `POST /api/elevenlabs/think/:sid`.

### Option D: Fish Audio
1. In [fish.audio](https://fish.audio) › **Voice Agents**, create/open an agent and click **Publish** (unpublished agents fail with HTTP `409`).
2. Copy the **Agent ID** (from the URL or the **Deploy** tab) and create an **API Key** under **API Keys**.
3. Set in the plugin data folder's `.env` (standalone: `bots/call/.env`):
   ```env
   FISH_API_KEY=...
   FISH_AGENT_ID=...
   ```
4. Add `think_with_opencode` to the agent in the Fish dashboard as a **Client Tool**:
   - Parameters: **`question`** — required, `string`; **`context`** — optional, `string`.
   - Publish the agent again so the tool ships with it.
   - At call time `public/callclient.mjs` receives the `client_tool.call` event over LiveKit, runs it locally (`POST /api/fish/think/:sid`) and replies with a `client_tool.result` message. No webhook, no tunnel.

### Optional keys (rarely needed)
| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8787` | Call page + API port (loopback only) |
| `OPENCODE_CLI` | bundled exe on Windows; `opencode` on PATH on Linux/macOS | OpenCode CLI binary |
| `OPENCODE_SERVE_PORT` | `4578` | Private `opencode serve` that answers `think_with_opencode` |
| `FISH_API_BASE` / `OPENAI_API_BASE` / `ELEVENLABS_API_BASE` / `XAI_API_BASE` | provider defaults | Point a provider at a proxy or a test server |

### Running `agents.mjs` and `elevenlabs-agent.mjs` by hand

These helper scripts read the plugin data folder only when `RUNE_CALL_DATA_DIR` is set for that command; without it they read `bots/call/.env` (standalone):

Windows PowerShell:
```powershell
$env:RUNE_CALL_DATA_DIR = "$env:APPDATA\rune-opencode\plugin-data\bots"
node bots/call/agents.mjs use Nyx
node bots/call/elevenlabs-agent.mjs update <agent_id> https://your-tunnel.example
```

Linux:
```sh
RUNE_CALL_DATA_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/rune-opencode/plugin-data/bots" node bots/call/agents.mjs use Nyx
RUNE_CALL_DATA_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/rune-opencode/plugin-data/bots" node bots/call/elevenlabs-agent.mjs update <agent_id> https://your-tunnel.example
```

---

## 5. Verify & Test (Agent Step 3)

1. Run the unit tests (no API keys required):
   ```powershell
   node --test bots/call/test/*.test.mjs
   ```
2. Start the standalone server to verify configuration:
   ```powershell
   node bots/call/server.mjs
   ```
3. Check `http://127.0.0.1:8787/api/health` (server is up) and `http://127.0.0.1:8787/api/providers` (which providers have credentials):
   - `/api/health` answers `{ok, think, ends, closes, ...}`; `think` tells you whether the local OpenCode side is ready.
   - `/api/providers` answers one boolean per provider.
   - `/api/check` always answers HTTP `200` with `{"status": <provider status>, "ok": <bool>}`. A `status` of `200` means the Fish key works; `401` means the key is invalid.
   - Per-provider checks: `/api/test/fish`, `/api/test/openai`, `/api/test/grok`, `/api/test/elevenlabs` (all `GET`, all HTTP `200` with `{ok, detail}`).
4. Open `http://127.0.0.1:8787/` in Chrome/Edge (or start a call inside OpenCode Rune via **Settings › Bots**, the green phone icon, or the command palette), allow microphone access, and test a call. Ask something about code and confirm the bot answers with real project context — that proves the local `think_with_opencode` route is working.
   - **Important:** If you tested standalone with `node bots/call/server.mjs`, stop it before launching calls from inside OpenCode Rune so port `8787` does not conflict (`EADDRINUSE`).

---

## 6. Ports & Runtime Files Reference

| Item | Default / Location | Notes |
| --- | --- | --- |
| Call UI & API | `127.0.0.1:8787` (`PORT`) | Loopback only; never expose publicly. The only port a normal setup uses |
| Private `opencode serve` | `127.0.0.1:4578` (`OPENCODE_SERVE_PORT`) | Serves `think_with_opencode`; random password printed at boot |
| Per-bot settings | plugin data folder `plugin-data/bots/callsettings.json` | Managed from the call UI / Rune; standalone without `RUNE_CALL_DATA_DIR`: `bots/call/callsettings.json` |

---

## 7. Troubleshooting

| Symptom / Code | Cause | Fix |
| --- | --- | --- |
| `/api/check` reports `status: 401` | Bad or missing Fish API key | Re-check the plugin data folder's `.env` or Settings › Voice Calls |
| `402` | Provider account out of credits | Add credits (Fish ASR/TTS pauses 10 min after `402`) |
| `409` on Fish call | Fish agent is not published | Open Fish › Voice Agents › click **Publish** |
| `429` | Concurrent line limit / rate limit | Wait and retry |
| `403 forbidden` on a `POST` | Request sent without the `x-rune-call: 1` header | Send that header (the web UI does it; only needed for manual checks) |
| `403` for any request | `Host` is not `127.0.0.1` or `localhost` | Use `http://127.0.0.1:8787/`, not a LAN IP |
| `EADDRINUSE` on `8787` | Standalone `server.mjs` still running | Stop the standalone Node process before calling from Rune |
| Mic not working in Rune pane | Embedded browser blocked `getUserMedia` | Use the system browser fallback (Chrome/Edge) |
| `opencode` CLI not found | Custom install location | Set `OPENCODE_CLI` in the plugin data folder's `.env` (standalone: `bots/call/.env`) |
| Bot never uses `think_with_opencode` (ElevenLabs) | Tool missing in the dashboard or added as a server/webhook tool | Re-add it as a **Client Tool** with `question` required and `context` optional, wait for response = true |
| Bot never uses `think_with_opencode` (Fish Agent) | Tool missing, not published, or added as a webhook | Add it as a **Client Tool** (`question` required, `context` optional), then **Publish** the agent |
| Tool runs but the answer is "I could not do that right now" | Local server unreachable from the page, or no OpenCode CLI | Check `/api/health` (`think`), `OPENCODE_CLI`, and the server console |
