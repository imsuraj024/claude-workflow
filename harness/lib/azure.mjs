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

export function measure(run, roundUpToMinutes = 1) {
  if (!run.finishedAt) throw new Error(`finishedAt is not set in runs/${run.id}/run.json. Set it when the run finishes.`);
  const ms = Date.parse(run.finishedAt) - Date.parse(run.startedAt);
  if (!(ms >= 0)) throw new Error(`startedAt and finishedAt in runs/${run.id}/run.json are not valid.`);
  const step = Math.max(1, Number(roundUpToMinutes) || 1);
  const minutes = Math.ceil(ms / 60_000 / step) * step;
  return { minutes, hours: round2(minutes / 60) };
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
      ` AND [System.WorkItemType] = 'Task' AND [System.Tags] CONTAINS '${quote(plan.tag)}'`),
    show: (s) => boards('work-item', 'show', '--id', String(s.id)),
    create: () => boards('work-item', 'create', '--project', plan.project, '--type', 'Task',
      '--title', plan.title, '--description', `Measured Claude time for run ${plan.runId}. ${plan.marker}`,
      '--fields', `System.Tags=${plan.tag}`, ...(plan.createFields ?? [])),
    link: (s) => boards('work-item', 'relation', 'add', '--id', String(s.id),
      '--relation-type', 'parent', '--target-id', String(plan.workItem)),
    update: (s) => boards('work-item', 'update', '--id', String(s.id),
      '--fields', `${CW}=${s.completed}`, ...(s.remaining === null || s.remaining === undefined ? [] : [`${RW}=${s.remaining}`])),
    whoami: () => rest('get', `${plan.org}/_apis/connectionData`,
      '--query', 'authenticatedUser.{id: id, name: customDisplayName || providerDisplayName}'),
    count: () => rest('get', docs, '--query', 'length(@)'),
    timelog: (s) => rest('put', docs, '--headers', 'Content-Type=application/json', '--body', JSON.stringify(s.entry)),
  };
  return plan.steps.map((s) => ({ step: s.step, argv: build[s.step](s) }));
}
