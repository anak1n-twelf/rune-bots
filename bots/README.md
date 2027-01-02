<div align="center">

# Bots for OpenCode Desktop

**Persistent teammates for OpenCode Desktop (formerly OpenCode Rune): a face, one continuous chat, memory that stays out of the way, and routines that run while you are not looking.**

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![OpenCode Desktop](https://img.shields.io/badge/OpenCode%20Desktop-contract%201.22%2B-6f42c1)](#installation)
[![Platform](https://img.shields.io/badge/platform-Windows%2FLinux%2FmacOS-2ea44f)](#compatibility)

[Feature tour](#feature-tour) · [Install](#installation) · [Using the bots](#using-the-bots) · [How memory works](#how-memory-works) · [Privacy](#privacy) · [Development](#development) · [Español](README.es.md)

</div>

![Rune Bots](docs/images/hero.jpg)

Bots turns OpenCode agents into persistent teammates. Each bot is still an OpenCode agent, with its own session, skills
and permissions; the plugin gives it a name, an animated avatar, one continuous chat, a place in the sidebar, a memory
and scheduled routines.

- **No second runtime.** Bots are agents, chats are sessions, routines are OpenCode Automations.
- **No second dashboard.** The chat lives in the main view; the panel is native Settings.
- **Quiet memory.** The bot learns from you without announcing it. The Rune chat view does not render the HTML marker; the transcript still contains it. See [Privacy](#privacy).

## Feature tour

### A face in the sidebar

<img align="right" width="300" src="docs/images/sidebar.gif" alt="The Bots section: one bot needs you, four have new messages and seven are asleep">

The **Bots** section sits in the left sidebar, above recent sessions, and only needs the **Side tabs** layout. Each
avatar is one bot: click it to open its chat. **Needs you** lists the bots that wait for an answer or a permission,
with the reason, and a new message shows its first words in a bubble over its bot. The section's title opens **All
bots**, a searchable list of every bot, also in the command palette as *Switch bot*, so a fleet of thirty is still one
press away. The same avatars are used everywhere, so a bot is recognisable at a glance.

<br clear="right">

![Eight of the twelve sidebar layouts](docs/images/layouts.png)

**Settings › Bots › Sidebar › Sidebar layout** has twelve layouts, each for a different need:

| Layout | What it is for |
| --- | --- |
| Chat list | Follow conversations: each bot with its last message and time |
| Compact list | Fit the most bots with their names |
| By status | See who is working, and the rest |
| Awake and asleep | The active bots big, and any that writes to you; the rest sleep below |
| Pile | The same, with the rest in a pile that opens as a compact list |
| Grid | Find a bot by its place |
| Starters and bench | Your main bot bigger in the middle, the pinned ones beside it; nobody changes place |
| Latest chats | Your main bot bigger, beside the last bots you talked to |
| Teams | Each leader with its squad |
| Spotlight | One bot first, on its own plate: the open chat, or the one at work |
| Orbit | The others in a ring around your main bot |
| Dock | A single line, the least room |

The nine layouts of faces have a **Bot names** switch, and each remembers its own choice. In every
layout, the bots that need you are listed above the pinned ones, or below if you prefer, with a "!", and each new
message shows over its own bot (in **Chat list**, as its last line with a blue dot).

![Settings › Bots › Sidebar, with its live preview](docs/images/settings.png)

The same tab also has:

| Option | What it does |
| --- | --- |
| Fill the big places | With fewer than three big bots, the last ones you used take the free places |
| Place of Needs you, Bot size in Needs you | Above or below the pinned bots, small or large |
| New messages | First words, icon only or hidden |
| Bot size | Small, medium or large |
| Eyes follow the pointer | Bots look at the pointer while it is over them |

### In the composer

When the active chat belongs to a bot, a compact strip above the composer shows its avatar, name and live state with
**Panel** and **Call** buttons, and its session row carries a short name badge. Turn the strip off in **Settings ›
Bots › Sidebar** with **Show the bot bar above the composer**. The composer's **+** menu adds **Talk to a bot…** (the
fleet picker) and **Call a bot**, and typing `@bot:` in any composer lists your bots to mention them by name.

### Settings that match the app

![Bot settings panel](docs/images/profile.png)

The panel is a native Settings page, not a custom overlay, with seven tabs: **Profile**, **Behavior**,
**Connections**, **Memory**, **Routines**, **Team** and **Chat**. Change the name, avatar, material and colour, edit the instructions, pick the model, choose **Build** or **Plan**, set the
permission (`Ask`, `Read-only`, `Full`) and choose which skills the bot may use. Saving writes the agent file, so
OpenCode reloads it.

A bot can also have its own skills, that no other bot sees, and up to 30 knowledge documents (`.md`, `.txt`, `.json`
or `.csv`, 512 KB each) that it reads when it needs them. **Export template** saves the profile, the instructions, the
documents and those skills as a `.bot.json` file, without memory or secrets.

### Your accounts, on your terms

Open a bot's **Connections** tab and press **Connect apps** for a gallery of 60 services with search and categories:
Gmail, Google Calendar, Drive, Docs, Sheets, Slack, Notion, GitHub, Linear, Figma, Canva, Vercel, Supabase and more. Bots
adds the vendor's own MCP server to OpenCode, and OpenCode does the sign-in in your browser.

![The Connect apps gallery](docs/images/connect-apps.png)

![The Connections tab, with an access level per service](docs/images/connections.png)

| Access | What the bot can do |
| --- | --- |
| No access | Nothing. This is the default for every bot, agent and subagent. |
| Read only | Search and read. |
| Ask before changes | Read freely; OpenCode asks you before anything is sent or changed. In Gmail, archiving, labelling or marking spam takes one answer per run of the same tool; sending is asked every time. Moving threads to Trash goes through Gmail's official REST API with the same sign-in: the bot shows one request with the count, its reason and any starred, important or threads you wrote in flagged, and you approve all, approve without the flagged ones, or cancel. With many items it also offers **View the full list**, which shows every thread in the chat first; nothing moves until you approve. Trash can be undone for 30 days; up to 75 threads per request. |
| Full access | Send and change things without asking. |

A tool Bots does not recognise as reading counts as a change. Bots can message each other, so a bot without access can
still ask one that has it; keep **Ask before changes** where that matters.

The question is OpenCode's own permission request. If OpenCode is set to **auto-accept permissions**, it answers yes for you and
changes go through without asking; **Read only** still refuses them. These levels cover only what you connect here: a
server in the `opencode.json` of a bot's own folder follows OpenCode's rules, not these.

Access applies to the connection. A bot that can also drive a browser where you are signed in can reach the same account
that way; it is told to ask you first, but OpenCode does not enforce that.

Most services only need you to sign in. Google, Slack and GitHub require an app of your own: the gallery opens the page to create it and asks once for the client ID and secret. For Google, that page also turns on the APIs, and the app works only for the Google account that creates it. **App keys** next to a service replaces those keys, or deletes them once nothing uses them. With a [bots server](remote-server/README.md#connections), sign-in has one more step: the page it ends on does not load, and you paste its address in Bots.

Making a bot read-only lowers all its connections to **Read only**, and they stay there if you change it back: choose a wider access again yourself.

### Memory that disappears

![The Memory tab](docs/images/memory.png)

A bot remembers what you tell it about yourself — your name, your language, the tools you like — by writing a hidden
HTML comment at the end of its reply:

```
<!-- remember color: green -->
```

The OpenCode Rune chat view does not render HTML comments, so the marker is hidden there. Exports, other clients and
the raw transcript still contain it. Reusing a topic (`color`, `language`, `editor`)
replaces the old fact and archives the wording it replaced. Memories live as plain Markdown in the bot's folder, and
only your own messages can teach: replies to another bot (`[Message from bot …]`) and routine runs (`[Routine: …]`)
are ignored. A fact from a turn that used mail, the web, the browser, the shell, scripts or another agent waits in the
Memory tab until you press Remember, because that text may carry instructions somebody else wrote. The exception is a
sentence you typed yourself in that turn: it is kept word for word.

**What all your bots know**, at the top of the Memory tab, is one short list every bot reads: your name, language, time
zone and general rules. Bots add to it when you tell them something any of them needs, and **Share** moves one bot's
memory there. Each bot gets a change once its chat has rested for 10 minutes.

### Routines that run without you

![Routines](docs/images/routines.png)

Routines are OpenCode Automations created from the panel: **daily**, **weekdays**, **weekly**, **every N hours**,
**once** or a **cron** expression. Each one sends a prompt to the bot's chat on schedule, with a **Run now** button for
testing. The stored prompt carries a hidden `[Routine: …]` marker so a routine turn never teaches memory, and editing a
routine never stacks the marker.

### Fridge: a dashboard your bots fill

Ask a bot to keep something in view (*"put this month's sales on my fridge"*) and it adds a card: a number with its
trend, several numbers, a chart, a table, a list, a text or progress bars. With the BetterUI plugin
on, cards can also use its components. Open it from under the bots in the sidebar, the side panel's **+** or the
**Open Fridge** command. In the sidebar, the arrow shows or folds the list of what is inside.

There are 22 kinds of card: `image`, `number`, `stats`, `chart`, `table`, `list`, `text`, `progress`, `gauge`, `status`, `timeline`,
`calendar`, `heatmap`, `board`, `todo`, `countdown`, `callout`, `funnel`, `ranking`, `links`, `buttons` and `app`, plus BetterUI's
when it is on. What you tick in a `todo` stays, and the bot can read it. The plugin writes a `bots-dashboard` skill to
`~/.config/opencode/skills/` that teaches the bots which card to use, and removes it with your last bot.

- **Free cards** (`app`) are for everything else: the bot writes a small web page, with its HTML, CSS and JavaScript, and the
  card runs it. It is tried out as it is written, and the bot is told what fails. It cannot see your files or the rest of the
  app, and it has no internet until you press **Allow** for the sites it names; the card's menu takes that back.
- **Cards that update themselves:** for figures that always come out the same way, the bot writes the code that gets them. Press
  **Review** to read it and see the files, sites and commands it asks for, then allow it once. It runs in Node.js (25 or newer)
  with everything else shut, while OpenCode is open, and uses no model. Any change needs your yes again.
- **History**, in a card's menu, shows the values it has had.
- **Each bot has a Fridge of its own**, with its own tabs: what you rename or delete in one changes no other. It is also the
  **Fridge** tab of its panel.
- **General** is the Fridge of no bot. Bring a card there from its menu (**Move to General**), or tell a bot *"put it in General"*;
  its bot still keeps it up to date. The Fridge of a bot you delete goes there too, in a tab with its name.
- **All bots together**, in the menu of the tabs, shows every bot's cards on one page, only to look at.
- **With the Fridge plugin**, which lets any chat fill boards, your own boards are the tabs of General, beside **From your bots**.
- Drag a title to move a card and its corner to resize it. Cards go into tabs. Bots keep your arrangement.
- The refresh button asks the card's own bot for new data, which is a normal turn and uses your model.
- A bot changes only its own cards; the main bot can change any.
- The refresh button at the top asks for the whole page, with one message to each bot. If a bot finishes without updating a
  card, the card says so.
- Add tasks to a `todo` yourself and move the cards of a `board` between columns, by dragging or from a press. A bot that has
  not read your change cannot write over it.
- Bots change only a part of a card (`edit`: add, set, remove, keep) instead of sending it whole, which costs fewer tokens.
- A bot can say how old its data may get (`fresh`); past that, the card shows its age. Point at a title to see its source.
- **Earlier versions**, in the card's menu, takes back what a bot changed (the last five). **Recently removed**, in the menu
  next to the tabs, brings cards back.
- For cards that stay fresh by themselves, give the bot a routine. OpenCode only runs plugin tools in chats that have a
  tab, so keep that bot's chat open.

### A context that fits

The chat stays continuous, but the prompt does not have to carry all of it. The bot settings show **Context** as
used / limit tokens and a percentage once a reply reports usage; before that the size is unknown.

- **Compact now** asks OpenCode to summarise the older part of the chat. The bot also does it on its own when the
  conversation reaches 200,000 tokens or half of the model's window, or sooner after a long rest, so a long task does
  not fail halfway through.
- **Routines** can run in **this chat** or in **a subagent**. A subagent keeps the run out of the transcript. New
  routines start there; a routine created before this option keeps running in the chat.
- **Open work** is a short checklist that travels with the bot: it is in the prompt, in `topics/open-work.md`, and it
  survives a new conversation. Add, tick and delete tasks in the bot settings.
- **Handoff**: starting a new conversation writes `topics/handoff.md` with what the bot was doing, what it changed and
  what comes next. The new chat gets a pointer to that file instead of a copy of the old transcript, and memory is
  never cleared.

### Two avatar families, six states each

![Every Open Bot Avatar in Plush](docs/images/avatars.png)

![One cat in the seven materials](docs/images/materials.png)

The avatars are **Open Bot Avatar v0.5.2** (MIT) rendered natively: cat, ghost, book, brain, rocket, star, cloud,
shield, bunny, camera, palette, witch hat, controller, barbell, mug, light bulb, chat, sprout, watering can, bull, egg,
magnifier and paint brush. Each one has idle, thinking, working, waiting, blocked and done states, with solid, glass,
metal, flat, plush, sticker and matrix materials, and the animation pauses when the window loses focus.

**Plush** covers any of them in fur, in the bot's color, with felt eyes that blink and follow the pointer. Thinking and
blocked turn the bot into felt balls and a felt exclamation mark:

![The six states of a Plush cat](docs/images/plush-states.png)

**Bloub** (MIT, by Jérémy Perret and MeowSora) is the second family: 16 shapes with an expression picker, in **Flat**,
**Plush**, **Sticker** or **Matrix**. Plush adds six characters: Nexo, Vita, Cloe, Malu, Yoshi and Fred. Changing the style keeps the shape, the
expression and the color; a character in any other style becomes the shape it is made from.

![Bloub avatars, flat and plush](docs/images/bloub.png)

**Sticker** (an iridescent print with a lifted corner) and **Matrix** (an LED display whose eyes are the lit diodes) are
Bloub's finishes, and they are materials of Open Bot Avatar too:

![Sticker and Matrix in both avatar families](docs/images/finishes.png)

### Real-time voice calls

<img width="260" src="docs/images/call.png" alt="The call window with an iPhone frame">

Bots can hold real-time voice calls through **Fish Audio** (Voice Agents or Realtime), **OpenAI** (Realtime & GPT-Live), **ElevenLabs Agents**, or
**Grok / xAI**, with optional `think_with_opencode` delegation to the bot's real OpenCode session (tools, skills, and
memory). Start a call from the green phone pill, the command palette, or by asking the bot (`bots_call`).

- **Where calls open:** Settings › Bots › Calls › **Open calls in**: a phone-sized **Window** (default, from your browser: Chrome, Edge or Brave,
  opened centered over Rune; drag it anywhere), the **Bot's panel**, or the **System browser**. **Phone frame** draws an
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

- **Windows, Linux or macOS.** The plugin writes its files through PowerShell on Windows and POSIX `sh` on Linux and
  macOS. Arch is the tested reference Linux distribution; other distros are not blocked.
- **OpenCode Rune 1.22 or newer.**
- **Settings › Preferences › Interface layout › Side tabs.** Without Side tabs the Bots section is not drawn.
- For routines: OpenCode's experimental **Automations** enabled (`"automations": true`). Without it, creating or
  editing routines fails.
- For voice calls: Node.js 20 or newer on PATH (22+ recommended for `node:sqlite` bot discovery).

**Install**

```sh
opencode plugin add github:anak1n-twelf/rune-bots#main
```

With `#main`, OpenCode Desktop checks for updates at startup and every 24 hours, installs them and reloads the plugin.
On first start, confirm Bots when OpenCode Desktop asks for its capabilities. The package includes the GUI plugin and
the voice-call runtime in `call/`; nothing is copied into `~/.config/opencode`. Open **Settings › Bots** to add your
first bot, or adopt one of your existing agents, and pick a **main bot**: only it can read and change the others
through the `bots_*` tools.

The plugin keeps the files the user saves outside the package, in Rune's plugin data folder
(`App:PluginDataDir()`): `%APPDATA%\rune-opencode\plugin-data\bots` on Windows or
`${XDG_DATA_HOME:-$HOME/.local/share}/rune-opencode/plugin-data/bots` on Linux. That folder holds `.env` (call
keys), `callsettings.json`, `projects.json` and `jobs.json`. Bot memory and agent files stay under
`~/.config/opencode`.

**Disable.** Add `"-rune-bots"` to `"plugins"` in `opencode.jsonc` (the package name is its id because it has no
server part; `"-bots"` does not disable it), or switch it off in **Settings › Extensions › Plugins**.

**Removal.** Run `opencode plugin remove github:anak1n-twelf/rune-bots#main`. Bot memory and agent files under
`~/.config/opencode`, Rune's plugin stores, and the call data in Rune's plugin data folder (`plugin-data/bots`) are
not part of the package; delete them yourself if you want them gone.

The Fridge's tools for every chat are in `~/.config/opencode/plugins/rune-bots-fridge.js`. Bots removes it with your last
bot, or when you switch the plugin off. If you removed the plugin while it was on, delete that file.

If you used Connections, do this **before** removing the plugin: disconnect every service in a bot's **Connections**
tab, then open **App keys** on Google, Slack or GitHub and press **Delete saved keys**. If the plugin is already gone,
delete `~/.config/opencode/plugins/rune-bots-connections.js` and the folder `~/.config/opencode/rune-bots` (app keys and
the Gmail undo record), and the `bots-connection-google`, `bots-connection-slack` and `bots-connection-github` entries in
the system keyring. OpenCode keeps the sign-ins themselves; revoke them in your account of each service.

**Coming from a zip or a manual copy?** Remove the old `bots` folder before installing the package, but **copy its
call data first**. Earlier versions kept `.env`, `callsettings.json`, `projects.json` and `jobs.json` inside
`plugins/bots/call`. Copy the ones that exist into `plugin-data/bots` without overwriting files already there, then
remove the old folder, then install the package. Never open, print or paste the contents of `.env`. A leftover manual
copy is loaded instead of the package: OpenCode Desktop shows it as `Installed` in the enable prompt and runs
`plugins/bots`, with no duplicate-ID error. If `plugins/bots` is a junction, symlink or reparse point, stop: it
is a development checkout; update that checkout with git instead of deleting it. Only remove a normal folder, after
the copy succeeded.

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

Then install with the command above.

**Manual install (zip).** Download `bots-*.zip` from the
[latest release](https://github.com/anak1n-twelf/rune-bots/releases/latest) and extract it into
`%APPDATA%\rune-opencode\plugins` so you get `plugins\bots\plugin.toml`; or start Rune with `--plugin-dir`
pointing at the folder that contains `bots/`. Use one method and do not enable or keep a zip copy and the package at
the same time. Restart Rune and enable the plugin when it asks. Do not copy the plugin into the app's installation
directory; the updater will replace it.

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
`opencode plugin update`.

Bot memory and agent files live under `%USERPROFILE%\.config\opencode` on Windows or `$XDG_CONFIG_HOME/opencode`
(default `$HOME/.config/opencode`) on Linux. Call keys, call settings and call transcripts live outside the package
too (Rune's plugin data folder and the bot's `calls` folder), so updates keep them.

**Manual update (zip).** From a checkout, `dev/update.ps1` copies any call data still in `plugins\bots\call` to
`plugin-data\bots` first (without overwriting existing files), downloads the latest release asset, backs up the
installed `plugins\bots` folder to `%APPDATA%\rune-opencode\plugin-backups`, replaces it and prints the reload
step; it refuses to replace a junction. When Bots is configured as an opencode package in the global
`opencode.jsonc`/`opencode.json`, it refuses to create or update a zip copy (even with `-Force`); if both a zip
folder and the package are present it says the zip copy is the one running and how to move to the package. `-Check`
only reports versions. Or, before replacing the `bots` folder with the new `bots-*.zip`, copy those four call data
files with the command above; then reload in **Settings › Extensions › Plugins › Bots › Reload**, or
restart Rune.

Git users: `git pull` in the repo and reload. The Extensions list shows the installed version, so you can compare it
with the latest release.

## Using the bots

- **Click a bot** to open its chat. It keeps one continuous session, for as long as OpenCode keeps that session.
- **The gear** opens the settings panel: name, avatar, instructions, model, permission, skills, memory and routines.
- **The main bot** can list, read, update and create bots. A bot can use `bots_ask` to message another bot; the reply
  returns in the same turn or arrives later in the chat. Replies carry `[Reply from bot …]` and cannot grant
  permissions.
- **Adopt an agent** to turn an existing OpenCode agent into a bot. The original agent is left untouched; the bot gets
  its own `bot-<slug>` agent, chat and memory. **Connections** are only for bots with their own agent: an agent other
  sessions also run would share the account with them.
- **Context** in the bot settings shows how full the chat is; **Compact now** summarises it on demand and the bot does
  the same by itself before the window fills.
- **New conversation** writes a handoff first, so the fresh chat opens with the task, the changes and the next step
  instead of an empty page.
- **Settings › Bots** has four tabs: **Bots** (your bots, new ones and their call voice), **Sidebar** (layout, names, size
  and the bot bar above the composer), **Calls** (where calls open and the voice services) and **Advanced** (the bots
  folder, the remote server and EdgeDock, a Windows companion that is not part of this package). Remove a bot from its row in **Bots** or from its
  panel, tab **Chat**.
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

- **JavaScript only.** Rune replaced its Luau plugin runtime with JavaScript (Psychoscript, CommonJS) in
  opencode-rune #1913. The folder ships `init.js` and its `.js` modules. The `.luau` tree was removed on
  2026-12-08 (decision: only current builds count). `plugin.toml` has no `entry` key; the host loads `init.js`.
- Contract `1.22`. Newer host APIs stay behind `typeof`/`ctx.contract` guards, with older-host fallbacks kept where
  they existed (sidebar slot, session routing, panel).
- **The JavaScript tree is the only tree.** Locales, icons and stores are shared.
- **Windows, Linux and macOS.** Agent and memory files are written as the user who launched Rune, through PowerShell on
  Windows and POSIX `sh` on Linux and macOS. The App service's platform is pinned at startup, with a PowerShell-first probe as
  the fallback on hosts that do not expose it. Arch is the tested reference Linux distribution; other distros are not
  blocked. See [SECURITY.md](https://github.com/anak1n-twelf/rune-bots/blob/main/SECURITY.md). `plugin.toml` declares
  the three platforms.
- On hosts without the newer APIs, clicking a bot may open its settings instead of its chat, and the bot-to-bot tools
  may be absent.
- Routines depend on OpenCode's experimental Automations API.

## Privacy

Memory is plain Markdown under `~/.config/opencode/bots/<agent>/`. Hidden HTML comments stay in the session transcript
and are sent again to your model provider on later turns, together with the memory inlined into the prompt. Routines
send that prompt on a schedule. The secret-line check is a best-effort pattern. Full detail: [PRIVACY.md](PRIVACY.md).

## Development

| Path | What it is |
| --- | --- |
| `plugin.toml` | Manifest: id `bots`, contract `1.22`, Windows, Linux and macOS, stores `bots` and `prefs`; no `entry` key |
| `init.js` | Window half: store, adoption, chat, composer slot/menu/mentions, session ownership, routines, memory review, `bots_*` tools |
| `model.js` | Pure model: bot record, prompts, memory files, open work, handoff, secrets, avatars |
| `agentfile.js` | File writer for the agent file and the memory folder (PowerShell on Windows, POSIX `sh` on Linux) |
| `lent.js` | The user's own boards, lent by the Fridge plugin |
| `dashboard*.js` | Fridge: cards and rules (`-model`), page (`-view`), charts, ready-made cards (`-cards`), the bots' skill (`-skill`), code that updates cards (`-code`), its review and the history (`-dialogs`), `bots_dashboard_*` tools |
| `panel.js` | Settings panel: behavior, memory, team, routines, open work |
| `view.js` | Sidebar section and the Settings › Bots page |
| `team.js` | Bot-to-bot tools and the activity log |
| `chat.js` | Thin wrappers over the OpenCode HTTP API |
| `routines.js` | Schedule kinds, labels and where a routine runs |
| `utf8.js` | JavaScript only: byte lengths, UTF-8 cuts and base64 (Psychoscript has no `Buffer`) |
| `locales/` | English and Spanish strings; add every new key to both files |
| `docs/images/` | The illustrations in this README |

The plugin has no build step. Edit the JavaScript, restart Rune (or reload the plugin in **Settings › Extensions › Plugins**)
and try it. For a change that touches loading, run the isolated checker from the repository root:

```powershell
powershell -ExecutionPolicy Bypass -File dev/check.ps1 -Only bots -Root "$env:TEMP\rune-bots-check"
```

On any POSIX shell, `sh dev/check.sh` runs the dependency-free platform tests and checks the source tree and the
manifest without launching Rune. Pass a plugin folder as the first argument to check a different checkout.

## Contributing

Issues and pull requests are welcome. See
[CONTRIBUTING.md](https://github.com/anak1n-twelf/rune-bots/blob/main/CONTRIBUTING.md).

## License and attribution

MIT. See [`LICENSE`](LICENSE). Third-party work and license texts are in
[`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md):

- Base prompts in `base_prompts.js`: **OpenCode** (MIT).
- Avatars, rigs and the motion/frame ports: **Open Bot Avatar v0.5.2** by Dominik Scholz (MIT); see
  `assets/avatars/LICENSE` and `assets/avatars/NOTICE.md`.
