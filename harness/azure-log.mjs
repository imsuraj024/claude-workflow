// Plan, and only when asked, write Claude's measured time to a child task in Azure Boards,
// and, when azure.timeLog is enabled, to the Time Log extension on that child task.
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { loadConfig, requireConfigured, runDir, readJson, writeJson, fail } from './lib/config.mjs';
import { wrap, shellQuote } from './lib/terminal.mjs';
import {
  CW, RW, PARENT, TIME_LOG_CAP, round2, measure, reduceRemaining, taskFieldArgs, timeLogEntry, buildAzCommands,
} from './lib/azure.mjs';

const NEW_ID = '{new-task-id}';

export function defaultExec(argv, env) {
  const r = spawnSync(argv[0], argv.slice(1), { env, encoding: 'utf8', timeout: 120_000, maxBuffer: 256 * 1024 * 1024 });
  return { status: r.status ?? 127, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

export function logRun(runId, { config = loadConfig(), apply = false, env = process.env, exec = defaultExec } = {}) {
  const az = config.azure ?? {};
  if (az.target !== 'child-task') throw new Error(`azure.target ${az.target} is not implemented in release 1.`);
  const dir = runDir(runId);
  const run = readJson(join(dir, 'run.json'));
  // The harness stamps the finish time; a value already set is never changed.
  if (!run.finishedAt) writeJson(join(dir, 'run.json'), Object.assign(run, { finishedAt: new Date().toISOString() }));
  const { minutes, hours } = measure(run, config.time?.roundUpToMinutes);
  const prevId = readJson(join(dir, 'azure-log.json'), null)?.taskId ?? null; // read before this run overwrites it
  const mode = apply || az.mode === 'apply' ? 'apply' : 'dry-run';
  const timeLog = az.timeLog?.enabled === true;
  const plan = { runId, workItem: run.workItem, tag: az.tag, marker: `claude-run:${runId}`,
    title: az.childTaskTitle.replaceAll('{lane}', run.lane).replaceAll('{workItem}', run.workItem),
    org: az.organizationUrl, project: az.project };
  const log = { runId, workItem: run.workItem, lane: run.lane, minutes, hours, mode,
    target: az.target, timeLog: timeLog ? 'on' : 'off', action: null, taskId: prevId, commands: [] };
  const record = (steps, executed) => buildAzCommands({ ...plan, steps }).map((c) => {
    const entry = { step: c.step, command: shellQuote(c.argv), executed };
    log.commands.push(entry);
    return { ...c, entry };
  });
  const readParent = Object.values(az.taskFields ?? {}).some((v) => PARENT.test(String(v)))
    ? [{ step: 'show', id: run.workItem }] : [];
  const entryStep = (taskId, user) =>
    ({ step: 'timelog', entry: timeLogEntry({ runId, run, minutes, type: az.timeLog.type, taskId, user }) });

  try {
    if (mode === 'dry-run') {
      plan.createFields = taskFieldArgs(az.taskFields, run);
      const before = timeLog ? [{ step: 'whoami' }, { step: 'count' }] : [];
      const entry = timeLog ? [entryStep(NEW_ID, { id: '{you}', name: '{you}' })] : [];
      record([...before, { step: 'find' }, ...readParent, { step: 'create' }, { step: 'link', id: NEW_ID },
        { step: 'show', id: NEW_ID }, ...entry, { step: 'update', id: NEW_ID, completed: hours, remaining: null }], false);
      log.action = 'planned';
      log.note = 'Dry run: nothing was read or written. Values assume a new task with no Completed Work.';
    } else {
      plan.org = requireConfigured('azure.organizationUrl', config);
      plan.project = requireConfigured('azure.project', config);
      if (timeLog) {
        requireConfigured('azure.timeLog.type', config);
        if (!plan.org.startsWith('https://dev.azure.com/')) throw new Error('azure.timeLog needs an organization URL on https://dev.azure.com/.');
      }
      // Azure calls use only the engineer's az login: a token in the environment would take precedence, so it is removed.
      const { AZURE_DEVOPS_EXT_PAT: _token, ...azEnv } = env;
      const call = (step) => {
        const [c] = record([step], true);
        const r = exec(c.argv, azEnv);
        c.entry.exitCode = r.status;
        if (r.status !== 0) {
          const why = String(r.stderr ?? '').trim().split('\n')[0];
          throw new Error(`az ${step.step} failed with exit code ${r.status}${why ? `: ${why}` : ''}. Check az login. Nothing further was written.`);
        }
        return JSON.parse(r.stdout || 'null');
      };
      // Identity and the free limit are checked before anything is created. The entry is written
      // before Completed Work changes, so a failed entry leaves the hours as they were.
      let user = null;
      if (timeLog) {
        user = call({ step: 'whoami' });
        const count = Number(call({ step: 'count' }));
        if (!(count < TIME_LOG_CAP)) throw new Error(`The Time Log holds ${count} entries; its free limit is ${TIME_LOG_CAP}. Nothing was logged.`);
      }
      const logTime = (taskId) => {
        if (timeLog) log.timeLogEntry = call(entryStep(taskId, user))?.id ?? null;
      };
      const fields = (item) => item?.fields ?? {};
      const marker = new RegExp(`${plan.marker}(?!\\d)`);
      let found = null;
      const mark = (item) => (marker.test(String(fields(item)['System.Description'] ?? '')) ? (found = item) : null);
      // A task created by an earlier run that failed before the link is found by its marker, not duplicated.
      if (prevId) {
        try { mark(call({ step: 'show', id: prevId })); } catch (e) { if (!/does not exist/i.test(e.message)) throw e; /* deleted: search alone */ }
      }
      for (const { id } of found ? [] : call({ step: 'find' }) ?? []) {
        if (String(id) !== String(prevId) && mark(call({ step: 'show', id }))) break;
      }
      if (found) {
        if (Number(fields(found)['System.Parent']) !== Number(run.workItem)) call({ step: 'link', id: found.id });
        // Already logged for this run: never add twice; only raise a lower value to the measured one.
        const cw = Number(fields(found)[CW]) || 0;
        Object.assign(log, { taskId: found.id, action: cw < hours ? 'update' : 'none' });
        logTime(found.id);
        if (cw < hours) call({ step: 'update', id: found.id, completed: hours, remaining: reduceRemaining(fields(found)[RW], hours - cw) });
      } else {
        // Required fields are resolved before anything is created, so a missing value writes nothing.
        plan.createFields = taskFieldArgs(az.taskFields, run, readParent.length ? fields(call(readParent[0])) : {});
        const created = call({ step: 'create' });
        log.taskId = created.id;
        call({ step: 'link', id: created.id });
        const current = fields(call({ step: 'show', id: created.id }));
        logTime(created.id);
        call({ step: 'update', id: created.id, completed: round2((Number(current[CW]) || 0) + hours),
          remaining: reduceRemaining(current[RW], hours) });
        log.action = 'create';
      }
    }
  } catch (err) {
    log.error = err.message;
    writeJson(join(dir, 'azure-log.json'), log);
    throw err;
  }
  log.loggedAt = new Date().toISOString();
  writeJson(join(dir, 'azure-log.json'), log);
  return log;
}

function main() {
  let log;
  try {
    const { values } = parseArgs({ options: { run: { type: 'string' }, apply: { type: 'boolean' } } });
    if (!values.run) fail('No run id. Use --run <id>.', 2);
    log = logRun(values.run, { apply: Boolean(values.apply) });
  } catch (err) {
    fail(err.message);
  }
  const where = `${log.minutes} min (${log.hours} h) to #${log.workItem}`;
  if (log.mode === 'dry-run') console.log(`Would log  ${where} as Claude (dry run).`);
  else if (log.action === 'none') console.log(`Logged  already on task ${log.taskId} for this run. Nothing new was written.`);
  else console.log(`Logged  ${where} as Claude on task ${log.taskId}.`);
  console.log(['', ...log.commands.flatMap((c) => wrap(c.command, 78, '  ', '      '))].join('\n'));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
