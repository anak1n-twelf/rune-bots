<div align="center">

# Rune Bots

**Your OpenCode agents, as teammates: a face in the sidebar, one chat that never ends, memory, routines and voice calls.**

[![Release](https://img.shields.io/github/v/release/anak1n-twelf/rune-bots?label=release)](https://github.com/anak1n-twelf/rune-bots/releases/latest)
[![Tests](https://github.com/anak1n-twelf/rune-bots/actions/workflows/test.yml/badge.svg)](https://github.com/anak1n-twelf/rune-bots/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![OpenCode Desktop](https://img.shields.io/badge/OpenCode%20Desktop-contract%201.22%2B-6f42c1)](#install)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20Linux%20%7C%20macOS-2ea44f)](bots/README.md#compatibility)

[Quickstart](#quickstart) · [Examples](#what-you-can-do-with-it) · [Feature tour](#feature-tour) · [Install](#install) · [Docs](#project-docs) · [Español](bots/README.es.md)

</div>

![Rune Bots](bots/docs/images/hero.jpg)

## Quickstart

```sh
opencode plugin add github:anak1n-twelf/rune-bots#main
```

1. Open OpenCode Desktop and confirm **Bots** when it asks for its capabilities.
2. Turn on **Settings › Preferences › Interface layout › Side tabs**. The bots live in that sidebar.
3. Go to **Settings › Bots › Create bot**, give it a name and a face, and say hello.

Bots turns OpenCode agents into persistent teammates. Each bot is still an OpenCode agent, with its own session, skills
and permissions. The plugin adds what makes it feel like somebody: a name, an animated avatar, one continuous chat and
a memory.

It is a thin layer on purpose. Bots are agents, chats are sessions and routines are OpenCode Automations: there is no
second runtime, no second scheduler and no database. Memory is also written as plain Markdown, so you can always open it.

## What you can do with it

A small team to copy. Paste each text in the bot's **Behavior › Instructions** and add the routine in **Routines**.

| Bot | Instructions | Routine | Connections |
| --- | --- | --- | --- |
| 🐱 **Nova**, main bot | *Run the team: split the work, ask the right bot and bring me one short answer. Always say what still needs me.* | Weekdays at 09:00: *What needs me today?* | Google Calendar, read only |
| 📖 **Sage**, research | *Find primary sources, open them, and give me the link next to every claim. Say when you are not sure.* | Every Monday at 09:00: *What changed in the libraries we use?* | None |
| 🔎 **Scout**, bugs | *Reproduce first, then explain the cause in two sentences. Do not touch the code until I say so.* | Every 4 hours: *Any new issue I should look at?* | GitHub, read only |
| 🖌️ **Quill**, docs | *Write like the existing docs. Short sentences, one example per idea.* | None | Notion, ask before changes |

Then just talk to them:

| You write | What happens |
| --- | --- |
| *"From now on answer me in English, and never deploy on a Friday."* | The bot remembers it in every later chat. You can see it, add to it or delete it in **Memory**. |
| *"Ask Scout if the login bug is still there, and have Quill write the note."* | Bots message each other with `bots_ask`, and the replies come back to the bot you asked. |
| *"Create a bot that reviews our pull requests."* | The main bot creates it. It cannot give another bot full access. |
| *"Call me."* | The bot opens a voice call with `bots_call`. |
| `@bot:` in any composer | A list of your bots, to mention one by name. |

## Feature tour

The screenshots are the real plugin with a sample team.

### Who needs you, at a glance

<img align="right" width="300" src="bots/docs/images/sidebar.gif" alt="The Bots section: Atlas needs you, four bots have new messages and seven are asleep">

The **Bots** section sits in the left sidebar, above your sessions.

- **Needs you** lists the bots that are waiting for an answer or a permission, with the reason.
- **New messages** show their first words in a bubble over the bot that wrote them.
- **Awake and asleep:** the bots you use are big, the rest sleep below until they have something to say.
- Click a face to open its chat. Click the title to search all your bots.

Bots blink, think, work and celebrate, and their eyes can follow the pointer. The animation stops when the window loses
focus.

<br clear="right">

### Twelve sidebars, for two bots or for thirty

![Eight of the twelve sidebar layouts](bots/docs/images/layouts.png)

These are eight of the twelve; the others are **Compact list**, **Teams**, **Spotlight** and **Dock**. Choose one in
**Settings › Bots › Sidebar**, with a live preview, and set names, sizes, where **Needs you** goes and how new
messages look.

<p align="center"><img width="640" src="bots/docs/images/settings.png" alt="Settings › Bots › Sidebar with its live preview"></p>

### One chat and one settings page per bot

<p align="center"><img width="640" src="bots/docs/images/profile.png" alt="The Profile tab of a bot"></p>

A bot keeps one conversation in the main view of the app. A strip above the composer shows its face and state, with
**Panel** and **Call** buttons.

Its settings page has a tab each for **Profile**, **Behavior**, **Connections**, **Memory**, **Routines**, **Team**,
**Chat** and **Fridge**. That is where you pick the model, the **Build** or **Plan** base, the permission (`Ask`, `Read-only` or
`Full`) and the skills it may use. Saving writes a normal OpenCode agent file.

### Memory you can read

<p align="center"><img width="640" src="bots/docs/images/memory.png" alt="The Memory tab of a bot"></p>

The bot learns from what **you** say. A repeated topic replaces the old fact, and each one says where it came from:
you, a chat or another bot. Nothing is learned from routines, or from turns that read mail, the web or other outside
text, because that text may carry somebody else's instructions.

```text
~/.config/opencode/bots/bot-nova/
├─ MEMORY.md             index of what it knows
├─ topics/<topic>.md     one file per topic
├─ topics/open-work.md   its to-do list, up to 20 tasks
├─ topics/handoff.md     what a new conversation needs to know
├─ knowledge/            documents you give it (.md, .txt, .json, .csv)
└─ archive.md            facts that were replaced
```

Long chats are summarised on their own at about 65 per cent of the context, when the bot is idle. **New conversation**
starts clean with a handoff, and the memory stays. What reaches your model provider is in [Privacy](bots/PRIVACY.md).

### Routines

<p align="center"><img width="640" src="bots/docs/images/routines.png" alt="The Routines tab with three routines"></p>

Daily, weekdays, weekly, every N hours, once, or a cron such as `0 9 * * 1-5`. A routine runs in the bot's chat or in a
subagent that keeps the work out of it, and **Run now** tests it on the spot.

### Fridge: a page your bots fill

Ask a bot to keep something in view (*"put this month's sales on my fridge"*) and it adds a card: a number with its trend,
a chart, a table, a to-do, a calendar, a picture or a small page of its own. Open it from under the bots in the sidebar.

- **One for each bot,** with its own tabs, and **General**, where you bring the cards you want together. Its bot still keeps
  each card up to date.
- **Notes:** any card can look like a paper note, pinned to the grid or loose and turned as you like.
- **Yours to edit:** add, change, cross off and delete lines right on the card.
- **Cards that update themselves** run code you review and allow once, with only the files, sites and commands it lists.
  They need Node.js 25 or later.

[All the cards and how they work](bots/README.md#fridge-a-dashboard-your-bots-fill).

### Your apps, bot by bot

| Pick from 60 services | Decide what each bot may do |
| --- | --- |
| ![The Connect apps gallery](bots/docs/images/connect-apps.png) | ![The Connections tab with an access level per service](bots/docs/images/connections.png) |

Gmail, Google Calendar, Drive, Slack, Notion, GitHub, Linear, Figma and more, through the vendors' own MCP servers.
OpenCode does the sign-in. Every bot starts with **No access**; you raise it to **Read only**, **Ask before changes** or
**Full access**. Google, Slack and GitHub need an app key of your own, and the gallery guides you.

### Voice calls

<img align="right" width="230" src="bots/docs/images/call.png" alt="The call window with Nova, ready to call">

Press the green phone and talk. The voice comes from **Fish Audio**, **OpenAI**, **ElevenLabs** or **Grok**, with your
own key, and the bot's real OpenCode session can do the thinking, with its tools and memory.

- No tunnel and no open port: a call only needs the provider's key.
- In its own window, in the bot's panel or in your browser, with an optional phone frame.
- The transcript and a summary go to the chat when you hang up.

It needs Node.js 20 or later. Set it up with the [call guide](bots/call/AGENT_SETUP_GUIDE.md).

<br clear="right">

### Faces

![The 23 Open Bot Avatar shapes in Plush](bots/docs/images/avatars.png)

![One cat in the seven materials: flat, solid, glass, metal, plush, sticker and matrix](bots/docs/images/materials.png)

23 shapes from **Open Bot Avatar** in seven materials and any color, each with six states. The second family,
**Bloub**, adds 16 shapes with an expression picker. Both are MIT; [see them all](bots/README.md#two-avatar-families-six-states-each).

### And also

- **Share a bot** as a `.bot.json` template: profile, instructions, documents and its own skills, without memory or
  secrets.
- **Bot-only skills:** procedures that belong to one bot.
- **Remote server:** keep the bots on another machine with the optional [companion](bots/remote-server/).
- **English and Spanish** interface.

## Install

```sh
opencode plugin add github:anak1n-twelf/rune-bots#main
```

| You need | For |
| --- | --- |
| Windows, Linux or macOS, and OpenCode Desktop (formerly OpenCode Rune) with plugin contract 1.22 or later | Everything |
| The **Side tabs** layout | The Bots section of the sidebar |
| `"automations": true` in the OpenCode config | Routines |
| Node.js 20 or later on PATH (22 recommended) and a voice provider's key | Voice calls |

**Updates.** With `#main`, OpenCode checks at startup and every 24 hours, installs the new version and reloads it. If it
fails to load, the previous one keeps running. Without `#main`, run `opencode plugin update`. Your bots, their memory
and your call keys live outside the package, so updates keep them.

**Coming from a zip or a manual copy?** The old folder would run instead of the package. Follow
[the migration steps](bots/README.md#installation) first: they save your call keys before removing it.

**Turn it off or remove it.** Use the switch in **Settings › Extensions › Plugins**, or run
`opencode plugin remove github:anak1n-twelf/rune-bots#main`. If you used Connections, disconnect them first:
[why](bots/README.md#installation).

### Install with an agent

Paste this in OpenCode, or in any agent with a shell:

```text
Install the Bots plugin for OpenCode Desktop from https://github.com/anak1n-twelf/rune-bots

1. If a "bots" folder exists in the rune-opencode plugins folder (Windows: %APPDATA%\rune-opencode\plugins\bots;
   Linux: ~/.local/share/rune-opencode/plugins/bots), stop. Do not delete it: tell me to follow "Coming from a zip or
   a manual copy?" in bots/README.md of that repository.
2. Run: opencode plugin add github:anak1n-twelf/rune-bots#main
   If opencode is not on PATH, use the CLI shipped with OpenCode Desktop.
3. Do not edit other plugins or config entries, do not touch ~/.config/opencode, and do not restart the app.
4. Tell me the installed version, and remind me to confirm Bots when the app asks for its capabilities.

If anything fails, stop and show me the error.
```

## Project docs

- [Manual](bots/README.md) ([Español](bots/README.es.md)): every feature in detail, install, migration, compatibility.
- [Privacy](bots/PRIVACY.md): where memory lives and what reaches the model provider.
- [Changelog](bots/CHANGELOG.md): what changed in each version.
- [Security](SECURITY.md): file writes and how to report a vulnerability.
- [Contributing](CONTRIBUTING.md) and [Code of conduct](CODE_OF_CONDUCT.md).

## Development

Plain JavaScript, no build step. The plugin is in `bots/`:

| Path | What it is |
| --- | --- |
| `init.js` | Store, chat, routines, memory review and the `bots_*` tools |
| `view.js` · `panel.js` | Sidebar and **Settings › Bots** · the bot's own settings page |
| `model.js` · `agentfile.js` | Bot record, prompts and memory · writing the agent file and memory folder |
| `connections*.js` | Service list, sign-in and access levels |
| `dashboard*.js` | Fridge: its cards, its page and the code that updates cards |
| `call/` · `remote-server/` | Voice calls · optional remote companion |

```sh
node dev/verify.mjs                  # package, manifest, syntax and locales
node --test bots/test/*.test.js      # plugin tests, no app needed
sh dev/check.sh                      # POSIX checks for Linux and macOS
```

On Windows, `dev/check.ps1 -Only bots -Root <empty folder>` loads the plugin in an isolated instance. It takes over the
OpenCode background service while it runs, so do not start it from the app you are using. Look at the app after any
visual change, and add every new text to both locales.

## License

MIT. See [`LICENSE`](LICENSE). Third-party work is listed in
[`bots/THIRD_PARTY_NOTICES.md`](bots/THIRD_PARTY_NOTICES.md): OpenCode base prompts, Open Bot Avatar v0.5.2,
Bloub and Devices.css (MIT), and the voice libraries bundled with the call page (Apache-2.0 and MIT; full texts in
[`bots/call/public/vendor/LICENSES.txt`](bots/call/public/vendor/LICENSES.txt)).