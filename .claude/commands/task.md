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
where the reason is one of contract, dictionary, review, stopped or
clarity. When work continues, run node harness/run-clock.mjs --run <id>
resume. It prints nothing on success. Pausing twice or resuming with
nothing paused is harmless. Before step 2 creates the run there is no id
yet; start pausing once you have it. After step 9 the run is finished;
from then on only /task continue resumes it.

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
   of templates/lane-not-enabled.md and stop. Otherwise the lane is report,
   meeting or research.

   For the research lane only, now do the clarity step, before the Contract.
   First read: the work item text (az boards, read-only), the repo, earlier
   runs and config/dictionary/. Never ask what these already answer. Restate
   the request in your own words: what the engineer wants to know, why and
   for whom. Then ask one question at a time, each built on the last answer,
   with selectable choices where the options can be named. Run
   node harness/run-clock.mjs --run <id> pause --reason clarity before each
   question and resume after the answer. Stop only when every Contract field
   can be filled without a guess. Save every question and answer to
   runs/<id>/clarity.md. Decide the kind, Decision or Explain, from the
   answers; if unclear, ask. Never guess a scope.

4. Contract. Fill templates/contract.report.md or
   templates/contract.meeting.md with the request and save it to
   runs/<id>/contract.md. For research, fill templates/contract.research.md
   from the clarity answers instead; drop its trailing note about Kind from
   the saved contract, and for a Decision add the line "Options  {options}"
   under Question. A small task uses one line and one question
   instead, for example "Count signups for #4190 from the events table. The
   total must match the dashboard." Show the contract, then ask with
   selectable choices: "Yes" first, then "Change something". Wait. Do nothing
   else until the answer. On "Change something", edit and ask again.

5. Working. For the research lane, follow "Research lane" below instead of
   steps 5 to 8. Read config/dictionary/tables.md first. If a needed table
   is not listed, stop and say "Table <name> is not in the dictionary. Add
   it to config/dictionary/tables.md or approve a one-off."
   Show the data-fetcher's draft row (from config/dictionary/catalog.md,
   with its key check) and ask with choices: "Add to dictionary",
   "Approve a one-off", "Stop". On "Add to dictionary", append the row to
   config/dictionary/tables.md with Confirmed by set to the engineer and
   today's date, then continue. On "Approve a one-off", continue without
   adding it and list the table under Unverified in the packet. Missing
   metrics in metrics.md work the same way.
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

   For research, the steps in "Research lane" end here; step 9 follows.

9. Run node harness/azure-log.mjs --run <id> --finish (never add --apply;
   the engineer sets azure.mode). It finishes the run and logs its time. If it
   exits non-zero, show its error and next step and pause with reason
   stopped. Either way, then run node harness/render-review.mjs --run <id>.
   Print runs/<id>/review.txt verbatim as the last thing shown. Add nothing
   after it.

Research lane

Working. Split the Contract's question into sub-questions inside its scope,
and say how many. Run one researcher agent per sub-question in parallel; give
each the run id, its subId, its sub-question and runs/<id>/contract.md. Each
writes work/claims-<subId>.json and work/unknowns-<subId>.json and logs its
queries to its own work/search-log-<subId>.md. Sources save only through
node harness/save-source.mjs --run <id> --type <type> --ref <ref> --title
<title> --tier <tier> [--from <file>]. Connector text goes to a scratch file
runs/<id>/work/tmp-<subId>-<n>.txt passed with --from; save-source masks it
and removes the scratch file. The Azure DevOps tools can hang (see
docs/design/research-lane-spike.md): for a source whose tool a subagent
cannot reach, fetch the text yourself, write it to such a scratch file and
run save-source with --from; if the tool does not answer, name that source
as not searched. Merge the claims and unknowns into work/claims.json and
work/unknowns.json and set each claim's key. Any data claim goes through the
data-fetcher, analyst and recomputer as in the report lane; write it into
claims.json as { "id", "text", "kind": "data", "checkId" }, with the checkId
of its recompute. If the question proves misread or the scope must change,
stop and ask; never re-scope yourself. Status line, for example
"Working  3 of 5 sub-questions researched".

Checking. Write runs/<id>/checks.json with exactly these entries:
- per non-data claim: { "id": "<claimId>", "command":
  "node harness/check-claim.mjs --run <id> --claim <claimId>" }
- once: { "id": "done", "command":
  "node harness/check-claim.mjs --run <id> --done" }
- per data claim: a recompute entry whose id is that claim's checkId, as in
  step 6.
A Decision run passes done only with a claim with role against, or an
unknown with `against: true`, the unknown that records a search for
evidence against the recommended option that found none. Run
node harness/run-check.mjs --run <id>. If it prints "gate closed", read
runs/<id>/evidence.json, and for each failing claim run
node harness/check-claim.mjs --run <id> --claim <claimId> to see its
reasons. Send each failing claim with those reasons back to the researcher
that owns its sub-question (a data claim back to the recomputer), at most
twice. Never edit quotes, claims or check scripts yourself. Claims still
failing go under Unverified; then ask with choices: "Show the review"
first, then "Stop". Status line, for example "Checking  14 of 15 claims
matched their source".

Checker, writer, Google Doc. Run the checker agent as in step 7; it writes
one "verdict <claimId> <verdict>" line per claim and number. Then run the
writer agent with templates/brief.research.md to write findings.json and
packet.md. Then load the google-workspace skill. Title the doc
"<packet title> (run <runId>)". Before creating it, search Drive for that
exact title. If it is found, that doc is the one to update: update it from
packet.md and save its { "id", "url" } to runs/<id>/doc.json. Otherwise
create a private Google Doc from packet.md in the engineer's Drive and save
{ "id", "url" } to runs/<id>/doc.json. Never share, move or trash it;
sharing and trashing Drive files are blocked by the project settings. On a
rerun, update the same doc. If updating needs the Google Docs editor
connector and it is not available, save { "id", "url", "error": "not
updated: Google Docs connector is off" } and never create a second doc. If
creating it fails, save { "error": "<what stopped>" } and carry on; the
review screen shows it. Then step 9.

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
   and review.txt (step 9). For a research run the files are, in order:
   clarity.md, contract.md, work/sources/ with sources.json,
   work/claims.json (Working), checks.json, evidence.json,
   work/checker-report.md, packet.md, doc.json (Research lane), then
   azure-log.json and review.txt (step 9). A doc.json that holds { "error" }
   counts as missing, so the next step is the Google Doc again. If every
   file is present but azure-log.json has an error, the next step is step 9.
   If clarity.md exists but contract.md does not, resume the clarity step:
   re-read clarity.md, ask only the questions still unanswered, then go on
   to the Contract.
3. If nothing is missing and azure-log.json has no error, print "Run <id> is
   complete. Reopen it with /review <id>." and stop without resuming.
4. Otherwise run node harness/run-clock.mjs --run <id> resume --continue,
   say which step you resume at in one status line, and carry on from it.
   If the run stops again before step 9, pause with reason stopped.
5. Never ask again for a Contract the engineer already approved: the Contract
   is approved once anything else exists under runs/<id>/work/. If only
   contract.md exists, it was saved but not approved, so show it and ask
   (step 4). Pause the clock before any new question, as above.
