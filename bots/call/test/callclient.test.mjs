// node test/callclient.test.mjs  (Fish client with a fake LiveKit: hanging up while it is still calling)
import assert from 'node:assert/strict';

const define = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
define('CustomEvent', class CustomEvent extends Event { constructor(type, init = {}) { super(type); this.detail = init.detail; } });
define('document', { querySelectorAll: () => [], body: { appendChild() {} } });
define('navigator', {});
const calls = [];
let session = null;
define('fetch', async (url) => {
  calls.push(url);
  if (url === '/api/session') await session;
  return { ok: true, status: 200, json: async () => (url === '/api/session' ? { session_id: 's1', livekit_url: 'x', token: 't' } : []) };
});
const gate = () => { let open, fail; const wait = new Promise((ok, no) => { open = ok; fail = no; }); return { wait, open, fail }; };
let connecting;
let micGate = null;
const rooms = [];
class Room {
  constructor() {
    this.on = () => {}; this.registerTextStreamHandler = () => {}; this.remoteParticipants = new Map(); this.disconnects = 0; rooms.push(this);
    this.mic = false;
    this.localParticipant = { publishData: async () => {}, setMicrophoneEnabled: async () => { this.mic = true; await micGate?.wait; return { track: { stop: () => { this.mic = false; } } }; } };
  }
  async connect() { await connecting.wait; }
  async disconnect() { this.disconnects += 1; }
  async startAudio() {}
}
const { CallClient } = await import('../public/callclient.mjs');
CallClient.loader = async () => ({ Room, RoomEvent: {} });
const begin = () => {
  const client = new CallClient(); const states = [], errors = [];
  client.addEventListener('state', (e) => states.push(e.detail));
  client.addEventListener('error', (e) => errors.push(e.detail));
  return { client, states, errors, done: client.start({}) };
};
const until = async (test) => { while (!test()) await new Promise((r) => setTimeout(r, 1)); };

// before the session exists: what was created is ended, and no room opens
{
  const g = gate(); session = g.wait; calls.length = 0;
  const { client, states, done } = begin();
  await until(() => calls.includes('/api/session'));
  await client.stop();
  assert.deepEqual(states, ['connecting', 'idle'], 'the page is free at once');
  g.open(); await done;
  assert.ok(calls.includes('/api/end/s1'), 'the billed session is ended');
  assert.equal(rooms.length, 0);
  session = null;
}
// while the room connects, whether that connect then works or fails
for (const how of ['open', 'fail']) {
  connecting = gate(); rooms.length = 0; calls.length = 0;
  const { client, states, errors, done } = begin();
  await until(() => rooms.length === 1);
  await client.stop();
  connecting[how](new Error('cancelled')); await done;
  assert.deepEqual(states, ['connecting', 'idle'], how);
  assert.deepEqual(errors, [], 'hanging up is not an error');
  assert.equal(rooms[0].mic, false, 'the microphone never opens');
  assert.ok(rooms[0].disconnects >= 1 && calls.includes('/api/end/s1'));
}
// while the browser asks for the microphone
{
  connecting = gate(); connecting.open(); micGate = gate(); rooms.length = 0;
  const { client, states, done } = begin();
  await until(() => rooms[0]?.mic);
  await client.stop();
  micGate.open(); await done;
  assert.equal(rooms[0].mic, false);
  assert.deepEqual(states, ['connecting', 'idle']);
  micGate = null;
}
// a connection that really fails still says so
{
  connecting = gate(); rooms.length = 0;
  const { states, errors, done } = begin();
  await until(() => rooms.length === 1);
  connecting.fail(new Error('no route')); await done;
  assert.deepEqual(errors, ['no route']);
  assert.deepEqual(states, ['connecting', 'idle']);
}
console.log('OK callclient: hanging up while calling ends the session, the room and the microphone');
