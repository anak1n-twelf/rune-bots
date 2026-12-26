// The environment for every program this server starts. The data folder's .env (standalone: call/.env) is loaded into process.env, so a plain spawn would
// hand the provider keys and the bridge token to an agent that can run `env` on request from a web page it read.
const SERVER_ONLY = ['FISH_API_KEY', 'ELEVENLABS_API_KEY', 'BRIDGE_TOOL_TOKEN'];
// OpenCode itself can log in with these. A value the user set for the whole system still reaches it, exactly as it
// reaches every other program; one that came from the data folder's .env (standalone: call/.env) or from Settings never does.
const SHARED = ['OPENAI_API_KEY', 'XAI_API_KEY'];
export const SECRET_NAMES = Object.freeze([...SERVER_ONLY, ...SHARED]);
// Read when this module loads, before loadConfig() adds the .env values.
const inherited = Object.fromEntries(SHARED.filter((name) => process.env[name]).map((name) => [name, process.env[name]]));

export function childEnv(extra = {}, { env = process.env, system = inherited } = {}) {
  const out = { ...env };
  for (const name of Object.keys(out)) if (SECRET_NAMES.includes(name.toUpperCase())) delete out[name]; // Windows names ignore case
  return { ...out, ...system, ...extra };
}
