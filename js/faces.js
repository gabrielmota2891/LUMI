import { geoMatrix, apply, outputSize } from './imaging.js';

// Detección de caras en el propio dispositivo. La librería (face-api, MIT) y
// sus modelos van en vendor/ y solo se cargan la primera vez que se retoca piel.
let engine;
async function loadEngine() {
  const fa = await import('../vendor/face-api.esm.js');
  await fa.tf.ready();
  const base = new URL('../vendor/', import.meta.url).href;
  await Promise.all([fa.nets.tinyFaceDetector.loadFromUri(base), fa.nets.faceLandmark68Net.loadFromUri(base)]);
  return fa;
}

const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const center = (p) => p.reduce((s, q) => [s[0] + q[0] / p.length, s[1] + q[1] / p.length], [0, 0]);
const grow = (p, k) => { const c = center(p); return p.map((q) => mix(c, q, k)); };

/** Color de piel de una cara: mediana de las mejillas y la nariz, sin sombras ni brillos. */
function skinTone(ctx, p) {
  const { width: W, height: H } = ctx.canvas;
  const px = [];
  for (const i of [2, 3, 4, 12, 13, 14]) for (let t = 0.3; t < 0.8; t += 0.06) px.push(mix(p[i], p[30], t));
  for (const i of [27, 28, 29]) px.push(p[i]);
  const c = px.filter(([x, y]) => x >= 0 && y >= 0 && x < W && y < H)
    .map(([x, y]) => ctx.getImageData(Math.floor(x), Math.floor(y), 1, 1).data)
    .map((d) => [d[0], d[1], d[2], 0.2126 * d[0] + 0.7152 * d[1] + 0.0722 * d[2]])
    .sort((a, b) => a[3] - b[3]);
  const mid = c.slice(Math.floor(c.length * 0.3), Math.ceil(c.length * 0.85));
  if (!mid.length) return null;
  return [0, 1, 2].map((k) => Math.round(mid.reduce((s, d) => s + d[k], 0) / mid.length));
}

/**
 * Devuelve las caras en coordenadas 0..1 de la foto: contorno, zonas que se
 * protegen (ojos, cejas, labios), tamaño y color de piel.
 */
export async function findFaces(source) {
  engine ??= loadEngine();
  let fa;
  try { fa = await engine; } catch (e) { engine = undefined; throw e; }
  // El detector espera la foto en un canvas de tamaño moderado.
  const k = Math.min(1, 1280 / Math.max(source.width, source.height));
  const c = Object.assign(document.createElement('canvas'), { width: Math.round(source.width * k), height: Math.round(source.height * k) });
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(source, 0, 0, c.width, c.height);
  const opts = new fa.TinyFaceDetectorOptions({ inputSize: 608, scoreThreshold: 0.35 });
  const found = await fa.detectAllFaces(c, opts).withFaceLandmarks();
  const unit = (list) => list.map(([x, y]) => [x / c.width, y / c.height]);
  return found.flatMap((f) => {
    const p = f.landmarks.positions.map((q) => [q.x, q.y]);
    const tone = skinTone(ctx, p);
    if (!tone) return [];
    const up = mix(p[8], p[27], 1); // de la barbilla al entrecejo
    const lift = [(up[0] - p[8][0]) * 0.42, (up[1] - p[8][1]) * 0.42];
    const brow = p.slice(17, 27).map((q) => [q[0] + lift[0], q[1] + lift[1]]);
    return [{
      tone,
      size: Math.hypot(p[16][0] - p[0][0], p[16][1] - p[0][1]) / Math.min(c.width, c.height),
      center: unit([p[30]])[0],
      oval: unit([...p.slice(0, 17), ...brow.reverse()]),
      keep: [grow(p.slice(36, 42), 1.55), grow(p.slice(42, 48), 1.55), grow(p.slice(48, 60), 1.12)].map(unit),
      brows: [p.slice(17, 22), p.slice(22, 27)].map(unit),
    }];
  });
}

/**
 * Pinta dos guías para el shader con el encuadre actual:
 * `zone`: rojo = dentro de una cara, verde = protegido.
 * `tone`: color de piel de la cara más cercana en cada punto.
 */
export function drawFaces(faces, zone, tone, w, h, geo, edge = 1024) {
  const size = outputSize(w, h, geo, edge);
  const m = geoMatrix(w, h, geo, size.k);
  const unit = Math.hypot(m[0], m[1]) * Math.min(w, h);
  const at = ([x, y]) => apply(m, x * w, y * h);
  for (const c of [zone, tone]) { c.width = size.w; c.height = size.h; }
  const z = zone.getContext('2d'), t = tone.getContext('2d');
  z.fillStyle = '#000';
  z.fillRect(0, 0, size.w, size.h);
  const mean = [0, 1, 2].map((k) => Math.round(faces.reduce((s, f) => s + f.tone[k], 0) / faces.length));
  t.fillStyle = `rgb(${mean})`;
  t.fillRect(0, 0, size.w, size.h);
  const path = (pts, close = true) => {
    z.beginPath();
    pts.map(at).forEach((q, i) => (i ? z.lineTo(...q) : z.moveTo(...q)));
    if (close) z.closePath();
  };
  // Borde difuso por capas, porque ctx.filter no existe en Safari.
  const soft = (color, pts, feather) => {
    z.fillStyle = z.strokeStyle = color;
    z.lineJoin = z.lineCap = 'round';
    path(pts);
    z.globalAlpha = 0.34;
    for (let i = 6; i >= 1; i--) { z.lineWidth = (feather * i) / 3; z.stroke(); }
    z.globalAlpha = 1;
    z.fill();
  };
  for (const f of [...faces].sort((a, b) => b.size - a.size)) {
    const s = f.size * unit;
    const [x, y] = at(f.center);
    const g = t.createRadialGradient(x, y, s * 0.9, x, y, s * 2.6);
    g.addColorStop(0, `rgb(${f.tone})`);
    g.addColorStop(1, `rgba(${f.tone},0)`);
    t.fillStyle = g;
    t.fillRect(0, 0, size.w, size.h);
    soft('#f00', f.oval, s * 0.1);
  }
  z.globalCompositeOperation = 'lighter';
  for (const f of faces) {
    const s = f.size * unit;
    for (const k of f.keep) soft('#0f0', k, s * 0.05);
    z.strokeStyle = '#0f0';
    for (const b of f.brows) {
      path(b, false);
      z.globalAlpha = 0.5;
      for (let i = 4; i >= 1; i--) { z.lineWidth = s * 0.028 * i; z.stroke(); }
      z.globalAlpha = 1;
    }
  }
  z.globalCompositeOperation = 'source-over';
}
