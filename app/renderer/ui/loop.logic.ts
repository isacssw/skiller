// The loop's steps in short words, shared by every screen that shows where you are (Overview, a workflow, Eval Studio).
type LoopStepId = 'skills' | 'workflow' | 'eval' | 'baseline' | 'change' | 'rerun' | 'compare';
export type LoopStepView = { id: LoopStepId; short: string; state: 'done' | 'now' | 'later'; detail: string; glyph?: string };
/** Before / after's verdict, when two runs were compared: the last step answers "Better?" with it. */
type LoopAnswer = 'helped' | 'mixed' | 'hurt' | 'no change' | 'not comparable' | null;
const ANSWER: Partial<Record<NonNullable<LoopAnswer>, { short: string; glyph: string }>> = {
  helped: { short: 'Better', glyph: '▲' }, hurt: { short: 'Worse', glyph: '▼' }, mixed: { short: 'Mixed', glyph: '◆' }, 'no change': { short: 'Same', glyph: '=' },
};

const LOOP_ORDER: readonly LoopStepId[] = ['skills', 'workflow', 'eval', 'baseline', 'change', 'rerun', 'compare'];
export const LOOP_SHORT: Record<LoopStepId, string> = {
  skills: 'Skills', workflow: 'Workflow', eval: 'Eval', baseline: 'Baseline', change: 'Edit a skill', rerun: 'Re-run', compare: 'Better?',
};

/**
 * The steps for one workflow from what is known of it: an approved suite, how many complete runs, and whether a skill
 * changed since the last one. The first step not done is `now`.
 */
export function loopSteps({ skills = true, workflow = true, approved, runs, changed, answer = null }: { skills?: boolean; workflow?: boolean; approved: boolean; runs: number; changed: boolean; answer?: LoopAnswer }): LoopStepView[] {
  const answered = runs >= 2 && !changed && answer ? ANSWER[answer] : undefined;
  const done: Record<LoopStepId, boolean> = {
    skills, workflow, eval: approved, baseline: runs >= 1, change: runs >= 2 || changed, rerun: runs >= 2 && !changed, compare: answered !== undefined,
  };
  const now = LOOP_ORDER.find((id) => !done[id]);
  const detail: Record<LoopStepId, string> = {
    skills: 'Your skills', workflow: 'A playbook, or one you build',
    eval: approved ? 'Approved' : 'The agent drafts tasks; you approve them',
    baseline: runs >= 1 ? 'Done' : 'Runs each task in a sandbox and scores it',
    change: changed ? 'A skill changed since the last run' : 'Edit a skill, or ask the agent and approve its diff',
    rerun: 'Same tasks again, to compare', compare: runs >= 2 ? 'Before / after against your thresholds' : 'Needs two runs',
  };
  return LOOP_ORDER.map((id) => ({
    id, short: id === 'compare' && answered ? answered.short : LOOP_SHORT[id], state: done[id] ? 'done' : id === now ? 'now' : 'later', detail: detail[id],
    ...(id === 'compare' && answered ? { glyph: answered.glyph } : {}),
  }));
}
