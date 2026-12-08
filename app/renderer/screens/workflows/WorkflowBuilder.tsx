import { useMemo, useState, type ReactNode } from 'react';
import type { BuiltWorkflow, Workflow } from '../../../../src/core/types.ts';
import { bridge } from '../../bridge.ts';
import { Button, Dialog, errorText, Eyebrow, Icon, Input } from '../../ui/index.ts';
import { checkDraft, draftOf, draftOk, emptyDraft, moveStep, type StepDraft, type WorkflowDraft } from './workflows.logic.ts';

/** One field's label, input and the problem with it, if any. */
function Field({ label, problem, children }: { label: string; problem?: string | undefined; children: ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-xs text-grave">{label}</span>
      {children}
      {problem ? <span className="block text-xs text-blood-hot" role="alert">{problem}</span> : null}
    </label>
  );
}

/** A skill field: it searches your skills, and its icon says so. */
function SkillInput({ className, ...rest }: Parameters<typeof Input>[0]) {
  return (
    <span className="relative block">
      <Icon name="search" className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-grave" />
      <Input list="your-skills" className={`w-full pl-8 font-mono ${className ?? ''}`} {...rest} />
    </span>
  );
}

/**
 * New workflow, or Edit on one you built: a title, the skill that starts it, and the skills it calls in order with
 * when and how. Skill fields search your skills (built-in ones are not offered). Saving writes only Skiller's own file.
 */
export function WorkflowBuilder({ editing, yours, taken, onSaved, onClose }: {
  /** The workflow being edited; none for a new one. */
  editing?: BuiltWorkflow | undefined;
  yours: string[];
  /** The ids of your other built workflows, so a title that clashes says so before Save. */
  taken: string[];
  onSaved: (workflow: Workflow) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<WorkflowDraft>(() => (editing ? draftOf(editing) : emptyDraft()));
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const problems = useMemo(() => checkDraft(draft, yours, editing ? taken.filter((id) => id !== editing.id) : taken), [draft, yours, taken, editing]);
  const shown = tried ? problems : { steps: [] };

  const setStep = (i: number, patch: Partial<StepDraft>) => setDraft((d) => ({ ...d, steps: d.steps.map((s, j) => (j === i ? { ...s, ...patch } : s)) }));
  const focusStep = (i: number) => requestAnimationFrame(() => document.querySelector<HTMLInputElement>(`[data-step="${i}"]`)?.focus());

  const save = () => {
    setTried(true);
    if (!draftOk(problems)) return;
    setSaving(true);
    setError(undefined);
    const input = { title: draft.title, description: draft.description, entry: draft.entry, steps: draft.steps };
    (editing ? bridge().api.updateWorkflow({ ...input, id: editing.id }) : bridge().api.createWorkflow(input))
      .then(onSaved, (e: unknown) => setError(errorText(e)))
      .finally(() => setSaving(false));
  };

  return (
    <Dialog label={editing ? `Edit ${editing.title}` : 'New workflow'} onClose={onClose} wide>
      <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); save(); }} data-testid="workflow-builder">
        {/* The title, + Add step and Cancel / Save stay in view while the steps scroll (the dialog's p-6 is undone here). */}
        <div className="sticky -top-6 z-10 -mx-6 -mt-6 border-b border-line bg-panel px-6 pt-6 pb-4">
          <h2 className="truncate text-lg font-semibold" data-testid="builder-title">{draft.title.trim() || (editing ? editing.title : 'New workflow')}</h2>
          <p className="mt-1 text-[13px] text-grave">A skill that starts it, and the skills it calls. Your skill files stay as they are.</p>
        </div>
        <datalist id="your-skills">{yours.map((n) => <option key={n} value={n} />)}</datalist>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Title" problem={shown.title}>
            <Input autoFocus value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} placeholder="Ship a feature" className="w-full" />
          </Field>
          <Field label="Entry skill" problem={shown.entry}>
            <SkillInput value={draft.entry} onChange={(e) => setDraft({ ...draft, entry: e.target.value })} placeholder={`Search your ${yours.length} skills`} />
          </Field>
        </div>
        <Field label="What it is for (optional)">
          <Input value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} className="w-full" />
        </Field>
        <section aria-label="Steps" className="pb-2">
          <Eyebrow>Steps, in order</Eyebrow>
          <ol className="space-y-2">
            {draft.steps.map((s, i) => (
              <li key={i} className="rounded-xl border border-line p-3" aria-label={`Step ${i + 1}`}>
                {/* One row: the step, its skill, and moving or removing it. */}
                <div className="flex items-center gap-2">
                  <span className="w-12 shrink-0 text-xs font-semibold text-fog">Step {i + 1}</span>
                  <span className="min-w-0 flex-1">
                    <SkillInput data-step={i} aria-label={`Step ${i + 1} skill`} value={s.skill} onChange={(e) => setStep(i, { skill: e.target.value })} placeholder={`Skill: search your ${yours.length} skills`} />
                  </span>
                  <span className="flex shrink-0 gap-1">
                    <Button size="sm" tone="ghost" aria-label={`Move step ${i + 1} up`} disabled={i === 0} onClick={() => { setDraft((d) => ({ ...d, steps: moveStep(d.steps, i, -1) })); focusStep(i - 1); }}>↑</Button>
                    <Button size="sm" tone="ghost" aria-label={`Move step ${i + 1} down`} disabled={i === draft.steps.length - 1} onClick={() => { setDraft((d) => ({ ...d, steps: moveStep(d.steps, i, 1) })); focusStep(i + 1); }}>↓</Button>
                    <Button size="sm" tone="ghost" aria-label={`Remove step ${i + 1}`} onClick={() => { setDraft((d) => ({ ...d, steps: d.steps.filter((_, j) => j !== i) })); focusStep(Math.max(0, i - 1)); }}>✕</Button>
                  </span>
                </div>
                {shown.steps[i] ? <p className="mt-1 ml-14 text-xs text-blood-hot" role="alert">{shown.steps[i]}</p> : null}
                {/* Side by side: when it runs, and how. */}
                <div className="mt-2 grid grid-cols-2 gap-3 pl-14">
                  <Field label="When it runs">
                    <Input aria-label={`Step ${i + 1}: when the entry calls it`} value={s.when} onChange={(e) => setStep(i, { when: e.target.value })} placeholder="once the bug reproduces" className="w-full" />
                  </Field>
                  <Field label="How, with what">
                    <Input aria-label={`Step ${i + 1}: how it is called`} value={s.how} onChange={(e) => setStep(i, { how: e.target.value })} placeholder="write the failing test first" className="w-full" />
                  </Field>
                </div>
              </li>
            ))}
          </ol>
          {shown.noSteps ? <p className="mt-2 text-xs text-blood-hot" role="alert">{shown.noSteps}</p> : null}
        </section>
        {error ? <p role="alert" className="text-sm font-medium text-blood-hot">{error}</p> : null}
        <div className="sticky -bottom-6 z-10 -mx-6 -mb-6 flex items-center justify-end gap-2 border-t border-line bg-panel px-6 pt-4 pb-6">
          <Button className="mr-auto" onClick={() => { setDraft((d) => ({ ...d, steps: [...d.steps, { skill: '', when: '', how: '' }] })); focusStep(draft.steps.length); }}>+ Add step</Button>
          <Button tone="ghost" onClick={onClose}>Cancel</Button>
          <Button tone="primary" type="submit" disabled={saving}>{saving ? 'Saving…' : editing ? 'Save' : 'Create workflow'}</Button>
        </div>
      </form>
    </Dialog>
  );
}
