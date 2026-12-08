// The team server's wire contract: what the gateway and the Mac send each other. Versioned: a Mac sends the protocol
// it speaks on every request (`x-skiller-protocol`), and a server outside [MIN_PROTOCOL, TEAM_PROTOCOL] answers 426
// with which side to update, so the person reads the fix, never a parse error. Types and pure checks only: the
// server (gateway.ts, team-api.ts) and the Mac (src/engine/team/) both import it.
import { isNumber, isRecord, isString } from '../lib/guards.ts';
import type { Proposal, ProposalEvidence, Role, TeamEvalSettings, TeamMemberView, TeamPermissions, TeamSkill } from '../engine/model.ts';
import type { EvalsView } from '../engine/types.ts';

/** The protocol this code speaks. A change to a method's shape bumps it. */
export const TEAM_PROTOCOL = 1;
/** The oldest protocol this server still serves. */
export const MIN_PROTOCOL = 1;
export const PROTOCOL_HEADER = 'x-skiller-protocol';

/** One file of a skill on the wire: its path inside the skill folder, and its bytes in base64. */
export type WireFile = { path: string; data: string };

/** Everything one member may read, in one answer. A member never receives a proposal or a private record. */
export type TeamSnapshot = {
  server: { id: string; team: string };
  protocol: number;
  me: { id: string; name: string; role: Role };
  members: TeamMemberView[];
  skills: TeamSkill[];
  proposals: Proposal[];
  settings: TeamEvalSettings;
  can: TeamPermissions;
  /** The server's suites and runs (team evals): everyone reads them. */
  evals: EvalsView;
  /** Who started each run. */
  runsBy: Record<string, string>;
};

/** `GET /.well-known/skiller`: who answers. No secret, no auth. */
export type ServerHello = { skiller: true; id: string; team: string; protocol: number; minProtocol: number };

export const isHello = (v: unknown): v is ServerHello =>
  isRecord(v) && v.skiller === true && isString(v.id) && isString(v.team) && isNumber(v.protocol) && isNumber(v.minProtocol);

/**
 * Why a Mac at protocol `client` and a server at [min, server] can't work together, in words with the fix, or null
 * when they can.
 */
export function protocolMismatch(team: string, client: number, server: number, min: number): string | null {
  if (client > server) return `${team} runs an older Skiller server (team protocol ${server}; this app speaks ${client}). Update Skiller on the server and restart skiller server.`;
  if (client < min) return `${team} runs a newer Skiller server (team protocol ${server}, at least ${min}; this app speaks ${client}). Update this app.`;
  return null;
}

/** A skill name as agents and Skiller take it: lowercase letters, digits and dashes. */
export const SKILL_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** The limits on what one share or suggestion may carry. */
export const SHARE_LIMITS = { files: 200, fileBytes: 1_000_000, totalBytes: 5_000_000, depth: 8 } as const;

const hasControl = (text: string): boolean => {
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) < 0x20) return true;
  return false;
};

/** A relative path inside a skill folder that is safe to write anywhere: no `..`, no absolute path, no hidden tricks. */
export function safeRelPath(path: unknown): path is string {
  if (!isString(path) || path.length === 0 || path.length > 300) return false;
  if (path.startsWith('/') || path.includes('\\') || path.includes('\0') || /^[a-zA-Z]:/.test(path)) return false;
  const parts = path.split('/');
  if (parts.length > SHARE_LIMITS.depth) return false;
  return parts.every((p) => p.length > 0 && p !== '.' && p !== '..' && !hasControl(p));
}

export const isWireFile = (v: unknown): v is WireFile => isRecord(v) && safeRelPath(v.path) && isString(v.data);

const isCount = (v: unknown): v is { passed: number; ran: number; rubric: number | null } =>
  isRecord(v) && isNumber(v.passed) && isNumber(v.ran) && (v.rubric === null || isNumber(v.rubric));

export const isEvidence = (v: unknown): v is ProposalEvidence =>
  isRecord(v) && isString(v.suite) && isNumber(v.version) && isNumber(v.run) && isString(v.cohort) && isCount(v.after)
  && (v.before === null || isCount(v.before)) && typeof v.comparable === 'boolean' && (v.reason === null || isString(v.reason));
