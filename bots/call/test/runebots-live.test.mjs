// node test/runebots-live.test.mjs  (the app's bots reach the server without reading Rune's database)
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setRuneBots, loadRuneBots, runeBotRuntime } from '../lib/runebots.mjs';

const dir = mkdtempSync(path.join(tmpdir(), 'rune-call-bots-live-'));
const saved = { USERPROFILE: process.env.USERPROFILE, HOME: process.env.HOME, RUNE_OPENCODE_DIR: process.env.RUNE_OPENCODE_DIR };
try {
  // An agents folder with one old bot: the database path would find it; the app's live list must win.
  const agents = path.join(dir, '.config', 'opencode', 'agents');
  mkdirSync(agents, { recursive: true });
  writeFileSync(path.join(agents, 'bot-old.md'), '---\ndescription: Old fallback\ncolor: "#111111"\n---\n');
  process.env.USERPROFILE = dir; process.env.HOME = dir; process.env.RUNE_OPENCODE_DIR = path.join(dir, 'opencode-data');

  const raw = {
    b1: {
      id: 'b1', name: 'Nyx', description: 'Coordinator', avatarId: 'cat', material: 'fuzzy', color: '#2b2b33', model: 'opencode-go/hy4-flash',
      pinned: true, directory: '/srv/bots/b1', sessionId: 'ses_1', permission: 'full', instructions: 'SECRET INSTRUCTIONS', memories: [{ text: 'private' }],
    },
  };
  setRuneBots(raw);
  const listed = loadRuneBots();
  assert.equal(listed.length, 1);
  assert.deepEqual(Object.keys(listed[0]).sort(), ['avatarId', 'color', 'description', 'id', 'material', 'model', 'name', 'pinned'], 'only the page whitelist');
  assert.ok(!JSON.stringify(listed).includes('SECRET INSTRUCTIONS') && !JSON.stringify(listed).includes('/srv/bots/b1') && !JSON.stringify(listed).includes('ses_1'), 'no instructions, directory or session id reaches the page');
  assert.deepEqual(runeBotRuntime('b1'), { agent: 'b1', directory: '/srv/bots/b1', permission: 'full', sessionId: 'ses_1' });
  assert.equal(runeBotRuntime('missing'), null);

  // Settings that only touch memory do not change the page list.
  setRuneBots({ b1: { ...raw.b1, memories: [] } });
  assert.equal(loadRuneBots()[0].name, 'Nyx');

  // A store with no bots returns none, not an old agent found on disk.
  setRuneBots({});
  assert.deepEqual(loadRuneBots(), [], 'empty live list is authoritative');
  assert.equal(runeBotRuntime('b1'), null);
  setRuneBots(null);
  const fallback = loadRuneBots({ fresh: true });
  assert.equal(fallback.length, 1, 'without the app (started by hand) the disk fallback still works');
  assert.equal(fallback[0].id, 'bot-old');
} finally {
  for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  setRuneBots(null);
  rmSync(dir, { recursive: true, force: true });
}
console.log('OK runebots live: app-sent bots (even empty) bypass the database, whitelist and runtime keep their split fields');
