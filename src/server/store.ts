// The team store, on the machine that runs `skiller server`: only what someone shared. Under
// `<home>/.skiller/server/` (mode 600 files, 700 folders):
//
//   team.json                 members and roles, team skills and their versions, proposals, eval settings, who ran what
//   audit.json                one AuditEvent per shared change, oldest first
//   revisions/<sha256>/...    each shared or proposed revision's files, content-addressed (core/hash.ts hashEntries)
//
// Nothing here is ever written from a Mac's private data except files a person chose to share and previewed.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { folderFiles, hashEntries } from '../core/hash.ts';
import { isNumber, isRecord, isString, isStringOrNull, readJsonOrNull } from '../lib/guards.ts';
import type { AuditEvent, Member, Proposal, Role, TeamEvalSettings, TeamSkill, TeamVersion } from '../engine/model.ts';
import { safeRelPath } from './protocol.ts';
import { serverDir, withLock, writePrivate } from './state.ts';

export type StoredMember = { id: string; name: string; role: Role; addedAt: string };

export type TeamFile = {
  version: 1;
  team: string;
  members: StoredMember[];
  skills: TeamSkill[];
  proposals: Proposal[];
  settings: TeamEvalSettings;
  /** Run id → the member who started it. */
  runs: Record<string, string>;
};

const ROLES: readonly string[] = ['owner', 'admin', 'member'] satisfies Role[];
const isRole = (v: unknown): v is Role => isString(v) && ROLES.includes(v);

const isStoredMember = (v: unknown): v is StoredMember => isRecord(v) && isString(v.id) && isString(v.name) && isRole(v.role) && isString(v.addedAt);

const isVersion = (v: unknown): v is TeamVersion =>
  isRecord(v) && isNumber(v.number) && isString(v.revision) && isString(v.at) && isString(v.author) && isString(v.approvedBy) && isString(v.proposal)
  && (v.kind === 'share' || v.kind === 'edit' || v.kind === 'reversal');

const isTeamSkill = (v: unknown): v is TeamSkill =>
  isRecord(v) && isString(v.id) && isString(v.name) && isString(v.description) && isString(v.owner) && isNumber(v.version) && isString(v.revision)
  && Array.isArray(v.versions) && v.versions.every(isVersion) && isStringOrNull(v.retired);

const KINDS: readonly string[] = ['share', 'edit', 'reversal', 'eval-suite'] satisfies Proposal['kind'][];
const STATUSES: readonly string[] = ['open', 'changes-requested', 'approved', 'rejected'] satisfies Proposal['status'][];

const isProposal = (v: unknown): v is Proposal =>
  isRecord(v) && isString(v.id) && isNumber(v.number) && isString(v.kind) && KINDS.includes(v.kind) && isString(v.target) && isString(v.name)
  && isString(v.author) && isString(v.status) && STATUSES.includes(v.status) && Array.isArray(v.files) && isString(v.createdAt);

const isSettings = (v: unknown): v is TeamEvalSettings =>
  isRecord(v) && (v.agentKind === null || v.agentKind === 'subscription' || v.agentKind === 'api-key') && isStringOrNull(v.agentLabel)
  && Array.isArray(v.evalRunners) && v.evalRunners.every(isString);

const isTeamFile = (v: unknown): v is TeamFile =>
  isRecord(v) && v.version === 1 && isString(v.team) && Array.isArray(v.members) && Array.isArray(v.skills) && Array.isArray(v.proposals) && isRecord(v.runs);

const teamPath = (home: string): string => join(serverDir(home), 'team.json');
const auditPath = (home: string): string => join(serverDir(home), 'audit.json');
const revisionsDir = (home: string): string => join(serverDir(home), 'revisions');

/** The team store, or null before `skiller server init`. A malformed entry is dropped where it is read, never trusted. */
export function readTeam(home: string): TeamFile | null {
  const file = readJsonOrNull(teamPath(home), isTeamFile);
  if (!file) return null;
  return {
    version: 1,
    team: file.team,
    members: file.members.filter(isStoredMember),
    skills: file.skills.filter(isTeamSkill),
    proposals: file.proposals.filter(isProposal),
    settings: isSettings(file.settings) ? file.settings : { agentKind: null, agentLabel: null, evalRunners: [] },
    runs: Object.fromEntries(Object.entries(file.runs).filter((e): e is [string, string] => isString(e[1]))),
  };
}

/** Reads, changes and writes the store under a lock, so the gateway and the CLI never lose each other's change. */
export function updateTeam<T>(home: string, change: (team: TeamFile) => T): T {
  return withLock(teamPath(home), () => {
    const team = readTeam(home);
    if (!team) throw new Error('This machine has no team yet. Run skiller server init first.');
    const out = change(team);
    writePrivate(teamPath(home), `${JSON.stringify(team, null, 2)}\n`);
    return out;
  });
}

export function createTeam(home: string, team: string, owner: StoredMember): TeamFile {
  const file: TeamFile = { version: 1, team, members: [owner], skills: [], proposals: [], settings: { agentKind: null, agentLabel: null, evalRunners: [] }, runs: {} };
  withLock(teamPath(home), () => writePrivate(teamPath(home), `${JSON.stringify(file, null, 2)}\n`));
  return file;
}

/** A member as the rest of the server sees it: with the ids of their devices. */
export const memberOf = (m: StoredMember, devices: string[]): Member => ({ id: m.id, name: m.name, role: m.role, devices });

/** A member id from a name: lowercase, dashes, unique in the team. */
export function memberId(name: string, taken: string[]): string {
  const base = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'member';
  let id = base;
  for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`;
  return id;
}

// --- The audit log

const isAudit = (v: unknown): v is AuditEvent => isRecord(v) && isString(v.id) && isString(v.at) && isString(v.who) && isString(v.what) && isString(v.target);

export const readAudit = (home: string): AuditEvent[] => (readJsonOrNull(auditPath(home), Array.isArray) ?? []).filter(isAudit);

export function audit(home: string, event: Omit<AuditEvent, 'id' | 'at'>, now = new Date()): AuditEvent {
  const entry: AuditEvent = { id: `a_${randomBytes(6).toString('hex')}`, at: now.toISOString(), ...event };
  withLock(auditPath(home), () => writePrivate(auditPath(home), `${JSON.stringify([...readAudit(home), entry], null, 2)}\n`));
  return entry;
}

// --- Revisions: content-addressed folders

/**
 * Keeps a revision's files and returns its hash. The paths were checked (protocol.ts safeRelPath); they are joined
 * under a fresh folder, which is renamed into place, so a half-written revision is never seen.
 */
export function writeRevision(home: string, files: { path: string; data: Buffer }[]): string {
  const hash = hashEntries(files);
  const dir = join(revisionsDir(home), hash);
  if (existsSync(dir)) return hash;
  const tmp = join(revisionsDir(home), `.tmp-${randomBytes(6).toString('hex')}`);
  for (const f of files) {
    if (!safeRelPath(f.path)) throw new Error(`Not a path inside a skill: ${JSON.stringify(f.path)}`);
    const full = join(tmp, f.path);
    mkdirSync(dirname(full), { recursive: true, mode: 0o700 });
    writeFileSync(full, f.data, { mode: 0o600 });
  }
  mkdirSync(revisionsDir(home), { recursive: true, mode: 0o700 });
  try { renameSync(tmp, dir); } catch (error) {
    rmSync(tmp, { recursive: true, force: true });
    if (!existsSync(dir)) throw error;
  }
  return hash;
}

/** A revision's files, or null. Every path stays inside its folder, links included. */
export function readRevision(home: string, hash: string): { path: string; data: Buffer }[] | null {
  if (!/^[0-9a-f]{64}$/.test(hash)) return null;
  const root = join(revisionsDir(home), hash);
  if (!existsSync(root)) return null;
  const real = realpathSync(root);
  return folderFiles(root).flatMap((path) => {
    const full = realpathSync(join(root, path));
    return full.startsWith(real + sep) && statSync(full).isFile() ? [{ path, data: readFileSync(full) }] : [];
  });
}

/** The folder holding a revision (for the eval workspace to copy). */
export const revisionDir = (home: string, hash: string): string => join(revisionsDir(home), hash);
