// node bots/call/test/ocserve-lazy.test.mjs — no OpenCode needed: start() is a fake.
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, writeFileSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { lazyOpenCode, reapOrphan } from '../lib/ocserve.mjs';

const dir = mkdtempSync(path.join(tmpdir(), 'oc-lazy-'));
const pidFile = path.join(dir, 'pid.json');
let clock = 0, starts = 0, stops = 0;
writeFileSync(pidFile, '{}', { mode: 0o644 }); // left over from an earlier run, readable by others
const start = async () => { starts += 1; return { pid: 4242, base: 'http://127.0.0.1:1', password: 'pw', stop: () => { stops += 1; }, generate: async (m, p) => `${m}:${p}`, run: async () => 'ran', createSession: async () => 's', recentMessages: async () => [] }; };
const oc = lazyOpenCode({ start, idleMs: 1000, pidFile, now: () => clock, every: 1e9 });

assert.equal(starts, 0, 'nothing starts before it is used');
assert.equal(await oc.generate('m', 'p'), 'm:p');
await Promise.all([oc.run(), oc.run()]);
assert.equal(starts, 1, 'one process for every use');
assert.deepEqual(JSON.parse(readFileSync(pidFile, 'utf8')), { pid: 4242, base: 'http://127.0.0.1:1', password: 'pw' });
if (process.platform !== 'win32') assert.equal(statSync(pidFile).mode & 0o777, 0o600, 'only the owner can read the password');
await oc.stop();
assert.equal(stops, 1); assert.ok(!existsSync(pidFile), 'pid file removed on a clean stop');
await oc.generate('m', 'p');
assert.equal(starts, 2, 'used again after a stop: started again');
await oc.close();

// reapOrphan: kills only the process that answers with its noted password.
const killed = [];
writeFileSync(pidFile, JSON.stringify({ pid: 7, base: 'http://x', password: 'pw' }));
assert.equal(await reapOrphan(pidFile, { kill: (p) => killed.push(p), fetchImpl: async () => ({ ok: true }) }), true);
assert.deepEqual(killed, [7]); assert.ok(!existsSync(pidFile));
writeFileSync(pidFile, JSON.stringify({ pid: 8, base: 'http://x', password: 'pw' }));
assert.equal(await reapOrphan(pidFile, { kill: (p) => killed.push(p), fetchImpl: async () => ({ ok: false, status: 401 }) }), false, 'wrong password: not ours');
writeFileSync(pidFile, JSON.stringify({ pid: 9, base: 'http://x', password: 'pw' }));
assert.equal(await reapOrphan(pidFile, { kill: (p) => killed.push(p), fetchImpl: async () => { throw new Error('ECONNREFUSED'); } }), false, 'nothing answers');
assert.deepEqual(killed, [7]);
assert.equal(await reapOrphan(path.join(dir, 'none.json')), false, 'no pid file');
console.log('ocserve-lazy ok');
