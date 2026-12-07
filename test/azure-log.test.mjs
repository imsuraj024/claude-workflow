import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { measure, reduceRemaining, buildAzCommands, logRun, CW, RW } from '../harness/azure-log.mjs';
import { loadConfig } from '../harness/lib/config.mjs';

const UNCONFIGURED = new URL('./fixtures/workflow.config.unconfigured.json', import.meta.url).pathname;
const ID = '20261205-101500-4182';
const WITH_TOKEN = { AZURE_DEVOPS_EXT_PAT: 'a-token-that-must-not-reach-az' };

function setupRun() {
  const runs = mkdtempSync(join(tmpdir(), 'cw-azure-'));
  mkdirSync(join(runs, ID));
  writeFileSync(join(runs, ID, 'run.json'), JSON.stringify({ id: ID, workItem: 4182, lane: 'report', size: 'medium',
    startedAt: '2026-12-05T10:15:00.000Z', finishedAt: '2026-12-05T10:28:30.000Z' }));
  process.env.WORKFLOW_RUNS_DIR = runs;
  return runs;
}

function configured(overrides = {}) {
  const c = loadConfig(UNCONFIGURED);
  return { ...c, azure: { ...c.azure, organizationUrl: 'https://dev.azure.com/contoso', project: 'Web Platform', ...overrides } };
}

// A fake Azure Boards that answers the az commands buildAzCommands produces.
function fakeAzure(tasks = new Map()) {
  let nextId = 9001;
  const calls = [];
  const exec = (argv, env) => {
    calls.push(argv);
    assert.equal(env.AZURE_DEVOPS_EXT_PAT, undefined);
    const sub = argv.slice(2, 4).join(' ');
    const arg = (flag) => argv[argv.indexOf(flag) + 1];
    const ok = (data) => ({ status: 0, stdout: JSON.stringify(data), stderr: '' });
    if (sub.startsWith('query')) return ok([...tasks.values()].filter((t) => t.parent === 4182).map((t) => ({ id: t.id })));
    if (sub === 'work-item show') return ok({ id: Number(arg('--id')), fields: tasks.get(Number(arg('--id'))).fields });
    if (sub === 'work-item create') {
      const t = { id: nextId++, parent: null, fields: { 'System.Description': arg('--description') } };
      tasks.set(t.id, t);
      return ok({ id: t.id, fields: t.fields });
    }
    if (sub === 'work-item relation') {
      tasks.get(Number(arg('--id'))).parent = Number(arg('--target-id'));
      return ok({});
    }
    if (sub === 'work-item update') {
      const t = tasks.get(Number(arg('--id')));
      const pairs = argv.slice(argv.indexOf('--fields') + 1, argv.indexOf('--org')).map((kv) => kv.split('='));
      for (const [k, v] of pairs) t.fields[k] = Number(v);
      return ok({ id: t.id, fields: t.fields });
    }
    throw new Error(`unexpected az call ${argv.join(' ')}`);
  };
  return { exec, calls, tasks };
}

test('minutes round up and hours have 2 decimals', () => {
  const base = { id: ID, startedAt: '2026-12-05T10:15:00.000Z' };
  assert.deepEqual(measure({ ...base, finishedAt: '2026-12-05T10:28:30.000Z' }), { minutes: 14, hours: 0.23 });
  assert.deepEqual(measure({ ...base, finishedAt: '2026-12-05T10:29:00.000Z' }), { minutes: 14, hours: 0.23 });
  assert.deepEqual(measure({ ...base, finishedAt: '2026-12-05T10:15:00.001Z' }), { minutes: 1, hours: 0.02 });
  assert.deepEqual(measure({ ...base, finishedAt: '2026-12-05T11:45:00.000Z' }), { minutes: 90, hours: 1.5 });
  assert.deepEqual(measure({ ...base, finishedAt: '2026-12-05T10:28:30.000Z' }, 5), { minutes: 15, hours: 0.25 });
  assert.throws(() => measure({ ...base, finishedAt: null }), /finishedAt is not set/);
});

test('Remaining Work never goes below 0, and empty stays empty', () => {
  assert.equal(reduceRemaining(0.1, 0.23), 0);
  assert.equal(reduceRemaining(2, 0.25), 1.75);
  assert.equal(reduceRemaining(0, 1), 0);
  for (const empty of [undefined, null, '']) assert.equal(reduceRemaining(empty, 1), null);
  const update = (remaining) => buildAzCommands({ org: 'o', steps: [{ step: 'update', id: 1, completed: 1, remaining }] })[0].argv;
  assert.ok(!update(null).some((a) => a.startsWith(RW)));
  assert.ok(update(0).includes(`${RW}=0`));
});

test('dry-run executes nothing and writes azure-log.json with the planned commands', () => {
  const runs = setupRun();
  let called = 0;
  const log = logRun(ID, { config: loadConfig(UNCONFIGURED), env: WITH_TOKEN, exec: () => { called += 1; } });
  assert.equal(called, 0);
  assert.deepEqual([log.mode, log.minutes, log.hours], ['dry-run', 14, 0.23]);
  assert.deepEqual(log.commands.map((c) => c.step), ['find', 'create', 'link', 'show', 'update']);
  assert.ok(log.commands.every((c) => c.executed === false && c.command.startsWith('az boards ')));
  assert.deepEqual(JSON.parse(readFileSync(join(runs, ID, 'azure-log.json'), 'utf8')), log);
});

test('azure.mode "apply" creates one child task, adds Completed Work, leaves empty Remaining Work empty', () => {
  setupRun();
  const az = fakeAzure();
  const log = logRun(ID, { config: configured({ mode: 'apply' }), env: WITH_TOKEN, exec: az.exec });
  assert.equal(log.mode, 'apply');
  assert.equal(log.action, 'create');
  const task = az.tasks.get(log.taskId);
  assert.equal(task.parent, 4182);
  assert.equal(task.fields[CW], 0.23);
  assert.equal(task.fields[RW], undefined);
  assert.match(task.fields['System.Description'], new RegExp(`claude-run:${ID}`));
  const create = az.calls.find((a) => a[3] === 'create');
  assert.equal(create[create.indexOf('--title') + 1], 'Claude: report for #4182');
  assert.equal(create[create.indexOf('--fields') + 1], 'System.Tags=claude-assisted');
});

test('a second run with the same run id plans no second write', () => {
  setupRun();
  const az = fakeAzure();
  logRun(ID, { config: configured(), apply: true, env: WITH_TOKEN, exec: az.exec });
  const before = az.calls.length;
  const second = logRun(ID, { config: configured(), apply: true, env: WITH_TOKEN, exec: az.exec });
  const later = az.calls.slice(before).map((a) => a[3] === 'show' ? 'show' : a[2] === 'query' ? 'find' : a[3]);
  assert.deepEqual(later, ['find', 'show']);
  assert.equal(second.action, 'none');
  assert.equal(az.tasks.size, 1);
  assert.equal(az.tasks.get(second.taskId).fields[CW], 0.23);
});

test('an existing task with lower Completed Work is raised once, never doubled', () => {
  setupRun();
  const tasks = new Map([[500, { id: 500, parent: 4182, fields: {
    'System.Description': `Measured Claude time for run ${ID}. claude-run:${ID}`, [CW]: 0.1, [RW]: 0.05 } }]]);
  const az = fakeAzure(tasks);
  const log = logRun(ID, { config: configured(), apply: true, env: WITH_TOKEN, exec: az.exec });
  assert.equal(log.action, 'update');
  assert.equal(tasks.get(500).fields[CW], 0.23);
  assert.equal(tasks.get(500).fields[RW], 0);
});

test('apply needs configured Azure values but no token; az uses only az login', () => {
  setupRun();
  let called = 0;
  assert.throws(() => logRun(ID, { config: loadConfig(UNCONFIGURED), apply: true, env: {}, exec: () => { called += 1; } }),
    { message: '<<AZURE_ORG_URL>> is not configured. Set it in config/workflow.config.json.' });
  assert.equal(called, 0);
  // The fake checks every az call: a token set in the environment must never reach az.
  assert.equal(logRun(ID, { config: configured(), apply: true, env: {}, exec: fakeAzure().exec }).action, 'create');
});

test('a target other than child-task is not implemented', () => {
  setupRun();
  assert.throws(() => logRun(ID, { config: configured({ target: 'own-task' }) }),
    { message: 'azure.target own-task is not implemented in release 1.' });
});

test('az commands never touch Original Estimate or any state', () => {
  const plan = { runId: ID, workItem: 4182, tag: 'claude-assisted', marker: `claude-run:${ID}`, title: 't',
    org: 'https://dev.azure.com/contoso', project: 'Web Platform',
    steps: [{ step: 'find' }, { step: 'create' }, { step: 'link', id: 1 }, { step: 'show', id: 1 },
      { step: 'update', id: 1, completed: 0.23, remaining: 0 }] };
  const all = buildAzCommands(plan).map((c) => c.argv.join(' '));
  assert.ok(all.every((c) => c.startsWith('az boards ')));
  assert.ok(all.every((c) => !/OriginalEstimate|System\.State|--state/.test(c)));
});
