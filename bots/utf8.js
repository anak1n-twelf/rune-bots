// UTF-8 helpers for Psychoscript, which has no Buffer, TextEncoder or btoa.
// Luau string lengths and string.sub count bytes, so the memory budgets keep byte units.
//
// They split the text once and read the pieces. In Psychoscript, charCodeAt(i) on a text with any character outside
// ASCII walks from its start every time: 17 KB took 150 to 300 ms, and the host stops a plugin at 250. Half a surrogate
// pair counts as a character of its own (3 bytes).

function isPair(units, i, code) {
  if (code < 0xd800 || code > 0xdbff || i + 1 >= units.length) return false;
  const next = units[i + 1].charCodeAt(0);
  return next >= 0xdc00 && next <= 0xdfff;
}

// Byte length of the UTF-8 encoding of `text`.
function byteLength(text) {
  const s = String(text).split("");
  let n = s.length;
  for (let i = 0; i < s.length; i++) {
    const c = s[i].charCodeAt(0);
    if (c < 0x80) continue;
    if (c < 0x800) {
      n += 1;
    } else {
      n += 2;
      if (isPair(s, i, c)) i++; // 4 bytes for 2 units
    }
  }
  return n;
}

// The UTF-8 bytes of `text` as an array of numbers.
function encode(text) {
  const s = String(text).split("");
  const out = [];
  for (let i = 0; i < s.length; i++) {
    let c = s[i].charCodeAt(0);
    if (c < 0x80) {
      out.push(c);
    } else if (c < 0x800) {
      out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    } else if (isPair(s, i, c)) {
      c = 0x10000 + ((c - 0xd800) << 10) + (s[++i].charCodeAt(0) - 0xdc00);
      out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 0x3f), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    } else {
      out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    }
  }
  return out;
}

// The longest prefix of `text` whose UTF-8 encoding fits in `limit` bytes (never half a character).
function cut(text, limit) {
  const whole = String(text);
  const s = whole.split("");
  let n = 0;
  let i = 0;
  while (i < s.length) {
    const c = s[i].charCodeAt(0);
    const pair = isPair(s, i, c);
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : pair ? 4 : 3;
    if (n > limit) break;
    i += pair ? 2 : 1;
  }
  return whole.slice(0, i);
}

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

// Standard base64 of an array of bytes.
function base64Bytes(bytes) {
  const whole = bytes.length - (bytes.length % 3);
  // Joined in pieces: in Psychoscript, growing one long string four characters at a time costs more with every step.
  const parts = [];
  let out = "";
  for (let i = 0; i < whole; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out += ALPHABET[n >> 18] + ALPHABET[(n >> 12) & 63] + ALPHABET[(n >> 6) & 63] + ALPHABET[n & 63];
    if (out.length >= 1024) {
      parts.push(out);
      out = "";
    }
  }
  if (whole < bytes.length) {
    const b = bytes[whole + 1];
    const n = (bytes[whole] << 16) | ((b ?? 0) << 8);
    out += ALPHABET[n >> 18] + ALPHABET[(n >> 12) & 63] + (b === undefined ? "=" : ALPHABET[(n >> 6) & 63]) + "=";
  }
  parts.push(out);
  return parts.join("");
}

// Standard base64 of the UTF-8 bytes of `text`.
function base64(text) {
  return base64Bytes(encode(text));
}

const PIECE = 4096;

// The same as base64, giving the turn back between pieces. The host stops a plugin that runs 250 ms without awaiting,
// so texts of tens of KB must come through here.
async function base64Async(text) {
  const s = String(text);
  const parts = [];
  let rest = [];
  for (let i = 0; i < s.length;) {
    let end = Math.min(i + PIECE, s.length);
    if (end < s.length && isPair(s.slice(end - 1, end + 1), 0, s.charCodeAt(end - 1))) end++; // never between the halves of a pair
    const bytes = rest.concat(encode(s.slice(i, end)));
    const whole = bytes.length - (bytes.length % 3);
    parts.push(base64Bytes(bytes.slice(0, whole)));
    rest = bytes.slice(whole);
    i = end;
    if (i < s.length && typeof task !== "undefined" && typeof task.wait === "function") {
      await task.wait(0);
    }
  }
  parts.push(base64Bytes(rest));
  return parts.join("");
}

// Seconds on a monotonic-enough clock (Psychoscript has no `performance`).
function clock() {
  return Date.now() / 1000;
}

module.exports = { byteLength, encode, cut, base64, base64Async, base64Bytes, clock };
