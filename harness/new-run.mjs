// Create runs/<run-id>/ with run.json and work/, then print the run id only.
import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { ROOT, runsDir, writeJson, fail } from './lib/config.mjs';

export const NO_WORK_ITEM = 'No work item. Add the number first: /task #1234 your request';
export const LANES = ['report', 'meeting', 'research'];
export const SIZES = ['small', 'medium', 'large'];

export function makeRunId(workItem, now = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  const date = `${now.getUTCFullYear()}${p(now.getUTCMonth() + 1)}${p(now.getUTCDate())}`;
  const time = `${p(now.getUTCHours())}${p(now.getUTCMinutes())}${p(now.getUTCSeconds())}`;
  return `${date}-${time}-${workItem}`;
}

export function laneNotEnabled() {
  return readFileSync(join(ROOT, 'templates', 'lane-not-enabled.md'), 'utf8').trim();
}

function main() {
  let values;
  try {
    ({ values } = parseArgs({
      options: { 'work-item': { type: 'string' }, lane: { type: 'string' }, size: { type: 'string' } },
    }));
  } catch (err) {
    fail(err.message, 2);
  }
  const workItem = String(values['work-item'] ?? '').replace(/^#/, '');
  if (!/^\d+$/.test(workItem)) fail(NO_WORK_ITEM, 2);
  if (!values.lane) fail('No lane. Add --lane report, --lane meeting or --lane research.', 2);
  if (!LANES.includes(values.lane)) fail(laneNotEnabled(), 3);
  const size = values.size ?? 'medium';
  if (!SIZES.includes(size)) fail('Size must be small, medium or large.', 2);

  const now = new Date();
  const id = makeRunId(workItem, now);
  const dir = join(runsDir(), id);
  try {
    mkdirSync(runsDir(), { recursive: true });
    mkdirSync(dir);
  } catch (err) {
    if (err.code === 'EEXIST') fail(`Run ${id} already exists. Wait one second and start again.`);
    throw err;
  }
  mkdirSync(join(dir, 'work'));
  writeJson(join(dir, 'run.json'), {
    id,
    workItem: Number(workItem),
    lane: values.lane,
    size,
    startedAt: now.toISOString(),
    finishedAt: null,
  });
  console.log(id);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
