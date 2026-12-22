# Workflow Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Log only Claude's working time on one child Task per work item, count a number as confirmed only when it was recomputed independently and the checker agrees, and make /review, /log and /task robust to abandoned and stopped runs.

**Architecture:** Time: run.json gains a `pauses` list written only by a new `harness/run-clock.mjs`; `measure()` subtracts it. Azure: azure-log reuses the lowest-id tagged Task and keeps a per-run ledger in its description, adding only the change in this run's hours. Review: render-review reads machine-readable checker verdict lines. Commands and agents change in their Markdown files.

**Tech Stack:** Node.js 20+, `node:test`, no packages. Claude Code commands and agents in `.claude/`.

**Spec:** `docs/design/workflow-fixes.md` (approved by the engineer 2026-12-21; Azure work item skipped by the engineer).

## Global Constraints

- Node.js 20 or later; no new dependencies.
- Claude never commits or pushes (CLAUDE.md, .claude/settings.json deny). There are no commit steps; the engineer commits at the end.
- Evidence only from harness/run-check.mjs; never write evidence.json.
- az commands are built only in `buildAzCommands` (harness/lib/azure.mjs) and run without a shell; State, Original Estimate, Completed Work and Remaining Work are never set through `taskFields`.
- Screen rules (CLAUDE.md): no emoji, boxes or capital labels; 78 columns; one plain status line per state change.
- CLAUDE.md stays under 40 lines (it is 39; this plan does not change it).
- Run all tests with `npm test`; every task ends green.

## Review Focus

1. A run.json from before this change (no `pauses`, `finishedAt` already set) must log exactly as before (14 min for the fixture). Pinned in Task 1.
2. Text the engineer wrote in the Task description must survive a ledger rewrite. Pinned in Task 2.
3. Two tagged Tasks already under the work item: the lowest id is reused, no third is created. Pinned in Task 2.
4. A checker line with different case or extra words (`Verdict q1-total Confirmed`) must not count as confirmed. Pinned in Task 4.
5. `pause` twice in a row, or `resume` with nothing paused, must be a no-op, not an error. Pinned in Task 1.

---

### Task 1: Working time (run-clock, measure, finish)

**Files:**
- Create: `harness/run-clock.mjs`
- Modify: `harness/lib/azure.mjs` (`measure`, new `finishRun`)
- Modify: `harness/azure-log.mjs` (use `finishRun` instead of the inline `finishedAt` stamp)
- Test: `test/run-clock.test.mjs` (new), `test/azure-log.test.mjs`

**Interfaces:**
- Produces: in `harness/run-clock.mjs`: `pause(run, reason, now = new Date()) -> run` and `resume(run, now = new Date()) -> run` (pure, return the updated run object); CLI `node harness/run-clock.mjs --run <id> pause --reason <word>` and `... --run <id> resume`, which read, update and write `runs/<id>/run.json` and print nothing on success.
- Produces: in `harness/lib/azure.mjs`: `finishRun(run, now = new Date()) -> run` and `measure(run, roundUpToMinutes) -> { minutes, hours }` (same signature as today).
- Data: `run.pauses = [{ from: ISO, to: ISO | null, reason: string }]`. Reason `finished` is written only by `finishRun`.

Rules (from spec section 4, made exact):
- `pause`: if a pause with `to: null` exists, return run unchanged; else push `{ from: now, to: null, reason }`.
- `resume`: close the open pause (`to: now`); if none, return unchanged.
- `finishRun`: if `finishedAt` is null, or a closed pause with reason `finished` starts at `finishedAt` (the run was continued after finishing): set `finishedAt = now`, push `{ from: now, to: null, reason: 'finished' }`. Otherwise return unchanged (covers legacy runs and re-logging a finished run).
- `measure`: an open pause whose reason is not `finished` throws `Pause open since <from>. Continue the run with /task continue, or close it.` Minutes = (finishedAt − startedAt − overlap of each closed pause with [startedAt, finishedAt]) rounded up as today; open `finished` pauses are ignored.

- [ ] **Step 1: Write the failing tests** in `test/run-clock.test.mjs`:
  - `pause then resume records one closed pause with the reason`: `resume(pause(run,'contract',T1),T2).pauses` deep-equals `[{from:T1,to:T2,reason:'contract'}]`.
  - `pause twice keeps one open pause; resume with none open changes nothing` (Review Focus 5).
  - `the CLI writes run.json and exits 0` (spawn with `WORKFLOW_RUNS_DIR`).
  and in `test/azure-log.test.mjs`:
  - `measure subtracts closed pauses`: start 10:00, finish 10:10, pause 10:02–10:05 → `{ minutes: 7, hours: 0.12 }`.
  - `measure throws on an open pause that is not finished` (message matches `/Pause open since/`).
  - `a legacy run without pauses logs 14 min as before` (fixture run.json, Review Focus 1).
  - `finishRun advances finishedAt only after a resume`: finished run re-logged keeps finishedAt; after `resume` it moves to now and the gap is a closed pause.
  - Replace the old test `a null finishedAt is stamped...; a set one is never changed` with the same assertions through `finishRun` (null is stamped; a set one without a resume is kept).
- [ ] **Step 2: Run** `npm test` — expected: the new tests FAIL (`run-clock.mjs` not found, `finishRun` not exported).
- [ ] **Step 3: Implement** `pause`, `resume` and the CLI in `harness/run-clock.mjs` (parseArgs with `allowPositionals`; positional `pause|resume`; `fail()` with code 2 on a bad command, as other harness CLIs do). Implement `finishRun` and the new `measure` in `harness/lib/azure.mjs`. In `logRun`, replace the inline stamp with `writeJson(runJson, finishRun(run))` before `measure`.
- [ ] **Step 4: Run** `npm test` — expected: all PASS.

### Task 2: One Task per work item with a ledger

**Files:**
- Modify: `harness/lib/azure.mjs` (`buildAzCommands`: WIQL excludes Removed; `update` step can carry a description; new ledger helpers)
- Modify: `harness/azure-log.mjs` (reuse rule, delta, ledger)
- Modify: `config/workflow.config.example.json` (`childTaskTitle`: `"Claude: work for #{workItem}"`)
- Test: `test/azure-log.test.mjs`, `test/azure-fields.test.mjs` if it asserts the title

**Interfaces:**
- Consumes: `measure`, `finishRun` from Task 1.
- Produces in `harness/lib/azure.mjs`:
  - `readLedger(description: string) -> Map<runId, hours>` — parses every `claude-run:<runId> <hours> h` in the text (HTML or plain).
  - `writeLedger(description: string, ledger: Map) -> string` — removes every existing `<div>claude-run:… h</div>` (and any bare `claude-run:<id>` marker), keeps all other text, appends one `<div>claude-run:<runId> <hours> h</div>` per entry in run-id order.
  - `buildAzCommands` step `update` accepts optional `description`, adding `--description <html>`; step `find` WIQL adds `AND [System.State] <> 'Removed'`.

Rules (spec section 6):
- Candidate: if `prevId` exists and its description has this run's marker, use it (link if unlinked, as today). Else the lowest id from `find`. Create only when none.
- On create: description `writeLedger('', new Map([[runId, 0]]))` (0 = not yet counted), then the normal link/show/timelog/update.
- `delta = round2(hours - (ledger.get(runId) ?? 0))`. If `delta <= 0` and the run already has a ledger line: action `none`, no update. Otherwise one `update` that sets Completed Work `current + delta`, Remaining Work `reduceRemaining(current, delta)`, and the description with this run's line set to `hours` — Completed Work and ledger in the same az call.
- The title is used only on create.

- [ ] **Step 1: Extend `fakeAzure`** so `work-item update` stores `--description` into `System.Description` and `query` returns tagged child tasks (ids sorted), skipping tasks with `System.State` `Removed`.
- [ ] **Step 2: Write the failing tests:**
  - `a second run on the same work item reuses the Task and adds its own hours`: run A (0.23 h) then run B with a different run id (0.10 h) → one task, CW 0.33, ledger has both lines.
  - `a rerun of the same run adds nothing` (CW unchanged, action `none`).
  - `two tagged Tasks exist: the lowest id is reused` (ids 700 and 500 → 500; size stays 2) (Review Focus 3).
  - `engineer text in the description survives the ledger rewrite`: description `<p>Owner notes</p>` plus a ledger line → after update still contains `<p>Owner notes</p>` (Review Focus 2).
  - `a Removed tagged Task is not reused`.
  - Update `azure.mode "apply" creates one child task…` to expect title `Claude: work for #4182` when the config says so, and the description to contain `claude-run:<ID> 0.23 h` after the update.
  - Keep `a failed parent link, then a rerun: one task, linked once, hours added once` passing unchanged.
- [ ] **Step 3: Run** `npm test` — expected: new tests FAIL.
- [ ] **Step 4: Implement** `readLedger`, `writeLedger`, the WIQL and `update` changes, and the reuse/delta rules in `logRun`.
- [ ] **Step 5: Run** `npm test` — expected: all PASS.

### Task 3: Structured Azure log and the logged-time wording

**Files:**
- Modify: `harness/azure-log.mjs` (`entry`, `steps`, write after each step, stdout wording)
- Modify: `harness/render-review.mjs` (`loggedLine`)
- Modify: `test/fixtures/expected-review.txt`, `test/fixtures/review/azure-log-dry.json`, `test/fixtures/review/azure-log-apply.json`
- Test: `test/azure-log.test.mjs`, `test/render-review.test.mjs`, `test/e2e.test.mjs`

**Interfaces:**
- Produces in azure-log.json: `entry: { taskId: number|null, taskTitle: string, minutes, hours, date: 'YYYY-MM-DD', type: string|null, comment: string }` and `steps: [{ step, done: boolean }]` (done = executed and exit code 0); `commands` stays.
- Produces `loggedLine(log)`:
  - dry run: `Would log  <m> min on the child Task of #<workItem> (dry run).`
  - apply: `Logged  <m> min on Task #<taskId> under #<workItem>.`
  - error and missing file: unchanged.
- azure-log stdout first line: dry `Would log  <m> min (<h> h) on the child Task of #<wi> (dry run).`; apply `Logged  <m> min (<h> h) on Task #<id> under #<wi>.`; none `Logged  already on Task #<id> for this run. Nothing new was written.`

- [ ] **Step 1: Write the failing tests:** dry run fills `entry` with `taskId: null` and all `steps[].done` false; apply fills `entry.taskId` and marks done steps; `azure-log.json is written after each step` (make the fake fail at `timelog` and assert the saved file shows `create` and `link` done, `timelog` not done). Update the render-review and e2e expectations to the new wording.
- [ ] **Step 2: Run** `npm test` — expected: FAIL on the new assertions.
- [ ] **Step 3: Implement**: build `entry` from `plan.title` (create) or the reused Task's `System.Title`, `localDate(run.finishedAt)`, `az.timeLog.type` (null when off) and the Time Log comment; derive `steps` from `commands`; call `writeJson(azure-log.json)` inside `call()` after each exec. Update `loggedLine` and `main()` wording; update the three fixtures.
- [ ] **Step 4: Run** `npm test` — expected: all PASS.

### Task 4: Checker verdicts decide what counts as confirmed

**Files:**
- Modify: `harness/render-review.mjs` (`assess`, `render`, `renderRun`, new `readVerdicts`)
- Create: `test/fixtures/review/checker-report.md`, and a copy under `test/fixtures/runs/20261205-101500-4182/work/checker-report.md`
- Modify: `test/fixtures/expected-review.txt`
- Test: `test/render-review.test.mjs`, `test/e2e.test.mjs`

**Interfaces:**
- Produces: `readVerdicts(text: string) -> Map<checkId, 'confirmed'|'wrong'|'unverifiable'|'not-independent'>` — only lines matching exactly `/^verdict (\S+) (confirmed|wrong|unverifiable|not-independent)$/` count.
- Produces: `assess(findings, evidence, verdicts = new Map())` and `render({ ..., verdicts = new Map() })`. `renderRun` reads `runs/<id>/work/checker-report.md` (missing file = empty map).
- A number is confirmed only when its check exited 0 and `verdicts.get(checkId) === 'confirmed'`. Otherwise needsYou gets, in this order of precedence: the existing check problem (`failed`, `is missing`, `is not configured`); else `<label> was not confirmed: the checker marked check <id> <verdict>.`; else `<label> was not confirmed: no checker verdict for check <id>.`

- [ ] **Step 1: Write the failing tests:**
  - `a passing check counts only with a confirmed verdict`.
  - `not-independent puts the number under need you with the reason`.
  - `no verdict puts the number under need you`.
  - `a verdict line with other case or extra words does not count` (`Verdict q1-total Confirmed`, `verdict q1-total confirmed (see note)`) (Review Focus 4).
  - Update existing render tests to pass a `verdicts` map where they expect confirmed numbers, and the e2e/expected-review fixtures for the checker-report fixture.
- [ ] **Step 2: Run** `npm test` — expected: FAIL.
- [ ] **Step 3: Implement** `readVerdicts`, the new `assess` rule and the `renderRun` read.
- [ ] **Step 4: Run** `npm test` — expected: all PASS.

### Task 5: Agents, commands, config example and README

**Files:**
- Create: `.claude/agents/recomputer.md` (frontmatter `name: recomputer`, `tools: Read, Write, Bash`)
- Modify: `.claude/agents/analyst.md` (no recompute scripts; numbers.json keeps `source`), `.claude/agents/checker.md` (verdict lines first, exact format), `.claude/agents/writer.md` (confirmed = exit 0 and verdict confirmed), `.claude/agents/data-fetcher.md` (drop "bytes processed"; keep the cap)
- Modify: `.claude/commands/task.md` (pauses, recomputer step, `/task continue`), `.claude/commands/review.md` and `.claude/commands/log.md` (newest run that has review.txt / azure-log.json; /log reads `entry` and `steps`)
- Modify: `README.md` (time, one Task per work item, recomputer, verdicts, continue)
- Test: `test/claude-files.test.mjs`

Content each file must carry (spec sections 4, 5, 7, 8, 9):
- recomputer.md: reads work/*.sql, work/*.csv, fetch-log.md, contract.md, and numbers.json label/checkId/source only; never analysis.md or the analyst's scripts; writes `runs/<id>/work/recompute-<checkId>.mjs`, each reading the expected value from numbers.json at run time and exiting 0 only on a match; first line comment names the independent path; never queries a database — asks the lead for one more data-fetcher query when needed.
- checker.md: report starts with one line per check, exactly `verdict <checkId> confirmed|wrong|unverifiable|not-independent`, then the prose report.
- task.md: before every question to the engineer and every error stop, run `node harness/run-clock.mjs --run <id> pause --reason <contract|dictionary|review|stopped>`; run `... resume` when work continues. Step 6 runs the recomputer after the analyst and before checks.json. New section: `/task continue [run id]` picks the given run or the newest run without review.txt, runs `resume`, infers the next step from the files present (contract.md, work/*.csv, numbers.json, recompute-*.mjs, checks.json, evidence.json, work/checker-report.md, findings.json, azure-log.json, review.txt), never re-asks an approved Contract. The argument hint stays `#<work item> <request>`; "continue" is read from the request.
- review.md: newest run folder that has review.txt.
- log.md: newest run folder that has azure-log.json; the Time Log table and "Updated on Azure" read `entry` and `steps`, not command text.

- [ ] **Step 1: Write the failing test:** in `test/claude-files.test.mjs` add `recomputer: 'Read, Write, Bash'` to the expected agents.
- [ ] **Step 2: Run** `npm test` — expected: FAIL (`recomputer.md` missing).
- [ ] **Step 3: Write** recomputer.md and the edits above.
- [ ] **Step 4: Run** `npm test` and `npm run check-config` — expected: all PASS; check-config prints `Placeholders  23 listed in README.md, all used, none missing.`
- [ ] **Step 5: Manual check:** run `/task #1234 how many unique installs were there in November 2026` once in dry run; expect the review screen to show `on the child Task of #1234`, a minutes figure lower than elapsed, and the dashboard checks (if any) under need you as not independent.

The engineer changes one line in their own `config/workflow.config.json`: `"childTaskTitle": "Claude: work for #{workItem}"`, then commits the branch.
