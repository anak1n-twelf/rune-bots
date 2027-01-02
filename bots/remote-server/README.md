# bots-remote companion (experimental, for a VPS-hosted OpenCode)

> **Experimental.** Remote mode is off unless you set a URL in Settings > Bots,
> and it is meant for people who run their own OpenCode server on a VPS. Local
> mode is the supported path for everyone else.

Remote mode for the Bots plugin: the Rune UI stays on the desktop, but bot
agent files, memory and workspaces are written on the machine that hosts the
connected OpenCode server (your VPS), through this small companion.

## Run it on the VPS

Node 18+, zero dependencies. It writes under the same config dir the VPS
OpenCode server reads (pass `BOTS_CONFIG_DIR` if your serve uses a different
one).

```sh
TOKEN=$(openssl rand -hex 32)   # save it for the Rune setting below
BOTS_REMOTE_TOKEN=$TOKEN BOTS_OPENCODE_URL=http://127.0.0.1:4096 BOTS_OPENCODE_PASSWORD=<serve-password-if-any> node bots-remote-server.mjs
```

Loopback only by default (`127.0.0.1:8789`). Do not expose it directly:
reach it through an SSH tunnel from the desktop that runs Rune:

```powershell
ssh -L 8789:127.0.0.1:8789 user@your-vps
```

### Or over Tailscale

If the desktop and the VPS already share a tailnet, bind the companion to the
VPS Tailscale IP instead (`BOTS_REMOTE_HOST=100.x.x.x`) and use
`http://100.x.x.x:8789` as the URL in Rune. The token is still required. Never
publish this port with Tailscale Funnel, and if a host firewall is in the way,
open the port on the `tailscale0` interface only.

## Configure Rune

Settings > Bots > **Bots server (remote)**: URL `http://127.0.0.1:8789` and the
same token, then save. Leave the URL empty to go back to local files.
Creating a bot then writes its agent file, memory and workspace folder on the
VPS, and its chat session is created by the connected server there; the sidebar,
avatars and panel stay in Rune as usual.

## Connections

A bot's **Connections** tab works with a bots server too. The companion writes `rune-bots/connections.json` and
`plugins/rune-bots-connections.js` in its config folder, and the OpenCode there adds the servers and keeps the sign-ins.

- **Signing in.** Your browser is on the desktop and OpenCode is not, so the sign-in ends on a `127.0.0.1` page that
  does not load. Copy its whole address and paste it in Bots. OpenCode checks that it belongs to that sign-in. This needs
  an OpenCode with `paste` in its OAuth attempts.
- **App keys** for Google, Slack and GitHub stay in the desktop's keyring and are also in `connections.json` on the
  server, as they are in local mode. They travel to it like the rest: use the tunnel, the tailnet or your own TLS.
- **OpenCode running as another user.** Give the companion's user write access to `plugins/` and `rune-bots/` in that
  config folder, and OpenCode's user read access to what it writes there. With ACLs, for a companion that runs as `me`
  and an OpenCode that runs as `opencode`:

  ```sh
  C=/home/opencode/.config/opencode
  sudo -u opencode mkdir -p $C/plugins $C/rune-bots && sudo chmod 700 $C/rune-bots
  sudo setfacl -m u:me:rwx $C/plugins $C/rune-bots
  sudo setfacl -d -m u:me:rw,u:opencode:rw,g::-,o::- $C/rune-bots
  ```
- **Moving to another server, or back to this computer,** leaves what was connected on the old one. Disconnect there first.
- An older companion says that it does not support Connections; updating `bots-remote-server.mjs` is enough.

## Security

- **Guard the token like an SSH key.** It is the only auth (header
  `x-bots-token`, compared in constant time) and it can write agent files and
  prompt sessions, so whoever holds it can drive the bots' agents and their
  tools on the VPS. It travels in cleartext: keep it on loopback + SSH tunnel,
  a tailnet, or your own TLS termination.
- Rune stores the URL in the plugin prefs and keeps the token in the system
  keyring through Rune's Secrets service; the field is masked in Settings > Bots.
  When the system has no keyring, the token stays in the plugin prefs.
- `POST /oc` only forwards an allowlist of the OpenCode calls the plugin makes;
  anything else is 403. Paths the URL parser would rewrite (`.`/`..` segments,
  backslashes, percent-escapes) are refused with 400 before the allowlist runs.
- Signing in and out through `/oc` only reaches the servers Connections added (`bots_*`), never your model providers or
  your own MCP servers. Whoever holds the token can still write OpenCode's plugin for Connections, which is code that
  runs as OpenCode: one more reason to guard it.
- Every path is confined to its base (agents, bots memory, knowledge, skills,
  and workspaces under the server home) and symlinks/reparse points are
  rejected, mirroring the local shell backends.
- Env: `BOTS_REMOTE_TOKEN` (required), `BOTS_REMOTE_HOST`, `BOTS_REMOTE_PORT`,
  `BOTS_OPENCODE_URL` (local serve URL for the proxy) and
  `BOTS_OPENCODE_PASSWORD` (its password, never sent to the desktop),
  `BOTS_HOME`, `BOTS_CONFIG_DIR` and `BOTS_ROOT` (default `$HOME/OpenCode Bots`).

## Scope of the MVP

- Remote: bot write/remove (memory + agent file), knowledge read/write/remove,
  bot skills, workspace ensure/default root. Knowledge import reads the picked
  files on the desktop and uploads their contents; template export/import stay
  local dialogs on the desktop.
- JavaScript tree only (the tree this host loads); the Luau tree stays local.
- If the tunnel is down, writes fail as unreachable and nothing is cached:
  retry once the tunnel is back.

## What stays on the desktop

Remote mode moves bot files and the calls the plugin makes through the host server
transport (`Chat.request`: agent list, session create/rename/move, prompts, automations,
location). Reads the plugin does through the host Resource cache are still served by
the desktop's embedded server, so a few settings views can show desktop-side data
(skills catalog, model list and the session metadata those resources carry) while the
bot itself lives on the VPS. Treat the VPS as the source of truth for agents, memory,
workspaces and chats.
