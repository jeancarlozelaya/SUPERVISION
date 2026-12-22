        const URL_SCRIPT_GOOGLE = window.PIBRISA_ENDPOINTS.SUPERVISION_DATOS;
        
        let chartMensual = null;
        let chartAnual = null;
        let chartUbicaciones = null;
        let chartCumplimientoSup = null;
        let datosTablaGlobal = [];
        let datosPapeleraGlobal = [];
        let modalPDF = null;
        let modalPapelera = null;
        let modalHallazgosReporte = null;
        let reporteModalActual = null;
        let pdfDescargaActualFn = null;

        let tabDashboardActual = 'resumen';
        let datosHallazgosGlobal = [];
        let filtroEstadoHallazgo = 'TODOS';
        let ultimoDashboardData = null;

        let sesionActual = null;
        let modoAdmin = false;
        let rawDatasetMes = null;
        let proyectoPapeleraActual = '';
        let listaProyectosDisponibles = [];
        let listaSupervisoresActivos = [];

        function normSupervisorClave(nombre) {
            return String(nombre || '')
                .normalize('NFD')
                .replace(/[\u0300-\u036f]/g, '')
                .trim()
                .toLowerCase();
        }

        function obtenerFotoSupAdmin(nombre) {
            if (!modoAdmin) return '';
            if (window.SUPERVISION_AUTH && typeof window.SUPERVISION_AUTH.obtenerFotoSupervisor === 'function') {
                return window.SUPERVISION_AUTH.obtenerFotoSupervisor(nombre) || '';
            }
            return '';
        }

        function renderSupAdminHtml(nombre, { size = 'sm', badge = false, nameHtml = '' } = {}) {
            const clean = String(nombre || '').trim() || '-';
            if (modoAdmin && window.SUPERVISION_AUTH && typeof window.SUPERVISION_AUTH.renderAvatarSupervisorHtml === 'function') {
                const label = nameHtml || (badge ? `<span class="badge badge-supervisor">${escapeHtml(clean)}</span>` : '');
                return window.SUPERVISION_AUTH.renderAvatarSupervisorHtml(clean, { size, nameHtml: label });
            }
            if (nameHtml) return nameHtml;
            return badge ? `<span class="badge badge-supervisor">${escapeHtml(clean)}</span>` : escapeHtml(clean);
        }

        function obtenerListaSupervisoresActivos() {
            if (Array.isArray(listaSupervisoresActivos) && listaSupervisoresActivos.length > 0) {
                return listaSupervisoresActivos;
            }
            if (window.SUPERVISION_AUTH && typeof window.SUPERVISION_AUTH.getCachedSupervisores === 'function') {
                const cached = window.SUPERVISION_AUTH.getCachedSupervisores();
                if (Array.isArray(cached) && cached.length > 0) return cached;
            }
            return (window.SUPERVISION_CATALOGOS && Array.isArray(window.SUPERVISION_CATALOGOS.SUPERVISORES))
                ? [...window.SUPERVISION_CATALOGOS.SUPERVISORES]
                : [];
        }

        // Estado de datos en Modo Ultra-Ahorro (consultas bajo demanda con caché)
        let rawReportesAnioFB = [];
        let rawHallazgosTodosFB = [];
        let rawProgramacionesAnioFB = [];
        let unsubReportesFB = null;
        let unsubHallazgosFB = null;
        let unsubProgramacionesFB = null;
        let anioSuscritoFB = null;
        let mesCargadoFB = null;
        let uidSuscritoFB = null;
        let anioCompletoCargadoDash = null;
        let cerradosCargadosDash = true;
        let cargandoCerradosDash = false;
        let primerSnapshotDashRecibido = false;
        let suscripcionDashSeq = 0;
        let rebuildDashTimer = null;

        // Firmas de gráficos para evitar destrucciones y parpadeos repetidos
        let sigChartMensual = '';
        let sigChartAnual = '';
        let sigChartUbicaciones = '';
        let sigChartCumplimientoSup = '';

        function listasTextoIguales(a, b) {
            if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
            for (let i = 0; i < a.length; i++) {
                if (String(a[i]) !== String(b[i])) return false;
            }
            return true;
        }

        function detenerSuscripcionesDashboard() {
            suscripcionDashSeq++;
            if (rebuildDashTimer) {
                clearTimeout(rebuildDashTimer);
                rebuildDashTimer = null;
            }
            try { if (typeof unsubReportesFB === 'function') unsubReportesFB(); } catch (e) {}
            try { if (typeof unsubHallazgosFB === 'function') unsubHallazgosFB(); } catch (e) {}
            try { if (typeof unsubProgramacionesFB === 'function') unsubProgramacionesFB(); } catch (e) {}
            unsubReportesFB = null;
            unsubHallazgosFB = null;
            unsubProgramacionesFB = null;
            anioSuscritoFB = null;
            mesCargadoFB = null;
            uidSuscritoFB = null;
            anioCompletoCargadoDash = null;
            cerradosCargadosDash = true;
            cargandoCerradosDash = false;
            primerSnapshotDashRecibido = false;
            rawReportesAnioFB = [];
            rawHallazgosTodosFB = [];
            rawProgramacionesAnioFB = [];
        }

        function programarReconstruccionDashboard(inmediato = false) {
            if (rebuildDashTimer) {
                clearTimeout(rebuildDashTimer);
                rebuildDashTimer = null;
            }
            if (inmediato) {
                reconstruirDatasetDashboardDesdeSnapshots();
                return;
            }
            rebuildDashTimer = setTimeout(() => {
                rebuildDashTimer = null;
                reconstruirDatasetDashboardDesdeSnapshots();
            }, 90);
        }

        function getSessionToken() {
            const ses = window.SUPERVISION_AUTH ? window.SUPERVISION_AUTH.getSession() : sesionActual;
            return (ses && ses.token) ? ses.token : '';
        }

        function getAuthPayload() {
            return {
                sessionToken: getSessionToken()
            };
        }

        // Estado del body antes de abrir modales (para restaurar)
        let bodyStateBackup = null;

        const mesesNombres = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
        const mesesCortos = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];

        // =========================================================
        // FIX FOCUS SWEETALERT
        // =========================================================
        function fixSwalFocus() {
            const observer = new MutationObserver(() => {
                const swalContainers = document.querySelectorAll('.swal2-container');
                swalContainers.forEach(sw => {
                    if (sw.getAttribute('aria-hidden') === 'true') sw.removeAttribute('aria-hidden');
                    if (sw.getAttribute('tabindex') === '-1') sw.removeAttribute('tabindex');
                    let p = sw.parentElement;
                    while (p && p !== document.body) {
                        if (p.getAttribute('aria-hidden') === 'true') p.removeAttribute('aria-hidden');
                        p = p.parentElement;
                    }
                });
                if (swalContainers.length > 0) {
                    const activeEl = document.activeElement;
                    const inputSwal = document.querySelector('.swal2-container .swal2-input, .swal2-container .swal2-textarea');
                    if (inputSwal && activeEl !== inputSwal &&
                        !swalContainers[swalContainers.length - 1].contains(activeEl)) {
                        setTimeout(() => { try { inputSwal.focus(); } catch(e) {} }, 50);
                    }
                }
            });
            observer.observe(document.body, {
                childList: true, subtree: true, attributes: true,
                attributeFilter: ['aria-hidden', 'tabindex', 'class']
            });
        }

        function guardarEstadoBody() {
            bodyStateBackup = {
                overflow: document.body.style.overflow,
                paddingRight: document.body.style.paddingRight,
                modalOpen: document.body.classList.contains('modal-open')
            };
        }

        function restaurarEstadoBody() {
            setTimeout(() => {
                const bootstrapModalesAbiertos = document.querySelectorAll('.modal.show').length;
                if (bootstrapModalesAbiertos === 0) {
                    document.querySelectorAll('.modal-backdrop').forEach(bd => bd.remove());
                    document.body.classList.remove('modal-open');
                    document.body.style.overflow = '';
                    document.body.style.paddingRight = '';
                } else if (bodyStateBackup) {
                    document.body.classList.add('modal-open');
                    if (bodyStateBackup.paddingRight) {
                        document.body.style.paddingRight = bodyStateBackup.paddingRight;
                    }
                }
            }, 150);
        }

        function swalConInput(config) {
            return Swal.fire(config);
        }

        function focusPDF() {
            const iframe = document.getElementById('iframePDF');
            if (iframe) {
                iframe.focus();
                try { iframe.contentWindow.focus(); } catch(e) {}
            }
        }

        // =========================================================
        // INICIALIZACIÓN POR PERFIL DE SESIÓN
        // =========================================================
        document.addEventListener('DOMContentLoaded', async function() {
            fixSwalFocus();

            modalPDF = new bootstrap.Modal(document.getElementById('modalPDF'));
            document.getElementById('modalPDF').addEventListener('shown.bs.modal', function () {
                document.body.classList.add('pdf-abierto');
                setTimeout(focusPDF, 100);
            });
            document.getElementById('modalPDF').addEventListener('hidden.bs.modal', function () {
                document.body.classList.remove('pdf-abierto');
                limpiarVisorPDF();
                restaurarEstadoBody();
            });

            modalPapelera = new bootstrap.Modal(document.getElementById('modalPapelera'));
            modalPapelera._element.addEventListener('hidden.bs.modal', function () {
                restaurarEstadoBody();
            });

            modalHallazgosReporte = new bootstrap.Modal(document.getElementById('modalHallazgosReporte'));
            modalHallazgosReporte._element.addEventListener('hidden.bs.modal', function () {
                reporteModalActual = null;
                restaurarEstadoBody();
            });

            document.getElementById('btnDescargarPdfModal')?.addEventListener('click', function () {
                if (typeof pdfDescargaActualFn === 'function') pdfDescargaActualFn();
            });

            document.getElementById('buscarHallazgo')?.addEventListener('input', renderizarHallazgos);

            // Inicializar selects de mes/año
            const selectMes = document.getElementById('filtroMes');
            mesesNombres.forEach((m, i) => {
                const opt = document.createElement('option');
                opt.value = (i + 1).toString().padStart(2, '0');
                opt.text = m;
                if (i === new Date().getMonth()) opt.selected = true;
                selectMes.appendChild(opt);
            });

            const selectAnio = document.getElementById('filtroAnio');
            const currentYear = new Date().getFullYear();
            [currentYear - 1, currentYear].forEach(y => {
                const opt = document.createElement('option');
                opt.value = y;
                opt.text = y;
                if (y === currentYear) opt.selected = true;
                selectAnio.appendChild(opt);
            });

            function iniciarDashboardConSesion(ses) {
                sesionActual = ses;
                modoAdmin = sesionActual.role === 'admin';
                aplicarEstadoPerfilUI();

                const proyectosIniciales = window.SUPERVISION_AUTH
                    ? window.SUPERVISION_AUTH.getCachedProyectos()
                    : [];
                poblarSelectProyectosDashboard(proyectosIniciales);

                if (modoAdmin) {
                    const supsIniciales = obtenerListaSupervisoresActivos();
                    listaSupervisoresActivos = supsIniciales;
                    poblarSelectSupervisoresDashboard(supsIniciales);
                    if (window.SUPERVISION_AUTH && typeof window.SUPERVISION_AUTH.sincronizarFotosSupervisoresAdmin === 'function') {
                        window.SUPERVISION_AUTH.sincronizarFotosSupervisoresAdmin().then(() => {
                            if (rawDatasetMes) aplicarFiltrosLocalesYRenderizar();
                        }).catch(() => {});
                    }
                    if (window.SUPERVISION_AUTH && typeof window.SUPERVISION_AUTH.cargarSupervisoresActivosAPI === 'function') {
                        window.SUPERVISION_AUTH.cargarSupervisoresActivosAPI(false).then(activos => {
                            if (Array.isArray(activos) && activos.length > 0 && !listasTextoIguales(listaSupervisoresActivos, activos)) {
                                listaSupervisoresActivos = activos;
                                poblarSelectSupervisoresDashboard(activos);
                                if (rawDatasetMes) {
                                    rawDatasetMes.supervisores = [...activos];
                                    programarReconstruccionDashboard(false);
                                }
                            }
                        }).catch(() => {});
                    }
                }

                consultarDatos(false);
            }

            window.addEventListener('pibrisa:fotos-supervisores-actualizadas', () => {
                if (modoAdmin && rawDatasetMes) aplicarFiltrosLocalesYRenderizar();
            });

            document.getElementById('filtroTabla').addEventListener('keyup', filtrarTablaLocal);
            document.getElementById('filtroProyecto').addEventListener('change', aplicarFiltrosLocalesYRenderizar);
            document.getElementById('filtroSupervisor')?.addEventListener('change', aplicarFiltrosLocalesYRenderizar);
            document.getElementById('filtroMes').addEventListener('change', () => consultarDatos(false));
            document.getElementById('filtroAnio').addEventListener('change', () => consultarDatos(false));

            sesionActual = window.SUPERVISION_AUTH ? window.SUPERVISION_AUTH.getSession() : null;

            if (sesionActual) {
                // Arranque instantáneo en 0ms desde sesión local + caché, verificando Firebase en paralelo
                iniciarDashboardConSesion(sesionActual);
                if (window.SUPERVISION_AUTH && typeof window.SUPERVISION_AUTH.ensureFirebaseSession === 'function') {
                    window.SUPERVISION_AUTH.ensureFirebaseSession().then(async (fbSes) => {
                        if (!fbSes) {
                            detenerSuscripcionesDashboard();
                            const nueva = await window.SUPERVISION_AUTH.abrirModalLogin({ allowCancel: true });
                            if (!nueva) {
                                window.location.href = 'index.html';
                                return;
                            }
                            iniciarDashboardConSesion(nueva);
                            return;
                        }
                        if (fbSes.uid !== sesionActual.uid || fbSes.role !== sesionActual.role || fbSes.supervisor !== sesionActual.supervisor) {
                            detenerSuscripcionesDashboard();
                            iniciarDashboardConSesion(fbSes);
                        } else if (fbSes.role === 'admin' && typeof window.SUPERVISION_AUTH.cargarSupervisoresActivosAPI === 'function') {
                            const activos = await window.SUPERVISION_AUTH.cargarSupervisoresActivosAPI(false);
                            if (Array.isArray(activos) && activos.length > 0 && !listasTextoIguales(listaSupervisoresActivos, activos)) {
                                listaSupervisoresActivos = activos;
                                poblarSelectSupervisoresDashboard(activos);
                                if (rawDatasetMes) {
                                    rawDatasetMes.supervisores = [...activos];
                                    programarReconstruccionDashboard(false);
                                }
                            }
                        }
                    }).catch(() => {});
                }
            } else {
                if (window.SUPERVISION_AUTH && typeof window.SUPERVISION_AUTH.ensureFirebaseSession === 'function') {
                    await window.SUPERVISION_AUTH.ensureFirebaseSession();
                }
                sesionActual = window.SUPERVISION_AUTH ? window.SUPERVISION_AUTH.getSession() : null;
                if (!sesionActual && window.SUPERVISION_AUTH && typeof window.SUPERVISION_AUTH.abrirModalLogin === 'function') {
                    sesionActual = await window.SUPERVISION_AUTH.abrirModalLogin({ allowCancel: true });
                }
                if (!sesionActual) {
                    window.location.href = 'index.html';
                    return;
                }
                iniciarDashboardConSesion(sesionActual);
            }
        });

        const SUPER_ADMIN_EMAILS_SUP = ['jromero@grupomacdel.com', 'jeancarlozelaya@gmail.com'];
        function esJeancarloSuperAdmin() {
            const email = String((sesionActual && sesionActual.email) || '').trim().toLowerCase();
            return Boolean(modoAdmin && SUPER_ADMIN_EMAILS_SUP.includes(email));
        }

        function aplicarEstadoPerfilUI() {
            const $btnPapelera = document.getElementById('btnVerPapelera');
            const $btnImportar = document.getElementById('btnImportarSheets');
            const $indicadorAdmin = document.getElementById('indicadorAdmin');
            const $wrapSup = document.getElementById('wrapFiltroSupervisor');
            const $subtitulo = document.getElementById('perfilSubtitulo');
            const $thSel = document.getElementById('thHistorialSelect');
            const $thHalSel = document.getElementById('thHallazgosSelect');
            const $tabBtnMapa = document.getElementById('tabBtnMapa');
            const puedeSyncSheets = esJeancarloSuperAdmin();

            if (modoAdmin) {
                if ($indicadorAdmin) $indicadorAdmin.classList.add('active');
                if ($btnImportar) $btnImportar.style.display = puedeSyncSheets ? 'flex' : 'none';
                if ($btnPapelera) $btnPapelera.style.display = 'flex';
                if ($wrapSup) $wrapSup.style.display = '';
                if ($thSel) $thSel.style.display = '';
                if ($thHalSel) $thHalSel.style.display = '';
                if ($tabBtnMapa) $tabBtnMapa.style.display = '';
                if ($subtitulo) {
                    $subtitulo.textContent = 'Vista en tiempo real de todos los proyectos y supervisores';
                }
                actualizarVisibilidadGeocercaDashboard();
                sincronizarPoliticaGpsDashboard(false);
            } else {
                if ($indicadorAdmin) $indicadorAdmin.classList.remove('active');
                if ($btnImportar) $btnImportar.style.display = 'none';
                if ($btnPapelera) $btnPapelera.style.display = 'none';
                if ($wrapSup) $wrapSup.style.display = 'none';
                if ($thSel) $thSel.style.display = 'none';
                if ($thHalSel) $thHalSel.style.display = 'none';
                if ($tabBtnMapa) $tabBtnMapa.style.display = 'none';
                actualizarVisibilidadGeocercaDashboard();
                if (tabDashboardActual === 'mapa') {
                    cambiarTabDashboard('resumen');
                }
                if ($subtitulo) {
                    $subtitulo.textContent = `Perfil de ${sesionActual ? sesionActual.supervisor : 'Supervisor'} · Tus supervisiones y hallazgos en tiempo real`;
                }
            }
        }

        function normalizarProyectoClaveDash(v) {
            return String(v || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        }

        function obtenerProyectosPermitidosAdminSup() {
            if (!modoAdmin || !sesionActual || esJeancarloSuperAdmin()) return null;
            if (!window.SUPERVISION_FB || typeof window.SUPERVISION_FB.obtenerPermisosAdminParaUsuario !== 'function') {
                return null;
            }
            const perms = window.SUPERVISION_FB.obtenerPermisosAdminParaUsuario(sesionActual.email || '', sesionActual.role || '');
            if (!perms || perms.supProyectosTodos !== false) return null;
            return new Set((Array.isArray(perms.supProyectos) ? perms.supProyectos : []).map(normalizarProyectoClaveDash).filter(Boolean));
        }

        function proyectoPermitidoParaAdminDash(nombreProyecto, setPermitidos) {
            if (!setPermitidos) return true;
            return setPermitidos.has(normalizarProyectoClaveDash(nombreProyecto));
        }

        function poblarSelectProyectosDashboard(lista) {
            const select = document.getElementById('filtroProyecto');
            if (!select) return;
            const prev = select.value || 'TODOS';
            const permitidos = obtenerProyectosPermitidosAdminSup();
            const unicos = Array.from(new Set((lista || []).filter(Boolean)))
                .filter(p => proyectoPermitidoParaAdminDash(p, permitidos))
                .sort((a, b) => a.localeCompare(b, 'es'));
            listaProyectosDisponibles = unicos;

            select.innerHTML = `<option value="TODOS">${permitidos ? 'Todos mis proyectos' : 'Todos los proyectos'}</option>`;
            unicos.forEach(p => {
                const opt = document.createElement('option');
                opt.value = p;
                opt.text = p;
                if (prev === p) opt.selected = true;
                select.appendChild(opt);
            });
        }

        window.addEventListener('pibrisa:catalogo-actualizado', () => {
            const proyectosLive = window.SUPERVISION_AUTH ? window.SUPERVISION_AUTH.getCachedProyectos() : [];
            const combinados = Array.from(new Set([...(listaProyectosDisponibles || []), ...proyectosLive]));
            poblarSelectProyectosDashboard(combinados);
        });

        window.addEventListener('pibrisa:admin-permisos-actualizados', () => {
            actualizarVisibilidadGeocercaDashboard();
            const proyectosLive = window.SUPERVISION_AUTH ? window.SUPERVISION_AUTH.getCachedProyectos() : [];
            poblarSelectProyectosDashboard(proyectosLive);
            if (rawDatasetMes || rawReportesAnioFB.length || rawHallazgosTodosFB.length) {
                reconstruirDatasetDashboardDesdeSnapshots();
            }
        });

        function poblarSelectSupervisoresDashboard(lista) {
            const select = document.getElementById('filtroSupervisor');
            if (!select) return;
            const prev = select.value || 'TODOS';
            const unicos = Array.from(new Set((lista || []).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'es'));

            select.innerHTML = '<option value="TODOS">Todos los supervisores</option>';
            unicos.forEach(s => {
                const opt = document.createElement('option');
                opt.value = s;
                opt.text = s;
                if (prev === s) opt.selected = true;
                select.appendChild(opt);
            });
        }

        let loadingDelayTimer = null;
        function showLoading() {
            if (loadingDelayTimer) { clearTimeout(loadingDelayTimer); loadingDelayTimer = null; }
            const ov = document.getElementById('overlay');
            if (ov) ov.style.display = 'flex';
        }
        function showLoadingDelayed(delayMs = 400) {
            if (loadingDelayTimer) clearTimeout(loadingDelayTimer);
            loadingDelayTimer = setTimeout(() => {
                loadingDelayTimer = null;
                showLoading();
            }, delayMs);
        }
        function hideLoading() {
            if (loadingDelayTimer) { clearTimeout(loadingDelayTimer); loadingDelayTimer = null; }
            const ov = document.getElementById('overlay');
            if (ov) ov.style.display = 'none';
        }

        function setRefreshSpin(spinning) {
            const icon = document.getElementById('iconConsultarDatos');
            if (icon) icon.classList.toggle('fa-spin', Boolean(spinning));
        }

        // =========================================================
        // CONSULTA DE DATOS POR SESIÓN (CACHÉ INSTANTÁNEO + SWR)
        // =========================================================
        const DATOS_CACHE_PREFIX = 'pibrisa_datos_ses_v1:';
        let consultaDatosSeq = 0;

        function getDatosCacheKey(mesVal, anio) {
            const role = sesionActual ? sesionActual.role : 'guest';
            const sup = sesionActual ? sesionActual.supervisor : '';
            return `${DATOS_CACHE_PREFIX}${role}:${sup}:${anio}-${mesVal}`;
        }

        function leerDatosCache(mesVal, anio) {
            try {
                const raw = sessionStorage.getItem(getDatosCacheKey(mesVal, anio));
                if (!raw) return null;
                const parsed = JSON.parse(raw);
                if (!parsed || !parsed.info) return null;
                if (Date.now() - Number(parsed.ts || 0) > 10 * 60 * 1000) return null;
                return parsed.info;
            } catch (e) {
                return null;
            }
        }

        function guardarDatosCache(mesVal, anio, info) {
            try {
                sessionStorage.setItem(getDatosCacheKey(mesVal, anio), JSON.stringify({
                    ts: Date.now(),
                    info
                }));
            } catch (e) {}
        }

        function invalidarDatosCacheSesion() {
            try {
                const toRemove = [];
                for (let i = 0; i < sessionStorage.length; i++) {
                    const k = sessionStorage.key(i);
                    if (k && k.startsWith(DATOS_CACHE_PREFIX)) toRemove.push(k);
                }
                toRemove.forEach(k => sessionStorage.removeItem(k));
            } catch (e) {}
        }

        function reconstruirDatasetDashboardDesdeSnapshots() {
            const mesNum = parseInt(document.getElementById('filtroMes').value, 10) || (new Date().getMonth() + 1);
            const anioNum = parseInt(document.getElementById('filtroAnio').value, 10) || new Date().getFullYear();

            const extraerAnioMesReporte = (r) => {
                let a = Number(r && r.anio);
                let m = Number(r && r.mes);
                if ((!a || !m) && r && r.fechaIso && /^\d{4}-\d{2}/.test(String(r.fechaIso))) {
                    const ps = String(r.fechaIso).split('-');
                    if (!a) a = parseInt(ps[0], 10);
                    if (!m) m = parseInt(ps[1], 10);
                }
                if ((!a || !m) && r && r.fecha) {
                    const dm = String(r.fecha).match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
                    if (dm) {
                        if (!a) a = parseInt(dm[3], 10);
                        if (!m) m = parseInt(dm[2], 10);
                    }
                }
                return { a, m };
            };

            const permitidosAdmin = obtenerProyectosPermitidosAdminSup();

            const reportesAnio = rawReportesAnioFB.filter(r => {
                if (!r || r.eliminado === true) return false;
                if (!proyectoPermitidoParaAdminDash(r.proyecto, permitidosAdmin)) return false;
                return extraerAnioMesReporte(r).a === anioNum;
            });
            const reportesMes = reportesAnio.filter(r => extraerAnioMesReporte(r).m === mesNum);
            const hallazgosPermitidos = permitidosAdmin
                ? rawHallazgosTodosFB.filter(h => h && proyectoPermitidoParaAdminDash(h.proyecto, permitidosAdmin))
                : rawHallazgosTodosFB;
            const programacionesMes = rawProgramacionesAnioFB.filter(p => {
                if (!p) return false;
                if (!proyectoPermitidoParaAdminDash(p.proyecto, permitidosAdmin)) return false;
                const pAnio = Number(p.anio) || parseInt(String(p.fechaProgramada || '').slice(0, 4), 10);
                const pMes = Number(p.mes) || parseInt(String(p.fechaProgramada || '').slice(5, 7), 10);
                return pAnio === anioNum && pMes === mesNum;
            });

            const anualRegistros = reportesAnio.map(r => ({
                m: Number(r.mes) || 1,
                p: r.proyecto || '',
                s: r.supervisor || '',
                c: 1
            }));

            const proySet = new Set(
                (listaProyectosDisponibles || []).filter(p => proyectoPermitidoParaAdminDash(p, permitidosAdmin))
            );
            reportesAnio.forEach(r => { if (r.proyecto) proySet.add(r.proyecto); });
            hallazgosPermitidos.forEach(h => { if (h.proyecto) proySet.add(h.proyecto); });
            programacionesMes.forEach(p => { if (p.proyecto) proySet.add(p.proyecto); });

            // Solo incluir supervisores activos del catálogo oficial (no arrastrar ex-supervisores del histórico)
            const supervisoresActivos = obtenerListaSupervisoresActivos();

            rawDatasetMes = {
                listaReportes: reportesMes,
                anualRegistros: anualRegistros,
                hallazgosLista: hallazgosPermitidos,
                programacionesMes: programacionesMes,
                proyectos: Array.from(proySet),
                supervisores: [...supervisoresActivos]
            };

            sincronizarSelectoresDesdeDataset(rawDatasetMes);
            aplicarFiltrosLocalesYRenderizar();
            if (reporteModalActual) {
                renderizarModalHallazgosDeReporte(reporteModalActual);
            }
        }

        function actualizarPieTendenciaAnual(anioNum) {
            const pie = document.getElementById('pieTendenciaAnual');
            if (!pie) return;
            if (anioCompletoCargadoDash === anioNum) {
                pie.innerHTML = `<i class="fas fa-check-circle text-success me-1"></i>Tendencia anual completa (${anioNum})`;
            } else {
                pie.innerHTML = `<i class="fas fa-info-circle me-1"></i>Mes seleccionado · <button type="button" class="btn btn-link btn-sm p-0 align-baseline text-decoration-none fw-semibold" id="btnCargarTendenciaAnual" onclick="cargarTendenciaAnualBajoDemanda()">Cargar año completo</button>`;
            }
        }

        async function cargarTendenciaAnualBajoDemanda() {
            if (!sesionActual || !window.SUPERVISION_FB) return;
            const anioNum = parseInt(document.getElementById('filtroAnio').value, 10) || new Date().getFullYear();
            if (anioCompletoCargadoDash === anioNum) return;
            const btn = document.getElementById('btnCargarTendenciaAnual');
            if (btn) {
                btn.disabled = true;
                btn.innerHTML = '<i class="fas fa-spinner fa-spin me-1"></i>Cargando...';
            }
            try {
                const reportesAnio = await window.SUPERVISION_FB.consultarReportesAnio(anioNum, sesionActual, { forzarRed: false });
                rawReportesAnioFB = Array.isArray(reportesAnio) ? reportesAnio : [];
                anioCompletoCargadoDash = anioNum;
                const mesNum = parseInt(document.getElementById('filtroMes').value, 10) || (new Date().getMonth() + 1);
                const snapKey = `dash_m_${sesionActual.uid || 'anon'}_${anioNum}_${mesNum}`;
                if (window.SUPERVISION_AUTH && typeof window.SUPERVISION_AUTH.setPageSnapshotCache === 'function') {
                    window.SUPERVISION_AUTH.setPageSnapshotCache(snapKey, {
                        reportes: rawReportesAnioFB,
                        hallazgos: rawHallazgosTodosFB,
                        programaciones: rawProgramacionesAnioFB,
                        anioCompleto: anioNum
                    });
                }
                actualizarPieTendenciaAnual(anioNum);
                reconstruirDatasetDashboardDesdeSnapshots();
            } catch (err) {
                console.error('Error cargando tendencia anual:', err);
                actualizarPieTendenciaAnual(anioNum);
                Swal.fire('Error', err.message || 'No se pudo cargar la tendencia anual.', 'error');
            }
        }

        async function asegurarHallazgosCerradosDash() {
            if (!sesionActual || !window.SUPERVISION_FB) return;
            if (cerradosCargadosDash || cargandoCerradosDash) return;
            if (sesionActual.role !== 'admin') {
                cerradosCargadosDash = true;
                return;
            }
            cargandoCerradosDash = true;
            try {
                const todos = await window.SUPERVISION_FB.consultarHallazgos(sesionActual, { incluirCerrados: true, forzarRed: false });
                rawHallazgosTodosFB = Array.isArray(todos) ? todos : [];
                cerradosCargadosDash = true;
                reconstruirDatasetDashboardDesdeSnapshots();
            } catch (err) {
                console.warn('No se pudieron cargar los hallazgos cerrados:', err);
            } finally {
                cargandoCerradosDash = false;
            }
        }

        async function consultarDatos(forzarRed = false, mostrarToast = forzarRed) {
            if (!sesionActual || !window.SUPERVISION_FB) return;
            const mesNum = parseInt(document.getElementById('filtroMes').value, 10) || (new Date().getMonth() + 1);
            const anioNum = parseInt(document.getElementById('filtroAnio').value, 10) || new Date().getFullYear();

            if (!forzarRed && primerSnapshotDashRecibido && anioSuscritoFB === anioNum && mesCargadoFB === mesNum && uidSuscritoFB === sesionActual.uid) {
                reconstruirDatasetDashboardDesdeSnapshots();
                return;
            }

            suscripcionDashSeq++;
            const mySeq = suscripcionDashSeq;
            const cambioUsuario = uidSuscritoFB !== sesionActual.uid;
            const cambioAnio = anioSuscritoFB !== anioNum;

            if (cambioUsuario) {
                cerradosCargadosDash = true;
                anioCompletoCargadoDash = null;
            } else if (cambioAnio) {
                anioCompletoCargadoDash = null;
            }

            if (forzarRed) {
                setRefreshSpin(true);
            }

            const snapKey = `dash_m2_${sesionActual.uid || 'anon'}_${anioNum}_${mesNum}`;
            const cachedSnap = (!forzarRed && window.SUPERVISION_AUTH && typeof window.SUPERVISION_AUTH.getPageSnapshotCache === 'function')
                ? window.SUPERVISION_AUTH.getPageSnapshotCache(snapKey)
                : null;

            if (cachedSnap && Array.isArray(cachedSnap.reportes)) {
                rawReportesAnioFB = cachedSnap.reportes;
                rawHallazgosTodosFB = Array.isArray(cachedSnap.hallazgos) ? cachedSnap.hallazgos : [];
                rawProgramacionesAnioFB = Array.isArray(cachedSnap.programaciones) ? cachedSnap.programaciones : [];
                if (cachedSnap.anioCompleto === anioNum) {
                    anioCompletoCargadoDash = anioNum;
                }
                actualizarPieTendenciaAnual(anioNum);
                reconstruirDatasetDashboardDesdeSnapshots();
            } else {
                showLoadingDelayed(forzarRed ? 150 : 350);
            }
            const alertNoDataEl = document.getElementById('alertNoData');
            if (alertNoDataEl) alertNoDataEl.style.display = 'none';

            try {
                // Si el año completo ya quedó guardado en caché local (IndexedDB), cargarlo automáticamente sin volver a pedir clic
                if (anioCompletoCargadoDash !== anioNum && window.SUPERVISION_FB && typeof window.SUPERVISION_FB.estaAnioReportesEnCache === 'function') {
                    const yaEnCache = await window.SUPERVISION_FB.estaAnioReportesEnCache(anioNum, sesionActual);
                    if (yaEnCache) {
                        anioCompletoCargadoDash = anioNum;
                    }
                }
                const incluirCerradosAhora = true;
                const reportesPromise = (anioCompletoCargadoDash === anioNum)
                    ? window.SUPERVISION_FB.consultarReportesAnio(anioNum, sesionActual, { forzarRed })
                    : window.SUPERVISION_FB.consultarReportesMes(anioNum, mesNum, sesionActual, { forzarRed });

                const progsPromise = window.SUPERVISION_FB.consultarProgramacionesMes(anioNum, mesNum, sesionActual, { forzarRed });
                const halsPromise = window.SUPERVISION_FB.consultarHallazgos(sesionActual, {
                    incluirCerrados: incluirCerradosAhora,
                    forzarRed
                });

                const [listaReportes, listaProgs, listaHals] = await Promise.all([
                    reportesPromise,
                    progsPromise,
                    halsPromise
                ]);

                if (mySeq !== suscripcionDashSeq) return;

                rawReportesAnioFB = Array.isArray(listaReportes) ? listaReportes : [];
                rawProgramacionesAnioFB = Array.isArray(listaProgs) ? listaProgs : [];
                rawHallazgosTodosFB = Array.isArray(listaHals) ? listaHals : [];
                cerradosCargadosDash = true;

                anioSuscritoFB = anioNum;
                mesCargadoFB = mesNum;
                uidSuscritoFB = sesionActual.uid;
                primerSnapshotDashRecibido = true;

                if (window.SUPERVISION_AUTH && typeof window.SUPERVISION_AUTH.setPageSnapshotCache === 'function') {
                    window.SUPERVISION_AUTH.setPageSnapshotCache(snapKey, {
                        reportes: rawReportesAnioFB,
                        hallazgos: rawHallazgosTodosFB,
                        programaciones: rawProgramacionesAnioFB,
                        anioCompleto: anioCompletoCargadoDash,
                        incluyeCerrados: true
                    });
                }

                actualizarPieTendenciaAnual(anioNum);
                hideLoading();
                setRefreshSpin(false);
                reconstruirDatasetDashboardDesdeSnapshots();

                if (mostrarToast) {
                    Swal.fire({
                        icon: 'success',
                        title: 'Datos actualizados',
                        toast: true, position: 'top-end', showConfirmButton: false, timer: 1400
                    });
                }
            } catch (err) {
                if (mySeq !== suscripcionDashSeq) return;
                hideLoading();
                setRefreshSpin(false);
                console.error('Error consultando Firestore Dashboard:', err);
                Swal.fire('Error', err.message || 'No se pudo consultar la base de datos.', 'error');
            }
        }

        function sincronizarSelectoresDesdeDataset(info) {
            if (!info) return;
            const proySet = new Set(listaProyectosDisponibles);
            (info.proyectos || []).forEach(p => { if (p) proySet.add(p); });
            (info.listaReportes || []).forEach(r => { if (r && r.proyecto) proySet.add(r.proyecto); });
            (info.hallazgosLista || []).forEach(h => { if (h && h.proyecto) proySet.add(h.proyecto); });
            const proyArr = Array.from(proySet);
            if (proyArr.length > 0) {
                if (window.SUPERVISION_AUTH && Array.isArray(info.proyectos) && info.proyectos.length > 0) {
                    window.SUPERVISION_AUTH.setCachedProyectos(info.proyectos);
                }
                poblarSelectProyectosDashboard(proyArr);
            }

            if (modoAdmin) {
                poblarSelectSupervisoresDashboard(obtenerListaSupervisoresActivos());
            }
        }

        function formatearHorasCierre(horas) {
            if (horas === null || horas === undefined || isNaN(Number(horas))) return '—';
            const h = Number(horas);
            if (h < 24) return `${h.toFixed(1)} h`;
            const dias = Math.floor(h / 24);
            const resto = Math.round(h % 24);
            return resto > 0 ? `${dias}d ${resto}h` : `${dias}d`;
        }

        function resumirHallazgosLocal(lista) {
            let abiertos = 0, enProceso = 0, cerrados = 0, vencidos = 0;
            let sumaHoras = 0, conteoHoras = 0, cerradosATiempo = 0, cerradosConLimite = 0;
            const conteoAreas = {};

            (lista || []).forEach(h => {
                if (h.estado === 'Cerrado') cerrados++;
                else if (h.estado === 'En Proceso') enProceso++;
                else abiertos++;
                if (h.vencido) vencidos++;
                if (h.estado === 'Cerrado') {
                    if (h.horasResolucion !== null && h.horasResolucion !== undefined && !isNaN(Number(h.horasResolucion))) {
                        sumaHoras += Number(h.horasResolucion);
                        conteoHoras++;
                    }
                    const lim = normalizarFechaClave(h.fechaLimite);
                    const cie = normalizarFechaClave(h.fechaCierre);
                    if (lim && cie) {
                        cerradosConLimite++;
                        if (cie <= lim) cerradosATiempo++;
                    }
                }
                const area = h.area || 'General';
                conteoAreas[area] = (conteoAreas[area] || 0) + 1;
            });

            const total = (lista || []).length;
            const areasRecurrentes = Object.keys(conteoAreas)
                .map(k => ({ area: k, cantidad: conteoAreas[k] }))
                .sort((a, b) => b.cantidad - a.cantidad)
                .slice(0, 6);

            return {
                total,
                abiertos,
                enProceso,
                cerrados,
                vencidos,
                tasaCierrePct: total > 0 ? Number(((cerrados / total) * 100).toFixed(1)) : null,
                cerradosATiempo,
                cerradosConLimite,
                cumplimientoSlaPct: cerradosConLimite > 0 ? Number(((cerradosATiempo / cerradosConLimite) * 100).toFixed(1)) : null,
                promedioHorasCierre: conteoHoras > 0 ? Number((sumaHoras / conteoHoras).toFixed(1)) : null,
                areasRecurrentes
            };
        }

        function filtrarPorSupervisorDesdeResumen(nombre) {
            const sel = document.getElementById('filtroSupervisor');
            if (!sel) return;
            sel.value = nombre;
            aplicarFiltrosLocalesYRenderizar();
            window.scrollTo({ top: 0, behavior: 'smooth' });
        }

        function renderizarResumenSupervisores(reportesFiltradosProy, hallazgosFiltradosProy) {
            const seccion = document.getElementById('seccionResumenSupervisores');
            const tbody = document.getElementById('tablaResumenSupervisores');
            if (!seccion || !tbody) return;

            const supFiltro = document.getElementById('filtroSupervisor')?.value || 'TODOS';
            if (!modoAdmin || supFiltro !== 'TODOS') {
                seccion.style.display = 'none';
                return;
            }

            const mapa = {};
            const registrarActivo = (nombre) => {
                const limpio = String(nombre || '').trim();
                if (!limpio) return null;
                const key = normSupervisorClave(limpio);
                if (!mapa[key]) {
                    mapa[key] = {
                        supervisor: limpio,
                        total: 0,
                        sumaPuntaje: 0,
                        conteoPuntaje: 0,
                        activos: 0,
                        vencidos: 0,
                        cerrados: 0,
                        sumaHorasCierre: 0,
                        conteoHorasCierre: 0
                    };
                }
                return mapa[key];
            };
            const buscarActivo = (nombre) => {
                const key = normSupervisorClave(nombre);
                return key ? (mapa[key] || null) : null;
            };

            // Solo mostrar supervisores activos actuales
            obtenerListaSupervisoresActivos().forEach(s => registrarActivo(s));

            (reportesFiltradosProy || []).forEach(r => {
                const row = buscarActivo(r.supervisor);
                if (!row) return;
                row.total++;
                if (r.puntaje !== null && r.puntaje !== undefined && !isNaN(Number(r.puntaje))) {
                    row.sumaPuntaje += Number(r.puntaje);
                    row.conteoPuntaje++;
                }
            });
            (hallazgosFiltradosProy || []).forEach(h => {
                const row = buscarActivo(h.supervisor);
                if (!row) return;
                if (h.estado === 'Cerrado') {
                    row.cerrados++;
                    if (h.horasResolucion !== null && h.horasResolucion !== undefined && !isNaN(Number(h.horasResolucion))) {
                        row.sumaHorasCierre += Number(h.horasResolucion);
                        row.conteoHorasCierre++;
                    }
                } else {
                    row.activos++;
                    if (h.vencido) row.vencidos++;
                }
            });

            const lista = Object.values(mapa).sort((a, b) => b.total - a.total || a.supervisor.localeCompare(b.supervisor, 'es'));
            if (lista.length === 0) {
                seccion.style.display = 'none';
                return;
            }

            tbody.innerHTML = lista.map(s => {
                const prom = s.conteoPuntaje > 0 ? (s.sumaPuntaje / s.conteoPuntaje) : null;
                let promHtml = '<span class="text-muted small">—</span>';
                if (prom !== null) {
                    const cls = prom >= 90 ? 'high' : (prom >= 75 ? 'mid' : 'low');
                    promHtml = `<span class="score-text ${cls}">${prom.toFixed(1)}%</span>`;
                }
                const activosHtml = s.activos > 0
                    ? `<span class="fw-bold ${s.vencidos > 0 ? 'text-danger' : 'text-warning'} num-tabular">${s.activos}</span>${s.vencidos > 0 ? ` <small class="text-danger">(${s.vencidos} venc.)</small>` : ''}`
                    : '<span class="text-success fw-semibold num-tabular">0</span>';
                const promCierre = s.conteoHorasCierre > 0 ? (s.sumaHorasCierre / s.conteoHorasCierre) : null;
                const promCierreHtml = promCierre !== null
                    ? `<span class="fw-semibold num-tabular">${formatearHorasCierre(promCierre)}</span>`
                    : '<span class="text-muted small">—</span>';
                const supEsc = escapeHtml(s.supervisor);
                const supJs = escapeHtml(s.supervisor).replace(/'/g, '&#39;');
                return `
                    <tr>
                        <td>${renderSupAdminHtml(s.supervisor, { size: 'sm', badge: true })}</td>
                        <td class="text-center fw-bold num-tabular">${s.total}</td>
                        <td class="text-center">${promHtml}</td>
                        <td class="text-center">${activosHtml}</td>
                        <td class="text-center text-success fw-semibold num-tabular">${s.cerrados}</td>
                        <td class="text-center">${promCierreHtml}</td>
                        <td class="text-center">
                            <button type="button" class="btn-filtrar-sup" onclick="filtrarPorSupervisorDesdeResumen('${supJs}')">
                                <i class="fas fa-filter me-1"></i>Ver
                            </button>
                        </td>
                    </tr>
                `;
            }).join('');

            seccion.style.display = 'flex';
        }

        function aplicarFiltrosLocalesYRenderizar() {
            if (!rawDatasetMes) return;
            const mesVal = document.getElementById('filtroMes').value;
            const anio = document.getElementById('filtroAnio').value;
            const mesNum = parseInt(mesVal, 10) || (new Date().getMonth() + 1);
            const anioNum = parseInt(anio, 10) || new Date().getFullYear();

            const proyFiltro = document.getElementById('filtroProyecto')?.value || 'TODOS';
            const supFiltro = modoAdmin ? (document.getElementById('filtroSupervisor')?.value || 'TODOS') : 'TODOS';
            const norm = v => String(v || '').trim().toLowerCase();

            const reportesPorProy = (rawDatasetMes.listaReportes || []).filter(r =>
                proyFiltro === 'TODOS' || norm(r.proyecto) === norm(proyFiltro)
            );
            const hallazgosPorProy = (rawDatasetMes.hallazgosLista || []).filter(h =>
                proyFiltro === 'TODOS' || norm(h.proyecto) === norm(proyFiltro)
            );

            renderizarResumenSupervisores(reportesPorProy, hallazgosPorProy);

            const listaReportes = reportesPorProy.filter(r =>
                supFiltro === 'TODOS' || norm(r.supervisor) === norm(supFiltro)
            );
            const hallazgosLista = hallazgosPorProy.filter(h =>
                supFiltro === 'TODOS' || norm(h.supervisor) === norm(supFiltro)
            );

            // Puntaje promedio
            let sumaPuntaje = 0, conteoPuntaje = 0;
            listaReportes.forEach(r => {
                if (r.puntaje !== null && r.puntaje !== undefined && !isNaN(Number(r.puntaje))) {
                    sumaPuntaje += Number(r.puntaje);
                    conteoPuntaje++;
                }
            });
            const puntajePromedio = conteoPuntaje > 0 ? Number((sumaPuntaje / conteoPuntaje).toFixed(1)) : null;

            // Gráfico por día del mes
            const diasEnMes = new Date(anioNum, mesNum, 0).getDate();
            const labelsDia = [];
            const dataDia = new Array(diasEnMes).fill(0);
            for (let d = 1; d <= diasEnMes; d++) labelsDia.push(String(d));
            listaReportes.forEach(r => {
                const diaNum = Number(r.dia) || parseInt(String(r.fecha || '').split('/')[0], 10);
                if (diaNum >= 1 && diaNum <= diasEnMes) dataDia[diaNum - 1]++;
            });

            // Gráfico anual por mes
            const dataAnual = new Array(12).fill(0);
            (rawDatasetMes.anualRegistros || []).forEach(a => {
                if (proyFiltro !== 'TODOS' && norm(a.p) !== norm(proyFiltro)) return;
                if (supFiltro !== 'TODOS' && norm(a.s) !== norm(supFiltro)) return;
                const m = Number(a.m);
                if (m >= 1 && m <= 12) dataAnual[m - 1] += Number(a.c || 0);
            });

            // Tercer gráfico: por Proyecto si TODOS, por Ubicación si proyecto específico
            const agrupaPorProyecto = (proyFiltro === 'TODOS');
            const mapaGrupo = {};
            listaReportes.forEach(r => {
                const clave = agrupaPorProyecto
                    ? (r.proyecto || 'Sin proyecto')
                    : (r.ubicacion || 'Sin ubicación');
                mapaGrupo[clave] = (mapaGrupo[clave] || 0) + 1;
            });
            const gruposOrdenados = Object.entries(mapaGrupo).sort((a, b) => b[1] - a[1]);

            const dataCompuesta = {
                totalSupervisiones: listaReportes.length,
                puntajePromedio,
                listaReportes,
                hallazgosLista,
                hallazgosResumen: resumirHallazgosLocal(hallazgosLista),
                datosGraficoDia: { labels: labelsDia, data: dataDia },
                datosGraficoAnual: { labels: mesesCortos, data: dataAnual },
                supervisionesPorUbicacion: {
                    modo: agrupaPorProyecto ? 'proyecto' : 'ubicacion',
                    labels: gruposOrdenados.map(x => x[0]),
                    data: gruposOrdenados.map(x => x[1])
                }
            };

            const alertNoData = document.getElementById('alertNoData');
            if (alertNoData) {
                alertNoData.style.display = listaReportes.length === 0 ? 'block' : 'none';
            }

            renderizarDashboard(dataCompuesta, mesVal, anio);
            renderizarTableroEjecutivo({
                mesVal,
                anio,
                proyFiltro,
                supFiltro,
                reportesMes: listaReportes,
                hallazgosFiltrados: hallazgosLista,
                hallazgosTodosSup: (rawDatasetMes.hallazgosLista || []).filter(h =>
                    supFiltro === 'TODOS' || norm(h.supervisor) === norm(supFiltro)
                ),
                programacionesMes: (rawDatasetMes.programacionesMes || []).filter(p =>
                    (proyFiltro === 'TODOS' || norm(p.proyecto) === norm(proyFiltro)) &&
                    (supFiltro === 'TODOS' || norm(p.supervisor) === norm(supFiltro))
                )
            });
        }

        function renderizarDashboard(data, mesVal, anio) {
            document.getElementById('dashboardContent').style.display = 'block';
            ultimoDashboardData = data;
            datosTablaGlobal = (data.listaReportes || []).slice();
            ordenarDatosPorFecha(datosTablaGlobal, 'desc');

            datosHallazgosGlobal = Array.isArray(data.hallazgosLista) ? data.hallazgosLista.slice() : [];

            renderizarKPIsDashboard(data, mesVal, anio);
            renderizarHallazgos();

            const nombreMes = mesesNombres[parseInt(mesVal, 10) - 1];

            const commonOpts = (titulo) => ({
                responsive: true, maintainAspectRatio: false,
                plugins: { 
                    title: { display: true, text: titulo, font: {size: 12} }, 
                    legend: { display: false },
                    tooltip: { callbacks: { label: ctx => `Supervisiones: ${ctx.raw}` } }
                }
            });

            const esOscuroChart = document.documentElement.classList.contains('modo-oscuro');
            const chartTextColor = esOscuroChart ? '#cbd5e1' : '#666666';
            const chartGridColor = esOscuroChart ? 'rgba(148, 163, 184, 0.18)' : 'rgba(0, 0, 0, 0.1)';
            const chartTitleColor = esOscuroChart ? '#f1f5f9' : '#2c3e50';
            Chart.defaults.color = chartTextColor;
            Chart.defaults.borderColor = chartGridColor;
            if (Chart.defaults.plugins && Chart.defaults.plugins.title) {
                Chart.defaults.plugins.title.color = chartTitleColor;
            }

            // 1. Gráfico mensual (actualización en sitio sin parpadeo)
            const tituloMensual = `Supervisiones Diarias - ${nombreMes} ${anio}`;
            const nuevaSigMensual = JSON.stringify([esOscuroChart, tituloMensual, data.datosGraficoDia.labels, data.datosGraficoDia.data]);
            if (!chartMensual) {
                const ctxMensual = document.getElementById('chartMensual');
                chartMensual = new Chart(ctxMensual, {
                    type: 'bar',
                    data: {
                        labels: data.datosGraficoDia.labels,
                        datasets: [{ label: 'Supervisiones', data: data.datosGraficoDia.data, backgroundColor: '#3498db', borderRadius: 4 }]
                    },
                    options: {
                        ...commonOpts(tituloMensual),
                        animation: { duration: 260 },
                        scales: {
                            x: { title: { display: true, text: 'Día del mes', font: { weight: 'bold', size: 10 } }, ticks: { font: { size: 9 } } },
                            y: { title: { display: true, text: 'N° Supervisiones', font: { weight: 'bold', size: 10 } }, beginAtZero: true, ticks: { precision: 0, font: { size: 9 } } }
                        }
                    }
                });
                sigChartMensual = nuevaSigMensual;
            } else if (sigChartMensual !== nuevaSigMensual) {
                chartMensual.data.labels = data.datosGraficoDia.labels;
                chartMensual.data.datasets[0].data = data.datosGraficoDia.data;
                chartMensual.options.plugins.title.text = tituloMensual;
                chartMensual.options.plugins.title.color = chartTitleColor;
                chartMensual.update('none');
                sigChartMensual = nuevaSigMensual;
            }

            // 2. Gráfico anual (actualización en sitio sin parpadeo)
            const tituloAnual = `Tendencia Anual - ${anio}`;
            const nuevaSigAnual = JSON.stringify([esOscuroChart, tituloAnual, data.datosGraficoAnual.labels, data.datosGraficoAnual.data]);
            if (!chartAnual) {
                const ctxAnual = document.getElementById('chartAnual');
                chartAnual = new Chart(ctxAnual, {
                    type: 'line',
                    data: {
                        labels: data.datosGraficoAnual.labels,
                        datasets: [{
                            label: 'Supervisiones', data: data.datosGraficoAnual.data,
                            borderColor: '#3498db', backgroundColor: 'rgba(52, 152, 219, 0.1)',
                            fill: true, tension: 0.3,
                            pointBackgroundColor: '#3498db', pointBorderColor: '#fff',
                            pointBorderWidth: 2, pointRadius: 4
                        }]
                    },
                    options: {
                        ...commonOpts(tituloAnual),
                        animation: { duration: 260 },
                        scales: {
                            x: { ticks: { font: { size: 9 } } },
                            y: { title: { display: true, text: 'Supervisiones', font: { weight: 'bold', size: 10 } }, beginAtZero: true, ticks: { precision: 0, font: { size: 9 } } }
                        }
                    }
                });
                sigChartAnual = nuevaSigAnual;
            } else if (sigChartAnual !== nuevaSigAnual) {
                chartAnual.data.labels = data.datosGraficoAnual.labels;
                chartAnual.data.datasets[0].data = data.datosGraficoAnual.data;
                chartAnual.options.plugins.title.text = tituloAnual;
                chartAnual.options.plugins.title.color = chartTitleColor;
                chartAnual.update('none');
                sigChartAnual = nuevaSigAnual;
            }

            // 3. Gráfico por Proyecto / Ubicación (actualización en sitio sin parpadeo)
            const seccion = document.getElementById('seccionUbicaciones');
            const labelsUbi = data.supervisionesPorUbicacion?.labels || [];
            const dataUbi = data.supervisionesPorUbicacion?.data || [];
            const esPorProyecto = data.supervisionesPorUbicacion?.modo === 'proyecto';
            const tituloUbiEl = document.getElementById('tituloGraficoUbicacion');
            if (tituloUbiEl) {
                tituloUbiEl.innerHTML = esPorProyecto
                    ? '<i class="fas fa-info-circle me-1"></i>Supervisiones por proyecto'
                    : '<i class="fas fa-info-circle me-1"></i>Supervisiones por ubicación';
            }

            if (labelsUbi.length > 0) {
                seccion.style.display = 'block';
                const tituloUbi = `${esPorProyecto ? 'Supervisiones por Proyecto' : 'Supervisiones por Ubicación'} - ${nombreMes} ${anio}`;
                const ejeXTexto = esPorProyecto ? 'Proyecto' : 'Ubicación';
                const nuevaSigUbi = JSON.stringify([esOscuroChart, tituloUbi, ejeXTexto, labelsUbi, dataUbi]);
                if (!chartUbicaciones) {
                    const ctxUbi = document.getElementById('chartUbicaciones');
                    chartUbicaciones = new Chart(ctxUbi, {
                        type: 'bar',
                        data: {
                            labels: labelsUbi,
                            datasets: [{
                                label: esPorProyecto ? 'Supervisiones por Proyecto' : 'Supervisiones por Ubicación',
                                data: dataUbi,
                                backgroundColor: ['#3498db','#2ecc71','#e74c3c','#f39c12','#9b59b6','#1abc9c','#e67e22','#34495e','#16a085','#c0392b','#8e44ad','#27ae60','#d35400','#2980b9','#7f8c8d'],
                                borderRadius: 5
                            }]
                        },
                        options: {
                            responsive: true, maintainAspectRatio: false,
                            animation: { duration: 260 },
                            plugins: {
                                title: { display: true, text: tituloUbi, font: { size: 12 }, color: chartTitleColor },
                                legend: { display: false },
                                tooltip: { callbacks: { label: ctx => `Supervisiones: ${ctx.raw}` } }
                            },
                            scales: {
                                x: { title: { display: true, text: ejeXTexto, font: { weight: 'bold', size: 10 } }, ticks: { font: { size: 9 } } },
                                y: { title: { display: true, text: 'N° Supervisiones', font: { weight: 'bold', size: 10 } }, beginAtZero: true, ticks: { precision: 0, font: { size: 9 } } }
                            }
                        }
                    });
                    sigChartUbicaciones = nuevaSigUbi;
                } else if (sigChartUbicaciones !== nuevaSigUbi) {
                    chartUbicaciones.data.labels = labelsUbi;
                    chartUbicaciones.data.datasets[0].label = esPorProyecto ? 'Supervisiones por Proyecto' : 'Supervisiones por Ubicación';
                    chartUbicaciones.data.datasets[0].data = dataUbi;
                    chartUbicaciones.options.plugins.title.text = tituloUbi;
                    chartUbicaciones.options.plugins.title.color = chartTitleColor;
                    chartUbicaciones.options.scales.x.title.text = ejeXTexto;
                    chartUbicaciones.update('none');
                    sigChartUbicaciones = nuevaSigUbi;
                }
            } else {
                seccion.style.display = 'none';
                if (chartUbicaciones) {
                    chartUbicaciones.destroy();
                    chartUbicaciones = null;
                    sigChartUbicaciones = '';
                }
            }

            filtrarTablaLocal();
            if (modoAdmin) {
                renderizarPanelMapaYTiempos(tabDashboardActual === 'mapa');
            }
        }

        function parseHoraReporteSegundos(horaStr) {
            if (window.SUPERVISION_FB && typeof window.SUPERVISION_FB.parseHoraASegundos === 'function') {
                return window.SUPERVISION_FB.parseHoraASegundos(horaStr);
            }
            if (!horaStr) return -1;
            const raw = String(horaStr).trim().toLowerCase();
            const m = raw.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(a\.?\s*m\.?|p\.?\s*m\.?)?/i);
            if (!m) return -1;
            let hh = parseInt(m[1], 10);
            const mm = parseInt(m[2], 10);
            const ss = m[3] ? parseInt(m[3], 10) : 0;
            const ampm = m[4] ? m[4].replace(/[\s.]/g, '') : '';
            if (ampm === 'pm' && hh < 12) hh += 12;
            if (ampm === 'am' && hh === 12) hh = 0;
            if (hh < 0 || hh > 23 || mm < 0 || mm > 59 || ss < 0 || ss > 59) return -1;
            return hh * 3600 + mm * 60 + ss;
        }

        function formatearHoraCortaTabla(horaStr) {
            if (!horaStr) return '';
            const seg = parseHoraReporteSegundos(horaStr);
            if (seg < 0) return String(horaStr).trim().slice(0, 8);
            const hh = Math.floor(seg / 3600);
            const mm = Math.floor((seg % 3600) / 60);
            const suf = hh >= 12 ? 'p.m.' : 'a.m.';
            const h12 = (hh % 12) || 12;
            return `${String(h12).padStart(2, '0')}:${String(mm).padStart(2, '0')} ${suf}`;
        }

        function ordenarDatosPorFecha(datos, direccion = 'desc') {
            return datos.sort((a, b) => {
                let cmp = 0;
                if (window.SUPERVISION_FB && typeof window.SUPERVISION_FB.compararFechaHoraDesc === 'function') {
                    cmp = window.SUPERVISION_FB.compararFechaHoraDesc(
                        a.fechaIso || a.fecha, a.hora,
                        b.fechaIso || b.fecha, b.hora,
                        a.updatedAtMs, b.updatedAtMs,
                        a.id || a.reporteId, b.id || b.reporteId
                    );
                } else {
                    const fechaA = a.fechaIso || String(a.fecha || '').split('/').reverse().join('-');
                    const fechaB = b.fechaIso || String(b.fecha || '').split('/').reverse().join('-');
                    cmp = fechaB.localeCompare(fechaA);
                    if (cmp === 0) {
                        const sA = parseHoraReporteSegundos(a.hora);
                        const sB = parseHoraReporteSegundos(b.hora);
                        if (sA !== sB) cmp = sB - sA;
                    }
                    if (cmp === 0) cmp = (Number(b.updatedAtMs) || 0) - (Number(a.updatedAtMs) || 0);
                }
                return direccion === 'asc' ? -cmp : cmp;
            });
        }

        function filtrarTablaLocal() {
            const texto = (document.getElementById('filtroTabla')?.value || '').trim().toLowerCase();
            if (!texto) {
                renderizarTabla(datosTablaGlobal);
                return;
            }
            const filas = datosTablaGlobal.filter(item =>
                (item.proyecto || '').toLowerCase().includes(texto) ||
                (item.supervisor || '').toLowerCase().includes(texto) ||
                (item.ubicacion || '').toLowerCase().includes(texto) ||
                (item.subUbicacion || '').toLowerCase().includes(texto) ||
                (item.fecha || '').includes(texto)
            );
            renderizarTabla(filas);
        }

        // =========================================================
        // PDF
        // =========================================================
        function limpiarVisorPDF() {
            const body = document.getElementById('pdfModalBody');
            if (body) body.innerHTML = '';
            pdfDescargaActualFn = null;
            const btnDesc = document.getElementById('btnDescargarPdfModal');
            if (btnDesc) btnDesc.style.display = 'none';
        }

        function verPDF(url) {
            if(!url) return;
            let previewUrl = url;
            if (url.includes('/view')) {
                previewUrl = url.replace(/\/view.*/, '/preview');
            }
            const titleEl = document.getElementById('modalPdfTitle');
            if (titleEl) titleEl.innerHTML = '<i class="fas fa-file-pdf me-2"></i>Visualizador de Reporte de Supervisión';
            const btnDesc = document.getElementById('btnDescargarPdfModal');
            if (btnDesc) btnDesc.style.display = 'none';
            pdfDescargaActualFn = null;

            const body = document.getElementById('pdfModalBody');
            if (body) {
                body.innerHTML = '';
                const iframe = document.createElement('iframe');
                iframe.id = 'iframePDF';
                iframe.className = 'modal-pdf-iframe';
                iframe.setAttribute('allow', 'autoplay');
                iframe.src = previewUrl;
                body.appendChild(iframe);
            }
            modalPDF.show();
        }

        function getDriveId(url) {
            if (!url) return null;
            let match = url.match(/\/d\/([a-zA-Z0-9-_]+)/);
            if (match) return match[1];
            match = url.match(/id=([a-zA-Z0-9-_]+)/);
            return match ? match[1] : null;
        }

        function descargarPDF(url) {
            const id = getDriveId(url);
            if (id) window.open(`https://drive.google.com/uc?export=download&id=${id}`, '_blank');
            else Swal.fire('Error', 'No se pudo obtener el ID del archivo', 'error');
        }

        async function compartirPDF(url, supervisor, fecha) {
            if (navigator.share) {
                try {
                    await navigator.share({
                        title: `Supervisión - ${supervisor} (${fecha})`,
                        text: `Reporte de supervisión del ${fecha}`,
                        url: url
                    });
                } catch (err) { console.log('Error compartiendo:', err); }
            } else {
                navigator.clipboard.writeText(url).then(() => {
                    Swal.fire({ icon: 'success', title: 'Enlace copiado', text: 'El enlace del reporte se copió al portapapeles.', timer: 2000, showConfirmButton: false });
                });
            }
        }

        // =========================================================
        // TABLA PRINCIPAL + SELECCIÓN MÚLTIPLE (MODO ADMIN)
        // =========================================================
        let seleccionHistorialIds = new Set();
        let listaHistorialVisibleActual = [];

        function actualizarBarraLoteHistorial() {
            const bar = document.getElementById('historialBatchBar');
            const countEl = document.getElementById('historialBatchCount');
            const chkTodos = document.getElementById('chkHistorialTodos');
            const thSel = document.getElementById('thHistorialSelect');
            if (thSel) thSel.style.display = modoAdmin ? '' : 'none';

            if (!modoAdmin) {
                seleccionHistorialIds.clear();
                if (bar) bar.style.display = 'none';
                if (chkTodos) { chkTodos.checked = false; chkTodos.indeterminate = false; }
                return;
            }

            const visiblesIds = listaHistorialVisibleActual
                .map(it => String(it.id || it.reporteId || ''))
                .filter(Boolean);
            const setVis = new Set(visiblesIds);
            // Mantener solo los seleccionados que siguen visibles en la tabla actual
            seleccionHistorialIds.forEach(id => { if (!setVis.has(id)) seleccionHistorialIds.delete(id); });

            const selCount = seleccionHistorialIds.size;
            if (countEl) countEl.textContent = String(selCount);
            if (bar) bar.style.display = selCount > 0 ? 'flex' : 'none';

            if (chkTodos) {
                chkTodos.checked = visiblesIds.length > 0 && selCount === visiblesIds.length;
                chkTodos.indeterminate = selCount > 0 && selCount < visiblesIds.length;
            }
        }

        function toggleSeleccionHistorialItem(rid, checked) {
            if (!modoAdmin || !rid) return;
            if (checked) seleccionHistorialIds.add(rid);
            else seleccionHistorialIds.delete(rid);
            const tr = document.querySelector(`#tablaCuerpo tr[data-rid="${CSS.escape(rid)}"]`);
            if (tr) tr.classList.toggle('row-selected-batch', !!checked);
            actualizarBarraLoteHistorial();
        }

        function toggleSeleccionTodosHistorial(checked) {
            if (!modoAdmin) return;
            listaHistorialVisibleActual.forEach(it => {
                const rid = String(it.id || it.reporteId || '');
                if (!rid) return;
                if (checked) seleccionHistorialIds.add(rid);
                else seleccionHistorialIds.delete(rid);
            });
            document.querySelectorAll('#tablaCuerpo .chk-historial-item').forEach(chk => {
                chk.checked = !!checked;
                const tr = chk.closest('tr');
                if (tr) tr.classList.toggle('row-selected-batch', !!checked);
            });
            actualizarBarraLoteHistorial();
        }

        function limpiarSeleccionHistorial() {
            seleccionHistorialIds.clear();
            document.querySelectorAll('#tablaCuerpo .chk-historial-item').forEach(chk => {
                chk.checked = false;
                const tr = chk.closest('tr');
                if (tr) tr.classList.remove('row-selected-batch');
            });
            actualizarBarraLoteHistorial();
        }

        async function confirmarEliminarSeleccionadosHistorial() {
            if (!modoAdmin || !seleccionHistorialIds.size) return;
            const ids = Array.from(seleccionHistorialIds);
            const result = await swalConInput({
                title: `¿Mover ${ids.length} reporte${ids.length === 1 ? '' : 's'} a la papelera?`,
                html: `<p class="mb-0">Los <strong>${ids.length}</strong> reporte(s) seleccionados se moverán a la Papelera de Reciclaje y podrás restaurarlos cuando necesites.</p>`,
                icon: 'warning',
                showCancelButton: true,
                confirmButtonText: `Sí, mover (${ids.length})`,
                confirmButtonColor: '#dc2626',
                cancelButtonText: 'Cancelar',
                allowOutsideClick: false
            });
            restaurarEstadoBody();
            if (!result.isConfirmed) return;

            showLoading();
            try {
                await window.SUPERVISION_FB.moverReportesAPapeleraLote(
                    ids,
                    (sesionActual && (sesionActual.displayName || sesionActual.supervisor)) || 'ADMINISTRADOR'
                );
                const idSet = new Set(ids);
                rawReportesAnioFB = rawReportesAnioFB.filter(r => !idSet.has(String(r.id || r.reporteId || '')));
                seleccionHistorialIds.clear();
                reconstruirDatasetDashboardDesdeSnapshots();
                hideLoading();
                Swal.fire({
                    icon: 'success',
                    title: `${ids.length} reporte(s) movidos a la papelera`,
                    toast: true, position: 'top-end', showConfirmButton: false, timer: 2200
                });
            } catch (e) {
                hideLoading();
                console.error(e);
                Swal.fire('Error', e.message || 'No se pudieron mover los reportes seleccionados.', 'error');
            }
        }

        function renderizarTabla(lista) {
            const tbody = document.getElementById('tablaCuerpo');
            const aviso = document.getElementById('sinResultadosFiltro');
            listaHistorialVisibleActual = Array.isArray(lista) ? lista : [];
            tbody.innerHTML = '';

            if (listaHistorialVisibleActual.length === 0) {
                aviso.style.display = 'block';
                actualizarBarraLoteHistorial();
                return;
            }
            aviso.style.display = 'none';

            listaHistorialVisibleActual.forEach((item) => {
                const origIndex = datosTablaGlobal.indexOf(item);
                const rid = String(item.id || item.reporteId || '');
                const isSelected = modoAdmin && rid && seleccionHistorialIds.has(rid);
                let botones = '<span class="text-muted small">-</span>';

                const esSuperAdmin = esJeancarloSuperAdmin();
                const btnEdit = esSuperAdmin
                    ? `<button class="btn btn-action btn-edit" onclick="abrirEditarReporte(${origIndex})" title="Editar Proyecto / Ubicación / Sub-Ubicación"><i class="fas fa-pen"></i></button>`
                    : '';

                if (item.url && item.url.includes('http')) {
                    const btnVer = `<button class="btn btn-action btn-pdf" onclick="verPDF('${item.url}')" title="Ver Reporte"><i class="fas fa-eye"></i></button>`;
                    const btnShare = `<button class="btn btn-action btn-share" onclick="compartirPDF('${item.url}', '${(item.supervisor||'').replace(/'/g,'')}', '${item.fecha}')" title="Compartir"><i class="fas fa-share-alt"></i></button>`;
                    const btnDownload = `<button class="btn btn-action btn-download" onclick="descargarPDF('${item.url}')" title="Descargar"><i class="fas fa-download"></i></button>`;
                    const btnDelete = modoAdmin
                        ? `<button class="btn btn-action btn-delete" onclick="confirmarEliminar(${origIndex})" title="Eliminar"><i class="fas fa-trash-alt"></i></button>`
                        : '';

                    botones = `<div class="d-flex justify-content-center flex-nowrap">${btnVer}${btnShare}${btnDownload}${btnEdit}${btnDelete}</div>`;
                } else {
                    const copiaLocal = rid && mapaReportesLocalesPorId.has(rid) ? mapaReportesLocalesPorId.get(rid) : null;
                    const ridEscAttr = escapeHtml(rid).replace(/'/g, "\\'");
                    const btnReintentoLocal = (copiaLocal && copiaLocal.pdfBase64)
                        ? `<button class="btn btn-action btn-pdf" onclick="reintentarPdfLocalDesdeRevision('${ridEscAttr}')" title="PDF guardado en este dispositivo · Clic para reintentar subida ahora"><i class="fas fa-cloud-upload-alt"></i></button>`
                        : '';
                    if (modoAdmin) {
                        const btnSyncFaltante = esSuperAdmin
                            ? `<button class="btn btn-action btn-share" onclick="abrirImportarDesdeSheets()" title="PDF sin enlazar · Clic para sincronizar faltantes desde Sheets"><i class="fas fa-sync-alt"></i></button>`
                            : '';
                        botones = `<div class="d-flex justify-content-center align-items-center flex-nowrap">
                            ${btnReintentoLocal}
                            ${btnSyncFaltante}
                            ${btnEdit}
                            <button class="btn btn-action btn-delete" onclick="confirmarEliminar(${origIndex})" title="Eliminar"><i class="fas fa-trash-alt"></i></button>
                        </div>`;
                    } else if (btnReintentoLocal) {
                        botones = `<div class="d-flex justify-content-center align-items-center flex-nowrap">${btnReintentoLocal}</div>`;
                    } else {
                        botones = '<span class="badge bg-light text-muted border" title="El archivo PDF aún no termina de sincronizarse desde el dispositivo de origen">Sin PDF</span>';
                    }
                }

                const supervisor = item.supervisor || '-';
                const proyectoBadge = item.proyecto ? `<span class="badge badge-proyecto me-1 mb-1">${escapeHtml(item.proyecto)}</span>` : '';
                const ubicacion = item.ubicacion ? `<span class="badge badge-ubicacion">${escapeHtml(item.ubicacion)}</span>` : '';
                const ubicacionCompuesta = (proyectoBadge || ubicacion) ? `${proyectoBadge}${ubicacion}` : '<span class="text-muted small">-</span>';
                const subUbicacion = item.subUbicacion ? `<span class="badge badge-sub">${escapeHtml(item.subUbicacion)}</span>` : '<span class="text-muted small">-</span>';

                let puntajeHtml = '<span class="text-muted small">—</span>';
                if (item.puntaje !== null && item.puntaje !== undefined && !isNaN(Number(item.puntaje))) {
                    const pNum = Number(item.puntaje);
                    const cls = pNum >= 90 ? 'high' : (pNum >= 75 ? 'mid' : 'low');
                    puntajeHtml = `<span class="score-text ${cls}">${pNum.toFixed(1)}%</span>`;
                }

                let hallazgosHtml = '<span class="text-muted small">—</span>';
                if (item.hallazgos !== null && item.hallazgos !== undefined && !isNaN(Number(item.hallazgos))) {
                    const hNum = parseInt(item.hallazgos, 10);
                    if (hNum > 0) {
                        hallazgosHtml = `<button type="button" class="hallazgo-count-btn" onclick="abrirHallazgosDeReporte(${origIndex})" title="Ver hallazgos de este reporte"><i class="fas fa-exclamation-circle"></i>${hNum}</button>`;
                    } else {
                        hallazgosHtml = '<span class="text-success fw-semibold num-tabular">0</span>';
                    }
                }

                const tdSelect = modoAdmin
                    ? `<td class="text-center col-select-admin">
                        <input type="checkbox" class="form-check-input chk-historial-item" data-rid="${escapeHtml(rid)}" ${isSelected ? 'checked' : ''} onchange="toggleSeleccionHistorialItem('${escapeHtml(rid).replace(/'/g, "\\'")}', this.checked)" aria-label="Seleccionar reporte">
                    </td>`
                    : '';

                const tr = document.createElement('tr');
                if (rid) tr.setAttribute('data-rid', rid);
                if (isSelected) tr.classList.add('row-selected-batch');
                tr.innerHTML = `
                    ${tdSelect}
                    <td class="fw-bold num-tabular">
                        <div>${escapeHtml(item.fecha)}</div>
                        ${item.hora ? `<div class="text-muted fw-normal" style="font-size:0.74rem;"><i class="far fa-clock me-1"></i>${escapeHtml(formatearHoraCortaTabla(item.hora))}</div>` : ''}
                    </td>
                    <td>${renderSupAdminHtml(supervisor, { size: 'xs', badge: true })}</td>
                    <td>${ubicacionCompuesta}</td>
                    <td>${subUbicacion}</td>
                    <td class="text-center">${puntajeHtml}</td>
                    <td class="text-center">${hallazgosHtml}</td>
                    <td class="text-center">${botones}</td>
                `;
                tbody.appendChild(tr);
            });

            actualizarBarraLoteHistorial();
        }

        // =========================================================
        // EDITAR PROYECTO / UBICACIÓN / SUB-UBICACIÓN (SOLO ADMIN)
        // =========================================================
        function obtenerCatalogosEdicionReporte() {
            const cat = window.SUPERVISION_CATALOGOS || {};
            const cfgProy = (cat.CONFIG_PROYECTOS && cat.CONFIG_PROYECTOS.proyectos) || {};
            const cfgSub = cat.CONFIG_SUB_UBICACIONES || {};
            const proyectosMap = {};
            Object.keys(cfgProy).forEach(p => {
                proyectosMap[p] = Array.isArray(cfgProy[p]) ? [...cfgProy[p]] : [];
            });
            (listaProyectosDisponibles || []).forEach(p => {
                if (p && !proyectosMap[p]) proyectosMap[p] = [];
            });
            (rawReportesAnioFB || []).forEach(r => {
                const p = String(r && r.proyecto || '').trim();
                const u = String(r && r.ubicacion || '').trim();
                if (p) {
                    if (!proyectosMap[p]) proyectosMap[p] = [];
                    if (u && !proyectosMap[p].includes(u)) proyectosMap[p].push(u);
                }
            });
            Object.keys(proyectosMap).forEach(p => {
                proyectosMap[p] = Array.from(new Set(proyectosMap[p].filter(Boolean))).sort((a, b) => a.localeCompare(b, 'es'));
            });
            return { proyectosMap, cfgSub };
        }

        async function abrirEditarReporte(index) {
            if (!esJeancarloSuperAdmin()) return;
            const item = datosTablaGlobal[index];
            if (!item) return;

            const reporteId = item.id || item.reporteId;
            if (!reporteId) {
                Swal.fire('Error', 'No se encontró el identificador del reporte.', 'error');
                return;
            }

            const { proyectosMap, cfgSub } = obtenerCatalogosEdicionReporte();
            const proyectosLista = Object.keys(proyectosMap).sort((a, b) => a.localeCompare(b, 'es'));
            const proyActual = String(item.proyecto || '').trim();
            if (proyActual && !proyectosLista.includes(proyActual)) {
                proyectosLista.unshift(proyActual);
                proyectosMap[proyActual] = item.ubicacion ? [String(item.ubicacion).trim()] : [];
            }
            const ubActual = String(item.ubicacion || '').trim();
            const subActual = String(item.subUbicacion || '').trim();

            const htmlModal = `
                <div class="text-start">
                    <div class="alert alert-light border small py-2 px-3 mb-3">
                        <strong>Fecha:</strong> ${escapeHtml(item.fecha || '-')}${item.hora ? ' · ' + escapeHtml(formatearHoraCortaTabla(item.hora)) : ''}<br>
                        <strong>Supervisor:</strong> ${escapeHtml(item.supervisor || '-')}
                    </div>
                    <div class="mb-3">
                        <label class="form-label fw-semibold small mb-1" for="editRepProyecto">Proyecto *</label>
                        <select id="editRepProyecto" class="form-select">
                            <option value="">Seleccione un proyecto...</option>
                            ${proyectosLista.map(p => `<option value="${escapeHtml(p)}" ${p === proyActual ? 'selected' : ''}>${escapeHtml(p)}</option>`).join('')}
                        </select>
                    </div>
                    <div class="mb-3">
                        <label class="form-label fw-semibold small mb-1" for="editRepUbicacion">Ubicación</label>
                        <select id="editRepUbicacion" class="form-select"></select>
                        <input type="text" id="editRepUbicacionManual" class="form-control mt-2" placeholder="Escribe la ubicación manualmente..." style="display:none;">
                    </div>
                    <div class="mb-1">
                        <label class="form-label fw-semibold small mb-1" for="editRepSubUbicacion">Sub-Ubicación</label>
                        <select id="editRepSubUbicacion" class="form-select"></select>
                        <input type="text" id="editRepSubUbicacionManual" class="form-control mt-2" placeholder="Escribe la sub-ubicación manualmente..." style="display:none;">
                    </div>
                    <div class="form-text mt-2">
                        <i class="fas fa-info-circle me-1"></i>Los cambios también actualizarán los hallazgos vinculados y el registro del servidor.
                    </div>
                </div>
            `;

            const resModal = await swalConInput({
                title: 'Editar Supervisión',
                html: htmlModal,
                showCancelButton: true,
                confirmButtonText: '<i class="fas fa-save me-1"></i>Guardar Cambios',
                cancelButtonText: 'Cancelar',
                confirmButtonColor: '#e67e22',
                didOpen: () => {
                    const selProy = document.getElementById('editRepProyecto');
                    const selUb = document.getElementById('editRepUbicacion');
                    const inpUb = document.getElementById('editRepUbicacionManual');
                    const selSub = document.getElementById('editRepSubUbicacion');
                    const inpSub = document.getElementById('editRepSubUbicacionManual');

                    const poblarSubUbicaciones = (proy, ub, preselectSub) => {
                        const mapaProy = cfgSub[proy] || {};
                        let listaSub = Array.isArray(mapaProy[ub]) ? [...mapaProy[ub]] : [];
                        if (preselectSub && !listaSub.includes(preselectSub)) {
                            // mantener visible si existía previamente
                        }
                        selSub.innerHTML = '';
                        const optVacia = document.createElement('option');
                        optVacia.value = '';
                        optVacia.textContent = listaSub.length ? 'Sin sub-ubicación' : 'Sin sub-ubicaciones en catálogo';
                        selSub.appendChild(optVacia);

                        listaSub.forEach(s => {
                            const o = document.createElement('option');
                            o.value = s;
                            o.textContent = s;
                            selSub.appendChild(o);
                        });
                        const optManual = document.createElement('option');
                        optManual.value = '__MANUAL__';
                        optManual.textContent = 'Otra (escribir manualmente)...';
                        selSub.appendChild(optManual);

                        if (preselectSub) {
                            if (listaSub.includes(preselectSub)) {
                                selSub.value = preselectSub;
                                inpSub.style.display = 'none';
                                inpSub.value = '';
                            } else {
                                selSub.value = '__MANUAL__';
                                inpSub.style.display = 'block';
                                inpSub.value = preselectSub;
                            }
                        } else {
                            selSub.value = '';
                            inpSub.style.display = 'none';
                            inpSub.value = '';
                        }
                    };

                    const poblarUbicaciones = (proy, preselectUb, preselectSub) => {
                        const listaUb = Array.isArray(proyectosMap[proy]) ? [...proyectosMap[proy]] : [];
                        selUb.innerHTML = '';
                        const optVacia = document.createElement('option');
                        optVacia.value = '';
                        optVacia.textContent = listaUb.length ? 'Seleccione una ubicación...' : 'Sin ubicaciones en catálogo';
                        selUb.appendChild(optVacia);

                        listaUb.forEach(u => {
                            const o = document.createElement('option');
                            o.value = u;
                            o.textContent = u;
                            selUb.appendChild(o);
                        });
                        const optManual = document.createElement('option');
                        optManual.value = '__MANUAL__';
                        optManual.textContent = 'Otra (escribir manualmente)...';
                        selUb.appendChild(optManual);

                        if (preselectUb) {
                            if (listaUb.includes(preselectUb)) {
                                selUb.value = preselectUb;
                                inpUb.style.display = 'none';
                                inpUb.value = '';
                            } else {
                                selUb.value = '__MANUAL__';
                                inpUb.style.display = 'block';
                                inpUb.value = preselectUb;
                            }
                        } else {
                            selUb.value = '';
                            inpUb.style.display = 'none';
                            inpUb.value = '';
                        }
                        const ubEfectiva = selUb.value === '__MANUAL__' ? inpUb.value.trim() : selUb.value;
                        poblarSubUbicaciones(proy, ubEfectiva, preselectSub);
                    };

                    selProy.addEventListener('change', () => {
                        poblarUbicaciones(selProy.value, '', '');
                    });
                    selUb.addEventListener('change', () => {
                        const esManual = selUb.value === '__MANUAL__';
                        inpUb.style.display = esManual ? 'block' : 'none';
                        if (!esManual) inpUb.value = '';
                        poblarSubUbicaciones(selProy.value, esManual ? inpUb.value.trim() : selUb.value, '');
                    });
                    selSub.addEventListener('change', () => {
                        const esManual = selSub.value === '__MANUAL__';
                        inpSub.style.display = esManual ? 'block' : 'none';
                        if (!esManual) inpSub.value = '';
                    });

                    poblarUbicaciones(selProy.value, ubActual, subActual);
                },
                preConfirm: () => {
                    const proy = (document.getElementById('editRepProyecto')?.value || '').trim();
                    const selUbVal = document.getElementById('editRepUbicacion')?.value || '';
                    const ub = (selUbVal === '__MANUAL__'
                        ? (document.getElementById('editRepUbicacionManual')?.value || '')
                        : selUbVal).trim();
                    const selSubVal = document.getElementById('editRepSubUbicacion')?.value || '';
                    const sub = (selSubVal === '__MANUAL__'
                        ? (document.getElementById('editRepSubUbicacionManual')?.value || '')
                        : selSubVal).trim();
                    if (!proy) {
                        Swal.showValidationMessage('Debes seleccionar un proyecto.');
                        return false;
                    }
                    return { proyecto: proy, ubicacion: ub, subUbicacion: sub };
                }
            });

            restaurarEstadoBody();
            if (!resModal.isConfirmed || !resModal.value) return;

            showLoading();
            try {
                const { proyecto, ubicacion, subUbicacion } = resModal.value;
                const resp = await window.SUPERVISION_FB.actualizarDestinoReporteAdmin(reporteId, {
                    proyecto,
                    ubicacion,
                    subUbicacion
                });

                // Actualizar estado local en memoria para reflejar el cambio al instante
                rawReportesAnioFB.forEach(r => {
                    if (String(r.id || r.reporteId || '') === String(reporteId)) {
                        r.proyecto = proyecto;
                        r.ubicacion = ubicacion;
                        r.subUbicacion = subUbicacion;
                        r.updatedAtMs = Date.now();
                    }
                });
                const clavesRep = new Set([String(reporteId), String(item.reporteId || '')].filter(Boolean));
                rawHallazgosTodosFB.forEach(h => {
                    if (h && clavesRep.has(String(h.reporteId || ''))) {
                        h.proyecto = proyecto;
                        h.ubicacion = ubicacion;
                        h.subUbicacion = subUbicacion;
                        h.updatedAtMs = Date.now();
                    }
                });

                reconstruirDatasetDashboardDesdeSnapshots();
                hideLoading();

                const detalleH = resp.hallazgosActualizados > 0
                    ? ` También se actualizaron ${resp.hallazgosActualizados} hallazgo(s) vinculado(s).`
                    : '';
                const detalleSync = resp.sheetsSync && resp.sheetsSync.synced
                    ? ' Sincronizado con el servidor de respaldo.'
                    : '';
                Swal.fire({
                    icon: 'success',
                    title: 'Supervisión actualizada',
                    text: `${proyecto}${ubicacion ? ' · ' + ubicacion : ''}${subUbicacion ? ' · ' + subUbicacion : ''}.${detalleH}${detalleSync}`,
                    timer: 2600,
                    showConfirmButton: false
                });
            } catch (err) {
                hideLoading();
                console.error(err);
                Swal.fire('Error', 'No se pudo actualizar la supervisión: ' + (err.message || err), 'error');
            }
        }

        // =========================================================
        // ELIMINAR (SOLO ADMINISTRADOR, SIN CONTRASEÑA DE PROYECTO)
        // =========================================================
        async function confirmarEliminar(index) {
            if (!modoAdmin) return;
            const item = datosTablaGlobal[index];
            if (!item) return;

            const proyecto = item.proyecto || document.getElementById('filtroProyecto').value;
            if (!proyecto || proyecto === 'TODOS') return;

            const result = await swalConInput({
                title: 'Eliminar Reporte de Supervisión',
                html: `
                    <p>El reporte se moverá a la papelera de reciclaje del proyecto <strong>${escapeHtml(proyecto)}</strong>.</p>
                    <div class="alert alert-info small mt-2 mb-0">
                        <strong>Fecha:</strong> ${escapeHtml(item.fecha || '-')}<br>
                        <strong>Supervisor:</strong> ${escapeHtml(item.supervisor || '-')}<br>
                        <strong>Ubicación:</strong> ${escapeHtml(item.ubicacion || '-')}
                    </div>
                `,
                icon: 'warning',
                showCancelButton: true,
                confirmButtonText: 'Sí, eliminar',
                confirmButtonColor: '#e74c3c',
                cancelButtonText: 'Cancelar',
                allowOutsideClick: false
            });
            restaurarEstadoBody();
            if (!result.isConfirmed) return;
            ejecutarEliminacion(item, proyecto);
        }

        async function ejecutarEliminacion(item, proyecto) {
            const reporteId = item.id || item.reporteId;
            if (!reporteId) {
                Swal.fire('Error', 'No se encontró el identificador del reporte.', 'error');
                return;
            }
            showLoading();
            try {
                await window.SUPERVISION_FB.moverReporteAPapelera(
                    reporteId,
                    (sesionActual && sesionActual.supervisor) || 'ADMINISTRADOR'
                );
                rawReportesAnioFB = rawReportesAnioFB.filter(r => String(r.id || r.reporteId || '') !== String(reporteId));
                reconstruirDatasetDashboardDesdeSnapshots();
                hideLoading();
                Swal.fire({
                    icon: 'success',
                    title: 'Movido a la papelera',
                    text: 'El reporte se puede restaurar en cualquier momento desde la Papelera General.',
                    timer: 1800,
                    showConfirmButton: false
                });
            } catch (e) {
                hideLoading();
                console.error(e);
                Swal.fire('Error', e.message || 'No se pudo eliminar el reporte.', 'error');
            }
        }

        // =========================================================
        // PAPELERA GENERAL (2 PESTAÑAS: REPORTES Y HALLAZGOS) + LOTE (SOLO ADMIN)
        // =========================================================
        let tabPapeleraActual = 'reportes';
        let seleccionPapeleraIds = new Set();
        let listaPapeleraVisibleActual = [];
        let datosPapeleraHallazgosGlobal = [];
        let seleccionPapeleraHallazgosIds = new Set();
        let listaPapeleraHallazgosVisibleActual = [];

        function actualizarContadoresTabsPapelera() {
            const cRep = document.getElementById('papeleraCountReportes');
            const cHal = document.getElementById('papeleraCountHallazgos');
            if (cRep) cRep.textContent = String(datosPapeleraGlobal.length);
            if (cHal) cHal.textContent = String(datosPapeleraHallazgosGlobal.length);
        }

        function poblarProyectosPapeleraSegunTab() {
            const selProy = document.getElementById('papeleraFiltroProyecto');
            if (!selProy) return;
            const prevVal = selProy.value || 'TODOS';
            const fuente = tabPapeleraActual === 'hallazgos' ? datosPapeleraHallazgosGlobal : datosPapeleraGlobal;
            const proys = Array.from(new Set(fuente.map(it => it.proyecto).filter(Boolean)))
                .sort((a, b) => a.localeCompare(b, 'es'));
            selProy.innerHTML = '<option value="TODOS">Todos los proyectos</option>' +
                proys.map(p => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`).join('');
            selProy.value = (prevVal !== 'TODOS' && proys.includes(prevVal)) ? prevVal : 'TODOS';
        }

        function cambiarTabPapelera(tab) {
            tabPapeleraActual = tab === 'hallazgos' ? 'hallazgos' : 'reportes';
            const btnRep = document.getElementById('tabPapeleraReportes');
            const btnHal = document.getElementById('tabPapeleraHallazgos');
            const wrapRep = document.getElementById('papeleraReportesWrap');
            const wrapHal = document.getElementById('papeleraHallazgosWrap');
            const inpBus = document.getElementById('papeleraBuscar');

            if (btnRep) {
                btnRep.classList.toggle('active', tabPapeleraActual === 'reportes');
                btnRep.setAttribute('aria-selected', tabPapeleraActual === 'reportes' ? 'true' : 'false');
            }
            if (btnHal) {
                btnHal.classList.toggle('active', tabPapeleraActual === 'hallazgos');
                btnHal.setAttribute('aria-selected', tabPapeleraActual === 'hallazgos' ? 'true' : 'false');
            }
            if (wrapRep) wrapRep.style.display = tabPapeleraActual === 'reportes' ? '' : 'none';
            if (wrapHal) wrapHal.style.display = tabPapeleraActual === 'hallazgos' ? '' : 'none';
            if (inpBus) {
                inpBus.placeholder = tabPapeleraActual === 'hallazgos'
                    ? 'Buscar por ticket, área, hallazgo, ubicación...'
                    : 'Buscar por fecha, supervisor, ubicación...';
            }

            poblarProyectosPapeleraSegunTab();
            filtrarPapeleraLocal();
        }

        function actualizarBarraLotePapelera() {
            const bar = document.getElementById('papeleraBatchBar');
            const countEl = document.getElementById('papeleraBatchCount');
            const labelEl = document.getElementById('papeleraBatchLabel');
            const esHallazgos = tabPapeleraActual === 'hallazgos';

            const chkTodos = document.getElementById(esHallazgos ? 'chkPapeleraHallazgosTodos' : 'chkPapeleraTodos');
            const setSel = esHallazgos ? seleccionPapeleraHallazgosIds : seleccionPapeleraIds;
            const visiblesIds = (esHallazgos ? listaPapeleraHallazgosVisibleActual : listaPapeleraVisibleActual)
                .map(it => String(esHallazgos ? (it.id || it.idHallazgo || '') : (it.id || it.reporteId || '')))
                .filter(Boolean);
            const setVis = new Set(visiblesIds);
            setSel.forEach(id => { if (!setVis.has(id)) setSel.delete(id); });

            const selCount = setSel.size;
            if (countEl) countEl.textContent = String(selCount);
            if (labelEl) labelEl.textContent = esHallazgos ? 'hallazgo(s) seleccionado(s)' : 'reporte(s) seleccionado(s)';
            if (bar) bar.style.display = selCount > 0 ? 'flex' : 'none';
            if (chkTodos) {
                chkTodos.checked = visiblesIds.length > 0 && selCount === visiblesIds.length;
                chkTodos.indeterminate = selCount > 0 && selCount < visiblesIds.length;
            }
        }

        function toggleSeleccionPapeleraItem(rid, checked) {
            if (!modoAdmin || !rid) return;
            if (checked) seleccionPapeleraIds.add(rid);
            else seleccionPapeleraIds.delete(rid);
            const tr = document.querySelector(`#papeleraCuerpo tr[data-rid="${CSS.escape(rid)}"]`);
            if (tr) tr.classList.toggle('row-selected-batch', !!checked);
            actualizarBarraLotePapelera();
        }

        function toggleSeleccionTodosPapelera(checked) {
            if (!modoAdmin) return;
            listaPapeleraVisibleActual.forEach(it => {
                const rid = String(it.id || it.reporteId || '');
                if (!rid) return;
                if (checked) seleccionPapeleraIds.add(rid);
                else seleccionPapeleraIds.delete(rid);
            });
            document.querySelectorAll('#papeleraCuerpo .chk-papelera-item').forEach(chk => {
                chk.checked = !!checked;
                const tr = chk.closest('tr');
                if (tr) tr.classList.toggle('row-selected-batch', !!checked);
            });
            actualizarBarraLotePapelera();
        }

        function toggleSeleccionPapeleraHallazgoItem(hid, checked) {
            if (!modoAdmin || !hid) return;
            if (checked) seleccionPapeleraHallazgosIds.add(hid);
            else seleccionPapeleraHallazgosIds.delete(hid);
            const tr = document.querySelector(`#papeleraHallazgosCuerpo tr[data-hid="${CSS.escape(hid)}"]`);
            if (tr) tr.classList.toggle('row-selected-batch', !!checked);
            actualizarBarraLotePapelera();
        }

        function toggleSeleccionTodosPapeleraHallazgos(checked) {
            if (!modoAdmin) return;
            listaPapeleraHallazgosVisibleActual.forEach(it => {
                const hid = String(it.id || it.idHallazgo || '');
                if (!hid) return;
                if (checked) seleccionPapeleraHallazgosIds.add(hid);
                else seleccionPapeleraHallazgosIds.delete(hid);
            });
            document.querySelectorAll('#papeleraHallazgosCuerpo .chk-papelera-hal-item').forEach(chk => {
                chk.checked = !!checked;
                const tr = chk.closest('tr');
                if (tr) tr.classList.toggle('row-selected-batch', !!checked);
            });
            actualizarBarraLotePapelera();
        }

        function limpiarSeleccionPapelera() {
            if (tabPapeleraActual === 'hallazgos') {
                seleccionPapeleraHallazgosIds.clear();
                document.querySelectorAll('#papeleraHallazgosCuerpo .chk-papelera-hal-item').forEach(chk => {
                    chk.checked = false;
                    const tr = chk.closest('tr');
                    if (tr) tr.classList.remove('row-selected-batch');
                });
            } else {
                seleccionPapeleraIds.clear();
                document.querySelectorAll('#papeleraCuerpo .chk-papelera-item').forEach(chk => {
                    chk.checked = false;
                    const tr = chk.closest('tr');
                    if (tr) tr.classList.remove('row-selected-batch');
                });
            }
            actualizarBarraLotePapelera();
        }

        async function restaurarSeleccionadosPapelera() {
            if (!modoAdmin) return;
            if (tabPapeleraActual === 'hallazgos') {
                await restaurarSeleccionadosPapeleraHallazgos();
                return;
            }
            if (!seleccionPapeleraIds.size) return;
            const ids = Array.from(seleccionPapeleraIds);
            const result = await swalConInput({
                title: `¿Restaurar ${ids.length} reporte${ids.length === 1 ? '' : 's'}?`,
                html: `<p class="mb-0">Se restaurarán <strong>${ids.length}</strong> reporte(s) al historial activo de sus proyectos correspondientes.</p>`,
                icon: 'question',
                showCancelButton: true,
                confirmButtonText: `Sí, restaurar (${ids.length})`,
                confirmButtonColor: '#16a34a',
                cancelButtonText: 'Cancelar',
                allowOutsideClick: false
            });
            restaurarEstadoBody();
            if (!result.isConfirmed) return;

            showLoading();
            try {
                await window.SUPERVISION_FB.restaurarReportesDePapeleraLote(ids);
                const idSet = new Set(ids);
                datosPapeleraGlobal = datosPapeleraGlobal.filter(x => !idSet.has(String(x.id || x.reporteId || '')));
                seleccionPapeleraIds.clear();
                hideLoading();
                actualizarContadoresTabsPapelera();
                poblarProyectosPapeleraSegunTab();
                filtrarPapeleraLocal();
                consultarDatos(true, false);
                Swal.fire({
                    icon: 'success',
                    title: `${ids.length} reporte(s) restaurados`,
                    toast: true, position: 'top-end', showConfirmButton: false, timer: 2000
                });
            } catch (e) {
                hideLoading();
                console.error(e);
                Swal.fire('Error', e.message || 'No se pudieron restaurar los reportes seleccionados.', 'error');
            }
        }

        async function restaurarSeleccionadosPapeleraHallazgos() {
            if (!modoAdmin || !seleccionPapeleraHallazgosIds.size) return;
            const ids = Array.from(seleccionPapeleraHallazgosIds);
            const result = await swalConInput({
                title: `¿Restaurar ${ids.length} hallazgo${ids.length === 1 ? '' : 's'}?`,
                html: `<p class="mb-0">Se restaurarán <strong>${ids.length}</strong> hallazgo(s) a Seguimiento de Hallazgos.</p>`,
                icon: 'question',
                showCancelButton: true,
                confirmButtonText: `Sí, restaurar (${ids.length})`,
                confirmButtonColor: '#16a34a',
                cancelButtonText: 'Cancelar',
                allowOutsideClick: false
            });
            restaurarEstadoBody();
            if (!result.isConfirmed) return;

            showLoading();
            try {
                await window.SUPERVISION_FB.restaurarHallazgosDePapeleraLote(ids);
                const idSet = new Set(ids);
                datosPapeleraHallazgosGlobal = datosPapeleraHallazgosGlobal.filter(x => !idSet.has(String(x.id || x.idHallazgo || '')));
                seleccionPapeleraHallazgosIds.clear();
                hideLoading();
                actualizarContadoresTabsPapelera();
                poblarProyectosPapeleraSegunTab();
                filtrarPapeleraLocal();
                consultarDatos(true, false);
                Swal.fire({
                    icon: 'success',
                    title: `${ids.length} hallazgo(s) restaurados`,
                    toast: true, position: 'top-end', showConfirmButton: false, timer: 2000
                });
            } catch (e) {
                hideLoading();
                console.error(e);
                Swal.fire('Error', e.message || 'No se pudieron restaurar los hallazgos seleccionados.', 'error');
            }
        }

        async function eliminarSeleccionadosPapelera() {
            if (!modoAdmin) return;
            if (tabPapeleraActual === 'hallazgos') {
                await eliminarSeleccionadosPapeleraHallazgos();
                return;
            }
            if (!seleccionPapeleraIds.size) return;
            const ids = Array.from(seleccionPapeleraIds);
            const result = await swalConInput({
                title: `Eliminar ${ids.length} reporte${ids.length === 1 ? '' : 's'} DEFINITIVAMENTE`,
                html: `
                    <div class="text-start">
                        <p>Se borrarán permanentemente <strong>${ids.length}</strong> reporte(s) seleccionados de la papelera.</p>
                        <div class="alert alert-danger small mt-2 mb-0">
                            <strong>ADVERTENCIA:</strong> Esta acción no se puede deshacer.
                        </div>
                    </div>
                `,
                icon: 'warning',
                showCancelButton: true,
                confirmButtonText: `Sí, borrar (${ids.length})`,
                confirmButtonColor: '#dc2626',
                cancelButtonText: 'Cancelar',
                allowOutsideClick: false
            });
            restaurarEstadoBody();
            if (!result.isConfirmed) return;

            showLoading();
            try {
                await window.SUPERVISION_FB.eliminarReportesDefinitivoLote(ids);
                const idSet = new Set(ids);
                datosPapeleraGlobal = datosPapeleraGlobal.filter(x => !idSet.has(String(x.id || x.reporteId || '')));
                seleccionPapeleraIds.clear();
                hideLoading();
                actualizarContadoresTabsPapelera();
                poblarProyectosPapeleraSegunTab();
                filtrarPapeleraLocal();
                Swal.fire({
                    icon: 'success',
                    title: `${ids.length} reporte(s) eliminados definitivamente`,
                    toast: true, position: 'top-end', showConfirmButton: false, timer: 2200
                });
            } catch (e) {
                hideLoading();
                console.error(e);
                Swal.fire('Error', e.message || 'No se pudieron eliminar los reportes seleccionados.', 'error');
            }
        }

        async function eliminarSeleccionadosPapeleraHallazgos() {
            if (!modoAdmin || !seleccionPapeleraHallazgosIds.size) return;
            const ids = Array.from(seleccionPapeleraHallazgosIds);
            const result = await swalConInput({
                title: `Eliminar ${ids.length} hallazgo${ids.length === 1 ? '' : 's'} DEFINITIVAMENTE`,
                html: `
                    <div class="text-start">
                        <p>Se borrarán permanentemente <strong>${ids.length}</strong> hallazgo(s) seleccionados de la papelera.</p>
                        <div class="alert alert-danger small mt-2 mb-0">
                            <strong>ADVERTENCIA:</strong> Esta acción no se puede deshacer.
                        </div>
                    </div>
                `,
                icon: 'warning',
                showCancelButton: true,
                confirmButtonText: `Sí, borrar (${ids.length})`,
                confirmButtonColor: '#dc2626',
                cancelButtonText: 'Cancelar',
                allowOutsideClick: false
            });
            restaurarEstadoBody();
            if (!result.isConfirmed) return;

            showLoading();
            try {
                await window.SUPERVISION_FB.eliminarHallazgosDefinitivoLote(ids);
                const idSet = new Set(ids);
                datosPapeleraHallazgosGlobal = datosPapeleraHallazgosGlobal.filter(x => !idSet.has(String(x.id || x.idHallazgo || '')));
                seleccionPapeleraHallazgosIds.clear();
                hideLoading();
                actualizarContadoresTabsPapelera();
                poblarProyectosPapeleraSegunTab();
                filtrarPapeleraLocal();
                Swal.fire({
                    icon: 'success',
                    title: `${ids.length} hallazgo(s) eliminados definitivamente`,
                    toast: true, position: 'top-end', showConfirmButton: false, timer: 2200
                });
            } catch (e) {
                hideLoading();
                console.error(e);
                Swal.fire('Error', e.message || 'No se pudieron eliminar los hallazgos seleccionados.', 'error');
            }
        }

        async function abrirPapelera(tabInicial = 'reportes') {
            if (!modoAdmin) {
                Swal.fire('Acceso restringido', 'Solo el Modo Administrador puede acceder a la papelera.', 'warning');
                return;
            }

            proyectoPapeleraActual = 'TODOS';
            seleccionPapeleraIds.clear();
            seleccionPapeleraHallazgosIds.clear();
            const inpBus = document.getElementById('papeleraBuscar');
            if (inpBus) inpBus.value = '';

            showLoading();
            try {
                const [repPapelera, halPapelera] = await Promise.all([
                    window.SUPERVISION_FB.obtenerPapeleraGeneral(),
                    typeof window.SUPERVISION_FB.obtenerPapeleraHallazgos === 'function'
                        ? window.SUPERVISION_FB.obtenerPapeleraHallazgos()
                        : Promise.resolve([])
                ]);
                datosPapeleraGlobal = Array.isArray(repPapelera) ? repPapelera : [];
                datosPapeleraHallazgosGlobal = Array.isArray(halPapelera) ? halPapelera : [];
                hideLoading();

                actualizarContadoresTabsPapelera();
                cambiarTabPapelera(tabInicial === 'hallazgos' ? 'hallazgos' : 'reportes');
                modalPapelera.show();
            } catch (e) {
                hideLoading();
                console.error(e);
                Swal.fire('Error', e.message || 'No se pudo cargar la papelera.', 'error');
            }
        }

        function filtrarPapeleraLocal() {
            const selProy = document.getElementById('papeleraFiltroProyecto');
            const inpBus = document.getElementById('papeleraBuscar');
            const filtro = selProy ? selProy.value : 'TODOS';
            const q = String(inpBus ? inpBus.value : '').trim().toLowerCase();

            actualizarContadoresTabsPapelera();

            if (tabPapeleraActual === 'hallazgos') {
                let listaHal = filtro === 'TODOS'
                    ? datosPapeleraHallazgosGlobal
                    : datosPapeleraHallazgosGlobal.filter(it => it.proyecto === filtro);

                if (q) {
                    listaHal = listaHal.filter(it => {
                        const blob = `${it.idHallazgo || ''} ${it.fechaCreacion || ''} ${it.proyecto || ''} ${it.supervisor || ''} ${it.ubicacion || ''} ${it.subUbicacion || ''} ${it.area || ''} ${it.hallazgo || ''} ${it.observacion || ''} ${it.eliminadoPor || ''}`.toLowerCase();
                        return blob.includes(q);
                    });
                }

                const lbl = document.getElementById('papeleraProyectoNombre');
                if (lbl) {
                    lbl.textContent = filtro === 'TODOS'
                        ? `Hallazgos · General (${listaHal.length})`
                        : `Hallazgos · ${filtro} (${listaHal.length})`;
                }
                renderizarPapeleraHallazgos(listaHal);
                return;
            }

            let lista = filtro === 'TODOS'
                ? datosPapeleraGlobal
                : datosPapeleraGlobal.filter(it => it.proyecto === filtro);

            if (q) {
                lista = lista.filter(it => {
                    const blob = `${it.fechaReporte || ''} ${it.proyecto || ''} ${it.supervisor || ''} ${it.ubicacion || ''} ${it.subUbicacion || ''} ${it.eliminadoPor || ''}`.toLowerCase();
                    return blob.includes(q);
                });
            }

            const lbl = document.getElementById('papeleraProyectoNombre');
            if (lbl) {
                lbl.textContent = filtro === 'TODOS'
                    ? `Reportes · General (${lista.length})`
                    : `Reportes · ${filtro} (${lista.length})`;
            }
            renderizarPapelera(lista);
        }

        function renderizarPapelera(items) {
            const tbody = document.getElementById('papeleraCuerpo');
            const vacia = document.getElementById('papeleraVacia');
            listaPapeleraVisibleActual = Array.isArray(items) ? items : [];
            tbody.innerHTML = '';

            if (!listaPapeleraVisibleActual.length) {
                vacia.style.display = 'block';
                actualizarBarraLotePapelera();
                return;
            }
            vacia.style.display = 'none';

            listaPapeleraVisibleActual.forEach((it) => {
                const origIdx = datosPapeleraGlobal.indexOf(it);
                const rid = String(it.id || it.reporteId || '');
                const isSelected = rid && seleccionPapeleraIds.has(rid);
                const proyBadge = it.proyecto ? `<span class="badge badge-proyecto me-1 mb-1">${escapeHtml(it.proyecto)}</span>` : '';
                const ubicBadge = it.ubicacion ? `<span class="badge badge-ubicacion me-1 mb-1">${escapeHtml(it.ubicacion)}</span>` : '';
                const subBadge = it.subUbicacion ? `<span class="badge badge-sub mb-1">${escapeHtml(it.subUbicacion)}</span>` : '';
                const destinoHtml = (proyBadge || ubicBadge || subBadge)
                    ? `<div class="d-flex flex-wrap align-items-center">${proyBadge}${ubicBadge}${subBadge}</div>`
                    : '<span class="text-muted small">-</span>';

                const fechaElim = it.fechaEliminacion || '-';
                const horaElim = it.horaEliminacion ? ` ${it.horaEliminacion}` : '';
                const porElim = it.eliminadoPor ? `<div class="small text-muted" style="font-size:0.74rem;">Por ${escapeHtml(it.eliminadoPor)}</div>` : '';

                const tr = document.createElement('tr');
                if (rid) tr.setAttribute('data-rid', rid);
                if (isSelected) tr.classList.add('row-selected-batch');
                tr.innerHTML = `
                    <td class="text-center">
                        <input type="checkbox" class="form-check-input chk-papelera-item" data-rid="${escapeHtml(rid)}" ${isSelected ? 'checked' : ''} onchange="toggleSeleccionPapeleraItem('${escapeHtml(rid).replace(/'/g, "\\'")}', this.checked)" aria-label="Seleccionar reporte eliminado">
                    </td>
                    <td class="fw-bold num-tabular">${escapeHtml(it.fechaReporte || '-')}</td>
                    <td>${destinoHtml}</td>
                    <td>${renderSupAdminHtml(it.supervisor || '-', { size: 'xs', badge: true })}</td>
                    <td>
                        <div class="small num-tabular">${escapeHtml(fechaElim)}${escapeHtml(horaElim)}</div>
                        ${porElim}
                    </td>
                    <td class="text-center">
                        <div class="d-flex justify-content-center">
                            ${it.url ? `<button class="btn btn-action btn-pdf" onclick="verPDF('${escapeHtml(it.url)}')" title="Ver PDF"><i class="fas fa-eye"></i></button>` : ''}
                            <button class="btn btn-action btn-restore" onclick="confirmarRestaurar(${origIdx})" title="Restaurar"><i class="fas fa-undo"></i></button>
                            <button class="btn btn-action btn-delete" onclick="confirmarEliminarDefinitivo(${origIdx})" title="Borrar definitivamente"><i class="fas fa-trash-alt"></i></button>
                        </div>
                    </td>
                `;
                tbody.appendChild(tr);
            });
            actualizarBarraLotePapelera();
        }

        function renderizarPapeleraHallazgos(items) {
            const tbody = document.getElementById('papeleraHallazgosCuerpo');
            const vacia = document.getElementById('papeleraHallazgosVacia');
            if (!tbody) return;
            listaPapeleraHallazgosVisibleActual = Array.isArray(items) ? items : [];
            tbody.innerHTML = '';

            if (!listaPapeleraHallazgosVisibleActual.length) {
                if (vacia) vacia.style.display = 'block';
                actualizarBarraLotePapelera();
                return;
            }
            if (vacia) vacia.style.display = 'none';

            listaPapeleraHallazgosVisibleActual.forEach((it) => {
                const origIdx = datosPapeleraHallazgosGlobal.indexOf(it);
                const hid = String(it.id || it.idHallazgo || '');
                const isSelected = hid && seleccionPapeleraHallazgosIds.has(hid);
                const proyBadge = it.proyecto ? `<span class="badge badge-proyecto me-1 mb-1">${escapeHtml(it.proyecto)}</span>` : '';
                const ubicBadge = it.ubicacion ? `<span class="badge badge-ubicacion me-1 mb-1">${escapeHtml(it.ubicacion)}</span>` : '';
                const subBadge = it.subUbicacion ? `<span class="badge badge-sub mb-1">${escapeHtml(it.subUbicacion)}</span>` : '';
                const destinoHtml = (proyBadge || ubicBadge || subBadge)
                    ? `<div class="d-flex flex-wrap align-items-center">${proyBadge}${ubicBadge}${subBadge}</div>`
                    : '<span class="text-muted small">-</span>';

                const prioCls = it.prioridad === 'Crítica' ? 'prio-critica' : (it.prioridad === 'Baja' ? 'prio-baja' : 'prio-media');
                const fechaElim = it.fechaEliminacion || '-';
                const horaElim = it.horaEliminacion ? ` ${it.horaEliminacion}` : '';
                const porElim = it.eliminadoPor ? `<div class="small text-muted" style="font-size:0.74rem;">Por ${escapeHtml(it.eliminadoPor)}</div>` : '';

                const tr = document.createElement('tr');
                if (hid) tr.setAttribute('data-hid', hid);
                if (isSelected) tr.classList.add('row-selected-batch');
                tr.innerHTML = `
                    <td class="text-center">
                        <input type="checkbox" class="form-check-input chk-papelera-hal-item" data-hid="${escapeHtml(hid)}" ${isSelected ? 'checked' : ''} onchange="toggleSeleccionPapeleraHallazgoItem('${escapeHtml(hid).replace(/'/g, "\\'")}', this.checked)" aria-label="Seleccionar hallazgo eliminado">
                    </td>
                    <td>
                        <div class="folio-code">${escapeHtml(it.idHallazgo || hid)}</div>
                        <div class="small text-muted num-tabular">${escapeHtml(it.fechaCreacion || '-')}</div>
                    </td>
                    <td>
                        ${destinoHtml}
                        ${it.supervisor ? `<div class="small text-muted mt-1">${renderSupAdminHtml(it.supervisor, { size: 'xs' })}</div>` : ''}
                    </td>
                    <td>
                        <div class="fw-semibold">${escapeHtml(it.hallazgo || '-')}</div>
                        <div class="small text-muted">
                            ${escapeHtml(it.area || 'General')} · <span class="prio-text ${prioCls}">${escapeHtml(it.prioridad || 'Media')}</span> · ${escapeHtml(it.estado || 'Abierto')}
                        </div>
                        ${it.observacion ? `<div class="small text-muted">${escapeHtml(it.observacion)}</div>` : ''}
                    </td>
                    <td>
                        <div class="small num-tabular">${escapeHtml(fechaElim)}${escapeHtml(horaElim)}</div>
                        ${porElim}
                    </td>
                    <td class="text-center">
                        <div class="d-flex justify-content-center">
                            <button class="btn btn-action btn-restore" onclick="confirmarRestaurarHallazgo(${origIdx})" title="Restaurar hallazgo"><i class="fas fa-undo"></i></button>
                            <button class="btn btn-action btn-delete" onclick="confirmarEliminarDefinitivoHallazgo(${origIdx})" title="Borrar definitivamente"><i class="fas fa-trash-alt"></i></button>
                        </div>
                    </td>
                `;
                tbody.appendChild(tr);
            });
            actualizarBarraLotePapelera();
        }

        async function confirmarRestaurar(index) {
            if (!modoAdmin) return;
            const item = datosPapeleraGlobal[index];
            if (!item) return;

            const proyecto = item.proyecto || '';
            if (!proyecto) return;

            const result = await swalConInput({
                title: 'Restaurar Reporte',
                html: `
                    <div class="text-start">
                        <p>El reporte se restaurará a su historial activo en <strong>${escapeHtml(proyecto)}</strong>.</p>
                        <div class="alert alert-info small mt-2 mb-0">
                            <strong>Proyecto:</strong> ${escapeHtml(proyecto)}<br>
                            <strong>Fecha:</strong> ${escapeHtml(item.fechaReporte || '-')}<br>
                            <strong>Supervisor:</strong> ${escapeHtml(item.supervisor || '-')}<br>
                            <strong>Ubicación:</strong> ${escapeHtml(item.ubicacion || '-')}
                        </div>
                    </div>
                `,
                icon: 'question',
                showCancelButton: true,
                confirmButtonText: 'Sí, restaurar',
                confirmButtonColor: '#3498db',
                cancelButtonText: 'Cancelar',
                allowOutsideClick: false
            });
            restaurarEstadoBody();
            if (!result.isConfirmed) return;

            showLoading();
            try {
                await window.SUPERVISION_FB.restaurarReporteDePapelera(item.id || item.reporteId);
                hideLoading();
                datosPapeleraGlobal = datosPapeleraGlobal.filter(x => (x.id || x.reporteId) !== (item.id || item.reporteId));
                actualizarContadoresTabsPapelera();
                poblarProyectosPapeleraSegunTab();
                filtrarPapeleraLocal();
                consultarDatos(true, false);
                Swal.fire({
                    icon: 'success',
                    title: 'Reporte restaurado',
                    toast: true, position: 'top-end', showConfirmButton: false, timer: 1800
                });
            } catch (e) {
                hideLoading();
                console.error(e);
                Swal.fire('Error', e.message || 'No se pudo restaurar el reporte.', 'error');
            }
        }

        async function confirmarRestaurarHallazgo(index) {
            if (!modoAdmin) return;
            const item = datosPapeleraHallazgosGlobal[index];
            if (!item) return;

            const proyecto = item.proyecto || 'General';
            const hid = item.id || item.idHallazgo;

            const result = await swalConInput({
                title: 'Restaurar Hallazgo',
                html: `
                    <div class="text-start">
                        <p>El hallazgo <strong>${escapeHtml(item.idHallazgo || hid)}</strong> volverá a aparecer en Seguimiento de Hallazgos.</p>
                        <div class="alert alert-info small mt-2 mb-0">
                            <strong>Proyecto:</strong> ${escapeHtml(proyecto)}<br>
                            <strong>Área:</strong> ${escapeHtml(item.area || 'General')}<br>
                            <strong>Hallazgo:</strong> ${escapeHtml(item.hallazgo || '-')}
                        </div>
                    </div>
                `,
                icon: 'question',
                showCancelButton: true,
                confirmButtonText: 'Sí, restaurar',
                confirmButtonColor: '#16a34a',
                cancelButtonText: 'Cancelar',
                allowOutsideClick: false
            });
            restaurarEstadoBody();
            if (!result.isConfirmed) return;

            showLoading();
            try {
                await window.SUPERVISION_FB.restaurarHallazgoDePapelera(hid);
                hideLoading();
                datosPapeleraHallazgosGlobal = datosPapeleraHallazgosGlobal.filter(x => (x.id || x.idHallazgo) !== hid);
                actualizarContadoresTabsPapelera();
                poblarProyectosPapeleraSegunTab();
                filtrarPapeleraLocal();
                consultarDatos(true, false);
                Swal.fire({
                    icon: 'success',
                    title: 'Hallazgo restaurado',
                    toast: true, position: 'top-end', showConfirmButton: false, timer: 1800
                });
            } catch (e) {
                hideLoading();
                console.error(e);
                Swal.fire('Error', e.message || 'No se pudo restaurar el hallazgo.', 'error');
            }
        }

        async function confirmarEliminarDefinitivo(index) {
            if (!modoAdmin) return;
            const item = datosPapeleraGlobal[index];
            if (!item) return;

            const proyecto = item.proyecto || 'General';

            const result = await swalConInput({
                title: 'Eliminar DEFINITIVAMENTE',
                html: `
                    <div class="text-start">
                        <p>El registro se eliminará permanentemente de la papelera de <strong>${escapeHtml(proyecto)}</strong>.</p>
                        <div class="alert alert-danger small mt-2 mb-0">
                            <strong>ADVERTENCIA:</strong> Esta acción no se puede deshacer.
                        </div>
                    </div>
                `,
                icon: 'warning',
                showCancelButton: true,
                confirmButtonText: 'Sí, borrar definitivamente',
                confirmButtonColor: '#c0392b',
                cancelButtonText: 'Cancelar',
                allowOutsideClick: false
            });
            restaurarEstadoBody();
            if (!result.isConfirmed) return;

            showLoading();
            try {
                await window.SUPERVISION_FB.eliminarReporteDefinitivo(item.id || item.reporteId);
                hideLoading();
                datosPapeleraGlobal = datosPapeleraGlobal.filter(x => (x.id || x.reporteId) !== (item.id || item.reporteId));
                actualizarContadoresTabsPapelera();
                poblarProyectosPapeleraSegunTab();
                filtrarPapeleraLocal();
                Swal.fire({
                    icon: 'success',
                    title: 'Eliminado definitivamente',
                    toast: true, position: 'top-end', showConfirmButton: false, timer: 1800
                });
            } catch (e) {
                hideLoading();
                console.error(e);
                Swal.fire('Error', e.message || 'No se pudo eliminar definitivamente.', 'error');
            }
        }

        async function confirmarEliminarDefinitivoHallazgo(index) {
            if (!modoAdmin) return;
            const item = datosPapeleraHallazgosGlobal[index];
            if (!item) return;

            const hid = item.id || item.idHallazgo;

            const result = await swalConInput({
                title: 'Eliminar Hallazgo DEFINITIVAMENTE',
                html: `
                    <div class="text-start">
                        <p>El hallazgo <strong>${escapeHtml(item.idHallazgo || hid)}</strong> se eliminará permanentemente de la papelera.</p>
                        <div class="alert alert-danger small mt-2 mb-0">
                            <strong>ADVERTENCIA:</strong> Esta acción no se puede deshacer.
                        </div>
                    </div>
                `,
                icon: 'warning',
                showCancelButton: true,
                confirmButtonText: 'Sí, borrar definitivamente',
                confirmButtonColor: '#c0392b',
                cancelButtonText: 'Cancelar',
                allowOutsideClick: false
            });
            restaurarEstadoBody();
            if (!result.isConfirmed) return;

            showLoading();
            try {
                await window.SUPERVISION_FB.eliminarHallazgoDefinitivo(hid);
                hideLoading();
                datosPapeleraHallazgosGlobal = datosPapeleraHallazgosGlobal.filter(x => (x.id || x.idHallazgo) !== hid);
                actualizarContadoresTabsPapelera();
                poblarProyectosPapeleraSegunTab();
                filtrarPapeleraLocal();
                Swal.fire({
                    icon: 'success',
                    title: 'Hallazgo eliminado definitivamente',
                    toast: true, position: 'top-end', showConfirmButton: false, timer: 1800
                });
            } catch (e) {
                hideLoading();
                console.error(e);
                Swal.fire('Error', e.message || 'No se pudo eliminar definitivamente.', 'error');
            }
        }

        // =========================================================
        // SINCRONIZACIÓN EN SEGUNDO PLANO Y REINTENTO LOCAL DE PDF
        // =========================================================
        let mapaReportesLocalesPorId = new Map();
        let _timerRefreshTrasSync = null;

        async function refrescarMapaReportesLocales(repintarTabla = false) {
            if (!window.SUPERVISION_SYNC || typeof window.SUPERVISION_SYNC.obtenerMapaLocalPorReporteId !== 'function') return;
            try {
                mapaReportesLocalesPorId = await window.SUPERVISION_SYNC.obtenerMapaLocalPorReporteId();
                if (repintarTabla && Array.isArray(listaHistorialVisibleActual) && listaHistorialVisibleActual.length > 0) {
                    renderizarTabla(listaHistorialVisibleActual);
                }
            } catch (_) {}
        }

        async function reintentarPdfLocalDesdeRevision(reporteId) {
            if (!reporteId || !window.SUPERVISION_SYNC || typeof window.SUPERVISION_SYNC.reintentarPorReporteId !== 'function') {
                Swal.fire('No disponible', 'El motor de sincronización aún no está listo.', 'info');
                return;
            }
            showLoading();
            try {
                const res = await window.SUPERVISION_SYNC.reintentarPorReporteId(reporteId);
                hideLoading();
                if (res && res.ok) {
                    await refrescarMapaReportesLocales(false);
                    consultarDatos(true, false);
                    Swal.fire({
                        icon: 'success',
                        title: 'PDF sincronizado',
                        text: 'El archivo se subió a Google Drive/Sheets y ya está listo para visualizarse.',
                        timer: 2200,
                        showConfirmButton: false
                    });
                } else {
                    Swal.fire('No se pudo subir aún', (res && res.error) || 'Se seguirá reintentando automáticamente en segundo plano.', 'warning');
                }
            } catch (err) {
                hideLoading();
                Swal.fire('Error', (err && err.message) || 'No se pudo completar la subida. Se reintentará automáticamente.', 'error');
            }
        }

        window.addEventListener('pibrisa:sync-estado', () => {
            refrescarMapaReportesLocales(true);
        });

        window.addEventListener('pibrisa:reporte-sincronizado', (ev) => {
            const det = (ev && ev.detail) || {};
            if (det.reporteId && det.pdfUrl && Array.isArray(rawReportesAnioFB)) {
                rawReportesAnioFB.forEach((r) => {
                    if (String(r.id || r.reporteId || '') === String(det.reporteId)) {
                        r.url = det.pdfUrl;
                        r.updatedAtMs = Date.now();
                    }
                });
            }
            refrescarMapaReportesLocales(false);
            if (_timerRefreshTrasSync) clearTimeout(_timerRefreshTrasSync);
            _timerRefreshTrasSync = setTimeout(() => {
                _timerRefreshTrasSync = null;
                if (typeof consultarDatos === 'function' && sesionActual) {
                    consultarDatos(true, false);
                }
            }, 900);
        });

        refrescarMapaReportesLocales(false);

        // =========================================================
        // IMPORTAR HISTÓRICO DESDE GOOGLE SHEETS (SOLO ADMIN)
        // =========================================================
        async function abrirImportarDesdeSheets() {
            if (!esJeancarloSuperAdmin() || !window.SUPERVISION_FB || typeof window.SUPERVISION_FB.importarHistoricoDesdeSheets !== 'function') {
                return;
            }
            const mesActual = parseInt(document.getElementById('filtroMes').value, 10) || (new Date().getMonth() + 1);
            const anioActual = parseInt(document.getElementById('filtroAnio').value, 10) || new Date().getFullYear();

            const { value: formValues, isConfirmed } = await Swal.fire({
                title: 'Sincronizar faltantes desde Sheets',
                html: `
                    <div class="text-start">
                        <p class="small text-muted mb-3">
                            Compara Firebase contra Google Sheets y recupera automáticamente <strong>PDFs sin enlazar</strong>, <strong>ubicaciones / sub-ubicaciones vacías</strong> y <strong>fotos Antes/Después de hallazgos</strong> sin duplicar registros existentes.
                        </p>
                        <div class="row g-2 mb-3">
                            <div class="col-7">
                                <label class="form-label small fw-semibold mb-1" for="impMes">Periodo</label>
                                <select id="impMes" class="form-select form-select-sm">
                                    <option value="TODOS">Todo el año (Ene – Dic)</option>
                                    ${mesesNombres.map((m, i) => `<option value="${i + 1}" ${i + 1 === mesActual ? 'selected' : ''}>${m}</option>`).join('')}
                                </select>
                            </div>
                            <div class="col-5">
                                <label class="form-label small fw-semibold mb-1" for="impAnio">Año</label>
                                <input type="number" id="impAnio" class="form-control form-control-sm" value="${anioActual}" min="2023" max="2035">
                            </div>
                        </div>
                        <div class="mb-2">
                            <div class="form-check mb-1">
                                <input class="form-check-input" type="checkbox" id="impRepararFaltantes" checked>
                                <label class="form-check-label small" for="impRepararFaltantes">
                                    Reparar faltantes en registros ya existentes (PDFs, ubicaciones y fotos)
                                </label>
                            </div>
                            <div class="form-check">
                                <input class="form-check-input" type="checkbox" id="impImportarNuevos">
                                <label class="form-check-label small" for="impImportarNuevos">
                                    Importar también registros nuevos que no existan en Firebase
                                </label>
                            </div>
                        </div>
                    </div>
                `,
                showCancelButton: true,
                confirmButtonText: 'Sincronizar ahora',
                cancelButtonText: 'Cancelar',
                confirmButtonColor: '#2C73D2',
                preConfirm: () => {
                    const mesRaw = document.getElementById('impMes').value;
                    const mes = mesRaw === 'TODOS' ? 'TODOS' : parseInt(mesRaw, 10);
                    const anio = parseInt(document.getElementById('impAnio').value, 10);
                    const repararFaltantes = !!document.getElementById('impRepararFaltantes')?.checked;
                    const importarNuevos = !!document.getElementById('impImportarNuevos')?.checked;
                    if (!repararFaltantes && !importarNuevos) {
                        Swal.showValidationMessage('Selecciona al menos una opción de sincronización.');
                        return false;
                    }
                    return { mes, anio, repararFaltantes, importarNuevos };
                }
            });
            if (!isConfirmed || !formValues) return;

            const loadingSub = document.querySelector('#loadingMessage p');
            showLoading();
            try {
                const res = await window.SUPERVISION_FB.importarHistoricoDesdeSheets({
                    ...formValues,
                    onProgress: (txt) => { if (loadingSub) loadingSub.textContent = txt; }
                });
                if (loadingSub) loadingSub.textContent = '';
                hideLoading();
                consultarDatos(true, false);
                const detalles = [];
                if (res.reportesReparados) detalles.push(`<strong>${res.reportesReparados}</strong> reporte(s) reparado(s)`);
                if (res.urlsRecuperadas) detalles.push(`<strong>${res.urlsRecuperadas}</strong> PDF(s) enlazado(s)`);
                if (res.ubicacionesRecuperadas) detalles.push(`<strong>${res.ubicacionesRecuperadas}</strong> ubicación(es) recuperada(s)`);
                if (res.hallazgosReparados) detalles.push(`<strong>${res.hallazgosReparados}</strong> hallazgo(s) reparado(s)`);
                if (res.fotosAntesRecuperadas) detalles.push(`<strong>${res.fotosAntesRecuperadas}</strong> foto(s) Antes recuperada(s)`);
                if (res.importados) detalles.push(`<strong>${res.importados}</strong> registro(s) nuevo(s) importado(s)`);
                const resumenHtml = detalles.length
                    ? `<div class="mt-2">${detalles.join('<br>')}</div>`
                    : '<div class="mt-2 text-muted">No se encontraron faltantes por completar en el periodo seleccionado.</div>';
                const pie = [
                    `${res.reportes || 0} reportes y ${res.hallazgos || 0} hallazgos revisados`,
                    res.enPapelera ? `${res.enPapelera} en Papelera` : '',
                    res.errores ? `${res.errores} con error` : ''
                ].filter(Boolean).join(' · ');
                Swal.fire({
                    icon: 'success',
                    title: 'Sincronización completada',
                    html: `${resumenHtml}<div class="small text-muted mt-2">(${pie})</div>`
                });
            } catch (err) {
                if (loadingSub) loadingSub.textContent = '';
                hideLoading();
                console.error(err);
                Swal.fire('Error al sincronizar', err.message || 'Verifica la contraseña e intenta de nuevo.', 'error');
            }
        }

        // =========================================================
        // HELPERS GENERALES, KPIs Y PESTAÑAS DEL WORKSPACE
        // =========================================================

        function escapeHtml(str) {
            return String(str === null || str === undefined ? '' : str)
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;')
                .replace(/'/g, '&#39;');
        }

        function normalizarFechaClave(fechaStr) {
            const s = String(fechaStr || '').trim();
            if (!s) return '';
            const dm = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
            if (dm) return `${dm[3]}-${dm[2].padStart(2, '0')}-${dm[1].padStart(2, '0')}`;
            const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
            if (iso) return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
            return s;
        }

        function renderizarKPIsDashboard(data, mesVal, anio) {
            const nombreMes = mesesNombres[parseInt(mesVal, 10) - 1] || '';

            const elPuntaje = document.getElementById('kpiPuntaje');
            const elPuntajeSub = document.getElementById('kpiPuntajeSub');
            if (elPuntaje) {
                elPuntaje.classList.remove('kpi-ok', 'kpi-warn', 'kpi-danger');
                if (data.puntajePromedio !== null && data.puntajePromedio !== undefined) {
                    const p = Number(data.puntajePromedio);
                    elPuntaje.textContent = `${p.toFixed(1)}%`;
                    if (p >= 90) elPuntaje.classList.add('kpi-ok');
                    else if (p >= 75) elPuntaje.classList.add('kpi-warn');
                    else elPuntaje.classList.add('kpi-danger');
                    if (elPuntajeSub) elPuntajeSub.textContent = p >= 90 ? 'Cumple meta operativa (≥ 90%)' : 'Por debajo de meta (90%)';
                } else {
                    elPuntaje.textContent = '—';
                    if (elPuntajeSub) elPuntajeSub.textContent = 'Sin reportes con cumplimiento aún';
                }
            }

            const elTotal = document.getElementById('kpiTotalSup');
            const elTotalSub = document.getElementById('kpiTotalSupSub');
            if (elTotal) elTotal.textContent = String(data.totalSupervisiones || 0);
            if (elTotalSub) elTotalSub.textContent = `${nombreMes} ${anio}`;

            actualizarKPIsHallazgos(data.hallazgosResumen);
        }

        function actualizarKPIsHallazgos(resumen) {
            const r = resumen || { abiertos: 0, enProceso: 0, cerrados: 0, vencidos: 0, promedioHorasCierre: null, areasRecurrentes: [] };
            const activos = (r.abiertos || 0) + (r.enProceso || 0);
            const elActivos = document.getElementById('kpiHallazgosAbiertos');
            const elVencidos = document.getElementById('kpiHallazgosVencidos');
            const elSla = document.getElementById('kpiSlaCierre');
            const elSlaSub = document.getElementById('kpiSlaCierreSub');
            const elBadgeTab = document.getElementById('tabCountHallazgos');

            if (elActivos) {
                elActivos.textContent = String(activos);
                elActivos.classList.remove('kpi-ok', 'kpi-warn', 'kpi-danger');
                if (activos === 0) elActivos.classList.add('kpi-ok');
                else if ((r.vencidos || 0) > 0) elActivos.classList.add('kpi-danger');
                else elActivos.classList.add('kpi-warn');
            }

            if (elVencidos) {
                elVencidos.classList.remove('kpi-sub-danger');
                if ((r.vencidos || 0) > 0) {
                    elVencidos.textContent = `${r.vencidos} vencido${r.vencidos > 1 ? 's' : ''} · ${r.enProceso || 0} en proceso`;
                    elVencidos.classList.add('kpi-sub-danger');
                } else {
                    elVencidos.textContent = activos > 0 ? `${r.abiertos || 0} abiertos · ${r.enProceso || 0} en proceso` : 'Sin hallazgos pendientes';
                }
            }

            if (elSla) {
                elSla.textContent = formatearHorasCierre(r.promedioHorasCierre);
            }
            if (elSlaSub) {
                const tasaStr = (r.tasaCierrePct !== null && r.tasaCierrePct !== undefined)
                    ? ` · ${r.tasaCierrePct}% cierre`
                    : '';
                elSlaSub.textContent = `${r.cerrados || 0} cerrado${(r.cerrados || 0) === 1 ? '' : 's'}${tasaStr}`;
            }

            if (elBadgeTab) {
                if (activos > 0) {
                    elBadgeTab.textContent = String(activos);
                    elBadgeTab.style.display = 'inline-block';
                } else {
                    elBadgeTab.style.display = 'none';
                }
            }

            // Indicadores detallados dentro de la pestaña Seguimiento de Hallazgos
            const totalHal = r.total !== undefined ? r.total : (activos + (r.cerrados || 0));
            const tasaCierre = (r.tasaCierrePct !== null && r.tasaCierrePct !== undefined)
                ? Number(r.tasaCierrePct)
                : (totalHal > 0 ? Number((((r.cerrados || 0) / totalHal) * 100).toFixed(1)) : null);
            const slaPct = (r.cumplimientoSlaPct !== null && r.cumplimientoSlaPct !== undefined)
                ? Number(r.cumplimientoSlaPct)
                : null;

            const mProm = document.getElementById('halMetPromCierre');
            const mPromSub = document.getElementById('halMetPromCierreSub');
            if (mProm) mProm.textContent = formatearHorasCierre(r.promedioHorasCierre);
            if (mPromSub) {
                mPromSub.textContent = (r.cerrados || 0) > 0
                    ? `Basado en ${r.cerrados} hallazgo${r.cerrados === 1 ? '' : 's'} cerrado${r.cerrados === 1 ? '' : 's'}`
                    : 'Sin hallazgos cerrados aún';
            }

            const mTasa = document.getElementById('halMetTasaCierre');
            const mTasaSub = document.getElementById('halMetTasaCierreSub');
            if (mTasa) {
                mTasa.classList.remove('kpi-ok', 'kpi-warn', 'kpi-danger');
                if (tasaCierre !== null) {
                    mTasa.textContent = `${tasaCierre.toFixed(1)}%`;
                    if (tasaCierre >= 80) mTasa.classList.add('kpi-ok');
                    else if (tasaCierre >= 50) mTasa.classList.add('kpi-warn');
                    else mTasa.classList.add('kpi-danger');
                } else {
                    mTasa.textContent = '—';
                }
            }
            if (mTasaSub) mTasaSub.textContent = `${r.cerrados || 0} de ${totalHal} atendidos`;

            const mSla = document.getElementById('halMetSlaPct');
            const mSlaSub = document.getElementById('halMetSlaSub');
            if (mSla) {
                mSla.classList.remove('kpi-ok', 'kpi-warn', 'kpi-danger');
                if (slaPct !== null) {
                    mSla.textContent = `${slaPct.toFixed(1)}%`;
                    if (slaPct >= 85) mSla.classList.add('kpi-ok');
                    else if (slaPct >= 65) mSla.classList.add('kpi-warn');
                    else mSla.classList.add('kpi-danger');
                } else {
                    mSla.textContent = '—';
                }
            }
            if (mSlaSub) {
                mSlaSub.textContent = (r.cerradosConLimite || 0) > 0
                    ? `${r.cerradosATiempo || 0} de ${r.cerradosConLimite} a tiempo`
                    : 'Sin cierres con fecha límite';
            }

            const mPend = document.getElementById('halMetPendientes');
            const mPendSub = document.getElementById('halMetPendientesSub');
            if (mPend) {
                mPend.classList.remove('kpi-ok', 'kpi-warn', 'kpi-danger');
                mPend.textContent = String(activos);
                if (activos === 0) mPend.classList.add('kpi-ok');
                else if ((r.vencidos || 0) > 0) mPend.classList.add('kpi-danger');
                else mPend.classList.add('kpi-warn');
            }
            if (mPendSub) {
                mPendSub.classList.toggle('kpi-sub-danger', (r.vencidos || 0) > 0);
                mPendSub.textContent = activos > 0
                    ? `${r.abiertos || 0} abiertos · ${r.enProceso || 0} en proceso${(r.vencidos || 0) > 0 ? ` · ${r.vencidos} venc.` : ''}`
                    : 'Todos los hallazgos están cerrados';
            }

            const elAreas = document.getElementById('hallazgosAreasRecurrentes');
            const elAreasBar = document.getElementById('halAreasBar');
            if (elAreas) {
                elAreas.textContent = 'Indicadores de atención, tiempos de cierre y comprobantes Antes vs. Después.';
            }
            if (elAreasBar) {
                if (Array.isArray(r.areasRecurrentes) && r.areasRecurrentes.length > 0) {
                    elAreasBar.innerHTML = `<span class="hal-areas-title">Áreas con más hallazgos:</span>` +
                        r.areasRecurrentes.slice(0, 5).map(a =>
                            `<span class="hal-area-chip">${escapeHtml(a.area)} <strong>${a.cantidad}</strong></span>`
                        ).join('');
                    elAreasBar.style.display = 'flex';
                } else {
                    elAreasBar.innerHTML = '';
                    elAreasBar.style.display = 'none';
                }
            }
        }

        function cambiarTabDashboard(tab) {
            if (tab === 'mapa' && !modoAdmin) {
                tab = 'resumen';
            }
            tabDashboardActual = tab;
            document.querySelectorAll('.seg-tab').forEach(btn => {
                const isTarget = btn.getAttribute('data-tab') === tab;
                btn.classList.toggle('active', isTarget);
                btn.setAttribute('aria-selected', isTarget ? 'true' : 'false');
            });
            document.querySelectorAll('.workspace-panel').forEach(panel => {
                panel.style.display = panel.id === `panel-${tab}` ? 'block' : 'none';
            });

            if (tab === 'hallazgos') renderizarHallazgos();
            if (tab === 'ejecutivo') {
                if (!cerradosCargadosDash && sesionActual && sesionActual.role === 'admin') {
                    asegurarHallazgosCerradosDash();
                }
                if (ultimoContextoEjecutivo) {
                    renderizarGraficoCumplimientoEjecutivo(ultimoContextoEjecutivo.filasSup, ultimoContextoEjecutivo.periodoTexto);
                }
            }
            if (tab === 'mapa' && modoAdmin) {
                sincronizarPoliticaGpsDashboard(true);
                renderizarPanelMapaYTiempos(true);
            }
        }

        // =========================================================
        // TABLERO DE INDICADORES EJECUTIVOS
        // =========================================================
        let ultimoContextoEjecutivo = null;

        function filtrarPorProyectoDesdeEjecutivo(proyecto) {
            const sel = document.getElementById('filtroProyecto');
            if (!sel || !proyecto) return;
            sel.value = proyecto;
            aplicarFiltrosLocalesYRenderizar();
            cambiarTabDashboard('hallazgos');
            window.scrollTo({ top: 0, behavior: 'smooth' });
        }

        function obtenerFechaHoyIsoLocal() {
            const d = new Date();
            return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        }

        function renderizarGraficoCumplimientoEjecutivo(filasSup, periodoTexto) {
            const wrap = document.getElementById('execChartCumplimientoWrap');
            const emptyBox = document.getElementById('execChartEmpty');
            const canvas = document.getElementById('chartCumplimientoSup');
            if (!wrap || !canvas) return;

            const conActividad = (filasSup || []).filter(s => s.programadas > 0 || s.reportesMes > 0);
            if (conActividad.length === 0) {
                wrap.style.display = 'none';
                if (emptyBox) emptyBox.style.display = 'block';
                if (chartCumplimientoSup) {
                    chartCumplimientoSup.destroy();
                    chartCumplimientoSup = null;
                    sigChartCumplimientoSup = '';
                }
                return;
            }

            wrap.style.display = 'block';
            if (emptyBox) emptyBox.style.display = 'none';

            if (typeof Chart === 'undefined') return;
            const esOscuro = document.documentElement.classList.contains('modo-oscuro');
            const textColor = esOscuro ? '#cbd5e1' : '#475569';
            const gridColor = esOscuro ? 'rgba(148, 163, 184, 0.14)' : 'rgba(15, 23, 42, 0.08)';
            const titleColor = esOscuro ? '#f1f5f9' : '#1e293b';

            const labelsSup = conActividad.map(s => s.supervisor);
            const dataProg = conActividad.map(s => s.programadas);
            const dataReal = conActividad.map(s => s.realizadas);
            const dataRep = conActividad.map(s => s.reportesMes);
            const tituloExec = `Agenda vs. Ejecución por Supervisor · ${periodoTexto}`;
            const nuevaSigExec = JSON.stringify([esOscuro, tituloExec, labelsSup, dataProg, dataReal, dataRep]);

            if (!chartCumplimientoSup) {
                chartCumplimientoSup = new Chart(canvas, {
                    type: 'bar',
                    data: {
                        labels: labelsSup,
                        datasets: [
                            {
                                label: 'Programadas',
                                data: dataProg,
                                backgroundColor: '#3b82f6',
                                borderRadius: 5,
                                maxBarThickness: 28
                            },
                            {
                                label: 'Realizadas (Agenda)',
                                data: dataReal,
                                backgroundColor: '#22c55e',
                                borderRadius: 5,
                                maxBarThickness: 28
                            },
                            {
                                label: 'Reportes enviados',
                                data: dataRep,
                                backgroundColor: '#f59e0b',
                                borderRadius: 5,
                                maxBarThickness: 28
                            }
                        ]
                    },
                    options: {
                        responsive: true,
                        maintainAspectRatio: false,
                        animation: { duration: 260 },
                        plugins: {
                            title: {
                                display: true,
                                text: tituloExec,
                                color: titleColor,
                                font: { size: 12, weight: 'bold' }
                            },
                            legend: {
                                position: 'bottom',
                                labels: { color: textColor, boxWidth: 12, padding: 14, font: { size: 11 } }
                            }
                        },
                        scales: {
                            x: {
                                ticks: { color: textColor, font: { size: 11 } },
                                grid: { display: false }
                            },
                            y: {
                                beginAtZero: true,
                                ticks: { precision: 0, color: textColor, font: { size: 10 } },
                                grid: { color: gridColor }
                            }
                        }
                    }
                });
                sigChartCumplimientoSup = nuevaSigExec;
            } else if (sigChartCumplimientoSup !== nuevaSigExec) {
                chartCumplimientoSup.data.labels = labelsSup;
                chartCumplimientoSup.data.datasets[0].data = dataProg;
                chartCumplimientoSup.data.datasets[1].data = dataReal;
                chartCumplimientoSup.data.datasets[2].data = dataRep;
                chartCumplimientoSup.options.plugins.title.text = tituloExec;
                chartCumplimientoSup.options.plugins.title.color = titleColor;
                chartCumplimientoSup.options.plugins.legend.labels.color = textColor;
                chartCumplimientoSup.options.scales.x.ticks.color = textColor;
                chartCumplimientoSup.options.scales.y.ticks.color = textColor;
                chartCumplimientoSup.options.scales.y.grid.color = gridColor;
                chartCumplimientoSup.update('none');
                sigChartCumplimientoSup = nuevaSigExec;
            }
        }

        function renderizarTableroEjecutivo(ctx) {
            const { mesVal, anio, proyFiltro, supFiltro, reportesMes, hallazgosFiltrados, hallazgosTodosSup, programacionesMes } = ctx;
            const nombreMes = mesesNombres[parseInt(mesVal, 10) - 1] || '';
            const periodoTexto = `${nombreMes} ${anio}`;
            const hoyIso = obtenerFechaHoyIsoLocal();

            const chipPeriodo = document.getElementById('execPeriodoChip');
            if (chipPeriodo) chipPeriodo.textContent = periodoTexto;

            // 1. Consolidar por supervisor: Programadas (no canceladas), Realizadas, Pendientes, Reportes, Hallazgos y Cierre
            const progActivas = (programacionesMes || []).filter(p => p.estado !== 'Cancelada');
            const totalProgramadas = progActivas.length;
            const totalRealizadas = progActivas.filter(p => p.estado === 'Realizada').length;
            const totalPendientesAgenda = progActivas.filter(p => p.estado === 'Programada').length;
            const pctCumplimientoGlobal = totalProgramadas > 0
                ? Number(((totalRealizadas / totalProgramadas) * 100).toFixed(1))
                : null;

            const resumenHal = resumirHallazgosLocal(hallazgosFiltrados);

            // KPI 1: Cumplimiento de Agenda
            const elCump = document.getElementById('execKpiCumplimiento');
            const elCumpSub = document.getElementById('execKpiCumplimientoSub');
            if (elCump) {
                elCump.classList.remove('kpi-ok', 'kpi-warn', 'kpi-danger');
                if (pctCumplimientoGlobal !== null) {
                    elCump.textContent = `${pctCumplimientoGlobal.toFixed(0)}%`;
                    if (pctCumplimientoGlobal >= 85) elCump.classList.add('kpi-ok');
                    else if (pctCumplimientoGlobal >= 60) elCump.classList.add('kpi-warn');
                    else elCump.classList.add('kpi-danger');
                } else {
                    elCump.textContent = '—';
                }
            }
            if (elCumpSub) {
                elCumpSub.textContent = totalProgramadas > 0
                    ? `${totalRealizadas} de ${totalProgramadas} realizadas · ${totalPendientesAgenda} pend.`
                    : `Sin visitas programadas en ${nombreMes}`;
            }

            // KPI 2: Tiempo Promedio de Cierre
            const elCierre = document.getElementById('execKpiCierreProm');
            const elCierreSub = document.getElementById('execKpiCierrePromSub');
            if (elCierre) {
                elCierre.textContent = formatearHorasCierre(resumenHal.promedioHorasCierre);
            }
            if (elCierreSub) {
                if (resumenHal.cerrados > 0) {
                    const slaTxt = resumenHal.cumplimientoSlaPct !== null
                        ? ` · ${resumenHal.cumplimientoSlaPct.toFixed(0)}% a tiempo`
                        : '';
                    elCierreSub.textContent = `${resumenHal.cerrados} cerrados${slaTxt}`;
                } else {
                    elCierreSub.textContent = 'Sin hallazgos cerrados aún';
                }
            }

            // Agrupar incidencias abiertas por proyecto (usando hallazgosTodosSup si no hay filtro de proyecto, o hallazgosFiltrados si lo hay)
            const fuenteProyHal = proyFiltro === 'TODOS' ? hallazgosTodosSup : hallazgosFiltrados;
            const mapaProy = {};
            (fuenteProyHal || []).forEach(h => {
                const proy = String(h.proyecto || 'Sin proyecto').trim() || 'Sin proyecto';
                if (!mapaProy[proy]) {
                    mapaProy[proy] = {
                        proyecto: proy,
                        activos: 0,
                        abiertos: 0,
                        enProceso: 0,
                        criticos: 0,
                        vencidos: 0,
                        cerrados: 0,
                        sumaHoras: 0,
                        conteoHoras: 0
                    };
                }
                const row = mapaProy[proy];
                if (h.estado === 'Cerrado') {
                    row.cerrados++;
                    if (h.horasResolucion !== null && h.horasResolucion !== undefined && !isNaN(Number(h.horasResolucion))) {
                        row.sumaHoras += Number(h.horasResolucion);
                        row.conteoHoras++;
                    }
                } else {
                    row.activos++;
                    if (h.estado === 'En Proceso') row.enProceso++;
                    else row.abiertos++;
                    if (h.prioridad === 'Crítica') row.criticos++;
                    if (h.vencido) row.vencidos++;
                }
            });

            const rankingProy = Object.values(mapaProy)
                .filter(p => p.activos > 0)
                .sort((a, b) => b.activos - a.activos || b.vencidos - a.vencidos || b.criticos - a.criticos || a.proyecto.localeCompare(b.proyecto, 'es'));

            // KPI 3: Proyectos con Incidencias Abiertas
            const elProyInc = document.getElementById('execKpiProyIncidencias');
            const elProyIncSub = document.getElementById('execKpiProyIncidenciasSub');
            if (elProyInc) {
                elProyInc.classList.remove('kpi-ok', 'kpi-warn', 'kpi-danger');
                elProyInc.textContent = String(rankingProy.length);
                if (rankingProy.length === 0) elProyInc.classList.add('kpi-ok');
                else if (rankingProy.some(p => p.vencidos > 0)) elProyInc.classList.add('kpi-danger');
                else elProyInc.classList.add('kpi-warn');
            }
            if (elProyIncSub) {
                elProyIncSub.classList.toggle('kpi-sub-danger', rankingProy.length > 0 && rankingProy[0].vencidos > 0);
                elProyIncSub.textContent = rankingProy.length > 0
                    ? `Mayor foco: ${rankingProy[0].proyecto} (${rankingProy[0].activos})`
                    : 'Todos los proyectos sin pendientes';
            }

            // KPI 4: Tasa de Resolución
            const elTasa = document.getElementById('execKpiTasaResolucion');
            const elTasaSub = document.getElementById('execKpiTasaResolucionSub');
            if (elTasa) {
                elTasa.classList.remove('kpi-ok', 'kpi-warn', 'kpi-danger');
                if (resumenHal.tasaCierrePct !== null) {
                    elTasa.textContent = `${resumenHal.tasaCierrePct.toFixed(0)}%`;
                    if (resumenHal.tasaCierrePct >= 80) elTasa.classList.add('kpi-ok');
                    else if (resumenHal.tasaCierrePct >= 50) elTasa.classList.add('kpi-warn');
                    else elTasa.classList.add('kpi-danger');
                } else {
                    elTasa.textContent = '—';
                }
            }
            if (elTasaSub) {
                const activosTot = resumenHal.abiertos + resumenHal.enProceso;
                elTasaSub.textContent = `${resumenHal.cerrados} cerrados · ${activosTot} pendientes`;
            }

            // 2. Tabla + Gráfico Programadas vs Realizadas por Supervisor (solo supervisores activos)
            const mapaSup = {};
            const registrarSupActivo = (nombre) => {
                const limpio = String(nombre || '').trim();
                if (!limpio) return null;
                const key = normSupervisorClave(limpio);
                if (!mapaSup[key]) {
                    mapaSup[key] = {
                        supervisor: limpio,
                        programadas: 0,
                        realizadas: 0,
                        pendientes: 0,
                        pendientesVencidas: 0,
                        reportesMes: 0,
                        hallazgosActivos: 0,
                        hallazgosVencidos: 0,
                        cerrados: 0,
                        sumaHoras: 0,
                        conteoHoras: 0
                    };
                }
                return mapaSup[key];
            };
            const buscarSupActivo = (nombre) => {
                const key = normSupervisorClave(nombre);
                return key ? (mapaSup[key] || null) : null;
            };

            if (modoAdmin && supFiltro === 'TODOS') {
                obtenerListaSupervisoresActivos().forEach(s => registrarSupActivo(s));
            } else if (!modoAdmin && sesionActual && sesionActual.supervisor) {
                registrarSupActivo(sesionActual.supervisor);
            } else if (supFiltro !== 'TODOS') {
                registrarSupActivo(supFiltro);
            }

            progActivas.forEach(p => {
                const row = buscarSupActivo(p.supervisor);
                if (!row) return;
                row.programadas++;
                if (p.estado === 'Realizada') row.realizadas++;
                else if (p.estado === 'Programada') {
                    row.pendientes++;
                    if (p.fechaProgramada && String(p.fechaProgramada) < hoyIso) row.pendientesVencidas++;
                }
            });

            (reportesMes || []).forEach(r => {
                const row = buscarSupActivo(r.supervisor);
                if (!row) return;
                row.reportesMes++;
            });

            (hallazgosFiltrados || []).forEach(h => {
                const row = buscarSupActivo(h.supervisor);
                if (!row) return;
                if (h.estado === 'Cerrado') {
                    row.cerrados++;
                    if (h.horasResolucion !== null && h.horasResolucion !== undefined && !isNaN(Number(h.horasResolucion))) {
                        row.sumaHoras += Number(h.horasResolucion);
                        row.conteoHoras++;
                    }
                } else {
                    row.hallazgosActivos++;
                    if (h.vencido) row.hallazgosVencidos++;
                }
            });

            const filasSup = Object.values(mapaSup).sort((a, b) =>
                b.programadas - a.programadas ||
                b.reportesMes - a.reportesMes ||
                a.supervisor.localeCompare(b.supervisor, 'es')
            );

            ultimoContextoEjecutivo = { filasSup, periodoTexto };

            const colAccionTh = document.querySelector('#panel-ejecutivo .exec-col-accion');
            if (colAccionTh) colAccionTh.style.display = modoAdmin ? '' : 'none';

            const tbodySup = document.getElementById('tablaCumplimientoSup');
            if (tbodySup) {
                if (filasSup.length === 0) {
                    tbodySup.innerHTML = `<tr><td colspan="${modoAdmin ? 9 : 8}" class="text-center text-muted py-4">Sin datos de supervisores para los filtros seleccionados.</td></tr>`;
                } else {
                    tbodySup.innerHTML = filasSup.map(s => {
                        const pct = s.programadas > 0
                            ? Math.round((s.realizadas / s.programadas) * 100)
                            : null;
                        const fillCls = pct === null ? 'neutral' : (pct >= 85 ? 'ok' : (pct >= 60 ? 'warn' : 'danger'));
                        const pctText = pct !== null ? `${pct}%` : '—';
                        const fillWidth = pct !== null ? Math.min(100, Math.max(0, pct)) : 0;

                        const pendHtml = s.pendientes > 0
                            ? `<span class="fw-semibold ${s.pendientesVencidas > 0 ? 'text-danger' : 'text-warning'} num-tabular">${s.pendientes}</span>${s.pendientesVencidas > 0 ? ` <small class="text-danger">(${s.pendientesVencidas} atr.)</small>` : ''}`
                            : '<span class="text-muted num-tabular">0</span>';

                        const promCierre = s.conteoHoras > 0 ? (s.sumaHoras / s.conteoHoras) : null;
                        const promCierreHtml = promCierre !== null
                            ? `<span class="fw-semibold num-tabular">${formatearHorasCierre(promCierre)}</span>`
                            : '<span class="text-muted small">—</span>';

                        const halHtml = s.hallazgosActivos > 0
                            ? `<span class="fw-bold ${s.hallazgosVencidos > 0 ? 'text-danger' : 'text-warning'} num-tabular">${s.hallazgosActivos}</span>${s.hallazgosVencidos > 0 ? ` <small class="text-danger">(${s.hallazgosVencidos} venc.)</small>` : ''}`
                            : '<span class="text-success fw-semibold num-tabular">0</span>';

                        const supEsc = escapeHtml(s.supervisor);
                        const supJs = supEsc.replace(/'/g, '&#39;');
                        const accionTd = modoAdmin
                            ? `<td class="text-center"><button type="button" class="btn-filtrar-sup" onclick="filtrarPorSupervisorDesdeResumen('${supJs}')"><i class="fas fa-filter me-1"></i>Ver</button></td>`
                            : '';

                        return `
                            <tr>
                                <td>${renderSupAdminHtml(s.supervisor, { size: 'sm', badge: true })}</td>
                                <td class="text-center fw-bold num-tabular">${s.programadas}</td>
                                <td class="text-center text-success fw-bold num-tabular">${s.realizadas}</td>
                                <td class="text-center">${pendHtml}</td>
                                <td>
                                    <div class="exec-progress-cell">
                                        <div class="exec-progress-track">
                                            <div class="exec-progress-fill ${fillCls}" style="width:${fillWidth}%"></div>
                                        </div>
                                        <span class="exec-progress-pct">${pctText}</span>
                                    </div>
                                </td>
                                <td class="text-center fw-semibold num-tabular">${s.reportesMes}</td>
                                <td class="text-center">${promCierreHtml}</td>
                                <td class="text-center">${halHtml}</td>
                                ${accionTd}
                            </tr>
                        `;
                    }).join('');
                }
            }

            if (tabDashboardActual === 'ejecutivo') {
                renderizarGraficoCumplimientoEjecutivo(filasSup, periodoTexto);
            }

            // 3. Ranking de Proyectos con Más Incidencias Abiertas
            const contRanking = document.getElementById('rankingProyectosHallazgos');
            const totalActivosSpan = document.getElementById('execTotalActivosProy');
            const sumaActivosProy = rankingProy.reduce((acc, p) => acc + p.activos, 0);
            if (totalActivosSpan) {
                totalActivosSpan.textContent = `${sumaActivosProy} incidencia${sumaActivosProy === 1 ? '' : 's'} abierta${sumaActivosProy === 1 ? '' : 's'}`;
            }

            if (contRanking) {
                if (rankingProy.length === 0) {
                    contRanking.innerHTML = `
                        <div class="exec-empty-box">
                            <i class="fas fa-check-circle text-success me-2"></i>
                            ¡Excelente! No hay incidencias abiertas en los proyectos del filtro actual.
                        </div>
                    `;
                } else {
                    const maxActivos = Math.max(1, rankingProy[0].activos);
                    contRanking.innerHTML = rankingProy.slice(0, 10).map((p, idx) => {
                        const pctBar = Math.max(10, Math.round((p.activos / maxActivos) * 100));
                        const topCls = idx === 0 ? 'top1' : (idx === 1 ? 'top2' : (idx === 2 ? 'top3' : ''));
                        const promH = p.conteoHoras > 0 ? formatearHorasCierre(p.sumaHoras / p.conteoHoras) : '—';
                        const proyEsc = escapeHtml(p.proyecto);
                        const proyJs = proyEsc.replace(/'/g, '&#39;');
                        return `
                            <div class="exec-rank-item" role="button" tabindex="0" onclick="filtrarPorProyectoDesdeEjecutivo('${proyJs}')" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();filtrarPorProyectoDesdeEjecutivo('${proyJs}');}">
                                <div class="exec-rank-top">
                                    <div class="exec-rank-title">
                                        <span class="exec-rank-num ${topCls}">#${idx + 1}</span>
                                        <span>${proyEsc}</span>
                                    </div>
                                    <div class="exec-rank-counts">
                                        <span class="exec-count-chip ${p.vencidos > 0 ? 'danger' : 'warn'}">${p.activos} abierta${p.activos === 1 ? '' : 's'}</span>
                                        ${p.criticos > 0 ? `<span class="exec-count-chip danger"><i class="fas fa-fire me-1"></i>${p.criticos} crít.</span>` : ''}
                                        ${p.vencidos > 0 ? `<span class="exec-count-chip danger"><i class="fas fa-clock me-1"></i>${p.vencidos} venc.</span>` : ''}
                                        ${p.enProceso > 0 ? `<span class="exec-count-chip info">${p.enProceso} en proc.</span>` : ''}
                                    </div>
                                </div>
                                <div class="exec-rank-bar">
                                    <div class="exec-rank-bar-fill" style="width:${pctBar}%"></div>
                                </div>
                                <div class="exec-rank-meta">
                                    <span>Cerrados históricos: <strong>${p.cerrados}</strong></span>
                                    <span>Prom. cierre: <strong>${promH}</strong></span>
                                </div>
                            </div>
                        `;
                    }).join('');
                }
            }

            // 4. Desglose de Tiempo de Cierre por Prioridad y Velocidad por Supervisor
            const contPrio = document.getElementById('execCierrePorPrioridad');
            if (contPrio) {
                const prioridades = [
                    { key: 'Crítica', cls: 'prio-critica', icon: 'fa-exclamation-circle' },
                    { key: 'Media', cls: 'prio-media', icon: 'fa-exclamation-triangle' },
                    { key: 'Baja', cls: 'prio-baja', icon: 'fa-info-circle' }
                ];
                contPrio.innerHTML = prioridades.map(pr => {
                    const sub = (hallazgosFiltrados || []).filter(h => (h.prioridad || 'Media') === pr.key);
                    const cerrados = sub.filter(h => h.estado === 'Cerrado');
                    const activos = sub.length - cerrados.length;
                    let sumH = 0, cntH = 0, aTiempo = 0, conLim = 0;
                    cerrados.forEach(h => {
                        if (h.horasResolucion !== null && h.horasResolucion !== undefined && !isNaN(Number(h.horasResolucion))) {
                            sumH += Number(h.horasResolucion);
                            cntH++;
                        }
                        const lim = normalizarFechaClave(h.fechaLimite);
                        const cie = normalizarFechaClave(h.fechaCierre);
                        if (lim && cie) {
                            conLim++;
                            if (cie <= lim) aTiempo++;
                        }
                    });
                    const promStr = cntH > 0 ? formatearHorasCierre(sumH / cntH) : '—';
                    const slaStr = conLim > 0 ? `${Math.round((aTiempo / conLim) * 100)}% a tiempo` : 'Sin fecha límite';
                    return `
                        <div class="exec-prio-row">
                            <div class="exec-prio-head">
                                <span class="exec-prio-name ${pr.cls}"><i class="fas ${pr.icon} me-1"></i>Prioridad ${pr.key}</span>
                                <span class="exec-prio-time">${promStr}</span>
                            </div>
                            <div class="exec-prio-meta">
                                <span>${cerrados.length} cerrados · ${activos} activos</span>
                                <span>${slaStr}</span>
                            </div>
                        </div>
                    `;
                }).join('');
            }

            const contSpeed = document.getElementById('execCierrePorSupervisor');
            if (contSpeed) {
                const conCierre = filasSup
                    .filter(s => s.conteoHoras > 0)
                    .map(s => ({ supervisor: s.supervisor, promedio: s.sumaHoras / s.conteoHoras, cerrados: s.cerrados }))
                    .sort((a, b) => a.promedio - b.promedio);

                if (conCierre.length === 0) {
                    contSpeed.innerHTML = '<div class="small text-muted">Aún no hay hallazgos cerrados con tiempo registrado.</div>';
                } else {
                    contSpeed.innerHTML = conCierre.map(s => `
                        <div class="exec-speed-row">
                            <span class="exec-speed-name">${renderSupAdminHtml(s.supervisor, { size: 'xs', nameHtml: `<span>${escapeHtml(s.supervisor)} <small class="text-muted">(${s.cerrados})</small></span>` })}</span>
                            <span class="exec-speed-val">${formatearHorasCierre(s.promedio)}</span>
                        </div>
                    `).join('');
                }
            }
        }

        // =========================================================
        // MODAL DE HALLAZGOS POR REPORTE (DESDE HISTORIAL)
        // =========================================================

        async function abrirHallazgosDeReporte(index) {
            const reporte = datosTablaGlobal[index];
            if (!reporte) return;
            reporteModalActual = reporte;
            renderizarModalHallazgosDeReporte(reporte);
            modalHallazgosReporte.show();
            if (!cerradosCargadosDash && sesionActual && sesionActual.role === 'admin' && Number(reporte.hallazgos || 0) > obtenerHallazgosDeReporte(reporte).length) {
                await asegurarHallazgosCerradosDash();
            }
        }

        function obtenerHallazgosDeReporte(reporte) {
            if (!reporte) return [];
            const rId = String(reporte.reporteId || '').trim();
            if (rId) {
                const porId = datosHallazgosGlobal.filter(h => String(h.reporteId || '').trim() === rId);
                if (porId.length > 0) return porId;
            }
            const fechaRef = normalizarFechaClave(reporte.fecha);
            const ubicRef = String(reporte.ubicacion || '').trim().toLowerCase();
            const proyRef = String(reporte.proyecto || '').trim().toLowerCase();
            return datosHallazgosGlobal.filter(h => {
                const mismoProy = !proyRef || !h.proyecto || String(h.proyecto).trim().toLowerCase() === proyRef;
                const mismaFecha = normalizarFechaClave(h.fechaCreacion) === fechaRef;
                const mismaUbic = !ubicRef || String(h.ubicacion || '').trim().toLowerCase() === ubicRef;
                return mismoProy && mismaFecha && mismaUbic;
            });
        }

        function construirBotonesAccionHallazgo(h) {
            const idEsc = escapeHtml(h.idHallazgo);
            const btnVer = `<button class="btn btn-action btn-pdf" onclick="verPDFHallazgoPorId('${idEsc}')" title="Ver PDF Antes vs. Después"><i class="fas fa-eye"></i></button>`;
            const btnShare = `<button class="btn btn-action btn-share" onclick="compartirImagenHallazgoPorId('${idEsc}')" title="Compartir evidencia (imagen)"><i class="fas fa-share-alt"></i></button>`;
            const btnDownload = `<button class="btn btn-action btn-download" onclick="descargarPDFHallazgoPorId('${idEsc}')" title="Descargar PDF"><i class="fas fa-download"></i></button>`;
            const btnDel = modoAdmin
                ? `<button class="btn btn-action btn-delete" onclick="eliminarHallazgoConfirm('${idEsc}')" title="Eliminar hallazgo"><i class="fas fa-trash-alt"></i></button>`
                : '';
            return `<div class="d-flex justify-content-center">${btnVer}${btnShare}${btnDownload}${btnDel}</div>`;
        }

        function renderizarModalHallazgosDeReporte(reporte) {
            const proyecto = reporte.proyecto || (document.getElementById('filtroProyecto').value !== 'TODOS' ? document.getElementById('filtroProyecto').value : '');
            const lista = obtenerHallazgosDeReporte(reporte);

            document.getElementById('mhrTitulo').innerHTML = `<i class="fas fa-clipboard-list me-2 text-primary"></i>Hallazgos del Reporte (${lista.length})`;
            document.getElementById('mhrSubtitulo').textContent = `${proyecto}${reporte.ubicacion ? ' · ' + reporte.ubicacion : ''}${reporte.subUbicacion ? ' · ' + reporte.subUbicacion : ''} · ${reporte.fecha || ''} · Supervisor: ${reporte.supervisor || '—'}`;

            const abiertos = lista.filter(h => h.estado === 'Abierto').length;
            const enProceso = lista.filter(h => h.estado === 'En Proceso').length;
            const cerrados = lista.filter(h => h.estado === 'Cerrado').length;
            document.getElementById('mhrSummary').innerHTML = `
                <span class="mhr-summary-item">Total: <strong>${lista.length}</strong></span>
                <span class="mhr-summary-sep">|</span>
                <span class="mhr-summary-item status-abierto"><span class="status-dot"></span>Abiertos: ${abiertos}</span>
                <span class="mhr-summary-sep">|</span>
                <span class="mhr-summary-item status-proceso"><span class="status-dot"></span>En Proceso: ${enProceso}</span>
                <span class="mhr-summary-sep">|</span>
                <span class="mhr-summary-item status-cerrado"><span class="status-dot"></span>Cerrados: ${cerrados}</span>
            `;

            const tbody = document.getElementById('mhrCuerpo');
            const vacio = document.getElementById('mhrVacio');
            tbody.innerHTML = '';

            if (lista.length === 0) {
                vacio.style.display = 'block';
                return;
            }
            vacio.style.display = 'none';

            lista.forEach(h => {
                const prioCls = h.prioridad === 'Crítica' ? 'prio-critica' : (h.prioridad === 'Baja' ? 'prio-baja' : 'prio-media');
                const estadoCls = h.estado === 'Cerrado' ? 'status-cerrado' : (h.estado === 'En Proceso' ? 'status-proceso' : 'status-abierto');
                const idEsc = escapeHtml(h.idHallazgo);
                const fotosBadge = `${h.fotoAntesUrl ? `<button type="button" class="btn btn-link p-0 me-1 align-baseline text-danger" onclick="verFotosHallazgoPorId('${idEsc}', 'antes')" title="Ver foto Antes"><i class="fas fa-camera"></i></button>` : ''}${h.fotoDespuesUrl ? `<button type="button" class="btn btn-link p-0 align-baseline text-success" onclick="verFotosHallazgoPorId('${idEsc}', 'despues')" title="Ver foto Después"><i class="fas fa-check-circle"></i></button>` : ''}`;

                const tr = document.createElement('tr');
                tr.innerHTML = `
                    <td>
                        <div class="folio-code">${idEsc}</div>
                        <div class="small text-muted num-tabular">${escapeHtml(h.fechaCreacion || '')}</div>
                    </td>
                    <td><div class="fw-semibold">${escapeHtml(h.area || 'General')}</div></td>
                    <td>
                        <div class="fw-semibold">${escapeHtml(h.hallazgo)} ${fotosBadge}</div>
                        ${h.observacion ? `<div class="small text-muted">${escapeHtml(h.observacion)}</div>` : ''}
                        ${h.accionCorrectiva ? `<div class="small text-success mt-1"><i class="fas fa-check me-1"></i>${escapeHtml(h.accionCorrectiva)}</div>` : ''}
                    </td>
                    <td><span class="prio-text ${prioCls}">${escapeHtml(h.prioridad)}</span></td>
                    <td>
                        <div class="small fw-semibold num-tabular">${escapeHtml(h.fechaLimite || 'Sin fecha')}</div>
                        ${h.vencido ? '<div class="vencido-tag"><i class="fas fa-clock me-1"></i>Vencido</div>' : ''}
                    </td>
                    <td>
                        <span class="status-label ${estadoCls}"><span class="status-dot"></span>${escapeHtml(h.estado)}</span>
                        ${h.estado === 'Cerrado' && h.horasResolucion !== null ? `<div class="small text-muted num-tabular mt-1">${h.horasResolucion} h</div>` : ''}
                    </td>
                    <td class="text-center">${construirBotonesAccionHallazgo(h)}</td>
                `;
                tbody.appendChild(tr);
            });
        }

        // =========================================================
        // MÓDULO SEGUIMIENTO DE HALLAZGOS
        // =========================================================

        async function cargarHallazgos(force = false) {
            if (force) {
                await consultarDatos(true);
            } else {
                renderizarHallazgos();
            }
        }

        async function filtrarHallazgosEstado(estado) {
            filtroEstadoHallazgo = estado;
            document.querySelectorAll('.seg-filter').forEach(b => {
                b.classList.toggle('active', b.getAttribute('data-estado') === estado);
            });
            renderizarHallazgos();
            if ((estado === 'Cerrado' || estado === 'TODOS') && !cerradosCargadosDash && sesionActual && sesionActual.role === 'admin') {
                await asegurarHallazgosCerradosDash();
            }
        }

        // =========================================================
        // SELECCIÓN MÚLTIPLE DE HALLAZGOS (MODO ADMIN)
        // =========================================================
        let seleccionHallazgosIds = new Set();
        let listaHallazgosVisibleActual = [];

        function actualizarBarraLoteHallazgos() {
            const bar = document.getElementById('hallazgosBatchBar');
            const countEl = document.getElementById('hallazgosBatchCount');
            const chkTodos = document.getElementById('chkHallazgosTodos');
            const thSel = document.getElementById('thHallazgosSelect');
            if (thSel) thSel.style.display = modoAdmin ? '' : 'none';

            if (!modoAdmin) {
                seleccionHallazgosIds.clear();
                if (bar) bar.style.display = 'none';
                if (chkTodos) { chkTodos.checked = false; chkTodos.indeterminate = false; }
                return;
            }

            const visiblesIds = listaHallazgosVisibleActual
                .map(h => String(h.id || h.idHallazgo || ''))
                .filter(Boolean);
            const setVis = new Set(visiblesIds);
            seleccionHallazgosIds.forEach(id => { if (!setVis.has(id)) seleccionHallazgosIds.delete(id); });

            const selCount = seleccionHallazgosIds.size;
            if (countEl) countEl.textContent = String(selCount);
            if (bar) bar.style.display = selCount > 0 ? 'flex' : 'none';

            if (chkTodos) {
                chkTodos.checked = visiblesIds.length > 0 && selCount === visiblesIds.length;
                chkTodos.indeterminate = selCount > 0 && selCount < visiblesIds.length;
            }
        }

        function toggleSeleccionHallazgoItem(hid, checked) {
            if (!modoAdmin || !hid) return;
            if (checked) seleccionHallazgosIds.add(hid);
            else seleccionHallazgosIds.delete(hid);
            const tr = document.querySelector(`#hallazgosCuerpo tr[data-hid="${CSS.escape(hid)}"]`);
            if (tr) tr.classList.toggle('row-selected-batch', !!checked);
            actualizarBarraLoteHallazgos();
        }

        function toggleSeleccionTodosHallazgos(checked) {
            if (!modoAdmin) return;
            listaHallazgosVisibleActual.forEach(h => {
                const hid = String(h.id || h.idHallazgo || '');
                if (!hid) return;
                if (checked) seleccionHallazgosIds.add(hid);
                else seleccionHallazgosIds.delete(hid);
            });
            document.querySelectorAll('#hallazgosCuerpo .chk-hallazgo-item').forEach(chk => {
                chk.checked = !!checked;
                const tr = chk.closest('tr');
                if (tr) tr.classList.toggle('row-selected-batch', !!checked);
            });
            actualizarBarraLoteHallazgos();
        }

        function limpiarSeleccionHallazgos() {
            seleccionHallazgosIds.clear();
            document.querySelectorAll('#hallazgosCuerpo .chk-hallazgo-item').forEach(chk => {
                chk.checked = false;
                const tr = chk.closest('tr');
                if (tr) tr.classList.remove('row-selected-batch');
            });
            actualizarBarraLoteHallazgos();
        }

        async function confirmarEliminarSeleccionadosHallazgos() {
            if (!modoAdmin || !seleccionHallazgosIds.size) return;
            const ids = Array.from(seleccionHallazgosIds);
            const result = await swalConInput({
                title: `¿Mover ${ids.length} hallazgo${ids.length === 1 ? '' : 's'} a la papelera?`,
                html: `<p class="mb-0">Los <strong>${ids.length}</strong> hallazgo(s) seleccionados se moverán a la Papelera de Reciclaje y podrás restaurarlos cuando necesites.</p>`,
                icon: 'warning',
                showCancelButton: true,
                confirmButtonText: `Sí, mover (${ids.length})`,
                confirmButtonColor: '#dc2626',
                cancelButtonText: 'Cancelar',
                allowOutsideClick: false
            });
            restaurarEstadoBody();
            if (!result.isConfirmed) return;

            showLoading();
            try {
                await window.SUPERVISION_FB.moverHallazgosAPapeleraLote(
                    ids,
                    (sesionActual && (sesionActual.displayName || sesionActual.supervisor)) || 'ADMINISTRADOR'
                );
                const idSet = new Set(ids);
                rawHallazgosTodosFB = rawHallazgosTodosFB.filter(x => !idSet.has(String(x.id || x.idHallazgo || '')));
                seleccionHallazgosIds.clear();
                reconstruirDatasetDashboardDesdeSnapshots();
                hideLoading();
                Swal.fire({
                    icon: 'success',
                    title: `${ids.length} hallazgo(s) movidos a la papelera`,
                    toast: true, position: 'top-end', showConfirmButton: false, timer: 2200
                });
            } catch (e) {
                hideLoading();
                console.error(e);
                Swal.fire('Error', e.message || 'No se pudieron mover los hallazgos seleccionados.', 'error');
            }
        }

        function renderizarHallazgos() {
            const tbody = document.getElementById('hallazgosCuerpo');
            const vacio = document.getElementById('hallazgosVacio');
            if (!tbody) return;

            const mostrandoTodosProy = (document.getElementById('filtroProyecto')?.value || 'TODOS') === 'TODOS';
            const q = (document.getElementById('buscarHallazgo')?.value || '').trim().toLowerCase();
            const filtrados = datosHallazgosGlobal.filter(h => {
                if (filtroEstadoHallazgo === 'VENCIDOS' && !h.vencido) return false;
                else if (filtroEstadoHallazgo !== 'TODOS' && filtroEstadoHallazgo !== 'VENCIDOS' && h.estado !== filtroEstadoHallazgo) return false;

                if (q) {
                    const blob = `${h.idHallazgo} ${h.proyecto} ${h.ubicacion} ${h.subUbicacion} ${h.area} ${h.hallazgo} ${h.observacion} ${h.supervisor}`.toLowerCase();
                    if (!blob.includes(q)) return false;
                }
                return true;
            });

            listaHallazgosVisibleActual = filtrados;
            tbody.innerHTML = '';
            if (filtrados.length === 0) {
                if (vacio) vacio.style.display = 'block';
                actualizarBarraLoteHallazgos();
                return;
            }
            if (vacio) vacio.style.display = 'none';

            filtrados.forEach(h => {
                const prioCls = h.prioridad === 'Crítica' ? 'prio-critica' : (h.prioridad === 'Baja' ? 'prio-baja' : 'prio-media');
                const estadoCls = h.estado === 'Cerrado' ? 'status-cerrado' : (h.estado === 'En Proceso' ? 'status-proceso' : 'status-abierto');
                const hid = String(h.id || h.idHallazgo || '');
                const idEsc = escapeHtml(h.idHallazgo);
                const hidEscAttr = escapeHtml(hid).replace(/'/g, "\\'");
                const isSelected = modoAdmin && hid && seleccionHallazgosIds.has(hid);
                const fotosBadge = `${h.fotoAntesUrl ? `<button type="button" class="btn btn-link p-0 me-1 align-baseline text-danger" onclick="verFotosHallazgoPorId('${idEsc}', 'antes')" title="Ver foto Antes"><i class="fas fa-camera"></i></button>` : ''}${h.fotoDespuesUrl ? `<button type="button" class="btn btn-link p-0 align-baseline text-success" onclick="verFotosHallazgoPorId('${idEsc}', 'despues')" title="Ver foto Después"><i class="fas fa-check-circle"></i></button>` : ''}`;
                const proyLine = (mostrandoTodosProy && h.proyecto)
                    ? `<div class="mb-1"><span class="badge badge-proyecto">${escapeHtml(h.proyecto)}</span></div>`
                    : '';

                const tdSelect = modoAdmin
                    ? `<td class="text-center col-select-admin">
                            <input type="checkbox" class="form-check-input chk-hallazgo-item" data-hid="${escapeHtml(hid)}" ${isSelected ? 'checked' : ''} onchange="toggleSeleccionHallazgoItem('${hidEscAttr}', this.checked)" aria-label="Seleccionar hallazgo">
                       </td>`
                    : '';

                const tr = document.createElement('tr');
                if (hid) tr.setAttribute('data-hid', hid);
                if (isSelected) tr.classList.add('row-selected-batch');
                tr.innerHTML = `
                    ${tdSelect}
                    <td>
                        <div class="folio-code">${idEsc}</div>
                        <div class="small text-muted num-tabular">${escapeHtml(h.fechaCreacion || '')}</div>
                    </td>
                    <td>
                        ${proyLine}
                        <div class="fw-semibold">${escapeHtml(h.ubicacion || 'General')}</div>
                        <div class="small text-muted">${escapeHtml(h.area || '')}${h.subUbicacion ? ' · ' + escapeHtml(h.subUbicacion) : ''}</div>
                        ${modoAdmin && h.supervisor ? `<div class="small text-muted mt-1">${renderSupAdminHtml(h.supervisor, { size: 'xs' })}</div>` : ''}
                    </td>
                    <td>
                        <div class="fw-semibold">${escapeHtml(h.hallazgo)} ${fotosBadge}</div>
                        ${h.observacion ? `<div class="small text-muted">${escapeHtml(h.observacion)}</div>` : ''}
                        ${h.accionCorrectiva ? `<div class="small text-success mt-1"><i class="fas fa-check me-1"></i>${escapeHtml(h.accionCorrectiva)}</div>` : ''}
                    </td>
                    <td><span class="prio-text ${prioCls}">${escapeHtml(h.prioridad)}</span></td>
                    <td>
                        <div class="small fw-semibold num-tabular">${escapeHtml(h.fechaLimite || 'Sin fecha')}</div>
                        ${h.vencido ? '<div class="vencido-tag"><i class="fas fa-clock me-1"></i>Vencido</div>' : ''}
                    </td>
                    <td>
                        <span class="status-label ${estadoCls}"><span class="status-dot"></span>${escapeHtml(h.estado)}</span>
                        ${h.estado === 'Cerrado' && h.horasResolucion !== null ? `<div class="small text-muted num-tabular mt-1">${h.horasResolucion} h</div>` : ''}
                    </td>
                    <td class="text-center">${construirBotonesAccionHallazgo(h)}</td>
                `;
                tbody.appendChild(tr);
            });
            actualizarBarraLoteHallazgos();
        }

        function verFotosHallazgoPorId(idHallazgo, cual = 'antes') {
            const h = datosHallazgosGlobal.find(x => x.idHallazgo === idHallazgo);
            if (!h) return;
            const lista = [];
            const titulos = [];
            let idxInicial = 0;

            if (h.fotoAntesUrl) {
                lista.push(h.fotoAntesUrl);
                titulos.push(`Evidencia ANTES — ${h.idHallazgo}`);
            }
            if (h.fotoDespuesUrl) {
                if (cual === 'despues') idxInicial = lista.length;
                lista.push(h.fotoDespuesUrl);
                titulos.push(`Evidencia DESPUÉS — ${h.idHallazgo}`);
            }
            if (!lista.length) return;

            if (window.PibrisaUI && typeof window.PibrisaUI.openPhotoViewer === 'function') {
                window.PibrisaUI.openPhotoViewer(lista, idxInicial, titulos[idxInicial] || `Evidencia — ${h.idHallazgo}`, {
                    icon: 'fas fa-images',
                    titles: titulos
                });
            }
        }

        async function eliminarHallazgoConfirm(idHallazgo) {
            if (!modoAdmin) return;
            const h = datosHallazgosGlobal.find(x => x.idHallazgo === idHallazgo || x.id === idHallazgo);
            const hid = (h && (h.id || h.idHallazgo)) || idHallazgo;

            const res = await Swal.fire({
                title: `¿Mover hallazgo ${idHallazgo} a la papelera?`,
                text: 'El hallazgo se moverá a la Papelera de Reciclaje y podrás restaurarlo cuando necesites.',
                icon: 'warning',
                showCancelButton: true,
                confirmButtonText: 'Sí, mover a papelera',
                cancelButtonText: 'Cancelar',
                confirmButtonColor: '#dc2626'
            });
            if (!res.isConfirmed) return;

            showLoading();
            try {
                await window.SUPERVISION_FB.moverHallazgoAPapelera(
                    hid,
                    (sesionActual && (sesionActual.displayName || sesionActual.supervisor)) || 'ADMINISTRADOR'
                );
                rawHallazgosTodosFB = rawHallazgosTodosFB.filter(x => x.idHallazgo !== hid && x.id !== hid);
                seleccionHallazgosIds.delete(String(hid));
                reconstruirDatasetDashboardDesdeSnapshots();
                hideLoading();
                Swal.fire({ icon: 'success', title: 'Hallazgo movido a la papelera', toast: true, position: 'top-end', showConfirmButton: false, timer: 1800 });
            } catch (e) {
                hideLoading();
                console.error(e);
                Swal.fire('Error', e.message || 'No se pudo mover el hallazgo a la papelera.', 'error');
            }
        }

        // =========================================================
        // COMPARTIR EVIDENCIA DE HALLAZGO COMO ARCHIVO DE IMAGEN
        // =========================================================

        function extraerDriveFileIdFoto(url) {
            const s = String(url || '').trim();
            if (!s) return '';
            const m = s.match(/\/file\/d\/([a-zA-Z0-9_-]{10,})/)
                || s.match(/\/d\/([a-zA-Z0-9_-]{10,})/)
                || s.match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
            return m ? m[1] : '';
        }

        function cargarImagenUrlComoDataUrl(url) {
            return new Promise((resolve) => {
                if (!url) { resolve(''); return; }
                if (url.startsWith('data:image/')) { resolve(url); return; }
                const fileId = extraerDriveFileIdFoto(url);
                const candidatos = fileId
                    ? [
                        `https://lh3.googleusercontent.com/d/${fileId}=w1200`,
                        `https://drive.google.com/thumbnail?id=${fileId}&sz=w1200`,
                        `https://lh3.googleusercontent.com/d/${fileId}=s1200`
                    ]
                    : [url];

                let idx = 0;
                const intentar = () => {
                    if (idx >= candidatos.length) { resolve(''); return; }
                    const srcActual = candidatos[idx++];
                    const img = new Image();
                    img.crossOrigin = 'anonymous';
                    img.referrerPolicy = 'no-referrer';
                    const timer = setTimeout(() => {
                        img.onload = null;
                        img.onerror = null;
                        intentar();
                    }, 9000);
                    img.onload = () => {
                        clearTimeout(timer);
                        try {
                            const maxDim = 1200;
                            let w = img.naturalWidth || img.width;
                            let h = img.naturalHeight || img.height;
                            if (!w || !h) { intentar(); return; }
                            if (w > maxDim || h > maxDim) {
                                const ratio = Math.min(maxDim / w, maxDim / h);
                                w = Math.round(w * ratio);
                                h = Math.round(h * ratio);
                            }
                            const canvas = document.createElement('canvas');
                            canvas.width = w;
                            canvas.height = h;
                            const ctx = canvas.getContext('2d');
                            ctx.drawImage(img, 0, 0, w, h);
                            const out = canvas.toDataURL('image/jpeg', 0.85);
                            canvas.width = 0;
                            canvas.height = 0;
                            resolve(out);
                        } catch (e) {
                            intentar();
                        }
                    };
                    img.onerror = () => {
                        clearTimeout(timer);
                        intentar();
                    };
                    img.src = srcActual;
                };
                intentar();
            });
        }

        async function obtenerFotosHallazgoBase64(proyecto, urls) {
            const limpias = Array.from(new Set((urls || []).filter(Boolean)));
            if (!limpias.length) return {};
            const resultado = {};

            // 1. Carga directa CORS desde el navegador (rápida y sin depender de token de Apps Script)
            const directResults = await Promise.all(
                limpias.map(async (u) => ({ url: u, dataUrl: await cargarImagenUrlComoDataUrl(u) }))
            );
            const faltantes = [];
            directResults.forEach(({ url, dataUrl }) => {
                if (dataUrl) resultado[url] = dataUrl;
                else faltantes.push(url);
            });

            // 2. Respaldo vía Apps Script solo para URLs que no permitieron CORS directo
            if (faltantes.length > 0 && typeof URL_SCRIPT_GOOGLE === 'string' && URL_SCRIPT_GOOGLE) {
                try {
                    const respImg = await fetch(URL_SCRIPT_GOOGLE, {
                        method: 'POST',
                        body: JSON.stringify({
                            action: 'obtenerFotosBase64',
                            proyecto: proyecto,
                            ...getAuthPayload(),
                            urls: faltantes
                        })
                    }).then(r => r.json());
                    if (respImg.status === 'success' && respImg.data && respImg.data.base64Map) {
                        Object.entries(respImg.data.base64Map).forEach(([k, v]) => {
                            if (v && !resultado[k]) resultado[k] = v;
                        });
                    }
                } catch (errImg) {
                    console.warn('No se pudieron descargar fotos de Drive vía respaldo:', errImg);
                }
            }
            return resultado;
        }

        function cargarImagenCanvas(src) {
            return new Promise((resolve, reject) => {
                const img = new Image();
                img.onload = () => resolve(img);
                img.onerror = reject;
                img.src = src;
            });
        }

        function envolverTextoCanvas(ctx, texto, maxWidth, maxLines = 3) {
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

        async function construirArchivoImagenHallazgo(h, proyecto, fotoAntesB64, fotoDespuesB64) {
            const esComparativo = Boolean(fotoAntesB64 && fotoDespuesB64);
            let imgAntes = null;
            let imgDespues = null;
            if (fotoAntesB64) { try { imgAntes = await cargarImagenCanvas(fotoAntesB64); } catch (e) {} }
            if (fotoDespuesB64) { try { imgDespues = await cargarImagenCanvas(fotoDespuesB64); } catch (e) {} }

            const W = esComparativo ? 1280 : 1080;
            const pad = 34;
            const headerH = 88;
            const footerH = h.accionCorrectiva ? 255 : 220;
            const bodyH = esComparativo
                ? 560
                : (imgAntes || imgDespues
                    ? Math.min(880, Math.max(460, Math.round((W - pad * 2) * ((imgAntes || imgDespues).height / (imgAntes || imgDespues).width))))
                    : 240);
            const H = headerH + bodyH + pad + footerH;

            const canvas = document.createElement('canvas');
            canvas.width = W;
            canvas.height = H;
            const ctx = canvas.getContext('2d');

            ctx.fillStyle = '#0f172a';
            ctx.fillRect(0, 0, W, H);

            // Encabezado
            ctx.fillStyle = '#1e293b';
            ctx.fillRect(0, 0, W, headerH);
            ctx.fillStyle = '#f8fafc';
            ctx.font = 'bold 28px "Segoe UI", Arial, sans-serif';
            ctx.fillText(esComparativo ? `ANTES VS. DESPUÉS · ${h.idHallazgo || ''}` : `EVIDENCIA DE HALLAZGO · ${h.idHallazgo || ''}`, pad, 42);
            ctx.fillStyle = '#94a3b8';
            ctx.font = '21px "Segoe UI", Arial, sans-serif';
            const ubicStr = [proyecto, h.ubicacion, h.subUbicacion].filter(Boolean).join(' · ');
            ctx.fillText(ubicStr.slice(0, 74), pad, 72);

            const badgeColor = h.estado === 'Cerrado' ? '#16a34a' : (h.prioridad === 'Crítica' ? '#dc2626' : '#d97706');
            const badgeText = h.estado === 'Cerrado' ? 'CERRADO' : (h.prioridad || 'Media').toUpperCase();
            ctx.font = 'bold 20px "Segoe UI", Arial, sans-serif';
            const bw = ctx.measureText(badgeText).width + 32;
            ctx.fillStyle = badgeColor;
            ctx.fillRect(W - pad - bw, 24, bw, 40);
            ctx.fillStyle = '#ffffff';
            ctx.fillText(badgeText, W - pad - bw + 16, 51);

            const boxY = headerH + 18;
            if (esComparativo) {
                const gap = 20;
                const colW = Math.floor((W - pad * 2 - gap) / 2);
                const drawPanel = (x, label, color, img) => {
                    ctx.fillStyle = '#1e293b';
                    ctx.fillRect(x, boxY, colW, bodyH);
                    ctx.fillStyle = color;
                    ctx.fillRect(x, boxY, colW, 42);
                    ctx.fillStyle = '#ffffff';
                    ctx.font = 'bold 20px "Segoe UI", Arial, sans-serif';
                    ctx.textAlign = 'center';
                    ctx.fillText(label, x + colW / 2, boxY + 28);
                    ctx.textAlign = 'left';
                    if (img) {
                        const availH = bodyH - 54;
                        const availW = colW - 16;
                        const scale = Math.min(availW / img.width, availH / img.height);
                        const dw = Math.round(img.width * scale);
                        const dh = Math.round(img.height * scale);
                        ctx.drawImage(img, x + 8 + Math.round((availW - dw) / 2), boxY + 48 + Math.round((availH - dh) / 2), dw, dh);
                    }
                };
                drawPanel(pad, 'EVIDENCIA ANTES', '#dc2626', imgAntes);
                drawPanel(pad + colW + gap, 'EVIDENCIA DESPUÉS', '#16a34a', imgDespues);
            } else {
                const boxW = W - pad * 2;
                ctx.fillStyle = '#1e293b';
                ctx.fillRect(pad, boxY, boxW, bodyH);
                const unicaImg = imgDespues || imgAntes;
                if (unicaImg) {
                    const scale = Math.min(boxW / unicaImg.width, bodyH / unicaImg.height);
                    const dw = Math.round(unicaImg.width * scale);
                    const dh = Math.round(unicaImg.height * scale);
                    ctx.drawImage(unicaImg, pad + Math.round((boxW - dw) / 2), boxY + Math.round((bodyH - dh) / 2), dw, dh);
                } else {
                    ctx.fillStyle = '#94a3b8';
                    ctx.font = '600 24px "Segoe UI", Arial, sans-serif';
                    ctx.textAlign = 'center';
                    ctx.fillText('Hallazgo sin fotografía adjunta', W / 2, boxY + bodyH / 2);
                    ctx.textAlign = 'left';
                }
            }

            const footY = boxY + bodyH + 18;
            ctx.fillStyle = '#1e293b';
            ctx.fillRect(0, footY, W, H - footY);

            ctx.fillStyle = '#60a5fa';
            ctx.font = 'bold 22px "Segoe UI", Arial, sans-serif';
            ctx.fillText(`ÁREA: ${(h.area || 'General').toUpperCase()}`, pad, footY + 36);

            ctx.fillStyle = '#f8fafc';
            ctx.font = 'bold 25px "Segoe UI", Arial, sans-serif';
            const qLines = envolverTextoCanvas(ctx, h.hallazgo || 'Hallazgo', W - pad * 2, 2);
            qLines.forEach((l, li) => ctx.fillText(l, pad, footY + 72 + li * 32));

            let ny = footY + 72 + qLines.length * 32 + 6;
            if (h.observacion) {
                ctx.fillStyle = '#cbd5e1';
                ctx.font = '20px "Segoe UI", Arial, sans-serif';
                const oLines = envolverTextoCanvas(ctx, `Detalle: ${h.observacion}`, W - pad * 2, 2);
                oLines.forEach((l, li) => ctx.fillText(l, pad, ny + li * 26));
                ny += oLines.length * 26 + 6;
            }
            if (h.accionCorrectiva) {
                ctx.fillStyle = '#4ade80';
                ctx.font = 'bold 20px "Segoe UI", Arial, sans-serif';
                const aLines = envolverTextoCanvas(ctx, `Corrección: ${h.accionCorrectiva}`, W - pad * 2, 2);
                aLines.forEach((l, li) => ctx.fillText(l, pad, ny + li * 26));
            }

            ctx.fillStyle = '#94a3b8';
            ctx.font = '19px "Segoe UI", Arial, sans-serif';
            const metaLine = `Estado: ${h.estado || 'Abierto'}  |  Prioridad: ${h.prioridad || 'Media'}  |  Límite: ${h.fechaLimite || 'Sin fecha'}`;
            ctx.fillText(metaLine.slice(0, 96), pad, H - 22);

            const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.88));
            const nombre = `${(h.idHallazgo || 'Hallazgo').replace(/[^a-zA-Z0-9_-]/g, '_')}_Evidencia.jpg`;
            return new File([blob], nombre, { type: 'image/jpeg' });
        }

        async function compartirImagenHallazgoPorId(idHallazgo) {
            const h = datosHallazgosGlobal.find(x => x.idHallazgo === idHallazgo);
            if (!h) return;
            const proyFiltro = document.getElementById('filtroProyecto').value;
            const proyecto = h.proyecto || (proyFiltro && proyFiltro !== 'TODOS' ? proyFiltro : 'Proyecto');

            showLoading();
            try {
                const urls = [];
                if (h.fotoAntesUrl) urls.push(h.fotoAntesUrl);
                if (h.fotoDespuesUrl) urls.push(h.fotoDespuesUrl);
                const base64Map = await obtenerFotosHallazgoBase64(proyecto, urls);
                const fotoAntesB64 = h.fotoAntesUrl ? (base64Map[h.fotoAntesUrl] || '') : '';
                const fotoDespuesB64 = h.fotoDespuesUrl ? (base64Map[h.fotoDespuesUrl] || '') : '';

                const file = await construirArchivoImagenHallazgo(h, proyecto, fotoAntesB64, fotoDespuesB64);
                hideLoading();

                if (navigator.canShare && navigator.canShare({ files: [file] })) {
                    await navigator.share({
                        files: [file],
                        title: `Evidencia ${h.idHallazgo || ''} — ${proyecto}`
                    });
                } else {
                    const url = URL.createObjectURL(file);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = file.name;
                    document.body.appendChild(a);
                    a.click();
                    document.body.removeChild(a);
                    setTimeout(() => URL.revokeObjectURL(url), 4000);
                    Swal.fire({
                        icon: 'success',
                        title: 'Imagen descargada',
                        text: 'La evidencia en imagen está lista para compartir por WhatsApp.',
                        toast: true, position: 'top-end', showConfirmButton: false, timer: 2800
                    });
                }
            } catch (err) {
                hideLoading();
                if (err && err.name !== 'AbortError') {
                    console.error(err);
                    Swal.fire('Error', 'No se pudo generar la imagen de evidencia.', 'error');
                }
            }
        }

        // =========================================================
        // PDF ANTES VS. DESPUÉS (VISTA PREVIA PDF.JS + DESCARGA)
        // =========================================================

        function verPDFHallazgoPorId(idHallazgo) {
            const h = datosHallazgosGlobal.find(x => x.idHallazgo === idHallazgo);
            if (h) generarPDFCierreHallazgo(h, 'preview');
        }

        function descargarPDFHallazgoPorId(idHallazgo) {
            const h = datosHallazgosGlobal.find(x => x.idHallazgo === idHallazgo);
            if (h) generarPDFCierreHallazgo(h, 'download');
        }

        async function renderizarPdfEnVisorModal(doc, titulo, nombreArchivo) {
            const body = document.getElementById('pdfModalBody');
            const titleEl = document.getElementById('modalPdfTitle');
            const btnDesc = document.getElementById('btnDescargarPdfModal');
            if (titleEl) titleEl.innerHTML = `<i class="fas fa-file-pdf me-2"></i>${escapeHtml(titulo)}`;
            pdfDescargaActualFn = () => doc.save(nombreArchivo);
            if (btnDesc) btnDesc.style.display = 'inline-flex';

            if (!body) return;
            body.innerHTML = '<div class="pdf-canvas-scroller" id="pdfCanvasScroller"><div class="text-white small p-4"><i class="fas fa-spinner fa-spin me-2"></i>Renderizando vista previa...</div></div>';
            modalPDF.show();

            if (window.pdfjsLib) {
                try {
                    window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.4.120/pdf.worker.min.js';
                    const pdfBytes = new Uint8Array(doc.output('arraybuffer'));
                    const pdfDoc = await window.pdfjsLib.getDocument({ data: pdfBytes }).promise;
                    const scroller = document.getElementById('pdfCanvasScroller');
                    if (!scroller) return;
                    scroller.innerHTML = '';

                    const maxW = Math.min(880, Math.max(320, window.innerWidth - 40));
                    for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
                        const page = await pdfDoc.getPage(pageNum);
                        const baseVp = page.getViewport({ scale: 1 });
                        const scale = (maxW / baseVp.width) * Math.min(window.devicePixelRatio || 1, 2);
                        const viewport = page.getViewport({ scale });

                        const canvas = document.createElement('canvas');
                        canvas.width = viewport.width;
                        canvas.height = viewport.height;
                        canvas.style.width = `${Math.round(maxW)}px`;
                        const ctx = canvas.getContext('2d');
                        await page.render({ canvasContext: ctx, viewport }).promise;
                        scroller.appendChild(canvas);
                    }
                    return;
                } catch (errPdf) {
                    console.warn('Error renderizando con pdf.js, usando visor alternativo:', errPdf);
                }
            }

            // Respaldo iframe blob URL
            const blobUrl = URL.createObjectURL(doc.output('blob'));
            body.innerHTML = '';
            const iframe = document.createElement('iframe');
            iframe.id = 'iframePDF';
            iframe.className = 'modal-pdf-iframe';
            iframe.src = blobUrl;
            body.appendChild(iframe);
        }

        async function generarPDFCierreHallazgo(h, modo = 'preview') {
            if (!window.jspdf || !window.jspdf.jsPDF) {
                Swal.fire('Cargando librería', 'Espera un momento mientras termina de cargar el generador de PDF.', 'info');
                return;
            }
            const proyFiltro = document.getElementById('filtroProyecto').value;
            const proyecto = h.proyecto || (proyFiltro && proyFiltro !== 'TODOS' ? proyFiltro : 'Proyecto');
            showLoading();

            try {
                const urlsDrive = [];
                if (h.fotoAntesUrl) urlsDrive.push(h.fotoAntesUrl);
                if (h.fotoDespuesUrl) urlsDrive.push(h.fotoDespuesUrl);

                const base64Map = await obtenerFotosHallazgoBase64(proyecto, urlsDrive);

                const { jsPDF } = window.jspdf;
                const doc = new jsPDF('p', 'pt', 'letter');
                const pageW = doc.internal.pageSize.width;
                const margin = 40;
                const contentW = pageW - margin * 2;
                let y = 40;

                // Encabezado ejecutivo
                doc.setFillColor(30, 41, 59);
                doc.roundedRect(margin, y, contentW, 56, 6, 6, 'F');
                doc.setTextColor(255, 255, 255);
                doc.setFont('helvetica', 'bold');
                doc.setFontSize(15);
                doc.text('COMPROBANTE DE SEGUIMIENTO DE HALLAZGO', margin + 16, y + 24);
                doc.setFont('helvetica', 'normal');
                doc.setFontSize(10);
                doc.text(`Pisos Brillantes  |  Proyecto: ${proyecto}`, margin + 16, y + 42);

                doc.setFont('helvetica', 'bold');
                doc.setFontSize(12);
                doc.text(h.idHallazgo || 'HAL', pageW - margin - 16, y + 25, { align: 'right' });
                doc.setFontSize(10);
                doc.text(`Estado: ${(h.estado || 'Abierto').toUpperCase()}`, pageW - margin - 16, y + 42, { align: 'right' });
                y += 72;

                // Ficha de metadatos
                doc.setTextColor(15, 23, 42);
                doc.autoTable({
                    startY: y,
                    margin: { left: margin, right: margin },
                    theme: 'grid',
                    styles: { fontSize: 9.5, cellPadding: 6, textColor: [30, 41, 59] },
                    headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
                    body: [
                        ['Ubicación', `${h.ubicacion || '—'}${h.subUbicacion ? ' / ' + h.subUbicacion : ''}`, 'Área', h.area || 'General'],
                        ['Reportado por', h.supervisor || '—', 'Fecha Detección', `${h.fechaCreacion || '—'} ${h.hora || ''}`.trim()],
                        ['Prioridad', h.prioridad || 'Media', 'Fecha Límite', h.fechaLimite || '—'],
                        ['Estado', h.estado || 'Abierto', 'Cierre / Tiempo', h.fechaCierre ? `${h.fechaCierre}${h.horasResolucion !== null ? ` (${h.horasResolucion} hrs)` : ''}` : 'Pendiente']
                    ],
                    columnStyles: {
                        0: { fontStyle: 'bold', fillColor: [248, 250, 252], cellWidth: 95 },
                        2: { fontStyle: 'bold', fillColor: [248, 250, 252], cellWidth: 105 }
                    }
                });
                y = doc.lastAutoTable.finalY + 14;

                // Descripción del hallazgo + Observación detallada
                doc.setTextColor(15, 23, 42);
                doc.setFont('helvetica', 'bold');
                doc.setFontSize(10.5);
                doc.text('Descripción del Hallazgo:', margin, y);
                y += 14;
                doc.setFont('helvetica', 'normal');
                doc.setFontSize(10);
                const hallazgoTexto = String(h.hallazgo || '—').trim();
                const descLines = doc.splitTextToSize(hallazgoTexto, contentW);
                doc.text(descLines, margin, y);
                y += descLines.length * 13 + 10;

                const obsTexto = String(h.observacion || h.observaciones || h.comentario || '').trim();
                doc.setFont('helvetica', 'bold');
                doc.setFontSize(9.5);
                const obsLines = doc.splitTextToSize(obsTexto || 'Sin observación adicional registrada.', contentW - 20);
                const obsBoxH = 22 + obsLines.length * 12.5 + 8;
                doc.setFillColor(248, 250, 252);
                doc.setDrawColor(203, 213, 225);
                doc.roundedRect(margin, y, contentW, obsBoxH, 4, 4, 'FD');
                doc.setTextColor(71, 85, 105);
                doc.text('Observación:', margin + 10, y + 14);
                doc.setFont('helvetica', 'normal');
                doc.setFontSize(9.5);
                doc.setTextColor(30, 41, 59);
                doc.text(obsLines, margin + 10, y + 28);
                y += obsBoxH + 14;

                // Comparativo visual Antes vs. Después (con proporción preservada)
                const fotoAntesB64 = h.fotoAntesUrl ? (base64Map[h.fotoAntesUrl] || '') : '';
                const fotoDespuesB64 = h.fotoDespuesUrl ? (base64Map[h.fotoDespuesUrl] || '') : '';
                const obtenerDimImg = async (src) => {
                    if (!src) return null;
                    try {
                        const im = await cargarImagenCanvas(src);
                        return { w: im.naturalWidth || im.width || 1, h: im.naturalHeight || im.height || 1 };
                    } catch (e) { return null; }
                };
                const [dimAntes, dimDespues] = await Promise.all([
                    obtenerDimImg(fotoAntesB64),
                    obtenerDimImg(fotoDespuesB64)
                ]);

                const pageH = doc.internal.pageSize.height;
                const colGap = 16;
                const colW = (contentW - colGap) / 2;
                const maxAvailForEvidence = Math.max(150, Math.min(215, pageH - y - 125));
                const imgBoxH = maxAvailForEvidence;

                const drawEvidencePanel = (x, label, colorRgb, base64Src, dims) => {
                    doc.setDrawColor(203, 213, 225);
                    doc.setFillColor(248, 250, 252);
                    doc.roundedRect(x, y, colW, imgBoxH + 26, 5, 5, 'FD');

                    doc.setFillColor(colorRgb[0], colorRgb[1], colorRgb[2]);
                    doc.rect(x, y, colW, 24, 'F');
                    doc.setTextColor(255, 255, 255);
                    doc.setFont('helvetica', 'bold');
                    doc.setFontSize(10);
                    doc.text(label, x + colW / 2, y + 16, { align: 'center' });

                    if (base64Src) {
                        try {
                            const fmt = base64Src.includes('image/png') ? 'PNG' : 'JPEG';
                            const boxX = x + 8;
                            const boxY = y + 32;
                            const availW = colW - 16;
                            const availH = imgBoxH - 12;
                            let drawW = availW;
                            let drawH = availH;
                            if (dims && dims.w > 0 && dims.h > 0) {
                                const scale = Math.min(availW / dims.w, availH / dims.h);
                                drawW = dims.w * scale;
                                drawH = dims.h * scale;
                            }
                            const drawX = boxX + (availW - drawW) / 2;
                            const drawY = boxY + (availH - drawH) / 2;
                            doc.addImage(base64Src, fmt, drawX, drawY, drawW, drawH, undefined, 'FAST');
                        } catch (e) {
                            doc.setTextColor(100, 116, 139);
                            doc.setFont('helvetica', 'normal');
                            doc.text('No se pudo incrustar la imagen', x + colW / 2, y + 32 + imgBoxH / 2, { align: 'center' });
                        }
                    } else {
                        doc.setTextColor(100, 116, 139);
                        doc.setFont('helvetica', 'normal');
                        doc.setFontSize(9.5);
                        doc.text('Sin fotografía registrada', x + colW / 2, y + 32 + imgBoxH / 2, { align: 'center' });
                    }
                };

                drawEvidencePanel(margin, 'EVIDENCIA ANTES', [220, 38, 38], fotoAntesB64, dimAntes);
                drawEvidencePanel(margin + colW + colGap, 'EVIDENCIA DESPUÉS (CIERRE)', [22, 163, 74], fotoDespuesB64, dimDespues);
                y += imgBoxH + 42;

                // Acción correctiva
                doc.setTextColor(15, 23, 42);
                doc.setFont('helvetica', 'bold');
                doc.setFontSize(10.5);
                doc.text('Acción Correctiva Realizada:', margin, y);
                y += 14;
                doc.setFont('helvetica', 'normal');
                doc.setFontSize(10);
                const accLines = doc.splitTextToSize(h.accionCorrectiva || 'Pendiente de documentar.', contentW);
                doc.text(accLines, margin, y);

                // Pie de página
                doc.setDrawColor(226, 232, 240);
                doc.line(margin, pageH - 36, pageW - margin, pageH - 36);
                doc.setFontSize(8.5);
                doc.setTextColor(100, 116, 139);
                doc.text(`Generado desde Sistema de Gestión Pisos Brillantes · ${new Date().toLocaleDateString('es-ES')}`, margin, pageH - 22);
                doc.text(h.idHallazgo || '', pageW - margin, pageH - 22, { align: 'right' });

                const nombreArchivo = `${h.idHallazgo || 'Hallazgo'}_Antes_Despues_${proyecto.replace(/\s+/g, '_')}.pdf`;
                hideLoading();

                if (modo === 'download') {
                    doc.save(nombreArchivo);
                } else {
                    await renderizarPdfEnVisorModal(doc, `Comprobante Antes vs. Después — ${h.idHallazgo || ''}`, nombreArchivo);
                }
            } catch (err) {
                hideLoading();
                console.error(err);
                Swal.fire('Error', 'No se pudo generar el PDF comparativo.', 'error');
            }
        }

        // =========================================================
        // MAPA DE SUPERVISIONES Y ESTADÍSTICAS DE TIEMPOS (SOLO ADMIN)
        // =========================================================
        let mapaLeaflet = null;
        let mapaMarkersLayer = null;
        let mapaBaseLayers = null;
        let mapaTipoVista = 'calles'; // 'calles' | 'satelite'
        let mapaMarkersById = new Map();
        let mapaColorModo = 'score'; // 'score' | 'supervisor'
        let chartDuracionSup = null;
        let sigChartDuracionSup = '';
        let politicaGpsDashActual = { gpsObligatorio: false, geocercaObligatoria: false, updatedBy: '' };
        let reporteFocusedMapaId = '';

        const MAPA_SUP_PALETTE = [
            '#2563eb', '#16a34a', '#d97706', '#dc2626', '#7c3aed',
            '#0891b2', '#db2777', '#059669', '#ea580c', '#4f46e5',
            '#0d9488', '#b45309'
        ];

        function formatearDuracionMinutos(min) {
            if (min === null || min === undefined || !Number.isFinite(Number(min))) return '—';
            const m = Number(min);
            if (m < 1) return '< 1 min';
            if (m < 60) return `${Math.round(m)} min`;
            const h = Math.floor(m / 60);
            const r = Math.round(m % 60);
            return r > 0 ? `${h}h ${r}m` : `${h}h`;
        }

        function calcularDistanciaMetros(lat1, lng1, lat2, lng2) {
            const vals = [lat1, lng1, lat2, lng2].map(Number);
            if (vals.some(v => !Number.isFinite(v))) return null;
            const R = 6371000;
            const toRad = (d) => (d * Math.PI) / 180;
            const dLat = toRad(vals[2] - vals[0]);
            const dLng = toRad(vals[3] - vals[1]);
            const a = Math.sin(dLat / 2) ** 2 +
                Math.cos(toRad(vals[0])) * Math.cos(toRad(vals[2])) * Math.sin(dLng / 2) ** 2;
            return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
        }

        function tieneGpsValido(rep) {
            if (!rep) return false;
            const lat = Number(rep.gpsLat);
            const lng = Number(rep.gpsLng);
            return rep.gpsLat !== null && rep.gpsLat !== undefined &&
                rep.gpsLng !== null && rep.gpsLng !== undefined &&
                Number.isFinite(lat) && Number.isFinite(lng) &&
                lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180 &&
                !(lat === 0 && lng === 0);
        }

        function obtenerColorSupervisorMapa(nombre) {
            const s = String(nombre || '').trim().toLowerCase();
            let hash = 0;
            for (let i = 0; i < s.length; i++) hash = ((hash << 5) - hash) + s.charCodeAt(i);
            return MAPA_SUP_PALETTE[Math.abs(hash) % MAPA_SUP_PALETTE.length];
        }

        function obtenerColorPinReporte(rep) {
            if (mapaColorModo === 'supervisor') {
                return obtenerColorSupervisorMapa(rep.supervisor);
            }
            const p = rep.puntaje !== null && rep.puntaje !== undefined && !isNaN(Number(rep.puntaje)) ? Number(rep.puntaje) : null;
            if (p === null) return '#2563eb';
            if (p >= 90) return '#16a34a';
            if (p >= 75) return '#d97706';
            return '#dc2626';
        }

        function puedeGestionarGeocercaDashboard() {
            if (!modoAdmin || !sesionActual) return false;
            if (esJeancarloSuperAdmin()) return true;
            if (window.SUPERVISION_FB && typeof window.SUPERVISION_FB.obtenerPermisosAdminParaUsuario === 'function') {
                const perms = window.SUPERVISION_FB.obtenerPermisosAdminParaUsuario(sesionActual.email || '', sesionActual.role || '');
                return Boolean(perms && perms.adminTab);
            }
            return false;
        }

        function actualizarVisibilidadGeocercaDashboard() {
            const card = document.getElementById('mapaPolicyCard');
            const grid = document.getElementById('mapaKpiGrid');
            const permitido = puedeGestionarGeocercaDashboard();
            if (card) card.style.display = permitido ? '' : 'none';
            if (grid) grid.classList.toggle('is-3-cols', !permitido);
        }

        function pintarPoliticaGpsDashboardUI(pol, cargando = false) {
            actualizarVisibilidadGeocercaDashboard();
            const estadoEl = document.getElementById('mapaKpiPoliticaEstado');
            const subEl = document.getElementById('mapaKpiPoliticaSub');
            const btnEl = document.getElementById('btnTogglePoliticaGpsDash');
            const activo = Boolean(pol && pol.geocercaObligatoria);

            if (estadoEl) {
                estadoEl.textContent = cargando ? 'Guardando...' : (activo ? 'Activada' : 'Desactivada');
                estadoEl.classList.remove('kpi-ok', 'kpi-warn', 'kpi-danger');
                if (!cargando) estadoEl.classList.add(activo ? 'kpi-ok' : 'kpi-warn');
            }
            if (subEl) {
                if (activo) {
                    subEl.textContent = pol && pol.updatedBy
                        ? `Exigida en sitios con geocerca · Por ${pol.updatedBy}`
                        : 'Exigida al iniciar y enviar en sitios con geocerca';
                } else {
                    subEl.textContent = 'Sin bloqueo · Solo registra ubicación y distancia';
                }
            }
            if (btnEl) {
                btnEl.disabled = Boolean(cargando);
                btnEl.textContent = activo ? 'Desactivar' : 'Activar';
                btnEl.className = activo
                    ? 'btn btn-sm btn-outline-danger fw-semibold'
                    : 'btn btn-sm btn-success fw-semibold';
            }
        }

        async function sincronizarPoliticaGpsDashboard(forzarRed = false) {
            if (!modoAdmin || !window.SUPERVISION_FB || typeof window.SUPERVISION_FB.obtenerPoliticaGps !== 'function') return;
            try {
                if (!esJeancarloSuperAdmin() && typeof window.SUPERVISION_FB.obtenerPermisosAdmins === 'function') {
                    await window.SUPERVISION_FB.obtenerPermisosAdmins(forzarRed);
                    const proyectosLive = window.SUPERVISION_AUTH ? window.SUPERVISION_AUTH.getCachedProyectos() : [];
                    poblarSelectProyectosDashboard(proyectosLive);
                    if (rawDatasetMes || rawReportesAnioFB.length || rawHallazgosTodosFB.length) {
                        reconstruirDatasetDashboardDesdeSnapshots();
                    }
                }
                actualizarVisibilidadGeocercaDashboard();
                if (!puedeGestionarGeocercaDashboard()) return;
                const pol = await window.SUPERVISION_FB.obtenerPoliticaGps(forzarRed);
                politicaGpsDashActual = pol || { gpsObligatorio: false, geocercaObligatoria: false, updatedBy: '' };
                pintarPoliticaGpsDashboardUI(politicaGpsDashActual, false);
            } catch (e) {}
        }

        async function togglePoliticaGpsDesdeDashboard() {
            if (!puedeGestionarGeocercaDashboard() || !window.SUPERVISION_FB || typeof window.SUPERVISION_FB.guardarPoliticaGps !== 'function') {
                Swal.fire('Acceso restringido', 'No tienes permiso para activar o desactivar la geocerca obligatoria.', 'warning');
                return;
            }
            const nuevoEstado = !Boolean(politicaGpsDashActual && politicaGpsDashActual.geocercaObligatoria);
            const conf = await Swal.fire({
                icon: 'question',
                title: nuevoEstado ? '¿Activar geocerca obligatoria?' : '¿Desactivar geocerca obligatoria?',
                html: nuevoEstado
                    ? 'A partir de este momento, los supervisores <strong>deberán estar dentro de la geocerca</strong> del sitio para iniciar y enviar sus reportes. Si un sitio no tiene geocerca configurada, funcionará sin bloqueo.'
                    : 'Se dejará de bloquear el reporte fuera de la geocerca. El sistema continuará registrando la ubicación y duración de cada visita cuando esté disponible.',
                showCancelButton: true,
                confirmButtonText: nuevoEstado ? 'Sí, activar geocerca' : 'Sí, desactivar',
                cancelButtonText: 'Cancelar',
                confirmButtonColor: nuevoEstado ? '#16a34a' : '#dc2626'
            });
            if (!conf.isConfirmed) return;

            pintarPoliticaGpsDashboardUI({ gpsObligatorio: false, geocercaObligatoria: nuevoEstado }, true);
            try {
                const actor = (sesionActual && (sesionActual.displayName || sesionActual.supervisor || sesionActual.email)) || 'Administrador';
                politicaGpsDashActual = await window.SUPERVISION_FB.guardarPoliticaGps({
                    gpsObligatorio: false,
                    geocercaObligatoria: nuevoEstado
                }, actor);
                pintarPoliticaGpsDashboardUI(politicaGpsDashActual, false);
                Swal.fire({
                    icon: 'success',
                    title: nuevoEstado ? 'Geocerca obligatoria activada' : 'Geocerca obligatoria desactivada',
                    toast: true, position: 'top-end', showConfirmButton: false, timer: 2400
                });
            } catch (err) {
                console.error('Error guardando política de geocerca:', err);
                pintarPoliticaGpsDashboardUI(politicaGpsDashActual, false);
                Swal.fire('Error', err?.message || 'No se pudo actualizar la configuración de geocerca obligatoria.', 'error');
            }
        }

        function cambiarModoColorMapa(modo) {
            mapaColorModo = modo === 'supervisor' ? 'supervisor' : 'score';
            document.getElementById('btnMapaColorScore')?.classList.toggle('active', mapaColorModo === 'score');
            document.getElementById('btnMapaColorSup')?.classList.toggle('active', mapaColorModo === 'supervisor');
            renderizarMarcadoresMapa();
        }

        function cambiarTipoMapa(tipo) {
            const nuevoTipo = tipo === 'satelite' ? 'satelite' : 'calles';
            mapaTipoVista = nuevoTipo;
            document.getElementById('btnMapaCapaCalles')?.classList.toggle('active', nuevoTipo === 'calles');
            document.getElementById('btnMapaCapaSatelite')?.classList.toggle('active', nuevoTipo === 'satelite');
            document.getElementById('mapaStageWrap')?.classList.toggle('is-satellite', nuevoTipo === 'satelite');

            if (!mapaLeaflet || !mapaBaseLayers) return;
            Object.entries(mapaBaseLayers).forEach(([key, layer]) => {
                if (key === nuevoTipo) {
                    if (!mapaLeaflet.hasLayer(layer)) layer.addTo(mapaLeaflet);
                } else if (mapaLeaflet.hasLayer(layer)) {
                    mapaLeaflet.removeLayer(layer);
                }
            });
        }

        function onKeydownMapaFullscreen(ev) {
            if (ev.key === 'Escape') {
                const split = document.getElementById('mapaSplitRow');
                if (split && split.classList.contains('is-fullscreen-map')) {
                    alternarExpandirMapa(false);
                }
            }
        }

        function alternarExpandirMapa(forzarEstado) {
            const split = document.getElementById('mapaSplitRow');
            const wrap = document.getElementById('mapaStageWrap');
            const icon = document.getElementById('iconMapaExpandir');
            const btn = document.getElementById('btnMapaExpandir');
            if (!wrap) return;

            const actualmenteExpandido = split ? split.classList.contains('is-fullscreen-map') : wrap.classList.contains('is-expanded');
            const expanded = (typeof forzarEstado === 'boolean') ? forzarEstado : !actualmenteExpandido;

            if (split) {
                split.classList.toggle('is-fullscreen-map', expanded);
            }
            wrap.classList.toggle('is-expanded', expanded);
            document.body.classList.toggle('mapa-fullscreen-open', expanded);

            if (expanded) {
                document.addEventListener('keydown', onKeydownMapaFullscreen);
            } else {
                document.removeEventListener('keydown', onKeydownMapaFullscreen);
            }

            if (icon) {
                icon.className = expanded ? 'fas fa-compress' : 'fas fa-expand';
            }
            if (btn) {
                const txt = expanded ? 'Salir de pantalla completa (Esc)' : 'Ampliar vista del mapa';
                btn.title = txt;
                btn.setAttribute('aria-label', txt);
            }
            if (mapaLeaflet) {
                setTimeout(() => mapaLeaflet.invalidateSize({ animate: false }), 80);
                setTimeout(() => mapaLeaflet.invalidateSize({ animate: false }), 260);
            }
        }

        let mapaVistaModo = 'todos'; // 'todos' | 'ruta'
        let mapaRutaLayer = null;
        let mapaGeocercaLayer = null;
        let mapaReportesById = new Map();
        let mapaRutaSupActual = '';
        let mapaRutaFechaActual = '';

        function obtenerFechaIsoReporte(rep) {
            if (!rep) return '';
            const iso = String(rep.fechaIso || '').trim();
            if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
            return normalizarFechaClave(rep.fecha || '');
        }

        function obtenerMinutosHoraReporte(rep) {
            const raw = String((rep && (rep.horaInicio || rep.hora || rep.gpsCapturadoEn)) || '').trim();
            const m = raw.match(/(\d{1,2}):(\d{2})/);
            if (!m) return 99999;
            return (parseInt(m[1], 10) || 0) * 60 + (parseInt(m[2], 10) || 0);
        }

        function formatearFechaIsoBonita(iso) {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ''))) return iso || '—';
            const [y, m, d] = iso.split('-');
            return `${d}/${m}/${y}`;
        }

        function obtenerReportesBaseRutaDia() {
            const proyFiltro = document.getElementById('filtroProyecto')?.value || 'TODOS';
            const norm = v => String(v || '').trim().toLowerCase();
            const base = (rawDatasetMes && Array.isArray(rawDatasetMes.listaReportes))
                ? rawDatasetMes.listaReportes
                : (Array.isArray(datosTablaGlobal) ? datosTablaGlobal : []);
            return base.filter(r => proyFiltro === 'TODOS' || norm(r.proyecto) === norm(proyFiltro));
        }

        function inicializarMapaLeafletSiFalta() {
            if (mapaLeaflet || typeof L === 'undefined') return;
            const el = document.getElementById('mapaSupervisionesCanvas');
            if (!el) return;
            // Centro inicial en Honduras, sin barra de texto inferior y con zoom estilo Google Maps
            mapaLeaflet = L.map(el, {
                center: [14.514168, -87.652372],
                zoom: 7,
                zoomControl: false,
                attributionControl: false,
                scrollWheelZoom: true
            });
            L.control.zoom({ position: 'bottomright' }).addTo(mapaLeaflet);

            const capaCalles = L.tileLayer('https://maps.geoapify.com/v1/tile/osm-bright/{z}/{x}/{y}.png?apiKey=8583cb8c813242e8b1c1832272d20839', {
                maxZoom: 20,
                detectRetina: true
            });
            const capaCallesGrupo = L.layerGroup([capaCalles]);
            let fallbackActivado = false;
            capaCalles.on('tileerror', function () {
                if (fallbackActivado || !mapaLeaflet) return;
                fallbackActivado = true;
                try { capaCallesGrupo.removeLayer(capaCalles); } catch (e) {}
                L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', {
                    subdomains: 'abcd',
                    maxZoom: 20
                }).addTo(capaCallesGrupo);
            });

            // Vista Satélite Híbrida (imágenes aéreas + etiquetas de calles y lugares)
            const capaSateliteGrupo = L.layerGroup([
                L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
                    maxZoom: 19
                }),
                L.tileLayer('https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}', {
                    maxZoom: 19,
                    opacity: 0.9
                }),
                L.tileLayer('https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', {
                    maxZoom: 19
                })
            ]);

            mapaBaseLayers = {
                calles: capaCallesGrupo,
                satelite: capaSateliteGrupo
            };
            cambiarTipoMapa(mapaTipoVista);
            mapaGeocercaLayer = L.layerGroup().addTo(mapaLeaflet);
            mapaRutaLayer = L.layerGroup().addTo(mapaLeaflet);
            mapaMarkersLayer = L.layerGroup().addTo(mapaLeaflet);
        }

        function formatearDistanciaGeo(metros) {
            const n = Number(metros);
            if (!Number.isFinite(n)) return '—';
            return n >= 1000 ? `${(n / 1000).toFixed(2)} km` : `${Math.round(n)} m`;
        }

        function evaluarEstadoGeocercaReporte(rep) {
            if (!rep) return null;
            const tieneRadio = Number.isFinite(Number(rep.geocercaRadioM)) && Number(rep.geocercaRadioM) > 0;
            const tieneEval = typeof rep.geocercaFinOk === 'boolean' || typeof rep.geocercaInicioOk === 'boolean';
            if (!tieneRadio && !tieneEval) return null;
            const inicioOk = typeof rep.geocercaInicioOk === 'boolean' ? rep.geocercaInicioOk : null;
            const finOk = typeof rep.geocercaFinOk === 'boolean' ? rep.geocercaFinOk : null;
            const todoOk = (inicioOk !== false) && (finOk !== false);
            return {
                radioM: tieneRadio ? Math.round(Number(rep.geocercaRadioM)) : null,
                nivel: String(rep.geocercaNivel || ''),
                nombre: String(rep.geocercaNombre || ''),
                inicioOk,
                inicioDistM: Number.isFinite(Number(rep.geocercaInicioDistM)) ? Math.round(Number(rep.geocercaInicioDistM)) : null,
                finOk,
                finDistM: Number.isFinite(Number(rep.geocercaFinDistM)) ? Math.round(Number(rep.geocercaFinDistM)) : null,
                lat: Number.isFinite(Number(rep.geocercaLat)) ? Number(rep.geocercaLat) : null,
                lng: Number.isFinite(Number(rep.geocercaLng)) ? Number(rep.geocercaLng) : null,
                todoOk
            };
        }

        function construirChipGeocercaMapa(rep) {
            const geo = evaluarEstadoGeocercaReporte(rep);
            if (!geo) return '';
            const cls = geo.todoOk ? 'geo-ok' : 'geo-warn';
            const ico = geo.todoOk ? 'fa-shield-alt' : 'fa-exclamation-triangle';
            const distRef = geo.finDistM !== null ? formatearDistanciaGeo(geo.finDistM) : (geo.inicioDistM !== null ? formatearDistanciaGeo(geo.inicioDistM) : '');
            const lbl = geo.todoOk
                ? `En sitio${distRef ? ` (${distRef})` : ''}`
                : `Fuera geocerca${distRef ? ` (${distRef})` : ''}`;
            const title = `Geocerca ${geo.radioM ? geo.radioM + ' m' : ''}${geo.inicioDistM !== null ? ` · Inicio: ${formatearDistanciaGeo(geo.inicioDistM)}` : ''}${geo.finDistM !== null ? ` · Envío: ${formatearDistanciaGeo(geo.finDistM)}` : ''}`;
            return `<span class="mapa-meta-chip ${cls}" title="${escapeHtml(title)}"><i class="fas ${ico}"></i>${escapeHtml(lbl)}</span>`;
        }

        function mostrarGeocercaEnMapa(rep) {
            if (!mapaLeaflet || !mapaGeocercaLayer) return;
            mapaGeocercaLayer.clearLayers();
            if (!rep) return;

            const geo = evaluarEstadoGeocercaReporte(rep);
            if (geo && geo.lat !== null && geo.lng !== null && geo.radioM) {
                const color = geo.todoOk ? '#16a34a' : '#dc2626';
                L.circle([geo.lat, geo.lng], {
                    radius: geo.radioM,
                    color,
                    weight: 2,
                    dashArray: '6, 5',
                    fillColor: color,
                    fillOpacity: 0.14
                }).addTo(mapaGeocercaLayer);

                L.circleMarker([geo.lat, geo.lng], {
                    radius: 4.5,
                    color: '#ffffff',
                    weight: 2,
                    fillColor: color,
                    fillOpacity: 1
                }).bindTooltip(`Centro geocerca (${geo.radioM} m)`, { direction: 'top' }).addTo(mapaGeocercaLayer);
            }

            // Mostrar también punto de inicio del reporte si existe y se distingue del punto de envío
            const tieneIni = Number.isFinite(Number(rep.gpsInicioLat)) && Number.isFinite(Number(rep.gpsInicioLng));
            if (tieneIni && tieneGpsValido(rep)) {
                const d = calcularDistanciaMetros(rep.gpsInicioLat, rep.gpsInicioLng, rep.gpsLat, rep.gpsLng);
                if (d !== null && d >= 5) {
                    const pIni = [Number(rep.gpsInicioLat), Number(rep.gpsInicioLng)];
                    const pFin = [Number(rep.gpsLat), Number(rep.gpsLng)];
                    L.polyline([pIni, pFin], {
                        color: '#0ea5e9',
                        weight: 2.5,
                        opacity: 0.85,
                        dashArray: '4, 6'
                    }).addTo(mapaGeocercaLayer);
                    L.circleMarker(pIni, {
                        radius: 6,
                        color: '#ffffff',
                        weight: 2,
                        fillColor: '#16a34a',
                        fillOpacity: 1
                    }).bindTooltip(`Inicio de supervisión (${formatearDistanciaGeo(d)} hasta envío)`, { direction: 'top' }).addTo(mapaGeocercaLayer);
                }
            }
        }

        function ajustarVistaMapa() {
            if (!mapaLeaflet) return;
            const puntos = [];
            mapaMarkersById.forEach(m => {
                const ll = m.getLatLng();
                if (ll) puntos.push([ll.lat, ll.lng]);
            });
            if (puntos.length === 1) {
                mapaLeaflet.setView(puntos[0], 16, { animate: true });
            } else if (puntos.length > 1) {
                mapaLeaflet.fitBounds(puntos, { padding: [42, 42], maxZoom: 16, animate: true });
            } else {
                mapaLeaflet.setView([14.8, -87.4], 7, { animate: true });
            }
        }

        function enfocarReporteEnMapa(reporteId) {
            if (!reporteId || !mapaLeaflet) return;
            const rid = String(reporteId);
            const marker = mapaMarkersById.get(rid);
            if (!marker) return;
            reporteFocusedMapaId = rid;
            document.querySelectorAll('.mapa-report-item').forEach(el => {
                el.classList.toggle('is-focused', el.getAttribute('data-rep-id') === reporteFocusedMapaId);
            });
            const repObj = mapaReportesById.get(rid);
            if (repObj) mostrarGeocercaEnMapa(repObj);
            const ll = marker.getLatLng();
            if (ll) {
                mapaLeaflet.flyTo([ll.lat, ll.lng], 17, { duration: 0.65 });
                setTimeout(() => marker.openPopup(), 350);
            }
        }

        function crearPinHtmlMapa(rep, color, pasoNum = null) {
            const iniciales = String(rep.supervisor || '?').trim().split(/\s+/).slice(0, 2).map(p => p[0] || '').join('').toUpperCase() || 'S';
            const fotoUrl = obtenerFotoSupAdmin(rep.supervisor);
            const innerMedia = fotoUrl
                ? `<span class="mapa-pin-photo-wrap"><img src="${escapeHtml(fotoUrl)}" alt="${escapeHtml(rep.supervisor || '')}" referrerpolicy="no-referrer" onerror="this.parentElement.outerHTML='<span class=&quot;mapa-pin-initials&quot;>${escapeHtml(iniciales)}</span>';"></span>`
                : `<span class="mapa-pin-initials">${escapeHtml(iniciales)}</span>`;
            const stepBadge = (pasoNum !== null && pasoNum !== undefined)
                ? `<span class="mapa-pin-step-badge">${pasoNum}</span>`
                : '';

            return `
                <div class="mapa-pin-teardrop">
                    <svg viewBox="0 0 32 42" width="32" height="42" aria-hidden="true">
                        <ellipse cx="16" cy="39.5" rx="6.5" ry="2.2" fill="rgba(15, 23, 42, 0.28)"/>
                        <path d="M16 1.5C8.54 1.5 2.5 7.54 2.5 15c0 9.65 11.44 21.17 12.75 22.46a1.08 1.08 0 0 0 1.5 0C18.06 36.17 29.5 24.65 29.5 15 29.5 7.54 23.46 1.5 16 1.5z" fill="${color}" stroke="#ffffff" stroke-width="2.4"/>
                    </svg>
                    ${innerMedia}
                    ${stepBadge}
                </div>
            `;
        }

        function construirPopupHtmlMapa(rep, pasoNum = null) {
            const esc = escapeHtml;
            const proy = esc(rep.proyecto || 'Sin proyecto');
            const ubic = esc([rep.ubicacion, rep.subUbicacion].filter(Boolean).join(' · ') || 'Sin ubicación');
            const supRaw = String(rep.supervisor || 'Sin supervisor').trim();
            const supHtml = renderSupAdminHtml(supRaw, { size: 'xs', nameHtml: `<strong>${esc(supRaw)}</strong>` });
            const fechaIso = obtenerFechaIsoReporte(rep);
            const fecha = esc(rep.fecha || formatearFechaIsoBonita(fechaIso) || '—');
            const horario = rep.horaInicio && rep.hora
                ? `${esc(rep.horaInicio.slice(0, 5))} → ${esc(rep.hora.slice(0, 5))}`
                : esc((rep.hora || rep.gpsCapturadoEn || '—').slice(0, 5));
            const durTxt = formatearDuracionMinutos(rep.duracionMinutos);
            const scoreTxt = (rep.puntaje !== null && rep.puntaje !== undefined && !isNaN(Number(rep.puntaje)))
                ? `${Number(rep.puntaje).toFixed(1)}%`
                : '—';
            const precTxt = (rep.gpsPrecisionM !== null && rep.gpsPrecisionM !== undefined && Number.isFinite(Number(rep.gpsPrecisionM)))
                ? `±${Math.round(Number(rep.gpsPrecisionM))} m`
                : '—';
            const tieneGpsInicio = rep.gpsInicioLat !== undefined && rep.gpsInicioLat !== null && rep.gpsInicioLng !== undefined && rep.gpsInicioLng !== null && Number.isFinite(Number(rep.gpsInicioLat)) && Number.isFinite(Number(rep.gpsInicioLng));
            const distM = tieneGpsInicio
                ? calcularDistanciaMetros(rep.gpsInicioLat, rep.gpsInicioLng, rep.gpsLat, rep.gpsLng)
                : null;
            const distTxt = distM !== null ? (distM >= 1000 ? `${(distM / 1000).toFixed(2)} km` : `${distM} m`) : '';
            const safeUrl = String(rep.url || '').trim();
            const mapsHref = `https://www.google.com/maps?q=${encodeURIComponent(`${rep.gpsLat},${rep.gpsLng}`)}`;
            const mapsInicioHref = tieneGpsInicio
                ? `https://www.google.com/maps?q=${encodeURIComponent(`${rep.gpsInicioLat},${rep.gpsInicioLng}`)}`
                : '';
            const pasoPrefix = pasoNum ? `<span class="badge bg-primary me-1">#${pasoNum}</span>` : '';
            const supJs = supRaw.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
            const fechaJs = fechaIso.replace(/'/g, "\\'");
            const btnRutaDia = (mapaVistaModo !== 'ruta' && supRaw && fechaIso)
                ? `<button type="button" class="mapa-popup-btn-route" onclick="verRutaDiaDesdeReporte('${supJs}', '${fechaJs}')"><i class="fas fa-route"></i><span>Ver ruta completa de este día</span></button>`
                : '';
            const gpsPuntosHtml = tieneGpsInicio
                ? `<div style="font-size:0.72rem; color:#475569; margin:0 0 7px; display:flex; flex-wrap:wrap; gap:6px; align-items:center;">
                        <span><i class="fas fa-play-circle text-success me-1"></i><a href="${mapsInicioHref}" target="_blank" rel="noopener noreferrer" style="color:inherit; text-decoration:underline;">Inicio</a></span>
                        <span>·</span>
                        <span><i class="fas fa-paper-plane text-primary me-1"></i><a href="${mapsHref}" target="_blank" rel="noopener noreferrer" style="color:inherit; text-decoration:underline;">Envío</a></span>
                        ${distTxt ? `<span>(${distTxt})</span>` : ''}
                   </div>`
                : '';

            const geoInfo = evaluarEstadoGeocercaReporte(rep);
            let geoPopupHtml = '';
            if (geoInfo) {
                const nivelLbl = geoInfo.nivel === 'sububicacion' ? 'Sub-ubicación' : (geoInfo.nivel === 'ubicacion' ? 'Ubicación' : 'Proyecto');
                const iniSeg = geoInfo.inicioOk !== null
                    ? `Inicio: <strong class="${geoInfo.inicioOk ? 'text-success' : 'text-danger'}">${geoInfo.inicioOk ? '✓' : '⚠'} ${formatearDistanciaGeo(geoInfo.inicioDistM)}</strong>`
                    : '';
                const finSeg = geoInfo.finOk !== null
                    ? `Envío: <strong class="${geoInfo.finOk ? 'text-success' : 'text-danger'}">${geoInfo.finOk ? '✓' : '⚠'} ${formatearDistanciaGeo(geoInfo.finDistM)}</strong>`
                    : '';
                const detalleSeg = [iniSeg, finSeg].filter(Boolean).join(' · ');
                geoPopupHtml = `
                    <div class="mapa-popup-geo ${geoInfo.todoOk ? 'is-ok' : 'is-warn'}">
                        <div class="mapa-popup-geo-head">
                            <i class="fas ${geoInfo.todoOk ? 'fa-shield-alt' : 'fa-exclamation-triangle'}"></i>
                            <span>Geocerca ${geoInfo.todoOk ? 'verificada' : 'fuera de radio'}${geoInfo.radioM ? ` (${geoInfo.radioM} m · ${nivelLbl})` : ''}</span>
                        </div>
                        ${detalleSeg ? `<div class="mapa-popup-geo-sub">${detalleSeg}</div>` : ''}
                    </div>
                `;
            }

            return `
                <div class="mapa-popup-card">
                    <div class="mapa-popup-title">${pasoPrefix}${proy}</div>
                    <div class="mapa-popup-sub">${ubic}</div>
                    <div style="font-size:0.78rem; margin-bottom:6px; display:flex; flex-direction:column; gap:3px;">
                        <div>${supHtml}</div>
                        <div><i class="far fa-calendar-alt text-muted me-1"></i>${fecha} · ${horario}</div>
                    </div>
                    ${gpsPuntosHtml}
                    ${geoPopupHtml}
                    <div class="mapa-popup-grid">
                        <div class="mapa-popup-cell">
                            <div class="mapa-popup-cell-lbl">Duración</div>
                            <div class="mapa-popup-cell-val">${durTxt}</div>
                        </div>
                        <div class="mapa-popup-cell">
                            <div class="mapa-popup-cell-lbl">Cumplimiento</div>
                            <div class="mapa-popup-cell-val">${scoreTxt}</div>
                        </div>
                        <div class="mapa-popup-cell">
                            <div class="mapa-popup-cell-lbl">Precisión GPS</div>
                            <div class="mapa-popup-cell-val">${precTxt}</div>
                        </div>
                        <div class="mapa-popup-cell">
                            <div class="mapa-popup-cell-lbl">${distTxt ? 'Desplazamiento' : 'Hallazgos'}</div>
                            <div class="mapa-popup-cell-val">${distTxt || String(Number(rep.hallazgos) || 0)}</div>
                        </div>
                    </div>
                    <div class="mapa-popup-actions">
                        ${safeUrl ? `<button type="button" class="mapa-popup-btn-pdf" onclick="verPDF('${safeUrl.replace(/'/g, "\\'")}')"><i class="fas fa-file-pdf me-1"></i>Ver PDF</button>` : ''}
                        <a class="mapa-popup-btn-ext" href="${mapsHref}" target="_blank" rel="noopener noreferrer"><i class="fas fa-external-link-alt me-1"></i>Google Maps</a>
                    </div>
                    ${btnRutaDia}
                </div>
            `;
        }

        function renderizarLeyendaMapa(conGps) {
            const el = document.getElementById('mapaLegend');
            if (!el) return;
            if (mapaVistaModo === 'ruta') {
                el.innerHTML = `
                    <span class="mapa-legend-item"><span class="mapa-dot" style="background:#2563eb;"></span>Ruta cronológica (1 → N)</span>
                    <span class="mapa-legend-item"><span class="mapa-dot" style="background:#16a34a;"></span>≥ 90%</span>
                    <span class="mapa-legend-item"><span class="mapa-dot" style="background:#d97706;"></span>75% – 89%</span>
                    <span class="mapa-legend-item"><span class="mapa-dot" style="background:#dc2626;"></span>&lt; 75%</span>
                `;
                return;
            }
            if (mapaColorModo === 'score') {
                el.innerHTML = `
                    <span class="mapa-legend-item"><span class="mapa-dot" style="background:#16a34a;"></span>≥ 90%</span>
                    <span class="mapa-legend-item"><span class="mapa-dot" style="background:#d97706;"></span>75% – 89%</span>
                    <span class="mapa-legend-item"><span class="mapa-dot" style="background:#dc2626;"></span>&lt; 75%</span>
                    <span class="mapa-legend-item"><span class="mapa-dot" style="background:#2563eb;"></span>Sin puntaje</span>
                `;
                return;
            }
            const sups = Array.from(new Set((conGps || []).map(r => r.supervisor).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'es'));
            if (!sups.length) {
                el.innerHTML = '<span class="small text-muted">Sin supervisores con GPS en este periodo</span>';
                return;
            }
            el.innerHTML = sups.map(s => `
                <span class="mapa-legend-item">
                    <span class="mapa-dot" style="background:${obtenerColorSupervisorMapa(s)};"></span>${escapeHtml(s)}
                </span>
            `).join('');
        }

        function cambiarVistaMapa(modo) {
            mapaVistaModo = modo === 'ruta' ? 'ruta' : 'todos';
            document.getElementById('btnMapaVistaTodos')?.classList.toggle('active', mapaVistaModo === 'todos');
            document.getElementById('btnMapaVistaRuta')?.classList.toggle('active', mapaVistaModo === 'ruta');
            const colorBtns = document.getElementById('wrapMapaColorBtns');
            if (colorBtns) colorBtns.style.display = mapaVistaModo === 'ruta' ? 'none' : '';
            const rutaBar = document.getElementById('mapaRutaToolbar');
            if (rutaBar) rutaBar.style.display = mapaVistaModo === 'ruta' ? 'flex' : 'none';
            const buscarWrap = document.getElementById('wrapBuscarReporteMapa');
            if (buscarWrap) buscarWrap.style.display = mapaVistaModo === 'ruta' ? 'none' : '';
            const subEl = document.getElementById('mapaSubtitulo');
            if (subEl) {
                subEl.textContent = mapaVistaModo === 'ruta'
                    ? 'Todas las supervisiones del día seleccionadas en orden cronológico'
                    : 'Ubicación GPS registrada al enviar cada reporte';
            }
            const sideTit = document.getElementById('mapaSidebarTitulo');
            const sideSub = document.getElementById('mapaSidebarSub');
            if (sideTit) {
                sideTit.innerHTML = mapaVistaModo === 'ruta'
                    ? '<i class="fas fa-route me-2"></i>Recorrido del Día'
                    : '<i class="fas fa-route me-2"></i>Reportes del Periodo';
            }
            if (sideSub) {
                sideSub.textContent = mapaVistaModo === 'ruta'
                    ? 'Orden cronológico de todas las visitas realizadas en la fecha'
                    : 'Toca un reporte con GPS para ubicarlo en el mapa';
            }

            if (mapaVistaModo === 'ruta') {
                poblarControlesRutaDia();
                renderizarRutaDiaMapa();
            } else {
                renderizarMarcadoresMapa();
                renderizarListaReportesMapa();
            }
            if (mapaLeaflet) setTimeout(() => mapaLeaflet.invalidateSize({ animate: false }), 60);
        }

        function verRutaDiaDesdeReporte(supervisor, fechaIso) {
            mapaRutaSupActual = String(supervisor || '').trim();
            mapaRutaFechaActual = String(fechaIso || '').trim();
            cambiarVistaMapa('ruta');
            poblarControlesRutaDia(mapaRutaSupActual, mapaRutaFechaActual);
            renderizarRutaDiaMapa();
        }

        function poblarControlesRutaDia(preferSup = '', preferFecha = '') {
            const selSup = document.getElementById('mapaRutaSupervisor');
            const selDias = document.getElementById('mapaRutaDiasSelect');
            const inpFecha = document.getElementById('mapaRutaFecha');
            if (!selSup || !selDias || !inpFecha) return;

            const reportesBase = obtenerReportesBaseRutaDia();
            const supFiltroGlobal = document.getElementById('filtroSupervisor')?.value || 'TODOS';
            const supSet = new Set();
            reportesBase.forEach(r => { if (r.supervisor) supSet.add(String(r.supervisor).trim()); });
            obtenerListaSupervisoresActivos().forEach(s => { if (s) supSet.add(String(s).trim()); });
            const supsOrdenados = Array.from(supSet).sort((a, b) => a.localeCompare(b, 'es'));

            let elegidoSup = preferSup || mapaRutaSupActual;
            if (!elegidoSup && supFiltroGlobal !== 'TODOS') elegidoSup = supFiltroGlobal;
            if (!elegidoSup || !supsOrdenados.some(s => normSupervisorClave(s) === normSupervisorClave(elegidoSup))) {
                const primeroConDatos = supsOrdenados.find(s => reportesBase.some(r => normSupervisorClave(r.supervisor) === normSupervisorClave(s)));
                elegidoSup = primeroConDatos || supsOrdenados[0] || '';
            } else {
                const match = supsOrdenados.find(s => normSupervisorClave(s) === normSupervisorClave(elegidoSup));
                if (match) elegidoSup = match;
            }
            mapaRutaSupActual = elegidoSup;

            selSup.innerHTML = supsOrdenados.length
                ? supsOrdenados.map(s => `<option value="${escapeHtml(s)}"${s === elegidoSup ? ' selected' : ''}>${escapeHtml(s)}</option>`).join('')
                : '<option value="">Sin supervisores</option>';

            // Agrupar fechas con visitas del supervisor elegido en este periodo
            const fechasMap = new Map();
            reportesBase.forEach(r => {
                if (normSupervisorClave(r.supervisor) !== normSupervisorClave(elegidoSup)) return;
                const iso = obtenerFechaIsoReporte(r);
                if (!iso) return;
                if (!fechasMap.has(iso)) fechasMap.set(iso, { total: 0, gps: 0 });
                const entry = fechasMap.get(iso);
                entry.total++;
                if (tieneGpsValido(r)) entry.gps++;
            });
            const fechasOrdenadas = Array.from(fechasMap.keys()).sort((a, b) => b.localeCompare(a));

            let elegidaFecha = preferFecha || mapaRutaFechaActual;
            if (!elegidaFecha || (!preferFecha && fechasOrdenadas.length > 0 && !fechasMap.has(elegidaFecha))) {
                elegidaFecha = fechasOrdenadas[0] || new Date().toISOString().slice(0, 10);
            }
            mapaRutaFechaActual = elegidaFecha;

            if (fechasOrdenadas.length > 0) {
                selDias.innerHTML = fechasOrdenadas.map(iso => {
                    const info = fechasMap.get(iso);
                    const lbl = `${formatearFechaIsoBonita(iso)} · ${info.total} visita${info.total === 1 ? '' : 's'}${info.gps ? ` (${info.gps} GPS)` : ''}`;
                    return `<option value="${iso}"${iso === elegidaFecha ? ' selected' : ''}>${escapeHtml(lbl)}</option>`;
                }).join('');
                if (!fechasMap.has(elegidaFecha)) {
                    selDias.insertAdjacentHTML('afterbegin', `<option value="${escapeHtml(elegidaFecha)}" selected>${escapeHtml(formatearFechaIsoBonita(elegidaFecha))} · 0 visitas</option>`);
                }
            } else {
                selDias.innerHTML = '<option value="">Sin visitas este mes</option>';
            }
            inpFecha.value = /^\d{4}-\d{2}-\d{2}$/.test(elegidaFecha) ? elegidaFecha : '';
        }

        function onCambioSupervisorRutaDia() {
            const val = document.getElementById('mapaRutaSupervisor')?.value || '';
            mapaRutaSupActual = val;
            mapaRutaFechaActual = '';
            poblarControlesRutaDia(val, '');
            renderizarRutaDiaMapa();
        }

        function onCambioDiaRapidoRuta() {
            const iso = document.getElementById('mapaRutaDiasSelect')?.value || '';
            if (!iso) return;
            mapaRutaFechaActual = iso;
            const inpFecha = document.getElementById('mapaRutaFecha');
            if (inpFecha) inpFecha.value = iso;
            renderizarRutaDiaMapa();
        }

        function onCambioFechaExactaRuta() {
            const iso = document.getElementById('mapaRutaFecha')?.value || '';
            if (!iso) return;
            mapaRutaFechaActual = iso;
            poblarControlesRutaDia(mapaRutaSupActual, iso);
            renderizarRutaDiaMapa();
        }

        function renderizarRutaDiaMapa() {
            const resumenEl = document.getElementById('mapaRutaResumen');
            const contLista = document.getElementById('listaReportesMapa');
            const emptyEl = document.getElementById('mapaEmptyState');
            const emptyTitle = document.getElementById('mapaEmptyStateTitle');
            const emptyDesc = document.getElementById('mapaEmptyStateDesc');

            const reportesBase = obtenerReportesBaseRutaDia();
            const delDia = reportesBase
                .filter(r =>
                    normSupervisorClave(r.supervisor) === normSupervisorClave(mapaRutaSupActual) &&
                    obtenerFechaIsoReporte(r) === mapaRutaFechaActual
                )
                .sort((a, b) => obtenerMinutosHoraReporte(a) - obtenerMinutosHoraReporte(b));

            const conGps = delDia.filter(tieneGpsValido);
            renderizarLeyendaMapa(conGps);

            // Calcular estadísticas del día
            let distTotalM = 0;
            for (let i = 1; i < conGps.length; i++) {
                const d = calcularDistanciaMetros(conGps[i - 1].gpsLat, conGps[i - 1].gpsLng, conGps[i].gpsLat, conGps[i].gpsLng);
                if (d !== null) distTotalM += d;
            }
            const distTxt = distTotalM >= 1000 ? `${(distTotalM / 1000).toFixed(2)} km` : `${distTotalM} m`;
            const duraciones = delDia.map(r => Number(r.duracionMinutos)).filter(v => Number.isFinite(v) && v >= 0);
            const tiempoCampo = duraciones.reduce((a, b) => a + b, 0);
            const puntajes = delDia.map(r => Number(r.puntaje)).filter(v => Number.isFinite(v));
            const promPuntaje = puntajes.length ? `${(puntajes.reduce((a, b) => a + b, 0) / puntajes.length).toFixed(1)}%` : '—';
            const primeraHora = delDia.length ? String(delDia[0].horaInicio || delDia[0].hora || '').slice(0, 5) : '';
            const ultimaHora = delDia.length ? String(delDia[delDia.length - 1].hora || delDia[delDia.length - 1].horaInicio || '').slice(0, 5) : '';
            const jornadaTxt = (primeraHora && ultimaHora) ? `${primeraHora} – ${ultimaHora}` : '—';

            if (resumenEl) {
                const avatarSup = mapaRutaSupActual
                    ? renderSupAdminHtml(mapaRutaSupActual, { size: 'xs', nameHtml: `<strong>${escapeHtml(mapaRutaSupActual)}</strong>` })
                    : '';
                resumenEl.innerHTML = `
                    ${avatarSup ? `<span class="mapa-route-stat">${avatarSup}</span>` : ''}
                    <span class="mapa-route-stat"><i class="fas fa-clipboard-check"></i><strong>${delDia.length}</strong> visita${delDia.length === 1 ? '' : 's'} (${conGps.length} GPS)</span>
                    <span class="mapa-route-stat"><i class="far fa-clock"></i>Jornada: <strong>${escapeHtml(jornadaTxt)}</strong></span>
                    <span class="mapa-route-stat"><i class="fas fa-hourglass-half"></i>En campo: <strong>${duraciones.length ? formatearDuracionMinutos(tiempoCampo) : '—'}</strong></span>
                    <span class="mapa-route-stat"><i class="fas fa-route"></i>Recorrido: <strong>${conGps.length >= 2 ? distTxt : '—'}</strong></span>
                    <span class="mapa-route-stat"><i class="fas fa-star"></i>Prom: <strong>${promPuntaje}</strong></span>
                `;
            }

            // Limpiar y pintar marcadores + polilínea en Leaflet
            if (mapaLeaflet && mapaMarkersLayer) {
                mapaMarkersLayer.clearLayers();
                mapaMarkersById.clear();
                mapaReportesById.clear();
                if (mapaRutaLayer) mapaRutaLayer.clearLayers();
                if (mapaGeocercaLayer) mapaGeocercaLayer.clearLayers();

                if (conGps.length === 0) {
                    if (emptyEl) emptyEl.style.display = 'flex';
                    if (emptyTitle) emptyTitle.textContent = delDia.length > 0 ? 'Visitas registradas sin coordenadas GPS' : 'Sin supervisiones en esta fecha';
                    if (emptyDesc) {
                        emptyDesc.textContent = delDia.length > 0
                            ? `${mapaRutaSupActual || 'El supervisor'} registró ${delDia.length} supervisión(es) el ${formatearFechaIsoBonita(mapaRutaFechaActual)}, pero ninguna tiene coordenadas GPS. Puedes ver el listado a la derecha.`
                            : `No se encontraron supervisiones de ${mapaRutaSupActual || 'este supervisor'} el ${formatearFechaIsoBonita(mapaRutaFechaActual)}. Selecciona otro día en "Días con visitas".`;
                    }
                } else {
                    if (emptyEl) emptyEl.style.display = 'none';
                    const latLngs = [];
                    let paso = 0;
                    delDia.forEach((rep) => {
                        paso++;
                        if (!tieneGpsValido(rep)) return;
                        const rid = String(rep.id || rep.reporteId || `${rep.gpsLat}_${rep.gpsLng}_${paso}`);
                        const color = obtenerColorPinReporte(rep);
                        const ll = [Number(rep.gpsLat), Number(rep.gpsLng)];
                        latLngs.push(ll);

                        const icon = L.divIcon({
                            className: 'mapa-pin-marker',
                            html: crearPinHtmlMapa(rep, color, paso),
                            iconSize: [32, 42],
                            iconAnchor: [16, 40],
                            popupAnchor: [0, -36]
                        });
                        const marker = L.marker(ll, { icon, zIndexOffset: 100 + paso });
                        marker.bindPopup(construirPopupHtmlMapa(rep, paso), { maxWidth: 300 });
                        marker.on('popupopen', () => mostrarGeocercaEnMapa(rep));
                        marker.addTo(mapaMarkersLayer);
                        mapaMarkersById.set(rid, marker);
                        mapaReportesById.set(rid, rep);
                    });

                    if (latLngs.length >= 2 && mapaRutaLayer) {
                        L.polyline(latLngs, {
                            color: '#1d4ed8',
                            weight: 4,
                            opacity: 0.85,
                            dashArray: '8, 7',
                            lineJoin: 'round'
                        }).addTo(mapaRutaLayer);
                    }
                    ajustarVistaMapa();
                }
            }

            // Renderizar línea de tiempo cronológica en el panel lateral
            if (contLista) {
                if (delDia.length === 0) {
                    contLista.innerHTML = `<div class="text-center text-muted small py-4">Sin supervisiones para ${escapeHtml(mapaRutaSupActual || 'este supervisor')} el ${escapeHtml(formatearFechaIsoBonita(mapaRutaFechaActual))}.</div>`;
                    return;
                }
                const bloques = [];
                let prevGpsRep = null;
                let prevMin = null;

                delDia.forEach((rep, idx) => {
                    const paso = idx + 1;
                    const rid = String(rep.id || rep.reporteId || `${rep.gpsLat}_${rep.gpsLng}_${paso}`);
                    const hasGps = tieneGpsValido(rep);
                    const curMin = obtenerMinutosHoraReporte(rep);

                    if (idx > 0) {
                        const legParts = [];
                        if (prevGpsRep && hasGps) {
                            const dM = calcularDistanciaMetros(prevGpsRep.gpsLat, prevGpsRep.gpsLng, rep.gpsLat, rep.gpsLng);
                            if (dM !== null) legParts.push(dM >= 1000 ? `${(dM / 1000).toFixed(2)} km` : `${dM} m`);
                        }
                        if (prevMin !== null && prevMin < 99999 && curMin < 99999 && curMin >= prevMin) {
                            const gap = curMin - prevMin;
                            legParts.push(`+${formatearDuracionMinutos(gap)} después`);
                        }
                        if (legParts.length) {
                            bloques.push(`<div class="mapa-route-leg">${escapeHtml(legParts.join(' · '))}</div>`);
                        }
                    }

                    const horaTxt = rep.horaInicio && rep.hora
                        ? `${String(rep.horaInicio).slice(0, 5)} → ${String(rep.hora).slice(0, 5)}`
                        : String(rep.hora || rep.horaInicio || '—').slice(0, 5);
                    const durVal = (rep.duracionMinutos !== null && rep.duracionMinutos !== undefined && Number.isFinite(Number(rep.duracionMinutos)))
                        ? Number(rep.duracionMinutos)
                        : null;
                    const durChip = durVal !== null
                        ? `<span class="mapa-meta-chip ${durVal < 3 ? 'dur-short' : 'dur-ok'}"><i class="far fa-clock"></i>${formatearDuracionMinutos(durVal)}</span>`
                        : `<span class="mapa-meta-chip gps-off"><i class="far fa-clock"></i>Sin tiempo</span>`;
                    const gpsChip = hasGps
                        ? `<span class="mapa-meta-chip gps-ok"><i class="fas fa-map-marker-alt"></i>${rep.gpsPrecisionM ? `±${Math.round(Number(rep.gpsPrecisionM))}m` : 'GPS'}</span>`
                        : `<span class="mapa-meta-chip gps-off"><i class="fas fa-location-arrow"></i>Sin GPS</span>`;
                    const scoreChip = (rep.puntaje !== null && rep.puntaje !== undefined && !isNaN(Number(rep.puntaje)))
                        ? `<span class="mapa-meta-chip">${Number(rep.puntaje).toFixed(0)}%</span>`
                        : '';
                    const geoChip = construirChipGeocercaMapa(rep);
                    const clickAttr = hasGps ? `onclick="enfocarReporteEnMapa('${rid.replace(/'/g, "\\'")}')"` : '';
                    const focusCls = reporteFocusedMapaId === rid ? ' is-focused' : '';

                    bloques.push(`
                        <div class="mapa-report-item ${hasGps ? 'has-gps' : ''}${focusCls}" data-rep-id="${escapeHtml(rid)}" ${clickAttr}>
                            <div class="mapa-route-step-head">
                                <span class="d-inline-flex align-items-center gap-2 min-w-0">
                                    <span class="mapa-route-step-num ${hasGps ? '' : 'is-nogps'}">${paso}</span>
                                    <span class="mapa-report-title text-truncate">${escapeHtml(rep.proyecto || 'Sin proyecto')}</span>
                                </span>
                                <span class="small fw-semibold text-primary num-tabular">${escapeHtml(horaTxt)}</span>
                            </div>
                            <div class="mapa-report-sub">${escapeHtml([rep.ubicacion, rep.subUbicacion].filter(Boolean).join(' · ') || 'Ubicación general')}</div>
                            <div class="mapa-report-meta">${gpsChip}${geoChip}${durChip}${scoreChip}</div>
                        </div>
                    `);

                    if (hasGps) prevGpsRep = rep;
                    prevMin = curMin;
                });

                contLista.innerHTML = bloques.join('');
            }
        }

        function renderizarMarcadoresMapa() {
            if (mapaVistaModo === 'ruta') {
                renderizarRutaDiaMapa();
                return;
            }
            const lista = Array.isArray(datosTablaGlobal) ? datosTablaGlobal : [];
            const conGps = lista.filter(tieneGpsValido);
            const emptyEl = document.getElementById('mapaEmptyState');
            const emptyTitle = document.getElementById('mapaEmptyStateTitle');
            const emptyDesc = document.getElementById('mapaEmptyStateDesc');

            renderizarLeyendaMapa(conGps);

            if (!mapaLeaflet || !mapaMarkersLayer) return;
            mapaMarkersLayer.clearLayers();
            mapaMarkersById.clear();
            mapaReportesById.clear();
            if (mapaRutaLayer) mapaRutaLayer.clearLayers();
            if (mapaGeocercaLayer) mapaGeocercaLayer.clearLayers();

            if (conGps.length === 0) {
                if (emptyEl) emptyEl.style.display = 'flex';
                if (emptyTitle) emptyTitle.textContent = 'Sin ubicaciones GPS en este periodo';
                if (emptyDesc) {
                    emptyDesc.textContent = politicaGpsDashActual && politicaGpsDashActual.geocercaObligatoria
                        ? 'La geocerca obligatoria está activada. Los nuevos reportes enviados en sitios con geocerca aparecerán aquí con su pin exacto.'
                        : 'Los nuevos reportes con ubicación disponible aparecerán aquí con su pin exacto. Puedes activar la geocerca obligatoria arriba o desde tu perfil.';
                }
                return;
            }
            if (emptyEl) emptyEl.style.display = 'none';

            conGps.forEach((rep) => {
                const rid = String(rep.id || rep.reporteId || `${rep.gpsLat}_${rep.gpsLng}`);
                const color = obtenerColorPinReporte(rep);
                const icon = L.divIcon({
                    className: 'mapa-pin-marker',
                    html: crearPinHtmlMapa(rep, color, null),
                    iconSize: [32, 42],
                    iconAnchor: [16, 40],
                    popupAnchor: [0, -36]
                });
                const marker = L.marker([Number(rep.gpsLat), Number(rep.gpsLng)], { icon });
                marker.bindPopup(construirPopupHtmlMapa(rep, null), { maxWidth: 300 });
                marker.on('popupopen', () => mostrarGeocercaEnMapa(rep));
                marker.addTo(mapaMarkersLayer);
                mapaMarkersById.set(rid, marker);
                mapaReportesById.set(rid, rep);
            });

            ajustarVistaMapa();
        }

        function renderizarListaReportesMapa() {
            if (mapaVistaModo === 'ruta') {
                renderizarRutaDiaMapa();
                return;
            }
            const cont = document.getElementById('listaReportesMapa');
            if (!cont) return;
            const q = (document.getElementById('buscarReporteMapa')?.value || '').trim().toLowerCase();
            const lista = (Array.isArray(datosTablaGlobal) ? datosTablaGlobal : []).filter(r => {
                if (!q) return true;
                return (r.proyecto || '').toLowerCase().includes(q) ||
                    (r.supervisor || '').toLowerCase().includes(q) ||
                    (r.ubicacion || '').toLowerCase().includes(q) ||
                    (r.fecha || '').toLowerCase().includes(q);
            });

            if (lista.length === 0) {
                cont.innerHTML = `<div class="text-center text-muted small py-4">No hay reportes en este periodo.</div>`;
                return;
            }

            cont.innerHTML = lista.slice(0, 120).map(rep => {
                const rid = String(rep.id || rep.reporteId || '');
                const hasGps = tieneGpsValido(rep);
                const durVal = (rep.duracionMinutos !== null && rep.duracionMinutos !== undefined && Number.isFinite(Number(rep.duracionMinutos)))
                    ? Number(rep.duracionMinutos)
                    : null;
                const durChip = durVal !== null
                    ? `<span class="mapa-meta-chip ${durVal < 3 ? 'dur-short' : 'dur-ok'}" title="${durVal < 3 ? 'Supervisión muy corta (< 3 min)' : 'Duración registrada'}"><i class="far fa-clock"></i>${formatearDuracionMinutos(durVal)}</span>`
                    : `<span class="mapa-meta-chip gps-off"><i class="far fa-clock"></i>Sin tiempo</span>`;
                const gpsChip = hasGps
                    ? `<span class="mapa-meta-chip gps-ok"><i class="fas fa-map-marker-alt"></i>${rep.gpsPrecisionM ? `±${Math.round(Number(rep.gpsPrecisionM))}m` : 'GPS'}</span>`
                    : `<span class="mapa-meta-chip gps-off"><i class="fas fa-location-arrow"></i>Sin GPS</span>`;
                const scoreChip = (rep.puntaje !== null && rep.puntaje !== undefined && !isNaN(Number(rep.puntaje)))
                    ? `<span class="mapa-meta-chip">${Number(rep.puntaje).toFixed(0)}%</span>`
                    : '';
                const geoChip = construirChipGeocercaMapa(rep);
                const clickAttr = hasGps ? `onclick="enfocarReporteEnMapa('${rid.replace(/'/g, "\\'")}')"` : '';
                const focusCls = reporteFocusedMapaId === rid ? ' is-focused' : '';
                const supAvatarHtml = renderSupAdminHtml(rep.supervisor || 'Sin supervisor', { size: 'xs' });

                return `
                    <div class="mapa-report-item ${hasGps ? 'has-gps' : ''}${focusCls}" data-rep-id="${escapeHtml(rid)}" ${clickAttr}>
                        <div class="mapa-report-title">${escapeHtml(rep.proyecto || 'Sin proyecto')}${rep.ubicacion ? ' · ' + escapeHtml(rep.ubicacion) : ''}</div>
                        <div class="mapa-report-sub d-flex align-items-center justify-content-between gap-2 flex-wrap mt-1">
                            <span>${supAvatarHtml}</span>
                            <span class="num-tabular">${escapeHtml(rep.fecha || '')}${rep.hora ? ' · ' + escapeHtml(formatearHoraCortaTabla(rep.hora)) : ''}</span>
                        </div>
                        <div class="mapa-report-meta">${gpsChip}${geoChip}${durChip}${scoreChip}</div>
                    </div>
                `;
            }).join('');
        }

        function renderizarEstadisticasMapaYTiempos() {
            const lista = Array.isArray(datosTablaGlobal) ? datosTablaGlobal : [];
            const mesVal = parseInt(document.getElementById('filtroMes')?.value, 10) || (new Date().getMonth() + 1);
            const anioVal = document.getElementById('filtroAnio')?.value || new Date().getFullYear();
            const periodoChip = document.getElementById('mapaPeriodoChip');
            if (periodoChip) periodoChip.textContent = `${mesesNombres[mesVal - 1] || ''} ${anioVal}`;

            const conDur = lista.filter(r => r.duracionMinutos !== null && r.duracionMinutos !== undefined && Number.isFinite(Number(r.duracionMinutos)));
            const conGps = lista.filter(tieneGpsValido);

            const sumaDur = conDur.reduce((acc, r) => acc + Number(r.duracionMinutos), 0);
            const promDur = conDur.length > 0 ? (sumaDur / conDur.length) : null;
            const minDur = conDur.length > 0 ? Math.min(...conDur.map(r => Number(r.duracionMinutos))) : null;
            const maxDur = conDur.length > 0 ? Math.max(...conDur.map(r => Number(r.duracionMinutos))) : null;
            const pctGps = lista.length > 0 ? Math.round((conGps.length / lista.length) * 100) : 0;

            const setEl = (id, txt) => { const el = document.getElementById(id); if (el) el.textContent = txt; };
            setEl('mapaKpiDuracionProm', promDur !== null ? formatearDuracionMinutos(promDur) : '—');
            setEl('mapaKpiDuracionRango', conDur.length > 0
                ? `Mín: ${formatearDuracionMinutos(minDur)} · Máx: ${formatearDuracionMinutos(maxDur)}`
                : 'Se registra automáticamente en cada envío');
            setEl('mapaKpiGpsCobertura', `${pctGps}%`);
            setEl('mapaKpiGpsDetalle', `${conGps.length} de ${lista.length} reporte${lista.length === 1 ? '' : 's'} con GPS`);
            setEl('mapaKpiTiempoTotal', conDur.length > 0 ? formatearDuracionMinutos(sumaDur) : '—');
            setEl('mapaKpiTiempoTotalSub', `${conDur.length} supervisión${conDur.length === 1 ? '' : 'es'} cronometrada${conDur.length === 1 ? '' : 's'}`);

            // Agrupar por supervisor
            const mapaSup = {};
            lista.forEach(r => {
                const nom = String(r.supervisor || 'Sin asignar').trim();
                const key = normSupervisorClave(nom) || 'sin_asignar';
                if (!mapaSup[key]) {
                    mapaSup[key] = {
                        supervisor: nom,
                        total: 0,
                        duraciones: [],
                        gpsCount: 0,
                        precisiones: []
                    };
                }
                const row = mapaSup[key];
                row.total++;
                if (r.duracionMinutos !== null && r.duracionMinutos !== undefined && Number.isFinite(Number(r.duracionMinutos))) {
                    row.duraciones.push(Number(r.duracionMinutos));
                }
                if (tieneGpsValido(r)) {
                    row.gpsCount++;
                    if (r.gpsPrecisionM !== null && r.gpsPrecisionM !== undefined && Number.isFinite(Number(r.gpsPrecisionM))) {
                        row.precisiones.push(Number(r.gpsPrecisionM));
                    }
                }
            });

            const filas = Object.values(mapaSup).map(row => {
                const prom = row.duraciones.length ? row.duraciones.reduce((a, b) => a + b, 0) / row.duraciones.length : null;
                const min = row.duraciones.length ? Math.min(...row.duraciones) : null;
                const max = row.duraciones.length ? Math.max(...row.duraciones) : null;
                const precProm = row.precisiones.length ? Math.round(row.precisiones.reduce((a, b) => a + b, 0) / row.precisiones.length) : null;
                const gpsPct = row.total > 0 ? Math.round((row.gpsCount / row.total) * 100) : 0;
                return { ...row, prom, min, max, precProm, gpsPct };
            }).sort((a, b) => (b.total - a.total) || a.supervisor.localeCompare(b.supervisor, 'es'));

            // Tabla por supervisor
            const tbody = document.getElementById('tablaMapaSupervisores');
            if (tbody) {
                if (!filas.length) {
                    tbody.innerHTML = `<tr><td colspan="7" class="text-center text-muted py-4">No hay supervisiones registradas en este periodo.</td></tr>`;
                } else {
                    tbody.innerHTML = filas.map(f => {
                        const shortAlert = f.min !== null && f.min < 3;
                        const minMaxHtml = f.min !== null
                            ? `<span class="${shortAlert ? 'text-danger fw-bold' : ''}" title="${shortAlert ? 'Incluye al menos una supervisión menor a 3 min' : ''}">${formatearDuracionMinutos(f.min)}</span> / ${formatearDuracionMinutos(f.max)}`
                            : '—';
                        const gpsColor = f.gpsPct >= 90 ? 'text-success' : (f.gpsPct > 0 ? 'text-warning' : 'text-muted');
                        const supJs = escapeHtml(f.supervisor).replace(/'/g, "\\'");
                        return `
                            <tr>
                                <td class="fw-semibold">${renderSupAdminHtml(f.supervisor, { size: 'sm' })}</td>
                                <td class="text-center fw-bold">${f.total}</td>
                                <td class="text-center fw-bold text-primary">${formatearDuracionMinutos(f.prom)}</td>
                                <td class="text-center small">${minMaxHtml}</td>
                                <td class="text-center fw-semibold ${gpsColor}">${f.gpsCount} / ${f.total} <span class="small text-muted">(${f.gpsPct}%)</span></td>
                                <td class="text-center small">${f.precProm !== null ? `±${f.precProm} m` : '—'}</td>
                                <td class="text-center">
                                    <div class="d-inline-flex gap-1">
                                        <button type="button" class="btn btn-sm btn-outline-primary py-0 px-2" onclick="verRutaDiaDesdeReporte('${supJs}', '')" title="Ver ruta diaria">
                                            <i class="fas fa-route"></i>
                                        </button>
                                        <button type="button" class="btn btn-sm btn-outline-secondary py-0 px-2" onclick="filtrarPorSupervisorDesdeResumen('${supJs}')">
                                            Ver
                                        </button>
                                    </div>
                                </td>
                            </tr>
                        `;
                    }).join('');
                }
            }

            // Gráfico de duración promedio por supervisor
            const wrapChart = document.getElementById('mapaChartDuracionWrap');
            const emptyChart = document.getElementById('mapaChartEmpty');
            const canvas = document.getElementById('chartDuracionSup');
            const conDurSup = filas.filter(f => f.prom !== null);
            if (!wrapChart || !canvas || typeof Chart === 'undefined') return;

            if (conDurSup.length === 0) {
                wrapChart.style.display = 'none';
                if (emptyChart) emptyChart.style.display = 'block';
                if (chartDuracionSup) {
                    chartDuracionSup.destroy();
                    chartDuracionSup = null;
                    sigChartDuracionSup = '';
                }
                return;
            }

            wrapChart.style.display = 'block';
            if (emptyChart) emptyChart.style.display = 'none';

            const esOscuro = document.documentElement.classList.contains('modo-oscuro');
            const textColor = esOscuro ? '#cbd5e1' : '#475569';
            const gridColor = esOscuro ? 'rgba(148, 163, 184, 0.14)' : 'rgba(15, 23, 42, 0.08)';
            const labels = conDurSup.map(f => f.supervisor);
            const values = conDurSup.map(f => Number(f.prom.toFixed(1)));
            const colors = conDurSup.map(f => obtenerColorSupervisorMapa(f.supervisor));
            const sig = JSON.stringify([esOscuro, labels, values]);

            if (!chartDuracionSup) {
                chartDuracionSup = new Chart(canvas, {
                    type: 'bar',
                    data: {
                        labels,
                        datasets: [{
                            label: 'Duración promedio (min)',
                            data: values,
                            backgroundColor: colors,
                            borderRadius: 6,
                            maxBarThickness: 46
                        }]
                    },
                    options: {
                        responsive: true,
                        maintainAspectRatio: false,
                        animation: { duration: 240 },
                        plugins: {
                            legend: { display: false },
                            tooltip: {
                                callbacks: {
                                    label: (ctx) => `Promedio: ${formatearDuracionMinutos(ctx.raw)}`
                                }
                            }
                        },
                        scales: {
                            x: { ticks: { color: textColor, font: { size: 11 } }, grid: { display: false } },
                            y: {
                                beginAtZero: true,
                                title: { display: true, text: 'Minutos', color: textColor, font: { weight: 'bold', size: 11 } },
                                ticks: { color: textColor, font: { size: 10 } },
                                grid: { color: gridColor }
                            }
                        }
                    }
                });
                sigChartDuracionSup = sig;
            } else if (sigChartDuracionSup !== sig) {
                chartDuracionSup.data.labels = labels;
                chartDuracionSup.data.datasets[0].data = values;
                chartDuracionSup.data.datasets[0].backgroundColor = colors;
                chartDuracionSup.options.scales.x.ticks.color = textColor;
                chartDuracionSup.options.scales.y.ticks.color = textColor;
                chartDuracionSup.options.scales.y.title.color = textColor;
                chartDuracionSup.options.scales.y.grid.color = gridColor;
                chartDuracionSup.update('none');
                sigChartDuracionSup = sig;
            }
        }

        function renderizarPanelMapaYTiempos(panelVisible = false) {
            if (!modoAdmin) return;
            renderizarEstadisticasMapaYTiempos();
            if (mapaVistaModo === 'ruta') {
                poblarControlesRutaDia();
            } else {
                renderizarListaReportesMapa();
            }
            if (panelVisible) {
                inicializarMapaLeafletSiFalta();
                setTimeout(() => {
                    if (mapaLeaflet) {
                        mapaLeaflet.invalidateSize();
                        renderizarMarcadoresMapa();
                    }
                }, 80);
            }
        }
