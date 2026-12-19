// ==================== MOTOR DE SINCRONIZACIÓN CON EL SERVIDOR (POR PERFIL) ====================
const PB_SYNC = {
    _sincronizando: false,

    _obtenerPerfilOError() {
        const perfil = (window.PB_PERFILES && typeof window.PB_PERFILES.obtenerActivo === 'function')
            ? window.PB_PERFILES.obtenerActivo()
            : null;
        if (!perfil || !perfil.id) {
            throw new Error('Selecciona un perfil de Proyecto / Ubicación primero.');
        }
        return perfil;
    },

    _obtenerUrlServidor() {
        if (window.PB_PERFILES && typeof window.PB_PERFILES.obtenerScriptUrl === 'function') {
            return window.PB_PERFILES.obtenerScriptUrl();
        }
        if (typeof obtenerUrlServidorGlobal === 'function') {
            return obtenerUrlServidorGlobal();
        }
        return (window.PIBRISA_ENDPOINTS && window.PIBRISA_ENDPOINTS.EMPLEADOS_GLOBAL) || '';
    },

    _obtenerAutor() {
        if (typeof obtenerUsuarioActualSup === 'function') return obtenerUsuarioActualSup();
        if (window.PB_PERFILES && typeof window.PB_PERFILES.obtenerUsuarioActual === 'function') {
            return window.PB_PERFILES.obtenerUsuarioActual();
        }
        return { nombre: 'Usuario', foto: '' };
    },

    _generarEnvioId(prefijo) {
        if (typeof generarEnvioId === 'function') return generarEnvioId(prefijo);
        return 'env_' + (prefijo || 'op') + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
    },

    async _fetchSeguro(url, opciones, reintentos = 2) {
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
    },

    _obtenerGeFb() {
        try {
            if (window.PB_GE_FB) return window.PB_GE_FB;
            if (window.parent && window.parent !== window && window.parent.PB_GE_FB) {
                return window.parent.PB_GE_FB;
            }
        } catch (e) {}
        return null;
    },

    _resolverDatosFoto(f) {
        let identidad = String((f && f.identidad) || '').trim();
        let nombre = String((f && f.nombre) || '').trim();
        if ((!identidad || !nombre) && f && f.colaborador) {
            try {
                const colObj = typeof f.colaborador === 'string' ? JSON.parse(f.colaborador) : f.colaborador;
                if (colObj && typeof colObj === 'object') {
                    if (!identidad) identidad = String(colObj.identidad || '').trim();
                    if (!nombre) nombre = String(colObj.nombre || '').trim();
                }
            } catch (e) {
                if (!identidad && typeof f.colaborador === 'string') {
                    identidad = f.colaborador.trim();
                }
            }
        }
        return {
            identidad,
            nombre: nombre || identidad || 'colaborador',
            archivoBase64: (f && f.archivoBase64) || '',
            nombreArchivo: (f && f.nombreArchivo) || `${identidad || 'foto'}.jpg`,
            tipoMime: (f && f.tipoMime) || 'image/jpeg'
        };
    },

    async _subirFotosADrive(fotos, envioBase, autorPayload) {
        const mapaUrls = new Map();
        if (!Array.isArray(fotos) || fotos.length === 0) return mapaUrls;

        const perfilActivo = this._obtenerPerfilOError();
        // Si el perfil actual aún no tiene hoja acompañante en Sheets, usar el spreadsheetId de cualquier perfil activo solo como puente para subir a Drive
        let perfilDrive = perfilActivo;
        if (!perfilActivo.spreadsheetId && window.PB_PERFILES && typeof window.PB_PERFILES.listarTodos === 'function') {
            const conSheet = window.PB_PERFILES.listarTodos().find(p => p && p.spreadsheetId);
            if (conSheet) {
                perfilDrive = { ...perfilActivo, id: conSheet.id, spreadsheetId: conSheet.spreadsheetId };
            }
        }

        for (let idx = 0; idx < fotos.length; idx++) {
            const info = this._resolverDatosFoto(fotos[idx]);
            if (!info.archivoBase64) continue;
            const resp = await this._enviarPostServidor({
                accion: 'subir_foto',
                envioId: `${envioBase}_foto_${idx}`,
                identidad: info.identidad,
                nombre: info.nombre,
                archivoBase64: info.archivoBase64,
                nombreArchivo: info.nombreArchivo,
                tipoMime: info.tipoMime,
                ...autorPayload
            }, perfilDrive);
            const urlSubida = (resp && (resp.fotoUrl || resp.url)) ? String(resp.fotoUrl || resp.url).trim() : '';
            if (urlSubida && info.identidad) {
                mapaUrls.set(info.identidad, urlSubida);
            }
        }
        return mapaUrls;
    },

    async descargarDesdeServidor(mostrarOverlay = true) {
        if (!navigator.onLine) {
            if (mostrarOverlay && window.Swal) {
                Swal.fire({
                    icon: 'warning',
                    title: 'Sin conexión a internet',
                    text: 'Trabajarás con los últimos datos guardados localmente. Cuando recuperes conexión podrás sincronizar.'
                });
            }
            return { ok: false, motivo: 'offline' };
        }

        const perfil = (window.PB_PERFILES && window.PB_PERFILES.obtenerActivo()) || null;
        if (!perfil || !perfil.id) {
            return { ok: false, motivo: 'sin_perfil' };
        }

        const pendientesCount = await PB_DB.contarPendientes();
        if (pendientesCount > 0 && mostrarOverlay && window.Swal) {
            const confirmacion = await Swal.fire({
                icon: 'question',
                title: 'Tienes cambios pendientes por enviar',
                html: `Hay <b>${pendientesCount}</b> operación(es) locales sin enviar al servidor.<br>¿Deseas enviarlas primero antes de actualizar?`,
                showCancelButton: true,
                showDenyButton: true,
                confirmButtonText: '<i class="fas fa-cloud-upload-alt"></i> Enviar y actualizar',
                denyButtonText: 'Solo actualizar desde el servidor',
                cancelButtonText: 'Cancelar'
            });
            if (confirmacion.isConfirmed) {
                return await this.sincronizarTodo();
            }
            if (!confirmacion.isDenied) {
                return { ok: false, motivo: 'cancelado' };
            }
        }

        if (mostrarOverlay) {
            this._mostrarOverlayCarga();
        }

        try {
            const geFb = this._obtenerGeFb();
            if (!geFb || typeof geFb.descargarDatosPerfilSmart !== 'function') {
                throw new Error('El motor de Firebase para Gestión de Empleados no está disponible.');
            }

            // Leer caché local + versiones para descarga delta ultra-eficiente (solo buckets modificados)
            const [cacheMetaReg, cacheBaseReg] = await Promise.all([
                PB_DB.obtenerCache('principal_meta'),
                PB_DB.obtenerCache('principal_servidor')
            ]);

            const resFb = await geFb.descargarDatosPerfilSmart(perfil, {
                forzarTodos: false,
                cacheMetaLocal: cacheMetaReg && cacheMetaReg.datos ? cacheMetaReg.datos : null,
                cacheDatosLocal: cacheBaseReg && cacheBaseReg.datos ? cacheBaseReg.datos : null
            });

            const normalizarLista = (arr) => (Array.isArray(arr) ? arr : []).map(item =>
                typeof corregirFecha === 'function' ? corregirFecha({ ...item }) : { ...item }
            );

            const d = (resFb && resFb.datos) || {};
            const datosLimpios = {
                activos: normalizarLista(d.activos),
                ingresos: normalizarLista(d.ingresos),
                egresos: normalizarLista(d.egresos),
                ausencias: normalizarLista(d.ausencias),
                disciplina: normalizarLista(d.disciplina),
                evaluaciones: normalizarLista(d.evaluaciones),
                incidentes: normalizarLista(d.incidentes),
                asistencia: normalizarLista(d.asistencia)
            };

            if (typeof PB_DB.guardarServidorBase === 'function') {
                await PB_DB.guardarServidorBase(datosLimpios);
            } else {
                await PB_DB.guardarCache('principal', datosLimpios);
            }

            if (resFb && resFb.bucketVersions) {
                await PB_DB.guardarCache('principal_meta', {
                    perfilId: perfil.id,
                    bucketVersions: resFb.bucketVersions
                });
            }

            // Re-aplicar pendientes locales sobre la copia fresca si existen
            const pendientesRestantes = await PB_DB.obtenerPendientes();
            if (pendientesRestantes.length > 0 && typeof PB_DB.aplicarOperacionEnCache === 'function') {
                const copia = JSON.parse(JSON.stringify(datosLimpios));
                pendientesRestantes.forEach(item => {
                    if (item.destino === 'principal') PB_DB.aplicarOperacionEnCache(copia, item);
                });
                await PB_DB.guardarCache('principal', copia);
            }

            // Mensajería (Buzón, Carnets, Permisos, Exámenes, Encuestas) -> Firebase Firestore con descarga delta + compactación de Bienestar
            if (typeof geFb.sincronizarMensajeriaDeltaSmart === 'function') {
                try {
                    const [cSug, cCar, cPer, cExa, cEnc] = await Promise.all([
                        PB_DB.obtenerCache('sugerencias'),
                        PB_DB.obtenerCache('carnets'),
                        PB_DB.obtenerCache('permisos'),
                        PB_DB.obtenerCache('examenes'),
                        PB_DB.obtenerCache('encuestas')
                    ]);
                    const localMsgCache = {
                        sugerencias: cSug && Array.isArray(cSug.datos) ? cSug.datos : null,
                        carnets: cCar && Array.isArray(cCar.datos) ? cCar.datos : null,
                        permisos: cPer && Array.isArray(cPer.datos) ? cPer.datos : null,
                        examenes: cExa && Array.isArray(cExa.datos) ? cExa.datos : null,
                        encuestas: cEnc && Array.isArray(cEnc.datos) ? cEnc.datos : null
                    };
                    const localVersPrev = (cacheMetaReg && cacheMetaReg.datos && cacheMetaReg.datos.perfilId === perfil.id && cacheMetaReg.datos.bucketVersions)
                        ? cacheMetaReg.datos.bucketVersions
                        : {};

                    const resMsg = await geFb.sincronizarMensajeriaDeltaSmart(perfil, {
                        forzarTodos: false,
                        localVersions: localVersPrev,
                        cacheLocal: localMsgCache,
                        activosLocal: datosLimpios.activos
                    });
                    if (resMsg && resMsg.ok && resMsg.datos) {
                        if (Array.isArray(resMsg.datos.sugerencias)) await PB_DB.guardarCache('sugerencias', resMsg.datos.sugerencias);
                        if (Array.isArray(resMsg.datos.carnets)) await PB_DB.guardarCache('carnets', resMsg.datos.carnets);
                        if (Array.isArray(resMsg.datos.permisos)) await PB_DB.guardarCache('permisos', resMsg.datos.permisos);
                        if (Array.isArray(resMsg.datos.examenes)) await PB_DB.guardarCache('examenes', resMsg.datos.examenes);
                        if (Array.isArray(resMsg.datos.encuestas)) await PB_DB.guardarCache('encuestas', resMsg.datos.encuestas);
                        if (resMsg.bucketVersions) {
                            await PB_DB.guardarCache('principal_meta', {
                                perfilId: perfil.id,
                                bucketVersions: { ...(resFb && resFb.bucketVersions ? resFb.bucketVersions : {}), ...resMsg.bucketVersions }
                            });
                        }
                    }
                } catch (eMsg) {
                    console.warn('Error sincronizando Mensajería en Firestore:', eMsg && eMsg.message ? eMsg.message : eMsg);
                }
            }

            PB_DB.notificarCambio('datos_actualizados', { perfilId: perfil.id });

            if (mostrarOverlay) {
                this._ocultarOverlayCarga();
            }
            return { ok: true, datos: datosLimpios };
        } catch (error) {
            if (mostrarOverlay) {
                this._ocultarOverlayCarga();
            }
            if (mostrarOverlay && window.Swal) {
                Swal.fire({
                    icon: 'error',
                    title: 'No se pudo actualizar',
                    text: /failed to fetch|load failed|abort|network/i.test(String(error && error.message || ''))
                        ? 'La conexión con el servidor tardó demasiado o se interrumpió. Intenta nuevamente con el botón Actualizar.'
                        : (error.message || 'Ocurrió un error al comunicarse con el servidor.')
                });
            }
            return { ok: false, error: error.message };
        }
    },

    async _enviarPostServidor(paramsObj, perfilOverride = null) {
        const url = this._obtenerUrlServidor();
        const perfil = perfilOverride || this._obtenerPerfilOError();
        const autor = this._obtenerAutor();

        const body = new URLSearchParams();
        body.append('perfilId', perfil.id);
        if (perfil.spreadsheetId) body.append('spreadsheetId', perfil.spreadsheetId);
        if (!paramsObj.autorNombre && autor.nombre) body.append('autorNombre', autor.nombre);
        if (!paramsObj.autorFoto && autor.foto) body.append('autorFoto', autor.foto);

        Object.entries(paramsObj || {}).forEach(([k, v]) => {
            if (v === undefined || v === null) return;
            body.append(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
        });

        const res = await this._fetchSeguro(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
            body: body.toString()
        }, 1);
        if (!res.ok) {
            throw new Error(`Error del servidor (HTTP ${res.status})`);
        }
        const texto = await res.text();
        try {
            const parsed = JSON.parse(texto);
            if (parsed && (parsed.success === false || parsed.error === true || typeof parsed.error === 'string')) {
                throw new Error(parsed.error && typeof parsed.error === 'string' ? parsed.error : (parsed.mensaje || 'Error al guardar en el servidor.'));
            }
            return parsed;
        } catch (eParse) {
            if (eParse && eParse.message && !/JSON/i.test(eParse.message)) throw eParse;
            if (/error/i.test(texto) && !/éxito/i.test(texto)) {
                throw new Error(texto.slice(0, 200));
            }
            return { success: true, raw: texto };
        }
    },

    async _procesarItem(item) {
        const envioBase = item.envioId || this._generarEnvioId(item.accion || 'op');
        const autorPayload = {};
        if (item.autorNombre) autorPayload.autorNombre = item.autorNombre;
        if (item.autorFoto) autorPayload.autorFoto = item.autorFoto;

        const geFb = this._obtenerGeFb();
        if (!geFb) {
            throw new Error('El motor de Firebase para Gestión de Empleados no está disponible.');
        }
        const perfil = this._obtenerPerfilOError();

        // 1. Mensajería (Permisos / Buzón / Carnets) -> Firebase Firestore
        if (item.destino === 'permisos') {
            const p = item.payload || {};
            if (item.accion === 'eliminar_permiso') {
                await geFb.eliminarPermisoFirestore(perfil, p.codigo);
            } else {
                await geFb.actualizarEstadoPermisoFirestore(perfil, {
                    codigo: p.codigo,
                    estado: p.estado,
                    motivoRechazo: p.motivoRechazo || p.comentarioAdmin || '',
                    comentarioAdmin: p.comentarioAdmin || p.motivoRechazo || ''
                });
            }
            return;
        }

        if (item.destino === 'buzon') {
            const p = item.payload || {};
            let claves = [];
            const rawList = p.items || p.sugerencias;
            if (rawList) {
                try { claves = typeof rawList === 'string' ? JSON.parse(rawList) : rawList; } catch (e) {}
            } else {
                claves = [p];
            }
            if (item.accion === 'eliminar_sugerencias') {
                await geFb.eliminarMensajeriaItemsFirestore(perfil, 'sugerencias', claves);
            } else {
                await geFb.marcarVistasMensajeriaFirestore(perfil, 'sugerencias', claves);
            }
            return;
        }

        if (item.destino === 'carnets') {
            const p = item.payload || {};
            let claves = [];
            const rawList = p.items || p.solicitudes;
            if (rawList) {
                try { claves = typeof rawList === 'string' ? JSON.parse(rawList) : rawList; } catch (e) {}
            } else {
                claves = [p];
            }
            if (item.accion === 'eliminar_carnets') {
                await geFb.eliminarMensajeriaItemsFirestore(perfil, 'carnets', claves);
            } else {
                await geFb.marcarVistasMensajeriaFirestore(perfil, 'carnets', claves);
            }
            return;
        }

        // 2. Operaciones principales -> Firebase Firestore (solo fotos se suben primero a Google Drive vía PIBRISA-12)
        if (typeof geFb.procesarOperacionPrincipalFirestore !== 'function') {
            throw new Error('El motor de Firebase para Gestión de Empleados no está disponible.');
        }
        let mapaFotosUrls = new Map();
        if (Array.isArray(item.fotos) && item.fotos.length > 0) {
            mapaFotosUrls = await this._subirFotosADrive(item.fotos, envioBase, autorPayload);
        }

        await geFb.procesarOperacionPrincipalFirestore(perfil, item, mapaFotosUrls);
    },

    async sincronizarTodo(opciones = {}) {
        if (this._sincronizando) {
            return { ok: false, motivo: 'en_curso' };
        }
        if (!navigator.onLine) {
            if (!opciones.silencioso && window.Swal) {
                Swal.fire({
                    icon: 'warning',
                    title: 'Sin conexión a internet',
                    text: 'Tus cambios siguen guardados localmente. Conéctate a internet para sincronizar con el servidor.'
                });
            }
            return { ok: false, motivo: 'offline' };
        }

        this._sincronizando = true;
        try {
            const pendientes = await PB_DB.obtenerPendientes();

            if (pendientes.length === 0) {
                const res = await this.descargarDesdeServidor(!opciones.silencioso);
                if (res.ok && !opciones.silencioso && window.Swal) {
                    Swal.fire({
                        icon: 'success',
                        title: 'Datos actualizados',
                        text: 'La información del proyecto se sincronizó correctamente con el servidor.',
                        timer: 1800,
                        showConfirmButton: false
                    });
                }
                return res;
            }

            if (!opciones.silencioso) {
                this._mostrarOverlayCarga();
            }

            let exitos = 0;
            let errores = 0;
            let ultimoError = '';

            for (let i = 0; i < pendientes.length; i++) {
                const item = pendientes[i];
                if (!opciones.silencioso) {
                    this._mostrarOverlayCarga();
                }

                try {
                    await PB_DB.actualizarEstadoPendiente(item.id, 'enviando', '');
                    await this._procesarItem(item);
                    await PB_DB.eliminarPendiente(item.id);
                    exitos++;
                } catch (err) {
                    errores++;
                    ultimoError = (err && err.message) ? err.message : 'Error desconocido';
                    await PB_DB.actualizarEstadoPendiente(item.id, 'error', ultimoError);
                }
            }

            // Descargar estado limpio actualizado desde el servidor
            await this.descargarDesdeServidor(false);
            PB_DB.notificarCambio('pendientes_actualizados');
            if (!opciones.silencioso) {
                this._ocultarOverlayCarga();
            }

            if (!opciones.silencioso && window.Swal) {
                if (errores === 0) {
                    Swal.fire({
                        icon: 'success',
                        title: 'Sincronización completada',
                        text: `Se enviaron ${exitos} cambio(s) al servidor correctamente.`,
                        timer: 2000,
                        showConfirmButton: false
                    });
                } else {
                    Swal.fire({
                        icon: 'warning',
                        title: 'Sincronización parcial',
                        html: `Enviados: <b>${exitos}</b> · Con error: <b>${errores}</b><br><small class="text-muted">${ultimoError}</small>`
                    });
                }
            }
            return { ok: errores === 0, exitos, errores };
        } finally {
            this._ocultarOverlayCarga();
            this._sincronizando = false;
        }
    },

    _obtenerOverlayEl() {
        try {
            const local = document.getElementById('overlay');
            if (local) return local;
            if (window.parent && window.parent !== window && window.parent.document) {
                return window.parent.document.getElementById('overlay');
            }
        } catch (e) {}
        return null;
    },

    _mostrarOverlayCarga() {
        const ov = this._obtenerOverlayEl();
        if (!ov) return;
        const h4 = ov.querySelector('#loadingMessage h4');
        const p = ov.querySelector('#loadingMessage p');
        if (h4) h4.textContent = 'Por favor espera un momento...';
        if (p) p.textContent = '';
        ov.style.display = 'flex';
    },

    _ocultarOverlayCarga() {
        const ov = this._obtenerOverlayEl();
        if (ov) ov.style.display = 'none';
    },

    async descartarPendientes(ids = []) {
        if (typeof PB_DB.descartarPendientes === 'function') {
            await PB_DB.descartarPendientes(ids);
        } else {
            for (const id of ids) {
                await PB_DB.eliminarPendiente(id);
            }
        }
        PB_DB.notificarCambio('datos_actualizados');
        PB_DB.notificarCambio('pendientes_actualizados');
    },

    async abrirModalColaPendientes(onUpdateCallback) {
        const pendientes = await PB_DB.obtenerPendientes();
        if (pendientes.length === 0) {
            if (window.Swal) {
                Swal.fire({
                    icon: 'success',
                    title: 'Sin cambios pendientes',
                    text: 'Todos tus datos están sincronizados con el servidor.',
                    confirmButtonText: 'Entendido'
                });
            }
            return;
        }

        const esc = (s) => String(s || '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
        let listaHtml = '<div id="lista-cola-pendientes" style="max-height: 400px; overflow-y: auto; padding-right: 4px;">';
        pendientes.forEach((p, idx) => {
            const rawTs = p.timestamp || p.creadoEn || Date.now();
            const fecha = new Date(rawTs).toLocaleString('es-ES');
            const tieneError = p.estado === 'error';
            const badgeFotos = (p.fotos && p.fotos.length > 0)
                ? `<span class="badge bg-info ms-1"><i class="fas fa-camera me-1"></i>${p.fotos.length} foto(s)</span>`
                : '';
            listaHtml += `
                <div class="pending-item-card ${tieneError ? 'error' : ''}" data-id="${p.id}">
                    <div style="flex: 1; min-width: 0;">
                        <div style="font-weight: 700; color: #2c3e50; font-size: 0.92rem;">
                            #${idx + 1} - ${esc(p.titulo || p.accion)} ${badgeFotos}
                        </div>
                        ${p.detalle ? `<div style="font-size: 0.82rem; color: #555; margin-top: 2px;">${esc(p.detalle)}</div>` : ''}
                        <div style="font-size: 0.72rem; color: #888; margin-top: 3px;">
                            <i class="fas fa-clock me-1"></i>${esc(fecha)}
                        </div>
                        ${tieneError ? `<div class="text-danger small mt-1"><i class="fas fa-exclamation-circle me-1"></i>Error: ${esc(p.errorMsg)}</div>` : ''}
                    </div>
                    <button type="button" class="btn btn-outline-danger btn-sm btn-descartar-pendiente" data-id="${p.id}" title="Descartar y deshacer este cambio pendiente">
                        <i class="fas fa-trash"></i>
                    </button>
                </div>`;
        });
        listaHtml += '</div>';

        const result = await Swal.fire({
            title: `<i class="fas fa-cloud-upload-alt text-warning me-2"></i>Cambios Pendientes (${pendientes.length})`,
            html: `
                <p class="text-muted small mb-3">Los cambios se enviarán al servidor en el orden mostrado cuando presiones sincronizar.</p>
                ${listaHtml}
            `,
            width: window.innerWidth < 576 ? '95%' : '680px',
            showCancelButton: true,
            confirmButtonText: '<i class="fas fa-sync-alt me-2"></i>Sincronizar Todo Ahora',
            cancelButtonText: 'Cerrar',
            confirmButtonColor: '#2ecc71',
            didOpen: (popup) => {
                popup.querySelectorAll('.btn-descartar-pendiente').forEach(btn => {
                    btn.addEventListener('click', async () => {
                        const id = parseInt(btn.getAttribute('data-id'), 10);
                        if (!id) return;
                        const conf = await Swal.fire({
                            title: '¿Descartar este cambio?',
                            text: 'Se eliminará de la cola y se deshará automáticamente en la vista local.',
                            icon: 'warning',
                            showCancelButton: true,
                            confirmButtonText: 'Sí, descartar',
                            cancelButtonText: 'Cancelar'
                        });
                        if (conf.isConfirmed) {
                            await this.descartarPendientes([id]);
                            if (typeof onUpdateCallback === 'function') onUpdateCallback();
                            const restantes = await PB_DB.contarPendientes();
                            if (restantes > 0) {
                                PB_SYNC.abrirModalColaPendientes(onUpdateCallback);
                            } else {
                                Swal.fire({
                                    icon: 'success',
                                    title: 'Cambio descartado',
                                    text: 'La información local volvió al estado del servidor.',
                                    timer: 1600,
                                    showConfirmButton: false
                                });
                            }
                        }
                    });
                });
            }
        });

        if (result.isConfirmed) {
            await this.sincronizarTodo();
            if (typeof onUpdateCallback === 'function') onUpdateCallback();
        }
    }
};

window.PB_SYNC = PB_SYNC;
