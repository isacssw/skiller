import { useEffect, useState } from 'react';
import type { TeamStatus } from '../../../src/engine/types.ts';
import { BrandMark, cx, Icon, LiveDot, type IconName, WORDS } from '../ui/index.ts';
import { SCREENS, type Screen } from './nav.logic.ts';
import { teamTile } from './team.logic.ts';
import { UpdateRow } from './UpdateRow.tsx';

/** The five places. Settings sits in the footer. */
const PLACES = SCREENS.filter((s) => s.id !== 'settings');

export function Sidebar({ screen, onScreen, onTeamSettings, inbox, live = 0, inboxWords, team, scannedAt, home, loading, onRescan, onQuickJump, onConnect, onTeamRetry }: {
  screen: Screen; onScreen: (screen: Screen) => void; onTeamSettings: () => void; inbox: number;
  /** Runs going now: Evals shows a live mark while any is. */
  live?: number;
  /** What the badge counts, in words ("2 eval drafts to review"): its label and tooltip. */
  inboxWords: string; team: TeamStatus | undefined; onConnect: () => void; onTeamRetry: () => void;
  scannedAt?: string; home?: string; loading: boolean; onRescan: () => void; onQuickJump: () => void;
}) {
  const item = (on: boolean) => cx(
    'no-drag flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] font-medium',
    on ? 'bg-ink-hot text-bone' : 'text-fog hover:bg-ink hover:text-bone',
  );
  return (
    <aside className="flex w-56 shrink-0 flex-col border-r border-line bg-void" aria-label="Sidebar">
      {/* Room for the macOS traffic lights; Linux has the desktop's own title bar above the window. */}
      <div className={cx('drag', WORDS.mac ? 'h-11' : 'h-4')} />
      <div className="drag flex items-center gap-2.5 px-4 pb-6">
        <BrandMark size={28} />
        <span className="text-[15px] font-semibold tracking-tight text-bone">Skiller</span>
      </div>
      <button type="button" onClick={onQuickJump} aria-label="Quick jump" title={`Quick jump (${WORDS.mod}K)`} className="no-drag mx-3 mb-4 flex h-8 items-center gap-2 rounded-lg border border-line px-2.5 text-[13px] text-grave hover:border-line-strong hover:text-fog">
        <Icon name="search" />
        <span>Jump to…</span>
        <kbd className="ml-auto font-sans text-[11px] text-grave">{WORDS.mod}K</kbd>
      </button>
      <nav className="flex flex-col gap-0.5 px-3" aria-label="Places">
        {PLACES.map((p) => {
          const on = screen === p.id;
          return (
            <button key={p.id} type="button" onClick={() => onScreen(p.id)} aria-current={on ? 'page' : undefined} className={item(on)}>
              <Icon name={p.id as IconName} className={on ? 'text-bone' : 'text-grave'} />
              {p.label}
              {p.id === 'evals' && live > 0 ? <span className="ml-auto inline-flex" data-testid="evals-live" role="img" aria-label={live === 1 ? 'An eval is running' : `${live} evals running`} title={live === 1 ? 'An eval is running' : `${live} evals running`}><LiveDot /></span> : null}
              {p.id === 'inbox' && inbox > 0 ? <span className="ml-auto min-w-5 rounded-full bg-blood px-1.5 text-center text-[11px] leading-[18px] font-semibold text-white" data-testid="inbox-count" aria-label={inboxWords} title={inboxWords}>{inbox}</span> : null}
            </button>
          );
        })}
      </nav>
      <div className="mt-auto space-y-0.5 px-3 pb-3">
        <UpdateRow compact />
        <TeamTile team={team} onConnect={onConnect} onRetry={onTeamRetry} onSettings={onTeamSettings} />
        <button type="button" onClick={() => onScreen('settings')} aria-current={screen === 'settings' ? 'page' : undefined} className={item(screen === 'settings')}>
          <Icon name="settings" className={screen === 'settings' ? 'text-bone' : 'text-grave'} />
          Settings
        </button>
        <div className="flex h-8 items-center gap-2 px-2.5 text-[11px] text-grave">
          {scannedAt ? <span title={home} data-testid="scanned-at">{loading ? 'Scanning…' : `Scanned ${new Date(scannedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`}</span> : null}
          <button type="button" onClick={onRescan} disabled={loading} aria-label="Rescan" title="Rescan" className="no-drag ml-auto rounded-md p-1 text-grave hover:bg-ink hover:text-bone disabled:opacity-40">
            <Icon name="rescan" />
          </button>
        </div>
      </div>
    </aside>
  );
}

/** The footer Team tile: Connect when unpaired; `acme · up`; offline with when it last synced, and Retry; not paired. */
function TeamTile({ team, onConnect, onRetry, onSettings }: { team: TeamStatus | undefined; onConnect: () => void; onRetry: () => void; onSettings: () => void }) {
  // "synced 14m ago" ages while the window is open.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);
  if (!team) return null;
  const t = teamTile(team, now);
  const click = t.action === 'connect' || t.action === 'pair' ? onConnect : t.action === 'retry' ? onRetry : onSettings;
  const hint = t.action === 'connect' ? 'Connect' : t.action === 'pair' ? 'Pair again' : t.action === 'retry' ? 'Retry' : 'Settings';
  return (
    <button
      type="button"
      onClick={click}
      aria-label={team.state === 'unpaired' ? 'Team: not connected. Connect' : `Team: ${t.label} · ${t.detail}. ${hint}`}
      title={team.state !== 'unpaired' && team.error ? team.error : undefined}
      data-testid="team-tile"
      data-state={team.state}
      className="no-drag w-full rounded-lg px-2.5 py-1.5 text-left text-[13px] font-medium text-fog hover:bg-ink hover:text-bone"
    >
      <span className="flex items-center gap-2">
        <span className={cx('size-2 shrink-0 rounded-full', t.dot === 'up' ? 'bg-up' : t.dot === 'off' ? 'border border-fog' : 'bg-grave')} aria-hidden />
        <span className="truncate">{t.label}</span>
        {t.dot !== 'off' ? <span className="ml-auto truncate text-xs text-grave" data-testid="team-detail">{t.detail}</span> : null}
      </span>
      {t.dot === 'off' ? <span className="mt-0.5 block truncate pl-4 text-[11px] text-fog" data-testid="team-detail">{t.detail}</span> : null}
    </button>
  );
}
