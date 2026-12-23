// Geometría, curva, corrector y análisis de la foto. Todo en CPU y sin DOM
// salvo donde se recibe un canvas.

export const NEUTRAL_GEO = { r: 0, fx: false, fy: false, a: 0, c: [0, 0, 1, 1] };

/** Tamaño de la foto tras los giros de 90°, antes de recortar. */
export const turnedSize = (w, h, geo) => (geo.r % 2 ? [h, w] : [w, h]);

/** Escala mínima para que al enderezar no aparezcan esquinas vacías. */
export function coverScale(w, h, deg) {
  const t = Math.abs((deg * Math.PI) / 180);
  return Math.cos(t) + Math.sin(t) * Math.max(w / h, h / w);
}

/**
 * Matriz [a,b,c,d,e,f] de píxeles de la foto original a píxeles del encuadre.
 * `k` es la escala de salida respecto al original.
 */
export function geoMatrix(w, h, geo, k = 1) {
  const [W, H] = turnedSize(w, h, geo);
  const t = (geo.a * Math.PI) / 180 + (geo.r * Math.PI) / 2;
  const s = coverScale(W, H, geo.a) * k;
  // Los volteos se aplican en pantalla, después de girar.
  const fx = geo.fx ? -1 : 1, fy = geo.fy ? -1 : 1;
  const a = Math.cos(t) * s * fx, b = Math.sin(t) * s * fy;
  const c = -Math.sin(t) * s * fx, d = Math.cos(t) * s * fy;
  const ox = (W / 2 - geo.c[0] * W) * k, oy = (H / 2 - geo.c[1] * H) * k;
  return [a, b, c, d, ox - (a * w) / 2 - (c * h) / 2, oy - (b * w) / 2 - (d * h) / 2];
}

export function invert([a, b, c, d, e, f]) {
  const D = a * d - b * c;
  return [d / D, -b / D, -c / D, a / D, (c * f - d * e) / D, (b * e - a * f) / D];
}
export const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

export function outputSize(w, h, geo, maxEdge = Infinity) {
  const [W, H] = turnedSize(w, h, geo);
  const cw = W * geo.c[2], ch = H * geo.c[3];
  const k = Math.min(1, maxEdge / Math.max(cw, ch));
  return { w: Math.max(1, Math.round(cw * k)), h: Math.max(1, Math.round(ch * k)), k };
}

/** Dibuja la foto encuadrada en `out`. `ratio` = tamaño de `img` respecto al original. */
export function drawFramed(img, out, w, h, geo, maxEdge, ratio = 1) {
  const size = outputSize(w, h, geo, maxEdge);
  out.width = size.w;
  out.height = size.h;
  const ctx = out.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.setTransform(...geoMatrix(w, h, geo, size.k));
  ctx.drawImage(img, 0, 0, w, h);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return size;
}

/** Pinta los trazos (en coordenadas 0..1 del original) como máscara: rojo añade, verde quita. */
export function drawStrokes(strokes, out, w, h, geo, edge = 1024) {
  const size = outputSize(w, h, geo, edge);
  out.width = size.w;
  out.height = size.h;
  const ctx = out.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, size.w, size.h);
  const m = geoMatrix(w, h, geo, size.k);
  const scale = Math.hypot(m[0], m[1]) * Math.min(w, h);
  ctx.lineCap = ctx.lineJoin = 'round';
  for (const s of strokes) {
    // Un trazo nuevo sustituye al anterior: "añadir" borra lo quitado, y viceversa.
    const r = s.r * scale;
    ctx.strokeStyle = s.add ? '#f00' : '#0f0';
    ctx.beginPath();
    s.p.forEach(([x, y], i) => {
      const [X, Y] = apply(m, x * w, y * h);
      if (i) ctx.lineTo(X, Y);
      else { ctx.moveTo(X, Y); ctx.lineTo(X + 0.01, Y); }
    });
    // Borde difuso por capas: ctx.filter no existe en Safari.
    ctx.globalAlpha = 0.4;
    for (let i = 0; i < 6; i++) { ctx.lineWidth = r * (2.2 - i * 0.2); ctx.stroke(); }
    ctx.globalAlpha = 1;
  }
}

/**
 * Corrector: tapa una marca con la zona vecina cuyo contorno más se parece,
 * corrigiendo la diferencia de luz. Coordenadas y radio en px del original.
 */
export function heal(ctx, cx, cy, radius) {
  const { width: W, height: H } = ctx.canvas;
  const r = Math.max(2, Math.round(radius));
  const reach = r * 4 + 2;
  const x0 = Math.max(0, Math.round(cx) - reach), y0 = Math.max(0, Math.round(cy) - reach);
  const w = Math.min(W, Math.round(cx) + reach) - x0, h = Math.min(H, Math.round(cy) + reach) - y0;
  if (w < r * 3 || h < r * 3) return false;
  const img = ctx.getImageData(x0, y0, w, h);
  const src = new Uint8ClampedArray(img.data);
  const px = Math.round(cx) - x0, py = Math.round(cy) - y0;
  const ring = Array.from({ length: 24 }, (_, i) => {
    const t = (i / 24) * 2 * Math.PI;
    return [Math.round(Math.cos(t) * r * 1.1), Math.round(Math.sin(t) * r * 1.1)];
  });
  const at = (x, y, k) => src[(Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))) * 4 + k];
  let best = null;
  for (const dist of [2.1, 2.6]) {
    for (let i = 0; i < 16; i++) {
      const dx = Math.round(Math.cos((i / 16) * 2 * Math.PI) * r * dist);
      const dy = Math.round(Math.sin((i / 16) * 2 * Math.PI) * r * dist);
      if (px + dx < r || py + dy < r || px + dx >= w - r || py + dy >= h - r) continue;
      const mean = [0, 0, 0];
      const diffs = ring.map(([a, b]) => [0, 1, 2].map((k) => at(px + a, py + b, k) - at(px + dx + a, py + dy + b, k)));
      for (const d of diffs) for (let k = 0; k < 3; k++) mean[k] += d[k] / ring.length;
      let cost = 0;
      for (const d of diffs) for (let k = 0; k < 3; k++) cost += (d[k] - mean[k]) ** 2;
      cost += (mean[0] ** 2 + mean[1] ** 2 + mean[2] ** 2) * 6;
      // Penaliza parches con textura fuerte dentro (pelo, borde, otra marca).
      let v = 0, n = 0; const c0 = [0, 1, 2].map((k) => at(px + dx + ring[0][0], py + dy + ring[0][1], k));
      for (let b = -r; b <= r; b += Math.max(1, r >> 2)) for (let a = -r; a <= r; a += Math.max(1, r >> 2)) {
        for (let k = 0; k < 3; k++) v += (at(px + dx + a, py + dy + b, k) - c0[k]) ** 2;
        n++;
      }
      cost += (v / n) * 12;
      if (!best || cost < best.cost) best = { cost, dx, dy, mean };
    }
  }
  if (!best) return false;
  for (let b = -r; b <= r; b++) for (let a = -r; a <= r; a++) {
    const X = px + a, Y = py + b;
    if (X < 0 || Y < 0 || X >= w || Y >= h) continue;
    const d = Math.hypot(a, b) / r;
    if (d >= 1) continue;
    const t = Math.min(1, (1 - d) / 0.35), k1 = t * t * (3 - 2 * t);
    for (let k = 0; k < 3; k++) {
      const i = (Y * w + X) * 4 + k;
      img.data[i] = src[i] * (1 - k1) + (at(X + best.dx, Y + best.dy, k) + best.mean[k]) * k1;
    }
  }
  ctx.putImageData(img, x0, y0);
  return true;
}

// --- Curva de tonos -----------------------------------------------------------
export const NEUTRAL_CURVE = { rgb: [[0, 0], [1, 1]], r: [[0, 0], [1, 1]], g: [[0, 0], [1, 1]], b: [[0, 0], [1, 1]] };
export const isLinear = (p) => p.length === 2 && p[0][0] === 0 && p[0][1] === 0 && p[1][0] === 1 && p[1][1] === 1;

/** Interpolación cúbica monótona (Fritsch–Carlson): la curva nunca hace bucles. */
export function curveFn(points) {
  const p = [...points].sort((a, b) => a[0] - b[0]);
  const n = p.length;
  const d = [], m = new Array(n).fill(0);
  for (let i = 0; i < n - 1; i++) d.push((p[i + 1][1] - p[i][1]) / Math.max(1e-6, p[i + 1][0] - p[i][0]));
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = m[i + 1] = 0; continue; }
    const s = Math.hypot(m[i] / d[i], m[i + 1] / d[i]);
    if (s > 3) { m[i] *= 3 / s; m[i + 1] *= 3 / s; }
  }
  return (x) => {
    if (x <= p[0][0]) return p[0][1];
    if (x >= p[n - 1][0]) return p[n - 1][1];
    let i = 0;
    while (x > p[i + 1][0]) i++;
    const h = p[i + 1][0] - p[i][0], t = (x - p[i][0]) / h, t2 = t * t, t3 = t2 * t;
    const y = (2 * t3 - 3 * t2 + 1) * p[i][1] + (t3 - 2 * t2 + t) * h * m[i]
      + (-2 * t3 + 3 * t2) * p[i + 1][1] + (t3 - t2) * h * m[i + 1];
    return Math.min(1, Math.max(0, y));
  };
}

export function curveTable(curve) {
  if (Object.values(curve).every(isLinear)) return null;
  const all = curveFn(curve.rgb), ch = [curve.r, curve.g, curve.b].map(curveFn);
  const t = new Uint8ClampedArray(1024);
  for (let i = 0; i < 256; i++) {
    for (let k = 0; k < 3; k++) t[i * 4 + k] = Math.round(ch[k](all(i / 255)) * 255);
    t[i * 4 + 3] = 255;
  }
  return t;
}

// --- Ajuste automático ----------------------------------------------------------
const clamp = (x, a, b) => Math.round(Math.min(b, Math.max(a, x)));

/** Propone ajustes de luz y color a partir de píxeles RGBA. Prudente a propósito. */
export function autoAdjust(px) {
  const hist = new Uint32Array(256);
  const n = px.length / 4;
  let gr = 0, gg = 0, gb = 0, gn = 0, sat = 0;
  for (let i = 0; i < px.length; i += 4) {
    const r = px[i], g = px[i + 1], b = px[i + 2];
    hist[Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b)]++;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    sat += mx ? (mx - mn) / mx : 0;
    if (mx > 60 && mx < 245 && (mx - mn) / mx < 0.22) { gr += r; gg += g; gb += b; gn++; }
  }
  const pct = (q) => { let s = 0; for (let i = 0; i < 256; i++) { s += hist[i]; if (s >= q * n) return i / 255; } return 1; };
  const lo = pct(0.01), mid = pct(0.5), hi = pct(0.99), dark = pct(0.2), light = pct(0.85);
  const out = {
    br: clamp((Math.log(Math.max(mid, 0.02)) / Math.log(0.44) - 1) * 32, -22, 34),
    wh: clamp((0.965 - hi) * 90, -12, 34),
    bl: clamp((0.02 - lo) * 170, -36, 6),
    sh: clamp((0.17 - dark) * 170, 0, 32),
    hi: clamp((0.78 - light) * 130, -34, 0),
    vb: clamp((0.34 - sat / n) * 60, 0, 18),
    ct: clamp((0.62 - (light - dark)) * 34, 0, 16),
  };
  // El blanco solo se corrige si hay bastantes grises de los que fiarse.
  if (gn > n * 0.06) {
    const l = Math.log2(gr / gb);
    out.tp = clamp(-l * 34, -22, 22);
    out.tn = clamp(Math.log2((2 * gg) / (gr + gb)) * 40, -14, 14);
  }
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v));
}
