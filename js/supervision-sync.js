// =========================================================================
// PIBRISA — MOTOR GLOBAL DE SINCRONIZACIÓN AUTOMÁTICA DE REPORTES
// -------------------------------------------------------------------------
// Funciona desde CUALQUIER página del módulo de Supervisión (Menú, Reporte,
// Revisión de Supervisiones, Seguimiento de Hallazgos, Programación, Editor)
// y coordina con sw-index.js (Background Sync) para garantizar que:
//   1. Todo reporte se suba primero a Google Drive + Google Sheets con URL PDF.
//   2. Nunca quede un reporte en Firebase sin su archivo PDF confirmado.
//   3. Si una sincronización falla o se interrumpe, se reintente internamente
//      con backoff progresivo, bloqueo entre pestañas y auto-reparación.
// =========================================================================

window.SUPERVISION_SYNC = (function () {
    'use strict';

    const DB_NAME = 'SupervisionImageDB';
    const DB_VERSION = 3;
    const STORE_IMAGES = 'images';
    const STORE_PENDING = 'pending_reports';
    const STORE_SESSION = 'sessionData';
    const ENDPOINT_SESSION_KEY = 'sync_endpoint_url';

    const LOCK_NAME = 'pibrisa_sup_sync_lock_v1';
    const LOCK_STORAGE_KEY = 'pibrisa_sup_sync_lease_v1';
    const LOCK_LEASE_MS = 180000;
    const BROADCAST_CHANNEL_NAME = 'pibrisa_sup_sync_v1';
    const EDITING_PENDING_KEY = 'pibrisa_editing_pending_id';
    const BG_SYNC_TAG = 'pibrisa-sync-reportes';
    const HEAL_LAST_CHECK_KEY = 'pibrisa_sup_heal_check_v1';
    const HEAL_CHECK_INTERVAL_MS = 10 * 60 * 1000;
    const HEAL_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

    // Backoff progresivo tras fallo (ms): 15s, 30s, 60s, 2m, 5m
    const RETRY_BACKOFF_MS = [15000, 30000, 60000, 120000, 300000];
    const UPLOAD_TIMEOUT_MS = 120000;

    let _dbPromise = null;
    let _running = false;
    let _currentItemId = null;
    let _currentPhase = '';
    let _retryTimer = null;
    let _debounceTimer = null;
    let _lastVisibilityCheck = 0;
    let _healInFlight = false;
    let _inited = false;
    let _bc = null;
    const _tabId = `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

    function normTxtMatch(v) {
        return String(v || '')
            .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
            .trim().toLowerCase().replace(/\s+/g, ' ');
    }

    function esUrlHttp(v) {
        return /^https?:\/\//i.test(String(v || '').trim());
    }

    function extraerPdfUrlDeRespuesta(parsed) {
        if (!parsed || typeof parsed !== 'object') return '';
        const candidates = [
            parsed.pdfUrl,
            parsed.fileUrl,
            parsed.url,
            parsed.urlPdf,
            parsed.enlace,
            parsed.link,
            parsed.driveUrl,
            parsed.data && parsed.data.pdfUrl,
            parsed.data && parsed.data.fileUrl,
            parsed.data && parsed.data.url,
            parsed.data && parsed.data.urlPdf,
            parsed.data && parsed.data.enlace
        ];
        for (const c of candidates) {
            const s = String(c || '').trim();
            if (esUrlHttp(s)) return s;
        }
        return '';
    }

    function extraerHallazgosDriveDeRespuesta(parsed) {
        if (!parsed || typeof parsed !== 'object') return [];
        if (Array.isArray(parsed.hallazgosDetalle)) return parsed.hallazgosDetalle;
        if (Array.isArray(parsed.hallazgos)) return parsed.hallazgos;
        if (parsed.data && Array.isArray(parsed.data.hallazgosDetalle)) return parsed.data.hallazgosDetalle;
        if (parsed.data && Array.isArray(parsed.data.hallazgos)) return parsed.data.hallazgos;
        return [];
    }

    function generarReporteIdFallback() {
        const now = new Date();
        const pad = (n) => String(n).padStart(2, '0');
        const ts = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
        const rand = Math.random().toString(36).substring(2, 7).toUpperCase();
        return `SUP-${ts}-${rand}`;
    }

    function normalizarFechaIso(rawFecha) {
        const rawF = String(rawFecha || '').trim();
        const mDm = rawF.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
        if (mDm) {
            return `${mDm[3]}-${mDm[2].padStart(2, '0')}-${mDm[1].padStart(2, '0')}`;
        }
        if (/^\d{4}-\d{2}-\d{2}/.test(rawF)) {
            return rawF.slice(0, 10);
        }
        const hoyNow = new Date();
        return `${hoyNow.getFullYear()}-${String(hoyNow.getMonth() + 1).padStart(2, '0')}-${String(hoyNow.getDate()).padStart(2, '0')}`;
    }

    function obtenerEndpointEnvio() {
        return (window.PIBRISA_ENDPOINTS && window.PIBRISA_ENDPOINTS.SUPERVISION_ENVIAR) || '';
    }

    function estaOnline() {
        return typeof navigator === 'undefined' || navigator.onLine !== false;
    }

    function tieneSesionActivaLocal() {
        try {
            if (window.SUPERVISION_AUTH && typeof window.SUPERVISION_AUTH.getSession === 'function') {
                const s = window.SUPERVISION_AUTH.getSession();
                if (!s || !s.uid) return false;
                if (s.role === 'cliente' || s.role === 'capital_humano') return false;
                return true;
            }
        } catch (_) {}
        return false;
    }

    function getEditingPendingId() {
        try {
            const raw = sessionStorage.getItem(EDITING_PENDING_KEY);
            const n = parseInt(raw || '', 10);
            return Number.isFinite(n) && n > 0 ? n : null;
        } catch (_) {
            return null;
        }
    }

    function setEditingPendingId(id) {
        try {
            const n = parseInt(id, 10);
            if (Number.isFinite(n) && n > 0) {
                sessionStorage.setItem(EDITING_PENDING_KEY, String(n));
            } else {
                sessionStorage.removeItem(EDITING_PENDING_KEY);
            }
        } catch (_) {}
    }

    // =========================================================================
    // INDEXEDDB (COMPARTIDO CON REPORTE DE SUPERVISIÓN Y SW)
    // =========================================================================

    function openDB() {
        if (typeof indexedDB === 'undefined') {
            return Promise.reject(new Error('IndexedDB no disponible'));
        }
        if (_dbPromise) return _dbPromise;
        _dbPromise = new Promise((resolve, reject) => {
            try {
                const req = indexedDB.open(DB_NAME, DB_VERSION);
                req.onupgradeneeded = function (event) {
                    const idb = event.target.result;
                    if (!idb.objectStoreNames.contains(STORE_IMAGES)) {
                        idb.createObjectStore(STORE_IMAGES, { keyPath: 'id', autoIncrement: true });
                    }
                    if (!idb.objectStoreNames.contains(STORE_PENDING)) {
                        idb.createObjectStore(STORE_PENDING, { keyPath: 'id', autoIncrement: true });
                    }
                    if (!idb.objectStoreNames.contains(STORE_SESSION)) {
                        idb.createObjectStore(STORE_SESSION, { keyPath: 'id' });
                    }
                };
                req.onsuccess = function (event) {
                    const idb = event.target.result;
                    idb.onversionchange = () => {
                        try { idb.close(); } catch (_) {}
                        _dbPromise = null;
                    };
                    resolve(idb);
                };
                req.onerror = function (event) {
                    _dbPromise = null;
                    reject(event.target.error || new Error('Error abriendo SupervisionImageDB'));
                };
            } catch (err) {
                _dbPromise = null;
                reject(err);
            }
        });
        return _dbPromise;
    }

    async function persistirEndpointParaSW() {
        const endpoint = obtenerEndpointEnvio();
        if (!endpoint) return;
        try {
            const idb = await openDB();
            await new Promise((resolve) => {
                const tx = idb.transaction([STORE_SESSION], 'readwrite');
                tx.objectStore(STORE_SESSION).put({ id: ENDPOINT_SESSION_KEY, data: endpoint });
                tx.oncomplete = () => resolve();
                tx.onerror = () => resolve();
                tx.onabort = () => resolve();
            });
        } catch (_) {}
    }

    async function listarTodos() {
        try {
            const idb = await openDB();
            return await new Promise((resolve, reject) => {
                const tx = idb.transaction([STORE_PENDING], 'readonly');
                const req = tx.objectStore(STORE_PENDING).getAll();
                req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
                req.onerror = (e) => reject(e.target.error);
            });
        } catch (_) {
            return [];
        }
    }

    async function listarPendientes() {
        const todos = await listarTodos();
        return todos
            .filter(r => r && r.estado === 'pendiente')
            .sort((a, b) => (a.creadoEn || 0) - (b.creadoEn || 0));
    }

    async function obtenerPorId(id) {
        const numId = parseInt(id, 10);
        if (!Number.isFinite(numId)) return null;
        try {
            const idb = await openDB();
            return await new Promise((resolve) => {
                const tx = idb.transaction([STORE_PENDING], 'readonly');
                const req = tx.objectStore(STORE_PENDING).get(numId);
                req.onsuccess = () => resolve(req.result || null);
                req.onerror = () => resolve(null);
            });
        } catch (_) {
            return null;
        }
    }

    async function obtenerMapaLocalPorReporteId() {
        const todos = await listarTodos();
        const map = new Map();
        todos.forEach((r) => {
            const rid = String((r && r.reporteId) || '').trim();
            if (!rid) return;
            const prev = map.get(rid);
            if (!prev || (r.estado === 'pendiente' && prev.estado !== 'pendiente')) {
                map.set(rid, r);
            }
        });
        return map;
    }

    async function actualizarRegistro(record) {
        if (!record || !record.id) return false;
        const idb = await openDB();
        return await new Promise((resolve, reject) => {
            const tx = idb.transaction([STORE_PENDING], 'readwrite');
            tx.objectStore(STORE_PENDING).put(record);
            tx.oncomplete = () => resolve(true);
            tx.onerror = (e) => reject(e.target.error);
            tx.onabort = (e) => reject(e.target.error);
        });
    }

    async function marcarRegistroComoSincronizado(id, extra = null) {
        const idb = await openDB();
        return await new Promise((resolve, reject) => {
            const tx = idb.transaction([STORE_PENDING], 'readwrite');
            const store = tx.objectStore(STORE_PENDING);
            const getReq = store.get(id);
            getReq.onsuccess = () => {
                const data = getReq.result;
                if (data) {
                    data.estado = 'sincronizado';
                    data.sincronizadoEn = Date.now();
                    delete data.formSnapshot;
                    delete data.snapshotImages;
                    delete data.driveSyncOk;
                    delete data.drivePdfUrl;
                    delete data.driveHallazgosDetalle;
                    delete data.syncError;
                    delete data.syncAttempts;
                    delete data.nextRetryAt;
                    delete data.lastAttemptAt;
                    delete data.reparacionPdf;
                    if (extra && typeof extra === 'object') {
                        if (extra.reporteId) data.reporteId = extra.reporteId;
                        if (extra.pdfUrl) data.pdfUrl = extra.pdfUrl;
                    }
                    store.put(data);
                }
            };
            tx.oncomplete = () => resolve(true);
            tx.onerror = (e) => reject(e.target.error);
            tx.onabort = (e) => reject(e.target.error);
        });
    }

    async function marcarErrorEnRegistro(id, errMsg) {
        try {
            const rec = await obtenerPorId(id);
            if (!rec || rec.estado !== 'pendiente') return;
            const attempts = (Number(rec.syncAttempts) || 0) + 1;
            const idx = Math.min(attempts - 1, RETRY_BACKOFF_MS.length - 1);
            const delayMs = RETRY_BACKOFF_MS[idx];
            rec.syncAttempts = attempts;
            rec.lastAttemptAt = Date.now();
            rec.nextRetryAt = Date.now() + delayMs;
            rec.syncError = String(errMsg || 'Error de conexión').slice(0, 240);
            await actualizarRegistro(rec);
        } catch (_) {}
    }

    // =========================================================================
    // COMUNICACIÓN ENTRE PESTAÑAS + EVENTOS GLOBALES
    // =========================================================================

    function emitirEventoLocal(name, detail) {
        try {
            window.dispatchEvent(new CustomEvent(name, { detail: detail || {} }));
        } catch (_) {}
    }

    function difundirMensaje(msg) {
        try {
            if (_bc) _bc.postMessage({ ...msg, from: _tabId, ts: Date.now() });
        } catch (_) {}
        try {
            localStorage.setItem('pibrisa_sup_sync_evt_v1', JSON.stringify({ ...msg, from: _tabId, ts: Date.now() }));
        } catch (_) {}
    }

    async function emitirEstadoActual(extra = {}) {
        const pendientes = await listarPendientes();
        const conError = pendientes.filter(r => r.syncError && (Number(r.syncAttempts) || 0) > 0).length;
        const payload = {
            pendientes: pendientes.length,
            conError,
            sincronizando: _running,
            currentItemId: _currentItemId,
            phase: _currentPhase,
            online: estaOnline(),
            ...extra
        };
        emitirEventoLocal('pibrisa:sync-estado', payload);
        return payload;
    }

    // =========================================================================
    // BLOQUEO EXCLUSIVO ENTRE PESTAÑAS (EVITA SUBIDAS DUPLICADAS)
    // =========================================================================

    function acquireStorageLease() {
        try {
            const now = Date.now();
            const raw = localStorage.getItem(LOCK_STORAGE_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && parsed.owner && parsed.owner !== _tabId && (now - (parsed.ts || 0)) < LOCK_LEASE_MS) {
                    return false;
                }
            }
            localStorage.setItem(LOCK_STORAGE_KEY, JSON.stringify({ owner: _tabId, ts: now }));
            const verify = JSON.parse(localStorage.getItem(LOCK_STORAGE_KEY) || '{}');
            return verify && verify.owner === _tabId;
        } catch (_) {
            return true;
        }
    }

    function renewStorageLease() {
        try {
            const raw = localStorage.getItem(LOCK_STORAGE_KEY);
            if (!raw) return;
            const parsed = JSON.parse(raw);
            if (parsed && parsed.owner === _tabId) {
                localStorage.setItem(LOCK_STORAGE_KEY, JSON.stringify({ owner: _tabId, ts: Date.now() }));
            }
        } catch (_) {}
    }

    function releaseStorageLease() {
        try {
            const raw = localStorage.getItem(LOCK_STORAGE_KEY);
            if (!raw) return;
            const parsed = JSON.parse(raw);
            if (parsed && parsed.owner === _tabId) {
                localStorage.removeItem(LOCK_STORAGE_KEY);
            }
        } catch (_) {}
    }

    async function ejecutarConBloqueo(fn) {
        if (typeof navigator !== 'undefined' && navigator.locks && typeof navigator.locks.request === 'function') {
            return await navigator.locks.request(LOCK_NAME, { ifAvailable: true }, async (lock) => {
                if (!lock) return { skipped: true, reason: 'locked_by_other_tab' };
                return await fn();
            });
        }
        if (!acquireStorageLease()) {
            return { skipped: true, reason: 'locked_by_other_tab' };
        }
        const hb = setInterval(renewStorageLease, 25000);
        try {
            return await fn();
        } finally {
            clearInterval(hb);
            releaseStorageLease();
        }
    }

    // =========================================================================
    // REGISTRO DE BACKGROUND SYNC EN SERVICE WORKER (ANDROID / CHROME PWA)
    // =========================================================================

    async function registrarBackgroundSyncSW() {
        try {
            await persistirEndpointParaSW();
            if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return false;
            const reg = await navigator.serviceWorker.ready;
            if (reg && 'sync' in reg && typeof reg.sync.register === 'function') {
                await reg.sync.register(BG_SYNC_TAG);
                return true;
            }
        } catch (_) {}
        return false;
    }

    // =========================================================================
    // MOTOR ATÓMICO DE 2 PASOS POR REPORTE (DRIVE/SHEETS -> FIREBASE)
    // =========================================================================

    async function sincronizarUnReporte(reporteIn, opts = {}) {
        const onPhase = typeof opts.onPhase === 'function' ? opts.onPhase : () => {};
        const maxIntentosDrive = Number.isFinite(opts.maxIntentosDrive) ? opts.maxIntentosDrive : 2;
        const SCRIPT_URL = obtenerEndpointEnvio();

        if (!estaOnline()) {
            throw new Error('Sin conexión a internet.');
        }
        if (!SCRIPT_URL) {
            throw new Error('Endpoint de envío no configurado.');
        }
        if (!window.SUPERVISION_FB || typeof window.SUPERVISION_FB.guardarReporteYHallazgos !== 'function') {
            throw new Error('El módulo de Firebase aún no está listo.');
        }

        // Releer siempre la versión más reciente desde IndexedDB para no pisar checkpoints del SW u otra pestaña
        const reporte = (reporteIn && reporteIn.id) ? ((await obtenerPorId(reporteIn.id)) || reporteIn) : reporteIn;
        if (!reporte) {
            throw new Error('Reporte no encontrado en almacenamiento local.');
        }
        if (reporte.estado === 'sincronizado' && esUrlHttp(reporte.pdfUrl)) {
            return { alreadySynced: true, reporteId: reporte.reporteId, pdfUrl: reporte.pdfUrl, hallazgosCount: 0 };
        }

        if (window.SUPERVISION_AUTH && typeof window.SUPERVISION_AUTH.ensureFirebaseSession === 'function') {
            await window.SUPERVISION_AUTH.ensureFirebaseSession().catch(() => null);
        }

        // Garantizar reporteId estable y guardado ANTES del primer POST (evita duplicados en reintentos)
        const reporteIdFinal = String(reporte.reporteId || '').trim() || generarReporteIdFallback();
        if (reporte.reporteId !== reporteIdFinal) {
            reporte.reporteId = reporteIdFinal;
            try { await actualizarRegistro(reporte); } catch (_) {}
        }

        const fechaIsoFb = normalizarFechaIso(reporte.fecha);

        // =====================================================================
        // PASO 1 (OBLIGATORIO PRIMERO): Subir PDF + registro a Google Drive/Sheets
        // =====================================================================
        let pdfUrlFinal = '';
        let listaFotosDrive = [];
        let hallazgosCreadosDriveCount = 0;

        if (reporte.driveSyncOk && esUrlHttp(reporte.drivePdfUrl)) {
            pdfUrlFinal = String(reporte.drivePdfUrl).trim();
            listaFotosDrive = Array.isArray(reporte.driveHallazgosDetalle) ? reporte.driveHallazgosDetalle : [];
            hallazgosCreadosDriveCount = listaFotosDrive.length;
        } else {
            if (!reporte.pdfBase64) {
                throw new Error('El archivo PDF local no está disponible para subir.');
            }
            _currentPhase = 'drive';
            onPhase('drive', '1/2 Subiendo PDF...');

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

            let jsonResp = null;
            let driveUploadOk = false;
            let ultimoErrorDrive = 'Sin respuesta del servidor de archivos';

            for (let intento = 1; intento <= maxIntentosDrive; intento++) {
                if (intento > 1) {
                    onPhase('drive_retry', `Reintento ${intento}/${maxIntentosDrive}...`, intento, maxIntentosDrive);
                }
                const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
                const timeoutId = controller ? setTimeout(() => { try { controller.abort(); } catch (_) {} }, UPLOAD_TIMEOUT_MS) : null;
                try {
                    const resp = await fetch(SCRIPT_URL, {
                        method: 'POST',
                        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                        credentials: 'omit',
                        redirect: 'follow',
                        signal: controller ? controller.signal : undefined,
                        body: JSON.stringify(requestData)
                    });
                    const textResp = await resp.text();
                    let parsed = null;
                    try { parsed = JSON.parse(textResp); } catch (_) { parsed = null; }
                    if (!resp.ok) {
                        throw new Error((parsed && (parsed.error || parsed.message)) || `HTTP ${resp.status}`);
                    }
                    if (parsed && (parsed.success === false || parsed.status === 'error')) {
                        throw new Error(parsed.error || parsed.message || 'Error en Google Sheets/Drive al guardar el reporte');
                    }
                    const urlDevuelta = extraerPdfUrlDeRespuesta(parsed);
                    if (parsed && (parsed.success === true || parsed.status === 'success' || parsed.duplicado === true) && esUrlHttp(urlDevuelta)) {
                        jsonResp = parsed;
                        pdfUrlFinal = urlDevuelta;
                        driveUploadOk = true;
                        break;
                    }
                    throw new Error('Google Drive/Sheets no devolvió el enlace del PDF.');
                } catch (driveErr) {
                    ultimoErrorDrive = driveErr && driveErr.name === 'AbortError'
                        ? 'Tiempo de espera agotado al subir el PDF (conexión lenta)'
                        : (driveErr && driveErr.message) || 'Fallo de red al subir a Google Drive/Sheets';
                    console.warn(`[SUPERVISION_SYNC] Intento ${intento}/${maxIntentosDrive} Drive/Sheets falló:`, ultimoErrorDrive);
                    if (intento < maxIntentosDrive && estaOnline()) {
                        await new Promise(r => setTimeout(r, intento * 2000));
                    }
                } finally {
                    if (timeoutId) clearTimeout(timeoutId);
                }
            }

            if (!driveUploadOk || !esUrlHttp(pdfUrlFinal)) {
                throw new Error(`No se guardó en Google Sheets/Drive (${ultimoErrorDrive}). Se reintentará automáticamente.`);
            }

            listaFotosDrive = extraerHallazgosDriveDeRespuesta(jsonResp);
            hallazgosCreadosDriveCount = Number((jsonResp && jsonResp.hallazgosCreados) || listaFotosDrive.length || 0);

            // Checkpoint seguro en IndexedDB: si Firebase falla después, el PDF ya NO se vuelve a subir
            reporte.driveSyncOk = true;
            reporte.drivePdfUrl = pdfUrlFinal;
            reporte.driveHallazgosDetalle = listaFotosDrive;
            reporte.syncError = '';
            try { await actualizarRegistro(reporte); } catch (_) {}
        }

        // =====================================================================
        // PASO 2: Guardar en Firebase YA CON EL ENLACE DEL PDF Y FOTOS ANTES
        // =====================================================================
        _currentPhase = 'firebase';
        onPhase('firebase', '2/2 Guardando registro...');

        const hallazgosOrig = Array.isArray(reporte.hallazgos) ? reporte.hallazgos : [];
        const driveUsados = new Set();
        const hallazgosParaFirebase = hallazgosOrig.map((h, idx) => {
            const copia = Object.assign({}, h);
            if (!copia.fotoAntesUrl && listaFotosDrive.length > 0) {
                let match = null;
                if (listaFotosDrive[idx] && !driveUsados.has(idx) && listaFotosDrive[idx].fotoAntesUrl) {
                    match = listaFotosDrive[idx];
                    driveUsados.add(idx);
                } else {
                    const hArea = normTxtMatch(h.area);
                    const hPreg = normTxtMatch(h.hallazgo || h.pregunta);
                    const fIdx = listaFotosDrive.findIndex((hd, di) =>
                        !driveUsados.has(di) &&
                        hd && hd.fotoAntesUrl &&
                        normTxtMatch(hd.area) === hArea &&
                        normTxtMatch(hd.hallazgo || hd.pregunta) === hPreg
                    );
                    if (fIdx >= 0) {
                        match = listaFotosDrive[fIdx];
                        driveUsados.add(fIdx);
                    }
                }
                if (match && esUrlHttp(match.fotoAntesUrl)) {
                    copia.fotoAntesUrl = String(match.fotoAntesUrl).trim();
                }
            }
            return copia;
        });

        const payloadGuardar = {
            reporte: {
                reporteId: reporteIdFinal,
                supervisor: reporte.supervisor || '',
                proyecto: reporte.proyecto,
                ubicacion: reporte.ubicacion || '',
                subUbicacion: reporte.subUbicacion || '',
                fecha: reporte.fecha,
                fechaIso: fechaIsoFb,
                hora: reporte.hora || '',
                horaInicio: reporte.horaInicio || '',
                duracionMinutos: reporte.duracionMinutos !== undefined ? reporte.duracionMinutos : null,
                gpsLat: reporte.gpsLat !== undefined ? reporte.gpsLat : null,
                gpsLng: reporte.gpsLng !== undefined ? reporte.gpsLng : null,
                gpsPrecisionM: reporte.gpsPrecisionM !== undefined ? reporte.gpsPrecisionM : null,
                gpsCapturadoEn: reporte.gpsCapturadoEn || '',
                gpsInicioLat: reporte.gpsInicioLat !== undefined ? reporte.gpsInicioLat : null,
                gpsInicioLng: reporte.gpsInicioLng !== undefined ? reporte.gpsInicioLng : null,
                gpsInicioPrecisionM: reporte.gpsInicioPrecisionM !== undefined ? reporte.gpsInicioPrecisionM : null,
                gpsObligatorioActivo: typeof reporte.gpsObligatorioActivo === 'boolean' ? reporte.gpsObligatorioActivo : undefined,
                geocercaInicioOk: typeof reporte.geocercaInicioOk === 'boolean' ? reporte.geocercaInicioOk : undefined,
                geocercaInicioDistM: reporte.geocercaInicioDistM !== undefined && reporte.geocercaInicioDistM !== null ? reporte.geocercaInicioDistM : undefined,
                geocercaFinOk: typeof reporte.geocercaFinOk === 'boolean' ? reporte.geocercaFinOk : undefined,
                geocercaFinDistM: reporte.geocercaFinDistM !== undefined && reporte.geocercaFinDistM !== null ? reporte.geocercaFinDistM : undefined,
                geocercaRadioM: reporte.geocercaRadioM !== undefined && reporte.geocercaRadioM !== null ? reporte.geocercaRadioM : undefined,
                geocercaNivel: reporte.geocercaNivel || undefined,
                geocercaNombre: reporte.geocercaNombre || undefined,
                geocercaLat: reporte.geocercaLat !== undefined && reporte.geocercaLat !== null ? reporte.geocercaLat : undefined,
                geocercaLng: reporte.geocercaLng !== undefined && reporte.geocercaLng !== null ? reporte.geocercaLng : undefined,
                puntaje: reporte.puntaje !== undefined && reporte.puntaje !== null ? reporte.puntaje : null,
                url: pdfUrlFinal,
                seleccionMultiple: reporte.resumenExtra || ''
            },
            hallazgos: hallazgosParaFirebase,
            programacionId: reporte.programacionId || ''
        };

        let fbRes = null;
        try {
            fbRes = await window.SUPERVISION_FB.guardarReporteYHallazgos(payloadGuardar);
        } catch (fbErr) {
            console.warn('[SUPERVISION_SYNC] Reintentando registro en Firebase tras refrescar sesión:', fbErr);
            if (window.SUPERVISION_AUTH && typeof window.SUPERVISION_AUTH.ensureFirebaseSession === 'function') {
                await window.SUPERVISION_AUTH.ensureFirebaseSession().catch(() => null);
            }
            if (window.SUPERVISION_FB && typeof window.SUPERVISION_FB.refrescarTokenSesion === 'function') {
                await window.SUPERVISION_FB.refrescarTokenSesion().catch(() => null);
            }
            fbRes = await window.SUPERVISION_FB.guardarReporteYHallazgos(payloadGuardar);
        }

        if (!fbRes || !fbRes.reporteId) {
            throw new Error('Firebase no confirmó el guardado del reporte.');
        }

        if (fbRes.alreadyExisted) {
            if (esUrlHttp(pdfUrlFinal) && typeof window.SUPERVISION_FB.actualizarUrlReporte === 'function') {
                let urlOk = await window.SUPERVISION_FB.actualizarUrlReporte(fbRes.reporteId, pdfUrlFinal);
                if (!urlOk) {
                    if (typeof window.SUPERVISION_FB.refrescarTokenSesion === 'function') {
                        await window.SUPERVISION_FB.refrescarTokenSesion().catch(() => null);
                    }
                    urlOk = await window.SUPERVISION_FB.actualizarUrlReporte(fbRes.reporteId, pdfUrlFinal);
                }
                if (!urlOk) {
                    throw new Error('No se pudo enlazar el PDF en Firebase. Se reintentará automáticamente.');
                }
            }
            if (listaFotosDrive.length && typeof window.SUPERVISION_FB.actualizarFotosHallazgosDesdeDrive === 'function') {
                await window.SUPERVISION_FB.actualizarFotosHallazgosDesdeDrive(
                    listaFotosDrive,
                    fbRes.hallazgoIds || [],
                    hallazgosOrig
                ).catch(() => {});
            }
        }

        const cantH = (fbRes && fbRes.hallazgoIds && fbRes.hallazgoIds.length) || hallazgosCreadosDriveCount || 0;
        await marcarRegistroComoSincronizado(reporte.id, {
            reporteId: fbRes.reporteId || reporteIdFinal,
            pdfUrl: pdfUrlFinal
        });

        const eventoSync = {
            id: reporte.id,
            reporteId: fbRes.reporteId || reporteIdFinal,
            pdfUrl: pdfUrlFinal,
            proyecto: reporte.proyecto || '',
            ubicacion: reporte.ubicacion || '',
            hallazgosCount: cantH
        };
        emitirEventoLocal('pibrisa:reporte-sincronizado', eventoSync);
        difundirMensaje({ type: 'REPORT_SYNCED', payload: eventoSync });

        return {
            alreadySynced: false,
            reporteId: eventoSync.reporteId,
            pdfUrl: pdfUrlFinal,
            hallazgosCount: cantH
        };
    }

    // =========================================================================
    // AUTO-REPARACIÓN DE REPORTES LEGADOS SIN PDF EN ESTE DISPOSITIVO
    // =========================================================================

    async function verificarYRepararSincronizadosSinPdf(forzar = false) {
        if (_healInFlight || !estaOnline() || !tieneSesionActivaLocal()) return 0;
        if (!window.SUPERVISION_FB || typeof window.SUPERVISION_FB.obtenerReportePorId !== 'function') return 0;

        try {
            const last = Number(sessionStorage.getItem(HEAL_LAST_CHECK_KEY) || 0);
            if (!forzar && last && (Date.now() - last) < HEAL_CHECK_INTERVAL_MS) return 0;
            sessionStorage.setItem(HEAL_LAST_CHECK_KEY, String(Date.now()));
        } catch (_) {}

        _healInFlight = true;
        let reparadosEnCola = 0;
        try {
            const todos = await listarTodos();
            const ahora = Date.now();
            const candidatos = todos.filter((r) =>
                r &&
                r.estado === 'sincronizado' &&
                r.pdfBase64 &&
                r.reporteId &&
                !esUrlHttp(r.pdfUrl) &&
                ((ahora - (r.sincronizadoEn || r.creadoEn || 0)) <= HEAL_MAX_AGE_MS)
            );
            if (candidatos.length === 0) return 0;

            for (const rec of candidatos) {
                if (!estaOnline()) break;
                try {
                    const docFb = await window.SUPERVISION_FB.obtenerReportePorId(rec.reporteId);
                    if (docFb && esUrlHttp(docFb.url)) {
                        // Ya tiene PDF válido en Firestore: guardar URL localmente para no revisar de nuevo
                        rec.pdfUrl = String(docFb.url).trim();
                        await actualizarRegistro(rec);
                    } else if ((docFb && !esUrlHttp(docFb.url) && !docFb.eliminado) || !docFb) {
                        // Existe en Firestore sin PDF (o nunca llegó): reencolar para subir PDF y completar enlace
                        rec.estado = 'pendiente';
                        rec.reparacionPdf = true;
                        rec.syncError = 'Completando carga de archivo PDF...';
                        rec.nextRetryAt = 0;
                        await actualizarRegistro(rec);
                        reparadosEnCola++;
                    }
                } catch (_) {}
            }
        } catch (_) {
        } finally {
            _healInFlight = false;
        }
        return reparadosEnCola;
    }

    // =========================================================================
    // PROCESADOR DE COLA (MANUAL O AUTOMÁTICO EN SEGUNDO PLANO)
    // =========================================================================

    function programarProximoReintento(pendientesRestantes) {
        if (_retryTimer) {
            clearTimeout(_retryTimer);
            _retryTimer = null;
        }
        if (!Array.isArray(pendientesRestantes) || pendientesRestantes.length === 0) return;

        const now = Date.now();
        let nextMs = 60000;
        let found = false;
        pendientesRestantes.forEach((r) => {
            const target = Number(r.nextRetryAt || 0);
            const wait = target > now ? (target - now) : 15000;
            if (!found || wait < nextMs) {
                nextMs = wait;
                found = true;
            }
        });
        nextMs = Math.max(5000, Math.min(nextMs, 300000));
        _retryTimer = setTimeout(() => {
            _retryTimer = null;
            sincronizarPendientes({ manual: false, motivo: 'backoff_timer' }).catch(() => {});
        }, nextMs);
    }

    async function sincronizarPendientes(opts = {}) {
        const manual = Boolean(opts.manual);
        const idsFiltro = Array.isArray(opts.ids) && opts.ids.length > 0 ? new Set(opts.ids.map(n => parseInt(n, 10))) : null;
        const ignorarBackoff = Boolean(manual || opts.ignorarBackoff);
        const onItemStart = typeof opts.onItemStart === 'function' ? opts.onItemStart : null;
        const onItemPhase = typeof opts.onItemPhase === 'function' ? opts.onItemPhase : null;
        const onItemSuccess = typeof opts.onItemSuccess === 'function' ? opts.onItemSuccess : null;
        const onItemError = typeof opts.onItemError === 'function' ? opts.onItemError : null;

        if (!estaOnline()) {
            await registrarBackgroundSyncSW();
            await emitirEstadoActual({ motivo: 'offline' });
            return { exitos: 0, errores: 0, offline: true, erroresDetalles: [] };
        }

        if (!manual && !tieneSesionActivaLocal()) {
            return { exitos: 0, errores: 0, skipped: true, reason: 'no_session', erroresDetalles: [] };
        }

        if (_running) {
            return { exitos: 0, errores: 0, skipped: true, reason: 'already_running', erroresDetalles: [] };
        }

        const lockResult = await ejecutarConBloqueo(async () => {
            _running = true;
            _currentItemId = null;
            _currentPhase = '';
            const exitosList = [];
            const erroresDetalles = [];
            let exitos = 0;
            let errores = 0;

            try {
                await persistirEndpointParaSW();
                if (!manual) {
                    await verificarYRepararSincronizadosSinPdf(Boolean(opts.forzarReparacion));
                }

                const editingId = getEditingPendingId();
                const ahora = Date.now();
                const todosPendientes = await listarPendientes();
                const elegibles = todosPendientes.filter((r) => {
                    if (idsFiltro && !idsFiltro.has(r.id)) return false;
                    if (!manual && editingId && r.id === editingId) return false;
                    if (!ignorarBackoff && r.nextRetryAt && Number(r.nextRetryAt) > ahora) return false;
                    return true;
                });

                if (elegibles.length === 0) {
                    programarProximoReintento(todosPendientes);
                    return { exitos: 0, errores: 0, erroresDetalles: [], pendientesRestantes: todosPendientes.length };
                }

                await emitirEstadoActual({ sincronizando: true, motivo: opts.motivo || (manual ? 'manual' : 'auto') });
                difundirMensaje({ type: 'SYNC_STATE_CHANGED', sincronizando: true });

                for (const reporte of elegibles) {
                    if (!estaOnline()) break;
                    _currentItemId = reporte.id;
                    _currentPhase = 'drive';
                    if (onItemStart) {
                        try { onItemStart(reporte); } catch (_) {}
                    }
                    await emitirEstadoActual({ sincronizando: true, currentItemId: reporte.id, phase: 'drive' });

                    try {
                        const res = await sincronizarUnReporte(reporte, {
                            maxIntentosDrive: manual ? 3 : 2,
                            onPhase: (phase, label, attempt, maxAttempts) => {
                                _currentPhase = phase;
                                if (onItemPhase) {
                                    try { onItemPhase(reporte, phase, label, attempt, maxAttempts); } catch (_) {}
                                }
                            }
                        });
                        exitos++;
                        exitosList.push(res);
                        if (onItemSuccess) {
                            try { onItemSuccess(reporte, res); } catch (_) {}
                        }
                    } catch (err) {
                        const errDetalle = String((err && err.message) || 'Error al sincronizar').slice(0, 220);
                        errores++;
                        erroresDetalles.push(`${reporte.proyecto || 'Reporte'}: ${errDetalle}`);
                        await marcarErrorEnRegistro(reporte.id, errDetalle);
                        if (onItemError) {
                            try { onItemError(reporte, errDetalle, err); } catch (_) {}
                        }
                    }
                    await new Promise(r => setTimeout(r, 400));
                }

                const restantes = await listarPendientes();
                if (restantes.length > 0) {
                    await registrarBackgroundSyncSW();
                    programarProximoReintento(restantes);
                }

                return {
                    exitos,
                    errores,
                    exitosList,
                    erroresDetalles,
                    pendientesRestantes: restantes.length
                };
            } finally {
                _running = false;
                _currentItemId = null;
                _currentPhase = '';
                await emitirEstadoActual({ sincronizando: false });
                difundirMensaje({ type: 'SYNC_STATE_CHANGED', sincronizando: false });
            }
        });

        if (lockResult && lockResult.skipped) {
            return { exitos: 0, errores: 0, skipped: true, reason: lockResult.reason, erroresDetalles: [] };
        }
        return lockResult;
    }

    async function reintentarPorReporteId(reporteId) {
        const rid = String(reporteId || '').trim();
        if (!rid) return { ok: false, error: 'Identificador de reporte vacío.' };
        const todos = await listarTodos();
        const rec = todos.find(r => r && String(r.reporteId || '').trim() === rid);
        if (!rec) {
            return { ok: false, notFoundLocal: true, error: 'El archivo original no está guardado en este dispositivo.' };
        }
        if (rec.estado !== 'pendiente') {
            if (!rec.pdfBase64) {
                return { ok: false, notFoundLocal: true, error: 'No se encontró la copia local del PDF.' };
            }
            rec.estado = 'pendiente';
            rec.reparacionPdf = true;
            rec.nextRetryAt = 0;
            rec.syncError = '';
            await actualizarRegistro(rec);
        } else {
            rec.nextRetryAt = 0;
            await actualizarRegistro(rec);
        }
        const res = await sincronizarPendientes({ ids: [rec.id], manual: true, ignorarBackoff: true, motivo: 'retry_by_reporte_id' });
        if (res && res.exitos > 0) {
            return { ok: true, result: res };
        }
        return {
            ok: false,
            error: (res && res.erroresDetalles && res.erroresDetalles[0]) || (res && res.offline ? 'Sin conexión a internet.' : 'No se pudo completar la subida.')
        };
    }

    function programarSincronizacion(opts = {}) {
        const delayMs = Number.isFinite(opts.delayMs) ? Math.max(0, opts.delayMs) : 1200;
        const ignorarBackoff = Boolean(opts.ignorarBackoff);
        const motivo = opts.motivo || 'scheduled';
        registrarBackgroundSyncSW().catch(() => {});
        if (_debounceTimer) clearTimeout(_debounceTimer);
        _debounceTimer = setTimeout(() => {
            _debounceTimer = null;
            sincronizarPendientes({
                manual: false,
                ignorarBackoff,
                motivo,
                forzarReparacion: Boolean(opts.forzarReparacion)
            }).catch(() => {});
        }, delayMs);
    }

    // =========================================================================
    // BARRA DISCRETA DE SINCRONIZACIÓN (SOLO VISIBLE SI HAY PENDIENTES ACTIVOS)
    // =========================================================================

    function esPaginaReporte() {
        try {
            const p = decodeURIComponent(window.location.pathname || '').toLowerCase();
            return p.includes('reporte de supervisi');
        } catch (_) {
            return false;
        }
    }

    function esPaginaPortalCliente() {
        try {
            const p = decodeURIComponent(window.location.pathname || '').toLowerCase();
            return p.includes('portal de clientes');
        } catch (_) {
            return false;
        }
    }

    function asegurarEstilosChipGlobal() {
        if (document.getElementById('pb-global-sync-styles')) return;
        const style = document.createElement('style');
        style.id = 'pb-global-sync-styles';
        style.textContent = `
            .pb-global-sync-chip {
                position: fixed;
                right: 16px;
                bottom: 16px;
                z-index: 1045;
                display: none;
                align-items: center;
                gap: 10px;
                padding: 10px 14px;
                border-radius: 12px;
                background: #0f172a;
                color: #f8fafc;
                font-family: 'Plus Jakarta Sans', system-ui, -apple-system, sans-serif;
                font-size: 0.82rem;
                font-weight: 600;
                box-shadow: 0 10px 28px rgba(15, 23, 42, 0.28);
                border: 1px solid rgba(255, 255, 255, 0.12);
                max-width: calc(100vw - 32px);
            }
            .pb-global-sync-chip.is-visible { display: inline-flex; }
            .pb-global-sync-chip.is-warn { background: #92400e; }
            .pb-global-sync-chip.is-ok { background: #065f46; }
            .pb-global-sync-btn {
                border: 0;
                border-radius: 8px;
                padding: 4px 10px;
                font-size: 0.76rem;
                font-weight: 700;
                cursor: pointer;
                background: rgba(255, 255, 255, 0.18);
                color: #ffffff;
                white-space: nowrap;
            }
            .pb-global-sync-btn:hover { background: rgba(255, 255, 255, 0.28); }
            .pb-global-sync-btn:disabled { opacity: 0.6; cursor: default; }
        `;
        document.head.appendChild(style);
    }

    let _okChipTimer = null;

    function actualizarChipGlobal(estado) {
        if (typeof document === 'undefined' || !document.body) return;
        if (esPaginaReporte() || esPaginaPortalCliente()) return;
        if (!tieneSesionActivaLocal()) return;

        let chip = document.getElementById('pbGlobalSyncChip');
        const pend = Number(estado && estado.pendientes) || 0;
        const syncing = Boolean(estado && estado.sincronizando);
        const online = estado ? estado.online !== false : estaOnline();

        if (pend <= 0 && !syncing) {
            if (chip && !_okChipTimer) {
                chip.classList.remove('is-visible');
            }
            return;
        }

        if (_okChipTimer) {
            clearTimeout(_okChipTimer);
            _okChipTimer = null;
        }
        asegurarEstilosChipGlobal();
        if (!chip) {
            chip = document.createElement('div');
            chip.id = 'pbGlobalSyncChip';
            chip.className = 'pb-global-sync-chip';
            chip.setAttribute('role', 'status');
            chip.setAttribute('aria-live', 'polite');
            document.body.appendChild(chip);
        }

        chip.classList.remove('is-warn', 'is-ok');
        if (syncing) {
            chip.innerHTML = `<i class="fas fa-spinner fa-spin" aria-hidden="true"></i><span>Sincronizando ${pend} reporte${pend === 1 ? '' : 's'}...</span>`;
        } else if (!online) {
            chip.classList.add('is-warn');
            chip.innerHTML = `<i class="fas fa-wifi" aria-hidden="true"></i><span>${pend} reporte${pend === 1 ? '' : 's'} pendiente${pend === 1 ? '' : 's'} (sin conexión)</span>`;
        } else {
            chip.classList.add('is-warn');
            chip.innerHTML = `<i class="fas fa-cloud-arrow-up" aria-hidden="true"></i><span>${pend} reporte${pend === 1 ? '' : 's'} por sincronizar</span><button type="button" class="pb-global-sync-btn" id="pbGlobalSyncRetryBtn">Reintentar</button>`;
            const btn = chip.querySelector('#pbGlobalSyncRetryBtn');
            if (btn) {
                btn.addEventListener('click', () => {
                    btn.disabled = true;
                    sincronizarPendientes({ manual: false, ignorarBackoff: true, motivo: 'chip_click' }).catch(() => {});
                });
            }
        }
        chip.classList.add('is-visible');
    }

    function mostrarConfirmacionBreveChip(detalle) {
        if (typeof document === 'undefined' || !document.body) return;
        if (esPaginaReporte() || esPaginaPortalCliente()) return;
        asegurarEstilosChipGlobal();
        let chip = document.getElementById('pbGlobalSyncChip');
        if (!chip) {
            chip = document.createElement('div');
            chip.id = 'pbGlobalSyncChip';
            chip.className = 'pb-global-sync-chip';
            chip.setAttribute('role', 'status');
            chip.setAttribute('aria-live', 'polite');
            document.body.appendChild(chip);
        }
        const proy = detalle && detalle.proyecto ? ` (${detalle.proyecto})` : '';
        chip.classList.remove('is-warn');
        chip.classList.add('is-ok', 'is-visible');
        chip.innerHTML = `<i class="fas fa-check-circle" aria-hidden="true"></i><span>Reporte sincronizado${proy}</span>`;
        if (_okChipTimer) clearTimeout(_okChipTimer);
        _okChipTimer = setTimeout(() => {
            _okChipTimer = null;
            emitirEstadoActual().then(st => {
                if (!st.pendientes && !st.sincronizando) {
                    chip.classList.remove('is-visible', 'is-ok');
                } else {
                    actualizarChipGlobal(st);
                }
            }).catch(() => {
                chip.classList.remove('is-visible', 'is-ok');
            });
        }, 3200);
    }

    // =========================================================================
    // INICIALIZACIÓN AUTOMÁTICA EN CUALQUIER PÁGINA DEL MÓDULO
    // =========================================================================

    function iniciarDaemon() {
        if (_inited || typeof window === 'undefined') return;
        if (esPaginaPortalCliente()) return;
        _inited = true;

        try {
            if (typeof BroadcastChannel !== 'undefined') {
                _bc = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
                _bc.onmessage = (ev) => {
                    const data = ev && ev.data;
                    if (!data || data.from === _tabId) return;
                    if (data.type === 'REPORT_SYNCED' && data.payload) {
                        emitirEventoLocal('pibrisa:reporte-sincronizado', data.payload);
                        emitirEstadoActual().catch(() => {});
                    } else if (data.type === 'SYNC_STATE_CHANGED') {
                        emitirEstadoActual().catch(() => {});
                    }
                };
            }
        } catch (_) {}

        window.addEventListener('storage', (ev) => {
            if (ev.key !== 'pibrisa_sup_sync_evt_v1' || !ev.newValue) return;
            try {
                const data = JSON.parse(ev.newValue);
                if (!data || data.from === _tabId) return;
                if (data.type === 'REPORT_SYNCED' && data.payload) {
                    emitirEventoLocal('pibrisa:reporte-sincronizado', data.payload);
                    emitirEstadoActual().catch(() => {});
                } else if (data.type === 'SYNC_STATE_CHANGED') {
                    emitirEstadoActual().catch(() => {});
                }
            } catch (_) {}
        });

        window.addEventListener('pibrisa:sync-estado', (ev) => {
            actualizarChipGlobal(ev && ev.detail);
        });
        window.addEventListener('pibrisa:reporte-sincronizado', (ev) => {
            mostrarConfirmacionBreveChip(ev && ev.detail);
        });

        // Recuperación inmediata al volver a tener internet en CUALQUIER página
        window.addEventListener('online', () => {
            programarSincronizacion({ delayMs: 800, ignorarBackoff: true, motivo: 'online' });
        });
        window.addEventListener('offline', () => {
            emitirEstadoActual({ online: false }).catch(() => {});
        });

        // Reintentar al volver a abrir o enfocar la app/pestaña
        const onAppResume = () => {
            if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
            const now = Date.now();
            if ((now - _lastVisibilityCheck) < 8000) return;
            _lastVisibilityCheck = now;
            if (!estaOnline()) return;
            sincronizarPendientes({ manual: false, ignorarBackoff: false, motivo: 'app_resume' }).catch(() => {});
        };
        if (typeof document !== 'undefined') {
            document.addEventListener('visibilitychange', onAppResume);
        }
        window.addEventListener('focus', onAppResume);

        // Escuchar avisos del Service Worker (Background Sync)
        if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
            navigator.serviceWorker.addEventListener('message', (ev) => {
                const d = ev && ev.data;
                if (!d) return;
                if (d.type === 'SW_TRIGGER_SYNC' || d.type === 'SW_STEP1_DONE') {
                    programarSincronizacion({ delayMs: 300, ignorarBackoff: true, motivo: 'sw_message' });
                }
            });
        }

        // Suscribirse al cambio de sesión Firebase para sincronizar apenas inicie sesión
        if (window.SUPERVISION_FB && typeof window.SUPERVISION_FB.onAuthChange === 'function') {
            window.SUPERVISION_FB.onAuthChange((user) => {
                if (user && estaOnline()) {
                    programarSincronizacion({ delayMs: 1200, ignorarBackoff: false, motivo: 'auth_ready' });
                }
            });
        }

        // Arranque inicial suave tras carga del DOM
        const boot = () => {
            persistirEndpointParaSW().catch(() => {});
            emitirEstadoActual().then((st) => {
                if (st.pendientes > 0 && estaOnline()) {
                    programarSincronizacion({ delayMs: 1400, ignorarBackoff: false, motivo: 'page_boot' });
                } else if (estaOnline() && tieneSesionActivaLocal()) {
                    // Verificar silenciosamente si hay reportes locales legados sin PDF
                    setTimeout(() => {
                        verificarYRepararSincronizadosSinPdf(false).then((n) => {
                            if (n > 0) programarSincronizacion({ delayMs: 600, ignorarBackoff: true, motivo: 'heal_legacy' });
                        }).catch(() => {});
                    }, 3000);
                }
            }).catch(() => {});
        };

        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', boot, { once: true });
        } else {
            boot();
        }
    }

    iniciarDaemon();

    return {
        openDB,
        listarTodos,
        listarPendientes,
        obtenerPorId,
        obtenerMapaLocalPorReporteId,
        sincronizarUnReporte,
        sincronizarPendientes,
        reintentarPorReporteId,
        programarSincronizacion,
        registrarBackgroundSyncSW,
        verificarYRepararSincronizadosSinPdf,
        setEditingPendingId,
        getEditingPendingId,
        emitirEstadoActual,
        estaSincronizando: () => _running,
        obtenerItemActualId: () => _currentItemId
    };
})();
