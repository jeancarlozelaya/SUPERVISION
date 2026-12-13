# Supervisión · Pisos Brillantes (Paquete Independiente)

Esta carpeta contiene el módulo completo de **Supervisión** 100% desacoplado del resto de `CCG`, listo para subirse a un repositorio propio en GitHub y servir como base para generar la aplicación Android (`.apk`).

## Qué incluye
- Todas las pantallas de Supervisión (`index.html`, Menú, Reporte, Programación, Hallazgos, Revisión/Datos, Editor y Portal de Clientes).
- Estilos, scripts, íconos PWA (`Imágenes/`), Service Worker (`sw-index.js`) y `manifest.json` propios.
- Configuración de Firebase (`firebase-applet-config.json`, `firestore.rules`, `firebase-blueprint.json`) conectada a tu misma base de datos de producción.
- `js/endpoints.js` reducido únicamente a los endpoints de Supervisión.

## Cómo subirlo a tu nuevo repositorio
1. Crea un nuevo repositorio en GitHub (por ejemplo `supervision-pibrisa`).
2. Sube **todo el contenido interno** de esta carpeta `supervision-standalone/` a la raíz de ese nuevo repositorio.
3. Verifica que esté la carpeta `Imágenes/` con `Icono.png` y `pwa/` (`icon-192.png`, `icon-512.png`, `icon-512-maskable.png`). Si al descargar no aparecen esas imágenes PNG, solo cópialas desde la carpeta `Imágenes/` principal del proyecto.
4. Si deseas publicarlo en web/PWA, activa **GitHub Pages** en la rama principal (`main` / `root`).
5. En **Firebase Console → Authentication → Settings → Authorized domains**, verifica que tu dominio esté autorizado (si usas la misma cuenta `jeancarlozelaya.github.io` ya funciona de inmediato; para la futura APK con Capacitor/WebView asegúrate de mantener `localhost`).

> Nota: Esta carpeta está excluida en `.gitignore` del repositorio principal `CCG` para que no se suba por accidente al proyecto anterior.
