import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  loadConfig, isPlaceholder, requireConfigured, runDir, checkPlaceholders, tablePlaceholders,
} from '../harness/lib/config.mjs';

// The unconfigured template. Tests use it so they pass however the real config is filled in.
const UNCONFIGURED = new URL('./fixtures/workflow.config.unconfigured.json', import.meta.url).pathname;

const fake = (name) => '<<' + name + '>>';

test('isPlaceholder detects marker strings and arrays that hold one', () => {
  assert.equal(isPlaceholder(fake('AZURE_ORG_URL')), true);
  assert.equal(isPlaceholder(`npm test ${fake('BASELINE_CHECK_COMMAND')}`), true);
  assert.equal(isPlaceholder([fake('BIGQUERY_DATASET')]), true);
  assert.equal(isPlaceholder('https://dev.azure.com/contoso'), false);
  assert.equal(isPlaceholder(['analytics']), false);
  assert.equal(isPlaceholder('<<lower>>'), false);
  assert.equal(isPlaceholder(78), false);
  assert.equal(isPlaceholder(undefined), false);
});

test('requireConfigured throws the exact "is not configured" message', () => {
  const config = loadConfig(UNCONFIGURED);
  assert.throws(() => requireConfigured('azure.organizationUrl', config), {
    message: `${fake('AZURE_ORG_URL')} is not configured. Set it in config/workflow.config.json.`,
  });
  assert.throws(() => requireConfigured('data.bigquery.datasets', config), {
    message: `${fake('BIGQUERY_DATASET')} is not configured. Set it in config/workflow.config.json.`,
  });
});

test('requireConfigured returns configured values and reports missing keys', () => {
  const config = { azure: { project: 'Web Platform' } };
  assert.equal(requireConfigured('azure.project', config), 'Web Platform');
  assert.throws(() => requireConfigured('azure.organizationUrl', config), /azure.organizationUrl is missing/);
});

test('every configurable value in the unconfigured template is a placeholder or a fixed default', () => {
  const c = loadConfig(UNCONFIGURED);
  assert.equal(c.azure.mode, 'dry-run');
  assert.equal(c.azure.target, 'child-task');
  assert.equal(c.azure.childTaskTitle, 'Claude: {lane} for #{workItem}');
  assert.equal(c.azure.tag, 'claude-assisted');
  assert.equal(c.azure.patEnvVar, undefined);
  for (const v of [c.azure.organizationUrl, c.azure.project, c.data.bigquery.project, c.data.bigquery.datasets,
    c.data.bigquery.maxBytesBilled, c.data.postgres.urlEnvVar, c.checks.required[0].command,
    c.triage.small, c.triage.medium, c.triage.large]) {
    assert.equal(isPlaceholder(v), true, `${v} should be a placeholder`);
  }
  assert.equal(c.terminal.maxColumns, 78);
  assert.equal(c.time.roundUpToMinutes, 1);
  assert.deepEqual(c.azure.taskFields, {});
});

test('the real config keeps the same keys as the template', () => {
  const paths = (o, p = '') => Object.entries(o).flatMap(([k, v]) =>
    v && typeof v === 'object' && !Array.isArray(v) && k !== 'taskFields' ? paths(v, `${p}${k}.`) : [`${p}${k}`]);
  assert.deepEqual(paths(loadConfig()).sort(), paths(loadConfig(UNCONFIGURED)).sort());
});

test('runDir rejects ids that are not run ids', () => {
  assert.throws(() => runDir('../../etc'), /is not valid/);
  assert.match(runDir('20261205-101500-4182'), /20261205-101500-4182$/);
});

test('check-config: the repository placeholders match the README table', () => {
  const { missing, unused, table } = checkPlaceholders();
  assert.deepEqual(missing, []);
  assert.deepEqual(unused, []);
  assert.ok(table.size > 0);
});

test('check-config reports a placeholder missing from the table, and the reverse', () => {
  const root = mkdtempSync(join(tmpdir(), 'cw-config-'));
  writeFileSync(join(root, 'README.md'), `| \`${fake('LISTED_ONLY')}\` | x | y | z |\n`);
  writeFileSync(join(root, 'a.md'), `value ${fake('USED_ONLY')}\n`);
  const { missing, unused } = checkPlaceholders(root);
  assert.deepEqual(missing, [fake('USED_ONLY')]);
  assert.deepEqual(unused, [fake('LISTED_ONLY')]);
  assert.deepEqual([...tablePlaceholders(`| ${fake('A_B')} | f | m | e |`)], [fake('A_B')]);
});
