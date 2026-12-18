// Read-only Hacker News client.
// Stories and users come from the Firebase HN API. Comment trees and user
// submissions come from the Algolia HN API. Both APIs allow CORS.
// Actions that need an HN session (vote, reply, submit, login) open
// news.ycombinator.com, because HN sends no CORS headers.

const FB = 'https://hacker-news.firebaseio.com/v0';
const ALGOLIA = 'https://hn.algolia.com/api/v1';
const HN = 'https://news.ycombinator.com';
const PAGE_SIZE = 30;
const FEED_TTL_MS = 5 * 60 * 1000;
const USER_KEY = 'hn.user';

const FEEDS = {
  top: 'topstories',
  new: 'newstories',
  best: 'beststories',
  ask: 'askstories',
  show: 'showstories',
  jobs: 'jobstories',
};

const main = document.querySelector('main');

// Feed name -> { ids, items, scrollY, loadedAt }
const feeds = new Map();

// Incremented on each navigation. An async view stops when the value changes.
let navToken = 0;
let currentFeed = null;

// ---------- helpers ----------

async function getJSON(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}

const getItem = id => getJSON(`${FB}/item/${id}.json`);

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, ch => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
  ));
}

function isHttp(url) {
  return /^https?:\/\//i.test(url ?? '');
}

function domain(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

function ago(unixSeconds) {
  const s = Math.max(0, Date.now() / 1000 - unixSeconds);
  if (s < 3600) return `${Math.max(1, Math.floor(s / 60))}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 86400 * 365) return `${Math.floor(s / 86400)}d`;
  return `${Math.floor(s / (86400 * 365))}y`;
}

function plural(n, word) {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function status(text) {
  main.innerHTML = `<p class="status">${esc(text)}</p>`;
}

// HN text is HTML. Keep only the tags HN produces, and only http(s) links.
const ALLOWED_TAGS = new Set(['P', 'A', 'I', 'EM', 'B', 'STRONG', 'PRE', 'CODE', 'BR']);

function sanitize(html) {
  const doc = new DOMParser().parseFromString(`<body>${html ?? ''}</body>`, 'text/html');
  clean(doc.body);
  return doc.body.innerHTML;
}

function clean(node) {
  for (const child of [...node.childNodes]) {
    if (child.nodeType === Node.TEXT_NODE) continue;
    if (child.nodeType !== Node.ELEMENT_NODE) { child.remove(); continue; }
    clean(child);
    if (!ALLOWED_TAGS.has(child.tagName)) { child.replaceWith(...child.childNodes); continue; }
    const href = child.getAttribute('href');
    for (const attr of [...child.attributes]) child.removeAttribute(attr.name);
    if (child.tagName === 'A' && isHttp(href)) setLink(child, href);
  }
}

// Links to HN items open in this app. Other links open in a new tab.
function setLink(a, href) {
  const m = href.match(/^https?:\/\/news\.ycombinator\.com\/item\?id=(\d+)/);
  if (m) { a.href = `#/item/${m[1]}`; return; }
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener';
}

function userLink(name) {
  return name ? `<a href="#/user/${encodeURIComponent(name)}">${esc(name)}</a>` : '[deleted]';
}

// ---------- stories ----------

// s uses the Firebase item shape: id, title, url, score, by, time, descendants, type.
function storyMeta(s) {
  const parts = [];
  if (s.score != null && s.type !== 'job') parts.push(plural(s.score, 'point'));
  if (s.by && s.type !== 'job') parts.push(`by ${userLink(s.by)}`);
  parts.push(`<a href="#/item/${s.id}">${ago(s.time)}</a>`);
  if (s.type !== 'job') {
    const n = s.descendants ?? 0;
    parts.push(`<a href="#/item/${s.id}">${n ? plural(n, 'comment') : 'discuss'}</a>`);
  }
  return parts.join(' · ');
}

function storyTitle(s) {
  if (isHttp(s.url)) {
    return `<a class="title" href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.title)}</a>`
      + ` <span class="domain">${esc(domain(s.url))}</span>`;
  }
  return `<a class="title" href="#/item/${s.id}">${esc(s.title)}</a>`;
}

// Lucide icons (ISC license), lucide-static v1.94.0.
const ICON_ATTRS = 'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"'
  + ' stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';
const ICON_SHARE = `<svg ${ICON_ATTRS}><path d="M12 2v13"/><path d="m16 6-4-4-4 4"/>`
  + `<path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/></svg>`;
const ICON_OPEN = `<svg ${ICON_ATTRS}><path d="M15 3h6v6"/><path d="M10 14 21 3"/>`
  + `<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>`;

// The story link, or the HN page for a story without a link.
function storyUrl(s) {
  return isHttp(s.url) ? s.url : `${HN}/item?id=${s.id}`;
}

function storyRow(s) {
  const url = esc(storyUrl(s));
  return `<li><div class="row">`
    + `<div class="body">${storyTitle(s)}<div class="meta">${storyMeta(s)}</div></div>`
    + `<div class="icons">`
    + `<button type="button" class="icon" data-share="${url}" data-title="${esc(s.title)}" aria-label="share">${ICON_SHARE}</button>`
    + `<a class="icon" href="${url}" target="_blank" rel="noopener" aria-label="open">${ICON_OPEN}</a>`
    + `</div></div></li>`;
}

// Share sheet when the browser has one, else copy the link.
main.addEventListener('click', async e => {
  const button = e.target.closest('button[data-share]');
  if (!button) return;
  const { share: url, title } = button.dataset;
  if (navigator.share) {
    try { await navigator.share({ title, url }); } catch { /* The user closed the sheet. */ }
  } else {
    await navigator.clipboard?.writeText(url);
  }
});

function storyList(stories, start = 1) {
  return `<ol class="stories" start="${start}">${stories.map(storyRow).join('')}</ol>`;
}

// ---------- views ----------

async function showFeed(name, token) {
  let feed = feeds.get(name);
  const stale = !feed || Date.now() - feed.loadedAt > FEED_TTL_MS;

  if (stale) {
    status('loading…');
    const ids = await getJSON(`${FB}/${FEEDS[name]}.json`);
    if (token !== navToken) return;
    feed = { ids, items: [], scrollY: 0, loadedAt: Date.now() };
    feeds.set(name, feed);
    await loadPage(feed);
    if (token !== navToken) return;
  }

  currentFeed = name;
  renderFeed(feed);
  window.scrollTo(0, feed.scrollY);
}

async function loadPage(feed) {
  const next = feed.ids.slice(feed.items.length, feed.items.length + PAGE_SIZE);
  const items = await Promise.all(next.map(id => getItem(id).catch(() => null)));
  feed.items.push(...items);
}

function renderFeed(feed) {
  const visible = feed.items.filter(s => s && !s.deleted && !s.dead);
  const hasMore = feed.items.length < feed.ids.length;
  main.innerHTML = storyList(visible) + (hasMore ? '<button class="more">more</button>' : '');

  const button = main.querySelector('button.more');
  if (!button) return;
  button.addEventListener('click', async () => {
    button.disabled = true;
    button.textContent = 'loading…';
    await loadPage(feed);
    const y = window.scrollY;
    renderFeed(feed);
    window.scrollTo(0, y);
  });
}

async function showItem(id, token) {
  status('loading…');
  const [item, tree] = await Promise.all([
    getItem(id),
    getJSON(`${ALGOLIA}/items/${id}`).catch(() => null),
  ]);
  if (token !== navToken) return;
  if (!item) { status('item not found'); return; }

  const hnUrl = `${HN}/item?id=${item.id}`;
  const isComment = item.type === 'comment';

  let head = '<div class="item-head">';
  if (isComment) {
    head += `<div class="meta">${userLink(item.by)} · ${ago(item.time)}`
      + ` · <a href="#/item/${item.parent}">parent</a></div>`;
  } else {
    head += `<h1>${storyTitle(item)}</h1><div class="meta">${storyMeta(item)}</div>`;
  }
  if (item.text) head += `<div class="text">${sanitize(item.text)}</div>`;
  head += `<div class="actions">`
    + `<a href="${hnUrl}" target="_blank" rel="noopener">vote / reply on HN</a>`
    + `</div></div>`;

  let body;
  if (!tree) {
    body = `<p class="status">comments unavailable · <a href="${hnUrl}" target="_blank" rel="noopener">open on HN</a></p>`;
  } else {
    // Algolia does not keep HN's rank order. The Firebase kids list does.
    const rank = new Map((item.kids ?? []).map((kid, i) => [kid, i]));
    const kids = [...tree.children].sort(
      (a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity),
    );
    body = `<div class="comments">${kids.map(c => commentHTML(c, item.id)).join('')}</div>`;
  }

  main.innerHTML = head + body;
  window.scrollTo(0, 0);
}

function countDescendants(c) {
  return c.children.reduce((n, kid) => n + 1 + countDescendants(kid), 0);
}

function commentHTML(c, rootId) {
  if (!c.text && !c.children.length) return '';
  const n = countDescendants(c);
  const reply = `${HN}/reply?id=${c.id}&goto=${encodeURIComponent(`item?id=${rootId}#${c.id}`)}`;
  return `<details class="c" open id="c${c.id}">`
    + `<summary>${userLink(c.author)} · <a href="#/item/${c.id}">${ago(c.created_at_i)}</a>`
    + `<span class="n"> · ${n + 1} hidden</span></summary>`
    + `<div class="text">${c.text ? sanitize(c.text) : '[deleted]'}</div>`
    + `<div class="actions"><a href="${esc(reply)}" target="_blank" rel="noopener">reply</a></div>`
    + c.children.map(kid => commentHTML(kid, rootId)).join('')
    + `</details>`;
}

async function showUser(name, tab, token) {
  status('loading…');
  const tags = tab === 'comments' ? 'comment' : 'story';
  const query = `tags=${tags},author_${encodeURIComponent(name)}&hitsPerPage=${PAGE_SIZE}`;
  const [user, search] = await Promise.all([
    getJSON(`${FB}/user/${encodeURIComponent(name)}.json`),
    getJSON(`${ALGOLIA}/search_by_date?${query}`).catch(() => ({ hits: [] })),
  ]);
  if (token !== navToken) return;
  if (!user) { status('user not found'); return; }

  const base = `#/user/${encodeURIComponent(name)}`;
  const isMe = localStorage.getItem(USER_KEY) === name;

  let head = `<div class="user-head"><h1>${esc(user.id)}</h1>`
    + `<div class="meta">${user.karma} karma · joined ${ago(user.created)} ago</div>`;
  if (user.about) head += `<div class="text">${sanitize(user.about)}</div>`;
  head += `<div class="actions">`
    + `<a href="${HN}/user?id=${encodeURIComponent(name)}" target="_blank" rel="noopener">on HN</a>`
    + (isMe ? `<a href="#/forget">forget me</a>` : '')
    + `</div>`;
  head += `<div class="tabs">`
    + `<a href="${base}" class="${tab === 'comments' ? '' : 'active'}">submissions</a>`
    + `<a href="${base}/comments" class="${tab === 'comments' ? 'active' : ''}">comments</a>`
    + `</div></div>`;

  let body;
  if (tab === 'comments') {
    body = search.hits.map(h => `<div class="user-comment">`
      + `<div class="meta"><a href="#/item/${h.objectID}">${ago(h.created_at_i)}</a>`
      + ` · on <a href="#/item/${h.story_id}">${esc(h.story_title ?? 'story')}</a></div>`
      + `<div class="text">${sanitize(h.comment_text)}</div></div>`).join('');
  } else {
    const stories = search.hits.map(h => ({
      id: h.objectID,
      title: h.title,
      url: h.url,
      score: h.points,
      by: h.author,
      time: h.created_at_i,
      descendants: h.num_comments,
      type: 'story',
    }));
    body = storyList(stories);
  }

  main.innerHTML = head + (body || '<p class="status">nothing here</p>');
  window.scrollTo(0, 0);
}

// The app keeps only a username on this device. It is not an HN session.
function showMe() {
  const saved = localStorage.getItem(USER_KEY);
  if (saved) { location.replace(`#/user/${encodeURIComponent(saved)}`); return; }

  main.innerHTML = `<div class="user-head"><h1>me</h1>`
    + `<p>Type your HN username to see your profile here. `
    + `To vote or comment, log in on HN.</p>`
    + `<form id="me-form"><input name="user" autocapitalize="off" autocorrect="off" placeholder="username"> `
    + `<button>save</button></form>`
    + `<div class="actions"><a href="${HN}/login?goto=news" target="_blank" rel="noopener">log in on HN</a></div>`
    + `</div>`;

  main.querySelector('#me-form').addEventListener('submit', e => {
    e.preventDefault();
    const name = new FormData(e.target).get('user').trim();
    if (!name) return;
    localStorage.setItem(USER_KEY, name);
    updateMeLink();
    location.hash = `#/user/${encodeURIComponent(name)}`;
  });
}

function updateMeLink() {
  document.getElementById('me').textContent = localStorage.getItem(USER_KEY) || 'me';
}

// ---------- theme ----------

const THEME_KEY = 'hn.theme';
const THEMES = ['auto', 'light', 'dark'];
const themeButton = document.getElementById('theme');

function updateThemeButton() {
  themeButton.textContent = localStorage.getItem(THEME_KEY) || 'auto';
}

themeButton.addEventListener('click', () => {
  const current = localStorage.getItem(THEME_KEY) || 'auto';
  const next = THEMES[(THEMES.indexOf(current) + 1) % THEMES.length];
  localStorage.setItem(THEME_KEY, next);
  window.applyTheme();
  updateThemeButton();
});

// ---------- router ----------

async function route() {
  const prev = feeds.get(currentFeed);
  if (prev) prev.scrollY = window.scrollY;
  currentFeed = null;
  const token = ++navToken;

  const [view = 'top', arg, sub] = location.hash.replace(/^#\/?/, '').split('/');

  for (const a of document.querySelectorAll('nav a[data-feed]')) {
    a.classList.toggle('active', a.dataset.feed === view);
  }

  try {
    if (view in FEEDS) await showFeed(view, token);
    else if (view === 'item' && /^\d+$/.test(arg)) await showItem(arg, token);
    else if (view === 'user' && arg) await showUser(decodeURIComponent(arg), sub, token);
    else if (view === 'me') showMe();
    else if (view === 'forget') {
      localStorage.removeItem(USER_KEY);
      updateMeLink();
      location.replace('#/me');
    } else location.replace('#/top');
  } catch (err) {
    if (token === navToken) status(`error: ${err.message}`);
  }
}

// A tap on the active feed tab reloads that feed.
document.querySelector('nav').addEventListener('click', e => {
  const name = e.target.dataset?.feed;
  if (name && location.hash === `#/${name}`) {
    feeds.delete(name);
    route();
  }
});

if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
window.addEventListener('hashchange', route);
updateMeLink();
updateThemeButton();
route();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
