import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { isBlocked, MESSAGE } from '../harness/guard-sql.mjs';

const script = new URL('../harness/guard-sql.mjs', import.meta.url).pathname;

function hook(command) {
  const input = JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } });
  return spawnSync(process.execPath, [script], { input, encoding: 'utf8' });
}

test('allows read-only commands', () => {
  for (const command of [
    "psql $X -c 'SELECT 1'",
    "bq query --use_legacy_sql=false 'SELECT 1'",
    'ls',
  ]) {
    const r = hook(command);
    assert.equal(r.status, 0, command);
    assert.equal(r.stderr, '');
  }
});

test('blocks writes with exit 2 and the message on stderr', () => {
  for (const command of [
    "psql $X -c 'DELETE FROM users'",
    "psql $X -c 'UPDATE users SET name = 1'",
    "mysql -e 'drop table t'",
    'bq rm -f -t analytics.events',
    "bq query --use_legacy_sql=false 'INSERT INTO t VALUES (1)'",
  ]) {
    const r = hook(command);
    assert.equal(r.status, 2, command);
    assert.equal(r.stderr.trim(), MESSAGE);
    assert.equal(MESSAGE, 'Blocked: this workflow reads data only. Use SELECT.');
  }
});

test('write words are whole words and case-insensitive', () => {
  assert.equal(isBlocked("psql -c 'select updated_at, created_by from t'"), false);
  assert.equal(isBlocked("psql -c 'Truncate t'"), true);
  assert.equal(isBlocked("sqlcmd -Q 'EXEC sp_x' -Q 'execute sp_y'"), true);
  assert.equal(isBlocked('pg_dump --clean --create db'), true);
  assert.equal(isBlocked("bq query 'SELECT EXTRACT(YEAR FROM ts) FROM t'"), false);
});

test('"--" is not stripped, so SQL after a flag or comment marker is still seen', () => {
  assert.equal(isBlocked("psql --no-psqlrc -c 'SELECT 1 -- note\nDROP TABLE t'"), true);
  assert.equal(isBlocked("psql -c 'SELECT 1' -- ; psql -c 'delete from t'"), true);
});

test('bq subcommands are found after global flags and in compound commands', () => {
  assert.equal(isBlocked('bq --project_id=p rm -t ds.t'), true);
  assert.equal(isBlocked('bq --project_id p mk ds'), true);
  assert.equal(isBlocked('bq ls && bq cp a b'), true);
  assert.equal(isBlocked('bq load ds.t gs://b/f.csv'), true);
  assert.equal(isBlocked('bq extract ds.t gs://b/f.csv'), true);
  assert.equal(isBlocked('bq show ds.t'), false);
  assert.equal(isBlocked('bq ls --project_id=p'), false);
});

test('commands without a database tool pass, even with SQL words', () => {
  assert.equal(isBlocked('git branch --delete old'), false);
  assert.equal(isBlocked('npm run create'), false);
  assert.equal(isBlocked(undefined), false);
});

test('hook input without a database command exits 0', () => {
  const r = spawnSync(process.execPath, [script], { input: 'not json', encoding: 'utf8' });
  assert.equal(r.status, 0);
});
