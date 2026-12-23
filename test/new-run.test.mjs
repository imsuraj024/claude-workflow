import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeRunId, NO_WORK_ITEM } from '../harness/new-run.mjs';

const script = new URL('../harness/new-run.mjs', import.meta.url).pathname;

function newRun(args) {
  const runs = mkdtempSync(join(tmpdir(), 'cw-runs-'));
  const r = spawnSync(process.execPath, [script, ...args], {
    encoding: 'utf8',
    env: { ...process.env, WORKFLOW_RUNS_DIR: runs },
  });
  return { ...r, runs };
}

test('makeRunId uses YYYYMMDD-HHMMSS-<workItem>', () => {
  assert.equal(makeRunId('4182', new Date('2026-12-05T09:07:03Z')), '20261205-090703-4182');
});

test('prints only the run id and creates run.json and work/', () => {
  const r = newRun(['--work-item', '4182', '--lane', 'report']);
  assert.equal(r.status, 0, r.stderr);
  const id = r.stdout.trim();
  assert.match(id, /^\d{8}-\d{6}-4182$/);
  assert.equal(r.stdout, id + '\n');
  const run = JSON.parse(readFileSync(join(r.runs, id, 'run.json'), 'utf8'));
  assert.equal(run.id, id);
  assert.equal(run.workItem, 4182);
  assert.equal(run.lane, 'report');
  assert.equal(run.size, 'medium');
  assert.ok(!Number.isNaN(Date.parse(run.startedAt)));
  assert.equal(run.finishedAt, null);
  assert.ok(statSync(join(r.runs, id, 'work')).isDirectory());
});

test('accepts the meeting lane and a size', () => {
  const r = newRun(['--work-item', '77', '--lane', 'meeting', '--size', 'small']);
  assert.equal(r.status, 0, r.stderr);
  const run = JSON.parse(readFileSync(join(r.runs, r.stdout.trim(), 'run.json'), 'utf8'));
  assert.equal(run.lane, 'meeting');
  assert.equal(run.size, 'small');
});

test('a missing work item gives the exact error and exit code 2', () => {
  for (const args of [['--lane', 'report'], ['--work-item', 'abc', '--lane', 'report'], ['--work-item', '', '--lane', 'report']]) {
    const r = newRun(args);
    assert.equal(r.status, 2);
    assert.equal(r.stderr.trim(), NO_WORK_ITEM);
    assert.equal(NO_WORK_ITEM, 'No work item. Add the number first: /task #1234 your request');
    assert.equal(r.stdout, '');
  }
});

test('a lane that is not enabled prints the template and creates nothing', () => {
  const r = newRun(['--work-item', '4182', '--lane', 'bug']);
  assert.equal(r.status, 3);
  assert.equal(r.stderr.trim(), 'This lane is not enabled yet. Available now: report, meeting and research.');
  assert.deepEqual(readdirSync(r.runs), []);
});

test('accepts the research lane', () => {
  const r = newRun(['--work-item', '4182', '--lane', 'research']);
  assert.equal(r.status, 0, r.stderr);
  const id = r.stdout.trim();
  assert.equal(JSON.parse(readFileSync(join(r.runs, id, 'run.json'), 'utf8')).lane, 'research');
});
