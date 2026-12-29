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

The native Gmail cleanup tools reuse that same sign-in; they never store the token. Each approved batch that moves mail
to Trash keeps an undo record (thread IDs, the bot's reason, counts and any failed IDs) in
`~/.config/opencode/rune-bots/gmail-batches.json`, so a batch can be restored. It stays after you disconnect
Gmail; delete it yourself if you want it gone. That file is not encrypted; agents are
refused when they try to open it with the read and edit tools, but a shell command can still read it.

Text in a mail or a message can try to give a bot orders. The bot is told not to follow it, which is not a guarantee: use
**Read only** or **Ask before changes** for accounts that matter.

## Limits

A pattern check skips a new memory line that looks like a password, token, key, PIN, or card number. The check is
best-effort. It does not stop the message you already typed from reaching the provider, and it does not inspect
provider logs. Do not store secrets as memories.

Bots does not control how long the provider keeps prompts, who can read them, or whether they are used for training.
Those terms are the ones on the account connected to OpenCode.
