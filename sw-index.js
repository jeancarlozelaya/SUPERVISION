// Archivo: sw-index.js
// Service Worker dedicado para el módulo independiente de Supervisión (PIBRISA)
// Garantiza funcionamiento completo sin conexión para el Menú y Reporte de Supervisión.

const CACHE_SHELL = 'pibrisa-sup-shell-v1.2.1';
const CACHE_CDN = 'pibrisa-sup-cdn-v1.1.1';
const CACHE_API = 'pibrisa-sup-api-v1.1.1';

const APP_VERSION = CACHE_SHELL.replace('pibrisa-sup-shell-', '');

const ACTIVE_CACHES = new Set([CACHE_SHELL, CACHE_CDN, CACHE_API]);

const MAX_CACHE_ENTRIES = {
    [CACHE_SHELL]: 140,
    [CACHE_CDN]: 160,
    [CACHE_API]: 60
};

// Archivos locales esenciales precacheados desde el primer ingreso con internet
// para que el Menú y Reporte de Supervisión funcionen 100% offline.
const CORE_ASSETS = [
    './',
    './index.html',
    './Pag - Reporte de Supervisión.html',
    './Reporte de Supervisión.html',
    './offline.html',
    './manifest.json',
    './firebase-applet-config.json',
    './Imágenes/Icono.png',
    './Imágenes/pwa/icon-192.png',
    './Imágenes/pwa/icon-512.png',
    './Imágenes/pwa/icon-512-maskable.png',
    './css/supervision-theme.css?v=3.6.13',
    './css/menu-supervision.css?v=3.6.13',
    './css/reporte-supervision.css?v=3.6.10',
    './js/auth-config.js',
    './js/pibrisa-core.js?v=3.7.4',
    './js/endpoints.js',
    './js/mensajes-motivacionales.js?v=3.6.21',
    './js/supervision-catalogos.js?v=3.6.15',
    './js/supervision-firebase.js?v=3.7.0',
    './js/supervision-auth.js?v=3.6.22',
    './js/supervision-sync.js?v=3.7.0',
    './js/reporte-supervision.js?v=3.7.0'
];

// Librerías CDN requeridas por index.html y Reporte de Supervisión.html
const CDN_OFFLINE_ASSETS = [
    'https://cdn.jsdelivr.net/npm/bootstrap@5.3.0/dist/css/bootstrap.min.css',
    'https://cdn.jsdelivr.net/npm/bootstrap@5.3.0/dist/js/bootstrap.bundle.min.js',
    'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css',
    'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/webfonts/fa-solid-900.woff2',
    'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/webfonts/fa-regular-400.woff2',
    'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/webfonts/fa-brands-400.woff2',
    'https://cdn.jsdelivr.net/npm/sweetalert2@11.14.5/dist/sweetalert2.all.min.js',
    'https://code.jquery.com/jquery-3.6.0.min.js',
    'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js',
    'https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/3.8.2/jspdf.plugin.autotable.min.js',
    'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.4.120/pdf.min.js',
    'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.4.120/pdf.worker.min.js',
    'https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap'
];

const PROTECTED_CORE_PATHS = new Set([
    '/',
    '/index.html',
    '/Reporte de Supervisión.html',
    '/offline.html',
    '/manifest.json',
    '/firebase-applet-config.json',
    '/css/supervision-theme.css',
    '/css/menu-supervision.css',
    '/css/reporte-supervision.css',
    '/js/auth-config.js',
    '/js/pibrisa-core.js',
    '/js/endpoints.js',
    '/js/mensajes-motivacionales.js',
    '/js/supervision-catalogos.js',
    '/js/supervision-firebase.js',
    '/js/supervision-auth.js',
    '/js/supervision-sync.js',
    '/js/reporte-supervision.js'
]);

function isCacheableResponse(response) {
    return response && (response.ok || response.type === 'opaque');
}

function getScopePathPrefix() {
    try {
        const p = new URL(self.registration.scope).pathname;
        return p.endsWith('/') ? p.slice(0, -1) : p;
    } catch {
        return '';
    }
}

async function precacheUrl(cache, urlStr, isExternal) {
    try {
        const resolved = isExternal ? urlStr : new URL(urlStr, self.registration.scope).href;
        if (isExternal) {
            const yaEnCache = await cache.match(resolved);
            if (yaEnCache) return;
        }
        const req = isExternal
            ? new Request(resolved, { mode: 'cors', credentials: 'omit' })
            : new Request(resolved, { cache: 'reload' });
        const resp = await fetch(req);
        if (isCacheableResponse(resp)) {
            await cache.put(resolved, resp.clone());
            return;
        }
    } catch {}

    if (isExternal) {
        try {
            const respNoCors = await fetch(new Request(urlStr, { mode: 'no-cors' }));
            if (isCacheableResponse(respNoCors)) {
                await cache.put(urlStr, respNoCors.clone());
            }
        } catch (err) {
            console.warn('No se pudo precachear CDN:', urlStr, err && err.message ? err.message : '');
        }
    }
}

// ============================================
// MENSAJES DESDE LA PÁGINA
// ============================================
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

// ============================================
// INSTALL - Precache completo de Supervisión y Reporte
// ============================================
self.addEventListener('install', function (event) {
    event.waitUntil(
        Promise.all([
            caches.open(CACHE_SHELL).then((cache) =>
                Promise.allSettled(CORE_ASSETS.map((u) => precacheUrl(cache, u, false)))
            ),
            caches.open(CACHE_CDN).then((cache) =>
                Promise.allSettled(CDN_OFFLINE_ASSETS.map((u) => precacheUrl(cache, u, true)))
            )
        ]).then(() => self.skipWaiting())
    );
});

// ============================================
// ACTIVATE - Limpiar cachés obsoletas
// ============================================
self.addEventListener('activate', function (event) {
    event.waitUntil(
        caches.keys()
            .then((cacheNames) =>
                Promise.all(
                    cacheNames.map((cacheName) => {
                        if (cacheName.startsWith('pibrisa-sup-') && !ACTIVE_CACHES.has(cacheName)) {
                            return caches.delete(cacheName);
                        }
                    })
                )
            )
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

// ============================================
// UTILIDADES DE CACHÉ
// ============================================
async function trimCache(cacheName) {
    const max = MAX_CACHE_ENTRIES[cacheName];
    if (!max) return;
    try {
        const cache = await caches.open(cacheName);
        const keys = await cache.keys();
        if (keys.length <= max) return;
        const prefix = getScopePathPrefix();
        const toDelete = keys.length - max;
        let removed = 0;
        for (let i = 0; i < keys.length && removed < toDelete; i++) {
            const req = keys[i];
            if (cacheName === CACHE_SHELL) {
                try {
                    let p = decodeURIComponent(new URL(req.url).pathname);
                    if (prefix && p.startsWith(prefix)) p = p.slice(prefix.length) || '/';
                    if (PROTECTED_CORE_PATHS.has(p)) continue;
                } catch {}
            }
            await cache.delete(req);
            removed++;
        }
    } catch {}
}

async function putAndTrim(cache, key, response, cacheName) {
    try {
        if (cacheName === CACHE_SHELL) {
            const targetUrl = new URL(typeof key === 'string' ? key : key.url);
            const existingKeys = await cache.keys();
            for (const oldReq of existingKeys) {
                try {
                    const oldUrl = new URL(oldReq.url);
                    if (
                        oldUrl.origin === targetUrl.origin &&
                        oldUrl.pathname === targetUrl.pathname &&
                        oldUrl.search !== targetUrl.search
                    ) {
                        await cache.delete(oldReq);
                    }
                } catch {}
            }
        }
        await cache.put(key, response);
        await trimCache(cacheName);
    } catch {}
}

function isBypassHost(urlObj) {
    const h = urlObj.hostname;
    if (urlObj.pathname.endsWith('sw-index.js') || urlObj.pathname.endsWith('version.json')) {
        return true;
    }
    // Permitir Google Fonts en caché; omitir únicamente APIs dinámicas de Firebase y Google Auth
    if (h === 'fonts.googleapis.com' || h === 'fonts.gstatic.com') {
        return false;
    }
    return (
        h === 'firestore.googleapis.com' ||
        h === 'identitytoolkit.googleapis.com' ||
        h === 'securetoken.googleapis.com' ||
        h === 'firebaseinstallations.googleapis.com' ||
        h === 'firebase.googleapis.com' ||
        h === 'www.gstatic.com' ||
        h.endsWith('.firebaseapp.com') ||
        h.endsWith('.googleusercontent.com')
    );
}

function isMediaOrFont(urlObj) {
    return /\.(png|jpe?g|webp|gif|svg|ico|mp3|woff2?|ttf|eot|pdf)$/i.test(urlObj.pathname) ||
        urlObj.hostname === 'fonts.gstatic.com';
}

function isStaticCdn(urlObj) {
    return (
        urlObj.hostname === 'cdnjs.cloudflare.com' ||
        urlObj.hostname === 'cdn.jsdelivr.net' ||
        urlObj.hostname === 'code.jquery.com' ||
        urlObj.hostname === 'unpkg.com' ||
        urlObj.hostname === 'fonts.googleapis.com'
    );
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
        ['t', '_t', '_', 'ts', 'nocache', 'cb'].forEach((k) => u.searchParams.delete(k));
        u.searchParams.sort();
        return new Request(u.toString(), { method: 'GET' });
    } catch {
        return request;
    }
}

async function matchNavigationFallback(cache, request) {
    // 1. Coincidencia exacta
    let cached = await cache.match(request);
    if (cached) return cached;

    // 2. Coincidencia ignorando query string (?proyecto=..., ?v=..., etc.)
    cached = await cache.match(request, { ignoreSearch: true });
    if (cached) return cached;

    // 3. Si es la raíz del repositorio (termina en /), servir index.html
    try {
        const u = new URL(request.url);
        if (u.pathname.endsWith('/')) {
            const idxUrl = new URL('./index.html', self.registration.scope).href;
            cached = await cache.match(idxUrl) || await caches.match(idxUrl);
            if (cached) return cached;
        }
    } catch {}

    // 4. Página offline dedicada de Supervisión
    const offlineUrl = new URL('./offline.html', self.registration.scope).href;
    const offlinePage = await cache.match(offlineUrl) || await caches.match(offlineUrl);
    if (offlinePage) return offlinePage;

    const indexUrl = new URL('./index.html', self.registration.scope).href;
    const shell = await cache.match(indexUrl) || await caches.match(indexUrl);
    if (shell) return shell;

    return new Response('Sin conexión a internet.', {
        status: 503,
        statusText: 'Service Unavailable',
        headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
}

function fetchRevalidated(request, revalidateHttpCache) {
    if (!revalidateHttpCache) {
        return fetch(request);
    }
    return fetch(request.url, {
        method: 'GET',
        cache: 'no-cache',
        credentials: 'same-origin',
        redirect: 'follow'
    });
}

async function cleanRedirectedResponse(response) {
    if (!response || !response.redirected) return response;
    try {
        const cloned = response.clone();
        const body = 'body' in cloned ? cloned.body : await cloned.blob();
        return new Response(body, {
            status: cloned.status,
            statusText: cloned.statusText,
            headers: cloned.headers
        });
    } catch {
        return response;
    }
}

async function networkFirst(request, cacheName, timeoutMs, revalidateHttpCache = false, event = null) {
    const cache = await caches.open(cacheName);
    const cacheKey = cacheName === CACHE_API ? normalizeAppsScriptRequest(request) : request;

    const fallbackFromCache = async () => {
        if (request.mode === 'navigate') {
            return matchNavigationFallback(cache, request);
        }
        const exact = await cache.match(cacheKey);
        if (exact) return exact;
        const loose = await cache.match(cacheKey, { ignoreSearch: true });
        if (loose) return loose;
        const globalCached = await caches.match(cacheKey, { ignoreSearch: true });
        if (globalCached) return globalCached;
        return new Response('Sin conexión', { status: 503, statusText: 'Service Unavailable' });
    };

    if (typeof self.navigator !== 'undefined' && self.navigator.onLine === false) {
        return fallbackFromCache();
    }

    const rawNetworkPromise = fetchRevalidated(request, revalidateHttpCache).then(async (resp) => {
        const safeResp = request.mode === 'navigate' ? await cleanRedirectedResponse(resp) : resp;
        if (safeResp && safeResp.ok) {
            const writePromise = putAndTrim(cache, cacheKey, safeResp.clone(), cacheName);
            if (event && typeof event.waitUntil === 'function') {
                event.waitUntil(writePromise);
            }
        }
        return safeResp;
    });

    try {
        let raced = rawNetworkPromise;
        if (timeoutMs) {
            raced = Promise.race([
                rawNetworkPromise,
                new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), timeoutMs))
            ]);
        }
        return await raced;
    } catch {
        // Evitar unhandled rejection si la red falla después del timeout
        rawNetworkPromise.catch(() => {});
        return fallbackFromCache();
    }
}

async function staleWhileRevalidate(request, cacheName) {
    const cache = await caches.open(cacheName);
    const cached = (await cache.match(request)) || (await cache.match(request, { ignoreSearch: true }));

    const networkPromise = fetch(request)
        .then((response) => {
            if (isCacheableResponse(response)) {
                putAndTrim(cache, request, response.clone(), cacheName);
            }
            return response;
        })
        .catch(() => null);

    if (cached) {
        return cached;
    }
    const fresh = await networkPromise;
    if (fresh && (fresh.ok || fresh.type === 'opaque')) return fresh;

    const fallbackCached = await caches.match(request, { ignoreSearch: true });
    if (fallbackCached) return fallbackCached;

    return new Response('Sin conexión', { status: 503, statusText: 'Service Unavailable' });
}

async function cacheFirst(request, cacheName) {
    const cache = await caches.open(cacheName);
    const cached = (await cache.match(request)) || (await cache.match(request, { ignoreSearch: true }));
    if (cached) return cached;

    try {
        const response = await fetch(request);
        if (isCacheableResponse(response)) {
            putAndTrim(cache, request, response.clone(), cacheName);
        }
        return response;
    } catch {
        const globalCached = await caches.match(request, { ignoreSearch: true });
        if (globalCached) return globalCached;
        return new Response('', { status: 504, statusText: 'Offline' });
    }
}

self.addEventListener('fetch', function (event) {
    const request = event.request;
    if (request.method !== 'GET') return;

    const urlObj = new URL(request.url);
    if (urlObj.protocol !== 'http:' && urlObj.protocol !== 'https:') return;
    if (isBypassHost(urlObj)) return;

    // 1. Navegaciones y HTML locales: Network-first con revalidación ETag (sin esperar caché HTTP de GitHub Pages)
    if (request.mode === 'navigate' || (urlObj.origin === self.location.origin && /\.html?$/i.test(urlObj.pathname))) {
        event.respondWith(networkFirst(request, CACHE_SHELL, 7500, true, event));
        return;
    }

    // 2. CSS, JS y JSON propios: Network-first con revalidación ETag para ver cambios al instante al publicar
    //    y respaldo instantáneo desde caché cuando no hay conexión.
    if (urlObj.origin === self.location.origin && /\.(css|js|json)$/i.test(urlObj.pathname)) {
        event.respondWith(networkFirst(request, CACHE_SHELL, 7500, true, event));
        return;
    }

    // 3. Imágenes, fuentes y CDNs estáticos: Cache-first
    if (isMediaOrFont(urlObj) || isStaticCdn(urlObj)) {
        event.respondWith(cacheFirst(request, CACHE_CDN));
        return;
    }

    // 4. Lecturas GET a Google Apps Script: Network-first
    if (isAppsScriptRead(urlObj)) {
        event.respondWith(networkFirst(request, CACHE_API, 25000, false, event));
        return;
    }
});

// ============================================
// BACKGROUND SYNC — SUBIDA DE PDFs EN SEGUNDO PLANO
// ============================================
const SW_SUP_DB_NAME = 'SupervisionImageDB';
const SW_SUP_DB_VERSION = 3;
const SW_STORE_PENDING = 'pending_reports';
const SW_STORE_SESSION = 'sessionData';
const SW_DEFAULT_UPLOAD_URL = 'https://script.google.com/macros/s/AKfycbwxH94MtVL17Yi5EqGSl2hZf-uPQ7P039_eNgn957RU5fm4kMa_775AFRd4Ri7wBLom5A/exec';

function swOpenSupDB() {
    return new Promise((resolve, reject) => {
        const req = indexedDB.open(SW_SUP_DB_NAME, SW_SUP_DB_VERSION);
        req.onupgradeneeded = (ev) => {
            const idb = ev.target.result;
            if (!idb.objectStoreNames.contains('images')) idb.createObjectStore('images', { keyPath: 'id', autoIncrement: true });
            if (!idb.objectStoreNames.contains(SW_STORE_PENDING)) idb.createObjectStore(SW_STORE_PENDING, { keyPath: 'id', autoIncrement: true });
            if (!idb.objectStoreNames.contains(SW_STORE_SESSION)) idb.createObjectStore(SW_STORE_SESSION, { keyPath: 'id' });
        };
        req.onsuccess = (ev) => resolve(ev.target.result);
        req.onerror = (ev) => reject(ev.target.error);
    });
}

function swExtraerPdfUrl(parsed) {
    if (!parsed || typeof parsed !== 'object') return '';
    const cands = [
        parsed.pdfUrl, parsed.fileUrl, parsed.url, parsed.urlPdf, parsed.enlace, parsed.link, parsed.driveUrl,
        parsed.data && parsed.data.pdfUrl, parsed.data && parsed.data.fileUrl, parsed.data && parsed.data.url
    ];
    for (const c of cands) {
        const s = String(c || '').trim();
        if (/^https?:\/\//i.test(s)) return s;
    }
    return '';
}

async function sincronizarReportesEnSegundoPlanoSW() {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (clients && clients.length > 0) {
        clients.forEach((client) => {
            try { client.postMessage({ type: 'SW_TRIGGER_SYNC' }); } catch (_) {}
        });
        return;
    }

    // Sin ventanas abiertas: subir el PDF a Google Drive/Sheets y guardar checkpoint en IndexedDB
    // para que el registro en Firebase se complete instantáneamente al abrir cualquier página.
    let idb;
    try {
        idb = await swOpenSupDB();
    } catch (_) {
        return;
    }

    const endpointUrl = await new Promise((resolve) => {
        try {
            const tx = idb.transaction([SW_STORE_SESSION], 'readonly');
            const req = tx.objectStore(SW_STORE_SESSION).get('sync_endpoint_url');
            req.onsuccess = () => resolve((req.result && req.result.data) || SW_DEFAULT_UPLOAD_URL);
            req.onerror = () => resolve(SW_DEFAULT_UPLOAD_URL);
        } catch (_) {
            resolve(SW_DEFAULT_UPLOAD_URL);
        }
    });

    const pendientes = await new Promise((resolve) => {
        try {
            const tx = idb.transaction([SW_STORE_PENDING], 'readonly');
            const req = tx.objectStore(SW_STORE_PENDING).getAll();
            req.onsuccess = () => {
                const all = Array.isArray(req.result) ? req.result : [];
                resolve(all.filter((r) => r && r.estado === 'pendiente' && !r.driveSyncOk && r.pdfBase64));
            };
            req.onerror = () => resolve([]);
        } catch (_) {
            resolve([]);
        }
    });

    if (!pendientes.length) {
        try { idb.close(); } catch (_) {}
        return;
    }

    let huboFallo = false;
    for (const reporte of pendientes) {
        const reporteIdFinal = String(reporte.reporteId || '').trim() || `SUP-${Date.now()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
        const requestData = {
            action: 'enviarReporte',
            reporteId: reporteIdFinal,
            supervisor: reporte.supervisor || '',
            proyecto: reporte.proyecto,
            ubicacion: reporte.ubicacion || '',
            subUbicacion: reporte.subUbicacion || '',
            fecha: reporte.fecha,
            hora: reporte.hora || '',
            nombreArchivo: reporte.nombreArchivo || `${reporteIdFinal}.pdf`,
            pdfBase64: reporte.pdfBase64,
            resumenExtra: reporte.resumenExtra || '',
            puntaje: reporte.puntaje !== undefined && reporte.puntaje !== null ? reporte.puntaje : '',
            totalHallazgos: reporte.totalHallazgos !== undefined
                ? reporte.totalHallazgos
                : (Array.isArray(reporte.hallazgos) ? reporte.hallazgos.length : 0),
            hallazgos: Array.isArray(reporte.hallazgos) ? reporte.hallazgos : []
        };

        try {
            const resp = await fetch(endpointUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                credentials: 'omit',
                redirect: 'follow',
                body: JSON.stringify(requestData)
            });
            const textResp = await resp.text();
            let parsed = null;
            try { parsed = JSON.parse(textResp); } catch (_) { parsed = null; }
            const pdfUrl = swExtraerPdfUrl(parsed);
            if (!resp.ok || !parsed || parsed.success === false || parsed.status === 'error' || !pdfUrl) {
                throw new Error((parsed && (parsed.error || parsed.message)) || 'Sin enlace PDF');
            }

            const listaFotosDrive = Array.isArray(parsed.hallazgosDetalle)
                ? parsed.hallazgosDetalle
                : (Array.isArray(parsed.hallazgos) ? parsed.hallazgos : []);

            await new Promise((resolve) => {
                const tx = idb.transaction([SW_STORE_PENDING], 'readwrite');
                const store = tx.objectStore(SW_STORE_PENDING);
                const getReq = store.get(reporte.id);
                getReq.onsuccess = () => {
                    const rec = getReq.result;
                    if (rec && rec.estado === 'pendiente') {
                        rec.reporteId = reporteIdFinal;
                        rec.driveSyncOk = true;
                        rec.drivePdfUrl = pdfUrl;
                        rec.driveHallazgosDetalle = listaFotosDrive;
                        rec.syncError = '';
                        store.put(rec);
                    }
                };
                tx.oncomplete = () => resolve();
                tx.onerror = () => resolve();
                tx.onabort = () => resolve();
            });
        } catch (_) {
            huboFallo = true;
        }
    }

    try { idb.close(); } catch (_) {}

    const postClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (postClients && postClients.length > 0) {
        postClients.forEach((client) => {
            try { client.postMessage({ type: 'SW_STEP1_DONE' }); } catch (_) {}
        });
    }

    if (huboFallo) {
        throw new Error('Reintentar Background Sync');
    }
}

self.addEventListener('sync', function (event) {
    if (event.tag === 'pibrisa-sync-reportes') {
        event.waitUntil(sincronizarReportesEnSegundoPlanoSW());
    }
});

