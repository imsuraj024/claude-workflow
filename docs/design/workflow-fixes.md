# Fixes to /task, /review and /log

Status: draft for the engineer's approval, 2026-12-21. Comes from the
challenge of the three commands on 2026-12-21, with evidence from run
20261221-135407-1234. docs/design.md is never edited.

## 1. Intent

Make the review screen and the Azure time trustworthy enough that a number
on the screen can go into a leadership report and the logged time can stand
under the engineer's name.

## 2. Decisions by the engineer (2026-12-21)

- Logged time is Claude's working time only. Time spent waiting for the
  engineer is not logged.
- One child Task per work item, shared by every run on it.
- The playback for both, and for the confirmation fix (section 5), "looks
  right".

## 3. Goals, non-goals, anti-goals

Goals

- Logged minutes exclude every wait for the engineer.
- One "Claude" child Task per work item; Completed Work is the sum of the
  runs; a rerun never counts twice.
- "X of Y numbers confirmed" counts only numbers recomputed independently
  and not doubted by the checker.
- /review and /log skip abandoned runs; a stopped run can be continued.

Non-goals

- The research lane (docs/design/research-lane.md, separate).
- Changing the SQL guard.
- Changing how the engineer logs their own time.

Anti-goals

- A wait logged as Claude's time.
- Two child Tasks for one work item created by the workflow.
- Hours added twice for one run.
- A number shown as confirmed while the checker said it was not
  independent or unverifiable.

## 4. Working time

Approaches considered

| Approach | Trade-off | Decision |
|---|---|---|
| Record pauses around every wait, subtract them | Depends on /task calling the script at each wait | Chosen |
| Sum tool and agent durations | Not available to the harness | No |
| Engineer types the time | Not measured; defeats the purpose | No |

Design

- New `harness/run-clock.mjs --run <id> pause --reason <word>` and
  `... resume`. They add to `run.json` a list
  `pauses: [{ "from", "to", "reason" }]`. Only this script writes it.
- /task (task.md) calls pause before every question to the engineer and
  every stop: the Contract question, dictionary choices, the "Show the
  review / Stop" question, and any error stop (for example an expired
  BigQuery sign-in). It calls resume when work continues.
- `measure()` (harness/lib/azure.mjs) returns elapsed time minus closed
  pauses, rounded up to the minute as today.
- An open pause at logging time stops azure-log with "Pause open since
  <time>. Continue the run with /task continue <runId>." The error is also
  written to azure-log.json, so the review and /log show it. Nothing is
  guessed.
- The run-clock CLI accepts only the reasons contract, dictionary, review
  and stopped. (Final review, 2026-12-21.)
- A pause while a run is stopped overnight stays open until the run
  continues, so the night is not logged.

- Working time is the sum of work segments: a segment opens at new-run or
  resume and closes at pause or when /task step 9 runs
  `azure-log.mjs --finish`. Only that step moves `finishedAt`, so work done
  after `/task continue` is counted; a /log retry ("Finish logging") reuses
  the stored `finishedAt` and never re-times the run. The ledger (section 6)
  logs only the change. (Claude's call, tightened after the final review.)

Example: run 20261221-135407-1234 logged 7 min; with its waits removed it
would have been about 4 min.

## 5. Independent confirmation

- New agent `.claude/agents/recomputer.md` (tools: Read, Write, Bash) writes
  the recompute scripts. It reads the saved data (work/*.sql, work/*.csv),
  fetch-log.md, the contract, and numbers.json label, checkId and source. It
  never reads analysis.md or the analyst's scripts. Each script must use a
  different saved result or a different calculation than the number's
  source, and say which in a first-line comment.
- The recomputer never queries a database. When a number has no
  independent path in the saved data, it asks the lead for one more query,
  which the data-fetcher runs under its usual rules (guard shapes,
  fetch-log). The script reads the expected value from numbers.json when it
  runs; the agent is told not to copy values into scripts. (Claude's call.)
- The analyst no longer writes recompute scripts; it writes numbers.json
  with a source per number, as today.
- The checker's report starts with one machine-readable line per check:
  `verdict <checkId> confirmed|wrong|unverifiable|not-independent`. The lead
  saves the report verbatim, as today.
- render-review.mjs reads those lines. A number counts as confirmed only
  when its check exited 0 in evidence.json and its verdict is confirmed.
  Any other verdict, or no verdict, puts it under "need you" with the reason.
- The writer applies the same rule to the packet: only confirmed numbers in
  Current state; the rest under Unverified with the checker's reason.

Example: run 20261221-135407-1234 would have shown "7 of 10 numbers were
recomputed from scratch and confirmed", with the three dashboard checks
listed as not independent.

## 6. One Task per work item

- azure-log finds the child Task under the work item by the
  `claude-assisted` tag, whatever run created it, and reuses it. It creates
  one only when none exists.
- The default title becomes "Claude: work for #{workItem}"
  (`azure.childTaskTitle`), since runs of different lanes share it.
- The Task description keeps one ledger line per run:
  `claude-run:<runId> <hours> h`. A run adds its line; a rerun of the same
  run replaces its own line.
- Completed Work goes up by the change in this run's ledger hours (new
  minus previous for this run, 0 on a first run). Remaining Work goes down
  by the same change, never below 0, and stays empty when empty, as today.
- Time Log entries stay one per run on the shared Task, with the fixed id
  `claude-run-<runId>`, so a rerun replaces its entry.
- Which Task: the lowest id among tagged Tasks under the work item that is
  not Removed. Its State is never changed. The title is set only when the
  Task is created; a reused Task keeps its title. (Claude's call.)
- The ledger lines live in a block of their own in the description; text
  the engineer writes outside that block is kept. The half-created-Task
  marker is read from the ledger lines. (Claude's call.)
- The engineer's local config still says "Claude: {lane} for #{workItem}";
  the engineer changes that one line, since Claude does not edit the local
  config.
- The existing recovery for a half-created Task (found by its marker before
  linking, commit 46b047e) keeps working.
- No migration: on the engineer's machine no run has written to Azure yet.

## 7. Structured Azure log

- azure-log.json gains `entry: { "taskId", "taskTitle", "minutes", "hours",
  "date", "type", "comment" }` and a `steps` list with
  `{ "step", "done": true|false }`, next to the raw commands.
- /log reads these fields instead of parsing az command text.
- azure-log.json is rewritten after every step, so a half-failed apply shows
  which steps are done. In dry run, `entry` is filled with `taskId: null`
  and every step has `done: false`. Read steps are marked done too but /log
  does not show them. `/log <run id> commands` keeps the raw view.
  (Claude's call.)
- The review screen line becomes "Would log 4 min on the child Task of
  #1234" (dry run) or "Logged 4 min on Task #155300 under #1234" (apply).

## 8. Abandoned and stopped runs

- /review picks the newest run that has review.txt; /log the newest run that
  has azure-log.json. A run id given explicitly is used as given.
- New `/task continue [run id]` (in task.md): picks the given run or the
  newest unfinished one, closes its open pause, works out the next step from
  the files present (contract.md, work/, checks.json, evidence.json,
  findings.json, azure-log.json, review.txt), and carries on from there.
  It never redoes an approved Contract.

## 9. Data-fetcher rule that cannot be met

data-fetcher.md asks for bytes processed per BigQuery query, but the only
allowed query shape prints CSV, which has no bytes. The rule is removed;
`--maximum_bytes_billed` still caps every query. (Claude's call: smaller than
adding a dry-run shape to the SQL guard.)

## 10. Files

- New: harness/run-clock.mjs, .claude/agents/recomputer.md.
- Changed: harness/lib/azure.mjs (measure, ledger), harness/azure-log.mjs
  (reuse Task, ledger, structured entry), harness/render-review.mjs
  (verdicts, wording), .claude/commands/task.md (pauses, recomputer step,
  continue), .claude/commands/log.md and review.md (newest finished run,
  structured fields), .claude/agents/analyst.md, checker.md, writer.md,
  data-fetcher.md, config/workflow.config.example.json (title), README.md.
- Tests: run-clock (pause, resume, open pause); measure with pauses and with
  an open pause; azure-log reuses an existing tagged Task, adds a ledger
  line, replaces it on rerun, adds the right delta to Completed Work,
  creates only when none exists; render-review counts only confirmed
  verdicts and lists the rest; claude-files learns the recomputer agent;
  fixture expected-review.txt updated for the new wording.

## 11. Risks

- [Likely] /task may miss a pause call at some wait; that wait would be
  logged. The open-pause stop catches a missing resume, not a missing pause.
- [Certain] Waits /task cannot see are logged: Claude Code permission
  prompts, and a session closed or crashed mid-wait. Accepted by the
  engineer (2026-12-21) as a small over-count; no automatic gap cap, since a
  cap could cut real long work.
- [Certain] The checker's verdict lines must follow the exact format, or the
  number counts as unconfirmed. That fails safe.
- [Certain] Changing the title default affects new Tasks only.

## 12. Calls made by Claude, for the engineer to check

- Ledger in the Task description to make reruns safe.
- Title "Claude: work for #{workItem}".
- Recompute scripts by a new recomputer agent rather than the checker.
- Checker verdicts as machine-readable lines in its saved report.
- /task continue inferring the next step from the files present.
- Removing the bytes-processed rule instead of widening the SQL guard.

## 13. Build record (2026-12-21 to 2026-12-22)

Built subagent-driven in 5 tasks, each reviewed, then a whole-change review,
one fix wave, and one parked finding fixed with the engineer's approval.
Commit 001f38c on guardrails-tightening; 120 tests pass. Manual dry run
20261222-043947-1234 passed end to end.

Decisions Claude made during the build, each with its cost if wrong

| Decision | Why | Cost if wrong |
|---|---|---|
| No commits during the build; per-task snapshots in the git index | Project forbids Claude commits | None; the index is reversible |
| The old "raised once" test rewritten to ledger semantics | Section 6 replaces raise-to-measured with a delta | One test |
| A bare legacy marker `claude-run:<id>` without hours reads as 0 h | No legacy Tasks exist (no apply run yet) | Double count on a legacy Task; none exist |
| The azure-timelog test fake fixed to store `--description` | Needed for the suite with the new update step | One test helper |
| The 777 test uses a ledger line with hours; the state test allows only the Removed filter | Follow the ledger rule and section 6 | Test wording |
| test/fixtures/workflow.config.unconfigured.json keeps the old title | Mirrors an older engineer config; config.test asserts it | None |
| Only /task step 9 (`azure-log --finish`) moves finishedAt; /log retries re-log the stored figure | Closes the whole-change review's critical finding in the harness | A continued run must reach step 9 to count extra time |
| run-clock accepts only contract, dictionary, review, stopped | A wait must never count as work | A new wait kind needs a code change |
| Cheap Markdown minors included in the single fix wave | Same files as the must-fixes | Slightly larger fix diff |
| Time paragraph: "After step 9 the run is finished; from then on only /task continue resumes it" | Mid-run resumes after questions are still needed | None |
| An error before the az steps replaces entry and steps in azure-log.json, keeping taskId | The error is the current truth; Task recovery keeps working | /log shows only the error until the next successful log |
| A bare `/task continue` skips a run whose step 9 errored; the error names the run id | It already has review.txt | The engineer types the id |
| Stray resume after a finished run refused unless `resume --continue` (engineer approved 2026-12-22) | Closed an unbounded overcount path | None known |

Deferred findings still open (small; none blocks use)

- Tests: no direct measure tests for an open finished pause or clipping at
  finishedAt; open-pause test is not end to end; no tests for Remaining Work
  reduced by the delta on a second run, falling ledger hours, the dry-run
  update description, the apply and none stdout lines of azure-log, the
  renderRun path with no checker-report.md, or the Markdown contracts
  (verdict format, run-clock forms, entry fields).
- measure has no guard against an invalid pause timestamp (only run-clock
  writes pauses, with ISO times).
- A previous Task later set to Removed is still reused.
- The ledger merge expression is repeated in the create path.
- The description read-modify-write has no revision check (concurrent runs).
- entry.type shows the Time Log type placeholder when Time Log is on but
  unconfigured; entry.taskId goes stale after a failed link on a reused Task;
  entry.comment is built separately from the posted comment.
- The review line says "Logged" when nothing new was written.
- renderRun has a long one-line try/catch.
- README's /task continue row omits "error means step 9 again" and
  "complete, stop"; data-fetcher.md has one 80-column line; checker.md has a
  stray short line; task.md says resume prints nothing, while a plain resume
  on a finished run now exits 2.

Fixed during the build: run-clock rejects reason finished; the CLI test uses
an absolute path; writer.md wording, the checker's reason and the duplicate
rule; the checker example at column 0; "/task continue" only when the request
starts with continue; log.md falls back to the raw view for an old
azure-log.json.
