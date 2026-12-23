// Records time Claude was not working (waiting for the engineer) in run.json, so measure() can subtract it.
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { runDir, readJson, writeJson, fail } from './lib/config.mjs';

// 'finished' is written only by finishRun in harness/lib/azure.mjs.
const REASONS = ['contract', 'dictionary', 'review', 'clarity', 'stopped'];

export function pause(run, reason, now = new Date()) {
  const pauses = run.pauses ?? [];
  if (pauses.some((p) => p.to === null)) return run;
  return { ...run, pauses: [...pauses, { from: now.toISOString(), to: null, reason }] };
}

// The 'finished' pause closes only with continueRun, so a stray resume cannot add the time since step 9.
export function resume(run, now = new Date(), { continueRun = false } = {}) {
  const pauses = run.pauses ?? [];
  if (!pauses.some((p) => p.to === null)) return run;
  if (!continueRun && pauses.some((p) => p.to === null && p.reason === 'finished')) return run;
  return { ...run, pauses: pauses.map((p) => (p.to === null ? { ...p, to: now.toISOString() } : p)) };
}

function main() {
  try {
    const { values, positionals } = parseArgs({ options: { run: { type: 'string' }, reason: { type: 'string' }, continue: { type: 'boolean' } }, allowPositionals: true });
    if (!values.run) fail('No run id. Use --run <id>.', 2);
    const [command] = positionals;
    if (command !== 'pause' && command !== 'resume') fail('Use pause --reason <word> or resume.', 2);
    if (command === 'pause' && !values.reason) fail('pause needs --reason <word>.', 2);
    if (command === 'pause' && !REASONS.includes(values.reason)) fail('Reason must be one of contract, dictionary, review, clarity or stopped.', 2);
    const file = join(runDir(values.run), 'run.json');
    const run = readJson(file);
    if (command === 'resume' && !values.continue && (run.pauses ?? []).some((p) => p.to === null && p.reason === 'finished')) {
      fail(`Run ${run.id} is finished. Continue it with /task continue ${run.id}.`, 2);
    }
    writeJson(file, command === 'pause' ? pause(run, values.reason) : resume(run, new Date(), { continueRun: Boolean(values.continue) }));
  } catch (err) {
    fail(err.message);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
