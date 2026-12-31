// Thin wrappers over the OpenCode HTTP API. Chat, sessions and messages are OpenCode's; this file only reads and
// sends. No chat store or queue is invented here.
//
// Functions that return a Luau pair (value, err) return a two-element array: [value, err].

const Model = require("./model");

/** @param {any} value */
function isTable(value) {
  return typeof value === "object" && value !== null;
}

/**
 * @param {{server: any, toast: any, t: (key: string, args?: object) => string, models?: any}} deps
 * @param {string} method
 * @param {string} path
 * @param {any} [body]
 * @param {number} [timeout]
 * @returns {Promise<[any, string|undefined]>}
 */
async function request(deps, method, path, body, timeout) {
  let response;
  if (deps != null && typeof deps.remoteChat === "function") {
    // Remote mode: the host server transport is pinned to the desktop's embedded
    // server, so agent/session calls go through the companion proxy instead.
    // remoteChat returns null when remote mode is off (fall through to local).
    response = await deps.remoteChat(method, path, body, timeout);
  }
  if (response == null) {
    if (timeout !== undefined && timeout !== null) {
      // The fork accepts { timeout } on RequestAsync. Official 1.13 does not; a thrown error falls back.
      let value;
      try {
        value = await deps.server.RequestAsync(method, path, body, { timeout });
      } catch (e) {
        value = undefined;
      }
      if (isTable(value)) {
        response = value;
      } else {
        response = await deps.server.RequestAsync(method, path, body);
      }
    } else {
      response = await deps.server.RequestAsync(method, path, body);
    }
  }
  if (!response.ok) {
    let reason = response.error;
    if (reason === undefined || reason === null || reason === "") {
      reason = String(response.status) + " " + String(response.text ?? "").slice(0, 200);
    }
    return [undefined, reason];
  }
  return [response.json, undefined];
}

/** @returns {[any[], string|undefined]} */
function agents(deps, version) {
  const resource = deps.server.Resource("/api/agent", version);
  if (resource.status === "error") {
    return [[], resource.error ?? "error"];
  }
  return [Model.listOf(resource.json), undefined];
}

/** @returns {[any[], string|undefined]} */
function messages(deps, sessionId, version) {
  const path = "/api/session/" + deps.server.EncodeUri(sessionId) + "/message?limit=100&order=desc";
  const resource = deps.server.Resource(path, version);
  if (resource.status === "error") {
    return [[], resource.error ?? "error"];
  }
  const list = Model.listOf(resource.json);
  // Newest first from the host; the callers read oldest first.
  return [[...list].reverse(), undefined];
}

/** @returns {Promise<[string|undefined, string|undefined]>} */
async function createSession(deps, agentId, directory) {
  const body = { agent: agentId };
  if (typeof directory === "string" && directory !== "") {
    body.location = { directory };
  }
  const [json, err] = await request(deps, "POST", "/api/session", body);
  if (err !== undefined) {
    return [undefined, err];
  }
  const id = Model.sessionIdOf(json);
  if (id === undefined || id === null) {
    return [undefined, deps.t("toast.noSession")];
  }
  return [id, undefined];
}

// Registers `directory` as a project, the same call the app makes when a folder is opened.
/** @returns {Promise<[{projectId: string, projectDirectory: string, canonical: string}|undefined, string|undefined]>} */
async function location(deps, directory) {
  const path = "/api/location?location%5Bdirectory%5D=" + deps.server.EncodeUri(directory);
  const [json, err] = await request(deps, "GET", path);
  if (err !== undefined) {
    return [undefined, err];
  }
  let data = json;
  if (isTable(data) && isTable(data.data)) {
    data = data.data;
  }
  if (!isTable(data)) {
    return [undefined, deps.t("workspace.notRegistered")];
  }
  let project = data.project;
  if (!isTable(project)) {
    project = {};
  }
  return [
    {
      projectId: typeof project.id === "string" ? project.id : "",
      projectDirectory: typeof project.directory === "string" ? project.directory : "",
      canonical: typeof project.canonical === "string" ? project.canonical : "",
    },
    undefined,
  ];
}

/** @returns {Promise<string|undefined>} */
async function renameProject(deps, projectId, name) {
  if (projectId === "") {
    return undefined;
  }
  const [, err] = await request(deps, "PATCH", "/api/project/" + deps.server.EncodeUri(projectId), { name });
  return err;
}

/** @returns {Promise<string|undefined>} */
async function renameSession(deps, sessionId, title) {
  const [, err] = await request(deps, "PATCH", "/api/session/" + deps.server.EncodeUri(sessionId), { title });
  return err;
}

/** @returns {Promise<string|undefined>} */
async function moveSession(deps, sessionId, directory) {
  const [, err] = await request(deps, "POST", "/api/session/" + deps.server.EncodeUri(sessionId) + "/move", { directory }, 90);
  return err;
}

// `files` (optional) are attachments as the prompt endpoint takes them: { uri: "data:<mime>;base64,...", mime, name }.
/** @returns {Promise<string|undefined>} */
async function send(deps, sessionId, text, meta, files) {
  const body = isTable(meta) ? { text, metadata: meta } : { text };
  if (Array.isArray(files) && files.length > 0) {
    body.files = files;
  }
  const [, err] = await request(deps, "POST", "/api/session/" + deps.server.EncodeUri(sessionId) + "/prompt", body);
  return err;
}

// Changes the model the session uses from its next model call on (POST /api/session/{id}/model).
/** @returns {Promise<string|undefined>} */
async function switchModel(deps, sessionId, providerId, modelId, variant) {
  const model = { providerID: providerId, id: modelId };
  if (typeof variant === "string" && variant !== "") {
    model.variant = variant;
  }
  const [, err] = await request(deps, "POST", "/api/session/" + deps.server.EncodeUri(sessionId) + "/model", { model });
  return err;
}

// Asks the server to fold the session's history into a summary (POST /api/session/{id}/compact). The official 1.13
// build does not serve the endpoint and answers 404: that arrives as an ordinary error, so nothing here depends on it
// existing. The caller decides what a failure means; init.js's proactive check ignores it and the panel shows it.
/** @returns {Promise<string|undefined>} */
async function compact(deps, sessionId) {
  const [, err] = await request(deps, "POST", "/api/session/" + deps.server.EncodeUri(sessionId) + "/compact", {});
  return err;
}

// What the next prompt costs and how much the model takes: [used, limit] in tokens. `used` is the last step's input
// plus both cache halves (what a prompt resends) and `limit` is the model's context window; either is 0 when the host
// does not know it, and callers render their own "unknown" instead of guessing.
/** @returns {[number, number]} */
function contextOf(deps, session) {
  if (!isTable(session)) {
    return [0, 0];
  }
  const usage = session.usage;
  let used = 0;
  if (isTable(usage)) {
    for (const key of ["input", "cacheRead", "cacheWrite"]) {
      const value = usage[key];
      if (typeof value === "number" && value > 0) {
        used += value;
      }
    }
  }
  let limit = 0;
  if (deps.models !== undefined && deps.models !== null && typeof session.providerId === "string" && typeof session.modelId === "string") {
    const info = deps.models.Get(session.providerId, session.modelId);
    if (isTable(info) && typeof info.contextLimit === "number") {
      limit = info.contextLimit;
    }
  }
  return [Math.floor(used), Math.floor(limit)];
}

/** @returns {Promise<string|undefined>} */
async function stop(deps, sessionId) {
  const [, err] = await request(deps, "POST", "/api/session/" + deps.server.EncodeUri(sessionId) + "/interrupt");
  return err;
}

/** @returns {Promise<string|undefined>} */
async function setAgent(deps, sessionId, agentId) {
  const [, err] = await request(deps, "POST", "/api/session/" + deps.server.EncodeUri(sessionId) + "/agent", { agent: agentId });
  return err;
}

/** @returns {Promise<[any|undefined, string|undefined]>} */
async function agent(deps, agentId) {
  const [json, err] = await request(deps, "GET", "/api/agent/" + deps.server.EncodeUri(agentId));
  if (err !== undefined) {
    return [undefined, err];
  }
  if (isTable(json) && isTable(json.data)) {
    return [json.data, undefined];
  }
  return [json, undefined];
}

/** @returns {[any[], string|undefined]} */
function skills(deps, version) {
  const resource = deps.server.Resource("/api/skill", version);
  if (resource.status === "error") {
    return [[], resource.error ?? "error"];
  }
  return [Model.listOf(resource.json), undefined];
}

/** The user's own rules about skills: OpenCode's `build` agent has them and no rule of a bot. */
/** @returns {any[]} */
function skillRules(deps, version) {
  const build = agents(deps, version)[0].find((agent) => agent?.id === "build");
  return Array.isArray(build?.permissions) ? build.permissions.filter((rule) => rule?.action === "skill") : [];
}

// The newest messages of a session, oldest first, read once (not cached): for the memory review.
/** @returns {Promise<[any[], string|undefined]>} */
async function recent(deps, sessionId, limit) {
  const [json, err] = await request(deps, "GET", "/api/session/" + deps.server.EncodeUri(sessionId) + "/message?limit=" + String(limit) + "&order=desc");
  if (err !== undefined) {
    return [[], err];
  }
  const list = Model.listOf(json);
  return [[...list].reverse(), undefined];
}

// OpenCode Automations: the routines tab reads and manages the host's own scheduler, not a plugin one.
/** @returns {[any[], string|undefined]} */
function automations(deps, directory, version) {
  let path = "/api/experimental/automation";
  if (typeof directory === "string" && directory !== "") {
    path = path + "?directory=" + deps.server.EncodeUri(directory);
  }
  const resource = deps.server.Resource(path, version);
  if (resource.status === "error") {
    return [[], resource.error ?? "error"];
  }
  return [Model.listOf(resource.json), undefined];
}

// The same list read once, not cached: a read that fails or takes long is an error, never an empty list.
/** @returns {Promise<[any[], string|undefined]>} */
async function automationsNow(deps, directory) {
  let path = "/api/experimental/automation";
  if (typeof directory === "string" && directory !== "") {
    path = path + "?directory=" + deps.server.EncodeUri(directory);
  }
  const [json, err] = await request(deps, "GET", path);
  return err !== undefined ? [[], err] : [Model.toList(Model.listOf(json)), undefined];
}

// A routine whose `runIn` is "subagent" addresses the bot's agent instead of its chat: the host starts an ephemeral
// session for the run, so the turn and its tool output never land in the bot's continuous conversation. The chat form
// is the original one, kept for existing routines.
// `extra` (optional) is what a routine made elsewhere may also carry: { model, expires }.
/** @returns {Promise<[string|undefined, string|undefined]>} returns [err, id] */
async function createAutomation(deps, name, prompt, trigger, sessionId, runIn, agentId, directory, extra) {
  // A subagent run still needs the bot's session as its parent: the host answers "subagent needs a session to be
  // its parent" when the body has no sessionID, whatever the action addresses.
  let to = { session: sessionId };
  if (runIn === "subagent" && typeof agentId === "string" && agentId !== "") {
    to = { subagent: agentId };
    if (typeof extra?.model === "string") {
      to.model = extra.model;
    }
  }
  const body = {
    name,
    sessionID: sessionId,
    trigger,
    action: { type: "prompt", prompt, to },
  };
  if (typeof directory === "string" && directory !== "") {
    body.directory = directory;
  }
  if (typeof extra?.expires === "number") {
    body.expires = new Date(extra.expires).toISOString();
  }
  const [json, err] = await request(deps, "POST", "/api/experimental/automation", body);
  let id = undefined;
  if (isTable(json)) {
    const data = isTable(json.data) ? json.data : json;
    id = data.id;
  }
  return [err, id];
}

// Changes a routine in place: its id, runs, pause and every field left out of `patch` stay.
/** @returns {Promise<string|undefined>} */
async function updateAutomation(deps, id, patch) {
  const [, err] = await request(deps, "PATCH", "/api/experimental/automation/" + deps.server.EncodeUri(id), patch);
  return err;
}

// Runs a routine now. The server answers a run that failed with the routine itself, so that is an error here.
/** @returns {Promise<string|undefined>} */
async function runAutomation(deps, id) {
  const [json, err] = await request(deps, "POST", "/api/experimental/automation/" + deps.server.EncodeUri(id) + "/run");
  if (err !== undefined) {
    return err;
  }
  const data = isTable(json) && isTable(json.data) ? json.data : json;
  if (isTable(data) && data.lastOutcome === "failed") {
    return typeof data.lastOutput === "string" && data.lastOutput !== "" ? data.lastOutput : deps.t("toast.routineFailed");
  }
  return undefined;
}

/** @returns {Promise<string|undefined>} */
async function automationAction(deps, action, id) {
  const [, err] = await request(deps, "POST", "/api/experimental/automation/" + deps.server.EncodeUri(id) + "/" + action);
  return err;
}

/** @returns {Promise<string|undefined>} */
async function deleteAutomation(deps, id) {
  const [, err] = await request(deps, "DELETE", "/api/experimental/automation/" + deps.server.EncodeUri(id));
  return err;
}

module.exports = {
  request,
  agents,
  messages,
  createSession,
  location,
  renameProject,
  renameSession,
  moveSession,
  send,
  switchModel,
  compact,
  contextOf,
  stop,
  setAgent,
  agent,
  skills,
  skillRules,
  recent,
  automations,
  automationsNow,
  createAutomation,
  updateAutomation,
  runAutomation,
  automationAction,
  deleteAutomation,
};
