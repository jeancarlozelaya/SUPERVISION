
function _pbObtenerUrlPerfilAccion(accion, extraParams = '') {
    const base = (window.PB_PERFILES && typeof window.PB_PERFILES.obtenerScriptUrl === 'function')
        ? window.PB_PERFILES.obtenerScriptUrl()
        : (typeof obtenerUrlServidorGlobal === 'function' ? obtenerUrlServidorGlobal() : '');
    const perfil = (window.PB_PERFILES && typeof window.PB_PERFILES.obtenerActivo === 'function')
        ? window.PB_PERFILES.obtenerActivo()
        : (typeof obtenerPerfilActivoSeguro === 'function' ? obtenerPerfilActivoSeguro() : null);
    const pid = perfil ? encodeURIComponent(perfil.id || '') : '';
    const sid = perfil && perfil.spreadsheetId ? '&spreadsheetId=' + encodeURIComponent(perfil.spreadsheetId) : '';
    return base + '?accion=' + encodeURIComponent(accion) + '&perfilId=' + pid + sid + (extraParams || '') + '&t=' + Date.now();
}

        let datos = { activos: [], egresos: [], ausencias: [], disciplina: [], evaluaciones: [], incidentes: [] };
        let colaboradoresActivos = [];
        let colaboradoresEgresos = [];
        let ausencias = [];
        let disciplina = [];
        let evaluaciones = [];
        let incidentes = [];
        let solicitudesPermisos = [];

        let listaSolicitudes = [];
        let seleccionadasKeys = new Set();

        $(document).ready(async function() {
            await cargarDatosBase();
            await cargarSolicitudes(false);

            $('#btn-refrescar-carnets').on('click', () => cargarSolicitudes(true));
            $('#btn-marcar-todas-vistas').on('click', marcarTodasComoVistas);
            $('#buscar-carnet').on('input', renderSolicitudes);
            $('#filtro-estado-carnet').on('change', renderSolicitudes);

            $('#btn-sel-nuevas').on('click', function() {
                seleccionadasKeys.clear();
                obtenerFiltradas().forEach(s => {
                    if (!s.vista) seleccionadasKeys.add(obtenerClave(s));
                });
                renderSolicitudes();
            });

            $('#btn-sel-todas').on('click', function() {
                obtenerFiltradas().forEach(s => seleccionadasKeys.add(obtenerClave(s)));
                renderSolicitudes();
            });

            $('#btn-limpiar-sel').on('click', function() {
                seleccionadasKeys.clear();
                renderSolicitudes();
            });

            $('#btn-exportar-excel').on('click', generarExcelSeleccionados);

            $(document).on('change', '.carnet-check', function() {
                const key = $(this).data('key');
                if (this.checked) seleccionadasKeys.add(key);
                else seleccionadasKeys.delete(key);
                $(this).closest('.carnet-card').toggleClass('seleccionada', this.checked);
                actualizarContadorSeleccion();
            });

            $(document).on('click', '.btn-marcar-vista', async function() {
                const key = $(this).data('key');
                await marcarUnaComoVista(key, $(this));
            });

            $(document).on('click', '.btn-eliminar-carnet', async function() {
                const key = $(this).data('key');
                await eliminarSolicitudCarnet(key, $(this));
            });

            $(document).on('click', '.carnet-avatar-click', function() {
                const identidad = $(this).attr('data-identidad') || '';
                const nombre = $(this).attr('data-nombre') || '';
                abrirHistorialColaborador(identidad, nombre);
            });

            $(document).on('click', '.img-evidencia-click', function() {
                const key = $(this).data('key');
                const idx = parseInt($(this).data('idx'), 10) || 0;
                const url = $(this).data('url');
                const titulo = $(this).data('titulo') || 'Evidencia del Carnet';

                const sol = key ? listaSolicitudes.find(s => obtenerClave(s) === key) : null;
                if (sol) {
                    const urlsFotos = extraerUrls(sol.fotos);
                    if (urlsFotos.length > 0) {
                        return abrirVisorFotos(urlsFotos, idx, `Evidencia — ${sol.colaborador || 'Carnet'}`);
                    }
                }
                verFotoEvidencia(url, titulo);
            });

            if (syncChannel) {
                syncChannel.onmessage = async () => {
                    await cargarDatosBase();
                };
            }

            window.addEventListener('message', async (event) => {
                if (event.data && event.data.tipo === 'PB_DB_EVENT') {
                    await cargarDatosBase();
                }
            });
        });

        function obtenerClave(s) {
            if (s && s.id) return String(s.id);
            return `${s.fila || 0}|${s.fechaSolicitud || ''}|${s.identidad || s.colaborador || ''}`;
        }

        function escapeHtml(s) {
            if (s === null || s === undefined) return '';
            return String(s).replace(/[&<>"']/g, m => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[m]));
        }

        function escapeHtmlBr(s) {
            return escapeHtml(s).replace(/\n/g, '<br>');
        }

        function normalizarIdStr(v) {
            return String(v || '').replace(/\D/g, '');
        }

        function normalizarNombreStr(v) {
            return String(v || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ');
        }

        function coincideId(a, b) {
            const na = normalizarIdStr(a);
            const nb = normalizarIdStr(b);
            if (na && nb) return na === nb;
            const sa = String(a || '').trim().toLowerCase();
            const sb = String(b || '').trim().toLowerCase();
            return Boolean(sa && sb && sa === sb);
        }

        function buscarColaboradorCarnet(identidad, nombre) {
            const matchEn = (lista) => {
                if (!Array.isArray(lista)) return null;
                if (identidad) {
                    const porId = lista.find(c => coincideId(c.identidad, identidad));
                    if (porId) return porId;
                }
                if (nombre) {
                    const nomNorm = normalizarNombreStr(nombre);
                    if (nomNorm) {
                        const porNom = lista.find(c => normalizarNombreStr(c.nombre) === nomNorm);
                        if (porNom) return porNom;
                    }
                }
                return null;
            };
            const act = matchEn(colaboradoresActivos);
            if (act) return { colaborador: act, esEgresado: false };
            const egr = matchEn(colaboradoresEgresos);
            if (egr) return { colaborador: egr, esEgresado: true };
            return null;
        }

        function calcularTiempoEnOrganizacion(fechaInicio) {
            if (!fechaInicio) return 'Sin fecha de ingreso';
            const fStr = String(fechaInicio).trim();
            let d = null;
            if (/^\d{4}-\d{2}-\d{2}/.test(fStr)) {
                const p = fStr.slice(0, 10).split('-').map(Number);
                d = new Date(p[0], p[1] - 1, p[2]);
            } else if (/^\d{1,2}\/\d{1,2}\/\d{4}/.test(fStr)) {
                const p = fStr.split('/').map(Number);
                d = new Date(p[2], p[1] - 1, p[0]);
            } else {
                const parsed = new Date(fStr);
                if (!isNaN(parsed.getTime())) d = new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
            }
            if (!d || isNaN(d.getTime())) return 'Sin fecha de ingreso';

            const hoy = new Date();
            const hoySinHora = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate());
            if (d > hoySinHora) return 'Próximo ingreso';

            let anios = hoySinHora.getFullYear() - d.getFullYear();
            let meses = hoySinHora.getMonth() - d.getMonth();
            let dias = hoySinHora.getDate() - d.getDate();

            if (dias < 0) {
                meses--;
                const ultimoDiaMesAnt = new Date(hoySinHora.getFullYear(), hoySinHora.getMonth(), 0).getDate();
                dias += ultimoDiaMesAnt;
            }
            if (meses < 0) {
                anios--;
                meses += 12;
            }

            const partes = [];
            if (anios > 0) partes.push(anios + (anios === 1 ? ' año' : ' años'));
            if (meses > 0) partes.push(meses + (meses === 1 ? ' mes' : ' meses'));
            if (anios === 0 && meses === 0) {
                partes.push(dias <= 0 ? 'Menos de 1 día' : (dias + (dias === 1 ? ' día' : ' días')));
            } else if (anios === 0 && dias > 0) {
                partes.push(dias + (dias === 1 ? ' día' : ' días'));
            }
            return partes.join(', ');
        }

        function _obtenerGeFb() {
            try {
                if (window.PB_GE_FB) return window.PB_GE_FB;
                if (window.parent && window.parent !== window && window.parent.PB_GE_FB) return window.parent.PB_GE_FB;
            } catch (e) {}
            return null;
        }

        function _obtenerPerfilActivoGE() {
            if (window.PB_PERFILES && typeof window.PB_PERFILES.obtenerActivo === 'function') {
                const p = window.PB_PERFILES.obtenerActivo();
                if (p) return p;
            }
            return typeof obtenerPerfilActivoSeguro === 'function' ? obtenerPerfilActivoSeguro() : null;
        }

        async function _guardarBucketVersionsLocal(perfilId, bucketVersions) {
            if (!perfilId || !bucketVersions) return;
            try {
                const metaCache = await PB_DB.obtenerCache('principal_meta');
                const meta = (metaCache && metaCache.datos) ? metaCache.datos : {};
                const prev = (meta.perfilId === perfilId && meta.bucketVersions) ? meta.bucketVersions : {};
                await PB_DB.guardarCache('principal_meta', Object.assign({}, meta, {
                    perfilId,
                    bucketVersions: Object.assign({}, prev, bucketVersions)
                }));
            } catch (e) {}
        }

        async function _cargarBucketMensajeriaGE(bucket, forzarRed, cacheLocal) {
            const geFb = _obtenerGeFb();
            const perfil = _obtenerPerfilActivoGE();
            if (!geFb || !perfil || !perfil.id) throw new Error('Firebase no disponible para este perfil.');
            const metaCache = await PB_DB.obtenerCache('principal_meta');
            const meta = (metaCache && metaCache.datos) ? metaCache.datos : {};
            const versiones = (meta.perfilId === perfil.id && meta.bucketVersions) ? meta.bucketVersions : {};
            const res = await geFb.obtenerMensajeriaBucketSmart(perfil, bucket, {
                forzarRed: Boolean(forzarRed),
                versionLocal: Number(versiones[bucket] || 0),
                cacheLocal: Array.isArray(cacheLocal) ? cacheLocal : null,
                activosLocal: Array.isArray(colaboradoresActivos) ? colaboradoresActivos : null
            });
            if (res && res.bucketVersions) {
                await _guardarBucketVersionsLocal(perfil.id, res.bucketVersions);
            }
            return res;
        }

        async function cargarPermisosCache() {
            const permCache = await PB_DB.obtenerCache('permisos');
            if (permCache && permCache.datos) {
                solicitudesPermisos = permCache.datos;
            } else if (navigator.onLine) {
                try {
                    const res = await _cargarBucketMensajeriaGE('permisos', false, null);
                    solicitudesPermisos = Array.isArray(res && res.items) ? res.items : [];
                    await PB_DB.guardarCache('permisos', solicitudesPermisos);
                } catch (e) {}
            }
        }

        async function cargarDatosBase() {
            datos = await PB_DB.obtenerDatosPrincipales();
            colaboradoresActivos = datos.activos || [];
            colaboradoresEgresos = datos.egresos || [];
            ausencias = datos.ausencias || [];
            disciplina = datos.disciplina || [];
            evaluaciones = datos.evaluaciones || [];
            incidentes = datos.incidentes || [];
            await cargarPermisosCache();
        }

        async function fetchConReintento(url, options = {}, reintentos = 2) {
            let ultimoError;
            for (let i = 0; i <= reintentos; i++) {
                try {
                    const resp = await fetch(url, {
                        credentials: 'omit',
                        redirect: 'follow',
                        cache: 'no-store',
                        ...options
                    });
                    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
                    return resp;
                } catch (err) {
                    ultimoError = err;
                    if (i < reintentos) {
                        await new Promise(r => setTimeout(r, 700 * (i + 1)));
                    }
                }
            }
            throw ultimoError;
        }

        async function aplicarPendientesLocales(lista) {
            const pendientes = (await PB_DB.obtenerPendientes()).filter(p => p.destino === 'carnets');
            if (pendientes.length === 0) return lista;

            const idsVista = new Set();
            const filasVista = new Set();
            const fechasVista = new Set();
            const idsElim = new Set();
            const filasElim = new Set();
            const fechasElim = new Set();

            pendientes.forEach(p => {
                const items = (p.payload && p.payload.items) || [];
                if (p.accion === 'eliminar_carnets') {
                    items.forEach(it => {
                        if (it.id) idsElim.add(String(it.id));
                        if (it.fila) filasElim.add(Number(it.fila));
                        if (it.fechaSolicitud) fechasElim.add(String(it.fechaSolicitud));
                    });
                } else if (p.accion === 'marcar_vista_carnets' || p.accion === 'marcar_vista') {
                    items.forEach(it => {
                        if (it.id) idsVista.add(String(it.id));
                        if (it.fila) filasVista.add(Number(it.fila));
                        if (it.fechaSolicitud) fechasVista.add(String(it.fechaSolicitud));
                    });
                }
            });

            return lista
                .filter(s => !((s.id && idsElim.has(String(s.id))) || (s.fila && filasElim.has(Number(s.fila))) || (s.fechaSolicitud && fechasElim.has(String(s.fechaSolicitud)))))
                .map(s => {
                    if ((s.id && idsVista.has(String(s.id))) || (s.fila && filasVista.has(Number(s.fila))) || (s.fechaSolicitud && fechasVista.has(String(s.fechaSolicitud)))) {
                        return { ...s, vista: true };
                    }
                    return s;
                });
        }

        async function cargarSolicitudes(forzarRed = false) {
            const container = $('#contenedor-carnets');
            const $avisoRed = $('#aviso-red-carnets');
            $avisoRed.hide().text('');

            const cached = await PB_DB.obtenerCache('carnets');

            if (cached && cached.datos && !forzarRed) {
                listaSolicitudes = await aplicarPendientesLocales(cached.datos);
                renderSolicitudes();
            } else {
                container.html('<div class="text-center p-4"><div class="spinner-border text-primary" role="status"></div><p class="mt-2">Cargando solicitudes de carnet...</p></div>');
            }

            if (navigator.onLine) {
                try {
                    const res = await _cargarBucketMensajeriaGE('carnets', forzarRed, cached && cached.datos);
                    const lista = await aplicarPendientesLocales(Array.isArray(res && res.items) ? res.items : []);
                    listaSolicitudes = lista;
                    await PB_DB.guardarCache('carnets', lista);
                    renderSolicitudes();
                    PB_DB.notificarCambio('carnets_actualizados');
                } catch (error) {
                    console.warn('No se pudieron actualizar las solicitudes de carnet desde Firebase:', error);
                    if (cached && cached.datos) {
                        $avisoRed.html('<i class="fas fa-exclamation-circle me-1"></i>No se pudo conectar con Firebase en este momento. Mostrando copia local.').show();
                        listaSolicitudes = await aplicarPendientesLocales(cached.datos);
                        renderSolicitudes();
                    } else {
                        container.html(`
                            <div class="alert alert-danger text-center">
                                <i class="fas fa-exclamation-triangle me-2"></i>
                                Error al cargar las solicitudes (${escapeHtml(error.message)}).
                                <div class="mt-2">
                                    <button class="btn btn-sm btn-outline-danger" onclick="cargarSolicitudes(true)">
                                        <i class="fas fa-redo me-1"></i>Reintentar
                                    </button>
                                </div>
                            </div>`);
                    }
                }
            } else if (!cached) {
                container.html(`
                    <div class="alert alert-warning text-center">
                        <i class="fas fa-plane me-2"></i>
                        Modo offline: aún no hay solicitudes guardadas localmente.
                    </div>`);
            }
        }

        function obtenerFiltradas() {
            const q = ($('#buscar-carnet').val() || '').trim().toLowerCase();
            const estadoFiltro = $('#filtro-estado-carnet').val() || 'todas';

            return listaSolicitudes.filter(s => {
                if (estadoFiltro === 'nuevas' && s.vista) return false;
                if (estadoFiltro === 'vistas' && !s.vista) return false;
                if (q) {
                    const nom = (s.colaborador || '').toLowerCase();
                    const id = (s.identidad || '').toLowerCase();
                    if (!nom.includes(q) && !id.includes(q)) return false;
                }
                return true;
            });
        }

        function mostrarVacio(container, mensaje = 'No hay solicitudes de carnet registradas') {
            $('#btn-marcar-todas-vistas').hide();
            container.html(`
                <div class="text-center p-5">
                    <i class="fas fa-id-badge" style="font-size: 4rem; color: #bdc3c7; display: block; margin-bottom: 15px;"></i>
                    <h5 class="text-muted">${mensaje}</h5>
                </div>`);
            actualizarContadores();
        }

        function actualizarContadorSeleccion() {
            const count = seleccionadasKeys.size;
            $('#count-seleccionadas').text(count);
            $('#btn-exportar-excel').prop('disabled', count === 0);
        }

        function actualizarContadores() {
            const noVistas = listaSolicitudes.filter(s => !s.vista).length;
            $('#count-no-vistas').text(noVistas);
            $('#count-nuevas-btn').text(noVistas);
            if (noVistas > 0) $('#btn-marcar-todas-vistas').show();
            else $('#btn-marcar-todas-vistas').hide();
            actualizarContadorSeleccion();
        }

        function extraerUrls(texto) {
            if (!texto) return [];
            const str = String(texto).trim();
            if (!str) return [];
            try {
                if (str.startsWith('[')) {
                    const arr = JSON.parse(str);
                    if (Array.isArray(arr)) return arr.filter(u => typeof u === 'string' && u.trim());
                }
            } catch (e) {}
            return str.split(/[\n,;|]+/).map(u => u.trim()).filter(u => /^https?:\/\//i.test(u));
        }

        function renderSolicitudes() {
            const container = $('#contenedor-carnets');
            actualizarContadores();

            if (!listaSolicitudes || listaSolicitudes.length === 0) {
                mostrarVacio(container);
                return;
            }

            const filtradas = obtenerFiltradas();
            if (filtradas.length === 0) {
                mostrarVacio(container, 'No hay solicitudes que coincidan con el filtro');
                return;
            }

            let html = `<div style="max-height: 580px; overflow-y: auto; padding-right: 5px;">`;

            filtradas.forEach(sol => {
                const key = obtenerClave(sol);
                const checked = seleccionadasKeys.has(key);
                const esVista = Boolean(sol.vista);
                const nombreSeguro = sol.colaborador || sol.nombre || 'Sin nombre';
                const iniciales = nombreSeguro.split(' ').map(p => p[0]).join('').substring(0, 2).toUpperCase();

                const encontrado = buscarColaboradorCarnet(sol.identidad, nombreSeguro);
                const colaborador = encontrado ? encontrado.colaborador : null;

                const fotoUrl = colaborador && colaborador.fotoUrl ? colaborador.fotoUrl : '';
                const colores = ['#16a085', '#3498db', '#2ecc71', '#e67e22', '#9b59b6', '#2c3e50'];
                const colorFondo = colores[nombreSeguro.length % colores.length];

                const identidadAttr = escapeHtml((colaborador && colaborador.identidad) || sol.identidad || '');
                const nombreAttr = escapeHtml(nombreSeguro);
                const tiempoCalculado = colaborador && colaborador.fechaInicio
                    ? calcularTiempoEnOrganizacion(colaborador.fechaInicio)
                    : 'Sin fecha de ingreso';
                const motivoTexto = (sol.motivo || '').trim() || 'Sin especificar';
                const observacionesTexto = (sol.observaciones || '').trim();
                const keyAttr = escapeHtml(key);
                const fotoHtml = fotoUrl
                    ? `<img loading="lazy" decoding="async" src="${escapeHtml(fotoUrl)}" class="carnet-avatar carnet-avatar-click" data-identidad="${identidadAttr}" data-nombre="${nombreAttr}" alt="${nombreAttr}" title="Ver historial del colaborador" onerror="this.outerHTML='<div class=\\'carnet-avatar-placeholder carnet-avatar-click\\' data-identidad=\\'${identidadAttr}\\' data-nombre=\\'${nombreAttr}\\' title=\\'Ver historial del colaborador\\' style=\\'background:${colorFondo};\\'>${escapeHtml(iniciales)}</div>'">`
                    : `<div class="carnet-avatar-placeholder carnet-avatar-click" data-identidad="${identidadAttr}" data-nombre="${nombreAttr}" title="Ver historial del colaborador" style="background: ${colorFondo};">${escapeHtml(iniciales)}</div>`;

                const fechaFormateada = formatearFecha(sol.fechaSolicitud);
                const horaFormateada = formatearHoraDesdeFecha(sol.fechaSolicitud);

                const estadoBadge = esVista
                    ? `<span class="carnet-badge-vista"><i class="fas fa-check-double me-1"></i>Vista</span>`
                    : `<span class="carnet-badge-nueva"><i class="fas fa-bell me-1"></i>Nueva</span>`;

                const puedeEditar = (typeof isAdminMode !== 'function' || isAdminMode());
                const botonMarcar = (esVista || !puedeEditar)
                    ? ''
                    : `<button type="button" class="btn btn-outline-success btn-sm btn-marcar-vista" data-key="${keyAttr}">
                           <i class="fas fa-check me-1"></i>Marcar como vista
                       </button>`;
                const botonEliminar = !puedeEditar
                    ? ''
                    : `<button type="button" class="btn btn-outline-danger btn-sm btn-eliminar-carnet" data-key="${keyAttr}" title="Eliminar solicitud">
                           <i class="fas fa-trash-alt me-1"></i>Eliminar
                       </button>`;

                const urlsFotos = extraerUrls(sol.fotos);

                const fotosHtml = urlsFotos.length > 0 ? `
                    <div class="carnet-evidencias">
                        ${urlsFotos.map((f, idx) => `
                            <img src="${escapeHtml(f)}"
                                 class="carnet-foto-evidencia img-evidencia-click"
                                 data-key="${keyAttr}"
                                 data-tipo="fotos"
                                 data-idx="${idx}"
                                 data-url="${escapeHtml(f)}"
                                 data-titulo="Evidencia del Carnet"
                                 onerror="this.style.display='none'"
                                 alt="Evidencia ${idx + 1}" loading="lazy" decoding="async">
                        `).join('')}
                    </div>` : '';

                html += `
                    <div class="carnet-card ${esVista ? '' : 'no-vista'} ${checked ? 'seleccionada' : ''}">
                        <div class="carnet-card-header">
                            <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap;">
                                <input type="checkbox" class="carnet-check" data-key="${keyAttr}" ${checked ? 'checked' : ''} title="Incluir en Excel">
                                ${estadoBadge}
                                <span style="font-size: 0.78rem; color: #6c757d;">
                                    <i class="fas fa-calendar-alt me-1"></i>${fechaFormateada}
                                </span>
                                ${horaFormateada ? `<span style="font-size: 0.78rem; color: #6c757d;"><i class="fas fa-clock me-1"></i>${horaFormateada}</span>` : ''}
                            </div>
                            <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">${botonMarcar}${botonEliminar}</div>
                        </div>
                        <div class="carnet-card-body">
                            <div style="display: flex; gap: 18px; align-items: flex-start;">
                                ${fotoHtml}
                                <div style="flex: 1; min-width: 0;">
                                    <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 15px; flex-wrap: wrap;">
                                        <div style="flex: 1; min-width: 150px;">
                                            <h5 style="font-weight: 700; color: #2c3e50; margin: 0 0 4px 0; font-size: 1.05rem;">
                                                ${escapeHtml(nombreSeguro)}
                                            </h5>
                                            <div style="display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 6px;">
                                                ${sol.identidad ? `<span class="carnet-detalle-item"><i class="fas fa-id-card"></i>${escapeHtml(sol.identidad)}</span>` : ''}
                                                <span class="carnet-detalle-item"><i class="fas fa-hourglass-half"></i>Tiempo: ${escapeHtml(tiempoCalculado)}</span>
                                                <span class="carnet-detalle-item"><i class="fas fa-id-badge"></i>Motivo: ${escapeHtml(motivoTexto)}</span>
                                            </div>
                                            ${observacionesTexto ? `<div class="carnet-observaciones-box" style="background:#f8f9fa;border-left:3px solid #16a085;border-radius:6px;padding:7px 11px;margin:4px 0 8px;font-size:0.86rem;color:#34495e;line-height:1.45;"><strong><i class="fas fa-comment-alt me-1 text-muted"></i>Observaciones:</strong> ${escapeHtmlBr(observacionesTexto)}</div>` : ''}
                                        </div>
                                    </div>
                                    ${fotosHtml}
                                </div>
                            </div>
                        </div>
                    </div>`;
            });

            const noVistas = listaSolicitudes.filter(s => !s.vista).length;
            html += `</div>
                <div class="text-muted small text-center mt-3">
                    Mostrando <strong>${filtradas.length}</strong> de <strong>${listaSolicitudes.length}</strong> solicitudes · Sin ver: <strong>${noVistas}</strong>
                </div>`;

            container.html(html);
        }

        // ==================== VISOR DE FOTOS PANTALLA COMPLETA CON ZOOM, GIRO Y GALERÍA ====================
        function verFotoEvidencia(url, titulo = 'Evidencia del Carnet') {
            if (!url) return;
            abrirVisorFotos([url], 0, titulo);
        }

        function abrirVisorFotos(listaFotos, indiceInicial = 0, titulo = 'Evidencia del Carnet') {
            if (window.PibrisaUI && typeof window.PibrisaUI.openPhotoViewer === 'function') {
                window.PibrisaUI.openPhotoViewer(listaFotos, indiceInicial, titulo, { icon: 'fas fa-id-card' });
            }
        }

        async function enviarMarcadoVista(items, descripcion) {
            if (navigator.onLine) {
                try {
                    const geFb = _obtenerGeFb();
                    const perfil = _obtenerPerfilActivoGE();
                    if (!geFb || !perfil || !perfil.id) throw new Error('Firebase no disponible');
                    const resFb = await geFb.marcarVistasMensajeriaFirestore(perfil, 'carnets', items);
                    if (resFb && resFb.bucketVersions) {
                        await _guardarBucketVersionsLocal(perfil.id, resFb.bucketVersions);
                    }
                    return { online: true };
                } catch (err) {
                    console.warn('Fallo envío inmediato de vista en carnets (Firebase), encolando offline:', err);
                }
            }

            await PB_DB.agregarPendiente({
                    envioId: typeof generarEnvioId === 'function' ? generarEnvioId('carnet') : ('env_carnet_' + Date.now()),
                    autorNombre: (typeof obtenerUsuarioActualSup === 'function' ? obtenerUsuarioActualSup().nombre : ''),
                    autorFoto: (typeof obtenerUsuarioActualSup === 'function' ? obtenerUsuarioActualSup().foto : ''),
                titulo: 'Marcar Solicitud(es) de Carnet como Vista',
                detalle: descripcion,
                destino: 'carnets',
                accion: 'marcar_vista_carnets',
                payload: { items }
            });
            return { online: false };
        }

        async function marcarComoVistasLista(solicitudesAMarcar, mensajeExito) {
            if (!solicitudesAMarcar || solicitudesAMarcar.length === 0) return;

            const keysSet = new Set(solicitudesAMarcar.map(obtenerClave));
            const items = solicitudesAMarcar.map(s => ({ id: s.id || '', fila: s.fila || 0, fechaSolicitud: s.fechaSolicitud || '', colaborador: s.colaborador || s.nombre || '' }));

            listaSolicitudes = listaSolicitudes.map(s => keysSet.has(obtenerClave(s)) ? { ...s, vista: true } : s);
            await PB_DB.guardarCache('carnets', listaSolicitudes);
            renderSolicitudes();

            const desc = solicitudesAMarcar.length === 1
                ? `${solicitudesAMarcar[0].colaborador} (${formatearFecha(solicitudesAMarcar[0].fechaSolicitud)})`
                : `${solicitudesAMarcar.length} solicitud(es) de carnet`;

            const res = await enviarMarcadoVista(items, desc);
            PB_DB.notificarCambio('carnets_actualizados');

            Swal.fire({
                toast: true,
                position: 'top-end',
                icon: res.online ? 'success' : 'info',
                title: res.online ? mensajeExito : 'Marcado localmente (pendiente de sincronizar)',
                showConfirmButton: false,
                timer: 2200
            });
        }

        async function marcarUnaComoVista(key, $btn) {
            const sol = listaSolicitudes.find(s => obtenerClave(s) === key);
            if (!sol || sol.vista) return;

            if ($btn) {
                $btn.prop('disabled', true).html('<i class="fas fa-spinner fa-spin me-1"></i>Guardando...');
            }
            await marcarComoVistasLista([sol], 'Solicitud marcada como vista');
        }

        async function marcarTodasComoVistas() {
            if (typeof isAdminMode === 'function' && !isAdminMode()) return;
            const noVistas = listaSolicitudes.filter(s => !s.vista);
            if (noVistas.length === 0) return;

            const $btn = $('#btn-marcar-todas-vistas');
            $btn.prop('disabled', true);
            await marcarComoVistasLista(noVistas, 'Todas marcadas como vistas');
            $btn.prop('disabled', false);
        }

        async function enviarEliminacionCarnets(items, descripcion) {
            if (navigator.onLine) {
                try {
                    const geFb = _obtenerGeFb();
                    const perfil = _obtenerPerfilActivoGE();
                    if (!geFb || !perfil || !perfil.id) throw new Error('Firebase no disponible');
                    const resFb = await geFb.eliminarMensajeriaItemsFirestore(perfil, 'carnets', items);
                    if (resFb && resFb.bucketVersions) {
                        await _guardarBucketVersionsLocal(perfil.id, resFb.bucketVersions);
                    }
                    return { online: true };
                } catch (err) {
                    console.warn('Fallo eliminación inmediata en carnets (Firebase), encolando offline:', err);
                }
            }

            await PB_DB.agregarPendiente({
                envioId: typeof generarEnvioId === 'function' ? generarEnvioId('carnet_del') : ('env_carnet_del_' + Date.now()),
                autorNombre: (typeof obtenerUsuarioActualSup === 'function' ? obtenerUsuarioActualSup().nombre : ''),
                autorFoto: (typeof obtenerUsuarioActualSup === 'function' ? obtenerUsuarioActualSup().foto : ''),
                titulo: 'Eliminar Solicitud de Carnet',
                detalle: descripcion,
                destino: 'carnets',
                accion: 'eliminar_carnets',
                payload: { items }
            });
            return { online: false };
        }

        async function eliminarSolicitudCarnet(key, $btn) {
            if (typeof isAdminMode === 'function' && !isAdminMode()) return;
            const sol = listaSolicitudes.find(s => obtenerClave(s) === key);
            if (!sol) return;

            const nombre = sol.colaborador || sol.nombre || 'Colaborador';
            const conf = await Swal.fire({
                title: '¿Eliminar solicitud de carnet?',
                html: `Se eliminará la solicitud de <strong>${escapeHtml(nombre)}</strong> (${escapeHtml(formatearFecha(sol.fechaSolicitud))}).<br><small class="text-muted">Esta acción no se puede deshacer.</small>`,
                icon: 'warning',
                showCancelButton: true,
                confirmButtonText: 'Sí, eliminar',
                cancelButtonText: 'Cancelar',
                confirmButtonColor: '#dc3545'
            });
            if (!conf.isConfirmed) return;

            if ($btn) {
                $btn.prop('disabled', true).html('<i class="fas fa-spinner fa-spin me-1"></i>Eliminando...');
            }

            const itemPayload = [{
                id: sol.id || '',
                fila: sol.fila || 0,
                fechaSolicitud: sol.fechaSolicitud || '',
                colaborador: nombre
            }];

            listaSolicitudes = listaSolicitudes.filter(s => obtenerClave(s) !== key);
            seleccionadasKeys.delete(key);
            await PB_DB.guardarCache('carnets', listaSolicitudes);
            renderSolicitudes();

            const desc = `${nombre} (${formatearFecha(sol.fechaSolicitud)})`;
            const res = await enviarEliminacionCarnets(itemPayload, desc);
            PB_DB.notificarCambio('carnets_actualizados');

            Swal.fire({
                toast: true,
                position: 'top-end',
                icon: res.online ? 'success' : 'info',
                title: res.online ? 'Solicitud eliminada' : 'Eliminada localmente (pendiente de sincronizar)',
                showConfirmButton: false,
                timer: 2200
            });
        }

        function cargarScriptExterno(src) {
            return new Promise((resolve, reject) => {
                const script = document.createElement('script');
                script.src = src;
                script.onload = () => resolve(true);
                script.onerror = () => reject(new Error('No se pudo cargar ' + src));
                document.head.appendChild(script);
            });
        }

        async function asegurarLibreriaXLSX() {
            if (typeof XLSX !== 'undefined') return true;
            const urlsRespaldo = [
                'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js',
                'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js',
                'https://unpkg.com/xlsx@0.18.5/dist/xlsx.full.min.js'
            ];
            for (const url of urlsRespaldo) {
                try {
                    await cargarScriptExterno(url);
                    if (typeof XLSX !== 'undefined') return true;
                } catch (e) {}
            }
            return false;
        }

        function descargarCSVCompatibleExcel(filasExcel, nombreArchivo) {
            const headers = Object.keys(filasExcel[0]);
            const escaparCSV = (val) => {
                const s = String(val === null || val === undefined ? '' : val).replace(/"/g, '""');
                return `"${s}"`;
            };
            const lineas = [
                headers.map(escaparCSV).join(','),
                ...filasExcel.map(fila => headers.map(h => escaparCSV(fila[h])).join(','))
            ];
            const contenido = '\uFEFF' + lineas.join('\r\n');
            const blob = new Blob([contenido], { type: 'text/csv;charset=utf-8;' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = nombreArchivo;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
        }

        async function generarExcelSeleccionados() {
            const seleccionadas = listaSolicitudes.filter(s => seleccionadasKeys.has(obtenerClave(s)));
            if (seleccionadas.length === 0) {
                return Swal.fire('Sin selección', 'Marca al menos una solicitud para generar el archivo Excel.', 'warning');
            }

            const filasExcel = seleccionadas.map((s, idx) => {
                const fecha = formatearFecha(s.fechaSolicitud);
                const hora = formatearHoraDesdeFecha(s.fechaSolicitud);
                const enc = buscarColaboradorCarnet(s.identidad, s.colaborador || s.nombre);
                const tiempoCalc = enc && enc.colaborador && enc.colaborador.fechaInicio
                    ? calcularTiempoEnOrganizacion(enc.colaborador.fechaInicio)
                    : 'Sin fecha de ingreso';
                return {
                    "N°": idx + 1,
                    "Fecha de Solicitud": hora ? `${fecha} ${hora}` : fecha,
                    "Colaborador": s.colaborador || s.nombre || "",
                    "Identidad": s.identidad || "",
                    "Tiempo en la Organización": tiempoCalc,
                    "Motivo": s.motivo || "",
                    "Observaciones": s.observaciones || "",
                    "Fotos de Evidencia": s.fotos || "",
                    "Estado": s.vista ? "Vista" : "Nueva"
                };
            });

            const $btn = $('#btn-exportar-excel');
            $btn.prop('disabled', true);
            const xlsxDisponible = await asegurarLibreriaXLSX();
            $btn.prop('disabled', false);

            let nombreArchivo = `Solicitud_Carnets_${getHoyStr()}.xlsx`;

            if (xlsxDisponible) {
                const ws = XLSX.utils.json_to_sheet(filasExcel);
                ws['!cols'] = [
                    { wch: 5 },
                    { wch: 22 },
                    { wch: 30 },
                    { wch: 18 },
                    { wch: 24 },
                    { wch: 20 },
                    { wch: 24 },
                    { wch: 42 },
                    { wch: 42 },
                    { wch: 12 }
                ];
                const wb = XLSX.utils.book_new();
                XLSX.utils.book_append_sheet(wb, ws, "Solicitud de Carnets");
                XLSX.writeFile(wb, nombreArchivo);
            } else {
                nombreArchivo = `Solicitud_Carnets_${getHoyStr()}.csv`;
                descargarCSVCompatibleExcel(filasExcel, nombreArchivo);
            }

            const noVistasExportadas = seleccionadas.filter(s => !s.vista);
            if (noVistasExportadas.length > 0 && (typeof isAdminMode !== 'function' || isAdminMode())) {
                const conf = await Swal.fire({
                    icon: 'success',
                    title: 'Archivo Generado',
                    html: `Se exportaron <strong>${seleccionadas.length}</strong> solicitud(es) en <code>${nombreArchivo}</code>.<br><br>
                           Hay <strong>${noVistasExportadas.length}</strong> solicitud(es) nueva(s) en este archivo. ¿Deseas marcarlas como <strong>Vistas</strong> ahora?`,
                    showCancelButton: true,
                    confirmButtonText: '<i class="fas fa-check me-1"></i>Sí, marcar como vistas',
                    cancelButtonText: 'Dejar sin marcar',
                    confirmButtonColor: '#16a085'
                });
                if (conf.isConfirmed) {
                    await marcarComoVistasLista(noVistasExportadas, 'Solicitudes exportadas marcadas como vistas');
                }
            } else {
                Swal.fire({
                    toast: true,
                    position: 'top-end',
                    icon: 'success',
                    title: `Archivo generado (${seleccionadas.length} registros)`,
                    showConfirmButton: false,
                    timer: 2500
                });
            }
        }

        function abrirHistorialColaborador(identidad, nombre = '') {
            if (!identidad && !nombre) {
                Swal.fire('Sin identidad', 'Esta solicitud no tiene número de identidad asociado.', 'info');
                return;
            }
            const encontrado = buscarColaboradorCarnet(identidad, nombre);
            if (!encontrado || !encontrado.colaborador) {
                Swal.fire('No encontrado', 'No se encontró información de este colaborador en la base local.', 'info');
                return;
            }
            mostrarDetalleColaboradorCompleto(encontrado.colaborador, encontrado.esEgresado);
        }

        function mostrarDetalleColaboradorCompleto(identidadOColab, esEgresado = false) {
            let colaborador = (identidadOColab && typeof identidadOColab === 'object') ? identidadOColab : null;
            if (!colaborador) {
                const enc = buscarColaboradorCarnet(identidadOColab, '');
                if (enc) { colaborador = enc.colaborador; esEgresado = enc.esEgresado; }
            }
            if (!colaborador) return;
            const idCol = colaborador.identidad || '';

            const historialAusencias = ausencias.filter(d => coincideId(d.identidad, idCol)).sort((a,b) => new Date(b.fecha) - new Date(a.fecha));
            const historialPermisos = (solicitudesPermisos || [])
                .filter(p => coincideId(p.identidad, idCol) && p.estado === 'Aprobado')
                .sort((a, b) => new Date(b.fechaPermiso || b.fechaSolicitud) - new Date(a.fechaPermiso || a.fechaSolicitud));
            const historialDisciplina = disciplina.filter(d => coincideId(d.identidad, idCol)).sort((a,b) => new Date(b.fechaFalta) - new Date(a.fechaFalta));
            const historialEvaluaciones = evaluaciones.filter(d => coincideId(d.identidad, idCol)).sort((a,b) => new Date(a.fechaEvaluacion) - new Date(b.fechaEvaluacion));
            const historialIncidentes = incidentes.filter(d => coincideId(d.identidad, idCol)).sort((a,b) => new Date(b.fechaIncidente) - new Date(a.fechaIncidente));

            const estadoColor = esEgresado ? '#e74c3c' : '#2ecc71';
            const estadoIcono = esEgresado ? 'fa-user-slash' : 'fa-user-check';
            const fotoSrc = colaborador.fotoUrl || `https://ui-avatars.com/api/?name=${colaborador.nombre.replace(/\s/g, "+")}&background=3498db&color=fff&size=200&font-size=0.5`;

            let edad = '';
            if (colaborador.fechaNacimiento) {
                const e = calcularEdad(colaborador.fechaNacimiento);
                if (e !== null) edad = e;
            }
            const duracion = normalizarDuracionContrato(colaborador.duracionContrato);

            const genAus = () => !historialAusencias.length
                ? `<div class="text-center py-5"><div style="width:60px;height:60px;background:rgba(46,204,113,0.1);border-radius:50%;display:flex;align-items:center;justify-content:center;margin:0 auto 12px;"><i class="fas fa-calendar-check" style="font-size:28px;color:#2ecc71;"></i></div><h6 style="color:#2c3e50;font-weight:600;margin:0;font-size:0.95rem;">Sin Ausencias</h6><p style="color:#95a5a6;font-size:0.8rem;margin:4px 0 0;">No hay ausencias registradas</p></div>`
                : '<div style="max-height:350px;overflow-y:auto;padding-right:5px;text-align:left;">' + historialAusencias.map((a, idx) => {
                    const ff = a.fechaFin && a.fechaFin !== a.fecha ? ` → ${formatearFecha(a.fechaFin)}` : '';
                    const bc = a.motivo === 'Incapacidad' ? 'warning' : (a.motivo === 'Falta Injustificada' ? 'danger' : (a.motivo === 'Permiso' ? 'info' : 'secondary'));
                    return `<div style="background:${idx%2===0?'#f8f9fa':'white'};border-radius:8px;padding:10px 12px;margin-bottom:5px;border-left:4px solid var(--bs-${bc});"><span class="badge bg-${bc} me-1" style="font-size:0.7rem;">${a.motivo}</span><span style="font-weight:600;color:#2c3e50;font-size:0.85rem;">${formatearFecha(a.fecha)}${ff}</span><span class="badge bg-secondary ms-1" style="font-size:0.65rem;">${a.diasIncapacidad || 1} día(s)</span>${a.observaciones ? `<div style="margin-top:4px;font-size:0.8rem;color:#7f8c8d;"><i class="fas fa-comment me-1"></i>${a.observaciones}</div>` : ''}</div>`;
                }).join('') + '</div>';

            const genPerm = () => !historialPermisos.length
                ? `<div class="text-center py-5"><div style="width:60px;height:60px;background:rgba(46,204,113,0.1);border-radius:50%;display:flex;align-items:center;justify-content:center;margin:0 auto 12px;"><i class="fas fa-file-alt" style="font-size:28px;color:#2ecc71;"></i></div><h6 style="color:#2c3e50;font-weight:600;margin:0;font-size:0.95rem;">Sin Permisos Aprobados</h6><p style="color:#95a5a6;font-size:0.8rem;margin:4px 0 0;">No hay permisos aprobados registrados</p></div>`
                : '<div style="max-height:350px;overflow-y:auto;padding-right:5px;text-align:left;">' + historialPermisos.map((p, idx) => {
                    const detalle = p.tipoPermiso === 'dias' ? `${p.cantidadDias || 1} día(s)` : (p.horasPermiso || 'Horas');
                    return `<div style="background:${idx%2===0?'#f8f9fa':'white'};border-radius:8px;padding:10px 12px;margin-bottom:5px;border-left:4px solid #2ecc71;"><span class="badge bg-success me-1" style="font-size:0.7rem;">Aprobado</span><span class="badge bg-secondary me-1" style="font-size:0.65rem;">#${escapeHtml(p.codigo)}</span><span style="font-weight:600;color:#2c3e50;font-size:0.85rem;">${formatearFecha(p.fechaPermiso)}</span><span class="badge bg-info text-dark ms-1" style="font-size:0.65rem;">${escapeHtml(detalle)}</span>${p.motivo ? `<div style="margin-top:4px;font-size:0.8rem;color:#555;"><i class="fas fa-comment me-1 text-muted"></i>${escapeHtmlBr(p.motivo)}</div>` : ''}</div>`;
                }).join('') + '</div>';

            const genDisc = () => !historialDisciplina.length
                ? `<div class="text-center py-5"><div style="width:60px;height:60px;background:rgba(46,204,113,0.1);border-radius:50%;display:flex;align-items:center;justify-content:center;margin:0 auto 12px;"><i class="fas fa-check-circle" style="font-size:28px;color:#2ecc71;"></i></div><h6 style="color:#2c3e50;font-weight:600;margin:0;font-size:0.95rem;">Sin Disciplina</h6><p style="color:#95a5a6;font-size:0.8rem;margin:4px 0 0;">No hay acciones disciplinarias</p></div>`
                : '<div style="max-height:350px;overflow-y:auto;padding-right:5px;text-align:left;">' + historialDisciplina.map((d, idx) => {
                    const motivoTexto = d.motivo || d.descripcionFaltas || 'No especificado';
                    return `<div style="background:${idx%2===0?'#f8f9fa':'white'};border-radius:8px;padding:10px 12px;margin-bottom:5px;border-left:4px solid #e74c3c;"><span class="badge bg-danger me-1" style="font-size:0.7rem;">${formatearFecha(d.fechaFalta)}</span><div style="margin-top:4px;font-size:0.82rem;color:#2c3e50;">${escapeHtmlBr(motivoTexto)}</div></div>`;
                }).join('') + '</div>';

            const genEval = () => !historialEvaluaciones.length
                ? `<div class="text-center py-5"><div style="width:60px;height:60px;background:rgba(46,204,113,0.1);border-radius:50%;display:flex;align-items:center;justify-content:center;margin:0 auto 12px;"><i class="fas fa-chart-line" style="font-size:28px;color:#2ecc71;"></i></div><h6 style="color:#2c3e50;font-weight:600;margin:0;font-size:0.95rem;">Sin Evaluaciones</h6><p style="color:#95a5a6;font-size:0.8rem;margin:4px 0 0;">No hay evaluaciones registradas</p></div>`
                : `<div style="background:#f8f9fa;border-radius:10px;padding:12px;margin-bottom:12px;"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;"><span style="font-weight:600;color:#2c3e50;font-size:0.85rem;"><i class="fas fa-chart-area me-2" style="color:#3498db;"></i>Progreso de Notas</span><span class="badge bg-primary" style="font-size:0.7rem;">${historialEvaluaciones.length} evaluación(es)</span></div><div class="chart-container" style="height:140px;margin-bottom:0;"><canvas id="graficoProgresoCompleto"></canvas></div></div><div style="max-height:180px;overflow-y:auto;padding-right:5px;text-align:left;">` +
                historialEvaluaciones.map((e, idx) => {
                    const n = parseFloat(e.notaFinal);
                    const bc = n < 60 ? 'danger' : (n < 70 ? 'warning' : (n < 80 ? 'info' : (n < 90 ? 'primary' : 'success')));
                    const icono = n < 60 ? 'fa-times-circle' : (n < 70 ? 'fa-exclamation-triangle' : (n < 80 ? 'fa-info-circle' : (n < 90 ? 'fa-thumbs-up' : 'fa-crown')));
                    return `<div style="background:${idx%2===0?'#f8f9fa':'white'};border-radius:8px;padding:8px 12px;margin-bottom:4px;border-left:4px solid var(--bs-${bc});"><div style="display:flex;justify-content:space-between;align-items:center;"><span style="font-size:0.8rem;color:#7f8c8d;">${formatearFecha(e.fechaEvaluacion)}</span><span class="badge bg-${bc}" style="font-size:0.8rem;padding:3px 10px;"><i class="fas ${icono} me-1"></i>${e.notaFinal}</span></div>${e.observaciones ? `<div style="margin-top:3px;font-size:0.75rem;color:#7f8c8d;"><i class="fas fa-comment me-1"></i>${e.observaciones}</div>` : ''}</div>`;
                }).join('') + '</div>';

            const genInc = () => !historialIncidentes.length
                ? `<div class="text-center py-5"><div style="width:60px;height:60px;background:rgba(46,204,113,0.1);border-radius:50%;display:flex;align-items:center;justify-content:center;margin:0 auto 12px;"><i class="fas fa-shield-alt" style="font-size:28px;color:#2ecc71;"></i></div><h6 style="color:#2c3e50;font-weight:600;margin:0;font-size:0.95rem;">Sin Incidentes</h6><p style="color:#95a5a6;font-size:0.8rem;margin:4px 0 0;">No hay incidentes registrados</p></div>`
                : '<div style="max-height:350px;overflow-y:auto;padding-right:5px;text-align:left;">' + historialIncidentes.map((inc, idx) => {
                    const bc = (inc.categoriaSiso === 'FAT' || inc.categoriaSiso === 'LWC') ? 'danger' : (inc.categoriaSiso === 'MTC' ? 'warning' : (inc.categoriaSiso === 'FAC' ? 'info' : 'success'));
                    return `<div style="background:${idx%2===0?'#f8f9fa':'white'};border-radius:8px;padding:10px 12px;margin-bottom:5px;border-left:4px solid var(--bs-${bc});"><div style="display:flex;flex-wrap:wrap;gap:4px;margin-bottom:4px;"><span class="badge bg-secondary" style="font-size:0.65rem;">${formatearFecha(inc.fechaIncidente)}</span><span class="badge bg-${bc}" style="font-size:0.65rem;">${inc.categoriaSiso}</span>${inc.parteAfectada ? `<span class="badge bg-primary" style="font-size:0.65rem;">${inc.parteAfectada}</span>` : ''}</div><div style="font-size:0.8rem;color:#2c3e50;"><div><strong>Causa:</strong> ${inc.causa}</div><div><strong>Descripción:</strong> ${inc.descripcion}</div>${inc.medidas ? `<div><strong>Medidas:</strong> <span style="color:#27ae60;">${inc.medidas}</span></div>` : ''}</div></div>`;
                }).join('') + '</div>';

            const isMobile = window.innerWidth < 576;
            const styleId = 'hist-carnet-style-' + Date.now();

            Swal.fire({
                title: null,
                width: isMobile ? '95%' : '900px',
                showCloseButton: true,
                showConfirmButton: false,
                customClass: { popup: 'animated fadeInDown', closeButton: 'btn-close-white' },
                html: `
                    <div style="font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; padding: 0;">
                        <div style="background: linear-gradient(135deg, #1a1a2e, #16213e, #0f3460); border-radius: 16px; padding: ${isMobile ? '15px 20px' : '25px 30px'}; margin: -20px -25px 20px -25px; color: white; position: relative; overflow: hidden; box-shadow: 0 10px 40px rgba(0,0,0,0.2);">
                            <div style="position: absolute; top: -50%; right: -20%; width: 200px; height: 200px; background: radial-gradient(circle, rgba(52, 152, 219, 0.1) 0%, transparent 70%); border-radius: 50%;"></div>
                            <div style="position: absolute; bottom: -40%; left: -10%; width: 180px; height: 180px; background: radial-gradient(circle, rgba(46, 204, 113, 0.08) 0%, transparent 70%); border-radius: 50%;"></div>
                            <div style="display: flex; align-items: center; gap: 15px; flex-wrap: wrap; position: relative; z-index: 1; justify-content: flex-start;">
                                <div style="position: relative; flex-shrink: 0;">
                                    <div style="position: absolute; inset: -3px; background: linear-gradient(135deg, ${estadoColor}, #3498db); border-radius: 50%; padding: 3px; box-shadow: 0 0 20px rgba(52,152,219,0.25);"><div style="width:100%;height:100%;border-radius:50%;background:#1a1a2e;"></div></div>
                                    <img src="${fotoSrc}" style="width: ${isMobile ? '70px' : '100px'}; height: ${isMobile ? '70px' : '100px'}; border-radius: 50%; object-fit: cover; border: 2px solid rgba(255,255,255,0.15); position: relative; z-index: 1;"
                                         onerror="this.src='https://ui-avatars.com/api/?name=${colaborador.nombre.replace(/\s/g, "+")}&background=3498db&color=fff&size=150&font-size=0.5'" loading="lazy" decoding="async">
                                    <div style="position: absolute; bottom: 0; right: 0; background: ${estadoColor}; border-radius: 50%; width: 24px; height: 24px; display: flex; align-items: center; justify-content: center; border: 2px solid white; z-index: 2;"><i class="fas ${estadoIcono}" style="font-size: 10px; color: white;"></i></div>
                                </div>
                                <div style="flex: 1; min-width: 150px; text-align: left;">
                                    <h3 style="margin: 0; font-weight: 700; font-size: ${isMobile ? '1.2rem' : '1.5rem'}; letter-spacing: -0.5px; background: linear-gradient(135deg, #fff, #a8d8ea); -webkit-background-clip: text; -webkit-text-fill-color: transparent; background-clip: text; text-align: left;">${colaborador.nombre}</h3>
                                    <div style="margin-top: 5px; display: flex; flex-wrap: wrap; gap: 4px; justify-content: flex-start;">
                                        <span class="badge" style="background: rgba(255,255,255,0.12); padding: 3px 10px; font-size: 0.7rem;"><i class="fas fa-id-card me-1"></i>${colaborador.identidad}</span>
                                        ${colaborador.sexo ? `<span class="badge" style="background: ${colaborador.sexo === 'Masculino' ? 'rgba(52, 152, 219, 0.25)' : 'rgba(231, 76, 60, 0.25)'}; padding: 3px 10px; font-size: 0.7rem;"><i class="fas ${colaborador.sexo === 'Masculino' ? 'fa-mars' : 'fa-venus'} me-1"></i>${colaborador.sexo}</span>` : ''}
                                        ${edad ? `<span class="badge" style="background: rgba(241,196,15,0.2); padding: 3px 10px; font-size: 0.7rem;"><i class="fas fa-birthday-cake me-1"></i>${edad} años</span>` : ''}
                                        ${colaborador.fechaInicio ? `<span class="badge" style="background: rgba(46,204,113,0.15); color: #2ecc71; border: 1px solid #2ecc71; padding: 3px 10px; font-size: 0.65rem;"><i class="fas fa-calendar-plus me-1"></i>${formatearFecha(colaborador.fechaInicio)}</span>` : ''}
                                        ${!esEgresado ? `<span class="badge" style="background: rgba(52, 152, 219, 0.2); color: #a8d8ea; border: 1px solid rgba(52, 152, 219, 0.6); padding: 3px 10px; font-size: 0.65rem;"><i class="fas fa-file-signature me-1"></i>Contrato: ${duracion}</span>` : ''}
                                        ${esEgresado && colaborador.fechaEgreso ? `<span class="badge" style="background: rgba(231, 76, 60, 0.15); color: #e74c3c; border: 1px solid #e74c3c; padding: 3px 10px; font-size: 0.65rem;"><i class="fas fa-arrow-right me-1"></i>${formatearFecha(colaborador.fechaEgreso)}</span>` : ''}
                                        ${esEgresado && colaborador.razon ? `<span class="badge" style="background: rgba(243, 156, 18, 0.15); color: #f39c12; border: 1px solid #f39c12; padding: 3px 10px; font-size: 0.65rem;"><i class="fas fa-info-circle me-1"></i>${colaborador.razon}</span>` : ''}
                                    </div>
                                </div>
                            </div>
                        </div>
                        <ul class="nav nav-tabs" id="historialTabs" role="tablist" style="border-bottom: none; margin-bottom: 15px; gap: 3px; background: #f8f9fa; border-radius: 10px; padding: 3px; overflow-x: auto; flex-wrap: nowrap; -webkit-overflow-scrolling: touch; justify-content: flex-start;">
                            <li class="nav-item" style="flex:0 0 auto;"><button class="nav-link active" data-bs-toggle="tab" data-bs-target="#content-ausencias" type="button" style="border:none;border-radius:6px;padding:6px 12px;font-weight:600;font-size:0.75rem;white-space:nowrap;"><i class="fas fa-clock me-1"></i>Ausencias <span class="badge ${historialAusencias.length?'bg-danger':'bg-secondary'}">${historialAusencias.length}</span></button></li>
                            <li class="nav-item" style="flex:0 0 auto;"><button class="nav-link" data-bs-toggle="tab" data-bs-target="#content-permisos" type="button" style="border:none;border-radius:6px;padding:6px 12px;font-weight:600;font-size:0.75rem;white-space:nowrap;"><i class="fas fa-file-alt me-1"></i>Permisos <span class="badge ${historialPermisos.length?'bg-success':'bg-secondary'}">${historialPermisos.length}</span></button></li>
                            <li class="nav-item" style="flex:0 0 auto;"><button class="nav-link" data-bs-toggle="tab" data-bs-target="#content-disciplina" type="button" style="border:none;border-radius:6px;padding:6px 12px;font-weight:600;font-size:0.75rem;white-space:nowrap;"><i class="fas fa-gavel me-1"></i>Disciplina <span class="badge ${historialDisciplina.length?'bg-danger':'bg-secondary'}">${historialDisciplina.length}</span></button></li>
                            <li class="nav-item" style="flex:0 0 auto;"><button class="nav-link" data-bs-toggle="tab" data-bs-target="#content-evaluaciones" type="button" style="border:none;border-radius:6px;padding:6px 12px;font-weight:600;font-size:0.75rem;white-space:nowrap;"><i class="fas fa-chart-bar me-1"></i>Evaluaciones <span class="badge ${historialEvaluaciones.length?'bg-danger':'bg-secondary'}">${historialEvaluaciones.length}</span></button></li>
                            <li class="nav-item" style="flex:0 0 auto;"><button class="nav-link" data-bs-toggle="tab" data-bs-target="#content-incidentes" type="button" style="border:none;border-radius:6px;padding:6px 12px;font-weight:600;font-size:0.75rem;white-space:nowrap;"><i class="fas fa-exclamation-triangle me-1"></i>Incidentes <span class="badge ${historialIncidentes.length?'bg-danger':'bg-secondary'}">${historialIncidentes.length}</span></button></li>
                        </ul>
                        <div class="tab-content" style="background:white;border-radius:10px;padding:5px;">
                            <div class="tab-pane fade show active" id="content-ausencias">${genAus()}</div>
                            <div class="tab-pane fade" id="content-permisos">${genPerm()}</div>
                            <div class="tab-pane fade" id="content-disciplina">${genDisc()}</div>
                            <div class="tab-pane fade" id="content-evaluaciones">${genEval()}</div>
                            <div class="tab-pane fade" id="content-incidentes">${genInc()}</div>
                        </div>
                    </div>`,
                didOpen: () => {
                    if (historialEvaluaciones.length > 0) {
                        const ctx = document.getElementById('graficoProgresoCompleto').getContext('2d');
                        const ord = [...historialEvaluaciones].sort((a,b) => new Date(a.fechaEvaluacion) - new Date(b.fechaEvaluacion));
                        new Chart(ctx, {
                            type: 'line',
                            data: { labels: ord.map(e => formatearFecha(e.fechaEvaluacion)), datasets: [{ label: 'Nota Final', data: ord.map(e => parseFloat(e.notaFinal)), borderColor: '#3498db', backgroundColor: 'rgba(52,152,219,0.15)', fill: true, tension: 0.4 }] },
                            options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, max: 100 } } }
                        });
                    }
                    const s = document.createElement('style');
                    s.id = styleId;
                    s.textContent = `
                        #historialTabs .nav-link { color: #7f8c8d; background: transparent; }
                        #historialTabs .nav-link.active { background: white; color: #2c3e50; box-shadow: 0 2px 8px rgba(0,0,0,0.08); border-bottom: none; }
                        .swal2-popup { border-radius: 16px !important; padding: 20px !important; }
                        .swal2-close { color: white !important; opacity: 0.6; transition: all 0.3s; background: rgba(255,255,255,0.1); border-radius: 50%; width: 30px; height: 30px; display: flex; align-items: center; justify-content: center; font-size: 20px; }
                        .swal2-close:hover { opacity: 1; background: rgba(255,255,255,0.2); }
                        @media (max-width: 576px) {
                            .swal2-popup { padding: 15px !important; margin: 10px !important; }
                            #historialTabs .nav-link { font-size: 0.65rem !important; padding: 4px 8px !important; }
                        }
                    `;
                    document.head.appendChild(s);
                },
                willClose: () => {
                    const el = document.getElementById(styleId);
                    if (el) el.remove();
                }
            });
        }
