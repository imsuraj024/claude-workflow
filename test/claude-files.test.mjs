import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, basename } from 'node:path';
import { ROOT } from '../harness/lib/config.mjs';

const TOOLS = new Set(['Bash', 'Read', 'Write', 'Edit', 'Grep', 'Glob', 'WebSearch', 'WebFetch']);
const knownTool = (t) => TOOLS.has(t) || t.startsWith('mcp__');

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
    checker: ['Read', 'Grep', 'Glob',
      'mcp__claude_ai_Google_Drive__read_file_content', 'mcp__azure-devops__wiki',
      'mcp__azure-devops__wit_work_item', 'mcp__claude_ai_1finance_MCP__get_product_doc'].join(', '),
    writer: 'Read, Write',
    recomputer: 'Read, Write, Bash',
    researcher: [
      'WebSearch',
      'mcp__claude_ai_Google_Drive__search_files',
      'mcp__claude_ai_Google_Drive__read_file_content',
      'mcp__claude_ai_1finance_MCP__get_product_doc',
      'mcp__claude_ai_1finance_MCP__list_skills',
      'mcp__azure-devops__search_wiki', 'mcp__azure-devops__wiki',
      'mcp__azure-devops__wit_work_item',
      'Read', 'Write', 'Grep', 'Glob', 'Bash',
    ].join(', '),
  };
  const files = filesIn('.claude/agents');
  assert.deepEqual(files.map((f) => basename(f, '.md')).sort(), Object.keys(expected).sort());
  for (const file of files) {
    const fm = frontmatter(readFileSync(file, 'utf8'));
    const name = basename(file, '.md');
    assert.equal(fm.name, name);
    assert.ok(fm.description);
    assert.equal(fm.tools, expected[name]);
    if (name === 'checker') for (const t of ['Write', 'Edit', 'Bash']) assert.ok(!fm.tools.split(', ').includes(t), t);
    for (const tool of fm.tools.split(', ')) assert.ok(knownTool(tool), tool);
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
  const search = settings.hooks.PreToolUse.find((e) => e.matcher === 'WebSearch');
  assert.match(search.hooks[0].command, /harness\/guard-search\.mjs/);
  assert.ok(existsSync(join(ROOT, 'harness/guard-search.mjs')));
  // Drive sharing and trashing are blocked from this project (engineer, 2026-12-22).
  for (const rule of ['Bash(az devops *)', 'Bash(git push *)', 'Bash(git commit *)',
    'mcp__claude_ai_Google_Drive__share_file', 'mcp__claude_ai_Google_Drive__trash_file']) {
    assert.ok(settings.permissions.deny.includes(rule), rule);
  }
  // az boards and az rest are allowed on purpose (engineer, 2026-12-14): work items and Time Log entries.
  for (const rule of ['Bash(az boards *)', 'Bash(az rest *)']) assert.ok(!settings.permissions.deny.includes(rule), rule);
});

test('CLAUDE.md stays under 40 lines', () => {
  const lines = readFileSync(join(ROOT, 'CLAUDE.md'), 'utf8').trimEnd().split('\n');
  assert.ok(lines.length < 40, `${lines.length} lines`);
});

test('task.md wires the research lane and CLAUDE.md allows its Google Doc', () => {
  const task = readFileSync(join(ROOT, '.claude/commands/task.md'), 'utf8');
  for (const s of ['pause --reason clarity', 'runs/<id>/clarity.md', 'contract.research.md',
    'brief.research.md', 'save-source.mjs', 'check-claim.mjs --run <id> --claim <claimId>',
    'check-claim.mjs --run <id> --done', 'google-workspace', 'doc.json', 'research-lane-spike.md',
    'work/claims-<subId>.json', 'Options  {options}']) {
    assert.ok(task.includes(s), `task.md lacks ${s}`);
  }
  const rules = readFileSync(join(ROOT, 'CLAUDE.md'), 'utf8');
  assert.match(rules, /private Google Doc/);
  assert.match(rules, /report, meeting and research lanes/);
  assert.ok(!rules.includes('report and meeting lanes only'));
  for (const s of ['holds { "error" }', 'resume the clarity step']) assert.ok(task.includes(s), s);
});

test('README covers the research lane', () => {
  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
  for (const s of ['save-source.mjs', 'check-claim.mjs', 'internal-terms.txt', 'research']) {
    assert.ok(readme.includes(s), `README lacks ${s}`);
  }
});
