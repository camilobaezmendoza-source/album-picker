// Smoke test of app.js using a tiny fake DOM (no browser needed). Run with: node --test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const Core = require('../core.js');

class El {
  constructor(tag) {
    this.nodeType = 1; this.tag = tag; this.children = []; this.attrs = {}; this.listeners = {}; this.style = {};
    this.hidden = false; this.disabled = false; this.value = ''; this.checked = false; this.dataset = {};
    const set = (this._cls = new Set());
    this.classList = {
      add: (c) => set.add(c), remove: (c) => set.delete(c), contains: (c) => set.has(c),
      toggle: (c, on) => { if (on === undefined ? !set.has(c) : on) set.add(c); else set.delete(c); },
    };
  }
  set className(v) { this._cls.clear(); v.split(/\s+/).filter(Boolean).forEach((c) => this._cls.add(c)); }
  get className() { return [...this._cls].join(' '); }
  setAttribute(k, v) { this.attrs[k] = v; if (k === 'hidden') this.hidden = true; if (k === 'disabled') this.disabled = true; if (k.startsWith('data-')) this.dataset[k.slice(5)] = v; }
  addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
  append(...k) { this.children.push(...k); }
  replaceChildren(...k) { this.children = k; }
  set textContent(v) { this.children = [{ nodeType: 3, text: String(v) }]; }
  get textContent() { return this.children.map((c) => (c.nodeType === 3 ? c.text : c.textContent)).join(''); }
  async click() { for (const f of this.listeners.click || []) await f({}); await new Promise((r) => setImmediate(r)); }
  find(pred, out = []) { if (pred(this)) out.push(this); this.children.forEach((c) => c.find && c.find(pred, out)); return out; }
  button(text) { return this.find((e) => e.tag === 'button' && e.textContent === text)[0]; }
}

function makeBrowser(fetchImpl) {
  const ctl = { confirm: true, asked: [], timers: [] };
  const byId = { app: new El('main'), nav: new El('nav'), signout: new El('button') };
  const tabs = ['pick', 'status'].map((t) => { const b = new El('button'); b.dataset.tab = t; return b; });
  const store = new Map();
  const document = {
    getElementById: (id) => byId[id],
    createElement: (t) => new El(t),
    createTextNode: (t) => ({ nodeType: 3, text: String(t) }),
    querySelectorAll: (sel) => (sel === '[data-tab]' ? tabs : []),
  };
  const sandbox = {
    document, console, setImmediate, setTimeout: (f) => ctl.timers.push(f), Core, confirm: (m) => { ctl.asked.push(m); return ctl.confirm; },
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) },
  };
  sandbox.window = sandbox;
  // make Core.RepoFile use the fake network
  const Orig = Core.RepoFile;
  sandbox.Core = { ...Core, RepoFile: class extends Orig { constructor(o) { super({ ...o, fetchImpl }); } } };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../app.js'), 'utf8'), sandbox);
  return { app: byId.app, nav: byId.nav, tabs, store, signout: byId.signout, ctl };
}

const SAMPLE = [
  '# T', '', '**Now listening:** nothing yet', '', '## 1970s (2 albums)', '',
  '- [ ] 1970 — Crosby, Stills, Nash & Young – Déjà Vu',
  '- [x] 1972 — Nick Drake – Pink Moon', '',
].join('\n');

function server() {
  const s = { text: SAMPLE, sha: 'a', commits: [] };
  s.fetch = async (url, o = {}) => {
    const r = (status, body) => ({ ok: status < 300, status, json: async () => body });
    if (o.headers.Authorization !== 'Bearer tok') return r(401, {});
    if (!o.method) return r(200, { sha: s.sha, content: Core.b64encode(s.text) });
    const b = JSON.parse(o.body);
    assert.equal(b.sha, s.sha);
    s.text = Core.b64decode(b.content); s.sha += 'x'; s.commits.push(b.message);
    return r(200, {});
  };
  return s;
}

const tick = () => new Promise((r) => setImmediate(r));

test('setup → pick → yes marks it as Now listening and commits', async () => {
  const s = server();
  const b = makeBrowser(s.fetch);
  assert.equal(b.nav.hidden, true);
  assert.match(b.app.textContent, /First-time setup/);

  const [repo, token] = b.app.find((e) => e.tag === 'input');
  repo.value = 'me/list'; token.value = 'tok';
  await b.app.button('Connect').click();

  assert.equal(b.nav.hidden, false);
  assert.equal(b.store.get('ap_repo'), 'me/list');
  assert.match(b.app.textContent, /Déjà Vu/); // the only unheard album
  assert.match(b.app.textContent, /Do you want to hear it\?/);

  await b.app.button('Yes').click();
  assert.deepEqual(s.commits, ['Listening: Crosby, Stills, Nash & Young – Déjà Vu (1970)']);
  assert.match(s.text, /- \[x\] 1970/);
  assert.match(s.text, /\*\*Now listening:\*\* Crosby, Stills, Nash & Young – Déjà Vu \(1970\)/);
  assert.match(b.app.textContent, /Now listening/);
  assert.ok(b.app.button('Pick another album'));
});

test('No → Have you heard it? → Yes marks as heard; then everything is heard', async () => {
  const s = server();
  const b = makeBrowser(s.fetch);
  const [repo, token] = b.app.find((e) => e.tag === 'input');
  repo.value = 'me/list'; token.value = 'tok';
  await b.app.button('Connect').click();

  await b.app.button('No').click();
  assert.match(b.app.textContent, /Have you heard it already\?/);
  await b.app.button('Yes').click();
  assert.deepEqual(s.commits, ['Already heard: Crosby, Stills, Nash & Young – Déjà Vu (1970)']);
  assert.match(b.app.textContent, /heard every album/);
});

test('No → No keeps it unheard and nothing is committed', async () => {
  const s = server();
  const b = makeBrowser(s.fetch);
  const [repo, token] = b.app.find((e) => e.tag === 'input');
  repo.value = 'me/list'; token.value = 'tok';
  await b.app.button('Connect').click();
  await b.app.button('No').click();
  await b.app.button('No').click();
  assert.equal(s.commits.length, 0);
  assert.match(s.text, /- \[ \] 1970/);
});

test('status tab shows progress and the album list', async () => {
  const s = server();
  const b = makeBrowser(s.fetch);
  const [repo, token] = b.app.find((e) => e.tag === 'input');
  repo.value = 'me/list'; token.value = 'tok';
  await b.app.button('Connect').click();
  await b.tabs[1].click(); await tick();
  const text = b.app.textContent;
  assert.match(text, /1 \/ 2 heard \(50%\)/);
  assert.match(text, /Nick Drake/);
  assert.match(text, /1970s/);
});

test('bad token shows an error and does not save it', async () => {
  const s = server();
  const b = makeBrowser(s.fetch);
  const [repo, token] = b.app.find((e) => e.tag === 'input');
  repo.value = 'me/list'; token.value = 'wrong';
  await b.app.button('Connect').click();
  assert.match(b.app.textContent, /rejected the token/);
  assert.equal(b.store.get('ap_token'), undefined);
});

test('sign out clears the token and returns to setup', async () => {
  const s = server();
  const b = makeBrowser(s.fetch);
  const [repo, token] = b.app.find((e) => e.tag === 'input');
  repo.value = 'me/list'; token.value = 'tok';
  await b.app.button('Connect').click();
  assert.ok(b.store.get('ap_token'));
  await b.signout.click();
  assert.equal(b.store.get('ap_token'), undefined);
  assert.equal(b.nav.hidden, true);
  assert.match(b.app.textContent, /First-time setup/);
});

async function connectedOnStatus(s) {
  const b = makeBrowser(s.fetch);
  const [repo, token] = b.app.find((e) => e.tag === 'input');
  repo.value = 'me/list'; token.value = 'tok';
  await b.app.button('Connect').click();
  await b.tabs[1].click(); await tick();
  return b;
}
const row = (b, text) => b.app.find((e) => e.tag === 'li' && e.textContent.includes(text))[0];

test('tapping an unheard album ticks it after confirming, and commits', async () => {
  const s = server();
  const b = await connectedOnStatus(s);
  await row(b, 'Déjà Vu').click(); await tick();
  assert.match(b.ctl.asked[0], /Mark as heard\?[\s\S]*Déjà Vu/);
  assert.deepEqual(s.commits, ['Already heard: Crosby, Stills, Nash & Young – Déjà Vu (1970)']);
  assert.match(s.text, /- \[x\] 1970/);
  assert.match(b.app.textContent, /2 \/ 2 heard \(100%\)/);
  assert.ok(row(b, 'Déjà Vu').classList.contains('heard'));
});

test('tapping a heard album unticks it', async () => {
  const s = server();
  const b = await connectedOnStatus(s);
  await row(b, 'Pink Moon').click(); await tick();
  assert.match(b.ctl.asked[0], /Mark as NOT heard/);
  assert.deepEqual(s.commits, ['Unmarked: Nick Drake – Pink Moon (1972)']);
  assert.match(s.text, /- \[ \] 1972/);
  assert.match(b.app.textContent, /0 \/ 2 heard \(0%\)/);
});

test('cancelling the confirmation changes nothing', async () => {
  const s = server();
  const b = await connectedOnStatus(s);
  b.ctl.confirm = false;
  await row(b, 'Pink Moon').click(); await tick();
  assert.equal(s.commits.length, 0);
  assert.match(s.text, /- \[x\] 1972/);
});

test('the search box keeps its text after a tap', async () => {
  const s = server();
  const b = await connectedOnStatus(s);
  const search = b.app.find((e) => e.tag === 'input' && e.attrs.type === 'search')[0];
  search.value = 'drake';
  for (const f of search.listeners.input) f({});
  await row(b, 'Pink Moon').click(); await tick();
  const search2 = b.app.find((e) => e.tag === 'input' && e.attrs.type === 'search')[0];
  assert.equal(search2.value, 'drake');
  assert.ok(row(b, 'Déjà Vu').classList.contains('hidden'));
  assert.ok(!row(b, 'Pink Moon').classList.contains('hidden'));
});

test('a failed save shows an error and leaves the list as it was', async () => {
  // reads work, every write is rejected
  const reads = server();
  const b = makeBrowser(async (u, o = {}) => (o.method ? { ok: false, status: 403, json: async () => ({}) } : reads.fetch(u, o)));
  const [repo, token] = b.app.find((e) => e.tag === 'input');
  repo.value = 'me/list'; token.value = 'tok';
  await b.app.button('Connect').click();
  await b.tabs[1].click(); await tick();
  await row(b, 'Déjà Vu').click(); await tick();
  assert.match(b.app.textContent, /not allowed to do that/);
  assert.ok(!row(b, 'Déjà Vu').classList.contains('heard'));
  assert.equal(reads.text, SAMPLE);
});

test('the confirmation toast disappears by itself', async () => {
  const s = server();
  const b = await connectedOnStatus(s);
  await row(b, 'Déjà Vu').click(); await tick();
  assert.match(b.app.textContent, /✓ Marked as heard/);
  for (const f of b.ctl.timers) await f();
  assert.doesNotMatch(b.app.textContent, /✓ Marked as heard/);
});
