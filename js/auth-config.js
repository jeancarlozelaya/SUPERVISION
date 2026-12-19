/**
 * Configuración central de acceso y permisos por rol de PIBRISA (CCG).
 * Compatible con GitHub Pages (/CCG/) y servidor local Node/Express (/).
 *
 * CÓMO ACTIVAR O DESACTIVAR EL ACCESO PARA COLABORADORES:
 *  - false (ACTUAL): Solo ingresan las identidades maestras (Modo Administrador).
 *  - true:           Las identidades maestras ingresan como Administrador (ven todo)
 *                    y el resto del personal activo se valida con Google Sheets
 *                    (contraseña + datos personales) y solo ve las rutas listadas
 *                    en COLLABORATOR_ALLOWED_PATHS.
 *
 * CÓMO AGREGAR UNA NUEVA IDENTIDAD MAESTRA (sin escribirla en texto plano):
 *  Abre la consola del navegador en cualquier página de la app y ejecuta:
 *      window.PibrisaAuth.hashIdentidad('0000-0000-00000')
 *  Luego agrega el par [h1, h2] resultante al arreglo MASTER_IDENTITY_HASHES.
 */
(function (global) {
    'use strict';

    global.PIBRISA_AUTH_CONFIG = Object.freeze({
        // INTERRUPTOR PRINCIPAL (dejar en false mientras no se habilite el acceso general)
        ALLOW_COLLABORATOR_LOGIN: false,

        // Identidades maestras (Modo Administrador) almacenadas como doble hash [h1, h2]
        // para no exponer números de identidad en texto plano en el repositorio público.
        MASTER_IDENTITY_HASHES: Object.freeze([
            Object.freeze([777634903, 871375198]),
            Object.freeze([74442903, 645221230]),
            Object.freeze([31908069, 8712092]),
            Object.freeze([32124916, 8891927]),
            Object.freeze([776072165, 78206550]),
            Object.freeze([821738295, 745019070])
        ]),

        // Clave unificada de Modo Administrador almacenada como doble hash [h1, h2]
        // (nunca en texto plano). Para rotarla ejecuta en consola:
        //   window.PibrisaAuth.hashClaveAdmin('tuNuevaClave')
        ADMIN_PASSWORD_HASHES: Object.freeze([
            Object.freeze([3821860703, 712208756])
        ]),

        // Intervalos de validación silenciosa de sesión contra Google Sheets (solo colaboradores)
        SESSION_VALIDATE_INTERVAL_MS: 10 * 60 * 1000,   // 10 minutos
        SESSION_VISIBILITY_COOLDOWN_MS: 15 * 1000,      // 15 segundos al volver a la pestaña

        // Rutas permitidas para colaboradores cuando ALLOW_COLLABORATOR_LOGIN = true.
        // Rutas relativas desde la raíz del proyecto (no distingue mayúsculas/minúsculas).
        // Puedes agregar o comentar cualquier línea para mostrar u ocultar esa página.
        COLLABORATOR_ALLOWED_PATHS: Object.freeze([
            // Sistema y navegación principal
            'index.html',
            'login.html',
            '404.html',
            'offline.html',
            'QR.html',

            // Módulos directos en el menú principal
            'Control de Llaves.html',
            'Registro de Participación.html',

            // Gestión y Bienestar
            'Gestión y Bienestar/Pag - Gestión y Bienestar.html',

            // Primeros Pasos
            'Primeros Pasos/Pag - Primeros Pasos.html',
            'Primeros Pasos/Actualización de Datos.html',
            'Primeros Pasos/Actualización de Fotos.html',
            'Primeros Pasos/Grupos de WhatsApp.html',
            'Primeros Pasos/Pag - Presentaciones.html',

            // Revisión & Rutinas
            'Revisión & Rutinas/Pag - Revisión & Rutinas.html',
            'Revisión & Rutinas/Desglose de Rutinas.html',
            'Revisión & Rutinas/Revisión de Bitácoras.html',
            'Revisión & Rutinas/Rutinas de Limpieza.html',

            // Reportería (solo PEPS, Residuos, Elaboración de Exámenes y Liberación visibles)
            'Reportería/Pag - Reportería.html',
            'Reportería/Gastos de Insumos/Pag - Gastos & Devoluciones.html',
            'Reportería/Gastos de Insumos/Control de PEPS de Insumos.html',
            'Reportería/Gestión de Residuos/Pag - Residuos.html',
            'Reportería/Gestión de Residuos/Registro de Residuos.html',
            'Reportería/Gestión de Exámenes/Pag - Gestión de Exámenes.html',
            'Reportería/Gestión de Exámenes/Elaboración de Exámenes.html',
            'Reportería/Liberación de Responsabilidad/Pag - Liberación de Responsabilidad.html',
            'Reportería/Liberación de Responsabilidad/Liberación de Responsabilidad.html',
            'Reportería/Supervisión/Pag - Reporte de Supervisión.html',
            'Reportería/Supervisión/Seguimiento de Hallazgos.html'
        ])
    });
})(window);
