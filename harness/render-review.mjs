// Render the review screen from findings.json, evidence.json and azure-log.json.
import { writeFileSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { loadConfig, runDir, readJson, fail } from './lib/config.mjs';
import { useColor, accent, needsHeading, wrap } from './lib/terminal.mjs';

function checkProblem(entry) {
  if (!entry) return 'is missing';
  if (entry.status === 'not configured') return 'is not configured';
  if (entry.exitCode === 0) return null;
  return 'failed';
}

// Only exact lines count; any other case or extra word is ignored.
export function readVerdicts(text) {
  const verdicts = new Map();
  for (const line of text.split(/\r?\n/)) {
    const m = /^verdict (\S+) (confirmed|wrong|unverifiable|not-independent)$/.exec(line);
    // Fail safe: the first non-confirmed line wins over any confirmed one.
    if (m && (!verdicts.has(m[1]) || verdicts.get(m[1]) === 'confirmed')) verdicts.set(m[1], m[2]);
  }
  return verdicts;
}

// A number is confirmed only when its check exited 0 and the checker said confirmed.
export function assess(findings, evidence, verdicts = new Map()) {
  const byId = new Map();
  for (const e of evidence) if (!byId.has(e.id)) byId.set(e.id, e);
  const numbers = findings.numbers ?? [];
  const needsYou = [...(findings.needsYou ?? [])];
  const cited = new Set();
  let confirmed = 0;
  for (const n of numbers) {
    cited.add(n.checkId);
    const problem = checkProblem(byId.get(n.checkId));
    const verdict = verdicts.get(n.checkId);
    if (problem) needsYou.push({ summary: `${n.label} was not confirmed: check ${n.checkId} ${problem}.` });
    else if (verdict === 'confirmed') confirmed += 1;
    else if (verdict) needsYou.push({ summary: `${n.label} was not confirmed: the checker marked check ${n.checkId} ${verdict}.` });
    else needsYou.push({ summary: `${n.label} was not confirmed: no checker verdict for check ${n.checkId}.` });
  }
  for (const e of byId.values()) {
    if (cited.has(e.id)) continue;
    const problem = checkProblem(e);
    const verdict = verdicts.get(e.id);
    if (problem) needsYou.push({ summary: `Check ${e.id} ${problem}.` });
    else if (verdict && verdict !== 'confirmed') {
      needsYou.push({ summary: `Check ${e.id} was not confirmed: the checker marked it ${verdict}.` });
    }
  }
  return { needsYou, confirmed, total: numbers.length };
}

export function loggedLine(log) {
  if (!log) return 'Not logged  azure-log.json is missing. Run harness/azure-log.mjs.';
  if (log.error) return `Not logged  ${log.error}`;
  if (log.mode === 'apply') return `Logged  ${log.minutes} min on Task #${log.taskId} under #${log.workItem}.`;
  return `Would log  ${log.minutes} min on the child Task of #${log.workItem} (dry run).`;
}

export function render({ runId, findings, evidence, log, verdicts = new Map(), width = 78, color = false }) {
  const { needsYou, confirmed, total } = assess(findings, evidence, verdicts);
  const out = [];
  const blank = () => out.push('');
  out.push(...wrap(findings.title || `Run ${runId}`, width));
  blank();
  out.push(accent(needsHeading(needsYou.length), color));
  if (needsYou.length) {
    blank();
    const numWidth = String(needsYou.length).length;
    const pad = ' '.repeat(2 + numWidth + 2);
    needsYou.forEach((item, i) => {
      const num = `  ${String(i + 1).padStart(numWidth)}  `;
      out.push(...wrap(item.summary, width, num, pad));
      if (item.detail) out.push(...wrap(item.detail, width, pad, pad));
    });
  }
  blank();
  const noun = total === 1 ? 'number was' : 'numbers were';
  out.push(...wrap(`${confirmed} of ${total} ${noun} recomputed from scratch and confirmed.`, width));
  blank();
  const logged = loggedLine(log);
  const label = logged.slice(0, logged.indexOf('  ') + 2);
  out.push(...wrap(logged.slice(label.length), width, label, ' '.repeat(label.length)));
  out.push(...wrap(`runs/${runId}/packet.md`, width, 'Packet  ', ' '.repeat(8)));
  return out.join('\n') + '\n';
}

export function renderRun(runId, { width, color = false } = {}) {
  const dir = runDir(runId);
  const config = loadConfig();
  const findings = readJson(join(dir, 'findings.json'));
  const evidence = readJson(join(dir, 'evidence.json'), []);
  const log = readJson(join(dir, 'azure-log.json'), null);
  let report = '';
  try { report = readFileSync(join(dir, 'work', 'checker-report.md'), 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const verdicts = readVerdicts(report);
  const w = width ?? config.terminal?.maxColumns ?? 78;
  const plain = render({ runId, findings, evidence, log, verdicts, width: w, color: false });
  writeFileSync(join(dir, 'review.txt'), plain);
  return color ? render({ runId, findings, evidence, log, verdicts, width: w, color: true }) : plain;
}

function main() {
  try {
    const { values } = parseArgs({ options: { run: { type: 'string' }, width: { type: 'string' } } });
    if (!values.run) fail('No run id. Use --run <id>.', 2);
    const width = values.width === undefined ? undefined : Number(values.width);
    if (width !== undefined && !(Number.isInteger(width) && width >= 40)) {
      fail('Width must be a whole number of at least 40.', 2);
    }
    process.stdout.write(renderRun(values.run, { width, color: useColor() }));
  } catch (err) {
    if (err.code === 'ENOENT') fail(`${err.path} is missing. Write it before rendering the review.`);
    fail(err.message);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
