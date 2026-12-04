// app-shell cache so the app opens instantly and offline. books live in IndexedDB, untouched here.
// shell files come from cache and refresh in the background (stale-while-revalidate), so a new deploy
// shows up on the second load with no version bump needed.
const CACHE = 'reader-shell-v6';
const SHARE = 'reader-shared'; // files shared into the app wait here until the page picks them up
// lib/ holds the pinned epub.js, jszip and pdf.js copies (see lib/LICENSES.md), so a fresh install works with no cdn at all
const SHELL = ['./', './index.html', './manifest.json', './icon.svg', './icon-192.png',
  './lib/jszip.min.js', './lib/epub.min.js', './lib/pdf.min.js', './lib/pdf.worker.min.js'].map(s => new URL(s, self.location).href);
// only these hosts are cached at runtime (fonts). github api responses are never cached.
const CDN = ['fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE && k !== SHARE).map(k => caches.delete(k)))));
  self.clients.claim();
});

// web share target: android share sheet -> this app. stash the files, then redirect to the app, which adds them on load.
async function stashShared(req) {
  try {
    const files = (await req.formData()).getAll('books').filter(f => f && f.name !== undefined);
    const c = await caches.open(SHARE);
    let i = 0;
    for (const f of files) {
      await c.put(new URL('./_shared/' + Date.now() + '-' + (i++), self.location).href,
        new Response(f, { headers: { 'x-name': encodeURIComponent(f.name), 'content-type': f.type || 'application/octet-stream' } }));
    }
  } catch (err) {}
  return Response.redirect(new URL('./?shared=1', self.location).href, 303);
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method === 'POST' && new URL(req.url).pathname.endsWith('/share-target')) { e.respondWith(stashShared(req)); return; }
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const isShell = SHELL.includes(url.origin + url.pathname) || req.mode === 'navigate';
  if (isShell) {
    e.respondWith(caches.open(CACHE).then(async c => {
      const hit = (await c.match(req, { ignoreSearch: true })) || (req.mode === 'navigate' ? await c.match(SHELL[1]) : null);
      const net = fetch(req).then(r => { if (r.ok) c.put(req, r.clone()); return r; }).catch(() => hit);
      return hit || net;
    }));
  } else if (CDN.includes(url.hostname)) {
    e.respondWith(caches.open(CACHE).then(async c => {
      const hit = await c.match(req);
      if (hit) return hit;
      const r = await fetch(req);
      if (r.ok || r.type === 'opaque') c.put(req, r.clone());
      return r;
    }));
  }
  // everything else (github api, etc.) goes straight to the network
});