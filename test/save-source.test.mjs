import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, realpathSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { extractText, mask, saveSource } from '../harness/save-source.mjs';

const ID = '20261222-101500-4182';
const CLI = new URL('../harness/save-source.mjs', import.meta.url).pathname;

function setup() {
  const runs = mkdtempSync(join(tmpdir(), 'cw-src-'));
  mkdirSync(join(runs, ID));
  return runs;
}
const cli = (runs, ...args) => spawnSync(process.execPath, [CLI, '--run', ID, ...args],
  { encoding: 'utf8', env: { ...process.env, WORKFLOW_RUNS_DIR: runs } });
const sources = (runs) => JSON.parse(readFileSync(join(runs, ID, 'sources.json'), 'utf8'));

function serve(handler) {
  return new Promise((res) => {
    const server = createServer(handler).listen(0, '127.0.0.1', () =>
      res({ url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() }));
  });
}

test('saves a web page as text with sha256 and an id', async () => {
  const runs = setup();
  const srv = await serve((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end('<html><body><p>Hello world</p></body></html>');
  });
  const args = ['--type', 'web', '--ref', `${srv.url}/a`, '--title', 'A page', '--tier', 'secondary'];
  const r = await new Promise((ok) => {
    import('node:child_process').then(({ execFile }) =>
      execFile(process.execPath, [CLI, '--run', ID, ...args], { env: { ...process.env, WORKFLOW_RUNS_DIR: runs } },
        (err, stdout) => ok({ code: err ? err.code : 0, stdout })));
  });
  srv.close();
  assert.equal(r.code, 0);
  assert.equal(r.stdout, 's1\n');
  const [e] = sources(runs);
  assert.equal(e.id, 's1');
  assert.equal(e.status, 'saved');
  assert.equal(e.file, 'work/sources/s1.txt');
  const text = readFileSync(join(runs, ID, e.file), 'utf8');
  assert.equal(text, 'Hello world');
  assert.equal(e.sha256, createHash('sha256').update(text, 'utf8').digest('hex'));
  assert.match(e.savedAt, /^\d{4}-/);
});

test('a 404, a PDF content type and a timeout are recorded unreachable with exit 3', async () => {
  const runs = setup();
  const srv = await serve((req, res) => {
    if (req.url === '/missing') { res.writeHead(404, { 'content-type': 'text/html' }); res.end('nope'); }
    else { res.writeHead(200, { 'content-type': 'application/pdf' }); res.end('%PDF'); }
  });
  const run = (path) => new Promise((ok) => {
    import('node:child_process').then(({ execFile }) =>
      execFile(process.execPath, [CLI, '--run', ID, '--type', 'web', '--ref', `${srv.url}${path}`, '--title', 't', '--tier', 'tertiary'],
        { env: { ...process.env, WORKFLOW_RUNS_DIR: runs } }, (err, stdout) => ok({ code: err ? err.code : 0, stdout })));
  });
  const a = await run('/missing');
  const b = await run('/doc.pdf');
  srv.close();
  assert.equal(a.code, 3);
  assert.equal(a.stdout, `unreachable ${srv.url}/missing\n`);
  assert.equal(b.code, 3);
  process.env.WORKFLOW_RUNS_DIR = runs;
  const timeout = await saveSource(ID, {
    type: 'web', ref: 'http://example.invalid/x', title: 't', tier: 'tertiary',
    fetchImpl: async () => { throw new DOMException('timed out', 'TimeoutError'); },
  });
  assert.equal(timeout.status, 'unreachable');
  const list = sources(runs);
  assert.deepEqual(list.slice(0, 2).map((e) => [e.id, e.status, e.file, e.sha256]),
    [['s1', 'unreachable', null, null], ['s2', 'unreachable', null, null]]);
  assert.equal(existsSync(join(runs, ID, 'work', 'sources', 's1.txt')), false);
});

test('extractText drops script and style and decodes entities', () => {
  const html = '<style>p{color:red}</style><script>var x=1;</script><noscript>no</noscript>'
    + '<p>A &amp; B &lt;c&gt; &quot;d&quot; it&#39;s&nbsp;ok &#65;&#x42;</p>\n\n  <p>next   line</p>';
  assert.equal(extractText(html), 'A & B <c> "d" it\'s ok AB next line');
});

test('an out-of-range numeric entity gives U+FFFD and the page is still saved', async () => {
  assert.equal(extractText('a&#1114112;b&#x110000;c&#xD800;d'), 'a\uFFFDb\uFFFDc\uFFFDd');
  const runs = setup();
  process.env.WORKFLOW_RUNS_DIR = runs;
  const e = await saveSource(ID, {
    type: 'web', ref: 'http://x.test/', title: 't', tier: 'tertiary',
    fetchImpl: async () => new Response('<p>ok &#1114112;</p>', { headers: { 'content-type': 'text/html' } }),
  });
  assert.equal(e.status, 'saved');
});

test('parallel saves get unique ids and one file each', async () => {
  const runs = setup();
  process.env.WORKFLOW_RUNS_DIR = runs;
  const n = 8;
  const out = await Promise.all(Array.from({ length: n }, (_, i) => saveSource(ID, {
    type: 'web', ref: `http://x.test/${i}`, title: 't', tier: 'tertiary',
    fetchImpl: async () => new Response(`page ${i}`, { headers: { 'content-type': 'text/plain' } }),
  })));
  const ids = out.map((e) => e.id).sort();
  assert.deepEqual(ids, Array.from({ length: n }, (_, i) => `s${i + 1}`).sort());
  assert.equal(sources(runs).length, n);
  for (const e of out) assert.equal(readFileSync(join(runs, ID, e.file), 'utf8'), `page ${e.ref.split('/').pop() === '' ? '' : e.ref.split('/').pop()}`);
  assert.equal(existsSync(join(runs, ID, 'sources.lock')), false);
});

test('mask hides an email, a +91 phone, a PAN and a 12-digit number but keeps 2026 and 217262', () => {
  const out = mask('mail a.b@x.com call +91 9876543210 or 9123456789 pan ABCDE1234F acct 123456789012 year 2026 id 217262');
  assert.equal(out, 'mail [masked] call [masked] or [masked] pan [masked] acct [masked] year 2026 id 217262');
});

test('drive without --from exits 2', () => {
  const runs = setup();
  const r = cli(runs, '--type', 'drive', '--ref', 'file1', '--title', 't', '--tier', 'primary');
  assert.equal(r.status, 2);
  assert.equal(existsSync(join(runs, ID, 'sources.json')), false);
});

test('drive with --from saves masked text', () => {
  const runs = setup();
  const from = join(runs, 'in.txt');
  writeFileSync(from, 'contact a@b.co now');
  const r = cli(runs, '--type', 'drive', '--ref', 'file1', '--title', 't', '--tier', 'primary', '--from', from);
  assert.equal(r.status, 0);
  assert.equal(readFileSync(join(runs, ID, 'work/sources/s1.txt'), 'utf8'), 'contact [masked] now');
});

test('code source records the repo commit', () => {
  const runs = setup();
  const repo = mkdtempSync(join(tmpdir(), 'cw-repo-'));
  const git = (...a) => spawnSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { encoding: 'utf8' });
  git('init');
  writeFileSync(join(repo, 'f.js'), 'const a = 1;\n');
  git('add', 'f.js');
  git('commit', '-m', 'x');
  const head = git('rev-parse', 'HEAD').stdout.trim();
  const r = cli(runs, '--type', 'code', '--ref', join(repo, 'f.js'), '--title', 'f', '--tier', 'primary');
  assert.equal(r.status, 0, r.stderr);
  const [e] = sources(runs);
  assert.equal(e.commit, head);
  assert.equal(readFileSync(join(runs, ID, e.file), 'utf8'), 'const a = 1;\n');
  assert.equal(e.dirty, undefined);
  writeFileSync(join(repo, 'f.js'), 'const a = 2;\n');
  assert.equal(cli(runs, '--type', 'code', '--ref', join(repo, 'f.js'), '--title', 'f', '--tier', 'primary').status, 0);
  const d = sources(runs)[1];
  assert.equal(d.dirty, true);
  assert.equal(d.commit, head);
});

test('mask hides spaced or hyphenated mobiles and 4-digit groups but keeps 2026 2027 and 217262', () => {
  for (const s of ['98765 43210', '+91-98765-43210', '+91 98765 43210', '1234 5678 9012', '4111 1111 1111 1111', '4111-1111-1111-1111']) {
    assert.equal(mask(`x ${s} y`), 'x [masked] y', s);
  }
  assert.equal(mask('years 2026 2027 id 217262'), 'years 2026 2027 id 217262');
});

test('a --from scratch file inside the run folder is removed after the save; one outside is kept', () => {
  const runs = setup();
  const inside = join(runs, ID, 'work', 'tmp-q1-1.txt');
  mkdirSync(join(runs, ID, 'work'), { recursive: true });
  writeFileSync(inside, 'call 98765 43210');
  const r = cli(runs, '--type', 'drive', '--ref', 'file1', '--title', 't', '--tier', 'primary', '--from', inside);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(existsSync(inside), false);
  assert.equal(readFileSync(join(runs, ID, 'work/sources/s1.txt'), 'utf8'), 'call [masked]');
  const outside = join(runs, 'out.txt');
  writeFileSync(outside, 'plain text');
  assert.equal(cli(runs, '--type', 'wiki', '--ref', 'p', '--title', 't', '--tier', 'secondary', '--from', outside).status, 0);
  assert.equal(existsSync(outside), true);
});

test('an invalid --tier exits 2 and still removes an in-run --from file, even by a symlinked path', () => {
  const runs = setup();
  mkdirSync(join(runs, ID, 'work'), { recursive: true });
  const inside = join(runs, ID, 'work', 'tmp-q1-1.txt');
  writeFileSync(inside, 'call 98765 43210');
  const r = cli(runs, '--type', 'drive', '--ref', 'file1', '--title', 't', '--tier', 'top', '--from', inside);
  assert.equal(r.status, 2);
  assert.equal(existsSync(inside), false);
  // tmpdir is behind a symlink on macOS (/var -> /private/var), so the real path differs from the runs path.
  writeFileSync(inside, 'call 98765 43210');
  const real = join(realpathSync(runs), ID, 'work', 'tmp-q1-1.txt');
  assert.equal(cli(runs, '--type', 'drive', '--ref', 'file1', '--title', 't', '--tier', 'top', '--from', real).status, 2);
  assert.equal(existsSync(inside), false);
  writeFileSync(inside, 'x');
  assert.equal(cli(runs, '--type', 'drive', '--ref', 'file1', '--tier', 'primary', '--from', inside).status, 2);
  assert.equal(existsSync(inside), false, 'missing --title');
});

test('a --from file outside the run folder survives an error', () => {
  const runs = setup();
  const outside = join(runs, 'out.txt');
  writeFileSync(outside, 'plain text');
  assert.equal(cli(runs, '--type', 'drive', '--ref', 'file1', '--title', 't', '--tier', 'top', '--from', outside).status, 2);
  assert.equal(existsSync(outside), true);
});

test('only a work/tmp-*.txt --from file is deleted; contract.md passed as --from survives a bad --tier', () => {
  const runs = setup();
  mkdirSync(join(runs, ID, 'work'), { recursive: true });
  const contract = join(runs, ID, 'contract.md');
  const other = join(runs, ID, 'work', 'notes.txt');
  const tmp = join(runs, ID, 'work', 'tmp-q1-1.txt');
  for (const f of [contract, other, tmp]) writeFileSync(f, 'text');
  for (const f of [contract, other, tmp]) {
    assert.equal(cli(runs, '--type', 'drive', '--ref', 'file1', '--title', 't', '--tier', 'top', '--from', f).status, 2);
  }
  assert.equal(existsSync(contract), true);
  assert.equal(existsSync(other), true);
  assert.equal(existsSync(tmp), false);
  assert.equal(cli(runs, '--type', 'drive', '--ref', 'file1', '--title', 't', '--tier', 'primary', '--from', contract).status, 0);
  assert.equal(existsSync(contract), true, 'kept after a successful save too');
});
