// The team server's operations, one function per wire method, each called with the member behind the device that
// asked (gateway.ts). SENSITIVE: every write checks access.ts first, here in the server; the app's disabled buttons
// are a courtesy. Every shared change writes an AuditEvent and an event (events.ts) so paired Macs sync.
//
// Team evals run here, on the server's own engine (createEngine over `workspace/`): approved team skills are copied
// into `workspace/.agents/skills/`, team suites live in `workspace/.skiller/evals/`, and trials run in the same
// sandbox as on a Mac (slice 5), with the agent the server's operator set up there.
import { randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { parseFrontmatter } from '../core/frontmatter.ts';
import { hashFolder } from '../core/hash.ts';
import { listWorkflows } from '../core/workflow.ts';
import { isNumber, isRecord, isString } from '../lib/guards.ts';
import type { Engine } from '../engine/index.ts';
import type { EvalTarget } from '../engine/types.ts';
import { isYours } from '../engine/records.ts';
import { checkContent, DraftError, latestSuite, readSuite, suiteDigest, suiteIdFor, suiteVersions, writeSuite } from '../engine/evals/suite.ts';
import type { EvalSuite, Member, Proposal, ProposalEvidence, Role, TeamSkill, TeamVersion } from '../engine/model.ts';
import {
  allowEvalsRefusal, auditRefusal, Forbidden, manageRefusal, must, permissions, proposeRefusal, publishesDirectly, reviewRefusal, revokeRefusal, runEvalsRefusal, seesProposal, stopRefusal,
} from './access.ts';
import type { EventLog } from './events.ts';
import { isEvidence, isWireFile, SHARE_LIMITS, SKILL_NAME, TEAM_PROTOCOL, type TeamSnapshot, type WireFile } from './protocol.ts';
import { listDevices, revokeDevice as dropDevice, type DeviceView } from './state.ts';
import { audit, memberOf, readAudit, readRevision, readTeam, revisionDir, updateTeam, writeRevision, type TeamFile } from './store.ts';

/** The team moved on since a proposal was made: Approve is blocked. `from` and `to` are the versions to compare. */
export class Stale extends Error {
  readonly from: number | null;
  readonly to: number;
  constructor(message: string, from: number | null, to: number) { super(message); this.from = from; this.to = to; }
}

export type TeamApiOptions = {
  home: string;
  /** The server's own engine, over `workspace`. */
  engine: Engine;
  workspace: string;
  fixturesDir: string;
  events: EventLog;
  now?: () => Date;
  /** Called after a device is revoked, so the gateway closes its open streams. */
  onRevoke?: (deviceId: string) => void;
};

type Args = Record<string, unknown>;
type TeamMethod = (m: Member, args: Args) => Promise<unknown>;

const arg = (args: Args, key: string): string => {
  const v = args[key];
  if (!isString(v) || !v.trim()) throw new Error(`${key} is needed.`);
  return v.trim();
};
const note = (v: unknown): string => (isString(v) ? v.trim().slice(0, 2000) : '');

export function createTeamApi(o: TeamApiOptions) {
  const { home, engine, workspace, events } = o;
  const now = o.now ?? (() => new Date());

  const team = (): TeamFile => {
    const t = readTeam(home);
    if (!t) throw new Error('This server has no team yet.');
    return t;
  };
  const nameOf = (t: TeamFile, id: string): string => t.members.find((x) => x.id === id)?.name ?? id;
  const live = (t: TeamFile, name: string): TeamSkill | undefined => t.skills.find((s) => s.name === name && !s.retired);
  const record = (m: Member, what: string, target: string): void => { audit(home, { who: m.id, whoName: m.name, what, target }, now()); };

  /** The member behind a device, as the store has them now: a removed member is nobody. */
  const member = (id: string): Member | null => {
    const t = readTeam(home);
    const m = t?.members.find((x) => x.id === id);
    return m ? memberOf(m, listDevices(home).filter((d) => d.member === m.id).map((d) => d.id)) : null;
  };

  // --- The eval workspace: the team's current skills, as the server's engine scans them

  const skillsDir = join(workspace, '.agents/skills');
  const materialize = (): void => {
    const t = team();
    mkdirSync(skillsDir, { recursive: true });
    const wanted = new Map(t.skills.filter((s) => !s.retired).map((s) => [s.name, s.revision]));
    for (const name of readdirSync(skillsDir)) if (!wanted.has(name)) rmSync(join(skillsDir, name), { recursive: true, force: true });
    for (const [name, revision] of wanted) {
      const dir = join(skillsDir, name);
      if (existsSync(dir) && hashFolder(dir).hash === revision) continue;
      rmSync(dir, { recursive: true, force: true });
      cpSync(revisionDir(home, revision), dir, { recursive: true });
    }
    void engine.scan();
  };

  // --- Files on the wire

  /** Decodes and checks a share's files: paths inside the folder, sizes, a SKILL.md naming the skill. */
  const decode = (files: unknown, name: string): { path: string; data: Buffer }[] => {
    if (!Array.isArray(files) || !files.every(isWireFile)) throw new Error('files must be a list of { path, data } with paths inside the skill.');
    if (files.length === 0 || files.length > SHARE_LIMITS.files) throw new Error(`A skill shares 1 to ${SHARE_LIMITS.files} files.`);
    const out = files.map((f: WireFile) => ({ path: f.path, data: Buffer.from(f.data, 'base64') }));
    if (new Set(out.map((f) => f.path)).size !== out.length) throw new Error('A file is listed twice.');
    let total = 0;
    for (const f of out) {
      if (f.data.length > SHARE_LIMITS.fileBytes) throw new Error(`${f.path} is over ${SHARE_LIMITS.fileBytes / 1_000_000} MB.`);
      total += f.data.length;
    }
    if (total > SHARE_LIMITS.totalBytes) throw new Error(`A share is at most ${SHARE_LIMITS.totalBytes / 1_000_000} MB.`);
    const skillMd = out.find((f) => f.path === 'SKILL.md');
    if (!skillMd) throw new Error('A skill needs its SKILL.md.');
    const fm = parseFrontmatter(skillMd.data.toString('utf8'));
    if (fm.name !== name) throw new Error(`SKILL.md names ${fm.name ?? 'nothing'}, not ${name}.`);
    if (!fm.description?.trim()) throw new Error('SKILL.md needs a description.');
    return out;
  };

  const encode = (files: { path: string; data: Buffer }[]): WireFile[] => files.map((f) => ({ path: f.path, data: f.data.toString('base64') }));

  const descriptionOf = (revision: string): string => {
    const md = readRevision(home, revision)?.find((f) => f.path === 'SKILL.md');
    return md ? parseFrontmatter(md.data.toString('utf8')).description ?? '' : '';
  };

  const getProposal = (t: TeamFile, id: unknown): Proposal => {
    const p = isString(id) ? t.proposals.find((x) => x.id === id) : undefined;
    if (!p) throw new Error('No such proposal.');
    return p;
  };

  const newProposal = (t: TeamFile, m: Member, fields: Pick<Proposal, 'kind' | 'target' | 'name' | 'baseVersion' | 'baseRevision' | 'revision' | 'files' | 'suite' | 'note' | 'evidence'>): Proposal => {
    const at = now().toISOString();
    const p: Proposal = {
      id: `p_${randomBytes(6).toString('hex')}`, number: (t.proposals.at(-1)?.number ?? 0) + 1, ...fields,
      author: m.id, authorName: m.name, status: 'open', reviewer: null, reviewerName: null, reviewNote: null, createdAt: at, updatedAt: at, published: null,
    };
    t.proposals.push(p);
    return p;
  };

  /** The approved version of a suite that runs use. */
  const approvedSuite = (id: string): EvalSuite | null => {
    for (const v of suiteVersions(workspace, id).reverse()) {
      const s = readSuite(workspace, id, v);
      if (s?.status === 'approved') return s;
    }
    return null;
  };

  const fixtures = (): Record<string, string> => {
    const out: Record<string, string> = {};
    try {
      for (const e of readdirSync(o.fixturesDir, { withFileTypes: true })) if (e.isDirectory() && existsSync(join(o.fixturesDir, e.name, '.eval'))) out[e.name] = join(o.fixturesDir, e.name);
    } catch { /* no fixtures */ }
    return out;
  };

  /** Server paths in a workflow or run, as paths inside the workspace: the Mac has no use for this machine's folders. */
  const relative = (value: unknown): unknown => {
    if (typeof value === 'string') return value.replaceAll(`${workspace}/`, '');
    if (Array.isArray(value)) return value.map(relative);
    if (isRecord(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, relative(v)]));
    return value;
  };

  const watchRun = (runId: string): void => {
    const timer = setInterval(() => {
      engine.run(runId).then((r) => {
        if (r.status === 'running' || r.status === 'queued' || r.status === 'waiting') return;
        clearInterval(timer);
        events.publish('run', runId);
      }, () => clearInterval(timer));
    }, 500);
    timer.unref();
  };

  /**
   * Publishes an approved proposal inside `updateTeam`: a skill's new version, or a team suite. `m` approved it (or, the
   * owner's own, published it directly). Throws Stale when the team moved on since it was made. Returns what it published.
   */
  const publish = (t2: TeamFile, p: Proposal, m: Member, reviewNote: string | null): string => {
    const at = now().toISOString();
    const approve = (): void => {
      p.status = 'approved'; p.reviewer = m.id; p.reviewerName = m.name; p.reviewNote = reviewNote; p.updatedAt = at;
    };
    if (p.kind === 'eval-suite') {
      const content = p.suite?.content;
      if (!content || !p.suite) throw new Error('This proposal has no suite.');
      for (const [skill, version] of Object.entries(p.suite.bases)) {
        const s = live(t2, skill);
        if (!s) throw new Stale(`${skill} is no longer shared with ${t2.team}.`, version, 0);
        if (s.version !== version) throw new Stale(`${skill} moved on from v${version} to v${s.version} since this suite was proposed. Ask its author to propose it again on v${s.version}.`, version, s.version);
      }
      const id = suiteIdFor({ kind: content.target.kind, title: content.target.title });
      const latest = latestSuite(workspace, id);
      const version = (latest?.version ?? 0) + 1;
      for (const v of suiteVersions(workspace, id)) {
        const other = readSuite(workspace, id, v);
        if (other?.status === 'approved') writeSuite(workspace, { ...other, status: 'retired' });
      }
      const digest = suiteDigest(content);
      if (digest !== p.suite.digest) throw new Error('The suite changed since it was proposed.');
      writeSuite(workspace, {
        ...content, id, version, parent: latest?.version ?? null, status: 'approved', approval: { by: m.name, at, digest }, createdAt: at,
        draftedBy: null, summary: p.note || `Proposed by ${p.authorName}.`,
      });
      approve();
      p.published = version;
      p.target = id;
      return `suite ${id} v${version}`;
    }
    const s = live(t2, p.name);
    if (p.kind === 'share') {
      if (s) throw new Stale(`${p.name} was shared with ${t2.team} since this was proposed (now v${s.version}).`, null, s.version);
    } else if (!s) {
      throw new Error(`${p.name} is no longer shared with ${t2.team}.`);
    } else if (s.version !== p.baseVersion) {
      throw new Stale(`The team version moved on from v${p.baseVersion ?? '?'} to v${s.version} since this was proposed. Ask its author to update it on v${s.version}.`, p.baseVersion, s.version);
    }
    if (!p.revision) throw new Error('This proposal has no files.');
    const kind: TeamVersion['kind'] = p.kind === 'reversal' ? 'reversal' : p.kind === 'share' ? 'share' : 'edit';
    const number = (s?.version ?? 0) + 1;
    const v: TeamVersion = {
      number, revision: p.revision, at, author: p.author, authorName: p.authorName, approvedBy: m.id, approvedByName: m.name, proposal: p.id, kind, note: p.note,
    };
    if (s) {
      s.versions.push(v); s.version = number; s.revision = p.revision; s.description = descriptionOf(p.revision);
    } else {
      t2.skills = t2.skills.filter((x) => x.name !== p.name);
      t2.skills.push({ id: `team:${p.name}`, name: p.name, description: descriptionOf(p.revision), owner: p.author, ownerName: p.authorName, version: 1, revision: p.revision, versions: [v], retired: null });
    }
    approve();
    p.published = number;
    return `${p.name} v${number}`;
  };

  /** After a publish: the server's workspace and every paired Mac follow. */
  const announce = (p: Proposal): void => {
    if (p.kind === 'eval-suite') events.publish('suite', p.target);
    else { materialize(); events.publish('skill', p.target); }
  };

  /** A new proposal: the owner's publishes now (owner-published in the audit log); anyone else's waits for review. */
  const proposeOrPublish = (m: Member, make: (t2: TeamFile) => Proposal, proposed: (p: Proposal) => string): Proposal => {
    const { p, published } = updateTeam(home, (t2) => {
      const p2 = make(t2);
      let out: string | null = null;
      if (publishesDirectly(m)) {
        try {
          out = publish(t2, p2, m, null);
        } catch (error) {
          if (!(error instanceof Stale)) throw error;
          throw new Stale(`${t2.team} is at v${error.to} now and your copy is from v${error.from ?? '?'}: update it to v${error.to} first, then publish your change again.`, error.from, error.to);
        }
      }
      return { p: { ...p2 }, published: out };
    });
    record(m, published === null ? proposed(p) : `published ${published} directly as owner (#${p.number}, ${p.kind === 'eval-suite' ? 'team suite' : p.kind})`, p.target);
    if (published !== null) announce(p);
    events.publish('proposal', p.id);
    return p;
  };

  const methods: Record<string, TeamMethod> = {
    hello: async (m) => ({ team: team().team, me: { id: m.id, name: m.name, role: m.role }, protocol: TEAM_PROTOCOL }),

    snapshot: async (m): Promise<Omit<TeamSnapshot, 'server' | 'protocol'>> => {
      const t = team();
      const runs = await engine.evals();
      return {
        me: { id: m.id, name: m.name, role: m.role },
        members: t.members.map((x) => ({ id: x.id, name: x.name, role: x.role, devices: listDevices(home).filter((d) => d.member === x.id).length })),
        skills: t.skills.filter((s) => !s.retired),
        proposals: t.proposals.filter((p) => seesProposal(m, p)),
        settings: t.settings,
        can: permissions(m, t.team, t.settings),
        evals: { ...runs, suites: runs.suites.map((s) => ({ ...s, where: `${t.team}, sandboxed` })) },
        runsBy: Object.fromEntries(Object.entries(t.runs).map(([run, who]) => [run, nameOf(t, who)])),
      };
    },

    /** One revision's files: a published version (anyone), or a proposal's (its reviewers and author). */
    revisionFiles: async (m, args) => {
      const revision = arg(args, 'revision');
      const t = team();
      const published = t.skills.some((s) => (!s.retired || m.role !== 'member') && s.versions.some((v) => v.revision === revision));
      const proposed = t.proposals.some((p) => p.revision === revision && seesProposal(m, p));
      const files = published || proposed ? readRevision(home, revision) : null;
      if (!files) throw new Error('No such revision.');
      return { revision, files: encode(files) };
    },

    /** Share a private skill (kind share) or suggest a change to a team skill (kind edit). */
    propose: async (m, args) => {
      const t = team();
      must(proposeRefusal(m, t.team));
      const name = arg(args, 'name');
      if (!SKILL_NAME.test(name)) throw new Error(`"${name}" is not a skill name.`);
      const kind = args.kind === 'share' || args.kind === 'edit' ? args.kind : null;
      if (!kind) throw new Error('kind is share or edit.');
      const evidence: ProposalEvidence | null = args.evidence === undefined || args.evidence === null ? null : isEvidence(args.evidence) ? args.evidence : null;
      const files = decode(args.files, name);
      return proposeOrPublish(m, (t2) => {
        const current = live(t2, name);
        let baseVersion: number | null = null;
        let baseRevision: string | null = null;
        if (kind === 'share') {
          if (current) throw new Error(`${t2.team} already has ${name}. Suggest a change to it instead.`);
          if (t2.proposals.some((x) => x.kind === 'share' && x.name === name && (x.status === 'open' || x.status === 'changes-requested'))) throw new Error(`Someone already proposed sharing ${name}.`);
        } else {
          if (!current) throw new Error(`${t2.team} has no skill named ${name}.`);
          const base = isNumber(args.baseVersion) ? current.versions.find((v) => v.number === args.baseVersion) : undefined;
          if (!base) throw new Error(`baseVersion must be a version of ${name}.`);
          baseVersion = base.number;
          baseRevision = base.revision;
        }
        const revision = writeRevision(home, files);
        if (revision === baseRevision) throw new Error('Nothing changed from the team version.');
        return newProposal(t2, m, {
          kind, target: `team:${name}`, name, baseVersion, baseRevision, revision, files: files.map((f) => ({ path: f.path, size: f.data.length })),
          suite: null, note: note(args.note), evidence,
        });
      }, (p) => (kind === 'share' ? `proposed sharing ${name} (${p.files.length} ${p.files.length === 1 ? 'file' : 'files'})` : `suggested a change to ${name} on v${p.baseVersion}`));
    },

    /** Undo: a reversal of the current version back to the one before it, reviewed like any proposal (the owner's publishes). */
    proposeReversal: async (m, args) => {
      const t = team();
      must(proposeRefusal(m, t.team));
      const name = arg(args, 'name');
      return proposeOrPublish(m, (t2) => {
        const s = live(t2, name);
        if (!s) throw new Error(`${t2.team} has no skill named ${name}.`);
        const previous = s.versions.at(-2);
        if (!previous) throw new Error(`${name} has one version: there is nothing to go back to.`);
        if (t2.proposals.some((x) => x.kind === 'reversal' && x.name === name && x.baseVersion === s.version && x.status === 'open')) throw new Error(`A reversal of ${name} v${s.version} is already waiting.`);
        const files = readRevision(home, previous.revision) ?? [];
        return newProposal(t2, m, {
          kind: 'reversal', target: s.id, name, baseVersion: s.version, baseRevision: s.revision, revision: previous.revision,
          files: files.map((f) => ({ path: f.path, size: f.data.length })), suite: null,
          note: note(args.note) || `Undo v${s.version}: back to the content of v${previous.number}.`, evidence: null,
        });
      }, (p) => `proposed undoing ${name} v${p.baseVersion}`);
    },

    /** The author's new files after Request changes (or while it waits), on a base they choose. */
    resubmit: async (m, args) => proposeOrPublish(m, (t2) => {
      const p2 = getProposal(t2, args.proposal);
      if (p2.author !== m.id) throw new Forbidden('Only its author changes a proposal.');
      must(proposeRefusal(m, t2.team));
      if (p2.status !== 'open' && p2.status !== 'changes-requested') throw new Error(`This proposal is ${p2.status}.`);
      if (p2.kind !== 'share' && p2.kind !== 'edit') throw new Error('Only a share or a suggestion is resubmitted with new files.');
      const files = decode(args.files, p2.name);
      if (p2.kind === 'edit') {
        const s = live(t2, p2.name);
        const base = s && isNumber(args.baseVersion) ? s.versions.find((v) => v.number === args.baseVersion) : undefined;
        if (!base) throw new Error(`baseVersion must be a version of ${p2.name}.`);
        p2.baseVersion = base.number;
        p2.baseRevision = base.revision;
      }
      p2.revision = writeRevision(home, files);
      p2.files = files.map((f) => ({ path: f.path, size: f.data.length }));
      if (isString(args.note)) p2.note = note(args.note);
      p2.status = 'open';
      p2.updatedAt = now().toISOString();
      return p2;
    }, (p) => `resubmitted proposal #${p.number} (${p.name})`),

    /** Approve, reject or request changes. Never the author's own; Approve is blocked when the team moved on. */
    review: async (m, args) => {
      const action = args.action === 'approve' || args.action === 'reject' || args.action === 'request-changes' ? args.action : null;
      if (!action) throw new Error('action is approve, reject or request-changes.');
      const result = updateTeam(home, (t2) => {
        const p = getProposal(t2, args.proposal);
        must(reviewRefusal(m, t2.team, p));
        if (action === 'approve') { const published = publish(t2, p, m, note(args.note) || null); return { p: { ...p }, published }; }
        p.status = action === 'reject' ? 'rejected' : 'changes-requested'; p.reviewer = m.id; p.reviewerName = m.name; p.reviewNote = note(args.note) || null; p.updatedAt = now().toISOString();
        return { p: { ...p }, published: null as string | null };
      });
      const p = result.p;
      record(m, action === 'approve' ? `approved #${p.number} by ${p.authorName}: published ${result.published ?? ''}` : `${action === 'reject' ? 'rejected' : 'requested changes on'} #${p.number} (${p.name}) by ${p.authorName}`, p.target);
      if (action === 'approve') announce(p);
      events.publish('proposal', p.id);
      return p;
    },

    /** Proposes a team suite from a Mac's suite: its target skills must be team skills; their team revisions are bound. */
    proposeSuite: async (m, args) => {
      const t = team();
      must(proposeRefusal(m, t.team));
      const content = isRecord(args.content) ? args.content : null;
      const target = content && isRecord(content.target) ? content.target : null;
      if (!content || !target || (target.kind !== 'skill' && target.kind !== 'workflow') || !isString(target.id) || !isString(target.title) || !isRecord(target.revisions)) {
        throw new Error('content must be a suite with its target.');
      }
      const kind = target.kind;
      const id = target.id;
      const title = target.title;
      const revisions: Record<string, string> = {};
      const bases: Record<string, number> = {};
      for (const skill of Object.keys(target.revisions)) {
        const s = live(t, skill);
        if (!s) throw new Error(`${skill} isn't shared with ${t.team}: share it before proposing a team suite that installs it.`);
        revisions[skill] = s.revision;
        bases[skill] = s.version;
      }
      let checked;
      try {
        checked = checkContent(content, { target: { kind, id, title, revisions }, fixtures: fixtures() });
      } catch (error) { throw new Error(error instanceof DraftError ? `That suite doesn't hold here: ${error.message}` : String(error)); }
      return proposeOrPublish(m, (t2) => newProposal(t2, m, {
        kind: 'eval-suite', target: suiteIdFor({ kind, title }), name: title,
        baseVersion: null, baseRevision: null, revision: null, files: [], suite: { content: checked, digest: suiteDigest(checked), bases }, note: note(args.note), evidence: null,
      }), (p) => `proposed a team suite for ${p.name} (${checked.tasks.length} tasks)`);
    },

    stopSharing: async (m, args) => {
      const name = arg(args, 'name');
      updateTeam(home, (t2) => {
        const s = live(t2, name);
        if (!s) throw new Error(`${t2.team} has no skill named ${name}.`);
        must(stopRefusal(m, t2.team, s.owner));
        s.retired = now().toISOString();
      });
      materialize();
      record(m, `stopped sharing ${name}`, `team:${name}`);
      events.publish('skill', `team:${name}`);
      return { stopped: name };
    },

    setRole: async (m, args) => {
      const id = arg(args, 'member');
      const role = args.role === 'admin' || args.role === 'member' ? args.role : null;
      const changed = updateTeam(home, (t2) => {
        const target = t2.members.find((x) => x.id === id);
        if (!target) throw new Error(`No member ${id}.`);
        must(manageRefusal(m, t2.team, memberOf(target, []), isString(args.role) ? args.role : undefined));
        if (!role) throw new Error('role is admin or member.');
        target.role = role satisfies Role;
        return { id: target.id, name: target.name, role };
      });
      record(m, `made ${changed.name} ${changed.role === 'admin' ? 'an admin' : 'a member'}`, `member:${changed.id}`);
      events.publish('members', changed.id);
      return changed;
    },

    setEvalAccess: async (m, args) => {
      const id = arg(args, 'member');
      const allowed = args.allowed === true;
      const settings = updateTeam(home, (t2) => {
        must(allowEvalsRefusal(m, t2.team, t2.settings));
        const target = t2.members.find((x) => x.id === id);
        if (!target) throw new Error(`No member ${id}.`);
        const others = t2.settings.evalRunners.filter((x) => x !== id);
        t2.settings.evalRunners = allowed ? [...others, id] : others;
        return { ...t2.settings, name: target.name };
      });
      record(m, `${allowed ? 'allowed' : 'stopped allowing'} ${settings.name} to run team deep checks`, `member:${id}`);
      events.publish('settings', id);
      return { agentKind: settings.agentKind, agentLabel: settings.agentLabel, evalRunners: settings.evalRunners };
    },

    devices: async (m) => {
      const t = team();
      const all = listDevices(home).filter((d) => m.role === 'owner' || d.member === m.id);
      return all.map((d) => ({ ...d, memberName: nameOf(t, d.member) }));
    },

    revokeDevice: async (m, args) => {
      const id = arg(args, 'device');
      const t = team();
      const device: DeviceView | undefined = listDevices(home).find((d) => d.id === id);
      if (!device) throw new Error(`No device ${id}.`);
      must(revokeRefusal(m, t.team, device.member));
      dropDevice(home, id);
      o.onRevoke?.(id);
      record(m, `revoked ${nameOf(t, device.member)}'s device ${device.name}`, `device:${id}`);
      events.publish('members', device.member);
      return { revoked: id };
    },

    audit: async (m) => {
      must(auditRefusal(m, team().team));
      return readAudit(home);
    },

    /** Runs a team eval here, on the server's agent (decision 2 says who may). */
    runEval: async (m, args) => {
      const t = team();
      must(runEvalsRefusal(m, t.team, t.settings));
      const id = arg(args, 'suite');
      const suite = approvedSuite(id);
      if (!suite) throw new Error(`${t.team} has no approved suite ${id}.`);
      materialize();
      const view = await engine.startRun({ suiteId: id, version: suite.version, scope: args.scope === 'all' ? 'all' : 'one' });
      updateTeam(home, (t2) => { t2.runs[view.manifest.id] = m.id; });
      record(m, `ran team eval ${suite.target.title} v${suite.version} (run #${view.manifest.number})`, `run:${view.manifest.id}`);
      events.publish('run', view.manifest.id);
      watchRun(view.manifest.id);
      return relative(view);
    },

    run: async (_m, args) => relative(await engine.run(arg(args, 'run'))),
    trial: async (_m, args) => {
      if (!isNumber(args.attempt)) throw new Error('attempt is needed.');
      return relative(await engine.trial({ runId: arg(args, 'run'), task: arg(args, 'task'), attempt: args.attempt }));
    },
    scores: async (_m, args) => {
      const t = isRecord(args.target) ? args.target : {};
      const kind = t.kind === 'skill' || t.kind === 'workflow' ? t.kind : null;
      if (!kind || !isString(t.id)) throw new Error('target is a skill or a workflow.');
      return relative(await engine.scores({ kind, id: t.id } satisfies EvalTarget));
    },
    // Every shared skill and its playbooks, to read and score. A workflow someone built stays on their Mac: never served.
    workflows: async () => {
      const scan = await engine.scan();
      return relative(listWorkflows(scan, scan.skills.filter(isYours).map((s) => s.name)));
    },
    workflow: async (_m, args) => {
      const entry = arg(args, 'entry');
      if (entry.startsWith('built:')) throw new Error('The team server serves workflows from shared skills only.');
      return relative(await engine.workflow(entry));
    },
  };

  materialize();
  return { methods, member, materialize };
}

export type TeamApi = ReturnType<typeof createTeamApi>;
