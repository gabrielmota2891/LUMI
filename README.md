# Lumi

Editor de fotos que funciona en el navegador, en ordenador y móvil. Las fotos no salen del dispositivo.

- **240 filtros de autor** en 12 colecciones, con fuerza regulable, favoritos, buscador y filtros propios.
- **Ajustes de revelado**: exposición, brillo, contraste, altas luces, sombras, blancos, negros, temperatura, matiz, intensidad, saturación, curva por canal, mezclador de 8 colores, tono dividido, textura, claridad, neblina, nitidez, ruido, viñeta, grano, resplandor, halación y aberración. También ajuste automático.
- **Limpiar piel**: detecta las caras, mide el tono de cada una y separa manchas de poros. Protege ojos, cejas y labios. Incluye pincel para corregir la zona y un corrector para quitar granos con un toque.
- **Recorte**, enderezado, giro y volteo.
- **Guardar** en JPEG, PNG o WebP, o el color como LUT `.cube` para otros programas.
- Modo claro y oscuro, deshacer y rehacer, comparador, sesión recordada y uso sin conexión.

## Usar en local

```sh
npm start            # http://localhost:5173
npm test             # recetas, geometría, curva, corrector
npm run test:e2e     # la app real en Chromium (necesita Playwright)
```

No hay compilación ni dependencias que instalar: se puede publicar la carpeta en cualquier hosting estático con HTTPS. Al abrirla en el móvil se puede añadir a la pantalla de inicio.

## Cómo está hecho

| Archivo | Qué hace |
| --- | --- |
| `js/params.js` | Parámetros que comparten ajustes y filtros |
| `js/filters.js` | Las 240 recetas |
| `js/shaders.js` | Revelado, máscara y retoque de piel (GLSL) |
| `js/renderer.js` | Motor WebGL2: vista previa, miniaturas y exportación usan el mismo |
| `js/faces.js` | Caras y guías de piel; carga `vendor/` solo cuando hace falta |
| `js/imaging.js` | Encuadre, curva, corrector y ajuste automático |
| `js/app.js` | Interfaz |

## Añadir un filtro

Una línea en `js/filters.js`, dentro de su colección:

```
Nombre del filtro|ct14 tp8 S195/30 H32/24 sG-24 gr10
```

| Ficha | Significado |
| --- | --- |
| `ct14` | Un parámetro de `js/params.js` y su valor, de -100 a 100 |
| `S195/30`, `H32/24` | Tinte en sombras y en luces: tono en grados y fuerza |
| `hO-10`, `sG20`, `lB-15` | Tono, saturación o luminosidad de un color (R O Y G A B P M) |
| `bwR` | Blanco y negro con filtro de color (N R O Y G B) |
| `L20/50/1` | Fuga de luz: tono, fuerza y posición (0 a 3) |

Las pruebas comprueban que la receta es válida y que no repite otra. Actualiza el recuento de 240 en `tests/unit.test.mjs`.

## Límites

- Necesita WebGL2. HEIC solo se abre en Safari.
- Las fotos de más de 16,7 megapíxeles se reducen a ese tamaño, el máximo que admite el iPhone.
- La foto guardada no conserva los metadatos (cámara, ubicación).

## Créditos

- Detector de caras: [face-api](https://github.com/vladmandic/face-api), licencia MIT (`vendor/LICENSE-face-api`).
- Fotos de ejemplo: colección de datos de [scikit-image](https://github.com/scikit-image/scikit-image).
