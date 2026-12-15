// The team, from this Mac (plan section 3e): Connect (pairing), the cached team view, Share, Suggest change, the
// Inbox's review, Get a copy and updates, and team evals on the server. Under `<home>/.skiller/team/`:
//
//   server.json          the paired server: address, its pinned certificate, this device's id, who you are (no secret)
//   token                this device's key (mode 600); never in a log, an error or a view
//   cache.json           the last snapshot and when it was taken: the team reads offline ("synced 14m ago")
//   revisions/<sha256>/  team revisions fetched for a diff or a copy, each checked against its hash
//
// Nothing local is uploaded on connect. Share sends exactly the files its preview listed. A team skill reaches your
// agents only through a plan you preview and apply here; the server never writes to this Mac.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { hostname, userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { hashEntries, hashFolder } from '../../core/hash.ts';
import type { ScanResult, Workflow, WorkflowEntry } from '../../core/types.ts';
import { isNumber, isRecord, isString, readJsonOrNull } from '../../lib/guards.ts';
import { isWireFile, safeRelPath, TEAM_PROTOCOL, type TeamSnapshot } from '../../server/protocol.ts';
import { latestSuite, readSuite, suiteIds, suiteLines, suiteVersions } from '../evals/suite.ts';
import type { EvalSuite, Proposal, ProposalEvidence, Provenance, Role, SkillRecord } from '../model.ts';
import { isYourCopy } from '../records.ts';
import { readLock, skillerDir, writeJsonAtomic, writeLock } from '../store.ts';
import type {
  AuditEvent, EvalsView, EvalTarget, InboxItem, NeedRow, Plan, ProposalView, RunView, ScoreView, SharePreview, SuggestPreview, TeamDevice, TeamPairOutcome,
  TeamProbe, TeamSkillRow, TeamStatus, TeamView, TrialView, UpdatePreview,
} from '../types.ts';
import {
  NotPaired, parseAddress, probeServer, Refused, sendCode, StaleBase, teamClient, Unreachable, VersionMismatch, type Pin, type Probe, type TeamClient,
} from './client.ts';
import { diffFiles, manifest, readSkillFiles, type SkillFile } from './files.ts';
import { HERE, Here } from '../../lib/platform.ts';

type Paired = {
  id: string;
  team: string;
  address: string;
  host: string;
  port: number;
  cert: string;
  fingerprint: string;
  deviceId: string;
  member: { id: string; name: string; role: Role };
  protocol: number;
  pairedAt: string;
};

const isPaired = (v: unknown): v is Paired =>
  isRecord(v) && isString(v.id) && isString(v.team) && isString(v.address) && isString(v.host) && isNumber(v.port) && isString(v.cert) && isString(v.fingerprint)
  && isString(v.deviceId) && isRecord(v.member) && isString(v.member.id) && isString(v.member.name) && isString(v.member.role) && isString(v.pairedAt);

type Cache = { syncedAt: string; snapshot: TeamSnapshot };
const isCache = (v: unknown): v is Cache => isRecord(v) && isString(v.syncedAt) && isRecord(v.snapshot) && Array.isArray(v.snapshot.skills) && isRecord(v.snapshot.me);

export type TeamContext = {
  home: string;
  scan: () => ScanResult;
  /** The lifecycle's team plans (Get a copy, Apply, Keep as a private fork). */
  plans: {
    planTeamCopy(input: { name: string; from: string; provenance: Provenance; team: string }): Plan;
    planTeamApply(input: { name: string; from: string; provenance: Provenance; team: string; edits: boolean }): Plan;
    planFork(input: { name: string; team: string }): Plan;
  };
  /** A local run, for a suggestion's eval evidence. */
  run(runId: string): Promise<RunView>;
  /** Your local suites and runs. */
  evals(): Promise<EvalsView>;
  now?: () => Date;
  /** Tests: the protocol this app speaks, to prove the mismatch message. */
  protocol?: number;
};

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const ago = (iso: string, now: Date): string => {
  const m = Math.max(0, Math.round((now.getTime() - Date.parse(iso)) / 60_000));
  return m < 1 ? 'just now' : m < 60 ? `${m}m ago` : m < 60 * 24 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`;
};

export function createTeam(ctx: TeamContext) {
  const { home } = ctx;
  const now = ctx.now ?? (() => new Date());
  const protocol = ctx.protocol ?? TEAM_PROTOCOL;
  const dir = join(skillerDir(home), 'team');
  const serverPath = join(dir, 'server.json');
  const tokenPath = join(dir, 'token');
  const cachePath = join(dir, 'cache.json');
  const revisionsDir = join(dir, 'revisions');
  const probes = new Map<string, { probe: Probe; code: string; until: number }>();
  const verifiedRevisions = new Set<string>();
  let cachedClient: { key: string; client: TeamClient } | null = null;
  let live: { state: 'up' | 'offline' | 'mismatch' | 'connecting' | 'not-paired'; error: string | null } = { state: 'connecting', error: null };
  let follower: { stop: () => void } | null = null;
  let onChange: (() => void) | null = null;

  // --- What this Mac keeps

  const paired = (): Paired | null => readJsonOrNull(serverPath, isPaired);
  const token = (): string | null => { try { return readFileSync(tokenPath, 'utf8').trim() || null; } catch { return null; } };
  const cache = (): Cache | null => readJsonOrNull(cachePath, isCache);
  const pin = (p: Paired): Pin => ({ cert: p.cert, fingerprint: p.fingerprint });

  const clientFor = (p: Paired): TeamClient => {
    const t = token();
    if (!t) throw new NotPaired(`${Here} has no key for ${p.team}. Pair again.`);
    const key = `${p.host}:${p.port}:${p.fingerprint}:${t}:${protocol}`;
    if (cachedClient && cachedClient.key === key) return cachedClient.client;
    cachedClient?.client.close();
    const client = teamClient({ endpoint: { host: p.host, port: p.port }, pin: pin(p), token: t, team: p.team, protocol });
    cachedClient = { key, client };
    return client;
  };

  const status = (): TeamStatus => {
    const p = paired();
    if (!p) return { state: 'unpaired' };
    const c = cache();
    return { state: live.state, team: p.team, address: p.address, member: c?.snapshot.me ?? p.member, syncedAt: c?.syncedAt ?? null, error: live.error };
  };

  const setLive = (state: typeof live.state, error: string | null = null): void => {
    // A version mismatch stays the reason until the server answers again: a dropped stream while it lasts says nothing new.
    if (state === 'offline' && live.state === 'mismatch') return;
    const changed = live.state !== state || live.error !== error;
    live = { state, error };
    if (changed) onChange?.();
  };

  /** Why team actions are off now, in words, or null when they can go. */
  const offlineReason = (): string | null => {
    const p = paired();
    if (!p) return 'Not connected to a team. Connect in Settings › Team.';
    if (live.state === 'not-paired') return live.error ?? `${Here} isn't paired with ${p.team} any more. Pair again.`;
    if (live.state === 'mismatch') return `${live.error ?? 'The app and the server need the same Skiller version.'} Team actions wait until both match.`;
    if (live.state === 'offline') {
      const c = cache();
      return `${p.team} is offline${c ? ` (synced ${ago(c.syncedAt, now())})` : ''}: team actions wait until it's back. ${live.error ?? ''}`.trim();
    }
    return null;
  };

  /** One call to the server. Tracks whether it is up; a refusal keeps the server's own words. */
  const call = async (method: string, args: Record<string, unknown> = {}, timeoutMs?: number): Promise<unknown> => {
    const p = paired();
    if (!p) throw new Error('Not connected to a team. Connect in Settings › Team.');
    try {
      const value = await clientFor(p).call(method, args, timeoutMs);
      setLive('up');
      return value;
    } catch (error) {
      if (error instanceof Unreachable) {
        setLive('offline', error.message);
        throw new Error(offlineReason() ?? error.message);
      }
      if (error instanceof NotPaired) setLive('not-paired', error.message);
      if (error instanceof VersionMismatch) setLive('mismatch', error.message);
      throw error;
    }
  };

  /** Reads the team again: the snapshot, and the current revision of every team skill (so diffs work offline). */
  const sync = async (timeoutMs?: number): Promise<{ cache: Cache; hashes: Map<string, string> }> => {
    const p = paired();
    if (!p) throw new Error('Not connected to a team.');
    const value = await call('snapshot', {}, timeoutMs);
    if (!isRecord(value) || !Array.isArray(value.skills) || !isRecord(value.me)) throw new Error(`${p.team} sent a snapshot Skiller can't read.`);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the server's own snapshot shape, checked above for what the views read first
    const snapshot = { ...(value as Omit<TeamSnapshot, 'server' | 'protocol'>), server: { id: p.id, team: p.team }, protocol } as TeamSnapshot;
    const next: Cache = { syncedAt: now().toISOString(), snapshot };
    writeJsonAtomic(cachePath, next);
    const hashes = settle(snapshot);
    for (const s of snapshot.skills) await revisionDir(s.revision).catch(() => null);
    return { cache: next, hashes };
  };

  /**
   * A copy whose files are exactly a team version reads as that version. Your own change, once the team publishes it
   * (the owner's directly, an admin's when approved, a resubmission), is the current version here, not local edits;
   * a copy identical to a newer version (an Undo back to its files) needs no update. Copies with other edits stay put.
   */
  const settle = (snap: TeamSnapshot): Map<string, string> => {
    const lock = readLock(home);
    const hashes = new Map<string, string>();
    let moved = false;
    for (const s of snap.skills) {
      const entry = lock[s.name];
      if (entry?.provenance.kind !== 'team' || entry.provenance.team !== snap.server.team || !existsSync(entry.source)) continue;
      const hash = hashFolder(entry.source).hash;
      hashes.set(entry.source, hash);
      const version = Math.max(0, ...s.versions.filter((v) => v.revision === hash).map((v) => v.number));
      if (version === 0 || (version === entry.provenance.version && hash === entry.provenance.revision)) continue;
      lock[s.name] = { ...entry, provenance: { ...entry.provenance, version, revision: hash } };
      moved = true;
    }
    if (moved) writeLock(home, lock);
    return hashes;
  };

  // --- Revisions, fetched and checked against their hash

  /** The folder holding a revision's files here, fetched first when missing. A revision that doesn't match its hash is refused. */
  const revisionDir = async (revision: string): Promise<string> => {
    if (!/^[0-9a-f]{64}$/.test(revision)) throw new Error('Not a revision.');
    const target = join(revisionsDir, revision);
    if (verifiedRevisions.has(revision) && existsSync(target)) return target;
    if (existsSync(target) && hashFolder(target).hash === revision) {
      verifiedRevisions.add(revision);
      return target;
    }
    const value = await call('revisionFiles', { revision });
    const files = isRecord(value) && Array.isArray(value.files) ? value.files : [];
    if (!files.every(isWireFile)) throw new Error('The server sent files Skiller can\'t take.');
    const decoded = files.map((f) => ({ path: f.path, data: Buffer.from(f.data, 'base64') }));
    if (hashEntries(decoded) !== revision) throw new Error('The files the server sent don\'t match their revision. Nothing was kept.');
    const tmp = join(revisionsDir, `.tmp-${randomBytes(6).toString('hex')}`);
    for (const f of decoded) {
      if (!safeRelPath(f.path)) throw new Error(`Not a path inside a skill: ${JSON.stringify(f.path)}`);
      mkdirSync(dirname(join(tmp, f.path)), { recursive: true });
      writeFileSync(join(tmp, f.path), f.data);
    }
    rmSync(target, { recursive: true, force: true });
    renameSync(tmp, target);
    verifiedRevisions.add(revision);
    return target;
  };
  const revisionFiles = async (revision: string | null): Promise<SkillFile[]> => (revision ? readSkillFiles(await revisionDir(revision)).files : []);

  // --- Your copies

  /** The copy your agents load for `name`, if you have one: Skiller's source, else your first copy. */
  const localDir = (name: string): string | null => {
    const entry = readLock(home)[name];
    if (entry && existsSync(entry.source)) return entry.source;
    const skill = ctx.scan().skills.find((s) => s.name === name);
    return skill?.copies.find(isYourCopy)?.realPath ?? null;
  };

  const snapshotOrThrow = (): TeamSnapshot => {
    const c = cache();
    if (!c) throw new Error('No copy of the team yet. Connect, or wait for it to sync.');
    return c.snapshot;
  };

  const rows = (snap: TeamSnapshot, knownHashes?: Map<string, string>): TeamSkillRow[] => {
    const lock = readLock(home);
    let yourCopyByName: Map<string, { realPath: string; hash: string }> | undefined;
    const scanCopies = (): Map<string, { realPath: string; hash: string }> => {
      if (!yourCopyByName) {
        yourCopyByName = new Map();
        for (const skill of ctx.scan().skills) {
          if (yourCopyByName.has(skill.name)) continue;
          const copy = skill.copies.find(isYourCopy);
          if (copy) yourCopyByName.set(skill.name, { realPath: copy.realPath, hash: copy.hash });
        }
      }
      return yourCopyByName;
    };
    const hashOf = (dir: string): string => {
      const known = knownHashes?.get(dir);
      if (known !== undefined) return known;
      return hashFolder(dir).hash;
    };
    return snap.skills.map((s): TeamSkillRow => {
      const entry = lock[s.name];
      const sharedByYou = s.owner === snap.me.id;
      if (entry?.provenance.kind === 'team' && entry.provenance.team === snap.server.team) {
        const version = entry.provenance.version ?? 0;
        const edits = existsSync(entry.source) ? hashOf(entry.source) !== entry.provenance.revision : false;
        return { ...s, sharedByYou, local: { state: s.version > version ? 'update' : 'installed', version, edits } };
      }
      const fromLock = entry && existsSync(entry.source) ? entry.source : null;
      const copy = fromLock ? undefined : scanCopies().get(s.name);
      const here = fromLock ?? copy?.realPath ?? null;
      if (here) {
        const same = copy ? copy.hash === s.revision : hashOf(here) === s.revision;
        return { ...s, sharedByYou, local: { state: 'yours', same, forked: entry?.provenance.kind === 'local' && entry.provenance.forkOf === snap.server.team } };
      }
      return { ...s, sharedByYou, local: { state: 'available' } };
    });
  };

  const localDrafts = (): InboxItem[] => suiteIds(home).flatMap((id): InboxItem[] => {
    const s = latestSuite(home, id);
    return s?.status === 'draft' ? [{ kind: 'eval-draft', id: `draft:${id}`, act: true, suiteId: id, title: s.target.title, version: s.version, createdAt: s.createdAt }] : [];
  });

  const inbox = (snap: TeamSnapshot | null, skillRows: readonly TeamSkillRow[]): InboxItem[] => {
    const items: InboxItem[] = [];
    if (snap) {
      for (const p of [...snap.proposals].reverse()) {
        if (p.status === 'open' && p.author !== snap.me.id && snap.can.review === null) items.push({ kind: 'proposal', id: p.id, act: true, proposal: p, why: 'review' });
        else if (p.author === snap.me.id && p.status === 'changes-requested') items.push({ kind: 'proposal', id: p.id, act: true, proposal: p, why: 'changes-requested' });
        else if (p.author === snap.me.id && p.status === 'open') items.push({ kind: 'proposal', id: p.id, act: false, proposal: p, why: 'waiting' });
      }
      for (const r of skillRows) if (r.local.state === 'update') items.push({ kind: 'update', id: `update:${r.name}`, act: true, skill: r.name, from: r.local.version, to: r.version, edits: r.local.edits });
    }
    return [...items, ...localDrafts()];
  };

  const view = (knownHashes?: Map<string, string>): TeamView => {
    const st = status();
    const snap = st.state === 'unpaired' ? null : cache()?.snapshot ?? null;
    const skillRows = snap ? rows(snap, knownHashes) : [];
    const items = inbox(snap, skillRows);
    return {
      status: st,
      offline: st.state === 'unpaired' ? null : offlineReason(),
      me: snap?.me ?? null,
      members: snap?.members ?? [],
      skills: skillRows,
      inbox: items,
      count: items.filter((i) => i.act).length,
      can: snap?.can ?? null,
      settings: snap?.settings ?? null,
      evals: snap?.evals ?? null,
      runsBy: snap?.runsBy ?? {},
    };
  };

  /** Team actions need the server: refused offline with the reason, before anything is read or sent. */
  const online = (): void => {
    const why = offlineReason();
    if (why) throw new Error(why);
  };

  const afterWrite = async (): Promise<void> => { await sync().catch(() => null); onChange?.(); };

  /** Reads the team again before a preview or a write, so it works on what the team is now. Offline, the cache stands. */
  const fresh = async (): Promise<void> => {
    if (paired() && live.state !== 'not-paired') await sync(5000).catch(() => null);
  };

  const proposalOf = (id: string): Proposal => {
    const p = snapshotOrThrow().proposals.find((x) => x.id === id);
    if (!p) throw new Error(`No such proposal on ${HERE}. Sync, then try again.`);
    return p;
  };

  // --- Following the event stream (the app's main process starts it)

  const startFollow = (): void => {
    follower?.stop();
    follower = null;
    const p = paired();
    if (!p || !onChange) return;
    let client: TeamClient;
    try { client = clientFor(p); } catch { setLive('not-paired'); return; }
    const resync = (): void => { void sync(8000).then(() => onChange?.(), () => onChange?.()); };
    const stop = client.follow({
      event: resync,
      reset: resync,
      state: (s, error) => {
        if (s === 'live') { setLive('up'); resync(); }
        else if (s === 'offline') setLive('offline', error ?? `Lost ${p.team}. Is skiller server running there, and Tailscale (or your SSH tunnel) up?`);
      },
      notPaired: () => setLive('not-paired', `${Here} isn't paired with ${p.team} any more: its device was revoked or you left the team. Pair again.`),
    }, { maxRetryMs: 5000 });
    follower = { stop };
  };

  const unpairLocal = (): void => {
    follower?.stop();
    follower = null;
    cachedClient?.client.close();
    cachedClient = null;
    verifiedRevisions.clear();
    rmSync(dir, { recursive: true, force: true });
    live = { state: 'connecting', error: null };
  };

  return {
    status,
    /** For the engine: team records, who you are, and the Overview's team part. Reads the cache only. */
    overview: (): { records: SkillRecord[]; member: string | null; status: TeamStatus; inbox: number; updates: NeedRow[] } => {
      const v = view();
      const team = v.status.state === 'unpaired' ? null : v.status.team;
      return {
        records: team ? v.skills.map((s) => ({ id: s.id, scope: 'team', owner: s.owner, name: s.name, description: s.description, provenance: { kind: 'team', team }, revision: s.revision })) : [],
        member: v.me?.id ?? null,
        status: v.status,
        inbox: v.count,
        updates: v.skills.flatMap((s): NeedRow[] => (s.local.state === 'update' ? [{ kind: 'team-update', skill: s.name, text: `team v${s.version} · installed here v${s.local.version}${s.local.edits ? ' · local edits' : ''}` }] : [])),
      };
    },

    /** Starts following the team server's events; `changed` is called whenever the team or its status changes. */
    follow: (changed: () => void): (() => void) => {
      onChange = changed;
      startFollow();
      return () => { follower?.stop(); follower = null; onChange = null; };
    },

    teamView: async (): Promise<TeamView> => {
      const synced = paired() && live.state !== 'not-paired' ? await sync(5000).catch(() => null) : null;
      return view(synced?.hashes);
    },

    teamSync: async (): Promise<TeamView> => {
      if (!paired()) return view();
      let synced: { cache: Cache; hashes: Map<string, string> } | null = null;
      try { synced = await sync(8000); } catch (error) { if (!(error instanceof NotPaired) && live.state !== 'offline' && live.state !== 'mismatch') setLive('offline', message(error)); }
      if (!follower && onChange) startFollow();
      return view(synced?.hashes);
    },

    teamProbe: async ({ address, code }: { address: string; code: string }): Promise<TeamProbe> => {
      if (!isString(address) || !isString(code)) throw new Error('Type the address and the code the server showed.');
      const endpoint = parseAddress(address);
      if (!endpoint) throw new Error('That isn\'t an address. Try team-server, team-server:47830 or 100.101.102.103.');
      if (code.replace(/[\s-]/g, '').length < 6) throw new Error('The code is the 6 characters skiller server pair showed.');
      const probe = await probeServer(endpoint, code, protocol);
      const probeId = randomBytes(12).toString('hex');
      for (const [id, e] of probes) if (e.until < Date.now()) probes.delete(id);
      probes.set(probeId, { probe, code: code.toUpperCase().replace(/[\s-]/g, ''), until: Date.now() + 10 * 60_000 });
      return { probeId, team: probe.hello.team, address: `${endpoint.host}:${endpoint.port}`, words: probe.words };
    },

    /** Sends the code, only after you said the words match. Keeps the key in a private file and the certificate pinned. */
    teamPair: async ({ probeId, code }: { probeId: string; code: string }): Promise<TeamPairOutcome> => {
      const entry = isString(probeId) ? probes.get(probeId) : undefined;
      if (!entry) return { ok: false, reason: 'expired' };
      if (!isString(code) || code.toUpperCase().replace(/[\s-]/g, '') !== entry.code) throw new Error('The code changed since the words were shown. Continue again.');
      probes.delete(probeId);
      const device = `${(userInfo().username || 'someone').slice(0, 20)} on ${hostname().split('.')[0] || 'a Mac'}`;
      const outcome = await sendCode(entry.probe, entry.code, device, protocol);
      if (!outcome.ok) return outcome;
      const role: Role = outcome.member.role === 'owner' || outcome.member.role === 'admin' ? outcome.member.role : 'member';
      unpairLocal();
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      writeFileSync(tokenPath, outcome.token, { mode: 0o600 });
      const p: Paired = {
        id: outcome.server.id, team: outcome.server.team, address: `${entry.probe.endpoint.host}:${entry.probe.endpoint.port}`, host: entry.probe.endpoint.host, port: entry.probe.endpoint.port,
        cert: entry.probe.pin.cert, fingerprint: entry.probe.pin.fingerprint, deviceId: outcome.deviceId, member: { ...outcome.member, role }, protocol: outcome.server.protocol, pairedAt: now().toISOString(),
      };
      writeJsonAtomic(serverPath, p);
      setLive('up');
      await sync().catch(() => null);
      startFollow();
      return { ok: true, status: status() };
    },

    teamCancelProbe: async (probeId: string): Promise<void> => { probes.delete(probeId); },

    /** Unpairs this Mac: revokes its device on the server when it can, then forgets the server here. Your copies stay. */
    teamDisconnect: async (): Promise<{ revoked: boolean }> => {
      const p = paired();
      let revoked = false;
      if (p) {
        try { await clientFor(p).call('revokeDevice', { device: p.deviceId }, 5000); revoked = true; } catch (error) { revoked = error instanceof NotPaired; }
      }
      unpairLocal();
      onChange?.();
      return { revoked };
    },

    // --- Share and suggest

    sharePreview: async (name: string): Promise<SharePreview> => {
      await fresh();
      const snap = snapshotOrThrow();
      const here = localDir(name);
      if (!here) throw new Error(`You have no skill named ${name}.`);
      const { files, links } = readSkillFiles(here);
      const m = manifest(files, links, [home, userInfo().homedir].filter(Boolean));
      const already = snap.skills.find((s) => s.name === name);
      const blocked = offlineReason() ?? snap.can.share ?? (already ? `${snap.server.team} already has ${name}${already.owner === snap.me.id ? ', shared by you' : ''}: suggest a change instead.` : null) ?? m.blocked;
      return { name, team: snap.server.team, files: m.files, totalBytes: files.reduce((n, f) => n + f.data.length, 0), warnings: m.warnings, blocked, revision: m.revision };
    },

    /** Shares exactly the previewed files: if they changed since the preview, nothing is sent. */
    share: async ({ name, note, revision }: { name: string; note?: string; revision: string }): Promise<Proposal> => {
      online();
      const here = localDir(name);
      if (!here) throw new Error(`You have no skill named ${name}.`);
      const { files } = readSkillFiles(here);
      if (hashEntries(files) !== revision) throw new Error(`${name} changed since the preview. Preview it again.`);
      const p = await call('propose', { kind: 'share', name, note: note ?? '', files: files.map((f) => ({ path: f.path, data: f.data.toString('base64') })) });
      await afterWrite();
      return proposalOf(isRecord(p) && isString(p.id) ? p.id : '');
    },

    suggestPreview: async (name: string): Promise<SuggestPreview> => {
      await fresh();
      const snap = snapshotOrThrow();
      const s = snap.skills.find((x) => x.name === name);
      if (!s) throw new Error(`${snap.server.team} has no skill named ${name}.`);
      const here = localDir(name);
      if (!here) throw new Error(`${name} isn't on ${HERE}. Get a copy first.`);
      const entry = readLock(home)[name];
      const baseVersion = entry?.provenance.kind === 'team' && entry.provenance.version ? entry.provenance.version : s.version;
      const base = s.versions.find((v) => v.number === baseVersion) ?? s.versions.at(-1);
      const diff = diffFiles(await revisionFiles(base?.revision ?? s.revision).catch(() => []), readSkillFiles(here).files);
      const evals = await ctx.evals();
      const runs = evals.runs.filter((r) => r.status === 'complete' && evals.suites.some((x) => x.id === r.suite && x.skills.includes(name)))
        .map((r) => ({ runId: r.id, label: `Run #${r.number} · ${r.suite} v${r.version} · ${r.counts.passed}/${r.counts.completed} passed · ${r.agent}` }));
      const blocked = offlineReason() ?? snap.can.share ?? (diff.length === 0 ? `Your copy is the same as ${snap.server.team} v${baseVersion}: edit it first.` : null);
      return { name, team: snap.server.team, baseVersion, current: s.version, diff, blocked, runs };
    },

    suggest: async ({ name, note, runId }: { name: string; note?: string; runId?: string | null }): Promise<Proposal> => {
      online();
      await fresh();
      const snap = snapshotOrThrow();
      const s = snap.skills.find((x) => x.name === name);
      const here = localDir(name);
      if (!s || !here) throw new Error(`Nothing to suggest for ${name}.`);
      const entry = readLock(home)[name];
      const baseVersion = entry?.provenance.kind === 'team' && entry.provenance.version ? entry.provenance.version : s.version;
      let evidence: ProposalEvidence | null = null;
      if (isString(runId) && runId) {
        const r = await ctx.run(runId);
        const score = r.score;
        if (!score) throw new Error(`Run #${r.manifest.number} has no score yet.`);
        const after = { passed: score.completion.passed, ran: score.completion.ran, rubric: score.rubric.score };
        const c = r.compare;
        evidence = {
          suite: r.manifest.suite.title, version: r.manifest.suite.version, run: r.manifest.number, cohort: score.cohort, after,
          before: c?.comparable ? { passed: c.was.completion.passed, ran: c.was.completion.ran, rubric: c.was.rubric.score } : null,
          comparable: Boolean(c?.comparable), reason: c && !c.comparable ? c.reason : c ? null : 'No earlier run to compare with.',
        };
      }
      const { files } = readSkillFiles(here);
      const p = await call('propose', { kind: 'edit', name, baseVersion, note: note ?? '', evidence, files: files.map((f) => ({ path: f.path, data: f.data.toString('base64') })) });
      await afterWrite();
      return proposalOf(isRecord(p) && isString(p.id) ? p.id : '');
    },

    // --- The Inbox

    teamProposal: async (id: string): Promise<ProposalView> => {
      if (paired()) await sync(5000).catch(() => null);
      const snap = snapshotOrThrow();
      const p = proposalOf(id);
      const s = snap.skills.find((x) => x.name === p.name);
      const isAuthor = p.author === snap.me.id;
      const canReview = isAuthor ? 'You wrote this proposal: another owner or admin reviews it.' : snap.can.review ?? (p.status !== 'open' ? `This proposal is ${p.status}.` : null) ?? offlineReason();
      if (p.kind === 'eval-suite') {
        const stale = p.suite ? Object.entries(p.suite.bases).find(([skill, v]) => snap.skills.find((x) => x.name === skill)?.version !== v) : undefined;
        const now2 = stale ? snap.skills.find((x) => x.name === stale[0]) : undefined;
        return {
          proposal: p, diff: [], suite: p.suite ? suiteLines(p.suite.content) : null, isAuthor, canReview,
          stale: stale && p.status === 'open' ? { from: stale[1], to: now2?.version ?? 0, diff: [] } : null,
        };
      }
      const before = await revisionFiles(p.baseRevision).catch(() => []);
      const after = await revisionFiles(p.revision).catch(() => []);
      let stale: ProposalView['stale'] = null;
      if (p.status === 'open' || p.status === 'changes-requested') {
        if (p.kind === 'share' && s) stale = { from: null, to: s.version, diff: diffFiles([], await revisionFiles(s.revision).catch(() => [])) };
        else if (p.kind !== 'share' && s && s.version !== p.baseVersion) stale = { from: p.baseVersion, to: s.version, diff: diffFiles(before, await revisionFiles(s.revision).catch(() => [])) };
      }
      return { proposal: p, diff: diffFiles(before, after), suite: null, stale, canReview, isAuthor };
    },

    reviewProposal: async ({ id, action, note }: { id: string; action: 'approve' | 'reject' | 'request-changes'; note?: string }): Promise<Proposal> => {
      online();
      try {
        await call('review', { proposal: id, action, note: note ?? '' });
      } catch (error) {
        if (error instanceof StaleBase) await afterWrite();
        throw error instanceof StaleBase || error instanceof Refused ? new Error(error.message) : error;
      }
      await afterWrite();
      return proposalOf(id);
    },

    /** Edit & resubmit: your copy's files now, on the team's current version. */
    resubmitProposal: async ({ id, note }: { id: string; note?: string }): Promise<Proposal> => {
      online();
      await fresh();
      const p = proposalOf(id);
      const here = localDir(p.name);
      if (!here) throw new Error(`${p.name} isn't on ${HERE}.`);
      const s = snapshotOrThrow().skills.find((x) => x.name === p.name);
      const { files } = readSkillFiles(here);
      await call('resubmit', {
        proposal: id, ...(s ? { baseVersion: s.version } : {}), ...(note !== undefined ? { note } : {}), files: files.map((f) => ({ path: f.path, data: f.data.toString('base64') })),
      });
      await afterWrite();
      return proposalOf(id);
    },

    /** Undo after approval: a reversal proposal against the current team version. */
    proposeUndo: async ({ name, note }: { name: string; note?: string }): Promise<Proposal> => {
      online();
      const p = await call('proposeReversal', { name, note: note ?? '' });
      await afterWrite();
      return proposalOf(isRecord(p) && isString(p.id) ? p.id : '');
    },

    // --- Team skills on this Mac

    planGetCopy: async (name: string): Promise<Plan> => {
      online();
      await fresh();
      const snap = snapshotOrThrow();
      const s = snap.skills.find((x) => x.name === name);
      if (!s) throw new Error(`${snap.server.team} has no skill named ${name}.`);
      const from = await revisionDir(s.revision);
      return ctx.plans.planTeamCopy({ name, from, team: snap.server.team, provenance: { kind: 'team', team: snap.server.team, version: s.version, revision: s.revision } });
    },

    updatePreview: async (name: string): Promise<UpdatePreview> => {
      await fresh();
      const snap = snapshotOrThrow();
      const s = snap.skills.find((x) => x.name === name);
      const entry = readLock(home)[name];
      if (!s || entry?.provenance.kind !== 'team') throw new Error(`${name} on ${HERE} didn't come from ${snap.server.team}.`);
      const here = readSkillFiles(entry.source).files;
      return {
        name, team: snap.server.team, installed: entry.provenance.version ?? 0, version: s.version, edits: hashEntries(here) !== entry.provenance.revision,
        diff: diffFiles(here, await revisionFiles(s.revision)),
      };
    },

    planTeamUpdate: async ({ name, action }: { name: string; action: 'apply' | 'fork' }): Promise<Plan> => {
      if (action === 'fork') return ctx.plans.planFork({ name, team: snapshotOrThrow().server.team });
      online();
      await fresh();
      const snap = snapshotOrThrow();
      const s = snap.skills.find((x) => x.name === name);
      const entry = readLock(home)[name];
      if (!s || entry?.provenance.kind !== 'team') throw new Error(`${name} on ${HERE} didn't come from ${snap.server.team}.`);
      const from = await revisionDir(s.revision);
      const edits = existsSync(entry.source) && hashFolder(entry.source).hash !== entry.provenance.revision;
      return ctx.plans.planTeamApply({ name, from, edits, team: snap.server.team, provenance: { kind: 'team', team: snap.server.team, version: s.version, revision: s.revision } });
    },

    // --- Settings › What's shared, members, devices

    stopSharing: async (name: string): Promise<TeamView> => { online(); await call('stopSharing', { name }); await afterWrite(); return view(); },
    setMemberRole: async ({ member, role }: { member: string; role: 'admin' | 'member' }): Promise<TeamView> => { online(); await call('setRole', { member, role }); await afterWrite(); return view(); },
    setEvalAccess: async ({ member, allowed }: { member: string; allowed: boolean }): Promise<TeamView> => { online(); await call('setEvalAccess', { member, allowed }); await afterWrite(); return view(); },

    teamDevices: async (): Promise<TeamDevice[]> => {
      const p = paired();
      const value = await call('devices');
      return (Array.isArray(value) ? value : []).flatMap((d): TeamDevice[] => (isRecord(d) && isString(d.id) && isString(d.name) && isString(d.member) && isString(d.addedAt)
        ? [{ id: d.id, name: d.name, member: d.member, memberName: isString(d.memberName) ? d.memberName : d.member, addedAt: d.addedAt, thisMac: d.id === p?.deviceId }] : []));
    },
    revokeDevice: async (id: string): Promise<TeamDevice[]> => {
      online();
      await call('revokeDevice', { device: id });
      const p = paired();
      if (p?.deviceId === id) { unpairLocal(); onChange?.(); return []; }
      const value = await call('devices');
      onChange?.();
      return (Array.isArray(value) ? value : []).flatMap((d): TeamDevice[] => (isRecord(d) && isString(d.id) && isString(d.name) && isString(d.member) && isString(d.addedAt)
        ? [{ id: d.id, name: d.name, member: d.member, memberName: isString(d.memberName) ? d.memberName : d.member, addedAt: d.addedAt, thisMac: false }] : []));
    },
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the server's audit log, shown as text
    teamAudit: async (): Promise<AuditEvent[]> => (await call('audit')) as AuditEvent[],

    // --- Team evals: on the server

    /** Proposes a suite of yours to the team: its latest approved version (or the latest), bound to the team's revisions there. */
    proposeTeamSuite: async ({ suiteId, note }: { suiteId: string; note?: string }): Promise<Proposal> => {
      online();
      let suite: EvalSuite | null = null;
      for (const v of suiteVersions(home, suiteId).reverse()) { const s = readSuite(home, suiteId, v); if (s?.status === 'approved') { suite = s; break; } }
      suite ??= latestSuite(home, suiteId);
      if (!suite) throw new Error(`You have no suite ${suiteId}.`);
      const { id: _id, version: _v, parent: _p, status: _s, approval: _a, digest: _d, createdAt: _c, draftedBy: _b, summary: _m, summaryTasks: _t, ...content } = suite;
      const p = await call('proposeSuite', { content, note: note ?? '' });
      await afterWrite();
      return proposalOf(isRecord(p) && isString(p.id) ? p.id : '');
    },
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the server's own engine answers with RunView
    runTeamEval: async ({ suiteId, scope }: { suiteId: string; scope: 'one' | 'all' }): Promise<RunView> => { online(); const r = (await call('runEval', { suite: suiteId, scope })) as RunView; await afterWrite(); return r; },
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- as above
    teamRun: async (runId: string): Promise<RunView> => (await call('run', { run: runId })) as RunView,
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- as above
    teamTrial: async ({ runId, task, attempt }: { runId: string; task: string; attempt: number }): Promise<TrialView> => (await call('trial', { run: runId, task, attempt })) as TrialView,
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- as above
    teamScores: async (target: EvalTarget): Promise<ScoreView> => (await call('scores', { target })) as ScoreView,
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- as above: the server's engine answers with the same types
    teamWorkflows: async (): Promise<WorkflowEntry[]> => (await call('workflows')) as WorkflowEntry[],
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- as above
    teamWorkflow: async (entry: string): Promise<Workflow> => (await call('workflow', { entry })) as Workflow,

    close: (): void => { follower?.stop(); follower = null; cachedClient?.client.close(); cachedClient = null; onChange = null; },
  };
}

