# Claude workflow

Release 1 of the engineering workflow in docs/design.md. One command, `/task`,
starts any task from an Azure work item. Claude does the work and saves its
proof, a harness script records the checks, a read-only agent tries to break
the result, and the engineer reviews one screen.

Release 1 covers the report, meeting and research lanes. The research lane
asks clarifying questions first, then researches the web and the allowed
internal sources, saves every source through the harness, checks every claim
against its saved source, and ends in a private Google Doc. Bug and
development lanes answer "This lane is not enabled yet."

## Requirements

- Node.js 20 or later. No packages to install.
- Claude Code, run from this folder so `.claude/` is picked up.
- For real data: `bq` and `psql` on the engineer's machine, with read-only
  credentials. For real Azure writes: the `az` CLI with the azure-devops
  extension, signed in with `az login`. Every Azure call uses that login; no
  personal access token is used, and one set in `AZURE_DEVOPS_EXT_PAT` is
  ignored.

## Setup on a new machine

```
git clone <this repo> claude-workflow && cd claude-workflow
npm run setup              # copies the example config and dictionary into place
npm run check-config       # lists what is still a placeholder
npm test
```

`npm run setup` creates `config/workflow.config.json` and `config/dictionary/`
from `config/workflow.config.example.json` and `config/dictionary.example/`.
It never overwrites a file that already exists. Fill the placeholders (see
Placeholders below), sign in with `az login` and your data tools, then start
Claude Code from this folder.

## What stays on this machine

The repository holds only the workflow: commands, agents, harness, templates,
tests and the example files. Everything specific to a company or an engineer
is gitignored and never leaves the machine:

| Path | What it holds |
|---|---|
| `config/workflow.config.json` | Azure organization and project, data projects, checks, triage |
| `config/dictionary/` | Table and metric definitions, the generated catalog |
| `docs/local/` | One ignored folder for the local notes in the next three rows |
| `docs/local/validation/<topic>/`, `docs/local/validation-log.md` | Queries, results and their log |
| `docs/local/sources/`, `docs/local/ASSUMPTIONS.md` | Notes on company sources and settings |
| `docs/local/investigations/` | Work done outside a /task run |
| `docs/benchmark.md`, `docs/bench/` | Benchmark targets and baseline; benchmark cases and answers |
| `runs/` | Every run's work, evidence and review; only `harness/new-run.mjs` creates folders here |
| `CLAUDE.local.md`, `.claude/settings.local.json` | Personal instructions and settings |
| `.env*` | Secrets, if any; prefer `az login` and a `~/.pgpass` file |

Database passwords, connection strings and user names never go in this folder.
A fresh clone starts as a fresh workflow; copy these paths yourself if you
want your definitions on another machine.

## Commands

| Command | What it does |
|---|---|
| `/task #4182 weekly active users by plan` | Proposes the lane and size, shows the contract, then works, checks and logs |
| `/task continue [run id]` | Resumes a stopped or abandoned run at the first step whose file is missing; an approved Contract is not asked again |
| `/review [run id]` | Prints the review screen of that run, or of the newest run that has one, without rerunning anything |
| `/log [run id] [commands]` | Shows what is updated on Azure for that run, or the newest run that has logged, and what still needs updating; when `azure.mode` is `"apply"` it offers to finish pending logging; `commands` shows the raw az commands |

## How a run works

1. Contract: Claude fills `templates/contract.report.md` or
   `templates/contract.meeting.md` and waits for "Yes".
2. Working: the data-fetcher and analyst agents save SQL, CSV and analysis
   under `runs/<run-id>/work/`.
3. Checking: the recomputer agent, which never sees the analysis, writes one
   `recompute-<checkId>.mjs` per number; Claude writes `checks.json` with one
   command per number. `harness/run-check.mjs` runs them and alone writes
   `evidence.json`. The checker agent then tries to disprove each claim and
   starts `checker-report.md` with one line per check, exactly
   `verdict <checkId> confirmed|wrong|unverifiable|not-independent`.
4. Review: the writer agent writes `findings.json` and `packet.md`.
   `harness/render-review.mjs` confirms each number against `evidence.json`
   and prints the screen. A number counts as confirmed only when its check
   exited 0 and the report has `verdict <checkId> confirmed`.
5. Logged: `harness/azure-log.mjs` logs measured Claude time on one child task
   per work item, titled from `azure.childTaskTitle` (for example
   `Claude: work for #{workItem}`). A later run on the same work item reuses
   that task (the lowest id if there are several) and adds only its own hours;
   a line `claude-run:<run-id> <hours> h` in the task description records
   what each run added. If `azure.timeLog` is enabled, it also adds a Time Log
   entry on that child task. It is a dry run unless `azure.mode` is `"apply"`
   or `--apply` is passed. Time is Claude's working time only: before each
   question or error stop Claude runs `node harness/run-clock.mjs --run <id>
   pause --reason <word>` (contract, dictionary, review, stopped or
   clarity) and after it `resume`, and the time between is subtracted.
   A finished run only resumes with `resume --continue` (`/task continue`).
   An open pause stops azure-log until the run continues. `/task` runs
   azure-log with `--finish` at its last step: that sets `finishedAt` in
   `run.json`, and moves it only for a run continued with `/task continue`.
   Without `--finish`, as `/log` runs it, azure-log uses the `finishedAt`
   already set, never writes `run.json`, and stops if the run was never
   finished.

## Research lane

`/task` for a research request runs a clarity step (one question at a time;
the clock pauses with `--reason clarity`; answers in `runs/<id>/clarity.md`),
then the Contract from `templates/contract.research.md`. Researcher agents
(one per sub-question) save sources with `harness/save-source.mjs`, the only
writer of `sources.json` and `work/sources/`, and write
`work/claims-<subId>.json`. `harness/check-claim.mjs` checks each claim
(saved source unchanged, quote found, key claims have two independent sources
or one primary source) and `--done` checks the run as a whole. The checker
agent reads each source for meaning, the writer uses
`templates/brief.research.md`, and the lead creates a private Google Doc from
`packet.md` and records it in `runs/<id>/doc.json`; the review screen shows
the Doc line. The doc is never shared, moved or trashed by the workflow.

```
node harness/save-source.mjs --run <run-id> --type web|drive|wiki|workitem|productdoc|code --ref <ref> --title <t> --tier primary|secondary|tertiary [--from <file>]
node harness/check-claim.mjs --run <run-id> --claim <claimId>
node harness/check-claim.mjs --run <run-id> --done
```

`config/internal-terms.txt` is local-only (gitignored; `npm run setup` copies
`config/internal-terms.example.txt`) and lists internal names the search guard
must keep out of web queries.

## Harness

```
node harness/new-run.mjs --work-item 4182 --lane report [--size small|medium|large]
node harness/run-check.mjs --run <run-id>
node harness/render-review.mjs --run <run-id> [--width 60]
node harness/azure-log.mjs --run <run-id> [--finish] [--apply]
node harness/run-clock.mjs --run <run-id> pause --reason <word>
node harness/run-clock.mjs --run <run-id> resume [--continue]
npm run catalog            # node harness/build-catalog.mjs
```

`npm run catalog` rebuilds `config/dictionary/catalog.md` from BigQuery
metadata only (`bq ls` and `bq show`; no table data is read). It lists every
table and view in `data.bigquery.datasets` with its type, rows, size,
partitioning, clustering, last change and column names. Daily tables appear as
one family, such as `events_*`. The catalog is a map, not the dictionary:
`tables.md` holds only rows you have confirmed. When a report needs a missing
table, Claude drafts its row from the catalog, checks the proposed key is
unique, and adds it only when you choose "Add to dictionary". Rerun the
catalog when tables change.

`harness/guard-search.mjs` is a PreToolUse hook on WebSearch. It blocks a query
that holds an email, a phone number, a run of six or more digits, a mixed
letter-and-digit code, or a line of `config/internal-terms.txt` (one internal
name per line, gitignored; `npm run setup` copies the example).
`WORKFLOW_INTERNAL_TERMS` overrides that path; the tests use it.

`harness/guard-sql.mjs` is a PreToolUse hook on Bash, registered in
`.claude/settings.json`. It blocks every psql, bq, sqlcmd, mysql,
mariadb, mysqladmin, mysqlimport, pg_dump and pg_restore command that is not
exactly one of the three read-only shapes in `.claude/agents/data-fetcher.md`,
whose SQL must be one SELECT or WITH statement. To search for these words,
use the Grep tool. Checks from `runs/<id>/checks.json` are held to the same
rules and may not call az or git; `checks.required` runs as written. The same
settings deny `az devops`, `git push` and `git commit` to the Bash tool.
`az boards` and `az rest` are allowed so Claude can read and write work items
and Time Log entries when the engineer asks; run time still goes through
`harness/azure-log.mjs`.

`azure.taskFields` lists fields a new child task needs beyond its title, for
projects that require them. Each value is fixed text, `{startedAt}`,
`{finishedAt}`, or `{parent:<field>|<fallback>}`, which copies the field from
the work item. It cannot set State, Original Estimate, Completed Work or
Remaining Work.

`azure.timeLog` turns on entries in the Time Logging Extension (publisher
TimeLog), on the child task, never on the parent work item. When it is
enabled, azure-log first reads your identity and the entry count, and stops
before creating anything if the extension's free limit is reached. It writes
one entry per run, with the fixed id `claude-run-<run-id>`, so a rerun
replaces the entry instead of adding a second. The entry is written before
Completed Work changes. These calls use `az rest`. The entry carries your
name, so Claude's minutes show as your time, with a comment naming the run.

Check commands run with `sh -c` from this folder, with `RUN_DIR` set to the
run folder and a 120-second timeout. `WORKFLOW_RUNS_DIR` and `WORKFLOW_CONFIG`
override the runs folder and the config file, which the tests use.

## Placeholders

Every configurable value is written as a placeholder in double angle brackets.
An unconfigured check is recorded as "not configured" and is never treated as
passed. Templates also use `{name}` fields, which Claude fills on every run.
They are not placeholders. The File column names the copy that `npm run setup`
creates; the repository ships the same placeholders in the example files.

| Name | File | Meaning | Example |
|---|---|---|---|
| `<<AZURE_ORG_URL>>` | config/workflow.config.json | Azure DevOps organization URL | https://dev.azure.com/contoso |
| `<<AZURE_PROJECT>>` | config/workflow.config.json | Azure DevOps project that holds the work items | Web Platform |
| `<<BIGQUERY_PROJECT>>` | config/workflow.config.json | Google Cloud project that runs and pays for queries | analytics-prod |
| `<<BIGQUERY_DATASET>>` | config/workflow.config.json | A dataset the data-fetcher may read; one entry per dataset | analytics |
| `<<MAX_BYTES_BILLED>>` | config/workflow.config.json | Byte cap per BigQuery query, passed as --maximum_bytes_billed | 10000000000 |
| `<<PG_READONLY_URL_ENV_VAR>>` | config/workflow.config.json | Name of the environment variable that holds a read-only Postgres URL (the name, not the URL) | PG_READONLY_URL |
| `<<BASELINE_CHECK_COMMAND>>` | config/workflow.config.json | Command that exits 0 only when the baseline holds; runs on every run-check | npm --prefix ../app test |
| `<<SMALL_TASK_DEFINITION>>` | config/workflow.config.json | What makes a task small | One table, one number, under an hour |
| `<<MEDIUM_TASK_DEFINITION>>` | config/workflow.config.json | What makes a task medium | Up to three tables, a one-page report |
| `<<LARGE_TASK_DEFINITION>>` | config/workflow.config.json | What makes a task large | New metric definitions or more than three tables |
| `<<TABLE_NAME>>` | config/dictionary/tables.md | Fully qualified table name | analytics.events |
| `<<TABLE_SOURCE>>` | config/dictionary/tables.md | Where the table lives: bigquery or postgres | bigquery |
| `<<TABLE_GRAIN>>` | config/dictionary/tables.md | What one row is | One row per event |
| `<<TABLE_KEY>>` | config/dictionary/tables.md | Columns unique per row | event_id |
| `<<TABLE_MEANING>>` | config/dictionary/tables.md | What the table holds and its known traps | Product events; bots removed from 2026-03-01 |
| `<<TABLE_CONFIRMED_BY>>` | config/dictionary/tables.md | Who confirmed the definition, and when | The engineer, 2026-12-01 |
| `<<METRIC_NAME>>` | config/dictionary/metrics.md | Metric name as used in reports | Weekly active users |
| `<<METRIC_DEFINITION>>` | config/dictionary/metrics.md | Definition in plain words, including filters | Distinct accounts with an event in the ISO week |
| `<<METRIC_TABLES>>` | config/dictionary/metrics.md | Tables the metric reads | analytics.events, analytics.accounts |
| `<<METRIC_TRUSTED_TOTAL>>` | config/dictionary/metrics.md | The trusted total that numbers reconcile to | Finance dashboard, active users tile |
| `<<METRIC_CONFIRMED_BY>>` | config/dictionary/metrics.md | Who confirmed the definition, and when | The engineer, 2026-12-01 |
| `<<BRIEF_AUDIENCE>>` | templates/brief.md | Who reads the brief | Leadership and the product team |
| `<<TIME_LOG_TYPE>>` | config/workflow.config.json | Time Log type for Claude's entries, one of the extension's TimeTypes | Analysis Activity |

`npm run check-config` fails when a placeholder appears in any file but not in
this table, or appears in this table but nowhere else.

## Tests

```
npm test
npm run check-config
```

The tests and the end-to-end dry run in `test/e2e.test.mjs` pass with every
placeholder unconfigured, no credentials and no network. Azure calls go
through an injectable executor, and the tests use a fake one.
