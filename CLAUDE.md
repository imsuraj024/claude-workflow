# Claude workflow, release 1

Purpose: /task takes one Azure work item from a contract to a checked, logged
review screen, in the report, meeting and research lanes. /review reopens a
review; /log shows what went to Azure. Design: docs/design.md, never edited.

## Rules

- Data is read-only. SELECT only, through bq or psql, with the SQL inline in
  the command. harness/guard-sql.mjs blocks anything else.
- Evidence comes only from harness/run-check.mjs. Never write evidence.json.
  Never say a check passed unless evidence.json shows exit code 0 for it.
- Write only inside runs/ and docs/, config/dictionary/ rows the engineer just
  confirmed, and a research run's own private Google Doc.
- Run time goes through harness/azure-log.mjs; never --apply, the engineer
  sets azure.mode. Work items and Time Log: az when asked. Never commit/push.
- An unconfigured value is never treated as done: it becomes something that
  needs the engineer.

## Words

Contract, Working, Checking, Review, Logged. The same word everywhere, in
sentence case.

## Screen

- No emoji, banners, boxes, rules or capital-letter labels.
- Left-aligned, two-space indent, 78 columns at most, a blank line per group.
- Color only on a terminal with NO_COLOR unset: bold blue on the "need you"
  heading only. Every status carries a word as well.
- One plain status line per state change: "Checking  2 of 3 numbers recomputed".
- Errors say what stopped and the one next step. No apologies.

## Placeholders

config/workflow.config.json: Azure, BigQuery, Postgres, baseline check, triage.
config/dictionary/: the data dictionary; catalog.md is from `npm run catalog`.
templates/brief.md: the brief audience. README.md lists every placeholder and
the local-only (gitignored) paths, which never go into a tracked file.
