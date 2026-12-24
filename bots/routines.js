// Routine schedules as people say them (OpenBot's routine triggers: daily, weekdays, weekly, every N hours, once, and
// a raw cron for the rest), turned into OpenCode Automation triggers and back.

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
/** @param {{kind: string, time?: string, weekday?: string, value?: string}} schedule @returns {[object|undefined, string|undefined]} */
function trigger(schedule) {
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
  const cron = schedule.value ?? "";
  const fields = (cron.match(/\S+/g) || []).length;
  if (fields !== 5) {
    return [undefined, "cron"];
  }
  return [{ type: "cron", cron }, undefined];
}

// A schedule read back from an automation's trigger (for automations made elsewhere: cron or the raw value).
/** @param {any} trigger @returns {{kind: string, time?: string, weekday?: string, value?: string}} */
function fromTrigger(trigger) {
  if (typeof trigger !== "object" || trigger === null) {
    return { kind: "cron", value: "" };
  }
  if (trigger.type === "every") {
    const match = /^(\d+)\s*hour/.exec(String(trigger.every ?? ""));
    if (match !== null) {
      return { kind: "hours", value: match[1] };
    }
  } else if (trigger.type === "at") {
    return { kind: "once", value: String(trigger.at ?? "").slice(0, 16) };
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
  fromTrigger,
};
