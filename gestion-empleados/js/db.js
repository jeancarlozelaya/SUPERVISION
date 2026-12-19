// ==================== MOTOR INDEXEDDB OFFLINE-FIRST (AISLADO POR PERFIL) ====================
const DB_VERSION = 1;
const STORE_CACHE = 'datos_cache';
const STORE_PENDIENTES = 'cola_pendientes';

function obtenerNombreDBActual() {
    if (window.PB_PERFILES && typeof window.PB_PERFILES.obtenerNombreDB === 'function') {
        return window.PB_PERFILES.obtenerNombreDB();
    }
    try {
        if (window.parent && window.parent !== window && window.parent.PB_PERFILES && typeof window.parent.PB_PERFILES.obtenerNombreDB === 'function') {
            return window.parent.PB_PERFILES.obtenerNombreDB();
        }
    } catch (e) {}
    return 'PisosBrillantesSupRRHH_default';
}

const syncChannel = (typeof BroadcastChannel !== 'undefined')
    ? new BroadcastChannel('pb_sup_rrhh_sync_channel')
    : null;

const PB_DB = {
    _dbPromise: null,
    _currentDbName: null,

    async cerrar() {
        if (this._dbPromise) {
            try {
                const db = await this._dbPromise;
                if (db && typeof db.close === 'function') db.close();
            } catch (e) {}
        }
        this._dbPromise = null;
        this._currentDbName = null;
    },

    abrirDB() {
        const dbName = obtenerNombreDBActual();
        if (this._dbPromise && this._currentDbName === dbName) {
            return this._dbPromise;
        }
        if (this._dbPromise && this._currentDbName !== dbName) {
            const prev = this._dbPromise;
            prev.then(db => { try { if (db) db.close(); } catch (e) {} }).catch(() => {});
            this._dbPromise = null;
        }
        this._currentDbName = dbName;
        this._dbPromise = new Promise((resolve, reject) => {
            const request = indexedDB.open(dbName, DB_VERSION);

            request.onupgradeneeded = function(event) {
                const db = event.target.result;
                if (!db.objectStoreNames.contains(STORE_CACHE)) {
                    db.createObjectStore(STORE_CACHE, { keyPath: 'clave' });
                }
                if (!db.objectStoreNames.contains(STORE_PENDIENTES)) {
                    const store = db.createObjectStore(STORE_PENDIENTES, { keyPath: 'id', autoIncrement: true });
                    store.createIndex('timestamp', 'timestamp', { unique: false });
                }
            };

            request.onsuccess = function(event) {
                const db = event.target.result;
                db.onversionchange = () => {
                    try { db.close(); } catch (e) {}
                };
                resolve(db);
            };

            request.onerror = function(event) {
                console.error('Error abriendo IndexedDB:', event.target.error);
                PB_DB._dbPromise = null;
                reject(event.target.error);
            };
        });
        return this._dbPromise;
    },

    async guardarCache(clave, datos) {
        const db = await this.abrirDB();
        const registro = await new Promise((resolve, reject) => {
            const tx = db.transaction([STORE_CACHE], 'readwrite');
            const store = tx.objectStore(STORE_CACHE);
            const item = {
                clave: clave,
                datos: datos,
                updatedAt: new Date().toISOString()
            };
            const req = store.put(item);
            req.onsuccess = () => resolve(item);
            req.onerror = () => reject(req.error);
        });

        return registro;
    },

    async obtenerCache(clave) {
        const db = await this.abrirDB();
        return new Promise((resolve, reject) => {
            const tx = db.transaction([STORE_CACHE], 'readonly');
            const store = tx.objectStore(STORE_CACHE);
            const req = store.get(clave);
            req.onsuccess = () => resolve(req.result ? req.result : null);
            req.onerror = () => reject(req.error);
        });
    },

    async obtenerDatosPrincipales() {
        const reg = await this.obtenerCache('principal');
        if (!reg || !reg.datos) {
            return {
                activos: [],
                ingresos: [],
                egresos: [],
                ausencias: [],
                disciplina: [],
                evaluaciones: [],
                incidentes: [],
                asistencia: [],
                updatedAt: null
            };
        }
        return { ...reg.datos, updatedAt: reg.updatedAt };
    },

    async guardarServidorBase(datos) {
        const copiaBase = JSON.parse(JSON.stringify(datos || {
            activos: [], ingresos: [], egresos: [], ausencias: [],
            disciplina: [], evaluaciones: [], incidentes: [], asistencia: []
        }));
        await this.guardarCache('principal_servidor', copiaBase);
        await this.guardarCache('principal', JSON.parse(JSON.stringify(copiaBase)));
    },

    async asegurarBaseServidor() {
        const base = await this.obtenerCache('principal_servidor');
        if (base && base.datos) return base.datos;
        const actual = await this.obtenerDatosPrincipales();
        const { updatedAt, ...datosLimpios } = actual;
        const copia = JSON.parse(JSON.stringify(datosLimpios));
        await this.guardarCache('principal_servidor', copia);
        return copia;
    },

    async actualizarDatosPrincipales(mutatorFn) {
        const actual = await this.obtenerDatosPrincipales();
        const { updatedAt, ...datosLimpios } = actual;
        const nuevo = mutatorFn(datosLimpios) || datosLimpios;
        await this.guardarCache('principal', nuevo);
        this.notificarCambio('cache_actualizado');
        return nuevo;
    },

    async agregarPendiente(operacion) {
        const pendientesPrevios = await this.contarPendientes();
        if (pendientesPrevios === 0) {
            const actual = await this.obtenerDatosPrincipales();
            const { updatedAt, ...datosLimpios } = actual;
            await this.guardarCache('principal_servidor', JSON.parse(JSON.stringify(datosLimpios)));
        } else {
            await this.asegurarBaseServidor();
        }

        const autor = (typeof obtenerUsuarioActualSup === 'function')
            ? obtenerUsuarioActualSup()
            : { nombre: 'Usuario', foto: '', email: '', uid: '' };

        const envioId = operacion.envioId
            || (typeof generarEnvioId === 'function'
                ? generarEnvioId('ENV')
                : ('ENV-' + Date.now().toString(36).toUpperCase() + '-' + Math.random().toString(36).slice(2, 10).toUpperCase()));

        const db = await this.abrirDB();
        const item = {
            envioId,
            timestamp: new Date().toISOString(),
            titulo: operacion.titulo || operacion.accion,
            detalle: operacion.detalle || '',
            destino: operacion.destino || 'principal', // 'principal' | 'permisos' | 'buzon' | 'carnets'
            accion: operacion.accion,
            payload: operacion.payload || {},
            fotos: operacion.fotos || [], // [{ colaborador, archivoBase64, esEdicion }]
            autorNombre: operacion.autorNombre || autor.nombre || 'Usuario',
            autorFoto: operacion.autorFoto !== undefined ? operacion.autorFoto : (autor.foto || ''),
            autorEmail: operacion.autorEmail || autor.email || '',
            estado: 'pendiente',
            errorMsg: ''
        };

        const id = await new Promise((resolve, reject) => {
            const tx = db.transaction([STORE_PENDIENTES], 'readwrite');
            const store = tx.objectStore(STORE_PENDIENTES);
            const req = store.add(item);
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });

        this.notificarCambio('pendiente_agregado', { id, item });
        return id;
    },

    async obtenerPendientes() {
        const db = await this.abrirDB();
        return new Promise((resolve, reject) => {
            const tx = db.transaction([STORE_PENDIENTES], 'readonly');
            const store = tx.objectStore(STORE_PENDIENTES);
            const req = store.getAll();
            req.onsuccess = () => {
                const lista = (req.result || []).sort((a, b) => a.id - b.id);
                resolve(lista);
            };
            req.onerror = () => reject(req.error);
        });
    },

    async actualizarEstadoPendiente(id, estado, errorMsg = '') {
        const db = await this.abrirDB();
        return new Promise((resolve, reject) => {
            const tx = db.transaction([STORE_PENDIENTES], 'readwrite');
            const store = tx.objectStore(STORE_PENDIENTES);
            const getReq = store.get(id);
            getReq.onsuccess = () => {
                const item = getReq.result;
                if (!item) return resolve();
                item.estado = estado;
                item.errorMsg = errorMsg;
                const putReq = store.put(item);
                putReq.onsuccess = () => resolve();
                putReq.onerror = () => reject(putReq.error);
            };
            getReq.onerror = () => reject(getReq.error);
        });
    },

    async eliminarPendiente(id) {
        const db = await this.abrirDB();
        await new Promise((resolve, reject) => {
            const tx = db.transaction([STORE_PENDIENTES], 'readwrite');
            const store = tx.objectStore(STORE_PENDIENTES);
            const req = store.delete(id);
            req.onsuccess = () => resolve();
            req.onerror = () => reject(req.error);
        });
        this.notificarCambio('pendiente_eliminado', { id });
    },

    _parsearJsonSeguro(valor, fallback = null) {
        if (valor === null || valor === undefined) return fallback;
        if (typeof valor === 'object') return valor;
        try {
            return JSON.parse(valor);
        } catch (e) {
            return fallback;
        }
    },

    aplicarOperacionEnCache(cache, item) {
        if (!cache || !item || item.destino !== 'principal') return cache;
        const p = item.payload || {};
        const autorMeta = {
            modificadoPor: item.autorNombre || '',
            modificadoPorFoto: item.autorFoto || '',
            modificadoEn: item.timestamp || new Date().toISOString(),
            _pendienteSync: true
        };

        const mapaFotos = new Map();
        (item.fotos || []).forEach(f => {
            const colFoto = this._parsearJsonSeguro(f.colaborador, {});
            if (colFoto && colFoto.identidad && f.archivoBase64) {
                mapaFotos.set(String(colFoto.identidad).trim(), `data:image/jpeg;base64,${f.archivoBase64}`);
            }
        });

        cache.activos = Array.isArray(cache.activos) ? cache.activos : [];
        cache.ingresos = Array.isArray(cache.ingresos) ? cache.ingresos : [];
        cache.egresos = Array.isArray(cache.egresos) ? cache.egresos : [];
        cache.ausencias = Array.isArray(cache.ausencias) ? cache.ausencias : [];
        cache.disciplina = Array.isArray(cache.disciplina) ? cache.disciplina : [];
        cache.evaluaciones = Array.isArray(cache.evaluaciones) ? cache.evaluaciones : [];
        cache.incidentes = Array.isArray(cache.incidentes) ? cache.incidentes : [];
        cache.asistencia = Array.isArray(cache.asistencia) ? cache.asistencia : [];

        const rectificar = (fechas) => {
            if (typeof rectificarAsistenciaEnCache === 'function' && fechas && fechas.length > 0) {
                rectificarAsistenciaEnCache(cache, fechas);
            }
        };

        const rectificarDesde = (fechaMin) => {
            if (!fechaMin || typeof rectificarAsistenciaEnCache !== 'function') return;
            const fechasExistentes = (cache.asistencia || []).map(a => a.fecha).filter(f => f && f >= fechaMin);
            if (fechasExistentes.length > 0) rectificarAsistenciaEnCache(cache, fechasExistentes);
        };

        switch (item.accion) {
            case 'registrar_colaboradores_masivo': {
                const lista = this._parsearJsonSeguro(p.datos, []) || [];
                const fechas = [];
                lista.forEach(col => {
                    const id = String(col.identidad || '').trim();
                    const reg = {
                        ...col,
                        fotoUrl: mapaFotos.get(id) || col.fotoUrl || '',
                        ...autorMeta
                    };
                    cache.activos.push(reg);
                    cache.ingresos.push({ ...reg });
                    if (col.fechaInicio) fechas.push(col.fechaInicio);
                });
                fechas.sort();
                if (fechas.length > 0) rectificarDesde(fechas[0]);
                break;
            }
            case 'editar_colaborador': {
                const orig = this._parsearJsonSeguro(p.colaboradorOriginal, {}) || {};
                const nuevos = this._parsearJsonSeguro(p.datosNuevos, {}) || {};
                const fotoNueva = mapaFotos.get(String(nuevos.identidad || orig.identidad || '').trim());
                const actualizar = (arr) => arr.map(c =>
                    (c.identidad === orig.identidad && c.nombre === orig.nombre)
                        ? { ...c, ...nuevos, fotoUrl: fotoNueva || c.fotoUrl || '', ...autorMeta }
                        : c
                );
                cache.activos = actualizar(cache.activos);
                cache.ingresos = actualizar(cache.ingresos);
                if (nuevos.fechaInicio && orig.fechaInicio && nuevos.fechaInicio !== orig.fechaInicio) {
                    rectificarDesde(nuevos.fechaInicio < orig.fechaInicio ? nuevos.fechaInicio : orig.fechaInicio);
                }
                break;
            }
            case 'eliminar_colaborador': {
                const col = this._parsearJsonSeguro(p.colaborador, {}) || {};
                cache.activos = cache.activos.filter(c => !(c.identidad === col.identidad && c.nombre === col.nombre));
                cache.egresos.push({
                    ...col,
                    fechaEgreso: p.fechaEgreso || '',
                    razon: p.razon || '',
                    ...autorMeta
                });
                if (p.fechaEgreso) rectificarDesde(p.fechaEgreso);
                break;
            }
            case 'reingresar_colaborador': {
                const col = this._parsearJsonSeguro(p.colaborador, {}) || {};
                const fotoNueva = mapaFotos.get(String(col.identidad || '').trim());
                const fechaInicioNueva = p.fechaReingreso || col.fechaInicio || '';
                const nuevoActivo = {
                    ...col,
                    fechaInicio: fechaInicioNueva,
                    duracionContrato: p.duracionContrato || col.duracionContrato || '6 meses',
                    fotoUrl: fotoNueva || col.fotoUrl || '',
                    ...autorMeta
                };
                delete nuevoActivo.fechaEgreso;
                delete nuevoActivo.razon;
                cache.activos.push(nuevoActivo);
                cache.ingresos.push({ ...nuevoActivo });
                if (fechaInicioNueva) rectificarDesde(fechaInicioNueva);
                break;
            }
            case 'registrar_ausencias_masivo': {
                const lista = this._parsearJsonSeguro(p.datos, []) || [];
                const fechas = [];
                lista.forEach(a => {
                    const nombreEntrada = a.colaborador || a.nombre || '';
                    const col = cache.activos.find(c =>
                        (a.identidad && c.identidad === a.identidad)
                        || (nombreEntrada && c.nombre && c.nombre.toLowerCase() === nombreEntrada.toLowerCase())
                    );
                    const reg = {
                        fecha: a.fecha,
                        fechaFin: a.fechaFin || a.fecha,
                        identidad: a.identidad || (col ? col.identidad : ''),
                        nombre: nombreEntrada || (col ? col.nombre : ''),
                        fechaNacimiento: a.fechaNacimiento || (col ? col.fechaNacimiento || '' : ''),
                        sexo: a.sexo || (col ? col.sexo || '' : ''),
                        motivo: a.motivo || a.tipo || '',
                        diasIncapacidad: Number(a.diasIncapacidad) || 1,
                        observaciones: a.observaciones || a.razon || '',
                        cubiertaPorComodin: Boolean(a.cubiertaPorComodin),
                        comodinIdentidad: a.cubiertaPorComodin ? (a.comodinIdentidad || '') : '',
                        comodinNombre: a.cubiertaPorComodin ? (a.comodinNombre || '') : '',
                        ...autorMeta
                    };
                    cache.ausencias.push(reg);
                    if (typeof obtenerRangoFechasStr === 'function') {
                        fechas.push(...obtenerRangoFechasStr(reg.fecha, reg.fechaFin));
                    }
                });
                rectificar(fechas);
                break;
            }
            case 'editar_ausencia': {
                const orig = this._parsearJsonSeguro(p.ausenciaOriginal, {}) || {};
                const nuevos = this._parsearJsonSeguro(p.datosNuevos, {}) || {};
                const origEnCache = cache.ausencias.find(a => a.identidad === orig.identidad && a.fecha === orig.fecha);
                cache.ausencias = cache.ausencias.map(a =>
                    (a.identidad === orig.identidad && a.fecha === orig.fecha)
                        ? { ...a, ...nuevos, ...autorMeta }
                        : a
                );
                if (typeof obtenerRangoFechasStr === 'function') {
                    rectificar([
                        ...obtenerRangoFechasStr(orig.fecha, (origEnCache && origEnCache.fechaFin) || orig.fechaFin || orig.fecha),
                        ...obtenerRangoFechasStr(nuevos.fecha, nuevos.fechaFin || nuevos.fecha)
                    ]);
                }
                break;
            }
            case 'eliminar_ausencia': {
                const target = cache.ausencias.find(a =>
                    a.identidad === p.identidad && a.fecha === p.fecha
                );
                cache.ausencias = cache.ausencias.filter(a =>
                    !(a.identidad === p.identidad && a.fecha === p.fecha)
                );
                if (target && typeof obtenerRangoFechasStr === 'function') {
                    rectificar(obtenerRangoFechasStr(target.fecha, target.fechaFin || target.fecha));
                }
                break;
            }
            case 'registrar_disciplina_masivo': {
                const lista = this._parsearJsonSeguro(p.datos, []) || [];
                lista.forEach(d => {
                    cache.disciplina.push({
                        identidad: d.identidad,
                        nombre: d.nombre,
                        fechaFalta: d.fechaFalta,
                        fechaLlamadoAtencion: d.fechaLlamado || d.fechaLlamadoAtencion,
                        motivo: d.motivo || '',
                        descripcionFaltas: d.motivo || d.descripcionFaltas || '',
                        observaciones: d.observaciones || '',
                        fotoUrl: '',
                        ...autorMeta
                    });
                });
                break;
            }
            case 'eliminar_disciplina': {
                const fTarget = p.fechaFalta || p.fecha;
                cache.disciplina = cache.disciplina.filter(d =>
                    !(d.identidad === p.identidad && d.fechaFalta === fTarget)
                );
                break;
            }
            case 'eliminar_evaluacion': {
                const fTarget = p.fechaEvaluacion || p.fecha;
                cache.evaluaciones = cache.evaluaciones.filter(e =>
                    !(e.identidad === p.identidad && e.fechaEvaluacion === fTarget)
                );
                break;
            }
            case 'registrar_incidentes_masivo': {
                const lista = this._parsearJsonSeguro(p.datos, []) || [];
                lista.forEach(i => {
                    cache.incidentes.push({ ...i, ...autorMeta });
                });
                break;
            }
            case 'editar_incidente': {
                const orig = this._parsearJsonSeguro(p.incidenteOriginal, {}) || {};
                const nuevos = this._parsearJsonSeguro(p.datosNuevos, {}) || {};
                const fOrig = orig.fechaIncidente || orig.fecha;
                cache.incidentes = cache.incidentes.map(i =>
                    (i.identidad === orig.identidad && i.fechaIncidente === fOrig)
                        ? { ...i, ...nuevos, ...autorMeta }
                        : i
                );
                break;
            }
            case 'eliminar_incidente': {
                const fTarget = p.fechaIncidente || p.fecha;
                cache.incidentes = cache.incidentes.filter(i =>
                    !(i.identidad === p.identidad && i.fechaIncidente === fTarget)
                );
                break;
            }
            case 'registrar_asistencia': {
                const reg = {
                    fecha: p.fecha,
                    activos: Number(p.activos || 0),
                    ausentes: Number(p.ausentes || 0),
                    egresos: Number(p.egresos || 0),
                    ingresos: Number(p.ingresos || 0),
                    presentes: Number(p.presentes || 0),
                    ...autorMeta
                };
                const idx = cache.asistencia.findIndex(r => r.fecha === reg.fecha);
                if (idx >= 0) cache.asistencia[idx] = reg;
                else cache.asistencia.push(reg);
                break;
            }
            case 'registrar_asistencia_masivo': {
                const lista = this._parsearJsonSeguro(p.datos, []) || [];
                lista.forEach(r => {
                    const idx = cache.asistencia.findIndex(x => x.fecha === r.fecha);
                    const reg = { ...r, ...autorMeta };
                    if (idx >= 0) cache.asistencia[idx] = reg;
                    else cache.asistencia.push(reg);
                });
                break;
            }
            case 'eliminar_asistencia': {
                cache.asistencia = cache.asistencia.filter(r => r.fecha !== p.fecha);
                break;
            }
            default:
                break;
        }
        return cache;
    },

    async descartarPendientes(ids = []) {
        const listaIds = Array.isArray(ids) ? ids.map(Number).filter(n => !isNaN(n)) : [];
        if (listaIds.length === 0) return false;

        const db = await this.abrirDB();
        await new Promise((resolve, reject) => {
            const tx = db.transaction([STORE_PENDIENTES], 'readwrite');
            const store = tx.objectStore(STORE_PENDIENTES);
            listaIds.forEach(id => store.delete(id));
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
        });

        const baseReg = await this.obtenerCache('principal_servidor');
        if (baseReg && baseReg.datos) {
            const restantes = await this.obtenerPendientes();
            const reconstruido = JSON.parse(JSON.stringify(baseReg.datos));
            restantes.forEach(item => {
                if (item.destino === 'principal') {
                    this.aplicarOperacionEnCache(reconstruido, item);
                }
            });
            await this.guardarCache('principal', reconstruido);
        }

        this.notificarCambio('cambios_descartados', { ids: listaIds });
        return true;
    },

    async contarPendientes() {
        const db = await this.abrirDB();
        return new Promise((resolve, reject) => {
            const tx = db.transaction([STORE_PENDIENTES], 'readonly');
            const store = tx.objectStore(STORE_PENDIENTES);
            const req = store.count();
            req.onsuccess = () => resolve(req.result || 0);
            req.onerror = () => reject(req.error);
        });
    },

    notificarCambio(evento, detalle = {}) {
        const mensaje = { tipo: 'PB_DB_EVENT', evento, detalle, origen: window.location.pathname };
        if (syncChannel) {
            syncChannel.postMessage(mensaje);
        }
        try {
            if (window.parent && window.parent !== window) {
                window.parent.postMessage(mensaje, '*');
            }
        } catch (e) {}
    }
};
window.PB_DB = PB_DB;

// ==================== INTEGRACIÓN DE SUBPÁGINAS EN IFRAME ====================
(function inicializarIntegracionSubpagina() {
    if (typeof window === 'undefined' || !window.parent || window.parent === window) return;

    function inyectarEstilosSubpagina() {
        const head = document.head || document.getElementsByTagName('head')[0];
        if (!head || document.getElementById('pb-inline-iframe-style')) return;
        const st = document.createElement('style');
        st.id = 'pb-inline-iframe-style';
        st.textContent = `
            html, body {
                height: auto !important;
                min-height: 0 !important;
                overflow-x: hidden !important;
                overflow-y: hidden !important;
            }
            body.subpage-body {
                display: flow-root !important;
                padding: 4px !important;
            }
            #contenedor-sugerencias > div,
            #contenedor-carnets > div,
            #contenedor-permisos > div {
                max-height: none !important;
                overflow-y: visible !important;
            }
        `;
        head.appendChild(st);
    }

    function calcularAlturaContenido() {
        const body = document.body;
        if (!body) return 450;
        let maxBottom = 0;
        const children = body.children;
        for (let i = 0; i < children.length; i++) {
            const el = children[i];
            const tag = el.tagName;
            if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'LINK') continue;
            if (el.id === 'overlay' || el.id === '__pb_swal_shadow' || el.classList.contains('modal') || el.classList.contains('swal2-container')) continue;
            const cs = window.getComputedStyle(el);
            if (cs.display === 'none' || cs.position === 'fixed') continue;
            const rect = el.getBoundingClientRect();
            const mb = parseFloat(cs.marginBottom) || 0;
            const bottom = rect.bottom + window.scrollY + mb;
            if (bottom > maxBottom) maxBottom = bottom;
        }
        const bodyPb = parseFloat(window.getComputedStyle(body).paddingBottom) || 0;
        return Math.max(450, Math.ceil(maxBottom + bodyPb + 16));
    }

    let ultimaAlturaEnviada = 0;
    function reportarAltura(forzar = false) {
        if (!document.body) return;
        const altura = calcularAlturaContenido();
        if (forzar || Math.abs(altura - ultimaAlturaEnviada) > 2) {
            ultimaAlturaEnviada = altura;
            try {
                window.parent.postMessage({ tipo: 'PB_IFRAME_ALTURA', altura }, '*');
            } catch (e) {}
        }
    }

    function intentarRegistrarPuenteDirecto() {
        try {
            if (typeof window.parent.__pbRegistrarSubpagina === 'function') {
                window.parent.__pbRegistrarSubpagina(window);
                return true;
            }
        } catch (e) {}
        return false;
    }

    // Puente completo por postMessage (compatible con file://, didOpen, preConfirm, willClose, DOM dinámico, Chart.js y archivos)
    function instalarPuentePostMessageFallback() {
        if (!window.Swal || window.Swal.__pbBridged) return;

        const sesionesSwal = new Map();
        let reqCounter = 0;
        let reqActivoId = null;
        let shadowEl = null;
        let shadowObserver = null;
        let validationMsgCapturado = '';

        function obtenerRutaIndice(el) {
            const path = [];
            let curr = el;
            while (curr && curr !== shadowEl) {
                const parent = curr.parentNode;
                if (!parent) return null;
                path.unshift(Array.prototype.indexOf.call(parent.children, curr));
                curr = parent;
            }
            return curr === shadowEl ? path : null;
        }

        function resolverRutaIndice(path) {
            if (!shadowEl || !Array.isArray(path)) return null;
            let curr = shadowEl;
            for (const idx of path) {
                if (!curr || !curr.children || !curr.children[idx]) return null;
                curr = curr.children[idx];
            }
            return curr;
        }

        function enviarParcheContenedor(targetEl) {
            if (!reqActivoId || !shadowEl || !targetEl) return;
            if (targetEl.querySelector && targetEl.querySelector('canvas')) return;
            const path = targetEl === shadowEl ? [] : obtenerRutaIndice(targetEl);
            if (!path) return;
            try {
                window.parent.postMessage({
                    tipo: 'PB_SWAL_PATCH_HTML',
                    reqId: reqActivoId,
                    targetId: targetEl.id || '',
                    path,
                    html: targetEl.innerHTML
                }, '*');
            } catch (e) {}
        }

        function enviarParcheAtributo(targetEl) {
            if (!reqActivoId || !shadowEl || !targetEl || targetEl === shadowEl) return;
            const path = obtenerRutaIndice(targetEl);
            if (!path && !targetEl.id) return;
            try {
                window.parent.postMessage({
                    tipo: 'PB_SWAL_PATCH_ATTR',
                    reqId: reqActivoId,
                    targetId: targetEl.id || '',
                    path,
                    className: targetEl.className || '',
                    src: targetEl.tagName === 'IMG' ? (targetEl.getAttribute('src') || targetEl.src || '') : undefined,
                    previewSrc: targetEl.hasAttribute('data-preview-src') ? (targetEl.getAttribute('data-preview-src') || '') : undefined
                }, '*');
            } catch (e) {}
        }

        function obtenerOCrearShadow(htmlStr) {
            limpiarShadow();
            shadowEl = document.createElement('div');
            shadowEl.id = '__pb_swal_shadow';
            shadowEl.style.cssText = 'position:absolute;left:-99999px;top:0;width:600px;visibility:hidden;pointer-events:none;';
            shadowEl.innerHTML = htmlStr || '';
            (document.body || document.documentElement).appendChild(shadowEl);

            if (typeof MutationObserver !== 'undefined') {
                const pendientesMut = new Set();
                const pendientesAttr = new Set();
                let programado = false;
                shadowObserver = new MutationObserver((mutations) => {
                    for (const m of mutations) {
                        if (m.type === 'attributes') {
                            if (m.target && m.target !== shadowEl) {
                                pendientesAttr.add(m.target);
                            }
                            continue;
                        }
                        if (m.type !== 'childList') continue;
                        let node = m.target;
                        while (node && node !== shadowEl && !node.id) {
                            node = node.parentNode;
                        }
                        if (node) pendientesMut.add(node);
                    }
                    if (!programado && (pendientesMut.size > 0 || pendientesAttr.size > 0)) {
                        programado = true;
                        setTimeout(() => {
                            programado = false;
                            const lista = Array.from(pendientesMut);
                            const listaAttr = Array.from(pendientesAttr);
                            pendientesMut.clear();
                            pendientesAttr.clear();
                            lista.forEach(el => enviarParcheContenedor(el));
                            listaAttr.forEach(el => enviarParcheAtributo(el));
                        }, 16);
                    }
                });
                shadowObserver.observe(shadowEl, {
                    childList: true,
                    subtree: true,
                    attributes: true,
                    attributeFilter: ['class', 'src', 'data-preview-src']
                });
            }

            return shadowEl;
        }

        function limpiarShadow() {
            if (shadowObserver) {
                try { shadowObserver.disconnect(); } catch (e) {}
                shadowObserver = null;
            }
            if (shadowEl && shadowEl.parentNode) {
                shadowEl.remove();
            }
            shadowEl = null;
        }

        function base64AFile(fileObj) {
            const bin = atob(fileObj.base64);
            const len = bin.length;
            const bytes = new Uint8Array(len);
            for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
            return new File([bytes], fileObj.name || 'archivo.jpg', {
                type: fileObj.type || 'image/jpeg',
                lastModified: fileObj.lastModified || Date.now()
            });
        }

        function aplicarCamposAlShadow(fields) {
            if (!shadowEl || !fields) return;
            Object.entries(fields).forEach(([id, val]) => {
                const el = shadowEl.querySelector('#' + CSS.escape(id));
                if (!el) return;
                if (el.type === 'file') {
                    try {
                        const dt = new DataTransfer();
                        if (val && val.__pbFile && val.base64) {
                            const f = base64AFile(val);
                            dt.items.add(f);
                            el.__pbRemoteFile = f;
                        } else {
                            el.__pbRemoteFile = null;
                        }
                        el.files = dt.files;
                    } catch (e) {
                        el.__pbRemoteFile = (val && val.__pbFile && val.base64) ? base64AFile(val) : null;
                    }
                } else if (el.type === 'checkbox' || el.type === 'radio') {
                    el.checked = Boolean(val);
                } else {
                    el.value = val !== null && val !== undefined ? val : '';
                }
            });
        }

        // Interceptar <style> agregados durante didOpen para retransmitirlos a Gestión de Empleados
        if (document.head && !document.head.__pbPostMsgStyleHooked) {
            const origAppend = document.head.appendChild.bind(document.head);
            document.head.appendChild = function(node) {
                const res = origAppend(node);
                if (reqActivoId && node && node.tagName === 'STYLE') {
                    try {
                        window.parent.postMessage({
                            tipo: 'PB_SWAL_STYLE',
                            reqId: reqActivoId,
                            css: node.textContent
                        }, '*');
                    } catch (e) {}
                }
                return res;
            };
            document.head.__pbPostMsgStyleHooked = true;
        }

        // Interceptar Chart.js si se crea sobre un canvas del shadow durante didOpen
        if (typeof window.Chart === 'function' && !window.Chart.__pbPostMsgHooked) {
            const OrigChart = window.Chart;
            const BridgedChart = function(ctxOrEl, config) {
                const canvas = ctxOrEl && ctxOrEl.canvas ? ctxOrEl.canvas : ctxOrEl;
                if (reqActivoId && shadowEl && canvas && shadowEl.contains(canvas)) {
                    try {
                        const configLimpia = JSON.parse(JSON.stringify(config));
                        window.parent.postMessage({
                            tipo: 'PB_SWAL_CHART',
                            reqId: reqActivoId,
                            canvasId: canvas.id,
                            config: configLimpia
                        }, '*');
                    } catch (e) {}
                    return { destroy: () => {}, update: () => {} };
                }
                return new OrigChart(ctxOrEl, config);
            };
            Object.assign(BridgedChart, OrigChart);
            BridgedChart.prototype = OrigChart.prototype;
            BridgedChart.__pbPostMsgHooked = true;
            window.Chart = BridgedChart;
        }

        // Escuchar eventos que envía Gestión de Empleados hacia este iframe
        window.addEventListener('message', async (event) => {
            if (!event.data || !event.data.tipo) return;
            const { tipo, reqId } = event.data;
            const sesion = sesionesSwal.get(reqId);

            if (tipo === 'PB_SWAL_DID_OPEN' && sesion) {
                reqActivoId = reqId;
                const sEl = obtenerOCrearShadow(sesion.html || '');
                if (typeof sesion.didOpen === 'function') {
                    try {
                        sesion.didOpen(sEl);
                    } catch (err) {
                        console.error('Error en didOpen remoto:', err);
                    }
                }
                return;
            }

            if (tipo === 'PB_SWAL_EVENT' && shadowEl && reqId === reqActivoId) {
                const target = event.data.targetId
                    ? shadowEl.querySelector('#' + CSS.escape(event.data.targetId))
                    : resolverRutaIndice(event.data.path);
                if (target) {
                    if (target.type === 'checkbox' || target.type === 'radio') {
                        target.checked = Boolean(event.data.checked);
                    } else if (event.data.value !== undefined) {
                        target.value = event.data.value;
                    }
                    target.dispatchEvent(new Event(event.data.eventType || 'input', { bubbles: true }));
                    if (window.jQuery) {
                        try { window.jQuery(target).trigger(event.data.eventType || 'input'); } catch (e) {}
                    }
                }
                return;
            }

            if (tipo === 'PB_SWAL_FILE_CHANGE' && shadowEl && reqId === reqActivoId) {
                const target = event.data.targetId
                    ? shadowEl.querySelector('#' + CSS.escape(event.data.targetId))
                    : resolverRutaIndice(event.data.path);
                if (target && target.type === 'file') {
                    const fData = event.data.file;
                    let fileObj = null;
                    if (fData && fData.__pbFile && fData.base64) {
                        try { fileObj = base64AFile(fData); } catch (e) {}
                    }
                    target.__pbRemoteFile = fileObj;
                    try {
                        const dt = new DataTransfer();
                        if (fileObj) dt.items.add(fileObj);
                        target.files = dt.files;
                    } catch (e) {}
                    target.dispatchEvent(new Event('change', { bubbles: true }));
                    if (window.jQuery) {
                        try { window.jQuery(target).trigger('change'); } catch (e) {}
                    }
                }
                return;
            }

            if (tipo === 'PB_SWAL_CLICK' && shadowEl && reqId === reqActivoId) {
                const target = event.data.targetId
                    ? shadowEl.querySelector('#' + CSS.escape(event.data.targetId))
                    : resolverRutaIndice(event.data.path);
                if (target) {
                    try { target.click(); } catch (e) {
                        if (window.jQuery) window.jQuery(target).trigger('click');
                    }
                }
                return;
            }

            if (tipo === 'PB_SWAL_INVOKE') {
                try {
                    const fn = new Function('event', event.data.code || '');
                    fn.call(window, { type: event.data.eventType || 'click' });
                } catch (err) {
                    console.error('Error ejecutando acción remota desde Swal:', err);
                }
                return;
            }

            if (tipo === 'PB_SWAL_PRECONFIRM' && sesion) {
                aplicarCamposAlShadow(event.data.fields);
                validationMsgCapturado = '';
                try {
                    const val = typeof sesion.preConfirm === 'function' ? await sesion.preConfirm() : true;
                    if (val === false || validationMsgCapturado) {
                        window.parent.postMessage({
                            tipo: 'PB_SWAL_PRECONFIRM_RES',
                            reqId,
                            valid: false,
                            validationMessage: validationMsgCapturado || ''
                        }, '*');
                    } else {
                        sesion.ultimoValor = val;
                        window.parent.postMessage({
                            tipo: 'PB_SWAL_PRECONFIRM_RES',
                            reqId,
                            valid: true
                        }, '*');
                    }
                } catch (err) {
                    window.parent.postMessage({
                        tipo: 'PB_SWAL_PRECONFIRM_RES',
                        reqId,
                        valid: false,
                        validationMessage: err.message || 'Error de validación'
                    }, '*');
                }
                return;
            }

            if (tipo === 'PB_SWAL_WILL_CLOSE' && sesion) {
                if (typeof sesion.willClose === 'function') {
                    try { sesion.willClose(shadowEl); } catch (e) {}
                }
                if (reqActivoId === reqId) {
                    reqActivoId = null;
                    limpiarShadow();
                }
                return;
            }

            if (tipo === 'PB_SWAL_RESULT' && sesion) {
                sesionesSwal.delete(reqId);
                const result = event.data.result || { isDismissed: true };
                if (result.isConfirmed && sesion.ultimoValor !== undefined) {
                    result.value = sesion.ultimoValor;
                }
                sesion.resolve(result);
            }
        });

        const origSwal = window.Swal;
        origSwal.getPopup = function() {
            return shadowEl || document.querySelector('.swal2-popup');
        };
        origSwal.getHtmlContainer = function() {
            return shadowEl || document.querySelector('.swal2-html-container');
        };
        origSwal.showValidationMessage = function(msg) {
            validationMsgCapturado = msg || '';
            try {
                window.parent.postMessage({ tipo: 'PB_SWAL_VALIDATION', msg: validationMsgCapturado }, '*');
            } catch (e) {}
        };
        origSwal.close = function() {
            try {
                window.parent.postMessage({ tipo: 'PB_SWAL_CLOSE' }, '*');
            } catch (e) {}
        };

        origSwal.fire = function(...args) {
            let opts = {};
            if (args.length === 1 && args[0] && typeof args[0] === 'object') {
                opts = Object.assign({}, args[0]);
            } else {
                opts = { title: args[0], html: args[1], icon: args[2] };
            }

            const reqId = 'pb_swal_' + (++reqCounter) + '_' + Date.now();
            const safeOpts = {};
            const camposSerializables = [
                'title', 'titleText', 'html', 'text', 'icon', 'footer',
                'showConfirmButton', 'showCancelButton', 'showDenyButton', 'showCloseButton',
                'confirmButtonText', 'cancelButtonText', 'denyButtonText',
                'confirmButtonColor', 'cancelButtonColor', 'denyButtonColor',
                'timer', 'timerProgressBar', 'toast', 'position', 'width', 'maxWidth',
                'background', 'backdrop', 'input', 'inputLabel', 'inputPlaceholder',
                'inputValue', 'inputOptions', 'inputAttributes', 'allowOutsideClick',
                'allowEscapeKey', 'customClass'
            ];
            camposSerializables.forEach(k => {
                if (opts[k] !== undefined) safeOpts[k] = opts[k];
            });

            return new Promise((resolve) => {
                sesionesSwal.set(reqId, {
                    html: opts.html || '',
                    didOpen: opts.didOpen,
                    preConfirm: opts.preConfirm,
                    willClose: opts.willClose,
                    ultimoValor: undefined,
                    resolve
                });
                window.parent.postMessage({
                    tipo: 'PB_SWAL_FIRE',
                    reqId,
                    opts: safeOpts,
                    hasDidOpen: typeof opts.didOpen === 'function',
                    hasPreConfirm: typeof opts.preConfirm === 'function',
                    hasWillClose: typeof opts.willClose === 'function'
                }, '*');
            });
        };
        origSwal.__pbBridged = true;
    }

    function iniciarObservadores() {
        inyectarEstilosSubpagina();
        if (!intentarRegistrarPuenteDirecto()) {
            instalarPuentePostMessageFallback();
        }
        reportarAltura(true);

        let rafId = null;
        const programarReporteAltura = () => {
            if (rafId !== null) return;
            rafId = requestAnimationFrame(() => {
                rafId = null;
                reportarAltura(false);
            });
        };

        const tieneResizeObserver = typeof ResizeObserver !== 'undefined';
        if (tieneResizeObserver && document.body) {
            const ro = new ResizeObserver(programarReporteAltura);
            ro.observe(document.body);
        }
        if (typeof MutationObserver !== 'undefined' && document.body) {
            const mo = new MutationObserver(programarReporteAltura);
            mo.observe(document.body, { childList: true, subtree: true, attributes: true });
        }
        window.addEventListener('resize', () => reportarAltura(true));
        if (!tieneResizeObserver) {
            setInterval(() => reportarAltura(false), 1000);
        }
    }

    inyectarEstilosSubpagina();
    intentarRegistrarPuenteDirecto();

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', iniciarObservadores);
    } else {
        iniciarObservadores();
    }
    window.addEventListener('load', () => {
        inyectarEstilosSubpagina();
        intentarRegistrarPuenteDirecto();
        reportarAltura(true);
    });
})();
