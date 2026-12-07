// Pure logic: parsing the checklist, marking albums, talking to the GitHub API.
// No DOM access here, so it can be tested on its own.
(function (root) {
  const ALBUM_RE = /^- \[( |x|X)\] (\d{4}) — (.+?) – (.+?)( \(Added 2026\))?\s*$/;
  const SECTION_RE = /^## (.+?) \(\d+ albums\)\s*$/;
  const NOW_PREFIX = '**Now listening:** ';
  const UNCHECKED = /^- \[[ xX]\]/;

  function parse(text) {
    const albums = [];
    let section = '';
    let now = 'nothing yet';
    for (const line of text.split('\n')) {
      let m;
      if ((m = SECTION_RE.exec(line))) {
        section = m[1];
      } else if ((m = ALBUM_RE.exec(line))) {
        albums.push({
          // key = the line as if unchecked, so an album can be found even if it was ticked elsewhere
          key: line.replace(UNCHECKED, '- [ ]').replace(/\r$/, ''),
          heard: m[1] !== ' ',
          year: m[2],
          artist: m[3],
          title: m[4],
          isNew: !!m[5],
          section,
        });
      } else if (line.startsWith(NOW_PREFIX)) {
        now = line.slice(NOW_PREFIX.length).replace(/\r$/, '');
      }
    }
    return { albums, now };
  }

  function label(a) {
    return `${a.artist} – ${a.title} (${a.year})`;
  }

  // Returns new file text with the album ticked (heard = true) or unticked (heard = false),
  // and "Now listening" set, if given.
  function applyMark(text, key, nowLabel, heard = true) {
    const lines = text.split('\n');
    const i = lines.findIndex((l) => l.replace(UNCHECKED, '- [ ]').replace(/\r$/, '') === key);
    if (i === -1) throw new Error('That album is no longer in the checklist file.');
    lines[i] = lines[i].replace(UNCHECKED, heard ? '- [x]' : '- [ ]');
    if (nowLabel) {
      const j = lines.findIndex((l) => l.startsWith(NOW_PREFIX));
      if (j !== -1) lines[j] = NOW_PREFIX + nowLabel;
    }
    return lines.join('\n');
  }

  function b64encode(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(bin);
  }

  function b64decode(b64) {
    const bin = atob(b64.replace(/\s/g, ''));
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  }

  function explain(status) {
    if (status === 401) return 'GitHub rejected the token. It may be wrong or expired — sign out and enter a new one.';
    if (status === 403) return 'The token is not allowed to do that. It needs "Contents: Read and write" on the repo (or you hit a rate limit — wait a minute).';
    if (status === 404) return 'Repo or file not found. Check the repo name, and that the token has access to that repo.';
    return `GitHub returned an error (${status}).`;
  }

  class RepoFile {
    constructor({ repo, token, path, fetchImpl }) {
      this.repo = repo;
      this.token = token;
      this.path = path;
      this.fetch = fetchImpl || ((...a) => root.fetch(...a));
    }

    get url() {
      return `https://api.github.com/repos/${this.repo}/contents/${this.path}`;
    }

    get headers() {
      return {
        Authorization: `Bearer ${this.token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      };
    }

    async get() {
      const r = await this.fetch(this.url, { headers: this.headers, cache: 'no-store' });
      if (!r.ok) throw Object.assign(new Error(explain(r.status)), { status: r.status });
      const j = await r.json();
      return { text: b64decode(j.content), sha: j.sha };
    }

    // Re-reads the latest file, applies `mutate`, and saves with a commit message.
    // If the file changed in between (e.g. the Python script pushed), it retries once.
    async update(mutate, message) {
      for (let attempt = 0; attempt < 2; attempt++) {
        const { text, sha } = await this.get();
        const next = mutate(text);
        if (next === text) return text;
        const r = await this.fetch(this.url, {
          method: 'PUT',
          headers: { ...this.headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ message, content: b64encode(next), sha }),
        });
        if (r.ok) return next;
        if ((r.status === 409 || r.status === 422) && attempt === 0) continue;
        throw Object.assign(new Error(explain(r.status)), { status: r.status });
      }
    }
  }

  const api = { parse, label, applyMark, b64encode, b64decode, RepoFile };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Core = api;
})(typeof window !== 'undefined' ? window : globalThis);
