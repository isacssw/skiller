// The motion system's numbers (ui/motion.logic.ts): springs that settle, counts that stay in bounds, a stagger that
// stops after the first screenful, and the cut that plays only for a finish seen live.
import assert from 'node:assert/strict';
import test from 'node:test';
import { countMs, landed, overshoot, springEasing, springSamples, SPRINGS, staggerDelay } from '../app/renderer/ui/motion.logic.ts';

test('every spring starts at 0, ends at exactly 1, and settles within 600 ms', () => {
  for (const [name, spring] of Object.entries(SPRINGS)) {
    const xs = springSamples(spring);
    assert.equal(xs[0], 0, name);
    assert.equal(xs.at(-1), 1, name);
    const { easing, ms } = springEasing(spring);
    assert.match(easing, /^linear\(0, [\d., -]+, 1\)$/, name);
    assert.ok(ms > 150 && ms <= 600, `${name} settles in ${ms} ms`);
  }
});

test('snap and glide never overshoot; pop overshoots a little, never more than 12%', () => {
  assert.equal(overshoot(SPRINGS.snap), 0);
  assert.equal(overshoot(SPRINGS.glide), 0);
  const pop = overshoot(SPRINGS.pop);
  assert.ok(pop > 0.02 && pop <= 0.12, `pop overshoots ${pop.toFixed(3)}`);
});

test('a count runs longer for a bigger jump, between 360 and 900 ms', () => {
  assert.equal(countMs(0, 0), 360);
  assert.ok(countMs(0, 6) < countMs(0, 400));
  assert.equal(countMs(0, 1e9), 900);
});

test('the first-load stagger moves only the first rows, 22 ms apart', () => {
  assert.deepEqual([0, 1, 11].map((i) => staggerDelay(i)), [0, 22, 242]);
  assert.equal(staggerDelay(12), undefined);
  assert.equal(staggerDelay(499), undefined);
});

test('the cut plays for the run you watched landing, not for an old result, a cancel, or a run still going', () => {
  assert.equal(landed('run-2', undefined, 'run-2'), true, 'the watched run landed');
  assert.equal(landed(undefined, undefined, 'run-1'), false, 'an old result opens still');
  assert.equal(landed('run-2', 'run-2', 'run-1'), false, 'still running');
  assert.equal(landed('run-2', undefined, 'run-1'), false, 'cancelled: the older score still shows, quietly');
  assert.equal(landed('run-2', undefined, undefined), false, 'cancelled with no score at all');
});
