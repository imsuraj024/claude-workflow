// PreToolUse hook for Bash: database commands may only read.
// Exit 2 blocks the call and shows stderr to Claude; exit 0 lets it through.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const MESSAGE = 'Blocked: this workflow reads data only. Use SELECT.';

const DB_TOOL = /\b(psql|bq|sqlcmd|mysql|pg_dump)\b/i;
const WRITE_WORD = new RegExp(
  '\\b(insert|update|delete|drop|alter|truncate|create|grant|revoke|merge|replace|call|execute|vacuum|reindex|copy)\\b',
  'i',
);
const BQ_WRITE = new Set(['load', 'rm', 'mk', 'cp', 'update', 'insert', 'truncate', 'extract']);
const BQ_COMMANDS = new Set([...BQ_WRITE, 'query', 'ls', 'show', 'head', 'wait', 'cancel', 'version',
  'help', 'init', 'shell', 'mkdef', 'partition', 'get-iam-policy', 'set-iam-policy',
  'add-iam-policy-binding', 'remove-iam-policy-binding']);

// The bq subcommand is the first known command word after bq. Global flags, and flag
// values such as --project_id my-project, may come before it.
function bqSubcommands(command) {
  const found = [];
  for (const segment of command.split(/;|&&|\|\||\||\n/)) {
    const tokens = segment.trim().split(/\s+/).map((t) => t.replace(/^["'`($]+|["'`)]+$/g, ''));
    const at = tokens.findIndex((t) => /(^|\/)bq$/i.test(t));
    if (at < 0) continue;
    const sub = tokens.slice(at + 1).find((t) => !t.startsWith('-') && BQ_COMMANDS.has(t.toLowerCase()));
    if (sub) found.push(sub.toLowerCase());
  }
  return found;
}

// The whole command is checked as written. "--" is never stripped: CLI flags look like
// SQL comments, and stripping them would hide the SQL that follows.
export function isBlocked(command) {
  if (typeof command !== 'string' || !DB_TOOL.test(command)) return false;
  if (WRITE_WORD.test(command)) return true;
  return bqSubcommands(command).some((s) => BQ_WRITE.has(s));
}

function main() {
  let command;
  try {
    command = JSON.parse(readFileSync(0, 'utf8'))?.tool_input?.command;
  } catch {
    process.exit(0);
  }
  if (isBlocked(command)) {
    process.stderr.write(MESSAGE + '\n');
    process.exit(2);
  }
  process.exit(0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
