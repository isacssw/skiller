import { useState, type ReactNode } from 'react';
import type { MissFinding, RepeatFinding, SessionReviewView } from '../../../../src/engine/types.ts';
import { bridge } from '../../bridge.ts';
import type { NewSkillStart, SkillSelect } from '../../shell/nav.logic.ts';
import { Button, cx, errorText } from '../../ui/index.ts';
import { dayLabel, restOfTest, skillFrom, type AskFix, type Look } from './sessions.logic.ts';

/** Rows shown before "Show N more": the newest few are the ones to act on. */
const MAX = 4;

/** What went wrong with your skills, each with the one thing that fixes it. Drawn only when there is something. */
export function NeedsALook({ looks, misses, repeats, onOpen, onFix, onSkill, onNewSkill, onReview, onSay }: {
  looks: readonly Look[]; misses: readonly MissFinding[]; repeats: readonly RepeatFinding[];
  onOpen: (session: string) => void; onFix: (fix: AskFix) => void; onSkill: (select: SkillSelect) => void; onNewSkill: (start: NewSkillStart) => void;
  onReview: (v: SessionReviewView) => void; /** A note, on the screen it is about: this one, unless it says Skills. */ onSay: (text: string, on?: 'skills') => void;
}) {
  const api = bridge().api;
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState<string>();
  const wrong = (id: string) => {
    setBusy(id);
    api.judgeFinding({ id, right: false }).then((v) => { onReview(v); onSay('Hidden. It won’t be found again.'); }, (e: unknown) => onSay(errorText(e))).finally(() => setBusy(undefined));
  };
  const addToTest = (m: MissFinding) => {
    setBusy(m.id);
    api.addMissToTest(m.id).then(async (v) => {
      const rest = restOfTest(v);
      // One prompt alone tests little: the agent writes the others beside it, as it does for a new test.
      if (rest === 'draft') await api.draftCheck(m.skill, { fresh: true }).catch((e: unknown) => onSay(errorText(e), 'skills'));
      else if (rest === 'write') onSay('Added. Write a few more prompts beside it.', 'skills');
      onSkill({ name: m.skill, tab: 'check' });
    }, (e: unknown) => { onSay(errorText(e)); setBusy(undefined); });
  };
  const notRight = (id: string) => <Button size="sm" tone="ghost" disabled={busy !== undefined} onClick={() => wrong(id)}>Not right</Button>;
  const rows = [
    ...looks.map((l) => (
      <Item key={l.key} testid="look-ask" needs onOpen={() => onOpen(l.session)} title={`“${l.quote}”`}
        actions={<Button size="sm" onClick={() => onFix(l.fix)}>{l.fix.label}</Button>} detail={l.why}>{l.what}</Item>
    )),
    ...misses.map((m) => (
      <Item key={m.id} testid="look-miss" needs onOpen={() => onOpen(m.session)} title={m.prompt}
        actions={<><Button size="sm" disabled={busy !== undefined} onClick={() => addToTest(m)}>Add to its test</Button>{notRight(m.id)}</>}
        detail={<><span className="text-fog">{m.skill} should have loaded.</span> {m.why}</>}>“{m.quote}”</Item>
    )),
    ...repeats.map((r) => (
      <Item key={r.id} testid="look-repeat" title={r.why}
        actions={<><Button size="sm" onClick={() => onNewSkill(skillFrom(r))}>Make a skill</Button>{notRight(r.id)}</>}
        detail={(
          <details>
            <summary className="disclose no-drag inline-flex min-h-6 cursor-pointer items-center hover:text-fog">What you typed</summary>
            <ul className="mt-1 mb-1 border-l border-line pl-3">
              {r.sessions.map((s) => <li key={s.id}><button type="button" className="no-drag min-h-6 text-left text-fog hover:text-bone" onClick={() => onOpen(s.id)}>“{s.quote}”{s.at ? <span className="text-grave"> · {dayLabel(s.at, new Date())}</span> : null}</button></li>)}
            </ul>
          </details>
        )}>You asked for this in {r.sessions.length} sessions: {r.title}</Item>
    )),
  ];
  const hidden = all ? 0 : Math.max(0, rows.length - MAX);
  return (
    <section aria-label="Needs a look" className="rise-in">
      <h2 className="mb-2 text-xs font-medium text-grave">Needs a look</h2>
      <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-panel">
        {hidden ? rows.slice(0, MAX) : rows}
        {hidden ? <li><button type="button" className="no-drag flex h-9 w-full items-center px-4 text-xs font-medium text-fog hover:bg-ink hover:text-bone" onClick={() => setAll(true)}>Show {hidden} more</button></li> : null}
      </ul>
    </section>
  );
}

/** One thing to look at: a mark, what happened (it opens the session), why under it, and its action on the right. */
function Item({ children, detail, actions, onOpen, title, testid, needs = false }: {
  children: ReactNode; detail: ReactNode; actions: ReactNode; onOpen?: () => void; title: string; testid: string;
  /** A skill failed you, so its mark is blood; a repeat is only an idea. */
  needs?: boolean;
}) {
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3" data-testid={testid}>
      <div className="flex min-w-60 flex-1 items-start gap-3">
        <span aria-hidden className={cx('mt-[7px] size-1.5 shrink-0 rounded-full', needs ? 'bg-blood' : 'border border-fog')} />
        <div className="min-w-0 flex-1">
          {onOpen ? <button type="button" className="no-drag -my-0.5 line-clamp-2 py-0.5 text-left text-[13px] leading-5 text-bone underline-offset-2 hover:underline" title={title} onClick={onOpen}>{children}</button>
            : <span className="block text-[13px] leading-5 text-bone" title={title}>{children}</span>}
          {detail ? <div className="text-xs leading-[18px] text-grave">{detail}</div> : null}
        </div>
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-2">{actions}</div>
    </li>
  );
}
