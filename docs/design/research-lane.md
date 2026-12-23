# Research lane

Status: approved by the engineer 2026-12-22 (Azure skipped). Extends release 1
(docs/design.md, which is never edited). Approach A, chosen by the engineer.

## 1. Intent

The engineer wants `/task` to take research work items, so research runs
through the same steps as reports and meetings (Contract, Working, Checking,
Review, Logged) and its time is logged the same way. Accuracy comes first:
every statement in the result must trace to a saved source and be checked
against it, and nothing is guessed. The engineer reads the result, and it
lands in a private Google Doc.

## 2. Goals, non-goals, anti-goals

Goals

- A research lane in `/task`, enabled next to report and meeting.
- A clarity step before the Contract: research starts only when the request
  is understood without guessing (engineer's rule, confirmed 2026-12-21).
- Two kinds of question, both supported (engineer, 2026-12-21):
  - Decision: "Should we do X?" Ends in a verdict.
  - Explain: "How does X work?" Ends in an explanation; no verdict forced.
- Web and internal sources (engineer, 2026-12-21).
- Every claim checked by a script against its saved source, then by the
  checker agent for meaning.
- Gaps are worked, not dropped or guessed (section 9).
- Output: `packet.md` in the run folder, then one private Google Doc per run.
- No time limit; accuracy first (engineer, 2026-12-21).

Non-goals

- Bug and development lanes (separate, later).
- Writing jobs with no research behind them (a C++ explainer, a deck about
  the workflow). They stay outside `/task`.
- Sharing the Google Doc with anyone, or posting results anywhere.
- Changing the report and meeting lanes, except where shared code must learn
  about claims (render-review, run-check).

Anti-goals (a failure even if it runs)

- A claim in the doc whose quote is not in the saved source.
- A number or fact filled from memory, or a "typical" value standing in for
  an unknown.
- Research that starts on a guessed reading of the request.
- Internal names, customer data or numbers sent in a web search query.
- A silent gap: an unreachable source or unknown that the doc does not name.

## 3. Constraints

- Read-only everywhere: web, Drive, Azure DevOps, product docs, BigQuery,
  Postgres, code repos. The SQL guard (harness/guard-sql.mjs) and the
  dictionary rule apply unchanged to any data the lane fetches.
- Evidence comes only from the harness. Claude never writes evidence.json,
  and never says a claim is confirmed unless a harness check exited 0 for it.
- Writes stay inside `runs/` and `docs/`, with one new exception: the lane
  creates and updates its own private Google Doc.
- No commits or pushes; Azure only through harness/azure-log.mjs.
- 1 Finance is SEBI regulated: the run folder keeps every source copy, with
  its date, as the record behind the doc.
- CLAUDE.md must stay under 40 lines (test/claude-files.test.mjs); it is at
  39 now, so the new rule replaces or merges an existing line.
- Agent tool lists are checked by test/claude-files.test.mjs; that test must
  learn the new agent and its tools.

## 4. Approaches

| Approach | Trade-off | Decision |
|---|---|---|
| A. Third lane inside `/task`: clarity step, parallel researcher agents, extended checker and writer, a harness claim check, review screen counts claims, Google Doc after Review | Touches the most files; needs the Google Doc rule exception | Chosen: keeps one command, Azure logging, the review screen, and script-enforced checks |
| B. Separate `/research` command | Leaves `/task` untouched, but breaks "one command" and duplicates contract, review and logging | Not chosen |
| C. Research done by the lead in the main session, no new agents | Fastest to build; no parallel work, one long context, less independence between research and checking | Not chosen: weaker on accuracy |

## 5. The run, end to end

```
/task #id <request>
  1 Triage      lane research, size; new-run creates runs/<id>/
  2 Clarity     read first; ask one question at a time until nothing is guessed
  3 Contract    kind, question, understood as, scope, out of scope, sources,
                output; "Yes" or "Change something"
  4 Working     plan sub-questions; researcher agents in parallel save
                sources (through the harness) and claims
  5 Checking    harness checks every claim against its saved source;
                checker reads each source for meaning
  6 Review      writer writes packet.md; lead creates or updates the Google Doc;
                review screen counts claims and shows the Doc link
  7 Logged      azure-log.mjs as today (child Task "Claude: research for #id")
```

Status lines follow CLAUDE.md, for example "Working  3 of 5 sub-questions
researched" and "Checking  14 of 15 claims matched their source".

## 6. Clarity step

Runs after new-run and before the Contract, for the research lane only.

1. Read first: the work item text (az boards, read-only), the repo, earlier
   runs, config/dictionary/. Never ask what these already answer.
2. Restate the request in Claude's own words: what the engineer wants to
   know, why, for whom.
3. Ask one question at a time, each built on the last answer, with
   selectable choices where the options can be named. Stop only when every
   Contract field can be filled without a guess.
4. Decide the kind (Decision or Explain) from the answers; if unclear, ask.
5. Save every question and answer to `runs/<id>/clarity.md`.

During Working, if the question turns out to be misread or the scope must
change, the lead stops and asks; it never re-scopes on its own.

## 7. Contract

New file `templates/contract.research.md`:

```
Contract

Lane            Research
Kind            Decision | Explain
Question        {question}
Understood as   {understoodAs}
For             {purpose}
Scope           {scope}
Out of scope    {outOfScope}
Sources         {sources}
Output          Private Google Doc and runs/{runId}/packet.md
Checks          Every claim matched to a saved source by the harness and
                read by the checker; key claims need two independent
                sources; gaps listed with what was searched
Logged to       #{workItem}

Go ahead?  Yes   Change something
```

Decision adds `Options  {options}` under Question.

## 8. Sources

| Source | How the lane reads it | Saved as |
|---|---|---|
| Public web | Search, then fetch the page through the harness | Raw page and extracted text, with URL, fetch time, sha256 |
| Google Drive | Drive connector, read-only | Text copy, with file id and modified time |
| Azure DevOps wiki and work items | Azure DevOps tools, read-only | Text copy, with page path or item id |
| 1 Finance product docs | 1 Finance connector | Text copy, with doc name |
| BigQuery, Postgres | The existing data-fetcher, read-only shapes only | .sql and .csv as today; numbers recomputed as in the report lane |
| Code repos in ~/Projects | Read and search only | File copy, with repo, path and commit hash |

Rules

- Every source enters the run through `harness/save-source.mjs`, which writes
  `runs/<id>/work/sources/<sourceId>.txt` and appends an entry to
  `runs/<id>/sources.json` (id, type, ref, title, tier, fetchedAt or
  modifiedAt, commit for code, sha256 of the saved text). Agents never write
  sources.json.
- Web pages: save-source fetches the URL itself (Node fetch), so the saved
  text is the page, not a model's summary. A page that cannot be fetched or
  needs a browser to render is recorded as unreachable, never paraphrased.
- Connector sources (Drive, wiki, work items, product docs): the agent passes
  the text it read to save-source with the source reference. The checker
  re-reads each such source from the original and compares (section 11).
- Trust tiers, recorded per source: primary (regulator texts, official vendor
  documents, our own data and code), secondary (reputable analysis), tertiary
  (blogs, forums; allowed only with the label).
- Web search queries use general terms only, and this is prevented, not just
  detected: a new PreToolUse hook on WebSearch (`harness/guard-search.mjs`,
  registered in .claude/settings.json) blocks a query that contains an email,
  a phone number, a long digit run, a customer-code shape, or a term from a
  local list of internal names (`config/internal-terms.txt`, gitignored, with
  a tracked example). Every query is also written to
  `runs/<id>/work/search-log-<subId>.md` (one per sub-question, so parallel
  researchers never overwrite each other), and the checker reviews them.
- Personal data from internal sources is masked by save-source before saving
  (emails, phone numbers, PAN-shaped and account-shaped values become
  `[masked]`). Quotes must come from the saved copy, so they match after
  masking. The checker's re-read ignores masked spans when comparing.
- A source the engineer's account cannot reach (for example a colleague
  without the Drive connector) is named in the packet under Unverified as
  "not searched: <source>", never skipped silently.

## 9. Claims and gaps

`runs/<id>/work/claims.json`, written by researcher agents and merged by the
lead:

```
[{ "id": "c1",
   "text": "CRIF keeps bureau reports for 7 years",
   "kind": "fact | inference",
   "origin": "internal | external",
   "role": "for | against | context",
   "key": true,
   "sources": [{ "sourceId": "s3", "quote": "exact words from the source" }],
   "basis": ["c4", "c5"] }]
```

- A fact needs at least one source with a verbatim quote, taken from the
  saved (masked) copy.
- A key claim needs two independent sources (different refs; for web,
  different domains), unless it rests on one authoritative source: a
  regulator text, an official vendor document or signed contract, or our own
  code or data. That claim stands alone and the doc marks it "single
  authoritative source" (engineer, 2026-12-21). Blogs and analysis always
  need two.
- An inference has no quote; it lists the claims it rests on in `basis`, and
  every basis claim must itself pass.
- A data claim (a number from BigQuery or Postgres) has `"kind": "data"` and
  a `checkId`; it is checked by its recompute script, as in the report lane,
  not by a quote.
- "Key" means the verdict (Decision) or the short answer (Explain) rests on
  it. The lead sets `key` when merging claims, before checks are written;
  researcher agents do not, so no agent can avoid the stricter rule.
- Decision runs need at least one claim with role "against" the recommended
  option, or a stated search for evidence against that found none, listed as
  a gap.

`runs/<id>/work/unknowns.json`, one entry per gap:

```
[{ "id": "u1",
   "topic": "CRIF API rate limit",
   "searched": ["CRIF docs", "SDK", "contract in Drive", "our code", "Nov logs"],
   "bestClue": "c9",
   "matters": "Verdict flips to Experian if the limit is under 100 per minute",
   "ask": { "who": "CRIF account manager",
            "question": "What is the per-minute limit on the bureau pull API for our plan?" } }]
```

A gap is never filled with a value from memory. The verdict or answer that
depends on it is stated conditionally, and confidence is lowered.

## 10. Harness checks

New `harness/check-claim.mjs --run <id> --claim <claimId>` exits 0 only when:

- each cited source exists in sources.json and its saved file still has the
  recorded sha256;
- each quote appears in the saved text (whitespace and case normalized,
  nothing else);
- a key claim has two sources with different refs (different domains for
  web), or one source whose tier is authoritative (regulator, official vendor
  document or contract, own code or data);
- an inference's basis claims all exist and all pass the same rules.

New run-level check `harness/check-claim.mjs --run <id> --done` exits 0 only
when the done rules hold: a Decision run has at least one claim with role
"against" or a gap recording the search for evidence against; every unknown
has searched, matters and ask filled; every claim in claims.json has a check
entry in checks.json.

The lead writes `runs/<id>/checks.json` with one entry per claim, the done
check, and one recompute entry per data claim. `harness/run-check.mjs` runs
them unchanged and alone writes evidence.json.

A failing claim gets the same rework as a failing number (at most twice).
Claims still failing go under Unverified in the packet and onto the review
screen as things that need the engineer; the lead then asks "Show the review"
or "Stop", as today. A failed claim never hides the rest of the result.

Baseline: `checks.required` entries gain an optional `lanes` list. The
BigQuery freshness baseline gets `"lanes": ["report", "meeting"]`, so a
research run that reads no data is not blocked by stale tables. A required
check with no `lanes` runs for every lane, as today.

## 11. Checker

The checker agent is extended for research. It never edits.

- For each claim: does the source say what the claim says, in context (not
  just the quoted words)? Is the tier right? Is a newer or primary source
  contradicting it?
- Re-reads every connector source from the original (Drive, wiki, work item,
  product doc) and reports any difference from the saved copy.
- Reads every work/search-log-*.md and flags internal terms in any web query.
- Checks the done rules: every claim has an id and a passing check; Decision
  runs have evidence against or a listed gap; every unknown has searched,
  matters and ask filled.
- Reports confirmed, wrong or unverifiable per claim, as today.

The checker needs read-only connector tools for the re-read; it keeps no
write tools.

## 12. Researcher agent

New `.claude/agents/researcher.md`. The lead starts one per sub-question, in
parallel. Each one:

- searches the web and the allowed internal sources for its sub-question;
- saves every source it relies on through save-source.mjs;
- writes its claims and unknowns for that sub-question;
- labels fact or inference, internal or external, for, against or context;
- never writes evidence.json, sources.json, checks.json or the packet;
- returns: sources saved, claims, unknowns, sources it could not reach.

Tools: WebSearch, Read, Write, Grep, Glob, Bash (for save-source and for
searching code in ~/Projects), and read-only connector tools for Drive,
Azure DevOps wiki and work items, and 1 Finance product docs. Data from
BigQuery or Postgres goes through the existing data-fetcher, not the
researcher.

## 13. Writer, packet and Google Doc

New `templates/brief.research.md`, with two shapes.

Decision:

```
# {title}
Verdict: {verdict}
Confidence: {confidence}, because {why}
What would change it: {changers}
## Evidence by option
## Evidence against the recommendation
## Unknowns            (one block per gap, as in section 9)
## Unverified          (claims without a passing check, sources not searched)
## Sources             (link or path, internal or external, tier, date read)
```

Explain:

```
# {title}
Short answer: {answer}
## How it works        (step by step, each line a claim)
## Where sources disagree
## Unknowns
## Unverified
## Sources
```

Every sentence that states a fact carries its claim id, so the engineer can
trace it to the source. The writer uses only claims whose check exited 0 and
that the checker did not mark wrong; everything else goes under Unverified
with the reason.

Google Doc

- After the writer, the lead creates a Google Doc from packet.md in the
  engineer's Drive through the Drive connector, private, shared with no one,
  and saves its id and link to `runs/<id>/doc.json`.
- A rerun of the same run updates that doc instead of creating a second one.
- The doc is never shared, moved or trashed by the workflow.
- If the connector is missing or fails, the run still finishes; the review
  screen says "Doc  not created: <reason>" and the packet stands.

## 14. Review screen

render-review.mjs learns claims next to numbers. findings.json gains
`claims: [{ "label", "checkId" }]` beside `numbers`. The screen prints one
count line per kind present, and the Doc line when doc.json exists:

```
CRIF vs Experian for credit pulls: CRIF fits, medium confidence

Two things need you

  1  SEBI circular and CRIF terms disagree on how long reports are kept.
  2  No public source for CRIF's API limit; ask the vendor.

14 of 15 claims were matched to a saved source and confirmed.

Would log  52 min to #12345 as Claude (dry run).
Doc     https://docs.google.com/document/d/...
Packet  runs/<id>/packet.md
```

Report and meeting screens are unchanged when findings.json has no claims.

## 15. Rule and file changes

- `harness/new-run.mjs`: LANES gains "research".
- `.claude/commands/task.md`: research steps (clarity, contract, working,
  checking, review with Google Doc), next to report and meeting.
- `templates/contract.research.md`, `templates/brief.research.md`: new.
- `templates/lane-not-enabled.md`: "Available now: report, meeting and
  research."
- `.claude/agents/researcher.md`: new. `.claude/agents/checker.md`,
  `.claude/agents/writer.md`: research sections added.
- `harness/save-source.mjs`, `harness/check-claim.mjs`,
  `harness/guard-search.mjs`: new.
- `.claude/settings.json`: register guard-search.mjs as a PreToolUse hook on
  WebSearch, next to the Bash SQL guard.
- `config/internal-terms.example.txt`: new; the real list is local-only.
- `harness/run-check.mjs`: honours `lanes` on required checks.
- `harness/render-review.mjs`: claims count and Doc line.
- `config/workflow.config.example.json`: baseline example gains `lanes`.
- `CLAUDE.md`: the write rule names the one exception (private Google Doc for
  research runs), kept under 40 lines.
- `README.md`: lanes, research flow, new files.
- Tests: new-run accepts research; check-claim (quote found, quote missing,
  sha changed, key claim with one source, inference with a failing basis);
  save-source (records sha and time, unreachable page); run-check lanes;
  render-review claims line and Doc line; claude-files learns the researcher
  agent, its tools and the WebSearch hook; check-claim single authoritative
  source passes, single blog source fails; done check (Decision without
  evidence against, unknown without ask); guard-search blocks an email, a
  long number and a listed internal term, and lets a general query through;
  save-source masks an email and a phone number.

## 16. Risks and what to prove first

- [Guessing] Whether a project agent can use WebSearch and the claude.ai
  connectors (Drive, 1 Finance) from inside a subagent. First step of the
  build: a spike that starts a test agent with those tools and saves one
  source of each type. If a connector is not reachable from a subagent, the
  lead fetches that source type itself and hands the text to save-source.
- [Likely] Some web pages need a browser to render and will be unreachable to
  Node fetch. They are recorded as unreachable; the claim needs another
  source or goes under Unverified.
- [Likely] Long runs: no time limit means a large question can take hours of
  logged time. Status lines show progress; the engineer can stop at any time.
- [Certain] Connector sources depend on the engineer's own claude.ai
  account; colleagues without them get fewer sources, named in the packet.

## 17. Left to the builder

- Text extraction from HTML (a small built-in strip is enough; no new
  dependency without the engineer's approval).
- How to normalize whitespace and case for quote matching, within section 10.
- The exact Google Drive call used to create a Doc from Markdown.
- Sub-question planning: how the lead splits the question, within the
  Contract's scope.

Calls made by Claude, for the engineer to check

- `lanes` on required checks, so the BigQuery baseline does not block
  research runs that read no data.
- One Google Doc per run, updated on rerun; never shared by the workflow.
- "Key claim" means the verdict or short answer rests on it; the lead sets it.
- Web pages fetched by the harness, not by the agent, so saved text is the
  real page.
- The checker re-reads connector sources from the original.
- Failing claims: rework twice, then Unverified and shown as needing the
  engineer; the review is still offered.
- Done rules enforced by a harness check, not only by the checker.
- Web search leaks prevented by a hook, with a local internal-terms list.
- Data claims checked by recompute, not by quote.
- Masking happens at save time; quotes come from the masked copy.

## 18. Fit with the workflow fixes (added 2026-12-22, Claude's calls)

The workflow fixes (docs/design/workflow-fixes.md, commit 001f38c) landed after
this design was written. The research lane uses them as they are:

- Clock: clarity questions pause the clock like any other question.
  run-clock gains the reason `clarity` next to contract, dictionary, review
  and stopped.
- Verdicts: the checker writes one line per check for claims exactly as for
  numbers: `verdict <checkId> confirmed|wrong|unverifiable|not-independent`.
  render-review counts a claim as confirmed only when its check exited 0 and
  its verdict is confirmed, the same rule as numbers; a non-confirmed line for
  the same id wins.
- Data claims (section 9): their recompute scripts come from the recomputer
  agent, not from the researcher or the lead.
- Rework: a failing claim check goes back to the researcher that owns the
  sub-question; the lead never edits claims.json quotes or check scripts.
- Order at the end: writer, then the Google Doc, then step 9
  (`azure-log.mjs --finish`, one "Claude: work for #id" Task per work item),
  then render-review.
- /task continue: the research next-step files are clarity.md, contract.md,
  work/sources/ and sources.json, work/claims.json, checks.json,
  evidence.json, work/checker-report.md, packet.md, doc.json, azure-log.json,
  review.txt.

## 19. Build record (2026-12-22)

Built subagent-driven in 7 tasks, each reviewed, then a whole-change review,
one fix wave, and the residual fixes the engineer approved. 172 tests pass;
check-config passes; CLAUDE.md is 39 lines. The end-to-end Explain run on a
real work item (plan task 7, step 5) is still to do with the engineer.

Decisions made during the build

| Decision | Why | Cost if wrong |
|---|---|---|
| No commits during the build; per-task snapshots in the git index | Project forbids Claude commits | None |
| The controller ran the tool-reach spike itself | It needs an agent dispatch; developers may not dispatch | No independent review of a results table |
| save-source: ids are s<N> including unreachable entries; a lock file serializes parallel saves; code sources record `dirty` | Researchers save in parallel; a copy must not claim a commit it is not in | A killed process can leave sources.lock (busy after 10 s) |
| An inference may rest on a data claim; check-claim runs that claim's recompute under run-check's guards | Every basis claim must itself pass; a data claim passes by recompute | One extra recompute run per such inference |
| A data claim with no checkId fails done; claim ids are regex-escaped | Prevent false matches | None |
| guard-sql gets the same realpath main-guard fix as guard-search; its stdin handling is unchanged | Same silent no-op under a symlinked path | None |
| The search guard's mixed-code rule uses letter/digit bounds; tests use a WORKFLOW_INTERNAL_TERMS override | Catch user_e91d78d7; never touch the real terms file | None |
| Screens without claims print the numbers line as before; a run with no lane runs every required check | The spec says report and meeting screens are unchanged; fail closed | None |
| The checker gets read-only connector tools (Drive read, wiki, work item, product doc) | Spec section 11 asks for the re-read | One frontmatter line |
| Key-ness passes down through inferences; an inference takes the worst verdict of its basis (checker, writer and render-review) | A key conclusion must not rest on one weak or wrong source | None |
| Researcher drops WebFetch, gains the wiki read tool; one search log per sub-question | WebFetch is unguarded egress and only summarizes; parallel writes lost lines | None |
| save-source deletes only work/tmp-*.txt (realpath, on every exit); done fails on a leftover | No unmasked connector text may stay in the run folder | A tmp file in a subfolder of work/ is not cleaned |
| Spaced or hyphenated mobiles and 4-4-4(-4) digit groups are masked | Common Indian formats | Year runs like "2024 2025 2026" read [masked] |
| Google Doc titled with the run id, searched before creating; no second doc | Prevent duplicates | A retitled packet on a continue could miss the search |
| Drive share_file and trash_file denied in .claude/settings.json (engineer's request) | Make "never share" a hard rule | Claude cannot share or trash any Drive file from this project |

Engineer's calls still open

- Tie packet.md to passing checks by script (today the writer's rule does it).
- PDF sources (SEBI circulars, vendor terms) are unreachable today; reading them needs a new tool.
- A research run that does read BigQuery data skips the freshness baseline.

Deferred findings still open (small)

- save-source: busy message does not name sources.lock; no stale-lock expiry; no fetch body size cap; always decodes UTF-8; unreachable entries record no reason; unknown flag exits 1; a bad run id is reported before other argument errors; tag-strip regex drops unescaped "<" text; ref and title are not masked.
- check-claim: Kind regex can span a newline; no minimum quote length; subdomains and ref aliases count as independent; nothing requires the recommendation claim to be key; a claim id of "done" could clash; recompute skips the placeholder branch.
- guard-search: false positives on codes like ISO20022; phone forms with brackets or dots pass; term bounds are ASCII; other hook tests read the real terms file if present.
- render-review: a doc.json with url and error shows a plain link; a claims.json list with a null element throws; a data claim listed in numbers and claims counts twice.
- Markdown: writer.md does not place the against:true unknown; task.md's verdict-line wording for data claims; README save-source and guard-search lines over 78 columns.
- Tests: weak string-presence checks; no case-variant path test; several edge cases listed in the build ledger.
