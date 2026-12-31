// Routine schedules as people say them (OpenBot's routine triggers: daily, weekdays, weekly, every N hours, once, and
// a raw cron for the rest), turned into OpenCode Automation triggers and back.

const Wallclock = require("./wallclock");

// "raw" is one more kind, for a trigger these cannot express (every 30 minutes, an event): it is shown as it is and
// never rewritten, so it is not offered for a new routine.
const KINDS = ["daily", "weekdays", "weekly", "hours", "once", "cron"];
const WEEKDAYS = ["1", "2", "3", "4", "5", "6", "0"]; // cron numbering, Monday first

// Where a routine's prompt goes. "subagent" starts an ephemeral agent session so the run does not fill the bot's
// chat; "chat" keeps the old behaviour. A routine stored before this existed has no field, so a missing value reads
// as "chat" and only a new routine takes the default.
const RUN_IN = ["subagent", "chat"];
const DEFAULT_RUN_IN = "subagent";

/** @param {string|undefined} value @returns {string} */
function runInOf(value) {
  return value === "subagent" ? "subagent" : "chat";
}

// Hours and minutes of a "HH:MM" (or "H:MM") time, or [undefined, undefined] when it is not one.
/** @param {string|undefined} time @returns {[number|undefined, number|undefined]} */
function hm(time) {
  const match = /^\s*(\d\d?):(\d\d)\s*$/.exec(time ?? "");
  if (match === null) {
    return [undefined, undefined];
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) {
    return [undefined, undefined];
  }
  return [hours, minutes];
}

// The automation trigger for a schedule, or [undefined, reason].
/** @param {{kind: string, time?: string, weekday?: string, value?: string, tz?: string}} schedule @returns {[object|undefined, string|undefined]} */
function trigger(schedule) {
  const [made, reason] = triggerOf(schedule);
  if (made !== undefined && typeof schedule.tz === "string" && schedule.tz !== "") {
    made.tz = schedule.tz;
  }
  return [made, reason];
}

/** @returns {[any, string|undefined]} */
function triggerOf(schedule) {
  const kind = schedule.kind;
  if (kind === "daily" || kind === "weekdays" || kind === "weekly") {
    const [h, m] = hm(schedule.time);
    if (h === undefined || m === undefined) {
      return [undefined, "time"];
    }
    const days = kind === "daily" ? "*" : kind === "weekdays" ? "1-5" : (schedule.weekday ?? "1");
    return [{ type: "cron", cron: `${m} ${h} * * ${days}` }, undefined];
  } else if (kind === "hours") {
    const raw = schedule.value ?? "";
    const n = raw.trim() === "" ? NaN : Number(raw);
    if (!Number.isInteger(n) || n < 1 || n > 168) {
      return [undefined, "hours"];
    }
    return [{ type: "every", every: String(n) + (n === 1 ? " hour" : " hours") }, undefined];
  } else if (kind === "once") {
    const match = /^\s*(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2})\s*$/.exec(schedule.value ?? "");
    if (match === null) {
      return [undefined, "once"];
    }
    return [{ type: "at", at: match[1].replace(/ /g, "T") }, undefined];
  }
  if (kind === "raw") {
    return [undefined, "raw"];
  }
  const cron = schedule.value ?? "";
  const fields = (cron.match(/\S+/g) || []).length;
  if (fields !== 5) {
    return [undefined, "cron"];
  }
  return [{ type: "cron", cron }, undefined];
}

// The trigger to save for an edited routine: the one it has while its schedule was not touched, so what the editor does
// not show (a time zone, the exact instant, "every 30 minutes") stays. `opened` is the schedule the editor started with.
/** @returns {[any, string|undefined]} */
function edited(schedule, opened, original) {
  if (original != null && opened != null) {
    const [next] = triggerOf(schedule);
    const [before] = triggerOf(opened);
    if (schedule.kind === "raw" || (schedule.kind === opened.kind && next !== undefined && JSON.stringify(next) === JSON.stringify(before))) {
      return [original, undefined];
    }
  }
  return trigger({ ...schedule, tz: opened?.tz });
}

// The host's date text, set at start: the runtime's own Date works in UTC, so only that text knows the user's zone.
let dateText;
function useClock(format) {
  dateText = format;
}

// An instant ("…Z" or an offset) as the wall-clock time of this computer; a wall-clock time stays as it is.
function localTime(at) {
  const text = String(at ?? "");
  const ms = /(Z|[+-]\d\d:?\d\d)$/i.test(text) ? Date.parse(text) : NaN;
  return (Number.isNaN(ms) ? text : new Date(ms + aheadAt(ms) * 60000).toISOString()).slice(0, 16);
}

/** Minutes this computer is ahead of UTC at `ms`. @param {number} ms @returns {number} */
function aheadAt(ms) {
  return (dateText === undefined ? undefined : Wallclock.offsetAt(dateText, ms)) ?? -new Date(ms).getTimezoneOffset();
}

// How the run that starts at the message `id` went: the reason it failed, "" when it answered, undefined while it has
// not. The server counts a run as done once the prompt is delivered, so a model error only shows in the messages.
/** @param {any[]} messages oldest first @returns {string|undefined} */
function runError(messages, id) {
  const at = messages.findIndex((message) => message?.id === id);
  if (at === -1) {
    return undefined;
  }
  let last;
  for (const message of messages.slice(at + 1)) {
    if (message?.type === "user" || message?.type === "synthetic") {
      break;
    }
    if (message?.type === "assistant") {
      last = message;
    }
  }
  if (last?.time?.completed == null) {
    return undefined;
  }
  if (last.error == null || /abort/i.test(String(last.error.type ?? ""))) {
    return "";
  }
  return String(last.error.message ?? last.error.type ?? "error");
}

// A schedule read back from an automation's trigger. `tz` only comes when the trigger names one.
/** @param {any} trigger @returns {{kind: string, time?: string, weekday?: string, value?: string, tz?: string}} */
function fromTrigger(trigger) {
  const schedule = scheduleOf(trigger);
  if (typeof trigger?.tz === "string" && trigger.tz !== "") {
    schedule.tz = trigger.tz;
  }
  return schedule;
}

/** @returns {any} */
function scheduleOf(trigger) {
  if (typeof trigger !== "object" || trigger === null) {
    return { kind: "cron", value: "" };
  }
  if (trigger.type === "every") {
    const match = /^\s*(\d+)\s*hours?\s*$/.exec(String(trigger.every ?? ""));
    if (match !== null && Number(match[1]) >= 1 && Number(match[1]) <= 168) {
      return { kind: "hours", value: match[1] };
    }
    return { kind: "raw", value: String(trigger.every ?? "") };
  } else if (trigger.type === "at") {
    return { kind: "once", value: localTime(trigger.at) };
  } else if (trigger.type === "cron") {
    const cron = String(trigger.cron ?? "");
    const match = /^(\d+) (\d+) (\S+) (\S+) (\S+)$/.exec(cron);
    if (match !== null) {
      const [, m, h, dom, mon, dow] = match;
      if (dom === "*" && mon === "*") {
        const time = `${String(Number(h)).padStart(2, "0")}:${String(Number(m)).padStart(2, "0")}`;
        if (dow === "*") {
          return { kind: "daily", time };
        } else if (dow === "1-5") {
          return { kind: "weekdays", time };
        } else if (/^\d$/.test(dow)) {
          return { kind: "weekly", time, weekday: dow };
        }
      }
    }
    return { kind: "cron", value: cron };
  } else if (trigger.type === "event") {
    return { kind: "raw", value: [trigger.server, trigger.event].filter((part) => typeof part === "string").join(": ") };
  }
  return { kind: "cron", value: "" };
}

module.exports = {
  KINDS,
  WEEKDAYS,
  RUN_IN,
  DEFAULT_RUN_IN,
  runInOf,
  trigger,
  edited,
  runError,
  fromTrigger,
  useClock,
};
