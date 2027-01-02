const Utf8 = require("./utf8");
// Writes a bot's files: its agent file (~/.config/opencode/agents/<agent>.md, which OpenCode reloads on change) and
// its memory (~/.config/opencode/bots/<agent>/MEMORY.md, topics/*.md and archive.md). The BotRecord is the source
// of truth; the files are regenerated from it. The write goes through the Process service (content as base64 over
// stdin; the bot id and config folder travel in the environment): Rune's Server requests carry JSON only, so the
// server's file API cannot take raw bytes. Windows uses PowerShell; Linux and macOS use sh and the
// tools both have.
//
// Process.RunAsync returns a Promise here, so home, write and remove are async (the Luau versions yielded).
// memoryDir never yields: render code calls it.

const Model = require("./model");

const F = {};

let home = undefined;
// Selected once, either by the host platform service through F.setPlatform or by the PowerShell probe below. It names
// the backend: "windows" is PowerShell and "linux" is sh, which macOS uses too.
let platform = undefined;
let mac = false;
// The host's Workspace service, for its file dialogs.
let dialogs = null;
// The resolved config folder for F.memoryDir, which cannot yield.
let configRoot = undefined;

const POSIX_HOME = "printf '%s' \"$HOME\"";
const POSIX_CONFIG = "printf '%s' \"${XDG_CONFIG_HOME:-$HOME/.config}/opencode\"";

// The POSIX scripts read the id and the config folder from the environment; ids, topic names and file contents are
// never interpolated into a script. The payload comes in on stdin, one tab-separated line per file.
const POSIX_GUARD = "set -eu; "
  + "id=$BOT_ID; "
  + "case \"$id\" in ''|.*|*/*|*[!A-Za-z0-9_.-]*) echo 'invalid agent id' >&2; exit 1 ;; esac; "
  + "base=$CONFIG_DIR; bots=$base/bots; agents=$base/agents; "
  + "case \"$bots/$id\" in \"$bots\"/*) : ;; *) echo 'path outside base' >&2; exit 1 ;; esac; ";

// put FILE BASE64: the bytes go to a file beside it that then takes its name, so a write cut short never leaves half a
// file, and a file that already has them is not touched (OpenCode reloads an agent file on every change). A symlinked
// file keeps being a link.
// Older macOS versions spell base64's -d as -D.
const POSIX_PUT = "dec=-d; printf 'QQ==' | base64 -d >/dev/null 2>&1 || dec=-D; "
  + "put() { t=\"$1.tmp-$$\"; "
  + "printf '%s' \"$2\" | base64 \"$dec\" > \"$t\" || { rm -f \"$t\"; echo 'write failed: '\"$1\" >&2; exit 1; }; "
  + "if cmp -s \"$t\" \"$1\" 2>/dev/null; then rm -f \"$t\"; "
  + "elif [ -L \"$1\" ]; then cat \"$t\" > \"$1\" || { rm -f \"$t\"; exit 1; }; rm -f \"$t\"; "
  + "else mv -f \"$t\" \"$1\" || { rm -f \"$t\"; exit 1; }; fi; }; ";

// Runs last in POSIX_WRITE, once the memory is on disk.
const POSIX_WRITE_AGENT = "if [ \"$agent\" -eq 1 ]; then "
  + "if [ -L \"$agents\" ]; then echo 'reparse point: '\"$agents\" >&2; exit 1; fi; "
  + "case \"$agents/$id.md\" in \"$agents\"/*) : ;; *) echo 'path outside base' >&2; exit 1 ;; esac; "
  + "mkdir -p \"$agents\"; "
  + "put \"$agents/$id.md\" \"$agentB64\"; "
  + "fi";

const POSIX_WRITE = POSIX_GUARD
  + POSIX_PUT
  + "dir=$bots/$id; topics=$dir/topics; memB64=; archB64=; agentB64=; topicsPack=; mem=0; arch=0; agent=0; tab=$(printf '\\t'); nl='\n'; names=$nl; "
  + "while IFS=\"$tab\" read -r kind name data || [ -n \"$kind\" ]; do "
  + "case \"$kind\" in "
  + "MEM) memB64=\"$name\"; mem=1 ;; "
  + "ARCHIVE) archB64=\"$name\"; arch=1 ;; "
  + "AGENT) agentB64=\"$name\"; agent=1 ;; "
  + "TOPIC) case \"$name\" in ''|.*|*/*|*[!A-Za-z0-9_.-]*) echo 'invalid topic file' >&2; exit 1 ;; esac; "
  + "names=\"$names$name$nl\"; topicsPack=\"$topicsPack$kind$tab$name$tab$data$nl\" ;; "
  + "*) echo 'unknown payload line' >&2; exit 1 ;; "
  + "esac; "
  + "done; "
  + "[ \"$mem\" -eq 1 ] && [ \"$arch\" -eq 1 ] || { echo 'missing memory payload' >&2; exit 1; }; "
  + "for d in \"$bots\" \"$dir\" \"$topics\"; do if [ -L \"$d\" ]; then echo 'reparse point: '\"$d\" >&2; exit 1; fi; done; "
  + "mkdir -p \"$topics\"; "
  + "for d in \"$dir\" \"$topics\"; do if [ -L \"$d\" ]; then echo 'reparse point: '\"$d\" >&2; exit 1; fi; done; "
  + "put \"$dir/MEMORY.md\" \"$memB64\"; "
  + "put \"$dir/archive.md\" \"$archB64\"; "
  + "if [ -n \"$topicsPack\" ]; then "
  + "printf '%s' \"$topicsPack\" | while IFS=\"$tab\" read -r kind name data || [ -n \"$kind\" ]; do "
  + "put \"$topics/$name\" \"$data\"; "
  + "done || { echo 'topic write failed' >&2; exit 1; }; "
  + "fi; "
  // Only now the topics the bot no longer has: a failure above leaves the old ones in place.
  + "for f in \"$topics\"/*.md; do case \"$names\" in *\"$nl${f##*/}$nl\"*) : ;; *) rm -f \"$f\" ;; esac; done; "
  + POSIX_WRITE_AGENT;

const POSIX_REMOVE = POSIX_GUARD
  + "dir=$bots/$id; topics=$dir/topics; "
  + "for d in \"$bots\" \"$agents\" \"$dir\" \"$topics\"; do if [ -L \"$d\" ]; then echo 'reparse point: '\"$d\" >&2; exit 1; fi; done; "
  + "case \"$agents/$id.md\" in \"$agents\"/*) : ;; *) echo 'path outside base' >&2; exit 1 ;; esac; "
  + "rm -f \"$agents/$id.md\" \"$agents/$id.md\".tmp-* \"$dir/MEMORY.md\" \"$dir/archive.md\" \"$dir\"/*.tmp-*; "
  + "if [ -d \"$topics\" ]; then rm -f \"$topics\"/*.md \"$topics\"/*.tmp-*; rmdir \"$topics\" 2>/dev/null || :; fi; "
  + "rmdir \"$dir\" 2>/dev/null || :";

// An agent id safe to use as one path segment below: 1-64 chars of letters, digits, "_", "-" and ".", starting with a
// letter or digit (so never "." or "..") and with no separators. Adopted agents may use capitals or dots; adopted or
// hand-edited records may carry anything, so every entry point checks it.
function validAgentId(id) {
  if (typeof id !== "string" || id.length < 1 || id.length > 64) {
    return false;
  }
  return /^[A-Za-z0-9][A-Za-z0-9_.\-]*$/.test(id);
}

// Every destination is resolved and checked against its base: anything outside it throws instead of being written or
// deleted. The id and the contents still travel by environment/stdin, never interpolated into the script.
const CHECK = "function Check($base, $p) { $root = [IO.Path]::GetFullPath($base) + [IO.Path]::DirectorySeparatorChar; "
  + "$full = [IO.Path]::GetFullPath($p); "
  + "if ($full.Length -le $root.Length -or -not $full.StartsWith($root, [StringComparison]::OrdinalIgnoreCase)) { "
  + "throw ('path outside base: ' + $full) }; return $full }; ";

// [Console]::In and Out use the console's code page, which breaks accents in names and texts: both sides are UTF-8.
const TEXT_IO = "$utf8 = New-Object Text.UTF8Encoding($false); "
  + "function ReadIn { return (New-Object IO.StreamReader([Console]::OpenStandardInput(), $utf8)).ReadToEnd() }; "
  + "function WriteOut($text) { $b = $utf8.GetBytes([string]$text); $o = [Console]::OpenStandardOutput(); $o.Write($b, 0, $b.Length); $o.Flush() }; ";

const HOME_WINDOWS = TEXT_IO + "WriteOut $env:USERPROFILE";

// The same as POSIX_PUT. The copy is for a file another program holds open in a way that only allows writing to it.
const PUT = "function Put($p, $b64) { "
  + "$bytes = [Convert]::FromBase64String($b64); "
  + "$there = [IO.File]::Exists($p); "
  + "if ($there -and [Convert]::ToBase64String([IO.File]::ReadAllBytes($p)) -ceq [Convert]::ToBase64String($bytes)) { return }; "
  + "if ($there -and ([IO.File]::GetAttributes($p) -band [IO.FileAttributes]::ReparsePoint) -ne 0) { [IO.File]::WriteAllBytes($p, $bytes); return }; "
  + "$tmp = $p + '.tmp-' + $PID; "
  + "try { [IO.File]::WriteAllBytes($tmp, $bytes); "
  + "if (-not $there) { [IO.File]::Move($tmp, $p) } "
  + "else { try { [IO.File]::Replace($tmp, $p, [NullString]::Value) } catch { [IO.File]::Copy($tmp, $p, $true) } } } "
  + "finally { [IO.File]::Delete($tmp) } }; ";

const WRITE = "$ErrorActionPreference = 'Stop'; "
  + "$c = Join-Path $env:USERPROFILE '.config\\opencode'; "
  + "$a = Join-Path $c 'agents'; "
  + "$bots = Join-Path $c 'bots'; "
  + CHECK
  + TEXT_IO
  + PUT
  + "$m = Check $bots (Join-Path $bots $env:BOT_ID); "
  + "$topics = Check $bots (Join-Path $m 'topics'); "
  + "$mem = Check $bots (Join-Path $m 'MEMORY.md'); "
  + "$archive = Check $bots (Join-Path $m 'archive.md'); "
  + "$agent = Check $a (Join-Path $a ($env:BOT_ID + '.md')); "
  + "foreach ($d in @($m, $topics)) { if (Test-Path -LiteralPath $d) { if (((Get-Item -LiteralPath $d).Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw ('reparse point: ' + $d) } } }; "
  + "New-Item -ItemType Directory -Force -Path $a, $topics | Out-Null; "
  + "$pack = ReadIn; "
  + "$memB64 = $null; $archB64 = $null; $agentB64 = $null; $topicLines = @(); "
  + "foreach ($line in ($pack -split \"`n\")) { "
  + "$f = $line -split \"`t\", 3; "
  + "if ($f.Count -eq 2 -and $f[0] -eq 'MEM') { $memB64 = $f[1] } "
  + "elseif ($f.Count -eq 2 -and $f[0] -eq 'ARCHIVE') { $archB64 = $f[1] } "
  + "elseif ($f.Count -eq 2 -and $f[0] -eq 'AGENT') { $agentB64 = $f[1] } "
  + "elseif ($f.Count -eq 3 -and $f[0] -eq 'TOPIC') { $topicLines += ,$f } }; "
  + "if ($null -eq $memB64 -or $null -eq $archB64) { throw 'missing memory payload' }; "
  + "Put $mem $memB64; "
  + "Put $archive $archB64; "
  + "$kept = @(); "
  + "foreach ($f in $topicLines) { $file = Check $bots (Join-Path $topics $f[1]); $kept += $file; Put $file $f[2] }; "
  // Only now the topics the bot no longer has: a failure above leaves the old ones in place.
  + "Get-ChildItem -LiteralPath $topics -Filter *.md -File -ErrorAction SilentlyContinue | ForEach-Object { $f = Check $topics $_.FullName; if ($kept -notcontains $f) { Remove-Item -LiteralPath $f -Force } }; "
  + "if ($null -ne $agentB64) { Put $agent $agentB64 }";

// Only the files this plugin writes: MEMORY.md, archive.md and topics/*.md. The folders go only if they end empty.
const REMOVE = "$ErrorActionPreference = 'Stop'; "
  + "$c = Join-Path $env:USERPROFILE '.config\\opencode'; "
  + "$agents = Join-Path $c 'agents'; "
  + "$bots = Join-Path $c 'bots'; "
  + CHECK
  + "$agent = Check $agents (Join-Path $agents ($env:BOT_ID + '.md')); "
  + "Remove-Item -LiteralPath $agent -Force -ErrorAction SilentlyContinue; "
  + "$m = Check $bots (Join-Path $bots $env:BOT_ID); "
  + "$topics = Check $m (Join-Path $m 'topics'); "
  + "foreach ($d in @($m, $topics)) { if (Test-Path -LiteralPath $d) { if (((Get-Item -LiteralPath $d).Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw ('reparse point: ' + $d) } } }; "
  + "foreach ($f in @((Join-Path $m 'MEMORY.md'), (Join-Path $m 'archive.md'))) { $f = Check $m $f; Remove-Item -LiteralPath $f -Force -ErrorAction SilentlyContinue }; "
  + "if (Test-Path -LiteralPath $topics) { Get-ChildItem -LiteralPath $topics -Filter *.md -File -ErrorAction SilentlyContinue | ForEach-Object { $f = Check $topics $_.FullName; Remove-Item -LiteralPath $f -Force }; "
  + "if (-not (Get-ChildItem -LiteralPath $topics -Force -ErrorAction SilentlyContinue)) { Remove-Item -LiteralPath $topics -Force -ErrorAction SilentlyContinue } }; "
  + "if (-not (Get-ChildItem -LiteralPath $m -Force -ErrorAction SilentlyContinue)) { Remove-Item -LiteralPath $m -Force -ErrorAction SilentlyContinue }";

// PowerShell must not receive scripts via -Command: powershell.exe re-parses its own
// command line, and embedded double quotes (the newline/tab splits in the writers below)
// truncate the script there, leaving it waiting on stdin forever. -EncodedCommand
// (UTF-16LE base64) contains no quotes at all, so no quoting layer can mangle it.
// Execution policy does not apply to inline commands, so Bypass goes with the switch.
const encoded = new Map(); // the scripts are constants: each is encoded once

F.powershellArgs = function powershellArgs(script) {
  let text = encoded.get(script);
  if (text == null) {
    const bytes = new Array(script.length * 2);
    for (let i = 0; i < script.length; i++) {
      const code = script.charCodeAt(i);
      bytes[i * 2] = code & 255;
      bytes[i * 2 + 1] = (code >> 8) & 255;
    }
    text = Utf8.base64Bytes(bytes);
    encoded.set(script, text);
  }
  return ["-NoProfile", "-NonInteractive", "-EncodedCommand", text];
};

// --- Remote backend: bot files on the connected OpenCode server's machine ---
// When a companion URL is configured (Settings > Bots), writes go over HTTP to the
// bots-remote server on the VPS instead of local shell spawns, so the agent and
// memory files land where the connected server reads them. The companion reports
// its home/config paths; those replace the local ones for every path built here.
let httpService = null;
let remote = null; // { url, token }
let remoteInfoPromise = null;

F.setHttp = function setHttp(http) {
  httpService = http && typeof http.FetchAsync === "function" ? http : null;
};

F.setRemote = function setRemote(cfg) {
  const url = cfg && typeof cfg.url === "string" ? cfg.url.replace(/\/+$/, "") : "";
  remote = url !== "" ? { url, token: typeof cfg.token === "string" ? cfg.token : "" } : null;
  remoteInfoPromise = null;
  // Reset on every call, not only when enabling: after clearing the URL the
  // cached VPS home/config paths must not keep building paths for local writes.
  home = undefined;
  configRoot = undefined;
};

F.isRemote = function isRemote() {
  return remote != null;
};

async function remoteCall(method, path, body) {
  if (!remote || !httpService) {
    return ["remote bots server is not configured", undefined];
  }
  const spec = { url: remote.url + path, method, timeout: method === "GET" ? 10 : 30, headers: { "x-bots-token": remote.token } };
  if (method !== "GET") {
    spec.json = body != null ? body : {};
  }
  try {
    const answer = await httpService.FetchAsync(spec);
    if (answer == null || answer.ok !== true) {
      const reason =
        (answer != null && answer.json != null && typeof answer.json.error === "string" && answer.json.error) ||
        (answer != null ? String(answer.status) : "error");
      return [String(reason).slice(0, 200), undefined];
    }
    return [undefined, answer.json];
  } catch (e) {
    return [String(e != null && e.message ? e.message : e).slice(0, 200), undefined];
  }
}

F.remoteCall = remoteCall;

// One OpenCode API call proxied through the companion (POST /oc): the companion
// forwards it to the serve process on the bot files' machine with that server's
// own password, so the plugin's server calls land on the connected server's
// machine instead of the desktop's embedded one. Returns null when remote mode
// is off (the caller then falls back to the host server transport), otherwise a
// { ok, status, json, text, error } shaped like the host response.
F.remoteOpenCodeCall = async function remoteOpenCodeCall(method, path, body, timeout) {
  if (!remote || !httpService) {
    return null;
  }
  const spec = {
    url: remote.url + "/oc",
    method: "POST",
    timeout: timeout != null ? timeout : 30,
    headers: { "x-bots-token": remote.token },
    json: { method, path, body: body != null ? body : null },
  };
  try {
    const answer = await httpService.FetchAsync(spec);
    const envelope = answer != null ? answer.json : null;
    if (answer == null || envelope == null || typeof envelope.status !== "number") {
      const reason =
        (envelope != null && typeof envelope.error === "string" && envelope.error) ||
        (answer != null ? String(answer.status) : "error");
      return { ok: false, status: answer != null ? answer.status : 0, error: String(reason).slice(0, 200) };
    }
    const status = envelope.status;
    const upstreamBody = envelope.body;
    const ok = status >= 200 && status < 300;
    return {
      ok,
      status,
      json: upstreamBody != null && typeof upstreamBody === "object" ? upstreamBody : undefined,
      text: typeof upstreamBody === "string" ? upstreamBody : undefined,
      error: ok
        ? undefined
        : upstreamBody != null && typeof upstreamBody === "object" && typeof upstreamBody.error === "string"
          ? upstreamBody.error
          : upstreamBody != null && typeof upstreamBody === "object" && typeof upstreamBody.message === "string"
            ? upstreamBody.message
            : undefined,
    };
  } catch (e) {
    return { ok: false, status: 0, error: String(e != null && e.message ? e.message : e).slice(0, 200) };
  }
};

F.remoteInfo = async function remoteInfo() {
  if (!remote) return null;
  if (remoteInfoPromise == null) {
    remoteInfoPromise = (async () => {
      const [err, json] = await remoteCall("GET", "/health");
      if (err != null || json == null || typeof json.configDir !== "string") {
        remoteInfoPromise = null; // not cached: the tunnel may come up later
        return null;
      }
      return json;
    })();
  }
  return remoteInfoPromise;
};


// Unknown values are ignored: callers pass the host's platform string, which may be "web". "linux" does not clear the
// macOS mark: init.js passes the backend's name back in later on.
F.setPlatform = function setPlatform(value) {
  if (value === "macos") {
    platform = "linux";
    mac = true;
  } else if (value === "windows" || value === "linux") {
    platform = value;
  }
};

// Whether the bots' files are on a Mac, whose disks take "Bots" and "bots" as the same folder.
F.isMac = function isMac() {
  return mac && remote == null;
};

F.setDialogs = function setDialogs(workspace) {
  dialogs = workspace ?? null;
};

// PowerShell works on Windows even where Git Bash is installed, so it stays the probe. It is also installed on many
// Linux hosts, so the script checks $env:OS and exits non-zero there; a successful launch alone no longer means Windows.
F.localPlatform = async function detectPlatform(process) {
  if (platform == null) {
    const out = await process.RunAsync({
      program: "powershell",
      args: F.powershellArgs("exit [int]($env:OS -ne 'Windows_NT')"),
      timeout: 20,
    });
    platform = out.ok ? "windows" : "linux";
  }
  return platform;
};

// The backend platform: the companion server's platform in remote mode (paths the
// plugin builds must match the server filesystem), the local OS otherwise.
F.platform = async function platform(process) {
  if (remote != null) {
    const info = await F.remoteInfo();
    return info != null && typeof info.platform === "string" ? info.platform : "linux";
  }
  return F.localPlatform(process);
};

// Runs a script on this computer, also in remote mode, where F.platform is the server's. Returns [reason, stdout]:
// reason is undefined when the process succeeded.
async function run(process, script, env, input, timeout) {
  const spec = (await F.localPlatform(process)) === "windows"
    ? { program: "powershell", args: F.powershellArgs(script), env, timeout: timeout ?? 20 }
    : { program: "sh", args: ["-c", script], env, timeout: timeout ?? 20 };
  if (input != null) {
    spec.stdin = input;
  }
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

function runStdin(process, script, env, input) {
  return run(process, script, env, input, 30);
}

// The user's config folder. F.home also fills configRoot so the synchronous memoryDir sees the XDG override.
F.configDir = async function configDir(process) {
  if (remote != null) {
    const info = await F.remoteInfo();
    if (info != null) {
      configRoot = info.configDir;
      return info.configDir;
    }
    return "~/.config/opencode";
  }
  if ((await F.platform(process)) === "windows") {
    const folder = await F.home(process);
    if (folder === "") {
      return "~/.config/opencode";
    }
    configRoot = folder + "\\.config\\opencode";
    return configRoot;
  }
  const [err, text] = await run(process, POSIX_CONFIG, {});
  if (err != null || text === "") {
    // Display text only: configRoot stays unset, so no POSIX script receives a literal "~" as CONFIG_DIR.
    return "~/.config/opencode";
  }
  configRoot = text;
  return configRoot;
};

// The user's home folder, once.
F.home = async function homeFolder(process) {
  if (remote != null) {
    if (home == null) {
      const info = await F.remoteInfo();
      if (info == null) return "";
      home = info.home || "";
      configRoot = info.configDir;
    }
    return home;
  }
  if (home == null) {
    const isWindows = (await F.platform(process)) === "windows";
    const [err, text] = await run(process, isWindows ? HOME_WINDOWS : POSIX_HOME, {});
    const found = err == null ? Model.trim(text) : "";
    if (found === "") {
      return ""; // not kept: the next caller asks again
    }
    home = found;
    if (isWindows) {
      configRoot = home + "\\.config\\opencode";
    } else {
      await F.configDir(process);
    }
  }
  return home;
};

// Never yields: render code calls it. F.home must have run once (init does it in a task).
F.memoryDir = function memoryDir(_process, agentId) {
  // An invalid id never maps to the shared bots folder: that path is granted to the agent in its prompt rules.
  const segment = validAgentId(agentId) ? agentId : "_invalid";
  const base = configRoot ?? "";
  if (base === "") {
    return "~/.config/opencode/bots/" + segment;
  }
  const sep = base.includes("\\") ? "\\" : "/";
  return base + sep + "bots" + sep + segment;
};

// Writes MEMORY.md for every bot, and the agent file for bots the plugin owns.
// Returns the error text, or undefined when everything was written.
F.write = async function write(process, bot, main, options) {
  if (!validAgentId(bot.agentId)) {
    return "invalid agent id";
  }
  if (remote != null) {
    const info = await F.remoteInfo();
    if (info == null) {
      return "remote bots server unreachable";
    }
    configRoot = info.configDir;
    const [err] = await remoteCall("POST", "/write-pack", { botId: bot.agentId, pack: Model.writePack(bot) });
    if (err != null) {
      return err;
    }
    if (bot.owned === true) {
      const text = Model.agentMarkdown(bot, F.memoryDir(process, bot.agentId), main, options);
      if (Utf8.byteLength(text) > 512000) {
        return "agent prompt is too large";
      }
      const [agentErr] = await remoteCall("POST", "/write-agent", { agentId: bot.agentId, contentBase64: Model.base64(text) });
      return agentErr;
    }
    return undefined;
  }
  await F.home(process);
  const isWindows = (await F.platform(process)) === "windows";
  const env = { BOT_ID: bot.agentId };
  if (!isWindows) {
    await F.configDir(process);
  }
  // Without it the agent file would name "~" in its permissions and prompt instead of the real folder.
  if (configRoot == null || configRoot === "") {
    return "no config folder";
  }
  if (!isWindows) {
    env.CONFIG_DIR = configRoot;
  }
  let pack = Model.writePack(bot);
  let tooLarge = false;
  if (bot.owned === true) {
    const text = Model.agentMarkdown(bot, F.memoryDir(process, bot.agentId), main, options);
    tooLarge = Utf8.byteLength(text) > 512000;
    if (!tooLarge) {
      pack += "\nAGENT\t" + Model.base64(text);
    }
  }
  const [err] = await runStdin(process, isWindows ? WRITE : POSIX_WRITE, env, pack);
  return err ?? (tooLarge ? "agent prompt is too large" : undefined);
};

F.remove = async function remove(process, agentId) {
  if (!validAgentId(agentId)) {
    return "invalid agent id";
  }
  if (remote != null) {
    const [err] = await remoteCall("POST", "/remove", { agentId });
    return err;
  }
  const isWindows = (await F.platform(process)) === "windows";
  const env = { BOT_ID: agentId };
  if (!isWindows) {
    await F.configDir(process);
    if (configRoot == null || configRoot === "") {
      return "no config folder";
    }
    env.CONFIG_DIR = configRoot;
  }
  const [err] = await run(process, isWindows ? REMOVE : POSIX_REMOVE, env);
  return err;
};

// --- Knowledge documents, bot-owned skills, and shareable templates ---

function validSkillId(id) {
  return typeof id === "string" && id.length >= 1 && id.length <= 64 && /^[a-z0-9][a-z0-9-]*$/.test(id);
}

// The host ends a process at its timeout, and with it a dialog the user is still looking at.
const DIALOG_TIMEOUT = 1800;

const WIN_PICK_FILES = "$ErrorActionPreference = 'Stop'; "
  + TEXT_IO
  + "Add-Type -AssemblyName System.Windows.Forms; "
  + "$d = New-Object System.Windows.Forms.OpenFileDialog; "
  + "$d.Title = $env:PICK_TITLE; "
  + "$d.Filter = $env:PICK_FILTER; "
  + "$d.Multiselect = ($env:PICK_MULTI -eq '1'); "
  + "if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { "
  + "WriteOut (($d.FileNames | ConvertTo-Json -Compress)) }";

const WIN_SAVE_FILE = "$ErrorActionPreference = 'Stop'; "
  + TEXT_IO
  + "Add-Type -AssemblyName System.Windows.Forms; "
  + "$d = New-Object System.Windows.Forms.SaveFileDialog; "
  + "$d.Title = $env:PICK_TITLE; "
  + "$d.Filter = $env:PICK_FILTER; "
  + "$d.FileName = $env:PICK_DEFAULT; "
  + "if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { "
  + "WriteOut ($d.FileName) }";

const WIN_WRITE_KNOWLEDGE = "$ErrorActionPreference = 'Stop'; "
  + "$c = Join-Path $env:USERPROFILE '.config\\opencode'; "
  + "$bots = Join-Path $c 'bots'; "
  + CHECK
  + TEXT_IO
  + PUT
  + "$dir = Check $bots (Join-Path $bots $env:BOT_ID); "
  + "$k = Check $bots (Join-Path $dir 'knowledge'); "
  + "New-Item -ItemType Directory -Force -Path $k | Out-Null; "
  + "$pack = ReadIn; "
  + "foreach ($line in ($pack -split \"`n\")) { "
  + "$f = $line -split \"`t\", 2; "
  + "if ($f.Count -eq 2 -and $f[0] -ne '') { "
  + "$dest = Check $k (Join-Path $k $f[0]); "
  + "Put $dest $f[1] } }";

const POSIX_WRITE_KNOWLEDGE = POSIX_GUARD
  + POSIX_PUT
  + "k=$bots/$id/knowledge; tab=$(printf '\\t'); "
  + "mkdir -p \"$k\"; "
  + "while IFS=\"$tab\" read -r name data || [ -n \"$name\" ]; do "
  + "case \"$name\" in ''|.*|*/*|*[!A-Za-z0-9_.-]*) echo 'invalid file' >&2; exit 1 ;; esac; "
  + "put \"$k/$name\" \"$data\"; "
  + "done";

const WIN_REMOVE_KNOWLEDGE = "$ErrorActionPreference = 'Stop'; "
  + "$c = Join-Path $env:USERPROFILE '.config\\opencode'; "
  + "$bots = Join-Path $c 'bots'; "
  + CHECK
  + TEXT_IO
  + PUT
  + "$dir = Check $bots (Join-Path $bots $env:BOT_ID); "
  + "$k = Check $bots (Join-Path $dir 'knowledge'); "
  + "$target = Check $k (Join-Path $k $env:DOC_NAME); "
  + "Remove-Item -LiteralPath $target -Force -ErrorAction SilentlyContinue; "
  + "$idx = Check $k (Join-Path $k 'index.md'); "
  + "$b64 = ReadIn; "
  + "if ($b64 -ne '') { Put $idx $b64 }";

const POSIX_REMOVE_KNOWLEDGE = POSIX_GUARD
  + POSIX_PUT
  + "k=$bots/$id/knowledge; "
  + "case \"$DOC_NAME\" in ''|.*|*/*|*[!A-Za-z0-9_.-]*) echo 'invalid file' >&2; exit 1 ;; esac; "
  + "rm -f \"$k/$DOC_NAME\"; "
  + "IFS= read -r b64 || :; "
  + "if [ -n \"$b64\" ]; then mkdir -p \"$k\"; put \"$k/index.md\" \"$b64\"; fi";

const WIN_READ_KNOWLEDGE = "$ErrorActionPreference = 'Stop'; "
  + "$c = Join-Path $env:USERPROFILE '.config\\opencode'; "
  + "$bots = Join-Path $c 'bots'; "
  + CHECK
  + TEXT_IO
  + "$dir = Check $bots (Join-Path $bots $env:BOT_ID); "
  + "$k = Check $bots (Join-Path $dir 'knowledge'); "
  + "$out = @(); "
  + "if (Test-Path -LiteralPath $k) { "
  + "Get-ChildItem -LiteralPath $k -File | Where-Object { $_.Name -ne 'index.md' -and $_.Length -le 524288 } | Sort-Object Name | ForEach-Object { "
  + "$out += @{ name = $_.Name; size = [int]$_.Length; content = [IO.File]::ReadAllText($_.FullName, [Text.UTF8Encoding]::new($false)) } } }; "
  + "WriteOut (($out | ConvertTo-Json -Compress))";

const WIN_IMPORT_FILES = "$ErrorActionPreference = 'Stop'; "
  + "$c = Join-Path $env:USERPROFILE '.config\\opencode'; "
  + "$bots = Join-Path $c 'bots'; "
  + CHECK
  + TEXT_IO
  + PUT
  + "$dir = Check $bots (Join-Path $bots $env:BOT_ID); "
  + "$k = Check $bots (Join-Path $dir 'knowledge'); "
  + "New-Item -ItemType Directory -Force -Path $k | Out-Null; "
  + "$items = ReadIn | ConvertFrom-Json; "
  + "$out = @(); "
  + "foreach ($it in @($items)) { "
  + "$src = [string]$it.src; $name = [string]$it.name; "
  + "if (-not (Test-Path -LiteralPath $src)) { continue }; "
  + "$fi = Get-Item -LiteralPath $src; "
  + "if ($fi.Length -gt 524288) { throw ('file too large (max 512 KB): ' + $fi.Name) }; "
  + "$text = [IO.File]::ReadAllText($src, [Text.UTF8Encoding]::new($false)); "
  + "$dest = Check $k (Join-Path $k $name); "
  + "Put $dest ([Convert]::ToBase64String($utf8.GetBytes($text))); "
  + "$out += @{ name = $name; size = [int]$fi.Length; content = $text } }; "
  + "WriteOut (($out | ConvertTo-Json -Compress))";

const WIN_WRITE_SKILL = "$ErrorActionPreference = 'Stop'; "
  + "$c = Join-Path $env:USERPROFILE '.config\\opencode'; "
  + "$skills = Join-Path $c 'skills'; "
  + CHECK
  + TEXT_IO
  + PUT
  + "$dir = Check $skills (Join-Path $skills $env:SKILL_ID); "
  + "New-Item -ItemType Directory -Force -Path $dir | Out-Null; "
  + "$file = Check $dir (Join-Path $dir 'SKILL.md'); "
  + "$b64 = ReadIn; "
  + "Put $file $b64";

const POSIX_WRITE_SKILL = "set -eu; "
  + POSIX_PUT
  + "case \"$SKILL_ID\" in ''|.*|*/*|*[!a-z0-9-]*) echo 'invalid skill id' >&2; exit 1 ;; esac; "
  + "dir=$CONFIG_DIR/skills/$SKILL_ID; mkdir -p \"$dir\"; "
  + "IFS= read -r b64 || :; "
  + "put \"$dir/SKILL.md\" \"$b64\"";

const WIN_REMOVE_SKILL = "$ErrorActionPreference = 'Stop'; "
  + "$c = Join-Path $env:USERPROFILE '.config\\opencode'; "
  + "$skills = Join-Path $c 'skills'; "
  + CHECK
  + "$dir = Check $skills (Join-Path $skills $env:SKILL_ID); "
  + "if (Test-Path -LiteralPath $dir) { Remove-Item -LiteralPath $dir -Recurse -Force }";

const POSIX_REMOVE_SKILL = "set -eu; "
  + "case \"$SKILL_ID\" in ''|.*|*/*|*[!a-z0-9-]*) echo 'invalid skill id' >&2; exit 1 ;; esac; "
  + "rm -rf \"$CONFIG_DIR/skills/$SKILL_ID\"";

const WIN_WRITE_FILE = "$ErrorActionPreference = 'Stop'; "
  + TEXT_IO
  + "$b64 = ReadIn; "
  + "[IO.File]::WriteAllBytes($env:TARGET_FILE, [Convert]::FromBase64String($b64))";

const WIN_READ_FILE = "$ErrorActionPreference = 'Stop'; "
  + TEXT_IO
  + "$fi = Get-Item -LiteralPath $env:TARGET_FILE; "
  + "if ($fi.Length -gt 2097152) { throw 'template file too large (max 2 MB)' }; "
  + "WriteOut ([IO.File]::ReadAllText($env:TARGET_FILE, [Text.UTF8Encoding]::new($false)))";

const POSIX_READ_FILE = "set -eu; "
  + "[ -f \"$TARGET_FILE\" ] || { echo 'not a file' >&2; exit 1; }; "
  + "size=$(wc -c < \"$TARGET_FILE\"); "
  + "[ \"$((size))\" -le 2097152 ] || { echo 'file too large (max 2 MB)' >&2; exit 1; }; "
  + "cat \"$TARGET_FILE\"";

const POSIX_WRITE_FILE = "set -eu; "
  + POSIX_PUT
  + "IFS= read -r b64 || [ -n \"$b64\" ]; "
  + "put \"$TARGET_FILE\" \"$b64\"";

// One name a line. Each file is read afterwards on its own: the plugin has no base64 decoder to take them all at once.
const POSIX_LIST_KNOWLEDGE = POSIX_GUARD
  + "for f in \"$bots/$id/knowledge\"/*; do [ -f \"$f\" ] || continue; "
  + "case \"${f##*/}\" in index.md|*.tmp-*) continue ;; esac; "
  + "size=$(wc -c < \"$f\"); [ \"$((size))\" -le 524288 ] || continue; "
  + "printf '%s\\n' \"${f##*/}\"; done";

// The two files of Connections, one base64 line each: the document (it holds app keys, so only the user may read it on
// POSIX) and the server half. An empty document removes both.
const WIN_WRITE_CONNECTIONS = "$ErrorActionPreference = 'Stop'; "
  + "$c = Join-Path $env:USERPROFILE '.config\\opencode'; "
  + CHECK
  + TEXT_IO
  + PUT
  + "$own = Check $c (Join-Path $c 'rune-bots'); "
  + "$plugins = Check $c (Join-Path $c 'plugins'); "
  + "$doc = Check $own (Join-Path $own 'connections.json'); "
  + "$js = Check $plugins (Join-Path $plugins 'rune-bots-connections.js'); "
  + "$pack = (ReadIn) -split \"`n\"; "
  + "if ($pack[0] -eq '') { "
  + "foreach ($f in @($js, $doc)) { if (Test-Path -LiteralPath $f) { Remove-Item -LiteralPath $f -Force } } "
  + "} else { "
  + "New-Item -ItemType Directory -Force -Path $own, $plugins | Out-Null; "
  + "Put $doc $pack[0]; Put $js $pack[1] }";

const POSIX_WRITE_CONNECTIONS = "set -eu; umask 077; "
  + POSIX_PUT
  + "doc=$CONFIG_DIR/rune-bots/connections.json; js=$CONFIG_DIR/plugins/rune-bots-connections.js; "
  + "IFS= read -r docB64 || :; IFS= read -r jsB64 || :; "
  + "if [ -z \"$docB64\" ]; then rm -f \"$js\" \"$doc\"; else "
  + "mkdir -p \"$CONFIG_DIR/rune-bots\" \"$CONFIG_DIR/plugins\"; "
  + "put \"$doc\" \"$docB64\"; put \"$js\" \"$jsB64\"; fi";

async function baseEnv(process, extra) {
  await F.home(process);
  const isWindows = (await F.platform(process)) === "windows";
  const env = Object.assign({}, extra);
  if (!isWindows) {
    await F.configDir(process);
    if (configRoot == null || configRoot === "") {
      return [undefined, isWindows, "no config folder"];
    }
    env.CONFIG_DIR = configRoot;
  }
  return [env, isWindows, undefined];
}

F.pickFiles = async function pickFiles(process, opts) {
  const isWindows = (await F.localPlatform(process)) === "windows";
  if (!isWindows) {
    if (dialogs == null || typeof dialogs.PickFileAsync !== "function") {
      return [[], "This version of OpenCode has no file picker; paste a note or template instead."];
    }
    const picked = await dialogs.PickFileAsync({ title: opts?.title || "Select files", multiple: opts?.multi !== false, extensions: opts?.extensions });
    return [Array.isArray(picked) ? picked : [], undefined];
  }
  const title = (opts && opts.title) || "Select files";
  const filter = (opts && opts.filter) || "Documents (*.md;*.txt;*.json;*.yaml;*.yml;*.csv;*.toml)|*.md;*.txt;*.json;*.yaml;*.yml;*.csv;*.toml|All files (*.*)|*.*";
  const multi = opts && opts.multi === false ? "0" : "1";
  const [err, text] = await run(process, WIN_PICK_FILES, { PICK_TITLE: title, PICK_FILTER: filter, PICK_MULTI: multi }, undefined, DIALOG_TIMEOUT);
  if (err != null) {
    return [[], err];
  }
  if (!text || text.trim() === "") {
    return [[], undefined];
  }
  try {
    const parsed = JSON.parse(text);
    const list = Array.isArray(parsed) ? parsed : typeof parsed === "string" ? [parsed] : [];
    return [list, undefined];
  } catch (e) {
    return [[], "Could not parse selected files"];
  }
};

// Asks where to save `content` and saves it there. Returns [saved, reason]; closing the dialog is [false, undefined].
F.saveTextFile = async function saveTextFile(process, defaultName, title, content) {
  if ((await F.localPlatform(process)) !== "windows") {
    if (dialogs == null || typeof dialogs.SaveFileAsAsync !== "function") {
      return [false, "This version of OpenCode has no save dialog."];
    }
    return [(await dialogs.SaveFileAsAsync(defaultName, content)) === true, undefined];
  }
  const [file, err] = await F.pickSaveFile(process, defaultName, title);
  if (err != null || !file) {
    return [false, err];
  }
  const writeErr = await F.writeTextFile(process, file, content);
  return [writeErr == null, writeErr];
};

F.pickSaveFile = async function pickSaveFile(process, defaultName, title) {
  const isWindows = (await F.localPlatform(process)) === "windows";
  if (!isWindows) {
    return ["", "Save dialog is currently supported on Windows."];
  }
  const [err, text] = await run(process, WIN_SAVE_FILE, {
    PICK_TITLE: title || "Export bot template",
    PICK_FILTER: "Rune Bot Template (*.bot.json)|*.bot.json|JSON (*.json)|*.json",
    PICK_DEFAULT: defaultName || "bot.bot.json",
  }, undefined, DIALOG_TIMEOUT);
  if (err != null) {
    return ["", err];
  }
  return [Model.trim(text), undefined];
};

F.writeKnowledgeDocs = async function writeKnowledgeDocs(process, agentId, docsToWrite, allDocs) {
  if (!validAgentId(agentId)) {
    return "invalid agent id";
  }
  const lines = [];
  for (const d of docsToWrite ?? []) {
    const fname = Model.knowledgeFileName(d.name);
    if (fname !== "" && typeof d.content === "string") {
      lines.push(fname + "\t" + Model.base64(d.content));
    }
  }
  lines.push("index.md\t" + Model.base64(Model.knowledgeIndex(allDocs ?? [])));
  if (remote != null) {
    const [err] = await remoteCall("POST", "/write-knowledge", { agentId, lines });
    return err;
  }
  const [env, isWindows, envErr] = await baseEnv(process, { BOT_ID: agentId });
  if (envErr != null) {
    return envErr;
  }
  const [err] = await runStdin(process, isWindows ? WIN_WRITE_KNOWLEDGE : POSIX_WRITE_KNOWLEDGE, env, lines.join("\n"));
  return err;
};

F.importKnowledgeFiles = async function importKnowledgeFiles(process, agentId, filePaths, existing) {
  if (!validAgentId(agentId)) {
    return [[], "invalid agent id"];
  }
  const named = []; // each file with its name among the bot's documents and the ones before it
  for (const path of filePaths ?? []) {
    const name = Model.knowledgeName(path, [...(existing ?? []), ...named]);
    if (name !== "") {
      named.push({ path, name, source: Model.knowledgeSource(path) });
    }
  }
  const isWindows = (await F.localPlatform(process)) === "windows";
  if (remote != null || !isWindows) {
    // The picked files live on this computer; read them here and write their contents where the bots' files are.
    // The caller writes the index afterwards.
    const docs = [];
    const lines = [];
    for (const { path, name: fname, source } of named) {
      const [text, readErr] = await F.readTextFile(process, path);
      if (readErr != null) {
        return [[], readErr];
      }
      if (Utf8.byteLength(text) > 524288) {
        return [[], "file too large (max 512 KB): " + fname];
      }
      docs.push({ name: fname, source, size: Utf8.byteLength(text), content: text });
      lines.push(fname + "\t" + Model.base64(text));
    }
    if (docs.length === 0) {
      return [[], undefined];
    }
    let err;
    if (remote != null) {
      [err] = await remoteCall("POST", "/write-knowledge", { agentId, lines });
    } else {
      const [env, , envErr] = await baseEnv(process, { BOT_ID: agentId });
      err = envErr ?? (await runStdin(process, POSIX_WRITE_KNOWLEDGE, env, lines.join("\n")))[0];
    }
    if (err != null) {
      return [[], err];
    }
    const now = Date.now();
    return [docs.map((d) => ({ name: d.name, source: d.source, size: d.size, summary: Model.knowledgeSummary(d.content), addedAt: now })), undefined];
  }
  const pairs = named.map(({ path, name }) => ({ src: path, name }));
  if (pairs.length === 0) {
    return [[], undefined];
  }
  const [err, text] = await runStdin(process, WIN_IMPORT_FILES, { BOT_ID: agentId }, JSON.stringify(pairs));
  if (err != null) {
    return [[], err];
  }
  try {
    const raw = JSON.parse(text || "[]");
    const list = Array.isArray(raw) ? raw : raw != null ? [raw] : [];
    const now = Date.now();
    return [list.map((d) => ({
      name: d.name,
      source: named.find((file) => file.name === d.name)?.source,
      size: typeof d.size === "number" ? d.size : 0,
      summary: Model.knowledgeSummary(d.content),
      addedAt: now,
    })), undefined];
  } catch (e) {
    return [[], "Failed to read imported files"];
  }
};

F.removeKnowledgeDoc = async function removeKnowledgeDoc(process, agentId, docName, remainingDocs) {
  if (!validAgentId(agentId)) {
    return "invalid agent id";
  }
  const fname = Model.knowledgeFileName(docName);
  if (fname === "") {
    return "invalid document name";
  }
  const idx = Model.base64(Model.knowledgeIndex(remainingDocs ?? []));
  if (remote != null) {
    const [err] = await remoteCall("POST", "/remove-knowledge", { agentId, docName: fname, indexBase64: idx });
    return err;
  }
  const [env, isWindows, envErr] = await baseEnv(process, { BOT_ID: agentId, DOC_NAME: fname });
  if (envErr != null) {
    return envErr;
  }
  const [err] = await runStdin(process, isWindows ? WIN_REMOVE_KNOWLEDGE : POSIX_REMOVE_KNOWLEDGE, env, idx);
  return err;
};

F.readKnowledgePack = async function readKnowledgePack(process, agentId) {
  if (!validAgentId(agentId)) {
    return [[], "invalid agent id"];
  }
  if (remote != null) {
    const [err, json] = await remoteCall("GET", "/knowledge?agentId=" + encodeURIComponent(agentId));
    if (err != null) {
      return [[], err];
    }
    return [json != null && Array.isArray(json.docs) ? json.docs : [], undefined];
  }
  const isWindows = (await F.localPlatform(process)) === "windows";
  if (!isWindows) {
    const [env, , envErr] = await baseEnv(process, { BOT_ID: agentId });
    if (envErr != null) {
      return [[], envErr];
    }
    const [listErr, names] = await run(process, POSIX_LIST_KNOWLEDGE, env);
    if (listErr != null) {
      return [[], listErr];
    }
    const docs = [];
    for (const name of names.split("\n").filter((line) => line !== "")) {
      const [content, readErr] = await F.readTextFile(process, F.memoryDir(process, agentId) + "/knowledge/" + name);
      if (readErr != null) {
        return [[], readErr];
      }
      docs.push({ name, size: Utf8.byteLength(content), content });
    }
    return [docs, undefined];
  }
  const [err, text] = await run(process, WIN_READ_KNOWLEDGE, { BOT_ID: agentId });
  if (err != null || !text || text.trim() === "") {
    return [[], err];
  }
  try {
    const raw = JSON.parse(text);
    const list = Array.isArray(raw) ? raw : raw != null ? [raw] : [];
    return [list, undefined];
  } catch (e) {
    return [[], "Could not read knowledge files"];
  }
};

F.writeBotSkill = async function writeBotSkill(process, skillId, content) {
  if (!validSkillId(skillId)) {
    return "invalid skill id";
  }
  if (remote != null) {
    const [err] = await remoteCall("POST", "/write-skill", { skillId, contentBase64: Model.base64(content) });
    return err;
  }
  const [env, isWindows, envErr] = await baseEnv(process, { SKILL_ID: skillId });
  if (envErr != null) {
    return envErr;
  }
  const [err] = await runStdin(process, isWindows ? WIN_WRITE_SKILL : POSIX_WRITE_SKILL, env, Model.base64(content));
  return err;
};

F.removeBotSkill = async function removeBotSkill(process, skillId) {
  if (!validSkillId(skillId)) {
    return "invalid skill id";
  }
  if (remote != null) {
    const [err] = await remoteCall("POST", "/remove-skill", { skillId });
    return err;
  }
  const [env, isWindows, envErr] = await baseEnv(process, { SKILL_ID: skillId });
  if (envErr != null) {
    return envErr;
  }
  const [err] = await run(process, isWindows ? WIN_REMOVE_SKILL : POSIX_REMOVE_SKILL, env);
  return err;
};

// Connections need a bots server that can hold them; an older one only says "not found". Asked every time, not taken from
// remoteInfo: it may have been updated, or be down.
F.remoteConnections = async function remoteConnections() {
  const [err, info] = await remoteCall("GET", "/health");
  return err == null && info != null && info.connections === true;
};

F.writeConnections = async function writeConnections(process, document, plugin) {
  if (F.isRemote()) {
    const [err] = await remoteCall("POST", "/write-connections", { document, plugin });
    return err;
  }
  const [env, isWindows, envErr] = await baseEnv(process, {});
  if (envErr != null) {
    return envErr;
  }
  const pack = document === "" ? "\n" : (await Utf8.base64Async(document)) + "\n" + (await Utf8.base64Async(plugin)) + "\n";
  const [err] = await runStdin(process, isWindows ? WIN_WRITE_CONNECTIONS : POSIX_WRITE_CONNECTIONS, env, pack);
  return err;
};

F.writeTextFile = async function writeTextFile(process, filePath, content) {
  if (typeof filePath !== "string" || filePath.trim() === "") {
    return "invalid file path";
  }
  const isWindows = (await F.localPlatform(process)) === "windows";
  const [err] = await runStdin(process, isWindows ? WIN_WRITE_FILE : POSIX_WRITE_FILE, { TARGET_FILE: filePath }, Model.base64(content));
  return err;
};

F.readTextFile = async function readTextFile(process, filePath) {
  if (typeof filePath !== "string" || filePath.trim() === "") {
    return ["", "invalid file path"];
  }
  const isWindows = (await F.localPlatform(process)) === "windows";
  const [err, text] = await run(process, isWindows ? WIN_READ_FILE : POSIX_READ_FILE, { TARGET_FILE: filePath });
  return [(text ?? "").replace(/^\uFEFF/, ""), err];
};

module.exports = F;
