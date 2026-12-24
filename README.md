<div align="center">

# Rune Bots

**Persistent teammates for OpenCode Rune: a face, one continuous chat, quiet memory, routines and animated avatars.**

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/anak1n-twelf/rune-bots?label=release)](https://github.com/anak1n-twelf/rune-bots/releases/latest)
[![OpenCode Rune](https://img.shields.io/badge/OpenCode%20Rune-1.22%2B-6f42c1)](https://github.com/anomalyco/opencode-rune)
[![Platform](https://img.shields.io/badge/platform-Windows%2FLinux-2ea44f)](bots/README.md#compatibility)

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
glance.

### One continuous chat

![The bot chat header](bots/docs/images/header.png)

Clicking a bot opens its session in the main view, with its avatar, name, usage chips and the composer bound to that
bot's model and permission. It keeps one OpenCode session, for as long as OpenCode keeps that session.

### Native settings and two avatar families

![The bot settings panel](bots/docs/images/profile.png)

The panel is a native Settings page: **Profile**, **Behavior**, **Memory**, **Routines**, **Team** and **Chat**. Change
the name, avatar, material and colour, pick the model and the **Build** or **Plan** base, set the permission (`Ask`,
`Read-only`, `Full`) and choose the skills. Saving writes the agent file, so OpenCode reloads it.

The avatar gallery is **Open Bot Avatar v0.5.2** (MIT): 23 shapes, six states each and six materials,
including **Plush**: fur in any color, with felt eyes that follow the pointer. The second family, **Bloub** (MIT), comes in
**Flat** and **Plush** with an expression picker. The animation pauses when the window loses focus.

![Every Open Bot Avatar in Plush, and the six materials](bots/docs/images/avatars.png)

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

**Settings › Bots** holds the bot list with its memory count, **Create bot**, the bots folder (each bot gets a project
folder) and the sidebar appearance: size, pointer-following eyes and the default material.

## Install

1. Copy `bots/` into your Rune plugins folder, **or** start Rune with `--plugin-dir` pointing at the folder that
   contains it. Never both.
   - Plugins folder: `%APPDATA%\rune-opencode\plugins\bots`.
   - Or the folder you passed to `--plugin-dir`.
2. Restart Rune. Requirements: **Windows or Linux**, **OpenCode Rune 1.22+**, **Side tabs** layout, and
   `"automations": true` for routines. Arch is the tested reference Linux distribution; other distros are not blocked.

3. Open **Settings › Bots**, add a bot or adopt an existing agent, and pick a main bot.

Do not copy the plugin into the application directory. Read the full guide in [`bots/README.md`](bots/README.md),
including memory, privacy, compatibility and every module.

## Install with an agent

Copy this prompt into OpenCode (or any agent with shell access) on the Windows machine. GitHub adds a copy button to
the block.

```text
Install the Bots plugin for OpenCode Rune on this Windows machine.

Source: https://github.com/anak1n-twelf/rune-bots (latest release)
Target: %APPDATA%\rune-opencode\plugins\bots

1. Read the latest release with the GitHub API. Pick the asset named bots-*.zip and download it to a temp folder.
2. Check that the zip contains bots/plugin.toml and bots/init.js, and read the version from plugin.toml.
3. If the target exists and is a junction or reparse point, stop and tell me: that is a development checkout and I
   should update it with git pull instead. Do not replace it.
4. If the target exists as a normal folder, copy it to %APPDATA%\rune-opencode\plugin-backups\bots-<timestamp> first.
5. Replace the target with the bots/ folder from the zip.
6. Do not touch %USERPROFILE%\.config\opencode. Bot memory and agent files live there. Do not start, restart or
   reconfigure Rune.
7. Report the installed version and tell me to reload: Settings > Extensions > Plugins > Bots > Reload (or restart
   Rune).

If anything fails, stop and show me the error. Do not delete anything outside the target and the backup folder.
```

The agent needs PowerShell and network access; no admin rights. It does not touch your bots, chats or memory.

## Updating

Rune updates the app, not its plugins: a plugin is a folder the host reads at startup. A new release is installed by
replacing the `bots` folder and reloading (**Settings › Extensions › Plugins › Bots › Reload**). Memory and agent files
live under `%USERPROFILE%\.config\opencode` on Windows or `$XDG_CONFIG_HOME/opencode` (default `$HOME/.config/opencode`) on
Linux, outside the plugin, so they survive. From a checkout:

```powershell
powershell -ExecutionPolicy Bypass -File dev/update.ps1 -Check
powershell -ExecutionPolicy Bypass -File dev/update.ps1
```

After updating, Rune may ask you to enable Bots again if the release adds a permission (0.10.0: `windows`, 0.13.0:
`secrets`). `secrets` is only for VPS (remote server) setups; see [PRIVACY.md](bots/PRIVACY.md).

It downloads the latest release, backs up the installed folder, replaces it and prints the reload step. It refuses to
replace a junction. Details: [Updating](bots/README.md#updating).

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
- [Security](SECURITY.md) — Windows and Linux file writes and how to report a vulnerability.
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
