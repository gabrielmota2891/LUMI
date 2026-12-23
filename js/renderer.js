import * as SH from './shaders.js';
import { INDEX, KEYS, toVector, skinActive } from './params.js';

const LOW = 640; // lado largo al que se calculan máscaras y bases: igual en vista previa y exportación
const ZERO = new Float32Array(KEYS.length);
const any = (keys, ...vectors) => vectors.some((v) => keys.some((k) => v[INDEX[k]]));

/**
 * Revelador WebGL2. Se usa la misma clase para la vista previa, las miniaturas
 * y la exportación, así que lo que se ve es lo que se guarda.
 */
export class Renderer {
  constructor(canvas) {
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, preserveDrawingBuffer: true });
    if (!gl || !(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'))) {
      throw new Error('Este navegador no ofrece WebGL2, que Nikron necesita para revelar.');
    }
    this.gl = gl;
    this.canvas = canvas;
    this.maxSize = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    this.programs = {};
    this.targets = {};
    gl.bindVertexArray(gl.createVertexArray());
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    this.brush = this.texture();
    this.zone = this.texture();
    this.tone = this.texture();
    this.depth = this.texture();
    this.curve = this.texture();
    for (const t of [this.brush, this.zone, this.tone, this.depth]) this.upload(t, new ImageData(1, 1));
    this.vectors = new WeakMap();
  }

  program(name) {
    if (this.programs[name]) return this.programs[name];
    const { gl } = this;
    const p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, SH.VERTEX], [gl.FRAGMENT_SHADER, SH[name]]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) {
        throw new Error(`${name}: ${gl.getShaderInfoLog(s)}`);
      }
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) {
      throw new Error(`${name}: ${gl.getProgramInfoLog(p)}`);
    }
    return (this.programs[name] = { p, u: {} });
  }

  texture(filter = this.gl.LINEAR) {
    const { gl } = this;
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    return t;
  }

  upload(tex, source) {
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  }

  /** Framebuffer con `n` texturas; se reutiliza mientras no cambie de tamaño. */
  target(name, w, h, n = 1, half = true) {
    const { gl } = this;
    const old = this.targets[name];
    if (old && old.w === w && old.h === h && old.half === half) return old;
    if (old) this.free(name);
    const fb = gl.createFramebuffer();
    const tex = [];
    for (let i = 0; i < n; i++) {
      const t = this.texture();
      if (half) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
      else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      tex.push(t);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    tex.forEach((t, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0));
    gl.drawBuffers(tex.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
    return (this.targets[name] = { fb, tex, w, h, half });
  }

  free(name) {
    const t = this.targets[name];
    if (!t) return;
    t.tex.forEach((x) => this.gl.deleteTexture(x));
    this.gl.deleteFramebuffer(t.fb);
    delete this.targets[name];
  }

  draw(name, target, textures, uniforms = {}) {
    const { gl } = this;
    const prog = this.program(name);
    const loc = (k) => (k in prog.u ? prog.u[k] : (prog.u[k] = gl.getUniformLocation(prog.p, k)));
    gl.useProgram(prog.p);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fb : null);
    gl.viewport(0, 0, target ? target.w : this.canvas.width, target ? target.h : this.canvas.height);
    Object.entries(textures).forEach(([k, t], i) => {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.uniform1i(loc(k), i);
    });
    gl.activeTexture(gl.TEXTURE0);
    for (const [k, v] of Object.entries(uniforms)) {
      if (typeof v === 'number') gl.uniform1f(loc(k), v);
      else if (v.length === 2) gl.uniform2fv(loc(k), v);
      else if (v.length === 3) gl.uniform3fv(loc(k), v);
      else gl.uniform1fv(loc(`${k}[0]`), v);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** Carga la foto ya encuadrada. Invalida todo lo calculado a partir de la anterior. */
  setSource(canvas) {
    const { gl } = this;
    this.w = canvas.width;
    this.h = canvas.height;
    if (!this.src) this.src = this.texture(gl.LINEAR_MIPMAP_LINEAR);
    this.upload(this.src, canvas);
    gl.generateMipmap(gl.TEXTURE_2D);
    const k = Math.min(1, LOW / Math.max(this.w, this.h));
    this.lw = Math.max(1, Math.round(this.w * k));
    this.lh = Math.max(1, Math.round(this.h * k));
    this.cache = {};
  }

  /** Guías de drawFaces(), o null si no hay caras. Llamar después de setSource(). */
  setFaces(guides) {
    this.faces = !!guides;
    if (guides) { this.upload(this.zone, guides.zone); this.upload(this.tone, guides.tone); }
    for (const k of ['mask', 'avg']) delete this.cache[k];
  }

  /** Fondo en blanco y sujeto en negro, o null para no desenfocar. */
  setDepth(canvas) {
    this.hasDepth = !!canvas;
    if (canvas) this.upload(this.depth, canvas);
    delete this.cache.bokeh;
  }

  bokeh(R) {
    if (this.cache.bokeh === R) return this.targets.bokeh.tex[0];
    // Un fondo borroso no necesita toda la resolución.
    const k = Math.min(1, 1400 / Math.max(this.w, this.h));
    const out = this.target('bokeh', Math.max(1, Math.round(this.w * k)), Math.max(1, Math.round(this.h * k)));
    this.draw('BOKEH', out, { src: this.src, depth: this.depth }, { R, size: [this.w, this.h] });
    this.cache.bokeh = R;
    return out.tex[0];
  }

  setBrush(canvas) { this.upload(this.brush, canvas); }

  /** `table`: Uint8ClampedArray de 256 RGBA, o null si la curva es neutra. */
  setCurve(table) {
    this.useCurve = table ? 1 : 0;
    if (table) this.upload(this.curve, new ImageData(table, 256, 1));
  }

  guided(name, radius, eps) {
    const key = `${radius.toFixed(2)}/${eps.toFixed(6)}`;
    if (this.cache[name] === key) return this.targets[name].tex;
    const { lw, lh } = this;
    const a = this.target('g0', lw, lh, 2);
    const b = this.target('g1', lw, lh, 2);
    const out = this.target(name, lw, lh, 2);
    const r = (radius * Math.min(lw, lh)) / 100;
    const blur = (from, to, dir) => this.draw('BLUR2', to, { t0: from.tex[0], t1: from.tex[1] }, { dir, radius: r });
    this.draw('MOMENTS', a, { src: this.src });
    blur(a, b, [1 / lw, 0]);
    blur(b, a, [0, 1 / lh]);
    this.draw('COEFFS', b, { t0: a.tex[0], t1: a.tex[1] }, { eps });
    blur(b, a, [1 / lw, 0]);
    blur(a, out, [0, 1 / lh]);
    this.cache[name] = key;
    return out.tex;
  }

  blurInto(name, shader, radius, textures = {}, uniforms = {}) {
    const key = JSON.stringify(uniforms);
    if (this.cache[name] === key) return this.targets[name].tex[0];
    const { lw, lh } = this;
    const tmp = this.target('b0', lw, lh);
    const out = this.target(name, lw, lh);
    const r = (radius * Math.min(lw, lh)) / 100;
    this.draw(shader, out, { src: this.src, ...textures }, uniforms);
    this.draw('BLUR', tmp, { t0: out.tex[0] }, { dir: [1 / lw, 0], radius: r });
    this.draw('BLUR', out, { t0: tmp.tex[0] }, { dir: [0, 1 / lh], radius: r });
    this.cache[name] = key;
    if (name === 'mask') delete this.cache.avg;
    return out.tex[0];
  }

  /** Cuánta piel hay y, si no hay caras, su color medio como referencia de tono. */
  skinAverage(mask) {
    if (this.cache.avg) return;
    const { gl } = this;
    const t = this.target('avg', 48, 48, 1, false);
    this.draw('SKIN_AVG', t, { src: this.src, mask });
    const px = new Uint8Array(48 * 48 * 4);
    gl.readPixels(0, 0, 48, 48, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const s = [0, 0, 0, 0];
    for (let i = 0; i < px.length; i++) s[i & 3] += px[i];
    this.cache.coverage = s[3] / (255 * 48 * 48);
    this.cache.avg = true;
    if (this.faces) return;
    const avg = s[3] > 500 ? [0, 1, 2].map((k) => (s[k] / s[3]) * 255) : [199, 153, 128];
    this.upload(this.tone, new ImageData(new Uint8ClampedArray([...avg, 255]), 1));
  }

  skinTexture(skin, show) {
    if (!show && !skinActive(skin)) return this.src;
    const mask = this.blurInto('mask', 'SKIN_MASK', this.faces ? 0.7 : 1.4, { zone: this.zone, tone: this.tone },
      { faces: this.faces ? 1 : 0, body: skin.area === 'face' ? 0 : 1 });
    this.skinAverage(mask);
    const k = skin.bm / 100;
    const [A, B] = this.guided('gSkin', 1.2 + 2.6 * k, 0.0006 + 0.016 * k * k);
    const out = this.target('skin', this.w, this.h, 1, this.w * this.h < 6e6);
    const step = Math.max(1, Math.min(this.w, this.h) / 1100);
    this.draw('SKIN_FX', out, { src: this.src, A, B, mask, brush: this.brush, tone: this.tone }, {
      px: [step / this.w, step / this.h], autoMask: skin.area === 'none' ? 0 : 1, show: show ? 1 : 0,
      sm: skin.sm / 100, po: skin.po / 100, ev: skin.ev / 100, rd: skin.rd / 100, sn: skin.sn / 100, lu: skin.lu / 100,
    });
    return out.tex[0];
  }

  vector(obj) {
    if (!obj) return ZERO;
    let v = this.vectors.get(obj);
    if (!v) this.vectors.set(obj, (v = toVector(obj)));
    return v;
  }

  /**
   * @param {object} o adj, recipe, amount (0..1), skin, showMask, split (-1 = no), into (framebuffer)
   */
  render({ adj, recipe, amount = 1, skin, showMask = false, split = -1, before = false, fast = false, dof = 0, into = null }) {
    const none = showMask || before;
    const A = none ? ZERO : this.vector(adj);
    const F = none ? ZERO : this.vector(recipe);
    const src = before || !skin ? this.src : this.skinTexture(skin, showMask);
    const detail = !fast && any(['tx', 'nr'], A, F);
    const tone = !fast && any(['hi', 'sh', 'cl', 'dh'], A, F);
    const blur = dof > 0 && this.hasDepth && !none;
    const glow = any(['gl', 'hl'], A, F);
    const [Ad, Bd] = detail ? this.guided('gDetail', 0.9, 0.0012) : [this.brush, this.brush];
    const [At, Bt] = tone ? this.guided('gTone', 5, 0.012) : [this.brush, this.brush];
    this.draw('DEVELOP', into, {
      src, orig: this.src, Ad, Bd, At, Bt, curve: this.curve,
      bokeh: blur ? this.bokeh(dof) : this.brush,
      glow: glow ? this.blurInto('glow', 'BRIGHT', 5) : this.brush,
    }, {
      A, F, amount: recipe && !none ? amount : 0, hasDetail: +detail, hasTone: +tone, hasDof: +blur,
      useCurve: none ? 0 : this.useCurve || 0, split, seed: 3.7, size: [this.w, this.h],
    });
  }

  /** Revela a un tamaño reducido y devuelve los píxeles (histograma y pruebas). */
  sample(options, w = 160) {
    const { gl } = this;
    const h = Math.max(1, Math.round((w * this.h) / this.w));
    const into = this.target('sample', w, h, 1, false);
    this.render({ ...options, into });
    const px = new Uint8Array(w * h * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, into.fb);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return { px, w, h };
  }

  dispose() { this.gl.getExtension('WEBGL_lose_context')?.loseContext(); }
}
