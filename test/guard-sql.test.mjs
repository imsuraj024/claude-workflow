import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isBlocked, MESSAGE } from '../harness/guard-sql.mjs';

const script = new URL('../harness/guard-sql.mjs', import.meta.url).pathname;

function hook(command) {
  const input = JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } });
  return spawnSync(process.execPath, [script], { input, encoding: 'utf8' });
}

// The three allowed shapes, without the SQL.
const P = `PGOPTIONS='-c default_transaction_read_only=on' psql "$PG_READONLY_URL" --no-psqlrc -v ON_ERROR_STOP=1 --csv -c`;
const Q = 'bq query --project_id=p --use_legacy_sql=false --maximum_bytes_billed=1000 --format=csv --max_rows=10';
const OUT = ' > runs/20261205-101500-4182/work/01.csv';

const SHAPES = [
  `${P} 'SELECT a FROM t WHERE b < 5'`,
  `${P} 'with x as (select 1) select * from x'`,
  `${P} 'SELECT a FROM t;'`,
  `${Q} 'SELECT a FROM \`p.ds.t\` WHERE b < 5'`,
  `${Q} 'SELECT 1'`,
  'bq show ds.t',
  'bq --project_id=p ls ds',
  'bq --project_id=p --format=json head --n=5 ds.t',
  'bq ls --max_results=5 ds',
];

test('the three read-only shapes pass, with and without a redirect into runs/', () => {
  for (const command of SHAPES) {
    assert.equal(isBlocked(command), false, command);
    assert.equal(isBlocked(command + OUT), false, command + OUT);
  }
});

test('the documented commands in the contract pass', () => {
  assert.equal(isBlocked(`${P} 'SELECT a FROM t WHERE b < 5'`), false);
  assert.equal(isBlocked(`${Q} 'SELECT a FROM \`p.ds.t\` WHERE b < 5'`), false);
  assert.equal(isBlocked('bq show ds.t'), false);
});

test('bq ls with the project flag after the subcommand is blocked; the flag goes first', () => {
  assert.equal(isBlocked('bq ls --project_id=p'), true);
  assert.equal(isBlocked('bq --project_id=p ls ds'), false);
});

test('the redirect may only go under runs/, with no ".."', () => {
  assert.equal(isBlocked(`${P} 'SELECT 1' > /tmp/x`), true);
  assert.equal(isBlocked(`${P} 'SELECT 1' > runs/../x`), true);
  assert.equal(isBlocked(`${P} 'SELECT 1' | psql`), true);
});

test('one statement only; a trailing semicolon is fine', () => {
  assert.equal(isBlocked(`${P} 'SELECT 1; SELECT 2'`), true);
  assert.equal(isBlocked(`${P} 'SELECT 1;'`), false);
});

test('other commands pass untouched, but searching for a tool name is blocked', () => {
  for (const command of ['ls', 'npm test', 'git diff', 'git branch --delete old', 'npm run create']) {
    assert.equal(isBlocked(command), false, command);
  }
  assert.equal(isBlocked('grep -n psql x'), true);
  assert.equal(isBlocked(undefined), false);
});

test('allowed through the hook: exit 0 and no output; blocked: exit 2 and the message', () => {
  const ok = hook(`${P} 'SELECT 1'`);
  assert.equal(ok.status, 0);
  assert.equal(ok.stderr, '');
  for (const command of [`psql $X -c 'DELETE FROM users'`, "mysql -e 'drop table t'", 'bq rm -f -t analytics.events', `psql "$X" -c 'SELECT 1'`]) {
    const r = hook(command);
    assert.equal(r.status, 2, command);
    assert.equal(r.stderr.trim(), MESSAGE);
  }
  assert.equal(MESSAGE, 'Blocked: database commands must match the read-only shapes in '
    + '.claude/agents/data-fetcher.md. To search for these words, use the Grep tool.');
});

test('the SQL inside the shape: whole write words only, SELECT or WITH first', () => {
  assert.equal(isBlocked(`${P} 'select updated_at, created_by from t'`), false);
  assert.equal(isBlocked(`${Q} 'SELECT EXTRACT(YEAR FROM ts) FROM t'`), false);
  assert.equal(isBlocked(`${P} 'select a into t2 from t'`), true);
  assert.equal(isBlocked(`${P} 'SELECT 1 INTO t'`), true);
  assert.equal(isBlocked(`${P} 'Truncate t'`), true);
  assert.equal(isBlocked(`${P} 'update t set a=1'`), true);
  assert.equal(isBlocked(`${P} 'DELETE FROM t'`), true);
  assert.equal(isBlocked(`${Q} 'EXPORT DATA OPTIONS(uri="gs://x/*") AS SELECT 1'`), true);
  assert.equal(isBlocked(`${P} 'SELECT 1 -- note\nDROP TABLE t'`), true);
  assert.equal(isBlocked(`${P} 'show tables'`), true);
});

test('bq subcommands: only ls, show and head are allowed', () => {
  assert.equal(isBlocked('bq --project_id=p rm -t ds.t'), true);
  assert.equal(isBlocked('bq --project_id p mk ds'), true);
  assert.equal(isBlocked('bq ls ds && bq cp a b'), true);
  assert.equal(isBlocked('bq load ds.t gs://b/f.csv'), true);
  assert.equal(isBlocked('bq extract ds.t gs://b/f.csv'), true);
  assert.equal(isBlocked('bq show ds.t'), false);
  assert.equal(isBlocked('bq head ds.t'), false);
});

test('every bypass string from the reviews is blocked', () => {
  const blocked = [
    `psql "$URL" -c 'SELECT 1; INS''ERT INTO t VALUES (1)'`, `ps''ql "$URL" -c 'DROP TABLE t'`,
    `bq query 'DEL''ETE FROM ds.t WHERE true'`, `bq query -destination_table=ds.t 'SELECT 1'`,
    `bq --flagfile=/tmp/f query 'SELECT 1'`, `bq query 'EXPORT DATA OPTIONS(uri="gs://x/*") AS SELECT 1'`,
    `psql "$URL" -Xf /tmp/w.sql`, `psql "$URL" --fil=/tmp/w.sql`, `psql -c '\\i /tmp/w.sql'`,
    `sqlcmd -S s -i w.sql`, `mysql -e 'source w.sql'`, `bq --apilog head rm --force -t ds.t`, `bq "r"m --force -t ds.t`,
    `bq add-iam-policy-binding --member=user:a@b.c --role=roles/bigquery.admin ds.t`, `pg_restore -d "$URL" x.dump`,
    `psql "$PG" -c"$Q"`, `psql "$PG" -c$Q`, `psql "$PG" -c "$Q"`, `psql -c "$(cat x)"`,
    `PGOPTIONS='-c default_transaction_read_only=on' psql "$PG_READONLY_URL" --no-psqlrc -v ON_ERROR_STOP=1 --csv -c 'DELETE FROM t'`,
    `${P} 'SELECT 1; SELECT 2'`, `${P} 'SELECT 1' > runs/../x`, `${P} 'SELECT 1' > /tmp/x`, `${P} 'SELECT 1' | psql`,
    `${P} 'SELECT 1 INTO t'`, `${P} 'update t set a=1'`,
    'grep -n psql x', `psql -c 'DROP TABLE t'`, `psql service=eos_uat_rw -c 'INSERT INTO t VALUES (1)'`,
    `psql "service=eos_uat_rw" -c 'UPDATE t SET a=1'`, `bq query --destination_table=a.b 'select 1'`,
  ];
  assert.equal(blocked.length, 31);
  for (const command of blocked) assert.equal(isBlocked(command), true, command);
});

test('a tool name hidden by $, braces or an assignment is still found; echo $HOME passes', () => {
  assert.equal(isBlocked(`$'psql' "$PG" -c 'DELETE FROM t'`), true);
  assert.equal(isBlocked(`{psql,} "$PG" -c 'DELETE FROM t'`), true);
  assert.equal(isBlocked(`x=psql; $x "$PG" -c 'DELETE FROM t'`), true);
  assert.equal(isBlocked('echo $HOME'), false);
});

test('the redirect needs a run id and a work/<file>.csv path', () => {
  for (const out of ['runs/x/evidence.json', 'runs/20261205-101500-4182/evidence.json', 'runs/20261205-101500-4182/work/../x.csv']) {
    assert.equal(isBlocked(`${P} 'SELECT 1' > ${out}`), true, out);
  }
  assert.equal(isBlocked(`${P} 'SELECT 1' > runs/20261205-101500-4182/work/01.csv`), false);
});

test('bq flags may not follow the subcommand, and extra write functions are blocked', () => {
  assert.equal(isBlocked('bq show --apilog'), true);
  assert.equal(isBlocked('bq ls -x'), true);
  for (const sql of ['SELECT setval(1,2)', 'SELECT dblink(1)', 'SELECT set_config(1,2,3)']) {
    assert.equal(isBlocked(`${P} '${sql}'`), true, sql);
  }
});

// Fails today: the write word is "dblink" with \b, so dblink_exec, dblink_connect and the rest pass. See bug report.
test('the dblink_* functions are blocked', () => {
  for (const sql of ['SELECT dblink_exec(1)', "SELECT dblink_connect(1)"]) {
    assert.equal(isBlocked(`${P} '${sql}'`), true, sql);
  }
});

test('the old UAT exception is gone', () => {
  assert.equal(isBlocked(`psql 'service=eos_uat_rw' -c 'UPDATE t SET a=1 WHERE id=1'`), true);
  assert.equal(isBlocked(`psql 'service=eos_uat_rw' -c 'select 1' && psql "$X" -c 'UPDATE t SET a=1'`), true);
});

test('hook input that is not JSON exits 0', () => {
  const r = spawnSync(process.execPath, [script], { input: 'not json', encoding: 'utf8' });
  assert.equal(r.status, 0);
});

test('the hook still blocks when run through a symlinked path', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gsql-'));
  const link = join(dir, 'guard-sql.mjs');
  symlinkSync(script, link);
  const input = JSON.stringify({ tool_input: { command: 'ps' + 'ql -c "delete from t"' } });
  assert.equal(spawnSync(process.execPath, [link], { input, encoding: 'utf8' }).status, 2);
  rmSync(dir, { recursive: true });
});
