// =========================================================================
// SESIÓN DE SUPERVISORES (Pisos Brillantes — Firebase Auth + Firestore)
// Compartido entre Menú de Supervisión, Reporte, Programación, Hallazgos y Datos
// =========================================================================

window.SUPERVISION_AUTH = (function () {
    const STORAGE_KEY = 'pibrisa_sup_session_v2';
    const LOGOUT_PENDING_KEY = 'pibrisa_sup_logout_pending_v1';
    const SUPERVISORES_CACHE_KEY = 'pibrisa_sup_roster_v3';
    const PROYECTOS_CACHE_KEY = 'pibrisa_sup_proyectos_v2';
    let _authEpoch = 0;

    function getDefaultSupervisores() {
        return (window.SUPERVISION_CATALOGOS && Array.isArray(window.SUPERVISION_CATALOGOS.SUPERVISORES))
            ? [...window.SUPERVISION_CATALOGOS.SUPERVISORES]
            : [];
    }

    function escapeHtml(str) {
        return String(str === null || str === undefined ? '' : str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    const FALLBACK_ADMIN_SUPERVISOR_NAMES = ['Jeancarlo Zelaya'];

    function obtenerNombresAdminSiModoAdmin() {
        const sesion = getSession();
        if (!sesion || sesion.role !== 'admin') return [];
        if (window.SUPERVISION_FB && typeof window.SUPERVISION_FB.obtenerNombresAdministradores === 'function') {
            const lista = window.SUPERVISION_FB.obtenerNombresAdministradores();
            if (Array.isArray(lista) && lista.length) return lista;
        }
        return FALLBACK_ADMIN_SUPERVISOR_NAMES;
    }

    function aplicarAdminsSiCorresponde(listaBase) {
        const mapa = new Map();
        (Array.isArray(listaBase) ? listaBase : []).forEach(n => {
            const limpio = String(n || '').trim();
            if (limpio && !mapa.has(limpio.toLowerCase())) mapa.set(limpio.toLowerCase(), limpio);
        });
        obtenerNombresAdminSiModoAdmin().forEach(n => {
            const limpio = String(n || '').trim();
            if (limpio && !mapa.has(limpio.toLowerCase())) mapa.set(limpio.toLowerCase(), limpio);
        });
        return Array.from(mapa.values()).sort((a, b) => a.localeCompare(b, 'es'));
    }

    function getCachedSupervisores() {
        let base = getDefaultSupervisores();
        try {
            const raw = localStorage.getItem(SUPERVISORES_CACHE_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && Array.isArray(parsed.activos) && parsed.activos.length) {
                    base = parsed.activos;
                }
            }
        } catch (e) {}
        return aplicarAdminsSiCorresponde(base);
    }

    function setCachedSupervisores(activos) {
        try {
            if (!Array.isArray(activos)) return;
            const limpios = Array.from(new Set(activos.map(s => String(s || '').trim()).filter(Boolean)))
                .sort((a, b) => a.localeCompare(b, 'es'));
            localStorage.setItem(SUPERVISORES_CACHE_KEY, JSON.stringify({
                ts: Date.now(),
                activos: limpios
            }));
            const efectivos = aplicarAdminsSiCorresponde(limpios);
            try {
                window.dispatchEvent(new CustomEvent('pibrisa:supervisores-actualizados', {
                    detail: { activos: efectivos }
                }));
            } catch (e) {}
        } catch (e) {}
    }

    function getSupervisores() {
        return getCachedSupervisores();
    }

    function getCachedProyectos() {
        if (window.SUPERVISION_CATALOGOS && window.SUPERVISION_CATALOGOS.CONFIG_PROYECTOS && window.SUPERVISION_CATALOGOS.CONFIG_PROYECTOS.proyectos) {
            const listaLive = Object.keys(window.SUPERVISION_CATALOGOS.CONFIG_PROYECTOS.proyectos)
                .sort((a, b) => a.localeCompare(b, 'es'));
            if (listaLive.length > 0) return listaLive;
        }
        try {
            const raw = sessionStorage.getItem(PROYECTOS_CACHE_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && Array.isArray(parsed.proyectos) && parsed.proyectos.length > 0) {
                    return parsed.proyectos;
                }
            }
        } catch (e) {}
        return [];
    }

    function setCachedProyectos(proyectos) {
        try {
            if (!Array.isArray(proyectos) || proyectos.length === 0) return;
            sessionStorage.setItem(PROYECTOS_CACHE_KEY, JSON.stringify({ ts: Date.now(), proyectos }));
        } catch (e) {}
    }

    const PAGE_SNAP_PREFIX = 'pibrisa_sup_snap_v1_';

    function getPageSnapshotCache(key, maxAgeMs = 15 * 60 * 1000) {
        try {
            const raw = sessionStorage.getItem(PAGE_SNAP_PREFIX + key);
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            if (!parsed || typeof parsed.ts !== 'number') return null;
            if (maxAgeMs > 0 && (Date.now() - parsed.ts) > maxAgeMs) return null;
            return parsed.data;
        } catch (e) {
            return null;
        }
    }

    function setPageSnapshotCache(key, data) {
        try {
            sessionStorage.setItem(PAGE_SNAP_PREFIX + key, JSON.stringify({
                ts: Date.now(),
                data: data
            }));
        } catch (e) {}
    }

    function clearPageSnapshotCaches() {
        try {
            const keys = [];
            for (let i = 0; i < sessionStorage.length; i++) {
                const k = sessionStorage.key(i);
                if (k && (
                    k.startsWith(PAGE_SNAP_PREFIX) ||
                    k.startsWith('pibrisa_menu_summary_') ||
                    k.startsWith('pibrisa_datos_ses_v1:')
                )) {
                    keys.push(k);
                }
            }
            keys.forEach(k => sessionStorage.removeItem(k));
        } catch (e) {}
    }

    function getSessionSignature(ses) {
        if (!ses || !ses.uid) return '';
        return `${ses.uid}|${ses.role || ''}`;
    }

    function isLogoutPending() {
        try { return localStorage.getItem(LOGOUT_PENDING_KEY) === '1'; } catch (e) { return false; }
    }

    function setLogoutPending(pending) {
        try {
            if (pending) localStorage.setItem(LOGOUT_PENDING_KEY, '1');
            else localStorage.removeItem(LOGOUT_PENDING_KEY);
        } catch (e) {}
    }

    function getSession() {
        try {
            if (isLogoutPending()) return null;
            const raw = localStorage.getItem(STORAGE_KEY);
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            if (!parsed || !parsed.uid || !parsed.role || !parsed.supervisor) return null;
            return parsed;
        } catch (e) {
            return null;
        }
    }

    let _pageSessionSig = getSessionSignature(getSession());
    let _reloadingPorCambioSesion = false;

    function syncPageSessionSignature() {
        _pageSessionSig = getSessionSignature(getSession());
    }

    function saveSession(data) {
        try {
            if (!data || !data.uid) return;
            const prev = getSession();
            const prevSig = getSessionSignature(prev);
            const hasExplicitPhoto = Object.prototype.hasOwnProperty.call(data, 'photoUrl');
            const hasExplicitSuper = Object.prototype.hasOwnProperty.call(data, 'isSuperAdmin');
            const nextObj = {
                uid: data.uid,
                token: data.token || `fb:${data.uid}`,
                role: data.role,
                isSuperAdmin: hasExplicitSuper
                    ? Boolean(data.isSuperAdmin)
                    : Boolean(prev && prev.uid === data.uid && prev.isSuperAdmin),
                isCapitalHumano: data.role === 'capital_humano' || Boolean(data.isCapitalHumano),
                supervisor: data.supervisor,
                displayName: data.displayName || data.supervisor,
                puesto: data.puesto || '',
                email: data.email || '',
                photoUrl: hasExplicitPhoto
                    ? String(data.photoUrl || '')
                    : ((prev && prev.uid === data.uid && prev.photoUrl) ? String(prev.photoUrl) : '')
            };
            const nextSig = getSessionSignature(nextObj);
            if (prevSig && prevSig !== nextSig) {
                clearPageSnapshotCaches();
            }
            const serialized = JSON.stringify(nextObj);
            localStorage.setItem(STORAGE_KEY, serialized);
            try { sessionStorage.removeItem(STORAGE_KEY); } catch (e) {}
            _pageSessionSig = nextSig;
        } catch (e) {}
    }

    function updateSessionPhotoUrl(photoUrl) {
        const cur = getSession();
        if (!cur || !cur.uid) return null;
        const next = { ...cur, photoUrl: String(photoUrl || '') };
        saveSession(next);
        try {
            window.dispatchEvent(new CustomEvent('pibrisa:sesion-cambiada', { detail: { session: next } }));
        } catch (e) {}
        return next;
    }

    function clearLocalSessionData() {
        try {
            localStorage.removeItem(STORAGE_KEY);
            sessionStorage.removeItem(STORAGE_KEY);
            localStorage.removeItem(SUPERVISORES_CACHE_KEY);
            localStorage.removeItem('pibrisa_sup_photos_v1');
            localStorage.removeItem('pibrisa_sup_dir_v1');
            clearPageSnapshotCaches();
            _pageSessionSig = '';
        } catch (e) {}
    }

    function clearSession() {
        _authEpoch++;
        setLogoutPending(true);
        clearLocalSessionData();
        if (window.SUPERVISION_FB && typeof window.SUPERVISION_FB.cerrarSesionGoogle === 'function') {
            window.SUPERVISION_FB.cerrarSesionGoogle()
                .then(() => { setLogoutPending(false); })
                .catch(() => {});
        }
    }

    async function cerrarSesionCompleta() {
        _authEpoch++;
        setLogoutPending(true);
        clearLocalSessionData();
        if (window.SUPERVISION_FB && typeof window.SUPERVISION_FB.cerrarSesionGoogle === 'function') {
            try {
                await window.SUPERVISION_FB.cerrarSesionGoogle();
                setLogoutPending(false);
            } catch (e) {
                console.warn('Error al cerrar sesión en Firebase (se reintentará al volver):', e);
            }
        } else {
            setLogoutPending(false);
        }
        clearLocalSessionData();
    }

    async function ensureFirebaseSession() {
        if (!window.SUPERVISION_FB) return getSession();
        const myEpoch = _authEpoch;
        if (isLogoutPending()) {
            clearLocalSessionData();
            try {
                if (typeof navigator === 'undefined' || navigator.onLine !== false) {
                    if (typeof window.SUPERVISION_FB.cerrarSesionGoogle === 'function') {
                        await window.SUPERVISION_FB.cerrarSesionGoogle();
                    }
                    if (myEpoch === _authEpoch) setLogoutPending(false);
                }
            } catch (e) {}
            return null;
        }
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            return getSession();
        }
        try {
            const fbSes = await window.SUPERVISION_FB.resolverSesionActualFirebase();
            if (myEpoch !== _authEpoch || isLogoutPending()) {
                return null;
            }
            if (fbSes && fbSes.uid) {
                saveSession(fbSes);
                if (fbSes.role !== 'capital_humano' && fbSes.role !== 'cliente') {
                    if (typeof window.SUPERVISION_FB.sincronizarConfigCatalogos === 'function') {
                        window.SUPERVISION_FB.sincronizarConfigCatalogos().catch(() => {});
                    }
                    if (typeof window.SUPERVISION_FB.obtenerPoliticaGps === 'function') {
                        window.SUPERVISION_FB.obtenerPoliticaGps(false).catch(() => {});
                    }
                }
                return getSession();
            }
            clearLocalSessionData();
            return null;
        } catch (err) {
            console.warn('Error verificando sesión Firebase (conservando sesión local si existe):', err);
            const sesionLocal = getSession();
            if (sesionLocal && sesionLocal.uid) return sesionLocal;
            return null;
        }
    }

    function esPaginaMenuSupervision() {
        try {
            const p = decodeURIComponent(window.location.pathname || '');
            return /Pag\s*-\s*Reporte\s*de\s*Supervisi/i.test(p) || /(?:^|\/)(?:index\.html)?$/i.test(p);
        } catch (e) {
            return false;
        }
    }

    function manejarDesfaseSesion(actualSig) {
        if (_reloadingPorCambioSesion) return;
        clearPageSnapshotCaches();
        if (esPaginaMenuSupervision()) {
            _pageSessionSig = actualSig;
            try {
                window.dispatchEvent(new CustomEvent('pibrisa:sesion-cambiada', {
                    detail: { session: getSession() }
                }));
            } catch (e) {}
            return;
        }
        _reloadingPorCambioSesion = true;
        if (!actualSig) {
            window.location.replace('index.html');
        } else {
            window.location.reload();
        }
    }

    function verificarIntegridadSesionPagina(desdeBfcache) {
        if (_reloadingPorCambioSesion) return;
        const actualSig = getSessionSignature(getSession());
        if (actualSig !== _pageSessionSig) {
            manejarDesfaseSesion(actualSig);
            return;
        }
        if (desdeBfcache && (typeof navigator === 'undefined' || navigator.onLine !== false) && window.SUPERVISION_FB && typeof window.SUPERVISION_FB.resolverSesionActualFirebase === 'function') {
            const myEpoch = _authEpoch;
            if (isLogoutPending()) {
                clearLocalSessionData();
                manejarDesfaseSesion('');
                return;
            }
            window.SUPERVISION_FB.resolverSesionActualFirebase().then((fbSes) => {
                if (_reloadingPorCambioSesion || myEpoch !== _authEpoch || isLogoutPending()) return;
                const fbSig = getSessionSignature(fbSes);
                if (fbSig !== _pageSessionSig) {
                    if (fbSes && fbSes.uid) {
                        saveSession(fbSes);
                    } else {
                        clearLocalSessionData();
                    }
                    manejarDesfaseSesion(fbSig);
                }
            }).catch(() => {});
        }
    }

    window.addEventListener('pageshow', (ev) => {
        verificarIntegridadSesionPagina(Boolean(ev && ev.persisted));
    });
    window.addEventListener('storage', (ev) => {
        if (ev && ev.key === STORAGE_KEY) {
            verificarIntegridadSesionPagina(false);
        }
    });
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
            verificarIntegridadSesionPagina(false);
        }
    });

    async function iniciarSesionGoogle({ supervisorSeleccionado = '' } = {}) {
        if (!window.SUPERVISION_FB) {
            throw new Error('Firebase no está disponible en esta página.');
        }
        setLogoutPending(false);
        _authEpoch++;
        const res = await window.SUPERVISION_FB.iniciarSesionGoogle({ supervisorSeleccionado });
        saveSession(res);
        return getSession();
    }

    async function mostrarAvisoVerificacionAdmin(email) {
        await Swal.fire({
            icon: 'info',
            title: 'Verifica tu correo corporativo',
            html: `
                <div style="text-align:left; font-size:0.92rem; line-height:1.5;">
                    <p style="margin:0 0 10px;">
                        Enviamos un enlace de verificación a <strong>${escapeHtml(email || '')}</strong> para activar tus permisos de <strong>Administrador</strong>.
                    </p>
                    <p style="margin:0; color:#64748b;">
                        Abre el correo (revisa también Correo no deseado / Spam), haz clic en el enlace y luego vuelve a iniciar sesión aquí.
                    </p>
                </div>
            `,
            confirmButtonText: 'Entendido',
            confirmButtonColor: '#2563eb'
        });
    }

    async function iniciarSesionCorreo({ email = '', password = '' } = {}) {
        if (!window.SUPERVISION_FB) {
            throw new Error('Firebase no está disponible en esta página.');
        }
        setLogoutPending(false);
        _authEpoch++;
        const res = await window.SUPERVISION_FB.iniciarSesionCorreo({ email, password });
        if (res && res.needsEmailVerification) {
            await mostrarAvisoVerificacionAdmin(res.email);
            return null;
        }
        saveSession(res);
        if (res && res.role !== 'capital_humano' && res.role !== 'cliente' && typeof window.SUPERVISION_FB.sincronizarConfigCatalogos === 'function') {
            window.SUPERVISION_FB.sincronizarConfigCatalogos(true).catch(() => {});
        }
        return getSession();
    }

    async function activarCuentaAutorizada({ email = '', password = '' } = {}) {
        if (!window.SUPERVISION_FB) {
            throw new Error('Firebase no está disponible en esta página.');
        }
        setLogoutPending(false);
        _authEpoch++;
        const res = await window.SUPERVISION_FB.activarCuentaAutorizada({ email, password });
        if (res && res.needsEmailVerification) {
            await mostrarAvisoVerificacionAdmin(res.email);
            return null;
        }
        saveSession(res);
        if (res && res.role !== 'capital_humano' && res.role !== 'cliente' && typeof window.SUPERVISION_FB.sincronizarConfigCatalogos === 'function') {
            window.SUPERVISION_FB.sincronizarConfigCatalogos(true).catch(() => {});
        }
        return getSession();
    }

    async function cambiarPasswordPropia({ passwordActual = '', passwordNueva = '' } = {}) {
        if (!window.SUPERVISION_FB) {
            throw new Error('Firebase no está disponible en esta página.');
        }
        return await window.SUPERVISION_FB.cambiarPasswordPropia({ passwordActual, passwordNueva });
    }

    async function restablecerPasswordCorreo(email) {
        if (!window.SUPERVISION_FB) {
            throw new Error('Firebase no está disponible en esta página.');
        }
        return await window.SUPERVISION_FB.restablecerPasswordCorreo(email);
    }

    async function cargarSupervisoresActivosAPI() {
        if (!window.SUPERVISION_FB) return getCachedSupervisores();
        try {
            const activos = await window.SUPERVISION_FB.listarSupervisoresActivos();
            if (Array.isArray(activos) && activos.length) {
                setCachedSupervisores(activos);
            }
            return getCachedSupervisores();
        } catch (e) {
            return getCachedSupervisores();
        }
    }

    async function obtenerSupervisoresAdminAPI() {
        if (!window.SUPERVISION_FB) return [];
        const lista = await window.SUPERVISION_FB.listarSupervisoresAdmin();
        setCachedSupervisores(lista.filter(s => s.estado === 'Activo').map(s => s.nombre));
        return lista;
    }

    async function agregarSupervisorAPI({ nombre, email = '', passwordInicial = '' }) {
        const data = await window.SUPERVISION_FB.agregarSupervisor({ nombre, email, passwordInicial });
        if (Array.isArray(data.supervisoresActivos)) setCachedSupervisores(data.supervisoresActivos);
        return data;
    }

    async function actualizarEmailSupervisorAPI({ id, nombre, nombreNuevo = '', emailActual = '', emailNuevo = '', passwordInicial = '', estado = 'Activo', linkedUid = '' }) {
        const data = await window.SUPERVISION_FB.actualizarEmailSupervisor({
            id, nombre, nombreNuevo, emailActual, emailNuevo, passwordInicial, estado, linkedUid
        });
        if (Array.isArray(data.supervisoresActivos)) setCachedSupervisores(data.supervisoresActivos);
        return data;
    }

    async function cambiarEstadoSupervisorAPI({ id, nombre, email = '', estado, linkedUid = '' }) {
        const data = await window.SUPERVISION_FB.cambiarEstadoSupervisor({ id, nombre, email, estado, linkedUid });
        if (Array.isArray(data.supervisoresActivos)) setCachedSupervisores(data.supervisoresActivos);
        return data;
    }

    async function cambiarRolSupervisorAPI({ id, nombre, email = '', rol = 'supervisor', linkedUid = '' }) {
        const data = await window.SUPERVISION_FB.cambiarRolSupervisor({ id, nombre, email, rol, linkedUid });
        if (Array.isArray(data.supervisoresActivos)) setCachedSupervisores(data.supervisoresActivos);
        return data;
    }

    async function eliminarSupervisorAPI({ id, nombre, email = '', linkedUid = '' }) {
        const data = await window.SUPERVISION_FB.eliminarSupervisor({ id, nombre, email, linkedUid });
        if (Array.isArray(data.supervisoresActivos)) setCachedSupervisores(data.supervisoresActivos);
        return data;
    }

    async function listarClientesAdminAPI() {
        if (!window.SUPERVISION_FB || typeof window.SUPERVISION_FB.listarClientesAdmin !== 'function') return [];
        return await window.SUPERVISION_FB.listarClientesAdmin();
    }

    async function agregarClienteAdminAPI(payload) {
        return await window.SUPERVISION_FB.agregarClienteAdmin(payload);
    }

    async function actualizarClienteAdminAPI(payload) {
        return await window.SUPERVISION_FB.actualizarClienteAdmin(payload);
    }

    async function cambiarEstadoClienteAdminAPI(payload) {
        return await window.SUPERVISION_FB.cambiarEstadoClienteAdmin(payload);
    }

    async function eliminarClienteAdminAPI(payload) {
        return await window.SUPERVISION_FB.eliminarClienteAdmin(payload);
    }

    async function listarCapitalHumanoAdminAPI() {
        if (!window.SUPERVISION_FB || typeof window.SUPERVISION_FB.listarCapitalHumanoAdmin !== 'function') return [];
        return await window.SUPERVISION_FB.listarCapitalHumanoAdmin();
    }

    async function agregarCapitalHumanoAdminAPI(payload) {
        return await window.SUPERVISION_FB.agregarCapitalHumanoAdmin(payload);
    }

    async function actualizarCapitalHumanoAdminAPI(payload) {
        return await window.SUPERVISION_FB.actualizarCapitalHumanoAdmin(payload);
    }

    async function cambiarEstadoCapitalHumanoAdminAPI(payload) {
        return await window.SUPERVISION_FB.cambiarEstadoCapitalHumanoAdmin(payload);
    }

    async function eliminarCapitalHumanoAdminAPI(payload) {
        return await window.SUPERVISION_FB.eliminarCapitalHumanoAdmin(payload);
    }

    function obtenerInicialesSup(nombre) {
        const partes = String(nombre || '').trim().split(/\s+/).filter(Boolean);
        if (!partes.length) return 'US';
        if (partes.length === 1) return partes[0].slice(0, 2).toUpperCase();
        return (partes[0][0] + partes[partes.length - 1][0]).toUpperCase();
    }

    async function abrirModalCambiarPassword() {
        const sesion = getSession();
        if (!sesion) return false;

        let cambiado = false;

        await Swal.fire({
            title: '',
            width: '440px',
            customClass: { popup: 'pb-swal-sheet' },
            html: `
                <div class="pb-modal-header">
                    <div class="pb-modal-head-left">
                        <span class="pb-modal-head-icon"><i class="fas fa-key"></i></span>
                        <div>
                            <h3 class="pb-modal-head-title">Cambiar mi contraseña</h3>
                            <p class="pb-modal-head-sub">${escapeHtml(sesion.email || sesion.supervisor)}</p>
                        </div>
                    </div>
                    <button type="button" class="pb-modal-close-btn" data-pb-close aria-label="Cerrar">
                        <i class="fas fa-times"></i>
                    </button>
                </div>
                <div class="pb-modal-body">
                    <div class="pb-sup-field">
                        <label for="pbPwdActual">Contraseña actual</label>
                        <div class="pb-sup-pwd-box">
                            <input id="pbPwdActual" class="pb-sup-input" type="password" autocomplete="current-password" placeholder="Ingresa tu contraseña actual">
                            <button type="button" class="pb-sup-eye-btn" data-eye="pbPwdActual" aria-label="Mostrar contraseña">
                                <i class="fas fa-eye"></i>
                            </button>
                        </div>
                    </div>

                    <div class="pb-sup-field">
                        <label for="pbPwdNueva">Nueva contraseña</label>
                        <div class="pb-sup-pwd-box">
                            <input id="pbPwdNueva" class="pb-sup-input" type="password" autocomplete="new-password" placeholder="Mínimo 6 caracteres">
                            <button type="button" class="pb-sup-eye-btn" data-eye="pbPwdNueva" aria-label="Mostrar contraseña">
                                <i class="fas fa-eye"></i>
                            </button>
                        </div>
                    </div>

                    <div class="pb-sup-field">
                        <label for="pbPwdConfirm">Confirmar nueva contraseña</label>
                        <div class="pb-sup-pwd-box">
                            <input id="pbPwdConfirm" class="pb-sup-input" type="password" autocomplete="new-password" placeholder="Repite la nueva contraseña">
                            <button type="button" class="pb-sup-eye-btn" data-eye="pbPwdConfirm" aria-label="Mostrar contraseña">
                                <i class="fas fa-eye"></i>
                            </button>
                        </div>
                    </div>

                    <div id="pbPwdMsg" class="pb-sup-alert" role="alert"></div>

                    <button type="button" id="pbBtnGuardarPwd" class="pb-sup-btn-primary pb-sup-btn-full">
                        <i class="fas fa-key"></i>
                        <span>Actualizar contraseña</span>
                    </button>

                    ${sesion.email ? `
                    <div style="text-align:center; margin-top:12px;">
                        <button type="button" id="pbBtnResetPwdLink" class="pb-sup-link-btn">
                            ¿No recuerdas tu contraseña actual? Enviar enlace a mi correo
                        </button>
                    </div>` : ''}
                </div>
            `,
            showConfirmButton: false,
            showCancelButton: false,
            didOpen: () => {
                const msgEl = document.getElementById('pbPwdMsg');
                const btnSave = document.getElementById('pbBtnGuardarPwd');
                const btnReset = document.getElementById('pbBtnResetPwdLink');

                document.querySelector('[data-pb-close]')?.addEventListener('click', () => Swal.close());

                function showMsg(texto, tipo = 'err') {
                    if (!msgEl) return;
                    msgEl.textContent = texto;
                    msgEl.style.display = 'block';
                    msgEl.classList.remove('is-ok', 'is-err');
                    msgEl.classList.add(tipo === 'ok' ? 'is-ok' : 'is-err');
                }

                document.querySelectorAll('button[data-eye]').forEach(btn => {
                    btn.addEventListener('click', () => {
                        const target = document.getElementById(btn.getAttribute('data-eye'));
                        if (!target) return;
                        const show = target.type === 'password';
                        target.type = show ? 'text' : 'password';
                        btn.innerHTML = show ? '<i class="fas fa-eye-slash"></i>' : '<i class="fas fa-eye"></i>';
                    });
                });

                btnReset?.addEventListener('click', async () => {
                    btnReset.disabled = true;
                    try {
                        await restablecerPasswordCorreo(sesion.email);
                        showMsg(`Enviamos un enlace de recuperación a ${sesion.email}. Revisa tu bandeja de entrada o Spam.`, 'ok');
                    } catch (err) {
                        showMsg(err?.message || 'No se pudo enviar el enlace.', 'err');
                    } finally {
                        btnReset.disabled = false;
                    }
                });

                btnSave?.addEventListener('click', async () => {
                    const actual = document.getElementById('pbPwdActual')?.value || '';
                    const nueva = document.getElementById('pbPwdNueva')?.value || '';
                    const confirm = document.getElementById('pbPwdConfirm')?.value || '';
                    if (!actual) {
                        showMsg('Ingresa tu contraseña actual.');
                        return;
                    }
                    if (nueva.length < 6) {
                        showMsg('La nueva contraseña debe tener al menos 6 caracteres.');
                        return;
                    }
                    if (nueva !== confirm) {
                        showMsg('La confirmación de la nueva contraseña no coincide.');
                        return;
                    }
                    if (nueva === actual) {
                        showMsg('La nueva contraseña debe ser diferente a la actual.');
                        return;
                    }

                    btnSave.disabled = true;
                    btnSave.innerHTML = '<i class="fas fa-spinner fa-spin"></i><span>Guardando...</span>';
                    try {
                        await cambiarPasswordPropia({ passwordActual: actual, passwordNueva: nueva });
                        cambiado = true;
                        Swal.close();
                    } catch (err) {
                        showMsg(err?.message || 'No se pudo cambiar la contraseña.', 'err');
                        btnSave.disabled = false;
                        btnSave.innerHTML = '<i class="fas fa-key"></i><span>Actualizar contraseña</span>';
                    }
                });

                setTimeout(() => document.getElementById('pbPwdActual')?.focus(), 60);
            }
        });

        if (cambiado) {
            await Swal.fire({
                icon: 'success',
                title: 'Contraseña actualizada',
                text: 'Tu nueva contraseña ya está activa.',
                confirmButtonColor: '#1d4ed8',
                timer: 2200,
                showConfirmButton: false
            });
        }
        return cambiado;
    }

    async function abrirModalLogin({ onSuccess, allowCancel = true } = {}) {
        let sesionResultado = null;
        let avisoVerificacionEmail = '';

        await Swal.fire({
            title: '',
            width: '440px',
            customClass: { popup: 'pb-swal-sheet' },
            html: `
                <div class="pb-modal-header">
                    <div class="pb-modal-head-left">
                        <span class="pb-modal-head-icon">
                            <img src="Imágenes/Icono.png" alt="Pisos Brillantes">
                        </span>
                        <div>
                            <h3 class="pb-modal-head-title">Iniciar sesión</h3>
                            <p class="pb-modal-head-sub">Accede con tu correo y contraseña autorizados</p>
                        </div>
                    </div>
                    ${allowCancel ? `
                    <button type="button" class="pb-modal-close-btn" data-pb-close aria-label="Cerrar">
                        <i class="fas fa-times"></i>
                    </button>` : ''}
                </div>
                <div class="pb-modal-body">
                    <div class="pb-sup-field">
                        <label for="pbModalEmail">Correo electrónico</label>
                        <input id="pbModalEmail" class="pb-sup-input" type="email" autocomplete="username" placeholder="usuario@grupomacdel.com">
                    </div>

                    <div class="pb-sup-field" style="margin-bottom:8px;">
                        <label for="pbModalPass">Contraseña</label>
                        <div class="pb-sup-pwd-box">
                            <input id="pbModalPass" class="pb-sup-input" type="password" autocomplete="current-password" placeholder="Ingresa tu contraseña">
                            <button type="button" id="pbModalTogglePass" class="pb-sup-eye-btn" aria-label="Mostrar u ocultar contraseña">
                                <i class="fas fa-eye"></i>
                            </button>
                        </div>
                    </div>

                    <div id="pbModalForgotWrap" style="text-align:right; margin-bottom:14px;">
                        <button type="button" id="pbBtnForgotPass" class="pb-sup-link-btn">
                            ¿Olvidaste tu contraseña?
                        </button>
                    </div>

                    <div id="pbModalAuthMsg" class="pb-sup-alert" role="alert"></div>

                    <button type="button" id="pbBtnEmailSubmitModal" class="pb-sup-btn-primary pb-sup-btn-full">
                        <i class="fas fa-sign-in-alt"></i>
                        <span>Ingresar</span>
                    </button>
                </div>
            `,
            showConfirmButton: false,
            showCancelButton: false,
            allowOutsideClick: allowCancel,
            didOpen: () => {
                const emailInput = document.getElementById('pbModalEmail');
                const passInput = document.getElementById('pbModalPass');
                const btnTogglePass = document.getElementById('pbModalTogglePass');
                const btnForgot = document.getElementById('pbBtnForgotPass');
                const btnSubmit = document.getElementById('pbBtnEmailSubmitModal');
                const msgEl = document.getElementById('pbModalAuthMsg');

                document.querySelector('[data-pb-close]')?.addEventListener('click', () => Swal.close());

                function showMsg(texto, tipo = 'err') {
                    if (!msgEl) return;
                    msgEl.textContent = texto;
                    msgEl.style.display = 'block';
                    msgEl.classList.remove('is-ok', 'is-err');
                    msgEl.classList.add(tipo === 'ok' ? 'is-ok' : 'is-err');
                }
                function hideMsg() {
                    if (msgEl) {
                        msgEl.style.display = 'none';
                        msgEl.textContent = '';
                        msgEl.classList.remove('is-ok', 'is-err');
                    }
                }

                btnTogglePass?.addEventListener('click', () => {
                    if (!passInput) return;
                    const mostrar = passInput.type === 'password';
                    passInput.type = mostrar ? 'text' : 'password';
                    btnTogglePass.innerHTML = mostrar
                        ? '<i class="fas fa-eye-slash"></i>'
                        : '<i class="fas fa-eye"></i>';
                });

                btnForgot?.addEventListener('click', async () => {
                    hideMsg();
                    const email = (emailInput?.value || '').trim();
                    if (!email || !email.includes('@')) {
                        showMsg('Escribe tu correo electrónico arriba y luego presiona "¿Olvidaste tu contraseña?".', 'err');
                        emailInput?.focus();
                        return;
                    }
                    btnForgot.disabled = true;
                    try {
                        await window.SUPERVISION_FB.restablecerPasswordCorreo(email);
                        showMsg(`Enviamos un enlace para restablecer tu contraseña a ${email}. Revisa tu bandeja de entrada o Spam.`, 'ok');
                    } catch (err) {
                        showMsg(err?.message || 'No se pudo enviar el correo de recuperación.', 'err');
                    } finally {
                        btnForgot.disabled = false;
                    }
                });

                async function ejecutarEmailAuth() {
                    hideMsg();
                    const email = (emailInput?.value || '').trim();
                    const password = passInput?.value || '';
                    if (!email || !email.includes('@')) {
                        showMsg('Ingresa tu correo electrónico.', 'err');
                        emailInput?.focus();
                        return;
                    }
                    if (password.length < 6) {
                        showMsg('La contraseña debe tener al menos 6 caracteres.', 'err');
                        passInput?.focus();
                        return;
                    }

                    btnSubmit.disabled = true;
                    btnSubmit.innerHTML = '<i class="fas fa-spinner fa-spin"></i><span>Verificando...</span>';

                    try {
                        setLogoutPending(false);
                        _authEpoch++;
                        const res = await window.SUPERVISION_FB.iniciarSesionCorreo({ email, password });

                        if (res && res.needsEmailVerification) {
                            avisoVerificacionEmail = res.email || email;
                            Swal.close();
                            return;
                        }
                        saveSession(res);
                        if (res && res.role !== 'capital_humano' && res.role !== 'cliente' && typeof window.SUPERVISION_FB.sincronizarConfigCatalogos === 'function') {
                            window.SUPERVISION_FB.sincronizarConfigCatalogos(true).catch(() => {});
                        }
                        sesionResultado = getSession();
                        Swal.close();
                    } catch (err) {
                        if (err && err.esCuentaCliente && msgEl) {
                            msgEl.innerHTML = `${escapeHtml(err.message)} <div style="margin-top:8px;"><a href="Portal de Clientes.html" style="display:inline-flex;align-items:center;gap:6px;padding:6px 12px;border-radius:8px;background:#1d4ed8;color:#fff;font-weight:700;font-size:0.78rem;text-decoration:none;"><i class="fas fa-arrow-up-right-from-square"></i><span>Ir al Portal de Clientes</span></a></div>`;
                            msgEl.style.display = 'block';
                            msgEl.classList.remove('is-ok');
                            msgEl.classList.add('is-err');
                        } else {
                            showMsg(err?.message || 'No se pudo iniciar sesión.', 'err');
                        }
                        btnSubmit.disabled = false;
                        btnSubmit.innerHTML = '<i class="fas fa-sign-in-alt"></i><span>Ingresar</span>';
                    }
                }

                btnSubmit?.addEventListener('click', ejecutarEmailAuth);
                passInput?.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter') { e.preventDefault(); ejecutarEmailAuth(); }
                });
                emailInput?.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter') { e.preventDefault(); passInput?.focus(); }
                });

                setTimeout(() => emailInput?.focus(), 60);
            }
        });

        if (avisoVerificacionEmail) {
            await mostrarAvisoVerificacionAdmin(avisoVerificacionEmail);
            return null;
        }

        if (sesionResultado) {
            if (typeof onSuccess === 'function') onSuccess(sesionResultado);
            return sesionResultado;
        }
        return null;
    }

    async function abrirModalGestionSupervisores({ onChanged } = {}) {
        const sesion = getSession();
        if (!sesion || sesion.role !== 'admin') return false;

        const esSuperAdmin = Boolean(
            sesion.isSuperAdmin ||
            (window.SUPERVISION_FB && typeof window.SUPERVISION_FB.esEmailSuperAdmin === 'function' && window.SUPERVISION_FB.esEmailSuperAdmin(sesion.email))
        );
        const esSuperAdminPrincipal = Boolean(
            (window.SUPERVISION_FB && typeof window.SUPERVISION_FB.esSuperAdminPrincipal === 'function')
                ? window.SUPERVISION_FB.esSuperAdminPrincipal(sesion.email)
                : esSuperAdmin
        );
        let rosterActual = [];
        let huboCambios = false;
        let confirmarDeleteId = '';
        let confirmarDeleteTimer = null;
        let editingId = '';
        let tabActiva = 'accesos';
        let permisosCargados = false;
        let permisosDirty = false;
        let mapaPermisosActual = {};
        let proyectosSupDisponibles = [];
        let perfilesGeDisponibles = [];

        await Swal.fire({
            title: '',
            width: '760px',
            customClass: { popup: 'pb-swal-sheet' },
            html: `
                <div class="pb-modal-header">
                    <div class="pb-modal-head-left">
                        <span class="pb-modal-head-icon"><i class="fas fa-users-cog"></i></span>
                        <div>
                            <h3 class="pb-modal-head-title">Accesos y permisos</h3>
                            <p class="pb-modal-head-sub">${esSuperAdminPrincipal ? 'Administra correos autorizados, roles y permisos detallados de administradores' : 'Controla quién tiene acceso autorizado al módulo de supervisión'}</p>
                        </div>
                    </div>
                    <button type="button" class="pb-modal-close-btn" data-pb-close aria-label="Cerrar">
                        <i class="fas fa-times"></i>
                    </button>
                </div>

                <div class="pb-modal-body">
                    ${esSuperAdminPrincipal ? `
                    <div class="pb-modal-tabs" role="tablist" aria-label="Secciones de accesos">
                        <button type="button" class="pb-modal-tab is-active" id="pbTabSupAccesos" role="tab" aria-selected="true" data-sup-tab="accesos">
                            <i class="fas fa-users"></i><span>Accesos autorizados</span>
                        </button>
                        <button type="button" class="pb-modal-tab" id="pbTabSupPermisos" role="tab" aria-selected="false" data-sup-tab="permisos">
                            <i class="fas fa-user-shield"></i><span>Permisos de administradores</span>
                        </button>
                    </div>` : ''}

                    <div id="pbPanelSupAccesos">
                        <div class="pb-sup-toolbar">
                            <div class="pb-sup-toolbar-meta">
                                <span class="pb-sup-kicker" style="margin:0;">Accesos y correos autorizados</span>
                                <span id="pbGestSupCount" class="pb-sup-list-count">Cargando...</span>
                            </div>
                            <button type="button" id="pbBtnToggleAddSup" class="pb-sup-btn-primary pb-sup-btn-sm">
                                <i class="fas fa-user-plus"></i>
                                <span>Agregar acceso</span>
                            </button>
                        </div>

                        <div id="pbAddSupWrap" class="pb-sup-section-card" style="display:none;">
                            <div class="pb-sup-form-head">
                                <span class="pb-sup-kicker" style="margin:0;">Nuevo acceso autorizado</span>
                                <button type="button" id="pbBtnCancelAddSup" class="pb-sup-link-btn" style="color:var(--sup-text-muted);">
                                    <i class="fas fa-times" style="margin-right:4px;"></i>Cancelar
                                </button>
                            </div>
                            <div class="pb-sup-grid-2">
                                <input id="pbNewSupNombre" class="pb-sup-input" type="text" maxlength="80" placeholder="Nombre completo">
                                <input id="pbNewSupEmail" class="pb-sup-input" type="email" maxlength="120" placeholder="Correo (ej. usuario@grupomacdel.com)">
                            </div>
                            <div class="pb-sup-grid-pass">
                                <div class="pb-sup-pwd-box">
                                    <input id="pbNewSupPass" class="pb-sup-input" type="password" maxlength="64" placeholder="Contraseña inicial (opcional, mín. 6 car.)">
                                    <button type="button" id="pbToggleNewSupPass" class="pb-sup-eye-btn" aria-label="Mostrar contraseña">
                                        <i class="fas fa-eye"></i>
                                    </button>
                                </div>
                                <button type="button" id="pbBtnAddSup" class="pb-sup-btn-primary">
                                    <i class="fas fa-check"></i>
                                    <span>Guardar</span>
                                </button>
                            </div>
                            <div class="pb-sup-hint">
                                Solo los correos registrados aquí pueden entrar. Si defines una contraseña inicial, el usuario entra directo y luego puede cambiarla.
                            </div>
                        </div>

                        <div id="pbGestSupMsg" class="pb-sup-alert" role="status"></div>

                        <div id="pbGestSupLista" class="pb-sup-list">
                            <div class="pb-sup-state-msg">
                                <i class="fas fa-spinner fa-spin" style="margin-right:6px;"></i>Por favor espera un momento...
                            </div>
                        </div>
                        <input type="file" id="pbAdminUserPhotoInput" accept="image/*" style="display:none;">
                    </div>

                    ${esSuperAdminPrincipal ? `
                    <div id="pbPanelSupPermisos" style="display:none;">
                        <div class="pb-perm-note">
                            <i class="fas fa-shield-halved" style="color:var(--sup-brand);margin-right:6px;"></i>
                            Tu perfil principal siempre mantiene acceso total. Configura qué módulos y qué proyectos puede ver cada administrador.
                        </div>
                        <div id="pbPermAdminsMsg" class="pb-sup-alert" role="status"></div>
                        <div id="pbPermAdminsLista" class="pb-perm-list">
                            <div class="pb-sup-state-msg">
                                <i class="fas fa-spinner fa-spin" style="margin-right:6px;"></i>Cargando administradores y proyectos...
                            </div>
                        </div>
                        <div class="pb-perm-footer" id="pbPermAdminsFooter" style="display:none;">
                            <button type="button" id="pbBtnSaveAdminPerms" class="pb-sup-btn-primary">
                                <i class="fas fa-save"></i>
                                <span>Guardar permisos</span>
                            </button>
                        </div>
                    </div>` : ''}
                </div>
            `,
            showConfirmButton: false,
            showCancelButton: false,
            didOpen: () => {
                const msgEl = document.getElementById('pbGestSupMsg');
                const listaEl = document.getElementById('pbGestSupLista');
                const countEl = document.getElementById('pbGestSupCount');
                const addWrapEl = document.getElementById('pbAddSupWrap');
                const btnToggleAdd = document.getElementById('pbBtnToggleAddSup');
                const btnCancelAdd = document.getElementById('pbBtnCancelAddSup');
                const inputNombre = document.getElementById('pbNewSupNombre');
                const inputEmail = document.getElementById('pbNewSupEmail');
                const inputPass = document.getElementById('pbNewSupPass');
                const btnToggleNewPass = document.getElementById('pbToggleNewSupPass');
                const btnAdd = document.getElementById('pbBtnAddSup');
                const inputFotoEquipo = document.getElementById('pbAdminUserPhotoInput');
                const panelAccesos = document.getElementById('pbPanelSupAccesos');
                const panelPermisos = document.getElementById('pbPanelSupPermisos');
                const permMsgEl = document.getElementById('pbPermAdminsMsg');
                const permListaEl = document.getElementById('pbPermAdminsLista');
                const permFooterEl = document.getElementById('pbPermAdminsFooter');
                const btnSavePerms = document.getElementById('pbBtnSaveAdminPerms');
                let photoTarget = null;
                let subiendoFotoId = '';

                document.querySelector('[data-pb-close]')?.addEventListener('click', () => Swal.close());

                function setAddSupVisible(mostrar) {
                    if (!addWrapEl) return;
                    addWrapEl.style.display = mostrar ? 'block' : 'none';
                    if (btnToggleAdd) {
                        btnToggleAdd.innerHTML = mostrar
                            ? '<i class="fas fa-minus"></i><span>Ocultar</span>'
                            : '<i class="fas fa-user-plus"></i><span>Agregar acceso</span>';
                    }
                    if (mostrar) {
                        setTimeout(() => inputNombre?.focus(), 40);
                    }
                }

                btnToggleAdd?.addEventListener('click', () => {
                    const visible = addWrapEl && addWrapEl.style.display !== 'none';
                    setAddSupVisible(!visible);
                });
                btnCancelAdd?.addEventListener('click', () => setAddSupVisible(false));

                function mostrarPermMsg(texto, tipo = 'ok') {
                    if (!permMsgEl) return;
                    permMsgEl.textContent = texto;
                    permMsgEl.style.display = 'block';
                    permMsgEl.classList.remove('is-ok', 'is-err');
                    permMsgEl.classList.add(tipo === 'err' ? 'is-err' : 'is-ok');
                }
                function ocultarPermMsg() {
                    if (!permMsgEl) return;
                    permMsgEl.style.display = 'none';
                    permMsgEl.classList.remove('is-ok', 'is-err');
                }

                const normCmp = (v) => String(v || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

                function actualizarContadorChecks(scopeBox) {
                    if (!scopeBox) return;
                    const cntEl = scopeBox.querySelector('[data-scope-count]');
                    const checks = scopeBox.querySelectorAll('input[type="checkbox"][data-proj-val]');
                    let marcados = 0;
                    checks.forEach((c) => { if (c.checked) marcados++; });
                    if (cntEl) {
                        cntEl.textContent = marcados === 0
                            ? 'Ninguno seleccionado'
                            : `${marcados} seleccionado${marcados === 1 ? '' : 's'} de ${checks.length}`;
                    }
                }

                function construirBloqueAlcance(idx, tipo, titulo, icono, todosFlag, seleccionadosArr, opcionesDisponibles) {
                    const selNorm = new Set((Array.isArray(seleccionadosArr) ? seleccionadosArr : []).map(normCmp));
                    const opcionesFinal = [];
                    const vistos = new Set();
                    (opcionesDisponibles || []).forEach((item) => {
                        const val = typeof item === 'string' ? item : (item.etiqueta || item.proyecto || item.id || '');
                        const clean = String(val || '').trim();
                        if (!clean) return;
                        const k = normCmp(clean);
                        if (vistos.has(k)) return;
                        vistos.add(k);
                        opcionesFinal.push(clean);
                    });
                    (Array.isArray(seleccionadosArr) ? seleccionadosArr : []).forEach((s) => {
                        const clean = String(s || '').trim();
                        if (!clean) return;
                        const k = normCmp(clean);
                        if (vistos.has(k)) return;
                        vistos.add(k);
                        opcionesFinal.push(clean);
                    });

                    const marcadosIni = opcionesFinal.filter((o) => selNorm.has(normCmp(o))).length;
                    const checksHtml = opcionesFinal.length === 0
                        ? '<div style="font-size:0.74rem;color:var(--sup-text-muted);padding:4px 2px;">No hay proyectos registrados todavía.</div>'
                        : opcionesFinal.map((op) => {
                            const checked = selNorm.has(normCmp(op)) ? 'checked' : '';
                            const opEsc = escapeHtml(op);
                            return `
                                <label class="pb-perm-proj-item" title="${opEsc}">
                                    <input type="checkbox" data-proj-val="${opEsc}" ${checked}>
                                    <span>${opEsc}</span>
                                </label>
                            `;
                        }).join('');

                    return `
                        <div class="pb-perm-scope-box" data-scope-type="${tipo}" data-scope-mode="${todosFlag ? 'all' : 'custom'}">
                            <div class="pb-perm-scope-head">
                                <span class="pb-perm-scope-label">
                                    <i class="fas ${icono}" style="color:var(--sup-brand);"></i>
                                    <span>${titulo}</span>
                                </span>
                                <div class="pb-perm-scope-seg" role="group">
                                    <button type="button" class="pb-perm-scope-btn ${todosFlag ? 'is-active' : ''}" data-scope-btn="all">Todos</button>
                                    <button type="button" class="pb-perm-scope-btn ${!todosFlag ? 'is-active' : ''}" data-scope-btn="custom">Solo ciertos</button>
                                </div>
                            </div>
                            <div class="pb-perm-proj-panel" style="display:${todosFlag ? 'none' : 'block'};">
                                <div class="pb-perm-proj-bar">
                                    <span data-scope-count>${marcadosIni === 0 ? 'Ninguno seleccionado' : `${marcadosIni} seleccionado${marcadosIni === 1 ? '' : 's'} de ${opcionesFinal.length}`}</span>
                                    ${opcionesFinal.length > 0 ? `
                                    <span class="pb-perm-proj-actions">
                                        <button type="button" class="pb-perm-mini-link" data-scope-pick="all">Marcar todos</button>
                                        <span>·</span>
                                        <button type="button" class="pb-perm-mini-link" data-scope-pick="none">Limpiar</button>
                                    </span>` : ''}
                                </div>
                                <div class="pb-perm-proj-grid">${checksHtml}</div>
                            </div>
                        </div>
                    `;
                }

                async function cargarTabPermisos(forzar = false) {
                    if (!esSuperAdminPrincipal || !permListaEl || !window.SUPERVISION_FB) return;
                    if (permisosCargados && !permisosDirty && !forzar) return;
                    ocultarPermMsg();
                    permListaEl.innerHTML = '<div class="pb-sup-state-msg"><i class="fas fa-spinner fa-spin" style="margin-right:6px;"></i>Cargando administradores y proyectos...</div>';
                    if (permFooterEl) permFooterEl.style.display = 'none';

                    try {
                        const [admins, permsData, , gePerfiles] = await Promise.all([
                            window.SUPERVISION_FB.listarAdministradoresDelegables(),
                            window.SUPERVISION_FB.obtenerPermisosAdmins(true),
                            typeof window.SUPERVISION_FB.sincronizarConfigCatalogos === 'function'
                                ? window.SUPERVISION_FB.sincronizarConfigCatalogos(false).catch(() => null)
                                : Promise.resolve(null),
                            typeof window.SUPERVISION_FB.listarPerfilesGEParaPermisos === 'function'
                                ? window.SUPERVISION_FB.listarPerfilesGEParaPermisos().catch(() => [])
                                : Promise.resolve([])
                        ]);

                        mapaPermisosActual = (permsData && permsData.permisos) ? { ...permsData.permisos } : {};
                        const cfgProys = (window.SUPERVISION_CATALOGOS && window.SUPERVISION_CATALOGOS.CONFIG_PROYECTOS && window.SUPERVISION_CATALOGOS.CONFIG_PROYECTOS.proyectos) || {};
                        proyectosSupDisponibles = Object.keys(cfgProys).sort((a, b) => a.localeCompare(b, 'es'));
                        perfilesGeDisponibles = Array.isArray(gePerfiles) ? gePerfiles : [];
                        permisosCargados = true;
                        permisosDirty = false;

                        if (!admins.length) {
                            permListaEl.innerHTML = '<div class="pb-sup-state-msg">No hay otros administradores registrados. Puedes asignar el rol Administrador desde la pestaña <strong>Accesos autorizados</strong>.</div>';
                            return;
                        }

                        permListaEl.innerHTML = admins.map((adm, idx) => {
                            const rawP = mapaPermisosActual[adm.email] || {};
                            const p = {
                                adminTab: Boolean(rawP.adminTab),
                                firebaseTab: Boolean(rawP.firebaseTab),
                                editorConfig: Boolean(rawP.editorConfig),
                                supProyectosTodos: rawP.supProyectosTodos !== false,
                                supProyectos: Array.isArray(rawP.supProyectos) ? rawP.supProyectos : [],
                                geProyectosTodos: rawP.geProyectosTodos !== false,
                                geProyectos: Array.isArray(rawP.geProyectos) ? rawP.geProyectos : []
                            };
                            const nomEsc = escapeHtml(adm.nombre);
                            const emEsc = escapeHtml(adm.email);
                            const ini = escapeHtml(obtenerInicialesSup(adm.nombre || adm.email));
                            const fotoUrl = normalizarUrlFotoPerfil(adm.photoUrl || obtenerFotoSupervisor(adm.nombre) || '');
                            const avatarHtml = fotoUrl
                                ? `<img src="${escapeHtml(fotoUrl)}" alt="${nomEsc}" referrerpolicy="no-referrer">`
                                : ini;
                            const estadoBadge = adm.estado && adm.estado !== 'Activo'
                                ? ' <span style="font-size:0.7rem;color:var(--sup-danger);font-weight:700;">(Inactivo)</span>'
                                : '';

                            return `
                                <div class="pb-perm-card" data-perm-email="${emEsc}">
                                    <div class="pb-perm-head">
                                        <span class="pb-perm-avatar">${avatarHtml}</span>
                                        <div class="pb-perm-meta">
                                            <div class="pb-perm-name">${nomEsc}${estadoBadge}</div>
                                            <div class="pb-perm-email">${emEsc}</div>
                                        </div>
                                    </div>
                                    <div class="pb-perm-toggles">
                                        <div class="pb-perm-toggle-row">
                                            <div class="pb-perm-toggle-copy">
                                                <div class="pb-perm-toggle-title">Pestaña Admin y Geocerca</div>
                                                <div class="pb-perm-toggle-sub">Control de Geocerca (Menú y Revisión), Accesos, Clientes y CH</div>
                                            </div>
                                            <label class="pb-perm-switch" aria-label="Pestaña Admin para ${nomEsc}">
                                                <input type="checkbox" data-perm-key="adminTab" ${p.adminTab ? 'checked' : ''}>
                                                <span class="pb-perm-switch-track"></span>
                                                <span class="pb-perm-switch-knob"></span>
                                            </label>
                                        </div>
                                        <div class="pb-perm-toggle-row">
                                            <div class="pb-perm-toggle-copy">
                                                <div class="pb-perm-toggle-title">Pestaña Firebase</div>
                                                <div class="pb-perm-toggle-sub">Consulta del consumo diario del equipo</div>
                                            </div>
                                            <label class="pb-perm-switch" aria-label="Pestaña Firebase para ${nomEsc}">
                                                <input type="checkbox" data-perm-key="firebaseTab" ${p.firebaseTab ? 'checked' : ''}>
                                                <span class="pb-perm-switch-track"></span>
                                                <span class="pb-perm-switch-knob"></span>
                                            </label>
                                        </div>
                                        <div class="pb-perm-toggle-row">
                                            <div class="pb-perm-toggle-copy">
                                                <div class="pb-perm-toggle-title">Editor de Configuración</div>
                                                <div class="pb-perm-toggle-sub">Edición de proyectos, preguntas y geocercas</div>
                                            </div>
                                            <label class="pb-perm-switch" aria-label="Editor de Configuración para ${nomEsc}">
                                                <input type="checkbox" data-perm-key="editorConfig" ${p.editorConfig ? 'checked' : ''}>
                                                <span class="pb-perm-switch-track"></span>
                                                <span class="pb-perm-switch-knob"></span>
                                            </label>
                                        </div>
                                    </div>
                                    <div class="pb-perm-scopes">
                                        ${construirBloqueAlcance(idx, 'sup', 'Hallazgos y Revisión de Supervisiones', 'fa-clipboard-check', p.supProyectosTodos, p.supProyectos, proyectosSupDisponibles)}
                                        ${construirBloqueAlcance(idx, 'ge', 'Gestión de Empleados', 'fa-id-badge', p.geProyectosTodos, p.geProyectos, perfilesGeDisponibles)}
                                    </div>
                                </div>
                            `;
                        }).join('');

                        if (permFooterEl) permFooterEl.style.display = 'flex';
                    } catch (err) {
                        console.error('Error cargando permisos de administradores:', err);
                        permListaEl.innerHTML = `<div class="pb-sup-state-msg is-err">${escapeHtml(err?.message || 'No se pudieron cargar los permisos.')}</div>`;
                    }
                }

                if (esSuperAdminPrincipal) {
                    document.querySelectorAll('[data-sup-tab]').forEach((tabBtn) => {
                        tabBtn.addEventListener('click', () => {
                            const nextTab = tabBtn.getAttribute('data-sup-tab') || 'accesos';
                            if (nextTab === tabActiva) return;
                            tabActiva = nextTab;
                            document.querySelectorAll('[data-sup-tab]').forEach((b) => {
                                const act = b.getAttribute('data-sup-tab') === tabActiva;
                                b.classList.toggle('is-active', act);
                                b.setAttribute('aria-selected', act ? 'true' : 'false');
                            });
                            if (panelAccesos) panelAccesos.style.display = tabActiva === 'accesos' ? 'block' : 'none';
                            if (panelPermisos) panelPermisos.style.display = tabActiva === 'permisos' ? 'block' : 'none';
                            if (tabActiva === 'permisos') {
                                cargarTabPermisos(false);
                            }
                        });
                    });

                    permListaEl?.addEventListener('click', (ev) => {
                        const scopeBtn = ev.target.closest('[data-scope-btn]');
                        if (scopeBtn) {
                            const box = scopeBtn.closest('.pb-perm-scope-box');
                            if (!box) return;
                            const mode = scopeBtn.getAttribute('data-scope-btn') === 'custom' ? 'custom' : 'all';
                            box.setAttribute('data-scope-mode', mode);
                            box.querySelectorAll('[data-scope-btn]').forEach((b) => {
                                b.classList.toggle('is-active', b.getAttribute('data-scope-btn') === mode);
                            });
                            const panel = box.querySelector('.pb-perm-proj-panel');
                            if (panel) panel.style.display = mode === 'custom' ? 'block' : 'none';
                            ocultarPermMsg();
                            return;
                        }
                        const pickBtn = ev.target.closest('[data-scope-pick]');
                        if (pickBtn) {
                            const box = pickBtn.closest('.pb-perm-scope-box');
                            if (!box) return;
                            const marcar = pickBtn.getAttribute('data-scope-pick') === 'all';
                            box.querySelectorAll('input[type="checkbox"][data-proj-val]').forEach((chk) => {
                                chk.checked = marcar;
                            });
                            actualizarContadorChecks(box);
                            ocultarPermMsg();
                        }
                    });

                    permListaEl?.addEventListener('change', (ev) => {
                        const chk = ev.target.closest('input[type="checkbox"][data-proj-val]');
                        if (chk) {
                            actualizarContadorChecks(chk.closest('.pb-perm-scope-box'));
                            ocultarPermMsg();
                        }
                    });

                    btnSavePerms?.addEventListener('click', async () => {
                        ocultarPermMsg();
                        const nuevoMapa = { ...mapaPermisosActual };
                        const cards = permListaEl?.querySelectorAll('.pb-perm-card[data-perm-email]') || [];
                        cards.forEach((card) => {
                            const em = String(card.getAttribute('data-perm-email') || '').trim().toLowerCase();
                            if (!em) return;
                            const supBox = card.querySelector('.pb-perm-scope-box[data-scope-type="sup"]');
                            const geBox = card.querySelector('.pb-perm-scope-box[data-scope-type="ge"]');
                            const supTodos = !supBox || supBox.getAttribute('data-scope-mode') !== 'custom';
                            const geTodos = !geBox || geBox.getAttribute('data-scope-mode') !== 'custom';
                            const supProys = [];
                            const geProys = [];
                            if (supBox) {
                                supBox.querySelectorAll('input[type="checkbox"][data-proj-val]:checked').forEach((c) => {
                                    const v = String(c.getAttribute('data-proj-val') || '').trim();
                                    if (v) supProys.push(v);
                                });
                            }
                            if (geBox) {
                                geBox.querySelectorAll('input[type="checkbox"][data-proj-val]:checked').forEach((c) => {
                                    const v = String(c.getAttribute('data-proj-val') || '').trim();
                                    if (v) geProys.push(v);
                                });
                            }
                            nuevoMapa[em] = {
                                adminTab: Boolean(card.querySelector('input[data-perm-key="adminTab"]')?.checked),
                                firebaseTab: Boolean(card.querySelector('input[data-perm-key="firebaseTab"]')?.checked),
                                editorConfig: Boolean(card.querySelector('input[data-perm-key="editorConfig"]')?.checked),
                                supProyectosTodos: supTodos,
                                supProyectos: supProys,
                                geProyectosTodos: geTodos,
                                geProyectos: geProys
                            };
                        });

                        btnSavePerms.disabled = true;
                        const origHtml = btnSavePerms.innerHTML;
                        btnSavePerms.innerHTML = '<i class="fas fa-spinner fa-spin"></i><span>Guardando...</span>';
                        try {
                            const actor = sesion.displayName || sesion.email || 'Jeancarlo Zelaya';
                            await window.SUPERVISION_FB.guardarPermisosAdmins(nuevoMapa, actor);
                            mapaPermisosActual = { ...nuevoMapa };
                            mostrarPermMsg('Permisos de administradores guardados correctamente.', 'ok');
                        } catch (err) {
                            console.error('Error guardando permisos:', err);
                            const rawMsg = String(err?.message || '');
                            const friendlyMsg = rawMsg.startsWith('{')
                                ? 'No se pudieron guardar los permisos por restricciones de conexión o permisos en Firestore. Recarga la página e intenta nuevamente.'
                                : (rawMsg || 'No se pudieron guardar los permisos.');
                            mostrarPermMsg(friendlyMsg, 'err');
                        } finally {
                            btnSavePerms.disabled = false;
                            btnSavePerms.innerHTML = origHtml;
                        }
                    });
                }

                btnToggleNewPass?.addEventListener('click', () => {
                    if (!inputPass) return;
                    const show = inputPass.type === 'password';
                    inputPass.type = show ? 'text' : 'password';
                    btnToggleNewPass.innerHTML = show ? '<i class="fas fa-eye-slash"></i>' : '<i class="fas fa-eye"></i>';
                });

                function mostrarMsg(texto, tipo = 'ok') {
                    if (!msgEl) return;
                    msgEl.textContent = texto;
                    msgEl.style.display = 'block';
                    msgEl.classList.remove('is-ok', 'is-err');
                    msgEl.classList.add(tipo === 'err' ? 'is-err' : 'is-ok');
                }

                function ocultarMsg() {
                    if (msgEl) {
                        msgEl.style.display = 'none';
                        msgEl.classList.remove('is-ok', 'is-err');
                    }
                }

                function notificarCambio(activos) {
                    huboCambios = true;
                    if (typeof onChanged === 'function') {
                        try { onChanged(aplicarAdminsSiCorresponde(activos || getCachedSupervisores())); } catch (e) {}
                    }
                }

                function renderLista() {
                    if (!listaEl) return;
                    const activosCnt = rosterActual.filter(s => s.estado === 'Activo').length;
                    const deshabCnt = rosterActual.length - activosCnt;
                    const sinCorreoCnt = rosterActual.filter(s => !s.email).length;
                    if (countEl) {
                        countEl.textContent =
                            `${activosCnt} activo${activosCnt === 1 ? '' : 's'}` +
                            (deshabCnt > 0 ? ` · ${deshabCnt} deshabilitado${deshabCnt === 1 ? '' : 's'}` : '') +
                            (sinCorreoCnt > 0 ? ` · ${sinCorreoCnt} pendiente correo` : '');
                    }
                    if (!rosterActual.length) {
                        listaEl.innerHTML = `<div class="pb-sup-state-msg">No hay supervisores registrados.</div>`;
                        return;
                    }
                    listaEl.innerHTML = rosterActual.map((sup) => {
                        const activo = sup.estado === 'Activo';
                        const nomEsc = escapeHtml(sup.nombre);
                        const idEsc = escapeHtml(sup.id);
                        const uidEsc = escapeHtml(sup.linkedUid || '');
                        const emailEsc = escapeHtml(sup.email || '');
                        const iniciales = escapeHtml(obtenerInicialesSup(sup.nombre));
                        const isConfirmDel = confirmarDeleteId === sup.id;
                        const isEditing = editingId === sup.id;

                        const emailHtml = sup.email
                            ? `<div class="pb-sup-person-email">${emailEsc}</div>`
                            : `<div class="pb-sup-person-email is-pending"><i class="fas fa-clock" style="margin-right:4px;"></i>Correo pendiente (aún no puede iniciar sesión)</div>`;

                        const editPanel = isEditing ? `
                            <div class="pb-sup-edit-box">
                                ${esSuperAdmin ? `
                                <div class="pb-sup-field" style="margin-bottom:8px;">
                                    <label for="pbEditNombre_${idEsc}">Nombre completo</label>
                                    <input type="text" id="pbEditNombre_${idEsc}" class="pb-sup-input" maxlength="100" value="${nomEsc}" placeholder="Nombre completo">
                                </div>` : ''}
                                <div class="pb-sup-grid-2" style="margin-bottom:0;">
                                    <div class="pb-sup-field" style="margin-bottom:0;">
                                        <label for="pbEditEmail_${idEsc}">Correo autorizado</label>
                                        <input type="email" id="pbEditEmail_${idEsc}" class="pb-sup-input" value="${emailEsc}" placeholder="usuario@grupomacdel.com">
                                    </div>
                                    <div class="pb-sup-field" style="margin-bottom:0;">
                                        <label for="pbEditPass_${idEsc}">Contraseña inicial (opcional)</label>
                                        <div class="pb-sup-pwd-box">
                                            <input type="password" id="pbEditPass_${idEsc}" class="pb-sup-input" placeholder="Mín. 6 caracteres">
                                            <button type="button" class="pb-sup-eye-btn" data-action="toggle-edit-eye" data-id="${idEsc}" aria-label="Mostrar">
                                                <i class="fas fa-eye"></i>
                                            </button>
                                        </div>
                                    </div>
                                </div>
                                <div class="pb-sup-edit-footer">
                                    <div class="pb-sup-edit-footer-left">
                                        <button type="button" class="pb-sup-btn-primary" style="padding:6px 12px; font-size:0.78rem;" data-action="save-edit" data-id="${idEsc}" data-nombre="${nomEsc}" data-email="${emailEsc}" data-uid="${uidEsc}" data-estado="${activo ? 'Activo' : 'Deshabilitado'}">
                                            <i class="fas fa-save"></i><span>Guardar cambios</span>
                                        </button>
                                        <button type="button" class="pb-sup-act-btn" data-action="cancel-edit">
                                            Cancelar
                                        </button>
                                    </div>
                                    ${sup.email ? `
                                    <button type="button" class="pb-sup-act-btn is-brand" data-action="reset-pwd" data-email="${emailEsc}" data-nombre="${nomEsc}">
                                        <i class="fas fa-paper-plane"></i><span>Enviar enlace de clave</span>
                                    </button>` : ''}
                                </div>
                            </div>
                        ` : '';

                        const fotoSupRaw = String(sup.photoUrl || obtenerFotoSupervisor(sup.nombre) || '').trim();
                        const fotoSup = normalizarUrlFotoPerfil(fotoSupRaw);
                        const avatarInner = fotoSup
                            ? `<img src="${escapeHtml(fotoSup)}" alt="${nomEsc}" referrerpolicy="no-referrer" onerror="this.style.display='none'; if(this.nextElementSibling) this.nextElementSibling.style.display='inline-flex';"><span class="pb-sup-avatar-initials" style="display:none;">${iniciales}</span>`
                            : `<span class="pb-sup-avatar-initials">${iniciales}</span>`;
                        const avatarPhotoAttrs = fotoSup
                            ? ` data-pb-photo-url="${escapeHtml(fotoSupRaw || fotoSup)}" data-pb-photo-name="${nomEsc}" title="Ver foto de ${nomEsc}"`
                            : '';
                        const esDesignadoAdmin = sup.rol === 'admin';
                        const badgeRolHtml = esDesignadoAdmin
                            ? `<span class="pb-sup-role-badge"><i class="fas fa-shield-halved"></i>Administrador</span>`
                            : '';

                        const botonRolAdmin = esSuperAdmin && sup.email && (activo || esDesignadoAdmin)
                            ? `<button type="button" class="pb-sup-act-btn ${esDesignadoAdmin ? 'is-admin-demote' : 'is-admin-promote'}" data-action="toggle-admin" data-id="${idEsc}" data-nombre="${nomEsc}" data-email="${emailEsc}" data-uid="${uidEsc}" data-next-rol="${esDesignadoAdmin ? 'supervisor' : 'admin'}">
                                    <i class="fas ${esDesignadoAdmin ? 'fa-user-minus' : 'fa-user-shield'}"></i><span>${esDesignadoAdmin ? 'Quitar Admin' : 'Hacer Admin'}</span>
                               </button>`
                            : '';

                        const puedeGestionarFila = esSuperAdmin || !esDesignadoAdmin;
                        const etiquetaEditar = esSuperAdmin
                            ? (sup.email ? 'Editar' : 'Editar / Correo')
                            : (sup.email ? 'Correo / Clave' : 'Asignar correo');
                        const iconoEditar = esSuperAdmin ? 'fa-pen' : 'fa-key';
                        const cargandoEstaFoto = subiendoFotoId === sup.id;
                        const btnFotoHtml = `
                            <button type="button" class="pb-sup-act-btn is-brand" data-action="upload-photo" data-id="${idEsc}" data-nombre="${nomEsc}" data-uid="${uidEsc}" ${cargandoEstaFoto ? 'disabled' : ''} title="${fotoSup ? 'Cambiar foto de perfil' : 'Subir foto de perfil'}">
                                <i class="fas ${cargandoEstaFoto ? 'fa-spinner fa-spin' : 'fa-camera'}"></i><span>${cargandoEstaFoto ? 'Subiendo...' : 'Foto'}</span>
                            </button>
                            ${fotoSup ? `
                            <button type="button" class="pb-sup-act-btn is-warn" data-action="remove-photo" data-id="${idEsc}" data-nombre="${nomEsc}" data-uid="${uidEsc}" ${cargandoEstaFoto ? 'disabled' : ''} title="Quitar foto de perfil">
                                <i class="fas fa-times"></i><span>Quitar foto</span>
                            </button>` : ''}
                        `;
                        const accionesFilaHtml = puedeGestionarFila
                            ? `
                                ${btnFotoHtml}
                                ${botonRolAdmin}
                                <button type="button" class="pb-sup-act-btn is-brand ${isEditing ? 'is-open' : ''}" data-action="edit" data-id="${idEsc}">
                                    <i class="fas ${iconoEditar}"></i><span>${etiquetaEditar}</span>
                                </button>
                                <button type="button" class="pb-sup-act-btn ${activo ? 'is-warn' : 'is-ok'}" data-action="toggle" data-id="${idEsc}" data-nombre="${nomEsc}" data-email="${emailEsc}" data-uid="${uidEsc}" data-next="${activo ? 'Deshabilitado' : 'Activo'}">
                                    <i class="fas ${activo ? 'fa-user-slash' : 'fa-user-check'}"></i><span>${activo ? 'Deshabilitar' : 'Habilitar'}</span>
                                </button>
                                <button type="button" class="pb-sup-act-btn is-danger ${isConfirmDel ? 'is-confirm' : ''}" data-action="delete" data-id="${idEsc}" data-nombre="${nomEsc}" data-email="${emailEsc}" data-uid="${uidEsc}">
                                    <i class="fas fa-trash-alt"></i><span>${isConfirmDel ? 'Confirmar' : 'Eliminar'}</span>
                                </button>
                            `
                            : `${btnFotoHtml}<span style="font-size:0.74rem; opacity:0.7; padding:4px 6px;"><i class="fas fa-lock me-1"></i>Gestionado por admin principal</span>`;

                        return `
                            <div class="pb-sup-row">
                                <div class="pb-sup-row-main">
                                    <div class="pb-sup-person">
                                        <span class="pb-sup-avatar ${activo ? '' : 'is-disabled'} ${fotoSup ? 'is-photo-clickable' : ''}"${avatarPhotoAttrs}>${avatarInner}</span>
                                        <div class="pb-sup-person-info">
                                            <div class="pb-sup-person-top">
                                                <span class="pb-sup-person-name ${activo ? '' : 'is-disabled'}">${nomEsc}</span>
                                                ${badgeRolHtml}
                                                <span class="pb-sup-status-txt ${activo ? 'is-active' : 'is-disabled'}">· ${activo ? 'Activo' : 'Deshabilitado'}</span>
                                            </div>
                                            ${emailHtml}
                                        </div>
                                    </div>
                                    <div class="pb-sup-row-actions">
                                        ${accionesFilaHtml}
                                    </div>
                                </div>
                                ${puedeGestionarFila ? editPanel : ''}
                            </div>
                        `;
                    }).join('');
                }

                async function cargarListaInicial() {
                    try {
                        rosterActual = await obtenerSupervisoresAdminAPI();
                        renderLista();
                    } catch (err) {
                        if (countEl) countEl.textContent = 'Error';
                        if (listaEl) listaEl.innerHTML = `<div class="pb-sup-state-msg is-err">${escapeHtml(err.message || 'No se pudo cargar.')}</div>`;
                    }
                }

                async function manejarAgregar() {
                    ocultarMsg();
                    const nombre = (inputNombre?.value || '').trim();
                    const email = (inputEmail?.value || '').trim();
                    const passwordInicial = inputPass?.value || '';
                    if (nombre.length < 2) {
                        mostrarMsg('Ingresa un nombre válido (mínimo 2 caracteres).', 'err');
                        inputNombre?.focus();
                        return;
                    }
                    if (!email || !email.includes('@')) {
                        mostrarMsg('Ingresa el correo autorizado del supervisor (ej. usuario@grupomacdel.com).', 'err');
                        inputEmail?.focus();
                        return;
                    }
                    if (passwordInicial && passwordInicial.length < 6) {
                        mostrarMsg('La contraseña inicial debe tener al menos 6 caracteres.', 'err');
                        inputPass?.focus();
                        return;
                    }
                    btnAdd.disabled = true;
                    const orig = btnAdd.innerHTML;
                    btnAdd.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';
                    try {
                        const data = await agregarSupervisorAPI({ nombre, email, passwordInicial });
                        rosterActual = data.supervisores || [];
                        inputNombre.value = '';
                        inputEmail.value = '';
                        if (inputPass) inputPass.value = '';
                        setAddSupVisible(false);
                        renderLista();
                        if (data.provision && data.provision.created) {
                            mostrarMsg(`Supervisor "${nombre}" agregado con acceso y contraseña inicial listos.`, 'ok');
                        } else if (data.provision && data.provision.alreadyExists) {
                            mostrarMsg(`Supervisor "${nombre}" autorizado. Su correo ya tenía cuenta; puede ingresar o usar "¿Olvidaste tu contraseña?".`, 'ok');
                        } else {
                            mostrarMsg(`Supervisor "${nombre}" autorizado. Ya puede ingresar con su correo y definir su contraseña.`, 'ok');
                        }
                        notificarCambio(data.supervisoresActivos);
                    } catch (err) {
                        mostrarMsg(err.message || 'No se pudo agregar el supervisor.', 'err');
                    } finally {
                        btnAdd.disabled = false;
                        btnAdd.innerHTML = orig;
                    }
                }

                btnAdd?.addEventListener('click', manejarAgregar);
                [inputNombre, inputEmail, inputPass].forEach(inp => {
                    inp?.addEventListener('keydown', (e) => {
                        if (e.key === 'Enter') { e.preventDefault(); manejarAgregar(); }
                    });
                });

                inputFotoEquipo?.addEventListener('change', async function () {
                    const file = this.files && this.files[0];
                    this.value = '';
                    const target = photoTarget;
                    photoTarget = null;
                    if (!file || !target || subiendoFotoId) return;
                    if (!window.SUPERVISION_FB || typeof window.SUPERVISION_FB.subirYGuardarFotoPerfilParaUsuario !== 'function') {
                        mostrarMsg('Servicio de actualización de fotos no disponible.', 'err');
                        return;
                    }
                    ocultarMsg();
                    subiendoFotoId = target.id;
                    renderLista();
                    try {
                        const res = await window.SUPERVISION_FB.subirYGuardarFotoPerfilParaUsuario({
                            supervisorId: target.id,
                            linkedUid: target.linkedUid,
                            nombre: target.nombre,
                            file
                        });
                        const nuevaUrl = (res && res.photoUrl) || '';
                        rosterActual = rosterActual.map(item => item.id === target.id ? { ...item, photoUrl: nuevaUrl } : item);
                        if (res && res.esPropio) {
                            updateSessionPhotoUrl(nuevaUrl);
                        }
                        huboCambios = true;
                        subiendoFotoId = '';
                        renderLista();
                        mostrarMsg(`Foto de perfil actualizada para ${target.nombre}.`, 'ok');
                    } catch (err) {
                        subiendoFotoId = '';
                        renderLista();
                        mostrarMsg(err?.message || 'No se pudo actualizar la foto de perfil.', 'err');
                    }
                });

                listaEl?.addEventListener('click', async (ev) => {
                    const btn = ev.target.closest('button[data-action]');
                    if (!btn) return;
                    const action = btn.getAttribute('data-action');
                    const id = btn.getAttribute('data-id') || '';
                    const nombre = btn.getAttribute('data-nombre') || '';
                    const email = btn.getAttribute('data-email') || '';
                    const linkedUid = btn.getAttribute('data-uid') || '';
                    ocultarMsg();

                    if (action === 'upload-photo') {
                        if (subiendoFotoId || !inputFotoEquipo) return;
                        photoTarget = { id, nombre, linkedUid };
                        inputFotoEquipo.value = '';
                        inputFotoEquipo.click();
                        return;
                    }

                    if (action === 'remove-photo') {
                        if (subiendoFotoId) return;
                        if (!window.SUPERVISION_FB || typeof window.SUPERVISION_FB.actualizarFotoPerfilUsuarioAdmin !== 'function') return;
                        subiendoFotoId = id;
                        renderLista();
                        try {
                            const res = await window.SUPERVISION_FB.actualizarFotoPerfilUsuarioAdmin({
                                supervisorId: id,
                                linkedUid,
                                nombre,
                                photoUrl: ''
                            });
                            rosterActual = rosterActual.map(item => item.id === id ? { ...item, photoUrl: '' } : item);
                            if (res && res.esPropio) {
                                updateSessionPhotoUrl('');
                            }
                            huboCambios = true;
                            subiendoFotoId = '';
                            renderLista();
                            mostrarMsg(`Foto de perfil eliminada para ${nombre}.`, 'ok');
                        } catch (err) {
                            subiendoFotoId = '';
                            renderLista();
                            mostrarMsg(err?.message || 'No se pudo quitar la foto de perfil.', 'err');
                        }
                        return;
                    }

                    if (action === 'edit') {
                        editingId = (editingId === id) ? '' : id;
                        renderLista();
                        if (editingId) {
                            setTimeout(() => {
                                const targetFocus = esSuperAdmin
                                    ? (document.getElementById(`pbEditNombre_${id}`) || document.getElementById(`pbEditEmail_${id}`))
                                    : document.getElementById(`pbEditEmail_${id}`);
                                targetFocus?.focus();
                            }, 40);
                        }
                        return;
                    }

                    if (action === 'cancel-edit') {
                        editingId = '';
                        renderLista();
                        return;
                    }

                    if (action === 'toggle-edit-eye') {
                        const inp = document.getElementById(`pbEditPass_${id}`);
                        if (inp) {
                            const show = inp.type === 'password';
                            inp.type = show ? 'text' : 'password';
                            btn.innerHTML = show ? '<i class="fas fa-eye-slash"></i>' : '<i class="fas fa-eye"></i>';
                        }
                        return;
                    }

                    if (action === 'reset-pwd') {
                        btn.disabled = true;
                        const orig = btn.innerHTML;
                        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';
                        try {
                            await restablecerPasswordCorreo(email);
                            mostrarMsg(`Enlace para crear/restablecer contraseña enviado a ${email}.`, 'ok');
                        } catch (err) {
                            mostrarMsg(err?.message || 'No se pudo enviar el enlace.', 'err');
                        } finally {
                            btn.disabled = false;
                            btn.innerHTML = orig;
                        }
                        return;
                    }

                    if (action === 'save-edit') {
                        const nombreNuevo = esSuperAdmin
                            ? (document.getElementById(`pbEditNombre_${id}`)?.value || '').trim()
                            : nombre;
                        const emailNuevo = (document.getElementById(`pbEditEmail_${id}`)?.value || '').trim();
                        const passwordInicial = document.getElementById(`pbEditPass_${id}`)?.value || '';
                        const estado = btn.getAttribute('data-estado') || 'Activo';
                        if (esSuperAdmin && nombreNuevo.length < 2) {
                            mostrarMsg('Ingresa un nombre válido (mínimo 2 caracteres).', 'err');
                            return;
                        }
                        const soloCambioNombre = Boolean(esSuperAdmin && nombreNuevo !== nombre && !email && !emailNuevo);
                        if (!soloCambioNombre && (!emailNuevo || !emailNuevo.includes('@'))) {
                            mostrarMsg('Ingresa un correo electrónico válido.', 'err');
                            return;
                        }
                        if (passwordInicial && passwordInicial.length < 6) {
                            mostrarMsg('La contraseña inicial debe tener al menos 6 caracteres.', 'err');
                            return;
                        }
                        btn.disabled = true;
                        const orig = btn.innerHTML;
                        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';
                        try {
                            const data = await actualizarEmailSupervisorAPI({
                                id,
                                nombre,
                                nombreNuevo,
                                emailActual: email,
                                emailNuevo,
                                passwordInicial,
                                estado,
                                linkedUid
                            });
                            rosterActual = data.supervisores || [];
                            editingId = '';
                            renderLista();
                            const nombreMostrado = nombreNuevo || nombre;
                            if (soloCambioNombre) {
                                mostrarMsg(`Nombre actualizado a "${nombreMostrado}".`, 'ok');
                            } else if (data.provision && data.provision.created) {
                                mostrarMsg(`Acceso y contraseña inicial activados para ${nombreMostrado} (${emailNuevo}).`, 'ok');
                            } else if (data.provision && data.provision.alreadyExists) {
                                mostrarMsg(`Datos guardados para ${nombreMostrado}. Esa cuenta ya existía; si necesita cambiar clave, usa "Enviar enlace de clave".`, 'ok');
                            } else if (data.nombreActualizado) {
                                mostrarMsg(`Nombre y correo actualizados para ${nombreMostrado} (${emailNuevo}).`, 'ok');
                            } else {
                                mostrarMsg(`Correo autorizado actualizado para ${nombreMostrado} (${emailNuevo}).`, 'ok');
                            }
                            notificarCambio(data.supervisoresActivos);
                        } catch (err) {
                            mostrarMsg(err?.message || 'No se pudo actualizar el acceso.', 'err');
                            btn.disabled = false;
                            btn.innerHTML = orig;
                        }
                        return;
                    }

                    if (action === 'toggle-admin') {
                        if (!esSuperAdmin) return;
                        const nextRol = btn.getAttribute('data-next-rol') === 'admin' ? 'admin' : 'supervisor';
                        btn.disabled = true;
                        const orig = btn.innerHTML;
                        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';
                        try {
                            const data = await cambiarRolSupervisorAPI({ id, nombre, email, rol: nextRol, linkedUid });
                            rosterActual = data.supervisores || [];
                            permisosDirty = true;
                            confirmarDeleteId = '';
                            renderLista();
                            mostrarMsg(
                                nextRol === 'admin'
                                    ? `${nombre} ahora tiene acceso de Administrador. Puedes ajustar sus módulos y proyectos en la pestaña "Permisos de administradores".`
                                    : `${nombre} volvió a acceso normal de Supervisor.`,
                                'ok'
                            );
                            notificarCambio(data.supervisoresActivos);
                        } catch (err) {
                            mostrarMsg(err?.message || 'No se pudo actualizar el rol.', 'err');
                            btn.disabled = false;
                            btn.innerHTML = orig;
                        }
                        return;
                    }

                    if (action === 'toggle') {
                        const nextEstado = btn.getAttribute('data-next');
                        btn.disabled = true;
                        try {
                            const data = await cambiarEstadoSupervisorAPI({ id, nombre, email, estado: nextEstado, linkedUid });
                            rosterActual = data.supervisores || [];
                            confirmarDeleteId = '';
                            renderLista();
                            mostrarMsg(
                                nextEstado === 'Deshabilitado'
                                    ? `${nombre} fue deshabilitado y ya no podrá ingresar.`
                                    : `${nombre} fue habilitado nuevamente.`,
                                'ok'
                            );
                            notificarCambio(data.supervisoresActivos);
                        } catch (err) {
                            mostrarMsg(err.message || 'No se pudo cambiar el estado.', 'err');
                            btn.disabled = false;
                        }
                        return;
                    }

                    if (action === 'delete') {
                        if (confirmarDeleteId !== id) {
                            confirmarDeleteId = id;
                            if (confirmarDeleteTimer) clearTimeout(confirmarDeleteTimer);
                            confirmarDeleteTimer = setTimeout(() => {
                                confirmarDeleteId = '';
                                if (document.body.contains(listaEl)) renderLista();
                            }, 4500);
                            renderLista();
                            mostrarMsg(`Haz clic nuevamente en "Confirmar" para eliminar a ${nombre} y revocar su acceso.`, 'err');
                            return;
                        }
                        if (confirmarDeleteTimer) clearTimeout(confirmarDeleteTimer);
                        btn.disabled = true;
                        try {
                            const data = await eliminarSupervisorAPI({ id, nombre, email, linkedUid });
                            rosterActual = data.supervisores || [];
                            confirmarDeleteId = '';
                            if (editingId === id) editingId = '';
                            renderLista();
                            mostrarMsg(`Supervisor "${nombre}" eliminado y acceso revocado.`, 'ok');
                            notificarCambio(data.supervisoresActivos);
                        } catch (err) {
                            mostrarMsg(err.message || 'No se pudo eliminar.', 'err');
                            btn.disabled = false;
                        }
                    }
                });

                cargarListaInicial();
            },
            willClose: () => {
                if (confirmarDeleteTimer) clearTimeout(confirmarDeleteTimer);
            }
        });

        return huboCambios;
    }

    async function abrirModalGestionClientes() {
        const sesion = getSession();
        if (!sesion || sesion.role !== 'admin') return false;

        if (window.SUPERVISION_FB && typeof window.SUPERVISION_FB.sincronizarConfigCatalogos === 'function') {
            try { await window.SUPERVISION_FB.sincronizarConfigCatalogos(false); } catch (e) {}
        }

        const getMapaProyectos = () => {
            const cfg = window.SUPERVISION_CATALOGOS && window.SUPERVISION_CATALOGOS.CONFIG_PROYECTOS;
            return (cfg && cfg.proyectos && typeof cfg.proyectos === 'object') ? cfg.proyectos : {};
        };
        const getMapaSubUbic = () => {
            const sub = window.SUPERVISION_CATALOGOS && window.SUPERVISION_CATALOGOS.CONFIG_SUB_UBICACIONES;
            return (sub && typeof sub === 'object') ? sub : {};
        };
        const getProyectosOrdenados = () => Object.keys(getMapaProyectos()).sort((a, b) => a.localeCompare(b, 'es'));
        const getUbicacionesDeProy = (proy) => {
            const arr = getMapaProyectos()[proy];
            return Array.isArray(arr) ? arr.slice().sort((a, b) => a.localeCompare(b, 'es')) : [];
        };
        const getSubUbicacionesDe = (proy, ubic) => {
            const pMap = getMapaSubUbic()[proy];
            if (!pMap || !ubic) return [];
            const arr = pMap[ubic];
            return Array.isArray(arr) ? arr.slice().sort((a, b) => a.localeCompare(b, 'es')) : [];
        };
        let listaClientes = [];
        let huboCambios = false;
        let confirmarDeleteEmail = '';
        let confirmarDeleteTimer = null;
        let editingEmail = '';

        const llenarSelectProyectos = (sel, selectedVal = '') => {
            if (!sel) return;
            const proys = getProyectosOrdenados();
            sel.innerHTML = `<option value="">Selecciona un proyecto...</option>` +
                proys.map(p => `<option value="${escapeHtml(p)}"${p === selectedVal ? ' selected' : ''}>${escapeHtml(p)}</option>`).join('');
            if (selectedVal && !proys.includes(selectedVal)) {
                sel.insertAdjacentHTML('beforeend', `<option value="${escapeHtml(selectedVal)}" selected>${escapeHtml(selectedVal)}</option>`);
            }
        };

        const llenarSelectUbicaciones = (selUbic, selSub, proy, selectedUbic = '', selectedSub = '') => {
            if (!selUbic) return;
            const ubics = proy ? getUbicacionesDeProy(proy) : [];
            selUbic.innerHTML = `<option value="">Todas las ubicaciones del proyecto</option>` +
                ubics.map(u => `<option value="${escapeHtml(u)}"${u === selectedUbic ? ' selected' : ''}>${escapeHtml(u)}</option>`).join('');
            if (selectedUbic && !ubics.includes(selectedUbic)) {
                selUbic.insertAdjacentHTML('beforeend', `<option value="${escapeHtml(selectedUbic)}" selected>${escapeHtml(selectedUbic)}</option>`);
            }
            selUbic.disabled = !proy;
            llenarSelectSubUbicaciones(selSub, proy, selUbic.value || '', selectedSub);
        };

        const llenarSelectSubUbicaciones = (selSub, proy, ubic, selectedSub = '') => {
            if (!selSub) return;
            const subs = (proy && ubic) ? getSubUbicacionesDe(proy, ubic) : [];
            selSub.innerHTML = `<option value="">Todas las sub-ubicaciones</option>` +
                subs.map(s => `<option value="${escapeHtml(s)}"${s === selectedSub ? ' selected' : ''}>${escapeHtml(s)}</option>`).join('');
            if (selectedSub && !subs.includes(selectedSub)) {
                selSub.insertAdjacentHTML('beforeend', `<option value="${escapeHtml(selectedSub)}" selected>${escapeHtml(selectedSub)}</option>`);
            }
            selSub.disabled = !proy || !ubic || subs.length === 0;
        };

        await Swal.fire({
            title: '',
            width: '760px',
            customClass: { popup: 'pb-swal-sheet' },
            html: `
                <div class="pb-modal-header">
                    <div class="pb-modal-head-left">
                        <span class="pb-modal-head-icon"><i class="fas fa-building-user"></i></span>
                        <div>
                            <h3 class="pb-modal-head-title">Portal de Clientes</h3>
                            <p class="pb-modal-head-sub">Administra accesos de consulta por proyecto y ubicación (cualquier correo)</p>
                        </div>
                    </div>
                    <button type="button" class="pb-modal-close-btn" data-pb-close aria-label="Cerrar">
                        <i class="fas fa-times"></i>
                    </button>
                </div>

                <div class="pb-modal-body">
                    <div class="pb-sup-toolbar">
                        <div class="pb-sup-toolbar-meta">
                            <span class="pb-sup-kicker" style="margin:0;">Clientes con acceso configurado</span>
                            <span id="pbGestCliCount" class="pb-sup-list-count">Cargando...</span>
                        </div>
                        <button type="button" id="pbBtnToggleAddCli" class="pb-sup-btn-primary pb-sup-btn-sm">
                            <i class="fas fa-user-plus"></i>
                            <span>Agregar cliente</span>
                        </button>
                    </div>

                    <div id="pbAddCliWrap" class="pb-sup-section-card" style="display:none;">
                        <div class="pb-sup-form-head">
                            <span class="pb-sup-kicker" style="margin:0;">Nuevo cliente autorizado</span>
                            <button type="button" id="pbBtnCancelAddCli" class="pb-sup-link-btn" style="color:var(--sup-text-muted);">
                                <i class="fas fa-times" style="margin-right:4px;"></i>Cancelar
                            </button>
                        </div>
                        <div class="pb-sup-grid-2">
                            <input id="pbNewCliNombre" class="pb-sup-input" type="text" maxlength="80" placeholder="Nombre del contacto *">
                            <input id="pbNewCliEmpresa" class="pb-sup-input" type="text" maxlength="100" placeholder="Empresa / Cliente (opcional)">
                        </div>
                        <div class="pb-sup-grid-2" style="margin-top:8px;">
                            <input id="pbNewCliEmail" class="pb-sup-input" type="email" maxlength="120" placeholder="Correo (ej. gerente@cliente.com) *">
                            <div class="pb-sup-pwd-box">
                                <input id="pbNewCliPass" class="pb-sup-input" type="password" maxlength="64" placeholder="Contraseña inicial (mín. 6 car.) *">
                                <button type="button" id="pbToggleNewCliPass" class="pb-sup-eye-btn" aria-label="Mostrar contraseña">
                                    <i class="fas fa-eye"></i>
                                </button>
                            </div>
                        </div>
                        <div class="pb-sup-grid-2" style="margin-top:8px;">
                            <select id="pbNewCliProy" class="pb-sup-input"></select>
                            <select id="pbNewCliUbic" class="pb-sup-input" disabled></select>
                        </div>
                        <div class="pb-sup-grid-pass" style="margin-top:8px;">
                            <select id="pbNewCliSub" class="pb-sup-input" disabled></select>
                            <button type="button" id="pbBtnAddCli" class="pb-sup-btn-primary">
                                <i class="fas fa-check"></i>
                                <span>Guardar cliente</span>
                            </button>
                        </div>
                        <div class="pb-sup-hint">
                            Acepta cualquier dominio de correo. Si dejas Ubicación en "Todas", el cliente verá todo el proyecto asignado; si eliges una Ubicación o Sub-ubicación, su acceso quedará restringido únicamente a ese sitio.
                        </div>
                    </div>

                    <div id="pbGestCliMsg" class="pb-sup-alert" role="status"></div>

                    <div id="pbGestCliLista" class="pb-sup-list">
                        <div class="pb-sup-state-msg">
                            <i class="fas fa-spinner fa-spin" style="margin-right:6px;"></i>Cargando clientes...
                        </div>
                    </div>
                </div>
            `,
            showConfirmButton: false,
            showCancelButton: false,
            didOpen: () => {
                const msgEl = document.getElementById('pbGestCliMsg');
                const listaEl = document.getElementById('pbGestCliLista');
                const countEl = document.getElementById('pbGestCliCount');
                const addCliWrap = document.getElementById('pbAddCliWrap');
                const btnToggleAddCli = document.getElementById('pbBtnToggleAddCli');
                const btnCancelAddCli = document.getElementById('pbBtnCancelAddCli');
                const inpNombre = document.getElementById('pbNewCliNombre');
                const inpEmpresa = document.getElementById('pbNewCliEmpresa');
                const inpEmail = document.getElementById('pbNewCliEmail');
                const inpPass = document.getElementById('pbNewCliPass');
                const selProy = document.getElementById('pbNewCliProy');
                const selUbic = document.getElementById('pbNewCliUbic');
                const selSub = document.getElementById('pbNewCliSub');
                const btnAdd = document.getElementById('pbBtnAddCli');
                const btnTogglePass = document.getElementById('pbToggleNewCliPass');

                document.querySelector('[data-pb-close]')?.addEventListener('click', () => Swal.close());

                function setAddCliVisible(mostrar) {
                    if (!addCliWrap) return;
                    addCliWrap.style.display = mostrar ? 'block' : 'none';
                    if (btnToggleAddCli) {
                        btnToggleAddCli.innerHTML = mostrar
                            ? '<i class="fas fa-minus"></i><span>Ocultar</span>'
                            : '<i class="fas fa-user-plus"></i><span>Agregar cliente</span>';
                    }
                    if (mostrar) setTimeout(() => inpNombre?.focus(), 40);
                }

                btnToggleAddCli?.addEventListener('click', () => {
                    const visible = addCliWrap && addCliWrap.style.display !== 'none';
                    setAddCliVisible(!visible);
                });
                btnCancelAddCli?.addEventListener('click', () => setAddCliVisible(false));

                llenarSelectProyectos(selProy, '');
                llenarSelectUbicaciones(selUbic, selSub, '', '', '');

                selProy?.addEventListener('change', () => {
                    llenarSelectUbicaciones(selUbic, selSub, selProy.value, '', '');
                });
                selUbic?.addEventListener('change', () => {
                    llenarSelectSubUbicaciones(selSub, selProy.value, selUbic.value, '');
                });

                btnTogglePass?.addEventListener('click', () => {
                    if (!inpPass) return;
                    const show = inpPass.type === 'password';
                    inpPass.type = show ? 'text' : 'password';
                    btnTogglePass.innerHTML = show ? '<i class="fas fa-eye-slash"></i>' : '<i class="fas fa-eye"></i>';
                });

                function mostrarMsg(texto, tipo = 'ok') {
                    if (!msgEl) return;
                    msgEl.textContent = texto;
                    msgEl.style.display = 'block';
                    msgEl.classList.remove('is-ok', 'is-err');
                    msgEl.classList.add(tipo === 'err' ? 'is-err' : 'is-ok');
                }

                function ocultarMsg() {
                    if (msgEl) {
                        msgEl.style.display = 'none';
                        msgEl.classList.remove('is-ok', 'is-err');
                    }
                }

                function renderLista() {
                    if (!listaEl) return;
                    const activosCnt = listaClientes.filter(c => c.estado === 'Activo').length;
                    const deshabCnt = listaClientes.length - activosCnt;
                    if (countEl) {
                        countEl.textContent = `${activosCnt} activo${activosCnt === 1 ? '' : 's'}` +
                            (deshabCnt > 0 ? ` · ${deshabCnt} deshabilitado${deshabCnt === 1 ? '' : 's'}` : '');
                    }
                    if (!listaClientes.length) {
                        listaEl.innerHTML = `<div class="pb-sup-state-msg">Aún no has registrado clientes para el portal.</div>`;
                        return;
                    }

                    listaEl.innerHTML = listaClientes.map((cli, idx) => {
                        const activo = cli.estado === 'Activo';
                        const nomEsc = escapeHtml(cli.nombre);
                        const empEsc = escapeHtml(cli.empresa || '');
                        const emailEsc = escapeHtml(cli.email);
                        const scopeTxt = [cli.proyecto, cli.ubicacion || 'Todas las ubicaciones', cli.subUbicacion].filter(Boolean).join(' · ');
                        const scopeEsc = escapeHtml(scopeTxt);
                        const iniciales = escapeHtml(obtenerInicialesSup(cli.nombre));
                        const isConfirmDel = confirmarDeleteEmail === cli.email;
                        const isEditing = editingEmail === cli.email;

                        const editBox = isEditing ? `
                            <div class="pb-sup-edit-box" data-edit-idx="${idx}">
                                <div class="pb-sup-grid-2" style="margin-bottom:8px;">
                                    <div class="pb-sup-field" style="margin-bottom:0;">
                                        <label>Nombre del contacto</label>
                                        <input type="text" id="pbEditCliNom_${idx}" class="pb-sup-input" value="${nomEsc}" maxlength="80">
                                    </div>
                                    <div class="pb-sup-field" style="margin-bottom:0;">
                                        <label>Empresa (opcional)</label>
                                        <input type="text" id="pbEditCliEmp_${idx}" class="pb-sup-input" value="${empEsc}" maxlength="100">
                                    </div>
                                </div>
                                <div class="pb-sup-grid-2" style="margin-bottom:8px;">
                                    <div class="pb-sup-field" style="margin-bottom:0;">
                                        <label>Correo del cliente</label>
                                        <input type="email" id="pbEditCliEmail_${idx}" class="pb-sup-input" value="${emailEsc}" maxlength="120">
                                    </div>
                                    <div class="pb-sup-field" style="margin-bottom:0;">
                                        <label>Nueva clave inicial (solo si cambia correo)</label>
                                        <input type="password" id="pbEditCliPass_${idx}" class="pb-sup-input" placeholder="Opcional (mín. 6 car.)" maxlength="64">
                                    </div>
                                </div>
                                <div class="pb-sup-grid-2" style="margin-bottom:8px;">
                                    <div class="pb-sup-field" style="margin-bottom:0;">
                                        <label>Proyecto asignado</label>
                                        <select id="pbEditCliProy_${idx}" class="pb-sup-input"></select>
                                    </div>
                                    <div class="pb-sup-field" style="margin-bottom:0;">
                                        <label>Ubicación (opcional)</label>
                                        <select id="pbEditCliUbic_${idx}" class="pb-sup-input"></select>
                                    </div>
                                </div>
                                <div class="pb-sup-field" style="margin-bottom:8px;">
                                    <label>Sub-ubicación (opcional)</label>
                                    <select id="pbEditCliSub_${idx}" class="pb-sup-input"></select>
                                </div>
                                <div class="pb-sup-edit-footer">
                                    <div class="pb-sup-edit-footer-left">
                                        <button type="button" class="pb-sup-btn-primary" style="padding:6px 12px; font-size:0.78rem;" data-cli-action="save-edit" data-idx="${idx}" data-email="${emailEsc}">
                                            <i class="fas fa-save"></i><span>Guardar cambios</span>
                                        </button>
                                        <button type="button" class="pb-sup-act-btn" data-cli-action="cancel-edit">
                                            Cancelar
                                        </button>
                                    </div>
                                    <button type="button" class="pb-sup-act-btn is-brand" data-cli-action="reset-pwd" data-email="${emailEsc}">
                                        <i class="fas fa-paper-plane"></i><span>Enviar enlace de clave</span>
                                    </button>
                                </div>
                            </div>
                        ` : '';

                        return `
                            <div class="pb-sup-row">
                                <div class="pb-sup-row-main">
                                    <div class="pb-sup-person">
                                        <span class="pb-sup-avatar ${activo ? '' : 'is-disabled'}"><span class="pb-sup-avatar-initials">${iniciales}</span></span>
                                        <div class="pb-sup-person-info">
                                            <div class="pb-sup-person-top">
                                                <span class="pb-sup-person-name ${activo ? '' : 'is-disabled'}">${nomEsc}${empEsc ? ` <span style="font-weight:500;opacity:0.75;">(${empEsc})</span>` : ''}</span>
                                                <span class="pb-sup-status-txt ${activo ? 'is-active' : 'is-disabled'}">· ${activo ? 'Activo' : 'Deshabilitado'}</span>
                                            </div>
                                            <div class="pb-sup-person-email">${emailEsc}</div>
                                            <div style="font-size:0.72rem;font-weight:600;color:#2563eb;margin-top:2px;"><i class="fas fa-building" style="margin-right:4px;"></i>${scopeEsc}</div>
                                        </div>
                                    </div>
                                    <div class="pb-sup-row-actions">
                                        <button type="button" class="pb-sup-act-btn is-brand ${isEditing ? 'is-open' : ''}" data-cli-action="edit" data-email="${emailEsc}">
                                            <i class="fas fa-pen"></i><span>Editar</span>
                                        </button>
                                        <button type="button" class="pb-sup-act-btn ${activo ? 'is-warn' : 'is-ok'}" data-cli-action="toggle" data-email="${emailEsc}" data-next="${activo ? 'Deshabilitado' : 'Activo'}">
                                            <i class="fas ${activo ? 'fa-user-slash' : 'fa-user-check'}"></i><span>${activo ? 'Deshabilitar' : 'Habilitar'}</span>
                                        </button>
                                        <button type="button" class="pb-sup-act-btn is-danger ${isConfirmDel ? 'is-confirm' : ''}" data-cli-action="delete" data-email="${emailEsc}" data-nombre="${nomEsc}">
                                            <i class="fas fa-trash-alt"></i><span>${isConfirmDel ? 'Confirmar' : 'Eliminar'}</span>
                                        </button>
                                    </div>
                                </div>
                                ${editBox}
                            </div>
                        `;
                    }).join('');

                    // Hidratar selects del panel en edición si existe
                    if (editingEmail) {
                        const idx = listaClientes.findIndex(c => c.email === editingEmail);
                        if (idx >= 0) {
                            const cli = listaClientes[idx];
                            const eProy = document.getElementById(`pbEditCliProy_${idx}`);
                            const eUbic = document.getElementById(`pbEditCliUbic_${idx}`);
                            const eSub = document.getElementById(`pbEditCliSub_${idx}`);
                            llenarSelectProyectos(eProy, cli.proyecto || '');
                            llenarSelectUbicaciones(eUbic, eSub, cli.proyecto || '', cli.ubicacion || '', cli.subUbicacion || '');
                            eProy?.addEventListener('change', () => llenarSelectUbicaciones(eUbic, eSub, eProy.value, '', ''));
                            eUbic?.addEventListener('change', () => llenarSelectSubUbicaciones(eSub, eProy.value, eUbic.value, ''));
                        }
                    }
                }

                async function cargarListaInicial() {
                    try {
                        listaClientes = await listarClientesAdminAPI();
                        renderLista();
                    } catch (err) {
                        if (countEl) countEl.textContent = 'Error';
                        if (listaEl) listaEl.innerHTML = `<div class="pb-sup-state-msg is-err">${escapeHtml(err?.message || 'No se pudo cargar la lista de clientes.')}</div>`;
                    }
                }

                async function manejarAgregar() {
                    ocultarMsg();
                    const nombre = (inpNombre?.value || '').trim();
                    const empresa = (inpEmpresa?.value || '').trim();
                    const email = (inpEmail?.value || '').trim();
                    const passwordInicial = inpPass?.value || '';
                    const proyecto = (selProy?.value || '').trim();
                    const ubicacion = (selUbic?.value || '').trim();
                    const subUbicacion = (selSub?.value || '').trim();

                    if (nombre.length < 2) {
                        mostrarMsg('Ingresa el nombre del contacto (mínimo 2 caracteres).', 'err');
                        inpNombre?.focus();
                        return;
                    }
                    if (!email || !email.includes('@')) {
                        mostrarMsg('Ingresa un correo electrónico válido para el cliente.', 'err');
                        inpEmail?.focus();
                        return;
                    }
                    if (!passwordInicial || passwordInicial.length < 6) {
                        mostrarMsg('Define una contraseña inicial de al menos 6 caracteres.', 'err');
                        inpPass?.focus();
                        return;
                    }
                    if (!proyecto) {
                        mostrarMsg('Selecciona el proyecto que podrá consultar este cliente.', 'err');
                        selProy?.focus();
                        return;
                    }

                    btnAdd.disabled = true;
                    const orig = btnAdd.innerHTML;
                    btnAdd.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';
                    try {
                        const res = await agregarClienteAdminAPI({
                            nombre, empresa, email, passwordInicial, proyecto, ubicacion, subUbicacion
                        });
                        listaClientes = res.clientes || [];
                        huboCambios = true;
                        inpNombre.value = '';
                        inpEmpresa.value = '';
                        inpEmail.value = '';
                        inpPass.value = '';
                        selProy.value = '';
                        llenarSelectUbicaciones(selUbic, selSub, '', '', '');
                        setAddCliVisible(false);
                        renderLista();
                        if (res.provision && res.provision.created) {
                            mostrarMsg(`Cliente "${nombre}" creado. Ya puede ingresar al Portal de Clientes con su correo y contraseña.`, 'ok');
                        } else if (res.provision && res.provision.alreadyExists) {
                            mostrarMsg(`Acceso asignado a "${nombre}". Ese correo ya tenía contraseña registrada; puede usarla o restablecerla.`, 'ok');
                        } else {
                            mostrarMsg(`Cliente "${nombre}" autorizado en el Portal de Clientes.`, 'ok');
                        }
                    } catch (err) {
                        mostrarMsg(err?.message || 'No se pudo agregar el cliente.', 'err');
                    } finally {
                        btnAdd.disabled = false;
                        btnAdd.innerHTML = orig;
                    }
                }

                btnAdd?.addEventListener('click', manejarAgregar);

                listaEl?.addEventListener('click', async (ev) => {
                    const btn = ev.target.closest('button[data-cli-action]');
                    if (!btn) return;
                    const action = btn.getAttribute('data-cli-action');
                    const email = btn.getAttribute('data-email') || '';
                    const nombre = btn.getAttribute('data-nombre') || '';
                    ocultarMsg();

                    if (action === 'edit') {
                        editingEmail = (editingEmail === email) ? '' : email;
                        renderLista();
                        return;
                    }
                    if (action === 'cancel-edit') {
                        editingEmail = '';
                        renderLista();
                        return;
                    }
                    if (action === 'reset-pwd') {
                        btn.disabled = true;
                        const orig = btn.innerHTML;
                        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';
                        try {
                            await restablecerPasswordCorreo(email);
                            mostrarMsg(`Enlace de restablecimiento enviado a ${email}.`, 'ok');
                        } catch (err) {
                            mostrarMsg(err?.message || 'No se pudo enviar el enlace.', 'err');
                        } finally {
                            btn.disabled = false;
                            btn.innerHTML = orig;
                        }
                        return;
                    }
                    if (action === 'save-edit') {
                        const idx = btn.getAttribute('data-idx');
                        const cliActual = listaClientes.find(c => c.email === email) || {};
                        const nomNuevo = (document.getElementById(`pbEditCliNom_${idx}`)?.value || '').trim();
                        const empNueva = (document.getElementById(`pbEditCliEmp_${idx}`)?.value || '').trim();
                        const emailNuevo = (document.getElementById(`pbEditCliEmail_${idx}`)?.value || '').trim();
                        const passNueva = document.getElementById(`pbEditCliPass_${idx}`)?.value || '';
                        const proyNuevo = (document.getElementById(`pbEditCliProy_${idx}`)?.value || '').trim();
                        const ubicNueva = (document.getElementById(`pbEditCliUbic_${idx}`)?.value || '').trim();
                        const subNueva = (document.getElementById(`pbEditCliSub_${idx}`)?.value || '').trim();

                        if (nomNuevo.length < 2) {
                            mostrarMsg('Ingresa un nombre válido.', 'err');
                            return;
                        }
                        if (!emailNuevo || !emailNuevo.includes('@')) {
                            mostrarMsg('Ingresa un correo electrónico válido.', 'err');
                            return;
                        }
                        if (!proyNuevo) {
                            mostrarMsg('Selecciona un proyecto asignado.', 'err');
                            return;
                        }
                        if (passNueva && passNueva.length < 6) {
                            mostrarMsg('La contraseña inicial debe tener al menos 6 caracteres.', 'err');
                            return;
                        }

                        btn.disabled = true;
                        const orig = btn.innerHTML;
                        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';
                        try {
                            const res = await actualizarClienteAdminAPI({
                                emailActual: email,
                                emailNuevo,
                                nombre: nomNuevo,
                                empresa: empNueva,
                                proyecto: proyNuevo,
                                ubicacion: ubicNueva,
                                subUbicacion: subNueva,
                                estado: cliActual.estado || 'Activo',
                                passwordInicial: passNueva
                            });
                            listaClientes = res.clientes || [];
                            huboCambios = true;
                            editingEmail = '';
                            renderLista();
                            mostrarMsg(`Cambios guardados para ${nomNuevo}.`, 'ok');
                        } catch (err) {
                            mostrarMsg(err?.message || 'No se pudieron guardar los cambios.', 'err');
                            btn.disabled = false;
                            btn.innerHTML = orig;
                        }
                        return;
                    }
                    if (action === 'toggle') {
                        const nextEstado = btn.getAttribute('data-next');
                        btn.disabled = true;
                        try {
                            const res = await cambiarEstadoClienteAdminAPI({ email, estado: nextEstado });
                            listaClientes = res.clientes || [];
                            huboCambios = true;
                            confirmarDeleteEmail = '';
                            renderLista();
                            mostrarMsg(
                                nextEstado === 'Deshabilitado'
                                    ? `Acceso deshabilitado para ${email}.`
                                    : `Acceso habilitado nuevamente para ${email}.`,
                                'ok'
                            );
                        } catch (err) {
                            mostrarMsg(err?.message || 'No se pudo cambiar el estado.', 'err');
                            btn.disabled = false;
                        }
                        return;
                    }
                    if (action === 'delete') {
                        if (confirmarDeleteEmail !== email) {
                            confirmarDeleteEmail = email;
                            if (confirmarDeleteTimer) clearTimeout(confirmarDeleteTimer);
                            confirmarDeleteTimer = setTimeout(() => {
                                confirmarDeleteEmail = '';
                                if (document.body.contains(listaEl)) renderLista();
                            }, 4500);
                            renderLista();
                            mostrarMsg(`Haz clic nuevamente en "Confirmar" para eliminar el acceso de ${nombre || email}.`, 'err');
                            return;
                        }
                        if (confirmarDeleteTimer) clearTimeout(confirmarDeleteTimer);
                        btn.disabled = true;
                        try {
                            const res = await eliminarClienteAdminAPI({ email });
                            listaClientes = res.clientes || [];
                            huboCambios = true;
                            confirmarDeleteEmail = '';
                            if (editingEmail === email) editingEmail = '';
                            renderLista();
                            mostrarMsg(`Cliente "${nombre || email}" eliminado y acceso revocado.`, 'ok');
                        } catch (err) {
                            mostrarMsg(err?.message || 'No se pudo eliminar el cliente.', 'err');
                            btn.disabled = false;
                        }
                    }
                });

                cargarListaInicial();
            },
            willClose: () => {
                if (confirmarDeleteTimer) clearTimeout(confirmarDeleteTimer);
            }
        });

        return huboCambios;
    }

    async function abrirModalGestionCapitalHumano() {
        const sesion = getSession();
        if (!sesion || sesion.role !== 'admin') return false;

        let listaCuentas = [];
        let huboCambios = false;
        let confirmarDeleteEmail = '';
        let confirmarDeleteTimer = null;
        let editingEmail = '';

        await Swal.fire({
            title: '',
            width: '720px',
            customClass: { popup: 'pb-swal-sheet' },
            html: `
                <div class="pb-modal-header">
                    <div class="pb-modal-head-left">
                        <span class="pb-modal-head-icon"><i class="fas fa-user-tie"></i></span>
                        <div>
                            <h3 class="pb-modal-head-title">Capital Humano</h3>
                            <p class="pb-modal-head-sub">Cuentas con acceso de consulta a Gestión de Empleados en todos los proyectos</p>
                        </div>
                    </div>
                    <button type="button" class="pb-modal-close-btn" data-pb-close aria-label="Cerrar">
                        <i class="fas fa-times"></i>
                    </button>
                </div>

                <div class="pb-modal-body">
                    <div class="pb-sup-toolbar">
                        <div class="pb-sup-toolbar-meta">
                            <span class="pb-sup-kicker" style="margin:0;">Usuarios de Capital Humano configurados</span>
                            <span id="pbGestChCount" class="pb-sup-list-count">Cargando...</span>
                        </div>
                        <button type="button" id="pbBtnToggleAddCh" class="pb-sup-btn-primary pb-sup-btn-sm">
                            <i class="fas fa-user-plus"></i>
                            <span>Agregar usuario</span>
                        </button>
                    </div>

                    <div id="pbAddChWrap" class="pb-sup-section-card" style="display:none;">
                        <div class="pb-sup-form-head">
                            <span class="pb-sup-kicker" style="margin:0;">Nuevo usuario de Capital Humano</span>
                            <button type="button" id="pbBtnCancelAddCh" class="pb-sup-link-btn" style="color:var(--sup-text-muted);">
                                <i class="fas fa-times" style="margin-right:4px;"></i>Cancelar
                            </button>
                        </div>
                        <div class="pb-sup-grid-2">
                            <input id="pbNewChNombre" class="pb-sup-input" type="text" maxlength="80" placeholder="Nombre completo *">
                            <input id="pbNewChPuesto" class="pb-sup-input" type="text" maxlength="100" placeholder="Cargo o departamento (opcional)">
                        </div>
                        <div class="pb-sup-grid-2" style="margin-top:8px;">
                            <input id="pbNewChEmail" class="pb-sup-input" type="email" maxlength="120" placeholder="Correo electrónico *">
                            <div class="pb-sup-pwd-box">
                                <input id="pbNewChPass" class="pb-sup-input" type="password" maxlength="64" placeholder="Contraseña inicial (mín. 6 car.) *">
                                <button type="button" id="pbToggleNewChPass" class="pb-sup-eye-btn" aria-label="Mostrar contraseña">
                                    <i class="fas fa-eye"></i>
                                </button>
                            </div>
                        </div>
                        <div class="pb-sup-form-actions">
                            <button type="button" id="pbBtnCancelAddCh2" class="pb-sup-btn-ghost">Cancelar</button>
                            <button type="button" id="pbBtnAddCh" class="pb-sup-btn-primary">
                                <i class="fas fa-check"></i>
                                <span>Guardar usuario</span>
                            </button>
                        </div>
                        <div class="pb-sup-hint">
                            Los usuarios de Capital Humano ingresan directamente al módulo de Gestión de Empleados para consultar todos los proyectos sin acceso a Supervisión ni acciones de edición.
                        </div>
                    </div>

                    <div id="pbGestChMsg" class="pb-sup-alert" role="status"></div>

                    <div id="pbGestChLista" class="pb-sup-list">
                        <div class="pb-sup-state-msg">
                            <i class="fas fa-spinner fa-spin" style="margin-right:6px;"></i>Cargando cuentas...
                        </div>
                    </div>
                </div>
            `,
            showConfirmButton: false,
            showCancelButton: false,
            showCloseButton: false,
            didOpen: () => {
                const popup = Swal.getPopup();
                popup?.querySelector('[data-pb-close]')?.addEventListener('click', () => Swal.close());

                const addChWrap = document.getElementById('pbAddChWrap');
                const btnToggleAddCh = document.getElementById('pbBtnToggleAddCh');
                const btnCancelAddCh = document.getElementById('pbBtnCancelAddCh');
                const btnCancelAddCh2 = document.getElementById('pbBtnCancelAddCh2');
                const inpNombre = document.getElementById('pbNewChNombre');
                const inpPuesto = document.getElementById('pbNewChPuesto');
                const inpEmail = document.getElementById('pbNewChEmail');
                const inpPass = document.getElementById('pbNewChPass');
                const btnTogglePass = document.getElementById('pbToggleNewChPass');
                const btnAdd = document.getElementById('pbBtnAddCh');
                const msgEl = document.getElementById('pbGestChMsg');
                const listaEl = document.getElementById('pbGestChLista');
                const countEl = document.getElementById('pbGestChCount');

                function setAddChVisible(mostrar) {
                    if (!addChWrap) return;
                    addChWrap.style.display = mostrar ? 'block' : 'none';
                    if (btnToggleAddCh) {
                        btnToggleAddCh.innerHTML = mostrar
                            ? '<i class="fas fa-minus"></i><span>Ocultar</span>'
                            : '<i class="fas fa-user-plus"></i><span>Agregar usuario</span>';
                    }
                    if (mostrar) setTimeout(() => inpNombre?.focus(), 40);
                }

                btnToggleAddCh?.addEventListener('click', () => {
                    const visible = addChWrap && addChWrap.style.display !== 'none';
                    setAddChVisible(!visible);
                });
                btnCancelAddCh?.addEventListener('click', () => setAddChVisible(false));
                btnCancelAddCh2?.addEventListener('click', () => setAddChVisible(false));

                btnTogglePass?.addEventListener('click', () => {
                    if (!inpPass) return;
                    const show = inpPass.type === 'password';
                    inpPass.type = show ? 'text' : 'password';
                    btnTogglePass.innerHTML = show ? '<i class="fas fa-eye-slash"></i>' : '<i class="fas fa-eye"></i>';
                });

                function mostrarMsg(txt, tipo = 'ok') {
                    if (!msgEl) return;
                    msgEl.textContent = txt;
                    msgEl.classList.remove('is-ok', 'is-err');
                    msgEl.classList.add(tipo === 'err' ? 'is-err' : 'is-ok');
                    msgEl.style.display = 'block';
                }
                function limpiarMsg() {
                    if (!msgEl) return;
                    msgEl.style.display = 'none';
                    msgEl.textContent = '';
                    msgEl.classList.remove('is-ok', 'is-err');
                }

                function renderLista() {
                    if (!listaEl) return;
                    const activos = listaCuentas.filter(c => c.estado !== 'Deshabilitado').length;
                    if (countEl) countEl.textContent = `${activos} activo${activos === 1 ? '' : 's'} de ${listaCuentas.length}`;

                    if (!listaCuentas.length) {
                        listaEl.innerHTML = `<div class="pb-sup-state-msg">Aún no hay cuentas de Capital Humano registradas.</div>`;
                        return;
                    }

                    listaEl.innerHTML = listaCuentas.map((c) => {
                        const activo = c.estado !== 'Deshabilitado';
                        const iniciales = escapeHtml(obtenerInicialesSup(c.nombre || c.email));
                        const emailEsc = escapeHtml(c.email);
                        const nombreEsc = escapeHtml(c.nombre);
                        const puestoEsc = escapeHtml(c.puesto || '');
                        const confirmando = confirmarDeleteEmail === c.email;
                        const estaEditando = editingEmail === c.email;

                        const editorHtml = estaEditando ? `
                            <div class="pb-sup-edit-box" data-ch-editor="${emailEsc}">
                                <div class="pb-sup-grid-2" style="margin-bottom:8px;">
                                    <div class="pb-sup-field" style="margin-bottom:0;">
                                        <label>Nombre completo</label>
                                        <input type="text" class="pb-sup-input" data-ch-field="nombre" value="${nombreEsc}" maxlength="80">
                                    </div>
                                    <div class="pb-sup-field" style="margin-bottom:0;">
                                        <label>Cargo o departamento</label>
                                        <input type="text" class="pb-sup-input" data-ch-field="puesto" value="${puestoEsc}" maxlength="100" placeholder="Opcional">
                                    </div>
                                </div>
                                <div class="pb-sup-grid-2" style="margin-bottom:8px;">
                                    <div class="pb-sup-field" style="margin-bottom:0;">
                                        <label>Correo electrónico</label>
                                        <input type="email" class="pb-sup-input" data-ch-field="email" value="${emailEsc}" maxlength="120">
                                    </div>
                                    <div class="pb-sup-field" style="margin-bottom:0;">
                                        <label>Nueva clave inicial (solo si cambia correo)</label>
                                        <input type="password" class="pb-sup-input" data-ch-field="password" maxlength="64" placeholder="Opcional (mín. 6 car.)">
                                    </div>
                                </div>
                                <div class="pb-sup-edit-footer">
                                    <div class="pb-sup-edit-footer-left">
                                        <button type="button" class="pb-sup-btn-primary" style="padding:6px 12px; font-size:0.78rem;" data-ch-action="save-edit" data-email="${emailEsc}">
                                            <i class="fas fa-save"></i><span>Guardar cambios</span>
                                        </button>
                                        <button type="button" class="pb-sup-act-btn" data-ch-action="cancel-edit" data-email="${emailEsc}">
                                            Cancelar
                                        </button>
                                    </div>
                                    <button type="button" class="pb-sup-act-btn is-brand" data-ch-action="reset-pwd" data-email="${emailEsc}">
                                        <i class="fas fa-paper-plane"></i><span>Enviar enlace de clave</span>
                                    </button>
                                </div>
                            </div>
                        ` : '';

                        const fotoChUrl = (c.photoUrl && /^https?:\/\//i.test(String(c.photoUrl).trim())) ? escapeHtml(String(c.photoUrl).trim()) : '';
                        const avatarChHtml = fotoChUrl
                            ? `<img src="${fotoChUrl}" alt="${nombreEsc}" onerror="this.remove();"><span class="pb-sup-avatar-initials">${iniciales}</span>`
                            : `<span class="pb-sup-avatar-initials">${iniciales}</span>`;

                        return `
                            <div class="pb-sup-row">
                                <div class="pb-sup-row-main">
                                    <div class="pb-sup-person">
                                        <span class="pb-sup-avatar ${activo ? '' : 'is-disabled'} ${fotoChUrl ? 'has-photo' : ''}">${avatarChHtml}</span>
                                        <div class="pb-sup-person-info">
                                            <div class="pb-sup-person-top">
                                                <span class="pb-sup-person-name ${activo ? '' : 'is-disabled'}">${nombreEsc}</span>
                                                <span class="pb-sup-status-txt ${activo ? 'is-active' : 'is-disabled'}">· ${activo ? 'Activo' : 'Deshabilitado'}</span>
                                            </div>
                                            <div class="pb-sup-person-email">${emailEsc}</div>
                                            ${puestoEsc ? `<div style="font-size:0.72rem;font-weight:600;color:#2563eb;margin-top:2px;"><i class="fas fa-briefcase" style="margin-right:4px;"></i>${puestoEsc}</div>` : ''}
                                        </div>
                                    </div>
                                    <div class="pb-sup-row-actions">
                                        <button type="button" class="pb-sup-act-btn is-brand ${estaEditando ? 'is-open' : ''}" data-ch-action="edit" data-email="${emailEsc}">
                                            <i class="fas fa-pen"></i><span>Editar</span>
                                        </button>
                                        <button type="button" class="pb-sup-act-btn ${activo ? 'is-warn' : 'is-ok'}" data-ch-action="toggle" data-email="${emailEsc}" data-estado="${activo ? 'Deshabilitado' : 'Activo'}">
                                            <i class="fas ${activo ? 'fa-user-slash' : 'fa-user-check'}"></i><span>${activo ? 'Deshabilitar' : 'Habilitar'}</span>
                                        </button>
                                        <button type="button" class="pb-sup-act-btn is-danger ${confirmando ? 'is-confirm' : ''}" data-ch-action="delete" data-email="${emailEsc}" data-nombre="${nombreEsc}">
                                            <i class="fas fa-trash-alt"></i><span>${confirmando ? 'Confirmar' : 'Eliminar'}</span>
                                        </button>
                                    </div>
                                </div>
                                ${editorHtml}
                            </div>
                        `;
                    }).join('');
                }

                async function cargarListaInicial() {
                    try {
                        listaCuentas = await listarCapitalHumanoAdminAPI();
                        renderLista();
                    } catch (err) {
                        if (listaEl) listaEl.innerHTML = `<div class="pb-sup-state-msg is-err">${escapeHtml(err?.message || 'No se pudo cargar la lista.')}</div>`;
                    }
                }

                btnAdd?.addEventListener('click', async () => {
                    limpiarMsg();
                    const nombre = (inpNombre?.value || '').trim();
                    const puesto = (inpPuesto?.value || '').trim();
                    const email = (inpEmail?.value || '').trim().toLowerCase();
                    const passwordInicial = inpPass?.value || '';

                    if (nombre.length < 2) {
                        mostrarMsg('Ingresa el nombre completo (mínimo 2 caracteres).', 'err');
                        inpNombre?.focus();
                        return;
                    }
                    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
                        mostrarMsg('Ingresa un correo electrónico válido.', 'err');
                        inpEmail?.focus();
                        return;
                    }
                    if (passwordInicial.length < 6) {
                        mostrarMsg('Define una contraseña inicial de al menos 6 caracteres.', 'err');
                        inpPass?.focus();
                        return;
                    }

                    btnAdd.disabled = true;
                    btnAdd.innerHTML = '<i class="fas fa-spinner fa-spin"></i><span>Creando...</span>';
                    try {
                        const res = await agregarCapitalHumanoAdminAPI({ nombre, puesto, email, passwordInicial });
                        listaCuentas = res.cuentas || [];
                        huboCambios = true;
                        if (inpNombre) inpNombre.value = '';
                        if (inpPuesto) inpPuesto.value = '';
                        if (inpEmail) inpEmail.value = '';
                        if (inpPass) inpPass.value = '';
                        setAddChVisible(false);
                        renderLista();
                        mostrarMsg(`Usuario "${nombre}" agregado a Capital Humano. Ya puede ingresar con su correo y contraseña.`, 'ok');
                    } catch (err) {
                        mostrarMsg(err?.message || 'No se pudo agregar el usuario.', 'err');
                    } finally {
                        btnAdd.disabled = false;
                        btnAdd.innerHTML = '<i class="fas fa-check"></i><span>Guardar usuario</span>';
                    }
                });

                listaEl?.addEventListener('click', async (ev) => {
                    const btn = ev.target.closest('button[data-ch-action]');
                    if (!btn) return;
                    const action = btn.getAttribute('data-ch-action');
                    const email = btn.getAttribute('data-email') || '';
                    const nombre = btn.getAttribute('data-nombre') || '';
                    limpiarMsg();

                    if (action === 'edit') {
                        editingEmail = (editingEmail === email) ? '' : email;
                        renderLista();
                        return;
                    }
                    if (action === 'cancel-edit') {
                        editingEmail = '';
                        renderLista();
                        return;
                    }
                    if (action === 'reset-pwd') {
                        btn.disabled = true;
                        const prevHtml = btn.innerHTML;
                        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i><span>Enviando...</span>';
                        try {
                            await restablecerPasswordCorreo(email);
                            mostrarMsg(`Enlace de restablecimiento enviado a ${email}.`, 'ok');
                        } catch (err) {
                            mostrarMsg(err?.message || 'No se pudo enviar el enlace de clave.', 'err');
                        } finally {
                            btn.disabled = false;
                            btn.innerHTML = prevHtml;
                        }
                        return;
                    }
                    if (action === 'save-edit') {
                        const editor = listaEl.querySelector(`.pb-sup-edit-box[data-ch-editor="${CSS.escape(email)}"]`);
                        if (!editor) return;
                        const nombreNuevo = (editor.querySelector('[data-ch-field="nombre"]')?.value || '').trim();
                        const puestoNuevo = (editor.querySelector('[data-ch-field="puesto"]')?.value || '').trim();
                        const emailNuevo = (editor.querySelector('[data-ch-field="email"]')?.value || '').trim().toLowerCase();
                        const passNuevo = editor.querySelector('[data-ch-field="password"]')?.value || '';
                        const actual = listaCuentas.find(c => c.email === email);

                        if (nombreNuevo.length < 2) { mostrarMsg('Ingresa un nombre válido.', 'err'); return; }
                        if (!emailNuevo || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailNuevo)) { mostrarMsg('Ingresa un correo electrónico válido.', 'err'); return; }
                        if (passNuevo && passNuevo.length < 6) { mostrarMsg('La contraseña debe tener al menos 6 caracteres.', 'err'); return; }

                        btn.disabled = true;
                        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i><span>Guardando...</span>';
                        try {
                            const res = await actualizarCapitalHumanoAdminAPI({
                                emailActual: email,
                                emailNuevo,
                                nombre: nombreNuevo,
                                puesto: puestoNuevo,
                                passwordInicial: passNuevo,
                                estado: actual ? actual.estado : 'Activo'
                            });
                            listaCuentas = res.cuentas || [];
                            huboCambios = true;
                            editingEmail = '';
                            renderLista();
                            mostrarMsg(`Datos actualizados para "${nombreNuevo}".`, 'ok');
                        } catch (err) {
                            mostrarMsg(err?.message || 'No se pudieron guardar los cambios.', 'err');
                            btn.disabled = false;
                            btn.innerHTML = '<i class="fas fa-save"></i><span>Guardar cambios</span>';
                        }
                        return;
                    }
                    if (action === 'toggle') {
                        const nuevoEstado = btn.getAttribute('data-estado') || 'Activo';
                        btn.disabled = true;
                        try {
                            const res = await cambiarEstadoCapitalHumanoAdminAPI({ email, estado: nuevoEstado });
                            listaCuentas = res.cuentas || [];
                            huboCambios = true;
                            renderLista();
                            mostrarMsg(
                                nuevoEstado === 'Deshabilitado'
                                    ? `Acceso deshabilitado para ${email}.`
                                    : `Acceso habilitado nuevamente para ${email}.`,
                                'ok'
                            );
                        } catch (err) {
                            mostrarMsg(err?.message || 'No se pudo cambiar el estado.', 'err');
                            btn.disabled = false;
                        }
                        return;
                    }
                    if (action === 'delete') {
                        if (confirmarDeleteEmail !== email) {
                            confirmarDeleteEmail = email;
                            if (confirmarDeleteTimer) clearTimeout(confirmarDeleteTimer);
                            confirmarDeleteTimer = setTimeout(() => {
                                confirmarDeleteEmail = '';
                                if (document.body.contains(listaEl)) renderLista();
                            }, 4500);
                            renderLista();
                            mostrarMsg(`Haz clic nuevamente en "Confirmar" para eliminar el acceso de ${nombre || email}.`, 'err');
                            return;
                        }
                        if (confirmarDeleteTimer) clearTimeout(confirmarDeleteTimer);
                        btn.disabled = true;
                        try {
                            const res = await eliminarCapitalHumanoAdminAPI({ email });
                            listaCuentas = res.cuentas || [];
                            huboCambios = true;
                            confirmarDeleteEmail = '';
                            if (editingEmail === email) editingEmail = '';
                            renderLista();
                            mostrarMsg(`Usuario "${nombre || email}" eliminado de Capital Humano.`, 'ok');
                        } catch (err) {
                            mostrarMsg(err?.message || 'No se pudo eliminar el usuario.', 'err');
                            btn.disabled = false;
                        }
                    }
                });

                cargarListaInicial();
            },
            willClose: () => {
                if (confirmarDeleteTimer) clearTimeout(confirmarDeleteTimer);
            }
        });

        return huboCambios;
    }

    // ==================== FOTOS DE PERFIL DE SUPERVISORES (VISTA ADMIN Y PROPIA) ====================
    function normalizarUrlFotoPerfil(url) {
        const u = String(url || '').trim();
        if (!u || !/^https?:\/\//i.test(u)) return '';
        const m1 = u.match(/drive\.google\.com\/file\/d\/([^/?#]+)/i);
        const m2 = u.match(/[?&]id=([^&#]+)/i);
        const fileId = (m1 && m1[1]) || (/drive\.google\.com/i.test(u) && m2 && m2[1]) || '';
        if (fileId) return `https://lh3.googleusercontent.com/d/${encodeURIComponent(fileId)}=w160`;
        return u;
    }

    function obtenerUrlFotoAltaResolucion(url) {
        const u = String(url || '').trim();
        if (!u || !/^https?:\/\//i.test(u)) return '';
        const m1 = u.match(/drive\.google\.com\/file\/d\/([^/?#]+)/i);
        const m2 = u.match(/[?&]id=([^&#]+)/i);
        const fileId = (m1 && m1[1]) || (/drive\.google\.com/i.test(u) && m2 && m2[1]) || '';
        if (fileId) return `https://lh3.googleusercontent.com/d/${encodeURIComponent(fileId)}=w1200`;
        if (/lh3\.googleusercontent\.com\/d\//i.test(u)) {
            return u.replace(/=w\d+$/i, '=w1200');
        }
        return u;
    }

    let _avatarLightboxEl = null;
    function cerrarVistaPreviaFotoPerfil() {
        if (!_avatarLightboxEl) return;
        _avatarLightboxEl.classList.remove('is-open');
    }

    function abrirVistaPreviaFotoPerfil(photoUrl, nombre = '') {
        const urlFinal = obtenerUrlFotoAltaResolucion(photoUrl);
        if (!urlFinal) return;
        if (!_avatarLightboxEl) {
            const overlay = document.createElement('div');
            overlay.id = 'pbAvatarLightbox';
            overlay.className = 'pb-avatar-lightbox';
            overlay.setAttribute('role', 'dialog');
            overlay.setAttribute('aria-modal', 'true');
            overlay.setAttribute('aria-label', 'Vista previa de foto de perfil');
            overlay.innerHTML = `
                <div class="pb-avatar-lightbox-card">
                    <button type="button" class="pb-avatar-lightbox-close" aria-label="Cerrar">
                        <i class="fas fa-times"></i>
                    </button>
                    <div class="pb-avatar-lightbox-frame">
                        <img class="pb-avatar-lightbox-img" src="" alt="Foto de perfil" referrerpolicy="no-referrer">
                    </div>
                    <div class="pb-avatar-lightbox-meta">
                        <div class="pb-avatar-lightbox-name"></div>
                    </div>
                </div>
            `;
            overlay.addEventListener('click', (ev) => {
                if (ev.target === overlay || ev.target.closest('.pb-avatar-lightbox-close')) {
                    cerrarVistaPreviaFotoPerfil();
                }
            });
            document.addEventListener('keydown', (ev) => {
                if (ev.key === 'Escape' && overlay.classList.contains('is-open')) {
                    cerrarVistaPreviaFotoPerfil();
                }
            });
            document.body.appendChild(overlay);
            _avatarLightboxEl = overlay;
        }
        const imgEl = _avatarLightboxEl.querySelector('.pb-avatar-lightbox-img');
        const nameEl = _avatarLightboxEl.querySelector('.pb-avatar-lightbox-name');
        if (imgEl) {
            imgEl.onerror = () => {
                const fb = normalizarUrlFotoPerfil(photoUrl);
                if (fb && imgEl.src !== fb) imgEl.src = fb;
            };
            imgEl.src = urlFinal;
            imgEl.alt = nombre || 'Foto de perfil';
        }
        if (nameEl) {
            nameEl.textContent = String(nombre || '').trim() || 'Foto de perfil';
        }
        requestAnimationFrame(() => _avatarLightboxEl && _avatarLightboxEl.classList.add('is-open'));
    }

    if (!window.__pbAvatarLightboxListenerAttached) {
        window.__pbAvatarLightboxListenerAttached = true;
        document.addEventListener('click', (ev) => {
            const target = ev.target && ev.target.closest ? ev.target.closest('[data-pb-photo-url]') : null;
            if (!target) return;
            const ses = getSession();
            const esSelf = target.getAttribute('data-pb-photo-self') === '1';
            if (!esSelf && (!ses || ses.role !== 'admin')) return;
            const url = target.getAttribute('data-pb-photo-url') || '';
            const nombre = target.getAttribute('data-pb-photo-name') || '';
            if (!url) return;
            ev.preventDefault();
            ev.stopPropagation();
            abrirVistaPreviaFotoPerfil(url, nombre);
        }, true);
    }

    function obtenerMapaFotosLocal() {
        if (window.SUPERVISION_FB && typeof window.SUPERVISION_FB.leerCacheFotosSupervisores === 'function') {
            return window.SUPERVISION_FB.leerCacheFotosSupervisores() || {};
        }
        try {
            const raw = localStorage.getItem('pibrisa_sup_photos_v1');
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && parsed.map && typeof parsed.map === 'object') return parsed.map;
            }
        } catch (e) {}
        return {};
    }

    function normalizarClaveBusqueda(v) {
        return String(v || '')
            .trim()
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '');
    }

    function obtenerDirectorioUsuariosLocal() {
        if (window.SUPERVISION_FB && typeof window.SUPERVISION_FB.leerCacheDirectorioUsuarios === 'function') {
            return window.SUPERVISION_FB.leerCacheDirectorioUsuarios() || {};
        }
        try {
            const raw = localStorage.getItem('pibrisa_sup_dir_v1');
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && parsed.map && typeof parsed.map === 'object') return parsed.map;
            }
        } catch (e) {}
        return {};
    }

    function resolverNombrePorEmail(email) {
        const key = String(email || '').trim().toLowerCase();
        if (!key) return '';
        const dir = obtenerDirectorioUsuariosLocal();
        if (dir[key] && String(dir[key]).trim().toLowerCase() !== 'administrador') {
            return String(dir[key]).trim();
        }
        const ses = getSession();
        if (ses && String(ses.email || '').trim().toLowerCase() === key) {
            const cand = String(ses.role === 'admin' ? (ses.displayName || '') : (ses.supervisor || ses.displayName || '')).trim();
            if (cand && cand.toLowerCase() !== 'administrador') return cand;
        }
        return '';
    }

    function obtenerFotoSupervisor(nombreOEmail) {
        const key = String(nombreOEmail || '').trim().toLowerCase();
        if (!key || key === 'administrador') return '';
        const keySinAc = normalizarClaveBusqueda(key);
        const map = obtenerMapaFotosLocal();
        if (map[key]) return normalizarUrlFotoPerfil(map[key]);
        if (keySinAc && map[keySinAc]) return normalizarUrlFotoPerfil(map[keySinAc]);
        if (key.includes('@')) {
            const nomByEmail = resolverNombrePorEmail(key);
            if (nomByEmail) {
                const k2 = nomByEmail.toLowerCase();
                const k2SinAc = normalizarClaveBusqueda(k2);
                if (map[k2]) return normalizarUrlFotoPerfil(map[k2]);
                if (k2SinAc && map[k2SinAc]) return normalizarUrlFotoPerfil(map[k2SinAc]);
            }
        }
        const ses = getSession();
        if (ses && ses.photoUrl) {
            const sesNom = String(ses.role === 'admin' ? (ses.displayName || '') : (ses.supervisor || ses.displayName || '')).trim().toLowerCase();
            const sesNomSinAc = normalizarClaveBusqueda(sesNom);
            const sesEmail = String(ses.email || '').trim().toLowerCase();
            if ((sesNom && (sesNom === key || (sesNomSinAc && sesNomSinAc === keySinAc))) || (sesEmail && sesEmail === key)) {
                return normalizarUrlFotoPerfil(ses.photoUrl);
            }
        }
        return '';
    }

    async function sincronizarFotosSupervisoresAdmin(forzarRed = false) {
        const ses = getSession();
        if (!ses || ses.role !== 'admin') return obtenerMapaFotosLocal();
        if (window.SUPERVISION_FB && typeof window.SUPERVISION_FB.obtenerMapaFotosSupervisores === 'function') {
            try {
                return await window.SUPERVISION_FB.obtenerMapaFotosSupervisores(forzarRed);
            } catch (e) {}
        }
        return obtenerMapaFotosLocal();
    }

    function renderAvatarSupervisorHtml(nombre, opts = {}) {
        const cleanName = String(nombre || '').trim() || 'Sin asignar';
        const size = ['xs', 'sm', 'md', 'lg'].includes(opts.size) ? opts.size : 'sm';
        const extraClass = opts.extraClass ? ` ${String(opts.extraClass).trim()}` : '';
        const showName = opts.showName !== false;
        const iniciales = escapeHtml(obtenerInicialesSup(cleanName));
        const nameEsc = escapeHtml(cleanName);
        const rawUrl = String(opts.photoUrl || obtenerFotoSupervisor(cleanName) || '').trim();
        const fotoUrl = normalizarUrlFotoPerfil(rawUrl);
        const ses = getSession();
        const esClickable = Boolean(fotoUrl && ses && ses.role === 'admin');

        const inner = fotoUrl
            ? `<img src="${escapeHtml(fotoUrl)}" alt="${nameEsc}" referrerpolicy="no-referrer" loading="lazy" onerror="this.style.display='none'; if(this.nextElementSibling) this.nextElementSibling.style.display='inline-flex';"><span class="pb-sup-avatar-initials" style="display:none;">${iniciales}</span>`
            : `<span class="pb-sup-avatar-initials">${iniciales}</span>`;

        const photoAttrs = esClickable
            ? ` data-pb-photo-url="${escapeHtml(rawUrl || fotoUrl)}" data-pb-photo-name="${nameEsc}" title="Ver foto de ${nameEsc}"`
            : ` title="${nameEsc}"`;
        const avatarSpan = `<span class="pb-sup-inline-avatar is-${size}${esClickable ? ' is-photo-clickable' : ''}${extraClass}"${photoAttrs}>${inner}</span>`;
        if (!showName) return avatarSpan;
        const labelHtml = opts.nameHtml !== undefined && opts.nameHtml !== null && opts.nameHtml !== ''
            ? opts.nameHtml
            : `<span class="pb-sup-inline-name">${nameEsc}</span>`;
        return `<span class="pb-sup-inline-person">${avatarSpan}${labelHtml}</span>`;
    }

    // Compatibilidad con llamadas legadas
    function prefetchAgendaMesActual() { return Promise.resolve(null); }
    function getCachedAgenda() { return null; }
    function setCachedAgenda() {}
    function clearAgendaCache() {}

    return {
        getSession,
        saveSession,
        updateSessionPhotoUrl,
        syncPageSessionSignature,
        clearSession,
        cerrarSesionCompleta,
        ensureFirebaseSession,
        iniciarSesionGoogle,
        iniciarSesionCorreo,
        activarCuentaAutorizada,
        registrarCuentaCorreo: activarCuentaAutorizada,
        cambiarPasswordPropia,
        restablecerPasswordCorreo,
        getPageSnapshotCache,
        setPageSnapshotCache,
        clearPageSnapshotCaches,
        getSupervisores,
        getCachedSupervisores,
        setCachedSupervisores,
        cargarSupervisoresActivosAPI,
        obtenerSupervisoresAdminAPI,
        agregarSupervisorAPI,
        actualizarEmailSupervisorAPI,
        cambiarEstadoSupervisorAPI,
        cambiarRolSupervisorAPI,
        eliminarSupervisorAPI,
        listarClientesAdminAPI,
        agregarClienteAdminAPI,
        actualizarClienteAdminAPI,
        cambiarEstadoClienteAdminAPI,
        eliminarClienteAdminAPI,
        listarCapitalHumanoAdminAPI,
        agregarCapitalHumanoAdminAPI,
        actualizarCapitalHumanoAdminAPI,
        cambiarEstadoCapitalHumanoAdminAPI,
        eliminarCapitalHumanoAdminAPI,
        getCachedAgenda,
        setCachedAgenda,
        clearAgendaCache,
        getCachedProyectos,
        setCachedProyectos,
        prefetchAgendaMesActual,
        abrirModalLogin,
        abrirModalCambiarPassword,
        abrirModalGestionSupervisores,
        abrirModalGestionClientes,
        abrirModalGestionCapitalHumano,
        normalizarUrlFotoPerfil,
        obtenerUrlFotoAltaResolucion,
        abrirVistaPreviaFotoPerfil,
        cerrarVistaPreviaFotoPerfil,
        obtenerFotoSupervisor,
        resolverNombrePorEmail,
        sincronizarFotosSupervisoresAdmin,
        renderAvatarSupervisorHtml
    };
})();
