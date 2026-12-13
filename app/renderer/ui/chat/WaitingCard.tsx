import { useState } from 'react';
import type { Answers, WaitingQuestion } from '../../../../src/engine/agent/backend.ts';
import { Button } from '../Button.tsx';
import { cx } from '../cx.ts';

/**
 * A question the agent waits on, inline in its chat: each question with its options as buttons (several for a
 * multi-select), a field when it takes an answer of your own, and Answer.
 */
export function WaitingCard({ waiting, onAnswer, busy }: { waiting: WaitingQuestion; onAnswer: (answers: Answers) => void; busy?: boolean }) {
  const [answers, setAnswers] = useState<Answers>({});
  const ready = waiting.questions.every((q) => { const a = answers[q.id]; return Array.isArray(a) ? a.length > 0 : Boolean(a?.trim()); });
  const pick = (id: string, value: string, multi: boolean | undefined) => setAnswers((all) => {
    if (!multi) return { ...all, [id]: value };
    const now = Array.isArray(all[id]) ? all[id] : [];
    return { ...all, [id]: now.includes(value) ? now.filter((v) => v !== value) : [...now, value] };
  });
  return (
    <div className="chat-waiting rise-in" role="group" aria-label="The agent asks" data-testid="chat-waiting">
      {waiting.questions.map((q) => {
        const a = answers[q.id];
        return (
          <fieldset key={q.id} className="space-y-2">
            {q.header ? <legend className="chat-meta">{q.header}</legend> : null}
            <p className="text-[13px] text-bone">{q.question}</p>
            <div className="flex flex-wrap gap-1.5">
              {q.options.map((o) => {
                const on = Array.isArray(a) ? a.includes(o.value) : a === o.value;
                return (
                  <button key={o.value} type="button" aria-pressed={on} onClick={() => pick(q.id, o.value, q.multiSelect)}
                    className={cx('no-drag rounded-full border px-3 py-1 text-xs', on ? 'border-bone bg-ink text-bone' : 'border-line-strong text-fog hover:text-bone')}>{o.label}</button>
                );
              })}
            </div>
            {q.allowCustomAnswer || q.options.length === 0 ? (
              <input aria-label={`Your answer: ${q.question}`} className="chat-answer no-drag" placeholder="Your own answer"
                value={typeof a === 'string' && !q.options.some((o) => o.value === a) ? a : ''} onChange={(e) => setAnswers((all) => ({ ...all, [q.id]: e.target.value }))} />
            ) : null}
          </fieldset>
        );
      })}
      <div className="flex justify-end"><Button size="sm" tone="primary" disabled={!ready || busy} onClick={() => onAnswer(answers)}>Answer</Button></div>
    </div>
  );
}
