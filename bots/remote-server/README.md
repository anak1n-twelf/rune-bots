# bots-remote companion (experimental, for a VPS-hosted OpenCode)

> **Experimental.** Remote mode is off unless you set a URL in Settings > Bots,
> and it is meant for people who run their own OpenCode server on a VPS. Local
> mode is the supported path for everyone else.

Remote mode for the Bots plugin: the Bots UI stays in OpenCode Desktop, but bot
agent files, memory and workspaces are written on the machine that hosts the
connected OpenCode server (your VPS), through this small companion.

## Run it on the VPS

Node 18+, zero dependencies. It writes under the same config dir the VPS
OpenCode server reads (pass `BOTS_CONFIG_DIR` if your serve uses a different
one).

```sh
TOKEN=$(openssl rand -hex 32)   # save it for the OpenCode Desktop setting below
BOTS_REMOTE_TOKEN=$TOKEN BOTS_OPENCODE_URL=http://127.0.0.1:4096 BOTS_OPENCODE_PASSWORD=<serve-password-if-any> node bots-remote-server.mjs
```

Loopback only by default (`127.0.0.1:8789`). Do not expose it directly:
reach it through an SSH tunnel from the desktop that runs OpenCode Desktop:

```powershell
ssh -L 8789:127.0.0.1:8789 user@your-vps
```

### Or over Tailscale

If the desktop and the VPS already share a tailnet, bind the companion to the
VPS Tailscale IP instead (`BOTS_REMOTE_HOST=100.x.x.x`) and use
`http://100.x.x.x:8789` as the URL in Settings > Bots. The token is still required. Never
publish this port with Tailscale Funnel, and if a host firewall is in the way,
open the port on the `tailscale0` interface only.

## Configure OpenCode Desktop

Settings > Bots > **Bots server (remote)**: URL `http://127.0.0.1:8789` and the
same token, then save. Leave the URL empty to go back to local files.
Creating a bot then writes its agent file, memory and workspace folder on the
VPS, and its chat session is created by the connected server there; the sidebar,
avatars and panel stay in OpenCode Desktop as usual.

## Security

- **Guard the token like an SSH key.** It is the only auth (header
  `x-bots-token`, compared in constant time) and it can write agent files and
  prompt sessions, so whoever holds it can drive the bots' agents and their
  tools on the VPS. It travels in cleartext: keep it on loopback + SSH tunnel,
  a tailnet, or your own TLS termination.
- OpenCode Desktop stores the URL in the plugin prefs and keeps the token in
  the system keyring through its Secrets service; the field is masked in Settings > Bots.
  When the system has no keyring, the token stays in the plugin prefs.
- `POST /oc` only forwards an allowlist of the OpenCode calls the plugin makes;
  anything else is 403. Paths the URL parser would rewrite (`.`/`..` segments,
  backslashes, percent-escapes) are refused with 400 before the allowlist runs.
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
- JavaScript tree only (the tree this host loads).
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
