# aa-dash-restructure: build contract

The decisions come from `runs/aa-dashboard-restructure-20261214/step0.md`, which the user approved, plus the later decisions D1-D14 below. This doc says what ships.
- Target: the "AA Auto Refresh Tracker" Dashboard artifact (XtyJYfmnDMCfbKzwxxsCKv). Live page: v67.
- Baseline: `runs/aa-dashboard-restructure-20261214/backup/index.html`.
- Shipped: `runs/aa-dashboard-restructure-20261214/build/index.html`, built from `build/parts/` by `build/build.mjs`.

Decisions made after the first design (user or lead, final):
- D1 Counts only, never a percentage. KPI cards use a slash ("21/27"). Everywhere else uses "of", for example "34 of 51 refreshes worked on 14 Dec. Target: at least 46.", "31 lost" and "19 of 39 failed".
- D2 The trend chart is "Did each day meet the target?": for each day, worked and did-not-work bars stacked, with a tick at that day's target.
- D3 The status band and the target use integer arithmetic only (section 2).
- D4 "Every refresh" lists every refresh, automatic and by advisors, with a "Started by" column.
- D5 An error string with no mapping shows as "Other reason".
- D6 A figure that has no per-bank meaning is hidden when a bank is picked, and only its "Not available" note shows.
- D7 Customer names are shown, never codes.
- D8 The v60 review fixes are in (v61): one `TARGET`/`WARN` constant, with the target words drawn from it; no dead constants; the `failed_delta` guard; the 'By advisors' label.
- D9 The "Up-to-date data" card is removed. The `freshness` dataset stays attached but no calc reads it.
- D10 Change lines are signed count deltas, for example "▼ -2 vs 14 Dec, worse", or "+6/+9 vs ..." when the denominators differ, or "No change vs ...". The marked cell holds the number with an ASCII hyphen-minus, because marks compare text with cells.
- D11 Dates default to today in IST, by the viewer's clock. `to` and `from` are clamped to [first data day, today]. There are "Today" and "Last 7 days" buttons. When every picked day is after the latest data, the banner reads "No data for <days> yet. Latest data: <day>." with a "Show <day>" button.
- D12 New dataset `consents`. A new "Active consents" card comes first. A consent counts when `consent_status = ACTIVE` and `is_active = true` (the user's rule), shown as active/total (73/87), with a breakdown of the rest. It is a snapshot: it has no change line and ignores dates. It follows the bank filter (the consent's `banks`) and the type filter (`template`).
- D13 There is a global "Consent type" filter, param `type`: `BANK01` "Bank, insurance and NPS", `Security01` "Investments". It applies to every refresh-based part, through `runs.consent_id` to `consents.template`. Customer-based parts show "Not available for one consent type". The table and CSV gain a "Consent type" column. `#kpi-gaps` is removed.
- D14 The data is refreshed daily. Today it covers 12-15 Dec.

## 0. Constraints and assumptions

- The stack is unchanged: a one-writer page, `d3` v7, `dash.*`. Datasets are attached JSON files. Filters run in the page only, with no `{{name}}` in any source.
- On mechanics, the type's `features.md`, `one-writer.md` and `design-defaults.md` take precedence over this doc. The page sets today's default with `dash.setParams` at the top of its script, as `features.md` prescribes for a default computed in code.
- A4 [assumption] TRIGGERED (Waiting) runs count as attempted. None exist today.
- A6 [assumption] A refresh whose `consent_id` is not in `consents` counts under "All types" only. It shows "Type not on file". None exist today.
- A7 [assumption] In the consents breakdown, "replaced by a newer consent" means `is_active = false`. "Not active at Finarkein" means every other consent that does not count.

## 1. Sections and element ids (top to bottom)

| # | Section | Element ids (embeddable ones get `data-embeddable`) |
|---|---|---|
| 1 | Header, "Last updated `<snapshot>` IST" | `summary`, `s-snap` |
| 1 | Filters: from, to, bank, consent type, Today, Last 7 days | `controls` (sticky) |
| 2 | Status banner (tones plus `nodata`, with `ar-show-latest`) | `status-banner` |
| 3 | KPI row: Active consents, Customers refreshed, Refreshes that worked, Failed refreshes | `metrics`; `metric-consents`, `metric-customers`, `metric-success`, `metric-failed` |
| 4 | "Where does auto refresh break?" | `funnel`; `funnel-customers`, `funnel-accounts` |
| 5 | "Did each day meet the target?" | `trend` |
| 6 | "Why do refreshes fail?", "Which banks fail most?" | `providers`; `failure-reasons`; `provider-issues` |
| 7 | "Every refresh" | `refreshes`; `refresh-table` |
| 8 | Collapsed: steps, journeys, setup, how to read | `explore`, `explore-technical`, `explore-filters`, `flow-steps`, `flow-table-toggle`, `flow-journeys`, `flow-table`, `setup`, `setup-more`, `setup-card`, `notes` |

Removed ids: `overview`, `overview-totals`, `overview-days`, `next-actions`, `metrics-more`, `metric-calls`, `metric-skipped`, `explore-customer`, `ar-provider`, `providers-table`, `metric-freshness` (D9) and `kpi-gaps` (D13). An embed link to a removed id opens the dashboard at its top.

## 2. Calcs

Shared code lives in `parts/prelude.js`, and the build pastes it into every calc. It holds:
- `AR_LABELS`.
  - status: Worked / Failed / No answer in time / Waiting.
  - error: two mapped messages. `other` is "Other reason" and `noReason` is "No reason recorded".
  - trigger: Automatic / By advisors.
  - type: the two template labels, plus `typeAll` and `noType`.
  - `noName`.
- `TARGET = [9, 10]` and `WARN = [8, 10]`.
- `need(n, r)`, which is ceil(n·r0/r1) in integers.
- `meets(c, n, r)`, which is `c·r1 >= n·r0`.
- `todayIST()`.
- `typeMap(consents)` and `typeOk(R, map, run)`.

The page pastes the same `AR_LABELS`, `TARGET` and `todayIST`. The build replaces the `@@TARGET_WORDS@@` text in the calc descriptions.

Rules:
- "Match" means in [from, to], plus `!bank || provider === bank`, plus `typeOk`.
- The band is `ok` if `meets(c, n, TARGET)`, `warn` if `meets(c, n, WARN)`, otherwise `bad`.
- Better or worse compares `c1·n2` with `c2·n1`.
- No output column holds a customer code. Raw error text is never shown.

| Calc | Output columns | Formula |
|---|---|---|
| `range` | `from, to, prev_from, prev_to, days, min_day, max_day, today, bank, type` | Section 3 |
| `daily` | `day, auto_runs, auto_completed, auto_failed, auto_timed_out, failed_total, target, customers_refreshed, customers_base` | One row per day from `min_day` to max(`max_day`, `to`). Run counts are automatic, matched runs. Customer counts follow the bank only, never the type. Base is `customer_days` rows, or the distinct customers at the bank when one is picked. |
| `kpis` | Rows `current` and `previous`: the sums, plus on `current` `success_change, customers_change, failed_change, worked_delta, attempted_delta, customers_delta, customer_days_delta, failed_delta` | Sums of `daily`. Changes and deltas are null unless `prev_from >= min_day` and both periods have automatic runs. |
| `status` | `day, auto_runs, auto_completed, target, warn_from, tone` | The latest day in [from, to] with automatic runs. If there is none: `tone = none`. |
| `funnel` | `part, step_order, step, count, lost, available` | The customer part is null when a bank or a type is picked. Due outcomes are `Auto refreshed`, `Auto, partly failed`, `Auto failed` and `Due, not picked`. Accounts: Started, Data received, Saved, then Usable in workbook (always null). |
| `failure_reasons` | `reason, count` | Matched automatic FAILED or TIMED_OUT runs |
| `bank_failures` | `provider, bank, attempts, failed` | Only rows with `failed > 0`. Sorted by failed, then rate (cross-multiplied), then bank. |
| `refresh_rows` | `run_id, customer_name, started_by, bank, consent_type, refresh_time, status, reason, status_code` | All matched runs, both triggers, newest first |
| `flow` | As before, plus `template` | All runs |
| `step_timings` | Keyed by `trigger` (AUTO, MANUAL, ALL) | Medians over flow rows that match the dates, bank and type |
| `consent_stats` | `total, active, replaced, not_active` | Consents filtered by bank (in `banks`) and type (`template`). Dates are ignored. |

Display contract:
- Every printed number is one calc cell, marked with `data-source`, `data-field`, and `data-where` or `data-row`. Drawings only format a value and never compute one.
- A KPI change line is an arrow (the sign of the numerator delta, `aria-hidden`), then the marked signed delta(s), then " vs <previous days>, better | worse | no change". When both deltas are 0 it reads "No change vs <days>". Colour shows better or worse, and the word always appears with it. A null change shows "No earlier period to compare".
- Banner: "Auto refresh is healthy | needs attention | failing: **c** of **n** refreshes worked on **day**[ for **bank, type**]. Target: at least **t**." Each tone has a word pill and an icon as well as its colour. The other sentences are `none`, `error` and `nodata` (D11).

## 3. Global filters (`dash.params`)

- On load, the page calls `dash.setParams({from: today, to: today})`. "Today" does the same. "Last 7 days" sets from to today - 6. "Show <day>" sets both dates to `max_day`. Each of these keeps `bank` and `type`.
- `from` and `to` are accepted only as real `YYYY-MM-DD` dates. Otherwise they default to today. Both are clamped to [`min_day`, today] and swapped if from is after to.
- `prev_to = from - 1`, `prev_from = from - days`. Dates are UTC and date-only. `today` is the IST date.
- `bank` is accepted only if some run has it. `type` is accepted only if it is a key of `AR_LABELS.type`. Anything else becomes `''`.
- The date inputs take `min = min_day`, `max = today`. The table's status filter, name search, sort and page live in `window.AR`.

## 4. Gaps shown as "not available"

| Where | When | What shows |
|---|---|---|
| `funnel-accounts` | Always | "Usable in workbook: not available. ..." |
| `failure-reasons` | Always | "Exact failure causes: not available. ..." |
| `funnel-customers` | A bank or a type is picked | Only the matching "Not available for one bank / one consent type" note. The bars are hidden. |
| `metric-customers` | A type is picked | Only "Not available for one consent type. ...". The figure, change line and sparkline are hidden. |
| KPI change | The change is null | "No earlier period to compare" |
| Banner | All picked days are after `max_day` | "No data for <days> yet. Latest data: <day>." plus "Show <day>" |

## 5. Acceptance criteria

1. `check` reads `passed`, and `runs` lists no thrown errors and no mismatched marks.
2. Every figure, delta, funnel count, bar value and banner count equals an independent recomputation from the dataset rows (`qa/qa.mjs`).
3. No customer code appears in the text, the attributes, the calc columns or the CSV.
4. The chart titles are those in section 1, rows 4-8.
5. Every chart and the table have loading (`dash-skeleton`), error ("Could not load this chart. Open Sources to see which data failed.") and empty states. The empty states are "No automatic refreshes in these dates", "No failed refreshes in these dates" and "No refreshes in these dates", each adding " for this selection" when a bank or type is picked.
6. At 400px the KPIs sit in one column. At 1200px the four sit in one row. Only the table wrapper scrolls sideways.
7. Every status has a word as well as a colour. Text contrast meets WCAG AA. Every SVG has `role="img"` and an `aria-label`.
8. The table sorts by any column with `aria-sort`, filters by status and name, and shows 25 rows a page. CSV export goes through `downloads` and holds the filtered, sorted rows. The columns are Customer, Started by, Bank, Consent type, Refresh time (IST), Status and Reason. A cell starting with whitespace, `= + - @`, or their full-width forms gets a leading `'`.
9. Data values are written with `textContent` or d3 `.text()` only.
10. No percentage appears in any text, attribute or CSV.

## 6. Test plan (QA)

Data: `runs/20261215-090346-1/` (171 runs, 167 automatic, 87 consents). The oracle is `qa/qa.mjs` (372 checks). Key values:

| Case | Worked | Failed | Customers | Accounts | Banner | Consents |
|---|---|---|---|---|---|---|
| Default, today = 15 Dec | 32/51, ▼ -2 vs 14 Dec | 19, ▲ +2 vs 14 Dec | 8/9, no change | 51, 32 (19 lost), 32 | 32 of 51, target 46, Failing | 73/87, 14 replaced |
| 12-15 Dec | 117/167 | 50 | 29/36 | 167, 117, 117 | 32 of 51, Failing | 73/87 |
| 14-15 Dec, vs 12-13 | 66/102, +15/+37 worse | 36, +22 worse | 16/18, +3 better | 102, 66, 66 | 32 of 51 | 73/87 |
| 12-15 Dec, bank=CDSLFIP | 22/54 | 32 | 11/24 | 54, 22, 22 | 2 of 15, target 14, Failing | 17/21 |
| 15 Dec, type=BANK01 | 25/31 | 6 | Not available | 31, 25, 25 | 25 of 31, target 28, Needs attention | 35/45 |

- Band boundaries, with synthetic rows: 9 of 10 is ok, 8 of 10 warn, 7 of 10 bad; 46, 45, 41 and 40 of 51 are ok, warn, warn and bad; 0 attempted is none.
- With the clock set to 16 Dec IST: the no-data banner names 15 Dec, and "Show 15 Dec" works.
- Also check: invalid and junk params fall back; the Today and Last 7 days buttons keep the bank and type; "Other reason" shows; no codes anywhere; no "%"; the hidden parts under bank and type stay hidden.

## 7. Ownership, security, risks

| Task | Owner | Owns |
|---|---|---|
| T1 Build | frontend-dev | Artifact `files/index.html`, `dash/meta`; sources in `build/` |
| T2 Verify | qa-engineer | `qa/` |
| T3 Security | security-engineer | Read-only |
| T4 Review | solution-architect | `docs/` |

- Security:
  - Customer names are personal data.
  - Anyone who can open the dashboard can download the attached files, including the customer codes in `runs`, `settings` and `consents`. Criterion 3 covers only what the page shows and exports.
  - The CSV formula guard and `textContent`-only writes are required.
- One-way door: removed ids break existing embeds.
- Every refresh-based calc now takes `consents` as an input, even when no type is picked. If that one file fails to load, the whole page shows error states.
- The `consents` dataset has its own `eligible` column: active, fetch SUCCESS, a handle, and not expiring within the buffer. It counts 51 of 87. The card follows the user's rule instead and shows 73. Both numbers can be seen in Sources, so someone comparing them may be confused.
- The default is the viewer's IST today. Before the daily data refresh, the default view is the no-data state.
