// Proves each research claim against its saved source; run-check runs it once per claim and once for --done.
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { ROOT, runDir, readJson, fail } from './lib/config.mjs';
import { isBlocked, hasToken } from './guard-sql.mjs';

export function normalize(text) {
  return text.toLowerCase().replace(/&nbsp;| |\s+/g, ' ').replace(/ {2,}/g, ' ').trim();
}

const filled = (v) => typeof v === 'string' && v.trim() !== '';
const list = (v) => (Array.isArray(v) ? v : []);

// Sources count as independent by hostname (web, without www.) or by exact ref.
function indep(s) {
  if (s.type === 'web') {
    try { return new URL(s.ref).hostname.replace(/^www\./, ''); } catch { /* fall through to ref */ }
  }
  return s.ref;
}

function checkSource(dir, sources, cite) {
  const id = cite?.sourceId;
  const s = sources.find((x) => x.id === id);
  if (!s) return { reason: `source ${id} is not in sources.json` };
  if (s.status !== 'saved' || !s.file) return { reason: `source ${id} is unreachable, so it cannot back a claim` };
  let text;
  try { text = readFileSync(join(dir, s.file), 'utf8'); } catch { return { reason: `source ${id} file ${s.file} is missing` }; }
  if (createHash('sha256').update(text, 'utf8').digest('hex') !== s.sha256) return { reason: `source ${id} changed since it was saved` };
  if (!filled(cite.quote)) return { reason: `quote from ${id} is empty` };
  if (!normalize(text).includes(normalize(cite.quote))) return { reason: `quote not found in source ${id}: ${cite.quote}` };
  return { source: s };
}

function load(dir) {
  const claims = readJson(join(dir, 'work', 'claims.json'), null);
  if (!Array.isArray(claims)) return { reason: 'work/claims.json is missing or not a list' };
  return { claims, sources: readJson(join(dir, 'sources.json'), []) };
}

// A data claim under an inference passes when its recompute exits 0, run as run-check runs untrusted checks.
function recompute(dir, c) {
  const entry = list(readJson(join(dir, 'checks.json'), [])).find((k) => c.checkId && k.id === c.checkId);
  if (!entry || !filled(entry.command)) return [`data claim ${c.id} has no check ${c.checkId} in checks.json`];
  if (isBlocked(entry.command) || hasToken(entry.command, ['az', 'git'])) return [`data claim ${c.id}: check ${c.checkId} is blocked`];
  const r = spawnSync(entry.command, { shell: true, cwd: ROOT, env: { ...process.env, RUN_DIR: dir }, timeout: 120000 });
  return r.status === 0 ? [] : [`data claim ${c.id}: check ${c.checkId} did not exit 0`];
}

// key passes down an inference chain: a fact under a key inference meets the key rule too.
function run(dir, claims, sources, id, seen, key = false) {
  const c = claims.find((x) => x.id === id);
  if (!c) return [`claim ${id} is not in claims.json`];
  const isKey = key || c.key;
  if (c.kind === 'data') return seen.length ? recompute(dir, c) : [`data claim ${id} is checked by its recompute script`];
  if (seen.includes(id)) return [`claim ${id} is in a cycle of inferences`];
  if (c.kind === 'inference') {
    const basis = list(c.basis);
    if (!basis.length) return [`inference ${id} has no basis`];
    return basis.flatMap((b) => run(dir, claims, sources, b, [...seen, id], isKey).map((r) => `${id} basis ${b}: ${r}`));
  }
  if (c.kind !== 'fact') return [`claim ${id} has kind ${c.kind}; use fact, inference or data`];
  const cites = list(c.sources);
  if (!cites.length) return [`fact ${id} cites no source`];
  const results = cites.map((q) => checkSource(dir, sources, q));
  const bad = results.filter((r) => r.reason).map((r) => `${id}: ${r.reason}`);
  if (bad.length) return bad;
  if (isKey) {
    const used = results.map((r) => r.source);
    if (!used.some((s) => s.tier === 'primary') && new Set(used.map(indep)).size < 2) {
      return [`key claim ${id} needs two independent sources or one primary source`];
    }
  }
  return [];
}

export function checkClaim(dir, claimId) {
  const l = load(dir);
  if (l.reason) return { ok: false, reasons: [l.reason] };
  const reasons = run(dir, l.claims, l.sources, claimId, []);
  return { ok: reasons.length === 0, reasons };
}

export function checkDone(dir) {
  const l = load(dir);
  if (l.reason) return { ok: false, reasons: [l.reason] };
  const unknowns = list(readJson(join(dir, 'work', 'unknowns.json'), []));
  const checks = list(readJson(join(dir, 'checks.json'), []));
  let contract = '';
  try { contract = readFileSync(join(dir, 'contract.md'), 'utf8'); } catch { /* no contract: not a Decision */ }
  const reasons = [];
  if (/^Kind\s+Decision/m.test(contract) && !l.claims.some((c) => c.role === 'against') && !unknowns.some((u) => u.against)) {
    reasons.push('a Decision needs a claim with role against, or an unknown with against true');
  }
  for (const u of unknowns) {
    if (!list(u.searched).some(filled)) reasons.push(`unknown ${u.id} has no searched`);
    if (!filled(u.matters)) reasons.push(`unknown ${u.id} has no matters`);
    if (!filled(u.ask?.who)) reasons.push(`unknown ${u.id} has no ask.who`);
    if (!filled(u.ask?.question)) reasons.push(`unknown ${u.id} has no ask.question`);
  }
  for (const c of l.claims) {
    if (c.kind === 'data') {
      if (!filled(c.checkId)) reasons.push(`data claim ${c.id} has no checkId`);
      else if (!checks.some((k) => k.id === c.checkId)) reasons.push(`data claim ${c.id} has no check ${c.checkId} in checks.json`);
    } else if (!checks.some((k) => new RegExp(`--claim ${c.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$)`).test(k.command ?? ''))) {
      reasons.push(`claim ${c.id} has no check in checks.json`);
    }
  }
  // save-source removes connector scratch files; one left behind is unmasked text.
  for (const name of readdirSync(join(dir, 'work'))) {
    if (/^tmp-.*\.txt$/.test(name)) reasons.push(`scratch file work/${name} was left in the run folder`);
  }
  return { ok: reasons.length === 0, reasons };
}

function main() {
  try {
    const { values: v } = parseArgs({ options: { run: { type: 'string' }, claim: { type: 'string' }, done: { type: 'boolean' } } });
    if (!v.run || (!v.claim && !v.done)) fail('Pass --run <id> and either --claim <claimId> or --done.', 2);
    const dir = runDir(v.run);
    const r = v.done ? checkDone(dir) : checkClaim(dir, v.claim);
    if (!r.ok) {
      process.stdout.write(r.reasons.join('\n') + '\n');
      process.exit(1);
    }
  } catch (err) {
    fail(err.message);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
