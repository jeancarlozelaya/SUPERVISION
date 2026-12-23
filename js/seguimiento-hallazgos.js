const URL_SCRIPT_GOOGLE = window.PIBRISA_ENDPOINTS.SUPERVISION_DATOS;
const STORAGE_CFG_KEY = 'pibrisa_hallazgos_proyecto_cfg';

let proyectosDisponibles = [];
let configProyecto = null; // { proyecto, password }
let datosHallazgos = [];
let filtroEstado = 'PENDIENTES';
let hallazgoEditando = null;
let fotoDespuesBase64 = '';
let eliminarFotoDespues = false;
let pdfDescargaFn = null;

let modalAtender = null;
let modalConfigProyecto = null;
let modalPDF = null;

let loadingDelayTimer = null;

function showLoading(titulo = 'Por favor espera un momento...', sub = '') {
    if (loadingDelayTimer) {
        clearTimeout(loadingDelayTimer);
        loadingDelayTimer = null;
    }
    const ov = document.getElementById('overlay');
    const h4 = document.querySelector('#loadingMessage h4');
    const p = document.getElementById('loadingSubtext');
    if (h4) h4.textContent = 'Por favor espera un momento...';
    const detalle = sub || (titulo && titulo !== 'Por favor espera un momento...' && titulo !== 'Procesando...' ? titulo : '');
    if (p) {
        p.textContent = detalle;
        p.style.display = detalle ? 'block' : 'none';
    }
    if (ov) ov.style.display = 'flex';
}

function showLoadingDelayed(titulo = 'Por favor espera un momento...', sub = '', delayMs = 400) {
    if (loadingDelayTimer) clearTimeout(loadingDelayTimer);
    loadingDelayTimer = setTimeout(() => {
        loadingDelayTimer = null;
        showLoading(titulo, sub);
    }, delayMs);
}

function hideLoading() {
    if (loadingDelayTimer) {
        clearTimeout(loadingDelayTimer);
        loadingDelayTimer = null;
    }
    const ov = document.getElementById('overlay');
    if (ov) ov.style.display = 'none';
}

function escapeHtml(str) {
    return String(str === null || str === undefined ? '' : str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function leerConfigLocal() {
    try {
        const raw = localStorage.getItem(STORAGE_CFG_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (parsed && parsed.proyecto && parsed.password) return parsed;
    } catch (e) {}
    return null;
}

function guardarConfigLocal(proyecto, password) {
    configProyecto = { proyecto, password };
    try {
        localStorage.setItem(STORAGE_CFG_KEY, JSON.stringify(configProyecto));
    } catch (e) {}
}

function limpiarConfigLocal() {
    configProyecto = null;
    try { localStorage.removeItem(STORAGE_CFG_KEY); } catch (e) {}
}

let sesionSupervision = null;
let proyectoFiltroSesion = 'TODOS';
let unsubHallazgosFB = null;
let primerSnapshotHalRecibido = false;
let uidCargadoHal = null;
let cerradosCargadosHal = false;
let cargandoCerradosHal = false;

function esModoSesion() {
    return Boolean(sesionSupervision && (sesionSupervision.uid || sesionSupervision.token));
}

function getSessionTokenActual() {
    return (sesionSupervision && sesionSupervision.token) ? sesionSupervision.token : '';
}

function detenerSuscripcionHallazgosFB() {
    try { if (typeof unsubHallazgosFB === 'function') unsubHallazgosFB(); } catch (e) {}
    unsubHallazgosFB = null;
    primerSnapshotHalRecibido = false;
    uidCargadoHal = null;
    cerradosCargadosHal = false;
    cargandoCerradosHal = false;
}

function getProyectoOperativo(h = null) {
    if (h && h.proyecto) return h.proyecto;
    if (esModoSesion()) {
        return proyectoFiltroSesion !== 'TODOS' ? proyectoFiltroSesion : '';
    }
    return configProyecto ? configProyecto.proyecto : '';
}

function normProyectoClaveHal(v) {
    return String(v || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function obtenerProyectosPermitidosAdminHal() {
    if (!esModoSesion() || !sesionSupervision || sesionSupervision.role !== 'admin') return null;
    if (!window.SUPERVISION_FB) return null;
    if (typeof window.SUPERVISION_FB.esSuperAdminPrincipal === 'function' && window.SUPERVISION_FB.esSuperAdminPrincipal(sesionSupervision.email || '')) {
        return null;
    }
    if (typeof window.SUPERVISION_FB.obtenerPermisosAdminParaUsuario !== 'function') return null;
    const perms = window.SUPERVISION_FB.obtenerPermisosAdminParaUsuario(sesionSupervision.email || '', sesionSupervision.role || '');
    if (!perms || perms.supProyectosTodos !== false) return null;
    return new Set((Array.isArray(perms.supProyectos) ? perms.supProyectos : []).map(normProyectoClaveHal).filter(Boolean));
}

function poblarSelectWorkspaceSesion() {
    const sel = document.getElementById('workspaceProyectoSelect');
    if (!sel) return;
    const prev = proyectoFiltroSesion || 'TODOS';
    const permitidos = obtenerProyectosPermitidosAdminHal();
    const visiblesProys = (proyectosDisponibles || []).filter(p => !permitidos || permitidos.has(normProyectoClaveHal(p)));
    sel.innerHTML = '';
    const optTodos = document.createElement('option');
    optTodos.value = 'TODOS';
    optTodos.textContent = permitidos ? 'Todos mis proyectos' : 'Todos los proyectos';
    sel.appendChild(optTodos);

    visiblesProys.forEach(p => {
        const opt = document.createElement('option');
        opt.value = p;
        opt.textContent = p;
        sel.appendChild(opt);
    });
    sel.value = (prev && (prev === 'TODOS' || visiblesProys.includes(prev))) ? prev : 'TODOS';
    proyectoFiltroSesion = sel.value;
}

window.addEventListener('DOMContentLoaded', async () => {
    modalAtender = new bootstrap.Modal(document.getElementById('modalAtender'));
    modalAtender._element.addEventListener('hidden.bs.modal', () => {
        fotoDespuesBase64 = '';
        eliminarFotoDespues = false;
        hallazgoEditando = null;
        document.getElementById('evidenciaDespuesBloque')?.classList.remove('evidencia-faltante', 'drag-over');
    });

    modalConfigProyecto = new bootstrap.Modal(document.getElementById('modalConfigProyecto'));
    modalPDF = new bootstrap.Modal(document.getElementById('modalPDF'));
    modalPDF._element.addEventListener('hidden.bs.modal', () => {
        const body = document.getElementById('pdfModalBody');
        if (body) body.innerHTML = '';
        pdfDescargaFn = null;
    });

    document.getElementById('btnDescargarPdfModal')?.addEventListener('click', () => {
        if (typeof pdfDescargaFn === 'function') pdfDescargaFn();
    });

    document.getElementById('buscarHallazgoInput')?.addEventListener('input', renderizarHallazgos);

    document.getElementById('workspaceProyectoSelect')?.addEventListener('change', function () {
        proyectoFiltroSesion = this.value || 'TODOS';
        actualizarEncabezadoWorkspace();
        // Filtrado instantáneo en memoria sobre los hallazgos sincronizados en tiempo real
        const filtradosProy = getHallazgosScopeProyecto();
        actualizarKPIs(calcularResumenHallazgosLocal(filtradosProy));
        renderizarHallazgos();
    });

    document.getElementById('maFotoDespuesInput')?.addEventListener('change', async function () {
        const file = this.files && this.files[0];
        if (!file) return;
        await procesarArchivoFotoDespues(file);
        this.value = '';
    });

    const bloqueDespues = document.getElementById('evidenciaDespuesBloque');
    if (bloqueDespues) {
        ['dragenter', 'dragover'].forEach(ev => {
            bloqueDespues.addEventListener(ev, e => {
                e.preventDefault();
                e.stopPropagation();
                bloqueDespues.classList.add('drag-over');
            });
        });
        ['dragleave', 'drop'].forEach(ev => {
            bloqueDespues.addEventListener(ev, e => {
                e.preventDefault();
                e.stopPropagation();
                bloqueDespues.classList.remove('drag-over');
            });
        });
        bloqueDespues.addEventListener('drop', async e => {
            const files = e.dataTransfer && e.dataTransfer.files;
            const imgFile = files && Array.from(files).find(f => f.type && f.type.startsWith('image/'));
            if (imgFile) await procesarArchivoFotoDespues(imgFile);
        });
    }

    sesionSupervision = window.SUPERVISION_AUTH ? window.SUPERVISION_AUTH.getSession() : null;
    configProyecto = leerConfigLocal();

    // Poblar proyectos al instante desde catálogo/caché sin bloquear la carga inicial
    if (window.SUPERVISION_AUTH) {
        proyectosDisponibles = window.SUPERVISION_AUTH.getCachedProyectos();
    } else if (window.SUPERVISION_CATALOGOS && window.SUPERVISION_CATALOGOS.CONFIG_PROYECTOS) {
        proyectosDisponibles = Object.keys(window.SUPERVISION_CATALOGOS.CONFIG_PROYECTOS.proyectos || {}).sort();
    }
    poblarSelectProyectos('setupProyectoSelect', configProyecto?.proyecto || '');
    poblarSelectProyectos('cfgProyectoSelect', configProyecto?.proyecto || '');
    poblarSelectWorkspaceSesion();

    if (esModoSesion()) {
        mostrarWorkspace();
        cargarHallazgosProyecto(false);
        if (window.SUPERVISION_AUTH && typeof window.SUPERVISION_AUTH.ensureFirebaseSession === 'function') {
            window.SUPERVISION_AUTH.ensureFirebaseSession().then((fbSes) => {
                if (!fbSes) {
                    detenerSuscripcionHallazgosFB();
                    sesionSupervision = null;
                    if (configProyecto && configProyecto.proyecto) {
                        mostrarWorkspace();
                        cargarHallazgosProyecto(false);
                    } else {
                        cargarListaProyectos();
                        mostrarSetup();
                    }
                    return;
                }
                const cambio = !sesionSupervision || sesionSupervision.uid !== fbSes.uid || sesionSupervision.role !== fbSes.role;
                sesionSupervision = fbSes;
                if (cambio) {
                    detenerSuscripcionHallazgosFB();
                    mostrarWorkspace();
                    cargarHallazgosProyecto(false);
                }
                if (fbSes.role === 'admin' && typeof window.SUPERVISION_AUTH.sincronizarFotosSupervisoresAdmin === 'function') {
                    window.SUPERVISION_AUTH.sincronizarFotosSupervisoresAdmin().then(() => renderizarHallazgos()).catch(() => {});
                }
                if (fbSes.role === 'admin' && window.SUPERVISION_FB && typeof window.SUPERVISION_FB.obtenerPermisosAdmins === 'function') {
                    window.SUPERVISION_FB.obtenerPermisosAdmins(false).then(() => {
                        poblarSelectWorkspaceSesion();
                        const visibles = getHallazgosScopeProyecto();
                        actualizarKPIs(calcularResumenHallazgosLocal(visibles));
                        renderizarHallazgos();
                    }).catch(() => {});
                }
            }).catch(() => {});
        }
        window.addEventListener('pibrisa:fotos-supervisores-actualizadas', () => {
            if (sesionSupervision && sesionSupervision.role === 'admin') renderizarHallazgos();
        });
        window.addEventListener('pibrisa:admin-permisos-actualizados', () => {
            poblarSelectWorkspaceSesion();
            const visibles = getHallazgosScopeProyecto();
            actualizarKPIs(calcularResumenHallazgosLocal(visibles));
            renderizarHallazgos();
        });
    } else if (configProyecto && configProyecto.proyecto) {
        cargarListaProyectos();
        mostrarWorkspace();
        await cargarHallazgosProyecto(false);
    } else {
        cargarListaProyectos();
        mostrarSetup();
        if (window.SUPERVISION_AUTH && typeof window.SUPERVISION_AUTH.ensureFirebaseSession === 'function') {
            window.SUPERVISION_AUTH.ensureFirebaseSession().then((fbSes) => {
                if (fbSes) {
                    sesionSupervision = fbSes;
                    mostrarWorkspace();
                    cargarHallazgosProyecto(false);
                }
            }).catch(() => {});
        }
    }
});

window.addEventListener('pibrisa:catalogo-actualizado', () => {
    const proyectosLive = window.SUPERVISION_AUTH ? window.SUPERVISION_AUTH.getCachedProyectos() : [];
    if (proyectosLive.length) {
        proyectosDisponibles = Array.from(new Set([...proyectosLive, ...(proyectosDisponibles || [])]))
            .sort((a, b) => a.localeCompare(b, 'es'));
        const selSetupVal = document.getElementById('setupProyectoSelect')?.value || configProyecto?.proyecto || '';
        const selCfgVal = document.getElementById('cfgProyectoSelect')?.value || configProyecto?.proyecto || '';
        poblarSelectProyectos('setupProyectoSelect', selSetupVal);
        poblarSelectProyectos('cfgProyectoSelect', selCfgVal);
        poblarSelectWorkspaceSesion();
    }
});

async function cargarListaProyectos() {
    try {
        const resp = await fetch(URL_SCRIPT_GOOGLE, {
            method: 'POST',
            body: JSON.stringify({ action: 'obtenerProyectos' })
        }).then(r => r.json());

        if (resp.status === 'success' && resp.data && Array.isArray(resp.data.proyectos) && resp.data.proyectos.length > 0) {
            proyectosDisponibles = resp.data.proyectos;
            if (window.SUPERVISION_AUTH) window.SUPERVISION_AUTH.setCachedProyectos(proyectosDisponibles);
            const selSetupVal = document.getElementById('setupProyectoSelect')?.value || configProyecto?.proyecto || '';
            const selCfgVal = document.getElementById('cfgProyectoSelect')?.value || configProyecto?.proyecto || '';
            poblarSelectProyectos('setupProyectoSelect', selSetupVal);
            poblarSelectProyectos('cfgProyectoSelect', selCfgVal);
            poblarSelectWorkspaceSesion();
        }
    } catch (e) {
        console.warn('Error cargando lista de proyectos:', e);
    }
}

function poblarSelectProyectos(selectId, seleccionado) {
    const sel = document.getElementById(selectId);
    if (!sel) return;
    sel.innerHTML = '';
    if (!proyectosDisponibles.length) {
        sel.innerHTML = '<option value="">No se encontraron proyectos</option>';
        return;
    }
    const optPlaceholder = document.createElement('option');
    optPlaceholder.value = '';
    optPlaceholder.textContent = 'Selecciona un proyecto...';
    sel.appendChild(optPlaceholder);

    proyectosDisponibles.forEach(p => {
        const opt = document.createElement('option');
        opt.value = p;
        opt.textContent = p;
        if (seleccionado && seleccionado === p) opt.selected = true;
        sel.appendChild(opt);
    });
}

function actualizarEncabezadoWorkspace() {
    const metaEl = document.getElementById('workspaceProyectoMeta');
    const selWrap = document.getElementById('workspaceSelectorProyectoWrap');
    const btnCfg = document.getElementById('btnConfigProyecto');

    if (esModoSesion()) {
        if (selWrap) selWrap.style.display = 'block';
        if (btnCfg) btnCfg.style.display = 'none';
        if (metaEl) {
            const labelProy = proyectoFiltroSesion === 'TODOS' ? 'Todos los proyectos' : proyectoFiltroSesion;
            if (sesionSupervision.role === 'admin') {
                metaEl.innerHTML = `Administrador · <strong>${escapeHtml(labelProy)}</strong>`;
            } else {
                metaEl.innerHTML = `Supervisor: <strong>${escapeHtml(sesionSupervision.supervisor)}</strong> · ${escapeHtml(labelProy)}`;
            }
        }
    } else {
        if (selWrap) selWrap.style.display = 'none';
        if (btnCfg) btnCfg.style.display = 'inline-flex';
        if (metaEl) {
            metaEl.innerHTML = `Proyecto: <strong id="workspaceProyectoNombre">${escapeHtml(configProyecto ? configProyecto.proyecto : '—')}</strong>`;
        }
    }
}

function mostrarSetup() {
    document.getElementById('vistaSetup').style.display = 'flex';
    document.getElementById('vistaWorkspace').style.display = 'none';
    document.getElementById('btnRefrescar').style.display = 'none';
    const btnCfg = document.getElementById('btnConfigProyecto');
    if (btnCfg) btnCfg.style.display = 'none';
    const elProy = document.getElementById('workspaceProyectoNombre');
    if (elProy) elProy.textContent = '—';
}

async function iniciarSesionDesdeSetup() {
    if (!window.SUPERVISION_AUTH || typeof window.SUPERVISION_AUTH.abrirModalLogin !== 'function') return;
    const nueva = await window.SUPERVISION_AUTH.abrirModalLogin({ allowCancel: true });
    if (nueva) {
        sesionSupervision = nueva;
        proyectoFiltroSesion = 'TODOS';
        poblarSelectWorkspaceSesion();
        mostrarWorkspace();
        await cargarHallazgosProyecto(false);
    }
}

function mostrarWorkspace() {
    document.getElementById('vistaSetup').style.display = 'none';
    document.getElementById('vistaWorkspace').style.display = 'block';
    document.getElementById('btnRefrescar').style.display = 'inline-flex';
    actualizarEncabezadoWorkspace();
}

async function validarYConfigurarProyecto(proyecto, password) {
    showLoading('Validando acceso...', `Verificando proyecto ${proyecto}`);
    try {
        const resp = await fetch(URL_SCRIPT_GOOGLE, {
            method: 'POST',
            body: JSON.stringify({
                action: 'validarPassword',
                proyecto: proyecto,
                password: password
            })
        }).then(r => r.json());
        hideLoading();

        if (resp.status === 'success' && resp.data && resp.data.valida) {
            guardarConfigLocal(proyecto, password);
            mostrarWorkspace();
            await cargarHallazgosProyecto(true);
            return true;
        }
        Swal.fire('Acceso denegado', 'La contraseña no es válida para este proyecto.', 'error');
        return false;
    } catch (e) {
        hideLoading();
        Swal.fire('Error', 'No se pudo conectar con el servidor para validar la contraseña.', 'error');
        return false;
    }
}

async function guardarConfigInicial(ev) {
    ev.preventDefault();
    const proyecto = document.getElementById('setupProyectoSelect').value;
    const password = document.getElementById('setupProyectoPassword').value;
    if (!proyecto || !password) {
        Swal.fire('Campos requeridos', 'Selecciona un proyecto e ingresa la contraseña.', 'warning');
        return;
    }
    const ok = await validarYConfigurarProyecto(proyecto, password);
    if (ok) {
        document.getElementById('setupProyectoPassword').value = '';
    }
}

function abrirModalConfigProyecto() {
    if (esModoSesion()) return;
    poblarSelectProyectos('cfgProyectoSelect', configProyecto?.proyecto || '');
    document.getElementById('cfgProyectoPassword').value = '';
    const btnDesv = document.getElementById('btnDesvincularProyecto');
    if (btnDesv) btnDesv.style.display = configProyecto ? 'inline-flex' : 'none';
    modalConfigProyecto.show();
}

async function guardarCambioProyecto(ev) {
    ev.preventDefault();
    const proyecto = document.getElementById('cfgProyectoSelect').value;
    const password = document.getElementById('cfgProyectoPassword').value;
    if (!proyecto || !password) {
        Swal.fire('Campos requeridos', 'Selecciona un proyecto e ingresa la contraseña.', 'warning');
        return;
    }
    const ok = await validarYConfigurarProyecto(proyecto, password);
    if (ok) {
        modalConfigProyecto.hide();
        Swal.fire({
            icon: 'success',
            title: `Proyecto actualizado: ${proyecto}`,
            toast: true, position: 'top-end', showConfirmButton: false, timer: 2200
        });
    }
}

async function desvincularProyecto() {
    const res = await Swal.fire({
        title: '¿Desvincular proyecto?',
        text: 'Se limpiará el proyecto guardado en este dispositivo y volverá a la pantalla de configuración.',
        icon: 'question',
        showCancelButton: true,
        confirmButtonText: 'Sí, desvincular',
        cancelButtonText: 'Cancelar',
        confirmButtonColor: '#dc2626'
    });
    if (!res.isConfirmed) return;
    modalConfigProyecto.hide();
    limpiarConfigLocal();
    datosHallazgos = [];
    mostrarSetup();
}

// =========================================================
// CARGA Y RENDERIZADO DE HALLAZGOS
// =========================================================

const HAL_CACHE_PREFIX = 'pibrisa_hal_cache_v1:';

function leerCacheHallazgos(proyecto) {
    try {
        const raw = sessionStorage.getItem(HAL_CACHE_PREFIX + proyecto);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || !Array.isArray(parsed.hallazgos)) return null;
        if (Date.now() - Number(parsed.ts || 0) > 15 * 60 * 1000) return null;
        return parsed;
    } catch (e) {
        return null;
    }
}

function guardarCacheHallazgos(proyecto, hallazgos, resumen) {
    try {
        sessionStorage.setItem(HAL_CACHE_PREFIX + proyecto, JSON.stringify({
            ts: Date.now(),
            hallazgos,
            resumen
        }));
    } catch (e) {}
}

function calcularResumenHallazgosLocal(lista) {
    let abiertos = 0, enProceso = 0, cerrados = 0, vencidos = 0;
    const hoyIso = new Date().toISOString().slice(0, 10);
    (lista || []).forEach(h => {
        const est = String(h.estado || 'Abierto').toLowerCase();
        if (est === 'cerrado') {
            cerrados++;
        } else {
            if (est.includes('proceso')) enProceso++;
            else abiertos++;
            if (h.fechaLimite && String(h.fechaLimite).trim() < hoyIso) vencidos++;
        }
    });
    return { total: (lista || []).length, abiertos, enProceso, cerrados, vencidos };
}

function marcarRefrescoHallazgos(activo) {
    const icon = document.querySelector('#btnRefrescar i');
    if (icon) icon.classList.toggle('fa-spin', Boolean(activo));
}

function getSessionTokenAdmin() {
    return getSessionTokenActual();
}

let cargaHallazgosSeq = 0;

function getHallazgosScopeProyecto() {
    if (!esModoSesion()) return datosHallazgos;
    const permitidos = obtenerProyectosPermitidosAdminHal();
    const base = permitidos
        ? datosHallazgos.filter(h => h && permitidos.has(normProyectoClaveHal(h.proyecto)))
        : datosHallazgos;
    if (proyectoFiltroSesion === 'TODOS') return base;
    const objetivo = normProyectoClaveHal(proyectoFiltroSesion);
    return base.filter(h => normProyectoClaveHal(h.proyecto) === objetivo);
}

function getCacheKeyActual() {
    if (esModoSesion()) {
        const scope = sesionSupervision.role === 'admin' ? proyectoFiltroSesion : 'TODOS';
        return `ses:${sesionSupervision.role}:${sesionSupervision.supervisor}:${scope}`;
    }
    return `proy:${configProyecto ? configProyecto.proyecto : ''}`;
}

async function cargarHallazgosProyecto(mostrarToast = false) {
    if (!esModoSesion() && (!configProyecto || !configProyecto.proyecto)) {
        mostrarSetup();
        return;
    }

    // MODO ULTRA-AHORRO (consulta bajo demanda con caché; solo hallazgos activos por defecto para Admin)
    if (esModoSesion() && window.SUPERVISION_FB && typeof window.SUPERVISION_FB.consultarHallazgos === 'function') {
        const mismoUsuario = uidCargadoHal === sesionSupervision.uid;
        if (!mismoUsuario) {
            cerradosCargadosHal = true;
        }
        if (primerSnapshotHalRecibido && mismoUsuario && !mostrarToast) {
            const visibles = getHallazgosScopeProyecto();
            actualizarKPIs(calcularResumenHallazgosLocal(visibles));
            renderizarHallazgos();
            return;
        }

        const seqFb = ++cargaHallazgosSeq;
        const snapKey = `hal_u2_${sesionSupervision.uid || 'anon'}`;
        const cachedSnap = (!mostrarToast && window.SUPERVISION_AUTH && typeof window.SUPERVISION_AUTH.getPageSnapshotCache === 'function')
            ? window.SUPERVISION_AUTH.getPageSnapshotCache(snapKey)
            : null;
        if (Array.isArray(cachedSnap)) {
            datosHallazgos = cachedSnap;
            const visibles = getHallazgosScopeProyecto();
            actualizarKPIs(calcularResumenHallazgosLocal(visibles));
            renderizarHallazgos();
        } else if (!mostrarToast) {
            showLoadingDelayed('', '', 350);
        }

        if (mostrarToast) {
            marcarRefrescoHallazgos(true);
        }

        try {
            const incluirCerrados = true;
            const lista = await window.SUPERVISION_FB.consultarHallazgos(sesionSupervision, {
                incluirCerrados,
                forzarRed: mostrarToast
            });
            if (seqFb !== cargaHallazgosSeq) return;

            datosHallazgos = Array.isArray(lista) ? lista : [];
            cerradosCargadosHal = true;
            uidCargadoHal = sesionSupervision.uid;
            primerSnapshotHalRecibido = true;
            hideLoading();
            marcarRefrescoHallazgos(false);

            if (window.SUPERVISION_AUTH && typeof window.SUPERVISION_AUTH.setPageSnapshotCache === 'function') {
                window.SUPERVISION_AUTH.setPageSnapshotCache(snapKey, datosHallazgos);
            }
            if (sesionSupervision && sesionSupervision.role === 'admin' && window.SUPERVISION_FB && typeof window.SUPERVISION_FB.repararSupervisorUidsHallazgosAdmin === 'function') {
                window.SUPERVISION_FB.repararSupervisorUidsHallazgosAdmin(datosHallazgos).catch(() => {});
            }
            const proysSet = new Set(proyectosDisponibles);
            let cambioProys = false;
            datosHallazgos.forEach(h => {
                if (h.proyecto && !proysSet.has(h.proyecto)) {
                    proysSet.add(h.proyecto);
                    cambioProys = true;
                }
            });
            if (cambioProys) {
                proyectosDisponibles = Array.from(proysSet).sort();
                poblarSelectWorkspaceSesion();
            }
            const visibles = getHallazgosScopeProyecto();
            actualizarKPIs(calcularResumenHallazgosLocal(visibles));
            renderizarHallazgos();

            if (mostrarToast) {
                Swal.fire({
                    icon: 'success',
                    title: 'Hallazgos actualizados',
                    toast: true, position: 'top-end', showConfirmButton: false, timer: 1400
                });
            }
        } catch (err) {
            if (seqFb !== cargaHallazgosSeq) return;
            hideLoading();
            marcarRefrescoHallazgos(false);
            console.error(err);
            Swal.fire('Error', err.message || 'No se pudo cargar los hallazgos.', 'error');
        }
        return;
    }

    const seq = ++cargaHallazgosSeq;
    const cacheKey = getCacheKeyActual();
    const cached = leerCacheHallazgos(cacheKey);
    if (cached) {
        datosHallazgos = cached.hallazgos;
        const visibles = getHallazgosScopeProyecto();
        actualizarKPIs(calcularResumenHallazgosLocal(visibles));
        renderizarHallazgos();
    }

    const usarOverlay = !cached && !mostrarToast;
    if (usarOverlay) {
        const sub = `Proyecto ${configProyecto.proyecto}`;
        showLoading('Cargando hallazgos...', sub);
    } else {
        marcarRefrescoHallazgos(true);
    }

    try {
        const payload = esModoSesion()
            ? {
                action: 'obtenerHallazgosPorSesion',
                sessionToken: sesionSupervision.token,
                proyecto: sesionSupervision.role === 'admin' ? proyectoFiltroSesion : 'TODOS'
            }
            : {
                action: 'obtenerHallazgos',
                proyecto: configProyecto.proyecto,
                password: configProyecto.password,
                adminPassword: configProyecto.password
            };

        const resp = await fetch(URL_SCRIPT_GOOGLE, {
            method: 'POST',
            body: JSON.stringify(payload)
        }).then(r => r.json());

        if (usarOverlay) hideLoading();
        else marcarRefrescoHallazgos(false);

        if (seq !== cargaHallazgosSeq) return;

        if (resp.status !== 'success') {
            const msgLow = String(resp.message || '').toLowerCase();
            if (esModoSesion() && (msgLow.includes('sesión') || msgLow.includes('autorizada') || msgLow.includes('deshabilitado'))) {
                if (window.SUPERVISION_AUTH) await window.SUPERVISION_AUTH.cerrarSesionCompleta();
                sesionSupervision = null;
                const nueva = window.SUPERVISION_AUTH
                    ? await window.SUPERVISION_AUTH.abrirModalLogin({ allowCancel: true })
                    : null;
                if (nueva) {
                    sesionSupervision = nueva;
                    mostrarWorkspace();
                    await cargarHallazgosProyecto(false);
                } else {
                    mostrarSetup();
                }
                return;
            }
            if (!esModoSesion() && msgLow.includes('contraseña')) {
                Swal.fire('Acceso expirado', 'La contraseña guardada para este proyecto cambió. Configúralo nuevamente.', 'warning');
                limpiarConfigLocal();
                mostrarSetup();
                return;
            }
            if (!cached || mostrarToast) {
                Swal.fire('Error', resp.message || 'No se pudieron cargar los hallazgos.', 'error');
            }
            return;
        }

        datosHallazgos = (resp.data && Array.isArray(resp.data.hallazgos)) ? resp.data.hallazgos : [];
        const visibles = getHallazgosScopeProyecto();
        const resumen = calcularResumenHallazgosLocal(visibles);
        guardarCacheHallazgos(cacheKey, datosHallazgos, resp.data?.resumen || resumen);
        actualizarKPIs(resumen);
        renderizarHallazgos();

        if (mostrarToast) {
            Swal.fire({
                icon: 'success',
                title: 'Lista actualizada',
                toast: true, position: 'top-end', showConfirmButton: false, timer: 1600
            });
        }
    } catch (e) {
        if (usarOverlay) hideLoading();
        else marcarRefrescoHallazgos(false);
        if (seq !== cargaHallazgosSeq) return;
        console.error(e);
        if (!cached) {
            Swal.fire('Error', 'Error de conexión al cargar los hallazgos.', 'error');
        }
    }
}

function actualizarKPIs(resumen) {
    const r = resumen || { abiertos: 0, enProceso: 0, cerrados: 0, vencidos: 0 };
    const pendientes = (r.abiertos || 0) + (r.enProceso || 0);
    const elPend = document.getElementById('kpiPendientes');
    const elPendSub = document.getElementById('kpiPendientesSub');
    const elProc = document.getElementById('kpiEnProceso');
    const elCerr = document.getElementById('kpiCerrados');

    if (elPend) {
        elPend.textContent = String(pendientes);
        elPend.classList.remove('kpi-ok', 'kpi-warn', 'kpi-danger');
        if (pendientes === 0) elPend.classList.add('kpi-ok');
        else if ((r.vencidos || 0) > 0) elPend.classList.add('kpi-danger');
        else elPend.classList.add('kpi-warn');
    }
    if (elPendSub) {
        elPendSub.textContent = (r.vencidos || 0) > 0
            ? `${r.vencidos} vencido${r.vencidos > 1 ? 's' : ''}`
            : (pendientes > 0 ? `${r.abiertos || 0} abiertos` : 'Todo al día');
    }
    if (elProc) elProc.textContent = String(r.enProceso || 0);
    if (elCerr) {
        if (esModoSesion() && sesionSupervision && sesionSupervision.role === 'admin' && !cerradosCargadosHal) {
            elCerr.textContent = '—';
        } else {
            elCerr.textContent = String(r.cerrados || 0);
        }
    }
}

async function asegurarHallazgosCerradosHal() {
    if (!esModoSesion() || !window.SUPERVISION_FB || typeof window.SUPERVISION_FB.consultarHallazgos !== 'function') return;
    if (cerradosCargadosHal || cargandoCerradosHal) return;
    if (sesionSupervision.role !== 'admin') {
        cerradosCargadosHal = true;
        return;
    }
    cargandoCerradosHal = true;
    marcarRefrescoHallazgos(true);
    try {
        const todos = await window.SUPERVISION_FB.consultarHallazgos(sesionSupervision, { incluirCerrados: true, forzarRed: false });
        datosHallazgos = Array.isArray(todos) ? todos : [];
        cerradosCargadosHal = true;
        const visibles = getHallazgosScopeProyecto();
        actualizarKPIs(calcularResumenHallazgosLocal(visibles));
        renderizarHallazgos();
    } catch (err) {
        console.warn('No se pudieron cargar hallazgos cerrados:', err);
    } finally {
        cargandoCerradosHal = false;
        marcarRefrescoHallazgos(false);
    }
}

async function cambiarFiltroEstado(estado) {
    filtroEstado = estado;
    document.querySelectorAll('.seg-filter').forEach(btn => {
        btn.classList.toggle('active', btn.getAttribute('data-estado') === estado);
    });
    renderizarHallazgos();
    if (estado === 'Cerrado' && esModoSesion() && sesionSupervision && sesionSupervision.role === 'admin' && !cerradosCargadosHal) {
        await asegurarHallazgosCerradosHal();
    }
}

function renderizarHallazgos() {
    const grid = document.getElementById('hallazgosGrid');
    const vacio = document.getElementById('estadoVacio');
    if (!grid) return;

    const q = (document.getElementById('buscarHallazgoInput')?.value || '').trim().toLowerCase();
    const baseLista = getHallazgosScopeProyecto();
    const filtrados = baseLista.filter(h => {
        if (filtroEstado === 'PENDIENTES' && h.estado === 'Cerrado') return false;
        else if (filtroEstado === 'VENCIDOS' && !h.vencido) return false;
        else if (filtroEstado !== 'PENDIENTES' && filtroEstado !== 'VENCIDOS' && h.estado !== filtroEstado) return false;

        if (q) {
            const blob = `${h.idHallazgo} ${h.proyecto || ''} ${h.ubicacion} ${h.subUbicacion} ${h.area} ${h.hallazgo} ${h.observacion} ${h.supervisor || ''}`.toLowerCase();
            if (!blob.includes(q)) return false;
        }
        return true;
    });

    grid.innerHTML = '';
    if (filtrados.length === 0) {
        if (vacio) {
            vacio.style.display = 'block';
            const tit = document.getElementById('estadoVacioTitulo');
            const desc = document.getElementById('estadoVacioDesc');
            if (tit) tit.textContent = filtroEstado === 'PENDIENTES' ? '¡Sin hallazgos pendientes!' : 'No hay hallazgos en este filtro';
            if (desc) desc.textContent = filtroEstado === 'PENDIENTES'
                ? 'Todas las áreas reportadas están al día.'
                : 'Prueba cambiando el filtro superior o limpia la búsqueda.';
        }
        return;
    }
    if (vacio) vacio.style.display = 'none';

    const mostrarProyectoEnCard = esModoSesion() && proyectoFiltroSesion === 'TODOS';

    filtrados.forEach(h => {
        const idEsc = escapeHtml(h.idHallazgo);
        const prioCls = h.prioridad === 'Crítica' ? 'prio-critica' : (h.prioridad === 'Baja' ? 'prio-baja' : 'prio-media');
        const estadoCls = h.estado === 'Cerrado' ? 'status-cerrado' : (h.estado === 'En Proceso' ? 'status-proceso' : 'status-abierto');
        const ubicLine = [mostrarProyectoEnCard ? h.proyecto : '', h.ubicacion || 'General', h.subUbicacion, h.area].filter(Boolean).join(' · ');

        const btnPrincipal = h.estado === 'Cerrado'
            ? `<button type="button" class="btn btn-outline-secondary btn-sm fw-semibold" onclick="abrirModalAtender('${idEsc}')"><i class="fas fa-edit me-1"></i>Ver / Actualizar</button>`
            : `<button type="button" class="btn btn-primary btn-sm fw-semibold" onclick="abrirModalAtender('${idEsc}')"><i class="fas fa-camera me-1"></i>Atender / Cerrar</button>`;

        const thumbAntes = h.fotoAntesUrl
            ? `<img src="${escapeHtml(h.fotoAntesUrl)}" alt="Foto Antes" referrerpolicy="no-referrer" onclick="verFotosHallazgo('${idEsc}', 'antes')">`
            : '<span class="h-thumb-empty">Sin foto</span>';

        const thumbDespues = h.fotoDespuesUrl
            ? `<img src="${escapeHtml(h.fotoDespuesUrl)}" alt="Foto Después" referrerpolicy="no-referrer" onclick="verFotosHallazgo('${idEsc}', 'despues')">`
            : '<span class="h-thumb-empty">Pendiente de foto</span>';

        const card = document.createElement('article');
        card.className = 'h-card';
        card.innerHTML = `
            <div class="h-card-head">
                <div class="d-flex align-items-center gap-2 flex-wrap">
                    <span class="folio-code">${idEsc}</span>
                    <span class="prio-text ${prioCls}">${escapeHtml(h.prioridad || 'Media')}</span>
                    ${h.vencido ? '<span class="vencido-tag"><i class="fas fa-clock"></i>Vencido</span>' : ''}
                </div>
                <span class="status-label ${estadoCls}"><span class="status-dot"></span>${escapeHtml(h.estado)}</span>
            </div>

            <div>
                <div class="h-location mb-1"><i class="fas fa-map-marker-alt me-1"></i>${escapeHtml(ubicLine)}</div>
                <div class="h-title">${escapeHtml(h.hallazgo)}</div>
                ${h.observacion ? `<div class="h-obs mt-1">${escapeHtml(h.observacion)}</div>` : ''}
            </div>

            ${h.accionCorrectiva ? `<div class="h-correction"><i class="fas fa-check-circle me-1"></i><strong>Corrección:</strong> ${escapeHtml(h.accionCorrectiva)}</div>` : ''}

            <div class="h-thumbs">
                <div class="h-thumb-box">
                    <div class="h-thumb-cap antes">Antes</div>
                    <div class="h-thumb-img-wrap">${thumbAntes}</div>
                </div>
                <div class="h-thumb-box">
                    <div class="h-thumb-cap despues">Después</div>
                    <div class="h-thumb-img-wrap">${thumbDespues}</div>
                </div>
            </div>

            <div class="h-meta-row">
                ${(sesionSupervision && sesionSupervision.role === 'admin' && h.supervisor)
                    ? `<span>${(window.SUPERVISION_AUTH && typeof window.SUPERVISION_AUTH.renderAvatarSupervisorHtml === 'function') ? window.SUPERVISION_AUTH.renderAvatarSupervisorHtml(h.supervisor, { size: 'xs' }) : `<i class="far fa-user me-1"></i>${escapeHtml(h.supervisor)}`}</span>`
                    : ''}
                <span><i class="far fa-calendar me-1"></i>Detectado: ${escapeHtml(h.fechaCreacion || '—')}</span>
                <span><i class="far fa-clock me-1"></i>Límite: ${escapeHtml(h.fechaLimite || 'Sin fecha')}</span>
            </div>

            <div class="h-card-footer">
                ${btnPrincipal}
                <div class="d-flex align-items-center">
                    <button type="button" class="btn btn-action btn-pdf" onclick="verPDFHallazgo('${idEsc}')" title="Ver PDF Antes vs. Después"><i class="fas fa-eye"></i></button>
                    <button type="button" class="btn btn-action btn-share" onclick="compartirImagenHallazgo('${idEsc}')" title="Compartir evidencia (imagen)"><i class="fas fa-share-alt"></i></button>
                    <button type="button" class="btn btn-action btn-download" onclick="descargarPDFHallazgo('${idEsc}')" title="Descargar PDF"><i class="fas fa-download"></i></button>
                </div>
            </div>
        `;
        grid.appendChild(card);
    });
}

// =========================================================
// ATENDER / CERRAR HALLAZGO
// =========================================================

async function procesarArchivoFotoDespues(file) {
    if (!file || (file.type && !file.type.startsWith('image/'))) {
        Swal.fire('Archivo no válido', 'Selecciona únicamente una imagen para la evidencia DESPUÉS.', 'warning');
        return;
    }
    try {
        fotoDespuesBase64 = await comprimirArchivoImagen(file, 960, 0.8);
        eliminarFotoDespues = false;
        renderizarEvidenciaDespuesModal();
        const selEstado = document.getElementById('maEstado');
        if (selEstado && selEstado.value !== 'Cerrado') {
            selEstado.value = 'Cerrado';
        }
    } catch (err) {
        Swal.fire('Error', 'No se pudo procesar la fotografía seleccionada.', 'error');
    }
}

function quitarFotoDespuesModal() {
    fotoDespuesBase64 = '';
    if (hallazgoEditando && hallazgoEditando.fotoDespuesUrl) {
        eliminarFotoDespues = true;
    }
    const inputFoto = document.getElementById('maFotoDespuesInput');
    if (inputFoto) inputFoto.value = '';
    renderizarEvidenciaDespuesModal();
}

function renderizarEvidenciaDespuesModal() {
    const bloque = document.getElementById('evidenciaDespuesBloque');
    const grid = document.getElementById('maFotoDespuesGrid');
    const countEl = document.getElementById('maFotoDespuesCount');
    if (!bloque || !grid) return;

    const urlExistente = (!eliminarFotoDespues && hallazgoEditando && hallazgoEditando.fotoDespuesUrl) ? hallazgoEditando.fotoDespuesUrl : '';
    const src = fotoDespuesBase64 || urlExistente;
    const tieneFoto = Boolean(src);

    bloque.classList.toggle('has-fotos', tieneFoto);
    bloque.classList.remove('evidencia-faltante');

    if (countEl) {
        countEl.textContent = tieneFoto ? '1' : '0';
        countEl.classList.toggle('activo', tieneFoto);
    }

    if (!tieneFoto) {
        grid.innerHTML = '';
        return;
    }

    const onClickZoom = fotoDespuesBase64
        ? `verFotoAmpliada(this.src, 'Evidencia DESPUÉS')`
        : `verFotosHallazgo('${escapeHtml(hallazgoEditando.idHallazgo)}', 'despues')`;

    grid.innerHTML = `
        <div class="image-preview-item">
            <img src="${escapeHtml(src)}" alt="Evidencia Después" referrerpolicy="no-referrer" onclick="${onClickZoom}">
            <button type="button" class="btn-remove-foto" onclick="quitarFotoDespuesModal()" title="Quitar fotografía">
                <i class="fas fa-times"></i>
            </button>
        </div>
    `;
}

function abrirModalAtender(idHallazgo) {
    const h = datosHallazgos.find(x => x.idHallazgo === idHallazgo);
    if (!h) return;
    hallazgoEditando = h;
    fotoDespuesBase64 = '';
    eliminarFotoDespues = false;

    const inputFoto = document.getElementById('maFotoDespuesInput');
    if (inputFoto) inputFoto.value = '';

    document.getElementById('maId').value = h.idHallazgo;
    document.getElementById('maTitulo').textContent = `${h.idHallazgo} — ${h.area || 'Hallazgo'}`;
    document.getElementById('maSubtitulo').textContent = [getProyectoOperativo(h), h.ubicacion, h.subUbicacion].filter(Boolean).join(' · ');
    document.getElementById('maDescripcion').textContent = h.hallazgo || '';
    document.getElementById('maObservacion').textContent = h.observacion || 'Sin observación adicional.';
    document.getElementById('maFechaCreacion').textContent = `${h.fechaCreacion || ''} ${h.hora || ''}`.trim();
    document.getElementById('maMeta').textContent = `Reportado por: ${h.supervisor || '—'}  |  Límite: ${h.fechaLimite || 'Sin fecha'}`;

    const prioEl = document.getElementById('maPrioridadBadge');
    if (prioEl) {
        prioEl.className = 'prio-text ' + (h.prioridad === 'Crítica' ? 'prio-critica' : (h.prioridad === 'Baja' ? 'prio-baja' : 'prio-media'));
        prioEl.textContent = `Prioridad: ${h.prioridad || 'Media'}`;
    }

    const boxAntes = document.getElementById('maFotoAntesBox');
    boxAntes.innerHTML = h.fotoAntesUrl
        ? `<img src="${escapeHtml(h.fotoAntesUrl)}" alt="Evidencia Antes" referrerpolicy="no-referrer" onclick="verFotosHallazgo('${escapeHtml(h.idHallazgo)}', 'antes')">`
        : '<span class="text-muted small">Sin fotografía registrada</span>';

    renderizarEvidenciaDespuesModal();

    document.getElementById('maEstado').value = h.estado === 'Abierto' ? 'Cerrado' : (h.estado || 'Cerrado');
    document.getElementById('maAccionCorrectiva').value = h.accionCorrectiva || '';

    const slaEl = document.getElementById('maSlaInfo');
    if (slaEl) {
        slaEl.textContent = h.estado === 'Cerrado' && h.fechaCierre
            ? `Cerrado el ${h.fechaCierre}${h.horasResolucion !== null ? ` (${h.horasResolucion} hrs)` : ''}`
            : 'Para marcar como Cerrado debes adjuntar la foto de evidencia DESPUÉS del área corregida.';
    }

    modalAtender.show();
}

async function guardarAtencionHallazgo() {
    if (!hallazgoEditando) return;
    const proyectoObj = getProyectoOperativo(hallazgoEditando);
    if (!proyectoObj) return;
    const idHallazgo = document.getElementById('maId').value;
    const estado = document.getElementById('maEstado').value;
    const accionCorrectiva = document.getElementById('maAccionCorrectiva').value.trim();

    const tieneFotoDespues = Boolean(fotoDespuesBase64 || (!eliminarFotoDespues && hallazgoEditando.fotoDespuesUrl));
    if (estado === 'Cerrado' && !tieneFotoDespues) {
        document.getElementById('evidenciaDespuesBloque')?.classList.add('evidencia-faltante');
        Swal.fire('Fotografía obligatoria', 'Debes adjuntar la fotografía de evidencia DESPUÉS para poder cerrar este hallazgo.', 'warning');
        return;
    }
    if (estado === 'Cerrado' && accionCorrectiva.length < 2) {
        Swal.fire('Detalle requerido', 'Describe brevemente qué se corrigió (mínimo 2 caracteres) para poder cerrar este hallazgo.', 'warning');
        return;
    }

    showLoading('Guardando actualización...', fotoDespuesBase64 ? 'Subiendo foto de evidencia Después...' : 'Actualizando estado del ticket...');
    try {
        // MODO TIEMPO REAL (Firebase Firestore + Drive para foto Después)
        if (esModoSesion() && window.SUPERVISION_FB && typeof window.SUPERVISION_FB.actualizarHallazgo === 'function') {
            let fotoDespuesUrlFinal = (eliminarFotoDespues && !fotoDespuesBase64)
                ? ''
                : (hallazgoEditando.fotoDespuesUrl || '');

            if (fotoDespuesBase64) {
                const respFoto = await fetch(URL_SCRIPT_GOOGLE, {
                    method: 'POST',
                    body: JSON.stringify({
                        action: 'subirFotoEvidencia',
                        proyecto: proyectoObj,
                        idHallazgo: idHallazgo,
                        nombreArchivo: `${idHallazgo}_DESPUES_${Date.now()}.jpg`,
                        fotoBase64: fotoDespuesBase64
                    })
                }).then(r => r.json());
                if (respFoto.status !== 'success' || !respFoto.data || !respFoto.data.url) {
                    hideLoading();
                    Swal.fire('Error al subir fotografía', respFoto.message || 'No se pudo subir la evidencia DESPUÉS a Drive.', 'error');
                    return;
                }
                fotoDespuesUrlFinal = respFoto.data.url;
            }

            if (estado === 'Cerrado' && String(fotoDespuesUrlFinal || '').trim().length < 10) {
                hideLoading();
                document.getElementById('evidenciaDespuesBloque')?.classList.add('evidencia-faltante');
                Swal.fire('Fotografía inválida', 'La fotografía de evidencia DESPUÉS no se cargó correctamente. Vuelve a adjuntarla e intenta de nuevo.', 'warning');
                return;
            }

            // Calcular fecha de cierre y tiempo de resolución en horas si se cierra
            let fechaCierre = hallazgoEditando.fechaCierre || '';
            const hrsPrev = hallazgoEditando.horasResolucion;
            let horasResolucion = (hrsPrev !== undefined && hrsPrev !== null && hrsPrev !== '' && Number.isFinite(Number(hrsPrev))) ? Number(hrsPrev) : null;
            if (estado === 'Cerrado') {
                const ahora = new Date();
                fechaCierre = `${String(ahora.getDate()).padStart(2, '0')}/${String(ahora.getMonth() + 1).padStart(2, '0')}/${ahora.getFullYear()}`;
                const isoCreacion = hallazgoEditando.fechaCreacionIso || '';
                let fechaIni = null;
                if (/^\d{4}-\d{2}-\d{2}/.test(isoCreacion)) {
                    const horaCreacion = String(hallazgoEditando.hora || '08:00').slice(0, 5);
                    fechaIni = new Date(`${isoCreacion.slice(0, 10)}T${/^\d{2}:\d{2}$/.test(horaCreacion) ? horaCreacion : '08:00'}:00`);
                } else {
                    const dm = String(hallazgoEditando.fechaCreacion || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
                    if (dm) fechaIni = new Date(Number(dm[3]), Number(dm[2]) - 1, Number(dm[1]), 8, 0, 0);
                }
                if (fechaIni && !isNaN(fechaIni.getTime())) {
                    const diffH = Math.max(0.1, (ahora.getTime() - fechaIni.getTime()) / (1000 * 60 * 60));
                    horasResolucion = Number(diffH.toFixed(1));
                }
            } else {
                fechaCierre = '';
                horasResolucion = null;
            }

            await window.SUPERVISION_FB.actualizarHallazgo(idHallazgo, {
                estado,
                supervisor: hallazgoEditando.supervisor || (sesionSupervision && sesionSupervision.supervisor) || '',
                supervisorUid: hallazgoEditando.supervisorUid || '',
                responsable: hallazgoEditando.responsable || '',
                accionCorrectiva,
                cerradoPor: '',
                fotoDespuesUrl: fotoDespuesUrlFinal,
                fechaCierre,
                horasResolucion
            });

            const idxLocal = datosHallazgos.findIndex(h => h.idHallazgo === idHallazgo || h.id === idHallazgo);
            if (idxLocal >= 0) {
                datosHallazgos[idxLocal] = {
                    ...datosHallazgos[idxLocal],
                    estado,
                    responsable: hallazgoEditando.responsable || '',
                    accionCorrectiva,
                    cerradoPor: '',
                    fotoDespuesUrl: fotoDespuesUrlFinal,
                    fechaCierre,
                    horasResolucion,
                    vencido: estado === 'Cerrado' ? false : datosHallazgos[idxLocal].vencido
                };
            }
            if (window.SUPERVISION_AUTH && typeof window.SUPERVISION_AUTH.setPageSnapshotCache === 'function') {
                window.SUPERVISION_AUTH.setPageSnapshotCache(`hal_u2_${sesionSupervision.uid || 'anon'}`, datosHallazgos);
            }
            const visiblesPost = getHallazgosScopeProyecto();
            actualizarKPIs(calcularResumenHallazgosLocal(visiblesPost));
            renderizarHallazgos();

            hideLoading();
            modalAtender.hide();
            Swal.fire({
                icon: 'success',
                title: estado === 'Cerrado' ? '¡Hallazgo Cerrado!' : 'Estado Actualizado',
                text: 'Cambios guardados correctamente.',
                timer: 1800,
                showConfirmButton: false
            });
            return;
        }

        // Modo legacy por contraseña de proyecto
        const resp = await fetch(URL_SCRIPT_GOOGLE, {
            method: 'POST',
            body: JSON.stringify({
                action: 'actualizarHallazgo',
                proyecto: proyectoObj,
                password: configProyecto ? configProyecto.password : '',
                adminPassword: configProyecto ? configProyecto.password : '',
                sessionToken: getSessionTokenActual(),
                idHallazgo: idHallazgo,
                estado: estado,
                responsable: hallazgoEditando.responsable || '',
                accionCorrectiva: accionCorrectiva,
                cerradoPor: '',
                fotoDespuesBase64: fotoDespuesBase64 || '',
                eliminarFotoDespues: Boolean(eliminarFotoDespues && !fotoDespuesBase64)
            })
        }).then(r => r.json());
        hideLoading();

        if (resp.status !== 'success') {
            Swal.fire('Error', resp.message || 'No se pudo guardar la actualización.', 'error');
            return;
        }

        const idx = datosHallazgos.findIndex(h => h.idHallazgo === idHallazgo);
        if (idx >= 0) {
            const d = resp.data || {};
            datosHallazgos[idx] = {
                ...datosHallazgos[idx],
                estado: d.estado || estado,
                responsable: datosHallazgos[idx].responsable || '',
                accionCorrectiva: accionCorrectiva,
                cerradoPor: '',
                fotoDespuesUrl: d.fotoDespuesUrl !== undefined ? d.fotoDespuesUrl : (eliminarFotoDespues && !fotoDespuesBase64 ? '' : datosHallazgos[idx].fotoDespuesUrl),
                fechaCierre: d.fechaCierre !== undefined ? d.fechaCierre : datosHallazgos[idx].fechaCierre,
                horasResolucion: d.horasResolucion !== undefined ? d.horasResolucion : datosHallazgos[idx].horasResolucion
            };
        }
        const visibles = getHallazgosScopeProyecto();
        const resumenLocal = calcularResumenHallazgosLocal(visibles);
        guardarCacheHallazgos(getCacheKeyActual(), datosHallazgos, resumenLocal);
        actualizarKPIs(resumenLocal);
        renderizarHallazgos();

        modalAtender.hide();
        Swal.fire({
            icon: 'success',
            title: estado === 'Cerrado' ? '¡Hallazgo Cerrado!' : 'Estado Actualizado',
            text: resp.data?.message || 'Cambios guardados correctamente.',
            timer: 2000,
            showConfirmButton: false
        });
    } catch (e) {
        hideLoading();
        console.error(e);
        const rawMsg = String((e && (e.userMessage || e.message)) || '');
        const esErrorTecnicoPermiso = !e?.userMessage && (rawMsg.includes('Missing or insufficient permissions') || rawMsg.includes('permission-denied') || rawMsg.trim().startsWith('{'));
        const mensajeMostrar = esErrorTecnicoPermiso
            ? 'No tienes permisos para actualizar este hallazgo en este momento. Intenta cerrar sesión y volver a entrar, o solicita al administrador que revise el hallazgo.'
            : (rawMsg || 'Error de conexión al guardar la actualización.');
        const diagFooter = e && e.diagCode
            ? `<div style="font-size:0.72rem;color:#64748b;word-break:break-word;">Ref: ${escapeHtml(e.diagCode)}</div>`
            : '';
        Swal.fire({
            icon: 'error',
            title: 'No se pudo guardar',
            text: mensajeMostrar,
            footer: diagFooter || undefined
        });
    }
}

// =========================================================
// UTILIDADES DE IMAGEN, COMPARTIR Y PDF ANTES VS. DESPUÉS
// =========================================================

function comprimirArchivoImagen(file, maxWidth = 960, quality = 0.8) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = (ev) => {
            const img = new Image();
            img.onload = () => {
                let w = img.width;
                let h = img.height;
                if (w > maxWidth) {
                    h = Math.round((h * maxWidth) / w);
                    w = maxWidth;
                }
                const canvas = document.createElement('canvas');
                canvas.width = w;
                canvas.height = h;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0, w, h);
                resolve(canvas.toDataURL('image/jpeg', quality));
            };
            img.onerror = reject;
            img.src = ev.target.result;
        };
        reader.onerror = reject;
        reader.readAsDataURL(file);
    });
}

function verFotoAmpliada(url, titulo = 'Evidencia Fotográfica') {
    if (!url) return;
    if (window.PibrisaUI && typeof window.PibrisaUI.openPhotoViewer === 'function') {
        window.PibrisaUI.openPhotoViewer([url], 0, titulo, { icon: 'fas fa-images' });
        return;
    }
    Swal.fire({
        title: titulo,
        imageUrl: url,
        imageAlt: titulo,
        width: 760,
        showConfirmButton: true,
        confirmButtonText: 'Cerrar',
        confirmButtonColor: '#2563eb'
    });
}

function verFotosHallazgo(idHallazgo, cual = 'antes') {
    const h = datosHallazgos.find(x => x.idHallazgo === idHallazgo);
    if (!h) return;
    const lista = [];
    const titulos = [];
    let idxInicial = 0;

    if (h.fotoAntesUrl) {
        lista.push(h.fotoAntesUrl);
        titulos.push(`Evidencia ANTES — ${h.idHallazgo}`);
    }
    const despuesSrc = (hallazgoEditando && hallazgoEditando.idHallazgo === h.idHallazgo && fotoDespuesBase64)
        ? fotoDespuesBase64
        : h.fotoDespuesUrl;
    if (despuesSrc) {
        if (cual === 'despues') idxInicial = lista.length;
        lista.push(despuesSrc);
        titulos.push(`Evidencia DESPUÉS — ${h.idHallazgo}`);
    }
    if (!lista.length) return;

    if (window.PibrisaUI && typeof window.PibrisaUI.openPhotoViewer === 'function') {
        window.PibrisaUI.openPhotoViewer(lista, idxInicial, titulos[idxInicial] || `Evidencia — ${h.idHallazgo}`, {
            icon: 'fas fa-images',
            titles: titulos
        });
        return;
    }
    verFotoAmpliada(lista[idxInicial], titulos[idxInicial]);
}

function extraerDriveFileIdFoto(url) {
    const s = String(url || '').trim();
    if (!s) return '';
    const m = s.match(/\/file\/d\/([a-zA-Z0-9_-]{10,})/)
        || s.match(/\/d\/([a-zA-Z0-9_-]{10,})/)
        || s.match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
    return m ? m[1] : '';
}

function cargarImagenUrlComoDataUrl(url) {
    return new Promise((resolve) => {
        if (!url) { resolve(''); return; }
        if (url.startsWith('data:image/')) { resolve(url); return; }
        const fileId = extraerDriveFileIdFoto(url);
        const candidatos = fileId
            ? [
                `https://lh3.googleusercontent.com/d/${fileId}=w1200`,
                `https://drive.google.com/thumbnail?id=${fileId}&sz=w1200`,
                `https://lh3.googleusercontent.com/d/${fileId}=s1200`
            ]
            : [url];

        let idx = 0;
        const intentar = () => {
            if (idx >= candidatos.length) { resolve(''); return; }
            const srcActual = candidatos[idx++];
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.referrerPolicy = 'no-referrer';
            const timer = setTimeout(() => {
                img.onload = null;
                img.onerror = null;
                intentar();
            }, 9000);
            img.onload = () => {
                clearTimeout(timer);
                try {
                    const maxDim = 1200;
                    let w = img.naturalWidth || img.width;
                    let h = img.naturalHeight || img.height;
                    if (!w || !h) { intentar(); return; }
                    if (w > maxDim || h > maxDim) {
                        const ratio = Math.min(maxDim / w, maxDim / h);
                        w = Math.round(w * ratio);
                        h = Math.round(h * ratio);
                    }
                    const canvas = document.createElement('canvas');
                    canvas.width = w;
                    canvas.height = h;
                    const ctx = canvas.getContext('2d');
                    ctx.drawImage(img, 0, 0, w, h);
                    const out = canvas.toDataURL('image/jpeg', 0.85);
                    canvas.width = 0;
                    canvas.height = 0;
                    resolve(out);
                } catch (e) {
                    intentar();
                }
            };
            img.onerror = () => {
                clearTimeout(timer);
                intentar();
            };
            img.src = srcActual;
        };
        intentar();
    });
}

async function obtenerFotosDriveBase64(urls, proyectoOpt = '') {
    const limpias = Array.from(new Set((urls || []).filter(Boolean)));
    const proy = proyectoOpt || getProyectoOperativo();
    if (!limpias.length) return {};
    const resultado = {};

    // 1. Carga directa CORS desde el navegador
    const directResults = await Promise.all(
        limpias.map(async (u) => ({ url: u, dataUrl: await cargarImagenUrlComoDataUrl(u) }))
    );
    const faltantes = [];
    directResults.forEach(({ url, dataUrl }) => {
        if (dataUrl) resultado[url] = dataUrl;
        else faltantes.push(url);
    });

    // 2. Respaldo vía Apps Script si alguna URL no permitió carga CORS directa
    if (faltantes.length > 0 && (esModoSesion() || configProyecto) && typeof URL_SCRIPT_GOOGLE === 'string' && URL_SCRIPT_GOOGLE) {
        try {
            const resp = await fetch(URL_SCRIPT_GOOGLE, {
                method: 'POST',
                body: JSON.stringify({
                    action: 'obtenerFotosBase64',
                    proyecto: proy,
                    password: configProyecto ? configProyecto.password : '',
                    adminPassword: configProyecto ? configProyecto.password : '',
                    sessionToken: getSessionTokenActual(),
                    urls: faltantes
                })
            }).then(r => r.json());
            if (resp.status === 'success' && resp.data && resp.data.base64Map) {
                Object.entries(resp.data.base64Map).forEach(([k, v]) => {
                    if (v && !resultado[k]) resultado[k] = v;
                });
            }
        } catch (e) {
            console.warn('Error cargando fotos desde Drive vía respaldo:', e);
        }
    }
    return resultado;
}

function cargarImagenCanvas(src) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = src;
    });
}

function envolverTextoCanvas(ctx, texto, maxWidth, maxLines = 3) {
    const palabras = String(texto || '').trim().split(/\s+/).filter(Boolean);
    if (!palabras.length) return [];
    const lineas = [];
    let actual = palabras[0];
    for (let i = 1; i < palabras.length; i++) {
        const prueba = actual + ' ' + palabras[i];
        if (ctx.measureText(prueba).width <= maxWidth) {
            actual = prueba;
        } else {
            lineas.push(actual);
            actual = palabras[i];
            if (lineas.length >= maxLines - 1) break;
        }
    }
    if (lineas.length < maxLines) lineas.push(actual);
    return lineas;
}

async function construirArchivoImagenHallazgo(h, proyecto, fotoAntesB64, fotoDespuesB64) {
    const esComparativo = Boolean(fotoAntesB64 && fotoDespuesB64);
    let imgAntes = null;
    let imgDespues = null;
    if (fotoAntesB64) { try { imgAntes = await cargarImagenCanvas(fotoAntesB64); } catch (e) {} }
    if (fotoDespuesB64) { try { imgDespues = await cargarImagenCanvas(fotoDespuesB64); } catch (e) {} }

    const W = esComparativo ? 1280 : 1080;
    const pad = 34;
    const headerH = 88;
    const footerH = h.accionCorrectiva ? 255 : 220;
    const bodyH = esComparativo
        ? 560
        : (imgAntes || imgDespues
            ? Math.min(880, Math.max(460, Math.round((W - pad * 2) * ((imgAntes || imgDespues).height / (imgAntes || imgDespues).width))))
            : 240);
    const H = headerH + bodyH + pad + footerH;

    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, W, H);

    ctx.fillStyle = '#1e293b';
    ctx.fillRect(0, 0, W, headerH);
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 28px "Segoe UI", Arial, sans-serif';
    ctx.fillText(esComparativo ? `ANTES VS. DESPUÉS · ${h.idHallazgo || ''}` : `EVIDENCIA DE HALLAZGO · ${h.idHallazgo || ''}`, pad, 42);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '21px "Segoe UI", Arial, sans-serif';
    const ubicStr = [proyecto, h.ubicacion, h.subUbicacion].filter(Boolean).join(' · ');
    ctx.fillText(ubicStr.slice(0, 74), pad, 72);

    const badgeColor = h.estado === 'Cerrado' ? '#16a34a' : (h.prioridad === 'Crítica' ? '#dc2626' : '#d97706');
    const badgeText = h.estado === 'Cerrado' ? 'CERRADO' : (h.prioridad || 'Media').toUpperCase();
    ctx.font = 'bold 20px "Segoe UI", Arial, sans-serif';
    const bw = ctx.measureText(badgeText).width + 32;
    ctx.fillStyle = badgeColor;
    ctx.fillRect(W - pad - bw, 24, bw, 40);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(badgeText, W - pad - bw + 16, 51);

    const boxY = headerH + 18;
    if (esComparativo) {
        const gap = 20;
        const colW = Math.floor((W - pad * 2 - gap) / 2);
        const drawPanel = (x, label, color, img) => {
            ctx.fillStyle = '#1e293b';
            ctx.fillRect(x, boxY, colW, bodyH);
            ctx.fillStyle = color;
            ctx.fillRect(x, boxY, colW, 42);
            ctx.fillStyle = '#ffffff';
            ctx.font = 'bold 20px "Segoe UI", Arial, sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText(label, x + colW / 2, boxY + 28);
            ctx.textAlign = 'left';
            if (img) {
                const availH = bodyH - 54;
                const availW = colW - 16;
                const scale = Math.min(availW / img.width, availH / img.height);
                const dw = Math.round(img.width * scale);
                const dh = Math.round(img.height * scale);
                ctx.drawImage(img, x + 8 + Math.round((availW - dw) / 2), boxY + 48 + Math.round((availH - dh) / 2), dw, dh);
            }
        };
        drawPanel(pad, 'EVIDENCIA ANTES', '#dc2626', imgAntes);
        drawPanel(pad + colW + gap, 'EVIDENCIA DESPUÉS', '#16a34a', imgDespues);
    } else {
        const boxW = W - pad * 2;
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(pad, boxY, boxW, bodyH);
        const unicaImg = imgDespues || imgAntes;
        if (unicaImg) {
            const scale = Math.min(boxW / unicaImg.width, bodyH / unicaImg.height);
            const dw = Math.round(unicaImg.width * scale);
            const dh = Math.round(unicaImg.height * scale);
            ctx.drawImage(unicaImg, pad + Math.round((boxW - dw) / 2), boxY + Math.round((bodyH - dh) / 2), dw, dh);
        } else {
            ctx.fillStyle = '#94a3b8';
            ctx.font = '600 24px "Segoe UI", Arial, sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText('Hallazgo sin fotografía adjunta', W / 2, boxY + bodyH / 2);
            ctx.textAlign = 'left';
        }
    }

    const footY = boxY + bodyH + 18;
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(0, footY, W, H - footY);

    ctx.fillStyle = '#60a5fa';
    ctx.font = 'bold 22px "Segoe UI", Arial, sans-serif';
    ctx.fillText(`ÁREA: ${(h.area || 'General').toUpperCase()}`, pad, footY + 36);

    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 25px "Segoe UI", Arial, sans-serif';
    const qLines = envolverTextoCanvas(ctx, h.hallazgo || 'Hallazgo', W - pad * 2, 2);
    qLines.forEach((l, li) => ctx.fillText(l, pad, footY + 72 + li * 32));

    let ny = footY + 72 + qLines.length * 32 + 6;
    if (h.observacion) {
        ctx.fillStyle = '#cbd5e1';
        ctx.font = '20px "Segoe UI", Arial, sans-serif';
        const oLines = envolverTextoCanvas(ctx, `Detalle: ${h.observacion}`, W - pad * 2, 2);
        oLines.forEach((l, li) => ctx.fillText(l, pad, ny + li * 26));
        ny += oLines.length * 26 + 6;
    }
    if (h.accionCorrectiva) {
        ctx.fillStyle = '#4ade80';
        ctx.font = 'bold 20px "Segoe UI", Arial, sans-serif';
        const aLines = envolverTextoCanvas(ctx, `Corrección: ${h.accionCorrectiva}`, W - pad * 2, 2);
        aLines.forEach((l, li) => ctx.fillText(l, pad, ny + li * 26));
    }

    ctx.fillStyle = '#94a3b8';
    ctx.font = '19px "Segoe UI", Arial, sans-serif';
    const metaLine = `Estado: ${h.estado || 'Abierto'}  |  Límite: ${h.fechaLimite || 'Sin fecha'}`;
    ctx.fillText(metaLine.slice(0, 96), pad, H - 22);

    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.88));
    const nombre = `${(h.idHallazgo || 'Hallazgo').replace(/[^a-zA-Z0-9_-]/g, '_')}_Evidencia.jpg`;
    return new File([blob], nombre, { type: 'image/jpeg' });
}

async function compartirImagenHallazgo(idHallazgo) {
    const h = datosHallazgos.find(x => x.idHallazgo === idHallazgo);
    const proy = getProyectoOperativo(h);
    if (!h || (!esModoSesion() && !configProyecto)) return;

    showLoading('Preparando imagen...', 'Generando archivo de evidencia');
    try {
        const urls = [];
        if (h.fotoAntesUrl) urls.push(h.fotoAntesUrl);
        if (h.fotoDespuesUrl) urls.push(h.fotoDespuesUrl);
        const map = await obtenerFotosDriveBase64(urls, proy);

        const file = await construirArchivoImagenHallazgo(
            h,
            proy || 'Pisos Brillantes',
            h.fotoAntesUrl ? (map[h.fotoAntesUrl] || '') : '',
            h.fotoDespuesUrl ? (map[h.fotoDespuesUrl] || '') : ''
        );
        hideLoading();

        if (navigator.canShare && navigator.canShare({ files: [file] })) {
            await navigator.share({
                files: [file],
                title: `Evidencia ${h.idHallazgo || ''} — ${proy || 'Pisos Brillantes'}`
            });
        } else {
            const url = URL.createObjectURL(file);
            const a = document.createElement('a');
            a.href = url;
            a.download = file.name;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            setTimeout(() => URL.revokeObjectURL(url), 4000);
            Swal.fire({
                icon: 'success',
                title: 'Imagen descargada',
                text: 'La imagen de evidencia está lista para compartir por WhatsApp.',
                toast: true, position: 'top-end', showConfirmButton: false, timer: 2600
            });
        }
    } catch (err) {
        hideLoading();
        if (err && err.name !== 'AbortError') {
            console.error(err);
            Swal.fire('Error', 'No se pudo generar la imagen de evidencia.', 'error');
        }
    }
}

function verPDFHallazgo(idHallazgo) {
    const h = datosHallazgos.find(x => x.idHallazgo === idHallazgo);
    if (h) generarPDFHallazgo(h, 'preview');
}

function descargarPDFHallazgo(idHallazgo) {
    const h = datosHallazgos.find(x => x.idHallazgo === idHallazgo);
    if (h) generarPDFHallazgo(h, 'download');
}

async function renderizarPdfEnVisor(doc, titulo, nombreArchivo) {
    const body = document.getElementById('pdfModalBody');
    const titleEl = document.getElementById('modalPdfTitle');
    if (titleEl) titleEl.innerHTML = `<i class="fas fa-file-pdf me-2"></i>${escapeHtml(titulo)}`;
    pdfDescargaFn = () => doc.save(nombreArchivo);

    if (!body) return;
    body.innerHTML = '<div class="pdf-canvas-scroller" id="pdfCanvasScroller"><div class="text-white small p-4"><i class="fas fa-spinner fa-spin me-2"></i>Cargando vista previa...</div></div>';
    modalPDF.show();

    if (window.pdfjsLib) {
        try {
            window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.4.120/pdf.worker.min.js';
            const pdfBytes = new Uint8Array(doc.output('arraybuffer'));
            const pdfDoc = await window.pdfjsLib.getDocument({ data: pdfBytes }).promise;
            const scroller = document.getElementById('pdfCanvasScroller');
            if (!scroller) return;
            scroller.innerHTML = '';

            const maxW = Math.min(880, Math.max(320, window.innerWidth - 40));
            for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
                const page = await pdfDoc.getPage(pageNum);
                const baseVp = page.getViewport({ scale: 1 });
                const scale = (maxW / baseVp.width) * Math.min(window.devicePixelRatio || 1, 2);
                const viewport = page.getViewport({ scale });

                const canvas = document.createElement('canvas');
                canvas.width = viewport.width;
                canvas.height = viewport.height;
                canvas.style.width = `${Math.round(maxW)}px`;
                const ctx = canvas.getContext('2d');
                await page.render({ canvasContext: ctx, viewport }).promise;
                scroller.appendChild(canvas);
            }
            return;
        } catch (err) {
            console.warn('Error renderizando pdf.js:', err);
        }
    }

    const blobUrl = URL.createObjectURL(doc.output('blob'));
    body.innerHTML = `<iframe src="${blobUrl}" style="width:100%;height:100%;border:none;"></iframe>`;
}

async function generarPDFHallazgo(h, modo = 'preview') {
    if (!window.jspdf || !window.jspdf.jsPDF || (!esModoSesion() && !configProyecto)) {
        Swal.fire('Cargando librería', 'Espera un momento mientras termina de cargar el visor de PDF.', 'info');
        return;
    }
    const proyecto = getProyectoOperativo(h) || 'Pisos Brillantes';
    showLoading('Generando PDF...', 'Preparando comprobante Antes vs. Después');

    try {
        const urls = [];
        if (h.fotoAntesUrl) urls.push(h.fotoAntesUrl);
        if (h.fotoDespuesUrl) urls.push(h.fotoDespuesUrl);
        const map = await obtenerFotosDriveBase64(urls, proyecto);

        const { jsPDF } = window.jspdf;
        const doc = new jsPDF('p', 'pt', 'letter');
        const pageW = doc.internal.pageSize.width;
        const margin = 40;
        const contentW = pageW - margin * 2;
        let y = 40;

        doc.setFillColor(30, 41, 59);
        doc.roundedRect(margin, y, contentW, 56, 6, 6, 'F');
        doc.setTextColor(255, 255, 255);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(15);
        doc.text('COMPROBANTE DE SEGUIMIENTO DE HALLAZGO', margin + 16, y + 24);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(10);
        doc.text(`Pisos Brillantes  |  Proyecto: ${proyecto}`, margin + 16, y + 42);

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(12);
        doc.text(h.idHallazgo || 'HAL', pageW - margin - 16, y + 25, { align: 'right' });
        doc.setFontSize(10);
        doc.text(`Estado: ${(h.estado || 'Abierto').toUpperCase()}`, pageW - margin - 16, y + 42, { align: 'right' });
        y += 72;

        doc.setTextColor(15, 23, 42);
        doc.autoTable({
            startY: y,
            margin: { left: margin, right: margin },
            theme: 'grid',
            styles: { fontSize: 9.5, cellPadding: 6, textColor: [30, 41, 59] },
            body: [
                ['Ubicación', `${h.ubicacion || '—'}${h.subUbicacion ? ' / ' + h.subUbicacion : ''}`, 'Área', h.area || 'General'],
                ['Reportado por', h.supervisor || '—', 'Fecha Detección', `${h.fechaCreacion || '—'} ${h.hora || ''}`.trim()],
                ['Prioridad', h.prioridad || 'Media', 'Fecha Límite', h.fechaLimite || '—'],
                ['Estado', h.estado || 'Abierto', 'Cierre / Tiempo', h.fechaCierre ? `${h.fechaCierre}${h.horasResolucion !== null ? ` (${h.horasResolucion} hrs)` : ''}` : 'Pendiente']
            ],
            columnStyles: {
                0: { fontStyle: 'bold', fillColor: [248, 250, 252], cellWidth: 95 },
                2: { fontStyle: 'bold', fillColor: [248, 250, 252], cellWidth: 105 }
            }
        });
        y = doc.lastAutoTable.finalY + 14;

        // Descripción del hallazgo + Observación detallada
        doc.setTextColor(15, 23, 42);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(10.5);
        doc.text('Descripción del Hallazgo:', margin, y);
        y += 14;
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(10);
        const hallazgoTexto = String(h.hallazgo || '—').trim();
        const descLines = doc.splitTextToSize(hallazgoTexto, contentW);
        doc.text(descLines, margin, y);
        y += descLines.length * 13 + 10;

        const obsTexto = String(h.observacion || h.observaciones || h.comentario || '').trim();
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(9.5);
        const obsLines = doc.splitTextToSize(obsTexto || 'Sin observación adicional registrada.', contentW - 20);
        const obsBoxH = 22 + obsLines.length * 12.5 + 8;
        doc.setFillColor(248, 250, 252);
        doc.setDrawColor(203, 213, 225);
        doc.roundedRect(margin, y, contentW, obsBoxH, 4, 4, 'FD');
        doc.setTextColor(71, 85, 105);
        doc.text('Observación:', margin + 10, y + 14);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(9.5);
        doc.setTextColor(30, 41, 59);
        doc.text(obsLines, margin + 10, y + 28);
        y += obsBoxH + 14;

        // Comparativo visual Antes vs. Después (proporción preservada)
        const fotoAntesB64 = h.fotoAntesUrl ? (map[h.fotoAntesUrl] || '') : '';
        const fotoDespuesB64 = h.fotoDespuesUrl ? (map[h.fotoDespuesUrl] || '') : '';
        const obtenerDimImg = async (src) => {
            if (!src) return null;
            try {
                const im = await cargarImagenCanvas(src);
                return { w: im.naturalWidth || im.width || 1, h: im.naturalHeight || im.height || 1 };
            } catch (e) { return null; }
        };
        const [dimAntes, dimDespues] = await Promise.all([
            obtenerDimImg(fotoAntesB64),
            obtenerDimImg(fotoDespuesB64)
        ]);

        const pageH = doc.internal.pageSize.height;
        const colGap = 16;
        const colW = (contentW - colGap) / 2;
        const imgBoxH = Math.max(150, Math.min(215, pageH - y - 125));

        const drawPanel = (x, label, colorRgb, b64, dims) => {
            doc.setDrawColor(203, 213, 225);
            doc.setFillColor(248, 250, 252);
            doc.roundedRect(x, y, colW, imgBoxH + 26, 5, 5, 'FD');

            doc.setFillColor(colorRgb[0], colorRgb[1], colorRgb[2]);
            doc.rect(x, y, colW, 24, 'F');
            doc.setTextColor(255, 255, 255);
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(10);
            doc.text(label, x + colW / 2, y + 16, { align: 'center' });

            if (b64) {
                try {
                    const fmt = b64.includes('image/png') ? 'PNG' : 'JPEG';
                    const boxX = x + 8;
                    const boxY = y + 32;
                    const availW = colW - 16;
                    const availH = imgBoxH - 12;
                    let drawW = availW;
                    let drawH = availH;
                    if (dims && dims.w > 0 && dims.h > 0) {
                        const scale = Math.min(availW / dims.w, availH / dims.h);
                        drawW = dims.w * scale;
                        drawH = dims.h * scale;
                    }
                    const drawX = boxX + (availW - drawW) / 2;
                    const drawY = boxY + (availH - drawH) / 2;
                    doc.addImage(b64, fmt, drawX, drawY, drawW, drawH, undefined, 'FAST');
                } catch (e) {
                    doc.setTextColor(100, 116, 139);
                    doc.setFont('helvetica', 'normal');
                    doc.text('No se pudo incrustar la imagen', x + colW / 2, y + 32 + imgBoxH / 2, { align: 'center' });
                }
            } else {
                doc.setTextColor(100, 116, 139);
                doc.setFont('helvetica', 'normal');
                doc.setFontSize(9.5);
                doc.text('Sin fotografía registrada', x + colW / 2, y + 32 + imgBoxH / 2, { align: 'center' });
            }
        };

        drawPanel(margin, 'EVIDENCIA ANTES', [220, 38, 38], fotoAntesB64, dimAntes);
        drawPanel(margin + colW + colGap, 'EVIDENCIA DESPUÉS (CIERRE)', [22, 163, 74], fotoDespuesB64, dimDespues);
        y += imgBoxH + 42;

        doc.setTextColor(15, 23, 42);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(10.5);
        doc.text('Acción Correctiva Realizada:', margin, y);
        y += 14;
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(10);
        const accLines = doc.splitTextToSize(h.accionCorrectiva || 'Pendiente de documentar.', contentW);
        doc.text(accLines, margin, y);

        doc.setDrawColor(226, 232, 240);
        doc.line(margin, pageH - 36, pageW - margin, pageH - 36);
        doc.setFontSize(8.5);
        doc.setTextColor(100, 116, 139);
        doc.text(`Generado desde Sistema de Gestión Pisos Brillantes · ${new Date().toLocaleDateString('es-ES')}`, margin, pageH - 22);
        doc.text(h.idHallazgo || '', pageW - margin, pageH - 22, { align: 'right' });

        const nombreArchivo = `${h.idHallazgo || 'Hallazgo'}_Antes_Despues_${proyecto.replace(/\s+/g, '_')}.pdf`;
        hideLoading();

        if (modo === 'download') {
            doc.save(nombreArchivo);
        } else {
            await renderizarPdfEnVisor(doc, `Comprobante Antes vs. Después — ${h.idHallazgo || ''}`, nombreArchivo);
        }
    } catch (err) {
        hideLoading();
        console.error(err);
        Swal.fire('Error', 'No se pudo generar el PDF comparativo.', 'error');
    }
}
