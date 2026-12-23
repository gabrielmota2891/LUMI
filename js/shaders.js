import { KEYS } from './params.js';

const HEAD = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 uv;
const vec3 LUM = vec3(.2126,.7152,.0722);
float luma(vec3 c){ return dot(c, LUM); }
`;

export const VERTEX = `#version 300 es
out vec2 uv;
void main(){
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  uv = p;
  gl_Position = vec4(p * 2. - 1., 0., 1.);
}`;

// --- Filtro guiado (suavizado que respeta bordes, sin halos) -----------------
export const MOMENTS = `${HEAD}
uniform sampler2D src;
layout(location=0) out vec4 o0; layout(location=1) out vec4 o1;
void main(){
  vec3 c = texture(src, uv).rgb - .5;
  float y = luma(c);
  o0 = vec4(c, y); o1 = vec4(c * y, y * y);
}`;

export const BLUR2 = `${HEAD}
uniform sampler2D t0, t1; uniform vec2 dir; uniform float radius;
layout(location=0) out vec4 o0; layout(location=1) out vec4 o1;
void main(){
  float s = max(radius * .5, .5), n = 0.; int r = int(ceil(radius));
  o0 = vec4(0.); o1 = vec4(0.);
  for (int i = -r; i <= r; i++) {
    float w = exp(-.5 * float(i*i) / (s*s)); vec2 p = uv + dir * float(i);
    o0 += texture(t0, p) * w; o1 += texture(t1, p) * w; n += w;
  }
  o0 /= n; o1 /= n;
}`;

export const COEFFS = `${HEAD}
uniform sampler2D t0, t1; uniform float eps;
layout(location=0) out vec4 o0; layout(location=1) out vec4 o1;
void main(){
  vec4 m = texture(t0, uv), v = texture(t1, uv);
  vec3 a = (v.rgb - m.rgb * m.a) / (max(v.a - m.a * m.a, 0.) + eps);
  o0 = vec4(a, 1.); o1 = vec4(m.rgb - a * m.a, 1.);
}`;

export const BLUR = `${HEAD}
uniform sampler2D t0; uniform vec2 dir; uniform float radius;
out vec4 o;
void main(){
  float s = max(radius * .5, .5), n = 0.; int r = int(ceil(radius)); o = vec4(0.);
  for (int i = -r; i <= r; i++) { float w = exp(-.5 * float(i*i) / (s*s)); o += texture(t0, uv + dir * float(i)) * w; n += w; }
  o /= n;
}`;

// Luces para resplandor (rgb) y halación (a).
export const BRIGHT = `${HEAD}
uniform sampler2D src; out vec4 o;
void main(){ vec3 c = texture(src, uv).rgb; float y = luma(c);
  o = vec4(c * smoothstep(.3, .9, y), smoothstep(.62, .95, max(c.r, max(c.g, c.b)))); }`;

// --- Piel --------------------------------------------------------------------
// Dónde hay piel. Con caras detectadas se compara cada punto con el tono medido
// en esa persona (sirve para cualquier piel y cualquier luz); sin caras, se usa
// una ventana genérica de crominancia. La guía `zone` protege ojos, cejas y labios.
export const SKIN_MASK = `${HEAD}
uniform sampler2D src, zone, tone; uniform float faces, body;
out vec4 o;
vec2 chroma(vec3 c){ return c.rg / max(c.r + c.g + c.b, .02); }
float generic(vec3 c){
  float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b));
  vec2 n = chroma(c); float sat = (mx - mn) / max(mx, .001), hue = (c.g - c.b) / max(mx - mn, .001);
  float m = smoothstep(.335, .37, n.r) * (1. - smoothstep(.50, .58, n.r));
  m *= smoothstep(.22, .26, n.g) * (1. - smoothstep(.355, .375, n.g));
  m *= smoothstep(-.35, -.05, hue) * (1. - smoothstep(.72, .9, hue));
  m *= smoothstep(.04, .1, sat) * (1. - smoothstep(.62, .78, sat));
  return m * smoothstep(.10, .22, luma(c)) * step(c.g, c.r + .02);
}
void main(){
  vec3 c = texture(src, uv).rgb; float m;
  if (faces > .5) {
    vec3 t = texture(tone, uv).rgb; vec2 z = texture(zone, uv).rg;
    float d = distance(chroma(c), chroma(t)), yt = luma(t), y = luma(c);
    float lit = smoothstep(.28 * yt, .55 * yt, y);
    float face = z.r * lit * (1. - smoothstep(.07, .13, d));
    float rest = generic(c) * smoothstep(.35 * yt, .65 * yt, y) * (1. - smoothstep(.035, .08, d));
    m = max(face, body * rest) * (1. - z.g);
  } else m = generic(c);
  o = vec4(m, m, m, 1.);
}`;

export const SKIN_AVG = `${HEAD}
uniform sampler2D src, mask; out vec4 o;
void main(){ float m = texture(mask, uv).r; o = vec4(texture(src, uv).rgb * m, m); }`;

export const SKIN_FX = `${HEAD}
uniform sampler2D src, A, B, mask, brush, tone;
uniform vec2 px; uniform float autoMask, show;
uniform float sm, po, ev, rd, sn, lu;
out vec4 o;
void main(){
  vec3 c = texture(src, uv).rgb;
  vec3 avg = texture(tone, uv).rgb;
  vec2 b = texture(brush, uv).rg;
  float m = clamp(texture(mask, uv).r * autoMask + b.r, 0., 1.) * (1. - b.g);
  if (show > .5) { o = vec4(mix(vec3(luma(c)) * .8, vec3(1., .16, .12), m * .62), 1.); return; }
  float y = luma(c);
  // Separación en tres bandas: base (sin bordes tocados), manchas (se quitan) y poros (se conservan).
  vec3 base = texture(A, uv).rgb * (y - .5) + texture(B, uv).rgb + .5;
  vec3 near = vec3(0.); float n = 0.;
  for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) {
    float w = (i == 0 ? 2. : 1.) * (j == 0 ? 2. : 1.);
    near += texture(src, uv + px * vec2(i, j)).rgb * w; n += w;
  }
  vec3 pores = c - near / n;
  vec3 r = mix(c, base + pores * po, sm * m);
  float ya = max(luma(avg), .05), yr = luma(r);
  // Iguala el matiz pero conserva la viveza de cada punto: si no, la piel queda gris.
  vec3 cr = r - yr, ct = avg * (yr / ya); ct -= luma(ct);
  vec3 target = yr + ct * max(1., length(cr) / max(length(ct), .001));
  r = mix(r, target, ev * .6 * m);
  float red = max((r.r - r.g) - (avg.r - avg.g) * (yr / ya) * 1.02, 0.) * rd * m;
  r += vec3(-.55, .3, .12) * red;
  // Brillo de grasa o flash: más claro que la piel y con menos color que ella.
  float sr = length(r - yr) / max(yr, .05), st = length(avg - ya) / ya;
  float hot = smoothstep(ya + .1, ya + .38, yr) * (1. - smoothstep(st * .5, st * .95, sr)) * sn * m;
  float ym = ya + .1 + (yr - ya - .1) * .45;
  r = mix(r, mix(r * ym / max(yr, .05), avg * ym / ya, .5), hot);
  yr = max(luma(r), .001);
  r *= mix(1., pow(yr, exp2(-lu * .7)) / yr, m);               // aclara sin lavar el color
  o = vec4(clamp(r, 0., 1.), 1.);
}`;

// --- Apertura simulada ---------------------------------------------------------
// Disco de 64 muestras. Las de la persona casi no pesan, para que no deje cerco,
// y las luces pesan más, para que se abran en círculos como en una lente.
export const BOKEH = `${HEAD}
uniform sampler2D src, depth; uniform float R; uniform vec2 size; out vec4 o;
void main(){
  float bg = smoothstep(.2, .8, texture(depth, uv).r), side = min(size.x, size.y);
  float r = R * max(bg, .08), lod = max(0., log2(.24 * r * side)), n = 0.; vec3 s = vec3(0.);
  for (int i = 0; i < 64; i++) {
    float q = sqrt((float(i) + .5) / 64.), t = float(i) * 2.399963;
    vec2 p = uv + vec2(cos(t), sin(t)) * q * r * side / size;
    vec3 c = textureLod(src, p, lod).rgb;
    float w = (smoothstep(.25, .8, texture(depth, p).r) + .004) * (1. + 5. * pow(luma(c), 6.));
    s += c * w; n += w;
  }
  o = vec4(s / n, bg);
}`;

// --- Revelado ----------------------------------------------------------------
const DEFS = KEYS.map((k, i) => `#define k_${k} ${i}`).join('\n');

const GRADE = `
${DEFS}
#define N ${KEYS.length}
vec3 toLin(vec3 c){ return mix(c / 12.92, pow((c + .055) / 1.055, vec3(2.4)), step(.04045, c)); }
vec3 toGam(vec3 c){ return mix(c * 12.92, 1.055 * pow(max(c, 0.), vec3(1. / 2.4)) - .055, step(.0031308, c)); }
vec3 hue2rgb(float h){ return clamp(abs(fract(h + vec3(0., 2., 1.) / 3.) * 6. - 3.) - 1., 0., 1.); }
vec3 rgb2hsv(vec3 c){
  vec4 p = mix(vec4(c.bg, -1., 2./3.), vec4(c.gb, 0., -1./3.), step(c.b, c.g));
  vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
  float d = q.x - min(q.w, q.y);
  return vec3(abs(q.z + (q.w - q.y) / (6. * d + 1e-6)), d / (q.x + 1e-6), q.x);
}
float curveS(float x, float a){
  x = clamp(x, 0., 1.);
  return a >= 0. ? mix(x, x * x * (3. - 2. * x), a) : mix(x, .5 + (x - .5) * .4, -a);
}
vec3 mixer(vec3 c, float P[N]){
  const float C[9] = float[9](0., 30., 60., 120., 180., 220., 270., 315., 360.);
  float any = 0.; for (int i = 0; i < 24; i++) any += abs(P[k_hR + i]);
  if (any < .001) return c;
  vec3 h = rgb2hsv(c); float deg = h.x * 360.; vec3 d = vec3(0.);
  for (int i = 0; i < 8; i++) {
    if (deg >= C[i] && deg < C[i+1]) {
      float t = smoothstep(0., 1., (deg - C[i]) / (C[i+1] - C[i])); int j = (i + 1) % 8;
      d = mix(vec3(P[k_hR+i], P[k_sR+i], P[k_lR+i]), vec3(P[k_hR+j], P[k_sR+j], P[k_lR+j]), t);
    }
  }
  float y = luma(c), w = smoothstep(.02, .25, h.y);
  vec3 r = h.z * mix(vec3(1.), hue2rgb(fract(h.x + d.x / 6.)), h.y);
  r += (y - luma(r)) * .7;                                  // el giro de tono no cambia la luz
  float yr = luma(r);
  r = yr + (r - yr) * (1. + (d.y > 0. ? d.y * 1.2 : d.y));
  r *= exp2(d.z * 1.4 * smoothstep(.05, .6, h.y));
  return mix(c, r, w);
}
vec3 grade(vec3 c, float P[N]){
  if (P[k_ex] != 0. || P[k_tp] != 0. || P[k_tn] != 0.) {
    vec3 g = exp2(vec3(P[k_tp] * .55 + P[k_tn] * .18, -P[k_tn] * .38, -P[k_tp] * .75 + P[k_tn] * .18));
    vec3 l = toGam(toLin(c) * exp2(P[k_ex] * 3.) * g / luma(g));
    vec3 roll = mix(l, .8 + .2 * (1. - exp(-(l - .8) / .2)), step(.8, l)); // hombro suave, como la película
    c = mix(l, roll, smoothstep(0., .25, max(P[k_ex], 0.) + abs(P[k_tp]) * .4));
  }
  c = pow(clamp(c, 0., 1.), vec3(exp2(-P[k_br] * 1.1)));
  c += P[k_wh] * .28 * c * c * c + P[k_bl] * .22 * pow(1. - c, vec3(4.));
  c = vec3(curveS(c.r, P[k_ct] + P[k_rc]), curveS(c.g, P[k_ct] + P[k_gc]), curveS(c.b, P[k_ct] + P[k_bc]));
  c = clamp(mixer(c, P), 0., 1.);
  float y = luma(c), mx = max(c.r, max(c.g, c.b)), sat = mx - min(c.r, min(c.g, c.b));
  float skin = smoothstep(0., .12, c.r - c.g) * smoothstep(0., .1, c.g - c.b);
  float k = 1. + P[k_sa] * (P[k_sa] > 0. ? 1.1 : 1.)
              + P[k_vb] * (P[k_vb] > 0. ? 1.3 * (1. - sat) * (1. - skin * .55) : .8 * (1. - sat * .5));
  c = y + (c - y) * max(k, 0.);
  if (P[k_bw] > 0.) {
    float s = P[k_wr] + P[k_wg] + P[k_wb];
    c = mix(c, vec3(clamp(dot(c, vec3(P[k_wr], P[k_wg], P[k_wb])) / max(s, .01), 0., 1.)), P[k_bw]);
  }
  y = clamp(luma(c), 0., 1.);
  float z = clamp(y - P[k_ba] * .3, 0., 1.);
  vec3 ts = hue2rgb(P[k_Sh]), th = hue2rgb(P[k_Hh]);
  c += (ts - luma(ts)) * P[k_Ss] * .66 * (1. - smoothstep(0., .8, z)) * smoothstep(-.12, .22, y);
  c += (th - luma(th)) * P[k_Hs] * .62 * smoothstep(.2, .85, z) * (1. - .55 * smoothstep(.85, 1., y));
  c = c * (1. - P[k_fd] * .34) + P[k_fd] * vec3(.2, .2, .21);
  return clamp(c, 0., 1.);
}`;

export const DEVELOP = `${HEAD}${GRADE}
uniform sampler2D bokeh; uniform float hasDof;
uniform sampler2D src, orig, Ad, Bd, At, Bt, glow, curve;
uniform float A[N], F[N];
uniform float amount, hasDetail, hasTone, useCurve, split, seed;
uniform vec2 size;
out vec4 o;
float hash(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
  return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
#define SUM(k) (A[k] + F[k] * amount)
void main(){
  if (split >= 0. && uv.x > split) { o = vec4(texture(orig, uv).rgb, 1.); return; }
  vec2 asp = size / min(size.x, size.y);
  vec2 rel = uv - .5;
  vec3 c = texture(src, uv).rgb;
  float ca = SUM(k_ca);
  if (ca > 0.) { vec2 d = rel * ca * .022; c.r = texture(src, uv - d).r; c.b = texture(src, uv + d).b; }
  float sharp = 1.;
  if (hasDof > .5) { vec4 b = texture(bokeh, uv); c = mix(c, b.rgb, b.a); sharp = 1. - b.a; }
  float y = luma(c), sp = SUM(k_sp);
  vec3 fine = vec3(0.);
  if (sp > 0.) {
    vec2 p = max(1., min(size.x, size.y) / 1100.) / size;
    vec3 b = (texture(src, uv + p*vec2(1,0)).rgb + texture(src, uv - p*vec2(1,0)).rgb + texture(src, uv + p*vec2(0,1)).rgb + texture(src, uv - p*vec2(0,1)).rgb) * .25;
    float e = luma(c - b); fine = vec3(clamp(e, -.12, .12) * sp * 1.8 * sharp);
  }
  if (hasDetail > .5) {
    vec3 q = texture(Ad, uv).rgb * (y - .5) + texture(Bd, uv).rgb + .5;
    c = mix(c, q, SUM(k_nr) * .95);
    c += (y - luma(q)) * SUM(k_tx) * 1.3;
  }
  c += fine;
  vec3 base = c; float yb = y;
  if (hasTone > .5) { base = clamp(texture(At, uv).rgb * (y - .5) + texture(Bt, uv).rgb + .5, 0., 1.); yb = luma(base); }
  float cl = SUM(k_cl), dh = SUM(k_dh);
  if (hasTone > .5) c += (y - yb) * cl * 1.1 * (1. - abs(yb - .5) * .9);
  c *= exp2(SUM(k_sh) * .9 * (1. - smoothstep(.02, .6, yb)) + SUM(k_hi) * .5 * smoothstep(.4, .98, yb));
  if (dh > 0.) { float k = dh * .5 * smoothstep(.08, .8, min(base.r, min(base.g, base.b))); c = (c - k * .85) / (1. - k); }
  else if (dh < 0.) c = mix(c, vec3(.82, .83, .85), -dh * .55 * smoothstep(-.3, .8, yb));
  c = clamp(c, 0., 1.);

  c = grade(c, A);
  if (useCurve > .5) {
    vec3 t = c * (255. / 256.) + .5 / 256.;
    c = vec3(texture(curve, vec2(t.r, .5)).r, texture(curve, vec2(t.g, .5)).g, texture(curve, vec2(t.b, .5)).b);
  }
  if (amount > 0.) c = mix(c, grade(c, F), amount);

  float gl = SUM(k_gl), hl = SUM(k_hl);
  if (gl > 0. || hl > 0.) {
    vec4 g = texture(glow, uv);
    c = 1. - (1. - c) * (1. - clamp(g.rgb * gl * .95, 0., 1.));
    c = 1. - (1. - c) * (1. - clamp(vec3(1., .24, .06) * g.a * hl, 0., 1.));
  }
  for (int i = 0; i < 2; i++) {
    float s = i == 0 ? A[k_Ls] : F[k_Ls] * amount; if (s <= 0.) continue;
    float h = i == 0 ? A[k_Lh] : F[k_Lh], p = i == 0 ? A[k_Lp] : F[k_Lp];
    vec2 q = p < .5 ? uv : p < 1.5 ? vec2(1. - uv.x, .35 + abs(uv.y - .5) * .5) : p < 2.5 ? 1. - uv : vec2(uv.x, 1. - uv.y);
    float d = length(q * vec2(1.25, .8)) + (noise(uv * 3. + p) - .5) * .28;
    float f = 1. - smoothstep(.0, .85, d);
    vec3 col = mix(hue2rgb(h), hue2rgb(h + .035), smoothstep(.2, .9, f));
    c = 1. - (1. - c) * (1. - clamp(col * f * s * 1.05 + f * f * s * .3, 0., 1.));
  }
  float vg = SUM(k_vg);
  if (vg != 0.) {
    float v = smoothstep(.28, 1.02, length(rel * mix(vec2(1.), asp, .35)) * 1.3);
    c = vg < 0. ? c * (1. + vg * .85 * v) : mix(c, vec3(1.), vg * .85 * v);
  }
  float gr = SUM(k_gr);
  if (gr > 0.) {
    vec2 p = uv * asp * mix(900., 330., clamp(SUM(k_gz), 0., 1.));
    float n = noise(p + seed) * .6 + noise(p * 1.9 + 17. + seed) * .4 - .5, l = luma(c);
    c += n * gr * .42 * (1. - .6 * abs(l * 2. - 1.));
  }
  c += (hash(uv * size) - .5) / 255.;
  o = vec4(clamp(c, 0., 1.), 1.);
}`;
