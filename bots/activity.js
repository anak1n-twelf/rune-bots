// Whether a busy bot is using a tool or thinking, from the server's events. Thinking (and writing) shows the three
// dots; a tool shows the bot at work. Pure: the caller gives the time in seconds.

// A quick tool still shows the bot at work for one whole turn of its ribbons, and tools in a row do not blink.
const SHOW_S = 4;
const REST_S = 1;

const STARTS = { "session.tool.input.started": true, "session.tool.called": true };
const ENDS = { "session.tool.success": true, "session.tool.failed": true };
// A new step means every tool of the last one is over, even one whose end was missed.
const STEP = "session.step.started";

const EVENTS = Object.keys(STARTS).concat(Object.keys(ENDS), STEP);

function make() {
  /** @type {Map<string, { tools: Set<string>, since: number, ended: number }>} */
  const sessions = new Map();
  const untilOf = (entry) => (entry.tools.size > 0 ? Infinity : Math.max(entry.since + SHOW_S, entry.ended + REST_S));

  /** Takes an event in. Returns true when it was about a tool or a step. */
  function note(event, now) {
    const data = event !== null && typeof event === "object" ? event.data : null;
    if (data === null || typeof data !== "object" || typeof data.sessionID !== "string") {
      return false;
    }
    let entry = sessions.get(data.sessionID);
    if (STARTS[event.type] === true) {
      if (entry === undefined || now >= untilOf(entry)) {
        entry = { tools: new Set(), since: now, ended: now };
        sessions.set(data.sessionID, entry);
      }
      entry.tools.add(String(data.id));
      return true;
    }
    if (entry === undefined || (ENDS[event.type] !== true && event.type !== STEP)) {
      return false;
    }
    if (entry.tools.size > 0) {
      if (event.type === STEP) {
        entry.tools.clear();
      } else {
        entry.tools.delete(String(data.id));
      }
      if (entry.tools.size === 0) {
        entry.ended = now;
      }
    }
    return true;
  }

  /** Until when the session shows at work: Infinity while a tool runs, 0 when it is not. */
  function workingUntil(sessionId, now) {
    const entry = sessions.get(sessionId);
    const until = entry === undefined ? 0 : untilOf(entry);
    return until > now ? until : 0;
  }

  return { note, workingUntil, clear: (sessionId) => { sessions.delete(sessionId); } };
}

module.exports = { make, EVENTS, SHOW_S, REST_S };
