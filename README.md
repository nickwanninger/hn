# HN

Minimal read-only Hacker News reader. It is a static PWA with no build step and no dependencies.

- Stories, items, users: Firebase HN API (`hacker-news.firebaseio.com`).
- Comment trees, user submissions and comments: Algolia HN API (`hn.algolia.com`).
- Vote, reply, submit, login: links open `news.ycombinator.com`. HN sends no CORS headers, so a browser-only app cannot do these actions.

## Run locally

    python3 -m http.server 8787

Open http://localhost:8787.

## Deploy

GitHub Pages serves the repository root of the `main` branch. All paths are relative, so the app works under a subpath such as `/hn/`.

## Install on iPad

Open the deployed URL in Safari, tap Share, then "Add to Home Screen".

## Routes

`#/top` `#/new` `#/best` `#/ask` `#/show` `#/jobs` `#/item/<id>` `#/user/<name>` `#/user/<name>/comments` `#/me`

Tap the active feed tab to reload it.

## Service worker

`sw.js` is network-first for the app's own files. Change `CACHE` in `sw.js` to remove old cached files.
