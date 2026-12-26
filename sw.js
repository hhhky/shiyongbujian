const CACHE = 'review-v50';

// Cache all local files on install
self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE).then(cache =>
      cache.addAll([
        './',
        './index.html',
        './manifest.json',
        './icon-192.png',
        './icon-512.png',
        './icon-180.png',
        './icon-maskable-512.png',
        './js/app.js',
        './js/updater.js',
        './js/guard.js',
        './js/app-main.js',
        './js/tap.js',
        './js/statusbar.js',
        './js/chat.js',
        './js/config.js',
        './js/db.js',
        './js/focus.js',
        './js/schedule.js',
        './js/shua-core.js',
        './js/shua-store.js',
        './js/shua.js',
        './js/course-webview-hooks.js',
        './js/data-transfer.js',
        './js/announce.js',
        './js/usage.js',
        './js/notify.js',
        './js/ink.js',
        './js/notebook.js',
        './js/report.js',
        './js/profile.js',
        './js/studyroom.js',
        './js/promo.js',
        './js/pdf-lib.min.js',
        './js/tailwind.js',
        './js/pdf.min.js',
        './js/pdf.worker.min.js',
        './js/mammoth.browser.min.js',
        './js/xlsx.full.min.js'
      ])
    )
  );
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// Network-first, fallback to cache
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  // 跨域请求（远程公告等）不经过缓存，保证每次都拿到最新内容
  if (new URL(e.request.url).origin !== self.location.origin) return;
  e.respondWith(
    fetch(e.request)
      .then(response => {
        // Cache successful responses
        const clone = response.clone();
        caches.open(CACHE).then(c => c.put(e.request, clone));
        return response;
      })
      .catch(() => caches.match(e.request))
  );
});
