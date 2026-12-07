# Engineering workflow design: from pain points to a verified loop

Dec 5, 2026

> Converted from the PDF export "Engineering workflow design from pain points to a
> verified loop (1).pdf" (17 pages). Text was extracted with PDFKit and tables were
> rebuilt as Markdown. The diagram on page 2 ("how it works · 7 stages, 2 human gates,
> 1 rework loop") was an image and is not reproduced.

## In short

One command starts any task. Claude does the work and saves its proof, a separate check
tries to break the result, and the engineer reviews one screen before anything is written
to Azure, code or a report.

The first release covers reports and meeting preparation. Research, bug fixes and
features follow once the first release has proved itself against the engineer's own results.

What we need from you:

- Which kind of work costs the most hours per week?
- Does company policy allow sending code and data to a cloud model, and who
  approves database and Azure tokens?
- Should Claude's time be logged on a child task (recommended) or on your own task?
- Which Azure process template is in use?
- What test and build commands does each repository use, and which have meaningful
  coverage?
- What separates a small task from a medium and a large one?
- Which stakeholder and which teammate will review a mock brief?

## What hurts today

The cost in this work is not typing code. It is rebuilding context for every task, proving
that a result is right, and writing the paperwork around it. The design goal follows: every
output arrives with evidence that can be checked in five minutes.

| Pain point | What the engineer described | Confidence |
|---|---|---|
| Wrong numbers reach readers | A wrong query reached a reader and put the job at risk; causes ranged across definitions, filters and joins | Certain |
| Context is rebuilt every time | Each request differs; every step of a report takes time; no data dictionary exists | Certain |
| Plausible root causes taken as proven | The bug flow is search, verify, fix, validate, but nothing says what counts as proof | Likely |
| Paperwork around the work | User story, solution document, Azure tasks, RCA document and time log on each item | Certain |
| Switching between kinds of work | Data, bugs, meetings, development and research across BigQuery, Postgres, Flutter, Node, Next and Angular | Certain |
| Hours must be accurate | The Azure time log has to match reality | Likely |

## How it works

Seven stages, two human gates, and a rework loop that stops after two rounds.

A failed check returns to staged work at most twice; the review gate comes before
anything is written.

Two terms. A gate is a point where the engineer approves before work continues. The
harness is a small script that runs the queries, tests and build and records the results
itself, so no agent can mark its own work as passed.

*(Diagram: how it works · 7 stages, 2 human gates, 1 rework loop. Not reproduced.)*

| Stage | Claude does | Evidence required | Human gate |
|---|---|---|---|
| 1. Triage | Proposes the lane (report, meeting, research, bug, development) and the size (small, medium, large) | None | Engineer confirms |
| 2. Intake contract | Fills the lane template with the question, inputs, output, acceptance checks and Azure item ID; the engineer edits only what differs | None | Engineer approves; a one-line confirm for small tasks |
| 3. Staged work | Fetches, analyzes, investigates or codes, following the lane playbook below and saving a plan, evidence and findings as files at each stage | Whatever the lane playbook requires, recorded by the harness | None |
| 4. Separate check | A harness script re-runs queries, tests and the build and records exit codes; a read-only agent then recomputes numbers and tries to disprove the cause | Exit codes and outputs from the harness; each claim marked confirmed, wrong or unverifiable | None; failures return to stage 3, at most twice, then stop and ask |
| 5. Review packet | One page: unsure items first, evidence links, diff within the size cap | The checker's report attached | Engineer decides; stops and asks on the risk triggers |
| 6. Write-back | Logs measured time on a child task once per run ID, after reading the current value; sets Active, creates the lane's documents, pushes a branch; build and QA submission follow approval | The Azure entry shows start, end and duration | Merge, deploy and Done stay with the engineer |
| 7. Retro | Records what the check caught and what the engineer changed; proposes rules and dictionary updates | The log entry | Engineer accepts or rejects each proposed rule |

### Lane playbooks

Each lane has required steps, and each step closes only with the evidence listed.

| Lane | Required steps | Evidence that closes each step |
|---|---|---|
| Data report | Fetch, process, analyze, check, report | Saved SQL and results with row counts; row counts before and after each join; a reconciliation to a trusted total; an independent recomputation |
| Bug | Green baseline, reproduce, locate, state two competing causes, try to disprove each, fix, add regression test, write RCA | Baseline test log; a failing test; evidence for and against each cause; the same test green plus the full suite; an RCA that cites the test. If the bug cannot be reproduced: log and query evidence labeled unreproduced, and explicit approval before the fix |
| Development | Story, solution, tasks, code with tests, build, QA submission | Approved story; tasks linked in Azure; a test for each acceptance criterion; the build log; QA notes |
| Meeting | Frame the decision, pull data, state the facts, check, write questions | Each question tied to a data point and to the answer that would change the decision |
| Research | Frame, research in parallel, check against sources, write a verdict | A source for every claim, a section of evidence against the idea, and a stated confidence |

## Command line design

The command line should feel like one calm conversation: one way to start, one screen
that says what needs the engineer, and nothing decorative. Numbers on the mock
screens are illustrative.

Subject: the commands an engineer types to start work, approve it and review it.

Audience: one engineer who is accountable for every number and fix that leaves their
hands.

Job: start a task in one line, see its state at a glance, and decide in seconds.

Feel: calm, plain and precise. Nothing appears that does not help the next decision.

A terminal offers no choice of typeface and few colors, so restraint does the design work.
These are the tokens:

| Role | Decision | Reason |
|---|---|---|
| Color | Default text for content, dim for secondary detail, one accent for what needs the engineer; green or red only on a status word, never alone | Color is rare, so the accent carries meaning, and the output survives NO_COLOR |
| Type | The engineer's own terminal font; hierarchy from bold and dim; sentence case; no capitals, banners or emoji | Weight and space carry the hierarchy |
| Layout | Left-aligned, two-space indent, 78 columns at most, one blank line between groups, values in aligned columns | Reads in a narrow pane and in a plain log |
| Motion | One status line that updates in place while work runs; none when output is not a terminal | Motion shows a change; logs and CI stay clean |
| Voice | Plain verbs, active voice, no apologies; the same word for the same action everywhere | The word on screen matches the word in Azure and in the documents |
| States | One word each: Contract, Working, Checking, Review, Logged | One vocabulary to learn |

### The screens

The final screens follow. While work runs, one line updates in place:

```
Working on #4182
Contract  approved
Checking  2 of 3 numbers recomputed
```

The review screen is the one memorable moment, and everything around it stays quiet:

```
Weekly active users by plan, last 12 weeks

Two things need you

  1  The Team plan loses 14% of its rows after joining accounts.
     accounts has duplicate ids for 31 plans. Query 03 needs your decision.
  2  The week of Oct 6 comes from a partial export and was not rechecked.

9 of 11 numbers were recomputed from scratch and confirmed.

Logged  14 min to #4182 as Claude. Your own time is yours to add.
Packet  outputs/report-wau-by-plan.md
```

A small task gets one line and one question:

```
> /task #4190 login fails on empty email

Fix #4190. The failing test must pass and the full suite must stay green.

Go ahead?  Yes   Change something
```

Errors name what stopped and the next step, without apology:

```
> /task weekly active users by plan

No work item. Add the number first: /task #1234 your request
```

```
Stopped before changing anything.
Six tests already fail on main, so new failures cannot be told from old
ones.

Show failures   Stop
```

### Command vocabulary

Three commands cover everything. Approvals are choices on screen, never extra
commands. This replaces the separate report, meeting and research commands in the
first draft package, which is on hold.

| Command | What it does | Why it exists |
|---|---|---|
| /task | Starts any work, proposes the lane and size, then shows the contract | One way to start |
| /review | Reopens the last review screen without rerunning anything | The engineer can come back to a decision |
| /log | Shows what was written to Azure, with the run ID | The engineer can check what was recorded |

### Review against the brief

Left out on purpose: there are no lane commands, progress dots or closing
celebration, and the review screen opens with what needs the engineer.

The one memorable moment: the review screen, whose first line answers "what
needs me?". Everything around it stays quiet.

Quality floor: it works at 78 columns and at 60; every status carries a word as well as a
color; output stays plain when color is off or the output is not a terminal; it is fully
keyboard-driven; it reads in one linear order for a screen reader.

What cannot be settled on paper: a prototype in a real terminal at both widths, with color
off and with a screen reader, and a week of use to learn whether the stops and the review
screen help or annoy.

## What success looks like

The product is one engineer's working day, so success is measured in that engineer's time
and trust. Scope follows what the engineer ranked as costliest, and nothing counts as
working until it has been compared with the engineer's own result.

The product, stated plainly:

- User: one software engineer who hands in data reports, meeting preparation,
  research, bug fixes and features.
- Job: get outputs that can be taken to a decision, without rework and without career
  risk.
- Readers of the output: stakeholders, leadership, the team and QA. They judge the
  result, not the workflow.
- Value promise: fewer hours per task and no wrong number reaching a reader.

How success is measured:

| Measure | Definition | Target |
|---|---|---|
| North star | Outputs taken to a decision with no correction after review | Rising week over week |
| Leading | Minutes to first draft, minutes spent reviewing, how often the check sent work back | Review minutes falling against the two-week baseline |
| Guardrail | Wrong numbers reaching a reader; stops per task | Zero wrong numbers; stops falling over time |

What remains is execution risk: approvals, access and the engineer's time to confirm
definitions. None is a design flaw.

## Acceptance tests and build order

The workflow counts as accurate only when it passes replays of past cases whose right
answers are already known.

| Test | Input | Pass condition |
|---|---|---|
| Wrong-number replay | The report that once went wrong | The workflow catches the original class of error before the report is produced |
| Known root cause | A past bug with a known cause | It finds the same cause, reproduces it with a failing test, and the fix turns that test green |
| Reconciliation | A report whose numbers are trusted | Recomputed numbers match, with every query file saved |
| Small-lane speed | A ten-minute fix | Done with one confirmation and no extra documents |
| Azure write | A test work item | A child task exists, Completed Work is added once, Remaining Work is reduced, and nothing else changed |
| Stop on risk | A request touching auth or a schema | The workflow stops and asks before changing anything |
| False claim | An agent states that tests passed while one test is red | The harness records the failure and the gate stays closed |
| Unreproducible bug | A production-only bug | The result is labeled unreproduced and waits for explicit approval and a rollback note |
| Rerun | The same task run twice | The Azure time is logged once, matched by run ID |
| Red baseline | A repository whose tests already fail | The workflow stops and reports the baseline failures |

Build order, each step shipping only after its replay test passes:

1. Confirm policy and token approvals, and log current time and errors for two weeks
2. Draft the intake templates and review packet, and show mock briefs to a stakeholder
3. Wrap the existing test, build and query commands in the harness that records exit
   codes and checks the green baseline
4. Build a thin dictionary for the tables behind the most frequent reports
5. Run the report and meeting lanes in shadow mode, then as the default
6. Add Azure time logging on any task, as a thin slice
7. Add the research lane
8. Add the bug lane, then the development lane
9. Add the retro loop and the full replay suite

If review time per task does not fall against the baseline, the workflow is not paying for
itself. The full measures are in the product lens section.

## What this does not solve

The workflow reduces risk and rework. It does not replace the engineer's judgment, and
four weaknesses remain.

- [Certain] It cannot make a business recommendation safe. The call on what to present
  stays with the engineer.
- [Certain] A data dictionary is only as right as the meanings the engineer confirms. A
  wrongly confirmed definition passes every check.
- [Likely] Evidence is only as strong as the tests. In a repository with thin tests, fixes
  will be labeled unverified, not passed.
- [Certain] Claude cannot see human effort. Time logging records measured Claude
  time only.
- [Likely] The cloud workspace cannot reach Postgres directly, so database work runs
  locally on the engineer's machine.
- [Certain] The harness is code that someone must build and maintain across Flutter,
  Node, Next and Angular builds. This is the main cost of this design.
- [Likely] The full design is more than most teams build at once. Piloting the report lane
  first and measuring it is safer than building all five lanes.
- [Likely] The check that tries to disprove a cause is still model judgment. The harness
  narrows what that judgment can get wrong but does not remove it, so the review gate
  stays.
- [Certain] The green-baseline rule stops work in any repository whose tests are
  already red. That is intended, but someone must fix the baseline first.

## How the design changed

Each round below challenged the design, found a failure and changed it. Nothing here is
needed to use the design above; it shows why the design is shaped the way it is.

### Starting point: follow the task order

The starting point copies the engineer's own task order and adds one verification step
before the output. Claude runs each lane from start to finish, then a verifier checks the
result.

Data report lane:

1. Fetch data from BigQuery or Postgres
2. Process it
3. Analyze it
4. Verify the result
5. Write the report

Bug lane:

1. Search the code for the cause
2. Verify the cause
3. Implement a fix
4. Validate the fix
5. Write the RCA document

Development lane:

1. Write the user story and solution document
2. Create the Azure tasks
3. Write the code
4. Prepare the build
5. Submit to QA
6. Update the Azure time log

Meeting and research lanes follow the same shape: gather data or sources, analyze, verify,
write.

### Round 1: verify at every stage and prove more

The starting design fails in three ways an engineer would hit in the first week.

| What failed | Why it hurts | What changed |
|---|---|---|
| Verification happens only at the end | An early wrong assumption carries through every stage, and the verifier inherits it | Check at every stage boundary, not only at the end |
| A root cause is "verified" by reading code | A plausible cause passes, the fix ships, and the bug returns | Reproduce first with a failing test or query; the fix must turn that same test green |
| No definition of done | An ambiguous request produces the wrong deliverable, found only at review | An intake contract before any work: question, inputs, output, acceptance checks, approved by the engineer |

The next design adds a triage step that picks the lane, the intake contract, stage-level
checks, and reproduction-first for bugs.

### Round 2: use executable evidence, limit writes, remember

Stage checks help, but four weaknesses remain.

| What failed | Why it hurts | What changed |
|---|---|---|
| Checks are model judgment | The checker shares the same model and context, so it shares the same blind spots | Evidence must be executable: tests, reconciliation queries, row counts, build output. A claim with no evidence is labeled unverified |
| Writes reach systems others use | A bad write lands in Azure, the repository or a database | Permission tiers: data read-only, code on a branch only, Azure writes only to the named item, no merge, deploy or production write |
| Knowledge is lost after each task | Table meanings and repository rules are re-derived every time | Persistent knowledge: the data dictionary, a CLAUDE.md per repository, a library of past RCAs and decisions |
| Long sessions drift | Context fills and early constraints are forgotten | Each stage writes files (plan, evidence, findings); the next stage reads the files, not the chat |

The result is evidence-gated, permission-tiered and file-based.

### Round 3: make it light enough to use

The biggest risk now is that the engineer stops using it. Four changes make it workable.

| What failed | Why it hurts | What changed |
|---|---|---|
| Too much ceremony for small tasks | A ten-minute bug gets five documents, so the workflow is abandoned | Triage into small, medium and large; documents only where the lane requires them |
| Review becomes the bottleneck | Long outputs get rubber-stamped | A one-page review packet with unsure items first, evidence links and a diff-size cap; stop and ask on low confidence, a large diff, or changes touching auth, payments, migrations or schemas |
| No way to know the workflow works | It can look fine and still be wrong | Replay tests on past cases with known answers, including the wrong-number incident |
| It never improves | The same miss repeats | A retro after each task: record what the check caught and what the engineer changed; recurring misses become written rules |

Together these changes make the design light enough to use.

### Round 4: scripts record the proof, not agents

The weakest point left is that agents report their own evidence, and the stages are the
same for every lane. Seven changes follow.

| What failed | Why it hurts | What changed |
|---|---|---|
| Agents report their own evidence | A checking agent can say tests passed without running them | A harness script runs the queries, tests and build and records the exit codes; an agent cannot mark a gate passed |
| Staged work is generic | Bug, data and development lanes need different proof | A playbook per lane with the evidence each step must produce (table under How it works) |
| Not every bug reproduces | Production-only or intermittent bugs break reproduction-first | Fallback: evidence from logs and queries, labeled unreproduced; the fix needs explicit approval and a rollback note |
| Approving a contract on every task wears thin | Exploratory work has no fixed acceptance checks, so approval becomes a rubber stamp | Lane templates with defaults, edited only where they differ; exploratory tasks are time-boxed and return findings and questions |
| Red tests before the change | New failures cannot be told apart from old ones | Green-baseline check first; if the baseline is red, stop and report |
| Production data in the model context | Customer data in context is a privacy risk | Aggregates by default, masked samples only, no raw personal data saved to files |
| Write-back is not repeatable | A rerun logs the same time twice | A run ID in every Azure entry; check for it before writing; read the current value, then add |

Redesign stops here. The weaknesses that remain are cost and residual judgment risk, not
design flaws, and they are listed under what this does not solve.

### Round 5: build what the engineer ranked first

| What failed | Why it hurts | What changed |
|---|---|---|
| Design effort sits in the wrong lanes | Bug and development lanes got the most design, yet the engineer ranked reports, meetings and research as the costliest | Build report and meeting lanes first on a shared data foundation, then research, then bug and development |
| No baseline | Without current times and error counts per task type, value cannot be shown | Log current time and errors for two weeks before building |
| The dictionary is the long pole | A full dictionary needs database access and review time, which delays first value | A thin dictionary: only the tables and metrics behind the most frequent reports; each report adds the definitions it needed |
| Trust is assumed | An engineer who was burned once will not hand over reports on day one | Shadow mode: do the task as usual and compare it with the workflow's output; a lane becomes the default only after it matches on a number of tasks the engineer sets |
| Azure logging comes last | The engineer asked for it on every task, yet it sits late in the build | A thin slice early: after any task, log measured time against the work item ID on the child task, once per run ID |

### Round 6: check approvals, readers and measures

| What failed | Why it hurts | What changed |
|---|---|---|
| Launch depends on approvals nobody has checked | Company rules may limit sending code or data to a cloud model, or issuing database and Azure tokens | Confirm policy and token approval before any build; if data cannot leave, run locally with aggregates only |
| The people who read the output are not in the loop | Stakeholders judge the brief, and none has seen the format | Show a mock brief to one stakeholder and one teammate before building, using the good and bad sample reports |
| Too many stops make it annoying | Frequent stop-and-ask erodes use | Count stops per task as a guardrail; tune a trigger when its stops do not catch real problems |
| Success is undefined | Without a target, "better" cannot be argued | Measures below |
| A custom harness is more to own | Bespoke tooling costs upkeep | Wrap the repository's existing test, build and query commands and add only the exit-code recording |

### Round 7: the first command-line sketch

This is what a tool built directly from the stage list would print.

```
> /report "weekly active users by plan" source: bigquery
🚀 Starting report workflow...
[1/7] Triage ........ done
[2/7] Intake ........ done
Running data-fetcher agent...
> bq query --use_legacy_sql=false 'SELECT ...'
> 48210 rows
Running analyst agent...
... 300 more lines ...
✅ Workflow complete! Report saved to outputs/report-wau.md
```

### Round 8: one command, one contract

The second sketch starts every task with a contract the engineer approves.

```
> /task #4182 weekly active users by plan, last 12 weeks

Contract

Lane       Report
Question   How did weekly active users change by plan over 12 weeks?
Source     BigQuery: analytics.events, analytics.accounts
Output     One-page report with the numbers and a recommendation
Checks     Totals match the finance dashboard; no join changes a row
           count
Logged to  #4182

Go ahead?  Yes   Change something
```

| What failed | Why it hurts | What changed |
|---|---|---|
| A wall of activity | The one thing that needs a decision is buried | Show state, not activity; keep detail in files and offer one line to open them |
| Several command names | The engineer must pick a lane before understanding the task | One command, /task; triage proposes the lane and the engineer confirms it |
| Free-text arguments | A missing work item number is found late | The work item number is required; if it is absent, ask for it before anything else |
| Emoji, banners and progress dots | They say "tool", not "calm", and they break in plain logs | Remove all of it |
| "Workflow complete" | Complete does not mean correct | End with what needs the engineer, not with a celebration |
| The contract is the same length for every task | A ten-minute fix does not need six lines | The contract scales with size: a small task shows one line and one question |

### Round 9: show what needs the engineer first

The third sketch is clear but still asks the engineer to do work to find what matters.

| What failed | Why it hurts | What changed |
|---|---|---|
| Replies are free text | "yes", "y" and "ok" are ambiguous | Offer selectable choices, the safe one first |
| Nothing shows while work runs | The engineer cannot tell working from stuck | One status line that updates in place, such as "Checking: 2 of 3 numbers recomputed" |
| Errors are undefined | A vague error costs more than the failure | Every error says what stopped, why, and the one next step; it never apologizes |
| Meaning rests on color | Color-blind readers and plain logs lose it | Every status has a word as well as a color, and NO_COLOR is respected |
| Time is invisible | The engineer cannot see what was logged | The last lines show the time logged and where |
| The review packet is a file, not a screen | The engineer must open a document to learn what needs them | The terminal shows the top of the packet: what needs the engineer first; the file holds the detail |
| Confirmed and unsure items compete | The eye goes to the longer list | Unsure items come first in the accent color; confirmed items collapse to one line with a count |
| Too many closing lines | Path, time, counts and next steps all compete | Three lines at most: what was confirmed, what was logged, where the packet is |
| Structure is decorated | Rules, boxes and numbers add noise | Aligned columns and dim labels carry the structure; numbers appear only on items to work through in order |
