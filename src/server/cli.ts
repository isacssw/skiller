// `skiller server …`: set up and run the team server (docs/server.md). Runs on the machine that hosts the team;
// whoever has a shell there is its operator. Nothing here installs a service: docs/server.md shows the systemd and
// launchd files to add yourself.
import { parseArgs } from 'node:util';
import { addMember, initServer, removeMember, setAgentKind, setMemberRole, startServer, workspaceOf } from './index.ts';
import { listenAddresses } from './listen.ts';
import { closePairing, DEFAULT_PORT, formatCode, listDevices, openPairing, pairingState, PAIRING_MINUTES, readIdentity, revokeDevice, runningGateway, serverWords } from './state.ts';
import { readTeam, updateTeam } from './store.ts';
import { writeAgentSettings } from '../engine/agent/agents.ts';

export const SERVER_USAGE = `usage:
  skiller server init --team <name> --owner <your name>      create the team; you are its owner
  skiller server run [--listen <address>]... [--port <n>]    run in the foreground (loopback and Tailscale only)
  skiller server members                                     who is on the team, and their roles
  skiller server members add <name> [--role admin|member]
  skiller server members role <id> admin|member
  skiller server members remove <id>
  skiller server pair --member <id> [--no-wait]              a one-time code and three words for one of their Macs
  skiller server devices [revoke <device id>]
  skiller server agent --kind subscription|api-key [--label <name>] [--acp <agent id>] [--model <model>]
  skiller server evals allow|disallow <member id>            with an API-key agent: who else may run team deep checks
  skiller server status
  every command takes --home <dir> (default: your home folder) and --json`;

const say = (json: boolean, value: unknown, human: () => void): void => {
  if (json) console.log(JSON.stringify(value, null, 2));
  else human();
};

export async function serverCommand(argv: string[], defaultHome: string): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      home: { type: 'string' }, json: { type: 'boolean', default: false }, team: { type: 'string' }, owner: { type: 'string' },
      role: { type: 'string' }, member: { type: 'string' }, 'no-wait': { type: 'boolean', default: false }, listen: { type: 'string', multiple: true },
      port: { type: 'string' }, kind: { type: 'string' }, label: { type: 'string' }, acp: { type: 'string' }, model: { type: 'string' }, help: { type: 'boolean', short: 'h' },
    },
  });
  const home = values.home ?? defaultHome;
  const json = values.json;
  const [sub, a, b, c] = positionals;
  if (values.help || !sub) { console.log(SERVER_USAGE); return values.help ? 0 : 1; }

  if (sub === 'init') {
    if (!values.team || !values.owner) { console.error('skiller server init --team <name> --owner <your name>'); return 1; }
    const { identity, owner } = initServer(home, { team: values.team, owner: values.owner });
    say(json, { identity, owner }, () => {
      console.log(`Team ${identity.team} created. ${owner.name} (${owner.id}) is its owner.`);
      console.log(`Next: skiller server run, then skiller server pair --member ${owner.id} to connect your Mac.`);
    });
    return 0;
  }

  const team = readTeam(home);
  if (!team) { console.error('This machine has no team yet. Run skiller server init --team <name> --owner <your name>.'); return 1; }

  if (sub === 'run') {
    const port = values.port ? Number(values.port) : DEFAULT_PORT;
    if (!Number.isInteger(port) || port < 0 || port > 65_535) { console.error('--port is a number from 0 to 65535.'); return 1; }
    const addresses = listenAddresses(values.listen ?? []);
    const server = await startServer({ home, addresses, port, log: (line) => console.log(`[skiller server] ${line}`) });
    console.log(`[skiller server] ${team.team} is up on port ${server.gateway.port}. Ctrl-C stops it.`);
    await new Promise<void>((resolve) => {
      const stop = (): void => { void server.close().finally(resolve); };
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
    });
    return 0;
  }

  if (sub === 'members') {
    if (!a) {
      say(json, team.members, () => {
        for (const m of team.members) console.log(`${m.id}\t${m.role}\t${m.name}\t${listDevices(home).filter((d) => d.member === m.id).length} devices`);
      });
      return 0;
    }
    if (a === 'add' && b) {
      const role = values.role === 'admin' ? 'admin' : 'member';
      const m = addMember(home, b, role);
      say(json, m, () => console.log(`Added ${m.name} (${m.id}) as ${role === 'admin' ? 'an admin' : 'a member'}. Pair their Mac: skiller server pair --member ${m.id}`));
      return 0;
    }
    if (a === 'role' && b && (c === 'admin' || c === 'member')) {
      const m = setMemberRole(home, b, c);
      say(json, m, () => console.log(`${m.name} is now ${c === 'admin' ? 'an admin' : 'a member'}.`));
      return 0;
    }
    if (a === 'remove' && b) {
      const out = removeMember(home, b);
      say(json, out, () => console.log(`Removed ${out.member.name} and revoked ${out.devices} device${out.devices === 1 ? '' : 's'}.`));
      return 0;
    }
    console.error(SERVER_USAGE);
    return 1;
  }

  if (sub === 'pair') {
    const member = team.members.find((m) => m.id === values.member);
    if (!member) { console.error(`Name the member: --member ${team.members.map((m) => m.id).join(' | ')}`); return 1; }
    const running = runningGateway(home);
    const code = openPairing(home, member.id);
    const words = serverWords(home, team.team, code);
    const where = running ? running.addresses.map((x) => (x.includes(':') ? `[${x}]:${running.port}` : `${x}:${running.port}`)) : [];
    say(json, { member: member.id, code: formatCode(code), words, addresses: where, minutes: PAIRING_MINUTES }, () => {
      console.log(`Pairing a Mac for ${member.name} (${member.role}). On that Mac: Team › Connect, then type`);
      console.log(`  address  ${where.join('  or  ') || '(skiller server run isn\'t running: start it first)'}`);
      console.log(`  code     ${formatCode(code)}`);
      console.log(`The Mac shows three words. They must be: ${words.join(' · ')}`);
      console.log(`The code works once, for ${PAIRING_MINUTES} minutes, and five wrong tries end it.`);
    });
    if (values['no-wait']) return 0;
    return new Promise<number>((resolve) => {
      const stop = (): void => { clearInterval(timer); closePairing(home); console.log('Pairing closed.'); resolve(1); };
      process.once('SIGINT', stop);
      const timer = setInterval(() => {
        const state = pairingState(home);
        if (state.state === 'paired') { clearInterval(timer); process.off('SIGINT', stop); console.log(`Paired ${state.device} for ${member.name}.`); resolve(0); }
        else if (state.state === 'closed') { clearInterval(timer); process.off('SIGINT', stop); console.log('The code expired or was used up. Run skiller server pair again.'); resolve(1); }
      }, 500);
    });
  }

  if (sub === 'devices') {
    if (a === 'revoke' && b) {
      const d = revokeDevice(home, b);
      say(json, d, () => console.log(`Revoked ${d.name} (${d.id}). It is refused from its next call.`));
      return 0;
    }
    const devices = listDevices(home);
    say(json, devices, () => { for (const d of devices) console.log(`${d.id}\t${d.member}\t${d.name}\tpaired ${d.addedAt}`); });
    return 0;
  }

  if (sub === 'agent') {
    if (values.kind !== 'subscription' && values.kind !== 'api-key') { console.error('--kind subscription (Claude, Antigravity: only the owner runs evals) or --kind api-key (pi: others may be allowed)'); return 1; }
    setAgentKind(home, values.kind, values.label ?? null);
    if (values.acp) writeAgentSettings(workspaceOf(home), { backend: 'acp', agent: values.acp, model: values.model ?? null });
    const t = readTeam(home);
    say(json, t?.settings, () => {
      console.log(`The agent runs on ${values.kind === 'api-key' ? 'an API key: the owner and admins run team deep checks, and may allow others' : 'a subscription login: only the owner runs team deep checks'}.`);
      console.log(`Its agent settings: ${workspaceOf(home)}/.skiller/agent.json`);
    });
    return 0;
  }

  if (sub === 'evals' && (a === 'allow' || a === 'disallow') && b) {
    if (team.settings.agentKind !== 'api-key') { console.error('Only with an API-key agent: on a subscription, only the owner runs team deep checks.'); return 1; }
    if (!team.members.some((m) => m.id === b)) { console.error(`No member ${b}.`); return 1; }
    const settings = updateTeam(home, (t) => {
      t.settings.evalRunners = a === 'allow' ? [...t.settings.evalRunners.filter((x) => x !== b), b] : t.settings.evalRunners.filter((x) => x !== b);
      return t.settings;
    });
    say(json, settings, () => console.log(`${b} ${a === 'allow' ? 'may' : 'may no longer'} run team deep checks.`));
    return 0;
  }

  if (sub === 'status') {
    const identity = readIdentity(home);
    const running = runningGateway(home);
    const status = { team: team.team, id: identity?.id ?? null, running: running ? { port: running.port, addresses: running.addresses } : null, members: team.members.length, skills: team.skills.filter((s) => !s.retired).length, open: team.proposals.filter((p) => p.status === 'open').length, settings: team.settings };
    say(json, status, () => {
      console.log(`${team.team}: ${running ? `up on ${running.addresses.join(', ')} port ${running.port}` : 'not running'}`);
      console.log(`${status.members} members, ${status.skills} team skills, ${status.open} open proposals`);
      console.log(`eval agent: ${team.settings.agentKind ?? 'kind not set (treated as a subscription)'}${team.settings.agentLabel ? ` (${team.settings.agentLabel})` : ''}`);
    });
    return 0;
  }

  console.error(SERVER_USAGE);
  return 1;
}
