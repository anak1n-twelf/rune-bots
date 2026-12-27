// node test/linux-cli.test.mjs (no OpenCode needed: defaultCli is pure, listModels gets a bogus path, think uses a fake generator)
import http from 'node:http'; import assert from 'node:assert/strict';
import { defaultCli, listModels } from '../lib/ocserve.mjs';
import { createThink, createAnswers } from '../lib/think.mjs';

// defaultCli: off Windows the CLI comes from PATH; OPENCODE_CLI always wins; on win32 it probes both desktop app layouts
// (the desktop folder itself and its resources folder) and falls back to opencode on PATH when neither exists.
assert.equal(defaultCli({ env: {}, platform: 'linux' }), 'opencode', 'linux default is opencode from PATH');
for (const platform of ['linux', 'darwin', 'win32']) assert.equal(defaultCli({ env: { OPENCODE_CLI: '/custom/opencode' }, platform }), '/custom/opencode', `OPENCODE_CLI wins on ${platform}`);
const local = 'C:\\Users\\x\\AppData\\Local';
const base = local + '\\Programs';
const direct = base + '\\ai.opencode.desktop\\opencode-cli.exe';
const nested = base + '\\ai.opencode.desktop\\resources\\opencode-cli.exe';
assert.equal(defaultCli({ env: { LOCALAPPDATA: local }, platform: 'win32', exists: (p) => p === direct }), direct, 'desktop exe beside the app');
assert.equal(defaultCli({ env: { LOCALAPPDATA: local }, platform: 'win32', exists: (p) => p === nested }), nested, 'desktop exe under resources (the layout Rune ships)');
assert.equal(defaultCli({ env: { LOCALAPPDATA: local }, platform: 'win32', exists: (p) => p === base + '\\OpenCode Rune\\opencode-cli.exe' }), base + '\\OpenCode Rune\\opencode-cli.exe', 'Rune own folder checked too');
assert.equal(defaultCli({ env: { LOCALAPPDATA: local }, platform: 'win32', exists: () => true }), base + '\\OpenCode Rune\\opencode-cli.exe', 'Rune own install is preferred when both desktop apps exist');
assert.equal(defaultCli({ env: { LOCALAPPDATA: local }, platform: 'win32', exists: () => false }), 'opencode', 'no desktop app: opencode from PATH');
assert.equal(defaultCli({ env: {}, platform: 'win32', exists: () => true }), 'opencode', 'no LOCALAPPDATA: opencode from PATH');
const mac = (have) => defaultCli({ env: {}, platform: 'darwin', home: '/Users/x', exists: (p) => have.includes(p) });
const inApp = '/Applications/OpenCode Dev.app/Contents/Resources/opencode-cli', inHome = '/Users/x' + inApp;
assert.equal(mac([inHome, inApp, '/Users/x/.opencode/bin/opencode']), inApp, 'the installed app first');
assert.equal(mac([inHome]), inHome, 'an app in the user folder');
assert.equal(mac(['/Users/x/.opencode/bin/opencode']), '/Users/x/.opencode/bin/opencode', 'the install script folder');
assert.equal(mac([]), 'opencode', 'opencode from PATH');

// listModels: a nonexistent CLI resolves to [] instead of throwing/rejecting (the boot code relies on this).
assert.deepEqual(await listModels('/definitely/not/a/real/opencode-cli-xyz'), [], 'bogus CLI resolves to no models');

// think handler: a query string must not turn POST /fish/tools/think_with_opencode into a 404.
const TOKEN = 'z'.repeat(24); const calls = [];
const generate = async (model, prompt) => { calls.push({ model, prompt }); return '## Plan\n1. Paso uno\n2. Paso dos\n\nRESUMEN: Son dos pasos.'; };
const t = createThink({ generate, answers: createAnswers({ maxSessions: 2 }), token: TOKEN, models: ['opencode/a'], defaultModel: 'opencode/a' });
const srv = http.createServer(t.handler); await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const res = await fetch(`http://127.0.0.1:${srv.address().port}/fish/tools/think_with_opencode?x=1`, { method: 'POST', headers: { authorization: 'Bearer ' + TOKEN }, body: JSON.stringify({ question: 'Cómo organizo mi proyecto?' }) });
assert.equal(res.status, 200, 'query string reaches the think handler, not 404');
const body = await res.json();
assert.equal(body.status, 'done'); assert.equal(body.summary, 'Son dos pasos.');
assert.equal(calls.length, 1, 'query string reaches execute/generate'); assert.equal(calls[0].model, 'opencode/a');
console.log('OK linux-cli'); srv.close();
