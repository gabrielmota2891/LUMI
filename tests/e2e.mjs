// Prueba la app real en Chromium. Uso: npm run test:e2e  (necesita Playwright)
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = fileURLToPath(new URL('..', import.meta.url));
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.png': 'image/png' };
const server = createServer(async (q, r) => {
  try {
    const p = normalize(decodeURIComponent(new URL(q.url, 'http://x').pathname));
    const data = await readFile(join(root, p === '/' ? 'index.html' : p));
    r.writeHead(200, { 'content-type': MIME[extname(p === '/' ? '.html' : p)] ?? (p === '/' ? 'text/html' : 'application/octet-stream') }).end(data);
  } catch { r.writeHead(404).end(); }
}).listen(0);
await new Promise((ok) => server.once('listening', ok));
const url = `http://localhost:${server.address().port}/`;
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
  '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });

async function open(viewport = { width: 1440, height: 900 }) {
  const ctx = await browser.newContext({ viewport, acceptDownloads: true, serviceWorkers: 'block' });
  await ctx.route(/fonts\.g/, (r) => r.abort());
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  await page.goto(url);
  await page.waitForSelector('html[data-ready]', { timeout: 60000 });
  return page;
}
const setRange = (page, name, v) => page.getByRole('slider', { name, exact: true }).evaluate((n, x) => {
  n.value = x; n.dispatchEvent(new Event('input', { bubbles: true })); n.dispatchEvent(new Event('change', { bubbles: true }));
}, v);
const mean = (page) => page.evaluate(() => {
  const s = nikron.state, f = nikron.FILTERS.find((x) => x.id === s.filter);
  const { px } = nikron.view.sample({ adj: s.adj, recipe: f?.recipe, amount: s.k / 100, skin: s.skin });
  const m = [0, 0, 0]; for (let i = 0; i < px.length; i++) if (i % 4 < 3) m[i % 4] += px[i] / (px.length / 4); return m;
});

const tests = {
  async 'los 240 filtros cambian la foto y ninguno es copia de otro'() {
    const page = await open();
    const r = await page.evaluate(() => {
      // Carta de color: rueda de tonos, rampa de grises y pieles, para que cada receta se note.
      const c = Object.assign(document.createElement('canvas'), { width: 64, height: 64 }), x = c.getContext('2d');
      for (let i = 0; i < 64; i++) for (let j = 0; j < 64; j++) {
        x.fillStyle = j < 40 ? `hsl(${i * 5.6} ${30 + (j % 4) * 20}% ${15 + j * 1.8}%)` : j < 52 ? `rgb(${i * 4},${i * 4},${i * 4})` : `hsl(${12 + (j % 6) * 3} 45% ${15 + i * 1.2}%)`;
        x.fillRect(i, j, 1, 1);
      }
      const t = nikron.thumbs; t.setSource(c); t.setCurve(null);
      const shots = [{ name: 'ORIGINAL' }, ...nikron.FILTERS].map((f) => [f.name, t.sample({ recipe: f.recipe }, 64).px]);
      const pairs = [];
      for (let i = 0; i < shots.length; i++) for (let j = 0; j < i; j++) {
        const a = shots[i][1], b = shots[j][1]; let d = 0;
        for (let k = 0; k < a.length; k += 4) d += Math.abs(a[k] - b[k]) + Math.abs(a[k + 1] - b[k + 1]) + Math.abs(a[k + 2] - b[k + 2]);
        pairs.push([d / (a.length / 4) / 3, shots[i][0], shots[j][0]]);
      }
      return pairs.sort((a, b) => a[0] - b[0]).slice(0, 8);
    });
    console.log('   parejas más parecidas:', r.map(([d, a, b]) => `${a}/${b} ${d.toFixed(1)}`).join(' · '));
    assert.ok(r[0][0] > 1.8, `demasiado parecidos: ${r[0]}`);
    return page;
  },

  async 'cada ajuste modifica la imagen y vuelve a cero'() {
    const page = await open();
    const dead = await page.evaluate(async () => {
      const { GROUPS } = await import('./js/params.js');
      const px = (adj) => nikron.view.sample({ adj }, 300).px, base = px({}), out = [];
      const diff = (a, b) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length;
      for (const s of Object.values(GROUPS).flat()) {
        const adj = { [s.key]: s.max > 100 ? 200 : 80 };
        if (s.key === 'Sh') adj.Ss = 50; if (s.key === 'Hh' || s.key === 'ba') { adj.Hs = 50; adj.Hh ??= 200; } if (s.key === 'gz') adj.gr = 60;
        if (diff(px(adj), base) < 0.05) out.push(s.name);
      }
      if (diff(px({}), base) !== 0) out.push('NEUTRO');
      return out;
    });
    assert.deepEqual(dead, []);
    return page;
  },

  async 'brillo, deshacer, rehacer y original'() {
    const page = await open();
    const m0 = await mean(page);
    await setRange(page, 'Brillo', 60);
    const m1 = await mean(page);
    assert.ok(m1[1] > m0[1] + 10);
    await page.click('#undo');
    assert.deepEqual(await mean(page), m0);
    assert.equal(await page.getByRole('slider', { name: 'Brillo', exact: true }).inputValue(), '0');
    await page.click('#redo');
    assert.deepEqual(await mean(page), m1);
    await page.click('#reset');
    assert.deepEqual(await mean(page), m0);
    return page;
  },

  async 'filtro, fuerza, búsqueda, favoritos y filtro propio'() {
    const page = await open();
    const m0 = await mean(page);
    await page.fill('#search', 'cianotipo');
    await page.click('.cell > button:first-child');
    const m1 = await mean(page);
    assert.ok(m1[2] > m1[0] + 15, 'azul');
    await setRange(page, 'Fuerza del filtro', 0);
    (await mean(page)).forEach((v, k) => assert.ok(Math.abs(v - m0[k]) < 0.6));
    await page.click('.fav');
    await page.fill('#search', '');
    await page.click('#chips [data-id=favoritos]');
    assert.equal(await page.locator('.cell').count(), 1);
    await page.click('#chips [data-id=mios]');
    await page.fill('#mineName', '<b>Mi azul</b>');
    await page.click('.mine button');
    assert.equal(await page.locator('.cell span').textContent(), '<b>Mi azul</b>');
    await page.click('#reset');
    await page.click('.cell > button:first-child');
    assert.equal(await page.evaluate(() => nikron.state.filter), 'cianotipo');
    return page;
  },

  async 'girar, recortar y guardar al tamaño correcto'() {
    const page = await open();
    await page.click('#tabs [data-tab=recorte]');
    await page.click('#turn');
    await page.click('#ratios >> text=1:1');
    assert.match(await page.textContent('#info'), /^800 × 800/);
    await page.click('#export');
    const [d] = await Promise.all([page.waitForEvent('download'), page.click('#saveGo')]);
    assert.equal(d.suggestedFilename(), 'cafe-nikron.jpg');
    const b64 = (await readFile(await d.path())).toString('base64');
    const size = await page.evaluate(async (s) => { const i = new Image(); i.src = 'data:image/jpeg;base64,' + s; await i.decode(); return [i.width, i.height]; }, b64);
    assert.deepEqual(size, [800, 800]);
    return page;
  },

  async 'lo guardado coincide con la vista previa'() {
    const page = await open();
    await page.evaluate(() => { nikron.patch({ filter: 'ocaso-final', adj: { ct: 20, cl: 30, sh: 40, hO: 20 } }, true); });
    const d = await page.evaluate(async () => {
      await new Promise((r) => setTimeout(r, 300));
      const img = await createImageBitmap(await nikron.exportPhoto('image/png', Infinity, 1));
      const px = (src) => { const c = Object.assign(document.createElement('canvas'), { width: 100, height: 67 }), x = c.getContext('2d'); x.drawImage(src, 0, 0, 100, 67); return x.getImageData(0, 0, 100, 67).data; };
      const a = px(img), b = px(document.getElementById('view'));
      return a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length;
    });
    assert.ok(d < 1, `diferencia ${d}`);
    return page;
  },

  async 'la LUT .cube reproduce el color del filtro'() {
    const page = await open();
    const r = await page.evaluate(() => {
      const id = nikron.buildCube().trim().split('\n').slice(2).map((l) => l.split(' ').map(Number));
      nikron.patch({ filter: 'cianotipo' });
      const lut = nikron.buildCube().trim().split('\n').slice(2).map((l) => l.split(' ').map(Number));
      return { n: id.length, red: id[32], green: id[32 * 33], blue: id[32 * 33 * 33], mid: lut[8 * 33 * 33 + 8 * 33 + 8] };
    });
    assert.equal(r.n, 33 ** 3);
    const near = (a, b) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 0.01, `${a}`));
    near(r.red, [1, 0, 0]); near(r.green, [0, 1, 0]); near(r.blue, [0, 0, 1]);
    assert.ok(r.mid[2] > r.mid[0] + 0.1);
    return page;
  },

  async 'piel: suaviza lo pintado, no toca el resto y el corrector quita marcas'() {
    const page = await open();
    const r = await page.evaluate(async () => {
      const c = Object.assign(document.createElement('canvas'), { width: 800, height: 600 }), x = c.getContext('2d');
      x.fillStyle = '#c99a80'; x.fillRect(0, 0, 800, 600);
      const im = x.getImageData(0, 0, 800, 600); let s = 1;
      for (let i = 0; i < im.data.length; i += 4) { s = (s * 16807) % 2147483647; const n = ((s % 25) - 12); for (let k = 0; k < 3; k++) im.data[i + k] += n; }
      x.putImageData(im, 0, 0);
      x.fillStyle = '#a86450'; for (const [a, b] of [[200, 200], [240, 300], [150, 380], [600, 300]]) { x.beginPath(); x.arc(a, b, 5, 0, 7); x.fill(); }
      await nikron.load(await new Promise((ok) => c.toBlob(ok)), 'piel.png');
      const at = async () => { const b = await createImageBitmap(await nikron.exportPhoto('image/png', Infinity, 1)); const k = Object.assign(document.createElement('canvas'), { width: 800, height: 600 }).getContext('2d'); k.drawImage(b, 0, 0); return (X, Y) => { const d = k.getImageData(X - 2, Y - 2, 5, 5).data; let g = 0; for (let i = 1; i < 100; i += 4) g += d[i] / 25; return g; }; };
      const a = await at();
      const skin = { sm: 90, bm: 80, po: 60, ev: 0, rd: 0, sn: 0, lu: 0, area: 'none' };
      nikron.patch({ skin, strokes: [{ add: true, r: 0.45, p: [[0.25, 0.1], [0.25, 0.9]] }] }, true);
      const b = await at();
      nikron.patch({ heals: [{ x: 0.75, y: 0.5, r: 0.018 }] }, true);
      const h = await at();
      return { spot: [a(200, 200), b(200, 200)], skin: a(300, 100), far: [a(600, 300), b(600, 300)], healed: h(600, 300) };
    });
    assert.ok(r.skin - r.spot[1] < (r.skin - r.spot[0]) * 0.4, `la mancha se atenúa: ${JSON.stringify(r)}`);
    assert.ok(Math.abs(r.far[0] - r.far[1]) < 1, 'fuera de la zona no cambia');
    assert.ok(Math.abs(r.healed - r.skin) < 8, `corrector: ${JSON.stringify(r)}`);
    return page;
  },

  async 'el detector de caras se carga y funciona sin conexión externa'() {
    const page = await open();
    await page.click('#tabs [data-tab=piel]');
    await page.waitForFunction(() => /No se han encontrado caras/.test(document.getElementById('faceNote').textContent), null, { timeout: 60000 });
    return page;
  },

  async 'recuerda la foto y la edición al recargar'() {
    const page = await open();
    await page.click('text=Terciopelo');
    await page.waitForTimeout(900);
    await page.reload();
    await page.waitForSelector('html[data-ready]', { timeout: 60000 });
    assert.equal(await page.evaluate(() => nikron.state.filter), 'terciopelo');
    return page;
  },

  async 'un archivo que no es imagen avisa y no rompe nada'() {
    const page = await open();
    await page.setInputFiles('#file', { name: 'nota.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('hola') });
    await page.waitForFunction(() => /No se puede abrir/.test(document.getElementById('toast').textContent));
    assert.ok((await mean(page))[0] > 1);
    return page;
  },

  async 'cámara: dispara con filtro, zoom y apertura, y se apaga'() {
    const page = await open();
    await page.evaluate(() => { const g = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); navigator.mediaDevices.getUserMedia = async (c) => (window.testStream = await g(c)); });
    await page.click('#camera');
    await page.waitForFunction(() => document.getElementById('camView').width > 10, null, { timeout: 20000 });
    await page.click('#camZooms >> text=2×');
    await page.click('#camStrip >> text=Marfil');
    await page.click('#camParams [data-p=ap]');
    await page.locator('#camDial').fill('7');
    await page.waitForFunction(() => nikron.camera.depth, null, { timeout: 40000 });
    // Las pruebas en paralelo comparten la cámara falsa, así que su resolución puede variar.
    const [vw, vh] = await page.evaluate(() => { const v = document.getElementById('camVideo'); return [v.videoWidth, v.videoHeight]; });
    await page.click('#camShoot');
    await page.waitForFunction(() => document.getElementById('cam').hidden, null, { timeout: 30000 });
    const s = await page.evaluate(() => ({ f: nikron.state.filter, ap: nikron.state.ap, live: testStream.getTracks().map((t) => t.readyState) }));
    assert.deepEqual(s, { f: 'marfil', ap: 7, live: ['ended'] });
    const h = Math.min(vh, vw * 0.75) / 2; // 4:3 y 2×
    assert.ok((await page.textContent('#info')).startsWith(`${Math.round(h * 4 / 3)} × ${Math.round(h)}`), await page.textContent('#info'));
    return page;
  },

  async 'cámara: los controles reales llegan a la cámara y automático los suelta'() {
    const page = await open();
    await page.evaluate(() => {
      window.sent = [];
      navigator.mediaDevices.getUserMedia = async () => {
        const c = Object.assign(document.createElement('canvas'), { width: 640, height: 480 }), x = c.getContext('2d');
        setInterval(() => { x.fillStyle = `hsl(${Date.now() / 20 % 360} 50% 50%)`; x.fillRect(0, 0, 640, 480); }, 40);
        const s = c.captureStream(25), [t] = s.getVideoTracks(), now = { zoom: 1, iso: 125, exposureTime: 200 };
        t.getCapabilities = () => ({ iso: { min: 50, max: 3200, step: 1 }, exposureTime: { min: 1, max: 3000, step: 1 }, exposureMode: ['continuous', 'manual'], zoom: { min: 1, max: 4, step: 0.1 }, exposureCompensation: { min: -2, max: 2, step: 0.1 } });
        t.getSettings = () => ({ ...now });
        t.applyConstraints = async (k) => { const a = k.advanced[0]; sent.push(a); Object.assign(now, a); };
        return s;
      };
    });
    await page.click('#camera');
    await page.click('#camModes [data-mode=manual]');
    await page.waitForFunction(() => document.getElementById('camReal').textContent === 'Control real');
    await page.locator('#camDial').fill('9'); // ISO 400
    await page.click('#camParams [data-p=speed]');
    await page.locator('#camDial').fill('0');
    await page.click('#camZooms >> text=2×');
    await page.waitForTimeout(400);
    let last = await page.evaluate(() => sent.at(-1));
    assert.equal(last.exposureMode, 'manual');
    assert.equal(last.iso, 400);
    assert.equal(last.exposureTime, 1);
    assert.equal(last.zoom, 2);
    assert.deepEqual(await page.evaluate(() => [nikron.camera.adj, nikron.camera.digital]), [{}, 1], 'no se simula lo que es real');
    await page.click('#camModes [data-mode=auto]');
    await page.waitForTimeout(300);
    last = await page.evaluate(() => sent.at(-1));
    assert.equal(last.exposureMode, 'continuous');
    assert.equal(last.iso, undefined);
    await page.click('#camClose');
    return page;
  },

  async 'cámara: exposición larga simulada y permiso denegado'() {
    const page = await open();
    await page.evaluate(() => {
      const g = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); window.deny = false;
      navigator.mediaDevices.getUserMedia = async (c) => {
        if (deny) throw new DOMException('no', 'NotAllowedError');
        const s = await g({ video: { width: 640, height: 480 } }), t = s.getVideoTracks()[0], caps = t.getCapabilities();
        t.getCapabilities = () => ({ ...caps, exposureTime: undefined });
        return s;
      };
    });
    await page.click('#camera');
    await page.click('#camModes [data-mode=manual]');
    await page.waitForFunction(() => document.getElementById('camView').width > 10);
    await page.click('#camParams [data-p=speed]');
    await page.locator('#camDial').evaluate((n) => { n.value = n.max; n.dispatchEvent(new Event('input')); });
    assert.equal(await page.textContent('#camParams [data-p=speed] b'), '2 s');
    assert.equal(await page.textContent('#camReal'), 'Simulado');
    const t = Date.now();
    await page.click('#camShoot');
    await page.waitForFunction(() => document.getElementById('cam').hidden, null, { timeout: 30000 });
    assert.ok(Date.now() - t > 1900);
    assert.equal(await page.evaluate(() => nikron.state.adj.ex), 100);
    await page.evaluate(() => { deny = true; });
    await page.click('#camera');
    await page.waitForFunction(() => /No hay permiso/.test(document.getElementById('camWhy').textContent));
    assert.ok(await page.locator('#camShoot').isDisabled());
    await page.click('#camClose');
    assert.ok(await page.locator('#cam').isHidden());
    return page;
  },

  async 'cámara en móvil pequeño: el visor cabe y nada se desborda'() {
    const page = await open({ width: 360, height: 640 });
    await page.click('#camera');
    await page.click('#camModes [data-mode=manual]');
    await page.waitForFunction(() => document.getElementById('camView').width > 10);
    const r = await page.evaluate(() => [document.documentElement.scrollWidth, document.getElementById('cam').scrollHeight, document.getElementById('camBox').getBoundingClientRect().height, document.getElementById('camShoot').getBoundingClientRect().bottom]);
    assert.ok(r[0] <= 360 && r[1] <= 640 && r[2] > 150 && r[3] <= 640, `${r}`);
    return page;
  },

  async 'iPhone: usa las tres lentes y guarda con la hoja de compartir'() {
    const ctx = await browser.newContext({ viewport: { width: 440, height: 800 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
    await ctx.route(/fonts\.g/, (r) => r.abort());
    const page = await ctx.newPage();
    page.errors = [];
    page.on('pageerror', (e) => page.errors.push(e.message));
    await page.addInitScript(() => {
      window.asked = []; window.shared = []; window.refuse = true;
      const cams = { ancha: 'Cámara trasera', triple: 'Cámara triple trasera', frontal: 'Cámara delantera' };
      navigator.mediaDevices.enumerateDevices = async () => Object.entries(cams).map(([deviceId, label]) => ({ kind: 'videoinput', deviceId, label }));
      navigator.mediaDevices.getUserMedia = async ({ video }) => {
        const id = video.deviceId?.exact ?? 'ancha'; asked.push(id);
        const c = Object.assign(document.createElement('canvas'), { width: 480, height: 640 }), x = c.getContext('2d');
        setInterval(() => { x.fillStyle = `hsl(${Date.now() / 20 % 360} 50% 50%)`; x.fillRect(0, 0, 480, 640); }, 40);
        const s = c.captureStream(25), [t] = s.getVideoTracks(), now = { deviceId: id, zoom: 1, facingMode: 'environment' };
        Object.defineProperty(t, 'label', { value: cams[id] });
        t.getCapabilities = () => ({ zoom: id === 'triple' ? { min: 0.5, max: 15 } : { min: 1, max: 5 }, whiteBalanceMode: ['manual', 'continuous'], focusDistance: { min: 0.2 }, torch: true });
        t.getSettings = () => ({ ...now });
        t.applyConstraints = async (k) => { Object.assign(now, k.advanced[0]); };
        return s;
      };
      navigator.canShare = () => true;
      navigator.share = async ({ files }) => { if (refuse) { refuse = false; throw new DOMException('gesto', 'NotAllowedError'); } shared.push([files[0].name, files[0].type]); };
    });
    await page.goto(url);
    await page.waitForSelector('html[data-ready]', { timeout: 60000 });
    await page.click('#camera');
    await page.waitForFunction(() => document.getElementById('camView').width > 10);
    assert.deepEqual(await page.evaluate(() => asked), ['ancha', 'triple']);
    assert.equal(await page.locator('#camZooms').innerText().then((s) => s.replace(/\s+/g, ' ')), '0,5× 1× 2× 4× 8×');
    await page.click('#camZooms >> text=4×');
    await page.waitForFunction(() => nikron.camera.applied === 4);
    await page.click('#camModes [data-mode=manual]');
    assert.equal(await page.textContent('#camReal'), 'Simulado');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth) <= 440);
    await page.click('#camShoot');
    await page.waitForFunction(() => document.getElementById('cam').hidden);
    await page.click('#export');
    await page.click('#saveGo');
    await page.waitForFunction(() => /Pulsa otra vez/.test(document.getElementById('saveErr').textContent));
    await page.click('#saveGo');
    await page.waitForFunction(() => shared.length === 1);
    const [name, type] = await page.evaluate(() => shared[0]);
    assert.match(name, /^nikron-\d{8}-\d{6}-nikron\.jpg$/);
    assert.equal(type, 'image/jpeg');
    return page;
  },

  async 'móvil: nada se desborda y todas las pestañas abren'() {
    const page = await open({ width: 360, height: 740 });
    for (const t of ['filtros', 'luz', 'color', 'piel', 'detalle', 'efectos', 'recorte']) {
      await page.click(`#tabs [data-tab=${t}]`);
      const o = await page.evaluate(() => [document.documentElement.scrollWidth, document.getElementById('view').getBoundingClientRect().height]);
      assert.ok(o[0] <= 360, `${t}: ancho ${o[0]}`);
      assert.ok(o[1] > 120, `${t}: foto ${o[1]}`);
    }
    return page;
  },
};

let failed = 0;
const queue = Object.entries(tests).filter(([n]) => !process.argv[2] || n.includes(process.argv[2]));
await Promise.all(Array.from({ length: 3 }, async () => {
  for (let next; (next = queue.shift());) {
    const [name, fn] = next;
    try {
      const page = await fn();
      assert.deepEqual(page.errors, []);
      console.log('✓', name);
    } catch (e) { failed++; console.log('✗', name, '\n  ', e.message.slice(0, 600)); }
  }
}));
await browser.close();
server.close();
process.exit(failed ? 1 : 0);
