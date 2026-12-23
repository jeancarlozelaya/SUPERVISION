// =========================================================================
// EDITOR DE CONFIGURACIÓN — MÓDULO DE SUPERVISIÓN (SOLO ADMINISTRADOR)
// Sincronizado en tiempo real con Firebase Firestore (sup_editor/catalogos)
// Compatible 100% con el esquema de supervision-catalogos.js y reporte-supervision.js
// =========================================================================

(function () {
    'use strict';

    const AUTOSAVE_KEY = 'pibrisa_sup_editor_autosave_v1';
    const CHECKPOINTS_KEY = 'pibrisa_sup_editor_checkpoints_v1';
    const MAX_CHECKPOINTS = 15;

    // ==================== ESTADO ====================
    let sesionActual = null;
    let configDraft = null;
    let configSnapshotRemoto = null;
    let remoteExists = false;
    let remoteMeta = { version: 0, updatedBy: '', updatedAtMs: 0 };
    let hasUnsavedChanges = false;
    let autosaveSavedAtMs = 0;

    let selectedProject = '';
    let selectedLocation = '';
    let selectedAreaKey = '';
    let listaModeActual = 'lista'; // 'lista' | 'abierto'
    let listaItemsDraft = [];

    let sortablePaginas = null;
    let sortablePreguntas = null;
    let sortableSubUbi = null;
    let sortableOpcionesLista = null;
    let sortableSitioActivas = null;
    let sortableSitioCatalogo = null;
    let pendingSitioDropTimer = null;
    let pendingSitioDropOp = null;

    let modalPaginaBs = null;
    let modalFiltroBs = null;
    let modalProgresoBs = null;
    let modalPublicarBs = null;
    let overlayDelayTimer = null;

    const MAX_UNDO_STEPS = 30;
    let undoStack = [];
    let redoStack = [];
    let lastDraftJsonForUndo = '';
    let historialNubeCache = [];

    // ==================== UTILIDADES ====================
    function escapeHtml(str) {
        return String(str === null || str === undefined ? '' : str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function deepClone(obj) {
        return JSON.parse(JSON.stringify(obj));
    }

    function slugify(str) {
        return String(str || '')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '');
    }

    function areaKeyFromTitle(str) {
        const clean = String(str || '')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '_')
            .replace(/^_+|_+$/g, '');
        return clean || 'nueva_area';
    }

    function getTipoPagina(p) {
        if (p && (p.id === 'pagina-1' || p.id === 'pagina-final')) return 'fija';
        return 'multiple';
    }

    function showOverlay(subtitle = '') {
        if (overlayDelayTimer) {
            clearTimeout(overlayDelayTimer);
            overlayDelayTimer = null;
        }
        const ov = document.getElementById('overlay');
        if (!ov) return;
        const h4 = document.querySelector('#loadingMessage h4');
        const p = document.getElementById('loadingSubtext');
        if (h4) h4.textContent = 'Por favor espera un momento...';
        if (p) {
            p.textContent = subtitle || '';
            p.style.display = subtitle ? 'block' : 'none';
        }
        ov.style.display = 'flex';
    }

    function showOverlayDelayed(subtitle = '', delayMs = 400) {
        if (overlayDelayTimer) clearTimeout(overlayDelayTimer);
        overlayDelayTimer = setTimeout(() => {
            overlayDelayTimer = null;
            showOverlay(subtitle);
        }, delayMs);
    }

    function hideOverlay() {
        if (overlayDelayTimer) {
            clearTimeout(overlayDelayTimer);
            overlayDelayTimer = null;
        }
        const ov = document.getElementById('overlay');
        if (ov) ov.style.display = 'none';
    }

    function toast(icon, title) {
        Swal.fire({
            toast: true,
            position: 'top-end',
            icon: icon,
            title: title,
            showConfirmButton: false,
            timer: 2300,
            timerProgressBar: true
        });
    }

    function formatFechaCorta(ms) {
        if (!ms) return '';
        try {
            return new Date(ms).toLocaleString('es-HN', {
                day: '2-digit',
                month: 'short',
                year: 'numeric',
                hour: '2-digit',
                minute: '2-digit'
            });
        } catch (e) {
            return '';
        }
    }

    function getProyectosOrdenados() {
        if (!configDraft || !configDraft.proyectos) return [];
        return Object.keys(configDraft.proyectos).sort((a, b) => a.localeCompare(b, 'es'));
    }

    function getPaginasConfigurables() {
        if (!configDraft || !Array.isArray(configDraft.pages)) return [];
        return configDraft.pages.filter(p => p && p.id !== 'pagina-1' && p.id !== 'pagina-final');
    }

    function getPaginasMultiples() {
        return getPaginasConfigurables();
    }

    function getSubUbicacionesDe(proyecto, ubicacion) {
        if (!configDraft || !configDraft.subUbicaciones) return [];
        const pObj = configDraft.subUbicaciones[proyecto];
        if (!pObj || !Array.isArray(pObj[ubicacion])) return [];
        return pObj[ubicacion];
    }

    function getReglasFiltroProyecto(proy) {
        if (!configDraft || !configDraft.filtros || !proy) return [];
        const val = configDraft.filtros[proy];
        if (!val) return [];
        if (Array.isArray(val)) return val;
        // Compatibilidad si viniera un objeto único
        if (typeof val === 'object' && Array.isArray(val.paginas)) return [val];
        return [];
    }

    // ==================== AUTOGUARDADO Y PUNTOS DE PROGRESO ====================
    function calcularStatsConfig(cfg) {
        const safe = cfg || {};
        const proyKeys = Object.keys(safe.proyectos || {});
        let ubicaciones = 0;
        proyKeys.forEach(p => {
            if (Array.isArray(safe.proyectos[p])) ubicaciones += safe.proyectos[p].length;
        });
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
        return { proyectos: proyKeys.length, ubicaciones, paginas, preguntas, filtros };
    }

    function guardarBorradorAutomatico() {
        if (!configDraft) return;
        try {
            const now = Date.now();
            const payload = {
                savedAtMs: now,
                remoteVersionBase: remoteMeta.version || 0,
                config: window.SUPERVISION_CATALOGOS.normalizarConfig(configDraft)
            };
            localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(payload));
            autosaveSavedAtMs = now;
        } catch (e) {
            console.warn('No se pudo guardar el borrador automático local:', e);
        }
    }

    function leerBorradorAutomatico() {
        try {
            const raw = localStorage.getItem(AUTOSAVE_KEY);
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            if (!parsed || !parsed.config || typeof parsed.config !== 'object') return null;
            return {
                savedAtMs: Number(parsed.savedAtMs) || 0,
                remoteVersionBase: Number(parsed.remoteVersionBase) || 0,
                config: window.SUPERVISION_CATALOGOS.normalizarConfig(parsed.config)
            };
        } catch (e) {
            return null;
        }
    }

    function limpiarBorradorAutomatico() {
        autosaveSavedAtMs = 0;
        try { localStorage.removeItem(AUTOSAVE_KEY); } catch (e) {}
    }

    function leerCheckpointsProgreso() {
        try {
            const raw = localStorage.getItem(CHECKPOINTS_KEY);
            if (!raw) return [];
            const arr = JSON.parse(raw);
            return Array.isArray(arr) ? arr.filter(c => c && c.id && c.config) : [];
        } catch (e) {
            return [];
        }
    }

    function guardarCheckpointsProgreso(lista) {
        try {
            localStorage.setItem(CHECKPOINTS_KEY, JSON.stringify((lista || []).slice(0, MAX_CHECKPOINTS)));
        } catch (e) {
            console.warn('No se pudieron guardar los puntos de progreso locales:', e);
        }
        actualizarBadgeProgreso();
    }

    function actualizarBadgeProgreso() {
        const badge = document.getElementById('badgeProgresoCount');
        if (!badge) return;
        const count = leerCheckpointsProgreso().length;
        badge.textContent = String(count);
        badge.style.display = count > 0 ? 'inline-flex' : 'none';
    }

    async function guardarProgresoManual() {
        if (!configDraft) return;
        const ahora = new Date();
        const defaultName = `Progreso ${String(ahora.getDate()).padStart(2, '0')}/${String(ahora.getMonth() + 1).padStart(2, '0')} ${String(ahora.getHours()).padStart(2, '0')}:${String(ahora.getMinutes()).padStart(2, '0')}`;

        const res = await Swal.fire({
            title: 'Guardar progreso local',
            input: 'text',
            inputLabel: 'Nombre o nota para identificar este punto de progreso',
            inputValue: defaultName,
            inputPlaceholder: 'Ej: Cambios de preguntas oficinas',
            showCancelButton: true,
            confirmButtonText: 'Guardar progreso',
            cancelButtonText: 'Cancelar',
            confirmButtonColor: '#2563eb',
            inputValidator: (v) => (!v || !v.trim()) ? 'Escribe un nombre para identificar tu progreso.' : null
        });
        if (!res.isConfirmed || !res.value) return;

        const normalizada = window.SUPERVISION_CATALOGOS.normalizarConfig(configDraft);
        const lista = leerCheckpointsProgreso();
        const nuevo = {
            id: `cp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            nombre: res.value.trim().slice(0, 80),
            savedAtMs: Date.now(),
            stats: calcularStatsConfig(normalizada),
            config: normalizada
        };
        lista.unshift(nuevo);
        guardarCheckpointsProgreso(lista);
        renderListaProgreso();
        toast('success', 'Progreso guardado en este dispositivo');
    }

    function renderListaProgreso() {
        const cont = document.getElementById('listaCheckpointsProgreso');
        const subBanner = document.getElementById('autosaveBannerSub');
        if (subBanner) {
            if (hasUnsavedChanges && autosaveSavedAtMs) {
                subBanner.textContent = `Tienes un borrador automático sin publicar guardado el ${formatFechaCorta(autosaveSavedAtMs)}.`;
            } else {
                subBanner.textContent = 'Cada cambio que realices se guarda automáticamente en este dispositivo aunque aún no lo publiques.';
            }
        }
        if (!cont) return;

        const lista = leerCheckpointsProgreso();
        if (!lista.length) {
            cont.innerHTML = `<div class="empty-state"><i class="fas fa-bookmark"></i>Aún no has guardado puntos de progreso manuales.<br><small>Usa "Guardar progreso" para crear copias a las que puedas volver en cualquier momento.</small></div>`;
            return;
        }

        cont.innerHTML = lista.map(cp => {
            const st = cp.stats || calcularStatsConfig(cp.config);
            const fecha = formatFechaCorta(cp.savedAtMs);
            return `
                <div class="item-row">
                    <div class="item-main">
                        <div class="item-title">${escapeHtml(cp.nombre)}</div>
                        <div class="item-meta">
                            ${fecha ? `<span class="tag-pill tag-slate"><i class="far fa-clock me-1"></i>${escapeHtml(fecha)}</span>` : ''}
                            <span class="tag-pill tag-blue">${st.proyectos} proy.</span>
                            <span class="tag-pill tag-purple">${st.paginas} pág.</span>
                            <span class="tag-pill tag-green">${st.preguntas} preg.</span>
                            <span class="tag-pill tag-amber">${st.filtros} filtros</span>
                        </div>
                    </div>
                    <div class="item-actions">
                        <button type="button" class="btn btn-sm btn-primary fw-semibold" data-restore-checkpoint="${escapeHtml(cp.id)}">
                            <i class="fas fa-rotate-left me-1"></i>Restaurar
                        </button>
                        <button type="button" class="btn-icon" data-download-checkpoint="${escapeHtml(cp.id)}" title="Descargar JSON">
                            <i class="fas fa-download"></i>
                        </button>
                        <button type="button" class="btn-icon danger" data-delete-checkpoint="${escapeHtml(cp.id)}" title="Eliminar">
                            <i class="fas fa-trash-alt"></i>
                        </button>
                    </div>
                </div>
            `;
        }).join('');
    }

    function abrirModalProgreso() {
        renderListaProgreso();
        if (modalProgresoBs) modalProgresoBs.show();
    }

    async function restaurarCheckpointPorId(id) {
        const lista = leerCheckpointsProgreso();
        const cp = lista.find(item => item.id === id);
        if (!cp) return;

        const conf = await Swal.fire({
            icon: 'question',
            title: '¿Restaurar este progreso?',
            html: `Se cargará <strong>${escapeHtml(cp.nombre)}</strong> en el editor.<br><small class="text-muted">Podrás revisarlo y publicarlo cuando estés listo.</small>`,
            showCancelButton: true,
            confirmButtonText: 'Sí, restaurar',
            cancelButtonText: 'Cancelar',
            confirmButtonColor: '#2563eb'
        });
        if (!conf.isConfirmed) return;

        configDraft = window.SUPERVISION_CATALOGOS.normalizarConfig(deepClone(cp.config));
        marcarCambios(true);
        renderTodo();
        if (modalProgresoBs) modalProgresoBs.hide();
        toast('success', `Progreso "${cp.nombre}" restaurado`);
    }

    function descargarCheckpointPorId(id) {
        const lista = leerCheckpointsProgreso();
        const cp = lista.find(item => item.id === id);
        if (!cp) return;
        const normalizada = window.SUPERVISION_CATALOGOS.normalizarConfig(cp.config);
        const blob = new Blob([JSON.stringify(normalizada, null, 2)], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `progreso-${slugify(cp.nombre) || 'respaldo'}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        toast('success', 'Respaldo JSON descargado');
    }

    async function eliminarCheckpointPorId(id) {
        const lista = leerCheckpointsProgreso();
        const cp = lista.find(item => item.id === id);
        if (!cp) return;
        const conf = await Swal.fire({
            icon: 'warning',
            title: '¿Eliminar este punto de progreso?',
            text: cp.nombre,
            showCancelButton: true,
            confirmButtonText: 'Sí, eliminar',
            cancelButtonText: 'Cancelar',
            confirmButtonColor: '#dc2626'
        });
        if (!conf.isConfirmed) return;
        guardarCheckpointsProgreso(lista.filter(item => item.id !== id));
        renderListaProgreso();
        toast('info', 'Punto de progreso eliminado');
    }

    // ==================== DESHACER / REHACER ====================
    function actualizarBotonesUndoRedo() {
        const bUndo = document.getElementById('btnUndo');
        const bRedo = document.getElementById('btnRedo');
        if (bUndo) bUndo.disabled = undoStack.length === 0;
        if (bRedo) bRedo.disabled = redoStack.length === 0;
    }

    function reiniciarHistorialUndo() {
        undoStack = [];
        redoStack = [];
        lastDraftJsonForUndo = configDraft ? JSON.stringify(configDraft) : '';
        actualizarBotonesUndoRedo();
    }

    function deshacerCambio() {
        if (!undoStack.length || !configDraft) return;
        const actualJson = JSON.stringify(configDraft);
        redoStack.push(actualJson);
        if (redoStack.length > MAX_UNDO_STEPS) redoStack.shift();
        const prevJson = undoStack.pop();
        try {
            configDraft = window.SUPERVISION_CATALOGOS.normalizarConfig(JSON.parse(prevJson));
            lastDraftJsonForUndo = JSON.stringify(configDraft);
            const igualRemoto = configSnapshotRemoto && (lastDraftJsonForUndo === JSON.stringify(configSnapshotRemoto));
            marcarCambios(!igualRemoto, { skipHistory: true });
            renderTodo();
            toast('info', 'Cambio deshecho');
        } catch (e) {}
        actualizarBotonesUndoRedo();
    }

    function rehacerCambio() {
        if (!redoStack.length || !configDraft) return;
        const actualJson = JSON.stringify(configDraft);
        undoStack.push(actualJson);
        if (undoStack.length > MAX_UNDO_STEPS) undoStack.shift();
        const nextJson = redoStack.pop();
        try {
            configDraft = window.SUPERVISION_CATALOGOS.normalizarConfig(JSON.parse(nextJson));
            lastDraftJsonForUndo = JSON.stringify(configDraft);
            const igualRemoto = configSnapshotRemoto && (lastDraftJsonForUndo === JSON.stringify(configSnapshotRemoto));
            marcarCambios(!igualRemoto, { skipHistory: true });
            renderTodo();
            toast('info', 'Cambio rehecho');
        } catch (e) {}
        actualizarBotonesUndoRedo();
    }

    // ==================== HISTORIAL EN LA NUBE (FIREBASE) ====================
    function cambiarTabHistorialModal(tab) {
        const esNube = tab === 'nube';
        document.querySelectorAll('.history-tab-btn').forEach(btn => {
            btn.classList.toggle('active', btn.getAttribute('data-history-tab') === tab);
        });
        const pNube = document.getElementById('historyPanelNube');
        const pLocal = document.getElementById('historyPanelLocal');
        if (pNube) pNube.style.display = esNube ? 'block' : 'none';
        if (pLocal) pLocal.style.display = esNube ? 'none' : 'block';
        if (esNube) cargarHistorialNube();
        else renderListaProgreso();
    }

    async function cargarHistorialNube() {
        const cont = document.getElementById('listaHistorialNube');
        if (!cont || !window.SUPERVISION_FB || typeof window.SUPERVISION_FB.listarHistorialEditor !== 'function') return;
        cont.innerHTML = `<div class="empty-state"><i class="fas fa-spinner fa-spin"></i>Cargando versiones desde la nube...</div>`;
        try {
            const lista = await window.SUPERVISION_FB.listarHistorialEditor(25);
            historialNubeCache = Array.isArray(lista) ? lista : [];
            renderHistorialNube();
        } catch (err) {
            console.warn('Error cargando historial en la nube:', err);
            cont.innerHTML = `<div class="empty-state"><i class="fas fa-cloud"></i>No se pudo cargar el historial en la nube. Verifica tu conexión o publica una primera versión.</div>`;
        }
    }

    function renderHistorialNube() {
        const cont = document.getElementById('listaHistorialNube');
        if (!cont) return;
        if (!historialNubeCache.length) {
            cont.innerHTML = `<div class="empty-state"><i class="fas fa-cloud"></i>Aún no hay versiones guardadas en el historial en la nube.<br><small>Cada vez que presiones "Publicar cambios" se creará una versión recuperable desde cualquier dispositivo.</small></div>`;
            return;
        }
        cont.innerHTML = historialNubeCache.map((v, idx) => {
            const fecha = formatFechaCorta(v.createdAtMs);
            const esActual = idx === 0 && remoteMeta.version && Number(v.version) === Number(remoteMeta.version);
            return `
                <div class="item-row">
                    <div class="item-main">
                        <div class="item-text">
                            <div class="item-title">
                                Versión v${escapeHtml(v.version)}
                                ${esActual ? '<span class="tag-chip tag-green ms-1">Actual en nube</span>' : ''}
                            </div>
                            ${v.resumen ? `<div class="small text-muted mb-1">${escapeHtml(v.resumen)}</div>` : ''}
                            <div class="item-meta">
                                ${fecha ? `<span class="tag-chip tag-slate"><i class="far fa-clock"></i> ${escapeHtml(fecha)}</span>` : ''}
                                <span class="tag-chip tag-slate"><i class="far fa-user"></i> ${escapeHtml(v.updatedBy)}</span>
                                <span class="tag-chip tag-blue">${v.statsProyectos} proy.</span>
                                <span class="tag-chip tag-purple">${v.statsPaginas} pág.</span>
                                <span class="tag-chip tag-green">${v.statsPreguntas} preg.</span>
                                <span class="tag-chip tag-amber">${v.statsFiltros} filtros</span>
                            </div>
                        </div>
                    </div>
                    <div class="item-actions">
                        <button type="button" class="btn btn-sm btn-primary fw-semibold" data-restore-cloud="${escapeHtml(v.id)}">
                            <i class="fas fa-rotate-left me-1"></i>Cargar
                        </button>
                        <button type="button" class="btn-icon" data-download-cloud="${escapeHtml(v.id)}" title="Descargar JSON">
                            <i class="fas fa-download"></i>
                        </button>
                        <button type="button" class="btn-icon danger" data-delete-cloud="${escapeHtml(v.id)}" title="Eliminar del historial">
                            <i class="fas fa-trash-alt"></i>
                        </button>
                    </div>
                </div>
            `;
        }).join('');
    }

    async function restaurarVersionNubePorId(id) {
        const item = historialNubeCache.find(x => x.id === id);
        if (!item || !item.config) {
            toast('warning', 'Esta versión no contiene datos recuperables.');
            return;
        }
        const conf = await Swal.fire({
            icon: 'question',
            title: `¿Cargar versión v${item.version} en el editor?`,
            html: `Se cargará la configuración publicada por <strong>${escapeHtml(item.updatedBy)}</strong>.<br><small class="text-muted">No cambiará lo que ven los supervisores hasta que presiones "Publicar cambios".</small>`,
            showCancelButton: true,
            confirmButtonText: 'Sí, cargar en editor',
            cancelButtonText: 'Cancelar',
            confirmButtonColor: '#2563eb'
        });
        if (!conf.isConfirmed) return;

        configDraft = window.SUPERVISION_CATALOGOS.normalizarConfig(deepClone(item.config));
        marcarCambios(true);
        renderTodo();
        if (modalProgresoBs) modalProgresoBs.hide();
        toast('success', `Versión v${item.version} cargada en el editor`);
    }

    function descargarVersionNubePorId(id) {
        const item = historialNubeCache.find(x => x.id === id);
        if (!item || !item.config) return;
        const normalizada = window.SUPERVISION_CATALOGOS.normalizarConfig(item.config);
        const blob = new Blob([JSON.stringify(normalizada, null, 2)], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `supervision-config-v${item.version}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        toast('success', `Respaldo v${item.version} descargado`);
    }

    async function eliminarVersionNubePorId(id) {
        const item = historialNubeCache.find(x => x.id === id);
        if (!item) return;
        const conf = await Swal.fire({
            icon: 'warning',
            title: `¿Eliminar versión v${item.version} del historial?`,
            text: 'Esto no afecta la configuración publicada actualmente, solo borra este respaldo antiguo.',
            showCancelButton: true,
            confirmButtonText: 'Sí, eliminar',
            cancelButtonText: 'Cancelar',
            confirmButtonColor: '#dc2626'
        });
        if (!conf.isConfirmed) return;
        try {
            await window.SUPERVISION_FB.eliminarVersionHistorialEditor(id);
            historialNubeCache = historialNubeCache.filter(x => x.id !== id);
            renderHistorialNube();
            toast('info', `Versión v${item.version} eliminada del historial`);
        } catch (err) {
            Swal.fire('Error', err?.message || 'No se pudo eliminar esa versión.', 'error');
        }
    }

    function marcarCambios(dirty = true, { skipHistory = false } = {}) {
        if (!skipHistory && configDraft) {
            const nuevoJson = JSON.stringify(configDraft);
            if (lastDraftJsonForUndo && lastDraftJsonForUndo !== nuevoJson) {
                undoStack.push(lastDraftJsonForUndo);
                if (undoStack.length > MAX_UNDO_STEPS) undoStack.shift();
                redoStack = [];
            }
            lastDraftJsonForUndo = nuevoJson;
        }
        hasUnsavedChanges = dirty;
        if (dirty) {
            guardarBorradorAutomatico();
        } else {
            limpiarBorradorAutomatico();
        }
        actualizarBarraPublicacion();
        actualizarResumenStats();
        actualizarBadgeProgreso();
        actualizarBotonesUndoRedo();
    }

    // ==================== BARRA DE PUBLICACIÓN Y STATS ====================
    function actualizarBarraPublicacion() {
        const bar = document.getElementById('publishBar');
        const titleEl = document.getElementById('lblSyncTitle');
        const subEl = document.getElementById('lblSyncSub');
        const btnPub = document.getElementById('btnPublicarFirebase');
        const btnDesc = document.getElementById('btnDescartarCambios');
        if (!bar || !titleEl || !subEl || !btnPub || !btnDesc) return;

        if (hasUnsavedChanges) {
            bar.classList.add('has-changes');
            titleEl.textContent = 'Cambios guardados localmente (sin publicar)';
            const horaAuto = formatFechaCorta(autosaveSavedAtMs);
            subEl.textContent = horaAuto
                ? `Autoguardado en este dispositivo (${horaAuto}). Presiona "Publicar cambios" para sincronizar en la nube.`
                : 'Tu progreso se guarda automáticamente en este dispositivo. Presiona "Publicar cambios" para sincronizar en la nube.';
            btnPub.innerHTML = '<i class="fas fa-cloud-upload-alt me-1"></i>Publicar cambios';
            btnDesc.disabled = false;
        } else if (!remoteExists) {
            bar.classList.add('has-changes');
            titleEl.textContent = 'Catálogo base cargado (aún sin publicar en la nube)';
            subEl.textContent = 'Todos tus proyectos, páginas, preguntas y filtros actuales están listos. Publica para activar la sincronización en la nube.';
            btnPub.innerHTML = '<i class="fas fa-cloud-upload-alt me-1"></i>Publicar en la nube';
            btnDesc.disabled = true;
        } else {
            bar.classList.remove('has-changes');
            titleEl.textContent = `Sincronizado en la nube (v${remoteMeta.version || 1})`;
            const cuando = formatFechaCorta(remoteMeta.updatedAtMs);
            const quien = remoteMeta.updatedBy ? `por ${remoteMeta.updatedBy}` : '';
            subEl.textContent = (quien || cuando)
                ? `Última actualización ${quien}${cuando ? ' · ' + cuando : ''}.`
                : 'Los cambios publicados se aplican al instante en todos los dispositivos.';
            btnPub.innerHTML = '<i class="fas fa-cloud-upload-alt me-1"></i>Publicar cambios';
            btnDesc.disabled = true;
        }
    }

    function actualizarResumenStats() {
        if (!configDraft) return;
        const proyKeys = getProyectosOrdenados();
        let totalUbis = 0;
        proyKeys.forEach(p => {
            totalUbis += Array.isArray(configDraft.proyectos[p]) ? configDraft.proyectos[p].length : 0;
        });

        const paginasConf = getPaginasConfigurables();
        let totalPreg = 0;
        Object.values(configDraft.questions || {}).forEach(arr => {
            if (Array.isArray(arr)) totalPreg += arr.length;
        });

        let totalFiltros = 0;
        Object.keys(configDraft.filtros || {}).forEach(p => {
            totalFiltros += getReglasFiltroProyecto(p).length;
        });

        const setTxt = (id, val) => {
            const el = document.getElementById(id);
            if (el) el.textContent = String(val);
        };
        setTxt('statProyectos', proyKeys.length);
        setTxt('statUbicaciones', totalUbis);
        setTxt('statPaginas', paginasConf.length);
        setTxt('statPreguntas', totalPreg);
        setTxt('statFiltros', totalFiltros);
    }

    // ==================== DIFF ANTES DE PUBLICAR ====================
    function calcularDiffConfig(baseCfg, draftCfg) {
        const base = window.SUPERVISION_CATALOGOS.normalizarConfig(baseCfg || {});
        const draft = window.SUPERVISION_CATALOGOS.normalizarConfig(draftCfg || {});
        const cambios = [];

        // 1. Proyectos y ubicaciones
        const baseProys = new Set(Object.keys(base.proyectos || {}));
        const draftProys = new Set(Object.keys(draft.proyectos || {}));
        draftProys.forEach(p => {
            if (!baseProys.has(p)) {
                const ubis = (draft.proyectos[p] || []).length;
                cambios.push({ tipo: 'add', cat: 'Proyecto', texto: `Proyecto nuevo: "${p}" (${ubis} ubicaciones)` });
            } else {
                const uBase = new Set(base.proyectos[p] || []);
                const uDraft = new Set(draft.proyectos[p] || []);
                uDraft.forEach(u => {
                    if (!uBase.has(u)) cambios.push({ tipo: 'add', cat: 'Ubicación', texto: `Agregada "${u}" en ${p}` });
                });
                uBase.forEach(u => {
                    if (!uDraft.has(u)) cambios.push({ tipo: 'del', cat: 'Ubicación', texto: `Eliminada "${u}" en ${p}` });
                });
            }
        });
        baseProys.forEach(p => {
            if (!draftProys.has(p)) {
                cambios.push({ tipo: 'del', cat: 'Proyecto', texto: `Proyecto eliminado: "${p}"` });
            }
        });

        // 2. Sub-ubicaciones
        const subProys = new Set([...Object.keys(base.subUbicaciones || {}), ...Object.keys(draft.subUbicaciones || {})]);
        subProys.forEach(p => {
            const bObj = base.subUbicaciones?.[p] || {};
            const dObj = draft.subUbicaciones?.[p] || {};
            const ubis = new Set([...Object.keys(bObj), ...Object.keys(dObj)]);
            ubis.forEach(u => {
                const bArr = Array.isArray(bObj[u]) ? bObj[u] : [];
                const dArr = Array.isArray(dObj[u]) ? dObj[u] : [];
                if (JSON.stringify(bArr) !== JSON.stringify(dArr)) {
                    cambios.push({ tipo: 'mod', cat: 'Sub-Ubicaciones', texto: `${p} → ${u} (${bArr.length} → ${dArr.length})` });
                }
            });
        });

        // 3. Páginas
        const bPagesMap = new Map((base.pages || []).map(p => [p.id, p]));
        const dPagesMap = new Map((draft.pages || []).map(p => [p.id, p]));
        dPagesMap.forEach((p, id) => {
            if (!bPagesMap.has(id)) {
                cambios.push({ tipo: 'add', cat: 'Página', texto: `Página agregada: "${p.titulo}"` });
            } else if (JSON.stringify(bPagesMap.get(id)) !== JSON.stringify(p)) {
                cambios.push({ tipo: 'mod', cat: 'Página', texto: `Página modificada: "${p.titulo}"` });
            }
        });
        bPagesMap.forEach((p, id) => {
            if (!dPagesMap.has(id)) {
                cambios.push({ tipo: 'del', cat: 'Página', texto: `Página eliminada: "${p.titulo}"` });
            }
        });
        const bOrder = (base.pages || []).map(p => p.id).join('|');
        const dOrder = (draft.pages || []).map(p => p.id).join('|');
        if (bOrder !== dOrder && bPagesMap.size === dPagesMap.size) {
            cambios.push({ tipo: 'mod', cat: 'Orden', texto: 'Se modificó el orden de las páginas del formulario' });
        }

        // 4. Preguntas por área
        const pageTitleByArea = new Map();
        (draft.pages || []).forEach(p => { if (p.areaKey) pageTitleByArea.set(p.areaKey, p.titulo); });
        (base.pages || []).forEach(p => { if (p.areaKey && !pageTitleByArea.has(p.areaKey)) pageTitleByArea.set(p.areaKey, p.titulo); });
        const allAreas = new Set([...Object.keys(base.questions || {}), ...Object.keys(draft.questions || {})]);
        allAreas.forEach(area => {
            const bQ = Array.isArray(base.questions?.[area]) ? base.questions[area] : [];
            const dQ = Array.isArray(draft.questions?.[area]) ? draft.questions[area] : [];
            if (JSON.stringify(bQ) !== JSON.stringify(dQ)) {
                const label = pageTitleByArea.get(area) || area;
                const diff = dQ.length - bQ.length;
                const tipo = diff > 0 ? 'add' : (diff < 0 ? 'del' : 'mod');
                const det = diff > 0 ? `+${diff} preguntas (${dQ.length} total)` : (diff < 0 ? `${diff} preguntas (${dQ.length} total)` : `Editadas/reordenadas (${dQ.length} total)`);
                cambios.push({ tipo, cat: 'Preguntas', texto: `${label}: ${det}` });
            }
        });

        // 5. Filtros / Orden por Sitio
        const allFiltroProys = new Set([...Object.keys(base.filtros || {}), ...Object.keys(draft.filtros || {})]);
        allFiltroProys.forEach(p => {
            const bF = base.filtros?.[p] || [];
            const dF = draft.filtros?.[p] || [];
            if (JSON.stringify(bF) !== JSON.stringify(dF)) {
                const bLen = Array.isArray(bF) ? bF.length : 1;
                const dLen = Array.isArray(dF) ? dF.length : 1;
                const tipo = dLen > bLen ? 'add' : (dLen < bLen ? 'del' : 'mod');
                const detalle = bLen === dLen
                    ? `${p}: páginas u orden por sitio actualizado (${dLen} regla${dLen === 1 ? '' : 's'})`
                    : `${p}: ${bLen} → ${dLen} reglas de páginas por sitio`;
                cambios.push({ tipo, cat: 'Orden por Sitio', texto: detalle });
            }
        });

        // 6. Listas específicas
        const allListaProys = new Set([...Object.keys(base.listasEspecificas || {}), ...Object.keys(draft.listasEspecificas || {})]);
        allListaProys.forEach(p => {
            const bL = base.listasEspecificas?.[p] || {};
            const dL = draft.listasEspecificas?.[p] || {};
            if (JSON.stringify(bL) !== JSON.stringify(dL)) {
                cambios.push({ tipo: 'mod', cat: 'Listas', texto: `Reglas de listas / modo abierto actualizadas en ${p}` });
            }
        });

        // 7. Geocercas GPS
        const bGeos = base.geocercas || {};
        const dGeos = draft.geocercas || {};
        const allGeoKeys = new Set([...Object.keys(bGeos), ...Object.keys(dGeos)]);
        allGeoKeys.forEach(k => {
            const label = k.replace(/\|\|/g, ' · ');
            if (!bGeos[k] && dGeos[k]) {
                cambios.push({ tipo: 'add', cat: 'Geocerca GPS', texto: `Geocerca agregada: ${label} (${dGeos[k].radioM}m)` });
            } else if (bGeos[k] && !dGeos[k]) {
                cambios.push({ tipo: 'del', cat: 'Geocerca GPS', texto: `Geocerca eliminada: ${label}` });
            } else if (JSON.stringify(bGeos[k]) !== JSON.stringify(dGeos[k])) {
                cambios.push({ tipo: 'mod', cat: 'Geocerca GPS', texto: `Geocerca modificada: ${label} (${dGeos[k].radioM}m)` });
            }
        });

        const adds = cambios.filter(c => c.tipo === 'add').length;
        const mods = cambios.filter(c => c.tipo === 'mod').length;
        const dels = cambios.filter(c => c.tipo === 'del').length;

        const partesResumen = [];
        if (adds) partesResumen.push(`${adds} agregado${adds === 1 ? '' : 's'}`);
        if (mods) partesResumen.push(`${mods} editado${mods === 1 ? '' : 's'}`);
        if (dels) partesResumen.push(`${dels} eliminado${dels === 1 ? '' : 's'}`);

        const resumenCorto = cambios.length
            ? (partesResumen.join(' · ') + ' — ' + cambios.slice(0, 2).map(c => c.texto).join('; ')).slice(0, 200)
            : (!remoteExists ? 'Publicación inicial de catálogos' : 'Actualización de configuración');

        return { cambios, adds, mods, dels, resumenCorto };
    }

    // ==================== VERIFICADOR ANTI-ERRORES (SALUD) ====================
    function auditarSaludConfig(cfg) {
        const target = cfg || configDraft;
        const alertas = [];
        if (!target) return alertas;

        const pags = Array.isArray(target.pages)
            ? target.pages.filter(p => p && p.id !== 'pagina-1' && p.id !== 'pagina-final')
            : [];
        const validPageIds = new Set(pags.map(p => p.id));

        pags.forEach((p, idx) => {
            const pregs = p.areaKey && Array.isArray(target.questions?.[p.areaKey]) ? target.questions[p.areaKey] : [];
            if (!pregs.length) {
                alertas.push({
                    nivel: 'warn',
                    texto: `La página "${p.titulo}" aún no tiene preguntas.`,
                    btnTexto: 'Agregar preguntas',
                    action: { type: 'goto-preguntas', areaKey: p.areaKey || '' }
                });
            }
        });

        Object.keys(target.filtros || {}).forEach(proy => {
            const raw = target.filtros[proy];
            const reglas = Array.isArray(raw) ? raw : (raw && typeof raw === 'object' ? [raw] : []);
            reglas.forEach((r) => {
                const validas = Array.isArray(r.paginas) ? r.paginas.filter(pid => validPageIds.has(pid)) : [];
                if (!validas.length) {
                    alertas.push({
                        nivel: 'warn',
                        texto: `Hay una regla de filtro en "${proy}" sin páginas activas seleccionadas.`,
                        btnTexto: 'Revisar filtro',
                        action: { type: 'goto-filtros', proy }
                    });
                }
            });
        });

        return alertas;
    }

    const HEALTH_BAR_HIDDEN_KEY = 'pb_editor_health_hidden_v1';

    function isHealthBarHidden() {
        try { return localStorage.getItem(HEALTH_BAR_HIDDEN_KEY) === '1'; } catch (e) { return false; }
    }

    function setHealthBarHidden(hidden) {
        try {
            if (hidden) localStorage.setItem(HEALTH_BAR_HIDDEN_KEY, '1');
            else localStorage.removeItem(HEALTH_BAR_HIDDEN_KEY);
        } catch (e) {}
    }

    function renderHealthBar() {
        const bar = document.getElementById('editorHealthBar');
        const btnMostrar = document.getElementById('btnMostrarRevisionAuto');
        const badgeCount = document.getElementById('badgeRevisionAutoCount');
        if (!bar || !configDraft) return;
        const alertas = auditarSaludConfig(configDraft);
        if (!alertas.length) {
            bar.style.display = 'none';
            bar.innerHTML = '';
            if (btnMostrar) btnMostrar.style.display = 'none';
            return;
        }
        if (badgeCount) badgeCount.textContent = String(alertas.length);
        if (isHealthBarHidden()) {
            bar.style.display = 'none';
            bar.innerHTML = '';
            if (btnMostrar) btnMostrar.style.display = 'inline-flex';
            return;
        }
        if (btnMostrar) btnMostrar.style.display = 'none';
        bar.style.display = 'block';
        bar.className = 'health-bar';
        bar.innerHTML = `
            <div class="health-head">
                <div class="health-title">
                    <i class="fas fa-shield-exclamation"></i>
                    <span>Revisión automática: ${alertas.length} detalle${alertas.length === 1 ? '' : 's'} por revisar antes de publicar</span>
                </div>
                <button type="button" class="btn-health-hide" data-health-hide="1" title="Ocultar revisión automática">
                    <i class="fas fa-eye-slash"></i>
                    <span>Ocultar</span>
                </button>
            </div>
            <div class="health-list">
                ${alertas.slice(0, 5).map(a => `
                    <div class="health-item">
                        <span><i class="fas fa-circle-exclamation text-warning me-2"></i>${escapeHtml(a.texto)}</span>
                        <button type="button" class="btn btn-sm btn-outline-primary py-0 px-2 fw-semibold" data-health-action="${escapeHtml(JSON.stringify(a.action))}">
                            ${escapeHtml(a.btnTexto)}
                        </button>
                    </div>
                `).join('')}
                ${alertas.length > 5 ? `<div class="small text-muted ps-1">... y ${alertas.length - 5} detalle(s) más.</div>` : ''}
            </div>
        `;
    }

    function ejecutarAccionSalud(action) {
        if (!action || !action.type) return;
        if (action.type === 'goto-preguntas') {
            selectedAreaKey = action.areaKey || selectedAreaKey;
            cambiarTab('preguntas');
            renderPreguntasTab();
            setTimeout(() => document.getElementById('inputQuickPregunta')?.focus(), 80);
        } else if (action.type === 'edit-pagina' && typeof action.pageIdx === 'number') {
            cambiarTab('paginas');
            abrirModalPagina(action.pageIdx);
        } else if (action.type === 'goto-filtros') {
            cambiarTab('filtros');
            const sel = document.getElementById('filtroProyectoSelect');
            if (sel && action.proy) sel.value = action.proy;
            renderListaFiltrosProyecto();
        }
    }

    function abrirResumenAntesDePublicar() {
        if (!configDraft || !window.SUPERVISION_FB) return;
        const diff = calcularDiffConfig(configSnapshotRemoto, configDraft);
        const alertas = auditarSaludConfig(configDraft);
        const warnEl = document.getElementById('diffHealthWarnings');
        const statsEl = document.getElementById('diffResumenStats');
        const listEl = document.getElementById('diffResumenLista');
        const noteEl = document.getElementById('inputNotaPublicacion');

        if (warnEl) {
            if (alertas.length) {
                warnEl.style.display = 'block';
                warnEl.innerHTML = `
                    <div class="health-bar mb-0">
                        <div class="health-title mb-1">
                            <i class="fas fa-triangle-exclamation"></i>
                            <span>Atención: hay ${alertas.length} detalle${alertas.length === 1 ? '' : 's'} pendiente${alertas.length === 1 ? '' : 's'} (puedes publicar igual o corregir primero)</span>
                        </div>
                        <ul class="mb-0 ps-3 small">
                            ${alertas.slice(0, 6).map(a => `<li>${escapeHtml(a.texto)}</li>`).join('')}
                        </ul>
                    </div>
                `;
            } else {
                warnEl.style.display = 'none';
                warnEl.innerHTML = '';
            }
        }

        if (statsEl) {
            if (!remoteExists) {
                statsEl.innerHTML = `<span class="tag-chip tag-blue"><i class="fas fa-cloud-upload-alt"></i> Primera publicación en la nube</span>`;
            } else if (!diff.cambios.length) {
                statsEl.innerHTML = `<span class="tag-chip tag-slate">Sin diferencias detectadas frente a la versión publicada</span>`;
            } else {
                statsEl.innerHTML = `
                    ${diff.adds ? `<span class="tag-chip tag-green"><i class="fas fa-plus"></i> ${diff.adds} agregado${diff.adds === 1 ? '' : 's'}</span>` : ''}
                    ${diff.mods ? `<span class="tag-chip tag-amber"><i class="fas fa-pen"></i> ${diff.mods} modificado${diff.mods === 1 ? '' : 's'}</span>` : ''}
                    ${diff.dels ? `<span class="tag-chip tag-slate"><i class="fas fa-minus"></i> ${diff.dels} eliminado${diff.dels === 1 ? '' : 's'}</span>` : ''}
                `;
            }
        }

        if (listEl) {
            if (!diff.cambios.length) {
                listEl.innerHTML = `<div class="empty-state py-3"><i class="fas fa-check-circle"></i>${!remoteExists ? 'Se subirá toda la configuración actual como versión v1 en la nube.' : 'No hay cambios pendientes respecto a la versión publicada, pero puedes republicar si deseas crear un respaldo en el historial.'}</div>`;
            } else {
                listEl.innerHTML = diff.cambios.map(c => {
                    const icon = c.tipo === 'add' ? 'fa-plus-circle text-success' : (c.tipo === 'del' ? 'fa-minus-circle text-danger' : 'fa-pen-circle text-warning');
                    return `
                        <div class="diff-row is-${c.tipo}">
                            <i class="fas ${icon} mt-1"></i>
                            <div>
                                <span class="fw-bold me-1">[${escapeHtml(c.cat)}]</span>
                                <span>${escapeHtml(c.texto)}</span>
                            </div>
                        </div>
                    `;
                }).join('');
            }
        }

        if (noteEl) {
            noteEl.value = diff.resumenCorto;
        }

        if (modalPublicarBs) modalPublicarBs.show();
        else ejecutarPublicacionFirebase(diff.resumenCorto);
    }

    // ==================== PUBLICAR / DESCARTAR / RESPALDO ====================
    async function ejecutarPublicacionFirebase(resumenNota = '') {
        if (!configDraft || !window.SUPERVISION_FB) return;
        if (modalPublicarBs) modalPublicarBs.hide();
        const btnPub = document.getElementById('btnPublicarFirebase');
        if (btnPub) btnPub.disabled = true;
        showOverlay('Guardando configuración en la nube...');

        try {
            const actor = sesionActual?.displayName || sesionActual?.supervisor || sesionActual?.email || 'Administrador';
            const res = await window.SUPERVISION_FB.guardarConfigEditor(configDraft, actor, resumenNota);
            remoteExists = true;
            remoteMeta = {
                version: res.version,
                updatedBy: res.updatedBy,
                updatedAtMs: res.updatedAtMs
            };
            configDraft = window.SUPERVISION_CATALOGOS.getConfigActual();
            configSnapshotRemoto = deepClone(configDraft);
            reiniciarHistorialUndo();
            marcarCambios(false, { skipHistory: true });
            renderTodo();
            hideOverlay();
            await Swal.fire({
                icon: 'success',
                title: 'Configuración publicada',
                text: `Versión v${res.version} publicada y respaldada en el historial en la nube.`,
                confirmButtonColor: '#2563eb'
            });
        } catch (err) {
            hideOverlay();
            console.error('Error publicando configuración:', err);
            Swal.fire({
                icon: 'error',
                title: 'No se pudo publicar',
                text: err?.message || 'Ocurrió un error al publicar la configuración en la nube.',
                confirmButtonColor: '#2563eb'
            });
        } finally {
            if (btnPub) btnPub.disabled = false;
        }
    }

    async function descartarCambios() {
        if (!hasUnsavedChanges) return;
        const conf = await Swal.fire({
            icon: 'warning',
            title: '¿Descartar cambios sin publicar?',
            text: 'Se revertirá todo a la última versión guardada.',
            showCancelButton: true,
            confirmButtonText: 'Sí, descartar',
            cancelButtonText: 'Cancelar',
            confirmButtonColor: '#dc2626'
        });
        if (!conf.isConfirmed) return;
        configDraft = deepClone(configSnapshotRemoto);
        marcarCambios(false);
        renderTodo();
        toast('info', 'Cambios descartados');
    }

    function exportarRespaldoJson() {
        if (!configDraft) return;
        const normalizada = window.SUPERVISION_CATALOGOS.normalizarConfig(configDraft);
        const blob = new Blob([JSON.stringify(normalizada, null, 2)], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        const fecha = new Date().toISOString().slice(0, 10);
        a.href = url;
        a.download = `supervision-config-${fecha}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        toast('success', 'Respaldo JSON descargado');
    }

    function manejarImportarJson(file) {
        if (!file) return;
        const reader = new FileReader();
        reader.onload = async (ev) => {
            try {
                const parsed = JSON.parse(String(ev.target.result || ''));
                if (!parsed || typeof parsed !== 'object' || (!parsed.proyectos && !parsed.pages)) {
                    throw new Error('El archivo no tiene el formato de configuración válido.');
                }
                const normalizada = window.SUPERVISION_CATALOGOS.normalizarConfig(parsed);
                const conf = await Swal.fire({
                    icon: 'question',
                    title: '¿Cargar respaldo JSON?',
                    text: 'Se cargará en el editor para que puedas revisarlo antes de publicar.',
                    showCancelButton: true,
                    confirmButtonText: 'Cargar en editor',
                    cancelButtonText: 'Cancelar',
                    confirmButtonColor: '#2563eb'
                });
                if (!conf.isConfirmed) return;
                configDraft = normalizada;
                marcarCambios(true);
                renderTodo();
                toast('success', 'Respaldo cargado. Recuerda publicar los cambios.');
            } catch (err) {
                Swal.fire({
                    icon: 'error',
                    title: 'Archivo inválido',
                    text: err?.message || 'No se pudo leer el JSON seleccionado.'
                });
            }
        };
        reader.readAsText(file);
    }

    async function restaurarValoresBase() {
        const conf = await Swal.fire({
            icon: 'warning',
            title: '¿Restaurar configuración inicial?',
            html: 'Esto reemplazará tu borrador actual por los proyectos, páginas, preguntas y filtros iniciales del sistema.<br><br><small class="text-muted">Para evitar accidentes, escribe la palabra <strong>RESTAURAR</strong> abajo. (No afecta a los supervisores hasta que presiones "Publicar cambios".)</small>',
            input: 'text',
            inputPlaceholder: 'Escribe RESTAURAR para confirmar',
            showCancelButton: true,
            confirmButtonText: 'Restaurar',
            cancelButtonText: 'Cancelar',
            confirmButtonColor: '#dc2626',
            inputValidator: (v) => {
                if (String(v || '').trim().toUpperCase() !== 'RESTAURAR') {
                    return 'Debes escribir exactamente la palabra RESTAURAR.';
                }
            }
        });
        if (!conf.isConfirmed) return;
        configDraft = window.SUPERVISION_CATALOGOS.getDefaults();
        marcarCambios(true);
        renderTodo();
        toast('info', 'Configuración inicial cargada en borrador. Puedes presionar Deshacer si cambias de idea.');
    }

    // ==================== TAB 1: PROYECTOS Y UBICACIONES ====================
    function renderProyectos() {
        const cont = document.getElementById('listaProyectos');
        if (!cont) return;
        const filtro = (document.getElementById('buscarProyectoInput')?.value || '').trim().toLowerCase();
        const proyectos = getProyectosOrdenados().filter(p => !filtro || p.toLowerCase().includes(filtro));

        if (!proyectos.length) {
            cont.innerHTML = `<div class="empty-state"><i class="fas fa-building"></i>No hay proyectos que coincidan.</div>`;
            renderUbicaciones();
            return;
        }

        if (selectedProject && !configDraft.proyectos[selectedProject]) {
            selectedProject = '';
        }
        if (!selectedProject && proyectos.length) {
            selectedProject = proyectos[0];
        }

        cont.innerHTML = proyectos.map(p => {
            const ubis = configDraft.proyectos[p] || [];
            const isSel = p === selectedProject;
            const pEsc = escapeHtml(p);
            const reglasCount = getReglasFiltroProyecto(p).length;
            return `
                <div class="item-row selectable ${isSel ? 'selected' : ''}" data-select-proyecto="${pEsc}">
                    <div class="item-main">
                        <div class="item-text">
                            <div class="item-title">${pEsc}</div>
                            <div class="item-meta">
                                <span class="tag-chip tag-blue">${ubis.length} ubicaci${ubis.length === 1 ? 'ón' : 'ones'}</span>
                                ${reglasCount > 0 ? `<span class="tag-chip tag-amber">${reglasCount} filtro${reglasCount === 1 ? '' : 's'}</span>` : ''}
                            </div>
                        </div>
                    </div>
                    <div class="item-actions">
                        <button type="button" class="btn-icon" data-rename-proyecto="${pEsc}" title="Renombrar proyecto">
                            <i class="fas fa-pen"></i>
                        </button>
                        <button type="button" class="btn-icon danger" data-delete-proyecto="${pEsc}" title="Eliminar proyecto">
                            <i class="fas fa-trash"></i>
                        </button>
                    </div>
                </div>
            `;
        }).join('');

        renderUbicaciones();
    }

    function renderUbicaciones() {
        const empty = document.getElementById('panelUbicacionesEmpty');
        const content = document.getElementById('panelUbicacionesContent');
        const titulo = document.getElementById('tituloUbicaciones');
        const lista = document.getElementById('listaUbicaciones');
        if (!empty || !content || !titulo || !lista) return;

        if (!selectedProject || !configDraft.proyectos[selectedProject]) {
            selectedLocation = '';
            titulo.textContent = '2. Ubicaciones';
            empty.style.display = 'block';
            content.style.display = 'none';
            sincronizarSubUbicacionesConCascada();
            return;
        }

        titulo.textContent = `2. ${selectedProject}`;
        empty.style.display = 'none';
        content.style.display = 'block';

        const ubis = configDraft.proyectos[selectedProject] || [];
        if (selectedLocation && !ubis.includes(selectedLocation)) {
            selectedLocation = '';
        }
        if (!selectedLocation && ubis.length) {
            selectedLocation = ubis[0];
        }

        if (!ubis.length) {
            lista.innerHTML = `<div class="empty-state"><i class="fas fa-map-marker-alt"></i>Este proyecto usa el nombre general sin ubicaciones. Agrega una arriba si aplica.</div>`;
            sincronizarSubUbicacionesConCascada();
            return;
        }

        lista.innerHTML = ubis.map((u, idx) => {
            const subCount = getSubUbicacionesDe(selectedProject, u).length;
            const uEsc = escapeHtml(u);
            const isSel = u === selectedLocation;
            return `
                <div class="item-row selectable item-row-stacked ${isSel ? 'selected' : ''}" data-select-ubicacion="${uEsc}">
                    <div class="item-main">
                        <span class="order-num">${idx + 1}</span>
                        <div class="item-text">
                            <div class="item-title">${uEsc}</div>
                        </div>
                    </div>
                    <div class="item-row-footer">
                        <div class="item-meta">
                            ${subCount > 0 ? `<span class="tag-chip tag-purple">${subCount} sub-ubic.</span>` : ''}
                        </div>
                        <div class="item-actions">
                            <button type="button" class="btn-chip-action" data-goto-filtro-ubi="${uEsc}" title="Elegir qué páginas aparecen en esta ubicación">
                                <i class="fas fa-sliders-h"></i><span>Páginas</span>
                            </button>
                            <button type="button" class="btn-icon" data-rename-ubicacion="${uEsc}" title="Cambiar nombre">
                                <i class="fas fa-pen"></i>
                            </button>
                            <button type="button" class="btn-icon danger" data-delete-ubicacion="${uEsc}" title="Eliminar ubicación">
                                <i class="fas fa-trash"></i>
                            </button>
                        </div>
                    </div>
                </div>
            `;
        }).join('');

        sincronizarSubUbicacionesConCascada();
    }

    function sincronizarSubUbicacionesConCascada() {
        const selProy = document.getElementById('subProyectoSelect');
        const selUbi = document.getElementById('subUbicacionSelect');
        if (!selProy || !selUbi) return;
        const proyectos = getProyectosOrdenados();
        selProy.innerHTML = `<option value="">-- Selecciona proyecto --</option>` +
            proyectos.map(p => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`).join('');
        selProy.value = (selectedProject && configDraft.proyectos[selectedProject]) ? selectedProject : '';

        const ubis = (selectedProject && configDraft.proyectos[selectedProject]) ? configDraft.proyectos[selectedProject] : [];
        selUbi.innerHTML = `<option value="">-- Selecciona ubicación --</option>` +
            ubis.map(u => `<option value="${escapeHtml(u)}">${escapeHtml(u)}</option>`).join('');
        selUbi.value = (selectedLocation && ubis.includes(selectedLocation)) ? selectedLocation : '';

        renderListaSubUbicacionesActual();
    }

    async function agregarProyecto() {
        const { value: nombre } = await Swal.fire({
            title: 'Nuevo proyecto',
            input: 'text',
            inputLabel: 'Nombre del proyecto',
            inputPlaceholder: 'Ej. GRUPO FLORES, PLAZA CENTRAL...',
            showCancelButton: true,
            confirmButtonText: 'Crear proyecto',
            cancelButtonText: 'Cancelar',
            confirmButtonColor: '#2563eb',
            inputValidator: (v) => {
                const lim = String(v || '').trim();
                if (!lim) return 'Escribe un nombre válido.';
                if (configDraft.proyectos[lim]) return 'Ya existe un proyecto con ese nombre.';
            }
        });
        if (!nombre) return;
        const clean = nombre.trim();
        configDraft.proyectos[clean] = [];
        selectedProject = clean;
        marcarCambios(true);
        renderTodo();
        toast('success', `Proyecto "${clean}" creado`);
    }

    async function renombrarProyecto(oldName) {
        const { value: newName } = await Swal.fire({
            title: 'Renombrar proyecto',
            input: 'text',
            inputValue: oldName,
            inputLabel: 'Nuevo nombre (actualizará sub-ubicaciones, filtros y listas)',
            showCancelButton: true,
            confirmButtonText: 'Guardar',
            cancelButtonText: 'Cancelar',
            confirmButtonColor: '#2563eb',
            inputValidator: (v) => {
                const lim = String(v || '').trim();
                if (!lim) return 'Escribe un nombre válido.';
                if (lim !== oldName && configDraft.proyectos[lim]) return 'Ya existe un proyecto con ese nombre.';
            }
        });
        if (!newName) return;
        const clean = newName.trim();
        if (clean === oldName) return;

        configDraft.proyectos[clean] = configDraft.proyectos[oldName];
        delete configDraft.proyectos[oldName];

        if (configDraft.subUbicaciones[oldName]) {
            configDraft.subUbicaciones[clean] = configDraft.subUbicaciones[oldName];
            delete configDraft.subUbicaciones[oldName];
        }
        if (configDraft.filtros[oldName]) {
            configDraft.filtros[clean] = configDraft.filtros[oldName];
            delete configDraft.filtros[oldName];
        }
        if (configDraft.listasEspecificas[oldName]) {
            configDraft.listasEspecificas[clean] = configDraft.listasEspecificas[oldName];
            delete configDraft.listasEspecificas[oldName];
        }

        if (selectedProject === oldName) selectedProject = clean;
        marcarCambios(true);
        renderTodo();
        toast('success', `Proyecto renombrado a "${clean}"`);
    }

    async function eliminarProyecto(name) {
        const ubisCount = (configDraft.proyectos[name] || []).length;
        const subCount = Object.values(configDraft.subUbicaciones[name] || {}).reduce((acc, a) => acc + (Array.isArray(a) ? a.length : 0), 0);
        const filtCount = getReglasFiltroProyecto(name).length;
        const listCount = Object.keys(configDraft.listasEspecificas[name] || {}).length;
        const conf = await Swal.fire({
            icon: 'warning',
            title: `¿Eliminar el proyecto "${name}"?`,
            html: `También se quitarán: <strong>${ubisCount}</strong> ubicación(es), <strong>${subCount}</strong> sub-ubicación(es), <strong>${filtCount}</strong> regla(s) de filtro y <strong>${listCount}</strong> lista(s).<br><small class="text-muted">Si te equivocas, siempre puedes presionar el botón <strong>Deshacer</strong>.</small>`,
            showCancelButton: true,
            confirmButtonText: 'Sí, eliminar',
            cancelButtonText: 'Cancelar',
            confirmButtonColor: '#dc2626'
        });
        if (!conf.isConfirmed) return;

        delete configDraft.proyectos[name];
        delete configDraft.subUbicaciones[name];
        delete configDraft.filtros[name];
        delete configDraft.listasEspecificas[name];
        if (selectedProject === name) selectedProject = '';
        marcarCambios(true);
        renderTodo();
        toast('info', `Proyecto "${name}" eliminado (puedes deshacer)`);
    }

    function agregarUbicacion(e) {
        e.preventDefault();
        if (!selectedProject || !configDraft.proyectos[selectedProject]) return;
        const input = document.getElementById('inputNuevaUbicacion');
        const nombre = String(input?.value || '').trim();
        if (!nombre) return;

        const lista = configDraft.proyectos[selectedProject];
        if (lista.some(u => u.toLowerCase() === nombre.toLowerCase())) {
            toast('warning', 'Esa ubicación ya existe en este proyecto');
            return;
        }
        lista.push(nombre);
        lista.sort((a, b) => a.localeCompare(b, 'es'));
        if (input) input.value = '';
        marcarCambios(true);
        renderTodo();
        toast('success', `Ubicación "${nombre}" agregada`);
    }

    async function renombrarUbicacion(oldUbi) {
        if (!selectedProject) return;
        const { value: newUbi } = await Swal.fire({
            title: 'Renombrar ubicación',
            input: 'text',
            inputValue: oldUbi,
            inputLabel: `Proyecto: ${selectedProject}`,
            showCancelButton: true,
            confirmButtonText: 'Guardar',
            cancelButtonText: 'Cancelar',
            confirmButtonColor: '#2563eb',
            inputValidator: (v) => {
                const lim = String(v || '').trim();
                if (!lim) return 'Escribe un nombre válido.';
                const lista = configDraft.proyectos[selectedProject] || [];
                if (lim !== oldUbi && lista.some(u => u.toLowerCase() === lim.toLowerCase())) {
                    return 'Esa ubicación ya existe en este proyecto.';
                }
            }
        });
        if (!newUbi) return;
        const clean = newUbi.trim();
        if (clean === oldUbi) return;

        const lista = configDraft.proyectos[selectedProject];
        const idx = lista.indexOf(oldUbi);
        if (idx >= 0) {
            lista[idx] = clean;
            lista.sort((a, b) => a.localeCompare(b, 'es'));
        }

        // Cascada en subUbicaciones
        if (configDraft.subUbicaciones[selectedProject] && configDraft.subUbicaciones[selectedProject][oldUbi]) {
            configDraft.subUbicaciones[selectedProject][clean] = configDraft.subUbicaciones[selectedProject][oldUbi];
            delete configDraft.subUbicaciones[selectedProject][oldUbi];
        }

        // Cascada en filtros (array de reglas)
        const reglas = getReglasFiltroProyecto(selectedProject);
        reglas.forEach(r => {
            if (Array.isArray(r.ubicaciones)) {
                r.ubicaciones = r.ubicaciones.map(u => u === oldUbi ? clean : u);
            }
        });

        // Cascada en listasEspecificas
        if (configDraft.listasEspecificas[selectedProject]) {
            const lObj = configDraft.listasEspecificas[selectedProject];
            Object.keys(lObj).forEach(k => {
                if (k === oldUbi) {
                    lObj[clean] = lObj[k];
                    delete lObj[k];
                } else if (k.startsWith(oldUbi + '||')) {
                    const nuevoK = clean + '||' + k.slice(oldUbi.length + 2);
                    lObj[nuevoK] = lObj[k];
                    delete lObj[k];
                }
            });
        }

        marcarCambios(true);
        renderTodo();
        toast('success', `Ubicación renombrada a "${clean}"`);
    }

    async function eliminarUbicacion(ubi) {
        if (!selectedProject) return;
        const subCount = getSubUbicacionesDe(selectedProject, ubi).length;
        const filtCount = getReglasFiltroProyecto(selectedProject).filter(r => Array.isArray(r.ubicaciones) && r.ubicaciones.includes(ubi)).length;
        const listCount = Object.keys(configDraft.listasEspecificas[selectedProject] || {}).filter(k => k === ubi || k.startsWith(ubi + '||')).length;
        const conf = await Swal.fire({
            icon: 'warning',
            title: `¿Eliminar "${ubi}"?`,
            html: `Se quitarán también: <strong>${subCount}</strong> sub-ubicación(es), <strong>${filtCount}</strong> filtro(s) y <strong>${listCount}</strong> lista(s) de este lugar.<br><small class="text-muted">Puedes revertirlo en cualquier momento con el botón <strong>Deshacer</strong>.</small>`,
            showCancelButton: true,
            confirmButtonText: 'Sí, eliminar',
            cancelButtonText: 'Cancelar',
            confirmButtonColor: '#dc2626'
        });
        if (!conf.isConfirmed) return;

        configDraft.proyectos[selectedProject] = (configDraft.proyectos[selectedProject] || []).filter(u => u !== ubi);

        if (configDraft.subUbicaciones[selectedProject]) {
            delete configDraft.subUbicaciones[selectedProject][ubi];
            if (!Object.keys(configDraft.subUbicaciones[selectedProject]).length) {
                delete configDraft.subUbicaciones[selectedProject];
            }
        }
        if (Array.isArray(configDraft.filtros[selectedProject])) {
            configDraft.filtros[selectedProject] = configDraft.filtros[selectedProject]
                .map(r => {
                    if (Array.isArray(r.ubicaciones)) {
                        const rest = r.ubicaciones.filter(u => u !== ubi);
                        return rest.length ? { ...r, ubicaciones: rest } : null;
                    }
                    return r;
                })
                .filter(Boolean);
            if (!configDraft.filtros[selectedProject].length) {
                delete configDraft.filtros[selectedProject];
            }
        }
        if (configDraft.listasEspecificas[selectedProject]) {
            Object.keys(configDraft.listasEspecificas[selectedProject]).forEach(k => {
                if (k === ubi || k.startsWith(ubi + '||')) delete configDraft.listasEspecificas[selectedProject][k];
            });
            if (!Object.keys(configDraft.listasEspecificas[selectedProject]).length) {
                delete configDraft.listasEspecificas[selectedProject];
            }
        }

        marcarCambios(true);
        renderTodo();
        toast('info', `Ubicación "${ubi}" eliminada`);
    }

    // ==================== TAB 2: SUB-UBICACIONES ====================
    function renderSubUbicacionesTab() {
        const selProy = document.getElementById('subProyectoSelect');
        const selUbi = document.getElementById('subUbicacionSelect');
        if (!selProy || !selUbi) return;

        const prevProy = selProy.value;
        const prevUbi = selUbi.value;
        const proyectos = getProyectosOrdenados();

        selProy.innerHTML = `<option value="">-- Selecciona proyecto --</option>` +
            proyectos.map(p => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`).join('');

        if (prevProy && configDraft.proyectos[prevProy]) {
            selProy.value = prevProy;
        } else if (selectedProject && configDraft.proyectos[selectedProject]) {
            selProy.value = selectedProject;
        }

        actualizarSelectUbicacionSub(prevUbi);
        renderResumenSubUbicaciones();
    }

    function actualizarSelectUbicacionSub(preferUbi = '') {
        const selProy = document.getElementById('subProyectoSelect');
        const selUbi = document.getElementById('subUbicacionSelect');
        const proy = selProy?.value || '';
        const ubis = (proy && configDraft.proyectos[proy]) ? configDraft.proyectos[proy] : [];

        selUbi.innerHTML = `<option value="">-- Selecciona ubicación --</option>` +
            ubis.map(u => `<option value="${escapeHtml(u)}">${escapeHtml(u)}</option>`).join('');

        if (preferUbi && ubis.includes(preferUbi)) {
            selUbi.value = preferUbi;
        }
        renderListaSubUbicacionesActual();
    }

    function renderListaSubUbicacionesActual() {
        const proy = document.getElementById('subProyectoSelect')?.value || '';
        const ubi = document.getElementById('subUbicacionSelect')?.value || '';
        const panel = document.getElementById('panelSubUbiEditor');
        const empty = document.getElementById('panelSubUbiEmpty');
        const tituloCol = document.getElementById('tituloSubUbicacionesCol');
        const btnAZ = document.getElementById('btnOrdenarSubUbiAZ');
        const cont = document.getElementById('listaSubUbicacionesActual');
        if (!panel || !cont) return;

        if (!proy || !ubi) {
            panel.style.display = 'none';
            if (empty) empty.style.display = 'block';
            if (btnAZ) btnAZ.style.display = 'none';
            if (tituloCol) tituloCol.textContent = '3. Sub-Ubicaciones';
            return;
        }
        panel.style.display = 'block';
        if (empty) empty.style.display = 'none';
        if (tituloCol) tituloCol.textContent = `3. ${ubi}`;

        const subs = getSubUbicacionesDe(proy, ubi);
        if (btnAZ) btnAZ.style.display = subs.length > 1 ? 'inline-flex' : 'none';
        if (!subs.length) {
            cont.innerHTML = `<div class="empty-state"><i class="fas fa-sitemap"></i>Sin sub-ubicaciones en esta ubicación. Agrega una arriba si necesitas dividirla.</div>`;
            return;
        }

        const reglasProy = getReglasFiltroProyecto(proy);
        cont.innerHTML = subs.map((s, idx) => {
            const sEsc = escapeHtml(s);
            const reglaSub = reglasProy.find(r =>
                Array.isArray(r.ubicaciones) && r.ubicaciones.includes(ubi) &&
                Array.isArray(r.subUbicaciones) && r.subUbicaciones.includes(s)
            );
            const pagCount = reglaSub && Array.isArray(reglaSub.paginas) ? reglaSub.paginas.length : 0;
            const badgeFiltro = reglaSub
                ? `<span class="tag-chip tag-purple"><i class="fas fa-filter"></i> ${pagCount} página${pagCount === 1 ? '' : 's'} propias</span>`
                : `<span class="tag-chip tag-slate">Usa regla general</span>`;
            return `
                <div class="item-row item-row-stacked" data-sub-idx="${idx}">
                    <div class="item-main">
                        <span class="drag-handle" title="Arrastrar"><i class="fas fa-grip-vertical"></i></span>
                        <span class="order-num">${idx + 1}</span>
                        <div class="item-text">
                            <div class="item-title">${sEsc}</div>
                        </div>
                    </div>
                    <div class="item-row-footer">
                        <div class="item-meta">${badgeFiltro}</div>
                        <div class="item-actions">
                            <button type="button" class="btn-chip-action primary-soft" data-goto-filtro-sub="${sEsc}" title="Configurar áreas visibles exclusivas para esta sub-ubicación">
                                <i class="fas fa-filter"></i><span>Áreas</span>
                            </button>
                            <button type="button" class="btn-icon" data-move-sub-up="${idx}" title="Subir" ${idx === 0 ? 'disabled' : ''}>
                                <i class="fas fa-arrow-up"></i>
                            </button>
                            <button type="button" class="btn-icon" data-move-sub-down="${idx}" title="Bajar" ${idx === subs.length - 1 ? 'disabled' : ''}>
                                <i class="fas fa-arrow-down"></i>
                            </button>
                            <button type="button" class="btn-icon" data-rename-sub="${sEsc}" title="Renombrar">
                                <i class="fas fa-pen"></i>
                            </button>
                            <button type="button" class="btn-icon danger" data-delete-sub="${sEsc}" title="Eliminar">
                                <i class="fas fa-trash"></i>
                            </button>
                        </div>
                    </div>
                </div>
            `;
        }).join('');

        if (sortableSubUbi) {
            try { sortableSubUbi.destroy(); } catch (e) {}
            sortableSubUbi = null;
        }
        if (window.Sortable && subs.length > 1) {
            sortableSubUbi = new Sortable(cont, {
                handle: '.drag-handle',
                animation: 150,
                ghostClass: 'sortable-ghost',
                onEnd: (evt) => {
                    if (evt.oldIndex === evt.newIndex) return;
                    const arr = configDraft.subUbicaciones[proy]?.[ubi];
                    if (!Array.isArray(arr)) return;
                    const [moved] = arr.splice(evt.oldIndex, 1);
                    arr.splice(evt.newIndex, 0, moved);
                    marcarCambios(true);
                    renderListaSubUbicacionesActual();
                    renderResumenSubUbicaciones();
                }
            });
        }
    }

    function renderResumenSubUbicaciones() {
        const cont = document.getElementById('resumenSubUbicaciones');
        if (!cont) return;
        const rows = [];
        Object.keys(configDraft.subUbicaciones || {}).sort((a, b) => a.localeCompare(b, 'es')).forEach(proy => {
            const pObj = configDraft.subUbicaciones[proy] || {};
            Object.keys(pObj).sort((a, b) => a.localeCompare(b, 'es')).forEach(ubi => {
                const arr = pObj[ubi];
                if (Array.isArray(arr) && arr.length) {
                    rows.push({ proy, ubi, arr });
                }
            });
        });

        if (!rows.length) {
            cont.innerHTML = `<div class="empty-state"><i class="fas fa-sitemap"></i>No hay sub-ubicaciones configuradas aún.</div>`;
            return;
        }

        cont.innerHTML = rows.map(r => {
            const pEsc = escapeHtml(r.proy);
            const uEsc = escapeHtml(r.ubi);
            const preview = r.arr.slice(0, 4).map(x => `<span class="tag-chip tag-slate">${escapeHtml(x)}</span>`).join('');
            const extra = r.arr.length > 4 ? `<span class="tag-chip tag-purple">+${r.arr.length - 4} más</span>` : '';
            return `
                <div class="item-row">
                    <div class="item-main">
                        <div class="item-text">
                            <div class="item-title">${pEsc} <i class="fas fa-angle-right mx-1 text-muted"></i> ${uEsc}</div>
                            <div class="item-meta">${preview}${extra}</div>
                        </div>
                    </div>
                    <div class="item-actions">
                        <button type="button" class="btn-icon" data-edit-sub-pair="${pEsc}||${uEsc}" title="Editar">
                            <i class="fas fa-pen"></i>
                        </button>
                        <button type="button" class="btn-icon danger" data-clear-sub-pair="${pEsc}||${uEsc}" title="Eliminar todas">
                            <i class="fas fa-trash"></i>
                        </button>
                    </div>
                </div>
            `;
        }).join('');
    }

    function agregarSubUbicacion(e) {
        e.preventDefault();
        const proy = document.getElementById('subProyectoSelect')?.value || '';
        const ubi = document.getElementById('subUbicacionSelect')?.value || '';
        const input = document.getElementById('inputNuevaSubUbicacion');
        const nombre = String(input?.value || '').trim();
        if (!proy || !ubi || !nombre) return;

        if (!configDraft.subUbicaciones[proy]) configDraft.subUbicaciones[proy] = {};
        if (!Array.isArray(configDraft.subUbicaciones[proy][ubi])) configDraft.subUbicaciones[proy][ubi] = [];

        const arr = configDraft.subUbicaciones[proy][ubi];
        if (arr.some(x => x.toLowerCase() === nombre.toLowerCase())) {
            toast('warning', 'Esa sub-ubicación ya existe');
            return;
        }
        arr.push(nombre);
        if (input) input.value = '';
        marcarCambios(true);
        renderListaSubUbicacionesActual();
        renderResumenSubUbicaciones();
        renderProyectos();
        toast('success', `Sub-ubicación "${nombre}" agregada`);
    }

    async function renombrarSubUbicacion(oldSub) {
        const proy = document.getElementById('subProyectoSelect')?.value || '';
        const ubi = document.getElementById('subUbicacionSelect')?.value || '';
        if (!proy || !ubi) return;

        const { value: newSub } = await Swal.fire({
            title: 'Renombrar sub-ubicación',
            input: 'text',
            inputValue: oldSub,
            showCancelButton: true,
            confirmButtonText: 'Guardar',
            cancelButtonText: 'Cancelar',
            confirmButtonColor: '#2563eb',
            inputValidator: (v) => {
                const lim = String(v || '').trim();
                if (!lim) return 'Escribe un nombre válido.';
                const arr = getSubUbicacionesDe(proy, ubi);
                if (lim !== oldSub && arr.some(x => x.toLowerCase() === lim.toLowerCase())) {
                    return 'Ya existe esa sub-ubicación.';
                }
            }
        });
        if (!newSub) return;
        const clean = newSub.trim();
        if (clean === oldSub) return;

        const arr = configDraft.subUbicaciones[proy]?.[ubi];
        const idx = arr ? arr.indexOf(oldSub) : -1;
        if (idx >= 0) arr[idx] = clean;

        // Cascada en filtros (array)
        const reglas = getReglasFiltroProyecto(proy);
        reglas.forEach(r => {
            if (Array.isArray(r.ubicaciones) && r.ubicaciones.includes(ubi) && Array.isArray(r.subUbicaciones)) {
                r.subUbicaciones = r.subUbicaciones.map(s => s === oldSub ? clean : s);
            }
        });

        // Cascada en listasEspecificas
        const oldKey = `${ubi}||${oldSub}`;
        const newKey = `${ubi}||${clean}`;
        if (configDraft.listasEspecificas[proy] && configDraft.listasEspecificas[proy][oldKey]) {
            configDraft.listasEspecificas[proy][newKey] = configDraft.listasEspecificas[proy][oldKey];
            delete configDraft.listasEspecificas[proy][oldKey];
        }

        marcarCambios(true);
        renderTodo();
        toast('success', `Sub-ubicación renombrada a "${clean}"`);
    }

    async function eliminarSubUbicacion(sub) {
        const proy = document.getElementById('subProyectoSelect')?.value || '';
        const ubi = document.getElementById('subUbicacionSelect')?.value || '';
        if (!proy || !ubi) return;

        const conf = await Swal.fire({
            icon: 'warning',
            title: `¿Eliminar "${sub}"?`,
            text: 'También se quitarán los filtros y listas específicas de esta sub-ubicación.',
            showCancelButton: true,
            confirmButtonText: 'Sí, eliminar',
            cancelButtonText: 'Cancelar',
            confirmButtonColor: '#dc2626'
        });
        if (!conf.isConfirmed) return;

        if (configDraft.subUbicaciones[proy] && Array.isArray(configDraft.subUbicaciones[proy][ubi])) {
            configDraft.subUbicaciones[proy][ubi] = configDraft.subUbicaciones[proy][ubi].filter(x => x !== sub);
            if (!configDraft.subUbicaciones[proy][ubi].length) delete configDraft.subUbicaciones[proy][ubi];
            if (!Object.keys(configDraft.subUbicaciones[proy]).length) delete configDraft.subUbicaciones[proy];
        }

        if (Array.isArray(configDraft.filtros[proy])) {
            configDraft.filtros[proy] = configDraft.filtros[proy]
                .map(r => {
                    if (Array.isArray(r.ubicaciones) && r.ubicaciones.includes(ubi) && Array.isArray(r.subUbicaciones)) {
                        const rest = r.subUbicaciones.filter(s => s !== sub);
                        return rest.length ? { ...r, subUbicaciones: rest } : null;
                    }
                    return r;
                })
                .filter(Boolean);
            if (!configDraft.filtros[proy].length) delete configDraft.filtros[proy];
        }

        const compKey = `${ubi}||${sub}`;
        if (configDraft.listasEspecificas[proy]) {
            delete configDraft.listasEspecificas[proy][compKey];
            if (!Object.keys(configDraft.listasEspecificas[proy]).length) delete configDraft.listasEspecificas[proy];
        }

        marcarCambios(true);
        renderTodo();
        toast('info', `Sub-ubicación "${sub}" eliminada`);
    }

    // ==================== TAB 3: PÁGINAS ====================
    function contarUsoPaginaEnFiltros(pageId) {
        let usos = 0;
        Object.keys(configDraft.filtros || {}).forEach(proy => {
            getReglasFiltroProyecto(proy).forEach(r => {
                if (Array.isArray(r.paginas) && r.paginas.includes(pageId)) usos++;
            });
        });
        return usos;
    }

    function moverPagina(index, delta) {
        const pags = configDraft.pages || [];
        const target = index + delta;
        if (index <= 0 || index >= pags.length - 1) return;
        if (target <= 0 || target >= pags.length - 1) return;
        const [moved] = pags.splice(index, 1);
        pags.splice(target, 0, moved);
        configDraft.pages = window.SUPERVISION_CATALOGOS.asegurarPaginasFijas(pags);
        marcarCambios(true);
        renderPaginas();
        renderPreguntasTab();
    }

    function renderPaginas() {
        const cont = document.getElementById('listaPaginas');
        if (!cont) return;

        const paginas = configDraft.pages || [];
        const configurables = getPaginasConfigurables().filter(p => p.areaKey);
        if (!selectedAreaKey && configurables.length) {
            selectedAreaKey = configurables[0].areaKey;
        }

        cont.innerHTML = paginas.map((p, idx) => {
            const isFixed = p.id === 'pagina-1' || p.id === 'pagina-final';
            const tipoBadge = isFixed
                ? `<span class="tag-chip tag-slate"><i class="fas fa-lock"></i> Fija</span>`
                : '';
            const qCount = p.areaKey && Array.isArray(configDraft.questions[p.areaKey])
                ? configDraft.questions[p.areaKey].length
                : 0;
            const canMoveUp = !isFixed && idx > 1;
            const canMoveDown = !isFixed && idx < paginas.length - 2;
            const isSel = !isFixed && p.areaKey && p.areaKey === selectedAreaKey;

            return `
                <div class="item-row ${isFixed ? 'fixed-page' : 'movable-page selectable'} ${isSel ? 'selected' : ''}" data-page-id="${escapeHtml(p.id)}" data-page-idx="${idx}" ${!isFixed && p.areaKey ? `data-select-page-area="${escapeHtml(p.areaKey)}"` : ''}>
                    <div class="item-main">
                        ${isFixed
                            ? `<span class="text-muted px-2" title="Página fija"><i class="fas fa-lock"></i></span>`
                            : `<span class="drag-handle" title="Arrastrar para reordenar"><i class="fas fa-grip-vertical"></i></span>`}
                        <span class="order-num">${idx + 1}</span>
                        <div class="item-text">
                            <div class="item-title">${escapeHtml(p.titulo || p.id)}</div>
                            <div class="item-meta">
                                ${tipoBadge}
                                ${!isFixed ? (qCount > 0
                                    ? `<span class="tag-chip tag-green">${qCount} preg.</span>`
                                    : `<span class="tag-chip tag-amber"><i class="fas fa-exclamation-triangle"></i> Sin preguntas</span>`) : ''}
                            </div>
                        </div>
                    </div>
                    <div class="item-actions">
                        ${!isFixed ? `
                            <button type="button" class="btn-icon" data-move-pag-up="${idx}" title="Subir página" ${canMoveUp ? '' : 'disabled'}>
                                <i class="fas fa-arrow-up"></i>
                            </button>
                            <button type="button" class="btn-icon" data-move-pag-down="${idx}" title="Bajar página" ${canMoveDown ? '' : 'disabled'}>
                                <i class="fas fa-arrow-down"></i>
                            </button>
                            <button type="button" class="btn-icon" data-edit-pagina="${idx}" title="Editar página">
                                <i class="fas fa-pen"></i>
                            </button>
                            <button type="button" class="btn-icon" data-dup-pagina="${idx}" title="Duplicar página">
                                <i class="fas fa-copy"></i>
                            </button>
                            <button type="button" class="btn-icon danger" data-del-pagina="${idx}" title="Eliminar página">
                                <i class="fas fa-trash"></i>
                            </button>
                        ` : ''}
                    </div>
                </div>
            `;
        }).join('');

        if (sortablePaginas) {
            try { sortablePaginas.destroy(); } catch (e) {}
            sortablePaginas = null;
        }
        if (window.Sortable) {
            sortablePaginas = new Sortable(cont, {
                handle: '.drag-handle',
                draggable: '.movable-page',
                animation: 160,
                ghostClass: 'sortable-ghost',
                onMove: (evt) => {
                    if (evt.related && evt.related.classList.contains('fixed-page')) {
                        const relId = evt.related.getAttribute('data-page-id');
                        if (relId === 'pagina-1' && !evt.willInsertAfter) return false;
                        if (relId === 'pagina-final' && evt.willInsertAfter) return false;
                    }
                    return true;
                },
                onEnd: () => {
                    const orderedIds = Array.from(cont.querySelectorAll('[data-page-id]'))
                        .map(el => el.getAttribute('data-page-id'));
                    const byId = new Map(configDraft.pages.map(p => [p.id, p]));
                    const nuevas = orderedIds.map(id => byId.get(id)).filter(Boolean);
                    configDraft.pages = window.SUPERVISION_CATALOGOS.asegurarPaginasFijas(nuevas);
                    marcarCambios(true);
                    renderPaginas();
                    renderPreguntasTab();
                }
            });
        }
    }

    function setTipoModalPagina() {
        const hid = document.getElementById('pagTipoSelect');
        if (hid) hid.value = 'multiple';
        actualizarPreviewModalPagina();
    }

    function actualizarPreviewModalPagina() {
        const titulo = String(document.getElementById('pagTituloInput')?.value || '').trim();
        const nombreItemRaw = String(document.getElementById('pagNombreItemInput')?.value || '').trim();

        const nombreItemWrap = document.getElementById('pagNombreItemWrap');
        if (nombreItemWrap) nombreItemWrap.style.display = 'block';

        const prevChip = document.getElementById('pagBotonSupervisorPreview');
        if (prevChip) {
            const label = nombreItemRaw || titulo || 'Elemento';
            prevChip.innerHTML = `<i class="fas fa-mobile-screen-button"></i><span>En modo múltiple verá: <strong>Guardar ${escapeHtml(label)}</strong></span>`;
        }
    }

    function abrirModalPagina(index = -1) {
        const isEdit = index >= 0 && configDraft.pages[index];
        document.getElementById('editPaginaIndex').value = String(index);
        document.getElementById('modalPaginaTitle').textContent = isEdit ? 'Editar página' : 'Nueva página';

        const p = isEdit ? configDraft.pages[index] : { titulo: '', tipo: 'multiple', id: '', areaKey: '', nombreItem: '' };
        document.getElementById('pagTituloInput').value = p.titulo || '';
        document.getElementById('pagNombreItemInput').value = p.nombreItem || '';
        setTipoModalPagina();

        modalPaginaBs?.show();
    }

    function construirObjetoPagina({ id, titulo, areaKey, nombreItem, orden }) {
        const nom = String(nombreItem || '').trim() || String(titulo || 'Elemento').trim();
        return {
            id,
            tipo: 'multiple',
            titulo,
            orden: orden || 2,
            areaKey,
            preguntaToggle: `¿Desea calificar: ${titulo}?`,
            nombreItem: nom,
            inputPlaceholder: `Número/Nombre de ${nom}`,
            previewId: `preview-${areaKey}`,
            icono: 'fa-check-circle',
            fotosRequeridas: true
        };
    }

    function guardarModalPagina(e) {
        e.preventDefault();
        const editIdx = parseInt(document.getElementById('editPaginaIndex')?.value || '-1', 10);
        const titulo = String(document.getElementById('pagTituloInput')?.value || '').trim();
        const tipo = 'multiple';
        const nombreItemRaw = String(document.getElementById('pagNombreItemInput')?.value || '').trim();

        if (!titulo) return;

        let id = '';
        let areaKey = '';

        if (editIdx >= 0 && configDraft.pages[editIdx]) {
            id = configDraft.pages[editIdx].id;
            areaKey = configDraft.pages[editIdx].areaKey || areaKeyFromTitle(titulo);
        } else {
            id = 'pagina-' + (slugify(titulo) || 'area');
            areaKey = areaKeyFromTitle(titulo);
        }

        if (!id || id === 'pagina-1' || id === 'pagina-final') {
            id = 'pagina-' + (slugify(titulo) || 'area') + '-nueva';
        }
        if (!areaKey) areaKey = areaKeyFromTitle(titulo);

        if (editIdx < 0) {
            if (configDraft.pages.some(p => p.id === id)) {
                let n = 2;
                while (configDraft.pages.some(p => p.id === `${id}-${n}`)) n++;
                id = `${id}-${n}`;
            }
            if (configDraft.pages.some(p => p.areaKey === areaKey)) {
                let n = 2;
                while (configDraft.pages.some(p => p.areaKey === `${areaKey}_${n}`)) n++;
                areaKey = `${areaKey}_${n}`;
            }
        }

        const nuevaPag = construirObjetoPagina({
            id,
            titulo,
            tipo,
            areaKey,
            nombreItem: nombreItemRaw,
            orden: editIdx >= 0 ? (editIdx + 1) : configDraft.pages.length
        });

        if (editIdx >= 0 && configDraft.pages[editIdx]) {
            const prev = configDraft.pages[editIdx];
            configDraft.pages[editIdx] = nuevaPag;

            // Cascada si cambió id (en filtros)
            if (prev.id !== id) {
                Object.keys(configDraft.filtros || {}).forEach(proy => {
                    getReglasFiltroProyecto(proy).forEach(r => {
                        if (Array.isArray(r.paginas)) {
                            r.paginas = r.paginas.map(pid => pid === prev.id ? id : pid);
                        }
                    });
                });
            }
            // Cascada si cambió areaKey (en preguntas y listasEspecificas)
            if (prev.areaKey && prev.areaKey !== areaKey) {
                if (configDraft.questions[prev.areaKey]) {
                    configDraft.questions[areaKey] = configDraft.questions[prev.areaKey];
                    delete configDraft.questions[prev.areaKey];
                }
                Object.values(configDraft.listasEspecificas || {}).forEach(pObj => {
                    Object.values(pObj || {}).forEach(destObj => {
                        if (destObj && destObj[prev.areaKey] !== undefined) {
                            destObj[areaKey] = destObj[prev.areaKey];
                            delete destObj[prev.areaKey];
                        }
                    });
                });
            }
            if (!Array.isArray(configDraft.questions[areaKey])) {
                configDraft.questions[areaKey] = [];
            }
            toast('success', `Página "${titulo}" actualizada`);
        } else {
            const finalIdx = configDraft.pages.findIndex(p => p.id === 'pagina-final');
            if (finalIdx >= 0) {
                configDraft.pages.splice(finalIdx, 0, nuevaPag);
            } else {
                configDraft.pages.push(nuevaPag);
            }
            if (!Array.isArray(configDraft.questions[areaKey])) {
                configDraft.questions[areaKey] = [];
            }
            toast('success', `Página "${titulo}" agregada`);
        }

        configDraft.pages = window.SUPERVISION_CATALOGOS.asegurarPaginasFijas(configDraft.pages);
        marcarCambios(true);
        modalPaginaBs?.hide();
        renderTodo();
    }

    function duplicarPagina(index) {
        const orig = configDraft.pages[index];
        if (!orig || orig.id === 'pagina-1' || orig.id === 'pagina-final') return;

        let n = 2;
        while (configDraft.pages.some(p => p.id === `${orig.id}-${n}`)) n++;
        const newId = `${orig.id}-${n}`;

        let aN = 2;
        const baseArea = orig.areaKey || areaKeyFromTitle(orig.titulo);
        while (configDraft.pages.some(p => p.areaKey === `${baseArea}_${aN}`)) aN++;
        const newArea = `${baseArea}_${aN}`;

        const copia = construirObjetoPagina({
            id: newId,
            titulo: `${orig.titulo} (Copia)`,
            tipo: 'multiple',
            areaKey: newArea,
            nombreItem: orig.nombreItem || '',
            orden: index + 2
        });

        configDraft.pages.splice(index + 1, 0, copia);
        configDraft.pages = window.SUPERVISION_CATALOGOS.asegurarPaginasFijas(configDraft.pages);
        configDraft.questions[newArea] = deepClone(configDraft.questions[orig.areaKey] || []);
        marcarCambios(true);
        renderTodo();
        toast('success', `Página duplicada como "${copia.titulo}"`);
    }

    async function eliminarPagina(index) {
        const p = configDraft.pages[index];
        if (!p || p.id === 'pagina-1' || p.id === 'pagina-final') return;

        const qCount = (configDraft.questions[p.areaKey] || []).length;
        const usosFiltro = contarUsoPaginaEnFiltros(p.id);
        const conf = await Swal.fire({
            icon: 'warning',
            title: `¿Eliminar la página "${p.titulo}"?`,
            html: `Esta página tiene <strong>${qCount}</strong> pregunta(s) y está activa en <strong>${usosFiltro}</strong> regla(s) de filtro.<br><small class="text-muted">Si la borras por accidente, puedes presionar el botón <strong>Deshacer</strong>.</small>`,
            showCancelButton: true,
            confirmButtonText: 'Sí, eliminar',
            cancelButtonText: 'Cancelar',
            confirmButtonColor: '#dc2626'
        });
        if (!conf.isConfirmed) return;

        configDraft.pages.splice(index, 1);
        configDraft.pages = window.SUPERVISION_CATALOGOS.asegurarPaginasFijas(configDraft.pages);
        if (p.areaKey) delete configDraft.questions[p.areaKey];

        // Limpiar de filtros
        Object.keys(configDraft.filtros || {}).forEach(proy => {
            getReglasFiltroProyecto(proy).forEach(r => {
                if (Array.isArray(r.paginas)) {
                    r.paginas = r.paginas.filter(pid => pid !== p.id);
                }
            });
        });

        // Limpiar de listasEspecificas
        if (p.areaKey) {
            Object.keys(configDraft.listasEspecificas || {}).forEach(proy => {
                const pObj = configDraft.listasEspecificas[proy];
                Object.keys(pObj || {}).forEach(dest => {
                    if (pObj[dest]) {
                        delete pObj[dest][p.areaKey];
                        if (!Object.keys(pObj[dest]).length) delete pObj[dest];
                    }
                });
                if (!Object.keys(pObj).length) delete configDraft.listasEspecificas[proy];
            });
        }

        if (selectedAreaKey === p.areaKey) selectedAreaKey = '';
        marcarCambios(true);
        renderTodo();
        toast('info', `Página "${p.titulo}" eliminada`);
    }

    // ==================== TAB 4: PREGUNTAS ====================
    function renderPreguntasTab() {
        const sel = document.getElementById('pregAreaSelect');
        if (!sel) return;
        const paginas = getPaginasConfigurables().filter(p => p.areaKey);

        sel.innerHTML = paginas.map(p => {
            const count = Array.isArray(configDraft.questions[p.areaKey]) ? configDraft.questions[p.areaKey].length : 0;
            return `<option value="${escapeHtml(p.areaKey)}">${escapeHtml(p.titulo)} (${count} preguntas)</option>`;
        }).join('');

        if (selectedAreaKey && paginas.some(p => p.areaKey === selectedAreaKey)) {
            sel.value = selectedAreaKey;
        } else if (paginas.length) {
            selectedAreaKey = paginas[0].areaKey;
            sel.value = selectedAreaKey;
        } else {
            selectedAreaKey = '';
        }

        const pagActiva = paginas.find(p => p.areaKey === selectedAreaKey);
        const tituloEl = document.getElementById('tituloPreguntasArea');
        if (tituloEl) {
            tituloEl.textContent = pagActiva ? `Preguntas · ${pagActiva.titulo}` : 'Preguntas del área';
        }
        document.querySelectorAll('#listaPaginas [data-select-page-area]').forEach(row => {
            row.classList.toggle('selected', row.getAttribute('data-select-page-area') === selectedAreaKey);
        });

        renderListaPreguntas();
    }

    function renderListaPreguntas() {
        const cont = document.getElementById('listaPreguntas');
        if (!cont) return;
        if (!selectedAreaKey) {
            cont.innerHTML = `<div class="empty-state"><i class="fas fa-list-check"></i>No hay áreas configuradas. Crea una página primero.</div>`;
            return;
        }
        const todas = Array.isArray(configDraft.questions[selectedAreaKey]) ? configDraft.questions[selectedAreaKey] : [];
        const query = (document.getElementById('buscarPreguntaInput')?.value || '').trim().toLowerCase();
        const filtradas = todas
            .map((texto, idx) => ({ texto, idx }))
            .filter(item => !query || item.texto.toLowerCase().includes(query));

        if (!filtradas.length) {
            cont.innerHTML = `<div class="empty-state"><i class="fas fa-list-check"></i>${query ? 'No hay preguntas que coincidan con tu búsqueda.' : 'Esta área aún no tiene preguntas. Presiona "+ Nueva pregunta" para comenzar.'}</div>`;
            return;
        }

        const allowDrag = !query;
        cont.innerHTML = filtradas.map(item => `
            <div class="item-row" data-preg-idx="${item.idx}">
                <div class="item-main">
                    ${allowDrag ? `<span class="drag-handle" title="Arrastrar"><i class="fas fa-grip-vertical"></i></span>` : ''}
                    <span class="order-num">${item.idx + 1}</span>
                    <div class="item-text">
                        <div class="item-title" style="font-weight:600;">${escapeHtml(item.texto)}</div>
                    </div>
                </div>
                <div class="item-actions">
                    ${allowDrag ? `
                        <button type="button" class="btn-icon" data-move-preg-up="${item.idx}" title="Subir pregunta" ${item.idx === 0 ? 'disabled' : ''}>
                            <i class="fas fa-arrow-up"></i>
                        </button>
                        <button type="button" class="btn-icon" data-move-preg-down="${item.idx}" title="Bajar pregunta" ${item.idx === todas.length - 1 ? 'disabled' : ''}>
                            <i class="fas fa-arrow-down"></i>
                        </button>
                    ` : ''}
                    <button type="button" class="btn-icon" data-dup-preg="${item.idx}" title="Duplicar pregunta">
                        <i class="fas fa-copy"></i>
                    </button>
                    <button type="button" class="btn-icon" data-edit-preg="${item.idx}" title="Editar pregunta">
                        <i class="fas fa-pen"></i>
                    </button>
                    <button type="button" class="btn-icon danger" data-del-preg="${item.idx}" title="Eliminar pregunta">
                        <i class="fas fa-trash"></i>
                    </button>
                </div>
            </div>
        `).join('');

        if (sortablePreguntas) {
            try { sortablePreguntas.destroy(); } catch (e) {}
            sortablePreguntas = null;
        }
        if (allowDrag && window.Sortable && todas.length > 1) {
            sortablePreguntas = new Sortable(cont, {
                handle: '.drag-handle',
                animation: 150,
                ghostClass: 'sortable-ghost',
                onEnd: (evt) => {
                    if (evt.oldIndex === evt.newIndex) return;
                    const arr = configDraft.questions[selectedAreaKey];
                    if (!Array.isArray(arr)) return;
                    const [moved] = arr.splice(evt.oldIndex, 1);
                    arr.splice(evt.newIndex, 0, moved);
                    marcarCambios(true);
                    renderListaPreguntas();
                }
            });
        }
    }

    function moverPregunta(idx, delta) {
        const arr = configDraft.questions[selectedAreaKey];
        if (!Array.isArray(arr)) return;
        const target = idx + delta;
        if (target < 0 || target >= arr.length) return;
        const [moved] = arr.splice(idx, 1);
        arr.splice(target, 0, moved);
        marcarCambios(true);
        renderListaPreguntas();
    }

    function duplicarPregunta(idx) {
        const arr = configDraft.questions[selectedAreaKey];
        if (!Array.isArray(arr) || !arr[idx]) return;
        arr.splice(idx + 1, 0, arr[idx]);
        marcarCambios(true);
        renderPreguntasTab();
        renderPaginas();
        toast('success', 'Pregunta duplicada');
    }

    function agregarPreguntaRapida(e) {
        e.preventDefault();
        if (!selectedAreaKey) return;
        const inp = document.getElementById('inputQuickPregunta');
        const texto = String(inp?.value || '').trim();
        if (!texto) return;
        if (!Array.isArray(configDraft.questions[selectedAreaKey])) {
            configDraft.questions[selectedAreaKey] = [];
        }
        configDraft.questions[selectedAreaKey].push(texto);
        if (inp) inp.value = '';
        marcarCambios(true);
        renderPreguntasTab();
        renderPaginas();
        toast('success', 'Pregunta agregada');
        inp?.focus();
    }

    async function agregarVariasPreguntas() {
        if (!selectedAreaKey) return;
        const { value: bloque } = await Swal.fire({
            title: 'Pegar varias preguntas a la vez',
            input: 'textarea',
            inputLabel: 'Escribe o pega una pregunta por cada línea',
            inputPlaceholder: '¿El piso está limpio y sin manchas?\n¿Los espejos están limpios?\n¿Hay papel y jabón disponibles?',
            inputAttributes: { rows: '7' },
            showCancelButton: true,
            confirmButtonText: 'Agregar todas',
            cancelButtonText: 'Cancelar',
            confirmButtonColor: '#2563eb',
            inputValidator: (v) => {
                const lineas = String(v || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean);
                if (!lineas.length) return 'Escribe al menos una pregunta.';
            }
        });
        if (!bloque) return;
        const lineas = String(bloque).split(/\r?\n/).map(x => x.trim()).filter(Boolean);
        if (!Array.isArray(configDraft.questions[selectedAreaKey])) {
            configDraft.questions[selectedAreaKey] = [];
        }
        lineas.forEach(l => configDraft.questions[selectedAreaKey].push(l));
        marcarCambios(true);
        renderPreguntasTab();
        renderPaginas();
        toast('success', `${lineas.length} pregunta${lineas.length === 1 ? '' : 's'} agregada${lineas.length === 1 ? '' : 's'}`);
    }

    async function agregarPregunta() {
        if (!selectedAreaKey) return;
        const { value: texto } = await Swal.fire({
            title: 'Nueva pregunta',
            input: 'textarea',
            inputLabel: 'Escribe la pregunta de inspección',
            inputPlaceholder: 'Ej. ¿El piso se encuentra libre de polvo y manchas?',
            showCancelButton: true,
            confirmButtonText: 'Agregar',
            cancelButtonText: 'Cancelar',
            confirmButtonColor: '#2563eb',
            inputValidator: (v) => {
                if (!String(v || '').trim()) return 'La pregunta no puede estar vacía.';
            }
        });
        if (!texto) return;
        if (!Array.isArray(configDraft.questions[selectedAreaKey])) {
            configDraft.questions[selectedAreaKey] = [];
        }
        configDraft.questions[selectedAreaKey].push(texto.trim());
        marcarCambios(true);
        renderPreguntasTab();
        renderPaginas();
        toast('success', 'Pregunta agregada');
    }

    async function editarPregunta(idx) {
        const arr = configDraft.questions[selectedAreaKey];
        if (!Array.isArray(arr) || !arr[idx]) return;
        const { value: texto } = await Swal.fire({
            title: 'Editar pregunta',
            input: 'textarea',
            inputValue: arr[idx],
            showCancelButton: true,
            confirmButtonText: 'Guardar',
            cancelButtonText: 'Cancelar',
            confirmButtonColor: '#2563eb',
            inputValidator: (v) => {
                if (!String(v || '').trim()) return 'La pregunta no puede estar vacía.';
            }
        });
        if (!texto) return;
        arr[idx] = texto.trim();
        marcarCambios(true);
        renderListaPreguntas();
        toast('success', 'Pregunta actualizada');
    }

    async function eliminarPregunta(idx) {
        const arr = configDraft.questions[selectedAreaKey];
        if (!Array.isArray(arr) || !arr[idx]) return;
        const conf = await Swal.fire({
            icon: 'warning',
            title: '¿Eliminar pregunta?',
            text: arr[idx],
            showCancelButton: true,
            confirmButtonText: 'Sí, eliminar',
            cancelButtonText: 'Cancelar',
            confirmButtonColor: '#dc2626'
        });
        if (!conf.isConfirmed) return;
        arr.splice(idx, 1);
        marcarCambios(true);
        renderPreguntasTab();
        renderPaginas();
        toast('info', 'Pregunta eliminada (puedes deshacer)');
    }

    // ==================== TAB 5: FILTROS (ARRAYS POR PROYECTO) ====================
    let filtroModalUsuarioEditoCheckboxes = false;

    function actualizarSelectFiltroUbicacionLista() {
        const proy = document.getElementById('filtroProyectoSelect')?.value || '';
        const wrap = document.getElementById('wrapFiltroUbicacionLista');
        const selUbi = document.getElementById('filtroUbicacionFilterSelect');
        if (!wrap || !selUbi) return;

        const ubis = (proy && Array.isArray(configDraft.proyectos[proy])) ? configDraft.proyectos[proy] : [];
        if (ubis.length <= 1) {
            wrap.style.display = 'none';
            selUbi.innerHTML = '<option value="">Todas las ubicaciones</option>';
            selUbi.value = '';
            return;
        }
        const prev = selUbi.value;
        wrap.style.display = 'block';
        selUbi.innerHTML = '<option value="">Todas las ubicaciones</option>' +
            ubis.map(u => `<option value="${escapeHtml(u)}">${escapeHtml(u)}</option>`).join('');
        selUbi.value = (prev && ubis.includes(prev)) ? prev : '';
    }

    function renderFiltrosTab() {
        const sel = document.getElementById('filtroProyectoSelect');
        if (!sel) return;
        const prev = sel.value;
        const prevUbi = document.getElementById('sitioPagUbicacionSelect')?.value || '';
        const prevSub = document.getElementById('sitioPagSubUbicacionSelect')?.value || '';
        const proyectos = getProyectosOrdenados();

        sel.innerHTML = proyectos.map(p => {
            const cnt = getReglasFiltroProyecto(p).length;
            return `<option value="${escapeHtml(p)}">${escapeHtml(p)}${cnt > 0 ? ` (${cnt} regla${cnt === 1 ? '' : 's'})` : ''}</option>`;
        }).join('');

        if (prev && configDraft.proyectos[prev]) {
            sel.value = prev;
        } else if (selectedProject && configDraft.proyectos[selectedProject]) {
            sel.value = selectedProject;
        }
        actualizarSelectSitioPagUbi(prevUbi, prevSub);
        actualizarSelectFiltroUbicacionLista();
        renderListaFiltrosProyecto();
    }

    const SITIO_ALL_OPT = '__TODAS__';

    function actualizarSelectSitioPagUbi(preferUbi = '', preferSub = '') {
        const proy = document.getElementById('filtroProyectoSelect')?.value || '';
        const selUbi = document.getElementById('sitioPagUbicacionSelect');
        if (!selUbi) return;
        const ubis = (proy && Array.isArray(configDraft.proyectos[proy])) ? configDraft.proyectos[proy] : [];
        if (!ubis.length) {
            selUbi.innerHTML = `<option value="">Sin ubicaciones (aplica al proyecto)</option>`;
            selUbi.value = '';
            selUbi.disabled = true;
        } else {
            selUbi.disabled = false;
            selUbi.innerHTML = `<option value="">— Selecciona una ubicación —</option>` +
                `<option value="${SITIO_ALL_OPT}">Todas las ubicaciones (${ubis.length})</option>` +
                ubis.map(u => `<option value="${escapeHtml(u)}">${escapeHtml(u)}</option>`).join('');
            if (preferUbi === SITIO_ALL_OPT) {
                selUbi.value = SITIO_ALL_OPT;
            } else if (preferUbi) {
                const matchExact = ubis.includes(preferUbi)
                    ? preferUbi
                    : (ubis.find(x => x.trim().toLowerCase() === String(preferUbi).trim().toLowerCase()) || '');
                selUbi.value = matchExact;
            } else {
                selUbi.value = '';
            }
        }
        actualizarSelectSitioPagSub(preferSub);
    }

    function actualizarSelectSitioPagSub(preferSub = '') {
        const proy = document.getElementById('filtroProyectoSelect')?.value || '';
        const ubis = (proy && Array.isArray(configDraft.proyectos[proy])) ? configDraft.proyectos[proy] : [];
        const ubi = document.getElementById('sitioPagUbicacionSelect')?.value || '';
        const selSub = document.getElementById('sitioPagSubUbicacionSelect');
        if (!selSub) return;

        if (!ubis.length) {
            selSub.innerHTML = `<option value="">Sin sub-ubicaciones</option>`;
            selSub.value = '';
            selSub.disabled = true;
            renderChecklistPaginasSitio();
            return;
        }
        if (ubi === SITIO_ALL_OPT) {
            selSub.innerHTML = `<option value="">Todas las sub-ubicaciones</option>`;
            selSub.value = '';
            selSub.disabled = true;
            renderChecklistPaginasSitio();
            return;
        }
        if (!ubi) {
            selSub.innerHTML = `<option value="">— Selecciona una ubicación primero —</option>`;
            selSub.value = '';
            selSub.disabled = true;
            renderChecklistPaginasSitio();
            return;
        }

        const subs = getSubUbicacionesDe(proy, ubi);
        if (!subs.length) {
            selSub.innerHTML = `<option value="">Sin sub-ubicaciones</option>`;
            selSub.value = '';
            selSub.disabled = true;
        } else {
            selSub.disabled = false;
            selSub.innerHTML = `<option value="${SITIO_ALL_OPT}">Todas las sub-ubicaciones (${subs.length})</option>` +
                subs.map(s => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');
            if (preferSub && subs.includes(preferSub)) {
                selSub.value = preferSub;
            } else {
                selSub.value = SITIO_ALL_OPT;
            }
        }
        renderChecklistPaginasSitio();
    }

    function obtenerDestinoSitioPag() {
        const proy = document.getElementById('filtroProyectoSelect')?.value || '';
        const ubis = (proy && Array.isArray(configDraft.proyectos[proy])) ? configDraft.proyectos[proy] : [];
        const ubiRaw = ubis.length ? (document.getElementById('sitioPagUbicacionSelect')?.value || '') : '';
        const esTodasUbis = ubis.length > 0 && ubiRaw === SITIO_ALL_OPT;
        const ubi = esTodasUbis ? '' : ubiRaw;
        const subs = (proy && ubi) ? getSubUbicacionesDe(proy, ubi) : [];
        const subRaw = subs.length ? (document.getElementById('sitioPagSubUbicacionSelect')?.value || '') : '';
        const esTodasSubs = subs.length > 0 && subRaw === SITIO_ALL_OPT;
        const sub = esTodasSubs ? '' : subRaw;

        if (!proy) {
            return { proy: '', ubi: '', sub: '', alcance: 'proyecto', esDestinoFinal: false, faltante: 'proyecto', esTodasUbis: false, esTodasSubs: false };
        }
        if (ubis.length > 0 && !ubiRaw) {
            return { proy, ubi: '', sub: '', alcance: 'proyecto', esDestinoFinal: false, faltante: 'ubicacion', esTodasUbis: false, esTodasSubs: false };
        }
        if (esTodasUbis) {
            return { proy, ubi: '', sub: '', alcance: 'proyecto', esDestinoFinal: true, faltante: '', esTodasUbis: true, esTodasSubs: false };
        }
        if (subs.length > 0 && !subRaw) {
            return { proy, ubi, sub: '', alcance: 'ubicacion', esDestinoFinal: false, faltante: 'sububicacion', esTodasUbis: false, esTodasSubs: false };
        }
        if (esTodasSubs) {
            return { proy, ubi, sub: '', alcance: 'ubicacion', esDestinoFinal: true, faltante: '', esTodasUbis: false, esTodasSubs: true };
        }
        const alcance = sub ? 'sububicacion' : (ubi ? 'ubicacion' : 'proyecto');
        return { proy, ubi, sub, alcance, esDestinoFinal: true, faltante: '', esTodasUbis: false, esTodasSubs: false };
    }

    function obtenerDestinosHijosSitio(proy, ubi, esTodasUbis, esTodasSubs) {
        if (!proy) return [];
        if (esTodasUbis) {
            const ubis = Array.isArray(configDraft.proyectos[proy]) ? configDraft.proyectos[proy] : [];
            const hojas = [];
            ubis.forEach(u => {
                const subs = getSubUbicacionesDe(proy, u);
                if (subs.length > 0) {
                    subs.forEach(s => hojas.push({ ubi: u, sub: s }));
                } else {
                    hojas.push({ ubi: u, sub: '' });
                }
            });
            return hojas;
        }
        if (esTodasSubs && ubi) {
            return getSubUbicacionesDe(proy, ubi).map(s => ({ ubi, sub: s }));
        }
        return [];
    }

    function tieneReglasHijasEnAlcance(proy, ubi, esTodasUbis, esTodasSubs) {
        const reglas = getReglasFiltroProyecto(proy);
        if (esTodasUbis) {
            return reglas.some(r => Array.isArray(r.ubicaciones) && r.ubicaciones.length > 0);
        }
        if (esTodasSubs && ubi) {
            return reglas.some(r =>
                Array.isArray(r.ubicaciones) && r.ubicaciones.includes(ubi) &&
                Array.isArray(r.subUbicaciones) && r.subUbicaciones.length > 0
            );
        }
        return false;
    }

    function ejecutarDropSitioPendiente({ inmediato = false } = {}) {
        if (!pendingSitioDropOp) return;
        const op = pendingSitioDropOp;
        pendingSitioDropOp = null;
        if (pendingSitioDropTimer) {
            clearTimeout(pendingSitioDropTimer);
            pendingSitioDropTimer = null;
        }
        if (inmediato) {
            aplicarCambioOrdenSitio(op);
            return;
        }
        // Esperar al siguiente frame después de onEnd para que SortableJS termine
        // _nulling(), limpie el clon flotante de document.body y desenganche listeners.
        pendingSitioDropTimer = setTimeout(() => {
            pendingSitioDropTimer = null;
            aplicarCambioOrdenSitio(op);
        }, 25);
    }

    function registrarDropSitio(payload) {
        pendingSitioDropOp = {
            ...payload,
            destino: obtenerDestinoSitioPag()
        };
        // Respaldo por si algún navegador dispara onAdd/onUpdate/onRemove sin onEnd
        if (pendingSitioDropTimer) {
            clearTimeout(pendingSitioDropTimer);
            pendingSitioDropTimer = null;
        }
        pendingSitioDropTimer = setTimeout(() => {
            pendingSitioDropTimer = null;
            if (pendingSitioDropOp) {
                const op = pendingSitioDropOp;
                pendingSitioDropOp = null;
                aplicarCambioOrdenSitio(op);
            }
        }, 120);
    }

    function asegurarSortablesSitio(contActivas, contCatalogo) {
        if (!window.Sortable || !contActivas || !contCatalogo) return;

        const isCoarsePointer = Boolean(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
        // forceFallback + fallbackOnBody evita el bug de HTML5 Drag & Drop nativo de Chrome/Edge
        // donde reconstruir el DOM tras arrastrar entre contenedores con scroll congela futuros arrastres.
        const commonDragOpts = {
            forceFallback: true,
            fallbackOnBody: true,
            fallbackClass: 'sp-fallback',
            fallbackTolerance: 4,
            scroll: true,
            scrollSensitivity: 55,
            scrollSpeed: 12,
            bubbleScroll: true,
            swapThreshold: 0.65,
            ...(isCoarsePointer
                ? { handle: '.sp-drag-handle' }
                : { filter: 'button, a, input, select, .sp-card-actions', preventOnFilter: false })
        };

        const leerOrdenActualActivas = () => Array.from(contActivas.querySelectorAll('[data-page-id]'))
            .map(el => el.getAttribute('data-page-id'))
            .filter(Boolean);

        const limpiarHighlightDrag = () => {
            contActivas.classList.remove('is-drag-target');
            contCatalogo.classList.remove('is-drag-target');
        };

        if (!sortableSitioActivas || sortableSitioActivas.el !== contActivas) {
            if (sortableSitioActivas) {
                try { sortableSitioActivas.destroy(); } catch (e) {}
                sortableSitioActivas = null;
            }
            sortableSitioActivas = new Sortable(contActivas, {
                group: { name: 'sitio-paginas-builder', pull: true, put: true },
                draggable: '.sp-card',
                animation: 150,
                ghostClass: 'sp-ghost',
                chosenClass: 'sp-chosen',
                emptyInsertThreshold: 36,
                ...commonDragOpts,
                onStart: () => {
                    contCatalogo.classList.add('is-drag-target');
                },
                onAdd: (evt) => {
                    const addedId = evt.item?.getAttribute('data-page-id') || '';
                    const nuevoOrden = leerOrdenActualActivas();
                    limpiarHighlightDrag();
                    registrarDropSitio({ tipo: 'add', pageId: addedId, ordenCompleto: nuevoOrden });
                },
                onUpdate: () => {
                    const nuevoOrden = leerOrdenActualActivas();
                    limpiarHighlightDrag();
                    registrarDropSitio({ tipo: 'reorder', ordenCompleto: nuevoOrden });
                },
                onRemove: (evt) => {
                    const removedId = evt.item?.getAttribute('data-page-id') || '';
                    const nuevoOrden = leerOrdenActualActivas();
                    limpiarHighlightDrag();
                    registrarDropSitio({ tipo: 'remove', pageId: removedId, ordenCompleto: nuevoOrden });
                },
                onEnd: () => {
                    limpiarHighlightDrag();
                    ejecutarDropSitioPendiente();
                }
            });
        }

        if (!sortableSitioCatalogo || sortableSitioCatalogo.el !== contCatalogo) {
            if (sortableSitioCatalogo) {
                try { sortableSitioCatalogo.destroy(); } catch (e) {}
                sortableSitioCatalogo = null;
            }
            sortableSitioCatalogo = new Sortable(contCatalogo, {
                group: { name: 'sitio-paginas-builder', pull: true, put: true },
                draggable: '.sp-card',
                sort: false,
                animation: 150,
                ghostClass: 'sp-ghost',
                chosenClass: 'sp-chosen',
                emptyInsertThreshold: 36,
                ...commonDragOpts,
                onStart: () => {
                    contActivas.classList.add('is-drag-target');
                },
                onEnd: () => {
                    limpiarHighlightDrag();
                    ejecutarDropSitioPendiente();
                }
            });
        }
    }

    function sanitizarOrdenPaginasSitio(ids) {
        const validSet = new Set(getPaginasConfigurables().map(p => p.id));
        const res = [];
        const vistos = new Set();
        (Array.isArray(ids) ? ids : []).forEach(id => {
            if (!id || vistos.has(id) || !validSet.has(id)) return;
            vistos.add(id);
            res.push(id);
        });
        return res;
    }

    function ordenarListaSegunReferencia(listaActual, ordenReferencia) {
        const arr = sanitizarOrdenPaginasSitio(listaActual);
        const rank = new Map();
        (Array.isArray(ordenReferencia) ? ordenReferencia : []).forEach((id, i) => {
            if (!rank.has(id)) rank.set(id, i);
        });
        return arr
            .map((id, origIdx) => ({ id, r: rank.has(id) ? rank.get(id) : (10000 + origIdx) }))
            .sort((a, b) => a.r - b.r)
            .map(x => x.id);
    }

    function calcularEstadoAgregadoHijos(proy, ubi, esTodasUbis, esTodasSubs, pags) {
        const hijos = obtenerDestinosHijosSitio(proy, ubi, esTodasUbis, esTodasSubs);
        const totalHijos = hijos.length;
        const conteoPorPagina = new Map();
        pags.forEach(p => conteoPorPagina.set(p.id, 0));

        const secuenciaReferencia = [];
        const vistosRef = new Set();
        const registrarOrden = (ids) => {
            (Array.isArray(ids) ? ids : []).forEach(pid => {
                if (!vistosRef.has(pid) && conteoPorPagina.has(pid)) {
                    vistosRef.add(pid);
                    secuenciaReferencia.push(pid);
                }
            });
        };

        // Si existe regla base de proyecto o ubicación, usarla primero como guía de orden
        const baseIdx = esTodasUbis
            ? buscarReglaExactaFiltro(proy, 'proyecto', '', '')
            : buscarReglaExactaFiltro(proy, 'ubicacion', ubi, '');
        const reglas = getReglasFiltroProyecto(proy);
        if (baseIdx >= 0 && Array.isArray(reglas[baseIdx]?.paginas)) {
            registrarOrden(reglas[baseIdx].paginas);
        }

        hijos.forEach(h => {
            const sim = resolverReglaFiltroSimulador(proy, h.ubi, h.sub);
            const ids = (sim && Array.isArray(sim.paginas))
                ? sim.paginas.filter(p => p.id !== 'pagina-1' && p.id !== 'pagina-final').map(p => p.id)
                : pags.map(p => p.id);
            registrarOrden(ids);
            const setH = new Set(ids);
            setH.forEach(pid => {
                if (conteoPorPagina.has(pid)) {
                    conteoPorPagina.set(pid, conteoPorPagina.get(pid) + 1);
                }
            });
        });

        // Asegurar cualquier página restante
        pags.forEach(p => registrarOrden([p.id]));

        const activasOrdenadas = secuenciaReferencia.filter(pid => (conteoPorPagina.get(pid) || 0) > 0);
        return { hijos, totalHijos, conteoPorPagina, activasOrdenadas };
    }

    function irAPreguntasDePaginaDesdeSitio(areaKey) {
        if (!areaKey) return;
        selectedAreaKey = areaKey;
        cambiarTab('paginas');
        renderPreguntasTab();
    }

    function renderChecklistPaginasSitio() {
        const contActivas = document.getElementById('sitioPaginasActivas');
        const contCatalogo = document.getElementById('sitioPaginasCatalogo');
        const builderWrap = document.getElementById('sitioPagBuilderWrap');
        const emptyPrompt = document.getElementById('sitioPagEmptyPrompt');
        const banner = document.getElementById('sitioPagBanner');
        const bannerTxt = document.getElementById('sitioPagBannerText');
        const btnQuitar = document.getElementById('btnSitioPagQuitarRegla');
        const lblCount = document.getElementById('lblSitioPagCount');
        const lblAvailCount = document.getElementById('lblSitioPagAvailCount');
        const lblFinalStep = document.getElementById('lblSitioPagFinalStep');
        if (!contActivas || !contCatalogo) return;

        contActivas.classList.remove('is-drag-target');
        contCatalogo.classList.remove('is-drag-target');

        const { proy, ubi, sub, alcance, esDestinoFinal, faltante, esTodasUbis, esTodasSubs } = obtenerDestinoSitioPag();
        if (!proy) {
            if (builderWrap) builderWrap.style.display = 'none';
            if (emptyPrompt) {
                emptyPrompt.style.display = 'block';
                emptyPrompt.innerHTML = `<div class="empty-state"><i class="fas fa-building"></i>Crea o selecciona un proyecto primero.</div>`;
            }
            if (btnQuitar) btnQuitar.style.display = 'none';
            if (banner) banner.classList.remove('is-custom', 'is-inherited');
            if (bannerTxt) bannerTxt.textContent = 'Crea o selecciona un proyecto primero.';
            return;
        }

        if (!esDestinoFinal) {
            if (builderWrap) builderWrap.style.display = 'none';
            if (btnQuitar) btnQuitar.style.display = 'none';
            if (banner) {
                banner.classList.remove('is-custom');
                banner.classList.add('is-inherited');
            }
            if (faltante === 'ubicacion') {
                const ubisProy = Array.isArray(configDraft.proyectos[proy]) ? configDraft.proyectos[proy] : [];
                if (bannerTxt) bannerTxt.innerHTML = `<strong>${escapeHtml(proy)}</strong> tiene ${ubisProy.length} ubicaciones. Elige abajo una <strong>Ubicación</strong> o <strong>Todas las ubicaciones</strong> para organizar sus páginas.`;
                if (emptyPrompt) {
                    const quickBtns = `
                        <div class="sp-quick-sites">
                            <button type="button" class="sp-quick-site-btn is-all" data-sp-quick-ubi="${SITIO_ALL_OPT}">
                                <i class="fas fa-layer-group"></i>Todas las ubicaciones (${ubisProy.length})
                            </button>
                            ${ubisProy.map(u => `
                                <button type="button" class="sp-quick-site-btn" data-sp-quick-ubi="${escapeHtml(u)}">
                                    <i class="fas fa-map-marker-alt"></i>${escapeHtml(u)}
                                </button>
                            `).join('')}
                        </div>
                    `;
                    emptyPrompt.style.display = 'block';
                    emptyPrompt.innerHTML = `<div class="empty-state"><i class="fas fa-map-marker-alt"></i><div>Selecciona una ubicación o <strong>Todas las ubicaciones</strong> de <strong>${escapeHtml(proy)}</strong>:</div>${quickBtns}</div>`;
                }
            } else {
                if (bannerTxt) bannerTxt.innerHTML = `<strong>${escapeHtml(proy)} · ${escapeHtml(ubi)}</strong> tiene sub-ubicaciones configuradas. Selecciona una <strong>Sub-Ubicación</strong> o <strong>Todas las sub-ubicaciones</strong> arriba para organizar sus páginas.`;
                if (emptyPrompt) {
                    emptyPrompt.style.display = 'block';
                    emptyPrompt.innerHTML = `<div class="empty-state"><i class="fas fa-sitemap"></i>Selecciona una sub-ubicación o "Todas las sub-ubicaciones" de <strong>${escapeHtml(ubi)}</strong> para elegir y ordenar sus páginas.</div>`;
                }
            }
            return;
        }

        if (emptyPrompt) emptyPrompt.style.display = 'none';
        if (builderWrap) builderWrap.style.display = 'grid';

        const pags = getPaginasConfigurables();
        const pageById = new Map(pags.map(p => [p.id, p]));
        const reglas = getReglasFiltroProyecto(proy);
        const exactIdx = buscarReglaExactaFiltro(proy, alcance, ubi, sub);
        const esPersonalizado = exactIdx >= 0;
        const destinoLabel = sub
            ? `${proy} · ${ubi} · ${sub}`
            : (ubi
                ? (esTodasSubs ? `${proy} · ${ubi} (Todas las sub-ubicaciones)` : `${proy} · ${ubi}`)
                : (esTodasUbis ? `${proy} (Todas las ubicaciones)` : proy));

        const hijos = (esTodasUbis || esTodasSubs) ? obtenerDestinosHijosSitio(proy, ubi, esTodasUbis, esTodasSubs) : [];
        const tieneHijas = (esTodasUbis || esTodasSubs) && hijos.length > 0 && tieneReglasHijasEnAlcance(proy, ubi, esTodasUbis, esTodasSubs);
        const q = String(document.getElementById('buscarPaginaSitioInput')?.value || '').trim().toLowerCase();

        let activasIds = [];
        let conteoPorPagina = null;
        let totalHijos = 0;

        if (tieneHijas) {
            const agg = calcularEstadoAgregadoHijos(proy, ubi, esTodasUbis, esTodasSubs, pags);
            totalHijos = agg.totalHijos;
            conteoPorPagina = agg.conteoPorPagina;
            activasIds = agg.activasOrdenadas;

            let enTodasCount = 0;
            let parcialesCount = 0;
            activasIds.forEach(pid => {
                const c = conteoPorPagina.get(pid) || 0;
                if (c === totalHijos) enTodasCount++;
                else if (c > 0) parcialesCount++;
            });

            if (banner) {
                banner.classList.remove('is-inherited');
                banner.classList.add('is-custom');
            }
            if (bannerTxt) {
                const etiquetaTipo = esTodasSubs ? 'sub-ubicaciones' : 'ubicaciones';
                bannerTxt.innerHTML = `<strong>${escapeHtml(destinoLabel)}:</strong> existen reglas individuales. Puedes arrastrar para reordenar, agregar o quitar páginas en <strong>las ${totalHijos} ${etiquetaTipo}</strong> manteniendo las páginas propias de cada sitio.`;
            }
            if (btnQuitar) btnQuitar.style.display = 'inline-flex';
            if (lblCount) {
                lblCount.textContent = parcialesCount > 0
                    ? `${enTodasCount} en todas · ${parcialesCount} parcial${parcialesCount === 1 ? '' : 'es'}`
                    : `${enTodasCount} de ${pags.length} en todas`;
            }
        } else {
            if (esPersonalizado && Array.isArray(reglas[exactIdx]?.paginas)) {
                activasIds = sanitizarOrdenPaginasSitio(reglas[exactIdx].paginas);
            } else {
                const sim = resolverReglaFiltroSimulador(proy, ubi, sub);
                const heredadas = (sim && Array.isArray(sim.paginas))
                    ? sim.paginas.filter(p => p.id !== 'pagina-1' && p.id !== 'pagina-final').map(p => p.id)
                    : pags.map(p => p.id);
                activasIds = sanitizarOrdenPaginasSitio(heredadas);
            }

            if (banner) {
                banner.classList.remove('is-custom', 'is-inherited');
                banner.classList.add(esPersonalizado ? 'is-custom' : 'is-inherited');
            }
            if (bannerTxt) {
                if (esPersonalizado && activasIds.length === 0) {
                    bannerTxt.innerHTML = `<strong>Orden propio (sin páginas):</strong> ${escapeHtml(destinoLabel)} saltará directo de Ubicación a Comentarios Finales.`;
                } else if (esPersonalizado) {
                    bannerTxt.innerHTML = `<strong>Orden propio activo:</strong> ${escapeHtml(destinoLabel)} mostrará estas <strong>${activasIds.length}</strong> página${activasIds.length === 1 ? '' : 's'} en este orden exacto.`;
                } else {
                    bannerTxt.innerHTML = `<strong>${escapeHtml(destinoLabel)}:</strong> heredando orden base. Arrastra, reordena o agrega páginas para guardar una secuencia propia de este destino.`;
                }
            }
            if (btnQuitar) btnQuitar.style.display = esPersonalizado ? 'inline-flex' : 'none';
            if (lblCount) lblCount.textContent = `${activasIds.length} de ${pags.length} activa${activasIds.length === 1 ? '' : 's'}`;
        }

        if (lblFinalStep) {
            lblFinalStep.textContent = String(activasIds.length + 2);
        }

        const activasSet = new Set(activasIds);
        const disponibles = pags.filter(p => !activasSet.has(p.id));
        const disponiblesFiltradas = disponibles.filter(p => !q || String(p.titulo || '').toLowerCase().includes(q));

        if (lblAvailCount) {
            lblAvailCount.textContent = `${disponibles.length} disponible${disponibles.length === 1 ? '' : 's'}`;
        }

        // Render columna IZQUIERDA (activas en orden)
        if (!activasIds.length) {
            contActivas.innerHTML = `
                <div class="sp-drop-empty">
                    <i class="fas fa-arrow-left"></i>
                    <div><strong>Sin páginas asignadas aún</strong></div>
                    <div>Arrastra páginas desde el catálogo de la derecha o presiona <strong>+ Agregar</strong>.</div>
                </div>
            `;
        } else {
            contActivas.innerHTML = activasIds.map((pid, idx) => {
                const p = pageById.get(pid);
                if (!p) return '';
                const qCount = p.areaKey && Array.isArray(configDraft.questions?.[p.areaKey]) ? configDraft.questions[p.areaKey].length : 0;
                const countHijos = tieneHijas ? (conteoPorPagina.get(pid) || 0) : 0;
                const isPartial = tieneHijas && countHijos > 0 && countHijos < totalHijos;
                const metaHijos = tieneHijas
                    ? (isPartial
                        ? ` · <span class="sp-meta-warn">En ${countHijos} de ${totalHijos}</span>`
                        : ` · <span class="sp-meta-ok">En todas (${totalHijos})</span>`)
                    : '';
                const canUp = idx > 0;
                const canDown = idx < activasIds.length - 1;
                return `
                    <div class="sp-card sp-active-item ${isPartial ? 'is-partial' : ''}" data-page-id="${escapeHtml(p.id)}">
                        <div class="sp-card-main">
                            <span class="sp-drag-handle" title="Arrastrar para cambiar el orden"><i class="fas fa-grip-vertical"></i></span>
                            <span class="sp-step-num" title="Paso ${idx + 2} del reporte">${idx + 2}</span>
                            <div class="sp-card-body">
                                <div class="sp-card-title">${escapeHtml(p.titulo)}</div>
                                <div class="sp-card-meta">${qCount} pregunta${qCount === 1 ? '' : 's'}${metaHijos}</div>
                            </div>
                        </div>
                        <div class="sp-card-actions">
                            ${isPartial ? `
                                <button type="button" class="sp-btn-all-children" data-sp-all-children="${escapeHtml(p.id)}" title="Activar esta página en las ${totalHijos}">
                                    <i class="fas fa-check-double"></i> Todas
                                </button>
                            ` : ''}
                            <button type="button" class="btn-icon" data-sp-up="${idx}" title="Subir orden" ${canUp ? '' : 'disabled'}>
                                <i class="fas fa-arrow-up"></i>
                            </button>
                            <button type="button" class="btn-icon" data-sp-down="${idx}" title="Bajar orden" ${canDown ? '' : 'disabled'}>
                                <i class="fas fa-arrow-down"></i>
                            </button>
                            ${p.areaKey ? `
                                <button type="button" class="btn-icon" data-sp-edit-q="${escapeHtml(p.areaKey)}" title="Ver o editar preguntas">
                                    <i class="fas fa-list-check"></i>
                                </button>
                            ` : ''}
                            <button type="button" class="btn-icon danger" data-sp-remove="${escapeHtml(p.id)}" title="Quitar de este sitio">
                                <i class="fas fa-times"></i>
                            </button>
                        </div>
                    </div>
                `;
            }).join('');
        }

        // Render columna DERECHA (catálogo de páginas disponibles)
        if (!disponibles.length) {
            contCatalogo.innerHTML = `
                <div class="sp-drop-empty">
                    <i class="fas fa-check-circle" style="color:var(--ok);"></i>
                    <div><strong>Todas las páginas están activas</strong></div>
                    <div>Puedes arrastrar páginas de la izquierda hacia aquí para quitarlas o crear una página nueva.</div>
                </div>
            `;
        } else if (!disponiblesFiltradas.length) {
            contCatalogo.innerHTML = `
                <div class="sp-drop-empty">
                    <i class="fas fa-search"></i>
                    <div>No hay páginas disponibles que coincidan con "${escapeHtml(q)}".</div>
                </div>
            `;
        } else {
            contCatalogo.innerHTML = disponiblesFiltradas.map(p => {
                const qCount = p.areaKey && Array.isArray(configDraft.questions?.[p.areaKey]) ? configDraft.questions[p.areaKey].length : 0;
                return `
                    <div class="sp-card sp-catalog-item" data-page-id="${escapeHtml(p.id)}">
                        <div class="sp-card-main">
                            <span class="sp-drag-handle" title="Arrastra hacia la izquierda para agregar"><i class="fas fa-grip-vertical"></i></span>
                            <div class="sp-card-body">
                                <div class="sp-card-title">${escapeHtml(p.titulo)}</div>
                                <div class="sp-card-meta">${qCount} pregunta${qCount === 1 ? '' : 's'}</div>
                            </div>
                        </div>
                        <div class="sp-card-actions">
                            ${p.areaKey ? `
                                <button type="button" class="btn-icon" data-sp-edit-q="${escapeHtml(p.areaKey)}" title="Ver o editar preguntas">
                                    <i class="fas fa-list-check"></i>
                                </button>
                            ` : ''}
                            <button type="button" class="sp-btn-add" data-sp-add="${escapeHtml(p.id)}" title="Agregar al final de la lista izquierda">
                                <i class="fas fa-plus"></i> Agregar
                            </button>
                        </div>
                    </div>
                `;
            }).join('');
        }

        // Asegurar instancias persistentes de SortableJS bidireccional (sin destruirlas en cada render)
        asegurarSortablesSitio(contActivas, contCatalogo);
    }

    function obtenerOrdenActualSitioActual() {
        const { proy, ubi, sub, alcance, esDestinoFinal, esTodasUbis, esTodasSubs } = obtenerDestinoSitioPag();
        if (!proy || !esDestinoFinal) return [];
        const pags = getPaginasConfigurables();
        const tieneHijas = (esTodasUbis || esTodasSubs) && tieneReglasHijasEnAlcance(proy, ubi, esTodasUbis, esTodasSubs);
        if (tieneHijas) {
            return calcularEstadoAgregadoHijos(proy, ubi, esTodasUbis, esTodasSubs, pags).activasOrdenadas;
        }
        const reglas = getReglasFiltroProyecto(proy);
        const exactIdx = buscarReglaExactaFiltro(proy, alcance, ubi, sub);
        if (exactIdx >= 0 && Array.isArray(reglas[exactIdx]?.paginas)) {
            return sanitizarOrdenPaginasSitio(reglas[exactIdx].paginas);
        }
        const sim = resolverReglaFiltroSimulador(proy, ubi, sub);
        const heredadas = (sim && Array.isArray(sim.paginas))
            ? sim.paginas.filter(p => p.id !== 'pagina-1' && p.id !== 'pagina-final').map(p => p.id)
            : pags.map(p => p.id);
        return sanitizarOrdenPaginasSitio(heredadas);
    }

    function separarReglaMultiUbicacion(proy, ubi, soloSinSub = true) {
        if (!proy || !ubi || !Array.isArray(configDraft.filtros[proy])) return;
        const nuevas = [];
        configDraft.filtros[proy].forEach(r => {
            const tieneS = Array.isArray(r.subUbicaciones) && r.subUbicaciones.length > 0;
            if (
                Array.isArray(r.ubicaciones) && r.ubicaciones.length > 1 &&
                r.ubicaciones.includes(ubi) &&
                (!soloSinSub || !tieneS)
            ) {
                const restantes = r.ubicaciones.filter(u => u !== ubi);
                if (restantes.length) nuevas.push({ ...r, ubicaciones: restantes });
                nuevas.push({ ...r, ubicaciones: [ubi], paginas: Array.isArray(r.paginas) ? [...r.paginas] : [] });
            } else {
                nuevas.push(r);
            }
        });
        configDraft.filtros[proy] = nuevas;
    }

    function aplicarCambioOrdenSitio({ tipo = 'reorder', pageId = '', ordenCompleto = [], destino = null } = {}) {
        const dest = destino || obtenerDestinoSitioPag();
        const { proy, ubi, esDestinoFinal, esTodasUbis, esTodasSubs } = dest;
        if (!proy || !esDestinoFinal) return;

        const ordenLimpio = sanitizarOrdenPaginasSitio(ordenCompleto);
        const tieneHijas = (esTodasUbis || esTodasSubs) && tieneReglasHijasEnAlcance(proy, ubi, esTodasUbis, esTodasSubs);

        if (!tieneHijas) {
            guardarPaginasSitioInline(ordenLimpio, dest);
            return;
        }

        if (!Array.isArray(configDraft.filtros[proy])) {
            configDraft.filtros[proy] = getReglasFiltroProyecto(proy);
        }

        const transformarListaHijo = (listaActual) => {
            let base = sanitizarOrdenPaginasSitio(listaActual);
            if ((tipo === 'add' || tipo === 'promote') && pageId) {
                if (!base.includes(pageId)) base.push(pageId);
            } else if (tipo === 'remove' && pageId) {
                base = base.filter(id => id !== pageId);
            }
            return ordenarListaSegunReferencia(base, ordenLimpio);
        };

        const todasIds = getPaginasConfigurables().map(p => p.id);

        if (esTodasUbis) {
            const proyRuleIdx = buscarReglaExactaFiltro(proy, 'proyecto', '', '');
            if (proyRuleIdx >= 0) {
                configDraft.filtros[proy][proyRuleIdx].paginas = transformarListaHijo(configDraft.filtros[proy][proyRuleIdx].paginas);
            } else {
                const hojas = obtenerDestinosHijosSitio(proy, '', true, false);
                const algunaHeredaProyecto = hojas.some(h => {
                    const sim = resolverReglaFiltroSimulador(proy, h.ubi, h.sub);
                    return !sim || !sim.regla || (!Array.isArray(sim.regla.ubicaciones) || !sim.regla.ubicaciones.length);
                });
                if (algunaHeredaProyecto) {
                    configDraft.filtros[proy].push({
                        nombre: '',
                        ubicaciones: null,
                        subUbicaciones: null,
                        paginas: transformarListaHijo(todasIds)
                    });
                }
            }

            configDraft.filtros[proy] = configDraft.filtros[proy].map(r => {
                if (Array.isArray(r.ubicaciones) && r.ubicaciones.length > 0) {
                    return { ...r, paginas: transformarListaHijo(r.paginas) };
                }
                return r;
            });
        } else if (esTodasSubs && ubi) {
            separarReglaMultiUbicacion(proy, ubi, false);

            const ubiRuleIdx = buscarReglaExactaFiltro(proy, 'ubicacion', ubi, '');
            if (ubiRuleIdx >= 0) {
                configDraft.filtros[proy][ubiRuleIdx].paginas = transformarListaHijo(configDraft.filtros[proy][ubiRuleIdx].paginas);
            } else {
                const hojas = obtenerDestinosHijosSitio(proy, ubi, false, true);
                const algunaHeredaUbi = hojas.some(h => buscarReglaExactaFiltro(proy, 'sububicacion', ubi, h.sub) < 0);
                if (algunaHeredaUbi) {
                    const simBase = resolverReglaFiltroSimulador(proy, ubi, '');
                    const baseIds = (simBase && Array.isArray(simBase.paginas))
                        ? simBase.paginas.filter(p => p.id !== 'pagina-1' && p.id !== 'pagina-final').map(p => p.id)
                        : todasIds;
                    configDraft.filtros[proy].push({
                        nombre: '',
                        ubicaciones: [ubi],
                        subUbicaciones: null,
                        paginas: transformarListaHijo(baseIds)
                    });
                }
            }

            configDraft.filtros[proy] = configDraft.filtros[proy].map(r => {
                if (
                    Array.isArray(r.ubicaciones) && r.ubicaciones.includes(ubi) &&
                    Array.isArray(r.subUbicaciones) && r.subUbicaciones.length > 0
                ) {
                    return { ...r, paginas: transformarListaHijo(r.paginas) };
                }
                return r;
            });
        }

        marcarCambios(true);
        renderChecklistPaginasSitio();
        renderListaFiltrosProyecto();
        renderProyectos();
    }

    function moverPaginaSitio(idx, delta) {
        const actual = obtenerOrdenActualSitioActual();
        const target = idx + delta;
        if (idx < 0 || target < 0 || target >= actual.length) return;
        const [moved] = actual.splice(idx, 1);
        actual.splice(target, 0, moved);
        aplicarCambioOrdenSitio({ tipo: 'reorder', ordenCompleto: actual });
    }

    function agregarPaginaASitioActual(pageId) {
        if (!pageId) return;
        const actual = obtenerOrdenActualSitioActual();
        if (!actual.includes(pageId)) actual.push(pageId);
        aplicarCambioOrdenSitio({ tipo: 'add', pageId, ordenCompleto: actual });
    }

    function quitarPaginaDeSitioActual(pageId) {
        if (!pageId) return;
        const actual = obtenerOrdenActualSitioActual().filter(id => id !== pageId);
        aplicarCambioOrdenSitio({ tipo: 'remove', pageId, ordenCompleto: actual });
    }

    function promoverPaginaATodosLosHijos(pageId) {
        if (!pageId) return;
        const actual = obtenerOrdenActualSitioActual();
        if (!actual.includes(pageId)) actual.push(pageId);
        aplicarCambioOrdenSitio({ tipo: 'promote', pageId, ordenCompleto: actual });
        toast('success', 'Página activada en todos los sitios de este grupo');
    }

    async function aplicarSeleccionMasivaSitioInline(pageIds) {
        const { proy, ubi, esDestinoFinal, esTodasUbis, esTodasSubs } = obtenerDestinoSitioPag();
        if (!proy || !esDestinoFinal) return;

        const cleanIds = sanitizarOrdenPaginasSitio(pageIds);
        const tieneHijas = (esTodasUbis || esTodasSubs) && tieneReglasHijasEnAlcance(proy, ubi, esTodasUbis, esTodasSubs);

        if (tieneHijas) {
            const esVaciar = cleanIds.length === 0;
            const conf = await Swal.fire({
                icon: 'warning',
                title: esVaciar ? '¿Quitar todas las páginas de este grupo?' : '¿Aplicar todas las páginas a todo el grupo?',
                text: esTodasUbis
                    ? 'Esto reemplazará las reglas individuales de las ubicaciones de este proyecto por una sola configuración general.'
                    : 'Esto reemplazará las reglas individuales de las sub-ubicaciones de esta ubicación por una sola configuración.',
                showCancelButton: true,
                confirmButtonText: 'Sí, aplicar',
                cancelButtonText: 'Cancelar',
                confirmButtonColor: esVaciar ? '#dc2626' : '#2563eb'
            });
            if (!conf.isConfirmed) return;

            if (!Array.isArray(configDraft.filtros[proy])) {
                configDraft.filtros[proy] = getReglasFiltroProyecto(proy);
            }
            if (esTodasUbis) {
                configDraft.filtros[proy] = [{
                    nombre: '',
                    ubicaciones: null,
                    subUbicaciones: null,
                    paginas: cleanIds
                }];
            } else if (esTodasSubs && ubi) {
                separarReglaMultiUbicacion(proy, ubi, false);
                configDraft.filtros[proy] = configDraft.filtros[proy].filter(r => !(
                    Array.isArray(r.ubicaciones) && r.ubicaciones.includes(ubi) &&
                    Array.isArray(r.subUbicaciones) && r.subUbicaciones.length > 0
                ));
                const idxUbi = buscarReglaExactaFiltro(proy, 'ubicacion', ubi, '');
                const reglaUbi = { nombre: '', ubicaciones: [ubi], subUbicaciones: null, paginas: cleanIds };
                if (idxUbi >= 0) configDraft.filtros[proy][idxUbi] = reglaUbi;
                else configDraft.filtros[proy].push(reglaUbi);
            }
            marcarCambios(true);
            renderChecklistPaginasSitio();
            renderListaFiltrosProyecto();
            renderProyectos();
            return;
        }

        guardarPaginasSitioInline(cleanIds);
    }

    function guardarPaginasSitioInline(marcadas, destinoOverride = null) {
        const { proy, ubi, sub, alcance, esDestinoFinal } = destinoOverride || obtenerDestinoSitioPag();
        if (!proy || !esDestinoFinal) return;

        // Respetar estrictamente el orden personalizado definido por el usuario
        const cleanIds = sanitizarOrdenPaginasSitio(marcadas);
        const ubicaciones = (alcance === 'ubicacion' || alcance === 'sububicacion') ? [ubi] : null;
        const subUbicaciones = (alcance === 'sububicacion') ? [sub] : null;

        if (!Array.isArray(configDraft.filtros[proy])) {
            configDraft.filtros[proy] = getReglasFiltroProyecto(proy);
        }

        // Si existía una regla multi-ubicación previa que incluía esta ubicación, separarla limpiamente
        if (alcance === 'ubicacion' && ubi) {
            configDraft.filtros[proy] = configDraft.filtros[proy]
                .map(r => {
                    const tieneS = Array.isArray(r.subUbicaciones) && r.subUbicaciones.length > 0;
                    if (!tieneS && Array.isArray(r.ubicaciones) && r.ubicaciones.length > 1 && r.ubicaciones.includes(ubi)) {
                        const restantes = r.ubicaciones.filter(u => u !== ubi);
                        return restantes.length ? { ...r, ubicaciones: restantes } : null;
                    }
                    return r;
                })
                .filter(Boolean);
        }

        // Si existía una regla multi-sub-ubicación (o multi-ubicación) previa que incluía este destino, separarla limpiamente
        if (alcance === 'sububicacion' && ubi && sub) {
            separarReglaMultiUbicacion(proy, ubi, false);
            configDraft.filtros[proy] = configDraft.filtros[proy]
                .map(r => {
                    if (
                        Array.isArray(r.ubicaciones) && r.ubicaciones.includes(ubi) &&
                        Array.isArray(r.subUbicaciones) && r.subUbicaciones.length > 1 &&
                        r.subUbicaciones.includes(sub)
                    ) {
                        const restantes = r.subUbicaciones.filter(s => s !== sub);
                        return restantes.length ? { ...r, subUbicaciones: restantes } : null;
                    }
                    return r;
                })
                .filter(Boolean);
        }

        const nuevaRegla = {
            nombre: '',
            ubicaciones,
            subUbicaciones,
            paginas: cleanIds
        };

        // Reemplazar y deduplicar cualquier regla previa con exactamente el mismo alcance
        const normArr = (a) => (Array.isArray(a) && a.length > 0) ? a : null;
        const keyUbi = JSON.stringify(ubicaciones);
        const keySub = JSON.stringify(subUbicaciones);
        let replaced = false;
        configDraft.filtros[proy] = configDraft.filtros[proy].reduce((acc, r) => {
            const sameScope =
                JSON.stringify(normArr(r.ubicaciones)) === keyUbi &&
                JSON.stringify(normArr(r.subUbicaciones)) === keySub;
            if (sameScope) {
                if (!replaced) {
                    acc.push(nuevaRegla);
                    replaced = true;
                }
            } else {
                acc.push(r);
            }
            return acc;
        }, []);
        if (!replaced) {
            configDraft.filtros[proy].push(nuevaRegla);
        }

        marcarCambios(true);
        renderChecklistPaginasSitio();
        renderListaFiltrosProyecto();
        renderProyectos();
    }

    async function quitarReglaSitioActual() {
        const { proy, ubi, sub, alcance, esDestinoFinal, esTodasUbis, esTodasSubs } = obtenerDestinoSitioPag();
        if (!proy || !esDestinoFinal) return;

        const tieneHijas = (esTodasUbis || esTodasSubs) && tieneReglasHijasEnAlcance(proy, ubi, esTodasUbis, esTodasSubs);
        if (tieneHijas) {
            const titulo = esTodasUbis
                ? `¿Restablecer todas las reglas de ${proy}?`
                : `¿Restablecer todas las reglas de ${proy} · ${ubi}?`;
            const texto = esTodasUbis
                ? 'Se eliminarán las reglas personalizadas de todas las ubicaciones de este proyecto para que vuelvan a mostrar todas las páginas.'
                : 'Se eliminarán las reglas personalizadas de esta ubicación y sus sub-ubicaciones.';
            const conf = await Swal.fire({
                icon: 'warning',
                title: titulo,
                text: texto,
                showCancelButton: true,
                confirmButtonText: 'Sí, restablecer',
                cancelButtonText: 'Cancelar',
                confirmButtonColor: '#dc2626'
            });
            if (!conf.isConfirmed) return;

            if (esTodasUbis) {
                delete configDraft.filtros[proy];
            } else if (esTodasSubs && ubi) {
                separarReglaMultiUbicacion(proy, ubi, false);
                configDraft.filtros[proy] = getReglasFiltroProyecto(proy).filter(r => !(Array.isArray(r.ubicaciones) && r.ubicaciones.includes(ubi)));
                if (!configDraft.filtros[proy].length) delete configDraft.filtros[proy];
            }
            marcarCambios(true);
            renderChecklistPaginasSitio();
            renderListaFiltrosProyecto();
            renderProyectos();
            toast('info', 'Reglas restablecidas para este destino.');
            return;
        }

        const exactIdx = buscarReglaExactaFiltro(proy, alcance, ubi, sub);
        if (exactIdx < 0) return;

        const regla = configDraft.filtros[proy][exactIdx];
        if (alcance === 'sububicacion' && Array.isArray(regla.subUbicaciones) && regla.subUbicaciones.length > 1) {
            regla.subUbicaciones = regla.subUbicaciones.filter(s => s !== sub);
        } else if (alcance === 'ubicacion' && Array.isArray(regla.ubicaciones) && regla.ubicaciones.length > 1) {
            regla.ubicaciones = regla.ubicaciones.filter(u => u !== ubi);
        } else {
            configDraft.filtros[proy].splice(exactIdx, 1);
        }
        if (!configDraft.filtros[proy].length) {
            delete configDraft.filtros[proy];
        }
        marcarCambios(true);
        renderChecklistPaginasSitio();
        renderListaFiltrosProyecto();
        renderProyectos();
        toast('info', 'Regla restablecida para este destino.');
    }

    function abrirDestinoEnPaginasPorSitio(proy, ubi = '', sub = '') {
        cambiarTab('filtros');
        const selP = document.getElementById('filtroProyectoSelect');
        if (selP && proy && configDraft.proyectos[proy]) {
            selP.value = proy;
        }
        const ubis = (proy && Array.isArray(configDraft.proyectos[proy])) ? configDraft.proyectos[proy] : [];
        const subs = (proy && ubi) ? getSubUbicacionesDe(proy, ubi) : [];
        const prefUbi = (!ubi && ubis.length > 0) ? SITIO_ALL_OPT : ubi;
        const prefSub = (ubi && !sub && subs.length > 0) ? SITIO_ALL_OPT : sub;
        actualizarSelectSitioPagUbi(prefUbi, prefSub);
        actualizarSelectFiltroUbicacionLista();
        renderListaFiltrosProyecto();
    }

    function describirReglaFiltro(regla, proy) {
        const tieneU = Array.isArray(regla.ubicaciones) && regla.ubicaciones.length > 0;
        const tieneS = Array.isArray(regla.subUbicaciones) && regla.subUbicaciones.length > 0;
        if (tieneU && tieneS) {
            return {
                prio: 1,
                badge: `<span class="tag-chip tag-purple">Sub-Ubicación</span>`,
                label: `${regla.ubicaciones.map(escapeHtml).join(', ')} <i class="fas fa-angle-right mx-1 text-muted"></i> ${regla.subUbicaciones.map(escapeHtml).join(', ')}`,
                textoPlano: `${regla.ubicaciones.join(', ')} → ${regla.subUbicaciones.join(', ')}`
            };
        }
        if (tieneU) {
            return {
                prio: 2,
                badge: `<span class="tag-chip tag-amber">Ubicación</span>`,
                label: regla.ubicaciones.map(escapeHtml).join(', '),
                textoPlano: regla.ubicaciones.join(', ')
            };
        }
        return {
            prio: 3,
            badge: `<span class="tag-chip tag-blue">Proyecto completo</span>`,
            label: `Todas las ubicaciones de ${escapeHtml(proy)}`,
            textoPlano: `Todo ${proy}`
        };
    }

    function renderListaFiltrosProyecto() {
        const proy = document.getElementById('filtroProyectoSelect')?.value || '';
        const filtroUbi = document.getElementById('filtroUbicacionFilterSelect')?.value || '';
        const cont = document.getElementById('listaFiltrosProyecto');
        if (!cont) return;

        if (!proy) {
            cont.innerHTML = `<div class="empty-state"><i class="fas fa-filter"></i>Selecciona un proyecto para ver sus filtros.</div>`;
            return;
        }

        const reglas = getReglasFiltroProyecto(proy);
        if (!reglas.length) {
            cont.innerHTML = `<div class="empty-state"><i class="fas fa-filter"></i>Este proyecto no tiene filtros específicos (muestra todas las páginas disponibles).</div>`;
            return;
        }

        let indexed = reglas.map((regla, idx) => ({ regla, idx, meta: describirReglaFiltro(regla, proy) }));
        if (filtroUbi) {
            indexed = indexed.filter(({ regla }) => {
                const tieneU = Array.isArray(regla.ubicaciones) && regla.ubicaciones.length > 0;
                return !tieneU || regla.ubicaciones.includes(filtroUbi);
            });
        }
        if (!indexed.length) {
            cont.innerHTML = `<div class="empty-state"><i class="fas fa-filter"></i>No hay reglas para la ubicación seleccionada.</div>`;
            return;
        }

        indexed.sort((a, b) => {
            const d = a.meta.prio - b.meta.prio;
            return d !== 0 ? d : a.meta.textoPlano.localeCompare(b.meta.textoPlano, 'es');
        });

        const titleById = new Map(getPaginasConfigurables().map(p => [p.id, p.titulo]));
        const destActual = obtenerDestinoSitioPag();
        const exactActualIdx = (destActual.proy === proy && destActual.esDestinoFinal)
            ? buscarReglaExactaFiltro(proy, destActual.alcance, destActual.ubi, destActual.sub)
            : -1;

        cont.innerHTML = indexed.map(({ regla, idx, meta }) => {
            const ids = Array.isArray(regla.paginas) ? regla.paginas : [];
            const chips = ids.slice(0, 4).map(pid => `<span class="tag-chip tag-slate">${escapeHtml(titleById.get(pid) || pid)}</span>`).join('');
            const extra = ids.length > 4 ? `<span class="tag-chip tag-green">+${ids.length - 4} más</span>` : '';
            const isSelectedRule = idx === exactActualIdx;

            return `
                <div class="item-row selectable ${isSelectedRule ? 'selected' : ''}" data-select-filtro-inline="${idx}">
                    <div class="item-main">
                        <div class="item-text">
                            <div class="item-title d-flex align-items-center gap-2 flex-wrap">
                                ${meta.badge}
                                <span>${meta.label}</span>
                            </div>
                            <div class="item-meta mt-2">
                                ${ids.length === 0
                                    ? `<span class="tag-chip tag-amber">Sin páginas (salta a comentarios finales)</span>`
                                    : `<span class="tag-chip tag-green">${ids.length} página${ids.length === 1 ? '' : 's'}</span>${chips}${extra}`}
                            </div>
                        </div>
                    </div>
                    <div class="item-actions">
                        <button type="button" class="btn-chip-action" data-select-filtro-inline="${idx}" title="Cargar arriba para arrastrar y ordenar páginas">
                            <i class="fas fa-arrow-down-short-wide"></i><span>Editar orden</span>
                        </button>
                        <button type="button" class="btn-icon" data-edit-filtro-modal="${idx}" title="Editar regla en ventana rápida">
                            <i class="fas fa-pen"></i>
                        </button>
                        <button type="button" class="btn-icon danger" data-del-filtro="${idx}" title="Eliminar regla">
                            <i class="fas fa-trash"></i>
                        </button>
                    </div>
                </div>
            `;
        }).join('');
    }

    function actualizarContadorPaginasFiltro() {
        const lbl = document.getElementById('lblContadorPaginasFiltro');
        if (!lbl) return;
        const total = document.querySelectorAll('.chk-filtro-pag').length;
        const sel = document.querySelectorAll('.chk-filtro-pag:checked').length;
        lbl.textContent = `${sel} de ${total} seleccionadas`;
    }

    function filtrarCheckboxesModalFiltro(query) {
        const q = String(query || '').trim().toLowerCase();
        document.querySelectorAll('#filtroPaginasCheckboxes .page-check-item').forEach(el => {
            const txt = (el.textContent || '').toLowerCase();
            el.style.display = (!q || txt.includes(q)) ? 'flex' : 'none';
        });
    }

    function buscarReglaExactaFiltro(proy, alcance, ubi, sub) {
        const reglas = getReglasFiltroProyecto(proy);
        return reglas.findIndex(r => {
            const tieneU = Array.isArray(r.ubicaciones) && r.ubicaciones.length > 0;
            const tieneS = Array.isArray(r.subUbicaciones) && r.subUbicaciones.length > 0;
            if (alcance === 'proyecto') return !tieneU && !tieneS;
            if (alcance === 'ubicacion') return tieneU && !tieneS && r.ubicaciones.includes(ubi);
            if (alcance === 'sububicacion') return tieneU && tieneS && r.ubicaciones.includes(ubi) && r.subUbicaciones.includes(sub);
            return false;
        });
    }

    function aplicarPaginasEnCheckboxesModal(pageIds) {
        const set = new Set(Array.isArray(pageIds) ? pageIds : []);
        document.querySelectorAll('.chk-filtro-pag').forEach(chk => {
            chk.checked = set.has(chk.value);
        });
        actualizarContadorPaginasFiltro();
    }

    function actualizarHintYSeleccionModalFiltro({ autoCargarPaginas = false } = {}) {
        const proy = document.getElementById('filtroProyectoSelect')?.value || '';
        const alcance = document.querySelector('input[name="filtroAlcance"]:checked')?.value || 'ubicacion';
        const selUbi = document.getElementById('filtroModalUbicacion');
        const selSub = document.getElementById('filtroModalSubUbicacion');
        const hintEl = document.getElementById('filtroModalScopeHint');
        const ubi = selUbi ? selUbi.value : '';
        const sub = selSub ? selSub.value : '';
        const reglas = getReglasFiltroProyecto(proy);

        if (hintEl) {
            hintEl.style.display = 'block';
            if (alcance === 'proyecto') {
                const idx = buscarReglaExactaFiltro(proy, 'proyecto', '', '');
                hintEl.innerHTML = idx >= 0
                    ? `<i class="fas fa-pen text-primary me-1"></i>Editando la regla general de <strong>todo ${escapeHtml(proy)}</strong> (aplica donde no exista una regla más específica).`
                    : `<i class="fas fa-info-circle text-primary me-1"></i>Creando regla general para <strong>todo ${escapeHtml(proy)}</strong> (las reglas de ubicación o sub-ubicación seguirán teniendo prioridad).`;
            } else if (alcance === 'ubicacion') {
                if (!ubi) {
                    hintEl.innerHTML = `<i class="fas fa-exclamation-triangle text-warning me-1"></i>Este proyecto no tiene ubicaciones registradas.`;
                } else {
                    const idx = buscarReglaExactaFiltro(proy, 'ubicacion', ubi, '');
                    hintEl.innerHTML = idx >= 0
                        ? `<i class="fas fa-pen text-primary me-1"></i>Editando la regla de la ubicación <strong>${escapeHtml(ubi)}</strong>.`
                        : `<i class="fas fa-plus-circle text-success me-1"></i>Nueva regla exclusiva para <strong>${escapeHtml(ubi)}</strong> (no modificará otras ubicaciones).`;
                }
            } else {
                if (!ubi || !sub) {
                    hintEl.innerHTML = `<i class="fas fa-exclamation-triangle text-warning me-1"></i>Esta ubicación aún no tiene sub-ubicaciones registradas. Créalas primero en la pestaña <strong>Sub-Ubicaciones</strong>.`;
                } else {
                    const idx = buscarReglaExactaFiltro(proy, 'sububicacion', ubi, sub);
                    hintEl.innerHTML = idx >= 0
                        ? `<i class="fas fa-pen text-primary me-1"></i>Editando la regla exclusiva de <strong>${escapeHtml(ubi)} → ${escapeHtml(sub)}</strong>. Al guardar solo se actualiza esta sub-ubicación.`
                        : `<i class="fas fa-plus-circle text-success me-1"></i>Nueva regla exclusiva para <strong>${escapeHtml(ubi)} → ${escapeHtml(sub)}</strong>. No afectará a las demás sub-ubicaciones ni a la regla general.`;
                }
            }
        }

        if (autoCargarPaginas && !filtroModalUsuarioEditoCheckboxes) {
            const exactIdx = buscarReglaExactaFiltro(proy, alcance, ubi, sub);
            if (exactIdx >= 0 && Array.isArray(reglas[exactIdx]?.paginas)) {
                aplicarPaginasEnCheckboxesModal(reglas[exactIdx].paginas);
            } else {
                // Heredar como punto de partida lo que hoy ve ese destino (para que solo marque/desmarque diferencias)
                const sim = resolverReglaFiltroSimulador(proy, alcance === 'proyecto' ? '' : ubi, alcance === 'sububicacion' ? sub : '');
                const heredadas = (sim && Array.isArray(sim.paginas))
                    ? sim.paginas.filter(p => p.id !== 'pagina-1' && p.id !== 'pagina-final').map(p => p.id)
                    : getPaginasConfigurables().map(p => p.id);
                aplicarPaginasEnCheckboxesModal(heredadas);
            }
        }
    }

    function actualizarControlesModalFiltro({ preferSub = '', autoCargarPaginas = false } = {}) {
        const proy = document.getElementById('filtroProyectoSelect')?.value || '';
        const alcance = document.querySelector('input[name="filtroAlcance"]:checked')?.value || 'ubicacion';
        const rowUbi = document.getElementById('filtroUbicacionRow');
        const wrapSub = document.getElementById('filtroModalSubUbiWrap');
        const selUbi = document.getElementById('filtroModalUbicacion');
        const selSub = document.getElementById('filtroModalSubUbicacion');

        if (alcance === 'proyecto') {
            if (rowUbi) rowUbi.style.display = 'none';
            actualizarHintYSeleccionModalFiltro({ autoCargarPaginas });
            return;
        }
        if (rowUbi) rowUbi.style.display = 'flex';
        if (wrapSub) wrapSub.style.display = alcance === 'sububicacion' ? 'block' : 'none';

        if (alcance === 'sububicacion' && selUbi && selSub) {
            const subs = getSubUbicacionesDe(proy, selUbi.value);
            const prevSub = preferSub || selSub.value;
            selSub.innerHTML = subs.length
                ? subs.map(s => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('')
                : `<option value="">-- Sin sub-ubicaciones registradas --</option>`;
            if (prevSub && subs.includes(prevSub)) selSub.value = prevSub;
        }
        actualizarHintYSeleccionModalFiltro({ autoCargarPaginas });
    }

    function abrirModalFiltro(editIdx = -1, preselectUbi = '', preselectSub = '') {
        const proy = document.getElementById('filtroProyectoSelect')?.value || '';
        if (!proy) {
            toast('warning', 'Selecciona primero un proyecto');
            return;
        }
        const reglas = getReglasFiltroProyecto(proy);
        const regla = editIdx >= 0 ? reglas[editIdx] : null;
        filtroModalUsuarioEditoCheckboxes = false;

        document.getElementById('editFiltroKeyOriginal').value = String(editIdx);
        document.getElementById('modalFiltroTitle').textContent = regla
            ? `Editar áreas visibles · ${proy}`
            : `Elegir áreas visibles · ${proy}`;

        const ubis = configDraft.proyectos[proy] || [];
        const selUbi = document.getElementById('filtroModalUbicacion');
        selUbi.innerHTML = ubis.length
            ? ubis.map(u => `<option value="${escapeHtml(u)}">${escapeHtml(u)}</option>`).join('')
            : `<option value="">-- Sin ubicaciones --</option>`;

        let selectedPages = [];
        let targetSub = '';
        if (regla) {
            selectedPages = Array.isArray(regla.paginas) ? regla.paginas : [];
            const tieneU = Array.isArray(regla.ubicaciones) && regla.ubicaciones.length > 0;
            const tieneS = Array.isArray(regla.subUbicaciones) && regla.subUbicaciones.length > 0;
            if (tieneU && tieneS) {
                document.getElementById('alcanceSubUbicacion').checked = true;
                selUbi.value = regla.ubicaciones[0];
                targetSub = preselectSub || regla.subUbicaciones[0];
            } else if (tieneU) {
                document.getElementById('alcanceUbicacion').checked = true;
                selUbi.value = regla.ubicaciones[0];
            } else {
                document.getElementById('alcanceProyecto').checked = true;
            }
        } else if (preselectUbi && preselectSub && ubis.includes(preselectUbi)) {
            document.getElementById('alcanceSubUbicacion').checked = true;
            selUbi.value = preselectUbi;
            targetSub = preselectSub;
            const sim = resolverReglaFiltroSimulador(proy, preselectUbi, preselectSub);
            selectedPages = (sim && Array.isArray(sim.paginas))
                ? sim.paginas.filter(p => p.id !== 'pagina-1' && p.id !== 'pagina-final').map(p => p.id)
                : getPaginasConfigurables().map(p => p.id);
        } else {
            document.getElementById(ubis.length ? 'alcanceUbicacion' : 'alcanceProyecto').checked = true;
            if (preselectUbi && ubis.includes(preselectUbi)) selUbi.value = preselectUbi;
            const sim = resolverReglaFiltroSimulador(proy, ubis.length ? selUbi.value : '', '');
            selectedPages = (sim && Array.isArray(sim.paginas))
                ? sim.paginas.filter(p => p.id !== 'pagina-1' && p.id !== 'pagina-final').map(p => p.id)
                : getPaginasConfigurables().map(p => p.id);
        }

        const inpBuscar = document.getElementById('buscarPaginaFiltroModal');
        if (inpBuscar) inpBuscar.value = '';

        const checkWrap = document.getElementById('filtroPaginasCheckboxes');
        const pags = getPaginasConfigurables();
        checkWrap.innerHTML = pags.map(p => {
            const checked = selectedPages.includes(p.id) ? 'checked' : '';
            return `
                <label class="page-check-item">
                    <input type="checkbox" class="chk-filtro-pag" value="${escapeHtml(p.id)}" ${checked}>
                    <span>${escapeHtml(p.titulo)}</span>
                </label>
            `;
        }).join('');

        actualizarControlesModalFiltro({ preferSub: targetSub, autoCargarPaginas: false });
        actualizarContadorPaginasFiltro();
        modalFiltroBs?.show();
    }

    function guardarModalFiltro(e) {
        e.preventDefault();
        const proy = document.getElementById('filtroProyectoSelect')?.value || '';
        if (!proy) return;

        const editIdx = parseInt(document.getElementById('editFiltroKeyOriginal')?.value || '-1', 10);
        const alcance = document.querySelector('input[name="filtroAlcance"]:checked')?.value || 'ubicacion';

        let ubicaciones = null;
        let subUbicaciones = null;

        if (alcance === 'ubicacion') {
            const ubi = document.getElementById('filtroModalUbicacion')?.value || '';
            if (!ubi) {
                toast('warning', 'Selecciona una ubicación');
                return;
            }
            ubicaciones = [ubi];
        } else if (alcance === 'sububicacion') {
            const ubi = document.getElementById('filtroModalUbicacion')?.value || '';
            const sub = document.getElementById('filtroModalSubUbicacion')?.value || '';
            if (!ubi || !sub) {
                toast('warning', 'Selecciona ubicación y sub-ubicación (créala primero en la pestaña Sub-Ubicaciones)');
                return;
            }
            ubicaciones = [ubi];
            subUbicaciones = [sub];
        }

        const marcadasRaw = Array.from(document.querySelectorAll('.chk-filtro-pag:checked')).map(el => el.value);

        if (!Array.isArray(configDraft.filtros[proy])) {
            configDraft.filtros[proy] = getReglasFiltroProyecto(proy);
        }

        const origRule = (editIdx >= 0 && configDraft.filtros[proy][editIdx]) ? configDraft.filtros[proy][editIdx] : null;
        // Preservar el orden personalizado previo si esta regla ya tenía páginas ordenadas
        let marcadas = marcadasRaw;
        if (origRule && Array.isArray(origRule.paginas) && origRule.paginas.length) {
            const setM = new Set(marcadasRaw);
            const conservadas = origRule.paginas.filter(pid => setM.has(pid));
            const vistas = new Set(conservadas);
            const nuevas = marcadasRaw.filter(pid => !vistas.has(pid));
            marcadas = [...conservadas, ...nuevas];
        }

        const nuevaRegla = {
            nombre: '',
            ubicaciones,
            subUbicaciones,
            paginas: marcadas
        };

        const normArrModal = (a) => (Array.isArray(a) && a.length > 0) ? a : null;
        const mismoAlcanceQueOriginal = origRule
            && JSON.stringify(normArrModal(origRule.ubicaciones)) === JSON.stringify(ubicaciones)
            && JSON.stringify(normArrModal(origRule.subUbicaciones)) === JSON.stringify(subUbicaciones);

        if (mismoAlcanceQueOriginal) {
            configDraft.filtros[proy][editIdx] = nuevaRegla;
        } else {
            // Si existía una regla multi-sub-ubicación que incluía esta misma sub-ubicación, separarla limpiamente
            if (alcance === 'sububicacion' && ubicaciones && subUbicaciones) {
                const ubiTarget = ubicaciones[0];
                const subTarget = subUbicaciones[0];
                configDraft.filtros[proy] = configDraft.filtros[proy]
                    .map(r => {
                        if (
                            Array.isArray(r.ubicaciones) && r.ubicaciones.includes(ubiTarget) &&
                            Array.isArray(r.subUbicaciones) && r.subUbicaciones.length > 1 &&
                            r.subUbicaciones.includes(subTarget)
                        ) {
                            const restantes = r.subUbicaciones.filter(s => s !== subTarget);
                            return restantes.length ? { ...r, subUbicaciones: restantes } : null;
                        }
                        return r;
                    })
                    .filter(Boolean);
            }

            // Reemplazar solo si ya existía exactamente el mismo alcance (sin sobrescribir reglas de otro nivel)
            const dupIdx = configDraft.filtros[proy].findIndex(r =>
                JSON.stringify(normArrModal(r.ubicaciones)) === JSON.stringify(ubicaciones) &&
                JSON.stringify(normArrModal(r.subUbicaciones)) === JSON.stringify(subUbicaciones)
            );
            if (dupIdx >= 0) {
                configDraft.filtros[proy][dupIdx] = nuevaRegla;
            } else {
                configDraft.filtros[proy].push(nuevaRegla);
            }
        }

        marcarCambios(true);
        modalFiltroBs?.hide();
        renderFiltrosTab();
        renderSubUbicacionesTab();
        renderProyectos();
        const meta = describirReglaFiltro(nuevaRegla, proy);
        toast('success', `Regla guardada para ${meta.textoPlano}`);
    }

    async function eliminarFiltro(idx) {
        const proy = document.getElementById('filtroProyectoSelect')?.value || '';
        const reglas = getReglasFiltroProyecto(proy);
        const regla = reglas[idx];
        if (!proy || !regla) return;
        const meta = describirReglaFiltro(regla, proy);

        const conf = await Swal.fire({
            icon: 'warning',
            title: '¿Eliminar esta regla de filtro?',
            text: `Destino: ${meta.textoPlano}`,
            showCancelButton: true,
            confirmButtonText: 'Sí, eliminar',
            cancelButtonText: 'Cancelar',
            confirmButtonColor: '#dc2626'
        });
        if (!conf.isConfirmed) return;

        configDraft.filtros[proy].splice(idx, 1);
        if (!configDraft.filtros[proy].length) {
            delete configDraft.filtros[proy];
        }
        marcarCambios(true);
        renderFiltrosTab();
        renderProyectos();
        toast('info', 'Filtro eliminado');
    }

    // ==================== TAB 6: LISTAS Y MODO MÚLTIPLE ====================
    function renderListasTab() {
        const selProy = document.getElementById('listaProyectoSelect');
        const selPag = document.getElementById('listaPaginaSelect');
        const selFiltroResumen = document.getElementById('filtroResumenListasProyecto');
        if (!selProy || !selPag || !selFiltroResumen) return;

        const prevProy = selProy.value;
        const prevPag = selPag.value;
        const prevResumen = selFiltroResumen.value;
        const proyectos = getProyectosOrdenados();
        const pagsMult = getPaginasMultiples();

        selProy.innerHTML = `<option value="">-- Proyecto --</option>` +
            proyectos.map(p => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`).join('');
        if (prevProy && configDraft.proyectos[prevProy]) selProy.value = prevProy;
        else if (selectedProject && configDraft.proyectos[selectedProject]) selProy.value = selectedProject;

        selPag.innerHTML = `<option value="">-- Página / Área --</option>` +
            pagsMult.map(p => `<option value="${escapeHtml(p.areaKey)}">${escapeHtml(p.titulo)}</option>`).join('');
        if (prevPag && pagsMult.some(p => p.areaKey === prevPag)) selPag.value = prevPag;
        else if (pagsMult.length) selPag.value = pagsMult[0].areaKey;

        selFiltroResumen.innerHTML = `<option value="">Todos los proyectos</option>` +
            proyectos.map(p => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`).join('');
        if (prevResumen && configDraft.proyectos[prevResumen]) selFiltroResumen.value = prevResumen;

        actualizarSelectsListaDestino();
        renderResumenListasEspecificas();
    }

    function actualizarSelectsListaDestino(preferUbi = '', preferSub = '') {
        const proy = document.getElementById('listaProyectoSelect')?.value || '';
        const selUbi = document.getElementById('listaUbicacionSelect');
        const selSub = document.getElementById('listaSubUbicacionSelect');
        if (!selUbi || !selSub) return;

        const prevUbi = preferUbi || selUbi.value;
        const ubis = (proy && configDraft.proyectos[proy]) ? configDraft.proyectos[proy] : [];
        if (proy && !ubis.length) {
            selUbi.innerHTML = `<option value="__GENERAL__">General (proyecto sin ubicaciones)</option>`;
            selUbi.value = '__GENERAL__';
            selUbi.disabled = true;
        } else {
            selUbi.disabled = !proy;
            selUbi.innerHTML = `<option value="">-- Ubicación --</option>` +
                ubis.map(u => `<option value="${escapeHtml(u)}">${escapeHtml(u)}</option>`).join('');
            if (prevUbi && ubis.includes(prevUbi)) selUbi.value = prevUbi;
        }

        actualizarSelectListaSub(preferSub);
    }

    function actualizarSelectListaSub(preferSub = '') {
        const proy = document.getElementById('listaProyectoSelect')?.value || '';
        const ubi = document.getElementById('listaUbicacionSelect')?.value || '';
        const selSub = document.getElementById('listaSubUbicacionSelect');
        if (!selSub) return;

        const prevSub = preferSub !== '' ? preferSub : selSub.value;
        const subs = (proy && ubi && ubi !== '__GENERAL__') ? getSubUbicacionesDe(proy, ubi) : [];
        selSub.innerHTML = `<option value="">(Toda la ubicación)</option>` +
            subs.map(s => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');
        selSub.disabled = !subs.length;
        if (prevSub && subs.includes(prevSub)) selSub.value = prevSub;

        cargarReglaListaSeleccionada();
    }

    function getClaveDestinoLista() {
        const ubi = document.getElementById('listaUbicacionSelect')?.value || '';
        const sub = document.getElementById('listaSubUbicacionSelect')?.value || '';
        if (!ubi) return '';
        if (ubi === '__GENERAL__') return '__GENERAL__';
        return sub ? `${ubi}||${sub}` : ubi;
    }

    function setModoListaUI(mode) {
        listaModeActual = mode === 'abierto' ? 'abierto' : 'lista';
        document.getElementById('modeCardLista')?.classList.toggle('active', listaModeActual === 'lista');
        document.getElementById('modeCardAbierto')?.classList.toggle('active', listaModeActual === 'abierto');
        const pItems = document.getElementById('panelModoListaItems');
        const pAbierto = document.getElementById('panelModoAbiertoInfo');
        if (pItems) pItems.style.display = listaModeActual === 'lista' ? 'block' : 'none';
        if (pAbierto) pAbierto.style.display = listaModeActual === 'abierto' ? 'block' : 'none';
    }

    function cargarReglaListaSeleccionada() {
        const proy = document.getElementById('listaProyectoSelect')?.value || '';
        const destKey = getClaveDestinoLista();
        const areaKey = document.getElementById('listaPaginaSelect')?.value || '';
        const panel = document.getElementById('panelListaConfig');
        const btnDel = document.getElementById('btnEliminarReglaLista');
        if (!panel) return;

        if (!proy || !destKey || !areaKey) {
            panel.style.display = 'none';
            return;
        }
        panel.style.display = 'block';

        const existente = configDraft.listasEspecificas?.[proy]?.[destKey]?.[areaKey];
        if (btnDel) btnDel.style.display = existente !== undefined ? 'inline-block' : 'none';

        if (existente && !Array.isArray(existente) && existente.tipo === 'abierto') {
            listaItemsDraft = [];
            setModoListaUI('abierto');
        } else if (Array.isArray(existente)) {
            listaItemsDraft = [...existente];
            setModoListaUI('lista');
        } else {
            listaItemsDraft = [];
            setModoListaUI('lista');
        }
        renderOpcionesListaDraft();
    }

    function renderOpcionesListaDraft() {
        const cont = document.getElementById('listaOpcionesEspecificas');
        if (!cont) return;
        if (!listaItemsDraft.length) {
            cont.innerHTML = `<div class="empty-state py-3">Agrega las opciones desplegables arriba (ej. Hombres, Mujeres, Nivel 1). Se guardan automáticamente al agregarlas.</div>`;
            return;
        }
        cont.innerHTML = listaItemsDraft.map((item, idx) => `
            <div class="item-row" data-opt-idx="${idx}">
                <div class="item-main">
                    <span class="drag-handle"><i class="fas fa-grip-vertical"></i></span>
                    <span class="order-num">${idx + 1}</span>
                    <div class="item-text"><div class="item-title">${escapeHtml(item)}</div></div>
                </div>
                <div class="item-actions">
                    <button type="button" class="btn-icon" data-move-opt-up="${idx}" title="Subir" ${idx === 0 ? 'disabled' : ''}>
                        <i class="fas fa-arrow-up"></i>
                    </button>
                    <button type="button" class="btn-icon" data-move-opt-down="${idx}" title="Bajar" ${idx === listaItemsDraft.length - 1 ? 'disabled' : ''}>
                        <i class="fas fa-arrow-down"></i>
                    </button>
                    <button type="button" class="btn-icon danger" data-del-opt="${idx}" title="Quitar">
                        <i class="fas fa-times"></i>
                    </button>
                </div>
            </div>
        `).join('');

        if (sortableOpcionesLista) {
            try { sortableOpcionesLista.destroy(); } catch (e) {}
            sortableOpcionesLista = null;
        }
        if (window.Sortable && listaItemsDraft.length > 1) {
            sortableOpcionesLista = new Sortable(cont, {
                handle: '.drag-handle',
                animation: 150,
                ghostClass: 'sortable-ghost',
                onEnd: (evt) => {
                    if (evt.oldIndex === evt.newIndex) return;
                    const [moved] = listaItemsDraft.splice(evt.oldIndex, 1);
                    listaItemsDraft.splice(evt.newIndex, 0, moved);
                    persistirReglaListaAutomatica();
                    renderOpcionesListaDraft();
                }
            });
        }
    }

    function persistirReglaListaAutomatica(silencioso = true) {
        const proy = document.getElementById('listaProyectoSelect')?.value || '';
        const destKey = getClaveDestinoLista();
        const areaKey = document.getElementById('listaPaginaSelect')?.value || '';
        const btnDel = document.getElementById('btnEliminarReglaLista');
        if (!proy || !destKey || !areaKey) return;

        if (listaModeActual === 'lista' && !listaItemsDraft.length) {
            // Si borró la última opción, quitar regla automáticamente para no dejar lista vacía
            if (configDraft.listasEspecificas[proy]?.[destKey]?.[areaKey] !== undefined) {
                delete configDraft.listasEspecificas[proy][destKey][areaKey];
                if (!Object.keys(configDraft.listasEspecificas[proy][destKey]).length) delete configDraft.listasEspecificas[proy][destKey];
                if (!Object.keys(configDraft.listasEspecificas[proy]).length) delete configDraft.listasEspecificas[proy];
                marcarCambios(true);
                renderResumenListasEspecificas();
            }
            if (btnDel) btnDel.style.display = 'none';
            return;
        }

        if (!configDraft.listasEspecificas[proy]) configDraft.listasEspecificas[proy] = {};
        if (!configDraft.listasEspecificas[proy][destKey]) configDraft.listasEspecificas[proy][destKey] = {};

        configDraft.listasEspecificas[proy][destKey][areaKey] = listaModeActual === 'abierto'
            ? { tipo: 'abierto' }
            : [...listaItemsDraft];

        if (btnDel) btnDel.style.display = 'inline-block';
        marcarCambios(true);
        renderResumenListasEspecificas();
        if (!silencioso) toast('success', 'Regla actualizada en borrador');
    }

    function eliminarReglaLista(proyParam, destParam, areaParam) {
        const proy = proyParam || document.getElementById('listaProyectoSelect')?.value || '';
        const destKey = destParam || getClaveDestinoLista();
        const areaKey = areaParam || document.getElementById('listaPaginaSelect')?.value || '';
        if (!proy || !destKey || !areaKey) return;

        if (configDraft.listasEspecificas[proy]?.[destKey]) {
            delete configDraft.listasEspecificas[proy][destKey][areaKey];
            if (!Object.keys(configDraft.listasEspecificas[proy][destKey]).length) {
                delete configDraft.listasEspecificas[proy][destKey];
            }
            if (!Object.keys(configDraft.listasEspecificas[proy]).length) {
                delete configDraft.listasEspecificas[proy];
            }
        }
        marcarCambios(true);
        cargarReglaListaSeleccionada();
        renderResumenListasEspecificas();
        toast('info', 'Regla eliminada');
    }

    function renderResumenListasEspecificas() {
        const cont = document.getElementById('resumenListasEspecificas');
        if (!cont) return;
        const filtroProy = document.getElementById('filtroResumenListasProyecto')?.value || '';
        const titleByArea = new Map(getPaginasConfigurables().map(p => [p.areaKey, p.titulo]));

        const rows = [];
        Object.keys(configDraft.listasEspecificas || {}).sort((a, b) => a.localeCompare(b, 'es')).forEach(proy => {
            if (filtroProy && proy !== filtroProy) return;
            const pObj = configDraft.listasEspecificas[proy] || {};
            Object.keys(pObj).sort((a, b) => a.localeCompare(b, 'es')).forEach(dest => {
                const dObj = pObj[dest] || {};
                Object.keys(dObj).sort((a, b) => a.localeCompare(b, 'es')).forEach(area => {
                    rows.push({ proy, dest, area, val: dObj[area] });
                });
            });
        });

        if (!rows.length) {
            cont.innerHTML = `<div class="empty-state"><i class="fas fa-sliders"></i>No hay listas específicas ni modos abiertos configurados para este filtro.</div>`;
            return;
        }

        cont.innerHTML = rows.map(r => {
            const isOpen = r.val && !Array.isArray(r.val) && r.val.tipo === 'abierto';
            const destLabel = r.dest === '__GENERAL__'
                ? 'General'
                : (r.dest.includes('||')
                    ? r.dest.split('||').map(escapeHtml).join(' <i class="fas fa-angle-right mx-1 text-muted"></i> ')
                    : escapeHtml(r.dest));
            const pagTitle = titleByArea.get(r.area) || r.area;
            const badge = isOpen
                ? `<span class="tag-chip tag-green"><i class="fas fa-keyboard"></i> Campo abierto</span>`
                : `<span class="tag-chip tag-blue"><i class="fas fa-list"></i> ${(Array.isArray(r.val) ? r.val.length : 0)} opciones</span>`;
            const preview = !isOpen && Array.isArray(r.val)
                ? r.val.slice(0, 3).map(x => `<span class="tag-chip tag-slate">${escapeHtml(x)}</span>`).join('') +
                  (r.val.length > 3 ? `<span class="tag-chip tag-purple">+${r.val.length - 3}</span>` : '')
                : '';

            const payload = escapeHtml(JSON.stringify({ proy: r.proy, dest: r.dest, area: r.area }));
            return `
                <div class="item-row">
                    <div class="item-main">
                        <div class="item-text">
                            <div class="item-title">${escapeHtml(r.proy)} · ${destLabel}</div>
                            <div class="item-meta">
                                <span class="tag-chip tag-purple">${escapeHtml(pagTitle)}</span>
                                ${badge}
                                ${preview}
                            </div>
                        </div>
                    </div>
                    <div class="item-actions">
                        <button type="button" class="btn-icon" data-edit-lista-rule="${payload}" title="Editar regla">
                            <i class="fas fa-pen"></i>
                        </button>
                        <button type="button" class="btn-icon danger" data-del-lista-rule="${payload}" title="Eliminar regla">
                            <i class="fas fa-trash"></i>
                        </button>
                    </div>
                </div>
            `;
        }).join('');
    }

    // ==================== TAB 7: SIMULADOR DE FILTROS ====================
    function resolverReglaFiltroSimulador(proyecto, ubicacion, subUbicacion) {
        const raw = configDraft?.filtros?.[proyecto];
        const todas = configDraft?.pages || [];
        if (!raw) {
            return { tipo: 'default', regla: null, paginas: [...todas] };
        }
        const reglas = Array.isArray(raw) ? raw : [raw];
        const reglasProy = [], reglasUbi = [], reglasSub = [];
        reglas.forEach(r => {
            const tieneU = Array.isArray(r.ubicaciones) && r.ubicaciones.length > 0;
            const tieneS = Array.isArray(r.subUbicaciones) && r.subUbicaciones.length > 0;
            if (tieneU && tieneS) reglasSub.push(r);
            else if (tieneU) reglasUbi.push(r);
            else reglasProy.push(r);
        });

        let ganadora = null;
        let tipo = 'default';
        if (ubicacion && subUbicacion) {
            ganadora = reglasSub.find(r => r.ubicaciones.includes(ubicacion) && r.subUbicaciones.includes(subUbicacion)) || null;
            if (ganadora) tipo = 'sububicacion';
        }
        if (!ganadora && ubicacion) {
            ganadora = reglasUbi.find(r => r.ubicaciones.includes(ubicacion)) || null;
            if (ganadora) tipo = 'ubicacion';
        }
        if (!ganadora && reglasProy.length) {
            ganadora = reglasProy[0];
            tipo = 'proyecto';
        }

        if (ganadora && Array.isArray(ganadora.paginas)) {
            const byId = new Map(todas.map(p => [p.id, p]));
            const p1 = byId.get('pagina-1');
            const pf = byId.get('pagina-final');
            const ordenadas = [];
            const vistas = new Set(['pagina-1', 'pagina-final']);
            ganadora.paginas.forEach(pid => {
                if (vistas.has(pid)) return;
                const pg = byId.get(pid);
                if (pg) {
                    vistas.add(pid);
                    ordenadas.push(pg);
                }
            });
            const filtradas = [
                ...(p1 ? [p1] : []),
                ...ordenadas,
                ...(pf ? [pf] : [])
            ];
            return { tipo, regla: ganadora, paginas: filtradas };
        }
        return { tipo: 'default', regla: null, paginas: [...todas] };
    }

    function resolverListaMultipleSimulador(proyecto, ubicacion, subUbicacion, areaKey) {
        const pObj = configDraft?.listasEspecificas?.[proyecto];
        if (!pObj || !areaKey) return null;
        if (ubicacion && subUbicacion && pObj[`${ubicacion}||${subUbicacion}`]?.[areaKey] !== undefined) {
            return pObj[`${ubicacion}||${subUbicacion}`][areaKey];
        }
        if (ubicacion && pObj[ubicacion]?.[areaKey] !== undefined) {
            return pObj[ubicacion][areaKey];
        }
        return null;
    }

    function renderSimuladorTab() {
        const selProy = document.getElementById('simProyectoSelect');
        if (!selProy) return;
        const proyectos = getProyectosOrdenados();
        const prev = selProy.value;
        selProy.innerHTML = proyectos.map(p => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`).join('');
        if (prev && proyectos.includes(prev)) selProy.value = prev;
        else if (selectedProject && proyectos.includes(selectedProject)) selProy.value = selectedProject;
        actualizarSimuladorUbicaciones();
    }

    function actualizarSimuladorUbicaciones() {
        const proy = document.getElementById('simProyectoSelect')?.value || '';
        const selUbi = document.getElementById('simUbicacionSelect');
        if (!selUbi) return;
        const ubis = (configDraft?.proyectos?.[proy] || []).slice().sort((a, b) => a.localeCompare(b, 'es'));
        const prev = selUbi.value;
        if (!ubis.length) {
            selUbi.innerHTML = `<option value="">(Sin ubicaciones específicas)</option>`;
        } else {
            selUbi.innerHTML = ubis.map(u => `<option value="${escapeHtml(u)}">${escapeHtml(u)}</option>`).join('');
            if (prev && ubis.includes(prev)) selUbi.value = prev;
        }
        actualizarSimuladorSubUbicaciones();
    }

    function actualizarSimuladorSubUbicaciones() {
        const proy = document.getElementById('simProyectoSelect')?.value || '';
        const ubi = document.getElementById('simUbicacionSelect')?.value || '';
        const selSub = document.getElementById('simSubUbicacionSelect');
        const wrap = document.getElementById('simSubUbiWrap');
        if (!selSub) return;
        const subs = ubi ? getSubUbicacionesDe(proy, ubi) : [];
        const prev = selSub.value;
        if (!subs.length) {
            selSub.innerHTML = `<option value="">(Sin sub-ubicaciones)</option>`;
            if (wrap) wrap.style.opacity = '0.6';
        } else {
            selSub.innerHTML = subs.map(s => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');
            if (prev && subs.includes(prev)) selSub.value = prev;
            if (wrap) wrap.style.opacity = '1';
        }
        renderResultadoSimulador();
    }

    function renderResultadoSimulador() {
        const proy = document.getElementById('simProyectoSelect')?.value || '';
        const ubi = document.getElementById('simUbicacionSelect')?.value || '';
        const sub = document.getElementById('simSubUbicacionSelect')?.value || '';
        const banner = document.getElementById('simReglaBanner');
        const cont = document.getElementById('simPreviewLista');
        if (!banner || !cont) return;

        if (!proy) {
            banner.className = 'sim-rule-banner is-default mb-3';
            banner.innerHTML = `<span>Agrega al menos un proyecto para usar el simulador.</span>`;
            cont.innerHTML = '';
            return;
        }

        const res = resolverReglaFiltroSimulador(proy, ubi, sub);
        const paginasCalif = res.paginas.filter(p => p.id !== 'pagina-1' && p.id !== 'pagina-final');
        let totalPregs = 0;
        paginasCalif.forEach(p => {
            totalPregs += (p.areaKey && Array.isArray(configDraft.questions?.[p.areaKey])) ? configDraft.questions[p.areaKey].length : 0;
        });

        const destinoTxt = [proy, ubi, sub].filter(Boolean).join(' → ');
        let reglaDesc = 'Sin filtro específico: el supervisor verá todas las páginas del formulario.';
        if (res.tipo === 'sububicacion') reglaDesc = 'Regla aplicada: Filtro exacto por Sub-Ubicación (prioridad máxima).';
        else if (res.tipo === 'ubicacion') reglaDesc = 'Regla aplicada: Filtro por Ubicación.';
        else if (res.tipo === 'proyecto') reglaDesc = 'Regla aplicada: Filtro general de todo el proyecto.';

        banner.className = `sim-rule-banner ${res.tipo === 'default' ? 'is-default' : ''} mb-3`;
        banner.innerHTML = `
            <div>
                <div class="fw-bold"><i class="fas fa-location-dot me-1 text-primary"></i>${escapeHtml(destinoTxt)}</div>
                <div class="small text-muted">${escapeHtml(reglaDesc)}</div>
            </div>
            <div class="d-flex gap-2 flex-wrap align-items-center">
                <span class="tag-chip tag-blue">${paginasCalif.length} área${paginasCalif.length === 1 ? '' : 's'} de evaluación</span>
                <span class="tag-chip tag-green">${totalPregs} pregunta${totalPregs === 1 ? '' : 's'}</span>
                <button type="button" class="btn btn-sm btn-outline-primary" data-sim-goto-filtros="${escapeHtml(proy)}">
                    <i class="fas fa-filter me-1"></i>Editar filtros
                </button>
            </div>
        `;

        cont.innerHTML = res.paginas.map((p, idx) => {
            const isFixed = p.id === 'pagina-1' || p.id === 'pagina-final';
            const tipo = getTipoPagina(p);
            const pregs = (!isFixed && p.areaKey && Array.isArray(configDraft.questions?.[p.areaKey]))
                ? configDraft.questions[p.areaKey]
                : [];

            let listaHtml = '';
            if (!isFixed && tipo === 'multiple') {
                const regLista = resolverListaMultipleSimulador(proy, ubi, sub, p.areaKey);
                if (regLista && !Array.isArray(regLista) && regLista.tipo === 'abierto') {
                    listaHtml = `<div class="small"><span class="tag-chip tag-green"><i class="fas fa-keyboard"></i> Campo abierto libre</span></div>`;
                } else if (Array.isArray(regLista) && regLista.length) {
                    listaHtml = `<div class="small"><span class="tag-chip tag-blue"><i class="fas fa-list"></i> Lista fija (${regLista.length}):</span> <span class="text-muted">${escapeHtml(regLista.slice(0, 5).join(', '))}${regLista.length > 5 ? ` +${regLista.length - 5}` : ''}</span></div>`;
                } else {
                    listaHtml = `<div class="small"><span class="tag-chip tag-slate">Modo estándar (${escapeHtml(p.nombreItem || 'Elemento')})</span></div>`;
                }
            }

            return `
                <div class="sim-page-card ${isFixed ? 'is-fixed' : ''}">
                    <div class="sim-page-head">
                        <div class="sim-page-title">
                            <span class="order-num">${idx + 1}</span>
                            <span>${escapeHtml(p.titulo || p.id)}</span>
                        </div>
                        ${isFixed
                            ? `<span class="tag-chip tag-slate">Fija</span>`
                            : (tipo === 'multiple'
                                ? `<span class="tag-chip tag-purple">Múltiple</span>`
                                : `<span class="tag-chip tag-blue">Simple</span>`)}
                    </div>
                    ${listaHtml}
                    ${!isFixed ? `
                        <div class="d-flex justify-content-between align-items-center mt-1">
                            <details class="sim-details flex-grow-1">
                                <summary>Ver ${pregs.length} pregunta${pregs.length === 1 ? '' : 's'}</summary>
                                ${pregs.length
                                    ? `<ol class="sim-q-list">${pregs.map(q => `<li>${escapeHtml(q)}</li>`).join('')}</ol>`
                                    : `<div class="small text-muted mt-1">Sin preguntas configuradas en esta área.</div>`}
                            </details>
                            <button type="button" class="btn-icon ms-2" data-sim-goto-area="${escapeHtml(p.areaKey || '')}" title="Editar preguntas de esta área">
                                <i class="fas fa-pen"></i>
                            </button>
                        </div>
                    ` : `<div class="small text-muted">${p.id === 'pagina-1' ? 'Portada con selección de fecha, supervisor y ubicación.' : 'Cierre del reporte, observaciones y generación de PDF.'}</div>`}
                </div>
            `;
        }).join('');
    }

    // ==================== CLONAR CONFIGURACIÓN ENTRE PROYECTOS ====================
    async function clonarFiltrosYListasProyecto() {
        const origen = document.getElementById('filtroProyectoSelect')?.value || '';
        const proyectos = getProyectosOrdenados().filter(p => p !== origen);
        if (!origen) {
            toast('warning', 'Selecciona un proyecto origen primero.');
            return;
        }
        if (!proyectos.length) {
            toast('warning', 'Necesitas al menos otro proyecto destino para clonar.');
            return;
        }

        const opcionesHtml = proyectos.map(p => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`).join('');
        const reglasOrigen = getReglasFiltroProyecto(origen).length;
        const listasOrigen = Object.keys(configDraft.listasEspecificas?.[origen] || {}).length;
        const subsOrigen = Object.keys(configDraft.subUbicaciones?.[origen] || {}).length;

        const { value: formVals } = await Swal.fire({
            title: `Clonar desde "${origen}"`,
            html: `
                <div class="text-start">
                    <label class="form-label small fw-bold" for="swalCloneDest">Proyecto destino</label>
                    <select id="swalCloneDest" class="form-select mb-3">${opcionesHtml}</select>
                    <div class="form-check mb-2">
                        <input class="form-check-input" type="checkbox" id="swalCloneFiltros" ${reglasOrigen ? 'checked' : ''}>
                        <label class="form-check-label small" for="swalCloneFiltros">Copiar reglas de filtro (${reglasOrigen})</label>
                    </div>
                    <div class="form-check mb-2">
                        <input class="form-check-input" type="checkbox" id="swalCloneListas" ${listasOrigen ? 'checked' : ''}>
                        <label class="form-check-label small" for="swalCloneListas">Copiar listas y modo múltiple (${listasOrigen})</label>
                    </div>
                    <div class="form-check">
                        <input class="form-check-input" type="checkbox" id="swalCloneSubs">
                        <label class="form-check-label small" for="swalCloneSubs">Copiar sub-ubicaciones (${subsOrigen})</label>
                    </div>
                </div>
            `,
            showCancelButton: true,
            confirmButtonText: 'Clonar configuración',
            cancelButtonText: 'Cancelar',
            confirmButtonColor: '#2563eb',
            preConfirm: () => {
                const destino = document.getElementById('swalCloneDest')?.value || '';
                const copiarFiltros = !!document.getElementById('swalCloneFiltros')?.checked;
                const copiarListas = !!document.getElementById('swalCloneListas')?.checked;
                const copiarSubs = !!document.getElementById('swalCloneSubs')?.checked;
                if (!destino) { Swal.showValidationMessage('Selecciona un proyecto destino.'); return false; }
                if (!copiarFiltros && !copiarListas && !copiarSubs) {
                    Swal.showValidationMessage('Marca al menos una opción para clonar.');
                    return false;
                }
                return { destino, copiarFiltros, copiarListas, copiarSubs };
            }
        });
        if (!formVals) return;

        const { destino, copiarFiltros, copiarListas, copiarSubs } = formVals;
        if (copiarFiltros) {
            const reglas = getReglasFiltroProyecto(origen);
            if (reglas.length) configDraft.filtros[destino] = deepClone(reglas);
        }
        if (copiarListas && configDraft.listasEspecificas?.[origen]) {
            configDraft.listasEspecificas[destino] = deepClone(configDraft.listasEspecificas[origen]);
        }
        if (copiarSubs && configDraft.subUbicaciones?.[origen]) {
            configDraft.subUbicaciones[destino] = deepClone(configDraft.subUbicaciones[origen]);
        }

        marcarCambios(true);
        const selFiltro = document.getElementById('filtroProyectoSelect');
        if (selFiltro) selFiltro.value = destino;
        renderTodo();
        toast('success', `Configuración clonada de "${origen}" a "${destino}"`);
    }

    // ==================== BÚSQUEDA RÁPIDA GLOBAL ====================
    function renderBusquedaGlobal(rawQuery) {
        const box = document.getElementById('globalSearchResults');
        if (!box) return;
        const q = String(rawQuery || '').trim().toLowerCase();
        if (q.length < 2 || !configDraft) {
            box.style.display = 'none';
            box.innerHTML = '';
            return;
        }

        const hits = [];
        // Proyectos y ubicaciones
        getProyectosOrdenados().forEach(proy => {
            if (proy.toLowerCase().includes(q)) {
                hits.push({
                    icon: 'fa-building text-primary',
                    title: proy,
                    sub: `Proyecto · ${(configDraft.proyectos[proy] || []).length} ubicaciones`,
                    action: { tab: 'proyectos', proy }
                });
            }
            (configDraft.proyectos[proy] || []).forEach(ubi => {
                if (ubi.toLowerCase().includes(q)) {
                    hits.push({
                        icon: 'fa-map-marker-alt text-info',
                        title: ubi,
                        sub: `Ubicación en ${proy}`,
                        action: { tab: 'proyectos', proy }
                    });
                }
            });
        });

        // Páginas
        getPaginasConfigurables().forEach(p => {
            if ((p.titulo || '').toLowerCase().includes(q) || (p.areaKey || '').toLowerCase().includes(q)) {
                hits.push({
                    icon: 'fa-layer-group text-purple',
                    title: p.titulo,
                    sub: `Página (${getTipoPagina(p)}) · ${(configDraft.questions?.[p.areaKey] || []).length} preguntas`,
                    action: { tab: 'paginas' }
                });
            }
        });

        // Preguntas
        const titleByArea = new Map();
        getPaginasConfigurables().forEach(p => { if (p.areaKey) titleByArea.set(p.areaKey, p.titulo); });
        Object.entries(configDraft.questions || {}).forEach(([area, arr]) => {
            if (!Array.isArray(arr)) return;
            arr.forEach(txt => {
                if (String(txt || '').toLowerCase().includes(q)) {
                    hits.push({
                        icon: 'fa-list-check text-success',
                        title: txt,
                        sub: `Pregunta en ${titleByArea.get(area) || area}`,
                        action: { tab: 'preguntas', area, filterText: rawQuery.trim() }
                    });
                }
            });
        });

        if (!hits.length) {
            box.innerHTML = `<div class="p-3 text-center small text-muted">Sin resultados para "${escapeHtml(rawQuery.trim())}"</div>`;
            box.style.display = 'block';
            return;
        }

        box.innerHTML = hits.slice(0, 18).map((h, i) => `
            <button type="button" class="gs-item" data-gs-action="${escapeHtml(JSON.stringify(h.action))}">
                <i class="fas ${h.icon} mt-1"></i>
                <div>
                    <div class="gs-item-title">${escapeHtml(h.title)}</div>
                    <div class="gs-item-sub">${escapeHtml(h.sub)}</div>
                </div>
            </button>
        `).join('');
        box.style.display = 'block';
    }

    function ejecutarAccionBusquedaGlobal(action) {
        const box = document.getElementById('globalSearchResults');
        const inp = document.getElementById('globalEditorSearch');
        if (box) box.style.display = 'none';
        if (inp) inp.value = '';
        if (!action || !action.tab) return;

        cambiarTab(action.tab);
        if (action.tab === 'proyectos' && action.proy) {
            selectedProject = action.proy;
            const bp = document.getElementById('buscarProyectoInput');
            if (bp) bp.value = '';
            renderProyectos();
        } else if (action.tab === 'preguntas' && action.area) {
            selectedAreaKey = action.area;
            renderPreguntasTab();
            const bq = document.getElementById('buscarPreguntaInput');
            if (bq) {
                bq.value = action.filterText || '';
                renderListaPreguntas();
            }
        }
    }

    // ==================== TAB 5: GEOCERCAS GPS ====================
    let geoMap = null;
    let geoMarker = null;
    let geoCircle = null;
    let geoBaseLayerCalles = null;
    let geoBaseLayerSat = null;
    let geoBaseLayerLabels = null;
    let geoMapModoActual = 'calles';
    const GEO_DEFAULT_CENTER = [14.0818, -87.2068]; // Tegucigalpa, Honduras
    const GEO_GEOAPIFY_KEY = '8583cb8c813242e8b1c1832272d20839';

    function ensureGeocercasObj() {
        if (!configDraft.geocercas || typeof configDraft.geocercas !== 'object') {
            configDraft.geocercas = {};
        }
        return configDraft.geocercas;
    }

    function obtenerClaveGeoActual() {
        const p = document.getElementById('geoProyectoSelect')?.value || '';
        const u = document.getElementById('geoUbicacionSelect')?.value || '';
        const s = document.getElementById('geoSubUbicacionSelect')?.value || '';
        if (!p) return '';
        return window.SUPERVISION_CATALOGOS.claveGeocerca(p, u, u ? s : '');
    }

    function setModoMapaGeocerca(modo) {
        geoMapModoActual = modo === 'satelite' ? 'satelite' : 'calles';
        document.getElementById('btnGeoMapCalles')?.classList.toggle('active', geoMapModoActual === 'calles');
        document.getElementById('btnGeoMapSat')?.classList.toggle('active', geoMapModoActual === 'satelite');
        if (!geoMap) return;
        if (geoMapModoActual === 'satelite') {
            if (geoBaseLayerCalles && geoMap.hasLayer(geoBaseLayerCalles)) geoMap.removeLayer(geoBaseLayerCalles);
            if (geoBaseLayerSat && !geoMap.hasLayer(geoBaseLayerSat)) geoBaseLayerSat.addTo(geoMap);
            if (geoBaseLayerLabels && !geoMap.hasLayer(geoBaseLayerLabels)) geoBaseLayerLabels.addTo(geoMap);
        } else {
            if (geoBaseLayerSat && geoMap.hasLayer(geoBaseLayerSat)) geoMap.removeLayer(geoBaseLayerSat);
            if (geoBaseLayerLabels && geoMap.hasLayer(geoBaseLayerLabels)) geoMap.removeLayer(geoBaseLayerLabels);
            if (geoBaseLayerCalles && !geoMap.hasLayer(geoBaseLayerCalles)) geoBaseLayerCalles.addTo(geoMap);
        }
    }

    function asegurarMapaGeocerca() {
        const el = document.getElementById('geoEditorMap');
        if (!el || typeof window.L === 'undefined') return null;
        if (geoMap) return geoMap;

        geoMap = window.L.map(el, { zoomControl: false, attributionControl: false }).setView(GEO_DEFAULT_CENTER, 13);
        window.L.control.zoom({ position: 'bottomright' }).addTo(geoMap);

        geoBaseLayerCalles = window.L.tileLayer(
            `https://maps.geoapify.com/v1/tile/osm-bright/{z}/{x}/{y}.png?apiKey=${GEO_GEOAPIFY_KEY}`,
            { maxZoom: 20, maxNativeZoom: 20 }
        );
        let fallbackCargado = false;
        geoBaseLayerCalles.on('tileerror', () => {
            if (fallbackCargado || !geoMap) return;
            fallbackCargado = true;
            const prevLayer = geoBaseLayerCalles;
            geoBaseLayerCalles = window.L.tileLayer(
                'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png',
                { subdomains: 'abcd', maxZoom: 20, maxNativeZoom: 19 }
            );
            if (geoMapModoActual === 'calles') {
                try { geoMap.removeLayer(prevLayer); } catch (e) {}
                geoBaseLayerCalles.addTo(geoMap);
            }
        });

        geoBaseLayerSat = window.L.tileLayer(
            'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
            { maxZoom: 20, maxNativeZoom: 18 }
        );
        geoBaseLayerLabels = window.L.tileLayer(
            'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
            { maxZoom: 20, maxNativeZoom: 18, opacity: 0.9 }
        );

        setModoMapaGeocerca(geoMapModoActual);

        geoMap.on('click', (ev) => {
            if (!ev || !ev.latlng) return;
            establecerPuntoMapaGeocerca(ev.latlng.lat, ev.latlng.lng, false);
        });
        return geoMap;
    }

    function actualizarCirculoMapaGeocerca(centrar = false) {
        const lat = Number(document.getElementById('geoLatInput')?.value);
        const lng = Number(document.getElementById('geoLngInput')?.value);
        const radio = Math.min(50000, Math.max(25, Math.round(Number(document.getElementById('geoRadioInput')?.value) || 200)));
        const lbl = document.getElementById('geoRadioLabel');
        if (lbl) lbl.textContent = radio >= 1000 ? `${(radio / 1000).toFixed(2).replace(/\.00$/, '')} km (${radio} m)` : `${radio} m`;

        const map = asegurarMapaGeocerca();
        if (!map) return;
        if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
            if (geoMarker) { map.removeLayer(geoMarker); geoMarker = null; }
            if (geoCircle) { map.removeLayer(geoCircle); geoCircle = null; }
            return;
        }

        const pos = [lat, lng];
        if (!geoMarker) {
            geoMarker = window.L.marker(pos, { draggable: true }).addTo(map);
            geoMarker.on('dragend', () => {
                const ll = geoMarker.getLatLng();
                establecerPuntoMapaGeocerca(ll.lat, ll.lng, false);
            });
        } else {
            geoMarker.setLatLng(pos);
        }

        const color = '#2563eb';
        if (!geoCircle) {
            geoCircle = window.L.circle(pos, {
                radius: radio,
                color: color,
                fillColor: color,
                fillOpacity: 0.16,
                weight: 2
            }).addTo(map);
        } else {
            geoCircle.setLatLng(pos);
            geoCircle.setRadius(radio);
            geoCircle.setStyle({ color, fillColor: color });
        }

        if (centrar) {
            try {
                const bounds = geoCircle.getBounds();
                if (bounds && bounds.isValid()) {
                    map.fitBounds(bounds.pad(0.35), { maxZoom: 17 });
                } else {
                    map.setView(pos, 16);
                }
            } catch (e) {
                map.setView(pos, 16);
            }
        }
    }

    function establecerPuntoMapaGeocerca(lat, lng, centrar = true) {
        const latInp = document.getElementById('geoLatInput');
        const lngInp = document.getElementById('geoLngInput');
        if (latInp) latInp.value = Number(lat).toFixed(6);
        if (lngInp) lngInp.value = Number(lng).toFixed(6);
        actualizarCirculoMapaGeocerca(centrar);
    }

    function cargarFormularioGeocercaActual() {
        const p = document.getElementById('geoProyectoSelect')?.value || '';
        const u = document.getElementById('geoUbicacionSelect')?.value || '';
        const s = u ? (document.getElementById('geoSubUbicacionSelect')?.value || '') : '';
        const geocercas = ensureGeocercasObj();
        const clave = window.SUPERVISION_CATALOGOS.claveGeocerca(p, u, s);
        const exacta = clave ? geocercas[clave] : null;
        const heredada = (!exacta && p)
            ? window.SUPERVISION_CATALOGOS.obtenerGeocercaAplicable(p, u, s, geocercas)
            : null;

        const banner = document.getElementById('geoScopeBanner');
        const bannerTxt = document.getElementById('geoScopeBannerText');
        const btnDel = document.getElementById('btnEliminarGeocercaActual');
        const latInp = document.getElementById('geoLatInput');
        const lngInp = document.getElementById('geoLngInput');
        const radInp = document.getElementById('geoRadioInput');
        const radSld = document.getElementById('geoRadioSlider');
        const actChk = document.getElementById('geoActivoCheck');
        const blqChk = document.getElementById('geoBloquearCheck');

        if (banner) {
            banner.classList.remove('is-configured', 'is-inherited');
        }

        const nivelLabel = s ? `Sub-Ubicación: ${p} · ${u} · ${s}` : (u ? `Ubicación: ${p} · ${u}` : `Proyecto (General): ${p}`);

        if (exacta) {
            if (banner) banner.classList.add('is-configured');
            if (bannerTxt) bannerTxt.textContent = `Geocerca propia configurada para ${nivelLabel} (${exacta.radioM} m · ${exacta.activo !== false ? 'Activa' : 'Pausada'}).`;
            if (btnDel) btnDel.style.display = 'inline-flex';
            if (latInp) latInp.value = Number(exacta.lat).toFixed(6);
            if (lngInp) lngInp.value = Number(exacta.lng).toFixed(6);
            if (radInp) radInp.value = String(exacta.radioM || 200);
            if (radSld) radSld.value = String(Math.min(2000, Math.max(25, exacta.radioM || 200)));
            if (actChk) actChk.checked = exacta.activo !== false;
            if (blqChk) blqChk.checked = Boolean(exacta.bloquearFuera);
            actualizarCirculoMapaGeocerca(true);
        } else {
            if (btnDel) btnDel.style.display = 'none';
            if (heredada) {
                if (banner) banner.classList.add('is-inherited');
                if (bannerTxt) bannerTxt.textContent = `Sin geocerca propia aquí. Heredará "${heredada.etiqueta}" (${heredada.radioM} m). Haz clic en el mapa si deseas sobrescribirla.`;
                if (latInp) latInp.value = Number(heredada.lat).toFixed(6);
                if (lngInp) lngInp.value = Number(heredada.lng).toFixed(6);
                if (radInp) radInp.value = String(heredada.radioM || 200);
                if (radSld) radSld.value = String(Math.min(2000, Math.max(25, heredada.radioM || 200)));
                if (actChk) actChk.checked = true;
                if (blqChk) blqChk.checked = Boolean(heredada.bloquearFuera);
                actualizarCirculoMapaGeocerca(true);
            } else {
                if (bannerTxt) bannerTxt.textContent = `Sin geocerca configurada para ${nivelLabel}. Haz clic en el mapa o pega coordenadas de Google Maps.`;
                if (latInp) latInp.value = '';
                if (lngInp) lngInp.value = '';
                if (radInp) radInp.value = '200';
                if (radSld) radSld.value = '200';
                if (actChk) actChk.checked = true;
                if (blqChk) blqChk.checked = false;
                actualizarCirculoMapaGeocerca(false);
            }
        }
    }

    function actualizarSelectGeoSub(subPre = '') {
        const p = document.getElementById('geoProyectoSelect')?.value || '';
        const u = document.getElementById('geoUbicacionSelect')?.value || '';
        const selSub = document.getElementById('geoSubUbicacionSelect');
        if (!selSub) return;
        const subs = u ? getSubUbicacionesDe(p, u) : [];
        selSub.innerHTML = `<option value="">Toda la ubicación</option>` +
            subs.map(s => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');
        selSub.disabled = !u || !subs.length;
        if (subPre && subs.includes(subPre)) selSub.value = subPre;
        cargarFormularioGeocercaActual();
    }

    function actualizarSelectGeoUbi(ubiPre = '', subPre = '') {
        const p = document.getElementById('geoProyectoSelect')?.value || '';
        const selUbi = document.getElementById('geoUbicacionSelect');
        if (!selUbi) return;
        const ubis = (configDraft && configDraft.proyectos && Array.isArray(configDraft.proyectos[p]))
            ? configDraft.proyectos[p]
            : [];
        selUbi.innerHTML = `<option value="">Todo el proyecto (General)</option>` +
            ubis.map(u => `<option value="${escapeHtml(u)}">${escapeHtml(u)}</option>`).join('');
        if (ubiPre && ubis.includes(ubiPre)) selUbi.value = ubiPre;
        actualizarSelectGeoSub(subPre);
    }

    function renderResumenGeocercasLista() {
        const cont = document.getElementById('resumenGeocercasLista');
        if (!cont) return;
        const filtroProy = document.getElementById('filtroResumenGeocercasProyecto')?.value || '';
        const geocercas = ensureGeocercasObj();
        const items = Object.keys(geocercas)
            .map(k => ({ clave: k, ...geocercas[k] }))
            .filter(g => !filtroProy || g.proyecto === filtroProy)
            .sort((a, b) => a.proyecto.localeCompare(b.proyecto, 'es') || a.ubicacion.localeCompare(b.ubicacion, 'es') || a.subUbicacion.localeCompare(b.subUbicacion, 'es'));

        if (!items.length) {
            cont.innerHTML = `<div class="empty-state"><i class="fas fa-location-crosshairs"></i>Aún no hay geocercas configuradas${filtroProy ? ` para ${escapeHtml(filtroProy)}` : ''}. Selecciona un proyecto a la izquierda y marca el punto en el mapa.</div>`;
            return;
        }

        cont.innerHTML = items.map(g => {
            const nivelTag = g.subUbicacion
                ? `<span class="tag-chip tag-purple">Sub-Ubicación</span>`
                : (g.ubicacion ? `<span class="tag-chip tag-blue">Ubicación</span>` : `<span class="tag-chip tag-slate">Proyecto General</span>`);
            const estadoTag = g.activo !== false
                ? `<span class="tag-chip tag-green">Activa</span>`
                : `<span class="tag-chip tag-amber">Pausada</span>`;
            const titulo = [g.proyecto, g.ubicacion, g.subUbicacion].filter(Boolean).join(' · ');
            const keyEsc = escapeHtml(g.clave);
            return `
                <div class="item-row">
                    <div class="item-main">
                        <div class="item-title">${escapeHtml(titulo)}</div>
                        <div class="item-meta">
                            ${nivelTag}
                            <span class="tag-chip tag-blue geo-num"><i class="fas fa-circle-dot me-1"></i>Radio ${Number(g.radioM)} m</span>
                            ${estadoTag}
                        </div>
                        <div class="small text-muted mt-1 geo-num">${Number(g.lat).toFixed(5)}, ${Number(g.lng).toFixed(5)}</div>
                    </div>
                    <div class="item-actions">
                        <button type="button" class="btn-icon" data-edit-geo="${keyEsc}" title="Editar geocerca">
                            <i class="fas fa-pen"></i>
                        </button>
                        <button type="button" class="btn-icon danger" data-del-geo="${keyEsc}" title="Eliminar geocerca">
                            <i class="fas fa-trash"></i>
                        </button>
                    </div>
                </div>
            `;
        }).join('');
    }

    function renderGeocercasTab() {
        const proys = getProyectosOrdenados();
        const selP = document.getElementById('geoProyectoSelect');
        const selFiltro = document.getElementById('filtroResumenGeocercasProyecto');
        if (selP) {
            const prev = selP.value;
            selP.innerHTML = proys.map(p => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`).join('');
            if (prev && proys.includes(prev)) selP.value = prev;
        }
        if (selFiltro) {
            const prevF = selFiltro.value;
            selFiltro.innerHTML = `<option value="">Todos los proyectos</option>` +
                proys.map(p => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`).join('');
            if (prevF && proys.includes(prevF)) selFiltro.value = prevF;
        }
        const ubiPrev = document.getElementById('geoUbicacionSelect')?.value || '';
        const subPrev = document.getElementById('geoSubUbicacionSelect')?.value || '';
        actualizarSelectGeoUbi(ubiPrev, subPrev);
        renderResumenGeocercasLista();
    }

    function guardarGeocercaActual() {
        const p = document.getElementById('geoProyectoSelect')?.value || '';
        const u = document.getElementById('geoUbicacionSelect')?.value || '';
        const s = u ? (document.getElementById('geoSubUbicacionSelect')?.value || '') : '';
        const lat = Number(document.getElementById('geoLatInput')?.value);
        const lng = Number(document.getElementById('geoLngInput')?.value);
        const radioM = Math.round(Number(document.getElementById('geoRadioInput')?.value));
        const activo = Boolean(document.getElementById('geoActivoCheck')?.checked);
        const bloquearFuera = Boolean(document.getElementById('geoBloquearCheck')?.checked);

        if (!p) {
            toast('warning', 'Selecciona un proyecto primero');
            return;
        }
        if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
            toast('warning', 'Marca un punto en el mapa o ingresa latitud y longitud válidas');
            return;
        }
        if (!Number.isFinite(radioM) || radioM < 25 || radioM > 50000) {
            toast('warning', 'El radio debe estar entre 25 y 50,000 metros');
            return;
        }

        const geocercas = ensureGeocercasObj();
        const clave = window.SUPERVISION_CATALOGOS.claveGeocerca(p, u, s);
        geocercas[clave] = {
            proyecto: p,
            ubicacion: u,
            subUbicacion: s,
            lat: Number(lat.toFixed(6)),
            lng: Number(lng.toFixed(6)),
            radioM,
            activo,
            bloquearFuera
        };
        marcarCambios(true);
        cargarFormularioGeocercaActual();
        renderResumenGeocercasLista();
        toast('success', 'Geocerca guardada en el borrador. Recuerda publicar cambios.');
    }

    async function eliminarGeocercaPorClave(clave) {
        const geocercas = ensureGeocercasObj();
        if (!clave || !geocercas[clave]) return;
        const label = clave.replace(/\|\|/g, ' · ');
        const conf = await Swal.fire({
            icon: 'warning',
            title: '¿Eliminar geocerca?',
            text: label,
            showCancelButton: true,
            confirmButtonText: 'Sí, eliminar',
            cancelButtonText: 'Cancelar',
            confirmButtonColor: '#dc2626'
        });
        if (!conf.isConfirmed) return;
        delete geocercas[clave];
        marcarCambios(true);
        cargarFormularioGeocercaActual();
        renderResumenGeocercasLista();
        toast('info', 'Geocerca eliminada del borrador');
    }

    // ==================== RENDER GLOBAL ====================
    function renderTodo() {
        actualizarBarraPublicacion();
        actualizarResumenStats();
        renderHealthBar();
        renderProyectos();
        renderSubUbicacionesTab();
        renderPaginas();
        renderPreguntasTab();
        renderFiltrosTab();
        renderListasTab();
        renderGeocercasTab();
    }

    function cambiarTab(tabName) {
        const aliasMap = { sububicaciones: 'proyectos', preguntas: 'paginas', simulador: 'filtros' };
        const target = aliasMap[tabName] || tabName;
        document.querySelectorAll('.editor-tab-btn').forEach(btn => {
            btn.classList.toggle('active', btn.getAttribute('data-tab') === target);
        });
        document.querySelectorAll('.editor-tab-pane').forEach(pane => {
            pane.classList.toggle('active', pane.id === `tab-${target}`);
        });
        if (target === 'filtros') renderChecklistPaginasSitio();
        if (target === 'geocercas') {
            renderGeocercasTab();
            setTimeout(() => {
                const map = asegurarMapaGeocerca();
                if (map) {
                    map.invalidateSize();
                    actualizarCirculoMapaGeocerca(true);
                }
            }, 90);
        }
    }

    // ==================== ACCESO Y ARRANQUE ====================
    function mostrarGateLogin() {
        const gate = document.getElementById('gateContainer');
        const app = document.getElementById('editorApp');
        if (app) app.style.display = 'none';
        if (!gate) return;
        gate.style.display = 'block';
        gate.innerHTML = `
            <div class="gate-icon"><i class="fas fa-user-shield"></i></div>
            <h2>Acceso de Administrador</h2>
            <p>Inicia sesión con una cuenta de administrador para editar proyectos, páginas, preguntas y filtros del módulo de supervisión.</p>
            <div class="d-grid gap-2">
                <button type="button" class="btn btn-primary fw-bold" id="btnGateLogin">
                    <i class="fas fa-sign-in-alt me-1"></i>Iniciar sesión
                </button>
                <a href="index.html" class="btn btn-outline-secondary">Volver al Menú</a>
            </div>
        `;
        document.getElementById('btnGateLogin')?.addEventListener('click', async () => {
            const ses = await window.SUPERVISION_AUTH.abrirModalLogin({ allowCancel: true });
            if (ses) iniciarEditorConSesion(ses);
        });
    }

    function tienePermisoEditor(sesion) {
        if (!sesion || sesion.role !== 'admin') return false;
        if (window.SUPERVISION_FB && typeof window.SUPERVISION_FB.obtenerPermisosAdminParaUsuario === 'function') {
            return Boolean(window.SUPERVISION_FB.obtenerPermisosAdminParaUsuario(sesion.email || '', sesion.role || '').editorConfig);
        }
        const em = String(sesion.email || '').trim().toLowerCase();
        return em === 'jromero@grupomacdel.com' || em === 'jeancarlozelaya@gmail.com';
    }

    function mostrarGateDenegado(sesion) {
        const gate = document.getElementById('gateContainer');
        const app = document.getElementById('editorApp');
        if (app) app.style.display = 'none';
        if (!gate) return;
        const esOtroAdmin = Boolean(sesion && sesion.role === 'admin');
        gate.style.display = 'block';
        gate.innerHTML = `
            <div class="gate-icon denied"><i class="fas fa-ban"></i></div>
            <h2>Acceso restringido</h2>
            <p>Ingresaste como <strong>${escapeHtml((sesion && (sesion.displayName || sesion.supervisor || sesion.email)) || 'Usuario')}</strong>. ${esOtroAdmin ? 'El Editor de Configuración está habilitado únicamente para el administrador principal o administradores autorizados.' : 'El Editor de Configuración está habilitado únicamente para cuentas autorizadas.'}</p>
            <div class="d-grid gap-2">
                <a href="index.html" class="btn btn-primary fw-bold">Volver al Menú de Supervisión</a>
                <button type="button" class="btn btn-outline-secondary" id="btnGateSwitchUser">Cambiar de cuenta</button>
            </div>
        `;
        document.getElementById('btnGateSwitchUser')?.addEventListener('click', async () => {
            await window.SUPERVISION_AUTH.cerrarSesionCompleta();
            mostrarGateLogin();
        });
    }

    function activarWorkspaceInmediato(sesion) {
        sesionActual = sesion;
        const gate = document.getElementById('gateContainer');
        const app = document.getElementById('editorApp');
        if (gate) gate.style.display = 'none';
        if (app) app.style.display = 'block';

        // Pintado inmediato desde borrador autoguardado o caché local (0ms sin parpadeo)
        const borradorLocal = leerBorradorAutomatico();
        const baseCache = window.SUPERVISION_CATALOGOS.getConfigActual();
        configSnapshotRemoto = deepClone(baseCache);

        if (borradorLocal) {
            configDraft = borradorLocal.config;
            autosaveSavedAtMs = borradorLocal.savedAtMs || Date.now();
            hasUnsavedChanges = true;
        } else {
            configDraft = deepClone(baseCache);
            hasUnsavedChanges = false;
        }

        reiniciarHistorialUndo();
        actualizarBarraPublicacion();
        actualizarBadgeProgreso();
        renderTodo();
    }

    async function sincronizarRemotoEnSegundoPlano({ mostrarOverlaySiTarda = false } = {}) {
        if (!window.SUPERVISION_FB) return;
        if (mostrarOverlaySiTarda) {
            showOverlayDelayed('Sincronizando configuración...', 400);
        }
        try {
            const res = await window.SUPERVISION_FB.obtenerConfigEditor();
            remoteExists = !!res.exists;
            remoteMeta = {
                version: res.version || 0,
                updatedBy: res.updatedBy || '',
                updatedAtMs: res.updatedAtMs || 0
            };
            const remotoNorm = window.SUPERVISION_CATALOGOS.normalizarConfig(res.config || window.SUPERVISION_CATALOGOS.getDefaults());
            configSnapshotRemoto = deepClone(remotoNorm);

            // Solo reemplazar el borrador visible si el usuario no tiene cambios locales pendientes
            if (!hasUnsavedChanges) {
                configDraft = deepClone(remotoNorm);
                reiniciarHistorialUndo();
                renderTodo();
            } else {
                actualizarBarraPublicacion();
                actualizarResumenStats();
            }
        } catch (err) {
            console.warn('No se pudo sincronizar configuración remota en segundo plano:', err);
        } finally {
            if (mostrarOverlaySiTarda) hideOverlay();
        }
    }

    async function iniciarEditorConSesion(sesion, { desdeLoginManual = false } = {}) {
        sesionActual = sesion;
        if (!sesion) {
            mostrarGateLogin();
            return;
        }
        if (sesion.role !== 'admin') {
            mostrarGateDenegado(sesion);
            return;
        }
        const esSuper = window.SUPERVISION_FB && typeof window.SUPERVISION_FB.esSuperAdminPrincipal === 'function'
            ? window.SUPERVISION_FB.esSuperAdminPrincipal(sesion.email || '')
            : false;
        if (!esSuper && window.SUPERVISION_FB && typeof window.SUPERVISION_FB.obtenerPermisosAdmins === 'function') {
            try { await window.SUPERVISION_FB.obtenerPermisosAdmins(true); } catch (e) {}
        }
        if (!tienePermisoEditor(sesion)) {
            mostrarGateDenegado(sesion);
            return;
        }

        activarWorkspaceInmediato(sesion);
        await sincronizarRemotoEnSegundoPlano({ mostrarOverlaySiTarda: desdeLoginManual });
    }

    // ==================== EVENTOS ====================
    function bindEventos() {
        // Undo / Redo + atajos de teclado
        document.getElementById('btnUndo')?.addEventListener('click', deshacerCambio);
        document.getElementById('btnRedo')?.addEventListener('click', rehacerCambio);
        document.addEventListener('keydown', (e) => {
            const tag = (document.activeElement?.tagName || '').toLowerCase();
            if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
            const mod = e.ctrlKey || e.metaKey;
            if (!mod) return;
            if (e.key.toLowerCase() === 'z' && !e.shiftKey) {
                if (undoStack.length) { e.preventDefault(); deshacerCambio(); }
            } else if (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey)) {
                if (redoStack.length) { e.preventDefault(); rehacerCambio(); }
            }
        });

        // Búsqueda rápida global
        const gsInput = document.getElementById('globalEditorSearch');
        const gsBox = document.getElementById('globalSearchResults');
        gsInput?.addEventListener('input', (e) => renderBusquedaGlobal(e.target.value));
        gsInput?.addEventListener('focus', (e) => {
            if (String(e.target.value || '').trim().length >= 2) renderBusquedaGlobal(e.target.value);
        });
        gsBox?.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-gs-action]');
            if (!btn) return;
            try { ejecutarAccionBusquedaGlobal(JSON.parse(btn.getAttribute('data-gs-action'))); } catch (err) {}
        });
        document.addEventListener('click', (e) => {
            if (!e.target.closest('.global-search-wrap') && gsBox) {
                gsBox.style.display = 'none';
            }
        });

        // Publicación (con resumen diff) / progreso / historial en nube / respaldo
        document.getElementById('btnPublicarFirebase')?.addEventListener('click', abrirResumenAntesDePublicar);
        document.getElementById('btnConfirmarPublicacion')?.addEventListener('click', () => {
            const nota = document.getElementById('inputNotaPublicacion')?.value || '';
            ejecutarPublicacionFirebase(nota);
        });
        document.getElementById('btnGuardarProgreso')?.addEventListener('click', guardarProgresoManual);
        document.getElementById('btnGuardarProgresoDesdeModal')?.addEventListener('click', guardarProgresoManual);
        document.getElementById('btnRestaurarProgreso')?.addEventListener('click', () => {
            abrirModalProgreso();
            cambiarTabHistorialModal('nube');
        });
        document.getElementById('btnRefrescarHistorialNube')?.addEventListener('click', cargarHistorialNube);
        document.querySelectorAll('.history-tab-btn').forEach(btn => {
            btn.addEventListener('click', () => cambiarTabHistorialModal(btn.getAttribute('data-history-tab')));
        });
        document.getElementById('listaHistorialNube')?.addEventListener('click', (e) => {
            const btnRes = e.target.closest('[data-restore-cloud]');
            if (btnRes) { restaurarVersionNubePorId(btnRes.getAttribute('data-restore-cloud')); return; }
            const btnDl = e.target.closest('[data-download-cloud]');
            if (btnDl) { descargarVersionNubePorId(btnDl.getAttribute('data-download-cloud')); return; }
            const btnDel = e.target.closest('[data-delete-cloud]');
            if (btnDel) { eliminarVersionNubePorId(btnDel.getAttribute('data-delete-cloud')); }
        });
        document.getElementById('btnDescartarCambios')?.addEventListener('click', descartarCambios);
        document.getElementById('btnExportarJson')?.addEventListener('click', exportarRespaldoJson);
        document.getElementById('btnImportarJson')?.addEventListener('click', () => {
            const inp = document.getElementById('inputImportJson');
            if (inp) { inp.value = ''; inp.click(); }
        });
        document.getElementById('inputImportJson')?.addEventListener('change', (e) => {
            const file = e.target.files?.[0];
            if (file) manejarImportarJson(file);
        });
        document.getElementById('btnRestaurarBase')?.addEventListener('click', restaurarValoresBase);

        document.getElementById('listaCheckpointsProgreso')?.addEventListener('click', (e) => {
            const btnRes = e.target.closest('[data-restore-checkpoint]');
            if (btnRes) { restaurarCheckpointPorId(btnRes.getAttribute('data-restore-checkpoint')); return; }
            const btnDl = e.target.closest('[data-download-checkpoint]');
            if (btnDl) { descargarCheckpointPorId(btnDl.getAttribute('data-download-checkpoint')); return; }
            const btnDel = e.target.closest('[data-delete-checkpoint]');
            if (btnDel) { eliminarCheckpointPorId(btnDel.getAttribute('data-delete-checkpoint')); }
        });

        // Clonar filtros y listas entre proyectos
        document.getElementById('btnClonarFiltrosProyecto')?.addEventListener('click', clonarFiltrosYListasProyecto);

        // Tabs
        document.querySelectorAll('.editor-tab-btn').forEach(btn => {
            btn.addEventListener('click', () => cambiarTab(btn.getAttribute('data-tab')));
        });

        // Escudo verificador anti-errores
        document.getElementById('editorHealthBar')?.addEventListener('click', (e) => {
            if (e.target.closest('[data-health-hide]')) {
                setHealthBarHidden(true);
                renderHealthBar();
                return;
            }
            const btn = e.target.closest('[data-health-action]');
            if (!btn) return;
            try { ejecutarAccionSalud(JSON.parse(btn.getAttribute('data-health-action'))); } catch (err) {}
        });
        document.getElementById('btnMostrarRevisionAuto')?.addEventListener('click', () => {
            setHealthBarHidden(false);
            renderHealthBar();
        });

        // Tab 1: Proyectos y Ubicaciones
        document.getElementById('btnNuevoProyecto')?.addEventListener('click', agregarProyecto);
        document.getElementById('buscarProyectoInput')?.addEventListener('input', renderProyectos);
        document.getElementById('formAgregarUbicacion')?.addEventListener('submit', agregarUbicacion);

        document.getElementById('listaProyectos')?.addEventListener('click', (e) => {
            const btnRen = e.target.closest('[data-rename-proyecto]');
            if (btnRen) { e.stopPropagation(); renombrarProyecto(btnRen.getAttribute('data-rename-proyecto')); return; }
            const btnDel = e.target.closest('[data-delete-proyecto]');
            if (btnDel) { e.stopPropagation(); eliminarProyecto(btnDel.getAttribute('data-delete-proyecto')); return; }
            const row = e.target.closest('[data-select-proyecto]');
            if (row) {
                selectedProject = row.getAttribute('data-select-proyecto');
                renderProyectos();
            }
        });

        document.getElementById('listaUbicaciones')?.addEventListener('click', (e) => {
            const btnFilt = e.target.closest('[data-goto-filtro-ubi]');
            if (btnFilt && selectedProject) {
                e.stopPropagation();
                const u = btnFilt.getAttribute('data-goto-filtro-ubi');
                abrirDestinoEnPaginasPorSitio(selectedProject, u, '');
                return;
            }
            const btnRen = e.target.closest('[data-rename-ubicacion]');
            if (btnRen) { e.stopPropagation(); renombrarUbicacion(btnRen.getAttribute('data-rename-ubicacion')); return; }
            const btnDel = e.target.closest('[data-delete-ubicacion]');
            if (btnDel) { e.stopPropagation(); eliminarUbicacion(btnDel.getAttribute('data-delete-ubicacion')); return; }
            const rowUbi = e.target.closest('[data-select-ubicacion]');
            if (rowUbi) {
                selectedLocation = rowUbi.getAttribute('data-select-ubicacion') || '';
                renderUbicaciones();
            }
        });

        // Sub-Ubicaciones (Columna 3 de Sitios)
        document.getElementById('subProyectoSelect')?.addEventListener('change', () => actualizarSelectUbicacionSub());
        document.getElementById('subUbicacionSelect')?.addEventListener('change', renderListaSubUbicacionesActual);
        document.getElementById('formAgregarSubUbicacion')?.addEventListener('submit', agregarSubUbicacion);
        document.getElementById('btnOrdenarSubUbiAZ')?.addEventListener('click', () => {
            const proy = document.getElementById('subProyectoSelect')?.value || '';
            const ubi = document.getElementById('subUbicacionSelect')?.value || '';
            const arr = configDraft.subUbicaciones[proy]?.[ubi];
            if (!Array.isArray(arr) || arr.length < 2) return;
            arr.sort((a, b) => a.localeCompare(b, 'es'));
            marcarCambios(true);
            renderListaSubUbicacionesActual();
            renderResumenSubUbicaciones();
            toast('success', 'Sub-ubicaciones ordenadas A-Z');
        });

        document.getElementById('listaSubUbicacionesActual')?.addEventListener('click', (e) => {
            const btnFiltSub = e.target.closest('[data-goto-filtro-sub]');
            if (btnFiltSub) {
                const proy = document.getElementById('subProyectoSelect')?.value || '';
                const ubi = document.getElementById('subUbicacionSelect')?.value || '';
                const sub = btnFiltSub.getAttribute('data-goto-filtro-sub') || '';
                if (!proy || !ubi || !sub) return;
                abrirDestinoEnPaginasPorSitio(proy, ubi, sub);
                return;
            }
            const btnUp = e.target.closest('[data-move-sub-up]');
            const btnDown = e.target.closest('[data-move-sub-down]');
            if (btnUp || btnDown) {
                const proy = document.getElementById('subProyectoSelect')?.value || '';
                const ubi = document.getElementById('subUbicacionSelect')?.value || '';
                const arr = configDraft.subUbicaciones[proy]?.[ubi];
                const idx = parseInt((btnUp || btnDown).getAttribute(btnUp ? 'data-move-sub-up' : 'data-move-sub-down'), 10);
                const target = idx + (btnUp ? -1 : 1);
                if (Array.isArray(arr) && target >= 0 && target < arr.length) {
                    const [moved] = arr.splice(idx, 1);
                    arr.splice(target, 0, moved);
                    marcarCambios(true);
                    renderListaSubUbicacionesActual();
                    renderResumenSubUbicaciones();
                }
                return;
            }
            const btnRen = e.target.closest('[data-rename-sub]');
            if (btnRen) { renombrarSubUbicacion(btnRen.getAttribute('data-rename-sub')); return; }
            const btnDel = e.target.closest('[data-delete-sub]');
            if (btnDel) { eliminarSubUbicacion(btnDel.getAttribute('data-delete-sub')); return; }
        });

        document.getElementById('resumenSubUbicaciones')?.addEventListener('click', async (e) => {
            const btnEdit = e.target.closest('[data-edit-sub-pair]');
            if (btnEdit) {
                const [p, u] = btnEdit.getAttribute('data-edit-sub-pair').split('||');
                selectedProject = p;
                selectedLocation = u;
                renderProyectos();
                return;
            }
            const btnClear = e.target.closest('[data-clear-sub-pair]');
            if (btnClear) {
                const [p, u] = btnClear.getAttribute('data-clear-sub-pair').split('||');
                const conf = await Swal.fire({
                    icon: 'warning',
                    title: `¿Quitar todas las sub-ubicaciones de ${u}?`,
                    showCancelButton: true,
                    confirmButtonText: 'Sí, quitar',
                    cancelButtonText: 'Cancelar',
                    confirmButtonColor: '#dc2626'
                });
                if (!conf.isConfirmed) return;
                if (configDraft.subUbicaciones[p]) {
                    delete configDraft.subUbicaciones[p][u];
                    if (!Object.keys(configDraft.subUbicaciones[p]).length) delete configDraft.subUbicaciones[p];
                }
                marcarCambios(true);
                renderTodo();
                toast('info', 'Sub-ubicaciones eliminadas');
            }
        });

        // Tab 3: Páginas y Preguntas (catálogo unificado)
        document.getElementById('btnNuevaPagina')?.addEventListener('click', () => abrirModalPagina(-1));
        document.getElementById('pagTituloInput')?.addEventListener('input', actualizarPreviewModalPagina);
        document.getElementById('pagNombreItemInput')?.addEventListener('input', actualizarPreviewModalPagina);
        document.getElementById('pagTipoCardSimple')?.addEventListener('click', () => setTipoModalPagina('simple'));
        document.getElementById('pagTipoCardMultiple')?.addEventListener('click', () => setTipoModalPagina('multiple'));
        document.getElementById('formModalPagina')?.addEventListener('submit', guardarModalPagina);

        document.getElementById('listaPaginas')?.addEventListener('click', (e) => {
            const btnUp = e.target.closest('[data-move-pag-up]');
            if (btnUp) { e.stopPropagation(); moverPagina(parseInt(btnUp.getAttribute('data-move-pag-up'), 10), -1); return; }
            const btnDown = e.target.closest('[data-move-pag-down]');
            if (btnDown) { e.stopPropagation(); moverPagina(parseInt(btnDown.getAttribute('data-move-pag-down'), 10), 1); return; }
            const btnEdit = e.target.closest('[data-edit-pagina]');
            if (btnEdit) { e.stopPropagation(); abrirModalPagina(parseInt(btnEdit.getAttribute('data-edit-pagina'), 10)); return; }
            const btnDup = e.target.closest('[data-dup-pagina]');
            if (btnDup) { e.stopPropagation(); duplicarPagina(parseInt(btnDup.getAttribute('data-dup-pagina'), 10)); return; }
            const btnDel = e.target.closest('[data-del-pagina]');
            if (btnDel) { e.stopPropagation(); eliminarPagina(parseInt(btnDel.getAttribute('data-del-pagina'), 10)); return; }
            const rowArea = e.target.closest('[data-select-page-area]');
            if (rowArea) {
                selectedAreaKey = rowArea.getAttribute('data-select-page-area') || '';
                renderPreguntasTab();
            }
        });

        // Preguntas (Columna derecha de Páginas y Preguntas)
        document.getElementById('pregAreaSelect')?.addEventListener('change', (e) => {
            selectedAreaKey = e.target.value;
            renderPreguntasTab();
        });
        document.getElementById('buscarPreguntaInput')?.addEventListener('input', renderListaPreguntas);
        document.getElementById('formQuickAddPregunta')?.addEventListener('submit', agregarPreguntaRapida);
        document.getElementById('btnAgregarVariasPreguntas')?.addEventListener('click', agregarVariasPreguntas);
        document.getElementById('btnNuevaPregunta')?.addEventListener('click', agregarPregunta);
        document.getElementById('listaPreguntas')?.addEventListener('click', (e) => {
            const btnUp = e.target.closest('[data-move-preg-up]');
            if (btnUp) { moverPregunta(parseInt(btnUp.getAttribute('data-move-preg-up'), 10), -1); return; }
            const btnDown = e.target.closest('[data-move-preg-down]');
            if (btnDown) { moverPregunta(parseInt(btnDown.getAttribute('data-move-preg-down'), 10), 1); return; }
            const btnDup = e.target.closest('[data-dup-preg]');
            if (btnDup) { duplicarPregunta(parseInt(btnDup.getAttribute('data-dup-preg'), 10)); return; }
            const btnEdit = e.target.closest('[data-edit-preg]');
            if (btnEdit) { editarPregunta(parseInt(btnEdit.getAttribute('data-edit-preg'), 10)); return; }
            const btnDel = e.target.closest('[data-del-preg]');
            if (btnDel) { eliminarPregunta(parseInt(btnDel.getAttribute('data-del-preg'), 10)); return; }
        });

        // Tab 2: Orden y Páginas por Sitio (constructor 2 columnas arrastrar/soltar + lista de reglas)
        document.getElementById('btnIrAOrdenPorSitio')?.addEventListener('click', () => {
            cambiarTab('filtros');
            renderFiltrosTab();
        });
        document.getElementById('btnNuevaPaginaDesdeSitio')?.addEventListener('click', () => abrirModalPagina(-1));

        document.getElementById('filtroProyectoSelect')?.addEventListener('change', () => {
            ejecutarDropSitioPendiente({ inmediato: true });
            actualizarSelectSitioPagUbi();
            actualizarSelectFiltroUbicacionLista();
            renderListaFiltrosProyecto();
        });
        document.getElementById('sitioPagUbicacionSelect')?.addEventListener('change', () => {
            ejecutarDropSitioPendiente({ inmediato: true });
            actualizarSelectSitioPagSub();
            renderListaFiltrosProyecto();
        });
        document.getElementById('sitioPagSubUbicacionSelect')?.addEventListener('change', () => {
            ejecutarDropSitioPendiente({ inmediato: true });
            renderChecklistPaginasSitio();
            renderListaFiltrosProyecto();
        });
        document.getElementById('sitioPagEmptyPrompt')?.addEventListener('click', (e) => {
            const btnQuickUbi = e.target.closest('[data-sp-quick-ubi]');
            if (!btnQuickUbi) return;
            const u = btnQuickUbi.getAttribute('data-sp-quick-ubi') || '';
            const selUbi = document.getElementById('sitioPagUbicacionSelect');
            if (selUbi && u) {
                selUbi.value = u;
                actualizarSelectSitioPagSub();
                renderListaFiltrosProyecto();
            }
        });
        document.getElementById('buscarPaginaSitioInput')?.addEventListener('input', renderChecklistPaginasSitio);

        document.getElementById('sitioPaginasActivas')?.addEventListener('click', (e) => {
            const btnUp = e.target.closest('[data-sp-up]');
            if (btnUp) { moverPaginaSitio(parseInt(btnUp.getAttribute('data-sp-up'), 10), -1); return; }
            const btnDown = e.target.closest('[data-sp-down]');
            if (btnDown) { moverPaginaSitio(parseInt(btnDown.getAttribute('data-sp-down'), 10), 1); return; }
            const btnAll = e.target.closest('[data-sp-all-children]');
            if (btnAll) { promoverPaginaATodosLosHijos(btnAll.getAttribute('data-sp-all-children')); return; }
            const btnEditQ = e.target.closest('[data-sp-edit-q]');
            if (btnEditQ) { irAPreguntasDePaginaDesdeSitio(btnEditQ.getAttribute('data-sp-edit-q')); return; }
            const btnRem = e.target.closest('[data-sp-remove]');
            if (btnRem) { quitarPaginaDeSitioActual(btnRem.getAttribute('data-sp-remove')); }
        });

        document.getElementById('sitioPaginasCatalogo')?.addEventListener('click', (e) => {
            const btnAdd = e.target.closest('[data-sp-add]');
            if (btnAdd) { agregarPaginaASitioActual(btnAdd.getAttribute('data-sp-add')); return; }
            const btnEditQ = e.target.closest('[data-sp-edit-q]');
            if (btnEditQ) { irAPreguntasDePaginaDesdeSitio(btnEditQ.getAttribute('data-sp-edit-q')); }
        });

        document.getElementById('btnSitioPagTodas')?.addEventListener('click', () => {
            const actual = obtenerOrdenActualSitioActual();
            const faltantes = getPaginasConfigurables().map(p => p.id).filter(id => !actual.includes(id));
            aplicarSeleccionMasivaSitioInline([...actual, ...faltantes]);
        });
        document.getElementById('btnSitioPagNinguna')?.addEventListener('click', () => {
            aplicarSeleccionMasivaSitioInline([]);
        });
        document.getElementById('btnSitioPagQuitarRegla')?.addEventListener('click', quitarReglaSitioActual);

        document.getElementById('filtroUbicacionFilterSelect')?.addEventListener('change', renderListaFiltrosProyecto);
        document.getElementById('btnNuevoFiltro')?.addEventListener('click', () => {
            const ubiSel = document.getElementById('filtroUbicacionFilterSelect')?.value || '';
            abrirModalFiltro(-1, ubiSel);
        });
        document.querySelectorAll('input[name="filtroAlcance"]').forEach(r => {
            r.addEventListener('change', () => {
                filtroModalUsuarioEditoCheckboxes = false;
                actualizarControlesModalFiltro({ autoCargarPaginas: true });
            });
        });
        document.getElementById('filtroModalUbicacion')?.addEventListener('change', () => {
            filtroModalUsuarioEditoCheckboxes = false;
            actualizarControlesModalFiltro({ autoCargarPaginas: true });
        });
        document.getElementById('filtroModalSubUbicacion')?.addEventListener('change', () => {
            filtroModalUsuarioEditoCheckboxes = false;
            actualizarHintYSeleccionModalFiltro({ autoCargarPaginas: true });
        });
        document.getElementById('buscarPaginaFiltroModal')?.addEventListener('input', (e) => filtrarCheckboxesModalFiltro(e.target.value));
        document.getElementById('filtroPaginasCheckboxes')?.addEventListener('change', (e) => {
            if (e.target.classList.contains('chk-filtro-pag')) {
                filtroModalUsuarioEditoCheckboxes = true;
                actualizarContadorPaginasFiltro();
            }
        });
        document.getElementById('btnFiltroMarcarTodas')?.addEventListener('click', () => {
            filtroModalUsuarioEditoCheckboxes = true;
            document.querySelectorAll('.chk-filtro-pag').forEach(c => { c.checked = true; });
            actualizarContadorPaginasFiltro();
        });
        document.getElementById('btnFiltroDesmarcarTodas')?.addEventListener('click', () => {
            filtroModalUsuarioEditoCheckboxes = true;
            document.querySelectorAll('.chk-filtro-pag').forEach(c => { c.checked = false; });
            actualizarContadorPaginasFiltro();
        });
        document.getElementById('formModalFiltro')?.addEventListener('submit', guardarModalFiltro);

        document.getElementById('listaFiltrosProyecto')?.addEventListener('click', (e) => {
            const btnDel = e.target.closest('[data-del-filtro]');
            if (btnDel) { e.stopPropagation(); eliminarFiltro(parseInt(btnDel.getAttribute('data-del-filtro'), 10)); return; }
            const btnEditModal = e.target.closest('[data-edit-filtro-modal]');
            if (btnEditModal) { e.stopPropagation(); abrirModalFiltro(parseInt(btnEditModal.getAttribute('data-edit-filtro-modal'), 10)); return; }
            const rowRule = e.target.closest('[data-select-filtro-inline]');
            if (rowRule) {
                ejecutarDropSitioPendiente({ inmediato: true });
                const proy = document.getElementById('filtroProyectoSelect')?.value || '';
                const idx = parseInt(rowRule.getAttribute('data-select-filtro-inline'), 10);
                const regla = getReglasFiltroProyecto(proy)[idx];
                if (!regla) return;
                const ubis = (proy && Array.isArray(configDraft.proyectos[proy])) ? configDraft.proyectos[proy] : [];
                const uRaw = Array.isArray(regla.ubicaciones) && regla.ubicaciones[0] ? regla.ubicaciones[0] : '';
                const subs = (proy && uRaw) ? getSubUbicacionesDe(proy, uRaw) : [];
                const sRaw = Array.isArray(regla.subUbicaciones) && regla.subUbicaciones[0] ? regla.subUbicaciones[0] : '';
                const u = (!uRaw && ubis.length > 0) ? SITIO_ALL_OPT : uRaw;
                const s = (uRaw && !sRaw && subs.length > 0) ? SITIO_ALL_OPT : sRaw;
                actualizarSelectSitioPagUbi(u, s);
                renderListaFiltrosProyecto();
                document.getElementById('tab-filtros')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
        });

        // Tab 6: Listas y Modo Múltiple (auto-guardado en borrador para evitar pérdida accidental)
        document.getElementById('listaProyectoSelect')?.addEventListener('change', () => actualizarSelectsListaDestino());
        document.getElementById('listaUbicacionSelect')?.addEventListener('change', () => actualizarSelectListaSub());
        document.getElementById('listaSubUbicacionSelect')?.addEventListener('change', cargarReglaListaSeleccionada);
        document.getElementById('listaPaginaSelect')?.addEventListener('change', cargarReglaListaSeleccionada);
        document.getElementById('filtroResumenListasProyecto')?.addEventListener('change', renderResumenListasEspecificas);

        document.getElementById('modeCardLista')?.addEventListener('click', () => {
            setModoListaUI('lista');
            if (listaItemsDraft.length) persistirReglaListaAutomatica(false);
        });
        document.getElementById('modeCardAbierto')?.addEventListener('click', () => {
            setModoListaUI('abierto');
            persistirReglaListaAutomatica(false);
        });

        document.getElementById('formAgregarOpcionLista')?.addEventListener('submit', (e) => {
            e.preventDefault();
            const inp = document.getElementById('inputNuevaOpcionLista');
            const val = String(inp?.value || '').trim();
            if (!val) return;
            if (listaItemsDraft.some(x => x.toLowerCase() === val.toLowerCase())) {
                toast('warning', 'Esa opción ya está en la lista');
                return;
            }
            listaItemsDraft.push(val);
            if (inp) inp.value = '';
            renderOpcionesListaDraft();
            persistirReglaListaAutomatica();
            inp?.focus();
        });

        document.getElementById('listaOpcionesEspecificas')?.addEventListener('click', (e) => {
            const btnUp = e.target.closest('[data-move-opt-up]');
            const btnDown = e.target.closest('[data-move-opt-down]');
            if (btnUp || btnDown) {
                const idx = parseInt((btnUp || btnDown).getAttribute(btnUp ? 'data-move-opt-up' : 'data-move-opt-down'), 10);
                const target = idx + (btnUp ? -1 : 1);
                if (target >= 0 && target < listaItemsDraft.length) {
                    const [moved] = listaItemsDraft.splice(idx, 1);
                    listaItemsDraft.splice(target, 0, moved);
                    renderOpcionesListaDraft();
                    persistirReglaListaAutomatica();
                }
                return;
            }
            const btnDel = e.target.closest('[data-del-opt]');
            if (btnDel) {
                const idx = parseInt(btnDel.getAttribute('data-del-opt'), 10);
                listaItemsDraft.splice(idx, 1);
                renderOpcionesListaDraft();
                persistirReglaListaAutomatica();
            }
        });

        document.getElementById('btnEliminarReglaLista')?.addEventListener('click', () => eliminarReglaLista());

        document.getElementById('resumenListasEspecificas')?.addEventListener('click', async (e) => {
            const btnEdit = e.target.closest('[data-edit-lista-rule]');
            if (btnEdit) {
                try {
                    const { proy, dest, area } = JSON.parse(btnEdit.getAttribute('data-edit-lista-rule'));
                    const [u, s = ''] = dest.split('||');
                    document.getElementById('listaProyectoSelect').value = proy;
                    document.getElementById('listaPaginaSelect').value = area;
                    actualizarSelectsListaDestino(u, s);
                } catch (err) {}
                return;
            }
            const btnDel = e.target.closest('[data-del-lista-rule]');
            if (btnDel) {
                try {
                    const { proy, dest, area } = JSON.parse(btnDel.getAttribute('data-del-lista-rule'));
                    const conf = await Swal.fire({
                        icon: 'warning',
                        title: '¿Eliminar esta regla?',
                        text: `${proy} · ${dest.replace('||', ' → ')}`,
                        showCancelButton: true,
                        confirmButtonText: 'Sí, eliminar',
                        cancelButtonText: 'Cancelar',
                        confirmButtonColor: '#dc2626'
                    });
                    if (conf.isConfirmed) eliminarReglaLista(proy, dest, area);
                } catch (err) {}
            }
        });

        // Tab 7: Geocercas GPS
        document.getElementById('geoProyectoSelect')?.addEventListener('change', () => actualizarSelectGeoUbi());
        document.getElementById('geoUbicacionSelect')?.addEventListener('change', () => actualizarSelectGeoSub());
        document.getElementById('geoSubUbicacionSelect')?.addEventListener('change', cargarFormularioGeocercaActual);
        document.getElementById('filtroResumenGeocercasProyecto')?.addEventListener('change', renderResumenGeocercasLista);

        document.getElementById('geoLatInput')?.addEventListener('input', () => actualizarCirculoMapaGeocerca(true));
        document.getElementById('geoLngInput')?.addEventListener('input', () => actualizarCirculoMapaGeocerca(true));
        document.getElementById('geoRadioInput')?.addEventListener('input', (e) => {
            const val = Math.min(50000, Math.max(25, Math.round(Number(e.target.value) || 200)));
            const sld = document.getElementById('geoRadioSlider');
            if (sld) sld.value = String(Math.min(2000, val));
            actualizarCirculoMapaGeocerca(false);
        });
        document.getElementById('geoRadioSlider')?.addEventListener('input', (e) => {
            const inp = document.getElementById('geoRadioInput');
            if (inp) inp.value = String(e.target.value);
            actualizarCirculoMapaGeocerca(false);
        });
        document.getElementById('btnGeoMapCalles')?.addEventListener('click', () => setModoMapaGeocerca('calles'));
        document.getElementById('btnGeoMapSat')?.addEventListener('click', () => setModoMapaGeocerca('satelite'));

        document.getElementById('btnGeoParsePaste')?.addEventListener('click', () => {
            const inp = document.getElementById('geoPasteCoordsInput');
            const parsed = window.SUPERVISION_CATALOGOS.parsearCoordenadasTexto(inp?.value || '');
            if (!parsed) {
                toast('warning', 'No se reconocieron coordenadas. Pega un enlace de Google Maps o "lat, lng".');
                return;
            }
            establecerPuntoMapaGeocerca(parsed.lat, parsed.lng, true);
            if (inp) inp.value = '';
            toast('success', `Ubicación fijada: ${parsed.lat}, ${parsed.lng}`);
        });
        document.getElementById('geoPasteCoordsInput')?.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                document.getElementById('btnGeoParsePaste')?.click();
            }
        });

        document.getElementById('btnGeoUsarMiUbicacion')?.addEventListener('click', () => {
            if (!navigator.geolocation) {
                toast('error', 'Este navegador no soporta geolocalización');
                return;
            }
            const btn = document.getElementById('btnGeoUsarMiUbicacion');
            if (btn) btn.disabled = true;
            navigator.geolocation.getCurrentPosition(
                (pos) => {
                    if (btn) btn.disabled = false;
                    establecerPuntoMapaGeocerca(pos.coords.latitude, pos.coords.longitude, true);
                    toast('success', 'Centrado en tu ubicación GPS actual');
                },
                () => {
                    if (btn) btn.disabled = false;
                    toast('error', 'No se pudo obtener tu ubicación actual');
                },
                { enableHighAccuracy: true, timeout: 10000, maximumAge: 15000 }
            );
        });

        document.getElementById('btnGuardarGeocerca')?.addEventListener('click', guardarGeocercaActual);
        document.getElementById('btnEliminarGeocercaActual')?.addEventListener('click', () => {
            eliminarGeocercaPorClave(obtenerClaveGeoActual());
        });

        document.getElementById('resumenGeocercasLista')?.addEventListener('click', (e) => {
            const btnEdit = e.target.closest('[data-edit-geo]');
            if (btnEdit) {
                const clave = btnEdit.getAttribute('data-edit-geo') || '';
                const g = ensureGeocercasObj()[clave];
                if (!g) return;
                const selP = document.getElementById('geoProyectoSelect');
                if (selP) selP.value = g.proyecto;
                actualizarSelectGeoUbi(g.ubicacion || '', g.subUbicacion || '');
                return;
            }
            const btnDel = e.target.closest('[data-del-geo]');
            if (btnDel) {
                eliminarGeocercaPorClave(btnDel.getAttribute('data-del-geo') || '');
            }
        });

    }

    // ==================== INIT ====================
    document.addEventListener('DOMContentLoaded', async () => {
        if (window.bootstrap) {
            const mp = document.getElementById('modalPagina');
            const mf = document.getElementById('modalFiltro');
            const mpr = document.getElementById('modalProgreso');
            const mpub = document.getElementById('modalPublicarResumen');
            if (mp) modalPaginaBs = new bootstrap.Modal(mp);
            if (mf) modalFiltroBs = new bootstrap.Modal(mf);
            if (mpr) modalProgresoBs = new bootstrap.Modal(mpr);
            if (mpub) modalPublicarBs = new bootstrap.Modal(mpub);
        }
        bindEventos();
        actualizarBadgeProgreso();

        const sesCache = window.SUPERVISION_AUTH ? window.SUPERVISION_AUTH.getSession() : null;

        if (sesCache && sesCache.role === 'admin' && tienePermisoEditor(sesCache)) {
            // Pintado instantáneo en 0ms desde sesión y caché/borrador local sin pantalla de carga
            activarWorkspaceInmediato(sesCache);
            if (window.SUPERVISION_AUTH && typeof window.SUPERVISION_AUTH.ensureFirebaseSession === 'function') {
                window.SUPERVISION_AUTH.ensureFirebaseSession().then(async (fbSes) => {
                    if (!fbSes) {
                        sesionActual = null;
                        mostrarGateLogin();
                        return;
                    }
                    const esSuper = window.SUPERVISION_FB && typeof window.SUPERVISION_FB.esSuperAdminPrincipal === 'function'
                        ? window.SUPERVISION_FB.esSuperAdminPrincipal(fbSes.email || '')
                        : false;
                    if (fbSes.role === 'admin' && !esSuper && window.SUPERVISION_FB && typeof window.SUPERVISION_FB.obtenerPermisosAdmins === 'function') {
                        try { await window.SUPERVISION_FB.obtenerPermisosAdmins(false); } catch (e) {}
                    }
                    if (!tienePermisoEditor(fbSes)) {
                        sesionActual = fbSes;
                        mostrarGateDenegado(fbSes);
                        return;
                    }
                    sesionActual = fbSes;
                    sincronizarRemotoEnSegundoPlano({ mostrarOverlaySiTarda: false });
                }).catch(() => {});
            }
        } else if (sesCache && sesCache.role === 'admin') {
            // Admin en caché sin permiso confirmado aún: verificar permisos desde Firestore antes de mostrar o denegar
            showOverlayDelayed('Verificando permisos...', 250);
            try {
                const fbSes = (window.SUPERVISION_AUTH && typeof window.SUPERVISION_AUTH.ensureFirebaseSession === 'function')
                    ? await window.SUPERVISION_AUTH.ensureFirebaseSession()
                    : sesCache;
                hideOverlay();
                await iniciarEditorConSesion(fbSes, { desdeLoginManual: false });
            } catch (err) {
                hideOverlay();
                mostrarGateDenegado(sesCache);
            }
        } else if (sesCache && sesCache.role !== 'admin') {
            mostrarGateDenegado(sesCache);
            if (window.SUPERVISION_AUTH && typeof window.SUPERVISION_AUTH.ensureFirebaseSession === 'function') {
                window.SUPERVISION_AUTH.ensureFirebaseSession().then((fbSes) => {
                    if (!fbSes) mostrarGateLogin();
                    else if (fbSes.role === 'admin') iniciarEditorConSesion(fbSes);
                }).catch(() => {});
            }
        } else {
            showOverlayDelayed('', 350);
            try {
                const sesVerificada = await window.SUPERVISION_AUTH.ensureFirebaseSession();
                hideOverlay();
                await iniciarEditorConSesion(sesVerificada, { desdeLoginManual: false });
            } catch (err) {
                hideOverlay();
                mostrarGateLogin();
            }
        }
    });
})();
