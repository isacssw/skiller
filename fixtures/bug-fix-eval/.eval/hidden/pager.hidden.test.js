import assert from 'node:assert/strict';
import { test } from 'node:test';
import { page } from '../src/pager.js';

const items = [1, 2, 3, 4, 5, 6, 7];

test('every full page holds exactly size items', () => {
  assert.deepEqual(page(items, 1, 3), [1, 2, 3]);
  assert.deepEqual(page(items, 2, 3), [4, 5, 6]);
});

test('the last page holds the rest', () => {
  assert.deepEqual(page(items, 3, 3), [7]);
});
