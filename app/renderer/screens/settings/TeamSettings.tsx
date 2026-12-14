import { useEffect, useState, type ReactNode } from 'react';
import type { AuditEvent, TeamDevice, TeamView } from '../../../../src/engine/types.ts';
import { bridge } from '../../bridge.ts';
import { Badge, Button, Select, Tile, Toggle, cx, day, errorText, when, WORDS } from '../../ui/index.ts';
import { memberControls, stoppable, teamStatusLine } from './team-settings.logic.ts';

const ago = (iso: string | null): string => {
  if (!iso) return 'never';
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  return m < 1 ? 'just now' : m < 60 ? `${m}m ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`;
};

/** Settings › Team: the connection, members and roles, eval access, what's shared, devices, the audit log, Disconnect. */
export function TeamSettings({ team, onTeam }: { team: TeamView; onTeam: () => void }) {
  const [devices, setDevices] = useState<TeamDevice[]>();
  const [audit, setAudit] = useState<AuditEvent[]>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const paired = team.status.state !== 'unpaired';
  const name = team.status.state === 'unpaired' ? 'the team' : team.status.team;
  useEffect(() => {
    if (!paired || team.offline) return;
    bridge().api.teamDevices().then(setDevices, () => setDevices(undefined));
    if (team.me?.role !== 'member') bridge().api.teamAudit().then(setAudit, () => setAudit(undefined));
  }, [team, paired]);
  const act = (go: () => Promise<unknown>) => {
    setBusy(true);
    setError(undefined);
    go().then(() => onTeam(), (e: unknown) => setError(errorText(e))).finally(() => setBusy(false));
  };
  if (!paired) return null;
  const shared = stoppable(team);
  return (
    <div className="space-y-6" role="region" aria-label="Team">
      <Tile className="flex flex-wrap items-center gap-x-6 gap-y-3 px-5 py-4">
        <div className="min-w-0 flex-1">
        <p className="selectable flex items-center gap-2 text-[13px] text-bone" data-testid="team-status-line"><span aria-hidden className={cx('size-1.5 shrink-0 rounded-full', team.offline ? 'bg-blood' : 'bg-up')} />{teamStatusLine(team, ago)}</p>
        {team.offline ? <p className="mt-1 text-sm text-blood-hot">{team.offline}</p> : null}
        {error ? <p role="alert" className="mt-1 text-sm text-blood-hot">{error}</p> : null}
        </div>
        <div className="flex shrink-0 gap-2">
          <Button size="sm" disabled={busy} onClick={() => act(() => bridge().api.teamSync())}>Sync now</Button>
          <Button size="sm" tone="ghost" disabled={busy} onClick={() => act(() => bridge().api.teamDisconnect())}>Disconnect {WORDS.here}</Button>
        </div>
      </Tile>
      <Section title="Members">
        <table className="w-full text-[13px]" aria-label="Members">
          <tbody>
            {team.members.map((m) => {
              const c = memberControls(m, team);
              const evalsCell = team.members.some((x) => x.role === 'member');
              return (
                <tr key={m.id} className="border-b border-line transition-colors last:border-0 hover:bg-ink/60" data-testid="member-row" data-member={m.id}>
                  <td className="py-2 pr-4 pl-4 font-medium text-bone">{m.name}{m.id === team.me?.id ? ' (you)' : ''}</td>
                  <td className="px-4 py-1.5">
                    {c.role === null && m.role !== 'owner' ? (
                      <Select aria-label={`Role of ${m.name}`} value={m.role} disabled={busy} onChange={(e) => { const role = e.target.value === 'admin' ? 'admin' : 'member'; act(() => bridge().api.setMemberRole({ member: m.id, role })); }}>
                        <option value="admin">admin</option>
                        <option value="member">member</option>
                      </Select>
                    ) : <Badge tone={m.role === 'owner' ? 'handle' : 'outline'}>{m.role.toUpperCase()}</Badge>}
                  </td>
                  <td className={cx('px-4 py-1.5 text-fog', !evalsCell && 'text-right')}>{m.devices} {m.devices === 1 ? 'Mac' : 'Macs'}</td>
                  {evalsCell ? (
                    <td className="py-2 pr-4 pl-4 text-right">
                      {m.role === 'member' ? (
                        <Toggle on={c.allowed} disabled={busy || c.evals !== null} {...(c.evals ? { title: c.evals } : {})} onChange={(allowed) => act(() => bridge().api.setEvalAccess({ member: m.id, allowed }))}>Runs team deep checks</Toggle>
                      ) : null}
                    </td>
                  ) : null}
                </tr>
              );
            })}
          </tbody>
        </table>
        {team.can?.allowEvals && team.members.some((m) => m.role === 'member') ? <p className="border-t border-line px-4 py-2 text-xs text-grave" data-testid="eval-access-off">{team.can.allowEvals}</p> : null}
      </Section>
      <Section title="What's shared">
        {team.skills.length === 0 ? <p className="px-4 py-3 text-[13px] text-grave">{name} has no skills yet.</p> : (
          <ul className="divide-y divide-line" aria-label="What's shared">
            {team.skills.map((s) => (
              <li key={s.name} className="flex min-h-11 items-center gap-3 px-4 py-1.5 text-[13px]" data-testid="shared-skill">
                <span className="font-medium text-bone">{s.name}</span>
                <span className="text-fog">v{s.version} · shared by {s.sharedByYou ? 'you' : s.ownerName}</span>
                {shared.includes(s.name) ? <Button size="sm" tone="ghost" className="ml-auto" disabled={busy || team.offline !== null} onClick={() => act(() => bridge().api.stopSharing(s.name))}>Stop sharing</Button> : null}
              </li>
            ))}
          </ul>
        )}
      </Section>
      {devices ? (
        <Section title={`Devices${team.me?.role === 'owner' ? '' : ' · yours'}`}>
          <ul className="divide-y divide-line" aria-label="Devices">
            {devices.map((d) => (
              <li key={d.id} className="flex min-h-11 items-center gap-3 px-4 py-1.5 text-[13px]" data-testid="device-row">
                <span className="font-medium text-bone">{d.name}{d.thisMac ? ` (${WORDS.here})` : ''}</span>
                <span className="text-fog">{d.memberName} · paired {day(d.addedAt)}</span>
                <Button size="sm" tone="ghost" className="ml-auto" disabled={busy} onClick={() => act(async () => { setDevices(await bridge().api.revokeDevice(d.id)); })}>Revoke</Button>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
      {audit?.length ? (
        <Section title="Audit log">
          <ul className="space-y-1 px-4 py-3 text-xs text-fog" aria-label="Audit log">
            {[...audit].reverse().slice(0, 12).map((a) => <li key={a.id} className="tabular-nums"><span className="text-grave">{when(a.at)}</span> · <span className="text-bone">{a.whoName}</span> {a.what}</li>)}
          </ul>
        </Section>
      ) : null}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-2 text-xs font-medium text-grave">{title}</h3>
      <div className="rounded-xl border border-line bg-panel">{children}</div>
    </section>
  );
}
