# Changelog

## 0.25.0 - 2027-01-02

- **Connections work with a bots server.** A bot's connections now work when the bots live on a bots server, with the same access levels per bot: the companion writes `rune-bots/connections.json` and `plugins/rune-bots-connections.js` in its config folder, and OpenCode there picks them up without a restart. Update `bots-remote-server.mjs` on the server; an older companion says it does not support Connections. Thanks @Thiago-P05 (#16).
- **Signing in on a bots server.** The browser is on this computer and OpenCode is not, so the page the sign-in ends on does not load: copy its address and paste it in Bots. There is one sign-in at a time, and cancelling or moving to another server removes what it left behind. Signing in and out through the companion only reaches the servers Connections added, never your model providers or your own MCP servers.
- **The Connections tab says where the access is kept** and warns that **Ask before changes** does not stop a change when OpenCode is set to accept permissions automatically (**Read only** still does). These levels cover only what you connect here; a server in a bot's own `opencode.json` follows OpenCode's rules.
- **Fixed: every bot reaches its Fridge, always.** OpenCode gives a plugin's tools only to the chat on screen, so a bot that worked behind, in a routine or right after the app started was told that its Fridge did not exist. Its tools now come from the OpenCode server, for every chat. For that, Bots keeps one file, `~/.config/opencode/plugins/rune-bots-fridge.js`, and removes it with your last bot, or when you turn the Fridge or the plugin off.
- With OpenCode Desktop closed, a bot is told why it cannot write there.

## 0.24.1 - 2027-01-01

- **Fixed:** Bots did not start on some computers ("The program ran longer than 250ms without awaiting"). Reported and fixed by @IgTriguero (#14, #15).
- **Starts about 12 times faster** (from 430 to 35 ms here). The Bloub drawing engine, the bot panel and the dashboard guide now load the first time they are used.
- Long texts with accents or emoji are measured and cut much faster.

## 0.24.0 - 2027-01-01

- **Each bot has a Fridge of its own.** Its tabs are only its own: renaming or deleting one no longer changes another bot's page. A bot's first card always goes to its Fridge.
- **General** is the Fridge of no bot. Move a card there from its menu, or ask for it in the chat; its bot still keeps it up to date. With the Fridge plugin, your own boards are General's tabs.
- **Your cards are shared out by themselves:** each goes to the Fridge of the bot that made it, as it was. A tab that several bots used becomes one for each.
- The Fridge of a bot you delete goes to General, in a tab with its name.
- The sidebar lists General and the bots with cards. Every bot's cards on one page are now in the menu of the tabs, only to look at.
- One tab alone is not drawn: it is the whole Fridge.

## 0.23.0 - 2026-12-31

- **Fixed:** a call opened by the bot in the session panel could land in your own browser; the bot is now told to use OpenCode's pane.
- **Notes.** Any card can have the look of a paper note, from its menu. With its pin in it is on the grid and stays put; take the pin out and leave it anywhere, turned as you like. Chats can make them too, when you ask.
- **Yours to write on.** Add, change, cross off and delete the lines of a list or a to-do, and rewrite a text, right on the card: double-click it.
- **Pictures.** Paste one, choose a file, or give a chat its path. The card keeps a copy.
- **Fixed:** a skill from a connected server, like the browser's `browse:browse`, was refused in a bot that had it selected; OpenCode checks it by its versioned name too, which the bot's rules did not allow.
- **The Bot Dashboard is now called Fridge.** Same place, same cards, one page for each bot.
- **One Fridge for everything.** With the new Fridge plugin, which gives these boards to any chat, there is still one row and one page: your own boards under **Mine**, and each bot's beside them. Each plugin keeps its own cards, so turning one off takes nothing from the other.
- **The sidebar lists what is inside:** your boards and the bots with cards. The arrow folds the list, and the dots of the row make a board, bring every card up to date, open it full screen or hide it.
- **It opens where there are cards** instead of on an empty first tab.
- **Safer cards that update themselves.** Their code could open SQLite files that were not on its list; now it cannot. A key repeated by its site in an address no longer reaches the code, changing the kind of a card asks for your yes again, and a run asks for six things at a time at most.
- **Fixed:** a damaged saved card could hang the page; a version you put back could be written over by a bot that had not seen it; a tab called "Home" was drawn as chosen together with the first one; small figures on a chart's axis were rounded to wrong ones; two equal tasks shared one tick; and in time zones like Australia's, a date in numbers could be read a day off.
- **Easier to read:** calendars, charts and tasks say what they hold to a screen reader, and a long title shows whole under the pointer.
- **Tabs do more.** Rename also the first one, move them left or right, or keep one only for the project you are in: the dots next to them.

## 0.22.0 - 2026-12-30

- **Dashboard cards that update themselves.** When the figures always come out the same way, a bot can write the code that gets them. It runs every few minutes, hours or days while OpenCode is open, with no model and without the bot's chat.
- **You allow it once, knowing what it can do.** Review shows the code and everything it reaches: which files it reads, which sites it talks to, which commands it runs. It runs shut in Node.js and can do nothing that is not on that list. If the bot changes anything, you are asked again.
- **Keys stay with you.** Code that needs one asks for it by name. You type it when you allow it, it goes to your system's keyring, and it is sent only to its site. Neither the bot nor the code sees it.
- **When it fails,** the card keeps its last data, says why, and offers to ask its bot for the fix. No model is called unless you press.
- **History.** Number, gauge, stats, progress, ranking and funnel cards keep the values they have had, with their dates. See them in the card's menu; a number without a trend draws its own.
- Needs Node.js 25 or newer, only for these cards.

## 0.21.1 - 2026-12-30

- **Fixed: a bot's panel could show another bot's name, description or instructions.** After the plugin reloaded, OpenCode gave each text field the text of an earlier one by order, so saving there could have renamed the wrong bot. Every field now starts with its own text.
- **Hide the Bot Dashboard from its own row:** the dots at its end. Settings > Bots > Sidebar brings it back.

## 0.21.0 - 2026-12-30

A second review, only about how easy it is to use, for you and for the bots.

**For you**

- **The Bot Dashboard can be turned off.** Settings > Bots > Sidebar > Bot Dashboard: on, without its row in the sidebar, or off everywhere. Your cards are kept.
- **Hours are yours again.** The app gives plugins a clock without your time zone, so the dashboard's calendar could mark tomorrow as today in the evening, countdowns could be hours off, and a one-time routine could show another hour.
- **Making a bot asks for less:** name, one line, instructions and avatar. The rest is under More options, with labels.
- **Correct a memory** with its pencil, without deleting it. From then on it is yours and bots do not change it. What waits for your yes comes first.
- **A routine says when it runs next** while you write it, or what is wrong with the hour.
- **Permissions say what they allow,** for the level you picked.
- **Needs you** and **Error** are said in words and colour in the panel, the bar over the chat and All bots, where those bots come first.
- Documents and a bot's own skills ask for a second press before they go. Removing a bot names it and says what goes with it.
- Plainer words in some 30 texts, and an explanation instead of an empty panel when there are no bots.

**For the bots**

- They say what is blocked and what you have to do, never that something is done without having seen it, and never that they scheduled something: they give you the routine ready to paste.
- Every tool says when to use it, when not to, and what it returns. Errors say how to put it right, with the valid names.
- A bot that asks another one is told when that one is stopped waiting for you.
- The main bot is told what it could not change and why, and cannot make two bots with the same name.
- **Calls:** the voice asks again only for what it did not catch, and wants a yes before it sends, deletes or pays. Calls in English no longer have lines in Spanish.
- Each bot's instructions are written again once, when its chat rests.

## 0.20.0 - 2026-12-30

A review of the whole plugin: the dashboard first, then every other part.

**Bot Dashboard**

- **Bots change a part of a card instead of sending it whole:** add a point to a chart, tick a task, move a board card, keep the last 30. It costs fewer tokens and cannot lose the rest.
- **Your changes win.** A bot that did not see what you ticked, moved or renamed is told to read the card again before replacing it. Your own tasks stay in the list, and a title you wrote is kept.
- **Do more by hand:** add tasks, clear the done ones, drag board cards between columns (or use their menu) and rename a card.
- **Earlier versions** of each card (the last five) and **Recently removed** cards can be brought back.
- **Old data says so.** A bot can say how long its data is good for; after that the card shows its age. Point at a title to see the source.
- **Refresh the whole page** with one button and one message per bot. A card no longer waits for ever: if the bot finishes without updating it, it says so.
- A page that cannot be read is set aside instead of being written over.

**Bots and memory**

- **Only you teach a bot.** The prompt of a routine no longer counts as you, and once a chat has used the shell, the web or a connection, what the bot wants to remember waits for your yes unless you typed it. You may see that notice more often.
- Correcting a fact you wrote before now replaces it. Passwords and keys are caught better, with fewer false alarms, also in the handoff between chats.
- A slow start of OpenCode no longer loses a bot being created. **Make editable** keeps everything the bot had.
- When the disk cannot be written, one notice and calmer retries instead of one per bot. A bot changed to Read only gets it at once, not after its chat rests.
- Documents with names in other alphabets or with the same name no longer replace each other. A template exports only the documents on the bot's list.

**Routines and teams**

- **A failed routine says why,** once, also after a restart. **Run now** reports what really happened.
- Editing a routine keeps what the plugin does not know about it, and a paused one stays paused when you start a new conversation.
- **Late answers between bots arrive,** even in a new chat, and a bot that fails or never answers is reported to the one that asked. Limits on chains of bots hold across windows and restarts.
- Subagents and routine runs are recognised as their bot. Two bots with the same name are no longer confused.

**Panel and sidebar**

- **Many bots, smooth again.** With 28 or more moving faces the window could stop drawing. Now 14 move at a time and the rest stand still.
- The panel shows the bot of its chat, follows changes made elsewhere and never writes over what you are typing.
- Bots with unread messages are always in sight. Buttons and lists work with the keyboard.

**Connections and calls**

- A tool that hands over a key, a password or a connection string asks first, also with Read only. Full access is unchanged.
- **Gmail cleanup tells the truth:** what moved, what Gmail refused and what it did not confirm; the undo covers all of it, and a busy history file is never emptied.
- Saving Google keys names the other services that use them and asks first.
- **In a call:** the approval card shows the whole message, hanging up while it is still calling really hangs up, the microphone button tells the truth, questions that only the chat can show no longer block it for ten minutes, and work that failed is not announced as done.
- PRIVACY.md now explains voice calls.

## 0.19.0 - 2026-12-30

- **Bot Dashboard: a page of cards your bots fill.** Ask any bot to put something there: a number with its trend, a chart (bars, plain or stacked columns, lines, area or ring), a table, a calendar, a board, a to-do list you tick, a timeline, a gauge, a heat map, a funnel, a ranking, a countdown, service states, links, buttons that ask the bot for something... 21 kinds of card. Open it from under your bots in the sidebar, from the + of the side panel or with the Open Bot Dashboard command, beside the chat or on the whole page.
- **The bots know how to use it.** While you have bots, the plugin keeps a `bots-dashboard` skill in your OpenCode skills folder: which card fits what, layouts and recipes. It goes with your last bot.
- **Free cards: the bot programs what is not on the list.** A calculator, a game, a simulator, a chart of its own: it writes a small web page and the card runs it, with your theme's colours, its own saved state and buttons that write to the bot. The page is tried out as soon as it is written and the bot is told what fails; if something fails later, the card says so and offers to ask for the fix. It runs shut in: no files, no accounts, and no internet until you press Allow for the sites it names.
- **You arrange it.** Drag a card by its title to move it, drag its corner to resize it, sort cards into tabs. A bot that updates a card later leaves its place and size as you left them. A removed card can be brought back with Undo.
- **Everybody's or one bot's.** With two or more bots, All shows every card and each bot has its own page, with its own tabs. It is also the Dashboard tab of the bot's panel. It is the same card everywhere: move or resize it once. With many bots, the ones that fit are shown and the rest are in a menu; tried with 40 bots and 300 cards.
- **Each card knows its bot.** Its refresh button asks that bot for new data, with the bot's own note of where it came from. A bot changes only its own cards; the main bot can change any. A subagent works for the bot that started it.
- **BetterUI cards too,** when that plugin is on (0.14.0 or newer): forms of choice, timelines and the rest of its catalog. Their buttons answer to the bot.
- Without bots there is no dashboard: no sidebar row, panel or command.
- Every bot's prompt has one more sentence, so each chat's cached prompt is written again once.
- OpenCode lets a bot use plugin tools only while its chat has a tab. The refresh button opens one in the background; a routine that updates cards needs the bot's chat among your tabs.
- **Fixed** the bar over a bot's chat: with another bot chosen in the composer it went on showing the chat's own. It now shows who is going to answer, and Panel and Call are that bot's. Over a full-screen panel, what is behind no longer shows through it.
- **Fixed** Panel, over a bot's chat: it could open another bot, the last one chosen in the sidebar.

## 0.18.0 - 2026-12-29

- **The skills a bot may use are easy to choose.** Search by name or description, see only those that are on or off with their count, and turn each one on with a switch. Long descriptions no longer run out of the panel. Skills blocked in your OpenCode settings are not listed, unless the bot has them on.
- **What all your bots know:** tell one bot your name, language, time zone or a general rule and the others know it too. It is one short list (1,000 bytes) at the top of every bot's Memory tab, where you can add and delete lines, and **Share** moves a bot's own memory there. A chat gets a change once it has rested for 10 minutes, so its cached prompt is not lost.
- **Fewer questions:** after a reply with outside tools, a bot keeps your own sentence, word for word, without asking. Anything you did not type still waits for your yes.
- **Fixed: bots remember again.** A bot whose last read message came from a routine ignored everything said after it.
- **You decide what a bot learns with outside tools.** Since 0.15.0 a fact from a reply that used the shell, scripts, the web or mail was dropped. Now it waits in the bot's Memory tab, with Remember and Discard, and stays out of its prompt until you accept it.
- **Fixed** facts saved under the word "topic" instead of their own key.

## 0.17.0 - 2026-12-29

- **The avatars' own animations say what a bot is doing.** The three moving dots stay for as long as it thinks or writes; before, they left after two seconds. While it uses a tool you see the bot at work.
- **Ribbons.** A bot at work has ribbons of its own color circling it every few seconds, and one that finishes celebrates inside a cage of them. They are part of Open Bot Avatar and were missing here. Every material has them, and Bloub Plush too.
- **OpenCode's activity spinner is gone from the icons:** it said the same thing twice.
- **Fixed** the flat Bloub shapes, which stood still after their first second of work, and a second celebration that was cut short.

## 0.16.0 - 2026-12-29

- **Needs you, in every layout:** the bots that wait for you or are blocked are listed on top with their "!", their name and the reason. They go back to their place when you answer. In Settings you choose if the list goes above or below the pinned bots, and if its bots are small or large. The main bot and team leaders also keep their place in the layouts built around them.
- **New messages show over their own bot:** each bot with one you have not read has a small bubble right over its head with the first words, several at once if need be, until you open the chat. The smallest faces show a speech icon. In Awake and asleep, small bots that write come up with the big ones. Settings > Bots > Sidebar > New messages chooses first words, icon only or hidden.
- **Six new sidebar layouts:** **Pile** (like Awake and asleep, with the rest in a pile that opens as a compact list), **Starters and bench** (the main bot bigger in the middle, the pinned ones beside it, nobody changes place), **Latest chats** (the main bot bigger, beside the last ones used), **Spotlight** (one bot first on its own plate, the open chat or the one at work), **Orbit** (the others in a ring around the main bot) and **Dock** (a single line).
- **Bot names, on or off for each layout** of faces. **Cards with names** is now the grid with names; if you used it, it stays as it was.
- **Fill the big places, on or off** in Awake and asleep (on) and Pile (off): with fewer than three big bots, the last ones used take the free places.
- **Every layout redrawn:** the section's title opens All bots, always in the same place. The open chat has a plate behind its face. Faces share even columns.
- **The pack** is gone: whoever used it now has Orbit. **Teams** shows each leader's name with its squad under it, and the bots in **Awake and asleep** sleep with their eyes closed.
- **Settings › Bots in four tabs:** Bots, Sidebar, Calls and Advanced, instead of one long page. Each voice service is one line that opens to show its keys, EdgeDock's options show while it is on, and Settings search opens the right tab.
- The avatar gallery left Settings: the avatars are in the picker.
- Settings says what each layout is for. Its preview draws the witch hat again instead of a cat.
- **New fur for the Bloub Plush shapes:** drawn with the WebGL plush of Bloub 3, with thicker strands, more volume and truer colors. The six characters keep their look.
- **Two new Bloub shapes, Spark and Flower**, in Flat, Plush, Sticker and Matrix.
- **Solid has real volume now**, with light from one side: it was hard to tell from Flat.
- **Fuzzy is gone:** Rune does not draw its fur, so it looked like Solid. Bots that used it now wear Plush.
- **Fixed** the avatars to pick going past the edge of a narrow bot panel: they now wrap to its width.
- **Fixed** faces that could stay blank after changing the layout, the size or an avatar.

## 0.15.2 - 2026-12-28

- **AgentMail in Connections:** inboxes and calendars made for agents, now 60 services. You only sign in; it needs no app keys. Its credential vault, browsers and sign-ups at other services stay off for every bot, Full access included.

## 0.15.1 - 2026-12-28

- **Nightmail in Connections:** email with inboxes for agents, now 59 services. You only sign in; it needs no app keys.
- **Tools that are never given to a bot:** a service can now have tools that stay off at every access level, Full access included. In Nightmail they are the ones that create or change API keys, agent tokens, app passwords, inbox connection keys and webhook secrets.

## 0.15.0 - 2026-12-28

- **Four sidebar layouts with names**, in Settings › Bots › Sidebar layout:
  - **Chat list:** the main bot and the pinned ones as cards on top; under them each bot with its name, its last message and the time.
  - **Compact list:** one line per bot.
  - **Cards with names:** the grid, with each name under its face.
  - **By status:** who needs you, who is working, and the rest.
  - They mark the open chat, a reply you have not seen yet (until the app closes), and a bot that waits or is blocked, in words. The last message comes from what the plugin already reads and is not saved. The layout you have now stays as it is.

- **Two new avatar styles, Sticker and Matrix:** an iridescent sticker with a lifted corner, and an LED display whose eyes light up. Both work with every Bloub shape and expression and with every Open Bot Avatar, also on the voice call page for the latter. They follow the materials of the same name in Bloub. On Open Bot Avatars the sticker hides the outlines behind other parts and folds the left corner of the cat and the mug, and its foil keeps the color you pick; black is truly black, with white eyes.

- **Connections: bots can use your accounts.** Each bot has a new **Connections** tab, and **Connect apps** opens a gallery of 58 services with search and categories: Gmail, Google Calendar, Drive, Docs and Sheets, Slack, Notion, GitHub, Figma, Canva, Vercel, Supabase and more. They are the vendors' own MCP servers, and OpenCode does the sign-in and keeps it.
  - For each bot you choose **No access**, **Read only**, **Ask before changes** or **Full access**. A service you connect starts on Ask, and only for that bot. Other agents, and the subagents a bot starts, are refused.
  - Making a bot read-only lowers its connections to Read only, and they stay there if it goes back to Ask.
  - A tool that is not clearly for reading counts as a change, so it is asked for, or refused on Read only.
  - In Gmail, archiving, labels and spam marks take one answer per run of the same tool; sending is asked every time.
    Moving threads to Trash uses Gmail's official REST API through the same connection: the bot shows one request with the
    count, its reason and any starred, important or threads where you wrote in flagged, and you approve all, approve
    without the flagged ones, or cancel. Nothing is deleted forever; Trash is recoverable for 30 days and a batch can be
    undone, also in parts if it was interrupted (up to 75 threads per request, Gmail's API quota). When the list is too long to fit in the request, it also offers **View the full list**: the bot shows every thread in the chat first and nothing moves until the next approval.
  - Google, Slack and GitHub only accept an app registered by you: the tab opens the right page and asks once for its two keys. **App keys** replaces or deletes them later.
  - Not available yet for bots that run on a remote server.
- **A busy bot shows OpenCode's own activity spinner** at the bottom right of its icon, in place of the pulsing dot.
- **Fix: a read-only bot could hand work to a subagent that can edit.** Subagents are now off for read-only bots.
- **Security: a connected account belongs to the bot only.** Adopted agents, which other sessions also run, no longer get Connections. Use **Make editable** to turn one into a bot of its own.
- **Security: on Ask before changes, Bots now asks before moving a Gmail thread to Trash**, even though Google may ask too.
- **Security: nothing is memorized from a turn that used mail, the web, the browser, the shell, scripts or another agent**, so text somebody else wrote cannot plant a memory.
- **Security: the main bot cannot change itself**, and you approve each time it changes or creates a bot.
- Deleting a bot now keeps it when its routines or files cannot be removed, so you can try again.
- A failed routine shows a notice.
- A failed agent file write stays pending and is written again once the chat rests.
- Shorter Gmail instructions in the prompt of each bot that can change mail (about 450 tokens less per turn).
- Voice calls: `.` and `..` are refused as bot ids, and the key file is written readable only by you (macOS and Linux).

## 0.14.0 - 2026-12-27

- **Bots runs on macOS:** bots, chats, memory, routines and skills write their files with the same scripts as on Linux. Voice calls use the OpenCode CLI inside the app and only need Node.js, and **Try voice** plays there too.
- **Import and export work on Linux and macOS:** knowledge documents and `.bot.json` templates open and save through the app's own dialogs. They were Windows only.
- **Fix: voice calls said "Could not find the call folder" on the stable and beta versions of OpenCode**, on every system: they keep their data in `rune-opencode.stable` and `rune-opencode.beta`.
- **Fix: a template exported on Linux came out without the bot's knowledge documents.**

## 0.13.6 - 2026-12-27

- **Imported templates are checked:** a `.bot.json` from someone else can only bring a plain `#rrggbb` colour and a material Bots knows. Anything else becomes the default look.
- **Deleting a memory asks first:** the trash button turns into **Press again to remove** for four seconds, like the other deletions.
- **A bot is no longer lost when its first chat fails:** it stays in the list with its files, and opening it tries again. Before, the files were written and the bot did not appear.
- **The call summary follows your language:** the text sent to the chat after a voice call was always in Spanish. It now uses the interface language, and the card uses the language of the call.
- **Colour swatches have a name** for screen readers.

## 0.13.5 - 2026-12-27

- **Install with one command:** `opencode plugin add github:anak1n-twelf/rune-bots#main`. The zip still works.
- **Voice keys and call settings survive updates:** they now live in the plugin data folder instead of the plugin folder. Existing ones are copied there the first time the call server starts, and files already there are never overwritten.
- **Safer move from a zip to the package:** the README commands copy each file under a temporary name first, so an interrupted copy is never taken for a finished one before the old folder is removed.

## 0.13.4 - 2026-12-24

- **EdgeDock is back where its program is installed:** the setting, the command and the automatic start appear only when `EdgeDock.Bots.v2.exe` is in the Bots data folder. The program is not part of the download, so everyone else sees nothing about it.

## 0.13.3 - 2026-12-24

- **Fix: Voice providers stayed on "Loading call settings…"** in Settings › Bots, and the **Call settings** button of each bot was missing. Rune reports the page as `bots.bots` and the plugin waited for `bots`. Broken since 0.13.0.
- **EdgeDock is removed for now:** its program does not ship with the plugin, so turning it on only showed an error. The setting, the command and the automatic start are gone; bots and their chats are not affected.

## 0.13.2 - 2026-12-24

- **Lighter voice call page:** the background lights stay still, so the glass panels are no longer blurred again on every frame, and the idle audio spectrum draws at 15 fps.

## 0.13.1 - 2026-12-22

- **Windows CLI lookup works on any test host:** `defaultCli` builds its `%LOCALAPPDATA%\Programs` paths with Windows path rules whenever it is asked for `win32`, so the voice call unit tests pass on Linux CI too.

## 0.13.0 - 2026-12-22

- **Voice calls (call/):**
  - On Windows the voice agent's OpenCode CLI is now found where the apps actually install it (OpenCode Rune or
    ai.opencode.desktop under %LOCALAPPDATA%\Programs, then the older resources folder, then `opencode` on PATH), so
    "thinking" works out of the box. If OpenCode stops, the server notices and starts it again with a growing wait.
  - Finished answers and call transcripts no longer stop arriving after 100 answers or 50 calls: the server now
    counts items with IDs that only grow, and the plugin follows them from events the server sends instead of asking
    every 0.8 s. The server the app starts leaves after 10 minutes with nothing using it (when no tunnel bridge is on),
    and the app starts it again on demand.
  - The call page no longer reads Rune's SQLite database (and copies ~37 MB every 30 s): the plugin sends the bot list
    it already has, and changes that do not affect calls send nothing.
  - The voice libraries (livekit-client 2.26.2 and @elevenlabs/client 0.16.0) now ship inside the plugin
    (`public/vendor/`), with their licence notices and hashes, and the page sends a Content-Security-Policy. Nothing is
    loaded from a CDN.
  - Long calls save their transcript in parts of at most 40 KB and the server joins them, so calls over the 64 KB
    keepalive limit are no longer lost; the page warns if the transcript could not be saved.
  - On hang-up, the call tab that belongs to that bot is closed, not whichever Rune browser tab happens to have the
    keyboard.
  - Programs the call server starts (OpenCode, the browser, the bridge CLI) no longer inherit the provider keys
    loaded from `call/.env` or the bridge token. Keys set for the whole system still reach OpenCode.
  - Grok calls now draw the microphone in the audio spectrum.
  - The call server's diagnostic log starts over at 1 MB instead of growing without limit.
  - Request bodies are joined as bytes and answered with 413 when too large, including in the remote bots companion;
    remote mode runs local file scripts with the local computer's shell and keeps accents in PowerShell output.

- **Bots files and routines:**
  - Saving a bot writes memory, topics and the agent file in one process instead of two. Files whose contents did not
    change are left untouched (OpenCode no longer reloads the agent for nothing), writes go through a temporary file,
    and old topics are deleted only after the new ones are safely on disk; a failed write no longer costs the rest.
  - Accents and emoji survive in file dialogs, knowledge imports and file reads/writes on Windows PowerShell.
  - File dialogs stay open for up to 30 minutes instead of being cut off with the old 20 s process timeout.
  - "Every N hours" routines accept only whole hours from 1 to 168: `0.5` and `1.5` are refused instead of becoming
    "0 hours" and "1 hours".
  - UTF-8 helpers (byte length, cut, base64) are about twice as fast and PowerShell scripts are encoded once.

- **Lighter animation and redraws:** idle bots keep breathing, but only the avatars on screen do the work. Bots
  sleeping in the tray, the gallery and layout preview, fleet rows and closed panels no longer rebuild on every frame,
  and with no animated avatar visible the clock only checks once a second. Bot states follow the app's session events
  instead of a 12 Hz poll.
- **Remote server token in the system keyring:** the token is now kept through Rune's Secrets service instead of
  in plain text in the plugin preferences, and its field is masked. An existing token moves on first load (checked
  and read back before the old copy is removed); when the system has no keyring the plugin says so and keeps the old
  behaviour. `plugin.toml` adds the `secrets` capability.
- **Fixes:**
  - Picking an avatar after switching to another bot with the same look now edits the bot whose panel is open.
  - Changes made while a bot's first chat or new conversation is being created (name, server key) are kept.
  - The phone button in a panel opened before its chat existed now uses the bot's current chat instead of creating a
    second one.
  - Two bots with the same avatar, material, colour and size animate independently.
  - Saving a bot-owned skill no longer fails after writing the skill, and the list refreshes.
  - A bot that finished answering a teammate is released from that chain, so the user asking it to write back is not
    refused as a ping-pong.
  - Saving a subagent routine waits for an in-progress file write instead of rewriting the files alongside it.
  - Edits to the open-work list are written to the agent file right away (after the usual short debounce).
  - The new-bot dialog leaves its Create button usable when creation fails.
  - Knowledge files and own skills stored as objects now reload as lists and are not lost on the next save.
  - EdgeDock subscribes to session and model events only while its window is open. Its history read remembers heavy
    attachments per chat, so that chat keeps the shorter read and the others keep the full one instead of alternating.
- **Memory review:** chats this window does not hold now read one newest message every 15 s and fetch the 100-message
  window only when it changed, so teammates' and routines' replies are still learned without full reads at rest.
- **Routines tab:** typing in the routine editor no longer asks the server for the automation list on every
  keystroke; the list refreshes when a routine is changed, the tab opens, or every 30 s for the last-run line.

## 0.12.0 - 2026-12-21

- **Plush material for Open Bot Avatar:** all 23 avatars now come in fur, in any color, with felt eyes that blink and
  follow the pointer. Thinking and blocked turn into felt balls and a felt exclamation mark. It also shows in calls.
- **Bloub is one family with two styles:** the **Bloub Plush** tab is gone; pick **Flat** or **Plush** in the Material
  row instead. Changing style keeps the shape, expression and color. The six characters exist only in Plush. Bots that
  already use a Bloub avatar keep it as it was.
- Fix: an avatar in the picker could be drawn mid-blink, with its eyes closed.

## 0.11.0 - 2026-12-21

- **Bloub avatars:** two new families beside Open Bot Avatar, **Bloub** (flat) and **Bloub Plush**, with an
  **Expression** picker. By Jérémy Perret and MeowSora (MIT).
- **Fish Realtime:** a new call provider that talks to Fish Audio's realtime API. The API key stays in the local call
  server and never reaches the page.
- **Fix: calls had no microphone in the call window.** The page inside a Rune window lives in a private browser context
  that never receives the saved microphone permission and never asks for it, so restarting OpenCode did not help. The
  **Window** mode now opens a window of its own from your browser (Chrome, Edge or Brave, no tabs or address bar), over
  Rune and with the same phone frames. It asks for the microphone once. Without such a browser the call opens as a
  normal page in the default one. The window is no longer always on top.
- The title under the bot's name in the panel is easier to read.
- Avatars in a near-black colour are drawn a little lighter, so they stand out from the dark background.
- A new call window hangs up and closes the previous one.
- Hanging up a call that is in the system browser no longer closes the focused tab of Rune's own browser.
- The bot's voice starts as soon as the microphone is on, also when the page dialed by itself.
- The black box behind the waveform in Chrome is gone.

## 0.10.0 - 2026-12-19

### Call windows

- **Calls open in a Rune window:** the green **Call** button, the composer strip's Call, the session menu, the
  composer `+` menu and the **Bots: Call** command now open the phone page in a Rune window (`ctx.AddWindow` +
  `Windows.Open`, page in `ui.embed` over `Embeds.CreateAsync`). Tested live: the microphone works inside it.
- **New setting "Open calls in"** (Settings › Bots › Calls):
  - **Window** (default): a phone-sized window with its normal title bar, always on top, opened centered over Rune's
    window; drag it anywhere. (A plugin `Dialog` can't host the page: on dev-1503 an embed inside a dialog is marked
    hidden and never repaints.)
  - **Bot's panel** (the bot opens the page in its session's browser pane) or **System browser**.
  - When the host can't make the window, the call falls back to the bot's panel and a toast says so.
- **Phone frame** (Settings › Bots › Calls › **Phone frame**): None, iPhone 14 Pro, Pixel 6 Pro, Galaxy S8 or iPhone 8,
  drawn around the call window. The frames are [Devices.css](https://github.com/picturepan2/devices.css) v0.2.0
  (MIT, © 2017 Yan Zhu), a subset vendored in `call/public/devices/` with its LICENSE; its `.device *` rule is scoped
  to `.device > *` so the call page keeps its layout. The page draws the frame for `?frame=<id>`
  (`call/public/frame.mjs`) and zooms the device to fit; the window keeps its height and takes the device's
  proportions. Takes effect on the next call.
- Calling the same bot again brings the open window forward; calling another bot replaces the page. Hanging up (with
  **Close the call tab when I hang up** on), the page's close button or the window's X close it and end the call.
- **Fix: Call no longer opens Chrome.** The green phone in the bot panel was an invisible markdown link, and Rune
  handed it to the system browser whenever no session was in front. It is a real button now.
- **Fix: placement on scaled monitors.** `Windows.Displays()` and `ParentBounds()` answer physical pixels with a
  `scale`, while `Windows.Open` takes logical points. Positions are divided by the scale (at 125 % the window had
  landed off the screen).
- `plugin.toml` adds the `windows` capability, so Rune asks to enable the plugin once more.

## 0.9.1 - 2026-12-18

### Bot strip visibility setting

- **Show or hide the bot strip:** a new **Show the bot bar above the composer** switch in **Settings › Bots › Composer**
  turns the `composer.before` strip on or off without reloading. It is on by default, so prefs saved before this
  version keep showing the strip.

## 0.9.0 - 2026-12-18

### OpenCode Rune 1.22 composer and session integration

- **Contract 1.22:** `plugin.toml` now targets contract `1.22` (no new capabilities are needed: the slot, menu item,
  mention provider, session ownership and route APIs are unprivileged). New contributions are guarded so an older or
  stricter host still loads the rest of the plugin.
- **Bot strip above the composer:** slot `composer.before` shows the bot's avatar, name and live state plus **Panel**
  and **Call** buttons (reusing the existing panel and call actions) whenever the active session belongs to a bot. It
  ignores draft composers.
- **Composer + menu:** `composer.add` now offers **Talk to a bot…** (opens the existing fleet dialog) and **Call a
  bot** (same call flow as the session panel, resolving the active session with `App.Route()`).
- **`@bot:` mentions:** a mention provider lists the fleet synchronously from the in-memory store, filters by name,
  id or description and caps at 32 items; selecting one inserts the bot's `@name`.
- **Owned bot sessions:** bot chats get a short-name badge through `Sessions.SetOwner` when created or opened, and
  lose it when the bot is removed. Bot chats never use `hideFromList`.
- **Route-aware current session:** `routedSessionId()` reads `App.Route()`/`RouteChanged` with the
  `Sessions.Routed()` fallback kept for older hosts.

## 0.8.2 - 2026-12-18

### Call button color prop

- **Call pill surface (from pull request #10 by @Thiago-P05):** the bot card's call button passed the removed `bg` prop to `ui.box`; it now uses `fill: "surface-2"`, the prop the rest of the panel already uses. Hosts that reject unknown props kept the panel from rendering once opened.

## 0.8.1 - 2026-12-17

### OpenCode Rune 1.1.1 capabilities

- **Capability manifest:** `plugin.toml` now declares the host capabilities Bots uses (`process`, `network`, `server-write`, `servers`, `embeds`). OpenCode Rune 1.1.1+ refuses to load a third-party plugin whose manifest omits them, leaving Bots in **Failed** before its `bots_*` tools register.

## 0.8.0 - 2026-12-15

### EdgeDock and remote bots in one Bots

- **EdgeDock (Windows):** chat with bots from a small always-on-top window docked to a screen edge. Open it from
  Bots settings or the command palette (**Bots · Open EdgeDock**). Its row picks size, edge and alignment, starts
  with Rune on Windows, and launches the bundled EdgeDock.Bots.v2.exe from the Bots data folder. The dock reuses
  the bot's own chat: it can attach images, PDFs and plain text, switch the bot's model, and shows when the dock is
  already open in another Rune window.
- **Remote bots companion (from rune-bots 0.7.4/0.7.5):** bot files and OpenCode API calls can go to a companion
  server when a remote URL/token is configured; see remote-server/README.md.
- **Call-end fixes:** the call server recovers after it exits or stops answering, late thinking results are spoken,
  the call persona does not think aloud, and call-end summaries run as a tool-less model call with a BetterUI card
  when that plugin is active (no summary turn posted into the bot's chat).
- **Windows writer fix (0.7.4):** PowerShell scripts are passed as UTF-16LE base64 via -EncodedCommand.

## 0.7.5 - 2026-12-13

### Context: lighter sessions on the OpenCode Go plan

- **Compaction at a fixed cap:** a bot's chat is compacted once it reaches the smaller of 200k tokens and half
  the model window (was 65% of the window, about 680k on a 1M model). Choose 100k, 150k, 300k or "Model
  window (50%)" in the panel's Context section. An unknown window no longer disables it: the cap applies.
- **Idle chats before the cache expires:** a chat with 100k+ tokens left idle for 50 minutes is compacted
  while its prompt cache is still warm (switch in the Context section).
- **Failures are visible:** a failed compaction shows its error and the next retry in the panel, with one
  toast per streak, and retries after 60 s, 5 min and 15 min instead of silently every 10 minutes forever.
  Only one compaction request runs per check, and a fold that was accepted is not asked for again until it
  lands (the host queues it for the next turn). After three failures, or when compacting does not shrink a
  chat near its window, the panel suggests a new conversation.
- **Stable system prompt:** what a bot learns in chat no longer rewrites its agent file (its system prompt)
  mid-conversation, which threw away the prompt cache of the whole session. The fact is already in that
  session; it reaches the prompt once the chat has rested 10 minutes, after a compaction, or on a new
  conversation. Your own edits (instructions, model, permissions, manual memories) still apply at once.
- **Shorter teammate replies:** `bots_ask` asks the other bot to answer briefly, and the reply handed back
  is cut at about 4,000 characters (at a paragraph break when possible) with a note saying how much was left.
- **Run now respects subagent routines:** a routine set to run as a subagent runs through the host's
  scheduler from "Run now" too, instead of posting into the bot's chat.
- **Handoff keeps your words:** a new conversation's handoff now carries your last three requests verbatim.
- Details: `docs/context.md` (`docs/context.es.md`).

## 0.7.4 - 2026-12-10

### Windows

- **Fixed bot creation hanging forever on Windows:** the memory and agent-file writers were spawned as
  `powershell -Command <script>`, and `powershell.exe` re-parses its own command line, so the double quotes
  embedded in the writer scripts cut the script short and PowerShell waited on stdin forever. Scripts now
  travel as UTF-16LE base64 via `-EncodedCommand` (`AgentFile.powershellArgs`), which carries no quotes at all.
  `-ExecutionPolicy Bypass` is gone with `-Command`: execution policy does not apply to inline commands.
  Thanks to @Thiago-P05 (#4).

## 0.7.3 - 2026-12-08

### Voice calls

- **Call-end visual summary:** the end-of-call post now asks the bot for one native `ui` outline
  (box/item/kv/chips, compact budgets) before the prose summary and verbatim transcript, so a call
  closes with a tidy card in the timeline. The prompt carries the outline template inline and forbids
  skill/tool hunting for the syntax, so the summary still lands when no `rune-ui` skill is installed
  (incident 2026-12-09: the summary turn hung scanning the disk for `SKILL.md`).

## 0.7.2 - 2026-12-08

### Voice calls

- **Fixed Fish Client Tool delegation end-to-end:** the call page read tool arguments from `arguments`/`parameters`, but the Fish wire protocol carries them in `params`, so `question` arrived empty, think answered `rejected`, and the agent improvised that it could not access the hardware/files. The handler now reads `params` first (fallbacks kept) and diag-logs `client_tool: call`/`result`.
- **Fixed bot runtime resolution on Linux:** `runeDataDir()` only looked under a Windows `AppData` path, so the Rune database was never found on Linux and think fell back to the tool-less deep model. It now also resolves the XDG data dir (`~/.local/share/rune-opencode`) and macOS Application Support.

## 0.7.1 - 2026-12-08

### Voice calls

- **Fixed `think_with_opencode` delegation on Linux/macOS:** the OpenCode engine defaulted to the Windows
  desktop app's bundled `opencode-cli.exe`, so on other platforms model listing found nothing, the engine
  never started, and think calls fell through to a 404. The CLI now defaults to `opencode` on PATH off
  Windows (`OPENCODE_CLI` still wins), boot failures are logged with the CLI path, `/api/health` no longer
  reports the bridge up when the engine failed, think routes answer 503 `failed` instead of 404 while the
  engine is down, and the browser providers relay the server's failure summary to the voice model.

## 0.7.0 - 2026-12-07

### Voice calls

- **Zero-tunnel Client Tools:** all four providers â€” **Fish Audio**, **OpenAI**, **ElevenLabs** and **Grok / xAI** â€”
  run `think_with_opencode` as a Client Tool inside the page, over the call's own real-time channel. The provider asks
  the page for the answer and the page reaches the loopback server, so a call needs only the provider key: no public
  URL and no exposed port.
- **Real-time voice calls (`bots/call/`):** talk with any bot over WebRTC/WebSocket via **Fish Audio**, **OpenAI**
  (Realtime & GPT-Live), **ElevenLabs Agents**, or **Grok / xAI**.
- **OpenCode integration:** `bots_call` tool and `think_with_opencode` (runs the real bot agent with
  tools/skills/memory and returns a spoken summary).
- **Per-bot call settings & autocall:** configure provider, voice, language, and instructions per bot; command palette
  and `bots_call` support `?autocall=1` when `autoDial` is enabled; owned bot prompts document `bots_call` when voice
  calls are available.
- **Agent & user setup guides (EN + ES):** added [`call/AGENT_SETUP_GUIDE.md`](call/AGENT_SETUP_GUIDE.md),
  [`call/AGENT_SETUP_GUIDE.es.md`](call/AGENT_SETUP_GUIDE.es.md), and [`call/GUIDE.md`](call/GUIDE.md) so OpenCode
  agents and users can configure providers, `.env` keys, and troubleshoot voice calls.

### Knowledge, skills, templates & panel rework

- **Per-bot knowledge & bot-only skills:** attach knowledge documents to a bot and toggle skills scoped only to that
  bot.
- **Shareable templates:** export and import `.bot.json` bot templates.
- **Panel & settings rework:** reorganized bot settings into tabs and migrated legacy routines.
- **Cleanup:** removed 54 unused locale keys, genericized `call/bots.json`, and pinned `livekit-client@2.26.2` and
  `@elevenlabs/client@0.16.0`.
- **Avatar grid performance (issue #3):** memoized `avatarGrid` and kept unselected cells on their own default color
  so picking an avatar or swatch no longer re-renders all 23 still SVGs synchronously (both JS and Luau trees).
- **Only the JavaScript tree** carries the new 0.7.0 features (knowledge, bot-only skills, `.bot.json` templates,
  voice calls, and tabbed settings); the Luau tree stays at 0.6.2 + fixes per the compatibility policy and only the
  JavaScript tree was checked in the app.

## 0.6.2 - 2026-12-05

### Avatars survive the host's image cap

- **Fixed:** after Rune dev-538 every `Images.FromSvg` is tagged with the plugin's VM and the least recently used ids
  are evicted beyond **32 live images per plugin**. That cap was written for embed screenshots and silently swallowed
  avatars too, so the avatar grid in a bot's Profile went blank (only the selected cell's plate remained) and, with
  the sidebar open, the sidebar tiles, the panel header and the grid flashed as ids were evicted under each other.
  With the sidebar closed the panel alone needs 29 ids, which fits; that is why the bug only showed with it open.
- **Stills left the decoded-id path.** The grid, the still tiles and the faces are now drawn from data URLs
  (`Avatar.frame` through `ui.image` `src`): the host keeps those source-keyed, deduplicated by content hash, on a
  separate budget, so they never touch the VM cap.
- **The animated stream is bounded.** Two frames ahead instead of five, one request per step (a new state, mood, gaze
  cell or blend resets that guard so the new pose is never skipped), frames two steps old released as the step
  advances, the sidebar gaze quantized to 0.25 so the hover grid cannot multiply entries, and a hard budget of 28
  live ids released least-recently-used first in the plugin, so the host never evicts a frame still being drawn. A
  decode in flight counts as clock activity only until it settles, and expires after 1 s.

### Also in this release

- **The 12 Hz clock repaints only when there is something to animate.** `tickLive` now reports whether any bot's
  state changed and whether one is busy or waiting, and `anim` fires only then. An idle or sleeping fleet used to
  rebuild every tile twelve times a second for a still picture (6-9 ms a tick). Only the JavaScript tree was
  checked in the app; the Luau mirror carries the same edits.

- **Double click on a bot opens its panel.** One click still opens the chat. A second click on the same bot within
  0.4 s also brings the bot's panel (its settings tab beside the chat) to the front; until now the panel was only
  listed in the background. Rune reports presses only, so the double click is timed in the plugin. Both trees carry it.

## 0.6.1 - 2026-12-03

### Sidebar crash with every bot pinned

- **Fixed:** in the Pack layout, when every bot was pinned, the sidebar section raised `a node can only be placed once`
  and disappeared. The all-pinned row reused the tiles already placed in the leads row; the row is now built once,
  with the All-bots chevron added before placement.
- Both trees carry the change.

## 0.6.0 - 2026-12-03

### Linux support

Contributed by [@rh0kzy](https://github.com/rh0kzy) in #1, validated on Omarchy (Arch-based, aarch64) and Ubuntu
x86_64 with `dev/test-platform.js` (30/30). Not yet tried in the Rune app on Linux.

- **Linux is now supported alongside Windows.** Agent files and memory are written through a POSIX `sh` backend in
  `agentfile.js` / `agentfile.luau`; `configDir` honours `XDG_CONFIG_HOME` and falls back to `$HOME/.config/opencode`.
  Workspace path helpers (`same`, `isAbsolute`, `join`, `trim`) are platform-aware in both trees.
- **Pinned at startup.** `init.js` / `init.luau` read the host's App `Platform` and set the platform on both
  `AgentFile` and `Workspace` before any bot write. Hosts without the App service keep the existing PowerShell-first
  probe, so older Rune builds are unaffected.
- **Manifest and docs.** `plugin.toml` now declares `os = ["windows", "linux"]`. The READMEs, security notes and this
  changelog describe both backends and the XDG path. **Arch is the tested reference Linux distribution; other distros
  are not blocked.**
- **Unchanged:** contract `1.15`, no new dependencies, and both source trees stay behaviourally identical. Path
  confinement, symlink/reparse-point rejection, id validation and stdin-only memory payloads are preserved.
- `dev/check.sh` is a dependency-free POSIX checker: `sh dev/check.sh` runs `dev/test-platform.js` and verifies the
  platform markers and manifest in both trees.
- **Memory path on Linux.** The bot panel's memory file row joined the path with a backslash, so Linux showed
  `â€¦/bots/<id>\MEMORY.md`. It now uses the same separator as the folder. Display only; the files were always written
  to the right place.
- Both trees carry the change; on Windows only the JavaScript tree runs in the current Rune.

## 0.5.2 - 2026-12-03

- **The way into All bots never disappears.** Every layout now keeps exactly one: in Grid the last cell is "+N" when
  bots are left out and a chevron otherwise; with every bot pinned the chevron closes the pinned row. Awake and asleep,
  The pack and Teams always show the chevron too. Before, pinning every bot hid it and left no way to unpin them.
- **Clearer pin button** in All bots: a faint outline pin while a bot is loose, a filled, strong, pressed pin while it is
  pinned. The tooltip says what a press will do ("Pin: always big in the sidebar" / "Pinned: press to unpin").
- **One row removed.** It cut bots off at the sidebar's edge and Grid covers it. A saved "One row" falls back to Awake
  and asleep.
- Both trees carry the change; only the JavaScript tree runs in the current Rune and was checked in the app.

## 0.5.1 - 2026-12-03

### Layout preview in Settings

- Settings > Bots > Sidebar now shows a **Preview** under Sidebar layout: the chosen layout at the chosen bot size,
  drawn with your bots and topped up with samples to 12 (two of them pinned when none of yours are), so the
  many-bots behaviour is visible before you have many bots. It redraws as soon as the layout or size changes.
- The preview is inert: still avatars, no press or hover, so looking at it never opens a chat or creates a session.
- The sidebar and the preview share one layout function, so they can't drift apart.
- Both trees carry the change; only the JavaScript tree runs in the current Rune and was checked in the app.

## 0.5.0 - 2026-12-03

### Grid layout and pinned bots

- **Grid**, a fifth sidebar layout: up to 3 x 3 slightly smaller tiles in order of use. A bigger fleet gives the last
  cell to "+N", which opens All bots; the section never scrolls and never grows past three rows.
- **Pin.** A pin button on each row of All bots, and a **Pinned** switch in the bot's panel, mark the bots you want big.
  Every layout shows them at full size ahead of the rest: on top of the grid, always awake in Awake and asleep, beside
  the main bot in the pack (on a row of their own when there are several), beside their leader in Teams, and fixed at
  the left of One row while the rest scrolls.
- Both trees carry the change; only the JavaScript tree runs in the current Rune and was checked in the app.

## 0.4.0 - 2026-12-03

### Three sidebar layouts

Settings > Bots > **Sidebar layout** picks how many bots share the left sidebar:

- **Awake and asleep** (default). The main bot, the bots that need you (waiting or blocked) and the ones at work stay
  full size; the rest sleep in a bunk of small, still, dimmed heads that wake under the pointer. A bot that starts
  working climbs out of the bunk on its own. Nothing scrolls; past 14 sleepers a "+N" and the chevron lead to All bots.
- **The pack.** The main bot at full size and everyone else in one stack of overlapped faces with a "+N". Pressing the
  stack spreads the pack into a full row; the chevron gathers it again.
- **Teams.** Each bot belongs to a leader, the main bot unless its panel names another (**Team**, a new row in the bot's
  panel). Every leader is a row with its squad as a small stack; pressing the stack opens the team under it.
- **One row** keeps the 0.3.0 strip.
- Both trees carry the change; only the JavaScript tree runs in the current Rune and was checked in the app.

## 0.3.0 - 2026-12-03

### Many bots

- **One line, a fixed height.** The bots read in a single row whose height does not depend on how many there are, so the
  session list below never moves. The row scrolls inside its own box (drag or Shift + wheel) instead of growing a second
  row or pushing the sessions down.
- **A chevron for the rest.** From the fourth bot on, a small chevron at the end of the row opens **All bots**: a
  searchable list with each bot's face, status and the main star, one press from its chat and also the *Switch bot*
  command. It sits after the row, so nothing spills past the section's edge.
- **No eyebrow chrome.** The count, the magnifier and the plus left the section; only the small **Bots** label stays.
  Creating a bot lives at the end of the All bots list, in Settings and in the command palette, where a rare action
  belongs.
- **Order by use.** The main bot first, then the ones opened most recently (a `recent` list in prefs), then oldest, so
  the bots you actually work with are the ones on screen.
- Both trees carry the change; only the JavaScript tree runs in the current Rune and was checked in the app. The
  Luau tree is kept for older builds.

## 0.2.1 - 2026-12-03

### Memory writes

- **Memory, agent files and the handoff write again.** Rune hands each bot record back as a data object, and its lists (memories, archive, open work, skills, history) are index-keyed rather than arrays. The JavaScript build iterated them with `for...of` and threw `for...of requires an iterable value, received a data object` at every write, so `MEMORY.md`, the archive and the agent file were never updated. The store records are now read as arrays; a reload in the Plugin Inspector shows no errors.

## 0.2.0 - 2026-12-03

### JavaScript runtime, Luau kept

- **Runs on the new Rune.** Rune replaced its Luau plugin runtime with JavaScript (Psychoscript, CommonJS) in opencode-rune #1913, which stopped the plugin from loading. Every module is now also a `.js` CommonJS module with the same names; the 23 avatar rigs were converted from their Luau tables.
- **Old Rune still works.** The `.luau` tree stays next to the `.js` one and `plugin.toml` names no entry, so each build loads its own language. Contract `1.15`; a 1.13 Luau build loads it with one warning.
- Host calls that yielded in Luau are awaited in JavaScript (creating bots, chats, routines, memory review, the `bots_*` tools). `utf8.js` stands in for `Buffer` and `performance`, which Psychoscript lacks.

### Chat

- **A press starts the chat.** Clicking a bot that has no chat yet no longer only lists its settings: the plugin creates the chat, names it after the bot and opens it, as the panel's Start chat button already did. A second press while the first chat is being made joins the one in flight, so a double click cannot make two. Both trees (JS and Luau) behave the same.

### Context, open work and handoff

- **Context, not guesswork.** The bot settings show how full the chat is as used / limit tokens and a percentage, read from the session's own usage. Without a report the panel says the size is unknown rather than inventing a number.
- **Compact now, and on its own.** A row summarises the older part of the chat on demand; the plugin also compacts when the window reaches about 65 per cent and the session is idle, so a long task does not fail halfway through.
- **Routines in a subagent.** A routine can run in the bot's chat or in a subagent, so its work stays out of the transcript. New routines default to a subagent; routines created before this option keep their chat (`RoutineMeta.runIn`).
- **Open work.** A checklist per bot (`openWork`, 20 items) is added to the prompt as `## Open work` when it has items and written to `topics/open-work.md`, so it survives a new conversation. The bot settings add, tick and delete tasks.
- **Handoff.** Starting a new conversation stores a handoff (`handoff`, capped at 4 KB) and writes `topics/handoff.md`; the agent prompt carries a `## Handoff` pointer with the date instead of a copy of the old transcript. Memory is never cleared.
- **Complete memory writes.** The writer deletes and rewrites every topic file, so `writePack` now includes `handoff.md` and `open-work.md` on every write, along with the existing topic files.
- i18n 288/288 in both locales.

## 0.1.0 â€” 2026-12-01

First public release: persistent bots with one continuous chat each, animated avatars, routines, per-bot memory, sidebar tiles, a per-bot settings panel and the main bot's `bots_*` tools.

### Review round 01 â€” security and robustness

- **C1** Validate bot ids before any PowerShell file operation, confine paths to the bot's own folder and remove only known files instead of a recursive delete.
- **C2** Create a replacement routine before deleting the old one, so a failed create no longer loses the routine; undo the new one if the delete fails.
- **C3** Normalize incomplete bot records on load and add defensive defaults for missing `createdAt`, `avatarId` and `color` in the sidebar, panel and Settings.
- **A2** Strip `<remember ...>` tags with or without attributes, in any case, from bot-to-bot replies.
- **A3** Reject `bots_ask` calls from sessions that are not bots.
- **A6** Remove a bot's routines when the bot is deleted.
- **A7** Ask for confirmation before deleting a routine.
- **A8 / M8** Quote the model in the agent frontmatter and keep bot names on one line, so values cannot inject new fields into the prompt.
- **A9** Check for collisions with existing OpenCode agents before creating a bot.
- **M1** Serialize file writes so startup, saves and main-bot changes cannot interleave.
- **M2** Pause the 12 Hz avatar animation while the window does not have focus.
- **M4** Mark the selected avatar with a visible border and report it as selected to assistive technology.
- **M5** Use a localized separator in routine and activity details.
- **B1 / B2** Declare Windows-only support in the manifest and add a user README and this changelog.

### Review round 02 â€” invisible memory

- **A1** A bot now saves what it learns as a hidden HTML comment (`<!-- remember topic: fact -->`) at the end of its reply; the chat no longer shows the note. Replies that still carry the old `<remember topic="â€¦">` tag are read, and bot-to-bot replies strip both formats.
- **A5** Memories are learned only from the user's own messages. A reply to another bot or to a routine no longer teaches, and routines store a `[Routine: name]` marker in their prompt (hidden in the editor) so their turns are not mistaken for the user.
- The memory help text in the panel no longer names the tag, so the feature stays invisible in the UI.

### Before 0.1.0 â€” data and privacy

- **M10** Send the memory files over stdin instead of the Windows environment, so a bot with many topics no longer stops saving its memory silently at the ~32 KB environment cap.
- **M9** Recognise more secrets before saving a memory: Google, GitLab, npm, PyPI, Stripe and webhook keys, and short numeric secrets such as a PIN, CVV, SSN, DNI or card number.
- **Base prompt** A bot created before bases existed (or an adopted agent without one) now inherits **Build** instead of starting at "## Your memory"; new editable bots default to Build too.

### Review round 03 â€” independent Cursor (Grok) pass

- **Memory window:** the review reads the newest 100 messages (was 20), so a long turn cannot push the user message that started it out of the window and lose the fact.
- **Read-only and Plan:** deny the `task` tool (a subagent runs with its own permissions) and stop promising plan files that a read-only bot cannot write.
- **File safety:** reject a bot folder or `topics/` that is a reparse point (junction) and check every file before deleting it, so a junction cannot redirect a memory wipe.

