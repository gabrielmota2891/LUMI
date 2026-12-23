// Vocabulario común de Nikron: los mismos parámetros describen los ajustes
// manuales y las recetas de los filtros, y el shader los lee por índice.

export const COLORS = [
  ['R', 'Rojos', 0], ['O', 'Naranjas', 30], ['Y', 'Amarillos', 60], ['G', 'Verdes', 120],
  ['A', 'Cianes', 180], ['B', 'Azules', 220], ['P', 'Violetas', 270], ['M', 'Magentas', 315],
];

export const KEYS = [
  'ex', 'br', 'ct', 'hi', 'sh', 'wh', 'bl',        // luz
  'tp', 'tn', 'vb', 'sa', 'fd',                    // color
  'rc', 'gc', 'bc',                                // contraste por canal
  'cl', 'tx', 'dh', 'sp', 'nr',                    // detalle
  'vg', 'gr', 'gz', 'gl', 'hl', 'ca',              // efectos
  'Sh', 'Ss', 'Hh', 'Hs', 'ba',                    // tono dividido (sombras / luces)
  'bw', 'wr', 'wg', 'wb',                          // blanco y negro y mezcla de canales
  'Lh', 'Ls', 'Lp',                                // fuga de luz
  ...['h', 's', 'l'].flatMap((k) => COLORS.map(([c]) => k + c)),
];

export const INDEX = Object.fromEntries(KEYS.map((k, i) => [k, i]));
const HUES = new Set(['Sh', 'Hh', 'Lh']);

/** Pasa valores de interfaz (-100..100, tonos en grados) al vector del shader. */
export function toVector(values = {}) {
  const v = new Float32Array(KEYS.length);
  for (const [k, x] of Object.entries(values)) {
    if (!(k in INDEX)) throw new Error(`Parámetro desconocido: ${k}`);
    v[INDEX[k]] = HUES.has(k) ? x / 360 : k === 'Lp' ? x : x / 100;
  }
  return v;
}

const S = (key, name, min = -100, max = 100) => ({ key, name, min, max });

export const GROUPS = {
  luz: [
    S('ex', 'Exposición'), S('br', 'Brillo'), S('ct', 'Contraste'), S('hi', 'Altas luces'),
    S('sh', 'Sombras'), S('wh', 'Blancos'), S('bl', 'Negros'),
  ],
  color: [S('tp', 'Temperatura'), S('tn', 'Matiz'), S('vb', 'Intensidad'), S('sa', 'Saturación')],
  tono: [
    S('Sh', 'Tono en sombras', 0, 360), S('Ss', 'Fuerza en sombras', 0),
    S('Hh', 'Tono en luces', 0, 360), S('Hs', 'Fuerza en luces', 0), S('ba', 'Equilibrio'),
  ],
  detalle: [
    S('tx', 'Textura'), S('cl', 'Claridad'), S('dh', 'Quitar neblina'),
    S('sp', 'Nitidez', 0), S('nr', 'Reducir ruido', 0),
  ],
  efectos: [
    S('vg', 'Viñeta'), S('fd', 'Desvanecido', 0), S('gr', 'Grano', 0), S('gz', 'Tamaño del grano', 0),
    S('gl', 'Resplandor', 0), S('hl', 'Halación', 0), S('ca', 'Aberración cromática', 0),
  ],
};

export const SKIN = [
  S('sm', 'Suavizado', 0), S('bm', 'Imperfecciones', 0), S('po', 'Conservar poros', 0),
  S('ev', 'Igualar tono', 0), S('rd', 'Reducir rojeces', 0), S('sn', 'Quitar brillos', 0),
  S('lu', 'Luminosidad'),
];

export const SKIN_OFF = { sm: 0, bm: 40, po: 60, ev: 0, rd: 0, sn: 0, lu: 0 };
export const SKIN_PRESETS = {
  Natural: { sm: 55, bm: 45, po: 75, ev: 15, rd: 20, sn: 15, lu: 4 },
  Estudio: { sm: 75, bm: 60, po: 60, ev: 30, rd: 35, sn: 35, lu: 8 },
  Editorial: { sm: 85, bm: 80, po: 70, ev: 45, rd: 45, sn: 25, lu: 12 },
  Porcelana: { sm: 100, bm: 95, po: 25, ev: 60, rd: 60, sn: 45, lu: 20 },
};
export const skinActive = (s) => ['sm', 'ev', 'rd', 'sn', 'lu'].some((k) => s[k]);
