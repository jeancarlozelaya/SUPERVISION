// =========================================================================
// CATÁLOGOS COMPARTIDOS DE SUPERVISIÓN (Pisos Brillantes · Standalone)
// Fuente única de verdad con caché instantánea en localStorage y sincronización
// en vivo desde Firebase Firestore (/sup_editor/catalogos)
// =========================================================================

window.SUPERVISION_CATALOGOS = (function () {
    const CONFIG_CACHE_KEY = 'pibrisa_sup_editor_config_v1';

    const SUPERVISORES_AUTORIZADOS_BASE = [
        { nombre: 'Ana Moreno', email: '' },
        { nombre: 'Ana Ponce', email: 'aponce@grupomacdel.com' },
        { nombre: 'Angela Flores', email: 'aflores@grupomacdel.com' },
        { nombre: 'Eva García', email: 'egarcia@grupomacdel.com' },
        { nombre: 'Henry Ávila', email: 'havila@grupomacdel.com' },
        { nombre: 'Mario Hernandez', email: 'mfhernandez@grupomacdel.com' },
        { nombre: 'Marvin Motiño', email: 'mmotino@grupomacdel.com' },
        { nombre: 'Nahún Barahona', email: 'nbarahona@grupomacdel.com' },
        { nombre: 'Noe Izaguirre', email: 'nizaguirre@grupomacdel.com' },
        { nombre: 'Victor Lara', email: 'vglara@grupomacdel.com' }
    ];

    const SUPERVISORES = SUPERVISORES_AUTORIZADOS_BASE.map(s => s.nombre);

    const DEFAULT_PAGES_CONFIG = [
        { id: 'pagina-1', tipo: 'fija', titulo: 'Ubicación', orden: 1 },
        {
            id: 'pagina-lobbys-atencion-al-publico', tipo: 'multiple',
            titulo: 'Lobbys / Atención al Público', orden: 2,
            areaKey: 'lobbys_atencion_al_publico',
            preguntaToggle: '¿Desea calificar: Lobbys / Atención al Público?',
            nombreItem: 'Lobby', inputPlaceholder: 'Número/Nombre de Lobby',
            previewId: 'preview-lobbys_atencion_al_publico',
            icono: 'fa-check-circle', fotosRequeridas: true
        },
        {
            id: 'pagina-banos', tipo: 'multiple', titulo: 'Baños', orden: 3,
            areaKey: 'banos', preguntaToggle: '¿Desea calificar: Baños?',
            nombreItem: 'Baño', inputPlaceholder: 'Número/Nombre de Baño',
            previewId: 'preview-banos', icono: 'fa-check-circle', fotosRequeridas: true
        },
        {
            id: 'pagina-oficinas', tipo: 'multiple', titulo: 'Oficinas', orden: 4,
            areaKey: 'oficinas', preguntaToggle: '¿Desea calificar: Oficinas?',
            nombreItem: 'Oficina', inputPlaceholder: 'Número/Nombre de Oficina',
            previewId: 'preview-oficinas', icono: 'fa-check-circle', fotosRequeridas: true
        },
        {
            id: 'pagina-sala-de-juntas', tipo: 'multiple', titulo: 'Sala de Juntas', orden: 5,
            areaKey: 'sala_de_juntas', preguntaToggle: '¿Desea calificar: Sala de Juntas?',
            nombreItem: 'Sala', inputPlaceholder: 'Número/Nombre de Sala de Juntas',
            previewId: 'preview-sala_de_juntas', icono: 'fa-check-circle', fotosRequeridas: true
        },
        {
            id: 'pagina-pasillos', tipo: 'multiple', titulo: 'Pasillos', orden: 6,
            areaKey: 'pasillos', preguntaToggle: '¿Desea calificar: Pasillos?',
            nombreItem: 'Pasillo', inputPlaceholder: 'Número/Nombre de Pasillo',
            previewId: 'preview-pasillos', icono: 'fa-check-circle', fotosRequeridas: true
        },
        {
            id: 'pagina-espacios', tipo: 'multiple', titulo: 'Espacios Abiertos', orden: 7,
            areaKey: 'espacios', preguntaToggle: '¿Desea calificar: Espacios Abiertos?',
            nombreItem: 'Espacio Abierto', inputPlaceholder: 'Número/Nombre de Espacio Abierto',
            previewId: 'preview-espacios', icono: 'fa-check-circle', fotosRequeridas: true
        },
        {
            id: 'pagina-sala-de-ventas', tipo: 'multiple', titulo: 'Sala de Ventas', orden: 8,
            areaKey: 'sala_de_ventas', preguntaToggle: '¿Desea calificar: Sala de Ventas?',
            nombreItem: 'Sala de Ventas', inputPlaceholder: 'Número/Nombre de Sala de Ventas',
            previewId: 'preview-sala_de_ventas', icono: 'fa-check-circle', fotosRequeridas: true
        },
        {
            id: 'pagina-area-de-caja-atencion-al-cliente', tipo: 'multiple',
            titulo: 'Caja / Atención al Cliente', orden: 9,
            areaKey: 'area_de_caja_atencion_al_cliente',
            preguntaToggle: '¿Desea calificar: Caja / Atención al Cliente?',
            nombreItem: 'Área de Caja', inputPlaceholder: 'Número/Nombre de Área de Caja',
            previewId: 'preview-area_de_caja_atencion_al_cliente',
            icono: 'fa-check-circle', fotosRequeridas: true
        },
        {
            id: 'pagina-centro-comercial', tipo: 'multiple',
            titulo: 'Centro Comercial / Áreas Comunes', orden: 10,
            areaKey: 'centro_comercial',
            preguntaToggle: '¿Desea calificar: Centro Comercial / Áreas Comunes?',
            nombreItem: 'Área Común', inputPlaceholder: 'Número/Nombre de Área Común',
            previewId: 'preview-centro_comercial',
            icono: 'fa-check-circle', fotosRequeridas: true
        },
        {
            id: 'pagina-comedor', tipo: 'multiple', titulo: 'Comedor', orden: 11,
            areaKey: 'comedor', preguntaToggle: '¿Desea calificar: Comedor?',
            nombreItem: 'Comedor', inputPlaceholder: 'Número/Nombre de Comedor',
            previewId: 'preview-comedor', icono: 'fa-check-circle', fotosRequeridas: true
        },
        {
            id: 'pagina-elevadores', tipo: 'multiple', titulo: 'Elevadores', orden: 12,
            areaKey: 'elevadores', preguntaToggle: '¿Desea calificar: Elevadores?',
            nombreItem: 'Elevador', inputPlaceholder: 'Número/Nombre de Elevador',
            previewId: 'preview-elevadores', icono: 'fa-check-circle', fotosRequeridas: true
        },
        {
            id: 'pagina-cuarto-de-aseo', tipo: 'multiple', titulo: 'Cuarto de Aseo', orden: 13,
            areaKey: 'cuarto_de_aseo', preguntaToggle: '¿Desea calificar: Cuarto de Aseo?',
            nombreItem: 'Cuarto de Aseo', inputPlaceholder: 'Número/Nombre de Cuarto de Aseo',
            previewId: 'preview-cuarto_de_aseo', icono: 'fa-check-circle', fotosRequeridas: true
        },
        {
            id: 'pagina-secciones-de-parqueos', tipo: 'multiple',
            titulo: 'Secciones de Parqueos', orden: 14,
            areaKey: 'secciones_de_parqueos',
            preguntaToggle: '¿Desea calificar: Secciones de Parqueos?',
            nombreItem: 'Sección de Parqueo',
            inputPlaceholder: 'Número/Nombre de Sección de Parqueo',
            previewId: 'preview-secciones_de_parqueos',
            icono: 'fa-check-circle', fotosRequeridas: true
        },
        {
            id: 'pagina-plazas', tipo: 'multiple', titulo: 'Secciones de Plazas', orden: 15,
            areaKey: 'plazas', preguntaToggle: '¿Desea calificar: Secciones de Plazas?',
            nombreItem: 'Sección de Plaza', inputPlaceholder: 'Número/Nombre de Sección de Plaza',
            previewId: 'preview-plazas', icono: 'fa-check-circle', fotosRequeridas: true
        },
        {
            id: 'pagina-secciones-de-exteriores', tipo: 'multiple',
            titulo: 'Secciones de Exteriores', orden: 16,
            areaKey: 'secciones_de_exteriores',
            preguntaToggle: '¿Desea calificar: Secciones de Exteriores?',
            nombreItem: 'Sección de Exterior',
            inputPlaceholder: 'Número/Nombre de Sección de Exterior',
            previewId: 'preview-secciones_de_exteriores',
            icono: 'fa-check-circle', fotosRequeridas: true
        },
        {
            id: 'pagina-alrededores', tipo: 'multiple', titulo: 'Alrededores', orden: 17,
            areaKey: 'alrededores', preguntaToggle: '¿Desea calificar: Alrededores?',
            nombreItem: 'Área Exterior', inputPlaceholder: 'Número/Nombre de Área Exterior',
            previewId: 'preview-alrededores', icono: 'fa-check-circle', fotosRequeridas: true
        },
        {
            id: 'pagina-buenaspracticas', tipo: 'multiple', titulo: 'Buenas Prácticas', orden: 18,
            areaKey: 'buenaspracticas', preguntaToggle: '¿Desea calificar: Buenas Prácticas?',
            nombreItem: 'Sección', inputPlaceholder: 'Número/Nombre de Sección',
            previewId: 'preview-buenaspracticas', icono: 'fa-check-circle', fotosRequeridas: true
        },
        { id: 'pagina-final', tipo: 'fija', titulo: 'Comentarios Finales', orden: 19 }
    ];

    const DEFAULT_QUESTIONS_CONFIG = {
        lobbys_atencion_al_publico: [
            '¿Pisos y alfombras se encuentran limpios, aspirados y sin residuos?',
            '¿Las sillas (tanto de trabajo como de espera) están limpias y en buen estado?',
            '¿Los escritorios, mobiliario en general (estantes, archivadores) y superficies de metal están limpios y libres de polvo?',
            '¿Los dispositivos electrónicos (computadoras, teclados, pantallas, teléfonos) están limpios y libres de polvo?',
            '¿Puertas corredizas de vidrio (interiores) y sus marcos están limpios y sin huellas?',
            '¿Los basureros se encuentran limpios, con su respectiva bolsa, sin rebosar y sin malos olores?',
            '¿Se observa presencia de telarañas en esquinas, techos o detrás de muebles?',
            '¿El área se encuentra libre de malos olores y/o adecuadamente aromatizada?'
        ],
        banos: [
            '¿El área se encuentra libre de malos olores y/o está aromatizada?',
            '¿Se observa presencia de telas de araña?',
            '¿Pisos limpios, secos y sin basura?',
            '¿Paredes/azulejos se encuentran limpios y sin manchas visibles?',
            '¿Las divisiones (puertas / acrílicos, etc) se encuentran limpias y sin manchas visibles?',
            '¿Los lavamanos están limpios, libres de sarro y en funcionamiento?',
            '¿Los espejos están limpios y sin presencia de manchas?',
            '¿Los sanitarios están limpios, libres de sarro y en funcionamiento?',
            '¿Los urinarios están limpios, libres de sarro y en funcionamiento?',
            '¿Las griferías están limpias y sin manchas visibles?',
            '¿Las duchas están limpias, libres de sarro y en funcionamiento?',
            '¿Los basureros se encuentran limpios, con su respectiva bolsa y sin malos olores?',
            '¿Las puertas se encuentran limpias y sin manchas visibles?',
            '¿Cristales de ventanas limpios y sin manchas visibles?',
            '¿Los dispensadores (papel toalla y jabón) están limpios, abastecidos y en funcionamiento?'
        ],
        oficinas: [
            '¿El piso se observa limpio, sin manchas visibles, y las orillas (rodapiés) están libres de polvo acumulado?',
            '¿Las sillas están limpias (asiento, respaldo y patas sin polvo ni manchas)?',
            '¿Los escritorios, mobiliario en general (estantes, archivadores) y superficies de metal están limpios y libres de polvo?',
            '¿Los dispositivos electrónicos (computadoras, teclados, pantallas, teléfonos) están limpios y libres de polvo?',
            '¿Los basureros se encuentran limpios, con su respectiva bolsa, sin rebosar y sin malos olores?',
            '¿Los dispensadores de agua (Oasis) se encuentran limpios por fuera y fueron desconectados/limpiados según el procedimiento?',
            '¿Los vidrios, marcos de ventanas y puertas de vidrio están limpios y sin manchas visibles (dedos, grasa o polvo)?',
            '¿Las paredes y paredes modulares se encuentran limpias, sin manchas, golpes o rayones visibles?',
            '¿Los dispensadores (papel toalla, gel) están limpios, abastecidos y en funcionamiento?',
            '¿Las puertas (incluyendo manijas) se encuentran limpias, en buen estado y en correcto funcionamiento?',
            '¿Se observa presencia de telarañas en esquinas, techos o detrás de muebles?',
            '¿El área se encuentra libre de malos olores y/o adecuadamente aromatizada?'
        ],
        sala_de_juntas: [
            '¿El piso se observa limpio, sin manchas visibles, y las orillas (rodapiés) están libres de polvo acumulado?',
            '¿Las sillas están limpias (asiento, respaldo y patas sin polvo ni manchas)?',
            '¿La mesa de reunión / mobiliario en general (estantes, archivadores) y superficies de metal están limpios y libres de polvo?',
            '¿Los dispositivos electrónicos (computadoras, teclados, pantallas, teléfonos) están limpios y libres de polvo?',
            '¿Los basureros se encuentran limpios, con su respectiva bolsa, sin rebosar y sin malos olores?',
            '¿Los dispensadores de agua (Oasis) se encuentran limpios por fuera y fueron desconectados/limpiados según el procedimiento?',
            '¿Los vidrios, marcos de ventanas y puertas de vidrio están limpios y sin manchas visibles (dedos, grasa o polvo)?',
            '¿Las paredes se encuentran limpias y sin manchas visibles?',
            '¿Los dispensadores (papel toalla, gel) están limpios, abastecidos y en funcionamiento?',
            '¿Las puertas (incluyendo manijas) se encuentran limpias, en buen estado y en correcto funcionamiento?',
            '¿Se observa presencia de telarañas en esquinas, techos o detrás de muebles?',
            '¿El área se encuentra libre de malos olores y/o adecuadamente aromatizada?'
        ],
        pasillos: [
            '¿El piso se observa limpio, sin manchas visibles, y las orillas (rodapiés) están libres de polvo acumulado?',
            '¿Los basureros se encuentran limpios, con su respectiva bolsa, sin rebosar y sin malos olores?',
            '¿Los dispensadores de agua (Oasis) se encuentran limpios por fuera y fueron desconectados/limpiados según el procedimiento?',
            '¿Los vidrios, marcos de ventanas y puertas de vidrio están limpios y sin manchas visibles (dedos, grasa o polvo)?',
            '¿Las paredes se encuentran limpias y sin manchas visibles?',
            '¿Los dispensadores (papel toalla, gel) están limpios, abastecidos y en funcionamiento?',
            '¿Los extintores se encuentran limpios?',
            '¿Se observa presencia de telarañas en esquinas, techos o detrás de muebles?',
            '¿El área se encuentra libre de malos olores y/o adecuadamente aromatizada?'
        ],
        espacios: [
            '¿El piso/alfombra, se observa limpio, sin manchas visibles, y las orillas (rodapiés) están libres de polvo acumulado?',
            '¿Las sillas están limpias (asiento, respaldo y patas sin polvo ni manchas)?',
            '¿Los escritorios, mobiliario en general (estantes, archivadores) y superficies de metal están limpios y libres de polvo?',
            '¿Los dispositivos electrónicos (computadoras, teclados, pantallas, teléfonos) están limpios y libres de polvo?',
            '¿Los basureros se encuentran limpios, con su respectiva bolsa, sin rebosar y sin malos olores?',
            '¿Los dispensadores de agua (Oasis) se encuentran limpios por fuera y fueron desconectados/limpiados según el procedimiento?',
            '¿Los vidrios, marcos de ventanas y puertas de vidrio están limpios y sin manchas visibles (dedos, grasa o polvo)',
            '¿Las paredes y paredes modulares se encuentran limpias, sin manchas, golpes o rayones visibles?',
            '¿Los dispensadores (papel toalla, gel) están limpios, abastecidos y en funcionamiento?',
            '¿Los extintores se encuentran limpios?',
            '¿Se observa presencia de telarañas en esquinas, techos o detrás de muebles?',
            '¿El área se encuentra libre de malos olores y/o adecuadamente aromatizada?'
        ],
        sala_de_ventas: [
            '¿El piso de la sala de ventas se encuentra limpio, sin basura, residuos sólidos, manchas, derrames ni ceras de chicle?',
            '¿Las orillas, esquinas, rodapiés y zonas debajo de góndolas/estanterías están libres de polvo, pelusa o suciedad acumulada?',
            '¿Los pasillos y áreas de circulación entre góndolas se encuentran limpios y despejados?',
            '¿El piso en entradas, salidas y zona de cajas de cobro se mantiene limpio durante la supervisión?',
            '¿El piso alrededor de las cajas de cobro (bandas transportadoras) se encuentra libre de tickets, basura o manchas?',
            '¿Las cajas de cobro (banda transportadora y estructura exterior) se encuentran limpias y sin residuos visibles?',
            '¿El piso frente a los lockers se encuentra limpio, sin basura, tickets, residuos ni manchas?',
            '¿Los lockers se encuentran limpios por fuera, sin polvo ni suciedad adherida en puertas, manijas y parte superior?',
            '¿Los extintores se encuentran limpios, visibles, señalizados y libres de polvo o suciedad acumulada?',
            '¿Se observa presencia de telarañas en esquinas, techos o zonas cercanas al piso?',
            '¿El área se encuentra libre de malos olores y/o adecuadamente aromatizada?'
        ],
        area_de_caja_atencion_al_cliente: [
            '¿El piso del área de caja/atención al cliente se encuentra limpio, sin basura, residuos sólidos, manchas, derrames ni ceras de chicle?',
            '¿Las orillas, esquinas, rodapiés y zonas debajo de mostradores/mobiliario están libres de polvo, pelusa o suciedad acumulada?',
            '¿Las sillas (tanto de trabajo como de espera) están limpias y en buen estado?',
            '¿Los escritorios, mostradores y mobiliario (archivos, estantes) están limpios y libres de polvo?',
            '¿Los equipos electrónicos (computadoras, teclados, teléfonos, teclados de cajero) están limpios y desinfectados?',
            '¿Los vidrios, mamparas, espejos y marcos están limpios, sin manchas de dedos ni polvo?',
            '¿Las paredes están limpias y sin manchas visibles?',
            '¿Las puertas (acceso y salida) y sus manijas están limpias y funcionan correctamente?',
            '¿Los basureros están limpios, con bolsa, sin rebosar y sin malos olores?',
            '¿Los cajeros automáticos (ATM) se encuentran limpios en su superficie, pantalla y área circundante?',
            '¿Los extintores se encuentran limpios, y libres de polvo o suciedad acumulada?',
            '¿Los dispensadores (papel toalla, gel) están limpios, abastecidos y en funcionamiento?',
            '¿Se observa presencia de telarañas en esquinas, techos o detrás de muebles?'
        ],
        centro_comercial: [
            '¿El piso de las áreas comunes (pasillos, plazas internas, accesos) se encuentra limpio, sin basura, residuos, manchas ni ceras de chicle?',
            '¿El piso se mantiene seco, sin charcos ni acumulación de agua, especialmente en zonas de mayor tránsito?',
            '¿Las orillas, esquinas, rodapiés y zonas alrededor de jardineras/fuentes están libres de polvo, pelusa o suciedad acumulada?',
            '¿Los pasillos centrales y áreas de circulación se encuentran limpios y despejados?',
            '¿Las escaleras eléctricas y/o mecánicas (peldaños, barandales exteriores y áreas de acceso) se encuentran limpias y sin residuos?',
            '¿Los basureros de áreas comunes se encuentran limpios, con bolsa, sin rebosar y sin malos olores?',
            '¿Los extintores en áreas comunes se encuentran limpios?',
            '¿Se observa presencia de telarañas en esquinas, techos o zonas cercanas al piso?',
            '¿El área se encuentra libre de malos olores?'
        ],
        comedor: [
            '¿El piso, orillas y rodapiés están limpios, sin manchas, migas ni residuos de alimentos?',
            '¿Las sillas y mesas están limpias (sin migas, sin residuos de comida y patas limpias)?',
            '¿Los vidrios, marcos y puertas están limpios y sin manchas visibles?',
            '¿Las paredes están limpias y sin salpicaduras o manchas?',
            '¿Los basureros se encuentran limpios, con bolsa, sin rebosar y sin malos olores (especialmente de desechos orgánicos)?',
            '¿La cafetería en general (horno, microondas, refrigerador) se encuentran limpios (interna y externamente) y en funcionamiento?',
            '¿Los dispensadores de agua (Oasis) se encuentran limpios por fuera y fueron desconectados/limpiados según el procedimiento?',
            '¿Los dispensadores (papel toalla, gel) están limpios, abastecidos y en funcionamiento?',
            '¿Las superficies de contacto frecuente (manijas, interruptores, pasamanos) están limpias y en funcionamiento?',
            'En caso de haber alfombra, ¿se encuentra limpia y sin manchas visibles?',
            '¿Se observa presencia de telarañas en techos o esquinas?',
            '¿El área se encuentra libre de malos olores y/o adecuadamente aromatizada?'
        ],
        elevadores: [
            '¿El piso se observa limpio, sin manchas visibles, y las orillas (rodapiés) están libres de polvo acumulado?',
            '¿Paredes y puertas de acero inoxidable limpias y sin huellas?',
            '¿Botoneras limpias y funcionando correctamente?',
            '¿Parrillas de ventilación limpias y libres de polvo?',
            '¿Rieles de puerta limpios y sin obstrucciones?',
            '¿Se observa presencia de telarañas en esquinas?',
            '¿El área se encuentra libre de malos olores y/o adecuadamente aromatizada?'
        ],
        cuarto_de_aseo: [
            '¿El piso del cuarto de aseo se encuentra limpio, seco y sin residuos, manchas ni derrames?',
            '¿Las paredes, esquinas y techos se encuentran limpios, sin telarañas, polvo ni manchas visibles?',
            '¿El cuarto de aseo se encuentra ordenado, con los implementos en su lugar designado?',
            '¿Los estantes, repisas o ganchos donde se almacenan los implementos se encuentran limpios y en buen estado?',
            '¿Todos los envases de productos químicos cuentan con un etiquetado claro y legible, además se encuentran en sus envases originales y claramente identificados?',
            '¿Se cuenta con la hoja de seguridad (MSDS/FDS) de los productos químicos disponibles en el cuarto?',
            '¿Los extintores (si aplican) y equipo de emergencia se encuentran limpios, visibles y señalizados?',
            '¿Se almacena correctamente el equipo de limpieza, ordenado y sin restos de suciedad?',
            '¿Hay alguna herramienta que muestre signos de deterioro o desgaste que puedan afectar su funcionamiento?',
            '¿Las máquinas de limpieza (pulidora, autoscrubber, barredora, aspiradora, etc.) se encuentran limpias, en buen estado de funcionamiento y almacenadas correctamente?',
            '¿El área se encuentra libre de malos olores?'
        ],
        secciones_de_parqueos: [
            '¿El piso del parqueo se encuentra limpio, seco y libre de basura, residuos o manchas visibles (incluyendo manchas de aceite)?',
            '¿El piso se mantiene libre de charcos, acumulación de agua o derrames de líquidos?',
            '¿Los espacios de parqueo (líneas, señalización horizontal) se encuentran limpios y visibles?',
            '¿Las rejillas de drenaje, canales y sumideros están libres de tierra, basura u obstrucciones visibles?',
            '¿Las paredes y columnas se encuentran limpias, libres de polvo, hollín o manchas visibles?',
            '¿Los topes, bolardos o barreras de parqueo (si aplican) se encuentran limpios y en buen estado?',
            '¿Los extintores y equipo de emergencia se encuentran limpios, visibles y señalizados?',
            '¿Se observa presencia de telarañas en tuberías, techos o esquinas?',
            '¿El área se encuentra libre de malos olores?'
        ],
        plazas: [
            '¿Están las plazas, jardineras y caminos visiblemente libres de basura y desechos (papeles, botellas, colillas, etc.)?',
            '¿El piso se encuentra libre de manchas visibles (grasa, derrames, chicles)?',
            '¿Los basureros se encuentran limpios, con su respectiva bolsa y sin malos olores?',
            '¿Se observan las superficies y rincones libres de acumulación de polvo, tierra o basura pequeña?',
            '¿Están las rejillas y sumideros limpios, sin basura ni obstrucciones visibles en la superficie?',
            '¿Las áreas de tránsito están libres de charcos o acumulación de agua?',
            '¿Se observan limpias las paredes, columnas y zócalos (en la altura accesible) de polvo, telarañas o manchas?',
            '¿Se observan los vidrios de locales (a nivel de plaza) libres de huellas, polvo y manchas?',
            '¿Están las bases y postes de las luminarias limpios, sin polvo ni suciedad adherida?'
        ],
        secciones_de_exteriores: [
            '¿Están los caminos y zonas de paso libres de basura, desechos o colillas?',
            '¿El piso se encuentra libre de manchas visibles (grasa, derrames, chicles)?',
            '¿Se observan las superficies barridas, sin acumulación de polvo, tierra o suciedad focalizada?',
            '¿Las cunetas se encuentran limpias, libres de basura, tierra acumulada o maleza?',
            '¿Están las rejillas y sumideros limpios, sin basura ni obstrucciones visibles en la superficie?',
            '¿Las áreas de tránsito están libres de charcos o acumulación de agua?',
            '¿Están las gradas (escalones) limpias, barridas y sin manchas notorias?',
            '¿Están los barandales (pasamanos) de las escaleras limpios (sin polvo, suciedad o pegotes)?',
            '¿Se observan los portones de acceso vehicular, limpios y libres de polvo o telarañas?'
        ],
        alrededores: [
            '¿Las aceras, entradas peatonales y accesos al edificio/local se encuentran limpios, sin basura ni residuos?',
            '¿El piso exterior (concreto, adoquín, banqueta, etc.) se encuentra libre de manchas visibles, derrames o ceras de chicle?',
            '¿El piso exterior se mantiene seco, sin charcos ni acumulación de agua estancada?',
            '¿Los parqueos y áreas de circulación vehicular se encuentran limpios y libres de basura, hojas u otros desechos?',
            '¿Las áreas verdes, jardines o macetas (si aplican) se encuentran libres de basura y residuos visibles?',
            '¿Las pilas / piletas exteriores (si aplican) se encuentran limpias, sin residuos ni agua estancada?',
            '¿Los contenedores y basureros exteriores se encuentran limpios, sin rebosar, con su respectiva bolsa/tapa y sin malos olores?',
            '¿Las rejillas, drenajes o sumideros exteriores están limpios y libres de obstrucciones visibles?',
            '¿Los extintores exteriores (si aplican) se encuentran limpios, visibles y señalizados?',
            '¿Se observa presencia de telarañas en esquinas, techos o zonas bajas del área exterior?',
            '¿El área exterior se encuentra libre de malos olores?'
        ],
        buenaspracticas: [
            '¿El personal está cumpliendo con la ejecución y el llenado de los reportes diarios?',
            '¿El personal asignado está haciendo buen uso del equipo de protección?',
            '¿El personal asignado está utilizando correctamente el rótulo de "Limpieza en progreso" durante sus actividades?',
            '¿Se respeta la codificación de colores en los paños de microfibra para evitar la contaminación cruzada?',
            '¿Se respeta la codificación de colores en las mechas de trapeador para evitar la contaminación cruzada?',
            '¿El personal asignado está utilizando adecuadamente las herramientas de limpieza durante su manipulación?',
            '¿El personal asignado está utilizando los productos químicos de forma segura?'
        ]
    };

    const DEFAULT_LISTAS_ESPECIFICAS = {
        ARGOS: {
            'ARPIA||Administración': {
                banos: ['Gerencia', 'Hombres', 'Mujeres', 'Sala de Reuniones (Principal)', 'Visitas'],
                oficinas: [
                    'Biblioteca', 'Compras', 'Contabilidad', 'Coordinación de Ejecución Eléctrica',
                    'Coordinación de Ejecución Mecánica', 'Dirección de Optimización', 'Ejecutores de Mantenimiento',
                    'Gerencia', 'Gerencia de Calidad', 'Gerencia de Mantenimiento', 'Gerencia de Materias Primas',
                    'Gerencia de Procesos', 'Gestión Humana', 'Informática', 'Inspectores de Mantenimiento',
                    'Materias Primas', 'Oficina 121', 'Oficina de Supervisión', 'Oficina de Visitas',
                    'Pasillos', 'Procesos', 'Producción', 'Profesionales Eléctricos', 'Proyectos', 'SISO'
                ],
                sala_de_juntas: ['CRO', 'Educa', 'Sala de Reuniones (Principal)']
            },
            'ARPIA||Camerinos': {
                banos: ['Camerinos Contratistas', 'Camerinos Permanentes']
            }
        },
        CCG: {
            CBA: { elevadores: ['L21 - L24'], oficinas: { tipo: 'abierto' }, sala_de_juntas: { tipo: 'abierto' } },
            CBB: { elevadores: ['L25 - L30'], oficinas: { tipo: 'abierto' }, sala_de_juntas: { tipo: 'abierto' } },
            CBC: { elevadores: ['L31 - L35'], oficinas: { tipo: 'abierto' }, sala_de_juntas: { tipo: 'abierto' } },
            EXTERIORES: { secciones_de_exteriores: { tipo: 'abierto' } },
            PLAZAS: { elevadores: ['L40 - L42', 'L43 - L45', 'L46', 'L47'], plazas: ['Democracia', 'Etnias'] },
            'SÓTANOS': {
                banos: ['S0B', 'S0D', 'S1A', 'S1C', 'S1H', 'S2C', 'S2H', 'S3C', 'S3H', 'S4C'],
                elevadores: ['L40 - L42', 'L43 - L45', 'L46', 'L47'],
                secciones_de_parqueos: { tipo: 'abierto' }
            },
            'TORRE #1': { elevadores: ['L1 - L10'], oficinas: { tipo: 'abierto' }, sala_de_juntas: { tipo: 'abierto' } },
            'TORRE #2': { elevadores: ['L11 - L20'], oficinas: { tipo: 'abierto' }, sala_de_juntas: { tipo: 'abierto' } }
        }
    };

    const DEFAULT_CONFIG_SUB_UBICACIONES = {
        ARGOS: {
            ARPIA: [
                'Administración', 'Almacén General', 'Baños de Transportistas', 'Bodega de Limpieza',
                'Camerinos', 'Club de Argos', 'Despacho', 'Enfermería', 'Equipo Móvil', 'Expedición',
                'Laboratorio de Calidad', 'Laboratorio de Concreto', 'Machaqueo A', 'Posta Principal',
                'Sala de Control', 'Sala de Maternidad', 'Sala de Reuniones Chiminique', 'Salón Vial', 'Taller Eléctrico'
            ]
        },
        CCG: {
            CBA: ['Nivel 0', 'Nivel 1', 'Nivel 2', 'Nivel 3', 'Nivel 4', 'Nivel 5'],
            CBB: ['Nivel 0', 'Nivel 1', 'Nivel 2', 'Nivel 3', 'Nivel 4', 'Nivel 5', 'Nivel 6', 'Nivel 7'],
            CBC: ['Nivel 0', 'Nivel 1', 'Nivel 2', 'Nivel 3', 'Nivel 4', 'Nivel 5', 'Nivel 6', 'Nivel 7'],
            'SÓTANOS': ['Nivel 0', 'Nivel 1', 'Nivel 2', 'Nivel 3', 'Nivel 4'],
            'TORRE #1': [
                'Nivel 0', 'Nivel 1', 'Nivel 2', 'Nivel 3', 'Nivel 4', 'Nivel 5', 'Nivel 6', 'Nivel 7',
                'Nivel 8', 'Nivel 9', 'Nivel 10', 'Nivel 11', 'Nivel 12', 'Nivel 13', 'Nivel 14', 'Nivel 15',
                'Nivel 16', 'Nivel 17', 'Nivel 18', 'Nivel 19', 'Nivel 20', 'Nivel 21', 'Nivel 22', 'Nivel 23'
            ],
            'TORRE #2': [
                'Nivel 0', 'Nivel 1', 'Nivel 2', 'Nivel 3', 'Nivel 4', 'Nivel 5', 'Nivel 6', 'Nivel 7',
                'Nivel 8', 'Nivel 9', 'Nivel 10', 'Nivel 11', 'Nivel 12', 'Nivel 13', 'Nivel 14', 'Nivel 15',
                'Nivel 16', 'Nivel 17', 'Nivel 18', 'Nivel 19', 'Nivel 20', 'Nivel 21', 'Nivel 22', 'Nivel 23', 'Nivel 24'
            ]
        }
    };

    const DEFAULT_CONFIG_PROYECTOS = {
        proyectos: {
            AEROPUERTO: ['PALMEROLA', 'TOCONTIN'],
            ARGOS: ['ARPIA', 'ARRIO'],
            'CASA JAAR': [],
            CCG: ['CBA', 'CBB', 'CBC', 'EXTERIORES', 'PLAZAS', 'SÓTANOS', 'TORRE #1', 'TORRE #2'],
            DISEMSA: [],
            DIUNSA: ['CHOLUTECA', 'COMAYAGUA', 'METROMALL (TGU)', 'MIRAFLORES (TGU)', 'PRÓCERES (TGU)'],
            LAFISE: ['CASCADAS MALL (TGU)', 'CHOLUTECA', 'CITY MALL (TGU)', 'COMAYAGUA', 'DANLI', 'JUTICALPA', 'PARQUE CENTRAL (TGU)', 'SANTA FÉ (TGU)', 'SUYAPA (TGU)', 'TORRE (TGU)', 'UNAH (TGU)'],
            'MALL EL DORADO': [],
            'UNITED AIRLINES': []
        },
        filtros: {
            ARGOS: [
                { nombre: '', ubicaciones: ['ARPIA'], subUbicaciones: ['Administración'], paginas: ['pagina-banos', 'pagina-oficinas', 'pagina-sala-de-juntas', 'pagina-pasillos', 'pagina-alrededores', 'pagina-buenaspracticas'] },
                { nombre: '', ubicaciones: ['ARPIA'], subUbicaciones: ['Almacén General'], paginas: ['pagina-banos', 'pagina-oficinas', 'pagina-sala-de-juntas', 'pagina-pasillos', 'pagina-comedor', 'pagina-alrededores', 'pagina-buenaspracticas'] },
                { nombre: '', ubicaciones: ['ARPIA'], subUbicaciones: ['Baños de Transportistas'], paginas: ['pagina-banos', 'pagina-alrededores', 'pagina-buenaspracticas'] },
                { nombre: '', ubicaciones: ['ARPIA'], subUbicaciones: ['Bodega de Limpieza'], paginas: ['pagina-oficinas', 'pagina-buenaspracticas'] },
                { nombre: '', ubicaciones: ['ARPIA'], subUbicaciones: ['Camerinos'], paginas: ['pagina-banos', 'pagina-pasillos', 'pagina-alrededores', 'pagina-buenaspracticas'] },
                { nombre: '', ubicaciones: ['ARPIA'], subUbicaciones: ['Club de Argos'], paginas: ['pagina-banos', 'pagina-sala-de-juntas', 'pagina-pasillos', 'pagina-alrededores', 'pagina-buenaspracticas'] },
                { nombre: '', ubicaciones: ['ARPIA'], subUbicaciones: ['Despacho'], paginas: ['pagina-banos', 'pagina-oficinas', 'pagina-alrededores', 'pagina-buenaspracticas'] },
                { nombre: '', ubicaciones: ['ARPIA'], subUbicaciones: ['Enfermería'], paginas: ['pagina-banos', 'pagina-oficinas', 'pagina-pasillos', 'pagina-alrededores', 'pagina-buenaspracticas'] },
                { nombre: '', ubicaciones: ['ARPIA'], subUbicaciones: ['Equipo Móvil'], paginas: ['pagina-oficinas', 'pagina-alrededores', 'pagina-buenaspracticas'] },
                { nombre: '', ubicaciones: ['ARPIA'], subUbicaciones: ['Expedición'], paginas: ['pagina-banos', 'pagina-oficinas', 'pagina-comedor', 'pagina-alrededores', 'pagina-buenaspracticas'] },
                { nombre: '', ubicaciones: ['ARPIA'], subUbicaciones: ['Laboratorio de Calidad'], paginas: ['pagina-banos', 'pagina-oficinas', 'pagina-sala-de-juntas', 'pagina-pasillos', 'pagina-espacios', 'pagina-comedor', 'pagina-alrededores', 'pagina-buenaspracticas'] },
                { nombre: '', ubicaciones: ['ARPIA'], subUbicaciones: ['Laboratorio de Concreto'], paginas: ['pagina-banos', 'pagina-oficinas', 'pagina-sala-de-juntas', 'pagina-pasillos', 'pagina-alrededores', 'pagina-buenaspracticas'] },
                { nombre: '', ubicaciones: ['ARPIA'], subUbicaciones: ['Machaqueo A'], paginas: ['pagina-banos', 'pagina-oficinas', 'pagina-alrededores', 'pagina-buenaspracticas'] },
                { nombre: '', ubicaciones: ['ARPIA'], subUbicaciones: ['Posta Principal'], paginas: ['pagina-banos', 'pagina-oficinas', 'pagina-pasillos', 'pagina-alrededores', 'pagina-buenaspracticas'] },
                { nombre: '', ubicaciones: ['ARPIA'], subUbicaciones: ['Sala de Control'], paginas: ['pagina-banos', 'pagina-oficinas', 'pagina-espacios', 'pagina-comedor', 'pagina-alrededores', 'pagina-buenaspracticas'] },
                { nombre: '', ubicaciones: ['ARPIA'], subUbicaciones: ['Sala de Maternidad'], paginas: ['pagina-espacios', 'pagina-alrededores', 'pagina-buenaspracticas'] },
                { nombre: '', ubicaciones: ['ARPIA'], subUbicaciones: ['Sala de Reuniones Chiminique'], paginas: ['pagina-sala-de-juntas', 'pagina-alrededores', 'pagina-buenaspracticas'] },
                { nombre: '', ubicaciones: ['ARPIA'], subUbicaciones: ['Salón Vial'], paginas: ['pagina-banos', 'pagina-sala-de-juntas', 'pagina-alrededores', 'pagina-buenaspracticas'] },
                { nombre: '', ubicaciones: ['ARPIA'], subUbicaciones: ['Taller Eléctrico'], paginas: ['pagina-banos', 'pagina-oficinas', 'pagina-espacios', 'pagina-alrededores', 'pagina-buenaspracticas'] }
            ],
            CCG: [
                { nombre: '', ubicaciones: ['CBA'], subUbicaciones: null, paginas: ['pagina-lobbys-atencion-al-publico', 'pagina-banos', 'pagina-oficinas', 'pagina-sala-de-juntas', 'pagina-pasillos', 'pagina-elevadores', 'pagina-espacios', 'pagina-comedor', 'pagina-buenaspracticas'] },
                { nombre: '', ubicaciones: ['CBB'], subUbicaciones: null, paginas: ['pagina-lobbys-atencion-al-publico', 'pagina-banos', 'pagina-oficinas', 'pagina-sala-de-juntas', 'pagina-pasillos', 'pagina-elevadores', 'pagina-espacios', 'pagina-comedor', 'pagina-buenaspracticas'] },
                { nombre: '', ubicaciones: ['CBC'], subUbicaciones: null, paginas: ['pagina-lobbys-atencion-al-publico', 'pagina-banos', 'pagina-oficinas', 'pagina-sala-de-juntas', 'pagina-pasillos', 'pagina-elevadores', 'pagina-espacios', 'pagina-comedor', 'pagina-buenaspracticas'] },
                { nombre: '', ubicaciones: ['TORRE #1'], subUbicaciones: null, paginas: ['pagina-lobbys-atencion-al-publico', 'pagina-banos', 'pagina-oficinas', 'pagina-sala-de-juntas', 'pagina-pasillos', 'pagina-elevadores', 'pagina-espacios', 'pagina-comedor', 'pagina-buenaspracticas'] },
                { nombre: '', ubicaciones: ['TORRE #2'], subUbicaciones: null, paginas: ['pagina-lobbys-atencion-al-publico', 'pagina-banos', 'pagina-oficinas', 'pagina-sala-de-juntas', 'pagina-pasillos', 'pagina-elevadores', 'pagina-espacios', 'pagina-comedor', 'pagina-buenaspracticas'] },
                { nombre: '', ubicaciones: ['SÓTANOS'], subUbicaciones: null, paginas: ['pagina-banos', 'pagina-elevadores', 'pagina-secciones-de-parqueos', 'pagina-buenaspracticas'] },
                { nombre: '', ubicaciones: ['PLAZAS'], subUbicaciones: null, paginas: ['pagina-elevadores', 'pagina-plazas', 'pagina-buenaspracticas'] },
                { nombre: '', ubicaciones: ['EXTERIORES'], subUbicaciones: null, paginas: ['pagina-secciones-de-exteriores', 'pagina-buenaspracticas'] }
            ],
            DIUNSA: [
                { nombre: '', ubicaciones: null, subUbicaciones: null, paginas: ['pagina-banos', 'pagina-oficinas', 'pagina-sala-de-juntas', 'pagina-sala-de-ventas', 'pagina-comedor', 'pagina-elevadores', 'pagina-secciones-de-parqueos', 'pagina-alrededores', 'pagina-cuarto-de-aseo', 'pagina-buenaspracticas'] }
            ],
            LAFISE: [
                { nombre: '', ubicaciones: null, subUbicaciones: null, paginas: ['pagina-banos', 'pagina-oficinas', 'pagina-area-de-caja-atencion-al-cliente', 'pagina-comedor', 'pagina-elevadores', 'pagina-secciones-de-parqueos', 'pagina-alrededores', 'pagina-cuarto-de-aseo', 'pagina-buenaspracticas'] }
            ],
            'MALL EL DORADO': [
                { nombre: '', ubicaciones: null, subUbicaciones: null, paginas: ['pagina-banos', 'pagina-oficinas', 'pagina-sala-de-juntas', 'pagina-centro-comercial', 'pagina-comedor', 'pagina-elevadores', 'pagina-secciones-de-parqueos', 'pagina-cuarto-de-aseo', 'pagina-alrededores', 'pagina-buenaspracticas'] }
            ]
        }
    };

    function clonar(obj) {
        return JSON.parse(JSON.stringify(obj));
    }

    function normalizarPaginaMultiple(p) {
        if (!p || typeof p !== 'object') return p;
        if (p.id === 'pagina-1' || p.id === 'pagina-final') {
            p.tipo = 'fija';
            return p;
        }
        p.tipo = 'multiple';
        if (p.type !== undefined) delete p.type;
        const defaultRef = DEFAULT_PAGES_CONFIG.find(d => d.id === p.id || (p.areaKey && d.areaKey === p.areaKey));
        const nombreFallback = (defaultRef && defaultRef.nombreItem) || String(p.titulo || 'Elemento').trim();
        if (!String(p.nombreItem || '').trim()) {
            p.nombreItem = nombreFallback;
        }
        if (!String(p.inputPlaceholder || '').trim()) {
            p.inputPlaceholder = `Número/Nombre de ${p.nombreItem}`;
        }
        if (p.areaKey && !String(p.previewId || '').trim()) {
            p.previewId = `preview-${p.areaKey}`;
        }
        return p;
    }

    function asegurarPaginasFijas(lista) {
        const arr = Array.isArray(lista) ? clonar(lista) : [];
        let p1 = arr.findIndex(p => p && p.id === 'pagina-1');
        if (p1 === -1) {
            arr.unshift({ id: 'pagina-1', tipo: 'fija', titulo: 'Ubicación', orden: 1 });
        } else if (p1 !== 0) {
            const [x] = arr.splice(p1, 1);
            x.tipo = 'fija';
            arr.unshift(x);
        } else {
            arr[0].tipo = 'fija';
        }
        let pf = arr.findIndex(p => p && p.id === 'pagina-final');
        if (pf === -1) {
            arr.push({ id: 'pagina-final', tipo: 'fija', titulo: 'Comentarios Finales', orden: arr.length + 1 });
        } else if (pf !== arr.length - 1) {
            const [x] = arr.splice(pf, 1);
            x.tipo = 'fija';
            arr.push(x);
        } else {
            arr[arr.length - 1].tipo = 'fija';
        }
        arr.forEach((p, idx) => {
            normalizarPaginaMultiple(p);
            p.orden = idx + 1;
        });
        return arr;
    }

    const DEFAULT_GEOCERCAS = {};

    function claveGeocerca(proyecto = '', ubicacion = '', subUbicacion = '') {
        const p = String(proyecto || '').trim();
        const u = String(ubicacion || '').trim();
        const s = String(subUbicacion || '').trim();
        if (!p) return '';
        if (u && s) return `${p}||${u}||${s}`;
        if (u) return `${p}||${u}`;
        return p;
    }

    function normalizarGeocercaItem(rawItem, keyFallback = '') {
        if (!rawItem || typeof rawItem !== 'object') return null;
        const parts = String(keyFallback || '').split('||');
        const proyecto = String(rawItem.proyecto || parts[0] || '').trim().slice(0, 120);
        const ubicacion = String(rawItem.ubicacion !== undefined ? rawItem.ubicacion : (parts[1] || '')).trim().slice(0, 160);
        const subUbicacion = String(rawItem.subUbicacion !== undefined ? rawItem.subUbicacion : (parts[2] || '')).trim().slice(0, 160);
        const lat = Number(rawItem.lat);
        const lng = Number(rawItem.lng);
        const radioRaw = Number(rawItem.radioM);
        if (!proyecto || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
        if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
        const radioM = Number.isFinite(radioRaw) ? Math.round(Math.min(50000, Math.max(25, radioRaw))) : 200;
        return {
            proyecto,
            ubicacion,
            subUbicacion: ubicacion ? subUbicacion : '',
            lat: Number(lat.toFixed(6)),
            lng: Number(lng.toFixed(6)),
            radioM,
            activo: rawItem.activo !== false,
            bloquearFuera: Boolean(rawItem.bloquearFuera)
        };
    }

    function normalizarMapaGeocercas(rawMap) {
        const out = {};
        if (!rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap)) return out;
        Object.keys(rawMap).forEach((k) => {
            const norm = normalizarGeocercaItem(rawMap[k], k);
            if (!norm) return;
            const clave = claveGeocerca(norm.proyecto, norm.ubicacion, norm.subUbicacion);
            if (clave) out[clave] = norm;
        });
        return out;
    }

    function calcularDistanciaMetros(lat1, lng1, lat2, lng2) {
        const a1 = Number(lat1), o1 = Number(lng1), a2 = Number(lat2), o2 = Number(lng2);
        if (![a1, o1, a2, o2].every(Number.isFinite)) return null;
        const R = 6371000;
        const toRad = (deg) => (deg * Math.PI) / 180;
        const dLat = toRad(a2 - a1);
        const dLng = toRad(o2 - o1);
        const sinLat = Math.sin(dLat / 2);
        const sinLng = Math.sin(dLng / 2);
        const h = sinLat * sinLat + Math.cos(toRad(a1)) * Math.cos(toRad(a2)) * sinLng * sinLng;
        return Math.round(2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h))));
    }

    function parsearCoordenadasTexto(texto) {
        const s = String(texto || '').trim();
        if (!s) return null;
        const patrones = [
            /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/,
            /@(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/,
            /[?&](?:q|query|ll|destination)=(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/i,
            /(-?\d{1,2}\.\d{3,})\s*[,;\s]\s*(-?\d{1,3}\.\d{3,})/
        ];
        for (const rx of patrones) {
            const m = s.match(rx);
            if (m) {
                const lat = Number(m[1]);
                const lng = Number(m[2]);
                if (Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
                    return { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) };
                }
            }
        }
        return null;
    }

    function getDefaults() {
        return {
            pages: asegurarPaginasFijas(DEFAULT_PAGES_CONFIG),
            questions: clonar(DEFAULT_QUESTIONS_CONFIG),
            proyectos: clonar(DEFAULT_CONFIG_PROYECTOS.proyectos),
            filtros: clonar(DEFAULT_CONFIG_PROYECTOS.filtros),
            subUbicaciones: clonar(DEFAULT_CONFIG_SUB_UBICACIONES),
            listasEspecificas: clonar(DEFAULT_LISTAS_ESPECIFICAS),
            geocercas: clonar(DEFAULT_GEOCERCAS)
        };
    }

    function normalizarConfig(raw) {
        const def = getDefaults();
        if (!raw || typeof raw !== 'object') return def;

        const pages = Array.isArray(raw.pages) && raw.pages.length >= 2
            ? asegurarPaginasFijas(raw.pages)
            : def.pages;

        const questions = (raw.questions && typeof raw.questions === 'object' && !Array.isArray(raw.questions))
            ? clonar(raw.questions)
            : def.questions;

        const proyectos = (raw.proyectos && typeof raw.proyectos === 'object' && !Array.isArray(raw.proyectos))
            ? clonar(raw.proyectos)
            : def.proyectos;

        const filtros = (raw.filtros && typeof raw.filtros === 'object' && !Array.isArray(raw.filtros))
            ? clonar(raw.filtros)
            : def.filtros;

        const subUbicaciones = (raw.subUbicaciones && typeof raw.subUbicaciones === 'object' && !Array.isArray(raw.subUbicaciones))
            ? clonar(raw.subUbicaciones)
            : def.subUbicaciones;

        const listasEspecificas = (raw.listasEspecificas && typeof raw.listasEspecificas === 'object' && !Array.isArray(raw.listasEspecificas))
            ? clonar(raw.listasEspecificas)
            : def.listasEspecificas;

        const geocercas = normalizarMapaGeocercas(raw.geocercas);

        return { pages, questions, proyectos, filtros, subUbicaciones, listasEspecificas, geocercas };
    }

    function replaceArrayInPlace(target, source) {
        target.splice(0, target.length, ...clonar(source));
    }

    function replaceObjectInPlace(target, source) {
        Object.keys(target).forEach(k => delete target[k]);
        const cloned = clonar(source);
        Object.keys(cloned).forEach(k => { target[k] = cloned[k]; });
    }

    // Contenedores vivos (se mutan in-place para mantener sincronizadas todas las referencias)
    const PAGES_CONFIG = asegurarPaginasFijas(DEFAULT_PAGES_CONFIG);
    const QUESTIONS_CONFIG = clonar(DEFAULT_QUESTIONS_CONFIG);
    const LISTAS_ESPECIFICAS = clonar(DEFAULT_LISTAS_ESPECIFICAS);
    const CONFIG_SUB_UBICACIONES = clonar(DEFAULT_CONFIG_SUB_UBICACIONES);
    const GEOCERCAS_CONFIG = clonar(DEFAULT_GEOCERCAS);
    const CONFIG_PROYECTOS = {
        proyectos: clonar(DEFAULT_CONFIG_PROYECTOS.proyectos),
        filtros: clonar(DEFAULT_CONFIG_PROYECTOS.filtros)
    };

    function obtenerGeocercaAplicable(proyecto = '', ubicacion = '', subUbicacion = '', geocercasFuente = null) {
        const mapa = (geocercasFuente && typeof geocercasFuente === 'object') ? geocercasFuente : GEOCERCAS_CONFIG;
        const p = String(proyecto || '').trim();
        const u = String(ubicacion || '').trim();
        const s = String(subUbicacion || '').trim();
        if (!p || !mapa) return null;

        const candidatos = [];
        if (u && s) {
            candidatos.push({
                clave: claveGeocerca(p, u, s),
                nivel: 'subUbicacion',
                etiqueta: `${p} · ${u} · ${s}`
            });
        }
        if (u) {
            candidatos.push({
                clave: claveGeocerca(p, u),
                nivel: 'ubicacion',
                etiqueta: `${p} · ${u}`
            });
        }
        candidatos.push({
            clave: claveGeocerca(p),
            nivel: 'proyecto',
            etiqueta: `${p} (General)`
        });

        for (const cand of candidatos) {
            const item = mapa[cand.clave];
            if (item && item.activo !== false && Number.isFinite(Number(item.lat)) && Number.isFinite(Number(item.lng))) {
                return {
                    ...item,
                    clave: cand.clave,
                    nivel: cand.nivel,
                    etiqueta: cand.etiqueta
                };
            }
        }
        return null;
    }

    function evaluarPuntoEnGeocerca(lat, lng, geocerca) {
        if (!geocerca || !Number.isFinite(Number(geocerca.lat)) || !Number.isFinite(Number(geocerca.lng))) {
            return null;
        }
        const distM = calcularDistanciaMetros(lat, lng, geocerca.lat, geocerca.lng);
        if (distM === null) return null;
        const radioM = Math.max(25, Math.round(Number(geocerca.radioM) || 200));
        const dentro = distM <= radioM;
        return {
            dentro,
            distanciaM: distM,
            radioM,
            excedenteM: Math.max(0, distM - radioM),
            nivel: geocerca.nivel || (geocerca.subUbicacion ? 'subUbicacion' : (geocerca.ubicacion ? 'ubicacion' : 'proyecto')),
            etiqueta: geocerca.etiqueta || geocerca.proyecto || '',
            lat: Number(geocerca.lat),
            lng: Number(geocerca.lng),
            bloquearFuera: Boolean(geocerca.bloquearFuera)
        };
    }

    let configMeta = {
        version: 0,
        source: 'default',
        updatedBy: '',
        updatedAtMs: 0
    };

    function aplicarEnMemoria(cfg, meta = {}) {
        const norm = normalizarConfig(cfg);
        replaceArrayInPlace(PAGES_CONFIG, norm.pages);
        replaceObjectInPlace(QUESTIONS_CONFIG, norm.questions);
        replaceObjectInPlace(LISTAS_ESPECIFICAS, norm.listasEspecificas);
        replaceObjectInPlace(CONFIG_SUB_UBICACIONES, norm.subUbicaciones);
        replaceObjectInPlace(GEOCERCAS_CONFIG, norm.geocercas);
        replaceObjectInPlace(CONFIG_PROYECTOS.proyectos, norm.proyectos);
        replaceObjectInPlace(CONFIG_PROYECTOS.filtros, norm.filtros);

        configMeta = {
            version: Number(meta.version || 0),
            source: meta.source || 'remote',
            updatedBy: String(meta.updatedBy || ''),
            updatedAtMs: Number(meta.updatedAtMs || Date.now())
        };

        try {
            const listaProyectos = Object.keys(CONFIG_PROYECTOS.proyectos).sort((a, b) => a.localeCompare(b, 'es'));
            sessionStorage.setItem('pibrisa_sup_proyectos_v2', JSON.stringify({
                ts: Date.now(),
                proyectos: listaProyectos
            }));
        } catch (e) {}

        return norm;
    }

    function leerCacheLocal() {
        try {
            const raw = localStorage.getItem(CONFIG_CACHE_KEY);
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            if (!parsed || !parsed.config) return null;
            return parsed;
        } catch (e) {
            return null;
        }
    }

    function guardarCacheLocal(cfg, meta = {}) {
        try {
            localStorage.setItem(CONFIG_CACHE_KEY, JSON.stringify({
                version: Number(meta.version || 0),
                updatedBy: String(meta.updatedBy || ''),
                updatedAtMs: Number(meta.updatedAtMs || Date.now()),
                config: cfg
            }));
        } catch (e) {}
    }

    function aplicarConfigRemota(rawConfig, meta = {}) {
        const norm = aplicarEnMemoria(rawConfig, {
            version: meta.version || 1,
            source: meta.source || 'firestore',
            updatedBy: meta.updatedBy || '',
            updatedAtMs: meta.updatedAtMs || Date.now()
        });
        guardarCacheLocal(norm, configMeta);
        try {
            window.dispatchEvent(new CustomEvent('pibrisa:catalogo-actualizado', {
                detail: { config: norm, meta: { ...configMeta } }
            }));
        } catch (e) {}
        return norm;
    }

    function limpiarCacheConfig() {
        try { localStorage.removeItem(CONFIG_CACHE_KEY); } catch (e) {}
    }

    function getConfigActual() {
        return {
            pages: clonar(PAGES_CONFIG),
            questions: clonar(QUESTIONS_CONFIG),
            proyectos: clonar(CONFIG_PROYECTOS.proyectos),
            filtros: clonar(CONFIG_PROYECTOS.filtros),
            subUbicaciones: clonar(CONFIG_SUB_UBICACIONES),
            listasEspecificas: clonar(LISTAS_ESPECIFICAS),
            geocercas: clonar(GEOCERCAS_CONFIG)
        };
    }

    function getConfigMeta() {
        return { ...configMeta };
    }

    // Hidratación instantánea en 0ms desde caché local si el administrador ya publicó cambios en Firestore
    const cachedInicial = leerCacheLocal();
    if (cachedInicial && cachedInicial.config) {
        aplicarEnMemoria(cachedInicial.config, {
            version: cachedInicial.version || 1,
            source: 'cache',
            updatedBy: cachedInicial.updatedBy || '',
            updatedAtMs: cachedInicial.updatedAtMs || 0
        });
    }

    return {
        SUPERVISORES,
        SUPERVISORES_AUTORIZADOS_BASE,
        PAGES_CONFIG,
        QUESTIONS_CONFIG,
        LISTAS_ESPECIFICAS,
        CONFIG_SUB_UBICACIONES,
        GEOCERCAS_CONFIG,
        CONFIG_PROYECTOS,
        claveGeocerca,
        normalizarGeocercaItem,
        normalizarMapaGeocercas,
        calcularDistanciaMetros,
        parsearCoordenadasTexto,
        obtenerGeocercaAplicable,
        evaluarPuntoEnGeocerca,
        asegurarPaginasFijas,
        normalizarConfig,
        getDefaults,
        getConfigActual,
        getConfigMeta,
        aplicarConfigRemota,
        limpiarCacheConfig
    };
})();
