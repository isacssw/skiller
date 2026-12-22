import type { SessionReviewView } from '../../../../src/engine/types.ts';
import { bridge } from '../../bridge.ts';
import { Button, Popover, Working, day } from '../../ui/index.ts';
import { reviewLine } from './sessions.logic.ts';

type ReviewProps = { review: SessionReviewView | undefined; reader: string | null; onReview: (v: SessionReviewView) => void; onAgentSettings: () => void };

/** Starting can fail before it starts (no agent, one already going): that shows where the review does. */
const start = (review: SessionReviewView | undefined, onReview: ReviewProps['onReview']) => {
  bridge().api.startSessionReview().then(onReview, (e: unknown) => { if (review) onReview({ ...review, status: 'failed', error: e instanceof Error ? e.message : String(e) }); });
};

/** "Find missed skills": says who reads what before anything is sent, then the button that sends it. */
export function FindMissed({ review, reader, onReview, onAgentSettings }: ReviewProps) {
  if (!review || review.status === 'running') return null;
  return (
    <Popover label="Find missed skills" summary="Find missed skills" summaryClassName="h-8 rounded-lg border border-line px-3 text-[13px] font-medium text-fog hover:border-line-strong hover:bg-ink hover:text-bone" panelClassName="w-72">
      {review.blocked ? <Blocked text={review.blocked} onAgentSettings={onAgentSettings} /> : (
        <>
          <p className="text-[13px] leading-5 text-fog" data-testid="review-says">{reader ?? 'Your agent'} reads the prompts you typed in the last {review.days} days and finds the ones a skill should have caught. They go nowhere else.</p>
          <Button tone="primary" className="mt-3 w-full" data-testid="review-start" onClick={(e) => { e.currentTarget.closest('details')?.removeAttribute('open'); start(review, onReview); }}>Send to {reader ?? 'your agent'}</Button>
        </>
      )}
    </Popover>
  );
}

/** Where the review stands: at work, failed, cancelled, or what the last one read. */
export function ReviewStatus({ review, reader, onReview, onAgentSettings }: ReviewProps & { review: SessionReviewView }) {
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
        <span className="min-w-0 text-blood-hot">{review.error ?? 'The review stopped.'}</span>
        {review.blocked ? <Button size="sm" onClick={onAgentSettings}>Agent settings</Button> : <Button size="sm" onClick={() => start(review, onReview)}>Try again</Button>}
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
