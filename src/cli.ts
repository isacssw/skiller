#!/usr/bin/env node
// skiller scan [--json] [--home <dir>]
// skiller workflow <entry-skill | skill/playbooks/name.md> [--json] [--home <dir>]
// skiller overview [--json] [--home <dir>]
// skiller server …   the team server (src/server/cli.ts, docs/server.md)
// Read-only: scan, workflow and overview only read the home folder. Each runs the same engine the app runs (src/engine).
import { homedir } from 'node:os';
import { parseArgs } from 'node:util';
import type { ScanResult, Workflow } from './core/types.ts';
import { createEngine } from './engine/index.ts';
import type { Overview } from './engine/types.ts';
import { SERVER_USAGE, serverCommand } from './server/cli.ts';

const USAGE = `usage:
  skiller scan [--json] [--home <dir>]
  skiller workflow <entry-skill | skill/playbooks/name.md> [--json] [--home <dir>]
  skiller overview [--json] [--home <dir>]
${SERVER_USAGE.replace(/^usage:\n/, '')}`;

function printScan(result: ScanResult): void {
  const copies = result.skills.reduce((n, s) => n + s.copies.length, 0);
  const drift = result.skills.filter((s) => s.drift);
  console.log(`${result.skills.length} skills, ${copies} copies, ${drift.length} drifted`);
  for (const s of result.skills) {
    const agents = [...new Set(s.copies.flatMap((c) => c.installs.map((i) => i.agent)))].join(',');
    const flags = [s.drift ? 'DRIFT' : '', s.staleLock ? 'STALE-LOCK' : '', s.source ? '' : 'NO-SOURCE'].filter(Boolean).join(' ');
    console.log(`${s.name}\t${s.copies.length} copies\t${agents}\t${s.source?.url ?? '-'}\t${flags}`);
  }
}

function printWorkflow(w: Workflow): void {
  console.log(`${w.id}: ${w.nodes.length} nodes, ${w.edges.length} edges`);
  for (const e of w.edges) {
    const first = e.calls[0];
    console.log(`${e.from} -> ${e.to}\t${first?.via ?? ''}\t${first?.section ?? ''}`);
  }
}

function printOverview(o: Overview): void {
  const { skills, evidence, reach } = o;
  console.log(`skills    ${skills.total}: ${skills.private} private, ${skills.shared} shared, ${skills.team} team`);
  console.log(`evidence  ${evidence.tested} tested: ${evidence.pass} pass, ${evidence.fail} fail, ${evidence.stale} stale, ${evidence.untested} untested`);
  console.log(`reach     ${reach.loadable}/${reach.total} in every agent you use`);
  for (const a of reach.agents) console.log(`  ${a.label}\t${a.state === 'in-use' ? `${a.loadable}/${a.total}${a.missing.length ? `\tmissing ${a.missing.join(', ')}` : ''}` : 'not checked: user skill folder unknown'}`);
  console.log(`needs you${o.needsYou.rows.length ? '' : '  nothing'}`);
  for (const r of o.needsYou.rows) console.log(`  ${'skill' in r ? `${r.skill}: ` : ''}${r.text}`);
  if (o.needsYou.more) console.log(`  and ${o.needsYou.more} more`);
}

async function main(): Promise<number> {
  if (process.argv[2] === 'server') return serverCommand(process.argv.slice(3), homedir());
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { json: { type: 'boolean', default: false }, home: { type: 'string' }, help: { type: 'boolean', short: 'h' } },
  });
  const [command, entry] = positionals;
  if (values.help || !command) {
    console.log(USAGE);
    return values.help ? 0 : 1;
  }
  const engine = createEngine({ home: values.home ?? homedir() });
  const print = <T>(value: T, human: (v: T) => void): number => {
    if (values.json) console.log(JSON.stringify(value, null, 2));
    else human(value);
    return 0;
  };
  if (command === 'scan') return print(await engine.scan(), printScan);
  if (command === 'workflow' && entry) return print(await engine.workflow(entry), printWorkflow);
  if (command === 'overview') return print(await engine.overview(), printOverview);
  console.error(USAGE);
  return 1;
}

try {
  process.exitCode = await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
