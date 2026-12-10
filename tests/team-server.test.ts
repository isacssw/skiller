// The team, end to end: `skiller server` on loopback (TLS with a pinned certificate) and three Macs, each with its
// own temp home: Ana (the owner), Ben (an admin) and Cal (a member). Every scenario of the plan's slice 7 runs
// through the same engine the app runs, and the server refuses what the app would also disable.
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { hashFolder } from '../src/core/hash.ts';
import { createEngine, type Engine } from '../src/engine/index.ts';
import { suiteDigest, writeSuite } from '../src/engine/evals/suite.ts';
import type { EvalTask } from '../src/engine/model.ts';
import type { RunView, TeamView } from '../src/engine/types.ts';
import { addMember, initServer, setAgentKind, startServer, workspaceOf, type RunningServer } from '../src/server/index.ts';
import { openPairing, serverWords } from '../src/server/state.ts';
import { readAudit, readTeam } from '../src/server/store.ts';
import { NEEDS_SANDBOX, withFakeAgent } from './fixture-home.ts';

const homes: string[] = [];
const engines: Engine[] = [];
const newHome = (label: string): string => {
  const h = realpathSync(mkdtempSync(join(tmpdir(), `skiller-team-${label}-`)));
  homes.push(h);
  return h;
};
const write = (path: string, text: string): void => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};
const skill = (home: string, name: string, body: string): string => {
  const dir = join(home, '.agents/skills', name);
  write(join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: "${name}, for the tests."\n---\n\n# ${name}\n\n${body}\n`);
  return dir;
};
/** Every file under `dir`, as text, for "this never reached the server" checks. */
const allText = (dir: string): string => {
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) out.push(readFileSync(p, 'utf8'));
    }
  };
  if (existsSync(dir)) walk(dir);
  return out.join('\n');
};
const sleep = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });

let serverHome: string;
let server: RunningServer;
let port: number;
let ids: { ana: string; ben: string; cal: string };
let ana: { home: string; engine: Engine };
let ben: { home: string; engine: Engine };
let cal: { home: string; engine: Engine };

const mac = (label: string): { home: string; engine: Engine } => {
  const home = newHome(label);
  const engine = createEngine({ home });
  engines.push(engine);
  return { home, engine };
};

/** Connect: the code the server's operator read out, the words compared, then the code sent. */
async function pair(engine: Engine, member: string): Promise<void> {
  const code = openPairing(serverHome, member);
  const probe = await engine.teamProbe({ address: `127.0.0.1:${port}`, code });
  assert.equal(probe.team, 'acme');
  assert.deepEqual(probe.words, serverWords(serverHome, 'acme', code), 'the Mac shows the words the server shows');
  const out = await engine.teamPair({ probeId: probe.probeId, code });
  assert.equal(out.ok, true);
}

const skillRow = (v: TeamView, name: string) => v.skills.find((s) => s.name === name);
/** The team version's SKILL.md, as the server stores it. */
const teamText = (v: TeamView, name: string): string => readFileSync(join(serverHome, '.skiller/server/revisions', skillRow(v, name)?.revision ?? 'none', 'SKILL.md'), 'utf8');

before(async () => {
  serverHome = newHome('server');
  const { owner } = initServer(serverHome, { team: 'acme', owner: 'Ana' });
  ids = { ana: owner.id, ben: addMember(serverHome, 'Ben', 'admin').id, cal: addMember(serverHome, 'Cal', 'member').id };
  withFakeAgent(workspaceOf(serverHome));
  setAgentKind(serverHome, 'subscription', 'Claude');
  server = await startServer({ home: serverHome, port: 0 });
  port = server.gateway.port;

  ana = mac('ana');
  ben = mac('ben');
  cal = mac('cal');
  skill(ana.home, 'ana-secret', 'ANA-PRIVATE-BODY');
  skill(ben.home, 'ben-secret', 'BEN-PRIVATE-BODY');
  skill(ben.home, 'review-guide', 'Read the diff twice.');
  skill(cal.home, 'cal-notes', 'CAL-PRIVATE-BODY');
  const leaky = skill(ben.home, 'leaky', `Logs live in ${ben.home}/logs.`);
  write(join(leaky, '.env'), 'API_TOKEN=abcdefghijklmnop1234\n');
});

after(async () => {
  for (const e of engines) await e.close();
  await server?.close();
  for (const h of homes) rmSync(h, { recursive: true, force: true });
});

describe('the team server, two Macs and a member', () => {
  test('pairing: the words match the server, a code works once, and nothing uploads on connect', async () => {
    await pair(ana.engine, ids.ana);
    await pair(ben.engine, ids.ben);
    // A used code is spent: the next Mac needs its own.
    const spent = openPairing(serverHome, ids.cal);
    const probe = await cal.engine.teamProbe({ address: `127.0.0.1:${port}`, code: spent });
    assert.equal((await cal.engine.teamPair({ probeId: probe.probeId, code: spent })).ok, true);
    const another = mac('another').engine;
    const again = await another.teamProbe({ address: `127.0.0.1:${port}`, code: spent });
    assert.deepEqual(await another.teamPair({ probeId: again.probeId, code: spent }), { ok: false, reason: 'expired' });

    const v = await ana.engine.teamView();
    assert.equal(v.status.state, 'up');
    assert.equal(v.me?.role, 'owner');
    assert.deepEqual(v.skills, [], 'connecting shares nothing');
    const onServer = allText(join(serverHome, '.skiller'));
    for (const secret of ['ANA-PRIVATE-BODY', 'BEN-PRIVATE-BODY', 'CAL-PRIVATE-BODY']) assert.ok(!onServer.includes(secret), `${secret} never reached the server`);
    const token = join(ana.home, '.skiller/team/token');
    assert.equal(lstatSync(token).mode & 0o777, 0o600, 'the device key is private to you');
    assert.ok(!readFileSync(join(ana.home, '.skiller/team/server.json'), 'utf8').includes(readFileSync(token, 'utf8')), 'the key is not in server.json');
  });

  test('share previews exactly which files leave the Mac: relative paths, secret and home-path warnings', async () => {
    const p = await ben.engine.sharePreview('leaky');
    assert.deepEqual(p.files.map((f) => f.path), ['.env', 'SKILL.md']);
    assert.ok(p.files.every((f) => !f.path.startsWith('/')));
    assert.match(p.files[0]?.warnings.join(' ') ?? '', /\.env file usually holds secrets/);
    assert.match(p.files[0]?.warnings.join(' ') ?? '', /assigns what looks like a secret/);
    assert.match(p.files[1]?.warnings.join(' ') ?? '', /names your home folder/);
    assert.equal(p.blocked, null, 'warnings warn; they do not block an admin');
  });

  test('a member\'s write is refused by the server, with the reason the app shows', async () => {
    const preview = await cal.engine.sharePreview('cal-notes');
    assert.match(preview.blocked ?? '', /Members of acme read team skills and get a copy/);
    await assert.rejects(cal.engine.share({ name: 'cal-notes', revision: preview.revision }), /Members of acme read team skills/);
    await assert.rejects(cal.engine.teamAudit(), /audit log of acme is for its owner and admins/);
    assert.ok(!allText(join(serverHome, '.skiller')).includes('CAL-PRIVATE-BODY'), 'the refused share left nothing on the server');
  });

  let shareId = '';
  test('share: an admin\'s share is a proposal; the author can\'t approve it; the owner does, and the team has v1', async () => {
    const preview = await ben.engine.sharePreview('review-guide');
    const proposal = await ben.engine.share({ name: 'review-guide', note: 'How we review.', revision: preview.revision });
    shareId = proposal.id;
    assert.equal(proposal.status, 'open');
    await assert.rejects(ben.engine.reviewProposal({ id: shareId, action: 'approve' }), /You wrote this proposal/);
    assert.equal((await cal.engine.teamView()).skills.length, 0, 'nothing is shared until it is approved');

    const anaView = await ana.engine.teamView();
    const item = anaView.inbox.find((i) => i.id === shareId);
    assert.equal(item?.kind === 'proposal' && item.why, 'review');
    assert.equal(anaView.count, 1, 'the Inbox counts what you can act on');
    const benView = await ben.engine.teamView();
    assert.equal(benView.inbox.find((i) => i.id === shareId)?.act, false, 'waiting on someone else is not yours to act on');
    assert.equal(benView.count, 0);
    assert.equal((await cal.engine.teamView()).inbox.length, 0, 'members see no proposals');

    await ana.engine.reviewProposal({ id: shareId, action: 'approve', note: 'Good.' });
    const v = await cal.engine.teamView();
    const row = skillRow(v, 'review-guide');
    assert.equal(row?.version, 1);
    assert.equal(row?.ownerName, 'Ben');
    assert.deepEqual(row?.local, { state: 'available' });
    assert.match(teamText(v, 'review-guide'), /Read the diff twice/);
    const audit = readAudit(serverHome).map((a) => `${a.whoName}: ${a.what}`);
    assert.ok(audit.some((a) => /^Ben: shared review-guide|^Ben: proposed/.test(a)), audit.join('\n'));
    assert.ok(audit.some((a) => /^Ana: approved #1 by Ben: published review-guide v1/.test(a)), audit.join('\n'));
  });

  test('Get a copy: a member installs the team version through a plan; it reads as installed v1', async () => {
    for (const m of [cal, ana]) {
      const plan = await m.engine.planGetCopy('review-guide');
      await m.engine.applyPlan(plan.id);
      assert.ok(existsSync(join(m.home, '.agents/skills/review-guide/SKILL.md')));
      assert.deepEqual(skillRow(await m.engine.teamView(), 'review-guide')?.local, { state: 'installed', version: 1, edits: false });
    }
  });

  test('the owner publishes directly: Ana\'s share is v1 at once, nobody reviews it, and the audit log says owner-published', async () => {
    skill(ana.home, 'ana-tips', 'Write the failing test first.');
    const preview = await ana.engine.sharePreview('ana-tips');
    assert.equal(preview.blocked, null);
    const p = await ana.engine.share({ name: 'ana-tips', revision: preview.revision });
    assert.deepEqual([p.status, p.published], ['approved', 1]);
    const row = skillRow(await cal.engine.teamView(), 'ana-tips');
    assert.equal(row?.version, 1, 'a member reads it straight away');
    assert.equal(row?.versions[0]?.approvedBy, ids.ana);
    assert.equal((await ben.engine.teamView()).count, 0, 'nothing waits in an admin\'s Inbox');
    const audit = readAudit(serverHome).map((a) => `${a.whoName}: ${a.what}`);
    assert.ok(audit.some((a) => /^Ana: published ana-tips v1 directly as owner/.test(a)), audit.join('\n'));
  });

  test('your own change, once published, is the version on your Mac: an admin\'s approved suggestion, a resubmission, an Undo', async () => {
    // Ben (admin) and Cal (member) get a copy of v1. Ben edits his and suggests it.
    for (const m of [ben, cal]) await m.engine.applyPlan((await m.engine.planGetCopy('ana-tips')).id);
    const copy = join(ben.home, '.skiller/sources/ana-tips/SKILL.md');
    write(copy, `${readFileSync(copy, 'utf8')}BEN: one test per bug.\n`);
    const p = await ben.engine.suggest({ name: 'ana-tips' });
    assert.deepEqual(skillRow(await ben.engine.teamView(), 'ana-tips')?.local, { state: 'installed', version: 1, edits: true }, 'waiting for review, it is his edit');

    // Changes requested: he edits again and resubmits; Ana approves. The team's v2 is his copy.
    await ana.engine.reviewProposal({ id: p.id, action: 'request-changes', note: 'Say why.' });
    write(copy, `${readFileSync(copy, 'utf8')}BEN: so the bug stays fixed.\n`);
    await ben.engine.resubmitProposal({ id: p.id });
    await ana.engine.reviewProposal({ id: p.id, action: 'approve' });
    const mine = await ben.engine.teamView();
    assert.deepEqual(skillRow(mine, 'ana-tips')?.local, { state: 'installed', version: 2, edits: false }, 'his approved change is v2 here, not v1 with local edits');
    assert.ok(!mine.inbox.some((i) => i.kind === 'update' && i.skill === 'ana-tips'), 'no update to his own change in his Inbox');

    // Ana's Undo publishes v1's files as v3: Ben's copy (v2) has an update with no edits; Cal's untouched v1 copy is v3's files already.
    await ana.engine.proposeUndo({ name: 'ana-tips' });
    assert.deepEqual(skillRow(await ben.engine.teamView(), 'ana-tips')?.local, { state: 'update', version: 2, edits: false });
    const calView = await cal.engine.teamView();
    assert.deepEqual(skillRow(calView, 'ana-tips')?.local, { state: 'installed', version: 3, edits: false });
    assert.ok(!calView.inbox.some((i) => i.kind === 'update' && i.skill === 'ana-tips'), 'nothing to update: the files are the same');
  });

  let benSuggestion = '';
  test('suggest, then the stale-base block: approving a suggestion made on v1 after v2 is refused', async () => {
    // Ben, an admin, suggests a change on v1: a proposal.
    write(join(ben.home, '.agents/skills/review-guide/SKILL.md'), readFileSync(join(ben.home, '.agents/skills/review-guide/SKILL.md'), 'utf8') + 'BEN: keep comments kind.\n');
    const benP = await ben.engine.suggest({ name: 'review-guide' });
    benSuggestion = benP.id;
    assert.equal(benP.status, 'open');

    // Ana, the owner, edits her copy of v1: her change publishes directly, as v2.
    write(join(ana.home, '.skiller/sources/review-guide/SKILL.md'), readFileSync(join(ana.home, '.skiller/sources/review-guide/SKILL.md'), 'utf8') + 'ANA: check the tests too.\n');
    const preview = await ana.engine.suggestPreview('review-guide');
    assert.equal(preview.baseVersion, 1);
    assert.deepEqual(preview.diff.map((d) => [d.path, d.change]), [['SKILL.md', 'modified']]);
    const mine = await ana.engine.suggest({ name: 'review-guide', note: 'Tests too.' });
    assert.deepEqual([mine.status, mine.published], ['approved', 2]);
    assert.equal(skillRow(await ben.engine.teamView(), 'review-guide')?.version, 2);
    const anaView = await ana.engine.teamView();
    assert.deepEqual(skillRow(anaView, 'review-guide')?.local, { state: 'installed', version: 2, edits: false }, 'her own published change is v2 here, not v1 with local edits');
    assert.ok(!anaView.inbox.some((i) => i.kind === 'update' && i.skill === 'review-guide'), 'no update to her own change in her Inbox');

    const view = await ana.engine.teamProposal(benSuggestion);
    assert.deepEqual([view.stale?.from, view.stale?.to], [1, 2], 'the review shows the team moved on');
    await assert.rejects(ana.engine.reviewProposal({ id: benSuggestion, action: 'approve' }), /moved on from v1 to v2/);
    assert.equal(skillRow(await ben.engine.teamView(), 'review-guide')?.version, 2, 'nothing was published');
  });

  test('Edit & resubmit on the current version, then the owner approves: v3', async () => {
    await ana.engine.reviewProposal({ id: benSuggestion, action: 'request-changes', note: 'Rebase on v2.' });
    const benView = await ben.engine.teamView();
    assert.ok(benView.inbox.some((i) => i.id === benSuggestion && i.act), 'the author has something to do');
    write(join(ben.home, '.agents/skills/review-guide/SKILL.md'), `${teamText(benView, 'review-guide')}BEN: keep comments kind.\n`);
    const p = await ben.engine.resubmitProposal({ id: benSuggestion, note: 'On v2.' });
    assert.equal(p.status, 'open');
    assert.equal(p.baseVersion, 2);
    await ana.engine.reviewProposal({ id: benSuggestion, action: 'approve' });
    const v = await ben.engine.teamView();
    assert.equal(skillRow(v, 'review-guide')?.version, 3);
    const text = teamText(v, 'review-guide');
    assert.ok(text.includes('BEN: keep comments kind.') && text.includes('ANA: check the tests too.'));
  });

  test('the owner\'s change on a version the team moved past is refused with what to do', async () => {
    const copy = join(ana.home, '.skiller/sources/review-guide/SKILL.md');
    write(copy, `${readFileSync(copy, 'utf8')}ANA: and the docs.\n`);
    await assert.rejects(ana.engine.suggest({ name: 'review-guide' }), /acme is at v3 now and your copy is from v2: update it to v3 first/);
    assert.equal(skillRow(await ana.engine.teamView(), 'review-guide')?.version, 3, 'nothing was published');
  });

  test('reversal: the owner\'s Undo publishes directly; the team is back at v2\'s files as v4', async () => {
    const before = await ana.engine.teamView();
    const v2 = skillRow(before, 'review-guide')?.versions.find((x) => x.number === 2)?.revision;
    const undo = await ana.engine.proposeUndo({ name: 'review-guide', note: 'Too strict.' });
    assert.equal(undo.kind, 'reversal');
    assert.deepEqual([undo.status, undo.published], ['approved', 4]);
    const row = skillRow(await ana.engine.teamView(), 'review-guide');
    assert.equal(row?.version, 4);
    assert.equal(row?.revision, v2);
    assert.equal(row?.versions.at(-1)?.kind, 'reversal');
    assert.deepEqual(row?.local, { state: 'update', version: 2, edits: true }, 'her copy is v2 with her edit; v4 is an update');
    assert.ok(readAudit(serverHome).some((a) => a.whoName === 'Ana' && /^published review-guide v4 directly as owner/.test(a.what)));
  });

  test('a team update with a local edit: Diff & update shows it, Apply trashes the copy, a fork keeps it', async () => {
    const copy = join(cal.home, '.skiller/sources/review-guide/SKILL.md');
    write(copy, `${readFileSync(copy, 'utf8')}CAL-LOCAL-EDIT\n`);
    const v = await cal.engine.teamView();
    assert.deepEqual(skillRow(v, 'review-guide')?.local, { state: 'update', version: 1, edits: true });
    assert.ok(v.inbox.some((i) => i.kind === 'update' && i.skill === 'review-guide' && i.from === 1 && i.to === 4 && i.edits && i.act));
    const preview = await cal.engine.updatePreview('review-guide');
    assert.equal(preview.edits, true);
    assert.ok(preview.diff.some((d) => d.before?.includes('CAL-LOCAL-EDIT') && !d.after?.includes('CAL-LOCAL-EDIT')));

    await cal.engine.applyPlan((await cal.engine.planTeamUpdate({ name: 'review-guide', action: 'apply' })).id);
    assert.ok(!readFileSync(join(cal.home, '.agents/skills/review-guide/SKILL.md'), 'utf8').includes('CAL-LOCAL-EDIT'));
    assert.ok(readFileSync(join(cal.home, '.Trash/review-guide/SKILL.md'), 'utf8').includes('CAL-LOCAL-EDIT'), 'the edited copy went to the Trash');
    assert.deepEqual(skillRow(await cal.engine.teamView(), 'review-guide')?.local, { state: 'installed', version: 4, edits: false });

    // Ana's copy has her own edit on v2: she keeps it as a private fork.
    await ana.engine.applyPlan((await ana.engine.planTeamUpdate({ name: 'review-guide', action: 'fork' })).id);
    const anaRow = skillRow(await ana.engine.teamView(), 'review-guide');
    assert.equal(anaRow?.local.state, 'yours');
    assert.equal(anaRow?.local.state === 'yours' && anaRow.local.forked, true);
    assert.ok(readFileSync(join(ana.home, '.agents/skills/review-guide/SKILL.md'), 'utf8').includes('ANA: check the tests too.'));
  });

  test('offline: the team reads from the cache, team actions wait with the reason, private work goes on; then reconnect', async () => {
    await server.close();
    const off = await cal.engine.teamSync();
    assert.equal(off.status.state, 'offline');
    assert.match(off.offline ?? '', /acme is offline \(synced (just now|\d+m ago)\): team actions wait/);
    assert.equal(skillRow(off, 'review-guide')?.version, 4, 'the team still reads');
    await assert.rejects(cal.engine.planGetCopy('review-guide'), /acme is offline/);
    assert.ok((await cal.engine.skills()).some((s) => s.name === 'cal-notes'), 'private work goes on');

    server = await startServer({ home: serverHome, port });
    const back = await cal.engine.teamSync();
    assert.equal(back.status.state, 'up');
    assert.equal(back.offline, null);
  });

  test('version mismatch: an app speaking a newer protocol is told to update the server', async () => {
    const newer = createEngine({ home: cal.home, teamProtocol: 2 });
    engines.push(newer);
    const v = await newer.teamSync();
    assert.equal(v.status.state, 'mismatch', 'a mismatch keeps the team read-only, from the cache, and says so, not "offline"');
    assert.match(v.status.error ?? '', /acme runs an older Skiller server \(team protocol 1; this app speaks 2\)\. Update Skiller on the server/);
    assert.match(v.offline ?? '', /^acme runs an older Skiller server .* Team actions wait until both match\.$/, 'the reason is the mismatch alone, not "offline until it\'s back"');
    assert.doesNotMatch(v.offline ?? '', /is offline/);
    const fresh = createEngine({ home: newHome('fresh'), teamProtocol: 2 });
    engines.push(fresh);
    await assert.rejects(fresh.teamProbe({ address: `127.0.0.1:${port}`, code: 'ABC-DEF' }), /runs an older Skiller server/);
  });

  test('Disconnect on a Mac that follows the event stream: its stream ends and the server stays up', async () => {
    const leaving = mac('leaving');
    await pair(leaving.engine, ids.ben);
    leaving.engine.followTeam(() => {});
    await leaving.engine.teamSync();
    await sleep(300);
    assert.equal((await leaving.engine.teamDisconnect()).revoked, true);
    await sleep(100);
    assert.equal((await cal.engine.teamSync()).status.state, 'up', 'the server still answers');
  });

  test('revoking a device: the server refuses it from its next call', async () => {
    const extra = mac('extra');
    await pair(extra.engine, ids.cal);
    const devices = await cal.engine.teamDevices();
    const other = devices.find((d) => !d.thisMac);
    assert.ok(other);
    await cal.engine.revokeDevice(other.id);
    const v = await extra.engine.teamSync();
    assert.equal(v.status.state, 'not-paired');
  });
});

/** A suite of Ana's for review-guide, approved here: one quick task on Skiller's fixture repo. */
function anaSuite(): void {
  const fixtureDir = join(import.meta.dirname, '../fixtures/bug-fix-eval');
  const task: EvalTask = {
    id: 'off-by-one', title: 'Fix the off-by-one in the pager', prompt: 'Users report that page() returns one item too many. Fix it, add a test, open a PR.',
    expected: 'page() returns exactly size items.', fixture: { repo: 'bug-fix-eval', commit: hashFolder(fixtureDir).hash, reset: 'Fresh copy.' },
    kind: 'should', class: 'capability', pr: { ciFailures: 0, reviewComments: [] }, codeChecks: ['hidden-tests'], reference: null, origin: 'drafted', validated: false,
  };
  const content = {
    target: { kind: 'skill' as const, id: 'review-guide', title: 'review-guide', revisions: { 'review-guide': hashFolder(join(ana.home, '.skiller/sources/review-guide')).hash } },
    tasks: [task], rubric: [], graders: ['code' as const], trialsPerTask: 1, limits: { minutes: 10, spendUsd: 1, tools: ['read' as const, 'edit' as const, 'execute' as const] }, passPolicy: { completionAtLeast: 1 },
  };
  const digest = suiteDigest(content);
  writeSuite(ana.home, {
    ...content, id: 'skill-review-guide', version: 1, parent: null, status: 'approved', digest, approval: { by: 'Ana', at: new Date().toISOString(), digest },
    createdAt: new Date().toISOString(), draftedBy: { backend: 'Scripted agent', model: 'scripted' }, summary: 'For the team.',
  });
}

async function finished(engine: Engine, runId: string): Promise<RunView> {
  for (let i = 0; i < 1200; i++) {
    const r = await engine.teamRun(runId);
    if (r.status !== 'running') return r;
    await sleep(100);
  }
  throw new Error('timed out waiting on the team run');
}

describe('team evals, on the server', NEEDS_SANDBOX, () => {
  test('the owner\'s team suite publishes directly; it binds the team\'s revision', async () => {
    anaSuite();
    const p = await ana.engine.proposeTeamSuite({ suiteId: 'skill-review-guide', note: 'One task.' });
    assert.equal(p.kind, 'eval-suite');
    assert.deepEqual([p.status, p.published], ['approved', 1]);
    const v = await cal.engine.teamView();
    const suite = v.evals?.suites.find((s) => s.id === 'skill-review-guide');
    assert.equal(suite?.status, 'approved');
    assert.ok(suite?.skills.includes('review-guide'));
  });

  test('a subscription agent: an admin is refused with the reason; the owner runs it, and everyone reads the result', async () => {
    const view = await ben.engine.teamView();
    assert.match(view.can?.runEvals ?? '', /subscription login \(Claude\): only the owner runs team deep checks/);
    await assert.rejects(ben.engine.runTeamEval({ suiteId: 'skill-review-guide', scope: 'one' }), /only the owner runs team deep checks/);
    await assert.rejects(ana.engine.setEvalAccess({ member: ids.cal, allowed: true }), /nobody else can be allowed/);

    const started = await ana.engine.runTeamEval({ suiteId: 'skill-review-guide', scope: 'one' });
    assert.equal(started.manifest.host, 'server');
    const done = await finished(ana.engine, started.manifest.id);
    assert.equal(done.status, 'complete', JSON.stringify(done.counts));
    assert.equal(done.counts.passed, 1);
    const seen = await cal.engine.teamRun(started.manifest.id);
    assert.equal(seen.status, 'complete', 'a member reads the team\'s results');
    assert.ok(!JSON.stringify(seen).includes(workspaceOf(serverHome)), 'no server paths in what Macs read');
    assert.equal((await cal.engine.teamView()).runsBy[started.manifest.id], 'Ana');
  });

  test('a member reads the team\'s workflows and their score strip from team runs, with no server paths', async () => {
    const entries = await cal.engine.teamWorkflows();
    const entry = entries.find((e) => e.id === 'review-guide');
    assert.equal(entry?.kind, 'skill', 'each shared skill is a workflow to read');
    assert.equal((await cal.engine.teamWorkflow('review-guide')).entry, 'skill:review-guide');
    const scores = await cal.engine.teamScores({ kind: 'skill', id: 'review-guide' });
    assert.equal(scores.suite?.approved, 1);
    assert.equal(scores.points.length, 1, 'the run on the server is a point on the strip');
    assert.equal((await cal.engine.teamRun(scores.points[0]?.run ?? '')).manifest.host, 'server');
    assert.ok(!JSON.stringify(scores).includes(workspaceOf(serverHome)));
  });

  test('an API-key agent: the owner allows a member, who then runs it; a member not allowed is refused', async () => {
    setAgentKind(serverHome, 'api-key', 'pi');
    await assert.rejects(cal.engine.runTeamEval({ suiteId: 'skill-review-guide', scope: 'one' }), /may allow you/);
    await assert.rejects(cal.engine.setEvalAccess({ member: ids.cal, allowed: true }), /Only the owner and admins/);
    await ana.engine.setEvalAccess({ member: ids.cal, allowed: true });
    assert.deepEqual(readTeam(serverHome)?.settings.evalRunners, [ids.cal]);
    const started = await cal.engine.runTeamEval({ suiteId: 'skill-review-guide', scope: 'one' });
    const done = await finished(cal.engine, started.manifest.id);
    assert.equal(done.status, 'complete');
    assert.equal((await ana.engine.teamView()).runsBy[started.manifest.id], 'Cal');
  });
});
