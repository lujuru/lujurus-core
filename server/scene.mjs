// Paints the landscape behind every card: misty ridges, soft clouds, a snowy peak, pines. After John's two sample cards (Dec 28).
// Nothing is loaded or copied. Each card gets a new landscape from random numbers, so no two are the same.
//   Eight scenes, some in the mood of shows he likes (Edo rooftops, open sea, rock towers, moonlit dunes). Never any characters.
//   Ten color themes, each light and dark. A shuffled deck of all combinations keeps neighbours different.
export const KINDS = ['peaks', 'sea', 'edo', 'rocks', 'forest', 'harbor', 'torii', 'dunes'];
// name: [main hue, glow hue, strength of color]
export const HUES = { blue: [216, 338, 1], indigo: [234, 320, 1], violet: [262, 336, 0.9], plum: [292, 20, 0.75], rose: [338, 28, 0.75], ember: [14, 42, 0.8], amber: [34, 8, 0.75], forest: [152, 60, 0.62], teal: [182, 28, 0.8], sky: [202, 344, 1] };
const clamp = (v, a = 0, b = 1) => v < a ? a : v > b ? b : v, mix = (a, b, t) => a + (b - a) * t, ease = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const mix3 = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
export function hsl(h, s, l) { h = ((h % 360) + 360) % 360; const a = s * Math.min(l, 1 - l), f = n => { const k = (n + h / 30) % 12; return 255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))); }; return [f(0), f(8), f(4)]; }
export const hex = c => '#' + c.map(v => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0')).join('');
// What John picked (Dec 28): dark only, in purple, dark blue, pink and brown.
export const USE = ['violet', 'blue', 'plum', 'ember'];
let deck = [], next = null;
export const force = x => { next = x; };   // for previews and tests
export function pick(rnd = Math.random) {
  if (next) { const x = next; next = null; return x; }
  if (!deck.length) { for (const k of KINDS) for (const h of USE) deck.push([k, h, true]); for (let i = deck.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [deck[i], deck[j]] = [deck[j], deck[i]]; } }
  const [kind, hue, dark] = deck.pop(); return { kind, hue, dark, seed: Math.floor(rnd() * 2 ** 31) };
}
const lum = c => c.map(v => v / 255).map(x => x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4).reduce((t, v, i) => t + v * [0.2126, 0.7152, 0.0722][i], 0);
export const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
// Some colors are darker to the eye than others, so shift the lightness until the text on it is clear.
const readable = (make, against, l, step, min) => { while (contrast(make(l), against) < min && l > 0.02 && l < 0.97) l += step; return make(l); };
export function theme(name, dark) {
  const [h, g, k] = HUES[name], c = (s, l, dh = 0) => hsl(h + dh, s * k, l);
  const dim = c(0.5, 0.2), sky = readable(l => c(0.36, l), dim, 0.55, 0.01, 3.6);
  return dark ? { dark, page: c(0.75, 0.075), band: c(0.6, 0.2), skyTop: sky, skyLow: readable(l => c(0.34, l), dim, 0.66, 0.01, 4.6), cloud: c(0.4, 0.76), glow: hsl(g, 0.55 * k, 0.76), far: c(0.32, 0.5), near: c(0.46, 0.2), mist: c(0.32, 0.6), rock: c(0.36, 0.3), snow: hsl(g, 0.35, 0.93), snowShade: c(0.35, 0.6), tree: c(0.6, 0.09),
      foot: { skyTop: c(0.58, 0.16), skyLow: c(0.36, 0.4), cloud: c(0.35, 0.5), glow: hsl(g, 0.4 * k, 0.6), far: c(0.36, 0.33), near: c(0.55, 0.13), mist: c(0.36, 0.33), rock: c(0.4, 0.24), snow: hsl(g, 0.4, 0.9), snowShade: c(0.36, 0.52), tree: c(0.7, 0.055) },
      ink: hex(c(0.75, 0.085)), soft: hex(c(0.5, 0.2)), good: hex(hsl(142, 0.85, 0.15)), bad: hex(hsl(355, 0.75, 0.27)), panel: c(0.6, 0.135), panelDeep: c(0.6, 0.095), edge: c(0.62, 0.62), line: hex(c(0.36, 0.4)), text: '#efeae4', textSoft: hex(c(0.35, 0.8)), up: '#4fe0a3', down: '#ff7f78', dot: hex(c(0.8, 0.095)), dotText: '#ffffff', chip: hex(c(0.5, 0.72)), chipText: hex(c(0.75, 0.27)), badge: hex(c(0.42, 0.32)), badgeText: hex(c(0.8, 0.85)), footText: '#efeae4' }
    : { dark, page: c(0.7, 0.945), band: c(0.8, 0.855), skyTop: c(0.8, 0.965), skyLow: c(0.85, 0.978), cloud: [255, 255, 255], glow: hsl(g, 0.6 * k, 0.965), far: c(0.66, 0.925), near: c(0.62, 0.855), mist: c(0.85, 0.972), rock: c(0.45, 0.76), snow: [255, 255, 255], snowShade: c(0.6, 0.87), tree: c(0.38, 0.6),
      foot: { skyTop: c(0.75, 0.9), skyLow: c(0.8, 0.95), cloud: [255, 255, 255], glow: hsl(g, 0.6 * k, 0.94), far: c(0.62, 0.85), near: c(0.52, 0.71), mist: c(0.75, 0.925), rock: c(0.42, 0.7), snow: [255, 255, 255], snowShade: c(0.55, 0.81), tree: c(0.34, 0.5) },
      ink: hex(c(0.55, 0.15)), soft: hex(c(0.24, 0.38)), good: '#06714a', bad: '#b72b3a', panel: [255, 255, 255], panelDeep: c(0.8, 0.99), edge: c(0.75, 0.85), line: hex(c(0.6, 0.88)), text: hex(c(0.55, 0.15)), textSoft: hex(c(0.24, 0.38)), up: '#067a50', down: '#b72b3a', dot: hex(c(0.78, 0.37)), dotText: '#ffffff', chip: hex(c(0.85, 0.925)), chipText: hex(c(0.85, 0.32)), badge: hex(c(0.85, 0.925)), badgeText: hex(c(0.85, 0.32)), footText: hex(c(0.55, 0.15)) };
}
/* ---------- random numbers ---------- */
export function maker(seed) {
  let s = seed >>> 0 || 1; const rnd = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const V = Float32Array.from({ length: 256 }, rnd), P = Uint8Array.from({ length: 256 }, () => rnd() * 256);
  const n2 = (x, y) => { const xi = Math.floor(x), yi = Math.floor(y); let fx = x - xi, fy = y - yi; fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy); const a = P[yi & 255], b = P[(yi + 1) & 255], v = (q, k) => V[P[(k + q) & 255]]; return mix(mix(v(a, xi), v(a, xi + 1), fx), mix(v(b, xi), v(b, xi + 1), fx), fy); };
  const fbm = (x, y, o = 4) => { let a = 0.5, t = 0, m = 0; for (let i = 0; i < o; i++) { t += a * n2(x, y); m += a; x = x * 2.03 + 17.1; y = y * 2.03 + 9.7; a *= 0.5; } return t / m; };
  return { rnd, n2, fbm, range: (a, b) => a + (b - a) * rnd(), P, V };
}
/* ---------- brushes. Everything is in card pixels, inside a box ---------- */
class Brush {
  constructor(card, box, m) { this.p = card.px; this.W = card.W; this.H = card.H; [this.x0, this.y0, this.x1, this.y1] = box.map(Math.round); this.x0 = Math.max(0, this.x0); this.y0 = Math.max(0, this.y0); this.x1 = Math.min(this.W, this.x1); this.y1 = Math.min(this.H, this.y1); this.w = this.x1 - this.x0; this.h = this.y1 - this.y0; this.m = m; }
  dot(x, y, c, a) { if (x < this.x0 || y < this.y0 || x >= this.x1 || y >= this.y1 || a <= 0) return; const o = (y * this.W + x) * 3, p = this.p; if (a > 1) a = 1; if (c[0] > 255 || c[1] > 255 || c[2] > 255) c = [Math.min(255, c[0]), Math.min(255, c[1]), Math.min(255, c[2])]; p[o] += (c[0] - p[o]) * a; p[o + 1] += (c[1] - p[o + 1]) * a; p[o + 2] += (c[2] - p[o + 2]) * a; }
  sky(T, horizon) {
    const { n2, fbm, range } = this.m, G = 8, gw = Math.ceil(this.w / G) + 2, gh = Math.ceil(this.h / G) + 2, cl = new Float32Array(gw * gh), st = new Float32Array(gw * gh), ox = range(0, 90), oy = range(0, 90), k = G / 640;
    for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) { cl[j * gw + i] = ease(0.45, 0.78, fbm(ox + i * k * 2.2, oy + j * k * 6.5, 5)); const v = j * G / (this.h * horizon); st[j * gw + i] = ease(0.52, 0.74, fbm(oy + i * k * 1.9 + j * k * 1.5, ox + j * k * 21, 4)) * Math.exp(-(((v - 0.86) / 0.24) ** 2)); }
    for (let y = 0; y < this.h; y++) {
      const t = clamp(y / (this.h * horizon)), base = mix3(T.skyTop, T.skyLow, t * t), gy = y / G, j = gy | 0, fy = gy - j;
      for (let x = 0; x < this.w; x++) {
        const gx = x / G, i = gx | 0, fx = gx - i, q = j * gw + i, s = f => mix(mix(f[q], f[q + 1], fx), mix(f[q + gw], f[q + gw + 1], fx), fy), a = s(cl) * 0.34, b = s(st) * 0.6, o = ((y + this.y0) * this.W + x + this.x0) * 3, d = (((x * 73) ^ (y * 151)) % 7) / 7 - 0.43;   // a little grain, so the soft colors do not show steps
        for (let c = 0; c < 3; c++) { let v = base[c]; v += (T.cloud[c] - v) * a; v += (T.glow[c] - v) * b; this.p[o + c] = clamp(v + d, 0, 255); }
      }
    }
  }
  // top(x): height of the skyline in this box. The shape fades into mist below.
  shape(top, color, mist, depth, { rough = 0.07, keep = 0.12, alpha = 1, soft = 1 } = {}) {
    const { n2 } = this.m, seed = this.m.range(0, 200);
    for (let x = 0; x < this.w; x++) {
      const t = top(x), y0 = Math.max(0, Math.floor(t - soft)); if (y0 >= this.h) continue;
      for (let y = y0; y < this.h; y++) { const d = y - t, f = ease(0, 1, d / depth) * (1 - keep), g = 1 + (n2(seed + x / 46, seed + (y - x * 0.5) / 30) * 0.65 + n2(seed + x / 11, seed + y / 26) * 0.35 - 0.5) * rough * 2 * (1 - f), a = alpha * ease(-soft, soft, d); this.dot(x + this.x0, y + this.y0, [mix(color[0] * g, mist[0], f), mix(color[1] * g, mist[1], f), mix(color[2] * g, mist[2], f)], a); }
    }
  }
  ridge(base, amp, scale, color, mist, depth, { sides = 0.7, pines = 0, o } = {}) {
    const { fbm, n2 } = this.m, s = this.m.range(0, 200), step = 9;
    this.shape(x => {
      const u = x / this.w, side = 1 - sides + sides * Math.pow(Math.abs(2 * u - 1), 1.25), n = fbm(s + x / scale * 1.5, s, 6), q = 1 - Math.abs(2 * n2(s + 40 + x / scale * 1.7, s + 7) - 1), r = q * q * 0.8 + (1 - Math.abs(2 * n2(s + 70 + x / scale * 4.6, s + 3) - 1)) * 0.2;
      let y = base * this.h - amp * this.h * side * (n * 0.55 + r * 0.62);
      if (pines) { const k = x / step, i = Math.floor(k), f = Math.abs(k - i - 0.5) * 2, k2 = x / (step * 0.63) + 5, i2 = Math.floor(k2), f2 = Math.abs(k2 - i2 - 0.5) * 2; y -= Math.max((1 - f) * (0.35 + n2(i * 1.7, s)), (1 - f2) * (0.25 + 0.7 * n2(i2 * 2.3, s + 9))) * pines; }
      return y;
    }, color, mist, depth, o);
  }
  peak(cx, base, height, half, T) {
    const { fbm, n2 } = this.m, s = this.m.range(0, 200), X = cx * this.w, B = base * this.h, H = height * this.h, HW = half * this.w, tip = B - H, col = [0, 0, 0];
    for (let x = Math.max(0, Math.floor(X - HW)); x < Math.min(this.w, X + HW); x++) {
      const d = Math.abs(x - X) / HW, top = B - H * Math.max(0, (1 - Math.pow(d, 0.82)) * (1 + (fbm(s + x / 26, s, 4) - 0.5) * 0.5 * Math.min(1, d * 5)));
      for (let y = Math.max(0, Math.floor(top)); y < Math.min(this.h, B); y++) {
        const fall = (y - tip) / H, lean = (x - X) / (y - tip + H * 0.1), rib = n2(s + lean * 3.1 + fbm(s + x / 30, s + y / 24, 3) * 2.4, s + y / 60), lit = ease(0.35, 0.62, rib + clamp((x - X) / (H * 0.3), -1) * 0.14), cover = ease(0.86, 0.3, fall + (fbm(s + x / 20, s + y / 13, 3) - 0.5) * 0.9), fog = ease(0.52, 1, fall), edge = ease(1, 0.72, d);
        for (let c = 0; c < 3; c++) { const rock = mix(T.rock[c] * 0.86, T.rock[c] * 1.12, lit); col[c] = mix(mix(rock, mix(T.snowShade[c], T.snow[c], lit), cover), T.mist[c], fog); }
        this.dot(x + this.x0, y + this.y0, col, clamp(y + 1 - top) * (1 - ease(0.8, 1, fall)) * edge);
      }
    }
  }
  pine(x, base, tall, color, alpha = 1) {
    const { n2 } = this.m, s = this.m.range(0, 200);
    for (let y = 0; y < tall; y++) { const t = y / tall, tier = (t * 8) % 1, hw = tall * 0.2 * (t * 0.9 + 0.04) * (0.5 + 0.5 * tier); for (let side = -1; side <= 1; side += 2) { const w = hw * (0.72 + 0.56 * n2(s + y / 3, side * 9 + s)); for (let k = 0; k <= w; k++) this.dot(Math.round(x + side * k), Math.round(base - tall + y), color, alpha * clamp(w - k + 0.4)); } }
  }
  // Smooth-edged polygon.
  poly(pts, color, alpha = 1) {
    let a = Infinity, b = -Infinity; for (const p of pts) { a = Math.min(a, p[1]); b = Math.max(b, p[1]); }
    for (let y = Math.max(this.y0, Math.floor(a)); y <= Math.min(this.y1 - 1, b); y++) {
      const cov = new Map();
      for (let k = 0; k < 4; k++) { const sy = y + (k + 0.5) / 4, xs = []; for (let i = 0; i < pts.length; i++) { const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length]; if ((y1 <= sy) !== (y2 <= sy)) xs.push(x1 + (sy - y1) / (y2 - y1) * (x2 - x1)); } xs.sort((p, q) => p - q);
        for (let i = 0; i + 1 < xs.length; i += 2) for (let x = Math.floor(xs[i]); x <= Math.floor(xs[i + 1]); x++) cov.set(x, (cov.get(x) || 0) + clamp(Math.min(x + 1, xs[i + 1]) - Math.max(x, xs[i])) / 4); }
      for (const [x, v] of cov) this.dot(x, y, color, v * alpha);
    }
  }
  disc(cx, cy, r, color, { glow = 0, alpha = 1, bite = null } = {}) {
    const R = r * (1 + glow);
    for (let y = Math.floor(cy - R); y <= cy + R; y++) for (let x = Math.floor(cx - R); x <= cx + R; x++) { const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy); let a = clamp(r - d + 0.5) * alpha; if (bite) a *= clamp(Math.hypot(x + 0.5 - cx - bite[0], y + 0.5 - cy - bite[1]) - r * bite[2] + 0.5); if (glow) a = Math.max(a, 0.4 * alpha * Math.pow(clamp(1 - (d - r * 0.6) / (R - r * 0.6)), 2.4) * (bite && d < r ? 0.5 : 1)); this.dot(x, y, color, a); }
  }
  mistBand(at, thick, color, strength) { const { fbm } = this.m, s = this.m.range(0, 99), y0 = Math.max(0, Math.floor((at - thick) * this.h)), y1 = Math.min(this.h, (at + thick) * this.h); for (let y = y0; y < y1; y++) { const v = 1 - Math.abs(y / this.h - at) / thick; for (let x = 0; x < this.w; x += 4) { const a = strength * v * v * ease(0.3, 0.75, fbm(s + x / 210, s + y / 46, 3)); for (let k = 0; k < 4 && x + k < this.w; k++) this.dot(x + k + this.x0, y + this.y0, color, a); } } }
}
/* ---------- things in a scene, all plain silhouettes ---------- */
const roof = (b, x, y, w, h, c, a) => { b.poly([[x - w * 0.62, y], [x - w * 0.5, y - h * 0.16], [x - w * 0.24, y - h * 0.72], [x - w * 0.2, y - h], [x + w * 0.2, y - h], [x + w * 0.24, y - h * 0.72], [x + w * 0.5, y - h * 0.16], [x + w * 0.62, y], [x + w * 0.5, y + h * 0.1], [x - w * 0.5, y + h * 0.1]], c, a); };
const pagoda = (b, x, y, w, tiers, c, a) => { let q = w, t = y; for (let i = 0; i < tiers; i++) { const h = q * 0.3; b.poly([[x - q * 0.34, t], [x - q * 0.34, t - h * 1.3], [x + q * 0.34, t - h * 1.3], [x + q * 0.34, t]], c, a); roof(b, x, t - h, q, h * 0.9, c, a); t -= h * 1.75; q *= 0.84; } b.poly([[x - 1.6, t], [x - 0.6, t - w * 0.42], [x + 0.6, t - w * 0.42], [x + 1.6, t]], c, a); };
const torii = (b, x, y, w, c, a) => { const h = w * 0.86; b.poly([[x - w * 0.62, y - h], [x - w * 0.6, y - h * 1.09], [x, y - h * 1.03], [x + w * 0.6, y - h * 1.09], [x + w * 0.62, y - h], [x, y - h * 0.94]], c, a); b.poly([[x - w * 0.48, y - h * 0.76], [x + w * 0.48, y - h * 0.76], [x + w * 0.48, y - h * 0.68], [x - w * 0.48, y - h * 0.68]], c, a); for (const s of [-1, 1]) b.poly([[x + s * w * 0.35 - w * 0.035, y - h * 0.96], [x + s * w * 0.35 + w * 0.035, y - h * 0.96], [x + s * w * 0.4 + w * 0.045, y], [x + s * w * 0.4 - w * 0.045, y]], c, a); };
const ship = (b, x, y, w, c, a) => { b.poly([[x - w * 0.5, y - w * 0.13], [x + w * 0.56, y - w * 0.19], [x + w * 0.36, y], [x - w * 0.36, y]], c, a); for (const [dx, h, sw] of [[-0.24, 0.62, 0.2], [0.05, 0.82, 0.26], [0.31, 0.56, 0.17]]) { b.poly([[x + dx * w - 1, y - w * 0.1], [x + dx * w - 1, y - h * w], [x + dx * w + 1, y - h * w], [x + dx * w + 1, y - w * 0.1]], c, a); for (const [f, g] of [[0.27, 0.56], [0.6, 0.92]]) b.poly([[x + (dx - sw * 0.5) * w, y - h * w * f], [x + (dx - sw * 0.38) * w, y - h * w * g], [x + (dx + sw * 0.38) * w, y - h * w * g], [x + (dx + sw * 0.62) * w, y - h * w * (f + g) / 2], [x + (dx + sw * 0.5) * w, y - h * w * f]], c, a); } };
const wheel = (b, x, y, r, c, a) => { for (let k = 0; k < 720; k++) { const t = k / 360 * Math.PI; for (const [q, s] of [[r, 1], [r * 0.93, 0.6]]) for (let d = -1; d <= 1; d++) b.dot(Math.round(x + Math.cos(t) * (q + d * 0.6)), Math.round(y + Math.sin(t) * (q + d * 0.6)), c, a * s * 0.55); } for (let k = 0; k < 12; k++) { const t = k / 6 * Math.PI, dx = Math.cos(t), dy = Math.sin(t); b.poly([[x - dy * 0.7, y + dx * 0.7], [x + dy * 0.7, y - dx * 0.7], [x + dx * r + dy * 0.7, y + dy * r - dx * 0.7], [x + dx * r - dy * 0.7, y + dy * r + dx * 0.7]], c, a * 0.6); b.disc(x + dx * r, y + dy * r, r * 0.065, c, { alpha: a }); } b.poly([[x, y - 2], [x - r * 0.5, y + r * 1.3], [x - r * 0.42, y + r * 1.3], [x, y + 6], [x + r * 0.42, y + r * 1.3], [x + r * 0.5, y + r * 1.3]], c, a); };

function water(b, at, T) { const { n2, range } = b.m, s = range(0, 99), y0 = Math.floor(at * b.h); for (let y = y0; y < b.h; y++) { const t = (y - y0) / (b.h - y0), base = mix3(mix3(T.mist, T.skyLow, 0.5), mix3(T.far, T.near, 0.3), Math.sqrt(t)); for (let x = 0; x < b.w; x++) { const g = ease(0.66, 0.9, n2(s + x / (14 + 60 * t), s + y / (1.6 + 3 * t))) * (0.45 - 0.2 * t), o = ((y + b.y0) * b.W + x + b.x0) * 3; for (let c = 0; c < 3; c++) b.p[o + c] = clamp(mix(base[c], T.glow[c], g), 0, 255); } } }
function specks(b, n, color, size, alpha) { const { range } = b.m; for (let i = 0; i < n; i++) { const x = b.x0 + range(0, b.w), y = b.y0 + range(0, b.h), r = range(size * 0.5, size), t = range(0, 3.1), c = Math.cos(t), s = Math.sin(t); b.poly([[x + c * r, y + s * r], [x - s * r * 0.42, y + c * r * 0.42], [x - c * r, y - s * r], [x + s * r * 0.42, y - c * r * 0.42]], color, alpha * range(0.4, 1)); } }

// floor: where the ground ends (1 = the bottom of the box). unit: pixels per card unit.
export function paint(card, box, T, kind, m, { low = false } = {}) {
  const b = new Brush(card, box, m), { rnd, range } = m, flip = rnd() < 0.5, at = u => b.x0 + (flip ? 1 - u : u) * b.w, Y = v => b.y0 + v * b.h, near = T.near, mid = mix3(T.far, T.near, 0.42), hz = low ? 0.62 : 0.84, U = Math.min(b.w, 1280) / 1280;
  b.sky(T, hz);
  if (low) {   // the narrow scene along the bottom
    b.ridge(0.72, 0.42, 300, mix3(T.far, T.mist, 0.25), T.mist, b.h * 0.5, { sides: 0.3 });
    if (kind === 'sea' || kind === 'harbor') { b.peak(range(0.42, 0.56), 0.74, T.dark ? 0.62 : 0.44, 0.18, T); water(b, 0.7, T); if (kind === 'sea') ship(b, at(range(0.52, 0.62)), Y(0.84), 74 * U, mix3(near, T.tree, 0.5), 0.9); b.ridge(1.05, 0.5, 260, near, mix3(near, T.tree, 0.4), b.h * 0.6, { sides: 0.95 }); }
    else if (kind === 'rocks') { rocks(b, 0.86, 0.62, mid, T.mist, 0.5); rocks(b, 1.02, 0.5, near, mix3(near, T.mist, 0.35), 0.7); }
    else if (kind === 'dunes') { dunes(b, 0.74, 0.2, mid, T.mist); dunes(b, 0.92, 0.24, near, mix3(near, T.mist, 0.3)); }
    else { b.peak(range(0.4, 0.54), 0.84, T.dark ? 0.76 : 0.52, range(0.17, 0.22), T); b.mistBand(0.72, 0.2, T.mist, 0.75); b.ridge(0.98, 0.5, 210, mid, T.mist, b.h * 0.55, { sides: 0.35 }); b.ridge(1.1, 0.42, 170, near, mix3(near, T.mist, 0.3), b.h * 0.6, { sides: 0.45, pines: 9 * U }); }
    if (kind === 'edo') for (const [u, w] of [[0.52, 34], [0.565, 26]]) pagoda(b, at(u), Y(0.99), w * U, 4, mix3(near, T.tree, 0.6), 0.85);
    if (kind !== 'sea' && kind !== 'dunes' && kind !== 'rocks') for (const s of [0, 1]) for (let i = 0; i < 9; i++) { const d = Math.pow(rnd(), 1.4) * 0.15; b.pine(b.x0 + (s ? 1 - d : d) * b.w, Y(1.02), range(0.34, 0.74) * b.h * (1 - d * 3), T.tree, 0.92); }
    return;
  }
  const sun = () => b.disc(b.x0 + range(0.325, 0.34) * b.w, Y(range(0.55, 0.6)), range(26, 34) * U, mix3(T.glow, T.snow, 0.55), { glow: 2.2, alpha: T.dark ? 0.75 : 0.9 });
  if (kind === 'peaks') { b.ridge(0.9, 0.36, 420, T.far, T.mist, b.h * 0.24); b.mistBand(0.86, 0.1, T.mist, 0.5); b.ridge(0.98, 0.36, 330, mid, T.mist, b.h * 0.2); b.mistBand(0.93, 0.09, T.mist, 0.6); b.ridge(1.04, 0.27, 260, near, mix3(T.mist, near, 0.45), b.h * 0.2, { sides: 0.85, pines: 13 * U }); }
  if (kind === 'forest') { b.ridge(0.88, 0.3, 380, T.far, T.mist, b.h * 0.2); b.ridge(0.95, 0.3, 300, mix3(T.far, T.near, 0.25), T.mist, b.h * 0.16, { pines: 12 * U }); b.mistBand(0.91, 0.08, T.mist, 0.7); b.ridge(1.02, 0.3, 240, mid, T.mist, b.h * 0.2, { sides: 0.8, pines: 20 * U }); for (const s of [0, 1]) for (let i = 0; i < 8; i++) { const d = rnd() * 0.13; b.pine(b.x0 + (s ? 1 - d : d) * b.w, Y(1.01), range(0.12, 0.3) * b.h * (1 - d * 3), near, 0.95); } }
  if (kind === 'sea') { sun(); b.ridge(0.84, 0.2, 200, T.far, T.mist, b.h * 0.1, { sides: 1 }); water(b, 0.83, T); b.ridge(0.97, 0.26, 170, mid, T.mist, b.h * 0.16, { sides: 1.12 }); ship(b, at(range(0.4, 0.5)), Y(0.9), 84 * U, mid, 0.95); b.mistBand(0.84, 0.05, T.mist, 0.6); }
  if (kind === 'edo') { sun(); b.ridge(0.9, 0.34, 420, T.far, T.mist, b.h * 0.22); b.mistBand(0.88, 0.1, T.mist, 0.6); const c1 = mix3(T.far, T.near, 0.3); pagoda(b, at(0.075), Y(1), 62 * U, 5, c1, 0.95); pagoda(b, at(0.94), Y(1), 46 * U, 4, c1, 0.95); for (let i = 0; i < 17; i++) { const u = (i + rnd() * 0.6) / 16.5, s = Math.abs(2 * u - 1), w = range(52, 88) * U, y = Y(1.02 - 0.085 * s - rnd() * 0.02); b.poly([[at(u) - w * 0.42, y], [at(u) + w * 0.42, y], [at(u) + w * 0.42, Y(1)], [at(u) - w * 0.42, Y(1)]], mid, 1); roof(b, at(u), y, w, w * 0.32, mid, 1); } }
  if (kind === 'rocks') { sun(); rocks(b, 0.92, 0.26, T.far, T.mist, 0.6); b.mistBand(0.88, 0.1, T.mist, 0.5); rocks(b, 1.0, 0.36, mid, T.mist, 0.85); b.ridge(1.05, 0.14, 300, near, mix3(T.mist, near, 0.4), b.h * 0.2, { sides: 0.6 }); }
  if (kind === 'harbor') { b.disc(b.x0 + 0.335 * b.w, Y(0.57), 26 * U, T.snow, { glow: 1.8, alpha: 0.75 }); b.ridge(0.86, 0.2, 380, T.far, T.mist, b.h * 0.16); const c1 = mix3(T.far, T.near, 0.22); for (let u = 0; u < 1; u += 0.018 + rnd() * 0.016) { const s = Math.abs(2 * u - 1), h = (0.05 + 0.2 * s * s * (0.45 + rnd()) + rnd() * 0.02) * b.h, w = range(16, 32) * U, x = b.x0 + u * b.w; b.poly([[x, Y(0.9) - h], [x + w, Y(0.9) - h], [x + w, Y(0.9)], [x, Y(0.9)]], c1, 0.92); if (T.dark) for (let k = 0; k < h / 34; k++) if (rnd() < 0.6) { const wx = x + 4 + rnd() * (w - 10), wy = Y(0.9) - h + 7 + rnd() * (h - 14); b.poly([[wx, wy], [wx + 2.6, wy], [wx + 2.6, wy + 3.4], [wx, wy + 3.4]], T.glow, 0.75); } } wheel(b, at(0.27), Y(0.9) - 58 * U, 44 * U, mid, 0.85); water(b, 0.9, T); b.mistBand(0.9, 0.06, T.mist, 0.75); }
  if (kind === 'torii') { sun(); b.ridge(0.88, 0.32, 420, T.far, T.mist, b.h * 0.2); b.mistBand(0.86, 0.1, T.mist, 0.6); water(b, 0.88, T); b.ridge(0.99, 0.22, 240, mid, T.mist, b.h * 0.2, { sides: 1.05, pines: 14 * U }); torii(b, at(0.17), Y(0.965), 84 * U, near, 0.92); specks(b, 34, mix3(T.glow, T.dark ? T.snow : hslOf(T), T.dark ? 0.35 : 0.5), 6.5 * U, 0.8); }
  if (kind === 'dunes') { const r = 32 * U; b.disc(b.x0 + 0.335 * b.w, Y(0.57), r, T.snow, { glow: 1.6, alpha: 0.85, bite: [r * 0.42 * (flip ? 1 : -1), -r * 0.16, 0.92] }); b.ridge(0.9, 0.2, 460, mix3(T.far, T.mist, 0.3), T.mist, b.h * 0.16); dunes(b, 0.88, 0.12, T.far, T.mist); dunes(b, 0.95, 0.13, mix3(T.far, T.near, 0.25), T.mist); dunes(b, 1.02, 0.14, mid, mix3(T.mist, mid, 0.3)); }
}
const hslOf = T => T.near;
function rocks(b, base, height, color, mist, sides) {   // tall, flat-topped stone towers, as on a dry plain
  const { range, rnd, n2 } = b.m, s = range(0, 99), t = [];
  for (let i = 0; i < 13; i++) { const u = (i + rnd() * 0.8) / 12.5; t.push([u * b.w, range(0.018, 0.045) * b.w, (range(0.35, 1) * Math.pow(Math.abs(2 * u - 1), 1.1) * sides + (1 - sides) * range(0.1, 0.5)) * height * b.h, range(0.25, 0.6)]); }
  b.shape(x => { let h = n2(s + x / 90, 3) * 0.05 * b.h; for (const [c, w, H, k] of t) { const d = Math.abs(x - c) / w; h = Math.max(h, H * (ease(1.45, 0.75, d) * (1 - k * 0.25) + ease(0.72, 0.6, d) * k * 0.25) + n2(s + x / 7, c) * 5); } return base * b.h - h; }, color, mist, b.h * 0.3, { rough: 0.16 });
}
function dunes(b, base, amp, color, mist) { const { range } = b.m, p = range(0, 6), q = range(0, 6), f = range(1.1, 1.8); b.shape(x => { const u = x / b.w; return base * b.h - amp * b.h * (0.55 * Math.pow(0.5 + 0.5 * Math.sin(u * 6.28 * f + p), 1.6) + 0.35 * Math.pow(0.5 + 0.5 * Math.sin(u * 6.28 * f * 2.1 + q), 2)); }, color, mist, b.h * 0.24, { rough: 0.03 }); }
