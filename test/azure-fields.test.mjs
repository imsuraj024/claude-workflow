import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { logRun } from '../harness/azure-log.mjs';
import { taskFieldArgs } from '../harness/lib/azure.mjs';
import { loadConfig } from '../harness/lib/config.mjs';

const UNCONFIGURED = new URL('./fixtures/workflow.config.unconfigured.json', import.meta.url).pathname;
const ID = '20261205-101500-4182';
const RUN = { id: ID, workItem: 4182, lane: 'report', startedAt: '2026-12-05T10:15:00.000Z', finishedAt: '2026-12-05T10:28:30.000Z' };
const FIELDS = {
  'Microsoft.VSTS.Scheduling.StartDate': '{startedAt}',
  'Custom.ReleaseDate': '{finishedAt}',
  'Custom.Criticality': '{parent:Custom.Criticality|Medium}',
};

function config(mode = 'dry-run') {
  const c = loadConfig(UNCONFIGURED);
  return { ...c, azure: { ...c.azure, organizationUrl: 'https://dev.azure.com/contoso', project: 'Web Platform', mode, taskFields: FIELDS } };
}

function setupRun() {
  const runs = mkdtempSync(join(tmpdir(), 'cw-fields-'));
  mkdirSync(join(runs, ID));
  writeFileSync(join(runs, ID, 'run.json'), JSON.stringify(RUN));
  process.env.WORKFLOW_RUNS_DIR = runs;
}

// Answers each az call in order and records it. The parent is #4182; the new task is 9001.
function fakeAzure(parentFields) {
  const calls = [];
  const exec = (argv) => {
    calls.push(argv);
    const id = argv[argv.indexOf('--id') + 1];
    const data = argv[2] === 'query' ? []
      : argv[3] === 'show' ? { id: Number(id), fields: id === '4182' ? parentFields : {} }
        : { id: 9001, fields: {} };
    return { status: 0, stdout: JSON.stringify(data), stderr: '' };
  };
  return { exec, calls, fieldsOf: (sub) => calls.find((a) => a[3] === sub) };
}

test('taskFieldArgs fills run times, copies the parent value, and falls back', () => {
  assert.deepEqual(taskFieldArgs(FIELDS, RUN, { 'Custom.Criticality': 'High' }), [
    'Microsoft.VSTS.Scheduling.StartDate=2026-12-05T10:15:00.000Z',
    'Custom.ReleaseDate=2026-12-05T10:28:30.000Z',
    'Custom.Criticality=High',
  ]);
  assert.equal(taskFieldArgs(FIELDS, RUN, {})[2], 'Custom.Criticality=Medium');
  assert.equal(taskFieldArgs(FIELDS, RUN)[2], 'Custom.Criticality={parent:Custom.Criticality|Medium}');
  assert.deepEqual(taskFieldArgs(undefined, RUN), []);
});

test('taskFieldArgs stops when a parent value is missing and there is no fallback', () => {
  assert.throws(() => taskFieldArgs({ 'Custom.Criticality': '{parent:Custom.Criticality}' }, RUN, {}),
    { message: '#4182 has no Custom.Criticality and azure.taskFields gives no fallback.' });
});

test('taskFieldArgs refuses fields the workflow must never set', () => {
  for (const ref of ['System.State', 'Microsoft.VSTS.Scheduling.OriginalEstimate',
    'Microsoft.VSTS.Scheduling.CompletedWork', 'Microsoft.VSTS.Scheduling.RemainingWork']) {
    assert.throws(() => taskFieldArgs({ [ref]: 'x' }, RUN), { message: `azure.taskFields cannot set ${ref}.` });
  }
});

test('dry run plans the parent read and shows the fields unresolved, executing nothing', () => {
  setupRun();
  let called = 0;
  const log = logRun(ID, { config: config(), env: {}, exec: () => { called += 1; } });
  assert.equal(called, 0);
  assert.deepEqual(log.commands.map((c) => c.step), ['find', 'show', 'create', 'link', 'show', 'update']);
  assert.match(log.commands[1].command, /work-item show --id 4182 /);
  assert.match(log.commands[2].command, /'Custom\.Criticality=\{parent:Custom\.Criticality\|Medium\}'/);
});

test('apply reads the parent before creating and sends the required fields', () => {
  setupRun();
  const az = fakeAzure({ 'Custom.Criticality': 'High' });
  const log = logRun(ID, { config: config('apply'), env: {}, exec: az.exec });
  assert.equal(log.action, 'create');
  const order = az.calls.map((a) => (a[2] === 'query' ? 'find' : a[3] === 'show' ? `show ${a[a.indexOf('--id') + 1]}` : a[3]));
  assert.deepEqual(order, ['find', 'show 4182', 'create', 'relation', 'show 9001', 'update']);
  const create = az.fieldsOf('create');
  const fields = create.slice(create.indexOf('--fields') + 1, create.indexOf('--org'));
  assert.deepEqual(fields, ['System.Tags=claude-assisted', 'Microsoft.VSTS.Scheduling.StartDate=2026-12-05T10:15:00.000Z',
    'Custom.ReleaseDate=2026-12-05T10:28:30.000Z', 'Custom.Criticality=High']);
});

test('apply uses the fallback when the parent has no Criticality (a Bug)', () => {
  setupRun();
  const az = fakeAzure({});
  logRun(ID, { config: config('apply'), env: {}, exec: az.exec });
  assert.ok(az.fieldsOf('create').includes('Custom.Criticality=Medium'));
});
