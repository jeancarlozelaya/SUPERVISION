// ==================== IMPORTACIÓN MASIVA DESDE EXCEL (10 COLUMNAS) ====================
(function (global) {
    'use strict';

    const COLUMNAS_PLANTILLA = [
        'Identidad',
        'Nombre Completo',
        'Fecha de Nacimiento',
        'Sexo',
        'Móvil',
        'Foto',
        'Contacto de Emergencia',
        'Móvil de Emergencia',
        'Fecha de Inicio',
        'Contrato'
    ];

    function normHeader(h) {
        return String(h || '')
            .trim()
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[^a-z0-9]+/g, ' ')
            .trim();
    }

    function formatearIdentidadStr(val) {
        const d = String(val || '').replace(/\D/g, '').slice(0, 13);
        if (d.length === 13) return `${d.slice(0, 4)}-${d.slice(4, 8)}-${d.slice(8)}`;
        return String(val || '').trim();
    }

    function formatearMovilStr(val) {
        const d = String(val || '').replace(/\D/g, '').slice(0, 8);
        if (d.length === 8) return `${d.slice(0, 4)}-${d.slice(4)}`;
        return String(val || '').trim();
    }

    function normalizarSexo(val) {
        const s = normHeader(val);
        if (!s) return 'Masculino';
        if (s.startsWith('f') || s.includes('muj')) return 'Femenino';
        return 'Masculino';
    }

    function normalizarContratoExcel(val) {
        const s = normHeader(val);
        if (!s) return '6 meses';
        if (s.includes('12') || s.includes('ano') || s.includes('perm') || s.includes('indef')) return '12 meses';
        return '6 meses';
    }

    function normalizarFechaExcel(val) {
        if (val === undefined || val === null || val === '') return '';
        if (typeof val === 'number' && val > 1000 && val < 80000) {
            // Número serial de Excel (1900 date system)
            const utcDays = Math.floor(val - 25569);
            const dt = new Date(utcDays * 86400 * 1000);
            if (!isNaN(dt.getTime())) {
                return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
            }
        }
        if (val instanceof Date && !isNaN(val.getTime())) {
            return `${val.getFullYear()}-${String(val.getMonth() + 1).padStart(2, '0')}-${String(val.getDate()).padStart(2, '0')}`;
        }
        const s = String(val).trim();
        if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
        const mDMY = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})$/);
        if (mDMY) {
            let y = parseInt(mDMY[3], 10);
            if (y < 100) y += y >= 50 ? 1900 : 2000;
            const m = parseInt(mDMY[2], 10);
            const d = parseInt(mDMY[1], 10);
            if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
                return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
            }
        }
        const dt = new Date(s);
        if (!isNaN(dt.getTime())) {
            return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
        }
        return '';
    }

    function obtenerCampoFila(row, aliases) {
        const keys = Object.keys(row || {});
        for (const alias of aliases) {
            const kNorm = normHeader(alias);
            const foundKey = keys.find(k => normHeader(k) === kNorm);
            if (foundKey !== undefined) return row[foundKey];
        }
        return '';
    }

    function descargarPlantillaExcel() {
        if (typeof XLSX === 'undefined') {
            Swal.fire({ icon: 'error', title: 'Librería no disponible', text: 'Recarga la página para habilitar Excel.' });
            return;
        }
        const filaEjemplo = {
            'Identidad': '0801-1995-12345',
            'Nombre Completo': 'Juan Carlos Pérez López',
            'Fecha de Nacimiento': '1995-04-18',
            'Sexo': 'Masculino',
            'Móvil': '9988-7766',
            'Foto': '',
            'Contacto de Emergencia': 'María López',
            'Móvil de Emergencia': '9911-2233',
            'Fecha de Inicio': new Date().toISOString().slice(0, 10),
            'Contrato': '6 meses'
        };
        const ws = XLSX.utils.json_to_sheet([filaEjemplo], { header: COLUMNAS_PLANTILLA });
        ws['!cols'] = [
            { wch: 18 }, { wch: 30 }, { wch: 20 }, { wch: 12 }, { wch: 14 },
            { wch: 28 }, { wch: 26 }, { wch: 20 }, { wch: 16 }, { wch: 14 }
        ];
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Colaboradores');
        XLSX.writeFile(wb, 'Plantilla_Colaboradores.xlsx');
    }

    async function abrirModalImportarExcel(onSuccess) {
        const esSuper = window.PB_PERFILES && typeof window.PB_PERFILES.esSuperAdmin === 'function'
            ? window.PB_PERFILES.esSuperAdmin()
            : false;
        if (!esSuper) {
            Swal.fire({ icon: 'warning', title: 'Acceso restringido', text: 'Solo el administrador principal puede importar archivos de Excel.' });
            return;
        }
        const perfil = window.PB_PERFILES ? window.PB_PERFILES.obtenerActivo() : null;
        if (!perfil) {
            Swal.fire({ icon: 'info', title: 'Selecciona un perfil', text: 'Crea o selecciona un perfil de proyecto antes de importar.' });
            return;
        }

        const datosActuales = await PB_DB.obtenerDatosPrincipales();
        const idsExistentes = new Set(
            (datosActuales.activos || []).map(c => String(c.identidad || '').replace(/\D/g, '')).filter(Boolean)
        );

        let registrosValidos = [];
        const etiquetaPerfil = window.PB_PERFILES.formatearEtiqueta(perfil);

        const esc = (s) => String(s || '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));

        const res = await Swal.fire({
            title: 'Importar Colaboradores desde Excel',
            width: '860px',
            html: `
                <div class="text-start">
                    <div class="alert alert-info py-2 px-3 small mb-3">
                        <i class="fas fa-building me-1"></i> Destino: <strong>${esc(etiquetaPerfil)}</strong>
                    </div>
                    <div class="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
                        <label class="btn btn-primary btn-sm mb-0" for="pb-input-excel-file">
                            <i class="fas fa-file-excel me-1"></i> Seleccionar archivo (.xlsx / .xls / .csv)
                        </label>
                        <input type="file" id="pb-input-excel-file" accept=".xlsx,.xls,.csv" style="display:none;">
                        <button type="button" id="pb-btn-descargar-plantilla" class="btn btn-outline-secondary btn-sm">
                            <i class="fas fa-download me-1"></i> Descargar plantilla
                        </button>
                    </div>
                    <div class="small text-muted mb-2">
                        Columnas esperadas: <code>Identidad</code>, <code>Nombre Completo</code>, <code>Fecha de Nacimiento</code>, <code>Sexo</code>, <code>Móvil</code>, <code>Foto</code>, <code>Contacto de Emergencia</code>, <code>Móvil de Emergencia</code>, <code>Fecha de Inicio</code>, <code>Contrato</code>.
                    </div>
                    <div id="pb-excel-preview" class="border rounded p-2" style="max-height: 320px; overflow: auto; font-size: 0.82rem;">
                        <div class="text-center text-muted py-4">
                            <i class="fas fa-upload fa-2x mb-2 opacity-50"></i><br>
                            Selecciona un archivo de Excel para previsualizar los colaboradores.
                        </div>
                    </div>
                </div>`,
            showCancelButton: true,
            confirmButtonText: '<i class="fas fa-check me-1"></i> Importar colaboradores',
            cancelButtonText: 'Cancelar',
            didOpen: (popup) => {
                const btnPlantilla = popup.querySelector('#pb-btn-descargar-plantilla');
                const fileInput = popup.querySelector('#pb-input-excel-file');
                const preview = popup.querySelector('#pb-excel-preview');
                const confirmBtn = Swal.getConfirmButton();
                if (confirmBtn) confirmBtn.disabled = true;

                btnPlantilla.addEventListener('click', descargarPlantillaExcel);
                fileInput.addEventListener('change', async (ev) => {
                    const file = ev.target.files && ev.target.files[0];
                    if (!file) return;
                    if (typeof XLSX === 'undefined') {
                        preview.innerHTML = '<div class="text-danger p-3">No se cargó la librería de Excel. Recarga la página.</div>';
                        return;
                    }
                    try {
                        const buf = await file.arrayBuffer();
                        const wb = XLSX.read(buf, { type: 'array', cellDates: true });
                        const sheetName = wb.SheetNames[0];
                        const ws = wb.Sheets[sheetName];
                        const rows = XLSX.utils.sheet_to_json(ws, { defval: '' });

                        registrosValidos = [];
                        const idsEnArchivo = new Set();
                        const filasHtml = [];
                        let duplicados = 0;
                        let invalidos = 0;

                        rows.forEach((r, idx) => {
                            const identidad = formatearIdentidadStr(obtenerCampoFila(r, ['Identidad', 'ID', 'DNI']));
                            const nombre = String(obtenerCampoFila(r, ['Nombre Completo', 'Nombre', 'Colaborador']) || '').trim();
                            const fechaNacimiento = normalizarFechaExcel(obtenerCampoFila(r, ['Fecha de Nacimiento', 'Nacimiento']));
                            const sexo = normalizarSexo(obtenerCampoFila(r, ['Sexo', 'Genero', 'Género']));
                            const movil = formatearMovilStr(obtenerCampoFila(r, ['Móvil', 'Movil', 'Telefono', 'Teléfono', 'Celular']));
                            const fotoUrl = String(obtenerCampoFila(r, ['Foto', 'FotoUrl', 'URL Foto']) || '').trim();
                            const contactoEmergencia = String(obtenerCampoFila(r, ['Contacto de Emergencia', 'Contacto Emergencia', 'Emergencia']) || '').trim();
                            const movilEmergencia = formatearMovilStr(obtenerCampoFila(r, ['Móvil de Emergencia', 'Movil de Emergencia', 'Telefono Emergencia', 'Teléfono de Emergencia']));
                            const fechaInicio = normalizarFechaExcel(obtenerCampoFila(r, ['Fecha de Inicio', 'Fecha Inicio', 'Fecha de Ingreso', 'Ingreso'])) || new Date().toISOString().slice(0, 10);
                            const duracionContrato = normalizarContratoExcel(obtenerCampoFila(r, ['Contrato', 'Duracion Contrato', 'Duración Contrato', 'Tipo de Contrato']));

                            if (!identidad && !nombre) return; // Fila vacía

                            const idDigits = identidad.replace(/\D/g, '');
                            let estado = '<span class="badge bg-success">Listo</span>';
                            if (!identidad || !nombre) {
                                invalidos++;
                                estado = '<span class="badge bg-danger">Falta ID/Nombre</span>';
                            } else if (idsExistentes.has(idDigits) || idsEnArchivo.has(idDigits)) {
                                duplicados++;
                                estado = '<span class="badge bg-warning text-dark">Duplicado</span>';
                            } else {
                                idsEnArchivo.add(idDigits);
                                registrosValidos.push({
                                    identidad,
                                    nombre,
                                    fechaNacimiento,
                                    sexo,
                                    movil,
                                    fotoUrl,
                                    contactoEmergencia,
                                    movilEmergencia,
                                    fechaInicio,
                                    duracionContrato,
                                    contrato: duracionContrato,
                                    estado: 'Activo'
                                });
                            }

                            filasHtml.push(`
                                <tr>
                                    <td>${idx + 2}</td>
                                    <td>${estado}</td>
                                    <td class="text-nowrap">${esc(identidad)}</td>
                                    <td>${esc(nombre)}</td>
                                    <td class="text-nowrap">${esc(fechaInicio)}</td>
                                    <td>${esc(duracionContrato)}</td>
                                </tr>`);
                        });

                        preview.innerHTML = `
                            <div class="d-flex flex-wrap gap-2 mb-2">
                                <span class="badge bg-success">Válidos: ${registrosValidos.length}</span>
                                <span class="badge bg-warning text-dark">Duplicados omitidos: ${duplicados}</span>
                                <span class="badge bg-danger">Con error: ${invalidos}</span>
                            </div>
                            <table class="table table-sm table-striped mb-0">
                                <thead>
                                    <tr><th>Fila</th><th>Estado</th><th>Identidad</th><th>Nombre Completo</th><th>Inicio</th><th>Contrato</th></tr>
                                </thead>
                                <tbody>${filasHtml.join('') || '<tr><td colspan="6" class="text-center text-muted">Sin filas legibles.</td></tr>'}</tbody>
                            </table>`;

                        if (confirmBtn) confirmBtn.disabled = registrosValidos.length === 0;
                    } catch (err) {
                        preview.innerHTML = `<div class="text-danger p-3">Error al leer el archivo: ${esc(err.message)}</div>`;
                        if (confirmBtn) confirmBtn.disabled = true;
                    }
                });
            },
            preConfirm: () => {
                if (!registrosValidos.length) {
                    Swal.showValidationMessage('No hay colaboradores válidos para importar.');
                    return false;
                }
                return registrosValidos;
            }
        });

        if (!res.isConfirmed || !Array.isArray(res.value) || res.value.length === 0) return;

        const lista = res.value;
        const autor = (typeof obtenerUsuarioActualSup === 'function') ? obtenerUsuarioActualSup() : { nombre: 'Usuario', foto: '' };

        await PB_DB.agregarPendiente({
            titulo: `Importación Excel (${lista.length} colaboradores)`,
            detalle: lista.slice(0, 3).map(c => c.nombre).join(', ') + (lista.length > 3 ? '...' : ''),
            destino: 'principal',
            accion: 'registrar_colaboradores_masivo',
            envioId: typeof generarEnvioId === 'function' ? generarEnvioId('excel') : ('env_excel_' + Date.now()),
            autorNombre: autor.nombre || '',
            autorFoto: autor.foto || '',
            payload: { datos: JSON.stringify(lista) }
        });

        // Actualizar caché local inmediatamente para que aparezcan tanto en Dashboard como en Personal Activo
        await PB_DB.actualizarDatosPrincipales(cache => {
            cache.activos = Array.isArray(cache.activos) ? cache.activos : [];
            cache.ingresos = Array.isArray(cache.ingresos) ? cache.ingresos : [];
            const existentes = new Set(cache.activos.map(c => String(c.identidad || '').replace(/\D/g, '')));
            lista.forEach(col => {
                const key = String(col.identidad || '').replace(/\D/g, '');
                if (!existentes.has(key)) {
                    existentes.add(key);
                    cache.activos.push({
                        ...col,
                        modificadoPor: autor.nombre || '',
                        modificadoPorFoto: autor.foto || '',
                        modificadoEn: new Date().toISOString(),
                        _pendienteSync: true
                    });
                    cache.ingresos.push({
                        identidad: col.identidad,
                        nombre: col.nombre,
                        fechaInicio: col.fechaInicio,
                        sexo: col.sexo,
                        duracionContrato: col.duracionContrato
                    });
                }
            });
            return cache;
        });

        PB_DB.notificarCambio('datos_actualizados');
        if (typeof onSuccess === 'function') onSuccess(lista.length);

        const syncResp = await Swal.fire({
            icon: 'success',
            title: `${lista.length} colaborador(es) importados`,
            text: 'Ya aparecen en Personal Activo y Dashboard. ¿Deseas sincronizar con el servidor ahora?',
            showCancelButton: true,
            confirmButtonText: '<i class="fas fa-cloud-upload-alt me-1"></i> Sincronizar ahora',
            cancelButtonText: 'Más tarde'
        });

        if (syncResp.isConfirmed && window.PB_SYNC) {
            await window.PB_SYNC.sincronizarTodo();
            if (typeof onSuccess === 'function') onSuccess(lista.length);
        }
    }

    global.PB_IMPORTAR = {
        descargarPlantillaExcel,
        abrirModalImportarExcel
    };
})(window);
