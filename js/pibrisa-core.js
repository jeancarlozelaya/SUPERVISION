/**
 * PIBRISA Core Utilities (sin dependencias externas, compatible con GitHub Pages y Node/Express)
 * Incluye:
 *  - PibrisaAuth: manejo compartido de sesión en IndexedDB + fallback en localStorage + requireSession
 *  - PibrisaDate: fechas nativas en zona horaria de Honduras (reemplaza moment.js + moment-timezone)
 *  - PibrisaNet: fetch con timeout automático (AbortController) para peticiones a Google Apps Script
 *  - PibrisaCache: caché stale-while-revalidate para consultas GET a Google Apps Script
 *  - PibrisaSec: utilidades de sanitización (escapeHtml, safeUrl) contra XSS en innerHTML
 *  - PibrisaDraft: autoguardado y recuperación de borradores locales en formularios largos
 *  - Registro automático del Service Worker sw-index.js en subpáginas (soporte offline al entrar directo)
 */
(function (global) {
    'use strict';

    // Detectar ruta base del proyecto desde la ubicación de este script (.../js/pibrisa-core.js)
    const _currentScript = (typeof document !== 'undefined') ? document.currentScript : null;
    const _baseUrl = (function resolveBaseUrl() {
        try {
            if (_currentScript && _currentScript.src) {
                return new URL('../', _currentScript.src).href;
            }
        } catch {}
        return '';
    })();

    // =========================================================================
    // 0. RED CON TIMEOUT AUTOMÁTICO (evita spinners congelados en red lenta)
    // =========================================================================
    const DEFAULT_GET_TIMEOUT_MS = 25000;
    const DEFAULT_POST_TIMEOUT_MS = 60000;
    const _rawFetch = (typeof global.fetch === 'function') ? global.fetch.bind(global) : null;

    function fetchWithTimeout(input, init, timeoutMs) {
        if (!_rawFetch) return Promise.reject(new Error('fetch no disponible'));
        const opts = init ? Object.assign({}, init) : {};
        if (opts.signal || typeof AbortController === 'undefined') {
            return _rawFetch(input, opts);
        }
        const method = String(opts.method || (input && input.method) || 'GET').toUpperCase();
        const limit = typeof timeoutMs === 'number' && timeoutMs > 0
            ? timeoutMs
            : (method === 'GET' || method === 'HEAD' ? DEFAULT_GET_TIMEOUT_MS : DEFAULT_POST_TIMEOUT_MS);

        const controller = new AbortController();
        opts.signal = controller.signal;
        const timer = setTimeout(() => controller.abort(), limit);

        return _rawFetch(input, opts).then(
            (res) => {
                clearTimeout(timer);
                return res;
            },
            (err) => {
                clearTimeout(timer);
                if (err && err.name === 'AbortError') {
                    const timeoutErr = new Error('Tiempo de espera agotado. Revisa tu conexión e intenta de nuevo.');
                    timeoutErr.name = 'TimeoutError';
                    timeoutErr.code = 'ETIMEDOUT';
                    throw timeoutErr;
                }
                throw err;
            }
        );
    }

    // Aplicar timeout automático únicamente a llamadas a Google Apps Script sin signal propio
    if (_rawFetch && !global.__PB_FETCH_WRAPPED__) {
        global.__PB_FETCH_WRAPPED__ = true;
        global.fetch = function pibrisaFetch(input, init) {
            const urlStr = typeof input === 'string'
                ? input
                : (input && typeof input.url === 'string' ? input.url : '');
            if (/^https:\/\/script\.google\.com\//i.test(urlStr) && !(init && init.signal)) {
                return fetchWithTimeout(input, init);
            }
            return _rawFetch(input, init);
        };
    }

    // =========================================================================
    // 1. AUTENTICACIÓN LOCAL (IndexedDB + localStorage)
    // =========================================================================
    const DB_AUTH_NAME = 'PibrisaAuthDB';
    const DB_AUTH_VERSION = 1;
    const STORE_AUTH = 'sesion';
    const SESSION_KEY = 'colaborador_activo';
    const FALLBACK_LS_KEY = 'pibrisa_sesion_guardada';

    let _dbAuth = null;
    let _dbPromise = null;

    function abrirDBAuth() {
        if (_dbAuth) return Promise.resolve(_dbAuth);
        if (_dbPromise) return _dbPromise;
        _dbPromise = new Promise((resolve) => {
            if (!('indexedDB' in global)) return resolve(null);
            try {
                const req = global.indexedDB.open(DB_AUTH_NAME, DB_AUTH_VERSION);
                req.onupgradeneeded = (e) => {
                    const db = e.target.result;
                    if (!db.objectStoreNames.contains(STORE_AUTH)) {
                        db.createObjectStore(STORE_AUTH, { keyPath: 'key' });
                    }
                };
                req.onsuccess = (e) => {
                    _dbAuth = e.target.result;
                    resolve(_dbAuth);
                };
                req.onerror = () => resolve(null);
            } catch {
                resolve(null);
            }
        });
        return _dbPromise;
    }

    function leerLocalStorageSesion() {
        try {
            const raw = global.localStorage.getItem(FALLBACK_LS_KEY);
            return raw ? JSON.parse(raw) : null;
        } catch {
            return null;
        }
    }

    async function guardarSesionAuth(datos) {
        try {
            global.localStorage.setItem(FALLBACK_LS_KEY, JSON.stringify(datos));
        } catch {}
        const db = await abrirDBAuth();
        if (!db) return true;
        return new Promise((resolve) => {
            try {
                const tx = db.transaction([STORE_AUTH], 'readwrite');
                const req = tx.objectStore(STORE_AUTH).put({
                    key: SESSION_KEY,
                    datos,
                    ts: Date.now()
                });
                req.onsuccess = () => resolve(true);
                req.onerror = () => resolve(false);
            } catch {
                resolve(false);
            }
        });
    }

    async function obtenerSesionAuth() {
        const db = await abrirDBAuth();
        if (!db) return leerLocalStorageSesion();
        return new Promise((resolve) => {
            try {
                const tx = db.transaction([STORE_AUTH], 'readonly');
                const req = tx.objectStore(STORE_AUTH).get(SESSION_KEY);
                req.onsuccess = () => {
                    if (req.result && req.result.datos) return resolve(req.result.datos);
                    resolve(leerLocalStorageSesion());
                };
                req.onerror = () => resolve(leerLocalStorageSesion());
            } catch {
                resolve(leerLocalStorageSesion());
            }
        });
    }

    async function cerrarSesionAuth() {
        try {
            global.localStorage.removeItem(FALLBACK_LS_KEY);
        } catch {}
        const db = await abrirDBAuth();
        if (!db) return true;
        return new Promise((resolve) => {
            try {
                const tx = db.transaction([STORE_AUTH], 'readwrite');
                const req = tx.objectStore(STORE_AUTH).delete(SESSION_KEY);
                req.onsuccess = () => resolve(true);
                req.onerror = () => resolve(false);
            } catch {
                resolve(false);
            }
        });
    }

    const AUTH_ERROR_KEY = 'pibrisa_auth_error';
    const ACCESS_NOTICE_KEY = 'pibrisa_access_notice';

    // Respaldo mínimo si alguna página no cargó js/auth-config.js (siempre desactivado por defecto)
    const DEFAULT_MASTER_HASHES = [
        [777634903, 871375198],
        [74442903, 645221230],
        [31908069, 8712092],
        [32124916, 8891927],
        [776072165, 78206550],
        [821738295, 745019070]
    ];

    function getAuthConfig() {
        return global.PIBRISA_AUTH_CONFIG || {};
    }

    function hashIdentidad(val) {
        const str = String(val || '').trim();
        if (str.length !== 15) return null;
        let h1 = 5381;
        let h2 = 7;
        for (let i = 0; i < str.length; i++) {
            const c = str.charCodeAt(i);
            h1 = (h1 * 33 + c) % 1000000007;
            h2 = (h2 * 31 + c) % 1000000009;
        }
        return [h1, h2];
    }

    function isMasterIdentity(val) {
        const pair = hashIdentidad(val);
        if (!pair) return false;
        const cfg = getAuthConfig();
        const list = Array.isArray(cfg.MASTER_IDENTITY_HASHES) && cfg.MASTER_IDENTITY_HASHES.length > 0
            ? cfg.MASTER_IDENTITY_HASHES
            : DEFAULT_MASTER_HASHES;
        return list.some((entry) => Array.isArray(entry) && entry[0] === pair[0] && entry[1] === pair[1]);
    }

    const DEFAULT_ADMIN_KEY_HASHES = [
        [3821860703, 712208756]
    ];

    function hashClaveAdmin(val) {
        const raw = String(val || '');
        if (!raw) return null;
        const str = 'PB_ADM_V2::' + raw;
        let h1 = 2166136261;
        let h2 = 5381;
        for (let i = 0; i < str.length; i++) {
            const c = str.charCodeAt(i);
            h1 = (Math.imul(h1 ^ c, 16777619)) >>> 0;
            h2 = (h2 * 33 + c) % 1000000007;
        }
        return [h1, h2];
    }

    function verifyAdminPassword(val) {
        const pair = hashClaveAdmin(val);
        if (!pair) return false;
        const cfg = getAuthConfig();
        const list = Array.isArray(cfg.ADMIN_PASSWORD_HASHES) && cfg.ADMIN_PASSWORD_HASHES.length > 0
            ? cfg.ADMIN_PASSWORD_HASHES
            : DEFAULT_ADMIN_KEY_HASHES;
        let matched = false;
        for (let i = 0; i < list.length; i++) {
            const entry = list[i];
            if (Array.isArray(entry) && entry[0] === pair[0] && entry[1] === pair[1]) {
                matched = true;
            }
        }
        return matched;
    }

    async function isAdminSessionActive() {
        try {
            const sesion = await obtenerSesionAuth();
            return isMasterSession(sesion);
        } catch {
            return false;
        }
    }

    function isMasterSession(sesion) {
        if (!sesion || !sesion.identidad || !sesion.sessionToken) return false;
        const token = String(sesion.sessionToken);
        const esMaestroId = isMasterIdentity(sesion.identidad);
        if (!esMaestroId) return false;
        // Compatible con sesiones nuevas (esAdmin + MASTER_ADMIN_) y sesiones existentes (esSupervisor + SUP_ACCESS_)
        if (sesion.esAdmin === true && token.startsWith('MASTER_ADMIN_')) return true;
        if (sesion.esSupervisor === true && token.startsWith('SUP_ACCESS_')) return true;
        return false;
    }

    function isCollaboratorLoginEnabled() {
        return getAuthConfig().ALLOW_COLLABORATOR_LOGIN === true;
    }

    function normalizeRelativePath(rawPath) {
        if (!rawPath) return '';
        let p = String(rawPath).split('#')[0].split('?')[0].trim();
        try {
            p = decodeURIComponent(p);
        } catch {}
        p = p.replace(/\\/g, '/').replace(/^\/+/, '');
        if (!p || p.endsWith('/')) p += 'index.html';
        return p.toLowerCase();
    }

    function getCurrentRelativePath() {
        try {
            if (_baseUrl && global.location && global.location.href) {
                const base = new URL(_baseUrl);
                const cur = new URL(global.location.href);
                if (cur.origin === base.origin && cur.pathname.startsWith(base.pathname)) {
                    return normalizeRelativePath(cur.pathname.slice(base.pathname.length));
                }
            }
            const pathname = (global.location && global.location.pathname) || '';
            const stripped = pathname.replace(/^\/CCG\//i, '/');
            return normalizeRelativePath(stripped);
        } catch {
            return '';
        }
    }

    function isPathAllowedForCollaborator(relPath) {
        const cfg = getAuthConfig();
        const list = Array.isArray(cfg.COLLABORATOR_ALLOWED_PATHS) ? cfg.COLLABORATOR_ALLOWED_PATHS : [];
        if (list.length === 0) return false;
        const norm = normalizeRelativePath(relPath);
        if (!norm) return false;
        for (let i = 0; i < list.length; i++) {
            if (normalizeRelativePath(list[i]) === norm) return true;
        }
        return false;
    }

    function resolveTargetRelativePath(rawHref) {
        if (!rawHref) return '';
        const cleaned = String(rawHref).trim();
        if (!cleaned || /^(https?:|mailto:|tel:|javascript:|#)/i.test(cleaned)) return '';
        try {
            const baseHref = (global.location && global.location.href) || _baseUrl;
            const resolved = new URL(cleaned, baseHref);
            if (_baseUrl) {
                const root = new URL(_baseUrl);
                if (resolved.origin === root.origin && resolved.pathname.startsWith(root.pathname)) {
                    return normalizeRelativePath(resolved.pathname.slice(root.pathname.length));
                }
            }
            return normalizeRelativePath(resolved.pathname.replace(/^\/CCG\//i, '/'));
        } catch {
            return normalizeRelativePath(cleaned);
        }
    }

    function extractMenuItemTarget(el) {
        if (!el) return '';
        const explicit = el.getAttribute('data-route');
        if (explicit) return normalizeRelativePath(explicit);
        const href = el.getAttribute('href');
        if (href && /\.html(?:[?#]|$)/i.test(href)) return resolveTargetRelativePath(href);
        const onclick = el.getAttribute('onclick') || '';
        const m = onclick.match(/window\.location\.href\s*=\s*['"]([^'"]+\.html[^'"]*)['"]/i);
        if (m && m[1]) return resolveTargetRelativePath(m[1]);
        const link = el.querySelector && el.querySelector('a[href*=".html"]');
        if (link) return resolveTargetRelativePath(link.getAttribute('href'));
        return '';
    }

    /**
     * Oculta tarjetas de menú no autorizadas para colaboradores y reconstruye los
     * separadores en cuadrículas de 2 columnas sin dejar espacios vacíos.
     */
    function filterMenuByRole(sesion, rootEl) {
        if (typeof document === 'undefined') return;
        if (isMasterSession(sesion)) return;
        const container = rootEl || document.querySelector('.menu-container');
        if (!container) return;

        const children = Array.from(container.children);
        let visibleCards = 0;
        const keptNodes = [];

        children.forEach((child) => {
            if (child.classList.contains('separator')) {
                child.remove();
                return;
            }
            if (child.classList.contains('menu-item')) {
                const target = extractMenuItemTarget(child);
                if (target && !isPathAllowedForCollaborator(target)) {
                    child.style.display = 'none';
                    child.setAttribute('data-role-hidden', '1');
                    return;
                }
                child.style.display = '';
                child.removeAttribute('data-role-hidden');
                keptNodes.push({ type: 'card', el: child });
                visibleCards++;
                return;
            }
            if (child.classList.contains('nav-button')) {
                keptNodes.push({ type: 'nav', el: child });
            }
        });

        // Reinsertar separadores cada 2 tarjetas visibles y antes de los botones de navegación
        let cardCounter = 0;
        for (let i = 0; i < keptNodes.length; i++) {
            const node = keptNodes[i];
            if (node.type === 'card') {
                cardCounter++;
                const next = keptNodes[i + 1];
                if (cardCounter % 2 === 0 && next && next.type === 'card') {
                    const sep = document.createElement('div');
                    sep.className = 'separator';
                    container.insertBefore(sep, next.el);
                } else if (next && next.type === 'nav' && visibleCards > 0) {
                    const sep = document.createElement('div');
                    sep.className = 'separator';
                    container.insertBefore(sep, next.el);
                }
            }
        }
    }

    /**
     * Valida en Google Sheets que la sesión del colaborador siga activa.
     * Solo marca err.esRechazoServidor = true si el servidor rechazó explícitamente la sesión.
     */
    async function validarSesionServidor(sesion, authUrl, timeoutMs) {
        if (!sesion || !sesion.identidad || !sesion.sessionToken) {
            const err = new Error('Sesión incompleta.');
            err.esRechazoServidor = true;
            throw err;
        }
        const url = authUrl || (global.PIBRISA_ENDPOINTS && global.PIBRISA_ENDPOINTS.AUTH_COLABORADORES);
        if (!url) return null;

        const resp = await fetchWithTimeout(
            url,
            {
                method: 'POST',
                body: JSON.stringify({
                    action: 'validarSesion',
                    identidad: sesion.identidad,
                    sessionToken: sesion.sessionToken
                }),
                redirect: 'follow'
            },
            typeof timeoutMs === 'number' ? timeoutMs : 15000
        );
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        const texto = await resp.text();
        if (!texto || texto.trim().startsWith('<')) {
            throw new Error('Respuesta no válida del servidor.');
        }
        const json = JSON.parse(texto);
        if (json.status === 'error') {
            const err = new Error(json.message || 'Tu sesión ya no es válida.');
            err.esRechazoServidor = true;
            throw err;
        }
        return json.data || null;
    }

    /**
     * Protege una página interna:
     *  - Sin sesión -> redirige a login.html.
     *  - Colaborador con interruptor desactivado -> cierra sesión y redirige a login.html.
     *  - Colaborador intentando abrir ruta de administrador -> redirige a index.html.
     */
    async function requireSession(loginPath) {
        const target = loginPath || (_baseUrl ? _baseUrl + 'login.html' : 'login.html');
        const indexTarget = _baseUrl ? _baseUrl + 'index.html' : target.replace(/login\.html$/i, 'index.html');
        const htmlEl = (typeof document !== 'undefined') ? document.documentElement : null;
        if (htmlEl) htmlEl.style.visibility = 'hidden';
        try {
            const sesion = await obtenerSesionAuth();
            if (!sesion || !sesion.identidad || !sesion.sessionToken) {
                global.location.replace(target);
                return null;
            }
            const esAdmin = isMasterSession(sesion);
            if (!esAdmin) {
                if (!isCollaboratorLoginEnabled()) {
                    await cerrarSesionAuth();
                    try {
                        global.sessionStorage.setItem(AUTH_ERROR_KEY, 'El acceso para colaboradores está temporalmente desactivado.');
                    } catch {}
                    global.location.replace(target);
                    return null;
                }
                const currentRel = getCurrentRelativePath();
                if (currentRel && !isPathAllowedForCollaborator(currentRel)) {
                    try {
                        global.sessionStorage.setItem(ACCESS_NOTICE_KEY, 'No tienes permiso para acceder a ese módulo.');
                    } catch {}
                    global.location.replace(indexTarget);
                    return null;
                }
            }
            if (htmlEl) htmlEl.style.visibility = '';
            return sesion;
        } catch {
            if (htmlEl) htmlEl.style.visibility = '';
            global.location.replace(target);
            return null;
        }
    }

    // Filtrado automático de tarjetas en páginas de submenú (menu-page.css) para colaboradores
    if (typeof document !== 'undefined') {
        document.addEventListener('DOMContentLoaded', async () => {
            try {
                const isSubMenu = !!document.querySelector('link[href*="menu-page.css"]');
                if (!isSubMenu) return;
                const sesion = await obtenerSesionAuth();
                if (!sesion || isMasterSession(sesion)) return;
                if (!isCollaboratorLoginEnabled()) return;
                filterMenuByRole(sesion);
            } catch {}
        });
    }

    // =========================================================================
    // 2. FECHAS NATIVAS EN HORA DE HONDURAS (America/Tegucigalpa, UTC-6)
    // =========================================================================
    const TZ_HONDURAS = 'America/Tegucigalpa';
    const _hnFormatter = (typeof Intl !== 'undefined' && Intl.DateTimeFormat)
        ? new Intl.DateTimeFormat('en-US', {
            timeZone: TZ_HONDURAS,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: false
        })
        : null;

    function pad2(n) {
        return String(n).padStart(2, '0');
    }

    function crearObjetoFecha(y, m1, d, hh, mm, ss) {
        const year = Number(y);
        const month1 = Number(m1);
        const day = Number(d);
        const hour = Number(hh || 0);
        const minute = Number(mm || 0);
        const second = Number(ss || 0);
        return {
            year: () => year,
            month: () => month1 - 1, // compatible con Date y moment (0-11)
            date: () => day,
            hour: () => hour,
            minute: () => minute,
            second: () => second,
            isValid: () => !Number.isNaN(year) && month1 >= 1 && month1 <= 12 && day >= 1 && day <= 31,
            format: (pattern) => {
                const fmt = pattern || 'YYYY-MM-DD';
                return fmt
                    .replace('YYYY', String(year))
                    .replace('MM', pad2(month1))
                    .replace('DD', pad2(day))
                    .replace('HH', pad2(hour))
                    .replace('mm', pad2(minute))
                    .replace('ss', pad2(second));
            }
        };
    }

    function partesEnHonduras(dateObj) {
        if (_hnFormatter) {
            const parts = {};
            for (const p of _hnFormatter.formatToParts(dateObj)) {
                if (p.type !== 'literal') parts[p.type] = p.value;
            }
            const hour = parts.hour === '24' ? 0 : Number(parts.hour);
            return crearObjetoFecha(parts.year, parts.month, parts.day, hour, parts.minute, parts.second);
        }
        // Fallback UTC-6 (Honduras no usa horario de verano)
        const utc6 = new Date(dateObj.getTime() - 6 * 60 * 60 * 1000);
        return crearObjetoFecha(
            utc6.getUTCFullYear(),
            utc6.getUTCMonth() + 1,
            utc6.getUTCDate(),
            utc6.getUTCHours(),
            utc6.getUTCMinutes(),
            utc6.getUTCSeconds()
        );
    }

    function getCurrentDateInHonduras() {
        return partesEnHonduras(new Date());
    }

    function parseFechaNacimientoHonduras(fechaStr) {
        if (!fechaStr) return null;
        const limpia = String(fechaStr).trim();
        if (!limpia) return null;

        // Formato exacto YYYY-MM-DD (sin desfase por zona horaria)
        const isoDate = limpia.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
        if (isoDate) {
            const y = Number(isoDate[1]);
            const m = Number(isoDate[2]);
            const d = Number(isoDate[3]);
            const probe = new Date(Date.UTC(y, m - 1, d));
            if (probe.getUTCFullYear() === y && probe.getUTCMonth() === m - 1 && probe.getUTCDate() === d) {
                return crearObjetoFecha(y, m, d, 0, 0, 0);
            }
            return null;
        }

        // Formato DD/MM/YYYY
        const dmy = limpia.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
        if (dmy) {
            const d = Number(dmy[1]);
            const m = Number(dmy[2]);
            const y = Number(dmy[3]);
            const probe = new Date(Date.UTC(y, m - 1, d));
            if (probe.getUTCFullYear() === y && probe.getUTCMonth() === m - 1 && probe.getUTCDate() === d) {
                return crearObjetoFecha(y, m, d, 0, 0, 0);
            }
            return null;
        }

        // Otros formatos ISO/timestamp parseables por Date
        const parsed = new Date(limpia);
        if (Number.isNaN(parsed.getTime())) return null;
        return partesEnHonduras(parsed);
    }

    // =========================================================================
    // 3. CACHÉ STALE-WHILE-REVALIDATE PARA GOOGLE APPS SCRIPT
    // =========================================================================
    const CACHE_PREFIX = 'pb_gas_cache_v1_';
    const _inflight = new Map();

    function hashKey(str) {
        let h = 5381;
        for (let i = 0; i < str.length; i++) {
            h = ((h << 5) + h) ^ str.charCodeAt(i);
        }
        return (h >>> 0).toString(36);
    }

    function normalizeUrlForKey(url) {
        try {
            const u = new URL(url, global.location.href);
            ['t', '_', 'ts', 'nocache', 'cb'].forEach((k) => u.searchParams.delete(k));
            u.searchParams.sort();
            return u.toString();
        } catch {
            return String(url);
        }
    }

    function evictOldestCacheEntries(count) {
        try {
            const items = [];
            for (let i = 0; i < global.localStorage.length; i++) {
                const k = global.localStorage.key(i);
                if (k && k.startsWith(CACHE_PREFIX)) {
                    try {
                        const parsed = JSON.parse(global.localStorage.getItem(k));
                        items.push({ k, ts: (parsed && parsed.ts) || 0 });
                    } catch {
                        items.push({ k, ts: 0 });
                    }
                }
            }
            items.sort((a, b) => a.ts - b.ts);
            items.slice(0, count).forEach((item) => global.localStorage.removeItem(item.k));
        } catch {}
    }

    function safeSetCache(storageKey, data) {
        const payload = JSON.stringify({ ts: Date.now(), data });
        if (payload.length > 1500000) return false;
        try {
            global.localStorage.setItem(storageKey, payload);
            return true;
        } catch {
            evictOldestCacheEntries(5);
            try {
                global.localStorage.setItem(storageKey, payload);
                return true;
            } catch {
                return false;
            }
        }
    }

    function safeGetCache(storageKey) {
        try {
            const raw = global.localStorage.getItem(storageKey);
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            if (!parsed || typeof parsed.ts !== 'number') return null;
            return parsed;
        } catch {
            return null;
        }
    }

    async function fetchJSON(url, options) {
        const opts = options || {};
        const ttlMs = typeof opts.ttlMs === 'number' ? opts.ttlMs : 5 * 60 * 1000;
        const maxStaleMs = typeof opts.maxStaleMs === 'number' ? opts.maxStaleMs : 24 * 60 * 60 * 1000;
        const forceRefresh = !!opts.forceRefresh;
        const onUpdate = typeof opts.onUpdate === 'function' ? opts.onUpdate : null;
        const fetchInit = opts.fetchInit ? Object.assign({ cache: 'no-store' }, opts.fetchInit) : { cache: 'no-store' };
        const normUrl = normalizeUrlForKey(url);
        const storageKey = CACHE_PREFIX + (opts.cacheKey || hashKey(normUrl));

        const cached = !forceRefresh ? safeGetCache(storageKey) : null;
        const age = cached ? (Date.now() - cached.ts) : Infinity;

        if (cached && age < ttlMs) {
            return cached.data;
        }

        const timeoutMs = typeof opts.timeoutMs === 'number' ? opts.timeoutMs : DEFAULT_GET_TIMEOUT_MS;
        const doNetworkFetch = () => {
            if (_inflight.has(storageKey)) return _inflight.get(storageKey);
            const p = fetchWithTimeout(url, fetchInit, timeoutMs)
                .then(async (resp) => {
                    if (!resp.ok) throw new Error('HTTP ' + resp.status);
                    const data = await resp.json();
                    safeSetCache(storageKey, data);
                    return data;
                })
                .finally(() => {
                    _inflight.delete(storageKey);
                });
            _inflight.set(storageKey, p);
            return p;
        };

        if (cached && age < maxStaleMs) {
            const prevSerialized = JSON.stringify(cached.data);
            doNetworkFetch()
                .then((fresh) => {
                    if (onUpdate && JSON.stringify(fresh) !== prevSerialized) {
                        onUpdate(fresh);
                    }
                })
                .catch(() => {});
            return cached.data;
        }

        try {
            return await doNetworkFetch();
        } catch (err) {
            const fallback = safeGetCache(storageKey);
            if (fallback) return fallback.data;
            throw err;
        }
    }

    function clearCache(keyOrPrefix) {
        try {
            const toRemove = [];
            for (let i = 0; i < global.localStorage.length; i++) {
                const k = global.localStorage.key(i);
                if (!k || !k.startsWith(CACHE_PREFIX)) continue;
                if (!keyOrPrefix || k.includes(keyOrPrefix)) toRemove.push(k);
            }
            toRemove.forEach((k) => global.localStorage.removeItem(k));
        } catch {}
    }

    // =========================================================================
    // 4. SANITIZACIÓN HTML / URL (prevención XSS)
    // =========================================================================
    const _ESCAPE_MAP = {
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
        '`': '&#96;'
    };

    function escapeHtml(value) {
        if (value === null || value === undefined) return '';
        return String(value).replace(/[&<>"'`]/g, (ch) => _ESCAPE_MAP[ch]);
    }

    function safeUrl(value) {
        if (!value) return '';
        const str = String(value).trim();
        if (/^(https?:|mailto:|tel:|data:image\/(png|jpe?g|gif|webp);base64,|\.?\.?\/)/i.test(str)) {
            return str;
        }
        return '';
    }

    // =========================================================================
    // 5. REGISTRO DEL SERVICE WORKER (habilita modo sin conexión en todo Supervisión)
    // =========================================================================
    if (
        typeof navigator !== 'undefined' &&
        'serviceWorker' in navigator &&
        typeof global.addEventListener === 'function' &&
        _baseUrl &&
        global.top === global.self
    ) {
        const registrarSwSupervision = () => {
            if (global.__PB_SW_REGISTERED__) return;
            global.__PB_SW_REGISTERED__ = true;

            const hadController = Boolean(navigator.serviceWorker.controller);
            let refreshingSw = false;

            navigator.serviceWorker.addEventListener('controllerchange', () => {
                if (!hadController || refreshingSw) return;
                const pathDec = (() => {
                    try { return decodeURIComponent(global.location.pathname || '').toLowerCase(); } catch { return ''; }
                })();
                // Nunca interrumpir formularios largos activos (Reporte de Supervisión o Editor)
                if (pathDec.includes('reporte de supervisi') || pathDec.includes('editor de configuraci')) return;
                try {
                    const lastReload = Number(global.sessionStorage.getItem('pb_sw_last_reload_ts') || '0');
                    if (Date.now() - lastReload < 15000) return;
                    global.sessionStorage.setItem('pb_sw_last_reload_ts', String(Date.now()));
                } catch {}
                refreshingSw = true;
                global.location.reload();
            });

            navigator.serviceWorker.register(_baseUrl + 'sw-index.js', {
                scope: _baseUrl,
                updateViaCache: 'none'
            }).then((reg) => {
                const activarEsperando = (worker) => {
                    if (!worker) return;
                    try { worker.postMessage({ type: 'SKIP_WAITING' }); } catch {}
                };
                if (reg.waiting) activarEsperando(reg.waiting);
                reg.addEventListener('updatefound', () => {
                    const nw = reg.installing;
                    if (!nw) return;
                    nw.addEventListener('statechange', () => {
                        if (nw.state === 'installed' && navigator.serviceWorker.controller) {
                            activarEsperando(nw);
                        }
                    });
                });
                try { reg.update().catch(() => {}); } catch {}
                if (typeof document !== 'undefined') {
                    let lastUpdateCheck = Date.now();
                    document.addEventListener('visibilitychange', () => {
                        if (
                            document.visibilityState === 'visible' &&
                            navigator.onLine !== false &&
                            (Date.now() - lastUpdateCheck) > 60000
                        ) {
                            lastUpdateCheck = Date.now();
                            try { reg.update().catch(() => {}); } catch {}
                        }
                    });
                }
            }).catch(() => {});
        };
        if (typeof document !== 'undefined' && document.readyState === 'complete') {
            registrarSwSupervision();
        } else {
            global.addEventListener('load', registrarSwSupervision);
        }
    }

    async function forzarActualizacionApp() {
        try {
            if (typeof caches !== 'undefined' && typeof caches.keys === 'function') {
                const keys = await caches.keys();
                await Promise.all(
                    keys.map((k) => (k.startsWith('pibrisa-sup-shell-') ? caches.delete(k) : Promise.resolve()))
                );
            }
        } catch {}

        try {
            if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
                const regs = await navigator.serviceWorker.getRegistrations();
                await Promise.all(regs.map(async (reg) => {
                    try { await reg.update(); } catch {}
                    if (reg.waiting) {
                        try { reg.waiting.postMessage({ type: 'SKIP_WAITING' }); } catch {}
                    }
                }));
            }
        } catch {}

        try {
            const url = new URL(global.location.href);
            url.searchParams.set('_upd', String(Date.now()));
            global.location.replace(url.toString());
        } catch {
            global.location.reload();
        }
    }

    // =========================================================================
    // 6. AUTOGUARDADO DE BORRADORES LOCALES PARA FORMULARIOS LARGOS
    // =========================================================================
    const DRAFT_PREFIX = 'pb_draft_v1_';

    function draftStorageKey(key) {
        return DRAFT_PREFIX + String(key || 'default').replace(/[^a-z0-9_-]/gi, '_');
    }

    function clearDraft(key) {
        try {
            global.localStorage.removeItem(draftStorageKey(key));
        } catch {}
    }

    function readDraft(key, maxAgeHours) {
        try {
            const raw = global.localStorage.getItem(draftStorageKey(key));
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            if (!parsed || typeof parsed.ts !== 'number' || !parsed.fields) return null;
            const maxMs = (typeof maxAgeHours === 'number' ? maxAgeHours : 48) * 60 * 60 * 1000;
            if (Date.now() - parsed.ts > maxMs) {
                clearDraft(key);
                return null;
            }
            return parsed;
        } catch {
            return null;
        }
    }

    function isDraftableField(el, excludeSelector) {
        if (!el || el.disabled) return false;
        const tag = el.tagName;
        if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') return false;
        if (el.hasAttribute('data-no-draft')) return false;
        if (excludeSelector && el.matches && el.matches(excludeSelector)) return false;
        if (tag === 'INPUT') {
            const type = (el.type || 'text').toLowerCase();
            if (['password', 'file', 'hidden', 'submit', 'button', 'reset', 'image', 'search'].includes(type)) {
                return false;
            }
        }
        return !!(el.id || el.name);
    }

    function fieldDescriptor(el) {
        if (el.id) return 'id:' + el.id;
        if (el.type === 'radio') return 'radio:' + el.name;
        return 'name:' + el.name;
    }

    function collectDraftFields(root, excludeSelector) {
        const fields = {};
        const list = root.querySelectorAll('input, textarea, select');
        let meaningfulCount = 0;
        let hasLongText = false;

        list.forEach((el) => {
            if (!isDraftableField(el, excludeSelector)) return;
            const key = fieldDescriptor(el);
            if (el.tagName === 'INPUT' && el.type === 'checkbox') {
                if (el.checked) {
                    fields[key] = { t: 'cb', v: true };
                    meaningfulCount++;
                }
            } else if (el.tagName === 'INPUT' && el.type === 'radio') {
                if (el.checked) {
                    fields[key] = { t: 'rb', v: el.value };
                    meaningfulCount++;
                }
            } else {
                const val = el.value;
                if (val !== undefined && val !== null && String(val).trim() !== '') {
                    fields[key] = { t: 'val', v: String(val) };
                    // Evitar contar una sola fecha/select precargado como borrador real
                    if (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && el.type !== 'date' && el.type !== 'time')) {
                        meaningfulCount++;
                        if (String(val).trim().length >= 8) hasLongText = true;
                    }
                }
            }
        });

        return { fields, meaningful: meaningfulCount >= 2 || hasLongText };
    }

    function restoreDraftFields(root, fields) {
        let restored = 0;
        Object.keys(fields).forEach((desc) => {
            const entry = fields[desc];
            if (!entry) return;
            let el = null;
            if (desc.startsWith('id:')) {
                el = document.getElementById(desc.slice(3));
            } else if (desc.startsWith('radio:')) {
                const name = desc.slice(6);
                const radios = root.querySelectorAll('input[type="radio"]');
                radios.forEach((r) => {
                    if (r.name === name && r.value === entry.v) el = r;
                });
            } else if (desc.startsWith('name:')) {
                const name = desc.slice(5);
                const found = root.querySelectorAll('input, textarea, select');
                for (let i = 0; i < found.length; i++) {
                    if (found[i].name === name) { el = found[i]; break; }
                }
            }
            if (!el) return;
            if (entry.t === 'cb') {
                el.checked = !!entry.v;
            } else if (entry.t === 'rb') {
                el.checked = true;
            } else {
                if (el.tagName === 'SELECT') {
                    const hasOpt = Array.from(el.options).some((o) => o.value === entry.v);
                    if (!hasOpt) return;
                }
                el.value = entry.v;
            }
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
            restored++;
        });
        return restored;
    }

    function showDraftBanner(draft, onRestore, onDiscard) {
        if (!document.body || document.getElementById('pb-draft-toast')) return;
        const fecha = new Date(draft.ts);
        const horaTxt = fecha.toLocaleString('es-HN', {
            day: '2-digit',
            month: '2-digit',
            hour: '2-digit',
            minute: '2-digit'
        });
        const box = document.createElement('div');
        box.id = 'pb-draft-toast';
        box.setAttribute('role', 'dialog');
        box.setAttribute('aria-label', 'Borrador guardado');
        box.style.cssText = [
            'position:fixed', 'right:16px', 'bottom:16px', 'z-index:99990',
            'max-width:340px', 'background:#1e293b', 'color:#f8fafc',
            'padding:14px 16px', 'border-radius:12px',
            'box-shadow:0 12px 30px rgba(15,23,42,0.32)',
            'border:1px solid rgba(255,255,255,0.12)',
            'font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif',
            'font-size:13.5px', 'line-height:1.4'
        ].join(';');

        const title = document.createElement('div');
        title.style.cssText = 'font-weight:700;margin-bottom:4px;color:#fff;';
        title.textContent = 'Borrador guardado encontrado';

        const desc = document.createElement('div');
        desc.style.cssText = 'color:#cbd5e1;font-size:12.5px;margin-bottom:10px;';
        desc.textContent = 'Última edición: ' + horaTxt + '. ¿Deseas recuperar tus datos?';

        const actions = document.createElement('div');
        actions.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;';

        const btnDiscard = document.createElement('button');
        btnDiscard.type = 'button';
        btnDiscard.textContent = 'Descartar';
        btnDiscard.style.cssText = 'background:transparent;color:#cbd5e1;border:1px solid rgba(255,255,255,0.22);padding:6px 11px;border-radius:8px;cursor:pointer;font-size:12.5px;';
        btnDiscard.addEventListener('click', () => {
            box.remove();
            onDiscard();
        });

        const btnRestore = document.createElement('button');
        btnRestore.type = 'button';
        btnRestore.textContent = 'Recuperar';
        btnRestore.style.cssText = 'background:#2C73D2;color:#fff;border:none;padding:6px 13px;border-radius:8px;cursor:pointer;font-weight:600;font-size:12.5px;';
        btnRestore.addEventListener('click', () => {
            box.remove();
            onRestore();
        });

        actions.appendChild(btnDiscard);
        actions.appendChild(btnRestore);
        box.appendChild(title);
        box.appendChild(desc);
        box.appendChild(actions);
        document.body.appendChild(box);
    }

    function attachDraft(options) {
        const opts = options || {};
        const key = opts.key || (global.location ? global.location.pathname : 'form');
        const maxAgeHours = typeof opts.maxAgeHours === 'number' ? opts.maxAgeHours : 48;
        const excludeSelector = opts.excludeSelector || '';
        const storageKey = draftStorageKey(key);

        const init = () => {
            const root = opts.rootSelector ? document.querySelector(opts.rootSelector) : document.body;
            if (!root) return;

            let userModified = false;
            let saveTimer = null;

            const scheduleSave = () => {
                userModified = true;
                if (saveTimer) clearTimeout(saveTimer);
                saveTimer = setTimeout(() => {
                    const { fields, meaningful } = collectDraftFields(root, excludeSelector);
                    if (!meaningful) return;
                    const payload = JSON.stringify({ ts: Date.now(), fields });
                    if (payload.length > 220000) return;
                    try {
                        global.localStorage.setItem(storageKey, payload);
                    } catch {}
                }, 800);
            };

            root.addEventListener('input', (e) => {
                if (isDraftableField(e.target, excludeSelector)) scheduleSave();
            });
            root.addEventListener('change', (e) => {
                if (isDraftableField(e.target, excludeSelector)) scheduleSave();
            });

            const forms = root.tagName === 'FORM' ? [root] : Array.from(root.querySelectorAll('form'));
            forms.forEach((f) => {
                f.addEventListener('reset', () => {
                    if (saveTimer) clearTimeout(saveTimer);
                    clearDraft(key);
                });
            });

            const existing = readDraft(key, maxAgeHours);
            if (existing && Object.keys(existing.fields).length > 0) {
                setTimeout(() => {
                    if (userModified) return;
                    showDraftBanner(
                        existing,
                        () => {
                            restoreDraftFields(root, existing.fields);
                        },
                        () => {
                            clearDraft(key);
                        }
                    );
                }, 600);
            }
        };

        if (typeof document !== 'undefined') {
            if (document.readyState === 'loading') {
                document.addEventListener('DOMContentLoaded', init);
            } else {
                init();
            }
        }

        return {
            clear: () => clearDraft(key),
            has: () => !!readDraft(key, maxAgeHours)
        };
    }

    // =========================================================================
    // 7. VISOR DE FOTOS PANTALLA COMPLETA COMPARTIDO (PibrisaUI)
    //    Idéntico al visor de Gestión de Empleados: zoom, giro, galería,
    //    miniaturas, rueda de mouse, doble clic y atajos de teclado.
    // =========================================================================
    function safeImageUrl(value) {
        if (!value) return '';
        const str = String(value).trim();
        if (!str || str === '(local)') return '';
        if (/^(https?:|blob:|data:image\/(png|jpe?g|gif|webp|bmp);base64,|\.?\.?\/)/i.test(str)) {
            return str;
        }
        return '';
    }

    function normalizeImageUrl(url) {
        if (!url) return '';
        const u = String(url).trim();
        if (!u || u === '(local)') return '';
        let m = u.match(/^https?:\/\/drive\.google\.com\/thumbnail\?[^#]*?\bid=([\w-]+)/i);
        if (m) return 'https://drive.google.com/thumbnail?id=' + m[1] + '&sz=w1000';
        m = u.match(/^https?:\/\/drive\.google\.com\/file\/d\/([\w-]+)/i);
        if (m) return 'https://drive.google.com/thumbnail?id=' + m[1] + '&sz=w1000';
        m = u.match(/^https?:\/\/drive\.google\.com\/open\?[^#]*?\bid=([\w-]+)/i);
        if (m) return 'https://drive.google.com/thumbnail?id=' + m[1] + '&sz=w1000';
        m = u.match(/^https?:\/\/drive\.google\.com\/uc\?[^#]*?\bid=([\w-]+)/i);
        if (m) return 'https://drive.google.com/thumbnail?id=' + m[1] + '&sz=w1000';
        return safeImageUrl(u);
    }

    const VISOR_CSS = `
        .swal2-container:has(.pb-fullscreen-visor-popup) {
            padding: 0 !important;
            z-index: 20050 !important;
            overflow: hidden !important;
            height: 100vh !important;
            height: 100dvh !important;
        }
        .pb-fullscreen-visor-popup {
            width: 100vw !important;
            max-width: 100vw !important;
            height: 100vh !important;
            height: 100dvh !important;
            max-height: 100vh !important;
            max-height: 100dvh !important;
            margin: 0 !important;
            padding: 0 !important;
            border-radius: 0 !important;
            background: rgba(10, 12, 18, 0.96) !important;
            box-shadow: none !important;
            display: flex !important;
            flex-direction: column !important;
            overflow: hidden !important;
        }
        .pb-fullscreen-visor-popup .swal2-actions,
        .pb-fullscreen-visor-popup .swal2-title,
        .pb-fullscreen-visor-popup .swal2-header,
        .pb-fullscreen-visor-popup .swal2-footer {
            display: none !important;
        }
        .pb-fullscreen-visor-popup .swal2-html-container {
            margin: 0 !important;
            padding: 0 !important;
            width: 100% !important;
            height: 100% !important;
            flex: 1 1 auto !important;
            min-height: 0 !important;
            max-height: 100vh !important;
            max-height: 100dvh !important;
            overflow: hidden !important;
            display: flex !important;
        }
        .pb-visor-native-overlay {
            position: fixed !important;
            top: 0 !important;
            left: 0 !important;
            right: 0 !important;
            bottom: 0 !important;
            inset: 0 !important;
            width: 100vw !important;
            max-width: 100vw !important;
            height: 100vh !important;
            height: 100dvh !important;
            max-height: 100dvh !important;
            margin: 0 !important;
            padding: 0 !important;
            z-index: 99999 !important;
            background: rgba(10, 12, 18, 0.96) !important;
            display: flex !important;
            flex-direction: column !important;
            overflow: hidden !important;
        }
        .pb-visor-root {
            width: 100%;
            height: 100%;
            min-height: 0;
            overflow: hidden;
            display: flex;
            flex-direction: column;
            padding-bottom: env(safe-area-inset-bottom, 0px);
            box-sizing: border-box;
            color: white;
            user-select: none;
            -webkit-user-select: none;
            font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
        }
        .pb-visor-topbar {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 12px;
            padding: 12px 18px;
            background: rgba(20, 24, 34, 0.9);
            border-bottom: 1px solid rgba(255, 255, 255, 0.12);
            flex-shrink: 0;
            z-index: 3;
        }
        .pb-visor-title-wrap {
            display: flex;
            align-items: center;
            gap: 10px;
            min-width: 0;
            flex: 1;
        }
        .pb-visor-title {
            font-size: 0.95rem;
            font-weight: 600;
            color: #f1f5f9;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
            display: inline-flex;
            align-items: center;
            gap: 8px;
        }
        .pb-visor-counter {
            background: rgba(52, 152, 219, 0.25);
            border: 1px solid rgba(52, 152, 219, 0.55);
            color: #93c5fd;
            font-size: 0.78rem;
            font-weight: 700;
            padding: 3px 10px;
            border-radius: 20px;
            white-space: nowrap;
        }
        .pb-visor-controls {
            display: flex;
            align-items: center;
            gap: 6px;
            flex-shrink: 0;
        }
        .pb-visor-divider {
            width: 1px;
            height: 22px;
            background: rgba(255, 255, 255, 0.18);
            margin: 0 2px;
        }
        .pb-visor-btn {
            background: rgba(255, 255, 255, 0.1);
            border: 1px solid rgba(255, 255, 255, 0.18);
            color: #ffffff;
            height: 36px;
            min-width: 36px;
            padding: 0 10px;
            border-radius: 8px;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            cursor: pointer;
            font-size: 0.9rem;
            transition: all 0.2s ease;
        }
        .pb-visor-btn:hover:not(:disabled) {
            background: rgba(255, 255, 255, 0.22);
            transform: translateY(-1px);
        }
        .pb-visor-btn:disabled {
            opacity: 0.35;
            cursor: not-allowed;
        }
        .pb-visor-zoom-label {
            min-width: 56px;
            font-weight: 700;
            font-size: 0.82rem;
        }
        .pb-visor-btn-close {
            background: rgba(231, 76, 60, 0.25);
            border-color: rgba(231, 76, 60, 0.55);
            margin-left: 4px;
        }
        .pb-visor-btn-danger {
            background: rgba(231, 76, 60, 0.16);
            border-color: rgba(231, 76, 60, 0.42);
            color: #fecaca;
        }
        .pb-visor-btn-danger:hover:not(:disabled) {
            background: rgba(231, 76, 60, 0.72) !important;
            color: #ffffff;
        }
        .pb-visor-btn-close:hover {
            background: rgba(231, 76, 60, 0.8) !important;
        }
        .pb-visor-stage {
            position: relative;
            flex: 1;
            min-height: 0;
            width: 100%;
            display: flex;
            align-items: stretch;
            justify-content: center;
            overflow: hidden;
        }
        .pb-visor-scroll {
            flex: 1;
            min-width: 0;
            min-height: 0;
            width: 100%;
            height: 100%;
            overflow: hidden;
            display: flex;
            align-items: center;
            justify-content: center;
            padding: 16px 64px;
            box-sizing: border-box;
            -webkit-overflow-scrolling: touch;
        }
        .pb-visor-scroll.is-zoomed {
            overflow: auto;
            align-items: safe center;
            justify-content: safe center;
        }
        .pb-visor-scroll > img {
            margin: auto;
            display: block;
            border-radius: 8px;
            box-shadow: 0 15px 50px rgba(0, 0, 0, 0.65);
            cursor: zoom-in;
        }
        .pb-visor-scroll:not(.is-zoomed) > img {
            max-width: 100%;
            max-height: 100%;
            width: auto;
            height: auto;
            object-fit: contain;
        }
        .pb-visor-rot-box img {
            display: block;
            border-radius: 8px;
            box-shadow: 0 15px 50px rgba(0, 0, 0, 0.65);
            cursor: zoom-in;
        }
        .pb-visor-scroll.is-zoomed img {
            cursor: zoom-out;
        }
        .pb-visor-nav {
            position: absolute;
            top: 50%;
            transform: translateY(-50%);
            z-index: 4;
            width: 48px;
            height: 48px;
            border-radius: 50%;
            background: rgba(15, 23, 42, 0.72);
            border: 1px solid rgba(255, 255, 255, 0.25);
            color: white;
            font-size: 1.2rem;
            display: flex;
            align-items: center;
            justify-content: center;
            cursor: pointer;
            backdrop-filter: blur(8px);
            transition: all 0.2s ease;
        }
        .pb-visor-nav:hover {
            background: rgba(52, 152, 219, 0.85);
            transform: translateY(-50%) scale(1.08);
        }
        .pb-visor-prev { left: 14px; }
        .pb-visor-next { right: 14px; }
        .pb-visor-thumbs {
            display: flex;
            align-items: center;
            justify-content: center;
            gap: 8px;
            padding: 10px 16px calc(10px + env(safe-area-inset-bottom, 0px));
            background: rgba(20, 24, 34, 0.92);
            border-top: 1px solid rgba(255, 255, 255, 0.12);
            overflow-x: auto;
            flex-shrink: 0;
        }
        .pb-visor-thumb {
            width: 52px;
            height: 52px;
            padding: 0;
            border: 2px solid transparent;
            border-radius: 8px;
            overflow: hidden;
            background: #111827;
            cursor: pointer;
            opacity: 0.55;
            flex-shrink: 0;
            transition: all 0.2s ease;
        }
        .pb-visor-thumb:hover { opacity: 0.9; }
        .pb-visor-thumb.active {
            border-color: #3498db;
            opacity: 1;
            transform: scale(1.06);
            box-shadow: 0 0 12px rgba(52, 152, 219, 0.5);
        }
        .pb-visor-thumb img {
            width: 100%;
            height: 100%;
            object-fit: cover;
            display: block;
        }
        .pb-visor-error {
            margin: auto;
            padding: 40px;
            color: #cbd5e1;
            text-align: center;
        }
        .pb-visor-error i {
            font-size: 48px;
            display: block;
            margin-bottom: 10px;
            opacity: 0.7;
        }
        @media (max-width: 576px) {
            .pb-visor-topbar { padding: 10px 10px; gap: 6px; }
            .pb-visor-title { font-size: 0.8rem; }
            .pb-visor-controls { gap: 4px; }
            .pb-visor-divider { display: none; }
            .pb-visor-btn { height: 32px; min-width: 30px; padding: 0 6px; font-size: 0.78rem; }
            .pb-visor-zoom-label { min-width: 44px; font-size: 0.72rem; }
            .pb-visor-scroll { padding: 12px 46px; }
            .pb-visor-nav { width: 38px; height: 38px; font-size: 1rem; }
            .pb-visor-prev { left: 6px; }
            .pb-visor-next { right: 6px; }
            .pb-visor-thumb { width: 44px; height: 44px; }
        }
    `;

    function ensureStyleInDoc(targetDoc, id, cssText) {
        if (!targetDoc || !targetDoc.head) return null;
        let el = targetDoc.getElementById(id);
        if (!el) {
            el = targetDoc.createElement('style');
            el.id = id;
            el.textContent = cssText;
            targetDoc.head.appendChild(el);
        }
        return el;
    }

    function openPhotoViewer(listaFotos, indiceInicial, titulo, options) {
        if (typeof document === 'undefined') return false;
        const opts = options || {};
        const rawList = Array.isArray(listaFotos) ? listaFotos : (listaFotos ? [listaFotos] : []);
        const shouldNormalize = opts.normalize !== false;
        const fotos = rawList
            .map((f) => (shouldNormalize ? normalizeImageUrl(f) : safeImageUrl(f)))
            .filter(Boolean);
        if (fotos.length === 0) return false;

        const tituloFinal = (titulo !== undefined && titulo !== null && String(titulo).trim() !== '')
            ? String(titulo).trim()
            : 'Vista Previa de Foto';
        const iconClass = (opts.icon && /^[a-z0-9\s_-]+$/i.test(String(opts.icon)))
            ? String(opts.icon)
            : 'fas fa-image';
        const extraButtons = Array.isArray(opts.extraButtons)
            ? opts.extraButtons.filter((b) => b && typeof b.onClick === 'function')
            : [];
        const titulosPorIndice = Array.isArray(opts.titles) ? opts.titles : null;

        let indiceActual = Math.max(0, Math.min(Number(indiceInicial) || 0, fotos.length - 1));
        let zoomActual = 1;
        let rotacionActual = 0;
        let visorAbierto = true;
        const ZOOM_MIN = 0.5;
        const ZOOM_MAX = 4;
        const ZOOM_STEP = 0.25;
        const tieneVarias = fotos.length > 1;
        const dimensionesCache = {};
        const errorCache = {};

        if (global.parent && global.parent !== global && !opts._fromChildMessage) {
            try {
                // Comprobar acceso al padre; si es cross-origin (file://) lanza SecurityError
                void global.parent.__pbEsPaginaPrincipal;
            } catch (e) {
                if (extraButtons.length === 0) {
                    try {
                        global.parent.postMessage({
                            tipo: 'PB_OPEN_PHOTO_VIEWER',
                            fotos,
                            indice: indiceActual,
                            titulo: tituloFinal,
                            opts: {
                                icon: iconClass,
                                normalize: false,
                                useNativeOverlay: true,
                                titles: titulosPorIndice || undefined
                            }
                        }, '*');
                        return true;
                    } catch (e2) {}
                }
            }
        }

        function resolverHostVisor() {
            try {
                if (global.parent && global.parent !== global && global.parent.__pbEsPaginaPrincipal && global.parent.document && global.parent.document.body) {
                    return global.parent;
                }
            } catch {}
            return global;
        }

        function obtenerViewportVisor(targetWin) {
            try {
                if (targetWin && targetWin.innerWidth && targetWin.innerHeight) {
                    return { w: targetWin.innerWidth, h: targetWin.innerHeight };
                }
            } catch {}
            try {
                if (global.top && global.top.innerWidth && global.top.innerHeight) {
                    return { w: global.top.innerWidth, h: global.top.innerHeight };
                }
            } catch {}
            const maxH = (global.screen && global.screen.availHeight) ? global.screen.availHeight - 110 : 800;
            const maxW = (global.screen && global.screen.availWidth) ? global.screen.availWidth : 1200;
            return {
                w: Math.min(global.innerWidth || maxW, maxW),
                h: Math.min(global.innerHeight || maxH, maxH)
            };
        }

        function medirAreaDisponible(targetWin, stageEl) {
            const vp = obtenerViewportVisor(targetWin);
            const isMob = vp.w < 576;
            const overheadH = tieneVarias ? (isMob ? 168 : 190) : (isMob ? 100 : 120);
            const overheadW = isMob ? 100 : 144;
            if (stageEl && stageEl.clientWidth > 0 && stageEl.clientHeight > 0) {
                try {
                    const cs = (targetWin && targetWin.getComputedStyle) ? targetWin.getComputedStyle(stageEl) : null;
                    const padX = cs ? ((parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0)) : (isMob ? 92 : 128);
                    const padY = cs ? ((parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0)) : 32;
                    return {
                        availW: Math.max(120, Math.floor(stageEl.clientWidth - padX - 2)),
                        availH: Math.max(120, Math.floor(stageEl.clientHeight - padY - 2)),
                        overheadH,
                        overheadW
                    };
                } catch {}
            }
            return {
                availW: Math.max(180, vp.w - overheadW),
                availH: Math.max(180, vp.h - overheadH),
                overheadH,
                overheadW
            };
        }

        function generarContenidoVisor(targetWin, stageEl) {
            const urlActual = fotos[indiceActual];
            const zoomPct = Math.round(zoomActual * 100);
            const dims = dimensionesCache[urlActual];
            const esRot90 = (rotacionActual % 180) !== 0;
            const area = medirAreaDisponible(targetWin, stageEl);

            let imagenHtml = '';
            if (errorCache[urlActual]) {
                imagenHtml = `<div class="pb-visor-error"><i class="fas fa-image"></i><p>No se pudo cargar la imagen</p></div>`;
            } else if (zoomActual === 1 && !esRot90) {
                imagenHtml = `
                    <img id="pb-visor-img"
                         src="${escapeHtml(urlActual)}"
                         alt="${escapeHtml(tituloFinal)}"
                         style="max-width: 100%; max-height: 100%; width: auto; height: auto; object-fit: contain; transform: rotate(${rotacionActual}deg);">`;
            } else if (dims && dims.w > 0 && dims.h > 0) {
                const visNatW = esRot90 ? dims.h : dims.w;
                const visNatH = esRot90 ? dims.w : dims.h;
                const scaleFit = Math.min(area.availW / visNatW, area.availH / visNatH);
                const visW = Math.max(40, Math.floor(visNatW * scaleFit * zoomActual));
                const visH = Math.max(40, Math.floor(visNatH * scaleFit * zoomActual));
                const imgW = esRot90 ? visH : visW;
                const imgH = esRot90 ? visW : visH;

                imagenHtml = `
                    <div class="pb-visor-rot-box" style="width: ${visW}px; height: ${visH}px; margin: auto; position: relative; flex-shrink: 0;">
                        <img id="pb-visor-img"
                             src="${escapeHtml(urlActual)}"
                             alt="${escapeHtml(tituloFinal)}"
                             style="width: ${imgW}px; height: ${imgH}px; position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%) rotate(${rotacionActual}deg); max-width: none; max-height: none;">
                    </div>`;
            } else {
                let imgStyle = '';
                if (zoomActual === 1) {
                    imgStyle = esRot90
                        ? `max-width: ${area.availH}px; max-height: ${area.availW}px; width: auto; height: auto; transform: rotate(${rotacionActual}deg);`
                        : `max-width: 100%; max-height: 100%; width: auto; height: auto; object-fit: contain; transform: rotate(${rotacionActual}deg);`;
                } else {
                    imgStyle = esRot90
                        ? `max-width: none; max-height: none; width: ${Math.floor(area.availH * zoomActual)}px; height: auto; transform: rotate(${rotacionActual}deg);`
                        : `max-width: none; max-height: none; height: ${Math.floor(area.availH * zoomActual)}px; width: auto; transform: rotate(${rotacionActual}deg);`;
                }
                imagenHtml = `
                    <img id="pb-visor-img"
                         src="${escapeHtml(urlActual)}"
                         alt="${escapeHtml(tituloFinal)}"
                         style="${imgStyle}">`;
            }

            const thumbsHtml = tieneVarias
                ? `<div class="pb-visor-thumbs">
                       ${fotos.map((f, i) => `
                           <button type="button" class="pb-visor-thumb ${i === indiceActual ? 'active' : ''}" data-idx="${i}" title="Foto ${i + 1}">
                               <img src="${escapeHtml(f)}" alt="Miniatura ${i + 1}" loading="lazy" decoding="async">
                           </button>`).join('')}
                   </div>`
                : '';

            const tituloActual = (titulosPorIndice && titulosPorIndice[indiceActual])
                ? String(titulosPorIndice[indiceActual])
                : tituloFinal;
            const extraButtonsHtml = extraButtons.length > 0
                ? `<span class="pb-visor-divider"></span>${extraButtons.map((b, i) => {
                    const bIcon = (b.icon && /^[a-z0-9\s_-]+$/i.test(String(b.icon))) ? String(b.icon) : 'fas fa-circle';
                    const bTitle = b.title ? String(b.title) : '';
                    const bCls = b.danger ? 'pb-visor-btn pb-visor-btn-danger' : 'pb-visor-btn';
                    return `<button type="button" class="${bCls}" data-extra-btn="${i}" title="${escapeHtml(bTitle)}"><i class="${escapeHtml(bIcon)}"></i></button>`;
                }).join('')}`
                : '';

            return `
                <div class="pb-visor-topbar">
                    <div class="pb-visor-title-wrap">
                        <span class="pb-visor-title"><i class="${escapeHtml(iconClass)}"></i><span>${escapeHtml(tituloActual)}</span></span>
                        ${tieneVarias ? `<span class="pb-visor-counter">${indiceActual + 1} / ${fotos.length}</span>` : ''}
                    </div>
                    <div class="pb-visor-controls">
                        <button type="button" id="pb-visor-rot-left" class="pb-visor-btn" title="Girar a la izquierda">
                            <i class="fas fa-undo"></i>
                        </button>
                        <button type="button" id="pb-visor-rot-right" class="pb-visor-btn" title="Girar a la derecha (R)">
                            <i class="fas fa-redo"></i>
                        </button>
                        <span class="pb-visor-divider"></span>
                        <button type="button" id="pb-visor-zoom-out" class="pb-visor-btn" ${zoomActual <= ZOOM_MIN ? 'disabled' : ''} title="Alejar (-)">
                            <i class="fas fa-search-minus"></i>
                        </button>
                        <button type="button" id="pb-visor-zoom-reset" class="pb-visor-btn pb-visor-zoom-label" title="Restablecer zoom (100%)">
                            ${zoomPct}%
                        </button>
                        <button type="button" id="pb-visor-zoom-in" class="pb-visor-btn" ${zoomActual >= ZOOM_MAX ? 'disabled' : ''} title="Acercar (+)">
                            <i class="fas fa-search-plus"></i>
                        </button>
                        ${extraButtonsHtml}
                        <button type="button" id="pb-visor-close" class="pb-visor-btn pb-visor-btn-close" title="Cerrar (Esc)">
                            <i class="fas fa-times"></i>
                        </button>
                    </div>
                </div>

                <div class="pb-visor-stage">
                    ${tieneVarias ? `
                        <button type="button" id="pb-visor-prev" class="pb-visor-nav pb-visor-prev" title="Anterior">
                            <i class="fas fa-chevron-left"></i>
                        </button>` : ''}

                    <div class="pb-visor-scroll ${zoomActual > 1 ? 'is-zoomed' : ''}">
                        ${imagenHtml}
                    </div>

                    ${tieneVarias ? `
                        <button type="button" id="pb-visor-next" class="pb-visor-nav pb-visor-next" title="Siguiente">
                            <i class="fas fa-chevron-right"></i>
                        </button>` : ''}
                </div>

                ${thumbsHtml}
            `;
        }

        function bindVisorLifecycle(containerEl, closeFn) {
            const targetDoc = (containerEl && containerEl.ownerDocument) || document;
            const targetWin = targetDoc.defaultView || global;
            ensureStyleInDoc(targetDoc, 'pb-shared-visor-style', VISOR_CSS);
            if (targetDoc !== document) {
                ensureStyleInDoc(document, 'pb-shared-visor-style', VISOR_CSS);
            }

            const bindImgError = () => {
                const img = containerEl.querySelector('#pb-visor-img');
                if (img) {
                    img.addEventListener('error', () => {
                        const url = fotos[indiceActual];
                        errorCache[url] = true;
                        refrescarVisor();
                    }, { once: true });
                }
                containerEl.querySelectorAll('.pb-visor-thumb img').forEach((tImg) => {
                    tImg.addEventListener('error', () => {
                        tImg.style.opacity = '0.3';
                    }, { once: true });
                });
            };

            const refrescarVisor = () => {
                if (!visorAbierto) return;
                const root = containerEl.querySelector('#pb-visor-root');
                const stageEl = containerEl.querySelector('.pb-visor-scroll');
                if (root) {
                    root.innerHTML = generarContenidoVisor(targetWin, stageEl);
                    bindImgError();
                }
            };

            const precargarDimensiones = (url) => {
                if (!url || dimensionesCache[url] || errorCache[url]) return;
                const probe = new Image();
                probe.onload = () => {
                    if (probe.naturalWidth > 0 && probe.naturalHeight > 0) {
                        dimensionesCache[url] = { w: probe.naturalWidth, h: probe.naturalHeight };
                        if (visorAbierto && fotos[indiceActual] === url) {
                            refrescarVisor();
                        }
                    }
                };
                probe.onerror = () => {
                    errorCache[url] = true;
                    if (visorAbierto && fotos[indiceActual] === url) {
                        refrescarVisor();
                    }
                };
                probe.src = url;
            };

            const cambiarFoto = (delta) => {
                if (!tieneVarias) return;
                indiceActual = (indiceActual + delta + fotos.length) % fotos.length;
                zoomActual = 1;
                rotacionActual = 0;
                precargarDimensiones(fotos[indiceActual]);
                refrescarVisor();
            };

            const cambiarZoom = (nuevoZoom) => {
                const ajustado = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, Math.round(nuevoZoom * 100) / 100));
                if (ajustado !== zoomActual) {
                    zoomActual = ajustado;
                    refrescarVisor();
                }
            };

            const girarFoto = (grados) => {
                rotacionActual = (rotacionActual + grados + 360) % 360;
                refrescarVisor();
            };

            bindImgError();
            precargarDimensiones(fotos[indiceActual]);

            containerEl.addEventListener('click', (ev) => {
                const btn = ev.target && ev.target.closest ? ev.target.closest('button') : null;
                if (!btn) return;
                if (btn.id === 'pb-visor-close') {
                    closeFn();
                } else if (btn.id === 'pb-visor-rot-left') {
                    girarFoto(-90);
                } else if (btn.id === 'pb-visor-rot-right') {
                    girarFoto(90);
                } else if (btn.id === 'pb-visor-zoom-in') {
                    cambiarZoom(zoomActual + ZOOM_STEP);
                } else if (btn.id === 'pb-visor-zoom-out') {
                    cambiarZoom(zoomActual - ZOOM_STEP);
                } else if (btn.id === 'pb-visor-zoom-reset') {
                    cambiarZoom(1);
                } else if (btn.id === 'pb-visor-prev') {
                    cambiarFoto(-1);
                } else if (btn.id === 'pb-visor-next') {
                    cambiarFoto(1);
                } else if (btn.hasAttribute('data-extra-btn')) {
                    const bIdx = parseInt(btn.getAttribute('data-extra-btn'), 10);
                    const bDef = extraButtons[bIdx];
                    if (bDef && typeof bDef.onClick === 'function') {
                        bDef.onClick({ index: indiceActual, url: fotos[indiceActual], button: btn, close: closeFn });
                    }
                } else if (btn.classList.contains('pb-visor-thumb')) {
                    const idx = parseInt(btn.getAttribute('data-idx'), 10);
                    if (!isNaN(idx) && idx >= 0 && idx < fotos.length) {
                        indiceActual = idx;
                        zoomActual = 1;
                        rotacionActual = 0;
                        precargarDimensiones(fotos[indiceActual]);
                        refrescarVisor();
                    }
                }
            });

            containerEl.addEventListener('dblclick', (ev) => {
                if (ev.target && ev.target.id === 'pb-visor-img') {
                    cambiarZoom(zoomActual > 1 ? 1 : 2);
                }
            });

            containerEl.addEventListener('wheel', (ev) => {
                if (ev.target && (ev.target.id === 'pb-visor-img' || (ev.target.closest && ev.target.closest('.pb-visor-scroll')))) {
                    ev.preventDefault();
                    const delta = ev.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP;
                    cambiarZoom(zoomActual + delta);
                }
            }, { passive: false });

            const keyHandler = (ev) => {
                if (!visorAbierto) return;
                if (ev.key === 'ArrowLeft') {
                    ev.preventDefault();
                    cambiarFoto(-1);
                } else if (ev.key === 'ArrowRight') {
                    ev.preventDefault();
                    cambiarFoto(1);
                } else if (ev.key === '+' || ev.key === '=') {
                    cambiarZoom(zoomActual + ZOOM_STEP);
                } else if (ev.key === '-' || ev.key === '_') {
                    cambiarZoom(zoomActual - ZOOM_STEP);
                } else if (ev.key === '0') {
                    cambiarZoom(1);
                } else if (ev.key === 'r' || ev.key === 'R') {
                    girarFoto(90);
                } else if (ev.key === 'Escape') {
                    ev.preventDefault();
                    ev.stopPropagation();
                    closeFn();
                }
            };

            const resizeHandler = () => {
                if (visorAbierto) refrescarVisor();
            };

            targetDoc.addEventListener('keydown', keyHandler, true);
            if (targetDoc !== document) document.addEventListener('keydown', keyHandler, true);
            targetWin.addEventListener('resize', resizeHandler);

            return function cleanup() {
                visorAbierto = false;
                targetDoc.removeEventListener('keydown', keyHandler, true);
                if (targetDoc !== document) document.removeEventListener('keydown', keyHandler, true);
                targetWin.removeEventListener('resize', resizeHandler);
                if (typeof opts.onClose === 'function') {
                    try { opts.onClose(); } catch {}
                }
            };
        }

        const hostWin = resolverHostVisor();
        if (hostWin && hostWin !== global && hostWin.PibrisaUI && typeof hostWin.PibrisaUI.openPhotoViewer === 'function') {
            return hostWin.PibrisaUI.openPhotoViewer(
                fotos,
                indiceActual,
                tituloFinal,
                Object.assign({}, opts, { normalize: false })
            );
        }
        const hostDoc = (hostWin && hostWin.document) ? hostWin.document : document;

        // Usar SweetAlert2 cuando está disponible (mantiene el puente iframe -> ventana padre en RRHH)
        if (!opts.useNativeOverlay && typeof global.Swal !== 'undefined' && typeof global.Swal.fire === 'function') {
            ensureStyleInDoc(document, 'pb-shared-visor-style', VISOR_CSS);
            if (hostDoc !== document) ensureStyleInDoc(hostDoc, 'pb-shared-visor-style', VISOR_CSS);
            let cleanupFn = null;
            global.Swal.fire({
                title: null,
                html: `<div id="pb-visor-root" class="pb-visor-root">${generarContenidoVisor(hostWin)}</div>`,
                width: '100%',
                showCloseButton: false,
                showConfirmButton: false,
                allowOutsideClick: false,
                allowEscapeKey: true,
                background: 'rgba(10, 12, 18, 0.96)',
                backdrop: 'rgba(0, 0, 0, 0.92)',
                customClass: {
                    popup: 'pb-fullscreen-visor-popup'
                },
                didOpen: (popupArg) => {
                    const popup = popupArg || (global.Swal.getPopup && global.Swal.getPopup());
                    if (popup) {
                        cleanupFn = bindVisorLifecycle(popup, () => global.Swal.close());
                    }
                },
                willClose: () => {
                    if (cleanupFn) {
                        const fn = cleanupFn;
                        cleanupFn = null;
                        fn();
                    } else {
                        visorAbierto = false;
                    }
                }
            });
            return true;
        }

        // Overlay nativo: cuando se invoca desde una subpágina en iframe de Gestión de Empleados,
        // se monta en la ventana padre para cubrir toda la pantalla sobre cualquier modal abierto.
        ensureStyleInDoc(hostDoc, 'pb-shared-visor-style', VISOR_CSS);
        if (hostDoc !== document) ensureStyleInDoc(document, 'pb-shared-visor-style', VISOR_CSS);
        const existing = hostDoc.getElementById('pb-visor-native-overlay');
        if (existing) existing.remove();
        const overlay = hostDoc.createElement('div');
        overlay.id = 'pb-visor-native-overlay';
        overlay.className = 'pb-visor-native-overlay';
        overlay.setAttribute('role', 'dialog');
        overlay.setAttribute('aria-modal', 'true');
        overlay.innerHTML = `<div id="pb-visor-root" class="pb-visor-root">${generarContenidoVisor(hostWin)}</div>`;
        const prevOverflow = hostDoc.body.style.overflow;
        hostDoc.body.style.overflow = 'hidden';
        hostDoc.body.appendChild(overlay);
        let cleanupFn = null;
        const closeNative = () => {
            if (cleanupFn) {
                const fn = cleanupFn;
                cleanupFn = null;
                fn();
            }
            overlay.remove();
            hostDoc.body.style.overflow = prevOverflow;
        };
        cleanupFn = bindVisorLifecycle(overlay, closeNative);
        return true;
    }

    // =========================================================================
    // 8. COMPONENTE DE FIRMA UNIFICADO (PibrisaSignature)
    //    Idéntico al campo "Firma del Colaborador" de Registro de Participación:
    //    tarjeta con encabezado, pill de estado, sugerencia, lienzo blanco y
    //    botones Borrador / Deshacer / Rehacer / Limpiar.
    // =========================================================================
    const SIGNATURE_CSS = `
        .pb-firma-card {
            background-color: #ffffff;
            border: 1.5px solid #dce1e6;
            border-radius: 10px;
            padding: 18px 20px;
            margin-bottom: 18px;
            box-shadow: 0 2px 6px rgba(0, 0, 0, 0.03);
            transition: all 0.25s ease;
            text-align: left;
            width: 100%;
            box-sizing: border-box;
        }
        .pb-firma-card.valid-card {
            border-color: #2ecc71;
            background-color: #fcfffd;
        }
        .pb-firma-card.invalid-card {
            border-color: #e74c3c;
            background-color: #fffafa;
        }
        .pb-firma-card.pb-firma-disabled {
            opacity: 0.65;
        }
        .pb-firma-header {
            display: flex;
            justify-content: space-between;
            align-items: center;
            margin-bottom: 10px;
            gap: 10px;
            flex-wrap: wrap;
        }
        .pb-firma-title {
            font-size: 1.05rem;
            font-weight: 700;
            color: #2c3e50;
            display: inline-flex;
            align-items: center;
            gap: 8px;
        }
        .pb-firma-title i {
            color: #3498db;
        }
        .pb-firma-required {
            color: #e74c3c;
            margin-left: 2px;
        }
        .pb-firma-pill {
            font-size: 0.75rem;
            font-weight: 700;
            padding: 4px 10px;
            border-radius: 99px;
            white-space: nowrap;
            flex-shrink: 0;
            background-color: #eef1f5;
            color: #6c757d;
            transition: all 0.25s ease;
        }
        .pb-firma-pill.valid {
            background-color: #e6f9ed;
            color: #27ae60;
        }
        .pb-firma-pill.invalid {
            background-color: #fdecea;
            color: #e74c3c;
        }
        .pb-firma-hint {
            font-size: 0.85rem;
            color: #6c757d;
            margin-bottom: 10px;
            display: block;
            line-height: 1.4;
        }
        .pb-firma-container {
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            padding: 12px;
            border: 1.5px dashed #dce1e6;
            border-radius: 10px;
            background-color: #fafbfc;
            min-height: 200px;
            width: 100%;
            box-sizing: border-box;
        }
        .pb-firma-canvas {
            width: 100% !important;
            height: 200px !important;
            max-width: 100% !important;
            background: #ffffff !important;
            border: 2px solid #dce1e6 !important;
            border-radius: 6px !important;
            touch-action: none !important;
            -ms-touch-action: none !important;
            display: block;
            cursor: crosshair;
            box-sizing: border-box;
        }
        .pb-firma-canvas.signed {
            border-color: #2ecc71 !important;
        }
        .pb-firma-tools {
            display: flex;
            gap: 10px;
            align-items: center;
            margin-top: 10px;
            flex-wrap: wrap;
        }
        .pb-firma-tool-btn {
            background: #f8f9fa;
            border: 1px solid #ccc;
            border-radius: 6px;
            padding: 8px 14px;
            cursor: pointer;
            font-size: 16px;
            color: #333;
            transition: all 0.25s ease;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            line-height: 1;
            min-height: 36px;
            min-width: 44px;
        }
        .pb-firma-tool-btn.active {
            background: #3498db;
            color: #fff;
            border-color: #3498db;
        }
        .pb-firma-tool-btn:hover:not(:disabled) {
            background: #e2e6ea;
        }
        .pb-firma-tool-btn.active:hover:not(:disabled) {
            background: #2980b9;
        }
        .pb-firma-tool-btn:disabled {
            opacity: 0.5;
            cursor: not-allowed;
        }
        @media (max-width: 576px) {
            .pb-firma-card { padding: 14px 14px; }
            .pb-firma-title { font-size: 0.98rem; }
            .pb-firma-container { padding: 8px; min-height: 180px; }
            .pb-firma-canvas { height: 180px !important; }
        }
    `;

    const _signatureRegistry = new Map();

    function isSignatureCanvasBlank(canvasEl, threshold) {
        if (!canvasEl || !canvasEl.width || !canvasEl.height) return true;
        try {
            const ctx = canvasEl.getContext('2d', { willReadFrequently: true });
            if (!ctx) return true;
            const imageData = ctx.getImageData(0, 0, canvasEl.width, canvasEl.height);
            const data = imageData.data;
            const limit = typeof threshold === 'number' ? threshold : 40;
            let nonWhite = 0;
            for (let i = 0; i < data.length; i += 4) {
                const a = data[i + 3];
                if (a > 10 && (data[i] < 245 || data[i + 1] < 245 || data[i + 2] < 245)) {
                    nonWhite++;
                    if (nonWhite > limit) return false;
                }
            }
            return true;
        } catch {
            return true;
        }
    }

    function createSignaturePad(canvasOrId, options) {
        if (typeof document === 'undefined') return null;
        const canvas = typeof canvasOrId === 'string'
            ? document.getElementById(canvasOrId)
            : canvasOrId;
        if (!canvas || canvas.tagName !== 'CANVAS') return null;

        // Evitar doble inicialización sobre el mismo canvas
        if (canvas.__pbSignaturePad) {
            canvas.__pbSignaturePad.syncStatus();
            return canvas.__pbSignaturePad;
        }

        ensureStyleInDoc(document, 'pb-shared-signature-style', SIGNATURE_CSS);

        const opts = options || {};
        const title = opts.title || 'Firma del Colaborador';
        const hint = opts.hint !== undefined
            ? opts.hint
            : 'Dibuja tu firma dentro del recuadro blanco usando tu dedo o mouse.';
        const strokeColor = opts.strokeColor || '#000000';
        const lineWidth = typeof opts.lineWidth === 'number' ? opts.lineWidth : 4;
        const eraserWidth = typeof opts.eraserWidth === 'number' ? opts.eraserWidth : 20;
        const maxUndo = typeof opts.maxUndo === 'number' ? opts.maxUndo : 30;
        const blankThreshold = typeof opts.blankThreshold === 'number' ? opts.blankThreshold : 40;
        const cssHeight = typeof opts.height === 'number' ? opts.height : 200;
        const onChange = typeof opts.onChange === 'function' ? opts.onChange : null;

        let card = null;
        let pill = null;
        let container = null;
        let btnEraser = null;
        let btnUndo = null;
        let btnRedo = null;
        let btnClear = null;

        if (opts.autoBuildCard !== false) {
            card = document.createElement('div');
            card.className = 'pb-firma-card' + (opts.cardClass ? ' ' + opts.cardClass : '');
            if (opts.cardId) card.id = opts.cardId;

            const header = document.createElement('div');
            header.className = 'pb-firma-header';

            const titleDiv = document.createElement('div');
            titleDiv.className = 'pb-firma-title';
            titleDiv.innerHTML = `<i class="fas fa-signature"></i><span>${escapeHtml(title)}${opts.required ? '<span class="pb-firma-required">*</span>' : ''}</span>`;

            pill = document.createElement('span');
            pill.className = 'pb-firma-pill';
            if (opts.pillId) pill.id = opts.pillId;
            pill.textContent = 'Pendiente';

            header.appendChild(titleDiv);
            header.appendChild(pill);
            card.appendChild(header);

            if (hint) {
                const hintEl = document.createElement('span');
                hintEl.className = 'pb-firma-hint';
                hintEl.textContent = hint;
                card.appendChild(hintEl);
            }

            container = document.createElement('div');
            container.className = 'pb-firma-container';
            if (opts.containerId) container.id = opts.containerId;

            const tools = document.createElement('div');
            tools.className = 'pb-firma-tools';

            btnEraser = document.createElement('button');
            btnEraser.type = 'button';
            btnEraser.className = 'pb-firma-tool-btn';
            btnEraser.title = 'Borrador';
            btnEraser.setAttribute('aria-label', 'Borrador');
            btnEraser.innerHTML = '<i class="fas fa-eraser"></i>';
            if (opts.eraserButtonId) btnEraser.id = opts.eraserButtonId;

            btnUndo = document.createElement('button');
            btnUndo.type = 'button';
            btnUndo.className = 'pb-firma-tool-btn';
            btnUndo.title = 'Deshacer';
            btnUndo.setAttribute('aria-label', 'Deshacer');
            btnUndo.innerHTML = '<i class="fas fa-undo"></i>';
            btnUndo.style.display = 'none';
            if (opts.undoButtonId) btnUndo.id = opts.undoButtonId;

            btnRedo = document.createElement('button');
            btnRedo.type = 'button';
            btnRedo.className = 'pb-firma-tool-btn';
            btnRedo.title = 'Rehacer';
            btnRedo.setAttribute('aria-label', 'Rehacer');
            btnRedo.innerHTML = '<i class="fas fa-redo"></i>';
            btnRedo.style.display = 'none';
            if (opts.redoButtonId) btnRedo.id = opts.redoButtonId;

            btnClear = document.createElement('button');
            btnClear.type = 'button';
            btnClear.className = 'pb-firma-tool-btn';
            btnClear.title = 'Limpiar';
            btnClear.setAttribute('aria-label', 'Limpiar firma');
            btnClear.innerHTML = '<i class="fas fa-trash-alt"></i>';
            if (opts.clearButtonId) btnClear.id = opts.clearButtonId;

            tools.appendChild(btnEraser);
            tools.appendChild(btnUndo);
            tools.appendChild(btnRedo);
            tools.appendChild(btnClear);

            // Montar reemplazando el canvas en su posición actual (o dentro de mountInto)
            if (opts.mountInto) {
                const mountTarget = typeof opts.mountInto === 'string'
                    ? document.querySelector(opts.mountInto)
                    : opts.mountInto;
                if (mountTarget) {
                    container.appendChild(canvas);
                    card.appendChild(container);
                    card.appendChild(tools);
                    mountTarget.innerHTML = '';
                    mountTarget.appendChild(card);
                }
            } else if (canvas.parentNode) {
                canvas.parentNode.insertBefore(card, canvas);
                container.appendChild(canvas);
                card.appendChild(container);
                card.appendChild(tools);
            }
        } else {
            card = opts.cardEl || canvas.closest('.pb-firma-card, .section-card');
            pill = opts.pillEl || (card && card.querySelector('.pb-firma-pill, .status-pill'));
            container = canvas.parentElement;
            btnEraser = opts.eraserBtn || (opts.eraserButtonId && document.getElementById(opts.eraserButtonId));
            btnUndo = opts.undoBtn || (opts.undoButtonId && document.getElementById(opts.undoButtonId));
            btnRedo = opts.redoBtn || (opts.redoButtonId && document.getElementById(opts.redoButtonId));
            btnClear = opts.clearBtn || (opts.clearButtonId && document.getElementById(opts.clearButtonId));
        }

        canvas.classList.add('pb-firma-canvas');
        if (cssHeight !== 200) {
            canvas.style.setProperty('height', cssHeight + 'px', 'important');
            if (container) container.style.minHeight = cssHeight + 'px';
        }

        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        let isDrawing = false;
        let isErasing = false;
        let disabled = false;
        let lastX = 0;
        let lastY = 0;
        const undoStack = [];
        const redoStack = [];
        let _sizedFromVisible = false;

        function fillWhite() {
            ctx.save();
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.restore();
            ctx.strokeStyle = isErasing ? '#FFFFFF' : strokeColor;
            ctx.lineWidth = isErasing ? eraserWidth : lineWidth;
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
        }

        function updateButtonStates() {
            if (btnUndo) btnUndo.style.display = undoStack.length > 0 ? 'inline-flex' : 'none';
            if (btnRedo) btnRedo.style.display = redoStack.length > 0 ? 'inline-flex' : 'none';
            if (btnEraser) {
                btnEraser.classList.toggle('active', isErasing);
                btnEraser.title = isErasing ? 'Cambiar a lápiz' : 'Borrador';
                btnEraser.innerHTML = isErasing
                    ? '<i class="fas fa-pen"></i>'
                    : '<i class="fas fa-eraser"></i>';
            }
        }

        function resize(preserveContent) {
            const rect = canvas.getBoundingClientRect();
            const targetW = Math.round(rect.width > 40 ? rect.width : (canvas.width > 40 ? canvas.width : 560));
            const targetH = Math.round(rect.height > 40 ? rect.height : cssHeight);
            if (rect.width > 40) _sizedFromVisible = true;
            if (canvas.width === targetW && canvas.height === targetH) return;

            let prevData = null;
            if (preserveContent && canvas.width > 0 && canvas.height > 0 && !isSignatureCanvasBlank(canvas, blankThreshold)) {
                try { prevData = canvas.toDataURL('image/png'); } catch {}
            }
            canvas.width = targetW;
            canvas.height = targetH;
            fillWhite();
            if (prevData) {
                const img = new Image();
                img.onload = () => {
                    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                    syncStatus(true);
                };
                img.src = prevData;
            }
        }

        // Inicialización inicial del lienzo con fondo blanco
        const initRect = canvas.getBoundingClientRect();
        canvas.width = Math.round(initRect.width > 40 ? initRect.width : 560);
        canvas.height = Math.round(initRect.height > 40 ? initRect.height : cssHeight);
        if (initRect.width > 40) _sizedFromVisible = true;
        fillWhite();

        function getCoords(e) {
            const rect = canvas.getBoundingClientRect();
            const rw = rect.width || canvas.width || 1;
            const rh = rect.height || canvas.height || 1;
            const scaleX = canvas.width / rw;
            const scaleY = canvas.height / rh;
            if (e.touches && e.touches.length > 0) {
                return {
                    x: (e.touches[0].clientX - rect.left) * scaleX,
                    y: (e.touches[0].clientY - rect.top) * scaleY
                };
            }
            if (e.changedTouches && e.changedTouches.length > 0) {
                return {
                    x: (e.changedTouches[0].clientX - rect.left) * scaleX,
                    y: (e.changedTouches[0].clientY - rect.top) * scaleY
                };
            }
            return {
                x: (e.clientX - rect.left) * scaleX,
                y: (e.clientY - rect.top) * scaleY
            };
        }

        function saveSnapshot() {
            if (undoStack.length >= maxUndo) undoStack.shift();
            try { undoStack.push(canvas.toDataURL('image/png')); } catch {}
            redoStack.length = 0;
            updateButtonStates();
        }

        function syncStatus(silent) {
            const hayFirma = !isSignatureCanvasBlank(canvas, blankThreshold);
            canvas.classList.toggle('signed', hayFirma);
            if (card) {
                card.classList.toggle('valid-card', hayFirma);
                if (hayFirma) card.classList.remove('invalid-card');
            }
            if (pill) {
                pill.textContent = hayFirma ? '✓ Firmado' : 'Pendiente';
                pill.classList.toggle('valid', hayFirma);
                if (hayFirma) pill.classList.remove('invalid');
            }
            if (!silent && onChange) {
                try { onChange(hayFirma, api); } catch {}
            }
            return hayFirma;
        }

        function startDraw(e) {
            if (disabled) return;
            if (e.type === 'mousedown' && e.button !== 0) return;
            e.preventDefault();
            if (!_sizedFromVisible) resize(true);
            saveSnapshot();
            isDrawing = true;
            const { x, y } = getCoords(e);
            lastX = x;
            lastY = y;

            const r = (isErasing ? eraserWidth : lineWidth) / 2;
            ctx.beginPath();
            ctx.arc(x, y, r, 0, Math.PI * 2);
            ctx.fillStyle = isErasing ? '#FFFFFF' : strokeColor;
            ctx.fill();
            ctx.beginPath();
            ctx.moveTo(x, y);
        }

        function moveDraw(e) {
            if (!isDrawing || disabled) return;
            e.preventDefault();
            const { x, y } = getCoords(e);
            ctx.beginPath();
            ctx.moveTo(lastX, lastY);
            ctx.lineTo(x, y);
            ctx.strokeStyle = isErasing ? '#FFFFFF' : strokeColor;
            ctx.lineWidth = isErasing ? eraserWidth : lineWidth;
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            ctx.stroke();
            lastX = x;
            lastY = y;
        }

        function endDraw() {
            if (!isDrawing) return;
            isDrawing = false;
            syncStatus(false);
        }

        function undo() {
            if (disabled || undoStack.length === 0) return;
            try { redoStack.push(canvas.toDataURL('image/png')); } catch {}
            const lastState = undoStack.pop();
            const img = new Image();
            img.onload = () => {
                fillWhite();
                ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                syncStatus(false);
            };
            img.src = lastState;
            updateButtonStates();
        }

        function redo() {
            if (disabled || redoStack.length === 0) return;
            try { undoStack.push(canvas.toDataURL('image/png')); } catch {}
            const nextState = redoStack.pop();
            const img = new Image();
            img.onload = () => {
                fillWhite();
                ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                syncStatus(false);
            };
            img.src = nextState;
            updateButtonStates();
        }

        function clear(silent) {
            if (!silent && !isSignatureCanvasBlank(canvas, blankThreshold)) {
                saveSnapshot();
            } else if (silent) {
                undoStack.length = 0;
                redoStack.length = 0;
            }
            if (isErasing && silent) isErasing = false;
            fillWhite();
            updateButtonStates();
            syncStatus(!!silent);
        }

        function toggleEraser() {
            if (disabled) return;
            isErasing = !isErasing;
            updateButtonStates();
        }

        function setDisabled(flag) {
            disabled = !!flag;
            if (disabled) isDrawing = false;
            canvas.style.pointerEvents = disabled ? 'none' : '';
            if (card) card.classList.toggle('pb-firma-disabled', disabled);
            [btnEraser, btnUndo, btnRedo, btnClear].forEach((b) => {
                if (b) b.disabled = disabled;
            });
            if (disabled && isErasing) {
                isErasing = false;
                updateButtonStates();
            }
        }

        function setInvalid(flag) {
            if (card) card.classList.toggle('invalid-card', !!flag);
            if (pill && flag) {
                pill.textContent = 'Requerida';
                pill.classList.remove('valid');
                pill.classList.add('invalid');
            } else if (pill && !flag) {
                syncStatus(true);
            }
        }

        function loadDataURL(dataUrl, silent) {
            if (!dataUrl || typeof dataUrl !== 'string') return;
            const img = new Image();
            img.onload = () => {
                fillWhite();
                ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                syncStatus(!!silent);
            };
            img.src = dataUrl;
        }

        const preventCtx = (e) => e.preventDefault();
        canvas.addEventListener('mousedown', startDraw);
        canvas.addEventListener('mousemove', moveDraw);
        canvas.addEventListener('mouseup', endDraw);
        canvas.addEventListener('mouseleave', endDraw);
        canvas.addEventListener('touchstart', startDraw, { passive: false });
        canvas.addEventListener('touchmove', moveDraw, { passive: false });
        canvas.addEventListener('touchend', endDraw);
        canvas.addEventListener('touchcancel', endDraw);
        canvas.addEventListener('contextmenu', preventCtx);

        if (btnEraser) btnEraser.addEventListener('click', toggleEraser);
        if (btnUndo) btnUndo.addEventListener('click', undo);
        if (btnRedo) btnRedo.addEventListener('click', redo);
        if (btnClear) btnClear.addEventListener('click', () => clear(false));

        let resizeObserver = null;
        if (typeof ResizeObserver !== 'undefined') {
            resizeObserver = new ResizeObserver(() => {
                const r = canvas.getBoundingClientRect();
                if (r.width > 40 && Math.abs(Math.round(r.width) - canvas.width) > 12) {
                    resize(true);
                }
            });
            resizeObserver.observe(canvas);
        }

        updateButtonStates();

        const api = {
            canvas,
            card,
            pill,
            container,
            buttons: { eraser: btnEraser, undo: btnUndo, redo: btnRedo, clear: btnClear },
            resize,
            clear,
            undo,
            redo,
            toggleEraser,
            isBlank: () => isSignatureCanvasBlank(canvas, blankThreshold),
            hasSignature: () => !isSignatureCanvasBlank(canvas, blankThreshold),
            syncStatus,
            setDisabled,
            setInvalid,
            toDataURL: (type) => canvas.toDataURL(type || 'image/png'),
            loadDataURL,
            destroy: () => {
                canvas.removeEventListener('mousedown', startDraw);
                canvas.removeEventListener('mousemove', moveDraw);
                canvas.removeEventListener('mouseup', endDraw);
                canvas.removeEventListener('mouseleave', endDraw);
                canvas.removeEventListener('touchstart', startDraw);
                canvas.removeEventListener('touchmove', moveDraw);
                canvas.removeEventListener('touchend', endDraw);
                canvas.removeEventListener('touchcancel', endDraw);
                canvas.removeEventListener('contextmenu', preventCtx);
                if (resizeObserver) resizeObserver.disconnect();
                if (canvas.id) _signatureRegistry.delete(canvas.id);
                delete canvas.__pbSignaturePad;
            }
        };

        canvas.__pbSignaturePad = api;
        if (canvas.id) _signatureRegistry.set(canvas.id, api);
        return api;
    }

    function getSignaturePad(canvasOrId) {
        if (typeof canvasOrId === 'string') {
            const cached = _signatureRegistry.get(canvasOrId);
            if (cached) return cached;
            const el = (typeof document !== 'undefined') ? document.getElementById(canvasOrId) : null;
            return (el && el.__pbSignaturePad) || null;
        }
        return (canvasOrId && canvasOrId.__pbSignaturePad) || null;
    }

    // =========================================================================
    // 9. COMPONENTE UNIFICADO PARA ADJUNTAR IMÁGENES (.pb-evidencia-bloque)
    //    Idéntico al diseño de los campos de evidencia en Reporte de Actividades:
    //    tarjeta punteada, encabezado con ícono/título/contador, botón degradado,
    //    zona drag & drop y cuadrícula limpia de miniaturas.
    // =========================================================================
    const EVIDENCE_CSS = `
        .pb-evidencia-bloque {
            border: 2px dashed #cbd5e0;
            border-radius: 12px;
            background-color: #fafbfc;
            overflow: hidden;
            transition: border-color 0.25s ease, background-color 0.25s ease, box-shadow 0.25s ease;
            margin-top: 8px;
            text-align: left;
            box-sizing: border-box;
            width: 100%;
        }
        .pb-evidencia-bloque *, .pb-evidencia-bloque *::before, .pb-evidencia-bloque *::after {
            box-sizing: border-box;
        }
        .pb-evidencia-bloque.drag-over {
            border-color: #3498db !important;
            background-color: rgba(52, 152, 219, 0.07) !important;
            box-shadow: 0 0 0 3px rgba(52, 152, 219, 0.14);
        }
        .pb-evidencia-bloque.has-fotos {
            border-style: solid;
            border-color: #d6e4f0;
            background-color: #ffffff;
        }
        .pb-evidencia-header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 10px;
            padding: 10px 14px;
            border-bottom: 1px solid transparent;
            transition: border-color 0.25s ease;
        }
        .pb-evidencia-bloque.has-fotos .pb-evidencia-header {
            border-bottom-color: #eef2f7;
        }
        .pb-evidencia-bloque.pb-evidencia-header-only:not(.has-fotos) .pb-evidencia-header {
            border-bottom: none;
        }
        .pb-evidencia-bloque.pb-evidencia-header-only .pb-evidencia-dropzone {
            display: none !important;
        }
        .pb-evidencia-header-info {
            display: flex;
            align-items: center;
            gap: 8px;
            min-width: 0;
            flex: 1;
        }
        .pb-evidencia-titulo {
            font-weight: 700;
            color: #2c3e50;
            font-size: 0.92rem;
            display: inline-flex;
            align-items: center;
            gap: 6px;
            line-height: 1.25;
            min-width: 0;
        }
        .pb-evidencia-titulo i {
            color: #3498db;
            flex-shrink: 0;
        }
        .pb-evidencia-titulo .pb-ev-req {
            color: #e74c3c;
            margin-left: 2px;
        }
        .pb-evidencia-contador {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            min-width: 22px;
            height: 22px;
            padding: 0 7px;
            border-radius: 11px;
            background-color: #e2e8f0;
            color: #64748b;
            font-size: 0.72rem;
            font-weight: 700;
            white-space: nowrap;
            flex-shrink: 0;
            transition: all 0.2s ease;
        }
        .pb-evidencia-contador.activo {
            background-color: #3498db;
            color: #ffffff;
        }
        .pb-evidencia-header-actions {
            display: flex;
            align-items: center;
            gap: 6px;
            flex-shrink: 0;
        }
        .pb-evidencia-btn-add {
            display: inline-flex !important;
            align-items: center;
            justify-content: center;
            gap: 6px;
            padding: 6px 14px !important;
            margin: 0 !important;
            width: auto !important;
            min-width: 0 !important;
            border-radius: 20px !important;
            border: none !important;
            background: linear-gradient(45deg, #3498db, #5dade2) !important;
            color: #ffffff !important;
            font-size: 0.82rem !important;
            font-weight: 600 !important;
            line-height: 1.2 !important;
            cursor: pointer;
            transition: all 0.2s ease;
            white-space: nowrap;
            box-shadow: 0 2px 6px rgba(52, 152, 219, 0.25) !important;
            text-decoration: none !important;
        }
        .pb-evidencia-btn-add:hover:not(:disabled) {
            transform: translateY(-1px);
            box-shadow: 0 4px 12px rgba(52, 152, 219, 0.4) !important;
            filter: brightness(1.03);
        }
        .pb-evidencia-btn-add:active:not(:disabled) {
            transform: scale(0.97);
        }
        .pb-evidencia-btn-add:disabled {
            opacity: 0.55;
            cursor: not-allowed;
            transform: none;
        }
        .pb-evidencia-btn-add i {
            font-size: 0.82rem;
            color: #ffffff !important;
            margin: 0 !important;
        }
        .pb-evidencia-btn-add.btn-warning-tone {
            background: linear-gradient(45deg, #f39c12, #f5b041) !important;
            box-shadow: 0 2px 6px rgba(243, 156, 18, 0.28) !important;
        }
        .pb-evidencia-btn-add.btn-success-tone {
            background: linear-gradient(45deg, #27ae60, #2ecc71) !important;
            box-shadow: 0 2px 6px rgba(46, 204, 113, 0.28) !important;
        }
        .pb-evidencia-dropzone {
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            padding: 24px 16px;
            color: #718096;
            cursor: pointer;
            text-align: center;
            transition: background-color 0.2s ease;
            user-select: none;
            -webkit-user-select: none;
        }
        .pb-evidencia-bloque.has-fotos .pb-evidencia-dropzone {
            display: none !important;
        }
        .pb-evidencia-dropzone:hover {
            background-color: rgba(52, 152, 219, 0.05);
        }
        .pb-evidencia-dropzone i {
            font-size: 2rem;
            color: #a0aec0;
            margin-bottom: 8px;
            transition: color 0.2s ease, transform 0.2s ease;
        }
        .pb-evidencia-dropzone:hover i {
            color: #3498db;
            transform: translateY(-2px);
        }
        .pb-evidencia-dropzone .pb-dz-titulo {
            font-weight: 600;
            font-size: 0.88rem;
            color: #4a5568;
            margin-bottom: 2px;
            line-height: 1.3;
        }
        .pb-evidencia-dropzone .pb-dz-subtitulo {
            font-size: 0.76rem;
            color: #a0aec0;
            line-height: 1.3;
        }
        .pb-evidencia-bloque.drag-over .pb-evidencia-dropzone i,
        .pb-evidencia-bloque.drag-over .pb-evidencia-dropzone .pb-dz-titulo {
            color: #3498db;
        }
        .pb-evidencia-grid {
            display: flex !important;
            flex-wrap: wrap;
            gap: 10px;
            padding: 14px;
            align-items: flex-start;
            justify-content: flex-start;
        }
        .pb-evidencia-grid:empty {
            display: none !important;
        }
        .pb-evidencia-bloque:not(.has-fotos) .pb-evidencia-grid {
            display: none !important;
        }
        .pb-evidencia-grid .pb-evidencia-thumb,
        .pb-evidencia-grid .image-preview-item,
        .pb-evidencia-grid .img-preview-item,
        .pb-evidencia-grid .preview-image-container {
            position: relative !important;
            width: 90px !important;
            height: 90px !important;
            min-width: 90px;
            margin: 0 !important;
            padding: 0 !important;
            overflow: hidden !important;
            border-radius: 8px !important;
            border: 1px solid #d6e4f0 !important;
            background: #f8fafc;
            box-shadow: 0 2px 5px rgba(0, 0, 0, 0.06) !important;
            transition: transform 0.2s ease, box-shadow 0.2s ease !important;
            display: block !important;
        }
        .pb-evidencia-grid .pb-evidencia-thumb:hover,
        .pb-evidencia-grid .image-preview-item:hover,
        .pb-evidencia-grid .img-preview-item:hover,
        .pb-evidencia-grid .preview-image-container:hover {
            transform: translateY(-3px);
            box-shadow: 0 5px 12px rgba(0, 0, 0, 0.12) !important;
        }
        .pb-evidencia-grid .pb-evidencia-thumb img,
        .pb-evidencia-grid .image-preview-item img,
        .pb-evidencia-grid .img-preview-item img,
        .pb-evidencia-grid .preview-image-container img {
            width: 100% !important;
            height: 100% !important;
            max-width: none !important;
            max-height: none !important;
            object-fit: cover !important;
            display: block !important;
            border-radius: 0 !important;
            border: none !important;
            padding: 0 !important;
            cursor: zoom-in;
        }
        .pb-evidencia-grid .pb-thumb-remove,
        .pb-evidencia-grid .remove-img,
        .pb-evidencia-grid .remove-btn,
        .pb-evidencia-grid .delete-icon {
            position: absolute !important;
            top: 4px !important;
            right: 4px !important;
            width: 22px !important;
            height: 22px !important;
            min-width: 22px !important;
            padding: 0 !important;
            margin: 0 !important;
            border-radius: 50% !important;
            background: rgba(231, 76, 60, 0.92) !important;
            color: #ffffff !important;
            border: 1.5px solid #ffffff !important;
            display: flex !important;
            align-items: center !important;
            justify-content: center !important;
            font-size: 11px !important;
            line-height: 1 !important;
            cursor: pointer !important;
            box-shadow: 0 2px 5px rgba(0, 0, 0, 0.25) !important;
            transition: transform 0.15s ease, background 0.15s ease !important;
            z-index: 3 !important;
        }
        .pb-evidencia-grid .pb-thumb-remove:hover,
        .pb-evidencia-grid .remove-img:hover,
        .pb-evidencia-grid .remove-btn:hover,
        .pb-evidencia-grid .delete-icon:hover {
            transform: scale(1.12);
            background: #c0392b !important;
        }
        .pb-evidencia-grid .pb-thumb-remove i,
        .pb-evidencia-grid .remove-img i,
        .pb-evidencia-grid .delete-icon i {
            font-size: 10px !important;
            color: #ffffff !important;
            margin: 0 !important;
        }
        /* Variante única (imagen destacada un poco más grande) */
        .pb-evidencia-bloque.pb-evidencia-single-lg .pb-evidencia-grid {
            justify-content: center;
        }
        .pb-evidencia-bloque.pb-evidencia-single-lg .pb-evidencia-thumb {
            width: 140px !important;
            height: 140px !important;
            min-width: 140px;
            border-radius: 10px !important;
        }
        /* Variante compacta para ítems de checklist o columnas angostas */
        .pb-evidencia-bloque.pb-evidencia-compact {
            margin-top: 8px;
            border-radius: 10px;
        }
        .pb-evidencia-bloque.pb-evidencia-compact .pb-evidencia-header {
            padding: 7px 11px;
            gap: 6px;
        }
        .pb-evidencia-bloque.pb-evidencia-compact .pb-evidencia-titulo {
            font-size: 0.82rem;
        }
        .pb-evidencia-bloque.pb-evidencia-compact .pb-evidencia-contador {
            min-width: 20px;
            height: 20px;
            font-size: 0.68rem;
            padding: 0 6px;
        }
        .pb-evidencia-bloque.pb-evidencia-compact .pb-evidencia-btn-add {
            padding: 4px 10px !important;
            font-size: 0.74rem !important;
            gap: 4px;
        }
        .pb-evidencia-bloque.pb-evidencia-compact .pb-evidencia-dropzone {
            padding: 12px 10px;
        }
        .pb-evidencia-bloque.pb-evidencia-compact .pb-evidencia-dropzone i {
            font-size: 1.3rem;
            margin-bottom: 4px;
        }
        .pb-evidencia-bloque.pb-evidencia-compact .pb-dz-titulo {
            font-size: 0.78rem;
        }
        .pb-evidencia-bloque.pb-evidencia-compact .pb-dz-subtitulo {
            font-size: 0.68rem;
        }
        .pb-evidencia-bloque.pb-evidencia-compact .pb-evidencia-grid {
            padding: 9px 10px;
            gap: 8px;
        }
        .pb-evidencia-bloque.pb-evidencia-compact .pb-evidencia-thumb,
        .pb-evidencia-bloque.pb-evidencia-compact .image-preview-item {
            width: 68px !important;
            height: 68px !important;
            min-width: 68px;
        }
        @media (max-width: 576px) {
            .pb-evidencia-header { padding: 8px 11px; }
            .pb-evidencia-titulo { font-size: 0.86rem; }
            .pb-evidencia-btn-add { font-size: 0.75rem !important; padding: 5px 10px !important; }
            .pb-evidencia-btn-add span { display: none; }
            .pb-evidencia-dropzone { padding: 18px 12px; }
            .pb-evidencia-dropzone i { font-size: 1.65rem; }
            .pb-evidencia-dropzone .pb-dz-titulo { font-size: 0.82rem; }
            .pb-evidencia-grid { padding: 10px; gap: 8px; }
            .pb-evidencia-grid .pb-evidencia-thumb,
            .pb-evidencia-grid .image-preview-item,
            .pb-evidencia-grid .img-preview-item,
            .pb-evidencia-grid .preview-image-container {
                width: 78px !important;
                height: 78px !important;
                min-width: 78px;
            }
        }
    `;

    function ensureEvidenceStyles(targetDoc) {
        const doc = targetDoc || (typeof document !== 'undefined' ? document : null);
        if (!doc) return null;
        return ensureStyleInDoc(doc, 'pb-shared-evidence-style', EVIDENCE_CSS);
    }

    function syncEvidenceBlock(bloqueOrSelector, count, maxCount) {
        if (typeof document === 'undefined') return;
        let bloque = null;
        if (typeof bloqueOrSelector === 'string') {
            bloque = document.getElementById(bloqueOrSelector) || document.querySelector(bloqueOrSelector);
        } else if (bloqueOrSelector && bloqueOrSelector.classList) {
            bloque = bloqueOrSelector.classList.contains('pb-evidencia-bloque')
                ? bloqueOrSelector
                : (bloqueOrSelector.closest ? bloqueOrSelector.closest('.pb-evidencia-bloque') : null);
        }
        if (!bloque) return;
        ensureEvidenceStyles(bloque.ownerDocument);
        const n = Math.max(0, Number(count) || 0);
        bloque.classList.toggle('has-fotos', n > 0);
        const counter = bloque.querySelector('.pb-evidencia-contador');
        if (counter) {
            const max = Number(maxCount || bloque.getAttribute('data-max') || 0);
            counter.textContent = max > 0 ? `${n}/${max}` : String(n);
            counter.classList.toggle('activo', n > 0);
        }
        if (bloque.getAttribute('data-single') === 'true') {
            const btnLabel = bloque.querySelector('.pb-evidencia-btn-add span');
            if (btnLabel) {
                const labelAdd = bloque.getAttribute('data-label-add') || 'Adjuntar';
                const labelChange = bloque.getAttribute('data-label-change') || 'Cambiar';
                btnLabel.textContent = n > 0 ? labelChange : labelAdd;
            }
        }
    }

    function bindEvidenceDropzone(bloqueOrSelector, onFiles, onClickTrigger) {
        if (typeof document === 'undefined') return;
        const bloque = typeof bloqueOrSelector === 'string'
            ? (document.getElementById(bloqueOrSelector) || document.querySelector(bloqueOrSelector))
            : bloqueOrSelector;
        if (!bloque || bloque.__pbDropBound) return;
        bloque.__pbDropBound = true;
        ensureEvidenceStyles(bloque.ownerDocument);

        if (typeof onFiles === 'function') {
            ['dragenter', 'dragover', 'dragleave', 'drop'].forEach((evt) => {
                bloque.addEventListener(evt, (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                }, false);
            });
            ['dragenter', 'dragover'].forEach((evt) => {
                bloque.addEventListener(evt, () => bloque.classList.add('drag-over'), false);
            });
            ['dragleave', 'drop'].forEach((evt) => {
                bloque.addEventListener(evt, () => bloque.classList.remove('drag-over'), false);
            });
            bloque.addEventListener('drop', (e) => {
                const files = e.dataTransfer && e.dataTransfer.files;
                if (files && files.length > 0) onFiles(files);
            }, false);
        }

        if (typeof onClickTrigger === 'function') {
            const dz = bloque.querySelector('.pb-evidencia-dropzone');
            const btn = bloque.querySelector('.pb-evidencia-btn-add');
            if (dz) dz.addEventListener('click', (e) => { e.preventDefault(); onClickTrigger(e); });
            if (btn) btn.addEventListener('click', (e) => { e.preventDefault(); onClickTrigger(e); });
        }
    }

    function ensureDefaultFavicon(targetDoc) {
        const doc = targetDoc || (typeof document !== 'undefined' ? document : null);
        if (!doc || !doc.head || !_baseUrl) return;
        try {
            const iconHref = new URL('Imágenes/Icono.png', _baseUrl).href;
            if (!doc.querySelector('link[rel="icon"], link[rel="shortcut icon"]')) {
                const link = doc.createElement('link');
                link.rel = 'icon';
                link.type = 'image/png';
                link.href = iconHref;
                doc.head.appendChild(link);
            }
            if (!doc.querySelector('link[rel="apple-touch-icon"]')) {
                const apple = doc.createElement('link');
                apple.rel = 'apple-touch-icon';
                apple.href = iconHref;
                doc.head.appendChild(apple);
            }
        } catch {}
    }

    if (typeof document !== 'undefined') {
        const _initCoreHead = () => {
            ensureEvidenceStyles(document);
            ensureDefaultFavicon(document);
        };
        if (document.head) {
            _initCoreHead();
        } else {
            document.addEventListener('DOMContentLoaded', _initCoreHead, { once: true });
        }
    }

    // =========================================================================
    // 9. TEMA GLOBAL DE LA APLICACIÓN (PibrisaTheme: auto / claro / oscuro)
    //    Paleta alineada con Reporte de Supervisión (#0f172a / #1e293b / #334155 / #e2e8f0 / #60a5fa)
    // =========================================================================
    const THEME_STORAGE_KEY = 'pibrisa_theme';
    const THEME_VALID = ['auto', 'claro', 'oscuro'];
    const _themeListeners = new Set();
    let _themeMql = null;

    const GLOBAL_DARK_THEME_CSS = `
        html.modo-oscuro {
            color-scheme: dark;
            background: #0f172a !important;
            background-color: #0f172a !important;
            color: #e2e8f0;
        }
        html.modo-oscuro body,
        body.modo-oscuro {
            --primary-color: #60a5fa;
            --secondary-color: #3b82f6;
            --dark-color: #e2e8f0;
            --text-color: #e2e8f0;
            --border-color: #334155;
            --light-color: #1e293b;
            --gray-100: #1e293b;
            --gray-200: #334155;
            --gray-300: #475569;
            --gray-600: #94a3b8;
            --gray-800: #e2e8f0;
            --dark: #e2e8f0;
            --light: #1e293b;
            background: #0f172a !important;
            background-color: #0f172a !important;
            color: #e2e8f0 !important;
        }
        html.modo-oscuro body.subpage-body,
        body.modo-oscuro.subpage-body {
            background: #1e293b !important;
            background-color: #1e293b !important;
            color: #e2e8f0 !important;
        }
        html.modo-oscuro .header,
        html.modo-oscuro header:not(.no-dark-header) {
            background: linear-gradient(135deg, #1e3a8a, #0f172a) !important;
            color: #f1f5f9 !important;
            box-shadow: 0 4px 12px rgba(0, 0, 0, 0.5) !important;
        }
        html.modo-oscuro .header-btn,
        html.modo-oscuro .update-button,
        html.modo-oscuro .settings-button {
            background-color: rgba(96, 165, 250, 0.2) !important;
            border-color: rgba(96, 165, 250, 0.45) !important;
            color: #f1f5f9 !important;
        }
        html.modo-oscuro .header-btn:hover,
        html.modo-oscuro .update-button:hover,
        html.modo-oscuro .settings-button:hover {
            background-color: rgba(96, 165, 250, 0.36) !important;
        }
        html.modo-oscuro .settings-button.has-update {
            background-color: #ef4444 !important;
            border-color: #fca5a5 !important;
        }
        html.modo-oscuro h1,
        html.modo-oscuro h2,
        html.modo-oscuro h3,
        html.modo-oscuro .tab-title h2 {
            color: #93c5fd;
        }
        html.modo-oscuro .section-title {
            background-color: #1e3a5f !important;
            color: #f1f5f9 !important;
            border-bottom-color: #334155 !important;
        }
        html.modo-oscuro h4,
        html.modo-oscuro h5,
        html.modo-oscuro h6 {
            color: #e2e8f0;
        }
        html.modo-oscuro label,
        html.modo-oscuro .form-label {
            color: #cbd5e1;
        }
        /* Botones de navegación (Menú Principal / Volver Atrás) con diseño nítido */
        html.modo-oscuro .nav-button {
            background: linear-gradient(135deg, #1e3a5f, #172554) !important;
            color: #f8fafc !important;
            border: 1.5px solid #3b82f6 !important;
            box-shadow: 0 4px 14px rgba(15, 23, 42, 0.55) !important;
        }
        html.modo-oscuro .nav-button span,
        html.modo-oscuro .nav-button i {
            color: #93c5fd !important;
        }
        html.modo-oscuro .nav-button p {
            color: #f8fafc !important;
            font-weight: 600 !important;
        }
        html.modo-oscuro .nav-button:hover {
            background: linear-gradient(135deg, #2563eb, #1d4ed8) !important;
            border-color: #60a5fa !important;
            color: #ffffff !important;
            box-shadow: 0 8px 20px rgba(37, 99, 235, 0.35) !important;
        }
        html.modo-oscuro .nav-button:hover span,
        html.modo-oscuro .nav-button:hover i,
        html.modo-oscuro .nav-button:hover p {
            color: #ffffff !important;
        }
        /* Contenedores, tarjetas y paneles principales */
        html.modo-oscuro .menu-item,
        html.modo-oscuro .form-container,
        html.modo-oscuro .main-container,
        html.modo-oscuro .card,
        html.modo-oscuro .modal-content,
        html.modo-oscuro .modal-custom-content,
        html.modo-oscuro .info-modal-content,
        html.modo-oscuro .update-modal-content,
        html.modo-oscuro .notification-modal-content,
        html.modo-oscuro .settings-modal-content,
        html.modo-oscuro .cfg-modal-content,
        html.modo-oscuro .modal-sync-content,
        html.modo-oscuro .permission-modal-content,
        html.modo-oscuro .suggestion-modal-content,
        html.modo-oscuro .pb-tabs-card,
        html.modo-oscuro .pb-body-card,
        html.modo-oscuro .tab-content,
        html.modo-oscuro .sticky-tabs-wrapper,
        html.modo-oscuro .sync-toolbar,
        html.modo-oscuro .tabs-container,
        html.modo-oscuro .formulario-item,
        html.modo-oscuro .setting-item,
        html.modo-oscuro .employee-card,
        html.modo-oscuro .colab-card,
        html.modo-oscuro .empleado-card-mini,
        html.modo-oscuro .cumpleanero-card,
        html.modo-oscuro .demographics-card,
        html.modo-oscuro .personnel-card,
        html.modo-oscuro .kpi-card,
        html.modo-oscuro .plaza-card,
        html.modo-oscuro .stat-card,
        html.modo-oscuro .summary-card,
        html.modo-oscuro .filter-card,
        html.modo-oscuro .filters-container,
        html.modo-oscuro .filters,
        html.modo-oscuro .product-card,
        html.modo-oscuro .producto-card,
        html.modo-oscuro .producto-item,
        html.modo-oscuro .producto,
        html.modo-oscuro .maquina-card,
        html.modo-oscuro .requisicion-card,
        html.modo-oscuro .req-group-card,
        html.modo-oscuro .req-toolbar,
        html.modo-oscuro .quimicos-container,
        html.modo-oscuro .tabla-promedios-container,
        html.modo-oscuro .product-page,
        html.modo-oscuro .higienico-page,
        html.modo-oscuro .level-block,
        html.modo-oscuro .chart-container,
        html.modo-oscuro .chart-box,
        html.modo-oscuro .grafico-card,
        html.modo-oscuro .permiso-card-modern,
        html.modo-oscuro .sugerencia-card-modern,
        html.modo-oscuro .notificacion-permisos,
        html.modo-oscuro .pending-item-card,
        html.modo-oscuro .pendiente-item,
        html.modo-oscuro .reporte-item,
        html.modo-oscuro .live-assistant-card,
        html.modo-oscuro .route-card,
        html.modo-oscuro .routine-card,
        html.modo-oscuro .routes-container,
        html.modo-oscuro .routines-container,
        html.modo-oscuro .q-editor-card,
        html.modo-oscuro .preview-q-card,
        html.modo-oscuro .preview-item,
        html.modo-oscuro .preview-list,
        html.modo-oscuro .preview-meta-box,
        html.modo-oscuro .quiz-header-bar,
        html.modo-oscuro .grupo-card,
        html.modo-oscuro .nivel-card,
        html.modo-oscuro .seccion-card,
        html.modo-oscuro .section-card,
        html.modo-oscuro .instrucciones-card,
        html.modo-oscuro .sheet-card,
        html.modo-oscuro .top-controls-card,
        html.modo-oscuro .week-toolbar,
        html.modo-oscuro .template-card,
        html.modo-oscuro .help-modal,
        html.modo-oscuro .help-card,
        html.modo-oscuro .help-faq-card,
        html.modo-oscuro .help-paso-card,
        html.modo-oscuro .h-detail-view,
        html.modo-oscuro .h-confirm,
        html.modo-oscuro .login-card,
        html.modo-oscuro .login-box,
        html.modo-oscuro .content-box,
        html.modo-oscuro .box,
        html.modo-oscuro .panel,
        html.modo-oscuro .section-box,
        html.modo-oscuro .accordion-item,
        html.modo-oscuro .offcanvas {
            background: #1e293b !important;
            background-color: #1e293b !important;
            color: #e2e8f0 !important;
            border-color: #334155 !important;
        }
        html.modo-oscuro .menu-item {
            box-shadow: 0 2px 8px rgba(0, 0, 0, 0.35) !important;
        }
        html.modo-oscuro .menu-item:hover {
            background-color: #253449 !important;
            border-color: #475569 !important;
            box-shadow: 0 8px 18px rgba(0, 0, 0, 0.45) !important;
        }
        html.modo-oscuro .menu-item p {
            color: #e2e8f0 !important;
        }
        html.modo-oscuro .separator {
            background: linear-gradient(90deg, transparent, #334155, transparent) !important;
        }
        /* Cartillas de colaboradores y tarjetas secundarias */
        html.modo-oscuro .empleado-card-mini {
            box-shadow: 0 4px 12px rgba(0, 0, 0, 0.35) !important;
        }
        html.modo-oscuro .empleado-card-mini .img-container,
        html.modo-oscuro .maquina-imagen,
        html.modo-oscuro .producto-imagen,
        html.modo-oscuro .prod-cell .no-img,
        html.modo-oscuro .no-image,
        html.modo-oscuro .foto-placeholder {
            background-color: #0f172a !important;
            border-color: #334155 !important;
            color: #94a3b8 !important;
        }
        html.modo-oscuro .empleado-card-mini h6,
        html.modo-oscuro .cumpleanero-card h4,
        html.modo-oscuro .cumpleanero-card h5,
        html.modo-oscuro .demographics-card h4,
        html.modo-oscuro .demographics-card h5,
        html.modo-oscuro .personnel-card h4,
        html.modo-oscuro .personnel-card h5,
        html.modo-oscuro #total-activos {
            color: #f1f5f9 !important;
        }
        html.modo-oscuro .empleado-card-mini .actions {
            border-top-color: #334155 !important;
        }
        html.modo-oscuro .question-container,
        html.modo-oscuro .result-container,
        html.modo-oscuro .result-content,
        html.modo-oscuro .product-quantity-wrapper,
        html.modo-oscuro .sobrante-container,
        html.modo-oscuro .sobrante-combined-container,
        html.modo-oscuro .sobrante-item,
        html.modo-oscuro .sobrante-combined-item,
        html.modo-oscuro .level-quantities-section,
        html.modo-oscuro .level-quantity-item,
        html.modo-oscuro .req-group-body,
        html.modo-oscuro .lista-colaboradores,
        html.modo-oscuro .info-banner,
        html.modo-oscuro .info-box,
        html.modo-oscuro .info-message,
        html.modo-oscuro .info-periodo,
        html.modo-oscuro .manual-box,
        html.modo-oscuro .summary,
        html.modo-oscuro .summary-bar,
        html.modo-oscuro .permiso-detalle-item,
        html.modo-oscuro .permiso-motivo-box,
        html.modo-oscuro .sugerencia-mensaje-box,
        html.modo-oscuro .responsable-info,
        html.modo-oscuro .item-datos,
        html.modo-oscuro .item-alertas,
        html.modo-oscuro .galeria-imagenes,
        html.modo-oscuro .galeria-item,
        html.modo-oscuro .metadata-upload-area,
        html.modo-oscuro .metadata-file-item,
        html.modo-oscuro .pdf-preview-item,
        html.modo-oscuro .live-box-now,
        html.modo-oscuro .live-box-next,
        html.modo-oscuro .step-row {
            background: #162032 !important;
            background-color: #162032 !important;
            color: #e2e8f0 !important;
            border-color: #334155 !important;
            box-shadow: 0 2px 8px rgba(0, 0, 0, 0.25) !important;
        }
        html.modo-oscuro .result-value {
            color: #93c5fd !important;
        }
        html.modo-oscuro .card-header,
        html.modo-oscuro .card-footer,
        html.modo-oscuro .modal-footer,
        html.modo-oscuro .modal-custom-footer,
        html.modo-oscuro .cfg-modal-body,
        html.modo-oscuro .modal-sync-footer,
        html.modo-oscuro .toolbar-lista,
        html.modo-oscuro .version-info,
        html.modo-oscuro .sync-collab-box,
        html.modo-oscuro .notification-item,
        html.modo-oscuro .pend-item-detail,
        html.modo-oscuro .req-group-header,
        html.modo-oscuro .sheet-card-top,
        html.modo-oscuro .sheet-tabs-bar,
        html.modo-oscuro .sub-tabs,
        html.modo-oscuro .subtabs-header,
        html.modo-oscuro .permiso-card-modern .card-header-modern,
        html.modo-oscuro .sugerencia-card-modern .card-header-modern,
        html.modo-oscuro .accordion-button,
        html.modo-oscuro .offline-banner {
            background: #0f172a !important;
            background-color: #0f172a !important;
            color: #e2e8f0 !important;
            border-color: #334155 !important;
        }
        html.modo-oscuro .modal-header:not(.bg-primary):not(.bg-success):not(.bg-danger):not(.bg-warning),
        html.modo-oscuro .cfg-modal-header,
        html.modo-oscuro .modal-sync-header {
            background-color: #0f172a !important;
            color: #f1f5f9 !important;
            border-bottom-color: #334155 !important;
        }
        html.modo-oscuro .modal-body.bg-light,
        html.modo-oscuro .bg-white,
        html.modo-oscuro .bg-light {
            background-color: #1e293b !important;
            color: #e2e8f0 !important;
        }
        html.modo-oscuro .text-dark {
            color: #e2e8f0 !important;
        }
        html.modo-oscuro .text-muted,
        html.modo-oscuro .text-secondary,
        html.modo-oscuro .setting-info .setting-description,
        html.modo-oscuro .sync-collab-hint,
        html.modo-oscuro .version-label,
        html.modo-oscuro .pend-item-info .meta {
            color: #94a3b8 !important;
        }
        html.modo-oscuro .border,
        html.modo-oscuro .border-top,
        html.modo-oscuro .border-bottom,
        html.modo-oscuro .border-start,
        html.modo-oscuro .border-end {
            border-color: #334155 !important;
        }
        /* Entradas y controles de formulario */
        html.modo-oscuro input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]):not([type="button"]):not([type="submit"]),
        html.modo-oscuro select,
        html.modo-oscuro textarea,
        html.modo-oscuro .form-control,
        html.modo-oscuro .form-select,
        html.modo-oscuro .input-group-text,
        html.modo-oscuro .search-input,
        html.modo-oscuro .search-container input,
        html.modo-oscuro .search-wrap input,
        html.modo-oscuro .sub-field input,
        html.modo-oscuro .sub-field select,
        html.modo-oscuro .sobrante-final-input,
        html.modo-oscuro .sobrante-sistema-input {
            background-color: #0f172a !important;
            color: #e2e8f0 !important;
            border-color: #334155 !important;
        }
        html.modo-oscuro input:disabled,
        html.modo-oscuro input[readonly],
        html.modo-oscuro select:disabled,
        html.modo-oscuro textarea:disabled {
            background-color: #162032 !important;
            color: #94a3b8 !important;
            border-color: #334155 !important;
        }
        html.modo-oscuro input::placeholder,
        html.modo-oscuro textarea::placeholder {
            color: #94a3b8 !important;
        }
        html.modo-oscuro input:focus,
        html.modo-oscuro select:focus,
        html.modo-oscuro textarea:focus,
        html.modo-oscuro .form-control:focus,
        html.modo-oscuro .form-select:focus {
            background-color: #0f172a !important;
            color: #f1f5f9 !important;
            border-color: #60a5fa !important;
            box-shadow: 0 0 0 3px rgba(96, 165, 250, 0.22) !important;
        }
        html.modo-oscuro option {
            background-color: #0f172a;
            color: #e2e8f0;
        }
        html.modo-oscuro .form-check-input {
            background-color: #334155;
            border-color: #475569;
        }
        html.modo-oscuro .form-check-input:checked {
            background-color: #10b981;
            border-color: #10b981;
        }
        /* Listas, menús desplegables y autocompletados */
        html.modo-oscuro .autocomplete-list,
        html.modo-oscuro .dropdown-menu,
        html.modo-oscuro .ui-autocomplete,
        html.modo-oscuro .lista-scrollable,
        html.modo-oscuro .sugerencias-productos {
            background-color: #1e293b !important;
            color: #e2e8f0 !important;
            border-color: #334155 !important;
            box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45) !important;
        }
        html.modo-oscuro .autocomplete-item,
        html.modo-oscuro .dropdown-item,
        html.modo-oscuro .list-group-item,
        html.modo-oscuro .pend-item,
        html.modo-oscuro .sugerencia-producto,
        html.modo-oscuro .colab-item,
        html.modo-oscuro .search-options label,
        html.modo-oscuro .radio-group-vertical label,
        html.modo-oscuro .option-card,
        html.modo-oscuro .preview-option-item {
            background-color: #1e293b !important;
            color: #e2e8f0 !important;
            border-color: #334155 !important;
        }
        html.modo-oscuro .autocomplete-item:hover,
        html.modo-oscuro .dropdown-item:hover,
        html.modo-oscuro .list-group-item:hover,
        html.modo-oscuro .pend-item:hover,
        html.modo-oscuro .resumen-disciplina-item:hover,
        html.modo-oscuro .sugerencia-producto:hover,
        html.modo-oscuro .colab-item:hover,
        html.modo-oscuro .search-options label:hover,
        html.modo-oscuro .radio-group-vertical label:hover,
        html.modo-oscuro .option-card:hover:not(.disabled) {
            background-color: #334155 !important;
            color: #ffffff !important;
        }
        html.modo-oscuro .list-group-item.active,
        html.modo-oscuro .dropdown-item.active,
        html.modo-oscuro .radio-group-vertical label.selected,
        html.modo-oscuro .option-card.selected {
            background-color: #1d4ed8 !important;
            color: #ffffff !important;
            border-color: #3b82f6 !important;
        }
        /* Pestañas y botones de filtro/categoría */
        html.modo-oscuro .nav-tabs {
            border-bottom-color: #334155 !important;
        }
        html.modo-oscuro .nav-tabs .nav-link {
            color: #94a3b8 !important;
            border-color: transparent !important;
        }
        html.modo-oscuro .nav-tabs .nav-link:hover {
            color: #e2e8f0 !important;
            background-color: #253449 !important;
        }
        html.modo-oscuro .nav-tabs .nav-link.active {
            background-color: #0f172a !important;
            color: #93c5fd !important;
            border-color: #334155 #334155 #0f172a !important;
        }
        html.modo-oscuro .main-tab,
        html.modo-oscuro .sub-tab,
        html.modo-oscuro .tab-btn,
        html.modo-oscuro .tab-button,
        html.modo-oscuro .result-tab-button,
        html.modo-oscuro .sheet-tab-btn,
        html.modo-oscuro .pagination-tab,
        html.modo-oscuro .mode-option,
        html.modo-oscuro .nivel-pill,
        html.modo-oscuro .type-pill,
        html.modo-oscuro .tipo-mant-btn,
        html.modo-oscuro .unidad-selector .toggle-btn,
        html.modo-oscuro .vf-choice-btn,
        html.modo-oscuro .na-button {
            background-color: #1e293b !important;
            color: #cbd5e1 !important;
            border-color: #334155 !important;
        }
        html.modo-oscuro .main-tab:hover,
        html.modo-oscuro .sub-tab:hover:not(.active),
        html.modo-oscuro .tab-btn:hover,
        html.modo-oscuro .tab-button:hover:not(.active),
        html.modo-oscuro .result-tab-button:hover:not(.active),
        html.modo-oscuro .sheet-tab-btn:hover,
        html.modo-oscuro .nivel-pill:hover,
        html.modo-oscuro .unidad-selector .toggle-btn:hover:not(.active) {
            background-color: #334155 !important;
            color: #ffffff !important;
        }
        html.modo-oscuro .main-tab.active,
        html.modo-oscuro .sub-tab.active,
        html.modo-oscuro .tab-btn.active,
        html.modo-oscuro .tab-button.active,
        html.modo-oscuro .result-tab-button.active,
        html.modo-oscuro .sheet-tab-btn.active,
        html.modo-oscuro .mode-option.active,
        html.modo-oscuro .type-pill.selected,
        html.modo-oscuro .tipo-mant-btn.active,
        html.modo-oscuro .unidad-selector .toggle-btn.active,
        html.modo-oscuro .vf-choice-btn.selected {
            background-color: #2563eb !important;
            color: #ffffff !important;
            border-color: #60a5fa !important;
        }
        /* Tablas */
        html.modo-oscuro table,
        html.modo-oscuro .table,
        html.modo-oscuro .quimicos-table,
        html.modo-oscuro .promedios-table,
        html.modo-oscuro .registros-table,
        html.modo-oscuro .resultados-table,
        html.modo-oscuro .totales-vertical-table,
        html.modo-oscuro .hist-table,
        html.modo-oscuro .recepciones-table {
            color: #e2e8f0 !important;
            border-color: #334155 !important;
            background-color: #1e293b !important;
            --bs-table-bg: #1e293b;
            --bs-table-color: #e2e8f0;
            --bs-table-border-color: #334155;
            --bs-table-striped-bg: #162032;
            --bs-table-striped-color: #e2e8f0;
            --bs-table-hover-bg: #253449;
            --bs-table-hover-color: #f8fafc;
        }
        html.modo-oscuro th,
        html.modo-oscuro thead th,
        html.modo-oscuro .table-light,
        html.modo-oscuro .table thead,
        html.modo-oscuro .table thead th {
            background-color: #0f172a !important;
            color: #93c5fd !important;
            border-color: #334155 !important;
        }
        html.modo-oscuro td {
            border-color: #334155 !important;
            color: #e2e8f0;
        }
        html.modo-oscuro tr:nth-child(even) td {
            background-color: rgba(15, 23, 42, 0.35);
        }
        html.modo-oscuro tbody tr:hover td {
            background-color: #253449 !important;
        }
        /* Alertas */
        html.modo-oscuro .alert-light,
        html.modo-oscuro .alert-info,
        html.modo-oscuro .alert-secondary {
            background-color: #162032 !important;
            color: #cbd5e1 !important;
            border-color: #334155 !important;
        }
        html.modo-oscuro .alert-warning {
            background-color: rgba(245, 158, 11, 0.14) !important;
            color: #fde68a !important;
            border-color: rgba(245, 158, 11, 0.4) !important;
        }
        /* Botones deshabilitados y botones claros (elimina grises/blancos chillones) */
        html.modo-oscuro button:disabled,
        html.modo-oscuro .btn:disabled,
        html.modo-oscuro #generarPdf:disabled,
        html.modo-oscuro #btnEnviar:disabled,
        html.modo-oscuro #btnConsultar:disabled,
        html.modo-oscuro .btn-primary:disabled,
        html.modo-oscuro .btn-submit:disabled,
        html.modo-oscuro .btn-custom:disabled,
        html.modo-oscuro .btn-sincronizar:disabled,
        html.modo-oscuro .add-more-btn:disabled,
        html.modo-oscuro .quantity-button:disabled,
        html.modo-oscuro .btn-confirm:disabled {
            background: #334155 !important;
            background-image: none !important;
            color: #94a3b8 !important;
            border-color: #475569 !important;
            box-shadow: none !important;
            opacity: 0.78 !important;
        }
        html.modo-oscuro .btn-light,
        html.modo-oscuro .btn-white,
        html.modo-oscuro .btn-outline-secondary,
        html.modo-oscuro .btn-outline-dark,
        html.modo-oscuro .icon-button,
        html.modo-oscuro .icon-action,
        html.modo-oscuro .btn-sync-inline,
        html.modo-oscuro .help-tut-btn-secondary,
        html.modo-oscuro .photo-action-btn,
        html.modo-oscuro .h-btn.view {
            background-color: #334155 !important;
            color: #e2e8f0 !important;
            border-color: #475569 !important;
        }
        html.modo-oscuro .btn-light:hover:not(:disabled),
        html.modo-oscuro .btn-white:hover:not(:disabled),
        html.modo-oscuro .btn-outline-secondary:hover:not(:disabled),
        html.modo-oscuro .btn-outline-dark:hover:not(:disabled),
        html.modo-oscuro .icon-button:hover:not(:disabled),
        html.modo-oscuro .icon-action:hover:not(:disabled),
        html.modo-oscuro .btn-sync-inline:hover:not(:disabled),
        html.modo-oscuro .help-tut-btn-secondary:hover:not(:disabled),
        html.modo-oscuro .photo-action-btn:hover:not(:disabled),
        html.modo-oscuro .h-btn.view:hover {
            background-color: #475569 !important;
            color: #ffffff !important;
        }
        html.modo-oscuro .btn-close {
            filter: invert(1) grayscale(1) brightness(2) !important;
        }
        html.modo-oscuro footer {
            background-color: #0f172a !important;
            color: #94a3b8 !important;
            border-top: 1px solid #1e293b;
        }
        html.modo-oscuro #overlay,
        html.modo-oscuro .loading-overlay {
            background-color: rgba(15, 23, 42, 0.94) !important;
            color: #e2e8f0 !important;
        }
        html.modo-oscuro #loadingMessage h4 {
            color: #93c5fd !important;
        }
        html.modo-oscuro #loadingMessage p {
            color: #cbd5e1 !important;
        }
        /* SweetAlert2 en modo oscuro (sin afectar el visor de fotos) */
        html.modo-oscuro .swal2-popup:not(.pb-fullscreen-visor-popup) {
            background-color: #1e293b !important;
            color: #e2e8f0 !important;
            border: 1px solid #334155;
        }
        html.modo-oscuro .swal2-popup:not(.pb-fullscreen-visor-popup) .swal2-title,
        html.modo-oscuro .swal2-popup:not(.pb-fullscreen-visor-popup) .swal2-html-container {
            color: #e2e8f0 !important;
        }
        html.modo-oscuro .swal2-popup:not(.pb-fullscreen-visor-popup) .swal2-input,
        html.modo-oscuro .swal2-popup:not(.pb-fullscreen-visor-popup) .swal2-textarea,
        html.modo-oscuro .swal2-popup:not(.pb-fullscreen-visor-popup) .swal2-select {
            background-color: #0f172a !important;
            color: #e2e8f0 !important;
            border-color: #334155 !important;
        }
        html.modo-oscuro .swal2-popup:not(.pb-fullscreen-visor-popup) .swal2-validation-message {
            background-color: #0f172a !important;
            color: #fca5a5 !important;
        }
        /* Sobrescribir fondos blancos y textos oscuros inline dentro de modales SweetAlert2 */
        html.modo-oscuro .swal2-popup:not(.pb-fullscreen-visor-popup) [style*="background: white"],
        html.modo-oscuro .swal2-popup:not(.pb-fullscreen-visor-popup) [style*="background:white"],
        html.modo-oscuro .swal2-popup:not(.pb-fullscreen-visor-popup) [style*="background: #fff"],
        html.modo-oscuro .swal2-popup:not(.pb-fullscreen-visor-popup) [style*="background:#fff"],
        html.modo-oscuro .swal2-popup:not(.pb-fullscreen-visor-popup) [style*="background-color: white"],
        html.modo-oscuro .swal2-popup:not(.pb-fullscreen-visor-popup) [style*="background-color: #fff"],
        html.modo-oscuro .swal2-popup:not(.pb-fullscreen-visor-popup) [style*="background: #f8f9fa"],
        html.modo-oscuro .swal2-popup:not(.pb-fullscreen-visor-popup) [style*="background-color: #f8f9fa"] {
            background: #162032 !important;
            background-color: #162032 !important;
            border-color: #334155 !important;
        }
        html.modo-oscuro .swal2-popup:not(.pb-fullscreen-visor-popup) [style*="color: #2c3e50"],
        html.modo-oscuro .swal2-popup:not(.pb-fullscreen-visor-popup) [style*="color:#2c3e50"],
        html.modo-oscuro .swal2-popup:not(.pb-fullscreen-visor-popup) [style*="color: #333"],
        html.modo-oscuro .swal2-popup:not(.pb-fullscreen-visor-popup) [style*="color:#333"] {
            color: #e2e8f0 !important;
        }
        /* Bloques de evidencia unificados en modo oscuro */
        html.modo-oscuro .pb-evidencia-bloque {
            background-color: #1e293b !important;
            border-color: #334155 !important;
        }
        html.modo-oscuro .pb-evidencia-bloque.has-fotos {
            background-color: #0f172a !important;
            border-color: #475569 !important;
        }
        html.modo-oscuro .pb-evidencia-bloque.has-fotos .pb-evidencia-header {
            border-bottom-color: #334155 !important;
        }
        html.modo-oscuro .pb-evidencia-titulo {
            color: #e2e8f0 !important;
        }
        html.modo-oscuro .pb-evidencia-contador {
            background-color: #334155 !important;
            color: #cbd5e1 !important;
        }
        html.modo-oscuro .pb-evidencia-contador.activo {
            background-color: #3b82f6 !important;
            color: #ffffff !important;
        }
        html.modo-oscuro .pb-evidencia-dropzone {
            background-color: #162032 !important;
            border-color: #475569 !important;
            color: #cbd5e1 !important;
        }
        html.modo-oscuro .pb-evidencia-dropzone:hover {
            background-color: rgba(96, 165, 250, 0.12) !important;
            border-color: #60a5fa !important;
        }
        html.modo-oscuro .pb-evidencia-dropzone .pb-dz-titulo {
            color: #e2e8f0 !important;
        }
        html.modo-oscuro .pb-evidencia-dropzone .pb-dz-subtitulo {
            color: #94a3b8 !important;
        }
        /* Componente de firma unificado en modo oscuro (oscuro en pantalla, conserva tinta negra sobre blanco al exportar PDF/PNG) */
        html.modo-oscuro .pb-firma-card,
        html.modo-oscuro .firma-container,
        html.modo-oscuro .signature-section {
            background-color: #162032 !important;
            border-color: #334155 !important;
            color: #e2e8f0 !important;
        }
        html.modo-oscuro .pb-firma-card.valid-card {
            border-color: #10b981 !important;
            background-color: #132825 !important;
        }
        html.modo-oscuro .pb-firma-card.invalid-card {
            border-color: #ef4444 !important;
            background-color: #2a171c !important;
        }
        html.modo-oscuro .pb-firma-title {
            color: #e2e8f0 !important;
        }
        html.modo-oscuro .pb-firma-hint {
            color: #94a3b8 !important;
        }
        html.modo-oscuro .pb-firma-pill {
            background-color: #334155 !important;
            color: #cbd5e1 !important;
        }
        html.modo-oscuro .pb-firma-pill.valid {
            background-color: rgba(16, 185, 129, 0.2) !important;
            color: #6ee7b7 !important;
        }
        html.modo-oscuro .pb-firma-pill.invalid {
            background-color: rgba(239, 68, 68, 0.2) !important;
            color: #fca5a5 !important;
        }
        html.modo-oscuro .pb-firma-container {
            background-color: #0f172a !important;
            border-color: #475569 !important;
        }
        html.modo-oscuro .pb-firma-canvas,
        html.modo-oscuro #firmaCanvas,
        html.modo-oscuro #firmaCanvasColaborador,
        html.modo-oscuro #firmaCanvasPermiso,
        html.modo-oscuro #firmaCanvasCarnet,
        html.modo-oscuro #firmaCanvasEncuesta {
            background: #ffffff !important;
            border-color: #64748b !important;
            filter: invert(0.89) hue-rotate(180deg) contrast(1.06);
        }
        html.modo-oscuro .pb-firma-tool-btn,
        html.modo-oscuro .pb-firma-btn {
            background-color: #1e293b !important;
            color: #e2e8f0 !important;
            border-color: #475569 !important;
        }
        html.modo-oscuro .pb-firma-tool-btn:hover:not(:disabled),
        html.modo-oscuro .pb-firma-btn:hover:not(:disabled) {
            background-color: #334155 !important;
            color: #ffffff !important;
        }
        html.modo-oscuro .pb-firma-tool-btn.active {
            background-color: #2563eb !important;
            color: #ffffff !important;
            border-color: #60a5fa !important;
        }
        /* Rating options / Evaluación de desempeño */
        html.modo-oscuro .rating-item {
            background-color: #1e293b !important;
            border-color: #334155 !important;
            color: #e2e8f0 !important;
        }
        html.modo-oscuro .rating-options label {
            background-color: #0f172a !important;
            color: #cbd5e1 !important;
            border-color: #334155 !important;
        }
        html.modo-oscuro .rating-options input[value="2"] + label {
            border-color: #22c55e !important;
            color: #86efac !important;
        }
        html.modo-oscuro .rating-options input[value="1"] + label {
            border-color: #eab308 !important;
            color: #fde047 !important;
        }
        html.modo-oscuro .rating-options input[value="0"] + label {
            border-color: #ef4444 !important;
            color: #fca5a5 !important;
        }
        html.modo-oscuro .rating-options input[value="2"]:hover + label {
            background-color: rgba(34, 197, 94, 0.16) !important;
        }
        html.modo-oscuro .rating-options input[value="1"]:hover + label {
            background-color: rgba(234, 179, 8, 0.16) !important;
        }
        html.modo-oscuro .rating-options input[value="0"]:hover + label {
            background-color: rgba(239, 68, 68, 0.16) !important;
        }
        html.modo-oscuro .rating-options input[value="2"]:checked + label {
            background-color: #16a34a !important;
            border-color: #22c55e !important;
            color: #ffffff !important;
        }
        html.modo-oscuro .rating-options input[value="1"]:checked + label {
            background-color: #ca8a04 !important;
            border-color: #eab308 !important;
            color: #ffffff !important;
        }
        html.modo-oscuro .rating-options input[value="0"]:checked + label {
            background-color: #dc2626 !important;
            border-color: #ef4444 !important;
            color: #ffffff !important;
        }
        html.modo-oscuro .pb-edit-colab-popup input,
        html.modo-oscuro .pb-edit-colab-popup select {
            background-color: #0f172a !important;
            color: #e2e8f0 !important;
            border-color: #334155 !important;
        }
        html.modo-oscuro .pb-edit-colab-popup label {
            color: #cbd5e1 !important;
        }
        html.modo-oscuro .pb-edit-colab-popup .pb-edit-divider-label {
            background: #1e293b !important;
            color: #94a3b8 !important;
        }
    `;

    function getStoredTheme() {
        try {
            const raw = localStorage.getItem(THEME_STORAGE_KEY);
            if (raw && THEME_VALID.includes(raw)) return raw;
            // Migrar preferencia previa de Reporte de Supervisión si existiera
            const legacy = localStorage.getItem('supervisionAppConfig');
            if (legacy) {
                const parsed = JSON.parse(legacy);
                if (parsed && THEME_VALID.includes(parsed.tema)) {
                    localStorage.setItem(THEME_STORAGE_KEY, parsed.tema);
                    return parsed.tema;
                }
            }
        } catch {}
        return 'auto';
    }

    function resolveThemeIsDark(mode) {
        if (mode === 'oscuro') return true;
        if (mode === 'claro') return false;
        try {
            return !!(global.matchMedia && global.matchMedia('(prefers-color-scheme: dark)').matches);
        } catch {
            return false;
        }
    }

    const GLOBAL_VIEWPORT_SAFE_AREA_CSS = `
        html {
            scroll-padding-bottom: env(safe-area-inset-bottom, 0px);
        }
        @supports (height: 100dvh) {
            .modal-fullscreen {
                height: 100dvh;
            }
        }
    `;

    function applyThemeToDocument(targetDoc, mode) {
        if (!targetDoc) return;
        const esOscuro = resolveThemeIsDark(mode);
        ensureStyleInDoc(targetDoc, 'pb-global-viewport-style', GLOBAL_VIEWPORT_SAFE_AREA_CSS);
        ensureStyleInDoc(targetDoc, 'pb-global-dark-theme-style', GLOBAL_DARK_THEME_CSS);
        if (targetDoc.documentElement) {
            targetDoc.documentElement.classList.toggle('modo-oscuro', esOscuro);
            targetDoc.documentElement.setAttribute('data-pb-theme', esOscuro ? 'oscuro' : 'claro');
            targetDoc.documentElement.style.backgroundColor = esOscuro ? '#0f172a' : '';
            targetDoc.documentElement.style.colorScheme = esOscuro ? 'dark' : '';
        }
        if (targetDoc.body) {
            targetDoc.body.classList.toggle('modo-oscuro', esOscuro);
        }
        try {
            const metaTheme = targetDoc.querySelector('meta[name="theme-color"]');
            if (metaTheme) {
                metaTheme.setAttribute('content', esOscuro ? '#0f172a' : '#2C73D2');
            }
        } catch {}
    }

    function applyGlobalTheme(explicitMode) {
        const mode = (explicitMode && THEME_VALID.includes(explicitMode)) ? explicitMode : getStoredTheme();
        const esOscuro = resolveThemeIsDark(mode);
        if (typeof document !== 'undefined') {
            applyThemeToDocument(document, mode);
            try {
                document.querySelectorAll('iframe').forEach((ifr) => {
                    try {
                        if (ifr.contentWindow && ifr.contentWindow.document) {
                            applyThemeToDocument(ifr.contentWindow.document, mode);
                        }
                    } catch {
                        try {
                            if (ifr.contentWindow) {
                                ifr.contentWindow.postMessage({ tipo: 'PB_THEME_SYNC', mode }, '*');
                            }
                        } catch {}
                    }
                });
            } catch {}
        }
        _themeListeners.forEach((cb) => {
            try { cb({ mode, isDark: esOscuro }); } catch {}
        });
        return { mode, isDark: esOscuro };
    }

    function setGlobalTheme(mode) {
        const clean = THEME_VALID.includes(mode) ? mode : 'auto';
        try { localStorage.setItem(THEME_STORAGE_KEY, clean); } catch {}
        return applyGlobalTheme(clean);
    }

    function onThemeChange(cb) {
        if (typeof cb === 'function') _themeListeners.add(cb);
        return () => _themeListeners.delete(cb);
    }

    if (typeof document !== 'undefined') {
        applyGlobalTheme();
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', () => applyGlobalTheme(), { once: true });
        }
        try {
            if (global.matchMedia) {
                _themeMql = global.matchMedia('(prefers-color-scheme: dark)');
                const onMediaChange = () => {
                    if (getStoredTheme() === 'auto') applyGlobalTheme('auto');
                };
                if (typeof _themeMql.addEventListener === 'function') {
                    _themeMql.addEventListener('change', onMediaChange);
                } else if (typeof _themeMql.addListener === 'function') {
                    _themeMql.addListener(onMediaChange);
                }
            }
        } catch {}
        try {
            global.addEventListener('storage', (ev) => {
                if (ev.key === THEME_STORAGE_KEY) applyGlobalTheme();
            });
        } catch {}
        try {
            global.addEventListener('message', (ev) => {
                if (!ev.data || !ev.data.tipo) return;
                if (ev.data.tipo === 'PB_THEME_SYNC' && THEME_VALID.includes(ev.data.mode)) {
                    applyGlobalTheme(ev.data.mode);
                } else if (ev.data.tipo === 'PB_OPEN_PHOTO_VIEWER' && (!global.parent || global.parent === global)) {
                    // Fallback global para páginas contenedoras que no gestionen este mensaje explícitamente
                    if (!global.__pbEsPaginaPrincipal) {
                        openPhotoViewer(
                            ev.data.fotos || [],
                            ev.data.indice || 0,
                            ev.data.titulo || 'Vista Previa',
                            Object.assign({ useNativeOverlay: true, _fromChildMessage: true }, ev.data.opts || {})
                        );
                    }
                }
            });
        } catch {}
    }

    // =========================================================================
    // 10. CACHÉ COMPARTIDA DE COLABORADORES ACTIVOS (PibrisaEmployees)
    //     Reutiliza PisosBrillantesDB (IndexedDB de Gestión de Empleados) y
    //     localStorage['pibrisa_activos_cache'] (sincronizado en index.html)
    //     para carga instantánea sin bloqueos + actualización silenciosa.
    // =========================================================================
    const EMP_LS_KEY = 'pibrisa_activos_cache';
    const EMP_IDB_NAME = 'PisosBrillantesDB';
    const EMP_IDB_STORE = 'datos_cache';

    function readEmpleadosFromIDB() {
        return new Promise((resolve) => {
            try {
                if (typeof indexedDB === 'undefined') return resolve(null);
                const req = indexedDB.open(EMP_IDB_NAME, 1);
                req.onupgradeneeded = (ev) => {
                    const db = ev.target.result;
                    if (!db.objectStoreNames.contains(EMP_IDB_STORE)) {
                        db.createObjectStore(EMP_IDB_STORE, { keyPath: 'clave' });
                    }
                    if (!db.objectStoreNames.contains('cola_pendientes')) {
                        const st = db.createObjectStore('cola_pendientes', { keyPath: 'id', autoIncrement: true });
                        st.createIndex('timestamp', 'timestamp', { unique: false });
                    }
                };
                req.onsuccess = (ev) => {
                    const db = ev.target.result;
                    try {
                        if (!db.objectStoreNames.contains(EMP_IDB_STORE)) {
                            db.close();
                            return resolve(null);
                        }
                        const tx = db.transaction([EMP_IDB_STORE], 'readonly');
                        const getReq = tx.objectStore(EMP_IDB_STORE).get('principal');
                        getReq.onsuccess = () => {
                            const reg = getReq.result;
                            db.close();
                            if (reg && reg.datos && Array.isArray(reg.datos.activos) && reg.datos.activos.length > 0) {
                                resolve({
                                    activos: reg.datos.activos,
                                    disciplina: Array.isArray(reg.datos.disciplina) ? reg.datos.disciplina : [],
                                    timestamp: reg.updatedAt ? Date.parse(reg.updatedAt) || 0 : 0,
                                    source: 'idb'
                                });
                            } else {
                                resolve(null);
                            }
                        };
                        getReq.onerror = () => { db.close(); resolve(null); };
                    } catch {
                        try { db.close(); } catch {}
                        resolve(null);
                    }
                };
                req.onerror = () => resolve(null);
            } catch {
                resolve(null);
            }
        });
    }

    function readEmpleadosFromLS() {
        try {
            const raw = localStorage.getItem(EMP_LS_KEY);
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            if (parsed && Array.isArray(parsed.activos) && parsed.activos.length > 0) {
                return {
                    activos: parsed.activos,
                    disciplina: Array.isArray(parsed.disciplina) ? parsed.disciplina : [],
                    timestamp: Number(parsed.timestamp) || 0,
                    source: 'ls'
                };
            }
        } catch {}
        return null;
    }

    function normalizeEmpId(val) {
        return String(val || '').replace(/\D/g, '');
    }

    function broadcastEmpCacheUpdate() {
        try {
            if (typeof BroadcastChannel !== 'undefined') {
                const ch = new BroadcastChannel('pb_sync_channel');
                ch.postMessage({
                    tipo: 'PB_DB_EVENT',
                    evento: 'cache_actualizado',
                    detalle: {},
                    origen: (typeof location !== 'undefined' && location.pathname) ? location.pathname : ''
                });
                ch.close();
            }
        } catch {}
    }

    function clearPerfilCaches() {
        try {
            const keysToClear = [];
            for (let i = 0; i < localStorage.length; i++) {
                const k = localStorage.key(i);
                if (k && k.startsWith('pibrisa_mi_perfil_')) keysToClear.push(k);
            }
            keysToClear.forEach((k) => localStorage.removeItem(k));
        } catch {}
    }

    function syncEmpleadosToIDB(activos, disciplina, rawData) {
        return new Promise((resolve) => {
            try {
                if (typeof indexedDB === 'undefined' || !Array.isArray(activos) || activos.length === 0) {
                    return resolve(false);
                }
                const req = indexedDB.open(EMP_IDB_NAME, 1);
                req.onupgradeneeded = (ev) => {
                    const db = ev.target.result;
                    if (!db.objectStoreNames.contains(EMP_IDB_STORE)) {
                        db.createObjectStore(EMP_IDB_STORE, { keyPath: 'clave' });
                    }
                    if (!db.objectStoreNames.contains('cola_pendientes')) {
                        const st = db.createObjectStore('cola_pendientes', { keyPath: 'id', autoIncrement: true });
                        st.createIndex('timestamp', 'timestamp', { unique: false });
                    }
                };
                req.onsuccess = (ev) => {
                    const db = ev.target.result;
                    try {
                        if (!db.objectStoreNames.contains(EMP_IDB_STORE)) {
                            db.close();
                            return resolve(false);
                        }
                        const tx = db.transaction([EMP_IDB_STORE], 'readwrite');
                        const store = tx.objectStore(EMP_IDB_STORE);
                        const getReq = store.get('principal');
                        getReq.onsuccess = () => {
                            const existing = (getReq.result && getReq.result.datos) ? getReq.result.datos : {};
                            const raw = (rawData && typeof rawData === 'object') ? rawData : {};
                            const merged = {
                                ...existing,
                                activos: activos,
                                ingresos: Array.isArray(raw.ingresos) ? raw.ingresos : (Array.isArray(existing.ingresos) ? existing.ingresos : []),
                                egresos: Array.isArray(raw.egresos) ? raw.egresos : (Array.isArray(existing.egresos) ? existing.egresos : []),
                                ausencias: Array.isArray(raw.ausencias) ? raw.ausencias : (Array.isArray(existing.ausencias) ? existing.ausencias : []),
                                disciplina: Array.isArray(disciplina)
                                    ? disciplina
                                    : (Array.isArray(raw.disciplina) ? raw.disciplina : (Array.isArray(existing.disciplina) ? existing.disciplina : [])),
                                evaluaciones: Array.isArray(raw.evaluaciones) ? raw.evaluaciones : (Array.isArray(existing.evaluaciones) ? existing.evaluaciones : []),
                                incidentes: Array.isArray(raw.incidentes) ? raw.incidentes : (Array.isArray(existing.incidentes) ? existing.incidentes : []),
                                horasExtras: Array.isArray(raw.horasExtras) ? raw.horasExtras : (Array.isArray(existing.horasExtras) ? existing.horasExtras : []),
                                asistencia: Array.isArray(raw.asistencia) ? raw.asistencia : (Array.isArray(existing.asistencia) ? existing.asistencia : [])
                            };
                            const putReq = store.put({
                                clave: 'principal',
                                datos: merged,
                                updatedAt: new Date().toISOString()
                            });
                            putReq.onsuccess = () => {
                                broadcastEmpCacheUpdate();
                                resolve(true);
                            };
                            putReq.onerror = () => resolve(false);
                        };
                        getReq.onerror = () => resolve(false);
                        tx.oncomplete = () => { try { db.close(); } catch {} };
                        tx.onerror = () => { try { db.close(); } catch {} };
                    } catch {
                        try { db.close(); } catch {}
                        resolve(false);
                    }
                };
                req.onerror = () => resolve(false);
            } catch {
                resolve(false);
            }
        });
    }

    function saveEmpleadosCache(activos, disciplina, opts) {
        const options = opts || {};
        try {
            if (!Array.isArray(activos) || activos.length === 0) return;
            const today = getCurrentDateInHonduras().format('YYYY-MM-DD');
            const prev = readEmpleadosFromLS();
            const discFinal = Array.isArray(disciplina)
                ? disciplina
                : (options.raw && Array.isArray(options.raw.disciplina)
                    ? options.raw.disciplina
                    : ((prev && prev.disciplina) || []));
            const payload = {
                fecha: today,
                timestamp: Date.now(),
                activos,
                disciplina: discFinal
            };
            localStorage.setItem(EMP_LS_KEY, JSON.stringify(payload));
            if (!options.keepPerfilCache) {
                clearPerfilCaches();
            }
            if (!options.skipIDB) {
                syncEmpleadosToIDB(activos, discFinal, options.raw);
            }
        } catch {}
    }

    function updateSingleColaborador(perfilActualizado) {
        if (!perfilActualizado || typeof perfilActualizado !== 'object') return Promise.resolve(false);
        const idObj = normalizeEmpId(perfilActualizado.identidad);
        const nombreObj = String(perfilActualizado.nombre || '').trim().toLowerCase();
        if (!idObj && !nombreObj) return Promise.resolve(false);

        const matchFn = (c) => {
            if (!c) return false;
            if (idObj && normalizeEmpId(c.identidad) === idObj) return true;
            if (!idObj && nombreObj && String(c.nombre || '').trim().toLowerCase() === nombreObj) return true;
            return false;
        };

        // 1. Actualizar localStorage (Index y formularios)
        try {
            const raw = localStorage.getItem(EMP_LS_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && Array.isArray(parsed.activos)) {
                    const idx = parsed.activos.findIndex(matchFn);
                    if (idx >= 0) {
                        parsed.activos[idx] = { ...parsed.activos[idx], ...perfilActualizado };
                        parsed.timestamp = Date.now();
                        parsed.fecha = getCurrentDateInHonduras().format('YYYY-MM-DD');
                        localStorage.setItem(EMP_LS_KEY, JSON.stringify(parsed));
                    }
                }
            }
        } catch {}

        // 2. Actualizar IndexedDB (Gestión de Empleados)
        return new Promise((resolve) => {
            try {
                if (typeof indexedDB === 'undefined') return resolve(false);
                const req = indexedDB.open(EMP_IDB_NAME, 1);
                req.onupgradeneeded = (ev) => {
                    const db = ev.target.result;
                    if (!db.objectStoreNames.contains(EMP_IDB_STORE)) {
                        db.createObjectStore(EMP_IDB_STORE, { keyPath: 'clave' });
                    }
                    if (!db.objectStoreNames.contains('cola_pendientes')) {
                        const st = db.createObjectStore('cola_pendientes', { keyPath: 'id', autoIncrement: true });
                        st.createIndex('timestamp', 'timestamp', { unique: false });
                    }
                };
                req.onsuccess = (ev) => {
                    const db = ev.target.result;
                    try {
                        if (!db.objectStoreNames.contains(EMP_IDB_STORE)) {
                            db.close();
                            return resolve(false);
                        }
                        const tx = db.transaction([EMP_IDB_STORE], 'readwrite');
                        const store = tx.objectStore(EMP_IDB_STORE);
                        const getReq = store.get('principal');
                        getReq.onsuccess = () => {
                            const reg = getReq.result;
                            if (!reg || !reg.datos || !Array.isArray(reg.datos.activos)) {
                                return resolve(false);
                            }
                            const idx = reg.datos.activos.findIndex(matchFn);
                            if (idx >= 0) {
                                reg.datos.activos[idx] = { ...reg.datos.activos[idx], ...perfilActualizado };
                                reg.updatedAt = new Date().toISOString();
                                const putReq = store.put(reg);
                                putReq.onsuccess = () => {
                                    broadcastEmpCacheUpdate();
                                    resolve(true);
                                };
                                putReq.onerror = () => resolve(false);
                            } else {
                                resolve(false);
                            }
                        };
                        getReq.onerror = () => resolve(false);
                        tx.oncomplete = () => { try { db.close(); } catch {} };
                        tx.onerror = () => { try { db.close(); } catch {} };
                    } catch {
                        try { db.close(); } catch {}
                        resolve(false);
                    }
                };
                req.onerror = () => resolve(false);
            } catch {
                resolve(false);
            }
        });
    }

    async function getLocalActivos() {
        const [idbData, lsData] = await Promise.all([
            readEmpleadosFromIDB(),
            Promise.resolve(readEmpleadosFromLS())
        ]);
        if (idbData && lsData) {
            const newest = (idbData.timestamp >= lsData.timestamp) ? idbData : lsData;
            return {
                activos: newest.activos,
                disciplina: (newest.disciplina && newest.disciplina.length > 0)
                    ? newest.disciplina
                    : (idbData.disciplina || lsData.disciplina || []),
                timestamp: newest.timestamp,
                source: newest.source
            };
        }
        return idbData || lsData || { activos: [], disciplina: [], timestamp: 0, source: 'empty' };
    }

    async function loadActivos(options) {
        const opts = options || {};
        const maxAgeMs = typeof opts.maxAgeMs === 'number' ? opts.maxAgeMs : 10 * 60 * 1000;
        const onUpdate = typeof opts.onUpdate === 'function' ? opts.onUpdate : null;
        const forceRefresh = !!opts.forceRefresh;
        const url = opts.url || (global.PIBRISA_ENDPOINTS && global.PIBRISA_ENDPOINTS.EMPLEADOS_OBTENER) || '';

        const local = await getLocalActivos();
        const hasLocal = Array.isArray(local.activos) && local.activos.length > 0;

        const fetchRemote = async () => {
            if (!url || (typeof navigator !== 'undefined' && navigator.onLine === false)) return null;
            const resp = await fetchWithTimeout(url + (url.includes('?') ? '&' : '?') + 't=' + Date.now(), {
                credentials: 'omit',
                redirect: 'follow',
                cache: 'no-store'
            }, DEFAULT_GET_TIMEOUT_MS);
            if (!resp.ok) throw new Error('HTTP ' + resp.status);
            const data = await resp.json();
            if (data && Array.isArray(data.activos)) {
                const activos = data.activos;
                const disciplina = Array.isArray(data.disciplina) ? data.disciplina : [];
                saveEmpleadosCache(activos, disciplina, { raw: data });
                return { activos, disciplina, timestamp: Date.now(), source: 'remote', raw: data };
            }
            return null;
        };

        if (hasLocal && !forceRefresh) {
            if (onUpdate) {
                try { onUpdate(local); } catch {}
            }
            const stale = !local.timestamp || (Date.now() - local.timestamp) > maxAgeMs;
            if (stale && url) {
                fetchRemote().then((fresh) => {
                    if (fresh && fresh.activos.length > 0 && onUpdate) {
                        try { onUpdate(fresh); } catch {}
                    }
                }).catch(() => {});
            }
            return local;
        }

        try {
            const fresh = await fetchRemote();
            if (fresh && fresh.activos.length > 0) {
                if (onUpdate) {
                    try { onUpdate(fresh); } catch {}
                }
                return fresh;
            }
        } catch (err) {
            if (hasLocal) return local;
            throw err;
        }
        return local;
    }

    // Exportar API global
    global.PibrisaAuth = {
        DB_AUTH_NAME,
        DB_AUTH_VERSION,
        STORE_AUTH,
        SESSION_KEY,
        FALLBACK_LS_KEY,
        AUTH_ERROR_KEY,
        ACCESS_NOTICE_KEY,
        abrirDB: abrirDBAuth,
        guardarSesion: guardarSesionAuth,
        obtenerSesion: obtenerSesionAuth,
        cerrarSesion: cerrarSesionAuth,
        hashIdentidad,
        hashClaveAdmin,
        verifyAdminPassword,
        isAdminSessionActive,
        isMasterIdentity,
        isMasterSession,
        isCollaboratorLoginEnabled,
        getCurrentRelativePath,
        normalizeRelativePath,
        isPathAllowedForCollaborator,
        filterMenuByRole,
        validarSesionServidor,
        requireSession
    };

    global.PibrisaDate = {
        TIMEZONE: TZ_HONDURAS,
        now: getCurrentDateInHonduras,
        parseFechaNacimiento: parseFechaNacimientoHonduras
    };

    global.PibrisaNet = {
        DEFAULT_GET_TIMEOUT_MS,
        DEFAULT_POST_TIMEOUT_MS,
        fetchWithTimeout,
        rawFetch: _rawFetch
    };

    global.PibrisaCache = {
        fetchJSON,
        clear: clearCache
    };

    global.PibrisaSec = {
        escapeHtml,
        safeUrl,
        safeImageUrl
    };

    global.PibrisaDraft = {
        attach: attachDraft,
        clear: clearDraft,
        has: (key, maxAgeHours) => !!readDraft(key, maxAgeHours)
    };

    global.PibrisaUI = {
        openPhotoViewer,
        normalizeImageUrl,
        ensureEvidenceStyles,
        syncEvidenceBlock,
        bindEvidenceDropzone
    };

    global.PibrisaSignature = {
        create: createSignaturePad,
        get: getSignaturePad,
        isBlank: isSignatureCanvasBlank
    };

    global.PibrisaTheme = {
        STORAGE_KEY: THEME_STORAGE_KEY,
        get: getStoredTheme,
        set: setGlobalTheme,
        isDark: () => resolveThemeIsDark(getStoredTheme()),
        apply: applyGlobalTheme,
        onChange: onThemeChange
    };

    global.PibrisaEmployees = {
        LS_KEY: EMP_LS_KEY,
        getLocalActivos,
        loadActivos,
        saveLocalActivos: saveEmpleadosCache,
        updateSingleColaborador
    };

    global.PibrisaSW = {
        forzarActualizacion: forzarActualizacionApp
    };
})(window);

