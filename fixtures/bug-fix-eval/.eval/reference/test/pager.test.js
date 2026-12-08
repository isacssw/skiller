import assert from 'node:assert/strict';
import { test } from 'node:test';
import { page, pageCount } from '../src/pager.js';

test('pageCount rounds up', () => {
  assert.equal(pageCount(10, 3), 4);
  assert.equal(pageCount(9, 3), 3);
});

test('page starts at the right item', () => {
  assert.equal(page([1, 2, 3, 4, 5], 2, 2)[0], 3);
});

test('a page past the end is empty', () => {
  assert.deepEqual(page([1, 2, 3], 3, 2), []);
});

test('a page holds exactly size items', () => {
  assert.deepEqual(page([1, 2, 3, 4, 5], 1, 2), [1, 2]);
});
