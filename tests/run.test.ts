// src/lib/run.ts: one command, its stdout or a plain error.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { run } from '../src/lib/run.ts';

test('a command that ends before it reads its input is an ordinary result, not a crash', async () => {
  const input = 'x'.repeat(4_000_000);
  assert.equal(await run(process.execPath, ['-e', 'require("fs").closeSync(0); console.log("done")'], { input }), 'done\n');
  await assert.rejects(run(process.execPath, ['-e', 'process.exit(3)'], { input }), /exited 3/);
});

test('a letter split between two chunks of output comes out whole', async () => {
  const split = 'const b = Buffer.from("né"); process.stdout.write(b.subarray(0, 2)); setTimeout(() => process.stdout.write(b.subarray(2)), 100)';
  assert.equal(await run(process.execPath, ['-e', split]), 'né');
});
