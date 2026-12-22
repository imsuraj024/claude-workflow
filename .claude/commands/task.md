---
description: Start any task from an Azure work item. Proposes the lane and size, shows the contract, then works, checks and logs.
argument-hint: "#<work item> <request>"
---

Request: $ARGUMENTS

Follow these steps in order. Use the words Contract, Working, Checking, Review
and Logged, and the screen rules in CLAUDE.md. Show one plain status line per
state change, such as "Contract  approved" or "Checking  2 of 3 numbers
recomputed". Every error says what stopped and the one next step.

Time. Only Claude's working time is logged. Before every question to the
engineer and before every error stop, run
node harness/run-clock.mjs --run <id> pause --reason <reason>
where the reason is one of contract, dictionary, review or stopped. When work
continues, run node harness/run-clock.mjs --run <id> resume. It prints nothing
on success. Pausing twice or resuming with nothing paused is harmless. Before
step 2 creates the run there is no id yet; start pausing once you have it.
After step 9 the run is finished; from then on only /task continue resumes
it.

If the request starts with the word "continue" ("continue", "continue <run
id>"), follow "Continue a run" at the end instead of the steps.

1. Parse "#<digits>" from the request. If there is none, print exactly
   "No work item. Add the number first: /task #1234 your request" and stop.

2. Propose the lane (report, meeting, research, bug or development) and the
   size (small, medium or large) from the request, using the size
   definitions in config/workflow.config.json under triage. If they are still
   placeholders, use medium. Then run:
   node harness/new-run.mjs --work-item <n> --lane <lane> --size <size>
   and keep the run id it prints.

3. If new-run exits with code 3, the lane is not enabled: print the contents
   of templates/lane-not-enabled.md and stop. Otherwise the lane is report or
   meeting.

4. Contract. Fill templates/contract.report.md or
   templates/contract.meeting.md with the request and save it to
   runs/<id>/contract.md. A small task uses one line and one question
   instead, for example "Count signups for #4190 from the events table. The
   total must match the dashboard." Show the contract, then ask with
   selectable choices: "Yes" first, then "Change something". Wait. Do nothing
   else until the answer. On "Change something", edit and ask again.

5. Working. Read config/dictionary/tables.md first. If a needed table is not
   listed, stop and say "Table <name> is not in the dictionary. Add it to
   config/dictionary/tables.md or approve a one-off." Show the data-fetcher's
   draft row (from config/dictionary/catalog.md, with its key check) and ask
   with choices: "Add to dictionary", "Approve a one-off", "Stop". On "Add
   to dictionary", append the row to config/dictionary/tables.md with
   Confirmed by set to the engineer and today's date, then continue. On
   "Approve a one-off", continue without adding it and list the table under
   Unverified in the packet. Missing metrics in metrics.md work the same way.
   Then follow the lane:
   - report: data-fetcher fetches, analyst processes and analyzes.
   - meeting: frame the decision, data-fetcher pulls the data, analyst states
     the facts and ties each question to a data point and to the answer that
     would change the decision.
   Save everything under runs/<id>/work/. If the request touches
   authentication, payments, migrations or schemas, stop and ask before
   changing anything.

6. Checking. Run the recomputer agent after the analyst. It reads only the
   data-fetcher's work/NN-*.sql and work/NN-*.csv, fetch-log.md and
   contract.md, and only the label, checkId and source of each number in
   numbers.json; never analysis.md, work/analysis-* or the analyst's scripts.
   It writes runs/<id>/work/recompute-<checkId>.mjs. If it asks for
   one more query, have the data-fetcher run it, then run the recomputer
   again. Then write runs/<id>/checks.json as [{ "id", "command" }]: for every
   number in the output, one command that exits 0 only if the independent
   recomputation matches (usually node runs/<id>/work/recompute-<checkId>.mjs;
   commands run from the project root with RUN_DIR set to the run folder).
   Run node harness/run-check.mjs --run <id>. If it prints "gate closed", read
   runs/<id>/evidence.json, rework the failed checks and run it again, at most
   twice. Rework goes back to the recomputer, or to the analyst when the
   number itself is wrong; never edit recompute-*.mjs yourself. A check that
   is not configured cannot be fixed by rework. If the baseline check failed,
   do not rework: stop and report the baseline failures. After the second
   rework, or when only unconfigured checks remain, stop and ask with
   choices: "Show the review" first, then "Stop".

7. Run the checker agent on the run. It reads only, tries to disprove each
   claim, and reports confirmed, wrong, unverifiable or not-independent. Save
   its report to runs/<id>/work/checker-report.md; it starts with one line
   "verdict <checkId> <verdict>" per check. A number counts as confirmed only
   when its check exited 0 and that line says confirmed. It never edits and
   never sets a gate.

8. Run the writer agent to write runs/<id>/findings.json and
   runs/<id>/packet.md from templates/brief.md.

9. Run node harness/azure-log.mjs --run <id> --finish (never add --apply;
   the engineer sets azure.mode). It finishes the run and logs its time. If it
   exits non-zero, show its error and next step and pause with reason
   stopped. Either way, then run node harness/render-review.mjs --run <id>.
   Print runs/<id>/review.txt verbatim as the last thing shown. Add nothing
   after it.

Continue a run

/task continue [run id] picks up a run that stopped or was abandoned.

1. Use the given run id. Otherwise use the newest run that has no review.txt:
   list the folders in runs/, keep only names shaped like a run id (8 digits,
   a dash, 6 digits, a dash, then the work item), and take the last one in
   sorted order. If every run has a review, print "No run to continue. Start
   one with /task #1234 your request." and stop.
2. Work out the next step first. Look at which files exist in runs/<id>/
   and take the first step whose output is missing: contract.md (step 4),
   work/NN-*.csv (step 5), numbers.json (step 5, analyst), recompute-*.mjs
   (step 6, recomputer), checks.json and evidence.json (step 6),
   work/checker-report.md (step 7), findings.json (step 8), azure-log.json
   and review.txt (step 9). If every file is present but azure-log.json has
   an error, the next step is step 9.
3. If nothing is missing and azure-log.json has no error, print "Run <id> is
   complete. Reopen it with /review <id>." and stop without resuming.
4. Otherwise run node harness/run-clock.mjs --run <id> resume --continue, say which step
   you resume at in one status line, and carry on from it. If the run stops
   again before step 9, pause with reason stopped.
5. Never ask again for a Contract the engineer already approved: the Contract
   is approved once anything else exists under runs/<id>/work/. If only
   contract.md exists, it was saved but not approved, so show it and ask
   (step 4). Pause the clock before any new question, as above.
