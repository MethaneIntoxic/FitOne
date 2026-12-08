const CACHE_NAME = 'fitone-v41';
const ASSETS = [
  './',
  './index.html',
  './styles/brand-assets.css',
  './styles/main.css?v=20261207h',
  './styles/training-log.css?v=20261208k',
  './src/dataStore.js?v=20261208a',
  './src/syncService.js?v=20261207o',
  './src/wearableIntegration.js?v=20261207',
  './src/foodDatabase.js?v=20261207',
  './src/foodVision.js?v=20261207',
  './src/barcodeScanner.js',
  './src/exerciseDatabase.js?v=20261207',
  './src/exerciseGuide.js?v=20261207',
  './src/starterRoutines.js?v=20261207',
  './src/prTracker.js?v=20261207b',
  './src/achievements.js',
  './src/shareCard.js?v=20261207',
  './src/workoutIntelligence.js',
  './src/virtualScroller.js?v=20261207',
  './src/ui.js?v=20261208e',
  './src/onboarding.js?v=20261207',
  './src/planGenerator.js?v=20261207',
  './src/main.js?v=20261208k',
  './src/views/todayView.js?v=20261208e',
  './src/views/logView.js?v=20261208f',
  './src/views/exerciseDetailView.js?v=20261207',
  './src/views/deepDiveView.js?v=20261207',
  './src/views/activityFeedView.js?v=20261207f',
  './src/views/workoutDetailView.js?v=20261207f',
  './src/views/pulseCenterView.js?v=20261207',
  './src/views/settingsView.js?v=20261208l',
  './src/views/protocolsView.js?v=20261207m',
  './src/views/analyticsView.js?v=20261208h',
  './src/views/exportView.js?v=20261208a',
  './src/views/postWorkoutView.js?v=20261207b',
  './src/views/photosView.js?v=20261207m',
  './src/workers/analyticsWorker.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './pwa/manifest.webmanifest',
  './assets/material-symbols.woff',
  './assets/ui-icons.svg',
  './assets/body-outline.svg'
];

const scope = self.registration.scope;
const shellUrls = new Set(ASSETS.map(path => new URL(path, scope).href));
const completionUrl = new URL('./.fitone-shell-complete', scope).href;
const generation = Number(CACHE_NAME.slice('fitone-v'.length));
let previousCacheName;

async function installShell() {
  const cache = await caches.open(CACHE_NAME);
  try {
    await cache.addAll([...shellUrls].map(url => new Request(url, { cache: "reload" })));
    const releaseMarker = 'data-fitone-release="' + generation + '"';
    for (const entry of ['./', './index.html']) {
      const html = await cache.match(new URL(entry, scope));
      if (!(await html.text()).includes(releaseMarker)) throw new Error("FitOne shell generation mismatch");
    }
    await cache.put(completionUrl, new Response(CACHE_NAME));
  } catch (error) {
    await caches.delete(CACHE_NAME);
    throw error;
  }
  await self.skipWaiting();
}

async function previousCompleteCache() {
  const names = (await caches.keys()).filter(name =>
    /^fitone-v[0-9]+$/.test(name) && Number(name.slice('fitone-v'.length)) < generation
  ).sort((a, b) => Number(b.slice(8)) - Number(a.slice(8)));
  for (const name of names) {
    const cache = await caches.open(name);
    if (await cache.match(completionUrl)) return name;
  }
}

self.addEventListener('install', event => event.waitUntil(installShell()));

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    previousCacheName = await previousCompleteCache();
    const retired = (await caches.keys()).filter(name => /^fitone-v[0-9]+$/.test(name) &&
      Number(name.slice(8)) < generation && name !== previousCacheName);
    await Promise.all(retired.map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || !event.request.url.startsWith(scope)) return;
  const currentCache = caches.open(CACHE_NAME);
  const url = new URL(event.request.url);
  const entry = url.pathname === new URL(scope).pathname || url.pathname === new URL('./index.html', scope).pathname;
  if (event.request.mode === 'navigate' && entry) {
    event.respondWith(currentCache.then(cache => cache.match(scope)));
    return;
  }
  if (shellUrls.has(url.href)) {
    event.respondWith(currentCache.then(cache => cache.match(event.request)));
    return;
  }
  if (['style', 'script', 'worker'].includes(event.request.destination)) {
    event.respondWith((async () => {
      previousCacheName ??= await previousCompleteCache();
      const previous = previousCacheName && await (await caches.open(previousCacheName)).match(event.request);
      return previous || fetch(event.request);
    })());
    return;
  }
  const refresh = fetch(event.request).then(async response => {
    if (response.ok) await (await currentCache).put(event.request, response.clone()).catch(() => {});
    return response;
  }).catch(() => null);
  event.waitUntil(refresh);
  event.respondWith(currentCache.then(async cache =>
    (await cache.match(event.request)) || (await refresh) || Response.error()
  ));
});

self.addEventListener('message', event => {
  if (event.data?.type === "SKIP_WAITING") self.skipWaiting();
  if (event.data?.type === "FITONE_RELEASE") event.ports[0]?.postMessage(CACHE_NAME);
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const route = event.notification && event.notification.data && event.notification.data.route
    ? String(event.notification.data.route)
    : '#today';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clients => {
      const targetUrl = scope + route;
      for (const client of clients) {
        if ('focus' in client) {
          client.postMessage({ type: 'OPEN_ROUTE', route: route });
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
