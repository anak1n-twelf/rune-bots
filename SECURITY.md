# Security

Bots is local code. It runs inside OpenCode Rune with the privileges of the user who launched the app. It writes files
through two backends in `agentfile.js`: **PowerShell on Windows**, and **POSIX `sh` on Linux and macOS**. The
host's App platform is pinned at startup; on hosts that do not expose it, a PowerShell-first probe falls back to Linux
when PowerShell is unavailable. Both backends keep the same confinement: agent ids are validated, paths stay inside the
bot's own folder, symlinks/reparse points are rejected, and memory payloads go over stdin rather than the environment.

Files live under the OpenCode config directory: `%USERPROFILE%\.config\opencode` on Windows, and `$XDG_CONFIG_HOME/opencode`
(default `$HOME/.config/opencode`) on Linux and macOS:

- Agent definitions: `~/.config/opencode/agents/<agent>.md`
- Memory: `~/.config/opencode/bots/<agent>/` (`MEMORY.md`, `topics/*.md`, `archive.md`)

Arch is the tested reference Linux distribution; other distros are not blocked.

Review the source before you install it. Do not install it into the application directory, and do not enable it both
from the profile and from `--plugin-dir`.

The pattern check that skips memory lines resembling a password, token, key, PIN, or card number is not a security
boundary. See `bots/PRIVACY.md`.

## Reporting a vulnerability

Report vulnerabilities privately with a GitHub Security Advisory on this repository. Please do not file a public issue
for a problem that is still unfixed. We will acknowledge a report within 7 days.

In the report, include the plugin version, the Rune version, and a minimal way to reproduce the issue. Do not include
real session transcripts, memory files, or credentials.
