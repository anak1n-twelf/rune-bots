# Privacy

Bots stores memory as plain Markdown on your computer:

- `~/.config/opencode/bots/<agent>/MEMORY.md`
- `~/.config/opencode/bots/<agent>/topics/<topic>.md`
- `~/.config/opencode/bots/<agent>/archive.md`

These files are not encrypted. Anyone with access to that user profile can read them.

When a bot stores a fact, it appends an HTML comment to its reply, for example `<!-- remember color: green -->`. The
OpenCode Desktop chat view does not render HTML comments, so the marker is hidden there. The comment stays in the
session transcript. On later turns OpenCode sends that transcript to the model provider configured for the bot, along
with the memory inlined into the prompt (a 4 KB budget of the newest essential facts). Deleting a memory file does not
remove the same words from an existing transcript.

The memory review is written to learn only from your own messages. It is written to ignore other bots
(`[Message from bot ...]`), routine turns (`[Routine: ...]`), tool output, and web pages. That is a filter in this
plugin. If a stored fact looks wrong, read the transcript.

A routine sends its prompt on a schedule, including while you are away. That request includes the bot's inlined memory.

Messages between bots are inserted as plain text into the other bot's chat. That bot's provider receives them. A reply
cannot grant permissions; it can still carry whatever text the other bot wrote.

A pattern check skips a new memory line that looks like a password, token, key, PIN, or card number. The check is
best-effort. It does not stop the message you already typed from reaching the provider, and it does not inspect
provider logs. Do not store secrets as memories.

Bots does not control how long the provider keeps prompts, who can read them, or whether they are used for training.
Those terms are the ones on the account connected to OpenCode.

## Voice calls

Voice calls are optional and only start when you start one from the plugin, the command palette or the bot's
`bots_call` tool, after you configure a provider key in **Settings › Bots › Calls**. Four providers are supported:
**Fish Audio**, **OpenAI**, **ElevenLabs Agents** and **Grok / xAI**.

- **Microphone audio and the call conversation go to the selected provider.** The provider runs the voice agent,
  speech recognition and speech output. Its own privacy terms apply to that audio and text.
- **`think_with_opencode` stays local.** Each provider runs the tool as a Client Tool inside the call page. The page
  posts the question to the local call server, which runs the selected bot's real OpenCode agent; the bot's model
  provider receives that turn as in a normal chat. Calls need no public URL or exposed port.
- **Call transcripts are saved on disk.** When a call ends, the call page posts the transcript to the local server,
  which writes it under `~/.config/opencode/bots/<botId>/calls/<timestamp>.md` (plus a `.card.md` file) in plain
  Markdown. A summary is also added to the bot's chat and is therefore resent with later turns. The server keeps the
  last 50 call entries in memory while it runs.
- **Call keys and settings live in the plugin's data folder**, outside the plugin folder, so they survive plugin
  updates. Keys are stored in plain text in `.env`; they are never sent to the call page or printed in logs. Call
  settings are stored there too. The call page keeps the per-bot call preferences in the browser's local storage
  (`rune-call.cfg.<botId>`).

Call server files: `rune-call-server.log` (boot and errors) and `rune-call-diag.log` (diagnostic events posted by the
page, truncated at 1 MB) are written in the operating system's temporary folder (`%TEMP%` on Windows, `tmpdir()` on
Linux). The server also prints connection and provider status to its console. These logs stay on the local machine.
The call page's voice libraries ship inside the plugin (`call/public/vendor/`); the page does not load code from a CDN.

## Remote mode (companion server)

Remote mode is experimental and off unless you set a URL in **Settings › Bots › Bots server (remote)**.

- **What moves to the server.** When a URL is set, bot agent files, memory, knowledge, skills and workspaces are
  written on the machine that runs the companion server (for example a VPS), where the connected OpenCode server reads
  them. Bot chat sessions and the OpenCode calls the plugin makes go through that server; the chat provider configured
  there receives the prompts.
- **Token and URL.** The plugin stores the companion URL in its plugin preferences (`prefs` store) and keeps the token
  in the system keyring through OpenCode Desktop's Secrets service; the field is masked in Settings and the token is
  shown only in plain text when no keyring is available. The token travels in the `x-bots-token` header; the
  companion serves plain HTTP and has no TLS of its own. Use loopback with an SSH tunnel, a tailnet, or your own TLS
  termination.
- **Companion logs.** The companion prints requests (`route` and status code) to its console on the remote machine. Its
  `BOTS_OPENCODE_PASSWORD` stays on that machine and is never sent to the desktop. Paths are confined to the configured
  bases and symlinks/reparse points are rejected.
