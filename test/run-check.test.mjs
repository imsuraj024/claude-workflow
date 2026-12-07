import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runChecks, gateOpen } from '../harness/run-check.mjs';
import { loadConfig } from '../harness/lib/config.mjs';

const UNCONFIGURED = new URL('./fixtures/workflow.config.unconfigured.json', import.meta.url).pathname;

const script = new URL('../harness/run-check.mjs', import.meta.url).pathname;
const ID = '20261205-101500-4182';
const pass = 'node -e "process.stdout.write(\'ok\')"';
const failCmd = 'node -e "process.exit(3)"';

function setup(checks, required = []) {
  const runs = mkdtempSync(join(tmpdir(), 'cw-check-'));
  mkdirSync(join(runs, ID));
  writeFileSync(join(runs, ID, 'run.json'), JSON.stringify({ id: ID }));
  writeFileSync(join(runs, ID, 'checks.json'), JSON.stringify(checks));
  const configFile = join(runs, 'config.json');
  writeFileSync(configFile, JSON.stringify({ ...loadConfig(UNCONFIGURED), checks: { required } }));
  process.env.WORKFLOW_RUNS_DIR = runs;
  return { runs, configFile, config: JSON.parse(readFileSync(configFile, 'utf8')) };
}

function cli(runs, configFile) {
  return spawnSync(process.execPath, [script, '--run', ID], {
    encoding: 'utf8',
    env: { ...process.env, WORKFLOW_RUNS_DIR: runs, WORKFLOW_CONFIG: configFile },
  });
}

test('a failing command closes the gate', () => {
  const { runs, configFile, config } = setup([{ id: 'a', command: pass }, { id: 'b', command: failCmd }]);
  const { evidence, open } = runChecks(ID, { config });
  assert.equal(open, false);
  assert.deepEqual(evidence.map((e) => e.exitCode), [0, 3]);
  const r = cli(runs, configFile);
  assert.equal(r.stdout.trim(), 'gate closed');
  assert.notEqual(r.status, 0);
});

test('every check passing opens the gate and records the evidence', () => {
  const { runs, configFile } = setup([{ id: 'a', command: pass }]);
  const r = cli(runs, configFile);
  assert.equal(r.stdout.trim(), 'gate open');
  assert.equal(r.status, 0);
  const [e] = JSON.parse(readFileSync(join(runs, ID, 'evidence.json'), 'utf8'));
  assert.deepEqual(Object.keys(e).sort(), ['command', 'durationMs', 'exitCode', 'id', 'startedAt', 'stdoutSha256']);
  assert.equal(e.exitCode, 0);
  assert.equal(typeof e.durationMs, 'number');
  assert.ok(!Number.isNaN(Date.parse(e.startedAt)));
  assert.equal(e.stdoutSha256, createHash('sha256').update('ok').digest('hex'));
});

test('a placeholder command is "not configured", never passed', () => {
  const { runs } = setup([{ id: 'a', command: pass }], loadConfig(UNCONFIGURED).checks.required);
  const r = spawnSync(process.execPath, [script, '--run', ID], {
    encoding: 'utf8',
    env: { ...process.env, WORKFLOW_RUNS_DIR: runs, WORKFLOW_CONFIG: UNCONFIGURED },
  });
  assert.equal(r.stdout.trim(), 'gate closed');
  assert.notEqual(r.status, 0);
  const evidence = JSON.parse(readFileSync(join(runs, ID, 'evidence.json'), 'utf8'));
  assert.deepEqual(evidence[0], { id: 'baseline', status: 'not configured' });
  assert.equal(evidence[0].exitCode, undefined);
  assert.equal(evidence[1].exitCode, 0);
});

test('no checks at all keeps the gate closed', () => {
  assert.equal(gateOpen([]), false);
  assert.equal(gateOpen([{ id: 'a', exitCode: 0 }, { id: 'a', exitCode: 0 }]), false);
});

test('a check that would write data is blocked, not run', () => {
  const { config } = setup([{ id: 'w', command: "psql $X -c 'DELETE FROM t'" }]);
  const { evidence, open } = runChecks(ID, { config });
  assert.equal(open, false);
  assert.equal(evidence[0].status, 'blocked');
  assert.equal(evidence[0].exitCode, undefined);
});

test('a check that runs too long is stopped and fails', () => {
  const { config } = setup([{ id: 'slow', command: 'node -e "setTimeout(() => {}, 5000)"' }]);
  const { evidence, open } = runChecks(ID, { config, timeoutMs: 200 });
  assert.equal(open, false);
  assert.notEqual(evidence[0].exitCode, 0);
});
