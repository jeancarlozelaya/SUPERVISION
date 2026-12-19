
// =========================================================================
// CONFIGURACIÓN CENTRALIZADA
// =========================================================================

const PAGES_CONFIG = (window.SUPERVISION_CATALOGOS && window.SUPERVISION_CATALOGOS.PAGES_CONFIG) || [];
const QUESTIONS_CONFIG = (window.SUPERVISION_CATALOGOS && window.SUPERVISION_CATALOGOS.QUESTIONS_CONFIG) || {};
const LISTAS_ESPECIFICAS = (window.SUPERVISION_CATALOGOS && window.SUPERVISION_CATALOGOS.LISTAS_ESPECIFICAS) || {};
const CONFIG_SUB_UBICACIONES = (window.SUPERVISION_CATALOGOS && window.SUPERVISION_CATALOGOS.CONFIG_SUB_UBICACIONES) || {};
const CONFIG_PROYECTOS = (window.SUPERVISION_CATALOGOS && window.SUPERVISION_CATALOGOS.CONFIG_PROYECTOS) || { proyectos: {}, filtros: {} };

// =========================================================================
// CONFIGURACIONES ADICIONALES
// =========================================================================

const SESSION_KEY = 'supervisionSessionData';
const DB_NAME = 'SupervisionImageDB';
const STORE_NAME = 'images';
const STORE_PENDING = 'pending_reports';
const STORE_SESSION = 'sessionData';
const SESSION_KEY_DB = 'currentSession';
const CONFIG_KEY = 'supervisionAppConfig';
let db;

let appConfig = {
    modoSinFotos: false,
    fotosPorPregunta: true,
    estamparFechaFoto: false
};

let paginasDisponibles = [...PAGES_CONFIG];
let ubicacionesPorProyecto = {};

let selectedFiles = {};
let multipleData = {};

// ID único del reporte actual de la sesión (persistente hasta clearSession)
let reporteIdSesion = null;
let inicioSupervisionMs = null;
let horaInicioSupervision = '';
let gpsInicioSesion = null;
let gpsFinSesion = null;
let gpsObligatorioPolitica = false;
let geocercaObligatoriaPolitica = false;
let gpsWatchId = null;
let gpsUltimaPosicionValida = null;
let gpsUltimaLecturaMs = 0;
let gpsEstadoVivo = 'unknown'; // 'ok' | 'off' | 'denied' | 'unknown'
let gpsPermisoMonitorIniciado = false;
let enviandoSupervision = false;
let renderPendientesSeq = 0;
let editingPendingId = null;
let editingPendingLabel = '';

function actualizarBannerEdicionPendiente() {
    const $banner = $('#banner-editando-pendiente');
    if (!$banner.length) return;
    if (editingPendingId) {
        const destinoTxt = editingPendingLabel ? ` (${editingPendingLabel})` : '';
        $('#banner-editando-pendiente-texto').text(
            `Modificando reporte pendiente${destinoTxt}. Al enviar se reemplazará el reporte anterior.`
        );
        $banner.removeClass('d-none').addClass('d-flex');
    } else {
        $banner.removeClass('d-flex').addClass('d-none');
    }
}

function formatearHoraHHMMSS(fecha = new Date()) {
    return `${String(fecha.getHours()).padStart(2, '0')}:${String(fecha.getMinutes()).padStart(2, '0')}:${String(fecha.getSeconds()).padStart(2, '0')}`;
}

function registrarInicioSupervisionSiFalta() {
    if (!inicioSupervisionMs) {
        const ahora = new Date();
        inicioSupervisionMs = ahora.getTime();
        horaInicioSupervision = formatearHoraHHMMSS(ahora);
    }
}

function normalizarLecturaGps(pos) {
    const c = pos && pos.coords ? pos.coords : null;
    if (!c || !Number.isFinite(c.latitude) || !Number.isFinite(c.longitude)) return null;
    return {
        lat: Number(c.latitude.toFixed(6)),
        lng: Number(c.longitude.toFixed(6)),
        precisionM: Number.isFinite(c.accuracy) ? Math.round(c.accuracy) : null,
        hora: formatearHoraHHMMSS(new Date())
    };
}

function obtenerGeocercaDestinoActual(dataOpt = null) {
    try {
        const cat = window.SUPERVISION_CATALOGOS;
        if (!cat || typeof cat.obtenerGeocercaAplicable !== 'function') return null;
        const proyecto = dataOpt && dataOpt.proyecto !== undefined
            ? dataOpt.proyecto
            : (document.getElementById('select-proyecto')?.value || '');
        const ubicacion = dataOpt && dataOpt.ubicacion !== undefined
            ? dataOpt.ubicacion
            : (document.getElementById('select-ubicacion')?.value || '');
        const subUbicacion = dataOpt && dataOpt.subUbicacion !== undefined
            ? dataOpt.subUbicacion
            : (document.getElementById('select-sub-ubicacion')?.value || '');
        if (!String(proyecto || '').trim()) return null;
        return cat.obtenerGeocercaAplicable(proyecto, ubicacion, subUbicacion);
    } catch (e) {
        return null;
    }
}

function detenerMonitorGpsSilencioso() {
    if (gpsWatchId !== null && navigator.geolocation && typeof navigator.geolocation.clearWatch === 'function') {
        try { navigator.geolocation.clearWatch(gpsWatchId); } catch (e) {}
    }
    gpsWatchId = null;
}

function iniciarMonitorGpsSilencioso(forzarPorGeocerca = false) {
    const tieneGeocercaSitio = Boolean(forzarPorGeocerca || obtenerGeocercaDestinoActual());
    if (!tieneGeocercaSitio) {
        detenerMonitorGpsSilencioso();
        return;
    }
    if (!navigator.geolocation || typeof navigator.geolocation.watchPosition !== 'function') {
        gpsEstadoVivo = 'off';
        return;
    }
    if (!gpsPermisoMonitorIniciado && navigator.permissions && typeof navigator.permissions.query === 'function') {
        gpsPermisoMonitorIniciado = true;
        navigator.permissions.query({ name: 'geolocation' }).then((perm) => {
            const evaluarPermiso = () => {
                if (perm.state === 'denied') {
                    gpsEstadoVivo = 'denied';
                    gpsUltimaLecturaMs = 0;
                    gpsUltimaPosicionValida = null;
                }
            };
            evaluarPermiso();
            perm.onchange = evaluarPermiso;
        }).catch(() => {});
    }
    if (gpsWatchId !== null) return;
    try {
        gpsWatchId = navigator.geolocation.watchPosition(
            (pos) => {
                const lectura = normalizarLecturaGps(pos);
                if (!lectura) return;
                gpsUltimaPosicionValida = lectura;
                gpsUltimaLecturaMs = Date.now();
                gpsEstadoVivo = 'ok';
            },
            (err) => {
                gpsEstadoVivo = (err && err.code === 1) ? 'denied' : 'off';
                gpsUltimaLecturaMs = 0;
            },
            {
                enableHighAccuracy: true,
                timeout: 15000,
                maximumAge: 15000
            }
        );
    } catch (e) {
        gpsWatchId = null;
    }
}

window.addEventListener('pagehide', detenerMonitorGpsSilencioso);

async function sincronizarPoliticaGpsSilenciosa(forzarRed = false) {
    try {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            const cached = (window.SUPERVISION_FB && typeof window.SUPERVISION_FB.leerCachePoliticaGps === 'function')
                ? window.SUPERVISION_FB.leerCachePoliticaGps()
                : null;
            if (cached) {
                gpsObligatorioPolitica = false;
                geocercaObligatoriaPolitica = Boolean(cached.geocercaObligatoria === true);
            }
            return {
                gpsObligatorio: false,
                geocercaObligatoria: geocercaObligatoriaPolitica
            };
        }
        if (window.SUPERVISION_FB && typeof window.SUPERVISION_FB.obtenerPoliticaGps === 'function') {
            const pol = await window.SUPERVISION_FB.obtenerPoliticaGps(forzarRed);
            gpsObligatorioPolitica = false;
            geocercaObligatoriaPolitica = Boolean(pol && pol.geocercaObligatoria === true);
            if (obtenerGeocercaDestinoActual()) {
                iniciarMonitorGpsSilencioso();
            } else {
                detenerMonitorGpsSilencioso();
            }
            return {
                gpsObligatorio: false,
                geocercaObligatoria: geocercaObligatoriaPolitica
            };
        }
    } catch (e) {}
    return {
        gpsObligatorio: false,
        geocercaObligatoria: geocercaObligatoriaPolitica
    };
}

function solicitarPosicionGeolocation(options) {
    return new Promise((resolve, reject) => {
        if (!navigator.geolocation || typeof navigator.geolocation.getCurrentPosition !== 'function') {
            reject({ code: -1, message: 'Tu navegador no soporta ubicación.' });
            return;
        }
        navigator.geolocation.getCurrentPosition(
            (pos) => {
                const lectura = normalizarLecturaGps(pos);
                if (!lectura) {
                    reject({ code: -2, message: 'Lectura de ubicación inválida.' });
                    return;
                }
                resolve(lectura);
            },
            (err) => reject(err || { code: 2, message: 'No se pudo obtener ubicación.' }),
            options
        );
    });
}

async function obtenerPosicionGpsActual(forzarFresca = true) {
    const maxAgePrimaria = forzarFresca ? 0 : 12000;
    const maxAgeSecundaria = forzarFresca ? 0 : 20000;
    try {
        return await solicitarPosicionGeolocation({
            enableHighAccuracy: true,
            timeout: 10000,
            maximumAge: maxAgePrimaria
        });
    } catch (err) {
        if (err && err.code === 1) throw err;
        return await solicitarPosicionGeolocation({
            enableHighAccuracy: false,
            timeout: 8000,
            maximumAge: maxAgeSecundaria
        });
    }
}

async function obtenerPosicionGpsSilenciosaRapida(forzarFresca = false, timeoutMs = 4500) {
    if (!forzarFresca && gpsEstadoVivo === 'ok' && gpsUltimaPosicionValida && (Date.now() - gpsUltimaLecturaMs) <= 30000) {
        return gpsUltimaPosicionValida;
    }
    if (gpsEstadoVivo === 'denied' || !navigator.geolocation) {
        return gpsUltimaPosicionValida || null;
    }
    try {
        const pos = await solicitarPosicionGeolocation({
            enableHighAccuracy: true,
            timeout: timeoutMs,
            maximumAge: forzarFresca ? 0 : 15000
        });
        if (pos) {
            gpsUltimaPosicionValida = pos;
            gpsUltimaLecturaMs = Date.now();
            gpsEstadoVivo = 'ok';
            return pos;
        }
    } catch (e) {
        if (e && e.code === 1) gpsEstadoVivo = 'denied';
    }
    if (gpsUltimaPosicionValida && (Date.now() - gpsUltimaLecturaMs) <= 120000) {
        return gpsUltimaPosicionValida;
    }
    return null;
}

async function mostrarAlertaFueraGeocerca(momento, geocercaActiva, evalGeoActual, evalGeoInicio = null) {
    hideLoadingOverlay();
    const fmtDist = (m) => (m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${m} m`);
    const distActualTxt = evalGeoActual ? fmtDist(evalGeoActual.distanciaM) : 'Sin lectura GPS';
    const distInicioTxt = evalGeoInicio
        ? `${evalGeoInicio.dentro ? 'Dentro' : 'Fuera'} (${fmtDist(evalGeoInicio.distanciaM)})`
        : 'No registrada';
    const etiquetaZona = [geocercaActiva.proyecto, geocercaActiva.ubicacion, geocercaActiva.subUbicacion].filter(Boolean).join(' · ');
    const esInicio = momento === 'inicio';

    await Swal.fire({
        icon: 'error',
        title: esInicio ? 'Fuera de la geocerca para iniciar' : 'Fuera de la geocerca para enviar',
        html: `<div style="font-size:0.92rem; text-align:left; line-height:1.55;">
            <p class="mb-2">${esInicio
                ? 'La política de <strong>geocerca obligatoria</strong> exige iniciar la supervisión <strong>dentro del radio permitido</strong> del sitio.'
                : 'La política de <strong>geocerca obligatoria</strong> exige enviar la supervisión <strong>dentro del radio permitido</strong> del sitio.'}</p>
            <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:10px; padding:10px 12px; font-size:0.84rem;">
                <div><strong>Zona:</strong> ${escapeHtmlSafe(etiquetaZona || geocercaActiva.nombre || 'Sitio asignado')}</div>
                <div><strong>Radio permitido:</strong> ${geocercaActiva.radioM} m</div>
                ${!esInicio ? `<div><strong>Punto de inicio:</strong> ${distInicioTxt}</div>` : ''}
                <div style="color:#b91c1c;"><strong>${esInicio ? 'Tu distancia actual' : 'Ubicación actual (envío)'}:</strong> ${distActualTxt}</div>
            </div>
            <p class="small text-muted mt-2 mb-0">${esInicio
                ? 'Acércate al sitio asignado y vuelve a presionar <strong>Siguiente</strong>.'
                : 'Acércate al sitio asignado y vuelve a presionar <strong>Enviar supervisión</strong>. Tu progreso permanece guardado.'}</p>
        </div>`,
        confirmButtonText: 'Entendido',
        confirmButtonColor: '#2563eb'
    });
}

async function asegurarGpsObligatorio(momento = 'inicio', dataOpt = null) {
    const pol = await sincronizarPoliticaGpsSilenciosa(false);
    const geocercaDestino = obtenerGeocercaDestinoActual(dataOpt);
    // Solo se exige ubicación cuando la Geocerca obligatoria está activada Y este sitio tiene geocerca configurada.
    // Si el proyecto/sitio no tiene geocerca configurada, se comporta sin bloqueo.
    const geoBloqueante = Boolean(pol && pol.geocercaObligatoria && geocercaDestino);
    const exigirBloqueo = geoBloqueante;

    if (geocercaDestino || exigirBloqueo) {
        iniciarMonitorGpsSilencioso(Boolean(geocercaDestino));
    }

    // Cuando ni GPS obligatorio ni una geocerca configurada en este sitio obligan bloqueo:
    // NUNCA bloquear ni demorar; usar lectura reciente instantánea o intento ultra-rápido si hay geocerca.
    if (!exigirBloqueo) {
        if (momento === 'inicio' || momento === 'envio') {
            if (gpsEstadoVivo === 'ok' && gpsUltimaPosicionValida && (Date.now() - gpsUltimaLecturaMs) <= 60000) {
                if (momento === 'inicio' && !gpsInicioSesion) gpsInicioSesion = gpsUltimaPosicionValida;
                if (momento === 'envio') {
                    if (!gpsInicioSesion) gpsInicioSesion = gpsUltimaPosicionValida;
                    gpsFinSesion = gpsUltimaPosicionValida;
                }
                return gpsUltimaPosicionValida;
            }
            if (!geocercaDestino) return null;
            const posPasiva = await obtenerPosicionGpsSilenciosaRapida(false, momento === 'envio' ? 1500 : 2000);
            if (posPasiva) {
                if (momento === 'inicio' && !gpsInicioSesion) gpsInicioSesion = posPasiva;
                if (momento === 'envio') {
                    if (!gpsInicioSesion) gpsInicioSesion = posPasiva;
                    gpsFinSesion = posPasiva;
                }
            }
            return posPasiva;
        }
        return null;
    }

    // En modo estricto (GPS obligatorio o Geocerca obligatoria con geocerca configurada):
    // Si el monitor silencioso (watchPosition) ya tiene una lectura reciente, avanzar al instante (0ms).
    const maxEdadMs = momento === 'envio' ? 30000 : (geoBloqueante ? 20000 : 25000);
    if (gpsEstadoVivo === 'ok' && gpsUltimaPosicionValida && (Date.now() - gpsUltimaLecturaMs) <= maxEdadMs) {
        if ((momento === 'inicio' || momento === 'envio') && !gpsInicioSesion) gpsInicioSesion = gpsUltimaPosicionValida;
        if (momento === 'envio') gpsFinSesion = gpsUltimaPosicionValida;
        return gpsUltimaPosicionValida;
    }

    if (momento === 'envio') {
        try {
            const posRapida = await obtenerPosicionGpsActual(false);
            gpsUltimaPosicionValida = posRapida;
            gpsUltimaLecturaMs = Date.now();
            gpsEstadoVivo = 'ok';
            if (!gpsInicioSesion) gpsInicioSesion = posRapida;
            gpsFinSesion = posRapida;
            iniciarMonitorGpsSilencioso();
            return posRapida;
        } catch (errEnvio) {
            if (gpsEstadoVivo === 'ok' && gpsUltimaPosicionValida && (Date.now() - gpsUltimaLecturaMs) <= 90000) {
                if (!gpsInicioSesion) gpsInicioSesion = gpsUltimaPosicionValida;
                gpsFinSesion = gpsUltimaPosicionValida;
                return gpsUltimaPosicionValida;
            }
            // Continuar al flujo interactivo para pedir encender ubicación
        }
    }

    // Verificación interactiva cuando se requiere GPS obligatorio o geocerca obligatoria
    while (true) {
        try {
            const pos = await obtenerPosicionGpsActual(true);
            gpsUltimaPosicionValida = pos;
            gpsUltimaLecturaMs = Date.now();
            gpsEstadoVivo = 'ok';
            if ((momento === 'inicio' || momento === 'envio') && !gpsInicioSesion) gpsInicioSesion = pos;
            if (momento === 'envio') gpsFinSesion = pos;
            iniciarMonitorGpsSilencioso();
            return pos;
        } catch (err) {
            gpsEstadoVivo = (err && err.code === 1) ? 'denied' : 'off';
            gpsUltimaLecturaMs = 0;
            detenerMonitorGpsSilencioso();
            hideLoadingOverlay();

            let detalle = 'Enciende la ubicación en tu dispositivo e inténtalo nuevamente.';
            if (err && err.code === 1) {
                detalle = 'El permiso de ubicación está bloqueado en el navegador. Actívalo en los ajustes del sitio y vuelve a intentarlo.';
            } else if (err && err.code === 3) {
                detalle = 'No se recibió respuesta de ubicación. Verifica que esté activada en tu dispositivo e inténtalo otra vez.';
            } else if (err && err.code === -1) {
                detalle = 'Este dispositivo o navegador no tiene servicio de ubicación disponible.';
            }

            const res = await Swal.fire({
                icon: 'warning',
                title: 'Activa la ubicación del dispositivo',
                html: `<div style="font-size:0.92rem; line-height:1.5;">
                    <p class="mb-2">Para ${momento === 'envio' ? 'guardar este reporte' : 'continuar con el registro de la visita'} necesitas tener la <strong>ubicación activada</strong>.</p>
                    <p class="small text-muted mb-0">${detalle}</p>
                </div>`,
                showCancelButton: true,
                confirmButtonText: 'Reintentar',
                cancelButtonText: 'Cancelar',
                confirmButtonColor: '#2563eb',
                allowOutsideClick: false
            });
            if (!res.isConfirmed) {
                return false;
            }
        }
    }
}

let $form, $progressBar;
let logoBase64_Cache = null;

let $selectSupervisor, $selectProyecto, $selectUbicacion, $selectSubUbicacion, $fechaInput, $btnPag1Siguiente;

let currentPreviewId = null;
let cameraStream = null;
let currentFacingMode = 'environment';
let zoomLevel = 1;
const ZOOM_MIN = 1;
const ZOOM_MAX = 5;
let flashOn = false;
let torchSupported = false;
let isMobileDevice = false;
let initialPinchDistance = 0;
let lastZoomLevel = 1;
let currentPhotoPreview = null;
let fotoPendientePreview = null;
let lastTapTs = 0;

window.lastProyectoSeleccionado = null;
window.lastUbicacionSeleccionada = null;
window.lastSubUbicacionSeleccionada = null;
window.paginasYaGeneradas = false;
window.isReconstruyendoPaginas = false;
window.isSyncing = false;

// =========================================================================
// HELPERS GENERALES
// =========================================================================

function esDispositivoMovil() {
    const ua = navigator.userAgent.toLowerCase();
    return /android|iphone|ipad|ipod|blackberry|iemobile|opera mini|mobile/i.test(ua);
}

function esIOS() {
    const ua = navigator.userAgent.toLowerCase();
    return /iphone|ipad|ipod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function estaEnPWAInstalada() {
    return window.matchMedia('(display-mode: standalone)').matches ||
           window.matchMedia('(display-mode: fullscreen)').matches ||
           window.navigator.standalone === true;
}

function generarReporteId() {
    const ts = Date.now();
    const rand = Math.random().toString(36).slice(2, 10).toUpperCase();
    return `SUP-${ts}-${rand}`;
}

function obtenerOCrearReporteIdSesion() {
    if (!reporteIdSesion) {
        reporteIdSesion = generarReporteId();
    }
    return reporteIdSesion;
}

function getQuestionName(areaKey, index) { return `${areaKey}-p${index}`; }
function getPreviewIdPregunta(areaKey, index) { return `preview-pregunta-${areaKey}-${index}`; }
function getPreviewIdGeneral(areaKey) { return `preview-${areaKey}`; }
function getInputIdDePreview(previewId) { return `input-${previewId}`; }

function getTodosPreviewIdsDeArea(areaKey) {
    const ids = [];
    const preguntas = QUESTIONS_CONFIG[areaKey] || [];
    for (let i = 0; i < preguntas.length; i++) ids.push(getPreviewIdPregunta(areaKey, i));
    return ids;
}

function recolectarFotosDeArea(areaKey, fotosGlobales) {
    const resultado = [];
    const preguntas = QUESTIONS_CONFIG[areaKey] || [];
    for (let i = 0; i < preguntas.length; i++) {
        const pid = getPreviewIdPregunta(areaKey, i);
        if (fotosGlobales && Array.isArray(fotosGlobales[pid])) resultado.push(...fotosGlobales[pid]);
    }
    const pidGeneral = getPreviewIdGeneral(areaKey);
    if (fotosGlobales && Array.isArray(fotosGlobales[pidGeneral])) resultado.push(...fotosGlobales[pidGeneral]);
    const vistos = new Set();
    return resultado.filter(id => { if (vistos.has(id)) return false; vistos.add(id); return true; });
}

function areaTieneAlgunaFoto(areaKey) { return recolectarFotosDeArea(areaKey, selectedFiles).length > 0; }

function migrarFotosDeArea(areaKey, destino) {
    const preguntas = QUESTIONS_CONFIG[areaKey] || [];
    const pidGeneral = getPreviewIdGeneral(areaKey);
    const idsPregunta = preguntas.map((_, i) => getPreviewIdPregunta(areaKey, i));
    let movidas = 0;
    if (destino === 'pregunta') {
        const pidDestino = idsPregunta[0] || pidGeneral;
        if (!selectedFiles[pidDestino]) selectedFiles[pidDestino] = [];
        const existentes = new Set(selectedFiles[pidDestino]);
        (selectedFiles[pidGeneral] || []).forEach(id => {
            if (!existentes.has(id)) { selectedFiles[pidDestino].push(id); existentes.add(id); movidas++; }
        });
        selectedFiles[pidGeneral] = [];
    }
    return { movidas };
}

// =========================================================================
// CONFIGURACIÓN
// =========================================================================

function cargarConfiguracion() {
    try {
        const saved = localStorage.getItem(CONFIG_KEY);
        if (saved) {
            const parsed = JSON.parse(saved);
            appConfig = { ...appConfig, ...parsed };
        }
    } catch (e) {}
    // Fotos por pregunta siempre activas de forma permanente
    appConfig.fotosPorPregunta = true;
    appConfig.estamparFechaFoto = Boolean(appConfig.estamparFechaFoto);
    delete appConfig.camaraApp;
    delete appConfig.tema;
    aplicarConfiguracion();
}

function guardarConfiguracion() { try { localStorage.setItem(CONFIG_KEY, JSON.stringify(appConfig)); } catch (e) {} }

function aplicarConfiguracion() {
    appConfig.fotosPorPregunta = true;
    if (appConfig.modoSinFotos) {
        $('body').addClass('modo-sin-fotos');
        $('#indicador-modo-sin-fotos').addClass('active');
        $('#toggle-modo-sin-fotos').prop('checked', true);
    } else {
        $('body').removeClass('modo-sin-fotos');
        $('#indicador-modo-sin-fotos').removeClass('active');
        $('#toggle-modo-sin-fotos').prop('checked', false);
    }
    $('body').addClass('modo-fotos-por-pregunta');
    $('#toggle-estampar-fecha-foto').prop('checked', Boolean(appConfig.estamparFechaFoto));
    updateFloatingButtonVisibility();
}

function toggleModoSinFotos(activado) {
    appConfig.modoSinFotos = activado;
    guardarConfiguracion(); aplicarConfiguracion(); updateFloatingButtonVisibility();
    Swal.fire({
        icon: 'success',
        title: activado ? 'Modo Sin Fotos Activado' : 'Modo Sin Fotos Desactivado',
        text: activado ? 'Las secciones de evidencia fotográfica han sido ocultadas.' : 'Las secciones de evidencia fotográfica están visibles nuevamente.',
        toast: true, position: 'top-end', showConfirmButton: false, timer: 2500
    });
}

function toggleEstamparFechaFoto(activado) {
    appConfig.estamparFechaFoto = Boolean(activado);
    guardarConfiguracion();
    aplicarConfiguracion();
    Swal.fire({
        icon: 'success',
        title: activado ? 'Estampado de Fecha y Hora Activado' : 'Estampado de Fecha y Hora Desactivado',
        text: activado ? 'Las nuevas fotografías incluirán fecha y hora en la parte inferior.' : 'Las fotografías se guardarán sin estampado de fecha y hora.',
        toast: true, position: 'top-end', showConfirmButton: false, timer: 2500
    });
}

// =========================================================================
// CONTEXTO MULTIPLE
// =========================================================================

function esPaginaMultipleActiva(pageConfig) {
    if (!pageConfig || pageConfig.tipo !== 'multiple') return false;
    const proyecto = $('#select-proyecto').val();
    const ubicacion = $('#select-ubicacion').val();
    const subUbicacion = $('#select-sub-ubicacion').val();
    const areaKey = pageConfig.areaKey;
    if (!proyecto || !areaKey) return false;
    const configProy = LISTAS_ESPECIFICAS?.[proyecto];
    if (!configProy) return false;
    let valor = null;
    if (ubicacion && subUbicacion) valor = configProy?.[`${ubicacion}||${subUbicacion}`]?.[areaKey];
    if (!valor && ubicacion) valor = configProy?.[ubicacion]?.[areaKey];
    if (!valor && !ubicacion) valor = configProy?.['__GENERAL__']?.[areaKey];
    if (!valor) return false;
    if (Array.isArray(valor) && valor.length > 0) return true;
    if (typeof valor === 'object' && valor.tipo === 'abierto') return true;
    return false;
}

function obtenerConfiguracionMultiple(pageConfig) {
    if (!pageConfig || pageConfig.tipo !== 'multiple') return null;
    const proyecto = $('#select-proyecto').val();
    const ubicacion = $('#select-ubicacion').val();
    const subUbicacion = $('#select-sub-ubicacion').val();
    const areaKey = pageConfig.areaKey;
    if (!proyecto || !areaKey) return null;
    const configProy = LISTAS_ESPECIFICAS?.[proyecto];
    if (!configProy) return null;
    let valor = null;
    if (ubicacion && subUbicacion) valor = configProy?.[`${ubicacion}||${subUbicacion}`]?.[areaKey];
    if (!valor && ubicacion) valor = configProy?.[ubicacion]?.[areaKey];
    if (!valor && !ubicacion) valor = configProy?.['__GENERAL__']?.[areaKey];
    if (!valor) return null;
    if (Array.isArray(valor) && valor.length > 0) return { tipo: 'lista', opciones: valor };
    if (typeof valor === 'object' && valor.tipo === 'abierto') return { tipo: 'abierto' };
    return null;
}

// =========================================================================
// PROGRESO
// =========================================================================

function saveCurrentProgress() {
    const progressData = {
        toggles: {}, radios: {}, comentariosPreguntas: {},
        multipleData: JSON.parse(JSON.stringify(multipleData)),
        dirtyForms: {},
        comentarios: $('#comentarios-finales').val(),
        currentPage: $('.pagina.active').attr('id')
    };
    $('.toggle-area').each(function() {
        const name = $(this).attr('name');
        const value = $(this).is(':checked') ? $(this).val() : null;
        if (name && value) progressData.toggles[name] = value;
    });
    $('.auto-save.btn-group').each(function() {
        const name = $(this).find('.btn-check').first().attr('name');
        if (name) {
            const value = $(`[name="${name}"]:checked`).val();
            progressData.radios[name] = value || null;
            const commentVal = $(`#obs-${name}`).val();
            if (commentVal) progressData.comentariosPreguntas[name] = commentVal;
        }
    });
    paginasDisponibles.forEach(pageConfig => {
        if (pageConfig.tipo === 'multiple' && esPaginaMultipleActiva(pageConfig)) {
            const { areaKey } = pageConfig;
            const $numEl = $(`#${areaKey}-num-reutilizable`);
            const $editEl = $(`#${areaKey}-edit-index`);
            if (!$numEl.length) return;
            const nombreInput = $numEl.val();
            const editIndex = $editEl.length ? $editEl.val() : '-1';
            if (nombreInput || (editIndex && editIndex !== '-1')) {
                const preguntasConfig = QUESTIONS_CONFIG[areaKey] || [];
                const respuestas = preguntasConfig.map((q, i) => $(`[name="${getQuestionName(areaKey, i)}"]:checked`).val() || null);
                const observaciones = preguntasConfig.map((q, i) => $(`#obs-${getQuestionName(areaKey, i)}`).val() || "");
                progressData.dirtyForms[areaKey] = { numero: nombreInput, editIndex, respuestas, observaciones };
            }
        }
    });
    return progressData;
}

async function restoreProgress(progressData) {
    if (!progressData) return;
    if (progressData.toggles) {
        for (const name in progressData.toggles) {
            const value = progressData.toggles[name];
            if (value) {
                $(`[name="${name}"][value="${value}"]`).prop('checked', true);
                const targetSelector = $(`[name="${name}"][value="${value}"]`).data('target');
                if (targetSelector && value === 'si') $(targetSelector).show();
            }
        }
    }
    if (progressData.radios) {
        for (const name in progressData.radios) {
            if (progressData.radios[name]) {
                $(`[name="${name}"]`).val([progressData.radios[name]]);
                if (progressData.radios[name] === 'NC') $(`#comentario-${name}`).show();
                else $(`#comentario-${name}`).hide();
                actualizarEstadoFotoPregunta(name, progressData.radios[name]);
            }
        }
    }
    if (progressData.comentariosPreguntas) {
        for (const name in progressData.comentariosPreguntas) $(`#obs-${name}`).val(progressData.comentariosPreguntas[name]);
    }
    if (progressData.multipleData) {
        multipleData = progressData.multipleData;
        paginasDisponibles.forEach(pageConfig => {
            if (pageConfig.tipo === 'multiple' && esPaginaMultipleActiva(pageConfig)) renderListaMultiple(pageConfig);
        });
    }
    if (progressData.dirtyForms) {
        for (const areaKey in progressData.dirtyForms) {
            const formData = progressData.dirtyForms[areaKey];
            const pageConfig = paginasDisponibles.find(p => p.areaKey === areaKey);
            if (pageConfig && formData && esPaginaMultipleActiva(pageConfig)) {
                $(`#${areaKey}-num-reutilizable`).val(formData.numero || '');
                $(`#${areaKey}-edit-index`).val(formData.editIndex || '-1');
                if (formData.editIndex && formData.editIndex !== '-1') $(`#titulo-form-${areaKey}`).text('Editando: ' + (formData.numero || 'Sin nombre'));
                else if (formData.numero) $(`#titulo-form-${areaKey}`).text(`Nueva ${pageConfig.nombreItem} (sin guardar)`);
                if (formData.respuestas) {
                    formData.respuestas.forEach((answer, index) => {
                        const name = getQuestionName(areaKey, index);
                        if (answer) {
                            $(`[name="${name}"]`).val([answer]);
                            if (answer === 'NC') $(`#comentario-${name}`).show();
                            else $(`#comentario-${name}`).hide();
                            actualizarEstadoFotoPregunta(name, answer);
                        }
                    });
                }
                if (formData.observaciones) formData.observaciones.forEach((obs, index) => $(`#obs-${getQuestionName(areaKey, index)}`).val(obs || ''));
                if (formData.editIndex && formData.editIndex !== '-1') $(`#lista-${areaKey}-calificadas`).find(`.btn-editar-${areaKey}[data-index="${formData.editIndex}"]`).addClass('active');
            }
        }
    }
    if (progressData.comentarios) $('#comentarios-finales').val(progressData.comentarios);
    paginasDisponibles.forEach(pageConfig => {
        if (pageConfig.areaKey) getTodosPreviewIdsDeArea(pageConfig.areaKey).forEach(pid => { if (!selectedFiles[pid]) selectedFiles[pid] = []; });
    });
    for (const previewId in selectedFiles) await renderFotosPreview(previewId);
    if (progressData.currentPage) setTimeout(() => navegarPagina(progressData.currentPage), 100);
}

// =========================================================================
// INICIALIZACIÓN DINÁMICA
// =========================================================================

function inicializarProyectosUbicaciones() {
    const prevProy = ($selectProyecto && $selectProyecto.val()) || window.lastProyectoSeleccionado || '';
    const prevUbi = ($selectUbicacion && $selectUbicacion.val()) || (prevProy && window.lastProyectoSeleccionado === prevProy ? (window.lastUbicacionSeleccionada || '') : '');
    const prevSub = ($selectSubUbicacion && $selectSubUbicacion.val()) || (prevProy && window.lastProyectoSeleccionado === prevProy && (!prevUbi || window.lastUbicacionSeleccionada === prevUbi) ? (window.lastSubUbicacionSeleccionada || '') : '');
    ubicacionesPorProyecto = { ...CONFIG_PROYECTOS.proyectos };
    $selectProyecto.empty();
    $selectProyecto.append('<option value="">Seleccionar...</option>');
    Object.keys(ubicacionesPorProyecto)
        .sort((a, b) => a.localeCompare(b, 'es'))
        .forEach(proyecto => {
            const opt = document.createElement('option');
            opt.value = proyecto;
            opt.textContent = proyecto;
            $selectProyecto.append(opt);
        });
    if (prevProy) {
        if (!Object.prototype.hasOwnProperty.call(ubicacionesPorProyecto, prevProy)) {
            const optExtra = document.createElement('option');
            optExtra.value = prevProy;
            optExtra.textContent = prevProy;
            $selectProyecto.append(optExtra);
        }
        $selectProyecto.val(prevProy);
    }
    actualizarUbicaciones();
    if (prevUbi && $selectUbicacion && $selectUbicacion.length) {
        const existeUbi = Array.from($selectUbicacion[0].options).some(o => o.value === prevUbi);
        if (!existeUbi && !$('#col-ubicacion').is(':hidden')) {
            $selectUbicacion.append($('<option>', { value: prevUbi, text: prevUbi }));
        }
        if (Array.from($selectUbicacion[0].options).some(o => o.value === prevUbi)) {
            $selectUbicacion.val(prevUbi);
        }
    }
    actualizarSubUbicaciones();
    if (prevSub && $selectSubUbicacion && $selectSubUbicacion.length) {
        const existeSub = Array.from($selectSubUbicacion[0].options).some(o => o.value === prevSub);
        if (!existeSub && !$('#col-sub-ubicacion').is(':hidden')) {
            $selectSubUbicacion.append($('<option>', { value: prevSub, text: prevSub }));
        }
        if (Array.from($selectSubUbicacion[0].options).some(o => o.value === prevSub)) {
            $selectSubUbicacion.val(prevSub);
        }
    }
    validarPagina1();
}

window.addEventListener('pibrisa:catalogo-actualizado', () => {
    if (!$selectProyecto || !$selectProyecto.length) return;
    inicializarProyectosUbicaciones();
    const enPagina1 = $('.pagina.active').attr('id') === 'pagina-1';
    if (enPagina1) {
        paginasDisponibles = [...PAGES_CONFIG];
        window.paginasYaGeneradas = false;
    }
});

function filtrarPaginasDisponibles(proyecto, ubicacion, subUbicacion = null) {
    const configFiltro = CONFIG_PROYECTOS.filtros[proyecto];
    if (!configFiltro) { paginasDisponibles = [...PAGES_CONFIG]; return; }
    const norm = (v) => String(v || '').trim();
    const ubiNorm = norm(ubicacion);
    const subNorm = norm(subUbicacion);
    let reglas = Array.isArray(configFiltro) ? configFiltro : [configFiltro];
    const reglasProyecto = [], reglasUbicacion = [], reglasSubUbicacion = [];
    for (const regla of reglas) {
        if (!regla || typeof regla !== 'object') continue;
        const tieneU = Array.isArray(regla.ubicaciones) && regla.ubicaciones.length > 0;
        const tieneS = Array.isArray(regla.subUbicaciones) && regla.subUbicaciones.length > 0;
        if (tieneU && tieneS) reglasSubUbicacion.push(regla);
        else if (tieneU) reglasUbicacion.push(regla);
        else reglasProyecto.push(regla);
    }
    let reglaGanadora = null;
    if (ubiNorm && subNorm) {
        reglaGanadora = reglasSubUbicacion.find(r =>
            r.ubicaciones.some(u => norm(u) === ubiNorm) &&
            r.subUbicaciones.some(s => norm(s) === subNorm)
        );
    }
    if (!reglaGanadora && ubiNorm) {
        reglaGanadora = reglasUbicacion.find(r => r.ubicaciones.some(u => norm(u) === ubiNorm));
    }
    if (!reglaGanadora) reglaGanadora = reglasProyecto[0] || null;
    if (reglaGanadora && Array.isArray(reglaGanadora.paginas)) {
        paginasDisponibles = PAGES_CONFIG.filter(p => p.id === 'pagina-1' || p.id === 'pagina-final' || reglaGanadora.paginas.includes(p.id));
    } else {
        paginasDisponibles = [...PAGES_CONFIG];
    }
}

// =========================================================================
// GENERADORES DE HTML
// =========================================================================

function generateQuestionHTML(prefix, index, questionText) {
    const name = getQuestionName(prefix, index);
    const previewIdPregunta = getPreviewIdPregunta(prefix, index);
    const inputId = getInputIdDePreview(previewIdPregunta);
    if (!selectedFiles[previewIdPregunta]) selectedFiles[previewIdPregunta] = [];
    const bloqueFotosPregunta = `
        <div class="seccion-fotos-pregunta mt-2" data-preview-id="${previewIdPregunta}" data-question-name="${name}">
            <div class="pb-evidencia-bloque pb-evidencia-compact pb-evidencia-header-only" data-preview-for="${previewIdPregunta}">
                <div class="pb-evidencia-header">
                    <div class="pb-evidencia-header-info">
                        <span class="pb-evidencia-titulo"><i class="fas fa-camera"></i> Evidencia</span>
                        <span class="pb-evidencia-estado is-opt" data-estado-for="${name}">Opcional</span>
                        <span class="pb-evidencia-contador foto-chip-count" data-count-for="${previewIdPregunta}">0</span>
                    </div>
                    <div class="pb-evidencia-header-actions">
                        <button type="button" class="pb-evidencia-btn-add" onclick="openCamera('${previewIdPregunta}')">
                            <i class="fas fa-plus"></i>
                            <span>Agregar</span>
                        </button>
                    </div>
                </div>
                <div id="${previewIdPregunta}" class="pb-evidencia-grid image-preview image-preview-compact"></div>
                <input type="file" id="${inputId}" accept="image/*" capture="environment" style="display:none;" onchange="handleInputFotoEstatico(event, '${previewIdPregunta}')">
            </div>
        </div>
    `;
    return `
        <div class="pregunta-supervision mb-3" data-area="${prefix}" data-index="${index}">
            <label class="form-label">${index + 1}. ${questionText}</label>
            <div class="btn-group auto-save" role="group">
                <input type="radio" class="btn-check" name="${name}" id="${name}-c" value="C" autocomplete="off">
                <label class="btn btn-outline-success" for="${name}-c">Cumple</label>
                <input type="radio" class="btn-check" name="${name}" id="${name}-nc" value="NC" autocomplete="off">
                <label class="btn btn-outline-danger" for="${name}-nc">No Cumple</label>
                <input type="radio" class="btn-check" name="${name}" id="${name}-na" value="NA" autocomplete="off">
                <label class="btn btn-outline-secondary" for="${name}-na">No Aplica</label>
            </div>
            <div id="comentario-${name}" class="comentario-nc-container">
                <label class="form-label mt-2" style="font-size: 0.85rem; font-weight: bold; color: #d32f2f;">¿Por qué no cumple?</label>
                <textarea class="form-control auto-save-comment" id="obs-${name}" rows="2" placeholder="Describa la no conformidad..."></textarea>
            </div>
            ${bloqueFotosPregunta}
        </div>
    `;
}

function actualizarEstadoFotoPregunta(name, val) {
    const $seccion = $(`.seccion-fotos-pregunta[data-question-name="${name}"]`);
    if (!$seccion.length) return;
    const $bloque = $seccion.find('.pb-evidencia-bloque');
    const $estado = $seccion.find(`.pb-evidencia-estado[data-estado-for="${name}"]`);

    if (val === 'NA') {
        $seccion.addClass('oculto-na');
        $bloque.removeClass('evidencia-obligatoria');
    } else if (val === 'NC') {
        $seccion.removeClass('oculto-na');
        $bloque.addClass('evidencia-obligatoria');
        $estado.removeClass('is-opt').addClass('is-req').text('Obligatoria');
    } else {
        $seccion.removeClass('oculto-na');
        $bloque.removeClass('evidencia-obligatoria');
        $estado.removeClass('is-req').addClass('is-opt').text('Opcional');
    }
}

function validarFotosPreguntasNC(areaKey) {
    if (appConfig.modoSinFotos) return { ok: true, faltantes: [] };
    const preguntas = QUESTIONS_CONFIG[areaKey] || [];
    const faltantes = [];
    preguntas.forEach((q, idx) => {
        const name = getQuestionName(areaKey, idx);
        const val = $(`[name="${name}"]:checked`).val() || null;
        if (val === 'NC') {
            const pid = getPreviewIdPregunta(areaKey, idx);
            const fotos = selectedFiles[pid] || [];
            if (fotos.length === 0) {
                faltantes.push({ index: idx, name, texto: q });
            }
        }
    });
    return { ok: faltantes.length === 0, faltantes };
}

function mostrarAlertaFotosNCFaltantes(faltantes, contextoLabel) {
    const primera = faltantes[0];
    const listaTexto = faltantes.slice(0, 3).map(f => `${f.index + 1}. ${f.texto}`).join('\n');
    const sufijo = faltantes.length > 3 ? `\n... y ${faltantes.length - 3} pregunta(s) más.` : '';
    Swal.fire({
        icon: 'warning',
        title: 'Fotografía Obligatoria en "No Cumple"',
        text: `Debes tomar al menos una fotografía en cada pregunta marcada como "No Cumple" ${contextoLabel}:\n\n${listaTexto}${sufijo}`
    }).then(() => {
        if (primera) {
            const el = document.querySelector(`.seccion-fotos-pregunta[data-question-name="${primera.name}"]`);
            if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
    });
}

function generateSimplePageHTML(pageConfig) {
    const { id, titulo, areaKey, preguntaToggle, icono } = pageConfig;
    return `
        <div id="${id}" class="pagina">
            <div class="tab-title"><h2>${titulo}</h2></div>
            <div class="mb-3 toggle-buttons">
                <label class="form-label d-block">${preguntaToggle}</label>
                <div class="btn-group auto-save" role="group">
                    <input type="radio" class="btn-check toggle-area" name="calificar-${areaKey}" id="calificar-${areaKey}-si" value="si" data-target="#area-${areaKey}" autocomplete="off">
                    <label class="btn btn-outline-success" for="calificar-${areaKey}-si"><i class="fas fa-check me-2"></i> Sí</label>
                    <input type="radio" class="btn-check toggle-area" name="calificar-${areaKey}" id="calificar-${areaKey}-no" value="no" data-target="#area-${areaKey}" autocomplete="off" checked>
                    <label class="btn btn-outline-danger" for="calificar-${areaKey}-no"><i class="fas fa-times me-2"></i> No</label>
                </div>
            </div>
            <div id="area-${areaKey}" class="area-supervision" style="display: none;">
                <hr>
                <h5 class="mb-3"><i class="fas ${icono} me-2"></i>Calificación de ${titulo}</h5>
                <div id="preguntas-${areaKey}-container"></div>
            </div>
            <div class="d-flex justify-content-between mt-4">
                <button type="button" class="btn btn-secondary btn-navegacion" data-pagina-actual="${id}" data-direccion="retroceder"><i class="fas fa-arrow-left me-2"></i> Retroceder</button>
                <button type="button" class="btn btn-primary btn-navegacion" data-pagina-actual="${id}" data-direccion="siguiente">Siguiente <i class="fas fa-arrow-right ms-2"></i></button>
            </div>
        </div>
    `;
}

function generateMultiplePageHTML(pageConfig) {
    const configMultiple = obtenerConfiguracionMultiple(pageConfig);
    if (!configMultiple) return generateSimplePageHTML({ ...pageConfig, tipo: 'simple' });
    const { id, titulo, areaKey, preguntaToggle, icono, nombreItem, inputPlaceholder } = pageConfig;
    if (!multipleData[areaKey]) multipleData[areaKey] = [];
    let inputFieldHTML = '';
    if (configMultiple.tipo === 'lista') {
        let optionsHTML = '<option value="">Seleccione una opción...</option>';
        configMultiple.opciones.forEach(item => optionsHTML += `<option value="${item}">${item}</option>`);
        inputFieldHTML = `<label for="${areaKey}-num-reutilizable" class="form-label">Seleccionar ${nombreItem}</label>
            <select class="form-select auto-save" id="${areaKey}-num-reutilizable" required>${optionsHTML}</select>`;
    } else {
        const placeholderFinal = inputPlaceholder || `Escriba el número o nombre de ${nombreItem}`;
        inputFieldHTML = `<label for="${areaKey}-num-reutilizable" class="form-label">${placeholderFinal}</label>
            <input type="text" class="form-control auto-save" id="${areaKey}-num-reutilizable" placeholder="${placeholderFinal}" required>`;
    }
    return `
        <div id="${id}" class="pagina">
            <div class="tab-title"><h2>${titulo}</h2></div>
            <div class="mb-3 toggle-buttons">
                <label class="form-label d-block">${preguntaToggle}</label>
                <div class="btn-group auto-save" role="group">
                    <input type="radio" class="btn-check toggle-area" name="calificar-${areaKey}" id="calificar-${areaKey}-si" value="si" data-target="#area-${areaKey}" autocomplete="off">
                    <label class="btn btn-outline-success" for="calificar-${areaKey}-si"><i class="fas fa-check me-2"></i> Sí</label>
                    <input type="radio" class="btn-check toggle-area" name="calificar-${areaKey}" id="calificar-${areaKey}-no" value="no" data-target="#area-${areaKey}" autocomplete="off" checked>
                    <label class="btn btn-outline-danger" for="calificar-${areaKey}-no"><i class="fas fa-times me-2"></i> No</label>
                </div>
            </div>
            <div id="area-${areaKey}" class="area-supervision" style="display: none;">
                <hr>
                <h5 class="mb-3"><i class="fas ${icono} me-2"></i>Calificación de ${titulo}</h5>
                <label class="form-label">${titulo} Calificadas:</label>
                <div id="lista-${areaKey}-calificadas" class="list-group mb-3 lista-calificadas"></div>
                <div id="formulario-${areaKey}-reutilizable" class="formulario-item">
                    <h5 id="titulo-form-${areaKey}">Nueva ${nombreItem}</h5>
                    <input type="hidden" id="${areaKey}-edit-index" value="-1">
                    <div class="row"><div class="col-md-6 mb-3">${inputFieldHTML}</div></div>
                    <div id="preguntas-${areaKey}-container"></div>
                </div>
                <div class="d-flex gap-2 mt-3">
                    <button type="button" class="btn btn-warning" id="btn-limpiar-${areaKey}"><i class="fas fa-broom me-2"></i> Limpiar</button>
                    <button type="button" class="btn btn-success" id="btn-guardar-${areaKey}"><i class="fas fa-save me-2"></i> Guardar ${nombreItem}</button>
                </div>
            </div>
            <div class="d-flex justify-content-between mt-4">
                <button type="button" class="btn btn-secondary btn-navegacion" data-pagina-actual="${id}" data-direccion="retroceder"><i class="fas fa-arrow-left me-2"></i> Retroceder</button>
                <button type="button" class="btn btn-primary btn-navegacion" data-pagina-actual="${id}" data-direccion="siguiente">Siguiente <i class="fas fa-arrow-right ms-2"></i></button>
            </div>
        </div>
    `;
}

function generateFinalPageHTML() {
    return `
        <div id="pagina-final" class="pagina">
            <div class="tab-title"><h2>Comentarios Finales</h2></div>
            <div class="mb-3">
                <label for="comentarios-finales" class="form-label">¿Qué medidas se tomaron en caso de una no conformidad?</label>
                <textarea class="form-control auto-save" id="comentarios-finales" rows="6" placeholder="Describa aquí sus comentarios..."></textarea>
            </div>
            <div class="d-flex justify-content-between mt-4">
                <button type="button" class="btn btn-secondary btn-navegacion" data-pagina-actual="pagina-final" data-direccion="retroceder"><i class="fas fa-arrow-left me-2"></i> Retroceder</button>
                <button type="button" class="btn btn-primary" id="btn-enviar-supervision"><i class="fas fa-paper-plane me-2"></i> Enviar Supervisión</button>
            </div>
        </div>
    `;
}

async function generateAllPages(restoreData = null) {
    return new Promise((resolve) => {
        const $container = $('#contenedor-paginas-dinamicas');
        $container.empty();
        const sortedPages = [...paginasDisponibles].sort((a, b) => a.orden - b.orden);
        sortedPages.forEach(pageConfig => {
            let html = '';
            if (pageConfig.tipo === 'simple') html = generateSimplePageHTML(pageConfig);
            else if (pageConfig.tipo === 'multiple') html = generateMultiplePageHTML(pageConfig);
            else if (pageConfig.tipo === 'fija' && pageConfig.id !== 'pagina-1' && pageConfig.id === 'pagina-final') html = generateFinalPageHTML();
            if (html) $container.append(html);
        });
        populateAllQuestions();
        initializeMultiplePages();
        if (restoreData) setTimeout(() => restoreProgress(restoreData).then(resolve), 100);
        else setTimeout(resolve, 100);
    });
}

function populateAllQuestions() {
    for (const areaKey in QUESTIONS_CONFIG) {
        const $container = $(`#preguntas-${areaKey}-container`);
        if ($container.length) {
            $container.empty();
            let html = '';
            QUESTIONS_CONFIG[areaKey].forEach((q, index) => html += generateQuestionHTML(areaKey, index, q));
            $container.html(html);
        }
    }
}

function initializeMultiplePages() {
    paginasDisponibles.forEach(pageConfig => {
        if (pageConfig.tipo === 'multiple' && !esPaginaMultipleActiva(pageConfig)) return;
        if (pageConfig.tipo === 'multiple') {
            const { areaKey } = pageConfig;
            $(`#btn-guardar-${areaKey}`).on('click', () => guardarItemMultiple(pageConfig));
            $(`#btn-limpiar-${areaKey}`).on('click', () => limpiarRespuestasMultiple(pageConfig));
            $(`#lista-${areaKey}-calificadas`).on('click', `.btn-editar-${areaKey}`, function(e) {
                e.preventDefault();
                $(`#lista-${areaKey}-calificadas`).find('.list-group-item').removeClass('is-deleting');
                cargarItemParaEdicion(pageConfig, $(this).data('index'));
            });
            $(`#lista-${areaKey}-calificadas`).on('click', `.btn-delete-${areaKey}`, function(e) { e.stopPropagation(); e.preventDefault(); $(this).closest('.list-group-item').addClass('is-deleting'); });
            $(`#lista-${areaKey}-calificadas`).on('click', `.btn-confirm-delete-${areaKey}`, async function(e) {
                e.stopPropagation(); e.preventDefault();
                const index = $(this).data('index');
                const data = multipleData[areaKey][index];
                if (data && data.fotos) for (const id of data.fotos) await deleteImageFromDB(id);
                multipleData[areaKey].splice(index, 1);
                renderListaMultiple(pageConfig);
                if (parseInt($(`#${areaKey}-edit-index`).val()) === index) limpiarFormularioMultiple(pageConfig);
                else saveSession();
                actualizarScoreEnVivo();
            });
            $(`#lista-${areaKey}-calificadas`).on('click', `.btn-cancel-delete`, function(e) { e.stopPropagation(); e.preventDefault(); $(this).closest('.list-group-item').removeClass('is-deleting'); });
            renderListaMultiple(pageConfig);
        }
    });
}

function renderListaMultiple(pageConfig) {
    const { areaKey, nombreItem } = pageConfig;
    const $lista = $(`#lista-${areaKey}-calificadas`);
    const data = multipleData[areaKey] || [];
    $lista.empty();
    if (data.length === 0) { $lista.append(`<p class="text-muted">Aún no hay ${nombreItem.toLowerCase()}s calificadas.</p>`); return; }
    data.forEach((item, index) => $lista.append(createListItemHTML(areaKey, nombreItem, index, item.numero)));
}

function createListItemHTML(areaKey, nombreItem, index, name) {
    return `
        <a href="#" class="list-group-item list-group-item-action btn-editar-${areaKey}" data-index="${index}">
            <span>${name}</span>
            <div>
                <button type="button" class="btn btn-danger btn-sm btn-delete-${areaKey}" data-index="${index}" title="Eliminar"><i class="fas fa-trash"></i></button>
                <div class="delete-confirm">
                    <button type="button" class="btn btn-sm btn-success btn-confirm-delete-${areaKey}" data-index="${index}"><i class="fas fa-check"></i></button>
                    <button type="button" class="btn btn-sm btn-secondary btn-cancel-delete" data-index="${index}"><i class="fas fa-times"></i></button>
                </div>
            </div>
        </a>
    `;
}

function guardarItemMultiple(pageConfig) {
    const { areaKey, nombreItem } = pageConfig;
    const nombre = $(`#${areaKey}-num-reutilizable`).val().trim();
    if (nombre === '') { Swal.fire('Dato Requerido', `Debe ingresar o seleccionar el nombre de la ${nombreItem.toLowerCase()}.`, 'warning'); return; }
    const preguntasConfig = QUESTIONS_CONFIG[areaKey];
    let preguntasRespondidas = true;
    const respuestas = [], observaciones = [];
    preguntasConfig.forEach((q, index) => {
        const name = getQuestionName(areaKey, index);
        const val = $(`[name="${name}"]:checked`).val() || null;
        const obs = $(`#obs-${name}`).val() || "";
        if (!val) preguntasRespondidas = false;
        respuestas.push(val); observaciones.push(obs);
    });
    if (!preguntasRespondidas) { Swal.fire('Campos Incompletos', `Debe responder todas las ${preguntasConfig.length} preguntas.`, 'warning'); return; }
    const valFotosNC = validarFotosPreguntasNC(areaKey);
    if (!valFotosNC.ok) {
        mostrarAlertaFotosNCFaltantes(valFotosNC.faltantes, `antes de guardar la ${nombreItem.toLowerCase()}`);
        return;
    }
    if (!multipleData[areaKey]) multipleData[areaKey] = [];
    const fotosPorPregunta = {};
    const fotosItem = [];
    preguntasConfig.forEach((q, idx) => {
        if (respuestas[idx] === 'NA') return;
        const pid = getPreviewIdPregunta(areaKey, idx);
        const lista = [...(selectedFiles[pid] || [])];
        if (lista.length > 0) {
            fotosPorPregunta[idx] = lista;
            fotosItem.push(...lista);
        }
    });
    const itemData = { id: Date.now(), numero: nombre, respuestas, observaciones, fotos: fotosItem, fotosPorPregunta };
    const editIndex = parseInt($(`#${areaKey}-edit-index`).val());
    if (editIndex > -1) multipleData[areaKey][editIndex] = itemData;
    else multipleData[areaKey].push(itemData);
    renderListaMultiple(pageConfig);
    limpiarFormularioMultiple(pageConfig);
    actualizarScoreEnVivo();
    Swal.fire({ icon: 'success', title: `${nombreItem} Guardada`, toast: true, position: 'top-end', showConfirmButton: false, timer: 2000 });
}

function limpiarRespuestasMultiple(pageConfig) {
    const { areaKey, nombreItem } = pageConfig;
    const nombre = $(`#${areaKey}-num-reutilizable`).val().trim();
    const preguntasConfig = QUESTIONS_CONFIG[areaKey];
    let hayRespuestas = false;
    for (let i = 0; i < preguntasConfig.length; i++) if ($(`[name="${areaKey}-p${i}"]:checked`).length > 0) { hayRespuestas = true; break; }
    if (!hayRespuestas && nombre === '' && !areaTieneAlgunaFoto(areaKey)) { Swal.fire('Sin cambios', 'No hay respuestas que limpiar.', 'info'); return; }
    Swal.fire({
        title: '¿Limpiar respuestas?',
        text: `Esta acción eliminará todas las respuestas y fotos de la ${nombreItem.toLowerCase()} actual. ¿Estás seguro?`,
        icon: 'warning', showCancelButton: true, confirmButtonText: 'Sí, limpiar', cancelButtonText: 'Cancelar', confirmButtonColor: '#f39c12'
    }).then((result) => { if (result.isConfirmed) { limpiarFormularioMultiple(pageConfig); Swal.fire('Limpiado', 'Las respuestas han sido limpiadas.', 'success'); } });
}

function limpiarFormularioMultiple(pageConfig) {
    const { areaKey, nombreItem } = pageConfig;
    $(`#${areaKey}-edit-index`).val('-1');
    $(`#titulo-form-${areaKey}`).text(`Nueva ${nombreItem}`);
    $(`#${areaKey}-num-reutilizable`).val('');
    const preguntasConfig = QUESTIONS_CONFIG[areaKey];
    preguntasConfig.forEach((q, index) => {
        const name = getQuestionName(areaKey, index);
        $(`[name="${name}"]`).prop('checked', false);
        $(`#obs-${name}`).val('');
        $(`#comentario-${name}`).hide();
        actualizarEstadoFotoPregunta(name, null);
    });
    const pidGeneral = getPreviewIdGeneral(areaKey);
    selectedFiles[pidGeneral] = [];
    $(`#${pidGeneral}`).empty();
    const elGeneral = document.getElementById(pidGeneral);
    if (elGeneral && window.PibrisaUI && typeof window.PibrisaUI.syncEvidenceBlock === 'function') {
        window.PibrisaUI.syncEvidenceBlock(elGeneral, 0);
    }
    for (let i = 0; i < preguntasConfig.length; i++) {
        const pid = getPreviewIdPregunta(areaKey, i);
        selectedFiles[pid] = [];
        $(`#${pid}`).empty();
        const elPreg = document.getElementById(pid);
        if (elPreg && window.PibrisaUI && typeof window.PibrisaUI.syncEvidenceBlock === 'function') {
            window.PibrisaUI.syncEvidenceBlock(elPreg, 0);
        }
    }
    $(`#lista-${areaKey}-calificadas`).find('.list-group-item').removeClass('active');
    saveSession();
}

function cargarItemParaEdicion(pageConfig, index) {
    const { areaKey } = pageConfig;
    const data = multipleData[areaKey][index];
    if (!data) return;
    $(`#lista-${areaKey}-calificadas`).find('.list-group-item').removeClass('active');
    $(`#lista-${areaKey}-calificadas`).find(`.btn-editar-${areaKey}[data-index="${index}"]`).addClass('active');
    $(`#${areaKey}-edit-index`).val(index);
    $(`#titulo-form-${areaKey}`).text('Editando: ' + data.numero);
    $(`#${areaKey}-num-reutilizable`).val(data.numero);
    data.respuestas.forEach((answer, i) => {
        const name = getQuestionName(areaKey, i);
        if (answer) {
            $(`[name="${name}"]`).val([answer]);
            if (answer === 'NC') $(`#comentario-${name}`).show();
            else $(`#comentario-${name}`).hide();
        } else {
            $(`[name="${name}"]`).prop('checked', false);
            $(`#comentario-${name}`).hide();
        }
        actualizarEstadoFotoPregunta(name, answer || null);
        $(`#obs-${name}`).val(data.observaciones[i] || '');
    });
    const preguntasConfig = QUESTIONS_CONFIG[areaKey];
    const pidGeneral = getPreviewIdGeneral(areaKey);
    selectedFiles[pidGeneral] = [];
    for (let i = 0; i < preguntasConfig.length; i++) selectedFiles[getPreviewIdPregunta(areaKey, i)] = [];
    if (data.fotosPorPregunta && typeof data.fotosPorPregunta === 'object') {
        for (let i = 0; i < preguntasConfig.length; i++) {
            const lista = data.fotosPorPregunta[i];
            if (Array.isArray(lista) && lista.length > 0) {
                selectedFiles[getPreviewIdPregunta(areaKey, i)] = [...lista];
            }
        }
    } else if (Array.isArray(data.fotos) && data.fotos.length > 0) {
        let targetIdx = -1;
        for (let i = 0; i < preguntasConfig.length; i++) if (data.respuestas[i] === 'NC') { targetIdx = i; break; }
        if (targetIdx === -1) {
            for (let i = 0; i < preguntasConfig.length; i++) if (data.respuestas[i] === 'C') { targetIdx = i; break; }
        }
        if (targetIdx === -1) targetIdx = 0;
        selectedFiles[getPreviewIdPregunta(areaKey, targetIdx)] = [...data.fotos];
    }
    renderFotosPreview(pidGeneral);
    for (let i = 0; i < preguntasConfig.length; i++) renderFotosPreview(getPreviewIdPregunta(areaKey, i));
    saveSession();
}

// =========================================================================
// PÁGINA 1
// =========================================================================

function actualizarUbicaciones() {
    const proyectoVal = $selectProyecto.val();
    $('#col-sub-ubicacion').hide();
    $selectSubUbicacion.empty().prop('disabled', true);
    if (!proyectoVal) { $('#col-ubicacion').hide(); $selectUbicacion.empty().prop('disabled', true); return; }
    const ubicaciones = ubicacionesPorProyecto[proyectoVal];
    if (!ubicaciones || ubicaciones.length === 0) { $('#col-ubicacion').hide(); $selectUbicacion.empty().prop('disabled', true); return; }
    $('#col-ubicacion').show();
    $selectUbicacion.empty();
    $selectUbicacion.append('<option value="">Seleccionar Ubicación...</option>');
    ubicaciones.forEach(u => $selectUbicacion.append(`<option value="${u}">${u}</option>`));
    $selectUbicacion.prop('disabled', false);
}

function actualizarSubUbicaciones() {
    const proyectoVal = $selectProyecto.val();
    const ubicacionVal = $selectUbicacion.val();
    $selectSubUbicacion.empty().prop('disabled', true);
    if (!proyectoVal || !ubicacionVal) { $('#col-sub-ubicacion').hide(); return; }
    const subUbicaciones = CONFIG_SUB_UBICACIONES[proyectoVal]?.[ubicacionVal];
    if (!subUbicaciones || subUbicaciones.length === 0) { $('#col-sub-ubicacion').hide(); return; }
    $('#col-sub-ubicacion').show();
    $selectSubUbicacion.append('<option value="">Seleccionar Sub Ubicación...</option>');
    subUbicaciones.forEach(sub => $selectSubUbicacion.append(`<option value="${sub}">${sub}</option>`));
    $selectSubUbicacion.prop('disabled', false);
}

function validarPagina1() {
    if (!$fechaInput || !$selectProyecto || !$btnPag1Siguiente || !$selectSupervisor) return;
    const supervisorValido = $selectSupervisor.val() !== '';
    const fechaValida = $fechaInput.val() !== '';
    const proyectoValido = $selectProyecto.val() !== '';
    const ubicacionVisible = $('#col-ubicacion').is(':visible');
    const ubicacionValida = !ubicacionVisible || $selectUbicacion.val() !== '';
    const subUbicacionVisible = $('#col-sub-ubicacion').is(':visible');
    const subUbicacionValida = !subUbicacionVisible || $selectSubUbicacion.val() !== '';
    $btnPag1Siguiente.prop('disabled', !(supervisorValido && fechaValida && proyectoValido && ubicacionValida && subUbicacionValida));
}

// =========================================================================
// NAVEGACIÓN
// =========================================================================

function getPageOrder() { return paginasDisponibles.sort((a, b) => a.orden - b.orden).map(p => p.id); }

function navegarPagina(paginaId) {
    $('.pagina').removeClass('active');
    $(`#${paginaId}`).addClass('active');
    const pageOrder = getPageOrder();
    const currentIndex = pageOrder.indexOf(paginaId);
    const totalPages = pageOrder.length;
    if (paginaId === 'pagina-1') $progressBar.css('width', '12.5%').text(`Paso 1`);
    else {
        const porcentaje = ((currentIndex + 1) / totalPages) * 100;
        $progressBar.css('width', porcentaje + '%').text(`Paso ${currentIndex + 1} de ${totalPages}`);
    }
    saveSession();
    updateFloatingButtonVisibility();
}

function hayFormularioParcial(pageConfig) {
    if (!pageConfig || pageConfig.tipo !== 'multiple' || !esPaginaMultipleActiva(pageConfig)) return false;
    const { areaKey } = pageConfig;
    if ($(`#${areaKey}-num-reutilizable`).val()?.trim()) return true;
    const preguntasConfig = QUESTIONS_CONFIG[areaKey];
    for (let i = 0; i < preguntasConfig.length; i++) if ($(`[name="${areaKey}-p${i}"]:checked`).length > 0) return true;
    const pidGeneral = getPreviewIdGeneral(areaKey);
    if (selectedFiles[pidGeneral] && selectedFiles[pidGeneral].length > 0) return true;
    for (let i = 0; i < preguntasConfig.length; i++) {
        const pid = getPreviewIdPregunta(areaKey, i);
        if (selectedFiles[pid] && selectedFiles[pid].length > 0) return true;
    }
    return false;
}

function validarPagina(paginaId) {
    const pageConfig = paginasDisponibles.find(p => p.id === paginaId);
    if (!pageConfig) return true;
    if (paginaId === 'pagina-1') return !$btnPag1Siguiente.prop('disabled');
    if (pageConfig.tipo === 'simple') {
        const { areaKey, titulo } = pageConfig;
        if ($(`input[name="calificar-${areaKey}"]:checked`).val() === 'si') {
            let todasRespondidas = true;
            $(`#area-${areaKey} .pregunta-supervision`).each(function() { if ($(this).find('.btn-check:checked').length === 0) todasRespondidas = false; });
            if (!todasRespondidas) { Swal.fire('Campos Incompletos', `Debe responder todas las preguntas de "${titulo}" para continuar.`, 'warning'); return false; }
            const valFotosNC = validarFotosPreguntasNC(areaKey);
            if (!valFotosNC.ok) {
                mostrarAlertaFotosNCFaltantes(valFotosNC.faltantes, `en "${titulo}"`);
                return false;
            }
        }
        return true;
    }
    if (pageConfig.tipo === 'multiple' && !esPaginaMultipleActiva(pageConfig)) {
        const { areaKey, titulo } = pageConfig;
        if ($(`input[name="calificar-${areaKey}"]:checked`).val() === 'si') {
            let todasRespondidas = true;
            $(`#area-${areaKey} .pregunta-supervision`).each(function() { if ($(this).find('.btn-check:checked').length === 0) todasRespondidas = false; });
            if (!todasRespondidas) { Swal.fire('Campos Incompletos', `Debe responder todas las preguntas de "${titulo}" para continuar.`, 'warning'); return false; }
            const valFotosNC = validarFotosPreguntasNC(areaKey);
            if (!valFotosNC.ok) {
                mostrarAlertaFotosNCFaltantes(valFotosNC.faltantes, `en "${titulo}"`);
                return false;
            }
        }
        return true;
    }
    if (pageConfig.tipo === 'multiple') {
        const { areaKey, nombreItem } = pageConfig;
        if ($(`input[name="calificar-${areaKey}"]:checked`).val() === 'si') {
            if (multipleData[areaKey] && multipleData[areaKey].length === 0) {
                if (hayFormularioParcial(pageConfig)) Swal.fire(`${nombreItem} Pendiente`, `Guarde o limpie la ${nombreItem.toLowerCase()} actual antes de continuar.`, 'warning');
                else Swal.fire('Incompleto', `Debe calificar y guardar al menos una ${nombreItem.toLowerCase()}.`, 'warning');
                return false;
            }
            if (hayFormularioParcial(pageConfig)) { Swal.fire(`${nombreItem} Pendiente`, `Tiene cambios sin guardar en la ${nombreItem.toLowerCase()} actual. Guárdela o límpiela antes de continuar.`, 'warning'); return false; }
        }
    }
    return true;
}

// =========================================================================
// CÁMARA
// =========================================================================

function openCamera(previewId) {
    if (appConfig.modoSinFotos) return;
    currentPreviewId = previewId;
    isMobileDevice = esDispositivoMovil();
    openCameraModal();
}

function dispararInputFotoEstatico(previewId) {
    const inputId = getInputIdDePreview(previewId);
    const input = document.getElementById(inputId);
    if (!input) { console.warn('No se encontró input estático para', previewId); openCameraModal(); return; }
    input.value = '';
    input.click();
}

async function handleInputFotoEstatico(event, previewId) {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    const inputEl = event.target;
    try { await saveSession(); } catch (e) { console.warn('saveSession pre-foto falló:', e); }
    currentPreviewId = previewId;
    try { await handleCameraPhoto(file); }
    catch (err) { console.error('Error procesando foto estática:', err); Swal.fire('Error de Foto', 'No se pudo procesar la fotografía. Intenta de nuevo.', 'error'); }
    finally { try { inputEl.value = ''; } catch (_) {} }
}

async function compressImage(file, quality = 0.92, maxWidth = 2400) {
    // Si es un dataURL (de cualquier tipo de imagen), devolverlo tal cual.
    // El llamador se encarga de que ya esté en JPEG (ver normalizarAJPEG).
    if (typeof file === 'string' && file.startsWith('data:image/')) {
        return file;
    }
    // Si es un string que no es dataURL, es un error de programación → proteger
    if (typeof file === 'string') {
        console.warn('compressImage recibió un string no-dataURL:', file.slice(0, 40));
        return file;
    }

    if (typeof createImageBitmap === 'function') {
        try {
            const bitmap = await createImageBitmap(file);
            let w = bitmap.width, h = bitmap.height;
            if (w > maxWidth) { const r = maxWidth / w; w = maxWidth; h = Math.round(h * r); }
            const canvas = document.createElement('canvas');
            canvas.width = w; canvas.height = h;
            const ctx = canvas.getContext('2d');
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(bitmap, 0, 0, w, h);
            if (bitmap.close) bitmap.close();
            const result = canvas.toDataURL('image/jpeg', quality);
            canvas.width = 0; canvas.height = 0;
            return result;
        } catch (e) {}
    }

    return new Promise((resolve, reject) => {
        if (!(file instanceof Blob)) { reject(new TypeError('El parámetro no es un Blob válido')); return; }
        const reader = new FileReader();
        reader.onload = function(event) {
            const img = new Image();
            img.onload = function() {
                try {
                    const canvas = document.createElement('canvas');
                    const ctx = canvas.getContext('2d');
                    ctx.imageSmoothingEnabled = true;
                    ctx.imageSmoothingQuality = 'high';
                    let width = img.width, height = img.height;
                    if (width > maxWidth) { const ratio = maxWidth / width; width = maxWidth; height = Math.round(height * ratio); }
                    canvas.width = width; canvas.height = height;
                    ctx.drawImage(img, 0, 0, width, height);
                    const compressedBase64 = canvas.toDataURL('image/jpeg', quality);
                    canvas.width = 0; canvas.height = 0;
                    img.src = '';
                    resolve(compressedBase64);
                } catch (e) { resolve(event.target.result); }
            };
            img.onerror = () => resolve(event.target.result);
            img.src = event.target.result;
        };
        reader.onerror = (error) => reject(error);
        reader.readAsDataURL(file);
    });
}

function formatearFechaEstampadoFoto(fecha = new Date()) {
    const dias = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
    const meses = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
    const diaSem = dias[fecha.getDay()];
    const diaNum = String(fecha.getDate()).padStart(2, '0');
    const mes = meses[fecha.getMonth()];
    const anio = fecha.getFullYear();
    const rawH = fecha.getHours();
    const ampm = rawH >= 12 ? 'pm' : 'am';
    const h12 = String(rawH % 12 || 12).padStart(2, '0');
    const mins = String(fecha.getMinutes()).padStart(2, '0');
    return `${diaSem}, ${diaNum} ${mes} ${anio} ${h12}:${mins} ${ampm}`;
}

function estamparFechaHoraEnFoto(dataUrl) {
    return new Promise((resolve) => {
        if (!dataUrl || typeof dataUrl !== 'string') { resolve(dataUrl); return; }
        const img = new Image();
        img.onload = () => {
            try {
                const canvas = document.createElement('canvas');
                const ctx = canvas.getContext('2d');
                canvas.width = img.width;
                canvas.height = img.height;
                ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

                const fechaStr = formatearFechaEstampadoFoto(new Date());
                const minSide = Math.min(canvas.width, canvas.height);
                const fontSize = Math.max(18, Math.round(minSide * 0.032));
                const padRight = Math.round(fontSize * 0.85);
                const padBottom = Math.round(fontSize * 0.75);

                ctx.save();
                ctx.font = `600 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif`;
                ctx.textAlign = 'right';
                ctx.textBaseline = 'alphabetic';
                ctx.lineJoin = 'round';
                ctx.lineWidth = Math.max(2.5, fontSize * 0.13);
                ctx.strokeStyle = 'rgba(0, 0, 0, 0.78)';
                ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
                ctx.shadowBlur = Math.max(4, Math.round(fontSize * 0.28));
                ctx.shadowOffsetX = 0;
                ctx.shadowOffsetY = Math.max(1, Math.round(fontSize * 0.06));

                const x = canvas.width - padRight;
                const y = canvas.height - padBottom;
                ctx.strokeText(fechaStr, x, y);
                ctx.fillStyle = '#ffffff';
                ctx.fillText(fechaStr, x, y);
                ctx.restore();

                const stamped = canvas.toDataURL('image/jpeg', 0.9);
                canvas.width = 0; canvas.height = 0;
                img.src = '';
                resolve(stamped);
            } catch (e) {
                resolve(dataUrl);
            }
        };
        img.onerror = () => resolve(dataUrl);
        img.src = dataUrl;
    });
}

async function handleCameraPhoto(file) {
    const targetPreviewId = currentPreviewId;
    if (!targetPreviewId || !db) return;
    if (!selectedFiles[targetPreviewId]) selectedFiles[targetPreviewId] = [];
    const previewContainer = document.getElementById(targetPreviewId);
    const tempSpinner = $(`<div class="image-preview-item text-center p-3" data-temp-spinner="1"><div class="spinner-border spinner-border-sm" role="status"><span class="visually-hidden">Cargando...</span></div></div>`);
    if (previewContainer) previewContainer.appendChild(tempSpinner[0]);
    try {
        let base64Data = await compressImage(file, 0.88, 2000);
        if (appConfig.estamparFechaFoto) {
            base64Data = await estamparFechaHoraEnFoto(base64Data);
        }
        const newId = await saveImageToDB(base64Data);
        selectedFiles[targetPreviewId].push(newId);
        tempSpinner.remove();
        await renderFotosPreview(targetPreviewId, { preloaded: { [String(newId)]: base64Data } });
        await saveSession();
    } catch (error) {
        console.error("Error guardando foto en DB:", error);
        tempSpinner.remove();
        Swal.fire('Error de Foto', 'No se pudo guardar la imagen.', 'error');
    }
}

// ===== CÁMARA MODAL =====

function openCameraModal() {
    fotoPendientePreview = null;
    zoomLevel = 1;
    flashOn = false;
    torchSupported = false;
    isMobileDevice = esDispositivoMovil();
    currentFacingMode = 'environment';

    const $loading = $('#camera-loading-overlay');
    $loading.removeClass('hidden').show();
    $('#camera-message').hide();
    $('#foto-capturada-preview').hide();
    $('.camera-container').removeClass('preview-mode');
    $('#camera-controls-captura').show();
    $('.flash-control, .zoom-controls').show();
    $('#fotoPreviewControls').hide();
    $('#flash-toggle').removeClass('active').prop('disabled', false);

    $('body').addClass('camera-active');
    $('html').addClass('camera-active-html');

    const modalEl = document.getElementById('cameraModal');
    const cameraModal = bootstrap.Modal.getOrCreateInstance(modalEl, {
        backdrop: 'static',
        keyboard: false
    });

    $('#cameraModal').off('hidden.bs.modal.cam').on('hidden.bs.modal.cam', function() {
        stopCamera();
        resetCameraControls();
        resetFotoPreviewState();
        $('body').removeClass('camera-active');
        $('html').removeClass('camera-active-html');
        updateFloatingButtonVisibility();
        removeTouchZoomEvents();
        $('#camera-loading-overlay').addClass('hidden');
        restaurarScrollSiSinModales();
    });

    cameraModal.show();

    setTimeout(async () => {
        await initializeCamera();
        addTouchZoomEvents();
    }, 0);
}

async function initializeCamera() {
    const $loading = $('#camera-loading-overlay');
    const $msg = $('#camera-message');
    $msg.hide();
    $loading.removeClass('hidden').show();

    try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            showCameraError('Tu navegador no soporta el acceso a la cámara.');
            $loading.addClass('hidden');
            return;
        }

        const constraints = {
            video: {
                facingMode: { ideal: currentFacingMode },
                width:  { ideal: 4096 },
                height: { ideal: 2160 },
                frameRate: { ideal: 30, max: 30 }
            },
            audio: false
        };

        cameraStream = await navigator.mediaDevices.getUserMedia(constraints);

        const videoElement = document.getElementById('camera-video');
        videoElement.srcObject = cameraStream;
        videoElement.style.transform = isMobileDevice ? 'scale(1)' : 'scaleX(-1)';

        await new Promise((resolve) => {
            let resolved = false;
            const done = () => { if (!resolved) { resolved = true; resolve(); } };
            videoElement.onloadeddata = done;
            videoElement.oncanplay = done;
            videoElement.play().then(done).catch(done);
            setTimeout(done, 1500);
        });

        try {
            const track = cameraStream.getVideoTracks()[0];
            const caps = track.getCapabilities ? track.getCapabilities() : {};
            torchSupported = !!caps.torch;
            $('#flash-toggle').prop('disabled', !torchSupported);
            if (!torchSupported) $('#flash-toggle').attr('title', 'Tu cámara no soporta linterna');
            else $('#flash-toggle').attr('title', 'Encender/Apagar linterna');
        } catch (e) { torchSupported = false; }

        applyZoom();
        $('.camera-container').removeClass('no-camera');
        $loading.addClass('hidden');
    } catch (error) {
        console.error('Error al acceder a la cámara:', error);
        showCameraError('No se pudo acceder a la cámara. Verifica los permisos.');
        $loading.addClass('hidden');
    }
}

function showCameraError(message) {
    $('#camera-message').text(message).show();
    $('.camera-container').addClass('no-camera');
}

function stopCamera() {
    if (cameraStream) {
        cameraStream.getTracks().forEach(track => track.stop());
        cameraStream = null;
    }
    const v = document.getElementById('camera-video');
    if (v) v.srcObject = null;
}

function resetCameraControls() {
    zoomLevel = ZOOM_MIN;
    flashOn = false;
    torchSupported = false;
    currentFacingMode = 'environment';
    $('#flash-toggle').removeClass('active');
    applyZoom();
    updateZoomDisplay();
}

function applyZoom() {
    const v = document.getElementById('camera-video');
    if (!v) return;
    const base = isMobileDevice ? '' : 'scaleX(-1) ';
    v.style.transform = `${base}scale(${zoomLevel})`;
    updateZoomDisplay();
}

function updateZoomDisplay() {
    $('#zoom-level-display').text(zoomLevel.toFixed(1) + 'x');
}

async function capturePhoto() {
    if (!cameraStream) return;

    const videoElement = document.getElementById('camera-video');
    const canvas = document.getElementById('camera-canvas');
    const context = canvas.getContext('2d', { alpha: false });
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';

    const vw = videoElement.videoWidth;
    const vh = videoElement.videoHeight;
    if (!vw || !vh) return;

    let dataUrl = null;

    if (typeof window.ImageCapture === 'function' && cameraStream) {
        try {
            const track = cameraStream.getVideoTracks()[0];
            if (track) {
                const imageCapture = new ImageCapture(track);
                const blob = await imageCapture.takePhoto();
                dataUrl = await new Promise((res, rej) => {
                    const fr = new FileReader();
                    fr.onload = () => res(fr.result);
                    fr.onerror = rej;
                    fr.readAsDataURL(blob);
                });
                if (zoomLevel > 1 && dataUrl) {
                    dataUrl = await recortarImagenConZoom(dataUrl, zoomLevel);
                }
            }
        } catch (e) {
            dataUrl = null;
        }
    }

    if (!dataUrl) {
        canvas.width = vw;
        canvas.height = vh;

        const cropW = vw / zoomLevel;
        const cropH = vh / zoomLevel;
        const cropX = (vw - cropW) / 2;
        const cropY = (vh - cropH) / 2;

        if (!isMobileDevice) {
            context.save();
            context.translate(canvas.width, 0);
            context.scale(-1, 1);
            context.drawImage(videoElement, cropX, cropY, cropW, cropH, 0, 0, vw, vh);
            context.restore();
        } else {
            context.drawImage(videoElement, cropX, cropY, cropW, cropH, 0, 0, vw, vh);
        }

        dataUrl = canvas.toDataURL('image/jpeg', 1.0);
        canvas.width = 0; canvas.height = 0;
    }

    stopCamera();

    // Normalizar a JPEG si el dataUrl no es JPEG (por ej. ImageCapture puede devolver PNG/WebP en desktop)
    if (dataUrl && !dataUrl.startsWith('data:image/jpeg')) {
        dataUrl = await normalizarAJPEG(dataUrl);
    }

    fotoPendientePreview = { base64: dataUrl };
    const imgPreview = document.getElementById('foto-capturada-preview');
    imgPreview.src = dataUrl;
    imgPreview.style.display = 'block';
    $('.camera-container').addClass('preview-mode');
    $('#camera-controls-captura').hide();
    $('.flash-control, .zoom-controls').hide();
    $('#fotoPreviewControls').css('display', 'flex');

    visualCaptureEffect();
}

function recortarImagenConZoom(dataUrl, factor) {
    return new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
            const w = img.width, h = img.height;
            const cropW = w / factor;
            const cropH = h / factor;
            const cropX = (w - cropW) / 2;
            const cropY = (h - cropH) / 2;
            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(img, cropX, cropY, cropW, cropH, 0, 0, w, h);
            const out = canvas.toDataURL('image/jpeg', 1.0);
            canvas.width = 0; canvas.height = 0;
            img.src = '';
            resolve(out);
        };
        img.onerror = () => resolve(dataUrl);
        img.src = dataUrl;
    });
}


function normalizarAJPEG(dataUrl) {
    return new Promise((resolve) => {
        if (!dataUrl || typeof dataUrl !== 'string') { resolve(dataUrl); return; }
        if (dataUrl.startsWith('data:image/jpeg')) { resolve(dataUrl); return; }
        const img = new Image();
        img.onload = () => {
            try {
                const canvas = document.createElement('canvas');
                canvas.width = img.width;
                canvas.height = img.height;
                const ctx = canvas.getContext('2d', { alpha: false });
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(0, 0, canvas.width, canvas.height);
                ctx.drawImage(img, 0, 0);
                const out = canvas.toDataURL('image/jpeg', 0.95);
                canvas.width = 0; canvas.height = 0;
                img.src = '';
                resolve(out);
            } catch (e) {
                resolve(dataUrl);
            }
        };
        img.onerror = () => resolve(dataUrl);
        img.src = dataUrl;
    });
}



function visualCaptureEffect() {
    const cameraView = document.querySelector('.camera-view');
    if (!cameraView) return;
    cameraView.style.backgroundColor = 'white';
    setTimeout(() => { cameraView.style.backgroundColor = 'transparent'; }, 100);
}

function resetFotoPreviewState() {
    fotoPendientePreview = null;
    const imgPreview = document.getElementById('foto-capturada-preview');
    if (imgPreview) { imgPreview.src = ''; imgPreview.style.display = 'none'; }
    $('.camera-container').removeClass('preview-mode');
    $('#fotoPreviewControls').hide();
    $('#camera-controls-captura').show();
    $('.flash-control, .zoom-controls').show();
}

async function aceptarFotoCapturada() {
    if (!fotoPendientePreview || !fotoPendientePreview.base64) return;
    const base64Captura = fotoPendientePreview.base64;
    const targetPreviewId = currentPreviewId;
    fotoPendientePreview = null;
    const imgPreview = document.getElementById('foto-capturada-preview');
    imgPreview.src = '';
    imgPreview.style.display = 'none';

    const camModal = bootstrap.Modal.getInstance(document.getElementById('cameraModal'));
    if (camModal) camModal.hide();

    if (!targetPreviewId) return;

    try {
        let base64Data = await compressImage(base64Captura, 0.92, 2400);
        if (appConfig.estamparFechaFoto) {
            base64Data = await estamparFechaHoraEnFoto(base64Data);
        }
        const newId = await saveImageToDB(base64Data);
        if (!selectedFiles[targetPreviewId]) selectedFiles[targetPreviewId] = [];
        selectedFiles[targetPreviewId].push(newId);

        await renderFotosPreview(targetPreviewId, { preloaded: { [String(newId)]: base64Data } });
        await saveSession();
    } catch (err) {
        console.error('Error aceptando foto:', err);
        Swal.fire('Error', 'No se pudo guardar la foto capturada.', 'error');
    }
}

async function reintentarFotoCapturada() {
    fotoPendientePreview = null;
    const imgPreview = document.getElementById('foto-capturada-preview');
    imgPreview.src = '';
    imgPreview.style.display = 'none';
    $('#fotoPreviewControls').hide();

    $('#camera-loading-overlay').removeClass('hidden').show();
    $('.camera-container').removeClass('preview-mode');
    await initializeCamera();
    $('#camera-controls-captura').show();
    $('.flash-control, .zoom-controls').show();
}

async function toggleFlash() {
    if (!torchSupported || !cameraStream) {
        Swal.fire({
            icon: 'info',
            title: 'Linterna no disponible',
            text: 'Tu dispositivo o navegador no permite encender la linterna desde la web.',
            toast: true, position: 'top-end', showConfirmButton: false, timer: 2500
        });
        return;
    }
    flashOn = !flashOn;
    const flashBtn = $('#flash-toggle');
    try {
        const track = cameraStream.getVideoTracks()[0];
        await track.applyConstraints({ advanced: [{ torch: flashOn }] });
        if (flashOn) flashBtn.addClass('active');
        else flashBtn.removeClass('active');
    } catch (e) {
        flashOn = false;
        flashBtn.removeClass('active');
        Swal.fire({
            icon: 'error',
            title: 'No se pudo activar la linterna',
            text: 'El dispositivo rechazó la solicitud.',
            toast: true, position: 'top-end', showConfirmButton: false, timer: 2500
        });
    }
}

function zoomIn() {
    if (zoomLevel < ZOOM_MAX) {
        zoomLevel = Math.min(ZOOM_MAX, zoomLevel + 0.5);
        applyZoom();
    }
}
function zoomOut() {
    if (zoomLevel > ZOOM_MIN) {
        zoomLevel = Math.max(ZOOM_MIN, zoomLevel - 0.5);
        applyZoom();
    }
}

function addTouchZoomEvents() {
    const v = document.querySelector('.camera-view');
    if (!v) return;
    v.addEventListener('touchstart', handleTouchStart, { passive: false });
    v.addEventListener('touchmove', handleTouchMove, { passive: false });
    v.addEventListener('touchend', handleTouchEnd, { passive: false });
}

function removeTouchZoomEvents() {
    const v = document.querySelector('.camera-view');
    if (!v) return;
    v.removeEventListener('touchstart', handleTouchStart);
    v.removeEventListener('touchmove', handleTouchMove);
    v.removeEventListener('touchend', handleTouchEnd);
}

function handleTouchStart(e) {
    if (e.touches.length === 2) {
        e.preventDefault();
        initialPinchDistance = getPinchDistance(e.touches[0], e.touches[1]);
        lastZoomLevel = zoomLevel;
    } else if (e.touches.length === 1) {
        if ($('#fotoPreviewControls').css('display') === 'flex') return;
        const now = Date.now();
        if (now - lastTapTs < 300) {
            zoomLevel = (zoomLevel > 1) ? 1 : 2;
            applyZoom();
            lastTapTs = 0;
        } else {
            lastTapTs = now;
        }
    }
}

function handleTouchMove(e) {
    if (e.touches.length === 2) {
        e.preventDefault();
        const d = getPinchDistance(e.touches[0], e.touches[1]);
        const r = d / initialPinchDistance;
        zoomLevel = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, lastZoomLevel * r));
        applyZoom();
    }
}

function handleTouchEnd(e) { if (e.touches.length < 2) initialPinchDistance = 0; }

function getPinchDistance(t1, t2) {
    const dx = t1.clientX - t2.clientX;
    const dy = t1.clientY - t2.clientY;
    return Math.sqrt(dx * dx + dy * dy);
}

// =========================================================================
// VISTA PREVIA DE FOTOS (galería)
// =========================================================================

async function openPhotoPreview(previewId, startIndex = 0) {
    const idArray = [...(selectedFiles[previewId] || [])];
    if (idArray.length === 0) return;
    currentPhotoPreview = { previewId, photoIds: idArray, currentIndex: startIndex, totalPhotos: idArray.length };

    const loaded = await Promise.all(idArray.map(async (id) => {
        try { return { id, src: await getImageFromDB(id) }; } catch { return { id, src: null }; }
    }));
    const valid = loaded.filter(item => item.src);
    if (valid.length === 0) return;

    const targetId = idArray[startIndex];
    const safeStart = Math.max(0, valid.findIndex(item => item.id === targetId));

    window.PibrisaUI.openPhotoViewer(
        valid.map(item => item.src),
        safeStart,
        'Vista Previa de Fotos',
        {
            icon: 'fas fa-images',
            normalize: false,
            useNativeOverlay: true,
            extraButtons: [
                {
                    id: 'annotate',
                    icon: 'fas fa-pen-nib',
                    title: 'Marcar hallazgo en foto',
                    onClick: ({ index, close }) => {
                        const item = valid[index];
                        if (!item) return;
                        close();
                        abrirAnotadorFoto(item.src, async (nuevaBase64) => {
                            try {
                                await updateImageInDB(item.id, nuevaBase64);
                                await renderFotosPreview(previewId, {
                                    preloaded: { [String(item.id)]: nuevaBase64 },
                                    updatedIds: [item.id]
                                });
                                try { await saveSession(); } catch {}
                                Swal.fire({ icon: 'success', title: 'Foto marcada guardada', toast: true, position: 'top-end', showConfirmButton: false, timer: 1800 });
                            } catch (err) {
                                console.error('Error guardando foto marcada:', err);
                                Swal.fire('Error', 'No se pudo guardar la foto marcada.', 'error');
                            }
                            openPhotoPreview(previewId, index);
                        }, () => {
                            openPhotoPreview(previewId, index);
                        });
                    }
                },
                {
                    id: 'download',
                    icon: 'fas fa-download',
                    title: 'Descargar foto',
                    onClick: ({ index, url, button }) => {
                        const item = valid[index];
                        const link = document.createElement('a');
                        link.href = url;
                        link.download = `foto_${item ? item.id : index + 1}.jpg`;
                        document.body.appendChild(link);
                        link.click();
                        document.body.removeChild(link);
                        if (button) {
                            const ico = button.querySelector('i');
                            if (ico) {
                                ico.className = 'fas fa-check';
                                setTimeout(() => { ico.className = 'fas fa-download'; }, 1400);
                            }
                        }
                    }
                },
                {
                    id: 'delete',
                    icon: 'fas fa-trash-alt',
                    title: 'Eliminar foto',
                    danger: true,
                    onClick: async ({ index, close }) => {
                        const item = valid[index];
                        if (!item) return;
                        close();
                        const result = await Swal.fire({
                            title: '¿Eliminar esta foto?',
                            text: 'Esta acción no se puede deshacer.',
                            icon: 'warning',
                            showCancelButton: true,
                            confirmButtonColor: '#ef5350',
                            cancelButtonColor: '#6c757d',
                            confirmButtonText: 'Sí, eliminar',
                            cancelButtonText: 'Cancelar'
                        });
                        if (!result.isConfirmed) {
                            openPhotoPreview(previewId, index);
                            return;
                        }
                        try {
                            await deleteImageFromDB(item.id);
                            if (selectedFiles[previewId]) {
                                selectedFiles[previewId] = selectedFiles[previewId].filter(id => id !== item.id);
                            }
                            await renderFotosPreview(previewId);
                            try { await saveSession(); } catch {}
                            const remaining = (selectedFiles[previewId] || []).length;
                            if (remaining > 0) {
                                openPhotoPreview(previewId, Math.min(index, remaining - 1));
                            } else {
                                Swal.fire({ icon: 'success', title: 'Foto eliminada', toast: true, position: 'top-end', showConfirmButton: false, timer: 2000 });
                            }
                        } catch (error) {
                            Swal.fire('Error', 'No se pudo eliminar la foto.', 'error');
                        }
                    }
                }
            ]
        }
    );
}

async function loadPhotoForPreview() {
    if (!currentPhotoPreview) return;
    const { photoIds, currentIndex } = currentPhotoPreview;
    const currentId = photoIds[currentIndex];
    if (!currentId) return;
    $('#photo-loading').show();
    $('#preview-photo').hide();
    try {
        const base64String = await getImageFromDB(currentId);
        if (base64String) {
            const img = document.getElementById('preview-photo');
            img.src = base64String;
            setTimeout(() => {
                $('#photo-loading').hide();
                $('#preview-photo').show().addClass('photo-enter-animation');
                setTimeout(() => { $('#preview-photo').removeClass('photo-enter-animation'); }, 300);
            }, 300);
            updateNavigationButtons();
            updateActiveThumbnail();
        }
    } catch (error) { $('#photo-loading').html('<span>Error cargando la foto</span>'); }
}

async function generatePhotoThumbnails() {
    if (!currentPhotoPreview) return;
    const { photoIds } = currentPhotoPreview;
    const $thumbnailsContainer = $('#photo-thumbnails');
    $thumbnailsContainer.empty();
    for (let i = 0; i < photoIds.length; i++) {
        try {
            const base64String = await getImageFromDB(photoIds[i]);
            if (base64String) {
                const thumbnail = document.createElement('div');
                thumbnail.className = 'photo-thumbnail';
                if (i === currentPhotoPreview.currentIndex) thumbnail.classList.add('active');
                thumbnail.setAttribute('data-index', i);
                thumbnail.onclick = function() {
                    const index = parseInt(this.getAttribute('data-index'));
                    if (index !== currentPhotoPreview.currentIndex) { currentPhotoPreview.currentIndex = index; updatePhotoCounter(); loadPhotoForPreview(); }
                };
                thumbnail.innerHTML = `<img src="${base64String}" alt="Miniatura ${i + 1}" loading="lazy" decoding="async"><div class="photo-thumbnail-index">${i + 1}</div>`;
                $thumbnailsContainer.append(thumbnail);
            }
        } catch (error) { console.error(`Error cargando miniatura ${i}:`, error); }
    }
}

function updateActiveThumbnail() {
    if (!currentPhotoPreview) return;
    const { currentIndex } = currentPhotoPreview;
    $('.photo-thumbnail').removeClass('active');
    $(`.photo-thumbnail[data-index="${currentIndex}"]`).addClass('active');
    const activeThumbnail = $(`.photo-thumbnail[data-index="${currentIndex}"]`)[0];
    if (activeThumbnail) activeThumbnail.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
}

function updatePhotoCounter() { if (!currentPhotoPreview) return; const { currentIndex, totalPhotos } = currentPhotoPreview; $('#photo-counter').text(`${currentIndex + 1} de ${totalPhotos}`); }
function updateNavigationButtons() {
    if (!currentPhotoPreview) return;
    const { currentIndex, totalPhotos } = currentPhotoPreview;
    if (currentIndex === 0) $('#prev-photo').addClass('disabled'); else $('#prev-photo').removeClass('disabled');
    if (currentIndex === totalPhotos - 1) $('#next-photo').addClass('disabled'); else $('#next-photo').removeClass('disabled');
}

function setupPhotoPreviewEvents() {
    $('#prev-photo').off('click').on('click', function() {
        if (!currentPhotoPreview || $(this).hasClass('disabled')) return;
        currentPhotoPreview.currentIndex--; updatePhotoCounter(); loadPhotoForPreview();
    });
    $('#next-photo').off('click').on('click', function() {
        if (!currentPhotoPreview || $(this).hasClass('disabled')) return;
        currentPhotoPreview.currentIndex++; updatePhotoCounter(); loadPhotoForPreview();
    });
    $('#download-photo').off('click').on('click', async function() {
        if (!currentPhotoPreview) return;
        const { photoIds, currentIndex } = currentPhotoPreview;
        const currentId = photoIds[currentIndex];
        if (!currentId) return;
        try {
            const base64String = await getImageFromDB(currentId);
            if (base64String) {
                const link = document.createElement('a');
                link.href = base64String;
                link.download = `foto_${currentId}.jpg`;
                document.body.appendChild(link);
                link.click();
                document.body.removeChild(link);
                Swal.fire({ icon: 'success', title: 'Foto descargada', toast: true, position: 'top-end', showConfirmButton: false, timer: 2000 });
            }
        } catch (error) { Swal.fire('Error', 'No se pudo descargar la foto.', 'error'); }
    });
    $('#delete-photo').off('click').on('click', async function() {
        if (!currentPhotoPreview) return;
        const { previewId, photoIds, currentIndex } = currentPhotoPreview;
        const currentId = photoIds[currentIndex];
        if (!currentId) return;
        Swal.fire({
            title: '¿Eliminar esta foto?', text: "Esta acción no se puede deshacer.",
            icon: 'warning', showCancelButton: true, confirmButtonColor: '#ef5350', cancelButtonColor: '#6c757d',
            confirmButtonText: 'Sí, eliminar', cancelButtonText: 'Cancelar'
        }).then(async (result) => {
            if (result.isConfirmed) {
                try {
                    await deleteImageFromDB(currentId);
                    if (selectedFiles[previewId]) selectedFiles[previewId] = selectedFiles[previewId].filter(id => id !== currentId);
                    currentPhotoPreview.photoIds = selectedFiles[previewId] || [];
                    currentPhotoPreview.totalPhotos = currentPhotoPreview.photoIds.length;
                    if (currentPhotoPreview.totalPhotos === 0) {
                        const m = bootstrap.Modal.getInstance(document.getElementById('photoPreviewModal'));
                        if (m) m.hide();
                    } else {
                        if (currentPhotoPreview.currentIndex >= currentPhotoPreview.totalPhotos) currentPhotoPreview.currentIndex = currentPhotoPreview.totalPhotos - 1;
                        updatePhotoCounter(); loadPhotoForPreview(); generatePhotoThumbnails();
                    }
                    await renderFotosPreview(previewId);
                    await saveSession();
                    Swal.fire({ icon: 'success', title: 'Foto eliminada', toast: true, position: 'top-end', showConfirmButton: false, timer: 2000 });
                } catch (error) { Swal.fire('Error', 'No se pudo eliminar la foto.', 'error'); }
            }
        });
    });
    $('#photoPreviewModal').off('shown.bs.modal').on('shown.bs.modal', function() {
        $(document).on('keydown.photoPreview', function(e) {
            if (!currentPhotoPreview) return;
            switch(e.key) {
                case 'ArrowLeft': if (currentPhotoPreview.currentIndex > 0) { e.preventDefault(); currentPhotoPreview.currentIndex--; updatePhotoCounter(); loadPhotoForPreview(); } break;
                case 'ArrowRight': if (currentPhotoPreview.currentIndex < currentPhotoPreview.totalPhotos - 1) { e.preventDefault(); currentPhotoPreview.currentIndex++; updatePhotoCounter(); loadPhotoForPreview(); } break;
                case 'Escape': const m = bootstrap.Modal.getInstance(document.getElementById('photoPreviewModal')); if (m) m.hide(); break;
            }
        });
    });
    $('#photoPreviewModal').off('hidden.bs.modal').on('hidden.bs.modal', function() {
        $(document).off('keydown.photoPreview');
        currentPhotoPreview = null;
        $('body').removeClass('camera-active');
        updateFloatingButtonVisibility();
        restaurarScrollSiSinModales();
    });
}

// =========================================================================
// EVENTOS INICIALES
// =========================================================================

document.addEventListener('DOMContentLoaded', async function() {
    try {
        loadLogoCache();
        cargarConfiguracion();
        await initDB();
        $form = $('#form-supervision');
        $progressBar = $('#progress-bar');
        $selectSupervisor = $('#select-supervisor');
        $selectProyecto = $('#select-proyecto');
        $selectUbicacion = $('#select-ubicacion');
        $selectSubUbicacion = $('#select-sub-ubicacion');
        $fechaInput = $('#fecha-supervision');
        $btnPag1Siguiente = $('#btn-pag1-siguiente');
        if (window.SUPERVISION_AUTH) {
            const sesionLocal = window.SUPERVISION_AUTH.getSession();
            const estaOffline = (typeof navigator !== 'undefined' && navigator.onLine === false);
            if (sesionLocal) {
                if (!estaOffline && typeof window.SUPERVISION_AUTH.ensureFirebaseSession === 'function') {
                    window.SUPERVISION_AUTH.ensureFirebaseSession().then(async (fbSes) => {
                        if (!fbSes && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
                            const nuevaSesion = await window.SUPERVISION_AUTH.abrirModalLogin({ allowCancel: true });
                            if (!nuevaSesion) {
                                window.location.href = 'index.html';
                                return;
                            }
                            aplicarSupervisorDesdeSesion();
                        } else if (fbSes && (fbSes.supervisor !== sesionLocal.supervisor || fbSes.role !== sesionLocal.role)) {
                            aplicarSupervisorDesdeSesion();
                        }
                    }).catch(() => {});
                }
            } else if (!estaOffline) {
                if (typeof window.SUPERVISION_AUTH.ensureFirebaseSession === 'function') {
                    await window.SUPERVISION_AUTH.ensureFirebaseSession();
                }
                if (!window.SUPERVISION_AUTH.getSession()) {
                    const nuevaSesion = await window.SUPERVISION_AUTH.abrirModalLogin({ allowCancel: true });
                    if (!nuevaSesion) {
                        window.location.href = 'index.html';
                        return;
                    }
                }
            }
        }
        inicializarProyectosUbicaciones();
        poblarSelectSupervisoresReporte();
        aplicarFechaBloqueadaHoy();
        paginasDisponibles = [...PAGES_CONFIG];
        await generateAllPages();
        await checkForSavedSession();
        aplicarPrefillProgramacionDesdeURL();
        aplicarSupervisorDesdeSesion();
        aplicarFechaBloqueadaHoy();
        if ((typeof navigator === 'undefined' || navigator.onLine !== false) && window.SUPERVISION_AUTH && typeof window.SUPERVISION_AUTH.cargarSupervisoresActivosAPI === 'function') {
            window.SUPERVISION_AUTH.cargarSupervisoresActivosAPI(false).then(activos => {
                poblarSelectSupervisoresReporte(activos);
            }).catch(() => {});
        }
        sincronizarPoliticaGpsSilenciosa(typeof navigator === 'undefined' || navigator.onLine !== false).catch(() => {});
        // Al recuperar internet mientras el reporte está abierto, reactivar sesión de Firebase silenciosamente para sincronizar sin recargar
        window.addEventListener('online', () => {
            if (window.SUPERVISION_AUTH && typeof window.SUPERVISION_AUTH.ensureFirebaseSession === 'function') {
                window.SUPERVISION_AUTH.ensureFirebaseSession().catch(() => {});
            }
            sincronizarPoliticaGpsSilenciosa(false).catch(() => {});
        });
        inicializarAnotadorFoto();
        actualizarScoreEnVivo();
        await actualizarContadorPendientes();
        if (sessionStorage.getItem('openSyncModal') === 'true') {
            sessionStorage.removeItem('openSyncModal');
            setTimeout(() => { renderizarModalPendientes(); $('#modalSync').modal('show'); }, 800);
        }
    } catch (error) { console.error("Error en inicialización:", error); }

    aplicarFechaBloqueadaHoy();
    validarPagina1();

    $('#btn-pag1-siguiente').on('click', async function() {
        if (!validarPagina('pagina-1')) { Swal.fire('Campos Incompletos', 'Debe seleccionar Fecha, Supervisor, Proyecto y Ubicación.', 'warning'); return; }
        const proyecto = $selectProyecto.val();
        const ubicacion = $selectUbicacion.val();
        const subUbicacion = $selectSubUbicacion.val() || null;
        const huboCambios = window.lastProyectoSeleccionado !== proyecto || window.lastUbicacionSeleccionada !== ubicacion || window.lastSubUbicacionSeleccionada !== subUbicacion;
        window.lastProyectoSeleccionado = proyecto;
        window.lastUbicacionSeleccionada = ubicacion;
        window.lastSubUbicacionSeleccionada = subUbicacion;
        filtrarPaginasDisponibles(proyecto, ubicacion, subUbicacion);
        const $btnPag1 = $(this);
        const origHtmlPag1 = $btnPag1.html();
        $btnPag1.prop('disabled', true).html('<i class="fas fa-spinner fa-spin me-2"></i> Verificando...');
        let posIni = null;
        try {
            posIni = await asegurarGpsObligatorio('inicio');
        } finally {
            $btnPag1.prop('disabled', false).html(origHtmlPag1);
        }
        if (posIni === false) return;
        if (posIni && typeof posIni === 'object') {
            if (!gpsInicioSesion) gpsInicioSesion = posIni;
            gpsFinSesion = posIni;
        }

        // Si la política global de geocerca obligatoria está activada Y el sitio tiene geocerca configurada,
        // exigir iniciar dentro del radio (si la lectura en caché aparecía fuera, reintentar una lectura fresca).
        const geocercaInicio = obtenerGeocercaDestinoActual();
        if (geocercaInicio && geocercaObligatoriaPolitica && window.SUPERVISION_CATALOGOS && typeof window.SUPERVISION_CATALOGOS.evaluarPuntoEnGeocerca === 'function') {
            let evalIni = (posIni && Number.isFinite(Number(posIni.lat)) && Number.isFinite(Number(posIni.lng)))
                ? window.SUPERVISION_CATALOGOS.evaluarPuntoEnGeocerca(posIni.lat, posIni.lng, geocercaInicio)
                : null;
            if (!evalIni || !evalIni.dentro) {
                const posFrescaIni = await obtenerPosicionGpsSilenciosaRapida(true, 4000);
                if (posFrescaIni && Number.isFinite(Number(posFrescaIni.lat)) && Number.isFinite(Number(posFrescaIni.lng))) {
                    posIni = posFrescaIni;
                    gpsInicioSesion = posFrescaIni;
                    gpsFinSesion = posFrescaIni;
                    evalIni = window.SUPERVISION_CATALOGOS.evaluarPuntoEnGeocerca(posFrescaIni.lat, posFrescaIni.lng, geocercaInicio);
                }
            }
            if (!evalIni || !evalIni.dentro) {
                await mostrarAlertaFueraGeocerca('inicio', geocercaInicio, evalIni, null);
                return;
            }
        }

        registrarInicioSupervisionSiFalta();
        if (huboCambios || !window.paginasYaGeneradas) {
            const $btn = $(this);
            const originalText = $btn.html();
            $btn.prop('disabled', true).html('<i class="fas fa-spinner fa-spin me-2"></i> Reconstruyendo...');
            const progressData = saveCurrentProgress();
            window.isReconstruyendoPaginas = true;
            try {
                await generateAllPages(progressData);
                window.paginasYaGeneradas = true;
                await new Promise(resolve => setTimeout(resolve, 300));
                const pageOrder = getPageOrder();
                const nextPageIndex = pageOrder.indexOf('pagina-1') + 1;
                if (nextPageIndex < pageOrder.length) navegarPagina(pageOrder[nextPageIndex]);
                saveSession();
            } catch (error) { Swal.fire('Error', 'Hubo un problema al reconstruir las páginas.', 'error'); }
            finally { $btn.prop('disabled', false).html(originalText); window.isReconstruyendoPaginas = false; }
        } else {
            const pageOrder = getPageOrder();
            const nextPageIndex = pageOrder.indexOf('pagina-1') + 1;
            if (nextPageIndex < pageOrder.length) navegarPagina(pageOrder[nextPageIndex]);
            saveSession();
        }
    });

    $form.on('click', '.btn-navegacion:not(#btn-pag1-siguiente)', async function() {
        if (window.isReconstruyendoPaginas) return;
        const $btn = $(this);
        if ($btn.prop('disabled')) return;
        const paginaActualId = $btn.data('pagina-actual');
        const direccion = $btn.data('direccion');
        const pageOrder = getPageOrder();
        const currentIndex = pageOrder.indexOf(paginaActualId);
        if (currentIndex === -1) return;
        if (direccion === 'siguiente') {
            if (!validarPagina(paginaActualId)) return;
            $btn.prop('disabled', true);
            let posPaso = null;
            try {
                posPaso = await asegurarGpsObligatorio('avance');
            } finally {
                $btn.prop('disabled', false);
            }
            if (posPaso === false) return;
            if (posPaso && typeof posPaso === 'object') {
                if (!gpsInicioSesion) gpsInicioSesion = posPaso;
                gpsFinSesion = posPaso;
            }
            const nextPageId = pageOrder[currentIndex + 1];
            if (nextPageId) navegarPagina(nextPageId);
        } else if (direccion === 'retroceder') {
            const prevPageId = pageOrder[currentIndex - 1];
            if (prevPageId) navegarPagina(prevPageId);
        }
    });

    $selectSupervisor.on('change', validarPagina1);
    $fechaInput.on('change', validarPagina1);
    const intentarCapturarGpsInicioDestino = () => {
        const hayProy = Boolean(String($selectProyecto.val() || '').trim());
        const geoActiva = obtenerGeocercaDestinoActual();
        if (!hayProy || !geoActiva) return;
        iniciarMonitorGpsSilencioso(Boolean(geoActiva));
        if (gpsInicioSesion) return;
        if (gpsEstadoVivo === 'ok' && gpsUltimaPosicionValida && (Date.now() - gpsUltimaLecturaMs) <= 30000) {
            gpsInicioSesion = gpsUltimaPosicionValida;
        } else {
            obtenerPosicionGpsSilenciosaRapida(false, 4500).then((pos) => {
                if (pos && !gpsInicioSesion) {
                    gpsInicioSesion = pos;
                }
            }).catch(() => {});
        }
    };

    $selectProyecto.on('change', function() {
        actualizarUbicaciones();
        actualizarSubUbicaciones();
        validarPagina1();
        intentarCapturarGpsInicioDestino();
    });
    $selectUbicacion.on('change', function() {
        actualizarSubUbicaciones();
        validarPagina1();
        intentarCapturarGpsInicioDestino();
    });
    $selectSubUbicacion.on('change', function() {
        validarPagina1();
        intentarCapturarGpsInicioDestino();
    });

    $form.on('change', '.toggle-area', function() {
        const targetSelector = $(this).data('target');
        const $targetArea = $(targetSelector);
        if (this.value === 'si') $targetArea.slideDown(400, updateFloatingButtonVisibility);
        else $targetArea.slideUp(400, updateFloatingButtonVisibility);
        actualizarScoreEnVivo();
    });

    $form.on('change', '.btn-check', function() {
        registrarInicioSupervisionSiFalta();
        const name = $(this).attr('name');
        const val = $(this).val();
        const $commentContainer = $(`#comentario-${name}`);
        if ($commentContainer.length) { if (val === 'NC') $commentContainer.slideDown(); else $commentContainer.slideUp(); }
        actualizarEstadoFotoPregunta(name, val);
        saveSession();
        actualizarScoreEnVivo();
    });

    $('#btn-camara-flotante').on('click', function(e) {
        e.preventDefault(); e.stopPropagation();
        if (appConfig.modoSinFotos || appConfig.fotosPorPregunta) return;
        const $visibleAreas = $('.pagina.active').find('.area-supervision').filter(':visible');
        if ($visibleAreas.length > 0) {
            let previewId = null;
            $visibleAreas.each(function() {
                const $p = $(this).find('.seccion-fotos .image-preview');
                if ($p.length > 0) {
                    previewId = $p.attr('id');
                    return false;
                }
            });
            if (previewId) openCamera(previewId);
        }
    });

    $('#capture-btn').on('click', capturePhoto);
    $('#flash-toggle').on('click', toggleFlash);
    $('#zoom-in').on('click', zoomIn);
    $('#zoom-out').on('click', zoomOut);
    $('#btn-reintentar-foto').on('click', reintentarFotoCapturada);
    $('#btn-anotar-foto').on('click', function() {
        if (!fotoPendientePreview || !fotoPendientePreview.base64) return;
        abrirAnotadorFoto(fotoPendientePreview.base64, (nuevaBase64) => {
            fotoPendientePreview.base64 = nuevaBase64;
            const imgPreview = document.getElementById('foto-capturada-preview');
            if (imgPreview) imgPreview.src = nuevaBase64;
        });
    });
    $('#btn-aceptar-foto').on('click', aceptarFotoCapturada);

    $(document).on('click', '#btn-enviar-supervision', async function(e) {
        e.preventDefault();
        if (enviandoSupervision) return;
        await generatePDF();
    });

    $form.on('change input', '.auto-save', () => saveSession());
    $form.on('change', '.btn-check', () => saveSession());
    $form.on('input', '.auto-save-comment', () => saveSession());

    $('#btn-sync-manager').on('click', function() { renderizarModalPendientes(); $('#modalSync').modal('show'); });
    $('#btn-config-manager').on('click', function() {
        $('#toggle-modo-sin-fotos').prop('checked', appConfig.modoSinFotos);
        $('#toggle-estampar-fecha-foto').prop('checked', Boolean(appConfig.estamparFechaFoto));
        $('#modalConfig').modal('show');
    });
    $('#toggle-modo-sin-fotos').on('change', function() { toggleModoSinFotos($(this).is(':checked')); });
    $('#toggle-estampar-fecha-foto').on('change', function() { toggleEstamparFechaFoto($(this).is(':checked')); });

    $(document).on('change', '#check-all-pendientes', function() { $('.check-pendiente').prop('checked', $(this).is(':checked')); actualizarBotonesSeleccion(); });
    $(document).on('change', '#check-all-sincronizados', function() { $('.check-sincronizado').prop('checked', $(this).is(':checked')); actualizarBotonesSeleccion(); });
    $(document).on('change', '.check-pendiente, .check-sincronizado', actualizarBotonesSeleccion);

    $('#btn-sincronizar-seleccionados').on('click', async function() {
        const ids = [];
        $('.check-pendiente:checked').each(function() { ids.push(parseInt($(this).val())); });
        if (ids.length === 0) return;
        const todos = await obtenerPendientes();
        const listaEnviar = todos.filter(r => ids.includes(r.id));
        await procesarColaDeEnvio(listaEnviar);
    });
    $('#btn-delete-pendientes-sel').on('click', () => eliminarRegistrosSeleccionados('check-pendiente'));
    $('#btn-delete-sincronizados-sel').on('click', () => eliminarRegistrosSeleccionados('check-sincronizado'));

    $(document).on('click', '.btn-delete-registro', function() {
        const id = parseInt($(this).data('id'));
        Swal.fire({
            title: '¿Eliminar registro?', text: "Esta acción borrará el reporte de este dispositivo permanentemente.",
            icon: 'warning', showCancelButton: true, confirmButtonColor: '#d33', cancelButtonColor: '#3085d6',
            confirmButtonText: 'Sí, eliminar', cancelButtonText: 'Cancelar'
        }).then(async (result) => {
            if (result.isConfirmed) {
                await borrarPendiente(id);
                if (editingPendingId && editingPendingId === id) {
                    editingPendingId = null;
                    editingPendingLabel = '';
                    actualizarBannerEdicionPendiente();
                    try { await saveSession(); } catch (e) {}
                }
                if ($('#modalSync').hasClass('show')) await renderizarModalPendientes();
                Swal.fire('Eliminado', 'El registro ha sido eliminado.', 'success');
            }
        });
    });

    $(document).on('click', '.btn-editar-pendiente', async function(e) {
        e.stopPropagation();
        const id = parseInt($(this).data('id'));
        if (!db || !Number.isFinite(id)) return;
        const btn = $(this);
        const origHtml = btn.html();
        btn.prop('disabled', true).html('<i class="fas fa-spinner fa-spin"></i>');
        try {
            const todos = await obtenerPendientes();
            const reporte = todos.find(r => r.id === id);
            if (!reporte) {
                Swal.fire('No encontrado', 'Este reporte ya no está disponible.', 'info');
                await renderizarModalPendientes();
                return;
            }
            if (reporte.estado !== 'pendiente') {
                Swal.fire('Ya sincronizado', 'Un reporte sincronizado ya no puede modificarse.', 'info');
                await renderizarModalPendientes();
                return;
            }
            if (!reporte.formSnapshot) {
                Swal.fire('No editable', 'Este reporte fue guardado antes de habilitar la edición de pendientes.', 'info');
                return;
            }

            let borradorActual = null;
            try { borradorActual = await getDataFromStoreSession(SESSION_KEY_DB); } catch (err) {}
            const hayBorradorEnCurso = tieneProgresoRealEnSesion(borradorActual) || Boolean(String($('#select-proyecto').val() || '').trim());
            if (hayBorradorEnCurso && editingPendingId !== id) {
                const conf = await Swal.fire({
                    title: '¿Cargar reporte para modificar?',
                    text: 'Tienes un reporte en progreso en el formulario. Si continúas, se reemplazará por el reporte pendiente seleccionado.',
                    icon: 'question',
                    showCancelButton: true,
                    confirmButtonText: 'Sí, cargar pendiente',
                    cancelButtonText: 'Cancelar',
                    confirmButtonColor: '#2563eb'
                });
                if (!conf.isConfirmed) return;
            }

            await restaurarSnapshotPendienteEnFormulario(reporte);
        } catch (err) {
            console.error('Error al cargar pendiente para edición:', err);
            Swal.fire('Error', 'No se pudo cargar el reporte para modificar.', 'error');
        } finally {
            btn.prop('disabled', false).html(origHtml);
        }
    });

    $('#btn-cancelar-edicion-pendiente').on('click', async function() {
        if (!editingPendingId) return;
        const conf = await Swal.fire({
            title: '¿Cancelar modificación?',
            text: 'Se limpiará el formulario actual y el reporte pendiente permanecerá sin cambios.',
            icon: 'question',
            showCancelButton: true,
            confirmButtonText: 'Sí, cancelar edición',
            cancelButtonText: 'Seguir editando',
            confirmButtonColor: '#475569'
        });
        if (conf.isConfirmed) {
            await limpiarFormularioVisualYDatos();
        }
    });

    $(document).on('click', '.list-group-item', function(e) {
        if ($(e.target).is('input[type="checkbox"]') || $(e.target).closest('button').length > 0 || $(e.target).closest('.badge').length > 0) return;
        const $checkbox = $(this).find('input[type="checkbox"]');
        if ($checkbox.length > 0) { $checkbox.prop('checked', !$checkbox.prop('checked')); $checkbox.trigger('change'); }
    });
});

// =========================================================
// GUARDADO AUTOMÁTICO AL PERDER FOCO / CERRAR / CAMBIAR DE APP
// =========================================================
document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
        try { saveSession(); } catch (e) {}
    }
});

window.addEventListener('pagehide', () => {
    try { saveSession(); } catch (e) {}
});

// =========================================================================
// SESIÓN (IndexedDB)
// =========================================================================

function tieneProgresoRealEnSesion(data) {
    if (!data || typeof data !== 'object') return false;
    if (String(data.proyecto || '').trim()) return true;
    if (data.paginaActual && data.paginaActual !== 'pagina-1') return true;
    if (String(data.comentarios || '').trim()) return true;
    if (data.toggles && Object.values(data.toggles).some(v => String(v || '').trim().toLowerCase() === 'si')) return true;
    if (data.radios && Object.values(data.radios).some(v => v !== null && v !== undefined && String(v).trim() !== '')) return true;
    if (data.comentariosPreguntas && Object.values(data.comentariosPreguntas).some(v => String(v || '').trim() !== '')) return true;
    if (data.multipleData && Object.values(data.multipleData).some(arr => Array.isArray(arr) && arr.length > 0)) return true;
    if (data.dirtyForms && Object.values(data.dirtyForms).some(f => {
        if (!f || typeof f !== 'object') return false;
        if (String(f.numero || '').trim()) return true;
        if (Array.isArray(f.respuestas) && f.respuestas.some(Boolean)) return true;
        if (Array.isArray(f.observaciones) && f.observaciones.some(v => String(v || '').trim() !== '')) return true;
        return false;
    })) return true;
    if (data.fotos && Object.values(data.fotos).some(arr => Array.isArray(arr) && arr.length > 0)) return true;
    return false;
}

async function saveSession() {
    if (!db) return;
    paginasDisponibles.forEach(pageConfig => {
        if (pageConfig.areaKey) {
            const preguntas = QUESTIONS_CONFIG[pageConfig.areaKey] || [];
            for (let i = 0; i < preguntas.length; i++) {
                const pid = getPreviewIdPregunta(pageConfig.areaKey, i);
                if (!selectedFiles[pid]) selectedFiles[pid] = [];
            }
        }
    });
    const sessionData = {
        paginaActual: $('.pagina.active').attr('id') || 'pagina-1',
        supervisor: $('#select-supervisor').val(),
        fecha: obtenerFechaHoyISO(),
        proyecto: $('#select-proyecto').val(),
        ubicacion: $('#select-ubicacion').val() || '',
        subUbicacion: $('#select-sub-ubicacion').val() || '',
        reporteId: obtenerOCrearReporteIdSesion(),
        editingPendingId: editingPendingId || null,
        editingPendingLabel: editingPendingLabel || '',
        programacionId: programacionIdActual || '',
        inicioSupervisionMs: inicioSupervisionMs || null,
        horaInicioSupervision: horaInicioSupervision || '',
        gpsInicioSesion: gpsInicioSesion || null,
        gpsFinSesion: gpsFinSesion || null,
        toggles: {}, radios: {}, comentariosPreguntas: {},
        fotos: selectedFiles,
        multipleData: multipleData,
        dirtyForms: {},
        comentarios: $('#comentarios-finales').val(),
        paginasDisponibles: paginasDisponibles.map(p => p.id),
        paginasMultiplesActivas: paginasDisponibles.filter(p => p.tipo === 'multiple' && esPaginaMultipleActiva(p)).map(p => p.areaKey),
        timestamp: Date.now()
    };
    $('.toggle-area').each(function() {
        const name = $(this).attr('name');
        const value = $(this).is(':checked') ? $(this).val() : null;
        if (name && value) sessionData.toggles[name] = value;
    });
    $('.auto-save.btn-group').each(function() {
        const name = $(this).find('.btn-check').first().attr('name');
        if (name) {
            const value = $(`[name="${name}"]:checked`).val();
            sessionData.radios[name] = value || null;
            const commentVal = $(`#obs-${name}`).val();
            if (commentVal) sessionData.comentariosPreguntas[name] = commentVal;
        }
    });
    paginasDisponibles.forEach(pageConfig => {
        if (pageConfig.tipo === 'multiple' && esPaginaMultipleActiva(pageConfig)) {
            const { areaKey } = pageConfig;
            const $numEl = $(`#${areaKey}-num-reutilizable`);
            const $editEl = $(`#${areaKey}-edit-index`);
            if (!$numEl.length) return;
            const nombreInput = $numEl.val();
            const editIndex = $editEl.length ? $editEl.val() : '-1';
            if (nombreInput || (editIndex && editIndex !== '-1')) {
                const preguntasConfig = QUESTIONS_CONFIG[areaKey] || [];
                const respuestas = preguntasConfig.map((q, i) => $(`[name="${getQuestionName(areaKey, i)}"]:checked`).val() || null);
                const observaciones = preguntasConfig.map((q, i) => $(`#obs-${getQuestionName(areaKey, i)}`).val() || "");
                sessionData.dirtyForms[areaKey] = { numero: nombreInput, editIndex, respuestas, observaciones };
            }
        }
    });
    // No guardar borradores vacíos (evita falsos avisos de "Trabajo Pendiente" si el usuario solo abrió y cerró la página)
    if (!tieneProgresoRealEnSesion(sessionData)) {
        try { await deleteDataFromStoreSession(SESSION_KEY_DB); } catch (e) {}
        return;
    }
    try { await saveDataToStoreSession(SESSION_KEY_DB, sessionData); }
    catch (e) { console.error('Error guardando sesión en IndexedDB:', e); }
}

async function loadSession() {
    try {
        const data = await getDataFromStoreSession(SESSION_KEY_DB);
        if (!data) return;
        $('#select-supervisor').val(data.supervisor || '');
        aplicarFechaBloqueadaHoy();
        $('#select-proyecto').val(data.proyecto);
        actualizarUbicaciones();
        $('#select-ubicacion').val(data.ubicacion);
        actualizarSubUbicaciones();
        $('#select-sub-ubicacion').val(data.subUbicacion || '');
        aplicarSupervisorDesdeSesion();
        validarPagina1();
        if (data.reporteId) reporteIdSesion = data.reporteId;
        else reporteIdSesion = generarReporteId();
        editingPendingId = data.editingPendingId || null;
        editingPendingLabel = data.editingPendingLabel || '';
        if (data.programacionId) programacionIdActual = data.programacionId;
        actualizarBannerEdicionPendiente();
        inicioSupervisionMs = Number.isFinite(Number(data.inicioSupervisionMs)) ? Number(data.inicioSupervisionMs) : (data.timestamp || null);
        horaInicioSupervision = data.horaInicioSupervision || '';
        gpsInicioSesion = (data.gpsInicioSesion && Number.isFinite(Number(data.gpsInicioSesion.lat))) ? data.gpsInicioSesion : null;
        gpsFinSesion = (data.gpsFinSesion && Number.isFinite(Number(data.gpsFinSesion.lat))) ? data.gpsFinSesion : null;
        window.lastProyectoSeleccionado = data.proyecto || null;
        window.lastUbicacionSeleccionada = data.ubicacion || null;
        window.lastSubUbicacionSeleccionada = data.subUbicacion || null;
        window.paginasYaGeneradas = true;
        window.isReconstruyendoPaginas = false;
        if (data.proyecto) filtrarPaginasDisponibles(data.proyecto, data.ubicacion || '', data.subUbicacion || null);
        else paginasDisponibles = [...PAGES_CONFIG];
        if (data.paginasDisponibles) paginasDisponibles = PAGES_CONFIG.filter(p => data.paginasDisponibles.includes(p.id));
        await generateAllPages();
        if (data.toggles) {
            for (const name in data.toggles) {
                const value = data.toggles[name];
                if (value) {
                    $(`[name="${name}"][value="${value}"]`).prop('checked', true);
                    const targetSelector = $(`[name="${name}"][value="${value}"]`).data('target');
                    if (targetSelector && value === 'si') $(targetSelector).show();
                }
            }
        }
        if (data.radios) {
            for (const name in data.radios) {
                if (data.radios[name]) {
                    $(`[name="${name}"]`).val([data.radios[name]]);
                    if (data.radios[name] === 'NC') $(`#comentario-${name}`).show();
                    else $(`#comentario-${name}`).hide();
                    actualizarEstadoFotoPregunta(name, data.radios[name]);
                }
            }
        }
        if (data.comentariosPreguntas) for (const name in data.comentariosPreguntas) $(`#obs-${name}`).val(data.comentariosPreguntas[name]);
        if (data.fotos) {
            selectedFiles = data.fotos;
            paginasDisponibles.forEach(pageConfig => {
                if (pageConfig.areaKey) getTodosPreviewIdsDeArea(pageConfig.areaKey).forEach(pid => { if (!selectedFiles[pid]) selectedFiles[pid] = []; });
            });
            for (const previewId in selectedFiles) await renderFotosPreview(previewId);
        }
        if (data.multipleData) {
            multipleData = data.multipleData;
            paginasDisponibles.forEach(pageConfig => { if (pageConfig.tipo === 'multiple' && esPaginaMultipleActiva(pageConfig)) renderListaMultiple(pageConfig); });
        }
        if (data.dirtyForms) {
            for (const areaKey in data.dirtyForms) {
                const formData = data.dirtyForms[areaKey];
                const pageConfig = paginasDisponibles.find(p => p.areaKey === areaKey);
                if (pageConfig && formData && esPaginaMultipleActiva(pageConfig)) {
                    $(`#${areaKey}-num-reutilizable`).val(formData.numero || '');
                    $(`#${areaKey}-edit-index`).val(formData.editIndex || '-1');
                    if (formData.editIndex && formData.editIndex !== '-1') $(`#titulo-form-${areaKey}`).text('Editando: ' + (formData.numero || 'Sin nombre'));
                    else if (formData.numero) $(`#titulo-form-${areaKey}`).text(`Nueva ${pageConfig.nombreItem} (sin guardar)`);
                    if (formData.respuestas) {
                        formData.respuestas.forEach((answer, index) => {
                            const name = getQuestionName(areaKey, index);
                            if (answer) {
                                $(`[name="${name}"]`).val([answer]);
                                if (answer === 'NC') $(`#comentario-${name}`).show();
                                else $(`#comentario-${name}`).hide();
                                actualizarEstadoFotoPregunta(name, answer);
                            }
                        });
                    }
                    if (formData.observaciones) formData.observaciones.forEach((obs, index) => $(`#obs-${getQuestionName(areaKey, index)}`).val(obs || ''));
                    if (formData.editIndex && formData.editIndex !== '-1') $(`#lista-${areaKey}-calificadas`).find(`.btn-editar-${areaKey}[data-index="${formData.editIndex}"]`).addClass('active');
                }
            }
        }
        $('#comentarios-finales').val(data.comentarios);
        $('.pagina').removeClass('active');
        const paginaGuardada = data.paginaActual || 'pagina-1';
        $(`#${paginaGuardada}`).addClass('active');
        navegarPagina(paginaGuardada);
        actualizarScoreEnVivo();
    } catch (e) { console.error("Error al cargar sesión:", e); await clearSession(); }
}

async function clearSession() {
    try { await deleteDataFromStoreSession(SESSION_KEY_DB); } catch (e) {}
    try { localStorage.removeItem(SESSION_KEY); } catch (e) {}
    selectedFiles = {};
    multipleData = {};
    reporteIdSesion = null;
    editingPendingId = null;
    editingPendingLabel = '';
    inicioSupervisionMs = null;
    horaInicioSupervision = '';
    gpsInicioSesion = null;
    gpsFinSesion = null;
    window.lastProyectoSeleccionado = null;
    window.lastUbicacionSeleccionada = null;
    window.lastSubUbicacionSeleccionada = null;
    window.paginasYaGeneradas = false;
    window.isReconstruyendoPaginas = false;
    PAGES_CONFIG.forEach(pageConfig => {
        if (!pageConfig.areaKey) return;
        const pid = pageConfig.previewId || `preview-${pageConfig.areaKey}`;
        selectedFiles[pid] = [];
        selectedFiles[`preview-${pageConfig.areaKey}`] = [];
        multipleData[pageConfig.areaKey] = [];
    });
    if (db) { try { await clearImageDB(); } catch (e) {} }
    populateAllQuestions();
    actualizarBannerEdicionPendiente();
    actualizarScoreEnVivo();
}

async function recolectarImagenesDeSnapshot(sessionObj) {
    const mapa = {};
    if (!sessionObj || typeof sessionObj !== 'object' || !db) return mapa;
    const ids = new Set();
    if (sessionObj.fotos && typeof sessionObj.fotos === 'object') {
        Object.values(sessionObj.fotos).forEach(arr => {
            if (Array.isArray(arr)) arr.forEach(id => { if (id !== null && id !== undefined) ids.add(id); });
        });
    }
    if (sessionObj.multipleData && typeof sessionObj.multipleData === 'object') {
        Object.values(sessionObj.multipleData).forEach(items => {
            if (Array.isArray(items)) {
                items.forEach(it => {
                    if (it && Array.isArray(it.fotos)) {
                        it.fotos.forEach(id => { if (id !== null && id !== undefined) ids.add(id); });
                    }
                    if (it && it.fotosPorPregunta && typeof it.fotosPorPregunta === 'object') {
                        Object.values(it.fotosPorPregunta).forEach(arr => {
                            if (Array.isArray(arr)) arr.forEach(id => { if (id !== null && id !== undefined) ids.add(id); });
                        });
                    }
                });
            }
        });
    }
    for (const id of ids) {
        try {
            const b64 = await getImageFromDB(id);
            if (b64) mapa[String(id)] = b64;
        } catch (e) {}
    }
    return mapa;
}

async function restaurarSnapshotPendienteEnFormulario(reporte) {
    if (!reporte || !reporte.formSnapshot) return;
    const snapshot = JSON.parse(JSON.stringify(reporte.formSnapshot));
    const snapshotImages = (reporte.snapshotImages && typeof reporte.snapshotImages === 'object') ? reporte.snapshotImages : {};

    // Limpiar sesión e imágenes actuales y rehidratar las imágenes del reporte pendiente
    try { await clearImageDB(); } catch (e) {}
    const idMap = {};
    for (const oldKey of Object.keys(snapshotImages)) {
        const b64 = snapshotImages[oldKey];
        if (!b64) continue;
        try {
            const newId = await saveImageToDB(b64);
            idMap[String(oldKey)] = newId;
        } catch (e) {}
    }
    const remapIds = (arr) => {
        if (!Array.isArray(arr)) return [];
        return arr.map(oldId => idMap[String(oldId)]).filter(v => v !== undefined && v !== null);
    };

    if (snapshot.fotos && typeof snapshot.fotos === 'object') {
        for (const k of Object.keys(snapshot.fotos)) {
            snapshot.fotos[k] = remapIds(snapshot.fotos[k]);
        }
    }
    if (snapshot.multipleData && typeof snapshot.multipleData === 'object') {
        for (const areaKey of Object.keys(snapshot.multipleData)) {
            if (Array.isArray(snapshot.multipleData[areaKey])) {
                snapshot.multipleData[areaKey].forEach(it => {
                    if (it && Array.isArray(it.fotos)) it.fotos = remapIds(it.fotos);
                    if (it && it.fotosPorPregunta && typeof it.fotosPorPregunta === 'object') {
                        for (const qIdx of Object.keys(it.fotosPorPregunta)) {
                            it.fotosPorPregunta[qIdx] = remapIds(it.fotosPorPregunta[qIdx]);
                        }
                    }
                });
            }
        }
    }

    const destinoLabel = [reporte.proyecto, reporte.ubicacion, reporte.subUbicacion].filter(Boolean).join(' - ');
    snapshot.editingPendingId = reporte.id;
    snapshot.editingPendingLabel = destinoLabel;
    snapshot.reporteId = reporte.reporteId || snapshot.reporteId || generarReporteId();
    snapshot.programacionId = reporte.programacionId || snapshot.programacionId || '';
    snapshot.paginaActual = 'pagina-1';

    await saveDataToStoreSession(SESSION_KEY_DB, snapshot);
    $('#modalSync').modal('hide');
    await loadSession();
    try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (e) {}
    Swal.fire({
        icon: 'info',
        title: 'Reporte listo para modificar',
        text: 'Realiza los cambios y presiona Enviar Supervisión para actualizarlo.',
        toast: true, position: 'top-end', showConfirmButton: false, timer: 3200
    });
}

async function limpiarFormularioVisualYDatos() {
    await clearSession();
    programacionIdActual = '';
    const $bannerProg = $('#banner-programacion');
    if ($bannerProg.length) $bannerProg.hide();
    $('#select-proyecto').val('');
    actualizarUbicaciones();
    actualizarSubUbicaciones();
    $('#comentarios-finales').val('');
    $('#contenedor-paginas-dinamicas').empty();
    paginasDisponibles = [...PAGES_CONFIG];
    aplicarFechaBloqueadaHoy();
    aplicarSupervisorDesdeSesion();
    validarPagina1();
    $('.pagina').removeClass('active');
    $('#pagina-1').addClass('active');
    navegarPagina('pagina-1');
    actualizarBannerEdicionPendiente();
    actualizarScoreEnVivo();
    try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (e) {}
}

async function checkForSavedSession() {
    return new Promise(async (resolve) => {
        let savedData = null;
        try { savedData = await getDataFromStoreSession(SESSION_KEY_DB); } catch (e) {}
        const haySesion = tieneProgresoRealEnSesion(savedData);
        if (savedData && !haySesion) {
            try { await deleteDataFromStoreSession(SESSION_KEY_DB); } catch (e) {}
        }
        if (haySesion) {
            Swal.fire({
                title: 'Trabajo Pendiente',
                text: 'Detectamos un trabajo de supervisión que no fue enviado. ¿Deseas recuperarlo?',
                icon: 'question', showCancelButton: true,
                confirmButtonText: 'Sí, recuperarlo', cancelButtonText: 'No, empezar de cero',
                allowOutsideClick: false
            }).then(async (result) => {
                if (result.isConfirmed) { await loadSession(); Swal.fire('¡Listo!', 'Tu sesión ha sido restaurada.', 'success'); }
                else if (result.isDismissed) {
                    Swal.fire({
                        title: '¿Estás 100% seguro?',
                        html: "Esta acción es irreversible y todo tu progreso se perderá.",
                        icon: 'error', showCancelButton: true,
                        confirmButtonText: 'Sí, borrar todo', cancelButtonText: 'Cancelar', confirmButtonColor: '#e74c3c'
                    }).then(async (deleteResult) => {
                        if (deleteResult.isConfirmed) { await clearSession(); Swal.fire('Eliminado', 'Se ha borrado el progreso anterior.', 'success'); }
                        else { await loadSession(); Swal.fire('¡Restaurado!', 'Tu sesión ha sido restaurada.', 'success'); }
                        resolve();
                    });
                    return;
                }
                resolve();
            });
        } else resolve();
    });
}

// =========================================================================
// INDEXEDDB
// =========================================================================

function initDB() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, 3);
        request.onupgradeneeded = function(event) {
            const db = event.target.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME, { keyPath: 'id', autoIncrement: true });
            if (!db.objectStoreNames.contains(STORE_PENDING)) db.createObjectStore(STORE_PENDING, { keyPath: 'id', autoIncrement: true });
            if (!db.objectStoreNames.contains(STORE_SESSION)) db.createObjectStore(STORE_SESSION, { keyPath: 'id' });
        };
        request.onsuccess = function(event) { db = event.target.result; actualizarContadorPendientes(); resolve(db); };
        request.onerror = function(event) { reject(event.target.error); };
    });
}

function saveDataToStoreSession(key, data) {
    return new Promise((resolve, reject) => {
        if (!db) return reject('DB no inicializada');
        const tx = db.transaction([STORE_SESSION], 'readwrite');
        const request = tx.objectStore(STORE_SESSION).put({ id: key, data });
        request.onsuccess = () => resolve();
        request.onerror = (e) => reject(e.target.error);
    });
}
function getDataFromStoreSession(key) {
    return new Promise((resolve, reject) => {
        if (!db) return reject('DB no inicializada');
        const tx = db.transaction([STORE_SESSION], 'readonly');
        const request = tx.objectStore(STORE_SESSION).get(key);
        request.onsuccess = (e) => resolve(e.target.result ? e.target.result.data : null);
        request.onerror = (e) => reject(e.target.error);
    });
}
function deleteDataFromStoreSession(key) {
    return new Promise((resolve, reject) => {
        if (!db) return reject('DB no inicializada');
        const tx = db.transaction([STORE_SESSION], 'readwrite');
        const request = tx.objectStore(STORE_SESSION).delete(key);
        request.onsuccess = () => resolve();
        request.onerror = (e) => reject(e.target.error);
    });
}

function saveImageToDB(base64Data) {
    return new Promise((resolve, reject) => {
        if (!db) return reject('DB no inicializada');
        const tx = db.transaction([STORE_NAME], 'readwrite');
        const request = tx.objectStore(STORE_NAME).add({ image: base64Data });
        request.onsuccess = (e) => resolve(e.target.result);
        request.onerror = (e) => reject(e.target.error);
    });
}
function getImageFromDB(id) {
    return new Promise((resolve, reject) => {
        if (!db) return reject('DB no inicializada');
        const tx = db.transaction([STORE_NAME], 'readonly');
        const request = tx.objectStore(STORE_NAME).get(id);
        request.onsuccess = (e) => resolve(e.target.result ? e.target.result.image : null);
        request.onerror = (e) => reject(e.target.error);
    });
}
function deleteImageFromDB(id) {
    return new Promise((resolve, reject) => {
        if (!db) return reject('DB no inicializada');
        const tx = db.transaction([STORE_NAME], 'readwrite');
        const request = tx.objectStore(STORE_NAME).delete(id);
        request.onsuccess = () => resolve();
        request.onerror = (e) => reject(e.target.error);
    });
}
function clearImageDB() {
    return new Promise((resolve, reject) => {
        if (!db) return reject('DB no inicializada');
        const tx = db.transaction([STORE_NAME], 'readwrite');
        const request = tx.objectStore(STORE_NAME).clear();
        request.onsuccess = () => resolve();
        request.onerror = (e) => reject(e.target.error);
    });
}

async function renderFotosPreview(previewId, options = {}) {
    const previewContainer = document.getElementById(previewId);
    if (!previewContainer) return;

    const renderSeq = (previewContainer.__renderSeq || 0) + 1;
    previewContainer.__renderSeq = renderSeq;

    const preloaded = (options && options.preloaded && typeof options.preloaded === 'object') ? options.preloaded : null;
    const updatedSet = new Set(Array.isArray(options && options.updatedIds) ? options.updatedIds.map(String) : []);
    const idArray = Array.isArray(selectedFiles[previewId]) ? [...selectedFiles[previewId]] : [];

    const syncCounters = (count) => {
        const $counter = $(`.foto-chip-count[data-count-for="${previewId}"]`);
        if ($counter.length) {
            $counter.text(count);
            if (count > 0) $counter.addClass('has-fotos'); else $counter.removeClass('has-fotos');
        }
        if (window.PibrisaUI && typeof window.PibrisaUI.syncEvidenceBlock === 'function') {
            window.PibrisaUI.syncEvidenceBlock(previewContainer, count);
        }
    };

    if (idArray.length === 0) {
        previewContainer.innerHTML = '';
        syncCounters(0);
        return;
    }

    if (!db && !preloaded) {
        previewContainer.innerHTML = '<p class="text-danger">Error: DB de fotos no lista.</p>';
        syncCounters(idArray.length);
        return;
    }

    const existingMap = new Map();
    Array.from(previewContainer.children).forEach((child) => {
        const eid = child.getAttribute && child.getAttribute('data-id');
        if (eid && child.classList && child.classList.contains('image-preview-item')) {
            existingMap.set(String(eid), child);
        }
    });

    const resolvedItems = [];
    const missingIds = [];

    for (let i = 0; i < idArray.length; i++) {
        const id = idArray[i];
        const idStr = String(id);
        const existingNode = existingMap.get(idStr) || null;
        const needsUpdate = updatedSet.has(idStr);
        const preloadedSrc = preloaded && Object.prototype.hasOwnProperty.call(preloaded, idStr) ? preloaded[idStr] : null;

        if (existingNode && !needsUpdate && !preloadedSrc) {
            resolvedItems.push({ id, idStr, node: existingNode, src: null, updated: false });
            continue;
        }
        if (preloadedSrc) {
            resolvedItems.push({ id, idStr, node: existingNode, src: preloadedSrc, updated: true });
            continue;
        }
        try {
            const base64String = db ? await getImageFromDB(id) : null;
            if (previewContainer.__renderSeq !== renderSeq) return;
            if (base64String) {
                resolvedItems.push({ id, idStr, node: existingNode, src: base64String, updated: true });
            } else {
                missingIds.push(id);
            }
        } catch (error) {
            console.error(`Error al cargar imagen ID ${id}:`, error);
        }
    }

    if (previewContainer.__renderSeq !== renderSeq) return;

    if (missingIds.length > 0 && Array.isArray(selectedFiles[previewId])) {
        const missingSet = new Set(missingIds.map(String));
        selectedFiles[previewId] = selectedFiles[previewId].filter(dbId => !missingSet.has(String(dbId)));
        try { saveSession(); } catch {}
    }

    const desiredNodes = [];
    const decodePromises = [];

    for (let idx = 0; idx < resolvedItems.length; idx++) {
        const item = resolvedItems[idx];
        let div = item.node;

        if (!div) {
            div = document.createElement('div');
            div.classList.add('image-preview-item');
            div.setAttribute('data-id', item.id);
            div.setAttribute('data-preview-id', previewId);
            div.style.cursor = 'pointer';

            const img = document.createElement('img');
            img.alt = `Vista previa ${item.id}`;
            img.decoding = 'sync';
            img.src = item.src;
            div.appendChild(img);

            if (typeof img.decode === 'function') {
                decodePromises.push(
                    Promise.race([
                        img.decode().catch(() => {}),
                        new Promise(r => setTimeout(r, 120))
                    ])
                );
            }
        } else if (item.updated && item.src) {
            let img = div.querySelector('img');
            if (!img) {
                img = document.createElement('img');
                img.alt = `Vista previa ${item.id}`;
                div.innerHTML = '';
                div.appendChild(img);
            }
            img.decoding = 'sync';
            img.src = item.src;
        }

        div.setAttribute('data-index', idx);
        div.setAttribute('data-preview-id', previewId);
        div.style.cursor = 'pointer';
        div.onclick = function() { openPhotoPreview(previewId, idx); };
        desiredNodes.push(div);
    }

    if (decodePromises.length > 0) {
        await Promise.all(decodePromises);
        if (previewContainer.__renderSeq !== renderSeq) return;
    }

    const keepSet = new Set(desiredNodes);
    Array.from(previewContainer.children).forEach((child) => {
        if (!keepSet.has(child) && !child.hasAttribute('data-temp-spinner')) {
            previewContainer.removeChild(child);
        }
    });

    for (let idx = 0; idx < desiredNodes.length; idx++) {
        const node = desiredNodes[idx];
        const currentAtIdx = previewContainer.children[idx] || null;
        if (currentAtIdx !== node) {
            previewContainer.insertBefore(node, currentAtIdx);
        }
    }

    syncCounters(desiredNodes.length);
}

// =========================================================================
// LOGO & PRECONFIGURACIÓN DESDE PROGRAMACIÓN
// =========================================================================

function obtenerFechaHoyISO() {
    const today = new Date();
    const yyyy = today.getFullYear();
    const mm = String(today.getMonth() + 1).padStart(2, '0');
    const dd = String(today.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
}

function aplicarFechaBloqueadaHoy() {
    try {
        const hoy = obtenerFechaHoyISO();
        const $el = ($fechaInput && $fechaInput.length) ? $fechaInput : $('#fecha-supervision');
        if ($el && $el.length) {
            $el.val(hoy)
                .attr('min', hoy)
                .attr('max', hoy)
                .prop('readonly', true)
                .prop('disabled', true)
                .addClass('campo-bloqueado-sesion')
                .attr('title', 'Fecha actual (no editable)');
        }
    } catch (e) {}
}

function poblarSelectSupervisoresReporte(listaPersonalizada) {
    try {
        const $sel = ($selectSupervisor && $selectSupervisor.length) ? $selectSupervisor : $('#select-supervisor');
        if (!$sel || !$sel.length) return;
        const prev = $sel.val();
        const lista = Array.isArray(listaPersonalizada)
            ? listaPersonalizada
            : (window.SUPERVISION_AUTH && typeof window.SUPERVISION_AUTH.getCachedSupervisores === 'function'
                ? window.SUPERVISION_AUTH.getCachedSupervisores()
                : ((window.SUPERVISION_CATALOGOS && Array.isArray(window.SUPERVISION_CATALOGOS.SUPERVISORES))
                    ? window.SUPERVISION_CATALOGOS.SUPERVISORES
                    : []));
        if (!lista.length) return;

        $sel.empty().append($('<option>', { value: '', text: 'Seleccionar Supervisor...' }));
        lista.forEach(s => {
            $sel.append($('<option>', { value: s, text: s }));
        });
        if (prev && lista.includes(prev)) {
            $sel.val(prev);
        }
        aplicarSupervisorDesdeSesion();
    } catch (e) {}
}

let programacionIdActual = '';

function aplicarPrefillProgramacionDesdeURL() {
    try {
        const params = new URLSearchParams(window.location.search);
        const proyecto = (params.get('proyecto') || '').trim();
        const ubicacion = (params.get('ubicacion') || '').trim();
        const subUbicacion = (params.get('subUbicacion') || '').trim();
        const supervisor = (params.get('supervisor') || '').trim();
        const progId = (params.get('programacionId') || '').trim();
        if (progId) programacionIdActual = progId;
        if (!proyecto && !ubicacion && !subUbicacion && !supervisor && !progId) return;

        // Fecha siempre actual y bloqueada
        aplicarFechaBloqueadaHoy();

        if (supervisor && $selectSupervisor && $selectSupervisor.length) {
            const existe = Array.from($selectSupervisor[0].options).some(o => o.value === supervisor);
            if (!existe) {
                $selectSupervisor.append($('<option>', { value: supervisor, text: supervisor }));
            }
            $selectSupervisor.val(supervisor);
        }

        if (proyecto && $selectProyecto && $selectProyecto.length) {
            $selectProyecto.val(proyecto);
            actualizarUbicaciones();
            if (ubicacion && $selectUbicacion && $selectUbicacion.length) {
                $selectUbicacion.val(ubicacion);
            }
            actualizarSubUbicaciones();
            if (subUbicacion && $selectSubUbicacion && $selectSubUbicacion.length) {
                $selectSubUbicacion.val(subUbicacion);
            }
        }

        validarPagina1();
        if (window.history && window.history.replaceState) {
            window.history.replaceState({}, document.title, window.location.pathname);
        }
        Swal.fire({
            icon: 'info',
            title: 'Supervisión preconfigurada',
            text: `${proyecto || ''}${ubicacion ? ' · ' + ubicacion : ''}${subUbicacion ? ' · ' + subUbicacion : ''}`,
            toast: true, position: 'top-end', showConfirmButton: false, timer: 2600
        });
    } catch (e) {
        console.warn('No se pudo aplicar preconfiguración desde URL:', e);
    }
}

function aplicarSupervisorDesdeSesion() {
    try {
        if (!window.SUPERVISION_AUTH || !$selectSupervisor || !$selectSupervisor.length) return;
        const sesion = window.SUPERVISION_AUTH.getSession();
        if (!sesion) return;

        if (sesion.role === 'supervisor' && sesion.supervisor) {
            const sup = sesion.supervisor;
            const existe = Array.from($selectSupervisor[0].options).some(o => o.value === sup);
            if (!existe) {
                $selectSupervisor.append($('<option>', { value: sup, text: sup }));
            }
            $selectSupervisor.val(sup);
            $selectSupervisor
                .prop('disabled', true)
                .addClass('campo-bloqueado-sesion')
                .attr('title', 'Supervisor de la sesión activa (no editable)');
            validarPagina1();
        } else {
            $selectSupervisor
                .prop('disabled', false)
                .removeClass('campo-bloqueado-sesion')
                .removeAttr('title');
        }
    } catch (e) {
        console.warn('No se pudo preseleccionar supervisor desde sesión:', e);
    }
}

let logoLoadPromise = null;

function convertImageToLogoBase64(img) {
    try {
        if (!img || !img.naturalWidth || !img.naturalHeight) return null;
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0);
        return canvas.toDataURL('image/png');
    } catch (e) {
        return null;
    }
}

function loadLogoCache() {
    if (logoBase64_Cache) return Promise.resolve(logoBase64_Cache);
    if (logoLoadPromise) return logoLoadPromise;

    logoLoadPromise = new Promise((resolve) => {
        const domImg = document.getElementById('logo-loader');
        if (domImg && domImg.complete && domImg.naturalHeight !== 0) {
            logoBase64_Cache = convertImageToLogoBase64(domImg);
            if (logoBase64_Cache) { resolve(logoBase64_Cache); return; }
        }
        const img = new Image();
        img.onload = () => {
            logoBase64_Cache = convertImageToLogoBase64(img);
            resolve(logoBase64_Cache);
        };
        img.onerror = () => {
            logoBase64_Cache = null;
            resolve(null);
        };
        img.src = (domImg && domImg.getAttribute('src')) ? domImg.getAttribute('src') : 'Imágenes/Icono.png';
    });
    return logoLoadPromise;
}

async function ensureLogoBase64() {
    if (logoBase64_Cache) return logoBase64_Cache;
    return await loadLogoCache();
}

// =========================================================================
// PDF
// =========================================================================

function getPdfCompressionParams(numFotos) {
    if (numFotos <= 10) return { quality: 0.72, maxWidth: 1000 };
    if (numFotos <= 25) return { quality: 0.65, maxWidth: 800 };
    return { quality: 0.60, maxWidth: 700 };
}

function compressImageForPDF(base64String, quality = 0.72, maxWidth = 900) {
    return new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
            const canvas = document.createElement('canvas');
            const ctx = canvas.getContext('2d');
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            let width = img.width, height = img.height;
            if (width > maxWidth) { const ratio = maxWidth / width; width = maxWidth; height = Math.round(height * ratio); }
            canvas.width = width; canvas.height = height;
            ctx.drawImage(img, 0, 0, width, height);
            const out = canvas.toDataURL('image/jpeg', quality);
            canvas.width = 0; canvas.height = 0;
            img.src = '';
            resolve(out);
        };
        img.onerror = () => resolve(null);
        img.src = base64String;
    });
}

const addPageFooters = (doc) => {
    const pageCount = doc.internal.getNumberOfPages();
    const pageHeight = doc.internal.pageSize.height;
    const pageWidth = doc.internal.pageSize.width;
    const margin = 40;
    for (let i = 1; i <= pageCount; i++) {
        doc.setPage(i);
        doc.setFontSize(10); doc.setFont('helvetica', 'normal');
        doc.text(`Página ${i} de ${pageCount}`, pageWidth - margin, pageHeight - 15, { align: 'right' });
    }
};

const addPhotos = async (doc, imageIds, yPosRef, pageHeight, margin) => {
    if (!imageIds || imageIds.length === 0) return yPosRef.y;
    let yPos = yPosRef.y + 10;
    const imgWidth = 160, imgHeight = 120;
    const marginX = margin;
    const spacingX = (doc.internal.pageSize.width - margin * 2 - imgWidth * 3) / 2;
    const spacingY = imgHeight + 15;
    let imgCount = 0;

    const params = getPdfCompressionParams(imageIds.length);

    for (const id of imageIds) {
        await new Promise(resolve => setTimeout(resolve, 0));
        const base64String = await getImageFromDB(id);
        if (!base64String) continue;
        const compressedBase64 = await compressImageForPDF(base64String, params.quality, params.maxWidth);
        if (!compressedBase64) continue;
        const col = imgCount % 3, row = Math.floor(imgCount / 3);
        let x = col * (imgWidth + spacingX) + marginX;
        let y = row * spacingY + yPos;
        if (y + imgHeight > pageHeight - margin) {
            doc.addPage(); yPos = margin; imgCount = 0;
            y = Math.floor(imgCount / 3) * spacingY + yPos;
        }
        doc.addImage(compressedBase64, 'JPEG', x, y, imgWidth, imgHeight);
        imgCount++;
    }
    yPosRef.y = yPos + (Math.ceil(imgCount / 3) * spacingY) + 20;
    return yPosRef.y;
};

const addQuestionsTable = (doc, areaKey, config, data, yPosRef) => {
    const margin = 40;
    const body = [];
    config.forEach((pregunta, index) => {
        const name = getQuestionName(areaKey, index);
        const respuesta = data.radios[name] || '';
        if (respuesta === 'NA') return;
        const obs = data.comentariosPreguntas ? (data.comentariosPreguntas[name] || '') : '';
        let celdaC = '', celdaNC = '';
        if (respuesta === 'C') celdaC = { content: 'X', styles: { fillColor: [46,204,113], textColor: [255,255,255], halign: 'center', fontStyle: 'bold' } };
        else if (respuesta === 'NC') celdaNC = { content: 'X', styles: { fillColor: [231,76,60], textColor: [255,255,255], halign: 'center', fontStyle: 'bold' } };
        body.push([pregunta, celdaC, celdaNC, obs]);
    });
    if (body.length === 0) return;
    doc.autoTable({
        startY: yPosRef.y, head: [['Pregunta', 'C', 'NC', 'Observaciones']], body, theme: 'grid',
        styles: { lineColor: [200,200,200], lineWidth: 0.1 },
        headStyles: { fillColor: [44,62,80], halign: 'center', valign: 'middle', fontSize: 8 },
        bodyStyles: { fontSize: 8, valign: 'middle' },
        columnStyles: { 0: { cellWidth: 'auto' }, 1: { cellWidth: 25, halign: 'center' }, 2: { cellWidth: 25, halign: 'center' }, 3: { cellWidth: 150, halign: 'left' } },
        didDrawPage: (h) => { if (h.pageNumber > h.settings.pageNumber) yPosRef.y = margin; },
        margin: { top: margin }
    });
    yPosRef.y = doc.autoTable.previous.finalY + 15;
};

const addMultipleItemTable = (doc, item, config, yPosRef) => {
    const margin = 40;
    const body = [];
    config.forEach((pregunta, qIndex) => {
        const respuesta = item.respuestas[qIndex] || '';
        if (respuesta === 'NA') return;
        const obs = (item.observaciones && item.observaciones[qIndex]) ? item.observaciones[qIndex] : '';
        let celdaC = '', celdaNC = '';
        if (respuesta === 'C') celdaC = { content: 'X', styles: { fillColor: [46,204,113], textColor: [255,255,255], halign: 'center', fontStyle: 'bold' } };
        else if (respuesta === 'NC') celdaNC = { content: 'X', styles: { fillColor: [231,76,60], textColor: [255,255,255], halign: 'center', fontStyle: 'bold' } };
        body.push([pregunta, celdaC, celdaNC, obs]);
    });
    if (body.length === 0) return;
    doc.autoTable({
        startY: yPosRef.y, head: [['Pregunta', 'C', 'NC', 'Observaciones']], body, theme: 'grid',
        styles: { lineColor: [200,200,200], lineWidth: 0.1 },
        headStyles: { fillColor: [52,73,94], halign: 'center', valign: 'middle', fontSize: 8 },
        bodyStyles: { fontSize: 8, valign: 'middle' },
        columnStyles: { 0: { cellWidth: 'auto' }, 1: { cellWidth: 25, halign: 'center' }, 2: { cellWidth: 25, halign: 'center' }, 3: { cellWidth: 150, halign: 'left' } },
        didDrawPage: (h) => { if (h.pageNumber > h.settings.pageNumber) yPosRef.y = margin; },
        margin: { top: margin }
    });
    yPosRef.y = doc.autoTable.previous.finalY + 15;
};

const addSectionTitle = (doc, title, yPosRef, forceNewPage = false) => {
    const pageHeight = doc.internal.pageSize.height;
    const pageWidth = doc.internal.pageSize.width;
    const margin = 40;
    const rectHeight = 22, spacingAfter = 15;
    if (forceNewPage || (yPosRef.y + rectHeight + spacingAfter > pageHeight - margin)) { doc.addPage(); yPosRef.y = margin; }
    doc.setFillColor(44,62,80);
    doc.rect(margin, yPosRef.y, pageWidth - margin * 2, rectHeight, 'F');
    doc.setFontSize(14); doc.setFont('helvetica', 'bold'); doc.setTextColor(255, 255, 255);
    doc.text(title, margin + 10, yPosRef.y + (rectHeight / 2) + 5);
    doc.setTextColor(51, 51, 51);
    yPosRef.y += rectHeight + spacingAfter;
};

async function addHeaderAndComments(doc, data, yPosRef, resumenCalidad = null) {
    const pageWidth = doc.internal.pageSize.width;
    const margin = 40;
    const logoBase64 = await ensureLogoBase64();
    let textX = margin;
    const logoWidth = 34, logoHeight = 34, logoX = margin;
    const startYText = yPosRef.y + 10;
    const lineHeight = 15;
    if (logoBase64) { try { doc.addImage(logoBase64, "PNG", logoX, yPosRef.y, logoWidth, logoHeight); textX = logoX + logoWidth + 10; } catch (e) {} }
    doc.setFontSize(16); doc.setFont('helvetica', 'bold'); doc.text('Reporte de Supervisión', textX, startYText);
    doc.setFontSize(11); doc.setFont('helvetica', 'normal');
    let fechaFormateada = data.fecha || 'N/A';
    if (data.fecha) {
        try {
            const fechaObj = new Date(data.fecha + 'T00:00:00');
            fechaFormateada = fechaObj.toLocaleDateString('es-ES', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
            fechaFormateada = fechaFormateada.charAt(0).toUpperCase() + fechaFormateada.slice(1);
        } catch(e) { fechaFormateada = data.fecha; }
    }
    doc.text(`Fecha: ${fechaFormateada}`, textX, startYText + lineHeight);
    const supervisorTexto = `Supervisor: ${data.supervisor || 'N/A'}`;
    const proyectoTexto = `Proyecto: ${data.proyecto || 'N/A'}`;
    const ubicacionTexto = (data.ubicacion && data.ubicacion !== 'N/A') ? `Ubicación: ${data.ubicacion}` : '';
    const subUbicacionTexto = data.subUbicacion ? `${data.subUbicacion}` : '';
    let lineaInfo = supervisorTexto + '  -  ' + proyectoTexto;
    if (ubicacionTexto) lineaInfo += '  -  ' + ubicacionTexto;
    if (subUbicacionTexto) lineaInfo += '  -  ' + subUbicacionTexto;
    doc.text(lineaInfo, textX, startYText + (lineHeight * 2));
    yPosRef.y += logoHeight + 22;

    if (resumenCalidad && resumenCalidad.totalEvaluadas > 0) {
        const boxW = pageWidth - margin * 2;
        const boxH = 34;
        const score = resumenCalidad.puntaje;
        let bg = [236, 253, 245], border = [16, 185, 129], txt = [6, 95, 70];
        if (score < 75) { bg = [254, 242, 242]; border = [239, 68, 68]; txt = [153, 27, 27]; }
        else if (score < 90) { bg = [255, 251, 235]; border = [245, 158, 11]; txt = [146, 64, 14]; }
        doc.setFillColor(bg[0], bg[1], bg[2]);
        doc.setDrawColor(border[0], border[1], border[2]);
        doc.setLineWidth(1);
        doc.roundedRect(margin, yPosRef.y, boxW, boxH, 5, 5, 'FD');

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(12);
        doc.setTextColor(txt[0], txt[1], txt[2]);
        doc.text(`CALIFICACIÓN DE CALIDAD: ${score.toFixed(1)}%`, margin + 12, yPosRef.y + 21);

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(10);
        doc.setTextColor(51, 65, 85);
        const detalle = `Cumple: ${resumenCalidad.cumple}   |   No Cumple (Hallazgos): ${resumenCalidad.noCumple}   |   Evaluadas: ${resumenCalidad.totalEvaluadas}`;
        doc.text(detalle, pageWidth - margin - 12, yPosRef.y + 21, { align: 'right' });

        doc.setTextColor(0, 0, 0);
        yPosRef.y += boxH + 12;
    }

    if (data.comentarios) {
        addSectionTitle(doc, '¿Qué medidas se tomaron en caso de una no conformidad?', yPosRef, false);
        doc.setFontSize(11); doc.setFont('helvetica', 'normal');
        const textLines = doc.splitTextToSize(data.comentarios, pageWidth - margin * 2);
        doc.text(textLines, margin, yPosRef.y);
        yPosRef.y += textLines.length * 14 + 15;
    }
    doc.setDrawColor(221, 221, 221);
    doc.line(margin, yPosRef.y, pageWidth - margin, yPosRef.y);
    yPosRef.y += 15;
}

async function generatePDFContent(doc, data, yPosRef) {
    const pageHeight = doc.internal.pageSize.height;
    const margin = 40;
    let isFirstSection = true;
    const pagesSorted = [...paginasDisponibles].sort((a, b) => a.orden - b.orden);
    for (const pageConfig of pagesSorted) {
        if (pageConfig.tipo === 'simple') {
            const { areaKey, titulo } = pageConfig;
            if (data.toggles && data.toggles[`calificar-${areaKey}`] === 'si') {
                addSectionTitle(doc, titulo, yPosRef, !isFirstSection);
                isFirstSection = false;
                addQuestionsTable(doc, areaKey, QUESTIONS_CONFIG[areaKey], data, yPosRef);
                const fotosArea = recolectarFotosDeArea(areaKey, data.fotos);
                if (fotosArea.length > 0) await addPhotos(doc, fotosArea, yPosRef, pageHeight, margin);
            }
        } else if (pageConfig.tipo === 'multiple' && data.paginasMultiplesActivas && data.paginasMultiplesActivas.includes(pageConfig.areaKey)) {
            const { areaKey, titulo } = pageConfig;
            if (data.toggles && data.toggles[`calificar-${areaKey}`] === 'si' && data.multipleData && data.multipleData[areaKey]) {
                for (const item of data.multipleData[areaKey]) {
                    addSectionTitle(doc, `${titulo}: ${item.numero}`, yPosRef, !isFirstSection);
                    isFirstSection = false;
                    addMultipleItemTable(doc, item, QUESTIONS_CONFIG[areaKey], yPosRef);
                    if (item.fotos) await addPhotos(doc, item.fotos, yPosRef, pageHeight, margin);
                }
            }
        } else if (pageConfig.tipo === 'multiple') {
            const { areaKey, titulo } = pageConfig;
            if (data.toggles && data.toggles[`calificar-${areaKey}`] === 'si') {
                addSectionTitle(doc, titulo, yPosRef, !isFirstSection);
                isFirstSection = false;
                addQuestionsTable(doc, areaKey, QUESTIONS_CONFIG[areaKey], data, yPosRef);
                const fotosArea = recolectarFotosDeArea(areaKey, data.fotos);
                if (fotosArea.length > 0) await addPhotos(doc, fotosArea, yPosRef, pageHeight, margin);
            }
        }
    }
}

async function generatePDF() {
    if (enviandoSupervision) return;
    enviandoSupervision = true;
    const $btnEnviar = $('#btn-enviar-supervision');
    const originalBtnHtml = $btnEnviar.length ? $btnEnviar.html() : '<i class="fas fa-paper-plane me-2"></i> Enviar Supervisión';
    if ($btnEnviar.length) {
        $btnEnviar.prop('disabled', true).html('<i class="fas fa-spinner fa-spin me-2"></i> Procesando...');
    }

    Swal.close();
    showLoadingOverlay("Por favor espera un momento...", "");

    try {
        try { await saveSession(); } catch (e) {}
        let data;
        try { data = await getDataFromStoreSession(SESSION_KEY_DB); } catch (e) { data = null; }
        if (!data) {
            hideLoadingOverlay();
            Swal.fire('Error', 'No se encontraron datos de sesión.', 'error');
            return;
        }

        // Capturar el punto de envío (instantáneo si watchPosition ya tiene lectura reciente;
        // si la geocerca obligatoria está activa pero el sitio no tiene geocerca configurada, no bloquea).
        const gpsFinalCapturado = await asegurarGpsObligatorio('envio', data);
        if (gpsFinalCapturado === false) {
            return;
        }
        if (gpsFinalCapturado && typeof gpsFinalCapturado === 'object') {
            gpsFinSesion = gpsFinalCapturado;
            if (!gpsInicioSesion) gpsInicioSesion = gpsFinalCapturado;
        }

        // Evaluar geocerca en sitio (inicio y punto final de envío) — siempre calcula distancia si hay geocerca,
        // y bloquea únicamente si la política global "Geocerca obligatoria" está activada Y el sitio tiene geocerca.
        const geocercaActiva = obtenerGeocercaDestinoActual(data);
        const gpsIniEvalObj = gpsInicioSesion || data.gpsInicioSesion || null;
        let gpsFinEvalObj = gpsFinSesion || data.gpsFinSesion || null;
        let evalGeoInicio = null;
        let evalGeoFin = null;
        if (geocercaActiva && window.SUPERVISION_CATALOGOS && typeof window.SUPERVISION_CATALOGOS.evaluarPuntoEnGeocerca === 'function') {
            if (gpsIniEvalObj && Number.isFinite(Number(gpsIniEvalObj.lat)) && Number.isFinite(Number(gpsIniEvalObj.lng))) {
                evalGeoInicio = window.SUPERVISION_CATALOGOS.evaluarPuntoEnGeocerca(gpsIniEvalObj.lat, gpsIniEvalObj.lng, geocercaActiva);
            }
            if (gpsFinEvalObj && Number.isFinite(Number(gpsFinEvalObj.lat)) && Number.isFinite(Number(gpsFinEvalObj.lng))) {
                evalGeoFin = window.SUPERVISION_CATALOGOS.evaluarPuntoEnGeocerca(gpsFinEvalObj.lat, gpsFinEvalObj.lng, geocercaActiva);
            }

            let fueraAlEnviar = !evalGeoFin || !evalGeoFin.dentro;
            if (geocercaObligatoriaPolitica && fueraAlEnviar) {
                // Reintentar una lectura fresca rápida antes de bloquear (por si acaba de ingresar al sitio)
                const posFrescaFin = await obtenerPosicionGpsSilenciosaRapida(true, 4000);
                if (posFrescaFin && Number.isFinite(Number(posFrescaFin.lat)) && Number.isFinite(Number(posFrescaFin.lng))) {
                    gpsFinSesion = posFrescaFin;
                    gpsFinEvalObj = posFrescaFin;
                    evalGeoFin = window.SUPERVISION_CATALOGOS.evaluarPuntoEnGeocerca(posFrescaFin.lat, posFrescaFin.lng, geocercaActiva);
                    fueraAlEnviar = !evalGeoFin || !evalGeoFin.dentro;
                }
            }
            if (geocercaObligatoriaPolitica && fueraAlEnviar) {
                await mostrarAlertaFueraGeocerca('envio', geocercaActiva, evalGeoFin, evalGeoInicio);
                return;
            }
        }

        showLoadingOverlay("Por favor espera un momento...", "");
        const { jsPDF } = window.jspdf;
        const doc = new jsPDF('p', 'pt', 'letter');
        let fechaFormateada = 'dd-mm-aaaa';
        if (data.fecha) { const parts = data.fecha.split('-'); if (parts.length === 3) fechaFormateada = `${parts[2]}-${parts[1]}-${parts[0]}`; }
        const proyecto = data.proyecto || window.lastProyectoSeleccionado || 'Proyecto';
        const ubicacion = data.ubicacion || (window.lastProyectoSeleccionado === proyecto ? (window.lastUbicacionSeleccionada || '') : '');
        const subUbicacion = data.subUbicacion || (window.lastProyectoSeleccionado === proyecto && (!ubicacion || window.lastUbicacionSeleccionada === ubicacion) ? (window.lastSubUbicacionSeleccionada || '') : '');
        data.proyecto = proyecto;
        data.ubicacion = ubicacion;
        data.subUbicacion = subUbicacion;
        let nombreArchivoBase = `${fechaFormateada} - Reporte de Supervisión - ${proyecto}`;
        if (ubicacion) nombreArchivoBase += ` - ${ubicacion}`;
        if (subUbicacion) nombreArchivoBase += ` - ${subUbicacion}`;
        const nombreArchivoFinal = `${nombreArchivoBase}.pdf`;
        const margin = 40;
        let yPosRef = { y: margin };

        const resumenCalidad = calcularResumenCalidadEnVivo(data);
        let hallazgosConfirmados = [];

        if (resumenCalidad.hallazgos.length > 0) {
            showLoadingOverlay("Preparando hallazgos...", `Detectamos ${resumenCalidad.hallazgos.length} hallazgo(s)...`);
            const hallazgosConFotos = await extraerHallazgosConFotos(resumenCalidad.hallazgos, data);
            hideLoadingOverlay();
            const resultadoReview = await confirmarHallazgosAntesDeGuardar(hallazgosConFotos, data, resumenCalidad);
            if (!resultadoReview) {
                return; // Usuario canceló
            }
            hallazgosConfirmados = resultadoReview;
            showLoadingOverlay("Generando PDF", "Escribiendo contenido...");
        } else {
            showLoadingOverlay("Generando PDF", "Escribiendo contenido...");
        }

        await addHeaderAndComments(doc, data, yPosRef, resumenCalidad);
        await generatePDFContent(doc, data, yPosRef);
        addPageFooters(doc);
        const pdfBlob = doc.output('blob');
        const pdfBase64 = await blobToBase64(pdfBlob);
        let contenidoColumnaD = "";
        const areasMultiples = data.paginasMultiplesActivas || [];
        let todosLosItems = [];
        const pagesSorted = [...paginasDisponibles].sort((a, b) => a.orden - b.orden);
        pagesSorted.forEach(pageConfig => {
            const areaKey = pageConfig.areaKey;
            if (!areaKey || !areasMultiples.includes(areaKey)) return;
            if (data.multipleData && data.multipleData[areaKey]) todosLosItems = todosLosItems.concat(data.multipleData[areaKey].map(item => item.numero));
        });
        if (todosLosItems.length > 0) contenidoColumnaD = todosLosItems.join('; ');
        const horaActual = (() => { const now = new Date(); return `${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}:${String(now.getSeconds()).padStart(2,'0')}`; })();

        const reporteIdActual = obtenerOCrearReporteIdSesion();
        const todos = await obtenerPendientes();
        const pendientePorIdEdit = editingPendingId
            ? todos.find(r => r.id === editingPendingId && r.estado === 'pendiente')
            : null;
        const sincronizadoPorIdEdit = editingPendingId
            ? todos.find(r => r.id === editingPendingId && r.estado === 'sincronizado')
            : null;
        const existentesPendientes = todos.filter(r => r.reporteId === reporteIdActual && r.estado === 'pendiente');
        const existentePendiente = pendientePorIdEdit || existentesPendientes[0] || null;
        const existenteSincronizado = sincronizadoPorIdEdit || todos.find(r => r.reporteId === reporteIdActual && r.estado === 'sincronizado');

        if (existenteSincronizado && !existentePendiente) {
            hideLoadingOverlay();
            const confirmar = await Swal.fire({
                icon: 'warning',
                title: 'Reporte ya sincronizado',
                html: `Este reporte ya fue <b>enviado con anterioridad y sincronizado</b> y no se puede modificar.<br><br>Si deseas, puedes guardarlo como un <b>nuevo reporte</b>.<br><br>¿Deseas enviarlo como nuevo?`,
                showCancelButton: true,
                confirmButtonText: 'Sí, enviar como nuevo',
                cancelButtonText: 'Cancelar',
                confirmButtonColor: '#f39c12',
                allowOutsideClick: false,
                allowEscapeKey: false
            });
            if (!confirmar.isConfirmed) {
                return;
            }
            showLoadingOverlay("Por favor espera un momento...", "");
            reporteIdSesion = generarReporteId();
            editingPendingId = null;
            editingPendingLabel = '';
            await saveSession();
        }

        const inicioRealMs = inicioSupervisionMs || data.inicioSupervisionMs || data.timestamp || null;
        const duracionMinCalc = inicioRealMs
            ? Math.max(0.1, Math.min(1440, Number(((Date.now() - inicioRealMs) / 60000).toFixed(1))))
            : null;
        const horaInicioFinal = horaInicioSupervision || data.horaInicioSupervision || (inicioRealMs ? formatearHoraHHMMSS(new Date(inicioRealMs)) : '');
        const gpsFinFinal = gpsFinSesion || data.gpsFinSesion || null;
        const gpsIniFinal = gpsInicioSesion || data.gpsInicioSesion || null;

        // Guardar instantánea editable (formulario + fotos) para permitir modificar mientras esté en Pendientes
        const snapshotImages = await recolectarImagenesDeSnapshot(data);
        const formSnapshot = JSON.parse(JSON.stringify(data));
        formSnapshot.reporteId = reporteIdSesion;
        formSnapshot.programacionId = programacionIdActual || formSnapshot.programacionId || '';
        formSnapshot.gpsInicioSesion = gpsIniFinal;
        formSnapshot.gpsFinSesion = gpsFinFinal;

        const reporteParaGuardar = {
            reporteId: reporteIdSesion,
            programacionId: programacionIdActual || '',
            supervisor: data.supervisor || '',
            proyecto, ubicacion, subUbicacion,
            fecha: data.fecha || fechaFormateada,
            hora: horaActual,
            horaInicio: horaInicioFinal,
            duracionMinutos: duracionMinCalc,
            gpsLat: gpsFinFinal ? gpsFinFinal.lat : null,
            gpsLng: gpsFinFinal ? gpsFinFinal.lng : null,
            gpsPrecisionM: gpsFinFinal ? gpsFinFinal.precisionM : null,
            gpsCapturadoEn: gpsFinFinal ? (gpsFinFinal.hora || horaActual) : '',
            gpsInicioLat: gpsIniFinal ? gpsIniFinal.lat : null,
            gpsInicioLng: gpsIniFinal ? gpsIniFinal.lng : null,
            gpsInicioPrecisionM: gpsIniFinal ? gpsIniFinal.precisionM : null,
            gpsObligatorioActivo: Boolean(geocercaObligatoriaPolitica && geocercaActiva),
            geocercaInicioOk: evalGeoInicio ? Boolean(evalGeoInicio.dentro) : null,
            geocercaInicioDistM: evalGeoInicio ? Number(evalGeoInicio.distanciaM) : null,
            geocercaFinOk: evalGeoFin ? Boolean(evalGeoFin.dentro) : null,
            geocercaFinDistM: evalGeoFin ? Number(evalGeoFin.distanciaM) : null,
            geocercaRadioM: geocercaActiva ? Number(geocercaActiva.radioM) : null,
            geocercaNivel: geocercaActiva ? String(geocercaActiva.nivel || '') : '',
            geocercaNombre: geocercaActiva ? String(geocercaActiva.nombre || '') : '',
            geocercaLat: geocercaActiva ? Number(geocercaActiva.lat) : null,
            geocercaLng: geocercaActiva ? Number(geocercaActiva.lng) : null,
            nombreArchivo: nombreArchivoFinal,
            pdfBase64: pdfBase64.split(',')[1],
            resumenExtra: contenidoColumnaD,
            puntaje: resumenCalidad.puntaje,
            totalHallazgos: hallazgosConfirmados.length,
            hallazgos: hallazgosConfirmados,
            formSnapshot,
            snapshotImages
        };

        const eraEdicionPendiente = Boolean(existentePendiente && !existenteSincronizado);
        if (eraEdicionPendiente) {
            reporteParaGuardar.id = existentePendiente.id;
            reporteParaGuardar.creadoEn = existentePendiente.creadoEn;
            reporteParaGuardar.actualizadoEn = Date.now();
            reporteParaGuardar.estado = 'pendiente';
            await actualizarReportePendiente(reporteParaGuardar);
            // Limpiar cualquier duplicado previo con el mismo reporteId si existiera
            if (existentesPendientes.length > 1) {
                for (let k = 0; k < existentesPendientes.length; k++) {
                    if (existentesPendientes[k].id !== existentePendiente.id) {
                        try { await borrarPendiente(existentesPendientes[k].id); } catch (e) {}
                    }
                }
            }
        } else {
            await guardarReportePendiente(reporteParaGuardar);
        }

        // Limpiar el formulario automáticamente una vez guardado en Pendientes
        await limpiarFormularioVisualYDatos();

        hideLoadingOverlay();
        const scoreBadgeHtml = resumenCalidad.puntaje !== null
            ? `<div class="mb-2 fw-bold" style="font-size:1.1rem; color:${resumenCalidad.puntaje >= 90 ? '#15803d' : (resumenCalidad.puntaje >= 75 ? '#b45309' : '#b91c1c')};">Porcentaje de Cumplimiento: ${resumenCalidad.puntaje.toFixed(1)}%</div>`
            : '';
        const hallazgosInfoHtml = hallazgosConfirmados.length > 0
            ? `<div class="small mb-2 text-danger fw-semibold"><i class="fas fa-exclamation-triangle me-1"></i>${hallazgosConfirmados.length} hallazgo(s) listos para seguimiento automático al sincronizar.</div>`
            : `<div class="small mb-2 text-success fw-semibold"><i class="fas fa-shield-alt me-1"></i>Sin hallazgos pendientes en esta inspección.</div>`;
        const shareImgBtnHtml = hallazgosConfirmados.length > 0
            ? `<div class="mt-2 mb-1"><button type="button" id="btn-compartir-evidencia-img" class="btn btn-sm btn-success rounded-pill px-3"><i class="fab fa-whatsapp me-1"></i>Compartir Evidencia (Imagen)</button></div>`
            : '';

        Swal.fire({
            title: eraEdicionPendiente ? '¡Reporte Actualizado!' : '¡Reporte Guardado!',
            html: `<div class="text-center">${scoreBadgeHtml}${hallazgosInfoHtml}<p class="mb-1">${eraEdicionPendiente ? 'Los cambios reemplazaron el reporte pendiente.' : 'El reporte está listo y se enviará una vez se sincronice.'}</p>${shareImgBtnHtml}<p class="small text-muted mt-2 mb-0">El formulario se limpió automáticamente. Si necesitas hacer cambios, podrás modificarlo desde Pendientes antes de sincronizar.</p></div>`,
            icon: 'success', allowOutsideClick: false, showCloseButton: true,
            confirmButtonText: '<i class="fas fa-list-ul me-2"></i> Ver Pendientes',
            confirmButtonColor: '#2c3e50',
            showCancelButton: false,
            didOpen: () => {
                const btnShareImg = document.getElementById('btn-compartir-evidencia-img');
                if (btnShareImg) {
                    btnShareImg.addEventListener('click', () => {
                        compartirEvidenciasReporteComoImagen(reporteParaGuardar, hallazgosConfirmados, btnShareImg);
                    });
                }
            }
        }).then((result) => {
            if (result.isConfirmed) { renderizarModalPendientes(); $('#modalSync').modal('show'); }
        });
    } catch (error) {
        hideLoadingOverlay();
        console.error("Error al guardar PDF:", error);
        Swal.fire('Error', 'No se pudo guardar el reporte localmente: ' + (error?.message || error), 'error');
    } finally {
        enviandoSupervision = false;
        hideLoadingOverlay();
        if ($btnEnviar.length) {
            $btnEnviar.prop('disabled', false).html(originalBtnHtml);
        }
    }
}


function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
    });
}

// =========================================================================
// AUXILIARES
// =========================================================================

function updateFloatingButtonVisibility() {
    $('#btn-camara-flotante').hide();
}

function showLoadingOverlay(message = "Por favor espera un momento...", subMessage = "") {
    const overlay = document.getElementById('overlay');
    const loadingMessage = document.getElementById('loadingMessage');
    if (loadingMessage) {
        const h4 = loadingMessage.querySelector('h4');
        const p = loadingMessage.querySelector('p');
        if (h4) h4.textContent = "Por favor espera un momento...";
        const detalle = subMessage || (message && message !== "Por favor espera un momento..." ? message : "");
        if (p) {
            if (detalle) { p.textContent = detalle; p.style.display = 'block'; }
            else { p.textContent = ''; p.style.display = 'none'; }
        }
    }
    overlay.style.display = 'flex';
}

function hideLoadingOverlay() { document.getElementById('overlay').style.display = 'none'; }

// =========================================================================
// SINCRONIZACIÓN
// =========================================================================

function guardarReportePendiente(datosReporte) {
    return new Promise((resolve, reject) => {
        if (!db) return reject('DB no inicializada');
        const tx = db.transaction([STORE_PENDING], 'readwrite');
        datosReporte.creadoEn = new Date().getTime();
        datosReporte.estado = 'pendiente';
        tx.objectStore(STORE_PENDING).add(datosReporte);
        tx.oncomplete = () => { actualizarContadorPendientes(); resolve(); };
        tx.onerror = (e) => reject(e.target.error);
        tx.onabort = (e) => reject(e.target.error);
    });
}

function actualizarReportePendiente(datosReporte) {
    return new Promise((resolve, reject) => {
        if (!db) return reject('DB no inicializada');
        const tx = db.transaction([STORE_PENDING], 'readwrite');
        tx.objectStore(STORE_PENDING).put(datosReporte);
        tx.oncomplete = () => { actualizarContadorPendientes(); resolve(); };
        tx.onerror = (e) => reject(e.target.error);
        tx.onabort = (e) => reject(e.target.error);
    });
}

function marcarComoSincronizado(id, extra = null) {
    return new Promise((resolve, reject) => {
        const tx = db.transaction([STORE_PENDING], 'readwrite');
        const store = tx.objectStore(STORE_PENDING);
        const getRequest = store.get(id);
        getRequest.onsuccess = () => {
            const data = getRequest.result;
            if (data) {
                data.estado = 'sincronizado';
                data.sincronizadoEn = new Date().getTime();
                // Una vez sincronizado ya no es editable: liberar snapshot e imágenes locales
                delete data.formSnapshot;
                delete data.snapshotImages;
                delete data.driveSyncOk;
                delete data.drivePdfUrl;
                delete data.driveHallazgosDetalle;
                if (extra && typeof extra === 'object') {
                    if (extra.reporteId) data.reporteId = extra.reporteId;
                    if (extra.pdfUrl) data.pdfUrl = extra.pdfUrl;
                }
                store.put(data);
            }
        };
        tx.oncomplete = () => { actualizarContadorPendientes(); resolve(); };
        tx.onerror = (e) => reject(e);
        tx.onabort = (e) => reject(e);
    });
}

function obtenerPendientes() {
    return new Promise((resolve, reject) => {
        if (!db) return resolve([]);
        const tx = db.transaction([STORE_PENDING], 'readonly');
        const request = tx.objectStore(STORE_PENDING).getAll();
        request.onsuccess = () => resolve(request.result || []);
        request.onerror = () => reject([]);
    });
}

function borrarPendiente(id) {
    return new Promise((resolve, reject) => {
        if (!db) return resolve();
        const tx = db.transaction([STORE_PENDING], 'readwrite');
        tx.objectStore(STORE_PENDING).delete(id);
        tx.oncomplete = () => { actualizarContadorPendientes(); resolve(); };
        tx.onerror = (e) => reject(e);
        tx.onabort = (e) => reject(e);
    });
}

async function actualizarContadorPendientes() {
    try {
        const todos = await obtenerPendientes();
        const pendientes = todos.filter(r => r.estado === 'pendiente').length;
        $('#badge-pendientes').text(pendientes);
        if (pendientes === 0) $('#badge-pendientes').hide(); else $('#badge-pendientes').show();
    } catch (e) {}
}

async function renderizarModalPendientes() {
    const mySeq = ++renderPendientesSeq;
    const todosLosRegistros = await obtenerPendientes();
    if (mySeq !== renderPendientesSeq) return;
    const pendientes = todosLosRegistros.filter(r => r.estado === 'pendiente').sort((a, b) => b.creadoEn - a.creadoEn);
    const sincronizados = todosLosRegistros.filter(r => r.estado === 'sincronizado').sort((a, b) => b.sincronizadoEn - a.sincronizadoEn);
    const $listaPendientes = $('#lista-pendientes');
    const $listaSincronizados = $('#lista-sincronizados');
    const $badgeTab = $('#badge-tab-pendientes');
    $listaPendientes.empty(); $listaSincronizados.empty();
    $('#check-all-pendientes').prop('checked', false);
    $('#check-all-sincronizados').prop('checked', false);
    actualizarBotonesSeleccion();
    if (pendientes.length > 0) $badgeTab.text(pendientes.length).show(); else $badgeTab.hide();
    if (pendientes.length === 0) $listaPendientes.html('<div class="text-center p-4 text-muted small">No hay reportes pendientes.</div>');
    else {
        pendientes.forEach(reporte => {
            const fechaObj = new Date(reporte.creadoEn);
            const fechaStr = fechaObj.toLocaleDateString() + ' ' + fechaObj.toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'});
            $listaPendientes.append(`
                <div class="list-group-item d-flex align-items-center" id="row-reporte-${reporte.id}">
                    <div class="me-2 checkbox-container"><input class="form-check-input check-pendiente fs-5" type="checkbox" value="${reporte.id}"></div>
                    <div class="flex-grow-1 overflow-hidden me-2">
                        <h6 class="mb-0 fw-bold text-dark text-truncate">${reporte.proyecto}${reporte.ubicacion ? ' - ' + reporte.ubicacion : ''}${reporte.subUbicacion ? ' - ' + reporte.subUbicacion : ''}</h6>
                        <small class="text-muted d-block"><i class="far fa-calendar-alt me-1"></i>${fechaStr}</small>
                        <span class="badge bg-warning text-dark rounded-pill mt-1" style="font-size: 0.7rem;">Pendiente</span>
                    </div>
                    <div class="status-wrapper ms-auto" style="display:none;"></div>
                    <div class="action-buttons ms-auto d-flex gap-1">
                        ${reporte.formSnapshot ? `<button class="btn btn-sm btn-outline-warning btn-editar-pendiente" data-id="${reporte.id}" title="Modificar reporte"><i class="fas fa-pen"></i></button>` : ''}
                        <button class="btn btn-sm btn-outline-primary btn-ver-pdf" data-id="${reporte.id}" title="Ver PDF"><i class="fas fa-eye"></i></button>
                        <button class="btn btn-sm btn-outline-success btn-share-pdf" data-id="${reporte.id}" title="Compartir"><i class="fas fa-share-alt"></i></button>
                        <button class="btn btn-sm btn-outline-danger btn-delete-registro" data-id="${reporte.id}" title="Eliminar"><i class="fas fa-trash"></i></button>
                    </div>
                </div>
            `);
        });
    }
    if (sincronizados.length === 0) $listaSincronizados.html('<div class="text-center p-4 text-muted small">Historial vacío.</div>');
    else {
        sincronizados.forEach(reporte => {
            const fechaObj = new Date(reporte.sincronizadoEn || reporte.creadoEn);
            const fechaStr = fechaObj.toLocaleDateString() + ' ' + fechaObj.toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'});
            $listaSincronizados.append(`
                <div class="list-group-item d-flex align-items-center" id="row-reporte-${reporte.id}">
                    <div class="me-2 checkbox-container"><input class="form-check-input check-sincronizado fs-5" type="checkbox" value="${reporte.id}"></div>
                    <div class="flex-grow-1 overflow-hidden me-2">
                        <h6 class="mb-0 text-dark text-truncate">${reporte.proyecto}${reporte.ubicacion ? ' - ' + reporte.ubicacion : ''}${reporte.subUbicacion ? ' - ' + reporte.subUbicacion : ''}</h6>
                        <small class="text-success d-block"><i class="fas fa-check-double me-1"></i>${fechaStr}</small>
                    </div>
                    <div class="status-wrapper ms-auto" style="display:none;"></div>
                    <div class="action-buttons ms-auto d-flex gap-1">
                        <button class="btn btn-sm btn-outline-primary btn-ver-pdf" data-id="${reporte.id}" title="Ver PDF"><i class="fas fa-eye"></i></button>
                        <button class="btn btn-sm btn-outline-success btn-share-pdf" data-id="${reporte.id}" title="Compartir"><i class="fas fa-share-alt"></i></button>
                        <button class="btn btn-sm btn-outline-danger btn-delete-registro" data-id="${reporte.id}" title="Eliminar Historial"><i class="fas fa-trash"></i></button>
                    </div>
                </div>
            `);
        });
    }
}

function actualizarBotonesSeleccion() {
    const pendSeleccionados = $('.check-pendiente:checked').length;
    const sincSeleccionados = $('.check-sincronizado:checked').length;
    $('#btn-sincronizar-seleccionados').prop('disabled', pendSeleccionados === 0);
    $('#btn-delete-pendientes-sel').prop('disabled', pendSeleccionados === 0);
    $('#btn-delete-sincronizados-sel').prop('disabled', sincSeleccionados === 0);
}

async function procesarColaDeEnvio(listaDeReportes) {
    if (listaDeReportes.length === 0) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        Swal.fire({
            icon: 'info',
            title: 'Sin conexión a internet',
            text: 'Tus reportes permanecen guardados de forma segura en Pendientes. Cuando recuperes señal o Wi-Fi, vuelve a presionar Sincronizar.',
            confirmButtonColor: '#2563eb'
        });
        return;
    }
    const $btnPendientes = $('#btn-sincronizar-seleccionados');
    const originalHtmlPendientes = $btnPendientes.html();
    window.isSyncing = true;
    $('#modalSync').find('input, button, select, textarea').prop('disabled', true);
    $('#modalSync .btn-close').hide();
    $btnPendientes.hide();
    $('#btn-delete-pendientes-sel, #btn-delete-sincronizados-sel').hide();
    $('#check-all-pendientes, #check-all-sincronizados').prop('disabled', true);
    $('label[for="check-all-pendientes"], label[for="check-all-sincronizados"]').css('opacity', '0.5');
    $('#lista-pendientes .action-buttons, #lista-sincronizados .action-buttons').addClass('d-none');
    $('#lista-pendientes .checkbox-container, #lista-sincronizados .checkbox-container').addClass('d-none');
    $btnPendientes.show().html('<i class="fas fa-spinner fa-spin me-2"></i> Procesando...');

    // Evitar que la pantalla del celular se apague o el usuario cierre la pestaña en medio de la subida
    let wakeLockSentinel = null;
    try {
        if (navigator.wakeLock && typeof navigator.wakeLock.request === 'function') {
            wakeLockSentinel = await navigator.wakeLock.request('screen');
        }
    } catch (_) { wakeLockSentinel = null; }
    const onBeforeUnloadSync = (ev) => {
        if (!window.isSyncing) return;
        ev.preventDefault();
        ev.returnValue = 'Hay reportes sincronizándose. Si sales ahora, el envío se interrumpirá.';
        return ev.returnValue;
    };
    window.addEventListener('beforeunload', onBeforeUnloadSync);

    let errores = 0, exitos = 0;
    const erroresDetalles = [];
    const SCRIPT_URL = window.PIBRISA_ENDPOINTS.SUPERVISION_ENVIAR;
    const normTxtMatch = (v) => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase().replace(/\s+/g, ' ');

    try {
        for (const reporte of listaDeReportes) {
            const $row = $(`#row-reporte-${reporte.id}`);
            const $status = $row.find('.status-wrapper');
            $row.find('.action-buttons').addClass('d-none');
            $row.find('.checkbox-container').addClass('d-none');
            $row.find('.sync-error-detail').remove();
            $status.html('<span class="badge bg-info text-dark"><i class="fas fa-spinner fa-spin"></i> 1/2 Subiendo PDF...</span>').fadeIn();
            if ($row.length) $row[0].scrollIntoView({ behavior: 'smooth', block: 'center' });
            try {
                // Pre-validación: confirmar sesión de Firebase antes de subir archivos a Drive/Sheets
                if (!window.SUPERVISION_FB || typeof window.SUPERVISION_FB.guardarReporteYHallazgos !== 'function') {
                    throw new Error('El módulo de Firebase no está listo. Recarga la página e intenta nuevamente.');
                }
                if (window.SUPERVISION_AUTH && typeof window.SUPERVISION_AUTH.ensureFirebaseSession === 'function') {
                    await window.SUPERVISION_AUTH.ensureFirebaseSession().catch(() => null);
                }

                // Garantizar un reporteId estable y persistido localmente antes de subir (evita duplicados en reintentos)
                const reporteIdFinal = String(reporte.reporteId || '').trim() || generarReporteId();
                if (reporte.reporteId !== reporteIdFinal) {
                    reporte.reporteId = reporteIdFinal;
                    try { await actualizarReportePendiente(reporte); } catch (_) {}
                }

                // Normalizar fechaIso (YYYY-MM-DD) para guardar en la nube
                const rawF = String(reporte.fecha || '').trim();
                let fechaIsoFb = '';
                const mDm = rawF.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
                if (mDm) {
                    fechaIsoFb = `${mDm[3]}-${mDm[2].padStart(2, '0')}-${mDm[1].padStart(2, '0')}`;
                } else if (/^\d{4}-\d{2}-\d{2}/.test(rawF)) {
                    fechaIsoFb = rawF.slice(0, 10);
                } else {
                    const hoyNow = new Date();
                    fechaIsoFb = `${hoyNow.getFullYear()}-${String(hoyNow.getMonth() + 1).padStart(2, '0')}-${String(hoyNow.getDate()).padStart(2, '0')}`;
                }

                // =========================================================================
                // PASO 1 (OBLIGATORIO PRIMERO): Subir PDF + registro a Google Drive / Sheets
                // Nunca se escribe en Firebase si Google Sheets/Drive no confirmó con enlace PDF.
                // =========================================================================
                let pdfUrlFinal = '';
                let listaFotosDrive = [];
                let hallazgosCreadosDriveCount = 0;

                if (reporte.driveSyncOk && /^https?:\/\//i.test(String(reporte.drivePdfUrl || '').trim())) {
                    // Reintento inteligente: Drive/Sheets ya confirmó en un intento anterior; completar solo Firebase
                    pdfUrlFinal = String(reporte.drivePdfUrl).trim();
                    listaFotosDrive = Array.isArray(reporte.driveHallazgosDetalle) ? reporte.driveHallazgosDetalle : [];
                    hallazgosCreadosDriveCount = listaFotosDrive.length;
                } else {
                    const requestData = {
                        action: 'enviarReporte',
                        reporteId: reporteIdFinal,
                        supervisor: reporte.supervisor || '',
                        proyecto: reporte.proyecto,
                        ubicacion: reporte.ubicacion,
                        subUbicacion: reporte.subUbicacion || '',
                        fecha: reporte.fecha,
                        hora: reporte.hora || '',
                        nombreArchivo: reporte.nombreArchivo,
                        pdfBase64: reporte.pdfBase64,
                        resumenExtra: reporte.resumenExtra,
                        puntaje: reporte.puntaje !== undefined && reporte.puntaje !== null ? reporte.puntaje : '',
                        totalHallazgos: reporte.totalHallazgos !== undefined ? reporte.totalHallazgos : (Array.isArray(reporte.hallazgos) ? reporte.hallazgos.length : 0),
                        hallazgos: Array.isArray(reporte.hallazgos) ? reporte.hallazgos : []
                    };

                    let jsonResp = null;
                    let driveUploadOk = false;
                    let ultimoErrorDrive = 'Sin respuesta del servidor de archivos';

                    for (let intentoDrive = 1; intentoDrive <= 3; intentoDrive++) {
                        if (intentoDrive > 1) {
                            $status.html(`<span class="badge bg-warning text-dark"><i class="fas fa-spinner fa-spin"></i> Reintento ${intentoDrive}/3...</span>`);
                        }
                        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
                        const timeoutId = controller ? setTimeout(() => controller.abort(), 120000) : null;
                        try {
                            const resp = await fetch(SCRIPT_URL, {
                                method: 'POST',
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
                            const urlDevuelta = String((parsed && (parsed.pdfUrl || parsed.fileUrl || parsed.url)) || '').trim();
                            if (parsed && (parsed.success === true || parsed.duplicado === true) && /^https?:\/\//i.test(urlDevuelta)) {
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
                            console.warn(`Intento ${intentoDrive}/3 de subida a Google Drive/Sheets falló:`, ultimoErrorDrive);
                            if (intentoDrive < 3) {
                                await new Promise(r => setTimeout(r, intentoDrive * 2000));
                            }
                        } finally {
                            if (timeoutId) clearTimeout(timeoutId);
                        }
                    }

                    if (!driveUploadOk || !pdfUrlFinal) {
                        throw new Error(`No se guardó en Google Sheets/Drive (${ultimoErrorDrive}). Permanece en Pendientes.`);
                    }

                    listaFotosDrive = Array.isArray(jsonResp && jsonResp.hallazgosDetalle)
                        ? jsonResp.hallazgosDetalle
                        : (Array.isArray(jsonResp && jsonResp.hallazgos) ? jsonResp.hallazgos : []);
                    hallazgosCreadosDriveCount = Number((jsonResp && jsonResp.hallazgosCreados) || listaFotosDrive.length || 0);

                    // Checkpoint local seguro: si Firebase falla o se corta la señal tras subir a Drive, el próximo reintento ya tiene la URL
                    reporte.driveSyncOk = true;
                    reporte.drivePdfUrl = pdfUrlFinal;
                    reporte.driveHallazgosDetalle = listaFotosDrive;
                    try { await actualizarReportePendiente(reporte); } catch (_) {}
                }

                // =========================================================================
                // PASO 2: Guardar en Firebase YA CON EL ENLACE DEL PDF Y FOTOS ANTES
                // =========================================================================
                $status.html('<span class="badge bg-primary"><i class="fas fa-spinner fa-spin"></i> 2/2 Guardando registro...</span>');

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
                        if (match && /^https?:\/\//i.test(String(match.fotoAntesUrl || '').trim())) {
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
                    console.warn('Reintentando registro en nube tras refrescar sesión:', fbErr);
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

                // Si el documento ya existía en Firebase (p.ej. recuperación de un reporte previo sin enlace), garantizar que quede con URL y fotos Antes
                if (fbRes.alreadyExisted) {
                    if (pdfUrlFinal && typeof window.SUPERVISION_FB.actualizarUrlReporte === 'function') {
                        let urlOk = await window.SUPERVISION_FB.actualizarUrlReporte(fbRes.reporteId, pdfUrlFinal);
                        if (!urlOk) {
                            await window.SUPERVISION_FB.refrescarTokenSesion?.().catch(() => null);
                            urlOk = await window.SUPERVISION_FB.actualizarUrlReporte(fbRes.reporteId, pdfUrlFinal);
                        }
                        if (!urlOk) {
                            throw new Error('No se pudo enlazar el PDF en Firebase. Intenta sincronizar nuevamente.');
                        }
                    }
                    if (listaFotosDrive.length && typeof window.SUPERVISION_FB.actualizarFotosHallazgosDesdeDrive === 'function') {
                        await window.SUPERVISION_FB.actualizarFotosHallazgosDesdeDrive(
                            listaFotosDrive,
                            fbRes.hallazgoIds || [],
                            hallazgosOrig
                        );
                    }
                }

                let hallazgosCreadosMsg = '';
                const cantH = (fbRes && fbRes.hallazgoIds && fbRes.hallazgoIds.length) || hallazgosCreadosDriveCount || 0;
                if (cantH > 0) {
                    hallazgosCreadosMsg = ` (+${cantH} hallazgo${cantH > 1 ? 's' : ''})`;
                }
                await marcarComoSincronizado(reporte.id, {
                    reporteId: fbRes.reporteId || reporteIdFinal,
                    pdfUrl: pdfUrlFinal
                });
                $status.html(`<span class="badge bg-success"><i class="fas fa-check"></i> Enviado${hallazgosCreadosMsg}</span>`);
                $row.addClass('list-group-item-success');
                exitos++;
            } catch (error) {
                console.error('Error subiendo reporte:', error);
                const errDetalle = String((error && error.message) || 'Error al sincronizar').slice(0, 220);
                erroresDetalles.push(`${reporte.proyecto || 'Reporte'}: ${errDetalle}`);
                $status.html(`<span class="badge bg-danger"><i class="fas fa-times"></i> Error — Reintentar</span>`);
                if ($row.length) {
                    const $errBox = $('<div class="sync-error-detail small text-danger mt-1 w-100"></div>').text(errDetalle);
                    $row.append($errBox);
                }
                errores++;
            }
            await new Promise(r => setTimeout(r, 500));
        }
        if (errores === 0) {
            await Swal.fire({ icon: 'success', title: 'Proceso Completado', text: `Se enviaron ${exitos} reporte(s) correctamente a Google Sheets, Drive y la nube.`, timer: 1800, showConfirmButton: false, allowOutsideClick: false, allowEscapeKey: false });
        } else {
            const detalleResumen = erroresDetalles.slice(0, 3).join('\n');
            await Swal.fire({
                title: 'Atención: algunos reportes no se enviaron',
                text: `Enviados: ${exitos}. Con error (permanecen en Pendientes): ${errores}.\n\nDetalle: ${detalleResumen}\n\nVerifica tu conexión y vuelve a presionar Sincronizar sin cerrar la pantalla.`,
                icon: 'warning',
                allowOutsideClick: false,
                allowEscapeKey: false
            });
        }
    } catch (e) {
        console.error('Error global en procesamiento de cola:', e);
        await Swal.fire('Error', 'Hubo un problema procesando la cola.', 'error');
    } finally {
        window.removeEventListener('beforeunload', onBeforeUnloadSync);
        try { if (wakeLockSentinel) await wakeLockSentinel.release(); } catch (_) {}
        $btnPendientes.html(originalHtmlPendientes);
        await renderizarModalPendientes();
        $('#modalSync').find('input, button, select, textarea').prop('disabled', false);
        $('#modalSync .btn-close').fadeIn();
        $('#btn-sincronizar-seleccionados').fadeIn();
        $('#btn-delete-pendientes-sel, #btn-delete-sincronizados-sel').fadeIn();
        $('#check-all-pendientes, #check-all-sincronizados').prop('disabled', false);
        $('label[for="check-all-pendientes"], label[for="check-all-sincronizados"]').css('opacity', '1');
        actualizarBotonesSeleccion();
        window.isSyncing = false;
    }
}
function confirmarNuevoReporte() {
    Swal.fire({
        title: '¿Iniciar nuevo reporte?', text: "Esto borrará todo el formulario actual. Si ya generaste el PDF, es seguro continuar.",
        icon: 'question', showCancelButton: true, confirmButtonText: 'Sí, empezar de cero', cancelButtonText: 'Cancelar',
        confirmButtonColor: '#2ecc71', cancelButtonColor: '#7f8c8d'
    }).then(async (result) => { if (result.isConfirmed) { await clearSession(); window.location.reload(); } });
}

async function eliminarRegistrosSeleccionados(claseCheckbox) {
    const ids = [];
    $(`.${claseCheckbox}:checked`).each(function() { ids.push(parseInt($(this).val())); });
    if (ids.length === 0) return;
    Swal.fire({
        title: '¿Eliminar seleccionados?', text: `Se eliminarán ${ids.length} registros permanentemente.`,
        icon: 'warning', showCancelButton: true, confirmButtonColor: '#d33',
        confirmButtonText: 'Sí, eliminar', cancelButtonText: 'Cancelar'
    }).then(async (result) => {
        if (result.isConfirmed) {
            for (const id of ids) {
                await borrarPendiente(id);
                if (editingPendingId && editingPendingId === id) {
                    editingPendingId = null;
                    editingPendingLabel = '';
                    actualizarBannerEdicionPendiente();
                }
            }
            await renderizarModalPendientes();
            Swal.fire('Eliminados', 'Los registros han sido borrados.', 'success');
        }
    });
}

// =========================================================================
// PREVIEW PDF + ZOOM + COMPARTIR
// =========================================================================

function base64ToBlob(base64, type = 'application/pdf') {
    const binStr = atob(base64);
    const len = binStr.length;
    const arr = new Uint8Array(len);
    for (let i = 0; i < len; i++) arr[i] = binStr.charCodeAt(i);
    return new Blob([arr], { type });
}

pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.4.120/pdf.worker.min.js';

$(document).on('click', '.btn-ver-pdf', async function(e) {
    e.stopPropagation();
    const id = parseInt($(this).data('id'));
    if (!db) { Swal.fire('Error', 'Base de datos no inicializada', 'error'); return; }
    const btn = $(this);
    const originalHtml = btn.html();
    btn.html('<i class="fas fa-spinner fa-spin"></i>').prop('disabled', true);
    try {
        const tx = db.transaction([STORE_PENDING], 'readonly');
        const request = tx.objectStore(STORE_PENDING).get(id);
        request.onsuccess = async function() {
            const data = request.result;
            if (data && data.pdfBase64) {
                const container = document.getElementById('pdf-render-container');
                container.innerHTML = '';
                $('#modalPdfPreview').modal('show');
                const pdfData = atob(data.pdfBase64);
                try {
                    const loadingTask = pdfjsLib.getDocument({data: pdfData});
                    const pdf = await loadingTask.promise;
                    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
                        const page = await pdf.getPage(pageNum);
                        const vpO = page.getViewport({scale: 1});
                        const containerWidth = container.clientWidth || window.innerWidth;
                        const desiredWidth = containerWidth - 20;
                        const visualScale = desiredWidth / vpO.width;
                        const pixelRatio = (window.devicePixelRatio || 1) * 1.5;
                        const viewport = page.getViewport({scale: visualScale * pixelRatio});
                        const canvas = document.createElement('canvas');
                        const context = canvas.getContext('2d');
                        canvas.height = viewport.height; canvas.width = viewport.width;
                        canvas.style.width = "100%"; canvas.style.maxWidth = `${desiredWidth}px`;
                        canvas.style.height = "auto"; canvas.style.marginBottom = "20px";
                        canvas.style.boxShadow = "0 4px 10px rgba(0,0,0,0.3)";
                        canvas.style.borderRadius = "4px";
                        container.appendChild(canvas);
                        await page.render({ canvasContext: context, viewport }).promise;
                    }
                } catch (renderError) { Swal.fire('Error Visualización', 'No se pudo renderizar el PDF.', 'error'); }
            } else Swal.fire('Error', 'No se encontró el PDF.', 'error');
            btn.html(originalHtml).prop('disabled', false);
        };
        request.onerror = function() { Swal.fire('Error', 'Error al leer DB.', 'error'); btn.html(originalHtml).prop('disabled', false); };
    } catch (error) { btn.html(originalHtml).prop('disabled', false); }
});

$('#modalPdfPreview').on('hidden.bs.modal', function() { document.getElementById('pdf-render-container').innerHTML = ''; });

let pdfZoomLevel = 1, pdfInitialDistance = 0, pdfLastZoomLevel = 1;
let pdfPanX = 0, pdfPanStartX = 0, pdfPanStartY = 0, isHorizontalMove = false;

$('#modalPdfPreview').on('shown.bs.modal', function() {
    const c = document.getElementById('pdf-render-container');
    pdfZoomLevel = 1; pdfPanX = 0;
    c.style.transform = `translate(0px, 0px) scale(1)`;
    c.style.transformOrigin = `top center`;
    c.style.marginBottom = '0';
    c.addEventListener('touchstart', handlePdfTouchStart, { passive: false });
    c.addEventListener('touchmove', handlePdfTouchMove, { passive: false });
    c.addEventListener('touchend', handlePdfTouchEnd, { passive: false });
});
$('#modalPdfPreview').on('hidden.bs.modal', function() {
    const c = document.getElementById('pdf-render-container');
    c.removeEventListener('touchstart', handlePdfTouchStart);
    c.removeEventListener('touchmove', handlePdfTouchMove);
    c.removeEventListener('touchend', handlePdfTouchEnd);
});
function handlePdfTouchStart(e) {
    if (e.touches.length === 1) { pdfPanStartX = e.touches[0].clientX - pdfPanX; pdfPanStartY = e.touches[0].clientY; isHorizontalMove = false; }
    if (e.touches.length === 2) { pdfInitialDistance = getPinchDistance(e.touches[0], e.touches[1]); pdfLastZoomLevel = pdfZoomLevel; }
}
function handlePdfTouchMove(e) {
    const c = document.getElementById('pdf-render-container');
    if (e.touches.length === 1 && pdfZoomLevel > 1) {
        const currentY = e.touches[0].clientY;
        const diffX = Math.abs((e.touches[0].clientX - pdfPanX) - pdfPanStartX);
        const diffY = Math.abs(currentY - pdfPanStartY);
        if (!isHorizontalMove && diffX > diffY && diffX > 5) isHorizontalMove = true;
        if (isHorizontalMove) { e.preventDefault(); pdfPanX = e.touches[0].clientX - pdfPanStartX; updateTransform(c); }
    }
    if (e.touches.length === 2) {
        e.preventDefault();
        const currentDistance = getPinchDistance(e.touches[0], e.touches[1]);
        if (pdfInitialDistance > 0) {
            const r = currentDistance / pdfInitialDistance;
            pdfZoomLevel = Math.max(1, Math.min(4, pdfLastZoomLevel * r));
            if (pdfZoomLevel === 1) pdfPanX = 0;
            updateTransform(c);
            c.style.marginBottom = pdfZoomLevel > 1 ? `${(pdfZoomLevel - 1) * 60}%` : '0';
        }
    }
}
function handlePdfTouchEnd(e) { if (e.touches.length < 2) pdfInitialDistance = 0; }
function updateTransform(c) { c.style.transform = `translate(${pdfPanX}px, 0px) scale(${pdfZoomLevel})`; }
if (typeof getPinchDistance !== 'function') {
    function getPinchDistance(t1, t2) { const dx = t1.clientX - t2.clientX; const dy = t1.clientY - t2.clientY; return Math.sqrt(dx * dx + dy * dy); }
}

$(document).on('click', '.btn-share-pdf', async function(e) {
    e.stopPropagation();
    const id = parseInt($(this).data('id'));
    if (!db) return;
    const btn = $(this);
    const originalHtml = btn.html();
    btn.html('<i class="fas fa-spinner fa-spin"></i>').prop('disabled', true);
    try {
        const tx = db.transaction([STORE_PENDING], 'readonly');
        const request = tx.objectStore(STORE_PENDING).get(id);
        request.onsuccess = async function() {
            const data = request.result;
            if (data && data.pdfBase64) {
                const blob = base64ToBlob(data.pdfBase64, 'application/pdf');
                const file = new File([blob], data.nombreArchivo || "reporte.pdf", { type: "application/pdf" });
                if (navigator.canShare && navigator.canShare({ files: [file] })) {
                    try { await navigator.share({ files: [file], title: 'Reporte de Supervisión', text: `Adjunto reporte de ${data.proyecto} - ${data.ubicacion}` }); }
                    catch (error) { if (error.name !== 'AbortError') Swal.fire('Error', 'No se pudo compartir.', 'error'); }
                } else {
                    const link = document.createElement('a');
                    link.href = URL.createObjectURL(blob);
                    link.download = data.nombreArchivo;
                    link.click();
                    Swal.fire('Descargando', 'Tu dispositivo no soporta compartir directo, se descargará el archivo.', 'info');
                }
            }
            btn.html(originalHtml).prop('disabled', false);
        };
    } catch (error) { btn.html(originalHtml).prop('disabled', false); }
});

// =========================================================================
// BOTÓN FLOTANTE + MODALES
// =========================================================================

$('#modalSync, #modalPdfPreview, #modalConfig').on('show.bs.modal', function() { $('#btn-camara-flotante').hide(); });
$('#modalSync, #modalPdfPreview, #modalConfig').on('hidden.bs.modal', function() {
    if ($('.modal.show').length > 0) $('#btn-camara-flotante').hide();
    else updateFloatingButtonVisibility();
});

$('#modalSync').on('hide.bs.modal', function(e) { if (window.isSyncing) { e.preventDefault(); return false; } });

async function sincronizarTodo() {
    const todos = await obtenerPendientes();
    const listaPendientes = todos.filter(r => r.estado === 'pendiente');
    if (listaPendientes.length === 0) { Swal.fire('Nada pendiente', 'No hay registros pendientes para enviar.', 'info'); return; }
    await procesarColaDeEnvio(listaPendientes);
}

// =========================================================================
// CALIFICACIÓN EN VIVO, ANOTACIÓN DE FOTOS, HALLAZGOS Y PREFILL POR URL
// =========================================================================

function updateImageInDB(id, base64Data) {
    return new Promise((resolve, reject) => {
        if (!db) return reject('DB no inicializada');
        const tx = db.transaction([STORE_NAME], 'readwrite');
        const request = tx.objectStore(STORE_NAME).put({ id: id, image: base64Data });
        request.onsuccess = () => resolve();
        request.onerror = (e) => reject(e.target.error);
    });
}

function calcularResumenCalidadEnVivo(dataOpt = null) {
    let cumple = 0;
    let noCumple = 0;
    const hallazgos = [];
    const pagesSorted = [...paginasDisponibles].sort((a, b) => a.orden - b.orden);

    for (const pageConfig of pagesSorted) {
        if (!pageConfig.areaKey || !QUESTIONS_CONFIG[pageConfig.areaKey]) continue;
        const { areaKey, titulo, tipo } = pageConfig;
        const preguntas = QUESTIONS_CONFIG[areaKey];

        let areaActiva = false;
        if (dataOpt) {
            areaActiva = !!(dataOpt.toggles && dataOpt.toggles[`calificar-${areaKey}`] === 'si');
        } else {
            areaActiva = $(`[name="calificar-${areaKey}"]:checked`).val() === 'si';
        }
        if (!areaActiva) continue;

        const esMultipleActiva = tipo === 'multiple' && (
            dataOpt
                ? (Array.isArray(dataOpt.paginasMultiplesActivas) && dataOpt.paginasMultiplesActivas.includes(areaKey))
                : esPaginaMultipleActiva(pageConfig)
        );

        if (esMultipleActiva) {
            const lista = dataOpt
                ? ((dataOpt.multipleData && dataOpt.multipleData[areaKey]) || [])
                : (multipleData[areaKey] || []);
            lista.forEach((item) => {
                const resps = item.respuestas || [];
                const obss = item.observaciones || [];
                preguntas.forEach((q, idx) => {
                    const ans = resps[idx];
                    if (ans === 'C') cumple++;
                    else if (ans === 'NC') {
                        noCumple++;
                        const fotoIds = (item.fotosPorPregunta && typeof item.fotosPorPregunta === 'object')
                            ? (Array.isArray(item.fotosPorPregunta[idx]) ? item.fotosPorPregunta[idx] : [])
                            : (Array.isArray(item.fotos) ? item.fotos : []);
                        hallazgos.push({
                            area: `${titulo} — ${item.numero}`,
                            areaKey,
                            pregunta: q,
                            observacion: obss[idx] || '',
                            fotoIds
                        });
                    }
                });
            });
        } else {
            preguntas.forEach((q, idx) => {
                const name = getQuestionName(areaKey, idx);
                const ans = dataOpt
                    ? (dataOpt.radios ? dataOpt.radios[name] : null)
                    : ($(`[name="${name}"]:checked`).val() || null);
                const obs = dataOpt
                    ? ((dataOpt.comentariosPreguntas && dataOpt.comentariosPreguntas[name]) || '')
                    : ($(`#obs-${name}`).val() || '');
                if (ans === 'C') cumple++;
                else if (ans === 'NC') {
                    noCumple++;
                    const fotosMap = dataOpt ? (dataOpt.fotos || {}) : selectedFiles;
                    const pidPreg = getPreviewIdPregunta(areaKey, idx);
                    const fotoIds = (fotosMap[pidPreg] && fotosMap[pidPreg].length > 0)
                        ? fotosMap[pidPreg]
                        : [];
                    hallazgos.push({
                        area: titulo,
                        areaKey,
                        pregunta: q,
                        observacion: obs,
                        fotoIds
                    });
                }
            });
        }
    }

    const totalEvaluadas = cumple + noCumple;
    const puntaje = totalEvaluadas > 0 ? Number(((cumple / totalEvaluadas) * 100).toFixed(1)) : null;
    return { cumple, noCumple, totalEvaluadas, puntaje, hallazgos };
}

function actualizarScoreEnVivo() {
    const strip = document.getElementById('live-score-strip');
    if (!strip) return;
    const res = calcularResumenCalidadEnVivo(null);
    if (res.totalEvaluadas === 0) {
        strip.style.display = 'none';
        return;
    }
    strip.style.display = 'flex';
    const valEl = document.getElementById('live-score-value');
    const cEl = document.getElementById('live-score-cumple');
    const ncEl = document.getElementById('live-score-nc');
    if (valEl) {
        valEl.textContent = `${res.puntaje.toFixed(1)}%`;
        valEl.classList.remove('score-high', 'score-mid', 'score-low');
        if (res.puntaje >= 90) valEl.classList.add('score-high');
        else if (res.puntaje >= 75) valEl.classList.add('score-mid');
        else valEl.classList.add('score-low');
    }
    if (cEl) cEl.textContent = String(res.cumple);
    if (ncEl) ncEl.textContent = String(res.noCumple);
}

function sumarDiasIso(fechaIso, dias) {
    let dt = new Date();
    if (fechaIso && /^\d{4}-\d{2}-\d{2}$/.test(fechaIso)) {
        const p = fechaIso.split('-').map(Number);
        dt = new Date(p[0], p[1] - 1, p[2], 12, 0, 0);
    }
    dt.setDate(dt.getDate() + dias);
    const yyyy = dt.getFullYear();
    const mm = String(dt.getMonth() + 1).padStart(2, '0');
    const dd = String(dt.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
}

async function extraerHallazgosConFotos(hallazgosBase, data) {
    const resultado = [];
    const fechaBase = data.fecha || '';
    const defaultFechaLimite = sumarDiasIso(fechaBase, 2);
    const cacheFotoComprimida = {};

    for (let i = 0; i < hallazgosBase.length; i++) {
        const h = hallazgosBase[i];
        let fotoAntesBase64 = '';
        if (Array.isArray(h.fotoIds) && h.fotoIds.length > 0) {
            const firstId = h.fotoIds[0];
            if (cacheFotoComprimida[firstId] !== undefined) {
                fotoAntesBase64 = cacheFotoComprimida[firstId];
            } else {
                try {
                    const raw = await getImageFromDB(firstId);
                    if (raw) {
                        fotoAntesBase64 = await compressImageForPDF(raw, 0.7, 720);
                    }
                } catch (e) {}
                cacheFotoComprimida[firstId] = fotoAntesBase64;
            }
        }
        resultado.push({
            area: h.area,
            pregunta: h.pregunta,
            observacion: h.observacion || '',
            prioridad: 'Media',
            responsable: '',
            fechaLimite: defaultFechaLimite,
            ubicacion: data.ubicacion || '',
            subUbicacion: data.subUbicacion || '',
            fotoAntesBase64
        });
    }
    return resultado;
}

function escapeHtmlSafe(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

async function confirmarHallazgosAntesDeGuardar(hallazgos, data, resumenCalidad) {
    const cardsHtml = hallazgos.map((h, i) => `
        <div class="hallazgo-review-card" data-h-idx="${i}">
            <div class="hallazgo-review-head">
                <span class="hallazgo-review-area">${escapeHtmlSafe(h.area)}</span>
                <span class="small text-muted">${h.fotoAntesBase64 ? '<i class="fas fa-camera text-success me-1"></i>Con foto' : 'Sin foto'}</span>
            </div>
            <div class="hallazgo-review-q">${escapeHtmlSafe(h.pregunta)}</div>
            ${h.observacion ? `<div class="hallazgo-review-obs">${escapeHtmlSafe(h.observacion)}</div>` : ''}
            <div class="hallazgo-review-grid">
                <select class="form-select form-select-sm h-rev-prioridad">
                    <option value="Crítica">Crítica</option>
                    <option value="Media" selected>Media</option>
                    <option value="Baja">Baja</option>
                </select>
                <input type="date" class="form-control form-control-sm h-rev-fecha" value="${escapeHtmlSafe(h.fechaLimite)}">
            </div>
        </div>
    `).join('');

    const result = await Swal.fire({
        title: `Hallazgos detectados (${hallazgos.length})`,
        width: 680,
        html: `
            <div class="text-start small text-muted mb-2">
                Calificación estimada: <strong>${resumenCalidad.puntaje !== null ? resumenCalidad.puntaje.toFixed(1) + '%' : '—'}</strong>.
                Cada punto marcado como <strong>No Cumple</strong> creará un ticket en <strong>Seguimiento de Hallazgos</strong> al sincronizar. Ajusta la prioridad o fecha límite si deseas:
            </div>
            <div class="hallazgos-review-wrap">${cardsHtml}</div>
        `,
        showCancelButton: true,
        confirmButtonText: '<i class="fas fa-save me-1"></i> Guardar Reporte y Hallazgos',
        cancelButtonText: 'Volver a revisar',
        confirmButtonColor: '#2563eb',
        allowOutsideClick: false,
        preConfirm: () => {
            const container = Swal.getHtmlContainer();
            return hallazgos.map((h, i) => {
                const card = container.querySelector(`.hallazgo-review-card[data-h-idx="${i}"]`);
                if (!card) return h;
                return {
                    ...h,
                    prioridad: card.querySelector('.h-rev-prioridad')?.value || h.prioridad,
                    responsable: '',
                    fechaLimite: card.querySelector('.h-rev-fecha')?.value || h.fechaLimite
                };
            });
        }
    });

    if (!result.isConfirmed) return null;
    return result.value || hallazgos;
}

function cargarImagenCanvasReporte(src) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = src;
    });
}

function envolverTextoCanvasReporte(ctx, texto, maxWidth, maxLines = 3) {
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

async function generarImagenEvidenciaReporte(h, reporte, idx) {
    const W = 1080;
    const pad = 36;
    const headerH = 88;
    const footerH = 225;
    let img = null;
    if (h.fotoAntesBase64) {
        try { img = await cargarImagenCanvasReporte(h.fotoAntesBase64); } catch (e) {}
    }

    const photoAreaH = img ? Math.min(920, Math.max(460, Math.round((W - pad * 2) * (img.height / img.width)))) : 240;
    const H = headerH + photoAreaH + pad + footerH;

    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');

    // Fondo principal
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, W, H);

    // Encabezado
    const prioColor = h.prioridad === 'Crítica' ? '#dc2626' : (h.prioridad === 'Baja' ? '#475569' : '#d97706');
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(0, 0, W, headerH);
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 28px "Segoe UI", Arial, sans-serif';
    ctx.fillText('EVIDENCIA DE HALLAZGO — PISOS BRILLANTES', pad, 42);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '21px "Segoe UI", Arial, sans-serif';
    const ubicStr = [reporte.proyecto, h.ubicacion || reporte.ubicacion, h.subUbicacion || reporte.subUbicacion].filter(Boolean).join(' · ');
    ctx.fillText(ubicStr.slice(0, 68), pad, 72);

    // Etiqueta de prioridad
    const prioLabel = (h.prioridad || 'Media').toUpperCase();
    ctx.font = 'bold 20px "Segoe UI", Arial, sans-serif';
    const prioW = ctx.measureText(prioLabel).width + 32;
    ctx.fillStyle = prioColor;
    ctx.fillRect(W - pad - prioW, 24, prioW, 40);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(prioLabel, W - pad - prioW + 16, 51);

    // Zona de fotografía
    const boxY = headerH + 18;
    const boxW = W - pad * 2;
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(pad, boxY, boxW, photoAreaH);

    if (img) {
        const scale = Math.min(boxW / img.width, photoAreaH / img.height);
        const drawW = Math.round(img.width * scale);
        const drawH = Math.round(img.height * scale);
        const dx = pad + Math.round((boxW - drawW) / 2);
        const dy = boxY + Math.round((photoAreaH - drawH) / 2);
        ctx.drawImage(img, dx, dy, drawW, drawH);
    } else {
        ctx.fillStyle = '#94a3b8';
        ctx.font = '600 24px "Segoe UI", Arial, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Hallazgo registrado sin fotografía adjunta', W / 2, boxY + photoAreaH / 2);
        ctx.textAlign = 'left';
    }

    // Pie informativo
    const footY = boxY + photoAreaH + 18;
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(0, footY, W, H - footY);

    ctx.fillStyle = '#60a5fa';
    ctx.font = 'bold 23px "Segoe UI", Arial, sans-serif';
    ctx.fillText(`ÁREA: ${(h.area || 'General').toUpperCase()}`, pad, footY + 38);

    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 26px "Segoe UI", Arial, sans-serif';
    const qLines = envolverTextoCanvasReporte(ctx, h.pregunta || 'Hallazgo detectado', W - pad * 2, 2);
    qLines.forEach((l, li) => ctx.fillText(l, pad, footY + 76 + li * 34));

    let nextY = footY + 76 + qLines.length * 34 + 6;
    if (h.observacion) {
        ctx.fillStyle = '#cbd5e1';
        ctx.font = '21px "Segoe UI", Arial, sans-serif';
        const oLines = envolverTextoCanvasReporte(ctx, `Detalle: ${h.observacion}`, W - pad * 2, 2);
        oLines.forEach((l, li) => ctx.fillText(l, pad, nextY + li * 28));
        nextY += oLines.length * 28 + 8;
    }

    ctx.fillStyle = '#94a3b8';
    ctx.font = '20px "Segoe UI", Arial, sans-serif';
    const metaFooter = `Fecha: ${reporte.fecha || '—'}   |   Límite: ${h.fechaLimite || 'Sin fecha'}`;
    ctx.fillText(metaFooter.slice(0, 88), pad, H - 24);

    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.88));
    const safeArea = String(h.area || 'Hallazgo').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 25);
    return new File([blob], `Evidencia_${idx + 1}_${safeArea}.jpg`, { type: 'image/jpeg' });
}

async function compartirEvidenciasReporteComoImagen(reporte, hallazgos, btnEl) {
    if (!hallazgos || hallazgos.length === 0) return;
    const origHtml = btnEl ? btnEl.innerHTML : '';
    if (btnEl) {
        btnEl.disabled = true;
        btnEl.innerHTML = '<i class="fas fa-spinner fa-spin me-1"></i>Preparando imagen...';
    }
    try {
        // Priorizar hallazgos que tienen fotografía; si ninguno tiene, generar tarjeta visual del primero
        const conFoto = hallazgos.filter(h => Boolean(h.fotoAntesBase64));
        const seleccion = (conFoto.length > 0 ? conFoto : hallazgos).slice(0, 6);
        const archivos = [];
        for (let i = 0; i < seleccion.length; i++) {
            archivos.push(await generarImagenEvidenciaReporte(seleccion[i], reporte, i));
        }

        if (navigator.canShare && navigator.canShare({ files: archivos })) {
            await navigator.share({
                files: archivos,
                title: `Evidencia de Hallazgos — ${reporte.proyecto || 'Pisos Brillantes'}`
            });
        } else {
            archivos.forEach((file) => {
                const url = URL.createObjectURL(file);
                const a = document.createElement('a');
                a.href = url;
                a.download = file.name;
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
                setTimeout(() => URL.revokeObjectURL(url), 4000);
            });
            Swal.fire({
                icon: 'success',
                title: archivos.length === 1 ? 'Imagen de evidencia descargada' : `${archivos.length} imágenes descargadas`,
                text: 'Lista para adjuntar y enviar por WhatsApp.',
                toast: true, position: 'top-end', showConfirmButton: false, timer: 3000
            });
        }
    } catch (err) {
        if (err && err.name !== 'AbortError') {
            console.error('Error compartiendo evidencia:', err);
            Swal.fire('Error', 'No se pudo generar la imagen de evidencia.', 'error');
        }
    } finally {
        if (btnEl) {
            btnEl.disabled = false;
            btnEl.innerHTML = origHtml;
        }
    }
}

// =========================================================================
// ANOTADOR DE FOTOS (CANVAS: CÍRCULO, FLECHA, TRAZO LIBRE)
// =========================================================================

const anotadorState = {
    overlayEl: null,
    canvas: null,
    ctx: null,
    baseImg: null,
    tool: 'circle',
    color: '#ef4444',
    strokes: [],
    drawing: false,
    currentStroke: null,
    onSave: null,
    onCancel: null,
    initialized: false
};

function restaurarScrollSiSinModales() {
    const hayModalBootstrapAbierto = document.querySelector('.modal.show') !== null;
    const hayAnotadorAbierto = document.getElementById('modalAnotarFoto')?.classList.contains('is-open') === true;
    const hayVisorFotosAbierto = document.querySelector('.pb-photo-viewer.open, .pb-photo-viewer-overlay') !== null;
    if (hayModalBootstrapAbierto || hayAnotadorAbierto || hayVisorFotosAbierto) return;

    document.documentElement.classList.remove('camera-active-html', 'anotador-activo');
    document.body.classList.remove('camera-active', 'anotador-activo', 'modal-open');
    document.documentElement.style.overflow = '';
    document.body.style.overflow = '';
    document.body.style.paddingRight = '';
    document.body.removeAttribute('data-bs-overflow');
    document.body.removeAttribute('data-bs-padding-right');
    document.querySelectorAll('.modal-backdrop').forEach(b => b.remove());
}

function cerrarAnotadorFoto() {
    anotadorState.drawing = false;
    anotadorState.currentStroke = null;
    if (anotadorState.overlayEl) {
        anotadorState.overlayEl.classList.remove('is-open');
        anotadorState.overlayEl.setAttribute('aria-hidden', 'true');
    }
    document.documentElement.classList.remove('anotador-activo');
    document.body.classList.remove('anotador-activo');
    restaurarScrollSiSinModales();
}

function inicializarAnotadorFoto() {
    if (anotadorState.initialized) return;
    const overlayEl = document.getElementById('modalAnotarFoto');
    const canvas = document.getElementById('anotar-canvas');
    if (!overlayEl || !canvas) return;

    anotadorState.overlayEl = overlayEl;
    anotadorState.canvas = canvas;
    anotadorState.ctx = canvas.getContext('2d');
    anotadorState.initialized = true;

    overlayEl.querySelectorAll('.anotador-tool-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            overlayEl.querySelectorAll('.anotador-tool-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            anotadorState.tool = btn.getAttribute('data-tool') || 'circle';
        });
    });

    overlayEl.querySelectorAll('.anotador-color-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            overlayEl.querySelectorAll('.anotador-color-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            anotadorState.color = btn.getAttribute('data-color') || '#ef4444';
        });
    });

    document.getElementById('btn-anotar-undo')?.addEventListener('click', () => {
        anotadorState.strokes.pop();
        redibujarAnotador();
    });

    document.getElementById('btn-anotar-clear')?.addEventListener('click', () => {
        anotadorState.strokes = [];
        redibujarAnotador();
    });

    document.getElementById('btn-anotar-cancelar')?.addEventListener('click', () => {
        const cb = anotadorState.onCancel;
        anotadorState.onSave = null;
        anotadorState.onCancel = null;
        cerrarAnotadorFoto();
        if (typeof cb === 'function') setTimeout(cb, 50);
    });

    document.getElementById('btn-anotar-guardar')?.addEventListener('click', () => {
        redibujarAnotador();
        const dataUrl = anotadorState.canvas.toDataURL('image/jpeg', 0.9);
        const cb = anotadorState.onSave;
        anotadorState.onSave = null;
        anotadorState.onCancel = null;
        cerrarAnotadorFoto();
        if (typeof cb === 'function') setTimeout(() => cb(dataUrl), 50);
    });

    const getCanvasPoint = (e) => {
        const rect = canvas.getBoundingClientRect();
        const scaleX = canvas.width / rect.width;
        const scaleY = canvas.height / rect.height;
        return {
            x: (e.clientX - rect.left) * scaleX,
            y: (e.clientY - rect.top) * scaleY
        };
    };

    canvas.addEventListener('pointerdown', (e) => {
        if (!anotadorState.baseImg) return;
        e.preventDefault();
        try { canvas.setPointerCapture(e.pointerId); } catch {}
        const pt = getCanvasPoint(e);
        anotadorState.drawing = true;
        const baseWidth = Math.max(4, Math.round(Math.min(canvas.width, canvas.height) * 0.009));
        if (anotadorState.tool === 'freehand') {
            anotadorState.currentStroke = { tool: 'freehand', color: anotadorState.color, width: baseWidth, points: [pt] };
        } else {
            anotadorState.currentStroke = { tool: anotadorState.tool, color: anotadorState.color, width: baseWidth, start: pt, end: pt };
        }
        redibujarAnotador();
    });

    canvas.addEventListener('pointermove', (e) => {
        if (!anotadorState.drawing || !anotadorState.currentStroke) return;
        e.preventDefault();
        const pt = getCanvasPoint(e);
        if (anotadorState.currentStroke.tool === 'freehand') {
            anotadorState.currentStroke.points.push(pt);
        } else {
            anotadorState.currentStroke.end = pt;
        }
        redibujarAnotador();
    });

    const finishStroke = (e) => {
        if (e && e.pointerId !== undefined) {
            try {
                if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
            } catch {}
        }
        if (!anotadorState.drawing || !anotadorState.currentStroke) return;
        anotadorState.strokes.push(anotadorState.currentStroke);
        anotadorState.currentStroke = null;
        anotadorState.drawing = false;
        redibujarAnotador();
    };

    canvas.addEventListener('pointerup', finishStroke);
    canvas.addEventListener('pointercancel', finishStroke);
}

function abrirAnotadorFoto(base64, onSave, onCancel = null) {
    inicializarAnotadorFoto();
    if (!anotadorState.overlayEl || !anotadorState.canvas) return;
    anotadorState.strokes = [];
    anotadorState.currentStroke = null;
    anotadorState.drawing = false;
    anotadorState.onSave = onSave;
    anotadorState.onCancel = onCancel;

    const img = new Image();
    img.onload = () => {
        const maxDim = 1400;
        let w = img.naturalWidth || img.width;
        let h = img.naturalHeight || img.height;
        if (w > maxDim || h > maxDim) {
            const ratio = Math.min(maxDim / w, maxDim / h);
            w = Math.round(w * ratio);
            h = Math.round(h * ratio);
        }
        anotadorState.canvas.width = w;
        anotadorState.canvas.height = h;
        anotadorState.baseImg = img;
        redibujarAnotador();
        document.documentElement.classList.add('anotador-activo');
        document.body.classList.add('anotador-activo');
        anotadorState.overlayEl.classList.add('is-open');
        anotadorState.overlayEl.setAttribute('aria-hidden', 'false');
    };
    img.onerror = () => {
        Swal.fire('Error', 'No se pudo cargar la imagen para marcar.', 'error');
    };
    img.src = base64;
}

function dibujarTrazoEnContexto(ctx, stroke) {
    if (!stroke) return;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const drawShape = () => {
        if (stroke.tool === 'freehand') {
            if (!stroke.points || stroke.points.length < 2) return;
            ctx.beginPath();
            ctx.moveTo(stroke.points[0].x, stroke.points[0].y);
            for (let i = 1; i < stroke.points.length; i++) {
                ctx.lineTo(stroke.points[i].x, stroke.points[i].y);
            }
            ctx.stroke();
        } else if (stroke.tool === 'circle') {
            const cx = (stroke.start.x + stroke.end.x) / 2;
            const cy = (stroke.start.y + stroke.end.y) / 2;
            const rx = Math.abs(stroke.end.x - stroke.start.x) / 2;
            const ry = Math.abs(stroke.end.y - stroke.start.y) / 2;
            if (rx < 3 && ry < 3) return;
            ctx.beginPath();
            ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
            ctx.stroke();
        } else if (stroke.tool === 'arrow') {
            const dx = stroke.end.x - stroke.start.x;
            const dy = stroke.end.y - stroke.start.y;
            const len = Math.hypot(dx, dy);
            if (len < 6) return;
            const angle = Math.atan2(dy, dx);
            const headLen = Math.max(18, stroke.width * 3.6);
            ctx.beginPath();
            ctx.moveTo(stroke.start.x, stroke.start.y);
            ctx.lineTo(stroke.end.x, stroke.end.y);
            ctx.moveTo(stroke.end.x, stroke.end.y);
            ctx.lineTo(stroke.end.x - headLen * Math.cos(angle - Math.PI / 6), stroke.end.y - headLen * Math.sin(angle - Math.PI / 6));
            ctx.moveTo(stroke.end.x, stroke.end.y);
            ctx.lineTo(stroke.end.x - headLen * Math.cos(angle + Math.PI / 6), stroke.end.y - headLen * Math.sin(angle + Math.PI / 6));
            ctx.stroke();
        }
    };

    // Contorno oscuro sutil para contraste en cualquier fondo
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
    ctx.lineWidth = stroke.width + 4;
    drawShape();

    // Trazo principal
    ctx.strokeStyle = stroke.color;
    ctx.lineWidth = stroke.width;
    drawShape();
    ctx.restore();
}

function redibujarAnotador() {
    const { ctx, canvas, baseImg, strokes, currentStroke } = anotadorState;
    if (!ctx || !canvas || !baseImg) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(baseImg, 0, 0, canvas.width, canvas.height);
    strokes.forEach(s => dibujarTrazoEnContexto(ctx, s));
    if (currentStroke) dibujarTrazoEnContexto(ctx, currentStroke);
}


