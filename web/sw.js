// Service Worker: macht die App offline nutzbar.
// App-Dateien: zuerst aus dem Cache, im Hintergrund aktualisieren (stale-while-revalidate).
// Große Bibliotheken (Texterkennung, PDF) werden beim ersten Gebrauch geladen und dann zwischengespeichert.

const VERSION = 'meingeld-v2.23';
const SHELL = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'js/app.js', 'js/version.js', 'js/lib.js', 'js/ui.js', 'js/util.js', 'js/store.js', 'js/components.js', 'js/ocr.js', 'js/demo.js',
  'js/logic/categories.js', 'js/logic/categorizer.js', 'js/logic/csv.js', 'js/logic/detector.js', 'js/logic/invoice.js',
  'js/logic/matcher.js', 'js/logic/terms.js', 'js/logic/statement.js', 'js/logic/bank.js', 'js/bank.js', 'js/logic/forecast.js',
  'js/views/dashboard.js', 'js/views/transactions.js', 'js/views/contracts.js', 'js/views/receipts.js',
  'js/views/utilities.js', 'js/views/accounts.js', 'js/views/bank.js', 'js/views/forecast.js', 'js/views/planned.js', 'js/views/account-filter.js', 'js/logic/plan.js', 'js/logic/backup.js', 'js/backup-folder.js', 'js/logic/vehicles.js', 'js/views/vehicles.js', 'js/logic/duplicates.js', 'js/views/duplicates.js', 'js/logic/lohnsteuer.js', 'js/logic/salary.js', 'js/views/salary.js', 'js/logic/payslip.js', 'js/colors.js', 'js/logic/logos.js', 'js/logic/cover.js', 'js/views/cover.js', 'js/lock.js', 'js/logic/workplan.js', 'js/logic/loans.js', 'js/views/loans.js',
  'vendor/preact.module.js', 'vendor/hooks.module.js', 'vendor/htm.module.js',
  'icons/icon-192.png', 'icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(VERSION)
      .then((cache) => cache.addAll(SHELL.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION && k !== 'meingeld-logos').map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Firmenlogos (nur wenn in den Einstellungen eingeschaltet): einmal laden, dann vom Gerät
const LOGO_CACHE = 'meingeld-logos';
self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method === 'GET' && new URL(request.url).hostname === 'icons.duckduckgo.com') {
    event.respondWith(caches.open(LOGO_CACHE).then(async (cache) => {
      const cached = await cache.match(request);
      if (cached) return cached;
      const response = await fetch(request);
      if (response.ok || response.type === 'opaque') cache.put(request, response.clone());
      return response;
    }));
    return;
  }
  if (request.method !== 'GET' || new URL(request.url).origin !== location.origin) return;
  const isVendor = request.url.includes('/vendor/');
  event.respondWith(
    caches.open(VERSION).then(async (cache) => {
      const cached = await cache.match(request, { ignoreSearch: true });
      // Beim Server nachfragen (ETag), nicht den Browser-Cache nehmen
      const network = fetch(request, isVendor ? {} : { cache: 'no-cache' })
        .then((response) => {
          // Adressen mit Parametern (z. B. Rückkehr von der Bank mit Freigabe-Code) nicht zwischenspeichern
          if (response.ok && !new URL(request.url).search) cache.put(request, response.clone());
          return response;
        })
        .catch(() => cached);
      if (cached) {
        if (!isVendor) event.waitUntil(network);
        return cached;
      }
      return network;
    }),
  );
});
