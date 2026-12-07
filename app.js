// The user interface. All checklist logic lives in core.js.
(function () {
  const PATH = '1001_albums_bucket_list.md';
  const app = document.getElementById('app');
  const nav = document.getElementById('nav');

  const state = {
    file: null,        // RepoFile
    data: null,        // { albums, now } parsed from the checklist
    tab: 'pick',
    current: null,     // album currently offered
    step: 'listen',    // 'listen' | 'heard' (which question we're on)
    skipped: new Set(),
    busy: false,
    search: '',        // Status tab filters, kept across re-renders
    onlyHeard: false,
    message: null,     // { kind: 'ok' | 'error', text }
  };

  // ---------- tiny DOM helper ----------
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) {
      if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(kid));
    }
    return el;
  }

  function bar(done, total, big) {
    const fill = h('div');
    fill.style.width = (total ? (100 * done) / total : 0).toFixed(1) + '%';
    return h('div', { class: 'bar' + (big ? ' big' : '') }, fill);
  }

  const pct = (d, t) => (t ? Math.round((100 * d) / t) : 0);

  // ---------- storage (this device's browser only) ----------
  const saved = () => ({ repo: localStorage.getItem('ap_repo'), token: localStorage.getItem('ap_token') });

  function makeFile(repo, token) {
    return new Core.RepoFile({ repo, token, path: PATH });
  }

  async function load() {
    const { text } = await state.file.get();
    state.data = Core.parse(text);
  }

  // ---------- screens ----------
  function render() {
    app.replaceChildren();
    nav.hidden = !state.file;
    if (!state.file) return renderSetup();
    document.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('active', b.dataset.tab === state.tab));
    if (state.message) app.append(h('div', { class: state.message.kind + (state.tab === 'status' ? ' toast' : '') }, state.message.text));
    if (!state.data) return state.message ? null : app.append(h('p', { class: 'muted' }, 'Loading…'));
    if (state.tab === 'pick') renderPick();
    else renderStatus();
  }

  function renderSetup(error) {
    const repo = h('input', { type: 'text', id: 'repo', placeholder: 'your-username/your-repo', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
    const token = h('input', { type: 'password', id: 'token', placeholder: 'github_pat_…', autocomplete: 'off' });
    const err = h('div', { class: 'error', hidden: true });
    const btn = h('button', {
      onclick: async () => {
        const r = repo.value.trim();
        const t = token.value.trim();
        if (!/^[\w.-]+\/[\w.-]+$/.test(r) || !t) {
          err.hidden = false;
          err.textContent = 'Enter the repo as owner/name, and paste your token.';
          return;
        }
        btn.disabled = true;
        btn.textContent = 'Checking…';
        try {
          const file = makeFile(r, t);
          const { text } = await file.get();
          localStorage.setItem('ap_repo', r);
          localStorage.setItem('ap_token', t);
          state.file = file;
          state.data = Core.parse(text);
          nextAlbum();
          render();
        } catch (e) {
          err.hidden = false;
          err.textContent = e.message || 'Could not connect.';
          btn.disabled = false;
          btn.textContent = 'Connect';
        }
      },
    }, 'Connect');

    app.append(
      h('div', { class: 'card' },
        h('h2', {}, 'First-time setup (once per device)'),
        h('p', {}, 'This page needs a GitHub token to read and update your checklist. The token is stored only in this browser.'),
        h('ol', {},
          h('li', {}, 'Open ', h('code', {}, 'github.com/settings/personal-access-tokens/new'), ' (log in if asked).'),
          h('li', {}, 'Token name: your device name, e.g. "phone". Expiration: 1 year.'),
          h('li', {}, 'Repository access: choose "Only select repositories" and pick your checklist repo.'),
          h('li', {}, 'Permissions → Repository permissions → ', h('b', {}, 'Contents: Read and write'), '. Leave everything else as "No access".'),
          h('li', {}, 'Click "Generate token", copy it, and paste it below.')),
        h('label', { for: 'repo' }, 'Checklist repo'), repo,
        h('label', { for: 'token' }, 'Token'), token,
        err,
        h('div', { class: 'row' }, btn)));
  }

  // ----- picking -----
  function nextAlbum() {
    let pool = state.data.albums.filter((a) => !a.heard && !state.skipped.has(a.key));
    if (!pool.length) {
      state.skipped.clear();
      pool = state.data.albums.filter((a) => !a.heard);
    }
    state.current = pool.length ? pool[Math.floor(Math.random() * pool.length)] : null;
    state.step = 'listen';
  }

  async function save(mutateKeyLabelNow, commitMessage) {
    state.busy = true;
    state.message = null;
    render();
    try {
      const text = await state.file.update((t) => Core.applyMark(t, ...mutateKeyLabelNow), commitMessage);
      state.data = Core.parse(text);
      return true;
    } catch (e) {
      state.message = { kind: 'error', text: e.message };
      return false;
    } finally {
      state.busy = false;
    }
  }

  async function wantToListen() {
    const a = state.current;
    if (await save([a.key, Core.label(a)], `Listening: ${Core.label(a)}`)) {
      state.message = { kind: 'ok', text: `✓ Now listening: ${Core.label(a)} — enjoy!` };
      state.current = null;
      state.step = 'done';
    }
    render();
  }

  async function alreadyHeard() {
    const a = state.current;
    if (await save([a.key, null], `Already heard: ${Core.label(a)}`)) {
      state.message = { kind: 'ok', text: `✓ Marked as heard: ${Core.label(a)}` };
      nextAlbum();
    }
    render();
  }

  function renderPick() {
    const a = state.current;
    if (state.step === 'done') {
      return app.append(h('div', { class: 'row' }, h('button', { class: 'alt', onclick: () => { state.message = null; nextAlbum(); render(); } }, 'Pick another album')));
    }
    if (!a) return app.append(h('div', { class: 'card' }, '🎉 You\'ve heard every album on the list!'));

    const question = state.step === 'listen' ? 'Do you want to hear it?' : 'Have you heard it already?';
    const yes = state.step === 'listen' ? wantToListen : alreadyHeard;
    const no = state.step === 'listen'
      ? () => { state.step = 'heard'; state.message = null; render(); }
      : () => { state.skipped.add(a.key); state.message = null; nextAlbum(); render(); };

    app.append(
      h('div', { class: 'card' },
        h('div', { class: 'muted' }, a.year, a.isNew ? ' ' : '', a.isNew ? h('span', { class: 'badge' }, 'new in 2026') : null),
        h('div', { class: 'album' }, h('b', {}, a.artist)),
        h('div', { class: 'album' }, a.title),
        h('p', {}, question),
        h('div', { class: 'row' },
          h('button', { disabled: state.busy, onclick: yes }, state.busy ? 'Saving…' : 'Yes'),
          h('button', { class: 'alt', disabled: state.busy, onclick: no }, 'No'))));
  }

  // ----- status -----
  function renderStatus() {
    const { albums, now } = state.data;
    const heard = albums.filter((a) => a.heard).length;
    const search = h('input', { type: 'search', placeholder: 'Search artist, album or year…' });
    const only = h('input', { type: 'checkbox' });

    const sections = new Map();
    for (const a of albums) {
      if (!sections.has(a.section)) sections.set(a.section, []);
      sections.get(a.section).push(a);
    }

    const blocks = [...sections].map(([name, items]) => {
      const done = items.filter((a) => a.heard).length;
      const lis = items.map((a) => h('li', { class: (a.heard ? 'heard' : '') + ' tap', role: 'checkbox', 'aria-checked': String(a.heard), onclick: () => toggleAlbum(a) },
        h('span', { class: 'box' }, a.heard ? '✓' : ''), `${a.year} `, h('b', {}, a.artist), ` – ${a.title}`,
        a.isNew ? ' ' : '', a.isNew ? h('span', { class: 'badge' }, 'new') : null));
      return { el: h('section', {}, h('h2', {}, name), bar(done, items.length), h('span', { class: 'muted' }, `${done} / ${items.length} (${pct(done, items.length)}%)`), h('ul', {}, lis)), lis };
    });

    function filter() {
      const s = search.value.toLowerCase();
      for (const b of blocks) {
        let shown = 0;
        for (const li of b.lis) {
          const ok = li.textContent.toLowerCase().includes(s) && (!only.checked || li.classList.contains('heard'));
          li.classList.toggle('hidden', !ok);
          if (ok) shown++;
        }
        b.el.classList.toggle('hidden', shown === 0);
      }
    }
    search.addEventListener('input', () => { state.search = search.value; filter(); });
    only.addEventListener('change', () => { state.onlyHeard = only.checked; filter(); });
    search.value = state.search;
    only.checked = state.onlyHeard;
    filter();

    app.append(
      h('div', { class: 'card' }, '🎧 ', h('b', {}, 'Now listening: '), now),
      bar(heard, albums.length, true),
      h('p', { class: 'muted' }, `${heard} / ${albums.length} heard (${pct(heard, albums.length)}%)`),
      h('div', { class: 'row' }, h('button', { class: 'alt', onclick: async () => { await refresh(); } }, '↻ Refresh')),
      h('label', {}, 'Search'), search,
      h('label', {}, only, ' Show only heard albums'),
      ...blocks.map((b) => b.el));
  }

  // Re-render without jumping back to the top of a long list.
  function renderKeepScroll() {
    const y = typeof window.scrollY === 'number' ? window.scrollY : null;
    render();
    if (y !== null && typeof window.scrollTo === 'function') window.scrollTo(0, y);
  }

  async function toggleAlbum(a) {
    if (state.busy) return;
    const heard = !a.heard;
    const name = Core.label(a);
    if (!confirm(heard ? `Mark as heard?\n\n${name}` : `Mark as NOT heard?\n\n${name}`)) return;
    const ok = await save([a.key, null, heard], `${heard ? 'Already heard' : 'Unmarked'}: ${name}`);
    const msg = ok ? { kind: 'ok', text: `✓ ${heard ? 'Marked as heard' : 'Marked as not heard'}: ${name}` } : state.message;
    state.message = msg;
    renderKeepScroll();
    if (ok) setTimeout(() => { if (state.message === msg) { state.message = null; renderKeepScroll(); } }, 3000);
  }

  async function refresh() {
    try { await load(); state.message = null; } catch (e) { state.message = { kind: 'error', text: e.message }; }
    render();
  }

  // ---------- wiring ----------
  document.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => {
    state.tab = b.dataset.tab;
    state.message = null;
    render();
    if (state.tab === 'status') refresh(); // always show the latest from GitHub
  }));

  document.getElementById('signout').addEventListener('click', () => {
    if (!confirm('Remove the token from this device?')) return;
    localStorage.removeItem('ap_repo');
    localStorage.removeItem('ap_token');
    state.file = state.data = state.current = null;
    state.message = null;
    render();
  });

  (async function start() {
    const { repo, token } = saved();
    if (!repo || !token) return render();
    state.file = makeFile(repo, token);
    render();
    try {
      await load();
      nextAlbum();
    } catch (e) {
      state.message = { kind: 'error', text: e.message };
    }
    render();
  })();
})();
