import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { logRun } from '../harness/azure-log.mjs';
import { isoWeek, localDate, timeLogEntry, buildAzCommands, TIME_LOG_CAP, CW } from '../harness/lib/azure.mjs';
import { loadConfig } from '../harness/lib/config.mjs';

const UNCONFIGURED = new URL('./fixtures/workflow.config.unconfigured.json', import.meta.url).pathname;
const ID = '20261205-101500-4182';
const RUN = { id: ID, workItem: 4182, lane: 'report', startedAt: '2026-12-05T10:15:00.000Z', finishedAt: '2026-12-05T10:28:30.000Z' };
const ME = { id: '00000000-0000-0000-0000-000000000001', name: 'Test Engineer' };

function config(mode = 'apply', timeLog = { enabled: true, type: 'Analysis Activity' }) {
  const c = loadConfig(UNCONFIGURED);
  return { ...c, azure: { ...c.azure, organizationUrl: 'https://dev.azure.com/contoso', project: 'Web Platform', mode, timeLog } };
}

function setupRun() {
  const runs = mkdtempSync(join(tmpdir(), 'cw-timelog-'));
  mkdirSync(join(runs, ID));
  writeFileSync(join(runs, ID, 'run.json'), JSON.stringify(RUN));
  process.env.WORKFLOW_RUNS_DIR = runs;
}

// A fake Azure: tasks for az boards, and a Time Log store keyed by document id for az rest.
function fakeAzure({ count = 31298, failTimeLog = false } = {}) {
  const tasks = new Map();
  const docs = new Map();
  const steps = [];
  const exec = (argv) => {
    const arg = (flag) => argv[argv.indexOf(flag) + 1];
    const ok = (data) => ({ status: 0, stdout: JSON.stringify(data), stderr: '' });
    if (argv[1] === 'rest') {
      const url = arg('--url');
      if (url.endsWith('/_apis/connectionData')) return steps.push('whoami'), ok(ME);
      assert.match(url, /^https:\/\/extmgmt\.dev\.azure\.com\/contoso\/.*\/TimeLog\/time-logging-extension\/.*\/TimeLogData\/Documents/);
      if (arg('--method') === 'get') return steps.push('count'), ok(count + docs.size);
      steps.push('timelog');
      if (failTimeLog) return { status: 1, stdout: '', stderr: 'boom' };
      const doc = JSON.parse(arg('--body'));
      docs.set(doc.id, doc);
      return ok(doc);
    }
    const sub = argv.slice(2, 4).join(' ');
    steps.push(sub.startsWith('query') ? 'find' : argv[3]);
    if (sub.startsWith('query')) return ok([...tasks.values()].map((t) => ({ id: t.id })));
    if (sub === 'work-item show') return ok(tasks.get(Number(arg('--id'))));
    if (sub === 'work-item create') {
      const t = { id: 9001 + tasks.size, fields: { 'System.Description': arg('--description') } };
      return tasks.set(t.id, t), ok(t);
    }
    if (sub === 'work-item update') {
      const t = tasks.get(Number(arg('--id')));
      for (const kv of argv.slice(argv.indexOf('--fields') + 1, argv.findIndex((a) => a === '--description' || a === '--org'))) t.fields[kv.split('=')[0]] = Number(kv.split('=')[1]);
      if (argv.includes('--description')) t.fields['System.Description'] = argv[argv.indexOf('--description') + 1];
      return ok(t);
    }
    if (sub === 'work-item relation') {
      tasks.get(Number(arg('--id'))).fields['System.Parent'] = Number(arg('--target-id'));
      return ok({});
    }
    return ok({});
  };
  return { exec, tasks, docs, steps };
}

test('dates and ISO weeks match the Time Log format', () => {
  assert.equal(isoWeek('2026-12-06'), '2026-W49');
  assert.equal(isoWeek('2027-01-01'), '2026-W53');
  assert.equal(isoWeek('2024-12-30'), '2025-W01');
  assert.match(localDate('2026-12-05T10:28:30.000Z'), /^\d{4}-\d{2}-\d{2}$/);
});

test('an entry is on the child task, with a fixed id per run', () => {
  const e = timeLogEntry({ runId: ID, run: RUN, minutes: 14, type: 'Analysis Activity', taskId: 9001, user: ME });
  assert.deepEqual(Object.keys(e).sort(), ['comment', 'date', 'dateWeek', 'id', 'minutes', 'type', 'user', 'userId', 'workItemId']);
  assert.equal(e.id, `claude-run-${ID}`);
  assert.equal(e.workItemId, 9001);
  assert.deepEqual([e.minutes, e.user, e.userId, e.type], [14, ME.name, ME.id, 'Analysis Activity']);
  assert.equal(e.comment, `Claude: report for #4182, run ${ID}`);
});

test('Time Log commands use az rest against the extension data service', () => {
  const plan = { org: 'https://dev.azure.com/contoso', steps: [{ step: 'whoami' }, { step: 'count' }, { step: 'timelog', entry: { id: 'x' } }] };
  const [who, count, put] = buildAzCommands(plan).map((c) => c.argv);
  assert.deepEqual(who.slice(0, 4), ['az', 'rest', '--method', 'get']);
  assert.equal(who[who.indexOf('--url') + 1], 'https://dev.azure.com/contoso/_apis/connectionData');
  assert.match(count[count.indexOf('--url') + 1], /^https:\/\/extmgmt\.dev\.azure\.com\/contoso\//);
  assert.equal(put[put.indexOf('--method') + 1], 'put');
  assert.equal(put[put.indexOf('--body') + 1], '{"id":"x"}');
});

test('dry run plans the Time Log entry before Completed Work and executes nothing', () => {
  setupRun();
  let called = 0;
  const log = logRun(ID, { config: config('dry-run'), env: {}, exec: () => { called += 1; } });
  assert.equal(called, 0);
  assert.deepEqual(log.commands.map((c) => c.step), ['whoami', 'count', 'find', 'create', 'link', 'show', 'timelog', 'update']);
});

test('apply logs time on the new child task, never on the parent', () => {
  setupRun();
  const az = fakeAzure();
  const log = logRun(ID, { config: config(), env: {}, exec: az.exec });
  assert.deepEqual(az.steps, ['whoami', 'count', 'find', 'create', 'relation', 'show', 'timelog', 'update']);
  const entry = az.docs.get(`claude-run-${ID}`);
  assert.equal(entry.workItemId, 9001);
  assert.notEqual(entry.workItemId, 4182);
  assert.deepEqual([entry.minutes, entry.user, entry.userId], [14, ME.name, ME.id]);
  assert.equal(log.timeLogEntry, `claude-run-${ID}`);
  assert.equal(az.tasks.get(9001).fields[CW], 0.23);
});

test('a rerun keeps one entry and adds no Completed Work', () => {
  setupRun();
  const az = fakeAzure();
  logRun(ID, { config: config(), env: {}, exec: az.exec });
  const second = logRun(ID, { config: config(), env: {}, exec: az.exec });
  assert.equal(second.action, 'none');
  assert.equal(az.docs.size, 1);
  assert.equal(az.tasks.size, 1);
  assert.equal(az.tasks.get(9001).fields[CW], 0.23);
});

test('at the free limit nothing is created; when the entry fails Completed Work is not changed', () => {
  setupRun();
  const full = fakeAzure({ count: TIME_LOG_CAP });
  assert.throws(() => logRun(ID, { config: config(), env: {}, exec: full.exec }), /free limit is 100000\. Nothing was logged\./);
  assert.deepEqual(full.steps, ['whoami', 'count']);
  setupRun();
  const broken = fakeAzure({ failTimeLog: true });
  assert.throws(() => logRun(ID, { config: config(), env: {}, exec: broken.exec }), /az timelog failed/);
  assert.ok(!broken.steps.includes('update'));
});

test('apply needs a configured Time Log type; off means no Time Log calls', () => {
  setupRun();
  assert.throws(() => logRun(ID, { config: config('apply', { enabled: true, type: '<<TIME_LOG_TYPE>>' }), env: {}, exec: fakeAzure().exec }),
    { message: '<<TIME_LOG_TYPE>> is not configured. Set it in config/workflow.config.json.' });
  const az = fakeAzure();
  const log = logRun(ID, { config: config('apply', { enabled: false, type: '<<TIME_LOG_TYPE>>' }), env: {}, exec: az.exec });
  assert.equal(log.timeLog, 'off');
  assert.ok(!az.steps.some((s) => ['whoami', 'count', 'timelog'].includes(s)));
});

test('azure-log.json is written after each step', () => {
  setupRun();
  const broken = fakeAzure({ failTimeLog: true });
  const file = () => join(process.env.WORKFLOW_RUNS_DIR, ID, 'azure-log.json');
  let atLink = null;
  // Read the file while the run is still going: at the link call, create must already be saved as done.
  const exec = (argv, env) => {
    if (argv[3] === 'relation') atLink = JSON.parse(readFileSync(file(), 'utf8'));
    return broken.exec(argv, env);
  };
  assert.throws(() => logRun(ID, { config: config(), env: {}, exec }), /az timelog failed/);
  assert.equal(atLink.steps.find((s) => s.step === 'create').done, true);
  assert.ok(!atLink.steps.some((s) => s.step === 'link' && s.done));
  const saved = JSON.parse(readFileSync(file(), 'utf8'));
  const done = Object.fromEntries(saved.steps.map((s) => [s.step, s.done]));
  assert.equal(done.create, true);
  assert.equal(done.link, true);
  assert.equal(done.timelog, false);
  assert.equal(saved.entry.taskId, 9001);
});
