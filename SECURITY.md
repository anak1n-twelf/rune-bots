# Security

Bots is local code. It runs inside OpenCode Desktop with the privileges of the user who launched the app. It writes
files through two backends in `agentfile.js`: **PowerShell on Windows**, and **POSIX `sh` on Linux**. The host's App
platform is pinned at startup; on hosts that do not expose it, a PowerShell-first probe falls back to Linux when
PowerShell is unavailable. Both backends keep the same confinement: agent ids are validated, paths stay inside the
bot's own folder, symlinks/reparse points are rejected, and memory payloads go over stdin rather than the environment.

Files live under the OpenCode config directory: `%USERPROFILE%\.config\opencode` on Windows, and `$XDG_CONFIG_HOME/opencode`
(default `$HOME/.config/opencode`) on Linux:

- Agent definitions: `~/.config/opencode/agents/<agent>.md`
- Memory: `~/.config/opencode/bots/<agent>/` (`MEMORY.md`, `topics/*.md`, `archive.md`, `calls/*.md`)
- Call provider keys and call settings: the plugin's data folder, outside the plugin folder
- Remote companion token: the system keyring through OpenCode Desktop's Secrets service when available

Arch is the tested reference Linux distribution; other distros are not blocked.

Review the source before you install it. Install with `opencode plugin add` or clone it into the plugins folder; do not
copy it into the application directory, and do not load the same copy twice (for example both from the plugins folder
and from a path in `"plugins"`).

The voice call feature spawns a local Node.js child server that listens only on `127.0.0.1`. The page and API checks
reject requests whose `Host` is not loopback and require the `x-rune-call: 1` header on `POST`. Do not expose that port.
The optional remote companion (`bots/remote-server/`) listens on loopback by default and authenticates every request
with a token compared in constant time; it serves plain HTTP, so reach it over an SSH tunnel, a tailnet or your own
TLS termination. See `bots/PRIVACY.md` for what each part stores and sends.

The pattern check that skips memory lines resembling a password, token, key, PIN, or card number is not a security
boundary. See `bots/PRIVACY.md`.

## Reporting a vulnerability

Report vulnerabilities privately with a GitHub Security Advisory on this repository. Please do not file a public issue
for a problem that is still unfixed. We will acknowledge a report within 7 days.

In the report, include the plugin version, the OpenCode Desktop version, and a minimal way to reproduce the issue. Do
not include real session transcripts, memory files, or credentials.
