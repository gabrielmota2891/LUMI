// Separa a la persona del fondo para simular la apertura del objetivo.
// Usa MediaPipe Selfie Segmentation (Apache-2.0) desde vendor/, en el dispositivo.

export const STOPS = [0, 16, 11, 8, 5.6, 4, 2.8, 2, 1.4, 1.2]; // 0 = sin desenfoque
export const stopName = (i) => (STOPS[i] ? `f/${STOPS[i]}` : 'No');
/** Radio del desenfoque como fracción del lado corto. Como en una lente, crece al abrir. */
export const blurRadius = (i) => (STOPS[i] ? 0.045 / STOPS[i] : 0);

const make = (width, height) => Object.assign(document.createElement('canvas'), { width, height });

let engine, busy = Promise.resolve();
function loadEngine() {
  const base = new URL('../vendor/seg/', import.meta.url).href;
  return new Promise((ok, no) => {
    const s = document.createElement('script');
    s.src = base + 'selfie_segmentation.js';
    s.onload = ok;
    s.onerror = () => no(new Error('No se ha podido cargar el separador de fondo.'));
    document.head.append(s);
  }).then(async () => {
    const seg = new window.SelfieSegmentation({ locateFile: (f) => base + f.replace(/\.(tflite|binarypb)$/, '.$1.bin') });
    seg.setOptions({ modelSelection: 0, selfieMode: false });
    let last;
    seg.onResults((r) => { last = r.segmentationMask; });
    await seg.initialize();
    return async (image) => { last = null; await seg.send({ image }); return last; };
  });
}
export const preload = () => { engine ??= loadEngine().catch((e) => { engine = undefined; throw e; }); return engine; };

/**
 * Canvas con el fondo en blanco y la persona en negro, o null si no hay nadie.
 * Las llamadas se encadenan: el modelo no admite dos a la vez.
 */
export function findSubject(source) {
  const run = async () => {
    const segment = await preload();
    const k = Math.min(1, 512 / Math.max(source.width, source.height));
    const small = make(Math.max(1, Math.round(source.width * k)), Math.max(1, Math.round(source.height * k)));
    small.getContext('2d').drawImage(source, 0, 0, small.width, small.height);
    const mask = await segment(small);
    if (!mask) return null;
    const out = make(small.width, small.height), x = out.getContext('2d', { willReadFrequently: true });
    x.fillStyle = '#fff';
    x.fillRect(0, 0, out.width, out.height);
    x.globalCompositeOperation = 'destination-out';
    x.drawImage(mask, 0, 0, out.width, out.height);
    x.globalCompositeOperation = 'destination-over';
    x.fillStyle = '#000';
    x.fillRect(0, 0, out.width, out.height);
    const d = x.getImageData(0, 0, out.width, out.height).data;
    let person = 0, n = 0;
    for (let i = 0; i < d.length; i += 64) { person += 255 - d[i]; n += 255; }
    return person / n > 0.02 ? out : null;
  };
  const job = busy.then(run, run);
  busy = job.catch(() => {});
  return job;
}

/** Sin persona: nítido alrededor del punto enfocado y cada vez más borroso al alejarse. */
export function focusMask(w, h, [fx, fy]) {
  const k = 256 / Math.max(w, h), out = make(Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)));
  const x = out.getContext('2d'), m = Math.min(out.width, out.height);
  const g = x.createRadialGradient(fx * out.width, fy * out.height, m * 0.16, fx * out.width, fy * out.height, m * 0.72);
  g.addColorStop(0, '#000');
  g.addColorStop(1, '#fff');
  x.fillStyle = g;
  x.fillRect(0, 0, out.width, out.height);
  return out;
}
