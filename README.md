# album-picker

A small web page for my private `1001_albums` checklist. It picks a random album I haven't heard,
marks albums as heard, and shows my progress. It works on phone and PC.

This repo contains **only the page's code**. No album data and no secrets live here:
the page reads and updates the checklist file in my private repo through the GitHub API,
using a fine-grained token that is stored only in each device's browser.

## Setup on a new device (about a minute)

1. Open the page and follow the on-screen setup, or:
2. Go to <https://github.com/settings/personal-access-tokens/new>
3. Name: the device (e.g. "phone"). Expiration: 1 year.
4. Repository access → **Only select repositories** → the checklist repo.
5. Repository permissions → **Contents: Read and write** (everything else: No access).
6. Generate, copy, paste into the page together with `owner/repo`.

To revoke a lost device: GitHub → Settings → Developer settings → Fine-grained tokens → Delete.

## Files

- `index.html` – the page
- `app.js` – user interface
- `core.js` – checklist parsing and GitHub API logic
- `style.css` – styling
