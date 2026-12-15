// The engine: one SkillerApi over one home folder. The app runs it in its main process, the CLI and the team
// server run it headless. It keeps the last scan, so the workflow, the Overview and file reads match what was shown;
// a write marks the scan stale, and the next read scans again.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scan as scanHome } from '../core/scan.ts';
import type { ScanResult } from '../core/types.ts';
import { createWorkflowCache, listWorkflows, parseWorkflow, type WorkflowCache } from '../core/workflow.ts';
import { readUsage, type UsageCache } from '../core/usage.ts';
import { createChecks } from './checks.ts';
import { createEvals } from './evals/index.ts';
import { createLifecycle } from './lifecycle.ts';
import { readOnboarding, writeOnboarding } from './onboarding.ts';
import { createProposals } from './proposals.ts';
import { homeTrashHost, type Host } from './ops.ts';
import { buildOverview } from './overview.ts';
import { allRecords, isYours } from './records.ts';
import { readLock, readSettings, readUsageCache, writeUsageCache } from './store.ts';
import { createTeam } from './team/index.ts';
import type { SkillerApi } from './types.ts';
import { builtId, createWorkflows, mapBuilt, readBuiltWorkflow } from './workflows.ts';

export type EngineOptions = {
  /** The home folder whose agent folders and `.skiller/` the engine reads. */
  home: string;
  /** Tests: the team protocol this Mac speaks, to prove the version-mismatch message. */
  teamProtocol?: number;
  /** The Trash and your editor. Defaults to `<home>/.Trash` and opening nothing (tests, headless). */
  host?: Host;
  /** Skiller's fixture repositories for evals. Defaults to `fixtures/` in this checkout. */
  fixturesDir?: string;
  /** Where eval runs happen: this Mac (the app, the CLI), or the team server (`skiller server`, over its workspace). */
  runsOn?: 'mac' | 'server';
  log?: (line: string) => void;
  /** Tests: a stand-in for T3 Code's `t3` command, so no test reaches the real T3 Code. */
  t3Bin?: string;
};

/** `fixtures/` beside `src/` in the checkout. The app passes its own (it ships the folder). */
const CHECKOUT_FIXTURES = fileURLToPath(new URL('../../fixtures', import.meta.url));

/**
 * The engine, and what only its host calls: stopping the agents and runs it started, and following the team server's
 * events (`changed` runs when the team or its status changes; returns the stop).
 */
export type Engine = SkillerApi & { close(): Promise<void>; followTeam(changed: () => void): () => void };

export function createEngine({ home, teamProtocol, host, fixturesDir, runsOn, log, t3Bin }: EngineOptions): Engine {
  let last: ScanResult | undefined;
  let workflowCache: WorkflowCache | undefined;
  let usedBy: Map<string, string[]> | undefined;
  let calls: Map<string, string[]> | undefined;
  let missingCalls: Map<string, string[]> | undefined;
  const readable = new Set<string>();

  const rescan = (): ScanResult => {
    last = scanHome(home);
    workflowCache = undefined;
    usedBy = undefined;
    calls = undefined;
    missingCalls = undefined;
    // Only what this scan found: a skill deleted since is no longer a file Skiller reads.
    readable.clear();
    for (const s of last.skills) for (const c of s.copies) readable.add(join(c.realPath, 'SKILL.md'));
    return last;
  };
  const current = (): ScanResult => last ?? rescan();
  const wfCache = (scan: ScanResult): WorkflowCache => (workflowCache ??= createWorkflowCache(scan));

  /** Which workflows call each skill: every skill of yours parsed as an entry, once per scan. */
  const built = createWorkflows({ home, scan: current });
  const map = (w: Parameters<typeof mapBuilt>[2]) => {
    const workflow = mapBuilt(current(), home, w);
    for (const n of workflow.nodes) if (n.path) readable.add(n.path);
    return workflow;
  };

  /** Which skills call each skill, and which each calls: every skill of yours parsed as an entry, once per scan. */
  const callMaps = (): { usedBy: Map<string, string[]>; calls: Map<string, string[]>; missing: Map<string, string[]> } => {
    // Scan first: a rescan forgets the maps, so they are built from the scan they belong to.
    const scan = current();
    if (!usedBy || !calls) {
      const cache = wfCache(scan);
      const by = new Map<string, string[]>();
      const out = new Map<string, string[]>();
      const lost = new Map<string, string[]>();
      for (const entry of scan.skills.filter(isYours)) {
        let nodes: string[];
        let gone: string[];
        try {
          const all = parseWorkflow(scan, entry.name, cache).nodes.filter((n) => n.kind === 'skill');
          nodes = all.filter((n) => !n.missing).map((n) => n.label);
          gone = all.filter((n) => n.missing).map((n) => n.label);
        } catch { continue; }
        const called = [...new Set(nodes.filter((n) => n !== entry.name))];
        if (called.length) out.set(entry.name, called);
        const absent = [...new Set(gone.filter((n) => n !== entry.name))];
        if (absent.length) lost.set(entry.name, absent);
        for (const n of called) by.set(n, [...(by.get(n) ?? []), entry.name]);
      }
      usedBy = by;
      calls = out;
      missingCalls = lost;
    }
    return { usedBy, calls, missing: missingCalls ?? new Map() };
  };
  const workflowsUsing = (name: string): string[] => [...(callMaps().usedBy.get(name) ?? []), ...built.using(name)];

  const life = createLifecycle({ home, host: host ?? homeTrashHost(home), scan: current, changed: () => { last = undefined; }, workflowsUsing });
  const evals = createEvals({ home, fixturesDir: fixturesDir ?? CHECKOUT_FIXTURES, scan: current, ...(runsOn ? { runsOn } : {}), ...(log ? { log } : {}), ...(t3Bin ? { t3Bin } : {}) });
  const checks = createChecks({ home, scan: current, ...(log ? { log } : {}), ...(t3Bin ? { t3Bin } : {}) });
  const proposals = createProposals({ home, skillDetail: life.skillDetail, planEdit: life.planEdit, failures: evals.failures, checkMisses: checks.misses, ...(log ? { log } : {}), ...(t3Bin ? { t3Bin } : {}) });
  let usageCache: UsageCache | undefined;
  const team = createTeam({ home, scan: current, plans: life, run: evals.run, evals: evals.evals, ...(teamProtocol ? { protocol: teamProtocol } : {}) });

  return {
    scan: async () => rescan(),
    workflows: async () => {
      // Only what is a map: playbooks, and skills that call other skills. A skill that calls nothing is just a skill.
      const scan = current();
      const routers = callMaps().calls;
      return [...built.entries(), ...listWorkflows(scan, scan.skills.filter(isYours).map((s) => s.name), wfCache(scan)).filter((e) => e.kind !== 'skill' || routers.has(e.skill))];
    },
    workflow: async (entry) => {
      if (typeof entry !== 'string') throw new Error('entry must be a skill name or <skill>/<playbook>.md');
      const id = builtId(entry);
      if (id !== null) {
        const w = readBuiltWorkflow(home, id);
        if (!w) throw new Error(`No workflow of yours called ${id}.`);
        return map(w);
      }
      const workflow = parseWorkflow(current(), entry);
      for (const n of workflow.nodes) readable.add(n.path);
      return workflow;
    },
    createWorkflow: async (input) => map(await built.create(input)),
    updateWorkflow: async (input) => map(await built.update(input)),
    deleteWorkflow: built.remove,
    restoreWorkflow: async (w) => map(await built.restore(w)),
    readSkillFile: async (path) => {
      current();
      if (typeof path !== 'string' || !readable.has(path)) throw new Error('Not a file Skiller found.');
      return readFile(path, 'utf8');
    },
    overview: async () => buildOverview(current(), team.overview(), readSettings(home).keptClashes, evals.summary()),
    skills: async () => allRecords(current(), team.overview().records, readLock(home)),
    library: life.library,
    skillDetail: async (name) => { const m = callMaps(); return { ...await life.skillDetail(name), calls: m.calls.get(name) ?? [], missingCalls: m.missing.get(name) ?? [] }; },
    settings: life.settings,
    updateSettings: life.updateSettings,
    onboarding: async () => readOnboarding(home),
    setOnboarding: async (input) => writeOnboarding(home, input),
    fetchRepo: life.fetchRepo,
    planAdd: life.planAdd,
    planCreate: life.planCreate,
    planSave: life.planSave,
    saveDraft: async (input) => { await life.saveDraft(input); return life.skillDetail(input.name); },
    planApplyDraft: life.planApplyDraft,
    editors: life.editors,
    openInEditor: life.openInEditor,
    editorChanges: life.editorChanges,
    planSync: life.planSync,
    planResolveDrift: life.planResolveDrift,
    planResolveClash: life.planResolveClash,
    planDelete: life.planDelete,
    applyPlan: life.applyPlan,
    retryFailed: life.retryFailed,
    undo: life.undo,
    history: life.history,
    proposeEdit: proposals.proposeEdit,
    proposal: proposals.proposal,
    skillProposals: proposals.skillProposals,
    askProposal: proposals.askProposal,
    discardProposal: proposals.discardProposal,
    planProposal: proposals.planProposal,
    check: checks.check,
    draftCheck: checks.draftCheck,
    saveCheckPrompts: checks.saveCheckPrompts,
    runCheck: checks.runCheck,
    compareAnswers: checks.compareAnswers,
    pickAnswer: checks.pickAnswer,
    cancelCheck: checks.cancelCheck,
    checks: checks.checks,
    workTest: evals.workTest,
    draftWorkTest: evals.draftWorkTest,
    saveWorkTasks: evals.saveWorkTasks,
    runWorkTest: evals.runWorkTest,
    usage: async () => {
      usageCache ??= readUsageCache(home);
      const before = new Map(usageCache);
      const u = await readUsage(home, { cache: usageCache });
      let cacheChanged = before.size !== usageCache.size;
      if (!cacheChanged) {
        for (const [k, v] of usageCache) {
          if (before.get(k) !== v) { cacheChanged = true; break; }
        }
      }
      if (cacheChanged) writeUsageCache(home, usageCache);
      // Only names that are skills here: a typed `/compact` is a command, not a skill.
      const names = new Set(current().skills.map((s) => s.name));
      return { days: u.days, sources: u.sources.map((s) => ({ ...s, label: s.source === 'claude-code' ? 'Claude Code' : 'Codex' })), skills: Object.fromEntries(Object.entries(u.skills).filter(([n]) => names.has(n))) };
    },
    agentSettings: evals.agentSettings,
    updateAgentSettings: evals.updateAgentSettings,
    evals: evals.evals,
    draftEval: evals.draftEval,
    studio: evals.studio,
    answerAgent: evals.answerAgent,
    askAgent: evals.askAgent,
    editSuite: evals.editSuite,
    discardDraft: evals.discardDraft,
    endDraft: evals.endDraft,
    testPlan: evals.testPlan,
    startTest: evals.startTest,
    approvalSummary: evals.approvalSummary,
    approveSuite: evals.approveSuite,
    startRun: evals.startRun,
    run: evals.run,
    trial: evals.trial,
    cancelRun: evals.cancelRun,
    scores: evals.scores,
    evidence: evals.evidence,
    reviewGrade: evals.reviewGrade,
    markTask: evals.markTask,
    addFailureAsTask: evals.addFailureAsTask,
    thresholds: evals.thresholds,
    setThresholds: evals.setThresholds,
    markBaseline: evals.markBaseline,
    compareRuns: evals.compareRuns,
    teamView: team.teamView,
    teamSync: team.teamSync,
    teamProbe: team.teamProbe,
    teamPair: team.teamPair,
    teamCancelProbe: team.teamCancelProbe,
    teamDisconnect: team.teamDisconnect,
    sharePreview: team.sharePreview,
    share: team.share,
    suggestPreview: team.suggestPreview,
    suggest: team.suggest,
    teamProposal: team.teamProposal,
    reviewProposal: team.reviewProposal,
    resubmitProposal: team.resubmitProposal,
    proposeUndo: team.proposeUndo,
    planGetCopy: team.planGetCopy,
    updatePreview: team.updatePreview,
    planTeamUpdate: team.planTeamUpdate,
    stopSharing: team.stopSharing,
    setMemberRole: team.setMemberRole,
    setEvalAccess: team.setEvalAccess,
    teamDevices: team.teamDevices,
    revokeDevice: team.revokeDevice,
    teamAudit: team.teamAudit,
    proposeTeamSuite: team.proposeTeamSuite,
    runTeamEval: team.runTeamEval,
    teamRun: team.teamRun,
    teamScores: team.teamScores,
    teamWorkflows: team.teamWorkflows,
    teamWorkflow: team.teamWorkflow,
    followTeam: team.follow,
    close: async () => { team.close(); await checks.close(); await proposals.close(); await evals.close(); },
  };
}
