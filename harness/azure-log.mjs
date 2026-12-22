// Plan, and only when asked, write Claude's measured time to a child task in Azure Boards,
// and, when azure.timeLog is enabled, to the Time Log extension on that child task.
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { loadConfig, requireConfigured, runDir, readJson, writeJson, fail } from './lib/config.mjs';
import { wrap, shellQuote } from './lib/terminal.mjs';
import {
  CW, RW, PARENT, TIME_LOG_CAP, round2, measure, finishRun, assertNoOpenPause, reduceRemaining, localDate, readLedger, writeLedger, taskFieldArgs, timeLogEntry, buildAzCommands,
} from './lib/azure.mjs';

const NEW_ID = '{new-task-id}';

export function defaultExec(argv, env) {
  const r = spawnSync(argv[0], argv.slice(1), { env, encoding: 'utf8', timeout: 120_000, maxBuffer: 256 * 1024 * 1024 });
  return { status: r.status ?? 127, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

// finish is step 9 of /task: it stamps finishedAt. Without it (/log) the stored finishedAt is used
// and run.json is never written, so a stray resume after logging cannot add the hours since.
export function logRun(runId, { config = loadConfig(), apply = false, finish = false, now = new Date(), env = process.env, exec = defaultExec } = {}) {
  const az = config.azure ?? {};
  if (az.target !== 'child-task') throw new Error(`azure.target ${az.target} is not implemented in release 1.`);
  const dir = runDir(runId);
  const stored = readJson(join(dir, 'run.json'));
  const prevId = readJson(join(dir, 'azure-log.json'), null)?.taskId ?? null; // read before this run overwrites it
  let run = stored;
  let minutes;
  let hours;
  try {
    assertNoOpenPause(stored); // before finishRun writes anything
    if (finish) {
      run = finishRun(stored, now);
      if (run !== stored) writeJson(join(dir, 'run.json'), run);
    } else if (!stored.finishedAt) {
      throw new Error(`Run ${runId} is not finished. Finish it with /task continue ${runId}.`);
    }
    ({ minutes, hours } = measure(run, config.time?.roundUpToMinutes));
  } catch (err) {
    // The task id is kept so a rerun still finds a task an earlier run created but never linked.
    writeJson(join(dir, 'azure-log.json'), { runId, workItem: stored.workItem, taskId: prevId, error: err.message });
    throw err;
  }
  const mode = apply || az.mode === 'apply' ? 'apply' : 'dry-run';
  const timeLog = az.timeLog?.enabled === true;
  const plan = { runId, workItem: run.workItem, tag: az.tag, description: writeLedger('', new Map([[runId, 0]])),
    title: az.childTaskTitle.replaceAll('{lane}', run.lane).replaceAll('{workItem}', run.workItem),
    org: az.organizationUrl, project: az.project };
  const log = { runId, workItem: run.workItem, lane: run.lane, minutes, hours, mode,
    target: az.target, timeLog: timeLog ? 'on' : 'off', action: null, taskId: prevId, commands: [] };
  // What this run logs, for the review screen; taskId and taskTitle are filled once the Task is known.
  log.entry = { taskId: null, taskTitle: plan.title, minutes, hours, date: localDate(run.finishedAt),
    type: timeLog ? az.timeLog.type ?? null : null,
    comment: timeLogEntry({ runId, run, minutes, type: null, taskId: null, user: {} }).comment };
  const sync = () => { // after each az call, so a failure leaves a true record of what was done
    log.steps = log.commands.map((c) => ({ step: c.step, done: c.executed && c.exitCode === 0 }));
    writeJson(join(dir, 'azure-log.json'), log);
  };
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
        { step: 'show', id: NEW_ID }, ...entry, { step: 'update', id: NEW_ID, completed: hours, remaining: null,
          description: writeLedger(plan.description, new Map([[runId, hours]])) }], false);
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
        sync();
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
      const ledgerOf = (item) => readLedger(fields(item)['System.Description']);
      // A task created by an earlier run that failed before the link is found by its ledger line, not duplicated.
      let found = null;
      if (prevId) {
        try {
          const prev = call({ step: 'show', id: prevId });
          if (ledgerOf(prev).has(runId)) found = prev;
        } catch (e) { if (!/does not exist/i.test(e.message)) throw e; /* deleted: search alone */ }
      }
      if (!found) {
        const [lowest] = (call({ step: 'find' }) ?? []).map((t) => Number(t.id)).sort((a, b) => a - b);
        if (lowest !== undefined) found = call({ step: 'show', id: lowest });
      }
      if (found) {
        if (Number(fields(found)['System.Parent']) !== Number(run.workItem)) call({ step: 'link', id: found.id });
        // The ledger holds the hours each run already added; only this run's change is written.
        const ledger = ledgerOf(found);
        const delta = round2(hours - (ledger.get(runId) ?? 0));
        const cw = Number(fields(found)[CW]) || 0;
        const none = delta <= 0 && ledger.has(runId);
        Object.assign(log, { taskId: found.id, action: none ? 'none' : 'update' });
        Object.assign(log.entry, { taskId: found.id, taskTitle: fields(found)['System.Title'] ?? plan.title });
        logTime(found.id);
        if (!none) {
          call({ step: 'update', id: found.id, completed: round2(cw + delta), remaining: reduceRemaining(fields(found)[RW], delta),
            description: writeLedger(fields(found)['System.Description'], ledger.set(runId, hours)) });
        }
      } else {
        // Required fields are resolved before anything is created, so a missing value writes nothing.
        plan.createFields = taskFieldArgs(az.taskFields, run, readParent.length ? fields(call(readParent[0])) : {});
        const created = call({ step: 'create' });
        log.taskId = created.id;
        log.entry.taskId = created.id;
        call({ step: 'link', id: created.id });
        const current = fields(call({ step: 'show', id: created.id }));
        logTime(created.id);
        call({ step: 'update', id: created.id, completed: round2((Number(current[CW]) || 0) + hours),
          remaining: reduceRemaining(current[RW], hours),
          description: writeLedger(current['System.Description'] ?? plan.description, new Map([...readLedger(current['System.Description']), [runId, hours]])) });
        log.action = 'create';
      }
    }
  } catch (err) {
    log.error = err.message;
    sync();
    throw err;
  }
  log.loggedAt = new Date().toISOString();
  sync();
  return log;
}

function main() {
  let log;
  try {
    const { values } = parseArgs({ options: { run: { type: 'string' }, apply: { type: 'boolean' }, finish: { type: 'boolean' } } });
    if (!values.run) fail('No run id. Use --run <id>.', 2);
    log = logRun(values.run, { apply: Boolean(values.apply), finish: Boolean(values.finish) });
  } catch (err) {
    fail(err.message);
  }
  const wi = log.workItem;
  if (log.mode === 'dry-run') console.log(`Would log  ${log.minutes} min (${log.hours} h) on the child Task of #${wi} (dry run).`);
  else if (log.action === 'none') console.log(`Logged  already on Task #${log.taskId} for this run. Nothing new was written.`);
  else console.log(`Logged  ${log.minutes} min (${log.hours} h) on Task #${log.taskId} under #${wi}.`);
  console.log(['', ...log.commands.flatMap((c) => wrap(c.command, 78, '  ', '      '))].join('\n'));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
