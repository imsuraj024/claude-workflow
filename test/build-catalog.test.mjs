import { test } from 'node:test';
import assert from 'node:assert/strict';
import { families, size, row, buildCatalog } from '../harness/build-catalog.mjs';

const ls = (...ids) => ids.map(([tableId, type = 'TABLE']) => ({ tableReference: { tableId }, type }));

test('daily shards become one family described by the newest day', () => {
  const f = families(ls(['users_20261204'], ['users_20261205'], ['orders'], ['v_orders', 'VIEW']));
  assert.deepEqual(f.map((x) => [x.name, x.shards, x.latest, x.type]), [
    ['orders', 1, 'orders', 'TABLE'],
    ['users_*', 2, 'users_20261205', 'TABLE'],
    ['v_orders', 1, 'v_orders', 'VIEW'],
  ]);
});

test('sizes are human readable', () => {
  assert.equal(size(512), '512 B');
  assert.equal(size(1536), '1.5 KB');
  assert.equal(size(10 * 1024 ** 3), '10.0 GB');
  assert.equal(size(undefined), '');
});

test('a row shows type, rows, size, partitioning, clustering, date and columns', () => {
  const info = {
    numRows: '42', numBytes: '2048', lastModifiedTime: String(Date.UTC(2026, 11, 6)),
    timePartitioning: { type: 'DAY', field: 'created_at' }, clustering: { fields: ['plan'] },
    schema: { fields: [{ name: 'id' }, { name: 'plan' }, { name: 'a|b' }] },
  };
  assert.equal(row('analytics', { name: 'orders', type: 'TABLE', shards: 1 }, info),
    '| analytics.orders | table | 42 | 2.0 KB | created_at (day) | plan | 2026-12-06 | 3: id, plan, a\\|b |');
  assert.match(row('ds', { name: 'users_*', type: 'TABLE', shards: 3 }, {}), /\| table, 3 daily \|/);
  assert.match(row('ds', { name: 't', type: 'VIEW', shards: 1 }, { error: 'Access Denied' }), /not readable: Access Denied/);
});

test('buildCatalog reads only metadata and keeps going past an unreadable table', async () => {
  const calls = [];
  const bq = async (args) => {
    calls.push(args[0]);
    if (args[0] === 'ls') return ls(['a'], ['b']);
    if (args[1].endsWith('.b')) throw new Error('Access Denied: no permission\nmore');
    return { numRows: '1', schema: { fields: [{ name: 'id' }] } };
  };
  const { text, count } = await buildCatalog({ project: 'p', datasets: ['d1', 'd2'], bq, now: new Date('2026-12-06') });
  assert.equal(count, 4);
  assert.ok(calls.every((c) => c === 'ls' || c === 'show'));
  assert.match(text, /^# Catalog\n/);
  assert.match(text, /## d1\n[\s\S]*\| d1\.a \| table \| 1 \|/);
  assert.match(text, /\| d2\.b \| table \|.*not readable: Access Denied: no permission \|/);
  assert.match(text, /on\n2026-12-06\./);
});
