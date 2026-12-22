import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { logRun } from '../harness/azure-log.mjs';
import { measure, finishRun, reduceRemaining, buildAzCommands, readLedger, writeLedger, CW, RW } from '../harness/lib/azure.mjs';
import { resume } from '../harness/run-clock.mjs';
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
function fakeAzure(tasks = new Map(), { failRelation = 0, failShowFor = null, showError = 'network' } = {}) {
  let nextId = 9001;
  let relationFailures = failRelation;
  const calls = [];
  // The parent link is a System.Parent field once the relation exists, as in Azure.
  const fieldsOf = (t) => ({ ...t.fields, ...(t.parent ? { 'System.Parent': t.parent } : {}) });
  const exec = (argv, env) => {
    calls.push(argv);
    assert.equal(env.AZURE_DEVOPS_EXT_PAT, undefined);
    const sub = argv.slice(2, 4).join(' ');
    const arg = (flag) => argv[argv.indexOf(flag) + 1];
    const ok = (data) => ({ status: 0, stdout: JSON.stringify(data), stderr: '' });
    if (sub.startsWith('query')) {
      return ok([...tasks.values()].filter((t) => t.parent === 4182 && t.fields['System.State'] !== 'Removed')
        .sort((a, b) => a.id - b.id).map((t) => ({ id: t.id })));
    }
    if (sub === 'work-item show') {
      if (Number(arg('--id')) === failShowFor) return { status: 1, stdout: '', stderr: showError };
      if (!tasks.has(Number(arg('--id')))) return { status: 1, stdout: '', stderr: `Work item ${arg('--id')} does not exist.` };
      return ok({ id: Number(arg('--id')), fields: fieldsOf(tasks.get(Number(arg('--id')))) });
    }
    if (sub === 'work-item create') {
      const t = { id: nextId++, parent: null, fields: { 'System.Description': arg('--description') } };
      tasks.set(t.id, t);
      return ok({ id: t.id, fields: t.fields });
    }
    if (sub === 'work-item relation') {
      if (relationFailures > 0) { relationFailures -= 1; return { status: 1, stdout: '', stderr: 'link failed' }; }
      tasks.get(Number(arg('--id'))).parent = Number(arg('--target-id'));
      return ok({});
    }
    if (sub === 'work-item update') {
      const t = tasks.get(Number(arg('--id')));
      const pairs = argv.slice(argv.indexOf('--fields') + 1, argv.findIndex((a) => a === '--description' || a === '--org')).map((kv) => kv.split('='));
      for (const [k, v] of pairs) t.fields[k] = Number(v);
      if (argv.includes('--description')) t.fields['System.Description'] = arg('--description');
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
  const log = logRun(ID, { config: configured({ mode: 'apply', childTaskTitle: 'Claude: work for #{workItem}' }), env: WITH_TOKEN, exec: az.exec });
  assert.equal(log.mode, 'apply');
  assert.equal(log.action, 'create');
  const task = az.tasks.get(log.taskId);
  assert.equal(task.parent, 4182);
  assert.equal(task.fields[CW], 0.23);
  assert.equal(task.fields[RW], undefined);
  assert.match(task.fields['System.Description'], new RegExp(`claude-run:${ID} 0.23 h`));
  const create = az.calls.find((a) => a[3] === 'create');
  assert.equal(create[create.indexOf('--title') + 1], 'Claude: work for #4182');
  assert.equal(create[create.indexOf('--fields') + 1], 'System.Tags=claude-assisted');
});

test('a second run with the same run id plans no second write', () => {
  setupRun();
  const az = fakeAzure();
  logRun(ID, { config: configured(), apply: true, env: WITH_TOKEN, exec: az.exec });
  const before = az.calls.length;
  const second = logRun(ID, { config: configured(), apply: true, env: WITH_TOKEN, exec: az.exec });
  const later = az.calls.slice(before).map((a) => a[3] === 'show' ? 'show' : a[2] === 'query' ? 'find' : a[3]);
  // The previous task is read by id and found by its marker, so the search is not needed.
  assert.deepEqual(later, ['show']);
  assert.equal(second.action, 'none');
  assert.equal(az.tasks.size, 1);
  assert.equal(az.tasks.get(second.taskId).fields[CW], 0.23);
});

test('a ledger line with fewer hours than measured adds only the difference', () => {
  setupRun();
  const tasks = new Map([[500, { id: 500, parent: 4182, fields: {
    'System.Description': `<div>claude-run:${ID} 0.1 h</div>`, [CW]: 0.1, [RW]: 0.05 } }]]);
  const az = fakeAzure(tasks);
  const log = logRun(ID, { config: configured(), apply: true, env: WITH_TOKEN, exec: az.exec });
  assert.equal(log.action, 'update');
  assert.equal(tasks.get(500).fields[CW], 0.23);
  assert.equal(tasks.get(500).fields[RW], 0);
  assert.match(tasks.get(500).fields['System.Description'], new RegExp(`claude-run:${ID} 0.23 h`));
});

const OTHER = '20261206-090000-4182';
const task = (id, fields = {}, extra = {}) => [id, { id, parent: 4182, fields: { [CW]: 0, ...fields }, ...extra }];

test('a second run on the same work item reuses the Task and adds its own hours', () => {
  const runs = setupRun();
  const az = fakeAzure();
  logRun(ID, { config: configured(), apply: true, env: WITH_TOKEN, exec: az.exec });
  mkdirSync(join(runs, OTHER));
  writeFileSync(join(runs, OTHER, 'run.json'), JSON.stringify({ id: OTHER, workItem: 4182, lane: 'report',
    startedAt: '2026-12-06T09:00:00.000Z', finishedAt: '2026-12-06T09:06:00.000Z' }));
  const second = logRun(OTHER, { config: configured(), apply: true, env: WITH_TOKEN, exec: az.exec });
  assert.equal(az.tasks.size, 1);
  assert.equal(second.action, 'update');
  const t = az.tasks.get(9001);
  assert.equal(t.fields[CW], 0.33);
  const ledger = readLedger(t.fields['System.Description']);
  assert.deepEqual([...ledger], [[ID, 0.23], [OTHER, 0.1]]);
});

test('a rerun of the same run adds nothing', () => {
  setupRun();
  const tasks = new Map([task(500, { 'System.Description': `<div>claude-run:${ID} 0.23 h</div>`, [CW]: 0.23 })]);
  const az = fakeAzure(tasks);
  const log = logRun(ID, { config: configured(), apply: true, env: WITH_TOKEN, exec: az.exec });
  assert.equal(log.action, 'none');
  assert.equal(tasks.get(500).fields[CW], 0.23);
  assert.ok(!az.calls.some((a) => a[3] === 'update'));
});

test('two tagged Tasks exist: the lowest id is reused', () => {
  setupRun();
  const tasks = new Map([task(700), task(500)]);
  const az = fakeAzure(tasks);
  const log = logRun(ID, { config: configured(), apply: true, env: WITH_TOKEN, exec: az.exec });
  assert.equal(log.taskId, 500);
  assert.equal(tasks.size, 2);
  assert.equal(tasks.get(500).fields[CW], 0.23);
  assert.equal(tasks.get(700).fields[CW], 0);
});

test('engineer text in the description survives the ledger rewrite', () => {
  setupRun();
  const tasks = new Map([task(500, { 'System.Description': `<p>Owner notes</p><div>claude-run:${OTHER} 0.1 h</div>`, [CW]: 0.1 })]);
  const az = fakeAzure(tasks);
  logRun(ID, { config: configured(), apply: true, env: WITH_TOKEN, exec: az.exec });
  const d = tasks.get(500).fields['System.Description'];
  assert.match(d, /<p>Owner notes<\/p>/);
  assert.deepEqual([...readLedger(d)], [[ID, 0.23], [OTHER, 0.1]]);
});

test('a Removed tagged Task is not reused', () => {
  setupRun();
  const tasks = new Map([task(500, { 'System.State': 'Removed' })]);
  const az = fakeAzure(tasks);
  const log = logRun(ID, { config: configured(), apply: true, env: WITH_TOKEN, exec: az.exec });
  assert.equal(log.action, 'create');
  assert.equal(log.taskId, 9001);
  assert.equal(tasks.get(500).fields[CW], 0);
});

test('the find query skips Removed Tasks', () => {
  const [find] = buildAzCommands({ org: 'o', project: 'p', workItem: 1, tag: 't', steps: [{ step: 'find' }] });
  assert.ok(find.argv.some((a) => a.includes("[System.State] <> 'Removed'")));
});

test('a ledger line with &nbsp; separators still reads its hours; a rerun adds nothing', () => {
  setupRun();
  const d = `<p>x</p><div>claude-run:${ID}&nbsp;0.23&nbsp;h</div>`;
  assert.deepEqual([...readLedger(d)], [[ID, 0.23]]);
  assert.equal(writeLedger(d, new Map()), '<p>x</p>');
  assert.deepEqual([...readLedger(`claude-run:${ID}\u00a0 0.5&#160;h`)], [[ID, 0.5]]);
  const tasks = new Map([task(500, { 'System.Description': d, [CW]: 0.23 })]);
  const az = fakeAzure(tasks);
  assert.equal(logRun(ID, { config: configured(), apply: true, env: WITH_TOKEN, exec: az.exec }).action, 'none');
  assert.equal(tasks.get(500).fields[CW], 0.23);
});

test('a bare legacy marker reads as 0 hours; writeLedger keeps other text', () => {
  assert.deepEqual([...readLedger(`Measured time. claude-run:${ID}`)], [[ID, 0]]);
  assert.equal(writeLedger(`<p>x</p>claude-run:${ID}`, new Map([[ID, 0.5]])), `<p>x</p><div>claude-run:${ID} 0.5 h</div>`);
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
  assert.ok(all.every((c) => !/OriginalEstimate|--state/.test(c)));
  // The only mention of State is the WIQL that skips Removed tasks.
  assert.ok(all.every((c) => !/System\.State(?!\] <> 'Removed')/.test(c)));
});

function readAzureLog(runs) {
  return JSON.parse(readFileSync(join(runs, ID, 'azure-log.json'), 'utf8'));
}

function readRun(runs) {
  return JSON.parse(readFileSync(join(runs, ID, 'run.json'), 'utf8'));
}

test('finishRun stamps a null finishedAt; a set one without a resume is kept', () => {
  const runs = setupRun();
  const run = readRun(runs);
  const stamped = finishRun({ ...run, finishedAt: null }).finishedAt;
  assert.match(stamped, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  writeFileSync(join(runs, ID, 'run.json'), JSON.stringify({ ...run, finishedAt: null }));
  logRun(ID, { config: loadConfig(UNCONFIGURED), finish: true, env: WITH_TOKEN, exec: () => {} });
  assert.equal(readRun(runs).finishedAt, readRun(runs).pauses[0].from);
  const kept = setupRun();
  logRun(ID, { config: loadConfig(UNCONFIGURED), finish: true, env: WITH_TOKEN, exec: () => {} });
  assert.equal(readRun(kept).finishedAt, '2026-12-05T10:28:30.000Z');
  assert.equal(finishRun(run), run);
});

test('finishRun advances finishedAt only after a resume', () => {
  const run0 = { id: ID, startedAt: '2026-12-05T10:00:00.000Z', finishedAt: null };
  const t1 = new Date('2026-12-05T10:10:00.000Z');
  const t2 = new Date('2026-12-05T10:20:00.000Z');
  const t3 = new Date('2026-12-05T10:30:00.000Z');
  const done = finishRun(run0, t1);
  assert.equal(done.finishedAt, t1.toISOString());
  assert.deepEqual(finishRun(done, t2), done);
  const resumed = resume(done, t2, { continueRun: true });
  const again = finishRun(resumed, t3);
  assert.equal(again.finishedAt, t3.toISOString());
  assert.deepEqual(again.pauses, [{ from: t1.toISOString(), to: t2.toISOString(), reason: 'finished' },
    { from: t3.toISOString(), to: null, reason: 'finished' }]);
  assert.deepEqual(measure(again), { minutes: 20, hours: 0.33 });
});

test('measure subtracts closed pauses', () => {
  const run = { id: ID, startedAt: '2026-12-05T10:00:00.000Z', finishedAt: '2026-12-05T10:10:00.000Z',
    pauses: [{ from: '2026-12-05T10:02:00.000Z', to: '2026-12-05T10:05:00.000Z', reason: 'contract' }] };
  assert.deepEqual(measure(run), { minutes: 7, hours: 0.12 });
});

test('measure throws on an open pause that is not finished', () => {
  const run = { id: ID, startedAt: '2026-12-05T10:00:00.000Z', finishedAt: '2026-12-05T10:10:00.000Z',
    pauses: [{ from: '2026-12-05T10:02:00.000Z', to: null, reason: 'contract' }] };
  assert.throws(() => measure(run), /Pause open since/);
});

test('an open pause blocks logging and persists nothing; after resume and finish the overlap counts once', () => {
  const runs = setupRun();
  const stored = { id: ID, workItem: 4182, lane: 'report', startedAt: '2026-12-05T10:00:00.000Z', finishedAt: null,
    pauses: [{ from: '2026-12-05T10:02:00.000Z', to: null, reason: 'contract' }] };
  writeFileSync(join(runs, ID, 'run.json'), JSON.stringify(stored));
  const message = `Pause open since 2026-12-05T10:02:00.000Z. Continue the run with /task continue ${ID}.`;
  for (const finish of [true, false]) {
    assert.throws(() => logRun(ID, { config: loadConfig(UNCONFIGURED), finish, env: WITH_TOKEN, exec: () => {} }), { message });
    assert.deepEqual(readRun(runs), stored);
    assert.deepEqual(readAzureLog(runs), { runId: ID, workItem: 4182, taskId: null, error: message });
  }
  const done = finishRun(resume(stored, new Date('2026-12-05T10:05:00.000Z')), new Date('2026-12-05T10:10:00.000Z'));
  assert.deepEqual(measure(done), { minutes: 7, hours: 0.12 });
});

test('measure counts overlapping pauses once', () => {
  const run = { id: ID, startedAt: '2026-12-05T10:00:00.000Z', finishedAt: '2026-12-05T10:10:00.000Z',
    pauses: [{ from: '2026-12-05T10:02:00.000Z', to: '2026-12-05T10:05:00.000Z', reason: 'contract' },
      { from: '2026-12-05T10:04:00.000Z', to: '2026-12-05T10:06:00.000Z', reason: 'finished' }] };
  assert.deepEqual(measure(run), { minutes: 6, hours: 0.1 });
});

test('a legacy run without pauses logs 14 min as before', () => {
  setupRun();
  const log = logRun(ID, { config: loadConfig(UNCONFIGURED), env: WITH_TOKEN, exec: () => {} });
  assert.equal(log.minutes, 14);
});

test('a failed parent link, then a rerun: one task, linked once, hours added once', () => {
  const runs = setupRun();
  const az = fakeAzure(new Map(), { failRelation: 1 });
  assert.throws(() => logRun(ID, { config: configured(), apply: true, env: WITH_TOKEN, exec: az.exec }), /az link failed/);
  const failed = JSON.parse(readFileSync(join(runs, ID, 'azure-log.json'), 'utf8'));
  assert.equal(failed.taskId, 9001);
  assert.equal(az.tasks.size, 1);
  const before = az.calls.length;
  const second = logRun(ID, { config: configured(), apply: true, env: WITH_TOKEN, exec: az.exec });
  const later = az.calls.slice(before);
  assert.equal(az.tasks.size, 1);
  assert.equal(later.filter((a) => a[3] === 'create').length, 0);
  assert.equal(later.filter((a) => a[3] === 'relation').length, 1);
  assert.equal(second.taskId, 9001);
  assert.equal(az.tasks.get(9001).parent, 4182);
  assert.equal(az.tasks.get(9001).fields[CW], 0.23);
});

test('if the previous task cannot be read, the rerun falls back to the search without throwing', () => {
  const runs = setupRun();
  writeFileSync(join(runs, ID, 'azure-log.json'), JSON.stringify({ runId: ID, taskId: 777 }));
  const tasks = new Map([[500, { id: 500, parent: 4182, fields: {
    'System.Description': `<div>claude-run:${ID} 0.23 h</div>`, [CW]: 0.23 } }]]);
  const az = fakeAzure(tasks);
  const log = logRun(ID, { config: configured(), apply: true, env: WITH_TOKEN, exec: az.exec });
  assert.equal(log.taskId, 500);
  assert.equal(log.action, 'none');
  assert.equal(tasks.size, 1);
  assert.ok(az.calls.some((a) => a[3] === 'show' && a[a.indexOf('--id') + 1] === '777'));
  assert.ok(!az.calls.some((a) => a[3] === 'create'));
});

test('any other error reading the previous task is rethrown', () => {
  const runs = setupRun();
  writeFileSync(join(runs, ID, 'azure-log.json'), JSON.stringify({ runId: ID, taskId: 777 }));
  const az = fakeAzure(new Map(), { failShowFor: 777, showError: 'network' });
  assert.throws(() => logRun(ID, { config: configured(), apply: true, env: WITH_TOKEN, exec: az.exec }), /az show failed.*network/);
  assert.ok(!az.calls.some((a) => a[3] === 'create'));
});

test('a dry run after an apply run keeps the earlier task id', () => {
  const runs = setupRun();
  const az = fakeAzure();
  logRun(ID, { config: configured(), apply: true, env: WITH_TOKEN, exec: az.exec });
  const dry = logRun(ID, { config: configured(), env: WITH_TOKEN, exec: az.exec });
  assert.equal(dry.mode, 'dry-run');
  assert.equal(dry.taskId, 9001);
  assert.equal(JSON.parse(readFileSync(join(runs, ID, 'azure-log.json'), 'utf8')).taskId, 9001);
});

test('azure-log.json has a structured entry and steps: dry run all not done, apply done', () => {
  const runs = setupRun();
  const read = () => JSON.parse(readFileSync(join(runs, ID, 'azure-log.json'), 'utf8'));
  logRun(ID, { config: configured({ childTaskTitle: 'Claude: work for #{workItem}' }), env: WITH_TOKEN, exec: () => assert.fail('dry run must not call az') });
  const dry = read();
  assert.deepEqual(dry.entry, { taskId: null, taskTitle: 'Claude: work for #4182', minutes: 14, hours: 0.23, date: '2026-12-05',
    type: null, comment: `Claude: report for #4182, run ${ID}` });
  assert.ok(dry.steps.length > 0 && dry.steps.every((s) => s.done === false));
  const az = fakeAzure();
  logRun(ID, { config: configured({ childTaskTitle: 'Claude: work for #{workItem}' }), apply: true, env: WITH_TOKEN, exec: az.exec });
  const applied = read();
  assert.equal(applied.entry.taskId, 9001);
  assert.equal(applied.entry.taskTitle, 'Claude: work for #4182');
  assert.deepEqual(applied.steps.map((s) => s.step), ['find', 'create', 'link', 'show', 'update']);
  assert.ok(applied.steps.every((s) => s.done === true));
});

test('a claude-run: word in prose is not a ledger line and survives the rewrite', () => {
  const prose = '<p>See claude-run:notes 5 h of meetings</p>';
  assert.equal(readLedger(prose).size, 0);
  assert.equal(writeLedger(prose, new Map()), prose);
});

// Step 9 finishes the run at T1; the engineer's /log later never moves finishedAt.
const T0 = '2026-12-05T10:15:00.000Z';
const T1 = new Date('2026-12-05T10:28:30.000Z');
const DAY = 86_400_000;
const at = (base, ms) => new Date(base.getTime() + ms);
const UNC = () => loadConfig(UNCONFIGURED);

function finishedRun() {
  const runs = setupRun();
  writeFileSync(join(runs, ID, 'run.json'), JSON.stringify({ ...readRun(runs), startedAt: T0, finishedAt: null }));
  assert.equal(logRun(ID, { config: UNC(), finish: true, now: T1, env: WITH_TOKEN, exec: () => {} }).minutes, 14);
  return runs;
}

test('a stray resume after logging, then /log a day later without --finish: minutes unchanged, run.json untouched', () => {
  const runs = finishedRun();
  writeFileSync(join(runs, ID, 'run.json'), JSON.stringify(resume(readRun(runs), at(T1, DAY))));
  const raw = readFileSync(join(runs, ID, 'run.json'), 'utf8');
  const log = logRun(ID, { config: UNC(), now: at(T1, DAY + 3_600_000), env: WITH_TOKEN, exec: () => {} });
  assert.equal(log.minutes, 14);
  assert.equal(readFileSync(join(runs, ID, 'run.json'), 'utf8'), raw);
});

test('--finish after a real continue counts only the continued segment', () => {
  const runs = finishedRun();
  writeFileSync(join(runs, ID, 'run.json'), JSON.stringify(resume(readRun(runs), at(T1, DAY), { continueRun: true })));
  const log = logRun(ID, { config: UNC(), finish: true, now: at(T1, DAY + 600_000), env: WITH_TOKEN, exec: () => {} });
  assert.equal(log.minutes, 24);
  assert.equal(readRun(runs).finishedAt, at(T1, DAY + 600_000).toISOString());
});

test('logRun without finish on a run never finished stops and writes the error, keeping the task id', () => {
  const runs = setupRun();
  writeFileSync(join(runs, ID, 'run.json'), JSON.stringify({ ...readRun(runs), finishedAt: null }));
  writeFileSync(join(runs, ID, 'azure-log.json'), JSON.stringify({ runId: ID, taskId: 777 }));
  const raw = readFileSync(join(runs, ID, 'run.json'), 'utf8');
  const message = `Run ${ID} is not finished. Finish it with /task continue ${ID}.`;
  assert.throws(() => logRun(ID, { config: UNC(), env: WITH_TOKEN, exec: () => assert.fail('no az call') }), { message });
  assert.equal(readFileSync(join(runs, ID, 'run.json'), 'utf8'), raw);
  assert.deepEqual(readAzureLog(runs), { runId: ID, workItem: 4182, taskId: 777, error: message });
});

test('a stray resume after step 9 is rejected, so a later continue counts only the continued segment', () => {
  const runs = setupRun();
  const stored = { id: ID, workItem: 4182, lane: 'report', startedAt: '2026-12-05T10:15:00.000Z', finishedAt: null };
  writeFileSync(join(runs, ID, 'run.json'), JSON.stringify(stored));
  const cfg = loadConfig(UNCONFIGURED);
  logRun(ID, { config: cfg, finish: true, now: new Date('2026-12-05T10:28:30.000Z'), env: WITH_TOKEN, exec: () => {} });
  assert.equal(readAzureLog(runs).minutes, 14);
  const finished = readRun(runs);
  assert.equal(resume(finished, new Date('2026-12-05T11:00:00.000Z')), finished); // the stray resume
  const continued = resume(finished, new Date('2026-12-07T09:00:00.000Z'), { continueRun: true });
  writeFileSync(join(runs, ID, 'run.json'), JSON.stringify(continued));
  logRun(ID, { config: cfg, finish: true, now: new Date('2026-12-07T09:05:00.000Z'), env: WITH_TOKEN, exec: () => {} });
  assert.equal(readAzureLog(runs).minutes, 19);
});
