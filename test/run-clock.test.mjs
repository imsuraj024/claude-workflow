import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pause, resume } from '../harness/run-clock.mjs';

const ID = '20261205-101500-4182';
const T1 = new Date('2026-12-05T10:02:00.000Z');
const T2 = new Date('2026-12-05T10:05:00.000Z');
const CLI = new URL('../harness/run-clock.mjs', import.meta.url).pathname;
const run = () => ({ id: ID, startedAt: '2026-12-05T10:00:00.000Z', finishedAt: null });

test('pause then resume records one closed pause with the reason', () => {
  assert.deepEqual(resume(pause(run(), 'contract', T1), T2).pauses,
    [{ from: T1.toISOString(), to: T2.toISOString(), reason: 'contract' }]);
});

test('pause twice keeps one open pause; resume with none open changes nothing', () => {
  const once = pause(run(), 'contract', T1);
  assert.deepEqual(pause(once, 'other', T2).pauses, [{ from: T1.toISOString(), to: null, reason: 'contract' }]);
  assert.deepEqual(resume(run(), T2), run());
});

test('the CLI writes run.json and exits 0', () => {
  const runs = mkdtempSync(join(tmpdir(), 'cw-clock-'));
  mkdirSync(join(runs, ID));
  writeFileSync(join(runs, ID, 'run.json'), JSON.stringify(run()));
  const cli = (...args) => spawnSync(process.execPath, [CLI, '--run', ID, ...args],
    { encoding: 'utf8', env: { ...process.env, WORKFLOW_RUNS_DIR: runs } });
  const p = cli('pause', '--reason', 'contract');
  assert.equal(p.status, 0);
  assert.equal(p.stdout, '');
  let pauses = JSON.parse(readFileSync(join(runs, ID, 'run.json'), 'utf8')).pauses;
  assert.equal(pauses.length, 1);
  assert.equal(pauses[0].to, null);
  assert.equal(cli('resume').status, 0);
  pauses = JSON.parse(readFileSync(join(runs, ID, 'run.json'), 'utf8')).pauses;
  assert.match(pauses[0].to, /^\d{4}-/);
  assert.equal(cli('bogus').status, 2);
  const before = readFileSync(join(runs, ID, 'run.json'), 'utf8');
  for (const reason of ['finished', 'lunch']) {
    const r = cli('pause', '--reason', reason);
    assert.equal(r.status, 2);
    assert.equal(r.stderr, 'Reason must be one of contract, dictionary, review, clarity or stopped.\n');
  }
  assert.equal(readFileSync(join(runs, ID, 'run.json'), 'utf8'), before);
  for (const reason of ['contract', 'dictionary', 'review', 'clarity', 'stopped']) {
    assert.equal(cli('pause', '--reason', reason).status, 0);
    assert.equal(cli('resume').status, 0);
  }
});

const finished = () => ({ ...run(), pauses: [{ from: T1.toISOString(), to: null, reason: 'finished' }] });

test('a plain resume leaves a finished pause open; continueRun closes it; other reasons close as before', () => {
  const f = finished();
  assert.equal(resume(f, T2), f);
  assert.deepEqual(resume(finished(), T2), finished());
  assert.deepEqual(resume(finished(), T2, { continueRun: true }).pauses,
    [{ from: T1.toISOString(), to: T2.toISOString(), reason: 'finished' }]);
  assert.equal(resume(pause(run(), 'contract', T1), T2).pauses[0].to, T2.toISOString());
});

test('the CLI rejects a stray resume on a finished run and continues it with --continue', () => {
  const runs = mkdtempSync(join(tmpdir(), 'cw-clock-'));
  mkdirSync(join(runs, ID));
  const file = join(runs, ID, 'run.json');
  writeFileSync(file, JSON.stringify(finished()));
  const cli = (...args) => spawnSync(process.execPath, [CLI, '--run', ID, ...args],
    { encoding: 'utf8', env: { ...process.env, WORKFLOW_RUNS_DIR: runs } });
  const before = readFileSync(file, 'utf8');
  const r = cli('resume');
  assert.equal(r.status, 2);
  assert.equal(r.stderr, `Run ${ID} is finished. Continue it with /task continue ${ID}.\n`);
  assert.equal(readFileSync(file, 'utf8'), before);
  assert.equal(cli('resume', '--continue').status, 0);
  assert.match(JSON.parse(readFileSync(file, 'utf8')).pauses[0].to, /^\d{4}-/);
});
