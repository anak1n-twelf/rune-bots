// Create or update the ElevenLabs agent that every Rune bot call uses (persona/voice travel as per-session overrides).
//   node elevenlabs-agent.mjs create <public-tunnel-url> [llm]
//   node elevenlabs-agent.mjs update <agent_id> <public-tunnel-url> [llm]
// Needs ELEVENLABS_API_KEY and BRIDGE_TOOL_TOKEN in .env. Prints the agent id: put it in .env as ELEVENLABS_AGENT_ID.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './lib/config.mjs';
import { elevenClient, agentBody } from './lib/elevenlabs.mjs';
const dir = path.dirname(fileURLToPath(import.meta.url));
loadConfig(process.env.RUNE_CALL_DATA_DIR || dir, dir);
const [cmd, ...rest] = process.argv.slice(2);
const key = process.env.ELEVENLABS_API_KEY, token = process.env.BRIDGE_TOOL_TOKEN;
if (!key || !token || !['create', 'update'].includes(cmd)) { console.error('usage: create <tunnel-url> [llm] | update <agent_id> <tunnel-url> [llm]; needs ELEVENLABS_API_KEY and BRIDGE_TOOL_TOKEN in .env'); process.exit(1); }
const id = cmd === 'update' ? rest.shift() : null;
const [tunnel, llm] = rest;
if (!/^https:\/\/[^/\s]+$/.test(tunnel || '')) { console.error('tunnel url must look like https://xxx.trycloudflare.com'); process.exit(1); }
const el = elevenClient({ key });
const body = agentBody({ toolUrl: `${tunnel}/fish/tools/think_with_opencode`, toolToken: token, ...(llm ? { llm } : {}) });
const r = cmd === 'create' ? await el.createAgent(body) : await el.updateAgent(id, body);
console.log(r.ok ? `ok agent_id=${r.agentId || id}` : `failed ${r.status}: ${r.error}`);
process.exit(r.ok ? 0 : 1);
