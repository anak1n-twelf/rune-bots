# rune-call web (standalone, ready to integrate into rune-bots)

Voice calls with a real Rune bot, from the browser or from inside Rune.

## Where keys and call data live

- **Under Rune (recommended):** save provider keys in **Settings › Bots › Voice Calls**. The server writes
  `.env`, `callsettings.json`, `projects.json` and `jobs.json` in the plugin data folder and applies changes
  in-process. No key is ever sent to the page.
  - Windows: `%APPDATA%\rune-opencode\plugin-data\bots`
  - Linux: `${XDG_DATA_HOME:-$HOME/.local/share}/rune-opencode/plugin-data/bots`
- **By hand under Rune:** create or edit `.env` in that plugin data folder (see `.env.example` and the table
  below). Once the data folder's `.env` exists, a `bots/call/.env` is ignored. In a package install
  (`opencode plugin add`), `bots/call/` is replaced on every update, so never keep keys there.
- **Standalone server only:** when `server.mjs` runs by hand without `RUNE_CALL_DATA_DIR`, copy
  `bots/call/.env.example` to `bots/call/.env`, fill it, then run `node bots/call/server.mjs` and open
  http://127.0.0.1:8787/ in Chrome or Edge, press the call button and allow the microphone.

Tests (no keys needed): `node --test bots/call/test/*.test.mjs`.

## Running the helper scripts by hand

`agents.mjs` and `elevenlabs-agent.mjs` read the plugin data folder only when `RUNE_CALL_DATA_DIR` is set for
that command; without it they read `bots/call/.env` (standalone).

Windows PowerShell:

```powershell
$env:RUNE_CALL_DATA_DIR = "$env:APPDATA\rune-opencode\plugin-data\bots"
node bots/call/agents.mjs use Nyx
node bots/call/elevenlabs-agent.mjs create https://your-tunnel.example
```

Linux:

```sh
RUNE_CALL_DATA_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/rune-opencode/plugin-data/bots" node bots/call/agents.mjs use Nyx
RUNE_CALL_DATA_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/rune-opencode/plugin-data/bots" node bots/call/elevenlabs-agent.mjs create https://your-tunnel.example
```

## Voice providers

| Provider | Env vars | Tunnel needed? | Notes |
| --- | --- | --- | --- |
| **Fish Audio** (default) | `FISH_API_KEY` + `FISH_AGENT_ID` | No — Client Tools | Fish Voice Agents: voice cloning, own turn-taking; `client_tool.call` over LiveKit |
| **OpenAI** (Realtime & GPT-Live) | `OPENAI_API_KEY` | No — Client Tools | WebRTC; native `think_with_opencode` / `end_call` tools |
| **ElevenLabs** (Agents) | `ELEVENLABS_API_KEY` + `ELEVENLABS_AGENT_ID` | No — Client Tools | High-quality multilingual voices; `clientTools.think_with_opencode` on the WebRTC session |
| **Grok / xAI** | `XAI_API_KEY` | No — Client Tools | WebSocket voice agent, 5 built-in xAI voices |

All four are **zero-tunnel**: the browser is the tool host. The provider asks the page to run `think_with_opencode`
over its own real-time channel, the page posts to the loopback server and the answer goes back the same way. No
public URL and no exposed port — only the provider key.

The page asks `/api/providers` which providers are configured and hides the rest. Whatever the voice provider, the bot can think with its own OpenCode model: `think_with_opencode` runs the bot's real agent and posts the long answer in the call chat.

`/api/test/{fish,openai,elevenlabs,grok}` answers whether one provider is usable without placing a call.

## Files

- `server.mjs`: loopback page + API (key never reaches the page; `Host` + `x-rune-call: 1` checks).
- `lib/`: `fish`, `openai`, `elevenlabs` and `grok` adapters, `think` (the bot's brain), `ocserve` (private `opencode serve`), `runebots`, `persona`, `settings`, `config` and `migrate` (one-time copy of old call data).
- `public/`: `app.mjs` plus one client per provider (`callclient.mjs` for Fish over LiveKit, `openai-provider.mjs`, `elevenlabs-provider.mjs`, `grok-provider.mjs`), the avatar renderer, the spectrum and the narrow phone UI.
- `bots.json`: one entry per bot `{id,name,emoji,agentId?}`; a missing `agentId` falls back to `FISH_AGENT_ID`.
- `agents.mjs` (Fish CLI: `use`, `publish`, `clone`) and `elevenlabs-agent.mjs` (create or update the ElevenLabs agent); set `RUNE_CALL_DATA_DIR` as shown above to use the Rune plugin data folder.
- `.env.example`: template for the data folder's `.env` (or a standalone `bots/call/.env`).

Ports: `8787` page + API (loopback only, never expose) and `4578` for the private `opencode serve`.

## Docs

- [Agent Setup Guide](AGENT_SETUP_GUIDE.md) · [Guía de configuración (Español)](AGENT_SETUP_GUIDE.es.md)
- [Fish Audio step by step (English)](GUIDE.md) · [Guía paso a paso de Fish Audio (Español)](GUIA.md)
- [Implementation notes](IMPLEMENTATION.md) · [Phone UI design](DESIGN.md)

Integration into rune-bots: `plugin.js` spawns `server.mjs` (Process.Spawn) on a free port, passes the two ports,
the bridge token when present and `RUNE_CALL_DATA_DIR` from `App:PluginDataDir()`. Provider keys stay in that
data folder's `.env` (standalone without `RUNE_CALL_DATA_DIR`: `bots/call/.env`) and the server loads them itself.
Bot records replace `bots.json`, and the page opens in Rune's browser pane with the system browser as fallback.
