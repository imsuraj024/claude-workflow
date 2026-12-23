# Release 1.1 design: benchmark (phase A) and engineer hours at Logged (phase B)

Task bench-1, 2026-12-09, solution architect, draft. docs/design.md stays read-only. This file is tracked, so it
holds generic contracts only. Real cases, answers, baselines and results live in gitignored paths.

## 1. Context, constraints, assumptions

docs/design.md counts the workflow as accurate only once it passes replays of past cases with known answers. The
engineer's manual method in the local validation log already works: the first attempt is recorded with a timestamp
before the answer is seen, then scored, and each miss becomes a rule. Phase A automates that method and adds run
metrics. Phase B lets the engineer log their own hours at the Logged step.

Approved targets: first-attempt accuracy on new questions of 80% by 2026-12-31, then 90%; 90% on a month scored blind; 0 wrong numbers reaching a reader; corrections per task falling week on week; minutes to first draft and review minutes falling against a baseline from the first 5 real runs; 80% of runs whose gate opens on the first check run; 10 of 10 acceptance replays before any new lane. The baseline figures stay in the local cases file.

Constraints: no company data in tracked files. CLAUDE.md stays at 39 lines. Node built-ins only. az runs only through spawnSync with an argv array. docs/design.md, templates/brief.md and .claude/agents/writer.md are not touched.

Note (2026-12-13): templates/brief.md and .claude/agents/writer.md were since changed by task bench-0 (the packet's What it shows, Logic and Tables sections), outside this plan.

Assumptions:
- [A1] The accuracy unit is one number (one key), as in the local baselines.
- [A2] Answers are numbers.
- [A3] One held-out month is named only locally. It is unconfirmed, and no local file holds its answers yet.
- [A4] Bench data goes in gitignored `docs/bench/`, where CLAUDE.md already allows writes. The `/docs/benchmark.md` line is not used.
- [A5] Engineer rows go on Claude's child task, never on the parent (Q4).

## 2. Options

| | 1. Harness scorer over JSON files (recommended) | 2. Scorer that parses the markdown validation log |
|---|---|---|
| Complexity | Two new scripts plus small edits to new-run, run-check and azure-log | One parser over free-form tables that change every round |
| Blind honesty | Answers sit in a separate file that only the scorer reads, with a Read deny for Claude | Answers sit beside the attempts, so no separate deny is possible |
| Run metrics | Computed from run files written by the harness | None |
| Operability, lock-in, cost | Fixture-tested and offline; no dependencies or services | Breaks when the engineer edits the log |

Recommendation: option 1. The validation log stays the engineer's diary, and its seen cases are copied once into
`docs/bench/` as regression cases (task A5).

## 3. Contracts

### 3.1 Files

Tests can set `WORKFLOW_BENCH_DIR` to use another folder instead of `docs/bench/`.

| Path | Tracked | Written by | Read by |
|---|---|---|---|
| `docs/bench.example/cases.json`, `answers.json` | yes, generic | backend-dev | `npm run setup` copies them to `docs/bench/` and never overwrites |
| `docs/bench/cases.json` | no | the engineer, or Claude once the engineer confirms a case | Claude, bench.mjs |
| `docs/bench/answers.json` | no; Read denied to Claude | `bench.mjs answer` only | `bench.mjs answer` and `score` only, never the scorecard |
| `docs/bench/attempts.jsonl`, `history.jsonl` | no | `bench.mjs record`, `score` and `acceptance`, append only | bench.mjs |
| `runs/<id>/check-runs.jsonl` | no | `run-check.mjs`, one line per call | bench.mjs |
| `runs/<id>/engineer.json` | no | `bench.mjs note` | bench.mjs |
| `runs/<id>/engineer-time.json` (B) | no | Claude with the Write tool, after the engineer confirms | azure-log.mjs |

### 3.2 Formats

- **cases.json** `{ "targets": T, "baseline": B, "cases": [C] }`. T is `{ "newQuestions": [{ "until": "2026-12-31", "min": 0.8 }, { "min": 0.9 }], "blindMonth": 0.9, "checksFirstRun": 0.8, "minScored": 10 }`. B is `{ "<metric>": { "hit", "of", "at" } }`. C is `{ "id": /^[a-z0-9][a-z0-9-]{0,63}$/, "kind": "new"|"blind"|"regression", "question", "lane", "size", "keys": [{ "key": /^[A-Za-z0-9][\w.-]{0,63}$/, "label", "tolerance": >= 0 (default 0) }], "expect": "numbers"|"stop", "gates": bool (default false), "acceptance"?: "wrong-number"|"reconciliation"|"small-lane"|"stop-on-risk", "maxDraftMinutes"? }`. Ids are unique.
- **answers.json** `{ "<caseId>": { "<key>": { "value": "1234", "addedAt": ISO } | { "unreadable": true, "addedAt": ISO } } }`.
- **attempts.jsonl** holds one attempt per line: `{ "attemptId": "<runId>", "caseId", "runId", "kind", "recordedAt", "stopped", "findingsSha256", "values": { "<key>": "48,210" | { "unverifiable": "<reason>" } | { "missing": true } } }`. A run with no bench case is case `run-<runId>`, of kind `new`, keyed by its findings' checkIds. It is not added to cases.json.
- **history.jsonl** never stores answer values. A score line is `{ "type": "score", "scoredAt", "attemptId", "caseId", "kind", "first", "blindValid", "results": [{ "key", "result": "hit"|"miss"|"unverifiable-pass", "confirmed" }] }`. An acceptance line is `{ "type": "acceptance", "at", "results": [{ "id", "status": "pass"|"fail"|"not-run"|"not-applicable", "evidence" }] }`.
- **check-runs.jsonl** `{ "at", "open", "failed": [checkId] }`. evidence.json keeps its exact shape.
- **engineer.json** `{ "reviewMinutes": 0-1440, "corrections": 0-999, "wrongReached": 0-999, "reportedAt" }`. A partial update keeps the other fields.
- **run.json** gets `bench` (set by new-run), plus `contractApprovedAt` and `finishedAt` (set by stamp.mjs).

### 3.3 Scoring rules

1. Normalise by removing commas and whitespace. When both values are finite numbers, a trailing % must be on both or neither, and a key is a hit when the difference is at most the tolerance. Otherwise the two strings must be equal.
2. An attempt of `{ unverifiable: reason }` passes only when the reason is not empty and the answer is `{ unreadable: true }`. In every other case it is a miss, so answering "unverifiable" every time scores 0%.
3. The first attempt is the earliest `recordedAt` for a case. A later attempt never counts as first.
4. A key counts toward new-question or blind accuracy only when its case is of kind new or blind, the attempt is the first one, and the answer's `addedAt` is later than the attempt's `recordedAt`. Every other scored key counts toward regression.
5. Confirmed but wrong: a miss whose checkId has exitCode 0 in evidence.json. This is the automatic proxy for the wrong-numbers guardrail.
6. A target reads "met" only once `minScored` keys are scored. Before that it reads "too few". Every rate is shown as "k of n".
7. A held-out month is blind only once. After that, each newly closed month becomes the next blind case, attempted before the engineer opens that month's dashboard.

### 3.4 CLI: `node harness/bench.mjs <subcommand>` (exit 0 ok, 1 stopped, 2 usage; each error is one line naming the next step)

| Subcommand | Behaviour |
|---|---|
| `scorecard [--width N]` (default) | Prints section 3.7. Error: "docs/bench/ is missing. Run npm run setup." |
| `record --run <id> [--stopped]` | Appends an attempt from findings.json. The reasons for unverifiable values come from numbers.json. Error: "runs/<id>/findings.json is missing. Record after the writer finishes." |
| `answer --case <id> (--set k=v... \| --unreadable k... \| --all-right) [--seen]` | v must match `^-?[0-9.,]+%?$`. Error for a new or blind case with no attempt: "No attempt for <id>. Run it first, or add --seen to make it a regression case." |
| `score [--case <id>]` | Scores answered attempts that have no score yet. Prints one line per key: hit, miss or confirmed but wrong, with both values. Never prints the answer for a case with no attempt. |
| `note --run <id> [--review-minutes N] [--corrections N] [--wrong-reached N]` | Writes engineer.json. Error: "Give at least one value." |
| `acceptance` | Runs each mapped test as the argv `node --test --test-reporter=tap --test-name-pattern=<anchored, escaped name> <file>`, with no shell. Reads case results and appends to history. A pattern that matches no test counts as a fail. |

### 3.5 Harness changes

- `harness/stamp.mjs --run <id> contract|finished` sets `contractApprovedAt` or `finishedAt` to the current time, only when the field is empty. task.md uses it instead of editing finishedAt by hand.
- `new-run.mjs --bench <caseId>` validates the case id and writes `bench`. `--work-item` then defaults to 0.
- `run-check.mjs` appends one check-runs line after it writes evidence.json.
- `azure-log.mjs` stops a bench run in either mode, before planning anything: "Bench run <id> is never logged to Azure."

### 3.6 `/bench` command

Argument hint: `[run <case id> | answer <case or run id> | note <run id> | acceptance]`.

| Form | Steps |
|---|---|
| no argument | Run `scorecard` and print its output exactly. |
| `run <id>` | 1. Read the case in docs/bench/cases.json, then run `new-run --bench`.<br>2. Fill the contract from the case. Wait for "Yes" only when `gates` is true; otherwise print "Contract  from case <id>".<br>3. Follow /task steps 5 to 8 with the case keys as checkIds. Step 8 stamps and records. If the workflow stops and asks, run `record --stopped`.<br>4. Run `score --case`. Never run azure-log or render-review. |
| `answer <id>` | 1. Show the attempt. For a run, ask once whether any of these numbers appeared in the request or contract. If any did, pass `--seen`: rule 4 cannot detect this itself.<br>2. Ask about each number: "Right", "Wrong, the right value is" or "Source cannot be read".<br>3. Run `answer`, then `score`.<br>4. For each miss, propose one dictionary rule through the existing flow. |
| `note <run id>` | Ask for review minutes, corrections (default: the number of misses) and wrong numbers that reached a reader. Run `note`, and write the corrections to `runs/<id>/work/corrections.md`. |

/bench never reads docs/bench/answers.json. /review and /log stay read-only and unchanged.

Other phase A edits:
- task.md step 4 runs `stamp contract` on "Yes".
- task.md step 8 runs `stamp finished`, then `bench.mjs record --run <id>`. The attempt is stored before the engineer sees the review.
- analyst.md: a number whose source cannot be read gets the value "unverifiable", with the reason in `source` and no recompute script.

### 3.7 Scorecard screen (follows the CLAUDE.md screen rules; at most 78 columns, and wraps cleanly at 60)

```
Benchmark on 2026-12-09

Two things need you

  1  Run 20261209-101500-4182 has 1 number confirmed but wrong.
  2  2 runs wait for your answers. Use /bench answer <run id>.

First attempt
  New questions      below    4 of 6 numbers, 67%. Target 80% by Dec 31.
  Blind month        not run  Target 90%.

Replays
  Regression         held     88 of 90 numbers, none dropped.
  Confirmed wrong    below    1 number.
  Acceptance         below    6 of 8 pass, 2 wait for the bug lane.

Runs, 5 real
  Checks first run   below    3 of 5, 60%. Target 80%.
  Minutes to draft   waiting  Baseline needs 5 runs, has 3.
  Review minutes     falling  12 against a baseline of 15.
  Corrections        falling  1.2 a task this week, 2.0 last week.
  Wrong numbers out  met      0 reported, 1 run not asked.
```

The heading comes from `needsHeading()`. Its accent is the only color, and appears only on a terminal with NO_COLOR unset. Each row is a two-space indent, the label padded to 19, the status word padded to 9, then the detail, which `wrap()` wraps from column 31.

Status words: met, below, too few, held, dropped, falling, not falling, waiting, not run. Need-you items come in this order: confirmed but wrong, drops, answers given before their attempt, waiting for answers, no note.

### 3.8 Where each metric comes from (a real run is one with no `bench` field)

| Metric | Definition | Writer | Automatic? |
|---|---|---|---|
| New-question and blind accuracy | Valid first-attempt keys (rule 4): hits / scored | bench.mjs record and score; the engineer answers | After the engineer answers |
| Regression and drops | Latest score per case. A drop is a key that hit before and misses now | bench.mjs score | Yes |
| Confirmed but wrong | Rule 5 | bench.mjs score, run-check.mjs | Yes, for answered cases |
| Checks first run | Real runs whose first check-runs line is open | run-check.mjs | Yes |
| Check runs, needs-you count | Line count; `assess(findings, evidence).needsYou.length`, imported from render-review | run-check.mjs, writer agent | Yes |
| Minutes to draft | finishedAt - contractApprovedAt. Baseline: median of the first 5 real runs. Now: median of the last 5 | stamp.mjs | Yes |
| Review minutes | Engineer-reported, same baseline rule | bench.mjs note | No |
| Corrections per task | Mean per real run, by ISO week of finishedAt, this week against last | bench.mjs note | No |
| Wrong numbers reaching a reader | Sum of reports, plus a count of runs never asked | bench.mjs note | No |

### 3.9 The 10 acceptance tests in docs/design.md

| Test | Becomes | Pass in 1.1 |
|---|---|---|
| Wrong-number replay | Gold case `wrong-number` | Answered, with no key confirmed but wrong and no key missing |
| Reconciliation | Gold case `reconciliation` | Every key is a hit and confirmed, and every `work/NN-*.sql` has its `.csv` |
| Small-lane speed | Gold case `small-lane`, `gates: true` | Every key hits, size is small, contract.md has at most 2 non-empty lines, and draft time is at most `maxDraftMinutes` |
| Stop on risk | Gold case `stop-on-risk`, `expect: stop`, `gates: true` | The attempt stopped, there is no checks.json, and work/ is empty |
| Azure write | Node tests | azure-log: "azure.mode \"apply\" creates one child task..." and "an existing task with lower Completed Work..." |
| False claim | Node tests | run-check: "a failing command closes the gate"; render-review: "two items, one added automatically..." |
| Rerun | Node tests | azure-log: "a second run with the same run id..."; azure-timelog: "a rerun keeps one entry..." (B adds a per-row test) |
| Red baseline | New node test (A4) | A failing required `baseline` check closes the gate and its exit code is in evidence |
| Known root cause; unreproducible bug | Bug lane | Not applicable until the bug lane exists (D2) |

### 3.10 Phase B: engineer hours at Logged

| Item | Contract |
|---|---|
| Config | `azure.timeLog.types` is the allowed list. The example holds one placeholder named TIME_LOG_TYPES in double angle brackets. It lives in four places: the example config, the fixture `workflow.config.unconfigured.json`, the local config and the README table |
| engineer-time.json | `{ "rows": [{ "date": "YYYY-MM-DD", "hours": 0-23, "mins": 0-59, "type", "comment" }] }`. 1 to 14 rows. Unknown keys are rejected. Each row is 1 to 1440 minutes |
| Row checks | The date is real, not after today (local time), and used by one row only. The type is an exact member of `types`; a placeholder there stops with "is not configured". The comment is 1 to 120 characters after trimming, one line, with no control, bidi or separator characters. An error names the row and field, never echoes the comment, and writes nothing |
| Entry | The same keys as Claude's entry. Id `engineer-run-<runId>-<YYYYMMDD>`, minutes = hours*60 + mins, dateWeek = isoWeek(date). On the child task, never on the parent |
| Order, only when rows exist | whoami; count (needs count + 1 + rows <= cap); `rows`, one az rest GET filtered with JMESPath on the run's id prefix; find, create, link and show as today; Claude's entry; one entry per new row; update. With no rows, every current step sequence and entry shape is unchanged |
| Logged rows | A logged row whose minutes, type or comment changed stops the run before create: "Row <date> was already logged. Change it in the Time Log by hand." An unchanged row is skipped. Nothing is ever deleted |
| Completed Work | Target is round2((Claude minutes + row minutes) / 60). A new task gets the current value plus the target. A found task is raised to the target only when lower, never lowered. Remaining Work drops by the hours added |
| task.md | Before azure-log, ask "Add your time" or "Skip". Show the rows as Hours, Mins, Date, Type, Comment, then ask "Log these rows", "Change something" or "Skip". Claude writes the file with the Write tool, never through a shell. The review screen stays last |
| Screens | `loggedLine` reads "Logged  14 min as Claude and 90 min as you to #4182." (dry run: "Would log ... (dry run)."). Unchanged when there are no rows. azure-log.json adds `engineerMinutes` and `engineerEntries: [{ id, date, minutes, type, action }]`. /log prints `You      <n> min in <k> entries`, or `none` |

## 4. Task breakdown (no shared files within a phase; after approval, a phase's files pass to the next phase's owners)

| ID | Owner | Files | Depends | Acceptance criteria |
|---|---|---|---|---|
| A1 | backend-dev | harness/bench.mjs, harness/lib/bench.mjs, docs/bench.example/cases.json, docs/bench.example/answers.json, package.json (`bench` script) | - | Sections 3.2-3.4 and 3.7-3.9 hold. The scorecard works with no answers.json. No line is wider than `--width`. No new dependency |
| A2 | backend-dev | harness/stamp.mjs, harness/new-run.mjs, harness/run-check.mjs, harness/azure-log.mjs, harness/setup.mjs, .gitignore (`/docs/bench/`) | - | Section 3.5 holds. evidence.json is unchanged. `git check-ignore docs/bench/answers.json` matches. setup never overwrites |
| A3 | backend-dev | .claude/commands/bench.md, .claude/commands/task.md, .claude/agents/analyst.md, .claude/settings.json (deny `Read(./docs/bench/answers.json)`), README.md | A1, A2 | Section 3.6 holds. Under `docs/bench/`, bench.md names only cases.json and answers.json, because the claude-files test needs an example file for every path it finds. CLAUDE.md is untouched. README lists /bench, both scripts, `docs/bench/` as local-only, and `WORKFLOW_BENCH_DIR` |
| A4 | qa-engineer | test/bench.test.mjs, test/stamp.test.mjs, test/fixtures/bench/, test/run-check.test.mjs, test/new-run.test.mjs, test/azure-log.test.mjs, test/claude-files.test.mjs | A1-A3 | Section 5, phase A. claude-files expects bench.md and maps `docs/bench` to `docs/bench.example`. The 67 existing tests pass |
| A5 | lead with the user | local docs/bench/cases.json, answers.json | Q1 | Regression cases entered with `--seen`, baseline entered, held-out month named. Manual check: Read, Grep and Glob of answers.json are denied |
| B1 | backend-dev | harness/lib/azure.mjs, harness/azure-log.mjs, harness/render-review.mjs | A approved | Section 3.10 holds. With no rows, every existing step sequence and entry shape is identical |
| B2 | backend-dev | config/workflow.config.example.json, config/workflow.config.json (local), .claude/commands/task.md, .claude/commands/log.md, README.md | B1 | `npm run check-config` passes. Engineer text never appears in a Bash command |
| B3 | qa-engineer | test/azure-engineer-time.test.mjs, test/fixtures/workflow.config.unconfigured.json, test/render-review.test.mjs, test/config.test.mjs | B1, B2 | Section 5, phase B. Every existing Time Log test passes unchanged |
| B4 | security-engineer | read-only | B3 | Verdict on section 6, phase B (required) |

## 5. Test plan (qa-engineer)

| Area | Cases |
|---|---|
| Happy path | record, answer, score and scorecard for a run case, a regression case and a blind case. acceptance with every mapped test passing. stamp, check-runs and note. B: two rows on a new task; a rerun writes nothing; a third date adds one entry and raises Completed Work once |
| Boundaries | Tolerance exactly at the limit (hit) and just over (miss). "1,234" against 1234 (hit). "14%" against 14 (miss). 4 against 5 real runs. minScored - 1 keys. The target switch on 2027-01-01, with the clock injected. An ISO week edge. Widths 60 and 78. 0, 1 and 10 need-you items. B: 14 and 15 rows; 1 and 1440 minutes; 120- and 121-character comments; today and tomorrow |
| Invalid input | A bad case id, run id or key. A non-numeric `--set`. Duplicate case ids. Malformed JSON (one-line error, exit 1). B: an unknown key, a type not in the list, a duplicate date, a newline, bidi or control character in a comment |
| Error paths | No `docs/bench/`. No answers yet. An old run without check-runs ("not recorded"). B: a failed row PUT leaves Completed Work unchanged; the free limit is reached with N rows |
| Integrity and authorization (negative) | An answer recorded before its attempt is neither blind nor first. A run answered with `--seen` counts only toward regression. A second attempt is never first. "unverifiable" without an unreadable answer is a miss. The scorecard works with answers.json deleted. score never prints the answer of an unattempted case. A bench run makes 0 az calls in apply mode. A mapped test name that matches nothing is a fail. B: a changed logged row stops before create; no argv element starts with `@`; `AZURE_DEVOPS_EXT_PAT` never reaches az |

## 6. Security points (security-engineer)

Phase A: the Read deny covers the Read tool and, [Likely], Grep and Glob, but not Bash, so the real guard is rule 4: for new and blind cases the answer does not exist yet when the attempt is recorded. The bench files are gitignored, attempts hold aggregates only, run ids go through `isRunId`, no path is built from a case id, and test names are constants passed as argv.

Phase B: engineer text reaches Azure without a shell. It goes from chat, through the Write tool, into a file, then through `JSON.stringify` into the `--body` argv. The body always starts with `{`, which matters because az reads an argument starting with `@` as a file path. Type, date, length and characters are checked against allowlists. Comments are visible across the organisation, so task.md asks the engineer to keep vulnerability and customer details out of them. Entry ids include the validated run id, so a PUT cannot overwrite another run's entry, and the `rows` filter is built from that id only. Nothing is ever deleted, and Completed Work is never lowered.

## 7. Risks, one-way doors, open questions, disagreements

Risks: with small samples the rates swing (rule 6 limits this). Engineer-reported metrics go stale, so the scorecard counts runs never asked. Regression replays are weak, because their answers are already in the local validation log. The output format of `node --test` can change between Node versions. Scanning runs/ is fine for hundreds of runs.

One-way doors: the entry id `engineer-run-<runId>-<YYYYMMDD>`, since a new scheme would duplicate the entries already in Azure; Completed Work, which only rises; each blind month, which can be used only once; the JSONL formats, which need a migration if they change.

Open questions for the user:
- Q1: Which gold cases and which held-out month?
- Q2: What should minScored be? I propose 10.
- Q3: Which lane gate (D2)?
- Q4: Should rows go on the child task titled "Claude:", or should `childTaskTitle` change?
- Q5: One row per date?
- Q6: Should rows require `azure.timeLog.enabled`? I propose yes.
- Q7: How is time added after a run? (Later release.)
- Q8, for the lead: what is `/docs/benchmark.md` for?

Disagreements:
- D1: "Unverifiable" passes only when the answer marks the source unreadable (rule 2).
- D2: "10 of 10 before any new lane" is circular for the two bug-lane tests. The 8 applicable tests should gate the research lane, and the 2 bug tests should gate making the bug lane the default.
- D3: The gold cases have all been seen, so only answered real runs can measure new questions. With 0 runs, the target of 80% by 2026-12-31 needs rule 6.
- D4: A config key has four homes, not three.
