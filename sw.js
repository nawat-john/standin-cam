// Keeps the app, the WASM and the MediaPipe models on the phone. `npm run build` fills in FILES: {path: [sha256, bytes]}, so any change makes a new version.
// Other pages of the domain share the cache storage: this file only ever opens its own cache. Uploaded avatars live in another one, `vrm`.
const FILES = {}/*FILES*/, CACHE = 'standin-cam', ROOT = new URL('./', location).pathname, key = path => `${ROOT}${path}?${FILES[path][0]}`;

oninstall = e => e.waitUntil((async () => { // unchanged files are already there under the same key, so an update loads only what is new, and a broken download goes on where it stopped
  const cache = await caches.open(CACHE), total = Object.values(FILES).reduce((n, f) => n + f[1], 0); let done = 0, told = 0;
  const tell = async m => { for (const c of await clients.matchAll({ includeUncontrolled: true })) c.postMessage(m); };
  const add = n => { done += n; if (done - told > 3e5 || done === total) { told = done; tell({ done, total }); } };
  try {
    await Promise.all(Object.entries(FILES).map(async ([path, [hash, size]]) => {
      if (await cache.match(key(path))) return add(size);
      const small = size < 1e6, r = await fetch(path, { cache: 'no-cache', ...small && { integrity: 'sha256-' + hash } }); // never mix versions; a checked file arrives in one piece, so big ones are checked by size
      if (!r.ok) throw new Error(`${r.status} ${path}`); let n = 0;
      const count = new TransformStream({ transform(b, c) { n += b.length; add(b.length); c.enqueue(b); }, flush() { if (n !== size) throw new Error('wrong size: ' + path); } });
      await cache.put(key(path), new Response(r.body.pipeThrough(count), { headers: { 'content-type': r.headers.get('content-type') ?? '' } }));
    }));
  } catch (err) { await tell({ error: err.name }); throw err; }
  skipWaiting(); // complete, so every page opened from now on is the new version; offline.js decides about the open one
})());
onactivate = e => e.waitUntil((async () => { // a page of the version before may still be open: its scripts stay until the next deploy, everything else goes
  const cache = await caches.open(CACHE), mine = Object.keys(FILES).map(key), last = await (await cache.match('last'))?.json() ?? [], keep = new Set([...mine, ...last, `${ROOT}last`]);
  for (const r of await cache.keys()) if (!keep.has(r.url.slice(location.origin.length))) await cache.delete(r);
  await cache.put('last', new Response(JSON.stringify(mine.filter(k => k.startsWith(ROOT + 'assets/'))))); await clients.claim();
})());
onfetch = e => {
  const u = new URL(e.request.url), path = u.pathname.slice(ROOT.length) || 'index.html', own = Object.hasOwn(FILES, path);
  if (u.origin !== location.origin || !u.pathname.startsWith(ROOT) || !(own || path.startsWith('assets/')) || e.request.method !== 'GET') return;
  e.respondWith(caches.open(CACHE).then(c => own ? c.match(key(path)) : c.match(u.pathname, { ignoreSearch: true })).then(r => r ?? fetch(e.request)));
};
