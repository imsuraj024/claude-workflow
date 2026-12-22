import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const UNCONFIGURED = new URL('./fixtures/workflow.config.unconfigured.json', import.meta.url).pathname;

// A dry run over test/fixtures with every placeholder unconfigured: no credentials, no network.
const ID = '20261205-101500-4182';
const fixtures = new URL('./fixtures/', import.meta.url).pathname;
const harness = (name) => new URL(`../harness/${name}`, import.meta.url).pathname;

test('run-check, azure-log and render-review produce review.txt and azure-log.json', () => {
  const runs = mkdtempSync(join(tmpdir(), 'cw-e2e-'));
  cpSync(join(fixtures, 'runs', ID), join(runs, ID), { recursive: true });
  const env = { ...process.env, WORKFLOW_RUNS_DIR: runs, NO_COLOR: '1', WORKFLOW_CONFIG: UNCONFIGURED };
  const run = (name, ...args) => spawnSync(process.execPath, [harness(name), '--run', ID, ...args], { encoding: 'utf8', env });

  const check = run('run-check.mjs');
  assert.equal(check.stdout, 'gate closed\n');
  assert.equal(check.status, 1);
  const evidence = JSON.parse(readFileSync(join(runs, ID, 'evidence.json'), 'utf8'));
  assert.deepEqual(evidence.map((e) => [e.id, e.status ?? e.exitCode]),
    [['baseline', 'not configured'], ['q1-total', 0], ['q2-team', 1]]);

  const log = run('azure-log.mjs', '--finish'); // step 9 of /task
  assert.equal(log.status, 0, log.stderr);
  assert.match(log.stdout, /^Would log {2}14 min \(0\.23 h\) on the child Task of #4182 \(dry run\)\.\n/);
  const azureLog = JSON.parse(readFileSync(join(runs, ID, 'azure-log.json'), 'utf8'));
  assert.equal(azureLog.mode, 'dry-run');
  assert.equal(azureLog.minutes, 14);
  assert.equal(azureLog.hours, 0.23);
  assert.equal(azureLog.runId, ID);
  assert.ok(azureLog.commands.length > 0 && azureLog.commands.every((c) => !c.executed));

  const review = run('render-review.mjs');
  assert.equal(review.status, 0, review.stderr);
  const expected = readFileSync(join(fixtures, 'expected-review.txt'), 'utf8');
  assert.equal(readFileSync(join(runs, ID, 'review.txt'), 'utf8'), expected);
  assert.equal(review.stdout, expected);
});
