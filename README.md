<div align="center">

# Bots for OpenCode Desktop

**Persistent teammates for OpenCode Desktop: a face, one continuous chat, quiet memory, routines and animated avatars.**

[![Release](https://img.shields.io/github/v/release/anak1n-twelf/rune-bots?label=release)](https://github.com/anak1n-twelf/rune-bots/releases/latest)
[![CI](https://github.com/anak1n-twelf/rune-bots/actions/workflows/test.yml/badge.svg)](https://github.com/anak1n-twelf/rune-bots/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![OpenCode Desktop](https://img.shields.io/badge/OpenCode%20Desktop-contract%201.22-6f42c1)](https://opencode.ai/docs/build/plugins/gui/)
[![Platform](https://img.shields.io/badge/platform-Windows%2FLinux-2ea44f)](bots/README.md#compatibility)

[Quickstart](#quickstart) · [Feature tour](#feature-tour) · [Install](#install) · [Install with an agent](#install-with-an-agent) · [Updating](#updating) · [Repository](#repository-layout) · [Docs](#project-docs) · [Español](bots/README.es.md)

</div>

![Bots for OpenCode Desktop](bots/docs/images/hero.jpg)

Bots turns OpenCode agents into persistent teammates. Each bot is still an OpenCode agent, with its own session,
skills and permissions; the plugin gives it a name, an animated avatar, one continuous chat, a place in the sidebar,
a memory and scheduled routines. It is a thin layer: no second agent runtime, no second scheduler, no database.

- **No second runtime.** Bots are agents, chats are sessions, routines are OpenCode Automations.
- **No second dashboard.** The chat lives in the main view; the panel is native Settings.
- **Quiet memory.** The bot learns from you without announcing it. The chat view does not render the hidden HTML
  marker; the transcript still contains it. See [Privacy](bots/PRIVACY.md).

## Quickstart

```sh
opencode plugin add github:anak1n-twelf/rune-bots#main
```

Reload in **Settings › Extensions › Plugins**, or restart OpenCode Desktop. Then open **Settings › Bots**, create a
bot or adopt an existing agent; set the main bot in its panel's **Team** tab.

> **Migration note.** Before 2026-12 this plugin targeted OpenCode Rune, now archived. It runs on OpenCode Desktop
> with the same plugin contract. If you installed by hand into `rune-opencode/plugins`, delete that folder after
> installing with the command above.

## Feature tour

### A face in the sidebar

![The Bots section](bots/docs/images/sidebar.png)

The **Bots** section sits in the left sidebar, above recent sessions, and needs the **Side tabs** layout. Click a
bot to open its chat; a second click within 0.4 s, or the **Panel** button in the composer strip, opens its settings.
The sidebar has four layouts (**Awake and asleep**, **Grid**, **The pack**, **Teams**) chosen in **Settings › Bots ›
Sidebar**, and pinned bots stay full size in every layout. The avatars are the same everywhere, so a bot is
recognisable at a glance.

### One continuous chat

![The bot chat header](bots/docs/images/header.png)

Clicking a bot opens its session in the main view, with its avatar, name, usage chips and the composer bound to that
bot's model and permission. It keeps one OpenCode session, for as long as OpenCode keeps that session.

### Native settings and avatar families

![The bot settings panel](bots/docs/images/profile.png)

The panel is a native Settings page: **Profile**, **Behavior**, **Memory**, **Routines**, **Team** and **Chat**. Change
the name, avatar, material and colour, pick the model and the **Build** or **Plan** base, set the permission (`Ask`,
`Read-only`, `Full`) and choose the skills. Saving writes the agent file, so OpenCode reloads it.

The avatar gallery is **Open Bot Avatar v0.5.2** (MIT): 23 shapes, six states each and six materials, including
**Plush**: fur in any color, with felt eyes that follow the pointer. The second family, **Bloub** (MIT), comes in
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

- **Compact now** summarises the older part of the chat. The bot also does it on its own when the session reaches the
  threshold (200k tokens by default, or half the model window when that is smaller), and early after 50 minutes idle
  with 100k tokens or more.
- **Open work** is a per-bot checklist (20 items) that travels in the prompt and in `topics/open-work.md`; add, tick
  and delete tasks in the settings.
- **Handoff**: starting a new conversation writes `topics/handoff.md` with the task, the changes and the next step, and
  the fresh chat gets a pointer to it. Memory is never cleared.

### Settings › Bots

![Settings › Bots](bots/docs/images/settings.png)

**Settings › Bots** holds the bot list with its memory count, **Create bot**, the bots folder, the remote companion URL
and token, the sidebar appearance (layout, size, pointer-following eyes, default material), the **Composer** switch,
the avatar gallery and the voice call settings. The main bot switch lives in a bot's own panel, **Team** tab.

## Install

```sh
opencode plugin add github:anak1n-twelf/rune-bots#main
```

With `#main`, OpenCode Desktop checks for updates at startup and every 24 hours, installs the new version and
reloads the plugin. If the new version does not load, the previous one stays active. Without `#main`
(`github:anak1n-twelf/rune-bots`) the installed version stays until you run `opencode plugin update`.

Uninstall:

```sh
opencode plugin remove github:anak1n-twelf/rune-bots#main
```

**Manual install:** clone the repository into `~/.config/opencode/plugins/` (Windows
`%USERPROFILE%\.config\opencode\plugins\`), or add a local path to `"plugins"` in
`~/.config/opencode/opencode.jsonc`. Do not install it into the application directory.

At first start, OpenCode Desktop asks for permission for the capabilities declared in `plugin.toml`. To turn the
plugin off without uninstalling, use **Settings › Extensions › Plugins** (the switch turns off only the desktop UI;
**Reload** reloads it after a failure), or prefix the plugin id with `-` (`-ID`) in `"plugins"`.

**Requirements:** **Windows or Linux**, OpenCode Desktop with GUI plugin contract **1.22**, the **Side tabs** layout,
and `"automations": true` for routines. Arch is the tested reference Linux distribution; other distros are not
blocked.

Read the full guide in [`bots/README.md`](bots/README.md), including memory, privacy, compatibility and every module.

## Install with an agent

Copy this prompt into OpenCode (or any agent with shell access). GitHub adds a copy button to the block.

```text
Install the Bots plugin for OpenCode Desktop on this machine.

Run: opencode plugin add github:anak1n-twelf/rune-bots#main

Do not touch any other plugin. Do not touch ~/.config/opencode (bot memory, agent files and chats live there).
Do not start, restart or reconfigure OpenCode.

When it finishes, tell me to reload in Settings > Extensions > Plugins (or restart OpenCode Desktop).
If anything fails, stop and show me the error.
```

The agent needs network access; no admin rights. It does not touch your bots, chats or memory.

## Updating

With the `#main` install, updates are automatic: OpenCode Desktop checks at startup and every 24 hours, installs the
new version and reloads the plugin; if the new version fails to load, the previous one stays active. To reload by hand
use **Settings › Extensions › Plugins**, or restart OpenCode Desktop.

Without `#main`, run:

```sh
opencode plugin update
```

Bot memory and agent files live under `%USERPROFILE%\.config\opencode` on Windows or `$XDG_CONFIG_HOME/opencode`
(default `$HOME/.config/opencode`) on Linux, outside the plugin folder. Call provider keys live in the plugin's data
folder, also outside the plugin folder, so both survive updates. From a checkout: `git pull` and reload, or use
`dev/update.ps1` for a release zip. Details: [Updating](bots/README.md#updating).

## Using the bots

- **Click a bot** to open its chat. It keeps one continuous session, for as long as OpenCode keeps that session. A
  second click within 0.4 s, or the **Panel** button in the composer strip, opens the settings panel.
- **The panel** has six tabs: name, avatar, instructions, model, permission and skills under **Profile** and
  **Behavior**; memory under **Memory**; routines under **Routines**; the main bot switch under **Team**; open work
  and the conversation actions under **Chat**.
- **The main bot** can list, read, update and create bots. A bot can use `bots_ask` to message another bot; the reply
  returns in the same turn or arrives later in the chat. Replies carry `[Reply from bot …]` and cannot grant
  permissions.
- **Adopt an agent** to turn an existing OpenCode agent into a bot. The original agent keeps its ID and file and is
  marked as read-only in the panel; the bot keeps its own chat and memory.
- **Context** in the bot settings shows how full the chat is; **Compact now** summarises it on demand and the bot does
  the same by itself at the threshold and when idle.
- **New conversation** writes a handoff first, so the fresh chat opens with the task, the changes and the next step
  instead of an empty page.
- **Settings › Bots** holds the bot list, **Create bot**, the bots folder, the remote companion URL and token, the
  sidebar appearance, the **Composer** switch, the avatar gallery and the call settings. The main bot switch is in a
  bot's own panel, **Team** tab.
- **In a bot's composer** the strip above it opens the bot's **Panel** or starts a **Call**; the **+** menu can switch to
  another bot or call one, and `@bot:` mentions any bot by name from any composer.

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
| `bots/edgedock.js` | EdgeDock (Windows): small edge-docked chat window over the bot chat, shown only where its program is installed |
| `bots/call/` | Optional voice call server, page and voice libraries (bundled with licence notices) |
| `bots/remote-server/` | Optional remote bots companion server and its tests |
| `bots/docs/images/` | The real screenshots and the banner used in this README |
| `dev/verify.mjs` | Dependency-free package, manifest, syntax and locale check |
| `dev/check.ps1` | Loads a plugin in an isolated OpenCode Desktop instance and prints what the host logs about it |
| `dev/check.sh` | Dependency-free POSIX checks: platform tests, manifest and the plugin source |
| `dev/update.ps1` | Downloads the latest release, backs up and replaces the installed plugin |
| `plugin.schema.json` | Schema for `plugin.toml` (editor hint) |
| `.github/` | Issue and PR templates and CI workflows |

## Project docs

- [Privacy](bots/PRIVACY.md) — where memory lives, what reaches the model provider, voice calls, remote mode and the secret check.
- [Security](SECURITY.md) — Windows and Linux file writes, local servers and how to report a vulnerability.
- [Contributing](CONTRIBUTING.md) — license of contributions, locales and the test plan.
- [Code of conduct](CODE_OF_CONDUCT.md).
- [Changelog](bots/CHANGELOG.md) — release history, newest first.

## Development

```sh
node dev/verify.mjs
pnpm test
```

The tests run `bots/test/*.test.js`, `bots/call/test/*.test.mjs` and the remote companion tests without launching
OpenCode Desktop. After a backend change also run `node dev/test-platform.js` or `sh dev/check.sh`.

On Windows, `dev/check.ps1` loads the plugin in an isolated OpenCode Desktop instance:

```powershell
powershell -ExecutionPolicy Bypass -File dev/check.ps1 -Only bots -Root "$env:TEMP\rune-bots-check"
```

Use a different `-Root` per run. Add `-Exe C:/path/to/opencode-desktop.exe` for the daily build. The isolated instance
replaces the OpenCode background service while it runs, so do not run it from inside the app you are using.

Keep changes small, plain JavaScript on the Psychoscript runtime, and add every user-facing string to both locales.

## License

MIT. See [`LICENSE`](LICENSE). Third-party work is listed in
[`bots/THIRD_PARTY_NOTICES.md`](bots/THIRD_PARTY_NOTICES.md): OpenCode base prompts, Open Bot Avatar v0.5.2,
Bloub and Devices.css (MIT), and the voice libraries bundled with the call page (Apache-2.0 and MIT; full texts in
[`bots/call/public/vendor/LICENSES.txt`](bots/call/public/vendor/LICENSES.txt)).
