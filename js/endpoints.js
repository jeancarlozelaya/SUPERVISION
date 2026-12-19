/**
 * Registro centralizado de TODOS los endpoints de Google Apps Script de PIBRISA (CCG).
 * Compatible con GitHub Pages (/CCG/) y servidor Node/Express en raíz (/).
 *
 * Total de endpoints registrados: 44 (100% unificados en 12 Google Apps Scripts: PIBRISA 01-12)
 * Cuando redeployes un Apps Script con una nueva URL, actualízala aquí una sola vez.
 */
(function (global) {
    'use strict';

    global.PIBRISA_ENDPOINTS = Object.freeze({
        ACTIVIDADES_REVISION: 'https://script.google.com/macros/s/AKfycbzqoAnVu3FjwuUVqkfF6Uv9L0PTFl0OZwrQG5tMr0D2Vp8DRFNxDP3zGjDl8ZFGHqTY/exec',
        ASPIRADORAS_DATOS: 'https://script.google.com/macros/s/AKfycby1SlzkpTiYzo82CW20ptIbPvXEmzYm8TFeA24XQWC3FAMddYxSvfP0kOnN_k897wCdEw/exec',
        AUTH_COLABORADORES: 'https://script.google.com/macros/s/AKfycbzqcWug6A0Je0f8qnxqEJMebDifpu49Xy8ANmsZuaXwL_Q027OQoCZeeC_7jl80C1NwTQ/exec',
        BUZON_SUGERENCIAS: 'https://script.google.com/macros/s/AKfycbyeZahBmO8b3TH9Oo9-XOQThnBwOo9u52R-1sTtGmbctT1W6wi-Pp3UjAOCDt1Z930/exec',
        DEVOLUCIONES_ENVIAR: 'https://script.google.com/macros/s/AKfycby4vHmykcI3nttQgVopnYwu9DyYrlt_MFN_NLYI0w6GXY-EwkZUkigLsoA-lcgi-kcgFg/exec',
        DEVOLUCIONES_OBTENER: 'https://script.google.com/macros/s/AKfycby4vHmykcI3nttQgVopnYwu9DyYrlt_MFN_NLYI0w6GXY-EwkZUkigLsoA-lcgi-kcgFg/exec',
        EMPLEADOS_ENVIAR: 'https://script.google.com/macros/s/AKfycbzqcWug6A0Je0f8qnxqEJMebDifpu49Xy8ANmsZuaXwL_Q027OQoCZeeC_7jl80C1NwTQ/exec',
        EMPLEADOS_GLOBAL: 'https://script.google.com/macros/s/AKfycbw3tZCykeQY12DKJK80j7mBIm5hl2-bpJ2vswy5lPVG48j0jAm_Ry32cGCtiqEfr78/exec',
        EMPLEADOS_OBTENER: 'https://script.google.com/macros/s/AKfycbzqcWug6A0Je0f8qnxqEJMebDifpu49Xy8ANmsZuaXwL_Q027OQoCZeeC_7jl80C1NwTQ/exec',
        ENCUESTAS_ADMIN: 'https://script.google.com/macros/s/AKfycbyeZahBmO8b3TH9Oo9-XOQThnBwOo9u52R-1sTtGmbctT1W6wi-Pp3UjAOCDt1Z930/exec',
        ENCUESTA_BIENESTAR: 'https://script.google.com/macros/s/AKfycbyeZahBmO8b3TH9Oo9-XOQThnBwOo9u52R-1sTtGmbctT1W6wi-Pp3UjAOCDt1Z930/exec',
        EQUIPOS_GESTION: 'https://script.google.com/macros/s/AKfycby1SlzkpTiYzo82CW20ptIbPvXEmzYm8TFeA24XQWC3FAMddYxSvfP0kOnN_k897wCdEw/exec',
        EVALUACION_DESEMPENO_ENVIAR: 'https://script.google.com/macros/s/AKfycbzqcWug6A0Je0f8qnxqEJMebDifpu49Xy8ANmsZuaXwL_Q027OQoCZeeC_7jl80C1NwTQ/exec',
        EXAMENES_ADMIN: 'https://script.google.com/macros/s/AKfycbwyep6IXxVfaxRQNxbTsnJz6JrccZlZoe51-GJahVnLNqHMwQmH5S2nebu9jdsCLLNd/exec',
        EXAMENES_ELABORACION: 'https://script.google.com/macros/s/AKfycbwyep6IXxVfaxRQNxbTsnJz6JrccZlZoe51-GJahVnLNqHMwQmH5S2nebu9jdsCLLNd/exec',
        FALLAS_EQUIPOS: 'https://script.google.com/macros/s/AKfycbw5Aw6yE6lv9wqH9TVaBdlHbWYdMo_cMMquAugq7_xCjOOKtPD3l2u8I3l7uwrv9Z5S/exec',
        FALLAS_EQUIPOS_ENVIAR: 'https://script.google.com/macros/s/AKfycbw5Aw6yE6lv9wqH9TVaBdlHbWYdMo_cMMquAugq7_xCjOOKtPD3l2u8I3l7uwrv9Z5S/exec',
        GASTOS_INSUMOS_RESUMEN: 'https://script.google.com/macros/s/AKfycby4vHmykcI3nttQgVopnYwu9DyYrlt_MFN_NLYI0w6GXY-EwkZUkigLsoA-lcgi-kcgFg/exec',
        GESTION_PERMISOS: 'https://script.google.com/macros/s/AKfycbyeZahBmO8b3TH9Oo9-XOQThnBwOo9u52R-1sTtGmbctT1W6wi-Pp3UjAOCDt1Z930/exec',
        INVENTARIO_GENERAL: 'https://script.google.com/macros/s/AKfycbxxsx2wrZXc6TZ1-76lG6OYUnY-ql9xTpR0NTNAslQZiwtxQFjjg5DBptLAvzdhvYkblQ/exec',
        INVENTARIO_INSUMOS: 'https://script.google.com/macros/s/AKfycbxxsx2wrZXc6TZ1-76lG6OYUnY-ql9xTpR0NTNAslQZiwtxQFjjg5DBptLAvzdhvYkblQ/exec',
        INVENTARIO_MAQUINAS: 'https://script.google.com/macros/s/AKfycbw5Aw6yE6lv9wqH9TVaBdlHbWYdMo_cMMquAugq7_xCjOOKtPD3l2u8I3l7uwrv9Z5S/exec',
        MAQUINAS_MANTENIMIENTO: 'https://script.google.com/macros/s/AKfycbw5Aw6yE6lv9wqH9TVaBdlHbWYdMo_cMMquAugq7_xCjOOKtPD3l2u8I3l7uwrv9Z5S/exec',
        MICROBIOLOGIA_LISTADO: 'https://script.google.com/macros/s/AKfycbzqoAnVu3FjwuUVqkfF6Uv9L0PTFl0OZwrQG5tMr0D2Vp8DRFNxDP3zGjDl8ZFGHqTY/exec',
        MICROBIOLOGIA_LUGARES: 'https://script.google.com/macros/s/AKfycbzqoAnVu3FjwuUVqkfF6Uv9L0PTFl0OZwrQG5tMr0D2Vp8DRFNxDP3zGjDl8ZFGHqTY/exec',
        PARTICIPACION_ENVIAR: 'https://script.google.com/macros/s/AKfycbwyep6IXxVfaxRQNxbTsnJz6JrccZlZoe51-GJahVnLNqHMwQmH5S2nebu9jdsCLLNd/exec',
        PARTICIPACION_OBTENER: 'https://script.google.com/macros/s/AKfycbwyep6IXxVfaxRQNxbTsnJz6JrccZlZoe51-GJahVnLNqHMwQmH5S2nebu9jdsCLLNd/exec',
        PRODUCTOS_GUARDAR: 'https://script.google.com/macros/s/AKfycbxxsx2wrZXc6TZ1-76lG6OYUnY-ql9xTpR0NTNAslQZiwtxQFjjg5DBptLAvzdhvYkblQ/exec',
        PRODUCTOS_OBTENER: 'https://script.google.com/macros/s/AKfycbxxsx2wrZXc6TZ1-76lG6OYUnY-ql9xTpR0NTNAslQZiwtxQFjjg5DBptLAvzdhvYkblQ/exec',
        QUIMICOS_ENTRADAS: 'https://script.google.com/macros/s/AKfycbzHUEMPQ1brWjdjSDeUXy_xqDHYquhzByHOr7ma8DMYeiWU6yt-4JyhnF_zbQTId78N/exec',
        QUIMICOS_INVENTARIO: 'https://script.google.com/macros/s/AKfycbzHUEMPQ1brWjdjSDeUXy_xqDHYquhzByHOr7ma8DMYeiWU6yt-4JyhnF_zbQTId78N/exec',
        QUIMICOS_REGISTRO: 'https://script.google.com/macros/s/AKfycbzHUEMPQ1brWjdjSDeUXy_xqDHYquhzByHOr7ma8DMYeiWU6yt-4JyhnF_zbQTId78N/exec',
        QUIMICOS_SALIDAS: 'https://script.google.com/macros/s/AKfycbzHUEMPQ1brWjdjSDeUXy_xqDHYquhzByHOr7ma8DMYeiWU6yt-4JyhnF_zbQTId78N/exec',
        REPORTES_ENVIO: 'https://script.google.com/macros/s/AKfycbzqoAnVu3FjwuUVqkfF6Uv9L0PTFl0OZwrQG5tMr0D2Vp8DRFNxDP3zGjDl8ZFGHqTY/exec',
        REQUISICIONES_CONSULTA: 'https://script.google.com/macros/s/AKfycbxxsx2wrZXc6TZ1-76lG6OYUnY-ql9xTpR0NTNAslQZiwtxQFjjg5DBptLAvzdhvYkblQ/exec',
        REQUISICIONES_ENVIAR: 'https://script.google.com/macros/s/AKfycbxxsx2wrZXc6TZ1-76lG6OYUnY-ql9xTpR0NTNAslQZiwtxQFjjg5DBptLAvzdhvYkblQ/exec',
        RESIDUOS_DEVOLUCION: 'https://script.google.com/macros/s/AKfycby_v90nS-V4fK5rHfTkJQS96CbVf-LRK_RrqhcBkbvW34BelDHZkUpZtZf_nP9JaVZc/exec',
        RESIDUOS_RECOLECCION: 'https://script.google.com/macros/s/AKfycby_v90nS-V4fK5rHfTkJQS96CbVf-LRK_RrqhcBkbvW34BelDHZkUpZtZf_nP9JaVZc/exec',
        RESIDUOS_REGISTRO: 'https://script.google.com/macros/s/AKfycby_v90nS-V4fK5rHfTkJQS96CbVf-LRK_RrqhcBkbvW34BelDHZkUpZtZf_nP9JaVZc/exec',
        RESIDUOS_TRAZABILIDAD: 'https://script.google.com/macros/s/AKfycby_v90nS-V4fK5rHfTkJQS96CbVf-LRK_RrqhcBkbvW34BelDHZkUpZtZf_nP9JaVZc/exec',
        SOLICITUD_CARNETS: 'https://script.google.com/macros/s/AKfycbyeZahBmO8b3TH9Oo9-XOQThnBwOo9u52R-1sTtGmbctT1W6wi-Pp3UjAOCDt1Z930/exec',
        SOLUCIONES_QUIMICAS: 'https://script.google.com/macros/s/AKfycbzHUEMPQ1brWjdjSDeUXy_xqDHYquhzByHOr7ma8DMYeiWU6yt-4JyhnF_zbQTId78N/exec',
        SUPERVISION_DATOS: 'https://script.google.com/macros/s/AKfycbwxH94MtVL17Yi5EqGSl2hZf-uPQ7P039_eNgn957RU5fm4kMa_775AFRd4Ri7wBLom5A/exec',
        SUPERVISION_ENVIAR: 'https://script.google.com/macros/s/AKfycbwxH94MtVL17Yi5EqGSl2hZf-uPQ7P039_eNgn957RU5fm4kMa_775AFRd4Ri7wBLom5A/exec'
    });
})(window);
