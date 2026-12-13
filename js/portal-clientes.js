// =========================================================================
// PORTAL DE CLIENTES — PISOS BRILLANTES (Standalone)
// Vista ejecutiva de solo lectura por Proyecto / Ubicación / Sub-Ubicación
// =========================================================================
(function () {
    'use strict';

    let sesionCliente = null;
    let reportesRaw = [];
    let hallazgosRaw = [];
    let filtroMes = 'TODOS';
    let filtroUbic = 'TODAS';
    let filtroBusqueda = '';
    let filtroEstadoHal = 'TODOS';
    let tabActiva = 'supervisiones';

    const MESES_ES = [
        'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
        'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
    ];

    function escapeHtml(str) {
        return String(str === null || str === undefined ? '' : str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function sanitizarUrlSegura(url) {
        const u = String(url || '').trim();
        if (!u) return '';
        try {
            const parsed = new URL(u);
            if (parsed.protocol === 'https:') return parsed.href;
        } catch (e) {}
        return '';
    }

    function convertirUrlDrivePreview(url) {
        const safe = sanitizarUrlSegura(url);
        if (!safe) return '';
        const m1 = safe.match(/drive\.google\.com\/file\/d\/([^/?#]+)/i);
        const m2 = safe.match(/[?&]id=([^&#]+)/i);
        const fileId = (m1 && m1[1]) || (/drive\.google\.com/i.test(safe) && m2 && m2[1]) || '';
        if (fileId) return `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/preview`;
        return safe;
    }

    function convertirUrlDriveImagen(url, width = 800) {
        const safe = sanitizarUrlSegura(url);
        if (!safe) return '';
        const m1 = safe.match(/drive\.google\.com\/file\/d\/([^/?#]+)/i);
        const m2 = safe.match(/[?&]id=([^&#]+)/i);
        const fileId = (m1 && m1[1]) || (/drive\.google\.com/i.test(safe) && m2 && m2[1]) || '';
        if (fileId) return `https://lh3.googleusercontent.com/d/${encodeURIComponent(fileId)}=w${width}`;
        return safe;
    }

    function obtenerMesClave(fechaIso, fechaFallback) {
        const s1 = String(fechaIso || '').trim();
        if (/^\d{4}-\d{2}/.test(s1)) return s1.slice(0, 7);
        const s2 = String(fechaFallback || '').trim();
        const m = s2.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
        if (m) return `${m[3]}-${m[2].padStart(2, '0')}`;
        return '';
    }

    function formatearMesEtiqueta(ym) {
        if (!/^\d{4}-\d{2}$/.test(ym)) return ym;
        const [anio, mes] = ym.split('-');
        const idx = parseInt(mes, 10) - 1;
        return `${MESES_ES[idx] || mes} ${anio}`;
    }

    function formatearFechaCorta(fechaIso, fechaFallback) {
        const s1 = String(fechaIso || '').trim();
        if (/^\d{4}-\d{2}-\d{2}/.test(s1)) {
            const [y, m, d] = s1.slice(0, 10).split('-');
            return `${d}/${m}/${y}`;
        }
        return String(fechaFallback || '—');
    }

    function formatearDistanciaGeo(m) {
        const n = Number(m);
        if (!Number.isFinite(n)) return '';
        return n >= 1000 ? `${(n / 1000).toFixed(2)} km` : `${Math.round(n)} m`;
    }

    // ==================== TEMA ====================
    function aplicarTema(esOscuro, persistir = true) {
        const d = document.documentElement;
        d.classList.toggle('modo-oscuro', Boolean(esOscuro));
        d.style.backgroundColor = esOscuro ? '#0b1220' : '';
        d.style.colorScheme = esOscuro ? 'dark' : 'light';
        const icon = document.getElementById('iconCliTema');
        if (icon) icon.className = esOscuro ? 'fas fa-sun' : 'fas fa-moon';
        if (persistir) {
            try { localStorage.setItem('pibrisa_theme', esOscuro ? 'oscuro' : 'claro'); } catch (e) {}
        }
    }

    // ==================== VISTAS ====================
    function mostrarVista(vista) {
        const boot = document.getElementById('cliBootScreen');
        const gate = document.getElementById('cliLoginGate');
        const dash = document.getElementById('cliDashboard');
        const userBar = document.getElementById('cliUserBar');
        if (boot) boot.style.display = vista === 'boot' ? 'flex' : 'none';
        if (gate) gate.style.display = vista === 'login' ? 'flex' : 'none';
        if (dash) dash.style.display = vista === 'dashboard' ? 'block' : 'none';
        if (userBar) userBar.style.display = vista === 'dashboard' ? 'flex' : 'none';
    }

    function mostrarMensajeLogin(texto, tipo = 'err') {
        const errEl = document.getElementById('cliLoginError');
        const okEl = document.getElementById('cliLoginSuccess');
        if (errEl) { errEl.style.display = 'none'; errEl.textContent = ''; }
        if (okEl) { okEl.style.display = 'none'; okEl.textContent = ''; }
        const target = tipo === 'ok' ? okEl : errEl;
        if (target && texto) {
            target.textContent = texto;
            target.style.display = 'block';
        }
    }

    function ocultarMensajesLogin() {
        mostrarMensajeLogin('', 'err');
    }

    // ==================== CARGA DE DATOS DEL CLIENTE ====================
    async function cargarDatosCliente(forzarRed = false) {
        if (!sesionCliente || !window.SUPERVISION_FB) return;
        const icon = document.getElementById('iconCliRefrescar');
        const syncEl = document.getElementById('cliSyncNote');
        if (icon) icon.classList.add('fa-spin');
        if (syncEl) syncEl.textContent = 'Actualizando información...';

        try {
            const res = await window.SUPERVISION_FB.consultarDatosPortalCliente(sesionCliente, { forzarRed });
            reportesRaw = Array.isArray(res.reportes) ? res.reportes : [];
            hallazgosRaw = Array.isArray(res.hallazgos) ? res.hallazgos : [];
            poblarFiltrosDinamicos();
            renderizarTodo();
            if (syncEl) {
                const hora = new Date(res.savedAt || Date.now()).toLocaleTimeString('es-HN', { hour: '2-digit', minute: '2-digit' });
                syncEl.textContent = res.fromCache
                    ? `En caché · actualizado ${hora}`
                    : `Sincronizado a las ${hora}`;
            }
        } catch (err) {
            console.error('Error cargando datos del portal:', err);
            if (syncEl) syncEl.textContent = 'Error al cargar datos';
            const tb = document.getElementById('cliTablaSupervisiones');
            if (tb) tb.innerHTML = `<tr><td colspan="7" class="cli-empty-cell">No se pudieron cargar los datos. Intenta actualizar nuevamente.</td></tr>`;
        } finally {
            setTimeout(() => { if (icon) icon.classList.remove('fa-spin'); }, 300);
        }
    }

    function poblarFiltrosDinamicos() {
        // Meses disponibles
        const mesesSet = new Set();
        reportesRaw.forEach(r => {
            const ym = obtenerMesClave(r.fechaIso, r.fecha);
            if (ym) mesesSet.add(ym);
        });
        hallazgosRaw.forEach(h => {
            const ym = obtenerMesClave(h.fechaCreacionIso, h.fechaCreacion);
            if (ym) mesesSet.add(ym);
        });
        const mesesOrd = Array.from(mesesSet).sort((a, b) => b.localeCompare(a));
        const selMes = document.getElementById('cliFiltroMes');
        if (selMes) {
            const prev = filtroMes;
            selMes.innerHTML = `<option value="TODOS">Todos los meses</option>` +
                mesesOrd.map(ym => `<option value="${escapeHtml(ym)}">${escapeHtml(formatearMesEtiqueta(ym))}</option>`).join('');
            if (prev !== 'TODOS' && mesesOrd.includes(prev)) {
                selMes.value = prev;
            } else {
                filtroMes = 'TODOS';
                selMes.value = 'TODOS';
            }
        }

        // Filtro de ubicación (solo si el cliente tiene acceso a todo el proyecto y hay >1 ubicación)
        const wrapUbic = document.getElementById('cliFiltroUbicWrap');
        const selUbic = document.getElementById('cliFiltroUbic');
        if (wrapUbic && selUbic) {
            if (sesionCliente && sesionCliente.ubicacion) {
                wrapUbic.style.display = 'none';
                filtroUbic = 'TODAS';
            } else {
                const ubicsSet = new Set();
                reportesRaw.forEach(r => { if (r.ubicacion) ubicsSet.add(String(r.ubicacion).trim()); });
                hallazgosRaw.forEach(h => { if (h.ubicacion) ubicsSet.add(String(h.ubicacion).trim()); });
                const ubicsOrd = Array.from(ubicsSet).sort((a, b) => a.localeCompare(b, 'es'));
                if (ubicsOrd.length > 1) {
                    wrapUbic.style.display = 'flex';
                    const prev = filtroUbic;
                    selUbic.innerHTML = `<option value="TODAS">Todas las ubicaciones (${ubicsOrd.length})</option>` +
                        ubicsOrd.map(u => `<option value="${escapeHtml(u)}">${escapeHtml(u)}</option>`).join('');
                    if (prev !== 'TODAS' && ubicsOrd.includes(prev)) {
                        selUbic.value = prev;
                    } else {
                        filtroUbic = 'TODAS';
                        selUbic.value = 'TODAS';
                    }
                } else {
                    wrapUbic.style.display = 'none';
                    filtroUbic = 'TODAS';
                }
            }
        }
    }

    function obtenerReportesFiltrados() {
        const q = filtroBusqueda.trim().toLowerCase();
        return reportesRaw.filter(r => {
            if (filtroMes !== 'TODOS' && obtenerMesClave(r.fechaIso, r.fecha) !== filtroMes) return false;
            if (filtroUbic !== 'TODAS' && String(r.ubicacion || '').trim() !== filtroUbic) return false;
            if (q) {
                const texto = `${r.ubicacion || ''} ${r.subUbicacion || ''} ${r.supervisor || ''} ${r.fecha || ''}`.toLowerCase();
                if (!texto.includes(q)) return false;
            }
            return true;
        });
    }

    function obtenerHallazgosFiltrados(incluirFiltroEstado = true) {
        const q = filtroBusqueda.trim().toLowerCase();
        return hallazgosRaw.filter(h => {
            if (filtroMes !== 'TODOS' && obtenerMesClave(h.fechaCreacionIso, h.fechaCreacion) !== filtroMes) return false;
            if (filtroUbic !== 'TODAS' && String(h.ubicacion || '').trim() !== filtroUbic) return false;
            if (incluirFiltroEstado && filtroEstadoHal !== 'TODOS' && String(h.estado || 'Abierto') !== filtroEstadoHal) return false;
            if (q) {
                const texto = `${h.ubicacion || ''} ${h.subUbicacion || ''} ${h.area || ''} ${h.hallazgo || ''} ${h.observacion || ''} ${h.supervisor || ''}`.toLowerCase();
                if (!texto.includes(q)) return false;
            }
            return true;
        });
    }

    function renderizarTodo() {
        const reps = obtenerReportesFiltrados();
        const halsBase = obtenerHallazgosFiltrados(false);
        const halsVista = obtenerHallazgosFiltrados(true);

        // KPIs
        const puntajes = reps.map(r => Number(r.puntaje)).filter(n => Number.isFinite(n));
        const prom = puntajes.length ? (puntajes.reduce((a, b) => a + b, 0) / puntajes.length) : null;
        const kpiCump = document.getElementById('kpiCumplimiento');
        if (kpiCump) {
            kpiCump.textContent = prom !== null ? `${prom.toFixed(1)}%` : '—';
            kpiCump.classList.remove('tone-ok', 'tone-warn', 'tone-err');
            if (prom !== null) {
                if (prom >= 90) kpiCump.classList.add('tone-ok');
                else if (prom >= 75) kpiCump.classList.add('tone-warn');
                else kpiCump.classList.add('tone-err');
            }
        }
        const kpiCumpSub = document.getElementById('kpiCumplimientoSub');
        if (kpiCumpSub) {
            kpiCumpSub.textContent = puntajes.length
                ? `Basado en ${puntajes.length} inspección${puntajes.length === 1 ? '' : 'es'} evaluada${puntajes.length === 1 ? '' : 's'}`
                : 'Sin evaluaciones en este filtro';
        }

        const setEl = (id, txt) => { const el = document.getElementById(id); if (el) el.textContent = String(txt); };
        setEl('kpiSupervisiones', reps.length);
        const conPdf = reps.filter(r => sanitizarUrlSegura(r.url)).length;
        setEl('kpiSupervisionesSub', `${conPdf} con documento PDF disponible`);

        const activos = halsBase.filter(h => h.estado !== 'Cerrado');
        const cerrados = halsBase.filter(h => h.estado === 'Cerrado');
        setEl('kpiHallazgosActivos', activos.length);
        const abiertosCnt = activos.filter(h => h.estado === 'Abierto').length;
        const procesoCnt = activos.filter(h => h.estado === 'En Proceso').length;
        setEl('kpiHallazgosActivosSub', `${abiertosCnt} abierto${abiertosCnt === 1 ? '' : 's'} · ${procesoCnt} en proceso`);

        setEl('kpiHallazgosCerrados', cerrados.length);
        const horasList = cerrados.map(h => Number(h.horasResolucion)).filter(n => Number.isFinite(n) && n >= 0);
        if (horasList.length) {
            const promH = horasList.reduce((a, b) => a + b, 0) / horasList.length;
            const txtCierre = promH >= 48 ? `${(promH / 24).toFixed(1)} días` : `${promH.toFixed(1)} hrs`;
            setEl('kpiTiempoCierreSub', `Tiempo prom. de cierre: ${txtCierre}`);
        } else {
            setEl('kpiTiempoCierreSub', `Total registrados: ${halsBase.length}`);
        }

        setEl('cntTabSupervisiones', reps.length);
        setEl('cntTabHallazgos', halsBase.length);

        renderizarTablaSupervisiones(reps);
        renderizarListaHallazgos(halsVista);
    }

    function construirBadgeGeocercaHtml(rep) {
        const tieneGeo = typeof rep.geocercaFinOk === 'boolean' || typeof rep.geocercaInicioOk === 'boolean' || (Number(rep.geocercaRadioM) > 0);
        if (!tieneGeo) {
            return `<span class="cli-geo-inline is-none">—</span>`;
        }
        const ok = (rep.geocercaInicioOk !== false) && (rep.geocercaFinOk !== false);
        const dist = Number.isFinite(Number(rep.geocercaFinDistM))
            ? formatearDistanciaGeo(rep.geocercaFinDistM)
            : (Number.isFinite(Number(rep.geocercaInicioDistM)) ? formatearDistanciaGeo(rep.geocercaInicioDistM) : '');
        if (ok) {
            return `<span class="cli-geo-inline is-ok" title="Supervisión verificada dentro de la geocerca del sitio"><i class="fas fa-shield-alt"></i><span>En sitio${dist ? ` (${dist})` : ''}</span></span>`;
        }
        return `<span class="cli-geo-inline is-warn" title="Registrada fuera del radio configurado"><i class="fas fa-exclamation-triangle"></i><span>Fuera radio${dist ? ` (${dist})` : ''}</span></span>`;
    }

    function renderizarTablaSupervisiones(reps) {
        const tbody = document.getElementById('cliTablaSupervisiones');
        const mobileEl = document.getElementById('cliListaSupervisionesMovil');
        if (!tbody || !mobileEl) return;

        if (!reps.length) {
            tbody.innerHTML = `<tr><td colspan="7" class="cli-empty-cell">No hay reportes de supervisión que coincidan con el filtro seleccionado.</td></tr>`;
            mobileEl.innerHTML = `<div class="cli-empty-cell">No hay reportes de supervisión que coincidan con el filtro seleccionado.</div>`;
            return;
        }

        tbody.innerHTML = reps.map((rep, idx) => {
            const fechaTxt = formatearFechaCorta(rep.fechaIso, rep.fecha);
            const horaTxt = rep.hora ? String(rep.hora).slice(0, 5) : '';
            const sitioMain = rep.ubicacion || rep.proyecto || 'Sitio general';
            const sitioSub = rep.subUbicacion || (rep.ubicacion ? rep.proyecto : '');
            const scoreNum = (rep.puntaje !== null && rep.puntaje !== undefined && Number.isFinite(Number(rep.puntaje))) ? Number(rep.puntaje) : null;
            const scoreCls = scoreNum === null ? 'is-muted' : (scoreNum >= 90 ? 'is-ok' : (scoreNum >= 75 ? 'is-warn' : 'is-err'));
            const scoreTxt = scoreNum !== null ? `${scoreNum.toFixed(1)}%` : '—';
            const geoHtml = construirBadgeGeocercaHtml(rep);
            const halNum = Number(rep.hallazgos) || 0;
            const safePdf = sanitizarUrlSegura(rep.url);
            const pdfBtn = safePdf
                ? `<button type="button" class="cli-btn-pdf" data-open-pdf="${idx}"><i class="fas fa-file-pdf"></i><span>Ver PDF</span></button>`
                : `<span class="cli-cell-sub">Sin PDF</span>`;

            return `
                <tr>
                    <td>
                        <div class="cli-cell-main" style="font-variant-numeric:tabular-nums;">${escapeHtml(fechaTxt)}</div>
                        ${horaTxt ? `<div class="cli-cell-sub" style="font-variant-numeric:tabular-nums;">${escapeHtml(horaTxt)}</div>` : ''}
                    </td>
                    <td>
                        <div class="cli-cell-main">${escapeHtml(sitioMain)}</div>
                        ${sitioSub ? `<div class="cli-cell-sub">${escapeHtml(sitioSub)}</div>` : ''}
                    </td>
                    <td>${escapeHtml(rep.supervisor || '—')}</td>
                    <td class="text-center"><span class="cli-score-txt ${scoreCls}">${scoreTxt}</span></td>
                    <td class="text-center">${geoHtml}</td>
                    <td class="text-center" style="font-weight:700;font-variant-numeric:tabular-nums;">${halNum}</td>
                    <td class="text-end">${pdfBtn}</td>
                </tr>
            `;
        }).join('');

        mobileEl.innerHTML = reps.map((rep, idx) => {
            const fechaTxt = formatearFechaCorta(rep.fechaIso, rep.fecha);
            const horaTxt = rep.hora ? String(rep.hora).slice(0, 5) : '';
            const sitioMain = [rep.ubicacion || rep.proyecto, rep.subUbicacion].filter(Boolean).join(' · ') || 'Sitio general';
            const scoreNum = (rep.puntaje !== null && rep.puntaje !== undefined && Number.isFinite(Number(rep.puntaje))) ? Number(rep.puntaje) : null;
            const scoreCls = scoreNum === null ? 'is-muted' : (scoreNum >= 90 ? 'is-ok' : (scoreNum >= 75 ? 'is-warn' : 'is-err'));
            const scoreTxt = scoreNum !== null ? `${scoreNum.toFixed(1)}%` : '—';
            const geoHtml = construirBadgeGeocercaHtml(rep);
            const safePdf = sanitizarUrlSegura(rep.url);
            const pdfBtn = safePdf
                ? `<button type="button" class="cli-btn-pdf" data-open-pdf="${idx}"><i class="fas fa-file-pdf"></i><span>Ver PDF</span></button>`
                : '';

            return `
                <div class="cli-mobile-row">
                    <div class="cli-mobile-row-top">
                        <div>
                            <div class="cli-cell-main">${escapeHtml(sitioMain)}</div>
                            <div class="cli-cell-sub">${escapeHtml(fechaTxt)}${horaTxt ? ' · ' + escapeHtml(horaTxt) : ''} · ${escapeHtml(rep.supervisor || '—')}</div>
                        </div>
                        <span class="cli-score-txt ${scoreCls}">${scoreTxt}</span>
                    </div>
                    <div class="cli-mobile-row-foot">
                        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
                            ${geoHtml}
                            <span class="cli-cell-sub">${Number(rep.hallazgos) || 0} hallazgo(s)</span>
                        </div>
                        ${pdfBtn}
                    </div>
                </div>
            `;
        }).join('');

        // Bind botones PDF sobre la lista filtrada actual
        const bindPdfBtns = (root) => {
            root.querySelectorAll('button[data-open-pdf]').forEach(btn => {
                btn.addEventListener('click', () => {
                    const rep = reps[Number(btn.getAttribute('data-open-pdf'))];
                    if (rep) abrirModalPdf(rep);
                });
            });
        };
        bindPdfBtns(tbody);
        bindPdfBtns(mobileEl);
    }

    function renderizarListaHallazgos(hals) {
        const cont = document.getElementById('cliListaHallazgos');
        const sumEl = document.getElementById('cliHalSummaryTxt');
        if (sumEl) sumEl.textContent = `${hals.length} hallazgo${hals.length === 1 ? '' : 's'}`;
        if (!cont) return;

        if (!hals.length) {
            cont.innerHTML = `<div class="cli-empty-card" style="grid-column:1/-1;">No hay hallazgos registrados para el filtro seleccionado.</div>`;
            return;
        }

        cont.innerHTML = hals.map((h, idx) => {
            const estado = String(h.estado || 'Abierto');
            const stCls = estado === 'Cerrado' ? 'st-cerrado' : (estado === 'En Proceso' ? 'st-proceso' : 'st-abierto');
            const sitio = [h.ubicacion, h.subUbicacion].filter(Boolean).join(' · ') || h.proyecto || '';
            const fechaTxt = formatearFechaCorta(h.fechaCreacionIso, h.fechaCreacion);
            const fotoAntes = sanitizarUrlSegura(h.fotoAntesUrl);
            const fotoDespues = sanitizarUrlSegura(h.fotoDespuesUrl);

            let fotosHtml = '';
            if (fotoAntes || fotoDespues) {
                fotosHtml = `<div class="cli-hal-photos">`;
                if (fotoAntes) {
                    fotosHtml += `<button type="button" class="cli-photo-btn" data-img-idx="${idx}" data-img-tipo="antes">
                        <img src="${escapeHtml(convertirUrlDriveImagen(fotoAntes, 200))}" alt="Evidencia inicial" loading="lazy" referrerpolicy="no-referrer">
                        <span>Foto inicial</span>
                    </button>`;
                }
                if (fotoDespues) {
                    fotosHtml += `<button type="button" class="cli-photo-btn" data-img-idx="${idx}" data-img-tipo="despues">
                        <img src="${escapeHtml(convertirUrlDriveImagen(fotoDespues, 200))}" alt="Evidencia de cierre" loading="lazy" referrerpolicy="no-referrer">
                        <span>Foto cierre</span>
                    </button>`;
                }
                fotosHtml += `</div>`;
            }

            return `
                <article class="cli-hal-card">
                    <div class="cli-hal-top">
                        <div>
                            <div class="cli-hal-area">${escapeHtml(h.area || 'General')} · Prioridad ${escapeHtml(h.prioridad || 'Media')}</div>
                            <div class="cli-hal-site">${escapeHtml(sitio)}</div>
                        </div>
                        <span class="cli-status-label ${stCls}">${escapeHtml(estado)}</span>
                    </div>
                    <div class="cli-hal-title">${escapeHtml(h.hallazgo || 'Hallazgo registrado')}</div>
                    ${h.observacion ? `<div class="cli-hal-obs"><strong>Observación:</strong> ${escapeHtml(h.observacion)}</div>` : ''}
                    ${h.accionCorrectiva ? `<div class="cli-hal-action"><strong>Acción correctiva:</strong> ${escapeHtml(h.accionCorrectiva)}</div>` : ''}
                    ${fotosHtml}
                    <div class="cli-hal-foot">
                        <span><i class="far fa-calendar"></i> ${escapeHtml(fechaTxt)}</span>
                        <span>${h.fechaCierre ? `Cerrado: ${escapeHtml(formatearFechaCorta(h.fechaCierre, h.fechaCierre))}` : (h.fechaLimite ? `Límite: ${escapeHtml(formatearFechaCorta(h.fechaLimite, h.fechaLimite))}` : '')}</span>
                    </div>
                </article>
            `;
        }).join('');

        cont.querySelectorAll('button[data-img-idx]').forEach(btn => {
            btn.addEventListener('click', () => {
                const h = hals[Number(btn.getAttribute('data-img-idx'))];
                const tipo = btn.getAttribute('data-img-tipo');
                if (!h) return;
                const url = tipo === 'despues' ? h.fotoDespuesUrl : h.fotoAntesUrl;
                const titulo = tipo === 'despues' ? 'Evidencia de cierre' : 'Evidencia inicial';
                const sub = `${h.area || 'General'} · ${h.hallazgo || ''}`;
                abrirModalImagen(url, titulo, sub);
            });
        });
    }

    // ==================== MODALES (PDF / IMAGEN / CAMBIAR CLAVE) ====================
    function abrirModalPdf(rep) {
        const safeUrl = sanitizarUrlSegura(rep && rep.url);
        if (!safeUrl) return;
        const previewUrl = convertirUrlDrivePreview(safeUrl);
        document.getElementById('cliPdfTitle').textContent = `${rep.proyecto || 'Reporte'}${rep.ubicacion ? ' · ' + rep.ubicacion : ''}`;
        document.getElementById('cliPdfSub').textContent = `${formatearFechaCorta(rep.fechaIso, rep.fecha)} · Supervisor: ${rep.supervisor || '—'}`;
        document.getElementById('cliPdfFrame').src = previewUrl;
        document.getElementById('cliPdfBackdrop').classList.add('open');
        document.getElementById('cliPdfModal').classList.add('open');
        document.body.style.overflow = 'hidden';
    }

    function cerrarModalPdf() {
        document.getElementById('cliPdfBackdrop').classList.remove('open');
        document.getElementById('cliPdfModal').classList.remove('open');
        document.getElementById('cliPdfFrame').src = 'about:blank';
        document.body.style.overflow = '';
    }

    function abrirModalImagen(url, titulo, sub) {
        const safeUrl = sanitizarUrlSegura(url);
        if (!safeUrl) return;
        document.getElementById('cliImgTitle').textContent = titulo || 'Evidencia fotográfica';
        document.getElementById('cliImgSub').textContent = sub || '';
        document.getElementById('cliImgPreview').src = convertirUrlDriveImagen(safeUrl, 1200);
        document.getElementById('cliImgBackdrop').classList.add('open');
        document.getElementById('cliImgModal').classList.add('open');
        document.body.style.overflow = 'hidden';
    }

    function cerrarModalImagen() {
        document.getElementById('cliImgBackdrop').classList.remove('open');
        document.getElementById('cliImgModal').classList.remove('open');
        document.getElementById('cliImgPreview').src = '';
        document.body.style.overflow = '';
    }

    async function abrirModalCambiarClaveCliente() {
        if (!sesionCliente || !window.Swal || !window.SUPERVISION_FB) return;
        let ok = false;
        await Swal.fire({
            title: 'Cambiar contraseña',
            html: `
                <div style="text-align:left;font-size:0.86rem;">
                    <p style="margin:0 0 12px;color:#64748b;">${escapeHtml(sesionCliente.email)}</p>
                    <label style="display:block;font-weight:700;margin-bottom:4px;">Contraseña actual</label>
                    <input id="cliSwalPwdCur" type="password" class="swal2-input" style="margin:0 0 10px;width:100%;" autocomplete="current-password">
                    <label style="display:block;font-weight:700;margin-bottom:4px;">Nueva contraseña (mín. 6 car.)</label>
                    <input id="cliSwalPwdNew" type="password" class="swal2-input" style="margin:0 0 10px;width:100%;" autocomplete="new-password">
                    <label style="display:block;font-weight:700;margin-bottom:4px;">Confirmar nueva contraseña</label>
                    <input id="cliSwalPwdRep" type="password" class="swal2-input" style="margin:0;width:100%;" autocomplete="new-password">
                </div>
            `,
            showCloseButton: true,
            showCancelButton: false,
            confirmButtonText: 'Actualizar contraseña',
            confirmButtonColor: '#1d4ed8',
            preConfirm: async () => {
                const cur = document.getElementById('cliSwalPwdCur')?.value || '';
                const nw = document.getElementById('cliSwalPwdNew')?.value || '';
                const rep = document.getElementById('cliSwalPwdRep')?.value || '';
                if (!cur) { Swal.showValidationMessage('Ingresa tu contraseña actual.'); return false; }
                if (nw.length < 6) { Swal.showValidationMessage('La nueva contraseña debe tener al menos 6 caracteres.'); return false; }
                if (nw !== rep) { Swal.showValidationMessage('Las contraseñas nuevas no coinciden.'); return false; }
                try {
                    await window.SUPERVISION_FB.cambiarPasswordPropia({ passwordActual: cur, passwordNueva: nw });
                    ok = true;
                    return true;
                } catch (err) {
                    Swal.showValidationMessage(err?.message || 'No se pudo actualizar la contraseña.');
                    return false;
                }
            }
        });
        if (ok) {
            Swal.fire({
                icon: 'success',
                title: 'Contraseña actualizada',
                toast: true, position: 'top-end', showConfirmButton: false, timer: 2400
            });
        }
    }

    // ==================== ACTIVACIÓN DE SESIÓN ====================
    function activarDashboardCliente(ses) {
        sesionCliente = ses;
        document.getElementById('cliHeroEmpresa').textContent = (ses.empresa || 'PORTAL EJECUTIVO DE CLIENTES').toUpperCase();
        document.getElementById('cliHeroProyecto').textContent = ses.proyecto || 'Proyecto asignado';
        const scopeTxt = ses.ubicacion
            ? [ses.ubicacion, ses.subUbicacion].filter(Boolean).join(' · ')
            : 'Todas las ubicaciones del proyecto';
        document.getElementById('cliHeroScope').innerHTML = `<i class="fas fa-location-dot"></i> ${escapeHtml(scopeTxt)}`;
        document.getElementById('cliHeroContacto').innerHTML = `<i class="fas fa-user"></i> ${escapeHtml(ses.nombre || ses.email)}`;
        mostrarVista('dashboard');
        cargarDatosCliente(false);
    }

    async function inicializarPortal() {
        aplicarTema(document.documentElement.classList.contains('modo-oscuro'), false);
        bindEventos();

        if (!window.SUPERVISION_FB || typeof window.SUPERVISION_FB.resolverSesionClienteActualFirebase !== 'function') {
            mostrarVista('login');
            mostrarMensajeLogin('No se pudo inicializar el servicio de autenticación. Recarga la página.', 'err');
            return;
        }

        try {
            const ses = await window.SUPERVISION_FB.resolverSesionClienteActualFirebase();
            if (ses && ses.role === 'cliente') {
                activarDashboardCliente(ses);
                return;
            }
            mostrarVista('login');
            const noticeEl = document.getElementById('cliInternalNotice');
            const noticeTxt = document.getElementById('cliInternalNoticeText');
            if (ses && ses.role === 'interno' && noticeEl && noticeTxt) {
                noticeTxt.textContent = `Tienes una sesión interna activa (${ses.nombre || ses.email}). Para entrar como cliente, inicia sesión abajo con el correo y contraseña del cliente, o vuelve al módulo interno.`;
                noticeEl.style.display = 'block';
            }
        } catch (err) {
            console.warn('Error verificando sesión de cliente:', err);
            mostrarVista('login');
        }
    }

    function bindEventos() {
        document.getElementById('btnCliTema')?.addEventListener('click', () => {
            aplicarTema(!document.documentElement.classList.contains('modo-oscuro'), true);
        });

        document.getElementById('cliTogglePass')?.addEventListener('click', () => {
            const inp = document.getElementById('cliPassInput');
            const btn = document.getElementById('cliTogglePass');
            if (!inp || !btn) return;
            const show = inp.type === 'password';
            inp.type = show ? 'text' : 'password';
            btn.innerHTML = show ? '<i class="fas fa-eye-slash"></i>' : '<i class="fas fa-eye"></i>';
        });

        document.getElementById('cliBtnForgot')?.addEventListener('click', async () => {
            ocultarMensajesLogin();
            const email = (document.getElementById('cliEmailInput')?.value || '').trim();
            if (!email || !email.includes('@')) {
                mostrarMensajeLogin('Escribe primero tu correo arriba y luego presiona "¿Olvidaste tu contraseña?".', 'err');
                document.getElementById('cliEmailInput')?.focus();
                return;
            }
            const btn = document.getElementById('cliBtnForgot');
            btn.disabled = true;
            try {
                await window.SUPERVISION_FB.restablecerPasswordCorreo(email);
                mostrarMensajeLogin(`Enviamos un enlace de recuperación a ${email}. Revisa tu bandeja de entrada o Spam.`, 'ok');
            } catch (err) {
                mostrarMensajeLogin(err?.message || 'No se pudo enviar el enlace de recuperación.', 'err');
            } finally {
                btn.disabled = false;
            }
        });

        document.getElementById('cliLoginForm')?.addEventListener('submit', async (ev) => {
            ev.preventDefault();
            ocultarMensajesLogin();
            const email = (document.getElementById('cliEmailInput')?.value || '').trim();
            const password = document.getElementById('cliPassInput')?.value || '';
            if (!email || !email.includes('@')) {
                mostrarMensajeLogin('Ingresa un correo electrónico válido.', 'err');
                return;
            }
            if (password.length < 6) {
                mostrarMensajeLogin('La contraseña debe tener al menos 6 caracteres.', 'err');
                return;
            }

            const btn = document.getElementById('cliBtnSubmit');
            btn.disabled = true;
            btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i><span>Ingresando...</span>';
            try {
                const ses = await window.SUPERVISION_FB.iniciarSesionClienteCorreo({ email, password });
                const noticeEl = document.getElementById('cliInternalNotice');
                if (noticeEl) noticeEl.style.display = 'none';
                activarDashboardCliente(ses);
            } catch (err) {
                mostrarMensajeLogin(err?.message || 'No se pudo iniciar sesión.', 'err');
            } finally {
                btn.disabled = false;
                btn.innerHTML = '<i class="fas fa-sign-in-alt"></i><span>Ingresar al Portal</span>';
            }
        });

        document.getElementById('btnCliRefrescar')?.addEventListener('click', () => cargarDatosCliente(true));
        document.getElementById('btnCliCambiarClave')?.addEventListener('click', abrirModalCambiarClaveCliente);
        document.getElementById('btnCliSalir')?.addEventListener('click', async () => {
            sesionCliente = null;
            reportesRaw = [];
            hallazgosRaw = [];
            try { await window.SUPERVISION_FB.cerrarSesionGoogle(); } catch (e) {}
            const pInp = document.getElementById('cliPassInput');
            if (pInp) pInp.value = '';
            mostrarVista('login');
        });

        // Filtros
        document.getElementById('cliFiltroMes')?.addEventListener('change', (e) => {
            filtroMes = e.target.value || 'TODOS';
            renderizarTodo();
        });
        document.getElementById('cliFiltroUbic')?.addEventListener('change', (e) => {
            filtroUbic = e.target.value || 'TODAS';
            renderizarTodo();
        });
        document.getElementById('cliBuscarInput')?.addEventListener('input', (e) => {
            filtroBusqueda = e.target.value || '';
            renderizarTodo();
        });

        // Tabs
        document.querySelectorAll('.cli-tab-btn[data-cli-tab]').forEach(btn => {
            btn.addEventListener('click', () => {
                tabActiva = btn.getAttribute('data-cli-tab') || 'supervisiones';
                document.querySelectorAll('.cli-tab-btn[data-cli-tab]').forEach(b => {
                    const active = b.getAttribute('data-cli-tab') === tabActiva;
                    b.classList.toggle('active', active);
                    b.setAttribute('aria-selected', active ? 'true' : 'false');
                });
                document.getElementById('cliPanelSupervisiones')?.classList.toggle('active', tabActiva === 'supervisiones');
                document.getElementById('cliPanelHallazgos')?.classList.toggle('active', tabActiva === 'hallazgos');
            });
        });

        // Segmento estado hallazgos
        document.querySelectorAll('.cli-seg-btn[data-hal-estado]').forEach(btn => {
            btn.addEventListener('click', () => {
                filtroEstadoHal = btn.getAttribute('data-hal-estado') || 'TODOS';
                document.querySelectorAll('.cli-seg-btn[data-hal-estado]').forEach(b => {
                    b.classList.toggle('active', b.getAttribute('data-hal-estado') === filtroEstadoHal);
                });
                renderizarListaHallazgos(obtenerHallazgosFiltrados(true));
            });
        });

        // Modales
        document.getElementById('btnCliPdfClose')?.addEventListener('click', cerrarModalPdf);
        document.getElementById('cliPdfBackdrop')?.addEventListener('click', cerrarModalPdf);
        document.getElementById('btnCliImgClose')?.addEventListener('click', cerrarModalImagen);
        document.getElementById('cliImgBackdrop')?.addEventListener('click', cerrarModalImagen);
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                cerrarModalPdf();
                cerrarModalImagen();
            }
        });
    }

    document.addEventListener('DOMContentLoaded', inicializarPortal);
})();
