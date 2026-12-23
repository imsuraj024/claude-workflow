// PreToolUse hook for WebSearch: a query may carry general terms only, never an
// email, phone, long number, customer code or a listed internal name.
// Exit 2 blocks the call and shows stderr to Claude; exit 0 lets it through.
import { readFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// WORKFLOW_INTERNAL_TERMS overrides the path (the tests use it).
const termsFile = () => process.env.WORKFLOW_INTERNAL_TERMS || new URL('../config/internal-terms.txt', import.meta.url);
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Returns the reason a query is leaky, or null.
export function isLeaky(query, terms = []) {
  if (/[^\s@]+@[^\s@]+\.[^\s@]+/.test(query)) return 'the email address';
  if (/(?<!\d)(?:\+91[\s-]?|0)?\d(?:[\s-]?\d){9}(?!\d)/.test(query)) return 'the phone number';
  if (/\d{6,}/.test(query)) return 'the long number';
  if (/(?<![a-z0-9])(?=[a-z0-9]*\d)(?=[a-z0-9]*[a-z])[a-z0-9]{8,}(?![a-z0-9])/i.test(query)) return 'the code';
  for (const t of terms) {
    if (new RegExp(`(?<![a-z0-9])${esc(t).replace(/\s+/g, '\\s+')}(?![a-z0-9])`, 'i').test(query)) return `"${t}"`;
  }
  return null;
}

// A missing file means no terms; any other read failure throws.
function loadTerms() {
  let text = '';
  try {
    text = readFileSync(termsFile(), 'utf8');
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  return text.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
}

const block = (msg) => {
  process.stderr.write(`Blocked: ${msg}\n`);
  process.exit(2);
};

function main() {
  let query;
  try {
    query = JSON.parse(readFileSync(0, 'utf8'))?.tool_input?.query;
  } catch { /* handled below */ }
  if (typeof query !== 'string') block('could not read the search request.');
  let terms;
  try {
    terms = loadTerms();
  } catch {
    block('could not read config/internal-terms.txt.');
  }
  const reason = isLeaky(query, terms);
  if (reason) block(`web searches use general terms only. Remove ${reason} and search again.`);
  process.exit(0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) main();
