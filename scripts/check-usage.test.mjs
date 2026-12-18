import test from 'node:test';
import assert from 'node:assert/strict';
import { routerUsage, usageRange, usageRanges } from '../lib/usage-stats.mjs';

const localNow = new Date(2026, 11, 18, 14, 25, 30, 0).getTime();

test('usageRange uses the local calendar and includes the current bucket', () => {
  const today = usageRange(1, localNow);
  assert.deepEqual(today.buckets, ['2026-12-18 00', '2026-12-18 01', '2026-12-18 02', '2026-12-18 03', '2026-12-18 04', '2026-12-18 05', '2026-12-18 06', '2026-12-18 07', '2026-12-18 08', '2026-12-18 09', '2026-12-18 10', '2026-12-18 11', '2026-12-18 12', '2026-12-18 13', '2026-12-18 14']);
  const week = usageRange(7, localNow);
  assert.equal(week.buckets.length, 7);
  assert.equal(week.buckets[0], '2026-12-12');
  assert.equal(week.buckets.at(-1), '2026-12-18');
  assert.throws(() => usageRange(2, localNow), RangeError);
  assert.deepEqual(usageRanges, [1, 7, 30, 90]);
});

test('routerUsage keeps real token rows and reports estimates separately', () => {
  const rows = [
    { bucket: '2026-12-18 14', model: 'gpt-5', target: 'chatgpt-web', estimated: 0, calls: 2, tokens: 420, input: 300, output: 120, reasoning: 20, cached: 80, last: localNow },
    { bucket: '2026-12-18 14', model: 'gpt-5', target: 'chatgpt-web', estimated: 1, calls: 3, tokens: 999, input: 0, output: 0, reasoning: 0, cached: 0, last: localNow },
  ];
  const db = { prepare() { return { all() { return rows; } }; } };
  const result = routerUsage(db, 1, localNow);
  assert.equal(result.scope, 'router');
  assert.equal(result.estimates, 3);
  assert.equal(result.rows.length, 1);
  assert.deepEqual(result.rows[0], {
    bucket: '2026-12-18 14', model: 'gpt-5', target: 'chatgpt-web', calls: 2,
    tokens: 420, input: 300, output: 120, reasoning: 20, cached: 80, last: localNow,
  });
});
