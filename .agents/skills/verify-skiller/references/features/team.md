# Team

## Sub-features

- `skiller server` (on a server, or in a drive's run folder): `init --team --owner`, `members add|role|remove`, `pair --member <id>` (a one-time code and three words), `devices [revoke]`, `agent --kind subscription|api-key`, `evals allow|disallow`, `run` (TLS on loopback and Tailscale only), `status`. docs/server.md.
- Connect (the Team tile when unpaired): address and code, Continue, then the server's three words, They match. Nothing on the Mac is shared by connecting. The tile then reads `acme · up`, `acme` / `offline · synced 3m ago` (click: Retry) or `not paired` (click: Pair again).
- Share (a private skill's drawer, `Share with acme`): every file that leaves the Mac by its path inside the skill, sizes, warnings for secrets and home paths, links left out; Share sends exactly those files as a proposal.
- Skills, Team scope: team rows with `AVAILABLE` (Get a copy), `INSTALLED vN`, `UPDATE vN` (Diff & update), `SHARED BY YOU`, `PRIVATE FORK`. The team drawer: versions, Suggest change (your edited copy, optional eval evidence), Undo to v(N-1) (a reversal proposal), Stop sharing, each off with its reason.
- Inbox: filters All · Team · Evals · Updates; counts cover only what you can act on. A proposal: its diff, eval evidence, the stale block (the team moved on: Approve is blocked, Refresh), Request changes / Reject / Approve, never your own; the author's Edit & resubmit. An update: the diff from your copy, local edits called out, Keep as a private fork or Apply. An eval draft: Open in Eval Studio.
- Settings › Team: the connection, members and roles (the owner sets admin or member), who runs team evals (API-key agent only), What's shared with Stop sharing, devices with Revoke, the audit log, Disconnect.
- Evals › Team evals: the team's suites with Run on acme (or why not: a subscription agent means only the owner runs them), Propose to acme for your suites on team skills (the owner's publishes directly), team runs with who ran them, and a run's grid (`Ran on acme`).
- Workflows › Scope Team: the team's workflows from its shared skills, read-only, with the score strip from team runs; the run inspector says `acme` for where it ran, and its transcripts stay in Evals › Team evals.

## How to get to it (user POV)

The Team tile in the sidebar footer. Then Inbox, Skills (Team scope), Settings › Team and Evals.

## Driving it with control-skiller

`journeys/team-evals.mjs` drives team evals and Workflows › Team as the owner, an admin and a member in turn, and the version mismatch (see SKILL.md). `journeys/team.mjs` starts `node src/cli.ts server run` on 127.0.0.1 with its home at `<run>/team-server`, and a second Mac (`team/peer.mjs`, Ben, an admin) with its home at `<run>/team-ben`, each process with `HOME` set to its own home. The offline profile already allows loopback, and the TLS listener binds there. The server's log is `<run>/team-server.log`. The app is Ana, the owner.

## Edge cases

- The owner's share, suggestion, Undo and team suite publish directly (owner-published in the audit log). An admin's is a proposal the owner or another admin approves; the author never approves their own.
- A suggestion made on v1 after v2 is published: Approve is blocked until the author resubmits on v2.
- Offline: the team reads from the cache, private work goes on, team actions say why they wait; the event stream reconnects by itself, and Retry asks now.
- Version mismatch: the app says which side to update and keeps the team read-only.
