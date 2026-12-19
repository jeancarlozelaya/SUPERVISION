const URL_SCRIPT_GOOGLE = window.PIBRISA_ENDPOINTS.SUPERVISION_DATOS;
const CATALOGOS = window.SUPERVISION_CATALOGOS || { SUPERVISORES: [], CONFIG_SUB_UBICACIONES: {}, CONFIG_PROYECTOS: { proyectos: {} } };
const SUPERVISORES_LIST = CATALOGOS.SUPERVISORES || [];
const UBICACIONES_POR_PROYECTO = (CATALOGOS.CONFIG_PROYECTOS && CATALOGOS.CONFIG_PROYECTOS.proyectos) || {};
const SUB_UBICACIONES_CONFIG = CATALOGOS.CONFIG_SUB_UBICACIONES || {};

const MESES_ES = [
    'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
    'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
];
const DIAS_SEMANA_ES = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];

let sesionActual = null;
let vistaActual = 'calendario';
let programacionMes = [];
let borradoresAgenda = [];
let resumenEquipoMes = [];
let hallazgosMes = [];
let filtroEstadoHalProg = 'TODOS';
let mesActivo = new Date().getMonth() + 1;
let anioActivo = new Date().getFullYear();
let fechaSeleccionada = obtenerFechaHoyISO();
let lunesSemanaActiva = obtenerLunesDeFecha(obtenerFechaHoyISO());
let modalProgramacion = null;

// Estado en Modo Ultra-Ahorro (consultas mensuales bajo demanda con caché)
let rawProgramacionesAnio = [];
let rawReportesAnio = [];
let rawHallazgosTodos = [];
let unsubProgramaciones = null;
let unsubReportes = null;
let unsubHallazgos = null;
let anioSuscrito = null;
let mesCargadoAgenda = null;
let uidSuscrito = null;
let cerradosCargadosProg = false;
let cargandoCerradosProg = false;
let primerSnapshotRecibido = false;

function getDraftStorageKey() {
    if (!sesionActual) return '';
    return `pibrisa_prog_drafts_${sesionActual.role || 'sup'}_${(sesionActual.supervisor || '').toLowerCase()}`;
}

function cargarBorradoresDesdeStorage() {
    const key = getDraftStorageKey();
    if (!key) { borradoresAgenda = []; return; }
    try {
        const raw = sessionStorage.getItem(key);
        const parsed = raw ? JSON.parse(raw) : [];
        borradoresAgenda = Array.isArray(parsed) ? parsed : [];
    } catch (e) {
        borradoresAgenda = [];
    }
}

function guardarBorradoresEnStorage() {
    const key = getDraftStorageKey();
    if (!key) return;
    try {
        if (borradoresAgenda.length === 0) sessionStorage.removeItem(key);
        else sessionStorage.setItem(key, JSON.stringify(borradoresAgenda));
    } catch (e) {}
}

// =========================================================
// UTILIDADES GENERALES Y FECHAS
// =========================================================

let loadingDelayTimer = null;

function showLoading(sub = '') {
    if (loadingDelayTimer) {
        clearTimeout(loadingDelayTimer);
        loadingDelayTimer = null;
    }
    const ov = document.getElementById('overlay');
    const h4 = document.querySelector('#loadingMessage h4');
    const p = document.getElementById('loadingSubtext');
    if (h4) h4.textContent = 'Por favor espera un momento...';
    if (p) {
        p.textContent = sub || '';
        p.style.display = sub ? 'block' : 'none';
    }
    if (ov) ov.style.display = 'flex';
}

function showLoadingDelayed(sub = '', delayMs = 400) {
    if (loadingDelayTimer) clearTimeout(loadingDelayTimer);
    loadingDelayTimer = setTimeout(() => {
        loadingDelayTimer = null;
        showLoading(sub);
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

function esSupervisionProyecto(item) {
    return !item || !item.tipoActividad || item.tipoActividad === 'Supervisión';
}

function obtenerTituloAgendaItem(item) {
    if (!item) return '';
    if (esSupervisionProyecto(item)) return item.proyecto || 'Supervisión';
    if (item.tipoActividad === 'Otra Actividad') {
        return (item.actividadDetalle || '').trim() || 'Otra Actividad';
    }
    return item.tipoActividad || 'Actividad';
}

function obtenerIconoTipoActividad(tipo) {
    switch (tipo) {
        case 'Entrega de Planillas': return 'fa-file-invoice-dollar';
        case 'Visita Eventual': return 'fa-route';
        case 'Realizar Pedido': return 'fa-box-open';
        case 'Otra Actividad': return 'fa-calendar-day';
        default: return 'fa-clipboard-check';
    }
}

function obtenerSubtituloAgendaItem(item) {
    if (!item) return '';
    if (esSupervisionProyecto(item)) {
        return [item.ubicacion, item.subUbicacion].filter(Boolean).join(' · ') || 'General (todo el proyecto)';
    }
    const lugar = [item.proyecto, item.ubicacion, item.subUbicacion].filter(Boolean).join(' · ');
    return lugar || 'Actividad general';
}

function obtenerFechaHoyISO() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}

function obtenerHoraActualHHMM() {
    const d = new Date();
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${hh}:${mm}`;
}

function esFechaPasadaISO(isoStr) {
    return Boolean(isoStr) && String(isoStr) < obtenerFechaHoyISO();
}

function minutosAHHMM(totalMin) {
    const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.floor(totalMin)));
    return `${String(Math.floor(clamped / 60)).padStart(2, '0')}:${String(clamped % 60).padStart(2, '0')}`;
}

function parseISO(isoStr) {
    const m = String(isoStr || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return null;
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0);
}

function dateAISO(dt) {
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const d = String(dt.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

function sumarDiasISO(isoStr, dias) {
    const dt = parseISO(isoStr) || new Date();
    dt.setDate(dt.getDate() + dias);
    return dateAISO(dt);
}

function obtenerLunesDeFecha(isoStr) {
    const dt = parseISO(isoStr) || new Date();
    const day = dt.getDay(); // 0=Dom, 1=Lun...
    const diff = day === 0 ? -6 : (1 - day);
    dt.setDate(dt.getDate() + diff);
    return dateAISO(dt);
}

function formatearFechaLarga(isoStr) {
    const dt = parseISO(isoStr);
    if (!dt) return { diaSemana: '', texto: isoStr || '' };
    const d = dt.getDate();
    const m = MESES_ES[dt.getMonth()];
    const y = dt.getFullYear();
    return {
        diaSemana: DIAS_SEMANA_ES[dt.getDay()],
        texto: `${d} de ${m} de ${y}`
    };
}

function formatearFechaCorta(isoStr) {
    const m = String(isoStr || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return m ? `${m[3]}/${m[2]}/${m[1]}` : (isoStr || '');
}

function parseMinutosHora(hhmm) {
    const m = String(hhmm || '').trim().match(/^(\d{1,2}):(\d{2})$/);
    if (!m) return -1;
    const h = parseInt(m[1], 10);
    const min = parseInt(m[2], 10);
    if (h < 0 || h > 23 || min < 0 || min > 59) return -1;
    return h * 60 + min;
}

function sumarMinutosHHMM(hhmm, agregar) {
    const base = parseMinutosHora(hhmm);
    if (base < 0) return '09:00';
    const total = Math.min(23 * 60 + 59, base + agregar);
    return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

function formatearHora12(hhmm) {
    const mins = parseMinutosHora(hhmm);
    if (mins < 0) return hhmm || '';
    const h24 = Math.floor(mins / 60);
    const mm = String(mins % 60).padStart(2, '0');
    const suf = h24 >= 12 ? 'p.m.' : 'a.m.';
    const h12 = h24 % 12 === 0 ? 12 : (h24 % 12);
    return `${h12}:${mm} ${suf}`;
}

function resolverEstadoLocal(item) {
    if (item.esBorrador) return 'Borrador';
    if (item.cancelada || item.estado === 'Cancelada') return 'Cancelada';
    if (item.realizada || item.estado === 'Realizada') return 'Realizada';
    const hoyIso = obtenerFechaHoyISO();
    const f = String(item.fechaProgramada || '').trim();
    if (!f) return 'Pendiente';
    if (f < hoyIso) return 'Atrasada';
    if (f === hoyIso) return 'Hoy';
    return 'Pendiente';
}

function renderEstadoHtml(item) {
    const est = resolverEstadoLocal(item);
    if (est === 'Borrador') {
        return `<span class="estado-prog estado-borrador"><i class="fas fa-clock"></i>Sin enviar</span>`;
    }
    if (est === 'Cancelada') {
        return `<span class="estado-prog estado-cancelada"><i class="fas fa-ban"></i>Cancelada</span>`;
    }
    if (est === 'Realizada') {
        return `<span class="estado-prog estado-realizada"><i class="fas fa-check-circle"></i>Realizada</span>`;
    }
    if (est === 'Hoy') {
        return `<span class="estado-prog estado-hoy"><i class="fas fa-calendar-day"></i>Para hoy</span>`;
    }
    if (est === 'Atrasada') {
        return `<span class="estado-prog estado-atrasada"><i class="fas fa-exclamation-circle"></i>Atrasada</span>`;
    }
    return `<span class="estado-prog estado-pendiente"><i class="far fa-clock"></i>Pendiente</span>`;
}

// =========================================================
// SESIÓN Y CONFIGURACIÓN
// =========================================================

async function iniciarSesionCorreoDesdeAgenda() {
    if (!window.SUPERVISION_AUTH || typeof window.SUPERVISION_AUTH.abrirModalLogin !== 'function') return;
    const nueva = await window.SUPERVISION_AUTH.abrirModalLogin({ allowCancel: true });
    if (nueva) {
        sesionActual = nueva;
        await activarWorkspaceConSesion();
    }
}

function detenerSuscripcionesAgenda() {
    try { if (typeof unsubProgramaciones === 'function') unsubProgramaciones(); } catch (e) {}
    try { if (typeof unsubReportes === 'function') unsubReportes(); } catch (e) {}
    try { if (typeof unsubHallazgos === 'function') unsubHallazgos(); } catch (e) {}
    unsubProgramaciones = null;
    unsubReportes = null;
    unsubHallazgos = null;
    anioSuscrito = null;
    mesCargadoAgenda = null;
    uidSuscrito = null;
    cerradosCargadosProg = false;
    cargandoCerradosProg = false;
    primerSnapshotRecibido = false;
}

async function abrirGestionSupervisoresDesdeAgenda() {
    if (!sesionActual || sesionActual.role !== 'admin') return;
    if (!window.SUPERVISION_AUTH || typeof window.SUPERVISION_AUTH.abrirModalGestionSupervisores !== 'function') return;
    const huboCambios = await window.SUPERVISION_AUTH.abrirModalGestionSupervisores({
        onChanged: (activos) => {
            refrescarSelectsSupervisores(activos);
            reconstruirVistaDesdeSnapshots();
        }
    });
    if (huboCambios) {
        reconstruirVistaDesdeSnapshots();
    }
}

function mostrarVistaLogin() {
    detenerSuscripcionesAgenda();
    document.getElementById('vistaWorkspace').style.display = 'none';
    document.getElementById('vistaLogin').style.display = 'flex';
}

async function activarWorkspaceConSesion() {
    const esAdmin = sesionActual && sesionActual.role === 'admin';
    cargarBorradoresDesdeStorage();
    document.getElementById('vistaLogin').style.display = 'none';
    document.getElementById('vistaWorkspace').style.display = 'block';

    document.getElementById('wrapFiltroSupervisor').style.display = esAdmin ? 'block' : 'none';
    document.getElementById('btnVistaEquipo').style.display = esAdmin ? 'inline-flex' : 'none';

    const tituloEl = document.getElementById('tituloAgenda');
    if (tituloEl) {
        tituloEl.textContent = esAdmin
            ? 'Panel de Programación del Equipo'
            : `Agenda de ${sesionActual.supervisor}`;
    }
    const subtituloEl = document.getElementById('subtituloAgenda');
    if (subtituloEl) {
        subtituloEl.textContent = esAdmin
            ? 'Administrador · Vista en tiempo real de programación, cumplimiento y hallazgos'
            : 'Supervisor · Plan por día y hora en tiempo real';
    }

    if (!esAdmin && vistaActual === 'equipo') {
        vistaActual = 'calendario';
    }

    sincronizarBotonesVista();
    renderizarBarraBorradores();
    await cargarAgendaMes();
}

// =========================================================
// CATÁLOGOS Y FILTROS
// =========================================================

function refrescarSelectsSupervisores(listaPersonalizada) {
    const lista = Array.isArray(listaPersonalizada)
        ? listaPersonalizada
        : (window.SUPERVISION_AUTH && typeof window.SUPERVISION_AUTH.getCachedSupervisores === 'function'
            ? window.SUPERVISION_AUTH.getCachedSupervisores()
            : SUPERVISORES_LIST);

    const defs = [
        { id: 'loginSupervisorSelect', placeholder: 'Seleccionar supervisor...' },
        { id: 'filtroSupervisor', placeholder: 'Todos los supervisores' },
        { id: 'mpColaborador', placeholder: 'Seleccionar Colaborador...' }
    ];

    defs.forEach(({ id, placeholder }) => {
        const sel = document.getElementById(id);
        if (!sel) return;
        const prev = sel.value;
        sel.innerHTML = `<option value="">${escapeHtml(placeholder)}</option>`;
        lista.forEach(sup => {
            const opt = document.createElement('option');
            opt.value = sup;
            opt.textContent = sup;
            if (prev && prev === sup) opt.selected = true;
            sel.appendChild(opt);
        });
    });
}

function refrescarSelectProyectosModal() {
    const proyectos = Object.keys(UBICACIONES_POR_PROYECTO).sort((a, b) => a.localeCompare(b, 'es'));
    const selMpProy = document.getElementById('mpProyecto');
    if (selMpProy) {
        const prev = selMpProy.value;
        selMpProy.innerHTML = '<option value="">Seleccionar Proyecto...</option>';
        proyectos.forEach(p => {
            const opt = document.createElement('option');
            opt.value = p;
            opt.textContent = p;
            if (prev && prev === p) opt.selected = true;
            selMpProy.appendChild(opt);
        });
    }
}

window.addEventListener('pibrisa:catalogo-actualizado', () => {
    refrescarSelectProyectosModal();
});

function inicializarCatalogosYFiltros() {
    refrescarSelectsSupervisores();
    refrescarSelectProyectosModal();

    const selMes = document.getElementById('filtroMes');
    selMes.innerHTML = '';
    MESES_ES.forEach((m, idx) => {
        const opt = document.createElement('option');
        opt.value = String(idx + 1);
        opt.textContent = m;
        if (idx + 1 === mesActivo) opt.selected = true;
        selMes.appendChild(opt);
    });

    const selAnio = document.getElementById('filtroAnio');
    selAnio.innerHTML = '';
    const anioHoy = new Date().getFullYear();
    for (let y = anioHoy + 1; y >= 2024; y--) {
        const opt = document.createElement('option');
        opt.value = String(y);
        opt.textContent = String(y);
        if (y === anioActivo) opt.selected = true;
        selAnio.appendChild(opt);
    }
}

function actualizarUbicacionesModal(ubicacionPreseleccionada = '') {
    const proyecto = document.getElementById('mpProyecto').value;
    const colUbi = document.getElementById('mpColUbicacion');
    const selUbi = document.getElementById('mpUbicacion');
    const colSub = document.getElementById('mpColSubUbicacion');
    const selSub = document.getElementById('mpSubUbicacion');

    colSub.style.display = 'none';
    selSub.innerHTML = '';
    selSub.disabled = true;
    selSub.required = false;

    const ubicaciones = UBICACIONES_POR_PROYECTO[proyecto] || [];
    if (!proyecto || ubicaciones.length === 0) {
        colUbi.style.display = 'none';
        selUbi.innerHTML = '';
        selUbi.disabled = true;
        selUbi.required = false;
        return;
    }

    colUbi.style.display = 'block';
    selUbi.innerHTML = '<option value="">Seleccionar Ubicación...</option>';
    ubicaciones.forEach(u => {
        const opt = document.createElement('option');
        opt.value = u;
        opt.textContent = u;
        if (ubicacionPreseleccionada && ubicacionPreseleccionada === u) opt.selected = true;
        selUbi.appendChild(opt);
    });
    selUbi.disabled = false;
    selUbi.required = true;
}

function actualizarSubUbicacionesModal(subPreseleccionada = '') {
    const proyecto = document.getElementById('mpProyecto').value;
    const ubicacion = document.getElementById('mpUbicacion').value;
    const colSub = document.getElementById('mpColSubUbicacion');
    const selSub = document.getElementById('mpSubUbicacion');

    selSub.innerHTML = '';
    selSub.disabled = true;
    selSub.required = false;

    const subList = (SUB_UBICACIONES_CONFIG[proyecto] && SUB_UBICACIONES_CONFIG[proyecto][ubicacion]) || [];
    if (!proyecto || !ubicacion || subList.length === 0) {
        colSub.style.display = 'none';
        return;
    }

    colSub.style.display = 'block';
    selSub.innerHTML = '<option value="">Seleccionar Sub Ubicación...</option>';
    subList.forEach(s => {
        const opt = document.createElement('option');
        opt.value = s;
        opt.textContent = s;
        if (subPreseleccionada && subPreseleccionada === s) opt.selected = true;
        selSub.appendChild(opt);
    });
    selSub.disabled = false;
    selSub.required = true;
}

// =========================================================
// CARGA DE DATOS DESDE SERVIDOR
// =========================================================

let solicitudAgendaSeq = 0;

function marcarRefrescoAgenda(activo) {
    const icon = document.getElementById('iconRefrescarAgenda');
    const btn = document.getElementById('btnRefrescarAgenda');
    if (icon) icon.classList.toggle('fa-spin', Boolean(activo));
    if (btn) btn.disabled = Boolean(activo);
}

function aplicarDatosAgenda(data) {
    programacionMes = Array.isArray(data.programacion) ? data.programacion : [];
    resumenEquipoMes = Array.isArray(data.resumenPorSupervisor) ? data.resumenPorSupervisor : [];
    hallazgosMes = Array.isArray(data.hallazgosDetalle) ? data.hallazgosDetalle : [];

    const prefijoMes = `${anioActivo}-${String(mesActivo).padStart(2, '0')}`;
    const hoyIso = obtenerFechaHoyISO();
    if (!fechaSeleccionada.startsWith(prefijoMes)) {
        fechaSeleccionada = hoyIso.startsWith(prefijoMes) ? hoyIso : `${prefijoMes}-01`;
    }
    if (!lunesSemanaActiva.startsWith(prefijoMes) && !sumarDiasISO(lunesSemanaActiva, 6).startsWith(prefijoMes)) {
        lunesSemanaActiva = obtenerLunesDeFecha(fechaSeleccionada);
    }
    renderizarTodo();
}

function recalcularResumenLocal() {
    if (!Array.isArray(resumenEquipoMes) || resumenEquipoMes.length === 0) return;
    const norm = v => String(v || '').trim().toLowerCase();
    resumenEquipoMes.forEach(row => {
        // El % de cumplimiento se calcula únicamente con supervisiones de proyectos
        const suyos = programacionMes.filter(it =>
            esSupervisionProyecto(it) &&
            norm(it.colaborador) === norm(row.supervisor) &&
            !it.cancelada &&
            it.estado !== 'Cancelada'
        );
        let real = 0, pend = 0, atras = 0;
        suyos.forEach(it => {
            const est = resolverEstadoLocal(it);
            if (est === 'Realizada') real++;
            else if (est === 'Atrasada') atras++;
            else pend++;
        });
        row.programadas = suyos.length;
        row.realizadasProgramadas = real;
        row.pendientes = pend;
        row.atrasadas = atras;
        row.cumplimientoPct = suyos.length > 0
            ? Math.round((real / suyos.length) * 100)
            : ((Number(row.totalReportesMes) || 0) > 0 ? 100 : 0);
    });
}

function guardarSnapshotLocalEnCache() {
    if (!window.SUPERVISION_AUTH) return;
    window.SUPERVISION_AUTH.setCachedAgenda(mesActivo, anioActivo, {
        mes: mesActivo,
        anio: anioActivo,
        role: sesionActual?.role || 'supervisor',
        supervisorActivo: sesionActual?.supervisor || '',
        programacion: programacionMes,
        resumenPorSupervisor: resumenEquipoMes,
        hallazgosDetalle: hallazgosMes
    });
}

function reconstruirVistaDesdeSnapshots() {
    if (!sesionActual) return;
    const prefijoMes = `${anioActivo}-${String(mesActivo).padStart(2, '0')}`;
    const norm = v => String(v || '').trim().toLowerCase();

    const reportesMes = rawReportesAnio.filter(r =>
        Number(r.anio) === Number(anioActivo) && Number(r.mes) === Number(mesActivo)
    );

    // Cruzar programaciones del mes con reportes del mes para detectar realizadas automáticamente
    const progMesLista = rawProgramacionesAnio
        .filter(p => String(p.fechaProgramada || '').startsWith(prefijoMes))
        .map(p => {
            if (p.estado === 'Cancelada' || p.cancelada) {
                return { ...p, cancelada: true, realizada: false, estado: 'Cancelada' };
            }
            let realizada = p.estado === 'Realizada' || Boolean(p.realizada);
            let fechaReal = p.fechaRealizada || p.fechaRealizacion || '';
            if (!realizada && esSupervisionProyecto(p)) {
                const matchRep = reportesMes.find(r =>
                    (r.programacionId && r.programacionId === p.id) ||
                    (norm(r.supervisor) === norm(p.colaborador || p.supervisor) &&
                     norm(r.proyecto) === norm(p.proyecto) &&
                     String(r.fechaIso || '') === String(p.fechaProgramada || ''))
                );
                if (matchRep) {
                    realizada = true;
                    fechaReal = matchRep.fecha || matchRep.fechaIso || '';
                }
            }
            const estado = realizada ? 'Realizada' : resolverEstadoLocal({ ...p, realizada: false });
            return {
                ...p,
                colaborador: p.colaborador || p.supervisor || '',
                realizada,
                cancelada: false,
                fechaRealizacion: fechaReal,
                estado
            };
        });

    // Construir resumen por supervisor (solo supervisores activos para vista Equipo del Admin)
    const normClaveSup = (v) => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
    const mapaSup = new Map();
    const registrarSup = (nombre) => {
        const limpio = String(nombre || '').trim();
        if (!limpio) return null;
        const k = normClaveSup(limpio);
        if (!mapaSup.has(k)) {
            mapaSup.set(k, {
                supervisor: limpio,
                programadas: 0,
                realizadasProgramadas: 0,
                pendientes: 0,
                atrasadas: 0,
                totalReportesMes: 0,
                sumaPuntaje: 0,
                conteoPuntaje: 0,
                puntajePromedio: null,
                hallazgosAbiertos: 0,
                hallazgosEnProceso: 0,
                hallazgosCerrados: 0,
                cumplimientoPct: 0
            });
        }
        return mapaSup.get(k);
    };
    const buscarSup = (nombre) => {
        const k = normClaveSup(nombre);
        return k ? (mapaSup.get(k) || null) : null;
    };

    if (sesionActual.role === 'admin') {
        const baseSups = (window.SUPERVISION_AUTH && typeof window.SUPERVISION_AUTH.getCachedSupervisores === 'function')
            ? window.SUPERVISION_AUTH.getCachedSupervisores()
            : SUPERVISORES_LIST;
        baseSups.forEach(registrarSup);
    } else if (sesionActual.supervisor) {
        registrarSup(sesionActual.supervisor);
    }

    progMesLista.forEach(p => {
        if (p.cancelada || p.estado === 'Cancelada') return;
        if (!esSupervisionProyecto(p)) return;
        const row = buscarSup(p.colaborador || p.supervisor);
        if (!row) return;
        row.programadas++;
        if (p.realizada || p.estado === 'Realizada') row.realizadasProgramadas++;
        else if (p.estado === 'Atrasada') row.atrasadas++;
        else row.pendientes++;
    });

    reportesMes.forEach(r => {
        const row = buscarSup(r.supervisor);
        if (!row) return;
        row.totalReportesMes++;
        if (r.puntaje !== null && r.puntaje !== undefined && !isNaN(Number(r.puntaje))) {
            row.sumaPuntaje += Number(r.puntaje);
            row.conteoPuntaje++;
        }
    });

    rawHallazgosTodos.forEach(h => {
        const row = buscarSup(h.supervisor);
        if (!row) return;
        if (h.estado === 'Cerrado') row.hallazgosCerrados++;
        else if (h.estado === 'En Proceso') row.hallazgosEnProceso++;
        else row.hallazgosAbiertos++;
    });

    const resumenLista = Array.from(mapaSup.values()).map(row => {
        row.puntajePromedio = row.conteoPuntaje > 0
            ? Number((row.sumaPuntaje / row.conteoPuntaje).toFixed(1))
            : null;
        row.cumplimientoPct = row.programadas > 0
            ? Math.round((row.realizadasProgramadas / row.programadas) * 100)
            : (row.totalReportesMes > 0 ? 100 : 0);
        return row;
    }).sort((a, b) => a.supervisor.localeCompare(b.supervisor, 'es'));

    aplicarDatosAgenda({
        programacion: progMesLista,
        resumenPorSupervisor: resumenLista,
        hallazgosDetalle: rawHallazgosTodos
    });
}

function getProgSnapshotCacheKey(uid, anio, mes) {
    return `prog_m_${uid || 'anon'}_${anio || anioActivo}_${mes || mesActivo}`;
}

function guardarProgSnapshotCache(uid, anio, mes) {
    if (!window.SUPERVISION_AUTH || typeof window.SUPERVISION_AUTH.setPageSnapshotCache !== 'function') return;
    window.SUPERVISION_AUTH.setPageSnapshotCache(getProgSnapshotCacheKey(uid, anio, mes), {
        programaciones: rawProgramacionesAnio,
        reportes: rawReportesAnio,
        hallazgos: rawHallazgosTodos
    });
}

async function asegurarHallazgosCerradosProg() {
    if (!sesionActual || !window.SUPERVISION_FB) return;
    if (cerradosCargadosProg || cargandoCerradosProg) return;
    if (sesionActual.role !== 'admin') {
        cerradosCargadosProg = true;
        return;
    }
    cargandoCerradosProg = true;
    try {
        const todos = await window.SUPERVISION_FB.consultarHallazgos(sesionActual, { incluirCerrados: true, forzarRed: false });
        rawHallazgosTodos = Array.isArray(todos) ? todos : [];
        cerradosCargadosProg = true;
        reconstruirVistaDesdeSnapshots();
    } catch (e) {
        console.warn('No se pudieron cargar hallazgos cerrados en agenda:', e);
    } finally {
        cargandoCerradosProg = false;
    }
}

async function cargarAgendaMes({ forzarRefresco = false, silencioso = false, recargarCache = false } = {}) {
    if (!sesionActual || !window.SUPERVISION_FB) {
        mostrarVistaLogin();
        return;
    }
    const mesSolicitado = Number(document.getElementById('filtroMes').value) || mesActivo;
    const anioSolicitado = Number(document.getElementById('filtroAnio').value) || anioActivo;
    mesActivo = mesSolicitado;
    anioActivo = anioSolicitado;

    if (!forzarRefresco && !recargarCache && primerSnapshotRecibido && anioSuscrito === anioSolicitado && mesCargadoAgenda === mesSolicitado && uidSuscrito === sesionActual.uid) {
        reconstruirVistaDesdeSnapshots();
        return;
    }

    const myAgendaSeq = ++solicitudAgendaSeq;
    if (uidSuscrito !== sesionActual.uid) {
        cerradosCargadosProg = true;
    }

    const cachedSnap = (!forzarRefresco && !recargarCache && window.SUPERVISION_AUTH && typeof window.SUPERVISION_AUTH.getPageSnapshotCache === 'function')
        ? window.SUPERVISION_AUTH.getPageSnapshotCache(getProgSnapshotCacheKey(sesionActual.uid, anioSolicitado, mesSolicitado))
        : null;

    if (cachedSnap && Array.isArray(cachedSnap.programaciones)) {
        rawProgramacionesAnio = cachedSnap.programaciones;
        rawReportesAnio = Array.isArray(cachedSnap.reportes) ? cachedSnap.reportes : [];
        rawHallazgosTodos = Array.isArray(cachedSnap.hallazgos) ? cachedSnap.hallazgos : [];
        reconstruirVistaDesdeSnapshots();
    }

    if (forzarRefresco) {
        marcarRefrescoAgenda(true);
    } else if (!cachedSnap) {
        showLoadingDelayed('', 350);
    }

    try {
        cerradosCargadosProg = true;
        const [listaProg, listaRep, listaHal] = await Promise.all([
            window.SUPERVISION_FB.consultarProgramacionesMes(anioSolicitado, mesSolicitado, sesionActual, { forzarRed: forzarRefresco }),
            window.SUPERVISION_FB.consultarReportesMes(anioSolicitado, mesSolicitado, sesionActual, { forzarRed: forzarRefresco }),
            window.SUPERVISION_FB.consultarHallazgos(sesionActual, { incluirCerrados: true, forzarRed: forzarRefresco })
        ]);

        if (myAgendaSeq !== solicitudAgendaSeq) return;

        rawProgramacionesAnio = Array.isArray(listaProg) ? listaProg : [];
        rawReportesAnio = Array.isArray(listaRep) ? listaRep : [];
        rawHallazgosTodos = Array.isArray(listaHal) ? listaHal : [];
        anioSuscrito = anioSolicitado;
        mesCargadoAgenda = mesSolicitado;
        uidSuscrito = sesionActual.uid;
        primerSnapshotRecibido = true;

        guardarProgSnapshotCache(sesionActual.uid, anioSolicitado, mesSolicitado);
        hideLoading();
        marcarRefrescoAgenda(false);
        reconstruirVistaDesdeSnapshots();

        if (forzarRefresco && !silencioso) {
            Swal.fire({
                icon: 'success',
                title: 'Agenda actualizada',
                toast: true, position: 'top-end', showConfirmButton: false, timer: 1400
            });
        }
    } catch (e) {
        if (myAgendaSeq !== solicitudAgendaSeq) return;
        hideLoading();
        marcarRefrescoAgenda(false);
        console.error(e);
        Swal.fire('Error', e.message || 'No se pudo consultar la agenda.', 'error');
    }
}

function getItemsFiltrados({ incluirBorradores = true } = {}) {
    const esAdmin = sesionActual && sesionActual.role === 'admin';
    const supFiltro = esAdmin ? (document.getElementById('filtroSupervisor')?.value || '') : '';
    const prefijoMes = `${anioActivo}-${String(mesActivo).padStart(2, '0')}`;

    const combinados = incluirBorradores
        ? [
            ...programacionMes,
            ...borradoresAgenda.filter(b => String(b.fechaProgramada || '').startsWith(prefijoMes))
        ]
        : [...programacionMes];

    return combinados.filter(it => {
        if (supFiltro && it.colaborador !== supFiltro) return false;
        return true;
    }).sort((a, b) => {
        const cmp = String(a.fechaProgramada || '').localeCompare(String(b.fechaProgramada || ''));
        if (cmp !== 0) return cmp;
        return String(a.horaInicio || '').localeCompare(String(b.horaInicio || ''));
    });
}

function renderizarBarraBorradores() {
    const barra = document.getElementById('barraBorradoresAgenda');
    if (!barra) return;
    const total = borradoresAgenda.length;
    if (total === 0) {
        barra.style.display = 'none';
        return;
    }
    barra.style.display = 'flex';
    const titulo = document.getElementById('draftSyncTitle');
    const sub = document.getElementById('draftSyncSub');
    const countEl = document.getElementById('draftSyncCount');
    if (titulo) {
        titulo.textContent = total === 1
            ? 'Tienes 1 supervisión lista para enviar'
            : `Tienes ${total} supervisiones listas para enviar`;
    }
    if (sub) {
        const fechasUnicas = [...new Set(borradoresAgenda.map(b => formatearFechaCorta(b.fechaProgramada)))].slice(0, 3);
        sub.textContent = fechasUnicas.length > 0
            ? `Fechas en borrador: ${fechasUnicas.join(', ')}${borradoresAgenda.length > 3 ? '...' : ''}. Al enviar quedarán registradas en tu agenda.`
            : 'Puedes seguir agregando horarios y enviar toda tu agenda de una sola vez.';
    }
    if (countEl) countEl.textContent = String(total);
}

// =========================================================
// RENDERIZADO GENERAL, KPIs Y VISTAS
// =========================================================

function renderizarTodo() {
    renderizarBarraBorradores();
    renderizarKPIs();
    renderizarCalendario();
    renderizarDetalleDia();
    renderizarPlanSemanal();
    renderizarHallazgosProg();
    if (sesionActual && sesionActual.role === 'admin') {
        renderizarTablaEquipo();
    }
}

function renderizarKPIs() {
    const items = getItemsFiltrados({ incluirBorradores: false });
    const esAdmin = sesionActual && sesionActual.role === 'admin';
    const supFiltro = esAdmin ? (document.getElementById('filtroSupervisor')?.value || '') : (sesionActual ? sesionActual.supervisor : '');

    let realizadas = 0;
    let pendientes = 0;
    let atrasadas = 0;
    let total = 0;
    let otrasActivas = 0;
    items.forEach(it => {
        const est = resolverEstadoLocal(it);
        if (est === 'Cancelada') return;
        if (!esSupervisionProyecto(it)) {
            otrasActivas++;
            return;
        }
        total++;
        if (est === 'Realizada') realizadas++;
        else if (est === 'Atrasada') atrasadas++;
        else pendientes++;
    });

    const pct = total > 0 ? Math.round((realizadas / total) * 100) : 0;

    // Reportes reales y hallazgos desde resumenEquipoMes
    const filasResumen = resumenEquipoMes.filter(r => !supFiltro || r.supervisor === supFiltro);
    const totalReportes = filasResumen.reduce((acc, r) => acc + (Number(r.totalReportesMes) || 0), 0);
    const halAbiertos = filasResumen.reduce((acc, r) => acc + (Number(r.hallazgosAbiertos) || 0) + (Number(r.hallazgosEnProceso) || 0), 0);
    const halCerrados = filasResumen.reduce((acc, r) => acc + (Number(r.hallazgosCerrados) || 0), 0);
    const halTotal = halAbiertos + halCerrados;

    document.getElementById('kpiTotal').textContent = String(total);
    const subOtras = otrasActivas > 0 ? ` · +${otrasActivas} act.` : '';
    document.getElementById('kpiTotalSub').textContent = `${MESES_ES[mesActivo - 1]} ${anioActivo}${subOtras}`;

    document.getElementById('kpiRealizadas').textContent = String(realizadas);
    document.getElementById('kpiRealizadasSub').textContent = `${totalReportes} reporte${totalReportes === 1 ? '' : 's'} enviado${totalReportes === 1 ? '' : 's'} en el mes`;

    const elCumpl = document.getElementById('kpiCumplimiento');
    elCumpl.textContent = `${pct}%`;
    elCumpl.className = 'kpi-value ' + (total === 0 ? '' : (pct >= 85 ? 'kpi-ok' : (pct >= 55 ? 'kpi-warn' : 'kpi-danger')));
    document.getElementById('kpiCumplimientoSub').textContent = `${pendientes} pendiente${pendientes === 1 ? '' : 's'} · ${atrasadas} atrasada${atrasadas === 1 ? '' : 's'}`;

    const elHal = document.getElementById('kpiHallazgos');
    elHal.textContent = String(halTotal);
    elHal.className = 'kpi-value ' + (halAbiertos > 0 ? 'kpi-warn' : 'kpi-ok');
    document.getElementById('kpiHallazgosSub').textContent = `${halAbiertos} abierto${halAbiertos === 1 ? '' : 's'} · ${halCerrados} cerrado${halCerrados === 1 ? '' : 's'}`;

    const badgeHal = document.getElementById('badgeHallazgosProg');
    if (badgeHal) {
        if (halAbiertos > 0) {
            badgeHal.textContent = String(halAbiertos);
            badgeHal.style.display = 'inline-flex';
        } else {
            badgeHal.style.display = 'none';
        }
    }
}

function cambiarVista(vista) {
    if (vista === 'equipo' && (!sesionActual || sesionActual.role !== 'admin')) return;
    vistaActual = vista;
    sincronizarBotonesVista();
}

function sincronizarBotonesVista() {
    document.getElementById('btnVistaCalendario')?.classList.toggle('active', vistaActual === 'calendario');
    document.getElementById('btnVistaSemanal')?.classList.toggle('active', vistaActual === 'semanal');
    document.getElementById('btnVistaHallazgos')?.classList.toggle('active', vistaActual === 'hallazgos');
    document.getElementById('btnVistaEquipo')?.classList.toggle('active', vistaActual === 'equipo');

    document.getElementById('panelCalendario').style.display = vistaActual === 'calendario' ? 'grid' : 'none';
    document.getElementById('panelSemanal').style.display = vistaActual === 'semanal' ? 'block' : 'none';
    const panelHal = document.getElementById('panelHallazgos');
    if (panelHal) panelHal.style.display = vistaActual === 'hallazgos' ? 'block' : 'none';
    document.getElementById('panelEquipo').style.display = vistaActual === 'equipo' ? 'block' : 'none';

    const leyenda = document.getElementById('leyendaCalendario');
    if (leyenda) {
        leyenda.style.display = (vistaActual === 'calendario' || vistaActual === 'semanal') ? 'flex' : 'none';
    }
}

// =========================================================
// VISTA 1: CALENDARIO MENSUAL + DETALLE DEL DÍA
// =========================================================

function renderizarCalendario() {
    const grid = document.getElementById('calendarioGrid');
    const titulo = document.getElementById('calTituloMes');
    if (!grid) return;
    if (titulo) titulo.textContent = `${MESES_ES[mesActivo - 1]} ${anioActivo}`;

    const items = getItemsFiltrados();
    const porFecha = {};
    items.forEach(it => {
        if (!porFecha[it.fechaProgramada]) porFecha[it.fechaProgramada] = [];
        porFecha[it.fechaProgramada].push(it);
    });

    const primerDia = new Date(anioActivo, mesActivo - 1, 1, 12, 0, 0);
    const diasEnMes = new Date(anioActivo, mesActivo, 0, 12, 0, 0).getDate();
    // Lunes = 0 .. Domingo = 6
    const offsetInicio = (primerDia.getDay() + 6) % 7;
    const totalCeldas = Math.ceil((offsetInicio + diasEnMes) / 7) * 7;
    const hoyIso = obtenerFechaHoyISO();

    grid.innerHTML = '';

    for (let idx = 0; idx < totalCeldas; idx++) {
        const diaNum = idx - offsetInicio + 1;
        if (diaNum < 1 || diaNum > diasEnMes) {
            const vacia = document.createElement('div');
            vacia.className = 'cal-cell outside';
            vacia.setAttribute('aria-hidden', 'true');
            grid.appendChild(vacia);
            continue;
        }

        const iso = `${anioActivo}-${String(mesActivo).padStart(2, '0')}-${String(diaNum).padStart(2, '0')}`;
        const eventos = porFecha[iso] || [];
        const eventosActivos = eventos.filter(e => resolverEstadoLocal(e) !== 'Cancelada');
        const tieneEventos = eventos.length > 0;

        let countCls = 'st-plan';
        if (tieneEventos) {
            if (eventosActivos.length === 0) {
                countCls = 'st-cancel';
            } else {
                const hayAtrasada = eventosActivos.some(e => resolverEstadoLocal(e) === 'Atrasada');
                const hayBorrador = eventosActivos.some(e => e.esBorrador);
                const todasHechas = eventosActivos.every(e => resolverEstadoLocal(e) === 'Realizada');
                if (hayAtrasada) countCls = 'st-late';
                else if (hayBorrador) countCls = 'st-draft';
                else if (todasHechas) countCls = 'st-ok';
            }
        }

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'cal-cell' +
            (iso === hoyIso ? ' is-today' : '') +
            (iso === fechaSeleccionada ? ' is-selected' : '') +
            (tieneEventos ? ' has-events' : '');
        btn.onclick = () => seleccionarDiaCalendario(iso);

        const listaPreview = eventosActivos.length > 0 ? eventosActivos : eventos;
        let previewsHtml = '';
        if (tieneEventos) {
            const topDos = listaPreview.slice(0, 2).map(ev => {
                const tituloEv = escapeHtml(obtenerTituloAgendaItem(ev));
                const hora = escapeHtml(ev.horaInicio || '');
                const esAct = !esSupervisionProyecto(ev);
                const clsLine = ev.esBorrador
                    ? ' cal-preview-draft'
                    : (resolverEstadoLocal(ev) === 'Cancelada' ? ' cal-preview-cancel' : (esAct ? ' cal-preview-act' : ''));
                return `<div class="cal-preview-line${clsLine}"><strong>${hora}</strong> ${tituloEv}</div>`;
            }).join('');
            const extra = listaPreview.length > 2 ? `<div class="cal-more">+${listaPreview.length - 2} más</div>` : '';
            previewsHtml = `<div class="cal-previews">${topDos}${extra}</div>`;
        }

        const conteoMostrar = eventosActivos.length > 0 ? eventosActivos.length : eventos.length;
        btn.innerHTML = `
            <div class="cal-cell-top">
                <span class="cal-day-num">${diaNum}</span>
                ${tieneEventos ? `<span class="cal-count ${countCls}" title="${conteoMostrar} actividad(es) agendada(s)">${conteoMostrar}</span>` : ''}
            </div>
            ${previewsHtml}
        `;
        grid.appendChild(btn);
    }
}

function seleccionarDiaCalendario(iso) {
    fechaSeleccionada = iso;
    lunesSemanaActiva = obtenerLunesDeFecha(iso);
    renderizarCalendario();
    renderizarDetalleDia();
    renderizarPlanSemanal();
}

function moverMes(delta) {
    let m = mesActivo + delta;
    let y = anioActivo;
    if (m < 1) { m = 12; y--; }
    if (m > 12) { m = 1; y++; }

    const selAnio = document.getElementById('filtroAnio');
    if (selAnio && !Array.from(selAnio.options).some(o => o.value === String(y))) {
        const opt = document.createElement('option');
        opt.value = String(y);
        opt.textContent = String(y);
        selAnio.appendChild(opt);
    }
    mesActivo = m;
    anioActivo = y;
    document.getElementById('filtroMes').value = String(mesActivo);
    document.getElementById('filtroAnio').value = String(anioActivo);
    cargarAgendaMes();
}

function irAHoy() {
    const hoy = new Date();
    const hoyIso = obtenerFechaHoyISO();
    fechaSeleccionada = hoyIso;
    lunesSemanaActiva = obtenerLunesDeFecha(hoyIso);
    const cambioMes = (hoy.getMonth() + 1 !== mesActivo) || (hoy.getFullYear() !== anioActivo);
    mesActivo = hoy.getMonth() + 1;
    anioActivo = hoy.getFullYear();
    document.getElementById('filtroMes').value = String(mesActivo);
    document.getElementById('filtroAnio').value = String(anioActivo);
    if (cambioMes) cargarAgendaMes();
    else renderizarTodo();
}

function renderizarDetalleDia() {
    const info = formatearFechaLarga(fechaSeleccionada);
    document.getElementById('diaDetalleSemana').textContent = info.diaSemana || 'Agenda del día';
    document.getElementById('diaDetalleTitulo').textContent = info.texto || fechaSeleccionada;

    const lista = document.getElementById('diaDetalleLista');
    const btnAgendarDia = document.getElementById('btnProgramarDiaSel');
    const esDiaPasado = esFechaPasadaISO(fechaSeleccionada);
    if (btnAgendarDia) {
        btnAgendarDia.style.display = esDiaPasado ? 'none' : '';
    }

    const esAdmin = sesionActual && sesionActual.role === 'admin';
    const eventos = getItemsFiltrados().filter(it => it.fechaProgramada === fechaSeleccionada);

    if (eventos.length === 0) {
        lista.innerHTML = esDiaPasado
            ? `
                <div class="empty-state">
                    <i class="far fa-calendar empty-icon"></i>
                    <div class="fw-semibold mb-1">Sin supervisiones en esta fecha</div>
                    <div class="small text-muted">No se pueden programar supervisiones en días pasados.</div>
                </div>
            `
            : `
                <div class="empty-state">
                    <i class="far fa-calendar empty-icon"></i>
                    <div class="fw-semibold mb-1">Sin supervisiones para este día</div>
                    <div class="small mb-3">Puedes agendar una supervisión con hora específica en esta fecha.</div>
                    <button type="button" class="btn btn-primary btn-sm fw-semibold" onclick="abrirModalProgramacion('', '${escapeHtml(fechaSeleccionada)}')">
                        <i class="fas fa-plus me-1"></i>Agendar en esta fecha
                    </button>
                </div>
            `;
        return;
    }

    const hoyIsoDia = obtenerFechaHoyISO();
    lista.innerHTML = eventos.map(item => {
        const idEsc = escapeHtml(item.id);
        const est = resolverEstadoLocal(item);
        const esSup = esSupervisionProyecto(item);
        const esHoyProg = String(item.fechaProgramada || '') === hoyIsoDia;
        const esFuturaProg = String(item.fechaProgramada || '') > hoyIsoDia;
        const tituloMostrar = obtenerTituloAgendaItem(item);
        const ubicTexto = obtenerSubtituloAgendaItem(item);
        const rangoHora = `${formatearHora12(item.horaInicio)} – ${formatearHora12(item.horaFin)}`;
        const baseCls = est === 'Borrador'
            ? 'agenda-item is-draft'
            : (est === 'Cancelada' ? 'agenda-item is-cancelled' : (est === 'Realizada' ? 'agenda-item is-done' : 'agenda-item'));
        const cardCls = esSup ? baseCls : `${baseCls} is-activity`;

        let accionesHtml = '';
        if (est === 'Borrador') {
            accionesHtml = `
                <div class="agenda-actions">
                    <span class="small text-muted fw-semibold"><i class="fas fa-info-circle me-1"></i>Pendiente de envío</span>
                    <div class="d-inline-flex gap-1">
                        <button type="button" class="btn btn-action btn-edit-prog" onclick="abrirModalProgramacion('${idEsc}')" title="Editar borrador">
                            <i class="fas fa-pen"></i>
                        </button>
                        <button type="button" class="btn btn-action btn-del-prog" onclick="quitarBorradorProgramacion('${idEsc}')" title="Quitar de la lista">
                            <i class="fas fa-trash-alt"></i>
                        </button>
                    </div>
                </div>
            `;
        } else if (est === 'Realizada') {
            accionesHtml = `
                <div class="agenda-actions agenda-actions-done">
                    <span class="small text-success fw-semibold"><i class="fas fa-check-double me-1"></i>${esSup ? 'Supervisión completada' : 'Actividad completada'}${item.fechaRealizacion ? ' · ' + escapeHtml(item.fechaRealizacion) : ''}</span>
                    ${esAdmin ? `
                        <button type="button" class="btn btn-action btn-del-prog" onclick="eliminarProgramacionConfirm('${idEsc}')" title="Eliminar programación completada">
                            <i class="fas fa-trash-alt"></i>
                        </button>
                    ` : ''}
                </div>
            `;
        } else if (est === 'Cancelada') {
            accionesHtml = esAdmin ? `
                <div class="agenda-actions">
                    <span class="small text-muted">Cancelada${item.canceladoPor ? ' por ' + escapeHtml(item.canceladoPor) : ''}</span>
                    <button type="button" class="btn btn-action btn-del-prog" onclick="eliminarProgramacionConfirm('${idEsc}')" title="Eliminar registro">
                        <i class="fas fa-trash-alt"></i>
                    </button>
                </div>
            ` : '';
        } else {
            const adminBtns = esAdmin ? `
                <button type="button" class="btn btn-action btn-edit-prog" onclick="abrirModalProgramacion('${idEsc}')" title="Editar">
                    <i class="fas fa-pen"></i>
                </button>
                <button type="button" class="btn btn-action btn-del-prog" onclick="eliminarProgramacionConfirm('${idEsc}')" title="Eliminar">
                    <i class="fas fa-trash-alt"></i>
                </button>
            ` : '';
            const btnPrincipal = esHoyProg
                ? (esSup
                    ? `<button type="button" class="btn btn-primary btn-sm fw-semibold" onclick="iniciarSupervisionProgramada('${idEsc}')">
                            <i class="fas fa-play me-1"></i>Iniciar
                       </button>`
                    : `<button type="button" class="btn btn-success btn-sm fw-semibold" onclick="completarActividadProgramada('${idEsc}')">
                            <i class="fas fa-check me-1"></i>Completar
                       </button>`)
                : `<button type="button" class="btn btn-outline-secondary btn-sm fw-semibold" disabled title="${esFuturaProg ? 'Disponible únicamente el día programado' : 'Solo se pueden completar tareas del día actual'}">
                        <i class="fas fa-lock me-1"></i>Solo el día
                    </button>`;
            accionesHtml = `
                <div class="agenda-actions">
                    ${btnPrincipal}
                    <div class="d-inline-flex align-items-center gap-1">
                        <button type="button" class="btn btn-outline-danger btn-sm fw-semibold" onclick="cancelarProgramacionConfirm('${idEsc}')" title="Cancelar indicando motivo">
                            <i class="fas fa-ban me-1"></i>Cancelar
                        </button>
                        ${adminBtns}
                    </div>
                </div>
            `;
        }

        const supAvatarHtml = esAdmin
            ? ((window.SUPERVISION_AUTH && typeof window.SUPERVISION_AUTH.renderAvatarSupervisorHtml === 'function')
                ? window.SUPERVISION_AUTH.renderAvatarSupervisorHtml(item.colaborador, { size: 'xs' })
                : `<i class="far fa-user me-1"></i>${escapeHtml(item.colaborador)}`)
            : '';

        const actividadEtiqueta = !esSup
            ? `<div class="agenda-act-meta"><i class="fas ${obtenerIconoTipoActividad(item.tipoActividad)}"></i><span>Actividad · No afecta cumplimiento</span></div>`
            : '';

        return `
            <div class="${cardCls}">
                <div class="agenda-item-top">
                    <span class="agenda-time"><i class="far fa-clock me-1"></i>${escapeHtml(rangoHora)}</span>
                    ${renderEstadoHtml(item)}
                </div>
                ${actividadEtiqueta}
                <div class="agenda-title">${escapeHtml(tituloMostrar)}</div>
                <div class="agenda-sub">${escapeHtml(ubicTexto)}</div>
                ${esAdmin ? `<div class="agenda-sub mt-1">${supAvatarHtml}</div>` : ''}
                ${item.notas ? `<div class="agenda-sub"><i class="far fa-sticky-note me-1"></i>${escapeHtml(item.notas)}</div>` : ''}
                ${est === 'Cancelada' && item.motivoCancelacion ? `<div class="agenda-cancel-reason"><strong>Motivo:</strong> ${escapeHtml(item.motivoCancelacion)}</div>` : ''}
                ${accionesHtml}
            </div>
        `;
    }).join('');
}

// =========================================================
// VISTA 2: PLAN SEMANAL (LUNES A DOMINGO)
// =========================================================

function moverSemana(deltaSemanas) {
    lunesSemanaActiva = sumarDiasISO(lunesSemanaActiva, deltaSemanas * 7);
    const dt = parseISO(lunesSemanaActiva);
    if (dt && ((dt.getMonth() + 1) !== mesActivo || dt.getFullYear() !== anioActivo)) {
        mesActivo = dt.getMonth() + 1;
        anioActivo = dt.getFullYear();
        fechaSeleccionada = lunesSemanaActiva;
        document.getElementById('filtroMes').value = String(mesActivo);
        document.getElementById('filtroAnio').value = String(anioActivo);
        cargarAgendaMes();
        return;
    }
    renderizarPlanSemanal();
}

function irASemanaActual() {
    const hoyIso = obtenerFechaHoyISO();
    lunesSemanaActiva = obtenerLunesDeFecha(hoyIso);
    fechaSeleccionada = hoyIso;
    irAHoy();
}

function renderizarPlanSemanal() {
    const cont = document.getElementById('planSemanalGrid');
    if (!cont) return;

    const domingoIso = sumarDiasISO(lunesSemanaActiva, 6);
    const tituloSem = document.getElementById('tituloSemana');
    if (tituloSem) {
        tituloSem.textContent = `Semana del ${formatearFechaCorta(lunesSemanaActiva)} al ${formatearFechaCorta(domingoIso)}`;
    }

    const items = getItemsFiltrados();
    const hoyIso = obtenerFechaHoyISO();
    const esAdmin = sesionActual && sesionActual.role === 'admin';

    let html = '';
    for (let i = 0; i < 7; i++) {
        const diaIso = sumarDiasISO(lunesSemanaActiva, i);
        const fInfo = formatearFechaLarga(diaIso);
        const delDia = items.filter(it => it.fechaProgramada === diaIso);

        const slotsHtml = delDia.length === 0
            ? `<div class="small text-muted">Sin supervisiones agendadas.</div>`
            : delDia.map(item => {
                const idEsc = escapeHtml(item.id);
                const est = resolverEstadoLocal(item);
                const esSup = esSupervisionProyecto(item);
                const tituloSem = obtenerTituloAgendaItem(item);
                const ubicTexto = obtenerSubtituloAgendaItem(item);
                const rango = `${item.horaInicio} – ${item.horaFin}`;
                const baseSlotCls = est === 'Borrador'
                    ? 'week-slot-card is-draft'
                    : (est === 'Cancelada' ? 'week-slot-card is-cancelled' : 'week-slot-card');
                const slotCls = esSup ? baseSlotCls : `${baseSlotCls} is-activity`;

                let slotAcciones = '';
                if (est === 'Borrador') {
                    slotAcciones = `
                        <button type="button" class="btn btn-action btn-edit-prog" onclick="abrirModalProgramacion('${idEsc}')" title="Editar borrador">
                            <i class="fas fa-pen"></i>
                        </button>
                        <button type="button" class="btn btn-action btn-del-prog" onclick="quitarBorradorProgramacion('${idEsc}')" title="Quitar borrador">
                            <i class="fas fa-trash-alt"></i>
                        </button>
                    `;
                } else if (est === 'Realizada') {
                    slotAcciones = `
                        <span class="small text-success fw-semibold"><i class="fas fa-check me-1"></i>Completada</span>
                        ${esAdmin ? `
                            <button type="button" class="btn btn-action btn-del-prog" onclick="eliminarProgramacionConfirm('${idEsc}')" title="Eliminar programación completada">
                                <i class="fas fa-trash-alt"></i>
                            </button>
                        ` : ''}
                    `;
                } else if (est === 'Cancelada') {
                    slotAcciones = esAdmin ? `
                        <button type="button" class="btn btn-action btn-del-prog" onclick="eliminarProgramacionConfirm('${idEsc}')" title="Eliminar">
                            <i class="fas fa-trash-alt"></i>
                        </button>
                    ` : `<span class="small text-muted">—</span>`;
                } else {
                    const esHoyProg = String(item.fechaProgramada || '') === hoyIso;
                    const esFuturaProg = String(item.fechaProgramada || '') > hoyIso;
                    const adminBtns = esAdmin ? `
                        <button type="button" class="btn btn-action btn-edit-prog" onclick="abrirModalProgramacion('${idEsc}')" title="Editar">
                            <i class="fas fa-pen"></i>
                        </button>
                        <button type="button" class="btn btn-action btn-del-prog" onclick="eliminarProgramacionConfirm('${idEsc}')" title="Eliminar">
                            <i class="fas fa-trash-alt"></i>
                        </button>
                    ` : '';
                    const btnPrincipalSem = esHoyProg
                        ? (esSup
                            ? `<button type="button" class="btn btn-primary btn-sm fw-semibold" onclick="iniciarSupervisionProgramada('${idEsc}')">
                                    <i class="fas fa-play me-1"></i>Iniciar
                               </button>`
                            : `<button type="button" class="btn btn-success btn-sm fw-semibold" onclick="completarActividadProgramada('${idEsc}')">
                                    <i class="fas fa-check me-1"></i>Completar
                               </button>`)
                        : `<button type="button" class="btn btn-outline-secondary btn-sm fw-semibold" disabled title="${esFuturaProg ? 'Disponible únicamente el día programado' : 'Solo se pueden completar tareas del día actual'}">
                                <i class="fas fa-lock me-1"></i>Solo el día
                            </button>`;
                    slotAcciones = `
                        ${btnPrincipalSem}
                        <button type="button" class="btn btn-outline-danger btn-sm fw-semibold" onclick="cancelarProgramacionConfirm('${idEsc}')" title="Cancelar">
                            <i class="fas fa-ban"></i>
                        </button>
                        ${adminBtns}
                    `;
                }

                const supSemHtml = esAdmin
                    ? ((window.SUPERVISION_AUTH && typeof window.SUPERVISION_AUTH.renderAvatarSupervisorHtml === 'function')
                        ? window.SUPERVISION_AUTH.renderAvatarSupervisorHtml(item.colaborador, { size: 'xs' })
                        : escapeHtml(item.colaborador))
                    : '';

                const actTagSem = !esSup
                    ? `<div class="agenda-act-meta mb-1"><i class="fas ${obtenerIconoTipoActividad(item.tipoActividad)}"></i><span>Actividad · No afecta cumplimiento</span></div>`
                    : '';

                return `
                    <div class="${slotCls}">
                        <div class="agenda-time">${escapeHtml(rango)}</div>
                        <div>
                            ${actTagSem}
                            <div class="agenda-title">${escapeHtml(tituloSem)} <span class="fw-normal text-muted">· ${escapeHtml(ubicTexto)}</span></div>
                            <div class="agenda-sub">
                                ${esAdmin ? `${supSemHtml}${item.notas ? ' · ' : ''}` : ''}${escapeHtml(item.notas || '')}
                            </div>
                            ${est === 'Cancelada' && item.motivoCancelacion ? `<div class="agenda-cancel-reason mt-1"><strong>Motivo:</strong> ${escapeHtml(item.motivoCancelacion)}</div>` : ''}
                        </div>
                        <div>${renderEstadoHtml(item)}</div>
                        <div class="d-inline-flex align-items-center gap-1">${slotAcciones}</div>
                    </div>
                `;
            }).join('');

        const esPasadoSem = diaIso < hoyIso;
        const activasDia = delDia.filter(d => resolverEstadoLocal(d) !== 'Cancelada').length;
        html += `
            <div class="week-day-row ${diaIso === hoyIso ? 'is-today' : ''}">
                <div class="week-day-head">
                    <div>
                        <span class="week-day-label">${escapeHtml(fInfo.diaSemana)} · ${escapeHtml(formatearFechaCorta(diaIso))}</span>
                        <span class="week-day-count">${activasDia} ${activasDia === 1 ? 'actividad' : 'actividades'}</span>
                    </div>
                    ${esPasadoSem ? '' : `
                        <button type="button" class="btn btn-outline-primary btn-sm fw-semibold" onclick="abrirModalProgramacion('', '${escapeHtml(diaIso)}')">
                            <i class="fas fa-plus me-1"></i>Agregar
                        </button>
                    `}
                </div>
                <div class="week-slots">${slotsHtml}</div>
            </div>
        `;
    }

    cont.innerHTML = html;
}

// =========================================================
// VISTA 3: RESUMEN DEL EQUIPO (SOLO ADMINISTRADOR)
// =========================================================

function renderizarTablaEquipo() {
    const tbody = document.getElementById('equipoCuerpo');
    if (!tbody) return;

    tbody.innerHTML = resumenEquipoMes.map(row => {
        const supEsc = escapeHtml(row.supervisor);
        const pct = Math.min(100, Number(row.cumplimientoPct) || 0);
        const barCls = pct >= 85 ? 'ok' : (pct >= 55 ? 'warn' : 'low');
        const promTexto = row.puntajePromedio !== null && row.puntajePromedio !== undefined
            ? `${row.puntajePromedio}%`
            : '—';
        const halAbiertos = (Number(row.hallazgosAbiertos) || 0) + (Number(row.hallazgosEnProceso) || 0);
        const halCerrados = Number(row.hallazgosCerrados) || 0;

        const supEquipoHtml = (window.SUPERVISION_AUTH && typeof window.SUPERVISION_AUTH.renderAvatarSupervisorHtml === 'function')
            ? window.SUPERVISION_AUTH.renderAvatarSupervisorHtml(row.supervisor, { size: 'sm' })
            : supEsc;

        return `
            <tr>
                <td class="fw-semibold">${supEquipoHtml}</td>
                <td class="text-end num-tabular fw-semibold">${row.programadas || 0}</td>
                <td class="text-end num-tabular">
                    <strong>${row.realizadasProgramadas || 0}</strong>
                    <span class="text-muted small"> / ${row.totalReportesMes || 0} total</span>
                </td>
                <td>
                    <div class="d-flex justify-content-between small num-tabular">
                        <strong>${pct}%</strong>
                        <span class="text-muted">${row.atrasadas || 0} atras.</span>
                    </div>
                    <div class="prog-bar-wrap">
                        <div class="prog-bar-fill ${barCls}" style="width:${pct}%"></div>
                    </div>
                </td>
                <td class="text-end num-tabular fw-semibold">${escapeHtml(promTexto)}</td>
                <td class="small num-tabular">
                    <span class="${halAbiertos > 0 ? 'text-warning fw-semibold' : 'text-muted'}">${halAbiertos} abiertos</span>
                    ·
                    <span class="text-success fw-semibold">${halCerrados} cerrados</span>
                </td>
                <td class="text-center">
                    <button type="button" class="btn btn-outline-primary btn-sm fw-semibold" onclick="verAgendaDeSupervisor('${supEsc}')">
                        Ver agenda
                    </button>
                </td>
            </tr>
        `;
    }).join('');
}

function verAgendaDeSupervisor(nombreSup) {
    const sel = document.getElementById('filtroSupervisor');
    if (sel) sel.value = nombreSup;
    vistaActual = 'calendario';
    sincronizarBotonesVista();
    renderizarTodo();
}

function verTodosEnCalendario() {
    const sel = document.getElementById('filtroSupervisor');
    if (sel) sel.value = '';
    vistaActual = 'calendario';
    sincronizarBotonesVista();
    renderizarTodo();
}

// =========================================================
// VISTA 4: SEGUIMIENTO DE HALLAZGOS (PROPIOS O DEL EQUIPO)
// =========================================================

async function filtrarHallazgosProgEstado(estado) {
    filtroEstadoHalProg = estado;
    document.querySelectorAll('.hal-filter-btn').forEach(btn => {
        btn.classList.toggle('active', btn.getAttribute('data-estado') === estado);
    });
    renderizarHallazgosProg();
    if ((estado === 'Cerrado' || estado === 'TODOS') && !cerradosCargadosProg && sesionActual && sesionActual.role === 'admin') {
        await asegurarHallazgosCerradosProg();
    }
}

function getHallazgosProgFiltrados() {
    const esAdmin = sesionActual && sesionActual.role === 'admin';
    const supFiltro = esAdmin ? (document.getElementById('filtroSupervisor')?.value || '') : '';
    const norm = v => String(v || '').trim().toLowerCase();
    const q = (document.getElementById('buscarHallazgoProg')?.value || '').trim().toLowerCase();

    return hallazgosMes.filter(h => {
        if (supFiltro && norm(h.supervisor) !== norm(supFiltro)) return false;
        if (filtroEstadoHalProg === 'VENCIDOS' && !h.vencido) return false;
        if (filtroEstadoHalProg !== 'TODOS' && filtroEstadoHalProg !== 'VENCIDOS' && h.estado !== filtroEstadoHalProg) return false;
        if (q) {
            const blob = `${h.idHallazgo} ${h.proyecto} ${h.ubicacion} ${h.subUbicacion} ${h.area} ${h.hallazgo} ${h.observacion} ${h.responsable} ${h.supervisor}`.toLowerCase();
            if (!blob.includes(q)) return false;
        }
        return true;
    });
}

function renderizarHallazgosProg() {
    const tbody = document.getElementById('hallazgosProgCuerpo');
    const vacio = document.getElementById('hallazgosProgVacio');
    const subEl = document.getElementById('subtituloHallazgosProg');
    if (!tbody) return;

    const esAdmin = sesionActual && sesionActual.role === 'admin';
    const supFiltro = esAdmin ? (document.getElementById('filtroSupervisor')?.value || '') : '';
    if (subEl) {
        if (esAdmin) {
            subEl.textContent = supFiltro
                ? `Hallazgos registrados por ${supFiltro} en todos los proyectos.`
                : 'Vista consolidada de hallazgos de todos los supervisores.';
        } else {
            subEl.textContent = `Hallazgos registrados por ${sesionActual ? sesionActual.supervisor : 'tu perfil'} en todos los proyectos.`;
        }
    }

    const lista = getHallazgosProgFiltrados();
    if (lista.length === 0) {
        tbody.innerHTML = '';
        if (vacio) vacio.style.display = 'block';
        return;
    }
    if (vacio) vacio.style.display = 'none';

    tbody.innerHTML = lista.map(h => {
        const idEsc = escapeHtml(h.idHallazgo || h.id || '');
        const prioCls = h.prioridad === 'Crítica' ? 'hal-prio-critica' : (h.prioridad === 'Baja' ? 'hal-prio-baja' : 'hal-prio-media');
        const estCls = h.estado === 'Cerrado' ? 'hal-est-cerrado' : (h.estado === 'En Proceso' ? 'hal-est-proceso' : 'hal-est-abierto');
        const btnAntes = h.fotoAntesUrl
            ? `<button type="button" class="btn btn-action hal-foto-btn hal-foto-antes" onclick="verFotosHallazgoProg('${idEsc}', 'antes')" title="Ver foto Antes"><i class="fas fa-camera"></i></button>`
            : '';
        const btnDespues = h.fotoDespuesUrl
            ? `<button type="button" class="btn btn-action hal-foto-btn hal-foto-despues" onclick="verFotosHallazgoProg('${idEsc}', 'despues')" title="Ver foto Después"><i class="fas fa-check-circle"></i></button>`
            : '';
        const fotosHtml = (btnAntes || btnDespues)
            ? `<div class="d-inline-flex gap-1">${btnAntes}${btnDespues}</div>`
            : '<span class="text-muted small">—</span>';

        return `
            <tr>
                <td>
                    <div class="hal-ticket-code">${idEsc}</div>
                    <div class="small text-muted num-tabular">${escapeHtml(h.fechaCreacion || '')}</div>
                </td>
                <td>
                    <div class="fw-semibold">${escapeHtml(h.proyecto || '')}</div>
                    <div class="small text-muted">${escapeHtml(h.ubicacion || 'General')}${h.subUbicacion ? ' · ' + escapeHtml(h.subUbicacion) : ''}</div>
                    ${esAdmin && h.supervisor ? `<div class="small text-muted mt-1">${(window.SUPERVISION_AUTH && typeof window.SUPERVISION_AUTH.renderAvatarSupervisorHtml === 'function') ? window.SUPERVISION_AUTH.renderAvatarSupervisorHtml(h.supervisor, { size: 'xs' }) : `<i class="far fa-user me-1"></i>${escapeHtml(h.supervisor)}`}</div>` : ''}
                </td>
                <td>
                    <div class="fw-semibold">${escapeHtml(h.hallazgo || '')}</div>
                    ${h.area ? `<div class="small text-muted">Área: ${escapeHtml(h.area)}</div>` : ''}
                    ${h.observacion ? `<div class="small text-muted">${escapeHtml(h.observacion)}</div>` : ''}
                    ${h.accionCorrectiva ? `<div class="small text-success mt-1"><i class="fas fa-check me-1"></i>${escapeHtml(h.accionCorrectiva)}</div>` : ''}
                </td>
                <td><span class="hal-prio ${prioCls}">${escapeHtml(h.prioridad || 'Media')}</span></td>
                <td>
                    <div class="small fw-semibold num-tabular">${escapeHtml(h.fechaLimite || 'Sin fecha')}</div>
                    ${h.vencido ? '<div class="hal-vencido-tag"><i class="fas fa-clock me-1"></i>Vencido</div>' : ''}
                </td>
                <td>
                    <span class="hal-estado ${estCls}"><span class="hal-dot"></span>${escapeHtml(h.estado || 'Abierto')}</span>
                    ${h.estado === 'Cerrado' && h.horasResolucion !== null && h.horasResolucion !== undefined ? `<div class="small text-muted num-tabular mt-1">${h.horasResolucion} h</div>` : ''}
                </td>
                <td class="text-center">${fotosHtml}</td>
            </tr>
        `;
    }).join('');
}

function verFotosHallazgoProg(idHallazgo, cual = 'antes') {
    const h = hallazgosMes.find(x => (x.idHallazgo || x.id) === idHallazgo);
    if (!h) return;
    const lista = [];
    const titulos = [];
    let idxInicial = 0;

    if (h.fotoAntesUrl) {
        lista.push(h.fotoAntesUrl);
        titulos.push(`Evidencia ANTES — ${h.idHallazgo || h.id}`);
    }
    if (h.fotoDespuesUrl) {
        if (cual === 'despues') idxInicial = lista.length;
        lista.push(h.fotoDespuesUrl);
        titulos.push(`Evidencia DESPUÉS — ${h.idHallazgo || h.id}`);
    }
    if (!lista.length) return;

    if (window.PibrisaUI && typeof window.PibrisaUI.openPhotoViewer === 'function') {
        window.PibrisaUI.openPhotoViewer(lista, idxInicial, titulos[idxInicial] || `Evidencia — ${idHallazgo}`, {
            icon: 'fas fa-images',
            titles: titulos
        });
    }
}

// =========================================================
// MODAL CREAR / EDITAR + VALIDACIÓN DE CHOQUES EN VIVO
// =========================================================

function detectarChoqueHorarioLocal() {
    const idEdit = document.getElementById('mpId').value.trim();
    const fecha = document.getElementById('mpFechaProgramada').value.trim();
    const horaInicio = document.getElementById('mpHoraInicio').value.trim();
    const horaFin = document.getElementById('mpHoraFin').value.trim();
    const esAdmin = sesionActual && sesionActual.role === 'admin';
    const colaborador = esAdmin
        ? document.getElementById('mpColaborador').value.trim()
        : (sesionActual ? sesionActual.supervisor : '');
    const alerta = document.getElementById('mpAlertaChoque');
    const txt = document.getElementById('mpAlertaChoqueTexto');
    const btnGuardar = document.getElementById('btnGuardarProg');

    if (!alerta || !txt) return null;

    const hoyIso = obtenerFechaHoyISO();
    const horaAhora = obtenerHoraActualHHMM();
    const ahoraMin = parseMinutosHora(horaAhora);
    const iniMin = parseMinutosHora(horaInicio);
    const finMin = parseMinutosHora(horaFin);

    if (fecha && fecha < hoyIso) {
        txt.textContent = 'No se pueden programar supervisiones en días pasados.';
        alerta.style.display = 'flex';
        if (btnGuardar) btnGuardar.disabled = true;
        return txt.textContent;
    }

    if (fecha && fecha === hoyIso && iniMin >= 0 && ahoraMin >= 0 && iniMin < ahoraMin) {
        txt.textContent = `No se pueden programar supervisiones en horas pasadas (hora actual: ${formatearHora12(horaAhora)}).`;
        alerta.style.display = 'flex';
        if (btnGuardar) btnGuardar.disabled = true;
        return txt.textContent;
    }

    if (iniMin >= 0 && finMin >= 0 && finMin <= iniMin) {
        txt.textContent = 'La hora de fin debe ser mayor que la hora de inicio.';
        alerta.style.display = 'flex';
        if (btnGuardar) btnGuardar.disabled = true;
        return txt.textContent;
    }

    if (fecha && colaborador && iniMin >= 0 && finMin > iniMin) {
        const universo = [...programacionMes, ...borradoresAgenda];
        const choque = universo.find(it => {
            if (idEdit && it.id === idEdit) return false;
            if (it.cancelada || it.estado === 'Cancelada') return false;
            if (it.fechaProgramada !== fecha) return false;
            if (String(it.colaborador || '').toLowerCase() !== colaborador.toLowerCase()) return false;
            const rIni = parseMinutosHora(it.horaInicio);
            const rFin = parseMinutosHora(it.horaFin);
            if (rIni < 0 || rFin < 0) return false;
            return iniMin < rFin && rIni < finMin;
        });

        if (choque) {
            const etiquetaOrigen = choque.esBorrador ? ' (en borrador pendiente de envío)' : '';
            txt.textContent = `Choque de horario: ${colaborador} ya tiene programado ${obtenerTituloAgendaItem(choque)} de ${choque.horaInicio} a ${choque.horaFin} ese día${etiquetaOrigen}.`;
            alerta.style.display = 'flex';
            if (btnGuardar) btnGuardar.disabled = true;
            return txt.textContent;
        }
    }

    alerta.style.display = 'none';
    if (btnGuardar) btnGuardar.disabled = false;
    return null;
}

function sugerirHoraLibreParaFecha(fecha, colaborador) {
    const hoyIso = obtenerFechaHoyISO();
    let baseMin = 8 * 60;
    if (fecha === hoyIso) {
        const ahoraMin = parseMinutosHora(obtenerHoraActualHHMM());
        if (ahoraMin >= 0) {
            const siguienteBloque = Math.ceil((ahoraMin + 1) / 15) * 15;
            baseMin = Math.max(baseMin, Math.min(22 * 60 + 45, siguienteBloque));
        }
    }

    const delDia = [...programacionMes, ...borradoresAgenda].filter(it =>
        !it.cancelada && it.estado !== 'Cancelada' &&
        it.fechaProgramada === fecha &&
        String(it.colaborador || '').toLowerCase() === String(colaborador || '').toLowerCase()
    ).sort((a, b) => String(a.horaInicio).localeCompare(String(b.horaInicio)));

    if (delDia.length === 0) {
        const iniStr = minutosAHHMM(baseMin);
        return { inicio: iniStr, fin: sumarMinutosHHMM(iniStr, 60) };
    }
    const ultima = delDia[delDia.length - 1];
    const ultimaFinMin = parseMinutosHora(ultima.horaFin);
    const iniMin = ultimaFinMin >= 0 && ultimaFinMin < (23 * 60)
        ? Math.max(baseMin, ultimaFinMin)
        : baseMin;
    const iniStr = minutosAHHMM(iniMin);
    return { inicio: iniStr, fin: sumarMinutosHHMM(iniStr, 60) };
}

function actualizarRestriccionesFechaHoraModal() {
    const hoyIso = obtenerFechaHoyISO();
    const inpFecha = document.getElementById('mpFechaProgramada');
    const inpHoraIni = document.getElementById('mpHoraInicio');
    if (inpFecha) inpFecha.min = hoyIso;
    if (inpHoraIni) {
        inpHoraIni.min = (inpFecha && inpFecha.value === hoyIso) ? obtenerHoraActualHHMM() : '';
    }
}

function sincronizarCamposTipoActividadModal() {
    const selTipo = document.getElementById('mpTipoActividad');
    const colDet = document.getElementById('mpColActividadDetalle');
    const inpDet = document.getElementById('mpActividadDetalle');
    const notaNoCumpl = document.getElementById('mpNotaNoCumplimiento');
    const selProy = document.getElementById('mpProyecto');
    const lblProy = document.getElementById('mpLabelProyecto');
    const tipo = selTipo ? selTipo.value : 'Supervisión';
    const esSup = !tipo || tipo === 'Supervisión';
    const esOtra = tipo === 'Otra Actividad';

    if (colDet) colDet.style.display = esOtra ? 'block' : 'none';
    if (inpDet) {
        inpDet.required = esOtra;
        if (!esOtra) inpDet.value = '';
    }
    if (notaNoCumpl) notaNoCumpl.style.display = esSup ? 'none' : 'block';
    if (selProy) {
        selProy.required = esSup;
        if (selProy.options.length > 0) {
            selProy.options[0].textContent = esSup
                ? 'Seleccionar Proyecto...'
                : 'Sin proyecto específico (Actividad general)';
        }
    }
    if (lblProy) {
        lblProy.textContent = esSup ? 'Proyecto' : 'Proyecto (Opcional)';
    }
}

function abrirModalProgramacion(id = '', fechaDefault = '') {
    if (!sesionActual) return;
    const esAdmin = sesionActual.role === 'admin';
    const borradorItem = id ? borradoresAgenda.find(p => p.id === id) : null;
    const guardadoItem = (id && !borradorItem) ? programacionMes.find(p => p.id === id) : null;
    const item = borradorItem || guardadoItem || null;

    if (guardadoItem) {
        const estGuardado = resolverEstadoLocal(guardadoItem);
        if (estGuardado === 'Realizada' || estGuardado === 'Cancelada') {
            Swal.fire('No editable', 'No se puede editar una actividad que ya fue realizada o cancelada.', 'info');
            return;
        }
        if (!esAdmin) {
            Swal.fire('Solo administrador', 'Una vez enviada la programación, solo el administrador puede editarla. Puedes cancelarla indicando el motivo.', 'info');
            return;
        }
    }

    const titulo = document.getElementById('mpTitulo');
    const btnGuardar = document.getElementById('btnGuardarProg');
    const hoyIso = obtenerFechaHoyISO();

    if (!item && fechaDefault && fechaDefault < hoyIso) {
        Swal.fire('Fecha no disponible', 'No se pueden programar actividades en días pasados.', 'warning');
        return;
    }

    let fechaIni = item ? item.fechaProgramada : (fechaDefault || fechaSeleccionada || hoyIso);
    if (!item && fechaIni < hoyIso) {
        fechaIni = hoyIso;
    }

    const colDefault = item
        ? item.colaborador
        : (esAdmin ? (document.getElementById('filtroSupervisor').value || '') : sesionActual.supervisor);

    const horasSug = item
        ? { inicio: item.horaInicio || '08:00', fin: item.horaFin || '09:00' }
        : sugerirHoraLibreParaFecha(fechaIni, colDefault);

    document.getElementById('mpId').value = item ? item.id : '';
    document.getElementById('mpFechaProgramada').value = fechaIni;
    document.getElementById('mpHoraInicio').value = horasSug.inicio;
    document.getElementById('mpHoraFin').value = horasSug.fin;
    actualizarRestriccionesFechaHoraModal();

    const selTipo = document.getElementById('mpTipoActividad');
    const inpDet = document.getElementById('mpActividadDetalle');
    const tipoDefault = (item && item.tipoActividad) ? item.tipoActividad : 'Supervisión';
    if (selTipo) selTipo.value = tipoDefault;
    sincronizarCamposTipoActividadModal();
    if (inpDet && tipoDefault === 'Otra Actividad') {
        inpDet.value = item.actividadDetalle || '';
    }

    const selCol = document.getElementById('mpColaborador');
    const colCol = document.getElementById('mpColColaborador');
    const colProy = document.getElementById('mpColProyecto');
    if (selCol) {
        if (colDefault && !Array.from(selCol.options).some(o => o.value === colDefault)) {
            const opt = document.createElement('option');
            opt.value = colDefault;
            opt.textContent = colDefault;
            selCol.appendChild(opt);
        }
        selCol.value = colDefault;
        selCol.disabled = !esAdmin;
        selCol.required = esAdmin;
    }
    if (colCol) colCol.style.display = esAdmin ? 'block' : 'none';
    if (colProy) colProy.className = esAdmin ? 'col-md-6' : 'col-12';

    const proyDefault = item ? (item.proyecto || '') : '';
    document.getElementById('mpProyecto').value = proyDefault;
    actualizarUbicacionesModal(item ? (item.ubicacion || '') : '');
    actualizarSubUbicacionesModal(item ? (item.subUbicacion || '') : '');
    document.getElementById('mpNotas').value = item ? (item.notas || '') : '';

    if (borradorItem) {
        titulo.innerHTML = '<i class="fas fa-edit me-2 text-primary"></i>Editar Borrador de Agenda';
        if (btnGuardar) btnGuardar.innerHTML = '<i class="fas fa-check me-1"></i>Actualizar borrador';
    } else if (guardadoItem) {
        titulo.innerHTML = '<i class="fas fa-edit me-2 text-primary"></i>Editar Actividad Programada';
        if (btnGuardar) btnGuardar.innerHTML = '<i class="fas fa-save me-1"></i>Guardar cambios';
    } else {
        titulo.innerHTML = '<i class="fas fa-calendar-plus me-2 text-primary"></i>Programar en Agenda';
        if (btnGuardar) btnGuardar.innerHTML = '<i class="fas fa-plus me-1"></i>Agregar a la agenda';
    }

    detectarChoqueHorarioLocal();
    modalProgramacion.show();
}

async function guardarProgramacion(ev) {
    ev.preventDefault();
    const errorChoque = detectarChoqueHorarioLocal();
    if (errorChoque) {
        Swal.fire('Conflicto de horario', errorChoque, 'warning');
        return;
    }

    const id = document.getElementById('mpId').value.trim();
    const tipoActividad = (document.getElementById('mpTipoActividad')?.value || 'Supervisión').trim();
    const esSup = tipoActividad === 'Supervisión';
    const actividadDetalle = tipoActividad === 'Otra Actividad'
        ? (document.getElementById('mpActividadDetalle')?.value || '').trim()
        : '';
    const fechaProgramada = document.getElementById('mpFechaProgramada').value.trim();
    const horaInicio = document.getElementById('mpHoraInicio').value.trim();
    const horaFin = document.getElementById('mpHoraFin').value.trim();
    const colaborador = sesionActual.role === 'admin'
        ? document.getElementById('mpColaborador').value.trim()
        : sesionActual.supervisor;
    const proyecto = document.getElementById('mpProyecto').value.trim();
    const selUbi = document.getElementById('mpUbicacion');
    const selSub = document.getElementById('mpSubUbicacion');
    const ubicacion = (!selUbi.disabled && selUbi.value) ? selUbi.value.trim() : '';
    const subUbicacion = (!selSub.disabled && selSub.value) ? selSub.value.trim() : '';
    const notas = document.getElementById('mpNotas').value.trim();

    if (!fechaProgramada || !horaInicio || !horaFin || !colaborador) {
        Swal.fire('Campos incompletos', 'Completa Fecha, Hora de inicio, Hora de fin y Colaborador.', 'warning');
        return;
    }
    if (tipoActividad === 'Otra Actividad' && actividadDetalle.length < 2) {
        Swal.fire('Detalle requerido', 'Especifica cuál es la actividad a programar.', 'warning');
        document.getElementById('mpActividadDetalle')?.focus();
        return;
    }
    if (esSup && !proyecto) {
        Swal.fire('Proyecto requerido', 'Selecciona el proyecto para la supervisión.', 'warning');
        return;
    }
    if (esSup && !selUbi.disabled && !ubicacion) {
        Swal.fire('Ubicación requerida', 'Selecciona la ubicación correspondiente al proyecto.', 'warning');
        return;
    }
    if (esSup && !selSub.disabled && !subUbicacion) {
        Swal.fire('Sub Ubicación requerida', 'Selecciona la sub ubicación correspondiente.', 'warning');
        return;
    }

    const esNuevoOBorrador = !id || id.startsWith('DRAFT-');

    if (esNuevoOBorrador) {
        const draftObj = {
            id: id || ('DRAFT-' + Date.now() + '-' + Math.floor(Math.random() * 900 + 100)),
            esBorrador: true,
            tipoActividad,
            actividadDetalle,
            fechaProgramada,
            horaInicio,
            horaFin,
            colaborador,
            proyecto,
            ubicacion,
            subUbicacion,
            notas,
            realizada: false,
            cancelada: false,
            estado: 'Borrador'
        };

        const idxDraft = borradoresAgenda.findIndex(b => b.id === draftObj.id);
        if (idxDraft >= 0) borradoresAgenda[idxDraft] = draftObj;
        else borradoresAgenda.push(draftObj);
        guardarBorradoresEnStorage();

        modalProgramacion.hide();
        fechaSeleccionada = fechaProgramada;
        lunesSemanaActiva = obtenerLunesDeFecha(fechaProgramada);

        const mFecha = fechaProgramada.match(/^(\d{4})-(\d{2})-(\d{2})$/);
        const nuevoMes = mFecha ? parseInt(mFecha[2], 10) : mesActivo;
        const nuevoAnio = mFecha ? parseInt(mFecha[1], 10) : anioActivo;
        if (nuevoMes !== mesActivo || nuevoAnio !== anioActivo) {
            mesActivo = nuevoMes;
            anioActivo = nuevoAnio;
            document.getElementById('filtroMes').value = String(mesActivo);
            document.getElementById('filtroAnio').value = String(anioActivo);
            cargarAgendaMes();
        } else {
            renderizarTodo();
        }

        Swal.fire({
            icon: 'success',
            title: idxDraft >= 0 ? 'Borrador actualizado' : 'Agregada a tu agenda pendiente',
            text: 'Presiona "Enviar agenda" cuando termines de programar tus visitas.',
            toast: true, position: 'top-end', showConfirmButton: false, timer: 2400
        });
        return;
    }

    // Edición directa de una programación ya guardada (solo administrador)
    if (sesionActual.role !== 'admin') {
        Swal.fire('Solo administrador', 'Solo el administrador puede editar supervisiones ya enviadas.', 'warning');
        return;
    }

    const btnGuardar = document.getElementById('btnGuardarProg');
    const btnOrigHtml = btnGuardar ? btnGuardar.innerHTML : '';
    if (btnGuardar) {
        btnGuardar.disabled = true;
        btnGuardar.innerHTML = '<i class="fas fa-spinner fa-spin me-1"></i>Guardando...';
    }

    try {
        await window.SUPERVISION_FB.editarProgramacionAdmin(id, {
            tipoActividad,
            actividadDetalle,
            fechaProgramada,
            horaInicio,
            horaFin,
            supervisor: colaborador,
            colaborador,
            proyecto,
            ubicacion,
            subUbicacion,
            notas
        });

        modalProgramacion.hide();
        fechaSeleccionada = fechaProgramada;
        lunesSemanaActiva = obtenerLunesDeFecha(fechaProgramada);

        const mFecha = fechaProgramada.match(/^(\d{4})-(\d{2})-(\d{2})$/);
        const nuevoMes = mFecha ? parseInt(mFecha[2], 10) : mesActivo;
        const nuevoAnio = mFecha ? parseInt(mFecha[1], 10) : anioActivo;
        if (nuevoMes !== mesActivo || nuevoAnio !== anioActivo) {
            mesActivo = nuevoMes;
            anioActivo = nuevoAnio;
            document.getElementById('filtroMes').value = String(mesActivo);
            document.getElementById('filtroAnio').value = String(anioActivo);
        }
        await cargarAgendaMes({ forzarRefresco: false, silencioso: true, recargarCache: true });

        Swal.fire({
            icon: 'success',
            title: 'Programación actualizada',
            toast: true, position: 'top-end', showConfirmButton: false, timer: 1800
        });
    } catch (e) {
        console.error(e);
        Swal.fire('Error', e.message || 'No se pudo actualizar la programación.', 'error');
    } finally {
        if (btnGuardar) {
            btnGuardar.disabled = false;
            btnGuardar.innerHTML = btnOrigHtml;
        }
    }
}

function quitarBorradorProgramacion(id) {
    borradoresAgenda = borradoresAgenda.filter(b => b.id !== id);
    guardarBorradoresEnStorage();
    renderizarTodo();
}

async function descartarBorradoresAgenda() {
    if (borradoresAgenda.length === 0) return;
    const res = await Swal.fire({
        title: '¿Descartar agenda sin enviar?',
        text: `Se eliminarán ${borradoresAgenda.length} supervisión(es) pendiente(s) de envío.`,
        icon: 'warning',
        showCancelButton: true,
        confirmButtonText: 'Sí, descartar',
        cancelButtonText: 'Mantener',
        confirmButtonColor: '#dc2626'
    });
    if (!res.isConfirmed) return;
    borradoresAgenda = [];
    guardarBorradoresEnStorage();
    renderizarTodo();
}

async function enviarBorradoresAgenda() {
    if (!sesionActual || borradoresAgenda.length === 0) return;

    const btn = document.getElementById('btnEnviarAgendaLote');
    const origHtml = btn ? btn.innerHTML : '';
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin me-1"></i>Enviando...';
    }
    showLoading(`Enviando ${borradoresAgenda.length} supervisión(es)...`);

    try {
        const res = await window.SUPERVISION_FB.guardarProgramacionesLote(
            borradoresAgenda.map(b => ({
                tipoActividad: b.tipoActividad || 'Supervisión',
                actividadDetalle: b.actividadDetalle || '',
                fechaProgramada: b.fechaProgramada,
                horaInicio: b.horaInicio,
                horaFin: b.horaFin,
                supervisor: b.colaborador,
                colaborador: b.colaborador,
                proyecto: b.proyecto || '',
                ubicacion: b.ubicacion || '',
                subUbicacion: b.subUbicacion || '',
                notas: b.notas || ''
            })),
            sesionActual
        );

        hideLoading();
        const cantidad = (res && res.cantidad) || borradoresAgenda.length;
        borradoresAgenda = [];
        guardarBorradoresEnStorage();
        await cargarAgendaMes({ forzarRefresco: false, silencioso: true, recargarCache: true });

        Swal.fire({
            icon: 'success',
            title: 'Agenda enviada',
            text: `Se registraron ${cantidad} supervisión(es) en tu programación.`,
            timer: 2000,
            showConfirmButton: false
        });
    } catch (e) {
        hideLoading();
        console.error(e);
        Swal.fire('Error', e.message || 'No se pudo enviar la agenda.', 'error');
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = origHtml;
        }
    }
}

async function cancelarProgramacionConfirm(id) {
    const item = programacionMes.find(p => p.id === id);
    if (!item || !sesionActual) return;
    const est = resolverEstadoLocal(item);
    if (est === 'Realizada' || est === 'Cancelada') return;

    const { value: motivo, isConfirmed } = await Swal.fire({
        title: esSupervisionProyecto(item) ? 'Cancelar supervisión programada' : 'Cancelar actividad programada',
        html: `
            <div class="text-start small text-muted mb-2">
                <strong>${escapeHtml(formatearFechaCorta(item.fechaProgramada))}</strong> (${escapeHtml(item.horaInicio)}–${escapeHtml(item.horaFin)}) · ${escapeHtml(obtenerTituloAgendaItem(item))}
            </div>
        `,
        input: 'textarea',
        inputLabel: 'Motivo de la cancelación (obligatorio)',
        inputPlaceholder: 'Ej. Programación por equivocación, reprogramación solicitada...',
        inputAttributes: { maxlength: 300, rows: 3 },
        showCancelButton: true,
        confirmButtonText: 'Confirmar cancelación',
        cancelButtonText: 'Volver',
        confirmButtonColor: '#dc2626',
        inputValidator: (val) => {
            const limpio = String(val || '').trim();
            if (limpio.length < 3) return 'Debes explicar brevemente el motivo de la cancelación.';
            return null;
        }
    });
    if (!isConfirmed || !motivo) return;

    marcarRefrescoAgenda(true);
    try {
        await window.SUPERVISION_FB.cancelarProgramacion(id, String(motivo).trim(), sesionActual);
        await cargarAgendaMes({ forzarRefresco: false, silencioso: true, recargarCache: true });

        Swal.fire({
            icon: 'success',
            title: esSupervisionProyecto(item) ? 'Supervisión cancelada' : 'Actividad cancelada',
            toast: true, position: 'top-end', showConfirmButton: false, timer: 1800
        });
    } catch (e) {
        marcarRefrescoAgenda(false);
        Swal.fire('Error', e.message || 'No se pudo cancelar la actividad.', 'error');
    }
}

async function eliminarProgramacionConfirm(id) {
    if (!sesionActual || sesionActual.role !== 'admin') {
        Swal.fire('Solo administrador', 'Solo el administrador puede eliminar una programación. Puedes cancelarla indicando el motivo.', 'warning');
        return;
    }
    const item = programacionMes.find(p => p.id === id);
    if (!item) return;
    const est = resolverEstadoLocal(item);
    const notaExtra = est === 'Realizada'
        ? (esSupervisionProyecto(item)
            ? '\n\nEsta tarea ya fue completada. Al eliminarla solo se quita de la programación (el reporte enviado se conserva).'
            : '\n\nEsta actividad ya fue completada y se eliminará de la agenda.')
        : '';

    const res = await Swal.fire({
        title: est === 'Realizada' ? '¿Eliminar tarea completada?' : '¿Eliminar actividad programada?',
        text: `${formatearFechaCorta(item.fechaProgramada)} (${item.horaInicio}–${item.horaFin}) · ${obtenerTituloAgendaItem(item)}${notaExtra}`,
        icon: 'warning',
        showCancelButton: true,
        confirmButtonText: 'Sí, eliminar',
        cancelButtonText: 'Cancelar',
        confirmButtonColor: '#dc2626'
    });
    if (!res.isConfirmed) return;

    marcarRefrescoAgenda(true);
    try {
        await window.SUPERVISION_FB.eliminarProgramacionAdmin(id);
        await cargarAgendaMes({ forzarRefresco: false, silencioso: true, recargarCache: true });

        Swal.fire({
            icon: 'success',
            title: 'Programación eliminada',
            toast: true, position: 'top-end', showConfirmButton: false, timer: 1600
        });
    } catch (e) {
        marcarRefrescoAgenda(false);
        Swal.fire('Error', e.message || 'No se pudo eliminar la programación.', 'error');
    }
}

function iniciarSupervisionProgramada(id) {
    const item = programacionMes.find(p => p.id === id);
    if (!item) return;
    const est = resolverEstadoLocal(item);
    if (est === 'Realizada' || est === 'Cancelada' || item.esBorrador) return;

    const hoyIso = obtenerFechaHoyISO();
    const fechaProg = String(item.fechaProgramada || '');
    if (fechaProg !== hoyIso) {
        const esFutura = fechaProg > hoyIso;
        Swal.fire({
            icon: 'info',
            title: 'Solo tareas del día',
            text: esFutura
                ? `Esta supervisión está programada para el ${formatearFechaCorta(fechaProg)}. Solo puedes completarla el día programado.`
                : `Esta supervisión correspondía al ${formatearFechaCorta(fechaProg)}. Solo se pueden iniciar tareas programadas para hoy.`
        });
        return;
    }

    const params = new URLSearchParams();
    params.set('programacionId', item.id);
    if (item.proyecto) params.set('proyecto', item.proyecto);
    if (item.ubicacion) params.set('ubicacion', item.ubicacion);
    if (item.subUbicacion) params.set('subUbicacion', item.subUbicacion);
    if (item.colaborador) params.set('supervisor', item.colaborador);

    window.location.href = `Reporte de Supervisión.html?${params.toString()}`;
}

async function completarActividadProgramada(id) {
    const item = programacionMes.find(p => p.id === id);
    if (!item || !sesionActual) return;
    const est = resolverEstadoLocal(item);
    if (est === 'Realizada' || est === 'Cancelada' || item.esBorrador) return;

    const hoyIso = obtenerFechaHoyISO();
    const fechaProg = String(item.fechaProgramada || '');
    if (fechaProg !== hoyIso) {
        const esFutura = fechaProg > hoyIso;
        Swal.fire({
            icon: 'info',
            title: 'Solo tareas del día',
            text: esFutura
                ? `Esta actividad está programada para el ${formatearFechaCorta(fechaProg)}. Solo puedes completarla el día programado.`
                : `Esta actividad correspondía al ${formatearFechaCorta(fechaProg)}. Solo se pueden completar tareas programadas para hoy.`
        });
        return;
    }

    const res = await Swal.fire({
        title: '¿Marcar actividad como realizada?',
        text: `${obtenerTituloAgendaItem(item)} (${formatearHora12(item.horaInicio)} – ${formatearHora12(item.horaFin)})`,
        icon: 'question',
        showCancelButton: true,
        confirmButtonText: 'Sí, completar',
        cancelButtonText: 'Cancelar',
        confirmButtonColor: '#16a34a'
    });
    if (!res.isConfirmed) return;

    marcarRefrescoAgenda(true);
    try {
        await window.SUPERVISION_FB.marcarProgramacionRealizada(id, item.colaborador || sesionActual.supervisor || '');
        await cargarAgendaMes({ forzarRefresco: false, silencioso: true, recargarCache: true });
        Swal.fire({
            icon: 'success',
            title: 'Actividad completada',
            toast: true, position: 'top-end', showConfirmButton: false, timer: 1800
        });
    } catch (e) {
        marcarRefrescoAgenda(false);
        Swal.fire('Error', e.message || 'No se pudo completar la actividad.', 'error');
    }
}

// =========================================================
// ARRANQUE
// =========================================================

window.addEventListener('DOMContentLoaded', async () => {
    modalProgramacion = new bootstrap.Modal(document.getElementById('modalProgramacion'));
    inicializarCatalogosYFiltros();

    document.getElementById('filtroSupervisor')?.addEventListener('change', renderizarTodo);
    document.getElementById('buscarHallazgoProg')?.addEventListener('input', renderizarHallazgosProg);
    document.getElementById('filtroMes')?.addEventListener('change', () => cargarAgendaMes());
    document.getElementById('filtroAnio')?.addEventListener('change', () => cargarAgendaMes());

    document.getElementById('mpTipoActividad')?.addEventListener('change', sincronizarCamposTipoActividadModal);
    document.getElementById('mpProyecto')?.addEventListener('change', () => {
        actualizarUbicacionesModal('');
        actualizarSubUbicacionesModal('');
    });
    document.getElementById('mpUbicacion')?.addEventListener('change', () => {
        actualizarSubUbicacionesModal('');
    });

    document.getElementById('mpHoraInicio')?.addEventListener('change', function () {
        const iniMin = parseMinutosHora(this.value);
        const finInput = document.getElementById('mpHoraFin');
        if (iniMin >= 0 && finInput) {
            const finMin = parseMinutosHora(finInput.value);
            if (finMin <= iniMin) {
                finInput.value = sumarMinutosHHMM(this.value, 60);
            }
        }
        detectarChoqueHorarioLocal();
    });
    document.getElementById('mpHoraFin')?.addEventListener('change', detectarChoqueHorarioLocal);
    document.getElementById('mpFechaProgramada')?.addEventListener('change', () => {
        actualizarRestriccionesFechaHoraModal();
        detectarChoqueHorarioLocal();
    });
    document.getElementById('mpColaborador')?.addEventListener('change', detectarChoqueHorarioLocal);

    sesionActual = window.SUPERVISION_AUTH ? window.SUPERVISION_AUTH.getSession() : null;

    if (sesionActual) {
        // Pintado inmediato desde sesión local + caché en 0ms sin bloquear esperando Firebase Auth
        activarWorkspaceConSesion();
        if (window.SUPERVISION_AUTH && typeof window.SUPERVISION_AUTH.ensureFirebaseSession === 'function') {
            window.SUPERVISION_AUTH.ensureFirebaseSession().then((fbSes) => {
                if (!fbSes) {
                    sesionActual = null;
                    mostrarVistaLogin();
                    return;
                }
                const cambio = !sesionActual || sesionActual.uid !== fbSes.uid || sesionActual.role !== fbSes.role;
                sesionActual = fbSes;
                if (cambio) activarWorkspaceConSesion();
                if (fbSes.role === 'admin' && typeof window.SUPERVISION_AUTH.sincronizarFotosSupervisoresAdmin === 'function') {
                    window.SUPERVISION_AUTH.sincronizarFotosSupervisoresAdmin().then(() => renderizarTodo()).catch(() => {});
                }
                if (typeof window.SUPERVISION_AUTH.cargarSupervisoresActivosAPI === 'function') {
                    window.SUPERVISION_AUTH.cargarSupervisoresActivosAPI(false).then(activos => {
                        refrescarSelectsSupervisores(activos);
                        reconstruirVistaDesdeSnapshots();
                    }).catch(() => {});
                }
            }).catch(() => {});
        }
    } else {
        mostrarVistaLogin();
        if (window.SUPERVISION_AUTH && typeof window.SUPERVISION_AUTH.ensureFirebaseSession === 'function') {
            const fbSes = await window.SUPERVISION_AUTH.ensureFirebaseSession();
            if (fbSes) {
                sesionActual = fbSes;
                await activarWorkspaceConSesion();
                if (fbSes.role === 'admin' && typeof window.SUPERVISION_AUTH.sincronizarFotosSupervisoresAdmin === 'function') {
                    window.SUPERVISION_AUTH.sincronizarFotosSupervisoresAdmin().then(() => renderizarTodo()).catch(() => {});
                }
                if (typeof window.SUPERVISION_AUTH.cargarSupervisoresActivosAPI === 'function') {
                    window.SUPERVISION_AUTH.cargarSupervisoresActivosAPI(false).then(activos => {
                        refrescarSelectsSupervisores(activos);
                        reconstruirVistaDesdeSnapshots();
                    }).catch(() => {});
                }
            }
        }
    }

    window.addEventListener('pibrisa:fotos-supervisores-actualizadas', () => {
        if (sesionActual && sesionActual.role === 'admin') renderizarTodo();
    });
});
