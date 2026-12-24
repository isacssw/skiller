import { useEffect, useRef, useState } from 'react';
import type { SessionReviewView } from '../../../../src/engine/types.ts';
import { bridge } from '../../bridge.ts';
import { Button, Popover, Working, day, errorText } from '../../ui/index.ts';
import { reviewLine, type Days } from './sessions.logic.ts';

type ReviewProps = {
  review: SessionReviewView | undefined; reader: string | null; days: Days; onReview: (v: SessionReviewView) => void; onAgentSettings: () => void;
  /** It didn't start: read the review again, to know whether an agent is set up, or one is going already. */
  onReload: () => void;
};

/** Starts a review, and keeps why it didn't start beside the button that asked: the engine has no record of that. */
function useStart({ days, onReview, onReload }: Pick<ReviewProps, 'days' | 'onReview' | 'onReload'>) {
  const [refused, setRefused] = useState<string>();
  const [starting, setStarting] = useState(false);
  const start = () => {
    setRefused(undefined);
    setStarting(true);
    bridge().api.startSessionReview({ days }).then(onReview, (e: unknown) => { setRefused(errorText(e)); onReload(); }).finally(() => setStarting(false));
  };
  return { start, starting, refused };
}

/** Said wherever something of a session is about to go to an agent. */
export const REDACTED = 'Common keys and passwords are taken out, not every one.';

/** "Find missed skills": says who reads what before anything is sent, then the button that sends it. */
export function FindMissed({ review, reader, days, onReview, onAgentSettings, onReload }: ReviewProps) {
  const { start, starting, refused } = useStart({ days, onReview, onReload });
  // The button that had the focus may be gone with the reason: the focus goes to the one that opened this, so Escape still closes it.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (refused) box.current?.closest('details')?.querySelector('summary')?.focus(); }, [refused]);
  if (!review || review.status === 'running') return null;
  return (
    <Popover label="Find missed skills" summary="Find missed skills" summaryClassName="h-8 rounded-lg border border-line px-3 text-[13px] font-medium text-fog hover:border-line-strong hover:bg-ink hover:text-bone" panelClassName="w-72">
      <div ref={box}>
        {review.blocked ? <Blocked text={review.blocked} onAgentSettings={onAgentSettings} /> : (
          <>
            <p className="text-[13px] leading-5 text-fog" data-testid="review-says">{reader ?? 'Your agent'} reads the prompts you typed in the last {days} days and finds the ones a skill should have caught. They go nowhere else. It uses your plan or credits. {REDACTED}</p>
            {refused ? <p role="alert" className="mt-3 text-[13px] leading-5 text-blood-hot" data-testid="review-refused">{refused}</p> : null}
            <Button tone="primary" className="mt-3 w-full" data-testid="review-start" disabled={starting} onClick={start}>Send to {reader ?? 'your agent'}</Button>
          </>
        )}
      </div>
    </Popover>
  );
}

/** Where the review stands: at work, failed, cancelled, or what the last one read. */
export function ReviewStatus({ review, reader, days, onReview, onAgentSettings, onReload }: ReviewProps & { review: SessionReviewView }) {
  const { start, starting, refused } = useStart({ days, onReview, onReload });
  if (review.status === 'running') {
    return (
      <div className="flex min-h-8 items-center gap-3" data-testid="review-running">
        <Working {...(review.startedAt ? { since: Date.parse(review.startedAt) } : {})}>{review.judge ?? reader ?? 'Your agent'} is reading your prompts…</Working>
        <Button size="sm" tone="ghost" onClick={() => { void bridge().api.cancelSessionReview().then(onReview, () => {}); }}>Cancel</Button>
      </div>
    );
  }
  if (review.status === 'failed') {
    return (
      <div className="flex items-center gap-3 text-[13px]" role="alert" data-testid="review-failed">
        <span className="min-w-0 text-blood-hot">{refused ?? review.error ?? 'The review stopped.'}</span>
        {review.blocked ? <Button size="sm" onClick={onAgentSettings}>Agent settings</Button> : <Button size="sm" disabled={starting} onClick={start}>Try again</Button>}
      </div>
    );
  }
  const line = reviewLine(review, day);
  return line ? <p className="text-xs text-grave tabular-nums" data-testid="review-line">{line}</p> : null;
}

/** Why no agent can read the sessions here, and where to fix it. */
export function Blocked({ text, onAgentSettings }: { text: string; onAgentSettings: () => void }) {
  return (
    <div className="space-y-3 text-[13px] leading-5 text-fog" data-testid="sessions-blocked">
      <p>{text}</p>
      <Button size="sm" onClick={onAgentSettings}>Agent settings</Button>
    </div>
  );
}
