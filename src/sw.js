/* SkyCast service worker: offline app shell + last known weather.
   Bump VERSION whenever the SHELL list changes. Never cached: Firebase Auth/Firestore, Google Maps tiles
   and Routes API, login and any non-GET request. */
const VERSION = 'skycast-v4';
const SHELL_CACHE = `${VERSION}-shell`;
const STATIC_CACHE = `${VERSION}-static`;
const DATA_CACHE = `${VERSION}-data`;
const DATA_LIMIT = 60;

const SHELL = [
    '/', 'index.html', 'manifest.webmanifest', 'assets/weather.png',
    'assets/icons/icon192.png', 'assets/icons/icon512.png',
    'css/core.css', 'css/style.css', 'css/style-mobile.css', 'css/theme-switch.css', 'css/load.css', 'css/tailwind.css', 'css/travelPlanner.css', 'css/pwa.css', 'css/glassFixes.css',
    'js/cities.json', 'js/debug-gate.js', 'js/earlyDevice.js', 'js/earlyTheme.js', 'js/deviceMode.js', 'js/main.js', 'js/pwa.js',
    'js/config/firebase.js',
    'js/api/openMeteo.js', 'js/api/weatherScheduler.js',
    'js/services/notifications.js',
    'js/ui/appIntro.js', 'js/ui/desktopBackground.js', 'js/ui/hourlyForecast.js', 'js/ui/layout.js', 'js/ui/loader.js',
    'js/ui/mobileShell.js', 'js/ui/searchMotion.js', 'js/ui/theme.js', 'js/ui/travelPlanner.js', 'js/ui/viewTransition.js', 'js/ui/weatherBackground.js',
    'js/utils/domActions.js', 'js/utils/escapeHtml.js', 'js/utils/googleTiles.js', 'js/utils/mapGate.js', 'js/utils/networkNotice.js', 'js/utils/weatherUtils.js'
];

const isData = (u) => ['api.open-meteo.com', 'air-quality-api.open-meteo.com'].includes(u.hostname)
    || u.hostname.endsWith('.cloudfunctions.net') || u.hostname.endsWith('.run.app');
const isCdn = (u) => ['unpkg.com', 'cdn.jsdelivr.net', 'lottie.host', 'fonts.googleapis.com', 'fonts.gstatic.com'].includes(u.hostname)
    || (u.hostname === 'www.gstatic.com' && u.pathname.startsWith('/firebasejs/'));

self.addEventListener('install', (event) => {
    event.waitUntil(caches.open(SHELL_CACHE)
        .then((cache) => Promise.allSettled(SHELL.map((path) => cache.add(path))))
        .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
    event.waitUntil(caches.keys()
        .then((keys) => Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k))))
        .then(() => self.clients.claim()));
});

const withTimeout = (promise, ms) => Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))]);

async function networkFirst(request, cacheName, options = {}) {
    const cache = await caches.open(cacheName);
    try {
        const response = await withTimeout(fetch(request), options.timeout || 6000);
        if (response.ok) await cache.put(request, response.clone());
        return response;
    } catch (err) {
        const cached = await cache.match(request, { ignoreSearch: !!options.ignoreSearch });
        if (cached) return cached;
        throw err;
    }
}

async function cacheFirst(request, cacheName) {
    const cache = await caches.open(cacheName);
    const cached = await cache.match(request);
    if (cached) return cached;
    const response = await fetch(request);
    if (response.ok || response.type === 'opaque') await cache.put(request, response.clone());
    return response;
}

async function staleWhileRevalidate(request, cacheName) {
    const cache = await caches.open(cacheName);
    const cached = await cache.match(request);
    const update = fetch(request).then(async (response) => {
        if (response.ok || response.type === 'opaque') await cache.put(request, response.clone());
        return response;
    });
    if (cached) { update.catch(() => { }); return cached; }
    return update;
}

// Weather data: network first; offline we serve the last copy and tell the page when it was saved.
async function weatherData(request) {
    const cache = await caches.open(DATA_CACHE);
    try {
        const response = await fetch(request);
        if (response.ok) {
            const headers = new Headers(response.headers);
            headers.set('x-sw-saved-at', String(Date.now()));
            await cache.put(request, new Response(await response.clone().blob(), { status: response.status, statusText: response.statusText, headers }));
            trimData(cache);
        }
        return response;
    } catch (err) {
        const cached = await cache.match(request);
        if (!cached) throw err;
        const savedAt = Number(cached.headers.get('x-sw-saved-at')) || 0;
        const clients = await self.clients.matchAll({ type: 'window' });
        clients.forEach((client) => client.postMessage({ type: 'skycast-saved-data', savedAt }));
        return cached;
    }
}

async function trimData(cache) {
    const keys = await cache.keys();
    await Promise.all(keys.slice(0, Math.max(0, keys.length - DATA_LIMIT)).map((key) => cache.delete(key)));
}

self.addEventListener('fetch', (event) => {
    const { request } = event;
    if (request.method !== 'GET') return;
    const url = new URL(request.url);

    if (url.origin === self.location.origin) {
        if (url.pathname === '/sw.js') return;
        if (request.mode === 'navigate') {
            event.respondWith(networkFirst(request, SHELL_CACHE, { ignoreSearch: true }).catch(() => caches.match('index.html')));
        } else if (url.pathname.startsWith('/assets/')) {
            event.respondWith(cacheFirst(request, STATIC_CACHE));
        } else {
            event.respondWith(networkFirst(request, SHELL_CACHE));
        }
    } else if (isData(url)) {
        event.respondWith(weatherData(request));
    } else if (isCdn(url)) {
        event.respondWith(staleWhileRevalidate(request, STATIC_CACHE));
    }
});
