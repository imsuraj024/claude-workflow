// PreToolUse hook for Bash: a database command must match one of three read-only shapes.
// Exit 2 blocks the call and shows stderr to Claude; exit 0 lets it through.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const MESSAGE = 'Blocked: database commands must match the read-only shapes in '
  + '.claude/agents/data-fetcher.md. To search for these words, use the Grep tool.';

// True when a name is a whole word of the command line, with quotes and backslashes removed first.
// shortcut: a text guard cannot see a name hidden by ps${x}ql, globs or node -e; read-only credentials are the real control.
export const hasToken = (command, names) =>
  new RegExp(`(^|[\\s;&|(/\`$,={])(${names.join('|')})($|[\\s;&|)\\s,}])`, 'i').test(command.replace(/['"\\]/g, ''));
const DB_TOOLS = ['psql', 'bq', 'sqlcmd', 'mysql', 'mariadb', 'mysqladmin', 'mysqlimport', 'pg_dump', 'pg_restore'];
const WRITE_WORD = new RegExp(
  '\\b(insert|update|delete|drop|alter|truncate|create|grant|revoke|merge|replace|call|execute|vacuum|reindex|copy|export|load|into|dblink\\w*|setval|set_config)\\b',
  'i',
);

const ID = '\\w[\\w.:-]*';
const SQL = "'([^'\\\\]*)'"; // no quote and no backslash, so the SQL cannot be split or escaped
const OUT = '(?: > runs/\\d{8}-\\d{6}-\\d+/work/[\\w.-]+\\.csv)?';
const shape = (s) => new RegExp(`^${s}${OUT}$`);
const SHAPES = [
  shape(`PGOPTIONS='-c default_transaction_read_only=on' psql "\\$[A-Z_][A-Z0-9_]*" --no-psqlrc -v ON_ERROR_STOP=1 --csv -c ${SQL}`),
  shape(`bq query --project_id=${ID} --use_legacy_sql=false --maximum_bytes_billed=\\d+ --format=csv --max_rows=\\d+ ${SQL}`),
  shape(`bq(?: --project_id=${ID})?(?: --format=(?:json|prettyjson))? (?:ls|show|head)(?: --max_results=\\d+)?(?: --n=\\d+)? ${ID}`),
];

// One SELECT or WITH statement, with at most one ";" at the very end.
const sqlOk = (sql) => sql === undefined
  || (/^\s*(select|with)\b/i.test(sql) && !sql.replace(/;$/, '').includes(';') && !WRITE_WORD.test(sql));

export function isBlocked(command) {
  if (typeof command !== 'string' || !hasToken(command, DB_TOOLS)) return false;
  return !SHAPES.some((re) => {
    const m = re.exec(command);
    return m !== null && sqlOk(m[1]);
  });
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
