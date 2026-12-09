// Who may do what on the team (plan section 7, decisions 1 and 2). SENSITIVE: every write on the team server asks
// here first, in the server, whatever the app shows; the app shows the same reasons, from the same functions, through
// the snapshot's `can`.
//
//   Owner   whoever created the team. Manages access: makes people admins, and back.
//   Admin   shares skills, suggests changes, reviews other people's proposals, proposes team suites.
//   Member  reads team skills, workflows and scores, and gets a copy onto their own Mac. No write to the team.
//
// The owner manages the team: their share, suggestion, reversal and team suite publish directly (the audit log says
// owner-published; an Undo still reverses it). An admin's is a proposal that the owner or another admin approves: the
// author never approves their own. Team evals run on the server: with a subscription agent only the owner runs them (nobody else
// uses the owner's subscription); with an API key, the owner and admins do, and they may allow other people. A server
// whose agent kind isn't set is treated as a subscription.
import type { Member, Proposal, TeamEvalSettings, TeamPermissions } from '../engine/model.ts';

/** Refused: the reason is said to the person as is. */
export class Forbidden extends Error {}

const writer = (m: Member): boolean => m.role === 'owner' || m.role === 'admin';

const READ_ONLY = (team: string): string => `Members of ${team} read team skills and get a copy; sharing, suggesting and reviewing are for its owner and admins.`;

/** Sharing a private skill, suggesting a change, proposing a reversal or a team suite. */
export function proposeRefusal(m: Member, team: string): string | null {
  return writer(m) ? null : READ_ONLY(team);
}

/** The owner's own share, suggestion, reversal or team suite publishes without a review (the maintainer's decision 1, docs/product/plan.md section 7). */
export const publishesDirectly = (m: Member): boolean => m.role === 'owner';

/** Approving, rejecting or requesting changes on a proposal. */
export function reviewRefusal(m: Member, team: string, p?: Proposal): string | null {
  if (!writer(m)) return READ_ONLY(team);
  if (p && p.author === m.id) return 'You wrote this proposal: another owner or admin reviews it.';
  if (p && p.status !== 'open') return `This proposal is ${p.status === 'changes-requested' ? 'waiting for its author to change it' : p.status}.`;
  return null;
}

/** Changing someone's role. Only the owner, never their own role, and never a second owner. */
export function manageRefusal(m: Member, team: string, target?: Member, role?: string): string | null {
  if (m.role !== 'owner') return `Only the owner of ${team} manages who is an admin.`;
  if (target && target.id === m.id) return 'The owner stays the owner.';
  if (target?.role === 'owner' || role === 'owner') return `${team} has one owner.`;
  return null;
}

/** Stopping sharing a team skill: whoever shared it, or the owner. */
export function stopRefusal(m: Member, team: string, skillOwner: string): string | null {
  return m.id === skillOwner || m.role === 'owner' ? null : `Only whoever shared it, or the owner of ${team}, stops sharing it.`;
}

const kindWords = (s: TeamEvalSettings): string =>
  s.agentKind === 'api-key' ? `an API key${s.agentLabel ? ` (${s.agentLabel})` : ''}` : `a subscription login${s.agentLabel ? ` (${s.agentLabel})` : ''}`;

/** Running a team eval on the server (decision 2). */
export function runEvalsRefusal(m: Member, team: string, s: TeamEvalSettings): string | null {
  if (m.role === 'owner') return null;
  if (s.agentKind !== 'api-key') {
    const unset = s.agentKind === null ? ' (its kind isn\'t set, so Skiller treats it as one)' : '';
    return `${team}'s agent runs on ${kindWords({ ...s, agentKind: 'subscription' })}${unset}: only the owner runs team deep checks, so nobody else uses the owner's subscription.`;
  }
  if (m.role === 'admin' || s.evalRunners.includes(m.id)) return null;
  return `${team}'s agent runs on ${kindWords(s)}: the owner and admins run team deep checks, and may allow you. Ask one of them.`;
}

/** Allowing or disallowing someone to run team deep checks: the owner or an admin, and only with an API-key agent. */
export function allowEvalsRefusal(m: Member, team: string, s: TeamEvalSettings): string | null {
  if (!writer(m)) return `Only the owner and admins of ${team} decide who runs team deep checks.`;
  if (s.agentKind !== 'api-key') return `${team}'s agent runs on ${kindWords({ ...s, agentKind: 'subscription' })}: only the owner runs team deep checks, so nobody else can be allowed. An API-key agent can be shared.`;
  return null;
}

/** Revoking a device: your own, or any as the owner. */
export function revokeRefusal(m: Member, team: string, deviceMember: string): string | null {
  return deviceMember === m.id || m.role === 'owner' ? null : `Only the owner of ${team} revokes someone else's device.`;
}

/** Reading the audit log: the owner and admins. */
export function auditRefusal(m: Member, team: string): string | null {
  return writer(m) ? null : `The audit log of ${team} is for its owner and admins.`;
}

/** Whether `m` may read a proposal: reviewers (owner, admins) and its author. Members see none. */
export const seesProposal = (m: Member, p: Proposal): boolean => writer(m) || p.author === m.id;

/** The snapshot's `can`: the same answers as above, for the app to show. */
export function permissions(m: Member, team: string, s: TeamEvalSettings): TeamPermissions {
  return {
    share: proposeRefusal(m, team),
    review: reviewRefusal(m, team),
    manage: manageRefusal(m, team),
    runEvals: runEvalsRefusal(m, team, s),
    allowEvals: allowEvalsRefusal(m, team, s),
  };
}

/** Throws Forbidden with the reason when `refusal` is one. */
export function must(refusal: string | null): void {
  if (refusal !== null) throw new Forbidden(refusal);
}
