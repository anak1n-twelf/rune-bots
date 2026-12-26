<div align="center">

# Bots for OpenCode Desktop

**Persistent teammates for OpenCode Desktop: a face, one continuous chat, memory that stays out of the way, and routines that run while you are not looking.**

[![Release](https://img.shields.io/github/v/release/anak1n-twelf/rune-bots?label=release)](https://github.com/anak1n-twelf/rune-bots/releases/latest)
[![CI](https://github.com/anak1n-twelf/rune-bots/actions/workflows/test.yml/badge.svg)](https://github.com/anak1n-twelf/rune-bots/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![OpenCode Desktop](https://img.shields.io/badge/OpenCode%20Desktop-contract%201.22-6f42c1)](https://opencode.ai/docs/build/plugins/gui/)
[![Platform](https://img.shields.io/badge/platform-Windows%2FLinux-2ea44f)](#compatibility)

[Quickstart](#quickstart) · [Feature tour](#feature-tour) · [Installation](#installation) · [Using the bots](#using-the-bots) · [How memory works](#how-memory-works) · [Privacy](#privacy) · [Development](#development) · [Español](README.es.md)

</div>

![Bots for OpenCode Desktop](docs/images/hero.jpg)

Bots turns OpenCode agents into persistent teammates. Each bot is still an OpenCode agent, with its own session, skills
and permissions; the plugin gives it a name, an animated avatar, one continuous chat, a place in the sidebar, a memory
and scheduled routines.

- **No second runtime.** Bots are agents, chats are sessions, routines are OpenCode Automations.
- **No second dashboard.** The chat lives in the main view; the panel is native Settings.
- **Quiet memory.** The bot learns from you without announcing it. The OpenCode Desktop chat view does not render the
  HTML marker; the transcript still contains it. See [Privacy](#privacy).

## Quickstart

```sh
opencode plugin add github:anak1n-twelf/rune-bots#main
```

Reload in **Settings › Extensions › Plugins**, or restart OpenCode Desktop. Then open **Settings › Bots**, create a
bot or adopt an existing agent; set the main bot in its panel's **Team** tab.

## Feature tour

### A face in the sidebar

![The Bots section](docs/images/sidebar.png)

![The bot chat header](docs/images/header.png)

The **Bots** section sits in the left sidebar, above recent sessions, and needs the **Side tabs** layout. Each avatar
is one bot: click it to open its chat; a second click within 0.4 s, or the **Panel** button in the composer strip, opens
its settings. Four layouts share the sidebar when there are many bots: **Awake and asleep** (default), **Grid**, **The
pack** and **Teams**; pick one in **Settings › Bots › Sidebar**, with a live preview. Pinned bots stay at full size in
every layout. A chevron (or the last grid cell) opens **All bots**, a searchable list of every bot, also in the command
palette as *Switch bot*. The same avatars are used everywhere, so a bot is recognisable at a glance.

### In the composer

When the active chat belongs to a bot, a compact strip above the composer shows its avatar, name and live state with
**Panel** and **Call** buttons, and its session row carries a short name badge. Turn the strip off in **Settings ›
Bots › Composer** with **Show the bot bar above the composer**. The composer's **+** menu adds **Talk to a bot…** (the
fleet picker) and **Call a bot**, and typing `@bot:` in any composer lists your bots to mention them by name.

### Settings that match the app

![Bot settings panel](docs/images/profile.png)

The panel is a native Settings page, not a custom overlay, with six tabs: **Profile**, **Behavior**, **Memory**,
**Routines**, **Team** and **Chat**. Change the name, avatar, material and colour, edit the instructions, pick the
model, choose **Build** or **Plan**, set the permission (`Ask`, `Read-only`, `Full`), choose which skills the bot may
use and toggle the main bot under **Team**. Saving writes the agent file, so OpenCode reloads it.

![Settings › Bots](docs/images/settings.png)

### Memory that disappears

A bot remembers what you tell it about yourself — your name, your language, the tools you like — by writing a hidden
HTML comment at the end of its reply:

```
<!-- remember color: green -->
```

The OpenCode Desktop chat view does not render HTML comments, so the marker is hidden there. Exports, other clients and
the raw transcript still contain it. Reusing a topic (`color`, `language`, `editor`) replaces the old fact and archives
the wording it replaced. Memories live as plain Markdown in the bot's folder, and only your own messages can teach:
replies to another bot (`[Message from bot …]`) and routine runs (`[Routine: …]`) are ignored.

### Routines that run without you

![Routines](docs/images/routines.png)

Routines are OpenCode Automations created from the panel: **daily**, **weekdays**, **weekly**, **every N hours**,
**once** or a **cron** expression. Each one sends a prompt to the bot on schedule, with a **Run now** button for
testing, either in the bot's chat or in a subagent (new routines default to the subagent). The stored prompt carries a
hidden `[Routine: …]` marker so a routine turn never teaches memory, and editing a routine never stacks the marker.

![A routine run in the chat](docs/images/routines-run.png)

### A context that fits

The chat stays continuous, but the prompt does not have to carry all of it. The bot settings show **Context** as used /
limit tokens and a percentage once a reply reports usage; before that the size is unknown.

- **Compact now** asks OpenCode to summarise the older part of the chat. The bot also does it on its own when the
  session reaches the threshold — the smaller of a 200k-token fixed cap (adjustable) and half the model window — or
  early after 50 minutes idle with 100k tokens or more, before the prompt cache expires.
- **Routines** can run in **this chat** or in **a subagent**. A subagent keeps the run out of the transcript. New
  routines start there; a routine created before this option keeps running in the chat.
- **Open work** is a short checklist that travels with the bot: it is in the prompt, in `topics/open-work.md`, and it
  survives a new conversation. Add, tick and delete tasks in the bot settings.
- **Handoff**: starting a new conversation writes `topics/handoff.md` with what the bot was doing, what it changed and
  what comes next. The new chat gets a pointer to that file instead of a copy of the old transcript, and memory is
  never cleared. See [`docs/context.md`](docs/context.md).

### Two avatar families, six states each

![Avatars](docs/images/avatars.png)

The avatars are **Open Bot Avatar v0.5.2** (MIT) rendered natively: cat, ghost, book, brain, rocket, star, cloud,
shield, bunny, camera, palette, witch hat, controller, barbell, mug, light bulb, chat, sprout, watering can, bull, egg,
magnifier and paint brush. Each one has idle, thinking, working, waiting, blocked and done states, with solid, glass,
metal, flat, fuzzy and plush materials, and the animation pauses when the window loses focus.

**Plush** covers any of them in fur, in the bot's color, with felt eyes that blink and follow the pointer. Thinking and
blocked turn the bot into felt balls and a felt exclamation mark:

![The six states of a Plush cat](docs/images/plush-states.png)

**Bloub** (MIT, by Jérémy Perret and MeowSora) is the second family: 14 shapes with an expression picker, in **Flat** or
**Plush**. Plush adds six characters: Nexo, Vita, Cloe, Malu, Yoshi and Fred. Changing the style keeps the shape, the
expression and the color; a character turned Flat becomes the shape it is made from.

![Bloub avatars, flat and plush](docs/images/bloub.png)

### Real-time voice calls

Bots can hold real-time voice calls through **Fish Audio** (Voice Agents or Realtime), **OpenAI** (Realtime & GPT-Live), **ElevenLabs Agents**, or
**Grok / xAI**, with optional `think_with_opencode` delegation to the bot's real OpenCode session (tools, skills, and
memory). Start a call from the green phone pill, the command palette, or by asking the bot (`bots_call`).

- **Where calls open:** Settings › Bots › Calls › **Open calls in**: a phone-sized **Window** (default, from your browser: Chrome, Edge or Brave,
  opened centered over OpenCode Desktop; drag it anywhere), the **Bot's panel**, or the **System browser**. **Phone frame** draws an
  iPhone 14 Pro, Pixel 6 Pro, Galaxy S8 or iPhone 8 around the window, from
  [Devices.css](https://github.com/picturepan2/devices.css) (MIT).

- **Setup guide for OpenCode agents & users:** [`call/AGENT_SETUP_GUIDE.md`](call/AGENT_SETUP_GUIDE.md) ([Español](call/AGENT_SETUP_GUIDE.es.md))
- **Fish Audio step-by-step:** [`call/GUIDE.md`](call/GUIDE.md) ([Español](call/GUIA.md)) · **Standalone notes:** [`call/README.md`](call/README.md)
- **Zero tunnel for every provider:** the four run `think_with_opencode` as a **Client Tool** inside the page, over the
  call's own real-time channel. The provider asks the page for the answer, the page reaches the loopback server, so a
  call needs only the provider key: no public URL and no exposed port.
- **Requirement for voice calls:** Node.js 20+ (22+ recommended for `node:sqlite` bot discovery).

## Installation

**Requirements**

- **Windows or Linux.** The plugin writes its files through PowerShell on Windows and POSIX `sh` on Linux. Arch is the
  tested reference Linux distribution; other distros are not blocked.
- **OpenCode Desktop with GUI plugin contract 1.22.**
- **Settings › Preferences › Interface layout › Side tabs.** Without Side tabs the Bots section is not drawn.
- For routines: OpenCode's experimental **Automations** enabled (`"automations": true`). Without it, creating or
  editing routines fails.

**Install**

```sh
opencode plugin add github:anak1n-twelf/rune-bots#main
```

With `#main`, OpenCode Desktop checks for updates at startup and every 24 hours, installs the new version and reloads
the plugin; if the new version does not load, the previous one stays active. Without `#main`
(`github:anak1n-twelf/rune-bots`) the installed version stays until you run `opencode plugin update`.

Uninstall:

```sh
opencode plugin remove github:anak1n-twelf/rune-bots#main
```

**Manual install:** clone the repository into `~/.config/opencode/plugins/` (Windows
`%USERPROFILE%\.config\opencode\plugins\`), or add a local path to `"plugins"` in
`~/.config/opencode/opencode.jsonc`. Do not copy the plugin into the app's installation directory; the updater will
replace it.

At first start, OpenCode Desktop asks for permission for the capabilities declared in `plugin.toml`. To turn the
plugin off without uninstalling, use **Settings › Extensions › Plugins** (the switch turns off only the desktop UI;
**Reload** reloads it after a failure), or prefix the plugin id with `-` (`-ID`) in `"plugins"`.

Open **Settings › Bots** to add your first bot, or adopt an existing agent. Pick a **main bot**: only it can read and
change the others through the `bots_*` tools.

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
folder, also outside the plugin folder, so both survive updates. From a checkout: `git pull` and reload, or use `dev/update.ps1` for a release zip.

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
  sidebar appearance (layout, size, pointer-following eyes, default material), the **Composer** switch, the avatar
  gallery and the call settings. The main bot switch is in a bot's own panel, **Team** tab.
- **In a bot's composer** the strip above it opens the bot's **Panel** or starts a **Call**; the **+** menu can switch to
  another bot or call one, and `@bot:` mentions any bot by name from any composer.

## How memory works

| Piece | Where |
| --- | --- |
| Memory index | `~/.config/opencode/bots/<agent>/MEMORY.md` |
| One file per topic | `~/.config/opencode/bots/<agent>/topics/<topic>.md` |
| Open work | `~/.config/opencode/bots/<agent>/topics/open-work.md` |
| Handoff to the next chat | `~/.config/opencode/bots/<agent>/topics/handoff.md` |
| Replaced wording | `~/.config/opencode/bots/<agent>/archive.md` |
| Agent and prompt | `~/.config/opencode/agents/<agent>.md` |

- A fact with the same topic key replaces the previous one; the old line goes to `archive.md`.
- The prompt carries a 4 KB budget: the newest essential facts are inlined, the rest are pointers the bot can read.
- Manual memories are pinned: another bot's note cannot replace or delete what you wrote.
- Open work and the handoff are capped at 20 tasks and 4 KB. They are plain Markdown, so the next chat reads them
  instead of the whole transcript.
- A best-effort pattern check skips a new memory line that looks like a password, token, key, PIN or card number; it is
  not a guarantee. See [PRIVACY.md](PRIVACY.md).
- Only the user's own messages teach. The review reads the newest 100 messages, so a long turn cannot lose the message
  that started it.

## Compatibility

- **JavaScript only.** OpenCode Desktop uses JavaScript (Psychoscript, CommonJS) for GUI plugins. The folder ships
  `init.js` and its `.js` modules. The `.luau` tree was removed on 2026-12-08 (decision: only current builds count).
  `plugin.toml` has no `entry` key; the host loads `init.js`.
- Contract `1.22`. Newer host APIs stay behind `typeof`/`ctx.contract` guards, with older-host fallbacks kept where
  they existed (sidebar slot, session routing, panel).
- **The JavaScript tree is the only tree.** Locales, icons and stores are shared.
- **Windows and Linux.** Agent and memory files are written as the user who launched OpenCode Desktop, through
  PowerShell on Windows and POSIX `sh` on Linux. The App service's platform is pinned at startup, with a
  PowerShell-first probe as the fallback on hosts that do not expose it. Arch is the tested reference Linux
  distribution; other distros are not blocked. See
  [SECURITY.md](https://github.com/anak1n-twelf/rune-bots/blob/main/SECURITY.md). `plugin.toml` declares both
  platforms.
- On hosts without the newer APIs, clicking a bot may open its settings instead of its chat, and the bot-to-bot tools
  may be absent.
- Routines depend on OpenCode's experimental Automations API.

## Privacy

Memory is plain Markdown under `~/.config/opencode/bots/<agent>/`. Hidden HTML comments stay in the session transcript
and are sent again to your model provider on later turns, together with the memory inlined into the prompt. Routines
send that prompt on a schedule. Voice calls send microphone audio to the selected voice provider, store the call
transcript under the bot's folder and keep keys in the plugin's data folder. Remote mode writes bot files on the server
you configure. Full detail: [PRIVACY.md](PRIVACY.md).

## Development

| Path | What it is |
| --- | --- |
| `plugin.toml` | Manifest: id `bots`, contract `1.22`, Windows and Linux, stores `bots` and `prefs`; no `entry` key |
| `init.js` | Window half: store, adoption, chat, composer slot/menu/mentions, session ownership, routines, memory review, `bots_*` tools |
| `model.js` | Pure model: bot record, prompts, memory files, open work, handoff, secrets, avatars |
| `agentfile.js` | File writer for the agent file and the memory folder (PowerShell on Windows, POSIX `sh` on Linux) |
| `panel.js` | Settings panel: behavior, memory, team, routines, open work |
| `view.js` | Sidebar section and the Settings › Bots page |
| `team.js` | Bot-to-bot tools and the activity log |
| `chat.js` | Thin wrappers over the OpenCode HTTP API |
| `routines.js` | Schedule kinds, labels and where a routine runs |
| `utf8.js` | JavaScript only: byte lengths, UTF-8 cuts and base64 (Psychoscript has no `Buffer`) |
| `locales/` | English and Spanish strings; add every new key to both files |
| `docs/images/` | The illustrations in this README |

The plugin has no build step. Edit the JavaScript, restart OpenCode Desktop (or reload the plugin in **Settings ›
Extensions › Plugins**) and try it. For a change that touches loading, run the isolated checker from the repository
root, or the fast checks first:

```powershell
node dev/verify.mjs
pnpm test
powershell -ExecutionPolicy Bypass -File dev/check.ps1 -Only bots -Root "$env:TEMP\rune-bots-check"
```

On any POSIX shell, `sh dev/check.sh` runs the dependency-free platform tests and checks the source tree and the
manifest without launching OpenCode Desktop. Pass a plugin folder as the first argument to check a different checkout.
CI runs `dev/verify.mjs` and the unit tests. From a checkout, `dev/update.ps1` still installs a release zip manually.

## Repository layout

| Path | What it is |
| --- | --- |
| `bots/` | The plugin: `plugin.toml`, JS modules, locales, avatar rigs, screenshots, README (EN/ES), PRIVACY, CHANGELOG |
| `bots/init.js` · `bots/model.js` · `bots/agentfile.js` · `bots/panel.js` · `bots/view.js` | Window half, pure model, file writer, settings panel, sidebar and Settings › Bots |
| `bots/team.js` · `bots/chat.js` · `bots/routines.js` | Bot-to-bot tools, OpenCode HTTP wrappers, routines |
| `bots/call/` | Optional real-time voice calls: local server, providers and call page |
| `bots/remote-server/` | Optional remote bots companion server and its tests |
| `bots/docs/` | Context notes and the screenshots used in this README |
| `dev/verify.mjs` · `dev/check.sh` · `dev/check.ps1` | Package check, POSIX checks and isolated host checker |
| `dev/update.ps1` | Downloads the latest release, backs up and replaces the installed plugin |
| `plugin.schema.json` | Schema for `plugin.toml` (editor hint) |
| `.github/` | Issue and PR templates, tests workflow |

## Project docs

- [Privacy](PRIVACY.md) — where memory lives, what reaches the model provider, routines, voice calls and remote mode.
- [Security](https://github.com/anak1n-twelf/rune-bots/blob/main/SECURITY.md) — file writes and how to report a vulnerability.
- [Contributing](https://github.com/anak1n-twelf/rune-bots/blob/main/CONTRIBUTING.md) — license of contributions, locales and the test plan.
- [Changelog](CHANGELOG.md) — release history, newest first.

## Contributing

Issues and pull requests are welcome. See
[CONTRIBUTING.md](https://github.com/anak1n-twelf/rune-bots/blob/main/CONTRIBUTING.md).

## License and attribution

MIT. See [`LICENSE`](LICENSE). Third-party work and license texts are in
[`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md):

- Base prompts in `base_prompts.js`: **OpenCode** (MIT).
- Avatars, rigs and the motion/frame ports: **Open Bot Avatar v0.5.2** by Dominik Scholz (MIT); see
  `assets/avatars/LICENSE` and `assets/avatars/NOTICE.md`.
