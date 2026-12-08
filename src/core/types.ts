// The data the scan and the workflow parser produce. The CLI prints it as JSON and the app renders it.

export type Agent = 'shared' | 'claude-code' | 'codex' | 'cursor' | 'antigravity';

/** user: you put it there. plugin: installed with a plugin. system: ships with the agent. synced: synced from claude.ai. catalog: on disk but not loaded (a marketplace or installer catalog). */
export type InstallKind = 'user' | 'plugin' | 'system' | 'synced' | 'catalog';

export type Install = {
  path: string;
  agent: Agent;
  kind: InstallKind;
  via: 'symlink' | 'folder';
};

export type GitInfo = { root: string; remote?: string; commit?: string; dirty: boolean };

/** An agent that ships skills of its own (claude.ai sync and plugins, Codex's system skills and plugins, Cursor's). */
export type Harness = Exclude<Agent, 'shared'>;

export type Copy = {
  realPath: string;
  /** The agent whose own folder holds the real files: a built-in skill, read-only. Absent: a skill of yours. */
  builtIn?: Harness;
  hash: string;
  modifiedAt: string;
  frontmatter: Record<string, string>;
  /** Which line of descent the copy belongs to: its plugin's name, or claude.ai, an agent's own skills, or user. */
  lineage: string;
  installs: Install[];
  repo?: GitInfo;
};

export type Source = {
  kind: 'github' | 'local-repo' | 'plugin';
  url?: string;
  skillPath?: string;
  commit?: string;
  recordedBy: 'skill-lock' | 'git' | 'plugin-manifest';
};

export type Skill = {
  /** The name for your skills; `<harness>/<name>` for a built-in one, so Claude's pdf and Codex's pdf stay two skills. */
  id: string;
  name: string;
  /** The agent that ships it: built in, read-only, never synced, merged or clashed with yours. Absent: yours. */
  builtIn?: Harness;
  description: string;
  copies: Copy[];
  /** Your copies in the same lineage differ: one skill, several versions. Always false for a built-in skill. */
  drift: boolean;
  /** Your copies come from more than one lineage: different skills of yours that share a name. Always false for a built-in skill. */
  clash: boolean;
  source?: Source;
  /** The installer's lock names a source, but the disk shows something else (for example a symlink into another repo). */
  staleLock?: { lockedSource: string; reason: string };
};

/** `skills`: folders the agent loads. `notLoaded`: leftovers beside them (a signed-out account's sync, an old plugin version, a catalog). */
export type LocationReport = {
  path: string; agent: Agent; kind: InstallKind; exists: boolean; skills: number; notLoaded: number;
  /** There, but Skiller may not read it (file permissions, or macOS privacy settings). */
  denied?: true;
};

export type ScanResult = {
  home: string;
  scannedAt: string;
  locations: LocationReport[];
  skills: Skill[];
};

export type WorkflowNode = {
  id: string;
  kind: 'skill' | 'doc';
  label: string;
  path: string;
  group: string;
  depth: number;
  missing: boolean;
  /** In a playbook workflow: the order of a playbook in the chain (the entry is 0). Absent for other nodes. */
  stage?: number;
};

/** One place where a file references another: how it is written and the text around it. */
export type Call = {
  via: 'path' | 'link' | 'name' | 'code' | 'list';
  section: string;
  context: string;
  file: string;
  line: number;
};

export type WorkflowEdge = { from: string; to: string; calls: Call[] };

export type Workflow = {
  /** What `parseWorkflow` was given: a skill name, or `<skill>/<path>.md` for a playbook inside a skill. */
  id: string;
  /** A skill's whole map, one playbook followed through the playbooks it runs, or one you built from your skills. */
  kind: 'skill' | 'playbook' | 'built';
  /** The name people use: the skill, or the playbook's file name (`bug-fix`). */
  title: string;
  /** The skill the workflow lives in. */
  skill: string;
  /** The entry node's id. */
  entry: string;
  root: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  /** A workflow you built: what you saved, for the builder to edit. */
  built?: BuiltWorkflow;
};

/** One step of a workflow you built: a skill the entry calls, when it calls it, and how (what it is given). */
export type WorkflowStep = { skill: string; when: string; how: string };

/** A workflow you built from your skills, kept in `<home>/.skiller/workflows/<id>.json`. It never touches a skill folder. */
export type BuiltWorkflow = {
  /** Kebab-case, from the title when it was made; kept when the title changes. */
  id: string;
  title: string;
  description: string;
  /** The skill that starts it. */
  entry: string;
  steps: WorkflowStep[];
  createdAt: string;
  updatedAt: string;
};

/** A workflow you can open: one you built (`built:<id>`), a skill's whole map, or a playbook that runs other playbooks. */
export type WorkflowEntry = { id: string; kind: Workflow['kind']; title: string; skill: string };
