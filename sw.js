'use strict';

const CACHE_NAME = 'rakuraku-music-shell-v2';
const APP_SHELL = [
  './',
  './index.html',
  './manifest.json',
  './icon-180.png',
  './icon-512.png'
];

// Google認証・Drive API通信はキャッシュせずそのまま通す
function isGoogleApiOrAuth(url) {
  const host = url.hostname.toLowerCase();
  return (
    host === 'googleapis.com' ||
    host.endsWith('.googleapis.com') ||
    host === 'accounts.google.com' ||
    host.endsWith('.accounts.google.com')
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

async function fetchWithTimeout(request, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(request, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') {
    return;
  }

  let url;
  try {
    url = new URL(request.url);
  } catch (_) {
    return;
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return;
  }

  // Google関連通信はキャッシュせず素通し
  if (isGoogleApiOrAuth(url)) {
    return;
  }

  // 別オリジン（例: gstatic等）もキャッシュ対象外
  if (url.origin !== self.location.origin) {
    return;
  }

  // ページ遷移（?autosync=1 付きも含む）: ネットワーク優先（短タイムアウト）→ オフライン時はキャッシュの index.html
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        try {
          const networkResponse = await fetchWithTimeout(request, 2500);
          if (networkResponse && networkResponse.ok) {
            cache.put('./index.html', networkResponse.clone()).catch(() => {});
          }
          return networkResponse;
        } catch (_) {
          const cachedIndex =
            (await cache.match('./index.html')) ||
            (await cache.match('./')) ||
            (await cache.match(request, { ignoreSearch: true }));
          if (cachedIndex) {
            return cachedIndex;
          }
          return new Response('オフラインのため表示できませんでした。', {
            status: 503,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' }
          });
        }
      })()
    );
    return;
  }

  // アプリシェルの静的アセット: キャッシュ優先＋オンライン時は裏で更新
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(request, { ignoreSearch: true });
      const networkPromise = fetch(request)
        .then((response) => {
          if (response && response.ok) {
            cache.put(request, response.clone()).catch(() => {});
          }
          return response;
        })
        .catch(() => null);

      if (cached) {
        event.waitUntil(networkPromise);
        return cached;
      }

      const networkResponse = await networkPromise;
      if (networkResponse) {
        return networkResponse;
      }

      return new Response('', { status: 504 });
    })()
  );
});
