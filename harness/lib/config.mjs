// Configuration, placeholders, run paths and the check-config command.
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const CONFIG_REL = 'config/workflow.config.json';

const PLACEHOLDER = /<<[A-Z][A-Z0-9_]*>>/g;
const RUN_ID = /^\d{8}-\d{6}-\d+$/;

export function loadConfig(file = process.env.WORKFLOW_CONFIG || join(ROOT, CONFIG_REL)) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

export function isPlaceholder(v) {
  if (Array.isArray(v)) return v.some(isPlaceholder);
  return typeof v === 'string' && new RegExp(PLACEHOLDER.source).test(v);
}

export function getPath(config, path) {
  return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), config);
}

export function requireConfigured(path, config = loadConfig()) {
  const v = getPath(config, path);
  if (v === undefined || v === null || v === '') {
    throw new Error(`${path} is missing. Set it in ${CONFIG_REL}.`);
  }
  if (isPlaceholder(v)) {
    const name = String(v).match(new RegExp(PLACEHOLDER.source))?.[0] ?? path;
    throw new Error(`${name} is not configured. Set it in ${CONFIG_REL}.`);
  }
  return v;
}

export function runsDir() {
  return process.env.WORKFLOW_RUNS_DIR ? resolve(process.env.WORKFLOW_RUNS_DIR) : join(ROOT, 'runs');
}

export function isRunId(id) {
  return typeof id === 'string' && RUN_ID.test(id);
}

export function runDir(id) {
  if (!isRunId(id)) throw new Error(`Run id ${id} is not valid. Use the id new-run printed.`);
  return join(runsDir(), id);
}

export function readJson(file, fallback) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    if (fallback !== undefined && err.code === 'ENOENT') return fallback;
    throw err;
  }
}

export function writeJson(file, data) {
  writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
}

export function fail(message, code = 1) {
  process.stderr.write(message + '\n');
  process.exit(code);
}

// check-config: every placeholder used in the repo must be in the README table, and back.
const SKIP_DIRS = new Set(['.git', 'node_modules', 'runs']);

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) {
      if (!SKIP_DIRS.has(name)) walk(full, out);
    } else if (st.size < 2_000_000) {
      out.push(full);
    }
  }
  return out;
}

export function tablePlaceholders(readme) {
  const names = new Set();
  for (const line of readme.split('\n')) {
    const m = line.match(/^\|\s*`?(<<[A-Z][A-Z0-9_]*>>)`?\s*\|/);
    if (m) names.add(m[1]);
  }
  return names;
}

export function checkPlaceholders(root = ROOT) {
  const readmePath = join(root, 'README.md');
  const table = tablePlaceholders(readFileSync(readmePath, 'utf8'));
  const used = new Map();
  for (const file of walk(root)) {
    if (file === readmePath) continue;
    const text = readFileSync(file, 'utf8');
    if (text.includes('\0')) continue;
    for (const name of text.match(PLACEHOLDER) ?? []) {
      if (!used.has(name)) used.set(name, new Set());
      used.get(name).add(relative(root, file));
    }
  }
  const missing = [...used.keys()].filter((n) => !table.has(n)).sort();
  const unused = [...table].filter((n) => !used.has(n)).sort();
  return { table, used, missing, unused };
}

function main(argv) {
  if (argv[0] !== 'check') fail('Usage: node harness/lib/config.mjs check', 2);
  const { table, used, missing, unused } = checkPlaceholders();
  for (const n of missing) console.log(`Not in README.md  ${n}  used in ${[...used.get(n)].join(', ')}`);
  for (const n of unused) console.log(`Not used anywhere  ${n}  listed in README.md`);
  if (missing.length || unused.length) process.exit(1);
  console.log(`Placeholders  ${table.size} listed in README.md, all used, none missing.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2));
}
