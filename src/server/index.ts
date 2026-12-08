// `skiller server`: the team server, headless. The same engine the app runs (over the server's own workspace, for
// team evals), the team store, and the gateway in front of them. The CLI (src/cli.ts) and the tests start it here.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createEngine } from '../engine/index.ts';
import type { Role } from '../engine/model.ts';
import { eventLog } from './events.ts';
import { startGateway, type Gateway } from './gateway.ts';
import { createIdentity, DEFAULT_PORT, readIdentity, revokeMemberDevices, serverDir, writeRuntime, clearRuntime, type ServerIdentity } from './state.ts';
import { createTeam, memberId, readTeam, updateTeam, type StoredMember } from './store.ts';
import { createTeamApi } from './team-api.ts';

/** `fixtures/` in this checkout: the eval fixture repositories team suites run on. */
const CHECKOUT_FIXTURES = fileURLToPath(new URL('../../fixtures', import.meta.url));

/** Where the server's own engine works: team skills copied for evals, team suites and runs, its agent settings. */
export const workspaceOf = (home: string): string => join(serverDir(home), 'workspace');

/** Creates the team on this machine; whoever creates it is its owner (decision 1). Refuses a second team. */
export function initServer(home: string, { team, owner }: { team: string; owner: string }): { identity: ServerIdentity; owner: StoredMember } {
  if (readIdentity(home) || readTeam(home)) throw new Error(`This machine already runs a team (${readTeam(home)?.team ?? readIdentity(home)?.team}).`);
  const name = team.trim();
  if (!/^[\w][\w .-]{0,39}$/.test(name)) throw new Error('A team name is up to 40 letters, digits, spaces, dots and dashes.');
  const ownerName = owner.trim().slice(0, 60);
  if (!ownerName) throw new Error('Name the owner: --owner "Your name".');
  const identity = createIdentity(home, name);
  const member: StoredMember = { id: memberId(ownerName, []), name: ownerName, role: 'owner', addedAt: new Date().toISOString() };
  createTeam(home, name, member);
  return { identity, owner: member };
}

/** Adds a member (or an admin). Roles change later with `setRole`; the owner is the one who created the team. */
export function addMember(home: string, name: string, role: Exclude<Role, 'owner'> = 'member'): StoredMember {
  const clean = name.trim().slice(0, 60);
  if (!clean) throw new Error('A member needs a name.');
  return updateTeam(home, (t) => {
    const m: StoredMember = { id: memberId(clean, t.members.map((x) => x.id)), name: clean, role, addedAt: new Date().toISOString() };
    t.members.push(m);
    return m;
  });
}

/** The server's operator (a shell on the server is all of it) changes a role. Never the owner's. */
export function setMemberRole(home: string, id: string, role: Exclude<Role, 'owner'>): StoredMember {
  return updateTeam(home, (t) => {
    const m = t.members.find((x) => x.id === id);
    if (!m) throw new Error(`No member ${id}.`);
    if (m.role === 'owner') throw new Error('The owner stays the owner.');
    m.role = role;
    return m;
  });
}

/** Removes a member and every device of theirs. Never the owner. */
export function removeMember(home: string, id: string): { member: StoredMember; devices: number } {
  const member = updateTeam(home, (t) => {
    const m = t.members.find((x) => x.id === id);
    if (!m) throw new Error(`No member ${id}.`);
    if (m.role === 'owner') throw new Error('The owner stays the owner.');
    t.members = t.members.filter((x) => x.id !== id);
    t.settings.evalRunners = t.settings.evalRunners.filter((x) => x !== id);
    return m;
  });
  return { member, devices: revokeMemberDevices(home, id) };
}

/** The server's eval agent: a subscription login or an API key (decision 2). Only the server's operator sets it. */
export function setAgentKind(home: string, kind: 'subscription' | 'api-key', label: string | null): void {
  updateTeam(home, (t) => {
    t.settings.agentKind = kind;
    t.settings.agentLabel = label?.trim() || null;
    if (kind === 'subscription') t.settings.evalRunners = [];
  });
}

export type RunningServer = { gateway: Gateway; identity: ServerIdentity; close(): Promise<void> };

/** Starts the team server in this process: the server's engine, the team API and the gateway. */
export async function startServer({ home, addresses = ['127.0.0.1'], port = DEFAULT_PORT, log = () => {}, fixturesDir = CHECKOUT_FIXTURES, protocol }: {
  home: string; addresses?: readonly string[]; port?: number; log?: (line: string) => void; fixturesDir?: string;
  /** Tests: what this server speaks. */
  protocol?: { current: number; min: number };
}): Promise<RunningServer> {
  const identity = readIdentity(home);
  if (!identity || !readTeam(home)) throw new Error('This machine has no team yet. Run skiller server init first.');
  if (!existsSync(fixturesDir)) throw new Error(`No eval fixtures at ${fixturesDir}.`);
  const workspace = workspaceOf(home);
  const engine = createEngine({ home: workspace, fixturesDir, runsOn: 'server', log });
  const events = eventLog();
  let gateway: Gateway | null = null;
  const api = createTeamApi({ home, engine, workspace, fixturesDir, events, onRevoke: (id) => gateway?.closeStreams(id) });
  gateway = await startGateway({ home, identity, api, events, addresses, port, log, ...(protocol ? { protocol } : {}) });
  writeRuntime(home, { pid: process.pid, port: gateway.port, addresses: [...addresses], startedAt: new Date().toISOString() });
  const running = gateway;
  return {
    gateway: running,
    identity,
    close: async () => {
      await running.close();
      await engine.close();
      clearRuntime(home);
    },
  };
}
