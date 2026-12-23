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
// claimIndex is work/claims.json (null without one); an inference also needs its basis confirmed.
export function assess(findings, evidence, verdicts = new Map(), claimIndex = null) {
  const byId = new Map();
  for (const e of evidence) if (!byId.has(e.id)) byId.set(e.id, e);
  const numbers = findings.numbers ?? [];
  const needsYou = [...(findings.needsYou ?? [])];
  const claims = findings.claims ?? [];
  const cited = new Set();
  // null: no claims.json (report and meeting runs); anything else not a list: unreadable.
  if (claimIndex != null && !Array.isArray(claimIndex)) {
    needsYou.push({ summary: 'work/claims.json could not be read, so inference bases were not checked.' });
  }
  const index = new Map((Array.isArray(claimIndex) ? claimIndex : []).map((c) => [c.id, c]));
  const checkOf = (c) => (c.kind === 'data' ? c.checkId : c.id);
  const ok = (id) => !checkProblem(byId.get(id)) && verdicts.get(id) === 'confirmed';
  // First basis claim, depth first, that is missing, unconfirmed or in a cycle; null when all hold.
  const badBasis = (c, path = []) => {
    if (c?.kind !== 'inference') return null;
    for (const b of Array.isArray(c.basis) ? c.basis : []) {
      const bc = index.get(b);
      if (!bc || b === c.id || path.includes(b) || !ok(checkOf(bc))) return b;
      const deeper = badBasis(bc, [...path, c.id]);
      if (deeper) return deeper;
    }
    return null;
  };
  // Numbers and claims share one rule: check exit 0 and a confirmed verdict.
  const confirm = (items, basis = () => null) => {
    let count = 0;
    for (const n of items) {
      cited.add(n.checkId);
      const problem = checkProblem(byId.get(n.checkId));
      const verdict = verdicts.get(n.checkId);
      const bad = verdict === 'confirmed' && !problem ? basis(n.checkId) : null;
      if (problem) needsYou.push({ summary: `${n.label} was not confirmed: check ${n.checkId} ${problem}.` });
      else if (bad) needsYou.push({ summary: `${n.label} was not confirmed: basis claim ${bad} was not confirmed.` });
      else if (verdict === 'confirmed') count += 1;
      else if (verdict) needsYou.push({ summary: `${n.label} was not confirmed: the checker marked check ${n.checkId} ${verdict}.` });
      else needsYou.push({ summary: `${n.label} was not confirmed: no checker verdict for check ${n.checkId}.` });
    }
    return count;
  };
  const confirmed = confirm(numbers);
  const claimsConfirmed = confirm(claims, (id) => badBasis(index.get(id)));
  for (const e of byId.values()) {
    if (cited.has(e.id)) continue;
    const problem = checkProblem(e);
    const verdict = verdicts.get(e.id);
    if (problem) needsYou.push({ summary: `Check ${e.id} ${problem}.` });
    else if (verdict && verdict !== 'confirmed') {
      needsYou.push({ summary: `Check ${e.id} was not confirmed: the checker marked it ${verdict}.` });
    }
  }
  return { needsYou, confirmed, total: numbers.length, claimsConfirmed, claimsTotal: claims.length };
}

export function loggedLine(log) {
  if (!log) return 'Not logged  azure-log.json is missing. Run harness/azure-log.mjs.';
  if (log.error) return `Not logged  ${log.error}`;
  if (log.mode === 'apply') return `Logged  ${log.minutes} min on Task #${log.taskId} under #${log.workItem}.`;
  return `Would log  ${log.minutes} min on the child Task of #${log.workItem} (dry run).`;
}

export function render({ runId, findings, evidence, log, verdicts = new Map(), claimIndex = null, doc = null, width = 78, color = false }) {
  const { needsYou, confirmed, total, claimsConfirmed, claimsTotal } = assess(findings, evidence, verdicts, claimIndex);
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
  if (total > 0 || claimsTotal === 0) {
    const noun = total === 1 ? 'number was' : 'numbers were';
    out.push(...wrap(`${confirmed} of ${total} ${noun} recomputed from scratch and confirmed.`, width));
    blank();
  }
  if (claimsTotal > 0) {
    const noun = claimsTotal === 1 ? 'claim was' : 'claims were';
    out.push(...wrap(`${claimsConfirmed} of ${claimsTotal} ${noun} matched to a saved source and confirmed.`, width));
    blank();
  }
  const logged = loggedLine(log);
  const label = logged.slice(0, logged.indexOf('  ') + 2);
  out.push(...wrap(logged.slice(label.length), width, label, ' '.repeat(label.length)));
  if (doc) out.push(...wrap(doc.url ?? `not created: ${doc.error ?? 'no link was saved'}`, width, 'Doc     ', ' '.repeat(8)));
  out.push(...wrap(`runs/${runId}/packet.md`, width, 'Packet  ', ' '.repeat(8)));
  return out.join('\n') + '\n';
}

export function renderRun(runId, { width, color = false } = {}) {
  const dir = runDir(runId);
  const config = loadConfig();
  const findings = readJson(join(dir, 'findings.json'));
  const evidence = readJson(join(dir, 'evidence.json'), []);
  const log = readJson(join(dir, 'azure-log.json'), null);
  const doc = readJson(join(dir, 'doc.json'), null);
  let claimIndex;
  try { claimIndex = readJson(join(dir, 'work', 'claims.json'), null); } catch { claimIndex = false; }
  let report = '';
  try { report = readFileSync(join(dir, 'work', 'checker-report.md'), 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const verdicts = readVerdicts(report);
  const w = width ?? config.terminal?.maxColumns ?? 78;
  const plain = render({ runId, findings, evidence, log, verdicts, claimIndex, doc, width: w, color: false });
  writeFileSync(join(dir, 'review.txt'), plain);
  return color ? render({ runId, findings, evidence, log, verdicts, claimIndex, doc, width: w, color: true }) : plain;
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
