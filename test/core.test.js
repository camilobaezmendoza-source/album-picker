// Run with: node --test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Core = require('../core.js');

// Set CHECKLIST_FILE=/path/to/checklist.md to test against the real file; otherwise a small sample is used.
const REAL = process.env.CHECKLIST_FILE || '';
const SAMPLE = [
  '# Title', '', '**Now listening:** nothing yet', '',
  '## 1970s (2 albums)', '',
  '- [ ] 1970 — Crosby, Stills, Nash & Young – Déjà Vu',
  '- [x] 1972 — Nick Drake – Pink Moon', '',
  '## 2010s – 2026 (1 albums)', '',
  '- [ ] 2024 — Charli xcx – Brat (Added 2026)', '',
].join('\n');
const text = REAL && fs.existsSync(REAL) ? fs.readFileSync(REAL, 'utf8') : SAMPLE;

const diffLines = (a, b) => {
  const x = a.split('\n'), y = b.split('\n');
  assert.equal(x.length, y.length, 'line count must not change');
  return x.map((l, i) => (l === y[i] ? null : [l, y[i]])).filter(Boolean);
};

test('parse reads every album line and the section names', () => {
  const { albums } = Core.parse(text);
  const expected = text.split('\n').filter((l) => /^- \[[ xX]\] /.test(l)).length;
  assert.equal(albums.length, expected);
  assert.ok(albums.every((a) => a.artist && a.title && /^\d{4}$/.test(a.year) && a.section));
});

test('parse: details of a known entry', () => {
  const { albums } = Core.parse(SAMPLE);
  assert.deepEqual(albums.map((a) => [a.year, a.artist, a.title, a.heard, a.isNew, a.section]), [
    ['1970', 'Crosby, Stills, Nash & Young', 'Déjà Vu', false, false, '1970s'],
    ['1972', 'Nick Drake', 'Pink Moon', true, false, '1970s'],
    ['2024', 'Charli xcx', 'Brat', false, true, '2010s – 2026'],
  ]);
});

test('parse reads the Now listening line', () => {
  assert.equal(Core.parse(SAMPLE).now, 'nothing yet');
});

test('applyMark ticks exactly one line', () => {
  const a = Core.parse(text).albums.find((x) => !x.heard);
  const out = Core.applyMark(text, a.key, null);
  const d = diffLines(text, out);
  assert.equal(d.length, 1);
  assert.equal(d[0][1], d[0][0].replace('- [ ]', '- [x]'));
});

test('applyMark also updates Now listening when asked', () => {
  const a = Core.parse(text).albums.find((x) => !x.heard);
  const out = Core.applyMark(text, a.key, Core.label(a));
  assert.equal(diffLines(text, out).length, 2);
  assert.equal(Core.parse(out).now, Core.label(a));
  assert.ok(Core.parse(out).albums.find((x) => x.key === a.key).heard);
});

test('applyMark is harmless if the album was already ticked elsewhere', () => {
  const a = Core.parse(SAMPLE).albums[1]; // Pink Moon, already [x]
  assert.equal(Core.applyMark(SAMPLE, a.key, null), SAMPLE);
});

test('applyMark can untick an album, touching only that line', () => {
  const a = Core.parse(SAMPLE).albums[1]; // Pink Moon, heard
  const out = Core.applyMark(SAMPLE, a.key, null, false);
  const d = diffLines(SAMPLE, out);
  assert.deepEqual(d, [['- [x] 1972 — Nick Drake – Pink Moon', '- [ ] 1972 — Nick Drake – Pink Moon']]);
  assert.equal(Core.applyMark(out, a.key, null, false), out); // unticking twice is harmless
  assert.equal(Core.parse(out).now, 'nothing yet');           // Now listening is left alone
});

test('applyMark throws if the album is gone', () => {
  assert.throws(() => Core.applyMark(SAMPLE, '- [ ] 1999 — Nobody – Nothing', null), /no longer/);
});

test('base64 round-trips accents, dashes and a large file', () => {
  const s = 'Déjà Vu — Sigur Rós – Ágætis byrjun ☃';
  assert.equal(Core.b64decode(Core.b64encode(s)), s);
  assert.equal(Core.b64decode(Core.b64encode(text)), text);
  // GitHub returns base64 with newlines inside
  assert.equal(Core.b64decode(Core.b64encode(s).replace(/(.{20})/g, '$1\n')), s);
});

// ---------- fake GitHub ----------
function fakeGitHub(initial, { token = 'good', sneakyEdit } = {}) {
  const repo = { text: initial, sha: 's1', commits: [], puts: 0 };
  const calls = [];
  const res = (status, body) => ({ ok: status < 300, status, json: async () => body });
  const impl = async (url, opts = {}) => {
    calls.push({ url, method: opts.method || 'GET' });
    if (opts.headers.Authorization !== `Bearer ${token}`) return res(401, {});
    if (!url.endsWith('/repos/me/list/contents/list.md')) return res(404, {});
    if (!opts.method) return res(200, { sha: repo.sha, content: Core.b64encode(repo.text) });
    repo.puts++;
    if (sneakyEdit && repo.puts === 1) { // someone else saves between our read and our write
      repo.text = sneakyEdit(repo.text); repo.sha = 's2';
    }
    const body = JSON.parse(opts.body);
    if (body.sha !== repo.sha) return res(409, {});
    repo.text = Core.b64decode(body.content);
    repo.sha = 's' + (repo.commits.length + 10);
    repo.commits.push(body.message);
    return res(200, {});
  };
  return { repo, calls, file: (t = token) => new Core.RepoFile({ repo: 'me/list', token: t, path: 'list.md', fetchImpl: impl }) };
}

test('RepoFile.update saves with the commit message', async () => {
  const gh = fakeGitHub(SAMPLE);
  const a = Core.parse(SAMPLE).albums[0];
  const out = await gh.file().update((t) => Core.applyMark(t, a.key, Core.label(a)), 'Listening: X');
  assert.deepEqual(gh.repo.commits, ['Listening: X']);
  assert.equal(gh.repo.text, out);
  assert.ok(Core.parse(gh.repo.text).albums[0].heard);
});

test('RepoFile.update retries on a conflict and keeps the other edit', async () => {
  // The other writer (e.g. the Python script) ticks Brat while we tick Déjà Vu.
  const [dejavu, , brat] = Core.parse(SAMPLE).albums;
  const gh = fakeGitHub(SAMPLE, { sneakyEdit: (t) => Core.applyMark(t, brat.key, null) });
  await gh.file().update((t) => Core.applyMark(t, dejavu.key, null), 'Already heard: Déjà Vu');
  const final = Core.parse(gh.repo.text).albums;
  assert.ok(final[0].heard && final[2].heard, 'both edits must survive');
  assert.equal(gh.repo.puts, 2);
});

test('RepoFile.update gives up after one retry', async () => {
  const gh = fakeGitHub(SAMPLE, { sneakyEdit: (t) => t });
  gh.repo.puts = 0;
  const file = gh.file();
  const orig = file.fetch;
  file.fetch = async (u, o) => { // always conflict
    const r = await orig(u, o);
    if (o && o.method === 'PUT') return { ok: false, status: 409, json: async () => ({}) };
    return r;
  };
  await assert.rejects(file.update((t) => Core.applyMark(t, Core.parse(SAMPLE).albums[0].key, null), 'x'), /GitHub returned an error \(409\)/);
});

test('RepoFile.update skips the commit when nothing changes', async () => {
  const gh = fakeGitHub(SAMPLE);
  const a = Core.parse(SAMPLE).albums[1]; // already heard
  await gh.file().update((t) => Core.applyMark(t, a.key, null), 'noop');
  assert.equal(gh.repo.commits.length, 0);
});

test('a wrong or expired token gives a clear error', async () => {
  const gh = fakeGitHub(SAMPLE);
  await assert.rejects(gh.file('bad').get(), /rejected the token/);
});

test('a wrong repo name gives a clear error', async () => {
  const gh = fakeGitHub(SAMPLE);
  const f = new Core.RepoFile({ repo: 'me/other', token: 'good', path: 'list.md', fetchImpl: gh.file().fetch });
  await assert.rejects(f.get(), /Repo or file not found/);
});
