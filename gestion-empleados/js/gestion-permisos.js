function _extraerListaFotosPermiso(valor) {
    if (!valor) return [];
    if (Array.isArray(valor)) return valor.map(f => String(f || '').trim()).filter(Boolean);
    return String(valor).split(/[;\n,]+/).map(f => f.trim()).filter(Boolean);
}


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
        let paginaActualPermisos = 1;
        let permisosPorPagina = 10;
        let ultimosPermisosFiltrados = [];

        $(document).ready(async function() {
            await cargarDatosBase();
            await cargarPermisos(false);

            $('#buscador-permisos').on('input', function() {
                paginaActualPermisos = 1;
                filtrarYMostrarPermisos();
            });
            $('#btn-refrescar-permisos').on('click', () => cargarPermisos(true));

            if (syncChannel) {
                syncChannel.onmessage = async () => {
                    await cargarDatosBase();
                    await cargarPermisos(false);
                };
            }

            window.addEventListener('message', async (event) => {
                if (event.data && event.data.tipo === 'PB_DB_EVENT') {
                    await cargarDatosBase();
                    await cargarPermisos(false);
                }
            });
        });

        function escaparHtml(texto) {
            return $('<div>').text(texto || '').html().replace(/\n/g, '<br>');
        }

        function escaparAtributoHtml(texto) {
            return String(texto || '')
                .replace(/&/g, '&amp;')
                .replace(/"/g, '&quot;')
                .replace(/'/g, '&#39;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;');
        }

        async function cargarDatosBase() {
            datos = await PB_DB.obtenerDatosPrincipales();
            colaboradoresActivos = datos.activos || [];
            colaboradoresEgresos = datos.egresos || [];
            ausencias = datos.ausencias || [];
            disciplina = datos.disciplina || [];
            evaluaciones = datos.evaluaciones || [];
            incidentes = datos.incidentes || [];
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

        function _puedeEliminarPermisos() {
            try {
                if (window.PB_PERFILES && typeof window.PB_PERFILES.puedeEliminarPermisosYBuzon === 'function') {
                    return window.PB_PERFILES.puedeEliminarPermisosYBuzon();
                }
                const auth = (window.parent && window.parent !== window && window.parent.SUPERVISION_AUTH)
                    ? window.parent.SUPERVISION_AUTH
                    : window.SUPERVISION_AUTH;
                const ses = auth && typeof auth.getSession === 'function' ? auth.getSession() : null;
                return Boolean(ses && ses.role === 'admin' && String(ses.email || '').trim().toLowerCase() === 'jromero@grupomacdel.com');
            } catch (e) {
                return false;
            }
        }

        async function _guardarBucketVersionsPermisos(perfilId, bucketVersions) {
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
                try {
                    await PB_DB.guardarCache('principal_meta', Object.assign({}, meta, {
                        perfilId: perfil.id,
                        bucketVersions: Object.assign({}, versiones, res.bucketVersions)
                    }));
                } catch (e) {}
            }
            return res;
        }

        async function cargarPermisos(forzarRed = false) {
            const container = $('#contenedor-permisos');
            const cached = await PB_DB.obtenerCache('permisos');

            if (cached && cached.datos && !forzarRed) {
                solicitudesPermisos = cached.datos;
                actualizarContadoresPermisos();
                filtrarYMostrarPermisos();
            } else {
                container.html('<div class="text-center p-4"><div class="spinner-border text-primary" role="status"></div><p class="mt-2">Cargando solicitudes...</p></div>');
            }

            const pend = (await PB_DB.obtenerPendientes()).filter(x => x.destino === 'permisos');
            if (navigator.onLine && pend.length === 0) {
                try {
                    const res = await _cargarBucketMensajeriaGE('permisos', forzarRed, cached && cached.datos);
                    solicitudesPermisos = Array.isArray(res && res.items) ? res.items : [];
                    await PB_DB.guardarCache('permisos', solicitudesPermisos);
                    PB_DB.notificarCambio('permisos_actualizado');
                    actualizarContadoresPermisos();
                    filtrarYMostrarPermisos();
                } catch (error) {
                    console.error('Error cargando permisos desde Firebase:', error);
                    if (!cached) {
                        container.html(`
                            <div class="alert alert-danger text-center">
                                <i class="fas fa-exclamation-triangle me-2"></i>
                                Error al cargar las solicitudes: ${error.message}
                                <br><button class="btn btn-primary btn-sm mt-2" onclick="cargarPermisos(true)">
                                    <i class="fas fa-sync-alt me-2"></i>Reintentar
                                </button>
                            </div>`);
                    }
                }
            } else if (pend.length > 0 && forzarRed) {
                Swal.fire('Cambios pendientes', 'Tienes cambios de estado de permisos pendientes de sincronizar. Sincroniza desde la pantalla principal antes de descargar nuevos datos del servidor.', 'info');
                actualizarContadoresPermisos();
                filtrarYMostrarPermisos();
            }
        }

        function cambiarFiltroPermisos(estado) {
            $('#permisosTabs .nav-link').removeClass('active');
            if (estado === 'todos') $('#tab-todos').addClass('active');
            else if (estado === 'Pendiente') $('#tab-pendiente').addClass('active');
            else if (estado === 'Aprobado') $('#tab-aprobado').addClass('active');
            else if (estado === 'Rechazado') $('#tab-rechazado').addClass('active');
            paginaActualPermisos = 1;
            filtrarYMostrarPermisos();
        }

        function actualizarContadoresPermisos() {
            $('#count-todos').text(solicitudesPermisos.length);
            $('#count-pendiente').text(solicitudesPermisos.filter(p => p.estado === 'Pendiente').length);
            $('#count-aprobado').text(solicitudesPermisos.filter(p => p.estado === 'Aprobado').length);
            $('#count-rechazado').text(solicitudesPermisos.filter(p => p.estado === 'Rechazado').length);
        }

        function filtrarYMostrarPermisos() {
            const textoBusqueda = $('#buscador-permisos').val().toLowerCase().trim();
            const estadoFiltro = $('#permisosTabs .nav-link.active').data('filter') || 'todos';

            let filtrados = solicitudesPermisos;
            if (estadoFiltro !== 'todos') {
                filtrados = filtrados.filter(p => p.estado === estadoFiltro);
            }
            if (textoBusqueda) {
                filtrados = filtrados.filter(p =>
                    ((p.colaborador || p.nombre || '').toLowerCase().includes(textoBusqueda)) ||
                    (p.codigo && p.codigo.toLowerCase().includes(textoBusqueda)) ||
                    (p.motivo && p.motivo.toLowerCase().includes(textoBusqueda)) ||
                    (p.motivoRechazo && p.motivoRechazo.toLowerCase().includes(textoBusqueda))
                );
            }
            mostrarPermisosFiltrados(filtrados);
        }

        function cambiarPaginaPermisos(nuevaPagina) {
            const total = ultimosPermisosFiltrados.length;
            const totalPaginas = Math.max(1, Math.ceil(total / permisosPorPagina));
            const destino = Math.min(Math.max(1, Number(nuevaPagina) || 1), totalPaginas);
            if (destino === paginaActualPermisos) return;
            paginaActualPermisos = destino;
            mostrarPermisosFiltrados(ultimosPermisosFiltrados);
            const cont = document.getElementById('contenedor-permisos');
            if (cont && typeof cont.scrollIntoView === 'function') {
                cont.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
        }

        function cambiarTamanoPaginaPermisos(nuevoTamano) {
            const val = parseInt(nuevoTamano, 10);
            if (![10, 20, 50].includes(val)) return;
            permisosPorPagina = val;
            paginaActualPermisos = 1;
            mostrarPermisosFiltrados(ultimosPermisosFiltrados);
        }

        function construirBotonesPaginasPermisos(paginaActual, totalPaginas) {
            const paginas = [];
            if (totalPaginas <= 7) {
                for (let i = 1; i <= totalPaginas; i++) paginas.push(i);
            } else {
                paginas.push(1);
                const inicio = Math.max(2, paginaActual - 1);
                const fin = Math.min(totalPaginas - 1, paginaActual + 1);
                if (inicio > 2) paginas.push('...');
                for (let i = inicio; i <= fin; i++) paginas.push(i);
                if (fin < totalPaginas - 1) paginas.push('...');
                paginas.push(totalPaginas);
            }
            return paginas.map((p) => {
                if (p === '...') {
                    return '<span class="permisos-pag-ellipsis">…</span>';
                }
                const activa = p === paginaActual ? ' active' : '';
                return `<button type="button" class="permisos-pag-btn${activa}" onclick="cambiarPaginaPermisos(${p})" ${p === paginaActual ? 'aria-current="page"' : ''}>${p}</button>`;
            }).join('');
        }

        function mostrarPermisosFiltrados(permisos) {
            const container = $('#contenedor-permisos');
            if (!permisos || permisos.length === 0) {
                ultimosPermisosFiltrados = [];
                paginaActualPermisos = 1;
                container.html(`
                    <div class="text-center p-5">
                        <i class="fas fa-inbox" style="font-size: 4rem; color: #bdc3c7; display: block; margin-bottom: 15px;"></i>
                        <h5 class="text-muted">No hay solicitudes que coincidan con el filtro</h5>
                        <p class="text-muted small">Intenta ajustar los filtros de búsqueda.</p>
                    </div>`);
                return;
            }

            const ordenados = [...permisos].sort((a, b) => {
                if (a.estado === 'Pendiente' && b.estado !== 'Pendiente') return -1;
                if (a.estado !== 'Pendiente' && b.estado === 'Pendiente') return 1;
                return new Date(b.fechaSolicitud) - new Date(a.fechaSolicitud);
            });

            ultimosPermisosFiltrados = ordenados;
            const totalFiltrados = ordenados.length;
            const totalPaginas = Math.max(1, Math.ceil(totalFiltrados / permisosPorPagina));
            if (paginaActualPermisos > totalPaginas) paginaActualPermisos = totalPaginas;
            if (paginaActualPermisos < 1) paginaActualPermisos = 1;

            const inicioIdx = (paginaActualPermisos - 1) * permisosPorPagina;
            const finIdx = Math.min(inicioIdx + permisosPorPagina, totalFiltrados);
            const paginaItems = ordenados.slice(inicioIdx, finIdx);

            let html = `<div class="permisos-lista-paginada">`;

            paginaItems.forEach((permiso) => {
                let estadoClass = 'estado-rechazado-bg', estadoColor = '#e74c3c';
                if (permiso.estado === 'Pendiente') { estadoClass = 'estado-pendiente-bg'; estadoColor = '#f39c12'; }
                else if (permiso.estado === 'Aprobado') { estadoClass = 'estado-aprobado-bg'; estadoColor = '#2ecc71'; }

                let fotoUrl = '';
                const nombreColPerm = (permiso.colaborador || permiso.nombre || 'Colaborador') || permiso.nombre || 'Colaborador';
                const iniciales = nombreColPerm.split(' ').map(p => p[0]).join('').substring(0, 2).toUpperCase();
                let col = colaboradoresActivos.find(c => c.identidad === permiso.identidad) || colaboradoresEgresos.find(c => c.identidad === permiso.identidad);
                if (col && col.fotoUrl) fotoUrl = col.fotoUrl;

                const fechaSolicitud = formatearFecha(permiso.fechaSolicitud);
                const fechaPermiso = formatearFecha(permiso.fechaPermiso);

                const detallePermiso = permiso.tipoPermiso === 'dias'
                    ? `<span class="permiso-detalle-item"><i class="fas fa-calendar-week"></i>Días: ${permiso.cantidadDias}</span>`
                    : `<span class="permiso-detalle-item"><i class="fas fa-clock"></i>Horario: ${permiso.horasPermiso}</span>`;

                const codigoEscapado = String(permiso.codigo || '').replace(/'/g, "\\'");

                let fotosHtml = '';
                if (permiso.fotos && permiso.fotos.trim()) {
                    const fotosArray = permiso.fotos.split(';').map(f => f.trim()).filter(Boolean);
                    if (fotosArray.length > 0) {
                        fotosHtml = `<div class="permiso-evidencias">${fotosArray.map((f, idx) => `<img src="${escaparAtributoHtml(f)}" class="permiso-foto-evidencia" onclick="verFotoPermiso('${codigoEscapado}', ${idx})" onerror="this.style.display='none'" alt="Evidencia ${idx + 1}" loading="lazy" decoding="async">`).join('')}</div>`;
                    }
                }

                const identidadEscapada = permiso.identidad ? permiso.identidad.replace(/'/g, "\\'") : '';
                const fotoHtml = fotoUrl
                    ? `<img loading="lazy" decoding="async" src="${fotoUrl}" class="permiso-avatar" alt="${escaparAtributoHtml((permiso.colaborador || permiso.nombre || 'Colaborador'))}" onclick="abrirHistorialColaborador('${identidadEscapada}')" onerror="this.style.display='none'; this.parentElement.innerHTML = '<div class=\\'permiso-avatar-placeholder\\' style=\\'background: ${estadoColor}; cursor: pointer;\\' onclick=\\'abrirHistorialColaborador(\\'${identidadEscapada}\\')\\'>${iniciales}</div>'">`
                    : `<div class="permiso-avatar-placeholder" style="background: ${estadoColor};" onclick="abrirHistorialColaborador('${identidadEscapada}')">${iniciales}</div>`;

                const botonPDF = `
                    <button class="btn btn-danger btn-sm" onclick="descargarPermisoPDF('${codigoEscapado}')"
                            style="border-radius: 30px; padding: 5px 14px; font-weight: 600; font-size: 0.7rem; background: #dc3545; border: none; color: white; margin-left: 8px;">
                        <i class="fas fa-file-pdf me-1"></i>Descargar Solicitud
                    </button>`;

                const badgePendSync = permiso._pendienteSync
                    ? `<span class="badge-offline-pending"><i class="fas fa-clock me-1"></i>Pendiente Sync</span>`
                    : '';

                const motivoRechazoHtml = (permiso.estado === 'Rechazado' && permiso.motivoRechazo && String(permiso.motivoRechazo).trim())
                    ? `<div class="permiso-rechazo-box">
                           <strong style="font-size: 0.85rem; color: #922b21;">
                               <i class="fas fa-ban me-1"></i>Motivo del rechazo:
                           </strong>
                           <p class="mb-0" style="font-size: 0.9rem; color: #721c24; margin-top: 4px;">${escaparHtml(permiso.motivoRechazo)}</p>
                       </div>`
                    : '';

                const botonEliminar = _puedeEliminarPermisos()
                    ? `<button type="button" class="btn btn-outline-danger btn-sm" onclick="eliminarPermiso('${codigoEscapado}')" title="Eliminar solicitud de permiso" style="border-radius: 30px; padding: 5px 12px; font-weight: 600; font-size: 0.7rem; margin-left: 6px;">
                           <i class="fas fa-trash-alt me-1"></i>Eliminar
                       </button>`
                    : '';

                html += `
                    <div class="permiso-card-modern">
                        <div class="card-header-modern">
                            <div style="display: flex; align-items: center; gap: 12px; flex-wrap: wrap;">
                                <span class="badge-estado ${estadoClass}">
                                    <i class="fas ${permiso.estado === 'Pendiente' ? 'fa-clock' : (permiso.estado === 'Aprobado' ? 'fa-check-circle' : 'fa-times-circle')} me-1"></i>
                                    ${escaparHtml(permiso.estado)}
                                </span>
                                <span class="badge bg-secondary" style="font-size: 0.7rem; padding: 3px 12px; border-radius: 20px;">
                                    <i class="fas fa-hashtag me-1"></i>${escaparHtml(permiso.codigo)}
                                </span>
                                <span style="font-size: 0.8rem; color: #6c757d;">
                                    <i class="fas fa-calendar-alt me-1"></i>Solicitado: ${fechaSolicitud}
                                </span>
                                ${badgePendSync}
                                ${botonPDF}
                                ${botonEliminar}
                            </div>
                            ${(typeof isAdminMode !== 'function' || isAdminMode()) ? `<div class="permiso-acciones">
                                <span class="permiso-acciones-label">Cambiar estado a:</span>
                                <button class="btn btn-pendiente btn-sm" onclick="actualizarEstadoPermiso('${codigoEscapado}', 'Pendiente')"><i class="fas fa-clock me-1"></i>Pendiente</button>
                                <button class="btn btn-aprobado btn-sm" onclick="actualizarEstadoPermiso('${codigoEscapado}', 'Aprobado')"><i class="fas fa-check me-1"></i>Aprobado</button>
                                <button class="btn btn-rechazado btn-sm" onclick="actualizarEstadoPermiso('${codigoEscapado}', 'Rechazado')"><i class="fas fa-times me-1"></i>Rechazado</button>
                            </div>` : ''}
                        </div>
                        <div class="card-body-modern">
                            <div style="display: flex; gap: 18px; align-items: flex-start;">
                                ${fotoHtml}
                                <div style="flex: 1; min-width: 0;">
                                    <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 15px; flex-wrap: wrap;">
                                        <div style="flex: 1; min-width: 150px;">
                                            <h5 style="font-weight: 700; color: #2c3e50; margin: 0 0 4px 0; font-size: 1.05rem;">${escaparHtml((permiso.colaborador || permiso.nombre || 'Colaborador'))}</h5>
                                            <div style="display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 6px;">
                                                <span class="permiso-detalle-item"><i class="fas fa-calendar-check"></i>Fecha del permiso: ${escaparHtml(fechaPermiso)}</span>
                                                ${detallePermiso}
                                            </div>
                                        </div>
                                    </div>
                                    <div class="permiso-motivo-box" style="margin-top: 10px;">
                                        <strong style="font-size: 0.85rem; color: #2c3e50;">Motivo:</strong>
                                        <p class="mb-0" style="font-size: 0.9rem; color: #495057; margin-top: 4px;">${escaparHtml(permiso.motivo)}</p>
                                    </div>
                                    ${motivoRechazoHtml}
                                    ${fotosHtml}
                                </div>
                            </div>
                        </div>
                    </div>`;
            });

            const botonesPaginas = construirBotonesPaginasPermisos(paginaActualPermisos, totalPaginas);
            html += `</div>
                <div class="permisos-paginacion-bar">
                    <div class="permisos-pag-info">
                        Mostrando <strong>${inicioIdx + 1}–${finIdx}</strong> de <strong>${totalFiltrados}</strong> solicitudes
                    </div>
                    <div class="permisos-pag-controls">
                        <label class="permisos-pag-size">
                            <span>Por página:</span>
                            <select class="permisos-pag-select" onchange="cambiarTamanoPaginaPermisos(this.value)" aria-label="Solicitudes por página">
                                <option value="10" ${permisosPorPagina === 10 ? 'selected' : ''}>10</option>
                                <option value="20" ${permisosPorPagina === 20 ? 'selected' : ''}>20</option>
                                <option value="50" ${permisosPorPagina === 50 ? 'selected' : ''}>50</option>
                            </select>
                        </label>
                        ${totalPaginas > 1 ? `
                            <div class="permisos-pag-nav" role="navigation" aria-label="Paginación de permisos">
                                <button type="button" class="permisos-pag-btn" onclick="cambiarPaginaPermisos(${paginaActualPermisos - 1})" ${paginaActualPermisos <= 1 ? 'disabled' : ''}>
                                    <i class="fas fa-chevron-left"></i>
                                    <span>Anterior</span>
                                </button>
                                ${botonesPaginas}
                                <button type="button" class="permisos-pag-btn" onclick="cambiarPaginaPermisos(${paginaActualPermisos + 1})" ${paginaActualPermisos >= totalPaginas ? 'disabled' : ''}>
                                    <span>Siguiente</span>
                                    <i class="fas fa-chevron-right"></i>
                                </button>
                            </div>
                        ` : ''}
                    </div>
                </div>`;
            container.html(html);
        }

        // ==================== CAMBIO DE ESTADO OFFLINE ====================
        function actualizarEstadoPermiso(codigo, nuevoEstado) {
            const nombresEstados = { 'Pendiente': 'Pendiente', 'Aprobado': 'Aprobado', 'Rechazado': 'Rechazado' };
            const iconosEstados = { 'Pendiente': 'fa-clock', 'Aprobado': 'fa-check-circle', 'Rechazado': 'fa-times-circle' };
            const coloresEstados = { 'Pendiente': '#f39c12', 'Aprobado': '#2ecc71', 'Rechazado': '#e74c3c' };

            const solicitud = solicitudesPermisos.find(p => p.codigo === codigo);
            const nombreColaborador = solicitud ? solicitud.colaborador : 'el colaborador';
            const estadoActual = solicitud ? solicitud.estado : 'desconocido';
            const esRechazo = nuevoEstado === 'Rechazado';
            const motivoPrevio = (solicitud && solicitud.motivoRechazo) ? solicitud.motivoRechazo : '';

            const campoRechazoHtml = esRechazo ? `
                <div class="mt-3">
                    <label for="motivo-rechazo-input" class="form-label fw-bold text-danger" style="font-size: 0.9rem;">
                        <i class="fas fa-comment-slash me-1"></i>Motivo del rechazo *
                    </label>
                    <textarea id="motivo-rechazo-input" class="form-control" rows="3" placeholder="Explique brevemente por qué se rechaza el permiso...">${$('<div>').text(motivoPrevio).html()}</textarea>
                </div>` : '';

            Swal.fire({
                title: esRechazo ? 'Rechazar solicitud de permiso' : 'Cambiar estado de solicitud',
                html: `
                    <div style="text-align: left; padding: 5px 0;">
                        <p><strong>Solicitud:</strong> ${codigo}</p>
                        <p><strong>Colaborador:</strong> ${nombreColaborador}</p>
                        <p><strong>Estado actual:</strong> <span class="badge bg-${estadoActual === 'Pendiente' ? 'warning' : (estadoActual === 'Aprobado' ? 'success' : 'danger')}">${estadoActual}</span></p>
                        <p><strong>Nuevo estado:</strong> <span class="badge" style="background: ${coloresEstados[nuevoEstado]}; color: white;">${nombresEstados[nuevoEstado]}</span></p>
                        ${campoRechazoHtml}
                        <p style="font-size: 0.85rem; color: #7f8c8d; margin-top: 8px;">Se guardará localmente y quedará pendiente de sincronizar desde la pantalla principal.</p>
                    </div>`,
                icon: esRechazo ? 'warning' : 'question',
                showCancelButton: true,
                confirmButtonText: `Sí, cambiar a ${nombresEstados[nuevoEstado]}`,
                cancelButtonText: 'Cancelar',
                confirmButtonColor: coloresEstados[nuevoEstado],
                preConfirm: () => {
                    if (!esRechazo) return '';
                    const el = document.getElementById('motivo-rechazo-input');
                    const motivo = el ? el.value.trim() : '';
                    if (!motivo) {
                        Swal.showValidationMessage('Debes ingresar el motivo del rechazo.');
                        return false;
                    }
                    return motivo;
                }
            }).then(async (result) => {
                if (!result.isConfirmed) return;

                const motivoRechazo = esRechazo ? String(result.value || '').trim() : '';
                const detallePendiente = esRechazo
                    ? `${nombreColaborador} — Motivo: ${motivoRechazo}`
                    : nombreColaborador;

                await PB_DB.agregarPendiente({
                    envioId: typeof generarEnvioId === 'function' ? generarEnvioId('perm') : ('env_perm_' + Date.now()),
                    autorNombre: (typeof obtenerUsuarioActualSup === 'function' ? obtenerUsuarioActualSup().nombre : ''),
                    autorFoto: (typeof obtenerUsuarioActualSup === 'function' ? obtenerUsuarioActualSup().foto : ''),
                    titulo: `Permiso #${codigo} → ${nuevoEstado}`,
                    detalle: detallePendiente,
                    destino: 'permisos',
                    accion: 'actualizar_estado_permiso',
                    payload: { codigo, estado: nuevoEstado, motivoRechazo }
                });

                solicitudesPermisos = solicitudesPermisos.map(p =>
                    p.codigo === codigo ? { ...p, estado: nuevoEstado, motivoRechazo, _pendienteSync: true } : p
                );
                await PB_DB.guardarCache('permisos', solicitudesPermisos);
                PB_DB.notificarCambio('permisos_actualizado');

                actualizarContadoresPermisos();
                filtrarYMostrarPermisos();

                Swal.fire({
                    icon: 'success',
                    title: 'Estado guardado',
                    html: `<p>La solicitud <strong>${codigo}</strong> cambió localmente a:</p>
                           <span class="badge" style="background:${coloresEstados[nuevoEstado]};color:#fff;font-size:1.1rem;padding:8px 18px;">
                               <i class="fas ${iconosEstados[nuevoEstado]} me-2"></i>${nombresEstados[nuevoEstado]}
                           </span>
                           ${esRechazo ? `<p class="small text-muted mt-2 mb-0"><strong>Motivo:</strong> ${escaparHtml(motivoRechazo)}</p>` : ''}`,
                    timer: 2200
                });
            });
        }

        // ==================== ELIMINACIÓN EXCLUSIVA (jromero@grupomacdel.com) ====================
        async function eliminarPermiso(codigo) {
            if (!_puedeEliminarPermisos()) return;
            const codNorm = String(codigo || '').trim().toUpperCase();
            if (!codNorm) return;

            const solicitud = solicitudesPermisos.find(p => String(p.codigo || '').trim().toUpperCase() === codNorm);
            const nombreColaborador = (solicitud && (solicitud.colaborador || solicitud.nombre)) || 'el colaborador';

            const conf = await Swal.fire({
                title: '¿Eliminar solicitud de permiso?',
                html: `<p class="mb-1">Se eliminará permanentemente la solicitud <strong>#${escaparHtml(codNorm)}</strong> de <strong>${escaparHtml(nombreColaborador)}</strong>.</p>
                       <p class="small text-muted mb-0">Esta acción no se puede deshacer.</p>`,
                icon: 'warning',
                showCancelButton: true,
                confirmButtonColor: '#dc2626',
                confirmButtonText: '<i class="fas fa-trash-alt me-1"></i>Sí, eliminar',
                cancelButtonText: 'Cancelar'
            });
            if (!conf.isConfirmed) return;

            let eliminadoOnline = false;
            if (navigator.onLine) {
                try {
                    const geFb = _obtenerGeFb();
                    const perfil = _obtenerPerfilActivoGE();
                    if (!geFb || !perfil || !perfil.id || typeof geFb.eliminarPermisoFirestore !== 'function') {
                        throw new Error('Firebase no disponible');
                    }
                    const resFb = await geFb.eliminarPermisoFirestore(perfil, codNorm);
                    if (resFb && resFb.bucketVersions) {
                        await _guardarBucketVersionsPermisos(perfil.id, resFb.bucketVersions);
                    }
                    eliminadoOnline = true;
                } catch (err) {
                    const msg = (err && err.message) || '';
                    if (/Solo el administrador principal|permission|denied/i.test(msg)) {
                        Swal.fire('Sin permiso', msg || 'No tienes permiso para eliminar esta solicitud.', 'error');
                        return;
                    }
                    console.warn('Fallo eliminación inmediata de permiso en Firebase, encolando offline:', err);
                }
            }

            if (!eliminadoOnline) {
                await PB_DB.agregarPendiente({
                    envioId: typeof generarEnvioId === 'function' ? generarEnvioId('perm_del') : ('env_perm_del_' + Date.now()),
                    autorNombre: (typeof obtenerUsuarioActualSup === 'function' ? obtenerUsuarioActualSup().nombre : ''),
                    autorFoto: (typeof obtenerUsuarioActualSup === 'function' ? obtenerUsuarioActualSup().foto : ''),
                    titulo: `Eliminar Permiso #${codNorm}`,
                    detalle: nombreColaborador,
                    destino: 'permisos',
                    accion: 'eliminar_permiso',
                    payload: { codigo: codNorm }
                });
            }

            solicitudesPermisos = solicitudesPermisos.filter(p => String(p.codigo || '').trim().toUpperCase() !== codNorm);
            await PB_DB.guardarCache('permisos', solicitudesPermisos);
            PB_DB.notificarCambio('permisos_actualizado');
            actualizarContadoresPermisos();
            filtrarYMostrarPermisos();

            Swal.fire({
                toast: true,
                position: 'top-end',
                icon: eliminadoOnline ? 'success' : 'info',
                title: eliminadoOnline ? 'Solicitud de permiso eliminada' : 'Eliminación guardada (pendiente de sincronizar)',
                showConfirmButton: false,
                timer: 2200
            });
        }

        // ==================== VISOR DE FOTOS PANTALLA COMPLETA CON ZOOM, GIRO Y GALERÍA ====================
        function verFotoPermiso(codigo, indice = 0) {
            const permiso = solicitudesPermisos.find(p => p.codigo === codigo);
            if (!permiso || !permiso.fotos) return;
            const fotos = permiso.fotos.split(';').map(f => f.trim()).filter(Boolean);
            if (fotos.length === 0) return;
            abrirVisorFotos(fotos, indice, `Evidencia — ${(permiso.colaborador || permiso.nombre || 'Colaborador')}`);
        }

        function verFotoEvidencia(url) {
            if (!url) return;
            abrirVisorFotos([url], 0, 'Evidencia del Permiso');
        }

        function abrirVisorFotos(listaFotos, indiceInicial = 0, titulo = 'Evidencia del Permiso') {
            if (window.PibrisaUI && typeof window.PibrisaUI.openPhotoViewer === 'function') {
                window.PibrisaUI.openPhotoViewer(listaFotos, indiceInicial, titulo, { icon: 'fas fa-images' });
            }
        }

        function descargarPermisoPDF(codigo) {
            const permiso = solicitudesPermisos.find(p => p.codigo === codigo);
            if (!permiso) {
                Swal.fire('Error', 'No se encontró la solicitud de permiso.', 'error');
                return;
            }

            $('#overlay').css('display', 'flex');
            const fechaSolicitud = formatearFecha(permiso.fechaSolicitud);
            const fechaPermiso = formatearFecha(permiso.fechaPermiso);
            const detallePermiso = String(permiso.tipoPermiso || '').toLowerCase() === 'dias' ? `${permiso.cantidadDias || 1} día(s)` : (permiso.horasPermiso || permiso.tipoPermiso || 'N/D');

            const htmlPDF = `
                <div class="permiso-pdf-format" id="permiso-pdf-content">
                    <div style="text-align: center; border-bottom: 3px solid #2c3e50; padding-bottom: 12px; margin-bottom: 18px;">
                        <h1 style="font-size: 20px; font-weight: 700; color: #2c3e50; margin: 0; letter-spacing: 2px;">SOLICITUD DE PERMISO</h1>
                    </div>

                    <div style="margin-bottom: 15px;">
                        <div style="display: flex; padding: 5px 0; border-bottom: 1px solid #ecf0f1;">
                            <span style="font-weight: 600; color: #2c3e50; min-width: 140px; font-size: 11px;">Colaborador:</span>
                            <span style="flex: 1; color: #34495e; font-size: 12px;">${(permiso.colaborador || permiso.nombre || 'Colaborador')}</span>
                        </div>
                        <div style="display: flex; padding: 5px 0; border-bottom: 1px solid #ecf0f1;">
                            <span style="font-weight: 600; color: #2c3e50; min-width: 140px; font-size: 11px;">Identidad:</span>
                            <span style="flex: 1; color: #34495e; font-size: 12px;">${permiso.identidad || 'N/A'}</span>
                        </div>
                        <div style="display: flex; padding: 5px 0; border-bottom: 1px solid #ecf0f1;">
                            <span style="font-weight: 600; color: #2c3e50; min-width: 140px; font-size: 11px;">Puesto:</span>
                            <span style="flex: 1; color: #34495e; font-size: 12px;">Auxiliar de Higiene</span>
                        </div>
                    </div>

                    <div style="margin-bottom: 15px;">
                        <div style="display: flex; padding: 5px 0; border-bottom: 1px solid #ecf0f1;">
                            <span style="font-weight: 600; color: #2c3e50; min-width: 140px; font-size: 11px;">Fecha de Solicitud:</span>
                            <span style="flex: 1; color: #34495e; font-size: 12px;">${fechaSolicitud}</span>
                        </div>
                        <div style="display: flex; padding: 5px 0; border-bottom: 1px solid #ecf0f1;">
                            <span style="font-weight: 600; color: #2c3e50; min-width: 140px; font-size: 11px;">Fecha del Permiso:</span>
                            <span style="flex: 1; color: #34495e; font-size: 12px;">${fechaPermiso}</span>
                        </div>
                        <div style="display: flex; padding: 5px 0; border-bottom: 1px solid #ecf0f1;">
                            <span style="font-weight: 600; color: #2c3e50; min-width: 140px; font-size: 11px;">Tipo / Duración:</span>
                            <span style="flex: 1; color: #34495e; font-size: 12px;">${detallePermiso}</span>
                        </div>
                    </div>

                    <div style="margin: 15px 0; padding: 12px 16px; background: #f0f8ff; border-radius: 8px; border: 1px solid #d4edda;">
                        <div style="font-weight: 700; color: #2c3e50; font-size: 12px; margin-bottom: 6px;">
                            <i class="fas fa-check-circle me-1" style="color: #28a745;"></i>Tipo de Falta:
                        </div>
                        <div style="display: flex; flex-wrap: wrap; gap: 12px 25px; font-size: 11px; padding-left: 10px; align-items: center;">
                            <div style="display: flex; align-items: center; gap: 8px;">
                                <span style="font-weight: 600; color: #2c3e50;">Justificada:</span>
                                <span style="display: flex; align-items: center; gap: 6px;">
                                    <span style="display: flex; align-items: center; gap: 3px;">SI <span style="display: inline-block; width: 16px; height: 16px; border: 2px solid #333; border-radius: 3px;"></span></span>
                                    <span style="display: flex; align-items: center; gap: 3px;">NO <span style="display: inline-block; width: 16px; height: 16px; border: 2px solid #333; border-radius: 3px;"></span></span>
                                </span>
                            </div>
                            <div style="display: flex; align-items: center; gap: 8px;">
                                <span style="display: flex; align-items: center; gap: 6px;">
                                    <span style="display: flex; align-items: center; gap: 3px;">Con goce salario <span style="display: inline-block; width: 16px; height: 16px; border: 2px solid #333; border-radius: 3px;"></span></span>
                                    <span style="display: flex; align-items: center; gap: 3px;">Sin goce salario <span style="display: inline-block; width: 16px; height: 16px; border: 2px solid #333; border-radius: 3px;"></span></span>
                                </span>
                            </div>
                        </div>
                    </div>

                    <div style="margin: 15px 0; padding: 12px 16px; background: #f8f9fa; border-radius: 8px; border-left: 4px solid #3498db;">
                        <div style="font-weight: 600; color: #2c3e50; font-size: 11px; margin-bottom: 5px;">
                            <i class="fas fa-comment me-1" style="color: #3498db;"></i>Motivo del Permiso:
                        </div>
                        <div style="font-size: 12px; color: #34495e; line-height: 1.6;">${permiso.motivo}</div>
                    </div>

                    <div style="margin-top: 22px; padding-top: 12px; border-top: 1px solid #ecf0f1; text-align: center; font-size: 10px; color: #7f8c8d;">
                        Estado: <strong>${escaparHtml(permiso.estado || 'Pendiente')}</strong> · Código: <strong>${escaparHtml(permiso.codigo)}</strong> · Generado el ${new Date().toLocaleDateString('es-ES')}
                    </div>
                </div>`;

            const contenedor = document.createElement('div');
            contenedor.style.cssText = 'position: fixed; left: -9999px; top: 0; width: 750px; background-color: white; z-index: -1;';
            contenedor.innerHTML = htmlPDF;
            document.body.appendChild(contenedor);

            setTimeout(function() {
                const elemento = document.getElementById('permiso-pdf-content');
                html2canvas(elemento, {
                    scale: 2,
                    useCORS: true,
                    logging: false,
                    backgroundColor: '#ffffff',
                    width: 750,
                    height: elemento.scrollHeight
                }).then(function(canvas) {
                    const imgData = canvas.toDataURL('image/jpeg', 0.95);
                    const { jsPDF } = window.jspdf;
                    const pdf = new jsPDF('p', 'mm', 'a4');
                    const pdfWidth = pdf.internal.pageSize.getWidth();
                    const pdfHeight = (canvas.height * pdfWidth) / canvas.width;
                    pdf.addImage(imgData, 'JPEG', 0, 0, pdfWidth, pdfHeight);
                    pdf.save(`Permiso_${permiso.codigo}_${(permiso.colaborador || permiso.nombre || 'Colaborador').replace(/\s/g, '_')}.pdf`);
                    document.body.removeChild(contenedor);
                    $('#overlay').hide();
                    Swal.fire({ icon: 'success', title: 'PDF Generado', text: `El permiso ${permiso.codigo} se ha descargado correctamente.`, timer: 2000 });
                }).catch(function(error) {
                    console.error('Error al generar PDF:', error);
                    document.body.removeChild(contenedor);
                    $('#overlay').hide();
                    Swal.fire('Error', 'No se pudo generar el PDF. Intenta de nuevo.', 'error');
                });
            }, 500);
        }

        // ==================== HISTORIAL COMPLETO AL HACER CLIC EN AVATAR (CON PESTAÑA PERMISOS APROBADOS) ====================
        function abrirHistorialColaborador(identidad) {
            if (!identidad) return Swal.fire('Error', 'No se pudo identificar al colaborador.', 'error');
            let colaborador = colaboradoresActivos.find(c => c.identidad === identidad);
            let esEgresado = false;
            if (!colaborador) {
                colaborador = colaboradoresEgresos.find(c => c.identidad === identidad);
                esEgresado = true;
            }
            if (!colaborador) return Swal.fire('Error', 'No se encontró información del colaborador.', 'error');

            const historialAusencias = ausencias.filter(d => d.identidad === identidad).sort((a,b) => new Date(b.fecha) - new Date(a.fecha));
            const historialPermisos = (solicitudesPermisos || [])
                .filter(p => p.identidad === identidad && p.estado === 'Aprobado')
                .sort((a, b) => new Date(b.fechaPermiso || b.fechaSolicitud) - new Date(a.fechaPermiso || a.fechaSolicitud));
            const historialDisciplina = disciplina.filter(d => d.identidad === identidad).sort((a,b) => new Date(b.fechaFalta) - new Date(a.fechaFalta));
            const historialEvaluaciones = evaluaciones.filter(d => d.identidad === identidad).sort((a,b) => new Date(a.fechaEvaluacion) - new Date(b.fechaEvaluacion));
            const historialIncidentes = incidentes.filter(d => d.identidad === identidad).sort((a,b) => new Date(b.fechaIncidente) - new Date(a.fechaIncidente));

            const estadoColor = esEgresado ? '#e74c3c' : '#2ecc71';
            const estadoIcono = esEgresado ? 'fa-user-slash' : 'fa-user-check';
            const fotoSrc = colaborador.fotoUrl || `https://ui-avatars.com/api/?name=${colaborador.nombre.replace(/\s/g, "+")}&background=3498db&color=fff&size=200&font-size=0.5`;

            let edad = '';
            if (colaborador.fechaNacimiento) {
                const edadCalculada = calcularEdad(colaborador.fechaNacimiento);
                if (edadCalculada !== null) edad = edadCalculada;
            }
            const duracion = normalizarDuracionContrato(colaborador.duracionContrato);

            function generarContenidoAusencias() {
                if (historialAusencias.length === 0) {
                    return `
                        <div class="text-center py-5">
                            <div style="width: 60px; height: 60px; background: rgba(46, 204, 113, 0.1); border-radius: 50%; display: flex; align-items: center; justify-content: center; margin: 0 auto 12px;">
                                <i class="fas fa-calendar-check" style="font-size: 28px; color: #2ecc71;"></i>
                            </div>
                            <h6 style="color: #2c3e50; font-weight: 600; margin: 0; font-size: 0.95rem;">Sin Ausencias</h6>
                            <p style="color: #95a5a6; font-size: 0.8rem; margin: 4px 0 0;">No hay ausencias registradas</p>
                        </div>`;
                }
                let html = '<div style="max-height: 350px; overflow-y: auto; padding-right: 5px; text-align: left;">';
                historialAusencias.forEach((a, index) => {
                    const fechaFin = a.fechaFin && a.fechaFin !== a.fecha ? ` → ${formatearFecha(a.fechaFin)}` : '';
                    let badgeColor = 'secondary';
                    if (a.motivo === 'Incapacidad') badgeColor = 'warning';
                    else if (a.motivo === 'Falta Injustificada') badgeColor = 'danger';
                    else if (a.motivo === 'Permiso') badgeColor = 'info';

                    html += `
                        <div style="background: ${index % 2 === 0 ? '#f8f9fa' : 'white'}; border-radius: 8px; padding: 10px 12px; margin-bottom: 5px; border-left: 4px solid var(--bs-${badgeColor});">
                            <div>
                                <span class="badge bg-${badgeColor} me-1" style="font-size: 0.7rem;">${a.motivo}</span>
                                <span style="font-weight: 600; color: #2c3e50; font-size: 0.85rem;">${formatearFecha(a.fecha)}${fechaFin}</span>
                                <span class="badge bg-secondary ms-1" style="font-size: 0.65rem;">${a.diasIncapacidad || 1} día(s)</span>
                                ${a.observaciones ? `<div style="margin-top: 4px; font-size: 0.8rem; color: #7f8c8d;"><i class="fas fa-comment me-1"></i>${a.observaciones}</div>` : ''}
                            </div>
                        </div>`;
                });
                html += '</div>';
                return html;
            }

            function generarContenidoPermisos() {
                if (historialPermisos.length === 0) {
                    return `
                        <div class="text-center py-5">
                            <div style="width: 60px; height: 60px; background: rgba(46, 204, 113, 0.1); border-radius: 50%; display: flex; align-items: center; justify-content: center; margin: 0 auto 12px;">
                                <i class="fas fa-file-alt" style="font-size: 28px; color: #2ecc71;"></i>
                            </div>
                            <h6 style="color: #2c3e50; font-weight: 600; margin: 0; font-size: 0.95rem;">Sin Permisos Aprobados</h6>
                            <p style="color: #95a5a6; font-size: 0.8rem; margin: 4px 0 0;">No hay permisos aprobados registrados</p>
                        </div>`;
                }
                let html = '<div style="max-height: 350px; overflow-y: auto; padding-right: 5px; text-align: left;">';
                historialPermisos.forEach((p, index) => {
                    const detalle = p.tipoPermiso === 'dias'
                        ? `${p.cantidadDias || 1} día(s)`
                        : (p.horasPermiso || 'Horas');
                    html += `
                        <div style="background: ${index % 2 === 0 ? '#f8f9fa' : 'white'}; border-radius: 8px; padding: 10px 12px; margin-bottom: 5px; border-left: 4px solid #2ecc71;">
                            <div>
                                <span class="badge bg-success me-1" style="font-size: 0.7rem;">Aprobado</span>
                                <span class="badge bg-secondary me-1" style="font-size: 0.65rem;">#${escaparHtml(p.codigo)}</span>
                                <span style="font-weight: 600; color: #2c3e50; font-size: 0.85rem;">${formatearFecha(p.fechaPermiso)}</span>
                                <span class="badge bg-info text-dark ms-1" style="font-size: 0.65rem;">${escaparHtml(detalle)}</span>
                                ${p.motivo ? `<div style="margin-top: 4px; font-size: 0.8rem; color: #555;"><i class="fas fa-comment me-1 text-muted"></i>${escaparHtml(p.motivo)}</div>` : ''}
                            </div>
                        </div>`;
                });
                html += '</div>';
                return html;
            }

            function generarContenidoDisciplina() {
                if (historialDisciplina.length === 0) {
                    return `
                        <div class="text-center py-5">
                            <div style="width: 60px; height: 60px; background: rgba(46, 204, 113, 0.1); border-radius: 50%; display: flex; align-items: center; justify-content: center; margin: 0 auto 12px;">
                                <i class="fas fa-check-circle" style="font-size: 28px; color: #2ecc71;"></i>
                            </div>
                            <h6 style="color: #2c3e50; font-weight: 600; margin: 0; font-size: 0.95rem;">Sin Disciplina</h6>
                            <p style="color: #95a5a6; font-size: 0.8rem; margin: 4px 0 0;">No hay acciones disciplinarias</p>
                        </div>`;
                }
                let html = '<div style="max-height: 350px; overflow-y: auto; padding-right: 5px; text-align: left;">';
                historialDisciplina.forEach((d, index) => {
                    const motivoTexto = d.motivo || d.descripcionFaltas || 'No especificado';
                    html += `
                        <div style="background: ${index % 2 === 0 ? '#f8f9fa' : 'white'}; border-radius: 8px; padding: 10px 12px; margin-bottom: 5px; border-left: 4px solid #e74c3c;">
                            <div>
                                <span class="badge bg-danger me-1" style="font-size: 0.7rem;">${formatearFecha(d.fechaFalta)}</span>
                                <div style="margin-top: 4px; font-size: 0.82rem; color: #2c3e50;">${escaparHtml(motivoTexto)}</div>
                            </div>
                        </div>`;
                });
                html += '</div>';
                return html;
            }

            function generarContenidoEvaluaciones() {
                if (historialEvaluaciones.length === 0) {
                    return `
                        <div class="text-center py-5">
                            <div style="width: 60px; height: 60px; background: rgba(46, 204, 113, 0.1); border-radius: 50%; display: flex; align-items: center; justify-content: center; margin: 0 auto 12px;">
                                <i class="fas fa-chart-line" style="font-size: 28px; color: #2ecc71;"></i>
                            </div>
                            <h6 style="color: #2c3e50; font-weight: 600; margin: 0; font-size: 0.95rem;">Sin Evaluaciones</h6>
                            <p style="color: #95a5a6; font-size: 0.8rem; margin: 4px 0 0;">No hay evaluaciones registradas</p>
                        </div>`;
                }
                let html = `
                    <div style="background: #f8f9fa; border-radius: 10px; padding: 12px; margin-bottom: 12px;">
                        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
                            <span style="font-weight: 600; color: #2c3e50; font-size: 0.85rem;"><i class="fas fa-chart-area me-2" style="color: #3498db;"></i>Progreso de Notas</span>
                            <span class="badge bg-primary" style="font-size: 0.7rem;">${historialEvaluaciones.length} evaluación(es)</span>
                        </div>
                        <div class="chart-container" style="height: 140px; margin-bottom: 0;"><canvas id="graficoProgresoCompleto"></canvas></div>
                    </div>
                    <div style="max-height: 180px; overflow-y: auto; padding-right: 5px; text-align: left;">`;
                historialEvaluaciones.forEach((e, index) => {
                    const nota = parseFloat(e.notaFinal);
                    let badgeColor = 'success', icono = 'fa-crown';
                    if (nota < 60) { badgeColor = 'danger'; icono = 'fa-times-circle'; }
                    else if (nota < 70) { badgeColor = 'warning'; icono = 'fa-exclamation-triangle'; }
                    else if (nota < 80) { badgeColor = 'info'; icono = 'fa-info-circle'; }
                    else if (nota < 90) { badgeColor = 'primary'; icono = 'fa-thumbs-up'; }

                    html += `
                        <div style="background: ${index % 2 === 0 ? '#f8f9fa' : 'white'}; border-radius: 8px; padding: 8px 12px; margin-bottom: 4px; border-left: 4px solid var(--bs-${badgeColor});">
                            <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap;">
                                <span style="font-size: 0.8rem; color: #7f8c8d;">${formatearFecha(e.fechaEvaluacion)}</span>
                                <span class="badge bg-${badgeColor}" style="font-size: 0.8rem; padding: 3px 10px;">
                                    <i class="fas ${icono} me-1"></i>${e.notaFinal}
                                </span>
                            </div>
                            ${e.observaciones ? `<div style="margin-top: 3px; font-size: 0.75rem; color: #7f8c8d;"><i class="fas fa-comment me-1"></i>${e.observaciones}</div>` : ''}
                        </div>`;
                });
                html += '</div>';
                return html;
            }

            function generarContenidoIncidentes() {
                if (historialIncidentes.length === 0) {
                    return `
                        <div class="text-center py-5">
                            <div style="width: 60px; height: 60px; background: rgba(46, 204, 113, 0.1); border-radius: 50%; display: flex; align-items: center; justify-content: center; margin: 0 auto 12px;">
                                <i class="fas fa-shield-alt" style="font-size: 28px; color: #2ecc71;"></i>
                            </div>
                            <h6 style="color: #2c3e50; font-weight: 600; margin: 0; font-size: 0.95rem;">Sin Incidentes</h6>
                            <p style="color: #95a5a6; font-size: 0.8rem; margin: 4px 0 0;">No hay incidentes registrados</p>
                        </div>`;
                }
                let html = '<div style="max-height: 350px; overflow-y: auto; padding-right: 5px; text-align: left;">';
                historialIncidentes.forEach((inc, index) => {
                    let badgeColor = 'secondary';
                    if (inc.categoriaSiso === 'FAT' || inc.categoriaSiso === 'LWC') badgeColor = 'danger';
                    else if (inc.categoriaSiso === 'MTC') badgeColor = 'warning';
                    else if (inc.categoriaSiso === 'FAC') badgeColor = 'info';
                    else if (inc.categoriaSiso === 'N-M') badgeColor = 'success';

                    html += `
                        <div style="background: ${index % 2 === 0 ? '#f8f9fa' : 'white'}; border-radius: 8px; padding: 10px 12px; margin-bottom: 5px; border-left: 4px solid var(--bs-${badgeColor});">
                            <div>
                                <div style="display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 4px;">
                                    <span class="badge bg-secondary" style="font-size: 0.65rem;">${formatearFecha(inc.fechaIncidente)}</span>
                                    <span class="badge bg-${badgeColor}" style="font-size: 0.65rem;">${inc.categoriaSiso}</span>
                                    ${inc.parteAfectada ? `<span class="badge bg-primary" style="font-size: 0.65rem;">${inc.parteAfectada}</span>` : ''}
                                </div>
                                <div style="font-size: 0.8rem; color: #2c3e50;">
                                    <div><span style="font-weight: 600;">Causa:</span> ${inc.causa}</div>
                                    <div><span style="font-weight: 600;">Descripción:</span> ${inc.descripcion}</div>
                                    ${inc.medidas ? `<div style="margin-top: 3px;"><span style="font-weight: 600;">Medidas:</span> <span style="color: #27ae60;">${inc.medidas}</span></div>` : ''}
                                </div>
                            </div>
                        </div>`;
                });
                html += '</div>';
                return html;
            }

            const totalAusencias = historialAusencias.length;
            const totalPermisos = historialPermisos.length;
            const totalDisciplina = historialDisciplina.length;
            const totalEvaluaciones = historialEvaluaciones.length;
            const totalIncidentes = historialIncidentes.length;

            const isMobile = window.innerWidth < 576;
            const headerPadding = isMobile ? '15px 20px' : '25px 30px';
            const fotoSize = isMobile ? '70px' : '100px';
            const nombreSize = isMobile ? '1.2rem' : '1.5rem';

            const modalHtml = `
                <div style="font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; padding: 0;">
                    <div style="background: linear-gradient(135deg, #1a1a2e, #16213e, #0f3460); border-radius: 16px; padding: ${headerPadding}; margin: -20px -25px 20px -25px; color: white; position: relative; overflow: hidden; box-shadow: 0 10px 40px rgba(0,0,0,0.2);">
                        <div style="position: absolute; top: -50%; right: -20%; width: 200px; height: 200px; background: radial-gradient(circle, rgba(52, 152, 219, 0.1) 0%, transparent 70%); border-radius: 50%;"></div>
                        <div style="position: absolute; bottom: -40%; left: -10%; width: 180px; height: 180px; background: radial-gradient(circle, rgba(46, 204, 113, 0.08) 0%, transparent 70%); border-radius: 50%;"></div>

                        <div style="display: flex; align-items: center; gap: 15px; flex-wrap: wrap; position: relative; z-index: 1; justify-content: flex-start;">
                            <div style="position: relative; flex-shrink: 0;">
                                <div style="position: absolute; inset: -3px; background: linear-gradient(135deg, ${estadoColor}, #3498db); border-radius: 50%; padding: 3px; box-shadow: 0 0 20px rgba(52,152,219,0.25);">
                                    <div style="width: 100%; height: 100%; border-radius: 50%; background: #1a1a2e;"></div>
                                </div>
                                <img src="${fotoSrc}"
                                     style="width: ${fotoSize}; height: ${fotoSize}; border-radius: 50%; object-fit: cover; border: 2px solid rgba(255,255,255,0.15); position: relative; z-index: 1;"
                                     onerror="this.src='https://ui-avatars.com/api/?name=${colaborador.nombre.replace(/\s/g, "+")}&background=3498db&color=fff&size=150&font-size=0.5'" loading="lazy" decoding="async">
                                <div style="position: absolute; bottom: 0px; right: 0px; background: ${estadoColor}; border-radius: 50%; width: 24px; height: 24px; display: flex; align-items: center; justify-content: center; border: 2px solid white; z-index: 2; box-shadow: 0 2px 8px rgba(0,0,0,0.3);">
                                    <i class="fas ${estadoIcono}" style="font-size: 10px; color: white;"></i>
                                </div>
                            </div>

                            <div style="flex: 1; min-width: 150px; text-align: left;">
                                <h3 style="margin: 0; font-weight: 700; font-size: ${nombreSize}; letter-spacing: -0.5px; background: linear-gradient(135deg, #fff, #a8d8ea); -webkit-background-clip: text; -webkit-text-fill-color: transparent; background-clip: text; text-align: left;">
                                    ${colaborador.nombre}
                                </h3>
                                <div style="margin-top: 5px; display: flex; flex-wrap: wrap; gap: 4px; justify-content: flex-start;">
                                    <span class="badge" style="background: rgba(255,255,255,0.12); padding: 3px 10px; font-size: 0.7rem;">
                                        <i class="fas fa-id-card me-1"></i>${colaborador.identidad}
                                    </span>
                                    ${colaborador.sexo ? `<span class="badge" style="background: ${colaborador.sexo === 'Masculino' ? 'rgba(52, 152, 219, 0.25)' : 'rgba(231, 76, 60, 0.25)'}; padding: 3px 10px; font-size: 0.7rem;">
                                        <i class="fas ${colaborador.sexo === 'Masculino' ? 'fa-mars' : 'fa-venus'} me-1"></i>${colaborador.sexo}
                                    </span>` : ''}
                                    ${edad ? `<span class="badge" style="background: rgba(241, 196, 15, 0.2); padding: 3px 10px; font-size: 0.7rem;">
                                        <i class="fas fa-birthday-cake me-1"></i>${edad} años
                                    </span>` : ''}
                                    ${colaborador.fechaInicio ? `<span class="badge" style="background: rgba(46, 204, 113, 0.15); color: #2ecc71; border: 1px solid #2ecc71; padding: 3px 10px; font-size: 0.65rem;">
                                        <i class="fas fa-calendar-plus me-1"></i>${formatearFecha(colaborador.fechaInicio)}
                                    </span>` : ''}
                                    ${!esEgresado ? `<span class="badge" style="background: rgba(52, 152, 219, 0.2); color: #a8d8ea; border: 1px solid rgba(52, 152, 219, 0.6); padding: 3px 10px; font-size: 0.65rem;">
                                        <i class="fas fa-file-signature me-1"></i>Contrato: ${duracion}
                                    </span>` : ''}
                                    ${esEgresado && colaborador.fechaEgreso ? `<span class="badge" style="background: rgba(231, 76, 60, 0.15); color: #e74c3c; border: 1px solid #e74c3c; padding: 3px 10px; font-size: 0.65rem;">
                                        <i class="fas fa-arrow-right me-1"></i>${formatearFecha(colaborador.fechaEgreso)}
                                    </span>` : ''}
                                    ${esEgresado && colaborador.razon ? `<span class="badge" style="background: rgba(243, 156, 18, 0.15); color: #f39c12; border: 1px solid #f39c12; padding: 3px 10px; font-size: 0.65rem;">
                                        <i class="fas fa-info-circle me-1"></i>${colaborador.razon}
                                    </span>` : ''}
                                </div>
                            </div>
                        </div>
                    </div>

                    <ul class="nav nav-tabs" id="historialTabs" role="tablist" style="border-bottom: none; margin-bottom: 15px; gap: 3px; background: #f8f9fa; border-radius: 10px; padding: 3px; overflow-x: auto; flex-wrap: nowrap; -webkit-overflow-scrolling: touch; justify-content: flex-start;">
                        <li class="nav-item" role="presentation" style="flex: 0 0 auto;">
                            <button class="nav-link active" id="tab-ausencias" data-bs-toggle="tab" data-bs-target="#content-ausencias" type="button" role="tab"
                                    style="border: none; border-radius: 6px; padding: 6px 12px; font-weight: 600; font-size: 0.75rem; transition: all 0.3s; white-space: nowrap;">
                                <i class="fas fa-clock me-1"></i>Ausencias
                                <span class="badge ${totalAusencias > 0 ? 'bg-danger' : 'bg-secondary'}" style="margin-left: 3px; font-size: 0.6rem;">${totalAusencias}</span>
                            </button>
                        </li>
                        <li class="nav-item" role="presentation" style="flex: 0 0 auto;">
                            <button class="nav-link" id="tab-permisos" data-bs-toggle="tab" data-bs-target="#content-permisos" type="button" role="tab"
                                    style="border: none; border-radius: 6px; padding: 6px 12px; font-weight: 600; font-size: 0.75rem; transition: all 0.3s; white-space: nowrap;">
                                <i class="fas fa-file-alt me-1"></i>Permisos
                                <span class="badge ${totalPermisos > 0 ? 'bg-success' : 'bg-secondary'}" style="margin-left: 3px; font-size: 0.6rem;">${totalPermisos}</span>
                            </button>
                        </li>
                        <li class="nav-item" role="presentation" style="flex: 0 0 auto;">
                            <button class="nav-link" id="tab-disciplina" data-bs-toggle="tab" data-bs-target="#content-disciplina" type="button" role="tab"
                                    style="border: none; border-radius: 6px; padding: 6px 12px; font-weight: 600; font-size: 0.75rem; transition: all 0.3s; white-space: nowrap;">
                                <i class="fas fa-gavel me-1"></i>Disciplina
                                <span class="badge ${totalDisciplina > 0 ? 'bg-danger' : 'bg-secondary'}" style="margin-left: 3px; font-size: 0.6rem;">${totalDisciplina}</span>
                            </button>
                        </li>
                        <li class="nav-item" role="presentation" style="flex: 0 0 auto;">
                            <button class="nav-link" id="tab-evaluaciones" data-bs-toggle="tab" data-bs-target="#content-evaluaciones" type="button" role="tab"
                                    style="border: none; border-radius: 6px; padding: 6px 12px; font-weight: 600; font-size: 0.75rem; transition: all 0.3s; white-space: nowrap;">
                                <i class="fas fa-chart-bar me-1"></i>Evaluaciones
                                <span class="badge ${totalEvaluaciones > 0 ? 'bg-danger' : 'bg-secondary'}" style="margin-left: 3px; font-size: 0.6rem;">${totalEvaluaciones}</span>
                            </button>
                        </li>
                        <li class="nav-item" role="presentation" style="flex: 0 0 auto;">
                            <button class="nav-link" id="tab-incidentes" data-bs-toggle="tab" data-bs-target="#content-incidentes" type="button" role="tab"
                                    style="border: none; border-radius: 6px; padding: 6px 12px; font-weight: 600; font-size: 0.75rem; transition: all 0.3s; white-space: nowrap;">
                                <i class="fas fa-exclamation-triangle me-1"></i>Incidentes
                                <span class="badge ${totalIncidentes > 0 ? 'bg-danger' : 'bg-secondary'}" style="margin-left: 3px; font-size: 0.6rem;">${totalIncidentes}</span>
                            </button>
                        </li>
                    </ul>

                    <div class="tab-content" style="background: white; border-radius: 10px; padding: 5px;">
                        <div class="tab-pane fade show active" id="content-ausencias" role="tabpanel">${generarContenidoAusencias()}</div>
                        <div class="tab-pane fade" id="content-permisos" role="tabpanel">${generarContenidoPermisos()}</div>
                        <div class="tab-pane fade" id="content-disciplina" role="tabpanel">${generarContenidoDisciplina()}</div>
                        <div class="tab-pane fade" id="content-evaluaciones" role="tabpanel">${generarContenidoEvaluaciones()}</div>
                        <div class="tab-pane fade" id="content-incidentes" role="tabpanel">${generarContenidoIncidentes()}</div>
                    </div>
                </div>`;

            const styleId = 'hist-perm-style-' + Date.now();

            Swal.fire({
                title: null,
                html: modalHtml,
                width: window.innerWidth < 576 ? '95%' : '900px',
                showCloseButton: true,
                showConfirmButton: false,
                customClass: {
                    popup: 'animated fadeInDown',
                    closeButton: 'btn-close-white'
                },
                didOpen: () => {
                    if (historialEvaluaciones.length > 0) {
                        const ctx = document.getElementById('graficoProgresoCompleto').getContext('2d');
                        const ord = [...historialEvaluaciones].sort((a,b) => new Date(a.fechaEvaluacion) - new Date(b.fechaEvaluacion));
                        new Chart(ctx, {
                            type: 'line',
                            data: {
                                labels: ord.map(e => formatearFecha(e.fechaEvaluacion)),
                                datasets: [{
                                    label: 'Nota Final',
                                    data: ord.map(e => parseFloat(e.notaFinal)),
                                    borderColor: '#3498db',
                                    backgroundColor: 'rgba(52, 152, 219, 0.15)',
                                    fill: true,
                                    tension: 0.4,
                                    pointBackgroundColor: '#3498db',
                                    pointBorderColor: 'white',
                                    pointBorderWidth: 2,
                                    pointRadius: 4,
                                    pointHoverRadius: 6
                                }]
                            },
                            options: {
                                responsive: true,
                                maintainAspectRatio: false,
                                plugins: {
                                    legend: { display: false },
                                    tooltip: { callbacks: { label: (ctx) => 'Nota: ' + ctx.parsed.y } }
                                },
                                scales: {
                                    y: { beginAtZero: true, max: 100, ticks: { stepSize: 20, font: { size: 10 } }, grid: { color: 'rgba(0,0,0,0.05)' } },
                                    x: { grid: { display: false }, ticks: { font: { size: 9 } } }
                                }
                            }
                        });
                    }

                    const s = document.createElement('style');
                    s.id = styleId;
                    s.textContent = `
                        #historialTabs .nav-link { color: #7f8c8d; background: transparent; }
                        #historialTabs .nav-link:hover { color: #2c3e50; background: rgba(52, 152, 219, 0.05); }
                        #historialTabs .nav-link.active { color: #2c3e50; background: white; box-shadow: 0 2px 8px rgba(0,0,0,0.08); border-bottom: none; }
                        .swal2-popup { border-radius: 16px !important; padding: 20px !important; }
                        .swal2-close { color: white !important; opacity: 0.6; transition: all 0.3s; background: rgba(255,255,255,0.1); border-radius: 50%; width: 30px; height: 30px; display: flex; align-items: center; justify-content: center; font-size: 20px; }
                        .swal2-close:hover { opacity: 1; background: rgba(255,255,255,0.2); }
                        .swal2-close:focus { box-shadow: none; }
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
