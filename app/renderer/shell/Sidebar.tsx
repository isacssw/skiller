import { useEffect, useRef, useState } from 'react';
import type { TeamStatus } from '../../../src/engine/types.ts';
import { BrandMark, cx, Icon, type IconName, when, WORDS } from '../ui/index.ts';
import { useSlider } from '../ui/slider.ts';
import { checkedAgo, PLACE_KEY, rescanTip, SCREENS, type Screen } from './nav.logic.ts';
import { teamTile } from './team.logic.ts';
import { settingsUpdateDot } from './update.logic.ts';
import { UpdateNotice } from './UpdateNotice.tsx';
import { useAppUpdate } from './useAppUpdate.ts';

const PLACES = SCREENS.filter((s) => s.id !== 'settings');
const TEAM_PLACES = [...PLACES, { id: 'inbox', label: 'Inbox' } as const];

export function Sidebar({ screen, onScreen, onTeamSettings, team, scannedAt, home, folders, loading, onRescan, onQuickJump, onConnect, onTeamRetry }: {
  screen: Screen; onScreen: (screen: Screen) => void; onTeamSettings: () => void;
  team: TeamStatus | undefined; onConnect: () => void; onTeamRetry: () => void;
  scannedAt?: string; home?: string; folders?: { path: string; exists: boolean; kind: string }[]; loading: boolean; onRescan: () => void; onQuickJump: () => void;
}) {
  // "2 min ago" ages while the window is open.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => { setNow(Date.now()); }, [scannedAt]);
  const tip = rescanTip(folders ?? [], home ?? '');
  const [update, setUpdate] = useAppUpdate();
  const dot = settingsUpdateDot(update);
  // The current place: a raised fill with a thin bone edge at its left (selection is neutral, docs/design/style.md).
  // In Places one bone mark glides between them (the rail); Settings, alone in the footer, draws its own.
  const item = (on: boolean, own = true) => cx(
    'no-drag relative flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] font-medium transition-colors',
    own && 'before:absolute before:top-2 before:bottom-2 before:left-0 before:w-0.5 before:rounded-full before:bg-bone before:transition-opacity',
    on ? cx('edge-raised bg-ink-hot text-bone', own && 'before:opacity-100') : cx('text-fog hover:bg-ink hover:text-bone', own && 'before:opacity-0'),
  );
  const nav = useRef<HTMLElement>(null);
  const rail = useSlider(nav, `[data-place="${screen}"]`);
  const keyTip = (label: string, s: Screen) => `${label} (${WORDS.mod}${PLACE_KEY[s]})`;
  return (
    <aside className="flex w-56 shrink-0 flex-col border-r border-line" aria-label="Sidebar">
      {/* Room for the macOS traffic lights; Linux has the desktop's own title bar above the window. */}
      <div className={cx('drag', WORDS.mac ? 'h-11' : 'h-4')} />
      <div className="drag flex items-center gap-2.5 px-4 pb-6">
        <BrandMark size={28} />
        <span className="text-[15px] font-semibold tracking-tight text-bone">Skiller</span>
      </div>
      <button type="button" onClick={onQuickJump} aria-label="Quick jump" title={`Quick jump (${WORDS.mod}K)`} className="group no-drag mx-3 mb-4 flex h-8 items-center gap-2 rounded-lg border border-line bg-panel px-2.5 text-[13px] text-grave transition-colors hover:border-line-strong hover:text-fog">
        <Icon name="search" className="transition-colors group-hover:text-fog" />
        <span>Jump to…</span>
        <kbd className="keycap ml-auto rounded border border-line px-1 text-grave transition-colors group-hover:border-line-strong">{WORDS.mod}K</kbd>
      </button>
      <nav ref={nav} className="relative mx-3 flex flex-col gap-0.5" aria-label="Places">
        {rail ? <span aria-hidden data-still={rail.still || undefined} className="slider top-0 left-0 z-10 h-4 w-0.5 rounded-full bg-bone" style={{ transform: `translateY(${rail.y + rail.h / 2 - 8}px)` }} /> : null}
        {(team && team.state !== 'unpaired' ? TEAM_PLACES : PLACES).map((p) => {
          const on = screen === p.id;
          return (
            <button key={p.id} type="button" data-place={p.id} onClick={() => onScreen(p.id)} aria-current={on ? 'page' : undefined} title={keyTip(p.label, p.id)} className={item(on, false)}>
              <Icon name={p.id as IconName} className={on ? 'text-bone' : 'text-grave'} />
              {p.label}
            </button>
          );
        })}
      </nav>
      <div className="mt-auto space-y-0.5 px-3 pb-3">
        <UpdateNotice view={update} onView={setUpdate} onSettings={screen === 'settings'} />
        {/* A team shows here once connected; Connect is in Settings › Team. */}
        {team && team.state !== 'unpaired' ? <TeamTile team={team} onConnect={onConnect} onRetry={onTeamRetry} onSettings={onTeamSettings} /> : null}
        <button type="button" onClick={() => onScreen('settings')} aria-current={screen === 'settings' ? 'page' : undefined} title={dot ?? keyTip('Settings', 'settings')} className={item(screen === 'settings')}>
          <Icon name="settings" className={screen === 'settings' ? 'text-bone' : 'text-grave'} />
          Settings
          {/* A newer Skiller waits in Settings › General. */}
          {dot ? <span data-testid="settings-update-dot" className="ml-auto size-1.5 rounded-full bg-blood" aria-hidden /> : null}
        </button>
        <div className="flex h-8 items-center gap-2 px-2.5 text-[11px] text-grave">
          {scannedAt ? <span className="truncate" title={when(scannedAt)} data-testid="scanned-at">{loading ? 'Checking your skills…' : checkedAgo(scannedAt, now)}</span> : null}
          <button type="button" onClick={onRescan} disabled={loading} aria-label="Rescan" title={tip} className="no-drag ml-auto grid size-8 shrink-0 place-items-center rounded-md text-grave hover:bg-ink hover:text-bone disabled:opacity-40">
            <Icon name="rescan" className={loading ? 'animate-spin' : undefined} />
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
