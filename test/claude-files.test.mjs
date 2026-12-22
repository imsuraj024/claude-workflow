import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, basename } from 'node:path';
import { ROOT } from '../harness/lib/config.mjs';

const TOOLS = new Set(['Bash', 'Read', 'Write', 'Edit', 'Grep', 'Glob']);

function frontmatter(text) {
  const m = text.match(/^---\n([\s\S]*?)\n---\n/);
  if (!m) return null;
  const fields = {};
  for (const line of m[1].split('\n')) {
    const kv = line.match(/^([a-z-]+):\s*(.*)$/);
    assert.ok(kv, `frontmatter line is not "key: value": ${line}`);
    fields[kv[1]] = kv[2].replace(/^"(.*)"$/, '$1');
  }
  return fields;
}

// Repository paths mentioned in a file. runs/ is created at runtime, so it is skipped.
function referencedPaths(text) {
  const found = text.match(/\b(?:harness|templates|config|docs|test)\/[\w./-]*\w/g) ?? [];
  return [...new Set(found)];
}

// The config and dictionary are local-only (gitignored); a fresh clone has their
// examples until `npm run setup` copies them into place.
function exampleOf(p) {
  return p
    .replace(/^config\/workflow\.config\.json$/, 'config/workflow.config.example.json')
    .replace(/^config\/dictionary(?=\/|$)/, 'config/dictionary.example');
}

function filesIn(dir) {
  return readdirSync(join(ROOT, dir)).filter((f) => f.endsWith('.md')).map((f) => join(ROOT, dir, f));
}

test('commands have description and argument-hint frontmatter', () => {
  const files = filesIn('.claude/commands');
  assert.deepEqual(files.map((f) => basename(f)).sort(), ['log.md', 'review.md', 'task.md']);
  for (const file of files) {
    const fm = frontmatter(readFileSync(file, 'utf8'));
    assert.ok(fm, `${file} has no frontmatter`);
    assert.ok(fm.description, `${file} has no description`);
    assert.ok(fm['argument-hint'], `${file} has no argument-hint`);
  }
  const task = frontmatter(readFileSync(join(ROOT, '.claude/commands/task.md'), 'utf8'));
  assert.equal(task['argument-hint'], '#<work item> <request>');
});

test('agents have name, description and the specified tools', () => {
  const expected = {
    'data-fetcher': 'Bash, Read, Write',
    analyst: 'Bash, Read, Write',
    checker: 'Read, Grep, Glob',
    writer: 'Read, Write',
    recomputer: 'Read, Write, Bash',
  };
  const files = filesIn('.claude/agents');
  assert.deepEqual(files.map((f) => basename(f, '.md')).sort(), Object.keys(expected).sort());
  for (const file of files) {
    const fm = frontmatter(readFileSync(file, 'utf8'));
    const name = basename(file, '.md');
    assert.equal(fm.name, name);
    assert.ok(fm.description);
    assert.equal(fm.tools, expected[name]);
    for (const tool of fm.tools.split(', ')) assert.ok(TOOLS.has(tool), tool);
  }
});

test('commands and agents reference only files that exist', () => {
  for (const file of [...filesIn('.claude/commands'), ...filesIn('.claude/agents')]) {
    for (const p of referencedPaths(readFileSync(file, 'utf8'))) {
      assert.ok(existsSync(join(ROOT, p)) || existsSync(join(ROOT, exampleOf(p))),
        `${basename(file)} references missing ${p}`);
    }
  }
});

test('settings register the SQL guard and deny direct Azure and git writes', () => {
  const settings = JSON.parse(readFileSync(join(ROOT, '.claude/settings.json'), 'utf8'));
  const [entry] = settings.hooks.PreToolUse;
  assert.equal(entry.matcher, 'Bash');
  assert.equal(entry.hooks[0].type, 'command');
  assert.match(entry.hooks[0].command, /harness\/guard-sql\.mjs/);
  assert.ok(existsSync(join(ROOT, 'harness/guard-sql.mjs')));
  for (const rule of ['Bash(az devops *)', 'Bash(git push *)', 'Bash(git commit *)']) {
    assert.ok(settings.permissions.deny.includes(rule), rule);
  }
  // az boards and az rest are allowed on purpose (engineer, 2026-12-14): work items and Time Log entries.
  for (const rule of ['Bash(az boards *)', 'Bash(az rest *)']) assert.ok(!settings.permissions.deny.includes(rule), rule);
});

test('CLAUDE.md stays under 40 lines', () => {
  const lines = readFileSync(join(ROOT, 'CLAUDE.md'), 'utf8').trimEnd().split('\n');
  assert.ok(lines.length < 40, `${lines.length} lines`);
});
