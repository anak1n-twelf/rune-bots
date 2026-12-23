// What the plugin half needs to hear from this server: answers and finished calls to deliver to the bot's chat, and the
// hang-ups that close the call tab. Each change goes out as one line on stdout, so nobody has to ask over and over;
// /api/health carries the same counters for a host that does not pass the output on.

/** The last `max` items, each with an id that only grows: a reader's cursor stays valid after old items are dropped. */
export function createFeed(max) {
  const items = [];
  let last = 0;
  return {
    push(item) { const entry = { id: ++last, ...item }; items.push(entry); if (items.length > max) items.shift(); return entry; },
    since: (id) => ({ items: items.filter((x) => x.id > id), next: last }),
    get last() { return last; },
    get size() { return items.length; },
  };
}

export const EVENT_PREFIX = '@rune-call ';
export const eventLine = (counts) => `${EVENT_PREFIX}${JSON.stringify(counts)}\n`;

/** The bots line the app writes to our stdin when it starts us and each time one changes. Null for any other line. */
export const BOTS_PREFIX = '@rune-bots ';
export function botsFromLine(line) {
  if (!line.startsWith(BOTS_PREFIX)) return null;
  try { const bots = JSON.parse(line.slice(BOTS_PREFIX.length)); return bots && typeof bots === 'object' && !Array.isArray(bots) ? bots : null; } catch { return null; }
}

/** Joins a call log the page sent in parts (see public/calllog.mjs). A part that never comes does not lose the others. */
export function createParts({ onReady, waitMs = 15000 }) {
  const open = new Map(); // call id -> { parts, total, body, timer }
  const close = (id) => {
    const e = open.get(id);
    if (!e) return null;
    clearTimeout(e.timer);
    open.delete(id);
    return onReady({ ...e.body, transcript: e.parts.flat() });
  };
  return {
    /** The entry once the last part is in, else null. */
    add(body) {
      const total = Number.isInteger(body.parts) && body.parts > 1 && body.parts <= 100 ? body.parts : 1;
      const id = typeof body.callId === 'string' ? body.callId.slice(0, 80) : '';
      if (total === 1 || !id || !Number.isInteger(body.part) || body.part < 0 || body.part >= total) return onReady(body);
      const e = open.get(id) || { parts: [], total, body, timer: setTimeout(() => close(id), waitMs) };
      open.set(id, e);
      e.parts[body.part] = Array.isArray(body.transcript) ? body.transcript : [];
      return e.parts.filter(Boolean).length >= e.total ? close(id) : null;
    },
    get waiting() { return open.size; },
  };
}
