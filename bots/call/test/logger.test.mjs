// node test/logger.test.mjs  (the diagnostic log restarts instead of growing forever)
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createLogger } from '../lib/log.mjs';

const dir = mkdtempSync(path.join(tmpdir(), 'rune-call-log-'));
try {
  const file = path.join(dir, 'server.log');
  const log = createLogger(file, 1000);
  log('first line');
  log('second line');
  assert.equal(readFileSync(file, 'utf8').trim().split('\n').length, 2, 'lines are appended');
  writeFileSync(file, 'x'.repeat(1500));
  log('after the cap');
  const text = readFileSync(file, 'utf8');
  assert.ok(statSync(file).size < 200, 'the log starts over once it passes the cap: ' + statSync(file).size);
  assert.equal(text.trim().split('\n').length, 1);
  assert.ok(text.endsWith('after the cap\n'));
  const broken = createLogger(path.join(dir, 'missing', 'x.log'));
  assert.doesNotThrow(() => broken('cannot create folders: logging never throws'));
  console.log('OK logger: append, truncate over the cap, failures are silent');
} finally { rmSync(dir, { recursive: true, force: true }); }
