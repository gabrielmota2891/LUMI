// Cámara en vivo: visor revelado con filtros, zoom y modos automático y manual.
// Cada control actúa sobre la cámara si el navegador lo permite; si no, se simula
// y la interfaz lo dice.
import { Renderer } from './renderer.js';
import { COLLECTIONS, FILTERS, filterById } from './filters.js';
import { STOPS, stopName, blurRadius, findSubject, focusMask, preload } from './depth.js';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const near = (list, v) => list.reduce((a, b) => (Math.abs(Math.log(b / v)) < Math.abs(Math.log(a / v)) ? b : a));
const thirds = (from, to, list) => list.filter((v) => v >= from * 0.98 && v <= to * 1.02);

export const ISOS = [50, 64, 80, 100, 125, 160, 200, 250, 320, 400, 500, 640, 800, 1000, 1250, 1600, 2000, 2500, 3200, 4000, 5000, 6400];
export const SPEEDS = [8000, 6400, 5000, 4000, 3200, 2500, 2000, 1600, 1250, 1000, 800, 640, 500, 400, 320, 250, 200, 160, 125, 100, 80, 60, 50, 40, 30, 25, 20, 15, 13, 10, 8, 6, 5, 4, 3, 2.5, 2]
  .map((d) => 1 / d).concat([0.6, 0.8, 1, 1.3, 1.6, 2]);
export const speedName = (t) => (t >= 0.55 ? `${+t.toFixed(1)} s` : `1/${1 / t < 3 ? +(1 / t).toFixed(1) : Math.round(1 / t)}`);

/** Parte del vídeo que se ve: proporción y zoom digital, centrada. `ratio` = lado largo / corto. */
export function cropFor(vw, vh, ratio, digital = 1) {
  const r = vw >= vh ? ratio : 1 / ratio;
  let w = vw, h = vw / r;
  if (h > vh) { h = vh; w = vh * r; }
  w /= digital; h /= digital;
  return { x: (vw - w) / 2, y: (vh - h) / 2, w, h };
}

/** Cámara trasera que reúne varias lentes, si el sistema la ofrece (iPhone). */
export function pickSystem(devices) {
  const all = devices.filter((d) => d.kind === 'videoinput' && !/front|frontal|delantera/i.test(d.label));
  return (all.find((d) => /triple/i.test(d.label)) ?? all.find((d) => /dual|doble/i.test(d.label)))?.deviceId ?? null;
}

/** Reparte el zoom pedido entre la lente y el recorte digital. */
export function splitZoom(z, hw) {
  const lens = hw ? clamp(z, hw.min, hw.max) : 1;
  return { lens, digital: Math.max(1, z / lens) };
}

/**
 * Ajustes de revelado que imitan lo que la cámara no deja controlar.
 * Referencia neutra: ISO 200, 1/60 s, 5200 K.
 */
export function simulate(m, hw) {
  const adj = {};
  let ev = hw.ev ? 0 : m.ev;
  if (m.iso && !hw.iso) {
    ev += Math.log2(m.iso / 200);
    if (m.iso > 400) { adj.gr = Math.round(clamp(Math.log2(m.iso / 400) * 11, 0, 60)); adj.gz = 15; }
  }
  if (m.speed && !hw.speed) ev += Math.log2(m.speed * 60);
  if (ev) adj.ex = Math.round(clamp((ev / 3) * 100, -100, 100));
  if (m.wb && !hw.wb) adj.tp = Math.round(clamp(Math.log2(m.wb / 5200) * 62, -100, 100));
  for (const k of Object.keys(adj)) if (!adj[k]) delete adj[k];
  return adj;
}

const ERRORS = {
  NotAllowedError: 'No hay permiso para usar la cámara. Actívalo en los ajustes del navegador para esta página. Dentro de la app de Claude la cámara no está disponible: abre Nikron en Safari o Chrome.',
  NotFoundError: 'No se encuentra ninguna cámara en este dispositivo.',
  NotReadableError: 'Otra aplicación está usando la cámara. Ciérrala y vuelve a intentarlo.',
};

/**
 * @param {object} o  thumbs (Renderer de miniaturas), favs(), onShot(canvas, edición), onClose()
 */
export function createCamera({ thumbs, favs, onShot, onClose }) {
  const $ = (id) => document.getElementById(id);
  const root = $('cam'), video = $('camVideo'), canvas = $('camView'), frame = document.createElement('canvas');
  const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
  let edge = matchMedia('(pointer: coarse)').matches && devicePixelRatio < 3 ? 960 : 1280; // lado largo del visor; baja si el equipo no llega
  const AUTO = { iso: null, speed: null, wb: null, focus: null, ev: 0 };

  let gpu, stream, track, caps = {}, running = false, session = 0, loop = 0;
  let facing = 'environment', deviceId = null, wholeSystem = null, lenses = 1, mirrored = false;
  let mode = 'auto', manual = { ...AUTO }, ap = 0, param = 'ev';
  let zoom = 1, lensOk = true, applied = 1, torch = false, timer = 0, grid = false, ratio = 4 / 3;
  let filter = null, k = 100, focus = [0.5, 0.5], shooting = false;
  let depth = null, segmenting = false, adj = {};

  // --- Qué permite la cámara -------------------------------------------------
  const range = (c) => (c && c.max > c.min ? c : null);
  const hw = () => {
    // Hay cámaras que dejan tocar la velocidad y no el ISO, o al revés.
    const free = caps.exposureMode?.includes('manual') && !hw.off.has('exposure');
    const iso = !!(free && range(caps.iso)), speed = !!(free && range(caps.exposureTime)), m = active();
    return {
      iso, speed,
      byHand: (iso && m.iso !== null) || (speed && m.speed !== null),
      ev: !!range(caps.exposureCompensation) && !((iso && m.iso !== null) || (speed && m.speed !== null)) && !hw.off.has('ev'),
      wb: !!(range(caps.colorTemperature) && caps.whiteBalanceMode?.includes('manual')) && !hw.off.has('wb'),
      focus: !!(range(caps.focusDistance) && caps.focusMode?.includes('manual')) && !hw.off.has('focus'),
      zoom: lensOk ? range(caps.zoom) : null,
    };
  };
  hw.off = new Set(); // controles que la cámara anuncia pero rechaza
  const active = () => (mode === 'auto' ? { ...AUTO, ev: manual.ev } : manual);

  // applyConstraints es lento: solo se envía lo último pedido, y de uno en uno.
  let pending = null, sending = false;
  async function send(name, set) {
    pending = { ...pending, [name]: set };
    if (sending) return;
    sending = true;
    while (pending && track) {
      const jobs = Object.entries(pending), t = track;
      pending = null;
      // Todo en una llamada: cada una sustituye a las anteriores.
      for (const [key, value] of jobs) wanted[key] = value;
      try { await t.applyConstraints({ advanced: [Object.assign({}, ...Object.values(wanted))] }); } catch {
        if (t !== track) break;
        for (const [key] of jobs) { delete wanted[key]; if (key === 'zoom') lensOk = false; else if (key !== 'torch') hw.off.add(key); }
        refresh();
      }
      const now = t.getSettings?.() ?? {};
      applied = lensOk && now.zoom ? now.zoom : 1;
    }
    sending = false;
  }
  let wanted = {};
  const snap = (v, c) => { const s = c.step || 0; return clamp(s ? c.min + Math.round((v - c.min) / s) * s : v, c.min, c.max); };

  function pushControls() {
    if (!track) return;
    const h = hw(), m = active(), now = track.getSettings?.() ?? {};
    if (h.iso || h.speed) {
      send('exposure', h.byHand ? {
        exposureMode: 'manual',
        ...(h.iso && { iso: snap(m.iso ?? now.iso ?? 200, caps.iso) }),
        ...(h.speed && { exposureTime: snap(m.speed ? m.speed * 10000 : now.exposureTime ?? 166, caps.exposureTime) }), // en 100 µs
      } : { exposureMode: 'continuous' });
    }
    if (h.ev) send('ev', { exposureCompensation: snap(m.ev, caps.exposureCompensation) });
    if (h.wb) send('wb', m.wb ? { whiteBalanceMode: 'manual', colorTemperature: snap(m.wb, caps.colorTemperature) } : { whiteBalanceMode: 'continuous' });
    if (h.focus) send('focus', m.focus !== null ? { focusMode: 'manual', focusDistance: snap(focusMetres(m.focus), caps.focusDistance) } : { focusMode: 'continuous' });
  }
  // El enfoque se reparte de forma logarítmica: la mitad del recorrido es para lo cercano.
  const focusMetres = (v) => { const lo = Math.max(caps.focusDistance?.min || 0.05, 0.05), hi = caps.focusDistance?.max || 10; return lo * (hi / lo) ** (v / 100); };
  function simulated() { adj = simulate(active(), hw()); }

  // --- Encender y apagar ----------------------------------------------------------
  async function start() {
    const id = ++session;
    stop();
    say('Encendiendo la cámara…');
    if (!navigator.mediaDevices?.getUserMedia) return fail(new Error('Este navegador solo permite la cámara en páginas seguras (https).'));
    const size = { width: { ideal: 4096 }, height: { ideal: 3072 } };
    const ask = (which) => navigator.mediaDevices.getUserMedia({ audio: false, video: { ...size, zoom: true, ...(which ? { deviceId: { exact: which } } : { facingMode: { ideal: facing } }) } });
    let s;
    try {
      const back = facing === 'environment' && !deviceId;
      try { s = await ask(deviceId ?? (back ? wholeSystem : null)); } catch (e) { if (!back || !wholeSystem) throw e; wholeSystem = null; s = await ask(); }
      if (back && !wholeSystem) {
        // El iPhone entrega solo el gran angular. Su cámara «triple» usa todas las lentes
        // y cambia de una a otra con el zoom. Los nombres solo se ven con el permiso ya dado.
        const best = pickSystem(await navigator.mediaDevices.enumerateDevices().catch(() => []));
        if (best && id === session && best !== s.getVideoTracks()[0].getSettings?.().deviceId) {
          s.getTracks().forEach((t) => t.stop());
          try { s = await ask(best); wholeSystem = best; } catch { s = await ask(); }
        }
      }
    } catch (e) { return id === session && fail(e); }
    if (id !== session || root.hidden) { s.getTracks().forEach((t) => t.stop()); return; }
    stream = s;
    [track] = s.getVideoTracks();
    caps = track.getCapabilities?.() ?? {};
    hw.off.clear();
    lensOk = true; applied = track.getSettings?.().zoom ?? 1; torch = false; wanted = {}; pending = null; depth = null;
    lenses = /triple/i.test(track.label) ? 3 : 1;
    const face = track.getSettings?.().facingMode;
    mirrored = (face || facing) === 'user' || (!face && !matchMedia('(pointer: coarse)').matches);
    track.onended = () => { if (id === session) fail(new Error('La cámara se ha desconectado.')); };
    video.srcObject = s;
    try { await video.play(); } catch (e) { return id === session && fail(e); }
    if (id !== session) return;
    say('');
    $('camFail').hidden = true;
    running = true;
    setZoom(clamp(zoom, zoomRange()[0], zoomRange()[1]));
    pushControls();
    listCameras();
    refresh();
    tick();
  }
  function stop() {
    running = false;
    cancelAnimationFrame(loop);
    stream?.getTracks().forEach((t) => { t.onended = null; t.stop(); });
    stream = track = null;
    video.srcObject = null;
  }
  function fail(e) {
    stop();
    say('');
    $('camFail').hidden = false;
    $('camWhy').textContent = ERRORS[e?.name] ?? `La cámara no ha arrancado. ${e?.message ?? ''}`;
    refresh();
  }
  const say = (t) => { $('camSay').textContent = t; };

  async function listCameras() {
    const all = (await navigator.mediaDevices.enumerateDevices().catch(() => [])).filter((d) => d.kind === 'videoinput');
    $('camLens').hidden = all.length < 3;
    $('camFlip').disabled = all.length < 2;
    $('camLens').replaceChildren(...all.map((d, i) => el('option', { value: d.deviceId, textContent: d.label || `Cámara ${i + 1}` })));
    $('camLens').value = track?.getSettings?.().deviceId ?? '';
  }

  // --- Visor -------------------------------------------------------------------------
  const digital = () => Math.max(1, zoom / (hw().zoom ? applied : 1));
  function grab(out, edge, mirror) {
    const c = cropFor(video.videoWidth, video.videoHeight, ratio, digital());
    const s = Math.min(1, edge / Math.max(c.w, c.h));
    const w = Math.max(1, Math.round(c.w * s)), h = Math.max(1, Math.round(c.h * s));
    if (out.width !== w || out.height !== h) { out.width = w; out.height = h; }
    const x = out.getContext('2d');
    x.setTransform(mirror ? -1 : 1, 0, 0, 1, mirror ? w : 0, 0);
    x.drawImage(video, c.x, c.y, c.w, c.h, 0, 0, w, h);
    x.setTransform(1, 0, 0, 1, 0, 0);
    return out;
  }

  let lastTime = -1, turn = 0, restUntil = 0, tickAt = 0, late = 16, skip = false;
  function tick() {
    if (!running) return;
    loop = requestAnimationFrame(tick);
    // Se mide el retraso de la pantalla y no el de la cámara, que con poca luz ya va lenta.
    const now = performance.now(), gap = now - tickAt;
    tickAt = now;
    if (gap < 1000) late = late * 0.9 + gap * 0.1;
    if (late > 70 && edge > 480) { edge = Math.max(480, Math.round(edge * 0.7)); late = 16; }
    if (video.readyState < 2 || !video.videoWidth || video.currentTime === lastTime || shooting) return;
    if (late > 50 && (skip = !skip)) return; // en equipos lentos, un respiro entre fotogramas para los botones
    lastTime = video.currentTime;
    draw();
  }
  function draw() {
    grab(frame, edge, mirrored);
    if (canvas.width !== frame.width || canvas.height !== frame.height) { canvas.width = frame.width; canvas.height = frame.height; fit(); }
    gpu.setSource(frame);
    if (ap && !segmenting && performance.now() > restUntil) {
      const began = performance.now();
      segmenting = true;
      findSubject(frame).then((m) => { depth = m ?? 'focus'; }, () => { depth = 'focus'; }).finally(() => {
        segmenting = false;
        restUntil = performance.now() + Math.min(3000, (performance.now() - began) * 2);
      });
    }
    gpu.setDepth(ap && depth ? (depth === 'focus' ? focusMask(frame.width, frame.height, focus) : depth) : null);
    gpu.render({ adj, recipe: filterById.get(filter)?.recipe, amount: k / 100, dof: blurRadius(ap) });
    // Miniaturas vivas: una por fotograma, por turnos.
    const list = [...$('camStrip').children].filter((c) => c.near);
    if (!list.length) return;
    if (turn >= list.length) turn = 0;
    if (turn === 0) {
      const t = document.createElement('canvas'), s = Math.min(frame.width, frame.height);
      t.width = t.height = thumbs().canvas.width;
      t.getContext('2d').drawImage(frame, (frame.width - s) / 2, (frame.height - s) / 2, s, s, 0, 0, t.width, t.height);
      thumbs().setSource(t);
      thumbs().setCurve(null);
    }
    const c = list[turn++];
    thumbs().render({ recipe: filterById.get(c.dataset.id)?.recipe, fast: true });
    c.firstChild.getContext('2d').drawImage(thumbs().canvas, 0, 0, 96, 96);
  }
  function fit() {
    const b = $('camStage').getBoundingClientRect(), s = Math.min(b.width / canvas.width, b.height / canvas.height);
    if (canvas.width > 1) Object.assign($('camBox').style, { width: canvas.width * s + 'px', height: canvas.height * s + 'px' });
  }
  new ResizeObserver(fit).observe($('camStage'));

  // --- Zoom -----------------------------------------------------------------------------
  function zoomRange() { const z = hw().zoom; return z ? [z.min, Math.min(z.max * 3, Math.max(z.max, 30))] : [1, 8]; }
  const zoomName = (z) => `${z < 10 ? +z.toFixed(1) : Math.round(z)}×`.replace('.', ',');
  function setZoom(z) {
    const [lo, hi] = zoomRange();
    zoom = clamp(z, lo, hi);
    const h = hw().zoom;
    if (h) send('zoom', { zoom: snap(splitZoom(zoom, h).lens, h) });
    const r = $('camZoom');
    r.value = (Math.log(zoom / lo) / Math.log(hi / lo)) * 100;
    r.style.setProperty('--t', `linear-gradient(90deg,var(--ink) ${r.value}%,var(--line) ${r.value}%)`);
    r.setAttribute('aria-valuetext', zoomName(zoom));
    $('camZoomVal').textContent = zoomName(zoom) + (h && zoom > h.max * 1.02 ? ' digital' : '');
    for (const b of $('camZooms').children) b.setAttribute('aria-pressed', Math.abs(b.z - zoom) < 0.05);
  }
  $('camZoom').oninput = (e) => { const [lo, hi] = zoomRange(); setZoom(lo * (hi / lo) ** (e.target.value / 100)); };
  function zoomButtons() {
    const [lo, hi] = zoomRange();
    $('camZooms').replaceChildren(...[...(lo < 0.95 ? [lo] : []), 1, 2, ...(lenses === 3 ? [4, 8] : [5])].filter((z) => z <= hi).map((z) => Object.assign(el('button', { textContent: zoomName(z), onclick: () => setZoom(z) }), { z })));
  }

  // --- Mandos -------------------------------------------------------------------------------
  const isoList = () => (hw().iso ? thirds(caps.iso.min, caps.iso.max, ISOS) : ISOS.filter((v) => v <= 3200));
  const speedList = () => (hw().speed ? thirds(caps.exposureTime.min / 10000, caps.exposureTime.max / 10000, SPEEDS) : thirds(1 / 2000, 2, SPEEDS));
  const PARAMS = {
    ev: { name: 'Exposición', real: () => hw().ev, min: -30, max: 30, get: () => Math.round(manual.ev * 10), set: (v) => { manual.ev = v / 10; }, text: () => `${manual.ev > 0 ? '+' : ''}${manual.ev.toFixed(1).replace('.', ',')}`, sim: 'Se aclara u oscurece al revelar.' },
    iso: { name: 'ISO', real: () => hw().iso, list: isoList, key: 'iso', def: 200, text: (v) => `${v}`, sim: 'Imita la luz y el grano de cada ISO.' },
    speed: { name: 'Velocidad', real: () => hw().speed, list: speedList, key: 'speed', def: 1 / 60, text: speedName, sim: 'Imita la luz. Desde 1/8 suma fotogramas y el movimiento sale movido, pero no puede congelarlo.' },
    ap: { name: 'Apertura', real: () => false, min: 0, max: STOPS.length - 1, get: () => ap, set: (v) => { ap = v; if (v) preload().catch(() => say2('No se ha podido cargar el separador de fondo. Se desenfoca alrededor del punto que toques.')); }, text: () => stopName(ap), sim: 'Desenfoca el fondo como un objetivo luminoso. La lente del móvil es fija. Si no hay personas, toca lo que quieras nítido.' },
    focus: { name: 'Enfoque', real: () => hw().focus, off: () => !hw().focus, min: 0, max: 100, key: 'focus', def: 50, text: (v) => { const m = focusMetres(v); return m < 1 ? `${Math.round(m * 100)} cm` : `${m.toFixed(1).replace('.', ',')} m`; }, sim: 'Esta cámara no deja enfocar a mano desde el navegador. Enfoca sola.' },
    wb: { name: 'Blancos', real: () => hw().wb, min: 25, max: 90, key: 'wb', def: 5200, scale: 100, text: (v) => `${v} K`, sim: 'Se enfría o calienta al revelar.' },
  };
  const say2 = (t) => { $('camNote').textContent = t; };
  const shown = () => (mode === 'auto' ? ['ev', 'ap'] : ['iso', 'speed', 'ap', 'focus', 'wb', 'ev']);
  const valueOf = (p) => (p.key ? (manual[p.key] === null ? 'Auto' : p.text(manual[p.key])) : p.text());

  for (const [id, p] of Object.entries(PARAMS)) {
    const b = el('button', { onclick: () => { param = id; refresh(); } }, el('small', { textContent: p.name }), el('b'));
    b.dataset.p = id;
    $('camParams').append(b);
  }
  function refresh() {
    simulated();
    const list = shown();
    if (!list.includes(param)) [param] = list;
    for (const b of $('camModes').children) b.setAttribute('aria-pressed', b.dataset.mode === mode);
    for (const b of $('camParams').children) {
      const p = PARAMS[b.dataset.p];
      b.hidden = !list.includes(b.dataset.p);
      b.style.order = list.indexOf(b.dataset.p);
      b.setAttribute('aria-pressed', b.dataset.p === param);
      b.lastChild.textContent = p.off?.() ? 'Auto' : valueOf(p);
    }
    const p = PARAMS[param], r = $('camDial'), off = !!p.off?.() || !running;
    if (p.list) { const l = p.list(); r.min = 0; r.max = l.length - 1; r.value = l.indexOf(near(l, manual[p.key] ?? p.def)); } else {
      r.min = p.min; r.max = p.max; r.value = p.key ? (manual[p.key] ?? p.def) / (p.scale ?? 1) : p.get();
    }
    r.disabled = off;
    r.setAttribute('aria-label', p.name);
    r.setAttribute('aria-valuetext', valueOf(p));
    const pos = ((r.value - r.min) / (r.max - r.min)) * 100, zero = r.min < 0 ? 50 : 0, [a, b] = [zero, pos].sort((x, y) => x - y);
    r.style.setProperty('--t', `linear-gradient(90deg,var(--line) ${a}%,var(--ink) ${a}%,var(--ink) ${b}%,var(--line) ${b}%)`);
    $('camAutoOne').hidden = !p.key;
    $('camAutoOne').disabled = off;
    $('camAutoOne').setAttribute('aria-pressed', !!p.key && manual[p.key] === null);
    $('camReal').textContent = p.real() ? 'Control real' : p.off?.() ? 'No disponible' : 'Simulado';
    $('camReal').dataset.real = p.real();
    say2(p.real() ? 'Lo ajusta la propia cámara.' : p.sim);
    $('camTorch').hidden = !caps.torch;
    $('camTorch').setAttribute('aria-pressed', torch);
    $('camGrid').setAttribute('aria-pressed', grid);
    $('camLines').hidden = !grid;
    $('camTimer').lastChild.textContent = timer ? `${timer} s` : 'No';
    $('camRatio').textContent = { [4 / 3]: '4:3', 1: '1:1', [16 / 9]: '16:9' }[ratio];
    $('camShoot').disabled = !running || shooting;
    zoomButtons();
    setZoom(zoom);
  }
  $('camDial').oninput = (e) => {
    const p = PARAMS[param], v = +e.target.value;
    if (p.list) manual[p.key] = p.list()[v]; else if (p.key) manual[p.key] = v * (p.scale ?? 1); else p.set(v);
    pushControls();
    refresh();
  };
  $('camAutoOne').onclick = () => {
    const p = PARAMS[param];
    if (manual[p.key] !== null) manual[p.key] = null;
    else {
      // Al pasar a manual se parte de lo que la cámara está usando ahora.
      const now = track?.getSettings?.() ?? {};
      const real = p.real() && { iso: now.iso, speed: now.exposureTime / 10000, wb: now.colorTemperature }[p.key];
      manual[p.key] = p.list ? near(p.list(), real || p.def) : real || p.def;
    }
    pushControls();
    refresh();
  };
  for (const b of $('camModes').children) b.onclick = () => { mode = b.dataset.mode; param = mode === 'auto' ? 'ev' : 'iso'; pushControls(); refresh(); };

  $('camTorch').onclick = () => { torch = !torch; send('torch', { torch }); refresh(); };
  $('camGrid').onclick = () => { grid = !grid; refresh(); };
  $('camTimer').onclick = () => { timer = { 0: 3, 3: 10, 10: 0 }[timer]; refresh(); };
  $('camRatio').onclick = () => { ratio = ratio === 1 ? 16 / 9 : ratio > 1.5 ? 4 / 3 : 1; depth = null; refresh(); };
  $('camFlip').onclick = () => { facing = facing === 'user' ? 'environment' : 'user'; deviceId = null; zoom = 1; start(); };
  $('camLens').onchange = (e) => { deviceId = e.target.value; zoom = 1; start(); };
  $('camRetry').onclick = start;
  $('camClose').onclick = () => close();

  // --- Filtros en el visor ----------------------------------------------------------------------
  const watch = new IntersectionObserver((l) => l.forEach((e) => { e.target.near = e.isIntersecting; }), { root: $('camStrip'), rootMargin: '0px 120px' });
  $('camSet').append(el('option', { value: 'favoritos', textContent: 'Favoritos' }), ...COLLECTIONS.map((c) => el('option', { value: c.id, textContent: c.name })));
  $('camSet').value = COLLECTIONS[0].id;
  function buildStrip() {
    const set = $('camSet').value;
    const list = set === 'favoritos' ? FILTERS.filter((f) => favs().has(f.id)) : COLLECTIONS.find((c) => c.id === set).filters;
    watch.disconnect();
    turn = 0;
    $('camStrip').replaceChildren(...[{ id: '', name: 'Sin filtro' }, ...list].map((f) => {
      const b = el('button', { onclick: () => { filter = f.id || null; mark(); } }, el('canvas', { width: 96, height: 96 }), el('span', { textContent: f.name }));
      b.dataset.id = f.id;
      watch.observe(b);
      return b;
    }));
    $('camStrip').scrollLeft = 0;
    mark();
  }
  function mark() {
    for (const b of $('camStrip').children) b.setAttribute('aria-pressed', b.dataset.id === (filter ?? ''));
    $('camForce').disabled = !filter;
    $('camForce').value = k;
    $('camForce').style.setProperty('--t', `linear-gradient(90deg,var(--ink) ${k}%,var(--line) ${k}%)`);
  }
  $('camSet').onchange = buildStrip;
  $('camForce').oninput = (e) => { k = +e.target.value; mark(); };

  // --- Gestos sobre el visor -------------------------------------------------------------------------
  const fingers = new Map();
  let pinch = null, moved = 0;
  const stage = $('camBox');
  stage.addEventListener('pointerdown', (e) => { stage.setPointerCapture(e.pointerId); if (!fingers.size) moved = 0; fingers.set(e.pointerId, e); pinch = null; });
  stage.addEventListener('pointermove', (e) => {
    const last = fingers.get(e.pointerId);
    if (!last) return;
    moved += Math.hypot(e.clientX - last.clientX, e.clientY - last.clientY);
    fingers.set(e.pointerId, e);
    if (fingers.size !== 2) return;
    const [a, b] = [...fingers.values()], d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    pinch ??= { d, z: zoom };
    moved = 99;
    setZoom(pinch.z * (d / pinch.d));
  });
  const lift = (e) => { if (fingers.delete(e.pointerId) && !fingers.size && moved < 10 && e.type === 'pointerup' && running) tapFocus(e); };
  stage.addEventListener('pointerup', lift);
  stage.addEventListener('pointercancel', lift);
  stage.addEventListener('wheel', (e) => { e.preventDefault(); setZoom(zoom * Math.exp(-e.deltaY * 0.0015)); }, { passive: false });
  function tapFocus(e) {
    const b = stage.getBoundingClientRect();
    focus = [clamp((e.clientX - b.left) / b.width, 0, 1), clamp((e.clientY - b.top) / b.height, 0, 1)];
    const mark = $('camTap');
    mark.hidden = true;
    void mark.offsetWidth; // reinicia la animación
    Object.assign(mark.style, { left: focus[0] * 100 + '%', top: focus[1] * 100 + '%' });
    mark.hidden = false;
    clearTimeout(tapFocus.t);
    tapFocus.t = setTimeout(() => { mark.hidden = true; }, 1200);
    if (navigator.mediaDevices.getSupportedConstraints?.().pointsOfInterest && caps.focusMode?.includes('single-shot') && active().focus === null) {
      const c = cropFor(video.videoWidth, video.videoHeight, ratio, digital());
      const x = (c.x + (mirrored ? 1 - focus[0] : focus[0]) * c.w) / video.videoWidth, y = (c.y + focus[1] * c.h) / video.videoHeight;
      send('focus', { focusMode: 'single-shot', pointsOfInterest: [{ x, y }] });
    }
  }

  // --- Disparo --------------------------------------------------------------------------------------------
  const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const nextFrame = () => new Promise((ok) => { const t = setTimeout(ok, 200); video.requestVideoFrameCallback ? video.requestVideoFrameCallback(() => { clearTimeout(t); ok(); }) : requestAnimationFrame(() => { clearTimeout(t); ok(); }); });

  /** Exposición larga simulada: media de los fotogramas que caben en ese tiempo. */
  async function longExposure(seconds, id) {
    const one = grab(document.createElement('canvas'), 2048, false);
    const w = one.width, h = one.height, sum = new Float32Array(w * h * 3), x = one.getContext('2d', { willReadFrequently: true });
    const end = performance.now() + seconds * 1000;
    let n = 0;
    do {
      grab(one, 2048, false);
      const d = x.getImageData(0, 0, w, h).data;
      for (let i = 0, j = 0; i < d.length; i += 4, j += 3) { sum[j] += d[i]; sum[j + 1] += d[i + 1]; sum[j + 2] += d[i + 2]; }
      n++;
      await nextFrame();
    } while (performance.now() < end && id === session && running);
    const img = x.createImageData(w, h);
    for (let i = 0, j = 0; i < img.data.length; i += 4, j += 3) { for (let c = 0; c < 3; c++) img.data[i + c] = sum[j + c] / n; img.data[i + 3] = 255; }
    x.putImageData(img, 0, 0);
    return one;
  }

  async function shoot() {
    if (!running || shooting) return;
    const id = session;
    const alive = () => id === session && running && !root.hidden;
    $('camShoot').disabled = true;
    try {
      for (let s = timer; s > 0; s--) { $('camCount').textContent = s; await wait(1000); if (!alive()) return; }
      $('camCount').textContent = '';
      shooting = true;
      const m = active(), slow = !hw().speed && m.speed >= 1 / 8.5;
      if (slow) say('No muevas el dispositivo…');
      const shot = slow ? await longExposure(m.speed, id) : grab(document.createElement('canvas'), Infinity, false);
      if (!alive()) return;
      $('camBlink').classList.remove('go');
      void $('camBlink').offsetWidth;
      $('camBlink').classList.add('go');
      const edit = { adj: { ...adj }, filter, k, ap, fp: [mirrored ? 1 - focus[0] : focus[0], focus[1]] };
      await onShot(shot, edit);
      close(true);
    } catch (e) { say(`No se ha podido hacer la foto. ${e?.message ?? ''}`); } finally {
      shooting = false;
      $('camCount').textContent = '';
      if (running) { $('camShoot').disabled = false; if (!$('camSay').textContent.startsWith('No se ha')) say(''); }
    }
  }
  $('camShoot').onclick = shoot;

  // --- Abrir y cerrar ----------------------------------------------------------------------------------------
  function close(shot = false) {
    if (root.hidden) return;
    session++;
    stop();
    root.hidden = true;
    $('app').inert = document.querySelector('header').inert = false;
    $('camera').focus();
    onClose(shot);
  }
  document.addEventListener('visibilitychange', () => {
    if (root.hidden) return;
    if (document.hidden) { session++; stop(); } else start();
  });
  root.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });

  return {
    open(current) {
      gpu ??= new Renderer(canvas);
      filter = current.filter;
      k = current.k;
      const own = filterById.get(filter);
      if (own) $('camSet').value = COLLECTIONS.find((c) => c.filters.includes(own)).id;
      root.hidden = false;
      $('app').inert = document.querySelector('header').inert = true;
      buildStrip();
      refresh();
      $('camShoot').focus();
      return start();
    },
    get debug() { return { caps, hw: hw(), zoom, applied, digital: digital(), manual, mode, settings: track?.getSettings?.(), depth: depth === 'focus' ? 'focus' : !!depth, adj }; },
  };
}
