// The folder a bot works in. OpenCode treats a directory as a project; the session created inside it shows under
// that project in the sidebar. The agent file and MEMORY.md stay where agentfile.js writes them.
//
// Process.RunAsync returns a Promise here, so defaultRoot and ensure are async (the Luau versions yielded).

const AgentFile = require("./agentfile");
const Model = require("./model");

const W = {};

const ENSURE = "New-Item -ItemType Directory -Force -Path $env:BOT_DIR | Out-Null";
const ENSURE_POSIX = "mkdir -p \"$BOT_DIR\"";

// The path helpers are synchronous, so they read the platform selected by W.setPlatform or refreshed by the two
// async helpers. Until then they keep the Windows behaviour they always had.
let platform = undefined;

function isWin() {
  return platform !== "linux";
}

function sep() {
  return isWin() ? "\\" : "/";
}

// Lua's string.lower only changes ASCII letters.
function asciiLower(text) {
  return text.replace(/[A-Z]+/g, (match) => match.toLowerCase());
}

// Returns [reason, stdout]: reason is undefined when the process succeeded.
async function run(process, script, env) {
  const spec = isWin()
    ? {
        program: "powershell",
        args: AgentFile.powershellArgs(script),
        env,
        timeout: 20,
      }
    : { program: "sh", args: ["-c", script], env, timeout: 20 };
  const out = await process.RunAsync(spec);
  if (out.ok) {
    return [undefined, out.stdout];
  }
  let reason = out.error;
  if (reason == null || reason === "") {
    reason = out.stderr.slice(0, 200);
  }
  return [reason, ""];
}

// Unknown values are ignored, as in AgentFile.setPlatform. In remote mode the value is the server's platform, which only
// decides how these paths are written: agentfile.js keeps running its scripts on this computer.
W.setPlatform = function setPlatform(value) {
  if (value === "macos") {
    platform = "linux"; // the sh backend and "/" paths, as in agentfile.js
  } else if (value === "windows" || value === "linux") {
    platform = value;
  }
  if (!AgentFile.isRemote()) {
    AgentFile.setPlatform(value);
  }
};

W.same = function same(a, b) {
  function norm(path) {
    if (!isWin()) {
      const p = path.replace(/\/+$/, "");
      return AgentFile.isMac() ? asciiLower(p) : p;
    }
    let p = path.replace(/\//g, "\\");
    p = p.replace(/\\+$/, "");
    return asciiLower(p);
  }
  return norm(a) === norm(b);
};

W.isAbsolute = function isAbsolute(path) {
  if (!isWin()) {
    // Only a "/" root is absolute: "~" is not expanded and a drive letter is just a name on Linux.
    return path.slice(0, 1) === "/";
  }
  if (/^[A-Za-z]:[\\/]/.test(path)) {
    return true;
  }
  return path.slice(0, 2) === "\\\\" || path.slice(0, 2) === "//";
};

W.join = function join(root, child) {
  const s = sep();
  const last = root.slice(-1);
  if (last === s || (isWin() && last === "/")) {
    return root + child;
  }
  return root + s + child;
};

// A folder name safe to append under the bots root: the agent id, which is a slug.
W.safeChild = function safeChild(name) {
  return /^[A-Za-z0-9\-]+$/.test(name);
};

W.defaultRoot = async function defaultRoot(process) {
  if (typeof AgentFile.isRemote === "function" && AgentFile.isRemote()) {
    const info = await AgentFile.remoteInfo();
    return info != null && typeof info.defaultRoot === "string" ? info.defaultRoot : "";
  }
  platform = await AgentFile.platform(process);
  const home = await AgentFile.home(process);
  if (home === "") {
    return "";
  }
  return home + sep() + "OpenCode Bots";
};

// Creates `path` and any missing parent. The path travels in the environment, not inside the script.
// Returns the error text, or undefined.
W.ensure = async function ensure(process, path) {
  if (path === "" || path.includes("\n") || path.includes("\r")) {
    return "bad path";
  }
  if (typeof AgentFile.isRemote === "function" && AgentFile.isRemote()) {
    const [err] = await AgentFile.remoteCall("POST", "/ensure-dir", { path });
    return err;
  }
  platform = await AgentFile.platform(process);
  const [err] = await run(process, isWin() ? ENSURE : ENSURE_POSIX, { BOT_DIR: path });
  return err;
};

W.trim = function trim(path) {
  let text = Model.trim(path);
  text = text.replace(isWin() ? /[\\/]+$/ : /\/+$/, "");
  return text;
};

module.exports = W;
