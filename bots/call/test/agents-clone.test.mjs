// node test/agents-clone.test.mjs — `agents.mjs clone` adds each cloned bot to bots.json with its own id.
// The CLI is copied to a scratch folder and pointed at a fake Fish API on loopback: no real key, no real bots.json.
import http from 'node:http';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, cpSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const engineDir = path.resolve(here, '..');
const scratch = path.join(path.resolve(here, '..', '..', '..'), '_scratch-local');
mkdirSync(scratch, { recursive: true });
const dir = mkdtempSync(path.join(scratch, 'agents-clone-'));

let created = 0;
const fake = http.createServer((req, res) => {
  res.setHeader('content-type', 'application/json');
  if (req.method === 'GET' && req.url === '/v1/agent/agents') return res.end(JSON.stringify({ items: [{ name: 'Nyx', agent_id: 'fa1' }] }));
  if (req.method === 'GET' && req.url === '/v1/agent/agents/fa1/config') return res.end(JSON.stringify({ prompt: { system_prompt: 'x' }, voice: { voice_id: 'v1' } }));
  if (req.method === 'POST' && req.url === '/v1/agent/agents') { created += 1; return res.end(JSON.stringify({ agent_id: 'fa' + (10 + created) })); }
  res.statusCode = 404; res.end('{}');
});
await new Promise((r) => fake.listen(0, '127.0.0.1', r));

try {
  cpSync(path.join(engineDir, 'agents.mjs'), path.join(dir, 'agents.mjs'));
  cpSync(path.join(engineDir, 'lib'), path.join(dir, 'lib'), { recursive: true });
  writeFileSync(path.join(dir, 'bots.json'), JSON.stringify([{ id: 'default', name: 'Agent', emoji: 'x' }]));

  const env = { ...process.env, FISH_API_KEY: 'test-key', FISH_API_BASE: 'http://127.0.0.1:' + fake.address().port };
  delete env.RUNE_CALL_ENV_FILE; // agents.mjs reads the .env beside the copy (absent on purpose)
  const clone = (newName) => new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [path.join(dir, 'agents.mjs'), 'clone', 'Nyx', newName], { env });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error('agents.mjs clone ' + newName + ' exited ' + code + ': ' + out))));
  });

  await clone('Echo Uno');
  await clone('Echo Dos');
  await clone('Echo Uno'); // same name again: still a fresh id

  const bots = JSON.parse(readFileSync(path.join(dir, 'bots.json'), 'utf8'));
  const ids = bots.map((b) => b.id);
  assert.equal(new Set(ids).size, ids.length, 'every cloned bot gets its own id: ' + ids.join(','));
  assert.deepEqual(ids.slice(1), ['echo-uno', 'echo-dos', 'echo-uno-2'], 'ids are slugs of the new name, uniquified');
  assert.ok(bots.slice(1).every((b) => b.customLlm === true && /^fa\d+$/.test(b.agentId)), 'clones keep their Fish agent id');
} finally {
  fake.close();
  rmSync(dir, { recursive: true, force: true });
}
console.log('agents-clone ok');
