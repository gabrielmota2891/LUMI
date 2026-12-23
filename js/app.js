import { COLORS, GROUPS, SKIN, SKIN_OFF, SKIN_PRESETS, skinActive } from './params.js';
import { COLLECTIONS, FILTERS, filterById } from './filters.js';
import { Renderer } from './renderer.js';
import { findFaces, drawFaces } from './faces.js';
import { createCamera } from './camera.js';
import { STOPS, stopName, blurRadius, findSubject, focusMask } from './depth.js';
import {
  NEUTRAL_GEO, NEUTRAL_CURVE, geoMatrix, invert, apply, turnedSize, outputSize, drawFramed, drawStrokes,
  heal, curveFn, curveTable, isLinear, autoAdjust,
} from './imaging.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const icon = (id) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.innerHTML = `<use href="#${id}"/>`; return s; };
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const newCanvas = (w = 1, h = 1) => el('canvas', { width: w, height: h });

// La app nativa de iPhone incrusta este editor y se ocupa de la cámara y de guardar.
const native = window.webkit?.messageHandlers?.nikron;
let maxPixels = 16.7e6; // límite de canvas en Safari de iPhone
if (native) {
  // La foto normal de un iPhone Pro tiene 24 MP. Se usa entera si el sistema admite un lienzo así.
  try {
    const c = Object.assign(document.createElement('canvas'), { width: 5712, height: 4284 }), x = c.getContext('2d');
    x.fillRect(5711, 4283, 1, 1);
    if (x.getImageData(5711, 4283, 1, 1).data[3] === 255) maxPixels = 24.6e6;
    c.width = c.height = 0;
  } catch { /* se queda el límite prudente */ }
}
const coarse = matchMedia('(pointer: coarse)').matches;
const PREVIEW = coarse ? 1600 : 2048;

const FRESH = Object.freeze({
  adj: {}, filter: null, k: 100, curve: NEUTRAL_CURVE,
  skin: { ...SKIN_OFF, area: 'face' }, strokes: [], heals: [], geo: NEUTRAL_GEO, ap: 0, fp: [0.5, 0.5],
});

let state = FRESH;
let past = [], future = [], committed = FRESH;
let photo = null;      // { canvas (original), healed, proxy, ratio, w, h, name }
let view = null, thumbs = null;
let mode = null;       // null | add | rem | heal
let showMask = false, before = false, split = -1;
let tab = 'filtros', mixColor = 'O', channel = 'rgb', brushR = 0.03, ratio = null;

// --- Almacenamiento local -------------------------------------------------------
// Las claves conservan el nombre antiguo de la app (Lumi) para no perder lo guardado.
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('lumi-' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('lumi-' + k, JSON.stringify(v)); return true; } catch { return false; } },
};
const db = (() => {
  let open;
  const run = (kind, fn) => {
    open ??= new Promise((ok, no) => {
      const r = indexedDB.open('lumi', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('s');
      r.onsuccess = () => ok(r.result);
      r.onerror = () => no(r.error);
    });
    return open.then((d) => new Promise((ok, no) => {
      const q = fn(d.transaction('s', kind).objectStore('s'));
      q.onsuccess = () => ok(q.result);
      q.onerror = () => no(q.error);
    }));
  };
  // Guardar la sesión es una comodidad: si el navegador no deja, se sigue sin ella.
  return {
    get: async (k) => { try { return await run('readonly', (s) => s.get(k)); } catch { return null; } },
    set: async (k, v) => { try { await run('readwrite', (s) => s.put(v, k)); } catch { /* sin almacenamiento */ } },
  };
})();
let favs = new Set(store.get('favoritos', []));
let mine = store.get('mios', []);

// --- Avisos ------------------------------------------------------------------------
let toastTimer;
function toast(text, ms = 2600) {
  $('toast').textContent = text;
  $('toast').classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('on'), ms);
}

// --- Estado e historial --------------------------------------------------------------
function patch(change, commit = false) {
  const prev = state;
  state = { ...state, ...change };
  react(prev);
  if (commit) save();
}
function save() {
  if (state === committed) return;
  past.push(committed);
  if (past.length > 100) past.shift();
  future = [];
  committed = state;
  persist();
  syncHistory();
}
function travel(from, to) {
  if (!from.length) return;
  to.push(state);
  const prev = state;
  state = committed = from.pop();
  react(prev);
  sync();
  persist();
}
let persistTimer;
function persist() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => db.set('edicion', state), 400);
}
function syncHistory() {
  $('undo').disabled = !past.length;
  $('redo').disabled = !future.length;
}

// --- Render ----------------------------------------------------------------------------
let frameId = 0, histTimer;
const need = { frame: true, brush: true, curve: true, faces: true };
function react(prev) {
  if (prev.heals !== state.heals) { applyHeals(); need.frame = true; refreshThumbs(); }
  if (prev.geo !== state.geo) need.frame = need.brush = true;
  if (prev.strokes !== state.strokes) need.brush = true;
  if (prev.curve !== state.curve) need.curve = true;
  if (prev.filter !== state.filter) markFilter();
  if (skinActive(state.skin)) ensureFaces();
  if (state.ap) ensureDepth();
  if (prev.fp !== state.fp) need.faces = true;
  schedule();
}
function schedule() { frameId ||= requestAnimationFrame(paint); }

const shownGeo = () => (tab === 'recorte' ? { ...state.geo, c: [0, 0, 1, 1] } : state.geo);
const options = () => ({
  adj: state.adj, recipe: filterById.get(state.filter)?.recipe, amount: state.k / 100, skin: state.skin, dof: blurRadius(state.ap),
});

const framed = newCanvas(), brushCanvas = newCanvas();
function paint() {
  frameId = 0;
  if (!photo || !view) return;
  const geo = shownGeo();
  if (need.frame) {
    const size = drawFramed(photo.proxy, framed, photo.w, photo.h, geo, PREVIEW);
    photo.k = size.k;
    $('view').width = size.w;
    $('view').height = size.h;
    view.setSource(framed);
    need.faces = true;
    layout();
  }
  if (need.faces) { view.setFaces(faceGuides(geo)); view.setDepth(depthGuide(geo)); }
  if (need.brush) {
    if (state.strokes.length) drawStrokes(state.strokes, brushCanvas, photo.w, photo.h, geo);
    else { brushCanvas.width = brushCanvas.height = 1; }
    view.setBrush(brushCanvas);
  }
  if (need.curve) view.setCurve(curveTable(state.curve));
  need.frame = need.brush = need.curve = need.faces = false;
  const mask = showMask || mode === 'add' || mode === 'rem';
  view.render({ ...options(), showMask: mask, before, split });
  clearTimeout(histTimer);
  histTimer = setTimeout(drawHistogram, 90);
}

/** Busca caras una vez por foto, la primera vez que hacen falta. */
function ensureFaces() {
  if (!photo || photo.faces) return photo?.faces;
  const p = photo;
  $('faceNote').textContent = 'Buscando caras…';
  p.faces = findFaces(p.canvas).then((list) => { p.found = list; }, (e) => { p.found = []; p.faceError = e; }).then(() => {
    if (p !== photo) return;
    need.faces = true;
    faceNote();
    paint();
    warnSkin();
  });
  return p.faces;
}
function faceNote() {
  const n = photo?.found?.length;
  $('faceNote').textContent = n === undefined ? '' : photo.faceError ? 'El detector de caras no se ha podido cargar. Se usa el color de la piel.'
    : n ? `${n === 1 ? 'Una cara encontrada' : `${n} caras encontradas`}. Ojos, cejas y labios quedan protegidos.`
      : 'No se han encontrado caras. Se usa el color de la piel.';
}
function faceGuides(geo) {
  if (!photo.found?.length) return null;
  const guides = { zone: newCanvas(), tone: newCanvas() };
  drawFaces(photo.found, guides.zone, guides.tone, photo.w, photo.h, geo);
  return guides;
}

/** Separa a la persona del fondo una vez por foto, la primera vez que se abre la apertura. */
function ensureDepth() {
  if (!photo || photo.depth) return photo?.depth;
  const p = photo;
  $('apNote').textContent = 'Separando el fondo…';
  p.depth = findSubject(p.canvas).then((m) => { p.subject = m; }, () => { p.subject = null; }).then(() => {
    if (p !== photo) return;
    p.depthReady = need.faces = true;
    apNote();
    paint();
  });
  return p.depth;
}
function apNote() {
  $('apNote').textContent = !photo?.depthReady ? 'Desenfoca el fondo como un objetivo luminoso.'
    : photo.subject ? 'Persona separada del fondo.' : 'No se ha encontrado a nadie: toca en la foto lo que quieras nítido.';
}
function depthGuide(geo) {
  if (!state.ap || !photo.depthReady) return null;
  const out = newCanvas();
  drawFramed(photo.subject ?? focusMask(photo.w, photo.h, state.fp), out, photo.w, photo.h, geo, 1024);
  return out;
}

function drawHistogram() {
  if (!photo || !$('hist').offsetParent) return;
  const { px } = view.sample({ ...options(), before });
  const bins = [0, 1, 2].map(() => new Float32Array(128));
  for (let i = 0; i < px.length; i += 4) for (let k = 0; k < 3; k++) bins[k][px[i + k] >> 1]++;
  // Se escala al percentil 97 para que un pico no aplaste el resto.
  const top = [...bins[0], ...bins[1], ...bins[2]].sort((a, b) => a - b)[372] || 1;
  const c = $('hist'), ctx = c.getContext('2d');
  const dark = getComputedStyle(document.documentElement).colorScheme === 'dark'
    || (!document.documentElement.dataset.theme && matchMedia('(prefers-color-scheme: dark)').matches);
  ctx.clearRect(0, 0, 256, 72);
  ctx.globalCompositeOperation = dark ? 'lighter' : 'multiply';
  (dark ? ['#b3261e', '#1f8a3a', '#2458c8'] : ['#f0867c', '#7fce8e', '#86a8f2']).forEach((color, k) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, 72);
    bins[k].forEach((v, i) => ctx.lineTo((i / 127) * 256, 72 - Math.min(1, v / top) * 66));
    ctx.lineTo(256, 72);
    ctx.fill();
  });
  ctx.globalCompositeOperation = 'source-over';
}

// --- Carga de fotos ---------------------------------------------------------------------
async function decode(blob) {
  try { return await createImageBitmap(blob, { imageOrientation: 'from-image' }); } catch { /* se prueba con <img> */ }
  const url = URL.createObjectURL(blob);
  try { const img = el('img', { src: url }); await img.decode(); return img; } finally { setTimeout(() => URL.revokeObjectURL(url), 5000); }
}

let loading = 0;
async function load(blob, name, restored, edit) {
  const ticket = ++loading;
  toast('Abriendo la foto…', 20000);
  let img;
  try { img = await decode(blob); } catch {
    if (ticket === loading) toast('No se puede abrir ese archivo. Prueba con JPEG, PNG o WebP (el HEIC solo se abre en Safari).', 6000);
    return false;
  }
  if (ticket !== loading) return false;
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  const k = Math.min(1, Math.sqrt(maxPixels / (iw * ih)), view.maxSize / Math.max(iw, ih));
  const w = Math.round(iw * k), h = Math.round(ih * k);
  const canvas = newCanvas(w, h);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  img.close?.();
  const pk = Math.min(1, PREVIEW / Math.max(w, h));
  photo = { canvas, healed: null, applied: [], proxy: newCanvas(Math.round(w * pk), Math.round(h * pk)), w, h, name };
  state = committed = { ...FRESH, ...restored, ...edit };
  past = []; future = [];
  zoom = { s: 1, x: 0, y: 0 };
  need.frame = need.brush = need.curve = true;
  applyHeals();
  refreshThumbs();
  faceNote();
  if (tab === 'piel' || skinActive(state.skin)) ensureFaces();
  apNote();
  if (state.ap) ensureDepth();
  sync();
  paint();
  toast(k < 1 ? `Foto reducida a ${w} × ${h} para poder editarla aquí` : name);
  if (!restored) { db.set('foto', { blob, name }); db.set('edicion', state); }
  return true;
}

function applyHeals() {
  if (!photo) return;
  const list = state.heals, done = photo.applied;
  const extend = photo.healed && done.every((h, i) => list[i] === h);
  if (!list.length) photo.healed = null;
  else {
    if (!extend) {
      photo.healed = newCanvas(photo.w, photo.h);
      photo.healed.getContext('2d', { willReadFrequently: true }).drawImage(photo.canvas, 0, 0);
    }
    const ctx = photo.healed.getContext('2d', { willReadFrequently: true });
    for (const h of list.slice(extend ? done.length : 0)) heal(ctx, h.x * photo.w, h.y * photo.h, h.r * Math.min(photo.w, photo.h));
  }
  photo.applied = list;
  const p = photo.proxy.getContext('2d');
  p.imageSmoothingQuality = 'high';
  p.drawImage(photo.healed || photo.canvas, 0, 0, photo.proxy.width, photo.proxy.height);
}

// --- Encaje, zoom y gestos ------------------------------------------------------------------
let zoom = { s: 1, x: 0, y: 0 }, fitBox = { w: 1, h: 1 };
function layout() {
  if (!photo) return;
  const box = $('stage').getBoundingClientRect(), m = box.width < 600 ? 10 : 26;
  const { width, height } = $('view');
  const k = Math.min((box.width - m * 2) / width, (box.height - m * 2) / height);
  fitBox = { w: width * k, h: height * k, W: box.width, H: box.height };
  Object.assign($('frame').style, { width: fitBox.w + 'px', height: fitBox.h + 'px' });
  place();
}
function place() {
  const { w, h, W, H } = fitBox;
  zoom.s = clamp(zoom.s, 1, 12);
  // Sin zoom queda centrada; con zoom no se puede perder de vista.
  const lim = (size, room) => Math.max(0, (size * zoom.s - room) / 2 + 20);
  if (zoom.s === 1) zoom.x = zoom.y = 0;
  zoom.x = clamp(zoom.x, -lim(w, W), lim(w, W));
  zoom.y = clamp(zoom.y, -lim(h, H), lim(h, H));
  const x = (W - w * zoom.s) / 2 + zoom.x, y = (H - h * zoom.s) / 2 + zoom.y;
  $('frame').style.transform = `translate(${x}px,${y}px) scale(${zoom.s})`;
  $('fit').hidden = zoom.s === 1;
  if (photo) {
    const o = outputSize(photo.w, photo.h, state.geo);
    $('info').textContent = `${o.w} × ${o.h}` + (zoom.s > 1 ? `, zoom ${zoom.s.toFixed(1)}×` : '');
  }
  placeCrop();
}
function zoomAt(cx, cy, factor) {
  const b = $('stage').getBoundingClientRect(), px = cx - b.left - b.width / 2, py = cy - b.top - b.height / 2;
  const s = clamp(zoom.s * factor, 1, 12), f = s / zoom.s;
  zoom = { s, x: px - (px - zoom.x) * f, y: py - (py - zoom.y) * f };
  place();
}
new ResizeObserver(layout).observe($('stage'));
$('fit').onclick = () => { zoom.s = 1; place(); };

/** Posición del puntero en coordenadas 0..1 de la foto original, y escala pantalla/original. */
function toPhoto(e) {
  const b = $('view').getBoundingClientRect(), c = $('view');
  const m = geoMatrix(photo.w, photo.h, shownGeo(), photo.k);
  const [x, y] = apply(invert(m), ((e.clientX - b.left) / b.width) * c.width, ((e.clientY - b.top) / b.height) * c.height);
  return { x: x / photo.w, y: y / photo.h, scale: (Math.hypot(m[0], m[1]) * b.width) / c.width };
}
const ringSize = (scale) => brushR * Math.min(photo.w, photo.h) * scale * 2;
function moveRing(e) {
  const on = mode && photo && e.pointerType !== 'touch';
  $('ring').hidden = !on;
  if (!on) return;
  const b = $('stage').getBoundingClientRect(), d = ringSize(toPhoto(e).scale);
  Object.assign($('ring').style, { left: e.clientX - b.left + 'px', top: e.clientY - b.top + 'px', width: d + 'px', height: d + 'px' });
}

const fingers = new Map();
let stroke = null, tapAt = 0, moved = 0;
const stage = $('stage');
stage.addEventListener('pointerdown', (e) => {
  if (!photo || e.target.closest('button, #handle, #rect') || e.button > 1) return;
  stage.setPointerCapture(e.pointerId);
  fingers.set(e.pointerId, e);
  moved = 0;
  if (fingers.size > 1) { // al pellizcar se descarta la pincelada empezada
    if (stroke) { patch({ strokes: committed.strokes }); stroke = null; }
    return;
  }
  if (mode === 'add' || mode === 'rem') {
    const { x, y } = toPhoto(e);
    stroke = { add: mode === 'add', r: brushR, p: [[x, y]] };
    patch({ strokes: [...committed.strokes, stroke] });
  }
});
stage.addEventListener('pointermove', (e) => {
  moveRing(e);
  const last = fingers.get(e.pointerId);
  if (!last) return;
  const dx = e.clientX - last.clientX, dy = e.clientY - last.clientY;
  moved += Math.abs(dx) + Math.abs(dy);
  if (fingers.size === 2) {
    const other = [...fingers.values()].find((f) => f.pointerId !== e.pointerId);
    const d = (f) => Math.hypot(f.clientX - other.clientX, f.clientY - other.clientY) || 1;
    zoom.x += dx / 2; zoom.y += dy / 2;
    zoomAt((e.clientX + other.clientX) / 2, (e.clientY + other.clientY) / 2, d(e) / d(last));
  } else if (stroke) {
    const { x, y } = toPhoto(e);
    stroke = { ...stroke, p: [...stroke.p, [x, y]] };
    patch({ strokes: [...committed.strokes, stroke] });
  } else if (zoom.s > 1) { zoom.x += dx; zoom.y += dy; place(); }
  fingers.set(e.pointerId, e);
});
const lift = (e) => {
  if (!fingers.delete(e.pointerId)) return;
  if (stroke) { stroke = null; save(); return; }
  if (e.type === 'pointercancel' || moved > 8 || fingers.size) return;
  if (mode === 'heal') {
    const { x, y } = toPhoto(e);
    if (x >= 0 && y >= 0 && x <= 1 && y <= 1) patch({ heals: [...state.heals, { x, y, r: brushR * 0.6 }] }, true);
  } else if (tab === 'efectos' && state.ap && photo.depthReady && !photo.subject) {
    const { x, y } = toPhoto(e);
    patch({ fp: [clamp(x, 0, 1), clamp(y, 0, 1)] }, true);
  } else if (!mode && tab !== 'recorte') {
    if (e.timeStamp - tapAt < 320) { if (zoom.s > 1) { zoom.s = 1; place(); } else zoomAt(e.clientX, e.clientY, 3); tapAt = 0; } else tapAt = e.timeStamp;
  }
};
stage.addEventListener('pointerup', lift);
stage.addEventListener('pointercancel', lift);
stage.addEventListener('pointerleave', () => { $('ring').hidden = true; });
stage.addEventListener('wheel', (e) => { e.preventDefault(); if (photo) zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0018))); }, { passive: false });

/** Arrastre con captura sobre un elemento. */
function drag(node, start, move, end) {
  node.addEventListener('pointerdown', (e) => {
    const ctx = start(e);
    if (!ctx) return;
    e.preventDefault(); e.stopPropagation();
    node.setPointerCapture(e.pointerId);
    const mv = (ev) => move(ev, ctx);
    const up = () => { node.removeEventListener('pointermove', mv); node.removeEventListener('pointerup', up); node.removeEventListener('pointercancel', up); end?.(ctx); };
    node.addEventListener('pointermove', mv);
    node.addEventListener('pointerup', up);
    node.addEventListener('pointercancel', up);
  });
}

// --- Comparar -------------------------------------------------------------------------------
function setSplit(v) {
  split = v;
  $('split').setAttribute('aria-pressed', v >= 0);
  $('handle').hidden = v < 0;
  $('handle').style.left = v * 100 + '%';
  $('handle').setAttribute('aria-valuenow', Math.round(v * 100));
  schedule();
}
$('split').onclick = () => setSplit(split < 0 ? 0.5 : -1);
drag($('handle'), () => ({}), (e) => { const b = $('view').getBoundingClientRect(); setSplit(clamp((e.clientX - b.left) / b.width, 0, 1)); });
$('handle').onkeydown = (e) => { const d = { ArrowLeft: -0.02, ArrowRight: 0.02 }[e.key]; if (d) { e.preventDefault(); setSplit(clamp(split + d, 0, 1)); } };
const hold = (v) => { if (before !== v) { before = v; schedule(); } };
$('before').onpointerdown = () => hold(true);
for (const t of ['pointerup', 'pointerleave', 'pointercancel', 'blur']) $('before').addEventListener(t, () => hold(false));
$('before').onkeydown = (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); hold(true); } };
$('before').onkeyup = () => hold(false);
$('before').oncontextmenu = (e) => e.preventDefault();

// --- Deslizadores ------------------------------------------------------------------------------
const syncers = [];
let uid = 0;
/** get/set leen y escriben el estado; `reset` es el valor del doble clic en el nombre. */
function slider({ name, min, max, get, set, reset = 0, track, done = save }) {
  const id = `s${uid++}`;
  const range = el('input', { type: 'range', id, min, max, step: 1 });
  const num = el('input', { type: 'number', id: id + 'n', min, max, step: 1 });
  num.setAttribute('aria-label', `${name}, valor`);
  const label = el('label', { htmlFor: id, textContent: name, title: 'Doble clic para restablecer' });
  const show = () => {
    const v = get();
    if (+range.value !== v || range.value === '') range.value = v;
    if (document.activeElement !== num) num.value = v;
    if (track) { range.style.setProperty('--t', track()); return; }
    const pos = (x) => ((x - min) / (max - min)) * 100;
    const zero = clamp(0, min, max), [a, b] = [pos(zero), pos(v)].sort((x, y) => x - y);
    range.style.setProperty('--t', `linear-gradient(90deg,var(--line) ${a}%,var(--ink) ${a}%,var(--ink) ${b}%,var(--line) ${b}%)`);
  };
  range.oninput = () => { set(+range.value); show(); };
  range.onchange = () => done();
  num.oninput = () => { if (num.value !== '' && !Number.isNaN(+num.value)) { set(clamp(Math.round(+num.value), min, max)); show(); } };
  num.onchange = () => { num.value = get(); done(); };
  label.ondblclick = () => { set(reset); show(); done(); };
  syncers.push(show);
  return el('div', { className: 'sl' }, label, num, range);
}
const HUE_TRACK = 'linear-gradient(90deg,#f33,#ff3,#3f3,#3ff,#33f,#f3f,#f33)';
const HUES = new Set(['Sh', 'Hh']);
function setAdj(key, v) {
  const adj = { ...state.adj, [key]: v };
  if (!v) delete adj[key];
  patch({ adj });
}
const adjSlider = (s) => slider({
  ...s, get: () => state.adj[s.key] ?? 0, set: (v) => setAdj(s.key, v), track: HUES.has(s.key) ? () => HUE_TRACK : null,
});
for (const box of document.querySelectorAll('[data-group]')) box.append(...GROUPS[box.dataset.group].map(adjSlider));

$('aperture').append(slider({ name: 'Apertura simulada', min: 0, max: STOPS.length - 1, get: () => state.ap, set: (ap) => { patch({ ap }); need.faces = true; } }));
syncers.push(() => showStop());
const showStop = () => { $('apValue').textContent = state.ap ? stopName(state.ap) : 'Sin desenfoque'; };
$('aperture').addEventListener('input', showStop);

const SWATCH = { R: '#d9382e', O: '#e8872b', Y: '#e6cf33', G: '#3fa34a', A: '#35b3b3', B: '#2f68d6', P: '#7c46cf', M: '#cf3fa6' };
for (const [c, name] of COLORS) {
  const b = el('button', { title: name, onclick: () => { mixColor = c; sync(); } });
  b.style.setProperty('--c', SWATCH[c]);
  b.setAttribute('aria-label', name);
  syncers.push(() => b.setAttribute('aria-pressed', mixColor === c));
  $('swatches').append(b);
}
for (const [k, name] of [['h', 'Tono'], ['s', 'Saturación'], ['l', 'Luminosidad']]) {
  $('mixer').append(slider({ name, min: -100, max: 100, get: () => state.adj[k + mixColor] ?? 0, set: (v) => setAdj(k + mixColor, v) }));
}

// --- Curva -----------------------------------------------------------------------------------------
const CHANNELS = [['rgb', 'Todo', 'var(--ink)'], ['r', 'Rojo', '#e0453a'], ['g', 'Verde', '#2f9e47'], ['b', 'Azul', '#3a78e8']];
for (const [c, name] of CHANNELS) {
  const b = el('button', { textContent: name, onclick: () => { channel = c; drawCurve(); } });
  b.dataset.c = c;
  $('curveTabs').append(b);
}
const svg = (tag, attrs) => { const n = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); return n; };
const setCurve = (pts) => { patch({ curve: { ...state.curve, [channel]: pts } }); drawCurve(); };
function drawCurve(focus) {
  for (const b of $('curveTabs').children) b.setAttribute('aria-pressed', b.dataset.c === channel);
  const color = CHANNELS.find((c) => c[0] === channel)[2];
  const pts = state.curve[channel], f = curveFn(pts), box = $('curve');
  let d = '';
  for (let i = 0; i <= 100; i++) d += `${i ? 'L' : 'M'}${i} ${(100 - f(i / 100) * 100).toFixed(2)}`;
  box.replaceChildren(
    svg('path', { class: 'grid', d: 'M0 0H100V100H0ZM25 0V100M50 0V100M75 0V100M0 25H100M0 50H100M0 75H100M0 100L100 0' }),
    svg('path', { class: 'line', d, stroke: color }),
    ...pts.map(([x, y], i) => svg('circle', { cx: x * 100, cy: 100 - y * 100, r: 3, stroke: color, tabindex: 0, 'data-i': i, role: 'slider', 'aria-label': `Punto ${i + 1}`, 'aria-valuenow': Math.round(y * 100), 'aria-valuetext': `entrada ${Math.round(x * 100)}, salida ${Math.round(y * 100)}` })),
  );
  if (focus != null) box.querySelector(`[data-i="${focus}"]`)?.focus();
}
function movePoint(i, x, y) {
  const p = state.curve[channel].map((q) => [...q]);
  const lo = i ? p[i - 1][0] + 0.02 : 0, hi = i < p.length - 1 ? p[i + 1][0] - 0.02 : 1;
  p[i] = [clamp(x, lo, hi), clamp(y, 0, 1)];
  setCurve(p);
}
function removePoint(i) {
  const p = state.curve[channel];
  if (i > 0 && i < p.length - 1) { setCurve(p.filter((_, j) => j !== i)); save(); }
}
const curveAt = (e) => { const b = $('curve').getBoundingClientRect(); return [((e.clientX - b.left) / b.width) * 1.1 - 0.05, 1.05 - ((e.clientY - b.top) / b.height) * 1.1]; };
let curveTap = { i: -1, t: 0 };
drag($('curve'), (e) => {
  const [x, y] = curveAt(e), p = state.curve[channel];
  let i = p.findIndex((q) => Math.hypot(q[0] - x, q[1] - y) < 0.07);
  if (i >= 0 && curveTap.i === i && e.timeStamp - curveTap.t < 350) { removePoint(i); curveTap.i = -1; return null; }
  if (i < 0) {
    const q = [...p, [clamp(x, 0.01, 0.99), clamp(y, 0, 1)]].sort((a, b) => a[0] - b[0]);
    setCurve(q);
    i = q.findIndex((r) => r[0] === clamp(x, 0.01, 0.99));
  }
  curveTap = { i, t: e.timeStamp };
  return { i };
}, (e, c) => movePoint(c.i, ...curveAt(e)), save);
$('curve').addEventListener('keydown', (e) => {
  const i = +(e.target.dataset?.i ?? -1);
  if (i < 0) return;
  const step = { ArrowLeft: [-0.02, 0], ArrowRight: [0.02, 0], ArrowUp: [0, 0.02], ArrowDown: [0, -0.02] }[e.key];
  if (step) { e.preventDefault(); const [x, y] = state.curve[channel][i]; movePoint(i, x + step[0], y + step[1]); save(); drawCurve(i); }
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removePoint(i); }
});
$('curveReset').onclick = () => { patch({ curve: NEUTRAL_CURVE }, true); drawCurve(); };
syncers.push(() => { drawCurve(); $('curveReset').disabled = Object.values(state.curve).every(isLinear); });

// --- Piel ------------------------------------------------------------------------------------------------
const setSkin = (change, commit) => patch({ skin: { ...state.skin, ...change } }, commit);
for (const [name, values] of [['Sin retoque', SKIN_OFF], ...Object.entries(SKIN_PRESETS)]) {
  const b = el('button', { textContent: name, onclick: () => { setSkin(values, true); sync(); warnSkin(); } });
  syncers.push(() => b.setAttribute('aria-pressed', name === 'Sin retoque' ? !skinActive(state.skin) : Object.entries(values).every(([k, v]) => state.skin[k] === v)));
  $('skinPresets').append(b);
}
function warnSkin() {
  requestAnimationFrame(() => {
    if (photo?.found && skinActive(state.skin) && state.skin.area !== 'none' && !state.strokes.length && view.cache.coverage < 0.004) toast('No se detecta piel en esta foto. Usa «Pintar zona» para indicarla.', 4500);
  });
}
$('skinSliders').append(...SKIN.map((s) => slider({ ...s, reset: SKIN_OFF[s.key], get: () => state.skin[s.key], set: (v) => setSkin({ [s.key]: v }), done: () => { save(); sync(); } })));
for (const [area, name] of [['face', 'Caras'], ['all', 'Toda la piel'], ['none', 'Solo lo pintado']]) {
  const b = el('button', { textContent: name, onclick: () => { setSkin({ area }, true); sync(); } });
  syncers.push(() => b.setAttribute('aria-pressed', state.skin.area === area));
  $('skinArea').append(b);
}
$('skinShow').onchange = (e) => { showMask = e.target.checked; schedule(); };
const NOTES = {
  add: 'Pinta sobre la piel que falte. La zona se ve en rojo.',
  rem: 'Pinta sobre lo que no quieras tocar: pelo, labios, ropa, madera.',
  heal: 'Toca un grano o una marca. Ajusta el círculo para que lo cubra justo.',
};
function setMode(m) {
  mode = mode === m ? null : m;
  // Pintar una zona sin ningún retoque activo no haría nada visible.
  if (mode === 'add' && !skinActive(state.skin)) { setSkin(SKIN_PRESETS.Natural, true); sync(); }
  for (const b of $('brushes').children) b.setAttribute('aria-pressed', b.dataset.mode === mode);
  $('brushNote').textContent = NOTES[mode] ?? '';
  stage.style.cursor = mode ? 'crosshair' : '';
  $('ring').hidden = true;
  schedule();
}
for (const b of $('brushes').children) b.onclick = () => setMode(b.dataset.mode);
$('brushSize').append(slider({ name: 'Tamaño del pincel', min: 1, max: 100, reset: 30, get: () => Math.round(brushR * 1000), set: (v) => { brushR = v / 1000; }, done: () => {} }));
$('skinClear').onclick = () => { patch({ strokes: [], heals: [] }, true); sync(); };
syncers.push(() => { $('skinClear').disabled = !state.strokes.length && !state.heals.length; });

// --- Encuadre -----------------------------------------------------------------------------------------------
const setGeo = (change, commit) => patch({ geo: { ...state.geo, ...change } }, commit);
const RATIOS = [['Libre', null], ['Original', 0], ['1:1', 1], ['4:5', 4 / 5], ['5:4', 5 / 4], ['2:3', 2 / 3], ['3:2', 3 / 2], ['9:16', 9 / 16], ['16:9', 16 / 9]];
const lock = () => { const [W, H] = turnedSize(photo.w, photo.h, state.geo); return ratio === null ? null : (ratio || W / H) * (H / W); };
for (const [name, r] of RATIOS) {
  $('ratios').append(el('button', {
    textContent: name,
    onclick: () => {
      ratio = r;
      const q = lock();
      if (q !== null) { const w = Math.min(1, q), h = w / q; setGeo({ c: [(1 - w) / 2, (1 - h) / 2, w, h] }, true); }
      sync(); placeCrop();
    },
  }));
}
syncers.push(() => [...$('ratios').children].forEach((b, i) => b.setAttribute('aria-pressed', RATIOS[i][1] === ratio)));
$('straighten').append(slider({ name: 'Enderezar', min: -45, max: 45, get: () => state.geo.a, set: (a) => setGeo({ a }) }));
$('turn').onclick = () => { const [x, y, w, h] = state.geo.c; ratio = null; setGeo({ r: (state.geo.r + (state.geo.fx !== state.geo.fy ? 3 : 1)) % 4, c: [1 - y - h, x, h, w] }, true); sync(); };
$('flipH').onclick = () => { const [x, y, w, h] = state.geo.c; setGeo({ fx: !state.geo.fx, c: [1 - x - w, y, w, h] }, true); };
$('flipV').onclick = () => { const [x, y, w, h] = state.geo.c; setGeo({ fy: !state.geo.fy, c: [x, 1 - y - h, w, h] }, true); };
$('cropReset').onclick = () => { ratio = null; patch({ geo: NEUTRAL_GEO }, true); sync(); };
function placeCrop() {
  const on = tab === 'recorte' && !!photo;
  $('crop').hidden = !on;
  if (!on) return;
  const [x, y, w, h] = state.geo.c.map((v) => v * 100 + '%');
  Object.assign($('rect').style, { left: x, top: y, width: w, height: h });
}
function cropTo(c) { setGeo({ c }); placeCrop(); }
drag($('rect'), (e) => ({ h: e.target.dataset.h, x: e.clientX, y: e.clientY, c: state.geo.c }), (e, s) => {
  const b = $('view').getBoundingClientRect();
  const dx = (e.clientX - s.x) / b.width, dy = (e.clientY - s.y) / b.height;
  const [x, y, w, h] = s.c;
  if (!s.h) return cropTo([clamp(x + dx, 0, 1 - w), clamp(y + dy, 0, 1 - h), w, h]);
  const left = s.h.endsWith('w'), top = s.h.startsWith('n');
  const ax = left ? x + w : x, ay = top ? y + h : y; // esquina fija
  let nw = clamp(left ? w - dx : w + dx, 0.05, left ? ax : 1 - ax), nh = clamp(top ? h - dy : h + dy, 0.05, top ? ay : 1 - ay);
  const q = lock();
  if (q !== null) { nw = Math.min(Math.max(nw, nh * q), left ? ax : 1 - ax, (top ? ay : 1 - ay) * q); nh = nw / q; }
  cropTo([left ? ax - nw : ax, top ? ay - nh : ay, nw, nh]);
}, () => { save(); place(); });
$('rect').onkeydown = (e) => {
  const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (!d) return;
  e.preventDefault();
  const [x, y, w, h] = state.geo.c;
  cropTo([clamp(x + d[0] * 0.01, 0, 1 - w), clamp(y + d[1] * 0.01, 0, 1 - h), w, h]);
  save();
};

// --- Hoja de contactos ------------------------------------------------------------------------------------------
let shelf = 'todos';
const CHIPS = [['todos', 'Todos'], ['favoritos', 'Favoritos'], ['mios', 'Míos'], ...COLLECTIONS.map((c) => [c.id, c.name])];
for (const [id, name] of CHIPS) {
  const b = el('button', { textContent: name, onclick: () => { shelf = id; $('search').value = ''; buildSheet(); b.scrollIntoView({ inline: 'center', block: 'nearest' }); } });
  b.dataset.id = id;
  $('chips').append(b);
}
$('amountBox').append(slider({ name: 'Fuerza del filtro', min: 0, max: 100, reset: 100, get: () => state.k, set: (k) => patch({ k }) }));
syncers.push(() => { for (const i of $('amountBox').querySelectorAll('input')) i.disabled = !state.filter; });

const waiting = new Set();
const seen = new IntersectionObserver((list) => {
  for (const { target, isIntersecting } of list) {
    target.visible = isIntersecting;
    if (isIntersecting && target.stamp !== thumbStamp) waiting.add(target); else waiting.delete(target);
  }
  develop();
}, { root: $('sheet'), rootMargin: '200px' });

let thumbStamp = 0, developing = 0;
const THUMB = 176;
function refreshThumbs() {
  if (!photo || !thumbs) return;
  thumbStamp++;
  const c = newCanvas(THUMB, THUMB), p = photo.proxy, s = Math.min(p.width, p.height);
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(p, (p.width - s) / 2, (p.height - s) / 2, s, s, 0, 0, THUMB, THUMB);
  thumbs.setSource(c);
  for (const t of $('sheet').querySelectorAll('canvas')) if (t.visible) waiting.add(t);
  develop();
}
function develop() {
  developing ||= requestAnimationFrame(() => {
    developing = 0;
    if (!photo) return;
    let n = 0;
    for (const t of waiting) {
      if (n++ >= 10) break;
      waiting.delete(t);
      thumbs.setCurve(t.look.curve ? curveTable(t.look.curve) : null);
      thumbs.render({ ...t.look, fast: true });
      t.getContext('2d').drawImage(thumbs.canvas, 0, 0);
      t.stamp = thumbStamp;
    }
    if (waiting.size) develop();
  });
}

function cell(name, look, id, pick, extra) {
  const c = newCanvas(THUMB, THUMB);
  c.look = look;
  const b = el('button', { onclick: pick }, c, el('span', { textContent: name }));
  const loop = svg('svg', { class: 'loop', viewBox: '0 0 100 100', 'aria-hidden': 'true' });
  loop.append(svg('path', { pathLength: 100, d: 'M62 5C34 1 6 16 5 47c-1 32 24 48 49 47 28-1 42-22 41-47C94 20 74 5 46 8' }));
  const box = el('div', { className: 'cell' }, b, loop, extra);
  box.dataset.id = id;
  seen.observe(c);
  return box;
}
function filterCell(f) {
  const star = el('button', { className: 'fav' }, icon('i-star'));
  const show = () => { star.setAttribute('aria-pressed', favs.has(f.id)); star.setAttribute('aria-label', `${f.name}: favorito`); };
  star.onclick = () => { favs.has(f.id) ? favs.delete(f.id) : favs.add(f.id); store.set('favoritos', [...favs]); show(); };
  show();
  return cell(f.name, { recipe: f.recipe }, f.id, () => {
    // Volver a tocar el filtro elegido lo quita.
    patch(state.filter === f.id ? { filter: null } : { filter: f.id, k: state.filter ? state.k : 100 }, true);
    sync();
  }, star);
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function mineCell(m) {
  const del = el('button', { className: 'fav', textContent: '×', title: 'Eliminar' });
  del.setAttribute('aria-label', `Eliminar ${m.name}`);
  del.onclick = () => { mine = mine.filter((x) => x !== m); store.set('mios', mine); buildSheet(); toast(`«${m.name}» eliminado`); };
  const { name, ...look } = m;
  return cell(name, { adj: m.adj, recipe: filterById.get(m.filter)?.recipe, amount: m.k / 100, curve: m.curve }, 'mio:' + name, () => { patch(structuredClone(look), true); sync(); }, del);
}
const plain = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function buildSheet() {
  seen.disconnect();
  waiting.clear();
  const q = plain($('search').value.trim()), sheet = $('sheet'), out = [];
  const strip = (cells) => el('div', { className: 'strip' }, ...cells);
  for (const b of $('chips').children) b.setAttribute('aria-pressed', !q && b.dataset.id === shelf);
  if (q) {
    const hits = FILTERS.filter((f) => plain(`${f.name} ${f.collection}`).includes(q));
    out.push(hits.length ? strip(hits.map(filterCell)) : el('p', { className: 'empty', textContent: 'Ningún filtro con ese nombre. Prueba con «noche», «oro» o «retrato».' }));
  } else if (shelf === 'favoritos') {
    const f = FILTERS.filter((x) => favs.has(x.id));
    out.push(f.length ? strip(f.map(filterCell)) : el('p', { className: 'empty', textContent: 'Toca la estrella de un filtro para tenerlo aquí.' }));
  } else if (shelf === 'mios') {
    const name = el('input', { type: 'text', id: 'mineName', maxLength: 28, placeholder: 'Nombre de tu filtro' });
    name.setAttribute('aria-label', 'Nombre de tu filtro');
    const add = () => {
      const n = name.value.trim();
      if (!n) { name.focus(); return; }
      const look = { name: n, adj: state.adj, filter: state.filter, k: state.k, curve: state.curve, skin: state.skin };
      mine = [look, ...mine.filter((m) => m.name !== n)];
      toast(store.set('mios', mine) ? `«${n}» guardado en Míos` : 'El navegador no deja guardar datos: durará hasta que cierres la página.', 3500);
      buildSheet();
    };
    name.onkeydown = (e) => { if (e.key === 'Enter') add(); };
    out.push(el('p', { className: 'note', textContent: 'Guarda la edición actual (filtro, luz, color, curva y piel) para aplicarla a otras fotos.' }),
      el('div', { className: 'mine' }, name, el('button', { textContent: 'Guardar', onclick: add })));
    if (mine.length) out.push(strip(mine.map(mineCell)));
  } else {
    for (const c of COLLECTIONS) if (shelf === 'todos' || shelf === c.id) {
      out.push(el('h2', { textContent: c.name }), el('p', { className: 'note', textContent: c.note }), strip(c.filters.map(filterCell)));
    }
  }
  sheet.replaceChildren(...out);
  sheet.scrollTop = 0;
  markFilter();
}
function markFilter() {
  for (const c of $('sheet').querySelectorAll('.cell')) {
    const m = c.dataset.id.startsWith('mio:') && mine.find((x) => 'mio:' + x.name === c.dataset.id);
    const on = m ? ['adj', 'filter', 'k', 'curve', 'skin'].every((k) => same(m[k], state[k])) : c.dataset.id === state.filter;
    c.classList.toggle('on', on);
    c.firstChild.setAttribute('aria-pressed', on);
  }
}
$('search').placeholder = innerWidth < 640 ? 'Buscar filtro' : `Buscar entre ${FILTERS.length} filtros`;
$('search').oninput = buildSheet;

// --- Pestañas, teclado y cabecera -------------------------------------------------------------------------------------
const wide = matchMedia('(min-width: 1001px)');
function setTab(t) {
  const was = tab;
  tab = t;
  $('app').dataset.tab = t;
  for (const b of $('tabs').children) b.setAttribute('aria-selected', b.dataset.tab === t);
  if (mode && t !== 'piel') setMode(mode);
  if (t !== 'piel' && showMask) { showMask = $('skinShow').checked = false; }
  if ((was === 'recorte') !== (t === 'recorte')) { need.frame = need.brush = true; zoom.s = 1; if (t === 'recorte') setSplit(-1); }
  if (t === 'piel') ensureFaces();
  placeCrop();
  schedule();
}
for (const b of $('tabs').children) b.onclick = () => setTab(b.dataset.tab);
$('tabs').onkeydown = (e) => {
  const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
  if (!d) return;
  const all = [...$('tabs').children].filter((b) => b.offsetParent);
  const next = all[(all.indexOf(document.activeElement) + d + all.length) % all.length];
  next.focus(); next.click();
};
const fixTab = () => { if (wide.matches && tab === 'filtros') setTab('luz'); };
wide.onchange = fixTab;

function sync() { for (const f of syncers) f(); syncHistory(); markFilter(); placeCrop(); if (photo) place(); }
$('undo').onclick = () => travel(past, future);
$('redo').onclick = () => travel(future, past);
$('reset').onclick = () => { ratio = null; patch({ ...FRESH }, true); sync(); toast('Edición a cero. Deshacer la recupera.'); };
$('auto').onclick = () => {
  if (!photo) return;
  const { px } = view.sample({ before: true });
  const adj = { ...state.adj };
  for (const k of ['ex', 'br', 'ct', 'hi', 'sh', 'wh', 'bl', 'tp', 'tn', 'vb']) delete adj[k];
  patch({ adj: { ...adj, ...autoAdjust(px) } }, true);
  sync();
  toast('Luz y color ajustados. Retócalos en Luz y Color.');
};
$('autoLuz').onclick = () => $('auto').click();

/** Pasa a la cámara nativa los filtros y el tema. Los colores los pide después con `lut`. */
function openNativeCamera() {
  const names = (l) => l.map(({ id, name }) => ({ id, name }));
  const sets = [{ id: 'favoritos', name: 'Favoritos', filters: names(FILTERS.filter((f) => favs.has(f.id))) }, ...COLLECTIONS.map((c) => ({ id: c.id, name: c.name, filters: names(c.filters) }))];
  native.postMessage({ type: 'camera', sets: sets.filter((s) => s.filters.length), filter: state.filter, k: state.k, stops: STOPS, blur: STOPS.map((_, i) => blurRadius(i)), dark: isDark() });
}
const isDark = () => { const t = document.documentElement.dataset.theme; return t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches; };
/** Lo llama la app nativa con la foto recién hecha. */
async function capture(url, name, edit) {
  const r = await fetch(url);
  return r.ok && load(await r.blob(), name, null, edit);
}

let camera;
$('camera').onclick = () => {
  if (!view) return;
  if (mode) setMode(mode);
  if (native) return openNativeCamera();
  camera ??= createCamera({
    thumbs: () => thumbs,
    favs: () => favs,
    onClose: () => refreshThumbs(),
    async onShot(canvas, edit) {
      const blob = await new Promise((ok) => canvas.toBlob(ok, 'image/jpeg', 0.96));
      if (!blob) throw new Error('El dispositivo se ha quedado sin memoria.');
      const d = new Date(), p = (n) => String(n).padStart(2, '0');
      const name = `nikron-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.jpg`;
      if (!(await load(blob, name, null, edit))) throw new Error('No se ha podido abrir la foto.');
      toast('Foto hecha. Pulsa Guardar, o sigue retocándola.', 4500);
    },
  });
  camera.open({ filter: state.filter, k: state.k });
};
$('theme').onclick = () => {
  const r = document.documentElement;
  const dark = r.dataset.theme ? r.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  r.dataset.theme = dark ? 'light' : 'dark';
  try { localStorage.setItem('lumi-tema', r.dataset.theme); } catch { /* solo esta visita */ }
  drawHistogram();
  tellTheme();
};
// La barra de estado del iPhone tiene que seguir el tema elegido aquí.
const tellTheme = () => native?.postMessage({ type: 'theme', value: document.documentElement.dataset.theme ?? '' });
tellTheme();
addEventListener('keydown', (e) => {
  if (!$('cam').hidden) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !/text|search/.test(e.target.type)) {
    e.preventDefault();
    e.shiftKey ? travel(future, past) : travel(past, future);
  }
  if (e.key === 'Escape' && mode) setMode(mode);
});

$('open').onclick = () => $('file').click();
$('file').onchange = (e) => { const f = e.target.files[0]; if (f) load(f, f.name); e.target.value = ''; };
addEventListener('paste', (e) => { const f = [...e.clipboardData.files].find((x) => x.type.startsWith('image/')); if (f) load(f, f.name); });
let over = 0;
addEventListener('dragenter', (e) => { if (e.dataTransfer?.types.includes('Files')) { over++; $('drop').hidden = false; } });
addEventListener('dragleave', () => { over = Math.max(0, over - 1); $('drop').hidden = !over; });
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => { e.preventDefault(); over = 0; $('drop').hidden = true; const f = e.dataTransfer.files[0]; if (f) load(f, f.name); });

const SAMPLES = [['cafe.jpg', 'Café'], ['gata.jpg', 'Gata'], ['despegue.jpg', 'Despegue']];
async function loadSample([file, name]) {
  try {
    const r = await fetch('samples/' + file);
    if (!r.ok) throw new Error(r.status);
    return await load(await r.blob(), name);
  } catch { toast('No se ha podido cargar el ejemplo. Abre una foto tuya.', 5000); return false; }
}
for (const s of SAMPLES) $('samples').append(el('button', { onclick: () => { $('samples').hidePopover?.(); loadSample(s); } }, el('img', { src: 'samples/' + s[0], alt: '' }), s[1]));

// --- Guardar ----------------------------------------------------------------------------------------------------------
let quality = 92;
const EDGES = [[Infinity, 'Tamaño completo'], [3000, '3000 px (impresión)'], [2048, '2048 px (web)'], [1080, '1080 px (redes)']];
$('qualityBox').append(slider({ name: 'Calidad', min: 40, max: 100, reset: 92, get: () => quality, set: (v) => { quality = v; }, done: () => {} }));
$('format').onchange = () => { $('qualityBox').hidden = $('format').value === 'image/png'; };
$('export').onclick = () => {
  if (!photo) return;
  if (tab === 'recorte') setTab(wide.matches ? 'luz' : 'filtros');
  const o = outputSize(photo.w, photo.h, state.geo), big = Math.max(o.w, o.h);
  $('edge').replaceChildren(...EDGES.filter(([e]) => e === Infinity || e < big).map(([e, n]) => el('option', { value: e, textContent: e === Infinity ? `${n} (${o.w} × ${o.h})` : n })));
  $('saveErr').textContent = '';
  ready = null;
  $('saveDlg').showModal();
};
// Cambiar una opción invalida el archivo que estuviera esperando.
$('saveDlg').addEventListener('input', () => { ready = null; });
let ready = null; // archivo hecho a la espera de otro toque: iOS exige que compartir siga a un gesto
async function deliver(blob, filename) {
  if (native) {
    const data = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.split(',')[1]); r.onerror = () => no(r.error); r.readAsDataURL(blob); });
    toast(await native.postMessage({ type: 'save', name: filename, mime: blob.type, data }), 3500);
    return;
  }
  if (window.claude?.use) { // publicada como artefacto: la descarga la hace la plataforma
    const d = await window.claude.use('downloads');
    if (!d) throw new Error('Esta vista no permite descargas.');
    await d.save({ filename, data: blob });
    return;
  }
  // En el móvil, la hoja de compartir permite guardar directamente en Fotos.
  const file = new File([blob], filename, { type: blob.type });
  if (coarse && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (e) {
      if (e.name === 'NotAllowedError') { ready = { blob, filename }; throw new Error('listo'); }
      throw e;
    }
  }
  const url = URL.createObjectURL(blob);
  const a = el('a', { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
// Sin tildes ni signos: algunos sistemas estropean el nombre de la descarga.
const baseName = () => plain(photo.name.replace(/\.[^.]+$/, '')).replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '') || 'foto';

/** Revela a tamaño final en un contexto aparte y devuelve el archivo. */
export async function exportPhoto(type, edge, q) {
  if (skinActive(state.skin)) await ensureFaces();
  if (state.ap) await ensureDepth();
  const canvas = newCanvas();
  const r = new Renderer(canvas);
  try {
    const src = newCanvas();
    const size = drawFramed(photo.healed || photo.canvas, src, photo.w, photo.h, state.geo, Math.min(edge, r.maxSize));
    canvas.width = size.w; canvas.height = size.h;
    r.setSource(src);
    r.setFaces(faceGuides(state.geo));
    r.setDepth(depthGuide(state.geo));
    src.width = src.height = 1; // libera memoria antes de codificar
    if (state.strokes.length) { const b = newCanvas(); drawStrokes(state.strokes, b, photo.w, photo.h, state.geo); r.setBrush(b); }
    r.setCurve(curveTable(state.curve));
    r.render(options());
    if (r.gl.isContextLost()) throw new Error('sin memoria');
    const blob = await new Promise((ok) => canvas.toBlob(ok, type, q));
    if (!blob) throw new Error('sin memoria');
    return blob;
  } finally { r.dispose(); }
}
async function busy(button, fn) {
  $('saveErr').textContent = '';
  button.disabled = true;
  try {
    if (ready) { const r = ready; ready = null; await deliver(r.blob, r.filename); } else await fn();
    $('saveDlg').close(); toast('Archivo listo'); } catch (e) {
    if (e?.name === 'AbortError') return; // se ha cerrado la hoja de compartir
    $('saveErr').textContent = e?.message === 'listo' ? 'La foto está lista. Pulsa otra vez para guardarla en Fotos o compartirla.' : e?.message === 'sin memoria' ? 'El dispositivo no tiene memoria para ese tamaño. Elige uno menor.' : `No se ha guardado. ${e?.message ?? ''}`;
  } finally { button.disabled = false; }
}
$('saveGo').onclick = () => busy($('saveGo'), async () => {
  const blob = await exportPhoto($('format').value, +$('edge').value, quality / 100);
  // Safari no codifica WebP y devuelve PNG: la extensión sigue al tipo real.
  const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[blob.type] ?? 'png';
  await deliver(blob, `${baseName()}-nikron.${ext}`);
});

/** LUT .cube de 33³ con el color de la edición (sin efectos que dependen de la posición). */
export function buildCube() {
  const N = 33, o = options(), px = cubePixels(N, { adj: o.adj, recipe: o.recipe, amount: o.amount, curve: state.curve });
  const lines = [`TITLE "Nikron"`, `LUT_3D_SIZE ${N}`];
  for (let i = 0; i < px.length; i += 4) lines.push([px[i], px[i + 1], px[i + 2]].map((v) => (v / 255).toFixed(5)).join(' '));
  return lines.join('\n') + '\n';
}
/** Color de un filtro para el visor nativo: 25³ colores RGBA en base64, con el rojo más rápido. */
function lut(id) {
  const recipe = filterById.get(id)?.recipe;
  if (!recipe) return null;
  let s = '';
  for (const v of cubePixels(25, { recipe, amount: 1 })) s += String.fromCharCode(v);
  return btoa(s);
}

const cubes = new Map(); // un contexto por tamaño: iOS admite pocos
function cubePixels(N, { adj, recipe, amount, curve }) {
  if (!cubes.has(N)) cubes.set(N, new Renderer(newCanvas(N * N, N)));
  const R = cubes.get(N);
  const src = newCanvas(N * N, N), ctx = src.getContext('2d'), img = ctx.createImageData(N * N, N);
  for (let b = 0; b < N; b++) for (let g = 0; g < N; g++) for (let r = 0; r < N; r++) {
    img.data.set([r, g, b].map((v) => Math.round((v / (N - 1)) * 255)).concat(255), (g * N * N + b * N + r) * 4);
  }
  ctx.putImageData(img, 0, 0);
  const color = (o) => Object.fromEntries(Object.entries(o ?? {}).filter(([k]) => !/^(cl|tx|dh|sp|nr|vg|gr|gz|gl|hl|ca|L.)$/.test(k)));
  R.setSource(src);
  R.setCurve(curve ? curveTable(curve) : null);
  const { px } = R.sample({ adj: color(adj), recipe: recipe && color(recipe), amount, fast: true }, N * N);
  const out = new Uint8Array(N ** 3 * 4);
  let at = 0;
  for (let b = 0; b < N; b++) for (let g = 0; g < N; g++) for (let r = 0; r < N; r++) {
    const i = ((N - 1 - g) * N * N + b * N + r) * 4; // readPixels empieza por abajo
    out.set(px.subarray(i, i + 4), at);
    at += 4;
  }
  return out;
}
$('saveCube').onclick = () => busy($('saveCube'), () => deliver(new Blob([buildCube()], { type: 'text/plain' }), `${filterById.get(state.filter)?.id ?? 'nikron'}.cube`));

// --- Arranque ------------------------------------------------------------------------------------------------------------
async function boot() {
  try {
    view = new Renderer($('view'));
    thumbs = new Renderer(newCanvas(THUMB, THUMB));
  } catch (e) { toast(e.message, 1e6); return; }
  $('view').addEventListener('webglcontextlost', (e) => e.preventDefault());
  $('view').addEventListener('webglcontextrestored', () => { view = new Renderer($('view')); need.frame = need.brush = need.curve = true; schedule(); });
  thumbs.canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());
  thumbs.canvas.addEventListener('webglcontextrestored', () => { thumbs = new Renderer(thumbs.canvas); refreshThumbs(); });
  setTab('filtros');
  fixTab();
  buildSheet();
  sync();
  const [saved, edit] = await Promise.all([db.get('foto'), db.get('edicion')]);
  if (!(saved?.blob && await load(saved.blob, saved.name, edit ?? {}))) await loadSample(SAMPLES[0]);
  document.documentElement.dataset.ready = '1';
}
if ('serviceWorker' in navigator && self === top && !window.claude) navigator.serviceWorker.register('sw.js').catch(() => {});
boot();

// Puerta para las pruebas de extremo a extremo.
window.nikron = { load, patch, sync, exportPhoto, buildCube, lut, capture, get camera() { return camera?.debug; }, get state() { return state; }, get view() { return view; }, get thumbs() { return thumbs; }, FILTERS };
