// Azure Boards and Time Log helpers, and the one place az commands are built.
export const CW = 'Microsoft.VSTS.Scheduling.CompletedWork';
export const RW = 'Microsoft.VSTS.Scheduling.RemainingWork';
export const ADO_RESOURCE = '499b84ac-1321-427f-aa17-267ca6975798';
// The Time Logging Extension (publisher TimeLog) keeps one document per time entry here.
const TIME_LOG_DOCS = '/_apis/ExtensionManagement/InstalledExtensions/TimeLog/time-logging-extension' +
  '/Data/Scopes/Default/Current/Collections/TimeLogData/Documents?api-version=7.1-preview.1';
// Its free edition blocks logging at 100,000 or 200,000 entries; stop at the lower one.
export const TIME_LOG_CAP = 100_000;
export const PARENT = /^\{parent:([^|}]+)(?:\|([^}]*))?\}$/;
const NEVER_SET = new Set([CW, RW, 'Microsoft.VSTS.Scheduling.OriginalEstimate', 'System.State']);
export const round2 = (n) => Math.round(n * 100) / 100;

// The harness stamps the finish time. A run continued after finishing (its 'finished' pause was
// closed by a resume) is finished again at now; a legacy or already-finished run is unchanged.
export function finishRun(run, now = new Date()) {
  const continued = (run.pauses ?? []).some((p) => p.reason === 'finished' && p.to !== null && p.from === run.finishedAt);
  if (run.finishedAt && !continued) return run;
  const at = now.toISOString();
  return { ...run, finishedAt: at, pauses: [...(run.pauses ?? []), { from: at, to: null, reason: 'finished' }] };
}

export function assertNoOpenPause(run) {
  const open = (run.pauses ?? []).find((p) => p.to === null && p.reason !== 'finished');
  if (open) throw new Error(`Pause open since ${open.from}. Continue the run with /task continue ${run.id}.`);
}

// Working time: start to finish minus the closed pauses (overlaps counted once), rounded up.
export function measure(run, roundUpToMinutes = 1) {
  if (!run.finishedAt) throw new Error(`finishedAt is not set in runs/${run.id}/run.json. Set it when the run finishes.`);
  const start = Date.parse(run.startedAt);
  const end = Date.parse(run.finishedAt);
  let ms = end - start;
  if (!(ms >= 0)) throw new Error(`startedAt and finishedAt in runs/${run.id}/run.json are not valid.`);
  assertNoOpenPause(run);
  const spans = (run.pauses ?? []).filter((p) => p.to !== null)
    .map((p) => [Math.max(Date.parse(p.from), start), Math.min(Date.parse(p.to), end)])
    .filter(([f, t]) => t > f).sort((x, y) => x[0] - y[0]);
  let upTo = start;
  for (const [f, t] of spans) {
    ms -= Math.max(0, t - Math.max(f, upTo));
    upTo = Math.max(upTo, t);
  }
  const step = Math.max(1, Number(roundUpToMinutes) || 1);
  const minutes = Math.ceil(ms / 60_000 / step) * step;
  return { minutes, hours: round2(minutes / 60) };
}

// The per-run hours kept in a Task's description, one `claude-run:<runId> <hours> h` line per run.
// A bare marker with no hours (older Tasks) counts as 0 h.
// Azure's editor may turn the spaces into &nbsp;, &#160; or U+00A0, so those count as spaces.
const SP = '(?:\\s|&nbsp;|&#160;)+';
// The id has the run-id shape, so "claude-run:" in the engineer's prose is left alone.
const LEDGER_LINE = new RegExp(`claude-run:(\\d{8}-\\d{6}-\\d+)(?:${SP}(\\d+(?:\\.\\d+)?)${SP}h)?`, 'g');
export function readLedger(description) {
  return new Map([...String(description ?? '').matchAll(LEDGER_LINE)].map((m) => [m[1], Number(m[2] ?? 0)]));
}

// Replaces every ledger line and bare marker, keeps all other text, then appends the entries by run id.
export function writeLedger(description, ledger) {
  const kept = String(description ?? '').replace(new RegExp(`<div>\\s*${LEDGER_LINE.source}\\s*</div>`, 'g'), '').replace(LEDGER_LINE, '');
  const lines = [...ledger].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([id, h]) => `<div>claude-run:${id} ${h} h</div>`);
  return kept + lines.join('');
}

// Remaining Work goes down by the hours, never below 0. When it is empty it stays empty
// (null), as the Time Log extension leaves it, and the update does not send it.
export const reduceRemaining = (remaining, hours) =>
  remaining === null || remaining === undefined || remaining === '' ? null : Math.max(0, round2(Number(remaining) - hours));

// azure.taskFields for a new task: {startedAt}, {finishedAt} or {parent:<field>|<fallback>}; a dry run leaves parents.
export function taskFieldArgs(map, run, parent) {
  return Object.entries(map ?? {}).map(([ref, template]) => {
    if (NEVER_SET.has(ref)) throw new Error(`azure.taskFields cannot set ${ref}.`);
    const m = String(template).match(PARENT);
    const value = !m ? String(template).replaceAll('{startedAt}', run.startedAt).replaceAll('{finishedAt}', run.finishedAt)
      : parent ? parent[m[1]] || m[2] : template;
    if (!value) throw new Error(`#${run.workItem} has no ${m ? m[1] : ref} and azure.taskFields gives no fallback.`);
    return `${ref}=${value}`;
  });
}

// The local calendar date and ISO week ("2026-W49"), as the Time Log extension stores them.
export function localDate(iso) {
  const d = new Date(iso);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function isoWeek(date) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
  const week = Math.ceil(((d - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86_400_000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

// One Time Log entry per run. The fixed id makes a rerun overwrite it instead of adding a second.
export function timeLogEntry({ runId, run, minutes, type, taskId, user }) {
  const date = localDate(run.finishedAt);
  return { id: `claude-run-${runId}`, minutes, user: user.name, userId: user.id, date, dateWeek: isoWeek(date),
    workItemId: taskId, type, comment: `Claude: ${run.lane} for #${run.workItem}, run ${runId}` };
}

// Every az command is built here and nowhere else. Each is an argv list, run without a shell.
export function buildAzCommands(plan) {
  const boards = (...args) => ['az', 'boards', ...args, '--org', plan.org, '--output', 'json'];
  const rest = (method, url, ...args) =>
    ['az', 'rest', '--method', method, '--resource', ADO_RESOURCE, '--url', url, ...args, '--output', 'json'];
  const docs = String(plan.org).replace(/^https:\/\/dev\.azure\.com\//, 'https://extmgmt.dev.azure.com/') + TIME_LOG_DOCS;
  const quote = (s) => String(s).replaceAll("'", "''");
  const build = {
    find: () => boards('query', '--project', plan.project, '--wiql',
      `SELECT [System.Id] FROM WorkItems WHERE [System.Parent] = ${plan.workItem}` +
      ` AND [System.WorkItemType] = 'Task' AND [System.State] <> 'Removed' AND [System.Tags] CONTAINS '${quote(plan.tag)}'`),
    show: (s) => boards('work-item', 'show', '--id', String(s.id)),
    create: () => boards('work-item', 'create', '--project', plan.project, '--type', 'Task',
      '--title', plan.title, '--description', plan.description,
      '--fields', `System.Tags=${plan.tag}`, ...(plan.createFields ?? [])),
    link: (s) => boards('work-item', 'relation', 'add', '--id', String(s.id),
      '--relation-type', 'parent', '--target-id', String(plan.workItem)),
    update: (s) => boards('work-item', 'update', '--id', String(s.id),
      '--fields', `${CW}=${s.completed}`, ...(s.remaining === null || s.remaining === undefined ? [] : [`${RW}=${s.remaining}`]),
      ...(s.description === undefined ? [] : ['--description', s.description])),
    whoami: () => rest('get', `${plan.org}/_apis/connectionData`,
      '--query', 'authenticatedUser.{id: id, name: customDisplayName || providerDisplayName}'),
    count: () => rest('get', docs, '--query', 'length(@)'),
    timelog: (s) => rest('put', docs, '--headers', 'Content-Type=application/json', '--body', JSON.stringify(s.entry)),
  };
  return plan.steps.map((s) => ({ step: s.step, argv: build[s.step](s) }));
}
