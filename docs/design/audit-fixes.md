# Audit fixes 1-9

Task audit-fix, 2026-12-13. Source: the repo audit of the same day. The user
approved all nine fixes and chose to delete the UAT exception. No Azure work
item (user). Nothing is committed or pushed.

## Fixes

1. Guard: delete the UAT exception. In harness/guard-sql.mjs remove
   UAT_RW_WRITE, onlyUatRw and the `if (onlyUatRw(...))` line. The guard goes
   back to blocking every write word for every database command.

2. Guard: a bq query that writes its result is blocked. A command with a
   database tool and `--destination_table` or `--append_table` is blocked.

3. Guard: SQL the guard cannot read is blocked. When a database tool is in the
   command, block it if, outside quoted strings, it has `-f` (case-sensitive),
   `--file`, `<` (redirect, heredoc, here-string) or a pipe into a database
   tool; or if, outside single-quoted strings, it has `$(` or a backtick; or if
   `-c`/`--command` is followed by a variable (`-c "$Q"`, `-c $Q`,
   `--command=$Q`). `<` and backticks inside single-quoted SQL stay allowed
   (comparisons; BigQuery table names). These documented commands must still
   pass:
   - `PGOPTIONS='-c default_transaction_read_only=on' psql "$PG_READONLY_URL" --no-psqlrc -v ON_ERROR_STOP=1 --csv -c 'SELECT a FROM t WHERE b < 5'`
   - `bq query --project_id=p --use_legacy_sql=false --maximum_bytes_billed=1000 --format=csv --max_rows=10 'SELECT a FROM \`p.ds.t\` WHERE b < 5'`
   - `bq show ds.t`, `bq ls --project_id=p`

4. Checks: duplicate ids are rejected. collectChecks in harness/run-check.mjs
   throws `checks.json has duplicate id <id>. Give each check its own id.`
   when any id repeats across required checks and checks.json. runChecks has
   already cleared evidence.json, so the review lists every number as
   missing. Delete the duplicate loop in gateOpen.

5. Settings: restore the deny rules for `az boards`, `az rest` and
   `az devops` (with and without arguments) in .claude/settings.json, as in
   commit 585465a.

6. Logged time: the harness stamps finishedAt. In harness/azure-log.mjs,
   when run.json has finishedAt null, set it to the current time in ISO 8601,
   save run.json, then measure. A set value is never changed. Remove the
   finishedAt sentence from step 8 of .claude/commands/task.md, and say in
   README "How a run works" step 5 that azure-log sets finishedAt.

7. Azure: a failed parent link never leads to a second task. In apply mode,
   if the previous runs/<id>/azure-log.json has a taskId, read that task
   (show) along with the search results, so a task created but not linked is
   found by its marker. A found task whose System.Parent is not the work item
   gets the link step. If reading the previous task fails (deleted), fall
   back to the search alone. Hours are never added twice.

8. Company values out of tracked files: in .claude/agents/writer.md, "UTC or
   IST" becomes "the time zone". Fix 1 removes `eos_uat_rw`. The architect
   adds one line to docs/design/bench.md section 1: templates/brief.md and
   .claude/agents/writer.md were changed by task bench-0, outside this plan.

9. Delete the re-export on harness/azure-log.mjs line 13. Tests import
   measure, reduceRemaining, buildAzCommands, taskFieldArgs, CW and RW from
   harness/lib/azure.mjs.

## Ownership

- backend-dev: harness/guard-sql.mjs, harness/run-check.mjs,
  harness/azure-log.mjs, .claude/settings.json, .claude/commands/task.md,
  .claude/agents/writer.md, README.md.
- qa-engineer: test/*.mjs only.
- solution-architect: docs/design/bench.md (one line), review.

## Acceptance

- npm test passes with 0 failures; npm run check-config passes.
- New tests: each guard case in fixes 2 and 3 blocked, the documented
  commands allowed, the old UAT commands blocked; duplicate ids fail
  run-check with the message and an empty evidence.json; azure-log stamps a
  null finishedAt and keeps a set one; a link failure then rerun creates one
  task, links it, and adds hours once.
- No new dependencies. No change to docs/design.md.

## Rework 1 (2026-12-13)

Reviews: architect CHANGES REQUIRED (`-c"$Q"` passes), security PASS WITH
NOTES (more blocklist bypasses: quote-split words, single-dash flags,
EXPORT/LOAD DATA, bundled `-Xf`, `\i`, bq IAM; run-check runs `az`/`git`;
taskId lost after a dry run). The user chose an allowlist guard and stated
the bq identity is read-only. This replaces fixes 2 and 3.

R1. Guard becomes an allowlist (harness/guard-sql.mjs).
   - A command is a database command when, after removing every `'`, `"`
     and `\`, it has psql, bq, sqlcmd, mysql, mariadb, mysqladmin,
     mysqlimport, pg_dump or pg_restore as a token (preceded by start, space,
     `;&|(/` or a backtick, followed by end, space or `;&|)`). Other commands
     pass untouched.
   - A database command passes only if the whole command matches one of
     these, anchored at both ends, with single spaces, in this flag order:
     a. `PGOPTIONS='-c default_transaction_read_only=on' psql "$VAR" --no-psqlrc -v ON_ERROR_STOP=1 --csv -c '<sql>'`
        where VAR is `[A-Z_][A-Z0-9_]*`.
     b. `bq query --project_id=<id> --use_legacy_sql=false --maximum_bytes_billed=<digits> --format=csv --max_rows=<digits> '<sql>'`
     c. `bq [--project_id=<id>] [--format=json|prettyjson] ls|show|head [--max_results=<digits>] [--n=<digits>] <id>`
     where `<id>` is `[\w.:-]+`, and any of a-c may end with
     ` > runs/<path>` (path `[\w./-]+`, no `..`).
   - `<sql>` has no `'`, no `\`, and no `;` except one at the very end. It
     starts with SELECT or WITH (any case), and has none of the write words
     (the current list plus export, load, into).
   - Everything else that is a database command is blocked: sqlcmd, mysql
     and the rest always. MESSAGE becomes: `Blocked: database commands must
     match the read-only shapes in .claude/agents/data-fetcher.md. To search
     for these words, use the Grep tool.`
   - unreadable(), bqSubcommands, BQ_WRITE and BQ_COMMANDS go away if
     nothing else needs them.
R2. run-check (harness/run-check.mjs runOne): a check command whose
   quote-stripped text has `az` or `git` as a token is `blocked`, as
   database writes are. Checks never need Azure or git.
R3. azure-log: the log starts with `taskId: prevId` instead of null, so a
   dry run or an early failure keeps the earlier task id. The catch around
   the previous-task show rethrows unless the error text matches
   /does not exist/i.
R4. .claude/agents/data-fetcher.md: say the commands must be exactly these
   shapes, with the optional ` > runs/<id>/work/<file>.csv`. README guard
   sentence: describe the allowlist in one or two sentences.

Acceptance for rework 1: every bypass string in the security and architect
reports is blocked; the shapes a-c (with and without the redirect) pass;
`ls`, `npm test` and `git diff` pass; `grep -n psql x` is blocked (accepted
cost); a check `az boards work-item show --id 1` is blocked; azure-log keeps
taskId through a dry run; npm test and check-config pass.

## Rework 2 (2026-12-13, last cycle)

Reviews of rework 1: architect APPROVE with minors; security PASS WITH
NOTES. Lead decisions below.

S1. Engineer checks are trusted (harness/run-check.mjs). The guard and the
   az/git refusal apply only to entries from runs/<id>/checks.json, which
   Claude writes. `checks.required` comes from the engineer's gitignored
   config and runs as written. (The engineer's baseline does not fit a
   shape, so without this the gate never opens.)
S2. Token boundary: export one helper from guard-sql.mjs, used by the DB
   tool test and by run-check's az/git test. Before a name: start, space,
   `;&|(/` backtick `$ { , =`. After: end, space, `;&|)` `, }`. This
   catches `$'psql'`, `{psql,}` and `x=psql; $x`, and still passes
   `echo $HOME`.
S3. Redirect: ` > runs/<run id>/work/<file>.csv` only, run id
   `\d{8}-\d{6}-\d+`, file `[\w.-]+`.
S4. `<id>` in the shapes starts with a word character: `\w[\w.:-]*`.
S5. Write words also include dblink, setval and set_config.
S6. A blocked az/git check gets its own reason: `Blocked: checks never
   call az or git.`
S7. Docs. data-fetcher.md: SQL in the shapes cannot contain `'`, so string
   literals use `$$x$$` (Postgres) or `"x"` (BigQuery); name the extra
   write words and the one-`;` rule; `bq ls` takes a dataset or
   `project:`. README guard sentence: list every blocked tool, lines of 78
   columns or fewer.
S8. Tests (qa): use `git status`, not `git push`, as the blocked git check.

Accepted limits (Low, documented in a shortcut comment in guard-sql.mjs):
a text guard cannot see a tool name hidden by `ps${x}ql`, globs or
`node -e`. Read-only credentials are the real control. Pre-existing Low,
not fixed: if az create succeeds but returns bad output, the new task id
is not saved, and a rerun can create a second task (no hours on it).
