// The engine's contract: SkillerApi, the one API the app (through IPC), the CLI and the team server call.
// Every input and output is JSON, so it crosses IPC and HTTP unchanged.
import type { Agent, BuiltWorkflow, Harness, ScanResult, Workflow, WorkflowEntry, WorkflowStep } from '../core/types.ts';
import type { Destination } from './agents.ts';
import type { Answers, SessionState, TranscriptEntry, WaitingQuestion } from './agent/backend.ts';
import type {
  AuditEvent, CodeCheck, EvalSuite, EvidenceState, GradeReview, Proposal, Provenance, Role, RunManifest, RunStatus, ScorePoint, SkillRecord, SuiteContent, TeamEvalSettings, TeamMemberView,
  TeamPermissions, TeamSkill, Trial, TrialEvent, TrialOutcome,
} from './model.ts';

export type SkillerApi = {
  /** Scans the home folder again and returns what it found. */
  scan(): Promise<ScanResult>;
  /** The workflows to pick from: the ones you built (`built:<id>`), then playbooks that run other playbooks (bug-fix first), then each skill's whole map. */
  workflows(): Promise<WorkflowEntry[]>;
  /** A workflow you built (`built:<id>`), or the one that starts at `entry` (a skill, or `<skill>/<path>.md` for a playbook), parsed from the last scan. */
  workflow(entry: string): Promise<Workflow>;
  /** Builds a workflow from your skills; its id comes from the title. Writes only `<home>/.skiller/workflows/<id>.json`. Returns its map. */
  createWorkflow(input: WorkflowInput): Promise<Workflow>;
  /** Changes a workflow you built (`id` or `built:<id>`); its id stays. Returns its map. */
  updateWorkflow(input: WorkflowInput & { id: string }): Promise<Workflow>;
  /** Deletes a workflow you built and returns what it held, for `restoreWorkflow` (Undo). Its eval suites and runs stay. */
  deleteWorkflow(id: string): Promise<BuiltWorkflow>;
  /** Undo a delete: puts the workflow back exactly as it was. Returns its map. */
  restoreWorkflow(workflow: BuiltWorkflow): Promise<Workflow>;
  /** Reads a SKILL.md that the last scan or workflow found. Any other path is refused. */
  readSkillFile(path: string): Promise<string>;
  /** The first screen: skills, evidence, reach, what needs you, workflows. From the last scan. */
  overview(): Promise<Overview>;
  /** Every skill as a record with its scope: your private ones and the team's. */
  skills(): Promise<SkillRecord[]>;

  // --- The skills lifecycle (slice 3). Every write is a plan first: a `plan…` call returns the exact operations,
  // `applyPlan` runs exactly that plan, by id. Nothing is written until then.

  /** What Skiller manages: each of your skills' source and whether Skiller installed it. From the last scan. */
  library(): Promise<LibrarySkill[]>;
  /** One skill for the detail drawer: content, files, install state per agent, workflows using it, history. */
  /** A skill of yours by name, or a built-in one by its id (`codex/pdf`). */
  skillDetail(name: string): Promise<SkillDetail>;
  settings(): Promise<Settings>;
  updateSettings(patch: Partial<Pick<Settings, 'newSkillFolder' | 'toolSkills'>>): Promise<Settings>;
  /** The first-launch tour: whether it shows, and the step it resumes at. */
  onboarding(): Promise<OnboardingView>;
  /** Moves the tour on, finishes or skips it, or (`active` at `welcome`) starts it again. */
  setOnboarding(input: { state: 'active' | 'done' | 'skipped'; step?: OnboardingStep }): Promise<OnboardingView>;
  /** Fetches a repository (repo, tree or blob URL, `owner/repo`, or `file://`) at a pinned commit and lists its skills. Runs nothing from the repo. */
  fetchRepo(url: string): Promise<FetchResult>;
  /** Installing skills from a fetch: one copy in `~/.skiller/sources/<name>`, linked into each destination. */
  planAdd(input: { fetchId: string; picks: { name: string; as?: string }[]; dests: Destination[] }): Promise<Plan>;
  /** A new skill: `<folder>/<name>/SKILL.md`, linked into each destination. */
  planCreate(input: { name: string; description: string; folder?: string; dests: Destination[]; /** What SKILL.md says under its title; a line to fill in when left out or blank. */ body?: string }): Promise<Plan>;
  /** Saving SKILL.md in the copy your agents load. Refused for imported skills: they use a draft. */
  planSave(input: { name: string; content: string }): Promise<Plan>;
  /** Keeps an edit of an imported skill as a draft in `~/.skiller/drafts/`, without touching the skill. */
  saveDraft(input: { name: string; content: string }): Promise<SkillDetail>;
  /** Applying a draft to the local copy. */
  planApplyDraft(name: string): Promise<Plan>;
  /** The apps a skill's folder can open in, and the one the picker shows first (the last used while it is still here). */
  editors(): Promise<EditorsView>;
  /**
   * Opens the skill's folder in `app` (an id from `editors()`; the picker's first one when left out), remembers it as
   * the last used, and remembers the folder's files, to show what changed on return.
   */
  openInEditor(name: string, app?: string): Promise<{ opened: string; app: EditorApp }>;
  /** The files changed since `openInEditor`, and the workflows that use the skill. */
  editorChanges(name: string): Promise<{ files: FileChange[]; workflows: string[]; revision: string }>;
  /** Links for your skills an agent can't load yet. `skills` and `dests` narrow it. */
  planSync(input: { skills?: string[]; dests?: Destination[] }): Promise<Plan>;
  /** Drift: `winner` (a copy's folder) stays; the other versions go to the Trash, replaced by links to it. */
  planResolveDrift(input: { name: string; winner: string }): Promise<Plan>;
  /** Clash: rename your copy, or keep both (recorded, so it stops asking). */
  planResolveClash(input: { name: string; action: 'keep' } | { name: string; action: 'rename'; copy: string; newName: string }): Promise<Plan>;
  /**
   * Delete: remove the skill from every agent (or only `dests`), whoever installed it, and with `source` move every
   * copy of it to the Trash. Undo puts it all back.
   */
  planDelete(input: { name: string; installs: boolean; source: boolean; dests?: Destination[] }): Promise<Plan>;
  /** Runs a plan from a `plan…` call, exactly as previewed. Returns the result per operation. */
  applyPlan(planId: string): Promise<ActionView>;
  /** Runs an action's failed operations again. */
  retryFailed(actionId: string): Promise<ActionView>;
  /** Reverses the latest action. */
  undo(actionId: string): Promise<ActionView>;
  /** The action log, newest first; `skill` narrows it. */
  history(skill?: string): Promise<ActionView[]>;

  // --- The agent proposes an edit to a skill of yours; you approve it as a diff. Nothing is written until a plan
  // from `planProposal` is applied, so History's Undo reverses it like any save.

  /** Starts the agent, read-only on a copy of the skill: your goal, and with `runId` that run's failed trials. */
  proposeEdit(input: { skill: string; goal: string; runId?: string | null; fromCheck?: boolean }): Promise<EditProposalView>;
  /** A proposal: the agent's progress, its why, and each changed file against the skill as it is now. */
  proposal(id: string): Promise<EditProposalView>;
  /** A skill's open proposals (drafting, ready, failed), newest first. */
  skillProposals(skill: string): Promise<EditProposalView[]>;
  /** Asks the agent to revise it. If the skill changed since, the agent reads it again. */
  askProposal(input: { id: string; message: string }): Promise<EditProposalView>;
  discardProposal(id: string): Promise<EditProposalView>;
  /** The save plan for a ready proposal. Refused for read-only and built-in skills, and when the skill changed since. */
  planProposal(id: string): Promise<Plan>;

  // --- "Does it fire?": the quick check on one skill (checks.ts). Prompts your agent gets in an empty folder with only
  // that skill installed; no test repository, no approval. Nothing is written to the skill.

  /** A skill's check: its prompts, the latest run, and the run before it on the same prompts. */
  check(skill: string): Promise<CheckView>;
  /** The agent drafts six prompts (three should load the skill, three shouldn't), read-only. Runs in the background. */
  draftCheck(skill: string, options?: { fresh?: boolean }): Promise<CheckView>;
  /** Saves prompts edited by hand. */
  saveCheckPrompts(input: { skill: string; prompts: CheckPrompt[] }): Promise<CheckView>;
  /** Runs every prompt as its own trial in the sandbox, under CHECK_LIMITS. Returns at once; `check` follows it.
   *  `others`: install your other skills beside it, so it competes for the agent's pick as in real use. */
  runCheck(skill: string, options?: { others?: boolean }): Promise<CheckView>;
  /** One prompt answered twice in the sandbox, with the skill installed and without, so you can judge the answers. */
  compareAnswers(input: { skill: string; prompt: string; others?: boolean }): Promise<CheckView>;
  /** Which answer of a comparison was better. */
  pickAnswer(input: { skill: string; prompt: string; pick: CheckPick }): Promise<CheckView>;
  /** Stops a run (finished prompts stay) or a draft. */
  cancelCheck(skill: string): Promise<CheckView>;
  /** Every skill with a check: its last score and the one before, for the Skills list. */
  checks(): Promise<CheckSummary[]>;
  /** Which skills your agents loaded in the last `days` (30), from the session logs on this computer. Read-only. */
  usage(options?: { days?: number }): Promise<UsageView>;

  // --- Sessions: what happened with your skills in each session (receipts.ts), and what an agent finds reading them
  // (session-review.ts). The receipts are free and exact: they come from the logs. The two reviews ask your agent.

  /** Your sessions of the last `days` (7), newest first, with the skills each was shown, loaded, and asked for but never got. */
  receipts(options?: { days?: number }): Promise<ReceiptsView>;
  /** One session in full. Throws a sentence when its log is gone. */
  receipt(id: string): Promise<ReceiptDetail>;
  /** Asks your agent whether the session followed a skill it loaded, step by step. Runs in the background; `receipt` follows it. */
  checkFollowed(input: { id: string; skill: string }): Promise<ReceiptDetail>;
  /** The last review of your sessions: skills that should have loaded, and requests you repeat that no skill covers. */
  sessionReview(): Promise<SessionReviewView>;
  /** Asks your agent to read the prompts you typed in the last `days` (30). Runs in the background; `sessionReview` follows it. */
  startSessionReview(options?: { days?: number }): Promise<SessionReviewView>;
  /** Stops the review that is going, or with `input` that one followed check, also when another Skiller on this computer started it. */
  cancelSessionReview(input?: { id: string; skill: string }): Promise<SessionReviewView>;
  /** Says whether a finding was right. A wrong one is hidden, and never found again. */
  judgeFinding(input: { id: string; right: boolean }): Promise<SessionReviewView>;
  /** Adds a missed prompt to the skill's own test as one that should load it, and returns that test. */
  addMissToTest(findingId: string): Promise<CheckView>;

  // --- "Does it do the job?": the work test on one skill (evals/work.ts), level 2 after the quick check. Three tasks
  // in plain words with "done when …", run on your agent in the sandbox. A work test is an eval suite with a done-when
  // judge: Run approves exactly the tasks and cap shown, by digest, then runs them; there is no other approval.

  /** A skill's work test: its draft or tasks, the run going, the latest result with the skill and without it. `suiteId` picks a suite other than the skill's own. */
  workTest(input: { skill: string; suiteId?: string }): Promise<WorkTestView>;
  /** The agent drafts three tasks, read-only, in the background; `workTest` follows it. A skill that has tasks keeps them: this only returns them. */
  draftWorkTest(input: { skill: string; suiteId?: string }): Promise<WorkTestView>;
  /** Saves tasks edited by hand. An approved version stays; the edit is a new draft that the next Run approves. */
  saveWorkTasks(input: { skill: string; suiteId?: string; tasks: WorkTaskInput[] }): Promise<WorkTestView>;
  /**
   * Run is the approval: approves exactly the version whose `digest` the view showed (its tasks and its cap), then
   * runs every task once. Refused when the tasks changed since. `without`: the same tasks with the skill left out.
   */
  runWorkTest(input: { skill: string; suiteId?: string; digest: string; without?: boolean }): Promise<WorkTestView>;

  // --- The built-in agent and evals (slice 5).

  /** Settings' agent card: T3 or an ACP agent, the model, which agents are installed here, what the sandbox covers. */
  agentSettings(): Promise<AgentSettingsView>;
  updateAgentSettings(input: { backend: 't3' | 'acp'; agent?: string | null; model?: string | null }): Promise<AgentSettingsView>;
  /** The Evals screen: suites and runs. Marks runs a restart cut off as interrupted first. */
  evals(): Promise<EvalsView>;
  /**
   * Opens Eval Studio on a target: its suite if it has one, else the agent starts drafting one (read-only).
   * `tasks`: how many seed tasks to draft, 1 to 12 (a quick draft is 3); left out, 6 to 8.
   */
  draftEval(target: EvalTarget, options?: { tasks?: number }): Promise<StudioView>;
  studio(suiteId: string): Promise<StudioView>;
  /** Answers a question the drafting agent waits on. */
  answerAgent(input: { suiteId: string; requestId: string; answers: Answers }): Promise<StudioView>;
  /** Asks the agent to revise the latest version. Its answer becomes the draft (a new version if the latest is approved). */
  askAgent(input: { suiteId: string; message: string }): Promise<StudioView>;
  /** Saves an inline edit. A draft changes in place; an approved version stays, and the edit becomes a new draft. */
  editSuite(input: { suiteId: string; version: number; content: SuiteContent }): Promise<StudioView>;
  /** Removes a draft version that was never approved. Null when the suite has no version left. */
  discardDraft(input: { suiteId: string; version: number }): Promise<StudioView | null>;
  /** Stops the drafting agent's session. */
  endDraft(suiteId: string): Promise<StudioView>;
  /** What Test draft will do and where, shown before it starts. */
  testPlan(input: { suiteId: string; version: number }): Promise<TestPlanView>;
  /** Test draft: each reference solution against its code checks, then one trial to measure time and cost. Never counts. */
  startTest(input: { suiteId: string; version: number }): Promise<StudioView>;
  /** What approving binds: target revisions, where it runs, tools and limits, pass policy, warnings, and the digest. */
  approvalSummary(input: { suiteId: string; version: number }): Promise<ApprovalSummary>;
  /** Approves exactly the version whose digest the summary showed; refused if it changed since. */
  approveSuite(input: { suiteId: string; version: number; digest: string }): Promise<StudioView>;
  /** Starts a run of an approved suite in the sandbox: one trial, or every task × trials per task. */
  startRun(input: { suiteId: string; version: number; scope: 'one' | 'all' }): Promise<RunView>;
  run(runId: string): Promise<RunView>;
  /** One trial, with the Agree / Disagree notes kept beside its model grades. */
  trial(input: { runId: string; task: string; attempt: number }): Promise<TrialView>;
  /** Stops a run. Finished trials stay: a partial run, never a pass. */
  cancelRun(runId: string): Promise<RunView>;

  // --- Runs and score over time (slice 6).

  /** A target's suite and its score over time: a point per run, cohort gaps, skill revision ticks. */
  scores(target: EvalTarget): Promise<ScoreView>;
  /** Each of your skills' evidence: untested, pass, fail or stale, per suite that covers it. */
  evidence(): Promise<SkillEvidence[]>;
  /** Agree or Disagree with one model grade, with a note. Kept beside the grade; the grade never changes. */
  reviewGrade(input: { runId: string; task: string; attempt: number; criterion: string; verdict: 'agree' | 'disagree'; note: string }): Promise<TrialView>;
  /** Validate a task, or move a validated task that passes reliably to the regression suite. Makes a draft to approve. */
  markTask(input: { suiteId: string; task: string; action: 'validate' | 'regression' }): Promise<StudioView>;
  /** A failed trial as a new task in the suite's draft, to grow the suite. */
  addFailureAsTask(input: { runId: string; task: string; attempt: number }): Promise<StudioView>;

  // --- Before and after (evals/compare.ts): numbers that say whether a change helped.

  /** A suite's pass thresholds: yours once you set them, else Skiller's proposal. Not part of the suite's digest. */
  thresholds(suiteId: string): Promise<ThresholdsView>;
  /** Sets some or all thresholds. Ratios are 0–1; minutes and dollars are per trial. Never needs re-approval. */
  setThresholds(input: { suiteId: string } & Partial<ThresholdValues>): Promise<ThresholdsView>;
  /** Marks a complete run as the baseline "before" run, or clears it with null. */
  markBaseline(input: { suiteId: string; runId: string | null }): Promise<RunCompare>;
  /** Two runs side by side: each metric against its threshold, the deltas, a verdict, changed skills, flipped tasks. */
  compareRuns(input: { suiteId: string; before?: string; after?: string }): Promise<RunCompare>;

  // --- The team (slice 7). Every write is checked again on the server, whatever the app shows.

  /** The team as this Mac sees it: status, team skills with their state here, the Inbox, permissions. Syncs first when it can. */
  teamView(): Promise<TeamView>;
  /** Reads the team again now (Retry after offline). */
  teamSync(): Promise<TeamView>;
  /** Connect, step 1: reaches the address, reads its certificate and shows the three words. Sends no secret. */
  teamProbe(input: { address: string; code: string }): Promise<TeamProbe>;
  /** Connect, step 2, after you said the words match: sends the code and keeps this device's key. */
  teamPair(input: { probeId: string; code: string }): Promise<TeamPairOutcome>;
  teamCancelProbe(probeId: string): Promise<void>;
  /** Unpairs this Mac: revokes its device when the server answers. Your copies of team skills stay. */
  teamDisconnect(): Promise<{ revoked: boolean }>;
  /** Exactly which files Share would send, with warnings for likely secrets. Nothing is sent. */
  sharePreview(name: string): Promise<SharePreview>;
  /** Shares the previewed files as a proposal another owner or admin approves. Refused if they changed since. */
  share(input: { name: string; note?: string; revision: string }): Promise<Proposal>;
  /** Your copy of a team skill against the version it is based on. */
  suggestPreview(name: string): Promise<SuggestPreview>;
  /** Sends your copy as a suggested change, optionally with one of your runs as eval evidence. */
  suggest(input: { name: string; note?: string; runId?: string | null }): Promise<Proposal>;
  /** A proposal with its diff, whether the team moved on since (stale), and whether you may review it. */
  teamProposal(id: string): Promise<ProposalView>;
  reviewProposal(input: { id: string; action: 'approve' | 'reject' | 'request-changes'; note?: string }): Promise<Proposal>;
  /** Edit & resubmit: the author's copy now, on the team's current version. */
  resubmitProposal(input: { id: string; note?: string }): Promise<Proposal>;
  /** Undo after approval: a reversal proposal against the current team version. */
  proposeUndo(input: { name: string; note?: string }): Promise<Proposal>;
  /** Get a copy: installs the team version on this Mac, as a plan to preview. */
  planGetCopy(name: string): Promise<Plan>;
  /** Team vN · installed here vM · local edits, and the diff from your copy to the team's. */
  updatePreview(name: string): Promise<UpdatePreview>;
  /** Apply the team version (the copy here goes to the Trash), or keep the copy as a private fork. */
  planTeamUpdate(input: { name: string; action: 'apply' | 'fork' }): Promise<Plan>;
  stopSharing(name: string): Promise<TeamView>;
  setMemberRole(input: { member: string; role: 'admin' | 'member' }): Promise<TeamView>;
  setEvalAccess(input: { member: string; allowed: boolean }): Promise<TeamView>;
  teamDevices(): Promise<TeamDevice[]>;
  revokeDevice(id: string): Promise<TeamDevice[]>;
  teamAudit(): Promise<AuditEvent[]>;
  /** Proposes one of your suites as a team suite (its skills must be team skills). */
  proposeTeamSuite(input: { suiteId: string; note?: string }): Promise<Proposal>;
  /** Runs a team suite on the team server, with its agent. Refused with the reason per decision 2. */
  runTeamEval(input: { suiteId: string; scope: 'one' | 'all' }): Promise<RunView>;
  teamRun(runId: string): Promise<RunView>;
  teamScores(target: EvalTarget): Promise<ScoreView>;
  /** The team's workflows, as the server's engine reads them from its shared skills. Every member reads them. */
  teamWorkflows(): Promise<WorkflowEntry[]>;
  teamWorkflow(entry: string): Promise<Workflow>;
};

export type ApiMethod = keyof SkillerApi;

/** Every method, once: a missing or extra name fails the type check. Calls from outside are checked against it. */
const METHODS: Record<ApiMethod, true> = {
  scan: true, workflows: true, workflow: true, createWorkflow: true, updateWorkflow: true, deleteWorkflow: true, restoreWorkflow: true, readSkillFile: true, overview: true, skills: true,
  library: true, skillDetail: true, settings: true, updateSettings: true, onboarding: true, setOnboarding: true, fetchRepo: true, planAdd: true, planCreate: true,
  planSave: true, saveDraft: true, planApplyDraft: true, editors: true, openInEditor: true, editorChanges: true, planSync: true,
  planResolveDrift: true, planResolveClash: true, planDelete: true, applyPlan: true, retryFailed: true, undo: true, history: true,
  proposeEdit: true, proposal: true, skillProposals: true, askProposal: true, discardProposal: true, planProposal: true,
  check: true, draftCheck: true, saveCheckPrompts: true, runCheck: true, compareAnswers: true, pickAnswer: true, cancelCheck: true, checks: true, usage: true,
  receipts: true, receipt: true, checkFollowed: true, sessionReview: true, startSessionReview: true, cancelSessionReview: true, judgeFinding: true, addMissToTest: true,
  workTest: true, draftWorkTest: true, saveWorkTasks: true, runWorkTest: true,
  agentSettings: true, updateAgentSettings: true, evals: true, draftEval: true, studio: true, answerAgent: true, askAgent: true, editSuite: true,
  discardDraft: true, endDraft: true, testPlan: true, startTest: true, approvalSummary: true, approveSuite: true, startRun: true, run: true, trial: true,
  cancelRun: true, scores: true, evidence: true, reviewGrade: true, markTask: true, addFailureAsTask: true,
  thresholds: true, setThresholds: true, markBaseline: true, compareRuns: true,
  teamView: true, teamSync: true, teamProbe: true, teamPair: true, teamCancelProbe: true, teamDisconnect: true, sharePreview: true, share: true,
  suggestPreview: true, suggest: true, teamProposal: true, reviewProposal: true, resubmitProposal: true, proposeUndo: true, planGetCopy: true,
  updatePreview: true, planTeamUpdate: true, stopSharing: true, setMemberRole: true, setEvalAccess: true, teamDevices: true, revokeDevice: true,
  teamAudit: true, proposeTeamSuite: true, runTeamEval: true, teamRun: true, teamScores: true,
  teamWorkflows: true, teamWorkflow: true,
};

export const isApiMethod = (name: unknown): name is ApiMethod => typeof name === 'string' && Object.hasOwn(METHODS, name);

/** An agent that loads skills, and the folders it reads them from. */
export type AgentCoverage = {
  agent: Exclude<Agent, 'shared'>;
  label: string;
  /** The folders this agent loads skills from, under home. */
  reads: string[];
  /** in-use: one of its folders is on this Mac. Agents with none are left out. */
  state: 'in-use';
  /** Your skills this agent can load, out of `total`. */
  loadable: number;
  total: number;
  /** Your skills this agent can't load. */
  missing: string[];
};

/** One row of Needs you, in the plan's order: failing (and errored runs), drift or clash, inbox, team updates, untested. */
export type NeedRow =
  | { kind: 'failing'; skill: string; text: string; run: string }
  | { kind: 'errored'; skill: string; text: string; run: string }
  | { kind: 'drift'; skill: string; text: string }
  | { kind: 'clash'; skill: string; text: string }
  | { kind: 'inbox'; text: string; count: number }
  | { kind: 'team-update'; skill: string; text: string }
  | { kind: 'untested'; text: string; count: number };

/** A workflow on the Overview strip: its latest score, a sparkline, and stale when a skill changed since that run. */
export type OverviewWorkflow = {
  /** The workflow entry (`<skill>/<playbook>.md`) to open on Workflows. */
  id: string;
  title: string;
  suite: string;
  latest: ScorePoint | null;
  /** Completion (passed ÷ ran) of the latest runs, oldest first; partial runs marked. */
  spark: { completion: number | null; partial: boolean }[];
  stale: boolean;
};

/** What the Overview's evals parts need, computed by the evals half of the engine. */
export type EvalsSummary = {
  evidence: SkillEvidence[];
  needs: NeedRow[];
  workflows: OverviewWorkflow[];
  suites: number;
  /** The agents and models the evidence comes from: "Scripted agent · scripted". */
  models: string[];
};

/**
 * The footer Team tile: Connect when unpaired; `acme · up`; `offline · synced 14m ago` (team actions wait, private
 * work goes on); `not paired` when the server refused this Mac's key (revoked, or you left the team).
 */
export type TeamStatus =
  | { state: 'unpaired' }
  | { state: 'up' | 'offline' | 'mismatch' | 'connecting' | 'not-paired'; team: string; address: string; member: { id: string; name: string; role: Role }; syncedAt: string | null; error: string | null };

export type Overview = {
  home: string;
  scannedAt: string;
  /** The agent folders the scan looked in, and how many are on this Mac. */
  folders: { checked: number; found: number };
  /** Your skills (user and claude.ai installs; not plugin, system or catalog ones) and the team's. */
  skills: { total: number; private: number; shared: number; team: number };
  /** Missing evidence is untested, never bad health. */
  evidence: { tested: number; pass: number; fail: number; stale: number; untested: number; suites: number; models: string[] };
  /** Your skills every agent you use can load. Agents Skiller can't check don't count. */
  reach: { loadable: number; total: number; agents: AgentCoverage[] };
  /** At most five rows; `more` counts the ones left out; `urgent` counts every row but untested, shown or not. */
  needsYou: { rows: NeedRow[]; more: number; urgent: number };
  inbox: number;
  workflows: OverviewWorkflow[];
  team: TeamStatus;
};

// --- Workflows you build

/** What you give to build or change a workflow: a title, the entry skill, and the skills it calls in order. */
export type WorkflowInput = { title: string; description?: string; entry: string; steps: WorkflowStep[] };

// --- The skills lifecycle

/** Skills that came with a tool rather than from you, by how they got there. */
export type ToolSkillKind = 'plugin' | 'system' | 'synced' | 'catalog';
export const TOOL_SKILL_KINDS: readonly ToolSkillKind[] = ['plugin', 'system', 'synced', 'catalog'];
/** `toolSkills`: the kinds of tool skills you chose to see. Empty by default: Skiller shows only your own skills. */
export type Settings = { newSkillFolder: string | null; keptClashes: string[]; toolSkills: ToolSkillKind[] };

/** The first-launch tour, in order. */
export const ONBOARDING_STEPS = ['welcome', 'skills', 'agents', 'check'] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];
/** new: never started (no file, a home Skiller hasn't used). show: the tour opens at `step` on launch. */
export type OnboardingView = { state: 'new' | 'active' | 'done' | 'skipped'; step: OnboardingStep; show: boolean };

/** One of your skills as Skiller manages it. */
export type LibrarySkill = {
  name: string;
  /** Where it came from, in words: `example/skills`, `local`, a folder. Null when nobody knows. */
  sourceLabel: string | null;
  /** Skiller installed it (it is in `~/.skiller/lock.json`). */
  managed: boolean;
  /** Skiller made its source folder, so it may move it to the Trash. */
  owned: boolean;
  imported: boolean;
  keptClash: boolean;
  /** Whether an agent may load it by itself, or only when you name it. */
  loading: SkillLoading;
};

/**
 * One destination's state for a skill. linked: a link to the skill's copy. copied: a real folder, same content.
 * source: the skill's own folder sits here. via: the agent loads it from another folder it reads. missing: the agent
 * can't load it. drifted: a different version is here.
 */
type InstallState = 'linked' | 'copied' | 'source' | 'via' | 'missing' | 'drifted';

export type InstallRow = {
  dest: Destination;
  label: string;
  path: string;
  state: InstallState;
  /** Skiller made this install. False with a present install: foreign, read-only. */
  managed: boolean;
  /** For `via`: the folder it loads from. For others: a word on the detail (a broken link, a clash). */
  note: string | null;
};

export type ClashCopy = { path: string; lineage: string; kinds: string[]; renamable: boolean; why: string | null };

export type SkillDetail = {
  name: string;
  /** The agent that ships it: a built-in skill, read-only, never synced or merged with yours. */
  builtIn?: Harness;
  description: string;
  provenance: Provenance;
  sourceLabel: string | null;
  /** The copy your agents load (the source for a skill Skiller manages). */
  source: string | null;
  managed: boolean;
  owned: boolean;
  /** Added from GitHub: edits go to a draft first. */
  imported: boolean;
  /** Why the in-app editor is read-only, or null when it can save. */
  readOnly: string | null;
  files: string[];
  content: string;
  draft: string | null;
  installs: InstallRow[];
  workflows: string[];
  /** Skills this one calls (a router), from its map: its Map tab. The engine fills it; the lifecycle leaves it empty. */
  calls: string[];
  /** Skills it calls that aren't installed here: the map counts them as missing. */
  missingCalls: string[];
  history: ActionView[];
  clash: { kept: boolean; copies: ClashCopy[] } | null;
};

/** A skill found in a fetched repository. */
type FoundSkill = {
  name: string;
  description: string;
  /** Its folder in the repository. */
  path: string;
  skillMd: string;
  files: number;
  /** Symbolic links in its folder: never copied. */
  links: number;
  /** A problem that stops it installing (no description, a bad name). */
  problem: string | null;
  /** You already have a skill by this name: where yours came from and its SKILL.md, to compare. */
  clash: { source: string; path: string; skillMd: string } | null;
};

export type FetchResult = { id: string; url: string; display: string; commit: string; skills: FoundSkill[] };

export type FileChange = { path: string; change: 'added' | 'modified' | 'removed' };

/** An app a folder can open in. `path`: the `.app` on disk (null for the file manager and stubbed apps); `icon`: a data URL. */
export type EditorApp = { id: string; name: string; kind: 'editor' | 'terminal' | 'files'; path: string | null; icon: string | null };
/** The "Open in" picker: the apps on this machine, the file manager last, and the id of the one shown first. */
export type EditorsView = { apps: EditorApp[]; chosen: string };

/** One filesystem operation. Paths are absolute and always inside home. */
export type Op =
  | { kind: 'copy-dir'; from: string; path: string }
  | { kind: 'write-file'; path: string; content: string }
  | { kind: 'link'; path: string; to: string }
  | { kind: 'unlink'; path: string; to: string }
  | { kind: 'trash'; path: string }
  | { kind: 'move'; from: string; path: string }
  | { kind: 'restore'; from: string; path: string }
  /** Shown, never run: what a plan leaves alone and why. */
  | { kind: 'skip'; path: string | null; reason: string }
  /** Changes only Skiller's own records. */
  | { kind: 'record'; text: string };

/** How a successful operation changes Skiller's lock. */
type LockEffect =
  | { type: 'source'; source: string; owned: boolean; provenance: Provenance }
  | { type: 'install'; dest: Destination; path: string; how: 'link' | 'copy'; source: string; provenance: Provenance }
  | { type: 'uninstall'; path: string }
  | { type: 'drop' }
  | { type: 'rename'; to: string; source: string }
  | { type: 'keep-clash' }
  | { type: 'draft-applied' }
  /** Apply locally undone: the draft it used is back, unless a newer one was saved since. */
  | { type: 'draft-back'; content: string };

/** An operation in a plan: which skill, which target it counts for (an agent, Source, Skiller), its lock effect. */
export type PlannedOp = Op & {
  skill: string;
  target: string;
  /** If it fails, the rest of this skill's operations don't run (the source they link to isn't there). */
  blocking?: boolean;
  effect?: LockEffect;
};

export type PlanKind = 'add' | 'create' | 'save' | 'apply-draft' | 'sync' | 'resolve-drift' | 'resolve-clash' | 'delete' | 'undo' | 'team-install' | 'team-update' | 'fork';

export type Plan = {
  id: string;
  kind: PlanKind;
  title: string;
  skills: string[];
  ops: PlannedOp[];
  notes: string[];
  changedFiles: FileChange[];
  workflows: string[];
  /** The skill to select once it is applied. */
  select: string | null;
  /** Folders the plan moves to the Trash that sit inside a git repository: the app warns before it runs. */
  repos: { path: string; repo: string; dirty: boolean }[];
  /** A removal that leaves the skill's folder: that folder. Its note comes first in `notes`, and is no news. */
  kept?: string;
};

export type OpResult = { ok: boolean; skipped: boolean; error: string | null };

/** An applied plan as the History and the result view see it. */
export type ActionView = {
  id: string;
  at: string;
  kind: PlanKind;
  title: string;
  skills: string[];
  ops: PlannedOp[];
  results: OpResult[];
  failed: number;
  undoOf: string | null;
  undoneBy: string | null;
  /** The latest action, not undone and not an undo itself. */
  canUndo: boolean;
  select: string | null;
};

// --- The built-in agent and evals

type AgentChoiceView = {
  id: string;
  name: string;
  command: string;
  installed: boolean;
  /** What's missing for it to run here, in a sentence. */
  missing: string | null;
  custom: boolean;
  /** The model API hosts a sandboxed trial may reach through Skiller's proxy. */
  apiHosts: string[];
  model: string | null;
};

export type AgentSettingsView = {
  backend: 't3' | 'acp';
  /** Someone chose the backend (`agent.json` names it); false: T3 Code by default, never picked. */
  configured: boolean;
  agent: string | null;
  agents: AgentChoiceView[];
  t3: { installed: boolean; path: string | null; model: string | null };
  /** Who runs trials, in the sandbox: the picked agent, or with T3 picked the first installed here; null when none can. */
  trialAgent: string | null;
  /** `<home>/.skiller/agent.json`, where agents of your own are added. */
  file: string;
  sandbox: { available: boolean; covers: string[]; doesNotCover: string[] };
};

/** What a suite is for: a workflow (`<skill>/<playbook>.md`, or a skill's whole map) or one skill. */
export type EvalTarget = { kind: 'workflow' | 'skill'; id: string };

/** The drafting agent's conversation, as Eval Studio's left pane shows it. */
type StudioAgent = {
  label: string;
  model: string | null;
  /** ended: no session is open (it finished, or Skiller restarted); the conversation is what was kept. */
  status: SessionState['status'] | 'ended';
  error: string | null;
  entries: TranscriptEntry[];
  live: SessionState['live'];
  waiting: WaitingQuestion[];
  costUsd: number | null;
  /** The session in its own app (a T3 Code thread), to open beside Skiller; null when there is none. */
  link: string | null;
};

export type TestView = {
  version: number;
  digest: string;
  /** The test is of the version's content as it is now. False: it tested an earlier draft. */
  current: boolean;
  status: 'running' | 'done' | 'errored';
  startedAt: string;
  endedAt: string | null;
  refs: { task: string; status: 'ok' | 'failed' | 'untested'; detail: string }[];
  trial: { task: string; outcome: TrialOutcome; seconds: number | null; costUsd: number | null; reason: string | null } | null;
  /** Unknown is null, never zero. */
  estimate: { trialSeconds: number | null; trialUsd: number | null; runMinutes: number | null; runUsd: number | null };
  error: string | null;
};

export type StudioView = {
  suiteId: string;
  target: { kind: EvalTarget['kind']; id: string; title: string };
  /** The latest version; null until the agent's first draft arrives. */
  suite: EvalSuite | null;
  versions: { version: number; status: EvalSuite['status']; digest: string }[];
  /** The suite as lines, and the version it was edited from, for the v1 → v2 diff. */
  lines: string[];
  previous: { version: number; lines: string[] } | null;
  agent: StudioAgent;
  /** Why the agent's last reply didn't become a draft. */
  draftError: string | null;
  /** Per task: ref ok, failed, or untested (from a Test draft of this exact content). */
  refs: Record<string, 'ok' | 'failed' | 'untested'>;
  test: TestView | null;
  runs: RunRow[];
  /** What one trial takes, from this version's Test draft or else the suite's latest run. Null parts are unknown. */
  perTrial: { seconds: number | null; usd: number | null; from: 'test' | 'run' } | null;
};

/** An edit the agent proposes to one of your skills. `applied`: the skill holds exactly the proposed files. */
export type EditProposalView = {
  id: string;
  skill: string;
  goal: string;
  /** The run whose failed trials the agent was given. */
  runId: string | null;
  createdAt: string;
  status: 'drafting' | 'ready' | 'failed' | 'applied' | 'discarded';
  agent: StudioAgent;
  /** The agent's short reason for the change. */
  why: string | null;
  /** Each file the proposal changes, against the skill as it is now. */
  files: FileDiff[];
  /** Why the agent's reply can't be approved, in plain words. */
  error: string | null;
  /** Set when the skill changed since the agent read it: approving is refused. */
  stale: string | null;
};

export type TestPlanView = {
  suiteId: string;
  version: number;
  host: string;
  agent: string;
  model: string | null;
  sandbox: string[];
  tools: string[];
  limits: SuiteContent['limits'];
  steps: string[];
  /** Why it can't run as asked (T3, no sandbox), or null. */
  blocked: string | null;
};

export type ApprovalSummary = {
  suiteId: string;
  version: number;
  digest: string;
  target: { title: string; revisions: { name: string; drafted: string; now: string | null }[] };
  where: string;
  sandbox: string[];
  agent: string;
  tools: string[];
  limits: SuiteContent['limits'];
  passPolicy: SuiteContent['passPolicy'];
  tasks: { should: number; shouldNot: number; refOk: number; refUntested: number };
  trialsPerTask: number;
  rubric: { criterion: string; weight: number; required: boolean }[];
  /** The code checks each trial is judged on, in a fixed order: how many of the tasks run each. A trial fails on any one. */
  checks: { check: CodeCheck; tasks: number }[];
  /** Problems to read before approving. */
  warnings: string[];
  /** What hasn't been checked yet; approving without it is fine. */
  notes: string[];
};

export type RunRow = {
  id: string;
  number: number;
  suite: string;
  version: number;
  status: RunStatus;
  partial: boolean;
  createdAt: string;
  counts: { scheduled: number; completed: number; passed: number; failed: number; infraErrors: number };
  /** Tasks done of the tasks in the run, as its result counts them ("3/3 done"): most of a task's tries that ran passed. */
  tasks: { done: number; of: number };
  spendUsd: number | null;
  agent: string;
  model: string | null;
  host: string;
  /** Pass or fail against the suite's pass policy, as the run page says; null with none (partial, smoke, errored). */
  verdict: 'pass' | 'fail' | null;
  /** A one-trial run: a smoke test, not evidence. */
  smoke: boolean;
  /** A run without the skill: a baseline, never evidence about it. */
  without: boolean;
};

type SuiteRow = {
  id: string;
  title: string;
  targetKind: EvalTarget['kind'];
  /** 0 while the agent is still drafting its first version. */
  version: number;
  /** `drafting`: the agent is writing the first version; open it to follow along. */
  status: EvalSuite['status'] | 'drafting';
  /** An earlier approved version runs while the latest is a draft; null when the latest is approved or none is. */
  approved: number | null;
  tasks: number;
  /** The skills it installs in a trial: the skill, or the workflow's skills. */
  skills: string[];
  where: string;
  lastRun: RunRow | null;
  /** When its latest version was made; null while the agent drafts the first. */
  updatedAt: string | null;
};

export type EvalsView = { suites: SuiteRow[]; runs: RunRow[]; sandbox: boolean };

/**
 * One try in a result's grid. `seconds` and `costUsd` as the try reported them (null: unknown, never zero), `startedAt`
 * for a running try's clock, `doneWhen` the judge's Done when grade of 4 ('unknown': it couldn't tell). Absent before it ran.
 */
type GridCell = { attempt: number; outcome: TrialOutcome | 'not-run'; seconds?: number | null; costUsd?: number | null; startedAt?: string | null; doneWhen?: number | 'unknown' | null };

/** Why a task's trials failed, from one failed trial: a failed code check, else the trial's own reason, else its lowest rubric grade. */
export type TaskWhy =
  | { kind: 'check'; check: CodeCheck; detail: string }
  | { kind: 'reason'; text: string }
  | { kind: 'criterion'; criterion: string; score: number };

export type TrialView = Trial & { reviews: GradeReview[] };

/** One suite's evidence about a skill: its state, and the run it comes from. */
export type SuiteEvidence = {
  suiteId: string;
  title: string;
  targetKind: EvalTarget['kind'];
  /** The approved version. */
  version: number;
  state: EvidenceState;
  /** The latest run with a verdict, the one the state comes from. */
  point: ScorePoint | null;
  /** That run's tasks done of its tasks ("3/3 done"); null with no such run. */
  tasks: { done: number; of: number } | null;
  agent: string | null;
  /** The skill's revision in that run, and on disk now. */
  tested: string | null;
  current: string | null;
};

/** A skill's evidence: one state to count, and the breakdown per suite (several suites: "Multiple suites"). */
export type SkillEvidence = { skill: string; state: EvidenceState; suites: SuiteEvidence[] };

export type ScoreView = {
  target: EvalTarget & { title: string };
  /** The target's suite: its latest version, and the approved one runs use. Null before any draft. */
  suite: { id: string; version: number; status: EvalSuite['status']; approved: number | null; passPolicy: SuiteContent['passPolicy']; trials: number } | null;
  /** A run of this suite that is going now. */
  running: string | null;
  /** Oldest first. Errored runs are in the table, not on the plots. */
  points: ScorePoint[];
  gaps: ScoreGap[];
  ticks: ScoreTick[];
  /** Each skill's revision on disk now. */
  current: Record<string, string | null>;
};

export type RunView = {
  manifest: RunManifest;
  /** What the suite tests: a workflow or a skill. Null when the suite version is gone. */
  target: EvalTarget | null;
  status: RunStatus;
  partial: boolean;
  note: string | null;
  counts: RunRow['counts'];
  spendUsd: number | null;
  /** `why`: set when a trial of the task failed; `more`: its other reasons, each once. */
  grid: { task: string; title: string; cells: GridCell[]; why: TaskWhy | null; more: TaskWhy[] }[];
  /** From the start to the last update. */
  seconds: number;
  /** Skills whose revision changed between the suite's approval and this run. */
  changed: string[];
  /** The rubric's criteria by id, to name a trial's grades. */
  criteria: Record<string, string>;
  /** The run's point: completion, rubric, pass@3, pass^3, its cohort and verdict. Null while it runs. */
  score: ScorePoint | null;
  /** Each rubric criterion's own score over the trials that ran, in the suite's order. Empty while it runs. */
  criterionScores: CriterionScore[];
  /** With the previous comparable run (same cohort), or why there is none. Null while it runs. */
  compare: Comparison | null;
  /** Each skill's revision on disk now, to tell what changed since this run. */
  current: Record<string, string | null>;
  /** Per task: the task as the suite has it now (validated, class), and whether it passed reliably in this run. */
  tasks: { task: string; title: string; validated: boolean; class: 'capability' | 'regression'; reliable: boolean; inSuite: boolean }[];
  /** Why trials failed: each code check that failed, in how many trials, with one trial's detail. Most common first. */
  /** Failed checks, most common first, with each distinct detail the trials saw and in how many. */
  failures: { check: CodeCheck; trials: number; details: { text: string; trials: number }[] }[];
  /** Each code check the trials ran, in their order: in how many trials it passed. Empty while the run goes. */
  checks: { check: CodeCheck; passed: number; ran: number }[];
};

// --- Score over time (evals/scores.ts)

/** Where the cohort changes, before run `before`, and what changed. */
export type ScoreGap = { before: string; label: string };
/** Where a skill in the workflow changed revision. */
export type ScoreTick = { run: string; skill: string; from: string; to: string };

/** One rubric criterion over a run: `met` of `scored` trials scored it 3 or 4 of 4; `unknown`: the judge couldn't tell. */
export type CriterionScore = { id: string; criterion: string; required: boolean; weight: number; scored: number; met: number; unknown: number; average: number | null };

export type TaskTally = { task: string; passed: number; ran: number; errored: number };

export type Comparison =
  | {
    comparable: true;
    with: { run: string; number: number; status: ScorePoint['status'] };
    changed: { skill: string; from: string | null; to: string | null }[];
    was: Pick<ScorePoint, 'completion' | 'rubric'>;
    flipped: { task: string; was: TaskTally; now: TaskTally; to: 'pass' | 'fail' }[];
  }
  /** `first`: no earlier run of the suite at all, so there is nothing to say. */
  | { comparable: false; reason: string; first: boolean };

// --- Before and after (evals/compare.ts)

/** What a run is measured on. Ratios are 0–1; minutes and dollars are medians per trial. */
export type MetricKey = 'completion' | 'requiredCriteria' | 'qaProof' | 'noWeakenedTests' | 'shouldNotRefused' | 'minutesPerTrial' | 'costPerTrialUsd';

/**
 * One metric of one run. `value` is null when it isn't measured (no task has the check, nothing was graded, no
 * cost was reported): never zero. `count` is the fraction behind a ratio; `note` says what was left out.
 */
export type RunMetric = { value: number | null; count: { hit: number; of: number } | null; note: string | null };

export type RunMetrics = {
  run: string;
  number: number;
  date: string;
  status: ScorePoint['status'];
  /** A complete run of every task: only these count as passing. */
  counts: boolean;
  cohort: string;
  revisions: Record<string, string>;
  metrics: Record<MetricKey, RunMetric>;
  /**
   * Trials that passed every check (QA proof too), of the trials that ran, and the run's verdict against the suite's
   * pass policy: the number the score strip and the run page show. Beside the thresholds; it has none of its own.
   */
  allChecks: { passed: number; ran: number; verdict: ScorePoint['verdict'] };
  /** Trials that loaded at least one of the target's skills, of the trials that ran. */
  skillsLoaded: { trials: number; of: number };
  /**
   * The rubric score, 0–100 (null when nothing was graded), with its trial counts. `unknown` trials are "not fully
   * scored": the judge said it can't tell on at least one criterion. Shown beside the thresholds; it has none of its own.
   */
  rubric: ScorePoint['rubric'];
  /**
   * Why a ratio fell short, in one line, from the trials that missed it: the most common failing check or criterion,
   * with its detail only when every failing trial shares it, else each distinct detail and how many trials had it.
   */
  why: Partial<Record<MetricKey, string>>;
};

export type ThresholdValues = {
  completion: number;
  requiredCriteria: number;
  qaProof: number;
  noWeakenedTests: number;
  shouldNotRefused: number;
  maxMinutesPerTrial: number;
  maxCostPerTrialUsd: number;
};

export type Thresholds = ThresholdValues & { proposedBy: 'skiller' | 'you'; updatedAt: string | null };

/** `proposal`: still Skiller's proposal, never set by you. */
export type ThresholdsView = Thresholds & { suiteId: string; proposal: boolean };

/** A metric against its threshold. `not counted`: it would pass, but the run is partial, errored or one trial. */
export type MetricCheck = 'pass' | 'fail' | 'not measured' | 'not counted';

export type CompareSide = RunMetrics & { checks: Record<MetricKey, MetricCheck>; passes: number; measured: number };

export type CompareRow = { key: MetricKey; before: RunMetric | null; after: RunMetric | null; beforeCheck: MetricCheck | null; afterCheck: MetricCheck | null; delta: number | null };

export type RunCompare = {
  suiteId: string;
  title: string;
  thresholds: ThresholdsView;
  /** The run marked as baseline, if any. */
  baseline: string | null;
  /** Every finished run of the suite, newest first, to pick from. */
  runs: { run: string; number: number; date: string; status: ScorePoint['status']; counts: boolean }[];
  before: CompareSide | null;
  after: CompareSide | null;
  rows: CompareRow[];
  /**
   * null with `next` when there aren't two runs to compare. helped: more passes or a better metric, nothing worse.
   * mixed: something better and something worse. hurt: fewer passes, or only worse. Trials passed (all checks) counts
   * as a metric here too: its share rising is better, falling worse.
   */
  verdict: 'helped' | 'mixed' | 'hurt' | 'no change' | 'not comparable' | null;
  /** Metrics that got better (a share rose, or fail became pass) and worse (a share fell, or pass became fail). */
  better: MetricKey[];
  worse: MetricKey[];
  /** Why not comparable, in words. */
  reason: string | null;
  /** What to do next when there is nothing to compare yet. */
  next: string | null;
  /** Said when a run's trials never loaded the target's skills: it measured the bare agent, not your skills. */
  warning: string | null;
  changed: { skill: string; from: string | null; to: string | null }[];
  flipped: { task: string; was: TaskTally; now: TaskTally; to: 'pass' | 'fail' }[];
};


// --- The team (slice 7): the Mac's side. The server's answers are cached, so the team reads offline.

/** A team skill as this Mac sees it: what the team has, and what is here. */
export type TeamSkillRow = TeamSkill & {
  sharedByYou: boolean;
  /**
   * available: not on this Mac (Get a copy). installed: a copy from the team at its current version. update: the
   * team has a newer version. yours: a private skill of yours has this name (you shared it, or it is your fork).
   * `edits`: the copy here differs from the version it came from.
   */
  local:
    | { state: 'available' }
    | { state: 'installed' | 'update'; version: number; edits: boolean }
    | { state: 'yours'; same: boolean; forked: boolean };
};

/** One thing in the Inbox. Only `act` items count: what you can do something about. */
export type InboxItem =
  | { kind: 'proposal'; id: string; act: boolean; proposal: Proposal; why: 'review' | 'changes-requested' | 'waiting' }
  | { kind: 'update'; id: string; act: boolean; skill: string; from: number; to: number; edits: boolean }
  | { kind: 'eval-draft'; id: string; act: boolean; suiteId: string; title: string; version: number; createdAt: string };

export type TeamView = {
  status: TeamStatus;
  /** Why team actions are off right now (offline, not paired), or null. Private work never waits on it. */
  offline: string | null;
  me: { id: string; name: string; role: Role } | null;
  members: TeamMemberView[];
  skills: TeamSkillRow[];
  inbox: InboxItem[];
  /** The Inbox items you can act on. */
  count: number;
  can: TeamPermissions | null;
  settings: TeamEvalSettings | null;
  evals: EvalsView | null;
  runsBy: Record<string, string>;
};

/** The Connect flow's first step: who answered, and the words to compare with the server's. Nothing secret was sent. */
export type TeamProbe = { probeId: string; team: string; address: string; words: [string, string, string] };

export type TeamPairOutcome =
  | { ok: true; status: TeamStatus }
  | { ok: false; reason: 'wrong'; triesLeft: number }
  | { ok: false; reason: 'locked' | 'expired' };

/** Share preview: exactly which files leave this Mac, their warnings, and whether you may share. */
export type SharePreview = {
  name: string;
  team: string;
  files: ManifestFile[];
  totalBytes: number;
  warnings: string[];
  /** Why Share is off: your role, offline, already shared, too large. Null when it can go. */
  blocked: string | null;
  /** The previewed files' revision: Share sends exactly these, or refuses. */
  revision: string;
};

/** A local run that can go with a suggestion as eval evidence. */
type EvidenceChoice = { runId: string; label: string };

/** Suggest change: your copy against the team version it is based on. */
export type SuggestPreview = { name: string; team: string; baseVersion: number; current: number; diff: FileDiff[]; blocked: string | null; runs: EvidenceChoice[] };

/** A proposal for review: its diff, whether the team moved on since (stale), and whether you may review it. */
export type ProposalView = {
  proposal: Proposal;
  diff: FileDiff[];
  /** For an eval-suite proposal: the suite as lines. */
  suite: string[] | null;
  /** The team moved on since the proposal: Approve is blocked; the diff is base → current. */
  stale: { from: number | null; to: number; diff: FileDiff[] } | null;
  canReview: string | null;
  isAuthor: boolean;
};

/** Updates on your Mac: the team version, the copy here, your local edits, and the diff from here to the team. */
export type UpdatePreview = { name: string; team: string; installed: number; version: number; edits: boolean; diff: FileDiff[] };

export type TeamDevice = { id: string; name: string; member: string; memberName: string; addedAt: string; thisMac: boolean };

/** One file in a share's manifest, as the preview lists it. */
export type ManifestFile = { path: string; size: number; warnings: string[] };

/** One file's change between two versions of a skill, with both texts for a line diff. */
export type FileDiff = { path: string; change: 'added' | 'removed' | 'modified'; before: string | null; after: string | null; binary: boolean };

export type { AuditEvent };

// --- "Does it fire?" (checks.ts)

/** One prompt of a check, and whether an agent given it should load the skill. */
export type CheckPrompt = { id: string; text: string; should: boolean };

/** One prompt's trial: fired (loaded the skill), quiet (answered without it), or it couldn't tell. */
export type CheckResultView = {
  prompt: string; text: string; should: boolean;
  state: 'queued' | 'running' | 'fired' | 'quiet' | 'error' | 'cancelled';
  /** Fired when it should, or stayed quiet when it shouldn't; null until it ends, or when it errored. */
  right: boolean | null;
  seconds: number | null; costUsd: number | null; reason: string | null;
  events: TrialEvent[];
};

export type CheckPick = 'with' | 'without' | 'same';

/** One side of a comparison: the agent's whole answer to the prompt. */
export type CheckAnswerView = {
  state: 'running' | 'done' | 'error' | 'cancelled';
  text: string;
  /** It loaded the skill (only possible with it installed). */
  loaded: boolean;
  seconds: number | null; costUsd: number | null; reason: string | null;
};

/** A prompt answered with the skill and without it, and which the person judged better. */
export type CheckCompareView = {
  prompt: string; text: string; agent: string; startedAt: string;
  status: 'running' | 'done';
  with: CheckAnswerView; without: CheckAnswerView;
  pick: CheckPick | null;
  /** Your other skills installed on both sides: 0 for the skill alone against none. */
  others: number;
  /** The skill changed since these answers. */
  edited: boolean;
};

export type CheckRunView = {
  id: string; number: number; status: 'running' | 'done' | 'cancelled'; startedAt: string; endedAt: string | null;
  /** The skill's revision (folder hash) it ran on. */
  revision: string;
  agent: string;
  /** Your other skills installed beside it: 0 when it ran alone. */
  others: number;
  /** The agent, model and other skills' revisions it ran with, as one string: before → after needs the same. Null on runs from before it was recorded. */
  setup: string | null;
  /** Prompts it got right, of `total`. */
  right: number; total: number;
  fires: { right: number; of: number };
  quiet: { right: number; of: number };
  /** Prompts with no answer: the agent failed, or a finished run reached its spend limit before trying them. */
  errors: number;
  costUsd: number | null;
  seconds: number | null;
  promptsDigest: string;
  results: CheckResultView[];
};

export type CheckView = {
  skill: string;
  prompts: CheckPrompt[];
  /** The agent that drafted the prompts; null for prompts written by hand, or none yet. */
  draftedBy: string | null;
  drafting: { status: 'drafting' | 'failed'; error: string | null } | null;
  /** The agent the trials run on; null when none can here. */
  agent: string | null;
  /** Why Run can't start here; null when it can. */
  blocked: string | null;
  /** Why Draft can't start here; null when it can. T3 Code drafts even where trials can't run. */
  draftBlocked: string | null;
  limits: { trials: number; secondsEach: number; spendUsd: number; atOnce: number };
  /** The newest run, going or not. */
  latest: CheckRunView | null;
  /** The newest finished run: the score. */
  last: CheckRunView | null;
  /** The finished run before `last` on the same prompts and agent, neither with errors: the "before" of before → after. */
  before: CheckRunView | null;
  /** The skill changed since `last`: Re-check. */
  edited: boolean;
  /** The prompts changed since `last`: its score is on other prompts. */
  promptsChanged: boolean;
  /** `last` ran on another setup (agent, model or other skills) than the run before it: a new baseline, no before → after. */
  agentChanged: boolean;
  /** Your other skills a run can install beside this one. */
  othersAvailable: number;
  /** Answers compared with and without the skill, one per prompt, newest first. */
  compares: CheckCompareView[];
  history: { number: number; right: number; total: number; at: string }[];
};

export type CheckSummary = {
  skill: string;
  /** `costUsd`: what the run cost, null when the agent never said; absent from older callers. */
  last: { right: number; total: number; errors: number; at: string; costUsd?: number | null } | null;
  before: { right: number; total: number } | null;
  running: boolean;
  edited: boolean;
};

// --- "Does it do the job?" (evals/work.ts)

/** One task of a work test as a person reads and edits it. `repo` null: an empty folder, and the judge alone decides. */
export type WorkTaskInput = { id?: string; title: string; prompt: string; doneWhen: string; repo: string | null };
export type WorkTask = WorkTaskInput & { id: string; /** The checks that read the final repository; empty with no repo. */ checks: CodeCheck[] };

/** One run of a work test, as its result reads. */
export type WorkTestResult = {
  runId: string;
  number: number;
  /** with: the skill installed, as your agent has it. without: the same tasks with the skill left out. */
  mode: 'with' | 'without';
  status: RunStatus;
  /** Stopped early (a cancel, the cap, a quit): finished tasks are kept, never counted as a pass. */
  partial: boolean;
  note: string | null;
  /** Tasks done (code checks passed and the judge said done), of the tasks scheduled; errored ones apart. */
  done: number;
  of: number;
  errored: number;
  tasks: { id: string; title: string; outcome: TrialOutcome | 'not-run'; why: TaskWhy | null }[];
  spendUsd: number | null;
  at: string;
  /** Against the last complete run in the same cohort and mode, as the result page compares: "2/3 done · vs last run ▲ +1". */
  vsLast: { runId: string; number: number; done: number; of: number; delta: number } | null;
  /**
   * Why this run starts a new baseline, in a few words ("tasks changed", "agent changed", "last run stopped early"),
   * by the result page's rule: no earlier complete run in the same cohort and mode. Null for a first run or a compared one.
   */
  newBaseline: string | null;
  /** The skill changed since this run: run it again to test the change. */
  edited: boolean;
};

export type WorkTestView = {
  skill: string;
  suiteId: string;
  /** empty: no tasks yet. drafting: the agent is writing or changing them. ready: Run can start. running: a run is going. */
  state: 'empty' | 'drafting' | 'ready' | 'running';
  tasks: WorkTask[];
  /** What Run approves, the tasks and the cap; pass it back to runWorkTest. Null with no tasks. */
  digest: string | null;
  /** The cap shown on Run and enforced: trials, agent spend in dollars, minutes per trial. */
  cap: { tasks: number; trials: number; usd: number; minutesEach: number };
  /** Why Run can't start here, in a sentence; null when it can. */
  blocked: string | null;
  /** The agent the tasks run on. */
  agent: string | null;
  /** The drafting agent: its last error, and what it said about its draft. */
  draft: { status: 'drafting' | 'failed' | 'idle'; error: string | null; summary: string | null };
  /** The drafting chat, behind a link: how many messages, T3 Code's link to it, and whether the agent is still there to ask. */
  chat: { messages: number; link: string | null; live: boolean };
  running: WorkTestResult | null;
  /** The latest finished run with the skill, and without it. */
  latest: WorkTestResult | null;
  without: WorkTestResult | null;
  /** Finished runs, oldest first, for a small history. */
  history: { runId: string; number: number; mode: 'with' | 'without'; done: number; of: number; at: string }[];
};

/** Uses per skill in the last `days` days: sessions that loaded it, from each agent's logs here. */
export type UsageView = {
  days: number;
  /** The agents whose logs were read, with how many sessions. None: nothing to rank by. */
  sources: { source: 'claude-code' | 'codex'; label: string; sessions: number }[];
  /** `uses`: sessions that loaded it. `byYou`: how many of those a person started; the rest were started by another agent. */
  skills: Record<string, { uses: number; byYou: number; last: string }>;
  /** Skills nothing loaded in those days, with the last time something did, as far back as Skiller has seen (a year at most). */
  older: Record<string, string>;
};

// --- Sessions (receipts.ts, session-review.ts)

/**
 * automatic: an agent may load it by itself. asked: only when you name it (`disable-model-invocation: true`, or, for a skill
 * only Codex has, `allow_implicit_invocation: false` in its agents/openai.yaml). Codex doesn't read the first line, so
 * there it can still load an `asked` skill by itself: `loadingOf(skill, agent)` in records.ts answers for one agent.
 */
export type SkillLoading = 'automatic' | 'asked';

/** You asked for a skill by name and the session never loaded it. hidden: the agent was not shown it. ignored: it was shown, and didn't load. unknown: the log doesn't say what was shown. */
export type UnmetAsk = {
  skill: string; quote: string; at: string | null; why: 'hidden' | 'ignored' | 'unknown';
  /**
   * What would get it loaded next time, from how the skill is installed now.
   * - `install`: that session's agent doesn't have the skill. Install it there.
   * - `asked-only`: the agent has it and was not shown it, because it loads only when you type its command
   *   (`/name`; `$name` in Codex). Type that, or let the agent load it by itself.
   * - `say-command`: the agent was shown it and didn't load it. Type its command to force it.
   * - `none`: Skiller can't tell.
   */
  fix: 'install' | 'asked-only' | 'say-command' | 'none';
};

export type ReceiptRow = {
  id: string;
  agent: 'claude-code' | 'codex';
  agentLabel: string;
  /** The first prompt, on one line, cut short. */
  title: string;
  /** The folder's name, and its path. */
  project: string | null;
  cwd: string | null;
  startedAt: string | null;
  endedAt: string | null;
  startedBy: 'you' | 'agent';
  /** Prompts typed. */
  prompts: number;
  /** How many skills the agent was shown; null when the log doesn't say. */
  offered: number | null;
  /** Skills loaded, each once, in order, with how the first load came in. In `receipts`, only what loaded in its days; so is `unmet`. */
  loaded: {
    skill: string; via: 'command' | 'tool' | 'file'; at: string | null;
    /** A skill of yours, not one that ships with an agent. */
    yours: boolean;
    /** It came from the project's own skills, or a plugin: not the skill of that name in your home. Absent: your home, or an agent's own. */
    from?: 'project' | 'plugin';
  }[];
  unmet: UnmetAsk[];
  /** In `receipts()`: the loaded skills with a "Did it follow the skill?" check here: how many instructions the last answer says it skipped (null: no answer yet), and whether a check is going. */
  checked?: { skill: string; skipped: number | null; going: boolean }[];
};

export type ReceiptsView = {
  days: number;
  /** Sessions you started, newest first. */
  sessions: ReceiptRow[];
  totals: {
    /** Sessions you started / that other agents started (counted, not listed). */
    yours: number; agents: number;
    /** Sessions of yours that loaded at least one skill. */
    withSkill: number;
    /** Your skills loaded at least once in any session, out of `skills`. */
    skillsLoaded: number; skills: number;
    unmet: number;
    /** What the newest listing costs every session, in characters: every skill shown, and the part that is yours. null: no log says. */
    listing: { skills: number; chars: number; yours: number; yourChars: number; /** Each of yours in it, most expensive first. */ each: { name: string; chars: number }[] } | null;
  };
};

/** One instruction of a skill, and whether the session did it. `evidence` is a verbatim line of the session; `why` is the judge's reason for a skip or an unclear. */
export type FollowedStep = { instruction: string; result: 'done' | 'skipped' | 'unclear'; evidence: string | null; why?: string };
export type FollowedView = {
  skill: string;
  /** The latest check. One that is running, failed or was cancelled leaves the answer before it in `steps`. */
  status: 'running' | 'done' | 'failed' | 'cancelled';
  /** Why it failed; for a cancelled one, what Skiller could not stop. */
  error: string | null;
  /** The agent that judged it. */
  judge: string;
  at: string;
  costUsd: number | null;
  /** The last answer. Empty with `done`: nothing in the skill came up in that session. Empty otherwise: no answer yet. */
  steps: FollowedStep[];
  /** The skill today is not the one it was judged on. */
  skillChanged: boolean;
  /** Set when the log holds no copy of the skill and its file changed after the load: it was judged on that newer text. Absent: on the text the session loaded. */
  judgedOn?: 'today';
};

export type ReceiptDetail = ReceiptRow & {
  /** What the agent was shown; null when the log doesn't say. */
  offeredSkills: { name: string; yours: boolean }[] | null;
  /** Prompts, loads and unmet asks in the order they happened. */
  timeline: ({ kind: 'prompt'; text: string; at: string | null } | { kind: 'load'; skill: string; via: 'command' | 'tool' | 'file'; at: string | null; from?: 'project' | 'plugin' } | { kind: 'unmet'; ask: UnmetAsk })[];
  followed: FollowedView[];
  /** Why `checkFollowed` can't run here; null when it can. */
  followBlocked: string | null;
};

/** A prompt that should have loaded a skill and didn't. `quote` is verbatim from the prompt. */
export type MissFinding = { id: string; kind: 'miss'; session: string; at: string | null; project: string | null; skill: string; prompt: string; quote: string; why: string; right: boolean | null; inTest: boolean };
/** A request you make again and again that no skill covers. At least three sessions. */
export type RepeatFinding = { id: string; kind: 'repeat'; title: string; why: string; sessions: { id: string; quote: string; at: string | null }[]; suggested: { name: string; description: string }; right: boolean | null };

export type SessionReviewView = {
  status: 'none' | 'running' | 'done' | 'failed' | 'cancelled';
  error: string | null;
  judge: string | null;
  startedAt: string | null;
  endedAt: string | null;
  costUsd: number | null;
  days: number;
  /** Prompts read, and sessions they came from. */
  read: { prompts: number; sessions: number };
  misses: MissFinding[];
  repeats: RepeatFinding[];
  /** Your verdicts on every finding so far. */
  verdicts: { right: number; wrong: number };
  /** Why a review can't start here; null when it can. */
  blocked: string | null;
};
