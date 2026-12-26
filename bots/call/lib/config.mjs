import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import './childenv.mjs'; // it notes which keys the system already had, before the .env values join them
// RUNE_CALL_ENV_FILE lets the tests point at a temp file so the real .env is never touched.
// dataDir is where the user's files live (RUNE_CALL_DATA_DIR from the plugin, or the call folder standalone);
// appDir is the read-only plugin folder that ships bots.json.
export const envPath = (dir) => process.env.RUNE_CALL_ENV_FILE || path.join(dir, '.env');
export function loadConfig(dataDir, appDir = dataDir) {
  const envFile = envPath(dataDir);
  if (existsSync(envFile)) for (const l of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  const botsFile = path.join(appDir, 'bots.json');
  const bots = existsSync(botsFile) ? JSON.parse(readFileSync(botsFile, 'utf8')) : [];
  return {
    key: process.env.FISH_API_KEY, defaultAgent: process.env.FISH_AGENT_ID,
    port: Number(process.env.PORT || 8787), api: process.env.FISH_API_BASE || 'https://api.fish.audio',
    bots: bots.length ? bots : [{ id: 'default', name: 'Agent', emoji: '📞' }],
  };
}
