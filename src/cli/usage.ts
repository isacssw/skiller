// What `skiller --help` prints.
import { SERVER_USAGE } from '../server/cli.ts';

export const USAGE = `skiller: did your agent use your skill, and did it follow it?

usage:
  skiller [week] [--days <n>]            the last 7 days: what loaded, what you asked for and never got
  skiller sessions [--days <n>]          your sessions, newest first
  skiller session <id> | --last | --current
                                         one session: prompts, skills loaded, skills missed
                                         (--current: the one this command runs inside)
  skiller card [--days <n>] [--out <file>] [--names]
                                         a picture to share: numbers only; --names adds skill names
  skiller card --followed <skill> [--session <id>] [--quote]
                                         a picture of the last answer to "did it follow the skill?":
                                         the first rule it skipped; --quote adds the line that shows it

these ask your own agent; each says first what it will read, and waits for a yes (or --yes):
  skiller followed <skill> [--session <id> | --last]
                                         did it follow the skill? each instruction, with a quote
  skiller review [--days <n>]            which prompts should have loaded a skill, what you keep asking for
  skiller review --last                  the last review again; asks nobody
  skiller right <finding> | wrong <finding>
                                         say whether a finding was right; a wrong one never comes back
  skiller agent [<id>]                   which agent they ask; with an id, pick it

your skills:
  skiller scan                           every skill, copy and install
  skiller overview                       tested or not, and which agents can load what
  skiller workflow <skill | skill/playbooks/name.md>

every command takes --json (docs/cli.md) and --home <dir>. Reads the logs of Claude Code and Codex on this
computer; writes only under ~/.skiller. Colour is off with NO_COLOR.

${SERVER_USAGE.replace(/^usage:\n/, 'the team server (docs/server.md):\n')}`;
