// The migration of call data out of an old plugin folder: copies once, never overwrites, survives a missing source,
// and a failed copy logs only the file name and error code and leaves no destination or temp file behind.
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { migrateCallData, CALL_DATA_FILES } from '../lib/migrate.mjs';

const root = mkdtempSync(path.join(tmpdir(), 'rune-call-migrate-'));
try {
  // Copies every file once from the old call folder into an empty data folder.
  {
    const data = path.join(root, 'data1'), legacy = path.join(root, 'legacy1');
    mkdirSync(data, { recursive: true }); mkdirSync(legacy, { recursive: true });
    for (const name of CALL_DATA_FILES) writeFileSync(path.join(legacy, name), 'legacy ' + name);
    const logs = [];
    migrateCallData({ dataDir: data, legacyDirs: [legacy], log: (m) => logs.push(m) });
    for (const name of CALL_DATA_FILES) assert.equal(readFileSync(path.join(data, name), 'utf8'), 'legacy ' + name);
    assert.deepEqual(logs, []);
    writeFileSync(path.join(legacy, '.env'), 'changed later');
    migrateCallData({ dataDir: data, legacyDirs: [legacy], log: (m) => logs.push(m) });
    assert.equal(readFileSync(path.join(data, '.env'), 'utf8'), 'legacy .env', 'a second run does not overwrite or recopy');
    assert.deepEqual(logs, []);
  }

  // Never overwrites a file already in the data folder, while still copying the missing ones.
  {
    const data = path.join(root, 'data2'), legacy = path.join(root, 'legacy2');
    mkdirSync(data, { recursive: true }); mkdirSync(legacy, { recursive: true });
    writeFileSync(path.join(data, '.env'), 'keep me');
    writeFileSync(path.join(legacy, '.env'), 'old env');
    writeFileSync(path.join(legacy, 'callsettings.json'), '{"options":{}}');
    migrateCallData({ dataDir: data, legacyDirs: [legacy] });
    assert.equal(readFileSync(path.join(data, '.env'), 'utf8'), 'keep me');
    assert.equal(readFileSync(path.join(data, 'callsettings.json'), 'utf8'), '{"options":{}}');
    assert.equal(existsSync(path.join(root, 'legacy2', 'projects.json')), false);
  }

  // Missing source files are fine: nothing is created and nothing is logged.
  {
    const data = path.join(root, 'data3'), legacy = path.join(root, 'legacy3');
    mkdirSync(data, { recursive: true }); mkdirSync(legacy, { recursive: true });
    const logs = [];
    migrateCallData({ dataDir: data, legacyDirs: [legacy], log: (m) => logs.push(m) });
    assert.deepEqual(readdirSync(data), []);
    assert.deepEqual(logs, []);
  }

  // A failed copy leaves no destination or temp file and logs only the file name and the error code (never the message
  // or the content).
  {
    const data = path.join(root, 'data4'), legacy = path.join(root, 'legacy4');
    mkdirSync(data, { recursive: true }); mkdirSync(legacy, { recursive: true });
    writeFileSync(path.join(legacy, '.env'), 'SECRET-CONTENT');
    const logs = [];
    const fake = {
      existsSync,
      copyFileSync(src, dest) { writeFileSync(dest, 'trunc'); throw Object.assign(new Error('SECRET-CONTENT in message'), { code: 'EACCES' }); },
      renameSync: (a, b) => { throw new Error('unused'); },
      unlinkSync: (f) => rmSync(f, { force: true }),
    };
    migrateCallData({ dataDir: data, legacyDirs: [legacy], log: (m) => logs.push(m), fs: fake });
    assert.equal(existsSync(path.join(data, '.env')), false, 'no truncated destination file');
    assert.deepEqual(readdirSync(data), [], 'the temp file is removed too');
    assert.deepEqual(logs, ['call data: .env not migrated (EACCES)']);
    assert.ok(!logs.join(' ').includes('SECRET'), 'never logs the error message or content');
  }

  // A failed rename also removes the temp file and leaves no destination.
  {
    const data = path.join(root, 'data5'), legacy = path.join(root, 'legacy5');
    mkdirSync(data, { recursive: true }); mkdirSync(legacy, { recursive: true });
    writeFileSync(path.join(legacy, 'jobs.json'), '{"jobs":[]}');
    const logs = [];
    migrateCallData({
      dataDir: data,
      legacyDirs: [legacy],
      log: (m) => logs.push(m),
      fs: { existsSync, copyFileSync: (a, b) => writeFileSync(b, readFileSync(a)), renameSync: () => { throw Object.assign(new Error('nope'), { code: 'EPERM' }); }, unlinkSync: (f) => rmSync(f, { force: true }) },
    });
    assert.equal(existsSync(path.join(data, 'jobs.json')), false);
    assert.deepEqual(readdirSync(data), []);
    assert.deepEqual(logs, ['call data: jobs.json not migrated (EPERM)']);
  }
  console.log('OK migrate: copies once, never overwrites, tolerates missing sources, failed copy leaves nothing and logs name+code only');
} finally {
  rmSync(root, { recursive: true, force: true });
}
