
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

        let datos = { activos: [], ingresos: [], egresos: [], ausencias: [], disciplina: [], evaluaciones: [], incidentes: [] };
        let colaboradoresActivos = [];
        let colaboradoresEgresos = [];
        let ausencias = [];
        let disciplina = [];
        let evaluaciones = [];
        let incidentes = [];
        let solicitudesPermisos = [];
        let estadoContrasenasPorId = {};
        let estadoContrasenasCargado = false;
        let solicitudContrasenasSeq = 0;

        function normalizarIdentidadClave(identidad) {
            const digits = String(identidad || '').replace(/\D/g, '');
            if (digits) return digits;
            return String(identidad || '').trim().toLowerCase();
        }

        $(document).ready(async function() {
            await cargarYRenderizar();

            $('#buscador-activos').on('input', filtrarActivos);
            $('#btn-refrescar-local').on('click', () => cargarYRenderizar(true));
            $('#btn-lista-asistencia-pdf').on('click', abrirModalListaAsistencia);

            $(document).on('click', '.btn-contacto', function(e) {
                e.stopPropagation();
                mostrarContactos($(this).attr('data-identidad'));
            });
            $(document).on('click', '.btn-historial', function(e) {
                e.stopPropagation();
                mostrarDetalleColaboradorCompleto($(this).attr('data-identidad'), false);
            });
            $(document).on('click', '.btn-edit', function(e) {
                e.stopPropagation();
                if (!isAdminMode()) return;
                editarColaborador($(this).attr('data-identidad'));
            });
            $(document).on('click', '.btn-reset-pwd', function(e) {
                e.stopPropagation();
                if (!isAdminMode() || $(this).prop('disabled')) return;
                reiniciarContrasenaColaborador($(this).attr('data-identidad'));
            });
            $(document).on('click', '.btn-delete', function(e) {
                e.stopPropagation();
                if (!isAdminMode()) return;
                eliminarColaborador($(this).attr('data-identidad'));
            });

            if (syncChannel) {
                syncChannel.onmessage = cargarYRenderizar;
            }

            window.addEventListener('message', (event) => {
                if (event.data && event.data.tipo === 'PB_DB_EVENT') {
                    cargarYRenderizar();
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

        async function cargarPermisosCache() {
            const permCache = await PB_DB.obtenerCache('permisos');
            if (permCache && permCache.datos) {
                solicitudesPermisos = permCache.datos;
            } else if (navigator.onLine) {
                try {
                    const _pAct = (window.PB_PERFILES && typeof window.PB_PERFILES.obtenerActivo === 'function') ? window.PB_PERFILES.obtenerActivo() : null;
                    const _pUrl = (typeof obtenerUrlServidorGlobal === 'function' ? obtenerUrlServidorGlobal() : PERMISOS_GESTION_URL) + '?accion=obtener_permisos&perfilId=' + encodeURIComponent((_pAct && _pAct.id) || '') + '&spreadsheetId=' + encodeURIComponent((_pAct && _pAct.spreadsheetId) || '') + '&t=' + Date.now();
                    const resp = await fetch(_pUrl, {
                        credentials: 'omit', redirect: 'follow', cache: 'no-store'
                    });
                    const data = await resp.json();
                    if (data && data.success) {
                        solicitudesPermisos = (data.permisos || data.solicitudes || []);
                        await PB_DB.guardarCache('permisos', solicitudesPermisos);
                    }
                } catch (e) {}
            }
        }

        function actualizarBotonesContrasenaEnDOM() {
            if (!isAdminMode()) return;
            $('#grid-activos .btn-reset-pwd').each(function() {
                const $btn = $(this);
                const clave = normalizarIdentidadClave($btn.attr('data-identidad'));
                const tienePwd = Boolean(clave && estadoContrasenasPorId[clave] === true);
                if (tienePwd) {
                    $btn.removeClass('btn-secondary').addClass('btn-info text-white');
                    $btn.prop('disabled', false);
                    $btn.attr('title', 'Tiene acceso activo · Clic para reiniciar contraseña de Gestión y Bienestar');
                } else {
                    $btn.removeClass('btn-info text-white').addClass('btn-secondary');
                    $btn.prop('disabled', true);
                    $btn.attr('title', estadoContrasenasCargado
                        ? 'Sin contraseña creada aún en Gestión y Bienestar'
                        : (navigator.onLine ? 'Verificando acceso de Gestión y Bienestar...' : 'Sin conexión para verificar acceso'));
                }
            });
        }

        async function sincronizarEstadoContrasenas(forzar = false) {
            if (!isAdminMode()) return;
            const geFb = window.PB_GE_FB || (window.parent && window.parent !== window ? window.parent.PB_GE_FB : null);
            const perfilActivo = (window.PB_PERFILES && typeof window.PB_PERFILES.obtenerActivo === 'function')
                ? window.PB_PERFILES.obtenerActivo()
                : (typeof obtenerPerfilActivoSeguro === 'function' ? obtenerPerfilActivoSeguro() : null);

            if (!perfilActivo || !perfilActivo.id) return;

            const cacheKey = 'accesos_contrasenas_' + perfilActivo.id;
            try {
                const cached = await PB_DB.obtenerCache(cacheKey);
                if (cached && cached.datos && typeof cached.datos === 'object') {
                    estadoContrasenasPorId = { ...cached.datos };
                    estadoContrasenasCargado = true;
                    actualizarBotonesContrasenaEnDOM();
                }
            } catch (e) {}

            if (!navigator.onLine || !geFb || typeof geFb.obtenerEstadoContrasenasBienestarFirestore !== 'function') {
                return;
            }

            const seq = ++solicitudContrasenasSeq;
            try {
                const res = await geFb.obtenerEstadoContrasenasBienestarFirestore(perfilActivo, colaboradoresActivos, { forzar });
                if (seq !== solicitudContrasenasSeq) return;
                if (res && res.cargado && res.porIdentidad && typeof res.porIdentidad === 'object') {
                    estadoContrasenasPorId = { ...res.porIdentidad };
                    estadoContrasenasCargado = true;
                    actualizarBotonesContrasenaEnDOM();
                    try { await PB_DB.guardarCache(cacheKey, estadoContrasenasPorId); } catch (e) {}
                }
            } catch (err) {
                console.warn('No se pudo consultar el estado de contraseñas:', err && err.message ? err.message : err);
            }
        }

        async function cargarYRenderizar(forzarContrasenas = false) {
            datos = await PB_DB.obtenerDatosPrincipales();
            colaboradoresActivos = datos.activos || [];
            colaboradoresEgresos = datos.egresos || [];
            ausencias = datos.ausencias || [];
            disciplina = datos.disciplina || [];
            evaluaciones = datos.evaluaciones || [];
            incidentes = datos.incidentes || [];
            await cargarPermisosCache();

            mostrarColaboradoresActivos();
            filtrarActivos();
            sincronizarEstadoContrasenas(forzarContrasenas === true);
        }

        function mostrarColaboradoresActivos() {
            const gridActivosContainer = $('#grid-activos').empty();
            const colaboradoresOrdenados = [...colaboradoresActivos].sort((a, b) => a.nombre.localeCompare(b.nombre));
            const esAdmin = isAdminMode();
            $('#conteo-activos').text(colaboradoresOrdenados.length);

            if (colaboradoresOrdenados.length === 0) {
                gridActivosContainer.html('<div class="col-12 text-center text-muted py-5">No hay colaboradores activos registrados.</div>');
                return;
            }

            colaboradoresOrdenados.forEach((col) => {
                const movil = (col.movil !== undefined && col.movil !== null) ? String(col.movil).trim() : '';
                const contactoEmergencia = (col.contactoEmergencia !== undefined && col.contactoEmergencia !== null) ? String(col.contactoEmergencia).trim() : '';
                const movilEmergencia = (col.movilEmergencia !== undefined && col.movilEmergencia !== null) ? String(col.movilEmergencia).trim() : '';

                const tieneContacto = movil !== '' || contactoEmergencia !== '' || movilEmergencia !== '';
                const botonContactoClase = tieneContacto ? 'btn-primary' : 'btn-secondary';
                const botonContactoDisabled = tieneContacto ? '' : 'disabled';
                const botonContactoTitulo = tieneContacto ? 'Ver Contactos' : 'Sin información de contacto';

                const claveId = normalizarIdentidadClave(col.identidad);
                const tieneContrasena = Boolean(claveId && estadoContrasenasPorId[claveId] === true);
                const botonPwdClase = tieneContrasena ? 'btn-info text-white' : 'btn-secondary';
                const botonPwdDisabled = tieneContrasena ? '' : 'disabled';
                const botonPwdTitulo = tieneContrasena
                    ? 'Tiene acceso activo · Clic para reiniciar contraseña de Gestión y Bienestar'
                    : (estadoContrasenasCargado
                        ? 'Sin contraseña creada aún en Gestión y Bienestar'
                        : (navigator.onLine ? 'Verificando acceso de Gestión y Bienestar...' : 'Sin conexión para verificar acceso'));

                const fotoHtml = col.fotoUrl
                    ? `<img loading="lazy" decoding="async" src="${col.fotoUrl}" alt="${col.nombre}" style="cursor: pointer;" onerror="this.parentElement.innerHTML = '<i class=\\'fas fa-user-circle\\' style=\\'cursor: pointer;\\'></i>';">`
                    : `<i class="fas fa-user-circle" style="cursor: pointer;"></i>`;

                const badgePend = (esAdmin && col._pendienteSync)
                    ? `<div class="mb-1"><span class="badge-offline-pending"><i class="fas fa-clock me-1"></i>Pendiente Sync</span></div>`
                    : '';

                const botonesAdmin = esAdmin
                    ? `<button class="btn btn-warning btn-sm btn-action btn-edit" data-identidad="${col.identidad}" title="Editar"><i class="fas fa-edit"></i></button>
                       <button class="btn ${botonPwdClase} btn-sm btn-action btn-reset-pwd" data-identidad="${col.identidad}" title="${botonPwdTitulo}" ${botonPwdDisabled}><i class="fas fa-key"></i></button>
                       <button class="btn btn-danger btn-sm btn-action btn-delete" data-identidad="${col.identidad}" title="Eliminar"><i class="fas fa-trash"></i></button>`
                    : '';

                gridActivosContainer.append(`
                    <div class="col-lg-2 col-md-3 col-sm-4 col-6 empleado-card-grid-item" data-identidad="${col.identidad}">
                        <div class="empleado-card-mini">
                            <div class="img-container" style="cursor: pointer;"
                                 onclick="mostrarFotoPorIdentidad('${col.identidad}')"
                                 ondblclick="mostrarFotoCompletaPorIdentidad('${col.identidad}')">
                                ${fotoHtml}
                            </div>
                            <h6>${col.nombre}</h6>
                            <p>${col.identidad}</p>
                            ${badgePend}
                            <div class="actions">
                                <button class="btn btn-secondary btn-sm btn-action btn-historial" data-identidad="${col.identidad}" title="Ver Historial"><i class="fas fa-history"></i></button>
                                <button class="btn ${botonContactoClase} btn-sm btn-action btn-contacto"
                                        data-identidad="${col.identidad}"
                                        title="${botonContactoTitulo}"
                                        ${botonContactoDisabled}>
                                    <i class="fas fa-phone-alt"></i>
                                </button>
                                ${botonesAdmin}
                            </div>
                        </div>
                    </div>`);
            });
        }

        function filtrarActivos() {
            const texto = $('#buscador-activos').val().toLowerCase();
            if (!texto) {
                $('#grid-activos .empleado-card-grid-item').show();
                return;
            }
            $('#grid-activos .empleado-card-grid-item').each(function() {
                const $item = $(this);
                const nombre = $item.find('h6').text().toLowerCase();
                const identidad = $item.find('p').text().toLowerCase();
                $item.toggle(nombre.includes(texto) || identidad.includes(texto));
            });
        }

        async function reiniciarContrasenaColaborador(identidad) {
            if (!isAdminMode()) return;
            const col = colaboradoresActivos.find(c => c.identidad === identidad);
            if (!col) return;

            if (!navigator.onLine) {
                Swal.fire({
                    icon: 'warning',
                    title: 'Sin conexión',
                    text: 'Necesitas conexión a internet para reiniciar la contraseña del colaborador.'
                });
                return;
            }

            const conf = await Swal.fire({
                title: 'Reiniciar contraseña',
                icon: 'question',
                html: `<div class="text-start small">
                    <p class="mb-2">¿Deseas reiniciar la contraseña de acceso a <strong>Gestión y Bienestar</strong> para:</p>
                    <div class="p-2 border rounded bg-light mb-2">
                        <div class="fw-bold">${escaparHtml(col.nombre)}</div>
                        <div class="text-muted">Identidad: ${escaparHtml(col.identidad)}</div>
                    </div>
                    <p class="mb-0 text-muted">La próxima vez que ingrese con su identidad, el portal le pedirá crear una contraseña nueva automáticamente.</p>
                </div>`,
                showCancelButton: true,
                confirmButtonText: '<i class="fas fa-key me-1"></i>Sí, reiniciar',
                cancelButtonText: 'Cancelar',
                confirmButtonColor: '#0ea5e9'
            });
            if (!conf.isConfirmed) return;

            const geFb = window.PB_GE_FB || (window.parent && window.parent !== window ? window.parent.PB_GE_FB : null);
            const perfilActivo = (window.PB_PERFILES && typeof window.PB_PERFILES.obtenerActivo === 'function')
                ? window.PB_PERFILES.obtenerActivo()
                : (typeof obtenerPerfilActivoSeguro === 'function' ? obtenerPerfilActivoSeguro() : null);

            if (!geFb || typeof geFb.reiniciarContrasenaBienestarFirestore !== 'function') {
                Swal.fire({ icon: 'error', title: 'No disponible', text: 'El servicio de Firebase no está listo. Recarga la página e intenta nuevamente.' });
                return;
            }
            if (!perfilActivo || !perfilActivo.id) {
                Swal.fire({ icon: 'warning', title: 'Sin perfil activo', text: 'Selecciona un proyecto primero.' });
                return;
            }

            $('#overlay').css('display', 'flex');
            try {
                await geFb.reiniciarContrasenaBienestarFirestore(perfilActivo, col);
                const claveCol = normalizarIdentidadClave(col.identidad);
                if (claveCol) {
                    estadoContrasenasPorId[claveCol] = false;
                    estadoContrasenasCargado = true;
                    actualizarBotonesContrasenaEnDOM();
                    try { await PB_DB.guardarCache('accesos_contrasenas_' + perfilActivo.id, estadoContrasenasPorId); } catch (e) {}
                }
                $('#overlay').hide();
                Swal.fire({
                    icon: 'success',
                    title: 'Contraseña reiniciada',
                    text: `${col.nombre} podrá crear una nueva contraseña en su próximo ingreso a Gestión y Bienestar.`,
                    confirmButtonText: 'Entendido'
                });
            } catch (err) {
                $('#overlay').hide();
                Swal.fire({
                    icon: 'error',
                    title: 'No se pudo reiniciar',
                    text: (err && err.message) || 'Ocurrió un error al reiniciar la contraseña.'
                });
            }
        }

        // ==================== VISOR DE FOTOS PANTALLA COMPLETA (ZOOM, GIRO Y GALERÍA) ====================
        function abrirVisorFotos(listaFotos, indiceInicial = 0, titulo = 'Foto del Colaborador') {
            if (window.PibrisaUI && typeof window.PibrisaUI.openPhotoViewer === 'function') {
                window.PibrisaUI.openPhotoViewer(listaFotos, indiceInicial, titulo, { icon: 'fas fa-user-circle' });
            }
        }

        // ==================== 1. VISTA PREVIA DE FOTO ====================
        function mostrarFotoPorIdentidad(identidad) {
            const colaborador = colaboradoresActivos.find(col => col.identidad === identidad);
            if (colaborador) mostrarFoto(colaborador);
        }

        function mostrarFotoCompletaPorIdentidad(identidad) {
            const colaborador = colaboradoresActivos.find(col => col.identidad === identidad);
            if (colaborador) mostrarFotoCompleta(colaborador);
        }

        function mostrarFoto(colaborador) {
            const esEgresado = colaboradoresEgresos.some(c => c.identidad === colaborador.identidad);
            const tieneFoto = colaborador.fotoUrl && colaborador.fotoUrl.trim() !== '';
            const isMobile = window.innerWidth < 576;

            const estadoColor = esEgresado ? '#e74c3c' : '#2ecc71';
            const estadoBg = esEgresado ? 'rgba(231, 76, 60, 0.1)' : 'rgba(46, 204, 113, 0.1)';
            const estadoIcono = esEgresado ? 'fa-user-slash' : 'fa-user-check';

            let fotoHtml = '';
            if (tieneFoto) {
                const nombreEscapado = colaborador.nombre.replace(/'/g, "\\'");
                const urlEscapada = colaborador.fotoUrl.replace(/'/g, "\\'");
                fotoHtml = `
                    <div style="position: relative; display: inline-block; width: 100%; max-width: 500px; margin: 0 auto;">
                        <img src="${colaborador.fotoUrl}" alt="${colaborador.nombre}"
                             style="width: 100%; height: auto; max-height: 60vh; border-radius: 16px;
                                    box-shadow: 0 20px 60px rgba(0,0,0,0.3); border: 4px solid rgba(255,255,255,0.1);
                                    object-fit: contain; display: block;"
                             onerror="this.onerror=null; this.style.display='none'; this.parentElement.querySelector('.error-fallback').style.display='flex';" loading="lazy" decoding="async">
                        <button onclick="abrirFotoCompletaSimple('${urlEscapada}', '${nombreEscapado}')"
                                style="position: absolute; top: 12px; right: 12px;
                                       background: rgba(0,0,0,0.6); border: 1px solid rgba(255,255,255,0.2);
                                       color: white; padding: 8px 10px; border-radius: 50%;
                                       font-size: 0.9rem; cursor: pointer; transition: all 0.3s;
                                       display: flex; align-items: center; justify-content: center;
                                       backdrop-filter: blur(8px); width: 38px; height: 38px;"
                                onmouseover="this.style.background='rgba(255,255,255,0.2)'; this.style.transform='scale(1.1)';"
                                onmouseout="this.style.background='rgba(0,0,0,0.6)'; this.style.transform='scale(1)';"
                                title="Ver en pantalla completa">
                            <i class="fas fa-expand" style="font-size: 0.9rem;"></i>
                        </button>
                        <div class="error-fallback" style="display: none; flex-direction: column; align-items: center; justify-content: center; padding: 40px; background: #f8f9fa; border-radius: 16px; min-height: 250px;">
                            <i class="fas fa-user-circle" style="font-size: 80px; color: #bdc3c7; margin-bottom: 15px;"></i>
                            <p style="color: #7f8c8d; font-size: 1.1rem;">No se pudo cargar la imagen</p>
                        </div>
                    </div>`;
            } else {
                fotoHtml = `
                    <div style="display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 40px; background: #f8f9fa; border-radius: 16px; min-height: 200px;">
                        <i class="fas fa-user-circle" style="font-size: 80px; color: #bdc3c7; margin-bottom: 12px;"></i>
                        <p style="color: #7f8c8d; font-size: 1rem;">No hay foto disponible</p>
                        <p style="color: #95a5a6; font-size: 0.8rem; margin-top: 3px;">El colaborador no tiene una foto registrada</p>
                    </div>`;
            }

            let edad = '';
            if (colaborador.fechaNacimiento) {
                const edadCalculada = calcularEdad(colaborador.fechaNacimiento);
                if (edadCalculada !== null) edad = edadCalculada;
            }
            const fechaInicio = colaborador.fechaInicio ? formatearFecha(colaborador.fechaInicio) : '';

            const modalHtml = `
                <div style="font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; padding: 0; overflow: hidden; background: #1a1a2e; border-radius: 16px; box-shadow: 0 20px 60px rgba(0,0,0,0.5);">
                    <div style="background: linear-gradient(135deg, #1a1a2e, #16213e, #0f3460); border-radius: 16px 16px 0 0; padding: ${isMobile ? '12px 16px' : '16px 22px'}; color: white; position: relative; overflow: hidden;">
                        <div style="position: absolute; top: -50%; right: -20%; width: 150px; height: 150px; background: radial-gradient(circle, rgba(52, 152, 219, 0.1) 0%, transparent 70%); border-radius: 50%;"></div>
                        <div style="position: absolute; bottom: -40%; left: -10%; width: 130px; height: 130px; background: radial-gradient(circle, rgba(46, 204, 113, 0.08) 0%, transparent 70%); border-radius: 50%;"></div>

                        <div style="display: flex; align-items: center; gap: ${isMobile ? '10px' : '15px'}; flex-wrap: wrap; position: relative; z-index: 1; justify-content: flex-start;">
                            <div style="flex-shrink: 0;">
                                <div style="width: ${isMobile ? '38px' : '44px'}; height: ${isMobile ? '38px' : '44px'}; background: ${estadoBg}; border-radius: 50%; display: flex; align-items: center; justify-content: center; border: 2px solid ${estadoColor};">
                                    <i class="fas ${estadoIcono}" style="font-size: ${isMobile ? '16px' : '20px'}; color: ${estadoColor};"></i>
                                </div>
                            </div>

                            <div style="flex: 1; min-width: 100px; text-align: left;">
                                <h3 style="margin: 0; font-weight: 700; font-size: ${isMobile ? '0.95rem' : '1.1rem'}; letter-spacing: -0.5px; background: linear-gradient(135deg, #fff, #a8d8ea); -webkit-background-clip: text; -webkit-text-fill-color: transparent; background-clip: text; text-align: left;">
                                    ${colaborador.nombre}
                                </h3>
                                <div style="margin-top: 3px; display: flex; flex-wrap: wrap; gap: 3px; justify-content: flex-start;">
                                    <span class="badge" style="background: rgba(255,255,255,0.12); padding: 2px 8px; font-size: 0.6rem;">
                                        <i class="fas fa-id-card me-1"></i>${colaborador.identidad}
                                    </span>
                                    ${fechaInicio ? `<span class="badge" style="background: rgba(46, 204, 113, 0.15); color: #2ecc71; border: 1px solid #2ecc71; padding: 2px 8px; font-size: 0.6rem;">
                                        <i class="fas fa-calendar-plus me-1"></i>${fechaInicio}
                                    </span>` : ''}
                                    ${esEgresado && colaborador.fechaEgreso ? `<span class="badge" style="background: rgba(231, 76, 60, 0.15); color: #e74c3c; border: 1px solid #e74c3c; padding: 2px 8px; font-size: 0.55rem;">
                                        <i class="fas fa-arrow-right me-1"></i>${formatearFecha(colaborador.fechaEgreso)}
                                    </span>` : ''}
                                    ${edad ? `<span class="badge" style="background: rgba(241, 196, 15, 0.2); padding: 2px 8px; font-size: 0.6rem;">
                                        <i class="fas fa-birthday-cake me-1"></i>${edad} años
                                    </span>` : ''}
                                </div>
                            </div>
                        </div>
                    </div>

                    <div style="padding: ${isMobile ? '5px 0' : '10px 0'}; text-align: center; background: #0a0a0a; border-radius: 0 0 16px 16px; overflow: hidden;">
                        ${fotoHtml}
                    </div>
                </div>`;

            Swal.fire({
                title: null,
                html: modalHtml,
                width: window.innerWidth < 576 ? '95%' : '550px',
                showCloseButton: true,
                showConfirmButton: false,
                background: 'transparent',
                backdrop: 'rgba(0, 0, 0, 0.8)',
                customClass: {
                    popup: 'pb-swal-photo-popup animated fadeInDown',
                    closeButton: 'btn-close-white'
                },
                didOpen: () => {
                    window.abrirFotoCompletaSimple = function(url, nombre) {
                        abrirVisorFotos([url], 0, nombre || 'Foto del Colaborador');
                    };
                },
                willClose: () => {
                    delete window.abrirFotoCompletaSimple;
                }
            });
        }

        function mostrarFotoCompleta(colaborador) {
            if (!colaborador.fotoUrl || colaborador.fotoUrl.trim() === '') {
                mostrarFoto(colaborador);
                return;
            }
            abrirVisorFotos([colaborador.fotoUrl], 0, colaborador.nombre || 'Foto del Colaborador');
        }

        // ==================== 2. HISTORIAL COMPLETO (CON PESTAÑA PERMISOS APROBADOS) ====================
        function mostrarDetalleColaboradorCompleto(identidad, esEgresado = false) {
            const colaborador = esEgresado
                ? colaboradoresEgresos.find(c => c.identidad === identidad)
                : colaboradoresActivos.find(c => c.identidad === identidad);

            if (!colaborador) return;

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
                                ${a.cubiertaPorComodin ? `<span class="badge bg-success ms-1" style="font-size: 0.65rem;"><i class="fas fa-user-shield me-1"></i>Cubierta${a.comodinNombre ? ': ' + escaparHtml(a.comodinNombre) : ''}</span>` : ''}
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
                                    <span class="badge" style="background: rgba(46, 204, 113, 0.15); color: #2ecc71; border: 1px solid #2ecc71; padding: 3px 10px; font-size: 0.65rem;">
                                        <i class="fas fa-calendar-plus me-1"></i>${formatearFecha(colaborador.fechaInicio)}
                                    </span>
                                    ${!esEgresado ? `<span class="badge" style="background: rgba(52, 152, 219, 0.2); color: #a8d8ea; border: 1px solid rgba(52, 152, 219, 0.6); padding: 3px 10px; font-size: 0.65rem;">
                                        <i class="fas fa-file-signature me-1"></i>Contrato: ${duracion}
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

            const styleId = 'historial-modal-style-' + Date.now();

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
                        const ordenadas = [...historialEvaluaciones].sort((a,b) => new Date(a.fechaEvaluacion) - new Date(b.fechaEvaluacion));
                        new Chart(ctx, {
                            type: 'line',
                            data: {
                                labels: ordenadas.map(e => formatearFecha(e.fechaEvaluacion)),
                                datasets: [{
                                    label: 'Nota Final',
                                    data: ordenadas.map(e => parseFloat(e.notaFinal)),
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

                    const style = document.createElement('style');
                    style.id = styleId;
                    style.textContent = `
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
                    document.head.appendChild(style);
                },
                willClose: () => {
                    const el = document.getElementById(styleId);
                    if (el) el.remove();
                }
            });
        }

        // ==================== 3. CONTACTOS ====================
        function mostrarContactos(identidad) {
            const colaborador = colaboradoresActivos.find(col => col.identidad === identidad);
            if (!colaborador) {
                Swal.fire('Error', 'No se encontró el colaborador.', 'error');
                return;
            }

            const movil = (colaborador.movil !== undefined && colaborador.movil !== null) ? String(colaborador.movil).trim() : '';
            const contactoEmergencia = (colaborador.contactoEmergencia !== undefined && colaborador.contactoEmergencia !== null) ? String(colaborador.contactoEmergencia).trim() : '';
            const movilEmergencia = (colaborador.movilEmergencia !== undefined && colaborador.movilEmergencia !== null) ? String(colaborador.movilEmergencia).trim() : '';

            const limpiarNumero = (num) => (!num ? '' : num.replace(/[\s-]/g, ''));
            const movilLimpio = limpiarNumero(movil);
            const movilEmergenciaLimpio = limpiarNumero(movilEmergencia);
            const generarEnlaceWhatsApp = (num, msg) => (!num ? '#' : `https://wa.me/504${num}?text=${encodeURIComponent(msg)}`);

            const fotoSrc = colaborador.fotoUrl || `https://ui-avatars.com/api/?name=${colaborador.nombre.replace(/\s/g, "+")}&background=3498db&color=fff&size=200`;
            const isMobile = window.innerWidth < 576;
            const fotoSize = isMobile ? '80px' : '100px';
            const nombreSize = isMobile ? '1.2rem' : '1.5rem';

            let contenidoHtml = `
                <div style="font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; padding: 0;">
                    <div style="background: linear-gradient(135deg, #1a1a2e, #16213e, #0f3460); border-radius: 16px; padding: ${isMobile ? '20px' : '25px 30px'}; margin: -20px -25px 20px -25px; color: white; position: relative; overflow: hidden; box-shadow: 0 10px 40px rgba(0,0,0,0.2);">
                        <div style="position: absolute; top: -50%; right: -20%; width: 200px; height: 200px; background: radial-gradient(circle, rgba(52, 152, 219, 0.1) 0%, transparent 70%); border-radius: 50%;"></div>
                        <div style="position: absolute; bottom: -40%; left: -10%; width: 180px; height: 180px; background: radial-gradient(circle, rgba(46, 204, 113, 0.08) 0%, transparent 70%); border-radius: 50%;"></div>

                        <div style="display: flex; align-items: center; gap: 20px; flex-wrap: wrap; position: relative; z-index: 1; justify-content: flex-start;">
                            <div style="position: relative; flex-shrink: 0;">
                                <div style="position: absolute; inset: -3px; background: linear-gradient(135deg, #3498db, #2ecc71); border-radius: 50%; padding: 3px; box-shadow: 0 0 25px rgba(52,152,219,0.3);">
                                    <div style="width: 100%; height: 100%; border-radius: 50%; background: #1a1a2e;"></div>
                                </div>
                                <img src="${fotoSrc}"
                                     style="width: ${fotoSize}; height: ${fotoSize}; border-radius: 50%; object-fit: cover; border: 2px solid rgba(255,255,255,0.15); position: relative; z-index: 1;"
                                     onerror="this.src='https://ui-avatars.com/api/?name=${colaborador.nombre.replace(/\s/g, "+")}&background=3498db&color=fff&size=200&font-size=0.5'" loading="lazy" decoding="async">
                                <div style="position: absolute; bottom: 0px; right: 0px; background: #2ecc71; border-radius: 50%; width: 26px; height: 26px; display: flex; align-items: center; justify-content: center; border: 2px solid white; z-index: 2; box-shadow: 0 2px 8px rgba(0,0,0,0.3);">
                                    <i class="fas fa-phone" style="font-size: 11px; color: white;"></i>
                                </div>
                            </div>

                            <div style="flex: 1; min-width: 150px; text-align: left;">
                                <h3 style="margin: 0; font-weight: 700; font-size: ${nombreSize}; letter-spacing: -0.5px; background: linear-gradient(135deg, #fff, #a8d8ea); -webkit-background-clip: text; -webkit-text-fill-color: transparent; background-clip: text; text-align: left;">
                                    ${colaborador.nombre}
                                </h3>
                                <div style="margin-top: 5px; display: flex; flex-wrap: wrap; gap: 4px; justify-content: flex-start;">
                                    <span class="badge" style="background: rgba(255,255,255,0.12); padding: 3px 12px; font-size: 0.7rem;">
                                        <i class="fas fa-id-card me-1"></i>${colaborador.identidad}
                                    </span>
                                    ${colaborador.sexo ? `<span class="badge" style="background: ${colaborador.sexo === 'Masculino' ? 'rgba(52, 152, 219, 0.25)' : 'rgba(231, 76, 60, 0.25)'}; padding: 3px 12px; font-size: 0.7rem;">
                                        <i class="fas ${colaborador.sexo === 'Masculino' ? 'fa-mars' : 'fa-venus'} me-1"></i>${colaborador.sexo}
                                    </span>` : ''}
                                    <span class="badge" style="background: rgba(46, 204, 113, 0.15); color: #2ecc71; border: 1px solid #2ecc71; padding: 3px 12px; font-size: 0.7rem;">
                                        <i class="fas fa-user-check me-1"></i>Activo
                                    </span>
                                </div>
                            </div>
                        </div>
                    </div>

                    <div style="padding: 5px 0;">
                        <div style="margin-bottom: 16px; text-align: left;">`;

            if (movil !== '') {
                contenidoHtml += `
                    <div style="display: flex; align-items: center; gap: 12px; padding: 12px 16px; background: #f8f9fa; border-radius: 12px; border-left: 4px solid #3498db; transition: all 0.2s;">
                        <div style="width: 40px; height: 40px; background: rgba(52, 152, 219, 0.12); border-radius: 50%; display: flex; align-items: center; justify-content: center; flex-shrink: 0;">
                            <i class="fas fa-mobile-alt" style="font-size: 18px; color: #3498db;"></i>
                        </div>
                        <div style="flex: 1; min-width: 0;">
                            <div style="font-size: 0.75rem; color: #7f8c8d; text-transform: uppercase; letter-spacing: 0.5px; font-weight: 600;">Móvil Personal</div>
                            <div style="font-weight: 600; font-size: 1rem; color: #2c3e50;">${movil}</div>
                        </div>
                        <div style="display: flex; gap: 6px; flex-shrink: 0;">
                            <a href="tel:${movilLimpio}" class="btn btn-sm" style="background: #2ecc71; color: white; border-radius: 50%; width: 36px; height: 36px; display: flex; align-items: center; justify-content: center; padding: 0; transition: all 0.2s; text-decoration: none;"
                               onmouseover="this.style.transform='scale(1.1)'" onmouseout="this.style.transform='scale(1)'">
                                <i class="fas fa-phone-alt" style="font-size: 14px;"></i>
                            </a>
                            <a href="${generarEnlaceWhatsApp(movilLimpio, `Hola ${colaborador.nombre}, te escribo desde la gestión de empleados.`)}"
                               class="btn btn-sm" style="background: #25D366; color: white; border-radius: 50%; width: 36px; height: 36px; display: flex; align-items: center; justify-content: center; padding: 0; transition: all 0.2s; text-decoration: none;"
                               target="_blank"
                               onmouseover="this.style.transform='scale(1.1)'" onmouseout="this.style.transform='scale(1)'">
                                <i class="fab fa-whatsapp" style="font-size: 16px;"></i>
                            </a>
                        </div>
                    </div>`;
            } else {
                contenidoHtml += `
                    <div style="padding: 12px 16px; background: #f8f9fa; border-radius: 12px; border-left: 4px solid #bdc3c7; display: flex; align-items: center; gap: 12px;">
                        <div style="width: 40px; height: 40px; background: rgba(189, 195, 199, 0.15); border-radius: 50%; display: flex; align-items: center; justify-content: center; flex-shrink: 0;">
                            <i class="fas fa-mobile-alt" style="font-size: 18px; color: #bdc3c7;"></i>
                        </div>
                        <div>
                            <div style="font-size: 0.75rem; color: #7f8c8d; text-transform: uppercase; letter-spacing: 0.5px; font-weight: 600;">Móvil Personal</div>
                            <div style="color: #95a5a6; font-style: italic; font-size: 0.9rem;">No registrado</div>
                        </div>
                    </div>`;
            }
            contenidoHtml += `</div><div style="margin-bottom: 16px; text-align: left;">`;

            if (contactoEmergencia !== '' || movilEmergencia !== '') {
                contenidoHtml += `
                    <div style="padding: 12px 16px; background: #f8f9fa; border-radius: 12px; border-left: 4px solid #e74c3c;">
                        <div style="display: flex; align-items: center; gap: 12px; margin-bottom: ${contactoEmergencia !== '' ? '8px' : '0'};">
                            <div style="width: 40px; height: 40px; background: rgba(231, 76, 60, 0.12); border-radius: 50%; display: flex; align-items: center; justify-content: center; flex-shrink: 0;">
                                <i class="fas fa-shield-alt" style="font-size: 18px; color: #e74c3c;"></i>
                            </div>
                            <div>
                                <div style="font-size: 0.75rem; color: #7f8c8d; text-transform: uppercase; letter-spacing: 0.5px; font-weight: 600;">Contacto de Emergencia</div>
                                ${contactoEmergencia !== '' ? `<div style="font-weight: 600; font-size: 1rem; color: #2c3e50;">${contactoEmergencia}</div>` : ''}
                            </div>
                        </div>
                        ${movilEmergencia !== '' ? `
                        <div style="display: flex; align-items: center; justify-content: space-between; padding-left: 52px; flex-wrap: wrap; gap: 8px;">
                            <div style="font-weight: 500; font-size: 0.95rem; color: #2c3e50;">
                                <i class="fas fa-phone me-2" style="color: #e74c3c;"></i>${movilEmergencia}
                            </div>
                            <div style="display: flex; gap: 6px;">
                                <a href="tel:${movilEmergenciaLimpio}" class="btn btn-sm" style="background: #e74c3c; color: white; border-radius: 50%; width: 34px; height: 34px; display: flex; align-items: center; justify-content: center; padding: 0; transition: all 0.2s; text-decoration: none;"
                                   onmouseover="this.style.transform='scale(1.1)'" onmouseout="this.style.transform='scale(1)'">
                                    <i class="fas fa-phone-alt" style="font-size: 13px;"></i>
                                </a>
                                <a href="${generarEnlaceWhatsApp(movilEmergenciaLimpio, `Hola, es una emergencia relacionada con ${colaborador.nombre}.`)}"
                                   class="btn btn-sm" style="background: #25D366; color: white; border-radius: 50%; width: 34px; height: 34px; display: flex; align-items: center; justify-content: center; padding: 0; transition: all 0.2s; text-decoration: none;"
                                   target="_blank"
                                   onmouseover="this.style.transform='scale(1.1)'" onmouseout="this.style.transform='scale(1)'">
                                    <i class="fab fa-whatsapp" style="font-size: 14px;"></i>
                                </a>
                            </div>
                        </div>` : ''}
                    </div>`;
            } else {
                contenidoHtml += `
                    <div style="padding: 12px 16px; background: #f8f9fa; border-radius: 12px; border-left: 4px solid #bdc3c7; display: flex; align-items: center; gap: 12px;">
                        <div style="width: 40px; height: 40px; background: rgba(189, 195, 199, 0.15); border-radius: 50%; display: flex; align-items: center; justify-content: center; flex-shrink: 0;">
                            <i class="fas fa-shield-alt" style="font-size: 18px; color: #bdc3c7;"></i>
                        </div>
                        <div>
                            <div style="font-size: 0.75rem; color: #7f8c8d; text-transform: uppercase; letter-spacing: 0.5px; font-weight: 600;">Contacto de Emergencia</div>
                            <div style="color: #95a5a6; font-style: italic; font-size: 0.9rem;">No registrado</div>
                        </div>
                    </div>`;
            }
            contenidoHtml += `</div></div></div>`;

            const styleId = 'contact-style-' + Date.now();

            Swal.fire({
                title: null,
                html: contenidoHtml,
                width: window.innerWidth < 576 ? '95%' : '550px',
                showCloseButton: true,
                showConfirmButton: false,
                customClass: {
                    popup: 'animated fadeInDown',
                    closeButton: 'btn-close-white'
                },
                didOpen: () => {
                    const style = document.createElement('style');
                    style.id = styleId;
                    style.textContent = `
                        .swal2-popup { border-radius: 16px !important; padding: 20px !important; }
                        .swal2-close { color: white !important; opacity: 0.6; transition: all 0.3s; background: rgba(255,255,255,0.1); border-radius: 50%; width: 30px; height: 30px; display: flex; align-items: center; justify-content: center; font-size: 20px; }
                        .swal2-close:hover { opacity: 1; background: rgba(255,255,255,0.2); }
                        .swal2-close:focus { box-shadow: none; }
                        @media (max-width: 576px) { .swal2-popup { padding: 15px !important; margin: 10px !important; } }
                    `;
                    document.head.appendChild(style);
                },
                willClose: () => {
                    const el = document.getElementById(styleId);
                    if (el) el.remove();
                }
            });
        }

        // ==================== 4. EDITAR COLABORADOR (OFFLINE) ====================
        function getEditDocRoot(el) {
            if (el && el.ownerDocument) return el.ownerDocument;
            const popup = (typeof Swal !== 'undefined' && typeof Swal.getPopup === 'function') ? Swal.getPopup() : null;
            if (popup && popup.ownerDocument) return popup.ownerDocument;
            return document;
        }

        function abrirVisorFotoEdicion(src) {
            if (!src) return;
            const viewerOpts = {
                icon: 'fas fa-user',
                normalize: false,
                useNativeOverlay: true
            };
            let parentUi = null;
            try {
                if (window.parent && window.parent !== window && window.parent.PibrisaUI && typeof window.parent.PibrisaUI.openPhotoViewer === 'function') {
                    parentUi = window.parent.PibrisaUI;
                }
            } catch (e) {
                // Frame en origen opaco (file://): delegar por postMessage al padre
                try {
                    window.parent.postMessage({
                        tipo: 'PB_OPEN_PHOTO_VIEWER',
                        fotos: [src],
                        indice: 0,
                        titulo: 'Foto del Colaborador',
                        opts: viewerOpts
                    }, '*');
                    return;
                } catch (e2) {}
            }
            const ui = parentUi || window.PibrisaUI;
            if (ui && typeof ui.openPhotoViewer === 'function') {
                ui.openPhotoViewer([src], 0, 'Foto del Colaborador', viewerOpts);
            }
        }

        function renderThumbEdicion(src, targetDoc) {
            const doc = targetDoc || getEditDocRoot();
            const container = doc.getElementById('vista-previa-edicion-container');
            const bloque = doc.getElementById('bloque-editar-foto');
            const avatarHeader = doc.getElementById('editar-avatar-header');
            if (!container) return;
            container.innerHTML = '';
            if (avatarHeader) {
                const fallbackAvatar = avatarHeader.getAttribute('data-fallback-src') || '';
                const avatarSrc = src || fallbackAvatar;
                if (avatarSrc) {
                    avatarHeader.src = avatarSrc;
                    avatarHeader.setAttribute('data-preview-src', src || '');
                }
            }
            if (src) {
                const thumb = doc.createElement('div');
                thumb.className = 'pb-evidencia-thumb';
                const img = doc.createElement('img');
                img.src = src;
                img.alt = 'Foto del colaborador';
                img.loading = 'lazy';
                img.decoding = 'async';
                img.style.cursor = 'pointer';
                img.addEventListener('click', (ev) => {
                    ev.preventDefault();
                    ev.stopPropagation();
                    abrirVisorFotoEdicion(src);
                });
                const btn = doc.createElement('button');
                btn.type = 'button';
                btn.className = 'pb-thumb-remove';
                btn.title = 'Quitar foto';
                btn.innerHTML = '<i class="fas fa-times"></i>';
                btn.addEventListener('click', (ev) => {
                    ev.preventDefault();
                    ev.stopPropagation();
                    quitarVistaPreviaEdicion(btn);
                });
                thumb.appendChild(img);
                thumb.appendChild(btn);
                container.appendChild(thumb);
            }
            if (bloque && window.PibrisaUI && typeof window.PibrisaUI.syncEvidenceBlock === 'function') {
                window.PibrisaUI.syncEvidenceBlock(bloque, src ? 1 : 0);
            }
        }

        function mostrarVistaPreviaEdicion(input) {
            const doc = getEditDocRoot(input);
            const file = (input && input.files && input.files[0]) || (input && input.__pbRemoteFile) || null;
            if (file) {
                const reader = new FileReader();
                reader.onload = e => renderThumbEdicion(e.target.result, doc);
                reader.readAsDataURL(file);
            } else {
                renderThumbEdicion('', doc);
            }
        }

        function quitarVistaPreviaEdicion(btn) {
            const doc = getEditDocRoot(btn);
            const fileInput = doc.getElementById('editar-foto');
            if (fileInput) {
                fileInput.value = '';
                fileInput.__pbRemoteFile = null;
            }
            try {
                if (window.parent && window.parent !== window) {
                    window.parent.postMessage({ tipo: 'PB_SWAL_CLEAR_FILE', targetId: 'editar-foto' }, '*');
                }
            } catch (e) {}
            renderThumbEdicion('', doc);
        }

        function editarColaborador(identidad) {
            if (!isAdminMode()) {
                Swal.fire('Acceso restringido', 'Active el Modo Administrador para editar colaboradores.', 'warning');
                return;
            }

            const colaborador = colaboradoresActivos.find(col => col.identidad === identidad);
            if (!colaborador) {
                Swal.fire('Error', 'No se encontró el colaborador.', 'error');
                return;
            }

            const movil = (colaborador.movil !== undefined && colaborador.movil !== null) ? String(colaborador.movil) : '';
            const contactoEmergencia = (colaborador.contactoEmergencia !== undefined && colaborador.contactoEmergencia !== null) ? String(colaborador.contactoEmergencia) : '';
            const movilEmergencia = (colaborador.movilEmergencia !== undefined && colaborador.movilEmergencia !== null) ? String(colaborador.movilEmergencia) : '';
            const duracionActual = normalizarDuracionContrato(colaborador.duracionContrato);

            const fotoSrc = colaborador.fotoUrl || `https://ui-avatars.com/api/?name=${colaborador.nombre.replace(/\s/g, "+")}&background=3498db&color=fff&size=150`;
            const isMobile = window.innerWidth < 576;

            const labelStyle = 'font-weight: 600; color: #2c3e50; font-size: 0.85rem; margin-bottom: 5px; display: block; text-align: left;';
            const inputStyle = 'width: 100%; padding: 10px 14px; border: 2px solid #e9ecef; border-radius: 10px; font-size: 0.9rem; transition: all 0.3s; background: white; color: #2c3e50;';
            const selectStyle = inputStyle + ' appearance: none; background-image: url("data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'12\' height=\'12\' viewBox=\'0 0 12 12\'%3E%3Cpath fill=\'%23333\' d=\'M6 8L1 3h10z\'/%3E%3C/svg%3E"); background-repeat: no-repeat; background-position: right 14px center;';

            const modalHtml = `
                <div style="font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; padding: 0;">
                    <div style="background: linear-gradient(135deg, #1a1a2e, #16213e, #0f3460); border-radius: 16px; padding: ${isMobile ? '20px' : '25px 30px'}; margin: -20px -25px 25px -25px; color: white; position: relative; overflow: hidden; box-shadow: 0 10px 40px rgba(0,0,0,0.2);">
                        <div style="position: absolute; top: -50%; right: -20%; width: 200px; height: 200px; background: radial-gradient(circle, rgba(52, 152, 219, 0.1) 0%, transparent 70%); border-radius: 50%;"></div>
                        <div style="position: absolute; bottom: -40%; left: -10%; width: 180px; height: 180px; background: radial-gradient(circle, rgba(46, 204, 113, 0.08) 0%, transparent 70%); border-radius: 50%;"></div>

                        <div style="display: flex; align-items: center; gap: 20px; flex-wrap: wrap; position: relative; z-index: 1; justify-content: flex-start;">
                            <div style="position: relative; flex-shrink: 0;">
                                <div style="position: absolute; inset: -3px; background: linear-gradient(135deg, #f39c12, #3498db); border-radius: 50%; padding: 3px; box-shadow: 0 0 25px rgba(52,152,219,0.25);">
                                    <div style="width: 100%; height: 100%; border-radius: 50%; background: #1a1a2e;"></div>
                                </div>
                                <img id="editar-avatar-header"
                                     src="${fotoSrc}"
                                     data-fallback-src="https://ui-avatars.com/api/?name=${colaborador.nombre.replace(/\s/g, "+")}&background=3498db&color=fff&size=150"
                                     data-preview-src="${colaborador.fotoUrl || ''}"
                                     title="Clic para ver foto en pantalla completa"
                                     style="width: ${isMobile ? '70px' : '85px'}; height: ${isMobile ? '70px' : '85px'}; border-radius: 50%; object-fit: cover; border: 2px solid rgba(255,255,255,0.15); position: relative; z-index: 1; cursor: pointer;"
                                     onerror="this.src='https://ui-avatars.com/api/?name=${colaborador.nombre.replace(/\s/g, "+")}&background=3498db&color=fff&size=150&font-size=0.5'" loading="lazy" decoding="async">
                                <div style="position: absolute; bottom: 0px; right: 0px; background: #f39c12; border-radius: 50%; width: 24px; height: 24px; display: flex; align-items: center; justify-content: center; border: 2px solid white; z-index: 2; box-shadow: 0 2px 8px rgba(0,0,0,0.3); pointer-events: none;">
                                    <i class="fas fa-edit" style="font-size: 10px; color: white;"></i>
                                </div>
                            </div>

                            <div style="flex: 1; min-width: 150px; text-align: left;">
                                <h3 style="margin: 0; font-weight: 700; font-size: ${isMobile ? '1.2rem' : '1.4rem'}; letter-spacing: -0.5px; background: linear-gradient(135deg, #fff, #a8d8ea); -webkit-background-clip: text; -webkit-text-fill-color: transparent; background-clip: text; text-align: left;">
                                    ${colaborador.nombre}
                                </h3>
                                <div style="margin-top: 5px; display: flex; flex-wrap: wrap; gap: 4px; justify-content: flex-start;">
                                    <span class="badge" style="background: rgba(255,255,255,0.12); padding: 3px 12px; font-size: 0.7rem;">
                                        <i class="fas fa-id-card me-1"></i>${colaborador.identidad}
                                    </span>
                                    <span class="badge" style="background: rgba(46, 204, 113, 0.15); color: #2ecc71; border: 1px solid #2ecc71; padding: 3px 12px; font-size: 0.7rem;">
                                        <i class="fas fa-user-check me-1"></i>Activo
                                    </span>
                                    <span class="badge" style="background: rgba(255,255,255,0.08); padding: 3px 12px; font-size: 0.65rem;">
                                        <i class="fas fa-calendar-plus me-1"></i>${formatearFecha(colaborador.fechaInicio)}
                                    </span>
                                    <span class="badge" style="background: rgba(52, 152, 219, 0.2); color: #a8d8ea; border: 1px solid rgba(52, 152, 219, 0.6); padding: 3px 12px; font-size: 0.65rem;">
                                        <i class="fas fa-file-signature me-1"></i>${duracionActual}
                                    </span>
                                </div>
                            </div>
                        </div>
                    </div>

                    <form id="form-editar-colaborador" style="padding: 5px 0;">
                        <div style="display: grid; grid-template-columns: ${isMobile ? '1fr' : '1fr 1fr'}; gap: ${isMobile ? '10px' : '15px'}; margin-bottom: 12px;">
                            <div style="text-align: left;">
                                <label class="form-label" style="${labelStyle}">Fecha de Inicio <span style="color: #e74c3c;">*</span></label>
                                <input type="date" class="form-control" id="editar-fecha-inicio" value="${colaborador.fechaInicio}" required
                                       style="${inputStyle}" onfocus="this.style.borderColor='#3498db'; this.style.boxShadow='0 0 0 3px rgba(52, 152, 219, 0.15)';"
                                       onblur="this.style.borderColor='#e9ecef'; this.style.boxShadow='none';">
                            </div>
                            <div style="text-align: left;">
                                <label class="form-label" style="${labelStyle}">Tiempo de Contrato <span style="color: #e74c3c;">*</span></label>
                                <select class="form-select" id="editar-duracion-contrato" required style="${selectStyle}"
                                        onfocus="this.style.borderColor='#3498db'; this.style.boxShadow='0 0 0 3px rgba(52, 152, 219, 0.15)';"
                                        onblur="this.style.borderColor='#e9ecef'; this.style.boxShadow='none';">
                                    <option value="6 meses" ${duracionActual === '6 meses' ? 'selected' : ''}>6 meses</option>
                                    <option value="1 año" ${duracionActual === '1 año' ? 'selected' : ''}>1 año</option>
                                </select>
                            </div>
                        </div>

                        <div style="display: grid; grid-template-columns: ${isMobile ? '1fr' : '1fr 1fr'}; gap: ${isMobile ? '10px' : '15px'}; margin-bottom: 12px;">
                            <div style="text-align: left;">
                                <label class="form-label" style="${labelStyle}">Nombre Completo <span style="color: #e74c3c;">*</span></label>
                                <input type="text" class="form-control" id="editar-nombre" value="${colaborador.nombre}" style="text-transform: uppercase; ${inputStyle}" required
                                       onfocus="this.style.borderColor='#3498db'; this.style.boxShadow='0 0 0 3px rgba(52, 152, 219, 0.15)';"
                                       onblur="this.style.borderColor='#e9ecef'; this.style.boxShadow='none';"
                                       oninput="this.value = this.value.toUpperCase();">
                            </div>
                            <div style="text-align: left;">
                                <label class="form-label" style="${labelStyle}">Identidad <span style="color: #e74c3c;">*</span></label>
                                <input type="text" class="form-control" id="editar-identidad" value="${colaborador.identidad}" pattern="\\d{4}-\\d{4}-\\d{5}" required
                                       style="${inputStyle}" onfocus="this.style.borderColor='#3498db'; this.style.boxShadow='0 0 0 3px rgba(52, 152, 219, 0.15)';"
                                       onblur="this.style.borderColor='#e9ecef'; this.style.boxShadow='none';"
                                       oninput="formatearIdentidad(this);">
                            </div>
                        </div>

                        <div style="display: grid; grid-template-columns: ${isMobile ? '1fr' : '1fr 1fr'}; gap: ${isMobile ? '10px' : '15px'}; margin-bottom: 12px;">
                            <div style="text-align: left;">
                                <label class="form-label" style="${labelStyle}">Fecha de Nacimiento</label>
                                <input type="date" class="form-control" id="editar-fecha-nacimiento" value="${colaborador.fechaNacimiento || ''}"
                                       style="${inputStyle}" onfocus="this.style.borderColor='#3498db'; this.style.boxShadow='0 0 0 3px rgba(52, 152, 219, 0.15)';"
                                       onblur="this.style.borderColor='#e9ecef'; this.style.boxShadow='none';">
                            </div>
                            <div style="text-align: left;">
                                <label class="form-label" style="${labelStyle}">Sexo <span style="color: #e74c3c;">*</span></label>
                                <select class="form-select" id="editar-sexo" required style="${selectStyle}"
                                        onfocus="this.style.borderColor='#3498db'; this.style.boxShadow='0 0 0 3px rgba(52, 152, 219, 0.15)';"
                                        onblur="this.style.borderColor='#e9ecef'; this.style.boxShadow='none';">
                                    <option value="Masculino" ${colaborador.sexo === 'Masculino' ? 'selected' : ''}>Masculino</option>
                                    <option value="Femenino" ${colaborador.sexo === 'Femenino' ? 'selected' : ''}>Femenino</option>
                                </select>
                            </div>
                        </div>

                        <div style="margin-bottom: 12px; text-align: left;">
                            <div class="pb-evidencia-bloque pb-evidencia-compact${colaborador.fotoUrl ? ' has-fotos' : ''}" id="bloque-editar-foto" data-single="true" data-label-add="Adjuntar" data-label-change="Cambiar">
                                <div class="pb-evidencia-header">
                                    <div class="pb-evidencia-header-info">
                                        <span class="pb-evidencia-titulo"><i class="fas fa-camera"></i> Foto del Colaborador</span>
                                        <span class="pb-evidencia-contador${colaborador.fotoUrl ? ' activo' : ''}">${colaborador.fotoUrl ? '1' : '0'}</span>
                                    </div>
                                    <div class="pb-evidencia-header-actions">
                                        <label for="editar-foto" class="pb-evidencia-btn-add" role="button" tabindex="0" style="margin: 0; cursor: pointer;">
                                            <i class="fas fa-plus"></i>
                                            <span>${colaborador.fotoUrl ? 'Cambiar' : 'Adjuntar'}</span>
                                        </label>
                                    </div>
                                </div>
                                <label for="editar-foto" class="pb-evidencia-dropzone" style="display: block; margin: 0; cursor: pointer;">
                                    <i class="fas fa-cloud-upload-alt"></i>
                                    <div class="pb-dz-titulo">Arrastra la foto o haz clic</div>
                                    <div class="pb-dz-subtitulo">JPG, PNG · Máx 5MB</div>
                                </label>
                                <input type="file" id="editar-foto" accept="image/*" style="position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0;">
                                <div id="vista-previa-edicion-container" class="pb-evidencia-grid"></div>
                            </div>
                        </div>

                        <div style="margin: 16px 0 12px 0; border-top: 2px solid #e9ecef; position: relative;">
                            <span class="pb-edit-divider-label" style="position: absolute; top: -11px; left: 16px; background: white; padding: 0 12px; font-size: 0.75rem; font-weight: 600; color: #7f8c8d; text-transform: uppercase; letter-spacing: 0.5px;">
                                <i class="fas fa-phone-alt me-1"></i>Datos de Contacto
                            </span>
                        </div>

                        <div style="margin-bottom: 12px; text-align: left;">
                            <label class="form-label" style="${labelStyle}">Móvil</label>
                            <input type="tel" class="form-control" id="editar-movil" value="${movil}" placeholder="0000-0000" pattern="\\d{4}-\\d{4}" maxlength="9"
                                   style="${inputStyle}" onfocus="this.style.borderColor='#3498db'; this.style.boxShadow='0 0 0 3px rgba(52, 152, 219, 0.15)';"
                                   onblur="this.style.borderColor='#e9ecef'; this.style.boxShadow='none';"
                                   oninput="formatearTelefono(this);">
                        </div>

                        <div style="display: grid; grid-template-columns: ${isMobile ? '1fr' : '1fr 1fr'}; gap: ${isMobile ? '10px' : '15px'}; margin-bottom: 12px;">
                            <div style="text-align: left;">
                                <label class="form-label" style="${labelStyle}">Contacto de Emergencia</label>
                                <input type="text" class="form-control" id="editar-contacto-emergencia" value="${contactoEmergencia}" placeholder="Nombre completo"
                                       style="text-transform: uppercase; ${inputStyle}" onfocus="this.style.borderColor='#3498db'; this.style.boxShadow='0 0 0 3px rgba(52, 152, 219, 0.15)';"
                                       onblur="this.style.borderColor='#e9ecef'; this.style.boxShadow='none';"
                                       oninput="this.value = this.value.toUpperCase();">
                            </div>
                            <div style="text-align: left;">
                                <label class="form-label" style="${labelStyle}">Móvil de Emergencia</label>
                                <input type="tel" class="form-control" id="editar-movil-emergencia" value="${movilEmergencia}" placeholder="0000-0000" pattern="\\d{4}-\\d{4}" maxlength="9"
                                       style="${inputStyle}" onfocus="this.style.borderColor='#3498db'; this.style.boxShadow='0 0 0 3px rgba(52, 152, 219, 0.15)';"
                                       onblur="this.style.borderColor='#e9ecef'; this.style.boxShadow='none';"
                                       oninput="formatearTelefono(this);">
                            </div>
                        </div>
                    </form>
                </div>`;

            const styleId = 'edit-colaborador-style-' + Date.now();

            Swal.fire({
                title: null,
                html: modalHtml,
                width: window.innerWidth < 576 ? '95%' : '650px',
                showCancelButton: true,
                confirmButtonText: 'Guardar Cambios',
                cancelButtonText: 'Cancelar',
                confirmButtonColor: '#2ecc71',
                cancelButtonColor: '#e74c3c',
                customClass: {
                    popup: 'animated fadeInDown pb-edit-colab-popup',
                    closeButton: 'btn-close-white',
                    confirmButton: 'btn-edit-save',
                    cancelButton: 'btn-edit-cancel'
                },
                didOpen: (popupArg) => {
                    const popupDoc = (popupArg && popupArg.ownerDocument) ? popupArg.ownerDocument : document;
                    if (window.PibrisaUI && typeof window.PibrisaUI.ensureEvidenceStyles === 'function') {
                        window.PibrisaUI.ensureEvidenceStyles(popupDoc);
                    }
                    const avatarHeader = popupDoc.getElementById('editar-avatar-header');
                    if (avatarHeader) {
                        avatarHeader.addEventListener('click', (ev) => {
                            ev.preventDefault();
                            ev.stopPropagation();
                            const previewSrc = avatarHeader.getAttribute('data-preview-src') || avatarHeader.src;
                            abrirVisorFotoEdicion(previewSrc);
                        });
                    }
                    const bloqueFoto = popupDoc.getElementById('bloque-editar-foto');
                    const inputFoto = popupDoc.getElementById('editar-foto');
                    if (inputFoto) {
                        inputFoto.addEventListener('change', function() { mostrarVistaPreviaEdicion(this); });
                    }
                    if (bloqueFoto && window.PibrisaUI && typeof window.PibrisaUI.bindEvidenceDropzone === 'function') {
                        window.PibrisaUI.bindEvidenceDropzone(
                            bloqueFoto,
                            (files) => {
                                const file = Array.from(files).find(f => f.type && f.type.startsWith('image/'));
                                if (!file || !inputFoto) return;
                                try {
                                    const dt = new DataTransfer();
                                    dt.items.add(file);
                                    inputFoto.files = dt.files;
                                } catch (_) {}
                                mostrarVistaPreviaEdicion(inputFoto.files && inputFoto.files[0] ? inputFoto : { files: [file], ownerDocument: popupDoc });
                            },
                            null
                        );
                    }
                    if (colaborador.fotoUrl) {
                        renderThumbEdicion(colaborador.fotoUrl, popupDoc);
                    } else if (bloqueFoto && window.PibrisaUI) {
                        window.PibrisaUI.syncEvidenceBlock(bloqueFoto, 0);
                    }
                    const style = document.createElement('style');
                    style.id = styleId;
                    style.textContent = `
                        .pb-edit-colab-popup { border-radius: 16px !important; padding: 20px !important; }
                        .pb-edit-colab-popup .swal2-close { color: white !important; opacity: 0.6; transition: all 0.3s; background: rgba(255,255,255,0.1); border-radius: 50%; width: 30px; height: 30px; display: flex; align-items: center; justify-content: center; font-size: 20px; }
                        .pb-edit-colab-popup .swal2-close:hover { opacity: 1; background: rgba(255,255,255,0.2); }
                        .pb-edit-colab-popup .swal2-close:focus { box-shadow: none; }
                        .pb-edit-colab-popup .btn-edit-save { background: linear-gradient(135deg, #2ecc71, #27ae60) !important; border: none !important; font-weight: 600 !important; padding: 12px 30px !important; border-radius: 50px !important; font-size: 0.95rem !important; box-shadow: 0 4px 15px rgba(46, 204, 113, 0.3) !important; transition: all 0.3s !important; min-width: 140px !important; }
                        .pb-edit-colab-popup .btn-edit-save:hover { transform: translateY(-2px) !important; box-shadow: 0 6px 20px rgba(46, 204, 113, 0.4) !important; }
                        .pb-edit-colab-popup .btn-edit-cancel { background: linear-gradient(135deg, #e74c3c, #c0392b) !important; border: none !important; font-weight: 600 !important; padding: 12px 30px !important; border-radius: 50px !important; font-size: 0.95rem !important; box-shadow: 0 4px 15px rgba(231, 76, 60, 0.3) !important; transition: all 0.3s !important; min-width: 140px !important; }
                        .pb-edit-colab-popup .btn-edit-cancel:hover { transform: translateY(-2px) !important; box-shadow: 0 6px 20px rgba(231, 76, 60, 0.4) !important; }
                        .pb-edit-colab-popup .swal2-actions { gap: 12px !important; }
                        .pb-edit-colab-popup .pb-evidencia-bloque.has-fotos .pb-evidencia-dropzone { display: none !important; }
                        @media (max-width: 576px) {
                            .pb-edit-colab-popup { padding: 15px !important; margin: 10px !important; }
                            .pb-edit-colab-popup .swal2-actions { flex-direction: column !important; gap: 8px !important; }
                            .pb-edit-colab-popup .btn-edit-save, .pb-edit-colab-popup .btn-edit-cancel { width: 100% !important; min-width: unset !important; padding: 12px 20px !important; }
                        }
                    `;
                    document.head.appendChild(style);

                    $('#editar-identidad').on('input', function() {
                        const regex = /^\d{4}-\d{4}-\d{5}$/;
                        if (regex.test(this.value)) {
                            this.style.borderColor = '#2ecc71';
                            this.style.boxShadow = '0 0 0 3px rgba(46, 204, 113, 0.15)';
                        } else if (this.value.length > 0) {
                            this.style.borderColor = '#e74c3c';
                            this.style.boxShadow = '0 0 0 3px rgba(231, 76, 60, 0.15)';
                        }
                    });

                    $('#editar-movil, #editar-movil-emergencia').on('input', function() {
                        const regex = /^\d{4}-\d{4}$/;
                        if (regex.test(this.value) || this.value === '') {
                            this.style.borderColor = '#2ecc71';
                            this.style.boxShadow = '0 0 0 3px rgba(46, 204, 113, 0.15)';
                        } else if (this.value.length > 0) {
                            this.style.borderColor = '#e74c3c';
                            this.style.boxShadow = '0 0 0 3px rgba(231, 76, 60, 0.15)';
                        }
                    });
                },
                preConfirm: () => {
                    const fotoInputEl = $('#editar-foto')[0];
                    const datosEdit = {
                        fechaInicio: $('#editar-fecha-inicio').val(),
                        duracionContrato: normalizarDuracionContrato($('#editar-duracion-contrato').val()),
                        nombre: $('#editar-nombre').val().toUpperCase(),
                        identidad: $('#editar-identidad').val(),
                        fechaNacimiento: $('#editar-fecha-nacimiento').val() || '',
                        sexo: $('#editar-sexo').val(),
                        movil: $('#editar-movil').val() || '',
                        contactoEmergencia: ($('#editar-contacto-emergencia').val() || '').toUpperCase(),
                        movilEmergencia: $('#editar-movil-emergencia').val() || '',
                        foto: (fotoInputEl && fotoInputEl.files && fotoInputEl.files[0]) || (fotoInputEl && fotoInputEl.__pbRemoteFile) || null
                    };

                    if (!datosEdit.fechaInicio || !datosEdit.nombre || !datosEdit.identidad || !datosEdit.sexo) {
                        Swal.showValidationMessage('⚠️ Complete todos los campos obligatorios');
                        return false;
                    }
                    if (!/^\d{4}-\d{4}-\d{5}$/.test(datosEdit.identidad)) {
                        Swal.showValidationMessage('⚠️ Formato de identidad incorrecto. Use: 0000-0000-00000');
                        return false;
                    }
                    if (datosEdit.movil && !/^\d{4}-\d{4}$/.test(datosEdit.movil)) {
                        Swal.showValidationMessage('⚠️ Formato de móvil incorrecto. Use: 0000-0000');
                        return false;
                    }
                    if (datosEdit.movilEmergencia && !/^\d{4}-\d{4}$/.test(datosEdit.movilEmergencia)) {
                        Swal.showValidationMessage('⚠️ Formato de móvil de emergencia incorrecto. Use: 0000-0000');
                        return false;
                    }
                    return datosEdit;
                },
                willClose: () => {
                    const el = document.getElementById(styleId);
                    if (el) el.remove();
                }
            }).then(async (result) => {
                if (!result.isConfirmed) return;
                $('#overlay').css('display', 'flex');

                try {
                    const { foto, ...datosNuevos } = result.value;
                    const { _pendienteSync, ...colOriginalLimpio } = colaborador;
                    const fotos = [];
                    let nuevaFotoUrl = colaborador.fotoUrl || '';

                    if (foto) {
                        const base64 = await archivoABase64(foto);
                        nuevaFotoUrl = `data:${foto.type || 'image/jpeg'};base64,${base64}`;
                        fotos.push({
                            colaborador: JSON.stringify(datosNuevos),
                            archivoBase64: base64,
                            esEdicion: true
                        });
                    }

                    await PB_DB.agregarPendiente({
                    envioId: typeof generarEnvioId === 'function' ? generarEnvioId('col') : ('env_col_' + Date.now()),
                    autorNombre: (typeof obtenerUsuarioActualSup === 'function' ? obtenerUsuarioActualSup().nombre : ''),
                    autorFoto: (typeof obtenerUsuarioActualSup === 'function' ? obtenerUsuarioActualSup().foto : ''),
                        titulo: `Editar Colaborador: ${datosNuevos.nombre}`,
                        detalle: `Identidad: ${datosNuevos.identidad} (${datosNuevos.duracionContrato})`,
                        destino: 'principal',
                        accion: 'editar_colaborador',
                        payload: {
                            colaboradorOriginal: JSON.stringify(colOriginalLimpio),
                            datosNuevos: JSON.stringify(datosNuevos)
                        },
                        fotos
                    });

                    await PB_DB.actualizarDatosPrincipales(cache => {
                        const actualizarLista = (lista) => (lista || []).map(item =>
                            item.identidad === colaborador.identidad && item.nombre === colaborador.nombre
                                ? { ...item, ...datosNuevos, fotoUrl: nuevaFotoUrl, _pendienteSync: true }
                                : item
                        );
                        cache.activos = actualizarLista(cache.activos);
                        cache.ingresos = actualizarLista(cache.ingresos);
                        return cache;
                    });

                    $('#overlay').hide();
                    await cargarYRenderizar();
                    Swal.fire('Guardado', 'Colaborador actualizado localmente y pendiente de sincronizar.', 'success');
                } catch (err) {
                    $('#overlay').hide();
                    Swal.fire('Error', err.message, 'error');
                }
            });
        }

        // ==================== EGRESAR COLABORADOR (OFFLINE) ====================
        function eliminarColaborador(identidad) {
            if (!isAdminMode()) {
                Swal.fire('Acceso restringido', 'Active el Modo Administrador para egresar colaboradores.', 'warning');
                return;
            }

            const colaborador = colaboradoresActivos.find(c => c.identidad === identidad);
            if (!colaborador) return;

            Swal.fire({
                title: '¿Está seguro?',
                text: `¿Desea eliminar a ${colaborador.nombre}?`,
                icon: 'warning',
                showCancelButton: true,
                confirmButtonText: 'Sí, eliminar',
                cancelButtonText: 'No, cancelar'
            }).then((result) => {
                if (result.isConfirmed) {
                    Swal.fire({
                        title: 'Fecha y Razón de Egreso',
                        html: `<input type="date" class="form-control mb-3" id="fecha-egreso" value="${getHoyStr()}" required>
                            <select id="razon-egreso" class="form-select">
                                <option value="" selected disabled>Seleccione motivo...</option>
                                <option>Fin de Contrato</option>
                                <option>Denegación de Período de Prueba</option>
                                <option>Abandono</option>
                                <option>Renuncia</option>
                                <option>Despido</option>
                            </select>`,
                        showCancelButton: true,
                        confirmButtonText: 'Confirmar Egreso',
                        preConfirm: () => {
                            const fechaEgreso = $('#fecha-egreso').val();
                            const razon = $('#razon-egreso').val();
                            if (!fechaEgreso || !razon) {
                                Swal.showValidationMessage('Complete todos los campos');
                                return false;
                            }
                            return { fechaEgreso, razon };
                        }
                    }).then(async (egresoResult) => {
                        if (!egresoResult.isConfirmed) return;
                        const { fechaEgreso, razon } = egresoResult.value;
                        const { _pendienteSync, ...colLimpio } = colaborador;

                        await PB_DB.agregarPendiente({
                    envioId: typeof generarEnvioId === 'function' ? generarEnvioId('col') : ('env_col_' + Date.now()),
                    autorNombre: (typeof obtenerUsuarioActualSup === 'function' ? obtenerUsuarioActualSup().nombre : ''),
                    autorFoto: (typeof obtenerUsuarioActualSup === 'function' ? obtenerUsuarioActualSup().foto : ''),
                            titulo: `Egresar Colaborador: ${colaborador.nombre}`,
                            detalle: `${formatearFecha(fechaEgreso)} - ${razon}`,
                            destino: 'principal',
                            accion: 'eliminar_colaborador',
                            payload: {
                                colaborador: JSON.stringify(colLimpio),
                                fechaEgreso,
                                razon
                            }
                        });

                        await PB_DB.actualizarDatosPrincipales(cache => {
                            cache.activos = (cache.activos || []).filter(c => !(c.identidad === colaborador.identidad && c.nombre === colaborador.nombre));
                            cache.egresos = [...(cache.egresos || []), {
                                ...colLimpio,
                                fechaEgreso,
                                razon,
                                _pendienteSync: true
                            }];
                            return cache;
                        });

                        await cargarYRenderizar();
                        Swal.fire('Guardado', 'Egreso registrado localmente y pendiente de sincronizar.', 'success');
                    });
                }
            });
        }

        // ==================== LISTA DE ASISTENCIA (FORMATO CAPACITACIONES PDF) ====================
        function _claveColaboradorAsistencia(col) {
            return (col && col.identidad && String(col.identidad).trim())
                || String((col && col.nombre) || '').trim().toUpperCase();
        }

        function _formatearFechaAsistenciaPdf(isoDate) {
            if (!isoDate) return '';
            const parts = String(isoDate).split('-');
            if (parts.length === 3) return `${parts[2]}/${parts[1]}/${parts[0]}`;
            return String(isoDate);
        }

        function _obtenerEtiquetaPerfilAsistencia() {
            try {
                const perfil = (window.PB_PERFILES && typeof window.PB_PERFILES.obtenerActivo === 'function')
                    ? window.PB_PERFILES.obtenerActivo()
                    : (typeof obtenerPerfilActivoSeguro === 'function' ? obtenerPerfilActivoSeguro() : null);
                if (!perfil) return '';
                const partes = [perfil.proyecto, perfil.ubicacion].filter(Boolean);
                if (partes.length > 0) return partes.join(' · ');
                return perfil.nombre || '';
            } catch (e) {
                return '';
            }
        }

        function generarPDFListaAsistencia(colaboradores, opciones = {}) {
            const jspdfLib = window.jspdf || (window.parent && window.parent !== window ? window.parent.jspdf : null);
            if (!jspdfLib || !jspdfLib.jsPDF) {
                Swal.fire({
                    icon: 'error',
                    title: 'Librería PDF no disponible',
                    text: 'No se pudo cargar el generador de PDF. Verifica tu conexión y recarga la página.'
                });
                return false;
            }

            const { jsPDF } = jspdfLib;
            const doc = new jsPDF();

            const pageWidth = doc.internal.pageSize.getWidth();
            const pageHeight = doc.internal.pageSize.getHeight();
            const marginLeft = 10;
            const marginRight = 10;
            const marginTop = 15;
            const marginBottom = 20;

            const usableWidth = pageWidth - marginLeft - marginRight;

            const mostrarTurno = opciones.mostrarTurno !== false;
            const cantidadTurnos = Math.max(1, Math.min(5, parseInt(opciones.cantidadTurnos, 10) || 2));
            const letrasTurno = ['A', 'B', 'C', 'D', 'E'].slice(0, cantidadTurnos);

            let colWidths;
            let headers;
            if (!mostrarTurno) {
                colWidths = {
                    num: 8,
                    nombreCompleto: 78,
                    identidad: 34,
                    firma: 70
                };
                headers = ['#', 'Nombre Completo', 'Identidad', 'Firma'];
            } else {
                const layoutsPorTurno = {
                    1: { num: 8, nombreCompleto: 74, identidad: 34, firma: 56, turno: 18 },
                    2: { num: 8, nombreCompleto: 70, identidad: 33, firma: 51, turno: 28 },
                    3: { num: 8, nombreCompleto: 66, identidad: 32, firma: 47, turno: 37 },
                    4: { num: 8, nombreCompleto: 63, identidad: 31, firma: 42, turno: 46 },
                    5: { num: 8, nombreCompleto: 60, identidad: 30, firma: 38, turno: 54 }
                };
                colWidths = Object.assign({}, layoutsPorTurno[cantidadTurnos] || layoutsPorTurno[2]);
                headers = ['#', 'Nombre Completo', 'Identidad', 'Firma', 'Turno'];
            }

            const totalWidth = Object.values(colWidths).reduce((a, b) => a + b, 0);
            if (totalWidth !== usableWidth) {
                const factor = usableWidth / totalWidth;
                let acumulado = 0;
                const keys = Object.keys(colWidths);
                keys.forEach((key, idx) => {
                    if (idx === keys.length - 1) {
                        colWidths[key] = usableWidth - acumulado;
                    } else {
                        colWidths[key] = Math.floor(colWidths[key] * factor);
                        acumulado += colWidths[key];
                    }
                });
            }

            const rowHeight = 12;
            const fechaTexto = _formatearFechaAsistenciaPdf(opciones.fecha || '');
            const temaTexto = String(opciones.tema || '').trim();
            const rowFontSize = (mostrarTurno && cantidadTurnos >= 5) ? 8.5 : 9;

            function addPageHeader(isFirstPage) {
                if (isFirstPage) {
                    doc.setFontSize(16);
                    doc.setFont('helvetica', 'bold');
                    doc.setTextColor(0, 0, 0);
                    doc.text('LISTA DE ASISTENCIA', pageWidth / 2, 10, { align: 'center' });

                    doc.setFontSize(10);
                    doc.setFont('helvetica', 'normal');
                    doc.setTextColor(0, 0, 0);
                    doc.text('Fecha: ', marginLeft, 18);

                    doc.setDrawColor(0, 0, 0);
                    doc.setLineWidth(0.2);
                    const fechaLineStartX = marginLeft + 15;
                    const fechaLineLength = 30;
                    doc.line(fechaLineStartX, 18.5, fechaLineStartX + fechaLineLength, 18.5);
                    if (fechaTexto) {
                        doc.setFont('helvetica', 'bold');
                        doc.text(fechaTexto, fechaLineStartX + 2, 17.5);
                        doc.setFont('helvetica', 'normal');
                    }

                    doc.text('Tema: ', marginLeft + 60, 18);

                    const temaLineStartX = marginLeft + 75;
                    const temaLineLength = pageWidth - marginRight - temaLineStartX;
                    doc.line(temaLineStartX, 18.5, temaLineStartX + temaLineLength, 18.5);
                    if (temaTexto) {
                        doc.setFont('helvetica', 'bold');
                        const temaRecortado = doc.splitTextToSize(temaTexto, temaLineLength - 2)[0] || temaTexto;
                        doc.text(temaRecortado, temaLineStartX + 2, 17.5);
                        doc.setFont('helvetica', 'normal');
                    }

                    doc.setDrawColor(200, 200, 200);
                    doc.line(marginLeft, 22, pageWidth - marginRight, 22);
                } else {
                    doc.setDrawColor(200, 200, 200);
                    doc.line(marginLeft, 10, pageWidth - marginRight, 10);
                }

                const colPositions = [];
                let currentX = marginLeft;

                const headerRectY = isFirstPage ? 24 : 12;
                const headerTextY = isFirstPage ? 28 : 16;

                doc.setFontSize(9);
                doc.setFont('helvetica', 'bold');
                doc.setTextColor(255, 255, 255);

                doc.setFillColor(44, 62, 80);
                doc.rect(marginLeft, headerRectY, usableWidth, 6, 'F');

                const colKeys = Object.keys(colWidths);
                colKeys.forEach((key, index) => {
                    const width = colWidths[key];
                    doc.text(headers[index], currentX + width / 2, headerTextY, { align: 'center' });

                    if (index < colKeys.length - 1) {
                        doc.setDrawColor(255, 255, 255);
                        doc.line(currentX + width, headerRectY, currentX + width, headerRectY + 6);
                    }

                    colPositions.push(currentX);
                    currentX += width;
                });

                doc.setTextColor(0, 0, 0);
                doc.setFont('helvetica', 'normal');

                return { colPositions, headerY: headerRectY + 6 };
            }

            const firstPageHeaderHeight = 32;
            const otherPageHeaderHeight = 18;
            const rowsPerPageFirst = Math.floor((pageHeight - marginTop - firstPageHeaderHeight - marginBottom) / rowHeight);
            const rowsPerPageOther = Math.floor((pageHeight - marginTop - otherPageHeaderHeight - marginBottom) / rowHeight);

            const maxRowsPerPage = 20;
            const actualRowsPerPageFirst = Math.min(rowsPerPageFirst, maxRowsPerPage);
            const actualRowsPerPageOther = Math.min(rowsPerPageOther, maxRowsPerPage);

            let totalPages = 0;
            let remaining = colaboradores.length;
            if (remaining > 0) {
                totalPages = 1;
                remaining -= actualRowsPerPageFirst;
                while (remaining > 0) {
                    totalPages++;
                    remaining -= actualRowsPerPageOther;
                }
            }

            const colKeys = Object.keys(colWidths);
            for (let page = 0; page < totalPages; page++) {
                if (page > 0) doc.addPage();

                const isFirstPage = page === 0;
                const rowsPerPage = isFirstPage ? actualRowsPerPageFirst : actualRowsPerPageOther;

                const headerResult = addPageHeader(isFirstPage);
                const colPositions = headerResult.colPositions;
                const startY = headerResult.headerY;

                const adjustedStartIdx = isFirstPage
                    ? 0
                    : actualRowsPerPageFirst + ((page - 1) * actualRowsPerPageOther);

                const endIdx = Math.min(adjustedStartIdx + rowsPerPage, colaboradores.length);
                const pageColaboradores = colaboradores.slice(adjustedStartIdx, endIdx);

                pageColaboradores.forEach((col, idx) => {
                    const globalIdx = adjustedStartIdx + idx;
                    const rowY = startY + (idx * rowHeight);

                    if (idx % 2 === 0) {
                        doc.setFillColor(245, 245, 245);
                        doc.rect(marginLeft, rowY, usableWidth, rowHeight, 'F');
                    }

                    doc.setFontSize(rowFontSize);
                    doc.setTextColor(0, 0, 0);
                    doc.text(String(globalIdx + 1), colPositions[0] + colWidths.num / 2, rowY + rowHeight / 2 + 1, { align: 'center' });

                    const nombreRaw = String(col.nombre || '');
                    const nombreAjustado = doc.splitTextToSize(nombreRaw, colWidths.nombreCompleto - 3)[0] || nombreRaw;
                    doc.text(nombreAjustado, colPositions[1] + 2, rowY + rowHeight / 2 + 1);

                    const identidadRaw = String(col.identidad || '');
                    const identidadAjustada = doc.splitTextToSize(identidadRaw, colWidths.identidad - 3)[0] || identidadRaw;
                    doc.text(identidadAjustada, colPositions[2] + 2, rowY + rowHeight / 2 + 1);

                    doc.setDrawColor(180, 180, 180);
                    doc.setLineWidth(0.2);

                    const firmaPad = colWidths.firma <= 42 ? 3 : 5;
                    const firmaStartX = colPositions[3] + firmaPad;
                    const firmaEndX = colPositions[3] + colWidths.firma - firmaPad;
                    const firmaY = rowY + rowHeight - 3;

                    const dashLength = 2;
                    const gapLength = 1;
                    let dashX = firmaStartX;
                    while (dashX < firmaEndX) {
                        doc.line(dashX, firmaY, Math.min(dashX + dashLength, firmaEndX), firmaY);
                        dashX += dashLength + gapLength;
                    }

                    if (mostrarTurno) {
                        const squareSize = cantidadTurnos >= 5 ? 4.0 : (cantidadTurnos === 4 ? 4.2 : 4.6);
                        const letterToBox = cantidadTurnos >= 4 ? 3.0 : 3.4;
                        const itemWidth = letterToBox + squareSize;
                        const itemGap = cantidadTurnos >= 5 ? 2.4 : (cantidadTurnos === 4 ? 2.6 : 3.4);
                        const groupWidth = (letrasTurno.length * itemWidth) + ((letrasTurno.length - 1) * itemGap);
                        const startTurnoX = colPositions[4] + Math.max(1.5, (colWidths.turno - groupWidth) / 2);
                        const centerY = rowY + rowHeight / 2;

                        doc.setFontSize(cantidadTurnos >= 5 ? 7.5 : 8);
                        doc.setTextColor(0, 0, 0);
                        doc.setDrawColor(0, 0, 0);
                        doc.setLineWidth(0.2);

                        letrasTurno.forEach((letra, tIdx) => {
                            const itemX = startTurnoX + tIdx * (itemWidth + itemGap);
                            doc.text(letra, itemX, centerY + 1);
                            doc.rect(itemX + letterToBox, centerY - squareSize / 2, squareSize, squareSize);
                        });
                    }

                    doc.setDrawColor(220, 220, 220);
                    doc.line(marginLeft, rowY + rowHeight, pageWidth - marginRight, rowY + rowHeight);
                });

                doc.setDrawColor(220, 220, 220);
                let currentX = marginLeft;
                colKeys.forEach((key, index) => {
                    if (index < colKeys.length - 1) {
                        currentX += colWidths[key];
                        const startLineY = isFirstPage ? 32 : 18;
                        const endLineY = startY + (pageColaboradores.length * rowHeight);
                        doc.line(currentX, startLineY, currentX, endLineY);
                    }
                });

                doc.setFontSize(8);
                doc.setTextColor(100);
                doc.text(`Página ${page + 1} de ${totalPages}`, pageWidth / 2, pageHeight - 5, { align: 'center' });
            }

            const etiquetaPerfil = _obtenerEtiquetaPerfilAsistencia();
            const sufijo = etiquetaPerfil
                ? '_' + etiquetaPerfil.replace(/[^\w\u00C0-\u017F]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40)
                : '';
            doc.save(`Formato_Capacitaciones${sufijo}.pdf`);

            Swal.fire({
                icon: 'success',
                title: 'Formato Generado',
                text: `Se ha generado la Lista de Asistencia con ${colaboradores.length} ${colaboradores.length === 1 ? 'colaborador' : 'colaboradores'} en ${totalPages} ${totalPages === 1 ? 'página' : 'páginas'}.`,
                timer: 3000
            });
            return true;
        }

        function abrirModalListaAsistencia() {
            const listaOrdenada = (Array.isArray(colaboradoresActivos) ? colaboradoresActivos : [])
                .filter(c => c && c.nombre)
                .slice()
                .sort((a, b) => String(a.nombre).localeCompare(String(b.nombre), 'es'));

            let modoSeleccion = 'todos';
            let mostrarTurno = true;
            let cantidadTurnos = 2;
            const seleccionadosSet = new Set();
            const personasManuales = [];
            const LETRAS_TURNO_MAX = ['A', 'B', 'C', 'D', 'E'];

            const modalHtml = `
                <div class="pb-asist-modal">
                    <div class="pb-asist-header">
                        <h3 class="pb-asist-header-title">
                            <i class="fas fa-file-pdf"></i>
                            <span>Lista de Asistencia</span>
                        </h3>
                        <p class="pb-asist-header-sub">Formato de Capacitaciones</p>
                    </div>

                    <div class="pb-asist-body">
                        <div class="pb-asist-section">
                            <div class="pb-asist-sec-head">
                                <h4 class="pb-asist-sec-title"><i class="fas fa-file-signature"></i>Datos del Encabezado y Columnas</h4>
                            </div>
                            <div class="pb-asist-fields">
                                <div class="pb-asist-field">
                                    <label for="pbAsistFecha">Fecha:</label>
                                    <input type="date" id="pbAsistFecha" class="pb-asist-input">
                                </div>
                                <div class="pb-asist-field">
                                    <label for="pbAsistTema">Tema de la Capacitación:</label>
                                    <input type="text" id="pbAsistTema" class="pb-asist-input" placeholder="Dejar vacío para llenar a mano en el impreso">
                                </div>
                            </div>
                            <div class="pb-asist-hint">Si dejas estos campos vacíos, el PDF mostrará las líneas en blanco para llenarlos manualmente.</div>

                            <div class="pb-asist-turno-bar">
                                <div class="pb-asist-turno-group">
                                    <span class="pb-asist-turno-label">Columna de Turnos:</span>
                                    <div class="pb-asist-seg" role="group" aria-label="Mostrar u omitir columna de turnos">
                                        <button type="button" class="pb-asist-seg-btn active" data-asist-turno-vis="mostrar">Mostrar</button>
                                        <button type="button" class="pb-asist-seg-btn" data-asist-turno-vis="omitir">Omitir</button>
                                    </div>
                                </div>

                                <div class="pb-asist-turno-group pb-asist-turno-qty" id="pbAsistTurnoQtyWrap">
                                    <span class="pb-asist-turno-label">Turnos:</span>
                                    <div class="pb-asist-seg" role="group" aria-label="Cantidad de turnos">
                                        <button type="button" class="pb-asist-seg-btn" data-asist-turno-num="1">1</button>
                                        <button type="button" class="pb-asist-seg-btn active" data-asist-turno-num="2">2</button>
                                        <button type="button" class="pb-asist-seg-btn" data-asist-turno-num="3">3</button>
                                        <button type="button" class="pb-asist-seg-btn" data-asist-turno-num="4">4</button>
                                        <button type="button" class="pb-asist-seg-btn" data-asist-turno-num="5">5</button>
                                    </div>
                                    <span class="pb-asist-turno-preview" id="pbAsistTurnoPreview">A · B</span>
                                </div>
                            </div>
                        </div>

                        <div class="pb-asist-section">
                            <div class="pb-asist-sec-head">
                                <h4 class="pb-asist-sec-title"><i class="fas fa-users"></i>Colaboradores a Incluir</h4>
                                <span class="pb-asist-sec-meta">${listaOrdenada.length} activos disponibles</span>
                            </div>

                            <div class="pb-asist-modes">
                                <label class="pb-asist-mode active" data-asist-mode-card="todos">
                                    <input type="radio" name="pbAsistModo" value="todos" checked>
                                    <div>
                                        <div class="pb-asist-mode-title"><i class="fas fa-users"></i>Todos los activos</div>
                                        <div class="pb-asist-mode-desc">Incluye automáticamente a todos los colaboradores activos en orden alfabético.</div>
                                    </div>
                                </label>
                                <label class="pb-asist-mode" data-asist-mode-card="especificos">
                                    <input type="radio" name="pbAsistModo" value="especificos">
                                    <div>
                                        <div class="pb-asist-mode-title"><i class="fas fa-user-check"></i>Seleccionar personas</div>
                                        <div class="pb-asist-mode-desc">Elige colaboradores específicos de la lista o agrega participantes manualmente.</div>
                                    </div>
                                </label>
                            </div>

                            <div class="pb-asist-specific" id="pbAsistPanelEspecificos">
                                <div class="pb-asist-toolbar">
                                    <div class="pb-asist-search">
                                        <i class="fas fa-search"></i>
                                        <input type="text" id="pbAsistBuscar" class="pb-asist-input" placeholder="Buscar por nombre o identidad..." autocomplete="off">
                                    </div>
                                    <div class="pb-asist-bulk">
                                        <button type="button" class="pb-asist-mini-btn" id="pbAsistSelTodos">
                                            <i class="fas fa-check-double"></i>Todos
                                        </button>
                                        <button type="button" class="pb-asist-mini-btn" id="pbAsistSelNinguno">
                                            <i class="fas fa-times"></i>Ninguno
                                        </button>
                                        <span class="pb-asist-sel-count" id="pbAsistBadgeSel">0 seleccionados</span>
                                    </div>
                                </div>

                                <div class="pb-asist-list" id="pbAsistListaColab"></div>

                                <div class="pb-asist-manual">
                                    <div class="pb-asist-manual-title">
                                        <i class="fas fa-user-plus"></i>Agregar persona manualmente (opcional)
                                    </div>
                                    <div class="pb-asist-manual-row">
                                        <input type="text" id="pbAsistManualNombre" class="pb-asist-input" placeholder="Nombre completo" autocomplete="off">
                                        <input type="text" id="pbAsistManualId" class="pb-asist-input" placeholder="Identidad (opcional)" autocomplete="off">
                                        <button type="button" class="pb-asist-add-btn" id="pbAsistAgregarManual">
                                            <i class="fas fa-plus"></i>Agregar
                                        </button>
                                    </div>
                                    <div class="pb-asist-manual-err" id="pbAsistManualErr">Escribe el nombre completo de la persona a agregar.</div>
                                    <div class="pb-asist-manual-list" id="pbAsistListaManuales"></div>
                                </div>
                            </div>
                        </div>
                    </div>

                    <div class="pb-asist-footer">
                        <div class="pb-asist-summary">
                            Se incluirán <strong id="pbAsistTotalIncluir">${listaOrdenada.length}</strong> colaboradores en el formato PDF.
                        </div>
                        <div class="pb-asist-footer-btns">
                            <button type="button" class="pb-asist-cancel-btn" id="pbAsistBtnCancelar">Cancelar</button>
                            <button type="button" class="pb-asist-download-btn" id="pbAsistBtnDescargar" ${listaOrdenada.length === 0 ? 'disabled' : ''}>
                                <i class="fas fa-file-pdf"></i>Descargar Lista de Asistencia
                            </button>
                        </div>
                    </div>
                </div>
            `;

            Swal.fire({
                title: null,
                html: modalHtml,
                width: window.innerWidth < 680 ? '96%' : '760px',
                showCloseButton: true,
                showConfirmButton: false,
                showCancelButton: false,
                focusConfirm: false,
                customClass: {
                    popup: 'pb-asist-swal-popup'
                },
                didOpen: (popup) => {
                    const $p = (sel) => popup.querySelector(sel);
                    const panelEsp = $p('#pbAsistPanelEspecificos');
                    const inputBuscar = $p('#pbAsistBuscar');
                    const listaEl = $p('#pbAsistListaColab');
                    const badgeSel = $p('#pbAsistBadgeSel');
                    const totalEl = $p('#pbAsistTotalIncluir');
                    const btnDescargar = $p('#pbAsistBtnDescargar');
                    const inputManualNombre = $p('#pbAsistManualNombre');
                    const inputManualId = $p('#pbAsistManualId');
                    const manualErr = $p('#pbAsistManualErr');
                    const listaManualesEl = $p('#pbAsistListaManuales');
                    const turnoQtyWrap = $p('#pbAsistTurnoQtyWrap');
                    const turnoPreview = $p('#pbAsistTurnoPreview');

                    function actualizarTurnosUI() {
                        popup.querySelectorAll('[data-asist-turno-vis]').forEach((b) => {
                            const isShow = b.getAttribute('data-asist-turno-vis') === 'mostrar';
                            b.classList.toggle('active', mostrarTurno ? isShow : !isShow);
                        });
                        if (turnoQtyWrap) {
                            turnoQtyWrap.classList.toggle('is-hidden', !mostrarTurno);
                        }
                        popup.querySelectorAll('[data-asist-turno-num]').forEach((b) => {
                            const n = parseInt(b.getAttribute('data-asist-turno-num'), 10);
                            b.classList.toggle('active', n === cantidadTurnos);
                        });
                        if (turnoPreview) {
                            turnoPreview.textContent = LETRAS_TURNO_MAX.slice(0, cantidadTurnos).join(' · ');
                        }
                    }

                    popup.querySelectorAll('[data-asist-turno-vis]').forEach((btn) => {
                        btn.addEventListener('click', () => {
                            mostrarTurno = btn.getAttribute('data-asist-turno-vis') === 'mostrar';
                            actualizarTurnosUI();
                        });
                    });

                    popup.querySelectorAll('[data-asist-turno-num]').forEach((btn) => {
                        btn.addEventListener('click', () => {
                            const n = parseInt(btn.getAttribute('data-asist-turno-num'), 10);
                            if (n >= 1 && n <= 5) {
                                cantidadTurnos = n;
                                actualizarTurnosUI();
                            }
                        });
                    });

                    function obtenerFinales() {
                        if (modoSeleccion === 'todos') {
                            return listaOrdenada.slice();
                        }
                        const elegidos = listaOrdenada.filter(c => seleccionadosSet.has(_claveColaboradorAsistencia(c)));
                        const combinados = elegidos.concat(personasManuales);
                        combinados.sort((a, b) => String(a.nombre || '').localeCompare(String(b.nombre || ''), 'es'));
                        return combinados;
                    }

                    function actualizarResumenModal() {
                        const finales = obtenerFinales();
                        if (totalEl) totalEl.textContent = String(finales.length);
                        const totalEsp = seleccionadosSet.size + personasManuales.length;
                        if (badgeSel) {
                            badgeSel.textContent = `${totalEsp} ${totalEsp === 1 ? 'seleccionado' : 'seleccionados'}`;
                        }
                        if (btnDescargar) btnDescargar.disabled = finales.length === 0;
                    }

                    function renderizarListaModal() {
                        if (!listaEl) return;
                        const filtro = (inputBuscar ? inputBuscar.value : '').trim().toLowerCase();
                        if (listaOrdenada.length === 0) {
                            listaEl.innerHTML = '<div class="pb-asist-empty">No hay colaboradores activos en este perfil. Puedes agregar personas manualmente abajo.</div>';
                            return;
                        }
                        const filtrados = listaOrdenada.filter(col => {
                            if (!filtro) return true;
                            const nombre = String(col.nombre || '').toLowerCase();
                            const id = String(col.identidad || '').toLowerCase();
                            return nombre.includes(filtro) || id.includes(filtro);
                        });
                        if (filtrados.length === 0) {
                            listaEl.innerHTML = '<div class="pb-asist-empty">No se encontraron colaboradores con ese filtro.</div>';
                            return;
                        }
                        listaEl.innerHTML = filtrados.map(col => {
                            const key = _claveColaboradorAsistencia(col);
                            const checked = seleccionadosSet.has(key);
                            return `
                                <label class="pb-asist-row ${checked ? 'selected' : ''}">
                                    <input type="checkbox" class="pb-asist-chk" value="${escaparAtributoHtml(key)}" ${checked ? 'checked' : ''}>
                                    <div>
                                        <div class="pb-asist-row-name">${escaparAtributoHtml(col.nombre)}</div>
                                        ${col.identidad ? `<div class="pb-asist-row-id"><i class="fas fa-id-card me-1"></i>${escaparAtributoHtml(col.identidad)}</div>` : ''}
                                    </div>
                                </label>
                            `;
                        }).join('');
                    }

                    function renderizarManualesModal() {
                        if (!listaManualesEl) return;
                        if (personasManuales.length === 0) {
                            listaManualesEl.innerHTML = '';
                            return;
                        }
                        listaManualesEl.innerHTML = personasManuales.map((p, idx) => `
                            <div class="pb-asist-manual-item">
                                <div>
                                    <strong>${escaparAtributoHtml(p.nombre)}</strong>
                                    ${p.identidad ? ` <span style="opacity:0.85;">(${escaparAtributoHtml(p.identidad)})</span>` : ''}
                                </div>
                                <button type="button" class="pb-asist-manual-del" data-manual-idx="${idx}" title="Quitar">
                                    <i class="fas fa-times"></i>
                                </button>
                            </div>
                        `).join('');
                    }

                    function agregarManual() {
                        const nombre = (inputManualNombre ? inputManualNombre.value : '').trim().toUpperCase();
                        const identidad = (inputManualId ? inputManualId.value : '').trim();
                        if (!nombre) {
                            if (manualErr) manualErr.style.display = 'block';
                            if (inputManualNombre) inputManualNombre.focus();
                            return;
                        }
                        if (manualErr) manualErr.style.display = 'none';
                        personasManuales.push({ nombre, identidad });
                        if (inputManualNombre) inputManualNombre.value = '';
                        if (inputManualId) inputManualId.value = '';
                        renderizarManualesModal();
                        actualizarResumenModal();
                        if (inputManualNombre) inputManualNombre.focus();
                    }

                    popup.querySelectorAll('input[name="pbAsistModo"]').forEach((radio) => {
                        radio.addEventListener('change', () => {
                            modoSeleccion = radio.value;
                            popup.querySelectorAll('[data-asist-mode-card]').forEach((card) => {
                                card.classList.toggle('active', card.getAttribute('data-asist-mode-card') === modoSeleccion);
                            });
                            if (panelEsp) panelEsp.classList.toggle('visible', modoSeleccion === 'especificos');
                            actualizarResumenModal();
                        });
                    });

                    if (inputBuscar) {
                        inputBuscar.addEventListener('input', renderizarListaModal);
                    }

                    if (listaEl) {
                        listaEl.addEventListener('change', (ev) => {
                            const chk = ev.target && ev.target.closest('.pb-asist-chk');
                            if (!chk) return;
                            const key = chk.value;
                            if (chk.checked) seleccionadosSet.add(key);
                            else seleccionadosSet.delete(key);
                            const row = chk.closest('.pb-asist-row');
                            if (row) row.classList.toggle('selected', chk.checked);
                            actualizarResumenModal();
                        });
                    }

                    const btnSelTodos = $p('#pbAsistSelTodos');
                    if (btnSelTodos) {
                        btnSelTodos.addEventListener('click', () => {
                            const filtro = (inputBuscar ? inputBuscar.value : '').trim().toLowerCase();
                            listaOrdenada.forEach(col => {
                                const match = !filtro
                                    || String(col.nombre || '').toLowerCase().includes(filtro)
                                    || String(col.identidad || '').toLowerCase().includes(filtro);
                                if (match) seleccionadosSet.add(_claveColaboradorAsistencia(col));
                            });
                            renderizarListaModal();
                            actualizarResumenModal();
                        });
                    }

                    const btnSelNinguno = $p('#pbAsistSelNinguno');
                    if (btnSelNinguno) {
                        btnSelNinguno.addEventListener('click', () => {
                            seleccionadosSet.clear();
                            renderizarListaModal();
                            actualizarResumenModal();
                        });
                    }

                    const btnAddManual = $p('#pbAsistAgregarManual');
                    if (btnAddManual) btnAddManual.addEventListener('click', agregarManual);

                    [inputManualNombre, inputManualId].forEach((inp) => {
                        if (!inp) return;
                        inp.addEventListener('keydown', (ev) => {
                            if (ev.key === 'Enter') {
                                ev.preventDefault();
                                agregarManual();
                            }
                        });
                        inp.addEventListener('input', () => {
                            if (manualErr) manualErr.style.display = 'none';
                        });
                    });

                    if (listaManualesEl) {
                        listaManualesEl.addEventListener('click', (ev) => {
                            const delBtn = ev.target && ev.target.closest('.pb-asist-manual-del');
                            if (!delBtn) return;
                            const idx = parseInt(delBtn.getAttribute('data-manual-idx'), 10);
                            if (!isNaN(idx)) {
                                personasManuales.splice(idx, 1);
                                renderizarManualesModal();
                                actualizarResumenModal();
                            }
                        });
                    }

                    const btnCancelar = $p('#pbAsistBtnCancelar');
                    if (btnCancelar) {
                        btnCancelar.addEventListener('click', () => Swal.close());
                    }

                    if (btnDescargar) {
                        btnDescargar.addEventListener('click', () => {
                            const finales = obtenerFinales();
                            if (finales.length === 0) return;
                            const fecha = ($p('#pbAsistFecha') || {}).value || '';
                            const tema = ($p('#pbAsistTema') || {}).value || '';
                            generarPDFListaAsistencia(finales, {
                                fecha,
                                tema,
                                mostrarTurno,
                                cantidadTurnos
                            });
                        });
                    }

                    actualizarTurnosUI();
                    renderizarListaModal();
                    actualizarResumenModal();
                }
            });
        }
