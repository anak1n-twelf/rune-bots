# Privacy

Bots stores memory as plain Markdown on your computer:

- `~/.config/opencode/bots/<agent>/MEMORY.md`
- `~/.config/opencode/bots/<agent>/topics/<topic>.md`
- `~/.config/opencode/bots/<agent>/archive.md`

These files are not encrypted. Anyone with access to that user profile can read them.

When a bot stores a fact, it appends an HTML comment to its reply, for example `<!-- remember color: green -->`, with the sentence of yours it comes from. A fact for all your bots goes to a
shared list, which is part of every bot's prompt. The
OpenCode Rune chat view does not render HTML comments, so the marker is hidden there. The comment stays in the session
transcript. On later turns OpenCode sends that transcript to the model provider configured for the bot, along with the
memory inlined into the prompt (a 4 KB budget of the newest essential facts). Deleting a memory file does not remove
the same words from an existing transcript.

The memory review is written to learn only from your own messages. It is written to ignore other bots
(`[Message from bot ...]`), routine turns (`[Routine: ...]`), tool output, and web pages. That is a filter in this
plugin. If a stored fact looks wrong, read the transcript.

A routine sends its prompt on a schedule, including while you are away. That request includes the bot's inlined memory.

The dashboard's cards are kept in the plugin's own store on your computer, not encrypted. Any bot can read them all with
`bots_dashboard_read`, and what it reads goes to its model provider. Text that looks like a password or key is refused. The
`bots-dashboard` skill the plugin writes holds only instructions, none of your data.

A free card is a web page a bot wrote. It runs in OpenCode's web engine without access to your files, accounts or the rest of the
app, and without internet. If it needs a site, the card names it and waits for you to press **Allow**; from then on that site can
receive what the card shows. **Cut its internet access**, in the card's menu, takes it back. A link you press in it opens in your browser.

Code that updates a card runs on your computer, in Node.js with its permission system on: no writing, no internet and no programs of
its own, and it reads only the files and folders you allowed. The plugin makes the web requests and runs the commands for it, only
those on the list you allowed. An allowed site receives what the code sends it, which may include what it read. An allowed command
has your own permissions. Keys are kept in your system's keyring and sent only to the site they are for. Node's permission system
is a strong fence, not a guarantee against code made to break it: read the code before you allow it. The values cards have had are
kept in the plugin's own store on your computer.

Messages between bots are inserted as plain text into the other bot's chat. That bot's provider receives them. A reply
cannot grant permissions; it can still carry whatever text the other bot wrote.

## Connections

When you connect a service to a bot, OpenCode signs in and stores the access itself. What the bot reads there (mail,
messages, files) goes into its chat, and so to the model provider configured for that bot.

The client ID and secret that Google, Slack and GitHub ask for are kept in the system keyring. While the service is
connected they are also in `~/.config/opencode/rune-bots/connections.json`, because OpenCode needs them to sign in. That
file is not encrypted; agents are refused when they try to open it with the read and edit tools, but a shell command can
still read it. Disconnecting the last service deletes the file. The keyring entry stays for the next time;
**App keys** › **Delete saved keys** removes it once no service uses it.

With a bots server, that file and OpenCode's access are on the server instead, and the app keys are sent to it. The
address you paste to finish a sign-in holds a code that works once; it is sent to your server and not stored.

The native Gmail cleanup tools reuse that same sign-in; they never store the token. Each approved batch that moves mail
to Trash keeps an undo record (thread IDs, the bot's reason, counts and any failed IDs) in
`~/.config/opencode/rune-bots/gmail-batches.json`, so a batch can be restored. It stays after you disconnect
Gmail; delete it yourself if you want it gone. That file is not encrypted; agents are
refused when they try to open it with the read and edit tools, but a shell command can still read it.

Text in a mail or a message can try to give a bot orders. The bot is told not to follow it, which is not a guarantee: use
**Read only** or **Ask before changes** for accounts that matter.

## Voice calls

A call uses the voice service you choose: Fish Audio, OpenAI, ElevenLabs or xAI. That service receives:

- the sound of your microphone while the call is on;
- the bot's name, description and call instructions, up to 800 characters of its "In every chat" memory, and up to 8 of the
  latest messages in its chat (1,600 characters), so it knows what you were talking about;
- the short spoken answers. When the voice needs the bot to look something up or do something, that request goes to the
  bot's own model provider, as in the chat.

What was said is saved as text, word for word, in `~/.config/opencode/bots/<agent>/calls/`, and the bot is asked for a
summary in its chat, so its model provider receives it too. Those files are not encrypted and stay until you delete them.
The sound is not saved by this plugin; what the voice service keeps is up to its own terms.

The keys of the voice services are in `.env`, in the plugin's data folder, not encrypted. The programs the call starts do
not get them. While a call runs, the page also writes technical notes about the microphone (its name, volume level and
permission) to `rune-call-diag.log` in the system's temporary folder. It holds no sound and nothing you said.
The call's own server writes its start-up lines, timings and errors to `rune-call-server.log` in the same folder.

## Limits

A pattern check skips a new memory line that looks like a password, token, key, PIN, or card number. The check is
best-effort. It does not stop the message you already typed from reaching the provider, and it does not inspect
provider logs. Do not store secrets as memories.

Bots does not control how long the provider keeps prompts, who can read them, or whether they are used for training.
Those terms are the ones on the account connected to OpenCode.

## Pictures on cards

A picture card keeps a smaller copy of the picture in the plugin's data folder on this computer. It is not sent anywhere. The copy is removed some time after its card is gone. The clipboard is read only when you choose to paste a picture.
