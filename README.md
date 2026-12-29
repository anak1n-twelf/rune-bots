<div align="center">

# Rune Bots

**Persistent teammates for OpenCode Rune: a face, one continuous chat, quiet memory, routines and animated avatars.**

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/anak1n-twelf/rune-bots?label=release)](https://github.com/anak1n-twelf/rune-bots/releases/latest)
[![OpenCode Rune](https://img.shields.io/badge/OpenCode%20Rune-1.22%2B-6f42c1)](https://github.com/anomalyco/opencode-rune)
[![Platform](https://img.shields.io/badge/platform-Windows%2FLinux%2FmacOS-2ea44f)](bots/README.md#compatibility)

[Feature tour](#feature-tour) · [Install](#install) · [Install with an agent](#install-with-an-agent) · [Updating](#updating) · [Repository](#repository-layout) · [Docs](#project-docs) · [Español](bots/README.es.md)

</div>

![Rune Bots](bots/docs/images/hero.jpg)

Bots turns OpenCode agents into persistent teammates. Each bot is still an OpenCode agent, with its own session,
skills and permissions; the plugin gives it a name, an animated avatar, one continuous chat, a place in the sidebar,
a memory and scheduled routines. It is a thin layer: no second agent runtime, no second scheduler, no database.

- **No second runtime.** Bots are agents, chats are sessions, routines are OpenCode Automations.
- **No second dashboard.** The chat lives in the main view; the panel is native Settings.
- **Quiet memory.** The bot learns from you without announcing it. The chat view does not render the hidden HTML
  marker; the transcript still contains it. See [Privacy](bots/PRIVACY.md).

## Feature tour

### A face in the sidebar

![The Bots section](bots/docs/images/sidebar.png)

The **Bots** section sits in the left sidebar, above recent sessions, and only needs the **Side tabs** layout. Click a
bot to open its chat; the gear opens its settings. The avatars are the same everywhere, so a bot is recognisable at a
glance. Twelve layouts share the room when there are many bots. In **Awake and asleep** and **Pile**, a new message shows
in a bubble over its bot, and a small bot that needs you comes up on its own line.

### One continuous chat

![The bot chat header](bots/docs/images/header.png)

Clicking a bot opens its session in the main view, with its avatar, name, usage chips and the composer bound to that
bot's model and permission. It keeps one OpenCode session, for as long as OpenCode keeps that session.

### Native settings and two avatar families

![The bot settings panel](bots/docs/images/profile.png)

The panel is a native Settings page: **Profile**, **Behavior**, **Memory**, **Routines**, **Team**, **Connections** and **Chat**. Change
the name, avatar, material and colour, pick the model and the **Build** or **Plan** base, set the permission (`Ask`,
`Read-only`, `Full`) and choose the skills. Saving writes the agent file, so OpenCode reloads it.

The avatar gallery is **Open Bot Avatar v0.5.2** (MIT): 23 shapes, six states each and six materials,
including **Plush**: fur in any color, with felt eyes that follow the pointer. The second family, **Bloub** (MIT), comes in
**Flat** and **Plush** with an expression picker. The animation pauses when the window loses focus.

![Every Open Bot Avatar in Plush, and the six materials](bots/docs/images/avatars.png)

### Connections: your accounts, bot by bot

Each bot has a **Connections** tab, and **Connect apps** opens a gallery of 60 services: Gmail, Google Calendar, Drive,
Slack, Notion, GitHub, Figma and more. They are the vendors' own MCP servers, and OpenCode does the sign-in and keeps
it. For each bot you choose **No access**, **Read only**, **Ask before changes** or **Full access**. Google, Slack and
GitHub need an app key of your own. See [Privacy](bots/PRIVACY.md) for what is stored and where.

### Routines

![The Routines tab](bots/docs/images/routines.png)

Routines are OpenCode Automations created from the panel: **daily**, **weekdays**, **weekly**, **every N hours**,
**once** or a **cron** expression. Each one sends a prompt on schedule, with **Run now** for testing, either in the
bot's chat or in a **subagent** so the run stays out of the transcript (new routines default to the subagent). A hidden
`[Routine: …]` marker keeps routine turns out of memory.

![A routine run in the chat](bots/docs/images/routines-run.png)

### A context that fits

The chat stays continuous, but the prompt does not have to carry all of it. The bot settings show **Context** as used
and limit tokens with a percentage once a reply reports usage; before that the size is unknown.

- **Compact now** summarises the older part of the chat. The bot also does it on its own at about 65 per cent and idle,
  so a long task does not fail halfway.
- **Open work** is a per-bot checklist (20 items) that travels in the prompt and in `topics/open-work.md`; add, tick
  and delete tasks in the settings.
- **Handoff**: starting a new conversation writes `topics/handoff.md` with the task, the changes and the next step, and
  the fresh chat gets a pointer to it. Memory is never cleared.

### Settings › Bots

![Settings › Bots](bots/docs/images/settings.png)

**Settings › Bots** has four tabs: **Bots** (your bots, **Create bot** and the default material), **Sidebar** (layout with a
preview, names, size and pointer-following eyes), **Calls** (where calls open and the voice services) and **Advanced**
(the bots folder, where each bot gets a project folder, and the remote server).

## Install

```sh
opencode plugin add github:anak1n-twelf/rune-bots#main
```

Requires **Windows, Linux or macOS**, **OpenCode Rune 1.22+**, the **Side tabs** layout, and `"automations": true` for
routines. With `#main`, OpenCode Desktop checks for updates at startup and every 24 hours, installs them and reloads
the plugin. On first start, confirm Bots when OpenCode Desktop asks for its capabilities. The package installs the GUI
plugin and the voice-call runtime in `bots/call/`; voice calls also need Node.js 20+ on PATH (22+ recommended for
`node:sqlite` bot discovery).

Open **Settings › Bots**, add a bot or adopt an existing agent, and pick a main bot. Read the full guide in
[`bots/README.md`](bots/README.md), including memory, privacy, compatibility and every module. The package does not
copy user data: bot memory and agent files live under `%USERPROFILE%\.config\opencode` (or
`$XDG_CONFIG_HOME/opencode`), and call keys and settings live in the plugin data folder
`%APPDATA%\rune-opencode\plugin-data\bots` on Windows or
`${XDG_DATA_HOME:-$HOME/.local/share}/rune-opencode/plugin-data/bots` on Linux (the `App:PluginDataDir()` folder
Rune gives this plugin). All of it is outside the package, so updates keep it.

### Coming from a zip or a manual copy?

Remove the old `bots` folder before installing the package, but **copy its call data first**: earlier versions kept
`.env` (call keys), `callsettings.json`, `projects.json` and `jobs.json` inside `plugins/bots/call`. Copy the
ones that exist into `plugin-data/bots` without overwriting files already there, then remove the old folder, then
install the package. Never open, print or paste the contents of `.env`.

If `plugins/bots` is a junction, symlink or reparse point, stop: it is a development checkout; update that checkout
with git instead of deleting it. Only remove a normal folder, after the copy succeeded.

Windows (PowerShell):

```powershell
$ErrorActionPreference = 'Stop'
$old = "$env:APPDATA\rune-opencode\plugins\bots"
$src = Join-Path $old 'call'
$dst = "$env:APPDATA\rune-opencode\plugin-data\bots"
if (Test-Path -LiteralPath $old) {
  if ((Get-Item -LiteralPath $old -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {
    throw "$old is a junction or reparse point; update that checkout with git instead"
  }
  if (Test-Path -LiteralPath $src) {
    New-Item -ItemType Directory -Force $dst | Out-Null
    foreach ($f in '.env','callsettings.json','projects.json','jobs.json') {
      $from = Join-Path $src $f
      $to = Join-Path $dst $f
      if ((Test-Path -LiteralPath $from -PathType Leaf) -and -not (Test-Path -LiteralPath $to)) { Copy-Item -LiteralPath $from -Destination "$to.tmp" -Force; Move-Item -LiteralPath "$to.tmp" -Destination $to }
    }
  }
  Remove-Item -LiteralPath $old -Recurse -Force
}
```

Linux (POSIX `sh`):

```sh
data="${XDG_DATA_HOME:-$HOME/.local/share}/rune-opencode"
old="$data/plugins/bots"
if [ -d "$old" ] && [ ! -L "$old" ]; then
  ok=1
  if [ -d "$old/call" ]; then
    mkdir -p "$data/plugin-data/bots"
    for f in .env callsettings.json projects.json jobs.json; do
      if [ -f "$old/call/$f" ] && [ ! -e "$data/plugin-data/bots/$f" ]; then { cp -p "$old/call/$f" "$data/plugin-data/bots/$f.tmp" && mv -f "$data/plugin-data/bots/$f.tmp" "$data/plugin-data/bots/$f"; } || ok=0; fi
    done
  fi
  if [ "$ok" = 1 ]; then rm -rf "$old"; else echo "copy failed; kept $old" >&2; fi
elif [ -L "$old" ]; then
  echo "$old is a symlink; update that checkout with git instead" >&2
fi
```

Then install with the command above. A leftover manual copy is loaded instead of the package: OpenCode Desktop
shows it as `Installed` in the enable prompt and runs `plugins\bots`, with no duplicate-ID error, so remove the old
folder first as shown. Remove an installed package with
`opencode plugin remove github:anak1n-twelf/rune-bots#main`.

Disable the package with `"-rune-bots"` in `"plugins"` in `opencode.jsonc` (the package name is its id because it
has no server part; `"-bots"` does not disable it), or switch it off in **Settings › Extensions › Plugins**.

**Manual install (zip).** The [latest release](https://github.com/anak1n-twelf/rune-bots/releases/latest) zip is the
manual alternative: extract `bots-*.zip` into `%APPDATA%\rune-opencode\plugins` so you get
`plugins\bots\plugin.toml`, or pass the folder that contains `bots` to `--plugin-dir`, then restart Rune and enable
the plugin when it asks. Do not enable or keep a zip copy and the package at the same time. Do not copy the plugin
into the application directory.

## Install with an agent

Copy this prompt into OpenCode (or any agent with shell access) on the Windows machine. GitHub adds a copy button to
the block.

```text
Install the Bots plugin for OpenCode Rune on this Windows machine.

Source: https://github.com/anak1n-twelf/rune-bots (branch main)

1. Check for an old manual copy: %APPDATA%\rune-opencode\plugins\bots. If it is a junction or reparse point, stop
   and tell me: it is a development checkout; do not touch it.
2. If it is a normal folder, first copy any of .env, callsettings.json, projects.json and jobs.json that exist in
   %APPDATA%\rune-opencode\plugins\bots\call into %APPDATA%\rune-opencode\plugin-data\bots without overwriting
   files already there, creating that folder if needed. Do not open, print, echo or show the contents of those files.
   Use this PowerShell block:
     $ErrorActionPreference = 'Stop'
     $src = "$env:APPDATA\rune-opencode\plugins\bots\call"
     $dst = "$env:APPDATA\rune-opencode\plugin-data\bots"
     if (Test-Path -LiteralPath $src) {
       New-Item -ItemType Directory -Force $dst | Out-Null
       foreach ($f in '.env','callsettings.json','projects.json','jobs.json') {
         $from = Join-Path $src $f
         $to = Join-Path $dst $f
         if ((Test-Path -LiteralPath $from -PathType Leaf) -and -not (Test-Path -LiteralPath $to)) { Copy-Item -LiteralPath $from -Destination "$to.tmp" -Force; Move-Item -LiteralPath "$to.tmp" -Destination $to }
       }
     }
   If the copy fails, stop and show me the error without deleting anything. Only after it succeeds, remove
   %APPDATA%\rune-opencode\plugins\bots.
3. Run: opencode plugin add github:anak1n-twelf/rune-bots#main
   If opencode is not on PATH, use the opencode CLI shipped with OpenCode Rune.
4. Do not edit other plugins or other entries in opencode.json. Do not touch %USERPROFILE%\.config\opencode; bot
   memory and agent files live there. Do not start, restart or reconfigure Rune.
5. Report the installed version and tell me to confirm Bots when OpenCode Desktop asks for its capabilities, and to
   reload it in Settings > Extensions > Plugins if needed.

If anything fails, stop and show me the error.
```

The agent needs network access and the OpenCode CLI; no admin rights. It does not touch your bots, chats or memory.

## Updating

With `#main`, OpenCode checks for updates at startup and every 24 hours, installs a newer commit and reloads the
plugin; if the new version fails to load, the previous one keeps running and stays installed. Without `#main`, run
`opencode plugin update`; each update uses a new cache folder. Bot memory and agent files live under
`%USERPROFILE%\.config\opencode` on Windows or `$XDG_CONFIG_HOME/opencode` (default `$HOME/.config/opencode`) on
Linux, and call keys and settings live in the plugin data folder
(`%APPDATA%\rune-opencode\plugin-data\bots` on Windows,
`${XDG_DATA_HOME:-$HOME/.local/share}/rune-opencode/plugin-data/bots` on Linux). All of it is outside the package,
so updates keep it.

**Manual update (zip).** From a checkout, `dev/update.ps1` downloads the latest release, copies any call data still
in `plugins\bots\call` to `plugin-data\bots` first (without overwriting existing files), backs up the installed
`plugins\bots` folder, replaces it and prints the reload step; it refuses to replace a junction. When Bots is
configured as an opencode package in the global `opencode.jsonc`/`opencode.json`, it refuses to create or update a
zip copy (even with `-Force`); if both a zip folder and the package are present it says the zip copy is the one running
and how to move to the package. `-Check` only reports versions. Or, before
replacing the `bots` folder with the new `bots-*.zip`, copy those four call data files with the command above; then
reload in **Settings › Extensions › Plugins › Bots › Reload**. Details:
[Updating](bots/README.md#updating).

## Repository layout

| Path | What it is |
| --- | --- |
| `bots/` | The plugin: `plugin.toml`, JS modules, locales, avatar rigs, screenshots, README (EN/ES), PRIVACY, CHANGELOG |
| `bots/init.js` | Window half: store, adoption, chat, routines, memory review, `bots_*` tools |
| `bots/model.js` | Pure model: bot record, prompts, memory files, secrets, avatars |
| `bots/agentfile.js` | File writer for the agent file and the memory folder (PowerShell on Windows, POSIX `sh` on Linux) |
| `bots/panel.js` | Native settings panel: behavior, memory, team, routines |
| `bots/view.js` | Sidebar section and the Settings › Bots page |
| `bots/team.js` · `bots/chat.js` · `bots/routines.js` | Bot-to-bot tools, OpenCode HTTP wrappers, schedules and where a routine runs |
| `bots/connections*.js` | Connections: service list, sign-in, permission hook, Gmail cleanup and the tab |
| `bots/edgedock.js` | EdgeDock (Windows): small edge-docked chat window over the bot chat |
| `bots/remote-server/` | Optional remote bots companion server and its tests |
| `bots/docs/images/` | The real screenshots and the banner used in this README |
| `dev/check.ps1` | Loads a plugin in an isolated Rune instance and prints what the host logs about it |
| `dev/check.sh` | Dependency-free POSIX checks: platform tests, manifest and the plugin source |
| `dev/update.ps1` | Downloads the latest release, backs up and replaces the installed plugin |
| `plugin.schema.json` | Schema for `plugin.toml` (editor hint) |
| `.github/` | Issue and PR templates |

## Project docs

- [Privacy](bots/PRIVACY.md) — where memory lives, what reaches the model provider, routines and the secret check.
- [Security](SECURITY.md) — Windows, Linux and macOS file writes and how to report a vulnerability.
- [Contributing](CONTRIBUTING.md) — license of contributions, locales and the test plan.
- [Code of conduct](CODE_OF_CONDUCT.md).
- [Changelog](bots/CHANGELOG.md) — release history, newest first.

## Development

```powershell
powershell -ExecutionPolicy Bypass -File dev/check.ps1 -Only bots -Root "$env:TEMP\rune-bots-check"
```

Use a different `-Root` per run. Add `-Exe C:/path/to/opencode-desktop.exe` for the daily build. The isolated instance
replaces the OpenCode background service while it runs, so do not run it from inside the app you are using.

On Linux, run the dependency-free backend checks without Rune:

```sh
sh dev/check.sh
```

They run `dev/test-platform.js` and verify the manifest and the plugin source. The UI and plugin regression tests run
with `node --test bots/test/*.test.js` against a host harness; load the plugin and look at the app for visual changes.
Keep changes small, plain JavaScript on the Psychoscript runtime, and add every user-facing string to both locales.

## License

MIT. See [`LICENSE`](LICENSE). Third-party work is listed in
[`bots/THIRD_PARTY_NOTICES.md`](bots/THIRD_PARTY_NOTICES.md): OpenCode base prompts, Open Bot Avatar v0.5.2,
Bloub and Devices.css (MIT), and the voice libraries bundled with the call page (Apache-2.0 and MIT; full texts in
[`bots/call/public/vendor/LICENSES.txt`](bots/call/public/vendor/LICENSES.txt)).
