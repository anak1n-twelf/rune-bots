// node test/vendor.test.mjs  (the call page's voice libraries are local copies of the pinned npm packages)
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';

const dir = new URL('../public/vendor/', import.meta.url);
const sha256 = (name) => createHash('sha256').update(readFileSync(new URL(name, dir))).digest('hex');
const read = (name) => readFileSync(new URL(name, dir), 'utf8');

// npm registry integrity hashes recorded in public/vendor/README.md:
// livekit-client@2.26.2 sha512-SfY8Z/chzonpng1fyRxrzBOwJXeOMf2eDdlaTvKa8Bm8E35c8hPEzDCRT2YiUqQr1lWXPFiW3nWTlhrWWB2TjQ==
// @elevenlabs/client@0.16.0 sha512-OI+BM2x5FUH0TTlmRgbvdCKpYFWc8buRHHY/nm2KJ7xxKd9BS1Y9dpCcrrgU8p+jrORq+mgmTgYchBhcgOYj0A==
assert.equal(sha256('livekit-client.mjs'), 'c4b7c368fd22a78658b8682b56e0c3c9d363aaa009191418a826c976f2ca6574', 'livekit-client.mjs is the pinned dist/livekit-client.esm.mjs');
assert.equal(sha256('elevenlabs-client.mjs'), '11fba07546293ebdebc67a8302548dafce2cd0fd592a92e5e2b57fba52ceeb56', 'elevenlabs-client.mjs is the pinned dist/lib.modern.js with its bare livekit-client import pointed at the local copy');

const el = read('elevenlabs-client.mjs');
const lk = read('livekit-client.mjs');
assert.ok(el.startsWith('import{Room as e,RoomEvent as t,ConnectionState as n,Track as o,createLocalAudioTrack as i}from"./livekit-client.mjs";'), 'ElevenLabs SDK imports only the local LiveKit copy');
assert.ok(!/\bfrom\s*["'](?:https?:)?\/\//.test(el) && !/\bimport\s*\(?\s*["'](?:https?:)?\/\//.test(el), 'no remote import in the ElevenLabs SDK');
assert.ok(!/\bfrom\s*["'](?:https?:)?\/\//.test(lk) && !/\bimport\s*\(?\s*["'](?:https?:)?\/\//.test(lk), 'no remote import in the LiveKit client');
assert.ok(!el.includes('esm.sh') && !lk.includes('esm.sh'), 'no esm.sh reference in the vendor copies');

const page = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
assert.ok(!/https?:\/\/[^"']*\.(?:m?js)(?:["'?#]|$)/.test(page), 'the page loads no script from the network');

assert.ok(existsSync(new URL('LICENSES.txt', dir)) && read('LICENSES.txt').length > 1000, 'licence notices shipped');
assert.ok(read('README.md').includes('sha512-SfY8Z/chzonpng1fyRxrzBOwJXeOMf2eDdlaTvKa8Bm8E35c8hPEzDCRT2YiUqQr1lWXPFiW3nWTlhrWWB2TjQ=='), 'README records the LiveKit package integrity');
assert.ok(read('README.md').includes('sha512-OI+BM2x5FUH0TTlmRgbvdCKpYFWc8buRHHY/nm2KJ7xxKd9BS1Y9dpCcrrgU8p+jrORq+mgmTgYchBhcgOYj0A=='), 'README records the ElevenLabs package integrity');
console.log('OK vendor: pinned local copies with matching hashes, no remote imports, licence notices');
