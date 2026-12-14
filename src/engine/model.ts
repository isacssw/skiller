// Skiller's data model (docs/product/plan.md section 2): the records the engine keeps and the team server serves.
// Types only. A type marked @public is defined now so the slices that fill it in share one contract (slice 3:
// installs). Suites, runs and trials (slice 5) live in src/engine/evals/; the team's records (slice 7) at the end.

/** Where a skill's record lives: on your Mac only, or on the team server. "Shared by you" is a team record you own. */
export type Scope = 'private' | 'team';

/** A team member's role (plan section 7): the owner manages access and admins; members read and pull. */
export type Role = 'owner' | 'admin' | 'member';

/** A person on the team. A paired device is not a member: a member has devices. */
export type Member = { id: string; name: string; role: Role; devices: string[] };

/** Where a skill came from. */
export type Provenance =
  | { kind: 'github'; url: string; commit?: string; path?: string }
  /** `forkOf`: a team skill kept here as a private fork; it no longer follows that team. */
  | { kind: 'local'; path?: string; forkOf?: string }
  | { kind: 'plugin'; name: string }
  /** A team skill installed with Get a copy: the team version and revision it came from. */
  | { kind: 'team'; team: string; version?: number; revision?: string };

/** A skill as the engine and the team API see it: one stable id, its scope, owner and current revision. */
export type SkillRecord = {
  id: string;
  scope: Scope;
  /** The member who owns a team record; null for a private one. */
  owner: string | null;
  name: string;
  description: string;
  provenance: Provenance;
  revision: string;
};

/**
 * @public One place an agent loads a skill from, as Skiller manages it (slice 3).
 * `managed` is false for an install Skiller did not create (foreign: read-only).
 */
export type InstallRecord = {
  machine: string;
  agent: string;
  target: string;
  how: 'link' | 'copy';
  managed: boolean;
  pinnedRevision: string | null;
  observedHash: string | null;
};

/** What a skill's evals say about it. Missing evidence is untested, never bad health. */
export type EvidenceState = 'untested' | 'pass' | 'fail' | 'stale';

/** A code grader (plan section 4): what it checks on the trial's final state. */
export type CodeCheck = 'hidden-tests' | 'other-tests' | 'no-weakened-test' | 'pr-green' | 'threads-answered' | 'qa-proof';

/** One test in a suite (plan section 4): a prompt, the fixture it runs on, and how its outcome is checked. */
export type EvalTask = {
  id: string;
  title: string;
  prompt: string;
  /** What a good outcome looks like, in words. */
  expected: string;
  /** The fixture repository (a folder in Skiller's `fixtures/`), its content hash, and how a trial resets it. */
  fixture: { repo: string; commit: string; reset: string };
  kind: 'should' | 'should-not';
  /** A task starts as a capability task and moves to regression once it passes reliably and is validated. */
  class: 'capability' | 'regression';
  /** What the mock PR service does: how many CI runs fail first, and the review comments it posts. */
  pr: { ciFailures: number; reviewComments: string[] };
  codeChecks: CodeCheck[];
  /** The reference solution: a folder under the fixture's `.eval/` laid over a fresh copy. Null when there is none. */
  reference: string | null;
  origin: 'drafted' | 'from-failure';
  validated: boolean;
};

/** One rubric criterion: one isolated judge grades it 0–4 against its anchors, or says unknown. */
export type RubricCriterion = { id: string; criterion: string; weight: number; required: boolean; anchors: string[] };

/** What a suite version is: everything its digest covers. */
export type SuiteContent = {
  target: { kind: 'skill' | 'workflow'; id: string; title: string; revisions: Record<string, string> };
  tasks: EvalTask[];
  rubric: RubricCriterion[];
  graders: ('code' | 'model' | 'human')[];
  trialsPerTask: number;
  limits: { minutes: number; spendUsd: number; tools: string[] };
  passPolicy: { completionAtLeast: number };
  /**
   * done-when: a work test (level 2, "Does it do the job?"). One judge reads each trial and says whether the task's
   * `expected` ("done when …") is met; a task passes only when its code checks pass and the judge says done.
   * Absent on deep checks, whose digest it never touches.
   */
  judge?: 'done-when';
};

/** A versioned eval suite. Any edit to an approved version makes a new draft that needs approval again. */
export type EvalSuite = SuiteContent & {
  id: string;
  version: number;
  /** The version this one was edited from. */
  parent: number | null;
  status: 'draft' | 'approved' | 'retired';
  /** Approval binds the exact digest: a run refuses a suite whose content no longer has it. */
  approval: { by: string; at: string; digest: string } | null;
  /** sha256 over the content (SuiteContent), computed, never stored. */
  digest: string;
  createdAt: string;
  draftedBy: { backend: string; model: string | null } | null;
  /** What the agent said about its draft. */
  summary: string;
  /** The tasks' ids when the agent wrote `summary`, to tell when they changed since. Absent on older suites. */
  summaryTasks?: string[];
};

/** One grade of one trial. Originals are immutable; human notes sit beside them (slice 6). */
export type Grade = { grader: 'code' | 'model' | 'human'; criterion: string; score: number | 'unknown'; why: string };

/** One step of a trial's timeline, as the transcript viewer shows it. */
export type TrialEvent = {
  at: string;
  kind: 'setup' | 'skill' | 'agent' | 'tool' | 'refused' | 'pr' | 'network' | 'limit' | 'check' | 'grade' | 'error';
  text: string;
  /** Passed, failed, or neither. */
  ok: boolean | null;
  detail?: string;
};

export type TrialOutcome = 'pass' | 'fail' | 'errored' | 'running' | 'queued' | 'cancelled';

/** One attempt at one task. */
export type Trial = {
  run: string;
  task: string;
  attempt: number;
  outcome: TrialOutcome;
  /** Why it failed or errored, in a sentence. */
  reason: string | null;
  startedAt: string | null;
  endedAt: string | null;
  seconds: number | null;
  /** What the agent reported it cost; null when it reported nothing (unknown, never zero). */
  costUsd: number | null;
  codeChecks: { check: CodeCheck; passed: boolean; detail: string }[];
  grades: Grade[];
  events: TrialEvent[];
};

export type RunStatus = 'queued' | 'running' | 'waiting' | 'interrupted' | 'complete' | 'errored';

/** A run's manifest: written once when the run is created, never changed. */
export type RunManifest = {
  id: string;
  /** A short number to call it by: Run #3. */
  number: number;
  createdAt: string;
  suite: { id: string; version: number; digest: string; title: string };
  /** Every skill the trials install, by its revision (folder hash) at the start of the run. */
  revisions: Record<string, string>;
  backend: string;
  agent: string;
  model: string | null;
  harness: string;
  sandbox: string;
  graders: string;
  host: 'mac' | 'server';
  limits: SuiteContent['limits'];
  /** Which trials it schedules: one trial, or every task × trials per task. */
  scope: 'one' | 'all';
  scheduled: { task: string; attempt: number }[];
  /** The model API hosts the proxy lets through. */
  apiHosts: string[];
  /** Run without the skill: the same tasks with none of the target's skills installed, a baseline for it. */
  without?: true;
};

/** A run: its manifest, and its state as it goes. */
export type Run = {
  manifest: RunManifest;
  status: RunStatus;
  /** Cancelled, or stopped by a restart, with some trials finished: kept, never evidence of a pass. */
  partial: boolean;
  note: string | null;
  counts: { scheduled: number; completed: number; passed: number; failed: number; infraErrors: number };
  spendUsd: number | null;
  /** The process running it, so a restart can tell a run that stopped from one still going. */
  pid: number;
  updatedAt: string;
};

/**
 * One point on a suite's score over time, derived per run (evals/scores.ts). Completion counts trials that ran;
 * errored trials are counted apart. `verdict` is pass or fail against the suite's pass policy, or null with `why`
 * when the run can't say (partial, errored, one trial, rubric incomplete).
 */
export type ScorePoint = {
  run: string;
  number: number;
  date: string;
  /** complete: every scheduled trial finished or errored. partial: stopped early (drawn hollow). errored: nothing ran. */
  status: 'complete' | 'partial' | 'errored';
  suite: { id: string; version: number };
  completion: { passed: number; ran: number; errored: number; scheduled: number };
  rubric: { score: number | null; graded: number; ungraded: number; unknown: number; incomplete: boolean };
  passAt3: number | null;
  passHat3: number | null;
  /** Suite version + task set + backend + model + harness + graders. */
  cohort: string;
  verdict: 'pass' | 'fail' | null;
  why: string | null;
  /** A one-trial run: a smoke test, never evidence, so it has no verdict and no move against other runs. */
  smoke?: true;
  /** A run without the skill: a baseline, never evidence about the skill, so it has no verdict. */
  without?: true;
  /** Each skill's revision in this run. */
  revisions: Record<string, string>;
};

/** A person's Agree or Disagree on one model grade, kept beside it. The grade itself never changes. */
export type GradeReview = { task: string; attempt: number; criterion: string; verdict: 'agree' | 'disagree'; note: string; by: string; at: string };

// --- The team (slice 7): what the team server keeps. Only what someone shared; never a private record.

/** One published version of a team skill. Revisions are content hashes; a reversal can publish an older content again. */
export type TeamVersion = {
  number: number;
  revision: string;
  at: string;
  author: string;
  authorName: string;
  approvedBy: string;
  approvedByName: string;
  proposal: string;
  kind: 'share' | 'edit' | 'reversal';
  note: string;
};

/** A skill shared with the team: its current version, and every version before it. */
export type TeamSkill = {
  id: string;
  name: string;
  description: string;
  /** The member who shared it ("Shared by you" when it is you). */
  owner: string;
  ownerName: string;
  version: number;
  revision: string;
  versions: TeamVersion[];
  /** When its owner (or the team's owner) stopped sharing it: members no longer see it. */
  retired: string | null;
};

/** What a suggestion's author ran: its eval impact, shown only when both runs are in the same cohort. */
export type ProposalEvidence = {
  suite: string;
  version: number;
  run: number;
  cohort: string;
  after: { passed: number; ran: number; rubric: number | null };
  before: { passed: number; ran: number; rubric: number | null } | null;
  /** False: the runs differ in suite, model, backend, harness or graders ("not directly comparable"). */
  comparable: boolean;
  reason: string | null;
};

/** A change waiting for review on the team server. Approving it publishes a new version; the author never approves it. */
export type Proposal = {
  id: string;
  number: number;
  /** share: a private skill, new to the team. edit: a suggested change. reversal: Undo of the current version. eval-suite: a team suite. */
  kind: 'share' | 'edit' | 'reversal' | 'eval-suite';
  /** The team skill (`team:<name>`) or the suite id. */
  target: string;
  name: string;
  /** The team version it was made on, null for a share. Approve is blocked when the team moved on. */
  baseVersion: number | null;
  baseRevision: string | null;
  /** The proposed files' revision (skills), and their paths and sizes. */
  revision: string | null;
  files: { path: string; size: number }[];
  /** eval-suite: the suite, its digest, and the team version of each skill it targets when it was proposed. */
  suite: { content: SuiteContent; digest: string; bases: Record<string, number> } | null;
  note: string;
  author: string;
  authorName: string;
  evidence: ProposalEvidence | null;
  status: 'open' | 'changes-requested' | 'approved' | 'rejected';
  reviewer: string | null;
  reviewerName: string | null;
  reviewNote: string | null;
  createdAt: string;
  updatedAt: string;
  /** The version approving it published. */
  published: number | null;
};

/** Who did what, when, for every shared change. */
export type AuditEvent = { id: string; at: string; who: string; whoName: string; what: string; target: string };

/** The server's eval agent: a subscription login (only the owner runs evals) or an API key (others may be allowed). */
export type TeamEvalSettings = { agentKind: 'subscription' | 'api-key' | null; agentLabel: string | null; evalRunners: string[] };

/** What a member may do on the team, and why not: null when allowed, else the reason in words (the UI shows it as is). */
export type TeamPermissions = {
  share: string | null;
  review: string | null;
  manage: string | null;
  runEvals: string | null;
  allowEvals: string | null;
};

export type TeamMemberView = { id: string; name: string; role: Role; devices: number };
