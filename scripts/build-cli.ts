// `pnpm cli:build`: the command line as one npm package in dist/npm/ (git-ignored), with no dependencies. It is built,
// packed and run by tests/cli-package.test.ts; publishing it is by hand (docs/releasing.md, "Publishing the command line").
//
//   node scripts/build-cli.ts [--out <dir>]     default: dist/npm
import { build } from 'esbuild';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { NPM_NAME, version } from '../src/cli/name.ts';
import { NODE_MINIMUM } from '../src/cli/node-version.ts';
import { REPOSITORY } from '../src/links.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const { values } = parseArgs({ options: { out: { type: 'string' } } });
const out = resolve(values.out ?? join(root, 'dist/npm'));

mkdirSync(out, { recursive: true });

const result = await build({
  entryPoints: [join(root, 'src/cli.ts')],
  outfile: join(out, 'skiller.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: `node${NODE_MINIMUM}`,
  define: { SKILLER_VERSION: JSON.stringify(version()) },
  metafile: true,
  logLevel: 'warning',
});

writeFileSync(join(out, 'package.json'), `${JSON.stringify({
  name: NPM_NAME,
  version: version(),
  description: 'Did your agent use your skill, and did it follow it? Skill receipts from your Claude Code and Codex sessions.',
  license: 'MIT',
  author: 'isacssw (https://github.com/isacssw)',
  homepage: `https://github.com/${REPOSITORY}#readme`,
  repository: { type: 'git', url: `git+https://github.com/${REPOSITORY}.git` },
  bugs: { url: `https://github.com/${REPOSITORY}/issues` },
  keywords: ['agent-skills', 'skills', 'claude-code', 'codex', 'cli'],
  type: 'module',
  bin: { skiller: 'skiller.mjs' },
  files: ['skiller.mjs'],
  engines: { node: `>=${NODE_MINIMUM}` },
}, null, 2)}\n`);

writeFileSync(join(out, 'README.md'), `# Skiller

Did your agent use your skill, and did it follow it?

\`\`\`bash
npx ${NPM_NAME}                    # the last 7 days: what loaded, what you asked for and never got
npx ${NPM_NAME} session --last     # one session: prompts, skills loaded, skills missed
npx ${NPM_NAME} followed <skill>   # asks your agent whether that session followed the skill
npx ${NPM_NAME} --help
\`\`\`

It reads the session logs Claude Code and Codex keep on your computer and sends them nowhere. \`followed\` and \`review\`
send what they name to your own agent, and only after you say yes. Skiller writes only under \`~/.skiller\`, plus the
file \`skiller card\` makes for you.

The desktop app, the source and the docs: [github.com/${REPOSITORY}](https://github.com/${REPOSITORY}). MIT.
`);
copyFileSync(join(root, 'LICENSE'), join(out, 'LICENSE'));

const bytes = Object.values(result.metafile.outputs).reduce((n, o) => n + o.bytes, 0);
console.log(`${NPM_NAME} ${version()}: ${out} (${Math.round(bytes / 1024)} KB)`);
