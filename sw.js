const CACHE_NAME = 'fitone-v36';
const ASSETS = [
  './',
  './index.html',
  './styles/brand-assets.css',
  './styles/main.css?v=20261207h',
  './styles/training-log.css?v=20261208i',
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
  './src/main.js?v=20261208f',
  './src/views/todayView.js?v=20261208e',
  './src/views/logView.js?v=20261208f',
  './src/views/exerciseDetailView.js?v=20261207',
  './src/views/deepDiveView.js?v=20261207',
  './src/views/activityFeedView.js?v=20261207f',
  './src/views/workoutDetailView.js?v=20261207f',
  './src/views/pulseCenterView.js?v=20261207',
  './src/views/settingsView.js?v=20261208e',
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

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(ASSETS.map(url => new Request(url, { cache: "reload" }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const currentCache = caches.open(CACHE_NAME);
  const refresh = fetch(event.request).then(async response => {
    if (response.ok) {
      const cache = await currentCache;
      await cache.put(event.request, response.clone()).catch(() => {});
    }
    return response;
  }).catch(() => null);

  event.waitUntil(refresh);
  event.respondWith(currentCache.then(async cache => {
    const cached = await cache.match(event.request);
    return cached || (await refresh) || Response.error();
  }));
});

self.addEventListener('message', event => {
  if (!event || !event.data) return;
  if (event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const route = event.notification && event.notification.data && event.notification.data.route
    ? String(event.notification.data.route)
    : '#today';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clients => {
      const targetUrl = new URL('./', self.location.origin).toString() + route;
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
