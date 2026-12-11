import { useEffect, useState } from 'react';
import type { InboxItem, ProposalView, TeamView } from '../../../../src/engine/types.ts';
import { bridge } from '../../bridge.ts';
import type { Target } from '../../shell/nav.logic.ts';
import { Badge, Button, Eyebrow, FileDiffs, PageHeader, Segmented, TeamUpdate, TextArea, Tile, cx, errorText, when, type PlanRequest } from '../../ui/index.ts';
import { ACTION_WORD, KIND_WORD, inFilter, inboxCounts, inboxEmpty, inboxSummary, itemActions, itemMeta, itemSentence, type InboxAction, type InboxFilter } from './inbox.logic.ts';

/** What needs your OK: deep check drafts to approve, team proposals to review, team updates to apply. Each row says what it is and carries its actions. */
export function InboxScreen({ team, onTeam, onPlan, onGo }: {
  team: TeamView | undefined; onTeam: () => void; onPlan: (request: PlanRequest) => void; onGo: (target: Target) => void;
}) {
  const [filter, setFilter] = useState<InboxFilter>('all');
  const [selected, setSelected] = useState<string>();
  const [busy, setBusy] = useState<string>();
  const [failed, setFailed] = useState<{ id: string; text: string }>();
  // Discard drops the draft for good: the first click asks, the second discards.
  const [confirming, setConfirming] = useState<string>();
  const items = team?.inbox ?? [];
  const counts = inboxCounts(items);
  const shown = items.filter((i) => inFilter(i, filter));
  const item = shown.find((i) => i.id === selected) ?? shown[0];
  const label = (word: string, n: number) => (n > 0 ? `${word} ${n}` : word);
  const empty = inboxEmpty(team !== undefined && team.status.state !== 'unpaired');

  const act = (i: InboxItem, a: InboxAction) => {
    setSelected(i.id);
    setFailed(undefined);
    const run = (go: () => Promise<unknown>) => {
      setBusy(i.id);
      go().then(() => onTeam(), (e: unknown) => setFailed({ id: i.id, text: errorText(e) })).finally(() => setBusy(undefined));
    };
    if (i.kind === 'eval-draft') {
      if (a === 'approve-draft') onGo({ screen: 'evals', open: { kind: 'suite', id: i.suiteId, approve: true } });
      else if (confirming !== i.id) setConfirming(i.id);
      else { setConfirming(undefined); run(() => bridge().api.discardDraft({ suiteId: i.suiteId, version: i.version })); }
    } else if (i.kind === 'proposal' && (a === 'approve' || a === 'reject')) {
      run(() => bridge().api.reviewProposal({ id: i.id, action: a }));
    }
  };

  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Inbox" summary={<p className="mt-1 text-[13px] text-grave" data-testid="inbox-summary">{inboxSummary(counts.all)}</p>}>
        {items.length > 0 ? <Segmented label="Inbox filter" value={filter} onChange={setFilter} options={[
          { value: 'all', label: label('All', counts.all) }, { value: 'team', label: label('Team', counts.team) },
          { value: 'evals', label: label('Deep checks', counts.evals) }, { value: 'updates', label: label('Updates', counts.updates) },
        ]} /> : null}
      </PageHeader>
      {team?.offline && team.status.state !== 'unpaired' ? <p className="px-8 pb-3 text-sm font-medium text-blood-hot" data-testid="inbox-offline">{team.offline}</p> : null}
      {items.length === 0 ? (
        <div className="border-t border-line px-8 py-6">
          <Tile className="max-w-2xl space-y-1.5 px-5 py-4 text-sm" role="region" aria-label="Inbox is empty" data-testid="inbox-empty">
            <p className="font-medium text-bone">{empty.head}</p>
            {empty.lines.map((l) => <p key={l} className="text-fog">{l}</p>)}
          </Tile>
        </div>
      ) : (
      <div className="flex min-h-0 flex-1 border-t border-line">
        <ul className="w-[22rem] shrink-0 overflow-auto border-r border-line" aria-label="Inbox items">
          {shown.length === 0 ? <li className="px-5 py-4 text-sm text-grave">Nothing in this filter.</li> : null}
          {shown.map((i) => {
            const meta = itemMeta(i);
            const on = item?.id === i.id;
            const actions = itemActions(i);
            return (
              <li key={i.id} className={cx('border-b border-line', on ? 'bg-ink shadow-[inset_2px_0_0_var(--color-bone)]' : 'hover:bg-ink/60')}>
                <button type="button" onClick={() => setSelected(i.id)} aria-current={on ? 'true' : undefined} data-testid="inbox-item" data-kind={i.kind}
                  className="no-drag block w-full px-5 pt-3 pb-2 text-left">
                  <span className="flex items-start gap-2">
                    <span className="min-w-0 flex-1 text-sm text-bone" data-testid="inbox-sentence">{itemSentence(i)}</span>
                    {i.act ? <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-bone" aria-label="Yours to act on" /> : null}
                  </span>
                  <span className="mt-1 flex flex-wrap gap-x-2 text-xs text-grave" data-testid="inbox-meta">
                    <span className="whitespace-nowrap">{meta.kind}</span>
                    {meta.at ? <span className="whitespace-nowrap">{when(meta.at)}</span> : null}
                  </span>
                </button>
                {actions.length ? (
                  <div className="flex flex-wrap items-center gap-2 px-5 pb-3" data-testid="inbox-actions">
                    {actions.map((a) => (
                      <Button key={a} size="sm" tone={a === 'reject' || a === 'discard-draft' ? 'quiet-danger' : 'handle'}
                        disabled={busy === i.id || ((a === 'approve' || a === 'reject') && team?.offline !== null && team?.offline !== undefined)}
                        onClick={() => act(i, a)} data-testid={`inbox-${a}`}>{a === 'discard-draft' && confirming === i.id ? 'Discard for good?' : ACTION_WORD[a]}</Button>
                    ))}
                  </div>
                ) : null}
                {failed?.id === i.id ? <p role="alert" className="px-5 pb-3 text-xs font-medium text-blood-hot">{failed.text}</p> : null}
              </li>
            );
          })}
        </ul>
        <section className="min-w-0 flex-1 overflow-auto px-8 py-6" aria-label="Inbox detail">
          {item && team ? <Detail key={item.id} item={item} team={team} onTeam={onTeam} onPlan={onPlan} onGo={onGo} /> : null}
        </section>
      </div>
      )}
    </div>
  );
}

function Detail({ item, team, onTeam, onPlan, onGo }: { item: InboxItem; team: TeamView; onTeam: () => void; onPlan: (request: PlanRequest) => void; onGo: (target: Target) => void }) {
  switch (item.kind) {
    case 'proposal': return <ProposalDetail id={item.id} team={team} onTeam={onTeam} />;
    case 'update': return <TeamUpdate name={item.skill} offline={team.offline} refresh={team} onPlan={onPlan} />;
    case 'eval-draft': return (
      <div className="max-w-2xl space-y-3">
        <Eyebrow>Deep check draft · v{item.version} · {when(item.createdAt)}</Eyebrow>
        <h2 className="text-lg font-semibold">{item.title}</h2>
        <p className="text-sm text-fog">{itemSentence(item)} Nothing runs until you do.</p>
        <div className="flex flex-wrap gap-2">
          <Button tone="primary" onClick={() => onGo({ screen: 'evals', open: { kind: 'suite', id: item.suiteId, approve: true } })}>Approve…</Button>
          <Button tone="handle" onClick={() => onGo({ screen: 'evals', open: { kind: 'suite', id: item.suiteId } })}>Open the deep check</Button>
        </div>
      </div>
    );
  }
}

/** A proposal: its diff, the stale block, and Request changes, Reject and Approve (never your own). */
function ProposalDetail({ id, team, onTeam }: { id: string; team: TeamView; onTeam: () => void }) {
  const [view, setView] = useState<ProposalView>();
  const [error, setError] = useState<string>();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const load = () => { bridge().api.teamProposal(id).then((v) => { setView(v); setError(undefined); }, (e: unknown) => setError(errorText(e))); };
  useEffect(load, [id, team]);
  const act = (go: () => Promise<unknown>) => {
    setBusy(true);
    go().then(() => { setNote(''); onTeam(); load(); }, (e: unknown) => { setError(errorText(e)); load(); }).finally(() => setBusy(false));
  };
  if (!view) return error ? <p role="alert" className="text-sm font-medium text-blood-hot">{error}</p> : <p className="text-sm text-fog">Reading the proposal…</p>;
  const p = view.proposal;
  const blocked = view.canReview ?? (view.stale ? 'The team moved on. Ask the author to update it.' : null);
  return (
    <div className="max-w-4xl space-y-4" data-testid="proposal-detail" data-status={p.status}>
      <div>
        <Eyebrow>#{p.number} · {KIND_WORD[p.kind]} · {p.status}</Eyebrow>
        <h2 className="text-lg font-semibold">{p.name}</h2>
        <p className="text-sm text-fog">by {p.authorName} · {when(p.createdAt)}{p.kind !== 'share' && p.kind !== 'eval-suite' ? ` · on team v${p.baseVersion ?? '?'}` : ''}</p>
        {p.note ? <p className="selectable mt-2 text-sm text-bone">“{p.note}”</p> : null}
        {p.reviewNote ? <p className="selectable mt-2 text-sm text-fog"><span className="font-medium text-bone">{p.reviewerName}:</span> {p.reviewNote}</p> : null}
      </div>
      {error ? <p role="alert" className="text-sm font-medium text-blood-hot">{error}</p> : null}
      {p.evidence ? (
        <Tile className="text-sm text-fog" data-testid="proposal-evidence">
          <Eyebrow>Deep check</Eyebrow>
          {p.evidence.suite} v{p.evidence.version}, run #{p.evidence.run}: {p.evidence.after.passed}/{p.evidence.after.ran} passed{p.evidence.after.rubric !== null ? `, rubric ${p.evidence.after.rubric}` : ''}
          {p.evidence.before ? ` (before: ${p.evidence.before.passed}/${p.evidence.before.ran})` : ''}{p.evidence.reason ? ` · ${p.evidence.reason}` : ''}
        </Tile>
      ) : null}
      {view.stale ? (
        <Tile className="space-y-2 border-blood" role="region" aria-label="Stale" data-testid="stale-block">
          <p className="text-sm font-medium text-blood-hot">
            {view.stale.from === null ? `${team.status.state === 'unpaired' ? 'The team' : team.status.team} already has ${p.name} (v${view.stale.to}).` : `The team moved on from v${view.stale.from} to v${view.stale.to}. Approve is blocked.`}
          </p>
          <p className="text-xs text-fog">What changed on the team since:</p>
          <FileDiffs diffs={view.stale.diff} label="Team changes since" empty="No file differs." />
          <Button size="sm" onClick={() => act(() => bridge().api.teamSync())} disabled={busy}>Refresh</Button>
        </Tile>
      ) : null}
      {view.suite ? (
        <pre className="selectable rounded-xl border border-line p-3 text-xs leading-5 text-fog" aria-label="Suite">{view.suite.join('\n')}</pre>
      ) : <FileDiffs diffs={view.diff} label="Proposed changes" />}
      {view.isAuthor && p.status === 'changes-requested' ? (
        <div className="space-y-2" data-testid="resubmit">
          <p className="text-sm text-fog">Edit your copy of {p.name}, then resubmit: it sends your copy's files now, on the team's current version.</p>
          <TextArea aria-label="Note" rows={2} placeholder="What changed (optional)" value={note} onChange={(e) => setNote(e.target.value)} className="w-full" />
          <Button tone="primary" disabled={busy || team.offline !== null} title={team.offline ?? undefined} onClick={() => act(() => bridge().api.resubmitProposal({ id, note }))}>Edit &amp; resubmit</Button>
        </div>
      ) : null}
      {!view.isAuthor && p.status === 'open' ? (
        <div className="space-y-2" data-testid="review-actions">
          <TextArea aria-label="Review note" rows={2} placeholder="A note for the author (optional)" value={note} onChange={(e) => setNote(e.target.value)} className="w-full" />
          <div className="flex items-center gap-3">
            <Button tone="quiet-danger" disabled={busy || view.canReview !== null} onClick={() => act(() => bridge().api.reviewProposal({ id, action: 'reject', note }))}>Reject</Button>
            <span className="flex-1" />
            <Button tone="handle" disabled={busy || view.canReview !== null} onClick={() => act(() => bridge().api.reviewProposal({ id, action: 'request-changes', note }))}>Request changes</Button>
            <Button tone="primary" disabled={busy || blocked !== null} title={blocked ?? undefined} onClick={() => act(() => bridge().api.reviewProposal({ id, action: 'approve', note }))}>Approve</Button>
            {blocked ? <span className="text-xs text-fog" data-testid="review-blocked">{blocked}</span> : null}
          </div>
        </div>
      ) : null}
      {view.isAuthor && p.status === 'open' ? <p className="text-sm text-fog" data-testid="proposal-waiting">Waiting for another owner or admin.</p> : null}
      {p.status === 'approved' && p.published ? <Badge tone="handle">{`PUBLISHED v${p.published}`}</Badge> : null}
    </div>
  );
}
