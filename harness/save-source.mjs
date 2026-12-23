// The only writer of a research run's sources.json and work/sources/ files.
import { mkdirSync, readFileSync, writeFileSync, openSync, closeSync, unlinkSync, realpathSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { runDir, readJson, writeJson } from './lib/config.mjs';

const TYPES = ['web', 'drive', 'wiki', 'workitem', 'productdoc', 'code'];
const TIERS = ['primary', 'secondary', 'tertiary'];
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ' };

// Out of range or surrogate code points become U+FFFD instead of throwing.
const codePoint = (n) => (n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff) ? '\uFFFD' : String.fromCodePoint(n));

export function extractText(html) {
  return html
    .replace(/<(script|style|noscript)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => codePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => codePoint(Number(d)))
    .replace(/&#39;/g, "'")
    .replace(/&(amp|lt|gt|quot|nbsp);/g, (_, n) => NAMED[n])
    .replace(/\s+/g, ' ')
    .trim();
}

export function mask(text) {
  return text
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[masked]')
    .replace(/(?<![\dA-Za-z])(?:\+91[ -]?)?[6-9]\d{4}[ -]?\d{5}(?!\d)/g, '[masked]')
    .replace(/(?<!\d)\d{4}[ -]\d{4}[ -]\d{4}(?:[ -]\d{4})?(?!\d)/g, '[masked]')
    .replace(/(?<![A-Za-z])[A-Z]{5}\d{4}[A-Z](?![A-Za-z])/g, '[masked]')
    .replace(/(?<!\d)\d{11,18}(?!\d)/g, '[masked]');
}

// The scratch copy is unmasked: delete it only when its real path is <run>/work/tmp-*.txt.
// realpathSync.native, unlike the JS version, also returns the on-disk case on macOS.
export function removeScratch(dir, from) {
  let work, real;
  try { work = realpathSync.native(join(dir, 'work')); real = realpathSync.native(from); } catch { return; }
  if (dirname(real) === work && /^tmp-.*\.txt$/.test(basename(real))) unlinkSync(real);
}

async function fetchWeb(ref, fetchImpl) {
  let body, isHtml;
  try {
    const res = await fetchImpl(ref, { signal: AbortSignal.timeout(20_000) });
    const type = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (!res.ok || (type !== 'text/html' && type !== 'text/plain')) return null;
    body = await res.text();
    isHtml = type === 'text/html';
  } catch {
    return null; // timeout, DNS, TLS or reset: unreachable
  }
  return isHtml ? extractText(body) : body;
}

// Exclusive lock file so parallel saves cannot take the same id.
async function withLock(dir, fn) {
  const lock = join(dir, 'sources.lock');
  for (let i = 0; ; i++) {
    try { closeSync(openSync(lock, 'wx')); break; } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      if (i >= 200) throw new Error('sources.json is busy; try again.');
      await sleep(50);
    }
  }
  try { return await fn(); } finally { unlinkSync(lock); }
}

function gitOut(...args) {
  const r = spawnSync('git', args, { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`${args.join(' ')} failed. Give --ref a file inside a git repository.`);
  return r.stdout.trim();
}

export async function saveSource(runId, { type, ref, title, tier, from, now = new Date(), fetchImpl = fetch }) {
  const dir = runDir(runId);
  if (!TYPES.includes(type)) throw new Error(`--type must be one of ${TYPES.join(', ')}.`);
  if (!TIERS.includes(tier)) throw new Error(`--tier must be one of ${TIERS.join(', ')}.`);
  const file = join(dir, 'sources.json');
  const extra = {};
  let text;
  if (type === 'web') {
    text = await fetchWeb(ref, fetchImpl);
  } else if (type === 'code') {
    text = readFileSync(ref, 'utf8');
    const repo = gitOut('-C', dirname(resolve(ref)), 'rev-parse', '--show-toplevel');
    extra.commit = gitOut('-C', repo, 'rev-parse', 'HEAD');
    if (gitOut('-C', repo, 'status', '--porcelain', '--', resolve(ref))) extra.dirty = true;
  } else {
    if (!from) throw new Error(`--from <text file> is required for type ${type}.`);
    text = readFileSync(from, 'utf8');
    removeScratch(dir, from);
  }
  if (text != null) text = mask(text);
  return withLock(dir, async () => {
    const list = readJson(file, []);
    const id = `s${list.length + 1}`;
    const entry = { id, type, ref, title, tier, status: 'saved', file: `work/sources/${id}.txt`, sha256: null, savedAt: now.toISOString(), ...extra };
    if (text == null) {
      Object.assign(entry, { status: 'unreachable', file: null });
    } else {
      mkdirSync(join(dir, 'work', 'sources'), { recursive: true });
      writeFileSync(join(dir, entry.file), text, 'utf8');
      entry.sha256 = createHash('sha256').update(text, 'utf8').digest('hex');
    }
    writeJson(file, [...list, entry]);
    return entry;
  });
}

const argError = (message) => Object.assign(new Error(message), { exitCode: 2 });

// Nothing in the try exits, so the finally removes an in-run scratch file on every path.
async function main() {
  let dir, from;
  try {
    const { values: v } = parseArgs({ options: {
      run: { type: 'string' }, type: { type: 'string' }, ref: { type: 'string' },
      title: { type: 'string' }, tier: { type: 'string' }, from: { type: 'string' },
    } });
    if (!v.run) throw argError('--run is missing. Pass --run <value>.');
    dir = runDir(v.run);
    from = v.from;
    for (const k of ['type', 'ref', 'title', 'tier']) if (!v[k]) throw argError(`--${k} is missing. Pass --${k} <value>.`);
    if (!TYPES.includes(v.type)) throw argError(`--type must be one of ${TYPES.join(', ')}.`);
    if (!TIERS.includes(v.tier)) throw argError(`--tier must be one of ${TIERS.join(', ')}.`);
    if (v.type !== 'web' && v.type !== 'code' && !v.from) throw argError(`--from <text file> is required for type ${v.type}.`);
    const entry = await saveSource(v.run, v);
    if (entry.status === 'unreachable') {
      process.stdout.write(`unreachable ${entry.ref}\n`);
      process.exitCode = 3;
    } else {
      process.stdout.write(`${entry.id}\n`);
    }
  } catch (err) {
    process.stderr.write(err.message + '\n');
    process.exitCode = err.exitCode ?? 1;
  } finally {
    try {
      if (dir && from) removeScratch(dir, from);
    } catch (err) {
      process.stderr.write(`${from} could not be removed: ${err.message}. Delete it by hand.\n`);
      process.exitCode = 1;
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
