import { useEffect, useState } from 'react';
import type { InboxItem, ProposalView, TeamView } from '../../../../src/engine/types.ts';
import { bridge } from '../../bridge.ts';
import type { Target } from '../../shell/nav.logic.ts';
import { Badge, Button, Eyebrow, FileDiffs, PageHeader, Segmented, TeamUpdate, TextArea, Tile, cx, errorText, when, type PlanRequest } from '../../ui/index.ts';
import { KIND_WORD, inFilter, inboxCounts, inboxSummary, itemText, type InboxFilter } from './inbox.logic.ts';

/** What you can act on: deep check drafts to approve, team proposals to review, team updates to apply. */
export function InboxScreen({ team, onTeam, onPlan, onGo }: {
  team: TeamView | undefined; onTeam: () => void; onPlan: (request: PlanRequest) => void; onGo: (target: Target) => void;
}) {
  const [filter, setFilter] = useState<InboxFilter>('all');
  const [selected, setSelected] = useState<string>();
  const items = team?.inbox ?? [];
  const counts = inboxCounts(items);
  const shown = items.filter((i) => inFilter(i, filter));
  const item = shown.find((i) => i.id === selected) ?? shown[0];
  const label = (word: string, n: number) => (n > 0 ? `${word} ${n}` : word);

  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Inbox" summary={<p className="mt-1 text-[13px] text-grave" data-testid="inbox-summary">{inboxSummary(counts.all)}</p>}>
        <Segmented label="Inbox filter" value={filter} onChange={setFilter} options={[
          { value: 'all', label: label('All', counts.all) }, { value: 'team', label: label('Team', counts.team) },
          { value: 'evals', label: label('Deep checks', counts.evals) }, { value: 'updates', label: label('Updates', counts.updates) },
        ]} />
      </PageHeader>
      {team?.offline && team.status.state !== 'unpaired' ? <p className="px-8 pb-3 text-sm font-medium text-blood-hot" data-testid="inbox-offline">{team.offline}</p> : null}
      <div className="flex min-h-0 flex-1 border-t border-line">
        <ul className="w-80 shrink-0 overflow-auto border-r border-line" aria-label="Inbox items">
          {shown.map((i) => {
            const t = itemText(i);
            const on = item?.id === i.id;
            return (
              <li key={i.id}>
                <button type="button" onClick={() => setSelected(i.id)} aria-current={on ? 'true' : undefined} data-testid="inbox-item" data-kind={i.kind}
                  className={cx('no-drag block w-full border-b border-line px-5 py-3 text-left', on ? 'bg-ink shadow-[inset_2px_0_0_var(--color-bone)]' : 'hover:bg-ink/60')}>
                  <div className="flex items-center gap-2 text-sm font-medium text-bone">
                    <span className="truncate">{t.title}</span>
                    {i.act ? <span className="ml-auto size-1.5 shrink-0 rounded-full bg-bone" aria-label="Yours to act on" /> : null}
                  </div>
                  <div className="truncate text-xs text-grave">{t.line}</div>
                </button>
              </li>
            );
          })}
          {shown.length === 0 ? (
            <li className="px-5 py-6 text-sm text-fog" data-testid="inbox-empty">
              {team?.status.state === 'unpaired' ? 'Deep check drafts land here. Connect a team for its proposals and updates.' : 'Nothing here.'}
            </li>
          ) : null}
        </ul>
        <section className="min-w-0 flex-1 overflow-auto px-8 py-6" aria-label="Inbox detail">
          {item && team ? <Detail key={item.id} item={item} team={team} onTeam={onTeam} onPlan={onPlan} onGo={onGo} /> : null}
        </section>
      </div>
    </div>
  );
}

function Detail({ item, team, onTeam, onPlan, onGo }: { item: InboxItem; team: TeamView; onTeam: () => void; onPlan: (request: PlanRequest) => void; onGo: (target: Target) => void }) {
  switch (item.kind) {
    case 'proposal': return <ProposalDetail id={item.id} team={team} onTeam={onTeam} />;
    case 'update': return <TeamUpdate name={item.skill} offline={team.offline} refresh={team} onPlan={onPlan} />;
    case 'eval-draft': return (
      <div className="space-y-3">
        <h2 className="text-lg font-semibold">{itemText(item).title}</h2>
        <p className="text-sm text-fog">The agent drafted v{item.version} on {when(item.createdAt)}. Only you approve it.</p>
        <Button tone="primary" onClick={() => onGo({ screen: 'evals', open: { kind: 'suite', id: item.suiteId } })}>Open the deep check</Button>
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
  const blocked = view.canReview ?? (view.stale ? 'The team moved on since: refresh, then ask the author to update it.' : null);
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
            {view.stale.from === null ? `${team.status.state === 'unpaired' ? 'The team' : team.status.team} already has ${p.name} (v${view.stale.to}).` : `The team moved on from v${view.stale.from} to v${view.stale.to} since this was proposed. Approve is blocked.`}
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
      {view.isAuthor && p.status === 'open' ? <p className="text-sm text-fog" data-testid="proposal-waiting">Waiting for another owner or admin to review it.</p> : null}
      {p.status === 'approved' && p.published ? <Badge tone="handle">{`PUBLISHED v${p.published}`}</Badge> : null}
    </div>
  );
}
