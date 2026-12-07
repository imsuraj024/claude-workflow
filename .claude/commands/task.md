---
description: Start any task from an Azure work item. Proposes the lane and size, shows the contract, then works, checks and logs.
argument-hint: "#<work item> <request>"
---

Request: $ARGUMENTS

Follow these steps in order. Use the words Contract, Working, Checking, Review
and Logged, and the screen rules in CLAUDE.md. Show one plain status line per
state change, such as "Contract  approved" or "Checking  2 of 3 numbers
recomputed". Every error says what stopped and the one next step.

1. Parse "#<digits>" from the request. If there is none, print exactly
   "No work item. Add the number first: /task #1234 your request" and stop.

2. Propose the lane (report, meeting, research, bug or development) and the
   size (small, medium or large) from the request, using the size definitions
   in config/workflow.config.json under triage. If they are still placeholders,
   use medium. Then run:
   node harness/new-run.mjs --work-item <n> --lane <lane> --size <size>
   and keep the run id it prints.

3. If new-run exits with code 3, the lane is not enabled: print the contents of
   templates/lane-not-enabled.md and stop. Otherwise the lane is report or
   meeting.

4. Contract. Fill templates/contract.report.md or templates/contract.meeting.md
   with the request and save it to runs/<id>/contract.md. A small task uses one
   line and one question instead, for example "Count signups for #4190 from
   the events table. The total must match the dashboard." Show the contract,
   then ask with selectable choices: "Yes" first, then "Change something".
   Wait. Do nothing else until the answer. On "Change something", edit and
   ask again.

5. Working. Read config/dictionary/tables.md first. If a needed table is not
   listed, stop and say "Table <name> is not in the dictionary. Add it to
   config/dictionary/tables.md or approve a one-off." Show the data-fetcher's
   draft row (from config/dictionary/catalog.md, with its key check) and ask
   with choices: "Add to dictionary", "Approve a one-off", "Stop". On "Add to
   dictionary", append the row to config/dictionary/tables.md with Confirmed by
   set to the engineer and today's date, then continue. On "Approve a one-off",
   continue without adding it and list the table under Unverified in the
   packet. Missing metrics in metrics.md work the same way. Then follow the lane:
   - report: data-fetcher fetches, analyst processes and analyzes.
   - meeting: frame the decision, data-fetcher pulls the data, analyst states
     the facts and ties each question to a data point and to the answer that
     would change the decision.
   Save everything under runs/<id>/work/. If the request touches
   authentication, payments, migrations or schemas, stop and ask before
   changing anything.

6. Checking. Write runs/<id>/checks.json as [{ "id", "command" }]: for every
   number in the output, one command that exits 0 only if an independent
   recomputation matches (usually node runs/<id>/work/recompute-<checkId>.mjs;
   commands run from the project root with RUN_DIR set to the run folder).
   Run node harness/run-check.mjs --run <id>. If it prints "gate closed", read
   runs/<id>/evidence.json, rework the failed checks and run it again, at most
   twice. A check that is not configured cannot be fixed by rework. If the
   baseline check failed, do not rework: stop and report the baseline
   failures. After the second rework, or when only unconfigured checks remain,
   stop and ask with choices: "Show the review" first, then "Stop".

7. Run the checker agent on the run. It reads only, tries to disprove each
   claim, and reports confirmed, wrong or unverifiable. Save its report to
   runs/<id>/work/checker-report.md. It never edits and never sets a gate.

8. Run the writer agent to write runs/<id>/findings.json and
   runs/<id>/packet.md from templates/brief.md. Then set finishedAt in
   runs/<id>/run.json to the current time in ISO 8601 and change nothing else
   in that file.

9. Run node harness/azure-log.mjs --run <id> (never add --apply; the engineer
   sets azure.mode), then node harness/render-review.mjs --run <id>. Print
   runs/<id>/review.txt verbatim as the last thing shown. Add nothing after
   it.
