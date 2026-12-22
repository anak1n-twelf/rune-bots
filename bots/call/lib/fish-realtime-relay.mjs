// Loopback WebSocket relay for the Fish Realtime provider: browser <-> this server <-> wss://api.fish.audio/v1/realtime.
// The browser never sees FISH_API_KEY: the server opens the upstream socket with the key, injects the session.update
// built from the bot persona, and pipes JSON events both ways. Zero dependencies: RFC 6455 framing lives here.
import { createHash, randomBytes } from 'node:crypto';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_MESSAGE = 1024 * 1024; // largest browser -> upstream JSON event (JSON audio deltas are small)

/** Sec-WebSocket-Accept value for a client's Sec-WebSocket-Key. */
export function acceptKey(key) {
  return createHash('sha1').update(String(key) + GUID).digest('base64');
}

/**
 * One unmasked WebSocket frame (FIN set). For client-side tests pass { mask: true } to mask it.
 * @param {string|Buffer} data
 * @param {number} [opcode]
 * @param {{mask?: boolean}} [opts]
 */
export function encodeFrame(data, opcode = 0x1, { mask = false } = {}) {
  const payload = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
  const len = payload.length;
  let head;
  if (len < 126) { head = Buffer.alloc(2); head[1] = len; }
  else if (len < 65536) { head = Buffer.alloc(4); head[1] = 126; head.writeUInt16BE(len, 2); }
  else { head = Buffer.alloc(10); head[1] = 127; head.writeBigUInt64BE(BigInt(len), 2); }
  head[0] = 0x80 | (opcode & 0x0f);
  if (!mask) return Buffer.concat([head, payload]);
  head[1] |= 0x80;
  const key = randomBytes(4);
  const body = Buffer.alloc(len);
  for (let i = 0; i < len; i++) body[i] = payload[i] ^ key[i & 3];
  return Buffer.concat([head, key, body]);
}

/** Close frame payload: 2-byte code + optional reason. */
function closePayload(code = 1000) {
  const b = Buffer.alloc(2);
  b.writeUInt16BE(Number.isFinite(code) && code >= 1000 && code <= 4999 ? code : 1000, 0);
  return b;
}

/**
 * Incremental parser for frames sent by a browser (masked, possibly fragmented). Calls onText for each complete
 * text/binary message, onPing for pings (the caller answers with a pong), onClose for a close frame and onError
 * for protocol or size violations. Returns a push(chunk) function.
 */
export function createFrameParser({ onText, onPing, onClose, onError, max = MAX_MESSAGE } = {}) {
  let buf = Buffer.alloc(0);
  let parts = [];
  let partsLen = 0;
  let failed = false;
  const fail = (why) => { if (failed) return; failed = true; try { onError?.(new Error(why)); } catch {} };
  return function push(chunk) {
    if (failed) return;
    buf = buf.length ? Buffer.concat([buf, chunk]) : Buffer.from(chunk);
    for (;;) {
      if (buf.length < 2) return;
      const b0 = buf[0], b1 = buf[1];
      const fin = (b0 & 0x80) !== 0, op = b0 & 0x0f, masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f, off = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
      else if (len === 127) {
        if (buf.length < 10) return;
        const big = buf.readBigUInt64BE(2);
        if (big > BigInt(max)) return fail('frame too large');
        len = Number(big); off = 10;
      }
      if (len > max) return fail('frame too large');
      let mask = null;
      if (masked) { if (buf.length < off + 4) return; mask = Buffer.from(buf.subarray(off, off + 4)); off += 4; }
      if (buf.length < off + len) return;
      let payload = Buffer.from(buf.subarray(off, off + len));
      buf = buf.subarray(off + len);
      if (mask) for (let i = 0; i < len; i++) payload[i] ^= mask[i & 3];
      if (op === 0x8) { try { onClose?.(payload.length >= 2 ? payload.readUInt16BE(0) : 1000); } catch {} return; }
      if (op === 0x9) { try { onPing?.(payload); } catch {} continue; }
      if (op === 0xA) continue;
      if (op === 0x1 || op === 0x2 || op === 0x0) {
        if (op !== 0x0) { parts = []; partsLen = 0; }
        parts.push(payload); partsLen += payload.length;
        if (partsLen > max) return fail('message too large');
        if (fin) {
          const all = Buffer.concat(parts); parts = []; partsLen = 0;
          try { onText?.(all.toString('utf8')); } catch {}
        }
        continue;
      }
      // Unknown opcodes are ignored (RFC 6455: reserved).
    }
  };
}

/**
 * Attaches the relay to the call server's `upgrade` event.
 * @param {import('node:http').Server} server
 * @param {object} o
 * @param {string} [o.path] URL path of the loopback socket (/api/fish-realtime/ws)
 * @param {(sid:string, token:string)=>object|null} o.authorize returns the stored session (single-use token) or null
 * @param {(session:object)=>any} o.connect opens the upstream socket with the key; WebSocket-like (.send/.close + on* handlers)
 * @param {(session:object)=>string[]} [o.initial] events sent upstream, in order, before anything the browser queued
 */
export function attachFishRealtimeRelay(server, { path: wsPath = '/api/fish-realtime/ws', authorize, connect, initial = () => [] } = {}) {
  const errorEvent = (code, message) => JSON.stringify({ type: 'error', error: { code, message } });
  const onUpgrade = (req, socket, head) => {
    let url;
    try { url = new URL(req.url, 'http://x'); } catch { socket.destroy(); return; }
    const host = String(req.headers.host || '').split(':')[0];
    if (url.pathname !== wsPath) { socket.destroy(); return; }
    if (host !== '127.0.0.1' && host !== 'localhost') { socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); socket.destroy(); return; } // DNS rebinding
    const wsKey = req.headers['sec-websocket-key'];
    if (!wsKey || String(req.headers.upgrade || '').toLowerCase() !== 'websocket') {
      socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n'); socket.destroy(); return;
    }
    const sid = url.searchParams.get('sid') || '';
    const token = url.searchParams.get('t') || '';
    let session = null;
    try { session = authorize ? authorize(sid, token) : null; } catch { session = null; }
    if (!session) { socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); socket.destroy(); return; }

    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${acceptKey(wsKey)}\r\n\r\n`,
    );
    if (typeof socket.setNoDelay === 'function') socket.setNoDelay(true);

    let upstream = null;
    let upstreamOpen = false;
    let closed = false;
    const queued = [];
    const writeToBrowser = (text) => {
      if (closed || socket.destroyed) return;
      try { socket.write(encodeFrame(String(text))); } catch { cleanup(); }
    };
    const sendUpstream = (text) => {
      if (closed || !upstream) return;
      if (!upstreamOpen) { if (queued.length < 200) queued.push(text); return; }
      try { upstream.send(text); } catch { /* socket going away: close handler cleans up */ }
    };
    const closeBrowser = (code = 1000) => {
      if (socket.destroyed) return;
      try { socket.write(encodeFrame(closePayload(code), 0x8)); } catch {}
      try { socket.end(); } catch {}
    };
    function cleanup() {
      if (closed) return;
      closed = true;
      try { upstream?.close?.(1000); } catch {}
      try { socket.destroy(); } catch {}
    }
    // Lets the server hang up (POST /api/end) by closing the upstream socket; the close event closes the browser side.
    session.close = () => {
      try { upstream?.close?.(1000); } catch {}
      closeBrowser(1000);
      cleanup();
    };

    try { upstream = connect(session); } catch { upstream = null; }
    if (!upstream || typeof upstream.send !== 'function') {
      writeToBrowser(errorEvent('upstream_unreachable', 'Fish Realtime could not be reached from this server.'));
      closeBrowser(1011);
      cleanup();
      return;
    }
    upstream.onopen = () => {
      upstreamOpen = true;
      for (const ev of initial(session)) { try { upstream.send(typeof ev === 'string' ? ev : JSON.stringify(ev)); } catch {} }
      for (const m of queued.splice(0)) { try { upstream.send(m); } catch {} }
    };
    upstream.onmessage = (e) => {
      const data = typeof e?.data === 'string' ? e.data : Buffer.from(e?.data ?? '').toString('utf8');
      writeToBrowser(data);
    };
    upstream.onerror = () => {
      if (!upstreamOpen) writeToBrowser(errorEvent('upstream_unreachable', 'Fish Realtime refused the connection: check FISH_API_KEY, API credit (API Billing on fish.audio, separate from Agent minutes) and the realtime:write scope.'));
    };
    upstream.onclose = (e) => {
      const code = Number(e?.code) || 1000;
      if (upstreamOpen && code !== 1000 && !closed) {
        writeToBrowser(errorEvent('upstream_closed', `Fish Realtime closed the session (code ${code}).`));
      }
      closeBrowser(code === 1000 ? 1000 : 1011);
      cleanup();
    };

    const parser = createFrameParser({
      onText: (text) => sendUpstream(text),
      onPing: (payload) => { try { if (!socket.destroyed) socket.write(encodeFrame(payload, 0xA)); } catch {} },
      onClose: (code) => { closeBrowser(code === 1000 ? 1000 : 1000); cleanup(); },
      onError: () => { closeBrowser(1009); cleanup(); },
    });
    socket.on('data', (chunk) => { if (!closed) parser(chunk); });
    // 'end' matters: an upgraded http socket is half-open, so a browser that goes away without a close frame only
    // emits 'end' here (its 'close' waits for our side to finish).
    socket.on('end', () => cleanup());
    socket.on('close', () => cleanup());
    socket.on('error', () => cleanup());
    if (head && head.length) parser(head);
  };
  server.on('upgrade', onUpgrade);
  return () => server.off('upgrade', onUpgrade);
}
