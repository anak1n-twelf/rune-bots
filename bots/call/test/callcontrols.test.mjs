// node test/callcontrols.test.mjs  (buttons that match what they do, whole approval cards, the page closing mid-call)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resetMic, applySpeaker, approvalText, errorText } from '../public/callcontrols.mjs';
import { leaveCall } from '../public/calllog.mjs';

const button = (pressed) => { const a = { 'aria-pressed': pressed }; return { a, setAttribute: (k, v) => { a[k] = v; }, getAttribute: (k) => a[k] ?? null }; };
const mic = button('true');
resetMic(mic);
assert.deepEqual(mic.a, { 'aria-pressed': 'false', 'aria-label': 'Mute microphone' }, 'a new call starts with the microphone on, and says so');
assert.equal(errorText('session 503: {"error":"FISH_API_KEY is not set"}'), 'there is no Fish Audio key. Add it in OpenCode: Settings › Bots.');
assert.equal(errorText('session 500: {"error":"quota exceeded"}'), 'quota exceeded', 'the reason, without its JSON');
assert.equal(errorText(new Error('microphone denied')), 'microphone denied');
const audios = [{ muted: false }];
applySpeaker(button('true'), audios); assert.equal(audios[0].muted, true, 'a muted speaker mutes the next call too');
applySpeaker(button('false'), audios); assert.equal(audios[0].muted, false);

const long = 'x'.repeat(5000) + ' && del everything';
const card = approvalText({ action: 'shell', message: 'Why it asks', input: ['command: ' + long], resources: ['a', 'b', 'c', 'd', 'e', 'f'] });
for (const part of ['shell', 'Why it asks', long, 'f']) assert.ok(card.includes(part), 'nothing is cut');
assert.equal(approvalText({ action: 'shell' }), 'shell');

const sent = [];
leaveCall('s1', { botId: 'b', transcript: [{ who: 'you', text: 'hola' }] }, { post: (url, init) => { sent.push([url, init.keepalive]); return new Promise(() => {}); } });
assert.deepEqual(sent, [['/api/end/s1', true], ['/api/call-log', true]], 'both leave at once: nothing after an await runs in a closing page');
leaveCall(null, null, { post: () => assert.fail('nothing to send') });

const app = readFileSync(new URL('../public/app.mjs', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
assert.match(app, /if \(live\) \{\n    resetMic\(/);
assert.match(app, /'pagehide', \(\) => \{[\s\S]*?leaveCall\(client\.sessionId, takeCallLog\(\)\)/);
assert.match(app, /what\.textContent = approvalText\(q\)/);
for (const p of ['callclient', 'openai-provider', 'elevenlabs-provider', 'grok-provider', 'fish-realtime-provider']) {
  assert.match(readFileSync(new URL('../public/' + p + '.mjs', import.meta.url), 'utf8'), /get sessionId\(\)/, p);
}
console.log('OK callcontrols');
