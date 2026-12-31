// node test/runforms.test.mjs  (a fake OpenCode on loopback: forms are cancelled, failed steps are failures; settings on disk)
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { api } from '../lib/ocserve.mjs';
import { saveSettings } from '../lib/settings.mjs';

async function runWith({ last, forms }) {
  const seen = { cancelled: [], replied: 0 }; let prompted = false; const waits = [];
  const server = http.createServer((req, res) => {
    const send = (v) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); };
    const p = req.url.split('?')[0];
    if (p.endsWith('/prompt')) { prompted = true; return send({}); }
    if (p.endsWith('/reply')) { seen.replied += 1; return send({}); }
    if (p.endsWith('/wait')) { if (!prompted || forms.some((f) => f.fresh)) { waits.push(() => send({})); return; } return send({}); }
    if (req.method === 'DELETE') {
      const id = p.split('/').pop(); seen.cancelled.push(id);
      forms.splice(forms.findIndex((f) => f.id === id), 1);
      for (const go of waits.splice(0)) go();
      return send({});
    }
    if (p.endsWith('/form')) return send({ data: forms.filter((f) => prompted || !f.fresh).map(({ fresh, ...f }) => f) });
    if (p.endsWith('/permission')) return send({ data: [] });
    if (p.endsWith('/message')) return send({ data: prompted ? [last] : [] });
    send({});
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const told = [];
  const opencode = api('http://127.0.0.1:' + server.address().port, 'pw', { kill() {} }, 'chat');
  try {
    const text = await opencode.run({ model: 'a/b', text: 'q', sessionId: 'ses', pollMs: 5, signal: AbortSignal.timeout(5000), onForm: (f) => told.push(f.title) });
    return { text, told, ...seen };
  } finally { server.closeAllConnections(); server.close(); }
}
const reply = (text, extra = {}) => ({ id: 'm1', time: { completed: 1 }, content: [{ type: 'text', text }], ...extra });

const out = await runWith({
  last: reply('done'),
  forms: [{ id: 'old', title: 'Open in the chat', state: { status: 'pending' } }, { id: 'new', title: 'Trash 3 threads', state: { status: 'pending' }, fresh: true }],
});
assert.equal(out.text, 'done');
assert.deepEqual(out.cancelled, ['new'], 'the run no longer hangs, and a form that was already open in the chat is left alone');
assert.deepEqual(out.told, ['Trash 3 threads']);
assert.equal(out.replied, 0, 'a form is never answered');

await assert.rejects(() => runWith({ last: reply('half', { error: { type: 'provider', message: 'no credit' } }), forms: [] }), /no credit/);

// settings: a read that fails must not become an empty file
const dir = mkdtempSync(path.join(tmpdir(), 'rune-call-'));
try {
  const file = path.join(dir, 's.json');
  writeFileSync(file, '{broken');
  saveSettings(file, { bots: { b: { instructions: 'x' } } }, []);
  assert.equal(readFileSync(file + '.corrupt', 'utf8'), '{broken', 'an unreadable file is kept aside, not erased');
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).bots.b.instructions, 'x');
  const blocked = path.join(dir, 'folder'); mkdirSync(blocked);
  assert.throws(() => saveSettings(blocked, { bots: { b: { instructions: 'x' } } }, []), 'a file that cannot be read now is not overwritten');
  assert.equal(existsSync(blocked + '.corrupt'), false);
} finally { rmSync(dir, { recursive: true, force: true }); }
console.log('OK runforms');
