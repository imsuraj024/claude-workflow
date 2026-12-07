import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { render, assess } from '../harness/render-review.mjs';
import { useColor, needsHeading } from '../harness/lib/terminal.mjs';

const fixtures = new URL('./fixtures/review/', import.meta.url).pathname;
const load = (name) => JSON.parse(readFileSync(join(fixtures, name), 'utf8'));
const evidence = load('evidence.json');
const passing = load('evidence-pass.json');
const dry = load('azure-log-dry.json');
const ID = '20261205-101500-4182';
const ANSI = /\x1b\[/;

test('zero items: "Nothing needs you" and no numbered list', () => {
  const out = render({ runId: ID, findings: load('findings-0.json'), evidence: passing, log: dry });
  assert.equal(out, [
    'Weekly active users by plan, last 12 weeks',
    '',
    'Nothing needs you',
    '',
    '1 of 1 number was recomputed from scratch and confirmed.',
    '',
    'Would log  14 min to #4182 as Claude (dry run).',
    `Packet  runs/${ID}/packet.md`,
    '',
  ].join('\n'));
});

test('one item: "One thing needs you"', () => {
  const out = render({ runId: ID, findings: load('findings-1.json'), evidence: passing, log: dry });
  assert.match(out, /\nOne thing needs you\n\n  1  The week of Oct 6 comes from a partial export and was not rechecked\.\n\n/);
});

test('two items, one added automatically because its check failed', () => {
  const out = render({ runId: ID, findings: load('findings-2.json'), evidence, log: load('azure-log-apply.json') });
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
    'Logged  14 min to #4182 as Claude. Your own time is yours to add.',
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
  const plain = render({ runId: ID, findings, evidence, log: dry, color: useColor({ isTTY: true }, { NO_COLOR: '1' }) });
  assert.doesNotMatch(plain, ANSI);
  const colored = render({ runId: ID, findings, evidence, log: dry, color: true });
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
  assert.match(r.stdout, /^Would log {2}14 min to #4182 as Claude \(dry run\)\.$/m);
});
