// Service Worker independiente del módulo de Supervisión (PIBRISA)
// Compatible con GitHub Pages, dominio propio y empaquetado PWA/APK

const CACHE_NAME_INDEX = 'pibrisa-sup-v3.5.6';
const RUNTIME_MEDIA_CACHE = 'pibrisa-sup-media-v2';
const RUNTIME_API_CACHE = 'pibrisa-sup-api-v2';

const MAX_CACHE_ENTRIES = {
    [CACHE_NAME_INDEX]: 120,
    [RUNTIME_MEDIA_CACHE]: 160,
    [RUNTIME_API_CACHE]: 80
};

const APP_VERSION = CACHE_NAME_INDEX.replace('pibrisa-sup-', '');

const CORE_ASSETS = [
    './',
    './index.html',
    './Pag%20-%20Reporte%20de%20Supervisi%C3%B3n.html',
    './Reporte%20de%20Supervisi%C3%B3n.html',
    './Programaci%C3%B3n%20de%20Supervisiones.html',
    './Seguimiento%20de%20Hallazgos.html',
    './Datos%20de%20Supervisiones.html',
    './Editor%20de%20Configuraci%C3%B3n.html',
    './Portal%20de%20Clientes.html',
    './offline.html',
    './manifest.json',
    './firebase-applet-config.json',
    './js/endpoints.js',
    './js/pibrisa-core.js',
    './js/supervision-catalogos.js?v=3.5.6',
    './js/supervision-firebase.js?v=3.5.6',
    './js/supervision-auth.js?v=3.5.6',
    './js/reporte-supervision.js?v=3.5.6',
    './js/editor-supervision.js?v=3.5.6',
    './css/supervision-theme.css?v=3.5.6',
    './css/menu-supervision.css?v=3.5.6',
    './Im%C3%A1genes/Icono.png'
];

const ACTIVE_CACHES = new Set([
    CACHE_NAME_INDEX,
    RUNTIME_MEDIA_CACHE,
    RUNTIME_API_CACHE
]);

self.addEventListener('message', function (event) {
    if (event.data && event.data.type === 'GET_VERSION') {
        if (event.ports && event.ports[0]) {
            event.ports[0].postMessage({
                type: 'VERSION_INFO',
                version: APP_VERSION
            });
        }
    }
    if (event.data && event.data.type === 'SKIP_WAITING') {
        self.skipWaiting();
    }
});

self.addEventListener('install', function (event) {
    event.waitUntil(
        caches.open(CACHE_NAME_INDEX)
            .then(function (cache) {
                return Promise.allSettled(
                    CORE_ASSETS.map((url) =>
                        cache.add(url).catch((err) => {
                            console.warn('No se pudo precachear:', url, '-', err.message);
                        })
                    )
                );
            })
            .then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', function (event) {
    event.waitUntil(
        caches.keys()
            .then(function (cacheNames) {
                return Promise.all(
                    cacheNames.map(function (cacheName) {
                        if (cacheName.startsWith('pibrisa-sup-') && !ACTIVE_CACHES.has(cacheName)) {
                            return caches.delete(cacheName);
                        }
                    })
                );
            })
            .then(() => self.clients.claim())
            .then(() =>
                self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
                    clients.forEach((client) => {
                        client.postMessage({
                            type: 'SW_ACTIVATED',
                            version: APP_VERSION
                        });
                    });
                })
            )
    );
});

function isCacheableResponse(response) {
    return response && (response.ok || response.type === 'opaque');
}

async function trimCache(cacheName) {
    const max = MAX_CACHE_ENTRIES[cacheName];
    if (!max) return;
    try {
        const cache = await caches.open(cacheName);
        const keys = await cache.keys();
        if (keys.length <= max) return;
        const toDelete = keys.length - max;
        for (let i = 0; i < toDelete; i++) {
            await cache.delete(keys[i]);
        }
    } catch {}
}

function putAndTrim(cache, key, response, cacheName) {
    return cache.put(key, response)
        .then(() => trimCache(cacheName))
        .catch(() => {});
}

function isMediaOrFont(urlObj) {
    return /\.(png|jpe?g|webp|gif|svg|ico|mp3|woff2?|ttf|eot|pdf)$/i.test(urlObj.pathname) ||
        urlObj.hostname === 'fonts.gstatic.com';
}

function isStaticCdn(urlObj) {
    return urlObj.hostname === 'cdnjs.cloudflare.com' ||
        urlObj.hostname === 'cdn.jsdelivr.net' ||
        urlObj.hostname === 'code.jquery.com' ||
        urlObj.hostname === 'unpkg.com' ||
        urlObj.hostname === 'fonts.googleapis.com';
}

function isAppsScriptRead(urlObj) {
    if (urlObj.hostname !== 'script.google.com') return false;
    const qs = urlObj.search.toLowerCase();
    if (/(guardar|save|delete|eliminar|editar|update|enviar|registrar|crear|subir|logout)/.test(qs)) {
        return false;
    }
    return true;
}

function normalizeAppsScriptRequest(request) {
    try {
        const u = new URL(request.url);
        ['t', '_', 'ts', 'nocache', 'cb'].forEach((k) => u.searchParams.delete(k));
        u.searchParams.sort();
        return new Request(u.toString(), { method: 'GET' });
    } catch {
        return request;
    }
}

async function networkFirst(request, cacheName, timeoutMs) {
    const cache = await caches.open(cacheName);
    const cacheKey = cacheName === RUNTIME_API_CACHE ? normalizeAppsScriptRequest(request) : request;

    try {
        let networkPromise = fetch(request);
        if (timeoutMs) {
            networkPromise = Promise.race([
                networkPromise,
                new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), timeoutMs))
            ]);
        }
        const response = await networkPromise;
        if (response && response.ok) {
            putAndTrim(cache, cacheKey, response.clone(), cacheName);
        }
        return response;
    } catch {
        const cached = await cache.match(cacheKey);
        if (cached) return cached;
        if (request.mode === 'navigate') {
            const offlinePage = await caches.match('./offline.html');
            if (offlinePage) return offlinePage;
            const shell = await caches.match('./Pag%20-%20Reporte%20de%20Supervisi%C3%B3n.html');
            if (shell) return shell;
        }
        throw new Error('Offline sin copia en caché');
    }
}

async function staleWhileRevalidate(request, cacheName) {
    const cache = await caches.open(cacheName);
    const cached = await cache.match(request);

    const networkPromise = fetch(request)
        .then((response) => {
            if (isCacheableResponse(response)) {
                putAndTrim(cache, request, response.clone(), cacheName);
            }
            return response;
        })
        .catch(() => null);

    if (cached) return cached;

    const fresh = await networkPromise;
    if (fresh && (fresh.ok || fresh.type === 'opaque')) return fresh;

    try {
        const retryResp = await fetch(request.url, { cache: 'no-cache' });
        if (retryResp && (retryResp.ok || retryResp.type === 'opaque')) {
            putAndTrim(cache, request, retryResp.clone(), cacheName);
            return retryResp;
        }
    } catch {}

    const fallbackCached = await caches.match(request, { ignoreSearch: true });
    if (fallbackCached) return fallbackCached;

    if (fresh) return fresh;
    return new Response('Sin conexión', { status: 503, statusText: 'Service Unavailable' });
}

async function cacheFirst(request, cacheName) {
    const cache = await caches.open(cacheName);
    const cached = await cache.match(request);
    if (cached) return cached;

    const response = await fetch(request);
    if (isCacheableResponse(response)) {
        putAndTrim(cache, request, response.clone(), cacheName);
    }
    return response;
}

self.addEventListener('fetch', function (event) {
    const request = event.request;
    if (request.method !== 'GET') return;

    const urlObj = new URL(request.url);
    if (urlObj.protocol !== 'http:' && urlObj.protocol !== 'https:') return;

    if (urlObj.hostname === 'localhost' ||
        urlObj.pathname.endsWith('sw-index.js') ||
        urlObj.pathname.endsWith('version.json') ||
        urlObj.hostname.endsWith('googleapis.com') ||
        urlObj.hostname.endsWith('firebaseapp.com') ||
        urlObj.hostname.endsWith('gstatic.com')) {
        return;
    }

    if (request.mode === 'navigate' || (urlObj.origin === self.location.origin && /\.html?$/i.test(urlObj.pathname))) {
        event.respondWith(networkFirst(request, CACHE_NAME_INDEX, 4000));
        return;
    }

    if (urlObj.origin === self.location.origin && /\.(css|js|json)$/i.test(urlObj.pathname)) {
        event.respondWith(staleWhileRevalidate(request, CACHE_NAME_INDEX));
        return;
    }

    if (isMediaOrFont(urlObj) || isStaticCdn(urlObj)) {
        event.respondWith(cacheFirst(request, RUNTIME_MEDIA_CACHE));
        return;
    }

    if (isAppsScriptRead(urlObj)) {
        event.respondWith(networkFirst(request, RUNTIME_API_CACHE, 6000));
        return;
    }
});
