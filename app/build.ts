// Bundles the Electron main process and preload with esbuild. Run with `pnpm app:build`.
import { build } from 'esbuild';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

await build({
  entryPoints: [join(root, 'app/main/index.ts')],
  outfile: join(root, 'app/out/main/index.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  packages: 'external',
  sourcemap: 'linked',
  logLevel: 'info',
});

// The preload runs sandboxed: one CommonJS file that only requires `electron`.
await build({
  entryPoints: [join(root, 'app/preload.ts')],
  outfile: join(root, 'app/out/preload.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node24',
  external: ['electron'],
  sourcemap: 'linked',
  logLevel: 'info',
});
