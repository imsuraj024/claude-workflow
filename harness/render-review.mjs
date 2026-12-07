// Render the review screen from findings.json, evidence.json and azure-log.json.
import { writeFileSync } from 'node:fs';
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

// Confirm each number against the evidence; anything unconfirmed needs the engineer.
export function assess(findings, evidence) {
  const byId = new Map();
  for (const e of evidence) if (!byId.has(e.id)) byId.set(e.id, e);
  const numbers = findings.numbers ?? [];
  const needsYou = [...(findings.needsYou ?? [])];
  const cited = new Set();
  let confirmed = 0;
  for (const n of numbers) {
    cited.add(n.checkId);
    const problem = checkProblem(byId.get(n.checkId));
    if (problem) needsYou.push({ summary: `${n.label} was not confirmed: check ${n.checkId} ${problem}.` });
    else confirmed += 1;
  }
  for (const e of byId.values()) {
    const problem = cited.has(e.id) ? null : checkProblem(e);
    if (problem) needsYou.push({ summary: `Check ${e.id} ${problem}.` });
  }
  return { needsYou, confirmed, total: numbers.length };
}

export function loggedLine(log) {
  if (!log) return 'Not logged  azure-log.json is missing. Run harness/azure-log.mjs.';
  if (log.error) return `Not logged  ${log.error}`;
  const where = `${log.minutes} min to #${log.workItem}`;
  if (log.mode === 'apply') return `Logged  ${where} as Claude. Your own time is yours to add.`;
  return `Would log  ${where} as Claude (dry run).`;
}

export function render({ runId, findings, evidence, log, width = 78, color = false }) {
  const { needsYou, confirmed, total } = assess(findings, evidence);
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
  const w = width ?? config.terminal?.maxColumns ?? 78;
  const plain = render({ runId, findings, evidence, log, width: w, color: false });
  writeFileSync(join(dir, 'review.txt'), plain);
  return color ? render({ runId, findings, evidence, log, width: w, color: true }) : plain;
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
