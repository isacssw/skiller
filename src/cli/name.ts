// What the command is called, and how the person in front of it started it.
import { readFileSync } from 'node:fs';

/**
 * The npm package `pnpm cli:build` makes. The one place it is named: `skiller` on npm is another project, and nothing
 * is published yet (docs/releasing.md, "Publishing the command line").
 */
export const NPM_NAME = '@isacbuilds/skiller';

/** Set by scripts/build-cli.ts in the npm bundle, which has no package.json two folders up. */
declare const SKILLER_VERSION: string | undefined;

export function version(): string {
  if (typeof SKILLER_VERSION === 'string') return SKILLER_VERSION;
  return /"version": "([^"]+)"/.exec(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))?.[1] ?? 'unknown';
}

/** What to type for another command, so "next" can be pasted: through npx, `pnpm skiller` in the checkout, or `skiller`. */
export function invocation(env: NodeJS.ProcessEnv): string {
  if (env.npm_command === 'exec') return `npx ${NPM_NAME}`;
  if (env.npm_lifecycle_event === 'skiller') return 'pnpm skiller';
  return 'skiller';
}
