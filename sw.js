/* 鏋佺畝绂荤嚎缂撳瓨锛氳鍒版闈㈠悗鏂綉涔熻兘鎵撳紑 */
const CACHE = 'eth-dual-strategy-v0.3.0';
const FILES = [
  './', './index.html', './styles.css', './app.js', './config.js', './report.js', './data.js',
  './manifest.webmanifest', './icon.svg',
  './reports/latest-short.json', './reports/latest-long.json'
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return; // 琛屾儏/鎺ㄩ€佹帴鍙ｄ笉缂撳瓨
  e.respondWith(
    caches.match(e.request).then((hit) => hit || fetch(e.request).then((res) => {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(e.request, copy)).catch(() => {});
      return res;
    }).catch(() => caches.match('./index.html')))
  );
});
