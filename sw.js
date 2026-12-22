// Offline support for Chào 안녕 (kids), Ba Mẹ 공부 (parents), and the Korean and Vietnamese speaking apps.
// Keeps a copy of every app on the device so it opens without internet.
// With internet it always fetches the newest version first (so updates show up),
// and falls back to the saved copy when offline or the signal is too slow.
// Pages can ask for 'status' (is everything saved?) and 'fill' (save anything missing, with progress).
const CACHE = 'chao-annyeong-v2';
// Only delete this app's own old caches, so other apps on roarribbit.github.io (like Kids-Games) keep theirs.
const CORE = ['./', './index.html', './parents.html', './korean.html', './vietnamese.html',
  './apple-touch-icon.PNG', './parents-icon.png', './korean-icon.png', './vietnamese-icon.png'];
const FONT_CSS = ['https://fonts.googleapis.com/css2?family=Baloo+2:wght@600;800&family=Jua&display=swap'];
const FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com'];
const TIMEOUT_MS = 3500;

async function post(msg) {
  try { (await self.clients.matchAll({ includeUncontrolled: true, type: 'window' })).forEach(c => c.postMessage(msg)); } catch (e) {}
}
const fontUrls = css => [...css.matchAll(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/g)].map(m => m[1]);

// Everything the apps need offline: pages, icons, the font stylesheet and every font file it points to.
async function required(cache) {
  const list = [...CORE, ...FONT_CSS];
  for (const u of FONT_CSS) {
    const r = await cache.match(u);
    if (r) list.push(...fontUrls(await r.clone().text()));
  }
  return list;
}

async function status() {
  const cache = await caches.open(CACHE);
  const list = await required(cache);
  let have = 0;
  for (const u of list) if (await cache.match(u, { ignoreSearch: true })) have++;
  return { t: 'status', ready: have === list.length, have, n: list.length };
}

let filling = null;
function fill(fresh) {
  if (filling) return filling;
  filling = (async () => {
    const cache = await caches.open(CACHE);
    let done = 0, total = CORE.length + FONT_CSS.length, last = 0;
    const tick = force => { const n = Date.now(); if (force || n - last > 200) { last = n; post({ t: 'progress', done, total }); } };
    const save = async (u, opts) => {
      try {
        if (!fresh && await cache.match(u)) return;
        const r = await fetch(u, opts);
        if (r && r.ok) await cache.put(u, r);
      } catch (e) {}
    };
    tick(true);
    await Promise.all(CORE.map(async u => { await save(u, { cache: 'no-cache' }); done++; tick(); }));
    for (const u of FONT_CSS) {
      await save(u, { mode: 'cors' }); done++;
      const r = await cache.match(u);
      const files = r ? fontUrls(await r.clone().text()) : [];
      total += files.length; tick();
      const q = [...files];
      const work = async () => { while (q.length) { const f = q.shift(); await save(f, { mode: 'cors' }); done++; tick(); } };
      await Promise.all([work(), work(), work(), work()]);
    }
    tick(true);
    post(await status());
  })().finally(() => { filling = null; });
  return filling;
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    await fill(true);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k.startsWith('chao-annyeong') && k !== CACHE).map(k => caches.delete(k)));
    await self.clients.claim();
    post(await status());
  })());
});

self.addEventListener('message', event => {
  if (event.data === 'status') event.waitUntil(status().then(m => event.source && event.source.postMessage(m)));
  if (event.data === 'fill') event.waitUntil(fill(false));
});

const withTimeout = (promise, ms) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error('timeout')), ms);
  promise.then(r => { clearTimeout(t); resolve(r); }, e => { clearTimeout(t); reject(e); });
});

// The app's own files: newest from the network, saved copy as backup.
async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  try {
    const response = await withTimeout(fetch(request), TIMEOUT_MS);
    if (response && response.ok) cache.put(request, response.clone());
    return response;
  } catch (e) {
    const saved = await cache.match(request, { ignoreSearch: true });
    if (saved) return saved;
    if (request.mode === 'navigate') {
      return (await cache.match('./index.html')) || (await cache.match('./')) || Response.error();
    }
    return Response.error();
  }
}

// Fonts never change: use the saved copy, fetch and save it the first time.
async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const saved = await cache.match(request.url);
  if (saved) return saved;
  try {
    const response = await fetch(request);
    if (response && (response.ok || response.type === 'opaque')) cache.put(request, response.clone());
    return response;
  } catch (e) {
    return Response.error();
  }
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin === self.location.origin) {
    event.respondWith(networkFirst(request));
  } else if (FONT_HOSTS.includes(url.hostname)) {
    event.respondWith(cacheFirst(request));
  }
  // Everything else (the star database) goes straight to the network.
});
