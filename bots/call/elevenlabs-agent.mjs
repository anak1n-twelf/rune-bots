// Create or update the ElevenLabs agent that every Rune bot call uses (persona/voice travel as per-session overrides).
//   node elevenlabs-agent.mjs create <public-tunnel-url> [llm]
//   node elevenlabs-agent.mjs update <agent_id> <public-tunnel-url> [llm]
// Needs ELEVENLABS_API_KEY and BRIDGE_TOOL_TOKEN in the data folder's .env. Prints the agent id: put it in that .env
// as ELEVENLABS_AGENT_ID. Under Rune the data folder is %APPDATA%\rune-opencode\plugin-data\bots (Windows) or
// ${XDG_DATA_HOME:-$HOME/.local/share}/rune-opencode/plugin-data/bots (Linux); set RUNE_CALL_DATA_DIR for this command:
//   Windows PowerShell: $env:RUNE_CALL_DATA_DIR = "$env:APPDATA\rune-opencode\plugin-data\bots"; node bots/call/elevenlabs-agent.mjs create <url>
//   Linux: RUNE_CALL_DATA_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/rune-opencode/plugin-data/bots" node bots/call/elevenlabs-agent.mjs create <url>
// Without RUNE_CALL_DATA_DIR it reads bots/call/.env (standalone server without a data folder).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './lib/config.mjs';
import { elevenClient, agentBody } from './lib/elevenlabs.mjs';
const dir = path.dirname(fileURLToPath(import.meta.url));
loadConfig(process.env.RUNE_CALL_DATA_DIR || dir, dir);
const [cmd, ...rest] = process.argv.slice(2);
const key = process.env.ELEVENLABS_API_KEY, token = process.env.BRIDGE_TOOL_TOKEN;
if (!key || !token || !['create', 'update'].includes(cmd)) { console.error('usage: create <tunnel-url> [llm] | update <agent_id> <tunnel-url> [llm]; needs ELEVENLABS_API_KEY and BRIDGE_TOOL_TOKEN in the data folder .env; set RUNE_CALL_DATA_DIR for Rune'); process.exit(1); }
const id = cmd === 'update' ? rest.shift() : null;
const [tunnel, llm] = rest;
if (!/^https:\/\/[^/\s]+$/.test(tunnel || '')) { console.error('tunnel url must look like https://xxx.trycloudflare.com'); process.exit(1); }
const el = elevenClient({ key });
const body = agentBody({ toolUrl: `${tunnel}/fish/tools/think_with_opencode`, toolToken: token, ...(llm ? { llm } : {}) });
const r = cmd === 'create' ? await el.createAgent(body) : await el.updateAgent(id, body);
console.log(r.ok ? `ok agent_id=${r.agentId || id}` : `failed ${r.status}: ${r.error}`);
process.exit(r.ok ? 0 : 1);
