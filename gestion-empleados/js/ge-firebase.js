// =========================================================================
// PIBRISA — MOTOR FIRESTORE ULTRA-EFICIENTE PARA GESTIÓN DE EMPLEADOS
// -------------------------------------------------------------------------
// • Perfiles, Colaboradores, Ingresos, Egresos, Ausencias, Disciplina,
//   Evaluaciones, Incidentes, Control de Asistencia, Auditoría y
//   Mensajería (Buzón, Carnets, Permisos, Exámenes, Encuestas) -> Firestore.
// • Fotografías de colaboradores y evidencias de Bienestar -> Google Drive,
//   guardando únicamente los enlaces URL dentro de Firestore.
// • Arquitectura de buckets empaquetados + control de versiones por bucket
//   + compactación atómica de bandeja de Bienestar: máximo ahorro de cuota.
// =========================================================================

(function (global) {
    'use strict';

    const BUCKETS = [
        'activos',
        'ingresos',
        'egresos',
        'ausencias',
        'disciplina',
        'evaluaciones',
        'incidentes',
        'asistencia'
    ];

    const MENSAJERIA_BUCKETS = [
        'sugerencias',
        'carnets',
        'permisos',
        'examenes',
        'encuestas'
    ];

    const ALL_BUCKETS = [...BUCKETS, ...MENSAJERIA_BUCKETS];

    const MAX_BUCKET_BYTES = 600000; // Margen seguro bajo 1 MiB de Firestore
    const MAX_BUCKET_ITEMS = 4500;
    const MAX_SHARDS = 9;
    const STORAGE_COMODINES_V2_KEY = 'pb_sup_ge_comodines_activos_v2';
    const STORAGE_BRIDGE_DONE_KEY = 'pb_sup_ge_fb_bridge_v1';
    const STORAGE_BIENESTAR_CAT_SIG_KEY = 'pb_ge_bienestar_cat_sig_v1';

    function obtenerFb() {
        try {
            if (global.SUPERVISION_FB) return global.SUPERVISION_FB;
            if (global.parent && global.parent !== global && global.parent.SUPERVISION_FB) {
                return global.parent.SUPERVISION_FB;
            }
        } catch (e) {}
        return null;
    }

    function obtenerAuthHelper() {
        try {
            if (global.SUPERVISION_AUTH) return global.SUPERVISION_AUTH;
            if (global.parent && global.parent !== global && global.parent.SUPERVISION_AUTH) {
                return global.parent.SUPERVISION_AUTH;
            }
        } catch (e) {}
        return null;
    }

    function obtenerEndpoints() {
        try {
            if (global.PIBRISA_ENDPOINTS) return global.PIBRISA_ENDPOINTS;
            if (global.parent && global.parent !== global && global.parent.PIBRISA_ENDPOINTS) {
                return global.parent.PIBRISA_ENDPOINTS;
            }
        } catch (e) {}
        return {};
    }

    function normalizarTexto(v) {
        return String(v === null || v === undefined ? '' : v).trim();
    }

    function normalizarSinAcentos(v) {
        return normalizarTexto(v)
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '');
    }

    function truncar(v, max) {
        return normalizarTexto(v).slice(0, max);
    }

    function sanitizarId(id) {
        const clean = normalizarTexto(id).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
        return clean || ('perf_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6));
    }

    function generarPerfilId() {
        return 'perf_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
    }

    function obtenerHoyStrLocal() {
        if (typeof global.getHoyStr === 'function') return global.getHoyStr();
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }

    function obtenerMesActualId() {
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    }

    function normalizarFechaISO(val) {
        if (!val) return '';
        const s = String(val).trim();
        if (!s) return '';
        if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
        if (s.includes('T')) {
            const d = new Date(s);
            if (!isNaN(d.getTime())) {
                return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
            }
        }
        const mDMY = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
        if (mDMY) {
            return `${mDMY[3]}-${mDMY[2].padStart(2, '0')}-${mDMY[1].padStart(2, '0')}`;
        }
        return s.slice(0, 20);
    }

    function normalizarFechasItem(item) {
        if (!item || typeof item !== 'object') return {};
        const copy = { ...item };
        const camposFecha = [
            'fechaInicio', 'fechaNacimiento', 'fechaEgreso', 'fecha',
            'fechaFin', 'fechaFalta', 'fechaLlamadoAtencion', 'fechaEvaluacion', 'fechaIncidente'
        ];
        camposFecha.forEach((k) => {
            if (copy[k]) copy[k] = normalizarFechaISO(copy[k]);
        });
        return copy;
    }

    function limpiarValorFirestore(val, depth = 0) {
        if (depth > 6) return '';
        if (val === null || val === undefined) return '';
        if (typeof val === 'boolean') return val;
        if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
        if (typeof val === 'string') {
            // Nunca guardar imágenes base64 crudas en Firestore
            if (val.startsWith('data:image/')) return '';
            return val.length > 4000 ? val.slice(0, 4000) : val;
        }
        if (Array.isArray(val)) {
            return val.slice(0, 200).map((x) => limpiarValorFirestore(x, depth + 1));
        }
        if (typeof val === 'object') {
            const out = {};
            Object.keys(val).forEach((k) => {
                if (k === '_pendienteSync' || k.startsWith('__')) return;
                const v = val[k];
                if (v === undefined) return;
                out[k] = limpiarValorFirestore(v, depth + 1);
            });
            return out;
        }
        return String(val);
    }

    function limpiarListaParaBucket(arr) {
        if (!Array.isArray(arr)) return [];
        return arr
            .filter((x) => x && typeof x === 'object')
            .map((x) => limpiarValorFirestore(normalizarFechasItem(x)));
    }

    function construirUsuariosPermitidosNorm(usuariosPermitidos, supervisoresLista = []) {
        const displaySet = new Map();
        const normSet = new Set();

        const mapaSupPorClave = new Map();
        (Array.isArray(supervisoresLista) ? supervisoresLista : []).forEach((s) => {
            if (!s) return;
            const nom = normalizarTexto(s.nombre || s.supervisor || '');
            const em = normalizarTexto(s.email || s.correo || '').toLowerCase();
            if (em) mapaSupPorClave.set(normalizarSinAcentos(em), { email: em, nombre: nom });
            if (nom) mapaSupPorClave.set(normalizarSinAcentos(nom), { email: em, nombre: nom });
        });

        const raw = Array.isArray(usuariosPermitidos) ? usuariosPermitidos : [];
        raw.forEach((entry) => {
            const limpio = normalizarTexto(entry);
            if (!limpio) return;
            const kSinAcentos = normalizarSinAcentos(limpio);
            if (!displaySet.has(kSinAcentos) && displaySet.size < 60) {
                displaySet.set(kSinAcentos, limpio);
            }
            normSet.add(limpio.toLowerCase());
            if (kSinAcentos) normSet.add(kSinAcentos);

            const matchSup = mapaSupPorClave.get(kSinAcentos);
            if (matchSup) {
                if (matchSup.email) normSet.add(matchSup.email.toLowerCase());
                if (matchSup.nombre) {
                    normSet.add(matchSup.nombre.toLowerCase());
                    normSet.add(normalizarSinAcentos(matchSup.nombre));
                }
            }
        });

        return {
            usuariosPermitidos: Array.from(displaySet.values()).slice(0, 60),
            usuariosPermitidosNorm: Array.from(normSet).filter(Boolean).slice(0, 120)
        };
    }

    function bucketVersionsVacias() {
        const m = {};
        ALL_BUCKETS.forEach((b) => { m[b] = 0; });
        return m;
    }

    function normalizarPerfilDesdeDoc(docId, data) {
        const d = data || {};
        const proyecto = normalizarTexto(d.proyecto);
        const esCom = Boolean(d.esComodines === true);
        const temaRaw = (d.temaActivo && typeof d.temaActivo === 'object') ? d.temaActivo : {};
        return {
            id: normalizarTexto(d.id || docId),
            proyecto,
            ubicacion: normalizarTexto(d.ubicacion || ''),
            metaEmpleadosDiarios: Math.max(1, parseInt(d.metaEmpleadosDiarios, 10) || 15),
            fechaInicioIncidentes: normalizarTexto(d.fechaInicioIncidentes || ''),
            spreadsheetId: normalizarTexto(d.spreadsheetId || ''),
            fotosFolderId: normalizarTexto(d.fotosFolderId || ''),
            estado: normalizarTexto(d.estado || 'Activo'),
            esComodines: esCom,
            permiteComodinesExternos: Boolean(d.permiteComodinesExternos === true),
            usuariosPermitidos: Array.isArray(d.usuariosPermitidos) ? d.usuariosPermitidos.map(normalizarTexto).filter(Boolean) : [],
            usuariosPermitidosNorm: Array.isArray(d.usuariosPermitidosNorm) ? d.usuariosPermitidosNorm.map(s => String(s || '').toLowerCase()).filter(Boolean) : [],
            bucketVersions: (d.bucketVersions && typeof d.bucketVersions === 'object') ? { ...bucketVersionsVacias(), ...d.bucketVersions } : bucketVersionsVacias(),
            counts: (d.counts && typeof d.counts === 'object') ? { ...d.counts } : {},
            temaActivo: {
                tema: normalizarTexto(temaRaw.tema || ''),
                activo: Boolean(temaRaw.activo)
            },
            directorioVersion: Math.max(0, Number(d.directorioVersion || 0)),
            accesosVersion: Math.max(0, Number(d.accesosVersion || 0)),
            creadoEn: normalizarTexto(d.creadoEn || ''),
            actualizadoEn: normalizarTexto(d.actualizadoEn || ''),
            updatedBy: normalizarTexto(d.updatedBy || '')
        };
    }

    // ==================== CATÁLOGO Y DIRECTORIO SIN PII PARA BIENESTAR ====================
    function extraerMesDiaCumple(fechaStr) {
        const iso = normalizarFechaISO(fechaStr);
        if (!iso) return { mes: 0, dia: 0 };
        const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (!m) return { mes: 0, dia: 0 };
        const mes = parseInt(m[2], 10);
        const dia = parseInt(m[3], 10);
        if (mes >= 1 && mes <= 12 && dia >= 1 && dia <= 31) return { mes, dia };
        return { mes: 0, dia: 0 };
    }

    function construirDirectorioBienestar(activos) {
        return (Array.isArray(activos) ? activos : [])
            .filter((c) => c && normalizarTexto(c.nombre))
            .map((c) => {
                const md = extraerMesDiaCumple(c.fechaNacimiento || '');
                const foto = normalizarTexto(c.fotoUrl || '');
                return {
                    nombre: truncar(c.nombre, 120),
                    cumpleMes: md.mes,
                    cumpleDia: md.dia,
                    fotoUrl: foto.startsWith('data:') ? '' : truncar(foto, 500)
                };
            })
            .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
            .slice(0, 2500);
    }

    function normalizarIdentidadAcceso(identidad) {
        return String(identidad || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    }

    async function sha256Hex(texto) {
        const enc = new TextEncoder().encode(String(texto || ''));
        if (global.crypto && global.crypto.subtle && typeof global.crypto.subtle.digest === 'function') {
            const buf = await global.crypto.subtle.digest('SHA-256', enc);
            return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
        }
        throw new Error('Tu navegador no soporta cifrado Web Crypto (HTTPS requerido).');
    }

    async function calcularIdentidadAcceso(perfilId, identidad) {
        const norm = normalizarIdentidadAcceso(identidad);
        if (!perfilId || !norm) return null;
        const idHash = await sha256Hex(norm);
        return {
            norm,
            idHash,
            accesoId: `${perfilId}__${idHash.slice(0, 32)}`
        };
    }

    function construirPayloadAccesoBienestar(sdk, perfilId, accesoId, idHash, col, opciones = {}) {
        const md = extraerMesDiaCumple((col && col.fechaNacimiento) || '');
        const foto = normalizarTexto((col && col.fotoUrl) || '');
        const nombreLimpio = truncar((col && col.nombre) || '', 140) || 'Colaborador';
        const payload = {
            id: accesoId,
            perfilId,
            idHash,
            nombre: nombreLimpio,
            fotoUrl: foto.startsWith('data:') ? '' : truncar(foto, 500),
            fechaInicio: truncar(normalizarFechaISO((col && col.fechaInicio) || ''), 20),
            duracionContrato: truncar((col && col.duracionContrato) || '', 60),
            cumpleMes: md.mes,
            cumpleDia: md.dia,
            activo: opciones.activo !== false,
            passwordHash: typeof opciones.passwordHash === 'string' ? opciones.passwordHash : '',
            updatedAt: sdk.serverTimestamp()
        };
        if (typeof opciones.passwordResetAt === 'string' && opciones.passwordResetAt) {
            payload.passwordResetAt = truncar(opciones.passwordResetAt, 40);
        }
        return payload;
    }

    async function sincronizarAccesosColaboradoresFirestore(ctx, perfilId, cambios = []) {
        if (!perfilId || !Array.isArray(cambios) || cambios.length === 0) return 0;
        const { db, sdk } = ctx;
        const porAccesoId = new Map();

        for (const item of cambios) {
            if (!item || !item.col) continue;
            const info = await calcularIdentidadAcceso(perfilId, item.identidadOverride || item.col.identidad);
            if (!info) continue;
            porAccesoId.set(info.accesoId, {
                info,
                col: item.col,
                activo: item.activo !== false,
                forzarResetPwd: Boolean(item.forzarResetPwd)
            });
        }

        const entradas = Array.from(porAccesoId.values());
        if (entradas.length === 0) return 0;

        let escritos = 0;
        // Procesar en bloques controlados preservando passwordHash existente si no es un reset
        for (let i = 0; i < entradas.length; i += 25) {
            const slice = entradas.slice(i, i + 25);
            const existentes = await Promise.all(slice.map(async (ent) => {
                if (ent.forzarResetPwd) return null;
                try {
                    const snap = await sdk.getDoc(sdk.doc(db, 'ge_bienestar_accesos', ent.info.accesoId));
                    return (snap && snap.exists()) ? (snap.data() || null) : null;
                } catch (e) {
                    return null;
                }
            }));

            const batch = sdk.writeBatch(db);
            slice.forEach((ent, idx) => {
                const prev = existentes[idx];
                const pwdHash = ent.forzarResetPwd ? '' : ((prev && typeof prev.passwordHash === 'string') ? prev.passwordHash : '');
                const resetAt = ent.forzarResetPwd
                    ? new Date().toISOString()
                    : ((prev && typeof prev.passwordResetAt === 'string') ? prev.passwordResetAt : '');
                const docData = construirPayloadAccesoBienestar(sdk, perfilId, ent.info.accesoId, ent.info.idHash, ent.col, {
                    activo: ent.activo,
                    passwordHash: pwdHash,
                    passwordResetAt: resetAt
                });
                batch.set(sdk.doc(db, 'ge_bienestar_accesos', ent.info.accesoId), docData);
                escritos++;
            });
            await batch.commit();
        }
        return escritos;
    }

    const _accesosBackfillEjecutados = new Set();
    async function sincronizarAccesosPerfilesPendientesEnSegundoPlano(ctx, perfiles) {
        if (!Array.isArray(perfiles) || perfiles.length === 0) return;
        const { db, sdk, user } = ctx;
        const ses = obtenerSesionActual() || {};
        const autorNombre = truncar(ses.displayName || ses.supervisor || (user && (user.displayName || user.email)) || 'Administrador', 120);

        for (const p of perfiles) {
            if (!p || !p.id || p.esComodines || p.estado === 'Inactivo') continue;
            const bv = p.bucketVersions || {};
            const verActivos = Number(bv.activos || 0);
            if (verActivos <= 0) continue;
            if (Number(p.accesosVersion || 0) >= verActivos) continue;
            if (_accesosBackfillEjecutados.has(p.id)) continue;
            _accesosBackfillEjecutados.add(p.id);

            try {
                const activosRes = await leerBucketCompleto(ctx, p.id, 'activos', Number(bv.activos_shards || 1));
                const egresosRes = Number(bv.egresos || 0) > 0
                    ? await leerBucketCompleto(ctx, p.id, 'egresos', Number(bv.egresos_shards || 1))
                    : { items: [] };

                const cambios = [];
                const idsActivosSet = new Set();
                (activosRes.items || []).forEach((c) => {
                    const idNorm = normalizarIdentidadAcceso(c && c.identidad);
                    if (idNorm) {
                        idsActivosSet.add(idNorm);
                        cambios.push({ col: c, activo: true });
                    }
                });
                (egresosRes.items || []).forEach((e) => {
                    const idNorm = normalizarIdentidadAcceso(e && e.identidad);
                    if (idNorm && !idsActivosSet.has(idNorm)) {
                        cambios.push({ col: e, activo: false });
                    }
                });

                if (cambios.length > 0) {
                    await sincronizarAccesosColaboradoresFirestore(ctx, p.id, cambios);
                }
                await sdk.updateDoc(sdk.doc(db, 'ge_perfiles', p.id), {
                    accesosVersion: verActivos,
                    actualizadoEn: new Date().toISOString(),
                    updatedBy: autorNombre,
                    updatedAt: sdk.serverTimestamp()
                });
                p.accesosVersion = verActivos;
            } catch (errBg) {
                _accesosBackfillEjecutados.delete(p.id);
                console.warn(`No se pudo sincronizar accesos de Bienestar para ${p.id}:`, errBg && errBg.message ? errBg.message : errBg);
            }
        }
    }

    const _estadoContrasenasCache = new Map();
    const ESTADO_CONTRASENAS_CACHE_TTL_MS = 45000;

    function invalidarCacheEstadoContrasenas(perfilId) {
        if (perfilId) _estadoContrasenasCache.delete(normalizarTexto(perfilId));
        else _estadoContrasenasCache.clear();
    }

    async function obtenerEstadoContrasenasBienestarFirestore(perfil, colaboradores = [], opciones = {}) {
        const ctx = await asegurarContextoFirebase();
        const { db, sdk } = ctx;
        const perfilId = normalizarTexto(typeof perfil === 'string' ? perfil : (perfil && perfil.id));
        if (!perfilId) return { porIdentidad: {}, porIdHash: {}, cargado: false };

        const forzar = Boolean(opciones && opciones.forzar);
        const lista = Array.isArray(colaboradores) ? colaboradores : [];
        const ahora = Date.now();
        let porIdHash = null;

        const cached = _estadoContrasenasCache.get(perfilId);
        if (!forzar && cached && (ahora - cached.ts) < ESTADO_CONTRASENAS_CACHE_TTL_MS) {
            porIdHash = cached.porIdHash;
        }

        if (!porIdHash) {
            porIdHash = {};
            let consultaExitosa = false;
            try {
                const q = sdk.query(
                    sdk.collection(db, 'ge_bienestar_accesos'),
                    sdk.where('perfilId', '==', perfilId),
                    sdk.limit(500)
                );
                const snap = await sdk.getDocs(q);
                (snap && snap.docs ? snap.docs : []).forEach((d) => {
                    const data = d.data() || {};
                    const idH = normalizarTexto(data.idHash || '');
                    const tienePwd = typeof data.passwordHash === 'string' && data.passwordHash.trim() !== '';
                    if (idH) porIdHash[idH] = tienePwd;
                });
                consultaExitosa = true;
            } catch (errList) {
                console.warn('Consulta por perfilId en ge_bienestar_accesos falló, usando lectura directa:', errList && errList.message ? errList.message : errList);
            }

            // Fallback si las reglas de Firestore solo permiten lectura individual (get) por ID de documento
            if (!consultaExitosa && lista.length > 0) {
                const infos = [];
                for (const col of lista) {
                    const info = await calcularIdentidadAcceso(perfilId, col && col.identidad);
                    if (info) infos.push(info);
                }
                for (let i = 0; i < infos.length; i += 25) {
                    const slice = infos.slice(i, i + 25);
                    const snaps = await Promise.all(slice.map(async (info) => {
                        try {
                            const s = await sdk.getDoc(sdk.doc(db, 'ge_bienestar_accesos', info.accesoId));
                            return { info, snap: s };
                        } catch (e) {
                            return { info, snap: null };
                        }
                    }));
                    snaps.forEach(({ info, snap }) => {
                        const data = (snap && snap.exists()) ? (snap.data() || {}) : null;
                        porIdHash[info.idHash] = Boolean(data && typeof data.passwordHash === 'string' && data.passwordHash.trim() !== '');
                    });
                }
                consultaExitosa = true;
            }

            if (consultaExitosa) {
                _estadoContrasenasCache.set(perfilId, { ts: Date.now(), porIdHash });
            }
        }

        const porIdentidad = {};
        for (const col of lista) {
            const info = await calcularIdentidadAcceso(perfilId, col && col.identidad);
            if (!info) continue;
            porIdentidad[info.norm] = Boolean(porIdHash[info.idHash]);
        }

        return { porIdentidad, porIdHash, cargado: true };
    }

    async function reiniciarContrasenaBienestarFirestore(perfil, colaborador) {
        const ctx = await asegurarContextoFirebase();
        const { db, sdk, fb } = ctx;
        const perfilId = normalizarTexto(perfil && perfil.id);
        if (!perfilId) throw new Error('Perfil no seleccionado.');
        if (!colaborador || !normalizarTexto(colaborador.identidad)) {
            throw new Error('El colaborador no tiene número de identidad registrado.');
        }

        const info = await calcularIdentidadAcceso(perfilId, colaborador.identidad);
        if (!info) throw new Error('Identidad inválida.');

        const ahoraIso = new Date().toISOString();
        const docData = construirPayloadAccesoBienestar(sdk, perfilId, info.accesoId, info.idHash, colaborador, {
            activo: true,
            passwordHash: '',
            passwordResetAt: ahoraIso
        });

        const path = `ge_bienestar_accesos/${info.accesoId}`;
        try {
            await sdk.setDoc(sdk.doc(db, 'ge_bienestar_accesos', info.accesoId), docData);
        } catch (err) {
            fb.handleFirestoreError(err, fb.OperationType.WRITE, path);
        }

        const cached = _estadoContrasenasCache.get(perfilId);
        if (cached && cached.porIdHash) {
            cached.porIdHash[info.idHash] = false;
        } else {
            invalidarCacheEstadoContrasenas(perfilId);
        }

        const etiqueta = perfil.ubicacion ? `${perfil.proyecto} - ${perfil.ubicacion}` : (perfil.proyecto || perfilId);
        registrarHistorialFirestore({
            perfilId,
            perfilNombre: etiqueta,
            modulo: 'Colaboradores',
            tipoCambio: 'Editado',
            accion: 'reiniciar_contrasena_bienestar',
            detalle: `Reinició contraseña de Gestión y Bienestar para ${colaborador.nombre || ''} (${colaborador.identidad})`
        });

        return { ok: true, accesoId: info.accesoId };
    }

    function escribirDirectorioBienestarEnBatch(batch, ctx, perfilObj, activos, nuevaVersion) {
        if (!perfilObj || !perfilObj.id) return;
        const { db, sdk } = ctx;
        const ver = Math.max(0, Number(nuevaVersion) || 0);
        const ref = sdk.doc(db, 'ge_bienestar_directorio', perfilObj.id);
        const temaObj = (perfilObj.temaActivo && typeof perfilObj.temaActivo === 'object')
            ? { tema: truncar(perfilObj.temaActivo.tema || '', 200), activo: Boolean(perfilObj.temaActivo.activo) }
            : { tema: '', activo: false };
        batch.set(ref, {
            perfilId: perfilObj.id,
            proyecto: truncar(perfilObj.proyecto || 'Proyecto', 120),
            ubicacion: truncar(perfilObj.ubicacion || '', 160),
            version: ver,
            activos: construirDirectorioBienestar(activos),
            temaActivo: temaObj,
            updatedAt: sdk.serverTimestamp()
        });
    }

    async function sincronizarCatalogoBienestarFirestore(ctx, perfilesActivos, forzar = false) {
        try {
            const lista = (Array.isArray(perfilesActivos) ? perfilesActivos : [])
                .filter((p) => p && p.id && p.estado !== 'Inactivo' && !p.esComodines && !normalizarSinAcentos(p.proyecto).includes('comodin'))
                .map((p) => ({
                    id: truncar(p.id, 120),
                    proyecto: truncar(p.proyecto || 'Proyecto', 120),
                    ubicacion: truncar(p.ubicacion || '', 160),
                    directorioVersion: Math.max(0, Number(p.directorioVersion || (p.bucketVersions && p.bucketVersions.activos) || 0))
                }))
                .sort((a, b) => {
                    const ea = a.ubicacion ? `${a.proyecto} - ${a.ubicacion}` : a.proyecto;
                    const eb = b.ubicacion ? `${b.proyecto} - ${b.ubicacion}` : b.proyecto;
                    return ea.localeCompare(eb, 'es');
                });

            const ccg = lista.find((p) => normalizarSinAcentos(p.proyecto).includes('ccg'));
            const noCom = lista.find((p) => !normalizarSinAcentos(p.proyecto).includes('comodin'));
            const defaultPerfilId = (ccg && ccg.id) || (noCom && noCom.id) || (lista[0] && lista[0].id) || '';

            const firma = JSON.stringify({ d: defaultPerfilId, p: lista });
            if (!forzar) {
                try {
                    if (localStorage.getItem(STORAGE_BIENESTAR_CAT_SIG_KEY) === firma) return;
                } catch (e) {}
            }

            const { db, sdk } = ctx;
            await sdk.setDoc(sdk.doc(db, 'ge_bienestar_catalogo', 'proyectos'), {
                proyectos: lista.slice(0, 150),
                defaultPerfilId,
                updatedAt: sdk.serverTimestamp()
            });
            try { localStorage.setItem(STORAGE_BIENESTAR_CAT_SIG_KEY, firma); } catch (e) {}
        } catch (err) {
            console.warn('No se pudo sincronizar catálogo de Bienestar:', err && err.message ? err.message : err);
        }
    }

    function obtenerSesionActual() {
        const authHelper = obtenerAuthHelper();
        try {
            if (authHelper && typeof authHelper.getSession === 'function') {
                return authHelper.getSession();
            }
        } catch (e) {}
        return null;
    }

    function esNombreAutorGenerico(v) {
        const k = normalizarSinAcentos(v || '');
        return !k || k === 'administrador' || k === 'usuario' || k === 'sistema';
    }

    function resolverNombreAutorSesion(preferido, ses, user, emailPreferido, fallback = 'Usuario') {
        const pref = normalizarTexto(preferido);
        if (pref && !esNombreAutorGenerico(pref)) return truncar(pref, 120);
        const s = ses || {};
        const disp = normalizarTexto(s.displayName);
        if (disp && !esNombreAutorGenerico(disp)) return truncar(disp, 120);
        const sup = normalizarTexto(s.supervisor);
        if (sup && !esNombreAutorGenerico(sup)) return truncar(sup, 120);
        const uDisp = normalizarTexto(user && user.displayName);
        if (uDisp && !esNombreAutorGenerico(uDisp)) return truncar(uDisp, 120);
        const email = normalizarTexto(emailPreferido || s.email || (user && user.email) || '').toLowerCase();
        const authHelper = obtenerAuthHelper();
        if (email && authHelper && typeof authHelper.resolverNombrePorEmail === 'function') {
            const byEmail = normalizarTexto(authHelper.resolverNombrePorEmail(email));
            if (byEmail && !esNombreAutorGenerico(byEmail)) return truncar(byEmail, 120);
        }
        return truncar(pref || disp || sup || uDisp || email || fallback, 120);
    }

    function resolverFotoAutorSesion(preferida, autorNombre, ses, emailPreferido) {
        const authHelper = obtenerAuthHelper();
        const email = normalizarTexto(emailPreferido || (ses && ses.email) || '').toLowerCase();
        if (authHelper && typeof authHelper.obtenerFotoSupervisor === 'function') {
            const live = normalizarTexto(
                (autorNombre && !esNombreAutorGenerico(autorNombre) ? authHelper.obtenerFotoSupervisor(autorNombre) : '') ||
                (email ? authHelper.obtenerFotoSupervisor(email) : '') ||
                ''
            );
            if (live) return truncar(live, 400);
        }
        return truncar(preferida || (ses && ses.photoUrl) || '', 400);
    }

    async function enriquecerAutoresGenericosConHistorial(ctx, perfilId, resultado) {
        try {
            const ses = obtenerSesionActual() || {};
            if (normalizarTexto(ses.role || '').toLowerCase() !== 'admin') return;
            const authHelper = obtenerAuthHelper();
            if (!authHelper) return;

            const listas = [
                { arr: resultado.ausencias, acciones: ['registrar_ausencias_masivo', 'editar_ausencia'] },
                { arr: resultado.disciplina, acciones: ['registrar_disciplina_masivo'] },
                { arr: resultado.incidentes, acciones: ['registrar_incidente', 'editar_incidente'] }
            ];

            const mesesNecesarios = new Set();
            let hayGenericos = false;
            listas.forEach(({ arr }) => {
                if (!Array.isArray(arr)) return;
                arr.forEach((reg) => {
                    if (!reg || typeof reg !== 'object') return;
                    const nom = normalizarTexto(reg.modificadoPor);
                    if (nom && nom.toLowerCase() === 'administrador') {
                        hayGenericos = true;
                        const modEn = normalizarTexto(reg.modificadoEn);
                        if (/^\d{4}-\d{2}/.test(modEn)) {
                            mesesNecesarios.add(modEn.slice(0, 7));
                        }
                    }
                });
            });
            if (!hayGenericos || mesesNecesarios.size === 0) return;

            const { db, sdk } = ctx;
            const entriesPorMes = [];
            const mesesArr = Array.from(mesesNecesarios).slice(0, 4);
            const snaps = await Promise.all(mesesArr.map((mId) =>
                sdk.getDoc(sdk.doc(db, 'ge_historial', mId)).catch(() => null)
            ));
            snaps.forEach((snap) => {
                if (snap && snap.exists()) {
                    const d = snap.data() || {};
                    if (Array.isArray(d.entries)) {
                        d.entries.forEach((e) => {
                            if (e && e.perfilId === perfilId && e.autorEmail) {
                                entriesPorMes.push(e);
                            }
                        });
                    }
                }
            });
            if (entriesPorMes.length === 0) return;

            listas.forEach(({ arr, acciones }) => {
                if (!Array.isArray(arr)) return;
                arr.forEach((reg) => {
                    if (!reg || normalizarTexto(reg.modificadoPor).toLowerCase() !== 'administrador') return;
                    const tsReg = Date.parse(reg.modificadoEn || '');
                    const colNom = normalizarSinAcentos(reg.nombre || '');
                    let mejor = null;
                    let mejorDiff = Infinity;
                    entriesPorMes.forEach((e) => {
                        if (!acciones.includes(e.accion)) return;
                        const tsEnt = Date.parse(e.fechaHora || '');
                        if (isNaN(tsReg) || isNaN(tsEnt)) return;
                        const diff = Math.abs(tsEnt - tsReg);
                        if (diff > 60000) return; // ventana máxima de 60s
                        const det = normalizarSinAcentos(e.detalle || '');
                        const coincideNombre = colNom && det.includes(colNom);
                        const score = coincideNombre ? diff : (diff + 15000);
                        if (score < mejorDiff) {
                            mejorDiff = score;
                            mejor = e;
                        }
                    });
                    if (mejor && mejor.autorEmail) {
                        const emailClean = normalizarTexto(mejor.autorEmail).toLowerCase();
                        const nombreRes = (typeof authHelper.resolverNombrePorEmail === 'function')
                            ? normalizarTexto(authHelper.resolverNombrePorEmail(emailClean))
                            : '';
                        const fotoRes = (typeof authHelper.obtenerFotoSupervisor === 'function')
                            ? normalizarTexto(authHelper.obtenerFotoSupervisor(nombreRes || emailClean) || authHelper.obtenerFotoSupervisor(emailClean) || '')
                            : '';
                        reg.modificadoPorEmail = emailClean;
                        if (nombreRes && nombreRes.toLowerCase() !== 'administrador') {
                            reg.modificadoPor = nombreRes;
                        }
                        if (fotoRes) {
                            reg.modificadoPorFoto = fotoRes;
                        }
                    }
                });
            });
        } catch (e) {}
    }

    async function asegurarContextoFirebase() {
        const fb = obtenerFb();
        if (!fb || typeof fb.ensureInit !== 'function') {
            throw new Error('El módulo de Firebase no está disponible en esta página.');
        }
        const ctx = await fb.ensureInit();
        const user = await fb.waitForAuthReady();
        if (!user) {
            throw new Error('Tu sesión de Firebase expiró. Inicia sesión nuevamente.');
        }
        return { fb, user, db: ctx.db, auth: ctx.auth, sdk: ctx.sdk };
    }

    function registrarAhorroCache(fb, n) {
        if (fb && typeof fb.registrarOperacionFirebase === 'function' && n > 0) {
            try { fb.registrarOperacionFirebase({ ahorroCache: n }); } catch (e) {}
        }
    }

    // ==================== SHARDING AUTOMÁTICO DE BUCKETS (ANTI-1MIB) ====================
    function dividirItemsEnShards(items) {
        const lista = Array.isArray(items) ? items : [];
        if (lista.length === 0) return [[]];

        const jsonTotal = JSON.stringify(lista);
        if (jsonTotal.length <= MAX_BUCKET_BYTES && lista.length <= MAX_BUCKET_ITEMS) {
            return [lista];
        }

        const shards = [];
        let actual = [];
        let bytesActual = 2;
        for (let i = 0; i < lista.length; i++) {
            const it = lista[i];
            const sz = JSON.stringify(it).length + 2;
            if (actual.length > 0 && (bytesActual + sz > MAX_BUCKET_BYTES || actual.length >= MAX_BUCKET_ITEMS)) {
                shards.push(actual);
                actual = [];
                bytesActual = 2;
                if (shards.length >= MAX_SHARDS - 1) {
                    // Último shard disponible: empujar el resto con tope
                    actual = lista.slice(i, i + MAX_BUCKET_ITEMS);
                    break;
                }
            }
            actual.push(it);
            bytesActual += sz;
        }
        if (actual.length > 0) shards.push(actual);
        return shards.length > 0 ? shards : [[]];
    }

    async function leerBucketCompleto(ctx, perfilId, bucketName, shardCount = 1) {
        const { db, sdk, fb } = ctx;
        const totalShards = Math.max(1, Math.min(MAX_SHARDS, Number(shardCount) || 1));
        const ids = [bucketName];
        for (let s = 2; s <= totalShards; s++) {
            ids.push(`${bucketName}_${s}`);
        }
        const snaps = await Promise.all(ids.map(async (bId) => {
            const path = `ge_perfiles/${perfilId}/datos/${bId}`;
            try {
                return await sdk.getDoc(sdk.doc(db, 'ge_perfiles', perfilId, 'datos', bId));
            } catch (err) {
                fb.handleFirestoreError(err, fb.OperationType.GET, path);
            }
        }));

        const items = [];
        let version = 0;
        snaps.forEach((snap, idx) => {
            if (snap && snap.exists()) {
                const d = snap.data() || {};
                if (idx === 0) version = Number(d.version) || 0;
                if (Array.isArray(d.items)) {
                    d.items.forEach((it) => items.push(normalizarFechasItem(it)));
                }
            }
        });
        return { items, version };
    }

    function escribirBucketEnBatch(batch, ctx, perfilId, bucketName, items, nuevaVersion, autorNombre) {
        const { db, sdk } = ctx;
        const limpios = limpiarListaParaBucket(items);
        const shards = dividirItemsEnShards(limpios);
        const autorLimpio = truncar(autorNombre || 'Usuario', 120);

        shards.forEach((shardItems, idx) => {
            const bId = idx === 0 ? bucketName : `${bucketName}_${idx + 1}`;
            const ref = sdk.doc(db, 'ge_perfiles', perfilId, 'datos', bId);
            batch.set(ref, {
                bucket: bId,
                perfilId,
                version: nuevaVersion,
                count: shardItems.length,
                items: shardItems,
                updatedBy: autorLimpio,
                updatedAt: sdk.serverTimestamp()
            });
        });

        return {
            totalCount: limpios.length,
            shardCount: shards.length
        };
    }

    // ==================== AUDITORÍA GLOBAL (CERO LECTURAS AL ESCRIBIR) ====================
    async function registrarHistorialFirestore(entrada) {
        try {
            const ctx = await asegurarContextoFirebase();
            const { db, sdk, user } = ctx;
            const mesId = obtenerMesActualId();
            const ses = obtenerSesionActual() || {};
            const autorEmail = truncar(entrada.autorEmail || ses.email || user.email || '', 120);
            const autorNombre = truncar(
                resolverNombreAutorSesion(entrada.autorNombre, ses, user, autorEmail, 'Usuario'),
                100
            );
            const autorFoto = truncar(
                resolverFotoAutorSesion(entrada.autorFoto, autorNombre, ses, autorEmail),
                400
            );

            const registro = {
                id: 'aud_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6),
                fechaHora: new Date().toISOString(),
                perfilId: truncar(entrada.perfilId || '', 120),
                perfilNombre: truncar(entrada.perfilNombre || 'Global', 160),
                modulo: truncar(entrada.modulo || 'General', 60),
                tipoCambio: ['Agregado', 'Editado', 'Eliminado'].includes(entrada.tipoCambio) ? entrada.tipoCambio : 'Editado',
                accion: truncar(entrada.accion || '', 60),
                detalle: truncar(entrada.detalle || '', 300),
                autorNombre,
                autorEmail,
                autorFoto
            };

            const ref = sdk.doc(db, 'ge_historial', mesId);
            await sdk.setDoc(ref, {
                mes: mesId,
                entries: sdk.arrayUnion(registro),
                updatedAt: sdk.serverTimestamp()
            }, { merge: true });
            return true;
        } catch (err) {
            console.warn('No se pudo registrar auditoría en Firestore:', err && err.message ? err.message : err);
            return false;
        }
    }

    const SUPER_ADMIN_EMAILS_GE = ['jromero@grupomacdel.com', 'jeancarlozelaya@gmail.com'];

    function esSuperAdminGE(user) {
        const ses = obtenerSesionActual() || {};
        const rol = normalizarTexto(ses.role || '').toLowerCase();
        const email = normalizarTexto((user && user.email) || ses.email || '').toLowerCase();
        return rol === 'admin' && SUPER_ADMIN_EMAILS_GE.includes(email);
    }

    async function obtenerHistorialFirestore(mesesAtras = 4) {
        const ctx = await asegurarContextoFirebase();
        const { db, sdk, fb, user } = ctx;
        if (!esSuperAdminGE(user)) {
            throw new Error('Solo el administrador principal puede consultar el historial de cambios.');
        }

        const hoy = new Date();
        const mesIds = [];
        for (let i = 0; i < Math.max(1, Math.min(12, mesesAtras)); i++) {
            const d = new Date(hoy.getFullYear(), hoy.getMonth() - i, 1);
            mesIds.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
        }

        const snaps = await Promise.all(mesIds.map(async (mId) => {
            const path = `ge_historial/${mId}`;
            try {
                return await sdk.getDoc(sdk.doc(db, 'ge_historial', mId));
            } catch (err) {
                fb.handleFirestoreError(err, fb.OperationType.GET, path);
            }
        }));

        const authHelper = obtenerAuthHelper();
        const todos = [];
        snaps.forEach((snap) => {
            if (snap && snap.exists()) {
                const d = snap.data() || {};
                if (Array.isArray(d.entries)) {
                    d.entries.forEach((e) => {
                        if (e && typeof e === 'object') {
                            const copia = { ...e };
                            const em = normalizarTexto(copia.autorEmail || '').toLowerCase();
                            if (em && esNombreAutorGenerico(copia.autorNombre) && authHelper && typeof authHelper.resolverNombrePorEmail === 'function') {
                                const nomRes = normalizarTexto(authHelper.resolverNombrePorEmail(em));
                                if (nomRes && !esNombreAutorGenerico(nomRes)) copia.autorNombre = nomRes;
                            }
                            if (authHelper && typeof authHelper.obtenerFotoSupervisor === 'function') {
                                const fotoViva = normalizarTexto(
                                    (!esNombreAutorGenerico(copia.autorNombre) ? authHelper.obtenerFotoSupervisor(copia.autorNombre) : '') ||
                                    (em ? authHelper.obtenerFotoSupervisor(em) : '') ||
                                    ''
                                );
                                if (fotoViva) copia.autorFoto = fotoViva;
                            }
                            todos.push(copia);
                        }
                    });
                }
            }
        });

        todos.sort((a, b) => String(b.fechaHora || '').localeCompare(String(a.fechaHora || '')));
        return todos.slice(0, 1200);
    }

    async function borrarHistorialFirestore() {
        const ctx = await asegurarContextoFirebase();
        const { db, sdk, fb, user } = ctx;
        if (!esSuperAdminGE(user)) {
            throw new Error('Solo el administrador principal puede borrar el historial de cambios.');
        }

        let snap;
        try {
            snap = await sdk.getDocs(sdk.query(sdk.collection(db, 'ge_historial'), sdk.limit(120)));
        } catch (err) {
            fb.handleFirestoreError(err, fb.OperationType.LIST, 'ge_historial');
        }

        const docs = (snap && Array.isArray(snap.docs)) ? snap.docs : [];
        if (docs.length === 0) return { ok: true, eliminados: 0 };

        for (let i = 0; i < docs.length; i += 200) {
            const chunk = docs.slice(i, i + 200);
            const batch = sdk.writeBatch(db);
            chunk.forEach((d) => batch.delete(d.ref));
            try {
                await batch.commit();
            } catch (err) {
                fb.handleFirestoreError(err, fb.OperationType.DELETE, 'ge_historial');
            }
        }
        return { ok: true, eliminados: docs.length };
    }

    // ==================== PUENTE CON PIBRISA-12 (SOLO PARA MENSAJERÍA + CARPETA FOTOS) ====================
    async function crearHojaAcompananteSheets(datosPerfil) {
        const url = obtenerEndpoints().EMPLEADOS_GLOBAL || '';
        if (!url || !navigator.onLine) return { spreadsheetId: '', fotosFolderId: '' };
        try {
            const ses = obtenerSesionActual() || {};
            const body = new URLSearchParams();
            body.append('accion', 'crear_perfil');
            body.append('envioId', 'fb_sync_' + Date.now().toString(36));
            body.append('id', datosPerfil.id);
            body.append('proyecto', datosPerfil.proyecto);
            body.append('ubicacion', datosPerfil.ubicacion || '');
            body.append('metaEmpleadosDiarios', String(datosPerfil.metaEmpleadosDiarios || 15));
            body.append('fechaInicioIncidentes', datosPerfil.fechaInicioIncidentes || obtenerHoyStrLocal());
            body.append('usuariosPermitidos', JSON.stringify(datosPerfil.usuariosPermitidos || []));
            body.append('esComodines', datosPerfil.esComodines ? 'true' : 'false');
            body.append('autorNombre', ses.displayName || ses.supervisor || 'Administrador');
            body.append('autorFoto', ses.photoUrl || '');

            const ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
            const timer = ctrl ? setTimeout(() => { try { ctrl.abort(); } catch (e) {} }, 22000) : null;
            try {
                const resp = await fetch(url, {
                    method: 'POST',
                    credentials: 'omit',
                    redirect: 'follow',
                    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
                    body: body.toString(),
                    signal: ctrl ? ctrl.signal : undefined
                });
                if (timer) clearTimeout(timer);
                if (resp.ok) {
                    const json = await resp.json().catch(() => null);
                    if (json && json.perfil) {
                        return {
                            spreadsheetId: normalizarTexto(json.perfil.spreadsheetId || ''),
                            fotosFolderId: normalizarTexto(json.perfil.fotosFolderId || '')
                        };
                    }
                }
            } catch (e) {
                if (timer) clearTimeout(timer);
            }
        } catch (e) {}
        return { spreadsheetId: '', fotosFolderId: '' };
    }

    async function sincronizarEdicionPerfilSheetsEnSegundoPlano(perfil) {
        const url = obtenerEndpoints().EMPLEADOS_GLOBAL || '';
        if (!url || !navigator.onLine || !perfil || !perfil.spreadsheetId) return;
        try {
            const body = new URLSearchParams();
            body.append('accion', 'editar_perfil');
            body.append('envioId', 'fb_edit_' + Date.now().toString(36));
            body.append('id', perfil.id);
            body.append('proyecto', perfil.proyecto);
            body.append('ubicacion', perfil.ubicacion || '');
            body.append('metaEmpleadosDiarios', String(perfil.metaEmpleadosDiarios || 15));
            body.append('fechaInicioIncidentes', perfil.fechaInicioIncidentes || '');
            body.append('usuariosPermitidos', JSON.stringify(perfil.usuariosPermitidos || []));
            body.append('esComodines', perfil.esComodines ? 'true' : 'false');
            fetch(url, {
                method: 'POST',
                credentials: 'omit',
                redirect: 'follow',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
                body: body.toString()
            }).catch(() => {});
        } catch (e) {}
    }

    // ==================== PERFILES CRUD EN FIRESTORE ====================
    async function importarPerfilesExistentesDesdeSheetsSiVacio(ctx) {
        try {
            if (localStorage.getItem(STORAGE_BRIDGE_DONE_KEY) === '1') return [];
        } catch (e) {}
        const url = obtenerEndpoints().EMPLEADOS_GLOBAL || '';
        if (!url || !navigator.onLine) return [];
        try {
            const resp = await fetch(`${url}?accion=listar_perfiles&_t=${Date.now()}`, {
                method: 'GET',
                credentials: 'omit',
                redirect: 'follow',
                cache: 'no-store'
            });
            if (!resp.ok) return [];
            const data = await resp.json().catch(() => null);
            const perfilesSheets = (data && Array.isArray(data.perfiles)) ? data.perfiles : [];
            if (perfilesSheets.length === 0) {
                try { localStorage.setItem(STORAGE_BRIDGE_DONE_KEY, '1'); } catch (e) {}
                return [];
            }

            let supervisores = [];
            try {
                if (global.PB_PERFILES && typeof global.PB_PERFILES.obtenerListaSupervisores === 'function') {
                    supervisores = await global.PB_PERFILES.obtenerListaSupervisores();
                }
            } catch (e) {}

            const { db, sdk, user } = ctx;
            const autorNombre = truncar(user.displayName || user.email || 'Administrador', 120);
            const migrados = [];

            for (const pRaw of perfilesSheets) {
                if (!pRaw || !pRaw.id || String(pRaw.estado || 'Activo').toLowerCase() === 'inactivo') continue;
                const pId = sanitizarId(pRaw.id);
                const esCom = Boolean(pRaw.esComodines === true || String(pRaw.esComodines).toLowerCase() === 'true' || normalizarSinAcentos(pRaw.proyecto) === 'comodines');
                const permInfo = construirUsuariosPermitidosNorm(pRaw.usuariosPermitidos || [], supervisores);

                // Descargar datos actuales del perfil en PIBRISA-12 para pasarlos a Firestore
                let datosSheets = null;
                try {
                    const qs = `?accion=obtener_datos&perfilId=${encodeURIComponent(pRaw.id)}&spreadsheetId=${encodeURIComponent(pRaw.spreadsheetId || '')}&_t=${Date.now()}`;
                    const rDatos = await fetch(url + qs, { method: 'GET', credentials: 'omit', redirect: 'follow', cache: 'no-store' });
                    if (rDatos.ok) {
                        const jDatos = await rDatos.json().catch(() => null);
                        if (jDatos && !jDatos.error) datosSheets = jDatos;
                    }
                } catch (eD) {}

                const bv = bucketVersionsVacias();
                const counts = {};
                const batch = sdk.writeBatch(db);

                if (datosSheets) {
                    BUCKETS.forEach((b) => {
                        const arr = Array.isArray(datosSheets[b]) ? datosSheets[b] : [];
                        if (arr.length > 0) {
                            const info = escribirBucketEnBatch(batch, ctx, pId, b, arr, 1, autorNombre);
                            bv[b] = 1;
                            if (info.shardCount > 1) bv[`${b}_shards`] = info.shardCount;
                            counts[b] = info.totalCount;
                        } else {
                            bv[b] = 0;
                            counts[b] = 0;
                        }
                    });
                }

                const ahoraIso = new Date().toISOString();
                const docPerfil = {
                    id: pId,
                    proyecto: truncar(pRaw.proyecto || (esCom ? 'Comodines' : 'Proyecto'), 120),
                    ubicacion: esCom ? '' : truncar(pRaw.ubicacion || '', 160),
                    metaEmpleadosDiarios: Math.max(1, Math.min(5000, parseInt(pRaw.metaEmpleadosDiarios || pRaw.meta, 10) || (esCom ? 1 : 15))),
                    fechaInicioIncidentes: truncar(normalizarFechaISO(pRaw.fechaInicioIncidentes) || obtenerHoyStrLocal(), 20),
                    spreadsheetId: truncar(pRaw.spreadsheetId || '', 160),
                    fotosFolderId: truncar(pRaw.fotosFolderId || '', 160),
                    estado: 'Activo',
                    esComodines: esCom,
                    usuariosPermitidos: permInfo.usuariosPermitidos,
                    usuariosPermitidosNorm: permInfo.usuariosPermitidosNorm,
                    bucketVersions: bv,
                    counts,
                    creadoEn: truncar(pRaw.creadoEn || ahoraIso, 40),
                    actualizadoEn: ahoraIso,
                    updatedBy: autorNombre,
                    createdAt: sdk.serverTimestamp(),
                    updatedAt: sdk.serverTimestamp()
                };

                batch.set(sdk.doc(db, 'ge_perfiles', pId), docPerfil);
                await batch.commit();
                migrados.push(normalizarPerfilDesdeDoc(pId, docPerfil));
            }

            try { localStorage.setItem(STORAGE_BRIDGE_DONE_KEY, '1'); } catch (e) {}
            return migrados;
        } catch (err) {
            console.warn('Migración automática inicial desde Sheets omitida:', err && err.message ? err.message : err);
            return [];
        }
    }

    async function listarPerfilesFirestore() {
        const ctx = await asegurarContextoFirebase();
        const { db, sdk, fb, user } = ctx;
        const ses = obtenerSesionActual() || {};
        const rol = normalizarTexto(ses.role || 'supervisor').toLowerCase();
        const esAdmin = rol === 'admin';
        const esCH = rol === 'capital_humano' || Boolean(ses.isCapitalHumano);

        const mapa = new Map();

        if (esAdmin || esCH) {
            let existeComodinesEnDb = false;
            try {
                const snap = await sdk.getDocs(sdk.query(sdk.collection(db, 'ge_perfiles'), sdk.limit(100)));
                snap.docs.forEach((d) => {
                    const p = normalizarPerfilDesdeDoc(d.id, d.data());
                    if (p.id && (p.esComodines || normalizarSinAcentos(p.proyecto).includes('comodin'))) {
                        existeComodinesEnDb = true;
                    }
                    if (p.id && p.estado !== 'Inactivo') mapa.set(p.id, p);
                });
            } catch (err) {
                fb.handleFirestoreError(err, fb.OperationType.LIST, 'ge_perfiles');
            }

            // Si es Admin y aún no hay ningún perfil en Firestore, importar automáticamente los existentes de PIBRISA-12
            if (esAdmin && mapa.size === 0) {
                const migrados = await importarPerfilesExistentesDesdeSheetsSiVacio(ctx);
                migrados.forEach((p) => {
                    if (p && p.id) {
                        if (p.esComodines || normalizarSinAcentos(p.proyecto).includes('comodin')) {
                            existeComodinesEnDb = true;
                        }
                        mapa.set(p.id, p);
                    }
                });
            }

            // Asegurar perfil estándar "Comodines" para cobertura de ausencias si nunca ha sido creado
            if (esAdmin && !existeComodinesEnDb) {
                try {
                    const autorNombre = truncar(ses.displayName || ses.supervisor || user.displayName || user.email || 'Administrador', 120);
                    const ahoraIso = new Date().toISOString();
                    const comId = 'perfil_comodines';
                    const comPayload = {
                        id: comId,
                        proyecto: 'Comodines',
                        ubicacion: '',
                        metaEmpleadosDiarios: 1,
                        fechaInicioIncidentes: obtenerHoyStrLocal(),
                        spreadsheetId: '',
                        fotosFolderId: '',
                        estado: 'Activo',
                        esComodines: true,
                        permiteComodinesExternos: false,
                        usuariosPermitidos: [],
                        usuariosPermitidosNorm: [],
                        bucketVersions: bucketVersionsVacias(),
                        counts: {},
                        temaActivo: { tema: '', activo: false },
                        directorioVersion: 0,
                        creadoEn: ahoraIso,
                        actualizadoEn: ahoraIso,
                        updatedBy: autorNombre,
                        createdAt: sdk.serverTimestamp(),
                        updatedAt: sdk.serverTimestamp()
                    };
                    await sdk.setDoc(sdk.doc(db, 'ge_perfiles', comId), comPayload);
                    mapa.set(comId, normalizarPerfilDesdeDoc(comId, comPayload));
                } catch (errCom) {
                    console.warn('No se pudo crear perfil Comodines inicial:', errCom && errCom.message ? errCom.message : errCom);
                }
            }
        } else {
            // Supervisor: consultas estrictamente acotadas a sus perfiles asignados + perfil Comodines
            const emailLower = normalizarTexto(user.email || ses.email || '').toLowerCase();
            const nombreLower = normalizarTexto(ses.supervisor || ses.displayName || user.displayName || '').toLowerCase();
            const consultas = [];

            if (emailLower) {
                consultas.push(
                    sdk.getDocs(sdk.query(
                        sdk.collection(db, 'ge_perfiles'),
                        sdk.where('usuariosPermitidosNorm', 'array-contains', emailLower),
                        sdk.limit(50)
                    )).catch((err) => {
                        console.warn('Consulta ge_perfiles por correo:', err && err.message ? err.message : err);
                        return { docs: [] };
                    })
                );
            }
            if (nombreLower && nombreLower !== emailLower) {
                consultas.push(
                    sdk.getDocs(sdk.query(
                        sdk.collection(db, 'ge_perfiles'),
                        sdk.where('usuariosPermitidosNorm', 'array-contains', nombreLower),
                        sdk.limit(50)
                    )).catch(() => ({ docs: [] }))
                );
            }

            const snaps = await Promise.all(consultas);
            snaps.forEach((snap) => {
                (snap.docs || []).forEach((d) => {
                    const p = normalizarPerfilDesdeDoc(d.id, d.data());
                    if (p.id && p.estado !== 'Inactivo') mapa.set(p.id, p);
                });
            });
        }

        const esSuperAdm = esSuperAdminGE(user);
        let lista = Array.from(mapa.values()).sort((a, b) => {
            const ea = (a.ubicacion ? `${a.proyecto} - ${a.ubicacion}` : a.proyecto);
            const eb = (b.ubicacion ? `${b.proyecto} - ${b.ubicacion}` : b.proyecto);
            return ea.localeCompare(eb, 'es');
        });

        // Si es Admin delegado (no super-admin principal), aplicar restricción de proyectos de Gestión de Empleados si fue configurada
        if (esAdmin && !esSuperAdm) {
            try {
                if (fb && typeof fb.obtenerPermisosAdmins === 'function') {
                    await fb.obtenerPermisosAdmins(false);
                }
                const emailAdm = normalizarTexto((user && user.email) || ses.email || '').toLowerCase();
                const perms = (fb && typeof fb.obtenerPermisosAdminParaUsuario === 'function')
                    ? fb.obtenerPermisosAdminParaUsuario(emailAdm, 'admin')
                    : null;
                if (perms && perms.geProyectosTodos === false) {
                    const permitidosSet = new Set(
                        (Array.isArray(perms.geProyectos) ? perms.geProyectos : [])
                            .map((x) => normalizarSinAcentos(x))
                            .filter(Boolean)
                    );
                    lista = lista.filter((p) => {
                        const etiqueta = p.ubicacion ? `${p.proyecto} - ${p.ubicacion}` : p.proyecto;
                        return permitidosSet.has(normalizarSinAcentos(p.id))
                            || permitidosSet.has(normalizarSinAcentos(etiqueta))
                            || permitidosSet.has(normalizarSinAcentos(p.proyecto));
                    });
                }
            } catch (e) {}
        }

        // Si es Admin principal, mantener sincronizado el catálogo liviano y accesos de Gestión y Bienestar (0 escrituras si no cambió)
        if (esAdmin && esSuperAdm && lista.length > 0) {
            sincronizarCatalogoBienestarFirestore(ctx, lista, false).catch(() => {});
            sincronizarAccesosPerfilesPendientesEnSegundoPlano(ctx, lista).catch(() => {});
        }

        return lista;
    }

    async function crearPerfilFirestore(datos, opciones = {}) {
        const ctx = await asegurarContextoFirebase();
        const { db, sdk, fb, user } = ctx;
        if (!esSuperAdminGE(user)) {
            throw new Error('Solo el administrador principal puede crear perfiles.');
        }

        const proyecto = truncar(datos.proyecto || '', 120);
        const ubicacion = truncar(datos.ubicacion || '', 160);
        if (!proyecto) throw new Error('Debes indicar el nombre del proyecto.');

        const meta = Math.max(1, Math.min(5000, parseInt(datos.metaEmpleadosDiarios, 10) || 15));
        const fechaInc = truncar(normalizarFechaISO(datos.fechaInicioIncidentes) || obtenerHoyStrLocal(), 20);
        const esComodines = Boolean(datos.esComodines) || normalizarSinAcentos(proyecto).includes('comodin');
        const permiteComodinesExternos = esComodines ? false : Boolean(datos.permiteComodinesExternos);
        const perfilId = datos.id ? sanitizarId(datos.id) : generarPerfilId();

        // Validar duplicado en caché/Firestore
        const existentes = await listarPerfilesFirestore();
        const claveNueva = normalizarSinAcentos(proyecto + '||' + ubicacion);
        if (existentes.some((p) => normalizarSinAcentos(p.proyecto + '||' + p.ubicacion) === claveNueva)) {
            throw new Error('Ya existe un perfil activo con ese mismo Proyecto / Ubicación.');
        }

        let supervisores = [];
        try {
            if (global.PB_PERFILES && typeof global.PB_PERFILES.obtenerListaSupervisores === 'function') {
                supervisores = await global.PB_PERFILES.obtenerListaSupervisores();
            }
        } catch (e) {}
        const permInfo = construirUsuariosPermitidosNorm(datos.usuariosPermitidos || [], supervisores);

        // Crear hoja/carpeta acompañante en Google Drive para Fotos de colaboradores
        let spreadsheetId = truncar(datos.spreadsheetId || '', 160);
        let fotosFolderId = truncar(datos.fotosFolderId || '', 160);
        if (!spreadsheetId && !opciones.omitirSheet) {
            const comp = await crearHojaAcompananteSheets({
                id: perfilId,
                proyecto,
                ubicacion,
                metaEmpleadosDiarios: meta,
                fechaInicioIncidentes: fechaInc,
                usuariosPermitidos: permInfo.usuariosPermitidos,
                esComodines
            });
            spreadsheetId = truncar(comp.spreadsheetId || '', 160);
            fotosFolderId = truncar(comp.fotosFolderId || '', 160);
        }

        const ses = obtenerSesionActual() || {};
        const autorNombre = truncar(ses.displayName || ses.supervisor || user.displayName || user.email || 'Administrador', 120);
        const ahoraIso = new Date().toISOString();

        const payload = {
            id: perfilId,
            proyecto,
            ubicacion,
            metaEmpleadosDiarios: meta,
            fechaInicioIncidentes: fechaInc,
            spreadsheetId,
            fotosFolderId,
            estado: 'Activo',
            esComodines,
            permiteComodinesExternos,
            usuariosPermitidos: permInfo.usuariosPermitidos,
            usuariosPermitidosNorm: permInfo.usuariosPermitidosNorm,
            bucketVersions: bucketVersionsVacias(),
            counts: {},
            temaActivo: { tema: '', activo: false },
            directorioVersion: 0,
            creadoEn: ahoraIso,
            actualizadoEn: ahoraIso,
            updatedBy: autorNombre,
            createdAt: sdk.serverTimestamp(),
            updatedAt: sdk.serverTimestamp()
        };

        const path = `ge_perfiles/${perfilId}`;
        try {
            await sdk.setDoc(sdk.doc(db, 'ge_perfiles', perfilId), payload);
        } catch (err) {
            fb.handleFirestoreError(err, fb.OperationType.CREATE, path);
        }

        const perfilCreado = normalizarPerfilDesdeDoc(perfilId, payload);
        sincronizarCatalogoBienestarFirestore(ctx, [...existentes, perfilCreado], true).catch(() => {});

        const etiqueta = ubicacion ? `${proyecto} - ${ubicacion}` : proyecto;
        registrarHistorialFirestore({
            perfilId,
            perfilNombre: etiqueta,
            modulo: 'Perfiles',
            tipoCambio: 'Agregado',
            accion: 'crear_perfil',
            detalle: `Creó perfil "${etiqueta}" (Meta: ${meta}, Comodines externos: ${permiteComodinesExternos ? 'Sí' : 'No'}, Supervisores: ${permInfo.usuariosPermitidos.length})`
        });

        return perfilCreado;
    }

    async function editarPerfilFirestore(datos) {
        const ctx = await asegurarContextoFirebase();
        const { db, sdk, fb, user } = ctx;
        if (!esSuperAdminGE(user)) {
            throw new Error('Solo el administrador principal puede editar perfiles.');
        }
        const perfilId = normalizarTexto(datos.id);
        if (!perfilId) throw new Error('Falta el identificador del perfil.');

        const ref = sdk.doc(db, 'ge_perfiles', perfilId);
        const path = `ge_perfiles/${perfilId}`;
        let snap;
        try {
            snap = await sdk.getDoc(ref);
        } catch (err) {
            fb.handleFirestoreError(err, fb.OperationType.GET, path);
        }
        if (!snap || !snap.exists()) {
            throw new Error('No se encontró el perfil en Firebase.');
        }

        const actual = snap.data() || {};
        const proyecto = truncar(datos.proyecto || actual.proyecto || '', 120);
        const ubicacion = truncar(datos.ubicacion !== undefined ? datos.ubicacion : (actual.ubicacion || ''), 160);
        const meta = Math.max(1, Math.min(5000, parseInt(datos.metaEmpleadosDiarios, 10) || Number(actual.metaEmpleadosDiarios) || 15));
        const fechaInc = truncar(normalizarFechaISO(datos.fechaInicioIncidentes || actual.fechaInicioIncidentes) || obtenerHoyStrLocal(), 20);
        const esComodines = Boolean(datos.esComodines) || normalizarSinAcentos(proyecto).includes('comodin');
        const permiteComodinesExternos = esComodines ? false : Boolean(
            datos.permiteComodinesExternos !== undefined ? datos.permiteComodinesExternos : actual.permiteComodinesExternos
        );

        let supervisores = [];
        try {
            if (global.PB_PERFILES && typeof global.PB_PERFILES.obtenerListaSupervisores === 'function') {
                supervisores = await global.PB_PERFILES.obtenerListaSupervisores();
            }
        } catch (e) {}
        const permInfo = construirUsuariosPermitidosNorm(datos.usuariosPermitidos || [], supervisores);

        const ses = obtenerSesionActual() || {};
        const autorNombre = truncar(ses.displayName || ses.supervisor || user.displayName || user.email || 'Administrador', 120);
        const ahoraIso = new Date().toISOString();

        const updatedDoc = {
            ...actual,
            id: perfilId,
            proyecto,
            ubicacion,
            metaEmpleadosDiarios: meta,
            fechaInicioIncidentes: fechaInc,
            esComodines,
            permiteComodinesExternos,
            usuariosPermitidos: permInfo.usuariosPermitidos,
            usuariosPermitidosNorm: permInfo.usuariosPermitidosNorm,
            actualizadoEn: ahoraIso,
            updatedBy: autorNombre,
            updatedAt: sdk.serverTimestamp()
        };

        try {
            await sdk.setDoc(ref, updatedDoc);
        } catch (err) {
            fb.handleFirestoreError(err, fb.OperationType.UPDATE, path);
        }

        const perfilNorm = normalizarPerfilDesdeDoc(perfilId, updatedDoc);
        sincronizarEdicionPerfilSheetsEnSegundoPlano(perfilNorm);
        listarPerfilesFirestore().then((todos) => sincronizarCatalogoBienestarFirestore(ctx, todos, true)).catch(() => {});

        const etiqueta = ubicacion ? `${proyecto} - ${ubicacion}` : proyecto;
        registrarHistorialFirestore({
            perfilId,
            perfilNombre: etiqueta,
            modulo: 'Perfiles',
            tipoCambio: 'Editado',
            accion: 'editar_perfil',
            detalle: `Actualizó perfil "${etiqueta}" (Meta: ${meta}, Comodines externos: ${permiteComodinesExternos ? 'Sí' : 'No'}, Supervisores: ${permInfo.usuariosPermitidos.length})`
        });

        return perfilNorm;
    }

    async function eliminarPerfilFirestore(perfilId) {
        const ctx = await asegurarContextoFirebase();
        const { db, sdk, fb, user } = ctx;
        if (!esSuperAdminGE(user)) {
            throw new Error('Solo el administrador principal puede eliminar perfiles.');
        }
        const idLimpio = normalizarTexto(perfilId);
        if (!idLimpio) throw new Error('ID de perfil inválido.');

        const ref = sdk.doc(db, 'ge_perfiles', idLimpio);
        const path = `ge_perfiles/${idLimpio}`;
        let snap;
        try {
            snap = await sdk.getDoc(ref);
        } catch (err) {
            fb.handleFirestoreError(err, fb.OperationType.GET, path);
        }
        if (!snap || !snap.exists()) return true;

        const actual = snap.data() || {};
        if (Boolean(actual.esComodines) || normalizarSinAcentos(actual.proyecto).includes('comodin')) {
            throw new Error('El perfil de Comodines es un perfil del sistema y no se puede eliminar.');
        }
        const ses = obtenerSesionActual() || {};
        const autorNombre = truncar(ses.displayName || ses.supervisor || user.displayName || user.email || 'Administrador', 120);

        try {
            await sdk.setDoc(ref, {
                ...actual,
                estado: 'Inactivo',
                actualizadoEn: new Date().toISOString(),
                updatedBy: autorNombre,
                updatedAt: sdk.serverTimestamp()
            });
        } catch (err) {
            fb.handleFirestoreError(err, fb.OperationType.UPDATE, path);
        }

        listarPerfilesFirestore().then((todos) => sincronizarCatalogoBienestarFirestore(ctx, todos, true)).catch(() => {});

        const etiqueta = actual.ubicacion ? `${actual.proyecto} - ${actual.ubicacion}` : (actual.proyecto || idLimpio);
        registrarHistorialFirestore({
            perfilId: idLimpio,
            perfilNombre: etiqueta,
            modulo: 'Perfiles',
            tipoCambio: 'Eliminado',
            accion: 'eliminar_perfil',
            detalle: `Desactivó perfil "${etiqueta}"`
        });

        return true;
    }

    // ==================== ASISTENCIA AUTOMÁTICA INTELIGENTE ====================
    function calcularAsistenciaFaltante(datos, hoyStr) {
        const activos = Array.isArray(datos.activos) ? datos.activos : [];
        if (activos.length === 0) return [];
        if (typeof global.calcularDatosAsistenciaDia !== 'function') return [];

        const asistencia = Array.isArray(datos.asistencia) ? datos.asistencia : [];
        const fechasExistentes = new Set(asistencia.map((a) => a.fecha).filter(Boolean));

        let fechaInicioRango = hoyStr;
        if (asistencia.length > 0) {
            const ordenadas = asistencia.map((a) => a.fecha).filter(Boolean).sort();
            const ultima = ordenadas[ordenadas.length - 1];
            if (ultima && ultima < hoyStr) {
                const dNext = new Date(ultima + 'T00:00:00');
                dNext.setDate(dNext.getDate() + 1);
                fechaInicioRango = `${dNext.getFullYear()}-${String(dNext.getMonth() + 1).padStart(2, '0')}-${String(dNext.getDate()).padStart(2, '0')}`;
            } else {
                return [];
            }
        } else {
            // Primer día de asistencia: solo hoy si hay al menos un colaborador activo hoy o antes
            const hayActivoHoy = activos.some((c) => !c.fechaInicio || c.fechaInicio <= hoyStr);
            if (!hayActivoHoy) return [];
            fechaInicioRango = hoyStr;
        }

        // Límite de 45 días para evitar bucles gigantes en perfiles pausados
        const dHoy = new Date(hoyStr + 'T00:00:00');
        const dMinLimite = new Date(dHoy);
        dMinLimite.setDate(dMinLimite.getDate() - 45);
        const minStr = `${dMinLimite.getFullYear()}-${String(dMinLimite.getMonth() + 1).padStart(2, '0')}-${String(dMinLimite.getDate()).padStart(2, '0')}`;
        if (fechaInicioRango < minStr) fechaInicioRango = minStr;

        const generados = [];
        const cursor = new Date(fechaInicioRango + 'T00:00:00');
        while (cursor <= dHoy) {
            const fStr = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}-${String(cursor.getDate()).padStart(2, '0')}`;
            if (!fechasExistentes.has(fStr)) {
                const reg = global.calcularDatosAsistenciaDia(activos, datos.egresos || [], datos.ausencias || [], fStr);
                if (reg && (reg.activos > 0 || reg.egresos > 0 || reg.ingresos > 0)) {
                    generados.push({
                        ...reg,
                        modificadoPor: 'Sistema (Automático)',
                        modificadoEn: new Date().toISOString()
                    });
                }
            }
            cursor.setDate(cursor.getDate() + 1);
        }
        return generados;
    }

    // ==================== DESCARGA INTELIGENTE DELTA POR BUCKET ====================
    async function descargarDatosPerfilSmart(perfil, opciones = {}) {
        const ctx = await asegurarContextoFirebase();
        const { db, sdk, fb, user } = ctx;
        const perfilId = normalizarTexto(perfil && perfil.id);
        if (!perfilId) throw new Error('Perfil no seleccionado.');

        const forzarTodos = Boolean(opciones.forzarTodos);
        const cacheMetaLocal = opciones.cacheMetaLocal || null;
        const cacheDatosLocal = opciones.cacheDatosLocal || null;

        // 1 lectura: obtener metadata y bucketVersions del perfil
        const perfilPath = `ge_perfiles/${perfilId}`;
        let perfilSnap;
        try {
            perfilSnap = await sdk.getDoc(sdk.doc(db, 'ge_perfiles', perfilId));
        } catch (err) {
            fb.handleFirestoreError(err, fb.OperationType.GET, perfilPath);
        }
        if (!perfilSnap || !perfilSnap.exists()) {
            throw new Error('El perfil ya no existe en Firebase.');
        }

        const perfilData = perfilSnap.data() || {};
        const perfilNorm = normalizarPerfilDesdeDoc(perfilId, perfilData);
        const remoteVersions = perfilNorm.bucketVersions || bucketVersionsVacias();
        const localVersions = (cacheMetaLocal && cacheMetaLocal.perfilId === perfilId && cacheMetaLocal.bucketVersions)
            ? cacheMetaLocal.bucketVersions
            : null;

        const resultado = {
            activos: [],
            ingresos: [],
            egresos: [],
            ausencias: [],
            disciplina: [],
            evaluaciones: [],
            incidentes: [],
            asistencia: []
        };

        let bucketsDescargados = 0;
        let bucketsOmitidos = 0;
        const tareasDescarga = [];

        BUCKETS.forEach((b) => {
            const remVer = Number(remoteVersions[b] || 0);
            const locVer = localVersions ? Number(localVersions[b]) : -1;
            const tieneLocal = Boolean(cacheDatosLocal && Array.isArray(cacheDatosLocal[b]));

            if (remVer === 0) {
                resultado[b] = [];
                bucketsOmitidos++;
                return;
            }

            if (!forzarTodos && tieneLocal && locVer === remVer) {
                resultado[b] = cacheDatosLocal[b];
                bucketsOmitidos++;
                return;
            }

            bucketsDescargados++;
            const shardCount = Number(remoteVersions[`${b}_shards`] || 1);
            tareasDescarga.push(
                leerBucketCompleto(ctx, perfilId, b, shardCount).then((res) => {
                    resultado[b] = res.items;
                })
            );
        });

        if (tareasDescarga.length > 0) {
            await Promise.all(tareasDescarga);
        }
        if (bucketsOmitidos > 0) {
            registrarAhorroCache(fb, bucketsOmitidos);
        }

        // Control de asistencia automático diario, directorio Bienestar y accesos activos (usuarios con escritura)
        const ses = obtenerSesionActual() || {};
        const esCH = (ses.role === 'capital_humano') || Boolean(ses.isCapitalHumano);
        if (!esCH && resultado.activos.length > 0) {
            const faltantes = calcularAsistenciaFaltante(resultado, obtenerHoyStrLocal());
            const verActivosRef = Math.max(1, Number(remoteVersions.activos || 0));
            const necesitaDirectorio = Number(perfilNorm.directorioVersion || 0) < verActivosRef;
            const necesitaAccesos = Number(perfilNorm.accesosVersion || 0) < verActivosRef;
            if (faltantes.length > 0 || necesitaDirectorio || necesitaAccesos) {
                if (faltantes.length > 0) {
                    resultado.asistencia = [...resultado.asistencia, ...faltantes].sort((a, b) =>
                        String(a.fecha || '').localeCompare(String(b.fecha || ''))
                    );
                }
                try {
                    if (necesitaAccesos) {
                        const cambiosInit = [];
                        const idsActivosSet = new Set();
                        resultado.activos.forEach((c) => {
                            const idNorm = normalizarIdentidadAcceso(c && c.identidad);
                            if (idNorm) {
                                idsActivosSet.add(idNorm);
                                cambiosInit.push({ col: c, activo: true });
                            }
                        });
                        (resultado.egresos || []).forEach((e) => {
                            const idNorm = normalizarIdentidadAcceso(e && e.identidad);
                            if (idNorm && !idsActivosSet.has(idNorm)) {
                                cambiosInit.push({ col: e, activo: false });
                            }
                        });
                        await sincronizarAccesosColaboradoresFirestore(ctx, perfilId, cambiosInit);
                    }

                    const batch = sdk.writeBatch(db);
                    const autorNombre = truncar(ses.displayName || ses.supervisor || user.displayName || 'Sistema', 120);
                    const nextVersions = { ...remoteVersions };
                    const nextCounts = { ...(perfilNorm.counts || {}) };
                    const perfilUpdate = {
                        actualizadoEn: new Date().toISOString(),
                        updatedBy: autorNombre,
                        updatedAt: sdk.serverTimestamp()
                    };

                    if (faltantes.length > 0) {
                        const nuevaVerAsist = Number(remoteVersions.asistencia || 0) + 1;
                        const bInfo = escribirBucketEnBatch(batch, ctx, perfilId, 'asistencia', resultado.asistencia, nuevaVerAsist, autorNombre);
                        nextVersions.asistencia = nuevaVerAsist;
                        if (bInfo.shardCount > 1) nextVersions.asistencia_shards = bInfo.shardCount;
                        else delete nextVersions.asistencia_shards;
                        nextCounts.asistencia = bInfo.totalCount;
                        perfilUpdate.bucketVersions = nextVersions;
                        perfilUpdate.counts = nextCounts;
                    }

                    if (necesitaDirectorio) {
                        const dirVer = Math.max(1, Number(remoteVersions.activos || 1));
                        escribirDirectorioBienestarEnBatch(batch, ctx, perfilNorm, resultado.activos, dirVer);
                        perfilUpdate.directorioVersion = dirVer;
                        perfilNorm.directorioVersion = dirVer;
                    }

                    if (necesitaAccesos) {
                        const accVer = Math.max(1, Number(remoteVersions.activos || 1));
                        perfilUpdate.accesosVersion = accVer;
                        perfilNorm.accesosVersion = accVer;
                    }

                    batch.update(sdk.doc(db, 'ge_perfiles', perfilId), perfilUpdate);
                    await batch.commit();
                    perfilNorm.bucketVersions = nextVersions;
                } catch (eAuto) {
                    console.warn('Actualización automática local (sin sobrescribir en nube):', eAuto && eAuto.message ? eAuto.message : eAuto);
                }
            }
        }

        await enriquecerAutoresGenericosConHistorial(ctx, perfilId, resultado);

        return {
            datos: resultado,
            perfil: perfilNorm,
            bucketVersions: perfilNorm.bucketVersions,
            stats: { bucketsDescargados, bucketsOmitidos }
        };
    }

    // ==================== ESCRITURA ATÓMICA DE OPERACIONES ====================
    function parseJsonSeguro(val, fallback) {
        if (val === null || val === undefined) return fallback;
        if (typeof val === 'object') return val;
        try { return JSON.parse(val); } catch (e) { return fallback; }
    }

    function obtenerBucketsAfectadosPorAccion(accion) {
        switch (accion) {
            case 'registrar_colaboradores_masivo':
            case 'editar_colaborador':
            case 'reingresar_colaborador':
                return { lectura: ['activos', 'ingresos', 'egresos', 'ausencias', 'asistencia'], escrituraBase: ['activos', 'ingresos'] };
            case 'eliminar_colaborador':
                return { lectura: ['activos', 'ingresos', 'egresos', 'ausencias', 'asistencia'], escrituraBase: ['activos', 'egresos'] };
            case 'subir_fotos_masivo':
                return { lectura: ['activos', 'ingresos'], escrituraBase: ['activos', 'ingresos'] };
            case 'registrar_ausencias_masivo':
            case 'editar_ausencia':
            case 'eliminar_ausencia':
                return { lectura: ['activos', 'ingresos', 'egresos', 'ausencias', 'asistencia'], escrituraBase: ['ausencias'] };
            case 'registrar_disciplina_masivo':
            case 'eliminar_disciplina':
                return { lectura: ['disciplina'], escrituraBase: ['disciplina'] };
            case 'registrar_evaluacion':
            case 'eliminar_evaluacion':
                return { lectura: ['evaluaciones'], escrituraBase: ['evaluaciones'] };
            case 'registrar_incidentes_masivo':
            case 'editar_incidente':
            case 'eliminar_incidente':
                return { lectura: ['incidentes'], escrituraBase: ['incidentes'] };
            case 'registrar_asistencia':
            case 'registrar_asistencia_masivo':
            case 'eliminar_asistencia':
                return { lectura: ['asistencia'], escrituraBase: ['asistencia'] };
            default:
                return { lectura: [], escrituraBase: [] };
        }
    }

    function describirAuditoriaAccion(item) {
        const acc = item.accion || '';
        const det = item.detalle || item.titulo || acc;
        if (acc.includes('colaborador') || acc === 'subir_fotos_masivo') {
            const tipo = acc.includes('eliminar') ? 'Eliminado' : (acc.includes('editar') || acc === 'subir_fotos_masivo' ? 'Editado' : 'Agregado');
            return { modulo: 'Colaboradores', tipoCambio: tipo, detalle: det };
        }
        if (acc.includes('ausencia')) {
            const tipo = acc.includes('eliminar') ? 'Eliminado' : (acc.includes('editar') ? 'Editado' : 'Agregado');
            return { modulo: 'Ausencias', tipoCambio: tipo, detalle: det };
        }
        if (acc.includes('disciplina')) {
            return { modulo: 'Disciplina', tipoCambio: acc.includes('eliminar') ? 'Eliminado' : 'Agregado', detalle: det };
        }
        if (acc.includes('evaluacion')) {
            return { modulo: 'Evaluaciones', tipoCambio: acc.includes('eliminar') ? 'Eliminado' : 'Agregado', detalle: det };
        }
        if (acc.includes('incidente')) {
            const tipo = acc.includes('eliminar') ? 'Eliminado' : (acc.includes('editar') ? 'Editado' : 'Agregado');
            return { modulo: 'Incidentes', tipoCambio: tipo, detalle: det };
        }
        if (acc.includes('asistencia')) {
            return { modulo: 'Asistencia', tipoCambio: acc.includes('eliminar') ? 'Eliminado' : 'Editado', detalle: det };
        }
        return { modulo: 'General', tipoCambio: 'Editado', detalle: det };
    }

    async function procesarOperacionPrincipalFirestore(perfil, item, fotoUrlsPorIdentidad = new Map()) {
        const ctx = await asegurarContextoFirebase();
        const { db, sdk, fb, user } = ctx;
        const perfilId = normalizarTexto(perfil && perfil.id);
        if (!perfilId) throw new Error('Perfil no seleccionado.');

        const cfg = obtenerBucketsAfectadosPorAccion(item.accion);
        if (cfg.lectura.length === 0) {
            throw new Error(`Acción no soportada en Firestore: ${item.accion}`);
        }

        // 1. Leer perfil actualizado para conocer bucketVersions reales
        const perfilRef = sdk.doc(db, 'ge_perfiles', perfilId);
        let perfilSnap;
        try {
            perfilSnap = await sdk.getDoc(perfilRef);
        } catch (err) {
            fb.handleFirestoreError(err, fb.OperationType.GET, `ge_perfiles/${perfilId}`);
        }
        if (!perfilSnap || !perfilSnap.exists()) {
            throw new Error('El perfil ya no existe en Firebase.');
        }

        const perfilNorm = normalizarPerfilDesdeDoc(perfilId, perfilSnap.data());
        const remoteVersions = { ...(perfilNorm.bucketVersions || bucketVersionsVacias()) };

        // 2. Leer ÚNICAMENTE los buckets necesarios (con versión > 0)
        const estado = {
            activos: [], ingresos: [], egresos: [], ausencias: [],
            disciplina: [], evaluaciones: [], incidentes: [], asistencia: []
        };
        await Promise.all(cfg.lectura.map(async (b) => {
            const ver = Number(remoteVersions[b] || 0);
            if (ver === 0) {
                estado[b] = [];
                return;
            }
            const res = await leerBucketCompleto(ctx, perfilId, b, Number(remoteVersions[`${b}_shards`] || 1));
            estado[b] = res.items;
        }));

        const ses = obtenerSesionActual() || {};
        const autorEmail = truncar(item.autorEmail || ses.email || user.email || '', 120).toLowerCase();
        const autorNombre = truncar(resolverNombreAutorSesion(item.autorNombre, ses, user, autorEmail, 'Usuario'), 100);
        const autorFoto = truncar(resolverFotoAutorSesion(item.autorFoto, autorNombre, ses, autorEmail), 400);
        const ahoraIso = new Date().toISOString();
        const autorMeta = {
            modificadoPor: autorNombre,
            modificadoPorEmail: autorEmail,
            modificadoPorFoto: autorFoto,
            modificadoEn: ahoraIso
        };

        const p = item.payload || {};
        const bucketsEditados = new Set(cfg.escrituraBase);

        const rectificarFechas = (fechas) => {
            if (!Array.isArray(fechas) || fechas.length === 0) return;
            if (typeof global.rectificarAsistenciaEnCache !== 'function') return;
            const cambios = global.rectificarAsistenciaEnCache(estado, fechas);
            if (cambios > 0) {
                estado.asistencia = estado.asistencia.map((r) => {
                    if (r._pendienteSync) {
                        const limpio = { ...r, ...autorMeta };
                        delete limpio._pendienteSync;
                        return limpio;
                    }
                    return r;
                });
                bucketsEditados.add('asistencia');
            }
        };

        const rectificarDesde = (fechaMin) => {
            if (!fechaMin) return;
            const fNorm = normalizarFechaISO(fechaMin);
            const fechasExistentes = estado.asistencia.map((a) => a.fecha).filter((f) => f && f >= fNorm);
            if (fechasExistentes.length > 0) rectificarFechas(fechasExistentes);
        };

        const accesosBienestarCambios = [];

        switch (item.accion) {
            case 'subir_fotos_masivo': {
                if (fotoUrlsPorIdentidad.size > 0) {
                    estado.activos = estado.activos.map((c) => {
                        const urlNueva = fotoUrlsPorIdentidad.get(normalizarTexto(c.identidad));
                        if (urlNueva) {
                            const updated = { ...c, fotoUrl: urlNueva, ...autorMeta };
                            accesosBienestarCambios.push({ col: updated, activo: true });
                            return updated;
                        }
                        return c;
                    });
                    estado.ingresos = estado.ingresos.map((c) => {
                        const urlNueva = fotoUrlsPorIdentidad.get(normalizarTexto(c.identidad));
                        return urlNueva ? { ...c, fotoUrl: urlNueva, ...autorMeta } : c;
                    });
                }
                break;
            }
            case 'registrar_colaboradores_masivo': {
                const lista = parseJsonSeguro(p.datos, []) || [];
                const fechas = [];
                lista.forEach((col) => {
                    const id = normalizarTexto(col.identidad);
                    const fotoUrl = fotoUrlsPorIdentidad.get(id) || (col.fotoUrl && !String(col.fotoUrl).startsWith('data:') ? col.fotoUrl : '');
                    const reg = normalizarFechasItem({ ...col, identidad: id, fotoUrl, ...autorMeta });
                    // Evitar duplicar si ya existía exactamente la misma identidad activa
                    const idxAct = id ? estado.activos.findIndex((c) => normalizarTexto(c.identidad) === id) : -1;
                    if (idxAct >= 0) estado.activos[idxAct] = { ...estado.activos[idxAct], ...reg };
                    else estado.activos.push(reg);
                    estado.ingresos.push({ ...reg });
                    if (id) accesosBienestarCambios.push({ col: reg, activo: true });
                    if (reg.fechaInicio) fechas.push(reg.fechaInicio);
                });
                fechas.sort();
                if (fechas.length > 0) rectificarDesde(fechas[0]);
                break;
            }
            case 'editar_colaborador': {
                const orig = parseJsonSeguro(p.colaboradorOriginal, {}) || {};
                const nuevos = parseJsonSeguro(p.datosNuevos, {}) || {};
                const idKey = normalizarTexto(nuevos.identidad || orig.identidad);
                const fotoNueva = fotoUrlsPorIdentidad.get(idKey) || fotoUrlsPorIdentidad.get(normalizarTexto(orig.identidad));
                let colEditado = null;
                const actualizar = (arr, esActivos = false) => arr.map((c) => {
                    if (c.identidad === orig.identidad && c.nombre === orig.nombre) {
                        const fotoFinal = fotoNueva || (nuevos.fotoUrl && !String(nuevos.fotoUrl).startsWith('data:') ? nuevos.fotoUrl : (c.fotoUrl || ''));
                        const res = normalizarFechasItem({ ...c, ...nuevos, fotoUrl: fotoFinal, ...autorMeta });
                        if (esActivos) colEditado = res;
                        return res;
                    }
                    return c;
                });
                estado.activos = actualizar(estado.activos, true);
                estado.ingresos = actualizar(estado.ingresos, false);
                if (colEditado) {
                    if (orig.identidad && normalizarIdentidadAcceso(orig.identidad) !== normalizarIdentidadAcceso(colEditado.identidad)) {
                        accesosBienestarCambios.push({ col: orig, identidadOverride: orig.identidad, activo: false });
                    }
                    accesosBienestarCambios.push({ col: colEditado, activo: true });
                }
                if (nuevos.fechaInicio && orig.fechaInicio && nuevos.fechaInicio !== orig.fechaInicio) {
                    rectificarDesde(nuevos.fechaInicio < orig.fechaInicio ? nuevos.fechaInicio : orig.fechaInicio);
                }
                break;
            }
            case 'eliminar_colaborador': {
                const col = parseJsonSeguro(p.colaborador, {}) || {};
                estado.activos = estado.activos.filter((c) => !(c.identidad === col.identidad && c.nombre === col.nombre));
                estado.egresos.push(normalizarFechasItem({
                    ...col,
                    fechaEgreso: normalizarFechaISO(p.fechaEgreso || ''),
                    razon: p.razon || '',
                    ...autorMeta
                }));
                if (col.identidad) {
                    accesosBienestarCambios.push({ col, activo: false });
                }
                if (p.fechaEgreso) rectificarDesde(p.fechaEgreso);
                break;
            }
            case 'reingresar_colaborador': {
                const col = parseJsonSeguro(p.colaborador, {}) || {};
                const id = normalizarTexto(col.identidad);
                const fotoNueva = fotoUrlsPorIdentidad.get(id);
                const fechaInicioNueva = normalizarFechaISO(p.fechaReingreso || col.fechaInicio || '');
                const nuevoActivo = normalizarFechasItem({
                    ...col,
                    fechaInicio: fechaInicioNueva,
                    duracionContrato: p.duracionContrato || col.duracionContrato || '6 meses',
                    fotoUrl: fotoNueva || (col.fotoUrl && !String(col.fotoUrl).startsWith('data:') ? col.fotoUrl : ''),
                    ...autorMeta
                });
                delete nuevoActivo.fechaEgreso;
                delete nuevoActivo.razon;
                estado.activos.push(nuevoActivo);
                estado.ingresos.push({ ...nuevoActivo });
                if (id) {
                    accesosBienestarCambios.push({ col: nuevoActivo, activo: true });
                }
                if (fechaInicioNueva) rectificarDesde(fechaInicioNueva);
                break;
            }
            case 'registrar_ausencias_masivo': {
                const lista = parseJsonSeguro(p.datos, []) || [];
                const fechas = [];
                lista.forEach((a) => {
                    const nombreEntrada = a.colaborador || a.nombre || '';
                    const col = estado.activos.find((c) =>
                        (a.identidad && c.identidad === a.identidad) ||
                        (nombreEntrada && c.nombre && c.nombre.toLowerCase() === nombreEntrada.toLowerCase())
                    );
                    const fIni = normalizarFechaISO(a.fecha);
                    const fFin = normalizarFechaISO(a.fechaFin || a.fecha);
                    const reg = {
                        fecha: fIni,
                        fechaFin: fFin || fIni,
                        identidad: a.identidad || (col ? col.identidad : ''),
                        nombre: nombreEntrada || (col ? col.nombre : ''),
                        fechaNacimiento: normalizarFechaISO(a.fechaNacimiento || (col ? col.fechaNacimiento || '' : '')),
                        sexo: a.sexo || (col ? col.sexo || '' : ''),
                        motivo: a.motivo || a.tipo || '',
                        diasIncapacidad: Number(a.diasIncapacidad) || 1,
                        observaciones: a.observaciones || a.razon || '',
                        cubiertaPorComodin: Boolean(a.cubiertaPorComodin),
                        comodinIdentidad: a.cubiertaPorComodin ? (a.comodinIdentidad || '') : '',
                        comodinNombre: a.cubiertaPorComodin ? (a.comodinNombre || '') : '',
                        ...autorMeta
                    };
                    estado.ausencias.push(reg);
                    if (typeof global.obtenerRangoFechasStr === 'function') {
                        fechas.push(...global.obtenerRangoFechasStr(reg.fecha, reg.fechaFin));
                    }
                });
                rectificarFechas(fechas);
                break;
            }
            case 'editar_ausencia': {
                const orig = parseJsonSeguro(p.ausenciaOriginal, {}) || {};
                const nuevos = parseJsonSeguro(p.datosNuevos, {}) || {};
                const origEnLista = estado.ausencias.find((a) => a.identidad === orig.identidad && a.fecha === orig.fecha);
                estado.ausencias = estado.ausencias.map((a) =>
                    (a.identidad === orig.identidad && a.fecha === orig.fecha)
                        ? normalizarFechasItem({ ...a, ...nuevos, ...autorMeta })
                        : a
                );
                if (typeof global.obtenerRangoFechasStr === 'function') {
                    rectificarFechas([
                        ...global.obtenerRangoFechasStr(orig.fecha, (origEnLista && origEnLista.fechaFin) || orig.fechaFin || orig.fecha),
                        ...global.obtenerRangoFechasStr(nuevos.fecha, nuevos.fechaFin || nuevos.fecha)
                    ]);
                }
                break;
            }
            case 'eliminar_ausencia': {
                const target = estado.ausencias.find((a) => a.identidad === p.identidad && a.fecha === p.fecha);
                estado.ausencias = estado.ausencias.filter((a) => !(a.identidad === p.identidad && a.fecha === p.fecha));
                if (target && typeof global.obtenerRangoFechasStr === 'function') {
                    rectificarFechas(global.obtenerRangoFechasStr(target.fecha, target.fechaFin || target.fecha));
                }
                break;
            }
            case 'registrar_disciplina_masivo': {
                const lista = parseJsonSeguro(p.datos, []) || [];
                lista.forEach((d) => {
                    estado.disciplina.push(normalizarFechasItem({
                        identidad: d.identidad || '',
                        nombre: d.nombre || '',
                        fechaFalta: normalizarFechaISO(d.fechaFalta),
                        fechaLlamadoAtencion: normalizarFechaISO(d.fechaLlamado || d.fechaLlamadoAtencion),
                        motivo: d.motivo || '',
                        descripcionFaltas: d.motivo || d.descripcionFaltas || '',
                        observaciones: d.observaciones || '',
                        fotoUrl: d.fotoUrl && !String(d.fotoUrl).startsWith('data:') ? d.fotoUrl : '',
                        ...autorMeta
                    }));
                });
                break;
            }
            case 'eliminar_disciplina': {
                const fTarget = normalizarFechaISO(p.fechaFalta || p.fecha);
                estado.disciplina = estado.disciplina.filter((d) => !(d.identidad === p.identidad && d.fechaFalta === fTarget));
                break;
            }
            case 'registrar_evaluacion': {
                const ev = parseJsonSeguro(p.datos || p, {}) || {};
                estado.evaluaciones.push(normalizarFechasItem({ ...ev, ...autorMeta }));
                break;
            }
            case 'eliminar_evaluacion': {
                const fTarget = normalizarFechaISO(p.fechaEvaluacion || p.fecha);
                estado.evaluaciones = estado.evaluaciones.filter((e) => !(e.identidad === p.identidad && e.fechaEvaluacion === fTarget));
                break;
            }
            case 'registrar_incidentes_masivo': {
                const lista = parseJsonSeguro(p.datos, []) || [];
                lista.forEach((i) => {
                    estado.incidentes.push(normalizarFechasItem({ ...i, ...autorMeta }));
                });
                break;
            }
            case 'editar_incidente': {
                const orig = parseJsonSeguro(p.incidenteOriginal, {}) || {};
                const nuevos = parseJsonSeguro(p.datosNuevos, {}) || {};
                const fOrig = normalizarFechaISO(orig.fechaIncidente || orig.fecha);
                estado.incidentes = estado.incidentes.map((i) =>
                    (i.identidad === orig.identidad && i.fechaIncidente === fOrig)
                        ? normalizarFechasItem({ ...i, ...nuevos, ...autorMeta })
                        : i
                );
                break;
            }
            case 'eliminar_incidente': {
                const fTarget = normalizarFechaISO(p.fechaIncidente || p.fecha);
                estado.incidentes = estado.incidentes.filter((i) => !(i.identidad === p.identidad && i.fechaIncidente === fTarget));
                break;
            }
            case 'registrar_asistencia': {
                const reg = {
                    fecha: normalizarFechaISO(p.fecha),
                    activos: Number(p.activos || 0),
                    ausentes: Number(p.ausentes || 0),
                    egresos: Number(p.egresos || 0),
                    ingresos: Number(p.ingresos || 0),
                    presentes: Number(p.presentes || 0),
                    ...autorMeta
                };
                const idx = estado.asistencia.findIndex((r) => r.fecha === reg.fecha);
                if (idx >= 0) estado.asistencia[idx] = reg;
                else estado.asistencia.push(reg);
                break;
            }
            case 'registrar_asistencia_masivo': {
                const lista = parseJsonSeguro(p.datos, []) || [];
                lista.forEach((r) => {
                    const f = normalizarFechaISO(r.fecha);
                    const idx = estado.asistencia.findIndex((x) => x.fecha === f);
                    const reg = { ...r, fecha: f, ...autorMeta };
                    if (idx >= 0) estado.asistencia[idx] = reg;
                    else estado.asistencia.push(reg);
                });
                break;
            }
            case 'eliminar_asistencia': {
                const fTarget = normalizarFechaISO(p.fecha);
                estado.asistencia = estado.asistencia.filter((r) => r.fecha !== fTarget);
                break;
            }
            default:
                break;
        }

        // 3. Escribir atómicamente solo los buckets modificados + actualizar bucketVersions del perfil
        const batch = sdk.writeBatch(db);
        const nextVersions = { ...remoteVersions };
        const nextCounts = { ...(perfilNorm.counts || {}) };

        bucketsEditados.forEach((b) => {
            const nuevaVer = Number(nextVersions[b] || 0) + 1;
            const info = escribirBucketEnBatch(batch, ctx, perfilId, b, estado[b], nuevaVer, autorNombre);
            nextVersions[b] = nuevaVer;
            if (info.shardCount > 1) nextVersions[`${b}_shards`] = info.shardCount;
            else delete nextVersions[`${b}_shards`];
            nextCounts[b] = info.totalCount;
        });

        const perfilUpdatePayload = {
            bucketVersions: nextVersions,
            counts: nextCounts,
            actualizadoEn: ahoraIso,
            updatedBy: autorNombre,
            updatedAt: sdk.serverTimestamp()
        };

        if (bucketsEditados.has('activos')) {
            const dirVer = Math.max(1, Number(nextVersions.activos || 1));
            escribirDirectorioBienestarEnBatch(batch, ctx, perfilNorm, estado.activos, dirVer);
            perfilUpdatePayload.directorioVersion = dirVer;
            if (accesosBienestarCambios.length > 0 && Number(perfilNorm.accesosVersion || 0) >= Number(remoteVersions.activos || 0)) {
                perfilUpdatePayload.accesosVersion = dirVer;
            }
        }

        batch.update(perfilRef, perfilUpdatePayload);

        try {
            await batch.commit();
        } catch (err) {
            fb.handleFirestoreError(err, fb.OperationType.WRITE, `ge_perfiles/${perfilId}`);
        }

        if (accesosBienestarCambios.length > 0) {
            await sincronizarAccesosColaboradoresFirestore(ctx, perfilId, accesosBienestarCambios).catch((errAcc) => {
                console.warn('No se pudo actualizar acceso Bienestar:', errAcc && errAcc.message ? errAcc.message : errAcc);
            });
        }

        // Si se actualizaron activos del perfil Comodines, invalidar caché local para que Registrar Ausencia vea los cambios al instante
        if (bucketsEditados.has('activos') && (perfilNorm.esComodines || normalizarSinAcentos(perfilNorm.proyecto).includes('comodin'))) {
            try {
                localStorage.removeItem(STORAGE_COMODINES_V2_KEY);
                localStorage.removeItem('pb_sup_ge_comodines_activos_v1');
            } catch (e) {}
        }

        // 4. Registrar auditoría global (0 lecturas, 1 escritura append-only)
        const aud = describirAuditoriaAccion(item);
        const etiqueta = perfilNorm.ubicacion ? `${perfilNorm.proyecto} - ${perfilNorm.ubicacion}` : perfilNorm.proyecto;
        registrarHistorialFirestore({
            perfilId,
            perfilNombre: etiqueta,
            modulo: aud.modulo,
            tipoCambio: aud.tipoCambio,
            accion: item.accion,
            detalle: aud.detalle,
            autorNombre,
            autorEmail: item.autorEmail || ses.email || user.email || '',
            autorFoto
        });

        return { ok: true, bucketVersions: nextVersions };
    }

    // ==================== COMODINES (1 LECTURA CON CONTROL DE VERSIÓN) ====================
    async function resolverPerfilComodinesDesdeCatalogo(ctx) {
        try {
            const { db, sdk } = ctx;
            const snap = await sdk.getDoc(sdk.doc(db, 'ge_bienestar_catalogo', 'proyectos'));
            if (!snap || !snap.exists()) return null;
            const d = snap.data() || {};
            const lista = Array.isArray(d.proyectos) ? d.proyectos : [];
            const match = lista.find((p) => p && normalizarSinAcentos(p.proyecto || '').includes('comodin'));
            return match ? { id: match.id, proyecto: match.proyecto } : null;
        } catch (e) {
            return null;
        }
    }

    async function obtenerActivosComodinesFirestore(perfilCom, forzarRed = false) {
        const ctx = await asegurarContextoFirebase();
        const { db, sdk, fb } = ctx;
        let objetivo = (perfilCom && perfilCom.id) ? perfilCom : null;
        if (!objetivo) {
            objetivo = await resolverPerfilComodinesDesdeCatalogo(ctx);
        }
        if (!objetivo || !objetivo.id) return [];

        let cached = null;
        try {
            const raw = localStorage.getItem(STORAGE_COMODINES_V2_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && parsed.perfilId === objetivo.id && Array.isArray(parsed.activos)) {
                    cached = parsed;
                }
            }
        } catch (e) {}

        // Si ya tenemos caché reciente (<5 min) y no se forzó red, 0 lecturas
        if (!forzarRed && cached && cached.checkedAt && (Date.now() - cached.checkedAt) < 300000) {
            registrarAhorroCache(fb, 1);
            return cached.activos;
        }

        const pRef = sdk.doc(db, 'ge_perfiles', objetivo.id);
        let pSnap;
        try {
            pSnap = await sdk.getDoc(pRef);
        } catch (err) {
            return cached ? cached.activos : [];
        }
        if (!pSnap || !pSnap.exists()) return cached ? cached.activos : [];

        const pData = pSnap.data() || {};
        const bv = pData.bucketVersions || {};
        const remVer = Number(bv.activos || 0);

        if (remVer === 0) return [];
        if (!forzarRed && cached && Number(cached.version) === remVer) {
            cached.checkedAt = Date.now();
            try { localStorage.setItem(STORAGE_COMODINES_V2_KEY, JSON.stringify(cached)); } catch (e) {}
            registrarAhorroCache(fb, 1);
            return cached.activos;
        }

        const res = await leerBucketCompleto(ctx, objetivo.id, 'activos', Number(bv.activos_shards || 1));
        const activos = (res.items || [])
            .filter((c) => c && (c.nombre || c.identidad))
            .map((c) => ({ identidad: normalizarTexto(c.identidad), nombre: normalizarTexto(c.nombre) }))
            .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));

        try {
            localStorage.setItem(STORAGE_COMODINES_V2_KEY, JSON.stringify({
                perfilId: objetivo.id,
                version: remVer,
                checkedAt: Date.now(),
                activos
            }));
        } catch (e) {}
        return activos;
    }

    // ==================== MENSAJERÍA & COMPACTACIÓN DE BANDEJA BIENESTAR ====================
    const TIPO_INBOX_A_BUCKET = {
        sugerencia: 'sugerencias',
        carnet: 'carnets',
        permiso: 'permisos',
        encuesta: 'encuestas',
        examen: 'examenes'
    };

    function normalizarItemMensajeria(bucketName, raw, mapaIdentidadPorNombre) {
        const d = (raw && typeof raw === 'object') ? { ...raw } : {};
        // Eliminar cualquier firma legada
        delete d.firma;
        delete d.firmaUrl;

        const nombre = normalizarTexto(d.nombre || d.colaborador || '');
        let identidad = normalizarTexto(d.identidad || '');
        if (!identidad && nombre && mapaIdentidadPorNombre) {
            const found = mapaIdentidadPorNombre.get(normalizarSinAcentos(nombre));
            if (found) identidad = found;
        }

        const fecha = normalizarTexto(d.fecha || d.fechaSolicitud || d.fechaHora || new Date().toISOString());

        if (bucketName === 'sugerencias') {
            return limpiarValorFirestore({
                id: normalizarTexto(d.id) || ('sug_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6)),
                fila: d.fila || '',
                fecha,
                nombre: nombre || 'Anónimo',
                identidad,
                tipo: normalizarTexto(d.tipo || 'Sugerencia'),
                asunto: normalizarTexto(d.asunto || ''),
                mensaje: normalizarTexto(d.mensaje || ''),
                vista: Boolean(d.vista === true || String(d.vista || '').toLowerCase() === 'sí' || String(d.vista || '').toLowerCase() === 'si' || String(d.vista || '').toLowerCase() === 'true')
            });
        }

        if (bucketName === 'carnets') {
            const fotosRaw = normalizarTexto(d.fotos || d.evidencia || '');
            const fotosLimpias = fotosRaw.startsWith('data:') ? '' : fotosRaw;
            const teniaCarnet = normalizarTexto(d.teniaCarnet || '');
            const tieneCarnetAnterior = normalizarTexto(d.tieneCarnetAnterior || '');
            const motivoDerivado = normalizarTexto(d.motivo) || (
                teniaCarnet === 'No'
                    ? 'Primer carnet'
                    : (tieneCarnetAnterior === 'Sí' ? 'Reposición (con carnet anterior)' : (teniaCarnet === 'Sí' ? 'Reposición (extravío)' : 'Solicitud de carnet'))
            );
            return limpiarValorFirestore({
                id: normalizarTexto(d.id) || ('car_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6)),
                fila: d.fila || '',
                fecha: normalizarTexto(d.fecha || d.fechaSolicitud || fecha),
                fechaSolicitud: normalizarTexto(d.fechaSolicitud || d.fecha || fecha),
                colaborador: nombre,
                nombre,
                identidad,
                tiempoOrganizacion: normalizarTexto(d.tiempoOrganizacion || ''),
                teniaCarnet,
                tieneCarnetAnterior,
                motivo: motivoDerivado,
                observaciones: normalizarTexto(d.observaciones || ''),
                fotos: fotosLimpias,
                evidencia: fotosLimpias,
                vista: Boolean(d.vista === true || String(d.vista || '').toLowerCase() === 'sí' || String(d.vista || '').toLowerCase() === 'si' || String(d.vista || '').toLowerCase() === 'true')
            });
        }

        if (bucketName === 'permisos') {
            const fotosRaw = normalizarTexto(d.fotos || d.evidencias || '');
            const fotosLimpias = fotosRaw.startsWith('data:') ? '' : fotosRaw;
            const fechaPermiso = normalizarFechaISO(d.fechaPermiso || d.fechaInicio || '');
            const tipoPermiso = normalizarTexto(d.tipoPermiso || (d.horasPermiso ? 'horas' : 'dias')).toLowerCase();
            const cantidadDias = normalizarTexto(d.cantidadDias !== undefined && d.cantidadDias !== null ? d.cantidadDias : '');
            const horasPermiso = normalizarTexto(d.horasPermiso || '');
            const motivoRechazo = normalizarTexto(d.motivoRechazo || d.comentarioAdmin || '');
            return limpiarValorFirestore({
                codigo: normalizarTexto(d.codigo || ('PER' + Math.random().toString(36).slice(2, 6).toUpperCase())).toUpperCase(),
                fechaSolicitud: normalizarTexto(d.fechaSolicitud || fecha),
                fechaPermiso,
                fechaInicio: fechaPermiso,
                fechaFin: normalizarFechaISO(d.fechaFin || fechaPermiso),
                tipoPermiso: tipoPermiso === 'horas' ? 'horas' : 'dias',
                cantidadDias,
                horasPermiso,
                colaborador: nombre,
                nombre,
                identidad,
                telefono: normalizarTexto(d.telefono || ''),
                motivo: normalizarTexto(d.motivo || ''),
                justificacion: normalizarTexto(d.justificacion || d.motivo || ''),
                estado: ['Pendiente', 'Aprobado', 'Rechazado'].includes(normalizarTexto(d.estado)) ? normalizarTexto(d.estado) : 'Pendiente',
                fotos: fotosLimpias,
                evidencias: fotosLimpias,
                motivoRechazo,
                comentarioAdmin: motivoRechazo,
                modificadoPor: normalizarTexto(d.modificadoPor || ''),
                modificadoPorEmail: normalizarTexto(d.modificadoPorEmail || ''),
                modificadoPorFoto: normalizarTexto(d.modificadoPorFoto || ''),
                modificadoEn: normalizarTexto(d.modificadoEn || '')
            });
        }

        if (bucketName === 'examenes') {
            const clean = { ...d };
            delete clean.firma;
            delete clean.firmaUrl;
            const enlace = normalizarTexto(d.enlace || d.pdfUrl || d.url || '');
            return limpiarValorFirestore({
                ...clean,
                id: normalizarTexto(d.id) || ('exa_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6)),
                fecha,
                hora: normalizarTexto(d.hora || ''),
                nombre,
                identidad,
                proyecto: normalizarTexto(d.proyecto || ''),
                tema: normalizarTexto(d.tema || ''),
                nota: d.nota !== undefined && d.nota !== null ? d.nota : '',
                resultado: normalizarTexto(d.resultado || ''),
                comentario: normalizarTexto(d.comentario || ''),
                enlace
            });
        }

        if (bucketName === 'encuestas') {
            const out = {
                id: normalizarTexto(d.id) || ('enc_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6)),
                fecha,
                nombre,
                identidad,
                proyecto: normalizarTexto(d.proyecto || ''),
                tiempo: normalizarTexto(d.tiempo || d.pregunta_tiempo || ''),
                area: normalizarTexto(d.area || d.pregunta_area || ''),
                clima_1: normalizarTexto(d.clima_1 || d.p1 || ''),
                clima_2: normalizarTexto(d.clima_2 || d.p2 || ''),
                clima_3: normalizarTexto(d.clima_3 || d.p3 || ''),
                clima_4: normalizarTexto(d.clima_4 || d.p4 || ''),
                clima_5: normalizarTexto(d.clima_5 || d.p5 || ''),
                clima_6: normalizarTexto(d.clima_6 || d.p6 || ''),
                super_1: normalizarTexto(d.super_1 || d.p7 || ''),
                super_2: normalizarTexto(d.super_2 || d.p8 || ''),
                super_3: normalizarTexto(d.super_3 || d.p9 || ''),
                super_4: normalizarTexto(d.super_4 || d.p10 || ''),
                super_5: normalizarTexto(d.super_5 || d.p11 || ''),
                super_6: normalizarTexto(d.super_6 || d.p12 || ''),
                super_7: normalizarTexto(d.super_7 || d.p13 || ''),
                super_8: normalizarTexto(d.super_8 || d.p14 || ''),
                coord_1: normalizarTexto(d.coord_1 || d.p15 || ''),
                coord_2: normalizarTexto(d.coord_2 || d.p16 || ''),
                coord_3: normalizarTexto(d.coord_3 || d.p17 || ''),
                coord_4: normalizarTexto(d.coord_4 || d.p18 || ''),
                respeto_1: normalizarTexto(d.respeto_1 || d.p19 || ''),
                respeto_2: normalizarTexto(d.respeto_2 || d.p20 || ''),
                respeto_3: normalizarTexto(d.respeto_3 || d.p21 || ''),
                respeto_4: normalizarTexto(d.respeto_4 || ''),
                mejorar: normalizarTexto(d.mejorar || d.pregunta_mejorar || ''),
                maltrato: normalizarTexto(d.maltrato || d.pregunta_maltrato || ''),
                gusta_cambiar: normalizarTexto(d.gusta_cambiar || d.pregunta_gusta_cambiar || d.comentarios || '')
            };
            return limpiarValorFirestore(out);
        }

        return limpiarValorFirestore(d);
    }

    function claveUnicaMensajeria(bucketName, item) {
        if (!item || typeof item !== 'object') return '';
        if (bucketName === 'permisos') {
            const cod = normalizarTexto(item.codigo || '').toUpperCase();
            if (cod) return cod;
            return normalizarSinAcentos(`${item.fechaSolicitud || ''}||${item.colaborador || item.nombre || ''}||${item.fechaPermiso || item.fechaInicio || ''}||${item.motivo || ''}`);
        }
        if (bucketName === 'sugerencias') {
            const nat = normalizarSinAcentos(`${item.fecha || ''}||${item.nombre || ''}||${item.mensaje || ''}`);
            return nat.replace(/\|/g, '') ? nat : normalizarTexto(item.id || '');
        }
        if (bucketName === 'carnets') {
            const nat = normalizarSinAcentos(`${item.fechaSolicitud || item.fecha || ''}||${item.colaborador || item.nombre || ''}||${item.motivo || ''}||${item.observaciones || ''}`);
            return nat.replace(/\|/g, '') ? nat : normalizarTexto(item.id || '');
        }
        if (bucketName === 'examenes') {
            const nat = normalizarSinAcentos(`${item.fecha || ''}||${item.hora || ''}||${item.identidad || item.nombre || ''}||${item.tema || ''}||${item.nota !== undefined ? item.nota : ''}`);
            return nat.replace(/\|/g, '') ? nat : normalizarTexto(item.id || '');
        }
        if (bucketName === 'encuestas') {
            const nat = normalizarSinAcentos(`${item.fecha || ''}||${item.identidad || ''}||${item.nombre || ''}||${item.area || ''}`);
            return nat.replace(/\|/g, '') ? nat : normalizarTexto(item.id || '');
        }
        return normalizarTexto(item.id || '');
    }

    function construirMapaIdentidades(activos) {
        const mapa = new Map();
        (Array.isArray(activos) ? activos : []).forEach((c) => {
            if (!c) return;
            const n = normalizarSinAcentos(c.nombre || '');
            const id = normalizarTexto(c.identidad || '');
            if (n && id && !mapa.has(n)) mapa.set(n, id);
        });
        return mapa;
    }

    const EMAIL_ADMIN_ELIMINACION_EXCLUSIVA = 'jromero@grupomacdel.com';

    function esAdminEliminacionExclusiva(user) {
        const ses = obtenerSesionActual() || {};
        const rol = normalizarTexto(ses.role || '').toLowerCase();
        const email = normalizarTexto((user && user.email) || ses.email || '').toLowerCase();
        return rol === 'admin' && email === EMAIL_ADMIN_ELIMINACION_EXCLUSIVA;
    }

    function combinarPendientesLecturaBucket(bucketName, itemsBase, pendientesRaw, mapaIdentidad) {
        const base = Array.isArray(itemsBase) ? [...itemsBase] : [];
        if (!Array.isArray(pendientesRaw) || pendientesRaw.length === 0) return base;
        const claves = new Set(base.map((it) => claveUnicaMensajeria(bucketName, it)).filter(Boolean));
        pendientesRaw.forEach((entry) => {
            const itemNorm = normalizarItemMensajeria(bucketName, entry.payload, mapaIdentidad);
            const k = claveUnicaMensajeria(bucketName, itemNorm);
            if (!k || !claves.has(k)) {
                if (k) claves.add(k);
                base.unshift(itemNorm);
            }
        });
        return base;
    }

    async function compactarInboxBienestar(ctx, perfilId, perfilNorm, activosLocal = null) {
        const { db, sdk, user } = ctx;
        const ses = obtenerSesionActual() || {};
        const rol = normalizarTexto(ses.role || 'supervisor').toLowerCase();
        const esAdmin = rol === 'admin';
        const esCH = rol === 'capital_humano' || Boolean(ses.isCapitalHumano);

        const inboxCol = sdk.collection(db, 'ge_perfiles', perfilId, 'bienestar_inbox');
        const qInbox = (esAdmin || esCH)
            ? sdk.query(inboxCol, sdk.limit(100))
            : sdk.query(inboxCol, sdk.where('tipo', 'in', ['sugerencia', 'permiso', 'carnet', 'examen']), sdk.limit(100));

        let snap;
        try {
            snap = await sdk.getDocs(qInbox);
        } catch (err) {
            console.warn('No se pudo leer bandeja de Bienestar:', err && err.message ? err.message : err);
            return { compacted: 0, bucketsUpdated: {}, bucketVersions: perfilNorm.bucketVersions };
        }

        if (!snap || snap.empty) {
            return { compacted: 0, bucketsUpdated: {}, bucketVersions: perfilNorm.bucketVersions };
        }

        const porBucket = {};
        const docsProcesar = [];
        let necesitaActivos = false;

        snap.docs.forEach((docSnap) => {
            const d = docSnap.data() || {};
            const tipo = normalizarTexto(d.tipo).toLowerCase();
            const bucketDest = TIPO_INBOX_A_BUCKET[tipo];
            if (!bucketDest) return;
            if (bucketDest === 'encuestas' && !esAdmin && !esCH) return;
            const payload = (d.payload && typeof d.payload === 'object') ? { ...d.payload } : {};
            if (!payload.id && bucketDest !== 'permisos') payload.id = docSnap.id;
            if (!payload.identidad && payload.nombre) necesitaActivos = true;
            if (!porBucket[bucketDest]) porBucket[bucketDest] = [];
            porBucket[bucketDest].push({ ref: docSnap.ref, payload });
            docsProcesar.push(docSnap.ref);
        });

        const bucketsAfectados = Object.keys(porBucket);
        if (bucketsAfectados.length === 0) {
            return { compacted: 0, bucketsUpdated: {}, bucketVersions: perfilNorm.bucketVersions };
        }

        let mapaIdentidad = construirMapaIdentidades(activosLocal);
        if (necesitaActivos && mapaIdentidad.size === 0 && Number((perfilNorm.bucketVersions || {}).activos || 0) > 0) {
            try {
                const resAct = await leerBucketCompleto(ctx, perfilId, 'activos', Number((perfilNorm.bucketVersions || {}).activos_shards || 1));
                mapaIdentidad = construirMapaIdentidades(resAct.items || []);
            } catch (e) {}
        }

        // Capital Humano es de solo lectura: fusionar pendientes en memoria sin escribir ni borrar inbox
        if (esCH) {
            return {
                compacted: 0,
                bucketsUpdated: {},
                pendingByBucket: porBucket,
                mapaIdentidad,
                bucketVersions: perfilNorm.bucketVersions
            };
        }

        const remoteVersions = { ...(perfilNorm.bucketVersions || bucketVersionsVacias()) };
        const nextVersions = { ...remoteVersions };
        const nextCounts = { ...(perfilNorm.counts || {}) };
        const bucketsUpdated = {};

        const existentes = {};
        await Promise.all(bucketsAfectados.map(async (b) => {
            const ver = Number(remoteVersions[b] || 0);
            if (ver > 0) {
                const res = await leerBucketCompleto(ctx, perfilId, b, Number(remoteVersions[`${b}_shards`] || 1));
                existentes[b] = res.items || [];
            } else {
                existentes[b] = [];
            }
        }));

        const autorNombre = truncar(ses.displayName || ses.supervisor || user.displayName || 'Sistema', 120);
        const batch = sdk.writeBatch(db);

        bucketsAfectados.forEach((b) => {
            const listaActual = Array.isArray(existentes[b]) ? [...existentes[b]] : [];
            const claves = new Set(listaActual.map((it) => claveUnicaMensajeria(b, it)).filter(Boolean));
            porBucket[b].forEach((entry) => {
                const itemNorm = normalizarItemMensajeria(b, entry.payload, mapaIdentidad);
                const k = claveUnicaMensajeria(b, itemNorm);
                if (!k || !claves.has(k)) {
                    if (k) claves.add(k);
                    listaActual.unshift(itemNorm);
                }
            });

            const nuevaVer = Number(nextVersions[b] || 0) + 1;
            const info = escribirBucketEnBatch(batch, ctx, perfilId, b, listaActual, nuevaVer, autorNombre);
            nextVersions[b] = nuevaVer;
            if (info.shardCount > 1) nextVersions[`${b}_shards`] = info.shardCount;
            else delete nextVersions[`${b}_shards`];
            nextCounts[b] = info.totalCount;
            bucketsUpdated[b] = listaActual;
        });

        docsProcesar.forEach((ref) => batch.delete(ref));

        batch.update(sdk.doc(db, 'ge_perfiles', perfilId), {
            bucketVersions: nextVersions,
            counts: nextCounts,
            actualizadoEn: new Date().toISOString(),
            updatedBy: autorNombre,
            updatedAt: sdk.serverTimestamp()
        });

        await batch.commit();
        return { compacted: docsProcesar.length, bucketsUpdated, bucketVersions: nextVersions };
    }

    async function obtenerMensajeriaBucketSmart(perfil, bucketName, opciones = {}) {
        if (!MENSAJERIA_BUCKETS.includes(bucketName)) {
            throw new Error(`Bucket de mensajería inválido: ${bucketName}`);
        }
        const ses = obtenerSesionActual() || {};
        const rol = normalizarTexto(ses.role || '').toLowerCase();
        const esAdmin = rol === 'admin';
        const esCH = rol === 'capital_humano' || Boolean(ses.isCapitalHumano);
        if (bucketName === 'encuestas' && !esAdmin && !esCH) {
            throw new Error('Acceso restringido: solo administradores y Capital Humano pueden consultar Registro de Encuestas.');
        }

        const ctx = await asegurarContextoFirebase();
        const { db, sdk, fb } = ctx;
        const perfilId = normalizarTexto(perfil && perfil.id);
        if (!perfilId) throw new Error('Perfil no seleccionado.');

        const perfilSnap = await sdk.getDoc(sdk.doc(db, 'ge_perfiles', perfilId));
        if (!perfilSnap || !perfilSnap.exists()) {
            throw new Error('El perfil ya no existe en Firebase.');
        }
        const perfilNorm = normalizarPerfilDesdeDoc(perfilId, perfilSnap.data());

        // Compactar bandeja entrante de Gestión y Bienestar si aplica (o fusionar en lectura para Capital Humano)
        let versionesActuales = { ...(perfilNorm.bucketVersions || bucketVersionsVacias()) };
        let itemsDesdeCompactacion = null;
        const comp = await compactarInboxBienestar(ctx, perfilId, perfilNorm, opciones.activosLocal || null);
        versionesActuales = comp.bucketVersions || versionesActuales;
        const pendientesLectura = (comp.pendingByBucket && Array.isArray(comp.pendingByBucket[bucketName]))
            ? comp.pendingByBucket[bucketName]
            : null;
        if (comp.bucketsUpdated && Array.isArray(comp.bucketsUpdated[bucketName])) {
            itemsDesdeCompactacion = comp.bucketsUpdated[bucketName];
        }

        const remVer = Number(versionesActuales[bucketName] || 0);
        if (itemsDesdeCompactacion !== null) {
            return {
                items: itemsDesdeCompactacion,
                version: remVer,
                temaActivo: perfilNorm.temaActivo,
                bucketVersions: versionesActuales,
                fromCache: false
            };
        }

        if (remVer === 0) {
            const mergedVacio = pendientesLectura
                ? combinarPendientesLecturaBucket(bucketName, [], pendientesLectura, comp.mapaIdentidad)
                : [];
            return {
                items: mergedVacio,
                version: 0,
                temaActivo: perfilNorm.temaActivo,
                bucketVersions: versionesActuales,
                fromCache: false
            };
        }

        const locVer = (opciones.versionLocal !== undefined && opciones.versionLocal !== null)
            ? Number(opciones.versionLocal)
            : -1;
        if (!opciones.forzarRed && Array.isArray(opciones.cacheLocal) && locVer === remVer) {
            registrarAhorroCache(fb, 1);
            const itemsCache = pendientesLectura
                ? combinarPendientesLecturaBucket(bucketName, opciones.cacheLocal, pendientesLectura, comp.mapaIdentidad)
                : opciones.cacheLocal;
            return {
                items: itemsCache,
                version: remVer,
                temaActivo: perfilNorm.temaActivo,
                bucketVersions: versionesActuales,
                fromCache: !pendientesLectura
            };
        }

        const res = await leerBucketCompleto(ctx, perfilId, bucketName, Number(versionesActuales[`${bucketName}_shards`] || 1));
        const itemsFinales = pendientesLectura
            ? combinarPendientesLecturaBucket(bucketName, res.items || [], pendientesLectura, comp.mapaIdentidad)
            : (res.items || []);
        return {
            items: itemsFinales,
            version: remVer,
            temaActivo: perfilNorm.temaActivo,
            bucketVersions: versionesActuales,
            fromCache: false
        };
    }

    async function sincronizarMensajeriaDeltaSmart(perfil, opciones = {}) {
        const ctx = await asegurarContextoFirebase();
        const { db, sdk, fb } = ctx;
        const perfilId = normalizarTexto(perfil && perfil.id);
        if (!perfilId) return { ok: false };

        const ses = obtenerSesionActual() || {};
        const rol = normalizarTexto(ses.role || '').toLowerCase();
        const esAdmin = rol === 'admin';
        const esCH = rol === 'capital_humano' || Boolean(ses.isCapitalHumano);
        const bucketsPermitidos = (esAdmin || esCH)
            ? MENSAJERIA_BUCKETS
            : ['sugerencias', 'carnets', 'permisos', 'examenes'];

        const perfilSnap = await sdk.getDoc(sdk.doc(db, 'ge_perfiles', perfilId));
        if (!perfilSnap || !perfilSnap.exists()) return { ok: false };
        const perfilNorm = normalizarPerfilDesdeDoc(perfilId, perfilSnap.data());

        const comp = await compactarInboxBienestar(ctx, perfilId, perfilNorm, opciones.activosLocal || null);
        const remoteVersions = comp.bucketVersions || perfilNorm.bucketVersions || bucketVersionsVacias();
        const localVersions = (opciones.localVersions && typeof opciones.localVersions === 'object') ? opciones.localVersions : {};

        const resultado = {};
        let descargados = 0;
        let omitidos = 0;

        await Promise.all(bucketsPermitidos.map(async (b) => {
            const pendLect = (comp.pendingByBucket && Array.isArray(comp.pendingByBucket[b])) ? comp.pendingByBucket[b] : null;
            if (comp.bucketsUpdated && Array.isArray(comp.bucketsUpdated[b])) {
                resultado[b] = comp.bucketsUpdated[b];
                descargados++;
                return;
            }
            const remVer = Number(remoteVersions[b] || 0);
            const locVer = Number(localVersions[b] !== undefined ? localVersions[b] : -1);
            if (remVer === 0) {
                resultado[b] = pendLect
                    ? combinarPendientesLecturaBucket(b, [], pendLect, comp.mapaIdentidad)
                    : [];
                omitidos++;
                return;
            }
            if (!opciones.forzarTodos && locVer === remVer && opciones.cacheLocal && Array.isArray(opciones.cacheLocal[b])) {
                resultado[b] = pendLect
                    ? combinarPendientesLecturaBucket(b, opciones.cacheLocal[b], pendLect, comp.mapaIdentidad)
                    : opciones.cacheLocal[b];
                omitidos++;
                return;
            }
            descargados++;
            const res = await leerBucketCompleto(ctx, perfilId, b, Number(remoteVersions[`${b}_shards`] || 1));
            resultado[b] = pendLect
                ? combinarPendientesLecturaBucket(b, res.items || [], pendLect, comp.mapaIdentidad)
                : (res.items || []);
        }));

        if (omitidos > 0) registrarAhorroCache(fb, omitidos);
        return {
            ok: true,
            datos: resultado,
            bucketVersions: remoteVersions,
            temaActivo: perfilNorm.temaActivo,
            stats: { descargados, omitidos, compacted: comp.compacted || 0 }
        };
    }

    async function marcarVistasMensajeriaFirestore(perfil, bucketName, claves = []) {
        if (!['sugerencias', 'carnets'].includes(bucketName)) {
            throw new Error('Bucket no soportado para marcar visto.');
        }
        const ctx = await asegurarContextoFirebase();
        const { db, sdk, fb, user } = ctx;
        const perfilId = normalizarTexto(perfil && perfil.id);
        if (!perfilId) throw new Error('Perfil no seleccionado.');

        const perfilRef = sdk.doc(db, 'ge_perfiles', perfilId);
        const perfilSnap = await sdk.getDoc(perfilRef);
        if (!perfilSnap || !perfilSnap.exists()) throw new Error('El perfil no existe.');
        const perfilNorm = normalizarPerfilDesdeDoc(perfilId, perfilSnap.data());
        const remoteVersions = { ...(perfilNorm.bucketVersions || bucketVersionsVacias()) };
        const remVer = Number(remoteVersions[bucketName] || 0);
        if (remVer === 0) return { ok: true, updated: 0 };

        const res = await leerBucketCompleto(ctx, perfilId, bucketName, Number(remoteVersions[`${bucketName}_shards`] || 1));
        const lista = Array.isArray(res.items) ? res.items : [];
        const listaClaves = Array.isArray(claves) ? claves : [claves];

        const coincide = (item, target) => {
            if (!target) return false;
            if (typeof target === 'string') {
                return normalizarTexto(item.id) === normalizarTexto(target) ||
                    normalizarTexto(item.fecha || item.fechaSolicitud) === normalizarTexto(target);
            }
            if (target.id && item.id && normalizarTexto(item.id) === normalizarTexto(target.id)) return true;
            if (target.fila && item.fila && String(item.fila) === String(target.fila)) return true;
            const tFecha = normalizarTexto(target.fecha || target.fechaSolicitud || '');
            const iFecha = normalizarTexto(item.fecha || item.fechaSolicitud || '');
            const tNom = normalizarSinAcentos(target.nombre || target.colaborador || '');
            const iNom = normalizarSinAcentos(item.nombre || item.colaborador || '');
            if (tFecha && iFecha && tFecha === iFecha) {
                if (!tNom || tNom === iNom) return true;
            }
            return false;
        };

        let modificados = 0;
        const actualizada = lista.map((it) => {
            if (it && !it.vista && listaClaves.some((c) => coincide(it, c))) {
                modificados++;
                return { ...it, vista: true };
            }
            return it;
        });

        if (modificados === 0) return { ok: true, updated: 0, items: actualizada };

        const ses = obtenerSesionActual() || {};
        const autorNombre = truncar(ses.displayName || ses.supervisor || user.displayName || 'Usuario', 120);
        const nuevaVer = remVer + 1;
        const batch = sdk.writeBatch(db);
        const info = escribirBucketEnBatch(batch, ctx, perfilId, bucketName, actualizada, nuevaVer, autorNombre);

        const nextVersions = { ...remoteVersions, [bucketName]: nuevaVer };
        if (info.shardCount > 1) nextVersions[`${bucketName}_shards`] = info.shardCount;
        else delete nextVersions[`${bucketName}_shards`];
        const nextCounts = { ...(perfilNorm.counts || {}), [bucketName]: info.totalCount };

        batch.update(perfilRef, {
            bucketVersions: nextVersions,
            counts: nextCounts,
            actualizadoEn: new Date().toISOString(),
            updatedBy: autorNombre,
            updatedAt: sdk.serverTimestamp()
        });

        try {
            await batch.commit();
        } catch (err) {
            fb.handleFirestoreError(err, fb.OperationType.WRITE, `ge_perfiles/${perfilId}/datos/${bucketName}`);
        }

        const etiqueta = perfilNorm.ubicacion ? `${perfilNorm.proyecto} - ${perfilNorm.ubicacion}` : perfilNorm.proyecto;
        registrarHistorialFirestore({
            perfilId,
            perfilNombre: etiqueta,
            modulo: bucketName === 'sugerencias' ? 'Buzón' : 'Carnets',
            tipoCambio: 'Editado',
            accion: `marcar_vista_${bucketName}`,
            detalle: `Marcó ${modificados} registro(s) de ${bucketName} como visto(s)`
        });

        return { ok: true, updated: modificados, items: actualizada, version: nuevaVer, bucketVersions: nextVersions };
    }

    async function eliminarMensajeriaItemsFirestore(perfil, bucketName, claves = []) {
        if (!['sugerencias', 'carnets'].includes(bucketName)) {
            throw new Error('Bucket no soportado para eliminar registros.');
        }
        const ctx = await asegurarContextoFirebase();
        const { db, sdk, fb, user } = ctx;
        if (bucketName === 'sugerencias' && !esAdminEliminacionExclusiva(user)) {
            throw new Error('Solo el administrador principal (jromero@grupomacdel.com) puede eliminar sugerencias del buzón.');
        }
        const perfilId = normalizarTexto(perfil && perfil.id);
        if (!perfilId) throw new Error('Perfil no seleccionado.');

        const perfilRef = sdk.doc(db, 'ge_perfiles', perfilId);
        const perfilSnap = await sdk.getDoc(perfilRef);
        if (!perfilSnap || !perfilSnap.exists()) throw new Error('El perfil no existe.');
        const perfilNorm = normalizarPerfilDesdeDoc(perfilId, perfilSnap.data());
        const remoteVersions = { ...(perfilNorm.bucketVersions || bucketVersionsVacias()) };
        const remVer = Number(remoteVersions[bucketName] || 0);
        if (remVer === 0) return { ok: true, deleted: 0, items: [] };

        const res = await leerBucketCompleto(ctx, perfilId, bucketName, Number(remoteVersions[`${bucketName}_shards`] || 1));
        const lista = Array.isArray(res.items) ? res.items : [];
        const listaClaves = Array.isArray(claves) ? claves : [claves];

        const coincide = (item, target) => {
            if (!target) return false;
            if (typeof target === 'string') {
                return normalizarTexto(item.id) === normalizarTexto(target) ||
                    normalizarTexto(item.fecha || item.fechaSolicitud) === normalizarTexto(target);
            }
            if (target.id && item.id && normalizarTexto(item.id) === normalizarTexto(target.id)) return true;
            if (target.fila && item.fila && String(item.fila) === String(target.fila)) return true;
            const tFecha = normalizarTexto(target.fecha || target.fechaSolicitud || '');
            const iFecha = normalizarTexto(item.fecha || item.fechaSolicitud || '');
            const tNom = normalizarSinAcentos(target.nombre || target.colaborador || '');
            const iNom = normalizarSinAcentos(item.nombre || item.colaborador || '');
            if (tFecha && iFecha && tFecha === iFecha) {
                if (!tNom || tNom === iNom) return true;
            }
            return false;
        };

        const eliminados = [];
        const restante = [];
        lista.forEach((it) => {
            if (it && listaClaves.some((c) => coincide(it, c))) {
                eliminados.push(it);
            } else {
                restante.push(it);
            }
        });

        if (eliminados.length === 0) return { ok: true, deleted: 0, items: restante };

        const ses = obtenerSesionActual() || {};
        const autorNombre = truncar(ses.displayName || ses.supervisor || user.displayName || 'Usuario', 120);
        const nuevaVer = remVer + 1;
        const batch = sdk.writeBatch(db);
        const info = escribirBucketEnBatch(batch, ctx, perfilId, bucketName, restante, nuevaVer, autorNombre);

        const nextVersions = { ...remoteVersions, [bucketName]: nuevaVer };
        if (info.shardCount > 1) nextVersions[`${bucketName}_shards`] = info.shardCount;
        else delete nextVersions[`${bucketName}_shards`];
        const nextCounts = { ...(perfilNorm.counts || {}), [bucketName]: info.totalCount };

        batch.update(perfilRef, {
            bucketVersions: nextVersions,
            counts: nextCounts,
            actualizadoEn: new Date().toISOString(),
            updatedBy: autorNombre,
            updatedAt: sdk.serverTimestamp()
        });

        try {
            await batch.commit();
        } catch (err) {
            fb.handleFirestoreError(err, fb.OperationType.WRITE, `ge_perfiles/${perfilId}/datos/${bucketName}`);
        }

        const etiqueta = perfilNorm.ubicacion ? `${perfilNorm.proyecto} - ${perfilNorm.ubicacion}` : perfilNorm.proyecto;
        const tipoTexto = bucketName === 'sugerencias' ? 'sugerencia' : 'solicitud';
        const detalleElim = eliminados.length === 1
            ? `Eliminó ${tipoTexto} de ${eliminados[0].colaborador || eliminados[0].nombre || 'colaborador'} en ${bucketName}`
            : `Eliminó ${eliminados.length} registro(s) de ${bucketName}`;
        registrarHistorialFirestore({
            perfilId,
            perfilNombre: etiqueta,
            modulo: bucketName === 'sugerencias' ? 'Buzón' : 'Carnets',
            tipoCambio: 'Eliminado',
            accion: `eliminar_${bucketName}`,
            detalle: detalleElim
        });

        return { ok: true, deleted: eliminados.length, items: restante, version: nuevaVer, bucketVersions: nextVersions };
    }

    async function eliminarPermisoFirestore(perfil, codigo) {
        const codLimpio = normalizarTexto(codigo).toUpperCase();
        if (!codLimpio) throw new Error('Código de permiso inválido.');

        const ctx = await asegurarContextoFirebase();
        const { db, sdk, fb, user } = ctx;
        if (!esAdminEliminacionExclusiva(user)) {
            throw new Error('Solo el administrador principal (jromero@grupomacdel.com) puede eliminar solicitudes de permiso.');
        }
        const perfilId = normalizarTexto(perfil && perfil.id);
        if (!perfilId) throw new Error('Perfil no seleccionado.');

        const perfilRef = sdk.doc(db, 'ge_perfiles', perfilId);
        const perfilSnap = await sdk.getDoc(perfilRef);
        if (!perfilSnap || !perfilSnap.exists()) throw new Error('El perfil no existe.');
        const perfilNorm = normalizarPerfilDesdeDoc(perfilId, perfilSnap.data());
        const remoteVersions = { ...(perfilNorm.bucketVersions || bucketVersionsVacias()) };
        const remVer = Number(remoteVersions.permisos || 0);
        if (remVer === 0) return { ok: true, deleted: 0, items: [] };

        const res = await leerBucketCompleto(ctx, perfilId, 'permisos', Number(remoteVersions.permisos_shards || 1));
        const lista = Array.isArray(res.items) ? res.items : [];

        let eliminado = null;
        const restante = [];
        lista.forEach((p) => {
            if (p && normalizarTexto(p.codigo).toUpperCase() === codLimpio) {
                eliminado = p;
            } else {
                restante.push(p);
            }
        });

        if (!eliminado) return { ok: true, deleted: 0, items: restante };

        const ses = obtenerSesionActual() || {};
        const autorNombre = truncar(ses.displayName || ses.supervisor || user.displayName || 'Usuario', 120);
        const nuevaVer = remVer + 1;
        const batch = sdk.writeBatch(db);
        const info = escribirBucketEnBatch(batch, ctx, perfilId, 'permisos', restante, nuevaVer, autorNombre);

        const nextVersions = { ...remoteVersions, permisos: nuevaVer };
        if (info.shardCount > 1) nextVersions.permisos_shards = info.shardCount;
        else delete nextVersions.permisos_shards;
        const nextCounts = { ...(perfilNorm.counts || {}), permisos: info.totalCount };

        batch.update(perfilRef, {
            bucketVersions: nextVersions,
            counts: nextCounts,
            actualizadoEn: new Date().toISOString(),
            updatedBy: autorNombre,
            updatedAt: sdk.serverTimestamp()
        });

        if (/^[A-Z0-9-]{5,16}$/.test(codLimpio)) {
            batch.delete(sdk.doc(db, 'ge_permisos_estado', codLimpio));
        }

        try {
            await batch.commit();
        } catch (err) {
            fb.handleFirestoreError(err, fb.OperationType.DELETE, `ge_perfiles/${perfilId}/datos/permisos`);
        }

        const etiqueta = perfilNorm.ubicacion ? `${perfilNorm.proyecto} - ${perfilNorm.ubicacion}` : perfilNorm.proyecto;
        registrarHistorialFirestore({
            perfilId,
            perfilNombre: etiqueta,
            modulo: 'Permisos',
            tipoCambio: 'Eliminado',
            accion: 'eliminar_permiso',
            detalle: `Eliminó permiso ${codLimpio} (${eliminado.colaborador || eliminado.nombre || 'colaborador'})`
        });

        return { ok: true, deleted: 1, items: restante, version: nuevaVer, bucketVersions: nextVersions };
    }

    async function actualizarEstadoPermisoFirestore(perfil, { codigo, estado, comentarioAdmin = '', motivoRechazo = '' } = {}) {
        const codLimpio = normalizarTexto(codigo).toUpperCase();
        if (!codLimpio) throw new Error('Código de permiso inválido.');
        if (!['Pendiente', 'Aprobado', 'Rechazado'].includes(estado)) {
            throw new Error('Estado de permiso inválido.');
        }

        const motivoFinal = truncar(motivoRechazo || comentarioAdmin || '', 1000);
        const ctx = await asegurarContextoFirebase();
        const { db, sdk, fb, user } = ctx;
        const perfilId = normalizarTexto(perfil && perfil.id);
        if (!perfilId) throw new Error('Perfil no seleccionado.');

        const perfilRef = sdk.doc(db, 'ge_perfiles', perfilId);
        const perfilSnap = await sdk.getDoc(perfilRef);
        if (!perfilSnap || !perfilSnap.exists()) throw new Error('El perfil no existe.');
        const perfilNorm = normalizarPerfilDesdeDoc(perfilId, perfilSnap.data());
        const remoteVersions = { ...(perfilNorm.bucketVersions || bucketVersionsVacias()) };
        const remVer = Number(remoteVersions.permisos || 0);

        let lista = [];
        if (remVer > 0) {
            const res = await leerBucketCompleto(ctx, perfilId, 'permisos', Number(remoteVersions.permisos_shards || 1));
            lista = Array.isArray(res.items) ? res.items : [];
        }

        const ses = obtenerSesionActual() || {};
        const autorEmail = truncar(ses.email || user.email || '', 120).toLowerCase();
        const autorNombre = truncar(resolverNombreAutorSesion('', ses, user, autorEmail, 'Usuario'), 100);
        const autorFoto = truncar(resolverFotoAutorSesion('', autorNombre, ses, autorEmail), 400);
        const ahoraIso = new Date().toISOString();

        let encontrado = null;
        const actualizada = lista.map((p) => {
            if (p && normalizarTexto(p.codigo).toUpperCase() === codLimpio) {
                encontrado = {
                    ...p,
                    estado,
                    motivoRechazo: estado === 'Rechazado' ? motivoFinal : '',
                    comentarioAdmin: estado === 'Rechazado' ? motivoFinal : truncar(comentarioAdmin || '', 1000),
                    modificadoPor: autorNombre,
                    modificadoPorEmail: autorEmail,
                    modificadoPorFoto: autorFoto,
                    modificadoEn: ahoraIso
                };
                return encontrado;
            }
            return p;
        });

        if (!encontrado) {
            throw new Error(`No se encontró el permiso ${codLimpio} en este perfil.`);
        }

        const nuevaVer = remVer + 1;
        const batch = sdk.writeBatch(db);
        const info = escribirBucketEnBatch(batch, ctx, perfilId, 'permisos', actualizada, nuevaVer, autorNombre);

        const nextVersions = { ...remoteVersions, permisos: nuevaVer };
        if (info.shardCount > 1) nextVersions.permisos_shards = info.shardCount;
        else delete nextVersions.permisos_shards;
        const nextCounts = { ...(perfilNorm.counts || {}), permisos: info.totalCount };

        batch.update(perfilRef, {
            bucketVersions: nextVersions,
            counts: nextCounts,
            actualizadoEn: ahoraIso,
            updatedBy: autorNombre,
            updatedAt: sdk.serverTimestamp()
        });

        // Actualizar también el documento de seguimiento por código para Gestión y Bienestar
        const evLimpia = normalizarTexto(encontrado.fotos || encontrado.evidencias || '');
        const fechaIni = truncar(encontrado.fechaPermiso || encontrado.fechaInicio || ahoraIso.slice(0, 10), 20);
        batch.set(sdk.doc(db, 'ge_permisos_estado', codLimpio), {
            codigo: codLimpio,
            perfilId,
            fechaSolicitud: truncar(encontrado.fechaSolicitud || ahoraIso, 40),
            nombre: truncar(encontrado.colaborador || encontrado.nombre || 'Colaborador', 140),
            fechaInicio: fechaIni,
            fechaFin: truncar(encontrado.fechaFin || fechaIni, 40),
            tipoPermiso: truncar(encontrado.tipoPermiso || 'dias', 20),
            cantidadDias: truncar(encontrado.cantidadDias || '', 20),
            horasPermiso: truncar(encontrado.horasPermiso || '', 60),
            telefono: truncar(encontrado.telefono || '', 30),
            motivo: truncar(encontrado.motivo || 'Permiso', 2000),
            justificacion: truncar(encontrado.justificacion || encontrado.motivo || '', 2000),
            estado,
            evidencias: evLimpia.startsWith('data:') ? '' : truncar(evLimpia, 2000),
            comentarioAdmin: estado === 'Rechazado' ? motivoFinal : truncar(comentarioAdmin || '', 1000),
            updatedAt: sdk.serverTimestamp()
        });

        try {
            await batch.commit();
        } catch (err) {
            fb.handleFirestoreError(err, fb.OperationType.WRITE, `ge_perfiles/${perfilId}/datos/permisos`);
        }

        const etiqueta = perfilNorm.ubicacion ? `${perfilNorm.proyecto} - ${perfilNorm.ubicacion}` : perfilNorm.proyecto;
        registrarHistorialFirestore({
            perfilId,
            perfilNombre: etiqueta,
            modulo: 'Permisos',
            tipoCambio: 'Editado',
            accion: 'actualizar_estado_permiso',
            detalle: `Actualizó permiso ${codLimpio} (${encontrado.nombre || ''}) a "${estado}"`
        });

        return { ok: true, items: actualizada, version: nuevaVer, bucketVersions: nextVersions };
    }

    async function actualizarTemaActivoFirestore(perfil, { tema = '', activo = false } = {}) {
        const ctx = await asegurarContextoFirebase();
        const { db, sdk, fb, user } = ctx;
        const perfilId = normalizarTexto(perfil && perfil.id);
        if (!perfilId) throw new Error('Perfil no seleccionado.');

        const ses = obtenerSesionActual() || {};
        const autorNombre = truncar(ses.displayName || ses.supervisor || user.displayName || 'Usuario', 120);
        const temaLimpio = truncar(tema, 200);
        const temaObj = { tema: activo ? temaLimpio : '', activo: Boolean(activo) };

        try {
            await sdk.updateDoc(sdk.doc(db, 'ge_perfiles', perfilId), {
                temaActivo: temaObj,
                actualizadoEn: new Date().toISOString(),
                updatedBy: autorNombre,
                updatedAt: sdk.serverTimestamp()
            });
            await sdk.updateDoc(sdk.doc(db, 'ge_bienestar_directorio', perfilId), {
                temaActivo: temaObj,
                updatedAt: sdk.serverTimestamp()
            }).catch(() => {});
        } catch (err) {
            fb.handleFirestoreError(err, fb.OperationType.UPDATE, `ge_perfiles/${perfilId}`);
        }

        const etiqueta = perfil.ubicacion ? `${perfil.proyecto} - ${perfil.ubicacion}` : (perfil.proyecto || perfilId);
        registrarHistorialFirestore({
            perfilId,
            perfilNombre: etiqueta,
            modulo: 'Exámenes',
            tipoCambio: 'Editado',
            accion: activo ? 'activar_tema' : 'desactivar_tema',
            detalle: activo ? `Activó el tema de participación "${temaLimpio}"` : 'Desactivó el tema activo de participación'
        });

        return { ok: true, temaActivo: temaObj };
    }

    // ==================== MIGRADOR SOLO-LECTURA DE MENSAJERÍA CCG ====================
    async function obtenerVistaPreviaMensajeriaCCG() {
        const eps = obtenerEndpoints();
        const fetchJsonSeguro = async (url, nombreModulo) => {
            if (!url) return { ok: false, raw: null, error: `${nombreModulo}: URL no configurada` };
            const ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
            const timer = ctrl ? setTimeout(() => { try { ctrl.abort(); } catch (e) {} }, 35000) : null;
            try {
                const resp = await fetch(url, { method: 'GET', credentials: 'omit', redirect: 'follow', cache: 'no-store', signal: ctrl ? ctrl.signal : undefined });
                if (!resp.ok) return { ok: false, raw: null, error: `${nombreModulo}: HTTP ${resp.status}` };
                const json = await resp.json().catch(() => null);
                if (!json) return { ok: false, raw: null, error: `${nombreModulo}: respuesta vacía o inválida` };
                if (json.error) return { ok: false, raw: json, error: `${nombreModulo}: ${json.mensaje || json.error}` };
                return { ok: true, raw: json, error: '' };
            } catch (e) {
                return { ok: false, raw: null, error: `${nombreModulo}: ${(e && e.message) || 'tiempo de espera agotado'}` };
            } finally {
                if (timer) clearTimeout(timer);
            }
        };

        const sep = (u) => u.includes('?') ? '&' : '?';
        const ts = Date.now();
        const [resSug, resCar, resPer, resExa, resEnc] = await Promise.all([
            fetchJsonSeguro(eps.BUZON_SUGERENCIAS ? `${eps.BUZON_SUGERENCIAS}${sep(eps.BUZON_SUGERENCIAS)}accion=listar_buzon&t=${ts}` : '', 'Buzón de Sugerencias'),
            fetchJsonSeguro(eps.SOLICITUD_CARNETS ? `${eps.SOLICITUD_CARNETS}${sep(eps.SOLICITUD_CARNETS)}accion=listar_carnets&t=${ts}` : '', 'Solicitud de Carnets'),
            fetchJsonSeguro(eps.GESTION_PERMISOS ? `${eps.GESTION_PERMISOS}${sep(eps.GESTION_PERMISOS)}accion=listar_permisos&t=${ts}` : '', 'Gestión de Permisos'),
            fetchJsonSeguro(eps.EXAMENES_ADMIN ? `${eps.EXAMENES_ADMIN}${sep(eps.EXAMENES_ADMIN)}modulo=historial&t=${ts}` : '', 'Registro de Participación'),
            fetchJsonSeguro(eps.ENCUESTAS_ADMIN ? `${eps.ENCUESTAS_ADMIN}${sep(eps.ENCUESTAS_ADMIN)}accion=listar_encuestas&t=${ts}` : '', 'Registro de Encuestas')
        ]);

        const extraerArr = (raw, keys) => {
            if (Array.isArray(raw)) return raw;
            if (raw && typeof raw === 'object') {
                for (const k of keys) {
                    if (Array.isArray(raw[k])) return raw[k];
                }
            }
            return [];
        };

        const datos = {
            sugerencias: extraerArr(resSug.raw, ['sugerencias', 'datos', 'items']).map((x) => normalizarItemMensajeria('sugerencias', x)),
            carnets: extraerArr(resCar.raw, ['solicitudes', 'carnets', 'datos', 'items']).map((x) => normalizarItemMensajeria('carnets', x)),
            permisos: extraerArr(resPer.raw, ['solicitudes', 'permisos', 'datos', 'items']).map((x) => normalizarItemMensajeria('permisos', x)),
            examenes: extraerArr(resExa.raw, ['examenes', 'registros', 'datos', 'items']).map((x) => normalizarItemMensajeria('examenes', x)),
            encuestas: extraerArr(resEnc.raw, ['encuestas', 'datos', 'items']).map((x) => normalizarItemMensajeria('encuestas', x))
        };

        const errores = [resSug, resCar, resPer, resExa, resEnc]
            .filter((r) => !r.ok && r.error)
            .map((r) => r.error);

        const conteos = {};
        let total = 0;
        MENSAJERIA_BUCKETS.forEach((b) => {
            conteos[b] = datos[b].length;
            total += datos[b].length;
        });

        return { datos, conteos, total, errores };
    }

    async function migrarMensajeriaCCG({ perfilDestinoId, datosMensajeria, modoEscritura = 'combinar' } = {}) {
        const ctx = await asegurarContextoFirebase();
        const { db, sdk, fb, user } = ctx;
        const pId = normalizarTexto(perfilDestinoId);
        if (!pId) throw new Error('Selecciona el perfil destino.');

        const perfilRef = sdk.doc(db, 'ge_perfiles', pId);
        const snap = await sdk.getDoc(perfilRef);
        if (!snap || !snap.exists()) throw new Error('El perfil destino no existe en Firebase.');
        const perfilObj = normalizarPerfilDesdeDoc(pId, snap.data());

        const fuente = datosMensajeria || (await obtenerVistaPreviaMensajeriaCCG()).datos;
        const remoteVersions = { ...(perfilObj.bucketVersions || bucketVersionsVacias()) };
        const nextVersions = { ...remoteVersions };
        const nextCounts = { ...(perfilObj.counts || {}) };

        const existentes = {};
        if (modoEscritura === 'combinar') {
            await Promise.all(MENSAJERIA_BUCKETS.map(async (b) => {
                const ver = Number(remoteVersions[b] || 0);
                if (ver > 0) {
                    const res = await leerBucketCompleto(ctx, pId, b, Number(remoteVersions[`${b}_shards`] || 1));
                    existentes[b] = res.items || [];
                } else {
                    existentes[b] = [];
                }
            }));
        }

        const ses = obtenerSesionActual() || {};
        const autorNombre = truncar(ses.displayName || ses.supervisor || user.displayName || 'Administrador', 120);
        const ahoraIso = new Date().toISOString();
        const batch = sdk.writeBatch(db);
        let totalCopiados = 0;
        let permisosFinales = [];

        MENSAJERIA_BUCKETS.forEach((b) => {
            const entrantes = Array.isArray(fuente[b]) ? fuente[b] : [];
            let finales = entrantes;
            if (modoEscritura === 'combinar') {
                const mapa = new Map();
                const sinClave = [];
                (existentes[b] || []).forEach((it) => {
                    const k = claveUnicaMensajeria(b, it);
                    if (k) mapa.set(k, it);
                    else sinClave.push(it);
                });
                entrantes.forEach((it) => {
                    const k = claveUnicaMensajeria(b, it);
                    if (k) {
                        if (!mapa.has(k)) mapa.set(k, it);
                    } else {
                        sinClave.push(it);
                    }
                });
                finales = [...Array.from(mapa.values()), ...sinClave];
            }

            if (b === 'permisos') permisosFinales = finales;

            if (finales.length > 0 || Number(remoteVersions[b] || 0) > 0) {
                const nuevaVer = Number(remoteVersions[b] || 0) + 1;
                const info = escribirBucketEnBatch(batch, ctx, pId, b, finales, nuevaVer, autorNombre);
                nextVersions[b] = nuevaVer;
                if (info.shardCount > 1) nextVersions[`${b}_shards`] = info.shardCount;
                else delete nextVersions[`${b}_shards`];
                nextCounts[b] = info.totalCount;
                totalCopiados += entrantes.length;
            }
        });

        batch.update(perfilRef, {
            bucketVersions: nextVersions,
            counts: nextCounts,
            actualizadoEn: ahoraIso,
            updatedBy: autorNombre,
            updatedAt: sdk.serverTimestamp()
        });

        try {
            await batch.commit();
        } catch (err) {
            fb.handleFirestoreError(err, fb.OperationType.WRITE, `ge_perfiles/${pId}`);
        }

        // Crear documentos de seguimiento por código para permisos migrados (en lotes de 200)
        const permisosConCodigo = permisosFinales.filter((p) => p && /^[A-Z0-9-]{5,16}$/.test(normalizarTexto(p.codigo).toUpperCase()));
        for (let i = 0; i < permisosConCodigo.length; i += 200) {
            const chunk = permisosConCodigo.slice(i, i + 200);
            const bChunk = sdk.writeBatch(db);
            chunk.forEach((p) => {
                const cod = normalizarTexto(p.codigo).toUpperCase();
                const ev = normalizarTexto(p.fotos || p.evidencias || '');
                const evLimpia = /data:image\//i.test(ev) ? '' : truncar(ev, 2000);
                const fSolRaw = truncar(p.fechaSolicitud || ahoraIso, 40);
                const fSol = fSolRaw.length >= 4 ? fSolRaw : ahoraIso;
                const nomRaw = truncar(p.colaborador || p.nombre || 'Colaborador', 140);
                const nom = nomRaw.length >= 2 ? nomRaw : 'Colaborador';
                const fIniRaw = truncar(p.fechaPermiso || p.fechaInicio || ahoraIso.slice(0, 10), 20);
                const fIni = fIniRaw.length >= 4 ? fIniRaw : ahoraIso.slice(0, 10);
                const fFinRaw = truncar(p.fechaFin || fIni, 40);
                const fFin = fFinRaw.length >= 4 ? fFinRaw : fIni;
                const motRaw = truncar(p.motivo || 'Permiso', 2000);
                const mot = motRaw.length >= 1 ? motRaw : 'Permiso';
                bChunk.set(sdk.doc(db, 'ge_permisos_estado', cod), {
                    codigo: cod,
                    perfilId: pId,
                    fechaSolicitud: fSol,
                    nombre: nom,
                    fechaInicio: fIni,
                    fechaFin: fFin,
                    tipoPermiso: truncar(p.tipoPermiso || 'dias', 20),
                    cantidadDias: truncar(p.cantidadDias || '', 20),
                    horasPermiso: truncar(p.horasPermiso || '', 60),
                    telefono: truncar(p.telefono || '', 30),
                    motivo: mot,
                    justificacion: truncar(p.justificacion || mot, 2000),
                    estado: ['Pendiente', 'Aprobado', 'Rechazado'].includes(p.estado) ? p.estado : 'Pendiente',
                    evidencias: evLimpia,
                    comentarioAdmin: truncar(p.motivoRechazo || p.comentarioAdmin || '', 1000),
                    updatedAt: sdk.serverTimestamp()
                });
            });
            await bChunk.commit().catch(() => {});
        }

        const etiqueta = perfilObj.ubicacion ? `${perfilObj.proyecto} - ${perfilObj.ubicacion}` : perfilObj.proyecto;
        registrarHistorialFirestore({
            perfilId: pId,
            perfilNombre: etiqueta,
            modulo: 'Migración CCG',
            tipoCambio: 'Agregado',
            accion: 'migrar_mensajeria_ccg',
            detalle: `Copió ${totalCopiados} registro(s) de Mensajería CCG hacia "${etiqueta}"`
        });

        return { ok: true, totalCopiados, counts: nextCounts, bucketVersions: nextVersions };
    }

    // ==================== MIGRADOR SOLO-LECTURA DESDE CCG LEGACY ====================
    // IMPORTANTE: Jamás modifica ni escribe en el script ni en el Google Sheets del CCG.
    // Únicamente realiza una petición GET de lectura y copia el contenido en Firestore.
    async function obtenerVistaPreviaCCG() {
        const urlCCG = obtenerEndpoints().EMPLEADOS_OBTENER || '';
        if (!urlCCG) {
            throw new Error('No se encontró la URL de lectura de Gestión de Empleados CCG.');
        }

        const ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
        const timer = ctrl ? setTimeout(() => { try { ctrl.abort(); } catch (e) {} }, 35000) : null;
        let resp;
        try {
            resp = await fetch(`${urlCCG}?t=${Date.now()}`, {
                method: 'GET',
                credentials: 'omit',
                redirect: 'follow',
                cache: 'no-store',
                signal: ctrl ? ctrl.signal : undefined
            });
        } finally {
            if (timer) clearTimeout(timer);
        }

        if (!resp.ok) {
            throw new Error(`No se pudo leer la base del CCG (HTTP ${resp.status}).`);
        }
        const raw = await resp.json();
        if (!raw || raw.error) {
            throw new Error((raw && (raw.mensaje || raw.error)) || 'Respuesta inválida desde la hoja de CCG.');
        }

        const datos = {
            activos: limpiarListaParaBucket(raw.activos || []),
            ingresos: limpiarListaParaBucket(raw.ingresos || []),
            egresos: limpiarListaParaBucket(raw.egresos || []),
            ausencias: limpiarListaParaBucket(raw.ausencias || []),
            disciplina: limpiarListaParaBucket(raw.disciplina || []),
            evaluaciones: limpiarListaParaBucket(raw.evaluaciones || []),
            incidentes: limpiarListaParaBucket(raw.incidentes || []),
            asistencia: limpiarListaParaBucket(raw.asistencia || [])
        };

        const conteos = {};
        let total = 0;
        BUCKETS.forEach((b) => {
            conteos[b] = datos[b].length;
            total += datos[b].length;
        });

        return { datos, conteos, total };
    }

    function claveNaturalItem(bucket, item) {
        if (!item || typeof item !== 'object') return '';
        switch (bucket) {
            case 'activos':
                return normalizarSinAcentos(item.identidad || item.nombre);
            case 'ingresos':
                return normalizarSinAcentos(`${item.identidad || item.nombre}||${item.fechaInicio || ''}`);
            case 'egresos':
                return normalizarSinAcentos(`${item.identidad || item.nombre}||${item.fechaEgreso || ''}`);
            case 'ausencias':
                return normalizarSinAcentos(`${item.identidad || item.nombre}||${item.fecha || ''}||${item.motivo || ''}`);
            case 'disciplina':
                return normalizarSinAcentos(`${item.identidad || item.nombre}||${item.fechaFalta || ''}||${item.fechaLlamadoAtencion || ''}`);
            case 'evaluaciones':
                return normalizarSinAcentos(`${item.identidad || item.nombre}||${item.fechaEvaluacion || ''}`);
            case 'incidentes':
                return normalizarSinAcentos(`${item.identidad || item.nombre}||${item.fechaIncidente || ''}`);
            case 'asistencia':
                return normalizarTexto(item.fecha || '');
            default:
                return '';
        }
    }

    function combinarSinDuplicados(bucket, actuales, entrantes) {
        const mapa = new Map();
        const sinClave = [];
        (actuales || []).forEach((it) => {
            const k = claveNaturalItem(bucket, it);
            if (k) mapa.set(k, it);
            else sinClave.push(it);
        });
        (entrantes || []).forEach((it) => {
            const k = claveNaturalItem(bucket, it);
            if (k) {
                if (!mapa.has(k)) mapa.set(k, it);
            } else {
                sinClave.push(it);
            }
        });
        return [...Array.from(mapa.values()), ...sinClave];
    }

    async function migrarDatosCCG({
        datosCCG,
        modoPerfil = 'nuevo',
        perfilDestinoId = '',
        nuevoProyecto = 'CCG',
        nuevaUbicacion = '',
        metaEmpleadosDiarios = 15,
        fechaInicioIncidentes = '',
        usuariosPermitidos = [],
        modoEscritura = 'combinar'
    } = {}) {
        const ctx = await asegurarContextoFirebase();
        const { db, sdk, fb, user } = ctx;

        const fuente = datosCCG || (await obtenerVistaPreviaCCG()).datos;
        let perfilObjetivo = null;

        if (modoPerfil === 'nuevo') {
            perfilObjetivo = await crearPerfilFirestore({
                proyecto: nuevoProyecto || 'CCG',
                ubicacion: nuevaUbicacion || '',
                metaEmpleadosDiarios: metaEmpleadosDiarios || 15,
                fechaInicioIncidentes: fechaInicioIncidentes || obtenerHoyStrLocal(),
                usuariosPermitidos: usuariosPermitidos || [],
                esComodines: false
            });
        } else {
            const pId = normalizarTexto(perfilDestinoId);
            if (!pId) throw new Error('Selecciona el perfil destino para copiar los datos del CCG.');
            const snap = await sdk.getDoc(sdk.doc(db, 'ge_perfiles', pId));
            if (!snap.exists()) throw new Error('El perfil destino seleccionado no existe en Firebase.');
            perfilObjetivo = normalizarPerfilDesdeDoc(pId, snap.data());
        }

        const perfilId = perfilObjetivo.id;
        const remoteVersions = { ...(perfilObjetivo.bucketVersions || bucketVersionsVacias()) };
        const nextVersions = { ...remoteVersions };
        const nextCounts = { ...(perfilObjetivo.counts || {}) };

        // Si es modo 'combinar' sobre perfil existente, leer buckets que ya tengan versión > 0
        const existentesPorBucket = {};
        if (modoPerfil === 'existente' && modoEscritura === 'combinar') {
            await Promise.all(BUCKETS.map(async (b) => {
                const ver = Number(remoteVersions[b] || 0);
                if (ver > 0) {
                    const res = await leerBucketCompleto(ctx, perfilId, b, Number(remoteVersions[`${b}_shards`] || 1));
                    existentesPorBucket[b] = res.items;
                } else {
                    existentesPorBucket[b] = [];
                }
            }));
        }

        const ses = obtenerSesionActual() || {};
        const autorNombre = truncar(ses.displayName || ses.supervisor || user.displayName || user.email || 'Administrador', 120);
        const ahoraIso = new Date().toISOString();

        const batch = sdk.writeBatch(db);
        let totalCopiados = 0;

        BUCKETS.forEach((b) => {
            const entrantes = Array.isArray(fuente[b]) ? fuente[b] : [];
            const finales = (modoPerfil === 'existente' && modoEscritura === 'combinar')
                ? combinarSinDuplicados(b, existentesPorBucket[b] || [], entrantes)
                : entrantes;

            if (finales.length > 0 || Number(remoteVersions[b] || 0) > 0) {
                const nuevaVer = Number(remoteVersions[b] || 0) + 1;
                const info = escribirBucketEnBatch(batch, ctx, perfilId, b, finales, nuevaVer, autorNombre);
                nextVersions[b] = nuevaVer;
                if (info.shardCount > 1) nextVersions[`${b}_shards`] = info.shardCount;
                else delete nextVersions[`${b}_shards`];
                nextCounts[b] = info.totalCount;
                totalCopiados += entrantes.length;
            }
        });

        const dirVer = Math.max(1, Number(nextVersions.activos || 1));
        if (Array.isArray(fuente.activos) && fuente.activos.length > 0) {
            escribirDirectorioBienestarEnBatch(batch, ctx, perfilObjetivo, (modoPerfil === 'existente' && modoEscritura === 'combinar')
                ? combinarSinDuplicados('activos', existentesPorBucket.activos || [], fuente.activos)
                : fuente.activos, dirVer);
        }

        batch.update(sdk.doc(db, 'ge_perfiles', perfilId), {
            bucketVersions: nextVersions,
            counts: nextCounts,
            directorioVersion: dirVer,
            actualizadoEn: ahoraIso,
            updatedBy: autorNombre,
            updatedAt: sdk.serverTimestamp()
        });

        try {
            await batch.commit();
        } catch (err) {
            fb.handleFirestoreError(err, fb.OperationType.WRITE, `ge_perfiles/${perfilId}`);
        }

        const etiqueta = perfilObjetivo.ubicacion ? `${perfilObjetivo.proyecto} - ${perfilObjetivo.ubicacion}` : perfilObjetivo.proyecto;
        registrarHistorialFirestore({
            perfilId,
            perfilNombre: etiqueta,
            modulo: 'Migración CCG',
            tipoCambio: 'Agregado',
            accion: 'migrar_ccg',
            detalle: `Copió ${totalCopiados} registro(s) desde Gestión de Empleados CCG hacia "${etiqueta}" (modo: ${modoEscritura})`
        });

        return {
            ok: true,
            perfil: { ...perfilObjetivo, bucketVersions: nextVersions, counts: nextCounts },
            totalCopiados,
            counts: nextCounts
        };
    }

    global.PB_GE_FB = {
        BUCKETS,
        MENSAJERIA_BUCKETS,
        ALL_BUCKETS,
        listarPerfilesFirestore,
        crearPerfilFirestore,
        editarPerfilFirestore,
        eliminarPerfilFirestore,
        descargarDatosPerfilSmart,
        procesarOperacionPrincipalFirestore,
        obtenerActivosComodinesFirestore,
        obtenerMensajeriaBucketSmart,
        sincronizarMensajeriaDeltaSmart,
        marcarVistasMensajeriaFirestore,
        eliminarMensajeriaItemsFirestore,
        eliminarPermisoFirestore,
        actualizarEstadoPermisoFirestore,
        actualizarTemaActivoFirestore,
        registrarHistorialFirestore,
        obtenerHistorialFirestore,
        borrarHistorialFirestore,
        obtenerVistaPreviaCCG,
        migrarDatosCCG,
        obtenerVistaPreviaMensajeriaCCG,
        migrarMensajeriaCCG,
        obtenerEstadoContrasenasBienestarFirestore,
        reiniciarContrasenaBienestarFirestore
    };
})(window);
