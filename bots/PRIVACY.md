# Privacy

Bots stores memory as plain Markdown on your computer:

- `~/.config/opencode/bots/<agent>/MEMORY.md`
- `~/.config/opencode/bots/<agent>/topics/<topic>.md`
- `~/.config/opencode/bots/<agent>/archive.md`

These files are not encrypted. Anyone with access to that user profile can read them.

When a bot stores a fact, it appends an HTML comment to its reply, for example `<!-- remember color: green -->`. The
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

A pattern check skips a new memory line that looks like a password, token, key, PIN, or card number. The check is
best-effort. It does not stop the message you already typed from reaching the provider, and it does not inspect
provider logs. Do not store secrets as memories.

**Why Bots asks for `secrets`:** it is only for VPS (remote server) setups, to keep your bots server token in the system
keyring. If you run Bots locally, it stores nothing there. If your computer has no keyring, the token of a VPS setup is
kept in the plugin preferences in plain text, and Bots tells you.

Bots does not control how long the provider keeps prompts, who can read them, or whether they are used for training.
Those terms are the ones on the account connected to OpenCode.
