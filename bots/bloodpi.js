// Live bot status for the BloodPi panel's Agents card: writes agentes.json in the Bots plugin data folder.
// The companion on the PC (bloodpi.exe --agents RUTA) reads it and sends it to the Pi.
//
// Only each bot's name, state, session title (when it has one) and model are written. Never message text,
// paths, session ids, tokens or keys. Writes happen when the status or bot list changes, plus a heartbeat of
// the timestamp well below the Pi's 600 s limit while OpenCode is open. Off by default.

const FILE = "agentes.json";
const HEARTBEAT_S = 120;
const TICK_S = 15;
const MAX_AGENTS = 12;
const MAX_NAME = 40;
const MAX_TASK = 60;
const MAX_MODEL = 48;

const M = {};
M.FILE = FILE;
M.HEARTBEAT_S = HEARTBEAT_S;
M.TICK_S = TICK_S;
M.MAX_AGENTS = MAX_AGENTS;
M.MAX_NAME = MAX_NAME;
M.MAX_TASK = MAX_TASK;
M.MAX_MODEL = MAX_MODEL;

function oneLine(value) {
  if (typeof value !== "string") {
    return "";
  }
  return value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
}

function cut(value, max) {
  const chars = Array.from(value);
  if (chars.length <= max) {
    return value;
  }
  return chars.slice(0, max - 1).join("") + "…";
}

function cleanName(value) {
  const line = oneLine(value);
  return line === "" ? "" : cut(line, MAX_NAME);
}

// Drops path-like, session-id and key-like tokens from a title; the title is still only the session title.
function privateToken(token) {
  const t = token.replace(/^[("'`\[\{<]+/, "").replace(/[)"'`\]\}>.,;:!?]+$/, "");
  if (t === "") {
    return false;
  }
  if (t.indexOf("/") !== -1 || t.indexOf("\\") !== -1) {
    return true;
  }
  if (/^[A-Za-z]:/.test(t) || t.startsWith("~")) {
    return true;
  }
  if (/^(ses_|ses-)[A-Za-z0-9]/i.test(t)) {
    return true;
  }
  if (t.indexOf("@") !== -1 || /^(token|key|secret|password|passwd|pwd|clave|contraseña)[:=]/i.test(t)) {
    return true;
  }
  if (/^(sk|pk|rk|ghp|gho|ghu|ghs|ghr|xox[abp]|AKIA|AIza)[-_A-Za-z0-9]{6,}/.test(t)) {
    return true;
  }
  if (t.length >= 24 && /^[A-Za-z0-9_\-+/=]+$/.test(t)) {
    return true;
  }
  return false;
}

function cleanTask(value) {
  const line = oneLine(value);
  if (line === "") {
    return "";
  }
  const kept = line.split(" ").filter((token) => !privateToken(token));
  const out = kept.join(" ").trim();
  return out === "" ? "" : cut(out, MAX_TASK);
}

function cleanModel(value) {
  const line = oneLine(value);
  if (line === "" || !/^[A-Za-z0-9._:/@#-]+$/.test(line)) {
    return "";
  }
  return cut(line, MAX_MODEL);
}

function stateOf(live, status) {
  if (live === "waiting") {
    return status === "waiting-question" ? "pregunta" : "permiso";
  }
  if (live === "thinking" || live === "working") {
    return "trabaja";
  }
  if (live === "done") {
    return "listo";
  }
  if (live === "blocked") {
    return "error";
  }
  return "pausa";
}

// The filtered status list: plain objects the companion and Pi both understand.
M.agentsFor = function agentsFor(bots, liveOf, sessionOf) {
  const out = [];
  for (const bot of bots ?? []) {
    if (out.length >= MAX_AGENTS) {
      break;
    }
    if (bot == null || typeof bot !== "object") {
      continue;
    }
    const name = cleanName(bot.name);
    if (name === "") {
      continue;
    }
    let session = null;
    if (typeof sessionOf === "function") {
      try {
        session = sessionOf(bot);
      } catch (e) {
        session = null;
      }
    }
    let live = "idle";
    if (typeof liveOf === "function") {
      try {
        live = liveOf(bot);
      } catch (e) {
        live = "idle";
      }
    }
    const status = session != null && typeof session.status === "string" ? session.status : "";
    const task = session != null && typeof session.title === "string" ? cleanTask(session.title) : "";
    let rawModel = typeof bot.model === "string" && bot.model !== "" ? bot.model : "";
    if (rawModel === "" && session != null && typeof session.modelId === "string") {
      rawModel = session.modelId;
    }
    out.push({
      name: name,
      state: stateOf(live, status),
      task: task,
      model: cleanModel(rawModel),
    });
  }
  return out;
};

M.new = function create(ctx, deps) {
  let app = null;
  try {
    app = ctx.GetService("App");
  } catch (e) {
    app = null;
  }
  let disposed = false;
  let wasOn = false;
  let checkedOff = false;
  let writing = false;
  let again = false;
  let lastDigest = null;
  let lastWriteMs = 0;
  const self = {};

  function enabled() {
    try {
      return deps.enabled() === true;
    } catch (e) {
      return false;
    }
  }

  async function remove() {
    if (app == null || typeof app.DeleteDataFileAsync !== "function") {
      return;
    }
    try {
      await app.DeleteDataFileAsync(FILE);
    } catch (e) {
      // Nothing to delete, or the host could not delete it.
    }
  }

  async function tick() {
    if (disposed) {
      return;
    }
    if (!enabled()) {
      if (wasOn || !checkedOff) {
        wasOn = false;
        checkedOff = true;
        lastDigest = null;
        lastWriteMs = 0;
        await remove();
      }
      return;
    }
    checkedOff = false;
    wasOn = true;
    if (writing) {
      again = true;
      return;
    }
    let agents;
    let digest;
    let nowMs;
    try {
      nowMs = Date.now();
      agents = M.agentsFor(deps.bots(), deps.stateOf, deps.sessionOf);
      digest = JSON.stringify(agents);
    } catch (e) {
      return;
    }
    const due = lastDigest === null || lastDigest !== digest || lastWriteMs === 0
      || nowMs < lastWriteMs || nowMs - lastWriteMs >= HEARTBEAT_S * 1000;
    if (!due || app == null || typeof app.WriteDataFileAsync !== "function") {
      return;
    }
    const payload = JSON.stringify({ at: Math.floor(nowMs / 1000), agents: agents }) + "\n";
    writing = true;
    try {
      await app.WriteDataFileAsync(FILE, payload, { createDirs: true });
      lastDigest = digest;
      lastWriteMs = nowMs;
    } catch (e) {
      // Could not write now; the next change or tick retries.
    }
    writing = false;
    if (!enabled()) {
      // Switched off while the write was running.
      again = false;
      await remove();
    } else if (again) {
      again = false;
      await tick();
    }
  }

  self.changed = function changed(on) {
    if (on) {
      task.spawn(async () => {
        await tick();
      });
    } else {
      wasOn = false;
      checkedOff = true;
      lastDigest = null;
      lastWriteMs = 0;
      task.spawn(async () => {
        await remove();
      });
    }
  };

  self.notify = function notify() {
    if (disposed) {
      return;
    }
    task.spawn(async () => {
      await tick();
    });
  };

  task.spawn(async () => {
    while (!disposed) {
      await tick();
      if (disposed) {
        break;
      }
      await task.wait(TICK_S);
    }
  });

  try {
    ctx.Disposing.Connect(() => {
      disposed = true;
    });
  } catch (e) {
    // No dispose signal: the window closing ends the task.
  }

  return self;
};

module.exports = M;
