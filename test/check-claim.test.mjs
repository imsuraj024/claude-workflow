import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, unlinkSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { normalize, checkClaim, checkDone } from '../harness/check-claim.mjs';

const ID = '20261222-101500-4182';
const CLI = new URL('../harness/check-claim.mjs', import.meta.url).pathname;
const sha = (t) => createHash('sha256').update(t, 'utf8').digest('hex');

// srcs: [{ ref, tier, text, status? }]; extra: { claims, unknowns, checks, contract }
function build(srcs, claims, extra = {}) {
  const runs = mkdtempSync(join(tmpdir(), 'cw-claim-'));
  const dir = join(runs, ID);
  mkdirSync(join(dir, 'work', 'sources'), { recursive: true });
  const list = srcs.map((s, i) => {
    const id = `s${i + 1}`;
    if (s.status === 'unreachable') return { id, type: 'web', ref: s.ref, title: id, tier: s.tier ?? 'secondary', status: 'unreachable', file: null, sha256: null };
    writeFileSync(join(dir, 'work', 'sources', `${id}.txt`), s.text);
    return { id, type: s.type ?? 'web', ref: s.ref, title: id, tier: s.tier ?? 'secondary', status: 'saved', file: `work/sources/${id}.txt`, sha256: sha(s.text) };
  });
  writeFileSync(join(dir, 'sources.json'), JSON.stringify(list));
  if (claims) writeFileSync(join(dir, 'work', 'claims.json'), JSON.stringify(claims));
  if (extra.unknowns) writeFileSync(join(dir, 'work', 'unknowns.json'), JSON.stringify(extra.unknowns));
  if (extra.checks) writeFileSync(join(dir, 'checks.json'), JSON.stringify(extra.checks));
  if (extra.contract) writeFileSync(join(dir, 'contract.md'), extra.contract);
  return { runs, dir };
}
const fact = (id, sourceId, quote, more = {}) => ({ id, text: id, kind: 'fact', role: 'for', sources: [{ sourceId, quote }], ...more });

test('normalize lowercases and collapses spaces', () => {
  assert.equal(normalize('  A&nbsp;b  \n C '), 'a b c');
});

test('a fact whose quote is in the saved source passes', () => {
  const { dir } = build([{ ref: 'https://a.com/x', text: 'Reports are kept for 7 years.' }],
    [fact('c1', 's1', 'kept for 7 years')]);
  assert.deepEqual(checkClaim(dir, 'c1'), { ok: true, reasons: [] });
});

test('case and spacing differences pass, one changed word fails', () => {
  const { dir } = build([{ ref: 'https://a.com/x', text: 'Reports are kept\nfor   7 years.' }],
    [fact('c1', 's1', 'REPORTS ARE kept for 7  YEARS'), fact('c2', 's1', 'reports are held for 7 years')]);
  assert.equal(checkClaim(dir, 'c1').ok, true);
  const r = checkClaim(dir, 'c2');
  assert.equal(r.ok, false);
  assert.match(r.reasons[0], /quote/);
});

test('a source edited after saving fails', () => {
  const { dir } = build([{ ref: 'https://a.com/x', text: 'Reports are kept for 7 years.' }],
    [fact('c1', 's1', 'kept for 7 years')]);
  writeFileSync(join(dir, 'work', 'sources', 's1.txt'), 'Reports are kept for 7 years. edited');
  const r = checkClaim(dir, 'c1');
  assert.equal(r.ok, false);
  assert.match(r.reasons[0], /changed since it was saved/);
});

test('a claim citing an unreachable or missing source fails', () => {
  const { dir } = build([{ ref: 'https://a.com/x', status: 'unreachable' }],
    [fact('c1', 's1', 'x'), fact('c2', 's9', 'x')]);
  assert.match(checkClaim(dir, 'c1').reasons[0], /s1 is unreachable/);
  assert.match(checkClaim(dir, 'c2').reasons[0], /s9 is not in sources/);
});

test('a key claim with one primary source passes, one tertiary source fails, two web sources on one domain fail', () => {
  const t = 'Reports are kept for 7 years.';
  const { dir } = build([
    { ref: 'https://reg.gov/a', tier: 'primary', text: t },
    { ref: 'https://blog.com/a', tier: 'tertiary', text: t },
    { ref: 'https://www.blog.com/b', tier: 'secondary', text: t },
    { ref: 'https://other.com/b', tier: 'secondary', text: t },
  ], [
    fact('c1', 's1', 'kept for 7', { key: true }),
    fact('c2', 's2', 'kept for 7', { key: true }),
    { ...fact('c3', 's2', 'kept for 7', { key: true }), sources: [{ sourceId: 's2', quote: 'kept for 7' }, { sourceId: 's3', quote: 'kept for 7' }] },
    { ...fact('c4', 's2', 'kept for 7', { key: true }), sources: [{ sourceId: 's2', quote: 'kept for 7' }, { sourceId: 's4', quote: 'kept for 7' }] },
  ]);
  assert.equal(checkClaim(dir, 'c1').ok, true);
  assert.equal(checkClaim(dir, 'c2').ok, false);
  assert.equal(checkClaim(dir, 'c3').ok, false);
  assert.equal(checkClaim(dir, 'c4').ok, true);
});

test('an inference passes only when all basis claims pass; a cycle fails', () => {
  const { dir } = build([{ ref: 'https://a.com/x', text: 'Reports are kept for 7 years.' }], [
    fact('c1', 's1', 'kept for 7'), fact('c2', 's1', 'nope nope'),
    { id: 'i1', kind: 'inference', role: 'for', basis: ['c1'] },
    { id: 'i2', kind: 'inference', role: 'for', basis: ['c1', 'c2'] },
    { id: 'i3', kind: 'inference', role: 'for', basis: ['i4'] },
    { id: 'i4', kind: 'inference', role: 'for', basis: ['i3'] },
    { id: 'i5', kind: 'inference', role: 'for', basis: [] },
  ]);
  assert.equal(checkClaim(dir, 'i1').ok, true);
  assert.equal(checkClaim(dir, 'i2').ok, false);
  const cyc = checkClaim(dir, 'i3');
  assert.equal(cyc.ok, false);
  assert.match(cyc.reasons.join('\n'), /cycle/);
  assert.equal(checkClaim(dir, 'i5').ok, false);
});

test('a data claim is refused', () => {
  const { dir } = build([], [{ id: 'd1', kind: 'data', checkId: 'n1' }]);
  assert.deepEqual(checkClaim(dir, 'd1'), { ok: false, reasons: ['data claim d1 is checked by its recompute script'] });
});

test('done fails for a Decision with no evidence against, passes with an against unknown', () => {
  const claims = [fact('c1', 's1', 'x')];
  const checks = [{ id: 'k1', command: 'node harness/check-claim.mjs --run r --claim c1' }];
  const unk = { id: 'u1', topic: 't', searched: ['a'], matters: 'm', ask: { who: 'w', question: 'q' } };
  const a = build([], claims, { contract: 'Kind  Decision\n', checks, unknowns: [unk] });
  const r = checkDone(a.dir);
  assert.equal(r.ok, false);
  assert.match(r.reasons[0], /against/);
  const b = build([], claims, { contract: 'Kind  Decision\n', checks, unknowns: [{ ...unk, against: true }] });
  assert.deepEqual(checkDone(b.dir), { ok: true, reasons: [] });
  const c = build([], [fact('c1', 's1', 'x', { role: 'against' })], { contract: 'Kind  Decision\n', checks });
  assert.equal(checkDone(c.dir).ok, true);
  const d = build([], claims, { contract: 'Kind  Explain\n', checks });
  assert.equal(checkDone(d.dir).ok, true);
});

test('done fails when an unknown has no ask', () => {
  const { dir } = build([], [], { contract: 'Kind  Explain\n', checks: [],
    unknowns: [{ id: 'u1', topic: 't', searched: ['a'], matters: 'm', ask: { who: 'w' } }, { id: 'u2', searched: [], matters: 'm', ask: { who: 'w', question: 'q' } }] });
  const r = checkDone(dir);
  assert.equal(r.ok, false);
  assert.match(r.reasons.join('\n'), /u1 has no ask\.question/);
  assert.match(r.reasons.join('\n'), /u2 has no searched/);
});

test('done fails when a claim has no check entry', () => {
  const claims = [fact('c1', 's1', 'x'), fact('c10', 's1', 'x'), { id: 'd1', kind: 'data', checkId: 'n1' }];
  const { dir } = build([], claims, { contract: 'Kind  Explain\n',
    checks: [{ id: 'k10', command: 'node harness/check-claim.mjs --run r --claim c10' }] });
  const r = checkDone(dir).reasons.join('\n');
  assert.match(r, /claim c1 has no check/);
  assert.doesNotMatch(r, /claim c10 has no check/);
  assert.match(r, /data claim d1 has no check n1/);
});

test('CLI exits 0 on pass, 1 with one reason per line on fail or bad input', () => {
  const { runs } = build([{ ref: 'https://a.com/x', text: 'kept for 7 years' }], [fact('c1', 's1', 'kept for 7'), fact('c2', 's1', 'zzz')]);
  const run = (...a) => spawnSync(process.execPath, [CLI, '--run', ID, ...a], { encoding: 'utf8', env: { ...process.env, WORKFLOW_RUNS_DIR: runs } });
  assert.equal(run('--claim', 'c1').status, 0);
  const bad = run('--claim', 'c2');
  assert.equal(bad.status, 1);
  assert.equal(bad.stdout.trim().split('\n').length, 1);
  assert.equal(run('--claim', 'nope').status, 1);
  assert.equal(run('--done').status, 1); // the fixture has no checks.json
});

test('missing claims.json is a one-line failure, not a crash', () => {
  const { dir } = build([], null);
  assert.equal(checkClaim(dir, 'c1').ok, false);
  assert.match(checkClaim(dir, 'c1').reasons[0], /claims\.json/);
});

const dataFix = (command, checkId = 'n1') => build([], [
  { id: 'd1', kind: 'data', checkId }, { id: 'i1', kind: 'inference', role: 'for', basis: ['d1'] },
], { checks: command == null ? [] : [{ id: 'n1', command }] });

test('an inference resting on a data claim passes only when its recompute exits 0', () => {
  assert.equal(checkClaim(dataFix('node -e "process.exit(0)"').dir, 'i1').ok, true);
  assert.equal(checkClaim(dataFix('node -e "process.exit(1)"').dir, 'i1').ok, false);
  assert.match(checkClaim(dataFix(null).dir, 'i1').reasons.join('\n'), /no check n1/);
  assert.match(checkClaim(dataFix('az --version').dir, 'i1').reasons.join('\n'), /blocked/);
  assert.equal(checkClaim(dataFix('node -e "process.exit(0)"').dir, 'd1').ok, false);
});

test('done fails for a data claim with no checkId', () => {
  const { dir } = build([], [{ id: 'd1', kind: 'data' }], { contract: 'Kind  Explain\n', checks: [{ command: 'x' }] });
  assert.match(checkDone(dir).reasons.join('\n'), /data claim d1 has no checkId/);
});

test('a claim id with a dot matches only itself in checks.json', () => {
  const { dir } = build([], [fact('c1.2', 's1', 'x')], { contract: 'Kind  Explain\n',
    checks: [{ id: 'k', command: 'node harness/check-claim.mjs --run r --claim c1x2' }] });
  assert.match(checkDone(dir).reasons.join('\n'), /claim c1\.2 has no check/);
});

test('a key inference applies the two-source or one-primary rule to the facts it rests on', () => {
  const t = 'Reports are kept for 7 years.';
  const { dir } = build([
    { ref: 'https://blog.com/a', tier: 'tertiary', text: t },
    { ref: 'https://reg.gov/a', tier: 'primary', text: t },
  ], [
    fact('c1', 's1', 'kept for 7'), fact('c2', 's2', 'kept for 7'),
    { id: 'i1', kind: 'inference', role: 'for', key: true, basis: ['c1'] },
    { id: 'i2', kind: 'inference', role: 'for', key: true, basis: ['c2'] },
    { id: 'i3', kind: 'inference', role: 'for', key: true, basis: ['i4'] },
    { id: 'i4', kind: 'inference', role: 'for', basis: ['c1'] },
  ]);
  const r = checkClaim(dir, 'i1');
  assert.equal(r.ok, false);
  assert.match(r.reasons.join('\n'), /key claim c1 needs two independent sources/);
  assert.equal(checkClaim(dir, 'i2').ok, true);
  assert.equal(checkClaim(dir, 'i3').ok, false);
  assert.equal(checkClaim(dir, 'c1').ok, true);
});

test('done fails while a scratch file is left in work/ and passes once it is removed', () => {
  const checks = [{ id: 'c1', command: 'node harness/check-claim.mjs --run r --claim c1' }];
  const { dir } = build([], [fact('c1', 's1', 'x')], { contract: 'Kind  Explain\n', checks });
  const tmp = join(dir, 'work', 'tmp-q1-1.txt');
  writeFileSync(tmp, 'unmasked');
  assert.deepEqual(checkDone(dir), { ok: false, reasons: ['scratch file work/tmp-q1-1.txt was left in the run folder'] });
  unlinkSync(tmp);
  assert.deepEqual(checkDone(dir), { ok: true, reasons: [] });
});
