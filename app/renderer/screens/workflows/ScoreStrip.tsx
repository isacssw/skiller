import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { ScorePoint } from '../../../../src/engine/model.ts';
import type { ScoreView } from '../../../../src/engine/types.ts';
import { Badge, Button, Eyebrow, InfoTip, Segmented, cx } from '../../ui/index.ts';
import { ALL_CHECKS, NOT_FULLY_SCORED } from './compare.logic.ts';
import { completionText, emptyScore, gradedText, policyLine, headline, layoutPlot, pct, rubricEyebrow, rubricText, shortDate, tickLabel, verdictWord, type Plot } from './scores.logic.ts';

// The plots draw in the icon's colours (docs/design/style.md); SVG can't read Tailwind classes.
const C = { void: '#09090b', line: '#2e2e35', grave: '#8e8e98', fog: '#a1a1aa', bone: '#ececef', blood: '#e01e37' };

type Mode = 'chart' | 'table';

/** Room left of each plot for its y axis labels ("100%"). */
const LEFT = 32;

/**
 * Two aligned plots on one date axis (Trials passed, Rubric), compact with Expand, and a table of the
 * same runs. The bar on the first is the suite's pass policy, the one a run's PASS / FAIL is judged by.
 */
export function ScoreStrip({ view, selected, onSelect, noSuite, unread }: {
  view: ScoreView | undefined;
  selected: string | undefined; onSelect: (run: string) => void; noSuite?: string;
  /** The runs couldn't be read: whose they are ("acme's") and why. */
  unread?: { whose: string; why: string } | undefined;
}) {
  const [expanded, setExpanded] = useState(false);
  const [mode, setMode] = useState<Mode>('chart');

  if (unread || !view || view.points.length === 0) {
    const empty = emptyScore(view, noSuite, unread);
    return (
      <section aria-label="Score over time" className="mx-8 mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-xl border border-line px-4 py-3">
        <p className="text-[13px] text-bone" data-testid="score-empty">{empty.title}</p>
        <p className="text-xs text-grave" data-testid="score-empty-next">{empty.next}</p>
      </section>
    );
  }

  const latest = headline(view.points);
  const height = expanded ? 120 : 46;
  const plotOf = (width: number) => layoutPlot(view.points, view.gaps, view.ticks, width);
  /** The suite's pass policy, drawn faint across the Trials passed plot. */
  const bar = view.suite?.passPolicy.completionAtLeast ?? null;
  return (
    <section aria-label="Score over time" className="@container mx-8 mb-3 space-y-2">
      <div className="flex items-center gap-3">
        <Segmented<Mode> label="Score view" value={mode} options={[{ value: 'chart', label: 'Chart' }, { value: 'table', label: 'Table' }]} onChange={setMode} />
        {mode === 'chart' ? (
          <Button size="sm" tone="ghost" className="ml-auto" aria-pressed={expanded} onClick={() => setExpanded((e) => !e)}>{expanded ? 'Compact' : 'Expand'}</Button>
        ) : null}
      </div>
      {mode === 'chart' ? (
        <div className="grid grid-cols-1 gap-4 @[30rem]:grid-cols-2">
          <PlotTile
            name={ALL_CHECKS}
            point="completion"
            eyebrow={ALL_CHECKS}
            tip={<span data-testid="score-policy">{policyLine(bar)}</span>}
            big={latest ? `${latest.completion.passed}` : '—'}
            unit={latest ? `/${latest.completion.ran}${latest.completion.errored ? ` · ${latest.completion.errored} errored` : ''}` : ''}
            testid="score-completion"
            plotOf={plotOf} height={height} expanded={expanded} selected={selected} onSelect={onSelect}
            value={(p) => p.completion}
            bar={bar}
            label={(p) => { const s = view.points.find((x) => x.run === p.run); return s ? `Run #${p.number}: ${ALL_CHECKS.toLowerCase()} ${completionText(s)}, ${verdictWord(s).toLowerCase()}` : ''; }}
            showTicks
          />
          <PlotTile
            name="Rubric"
            point="rubric"
            eyebrow={rubricEyebrow(latest)}
            hint={latest?.rubric.unknown ? NOT_FULLY_SCORED : undefined}
            big={latest?.rubric.score === null || !latest ? '—' : String(latest.rubric.score)}
            unit={latest?.rubric.incomplete ? '/100 incomplete' : '/100'}
            testid="score-rubric"
            plotOf={plotOf} height={height} expanded={expanded} selected={selected} onSelect={onSelect}
            value={(p) => (p.rubric === null ? null : p.rubric / 100)}
            label={(p) => { const s = view.points.find((x) => x.run === p.run); return s ? `Run #${p.number}: rubric ${rubricText(s)}, ${gradedText(s)}` : ''; }}
          />
        </div>
      ) : <ScoreTable points={view.points} selected={selected} onSelect={onSelect} />}
    </section>
  );
}

function PlotTile({ name, point, eyebrow, tip, hint, big, unit, testid, plotOf, height, expanded, selected, onSelect, value, label, showTicks, bar }: {
  name: string; /** What each point's data-point starts with: the same whatever the heading says. */ point: 'completion' | 'rubric'; eyebrow: string; /** An ⓘ beside the heading. */ tip?: ReactNode; /** The heading's explanation, on hover. */ hint?: string | undefined; big: string; unit: string; testid: string; plotOf: (width: number) => Plot; height: number; expanded: boolean;
  selected: string | undefined; onSelect: (run: string) => void; value: (p: Plot['points'][number]) => number | null;
  label: (p: Plot['points'][number]) => string; showTicks?: boolean; /** A threshold, 0 to 1, drawn as a faint line. */ bar?: number | null;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(240);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.max(80, Math.floor(el.clientWidth) - LEFT)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const plot = plotOf(width);
  const left = LEFT;
  // Room above the plot for a gap's label (9 px type), so it is never cut by the top edge.
  const top = 20;
  // Below the axis: each run's label, then a skill change's tick and name; expanded, the dates too.
  const bottom = (showTicks && plot.ticks.length ? 34 : 18) + (expanded ? 12 : 0);
  const h = height + top + bottom;
  const y = (v: number) => top + (1 - v) * height;
  const byRun = new Map(plot.points.map((p) => [p.run, p]));
  return (
    <div className="rounded-xl border border-line bg-panel px-4 py-3" role="region" aria-label={name}>
      <Eyebrow className="mb-1 flex items-center gap-1.5">
        {hint ? <span title={hint} className="cursor-help underline decoration-line-strong decoration-dotted underline-offset-2" data-testid="rubric-hint">{eyebrow}</span> : <span>{eyebrow}</span>}
        {tip ? <InfoTip label="Pass policy">{tip}</InfoTip> : null}
      </Eyebrow>
      <div className="flex items-end gap-3">
        <div className="shrink-0 pb-1" data-testid={testid}>
          <span className="text-2xl font-semibold tracking-tight text-bone tabular-nums">{big}</span>
          <span className="text-[13px] text-grave">{unit}</span>
        </div>
        <div ref={box} className="min-w-0 flex-1">
        <svg width={width + left} height={h} role="group" aria-label={`${name} over time`}>
          <g transform={`translate(${left},0)`}>
          <line x1={0} x2={width} y1={y(0)} y2={y(0)} stroke={C.line} strokeWidth={1} />
          {expanded ? [0.5, 1].map((v) => <line key={v} x1={0} x2={width} y1={y(v)} y2={y(v)} stroke={C.line} strokeWidth={1} strokeDasharray="2 4" />) : null}
          {/* A minimal y axis: 0 and the top, and the middle when expanded. */}
          {(expanded ? [0, 0.5, 1] : [0, 1]).map((v) => <text key={v} x={-5} y={y(v) + 3} textAnchor="end" fontSize={9} fill={C.grave} data-axis={v}>{name === 'Rubric' ? Math.round(v * 100) : `${Math.round(v * 100)}%`}</text>)}
          {bar !== null && bar !== undefined ? (
            <line x1={0} x2={width} y1={y(bar)} y2={y(bar)} stroke={C.fog} strokeOpacity={0.35} strokeWidth={1} strokeDasharray="4 4" data-bar={bar}>
              <title>Threshold: {Math.round(bar * 100)}%</title>
            </line>
          ) : null}
          {plot.gaps.map((g) => (
            <g key={g.x} data-gap={g.label}>
              <line x1={g.x} x2={g.x} y1={top - 6} y2={y(0)} stroke={C.grave} strokeWidth={1} strokeDasharray="3 3" />
              <text x={g.x} y={top - 9} textAnchor="middle" fontSize={10} fontWeight={500} fill={C.grave}>{/^suite v\d+$/.test(g.label) ? `tasks edited (${g.label.replace('suite ', '')})` : g.label}<title>The suite changed here, so runs on each side aren't compared.</title></text>
            </g>
          ))}
          {plot.segments.map((seg) => {
            const pts = seg.flatMap((run) => { const p = byRun.get(run); const v = p ? value(p) : null; return p && v !== null && !p.hollow ? [`${p.x},${y(v)}`] : []; });
            return pts.length > 1 ? <polyline key={seg.join()} points={pts.join(' ')} fill="none" stroke={name === 'Rubric' ? C.fog : C.bone} strokeWidth={1.5} strokeDasharray={name === 'Rubric' ? '4 3' : undefined} /> : null;
          })}
          {showTicks ? plot.ticks.map((t) => (
            <g key={`${t.run}-${t.skill}`} data-tick={t.skill}>
              <path d={`M${t.x - 4},${y(0) + 22} L${t.x + 4},${y(0) + 22} L${t.x},${y(0) + 16} Z`} fill={C.fog} />
              {(() => { const at = tickLabel(t.x, t.skill, width, left); return <text x={at.x} y={y(0) + 32} textAnchor={at.anchor} fontSize={10} fontWeight={500} fill={C.grave}>{t.skill}</text>; })()}
            </g>
          )) : null}
          {expanded ? plot.axis.map((a) => <text key={a.label} x={a.x} y={h - 2} textAnchor="middle" fontSize={10} fill={C.grave}>{a.label}</text>) : null}
          {/* Each run's number under the axis, apart from the point, so the point alone takes the click. */}
          <g aria-hidden pointerEvents="none">
            {plot.points.map((p) => (value(p) === null ? null : <text key={p.run} x={p.x} y={y(0) + 12} textAnchor="middle" fontSize={9} fontWeight={500} fill={C.grave} data-run-label>#{p.number}</text>))}
          </g>
          {plot.points.map((p) => {
            const v = value(p);
            if (v === null) return null;
            const on = p.run === selected;
            return (
              <g
                key={p.run}
                role="button"
                tabIndex={0}
                aria-pressed={on}
                aria-label={label(p)}
                data-point={`${point}-${p.number}`}
                data-hollow={p.hollow}
                onClick={() => onSelect(p.run)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(p.run); } }}
                style={{ cursor: 'pointer', outline: 'none' }}
              >
                <circle cx={p.x} cy={y(v)} r={10} fill="transparent" />
                <circle className="focus-ring" cx={p.x} cy={y(v)} r={8} fill="none" strokeWidth={2} strokeDasharray="3 2" />
                {on ? <circle cx={p.x} cy={y(v)} r={7} fill="none" stroke={C.bone} strokeWidth={1.5} /> : null}
                {name === 'Rubric' && p.incomplete
                  ? <rect x={p.x - 4} y={y(v) - 4} width={8} height={8} transform={`rotate(45 ${p.x} ${y(v)})`} fill={C.void} stroke={C.fog} strokeWidth={1.5} data-incomplete />
                  : <circle cx={p.x} cy={y(v)} r={3.5} fill={p.hollow ? C.void : name === 'Rubric' ? C.fog : C.bone} stroke={name === 'Rubric' ? C.fog : C.bone} strokeWidth={1.5} />}
              </g>
            );
          })}
          </g>
        </svg>
        </div>
      </div>
    </div>
  );
}

function ScoreTable({ points, selected, onSelect }: { points: ScorePoint[]; selected: string | undefined; onSelect: (run: string) => void }) {
  return (
    <div className="max-h-64 overflow-auto rounded-xl border border-line">
      <table className="w-full text-xs" aria-label="Score table">
        <thead className="sticky top-0 bg-void text-left text-[11px] font-medium text-grave">
          <tr className="border-b border-line">
            <th className="px-3 py-1.5">Run</th><th className="px-3 py-1.5">Date</th><th className="px-3 py-1.5">Suite</th><th className="px-3 py-1.5">Status</th>
            <th className="px-3 py-1.5">{ALL_CHECKS}</th><th className="px-3 py-1.5">Rubric</th><th className="px-3 py-1.5">Scored</th>
            <th className="px-3 py-1.5">pass@3</th><th className="px-3 py-1.5">pass^3</th><th className="px-3 py-1.5">Verdict</th>
          </tr>
        </thead>
        <tbody>
          {[...points].reverse().map((p) => {
            const word = verdictWord(p);
            return (
              <tr key={p.run} data-row-run={p.number} onClick={() => onSelect(p.run)} aria-selected={p.run === selected}
                className={cx('cursor-pointer border-b border-line last:border-0', p.run === selected ? 'bg-ink' : 'hover:bg-ink')}>
                <td className="px-3 py-1.5"><button type="button" className="font-medium text-bone hover:underline" onClick={(e) => { e.stopPropagation(); onSelect(p.run); }}>#{p.number}</button></td>
                <td className="px-3 py-1.5 text-fog">{shortDate(p.date)}</td>
                <td className="px-3 py-1.5 text-fog">v{p.suite.version}</td>
                <td className="px-3 py-1.5 text-fog">{p.status}</td>
                <td className="px-3 py-1.5 font-medium text-bone tabular-nums">{completionText(p)}</td>
                <td className="px-3 py-1.5 font-medium text-bone tabular-nums">{rubricText(p)}</td>
                <td className="px-3 py-1.5 text-fog">{gradedText(p)}</td>
                <td className="px-3 py-1.5 text-fog tabular-nums">{pct(p.passAt3)}</td>
                <td className="px-3 py-1.5 text-fog tabular-nums">{pct(p.passHat3)}</td>
                <td className="px-3 py-1.5"><Badge tone={word === 'FAIL' ? 'blood' : word === 'PASS' ? 'handle' : 'outline'}>{word}</Badge></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
