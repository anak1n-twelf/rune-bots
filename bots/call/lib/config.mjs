import { readFileSync, existsSync, copyFileSync, mkdirSync, statSync } from 'node:fs';
import path from 'node:path';
import './childenv.mjs'; // it notes which keys the system already had, before the .env values join them
// The data folder (BOTS_CALL_DATA_DIR, passed by call/plugin.js from App.PluginDataDir) keeps the keys and settings
// outside the plugin folder, so updating the plugin does not lose them. Without it the old folder is used.
export const dataDir = (dir) => {
  const value = typeof process.env.BOTS_CALL_DATA_DIR === 'string' ? process.env.BOTS_CALL_DATA_DIR.trim() : '';
  return value !== '' ? value : dir;
};
// One-time copy of the files older builds kept inside the plugin folder: only when the new copy is missing.
export function migrateData(dir) {
  const target = dataDir(dir);
  if (!target || path.resolve(target) === path.resolve(dir)) return;
  try { mkdirSync(target, { recursive: true }); } catch {}
  for (const name of ['.env', 'callsettings.json', 'jobs.json']) {
    const from = path.join(dir, name), to = path.join(target, name);
    try {
      if (!existsSync(to) && existsSync(from) && statSync(from).isFile()) copyFileSync(from, to);
    } catch {}
  }
}
// RUNE_CALL_ENV_FILE lets the tests point at a temp file so the real .env is never touched.
export const envPath = (dir) => process.env.RUNE_CALL_ENV_FILE || path.join(dataDir(dir), '.env');
export function loadConfig(dir) {
  migrateData(dir);
  const envFile = envPath(dir);
  if (existsSync(envFile)) for (const l of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  const botsFile = path.join(dir, 'bots.json');
  const bots = existsSync(botsFile) ? JSON.parse(readFileSync(botsFile, 'utf8')) : [];
  return {
    key: process.env.FISH_API_KEY, defaultAgent: process.env.FISH_AGENT_ID,
    port: Number(process.env.PORT || 8787), api: process.env.FISH_API_BASE || 'https://api.fish.audio',
    bots: bots.length ? bots : [{ id: 'default', name: 'Agent', emoji: 'dY"z' }],
  };
}
