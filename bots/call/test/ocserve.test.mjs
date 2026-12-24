// node test/ocserve.test.mjs  (an OpenCode server that dies is noticed and started again with growing waits)
import assert from 'node:assert/strict';
import { keepOpenCode } from '../lib/ocserve.mjs';

// start() numbers each server and keeps the down callback it got, as startOpenCode's exit handler would call it.
function harness(failOn = []) {
  let now = 0;
  const waits = [], downs = [], ups = [], stops = [];
  let started = 0;
  const start = async (down) => {
    const n = ++started;
    if (failOn.includes(n)) throw new Error('start ' + n + ' failed');
    const client = { n, stop: () => stops.push(n), down };
    ups.push(client);
    return client;
  };
  const options = {
    start,
    onUp: (c) => {},
    onDown: (why) => downs.push(why),
    baseMs: 1000, maxMs: 8000, maxTries: 4,
    now: () => now,
    wait: async (ms) => { waits.push(ms); },
    advance: (ms) => { now += ms; },
  };
  return { options, waits, downs, ups, stops, started: () => started, advance: (ms) => { now += ms; } };
}

// A crash restarts after 1 s, 2 s...; a failed attempt reports and backs off further; stop prevents more starts.
{
  const h = harness([2]);
  const ctl = await keepOpenCode(h.options);
  assert.equal(h.started(), 1);
  assert.equal(h.ups.length, 1);
  await h.ups[0].down();
  assert.deepEqual(h.waits, [1000, 2000], 'first retry after 1 s, next after 2 s');
  assert.equal(h.started(), 3);
  assert.equal(h.ups.length, 2, 'the third attempt is up');
  assert.deepEqual(h.downs, ['opencode serve stopped', 'start 2 failed']);
  // that server lasted a minute: the next crash starts the count over at 1 s
  h.advance(60000);
  await h.ups[1].down();
  assert.deepEqual(h.waits, [1000, 2000, 1000]);
  assert.equal(h.ups.length, 3);
  ctl.stop();
  assert.deepEqual(h.stops, [4], 'stop ends the running server');
  assert.equal(h.downs.length, 3, 'a stopped server is not reported as down/restarted');
}

// A server that keeps failing gives up after maxTries instead of spinning forever.
{
  const h = harness([2, 3, 4, 5, 6]);
  const ctl = await keepOpenCode(h.options);
  await h.ups[0].down();
  assert.deepEqual(h.waits, [1000, 2000, 4000, 8000], 'waits are capped at maxMs and maxTries is respected');
  assert.equal(h.started(), 5);
  assert.equal(h.ups.length, 1, 'no server is up after giving up');
  ctl.stop();
}

// The first start is not retried: a missing CLI rejects at once, as startOpenCode does.
{
  const h = harness([1]);
  await assert.rejects(() => keepOpenCode(h.options), /start 1 failed/);
  assert.deepEqual(h.waits, []);
  assert.equal(h.started(), 1);
}

// stop() while a backoff wait is pending prevents the retry.
{
  let release;
  const waits = [];
  let started = 0;
  const ups = [];
  let downCb;
  const ctl = await keepOpenCode({
    start: async (down) => { downCb = down; const n = ++started; const c = { n, stop() {} }; ups.push(c); return c; },
    onUp: () => {}, onDown: () => {},
    now: () => 0, baseMs: 1000, maxMs: 8000, maxTries: 3,
    wait: (ms) => { waits.push(ms); return new Promise((ok) => { release = ok; }); },
  });
  const down = downCb();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(waits, [1000]);
  ctl.stop();
  release();
  await down;
  assert.equal(started, 1, 'stopped during the wait: no restart');
}

console.log('OK ocserve: crashing OpenCode restarts with capped backoff, resets after a minute, stop ends retries');
