import test from 'node:test';
import assert from 'node:assert/strict';
import { COLLECTIONS, FILTERS, parseRecipe } from '../js/filters.js';
import { toVector, INDEX } from '../js/params.js';
import { geoMatrix, invert, apply, outputSize, turnedSize, curveFn, curveTable, NEUTRAL_CURVE, NEUTRAL_GEO, autoAdjust, heal } from '../js/imaging.js';
import { pickSystem, cropFor, splitZoom, simulate, speedName, SPEEDS } from '../js/camera.js';

test('hay cientos de filtros, con nombres e identificadores únicos', () => {
  assert.equal(COLLECTIONS.length, 12);
  assert.equal(FILTERS.length, 240);
  assert.equal(new Set(FILTERS.map((f) => f.id)).size, FILTERS.length);
  assert.equal(new Set(FILTERS.map((f) => f.name)).size, FILTERS.length);
});

test('todas las recetas usan parámetros conocidos', () => {
  for (const f of FILTERS) assert.doesNotThrow(() => toVector(f.recipe), f.name);
});

test('la notación de recetas se interpreta y rechaza errores', () => {
  assert.deepEqual(parseRecipe('ct20 S220/30 hO-10 L20/50/2'), { ct: 20, Sh: 220, Ss: 30, hO: -10, Lh: 20, Ls: 50, Lp: 2 });
  assert.equal(parseRecipe('bwR').wr, 85);
  assert.throws(() => parseRecipe('zzz'));
  assert.throws(() => toVector({ qq: 1 }));
  assert.ok(Math.abs(toVector({ Sh: 180 })[INDEX.Sh] - 0.5) < 1e-6);
});

test('girar, voltear y recortar llevan cada esquina a su sitio', () => {
  const near = (a, b) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-6, `${a} != ${b}`));
  const g = (x) => geoMatrix(400, 200, { ...NEUTRAL_GEO, ...x });
  near(apply(g({}), 0, 0), [0, 0]);
  near(apply(g({ r: 1 }), 0, 0), [200, 0]);
  near(apply(g({ r: 1 }), 400, 200), [0, 400]);
  near(apply(g({ fx: true }), 0, 0), [400, 0]);
  near(apply(g({ c: [0.5, 0.5, 0.5, 0.5] }), 400, 200), [200, 100]);
  const m = g({ r: 3, a: 12, fy: true, c: [0.1, 0.2, 0.5, 0.5] });
  near(apply(invert(m), ...apply(m, 33, 77)), [33, 77]);
  assert.deepEqual(outputSize(400, 200, { ...NEUTRAL_GEO, r: 1 }, 100), { w: 50, h: 100, k: 0.25 });
});

test('al enderezar no quedan esquinas vacías', () => {
  for (const a of [-45, -20, 3, 30, 45]) for (const r of [0, 1]) for (const [w, h] of [[400, 200], [300, 500]]) {
    const geo = { ...NEUTRAL_GEO, a, r }, [W, H] = turnedSize(w, h, geo), inv = invert(geoMatrix(w, h, geo));
    for (const c of [[0, 0], [W, 0], [0, H], [W, H]]) {
      const [x, y] = apply(inv, ...c);
      assert.ok(x > -1e-6 && y > -1e-6 && x < w + 1e-6 && y < h + 1e-6, `a=${a} r=${r}: ${x},${y}`);
    }
  }
});

test('la curva pasa por sus puntos y nunca retrocede', () => {
  const p = [[0, 0], [0.2, 0.05], [0.5, 0.6], [0.8, 0.95], [1, 1]], f = curveFn(p);
  for (const [x, y] of p) assert.ok(Math.abs(f(x) - y) < 1e-9);
  for (let i = 1; i <= 200; i++) assert.ok(f(i / 200) >= f((i - 1) / 200) - 1e-9);
  assert.equal(curveTable(NEUTRAL_CURVE), null);
});

test('el ajuste automático aclara lo oscuro y respeta una foto correcta', () => {
  const ramp = (f) => Uint8Array.from({ length: 4000 }, (_, i) => (i % 4 === 3 ? 255 : f(Math.floor(i / 4) / 999) * 255));
  const dark = autoAdjust(ramp((x) => x * 0.35)), good = autoAdjust(ramp((x) => x));
  assert.ok(dark.br > 15 && dark.wh > 15, JSON.stringify(dark));
  assert.ok(Math.abs(good.br ?? 0) < 8 && !good.tp && !good.tn, JSON.stringify(good));
});

test('el corrector borra una marca y no toca lo de alrededor', () => {
  const W = 120, H = 120, data = new Uint8ClampedArray(W * H * 4);
  const skin = (x) => [200 + x * 0.2, 150 + x * 0.2, 130, 255];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) data.set(Math.hypot(x - 60, y - 60) < 5 ? [120, 50, 40, 255] : skin(x), (y * W + x) * 4);
  const ctx = {
    canvas: { width: W, height: H },
    getImageData: (x, y, w, h) => { const d = new Uint8ClampedArray(w * h * 4); for (let j = 0; j < h; j++) d.set(data.subarray(((y + j) * W + x) * 4, ((y + j) * W + x + w) * 4), j * w * 4); return { data: d, width: w, height: h }; },
    putImageData: (i, x, y) => { for (let j = 0; j < i.height; j++) data.set(i.data.subarray(j * i.width * 4, (j + 1) * i.width * 4), ((y + j) * W + x) * 4); },
  };
  const corner = [...data.subarray(0, 4)];
  assert.ok(heal(ctx, 60, 60, 10));
  const mid = data.subarray((60 * W + 60) * 4, (60 * W + 60) * 4 + 3);
  skin(60).slice(0, 3).forEach((v, k) => assert.ok(Math.abs(mid[k] - v) < 6, `${[...mid]}`));
  assert.deepEqual([...data.subarray(0, 4)], corner);
});

test('cámara: el encuadre respeta proporción, orientación y zoom', () => {
  assert.deepEqual(cropFor(1920, 1080, 4 / 3), { x: 240, y: 0, w: 1440, h: 1080 });
  assert.deepEqual(cropFor(1080, 1920, 4 / 3), { x: 0, y: 240, w: 1080, h: 1440 });
  assert.deepEqual(cropFor(1000, 1000, 1, 4), { x: 375, y: 375, w: 250, h: 250 });
});

test('cámara: el zoom usa primero la lente y luego el recorte', () => {
  assert.deepEqual(splitZoom(3, null), { lens: 1, digital: 3 });
  assert.deepEqual(splitZoom(3, { min: 0.5, max: 5 }), { lens: 3, digital: 1 });
  assert.deepEqual(splitZoom(10, { min: 0.5, max: 5 }), { lens: 5, digital: 2 });
});

test('cámara: solo se simula lo que la cámara no controla', () => {
  const m = { iso: 800, speed: 1 / 60, wb: 7000, focus: null, ev: 1 };
  const none = simulate(m, {});
  assert.equal(none.ex, 100); // dos pasos por ISO y uno de exposición
  assert.ok(none.gr > 0 && none.tp > 0);
  assert.deepEqual(simulate(m, { iso: true, speed: true, ev: true, wb: true }), {});
  assert.deepEqual(simulate({ iso: 200, speed: 1 / 60, wb: 5200, focus: null, ev: 0 }, {}), {});
  assert.deepEqual(simulate({ iso: 100, speed: 1 / 30, wb: null, focus: null, ev: 0 }, {}), {}, 'ISO y velocidad se compensan');
  assert.deepEqual([1 / 125, 1 / 2.5, 1].map(speedName), ['1/125', '1/2.5', '1 s']);
  for (let i = 1; i < SPEEDS.length; i++) assert.ok(SPEEDS[i] > SPEEDS[i - 1]);
});

test('cámara: en iPhone se elige la cámara que reúne las lentes', () => {
  const d = (label, kind = 'videoinput') => ({ kind, label, deviceId: label });
  assert.equal(pickSystem([d('Cámara delantera'), d('Cámara trasera'), d('Cámara dual trasera'), d('Cámara triple trasera')]), 'Cámara triple trasera');
  assert.equal(pickSystem([d('Back Camera'), d('Back Dual Wide Camera')]), 'Back Dual Wide Camera');
  assert.equal(pickSystem([d('camera2 0, facing back'), d('Front Dual Camera'), d('triple', 'audioinput')]), null);
});
