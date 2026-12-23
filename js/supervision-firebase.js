// =========================================================================
// PIBRISA — CLIENTE FIREBASE FIRESTORE EN TIEMPO REAL (MÓDULO SUPERVISIÓN)
// -------------------------------------------------------------------------
// Zero-build CDN ESM (Firebase v11.4.0) cargado dinámicamente para máxima
// compatibilidad con HTML estático, GitHub Pages y validación de scripts.
// =========================================================================

window.SUPERVISION_FB = (function () {
    const BOOTSTRAP_ADMIN_EMAILS = [
        'pibrisadmin@gmail.com',
        'jromero@grupomacdel.com',
        'jeancarlozelaya@gmail.com'
    ];
    const OWNER_SUPER_ADMIN_EMAILS = [
        'jromero@grupomacdel.com',
        'jeancarlozelaya@gmail.com'
    ];
    const ADMIN_NAMES_BY_EMAIL = {
        'jromero@grupomacdel.com': 'Jeancarlo Zelaya',
        'jeancarlozelaya@gmail.com': 'Jeancarlo Zelaya',
        'pibrisadmin@gmail.com': 'Administrador'
    };
    const ADMIN_SUPERVISOR_NAMES = Array.from(new Set(
        Object.values(ADMIN_NAMES_BY_EMAIL).filter(n => n && n.toLowerCase() !== 'administrador')
    )).sort((a, b) => a.localeCompare(b, 'es'));
    const SDK_VERSION = '11.4.0';

    const OperationType = Object.freeze({
        CREATE: 'create',
        UPDATE: 'update',
        DELETE: 'delete',
        LIST: 'list',
        GET: 'get',
        WRITE: 'write'
    });

    let initPromise = null;
    let sdk = null;
    let app = null;
    let auth = null;
    let db = null;
    let googleProvider = null;
    let fbConfig = null;
    let authReadyResolved = false;
    let authReadyResolveFn = null;
    const authReadyPromise = new Promise((resolve) => { authReadyResolveFn = resolve; });
    const authListeners = new Set();

    const _currentScriptSrc = (typeof document !== 'undefined' && document.currentScript && document.currentScript.src) ? document.currentScript.src : '';

    function resolverConfigUrl() {
        try {
            if (_currentScriptSrc) {
                return new URL('../firebase-applet-config.json', _currentScriptSrc).href;
            }
            return new URL('./firebase-applet-config.json', window.location.href).href;
        } catch (e) {
            return './firebase-applet-config.json';
        }
    }

    function slugId(str, prefix = 'id') {
        const clean = String(str || '')
            .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
            .replace(/[^a-zA-Z0-9]+/g, '_')
            .replace(/^_+|_+$/g, '')
            .toLowerCase()
            .slice(0, 80);
        return `${prefix}_${clean || 'item'}`.slice(0, 120);
    }

    function generarIdSeguro(prefix = 'doc') {
        const rand = Math.random().toString(36).slice(2, 8);
        return `${prefix}_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 120);
    }

    function truncar(val, max) {
        return String(val === null || val === undefined ? '' : val).trim().slice(0, max);
    }

    function handleFirestoreError(error, operationType, path) {
        const currentUser = auth ? auth.currentUser : null;
        const errInfo = {
            error: error instanceof Error ? error.message : String(error),
            authInfo: {
                userId: currentUser ? currentUser.uid : null,
                email: currentUser ? currentUser.email : null,
                emailVerified: currentUser ? currentUser.emailVerified : null,
                isAnonymous: currentUser ? currentUser.isAnonymous : null,
                tenantId: currentUser ? currentUser.tenantId : null,
                providerInfo: currentUser && Array.isArray(currentUser.providerData)
                    ? currentUser.providerData.map(p => ({
                        providerId: p.providerId,
                        email: p.email
                    }))
                    : []
            },
            operationType: operationType,
            path: path || null
        };
        const msg = JSON.stringify(errInfo);
        console.error('Firestore Error: ', msg);
        throw new Error(msg);
    }

    async function testConnection() {
        if (!db || !sdk) return;
        try {
            await sdk.getDocFromServer(sdk.doc(db, 'test', 'connection'));
        } catch (error) {
            if (error instanceof Error && error.message.includes('the client is offline')) {
                console.error('Please check your Firebase configuration.');
            }
        }
    }

    let rawSdk = null;
    const USAGE_STORAGE_KEY = 'pibrisa_fb_usage_v1';
    const USAGE_FLUSH_INTERVAL_MS = 90 * 1000;
    const USAGE_FLUSH_MIN_OPS = 5;
    let _usageFlushInFlight = null;
    let _usageFlushTimer = null;
    let _usageTeamCache = null;
    let _usageTeamCacheAt = 0;

    function obtenerFechaPacificoIso(fecha = new Date()) {
        try {
            const out = new Intl.DateTimeFormat('en-CA', {
                timeZone: 'America/Los_Angeles',
                year: 'numeric',
                month: '2-digit',
                day: '2-digit'
            }).format(fecha);
            if (/^\d{4}-\d{2}-\d{2}$/.test(out)) return out;
        } catch (e) {}
        const d = new Date(fecha.getTime() - 8 * 3600 * 1000);
        return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
    }

    function calcularMinutosHastaReinicioPacifico(ahora = new Date()) {
        try {
            const parts = new Intl.DateTimeFormat('en-US', {
                timeZone: 'America/Los_Angeles',
                hour12: false,
                hour: '2-digit',
                minute: '2-digit'
            }).formatToParts(ahora);
            const hh = Number((parts.find(p => p.type === 'hour') || {}).value || 0) % 24;
            const mm = Number((parts.find(p => p.type === 'minute') || {}).value || 0);
            return Math.max(1, 24 * 60 - (hh * 60 + mm));
        } catch (e) {
            return 60;
        }
    }

    function crearEstadoUsoVacio(fecha) {
        return {
            fecha: fecha || obtenerFechaPacificoIso(),
            local: { lecturas: 0, escrituras: 0, eliminaciones: 0, ahorroCache: 0 },
            pending: { lecturas: 0, escrituras: 0, eliminaciones: 0, ahorroCache: 0 },
            lastFlushAt: 0
        };
    }

    function leerEstadoUsoLocal() {
        const hoyPac = obtenerFechaPacificoIso();
        try {
            const raw = localStorage.getItem(USAGE_STORAGE_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && parsed.fecha === hoyPac && parsed.local && parsed.pending) {
                    return {
                        fecha: hoyPac,
                        local: {
                            lecturas: Math.max(0, Math.floor(Number(parsed.local.lecturas) || 0)),
                            escrituras: Math.max(0, Math.floor(Number(parsed.local.escrituras) || 0)),
                            eliminaciones: Math.max(0, Math.floor(Number(parsed.local.eliminaciones) || 0)),
                            ahorroCache: Math.max(0, Math.floor(Number(parsed.local.ahorroCache) || 0))
                        },
                        pending: {
                            lecturas: Math.max(0, Math.floor(Number(parsed.pending.lecturas) || 0)),
                            escrituras: Math.max(0, Math.floor(Number(parsed.pending.escrituras) || 0)),
                            eliminaciones: Math.max(0, Math.floor(Number(parsed.pending.eliminaciones) || 0)),
                            ahorroCache: Math.max(0, Math.floor(Number(parsed.pending.ahorroCache) || 0))
                        },
                        lastFlushAt: Number(parsed.lastFlushAt) || 0
                    };
                }
            }
        } catch (e) {}
        return crearEstadoUsoVacio(hoyPac);
    }

    function guardarEstadoUsoLocal(st) {
        try {
            localStorage.setItem(USAGE_STORAGE_KEY, JSON.stringify(st));
        } catch (e) {}
    }

    function registrarOperacionFirebase({ lecturas = 0, escrituras = 0, eliminaciones = 0, ahorroCache = 0 } = {}) {
        const r = Math.max(0, Math.floor(Number(lecturas) || 0));
        const w = Math.max(0, Math.floor(Number(escrituras) || 0));
        const d = Math.max(0, Math.floor(Number(eliminaciones) || 0));
        const c = Math.max(0, Math.floor(Number(ahorroCache) || 0));
        if (!r && !w && !d && !c) return;

        const st = leerEstadoUsoLocal();
        st.local.lecturas += r;
        st.local.escrituras += w;
        st.local.eliminaciones += d;
        st.local.ahorroCache += c;
        st.pending.lecturas += r;
        st.pending.escrituras += w;
        st.pending.eliminaciones += d;
        st.pending.ahorroCache += c;
        guardarEstadoUsoLocal(st);

        const pendingOps = st.pending.lecturas + st.pending.escrituras + st.pending.eliminaciones;
        const elapsed = Date.now() - (st.lastFlushAt || 0);
        const huboEscrituraReal = (w > 0 || d > 0);
        const debeEnviar = (huboEscrituraReal && elapsed >= 15000) || (pendingOps >= USAGE_FLUSH_MIN_OPS && elapsed >= USAGE_FLUSH_INTERVAL_MS);
        if (debeEnviar && auth && auth.currentUser) {
            if (_usageFlushTimer) clearTimeout(_usageFlushTimer);
            _usageFlushTimer = setTimeout(() => {
                forzarEnvioConsumoFirebase({ silent: true }).catch(() => {});
            }, 2500);
        }
    }

    async function forzarEnvioConsumoFirebase({ silent = true } = {}) {
        if (_usageFlushInFlight) return _usageFlushInFlight;
        if (!db || !rawSdk || !auth || !auth.currentUser) return { flushed: false };
        const st = leerEstadoUsoLocal();
        const p = st.pending;
        const total = p.lecturas + p.escrituras + p.eliminaciones + p.ahorroCache;
        if (total <= 0) return { flushed: false };

        const fecha = st.fecha;
        const payload = {
            fecha,
            lecturas: rawSdk.increment(p.lecturas),
            escrituras: rawSdk.increment(p.escrituras),
            eliminaciones: rawSdk.increment(p.eliminaciones),
            ahorroCache: rawSdk.increment(p.ahorroCache),
            updatedAt: rawSdk.serverTimestamp()
        };

        _usageFlushInFlight = (async () => {
            try {
                await rawSdk.setDoc(rawSdk.doc(db, 'sup_metricas_uso', fecha), payload, { merge: true });
                const latest = leerEstadoUsoLocal();
                if (latest.fecha === fecha) {
                    latest.pending.lecturas = Math.max(0, latest.pending.lecturas - p.lecturas);
                    latest.pending.escrituras = Math.max(0, latest.pending.escrituras - p.escrituras);
                    latest.pending.eliminaciones = Math.max(0, latest.pending.eliminaciones - p.eliminaciones);
                    latest.pending.ahorroCache = Math.max(0, latest.pending.ahorroCache - p.ahorroCache);
                    latest.lastFlushAt = Date.now();
                    guardarEstadoUsoLocal(latest);
                }
                return { flushed: true, fecha };
            } catch (err) {
                if (!silent) throw err;
                return { flushed: false };
            } finally {
                _usageFlushInFlight = null;
            }
        })();
        return _usageFlushInFlight;
    }

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        const intentarFlushPendiente = (minOps) => {
            try {
                const st = leerEstadoUsoLocal();
                const ops = st.pending.lecturas + st.pending.escrituras + st.pending.eliminaciones + st.pending.ahorroCache;
                if (ops >= minOps && db && rawSdk && auth && auth.currentUser) {
                    forzarEnvioConsumoFirebase({ silent: true }).catch(() => {});
                }
            } catch (e) {}
        };
        window.addEventListener('pagehide', () => intentarFlushPendiente(1));
        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState === 'hidden') intentarFlushPendiente(1);
            });
        }
    }

    async function obtenerResumenConsumoFirebase(forzarRed = false) {
        const user = await waitForAuthReady();
        const fecha = obtenerFechaPacificoIso();
        const stInicial = leerEstadoUsoLocal();

        let equipo = null;
        let fuenteEquipo = 'local';
        if (user && db && rawSdk) {
            const pendTotal = stInicial.pending.lecturas + stInicial.pending.escrituras + stInicial.pending.eliminaciones + stInicial.pending.ahorroCache;
            if (pendTotal > 0) {
                try {
                    await forzarEnvioConsumoFirebase({ silent: true });
                } catch (e) {}
            }
            const cacheValido = !forzarRed && _usageTeamCache && _usageTeamCache.fecha === fecha && (Date.now() - _usageTeamCacheAt) < 90000;
            if (cacheValido) {
                equipo = { ..._usageTeamCache };
                fuenteEquipo = 'cache';
            } else {
                try {
                    // Lectura interna de telemetría con rawSdk: no se auto-contabiliza ni provoca escrituras fantasma al refrescar
                    const snap = await rawSdk.getDoc(rawSdk.doc(db, 'sup_metricas_uso', fecha));
                    const d = snap.exists() ? (snap.data() || {}) : {};
                    equipo = {
                        fecha,
                        lecturas: Math.max(0, Number(d.lecturas) || 0),
                        escrituras: Math.max(0, Number(d.escrituras) || 0),
                        eliminaciones: Math.max(0, Number(d.eliminaciones) || 0),
                        ahorroCache: Math.max(0, Number(d.ahorroCache) || 0)
                    };
                    _usageTeamCache = { ...equipo };
                    _usageTeamCacheAt = Date.now();
                    fuenteEquipo = 'nube';
                } catch (e) {
                    equipo = null;
                }
            }
        }

        const st = leerEstadoUsoLocal();
        const totalLecturas = equipo
            ? Math.max(equipo.lecturas + st.pending.lecturas, st.local.lecturas)
            : st.local.lecturas;
        const totalEscrituras = equipo
            ? Math.max(equipo.escrituras + st.pending.escrituras, st.local.escrituras)
            : st.local.escrituras;
        const totalEliminaciones = equipo
            ? Math.max(equipo.eliminaciones + st.pending.eliminaciones, st.local.eliminaciones)
            : st.local.eliminaciones;
        const totalAhorroCache = equipo
            ? Math.max(equipo.ahorroCache + st.pending.ahorroCache, st.local.ahorroCache)
            : st.local.ahorroCache;

        const limites = {
            lecturas: 50000,
            escrituras: 20000,
            escriturasEnterprise: 40000
        };
        const minsReinicio = calcularMinutosHastaReinicioPacifico();
        const consoleUrl = (fbConfig && fbConfig.projectId)
            ? `https://console.firebase.google.com/project/${encodeURIComponent(fbConfig.projectId)}/firestore/databases/${encodeURIComponent(fbConfig.firestoreDatabaseId || '(default)')}/usage`
            : '';

        return {
            fecha,
            fuente: equipo ? fuenteEquipo : 'local',
            limites,
            minutosHastaReinicio: minsReinicio,
            consoleUrl,
            totales: {
                lecturas: totalLecturas,
                escrituras: totalEscrituras,
                eliminaciones: totalEliminaciones,
                escriturasTotales: totalEscrituras + totalEliminaciones,
                ahorroCache: totalAhorroCache
            },
            local: {
                ...st.local,
                escriturasTotales: (st.local.escrituras || 0) + (st.local.eliminaciones || 0)
            },
            pendienteEnvio: { ...st.pending }
        };
    }

    async function ensureInit() {
        if (initPromise) return initPromise;
        initPromise = (async () => {
            const [cfgResp, appMod, authMod, fsMod] = await Promise.all([
                fetch(resolverConfigUrl(), { cache: 'no-cache' }),
                import(`https://www.gstatic.com/firebasejs/${SDK_VERSION}/firebase-app.js`),
                import(`https://www.gstatic.com/firebasejs/${SDK_VERSION}/firebase-auth.js`),
                import(`https://www.gstatic.com/firebasejs/${SDK_VERSION}/firebase-firestore.js`)
            ]);
            if (!cfgResp.ok) {
                throw new Error('No se pudo cargar firebase-applet-config.json.');
            }
            fbConfig = await cfgResp.json();
            rawSdk = {
                doc: fsMod.doc,
                getDoc: fsMod.getDoc,
                getDocFromServer: fsMod.getDocFromServer,
                getDocs: fsMod.getDocs,
                setDoc: fsMod.setDoc,
                updateDoc: fsMod.updateDoc,
                deleteDoc: fsMod.deleteDoc,
                writeBatch: fsMod.writeBatch,
                increment: fsMod.increment,
                serverTimestamp: fsMod.serverTimestamp
            };

            const trackedGetDoc = async (ref) => {
                const snap = await fsMod.getDoc(ref);
                if (snap && snap.metadata && snap.metadata.fromCache) {
                    registrarOperacionFirebase({ ahorroCache: 1 });
                } else {
                    registrarOperacionFirebase({ lecturas: 1 });
                }
                return snap;
            };
            const trackedGetDocFromServer = async (ref) => {
                const snap = await fsMod.getDocFromServer(ref);
                registrarOperacionFirebase({ lecturas: 1 });
                return snap;
            };
            const trackedGetDocs = async (qRef) => {
                const snap = await fsMod.getDocs(qRef);
                const count = Math.max(1, (snap && snap.docs) ? snap.docs.length : 0);
                if (snap && snap.metadata && snap.metadata.fromCache) {
                    registrarOperacionFirebase({ ahorroCache: count });
                } else {
                    registrarOperacionFirebase({ lecturas: count });
                }
                return snap;
            };
            const trackedSetDoc = async (...args) => {
                const res = await fsMod.setDoc(...args);
                registrarOperacionFirebase({ escrituras: 1 });
                return res;
            };
            const trackedUpdateDoc = async (...args) => {
                const res = await fsMod.updateDoc(...args);
                registrarOperacionFirebase({ escrituras: 1 });
                return res;
            };
            const trackedDeleteDoc = async (...args) => {
                const res = await fsMod.deleteDoc(...args);
                registrarOperacionFirebase({ eliminaciones: 1 });
                return res;
            };
            const trackedWriteBatch = (database) => {
                const batch = fsMod.writeBatch(database);
                let wCount = 0;
                let dCount = 0;
                const origSet = batch.set.bind(batch);
                const origUpdate = batch.update.bind(batch);
                const origDelete = batch.delete.bind(batch);
                const origCommit = batch.commit.bind(batch);
                batch.set = (...args) => { wCount += 1; return origSet(...args); };
                batch.update = (...args) => { wCount += 1; return origUpdate(...args); };
                batch.delete = (...args) => { dCount += 1; return origDelete(...args); };
                batch.commit = async (...args) => {
                    const res = await origCommit(...args);
                    registrarOperacionFirebase({ escrituras: wCount, eliminaciones: dCount });
                    return res;
                };
                return batch;
            };

            sdk = {
                initializeApp: appMod.initializeApp,
                deleteApp: appMod.deleteApp,
                getApps: appMod.getApps,
                getApp: appMod.getApp,
                getAuth: authMod.getAuth,
                GoogleAuthProvider: authMod.GoogleAuthProvider,
                EmailAuthProvider: authMod.EmailAuthProvider,
                signInWithPopup: authMod.signInWithPopup,
                signInWithEmailAndPassword: authMod.signInWithEmailAndPassword,
                createUserWithEmailAndPassword: authMod.createUserWithEmailAndPassword,
                sendPasswordResetEmail: authMod.sendPasswordResetEmail,
                sendEmailVerification: authMod.sendEmailVerification,
                reauthenticateWithCredential: authMod.reauthenticateWithCredential,
                reauthenticateWithPopup: authMod.reauthenticateWithPopup,
                updatePassword: authMod.updatePassword,
                updateProfile: authMod.updateProfile,
                signOut: authMod.signOut,
                onAuthStateChanged: authMod.onAuthStateChanged,
                getFirestore: fsMod.getFirestore,
                initializeFirestore: fsMod.initializeFirestore,
                collection: fsMod.collection,
                doc: fsMod.doc,
                getDoc: trackedGetDoc,
                getDocFromServer: trackedGetDocFromServer,
                getDocs: trackedGetDocs,
                setDoc: trackedSetDoc,
                updateDoc: trackedUpdateDoc,
                deleteDoc: trackedDeleteDoc,
                writeBatch: trackedWriteBatch,
                increment: fsMod.increment,
                arrayUnion: fsMod.arrayUnion,
                query: fsMod.query,
                where: fsMod.where,
                orderBy: fsMod.orderBy,
                limit: fsMod.limit,
                onSnapshot: fsMod.onSnapshot,
                serverTimestamp: fsMod.serverTimestamp,
                Timestamp: fsMod.Timestamp
            };

            app = sdk.getApps().length ? sdk.getApp() : sdk.initializeApp(fbConfig);
            const fsSettings = {
                experimentalAutoDetectLongPolling: true,
                useFetchStreams: false
            };
            if (typeof fsMod.persistentLocalCache === 'function') {
                try {
                    fsSettings.localCache = typeof fsMod.persistentMultipleTabManager === 'function'
                        ? fsMod.persistentLocalCache({ tabManager: fsMod.persistentMultipleTabManager() })
                        : fsMod.persistentLocalCache();
                } catch (cacheErr) {}
            }
            try {
                db = sdk.initializeFirestore(app, fsSettings, fbConfig.firestoreDatabaseId);
            } catch (fsInitErr) {
                try {
                    db = sdk.initializeFirestore(
                        app,
                        { experimentalAutoDetectLongPolling: true, useFetchStreams: false },
                        fbConfig.firestoreDatabaseId
                    );
                } catch (fsInitErr2) {
                    db = sdk.getFirestore(app, fbConfig.firestoreDatabaseId);
                }
            }
            auth = sdk.getAuth(app);
            auth.languageCode = 'es';
            googleProvider = new sdk.GoogleAuthProvider();
            googleProvider.setCustomParameters({ prompt: 'select_account' });

            sdk.onAuthStateChanged(auth, (user) => {
                if (!authReadyResolved) {
                    authReadyResolved = true;
                    authReadyResolveFn(user || null);
                }
                authListeners.forEach(fn => {
                    try { fn(user || null); } catch (e) {}
                });
            });

            return { app, auth, db, sdk, fbConfig };
        })().catch((err) => {
            initPromise = null;
            throw err;
        });
        return initPromise;
    }

    async function waitForAuthReady() {
        await ensureInit();
        await authReadyPromise;
        return auth ? (auth.currentUser || null) : null;
    }

    function onAuthChange(cb) {
        if (typeof cb !== 'function') return () => {};
        authListeners.add(cb);
        ensureInit().then(() => {
            if (authReadyResolved && auth) cb(auth.currentUser || null);
        }).catch(() => {});
        return () => authListeners.delete(cb);
    }

    function esEmailAdminBootstrap(email) {
        return BOOTSTRAP_ADMIN_EMAILS.includes(String(email || '').trim().toLowerCase());
    }

    function esEmailSuperAdmin(email) {
        return esEmailAdminBootstrap(email);
    }

    function esSuperAdminPrincipal(email) {
        return OWNER_SUPER_ADMIN_EMAILS.includes(String(email || '').trim().toLowerCase());
    }

    async function esAccesoDesignadoAdmin(email) {
        const emailLimpio = normalizarEmail(email);
        if (!esEmailValido(emailLimpio)) return false;
        try {
            const acceso = await obtenerAccesoPorEmail(emailLimpio);
            return Boolean(acceso && acceso.estado === 'Activo' && acceso.rol === 'admin');
        } catch (e) {
            return false;
        }
    }

    async function refrescarTokenSesion() {
        await ensureInit();
        const user = auth && auth.currentUser ? auth.currentUser : await waitForAuthReady();
        if (!user) return null;
        try {
            if (typeof user.reload === 'function') await user.reload().catch(() => {});
            if (typeof user.getIdToken === 'function') await user.getIdToken(true);
        } catch (e) {}
        return auth && auth.currentUser ? auth.currentUser : user;
    }

    async function verificarEsAdmin(user) {
        if (!user || !user.emailVerified) return false;
        if (esEmailSuperAdmin(user.email)) return true;
        try {
            if (await esAccesoDesignadoAdmin(user.email)) return true;
        } catch (e) {}
        try {
            const snap = await sdk.getDoc(sdk.doc(db, 'sup_admins', user.uid));
            return snap.exists();
        } catch (e) {
            return false;
        }
    }

    async function obtenerPerfilUsuario(uid) {
        await ensureInit();
        const path = `sup_usuarios/${uid}`;
        try {
            const snap = await sdk.getDoc(sdk.doc(db, 'sup_usuarios', uid));
            return snap.exists() ? { id: snap.id, ...snap.data() } : null;
        } catch (err) {
            handleFirestoreError(err, OperationType.GET, path);
        }
    }

    function esErrorPermisosFirestore(err) {
        const code = String((err && err.code) || '').toLowerCase();
        const msg = String((err && err.message) || err || '').toLowerCase();
        return code === 'permission-denied' || /missing or insufficient permissions|permission-denied/.test(msg);
    }

    async function ejecutarConReintentoToken(user, fn) {
        try {
            return await fn();
        } catch (err) {
            if (user && esErrorPermisosFirestore(err)) {
                try {
                    if (typeof user.reload === 'function') await user.reload().catch(() => {});
                    if (typeof user.getIdToken === 'function') await user.getIdToken(true);
                } catch (e) {}
                await new Promise((resolve) => setTimeout(resolve, 350));
                return await fn();
            }
            throw err;
        }
    }

    async function guardarPerfilPrivado(uid, email) {
        if (!uid || !email) return;
        const emailLimpio = truncar(email, 160);
        const privCacheKey = `pibrisa_sup_priv_ok_${uid}`;
        try {
            if (sessionStorage.getItem(privCacheKey) === emailLimpio) return;
        } catch (e) {}
        try {
            const ref = sdk.doc(db, 'sup_usuarios', uid, 'private', 'info');
            const snap = await sdk.getDoc(ref);
            if (snap.exists()) {
                // Evitar escrituras redundantes en cada recarga si el correo no ha cambiado
                if (String(snap.data()?.email || '').trim() === emailLimpio) {
                    try { sessionStorage.setItem(privCacheKey, emailLimpio); } catch (e) {}
                    return;
                }
                await sdk.updateDoc(ref, { email: emailLimpio, updatedAt: sdk.serverTimestamp() });
            } else {
                await sdk.setDoc(ref, {
                    uid: uid,
                    email: emailLimpio,
                    updatedAt: sdk.serverTimestamp()
                });
            }
            try { sessionStorage.setItem(privCacheKey, emailLimpio); } catch (e) {}
        } catch (err) {
            console.warn('No se pudo sincronizar perfil privado auxiliar:', err && err.message ? err.message : err);
        }
    }

    async function asegurarPerfilAdmin(user) {
        const ref = sdk.doc(db, 'sup_usuarios', user.uid);
        const emailKey = normalizarEmail(user.email);
        const esSuper = esEmailSuperAdmin(emailKey);
        let snap = null;
        try {
            snap = await ejecutarConReintentoToken(user, () => sdk.getDoc(ref));
        } catch (errGet) {
            console.warn('No se pudo leer perfil de administrador en sup_usuarios:', errGet && errGet.message ? errGet.message : errGet);
        }

        let accesoProp = null;
        if (!esSuper && esEmailValido(emailKey)) {
            try {
                accesoProp = await obtenerAccesoPorEmail(emailKey);
                if (accesoProp && String(accesoProp.linkedUid || '') !== String(user.uid || '')) {
                    try { await vincularUidEnAcceso(emailKey, user.uid); } catch (e) {}
                }
            } catch (e) {}
        }

        const existingData = (snap && snap.exists()) ? (snap.data() || {}) : {};
        const nombre = truncar(
            ADMIN_NAMES_BY_EMAIL[emailKey] || (accesoProp && accesoProp.nombre) || existingData.nombre || user.displayName || 'ADMINISTRADOR',
            100
        ) || 'ADMINISTRADOR';

        try {
            if (snap && !snap.exists()) {
                await ejecutarConReintentoToken(user, () => sdk.setDoc(ref, {
                    uid: user.uid,
                    nombre: nombre,
                    role: 'admin',
                    estado: 'Activo',
                    createdAt: sdk.serverTimestamp(),
                    updatedAt: sdk.serverTimestamp()
                }));
            } else if (snap && snap.exists()) {
                const cambios = {};
                if (nombre && existingData.nombre !== nombre) cambios.nombre = nombre;
                if (existingData.role !== 'admin') cambios.role = 'admin';
                if (existingData.estado !== 'Activo') cambios.estado = 'Activo';
                if (Object.keys(cambios).length > 0) {
                    cambios.updatedAt = sdk.serverTimestamp();
                    try {
                        await ejecutarConReintentoToken(user, () => sdk.updateDoc(ref, cambios));
                    } catch (errUpd) {
                        // Si las reglas bloquean modificar role/estado desde el propio cliente, intentar solo nombre
                        if (cambios.nombre && (cambios.role || cambios.estado)) {
                            try {
                                await sdk.updateDoc(ref, { nombre: cambios.nombre, updatedAt: sdk.serverTimestamp() });
                            } catch (e2) {}
                        }
                    }
                }
            }
        } catch (errSync) {
            console.warn('Sincronización de perfil admin omitida por reglas/token:', errSync && errSync.message ? errSync.message : errSync);
        }

        const photoUrlFinal = truncar(existingData.photoUrl || user.photoURL || '', 500);
        await guardarPerfilPrivado(user.uid, user.email || BOOTSTRAP_ADMIN_EMAILS[0]);
        await sembrarSupervisoresBaseSiVacio();
        if (esSuper) {
            await asegurarNahunYVictorEnAccesos();
        }
        return {
            uid: user.uid,
            role: 'admin',
            isSuperAdmin: esSuper,
            supervisor: 'ADMINISTRADOR',
            displayName: nombre,
            email: user.email || '',
            photoUrl: photoUrlFinal,
            token: `fb:${user.uid}`
        };
    }

    async function registrarPerfilSupervisor(user, nombreSupervisor, { permitirReactivar = false } = {}) {
        const nombreLimpio = truncar(nombreSupervisor || user.displayName || 'Supervisor', 100);
        if (nombreLimpio.length < 2) throw new Error('Selecciona o escribe un nombre de supervisor válido.');
        const ref = sdk.doc(db, 'sup_usuarios', user.uid);
        let snap = null;
        try {
            snap = await ejecutarConReintentoToken(user, () => sdk.getDoc(ref));
        } catch (errGet) {
            console.warn('No se pudo leer perfil de supervisor en sup_usuarios:', errGet && errGet.message ? errGet.message : errGet);
        }

        const existingData = (snap && snap.exists()) ? (snap.data() || {}) : {};
        if (snap && snap.exists() && existingData.estado === 'Deshabilitado' && !permitirReactivar) {
            throw new Error('Tu cuenta de supervisor está deshabilitada. Contacta al administrador.');
        }

        try {
            if (snap && !snap.exists()) {
                await ejecutarConReintentoToken(user, () => sdk.setDoc(ref, {
                    uid: user.uid,
                    nombre: nombreLimpio,
                    role: 'supervisor',
                    estado: 'Activo',
                    createdAt: sdk.serverTimestamp(),
                    updatedAt: sdk.serverTimestamp()
                }));
            } else if (snap && snap.exists()) {
                const cambiosPerfil = {};
                if (existingData.nombre !== nombreLimpio) cambiosPerfil.nombre = nombreLimpio;
                if (existingData.estado === 'Deshabilitado' && permitirReactivar) cambiosPerfil.estado = 'Activo';
                if (Object.keys(cambiosPerfil).length > 0) {
                    cambiosPerfil.updatedAt = sdk.serverTimestamp();
                    try {
                        await ejecutarConReintentoToken(user, () => sdk.updateDoc(ref, cambiosPerfil));
                    } catch (errUpdSup) {
                        if (cambiosPerfil.nombre && cambiosPerfil.estado) {
                            try {
                                await sdk.updateDoc(ref, { nombre: cambiosPerfil.nombre, updatedAt: sdk.serverTimestamp() });
                            } catch (e2) {}
                        }
                    }
                }
            }
        } catch (errWrite) {
            console.warn('Sincronización de perfil supervisor omitida:', errWrite && errWrite.message ? errWrite.message : errWrite);
        }

        const photoUrlFinal = truncar(existingData.photoUrl || user.photoURL || '', 500);
        await guardarPerfilPrivado(user.uid, user.email || '');
        return {
            uid: user.uid,
            role: 'supervisor',
            supervisor: nombreLimpio,
            displayName: nombreLimpio,
            email: user.email || '',
            photoUrl: photoUrlFinal,
            token: `fb:${user.uid}`
        };
    }

    function normalizarEmail(email) {
        return truncar(email, 160).toLowerCase();
    }

    function esEmailValido(email) {
        return /^[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}$/.test(normalizarEmail(email));
    }

    function esErrorDeRedOOffline(err) {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
        const code = String((err && err.code) || '').toLowerCase();
        const msg = String((err && err.message) || err || '').toLowerCase();
        return (
            code === 'unavailable' ||
            code === 'offline' ||
            code === 'failed-precondition' ||
            code === 'auth/network-request-failed' ||
            /offline|client is offline|failed to fetch|networkerror|network request failed|unavailable|load failed|imported module/i.test(msg)
        );
    }

    async function obtenerAccesoPorEmail(email) {
        await ensureInit();
        const emailLimpio = normalizarEmail(email);
        if (!esEmailValido(emailLimpio)) return null;
        try {
            const snap = await sdk.getDoc(sdk.doc(db, 'sup_accesos', emailLimpio));
            return snap.exists() ? { id: snap.id, ...snap.data() } : null;
        } catch (err) {
            if (esErrorDeRedOOffline(err)) throw err;
            // Si las reglas niegan lectura, tratar como no autorizado
            return null;
        }
    }

    async function vincularUidEnAcceso(email, uid) {
        const emailLimpio = normalizarEmail(email);
        if (!esEmailValido(emailLimpio) || !uid) return;
        try {
            await sdk.updateDoc(sdk.doc(db, 'sup_accesos', emailLimpio), {
                linkedUid: uid,
                updatedAt: sdk.serverTimestamp()
            });
        } catch (e) {}
    }

    async function obtenerAccesoClientePorEmail(email) {
        await ensureInit();
        const emailLimpio = normalizarEmail(email);
        if (!esEmailValido(emailLimpio)) return null;
        try {
            const snap = await sdk.getDoc(sdk.doc(db, 'sup_clientes_accesos', emailLimpio));
            return snap.exists() ? { id: snap.id, ...snap.data() } : null;
        } catch (err) {
            if (esErrorDeRedOOffline(err)) throw err;
            return null;
        }
    }

    async function obtenerAccesoCapitalHumanoPorEmail(email) {
        await ensureInit();
        const emailLimpio = normalizarEmail(email);
        if (!esEmailValido(emailLimpio)) return null;
        try {
            const snap = await sdk.getDoc(sdk.doc(db, 'sup_capital_humano_accesos', emailLimpio));
            return snap.exists() ? { id: snap.id, ...snap.data() } : null;
        } catch (err) {
            if (esErrorDeRedOOffline(err)) throw err;
            return null;
        }
    }

    async function vincularUidEnCapitalHumano(email, uid) {
        const emailLimpio = normalizarEmail(email);
        if (!esEmailValido(emailLimpio) || !uid) return;
        try {
            await sdk.updateDoc(sdk.doc(db, 'sup_capital_humano_accesos', emailLimpio), {
                linkedUid: uid,
                updatedAt: sdk.serverTimestamp()
            });
        } catch (e) {}
    }

    function construirSesionCapitalHumano(user, accesoCH) {
        const nombreFinal = truncar((accesoCH && accesoCH.nombre) || (user && user.displayName) || 'Capital Humano', 100);
        return {
            uid: user.uid,
            role: 'capital_humano',
            isCapitalHumano: true,
            isSuperAdmin: false,
            supervisor: nombreFinal,
            displayName: nombreFinal,
            puesto: truncar((accesoCH && accesoCH.puesto) || '', 120),
            email: normalizarEmail((user && user.email) || (accesoCH && accesoCH.email) || ''),
            photoUrl: truncar((accesoCH && accesoCH.photoUrl) || (user && user.photoURL) || '', 500),
            token: `fb:${user.uid}`
        };
    }

    async function validarYResolverSupervisorAutorizado(user) {
        const emailLimpio = normalizarEmail(user && user.email);
        const acceso = await obtenerAccesoPorEmail(emailLimpio);
        if (!acceso) {
            const accesoCH = await obtenerAccesoCapitalHumanoPorEmail(emailLimpio);
            if (accesoCH) {
                if (accesoCH.estado === 'Deshabilitado') {
                    await sdk.signOut(auth);
                    throw new Error('Tu cuenta de Capital Humano está deshabilitada. Contacta al administrador.');
                }
                if (String(accesoCH.linkedUid || '') !== String(user.uid || '')) {
                    await vincularUidEnCapitalHumano(emailLimpio, user.uid);
                }
                return construirSesionCapitalHumano(user, accesoCH);
            }
            const accesoCliente = await obtenerAccesoClientePorEmail(emailLimpio);
            await sdk.signOut(auth);
            if (accesoCliente) {
                const errCliente = new Error('Esta cuenta pertenece al Portal de Clientes. Ingresa desde el Portal de Clientes.');
                errCliente.esCuentaCliente = true;
                throw errCliente;
            }
            throw new Error('Acceso restringido: este correo no está autorizado en el sistema. Solicita acceso al administrador.');
        }
        if (acceso.estado === 'Deshabilitado') {
            await sdk.signOut(auth);
            throw new Error('Tu cuenta de supervisor está deshabilitada. Contacta al administrador.');
        }
        const ses = await registrarPerfilSupervisor(user, acceso.nombre, { permitirReactivar: acceso.estado === 'Activo' });
        if (String(acceso.linkedUid || '') !== String(user.uid || '')) {
            await vincularUidEnAcceso(emailLimpio, user.uid);
        }
        return ses;
    }

    async function sembrarSupervisoresBaseSiVacio() {
        const SEED_FLAG_KEY = 'pibrisa_sup_allowlist_seeded_v1';
        try {
            if (localStorage.getItem(SEED_FLAG_KEY) === '1') return;
        } catch (e) {}
        try {
            const markerRef = sdk.doc(db, 'sup_config', 'allowlist_v1');
            const markerSnap = await sdk.getDoc(markerRef);
            if (markerSnap.exists()) {
                try { localStorage.setItem(SEED_FLAG_KEY, '1'); } catch (e) {}
                return;
            }

            const baseCatalog = (window.SUPERVISION_CATALOGOS && Array.isArray(window.SUPERVISION_CATALOGOS.SUPERVISORES_AUTORIZADOS_BASE))
                ? window.SUPERVISION_CATALOGOS.SUPERVISORES_AUTORIZADOS_BASE
                : [
                    { nombre: 'Ana Moreno', email: '' },
                    { nombre: 'Ana Ponce', email: 'aponce@grupomacdel.com' },
                    { nombre: 'Angela Flores', email: 'aflores@grupomacdel.com' },
                    { nombre: 'Eva García', email: 'egarcia@grupomacdel.com' },
                    { nombre: 'Henry Ávila', email: 'havila@grupomacdel.com' },
                    { nombre: 'Mario Hernandez', email: 'mfhernandez@grupomacdel.com' },
                    { nombre: 'Marvin Motiño', email: 'mmotino@grupomacdel.com' },
                    { nombre: 'Nahún Barahona', email: 'nbarahona@grupomacdel.com' },
                    { nombre: 'Noe Izaguirre', email: 'nizaguirre@grupomacdel.com' },
                    { nombre: 'Victor Lara', email: 'vglara@grupomacdel.com' }
                ];

            const batch = sdk.writeBatch(db);
            for (const item of baseCatalog) {
                const limpio = truncar(item.nombre, 100);
                if (limpio.length < 2) continue;
                const docId = slugId(limpio, 'sup');
                const supRef = sdk.doc(db, 'sup_supervisores', docId);
                const supSnap = await sdk.getDoc(supRef);
                if (!supSnap.exists()) {
                    batch.set(supRef, {
                        nombre: limpio,
                        estado: 'Activo',
                        linkedUid: '',
                        createdAt: sdk.serverTimestamp(),
                        updatedAt: sdk.serverTimestamp()
                    });
                }

                const emailNorm = normalizarEmail(item.email);
                if (esEmailValido(emailNorm)) {
                    const accRef = sdk.doc(db, 'sup_accesos', emailNorm);
                    const accSnap = await sdk.getDoc(accRef);
                    if (!accSnap.exists()) {
                        batch.set(accRef, {
                            email: emailNorm,
                            nombre: limpio,
                            supervisorId: docId,
                            estado: 'Activo',
                            rol: 'supervisor',
                            linkedUid: '',
                            createdAt: sdk.serverTimestamp(),
                            updatedAt: sdk.serverTimestamp()
                        });
                    }
                }
            }

            // Remover al Administrador principal (Jeancarlo Zelaya) de la lista de supervisores si existía de siembra previa
            const adminSupRef = sdk.doc(db, 'sup_supervisores', 'sup_jeancarlo_zelaya');
            const adminSupSnap = await sdk.getDoc(adminSupRef);
            if (adminSupSnap.exists()) {
                batch.delete(adminSupRef);
            }

            batch.set(markerRef, {
                version: 1,
                updatedAt: sdk.serverTimestamp()
            });
            await batch.commit();
            try { localStorage.setItem(SEED_FLAG_KEY, '1'); } catch (e) {}
        } catch (err) {
            console.warn('No se pudo inicializar la lista de correos autorizados:', err);
        }
    }

    async function asegurarNahunYVictorEnAccesos() {
        const NV_FLAG_KEY = 'pibrisa_sup_nv_accesos_v1';
        try {
            if (localStorage.getItem(NV_FLAG_KEY) === '1') return;
        } catch (e) {}
        const currentUser = auth && auth.currentUser;
        if (!currentUser || !esEmailSuperAdmin(currentUser.email)) return;
        try {
            const markerRef = sdk.doc(db, 'sup_config', 'accesos_nv_v1');
            const markerSnap = await sdk.getDoc(markerRef);
            if (markerSnap.exists()) {
                try { localStorage.setItem(NV_FLAG_KEY, '1'); } catch (e) {}
                return;
            }

            const objetivos = [
                { nombre: 'Nahún Barahona', email: 'nbarahona@grupomacdel.com', docId: 'sup_nahun_barahona' },
                { nombre: 'Victor Lara', email: 'vglara@grupomacdel.com', docId: 'sup_victor_lara' }
            ];

            let usrDocs = [];
            try {
                const usrSnap = await sdk.getDocs(sdk.query(sdk.collection(db, 'sup_usuarios'), sdk.limit(150)));
                usrDocs = usrSnap.docs.map(d => ({ uid: d.id, ...d.data() }));
            } catch (e) {}

            const batch = sdk.writeBatch(db);
            for (const item of objetivos) {
                const matchUsr = usrDocs.find(u => String(u.nombre || '').trim().toLowerCase() === item.nombre.toLowerCase());
                const uidExist = matchUsr ? matchUsr.uid : '';
                const supRef = sdk.doc(db, 'sup_supervisores', item.docId);
                const supSnap = await sdk.getDoc(supRef);
                if (!supSnap.exists()) {
                    batch.set(supRef, {
                        nombre: item.nombre,
                        estado: 'Activo',
                        linkedUid: uidExist,
                        createdAt: sdk.serverTimestamp(),
                        updatedAt: sdk.serverTimestamp()
                    });
                }
                const accRef = sdk.doc(db, 'sup_accesos', item.email);
                const accSnap = await sdk.getDoc(accRef);
                const yaDesignadoAdmin = accSnap.exists() && accSnap.data().rol === 'admin';
                if (!accSnap.exists()) {
                    batch.set(accRef, {
                        email: item.email,
                        nombre: item.nombre,
                        supervisorId: item.docId,
                        estado: 'Activo',
                        rol: 'supervisor',
                        linkedUid: uidExist,
                        createdAt: sdk.serverTimestamp(),
                        updatedAt: sdk.serverTimestamp()
                    });
                }
                if (uidExist && !yaDesignadoAdmin && matchUsr && matchUsr.role === 'admin') {
                    batch.update(sdk.doc(db, 'sup_usuarios', uidExist), {
                        role: 'supervisor',
                        updatedAt: sdk.serverTimestamp()
                    });
                    const legacyAdmRef = sdk.doc(db, 'sup_admins', uidExist);
                    const legacyAdmSnap = await sdk.getDoc(legacyAdmRef);
                    if (legacyAdmSnap.exists()) {
                        batch.delete(legacyAdmRef);
                    }
                }
            }

            batch.set(markerRef, {
                version: 1,
                updatedAt: sdk.serverTimestamp()
            });
            await batch.commit();
            try { localStorage.setItem(NV_FLAG_KEY, '1'); } catch (e) {}
            _adminRosterCache = null;
        } catch (err) {
            console.warn('No se pudo migrar accesos base de Nahún y Victor:', err);
        }
    }

    function traducirErrorAuth(err) {
        const code = String((err && err.code) || '').toLowerCase();
        switch (code) {
            case 'auth/invalid-credential':
            case 'auth/wrong-password':
            case 'auth/user-not-found':
                return 'Correo o contraseña incorrectos. Si es tu primer ingreso, usa "Activar mi cuenta" o solicita al administrador tu contraseña inicial.';
            case 'auth/invalid-email':
                return 'Ingresa un correo electrónico válido (ejemplo: usuario@grupomacdel.com).';
            case 'auth/email-already-in-use':
                return 'Este correo ya está activado. Ingresa directamente con tu contraseña o usa "¿Olvidaste tu contraseña?".';
            case 'auth/weak-password':
                return 'La contraseña debe tener al menos 6 caracteres.';
            case 'auth/requires-recent-login':
                return 'Por seguridad, cierra sesión e inicia nuevamente antes de cambiar tu contraseña.';
            case 'auth/too-many-requests':
                return 'Demasiados intentos seguidos. Espera unos minutos e intenta nuevamente.';
            case 'auth/operation-not-allowed':
                return 'El acceso con correo y contraseña aún no está activado en Firebase. El administrador debe habilitar "Correo electrónico/contraseña" en Firebase Console.';
            case 'auth/popup-closed-by-user':
                return 'Se cerró la ventana de Google antes de completar el inicio de sesión.';
            case 'auth/popup-blocked':
                return 'El navegador bloqueó la ventana emergente de Google. Permite ventanas emergentes o ingresa con tu correo y contraseña.';
            case 'auth/unauthorized-domain':
                return 'Este dominio aún no está autorizado en Firebase Authentication.';
            case 'auth/network-request-failed':
                return 'No se pudo conectar a internet para verificar tu cuenta.';
            default:
                return (err && err.message) ? err.message : 'No se pudo completar el acceso.';
        }
    }

    async function iniciarSesionGoogle() {
        await ensureInit();
        let cred;
        try {
            cred = await sdk.signInWithPopup(auth, googleProvider);
        } catch (err) {
            throw new Error(traducirErrorAuth(err));
        }
        const user = cred && cred.user;
        if (!user) throw new Error('No se pudo completar el inicio de sesión con Google.');
        if (!user.emailVerified) {
            await sdk.signOut(auth);
            throw new Error('Tu cuenta de Google debe tener el correo verificado.');
        }

        const esAdmin = await verificarEsAdmin(user);
        if (esAdmin) {
            return await asegurarPerfilAdmin(user);
        }

        return await validarYResolverSupervisorAutorizado(user);
    }

    async function iniciarSesionCorreo({ email = '', password = '' } = {}) {
        await ensureInit();
        const emailLimpio = normalizarEmail(email);
        const pass = String(password || '');
        if (!esEmailValido(emailLimpio)) {
            throw new Error('Ingresa un correo electrónico válido.');
        }
        if (pass.length < 6) {
            throw new Error('Ingresa tu contraseña (mínimo 6 caracteres).');
        }

        let cred;
        try {
            cred = await sdk.signInWithEmailAndPassword(auth, emailLimpio, pass);
        } catch (err) {
            if (err && (err.code === 'auth/invalid-credential' || err.code === 'auth/user-not-found')) {
                // Si el correo autorizado aún no ha sido creado en Auth (ej. primer ingreso de admin o supervisor sin clave precargada),
                // intentar activarlo de forma transparente; si ya existía, devolver error limpio de contraseña incorrecta.
                try {
                    return await activarCuentaAutorizada({ email: emailLimpio, password: pass, _desdeLogin: true });
                } catch (actErr) {
                    if (actErr && actErr._yaExistia) {
                        throw new Error('Correo o contraseña incorrectos.');
                    }
                    throw actErr;
                }
            }
            throw new Error(traducirErrorAuth(err));
        }
        const user = cred && cred.user;
        if (!user) throw new Error('No se pudo iniciar sesión.');

        const requiereVerificacionAdmin = esEmailSuperAdmin(user.email) || (await esAccesoDesignadoAdmin(user.email));
        if (requiereVerificacionAdmin) {
            if (!user.emailVerified) {
                try { await user.reload(); } catch (e) {}
            }
            if (!user.emailVerified) {
                try {
                    auth.languageCode = 'es';
                    const acs = construirActionCodeSettings();
                    if (acs) {
                        await sdk.sendEmailVerification(user, acs).catch(() => sdk.sendEmailVerification(user));
                    } else {
                        await sdk.sendEmailVerification(user);
                    }
                } catch (e) {}
                await sdk.signOut(auth);
                return {
                    needsEmailVerification: true,
                    email: user.email || emailLimpio
                };
            }
            try { await user.getIdToken(true); } catch (e) {}
        }

        const esAdmin = await verificarEsAdmin(user);
        if (esAdmin) {
            return await asegurarPerfilAdmin(user);
        }

        return await validarYResolverSupervisorAutorizado(user);
    }

    async function activarCuentaAutorizada({ email = '', password = '', _desdeLogin = false } = {}) {
        await ensureInit();
        const emailLimpio = normalizarEmail(email);
        const pass = String(password || '');
        if (!esEmailValido(emailLimpio)) {
            throw new Error('Ingresa tu correo corporativo (ej. nizaguirre@grupomacdel.com).');
        }
        if (pass.length < 6) {
            throw new Error('La contraseña debe tener al menos 6 caracteres.');
        }

        let cred;
        try {
            cred = await sdk.createUserWithEmailAndPassword(auth, emailLimpio, pass);
        } catch (err) {
            if (err && err.code === 'auth/email-already-in-use') {
                if (_desdeLogin) {
                    const e = new Error('Correo o contraseña incorrectos.');
                    e._yaExistia = true;
                    throw e;
                }
                return await iniciarSesionCorreo({ email: emailLimpio, password: pass });
            }
            throw new Error(traducirErrorAuth(err));
        }
        const user = cred && cred.user;
        if (!user) throw new Error('No se pudo activar la cuenta.');

        const esAdminEmail = esEmailAdminBootstrap(emailLimpio);
        if (esAdminEmail) {
            const nombreAdmin = ADMIN_NAMES_BY_EMAIL[emailLimpio] || 'ADMINISTRADOR';
            try { await sdk.updateProfile(user, { displayName: nombreAdmin }); } catch (e) {}
            if (!user.emailVerified) {
                try {
                    auth.languageCode = 'es';
                    const acs = construirActionCodeSettings();
                    if (acs) {
                        await sdk.sendEmailVerification(user, acs).catch(() => sdk.sendEmailVerification(user));
                    } else {
                        await sdk.sendEmailVerification(user);
                    }
                } catch (e) {}
                await sdk.signOut(auth);
                return {
                    needsEmailVerification: true,
                    created: true,
                    email: user.email || emailLimpio
                };
            }
            return await asegurarPerfilAdmin(user);
        }

        // Verificar contra /sup_accesos/{email} o /sup_capital_humano_accesos/{email}; si NO está autorizado, eliminar cuenta Auth al instante
        const acceso = await obtenerAccesoPorEmail(emailLimpio);
        if (!acceso) {
            const accesoCH = await obtenerAccesoCapitalHumanoPorEmail(emailLimpio);
            if (accesoCH && accesoCH.estado === 'Activo') {
                try { await sdk.updateProfile(user, { displayName: accesoCH.nombre }); } catch (e) {}
                await vincularUidEnCapitalHumano(emailLimpio, user.uid);
                return construirSesionCapitalHumano(user, accesoCH);
            }
            try { await user.delete(); } catch (e) {
                try { await sdk.signOut(auth); } catch (e2) {}
            }
            throw new Error(
                accesoCH && accesoCH.estado === 'Deshabilitado'
                    ? 'Tu cuenta de Capital Humano está deshabilitada. Contacta al administrador.'
                    : 'Acceso restringido: este correo no está autorizado en el sistema. Solicita al administrador que lo agregue primero.'
            );
        }
        if (acceso.estado === 'Deshabilitado') {
            try { await user.delete(); } catch (e) {
                try { await sdk.signOut(auth); } catch (e2) {}
            }
            throw new Error('Tu cuenta está deshabilitada. Contacta al administrador.');
        }

        try { await sdk.updateProfile(user, { displayName: acceso.nombre }); } catch (e) {}
        const ses = await registrarPerfilSupervisor(user, acceso.nombre, { permitirReactivar: acceso.estado === 'Activo' });
        await vincularUidEnAcceso(emailLimpio, user.uid);
        return ses;
    }

    async function provisionarCuentaSupervisorAdmin({ email = '', password = '', nombre = '' } = {}) {
        await ensureInit();
        const emailLimpio = normalizarEmail(email);
        const pass = String(password || '');
        if (!esEmailValido(emailLimpio)) {
            throw new Error('Ingresa un correo electrónico válido.');
        }
        if (pass.length < 6) {
            throw new Error('La contraseña inicial debe tener al menos 6 caracteres.');
        }
        const tempName = 'pb-admin-provision-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
        let tempApp = null;
        try {
            tempApp = sdk.initializeApp(fbConfig, tempName);
            const tempAuth = sdk.getAuth(tempApp);
            tempAuth.languageCode = 'es';
            const cred = await sdk.createUserWithEmailAndPassword(tempAuth, emailLimpio, pass);
            const newUser = cred && cred.user;
            if (newUser && nombre) {
                try { await sdk.updateProfile(newUser, { displayName: truncar(nombre, 100) }); } catch (e) {}
            }
            const createdUid = newUser ? newUser.uid : '';
            await sdk.signOut(tempAuth);
            return { created: true, alreadyExists: false, uid: createdUid, email: emailLimpio };
        } catch (err) {
            if (err && err.code === 'auth/email-already-in-use') {
                return { created: false, alreadyExists: true, uid: '', email: emailLimpio };
            }
            throw new Error(traducirErrorAuth(err));
        } finally {
            if (tempApp && typeof sdk.deleteApp === 'function') {
                try { await sdk.deleteApp(tempApp); } catch (e) {}
            }
        }
    }

    async function cambiarPasswordPropia({ passwordActual = '', passwordNueva = '' } = {}) {
        const user = await waitForAuthReady();
        if (!user) throw new Error('Debes tener sesión iniciada.');
        const tienePassword = Array.isArray(user.providerData) &&
            user.providerData.some(p => p && p.providerId === 'password');
        if (!tienePassword) {
            throw new Error('Esta sesión inició con Google. Cambia tu contraseña desde tu cuenta de Google o solicita un enlace de recuperación.');
        }
        if (String(passwordNueva || '').length < 6) {
            throw new Error('La nueva contraseña debe tener al menos 6 caracteres.');
        }
        try {
            const cred = sdk.EmailAuthProvider.credential(user.email, String(passwordActual || ''));
            await sdk.reauthenticateWithCredential(user, cred);
            await sdk.updatePassword(user, String(passwordNueva));
            return { ok: true };
        } catch (err) {
            if (err && (err.code === 'auth/invalid-credential' || err.code === 'auth/wrong-password')) {
                throw new Error('La contraseña actual es incorrecta.');
            }
            throw new Error(traducirErrorAuth(err));
        }
    }

    async function tieneMetodoPasswordActual() {
        const user = await waitForAuthReady();
        if (!user) return false;
        return Array.isArray(user.providerData) &&
            user.providerData.some(p => p && p.providerId === 'password');
    }

    async function verificarPasswordActual(password) {
        const user = await waitForAuthReady();
        if (!user) throw new Error('Debes tener sesión iniciada.');
        const pass = String(password || '');
        if (!pass) throw new Error('Ingresa tu contraseña de administrador.');
        const tienePassword = Array.isArray(user.providerData) &&
            user.providerData.some(p => p && p.providerId === 'password');
        if (!tienePassword) {
            throw new Error('Tu sesión actual inició únicamente con Google. Confirma tu identidad con Google o configura una contraseña.');
        }
        try {
            const cred = sdk.EmailAuthProvider.credential(user.email, pass);
            await sdk.reauthenticateWithCredential(user, cred);
            return { ok: true, method: 'password' };
        } catch (err) {
            if (err && (err.code === 'auth/invalid-credential' || err.code === 'auth/wrong-password')) {
                throw new Error('La contraseña de administrador es incorrecta.');
            }
            if (err && err.code === 'auth/too-many-requests') {
                throw new Error('Demasiados intentos fallidos. Espera un momento antes de volver a intentar.');
            }
            throw new Error(traducirErrorAuth(err));
        }
    }

    async function reautenticarConGoogleActual() {
        const user = await waitForAuthReady();
        if (!user) throw new Error('Debes tener sesión iniciada.');
        if (!googleProvider || typeof sdk.reauthenticateWithPopup !== 'function') {
            throw new Error('No se pudo iniciar la verificación con Google.');
        }
        try {
            await sdk.reauthenticateWithPopup(user, googleProvider);
            return { ok: true, method: 'google' };
        } catch (err) {
            if (err && (err.code === 'auth/popup-closed-by-user' || err.code === 'auth/cancelled-popup-request')) {
                throw new Error('Se canceló la verificación con Google.');
            }
            throw new Error(traducirErrorAuth(err));
        }
    }

    function construirActionCodeSettings() {
        try {
            if (typeof window !== 'undefined' && window.location && /^https?:$/i.test(window.location.protocol)) {
                const url = new URL('./index.html', window.location.href).href;
                if (/^https?:\/\//i.test(url)) {
                    return { url, handleCodeInApp: false };
                }
            }
        } catch (e) {}
        return null;
    }

    async function restablecerPasswordCorreo(email) {
        await ensureInit();
        const emailLimpio = normalizarEmail(email);
        if (!esEmailValido(emailLimpio)) {
            throw new Error('Escribe primero tu correo electrónico para enviarte el enlace de recuperación.');
        }
        try {
            auth.languageCode = 'es';
            const acs = construirActionCodeSettings();
            if (acs) {
                try {
                    await sdk.sendPasswordResetEmail(auth, emailLimpio, acs);
                } catch (acsErr) {
                    if (acsErr && (acsErr.code === 'auth/unauthorized-continue-uri' || acsErr.code === 'auth/invalid-continue-uri')) {
                        await sdk.sendPasswordResetEmail(auth, emailLimpio);
                    } else {
                        throw acsErr;
                    }
                }
            } else {
                await sdk.sendPasswordResetEmail(auth, emailLimpio);
            }
            return { ok: true, email: emailLimpio };
        } catch (err) {
            throw new Error(traducirErrorAuth(err));
        }
    }

    async function completarRegistroSupervisor(nombreSupervisor) {
        await ensureInit();
        const user = auth && auth.currentUser;
        if (!user) throw new Error('No hay una cuenta activa.');
        return await registrarPerfilSupervisor(user, nombreSupervisor);
    }

    async function resolverSesionActualFirebase() {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            const offErr = new Error('Sin conexión a internet');
            offErr.code = 'offline';
            throw offErr;
        }
        const user = await waitForAuthReady();
        if (!user) return null;
        const requiereVerificacionAdmin = esEmailSuperAdmin(user.email) || (await esAccesoDesignadoAdmin(user.email));
        if (requiereVerificacionAdmin) {
            if (!user.emailVerified) {
                try { await user.reload(); } catch (e) {}
            }
            if (!user.emailVerified) {
                return null;
            }
            try { await user.getIdToken(true); } catch (e) {}
        }
        const esAdmin = await verificarEsAdmin(user);
        if (esAdmin) {
            return await asegurarPerfilAdmin(user);
        }
        const acceso = await obtenerAccesoPorEmail(user.email);
        if (!acceso) {
            const accesoCH = await obtenerAccesoCapitalHumanoPorEmail(user.email);
            if (accesoCH && accesoCH.estado === 'Activo') {
                if (String(accesoCH.linkedUid || '') !== String(user.uid || '')) {
                    vincularUidEnCapitalHumano(user.email, user.uid).catch(() => {});
                }
                return construirSesionCapitalHumano(user, accesoCH);
            }
            try { await sdk.signOut(auth); } catch (e) {}
            return null;
        }
        if (acceso.estado === 'Deshabilitado') {
            try { await sdk.signOut(auth); } catch (e) {}
            return null;
        }
        const perfil = await obtenerPerfilUsuario(user.uid).catch(() => null);
        const nombreFinal = acceso.nombre || (perfil && perfil.nombre) || 'Supervisor';
        if (!perfil || perfil.nombre !== nombreFinal || perfil.estado !== 'Activo') {
            try { await registrarPerfilSupervisor(user, nombreFinal, { permitirReactivar: acceso.estado === 'Activo' }); } catch (e) {}
        }
        if (String(acceso.linkedUid || '') !== String(user.uid || '')) {
            vincularUidEnAcceso(user.email, user.uid).catch(() => {});
        }
        return {
            uid: user.uid,
            role: 'supervisor',
            supervisor: nombreFinal,
            displayName: nombreFinal,
            email: user.email || '',
            photoUrl: truncar((perfil && perfil.photoUrl) || user.photoURL || '', 500),
            token: `fb:${user.uid}`
        };
    }

    const SUP_ACTIVOS_CACHE_KEY = 'pibrisa_sup_activos_cache_v1';
    const SUP_ACTIVOS_TTL_MS = 10 * 60 * 1000;
    const IDB_NAME = 'pibrisa_sup_delta_cache_v1';
    const IDB_STORE = 'buckets';
    const DELTA_COOLDOWN_MS = 60 * 1000;
    const DELTA_OVERLAP_MS = 30 * 1000;
    const INITIAL_CURSOR_BUFFER_MS = 5 * 60 * 1000;
    const SUP_CACHE_TTL_MS = 15 * 60 * 1000;
    const FULL_RECONCILE_MS = 7 * 24 * 60 * 60 * 1000;

    let _idbPromise = null;
    const _bucketMemFallback = new Map();
    const _inflightSync = new Map();
    let _adminRosterCache = null;
    let _adminRosterCacheAt = 0;

    function extraerUpdatedAtMs(ts) {
        if (!ts) return 0;
        if (typeof ts.toMillis === 'function') return ts.toMillis();
        if (typeof ts.seconds === 'number') return ts.seconds * 1000 + Math.floor((ts.nanoseconds || 0) / 1e6);
        if (typeof ts === 'number' && Number.isFinite(ts)) return ts;
        return 0;
    }

    function abrirIdb() {
        if (_idbPromise) return _idbPromise;
        _idbPromise = new Promise((resolve) => {
            if (typeof indexedDB === 'undefined') {
                resolve(null);
                return;
            }
            try {
                const req = indexedDB.open(IDB_NAME, 1);
                req.onupgradeneeded = () => {
                    const idb = req.result;
                    if (!idb.objectStoreNames.contains(IDB_STORE)) {
                        idb.createObjectStore(IDB_STORE, { keyPath: 'key' });
                    }
                };
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => resolve(null);
                req.onblocked = () => resolve(null);
            } catch (e) {
                resolve(null);
            }
        });
        return _idbPromise;
    }

    async function leerBucket(key) {
        const idb = await abrirIdb();
        if (idb) {
            try {
                const val = await new Promise((resolve, reject) => {
                    const tx = idb.transaction(IDB_STORE, 'readonly');
                    const store = tx.objectStore(IDB_STORE);
                    const req = store.get(key);
                    req.onsuccess = () => resolve(req.result || null);
                    req.onerror = () => reject(req.error);
                });
                if (val) {
                    _bucketMemFallback.set(key, val);
                    return val;
                }
                return null;
            } catch (e) {}
        }
        return _bucketMemFallback.get(key) || null;
    }

    async function guardarBucket(bucket) {
        if (!bucket || !bucket.key) return;
        _bucketMemFallback.set(bucket.key, bucket);
        const idb = await abrirIdb();
        if (idb) {
            try {
                await new Promise((resolve, reject) => {
                    const tx = idb.transaction(IDB_STORE, 'readwrite');
                    tx.objectStore(IDB_STORE).put(bucket);
                    tx.oncomplete = () => resolve();
                    tx.onerror = () => reject(tx.error);
                });
            } catch (e) {}
        }
    }

    function limpiarResumenMenuSession() {
        try {
            const keysToRemove = [];
            for (let i = 0; i < sessionStorage.length; i++) {
                const k = sessionStorage.key(i);
                if (k && (k.startsWith('pibrisa_sup_qcache_v1_') || k.startsWith('pibrisa_menu_summary_ts_') || k.startsWith('pibrisa_menu_summary_data_'))) {
                    keysToRemove.push(k);
                }
            }
            keysToRemove.forEach(k => sessionStorage.removeItem(k));
        } catch (e) {}
    }

    async function limpiarTodosBuckets() {
        _bucketMemFallback.clear();
        limpiarResumenMenuSession();
        const idb = await abrirIdb();
        if (idb) {
            try {
                await new Promise((resolve) => {
                    const tx = idb.transaction(IDB_STORE, 'readwrite');
                    tx.objectStore(IDB_STORE).clear();
                    tx.oncomplete = () => resolve();
                    tx.onerror = () => resolve();
                });
            } catch (e) {}
        }
    }

    function crearBucketAdminVacio(colName) {
        return {
            key: `admin_${colName}`,
            docs: {},
            hydrated: {},
            deltaCursorMs: 0,
            lastDeltaSyncAt: 0,
            lastFullReconcileAt: Date.now()
        };
    }

    async function asegurarBucketAdmin(colName) {
        const key = `admin_${colName}`;
        const existing = await leerBucket(key);
        const now = Date.now();
        if (!existing || !existing.docs || !existing.hydrated || (now - (existing.lastFullReconcileAt || 0)) > FULL_RECONCILE_MS) {
            return crearBucketAdminVacio(colName);
        }
        return existing;
    }

    async function sincronizarDeltaAdmin(colName, mapDocFn, { forzarRed = false } = {}) {
        const inflightKey = `delta_${colName}`;
        if (_inflightSync.has(inflightKey)) {
            return _inflightSync.get(inflightKey);
        }
        const tarea = (async () => {
            const bucket = await asegurarBucketAdmin(colName);
            const now = Date.now();
            if (!bucket.deltaCursorMs) {
                return { bucket, applied: 0, reset: false };
            }
            if (!forzarRed && (now - (bucket.lastDeltaSyncAt || 0)) < DELTA_COOLDOWN_MS) {
                const cachedCount = Object.keys(bucket.docs || {}).length;
                if (cachedCount > 0) registrarOperacionFirebase({ ahorroCache: cachedCount });
                return { bucket, applied: 0, reset: false };
            }
            const MAX_PAGES = 4;
            const PAGE_SIZE = 500;
            let cursorConsultaMs = Math.max(0, bucket.deltaCursorMs - DELTA_OVERLAP_MS);
            let maxCursor = bucket.deltaCursorMs;
            let totalAplicados = 0;
            let overflow = false;
            try {
                for (let page = 0; page < MAX_PAGES; page++) {
                    const q = sdk.query(
                        sdk.collection(db, colName),
                        sdk.where('updatedAt', '>', sdk.Timestamp.fromMillis(cursorConsultaMs)),
                        sdk.orderBy('updatedAt', 'asc'),
                        sdk.limit(PAGE_SIZE)
                    );
                    const snap = await sdk.getDocs(q);
                    if (!snap.docs.length) break;
                    let ultimoPageMs = cursorConsultaMs;
                    snap.docs.forEach((d) => {
                        const raw = d.data() || {};
                        const uMs = extraerUpdatedAtMs(raw.updatedAt) || extraerUpdatedAtMs(raw.createdAt) || 0;
                        if (uMs > maxCursor) maxCursor = uMs;
                        if (uMs > ultimoPageMs) ultimoPageMs = uMs;
                        if (raw.eliminado === true) {
                            delete bucket.docs[d.id];
                        } else {
                            bucket.docs[d.id] = mapDocFn(d);
                        }
                    });
                    totalAplicados += snap.docs.length;
                    if (snap.docs.length < PAGE_SIZE) break;
                    if (page === MAX_PAGES - 1 || ultimoPageMs <= cursorConsultaMs) {
                        overflow = true;
                        break;
                    }
                    cursorConsultaMs = ultimoPageMs;
                }
                if (overflow) {
                    const fresh = crearBucketAdminVacio(colName);
                    await guardarBucket(fresh);
                    limpiarResumenMenuSession();
                    return { bucket: fresh, applied: 0, reset: true };
                }
                bucket.deltaCursorMs = maxCursor;
                bucket.lastDeltaSyncAt = Date.now();
                await guardarBucket(bucket);
                const ahorrados = Math.max(0, Object.keys(bucket.docs || {}).length - totalAplicados);
                if (ahorrados > 0) registrarOperacionFirebase({ ahorroCache: ahorrados });
                if (totalAplicados > 0) {
                    limpiarResumenMenuSession();
                }
                return { bucket, applied: totalAplicados, reset: false };
            } catch (err) {
                handleFirestoreError(err, OperationType.LIST, colName);
            }
        })();
        _inflightSync.set(inflightKey, tarea);
        try {
            return await tarea;
        } finally {
            _inflightSync.delete(inflightKey);
        }
    }

    function normalizarNombreBandeja(nombre) {
        const s = truncar(String(nombre || '').replace(/\//g, ' '), 100);
        if (s.length < 2) return '';
        if (s.toUpperCase() === 'ADMINISTRADOR' || s.toUpperCase() === 'SIN ASIGNAR') return '';
        return s;
    }

    function construirCambioId(colName, docId) {
        const prefix = colName === 'sup_programaciones'
            ? 'prg'
            : (colName === 'sup_reportes' ? 'rep' : 'hal');
        const safeDoc = String(docId || '').replace(/[^a-zA-Z0-9_-]/g, '_');
        return `${prefix}_${safeDoc}`.slice(0, 128);
    }

    async function notificarCambiosSupervisor(entradas = []) {
        if (!Array.isArray(entradas) || !entradas.length) return;
        const mapa = new Map();
        entradas.forEach((e) => {
            if (!e || !e.col || !e.docId) return;
            const sup = normalizarNombreBandeja(e.supervisor);
            const docIdClean = truncar(String(e.docId).replace(/[^a-zA-Z0-9_-]/g, '_'), 128);
            if (!sup || !docIdClean) return;
            mapa.set(`${sup}|${e.col}|${docIdClean}`, {
                sup,
                col: e.col,
                docId: docIdClean,
                eliminado: Boolean(e.eliminado)
            });
        });
        const lista = Array.from(mapa.values());
        if (!lista.length) return;
        const CHUNK = 400;
        try {
            for (let i = 0; i < lista.length; i += CHUNK) {
                const batch = sdk.writeBatch(db);
                lista.slice(i, i + CHUNK).forEach((item) => {
                    const cambioId = construirCambioId(item.col, item.docId);
                    batch.set(sdk.doc(db, 'sup_bandeja', item.sup, 'cambios', cambioId), {
                        col: item.col,
                        docId: item.docId,
                        eliminado: item.eliminado,
                        updatedAt: sdk.serverTimestamp()
                    });
                });
                await batch.commit();
            }
        } catch (err) {
            console.warn('No se pudo registrar notificación incremental en sup_bandeja:', err?.message || err);
        }
    }

    async function obtenerDocEnCacheLocal(colName, docId) {
        if (!colName || !docId) return null;
        const keys = obtenerClavesBucketActivas(colName);
        for (const key of keys) {
            const bucket = await leerBucket(key);
            if (bucket && bucket.docs && bucket.docs[docId]) {
                return bucket.docs[docId];
            }
        }
        return null;
    }

    function crearMetaBandejaSupVacia(uid, supNombre) {
        return {
            key: `sup_${uid}_bandeja_meta`,
            supNombre: normalizarNombreBandeja(supNombre),
            deltaCursorMs: 0,
            lastDeltaSyncAt: 0,
            lastFullReconcileAt: Date.now()
        };
    }

    async function resetearBucketsSupervisor(uid, supNombre) {
        const cols = ['sup_programaciones', 'sup_reportes', 'sup_hallazgos'];
        for (const c of cols) {
            await guardarBucket({
                key: `sup_${uid}_${c}`,
                docs: {},
                hydrated: false,
                lastFullReconcileAt: Date.now()
            });
        }
        const meta = crearMetaBandejaSupVacia(uid, supNombre);
        await guardarBucket(meta);
        limpiarResumenMenuSession();
        return meta;
    }

    async function asegurarMetaBandejaSup(uid, supNombre) {
        const key = `sup_${uid}_bandeja_meta`;
        const existing = await leerBucket(key);
        const supClean = normalizarNombreBandeja(supNombre);
        const now = Date.now();
        if (
            !existing ||
            (existing.supNombre && supClean && existing.supNombre !== supClean) ||
            (now - (existing.lastFullReconcileAt || 0)) > FULL_RECONCILE_MS
        ) {
            return await resetearBucketsSupervisor(uid, supClean);
        }
        if (!existing.supNombre && supClean) {
            existing.supNombre = supClean;
            await guardarBucket(existing);
        }
        return existing;
    }

    async function asegurarBucketSup(uid, colName) {
        const key = `sup_${uid}_${colName}`;
        const existing = await leerBucket(key);
        const now = Date.now();
        if (!existing || !existing.docs || existing.hydrated !== true || (now - (existing.lastFullReconcileAt || 0)) > FULL_RECONCILE_MS) {
            return null;
        }
        return existing;
    }

    async function sincronizarDeltaSupervisor(user, supNombre, { forzarRed = false } = {}) {
        const uid = user && user.uid ? user.uid : '';
        const supClean = normalizarNombreBandeja(supNombre);
        if (!uid || !supClean) return { applied: 0, reset: false };
        const inflightKey = `delta_sup_${uid}`;
        if (_inflightSync.has(inflightKey)) {
            return _inflightSync.get(inflightKey);
        }
        const tarea = (async () => {
            const meta = await asegurarMetaBandejaSup(uid, supClean);
            const now = Date.now();
            if (!meta.deltaCursorMs) {
                return { applied: 0, reset: false };
            }
            if (!forzarRed && (now - (meta.lastDeltaSyncAt || 0)) < DELTA_COOLDOWN_MS) {
                registrarOperacionFirebase({ ahorroCache: 15 });
                return { applied: 0, reset: false };
            }
            const MAX_PAGES = 4;
            const PAGE_SIZE = 500;
            let cursorConsultaMs = Math.max(0, meta.deltaCursorMs - DELTA_OVERLAP_MS);
            let maxCursor = meta.deltaCursorMs;
            let overflow = false;
            const cambiosPorCol = {
                sup_programaciones: new Map(),
                sup_reportes: new Map(),
                sup_hallazgos: new Map()
            };
            let totalDocsCambio = 0;

            try {
                for (let page = 0; page < MAX_PAGES; page++) {
                    const q = sdk.query(
                        sdk.collection(db, 'sup_bandeja', supClean, 'cambios'),
                        sdk.where('updatedAt', '>', sdk.Timestamp.fromMillis(cursorConsultaMs)),
                        sdk.orderBy('updatedAt', 'asc'),
                        sdk.limit(PAGE_SIZE)
                    );
                    const snap = await sdk.getDocs(q);
                    if (!snap.docs.length) break;
                    let ultimoPageMs = cursorConsultaMs;
                    snap.docs.forEach((d) => {
                        const raw = d.data() || {};
                        const uMs = extraerUpdatedAtMs(raw.updatedAt) || 0;
                        if (uMs > maxCursor) maxCursor = uMs;
                        if (uMs > ultimoPageMs) ultimoPageMs = uMs;
                        if (raw.col && raw.docId && cambiosPorCol[raw.col]) {
                            cambiosPorCol[raw.col].set(raw.docId, {
                                docId: raw.docId,
                                eliminado: Boolean(raw.eliminado)
                            });
                        }
                    });
                    totalDocsCambio += snap.docs.length;
                    if (snap.docs.length < PAGE_SIZE) break;
                    if (page === MAX_PAGES - 1 || ultimoPageMs <= cursorConsultaMs) {
                        overflow = true;
                        break;
                    }
                    cursorConsultaMs = ultimoPageMs;
                }
            } catch (err) {
                // Si el perfil aún no tiene bandeja o hay error transitorio, degradar sin romper la vista
                console.warn('Delta incremental de supervisor no disponible temporalmente:', err?.message || err);
                return { applied: 0, reset: false, fallbackNeeded: forzarRed };
            }

            if (overflow) {
                await resetearBucketsSupervisor(uid, supClean);
                return { applied: 0, reset: true };
            }

            const mapPorCol = {
                sup_programaciones: (d) => mapDocProgramacion(d),
                sup_reportes: (d) => mapDocReporte(d),
                sup_hallazgos: (d) => mapDocHallazgo(d)
            };

            let aplicados = 0;
            for (const colName of ['sup_programaciones', 'sup_reportes', 'sup_hallazgos']) {
                const mapaCol = cambiosPorCol[colName];
                if (!mapaCol.size) continue;
                const bucket = await asegurarBucketSup(uid, colName);
                if (!bucket) continue;

                const idsBuscar = [];
                let cambioBucket = false;
                mapaCol.forEach((info, docId) => {
                    if (info.eliminado) {
                        if (Object.prototype.hasOwnProperty.call(bucket.docs, docId)) {
                            delete bucket.docs[docId];
                            cambioBucket = true;
                            aplicados++;
                        }
                    } else {
                        idsBuscar.push(docId);
                    }
                });

                const FETCH_CHUNK = 20;
                for (let i = 0; i < idsBuscar.length; i += FETCH_CHUNK) {
                    const lote = idsBuscar.slice(i, i + FETCH_CHUNK);
                    const snaps = await Promise.all(
                        lote.map(id => sdk.getDoc(sdk.doc(db, colName, id)).catch(() => null))
                    );
                    snaps.forEach((snap, idx) => {
                        const docId = lote[idx];
                        if (!snap || !snap.exists()) {
                            if (Object.prototype.hasOwnProperty.call(bucket.docs, docId)) {
                                delete bucket.docs[docId];
                                cambioBucket = true;
                                aplicados++;
                            }
                            return;
                        }
                        const mapped = mapPorCol[colName](snap);
                        if (mapped.eliminado === true) {
                            delete bucket.docs[docId];
                        } else {
                            bucket.docs[docId] = mapped;
                        }
                        cambioBucket = true;
                        aplicados++;
                    });
                }

                if (cambioBucket) {
                    await guardarBucket(bucket);
                }
            }

            meta.deltaCursorMs = maxCursor;
            meta.lastDeltaSyncAt = Date.now();
            await guardarBucket(meta);
            if (aplicados > 0 || totalDocsCambio > 0) {
                limpiarResumenMenuSession();
            }
            return { applied: aplicados, reset: false };
        })();
        _inflightSync.set(inflightKey, tarea);
        try {
            return await tarea;
        } finally {
            _inflightSync.delete(inflightKey);
        }
    }

    function obtenerClavesBucketActivas(colName) {
        const keys = [`admin_${colName}`];
        const uid = auth && auth.currentUser ? auth.currentUser.uid : '';
        if (uid) keys.push(`sup_${uid}_${colName}`);
        return keys;
    }

    async function parchearUpsertCache(colName, mappedDocs = []) {
        if (!Array.isArray(mappedDocs) || !mappedDocs.length) return;
        const keys = obtenerClavesBucketActivas(colName);
        for (const key of keys) {
            const bucket = await leerBucket(key);
            if (!bucket || !bucket.docs) continue;
            mappedDocs.forEach((docObj) => {
                if (!docObj || !docObj.id) return;
                if (docObj.eliminado === true) {
                    delete bucket.docs[docObj.id];
                } else {
                    bucket.docs[docObj.id] = { ...docObj };
                }
            });
            await guardarBucket(bucket);
        }
        limpiarResumenMenuSession();
    }

    async function parchearCamposCache(colName, docId, patchObj = {}) {
        if (!docId || !patchObj) return;
        const keys = obtenerClavesBucketActivas(colName);
        const now = Date.now();
        for (const key of keys) {
            const bucket = await leerBucket(key);
            if (!bucket || !bucket.docs || !bucket.docs[docId]) continue;
            bucket.docs[docId] = {
                ...bucket.docs[docId],
                ...patchObj,
                updatedAtMs: now
            };
            await guardarBucket(bucket);
        }
        limpiarResumenMenuSession();
    }

    async function parchearEliminarCache(colName, ids = []) {
        const lista = Array.isArray(ids) ? ids.filter(Boolean) : [];
        if (!lista.length) return;
        const keys = obtenerClavesBucketActivas(colName);
        for (const key of keys) {
            const bucket = await leerBucket(key);
            if (!bucket || !bucket.docs) continue;
            let cambio = false;
            lista.forEach((id) => {
                if (Object.prototype.hasOwnProperty.call(bucket.docs, id)) {
                    delete bucket.docs[id];
                    cambio = true;
                }
            });
            if (cambio) await guardarBucket(bucket);
        }
        limpiarResumenMenuSession();
    }

    async function marcarDeltaPendiente(colName, { limpiarHidratados = false } = {}) {
        const adminKey = `admin_${colName}`;
        const adminBucket = await leerBucket(adminKey);
        if (adminBucket) {
            if (limpiarHidratados) {
                await guardarBucket(crearBucketAdminVacio(colName));
            } else {
                adminBucket.lastDeltaSyncAt = 0;
                await guardarBucket(adminBucket);
            }
        }
        const uid = auth && auth.currentUser ? auth.currentUser.uid : '';
        if (uid) {
            const metaKey = `sup_${uid}_bandeja_meta`;
            const meta = await leerBucket(metaKey);
            if (meta) {
                meta.lastDeltaSyncAt = 0;
                await guardarBucket(meta);
            }
            if (limpiarHidratados) {
                await guardarBucket({
                    key: `sup_${uid}_${colName}`,
                    docs: {},
                    hydrated: false,
                    lastFullReconcileAt: Date.now()
                });
            }
        }
        limpiarResumenMenuSession();
    }

    function invalidarCacheConsultas() {
        _bucketMemFallback.clear();
        limpiarResumenMenuSession();
        limpiarTodosBuckets().catch(() => {});
    }

    function invalidarCacheSupervisores() {
        _adminRosterCache = null;
        _adminRosterCacheAt = 0;
        try { sessionStorage.removeItem(SUP_ACTIVOS_CACHE_KEY); } catch (e) {}
    }

    async function cerrarSesionGoogle() {
        await ensureInit();
        try {
            await Promise.race([
                authReadyPromise,
                new Promise((resolve) => setTimeout(resolve, 2500))
            ]);
        } catch (e) {}
        if (auth) {
            try {
                await sdk.signOut(auth);
            } catch (e) {
                console.warn('Error en primer intento de signOut:', e);
            }
            if (auth.currentUser) {
                try { await sdk.signOut(auth); } catch (e) {}
            }
        }
        invalidarCacheSupervisores();
        _supPhotosMem = null;
        _supPhotosMemAt = 0;
        try { localStorage.removeItem(SUP_PHOTOS_CACHE_KEY); } catch (e) {}
        try { await limpiarTodosBuckets(); } catch (e) {}
    }

    // =========================================================================
    // SUPERVISORES (ADMIN + LISTA ACTIVA + ALLOWLIST /sup_accesos)
    // =========================================================================

    async function listarSupervisoresActivos(forzarRed = false) {
        await ensureInit();
        const path = 'sup_supervisores';
        if (!auth || !auth.currentUser) {
            return (window.SUPERVISION_CATALOGOS && Array.isArray(window.SUPERVISION_CATALOGOS.SUPERVISORES))
                ? [...window.SUPERVISION_CATALOGOS.SUPERVISORES]
                : [];
        }
        if (!forzarRed) {
            try {
                const raw = sessionStorage.getItem(SUP_ACTIVOS_CACHE_KEY);
                if (raw) {
                    const parsed = JSON.parse(raw);
                    if (parsed && Array.isArray(parsed.nombres) && (Date.now() - (parsed.ts || 0)) < SUP_ACTIVOS_TTL_MS) {
                        return [...parsed.nombres];
                    }
                }
            } catch (e) {}
        }
        try {
            const q = sdk.query(sdk.collection(db, path), sdk.where('estado', '==', 'Activo'), sdk.limit(100));
            const snap = await sdk.getDocs(q);
            const nombres = snap.docs.map(d => String(d.data().nombre || '').trim()).filter(Boolean);
            const fallback = (window.SUPERVISION_CATALOGOS && Array.isArray(window.SUPERVISION_CATALOGOS.SUPERVISORES))
                ? window.SUPERVISION_CATALOGOS.SUPERVISORES
                : [];
            const resultado = Array.from(new Set(nombres.length ? nombres : fallback))
                .sort((a, b) => a.localeCompare(b, 'es'));
            try {
                sessionStorage.setItem(SUP_ACTIVOS_CACHE_KEY, JSON.stringify({ ts: Date.now(), nombres: resultado }));
            } catch (e) {}
            return resultado;
        } catch (err) {
            handleFirestoreError(err, OperationType.LIST, path);
        }
    }

    async function listarSupervisoresAdmin(forzarRed = true) {
        await ensureInit();
        const curUser = auth && auth.currentUser;
        if (curUser && esEmailSuperAdmin(curUser.email)) {
            await asegurarNahunYVictorEnAccesos();
        }
        if (!forzarRed && Array.isArray(_adminRosterCache) && (Date.now() - _adminRosterCacheAt) < 60000) {
            return [..._adminRosterCache];
        }
        const path = 'sup_supervisores';
        try {
            const [supSnap, accSnap, usrSnap] = await Promise.all([
                sdk.getDocs(sdk.query(sdk.collection(db, path), sdk.limit(150))),
                sdk.getDocs(sdk.query(sdk.collection(db, 'sup_accesos'), sdk.limit(150))),
                sdk.getDocs(sdk.query(sdk.collection(db, 'sup_usuarios'), sdk.limit(150)))
            ]);

            const accesoPorSupId = {};
            const accesoPorNombre = {};
            accSnap.docs.forEach(d => {
                const a = d.data();
                const info = {
                    email: a.email || d.id,
                    estado: a.estado || 'Activo',
                    rol: a.rol === 'admin' ? 'admin' : 'supervisor',
                    linkedUid: a.linkedUid || '',
                    supervisorId: a.supervisorId || ''
                };
                if (info.supervisorId) accesoPorSupId[info.supervisorId] = info;
                if (a.nombre) accesoPorNombre[String(a.nombre).trim().toLowerCase()] = info;
            });

            const uidPorNombre = {};
            const mapaFotos = {};
            usrSnap.docs.forEach(d => {
                const u = d.data();
                const nomKey = String(u.nombre || '').trim().toLowerCase();
                if (nomKey && u.photoUrl) {
                    mapaFotos[nomKey] = String(u.photoUrl).trim();
                }
                if (u.nombre) {
                    uidPorNombre[nomKey] = {
                        uid: d.id,
                        role: u.role || 'supervisor',
                        estado: u.estado,
                        photoUrl: String(u.photoUrl || '').trim()
                    };
                }
            });
            guardarCacheFotosSupervisores(mapaFotos);

            const lista = supSnap.docs.map(d => {
                const data = d.data();
                const nomKey = String(data.nombre || '').trim().toLowerCase();
                const acc = accesoPorSupId[d.id] || accesoPorNombre[nomKey] || null;
                const matchUsr = uidPorNombre[nomKey];
                const fotoFinal = String((matchUsr && matchUsr.photoUrl) || data.photoUrl || mapaFotos[nomKey] || '').trim();
                if (nomKey && fotoFinal && !mapaFotos[nomKey]) {
                    mapaFotos[nomKey] = fotoFinal;
                }
                return {
                    id: d.id,
                    nombre: data.nombre || '',
                    email: acc ? acc.email : '',
                    estado: data.estado || 'Activo',
                    rol: (acc && acc.rol === 'admin') ? 'admin' : 'supervisor',
                    linkedUid: (acc && acc.linkedUid) || data.linkedUid || (matchUsr ? matchUsr.uid : ''),
                    photoUrl: fotoFinal
                };
            }).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
            guardarCacheFotosSupervisores(mapaFotos);
            _adminRosterCache = lista;
            _adminRosterCacheAt = Date.now();
            try {
                const activos = lista.filter(s => s.estado === 'Activo').map(s => s.nombre).filter(Boolean);
                if (activos.length) {
                    sessionStorage.setItem(SUP_ACTIVOS_CACHE_KEY, JSON.stringify({ ts: Date.now(), nombres: activos }));
                }
            } catch (e) {}
            return lista;
        } catch (err) {
            handleFirestoreError(err, OperationType.LIST, path);
        }
    }

    async function agregarSupervisor({ nombre, email = '', passwordInicial = '' }) {
        await ensureInit();
        const nombreStr = typeof nombre === 'string' ? nombre : '';
        const limpio = truncar(nombreStr, 100);
        if (limpio.length < 2) throw new Error('Ingresa un nombre válido.');
        const emailNorm = normalizarEmail(email);
        if (email && !esEmailValido(emailNorm)) {
            throw new Error('Ingresa un correo electrónico válido (ejemplo: usuario@grupomacdel.com).');
        }
        if (passwordInicial && String(passwordInicial).length < 6) {
            throw new Error('La contraseña inicial debe tener al menos 6 caracteres.');
        }

        const docId = slugId(limpio, 'sup');
        const path = `sup_supervisores/${docId}`;
        try {
            const ref = sdk.doc(db, 'sup_supervisores', docId);
            const snap = await sdk.getDoc(ref);
            if (snap.exists()) throw new Error('Ya existe un supervisor con ese nombre.');

            if (emailNorm) {
                const accSnap = await sdk.getDoc(sdk.doc(db, 'sup_accesos', emailNorm));
                if (accSnap.exists()) {
                    throw new Error('Ese correo ya está asignado a otro supervisor.');
                }
            }

            let provisionRes = null;
            if (emailNorm && passwordInicial) {
                provisionRes = await provisionarCuentaSupervisorAdmin({
                    email: emailNorm,
                    password: passwordInicial,
                    nombre: limpio
                });
            }

            const batch = sdk.writeBatch(db);
            batch.set(ref, {
                nombre: limpio,
                estado: 'Activo',
                linkedUid: (provisionRes && provisionRes.uid) || '',
                createdAt: sdk.serverTimestamp(),
                updatedAt: sdk.serverTimestamp()
            });
            if (emailNorm) {
                batch.set(sdk.doc(db, 'sup_accesos', emailNorm), {
                    email: emailNorm,
                    nombre: limpio,
                    supervisorId: docId,
                    estado: 'Activo',
                    rol: 'supervisor',
                    linkedUid: (provisionRes && provisionRes.uid) || '',
                    createdAt: sdk.serverTimestamp(),
                    updatedAt: sdk.serverTimestamp()
                });
            }
            await batch.commit();

            const lista = await listarSupervisoresAdmin();
            return {
                supervisores: lista,
                supervisoresActivos: lista.filter(s => s.estado === 'Activo').map(s => s.nombre),
                provision: provisionRes
            };
        } catch (err) {
            if (/Ya existe|correo|contraseña|nombre/i.test(String(err.message || ''))) throw err;
            handleFirestoreError(err, OperationType.CREATE, path);
        }
    }

    async function actualizarEmailSupervisor({ id, nombre, nombreNuevo = '', emailActual = '', emailNuevo = '', passwordInicial = '', estado = 'Activo', linkedUid = '' }) {
        await ensureInit();
        const curUser = auth && auth.currentUser;
        const esSuper = Boolean(curUser && esEmailSuperAdmin(curUser.email));
        const docId = id || slugId(nombre, 'sup');
        const nombreOrig = truncar(nombre, 100);
        const nombreSol = truncar(nombreNuevo || nombreOrig, 100);
        const cambiaNombre = Boolean(nombreSol && nombreSol !== nombreOrig);
        if (cambiaNombre && !esSuper) {
            throw new Error('Solo el administrador principal puede modificar los nombres de acceso.');
        }
        if (cambiaNombre && nombreSol.length < 2) {
            throw new Error('Ingresa un nombre válido (mínimo 2 caracteres).');
        }
        const nombreFinal = cambiaNombre ? nombreSol : nombreOrig;

        const viejoNorm = normalizarEmail(emailActual);
        const nuevoNorm = normalizarEmail(emailNuevo);
        const soloCambioNombreSinCorreo = Boolean(cambiaNombre && !viejoNorm && !nuevoNorm);

        if (!soloCambioNombreSinCorreo && !esEmailValido(nuevoNorm)) {
            throw new Error('Ingresa un correo electrónico válido (ejemplo: usuario@grupomacdel.com).');
        }
        if (passwordInicial && String(passwordInicial).length < 6) {
            throw new Error('La contraseña inicial debe tener al menos 6 caracteres.');
        }

        const path = soloCambioNombreSinCorreo ? `sup_supervisores/${docId}` : `sup_accesos/${nuevoNorm}`;
        try {
            if (cambiaNombre) {
                const supListSnap = await sdk.getDocs(sdk.query(sdk.collection(db, 'sup_supervisores'), sdk.limit(200)));
                const duplicado = supListSnap.docs.find(d =>
                    d.id !== docId &&
                    String(d.data()?.nombre || '').trim().toLowerCase() === nombreFinal.toLowerCase()
                );
                if (duplicado) {
                    throw new Error('Ya existe otro acceso registrado con ese mismo nombre.');
                }
            }

            if (!soloCambioNombreSinCorreo && nuevoNorm !== viejoNorm) {
                const existsNew = await sdk.getDoc(sdk.doc(db, 'sup_accesos', nuevoNorm));
                if (existsNew.exists() && existsNew.data().supervisorId !== docId) {
                    throw new Error('Ese correo ya está asignado a otro supervisor.');
                }
            }

            let provisionRes = null;
            if (!soloCambioNombreSinCorreo && passwordInicial) {
                provisionRes = await provisionarCuentaSupervisorAdmin({
                    email: nuevoNorm,
                    password: passwordInicial,
                    nombre: nombreFinal
                });
            }

            const batch = sdk.writeBatch(db);
            const supRef = sdk.doc(db, 'sup_supervisores', docId);
            const supSnap = await sdk.getDoc(supRef);
            let uidEfectivo = String(linkedUid || (supSnap.exists() ? supSnap.data().linkedUid : '') || '').trim();

            if (cambiaNombre && supSnap.exists()) {
                batch.update(supRef, {
                    nombre: nombreFinal,
                    updatedAt: sdk.serverTimestamp()
                });
            }

            if (!soloCambioNombreSinCorreo) {
                let rolPreservado = 'supervisor';
                if (viejoNorm && viejoNorm !== nuevoNorm) {
                    const viejoSnap = await sdk.getDoc(sdk.doc(db, 'sup_accesos', viejoNorm));
                    if (viejoSnap.exists()) {
                        if (viejoSnap.data().rol === 'admin') rolPreservado = 'admin';
                        if (!uidEfectivo && viejoSnap.data().linkedUid) uidEfectivo = String(viejoSnap.data().linkedUid).trim();
                    }
                    batch.delete(sdk.doc(db, 'sup_accesos', viejoNorm));
                }
                const accRef = sdk.doc(db, 'sup_accesos', nuevoNorm);
                const accSnap = await sdk.getDoc(accRef);
                if (accSnap.exists()) {
                    const rolActual = accSnap.data().rol === 'admin' ? 'admin' : rolPreservado;
                    if (!uidEfectivo && accSnap.data().linkedUid) uidEfectivo = String(accSnap.data().linkedUid).trim();
                    batch.update(accRef, {
                        nombre: nombreFinal,
                        supervisorId: docId,
                        estado: estado === 'Deshabilitado' ? 'Deshabilitado' : 'Activo',
                        rol: rolActual,
                        linkedUid: (provisionRes && provisionRes.uid) || accSnap.data().linkedUid || uidEfectivo || '',
                        updatedAt: sdk.serverTimestamp()
                    });
                } else {
                    batch.set(accRef, {
                        email: nuevoNorm,
                        nombre: nombreFinal,
                        supervisorId: docId,
                        estado: estado === 'Deshabilitado' ? 'Deshabilitado' : 'Activo',
                        rol: rolPreservado,
                        linkedUid: (provisionRes && provisionRes.uid) || uidEfectivo || '',
                        createdAt: sdk.serverTimestamp(),
                        updatedAt: sdk.serverTimestamp()
                    });
                }
            }

            if (cambiaNombre && uidEfectivo) {
                const usrRef = sdk.doc(db, 'sup_usuarios', uidEfectivo);
                const usrSnap = await sdk.getDoc(usrRef);
                if (usrSnap.exists()) {
                    batch.update(usrRef, {
                        nombre: nombreFinal,
                        updatedAt: sdk.serverTimestamp()
                    });
                }
                const admRef = sdk.doc(db, 'sup_admins', uidEfectivo);
                const admSnap = await sdk.getDoc(admRef);
                if (admSnap.exists()) {
                    batch.update(admRef, {
                        nombre: nombreFinal
                    });
                }
            }

            await batch.commit();
            _adminRosterCache = null;
            try { localStorage.removeItem(SUP_ACTIVOS_CACHE_KEY); } catch (e) {}

            const lista = await listarSupervisoresAdmin(true);
            return {
                supervisores: lista,
                supervisoresActivos: lista.filter(s => s.estado === 'Activo').map(s => s.nombre),
                provision: provisionRes,
                nombreActualizado: cambiaNombre ? nombreFinal : ''
            };
        } catch (err) {
            if (/correo|contraseña|asignado|nombre|administrador principal/i.test(String(err.message || ''))) throw err;
            handleFirestoreError(err, OperationType.WRITE, path);
        }
    }

    async function cambiarEstadoSupervisor({ id, nombre, email = '', estado, linkedUid }) {
        await ensureInit();
        const docId = id || slugId(nombre, 'sup');
        const estadoNorm = estado === 'Deshabilitado' ? 'Deshabilitado' : 'Activo';
        const emailNorm = normalizarEmail(email);
        const path = `sup_supervisores/${docId}`;
        const curUser = auth && auth.currentUser;
        const esSuper = Boolean(curUser && esEmailSuperAdmin(curUser.email));
        try {
            const batch = sdk.writeBatch(db);
            const supRef = sdk.doc(db, 'sup_supervisores', docId);
            const supSnap = await sdk.getDoc(supRef).catch(() => null);
            let uidEfectivo = String(linkedUid || (supSnap && supSnap.exists() ? supSnap.data().linkedUid : '') || '').trim();
            batch.update(supRef, {
                estado: estadoNorm,
                updatedAt: sdk.serverTimestamp()
            });
            if (esEmailValido(emailNorm)) {
                const accRef = sdk.doc(db, 'sup_accesos', emailNorm);
                const accSnap = await sdk.getDoc(accRef);
                if (accSnap.exists()) {
                    if (!uidEfectivo && accSnap.data().linkedUid) {
                        uidEfectivo = String(accSnap.data().linkedUid).trim();
                    }
                    const upd = {
                        estado: estadoNorm,
                        updatedAt: sdk.serverTimestamp()
                    };
                    if (estadoNorm === 'Deshabilitado' && esSuper && accSnap.data().rol === 'admin') {
                        upd.rol = 'supervisor';
                    }
                    batch.update(accRef, upd);
                }
            }
            if (uidEfectivo) {
                const usrRef = sdk.doc(db, 'sup_usuarios', uidEfectivo);
                const usrSnap = await sdk.getDoc(usrRef);
                if (usrSnap.exists() && (usrSnap.data().role !== 'admin' || esSuper)) {
                    const updUsr = {
                        estado: estadoNorm,
                        updatedAt: sdk.serverTimestamp()
                    };
                    if (estadoNorm === 'Deshabilitado' && esSuper && usrSnap.data().role === 'admin') {
                        updUsr.role = 'supervisor';
                    }
                    batch.update(usrRef, updUsr);
                }
                if (estadoNorm === 'Deshabilitado' && esSuper) {
                    const admRef = sdk.doc(db, 'sup_admins', uidEfectivo);
                    const admSnap = await sdk.getDoc(admRef);
                    if (admSnap.exists()) batch.delete(admRef);
                }
            }
            await batch.commit();
            const lista = await listarSupervisoresAdmin();
            return {
                supervisores: lista,
                supervisoresActivos: lista.filter(s => s.estado === 'Activo').map(s => s.nombre)
            };
        } catch (err) {
            handleFirestoreError(err, OperationType.UPDATE, path);
        }
    }

    async function cambiarRolSupervisor({ id, nombre, email = '', rol = 'supervisor', linkedUid = '' }) {
        await ensureInit();
        const curUser = auth && auth.currentUser;
        if (!curUser || !esEmailSuperAdmin(curUser.email)) {
            throw new Error('Solo el administrador principal puede designar o quitar administradores.');
        }
        const emailNorm = normalizarEmail(email);
        if (!esEmailValido(emailNorm)) {
            throw new Error('Asigna primero un correo electrónico válido antes de designarlo como administrador.');
        }
        const rolNorm = rol === 'admin' ? 'admin' : 'supervisor';
        const path = `sup_accesos/${emailNorm}`;
        try {
            const accRef = sdk.doc(db, 'sup_accesos', emailNorm);
            const accSnap = await sdk.getDoc(accRef);
            if (!accSnap.exists()) {
                throw new Error('Primero guarda el correo autorizado de este usuario.');
            }
            if (rolNorm === 'admin' && accSnap.data().estado === 'Deshabilitado') {
                throw new Error('Habilita primero este acceso antes de designarlo como administrador.');
            }

            const uidEfectivo = String(linkedUid || accSnap.data().linkedUid || '').trim();
            const batch = sdk.writeBatch(db);
            batch.update(accRef, {
                rol: rolNorm,
                updatedAt: sdk.serverTimestamp()
            });

            if (uidEfectivo) {
                const admRef = sdk.doc(db, 'sup_admins', uidEfectivo);
                const admSnap = await sdk.getDoc(admRef);
                if (rolNorm === 'admin') {
                    if (!admSnap.exists()) {
                        batch.set(admRef, {
                            uid: uidEfectivo,
                            nombre: truncar(nombre || accSnap.data().nombre || 'Administrador', 100),
                            createdAt: sdk.serverTimestamp()
                        });
                    }
                } else if (admSnap.exists()) {
                    batch.delete(admRef);
                }

                const usrRef = sdk.doc(db, 'sup_usuarios', uidEfectivo);
                const usrSnap = await sdk.getDoc(usrRef);
                if (usrSnap.exists()) {
                    batch.update(usrRef, {
                        role: rolNorm,
                        updatedAt: sdk.serverTimestamp()
                    });
                }
            }

            await batch.commit();
            const lista = await listarSupervisoresAdmin(true);
            return {
                supervisores: lista,
                supervisoresActivos: lista.filter(s => s.estado === 'Activo').map(s => s.nombre)
            };
        } catch (err) {
            if (/administrador|correo|Habilita|Primero/i.test(String(err.message || ''))) throw err;
            handleFirestoreError(err, OperationType.UPDATE, path);
        }
    }

    async function eliminarSupervisor({ id, nombre, email = '', linkedUid = '' }) {
        await ensureInit();
        const docId = id || slugId(nombre, 'sup');
        const emailNorm = normalizarEmail(email);
        const path = `sup_supervisores/${docId}`;
        const curUser = auth && auth.currentUser;
        const esSuper = Boolean(curUser && esEmailSuperAdmin(curUser.email));
        try {
            const batch = sdk.writeBatch(db);
            batch.delete(sdk.doc(db, 'sup_supervisores', docId));
            if (esEmailValido(emailNorm)) {
                batch.delete(sdk.doc(db, 'sup_accesos', emailNorm));
            }
            if (linkedUid) {
                const usrRef = sdk.doc(db, 'sup_usuarios', linkedUid);
                const usrSnap = await sdk.getDoc(usrRef);
                if (usrSnap.exists() && (usrSnap.data().role !== 'admin' || esSuper)) {
                    batch.update(usrRef, {
                        role: 'supervisor',
                        estado: 'Deshabilitado',
                        updatedAt: sdk.serverTimestamp()
                    });
                }
                if (esSuper) {
                    const admRef = sdk.doc(db, 'sup_admins', linkedUid);
                    const admSnap = await sdk.getDoc(admRef);
                    if (admSnap.exists()) batch.delete(admRef);
                }
            }
            await batch.commit();
            const lista = await listarSupervisoresAdmin();
            return {
                supervisores: lista,
                supervisoresActivos: lista.filter(s => s.estado === 'Activo').map(s => s.nombre)
            };
        } catch (err) {
            handleFirestoreError(err, OperationType.DELETE, path);
        }
    }

    // =========================================================================
    // PROGRAMACIONES (TIEMPO REAL + LOTE + CANCELACIÓN)
    // =========================================================================

    const TIPOS_ACTIVIDAD_AGENDA = [
        'Supervisión',
        'Entrega de Planillas',
        'Visita Eventual',
        'Realizar Pedido',
        'Otra Actividad'
    ];

    function normalizarTipoActividad(tipo) {
        const val = String(tipo || '').trim();
        return TIPOS_ACTIVIDAD_AGENDA.includes(val) ? val : 'Supervisión';
    }

    function construirDocProgramacion(item, sesion) {
        const fecha = truncar(item.fechaProgramada, 10);
        const horaIni = truncar(item.horaInicio || item.horaProgramada || '08:00', 5);
        const horaFin = truncar(item.horaFin || '', 5);
        const parts = fecha.split('-');
        const anio = parseInt(parts[0], 10) || new Date().getFullYear();
        const mes = parseInt(parts[1], 10) || (new Date().getMonth() + 1);
        const supNombre = truncar(item.supervisor || item.colaborador || sesion.supervisor, 100);
        const supUid = truncar(
            item.supervisorUid || (sesion.role === 'admin' && supNombre !== sesion.supervisor ? slugId(supNombre, 'sup') : sesion.uid),
            128
        );
        const tipoActividad = normalizarTipoActividad(item.tipoActividad);
        const actividadDetalle = tipoActividad === 'Otra Actividad'
            ? truncar(item.actividadDetalle || '', 120)
            : '';
        const docData = {
            supervisorUid: supUid,
            supervisor: supNombre,
            tipoActividad: tipoActividad,
            actividadDetalle: actividadDetalle,
            proyecto: truncar(item.proyecto || '', 120),
            ubicacion: truncar(item.ubicacion || '', 160),
            subUbicacion: truncar(item.subUbicacion || '', 160),
            fechaProgramada: fecha,
            horaProgramada: horaIni,
            mes: mes,
            anio: anio,
            notas: truncar(item.notas || '', 500),
            estado: item.estado || 'Programada',
            fechaRealizada: truncar(item.fechaRealizada || '', 30),
            motivoCancelacion: truncar(item.motivoCancelacion || '', 500),
            canceladoPor: truncar(item.canceladoPor || '', 100),
            fechaCancelacion: truncar(item.fechaCancelacion || '', 30),
            createdAt: sdk.serverTimestamp(),
            updatedAt: sdk.serverTimestamp()
        };
        if (/^[0-9]{2}:[0-9]{2}$/.test(horaFin)) {
            docData.horaFin = horaFin;
        }
        return docData;
    }

    function suscribirConUnionSupervisor({ path, adminQuery, uidQuery, nameQuery, sesion, mapSnap, onData, onError }) {
        const manejarError = (err) => {
            try { handleFirestoreError(err, OperationType.LIST, path); } catch (wrapped) {
                if (typeof onError === 'function') onError(wrapped);
            }
        };

        if (sesion.role === 'admin') {
            return sdk.onSnapshot(adminQuery, (snap) => {
                onData(mapSnap(snap.docs));
            }, manejarError);
        }

        const docsPorUid = new Map();
        const docsPorNombre = new Map();
        let uidListo = false;
        let nombreListo = !nameQuery;
        let activo = true;

        function emitirUnion() {
            if (!activo) return;
            if (!uidListo && !nombreListo) return;
            const combinados = new Map();
            docsPorNombre.forEach((docSnap, id) => combinados.set(id, docSnap));
            docsPorUid.forEach((docSnap, id) => combinados.set(id, docSnap));
            onData(mapSnap(Array.from(combinados.values())));
        }

        const unsubUid = sdk.onSnapshot(uidQuery, (snap) => {
            docsPorUid.clear();
            snap.docs.forEach(d => docsPorUid.set(d.id, d));
            uidListo = true;
            emitirUnion();
        }, (err) => {
            uidListo = true;
            if (nombreListo && docsPorNombre.size > 0) {
                console.warn(`Suscripción primaria por UID en ${path}:`, err?.message || err);
                emitirUnion();
                return;
            }
            manejarError(err);
        });

        let unsubNombre = () => {};
        if (nameQuery) {
            unsubNombre = sdk.onSnapshot(nameQuery, (snap) => {
                docsPorNombre.clear();
                snap.docs.forEach(d => docsPorNombre.set(d.id, d));
                nombreListo = true;
                emitirUnion();
            }, (err) => {
                // Si el nombre aún no coincide con el allowlist, no bloquear los docs por UID
                console.warn(`Suscripción secundaria por nombre en ${path}:`, err?.message || err);
                nombreListo = true;
                emitirUnion();
            });
        }

        return () => {
            activo = false;
            try { unsubUid(); } catch (e) {}
            try { unsubNombre(); } catch (e) {}
        };
    }

    async function resolverUidSupervisorPorNombreAdmin(nombreSupervisor) {
        const limpio = truncar(nombreSupervisor || '', 100);
        if (!limpio) return slugId('supervisor', 'sup');
        try {
            const roster = await listarSupervisoresAdmin(false);
            const match = roster.find(r => String(r.nombre || '').trim().toLowerCase() === limpio.toLowerCase());
            if (match && match.linkedUid) return match.linkedUid;
        } catch (e) {}
        return slugId(limpio, 'sup');
    }

    function mapDocProgramacion(d, anioFallback) {
        const x = typeof d.data === 'function' ? (d.data() || {}) : (d || {});
        const docId = d.id || '';
        const horaIni = x.horaProgramada || '08:00';
        let horaFin = x.horaFin || '';
        if (!horaFin && /^[0-9]{2}:[0-9]{2}$/.test(horaIni)) {
            const [hh, mm] = horaIni.split(':').map(Number);
            const tot = Math.min(23 * 60 + 59, hh * 60 + mm + 60);
            horaFin = `${String(Math.floor(tot / 60)).padStart(2, '0')}:${String(tot % 60).padStart(2, '0')}`;
        }
        const est = x.estado || 'Programada';
        const tipoActividad = normalizarTipoActividad(x.tipoActividad);
        const actividadDetalle = tipoActividad === 'Otra Actividad' ? String(x.actividadDetalle || '') : '';
        return {
            id: docId,
            supervisorUid: x.supervisorUid || '',
            supervisor: x.supervisor || '',
            colaborador: x.supervisor || '',
            tipoActividad: tipoActividad,
            actividadDetalle: actividadDetalle,
            proyecto: x.proyecto || '',
            ubicacion: x.ubicacion || '',
            subUbicacion: x.subUbicacion || '',
            fechaProgramada: x.fechaProgramada || '',
            horaProgramada: horaIni,
            horaInicio: horaIni,
            horaFin: horaFin || '09:00',
            mes: Number(x.mes) || parseInt(String(x.fechaProgramada || '').slice(5, 7), 10) || 1,
            anio: Number(x.anio) || parseInt(String(x.fechaProgramada || '').slice(0, 4), 10) || Number(anioFallback) || new Date().getFullYear(),
            notas: x.notas || '',
            estado: est,
            realizada: est === 'Realizada',
            cancelada: est === 'Cancelada',
            fechaRealizada: x.fechaRealizada || '',
            fechaRealizacion: x.fechaRealizada || '',
            motivoCancelacion: x.motivoCancelacion || '',
            canceladoPor: x.canceladoPor || '',
            fechaCancelacion: x.fechaCancelacion || '',
            eliminado: Boolean(x.eliminado),
            updatedAtMs: extraerUpdatedAtMs(x.updatedAt) || extraerUpdatedAtMs(x.createdAt) || 0
        };
    }

    function mapDocReporte(d) {
        const raw = typeof d.data === 'function' ? (d.data() || {}) : (d || {});
        const out = { id: d.id || raw.id || '', ...raw };
        out.eliminado = Boolean(raw.eliminado);
        out.updatedAtMs = extraerUpdatedAtMs(raw.updatedAt) || extraerUpdatedAtMs(raw.createdAt) || 0;
        delete out.createdAt;
        delete out.updatedAt;
        return out;
    }

    function rangoMesIso(anio, mes) {
        const y = Number(anio) || new Date().getFullYear();
        const m = Math.min(12, Math.max(1, Number(mes) || (new Date().getMonth() + 1)));
        const mm = String(m).padStart(2, '0');
        return { y, m, inicio: `${y}-${mm}-01`, fin: `${y}-${mm}-31` };
    }

    async function consultarConUnionSupervisor({ path, adminQuery, uidQuery, nameQuery, sesion, mapDocs }) {
        if (sesion.role === 'admin') {
            try {
                const snap = await sdk.getDocs(adminQuery);
                return mapDocs(snap.docs);
            } catch (err) {
                handleFirestoreError(err, OperationType.LIST, path);
            }
        }

        const safeQuery = async (q, etiqueta) => {
            if (!q) return { ok: true, docs: [] };
            try {
                const snap = await sdk.getDocs(q);
                return { ok: true, docs: snap.docs };
            } catch (err) {
                return { ok: false, docs: [], err, etiqueta };
            }
        };

        const [resUid, resNom] = await Promise.all([
            safeQuery(uidQuery, 'uid'),
            safeQuery(nameQuery, 'nombre')
        ]);

        if (!resUid.ok && (!nameQuery || !resNom.ok)) {
            handleFirestoreError(resUid.err || resNom.err, OperationType.LIST, path);
        }
        if (!resUid.ok && resNom.ok) {
            console.warn(`Consulta primaria por UID en ${path}:`, resUid.err?.message || resUid.err);
        }
        if (nameQuery && !resNom.ok && resUid.ok) {
            console.warn(`Consulta secundaria por nombre en ${path}:`, resNom.err?.message || resNom.err);
        }

        const combinados = new Map();
        resNom.docs.forEach(d => combinados.set(d.id, d));
        resUid.docs.forEach(d => combinados.set(d.id, d));
        return mapDocs(Array.from(combinados.values()));
    }

    async function consultarProgramacionesMes(anio, mes, sesion, { forzarRed = false } = {}) {
        const user = await waitForAuthReady();
        if (!user || !sesion) return [];
        const path = 'sup_programaciones';
        const { y, m, inicio, fin } = rangoMesIso(anio, mes);
        const supNombre = truncar(sesion.supervisor || '', 100);

        if (sesion.role === 'admin') {
            const scopeKey = `m_${y}_${m}`;
            let bucket = await asegurarBucketAdmin(path);
            if (!bucket.hydrated[scopeKey]) {
                const lista = await consultarConUnionSupervisor({
                    path,
                    sesion,
                    adminQuery: sdk.query(
                        sdk.collection(db, path),
                        sdk.where('fechaProgramada', '>=', inicio),
                        sdk.where('fechaProgramada', '<=', fin),
                        sdk.limit(1000)
                    ),
                    mapDocs: (docs) => docs.map(d => mapDocProgramacion(d, y))
                });
                bucket = await asegurarBucketAdmin(path);
                let maxMs = bucket.deltaCursorMs || 0;
                lista.forEach((item) => {
                    if (item.updatedAtMs > maxMs) maxMs = item.updatedAtMs;
                    if (item.eliminado === true) {
                        delete bucket.docs[item.id];
                    } else {
                        bucket.docs[item.id] = item;
                    }
                });
                bucket.hydrated[scopeKey] = true;
                bucket.deltaCursorMs = maxMs || (Date.now() - INITIAL_CURSOR_BUFFER_MS);
                bucket.lastDeltaSyncAt = Date.now();
                await guardarBucket(bucket);
            } else {
                const deltaRes = await sincronizarDeltaAdmin(path, (d) => mapDocProgramacion(d, y), { forzarRed });
                if (deltaRes.reset) {
                    return consultarProgramacionesMes(anio, mes, sesion, { forzarRed: false });
                }
                bucket = deltaRes.bucket;
            }
            return Object.values(bucket.docs)
                .filter(p => p && p.eliminado !== true && Number(p.anio) === y && Number(p.mes) === m)
                .map(p => ({ ...p }));
        }

        const metaSup = await asegurarMetaBandejaSup(user.uid, supNombre);
        const supKey = `sup_${user.uid}_${path}`;
        let bucket = await asegurarBucketSup(user.uid, path);
        if (!bucket) {
            const todas = await consultarConUnionSupervisor({
                path,
                sesion,
                uidQuery: sdk.query(sdk.collection(db, path), sdk.where('supervisorUid', '==', user.uid), sdk.limit(1500)),
                nameQuery: supNombre ? sdk.query(sdk.collection(db, path), sdk.where('supervisor', '==', supNombre), sdk.limit(1500)) : null,
                mapDocs: (docs) => docs.map(d => mapDocProgramacion(d, y))
            });
            const docsMap = {};
            let maxMs = metaSup.deltaCursorMs || 0;
            todas.forEach(p => {
                if (p.updatedAtMs > maxMs) maxMs = p.updatedAtMs;
                if (p.eliminado !== true) docsMap[p.id] = p;
            });
            bucket = { key: supKey, docs: docsMap, hydrated: true, lastFullReconcileAt: Date.now() };
            await guardarBucket(bucket);
            if (!metaSup.deltaCursorMs) {
                metaSup.deltaCursorMs = maxMs || (Date.now() - INITIAL_CURSOR_BUFFER_MS);
                metaSup.lastDeltaSyncAt = Date.now();
                await guardarBucket(metaSup);
            }
        } else {
            const deltaRes = await sincronizarDeltaSupervisor(user, supNombre, { forzarRed });
            if (deltaRes.reset) {
                return consultarProgramacionesMes(anio, mes, sesion, { forzarRed: false });
            }
            bucket = (await leerBucket(supKey)) || bucket;
        }
        return Object.values(bucket.docs)
            .filter(p => p && p.eliminado !== true && Number(p.anio) === y && Number(p.mes) === m)
            .map(p => ({ ...p }));
    }

    async function suscribirProgramaciones(anio, sesion, onData, onError) {
        const user = await waitForAuthReady();
        if (!user || !sesion) return () => {};
        const path = 'sup_programaciones';
        const supNombre = truncar(sesion.supervisor || '', 100);

        return suscribirConUnionSupervisor({
            path,
            sesion,
            adminQuery: sdk.query(sdk.collection(db, path), sdk.where('anio', '==', Number(anio)), sdk.limit(5000)),
            uidQuery: sdk.query(sdk.collection(db, path), sdk.where('supervisorUid', '==', user.uid), sdk.limit(2000)),
            nameQuery: supNombre ? sdk.query(sdk.collection(db, path), sdk.where('supervisor', '==', supNombre), sdk.limit(2000)) : null,
            mapSnap: (docs) => docs
                .map(d => mapDocProgramacion(d, anio))
                .filter(p => p.eliminado !== true && (!anio || Number(p.anio) === Number(anio))),
            onData,
            onError
        });
    }

    async function guardarProgramacionesLote(items, sesion) {
        await ensureInit();
        if (!Array.isArray(items) || !items.length) throw new Error('No hay programaciones para enviar.');
        const path = 'sup_programaciones';
        try {
            const mapaUids = {};
            if (sesion.role === 'admin') {
                const roster = await listarSupervisoresAdmin(false);
                roster.forEach(r => {
                    if (r.nombre && r.linkedUid) mapaUids[r.nombre.toLowerCase()] = r.linkedUid;
                });
            }
            const batch = sdk.writeBatch(db);
            const ids = [];
            const creadosParaCache = [];
            const cambiosNotif = [];
            const nowMs = Date.now();
            items.forEach((it) => {
                const progId = generarIdSeguro('prg');
                const supKey = String(it.supervisor || '').trim().toLowerCase();
                const enriched = {
                    ...it,
                    supervisorUid: sesion.role === 'admin'
                        ? (mapaUids[supKey] || slugId(it.supervisor || 'supervisor', 'sup'))
                        : sesion.uid
                };
                const docData = construirDocProgramacion(enriched, sesion);
                batch.set(sdk.doc(db, path, progId), docData);
                ids.push(progId);
                creadosParaCache.push({
                    ...mapDocProgramacion({ id: progId, data: () => docData }, docData.anio),
                    eliminado: false,
                    updatedAtMs: nowMs
                });
                cambiosNotif.push({
                    supervisor: docData.supervisor,
                    col: path,
                    docId: progId,
                    eliminado: false
                });
            });
            await batch.commit();
            await parchearUpsertCache(path, creadosParaCache);
            await notificarCambiosSupervisor(cambiosNotif);
            return { cantidad: ids.length, ids };
        } catch (err) {
            handleFirestoreError(err, OperationType.CREATE, path);
        }
    }

    async function editarProgramacionAdmin(progId, cambios) {
        await ensureInit();
        const path = `sup_programaciones/${progId}`;
        try {
            const prevCached = await obtenerDocEnCacheLocal('sup_programaciones', progId);
            const prevSup = prevCached ? String(prevCached.supervisor || '') : '';
            const fecha = truncar(cambios.fechaProgramada, 10);
            const horaIni = truncar(cambios.horaInicio || cambios.horaProgramada || '08:00', 5);
            const horaFin = truncar(cambios.horaFin || '', 5);
            const parts = fecha.split('-');
            const anio = parseInt(parts[0], 10) || new Date().getFullYear();
            const mes = parseInt(parts[1], 10) || (new Date().getMonth() + 1);
            const supNombre = truncar(cambios.supervisor || cambios.colaborador, 100);
            const supUid = await resolverUidSupervisorPorNombreAdmin(supNombre);
            const tipoActividad = normalizarTipoActividad(cambios.tipoActividad);
            const actividadDetalle = tipoActividad === 'Otra Actividad'
                ? truncar(cambios.actividadDetalle || '', 120)
                : '';
            const updatePayload = {
                supervisorUid: truncar(supUid, 128),
                supervisor: supNombre,
                tipoActividad: tipoActividad,
                actividadDetalle: actividadDetalle,
                proyecto: truncar(cambios.proyecto || '', 120),
                ubicacion: truncar(cambios.ubicacion || '', 160),
                subUbicacion: truncar(cambios.subUbicacion || '', 160),
                fechaProgramada: fecha,
                horaProgramada: horaIni,
                mes: mes,
                anio: anio,
                notas: truncar(cambios.notas || '', 500),
                updatedAt: sdk.serverTimestamp()
            };
            if (/^[0-9]{2}:[0-9]{2}$/.test(horaFin)) {
                updatePayload.horaFin = horaFin;
            }
            await sdk.updateDoc(sdk.doc(db, 'sup_programaciones', progId), updatePayload);
            const cachePatch = {
                supervisorUid: updatePayload.supervisorUid,
                supervisor: supNombre,
                colaborador: supNombre,
                tipoActividad: tipoActividad,
                actividadDetalle: actividadDetalle,
                proyecto: updatePayload.proyecto,
                ubicacion: updatePayload.ubicacion,
                subUbicacion: updatePayload.subUbicacion,
                fechaProgramada: fecha,
                horaProgramada: horaIni,
                horaInicio: horaIni,
                mes: mes,
                anio: anio,
                notas: updatePayload.notas
            };
            if (updatePayload.horaFin) cachePatch.horaFin = updatePayload.horaFin;
            await parchearCamposCache('sup_programaciones', progId, cachePatch);
            const notifs = [{ supervisor: supNombre, col: 'sup_programaciones', docId: progId, eliminado: false }];
            if (prevSup && prevSup !== supNombre) {
                notifs.push({ supervisor: prevSup, col: 'sup_programaciones', docId: progId, eliminado: true });
            }
            await notificarCambiosSupervisor(notifs);
            return { id: progId };
        } catch (err) {
            handleFirestoreError(err, OperationType.UPDATE, path);
        }
    }

    async function cancelarProgramacion(progId, motivo, sesion) {
        await ensureInit();
        const motivoLimpio = truncar(motivo, 500);
        if (motivoLimpio.length < 3) throw new Error('Indica el motivo de la cancelación.');
        const path = `sup_programaciones/${progId}`;
        const prevCached = await obtenerDocEnCacheLocal('sup_programaciones', progId);
        const targetSup = (prevCached && prevCached.supervisor) || (sesion && sesion.role !== 'admin' ? sesion.supervisor : '');
        const ahora = new Date();
        const fechaCanc = `${ahora.getFullYear()}-${String(ahora.getMonth() + 1).padStart(2, '0')}-${String(ahora.getDate()).padStart(2, '0')} ${String(ahora.getHours()).padStart(2, '0')}:${String(ahora.getMinutes()).padStart(2, '0')}`;
        const canceladoPor = truncar(sesion.role === 'admin' ? 'ADMINISTRADOR' : sesion.supervisor, 100);
        try {
            await sdk.updateDoc(sdk.doc(db, 'sup_programaciones', progId), {
                estado: 'Cancelada',
                motivoCancelacion: motivoLimpio,
                canceladoPor: canceladoPor,
                fechaCancelacion: fechaCanc,
                updatedAt: sdk.serverTimestamp()
            });
            await parchearCamposCache('sup_programaciones', progId, {
                estado: 'Cancelada',
                cancelada: true,
                realizada: false,
                motivoCancelacion: motivoLimpio,
                canceladoPor: canceladoPor,
                fechaCancelacion: fechaCanc
            });
            if (targetSup) {
                await notificarCambiosSupervisor([{ supervisor: targetSup, col: 'sup_programaciones', docId: progId, eliminado: false }]);
            }
            return { id: progId };
        } catch (err) {
            handleFirestoreError(err, OperationType.UPDATE, path);
        }
    }

    async function marcarProgramacionRealizada(progId, supNombreOpcional = '') {
        if (!progId) return;
        await ensureInit();
        const prevCached = await obtenerDocEnCacheLocal('sup_programaciones', progId);
        const targetSup = supNombreOpcional || (prevCached && prevCached.supervisor) || (auth && auth.currentUser ? auth.currentUser.displayName : '');
        const hoy = new Date();
        const fechaHoy = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-${String(hoy.getDate()).padStart(2, '0')}`;
        if (prevCached && prevCached.fechaProgramada && String(prevCached.fechaProgramada) > fechaHoy) {
            return;
        }
        try {
            await sdk.updateDoc(sdk.doc(db, 'sup_programaciones', progId), {
                estado: 'Realizada',
                fechaRealizada: fechaHoy,
                updatedAt: sdk.serverTimestamp()
            });
            await parchearCamposCache('sup_programaciones', progId, {
                estado: 'Realizada',
                realizada: true,
                cancelada: false,
                fechaRealizada: fechaHoy,
                fechaRealizacion: fechaHoy
            });
            if (targetSup) {
                await notificarCambiosSupervisor([{ supervisor: targetSup, col: 'sup_programaciones', docId: progId, eliminado: false }]);
            }
        } catch (err) {
            console.warn('No se pudo actualizar estado de programación en Firestore:', err);
        }
    }

    async function eliminarProgramacionAdmin(progId) {
        await ensureInit();
        const path = `sup_programaciones/${progId}`;
        try {
            let targetSup = '';
            const prevCached = await obtenerDocEnCacheLocal('sup_programaciones', progId);
            if (prevCached && prevCached.supervisor) {
                targetSup = prevCached.supervisor;
            } else {
                const snapPrev = await sdk.getDoc(sdk.doc(db, 'sup_programaciones', progId)).catch(() => null);
                if (snapPrev && snapPrev.exists()) targetSup = String(snapPrev.data()?.supervisor || '');
            }
            await sdk.updateDoc(sdk.doc(db, 'sup_programaciones', progId), {
                eliminado: true,
                updatedAt: sdk.serverTimestamp()
            });
            await parchearEliminarCache('sup_programaciones', [progId]);
            if (targetSup) {
                await notificarCambiosSupervisor([{ supervisor: targetSup, col: 'sup_programaciones', docId: progId, eliminado: true }]);
            }
            return { id: progId };
        } catch (err) {
            handleFirestoreError(err, OperationType.UPDATE, path);
        }
    }

    // =========================================================================
    // REPORTES Y HALLAZGOS (CACHÉ PERSISTENTE + DELTA SYNC + PAPELERA GENERAL)
    // =========================================================================

    function calcularFechaVencida(fechaLimite, estado) {
        if (estado === 'Cerrado' || !fechaLimite) return false;
        const s = String(fechaLimite).trim();
        let iso = '';
        const dm = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
        if (dm) iso = `${dm[3]}-${dm[2].padStart(2, '0')}-${dm[1].padStart(2, '0')}`;
        else if (/^\d{4}-\d{2}-\d{2}/.test(s)) iso = s.slice(0, 10);
        if (!iso) return false;
        const hoy = new Date();
        const hoyIso = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-${String(hoy.getDate()).padStart(2, '0')}`;
        return iso < hoyIso;
    }

    function mapDocHallazgo(d) {
        const h = typeof d.data === 'function' ? (d.data() || {}) : (d || {});
        const docId = d.id || h.id || h.idHallazgo || '';
        return {
            id: docId,
            idHallazgo: h.idHallazgo || docId,
            reporteId: h.reporteId || '',
            supervisorUid: h.supervisorUid || '',
            supervisor: h.supervisor || '',
            proyecto: h.proyecto || '',
            ubicacion: h.ubicacion || '',
            subUbicacion: h.subUbicacion || '',
            area: h.area || '',
            hallazgo: h.hallazgo || '',
            observacion: h.observacion || '',
            prioridad: h.prioridad || 'Media',
            estado: h.estado || 'Abierto',
            responsable: h.responsable || '',
            fechaCreacion: h.fechaCreacion || '',
            fechaCreacionIso: h.fechaCreacionIso || '',
            hora: h.hora || '',
            fechaLimite: h.fechaLimite || '',
            fechaCierre: h.fechaCierre || '',
            horasResolucion: h.horasResolucion !== undefined ? h.horasResolucion : null,
            accionCorrectiva: h.accionCorrectiva || '',
            cerradoPor: h.cerradoPor || '',
            fotoAntesUrl: h.fotoAntesUrl || '',
            fotoDespuesUrl: h.fotoDespuesUrl || '',
            vencido: calcularFechaVencida(h.fechaLimite, h.estado),
            eliminado: Boolean(h.eliminado),
            updatedAtMs: extraerUpdatedAtMs(h.updatedAt) || extraerUpdatedAtMs(h.createdAt) || 0
        };
    }

    function refrescarVencidoHallazgo(h) {
        return {
            ...h,
            vencido: calcularFechaVencida(h.fechaLimite, h.estado)
        };
    }

    function normalizarFechaIsoSortable(fechaIso, fechaFallback = '') {
        const s1 = String(fechaIso || '').trim();
        if (/^\d{4}-\d{2}-\d{2}/.test(s1)) return s1.slice(0, 10);
        const s2 = String(fechaFallback || s1 || '').trim();
        const dm = s2.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
        if (dm) return `${dm[3]}-${dm[2].padStart(2, '0')}-${dm[1].padStart(2, '0')}`;
        const ym = s2.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/);
        if (ym) return `${ym[1]}-${ym[2].padStart(2, '0')}-${ym[3].padStart(2, '0')}`;
        return '';
    }

    function parseHoraASegundos(horaStr) {
        if (!horaStr) return -1;
        const raw = String(horaStr).trim().toLowerCase();
        if (!raw) return -1;
        const m = raw.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(a\.?\s*m\.?|p\.?\s*m\.?)?/i);
        if (!m) return -1;
        let hh = parseInt(m[1], 10);
        const mm = parseInt(m[2], 10);
        const ss = m[3] ? parseInt(m[3], 10) : 0;
        if (!Number.isFinite(hh) || !Number.isFinite(mm) || !Number.isFinite(ss)) return -1;
        const ampm = m[4] ? m[4].replace(/[\s.]/g, '') : '';
        if (ampm === 'pm' && hh < 12) hh += 12;
        if (ampm === 'am' && hh === 12) hh = 0;
        if (hh < 0 || hh > 23 || mm < 0 || mm > 59 || ss < 0 || ss > 59) return -1;
        return hh * 3600 + mm * 60 + ss;
    }

    function compararFechaHoraDesc(aFechaIso, aHora, bFechaIso, bHora, aFallbackMs = 0, bFallbackMs = 0, aId = '', bId = '') {
        const fA = normalizarFechaIsoSortable(aFechaIso);
        const fB = normalizarFechaIsoSortable(bFechaIso);
        if (fA !== fB) return fB.localeCompare(fA);
        const sA = parseHoraASegundos(aHora);
        const sB = parseHoraASegundos(bHora);
        if (sA >= 0 && sB >= 0 && sA !== sB) return sB - sA;
        const mA = Number(aFallbackMs) || 0;
        const mB = Number(bFallbackMs) || 0;
        if (mA !== mB) return mB - mA;
        if (sA !== sB) return sB - sA;
        return String(bId || '').localeCompare(String(aId || ''));
    }

    function ordenarReportesDesc(lista) {
        lista.sort((a, b) => compararFechaHoraDesc(
            a.fechaIso || a.fecha, a.hora,
            b.fechaIso || b.fecha, b.hora,
            a.updatedAtMs, b.updatedAtMs,
            a.id || a.reporteId, b.id || b.reporteId
        ));
        return lista;
    }

    function ordenarHallazgosDesc(lista) {
        lista.sort((a, b) => compararFechaHoraDesc(
            a.fechaCreacionIso || a.fechaCreacion, a.hora,
            b.fechaCreacionIso || b.fechaCreacion, b.hora,
            a.updatedAtMs, b.updatedAtMs,
            a.idHallazgo || a.id, b.idHallazgo || b.id
        ));
        return lista;
    }

    function perteneceAMesReporte(r, y, m) {
        const rAnio = Number(r.anio) || parseInt(String(r.fechaIso || '').slice(0, 4), 10);
        const rMes = Number(r.mes) || parseInt(String(r.fechaIso || '').slice(5, 7), 10);
        return rAnio === y && rMes === m;
    }

    async function consultarReportesMes(anio, mes, sesion, { forzarRed = false } = {}) {
        const user = await waitForAuthReady();
        if (!user || !sesion) return [];
        const path = 'sup_reportes';
        const { y, m, inicio, fin } = rangoMesIso(anio, mes);
        const supNombre = truncar(sesion.supervisor || '', 100);

        if (sesion.role === 'admin') {
            const scopeKey = `m_${y}_${m}`;
            const yearKey = `y_${y}`;
            let bucket = await asegurarBucketAdmin(path);
            if (!bucket.hydrated[scopeKey] && !bucket.hydrated[yearKey]) {
                const lista = await consultarConUnionSupervisor({
                    path,
                    sesion,
                    adminQuery: sdk.query(
                        sdk.collection(db, path),
                        sdk.where('fechaIso', '>=', inicio),
                        sdk.where('fechaIso', '<=', fin),
                        sdk.limit(1000)
                    ),
                    mapDocs: (docs) => docs.map(mapDocReporte)
                });
                bucket = await asegurarBucketAdmin(path);
                let maxMs = bucket.deltaCursorMs || 0;
                lista.forEach((r) => {
                    if (r.updatedAtMs > maxMs) maxMs = r.updatedAtMs;
                    if (r.eliminado === true) {
                        delete bucket.docs[r.id];
                    } else {
                        bucket.docs[r.id] = r;
                    }
                });
                bucket.hydrated[scopeKey] = true;
                bucket.deltaCursorMs = maxMs || (Date.now() - INITIAL_CURSOR_BUFFER_MS);
                bucket.lastDeltaSyncAt = Date.now();
                await guardarBucket(bucket);
            } else {
                const deltaRes = await sincronizarDeltaAdmin(path, mapDocReporte, { forzarRed });
                if (deltaRes.reset) {
                    return consultarReportesMes(anio, mes, sesion, { forzarRed: false });
                }
                bucket = deltaRes.bucket;
            }
            return Object.values(bucket.docs)
                .filter(r => r && r.eliminado !== true && perteneceAMesReporte(r, y, m))
                .map(r => ({ ...r }));
        }

        const metaSup = await asegurarMetaBandejaSup(user.uid, supNombre);
        const supKey = `sup_${user.uid}_${path}`;
        let bucket = await asegurarBucketSup(user.uid, path);
        if (!bucket) {
            const todos = await consultarConUnionSupervisor({
                path,
                sesion,
                uidQuery: sdk.query(sdk.collection(db, path), sdk.where('supervisorUid', '==', user.uid), sdk.limit(2000)),
                nameQuery: supNombre ? sdk.query(sdk.collection(db, path), sdk.where('supervisor', '==', supNombre), sdk.limit(2000)) : null,
                mapDocs: (docs) => docs.map(mapDocReporte)
            });
            const docsMap = {};
            let maxMs = metaSup.deltaCursorMs || 0;
            todos.forEach(r => {
                if (r.updatedAtMs > maxMs) maxMs = r.updatedAtMs;
                if (r.eliminado !== true) docsMap[r.id] = r;
            });
            bucket = { key: supKey, docs: docsMap, hydrated: true, lastFullReconcileAt: Date.now() };
            await guardarBucket(bucket);
            if (!metaSup.deltaCursorMs) {
                metaSup.deltaCursorMs = maxMs || (Date.now() - INITIAL_CURSOR_BUFFER_MS);
                metaSup.lastDeltaSyncAt = Date.now();
                await guardarBucket(metaSup);
            }
        } else {
            const deltaRes = await sincronizarDeltaSupervisor(user, supNombre, { forzarRed });
            if (deltaRes.reset) {
                return consultarReportesMes(anio, mes, sesion, { forzarRed: false });
            }
            bucket = (await leerBucket(supKey)) || bucket;
        }
        return Object.values(bucket.docs)
            .filter(r => r && r.eliminado !== true && perteneceAMesReporte(r, y, m))
            .map(r => ({ ...r }));
    }

    async function estaAnioReportesEnCache(anio, sesion) {
        if (!sesion) return false;
        const y = Number(anio) || new Date().getFullYear();
        const path = 'sup_reportes';
        try {
            if (sesion.role === 'admin') {
                const bucket = await leerBucket(`admin_${path}`);
                return Boolean(bucket && bucket.hydrated && bucket.hydrated[`y_${y}`]);
            }
            const uid = sesion.uid || (auth && auth.currentUser && auth.currentUser.uid) || '';
            if (!uid) return false;
            const bucket = await leerBucket(`sup_${uid}_${path}`);
            return Boolean(bucket && bucket.hydrated);
        } catch (e) {
            return false;
        }
    }

    async function consultarReportesAnio(anio, sesion, { forzarRed = false } = {}) {
        const user = await waitForAuthReady();
        if (!user || !sesion) return [];
        const path = 'sup_reportes';
        const y = Number(anio) || new Date().getFullYear();
        const supNombre = truncar(sesion.supervisor || '', 100);

        if (sesion.role === 'admin') {
            const yearKey = `y_${y}`;
            let bucket = await asegurarBucketAdmin(path);
            if (!bucket.hydrated[yearKey]) {
                const lista = await consultarConUnionSupervisor({
                    path,
                    sesion,
                    adminQuery: sdk.query(sdk.collection(db, path), sdk.where('anio', '==', y), sdk.limit(3000)),
                    mapDocs: (docs) => docs.map(mapDocReporte)
                });
                bucket = await asegurarBucketAdmin(path);
                let maxMs = bucket.deltaCursorMs || 0;
                lista.forEach((r) => {
                    if (r.updatedAtMs > maxMs) maxMs = r.updatedAtMs;
                    if (r.eliminado === true) {
                        delete bucket.docs[r.id];
                    } else {
                        bucket.docs[r.id] = r;
                    }
                });
                bucket.hydrated[yearKey] = true;
                bucket.deltaCursorMs = maxMs || (Date.now() - INITIAL_CURSOR_BUFFER_MS);
                bucket.lastDeltaSyncAt = Date.now();
                await guardarBucket(bucket);
            } else {
                const deltaRes = await sincronizarDeltaAdmin(path, mapDocReporte, { forzarRed });
                if (deltaRes.reset) {
                    return consultarReportesAnio(anio, sesion, { forzarRed: false });
                }
                bucket = deltaRes.bucket;
            }
            return Object.values(bucket.docs)
                .filter(r => r && r.eliminado !== true && (Number(r.anio) || parseInt(String(r.fechaIso || '').slice(0, 4), 10)) === y)
                .map(r => ({ ...r }));
        }

        const metaSup = await asegurarMetaBandejaSup(user.uid, supNombre);
        const supKey = `sup_${user.uid}_${path}`;
        let bucket = await asegurarBucketSup(user.uid, path);
        if (!bucket) {
            const todos = await consultarConUnionSupervisor({
                path,
                sesion,
                uidQuery: sdk.query(sdk.collection(db, path), sdk.where('supervisorUid', '==', user.uid), sdk.limit(2000)),
                nameQuery: supNombre ? sdk.query(sdk.collection(db, path), sdk.where('supervisor', '==', supNombre), sdk.limit(2000)) : null,
                mapDocs: (docs) => docs.map(mapDocReporte)
            });
            const docsMap = {};
            let maxMs = metaSup.deltaCursorMs || 0;
            todos.forEach(r => {
                if (r.updatedAtMs > maxMs) maxMs = r.updatedAtMs;
                if (r.eliminado !== true) docsMap[r.id] = r;
            });
            bucket = { key: supKey, docs: docsMap, hydrated: true, lastFullReconcileAt: Date.now() };
            await guardarBucket(bucket);
            if (!metaSup.deltaCursorMs) {
                metaSup.deltaCursorMs = maxMs || (Date.now() - INITIAL_CURSOR_BUFFER_MS);
                metaSup.lastDeltaSyncAt = Date.now();
                await guardarBucket(metaSup);
            }
        } else {
            const deltaRes = await sincronizarDeltaSupervisor(user, supNombre, { forzarRed });
            if (deltaRes.reset) {
                return consultarReportesAnio(anio, sesion, { forzarRed: false });
            }
            bucket = (await leerBucket(supKey)) || bucket;
        }
        return Object.values(bucket.docs)
            .filter(r => r && r.eliminado !== true && (Number(r.anio) || parseInt(String(r.fechaIso || '').slice(0, 4), 10)) === y)
            .map(r => ({ ...r }));
    }

    async function consultarHallazgos(sesion, { incluirCerrados = true, forzarRed = false } = {}) {
        const user = await waitForAuthReady();
        if (!user || !sesion) return [];
        const path = 'sup_hallazgos';
        const supNombre = truncar(sesion.supervisor || '', 100);

        if (sesion.role === 'admin') {
            let bucket = await asegurarBucketAdmin(path);
            const necesitaActivos = !bucket.hydrated.activos;
            const necesitaCerrados = Boolean(incluirCerrados) && !bucket.hydrated.cerrados;

            if (necesitaActivos || necesitaCerrados) {
                const tareas = [];
                let activosRes = null;
                let cerradosRes = null;
                if (necesitaActivos) {
                    tareas.push(
                        consultarConUnionSupervisor({
                            path,
                            sesion,
                            adminQuery: sdk.query(sdk.collection(db, path), sdk.where('estado', 'in', ['Abierto', 'En Proceso']), sdk.limit(1000)),
                            mapDocs: (docs) => docs.map(mapDocHallazgo)
                        }).then(res => { activosRes = res; })
                    );
                }
                if (necesitaCerrados) {
                    tareas.push(
                        consultarConUnionSupervisor({
                            path,
                            sesion,
                            adminQuery: sdk.query(sdk.collection(db, path), sdk.where('estado', '==', 'Cerrado'), sdk.limit(1500)),
                            mapDocs: (docs) => docs.map(mapDocHallazgo)
                        }).then(res => { cerradosRes = res; })
                    );
                }
                await Promise.all(tareas);

                const yaTeniaActivos = !necesitaActivos && bucket.hydrated.activos;
                bucket = await asegurarBucketAdmin(path);
                let maxMs = bucket.deltaCursorMs || 0;
                const combinar = [...(cerradosRes || []), ...(activosRes || [])];
                combinar.forEach((h) => {
                    if (h.updatedAtMs > maxMs) maxMs = h.updatedAtMs;
                    if (h.eliminado === true) {
                        delete bucket.docs[h.id];
                    } else {
                        bucket.docs[h.id] = h;
                    }
                });
                if (necesitaActivos) bucket.hydrated.activos = true;
                if (necesitaCerrados) bucket.hydrated.cerrados = true;
                bucket.deltaCursorMs = maxMs || (Date.now() - INITIAL_CURSOR_BUFFER_MS);
                if (!yaTeniaActivos) {
                    bucket.lastDeltaSyncAt = Date.now();
                }
                await guardarBucket(bucket);

                if (yaTeniaActivos) {
                    const deltaRes = await sincronizarDeltaAdmin(path, mapDocHallazgo, { forzarRed });
                    if (deltaRes.reset) {
                        return consultarHallazgos(sesion, { incluirCerrados, forzarRed: false });
                    }
                    bucket = deltaRes.bucket;
                }
            } else {
                const deltaRes = await sincronizarDeltaAdmin(path, mapDocHallazgo, { forzarRed });
                if (deltaRes.reset) {
                    return consultarHallazgos(sesion, { incluirCerrados, forzarRed: false });
                }
                bucket = deltaRes.bucket;
            }

            const lista = Object.values(bucket.docs)
                .filter(h => h && h.eliminado !== true && (incluirCerrados || h.estado !== 'Cerrado'))
                .map(refrescarVencidoHallazgo);
            return ordenarHallazgosDesc(lista);
        }

        const metaSup = await asegurarMetaBandejaSup(user.uid, supNombre);
        const supKey = `sup_${user.uid}_${path}`;
        let bucket = await asegurarBucketSup(user.uid, path);
        if (!bucket) {
            const todosSup = await consultarConUnionSupervisor({
                path,
                sesion,
                uidQuery: sdk.query(sdk.collection(db, path), sdk.where('supervisorUid', '==', user.uid), sdk.limit(2000)),
                nameQuery: supNombre ? sdk.query(sdk.collection(db, path), sdk.where('supervisor', '==', supNombre), sdk.limit(2000)) : null,
                mapDocs: (docs) => docs.map(mapDocHallazgo)
            });
            const docsMap = {};
            let maxMs = metaSup.deltaCursorMs || 0;
            todosSup.forEach(h => {
                if (h.updatedAtMs > maxMs) maxMs = h.updatedAtMs;
                if (h.eliminado !== true) docsMap[h.id] = h;
            });
            bucket = { key: supKey, docs: docsMap, hydrated: true, lastFullReconcileAt: Date.now() };
            await guardarBucket(bucket);
            if (!metaSup.deltaCursorMs) {
                metaSup.deltaCursorMs = maxMs || (Date.now() - INITIAL_CURSOR_BUFFER_MS);
                metaSup.lastDeltaSyncAt = Date.now();
                await guardarBucket(metaSup);
            }
        } else {
            const deltaRes = await sincronizarDeltaSupervisor(user, supNombre, { forzarRed });
            if (deltaRes.reset) {
                return consultarHallazgos(sesion, { incluirCerrados, forzarRed: false });
            }
            bucket = (await leerBucket(supKey)) || bucket;
        }
        const listaSup = Object.values(bucket.docs)
            .filter(h => h && h.eliminado !== true && (incluirCerrados || h.estado !== 'Cerrado'))
            .map(refrescarVencidoHallazgo);
        return ordenarHallazgosDesc(listaSup);
    }

    async function suscribirReportes(anio, sesion, onData, onError) {
        const user = await waitForAuthReady();
        if (!user || !sesion) return () => {};
        const path = 'sup_reportes';
        const supNombre = truncar(sesion.supervisor || '', 100);

        return suscribirConUnionSupervisor({
            path,
            sesion,
            adminQuery: sdk.query(sdk.collection(db, path), sdk.where('anio', '==', Number(anio)), sdk.limit(5000)),
            uidQuery: sdk.query(sdk.collection(db, path), sdk.where('supervisorUid', '==', user.uid), sdk.limit(2500)),
            nameQuery: supNombre ? sdk.query(sdk.collection(db, path), sdk.where('supervisor', '==', supNombre), sdk.limit(2500)) : null,
            mapSnap: (docs) => docs
                .map(mapDocReporte)
                .filter(r => {
                    if (r.eliminado === true) return false;
                    if (!anio) return true;
                    const rAnio = Number(r.anio) || parseInt(String(r.fechaIso || '').slice(0, 4), 10);
                    return rAnio === Number(anio);
                }),
            onData,
            onError
        });
    }

    async function suscribirHallazgos(sesion, onData, onError) {
        const user = await waitForAuthReady();
        if (!user || !sesion) return () => {};
        const path = 'sup_hallazgos';
        const supNombre = truncar(sesion.supervisor || '', 100);

        return suscribirConUnionSupervisor({
            path,
            sesion,
            adminQuery: sdk.query(sdk.collection(db, path), sdk.limit(3000)),
            uidQuery: sdk.query(sdk.collection(db, path), sdk.where('supervisorUid', '==', user.uid), sdk.limit(1500)),
            nameQuery: supNombre ? sdk.query(sdk.collection(db, path), sdk.where('supervisor', '==', supNombre), sdk.limit(1500)) : null,
            mapSnap: (docs) => ordenarHallazgosDesc(docs.map(mapDocHallazgo).filter(h => h.eliminado !== true)),
            onData,
            onError
        });
    }

    async function guardarReporteYHallazgos({ reporte, hallazgos = [], programacionId = '', permitirSinUrl = false }) {
        const user = await waitForAuthReady();
        if (!user) throw new Error('Debes iniciar sesión para guardar el reporte.');

        const urlPdfVerificada = truncar((reporte && reporte.url) || '', 500);
        if (!permitirSinUrl && !/^https?:\/\//i.test(urlPdfVerificada)) {
            throw new Error('No se puede registrar la supervisión en la nube sin el enlace del archivo PDF confirmado en Google Drive/Sheets.');
        }

        const reporteId = truncar(reporte.reporteId || generarIdSeguro('SUP'), 128).replace(/[^a-zA-Z0-9_-]/g, '_');

        // Normalizar fechaIso (YYYY-MM-DD) y fechaDisplay (DD/MM/YYYY) de forma estricta
        const rawIso = truncar(reporte.fechaIso || '', 20);
        const rawFecha = truncar(reporte.fecha || '', 20);
        let fechaIso = '';
        if (/^\d{4}-\d{2}-\d{2}/.test(rawIso)) {
            fechaIso = rawIso.slice(0, 10);
        } else if (/^\d{4}-\d{2}-\d{2}/.test(rawFecha)) {
            fechaIso = rawFecha.slice(0, 10);
        } else {
            const mSlash = rawFecha.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
            if (mSlash) {
                fechaIso = `${mSlash[3]}-${mSlash[2].padStart(2, '0')}-${mSlash[1].padStart(2, '0')}`;
            } else {
                const hoyNow = new Date();
                fechaIso = `${hoyNow.getFullYear()}-${String(hoyNow.getMonth() + 1).padStart(2, '0')}-${String(hoyNow.getDate()).padStart(2, '0')}`;
            }
        }
        const parts = fechaIso.split('-');
        const anio = Math.max(2020, Math.min(2100, Math.trunc(parseInt(parts[0], 10) || new Date().getFullYear())));
        const mes = Math.max(1, Math.min(12, Math.trunc(parseInt(parts[1], 10) || (new Date().getMonth() + 1))));
        const dia = Math.max(1, Math.min(31, Math.trunc(parseInt(parts[2], 10) || new Date().getDate())));
        fechaIso = `${anio}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
        const fechaDisplay = `${String(dia).padStart(2, '0')}/${String(mes).padStart(2, '0')}/${anio}`;

        const normCmp = (v) => String(v || '')
            .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
            .trim().toLowerCase();

        let supNombre = truncar(reporte.supervisor || user.displayName || '', 100);
        let targetSupervisorUid = user.uid;
        let esAdmin = false;
        let diagAcceso = null;
        let diagPerfil = null;
        try {
            esAdmin = await verificarEsAdmin(user);
            if (esAdmin && supNombre) {
                const emailLow = String(user.email || '').trim().toLowerCase();
                const propios = new Set([
                    normCmp(user.displayName),
                    normCmp(ADMIN_NAMES_BY_EMAIL[emailLow] || '')
                ].filter(Boolean));
                if (propios.has(normCmp(supNombre))) {
                    targetSupervisorUid = user.uid;
                } else {
                    const resolvedUid = truncar(await resolverUidSupervisorPorNombreAdmin(supNombre), 128)
                        .replace(/[^a-zA-Z0-9_-]/g, '_');
                    targetSupervisorUid = resolvedUid || user.uid;
                }
            } else if (!esAdmin) {
                // Garantizar perfil activo y nombre canónico antes de crear el reporte
                const acceso = await obtenerAccesoPorEmail(user.email);
                diagAcceso = acceso;
                if (acceso && acceso.nombre) {
                    const nombreAcceso = truncar(acceso.nombre, 100);
                    if (nombreAcceso.length >= 2) {
                        supNombre = nombreAcceso;
                    }
                }
                const perfilActual = await obtenerPerfilUsuario(user.uid).catch(() => null);
                diagPerfil = perfilActual;
                if (acceso && acceso.estado === 'Activo') {
                    if (!perfilActual || perfilActual.estado !== 'Activo' || (acceso.nombre && perfilActual.nombre !== truncar(acceso.nombre, 100))) {
                        await registrarPerfilSupervisor(user, acceso.nombre || supNombre || 'Supervisor', { permitirReactivar: true }).catch(() => {});
                    }
                    if (String(acceso.linkedUid || '') !== String(user.uid || '')) {
                        vincularUidEnAcceso(user.email, user.uid).catch(() => {});
                    }
                }
            }
        } catch (e) {
            targetSupervisorUid = user.uid;
        }
        targetSupervisorUid = truncar(targetSupervisorUid, 128).replace(/[^a-zA-Z0-9_-]/g, '_') || user.uid;
        if (supNombre.length < 2) supNombre = 'Supervisor';

        const numEnRango = (val, min, max, decimales = null) => {
            if (val === null || val === undefined || val === '') return null;
            const n = Number(val);
            if (!Number.isFinite(n) || n < min || n > max) return null;
            return decimales !== null ? Number(n.toFixed(decimales)) : n;
        };

        const proyectoLimpio = truncar(reporte.proyecto || '', 120);
        const proyectoFinal = proyectoLimpio.length >= 2 ? proyectoLimpio : 'Sin Proyecto';

        const reporteDocData = {
            reporteId: reporteId,
            supervisorUid: esAdmin ? targetSupervisorUid : user.uid,
            supervisor: supNombre,
            proyecto: proyectoFinal,
            ubicacion: truncar(reporte.ubicacion || '', 160),
            subUbicacion: truncar(reporte.subUbicacion || '', 160),
            fecha: truncar(fechaDisplay, 20),
            fechaIso: fechaIso,
            hora: truncar(reporte.hora || '', 20),
            dia: dia,
            mes: mes,
            anio: anio,
            puntaje: reporte.puntaje !== null && reporte.puntaje !== undefined && reporte.puntaje !== '' && Number.isFinite(Number(reporte.puntaje)) ? Number(reporte.puntaje) : null,
            hallazgos: Array.isArray(hallazgos) ? Math.max(0, Math.min(500, Math.trunc(hallazgos.length))) : 0,
            url: truncar(reporte.url || '', 500),
            seleccionMultiple: truncar(reporte.seleccionMultiple || '', 300),
            programacionId: truncar(programacionId || '', 128),
            eliminado: false,
            fechaEliminacion: '',
            horaEliminacion: '',
            eliminadoPor: '',
            createdAt: sdk.serverTimestamp(),
            updatedAt: sdk.serverTimestamp()
        };

        if (reporte.horaInicio) reporteDocData.horaInicio = truncar(reporte.horaInicio, 20);
        const durMin = numEnRango(reporte.duracionMinutos, 0, 1440, 1);
        if (durMin !== null) reporteDocData.duracionMinutos = durMin;
        const gLat = numEnRango(reporte.gpsLat, -90, 90, 6);
        const gLng = numEnRango(reporte.gpsLng, -180, 180, 6);
        if (gLat !== null && gLng !== null) {
            reporteDocData.gpsLat = gLat;
            reporteDocData.gpsLng = gLng;
            const gPrec = numEnRango(reporte.gpsPrecisionM, 0, 100000, 0);
            if (gPrec !== null) reporteDocData.gpsPrecisionM = gPrec;
            if (reporte.gpsCapturadoEn) reporteDocData.gpsCapturadoEn = truncar(reporte.gpsCapturadoEn, 30);
        }
        const gIniLat = numEnRango(reporte.gpsInicioLat, -90, 90, 6);
        const gIniLng = numEnRango(reporte.gpsInicioLng, -180, 180, 6);
        if (gIniLat !== null && gIniLng !== null) {
            reporteDocData.gpsInicioLat = gIniLat;
            reporteDocData.gpsInicioLng = gIniLng;
            const gIniPrec = numEnRango(reporte.gpsInicioPrecisionM, 0, 100000, 0);
            if (gIniPrec !== null) reporteDocData.gpsInicioPrecisionM = gIniPrec;
        }
        if (typeof reporte.gpsObligatorioActivo === 'boolean') {
            reporteDocData.gpsObligatorioActivo = reporte.gpsObligatorioActivo;
        }
        if (typeof reporte.geocercaInicioOk === 'boolean') {
            reporteDocData.geocercaInicioOk = reporte.geocercaInicioOk;
        }
        const geoIniDist = numEnRango(reporte.geocercaInicioDistM, 0, 25000000, 0);
        if (geoIniDist !== null) reporteDocData.geocercaInicioDistM = geoIniDist;
        if (typeof reporte.geocercaFinOk === 'boolean') {
            reporteDocData.geocercaFinOk = reporte.geocercaFinOk;
        }
        const geoFinDist = numEnRango(reporte.geocercaFinDistM, 0, 25000000, 0);
        if (geoFinDist !== null) reporteDocData.geocercaFinDistM = geoFinDist;
        const geoRadio = numEnRango(reporte.geocercaRadioM, 10, 50000, 0);
        if (geoRadio !== null) reporteDocData.geocercaRadioM = geoRadio;
        if (reporte.geocercaNivel) {
            reporteDocData.geocercaNivel = truncar(reporte.geocercaNivel, 20);
        }
        if (reporte.geocercaNombre) {
            reporteDocData.geocercaNombre = truncar(reporte.geocercaNombre, 180);
        }
        const geoLat = numEnRango(reporte.geocercaLat, -90, 90, 6);
        const geoLng = numEnRango(reporte.geocercaLng, -180, 180, 6);
        if (geoLat !== null && geoLng !== null) {
            reporteDocData.geocercaLat = geoLat;
            reporteDocData.geocercaLng = geoLng;
        }

        const path = `sup_reportes/${reporteId}`;
        const reporteRef = sdk.doc(db, 'sup_reportes', reporteId);
        const verificarExistenciaServidor = async () => {
            try {
                if (typeof sdk.getDocFromServer === 'function') {
                    return await sdk.getDocFromServer(reporteRef);
                }
                return await sdk.getDoc(reporteRef);
            } catch (eSrv) {
                try {
                    return await sdk.getDoc(reporteRef);
                } catch (eLoc) {
                    return null;
                }
            }
        };

        let alreadyExisted = false;
        const prevSnap = await verificarExistenciaServidor();
        if (prevSnap && prevSnap.exists()) {
            alreadyExisted = true;
            const prevUrl = String((prevSnap.data() && prevSnap.data().url) || '').trim();
            if (!prevUrl && reporteDocData.url) {
                await actualizarUrlReporte(reporteId, reporteDocData.url);
            }
        }

        if (!alreadyExisted) {
            try {
                await sdk.setDoc(reporteRef, reporteDocData);
            } catch (errRep) {
                const msgErr = String(errRep?.message || errRep?.code || '');
                const esPermiso = msgErr.includes('permission-denied') || msgErr.includes('Missing or insufficient permissions');
                if (esPermiso) {
                    // 1) Refrescar JWT de Firebase (p.ej. email_verified recién actualizado o token vencido)
                    await refrescarTokenSesion().catch(() => null);
                    // 2) Comprobar en servidor si el documento ya existía (evita fallo de update sobre createdAt)
                    const checkSrv = await verificarExistenciaServidor();
                    if (checkSrv && checkSrv.exists()) {
                        alreadyExisted = true;
                        const prevUrlSrv = String((checkSrv.data() && checkSrv.data().url) || '').trim();
                        if (!prevUrlSrv && reporteDocData.url) {
                            await actualizarUrlReporte(reporteId, reporteDocData.url).catch(() => {});
                        }
                    } else {
                        // 3) Reintentar creación una vez con el token recién renovado
                        try {
                            await sdk.setDoc(reporteRef, reporteDocData);
                            errRep = null;
                        } catch (errRetry) {
                            errRep = errRetry;
                        }
                    }
                }
                if (!alreadyExisted && errRep) {
                    let tokenClaims = null;
                    try {
                        if (typeof user.getIdTokenResult === 'function') {
                            const tokRes = await user.getIdTokenResult(false);
                            tokenClaims = {
                                email: tokRes?.claims?.email || null,
                                email_verified: tokRes?.claims?.email_verified ?? null
                            };
                        }
                    } catch (eTok) {}
                    const diagInfo = {
                        reporteId,
                        esAdmin,
                        uidMatch: reporteDocData.supervisorUid === user.uid,
                        supervisorUid: reporteDocData.supervisorUid,
                        supervisor: reporteDocData.supervisor,
                        proyecto: reporteDocData.proyecto,
                        accesoEstado: diagAcceso ? diagAcceso.estado : (esAdmin ? 'ADMIN' : 'NO_EXISTE'),
                        perfilEstado: diagPerfil ? diagPerfil.estado : (esAdmin ? 'ADMIN' : 'NO_EXISTE'),
                        keysCount: Object.keys(reporteDocData).length,
                        fecha: reporteDocData.fecha,
                        fechaIso: reporteDocData.fechaIso,
                        tokenClaims
                    };
                    console.warn('Diagnóstico escritura sup_reportes:', JSON.stringify(diagInfo));
                    handleFirestoreError(errRep, OperationType.CREATE, path);
                }
            }
        }

        // Escribir hallazgos en lotes pequeños (máx. 3 docs por batch) para no exceder límite de lecturas en reglas
        const hallazgoIds = [];
        const hallazgosDocs = (hallazgos || []).map((h, idx) => {
            const hidRaw = truncar(h.idHallazgo || `HAL-${anio}${String(mes).padStart(2, '0')}${String(dia).padStart(2, '0')}-${reporteId.slice(-6)}-${idx + 1}`, 64).replace(/[^a-zA-Z0-9_-]/g, '-');
            const hid = hidRaw.length >= 1 ? hidRaw : `HAL-${Date.now()}-${idx + 1}`;
            hallazgoIds.push(hid);
            const areaTxt = truncar(h.area || 'General', 120) || 'General';
            const hallTxtRaw = truncar(h.hallazgo || h.pregunta || 'No Cumple', 500);
            const hallTxt = hallTxtRaw.length >= 2 ? hallTxtRaw : 'Hallazgo registrado';
            return {
                hid,
                data: {
                    idHallazgo: hid,
                    reporteId: reporteId,
                    supervisorUid: esAdmin ? targetSupervisorUid : user.uid,
                    supervisor: supNombre,
                    proyecto: proyectoFinal,
                    ubicacion: truncar(reporte.ubicacion || '', 160),
                    subUbicacion: truncar(reporte.subUbicacion || '', 160),
                    area: areaTxt,
                    hallazgo: hallTxt,
                    observacion: truncar(h.observacion || '', 1000),
                    prioridad: ['Crítica', 'Media', 'Baja'].includes(h.prioridad) ? h.prioridad : 'Media',
                    estado: 'Abierto',
                    responsable: truncar(h.responsable || '', 120),
                    fechaCreacion: truncar(fechaDisplay, 20),
                    fechaCreacionIso: fechaIso,
                    hora: truncar(reporte.hora || '', 20),
                    fechaLimite: truncar(h.fechaLimite || '', 20),
                    fechaCierre: '',
                    horasResolucion: null,
                    accionCorrectiva: '',
                    cerradoPor: '',
                    fotoAntesUrl: truncar(h.fotoAntesUrl || '', 500),
                    fotoDespuesUrl: '',
                    createdAt: sdk.serverTimestamp(),
                    updatedAt: sdk.serverTimestamp()
                }
            };
        });

        const CHUNK_SIZE = 3;
        for (let i = 0; i < hallazgosDocs.length; i += CHUNK_SIZE) {
            const slice = hallazgosDocs.slice(i, i + CHUNK_SIZE);
            const toCreate = [];
            for (const item of slice) {
                if (alreadyExisted) {
                    const hSnap = await sdk.getDoc(sdk.doc(db, 'sup_hallazgos', item.hid)).catch(() => null);
                    if (hSnap && hSnap.exists()) continue;
                }
                toCreate.push(item);
            }
            if (toCreate.length > 0) {
                const hPath = `sup_hallazgos/${toCreate[0].hid}`;
                try {
                    const hBatch = sdk.writeBatch(db);
                    toCreate.forEach(item => {
                        hBatch.set(sdk.doc(db, 'sup_hallazgos', item.hid), item.data);
                    });
                    await hBatch.commit();
                } catch (errHal) {
                    handleFirestoreError(errHal, OperationType.CREATE, hPath);
                }
            }
        }

        if (programacionId) {
            try {
                await marcarProgramacionRealizada(programacionId, supNombre);
            } catch (eProg) {
                console.warn('No se pudo actualizar estado de programación:', eProg);
            }
        }
        const nowMs = Date.now();
        const reporteCacheObj = {
            ...mapDocReporte({ id: reporteId, data: () => reporteDocData }),
            eliminado: false,
            updatedAtMs: nowMs
        };
        await parchearUpsertCache('sup_reportes', [reporteCacheObj]);
        const cambiosNotif = [{ supervisor: supNombre, col: 'sup_reportes', docId: reporteId, eliminado: false }];
        if (hallazgosDocs.length > 0) {
            const hallazgosCacheArr = hallazgosDocs.map(item => ({
                ...mapDocHallazgo({ id: item.hid, data: () => item.data }),
                eliminado: false,
                updatedAtMs: nowMs
            }));
            await parchearUpsertCache('sup_hallazgos', hallazgosCacheArr);
            hallazgosDocs.forEach(item => {
                cambiosNotif.push({ supervisor: supNombre, col: 'sup_hallazgos', docId: item.hid, eliminado: false });
            });
        }
        await notificarCambiosSupervisor(cambiosNotif);
        return { reporteId, hallazgoIds, alreadyExisted };
    }

    async function obtenerReportePorId(reporteId) {
        const rid = truncar(reporteId || '', 128).replace(/[^a-zA-Z0-9_-]/g, '_');
        if (!rid) return null;
        await ensureInit();
        const user = await waitForAuthReady();
        if (!user) return null;
        try {
            const ref = sdk.doc(db, 'sup_reportes', rid);
            const snap = typeof sdk.getDocFromServer === 'function'
                ? await sdk.getDocFromServer(ref).catch(() => sdk.getDoc(ref))
                : await sdk.getDoc(ref);
            if (!snap || !snap.exists()) return null;
            return { id: snap.id, ...snap.data() };
        } catch (err) {
            return null;
        }
    }

    async function actualizarUrlReporte(reporteId, url) {
        if (!reporteId || !url) return false;
        await ensureInit();
        const urlLimpia = truncar(url, 500);
        const ejecutarUpdate = async () => {
            await sdk.updateDoc(sdk.doc(db, 'sup_reportes', reporteId), {
                url: urlLimpia,
                updatedAt: sdk.serverTimestamp()
            });
        };
        try {
            try {
                await ejecutarUpdate();
            } catch (err1) {
                console.warn('Reintentando actualizarUrlReporte tras refrescar sesión:', err1);
                await refrescarTokenSesion().catch(() => null);
                await new Promise(r => setTimeout(r, 400));
                await ejecutarUpdate();
            }
            const prevCached = await obtenerDocEnCacheLocal('sup_reportes', reporteId);
            const targetSup = (prevCached && prevCached.supervisor) || (auth && auth.currentUser ? auth.currentUser.displayName : '');
            await parchearCamposCache('sup_reportes', reporteId, { url: urlLimpia });
            if (targetSup) {
                await notificarCambiosSupervisor([{ supervisor: targetSup, col: 'sup_reportes', docId: reporteId, eliminado: false }]);
            }
            return true;
        } catch (err) {
            console.warn('No se pudo sincronizar URL del PDF en Firestore:', err);
            return false;
        }
    }

    async function actualizarFotosHallazgosDesdeDrive(hallazgosCreadosDrive, hallazgoIdsLocal, hallazgosOriginales = []) {
        if (!Array.isArray(hallazgosCreadosDrive) || !hallazgosCreadosDrive.length) return 0;
        await ensureInit();
        const normTxt = (v) => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase().replace(/\s+/g, ' ');
        const idsLocal = Array.isArray(hallazgoIdsLocal) ? hallazgoIdsLocal : [];
        const idSet = new Set(idsLocal);
        const usados = new Set();
        try {
            const patches = [];
            hallazgosCreadosDrive.forEach((hd, idx) => {
                if (!hd) return;
                const fotoUrl = truncar(hd.fotoAntesUrl || hd.fotoUrl || hd.urlFotoAntes || hd.fotoAntes || '', 500);
                if (!fotoUrl || !/^https?:\/\//i.test(fotoUrl)) return;
                let targetId = '';
                if (hd.idHallazgo && idSet.has(hd.idHallazgo) && !usados.has(hd.idHallazgo)) {
                    targetId = hd.idHallazgo;
                } else if (idsLocal[idx] && !usados.has(idsLocal[idx])) {
                    targetId = idsLocal[idx];
                } else if (Array.isArray(hallazgosOriginales) && hallazgosOriginales.length) {
                    const hdArea = normTxt(hd.area);
                    const hdPreg = normTxt(hd.hallazgo || hd.pregunta);
                    const matchIdx = hallazgosOriginales.findIndex((orig, oIdx) => {
                        const cid = idsLocal[oIdx];
                        if (!cid || usados.has(cid)) return false;
                        return normTxt(orig.area) === hdArea && normTxt(orig.hallazgo || orig.pregunta) === hdPreg;
                    });
                    if (matchIdx >= 0 && idsLocal[matchIdx]) targetId = idsLocal[matchIdx];
                }
                if (targetId) {
                    usados.add(targetId);
                    patches.push({ id: targetId, fotoAntesUrl: fotoUrl });
                }
            });
            if (patches.length > 0) {
                const CHUNK_FOTOS = 5;
                let actualizados = 0;
                for (let i = 0; i < patches.length; i += CHUNK_FOTOS) {
                    const slice = patches.slice(i, i + CHUNK_FOTOS);
                    try {
                        const batch = sdk.writeBatch(db);
                        slice.forEach(p => {
                            batch.update(sdk.doc(db, 'sup_hallazgos', p.id), {
                                fotoAntesUrl: p.fotoAntesUrl,
                                updatedAt: sdk.serverTimestamp()
                            });
                        });
                        await batch.commit();
                        actualizados += slice.length;
                    } catch (batchErr) {
                        console.warn('Reintentando actualización de fotos Antes tras refrescar sesión:', batchErr);
                        await refrescarTokenSesion().catch(() => null);
                        for (const p of slice) {
                            try {
                                await sdk.updateDoc(sdk.doc(db, 'sup_hallazgos', p.id), {
                                    fotoAntesUrl: p.fotoAntesUrl,
                                    updatedAt: sdk.serverTimestamp()
                                });
                                actualizados++;
                            } catch (singleErr) {
                                console.warn(`No se pudo actualizar fotoAntesUrl en ${p.id}:`, singleErr);
                            }
                        }
                    }
                }
                const cambiosNotif = [];
                for (const p of patches) {
                    const prev = await obtenerDocEnCacheLocal('sup_hallazgos', p.id);
                    const sup = (prev && prev.supervisor) || (auth && auth.currentUser ? auth.currentUser.displayName : '');
                    await parchearCamposCache('sup_hallazgos', p.id, { fotoAntesUrl: p.fotoAntesUrl });
                    if (sup) cambiosNotif.push({ supervisor: sup, col: 'sup_hallazgos', docId: p.id, eliminado: false });
                }
                if (cambiosNotif.length) await notificarCambiosSupervisor(cambiosNotif);
                return actualizados;
            }
            return 0;
        } catch (err) {
            console.warn('No se pudieron sincronizar URLs de fotos Antes en Firestore:', err);
            return 0;
        }
    }

    async function actualizarHallazgo(hallazgoId, cambios) {
        await ensureInit();
        const user = await waitForAuthReady();
        if (!user) {
            const errSes = new Error('Sesión de Firebase no activa.');
            errSes.userMessage = 'Tu sesión expiró. Cierra sesión e inicia nuevamente para guardar los cambios del hallazgo.';
            throw errSes;
        }
        const path = `sup_hallazgos/${hallazgoId}`;
        const ref = sdk.doc(db, 'sup_hallazgos', hallazgoId);
        const esAdmin = await verificarEsAdmin(user).catch(() => false);
        let supNombreCanon = '';
        let diagAccesoEstado = esAdmin ? 'ADMIN' : 'NA';
        let diagPerfilEstado = esAdmin ? 'ADMIN' : 'NA';

        const asegurarPerfilSupervisorAntesDeUpdate = async () => {
            if (esAdmin) return null;
            try {
                const acceso = await obtenerAccesoPorEmail(user.email);
                diagAccesoEstado = acceso ? `${acceso.estado || '?'}/${acceso.rol || 'sup'}` : 'NO_EXISTE';
                if (acceso && acceso.nombre) {
                    supNombreCanon = truncar(acceso.nombre, 100);
                }
                let perfilActual = null;
                try {
                    perfilActual = await obtenerPerfilUsuario(user.uid);
                    diagPerfilEstado = perfilActual ? `${perfilActual.estado || '?'}/${perfilActual.role || '?'}` : 'NO_EXISTE';
                } catch (ePerf) {
                    diagPerfilEstado = 'READ_ERR';
                }
                if (acceso && acceso.estado === 'Activo') {
                    if (!perfilActual || perfilActual.estado !== 'Activo' || (acceso.nombre && perfilActual.nombre !== truncar(acceso.nombre, 100))) {
                        await registrarPerfilSupervisor(user, acceso.nombre || user.displayName || 'Supervisor', { permitirReactivar: true }).catch(() => {});
                        const perfilPost = await obtenerPerfilUsuario(user.uid).catch(() => null);
                        if (perfilPost) {
                            diagPerfilEstado = `${perfilPost.estado || '?'}/${perfilPost.role || '?'}`;
                        }
                    }
                    if (String(acceso.linkedUid || '') !== String(user.uid || '')) {
                        vincularUidEnAcceso(user.email, user.uid).catch(() => {});
                    }
                }
                return { acceso, perfilActual };
            } catch (e) {
                return null;
            }
        };

        await asegurarPerfilSupervisorAntesDeUpdate();

        try {
            const prevCached = await obtenerDocEnCacheLocal('sup_hallazgos', hallazgoId);
            const targetSup = (prevCached && prevCached.supervisor) || cambios.supervisor || supNombreCanon || (auth && auth.currentUser ? auth.currentUser.displayName : '');
            const estadoFinal = ['Abierto', 'En Proceso', 'Cerrado'].includes(cambios.estado) ? cambios.estado : 'Abierto';
            const hrsRaw = cambios.horasResolucion;
            const horasFinal = (hrsRaw !== undefined && hrsRaw !== null && hrsRaw !== '' && Number.isFinite(Number(hrsRaw)))
                ? Math.max(0, Number(hrsRaw))
                : null;

            const payload = {
                estado: estadoFinal,
                responsable: truncar(cambios.responsable || '', 120),
                accionCorrectiva: truncar(cambios.accionCorrectiva || '', 1000),
                cerradoPor: truncar(cambios.cerradoPor || '', 120),
                fotoDespuesUrl: truncar(cambios.fotoDespuesUrl || '', 500),
                fechaCierre: truncar(cambios.fechaCierre || '', 20),
                horasResolucion: horasFinal,
                updatedAt: sdk.serverTimestamp()
            };

            let updatedPayload = payload;
            try {
                await sdk.updateDoc(ref, payload);
            } catch (errFirst) {
                const msgFirst = String(errFirst?.message || errFirst?.code || '');
                const esPermiso = msgFirst.includes('permission-denied') || msgFirst.includes('Missing or insufficient permissions');
                if (!esPermiso) throw errFirst;

                // Reintento 1: refrescar token JWT y verificar perfil activo de supervisor
                await refrescarTokenSesion().catch(() => null);
                await asegurarPerfilSupervisorAntesDeUpdate();
                let lastErr = errFirst;
                let okRetry = false;
                try {
                    await sdk.updateDoc(ref, payload);
                    okRetry = true;
                } catch (errR1) {
                    lastErr = errR1;
                }

                // Leer documento en servidor para inspección y construcción de diffs mínimos
                let liveData = null;
                let docReadStatus = 'SKIP';
                if (!okRetry) {
                    try {
                        const snapLive = typeof sdk.getDocFromServer === 'function'
                            ? await sdk.getDocFromServer(ref).catch(() => sdk.getDoc(ref))
                            : await sdk.getDoc(ref);
                        if (snapLive && snapLive.exists()) {
                            liveData = snapLive.data() || {};
                            docReadStatus = 'OK';
                        } else {
                            docReadStatus = 'NO_DOC';
                        }
                    } catch (eRead) {
                        docReadStatus = 'DENIED';
                    }

                    const baseDoc = liveData || prevCached || null;
                    const actorCierre = truncar(supNombreCanon || targetSup || user.displayName || user.email || 'Supervisor', 120);
                    const fechaCierreIso = (() => {
                        const fc = String(payload.fechaCierre || '').trim();
                        const m = fc.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
                        if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
                        const d = new Date();
                        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
                    })();
                    const construirDiff = (overrideObj = {}, excluirClaves = [], opciones = {}) => {
                        const cand = { ...payload, ...overrideObj };
                        const out = opciones.sinUpdatedAt ? {} : { updatedAt: sdk.serverTimestamp() };
                        const camposEditables = ['estado', 'responsable', 'accionCorrectiva', 'cerradoPor', 'fotoDespuesUrl', 'fechaCierre', 'horasResolucion'];
                        camposEditables.forEach((k) => {
                            if (excluirClaves.includes(k)) return;
                            if (baseDoc) {
                                const prevVal = baseDoc[k] === undefined ? (k === 'horasResolucion' ? null : '') : baseDoc[k];
                                if (prevVal !== cand[k]) out[k] = cand[k];
                            } else {
                                out[k] = cand[k];
                            }
                        });
                        return out;
                    };

                    const intentosAlternativos = [];
                    // Intento 2: solo campos que cambiaron (diff mínimo)
                    intentosAlternativos.push(construirDiff());
                    // Intento 3: núcleo sin responsable, cerradoPor ni horasResolucion
                    intentosAlternativos.push(construirDiff({}, ['responsable', 'cerradoPor', 'horasResolucion']));
                    // Intento 4: núcleo mínimo (estado, accionCorrectiva, fotoDespuesUrl, updatedAt)
                    intentosAlternativos.push(construirDiff({}, ['responsable', 'cerradoPor', 'horasResolucion', 'fechaCierre']));
                    // Intento 5: diff mínimo + cerradoPor poblado al cerrar (nombre y uid)
                    if (estadoFinal === 'Cerrado' && actorCierre.length >= 2) {
                        intentosAlternativos.push(construirDiff({ cerradoPor: actorCierre }));
                        intentosAlternativos.push(construirDiff({ cerradoPor: actorCierre }, ['responsable', 'horasResolucion']));
                        intentosAlternativos.push(construirDiff({ cerradoPor: user.uid }, ['responsable', 'horasResolucion']));
                    }
                    // Intento 6: horasResolucion entero o 0 (en caso de validación int/number no-null)
                    const hrsNumCand = horasFinal === null ? 0 : Math.max(0, Math.round(horasFinal));
                    if (hrsNumCand !== horasFinal) {
                        intentosAlternativos.push(construirDiff({ horasResolucion: hrsNumCand }));
                        if (estadoFinal === 'Cerrado' && actorCierre.length >= 2) {
                            intentosAlternativos.push(construirDiff({ horasResolucion: hrsNumCand, cerradoPor: actorCierre }));
                        }
                    }
                    // Intento 7: fechaCierre en formato ISO YYYY-MM-DD
                    if (estadoFinal === 'Cerrado' && fechaCierreIso && fechaCierreIso !== payload.fechaCierre) {
                        intentosAlternativos.push(construirDiff({ fechaCierre: fechaCierreIso }, ['responsable', 'cerradoPor', 'horasResolucion']));
                        intentosAlternativos.push(construirDiff({ fechaCierre: fechaCierreIso, horasResolucion: hrsNumCand }, ['responsable']));
                        if (actorCierre.length >= 2) {
                            intentosAlternativos.push(construirDiff({ fechaCierre: fechaCierreIso, cerradoPor: actorCierre }, ['responsable', 'horasResolucion']));
                        }
                    }
                    // Intento 8: variantes sin updatedAt (si affectedKeys() excluye updatedAt)
                    intentosAlternativos.push(construirDiff({}, ['responsable', 'cerradoPor', 'horasResolucion'], { sinUpdatedAt: true }));
                    intentosAlternativos.push(construirDiff({}, ['responsable'], { sinUpdatedAt: true }));
                    if (estadoFinal === 'Cerrado' && actorCierre.length >= 2) {
                        intentosAlternativos.push(construirDiff({ cerradoPor: actorCierre }, ['responsable', 'horasResolucion'], { sinUpdatedAt: true }));
                    }

                    const vistosJson = new Set();
                    for (const altPayload of intentosAlternativos) {
                        const minKeys = Object.prototype.hasOwnProperty.call(altPayload, 'updatedAt') ? 2 : 1;
                        if (Object.keys(altPayload).length < minKeys) continue;
                        const firma = JSON.stringify(Object.keys(altPayload).sort().map(k => [k, k === 'updatedAt' ? '__ts__' : altPayload[k]]));
                        if (vistosJson.has(firma)) continue;
                        vistosJson.add(firma);
                        try {
                            await sdk.updateDoc(ref, altPayload);
                            updatedPayload = { ...payload, ...altPayload };
                            okRetry = true;
                            break;
                        } catch (errAlt) {
                            lastErr = errAlt;
                        }
                    }
                }

                if (!okRetry) {
                    // Sonda segura: verificar si Firestore permite al menos actualizar updatedAt en este documento
                    let probeTag = 'SKIP';
                    try {
                        await sdk.updateDoc(ref, { updatedAt: sdk.serverTimestamp() });
                        probeTag = 'OK';
                    } catch (eProbe) {
                        probeTag = 'NO';
                    }
                    const stdKeys = new Set([
                        'idHallazgo', 'reporteId', 'supervisorUid', 'supervisor', 'proyecto',
                        'ubicacion', 'subUbicacion', 'area', 'hallazgo', 'observacion',
                        'prioridad', 'estado', 'responsable', 'fechaCreacion', 'fechaCreacionIso',
                        'hora', 'fechaLimite', 'fechaCierre', 'horasResolucion', 'accionCorrectiva',
                        'cerradoPor', 'fotoAntesUrl', 'fotoDespuesUrl', 'createdAt', 'updatedAt'
                    ]);
                    const liveKeys = liveData ? Object.keys(liveData) : [];
                    const extraKeys = liveKeys.filter(k => !stdKeys.has(k));
                    const docEst = liveData ? String(liveData.estado || '?') : '?';
                    const elimTag = liveData && Object.prototype.hasOwnProperty.call(liveData, 'eliminado')
                        ? (liveData.eliminado ? '1' : '0')
                        : '-';
                    const extraTag = extraKeys.length ? `(+${extraKeys.slice(0, 4).join(',')})` : '';
                    const hrsTag = horasFinal === null ? 'null' : String(horasFinal);
                    const docSupUid = String((liveData && liveData.supervisorUid) || (prevCached && prevCached.supervisorUid) || cambios.supervisorUid || '').trim();
                    const docSupName = String((liveData && liveData.supervisor) || (prevCached && prevCached.supervisor) || cambios.supervisor || '').trim();
                    const supEq = (docSupName && supNombreCanon) ? (docSupName === supNombreCanon ? '1' : '0') : '?';
                    const uidMismatch = Boolean(docSupUid && docSupUid !== user.uid);
                    const docSupTag = docSupUid ? (docSupUid === user.uid ? 'OK' : `DIFF(${docSupUid.slice(0, 8)}!=${user.uid.slice(0, 8)})`) : 'VACIO';
                    const diagCode = `probe:${probeTag} | docEst:${docEst} | elim:${elimTag} | k:${liveKeys.length}${extraTag} | hrs:${hrsTag} | supEq:${supEq} | uid:${docSupTag} | verif:${user.emailVerified ? 1 : 0}`;
                    console.warn('Diagnóstico update sup_hallazgos:', JSON.stringify({
                        hallazgoId,
                        esAdmin,
                        probeTag,
                        docEst,
                        elimTag,
                        liveKeysCount: liveKeys.length,
                        extraKeys,
                        myUid: user.uid,
                        docSupervisorUid: docSupUid || '(desconocido)',
                        uidMismatch,
                        docSupervisor: docSupName || '(desconocido)',
                        supNombreCanon,
                        supEq,
                        diagPerfilEstado,
                        diagAccesoEstado,
                        docReadStatus,
                        emailVerified: Boolean(user.emailVerified),
                        estado: payload.estado,
                        accionLen: payload.accionCorrectiva.length,
                        fotoDespuesLen: payload.fotoDespuesUrl.length,
                        fotoDespuesPrefix: payload.fotoDespuesUrl.slice(0, 24),
                        horasResolucion: payload.horasResolucion
                    }));

                    let friendlyMsg = 'No tienes permisos para actualizar este hallazgo en este momento. Intenta cerrar sesión y volver a entrar, o solicita al administrador revisar tu acceso.';
                    if (!esAdmin && uidMismatch) {
                        friendlyMsg = 'Este hallazgo está vinculado a un identificador de usuario anterior o de otro supervisor, por lo que tu cuenta actual no puede cerrarlo directamente. Pide al administrador que lo sincronice o lo actualice.';
                    } else if (estadoFinal === 'Cerrado' && (payload.fotoDespuesUrl.length < 10 || payload.accionCorrectiva.length < 2)) {
                        friendlyMsg = 'Para cerrar el hallazgo debes adjuntar la fotografía de evidencia DESPUÉS y escribir una descripción de al menos 2 caracteres.';
                    }
                    try {
                        handleFirestoreError(lastErr, OperationType.UPDATE, path);
                    } catch (wrappedErr) {
                        wrappedErr.userMessage = friendlyMsg;
                        wrappedErr.diagCode = diagCode;
                        throw wrappedErr;
                    }
                }
            }

            await parchearCamposCache('sup_hallazgos', hallazgoId, {
                estado: updatedPayload.estado,
                responsable: updatedPayload.responsable,
                accionCorrectiva: updatedPayload.accionCorrectiva,
                cerradoPor: updatedPayload.cerradoPor,
                fotoDespuesUrl: updatedPayload.fotoDespuesUrl,
                fechaCierre: updatedPayload.fechaCierre,
                horasResolucion: updatedPayload.horasResolucion
            });
            if (targetSup) {
                await notificarCambiosSupervisor([{ supervisor: targetSup, col: 'sup_hallazgos', docId: hallazgoId, eliminado: false }]);
            }
            return updatedPayload;
        } catch (err) {
            if (err && err.userMessage) throw err;
            handleFirestoreError(err, OperationType.UPDATE, path);
        }
    }

    let _uidRepairHallazgosDone = false;
    async function repararSupervisorUidsHallazgosAdmin(hallazgosLista = []) {
        if (_uidRepairHallazgosDone || !Array.isArray(hallazgosLista) || !hallazgosLista.length) return 0;
        await ensureInit();
        const user = await waitForAuthReady();
        if (!user) return 0;
        const esAdmin = await verificarEsAdmin(user).catch(() => false);
        if (!esAdmin) return 0;
        _uidRepairHallazgosDone = true;

        try {
            const accSnap = await sdk.getDocs(sdk.query(sdk.collection(db, 'sup_accesos'), sdk.limit(200)));
            const normCmp = (v) => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase().replace(/\s+/g, ' ');
            const uidPorNombre = new Map();
            accSnap.forEach((d) => {
                const data = d.data() || {};
                const luid = String(data.linkedUid || '').trim();
                const nom = normCmp(data.nombre);
                if (nom && luid && !luid.startsWith('sup_') && data.estado !== 'Deshabilitado') {
                    uidPorNombre.set(nom, luid);
                }
            });
            if (!uidPorNombre.size) return 0;

            const candidatos = [];
            for (const h of hallazgosLista) {
                if (!h || h.eliminado === true || h.estado === 'Cerrado') continue;
                const hid = h.id || h.idHallazgo;
                if (!hid) continue;
                const targetUid = uidPorNombre.get(normCmp(h.supervisor));
                const currentUid = String(h.supervisorUid || '').trim();
                if (targetUid && currentUid !== targetUid) {
                    candidatos.push({ id: hid, supervisor: h.supervisor, targetUid });
                    if (candidatos.length >= 25) break;
                }
            }
            if (!candidatos.length) return 0;

            let reparados = 0;
            for (const item of candidatos) {
                try {
                    await sdk.updateDoc(sdk.doc(db, 'sup_hallazgos', item.id), {
                        supervisorUid: item.targetUid,
                        updatedAt: sdk.serverTimestamp()
                    });
                    await parchearCamposCache('sup_hallazgos', item.id, { supervisorUid: item.targetUid });
                    reparados++;
                } catch (ePatch) {
                    // Si las reglas no permiten editar supervisorUid, detener sin generar ruido
                    break;
                }
            }
            return reparados;
        } catch (err) {
            return 0;
        }
    }

    async function moverHallazgoAPapelera(hallazgoId, eliminadoPor = 'ADMINISTRADOR') {
        await ensureInit();
        const path = `sup_hallazgos/${hallazgoId}`;
        const now = new Date();
        const fechaElim = `${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}`;
        const horaElim = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
        try {
            let targetSup = '';
            const prevCached = await obtenerDocEnCacheLocal('sup_hallazgos', hallazgoId);
            if (prevCached && prevCached.supervisor) {
                targetSup = prevCached.supervisor;
            } else {
                const snapPrev = await sdk.getDoc(sdk.doc(db, 'sup_hallazgos', hallazgoId)).catch(() => null);
                if (snapPrev && snapPrev.exists()) targetSup = String(snapPrev.data()?.supervisor || '');
            }
            await sdk.updateDoc(sdk.doc(db, 'sup_hallazgos', hallazgoId), {
                eliminado: true,
                fechaEliminacion: fechaElim,
                horaEliminacion: horaElim,
                eliminadoPor: truncar(eliminadoPor, 100),
                updatedAt: sdk.serverTimestamp()
            });
            await parchearEliminarCache('sup_hallazgos', [hallazgoId]);
            if (targetSup) {
                await notificarCambiosSupervisor([{ supervisor: targetSup, col: 'sup_hallazgos', docId: hallazgoId, eliminado: true }]);
            }
            return { id: hallazgoId };
        } catch (err) {
            handleFirestoreError(err, OperationType.UPDATE, path);
        }
    }

    async function eliminarHallazgoAdmin(hallazgoId, eliminadoPor = 'ADMINISTRADOR') {
        return moverHallazgoAPapelera(hallazgoId, eliminadoPor);
    }

    async function moverHallazgosAPapeleraLote(hallazgoIds, eliminadoPor = 'ADMINISTRADOR') {
        await ensureInit();
        const ids = Array.from(new Set((hallazgoIds || []).map(x => String(x || '').trim()).filter(Boolean)));
        if (!ids.length) return { count: 0 };
        const path = 'sup_hallazgos';
        const now = new Date();
        const fechaElim = `${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}`;
        const horaElim = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
        const actor = truncar(eliminadoPor, 100);
        try {
            const cambiosNotif = [];
            for (const hid of ids) {
                const prev = await obtenerDocEnCacheLocal('sup_hallazgos', hid);
                if (prev && prev.supervisor) {
                    cambiosNotif.push({ supervisor: prev.supervisor, col: 'sup_hallazgos', docId: hid, eliminado: true });
                }
            }
            const CHUNK = 400;
            for (let i = 0; i < ids.length; i += CHUNK) {
                const batch = sdk.writeBatch(db);
                ids.slice(i, i + CHUNK).forEach(hid => {
                    batch.update(sdk.doc(db, 'sup_hallazgos', hid), {
                        eliminado: true,
                        fechaEliminacion: fechaElim,
                        horaEliminacion: horaElim,
                        eliminadoPor: actor,
                        updatedAt: sdk.serverTimestamp()
                    });
                });
                await batch.commit();
            }
            await parchearEliminarCache('sup_hallazgos', ids);
            if (cambiosNotif.length) await notificarCambiosSupervisor(cambiosNotif);
            return { count: ids.length };
        } catch (err) {
            handleFirestoreError(err, OperationType.UPDATE, path);
        }
    }

    async function obtenerPapeleraHallazgos() {
        await ensureInit();
        const path = 'sup_hallazgos';
        try {
            const q = sdk.query(sdk.collection(db, path), sdk.where('eliminado', '==', true), sdk.limit(500));
            const snap = await sdk.getDocs(q);
            const items = snap.docs.map(d => {
                const h = d.data() || {};
                return {
                    id: d.id,
                    idHallazgo: h.idHallazgo || d.id,
                    reporteId: h.reporteId || '',
                    proyecto: h.proyecto || '',
                    ubicacion: h.ubicacion || '',
                    subUbicacion: h.subUbicacion || '',
                    area: h.area || '',
                    hallazgo: h.hallazgo || '',
                    observacion: h.observacion || '',
                    prioridad: h.prioridad || 'Media',
                    estado: h.estado || 'Abierto',
                    supervisor: h.supervisor || '',
                    fechaCreacion: h.fechaCreacion || '',
                    fechaLimite: h.fechaLimite || '',
                    fotoAntesUrl: h.fotoAntesUrl || '',
                    fotoDespuesUrl: h.fotoDespuesUrl || '',
                    fechaEliminacion: h.fechaEliminacion || '',
                    horaEliminacion: h.horaEliminacion || '',
                    eliminadoPor: h.eliminadoPor || ''
                };
            });
            items.sort((a, b) => compararFechaHoraDesc(
                a.fechaEliminacion || a.fechaCreacion, a.horaEliminacion,
                b.fechaEliminacion || b.fechaCreacion, b.horaEliminacion,
                0, 0, a.idHallazgo || a.id, b.idHallazgo || b.id
            ));
            return items;
        } catch (err) {
            handleFirestoreError(err, OperationType.LIST, path);
        }
    }

    async function restaurarHallazgoDePapelera(hallazgoId) {
        await ensureInit();
        const path = `sup_hallazgos/${hallazgoId}`;
        try {
            const snapPrev = await sdk.getDoc(sdk.doc(db, 'sup_hallazgos', hallazgoId)).catch(() => null);
            const targetSup = snapPrev && snapPrev.exists() ? String(snapPrev.data()?.supervisor || '') : '';
            await sdk.updateDoc(sdk.doc(db, 'sup_hallazgos', hallazgoId), {
                eliminado: false,
                fechaEliminacion: '',
                horaEliminacion: '',
                eliminadoPor: '',
                updatedAt: sdk.serverTimestamp()
            });
            await marcarDeltaPendiente('sup_hallazgos');
            if (targetSup) {
                await notificarCambiosSupervisor([{ supervisor: targetSup, col: 'sup_hallazgos', docId: hallazgoId, eliminado: false }]);
            }
            return { id: hallazgoId };
        } catch (err) {
            handleFirestoreError(err, OperationType.UPDATE, path);
        }
    }

    async function restaurarHallazgosDePapeleraLote(hallazgoIds) {
        await ensureInit();
        const ids = Array.from(new Set((hallazgoIds || []).map(x => String(x || '').trim()).filter(Boolean)));
        if (!ids.length) return { count: 0 };
        const path = 'sup_hallazgos';
        try {
            const cambiosNotif = [];
            if (ids.length <= 50) {
                const snaps = await Promise.all(ids.map(hid => sdk.getDoc(sdk.doc(db, 'sup_hallazgos', hid)).catch(() => null)));
                snaps.forEach((s, idx) => {
                    if (s && s.exists() && s.data()?.supervisor) {
                        cambiosNotif.push({ supervisor: s.data().supervisor, col: 'sup_hallazgos', docId: ids[idx], eliminado: false });
                    }
                });
            }
            const CHUNK = 400;
            for (let i = 0; i < ids.length; i += CHUNK) {
                const batch = sdk.writeBatch(db);
                ids.slice(i, i + CHUNK).forEach(hid => {
                    batch.update(sdk.doc(db, 'sup_hallazgos', hid), {
                        eliminado: false,
                        fechaEliminacion: '',
                        horaEliminacion: '',
                        eliminadoPor: '',
                        updatedAt: sdk.serverTimestamp()
                    });
                });
                await batch.commit();
            }
            await marcarDeltaPendiente('sup_hallazgos');
            if (cambiosNotif.length) await notificarCambiosSupervisor(cambiosNotif);
            return { count: ids.length };
        } catch (err) {
            handleFirestoreError(err, OperationType.UPDATE, path);
        }
    }

    async function eliminarHallazgoDefinitivo(hallazgoId) {
        await ensureInit();
        const path = `sup_hallazgos/${hallazgoId}`;
        try {
            await sdk.deleteDoc(sdk.doc(db, 'sup_hallazgos', hallazgoId));
            await parchearEliminarCache('sup_hallazgos', [hallazgoId]);
            return { id: hallazgoId };
        } catch (err) {
            handleFirestoreError(err, OperationType.DELETE, path);
        }
    }

    async function eliminarHallazgosDefinitivoLote(hallazgoIds) {
        await ensureInit();
        const ids = Array.from(new Set((hallazgoIds || []).map(x => String(x || '').trim()).filter(Boolean)));
        if (!ids.length) return { count: 0 };
        const path = 'sup_hallazgos';
        try {
            const CHUNK = 400;
            for (let i = 0; i < ids.length; i += CHUNK) {
                const batch = sdk.writeBatch(db);
                ids.slice(i, i + CHUNK).forEach(hid => {
                    batch.delete(sdk.doc(db, 'sup_hallazgos', hid));
                });
                await batch.commit();
            }
            await parchearEliminarCache('sup_hallazgos', ids);
            return { count: ids.length };
        } catch (err) {
            handleFirestoreError(err, OperationType.DELETE, path);
        }
    }

    function extraerMetaReporteSheets_(docData, docId) {
        const d = docData || {};
        const fechaIso = normalizarFechaIsoSortable(d.fechaIso, d.fecha);
        let anio = Number(d.anio) || 0;
        let mes = Number(d.mes) || 0;
        if ((!anio || !mes) && fechaIso) {
            const ps = fechaIso.split('-');
            if (!anio) anio = parseInt(ps[0], 10) || 0;
            if (!mes) mes = parseInt(ps[1], 10) || 0;
        }
        return {
            id: String(docId || d.id || ''),
            reporteId: String(d.reporteId || docId || d.id || ''),
            proyecto: String(d.proyecto || ''),
            ubicacion: String(d.ubicacion || ''),
            subUbicacion: String(d.subUbicacion || ''),
            fecha: String(d.fecha || ''),
            fechaIso: fechaIso,
            hora: String(d.hora || ''),
            mes: mes,
            anio: anio,
            supervisor: String(d.supervisor || ''),
            url: String(d.url || '')
        };
    }

    async function sincronizarCambioReporteEnSheets_(action, payload = {}) {
        try {
            const endpoint = window.PIBRISA_ENDPOINTS && window.PIBRISA_ENDPOINTS.SUPERVISION_DATOS;
            if (!endpoint) return { ok: false, synced: false, error: 'Endpoint de servidor no configurado' };
            const user = auth && auth.currentUser ? auth.currentUser : await waitForAuthReady();
            if (!user) return { ok: false, synced: false, error: 'Sin sesión activa' };
            const firebaseIdToken = await user.getIdToken();
            const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
            const timer = ctrl ? setTimeout(() => { try { ctrl.abort(); } catch (_) {} }, 25000) : null;
            try {
                const resp = await fetch(endpoint, {
                    method: 'POST',
                    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                    body: JSON.stringify({ action, firebaseIdToken, ...payload }),
                    redirect: 'follow',
                    signal: ctrl ? ctrl.signal : undefined
                });
                if (timer) clearTimeout(timer);
                const text = await resp.text();
                let data = null;
                try { data = JSON.parse(text); } catch (_) { data = { raw: text }; }
                const ok = Boolean(resp.ok && data && (data.status === 'success' || data.ok === true));
                return { ok, synced: ok, data, error: ok ? '' : (data?.message || data?.error || ('HTTP ' + resp.status)) };
            } catch (err) {
                if (timer) clearTimeout(timer);
                return { ok: false, synced: false, error: err && err.message ? err.message : String(err) };
            }
        } catch (err) {
            return { ok: false, synced: false, error: err && err.message ? err.message : String(err) };
        }
    }

    async function obtenerDocReporteParaSheets_(reporteId) {
        const cached = await obtenerDocEnCacheLocal('sup_reportes', reporteId).catch(() => null);
        if (cached && (cached.proyecto || cached.fecha || cached.url)) {
            return cached;
        }
        const snap = await sdk.getDoc(sdk.doc(db, 'sup_reportes', reporteId)).catch(() => null);
        return (snap && snap.exists()) ? snap.data() : (cached || null);
    }

    async function actualizarDestinoReporteAdmin(reporteId, { proyecto, ubicacion = '', subUbicacion = '' } = {}) {
        await ensureInit();
        const rid = String(reporteId || '').trim();
        if (!rid) throw new Error('ID de reporte inválido.');
        const proyNuevo = truncar(String(proyecto || '').trim(), 120);
        const ubNueva = truncar(String(ubicacion || '').trim(), 150);
        const subNueva = truncar(String(subUbicacion || '').trim(), 150);
        if (!proyNuevo) throw new Error('Debes indicar el proyecto del reporte.');

        const path = `sup_reportes/${rid}`;
        try {
            const snapPrev = await sdk.getDoc(sdk.doc(db, 'sup_reportes', rid));
            if (!snapPrev.exists()) throw new Error('No se encontró el reporte en la base de datos.');
            const prevData = snapPrev.data() || {};
            const metaPrev = extraerMetaReporteSheets_(prevData, rid);

            await sdk.updateDoc(sdk.doc(db, 'sup_reportes', rid), {
                proyecto: proyNuevo,
                ubicacion: ubNueva,
                subUbicacion: subNueva,
                updatedAt: sdk.serverTimestamp()
            });

            await parchearCamposCache('sup_reportes', rid, {
                proyecto: proyNuevo,
                ubicacion: ubNueva,
                subUbicacion: subNueva,
                updatedAtMs: Date.now()
            });

            // Propagar cambio a los hallazgos vinculados a este reporte
            const clavesRep = Array.from(new Set([rid, String(prevData.reporteId || '').trim()].filter(Boolean)));
            const hallazgosEncontrados = new Map();
            for (const clave of clavesRep) {
                const qH = sdk.query(sdk.collection(db, 'sup_hallazgos'), sdk.where('reporteId', '==', clave), sdk.limit(200));
                const hSnap = await sdk.getDocs(qH).catch(() => null);
                if (hSnap) {
                    hSnap.docs.forEach(hd => hallazgosEncontrados.set(hd.id, hd.data() || {}));
                }
            }

            let hallazgosActualizados = 0;
            const notifEntradas = [];
            if (metaPrev.supervisor) {
                notifEntradas.push({ supervisor: metaPrev.supervisor, col: 'sup_reportes', docId: rid, eliminado: false });
            }

            for (const [hid, hData] of hallazgosEncontrados.entries()) {
                try {
                    const patchH = {
                        proyecto: proyNuevo,
                        ubicacion: ubNueva,
                        subUbicacion: subNueva,
                        updatedAt: sdk.serverTimestamp()
                    };
                    await sdk.updateDoc(sdk.doc(db, 'sup_hallazgos', hid), patchH);
                    await parchearCamposCache('sup_hallazgos', hid, {
                        proyecto: proyNuevo,
                        ubicacion: ubNueva,
                        subUbicacion: subNueva,
                        updatedAtMs: Date.now()
                    });
                    hallazgosActualizados++;
                    if (hData.supervisor) {
                        notifEntradas.push({ supervisor: hData.supervisor, col: 'sup_hallazgos', docId: hid, eliminado: false });
                    }
                } catch (hErr) {
                    console.warn('No se pudo actualizar hallazgo vinculado', hid, hErr);
                }
            }

            if (notifEntradas.length) {
                await notificarCambiosSupervisor(notifEntradas);
            }

            const sheetsSync = await sincronizarCambioReporteEnSheets_('editarReporteSheets', {
                reporteId: metaPrev.reporteId,
                docId: rid,
                proyectoAnterior: metaPrev.proyecto,
                proyectoNuevo: proyNuevo,
                ubicacionAnterior: metaPrev.ubicacion,
                ubicacionNueva: ubNueva,
                subUbicacionAnterior: metaPrev.subUbicacion,
                subUbicacionNueva: subNueva,
                fecha: metaPrev.fecha,
                fechaIso: metaPrev.fechaIso,
                hora: metaPrev.hora,
                mes: metaPrev.mes,
                anio: metaPrev.anio,
                supervisor: metaPrev.supervisor,
                url: metaPrev.url
            });

            return {
                id: rid,
                reporteId: metaPrev.reporteId,
                proyecto: proyNuevo,
                ubicacion: ubNueva,
                subUbicacion: subNueva,
                hallazgosActualizados,
                sheetsSync
            };
        } catch (err) {
            handleFirestoreError(err, OperationType.UPDATE, path);
        }
    }

    async function moverReporteAPapelera(reporteId, eliminadoPor = 'ADMINISTRADOR') {
        await ensureInit();
        const path = `sup_reportes/${reporteId}`;
        const now = new Date();
        const fechaElim = `${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}`;
        const horaElim = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
        try {
            const prevData = await obtenerDocReporteParaSheets_(reporteId);
            const metaPrev = extraerMetaReporteSheets_(prevData, reporteId);
            const targetSup = metaPrev.supervisor || '';

            await sdk.updateDoc(sdk.doc(db, 'sup_reportes', reporteId), {
                eliminado: true,
                fechaEliminacion: fechaElim,
                horaEliminacion: horaElim,
                eliminadoPor: truncar(eliminadoPor, 100),
                updatedAt: sdk.serverTimestamp()
            });
            await parchearEliminarCache('sup_reportes', [reporteId]);
            if (targetSup) {
                await notificarCambiosSupervisor([{ supervisor: targetSup, col: 'sup_reportes', docId: reporteId, eliminado: true }]);
            }
            const sheetsSync = await sincronizarCambioReporteEnSheets_('moverReportePapeleraSheets', {
                ...metaPrev,
                eliminadoPor: truncar(eliminadoPor, 100),
                fechaEliminacion: fechaElim,
                horaEliminacion: horaElim
            });
            return { id: reporteId, sheetsSync };
        } catch (err) {
            handleFirestoreError(err, OperationType.UPDATE, path);
        }
    }

    async function obtenerPapeleraGeneral() {
        await ensureInit();
        const path = 'sup_reportes';
        try {
            const q = sdk.query(sdk.collection(db, path), sdk.where('eliminado', '==', true), sdk.limit(500));
            const snap = await sdk.getDocs(q);
            const items = snap.docs.map(d => {
                const r = d.data();
                return {
                    id: d.id,
                    reporteId: r.reporteId || d.id,
                    proyecto: r.proyecto || '',
                    fechaReporte: r.fecha || '',
                    horaReporte: r.hora || '',
                    supervisor: r.supervisor || '',
                    ubicacion: r.ubicacion || '',
                    subUbicacion: r.subUbicacion || '',
                    url: r.url || '',
                    fechaEliminacion: r.fechaEliminacion || '',
                    horaEliminacion: r.horaEliminacion || '',
                    eliminadoPor: r.eliminadoPor || ''
                };
            });
            items.sort((a, b) => compararFechaHoraDesc(
                a.fechaEliminacion || a.fechaReporte, a.horaEliminacion || a.horaReporte,
                b.fechaEliminacion || b.fechaReporte, b.horaEliminacion || b.horaReporte,
                0, 0, a.id, b.id
            ));
            return items;
        } catch (err) {
            handleFirestoreError(err, OperationType.LIST, path);
        }
    }

    async function restaurarReporteDePapelera(reporteId) {
        await ensureInit();
        const path = `sup_reportes/${reporteId}`;
        try {
            const snapPrev = await sdk.getDoc(sdk.doc(db, 'sup_reportes', reporteId)).catch(() => null);
            const prevData = snapPrev && snapPrev.exists() ? (snapPrev.data() || {}) : null;
            const metaPrev = extraerMetaReporteSheets_(prevData, reporteId);
            const targetSup = metaPrev.supervisor || '';
            await sdk.updateDoc(sdk.doc(db, 'sup_reportes', reporteId), {
                eliminado: false,
                fechaEliminacion: '',
                horaEliminacion: '',
                eliminadoPor: '',
                updatedAt: sdk.serverTimestamp()
            });
            await marcarDeltaPendiente('sup_reportes');
            if (targetSup) {
                await notificarCambiosSupervisor([{ supervisor: targetSup, col: 'sup_reportes', docId: reporteId, eliminado: false }]);
            }
            const sheetsSync = await sincronizarCambioReporteEnSheets_('restaurarReportePapeleraSheets', metaPrev);
            return { id: reporteId, sheetsSync };
        } catch (err) {
            handleFirestoreError(err, OperationType.UPDATE, path);
        }
    }

    async function eliminarReporteDefinitivo(reporteId) {
        await ensureInit();
        const path = `sup_reportes/${reporteId}`;
        try {
            const prevData = await obtenerDocReporteParaSheets_(reporteId);
            const metaPrev = extraerMetaReporteSheets_(prevData, reporteId);
            await sdk.deleteDoc(sdk.doc(db, 'sup_reportes', reporteId));
            await parchearEliminarCache('sup_reportes', [reporteId]);
            const sheetsSync = await sincronizarCambioReporteEnSheets_('eliminarReporteDefinitivoSheets', metaPrev);
            return { id: reporteId, sheetsSync };
        } catch (err) {
            handleFirestoreError(err, OperationType.DELETE, path);
        }
    }

    async function moverReportesAPapeleraLote(reporteIds, eliminadoPor = 'ADMINISTRADOR') {
        await ensureInit();
        const ids = Array.from(new Set((reporteIds || []).map(x => String(x || '').trim()).filter(Boolean)));
        if (!ids.length) return { count: 0 };
        const path = 'sup_reportes';
        const now = new Date();
        const fechaElim = `${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}`;
        const horaElim = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
        const actor = truncar(eliminadoPor, 100);
        try {
            const cambiosNotif = [];
            const metasSheets = [];
            for (const rid of ids) {
                const prev = await obtenerDocReporteParaSheets_(rid);
                const meta = extraerMetaReporteSheets_(prev, rid);
                metasSheets.push(meta);
                if (meta.supervisor) {
                    cambiosNotif.push({ supervisor: meta.supervisor, col: 'sup_reportes', docId: rid, eliminado: true });
                }
            }
            const CHUNK = 400;
            for (let i = 0; i < ids.length; i += CHUNK) {
                const batch = sdk.writeBatch(db);
                ids.slice(i, i + CHUNK).forEach(rid => {
                    batch.update(sdk.doc(db, 'sup_reportes', rid), {
                        eliminado: true,
                        fechaEliminacion: fechaElim,
                        horaEliminacion: horaElim,
                        eliminadoPor: actor,
                        updatedAt: sdk.serverTimestamp()
                    });
                });
                await batch.commit();
            }
            await parchearEliminarCache('sup_reportes', ids);
            if (cambiosNotif.length) await notificarCambiosSupervisor(cambiosNotif);
            const sheetsSync = await sincronizarCambioReporteEnSheets_('moverReportePapeleraSheets', {
                items: metasSheets,
                eliminadoPor: actor,
                fechaEliminacion: fechaElim,
                horaEliminacion: horaElim
            });
            return { count: ids.length, sheetsSync };
        } catch (err) {
            handleFirestoreError(err, OperationType.UPDATE, path);
        }
    }

    async function restaurarReportesDePapeleraLote(reporteIds) {
        await ensureInit();
        const ids = Array.from(new Set((reporteIds || []).map(x => String(x || '').trim()).filter(Boolean)));
        if (!ids.length) return { count: 0 };
        const path = 'sup_reportes';
        try {
            const cambiosNotif = [];
            const metasSheets = [];
            for (let i = 0; i < ids.length; i += 30) {
                const slice = ids.slice(i, i + 30);
                const snaps = await Promise.all(slice.map(rid => sdk.getDoc(sdk.doc(db, 'sup_reportes', rid)).catch(() => null)));
                snaps.forEach((s, idx) => {
                    const rid = slice[idx];
                    const data = s && s.exists() ? (s.data() || {}) : null;
                    const meta = extraerMetaReporteSheets_(data, rid);
                    metasSheets.push(meta);
                    if (meta.supervisor) {
                        cambiosNotif.push({ supervisor: meta.supervisor, col: 'sup_reportes', docId: rid, eliminado: false });
                    }
                });
            }
            const CHUNK = 400;
            for (let i = 0; i < ids.length; i += CHUNK) {
                const batch = sdk.writeBatch(db);
                ids.slice(i, i + CHUNK).forEach(rid => {
                    batch.update(sdk.doc(db, 'sup_reportes', rid), {
                        eliminado: false,
                        fechaEliminacion: '',
                        horaEliminacion: '',
                        eliminadoPor: '',
                        updatedAt: sdk.serverTimestamp()
                    });
                });
                await batch.commit();
            }
            await marcarDeltaPendiente('sup_reportes');
            if (cambiosNotif.length) await notificarCambiosSupervisor(cambiosNotif);
            const sheetsSync = await sincronizarCambioReporteEnSheets_('restaurarReportePapeleraSheets', {
                items: metasSheets
            });
            return { count: ids.length, sheetsSync };
        } catch (err) {
            handleFirestoreError(err, OperationType.UPDATE, path);
        }
    }

    async function eliminarReportesDefinitivoLote(reporteIds) {
        await ensureInit();
        const ids = Array.from(new Set((reporteIds || []).map(x => String(x || '').trim()).filter(Boolean)));
        if (!ids.length) return { count: 0 };
        const path = 'sup_reportes';
        try {
            const metasSheets = [];
            for (let i = 0; i < ids.length; i += 30) {
                const slice = ids.slice(i, i + 30);
                const docs = await Promise.all(slice.map(rid => obtenerDocReporteParaSheets_(rid).catch(() => null)));
                docs.forEach((data, idx) => {
                    metasSheets.push(extraerMetaReporteSheets_(data, slice[idx]));
                });
            }
            const CHUNK = 400;
            for (let i = 0; i < ids.length; i += CHUNK) {
                const batch = sdk.writeBatch(db);
                ids.slice(i, i + CHUNK).forEach(rid => {
                    batch.delete(sdk.doc(db, 'sup_reportes', rid));
                });
                await batch.commit();
            }
            await parchearEliminarCache('sup_reportes', ids);
            const sheetsSync = await sincronizarCambioReporteEnSheets_('eliminarReporteDefinitivoSheets', {
                items: metasSheets
            });
            return { count: ids.length, sheetsSync };
        } catch (err) {
            handleFirestoreError(err, OperationType.DELETE, path);
        }
    }

    function obtenerFechaHoyIsoLocal() {
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }

    async function obtenerResumenMenuRapido(sesion = {}, { forzarRed = false } = {}) {
        const user = await waitForAuthReady();
        if (!user || !sesion) {
            return { programaciones: [], hallazgos: [] };
        }
        const hoy = new Date();
        const sesionNorm = {
            role: sesion.role || 'supervisor',
            uid: sesion.uid || user.uid,
            supervisor: truncar(sesion.supervisor || user.displayName || '', 100)
        };
        try {
            // Reutiliza la misma caché persistente IndexedDB + Delta Sync que Agenda y Hallazgos (0 lecturas duplicadas)
            const [programaciones, hallazgos] = await Promise.all([
                consultarProgramacionesMes(hoy.getFullYear(), hoy.getMonth() + 1, sesionNorm, { forzarRed }),
                consultarHallazgos(sesionNorm, { incluirCerrados: true, forzarRed })
            ]);
            return {
                programaciones: Array.isArray(programaciones) ? programaciones : [],
                hallazgos: Array.isArray(hallazgos) ? hallazgos : []
            };
        } catch (err) {
            console.warn('No se pudo cargar resumen rápido del menú:', err);
            return { programaciones: [], hallazgos: [] };
        }
    }

    async function suscribirResumenMenuRapido(sesion, onUpdate, onError) {
        const user = await waitForAuthReady();
        if (!user || !sesion) return () => {};
        const anioActual = new Date().getFullYear();
        const hoyIso = obtenerFechaHoyIsoLocal();
        let progsActuales = [];
        let halsActuales = [];
        let progListo = false;
        let halListo = false;
        let activo = true;

        const emitir = () => {
            if (!activo) return;
            if (!progListo && !halListo) return;
            if (typeof onUpdate === 'function') {
                onUpdate({
                    programaciones: progsActuales,
                    hallazgos: halsActuales,
                    completo: progListo && halListo
                });
            }
        };

        if (sesion.role === 'admin') {
            const qProgHoy = sdk.query(sdk.collection(db, 'sup_programaciones'), sdk.where('fechaProgramada', '==', hoyIso), sdk.limit(500));
            const qHalActivos = sdk.query(sdk.collection(db, 'sup_hallazgos'), sdk.where('estado', 'in', ['Abierto', 'En Proceso']), sdk.limit(1000));

            const unsubProg = sdk.onSnapshot(qProgHoy, (snap) => {
                progsActuales = snap.docs.map(d => mapDocProgramacion(d, anioActual)).filter(p => p.eliminado !== true);
                progListo = true;
                emitir();
            }, (err) => {
                progListo = true;
                if (typeof onError === 'function') onError(err);
            });

            const unsubHal = sdk.onSnapshot(qHalActivos, (snap) => {
                halsActuales = snap.docs.map(mapDocHallazgo).filter(h => h.eliminado !== true);
                halListo = true;
                emitir();
            }, (err) => {
                halListo = true;
                if (typeof onError === 'function') onError(err);
            });

            return () => {
                activo = false;
                try { unsubProg(); } catch (e) {}
                try { unsubHal(); } catch (e) {}
            };
        }

        const unsubProg = await suscribirProgramaciones(
            anioActual,
            sesion,
            (lista) => {
                progsActuales = Array.isArray(lista) ? lista : [];
                progListo = true;
                emitir();
            },
            (err) => {
                progListo = true;
                if (typeof onError === 'function') onError(err);
            }
        );

        const unsubHal = await suscribirHallazgos(
            sesion,
            (lista) => {
                halsActuales = Array.isArray(lista) ? lista : [];
                halListo = true;
                emitir();
            },
            (err) => {
                halListo = true;
                if (typeof onError === 'function') onError(err);
            }
        );

        return () => {
            activo = false;
            try { unsubProg(); } catch (e) {}
            try { unsubHal(); } catch (e) {}
        };
    }

    function obtenerNombresAdministradores() {
        return [...ADMIN_SUPERVISOR_NAMES];
    }

    // =========================================================================
    // IMPORTACIÓN HISTÓRICA DESDE GOOGLE SHEETS (SOLO ADMINISTRADOR)
    // =========================================================================

    async function importarHistoricoDesdeSheets({
        mes,
        anio,
        repararFaltantes = true,
        importarNuevos = true,
        onProgress
    }) {
        await ensureInit();
        const url = window.PIBRISA_ENDPOINTS && window.PIBRISA_ENDPOINTS.SUPERVISION_DATOS;
        if (!url) throw new Error('Endpoint de Apps Script no configurado.');

        const user = await waitForAuthReady();
        const emailActual = String((user && user.email) || '').trim().toLowerCase();
        const SUPER_ADMIN_EMAILS_SHEETS = ['jromero@grupomacdel.com', 'jeancarlozelaya@gmail.com'];
        if (!user || !SUPER_ADMIN_EMAILS_SHEETS.includes(emailActual)) {
            throw new Error('Esta función está reservada exclusivamente para la cuenta principal.');
        }

        const notify = (msg) => { if (typeof onProgress === 'function') onProgress(msg); };
        notify('Validando sesión de administrador...');
        const firebaseIdToken = await user.getIdToken(true);

        const anioNum = parseInt(anio, 10) || new Date().getFullYear();
        const mesesAImportar = (String(mes).toUpperCase() === 'TODOS')
            ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]
            : [parseInt(mes, 10) || (new Date().getMonth() + 1)];

        // Resolver mapa de UIDs de supervisores ya registrados en Firestore
        const roster = await listarSupervisoresAdmin();
        const uidPorSup = {};
        roster.forEach(r => { if (r.nombre && r.linkedUid) uidPorSup[r.nombre.toLowerCase()] = r.linkedUid; });
        const resolveUid = (nombre) => uidPorSup[String(nombre || '').trim().toLowerCase()] || slugId(nombre || 'supervisor', 'sup');
        const ensureMin2 = (val, fallback, maxLen) => {
            const s = truncar(val || '', maxLen);
            return s.length >= 2 ? s : fallback;
        };
        const normKey = (v) => String(v || '')
            .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
            .trim().toLowerCase().replace(/\s+/g, ' ');
        const esUrlHttp = (v) => /^https?:\/\//i.test(String(v || '').trim());
        const normHoraMin = (h) => {
            const m = String(h || '').trim().match(/^(\d{1,2}):(\d{2})/);
            return m ? `${m[1].padStart(2, '0')}:${m[2]}` : '';
        };
        const extraerDriveIdCorto = (urlStr) => {
            const s = String(urlStr || '');
            const m = s.match(/\/d\/([a-zA-Z0-9_-]{8,})/) || s.match(/[?&]id=([a-zA-Z0-9_-]{8,})/);
            return m ? m[1].slice(0, 18) : '';
        };

        const sheetsReportes = [];
        const sheetsHallazgos = [];
        const sheetsProgramaciones = [];
        const hallazgosVistosPorId = new Map();
        const repIdsVistos = new Set();
        let totalReportes = 0;
        let totalHallazgos = 0;
        let totalProgramaciones = 0;
        let hallazgosYaRecolectados = false;

        for (let mIdx = 0; mIdx < mesesAImportar.length; mIdx++) {
            const mNum = mesesAImportar[mIdx];
            notify(`Leyendo Google Sheets (${mIdx + 1}/${mesesAImportar.length}) — Mes ${String(mNum).padStart(2, '0')}/${anioNum}...`);

            const peticiones = [
                fetch(url, {
                    method: 'POST',
                    body: JSON.stringify({
                        action: 'obtenerDatosPorSesion',
                        mes: String(mNum).padStart(2, '0'),
                        anio: String(anioNum),
                        firebaseIdToken
                    })
                }).then(r => r.json())
            ];
            if (importarNuevos) {
                peticiones.push(
                    fetch(url, {
                        method: 'POST',
                        body: JSON.stringify({
                            action: 'obtenerAgendaSupervisor',
                            mes: mNum,
                            anio: anioNum,
                            firebaseIdToken
                        })
                    }).then(r => r.json())
                );
            }
            const [datosResp, agendaResp] = await Promise.all(peticiones);
            if (datosResp && datosResp.status === 'error') {
                throw new Error(datosResp.message || 'No se pudo leer los datos desde Google Sheets.');
            }

            const reportes = (datosResp.status === 'success' && Array.isArray(datosResp.data?.listaReportes)) ? datosResp.data.listaReportes : [];
            const hallazgos = (!hallazgosYaRecolectados && datosResp.status === 'success' && Array.isArray(datosResp.data?.hallazgosLista))
                ? datosResp.data.hallazgosLista
                : [];
            if (hallazgos.length > 0) hallazgosYaRecolectados = true;
            const agenda = (agendaResp && agendaResp.status === 'success' && Array.isArray(agendaResp.data?.programacion)) ? agendaResp.data.programacion : [];

            totalReportes += reportes.length;
            totalHallazgos += hallazgos.length;
            totalProgramaciones += agenda.length;

            // Normalizar Reportes desde Sheets
            reportes.forEach((r, idx) => {
                let fechaIso = '';
                const rawIso = String(r.fechaIso || '').trim();
                if (/^\d{4}-\d{2}-\d{2}$/.test(rawIso)) {
                    fechaIso = rawIso;
                } else {
                    const dm = String(r.fecha || '').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
                    if (dm) {
                        const y = Math.min(2100, Math.max(2020, parseInt(dm[3], 10) || anioNum));
                        const mo = Math.min(12, Math.max(1, parseInt(dm[2], 10) || mNum));
                        const d = Math.min(31, Math.max(1, parseInt(dm[1], 10) || 1));
                        fechaIso = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
                    } else {
                        const d = Math.min(28, Math.max(1, parseInt(r.dia, 10) || 1));
                        fechaIso = `${anioNum}-${String(mNum).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
                    }
                }
                const p = fechaIso.split('-');
                const anioSafe = Math.min(2100, Math.max(2020, parseInt(p[0], 10) || anioNum));
                const mesSafe = Math.min(12, Math.max(1, parseInt(p[1], 10) || mNum));
                const diaSafe = Math.min(31, Math.max(1, parseInt(p[2], 10) || 1));
                fechaIso = `${anioSafe}-${String(mesSafe).padStart(2, '0')}-${String(diaSafe).padStart(2, '0')}`;

                const supNombre = ensureMin2(r.supervisor, 'Sin asignar', 100);
                const proyNombre = ensureMin2(r.proyecto, 'Proyecto', 120);
                const rawRepId = truncar(r.reporteId || '', 120).replace(/[^a-zA-Z0-9_-]/g, '_');
                let repId = rawRepId || truncar(
                    slugId(`${proyNombre}_${fechaIso}_${supNombre}_${mNum}_${idx}`, 'imp'),
                    120
                ).replace(/[^a-zA-Z0-9_-]/g, '_');
                if (!repId) repId = `imp_${anioSafe}_${mNum}_${idx}`;

                if (repIdsVistos.has(repId)) {
                    const driveTag = extraerDriveIdCorto(r.url);
                    const sufijo = driveTag ? `_${driveTag}` : `_m${mNum}_i${idx}`;
                    repId = `${repId.slice(0, Math.max(10, 120 - sufijo.length))}${sufijo}`.replace(/[^a-zA-Z0-9_-]/g, '_');
                    let extra = 2;
                    while (repIdsVistos.has(repId)) {
                        const tag = `_${extra++}`;
                        repId = `${repId.slice(0, 120 - tag.length)}${tag}`;
                    }
                }
                repIdsVistos.add(repId);

                const fechaDisplayRaw = truncar(r.fecha || `${String(diaSafe).padStart(2, '0')}/${String(mesSafe).padStart(2, '0')}/${anioSafe}`, 20);
                const fechaDisplay = fechaDisplayRaw.length >= 8
                    ? fechaDisplayRaw
                    : `${String(diaSafe).padStart(2, '0')}/${String(mesSafe).padStart(2, '0')}/${anioSafe}`;

                sheetsReportes.push({
                    col: 'sup_reportes',
                    id: repId,
                    rawReporteId: rawRepId,
                    data: {
                        reporteId: repId,
                        supervisorUid: resolveUid(supNombre),
                        supervisor: supNombre,
                        proyecto: proyNombre,
                        ubicacion: truncar(r.ubicacion || '', 160),
                        subUbicacion: truncar(r.subUbicacion || '', 160),
                        fecha: fechaDisplay,
                        fechaIso: fechaIso,
                        hora: truncar(r.hora || '', 20),
                        dia: diaSafe,
                        mes: mesSafe,
                        anio: anioSafe,
                        puntaje: r.puntaje !== null && r.puntaje !== undefined && r.puntaje !== '' && !isNaN(Number(r.puntaje)) ? Number(r.puntaje) : null,
                        hallazgos: Math.min(500, Math.max(0, parseInt(r.hallazgos, 10) || 0)),
                        url: truncar(r.url || '', 500),
                        seleccionMultiple: truncar(r.seleccionMultiple || '', 300),
                        programacionId: '',
                        eliminado: false,
                        fechaEliminacion: '',
                        horaEliminacion: '',
                        eliminadoPor: '',
                        createdAt: sdk.serverTimestamp(),
                        updatedAt: sdk.serverTimestamp()
                    }
                });
            });

            // Normalizar Hallazgos desde Sheets
            hallazgos.forEach((h, idx) => {
                const proyNombre = ensureMin2(h.proyecto, 'Proyecto', 120);
                const supNombre = ensureMin2(h.supervisor, 'Sin asignar', 100);
                const rawHid = truncar(h.idHallazgo || `HAL-IMP-${idx + 1}`, 48).replace(/[^a-zA-Z0-9_-]/g, '-');
                let hid = rawHid;
                if (hallazgosVistosPorId.has(hid) && hallazgosVistosPorId.get(hid) !== proyNombre) {
                    const pSlug = proyNombre.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '').slice(0, 10) || 'p';
                    hid = truncar(`${rawHid}-${pSlug}`, 64);
                }
                hallazgosVistosPorId.set(hid, proyNombre);
                const dm = String(h.fechaCreacion || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
                const fIso = dm ? `${dm[3]}-${dm[2].padStart(2, '0')}-${dm[1].padStart(2, '0')}` : String(h.fechaCreacionIso || h.fechaCreacion || '').slice(0, 10);
                sheetsHallazgos.push({
                    col: 'sup_hallazgos',
                    id: hid,
                    rawIdHallazgo: rawHid,
                    data: {
                        idHallazgo: hid,
                        reporteId: truncar(h.reporteId || '', 128),
                        supervisorUid: resolveUid(supNombre),
                        supervisor: supNombre,
                        proyecto: proyNombre,
                        ubicacion: truncar(h.ubicacion || '', 160),
                        subUbicacion: truncar(h.subUbicacion || '', 160),
                        area: truncar(h.area || 'General', 120) || 'General',
                        hallazgo: ensureMin2(h.hallazgo, 'Hallazgo registrado', 500),
                        observacion: truncar(h.observacion || '', 1000),
                        prioridad: ['Crítica', 'Media', 'Baja'].includes(h.prioridad) ? h.prioridad : 'Media',
                        estado: ['Abierto', 'En Proceso', 'Cerrado'].includes(h.estado) ? h.estado : 'Abierto',
                        responsable: truncar(h.responsable || '', 120),
                        fechaCreacion: truncar(h.fechaCreacion || '', 20),
                        fechaCreacionIso: truncar(fIso, 20),
                        hora: truncar(h.hora || '', 20),
                        fechaLimite: truncar(h.fechaLimite || '', 20),
                        fechaCierre: truncar(h.fechaCierre || '', 20),
                        horasResolucion: h.horasResolucion !== null && h.horasResolucion !== undefined && h.horasResolucion !== '' && !isNaN(Number(h.horasResolucion))
                            ? Math.max(0, Number(h.horasResolucion))
                            : null,
                        accionCorrectiva: truncar(h.accionCorrectiva || '', 1000),
                        cerradoPor: truncar(h.cerradoPor || '', 120),
                        fotoAntesUrl: truncar(h.fotoAntesUrl || h.fotoUrl || h.fotoAntes || '', 500),
                        fotoDespuesUrl: truncar(h.fotoDespuesUrl || h.fotoDespues || '', 500),
                        createdAt: sdk.serverTimestamp(),
                        updatedAt: sdk.serverTimestamp()
                    }
                });
            });

            // Normalizar Agenda / Programación desde Sheets
            agenda.forEach((a, idx) => {
                const fecha = truncar(a.fechaProgramada || `${anioNum}-${String(mNum).padStart(2, '0')}-01`, 10);
                if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return;
                const p = fecha.split('-');
                const supNombre = ensureMin2(a.colaborador || a.supervisor, 'Sin asignar', 100);
                const proyNombre = ensureMin2(a.proyecto, 'Proyecto', 120);
                const pid = truncar(a.id || `prg_imp_${anioNum}_${mNum}_${idx + 1}`, 128).replace(/[^a-zA-Z0-9_-]/g, '_');
                const estRaw = a.cancelada ? 'Cancelada' : (a.realizada ? 'Realizada' : (a.estado || 'Programada'));
                const est = ['Programada', 'Realizada', 'Cancelada'].includes(estRaw) ? estRaw : 'Programada';
                const horaIni = /^\d{2}:\d{2}$/.test(String(a.horaInicio || a.horaProgramada || ''))
                    ? String(a.horaInicio || a.horaProgramada)
                    : '08:00';
                const horaFin = /^\d{2}:\d{2}$/.test(String(a.horaFin || '')) ? String(a.horaFin) : '';
                const docData = {
                    supervisorUid: resolveUid(supNombre),
                    supervisor: supNombre,
                    proyecto: proyNombre,
                    ubicacion: truncar(a.ubicacion || '', 160),
                    subUbicacion: truncar(a.subUbicacion || '', 160),
                    fechaProgramada: fecha,
                    horaProgramada: horaIni,
                    mes: Math.min(12, Math.max(1, parseInt(p[1], 10) || mNum)),
                    anio: Math.min(2100, Math.max(2020, parseInt(p[0], 10) || anioNum)),
                    notas: truncar(a.notas || '', 500),
                    estado: est,
                    fechaRealizada: truncar(a.fechaRealizacion || a.fechaRealizada || '', 30),
                    motivoCancelacion: est === 'Cancelada' ? ensureMin2(a.motivoCancelacion, 'Cancelada (histórico)', 500) : '',
                    canceladoPor: truncar(a.canceladoPor || '', 100),
                    fechaCancelacion: truncar(a.fechaCancelacion || '', 30),
                    createdAt: sdk.serverTimestamp(),
                    updatedAt: sdk.serverTimestamp()
                };
                if (horaFin) docData.horaFin = horaFin;
                sheetsProgramaciones.push({ col: 'sup_programaciones', id: pid, data: docData });
            });
        }

        // 2. Cargar documentos existentes en Firebase para el año (evita duplicados y permite reparar faltantes)
        notify('Comparando con registros actuales en Firebase...');
        const [repSnap, halSnap] = await Promise.all([
            sdk.getDocs(sdk.query(sdk.collection(db, 'sup_reportes'), sdk.where('anio', '==', anioNum))),
            sdk.getDocs(sdk.collection(db, 'sup_hallazgos'))
        ]);

        const fbReportesList = [];
        const fbReportesById = new Map();
        repSnap.forEach(d => {
            const obj = { id: d.id, ...d.data() };
            fbReportesList.push(obj);
            fbReportesById.set(d.id, obj);
            if (obj.reporteId) fbReportesById.set(obj.reporteId, obj);
        });

        const fbHallazgosList = [];
        const fbHallazgosById = new Map();
        halSnap.forEach(d => {
            const obj = { id: d.id, ...d.data() };
            fbHallazgosList.push(obj);
            fbHallazgosById.set(d.id, obj);
            if (obj.idHallazgo) fbHallazgosById.set(obj.idHallazgo, obj);
        });

        const pendientesCrear = [];
        const patchesReportes = [];
        const patchesHallazgos = [];
        const cambiosNotif = [];
        let existentes = 0;
        let enPapelera = 0;
        let reportesReparados = 0;
        let hallazgosReparados = 0;
        let urlsRecuperadas = 0;
        let ubicacionesRecuperadas = 0;
        let fotosAntesRecuperadas = 0;

        // 3. Reconciliar Reportes (ID exacto o firma compuesta inteligente sin duplicar)
        const fbRepUsados = new Set();
        const encontrarReporteFirebase = (op) => {
            const d = op.data;
            if (op.rawReporteId && fbReportesById.has(op.rawReporteId)) {
                const exact = fbReportesById.get(op.rawReporteId);
                if (!fbRepUsados.has(exact.id)) return exact;
            }
            if (fbReportesById.has(op.id)) {
                const exact = fbReportesById.get(op.id);
                if (!fbRepUsados.has(exact.id)) return exact;
            }
            // Emparejar por URL de Drive si ya existe con otro ID
            const driveTag = extraerDriveIdCorto(d.url);
            if (driveTag) {
                const byDrive = fbReportesList.find(fb => !fbRepUsados.has(fb.id) && extraerDriveIdCorto(fb.url) === driveTag);
                if (byDrive) return byDrive;
            }
            // Emparejar por firma compuesta: fechaIso + proyecto + supervisor
            const fKey = d.fechaIso;
            const pKey = normKey(d.proyecto);
            const sKey = normKey(d.supervisor);
            const candidatos = fbReportesList.filter(fb =>
                !fbRepUsados.has(fb.id) &&
                String(fb.fechaIso || '').slice(0, 10) === fKey &&
                normKey(fb.proyecto) === pKey &&
                normKey(fb.supervisor) === sKey
            );
            if (candidatos.length === 0) return null;

            const hMinSheets = normHoraMin(d.hora);
            const uSheets = normKey(d.ubicacion);
            const subSheets = normKey(d.subUbicacion);

            let mejor = null;
            let mejorScore = -1;
            for (const cand of candidatos) {
                let score = 0;
                const candUbi = normKey(cand.ubicacion);
                const candSub = normKey(cand.subUbicacion);
                const candHora = normHoraMin(cand.hora);

                if (hMinSheets && candHora && hMinSheets === candHora) score += 50;
                if (uSheets && candUbi) {
                    if (uSheets === candUbi) score += 40;
                    else continue; // Ubicación diferente explícita: no es el mismo reporte
                } else if (uSheets && !candUbi) {
                    // Reporte en Firebase guardado sin ubicación (caso típico a reparar)
                    score += 22;
                }
                if (subSheets && candSub) {
                    if (subSheets === candSub) score += 25;
                    else continue;
                } else if (subSheets && !candSub) {
                    score += 12;
                }
                if (d.puntaje !== null && cand.puntaje !== null && cand.puntaje !== undefined && Math.abs(Number(d.puntaje) - Number(cand.puntaje)) < 0.2) {
                    score += 15;
                }
                if (Number(d.hallazgos || 0) === Number(cand.hallazgos || 0)) score += 10;
                if (!esUrlHttp(cand.url) && esUrlHttp(d.url)) score += 18;
                if (candidatos.length === 1) score += 15;

                if (score > mejorScore) {
                    mejorScore = score;
                    mejor = cand;
                }
            }
            return mejorScore >= 20 ? mejor : null;
        };

        for (const op of sheetsReportes) {
            const fbMatch = encontrarReporteFirebase(op);
            if (fbMatch) {
                fbRepUsados.add(fbMatch.id);
                existentes++;
                if (fbMatch.eliminado === true) {
                    enPapelera++;
                    continue;
                }
                if (repararFaltantes) {
                    const patch = {};
                    if (!esUrlHttp(fbMatch.url) && esUrlHttp(op.data.url)) {
                        patch.url = op.data.url;
                        urlsRecuperadas++;
                    }
                    if (!String(fbMatch.ubicacion || '').trim() && String(op.data.ubicacion || '').trim()) {
                        patch.ubicacion = op.data.ubicacion;
                        ubicacionesRecuperadas++;
                    }
                    if (!String(fbMatch.subUbicacion || '').trim() && String(op.data.subUbicacion || '').trim()) {
                        patch.subUbicacion = op.data.subUbicacion;
                        if (!patch.ubicacion) ubicacionesRecuperadas++;
                    }
                    if (!String(fbMatch.seleccionMultiple || '').trim() && String(op.data.seleccionMultiple || '').trim()) {
                        patch.seleccionMultiple = op.data.seleccionMultiple;
                    }
                    if (Object.keys(patch).length > 0) {
                        Object.assign(fbMatch, patch);
                        patchesReportes.push({
                            id: fbMatch.id,
                            supervisor: fbMatch.supervisor || op.data.supervisor,
                            patch: { ...patch, updatedAt: sdk.serverTimestamp() }
                        });
                    }
                }
            } else if (importarNuevos) {
                pendientesCrear.push(op);
            }
        }

        // 4. Reconciliar Hallazgos (ID exacto, reporteId + área/texto, o firma compuesta)
        const fbHalUsados = new Set();
        const encontrarHallazgoFirebase = (op) => {
            const d = op.data;
            if (fbHallazgosById.has(op.id)) {
                const exact = fbHallazgosById.get(op.id);
                if (!fbHalUsados.has(exact.id)) return exact;
            }
            if (op.rawIdHallazgo && fbHallazgosById.has(op.rawIdHallazgo)) {
                const exact = fbHallazgosById.get(op.rawIdHallazgo);
                if (!fbHalUsados.has(exact.id)) return exact;
            }
            const areaK = normKey(d.area);
            const halK = normKey(d.hallazgo).slice(0, 90);
            const proyK = normKey(d.proyecto);
            const supK = normKey(d.supervisor);
            const fechaK = String(d.fechaCreacionIso || '').slice(0, 10);

            // Match por reporteId + área + hallazgo
            if (d.reporteId) {
                const byRep = fbHallazgosList.find(fb =>
                    !fbHalUsados.has(fb.id) &&
                    fb.reporteId === d.reporteId &&
                    normKey(fb.area) === areaK &&
                    normKey(fb.hallazgo).slice(0, 90) === halK
                );
                if (byRep) return byRep;
            }

            // Match por firma compuesta: fecha + proyecto + área + hallazgo
            const candidatos = fbHallazgosList.filter(fb =>
                !fbHalUsados.has(fb.id) &&
                normKey(fb.proyecto) === proyK &&
                String(fb.fechaCreacionIso || '').slice(0, 10) === fechaK &&
                normKey(fb.area) === areaK &&
                normKey(fb.hallazgo).slice(0, 90) === halK
            );
            if (candidatos.length === 0) return null;

            let mejor = null;
            let mejorScore = -1;
            for (const cand of candidatos) {
                let score = 20;
                if (normKey(cand.supervisor) === supK) score += 30;
                if (!esUrlHttp(cand.fotoAntesUrl) && esUrlHttp(d.fotoAntesUrl)) score += 25;
                if (normKey(cand.observacion) === normKey(d.observacion)) score += 15;
                if (score > mejorScore) {
                    mejorScore = score;
                    mejor = cand;
                }
            }
            return mejor;
        };

        for (const op of sheetsHallazgos) {
            const fbMatch = encontrarHallazgoFirebase(op);
            if (fbMatch) {
                fbHalUsados.add(fbMatch.id);
                existentes++;
                if (fbMatch.eliminado === true) {
                    enPapelera++;
                    continue;
                }
                if (repararFaltantes) {
                    const patch = {};
                    const parentRep = fbMatch.reporteId ? fbReportesById.get(fbMatch.reporteId) : null;
                    if (!esUrlHttp(fbMatch.fotoAntesUrl) && esUrlHttp(op.data.fotoAntesUrl)) {
                        patch.fotoAntesUrl = op.data.fotoAntesUrl;
                        fotosAntesRecuperadas++;
                    }
                    if (!esUrlHttp(fbMatch.fotoDespuesUrl) && esUrlHttp(op.data.fotoDespuesUrl)) {
                        patch.fotoDespuesUrl = op.data.fotoDespuesUrl;
                    }
                    const ubiFuente = String(op.data.ubicacion || (parentRep && parentRep.ubicacion) || '').trim();
                    if (!String(fbMatch.ubicacion || '').trim() && ubiFuente) {
                        patch.ubicacion = truncar(ubiFuente, 160);
                    }
                    const subFuente = String(op.data.subUbicacion || (parentRep && parentRep.subUbicacion) || '').trim();
                    if (!String(fbMatch.subUbicacion || '').trim() && subFuente) {
                        patch.subUbicacion = truncar(subFuente, 160);
                    }
                    if (Object.keys(patch).length > 0) {
                        // Cumplir regla de seguridad si el hallazgo ya está Cerrado
                        if (fbMatch.estado === 'Cerrado') {
                            const fDespFinal = patch.fotoDespuesUrl || fbMatch.fotoDespuesUrl || '';
                            const accFinal = fbMatch.accionCorrectiva || op.data.accionCorrectiva || '';
                            if (fDespFinal.length < 10 || accFinal.length < 2) {
                                continue;
                            }
                            if (!fbMatch.accionCorrectiva && op.data.accionCorrectiva) {
                                patch.accionCorrectiva = op.data.accionCorrectiva;
                            }
                        }
                        Object.assign(fbMatch, patch);
                        patchesHallazgos.push({
                            id: fbMatch.id,
                            supervisor: fbMatch.supervisor || op.data.supervisor,
                            patch: { ...patch, updatedAt: sdk.serverTimestamp() }
                        });
                    }
                }
            } else if (importarNuevos) {
                pendientesCrear.push(op);
            }
        }

        // 4B. Heredar ubicacion/subUbicacion a hallazgos en Firebase cuyo reporte padre ya fue reparado
        if (repararFaltantes) {
            const yaParcheadosHal = new Set(patchesHallazgos.map(p => p.id));
            for (const fbH of fbHallazgosList) {
                if (fbH.eliminado === true || yaParcheadosHal.has(fbH.id) || !fbH.reporteId) continue;
                const parentRep = fbReportesById.get(fbH.reporteId);
                if (!parentRep) continue;
                const patch = {};
                if (!String(fbH.ubicacion || '').trim() && String(parentRep.ubicacion || '').trim()) {
                    patch.ubicacion = truncar(parentRep.ubicacion, 160);
                }
                if (!String(fbH.subUbicacion || '').trim() && String(parentRep.subUbicacion || '').trim()) {
                    patch.subUbicacion = truncar(parentRep.subUbicacion, 160);
                }
                if (Object.keys(patch).length > 0) {
                    if (fbH.estado === 'Cerrado' && ((fbH.fotoDespuesUrl || '').length < 10 || (fbH.accionCorrectiva || '').length < 2)) {
                        continue;
                    }
                    patchesHallazgos.push({
                        id: fbH.id,
                        supervisor: fbH.supervisor || parentRep.supervisor,
                        patch: { ...patch, updatedAt: sdk.serverTimestamp() }
                    });
                }
            }
        }

        // 5. Verificar programaciones nuevas solo si importarNuevos está activo
        if (importarNuevos && sheetsProgramaciones.length > 0) {
            for (let i = 0; i < sheetsProgramaciones.length; i += 25) {
                const grupo = sheetsProgramaciones.slice(i, i + 25);
                const snaps = await Promise.all(grupo.map(op => sdk.getDoc(sdk.doc(db, op.col, op.id))));
                snaps.forEach((snap, idx) => {
                    if (!snap.exists()) pendientesCrear.push(grupo[idx]);
                    else existentes++;
                });
            }
        }

        let errores = 0;

        // 6. Aplicar reparaciones sobre reportes y hallazgos existentes
        if (patchesReportes.length > 0) {
            notify(`Reparando ${patchesReportes.length} reporte(s) con datos/PDF faltantes...`);
            for (const p of patchesReportes) {
                try {
                    await sdk.updateDoc(sdk.doc(db, 'sup_reportes', p.id), p.patch);
                    reportesReparados++;
                    if (p.supervisor) {
                        cambiosNotif.push({ supervisor: p.supervisor, col: 'sup_reportes', docId: p.id, eliminado: false });
                    }
                } catch (ePatchRep) {
                    errores++;
                    console.warn(`No se pudo reparar sup_reportes/${p.id}:`, ePatchRep?.message || ePatchRep);
                }
            }
        }

        if (patchesHallazgos.length > 0) {
            notify(`Reparando ${patchesHallazgos.length} hallazgo(s) con fotos/ubicación faltantes...`);
            for (const p of patchesHallazgos) {
                try {
                    await sdk.updateDoc(sdk.doc(db, 'sup_hallazgos', p.id), p.patch);
                    hallazgosReparados++;
                    if (p.supervisor) {
                        cambiosNotif.push({ supervisor: p.supervisor, col: 'sup_hallazgos', docId: p.id, eliminado: false });
                    }
                } catch (ePatchHal) {
                    errores++;
                    console.warn(`No se pudo reparar sup_hallazgos/${p.id}:`, ePatchHal?.message || ePatchHal);
                }
            }
        }

        // 7. Crear registros realmente nuevos (si importarNuevos = true)
        let importados = 0;
        if (pendientesCrear.length > 0) {
            notify(`Guardando ${pendientesCrear.length} registros nuevos en Firebase...`);
            for (let i = 0; i < pendientesCrear.length; i += 350) {
                const chunk = pendientesCrear.slice(i, i + 350);
                try {
                    const batch = sdk.writeBatch(db);
                    chunk.forEach(op => {
                        batch.set(sdk.doc(db, op.col, op.id), op.data);
                    });
                    await batch.commit();
                    importados += chunk.length;
                } catch (batchErr) {
                    console.warn('Lote de importación con error, reintentando registro por registro:', batchErr);
                    for (const op of chunk) {
                        try {
                            await sdk.setDoc(sdk.doc(db, op.col, op.id), op.data);
                            importados++;
                        } catch (itemErr) {
                            errores++;
                            console.warn(`No se pudo importar ${op.col}/${op.id}:`, itemErr?.message || itemErr);
                        }
                    }
                }
            }
        }

        if (cambiosNotif.length > 0) {
            await notificarCambiosSupervisor(cambiosNotif).catch(() => {});
        }

        const limpiarTodo = (importados + reportesReparados + hallazgosReparados) > 0;
        await Promise.all([
            marcarDeltaPendiente('sup_reportes', { limpiarHidratados: limpiarTodo }),
            marcarDeltaPendiente('sup_programaciones', { limpiarHidratados: importados > 0 }),
            marcarDeltaPendiente('sup_hallazgos', { limpiarHidratados: limpiarTodo })
        ]);
        return {
            reportes: totalReportes,
            hallazgos: totalHallazgos,
            programaciones: totalProgramaciones,
            agenda: totalProgramaciones,
            reportesReparados,
            hallazgosReparados,
            urlsRecuperadas,
            ubicacionesRecuperadas,
            fotosAntesRecuperadas,
            importados,
            existentes,
            enPapelera,
            errores
        };
    }

    // =========================================================================
    // CONFIGURACIÓN DINÁMICA DEL EDITOR (sup_editor/catalogos)
    // =========================================================================
    let _configSyncDone = false;
    let _configSyncPromise = null;

    function _parsearTimestampMs(ts) {
        if (!ts) return 0;
        if (typeof ts.toMillis === 'function') return ts.toMillis();
        if (typeof ts.seconds === 'number') return ts.seconds * 1000;
        if (typeof ts === 'number') return ts;
        return 0;
    }

    async function obtenerConfigEditor() {
        await ensureInit();
        const path = 'sup_editor/catalogos';
        try {
            const ref = sdk.doc(db, 'sup_editor', 'catalogos');
            const snap = await sdk.getDoc(ref);
            if (!snap.exists()) {
                return {
                    exists: false,
                    config: window.SUPERVISION_CATALOGOS ? window.SUPERVISION_CATALOGOS.getDefaults() : null,
                    version: 0,
                    updatedBy: '',
                    updatedAtMs: 0
                };
            }
            const data = snap.data() || {};
            let parsed = null;
            if (typeof data.payloadJson === 'string' && data.payloadJson.trim()) {
                parsed = JSON.parse(data.payloadJson);
            }
            if (parsed && parsed._adminPermisos && typeof parsed._adminPermisos === 'object') {
                try {
                    const ap = parsed._adminPermisos;
                    const synced = guardarCachePermisosAdmins({
                        permisos: normalizarMapaPermisosAdmin(ap.permisos || {}),
                        updatedBy: String(ap.updatedBy || data.updatedBy || ''),
                        updatedAtMs: Number(ap.updatedAtMs) || _parsearTimestampMs(data.updatedAt) || Date.now()
                    });
                    window.dispatchEvent(new CustomEvent('pibrisa:admin-permisos-actualizados', { detail: synced }));
                } catch (e) {}
            }
            const meta = {
                version: Number(data.version) || 1,
                updatedBy: String(data.updatedBy || ''),
                updatedAtMs: _parsearTimestampMs(data.updatedAt) || Date.now()
            };
            const aplicada = window.SUPERVISION_CATALOGOS
                ? window.SUPERVISION_CATALOGOS.aplicarConfigRemota(parsed, meta)
                : parsed;
            return {
                exists: true,
                config: aplicada,
                version: meta.version,
                updatedBy: meta.updatedBy,
                updatedAtMs: meta.updatedAtMs
            };
        } catch (err) {
            handleFirestoreError(err, OperationType.GET, path);
        }
    }

    function _calcularStatsEditorConfig(cfg) {
        const safe = cfg || {};
        const proyectos = Object.keys(safe.proyectos || {}).length;
        const paginas = Array.isArray(safe.pages)
            ? safe.pages.filter(p => p && p.id !== 'pagina-1' && p.id !== 'pagina-final').length
            : 0;
        let preguntas = 0;
        Object.values(safe.questions || {}).forEach(arr => {
            if (Array.isArray(arr)) preguntas += arr.length;
        });
        let filtros = 0;
        Object.keys(safe.filtros || {}).forEach(p => {
            const val = safe.filtros[p];
            if (Array.isArray(val)) filtros += val.length;
            else if (val && typeof val === 'object' && Array.isArray(val.paginas)) filtros += 1;
        });
        return {
            statsProyectos: Math.min(5000, Math.max(0, proyectos)),
            statsPaginas: Math.min(500, Math.max(0, paginas)),
            statsPreguntas: Math.min(20000, Math.max(0, preguntas)),
            statsFiltros: Math.min(5000, Math.max(0, filtros))
        };
    }

    async function guardarConfigEditor(configObj, updatedByNombre = '', resumenCambios = '') {
        await ensureInit();
        if (!auth.currentUser) {
            throw new Error('Debes iniciar sesión como Administrador para publicar cambios.');
        }
        const path = 'sup_editor/catalogos';
        const normalizada = window.SUPERVISION_CATALOGOS
            ? window.SUPERVISION_CATALOGOS.normalizarConfig(configObj)
            : configObj;

        const ref = sdk.doc(db, 'sup_editor', 'catalogos');
        let nextVersion = 1;
        let prevAdminPermisos = null;
        try {
            const prevSnap = await sdk.getDoc(ref);
            if (prevSnap.exists()) {
                const prevData = prevSnap.data() || {};
                const prevVer = parseInt(prevData.version, 10);
                if (!isNaN(prevVer) && prevVer >= 1) nextVersion = prevVer + 1;
                if (typeof prevData.payloadJson === 'string' && prevData.payloadJson.trim()) {
                    const prevParsed = JSON.parse(prevData.payloadJson);
                    if (prevParsed && prevParsed._adminPermisos && typeof prevParsed._adminPermisos === 'object') {
                        prevAdminPermisos = prevParsed._adminPermisos;
                    }
                }
            }
        } catch (e) {
            nextVersion = 1;
        }

        const payloadObjeto = prevAdminPermisos
            ? { ...normalizada, _adminPermisos: prevAdminPermisos }
            : normalizada;
        const payloadJson = JSON.stringify(payloadObjeto);
        if (payloadJson.length < 2) {
            throw new Error('La configuración generada está vacía.');
        }
        if (payloadJson.length > 345000) {
            throw new Error(`La configuración excede el límite permitido (${Math.round(payloadJson.length / 1024)} KB / 340 KB máx.).`);
        }

        const rawActor = String(updatedByNombre || auth.currentUser.displayName || auth.currentUser.email || 'Administrador').trim();
        const updatedBy = (rawActor.length >= 2 ? rawActor : 'Administrador').slice(0, 100);
        const resumen = String(resumenCambios || '').trim().slice(0, 500);
        const stats = _calcularStatsEditorConfig(normalizada);
        const versionDocId = `v${nextVersion}_${Date.now()}`;

        const docData = {
            version: nextVersion,
            payloadJson: payloadJson,
            updatedBy: updatedBy,
            updatedByUid: auth.currentUser.uid,
            updatedAt: sdk.serverTimestamp()
        };

        const histData = {
            version: nextVersion,
            resumen: resumen,
            payloadJson: payloadJson,
            statsProyectos: stats.statsProyectos,
            statsPaginas: stats.statsPaginas,
            statsPreguntas: stats.statsPreguntas,
            statsFiltros: stats.statsFiltros,
            updatedBy: updatedBy,
            updatedByUid: auth.currentUser.uid,
            createdAt: sdk.serverTimestamp()
        };

        try {
            const batch = sdk.writeBatch(db);
            batch.set(ref, docData);
            batch.set(sdk.doc(db, 'sup_editor_historial', versionDocId), histData);
            await batch.commit();
            const meta = {
                version: nextVersion,
                updatedBy: updatedBy,
                updatedAtMs: Date.now()
            };
            if (window.SUPERVISION_CATALOGOS) {
                window.SUPERVISION_CATALOGOS.aplicarConfigRemota(normalizada, meta);
            }
            _configSyncDone = true;
            try { localStorage.setItem(EDITOR_SYNC_TS_KEY, String(Date.now())); } catch (e) {}
            return {
                version: nextVersion,
                versionDocId: versionDocId,
                updatedBy: updatedBy,
                updatedAtMs: meta.updatedAtMs,
                sizeBytes: payloadJson.length
            };
        } catch (err) {
            handleFirestoreError(err, OperationType.WRITE, path);
        }
    }

    async function listarHistorialEditor(limite = 25) {
        await ensureInit();
        const path = 'sup_editor_historial';
        try {
            const q = sdk.query(sdk.collection(db, path), sdk.limit(Math.min(50, Math.max(1, Number(limite) || 25))));
            const snap = await sdk.getDocs(q);
            const items = [];
            snap.forEach((docSnap) => {
                const d = docSnap.data() || {};
                let parsed = null;
                try {
                    if (typeof d.payloadJson === 'string') parsed = JSON.parse(d.payloadJson);
                } catch (e) {}
                items.push({
                    id: docSnap.id,
                    version: Number(d.version) || 1,
                    resumen: String(d.resumen || ''),
                    updatedBy: String(d.updatedBy || 'Administrador'),
                    createdAtMs: _parsearTimestampMs(d.createdAt),
                    statsProyectos: Number(d.statsProyectos) || 0,
                    statsPaginas: Number(d.statsPaginas) || 0,
                    statsPreguntas: Number(d.statsPreguntas) || 0,
                    statsFiltros: Number(d.statsFiltros) || 0,
                    config: parsed
                });
            });
            items.sort((a, b) => (b.version - a.version) || (b.createdAtMs - a.createdAtMs));
            return items;
        } catch (err) {
            handleFirestoreError(err, OperationType.LIST, path);
        }
    }

    async function eliminarVersionHistorialEditor(versionId) {
        await ensureInit();
        const safeId = truncar(versionId, 128);
        if (!safeId) throw new Error('ID de versión inválido.');
        const path = `sup_editor_historial/${safeId}`;
        try {
            await sdk.deleteDoc(sdk.doc(db, 'sup_editor_historial', safeId));
            return { id: safeId };
        } catch (err) {
            handleFirestoreError(err, OperationType.DELETE, path);
        }
    }

    function suscribirConfigEditor(onData, onError) {
        let unsub = null;
        let cancelled = false;
        ensureInit().then(() => {
            if (cancelled) return;
            const ref = sdk.doc(db, 'sup_editor', 'catalogos');
            unsub = sdk.onSnapshot(ref, (snap) => {
                if (!snap.exists()) {
                    if (typeof onData === 'function') {
                        onData({
                            exists: false,
                            config: window.SUPERVISION_CATALOGOS ? window.SUPERVISION_CATALOGOS.getDefaults() : null,
                            version: 0,
                            updatedBy: '',
                            updatedAtMs: 0
                        });
                    }
                    return;
                }
                try {
                    const data = snap.data() || {};
                    const parsed = typeof data.payloadJson === 'string' ? JSON.parse(data.payloadJson) : null;
                    const meta = {
                        version: Number(data.version) || 1,
                        updatedBy: String(data.updatedBy || ''),
                        updatedAtMs: _parsearTimestampMs(data.updatedAt) || Date.now()
                    };
                    const aplicada = window.SUPERVISION_CATALOGOS
                        ? window.SUPERVISION_CATALOGOS.aplicarConfigRemota(parsed, meta)
                        : parsed;
                    if (typeof onData === 'function') {
                        onData({
                            exists: true,
                            config: aplicada,
                            version: meta.version,
                            updatedBy: meta.updatedBy,
                            updatedAtMs: meta.updatedAtMs
                        });
                    }
                } catch (parseErr) {
                    console.warn('Error interpretando configuración remota:', parseErr);
                }
            }, (err) => {
                if (typeof onError === 'function') onError(err);
                else console.warn('Error en suscripción de configuración:', err);
            });
        }).catch((err) => {
            if (typeof onError === 'function') onError(err);
        });

        return () => {
            cancelled = true;
            if (typeof unsub === 'function') unsub();
        };
    }

    const EDITOR_SYNC_TS_KEY = 'pibrisa_sup_editor_sync_ts_v1';
    const EDITOR_SYNC_TTL_MS = 30 * 1000;

    async function sincronizarConfigCatalogos(forzar = false) {
        try {
            const sesObj = (window.SUPERVISION_AUTH && typeof window.SUPERVISION_AUTH.getSession === 'function')
                ? window.SUPERVISION_AUTH.getSession()
                : JSON.parse(localStorage.getItem('pibrisa_sup_session_v2') || 'null');
            if (sesObj && (sesObj.role === 'capital_humano' || sesObj.role === 'cliente')) {
                return false;
            }
        } catch (e) {}
        if (_configSyncDone && !forzar) return true;
        if (!forzar) {
            try {
                const lastSync = Number(localStorage.getItem(EDITOR_SYNC_TS_KEY) || 0);
                if (lastSync > 0 && (Date.now() - lastSync) < EDITOR_SYNC_TTL_MS) {
                    _configSyncDone = true;
                    return true;
                }
            } catch (e) {}
        }
        if (_configSyncPromise && !forzar) return _configSyncPromise;
        _configSyncPromise = (async () => {
            try {
                await ensureInit();
                if (!auth || !auth.currentUser) return false;
                const res = await obtenerConfigEditor();
                _configSyncDone = true;
                try { localStorage.setItem(EDITOR_SYNC_TS_KEY, String(Date.now())); } catch (e) {}
                return !!(res && res.exists);
            } catch (e) {
                return false;
            } finally {
                _configSyncPromise = null;
            }
        })();
        return _configSyncPromise;
    }

    // ==================== POLÍTICA DE GPS Y GEOCERCA OBLIGATORIA (ADMIN) ====================
    const GPS_POLICY_CACHE_KEY = 'pibrisa_sup_gps_policy_v2';
    const GPS_POLICY_TTL_MS = 5 * 60 * 1000;

    function leerCachePoliticaGps() {
        try {
            const raw = localStorage.getItem(GPS_POLICY_CACHE_KEY);
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed.gpsObligatorio === 'boolean') {
                return {
                    gpsObligatorio: parsed.gpsObligatorio === true,
                    geocercaObligatoria: parsed.geocercaObligatoria === true,
                    updatedBy: String(parsed.updatedBy || ''),
                    updatedAtMs: Number(parsed.updatedAtMs || 0),
                    cachedAt: Number(parsed.cachedAt || 0)
                };
            }
        } catch (e) {}
        return null;
    }

    function guardarCachePoliticaGps(policy) {
        try {
            localStorage.setItem(GPS_POLICY_CACHE_KEY, JSON.stringify({
                gpsObligatorio: Boolean(policy && policy.gpsObligatorio),
                geocercaObligatoria: Boolean(policy && policy.geocercaObligatoria),
                updatedBy: String((policy && policy.updatedBy) || ''),
                updatedAtMs: Number((policy && policy.updatedAtMs) || 0),
                cachedAt: Date.now()
            }));
        } catch (e) {}
    }

    async function obtenerPoliticaGps(forzarRed = false) {
        const cached = leerCachePoliticaGps();
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            return cached || { gpsObligatorio: false, geocercaObligatoria: false, updatedBy: '', updatedAtMs: 0 };
        }
        if (!forzarRed && cached && (Date.now() - (cached.cachedAt || 0)) < GPS_POLICY_TTL_MS) {
            return cached;
        }
        try {
            const user = await waitForAuthReady();
            if (!user) {
                return cached || { gpsObligatorio: false, geocercaObligatoria: false, updatedBy: '', updatedAtMs: 0 };
            }
            const ref = sdk.doc(db, 'sup_config', 'gps_policy');
            const snap = await sdk.getDoc(ref);
            if (!snap.exists()) {
                const def = { gpsObligatorio: false, geocercaObligatoria: false, updatedBy: '', updatedAtMs: 0 };
                guardarCachePoliticaGps(def);
                return def;
            }
            const d = snap.data() || {};
            const res = {
                gpsObligatorio: d.gpsObligatorio === true,
                geocercaObligatoria: d.geocercaObligatoria === true,
                updatedBy: String(d.updatedBy || ''),
                updatedAtMs: _parsearTimestampMs(d.updatedAt) || 0
            };
            guardarCachePoliticaGps(res);
            return res;
        } catch (err) {
            console.warn('No se pudo leer política GPS/Geocerca (usando caché/predeterminado):', err);
            return cached || { gpsObligatorio: false, geocercaObligatoria: false, updatedBy: '', updatedAtMs: 0 };
        }
    }

    async function guardarPoliticaGps(opcionesOBool, updatedByNombre = '') {
        await ensureInit();
        const user = auth && auth.currentUser ? auth.currentUser : await waitForAuthReady();
        if (!user) {
            throw new Error('Debes iniciar sesión como Administrador para cambiar esta configuración.');
        }
        const path = 'sup_config/gps_policy';
        const rawActor = String(updatedByNombre || user.displayName || user.email || 'Administrador').trim();
        const updatedBy = (rawActor.length >= 2 ? rawActor : 'Administrador').slice(0, 100);

        const prev = leerCachePoliticaGps() || { gpsObligatorio: false, geocercaObligatoria: false };
        let gpsFlag = prev.gpsObligatorio;
        let geoFlag = prev.geocercaObligatoria;
        if (typeof opcionesOBool === 'object' && opcionesOBool !== null) {
            if (typeof opcionesOBool.gpsObligatorio === 'boolean') gpsFlag = opcionesOBool.gpsObligatorio;
            if (typeof opcionesOBool.geocercaObligatoria === 'boolean') geoFlag = opcionesOBool.geocercaObligatoria;
        } else {
            gpsFlag = Boolean(opcionesOBool);
        }

        const actorEmail = normalizarEmail(user.email || '');
        if (!esSuperAdminPrincipal(actorEmail)) {
            if (!leerCachePermisosAdmins()) {
                await obtenerPermisosAdmins(false);
            }
            const permsActual = obtenerPermisosAdminParaUsuario(actorEmail, 'admin');
            if (!permsActual.adminTab) {
                throw new Error('No tienes permiso para modificar la configuración de geocerca obligatoria.');
            }
        }

        try {
            await sdk.setDoc(sdk.doc(db, 'sup_config', 'gps_policy'), {
                gpsObligatorio: gpsFlag,
                geocercaObligatoria: geoFlag,
                updatedBy: updatedBy,
                updatedByUid: user.uid,
                updatedAt: sdk.serverTimestamp()
            }, { merge: true });
            const res = {
                gpsObligatorio: gpsFlag,
                geocercaObligatoria: geoFlag,
                updatedBy: updatedBy,
                updatedAtMs: Date.now()
            };
            guardarCachePoliticaGps(res);
            try {
                window.dispatchEvent(new CustomEvent('pibrisa:gps-policy-actualizada', { detail: res }));
            } catch (e) {}
            return res;
        } catch (err) {
            handleFirestoreError(err, OperationType.WRITE, path);
        }
    }

    // ==================== PERMISOS DELEGADOS DE ADMINISTRADORES (SUPER-ADMIN PRINCIPAL) ====================
    const ADMIN_PERMS_CACHE_KEY = 'pibrisa_sup_admin_perms_v1';
    const ADMIN_PERMS_TTL_MS = 3 * 60 * 1000;
    let _adminPermsMem = null;

    function normalizarListaProyectosPermiso(arr) {
        if (!Array.isArray(arr)) return [];
        const seen = new Set();
        const out = [];
        arr.forEach((item) => {
            const clean = String(item || '').trim().slice(0, 160);
            if (!clean) return;
            const k = clean.toLowerCase();
            if (!seen.has(k)) {
                seen.add(k);
                out.push(clean);
            }
        });
        return out;
    }

    function normalizarEntradaPermisosAdmin(raw) {
        const obj = (raw && typeof raw === 'object') ? raw : {};
        return {
            adminTab: obj.adminTab === true,
            firebaseTab: obj.firebaseTab === true,
            editorConfig: obj.editorConfig === true,
            supProyectosTodos: obj.supProyectosTodos !== false,
            supProyectos: normalizarListaProyectosPermiso(obj.supProyectos),
            geProyectosTodos: obj.geProyectosTodos !== false,
            geProyectos: normalizarListaProyectosPermiso(obj.geProyectos)
        };
    }

    function normalizarMapaPermisosAdmin(mapaRaw) {
        const out = {};
        if (!mapaRaw || typeof mapaRaw !== 'object') return out;
        Object.keys(mapaRaw).forEach((k) => {
            const emailNorm = normalizarEmail(k);
            if (!emailNorm || esSuperAdminPrincipal(emailNorm)) return;
            out[emailNorm] = normalizarEntradaPermisosAdmin(mapaRaw[k]);
        });
        return out;
    }

    function leerCachePermisosAdmins() {
        if (_adminPermsMem && typeof _adminPermsMem === 'object') {
            return _adminPermsMem;
        }
        try {
            const raw = localStorage.getItem(ADMIN_PERMS_CACHE_KEY);
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed.permisos === 'object') {
                _adminPermsMem = {
                    permisos: normalizarMapaPermisosAdmin(parsed.permisos),
                    updatedBy: String(parsed.updatedBy || ''),
                    updatedAtMs: Number(parsed.updatedAtMs || 0),
                    cachedAt: Number(parsed.cachedAt || 0)
                };
                return _adminPermsMem;
            }
        } catch (e) {}
        return null;
    }

    function guardarCachePermisosAdmins(payload) {
        const norm = {
            permisos: normalizarMapaPermisosAdmin(payload && payload.permisos),
            updatedBy: String((payload && payload.updatedBy) || ''),
            updatedAtMs: Number((payload && payload.updatedAtMs) || 0),
            cachedAt: Date.now()
        };
        _adminPermsMem = norm;
        try {
            localStorage.setItem(ADMIN_PERMS_CACHE_KEY, JSON.stringify(norm));
        } catch (e) {}
        return norm;
    }

    function obtenerPermisosAdminParaUsuario(emailOpt = '', roleOpt = '') {
        let email = normalizarEmail(emailOpt);
        let role = String(roleOpt || '').trim().toLowerCase();
        if (!email || !role) {
            try {
                const ses = (window.SUPERVISION_AUTH && typeof window.SUPERVISION_AUTH.getSession === 'function')
                    ? window.SUPERVISION_AUTH.getSession()
                    : JSON.parse(localStorage.getItem('pibrisa_sup_session_v2') || 'null');
                if (ses) {
                    if (!email) email = normalizarEmail(ses.email || '');
                    if (!role) role = String(ses.role || '').trim().toLowerCase();
                }
            } catch (e) {}
        }
        if (!email && auth && auth.currentUser && auth.currentUser.email) {
            email = normalizarEmail(auth.currentUser.email);
        }

        if (esSuperAdminPrincipal(email)) {
            return {
                esSuperAdminPrincipal: true,
                adminTab: true,
                firebaseTab: true,
                editorConfig: true,
                supProyectosTodos: true,
                supProyectos: [],
                geProyectosTodos: true,
                geProyectos: []
            };
        }
        if (role !== 'admin') {
            return {
                esSuperAdminPrincipal: false,
                adminTab: false,
                firebaseTab: false,
                editorConfig: false,
                supProyectosTodos: true,
                supProyectos: [],
                geProyectosTodos: true,
                geProyectos: []
            };
        }
        const cached = leerCachePermisosAdmins();
        const entry = (cached && cached.permisos && email) ? cached.permisos[email] : null;
        return {
            esSuperAdminPrincipal: false,
            adminTab: Boolean(entry && entry.adminTab === true),
            firebaseTab: Boolean(entry && entry.firebaseTab === true),
            editorConfig: Boolean(entry && entry.editorConfig === true),
            supProyectosTodos: entry ? (entry.supProyectosTodos !== false) : true,
            supProyectos: entry ? normalizarListaProyectosPermiso(entry.supProyectos) : [],
            geProyectosTodos: entry ? (entry.geProyectosTodos !== false) : true,
            geProyectos: entry ? normalizarListaProyectosPermiso(entry.geProyectos) : []
        };
    }

    async function obtenerPermisosAdmins(forzarRed = false) {
        const cached = leerCachePermisosAdmins();
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            return cached || { permisos: {}, updatedBy: '', updatedAtMs: 0, cachedAt: 0 };
        }
        if (!forzarRed && cached && (Date.now() - (cached.cachedAt || 0)) < ADMIN_PERMS_TTL_MS) {
            return cached;
        }
        try {
            const user = await waitForAuthReady();
            if (!user) {
                return cached || { permisos: {}, updatedBy: '', updatedAtMs: 0, cachedAt: 0 };
            }
            let data = null;
            try {
                const catSnap = await sdk.getDoc(sdk.doc(db, 'sup_editor', 'catalogos'));
                if (catSnap.exists()) {
                    const cd = catSnap.data() || {};
                    if (typeof cd.payloadJson === 'string' && cd.payloadJson.trim()) {
                        const parsed = JSON.parse(cd.payloadJson);
                        if (parsed && parsed._adminPermisos && typeof parsed._adminPermisos === 'object') {
                            const ap = parsed._adminPermisos;
                            data = {
                                permisos: normalizarMapaPermisosAdmin(ap.permisos || {}),
                                updatedBy: String(ap.updatedBy || cd.updatedBy || ''),
                                updatedAtMs: Number(ap.updatedAtMs) || _parsearTimestampMs(cd.updatedAt) || 0
                            };
                        }
                    }
                }
            } catch (errCat) {
                console.warn('No se pudieron leer permisos desde sup_editor/catalogos:', errCat);
            }

            const res = guardarCachePermisosAdmins(data || { permisos: {}, updatedBy: '', updatedAtMs: 0 });
            try {
                window.dispatchEvent(new CustomEvent('pibrisa:admin-permisos-actualizados', { detail: res }));
            } catch (e) {}
            return res;
        } catch (err) {
            console.warn('No se pudieron leer permisos de administradores:', err);
            return cached || { permisos: {}, updatedBy: '', updatedAtMs: 0, cachedAt: 0 };
        }
    }

    async function guardarPermisosAdmins(mapaPermisos, updatedByNombre = '') {
        await ensureInit();
        const user = auth && auth.currentUser ? auth.currentUser : await waitForAuthReady();
        if (!user || !esSuperAdminPrincipal(user.email)) {
            throw new Error('Solo el administrador principal puede configurar permisos de otros administradores.');
        }
        const permisosLimpios = normalizarMapaPermisosAdmin(mapaPermisos);
        const rawActor = String(updatedByNombre || user.displayName || user.email || 'Jeancarlo Zelaya').trim();
        const updatedBy = (rawActor.length >= 2 ? rawActor : 'Administrador Principal').slice(0, 100);
        const ahoraMs = Date.now();

        const path = 'sup_editor/catalogos';
        try {
            const ref = sdk.doc(db, 'sup_editor', 'catalogos');
            let nextVersion = 1;
            let payloadBase = null;
            try {
                const prevSnap = await sdk.getDoc(ref);
                if (prevSnap.exists()) {
                    const prevData = prevSnap.data() || {};
                    const prevVer = parseInt(prevData.version, 10);
                    if (!isNaN(prevVer) && prevVer >= 1) nextVersion = prevVer + 1;
                    if (typeof prevData.payloadJson === 'string' && prevData.payloadJson.trim()) {
                        payloadBase = JSON.parse(prevData.payloadJson);
                    }
                }
            } catch (eRead) {}

            if (!payloadBase || typeof payloadBase !== 'object') {
                payloadBase = window.SUPERVISION_CATALOGOS
                    ? (typeof window.SUPERVISION_CATALOGOS.getConfigActual === 'function'
                        ? window.SUPERVISION_CATALOGOS.getConfigActual()
                        : window.SUPERVISION_CATALOGOS.getDefaults())
                    : { pages: [], questions: {}, proyectos: {}, filtros: {}, subUbicaciones: {}, listasEspecificas: {}, geocercas: {} };
            }

            const payloadConPermisos = {
                ...payloadBase,
                _adminPermisos: {
                    permisos: permisosLimpios,
                    updatedBy: updatedBy,
                    updatedAtMs: ahoraMs
                }
            };
            const payloadJson = JSON.stringify(payloadConPermisos);
            if (payloadJson.length > 345000) {
                throw new Error('La configuración supera el tamaño máximo permitido.');
            }

            await sdk.setDoc(ref, {
                version: nextVersion,
                payloadJson: payloadJson,
                updatedBy: updatedBy,
                updatedByUid: user.uid,
                updatedAt: sdk.serverTimestamp()
            });
        } catch (err) {
            handleFirestoreError(err, OperationType.WRITE, path);
        }

        const res = guardarCachePermisosAdmins({
            permisos: permisosLimpios,
            updatedBy: updatedBy,
            updatedAtMs: ahoraMs
        });
        try {
            window.dispatchEvent(new CustomEvent('pibrisa:admin-permisos-actualizados', { detail: res }));
        } catch (e) {}
        return res;
    }

    async function listarAdministradoresDelegables() {
        await ensureInit();
        const user = auth && auth.currentUser ? auth.currentUser : await waitForAuthReady();
        if (!user || !esSuperAdminPrincipal(user.email)) {
            throw new Error('Solo el administrador principal puede consultar esta lista.');
        }

        const mapa = new Map();
        const upsert = (emailRaw, info = {}) => {
            const email = normalizarEmail(emailRaw);
            if (!email || !esEmailValido(email) || esSuperAdminPrincipal(email)) return;
            const prev = mapa.get(email) || { email, nombre: '', estado: 'Activo', photoUrl: '' };
            mapa.set(email, {
                email,
                nombre: String(info.nombre || prev.nombre || ADMIN_NAMES_BY_EMAIL[email] || email.split('@')[0]).trim(),
                estado: info.estado || prev.estado || 'Activo',
                photoUrl: String(info.photoUrl || prev.photoUrl || '').trim()
            });
        };

        // Incluir correos bootstrap que no sean el super-admin principal (ej. pibrisadmin@gmail.com)
        BOOTSTRAP_ADMIN_EMAILS.forEach((em) => {
            if (!esSuperAdminPrincipal(em)) {
                upsert(em, { nombre: ADMIN_NAMES_BY_EMAIL[em] || 'Administrador', estado: 'Activo' });
            }
        });

        try {
            const [accSnap, usrSnap] = await Promise.all([
                sdk.getDocs(sdk.query(sdk.collection(db, 'sup_accesos'), sdk.limit(150))),
                sdk.getDocs(sdk.query(sdk.collection(db, 'sup_usuarios'), sdk.limit(150)))
            ]);

            const fotoPorNombre = {};
            const fotoPorUid = {};
            usrSnap.docs.forEach((d) => {
                const u = d.data() || {};
                const foto = String(u.photoUrl || '').trim();
                const nomKey = String(u.nombre || '').trim().toLowerCase();
                if (foto) {
                    fotoPorUid[d.id] = foto;
                    if (nomKey) fotoPorNombre[nomKey] = foto;
                }
            });

            accSnap.docs.forEach((d) => {
                const a = d.data() || {};
                if (a.rol !== 'admin') return;
                const email = normalizarEmail(a.email || d.id);
                const nomKey = String(a.nombre || '').trim().toLowerCase();
                const foto = (a.linkedUid && fotoPorUid[a.linkedUid]) || (nomKey && fotoPorNombre[nomKey]) || '';
                upsert(email, {
                    nombre: a.nombre || '',
                    estado: a.estado || 'Activo',
                    photoUrl: foto
                });
            });
        } catch (err) {
            console.warn('No se pudo cargar lista completa de administradores:', err);
        }

        return Array.from(mapa.values()).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
    }

    async function listarPerfilesGEParaPermisos() {
        await ensureInit();
        const user = auth && auth.currentUser ? auth.currentUser : await waitForAuthReady();
        if (!user || !esSuperAdminPrincipal(user.email)) {
            return [];
        }
        try {
            const snap = await sdk.getDocs(sdk.query(sdk.collection(db, 'ge_perfiles'), sdk.limit(100)));
            const out = [];
            snap.docs.forEach((d) => {
                const p = d.data() || {};
                if (String(p.estado || 'Activo') === 'Inactivo') return;
                const proyecto = String(p.proyecto || '').trim();
                const ubicacion = String(p.ubicacion || '').trim();
                if (!proyecto) return;
                const etiqueta = ubicacion ? `${proyecto} - ${ubicacion}` : proyecto;
                out.push({ id: d.id, proyecto, ubicacion, etiqueta });
            });
            return out.sort((a, b) => a.etiqueta.localeCompare(b.etiqueta, 'es'));
        } catch (err) {
            console.warn('No se pudieron consultar perfiles de Gestión de Empleados:', err);
            return [];
        }
    }

    // ==================== FOTO DE PERFIL (SUPERVISORES Y ADMINS) ====================
    function procesarAvatarCuadradoDataUrl(file, size = 256, quality = 0.84) {
        return new Promise((resolve, reject) => {
            if (!file || !file.type || !file.type.startsWith('image/')) {
                reject(new Error('Selecciona un archivo de imagen válido (JPG, PNG o WEBP).'));
                return;
            }
            const reader = new FileReader();
            reader.onerror = () => reject(new Error('No se pudo leer la imagen seleccionada.'));
            reader.onload = () => {
                const img = new Image();
                img.onerror = () => reject(new Error('La imagen no se pudo procesar.'));
                img.onload = () => {
                    try {
                        const canvas = document.createElement('canvas');
                        canvas.width = size;
                        canvas.height = size;
                        const ctx = canvas.getContext('2d');
                        if (!ctx) {
                            reject(new Error('Tu navegador no soporta recorte de imagen.'));
                            return;
                        }
                        const minSide = Math.min(img.width || size, img.height || size);
                        const sx = Math.max(0, Math.floor(((img.width || minSide) - minSide) / 2));
                        const sy = Math.max(0, Math.floor(((img.height || minSide) - minSide) / 2));
                        ctx.fillStyle = '#ffffff';
                        ctx.fillRect(0, 0, size, size);
                        ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
                        resolve(canvas.toDataURL('image/jpeg', quality));
                    } catch (e) {
                        reject(new Error('No se pudo redimensionar la fotografía.'));
                    }
                };
                img.src = String(reader.result || '');
            };
            reader.readAsDataURL(file);
        });
    }

    const SUP_PHOTOS_CACHE_KEY = 'pibrisa_sup_photos_v1';
    const SUP_DIR_CACHE_KEY = 'pibrisa_sup_dir_v1';
    const SUP_PHOTOS_TTL_MS = 15 * 60 * 1000;
    let _supPhotosMem = null;
    let _supPhotosMemAt = 0;
    let _supDirMem = null;

    function normalizarClaveFoto(v) {
        return String(v || '')
            .trim()
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '');
    }

    function leerCacheDirectorioUsuarios() {
        if (_supDirMem && typeof _supDirMem === 'object') {
            return { ..._supDirMem };
        }
        try {
            const raw = localStorage.getItem(SUP_DIR_CACHE_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && parsed.map && typeof parsed.map === 'object') {
                    _supDirMem = { ...parsed.map };
                    return { ..._supDirMem };
                }
            }
        } catch (e) {}
        return { ...ADMIN_NAMES_BY_EMAIL };
    }

    function guardarCacheDirectorioUsuarios(mapa = {}) {
        const limpio = {};
        Object.keys(ADMIN_NAMES_BY_EMAIL).forEach((em) => {
            const nom = String(ADMIN_NAMES_BY_EMAIL[em] || '').trim();
            if (em && nom && nom.toLowerCase() !== 'administrador') {
                limpio[em.toLowerCase()] = nom;
            }
        });
        Object.keys(mapa || {}).forEach((k) => {
            const emailNorm = String(k || '').trim().toLowerCase();
            const val = String(mapa[k] || '').trim();
            if (emailNorm && val && val.toLowerCase() !== 'administrador') {
                limpio[emailNorm] = val;
            }
        });
        _supDirMem = limpio;
        try {
            localStorage.setItem(SUP_DIR_CACHE_KEY, JSON.stringify({ ts: Date.now(), map: limpio }));
        } catch (e) {}
        return limpio;
    }

    function leerCacheFotosSupervisores() {
        if (_supPhotosMem && (Date.now() - _supPhotosMemAt) < SUP_PHOTOS_TTL_MS) {
            return { ..._supPhotosMem };
        }
        try {
            const raw = localStorage.getItem(SUP_PHOTOS_CACHE_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && parsed.map && typeof parsed.map === 'object') {
                    _supPhotosMem = { ...parsed.map };
                    _supPhotosMemAt = Number(parsed.ts) || 0;
                    return { ..._supPhotosMem };
                }
            }
        } catch (e) {}
        return {};
    }

    function guardarCacheFotosSupervisores(mapa = {}) {
        const limpio = {};
        Object.keys(mapa || {}).forEach((k) => {
            const keyNorm = String(k || '').trim().toLowerCase();
            const val = String(mapa[k] || '').trim();
            if (keyNorm && val) {
                limpio[keyNorm] = val;
                const sinAcentos = normalizarClaveFoto(keyNorm);
                if (sinAcentos && !limpio[sinAcentos]) limpio[sinAcentos] = val;
            }
        });
        _supPhotosMem = limpio;
        _supPhotosMemAt = Date.now();
        try {
            localStorage.setItem(SUP_PHOTOS_CACHE_KEY, JSON.stringify({ ts: _supPhotosMemAt, map: limpio }));
        } catch (e) {}
        try {
            window.dispatchEvent(new CustomEvent('pibrisa:fotos-supervisores-actualizadas', { detail: { map: limpio } }));
        } catch (e) {}
        return limpio;
    }

    async function obtenerMapaFotosSupervisores(forzarRed = false) {
        const user = await waitForAuthReady();
        if (!user) return leerCacheFotosSupervisores();
        const cached = leerCacheFotosSupervisores();
        if (!forzarRed && _supPhotosMemAt > 0 && (Date.now() - _supPhotosMemAt) < SUP_PHOTOS_TTL_MS) {
            return cached;
        }
        try {
            const esAdmin = await verificarEsAdmin(user);
            if (!esAdmin) return cached;
            const [usrSnap, supSnap, accSnap, chSnap] = await Promise.all([
                sdk.getDocs(sdk.query(sdk.collection(db, 'sup_usuarios'), sdk.limit(200))),
                sdk.getDocs(sdk.query(sdk.collection(db, 'sup_supervisores'), sdk.limit(200))).catch(() => ({ docs: [] })),
                sdk.getDocs(sdk.query(sdk.collection(db, 'sup_accesos'), sdk.limit(200))).catch(() => ({ docs: [] })),
                sdk.getDocs(sdk.query(sdk.collection(db, 'sup_capital_humano_accesos'), sdk.limit(100))).catch(() => ({ docs: [] }))
            ]);
            const mapa = {};
            const dirEmails = {};
            const fotoPorUid = {};
            const registrarFoto = (clave, url) => {
                const k = String(clave || '').trim().toLowerCase();
                const u = String(url || '').trim();
                if (!k || !u || k === 'administrador') return;
                mapa[k] = u;
                const sinAc = normalizarClaveFoto(k);
                if (sinAc && sinAc !== 'administrador') mapa[sinAc] = u;
            };

            (supSnap.docs || []).forEach((d) => {
                const s = d.data() || {};
                registrarFoto(s.nombre, s.photoUrl);
            });
            (usrSnap.docs || []).forEach((d) => {
                const u = d.data() || {};
                const url = String(u.photoUrl || '').trim();
                if (url) {
                    fotoPorUid[d.id] = url;
                    registrarFoto(u.nombre, url);
                }
            });
            (accSnap.docs || []).forEach((d) => {
                const a = d.data() || {};
                const emailKey = String(a.email || d.id || '').trim().toLowerCase();
                const nombreAcc = String(a.nombre || '').trim();
                if (emailKey && nombreAcc && nombreAcc.toLowerCase() !== 'administrador') {
                    dirEmails[emailKey] = nombreAcc;
                }
                const url = (a.linkedUid && fotoPorUid[a.linkedUid])
                    || (nombreAcc ? (mapa[nombreAcc.toLowerCase()] || mapa[normalizarClaveFoto(nombreAcc)]) : '')
                    || String(a.photoUrl || '').trim();
                if (url) {
                    if (nombreAcc) registrarFoto(nombreAcc, url);
                    if (emailKey) registrarFoto(emailKey, url);
                }
            });
            (chSnap.docs || []).forEach((d) => {
                const c = d.data() || {};
                const emailKey = String(c.email || d.id || '').trim().toLowerCase();
                const nombreCh = String(c.nombre || '').trim();
                if (emailKey && nombreCh) dirEmails[emailKey] = nombreCh;
                const url = String(c.photoUrl || '').trim() || (c.linkedUid && fotoPorUid[c.linkedUid]) || '';
                if (url) {
                    if (nombreCh) registrarFoto(nombreCh, url);
                    if (emailKey) registrarFoto(emailKey, url);
                }
            });
            // Asegurar también la foto del usuario actual en el mapa (incluidos super-admins sin doc en sup_accesos)
            const curEmail = normalizarEmail(user.email);
            const curPhoto = fotoPorUid[user.uid] || String(user.photoURL || '').trim();
            if (curPhoto) {
                if (curEmail) registrarFoto(curEmail, curPhoto);
                const nomAdmin = ADMIN_NAMES_BY_EMAIL[curEmail] || dirEmails[curEmail] || user.displayName || '';
                if (nomAdmin) registrarFoto(nomAdmin, curPhoto);
            }
            guardarCacheDirectorioUsuarios(dirEmails);
            return guardarCacheFotosSupervisores(mapa);
        } catch (e) {
            return cached;
        }
    }

    async function actualizarFotoPerfil(photoUrl = '') {
        const user = await waitForAuthReady();
        if (!user) throw new Error('Debes iniciar sesión para actualizar tu foto de perfil.');
        const urlLimpia = truncar(photoUrl || '', 500);
        let path = `sup_usuarios/${user.uid}`;
        let nombrePerfilDoc = '';
        try {
            const supRef = sdk.doc(db, 'sup_usuarios', user.uid);
            const supSnap = await sdk.getDoc(supRef).catch(() => null);
            if (supSnap && supSnap.exists()) {
                nombrePerfilDoc = String((supSnap.data() || {}).nombre || '').trim();
                await sdk.updateDoc(supRef, {
                    photoUrl: urlLimpia,
                    updatedAt: sdk.serverTimestamp()
                });
            } else {
                const emailLimpio = normalizarEmail(user.email);
                const chRef = esEmailValido(emailLimpio)
                    ? sdk.doc(db, 'sup_capital_humano_accesos', emailLimpio)
                    : null;
                const chSnap = chRef ? await sdk.getDoc(chRef).catch(() => null) : null;
                if (!chSnap || !chSnap.exists()) {
                    throw new Error('No se encontró tu perfil de usuario para actualizar la foto.');
                }
                nombrePerfilDoc = String((chSnap.data() || {}).nombre || '').trim();
                path = `sup_capital_humano_accesos/${emailLimpio}`;
                await sdk.updateDoc(chRef, {
                    photoUrl: urlLimpia,
                    updatedAt: sdk.serverTimestamp()
                });
            }
            try {
                await sdk.updateProfile(user, { photoURL: urlLimpia });
            } catch (eAuth) {}
            try {
                const currentMap = leerCacheFotosSupervisores();
                const emailKey = normalizarEmail(user.email);
                const claves = [
                    nombrePerfilDoc,
                    ADMIN_NAMES_BY_EMAIL[emailKey] || '',
                    user.displayName || '',
                    emailKey
                ].map(v => String(v || '').trim().toLowerCase()).filter(v => v && v !== 'administrador');
                claves.forEach((k) => {
                    const sinAc = normalizarClaveFoto(k);
                    if (urlLimpia) {
                        currentMap[k] = urlLimpia;
                        if (sinAc) currentMap[sinAc] = urlLimpia;
                    } else {
                        delete currentMap[k];
                        if (sinAc) delete currentMap[sinAc];
                    }
                });
                guardarCacheFotosSupervisores(currentMap);
            } catch (eMap) {}
            return { photoUrl: urlLimpia };
        } catch (err) {
            handleFirestoreError(err, OperationType.UPDATE, path);
        }
    }

    async function subirYGuardarFotoPerfil(file) {
        const user = await waitForAuthReady();
        if (!user) throw new Error('Debes iniciar sesión para actualizar tu foto de perfil.');
        const endpoint = window.PIBRISA_ENDPOINTS && window.PIBRISA_ENDPOINTS.SUPERVISION_ENVIAR;
        if (!endpoint) throw new Error('No se encontró el servicio de carga de imágenes.');

        const dataUrl = await procesarAvatarCuadradoDataUrl(file, 256, 0.84);
        const nombreArchivo = `AVATAR_${String(user.uid || 'usr').replace(/[^a-zA-Z0-9_-]/g, '')}_${Date.now()}.jpg`;

        const resp = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({
                action: 'subirFotoEvidencia',
                proyecto: '_Perfiles',
                nombreArchivo: nombreArchivo,
                fotoBase64: dataUrl
            })
        });
        const json = await resp.json().catch(() => null);
        const uploadedUrl = json && json.status === 'success' && json.data && json.data.url
            ? String(json.data.url).trim()
            : '';
        if (!uploadedUrl) {
            throw new Error((json && json.message) || 'No se pudo subir la foto de perfil. Intenta de nuevo.');
        }

        await actualizarFotoPerfil(uploadedUrl);
        return { photoUrl: uploadedUrl };
    }

    async function actualizarFotoPerfilUsuarioAdmin({ supervisorId = '', linkedUid = '', nombre = '', photoUrl = '' } = {}) {
        const adminUser = await waitForAuthReady();
        if (!adminUser) throw new Error('Debes iniciar sesión como administrador.');
        const esAdmin = await verificarEsAdmin(adminUser);
        if (!esAdmin) throw new Error('Solo los administradores pueden actualizar fotos de otros usuarios.');

        const urlLimpia = truncar(photoUrl || '', 500);
        const supId = truncar(supervisorId || '', 128);
        const nomLimpio = truncar(nombre || '', 100);
        let uidObjetivo = truncar(linkedUid || '', 128);

        if (!uidObjetivo && nomLimpio) {
            try {
                const usrSnap = await sdk.getDocs(sdk.query(sdk.collection(db, 'sup_usuarios'), sdk.limit(150)));
                const nomKey = nomLimpio.toLowerCase();
                const found = usrSnap.docs.find((d) => String((d.data() || {}).nombre || '').trim().toLowerCase() === nomKey);
                if (found) uidObjetivo = found.id;
            } catch (e) {}
        }

        let actualizado = false;
        if (supId) {
            const supRef = sdk.doc(db, 'sup_supervisores', supId);
            const supSnap = await sdk.getDoc(supRef).catch(() => null);
            if (supSnap && supSnap.exists()) {
                await sdk.updateDoc(supRef, {
                    photoUrl: urlLimpia,
                    updatedAt: sdk.serverTimestamp()
                });
                actualizado = true;
            }
        }

        if (uidObjetivo) {
            const usrRef = sdk.doc(db, 'sup_usuarios', uidObjetivo);
            const usrSnap = await sdk.getDoc(usrRef).catch(() => null);
            if (usrSnap && usrSnap.exists()) {
                await sdk.updateDoc(usrRef, {
                    photoUrl: urlLimpia,
                    updatedAt: sdk.serverTimestamp()
                });
                actualizado = true;
            }
            if (uidObjetivo === adminUser.uid) {
                try {
                    await sdk.updateProfile(adminUser, { photoURL: urlLimpia });
                } catch (eAuth) {}
            }
        }

        if (!actualizado) {
            throw new Error('No se encontró el perfil del usuario para actualizar su foto.');
        }

        const nomKey = nomLimpio.toLowerCase();
        if (nomKey) {
            const currentMap = leerCacheFotosSupervisores();
            if (urlLimpia) currentMap[nomKey] = urlLimpia;
            else delete currentMap[nomKey];
            guardarCacheFotosSupervisores(currentMap);
        }
        _adminRosterCache = null;

        return {
            photoUrl: urlLimpia,
            supervisorId: supId,
            linkedUid: uidObjetivo,
            esPropio: Boolean(uidObjetivo && uidObjetivo === adminUser.uid)
        };
    }

    async function subirYGuardarFotoPerfilParaUsuario({ supervisorId = '', linkedUid = '', nombre = '', file } = {}) {
        const adminUser = await waitForAuthReady();
        if (!adminUser) throw new Error('Debes iniciar sesión como administrador.');
        const esAdmin = await verificarEsAdmin(adminUser);
        if (!esAdmin) throw new Error('Solo los administradores pueden editar fotos del equipo.');
        if (!file) throw new Error('Selecciona una imagen válida.');

        const endpoint = window.PIBRISA_ENDPOINTS && window.PIBRISA_ENDPOINTS.SUPERVISION_ENVIAR;
        if (!endpoint) throw new Error('No se encontró el servicio de carga de imágenes.');

        const dataUrl = await procesarAvatarCuadradoDataUrl(file, 256, 0.84);
        const tag = String(linkedUid || supervisorId || nombre || 'usr').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 36) || 'usr';
        const nombreArchivo = `AVATAR_${tag}_${Date.now()}.jpg`;

        const resp = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({
                action: 'subirFotoEvidencia',
                proyecto: '_Perfiles',
                nombreArchivo: nombreArchivo,
                fotoBase64: dataUrl
            })
        });
        const json = await resp.json().catch(() => null);
        const uploadedUrl = json && json.status === 'success' && json.data && json.data.url
            ? String(json.data.url).trim()
            : '';
        if (!uploadedUrl) {
            throw new Error((json && json.message) || 'No se pudo subir la foto. Intenta de nuevo.');
        }

        return await actualizarFotoPerfilUsuarioAdmin({
            supervisorId,
            linkedUid,
            nombre,
            photoUrl: uploadedUrl
        });
    }

    // =========================================================================
    // PORTAL DE CLIENTES (GESTIÓN ADMIN + AUTENTICACIÓN Y CONSULTA SCOPED)
    // =========================================================================
    let _adminClientesCache = null;
    let _adminClientesCacheAt = 0;

    function mapDocClienteAcceso(d) {
        const x = typeof d.data === 'function' ? (d.data() || {}) : (d || {});
        return {
            id: d.id || x.email || '',
            email: normalizarEmail(x.email || d.id || ''),
            nombre: truncar(x.nombre || '', 100),
            empresa: truncar(x.empresa || '', 120),
            proyecto: truncar(x.proyecto || '', 120),
            ubicacion: truncar(x.ubicacion || '', 160),
            subUbicacion: truncar(x.subUbicacion || '', 160),
            estado: x.estado === 'Deshabilitado' ? 'Deshabilitado' : 'Activo',
            linkedUid: truncar(x.linkedUid || '', 128),
            updatedAtMs: extraerUpdatedAtMs(x.updatedAt) || extraerUpdatedAtMs(x.createdAt) || 0
        };
    }

    async function listarClientesAdmin(forzarRed = true) {
        await ensureInit();
        if (!forzarRed && Array.isArray(_adminClientesCache) && (Date.now() - _adminClientesCacheAt) < 60000) {
            return [..._adminClientesCache];
        }
        const path = 'sup_clientes_accesos';
        try {
            const snap = await sdk.getDocs(sdk.query(sdk.collection(db, path), sdk.limit(300)));
            const lista = snap.docs
                .map(mapDocClienteAcceso)
                .sort((a, b) => (a.proyecto || '').localeCompare(b.proyecto || '', 'es') || (a.nombre || '').localeCompare(b.nombre || '', 'es'));
            _adminClientesCache = lista;
            _adminClientesCacheAt = Date.now();
            return lista;
        } catch (err) {
            handleFirestoreError(err, OperationType.LIST, path);
        }
    }

    async function agregarClienteAdmin({
        nombre = '',
        empresa = '',
        email = '',
        passwordInicial = '',
        proyecto = '',
        ubicacion = '',
        subUbicacion = ''
    } = {}) {
        await ensureInit();
        const nombreLimpio = truncar(nombre, 100);
        const empresaLimpia = truncar(empresa, 120);
        const emailNorm = normalizarEmail(email);
        const proyectoLimpio = truncar(proyecto, 120);
        const ubicacionLimpia = truncar(ubicacion, 160);
        const subUbicacionLimpia = ubicacionLimpia ? truncar(subUbicacion, 160) : '';
        const pass = String(passwordInicial || '');

        if (nombreLimpio.length < 2) throw new Error('Ingresa el nombre del contacto (mínimo 2 caracteres).');
        if (!esEmailValido(emailNorm)) throw new Error('Ingresa un correo electrónico válido (cualquier dominio).');
        if (proyectoLimpio.length < 2) throw new Error('Selecciona el proyecto asignado al cliente.');
        if (pass.length < 6) throw new Error('Define una contraseña inicial de al menos 6 caracteres para el cliente.');
        if (esEmailAdminBootstrap(emailNorm)) {
            throw new Error('Ese correo pertenece a un administrador interno y no puede registrarse como cliente.');
        }

        const path = `sup_clientes_accesos/${emailNorm}`;
        try {
            const [existCliente, existSup] = await Promise.all([
                sdk.getDoc(sdk.doc(db, 'sup_clientes_accesos', emailNorm)),
                sdk.getDoc(sdk.doc(db, 'sup_accesos', emailNorm))
            ]);
            if (existCliente.exists()) {
                throw new Error('Ese correo ya está registrado en el Portal de Clientes.');
            }
            if (existSup.exists()) {
                throw new Error('Ese correo ya está registrado como supervisor interno.');
            }

            const provisionRes = await provisionarCuentaSupervisorAdmin({
                email: emailNorm,
                password: pass,
                nombre: nombreLimpio
            });

            await sdk.setDoc(sdk.doc(db, 'sup_clientes_accesos', emailNorm), {
                email: emailNorm,
                nombre: nombreLimpio,
                empresa: empresaLimpia,
                proyecto: proyectoLimpio,
                ubicacion: ubicacionLimpia,
                subUbicacion: subUbicacionLimpia,
                estado: 'Activo',
                linkedUid: (provisionRes && provisionRes.uid) || '',
                createdAt: sdk.serverTimestamp(),
                updatedAt: sdk.serverTimestamp()
            });

            const lista = await listarClientesAdmin(true);
            return { clientes: lista, provision: provisionRes };
        } catch (err) {
            if (/correo|contraseña|nombre|proyecto|registrado|administrador|supervisor/i.test(String(err.message || ''))) throw err;
            handleFirestoreError(err, OperationType.CREATE, path);
        }
    }

    async function actualizarClienteAdmin({
        emailActual = '',
        emailNuevo = '',
        nombre = '',
        empresa = '',
        proyecto = '',
        ubicacion = '',
        subUbicacion = '',
        passwordInicial = '',
        estado = 'Activo'
    } = {}) {
        await ensureInit();
        const viejoNorm = normalizarEmail(emailActual);
        const nuevoNorm = normalizarEmail(emailNuevo || emailActual);
        const nombreLimpio = truncar(nombre, 100);
        const empresaLimpia = truncar(empresa, 120);
        const proyectoLimpio = truncar(proyecto, 120);
        const ubicacionLimpia = truncar(ubicacion, 160);
        const subUbicacionLimpia = ubicacionLimpia ? truncar(subUbicacion, 160) : '';
        const estadoNorm = estado === 'Deshabilitado' ? 'Deshabilitado' : 'Activo';
        const pass = String(passwordInicial || '');

        if (!esEmailValido(viejoNorm) || !esEmailValido(nuevoNorm)) {
            throw new Error('Ingresa un correo electrónico válido.');
        }
        if (nombreLimpio.length < 2) throw new Error('Ingresa un nombre válido (mínimo 2 caracteres).');
        if (proyectoLimpio.length < 2) throw new Error('Selecciona el proyecto asignado.');
        if (pass && pass.length < 6) throw new Error('La contraseña inicial debe tener al menos 6 caracteres.');

        const path = `sup_clientes_accesos/${nuevoNorm}`;
        try {
            if (nuevoNorm !== viejoNorm) {
                const [existNuevo, existSup] = await Promise.all([
                    sdk.getDoc(sdk.doc(db, 'sup_clientes_accesos', nuevoNorm)),
                    sdk.getDoc(sdk.doc(db, 'sup_accesos', nuevoNorm))
                ]);
                if (existNuevo.exists()) throw new Error('El nuevo correo ya está asignado a otro cliente.');
                if (existSup.exists()) throw new Error('El nuevo correo ya pertenece a un supervisor interno.');
            }

            let provisionRes = null;
            if (pass) {
                provisionRes = await provisionarCuentaSupervisorAdmin({
                    email: nuevoNorm,
                    password: pass,
                    nombre: nombreLimpio
                });
            }

            const batch = sdk.writeBatch(db);
            if (nuevoNorm !== viejoNorm) {
                batch.delete(sdk.doc(db, 'sup_clientes_accesos', viejoNorm));
                batch.set(sdk.doc(db, 'sup_clientes_accesos', nuevoNorm), {
                    email: nuevoNorm,
                    nombre: nombreLimpio,
                    empresa: empresaLimpia,
                    proyecto: proyectoLimpio,
                    ubicacion: ubicacionLimpia,
                    subUbicacion: subUbicacionLimpia,
                    estado: estadoNorm,
                    linkedUid: (provisionRes && provisionRes.uid) || '',
                    createdAt: sdk.serverTimestamp(),
                    updatedAt: sdk.serverTimestamp()
                });
            } else {
                const ref = sdk.doc(db, 'sup_clientes_accesos', nuevoNorm);
                const snap = await sdk.getDoc(ref);
                const linkedUidPrev = snap.exists() ? String(snap.data()?.linkedUid || '') : '';
                batch.update(ref, {
                    nombre: nombreLimpio,
                    empresa: empresaLimpia,
                    proyecto: proyectoLimpio,
                    ubicacion: ubicacionLimpia,
                    subUbicacion: subUbicacionLimpia,
                    estado: estadoNorm,
                    linkedUid: (provisionRes && provisionRes.uid) || linkedUidPrev,
                    updatedAt: sdk.serverTimestamp()
                });
            }
            await batch.commit();

            const lista = await listarClientesAdmin(true);
            return { clientes: lista, provision: provisionRes };
        } catch (err) {
            if (/correo|contraseña|nombre|proyecto|asignado|pertenece/i.test(String(err.message || ''))) throw err;
            handleFirestoreError(err, OperationType.WRITE, path);
        }
    }

    async function cambiarEstadoClienteAdmin({ email = '', estado = 'Activo' } = {}) {
        await ensureInit();
        const emailNorm = normalizarEmail(email);
        if (!esEmailValido(emailNorm)) throw new Error('Correo de cliente inválido.');
        const estadoNorm = estado === 'Deshabilitado' ? 'Deshabilitado' : 'Activo';
        const path = `sup_clientes_accesos/${emailNorm}`;
        try {
            await sdk.updateDoc(sdk.doc(db, 'sup_clientes_accesos', emailNorm), {
                estado: estadoNorm,
                updatedAt: sdk.serverTimestamp()
            });
            const lista = await listarClientesAdmin(true);
            return { clientes: lista };
        } catch (err) {
            handleFirestoreError(err, OperationType.UPDATE, path);
        }
    }

    async function eliminarClienteAdmin({ email = '' } = {}) {
        await ensureInit();
        const emailNorm = normalizarEmail(email);
        if (!esEmailValido(emailNorm)) throw new Error('Correo de cliente inválido.');
        const path = `sup_clientes_accesos/${emailNorm}`;
        try {
            await sdk.deleteDoc(sdk.doc(db, 'sup_clientes_accesos', emailNorm));
            const lista = await listarClientesAdmin(true);
            return { clientes: lista };
        } catch (err) {
            handleFirestoreError(err, OperationType.DELETE, path);
        }
    }

    async function iniciarSesionClienteCorreo({ email = '', password = '' } = {}) {
        await ensureInit();
        const emailLimpio = normalizarEmail(email);
        const pass = String(password || '');
        if (!esEmailValido(emailLimpio)) {
            throw new Error('Ingresa un correo electrónico válido.');
        }
        if (pass.length < 6) {
            throw new Error('Ingresa tu contraseña (mínimo 6 caracteres).');
        }

        let cred;
        try {
            cred = await sdk.signInWithEmailAndPassword(auth, emailLimpio, pass);
        } catch (err) {
            throw new Error(traducirErrorAuth(err));
        }
        const user = cred && cred.user;
        if (!user) throw new Error('No se pudo iniciar sesión.');

        const acceso = await obtenerAccesoClientePorEmail(emailLimpio);
        if (!acceso) {
            await sdk.signOut(auth);
            throw new Error('Este correo no está autorizado en el Portal de Clientes. Solicita acceso a Pisos Brillantes.');
        }
        if (acceso.estado === 'Deshabilitado') {
            await sdk.signOut(auth);
            throw new Error('Tu acceso al Portal de Clientes está deshabilitado. Contacta al administrador.');
        }
        if (String(acceso.linkedUid || '') !== String(user.uid || '')) {
            try {
                await sdk.updateDoc(sdk.doc(db, 'sup_clientes_accesos', emailLimpio), {
                    linkedUid: user.uid,
                    updatedAt: sdk.serverTimestamp()
                });
            } catch (e) {}
        }

        return {
            uid: user.uid,
            role: 'cliente',
            email: emailLimpio,
            nombre: truncar(acceso.nombre || user.displayName || 'Cliente', 100),
            empresa: truncar(acceso.empresa || '', 120),
            proyecto: truncar(acceso.proyecto || '', 120),
            ubicacion: truncar(acceso.ubicacion || '', 160),
            subUbicacion: truncar(acceso.subUbicacion || '', 160),
            estado: 'Activo'
        };
    }

    async function resolverSesionClienteActualFirebase() {
        const user = await waitForAuthReady();
        if (!user || !user.email) return null;
        const emailLimpio = normalizarEmail(user.email);
        const acceso = await obtenerAccesoClientePorEmail(emailLimpio);
        if (acceso && acceso.estado === 'Activo') {
            return {
                uid: user.uid,
                role: 'cliente',
                email: emailLimpio,
                nombre: truncar(acceso.nombre || user.displayName || 'Cliente', 100),
                empresa: truncar(acceso.empresa || '', 120),
                proyecto: truncar(acceso.proyecto || '', 120),
                ubicacion: truncar(acceso.ubicacion || '', 160),
                subUbicacion: truncar(acceso.subUbicacion || '', 160),
                estado: 'Activo'
            };
        }
        // Si está logueado como admin o supervisor interno en otra pestaña, no cerrarle su sesión interna;
        // devolver un indicador para que el Portal de Clientes muestre el acceso sin destruir su sesión interna.
        const esAdmin = await verificarEsAdmin(user);
        const accesoSup = esAdmin ? null : await obtenerAccesoPorEmail(emailLimpio);
        const accesoCH = (esAdmin || accesoSup) ? null : await obtenerAccesoCapitalHumanoPorEmail(emailLimpio);
        if (esAdmin || (accesoSup && accesoSup.estado === 'Activo') || (accesoCH && accesoCH.estado === 'Activo')) {
            return {
                role: 'interno',
                email: emailLimpio,
                nombre: user.displayName || (accesoSup && accesoSup.nombre) || (accesoCH && accesoCH.nombre) || 'Usuario interno'
            };
        }
        try { await sdk.signOut(auth); } catch (e) {}
        return null;
    }

    // =========================================================================
    // CAPITAL HUMANO (GESTIÓN ADMIN — ACCESO DE CONSULTA EN GESTIÓN DE EMPLEADOS)
    // =========================================================================
    let _adminCapitalHumanoCache = null;
    let _adminCapitalHumanoCacheAt = 0;

    function mapDocCapitalHumanoAcceso(d) {
        const x = typeof d.data === 'function' ? (d.data() || {}) : (d || {});
        return {
            id: d.id || x.email || '',
            email: normalizarEmail(x.email || d.id || ''),
            nombre: truncar(x.nombre || '', 100),
            puesto: truncar(x.puesto || '', 120),
            estado: x.estado === 'Deshabilitado' ? 'Deshabilitado' : 'Activo',
            linkedUid: truncar(x.linkedUid || '', 128),
            photoUrl: truncar(x.photoUrl || '', 500),
            updatedAtMs: extraerUpdatedAtMs(x.updatedAt) || extraerUpdatedAtMs(x.createdAt) || 0
        };
    }

    async function listarCapitalHumanoAdmin(forzarRed = true) {
        await ensureInit();
        if (!forzarRed && Array.isArray(_adminCapitalHumanoCache) && (Date.now() - _adminCapitalHumanoCacheAt) < 60000) {
            return [..._adminCapitalHumanoCache];
        }
        const path = 'sup_capital_humano_accesos';
        try {
            const snap = await sdk.getDocs(sdk.query(sdk.collection(db, path), sdk.limit(300)));
            const lista = snap.docs
                .map(mapDocCapitalHumanoAcceso)
                .sort((a, b) => (a.nombre || '').localeCompare(b.nombre || '', 'es'));
            _adminCapitalHumanoCache = lista;
            _adminCapitalHumanoCacheAt = Date.now();
            return lista;
        } catch (err) {
            handleFirestoreError(err, OperationType.LIST, path);
        }
    }

    async function agregarCapitalHumanoAdmin({
        nombre = '',
        puesto = '',
        email = '',
        passwordInicial = ''
    } = {}) {
        await ensureInit();
        const nombreLimpio = truncar(nombre, 100);
        const puestoLimpio = truncar(puesto, 120);
        const emailNorm = normalizarEmail(email);
        const pass = String(passwordInicial || '');

        if (nombreLimpio.length < 2) throw new Error('Ingresa el nombre completo (mínimo 2 caracteres).');
        if (!esEmailValido(emailNorm)) throw new Error('Ingresa un correo electrónico válido.');
        if (pass.length < 6) throw new Error('Define una contraseña inicial de al menos 6 caracteres.');
        if (esEmailAdminBootstrap(emailNorm)) {
            throw new Error('Ese correo pertenece a un administrador interno.');
        }

        const path = `sup_capital_humano_accesos/${emailNorm}`;
        try {
            const [existCH, existSup, existCli] = await Promise.all([
                sdk.getDoc(sdk.doc(db, 'sup_capital_humano_accesos', emailNorm)),
                sdk.getDoc(sdk.doc(db, 'sup_accesos', emailNorm)),
                sdk.getDoc(sdk.doc(db, 'sup_clientes_accesos', emailNorm))
            ]);
            if (existCH.exists()) throw new Error('Ese correo ya está registrado en Capital Humano.');
            if (existSup.exists()) throw new Error('Ese correo ya está registrado como supervisor.');
            if (existCli.exists()) throw new Error('Ese correo ya está registrado en el Portal de Clientes.');

            const provisionRes = await provisionarCuentaSupervisorAdmin({
                email: emailNorm,
                password: pass,
                nombre: nombreLimpio
            });

            await sdk.setDoc(sdk.doc(db, 'sup_capital_humano_accesos', emailNorm), {
                email: emailNorm,
                nombre: nombreLimpio,
                puesto: puestoLimpio,
                estado: 'Activo',
                linkedUid: (provisionRes && provisionRes.uid) || '',
                createdAt: sdk.serverTimestamp(),
                updatedAt: sdk.serverTimestamp()
            });

            const lista = await listarCapitalHumanoAdmin(true);
            return { cuentas: lista, provision: provisionRes };
        } catch (err) {
            if (/correo|contraseña|nombre|registrado|administrador|supervisor|clientes/i.test(String(err.message || ''))) throw err;
            handleFirestoreError(err, OperationType.CREATE, path);
        }
    }

    async function actualizarCapitalHumanoAdmin({
        emailActual = '',
        emailNuevo = '',
        nombre = '',
        puesto = '',
        passwordInicial = '',
        estado = 'Activo'
    } = {}) {
        await ensureInit();
        const viejoNorm = normalizarEmail(emailActual);
        const nuevoNorm = normalizarEmail(emailNuevo || emailActual);
        const nombreLimpio = truncar(nombre, 100);
        const puestoLimpio = truncar(puesto, 120);
        const estadoNorm = estado === 'Deshabilitado' ? 'Deshabilitado' : 'Activo';
        const pass = String(passwordInicial || '');

        if (!esEmailValido(viejoNorm) || !esEmailValido(nuevoNorm)) {
            throw new Error('Ingresa un correo electrónico válido.');
        }
        if (nombreLimpio.length < 2) throw new Error('Ingresa un nombre válido (mínimo 2 caracteres).');
        if (pass && pass.length < 6) throw new Error('La contraseña inicial debe tener al menos 6 caracteres.');

        const path = `sup_capital_humano_accesos/${nuevoNorm}`;
        try {
            if (nuevoNorm !== viejoNorm) {
                const [existCH, existSup, existCli] = await Promise.all([
                    sdk.getDoc(sdk.doc(db, 'sup_capital_humano_accesos', nuevoNorm)),
                    sdk.getDoc(sdk.doc(db, 'sup_accesos', nuevoNorm)),
                    sdk.getDoc(sdk.doc(db, 'sup_clientes_accesos', nuevoNorm))
                ]);
                if (existCH.exists()) throw new Error('El nuevo correo ya está asignado a otra cuenta de Capital Humano.');
                if (existSup.exists()) throw new Error('El nuevo correo ya pertenece a un supervisor.');
                if (existCli.exists()) throw new Error('El nuevo correo ya pertenece al Portal de Clientes.');
            }

            let provisionRes = null;
            if (pass) {
                provisionRes = await provisionarCuentaSupervisorAdmin({
                    email: nuevoNorm,
                    password: pass,
                    nombre: nombreLimpio
                });
            }

            const batch = sdk.writeBatch(db);
            if (nuevoNorm !== viejoNorm) {
                const viejoRef = sdk.doc(db, 'sup_capital_humano_accesos', viejoNorm);
                const viejoSnap = await sdk.getDoc(viejoRef).catch(() => null);
                const prevPhoto = viejoSnap && viejoSnap.exists() ? truncar(viejoSnap.data()?.photoUrl || '', 500) : '';
                batch.delete(viejoRef);
                const nuevoDoc = {
                    email: nuevoNorm,
                    nombre: nombreLimpio,
                    puesto: puestoLimpio,
                    estado: estadoNorm,
                    linkedUid: (provisionRes && provisionRes.uid) || '',
                    createdAt: sdk.serverTimestamp(),
                    updatedAt: sdk.serverTimestamp()
                };
                if (prevPhoto) nuevoDoc.photoUrl = prevPhoto;
                batch.set(sdk.doc(db, 'sup_capital_humano_accesos', nuevoNorm), nuevoDoc);
            } else {
                const ref = sdk.doc(db, 'sup_capital_humano_accesos', nuevoNorm);
                const snap = await sdk.getDoc(ref);
                const linkedUidPrev = snap.exists() ? String(snap.data()?.linkedUid || '') : '';
                batch.update(ref, {
                    nombre: nombreLimpio,
                    puesto: puestoLimpio,
                    estado: estadoNorm,
                    linkedUid: (provisionRes && provisionRes.uid) || linkedUidPrev,
                    updatedAt: sdk.serverTimestamp()
                });
            }
            await batch.commit();

            const lista = await listarCapitalHumanoAdmin(true);
            return { cuentas: lista, provision: provisionRes };
        } catch (err) {
            if (/correo|contraseña|nombre|asignado|pertenece/i.test(String(err.message || ''))) throw err;
            handleFirestoreError(err, OperationType.WRITE, path);
        }
    }

    async function cambiarEstadoCapitalHumanoAdmin({ email = '', estado = 'Activo' } = {}) {
        await ensureInit();
        const emailNorm = normalizarEmail(email);
        if (!esEmailValido(emailNorm)) throw new Error('Correo inválido.');
        const estadoNorm = estado === 'Deshabilitado' ? 'Deshabilitado' : 'Activo';
        const path = `sup_capital_humano_accesos/${emailNorm}`;
        try {
            await sdk.updateDoc(sdk.doc(db, 'sup_capital_humano_accesos', emailNorm), {
                estado: estadoNorm,
                updatedAt: sdk.serverTimestamp()
            });
            const lista = await listarCapitalHumanoAdmin(true);
            return { cuentas: lista };
        } catch (err) {
            handleFirestoreError(err, OperationType.UPDATE, path);
        }
    }

    async function eliminarCapitalHumanoAdmin({ email = '' } = {}) {
        await ensureInit();
        const emailNorm = normalizarEmail(email);
        if (!esEmailValido(emailNorm)) throw new Error('Correo inválido.');
        const path = `sup_capital_humano_accesos/${emailNorm}`;
        try {
            await sdk.deleteDoc(sdk.doc(db, 'sup_capital_humano_accesos', emailNorm));
            const lista = await listarCapitalHumanoAdmin(true);
            return { cuentas: lista };
        } catch (err) {
            handleFirestoreError(err, OperationType.DELETE, path);
        }
    }

    const CLIENT_PORTAL_CACHE_TTL_MS = 30 * 60 * 1000;

    async function consultarDatosPortalCliente(clienteSesion, { forzarRed = false } = {}) {
        const user = await waitForAuthReady();
        if (!user || !clienteSesion || clienteSesion.role !== 'cliente' || !clienteSesion.proyecto) {
            return { reportes: [], hallazgos: [], fromCache: false };
        }
        const cacheKey = `client_${user.uid}_${clienteSesion.proyecto}_${clienteSesion.ubicacion || 'ALL'}_${clienteSesion.subUbicacion || 'ALL'}`;
        if (!forzarRed) {
            const cached = await leerBucket(cacheKey);
            if (cached && cached.savedAt && (Date.now() - cached.savedAt) < CLIENT_PORTAL_CACHE_TTL_MS) {
                const countOps = (cached.reportes?.length || 0) + (cached.hallazgos?.length || 0);
                if (countOps > 0) registrarOperacionFirebase({ ahorroCache: countOps });
                return {
                    reportes: Array.isArray(cached.reportes) ? cached.reportes : [],
                    hallazgos: Array.isArray(cached.hallazgos) ? cached.hallazgos : [],
                    fromCache: true,
                    savedAt: cached.savedAt
                };
            }
        }

        const repFilters = [
            sdk.where('eliminado', '==', false),
            sdk.where('proyecto', '==', clienteSesion.proyecto)
        ];
        const halFilters = [
            sdk.where('proyecto', '==', clienteSesion.proyecto)
        ];
        if (clienteSesion.ubicacion) {
            repFilters.push(sdk.where('ubicacion', '==', clienteSesion.ubicacion));
            halFilters.push(sdk.where('ubicacion', '==', clienteSesion.ubicacion));
        }
        if (clienteSesion.subUbicacion) {
            repFilters.push(sdk.where('subUbicacion', '==', clienteSesion.subUbicacion));
            halFilters.push(sdk.where('subUbicacion', '==', clienteSesion.subUbicacion));
        }

        const [repSnap, halSnap] = await Promise.all([
            sdk.getDocs(sdk.query(sdk.collection(db, 'sup_reportes'), ...repFilters, sdk.limit(600))),
            sdk.getDocs(sdk.query(sdk.collection(db, 'sup_hallazgos'), ...halFilters, sdk.limit(600)))
        ]);

        const reportes = ordenarReportesDesc(
            repSnap.docs
                .map(mapDocReporte)
                .filter(r => !r.eliminado)
        );

        const hallazgos = halSnap.docs
            .map((d) => {
                const x = d.data() || {};
                return {
                    id: d.id,
                    idHallazgo: x.idHallazgo || d.id,
                    reporteId: x.reporteId || '',
                    supervisor: x.supervisor || '',
                    proyecto: x.proyecto || '',
                    ubicacion: x.ubicacion || '',
                    subUbicacion: x.subUbicacion || '',
                    area: x.area || 'General',
                    hallazgo: x.hallazgo || '',
                    observacion: x.observacion || '',
                    prioridad: x.prioridad || 'Media',
                    estado: x.estado || 'Abierto',
                    responsable: x.responsable || '',
                    fechaCreacion: x.fechaCreacion || '',
                    fechaCreacionIso: x.fechaCreacionIso || '',
                    hora: x.hora || '',
                    fechaLimite: x.fechaLimite || '',
                    fechaCierre: x.fechaCierre || '',
                    horasResolucion: x.horasResolucion !== undefined ? x.horasResolucion : null,
                    accionCorrectiva: x.accionCorrectiva || '',
                    cerradoPor: x.cerradoPor || '',
                    fotoAntesUrl: x.fotoAntesUrl || '',
                    fotoDespuesUrl: x.fotoDespuesUrl || '',
                    eliminado: Boolean(x.eliminado)
                };
            })
            .filter(h => !h.eliminado);
        ordenarHallazgosDesc(hallazgos);

        const savedAt = Date.now();
        await guardarBucket({ key: cacheKey, reportes, hallazgos, savedAt });
        return { reportes, hallazgos, fromCache: false, savedAt };
    }

    return {
        OperationType,
        ensureInit,
        waitForAuthReady,
        refrescarTokenSesion,
        onAuthChange,
        handleFirestoreError,
        traducirErrorAuth,
        esEmailValido,
        esEmailAdminBootstrap,
        esEmailSuperAdmin,
        iniciarSesionGoogle,
        iniciarSesionCorreo,
        activarCuentaAutorizada,
        registrarCuentaCorreo: activarCuentaAutorizada,
        provisionarCuentaSupervisorAdmin,
        cambiarPasswordPropia,
        tieneMetodoPasswordActual,
        verificarPasswordActual,
        reautenticarConGoogleActual,
        restablecerPasswordCorreo,
        completarRegistroSupervisor,
        resolverSesionActualFirebase,
        cerrarSesionGoogle,
        cerrarSesion: cerrarSesionGoogle,
        listarSupervisoresActivos,
        listarSupervisoresAdmin,
        agregarSupervisor,
        actualizarEmailSupervisor,
        cambiarEstadoSupervisor,
        cambiarRolSupervisor,
        eliminarSupervisor,
        listarClientesAdmin,
        agregarClienteAdmin,
        actualizarClienteAdmin,
        cambiarEstadoClienteAdmin,
        eliminarClienteAdmin,
        listarCapitalHumanoAdmin,
        agregarCapitalHumanoAdmin,
        actualizarCapitalHumanoAdmin,
        cambiarEstadoCapitalHumanoAdmin,
        eliminarCapitalHumanoAdmin,
        iniciarSesionClienteCorreo,
        resolverSesionClienteActualFirebase,
        consultarDatosPortalCliente,
        suscribirProgramaciones,
        consultarProgramacionesMes,
        guardarProgramacionesLote,
        editarProgramacionAdmin,
        cancelarProgramacion,
        marcarProgramacionRealizada,
        eliminarProgramacionAdmin,
        suscribirReportes,
        consultarReportesMes,
        consultarReportesAnio,
        estaAnioReportesEnCache,
        suscribirHallazgos,
        consultarHallazgos,
        invalidarCacheConsultas,
        guardarReporteYHallazgos,
        obtenerReportePorId,
        actualizarUrlReporte,
        actualizarFotosHallazgosDesdeDrive,
        actualizarHallazgo,
        repararSupervisorUidsHallazgosAdmin,
        eliminarHallazgoAdmin,
        moverHallazgoAPapelera,
        moverHallazgosAPapeleraLote,
        obtenerPapeleraHallazgos,
        restaurarHallazgoDePapelera,
        restaurarHallazgosDePapeleraLote,
        eliminarHallazgoDefinitivo,
        eliminarHallazgosDefinitivoLote,
        actualizarDestinoReporteAdmin,
        parseHoraASegundos,
        compararFechaHoraDesc,
        moverReporteAPapelera,
        moverReportesAPapeleraLote,
        obtenerPapeleraGeneral,
        restaurarReporteDePapelera,
        restaurarReportesDePapeleraLote,
        eliminarReporteDefinitivo,
        eliminarReportesDefinitivoLote,
        obtenerResumenMenuRapido,
        suscribirResumenMenuRapido,
        obtenerNombresAdministradores,
        ADMIN_SUPERVISOR_NAMES,
        importarHistoricoDesdeSheets,
        obtenerConfigEditor,
        guardarConfigEditor,
        listarHistorialEditor,
        eliminarVersionHistorialEditor,
        suscribirConfigEditor,
        sincronizarConfigCatalogos,
        obtenerPoliticaGps,
        guardarPoliticaGps,
        leerCachePoliticaGps,
        esSuperAdminPrincipal,
        obtenerPermisosAdminParaUsuario,
        obtenerPermisosAdmins,
        guardarPermisosAdmins,
        leerCachePermisosAdmins,
        listarAdministradoresDelegables,
        listarPerfilesGEParaPermisos,
        actualizarFotoPerfil,
        subirYGuardarFotoPerfil,
        actualizarFotoPerfilUsuarioAdmin,
        subirYGuardarFotoPerfilParaUsuario,
        leerCacheFotosSupervisores,
        leerCacheDirectorioUsuarios,
        obtenerMapaFotosSupervisores,
        TIPOS_ACTIVIDAD_AGENDA,
        obtenerResumenConsumoFirebase,
        forzarEnvioConsumoFirebase,
        registrarOperacionFirebase
    };
})();
