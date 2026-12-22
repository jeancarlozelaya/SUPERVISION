// ==================== URLS Y CONSTANTES (SERVIDOR UNIFICADO POR PERFIL) ====================
function obtenerUrlServidorGlobal() {
    try {
        if (window.PB_PERFILES && typeof window.PB_PERFILES.obtenerScriptUrl === 'function') {
            return window.PB_PERFILES.obtenerScriptUrl();
        }
        if (window.parent && window.parent !== window && window.parent.PB_PERFILES && typeof window.parent.PB_PERFILES.obtenerScriptUrl === 'function') {
            return window.parent.PB_PERFILES.obtenerScriptUrl();
        }
        if (window.PIBRISA_ENDPOINTS && window.PIBRISA_ENDPOINTS.EMPLEADOS_GLOBAL) {
            return window.PIBRISA_ENDPOINTS.EMPLEADOS_GLOBAL;
        }
    } catch (e) {}
    try {
        if (window.parent && window.parent !== window && window.parent.PIBRISA_ENDPOINTS && window.parent.PIBRISA_ENDPOINTS.EMPLEADOS_GLOBAL) {
            return window.parent.PIBRISA_ENDPOINTS.EMPLEADOS_GLOBAL;
        }
    } catch (e) {}
    return '';
}

const SCRIPT_URL_OBTENER = obtenerUrlServidorGlobal();
const SCRIPT_URL_ENVIAR = obtenerUrlServidorGlobal();
const BUZON_SCRIPT_URL = obtenerUrlServidorGlobal();
const CARNETS_SCRIPT_URL = obtenerUrlServidorGlobal();
const PERMISOS_GESTION_URL = obtenerUrlServidorGlobal();
const SCRIPT_URL_EXAMENES = obtenerUrlServidorGlobal();
const ENCUESTAS_SCRIPT_URL = obtenerUrlServidorGlobal();

function verifyAdminPassword(pwd) { return !!(window.PibrisaAuth && window.PibrisaAuth.verifyAdminPassword(pwd)); }

function obtenerPerfilActivoSeguro() {
    try {
        if (window.PB_PERFILES && typeof window.PB_PERFILES.obtenerActivo === 'function') {
            return window.PB_PERFILES.obtenerActivo();
        }
        if (window.parent && window.parent !== window && window.parent.PB_PERFILES && typeof window.parent.PB_PERFILES.obtenerActivo === 'function') {
            return window.parent.PB_PERFILES.obtenerActivo();
        }
    } catch (e) {}
    return null;
}

Object.defineProperty(window, 'META_ASISTENCIA', {
    get: function () {
        const p = obtenerPerfilActivoSeguro();
        return (p && Number(p.metaEmpleadosDiarios) > 0) ? Number(p.metaEmpleadosDiarios) : 15;
    },
    configurable: true
});

function esCapitalHumanoPerfil() {
    try {
        if (window.PB_PERFILES && typeof window.PB_PERFILES.esCapitalHumano === 'function') {
            return window.PB_PERFILES.esCapitalHumano();
        }
        if (window.parent && window.parent !== window && window.parent.PB_PERFILES && typeof window.parent.PB_PERFILES.esCapitalHumano === 'function') {
            return window.parent.PB_PERFILES.esCapitalHumano();
        }
    } catch (e) {}
    return false;
}

function esPerfilActivoComodines() {
    try {
        const pf = obtenerPerfilActivoSeguro();
        if (window.PB_PERFILES && typeof window.PB_PERFILES.esPerfilComodines === 'function') {
            return window.PB_PERFILES.esPerfilComodines(pf);
        }
        if (window.parent && window.parent !== window && window.parent.PB_PERFILES && typeof window.parent.PB_PERFILES.esPerfilComodines === 'function') {
            return window.parent.PB_PERFILES.esPerfilComodines(pf);
        }
        return Boolean(pf && pf.esComodines);
    } catch (e) {}
    return false;
}

function perfilActivoPermiteComodinesExternos() {
    try {
        const pf = obtenerPerfilActivoSeguro();
        if (window.PB_PERFILES && typeof window.PB_PERFILES.perfilPermiteComodinesExternos === 'function') {
            return window.PB_PERFILES.perfilPermiteComodinesExternos(pf);
        }
        if (window.parent && window.parent !== window && window.parent.PB_PERFILES && typeof window.parent.PB_PERFILES.perfilPermiteComodinesExternos === 'function') {
            return window.parent.PB_PERFILES.perfilPermiteComodinesExternos(pf);
        }
        return Boolean(pf && pf.permiteComodinesExternos);
    } catch (e) {}
    return false;
}

// Todos los usuarios operativos (admin/supervisor) tienen edición en sus proyectos;
// Capital Humano visualiza todos los proyectos sin controles de modificación.
function isAdminMode() {
    return !esCapitalHumanoPerfil();
}

function esAdministradorPerfil() {
    try {
        if (window.PB_PERFILES && typeof window.PB_PERFILES.esAdmin === 'function') {
            return window.PB_PERFILES.esAdmin();
        }
        if (window.parent && window.parent !== window && window.parent.PB_PERFILES && typeof window.parent.PB_PERFILES.esAdmin === 'function') {
            return window.parent.PB_PERFILES.esAdmin();
        }
    } catch (e) {}
    return false;
}

function obtenerUsuarioActualSup() {
    try {
        if (window.PB_PERFILES && typeof window.PB_PERFILES.obtenerUsuarioActual === 'function') {
            return window.PB_PERFILES.obtenerUsuarioActual();
        }
        if (window.parent && window.parent !== window && window.parent.PB_PERFILES && typeof window.parent.PB_PERFILES.obtenerUsuarioActual === 'function') {
            return window.parent.PB_PERFILES.obtenerUsuarioActual();
        }
    } catch (e) {}
    return { nombre: 'Usuario', email: '', foto: '', esAdmin: false };
}

function generarEnvioId(prefijo = 'op') {
    const clean = String(prefijo || 'op').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 20) || 'op';
    return 'env_' + clean + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
}

function formatearFechaHoraLocal(isoStr) {
    if (!isoStr) return '';
    try {
        const d = new Date(isoStr);
        if (isNaN(d.getTime())) return String(isoStr);
        return d.toLocaleString('es-HN', {
            day: '2-digit', month: '2-digit', year: 'numeric',
            hour: '2-digit', minute: '2-digit'
        });
    } catch (e) {
        return String(isoStr);
    }
}

function obtenerAuthSupervisionSeguro() {
    try {
        if (window.SUPERVISION_AUTH) return window.SUPERVISION_AUTH;
        if (window.parent && window.parent !== window && window.parent.SUPERVISION_AUTH) {
            return window.parent.SUPERVISION_AUTH;
        }
    } catch (e) {}
    return null;
}

function resolverIdentidadAutorVivo(nombre, foto, email) {
    let cleanName = String(nombre || '').trim();
    const cleanEmail = String(email || '').trim().toLowerCase();
    const auth = obtenerAuthSupervisionSeguro();
    const esAdminGenerico = !cleanName || cleanName.toLowerCase() === 'administrador';

    if (esAdminGenerico && cleanEmail && auth && typeof auth.resolverNombrePorEmail === 'function') {
        const resuelto = String(auth.resolverNombrePorEmail(cleanEmail) || '').trim();
        if (resuelto && resuelto.toLowerCase() !== 'administrador') {
            cleanName = resuelto;
        }
    }

    let fotoUrl = '';
    if (auth && typeof auth.obtenerFotoSupervisor === 'function') {
        if (cleanName && cleanName.toLowerCase() !== 'administrador') {
            fotoUrl = String(auth.obtenerFotoSupervisor(cleanName) || '').trim();
        }
        if (!fotoUrl && cleanEmail) {
            fotoUrl = String(auth.obtenerFotoSupervisor(cleanEmail) || '').trim();
        }
    }
    if (!fotoUrl) {
        fotoUrl = String(foto || '').trim();
    }
    if (fotoUrl && auth && typeof auth.normalizarUrlFotoPerfil === 'function') {
        fotoUrl = auth.normalizarUrlFotoPerfil(fotoUrl);
    }
    return { nombre: cleanName, fotoUrl, email: cleanEmail };
}

function renderBadgeAutorHtml(nombre, foto, fecha, opts = {}) {
    const resuelto = resolverIdentidadAutorVivo(nombre, foto, opts.email || '');
    const cleanName = resuelto.nombre;
    if (!cleanName) return '';
    const esc = (s) => String(s || '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
    const size = Math.max(18, parseInt(opts.size, 10) || 22);
    const iniciales = cleanName.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('') || 'U';
    const fotoUrl = resuelto.fotoUrl;
    const prefixHtml = opts.prefix ? '<span class="pb-autor-prefix">' + esc(opts.prefix) + '</span>' : '';
    const avatarHtml = fotoUrl
        ? '<span class="pb-autor-avatar" style="width:' + size + 'px;height:' + size + 'px;"><img src="' + esc(fotoUrl) + '" alt="' + esc(cleanName) + '" referrerpolicy="no-referrer" loading="lazy" onerror="this.style.display=\'none\';if(this.nextElementSibling)this.nextElementSibling.style.display=\'inline-flex\';"><span class="pb-autor-fallback" style="display:none;">' + esc(iniciales) + '</span></span>'
        : '<span class="pb-autor-avatar" style="width:' + size + 'px;height:' + size + 'px;"><span class="pb-autor-fallback">' + esc(iniciales) + '</span></span>';
    const fechaHtml = (fecha && opts.showFecha !== false) ? '<span class="pb-autor-fecha">· ' + esc(formatearFechaHoraLocal(fecha)) + '</span>' : '';
    return '<span class="pb-autor-chip" data-pb-autor-nombre="' + esc(cleanName) + '" data-pb-autor-email="' + esc(resuelto.email) + '" title="' + esc(cleanName + (fecha ? ' (' + formatearFechaHoraLocal(fecha) + ')' : '')) + '">' + prefixHtml + avatarHtml + '<span class="pb-autor-nombre">' + esc(cleanName) + '</span>' + fechaHtml + '</span>';
}

function hidratarAvataresAutoresEnDOM() {
    try {
        document.querySelectorAll('.pb-autor-chip[data-pb-autor-nombre]').forEach((chip) => {
            const nomOrig = chip.getAttribute('data-pb-autor-nombre') || '';
            const emailOrig = chip.getAttribute('data-pb-autor-email') || '';
            const res = resolverIdentidadAutorVivo(nomOrig, '', emailOrig);
            if (res.nombre && res.nombre !== nomOrig) {
                chip.setAttribute('data-pb-autor-nombre', res.nombre);
                const nomEl = chip.querySelector('.pb-autor-nombre');
                if (nomEl) nomEl.textContent = res.nombre;
            }
            if (!res.fotoUrl) return;
            const avatarEl = chip.querySelector('.pb-autor-avatar');
            if (!avatarEl) return;
            const imgEl = avatarEl.querySelector('img');
            if (imgEl) {
                if (imgEl.getAttribute('src') !== res.fotoUrl) {
                    imgEl.setAttribute('src', res.fotoUrl);
                    imgEl.style.display = '';
                    const fbEl = avatarEl.querySelector('.pb-autor-fallback');
                    if (fbEl) fbEl.style.display = 'none';
                }
            } else {
                const fbEl = avatarEl.querySelector('.pb-autor-fallback');
                const img = document.createElement('img');
                img.src = res.fotoUrl;
                img.alt = res.nombre || nomOrig;
                img.referrerPolicy = 'no-referrer';
                img.loading = 'lazy';
                img.onerror = function () {
                    this.style.display = 'none';
                    if (fbEl) fbEl.style.display = 'inline-flex';
                };
                if (fbEl) {
                    fbEl.style.display = 'none';
                    avatarEl.insertBefore(img, fbEl);
                } else {
                    avatarEl.appendChild(img);
                }
            }
        });
    } catch (e) {}
}

(function registrarHidratacionAvatares() {
    try {
        window.addEventListener('pibrisa:fotos-supervisores-actualizadas', hidratarAvataresAutoresEnDOM);
        if (window.parent && window.parent !== window) {
            window.parent.addEventListener('pibrisa:fotos-supervisores-actualizadas', hidratarAvataresAutoresEnDOM);
            window.addEventListener('pagehide', function () {
                try {
                    window.parent.removeEventListener('pibrisa:fotos-supervisores-actualizadas', hidratarAvataresAutoresEnDOM);
                } catch (e) {}
            });
        }
    } catch (e) {}
})();

function obtenerFechaNacimientoObj(fechaStr) {
    if (!fechaStr) return null;
    const s = String(fechaStr).trim();
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    const d = parsearFechaFlexible(s);
    return (d && !isNaN(d.getTime())) ? d : null;
}

function comprimirImagen(file, maxW = 900, maxH = 900, quality = 0.82) {
    return new Promise((resolve, reject) => {
        if (!file) return reject(new Error('Archivo no válido'));
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('No se pudo leer la imagen.'));
        reader.onload = () => {
            const img = new Image();
            img.onerror = () => reject(new Error('La imagen seleccionada no es válida.'));
            img.onload = () => {
                let w = img.width, h = img.height;
                const ratio = Math.min(maxW / w, maxH / h, 1);
                w = Math.round(w * ratio);
                h = Math.round(h * ratio);
                const canvas = document.createElement('canvas');
                canvas.width = w;
                canvas.height = h;
                const ctx = canvas.getContext('2d');
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(0, 0, w, h);
                ctx.drawImage(img, 0, 0, w, h);
                resolve(canvas.toDataURL('image/jpeg', quality));
            };
            img.src = reader.result;
        };
        reader.readAsDataURL(file);
    });
}

const CRITERIOS_EVALUACION = {
    productividad: [
        "Capacidad del empleado para completar las tareas de limpieza asignadas en el tiempo estipulado.",
        "Medición de la eficiencia en la realización de las labores diarias.",
        "Revisión de la calidad de la limpieza realizada en las áreas asignadas.",
        "Observación de la atención al detalle y la capacidad para mantener los estándares de limpieza requeridos.",
        "Evaluación del uso adecuado de productos de limpieza y equipos.",
        "Minimización del desperdicio y cuidado de los recursos proporcionados.",
        "Tiene la capacidad y autonomía para realizar las tareas asignadas de forma independiente sin necesidad de supervisión constante."
    ],
    iniciativa: [
        "Se muestra asequible al cambio.",
        "Se anticipa a las dificultades.",
        "Tiene gran capacidad para resolver problemas.",
        "Muestra aptitud para integrarse al equipo.",
        "Se identifica fácilmente con los objetivos del equipo.",
        "Planifica sus actividades.",
        "Se preocupa por alcanzar las metas.",
        "Mantiene un seguimiento efectivo y preciso de los registros proporcionados para documentar sus actividades diarias en el trabajo."
    ],
    conducta: [
        "Registro de la puntualidad y asistencia del empleado.",
        "Manejo de ausencias y justificaciones en caso de retrasos.",
        "Observación de la actitud del empleado hacia el trabajo y sus compañeros.",
        "Colaboración con el equipo y disposición para realizar tareas adicionales cuando sea necesario.",
        "Respeto y seguimiento de las normas de seguridad, higiene y procedimientos establecidos.",
        "Adherencia a las políticas internas del proyecto.",
        "Evita los conflictos dentro del trabajo."
    ]
};

// ==================== UTILIDADES COMPARTIDAS ====================
function getHoyStr() {
    const today = new Date();
    const yyyy = today.getFullYear();
    const mm = String(today.getMonth() + 1).padStart(2, '0');
    const dd = String(today.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
}

function corregirFecha(item) {
    const propiedadesFecha = [
        'fechaInicio', 'fechaNacimiento', 'fechaEgreso', 'fecha',
        'fechaFin', 'fechaFalta', 'fechaLlamadoAtencion', 'fechaEvaluacion', 'fechaIncidente'
    ];
    propiedadesFecha.forEach(prop => {
        if (item[prop] && typeof item[prop] === 'string' && item[prop].includes('T')) {
            const fecha = new Date(item[prop]);
            item[prop] = `${fecha.getUTCFullYear()}-${String(fecha.getUTCMonth() + 1).padStart(2, '0')}-${String(fecha.getUTCDate()).padStart(2, '0')}`;
        }
    });
    return item;
}

function parsearFechaUTC(fechaStr) {
    if (!fechaStr) return null;
    try {
        const fecha = new Date(fechaStr + 'T00:00:00Z');
        return isNaN(fecha.getTime()) ? null : fecha;
    } catch (error) {
        return null;
    }
}

function parsearFechaFlexible(fechaStr) {
    if (!fechaStr) return null;
    const str = String(fechaStr).trim();
    if (!str) return null;

    if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
        const d = new Date(str + 'T00:00:00');
        return isNaN(d.getTime()) ? null : d;
    }

    if (/^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/.test(str)) {
        const d = new Date(str.replace(/\s+/, 'T'));
        return isNaN(d.getTime()) ? null : d;
    }

    const limpio = str.replace(/\s*\([^)]*\)\s*$/, '').trim();
    const d = new Date(limpio);
    return isNaN(d.getTime()) ? null : d;
}

function formatearFecha(fechaStr) {
    if (!fechaStr) return '';
    try {
        const str = String(fechaStr).trim();
        if (/^\d{2}\/\d{2}\/\d{4}/.test(str)) return str;
        const fecha = parsearFechaFlexible(str);
        if (!fecha) return str;
        const dia = String(fecha.getDate()).padStart(2, '0');
        const mes = String(fecha.getMonth() + 1).padStart(2, '0');
        const anio = fecha.getFullYear();
        return `${dia}/${mes}/${anio}`;
    } catch (e) {
        return fechaStr;
    }
}

function formatearHoraDesdeFecha(fechaStr) {
    if (!fechaStr) return '';
    try {
        const str = String(fechaStr).trim();
        if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return '';
        const fecha = parsearFechaFlexible(str);
        if (!fecha) return '';
        let horas = fecha.getHours();
        const minutos = fecha.getMinutes();
        const ampm = horas >= 12 ? 'PM' : 'AM';
        horas = horas % 12 || 12;
        return `${horas}:${String(minutos).padStart(2, '0')} ${ampm}`;
    } catch (e) {
        return '';
    }
}

function calcularEdad(fechaNacimiento) {
    if (!fechaNacimiento) return null;
    try {
        const hoy = new Date();
        const nacimiento = new Date(fechaNacimiento + 'T00:00:00');
        if (isNaN(nacimiento.getTime())) return null;
        let edad = hoy.getFullYear() - nacimiento.getFullYear();
        const mes = hoy.getMonth() - nacimiento.getMonth();
        if (mes < 0 || (mes === 0 && hoy.getDate() < nacimiento.getDate())) {
            edad--;
        }
        return edad;
    } catch (e) {
        return null;
    }
}

function formatearIdentidad(input) {
    let valor = input.value.replace(/\D/g, '').substring(0, 13);
    if (valor.length > 8) valor = `${valor.substring(0, 4)}-${valor.substring(4, 8)}-${valor.substring(8)}`;
    else if (valor.length > 4) valor = `${valor.substring(0, 4)}-${valor.substring(4)}`;
    input.value = valor;
    validarCampo(input);
}

function formatearTelefono(input) {
    let valor = input.value.replace(/\D/g, '').substring(0, 8);
    if (valor.length > 4) valor = valor.substring(0, 4) + '-' + valor.substring(4, 8);
    input.value = valor;
    validarCampoTelefono(input);
}

function validarCampoTelefono(input) {
    const $campo = $(input);
    $campo.removeClass('is-valid is-invalid');
    $campo.next('.invalid-feedback').remove();
    if (!$campo.val() || $campo.val().trim() === '') return;
    const esValido = /^\d{4}-\d{4}$/.test($campo.val());
    if (esValido) $campo.addClass('is-valid');
    else {
        $campo.addClass('is-invalid');
        $campo.after($('<div>', { class: 'invalid-feedback', text: 'Formato de teléfono inválido. Use: 0000-0000' }));
    }
}

function validarCampo(campo) {
    if (!campo) return;
    const $campo = $(campo);
    if ($campo.hasClass('movil') || $campo.hasClass('movil-emergencia')) {
        validarCampoTelefono(campo);
        return;
    }
    $campo.removeClass('is-valid is-invalid');
    $campo.next('.invalid-feedback').remove();

    const valor = $campo.val();
    if (!$campo.prop('required') && (!valor || valor.trim() === '')) return;

    let esValido = false;
    if ($campo.hasClass('identidad')) {
        esValido = /^\d{4}-\d{4}-\d{5}$/.test($campo.val());
    } else if ($campo.attr('type') === 'date') {
        const fecha = new Date($campo.val());
        const hoy = new Date();
        hoy.setHours(0, 0, 0, 0);
        if ($campo.hasClass('fecha-nacimiento') || $campo.hasClass('fecha-ausencia') || $campo.hasClass('fecha-incidente')) {
            esValido = !isNaN(fecha.getTime()) && fecha <= hoy;
        } else {
            esValido = !isNaN(fecha.getTime());
        }
    } else if ($campo.attr('type') === 'number') {
        const num = parseFloat($campo.val());
        const min = parseFloat($campo.attr('min')) || -Infinity;
        const max = parseFloat($campo.attr('max')) || Infinity;
        esValido = !isNaN(num) && num >= min && num <= max;
    } else if ($campo.is('select')) {
        esValido = $campo.val() !== "" && $campo.val() !== null;
    } else {
        const txt = ($campo.val() || '').trim();
        esValido = txt !== "";
        if ($campo.hasClass('nombre-completo') && esValido) {
            esValido = txt.split(/\s+/).filter(Boolean).length >= 2;
        }
    }

    if (esValido) {
        $campo.addClass('is-valid');
    } else {
        $campo.addClass('is-invalid');
        const msg = $campo.hasClass('identidad') ? 'Formato: 0000-0000-00000'
                  : $campo.hasClass('nombre-completo') ? 'Ingrese nombre y apellido'
                  : 'Este campo es obligatorio o inválido';
        $campo.after($('<div>', { class: 'invalid-feedback', text: msg }));
    }
}

function archivoABase64(file) {
    return new Promise((resolve, reject) => {
        if (!file) return resolve(null);
        if (file.size > 5 * 1024 * 1024) return reject(new Error('El archivo excede 5MB.'));
        const reader = new FileReader();
        reader.onload = e => resolve(e.target.result.split(',')[1]);
        reader.onerror = () => reject(new Error('Error al leer archivo.'));
        reader.readAsDataURL(file);
    });
}

function getDiasSinIncidentes(incidentesList) {
    if (!incidentesList || incidentesList.length === 0) {
        const _perfilInc = obtenerPerfilActivoSeguro();
    const _fechaBaseStr = (_perfilInc && _perfilInc.fechaInicioIncidentes && /^\d{4}-\d{2}-\d{2}$/.test(_perfilInc.fechaInicioIncidentes))
        ? _perfilInc.fechaInicioIncidentes
        : getHoyStr();
    const fechaBase = new Date(_fechaBaseStr + 'T00:00:00');
        return Math.max(0, Math.floor((new Date() - fechaBase) / (1000 * 60 * 60 * 24)));
    }
    const fechas = incidentesList.map(i => new Date(i.fechaIncidente + 'T00:00:00')).filter(d => !isNaN(d.getTime()));
    if (fechas.length === 0) return 0;
    const ultimo = new Date(Math.max(...fechas.map(d => d.getTime())));
    const hoy = new Date();
    if (hoy < ultimo) return 0;
    return Math.floor((hoy - ultimo) / (1000 * 60 * 60 * 24));
}

function calcularRotacionUnificada(colaboradoresActivos, colaboradoresEgresos, fechaInicio, fechaFin) {
    const inicio = new Date(fechaInicio);
    const fin = new Date(fechaFin);

    const activosInicio = colaboradoresActivos.filter(c => new Date(c.fechaInicio + 'T00:00:00') < inicio).length;
    const activosFin = colaboradoresActivos.filter(c => new Date(c.fechaInicio + 'T00:00:00') <= fin).length;
    const egresosPeriodo = colaboradoresEgresos.filter(e => {
        const f = new Date(e.fechaEgreso + 'T00:00:00');
        return f >= inicio && f <= fin;
    }).length;

    const promedio = (activosInicio + activosFin) / 2;
    const porcentaje = promedio > 0 ? (egresosPeriodo / promedio) * 100 : 0;

    return {
        porcentaje: porcentaje.toFixed(2),
        egresos: egresosPeriodo,
        activosInicio,
        activosFin,
        promedio: promedio.toFixed(2)
    };
}

// ==================== CÁLCULO UNIFICADO DE AUSENTISMO Y RECTIFICACIÓN ====================
function calcularAusentismoUnificado(activos, egresos, ausencias, fechaInicio, fechaFin) {
    const ini = new Date(fechaInicio);
    ini.setHours(0, 0, 0, 0);
    const fin = new Date(fechaFin);
    fin.setHours(0, 0, 0, 0);
    if (isNaN(ini.getTime()) || isNaN(fin.getTime()) || fin < ini) return '0.00';

    const mapaCols = new Map();
    (egresos || []).forEach(e => {
        if (e.identidad) mapaCols.set(e.identidad, e);
    });
    (activos || []).forEach(a => {
        if (a.identidad) mapaCols.set(a.identidad, a);
    });

    let diasAusente = 0;
    (ausencias || []).forEach(a => {
        const aIni = new Date(a.fecha + 'T00:00:00');
        const aFin = new Date((a.fechaFin || a.fecha) + 'T00:00:00');
        if (isNaN(aIni.getTime()) || isNaN(aFin.getTime())) return;
        const interIni = aIni < ini ? ini : aIni;
        const interFin = aFin > fin ? fin : aFin;
        if (interIni <= interFin) {
            diasAusente += Math.round((interFin - interIni) / 86400000) + 1;
        }
    });

    let diasLaborablesPosibles = 0;
    mapaCols.forEach(col => {
        if (!col.fechaInicio) return;
        const colIni = new Date(col.fechaInicio + 'T00:00:00');
        if (isNaN(colIni.getTime())) return;
        const colFin = col.fechaEgreso ? new Date(col.fechaEgreso + 'T00:00:00') : fin;
        const efIni = colIni > ini ? colIni : ini;
        const efFin = colFin < fin ? colFin : fin;
        if (efIni <= efFin) {
            for (let d = new Date(efIni); d <= efFin; d.setDate(d.getDate() + 1)) {
                const diaSem = d.getDay();
                if (diaSem >= 1 && diaSem <= 5) diasLaborablesPosibles++;
            }
        }
    });

    return diasLaborablesPosibles > 0
        ? ((diasAusente / diasLaborablesPosibles) * 100).toFixed(2)
        : '0.00';
}

function obtenerRangoFechasStr(fechaIniStr, fechaFinStr) {
    const fechas = [];
    if (!fechaIniStr) return fechas;
    const ini = new Date(fechaIniStr + 'T00:00:00');
    const fin = new Date((fechaFinStr || fechaIniStr) + 'T00:00:00');
    if (isNaN(ini.getTime()) || isNaN(fin.getTime())) return fechas;
    for (let d = new Date(ini); d <= fin; d.setDate(d.getDate() + 1)) {
        const yyyy = d.getFullYear();
        const mm = String(d.getMonth() + 1).padStart(2, '0');
        const dd = String(d.getDate()).padStart(2, '0');
        fechas.push(`${yyyy}-${mm}-${dd}`);
    }
    return fechas;
}

function calcularDatosAsistenciaDia(activos, egresos, ausencias, fechaStr) {
    const ingresosDespues = (activos || []).filter(c => c.fechaInicio && c.fechaInicio > fechaStr).length;
    const egresosDespues = (egresos || []).filter(e => e.fechaEgreso && e.fechaEgreso > fechaStr).length;
    const activosDia = (activos || []).length - ingresosDespues + egresosDespues;

    const egresosDia = (egresos || []).filter(e => e.fechaEgreso === fechaStr).length;
    const ingresosUnicos = new Set();
    (activos || []).forEach(c => { if (c.fechaInicio === fechaStr && c.identidad) ingresosUnicos.add(c.identidad); });
    (egresos || []).forEach(e => { if (e.fechaInicio === fechaStr && e.identidad) ingresosUnicos.add(e.identidad); });
    const ingresosDia = ingresosUnicos.size;

    const identidadesActivas = new Set();
    (activos || []).forEach(c => {
        if (c.identidad && c.fechaInicio && c.fechaInicio <= fechaStr) {
            identidadesActivas.add(c.identidad);
        }
    });
    (egresos || []).forEach(e => {
        if (e.identidad && e.fechaInicio && e.fechaInicio <= fechaStr && e.fechaEgreso && e.fechaEgreso > fechaStr) {
            identidadesActivas.add(e.identidad);
        }
    });

    const ausentesUnicos = new Set();
    (ausencias || []).forEach(a => {
        if (a.cubiertaPorComodin) return;
        const fin = a.fechaFin || a.fecha;
        if (fechaStr >= a.fecha && fechaStr <= fin && identidadesActivas.has(a.identidad)) {
            ausentesUnicos.add(a.identidad);
        }
    });

    const ausentesDia = ausentesUnicos.size;
    return {
        fecha: fechaStr,
        activos: activosDia,
        ausentes: ausentesDia,
        egresos: egresosDia,
        ingresos: ingresosDia,
        presentes: activosDia - ausentesDia
    };
}

function calcularRectificacionDiaAsistencia(regActual, activos, egresos, ingresos, ausencias) {
    const fechaStr = regActual.fecha;
    const activosGuardados = Number(regActual.activos || 0);

    const egresosDia = (egresos || []).filter(e => e.fechaEgreso === fechaStr).length;

    const ingresosUnicos = new Set();
    const fuenteIngresos = (ingresos && ingresos.length > 0) ? ingresos : [...(activos || []), ...(egresos || [])];
    fuenteIngresos.forEach(c => {
        if (c.fechaInicio === fechaStr && c.identidad) ingresosUnicos.add(c.identidad);
    });
    const ingresosDia = ingresosUnicos.size;

    const activosSet = new Set((activos || []).map(c => c.identidad).filter(Boolean));
    const egresadosAntesSet = new Set();
    (egresos || []).forEach(e => {
        if (e.identidad && !activosSet.has(e.identidad) && e.fechaEgreso && e.fechaEgreso <= fechaStr) {
            egresadosAntesSet.add(e.identidad);
        }
    });

    const ausentesUnicos = new Set();
    (ausencias || []).forEach(a => {
        if (a.cubiertaPorComodin) return;
        const fin = a.fechaFin || a.fecha;
        if (a.identidad && fechaStr >= a.fecha && fechaStr <= fin && !egresadosAntesSet.has(a.identidad)) {
            ausentesUnicos.add(a.identidad);
        }
    });

    const ausentesDia = ausentesUnicos.size;
    return {
        fecha: fechaStr,
        activos: activosGuardados,
        ausentes: ausentesDia,
        egresos: egresosDia,
        ingresos: ingresosDia,
        presentes: Math.max(0, activosGuardados - ausentesDia)
    };
}

function rectificarAsistenciaEnCache(cache, fechasAfectadas) {
    const fechasSet = new Set(fechasAfectadas || []);
    if (!cache.asistencia || cache.asistencia.length === 0 || fechasSet.size === 0) return 0;

    let rectificados = 0;
    cache.asistencia = cache.asistencia.map(reg => {
        if (!fechasSet.has(reg.fecha)) return reg;
        const nuevo = calcularRectificacionDiaAsistencia(reg, cache.activos, cache.egresos, cache.ingresos, cache.ausencias);
        if (Number(reg.ausentes) !== nuevo.ausentes ||
            Number(reg.presentes) !== nuevo.presentes ||
            Number(reg.egresos || 0) !== nuevo.egresos ||
            Number(reg.ingresos || 0) !== nuevo.ingresos) {
            rectificados++;
            return { ...reg, ...nuevo, _pendienteSync: true };
        }
        return reg;
    });
    return rectificados;
}

// ==================== DURACIÓN Y VENCIMIENTO DE CONTRATOS ====================
function normalizarDuracionContrato(duracion) {
    const d = String(duracion || '').trim().toLowerCase();
    if (d === '1 año' || d === '1 ano' || d === '12 meses' || d === '12') return '1 año';
    return '6 meses';
}

function obtenerMesesContrato(duracion) {
    return normalizarDuracionContrato(duracion) === '1 año' ? 12 : 6;
}

function calcularFechaVencimientoContrato(fechaInicioStr, duracion) {
    if (!fechaInicioStr) return null;
    const match = String(fechaInicioStr).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    let anio, mes, dia;
    if (match) {
        anio = parseInt(match[1], 10);
        mes = parseInt(match[2], 10) - 1;
        dia = parseInt(match[3], 10);
    } else {
        const dTmp = new Date(fechaInicioStr + 'T00:00:00');
        if (isNaN(dTmp.getTime())) return null;
        anio = dTmp.getFullYear();
        mes = dTmp.getMonth();
        dia = dTmp.getDate();
    }
    const meses = obtenerMesesContrato(duracion);
    const totalMeses = mes + meses;
    const anioDestino = anio + Math.floor(totalMeses / 12);
    const mesDestino = totalMeses % 12;
    const ultimoDiaMesDestino = new Date(anioDestino, mesDestino + 1, 0).getDate();
    const diaAjustado = Math.min(dia, ultimoDiaMesDestino);
    const fechaVencimiento = new Date(anioDestino, mesDestino, diaAjustado);
    // Restar 2 días calendario
    fechaVencimiento.setDate(fechaVencimiento.getDate() - 2);
    // Excepción: si termina siendo día 31, ajustar al día 30 del mismo mes
    if (fechaVencimiento.getDate() === 31) {
        fechaVencimiento.setDate(30);
    }
    fechaVencimiento.setHours(0, 0, 0, 0);
    return fechaVencimiento;
}


// ==================== TEMA OSCURO PARA CHART.JS EN SUBPÁGINAS ====================
(function aplicarTemaChartsGestion() {
    function syncChartTheme() {
        if (typeof Chart === 'undefined' || !Chart.defaults) return;
        const oscuro = document.documentElement.classList.contains('modo-oscuro');
        Chart.defaults.color = oscuro ? '#cbd5e1' : '#666666';
        Chart.defaults.borderColor = oscuro ? 'rgba(148, 163, 184, 0.18)' : 'rgba(0, 0, 0, 0.1)';
        if (Chart.defaults.plugins && Chart.defaults.plugins.title) {
            Chart.defaults.plugins.title.color = oscuro ? '#f1f5f9' : '#2c3e50';
        }
    }
    syncChartTheme();
    document.addEventListener('DOMContentLoaded', syncChartTheme);
    window.addEventListener('pibrisa:theme-change', syncChartTheme);
})();
