// ==================== GESTIÓN DE PERFILES (PROYECTO / UBICACIÓN) ====================
(function (global) {
    'use strict';

    const STORAGE_PERFILES_KEY = 'pb_sup_ge_perfiles_v2';
    const STORAGE_ACTIVO_KEY = 'pb_sup_ge_perfil_activo_v2';
    
    function normalizarTexto(v) {
        return String(v || '').trim();
    }

    function normalizarClave(v) {
        return String(v || '')
            .trim()
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '');
    }

    function obtenerAuthRef() {
        try {
            if (global.SUPERVISION_AUTH) return global.SUPERVISION_AUTH;
            if (global.parent && global.parent !== global && global.parent.SUPERVISION_AUTH) {
                return global.parent.SUPERVISION_AUTH;
            }
        } catch (e) {}
        return null;
    }

    function obtenerFbRef() {
        try {
            if (global.SUPERVISION_FB) return global.SUPERVISION_FB;
            if (global.parent && global.parent !== global && global.parent.SUPERVISION_FB) {
                return global.parent.SUPERVISION_FB;
            }
        } catch (e) {}
        return null;
    }

    function obtenerUsuarioActual() {
        try {
            const auth = obtenerAuthRef();
            const ses = auth && typeof auth.getSession === 'function' ? auth.getSession() : null;
            if (ses) {
                const rolNorm = normalizarTexto(ses.role || 'supervisor').toLowerCase();
                const emailNorm = normalizarTexto(ses.email || '').toLowerCase();
                const supRaw = normalizarTexto(ses.supervisor || '');
                const dispRaw = normalizarTexto(ses.displayName || '');
                const esGenerico = (v) => !v || normalizarClave(v) === 'administrador';
                let nombre = '';
                if (rolNorm === 'admin' || esGenerico(supRaw)) {
                    if (!esGenerico(dispRaw)) {
                        nombre = dispRaw;
                    } else if (emailNorm && auth && typeof auth.resolverNombrePorEmail === 'function') {
                        nombre = normalizarTexto(auth.resolverNombrePorEmail(emailNorm)) || dispRaw || supRaw || emailNorm || 'Usuario';
                    } else {
                        nombre = dispRaw || supRaw || emailNorm || 'Usuario';
                    }
                } else {
                    nombre = supRaw || dispRaw || emailNorm || 'Usuario';
                }
                let foto = '';
                if (auth && typeof auth.obtenerFotoSupervisor === 'function') {
                    foto = normalizarTexto(
                        (!esGenerico(nombre) ? auth.obtenerFotoSupervisor(nombre) : '') ||
                        (emailNorm ? auth.obtenerFotoSupervisor(emailNorm) : '') ||
                        ''
                    );
                }
                if (!foto) foto = normalizarTexto(ses.photoUrl || '');
                if (foto && auth && typeof auth.normalizarUrlFotoPerfil === 'function') {
                    foto = auth.normalizarUrlFotoPerfil(foto);
                }
                return {
                    uid: ses.uid || '',
                    nombre,
                    displayName: normalizarTexto(!esGenerico(dispRaw) ? dispRaw : nombre),
                    email: emailNorm,
                    foto,
                    role: rolNorm,
                    esAdmin: rolNorm === 'admin',
                    esCapitalHumano: rolNorm === 'capital_humano' || Boolean(ses.isCapitalHumano)
                };
            }
        } catch (e) {}
        return {
            uid: '',
            nombre: 'Usuario',
            displayName: 'Usuario',
            email: '',
            foto: '',
            role: 'supervisor',
            esAdmin: false,
            esCapitalHumano: false
        };
    }

    const EMAIL_ADMIN_ELIMINACION_EXCLUSIVA = 'jromero@grupomacdel.com';
    const SUPER_ADMIN_EMAILS = ['jromero@grupomacdel.com', 'jeancarlozelaya@gmail.com'];

    function esAdmin() {
        return Boolean(obtenerUsuarioActual().esAdmin);
    }

    function esSuperAdmin() {
        const u = obtenerUsuarioActual();
        return Boolean(u && u.esAdmin && SUPER_ADMIN_EMAILS.includes(normalizarTexto(u.email).toLowerCase()));
    }

    function esCapitalHumano() {
        return Boolean(obtenerUsuarioActual().esCapitalHumano);
    }

    function puedeEliminarPermisosYBuzon() {
        const u = obtenerUsuarioActual();
        return Boolean(u && u.esAdmin && normalizarTexto(u.email).toLowerCase() === EMAIL_ADMIN_ELIMINACION_EXCLUSIVA);
    }

    function obtenerScriptUrl() {
        try {
            if (global.PIBRISA_ENDPOINTS && global.PIBRISA_ENDPOINTS.EMPLEADOS_GLOBAL) {
                return global.PIBRISA_ENDPOINTS.EMPLEADOS_GLOBAL;
            }
            if (global.parent && global.parent !== global && global.parent.PIBRISA_ENDPOINTS && global.parent.PIBRISA_ENDPOINTS.EMPLEADOS_GLOBAL) {
                return global.parent.PIBRISA_ENDPOINTS.EMPLEADOS_GLOBAL;
            }
        } catch (e) {}
        return '';
    }

    function normalizarUsuariosPermitidos(raw) {
        if (!raw) return [];
        let arr = [];
        if (Array.isArray(raw)) {
            arr = raw;
        } else if (typeof raw === 'string') {
            const s = raw.trim();
            if (!s) return [];
            try {
                const parsed = JSON.parse(s);
                if (Array.isArray(parsed)) arr = parsed;
                else arr = s.split(/[,;\n]+/);
            } catch (e) {
                arr = s.split(/[,;\n]+/);
            }
        }
        const vistos = new Set();
        const salida = [];
        arr.forEach(item => {
            const limpio = normalizarTexto(item);
            if (!limpio) return;
            const k = normalizarClave(limpio);
            if (!vistos.has(k)) {
                vistos.add(k);
                salida.push(limpio);
            }
        });
        return salida;
    }

    function normalizarPerfil(p) {
        if (!p || typeof p !== 'object') return null;
        const id = normalizarTexto(p.id || p.perfilId);
        if (!id) return null;
        const proyecto = normalizarTexto(p.proyecto);
        const esCom = Boolean(
            p.esComodines === true ||
            String(p.esComodines || '').trim().toLowerCase() === 'true'
        );
        const permiteComExt = Boolean(
            p.permiteComodinesExternos === true ||
            String(p.permiteComodinesExternos || '').trim().toLowerCase() === 'true'
        );
        return {
            id,
            proyecto,
            ubicacion: normalizarTexto(p.ubicacion || ''),
            metaEmpleadosDiarios: Math.max(1, parseInt(p.metaEmpleadosDiarios || p.meta, 10) || 15),
            fechaInicioIncidentes: normalizarTexto(p.fechaInicioIncidentes || ''),
            spreadsheetId: normalizarTexto(p.spreadsheetId || ''),
            fotosFolderId: normalizarTexto(p.fotosFolderId || ''),
            creadoEn: normalizarTexto(p.creadoEn || ''),
            actualizadoEn: normalizarTexto(p.actualizadoEn || ''),
            estado: normalizarTexto(p.estado || 'Activo'),
            usuariosPermitidos: normalizarUsuariosPermitidos(p.usuariosPermitidos),
            esComodines: esCom,
            permiteComodinesExternos: permiteComExt
        };
    }

    function esPerfilComodines(perfil) {
        const p = perfil || obtenerActivo();
        if (!p) return false;
        return Boolean(p.esComodines || normalizarClave(p.proyecto).includes('comodin'));
    }

    function perfilPermiteComodinesExternos(perfil) {
        const p = perfil || obtenerActivo();
        if (!p) return false;
        return Boolean(p.permiteComodinesExternos);
    }

    function obtenerPerfilComodines() {
        const todos = leerPerfilesLocal();
        return todos.find(p => normalizarClave(p.proyecto).includes('comodin') || p.esComodines) || null;
    }

    function leerPerfilesLocal() {
        try {
            const raw = localStorage.getItem(STORAGE_PERFILES_KEY);
            if (!raw) return [];
            const arr = JSON.parse(raw);
            if (!Array.isArray(arr)) return [];
            return arr.map(normalizarPerfil).filter(Boolean);
        } catch (e) {
            return [];
        }
    }

    function guardarPerfilesLocal(lista) {
        const limpios = (Array.isArray(lista) ? lista : []).map(normalizarPerfil).filter(Boolean);
        try {
            localStorage.setItem(STORAGE_PERFILES_KEY, JSON.stringify(limpios));
        } catch (e) {}
        return limpios;
    }

    function obtenerProyectosPermitidosGEAdmin(usuario) {
        const u = usuario || obtenerUsuarioActual();
        if (!u || !u.esAdmin) return null;
        const emailLower = normalizarTexto(u.email).toLowerCase();
        if (SUPER_ADMIN_EMAILS.includes(emailLower)) return null;

        let perms = null;
        const fb = obtenerFbRef();
        if (fb && typeof fb.obtenerPermisosAdminParaUsuario === 'function') {
            perms = fb.obtenerPermisosAdminParaUsuario(emailLower, 'admin');
        } else {
            try {
                const raw = localStorage.getItem('pibrisa_sup_admin_perms_v1');
                if (raw) {
                    const parsed = JSON.parse(raw);
                    const mapa = (parsed && parsed.data && parsed.data.permisos) || {};
                    if (emailLower && mapa[emailLower]) {
                        perms = mapa[emailLower];
                    }
                }
            } catch (e) {}
        }

        if (!perms || perms.geProyectosTodos !== false) return null;
        const arr = Array.isArray(perms.geProyectos) ? perms.geProyectos : [];
        return new Set(arr.map(normalizarClave).filter(Boolean));
    }

    function perfilPermitidoParaAdminGE(perfil, setPermitidos) {
        if (!setPermitidos) return true;
        if (!perfil) return false;
        const claves = [
            normalizarClave(perfil.id),
            normalizarClave(formatearEtiqueta(perfil)),
            normalizarClave(perfil.proyecto)
        ].filter(Boolean);
        return claves.some(c => setPermitidos.has(c));
    }

    function usuarioPuedeVerPerfil(perfil, usuario) {
        const u = usuario || obtenerUsuarioActual();
        if (u.esCapitalHumano) return true;
        if (u.esAdmin) {
            const setPerm = obtenerProyectosPermitidosGEAdmin(u);
            return perfilPermitidoParaAdminGE(perfil, setPerm);
        }
        if (!perfil) return false;
        const permitidos = normalizarUsuariosPermitidos(perfil.usuariosPermitidos);
        if (permitidos.length === 0) return false;
        const clavesUsuario = new Set(
            [u.email, u.nombre, u.displayName].map(normalizarClave).filter(Boolean)
        );
        return permitidos.some(entry => clavesUsuario.has(normalizarClave(entry)));
    }

    function listarTodos() {
        return leerPerfilesLocal();
    }

    function listarVisibles() {
        const todos = leerPerfilesLocal();
        const u = obtenerUsuarioActual();
        if (u.esCapitalHumano) return todos;
        return todos.filter(p => usuarioPuedeVerPerfil(p, u));
    }

    function formatearEtiqueta(perfil) {
        if (!perfil) return '';
        const proy = normalizarTexto(perfil.proyecto);
        const ubic = normalizarTexto(perfil.ubicacion);
        return ubic ? (proy + ' - ' + ubic) : proy;
    }

    function obtenerActivo() {
        const visibles = listarVisibles();
        if (visibles.length === 0) return null;
        let idGuardado = '';
        try {
            idGuardado = localStorage.getItem(STORAGE_ACTIVO_KEY) || '';
        } catch (e) {}
        if (idGuardado) {
            const found = visibles.find(p => p.id === idGuardado);
            if (found) return found;
        }
        const primero = visibles[0];
        try {
            localStorage.setItem(STORAGE_ACTIVO_KEY, primero.id);
        } catch (e) {}
        return primero;
    }

    function seleccionarActivo(perfilId) {
        const visibles = listarVisibles();
        const found = visibles.find(p => p.id === perfilId);
        if (!found) return null;
        try {
            localStorage.setItem(STORAGE_ACTIVO_KEY, found.id);
        } catch (e) {}
        try {
            global.dispatchEvent(new CustomEvent('pb:perfil-cambiado', { detail: found }));
        } catch (e) {}
        return found;
    }

    function obtenerNombreDB(perfilId) {
        const id = perfilId || (obtenerActivo() && obtenerActivo().id) || 'default';
        const limpio = String(id).replace(/[^a-zA-Z0-9_-]/g, '_');
        return 'PisosBrillantesSupRRHH_' + limpio;
    }

    function generarEnvioLocal(prefijo) {
        return 'env_' + (prefijo || 'op') + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
    }

    async function fetchMovilSeguro(url, opciones, reintentos = 2) {
        let ultimoErr = null;
        for (let intento = 0; intento <= reintentos; intento++) {
            try {
                const ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
                const timer = ctrl ? setTimeout(() => { try { ctrl.abort(); } catch (e) {} }, 25000) : null;
                const opts = Object.assign({ credentials: 'omit', redirect: 'follow' }, opciones || {});
                if (ctrl) opts.signal = ctrl.signal;
                try {
                    const resp = await fetch(url, opts);
                    if (timer) clearTimeout(timer);
                    return resp;
                } catch (err) {
                    if (timer) clearTimeout(timer);
                    throw err;
                }
            } catch (err) {
                ultimoErr = err;
                if (intento < reintentos) {
                    await new Promise(r => setTimeout(r, 900 * (intento + 1)));
                }
            }
        }
        throw ultimoErr || new Error('No se pudo conectar con el servidor.');
    }

    function obtenerGeFbRef() {
        try {
            if (global.PB_GE_FB) return global.PB_GE_FB;
            if (global.parent && global.parent !== global && global.parent.PB_GE_FB) {
                return global.parent.PB_GE_FB;
            }
        } catch (e) {}
        return null;
    }

    async function sincronizarDesdeServidor() {
        const geFb = obtenerGeFbRef();
        if (!geFb || typeof geFb.listarPerfilesFirestore !== 'function') {
            throw new Error('El motor de Firebase para Gestión de Empleados no está listo.');
        }
        const lista = await geFb.listarPerfilesFirestore();
        const perfiles = guardarPerfilesLocal(Array.isArray(lista) ? lista : []);
        const visibles = listarVisibles();
        const activoActual = obtenerActivo();
        if (activoActual && !visibles.some(p => p.id === activoActual.id)) {
            try {
                if (visibles[0]) localStorage.setItem(STORAGE_ACTIVO_KEY, visibles[0].id);
                else localStorage.removeItem(STORAGE_ACTIVO_KEY);
            } catch (e) {}
        }
        return { todos: perfiles, visibles };
    }

    async function crearEnServidor(datos) {
        if (!esSuperAdmin()) throw new Error('Solo el administrador principal puede crear perfiles.');
        const geFb = obtenerGeFbRef();
        if (!geFb || typeof geFb.crearPerfilFirestore !== 'function') {
            throw new Error('Firebase no está disponible para crear el perfil.');
        }
        const proyectoLimpio = normalizarTexto(datos.proyecto || '');
        const esComodines = Boolean(datos.esComodines) || normalizarClave(proyectoLimpio).includes('comodin');
        const perfilCreado = await geFb.crearPerfilFirestore({
            proyecto: proyectoLimpio,
            ubicacion: normalizarTexto(datos.ubicacion || ''),
            metaEmpleadosDiarios: Math.max(1, parseInt(datos.metaEmpleadosDiarios, 10) || 15),
            fechaInicioIncidentes: normalizarTexto(datos.fechaInicioIncidentes || ''),
            usuariosPermitidos: normalizarUsuariosPermitidos(datos.usuariosPermitidos),
            permiteComodinesExternos: esComodines ? false : Boolean(datos.permiteComodinesExternos),
            esComodines
        });
        await sincronizarDesdeServidor();
        if (perfilCreado && perfilCreado.id) {
            seleccionarActivo(perfilCreado.id);
        }
        return perfilCreado || null;
    }

    async function editarEnServidor(datos) {
        if (!esSuperAdmin()) throw new Error('Solo el administrador principal puede editar perfiles.');
        const geFb = obtenerGeFbRef();
        if (!geFb || typeof geFb.editarPerfilFirestore !== 'function') {
            throw new Error('Firebase no está disponible para editar el perfil.');
        }
        const proyectoLimpio = normalizarTexto(datos.proyecto);
        const esComodines = Boolean(datos.esComodines) || normalizarClave(proyectoLimpio).includes('comodin');
        const perfilEditado = await geFb.editarPerfilFirestore({
            id: normalizarTexto(datos.id),
            proyecto: proyectoLimpio,
            ubicacion: normalizarTexto(datos.ubicacion || ''),
            metaEmpleadosDiarios: Math.max(1, parseInt(datos.metaEmpleadosDiarios, 10) || 15),
            fechaInicioIncidentes: normalizarTexto(datos.fechaInicioIncidentes || ''),
            usuariosPermitidos: normalizarUsuariosPermitidos(datos.usuariosPermitidos),
            permiteComodinesExternos: esComodines ? false : Boolean(datos.permiteComodinesExternos),
            esComodines
        });
        await sincronizarDesdeServidor();
        return perfilEditado || null;
    }

    async function eliminarEnServidor(id) {
        if (!esSuperAdmin()) throw new Error('Solo el administrador principal puede eliminar perfiles.');
        const geFb = obtenerGeFbRef();
        if (!geFb || typeof geFb.eliminarPerfilFirestore !== 'function') {
            throw new Error('Firebase no está disponible para eliminar el perfil.');
        }
        await geFb.eliminarPerfilFirestore(normalizarTexto(id));
        await sincronizarDesdeServidor();
        return true;
    }

    const STORAGE_COMODINES_CACHE_KEY = 'pb_sup_ge_comodines_activos_v1';

    async function leerActivosDePerfilIndexedDB(perfilId) {
        try {
            if (typeof indexedDB === 'undefined' || !perfilId) return [];
            const dbName = obtenerNombreDB(perfilId);
            return await new Promise((resolve) => {
                const req = indexedDB.open(dbName, 1);
                req.onupgradeneeded = (ev) => {
                    const db = ev.target.result;
                    if (!db.objectStoreNames.contains('datos_cache')) {
                        db.createObjectStore('datos_cache', { keyPath: 'clave' });
                    }
                    if (!db.objectStoreNames.contains('cola_pendientes')) {
                        db.createObjectStore('cola_pendientes', { keyPath: 'id', autoIncrement: true });
                    }
                };
                req.onerror = () => resolve([]);
                req.onsuccess = (ev) => {
                    const db = ev.target.result;
                    try {
                        if (!db.objectStoreNames.contains('datos_cache')) {
                            db.close();
                            return resolve([]);
                        }
                        const tx = db.transaction(['datos_cache'], 'readonly');
                        const getReq = tx.objectStore('datos_cache').get('principal');
                        getReq.onsuccess = () => {
                            const lista = (getReq.result && getReq.result.datos && Array.isArray(getReq.result.datos.activos))
                                ? getReq.result.datos.activos
                                : [];
                            try { db.close(); } catch (e) {}
                            resolve(lista);
                        };
                        getReq.onerror = () => { try { db.close(); } catch (e) {} resolve([]); };
                    } catch (e) {
                        try { db.close(); } catch (e2) {}
                        resolve([]);
                    }
                };
            });
        } catch (e) {
            return [];
        }
    }

    async function obtenerActivosComodines(forzarRed = false) {
        const perfilCom = obtenerPerfilComodines();

        const geFb = obtenerGeFbRef();
        if (navigator.onLine && geFb && typeof geFb.obtenerActivosComodinesFirestore === 'function') {
            try {
                const activosFb = await geFb.obtenerActivosComodinesFirestore(perfilCom, forzarRed);
                if (Array.isArray(activosFb) && (activosFb.length > 0 || forzarRed)) {
                    try {
                        localStorage.setItem(STORAGE_COMODINES_CACHE_KEY, JSON.stringify({
                            perfilId: (perfilCom && perfilCom.id) || 'comodines',
                            updatedAt: Date.now(),
                            activos: activosFb
                        }));
                    } catch (e) {}
                    return activosFb;
                }
            } catch (e) {}
        }

        if (!perfilCom) {
            try {
                const raw = localStorage.getItem(STORAGE_COMODINES_CACHE_KEY);
                const parsed = raw ? JSON.parse(raw) : null;
                if (parsed && Array.isArray(parsed.activos)) return parsed.activos;
            } catch (e) {}
            return [];
        }

        let lista = await leerActivosDePerfilIndexedDB(perfilCom.id);
        if (!lista || lista.length === 0) {
            try {
                const raw = localStorage.getItem(STORAGE_COMODINES_CACHE_KEY);
                const parsed = raw ? JSON.parse(raw) : null;
                if (parsed && parsed.perfilId === perfilCom.id && Array.isArray(parsed.activos)) {
                    lista = parsed.activos;
                }
            } catch (e) {}
        }

        return (Array.isArray(lista) ? lista : [])
            .filter(c => c && (c.nombre || c.identidad))
            .map(c => ({ identidad: normalizarTexto(c.identidad), nombre: normalizarTexto(c.nombre) }))
            .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
    }

    async function obtenerListaSupervisores() {
        const auth = obtenerAuthRef();
        const mapa = new Map();
        const agregar = (sup) => {
            if (!sup) return;
            const nombre = normalizarTexto(typeof sup === 'string' ? sup : (sup.nombre || sup.supervisor || sup.displayName || ''));
            const email = normalizarTexto(typeof sup === 'string' ? '' : (sup.email || sup.correo || '')).toLowerCase();
            const rol = normalizarTexto(typeof sup === 'string' ? 'supervisor' : (sup.rol || sup.role || 'supervisor')).toLowerCase();
            const activo = (typeof sup === 'object' && sup.activo === false) ? false : true;
            if (!activo) return;
            if (rol === 'admin') return; // Los administradores ya tienen acceso total automático
            const clave = email || normalizarClave(nombre);
            if (!clave) return;
            let foto = normalizarTexto(typeof sup === 'object' ? (sup.photoUrl || sup.fotoUrl || sup.foto || '') : '');
            if (!foto && auth && typeof auth.obtenerFotoSupervisor === 'function' && nombre) {
                foto = normalizarTexto(auth.obtenerFotoSupervisor(nombre) || '');
            }
            if (foto && auth && typeof auth.normalizarUrlFotoPerfil === 'function') {
                foto = auth.normalizarUrlFotoPerfil(foto);
            }
            const existente = mapa.get(clave);
            if (!existente || (!existente.email && email) || (!existente.foto && foto)) {
                mapa.set(clave, {
                    nombre: nombre || email,
                    email,
                    foto,
                    valor: email || nombre
                });
            }
        };

        if (auth) {
            try {
                if (typeof auth.obtenerSupervisoresAdminAPI === 'function') {
                    const res = await auth.obtenerSupervisoresAdminAPI();
                    const arr = Array.isArray(res) ? res : (res && Array.isArray(res.supervisores) ? res.supervisores : []);
                    arr.forEach(agregar);
                }
            } catch (e) {}
            if (mapa.size === 0) {
                try {
                    if (typeof auth.cargarSupervisoresActivosAPI === 'function') {
                        const res = await auth.cargarSupervisoresActivosAPI();
                        const arr = Array.isArray(res) ? res : (res && Array.isArray(res.supervisores) ? res.supervisores : []);
                        arr.forEach(agregar);
                    }
                } catch (e) {}
            }
            if (mapa.size === 0 && typeof auth.getCachedSupervisores === 'function') {
                try {
                    const cached = auth.getCachedSupervisores();
                    if (Array.isArray(cached)) cached.forEach(agregar);
                } catch (e) {}
            }
        }

        return Array.from(mapa.values()).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
    }

    global.PB_PERFILES = {
        obtenerScriptUrl,
        obtenerUsuarioActual,
        esAdmin,
        esSuperAdmin,
        esCapitalHumano,
        puedeEliminarPermisosYBuzon,
        esPerfilComodines,
        perfilPermiteComodinesExternos,
        obtenerPerfilComodines,
        obtenerActivosComodines,
        usuarioPuedeVerPerfil,
        normalizarUsuariosPermitidos,
        listarTodos,
        listarVisibles,
        formatearEtiqueta,
        obtenerActivo,
        seleccionarActivo,
        obtenerNombreDB,
        sincronizarDesdeServidor,
        crearEnServidor,
        editarEnServidor,
        eliminarEnServidor,
        obtenerListaSupervisores
    };
})(window);
