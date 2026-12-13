/**
 * Endpoints exclusivos del módulo independiente de Supervisión (PIBRISA).
 * Cuando redeployes el Google Apps Script de Supervisión con una nueva URL, actualízala aquí.
 */
(function (global) {
    'use strict';

    const URL_SUPERVISION = 'https://script.google.com/macros/s/AKfycbwxH94MtVL17Yi5EqGSl2hZf-uPQ7P039_eNgn957RU5fm4kMa_775AFRd4Ri7wBLom5A/exec';

    global.PIBRISA_ENDPOINTS = Object.freeze({
        SUPERVISION_DATOS: URL_SUPERVISION,
        SUPERVISION_ENVIAR: URL_SUPERVISION
    });
})(window);
