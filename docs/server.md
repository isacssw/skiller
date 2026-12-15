# The team server

`skiller server` holds a team's shared skills, its proposals, its team eval suites and their runs. It runs on one
machine the team can reach (a Linux box, a Mac mini) and each person's Skiller app pairs with it. Nothing on a Mac is
uploaded when it connects: a skill reaches the team only through Share, a preview of exactly which files leave the Mac,
and an approval.

It needs Node 24 and a checkout of Skiller (`pnpm install --frozen-lockfile`). Every command takes `--home <dir>`
(default: your home folder; the server keeps everything under `<home>/.skiller/server/`) and `--json`.

## Set up

```sh
skiller server init --team acme --owner "Ana"     # you created it: you are its owner
skiller server members add "Ben" --role admin      # ids from names: ben; --role member is the default
skiller server members add "Cal"
skiller server agent --kind subscription --label "Claude"   # or --kind api-key --label "pi"
skiller server run                                 # in the foreground; Ctrl-C stops it
```

Roles (the server checks them on every write, whatever the app shows):

| | Owner | Admin | Member |
|---|---|---|---|
| Read team skills, workflows and scores; Get a copy | yes | yes | yes |
| Share, suggest a change, Undo, propose a team suite | yes | yes | no |
| Approve, reject or request changes (never your own proposal) | yes | yes | no |
| Make someone an admin, or a member again | yes | no | no |
| Run team evals | always | API-key agent | if allowed |

The owner manages the team: their share, suggestion, Undo and team suite publish directly, recorded in the audit log
as owner-published, and an Undo reverses any of them. An admin's is a proposal that the owner or another admin
approves; the author never approves their own.

## Pairing a Mac

Members are people; devices are their Macs. On the server:

```sh
skiller server pair --member ben
```

It prints the address, a one-time code and three words. On the Mac: Settings › Team › Connect to a team…, type the address
and the code, and check that the three words the Mac shows are the ones the server printed. Only then does the Mac send the
code. The code works once, for 10 minutes, and five wrong tries end it. The Mac keeps the server's certificate pinned,
and its device key in `~/.skiller/team/token` (mode 600).

`skiller server devices` lists paired Macs; `skiller server devices revoke <id>` refuses one from its next call. The
owner can also revoke from Settings › Team, and anyone can revoke their own Mac (Disconnect).
`skiller server members remove <id>` removes a person and revokes all their devices.

## Where it listens

Only on 127.0.0.1 and this machine's Tailscale addresses (on Linux, the `tailscale0` interface; on a Mac, name the
address with `--listen 100.x.y.z`). Never 0.0.0.0, a LAN or a public address: being on the same Wi-Fi must not even reach
the pairing endpoint. The port is 47830 (`--port`). Over TLS with a self-signed certificate the Mac pins at pairing.

From a Mac that isn't on the tailnet, use an SSH tunnel and connect to `127.0.0.1:47830`:

```sh
ssh -N -L 47830:127.0.0.1:47830 you@server
```

## Team evals

Team suites live on the server and run there, in the same sandbox a Mac uses, with the agent set up in
`<home>/.skiller/server/workspace/.skiller/agent.json` (`skiller server agent --acp <agent id> --model <model>` writes
it). The agent's kind decides who may run them:

- **subscription** (a login such as a Claude or Antigravity subscription, and the default when the kind isn't set):
  only the owner runs team evals, so nobody else uses the owner's subscription.
- **api-key** (pi with an API key, for example): the owner and admins run them, and may allow others, in the app or
  with `skiller server evals allow <member id>`.

The app says why Run eval is unavailable. Results are visible to everyone on the team.

## Versions

The Mac and the server speak a versioned protocol. When they don't match, the app says which side to update
("acme runs an older Skiller server … Update Skiller on the server and restart skiller server"), and the team stays
readable from the Mac's cache.

## Run it as a service

Skiller installs no service. To keep it running, add one yourself.

Linux, a systemd user service (`~/.config/systemd/user/skiller-server.service`):

```ini
[Unit]
Description=Skiller team server
After=network-online.target tailscaled.service

[Service]
WorkingDirectory=%h/skiller
ExecStart=/usr/bin/node %h/skiller/src/cli.ts server run
Restart=on-failure

[Install]
WantedBy=default.target
```

```sh
systemctl --user daemon-reload && systemctl --user enable --now skiller-server
loginctl enable-linger "$USER"     # keep it running when you log out
journalctl --user -u skiller-server -f
```

macOS, a launchd agent (`~/Library/LaunchAgents/dev.skiller.server.plist`):

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>dev.skiller.server</string>
  <key>ProgramArguments</key>
  <array>
    <string>/opt/homebrew/bin/node</string>
    <string>/Users/you/skiller/src/cli.ts</string>
    <string>server</string><string>run</string>
    <string>--listen</string><string>100.101.102.103</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>/Users/you/Library/Logs/skiller-server.log</string>
  <key>StandardErrorPath</key><string>/Users/you/Library/Logs/skiller-server.log</string>
</dict>
</plist>
```

```sh
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/dev.skiller.server.plist
```

## What the server keeps

Under `<home>/.skiller/server/`: `server.json` (the team's id), `team.json` (members, team skills and their versions,
proposals, eval settings), `audit.json` (every shared change: who, what, when), `devices.json` (paired Macs, each with a
hash of its key, never the key), `revisions/<sha256>/` (each shared version's files, by content hash), `gateway/` (the
certificate, and the open pairing code as a salted hash) and `workspace/` (the eval workspace: the team's current skills, team suites and runs).
