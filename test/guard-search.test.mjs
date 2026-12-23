import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isLeaky } from '../harness/guard-search.mjs';

const script = new URL('../harness/guard-search.mjs', import.meta.url).pathname;
const hook = (query) => spawnSync(process.execPath, [script], {
  input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'WebSearch', tool_input: { query } }),
  encoding: 'utf8',
});

test('blocks an email, a phone with +91, a 6-digit number, a mixed code like e91d78d7, and a listed internal term', () => {
  assert.ok(isLeaky('who is asha@example.com', []));
  assert.ok(isLeaky('call +91 98765 43210 support', []));
  assert.ok(isLeaky('call 098-7654-3210', []));
  assert.ok(isLeaky('invoice 482913 status', []));
  assert.ok(isLeaky('customer e91d78d7 consent', []));
  assert.ok(isLeaky('how does Project Falcon work', ['project falcon']));
  assert.equal(isLeaky('falconry basics', ['falcon']), null);
});

test('allows "CRIF API rate limits 2026" and "Account Aggregator consent flow"', () => {
  assert.equal(isLeaky('CRIF API rate limits 2026', []), null);
  assert.equal(isLeaky('Account Aggregator consent flow', []), null);
});

test('the hook exits 2 with the message and 0 for a general query', () => {
  const bad = hook('asha@example.com');
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /^Blocked: web searches use general terms only\. Remove .+ and search again\./);
  assert.equal(hook('Account Aggregator consent flow').status, 0);
});

const run = (input, path = script) => spawnSync(process.execPath, [path], { input, encoding: 'utf8' });
const withQuery = (query) => JSON.stringify({ tool_input: { query } });

test('blocks a code behind an underscore', () => {
  assert.ok(isLeaky('user_e91d78d7 consent', []));
});

test('the hook still blocks when run through a symlinked path', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gs-'));
  const link = join(dir, 'guard-search.mjs');
  symlinkSync(script, link);
  assert.equal(run(withQuery('asha@example.com'), link).status, 2);
  rmSync(dir, { recursive: true });
});

test('the hook blocks an unreadable request: bad JSON, no query, a non-string query', () => {
  for (const input of ['not json', '{}', withQuery(42)]) {
    const r = run(input);
    assert.equal(r.status, 2, input);
    assert.equal(r.stderr.trim(), 'Blocked: could not read the search request.');
  }
});

test('an unreadable terms file blocks; a missing one means no terms; a listed term blocks', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gst-'));
  const at = (path, query) => spawnSync(process.execPath, [script], {
    input: withQuery(query), encoding: 'utf8', env: { ...process.env, WORKFLOW_INTERNAL_TERMS: path },
  });
  try {
    assert.equal(at(join(dir, 'missing.txt'), 'Account Aggregator consent flow').status, 0);
    const file = join(dir, 'terms.txt');
    writeFileSync(file, '# comment\n\nProject Falcon\n');
    assert.equal(at(file, 'Account Aggregator consent flow').status, 0);
    assert.equal(at(file, 'about project falcon').status, 2);
    const r = at(dir, 'Account Aggregator consent flow'); // a directory: reading fails with EISDIR
    assert.equal(r.status, 2);
    assert.equal(r.stderr.trim(), 'Blocked: could not read config/internal-terms.txt.');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
