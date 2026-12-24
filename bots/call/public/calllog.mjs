// Sends the transcript of a finished call. The page may be closing, so the requests are `keepalive`, and a browser
// refuses more than 64 KB of those at a time: a long call goes in parts, one after the other.
const MAX_TEXT = 2000; // the server keeps no more of one line
const PART_BYTES = 40 * 1024;
const size = (value) => new TextEncoder().encode(JSON.stringify(value)).length;

/** The request bodies for one call: a single one when it fits, else parts that share `callId`. */
export function callLogParts({ transcript, ...info }, callId, limit = PART_BYTES) {
  const groups = [[]];
  let used = 0;
  for (const { who, text } of transcript) {
    const line = { who, text: String(text).slice(0, MAX_TEXT) };
    const bytes = size(line) + 1;
    if (used + bytes > limit && groups.at(-1).length) { groups.push([]); used = 0; }
    groups.at(-1).push(line);
    used += bytes;
  }
  if (groups.length === 1) return [{ ...info, transcript: groups[0] }];
  return groups.map((lines, part) => ({ ...info, callId, part, parts: groups.length, transcript: lines }));
}

/** Resolves with true when the server has all of it. */
export async function sendCallLog(entry, { post = fetch, callId = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}` } = {}) {
  let ok = true;
  for (const body of callLogParts(entry, callId)) {
    const send = (keepalive) => post('/api/call-log', { method: 'POST', headers: { 'x-rune-call': '1', 'content-type': 'application/json' }, body: JSON.stringify(body), keepalive });
    const r = await send(true).catch(() => send(false)).catch(() => null); // over the keepalive quota: a plain request still works while the page is open
    ok = !!r?.ok && ok;
  }
  return ok;
}
