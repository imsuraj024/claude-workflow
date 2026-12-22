import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { render, assess, readVerdicts, loggedLine } from '../harness/render-review.mjs';
import { useColor, needsHeading } from '../harness/lib/terminal.mjs';

const fixtures = new URL('./fixtures/review/', import.meta.url).pathname;
const load = (name) => JSON.parse(readFileSync(join(fixtures, name), 'utf8'));
const evidence = load('evidence.json');
const passing = load('evidence-pass.json');
const dry = load('azure-log-dry.json');
const ID = '20261205-101500-4182';
const ok = new Map([['q1-total', 'confirmed'], ['q2-team', 'confirmed']]);
const ANSI = /\x1b\[/;

test('zero items: "Nothing needs you" and no numbered list', () => {
  const out = render({ runId: ID, findings: load('findings-0.json'), evidence: passing, log: dry, verdicts: ok });
  assert.equal(out, [
    'Weekly active users by plan, last 12 weeks',
    '',
    'Nothing needs you',
    '',
    '1 of 1 number was recomputed from scratch and confirmed.',
    '',
    'Would log  14 min on the child Task of #4182 (dry run).',
    `Packet  runs/${ID}/packet.md`,
    '',
  ].join('\n'));
});

test('one item: "One thing needs you"', () => {
  const out = render({ runId: ID, findings: load('findings-1.json'), evidence: passing, log: dry, verdicts: ok });
  assert.match(out, /\nOne thing needs you\n\n  1  The week of Oct 6 comes from a partial export and was not rechecked\.\n\n/);
});

test('two items, one added automatically because its check failed', () => {
  const out = render({ runId: ID, findings: load('findings-2.json'), evidence, log: load('azure-log-apply.json'), verdicts: ok });
  assert.equal(out, [
    'Weekly active users by plan, last 12 weeks',
    '',
    'Two things need you',
    '',
    '  1  The Team plan loses 14% of its rows after joining accounts.',
    '     accounts has duplicate ids for 31 plans. Query 03 needs your decision.',
    '  2  Team plan share was not confirmed: check q2-team failed.',
    '',
    '1 of 2 numbers were recomputed from scratch and confirmed.',
    '',
    'Logged  14 min on Task #9001 under #4182.',
    `Packet  runs/${ID}/packet.md`,
    '',
  ].join('\n'));
});

test('missing and not configured checks are listed automatically, never confirmed', () => {
  const findings = { title: 't', numbers: [
    { label: 'A', value: 1, checkId: 'nope' },
    { label: 'B', value: 2, checkId: 'base' },
  ], needsYou: [] };
  const r = assess(findings, [{ id: 'base', status: 'not configured' }]);
  assert.equal(r.confirmed, 0);
  assert.deepEqual(r.needsYou.map((n) => n.summary), [
    'A was not confirmed: check nope is missing.',
    'B was not confirmed: check base is not configured.',
  ]);
});

const one = { title: 't', numbers: [{ label: 'A', value: 1, checkId: 'q1-total' }], needsYou: [] };
const pass1 = [{ id: 'q1-total', exitCode: 0 }];
const why = (v) => assess(one, pass1, v).needsYou.map((n) => n.summary);

test('a passing check counts only with a confirmed verdict', () => {
  assert.equal(assess(one, pass1, new Map([['q1-total', 'confirmed']])).confirmed, 1);
  assert.equal(assess(one, pass1, new Map([['q1-total', 'wrong']])).confirmed, 0);
});

test('not-independent puts the number under need you with the reason', () => {
  assert.deepEqual(why(new Map([['q1-total', 'not-independent']])),
    ['A was not confirmed: the checker marked check q1-total not-independent.']);
});

test('no verdict puts the number under need you', () => {
  assert.deepEqual(why(), ['A was not confirmed: no checker verdict for check q1-total.']);
});

test('a failed check keeps its own reason over the verdict', () => {
  const r = assess(one, [{ id: 'q1-total', exitCode: 1 }], new Map([['q1-total', 'confirmed']]));
  assert.deepEqual(r.needsYou.map((n) => n.summary), ['A was not confirmed: check q1-total failed.']);
});

test('a verdict line with other case or extra words does not count', () => {
  const v = readVerdicts('Verdict q1-total Confirmed\nverdict q1-total confirmed (see note)\n verdict q1-total confirmed\n');
  assert.equal(v.size, 0);
  assert.equal(readVerdicts('verdict q1-total confirmed\r\nverdict q2 wrong\n').get('q1-total'), 'confirmed');
});

test('conflicting verdict lines for one check: a non-confirmed line always wins', () => {
  for (const text of ['verdict q1-total confirmed\nverdict q1-total not-independent\n',
                      'verdict q1-total not-independent\nverdict q1-total confirmed\n']) {
    const v = readVerdicts(text);
    assert.equal(v.get('q1-total'), 'not-independent');
    assert.equal(assess(one, pass1, v).confirmed, 0);
  }
  assert.equal(readVerdicts('verdict a wrong\nverdict a unverifiable\n').get('a'), 'wrong');
});

test('heading wording: spelled out to nine, digits from ten', () => {
  assert.equal(needsHeading(0), 'Nothing needs you');
  assert.equal(needsHeading(1), 'One thing needs you');
  assert.equal(needsHeading(2), 'Two things need you');
  assert.equal(needsHeading(9), 'Nine things need you');
  assert.equal(needsHeading(10), '10 things need you');
});

test('no line exceeds 78 columns, or 60 with --width 60, and wrapping keeps the indent', () => {
  const long = 'The weekly active user count for the Enterprise plan drops sharply in the week of Oct 6 ' +
    'because the export for that week was partial and the accounts table was refreshed twice.';
  const needsYou = Array.from({ length: 11 }, (_, i) => ({ summary: `${i} ${long}`, detail: long }));
  const findings = { title: `A very long title that keeps going ${long}`, numbers: [], needsYou };
  for (const width of [78, 60]) {
    const out = render({ runId: ID, findings, evidence: [], log: dry, width });
    for (const line of out.split('\n')) assert.ok(line.length <= width, `${line.length} > ${width}: ${line}`);
    assert.match(out, /\n11 things need you\n/);
    assert.match(out, /\n {3}1 {2}0 The weekly/);
    assert.match(out, /\n {6}\S/);
  }
});

test('no ANSI codes when NO_COLOR is set; color only on a terminal', () => {
  const findings = load('findings-2.json');
  assert.equal(useColor({ isTTY: true }, { NO_COLOR: '1' }), false);
  assert.equal(useColor({ isTTY: false }, {}), false);
  assert.equal(useColor({ isTTY: true }, {}), true);
  const plain = render({ runId: ID, findings, evidence, log: dry, verdicts: ok, color: useColor({ isTTY: true }, { NO_COLOR: '1' }) });
  assert.doesNotMatch(plain, ANSI);
  const colored = render({ runId: ID, findings, evidence, log: dry, verdicts: ok, color: true });
  const ansiLines = colored.split('\n').filter((l) => ANSI.test(l));
  assert.deepEqual(ansiLines, ['\x1b[1;34mTwo things need you\x1b[0m']);
});

test('the CLI prints the screen, saves review.txt and uses no ANSI with NO_COLOR', () => {
  const runs = mkdtempSync(join(tmpdir(), 'cw-review-'));
  mkdirSync(join(runs, ID));
  copyFileSync(join(fixtures, 'findings-2.json'), join(runs, ID, 'findings.json'));
  copyFileSync(join(fixtures, 'evidence.json'), join(runs, ID, 'evidence.json'));
  writeFileSync(join(runs, ID, 'azure-log.json'), JSON.stringify(dry));
  const r = spawnSync(process.execPath, [new URL('../harness/render-review.mjs', import.meta.url).pathname,
    '--run', ID, '--width', '60'], { encoding: 'utf8', env: { ...process.env, WORKFLOW_RUNS_DIR: runs, NO_COLOR: '1' } });
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout, ANSI);
  assert.equal(readFileSync(join(runs, ID, 'review.txt'), 'utf8'), r.stdout);
  assert.match(r.stdout, /^Would log {2}14 min on the child Task of #4182 \(dry run\)\.$/m);
});

test('a check no number cites still shows a non-confirmed verdict; a check problem wins', () => {
  const v = new Map([['q1', 'confirmed'], ['q2', 'not-independent']]);
  const cites1 = { title: 't', numbers: [{ label: 'A', value: 1, checkId: 'q1' }], needsYou: [] };
  const r = assess(cites1, [{ id: 'q1', exitCode: 0 }, { id: 'q2', exitCode: 0 }], v);
  assert.equal(r.confirmed, 1);
  assert.deepEqual(r.needsYou.map((n) => n.summary), ['Check q2 was not confirmed: the checker marked it not-independent.']);
  const failed = assess(cites1, [{ id: 'q1', exitCode: 0 }, { id: 'q2', exitCode: 1 }], v);
  assert.deepEqual(failed.needsYou.map((n) => n.summary), ['Check q2 failed.']);
  const none = assess(cites1, [{ id: 'q1', exitCode: 0 }, { id: 'q2', exitCode: 0 }], new Map([['q1', 'confirmed']]));
  assert.deepEqual(none.needsYou, []);
});

test('an azure-log.json holding only an error shows Not logged with that error', () => {
  const error = `Pause open since 2026-12-05T10:02:00.000Z. Continue the run with /task continue ${ID}.`;
  assert.equal(loggedLine({ runId: ID, workItem: 4182, taskId: null, error }), `Not logged  ${error}`);
});
