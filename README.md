# Nikron

Editor de fotos que funciona en el navegador, en ordenador y móvil. Las fotos no salen del dispositivo.

- **240 filtros de autor** en 12 colecciones, con fuerza regulable, favoritos, buscador y filtros propios.
- **Ajustes de revelado**: exposición, brillo, contraste, altas luces, sombras, blancos, negros, temperatura, matiz, intensidad, saturación, curva por canal, mezclador de 8 colores, tono dividido, textura, claridad, neblina, nitidez, ruido, viñeta, grano, resplandor, halación y aberración. También ajuste automático.
- **Limpiar piel**: detecta las caras, mide el tono de cada una y separa manchas de poros. Protege ojos, cejas y labios. Incluye pincel para corregir la zona y un corrector para quitar granos con un toque.
- **Cámara** con filtros en vivo, zoom, temporizador, cuadrícula, y modos automático y manual (ISO, velocidad, apertura, enfoque, blancos y exposición).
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
| `js/camera.js` | Cámara: visor, zoom, mandos y disparo |
| `js/depth.js` | Separa persona y fondo para la apertura simulada |
| `js/app.js` | Interfaz |

## Qué controla de verdad la cámara

Depende del navegador y del móvil. Nikron pregunta a la cámara qué admite, usa el control real si existe y, si no, lo simula. La interfaz indica siempre cuál de los dos es.

| Control | Real | Si no se puede |
| --- | --- | --- |
| Zoom | Chrome en Android y Safari, según la lente | Recorte digital |
| ISO y velocidad | Chrome en Android, en algunos móviles | Luz y grano al revelar; desde 1/8 s se suman fotogramas |
| Blancos y exposición | Chrome en Android, en algunos móviles | Al revelar |
| Enfoque manual | Chrome en Android, en algunos móviles | No disponible: enfoque automático |
| Apertura | Nunca: ninguna web la controla | Desenfoque del fondo |

La foto sale del vídeo de la cámara a la máxima resolución que ofrezca el navegador, que puede ser menor que la de la app de cámara del móvil. Se abre en el editor con el filtro y los ajustes aplicados, y todos se pueden cambiar después. Hace falta HTTPS o `localhost`.

En iPhone, Safari no permite controlar ISO ni velocidad. Nikron usa ahí la cámara que reúne todas las lentes, así que el zoom cambia de una a otra, y «Guardar» abre la hoja de compartir para llevar la foto a Fotos.

## App de iPhone

`ios/` contiene la app nativa. La cámara es propia (AVFoundation) y el editor es esta misma web, que Xcode copia dentro de la app al compilar.

Para instalarla en tu iPhone hacen falta un Mac con Xcode 16 o posterior (compatible con el iOS del móvil) e iOS 18 o posterior:

1. Abre `ios/Nikron.xcodeproj`.
2. En el proyecto, target **Nikron**, pestaña **Signing & Capabilities**, elige tu equipo. Sirve un Apple ID gratuito. Si el identificador `app.nikron.camera` está ocupado, pon otro.
3. Conecta el iPhone por cable, acepta «Confiar» y activa el **Modo de desarrollador** en Ajustes, Privacidad y seguridad.
4. Elige tu iPhone arriba y pulsa **Run**. Si iOS no abre la app, confía en tu certificado en Ajustes, General, VPN y gestión de dispositivos.

Con un Apple ID gratuito la app caduca a los 7 días y hay que volver a pulsar Run. Con el programa de desarrolladores de Apple dura un año y se puede publicar.

| Control | En la app nativa |
| --- | --- |
| ISO, velocidad, enfoque, blancos y exposición | Reales |
| Zoom | Cambia de lente. En manual se usa cada lente por separado, porque iOS no deja ajustar a mano la cámara combinada |
| Apertura | Simulada: la lente es fija |
| Resolución | El original se guarda a la máxima que dé la cámara. El editor trabaja con 24 MP como mucho, o 16,7 si el sistema no admite más |

En el visor, los filtros muestran su color. El grano, el viñeteado y los brillos se añaden al abrir la foto en el editor.

`.github/workflows/ios.yml` compila la app y pasa sus pruebas en un simulador en cada cambio.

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

## Marca

El símbolo y el logotipo son vectoriales: `icons/icon.svg` y los símbolos `i-mark` e `i-word` de `index.html`. Naranja `#e96329`, negro y crema `#f7f6f1`. Alrededor de la foto el fondo es gris neutro para no alterar cómo se percibe el color.

## Límites

- Necesita WebGL2. HEIC solo se abre en Safari.
- Las fotos de más de 16,7 megapíxeles se reducen a ese tamaño, el máximo que admite el iPhone.
- La foto guardada no conserva los metadatos (cámara, ubicación).

## Créditos

- Detector de caras: [face-api](https://github.com/vladmandic/face-api), licencia MIT (`vendor/LICENSE-face-api`).
- Separación de fondo: [MediaPipe Selfie Segmentation](https://github.com/google-ai-edge/mediapipe), licencia Apache-2.0 (`vendor/seg/LICENSE`).
- Fotos de ejemplo: colección de datos de [scikit-image](https://github.com/scikit-image/scikit-image).
