// The words for `skiller scan`, `skiller workflow` and `skiller overview`.
import type { ScanResult, Workflow } from '../core/types.ts';
import type { Overview } from '../engine/types.ts';

export function printScan(result: ScanResult): string {
  const copies = result.skills.reduce((n, s) => n + s.copies.length, 0);
  const drift = result.skills.filter((s) => s.drift);
  return [`${result.skills.length} skills, ${copies} copies, ${drift.length} drifted`, ...result.skills.map((s) => {
    const agents = [...new Set(s.copies.flatMap((c) => c.installs.map((i) => i.agent)))].join(',');
    const flags = [s.drift ? 'DRIFT' : '', s.staleLock ? 'STALE-LOCK' : '', s.source ? '' : 'NO-SOURCE'].filter(Boolean).join(' ');
    return `${s.name}\t${s.copies.length} copies\t${agents}\t${s.source?.url ?? '-'}\t${flags}`;
  })].join('\n');
}

export function printWorkflow(w: Workflow): string {
  return [`${w.id}: ${w.nodes.length} nodes, ${w.edges.length} edges`, ...w.edges.map((e) => {
    const first = e.calls[0];
    return `${e.from} -> ${e.to}\t${first?.via ?? ''}\t${first?.section ?? ''}`;
  })].join('\n');
}

export function printOverview(o: Overview): string {
  const { skills, evidence, reach } = o;
  return [
    `skills    ${skills.total}: ${skills.private} private, ${skills.shared} shared, ${skills.team} team`,
    `evidence  ${evidence.tested} tested: ${evidence.pass} pass, ${evidence.fail} fail, ${evidence.stale} stale, ${evidence.untested} untested`,
    `reach     ${reach.loadable}/${reach.total} in every agent you use`,
    ...reach.agents.map((a) => `  ${a.label}\t${a.state === 'in-use' ? `${a.loadable}/${a.total}${a.missing.length ? `\tmissing ${a.missing.join(', ')}` : ''}` : 'not checked: user skill folder unknown'}`),
    `needs you${o.needsYou.rows.length ? '' : '  nothing'}`,
    ...o.needsYou.rows.map((r) => `  ${'skill' in r ? `${r.skill}: ` : ''}${r.text}`),
    ...(o.needsYou.more ? [`  and ${o.needsYou.more} more`] : []),
  ].join('\n');
}
