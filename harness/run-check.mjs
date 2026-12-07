// Run every check, record the evidence, print the gate. Nothing else writes evidence.json.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { ROOT, loadConfig, isPlaceholder, runDir, readJson, writeJson, fail } from './lib/config.mjs';
import { isBlocked, MESSAGE } from './guard-sql.mjs';

export const TIMEOUT_MS = 120_000;

export function collectChecks(dir, config) {
  const required = config.checks?.required ?? [];
  const own = readJson(join(dir, 'checks.json'), []);
  if (!Array.isArray(own)) throw new Error('checks.json must be a list of {id, command}.');
  return [...required, ...own];
}

export function runOne(check, dir, timeoutMs = TIMEOUT_MS) {
  const { id, command } = check ?? {};
  if (typeof id !== 'string' || !id || typeof command !== 'string' || !command.trim()) {
    return { id: String(id ?? ''), command: command ?? null, status: 'invalid' };
  }
  if (isPlaceholder(command)) return { id, status: 'not configured' };
  // Checks run outside the Bash hook, so the same read-only rule is applied here.
  if (isBlocked(command)) return { id, command, status: 'blocked', reason: MESSAGE };
  const startedAt = new Date().toISOString();
  const t0 = process.hrtime.bigint();
  const r = spawnSync(command, {
    shell: true,
    cwd: ROOT,
    env: { ...process.env, RUN_DIR: dir },
    timeout: timeoutMs,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  const durationMs = Number((process.hrtime.bigint() - t0) / 1_000_000n);
  return {
    id,
    command,
    exitCode: r.status,
    durationMs,
    startedAt,
    stdoutSha256: createHash('sha256').update(r.stdout ?? '').digest('hex'),
  };
}

// The gate opens only when there is at least one check and every check exited 0.
export function gateOpen(evidence) {
  const seen = new Set();
  for (const e of evidence) {
    if (seen.has(e.id)) return false;
    seen.add(e.id);
  }
  return evidence.length > 0 && evidence.every((e) => e.exitCode === 0);
}

export function runChecks(id, { config = loadConfig(), timeoutMs } = {}) {
  const dir = runDir(id);
  if (!existsSync(join(dir, 'run.json'))) throw new Error(`Run ${id} was not found in runs/.`);
  // Clear old evidence first, so a broken checks.json cannot leave stale passes behind.
  writeJson(join(dir, 'evidence.json'), []);
  const evidence = collectChecks(dir, config).map((c) => runOne(c, dir, timeoutMs));
  writeJson(join(dir, 'evidence.json'), evidence);
  return { evidence, open: gateOpen(evidence) };
}

function main() {
  let result;
  try {
    const { values } = parseArgs({ options: { run: { type: 'string' } } });
    if (!values.run) fail('No run id. Use --run <id>.', 2);
    result = runChecks(values.run);
  } catch (err) {
    fail(err.message);
  }
  console.log(result.open ? 'gate open' : 'gate closed');
  process.exit(result.open ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
