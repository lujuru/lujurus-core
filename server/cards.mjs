// Alert cards: small PNG images in HQ's look (light studio theme, Schibsted Grotesk and IBM Plex Mono),
// drawn with plain Node (no packages): a tiny canvas with anti-aliased shapes, pre-rendered glyphs from
// assets/fonts.bin, and a PNG encoder. Cards never contain links, contract addresses or the HQ name.
import { writeJpeg } from './pictures.mjs';
import { paint, pick, theme, maker, hex } from './scene.mjs';
import { GLASS, load, cover, artTheme, soften } from './art.mjs';
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const S = 2;   // everything is drawn at 2× for sharp text on phones
const here = path.dirname(fileURLToPath(import.meta.url));
let FONT = null, GLYPHS = null;
function fonts() {
  if (!FONT) { FONT = JSON.parse(fs.readFileSync(path.join(here, 'assets/fonts.json'), 'utf8')); GLYPHS = zlib.inflateSync(fs.readFileSync(path.join(here, 'assets/fonts.bin'))); }
  return FONT;
}
export const C = {
  bg1: '#f9fcff', bg2: '#e6f0fd', card: '#ffffff', line: '#d7e3f2', ink: '#102444', ink2: '#405671', ink3: '#5d7190', up: '#027756', down: '#bd3549', amb: '#075abe',
  upSoft: '#e3f5ee', downSoft: '#fbe9ec', ambSoft: '#e6f1ff', paper: '#f2b84b', paperInk: '#1b1203', track: '#edf3fb',
  lane: { main: '#2f6fdb', runner: '#0c8f86', revival: '#b0457f', early: '#7c5ce0', momentum: '#e07a2c', random: '#8494ab' },
};
const rgb = h => { const n = parseInt(h.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
const clamp = (v, a, b) => v < a ? a : v > b ? b : v, hexless = h => rgb(h);

// The fonts hold plain Latin letters only: straighten quotes, drop accents and emoji, mark the rest with a question mark.
export const clean = s => String(s ?? '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/↗/g, '').replace(/[\p{Extended_Pictographic}\u200b-\u200f\ufe0f\u{1f1e6}-\u{1f1ff}\u{1f3fb}-\u{1f3ff}]/gu, '').replace(/[À-ɏ]/g, ch => ch.normalize('NFD')[0]).replace(/\s+/g, ' ');

// What to call a coin on a card: its symbol, or its name or address when the fonts cannot draw the symbol.
export const coinLabel = p => [p.symbol, p.name].find(x => x && /[A-Za-z0-9]/.test(clean(x)) && !/[^\x20-\x7e·−→•≥…×]/.test(clean(x).trim())) || (p.token ? p.token.slice(0, 6) + '…' : '?');

// Orders instead of pictures, for drawing.mjs.
let later = false; const FN = {}, bars = new WeakMap();
export const setLater = on => { later = on; };
export const now = (name, args) => FN[name](...args);
const card = (name, fn) => { FN[name] = fn; return (...args) => { if (!later) return fn(...args); const o = { later: name, args }; if (name === 'sheet') specs.set(o, said(args[0])); return o; }; };
export class Card {
  constructor(w, h) { this.down = 0; this.w = w; this.h = h; this.W = w * S; this.H = h * S; this.px = new Uint8Array(this.W * this.H * 3).fill(255); }
  blend(i, c, a) { if (a <= 0) return; if (a > 1) a = 1; const p = this.px, o = i * 3; p[o] += (c[0] - p[o]) * a; p[o + 1] += (c[1] - p[o + 1]) * a; p[o + 2] += (c[2] - p[o + 2]) * a; }
  gradient(c1, c2) {
    const a = rgb(c1), b = rgb(c2);
    for (let y = 0; y < this.H; y++) for (let x = 0; x < this.W; x++) {
      const t = clamp((x / this.W) * 0.35 + (y / this.H) * 0.65, 0, 1), o = (y * this.W + x) * 3;
      this.px[o] = a[0] + (b[0] - a[0]) * t; this.px[o + 1] = a[1] + (b[1] - a[1]) * t; this.px[o + 2] = a[2] + (b[2] - a[2]) * t;
    }
  }
  /* ----- the landscape and its frame (John's sample cards, Dec 28; scene.mjs paints it) -----
     Card colors are named after the light design. On a dark card, tone() swaps each for its dark partner. */
  tone(h) { return this.swap?.[h] || h; }
  // top: how far the open landscape reaches. foot: how much landscape shows along the bottom. Between them lies the glass panel.
  scene(top, foot, panel, { clear = false, choice = pick() } = {}) {   // clear: see-through glass over a painted scene, for profit cards only
    if (choice.kind === 'art') { const img = load(choice.mood); if (img) return this.artScene(img, panel, clear); choice = pick(Math.random, true); }
    const T = this.T = theme(choice.kind, choice.mood), m = maker(choice.seed), W = this.w, H = this.h, f = T.foot, dark = T.dark, box = (a, b, c, d) => [a * S, b * S, c * S, d * S];
    if (dark) this.swap = { [C.ink]: T.text, [C.ink2]: T.textSoft, [C.ink3]: hex(rgb(T.textSoft).map(v => v * 0.86)), [C.line]: T.line, [C.up]: T.up, [C.down]: T.down, [C.amb]: hex(T.edge.map(v => v + (255 - v) * 0.35)), [C.upSoft]: '#12402f', [C.downSoft]: '#4a1f2b', [C.ambSoft]: T.badge, [C.track]: T.badge, '#ffffff': hex(T.panel), '#b07a00': '#ffc95f',
      '#e9f6f0': '#12402f', '#0a6b4c': '#6ff0bb', '#fff4e0': '#4a3510', '#8a5300': '#ffd58a', '#fde9ec': '#4a1f2b', '#a3203a': '#ffa3ab', '#eef1f6': T.badge, '#44536a': T.textSoft };
    else this.swap = { [C.ink]: T.ink, [C.ink2]: T.soft, [C.line]: T.line, [C.amb]: T.chipText, [C.ambSoft]: T.chip };
    this.fill(0, H, T.page, T.page);
    const cut = dark ? H - 16 : H - foot;   // the light card has an inner sheet that ends above the bottom landscape
    paint(this, dark ? box(16, H - foot - 12, W - 16, H - 16) : box(10, H - foot - 26, W - 10, H - 10), f, choice.kind, m, { low: true });
    this.fill(16, H - foot - 12, dark ? T.near : T.skyLow, dark ? f.skyTop : T.skyLow, 16, top - 12);
    if (dark) for (let y = (H - foot - 12) * S; y < (H - foot + 30) * S; y++) for (let x = 16 * S, t = (y / S - H + foot + 12) / 42, a = 1 - t * t * (3 - 2 * t); x < this.W - 16 * S; x++) this.blend(y * this.W + x, f.skyTop, a);
    else this.sheetEdge(16, cut, 22);
    paint(this, box(16, 16, W - 16, top + 14), T, choice.kind, m);
    this.melt(top - 26, top + 14, dark ? T.near : T.skyLow);
    this.ring(16, 16, W - 32, (dark ? H - 16 : cut) - 16, 22, T.band, 10, 10, W - 20, dark ? H - 20 : cut - 36);
    this.ring(10, 10, W - 20, H - 20, 26, T.page, 0, 0, W, H);
    this.panel(...panel, 20);
    return T;
  }
  // One of John's painted scenes over the whole card, darker behind the text at the top and bottom, with a dark panel in the middle: clear glass on profit cards, nearly solid on all others (John, Dec 31).
  artScene(img, [x, y, w, h], clear) {
    const T = this.T = { ...artTheme(img), clear }, W = this.W, H = this.H, box = hex(T.panel);
    this.swap = { [C.ink]: T.text, [C.ink2]: T.textSoft, [C.ink3]: '#dfe4ec', [C.line]: T.line, [C.up]: T.up, [C.down]: T.down, [C.amb]: '#a9d2ff', [C.upSoft]: '#12402f', [C.downSoft]: '#4a1f2b', [C.ambSoft]: T.badge, [C.track]: T.badge, '#ffffff': box, '#b07a00': '#ffc95f',
      '#e9f6f0': '#12402f', '#0a6b4c': '#6ff0bb', '#0a5a41': '#6ff0bb', '#fff4e0': '#4a3510', '#8a5300': '#ffd58a', '#fde9ec': '#4a1f2b', '#a3203a': '#ffa3ab', '#eef1f6': T.badge, '#eef4fc': T.badge, '#44536a': T.textSoft };
    cover(this.px, W, H, img);
    const a = y * S, b = (y + h) * S;
    for (let j = 0; j < H; j++) { const t = j / a, k = t < 0.92 ? 0.47 - 0.27 * t / 0.92 : t < 1.12 ? 0.2 * (1.12 - t) / 0.2 : j > b ? 0.47 * (j - b) / (H - b) : 0; if (k) for (let i = j * W, e = i + W; i < e; i++) this.blend(i, [0, 0, 0], k); }
    if (!clear) { this.panel(x, y, w, h, 20); return T; }   // logs, research and the rest: the same nearly solid panel as on a drawn landscape
    this.calm(x, y, x + w, y + h);
    const X = x * S, w2 = w * S, h2 = b - a, R = 20 * S, under = new Float32Array(w2 * h2 * 3);
    for (let j = 0; j < h2; j++) for (let i = 0, o = ((a + j) * W + X) * 3; i < w2 * 3; i++) under[j * w2 * 3 + i] = this.px[o + i];
    soften(under, w2, h2, 5, 3);
    for (let j = 0; j < h2; j++) for (let i = 0; i < w2; i++) {
      const d = Math.hypot(Math.max(R - i - 0.5, 0, i + 0.5 - (w2 - R)), Math.max(R - j - 0.5, 0, j + 0.5 - (h2 - R))) - R, inside = clamp(0.5 - d, 0, 1); if (!inside) continue;
      const near = Math.min(i + 0.5, w2 - i - 0.5, j + 0.5, h2 - j - 0.5, d > -R ? -d : 1e9), rim = clamp(S - near + 0.5, 0, 1) * 0.32, o = (j * w2 + i) * 3, k = 1 - GLASS;
      this.blend((a + j) * W + X + i, [0, 1, 2].map(c => { const v = under[o + c] * k; return v + (255 - v) * rim; }), inside);
    }
    return T;
  }
  // Plain rows from one color to another, between two heights.
  fill(y0, y1, a, b, x0 = 0, from = y0) { const X0 = x0 * S, X1 = this.W - X0; for (let y = Math.max(0, Math.round(Math.min(from, y1) * S)); y < Math.min(this.H, Math.round(y1 * S)); y++) { const t = clamp((y / S - from) / (y1 - from || 1), 0, 1), c = [0, 1, 2].map(k => a[k] + (b[k] - a[k]) * t); for (let x = X0; x < X1; x++) { const o = (y * this.W + x) * 3, d = ((x * 7 + y * 13) % 5) / 5 - 0.4; this.px[o] = c[0] + d; this.px[o + 1] = c[1] + d; this.px[o + 2] = c[2] + d; } } }
  // Keeps the sky calm behind text, so it can be read on any landscape: large areas that are too light (or too dark) move toward the
  // sky's own color. It works on averages over small blocks, so windows, stars and edges stay sharp and nothing shows a box.
  calm(x0, y0, x1, y1) {
    const night = this.T.night, want = this.T.art ? 0.3 : night ? 0.12 : this.T.dark ? 0.25 : 0.44, to = night ? this.T.skyMid.map(v => v * 0.8) : [255, 255, 255], B = 24, F = 26 * S, X0 = x0 * S, Y0 = y0 * S, X1 = x1 * S, Y1 = y1 * S, nx = Math.ceil((X1 - X0) / B) + 1, ny = Math.ceil((Y1 - Y0) / B) + 1, A = new Float32Array(nx * ny);
    const q = v => (v / 255) ** 2.2, L = c => 0.2126 * q(c[0]) + 0.7152 * q(c[1]) + 0.0722 * q(c[2]), end = L(to);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      let r = 0, g = 0, b = 0, n = 0; for (let dy = -10; dy <= 10; dy += 5) for (let dx = -10; dx <= 10; dx += 5) { const px = clamp(X0 + i * B + dx, 0, this.W - 1), py = clamp(Y0 + j * B + dy, 0, this.H - 1), o = (py * this.W + px) * 3; r += this.px[o]; g += this.px[o + 1]; b += this.px[o + 2]; n++; }
      const l = L([r / n, g / n, b / n]), off = night ? l - want : want - l; A[j * nx + i] = off > 0 ? Math.min(0.8, off / Math.max(0.01, Math.abs(l - end))) : 0;
    }
    const keep = this.keep || [];
    for (let py = Y0; py < Y1; py++) for (let px = X0; px < X1; px++) {
      const u = (px - X0) / B, v = (py - Y0) / B, i = u | 0, j = v | 0, fx = u - i, fy = v - j, k = j * nx + i, a = (A[k] * (1 - fx) + A[k + 1] * fx) * (1 - fy) + (A[k + nx] * (1 - fx) + A[k + nx + 1] * fx) * fy; if (a < 0.01) continue;
      let m = clamp(Math.min(px - X0, X1 - px, py - Y0, Y1 - py) / F, 0, 1); for (const [cx, cy, r] of keep) m *= clamp((Math.hypot(px - cx, py - cy) - r) / 24, 0, 1);
      if (m > 0) this.blend(py * this.W + px, to, a * m);
    }
  }
  melt(y0, y1, color) { for (let y = Math.round(y0 * S); y < y1 * S; y++) { const t = (y / S - y0) / (y1 - y0), a = t * t * (3 - 2 * t); for (let x = 16 * S; x < this.W - 16 * S; x++) this.blend(y * this.W + x, color, a); } }
  // Colors everything outside a rounded rectangle, inside a larger plain one: the frame and its corners.
  ring(x, y, w, h, r, color, X, Y, W, H) {
    for (let py = Math.round(Y * S); py < (Y + H) * S; py++) for (let px = Math.round(X * S); px < (X + W) * S; px++) {
      const cx = (px + 0.5) / S, cy = (py + 0.5) / S; if (cx > x + r && cx < x + w - r && cy > y && cy < y + h) { px = Math.floor((x + w - r) * S) - 1; continue; }
      const d = Math.hypot(Math.max(x + r - cx, 0, cx - (x + w - r)), Math.max(y + r - cy, 0, cy - (y + h - r))) - r; this.blend(py * this.W + px, color, clamp(d * S + 0.5, 0, 1));
    }
  }
  // The light card's inner sheet: rounded lower corners over the bottom landscape.
  sheetEdge(x, y, r) { const c = this.T.skyLow; for (let py = Math.round((y - r - 6) * S); py < y * S; py++) for (let px = x * S; px < this.W - x * S; px++) { const cx = (px + 0.5) / S, cy = (py + 0.5) / S, d = Math.hypot(Math.max(x + r - cx, 0, cx - (this.w - x - r)), Math.max(0, cy - (y - r))) - r; this.blend(py * this.W + px, c, clamp(0.5 - d * S, 0, 1)); } }
  // Glass: a soft shadow, a slow shift of color, light along the rim.
  panel(x, y, w, h, r) {
    const T = this.T, X = x * S, Y = y * S, W = w * S, H = h * S, R = r * S, m = maker(7 + Math.floor(Math.random() * 1e6)), sh = T.dark ? T.page : hexless(T.soft), glow = 26 * S;
    for (let py = Math.max(0, Math.floor(Y - 20)); py < Math.min(this.H, Y + H + 24); py++) for (let px = Math.max(0, Math.floor(X - 20)); px < Math.min(this.W, X + W + 20); px++) {
      const cx = px + 0.5, cy = py + 0.5, d = Math.hypot(Math.max(X + R - cx, 0, cx - (X + W - R)), Math.max(Y + R - cy, 0, cy - (Y + H - R))) - R, i = py * this.W + px;
      if (d > 0.5) { const e = Math.hypot(Math.max(X + R - cx, 0, cx - (X + W - R)), Math.max(Y + R - cy + 6, 0, cy - 6 - (Y + H - R))) - R; if (e < 18) this.blend(i, sh, (T.dark ? 0.32 : 0.16) * (1 - Math.max(0, e) / 18) ** 2); if (d > 1) continue; }
      const inside = clamp(0.5 - d, 0, 1), t = (cy - Y) / H, near = Math.min(cx - X, X + W - cx, cy - Y, Y + H - cy, Math.max(0, -d) + (d > -R ? 0 : 1e9)), n = T.dark ? (m.n2(px / 210, py / 150) - 0.5) * 0.3 : 0, rim = clamp((S * 1.15 - near) + 0.5, 0, 1), soft = near < glow ? (1 - near / glow) ** 2 * (T.dark ? 0.2 : 0.1) * (1.25 - t * 0.7) : 0, c = [0, 0, 0];
      for (let k = 0; k < 3; k++) { let v = T.panel[k] + (T.panelDeep[k] - T.panel[k]) * clamp(t + n, 0, 1); v += (T.edge[k] - v) * soft; v += (T.edge[k] - v) * rim * (T.dark ? 0.85 - t * 0.35 : 0.9); c[k] = v + ((px * 7 + py * 13) % 5) / 5 - 0.4; }
      this.blend(i, c, inside * (T.dark ? 0.95 : 0.96));
    }
  }
  // Rounded rectangle with soft edges; optional border.
  rect(x, y, w, h, r, color, { border = null, alpha = 1 } = {}) {
    x *= S; y = (y + this.down) * S; w *= S; h *= S; r *= S;
    const c = rgb(this.tone(color)), bc = border && rgb(this.tone(border));
    const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.ceil(x + w), y1 = Math.ceil(y + h);
    for (let py = Math.max(0, y0); py < Math.min(this.H, y1); py++) for (let px = Math.max(0, x0); px < Math.min(this.W, x1); px++) {
      const cx = px + 0.5, cy = py + 0.5;
      const dx = Math.max(x + r - cx, 0, cx - (x + w - r)), dy = Math.max(y + r - cy, 0, cy - (y + h - r));
      const d = Math.hypot(dx, dy) - r;   // signed distance to the edge (negative inside)
      const inside = clamp(0.5 - d, 0, 1);
      if (inside <= 0) continue;
      const edge = Math.min(cx - x, x + w - cx, cy - y, y + h - cy);
      const i = py * this.W + px;
      if (bc && (d > -S * 1.2 || (dx === 0 && dy === 0 && edge < S))) this.blend(i, bc, inside * alpha);
      else this.blend(i, c, inside * alpha);
    }
  }
  circle(cx, cy, r, color, alpha = 1) {
    cx *= S; cy = (cy + this.down) * S; r *= S; const c = rgb(this.tone(color));
    for (let y = Math.floor(cy - r - 1); y <= cy + r + 1; y++) for (let x = Math.floor(cx - r - 1); x <= cx + r + 1; x++) {
      if (x < 0 || y < 0 || x >= this.W || y >= this.H) continue;
      this.blend(y * this.W + x, c, clamp(r - Math.hypot(x + 0.5 - cx, y + 0.5 - cy) + 0.5, 0, 1) * alpha);
    }
  }
  // Thick anti-aliased polyline. pts in 1× units.
  line(pts, color, width = 2, alpha = 1) {
    const c = rgb(this.tone(color)), hw = width * S / 2;
    for (let k = 1; k < pts.length; k++) {
      const ax = pts[k - 1][0] * S, ay = (pts[k - 1][1] + this.down) * S, bx = pts[k][0] * S, by = (pts[k][1] + this.down) * S;
      const minx = Math.floor(Math.min(ax, bx) - hw - 1), maxx = Math.ceil(Math.max(ax, bx) + hw + 1), miny = Math.floor(Math.min(ay, by) - hw - 1), maxy = Math.ceil(Math.max(ay, by) + hw + 1);
      const vx = bx - ax, vy = by - ay, len2 = vx * vx + vy * vy || 1;
      for (let y = Math.max(0, miny); y <= Math.min(this.H - 1, maxy); y++) for (let x = Math.max(0, minx); x <= Math.min(this.W - 1, maxx); x++) {
        const px = x + 0.5, py = y + 0.5, t = clamp(((px - ax) * vx + (py - ay) * vy) / len2, 0, 1);
        const d = Math.hypot(px - (ax + t * vx), py - (ay + t * vy));
        const a = clamp(hw - d + 0.5, 0, 1);
        if (a > 0) { const i = y * this.W + x, o = i * 3; const cur = this._mark && this._mark[i] || 0; if (a > cur) { this.blend(i, c, (a - cur) / (1 - cur || 1) * alpha); if (this._mark) this._mark[i] = a; } }
      }
    }
  }
  path(pts, color, width) { this._mark = new Float32Array(this.W * this.H); this.line(pts, color, width); this._mark = null; }
  // Area under a line, faded.
  area(pts, baseY, color, alpha = 0.12) {
    const c = rgb(this.tone(color)); pts = pts.map(([x, y]) => [x, y + this.down]); baseY += this.down;
    for (let k = 1; k < pts.length; k++) {
      const [ax, ay] = pts[k - 1], [bx, by] = pts[k];
      for (let x = Math.floor(ax * S); x < Math.ceil(bx * S); x++) {
        const t = clamp((x / S - ax) / (bx - ax || 1), 0, 1), top = (ay + (by - ay) * t) * S;
        for (let y = Math.max(0, Math.floor(top)); y < Math.min(this.H, baseY * S); y++) this.blend(y * this.W + x, c, alpha * (1 - (y - top) / (baseY * S - top + 1)) * clamp(y + 1 - top, 0, 1));
      }
    }
  }
  measure(font, text, spacing = 0) {
    const f = fonts()[font]; let w = 0;
    text = clean(text);
    for (const ch of text) { const g = f.g[ch] || f.g['?']; w += g[0] + spacing * S; }
    return (w - (text.length ? spacing * S : 0)) / S;
  }
  fit(font, text, max, spacing = 0) {
    text = clean(text);
    if (this.measure(font, text, spacing) <= max) return text;
    while (text.length > 1 && this.measure(font, text + '…', spacing) > max) text = text.slice(0, -1);
    return text.trimEnd() + '…';
  }
  // A round picture { w, h, rgba } at x, y, averaged down to size.
  picture(img, x, y, size) {
    const n = Math.round(size * S), side = Math.min(img.w, img.h), ox = (img.w - side) >> 1, oy = (img.h - side) >> 1, X = Math.round(x * S), Y = Math.round((y + this.down) * S);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const cover = clamp(n / 2 - Math.hypot(i + 0.5 - n / 2, j + 0.5 - n / 2) + 0.5, 0, 1); if (!cover || X + i >= this.W || Y + j >= this.H) continue;
      const x0 = Math.floor(i / n * side), x1 = Math.max(x0 + 1, Math.floor((i + 1) / n * side)), y0 = Math.floor(j / n * side), y1 = Math.max(y0 + 1, Math.floor((j + 1) / n * side));
      let r = 0, g = 0, b = 0, a = 0;
      for (let v = y0; v < y1; v++) for (let u = x0; u < x1; u++) { const o = ((v + oy) * img.w + u + ox) * 4, k = img.rgba[o + 3]; r += img.rgba[o] * k; g += img.rgba[o + 1] * k; b += img.rgba[o + 2] * k; a += k; }
      if (a) this.blend((Y + j) * this.W + X + i, [r / a, g / a, b / a], cover * a / ((x1 - x0) * (y1 - y0) * 255));
    }
  }
  // A soft dark edge under light text, so it reads on any scene.
  shadow(f, text, pen, top, spacing) {
    const P = 14, gs = []; let q = pen, bottom = 0;
    for (const ch of text) { const g = f.g[ch] || f.g['?']; gs.push([Math.round(q + g[1]), Math.round(top + g[2]), g]); bottom = Math.max(bottom, g[2] + g[4]); q += g[0] + spacing * S; }
    const X = Math.floor(pen) - P, Y = Math.floor(top) - P, w = Math.ceil(q - pen) + P * 2 + 4, h = Math.ceil(bottom) + P * 2 + 2, m = new Float32Array(w * h);
    for (const [gx, gy, [, , , gw, gh, off]] of gs) for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) { const k = (gy + j + 2 - Y) * w + gx + i - X; if (k >= 0 && k < m.length) m[k] = Math.max(m[k], GLYPHS[off + j * gw + i] / 255); }
    soften(m, w, h, 3);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const a = m[j * w + i], xx = X + i, yy = Y + j; if (a > 0.004 && xx >= 0 && xx < this.W && yy >= 0 && yy < this.H) this.blend(yy * this.W + xx, [0, 0, 0], Math.min(0.75, a * 1.15)); }
  }
  // Text with its top at y (1× units). align: left, right, center.
  text(font, text, x, y, color, { spacing = 0, align = 'left', max = null } = {}) {
    const f = fonts()[font], c = rgb(this.tone(color));
    text = max ? this.fit(font, text, max, spacing) : clean(text);
    let w = this.measure(font, text, spacing);
    let pen = (align === 'right' ? x - w : align === 'center' ? x - w / 2 : x) * S;
    const top = (y + this.down) * S;
    if (this.T?.clear && c[0] + c[1] + c[2] > 380) this.shadow(f, text, pen, top, spacing);
    for (const ch of text) {
      const g = f.g[ch] || f.g['?'];
      const [adv, bx, by, gw, gh, off] = g;
      const ox = Math.round(pen + bx), oy = Math.round(top + by);
      for (let j = 0; j < gh; j++) { const yy = oy + j; if (yy < 0 || yy >= this.H) continue;
        for (let i = 0; i < gw; i++) { const xx = ox + i; if (xx < 0 || xx >= this.W) continue; const a = GLYPHS[off + j * gw + i]; if (a) this.blend(yy * this.W + xx, c, a / 255); } }
      pen += adv + spacing * S;
    }
    return w;
  }
  png() {
    if (this.T) { const out = writeJpeg(this.px, this.W, this.H, 90); bars.set(out, this.T.bar); return out; }   // a landscape as PNG is ten times bigger
    const W = this.W, H = this.H, raw = Buffer.alloc((W * 3 + 1) * H);
    for (let y = 0; y < H; y++) { raw[y * (W * 3 + 1)] = 0; Buffer.from(this.px.buffer, y * W * 3, W * 3).copy(raw, y * (W * 3 + 1) + 1); }
    const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); };
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
  }
}
const CRC = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
function crc32(b) { let c = -1; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; }

/* ---------- formatting ---------- */
export const money = (n, d) => n == null || !isFinite(n) ? '--' : (n < 0 ? '−$' : '$') + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: d ?? (Math.abs(n) < 1000 ? 2 : 0), maximumFractionDigits: d ?? (Math.abs(n) < 1000 ? 2 : 0) });
export const signed = n => n == null || !isFinite(n) ? '--' : (n >= 0 ? '+' : '') + money(n);
export const pct = (n, d = 1) => n == null || !isFinite(n) ? '--' : (n >= 0 ? '+' : '−') + Math.abs(n).toFixed(d) + '%';
export const short = n => n == null || !isFinite(n) ? '--' : n >= 1e9 ? '$' + (n / 1e9).toFixed(2) + 'B' : n >= 1e6 ? '$' + (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? '$' + (n / 1e3).toFixed(n >= 1e5 ? 0 : 1) + 'k' : '$' + n.toFixed(0);
const dur = ms => { const m = Math.round(ms / 60e3); return m < 60 ? m + 'm' : m < 1440 ? Math.floor(m / 60) + 'h ' + (m % 60) + 'm' : Math.floor(m / 1440) + 'd ' + Math.floor(m % 1440 / 60) + 'h'; };
const stamp = t => new Date(t).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).toUpperCase() + ' ET';
const LANE = { main: 'Trade bot', runner: 'Runner', revival: 'Revival', early: 'Early', momentum: 'Momentum', random: 'Random' };

const SW = 640, IN = 36, IW = SW - IN * 2;   // phone-friendly cards: width, margin, inner width
function frame(w, h, lane, at, label) {
  const c = new Card(w, h + 170); c.scene(140, 56, [24, 128, w - 48, h - 24]); c.down = 116; c.h = h;
  // header: PAPER badge, lane, time
  const F = w < 900 ? 'mono13' : 'mono11', L = w < 900 ? IN : 44, bw = c.measure(F, 'PAPER', 1.6) + 22;
  c.rect(L, 40, bw, 28, 14, C.paper);
  c.text(F, 'PAPER', L + 11, w < 900 ? 45 : 47, C.paperInk, { spacing: 1.6 });
  let x = L + bw + 16;
  if (lane) { c.circle(x + 4, 54, 4.5, C.lane[lane] || C.ink3); x += 16; x += c.text(F, (LANE[lane] || lane).toUpperCase() , x, w < 900 ? 45 : 47, C.ink2, { spacing: 1.6 }) + 14; }
  if (label) c.text(F, label.toUpperCase(), x, w < 900 ? 45 : 47, C.ink3, { spacing: 1.6 });
  c.text(F, stamp(at), w - L, w < 900 ? 45 : 47, C.ink3, { spacing: 1, align: 'right' });
  return c;
}
function footer(c, text) { const L = c.w < 900 ? IN : 44; c.text('mono11', text.toUpperCase(), L, c.h - 52, C.ink3, { spacing: 1, max: c.w - L * 2 }); }

/* ---------- the cards ---------- */
// Coin cards: John's own design (his two sample pictures, Dec 28), light and dark. The bot and six facts sit on the sky, a glass
// panel holds the coin, its profit and Invested / Avg. entry / Current, and the bottom landscape says PAPER and the win rate.
export const coins = n => n == null || !isFinite(n) ? '--' : n >= 1e9 ? +(n / 1e9).toPrecision(4) + 'B' : n >= 1e6 ? +(n / 1e6).toPrecision(4) + 'M' : n >= 1e3 ? +(n / 1e3).toPrecision(4) + 'K' : String(+n.toPrecision(4));
const price = n => n == null || !isFinite(n) ? '--' : n > 0 && n < 1e-9 ? 'almost $0' : n >= 1 ? '$' + n.toFixed(4) : '$' + n.toPrecision(4);
const initial = t => (clean(t).match(/[A-Za-z0-9]/)?.[0] || '?').toUpperCase();
// facts: six [label, value, color]. extra: { logo, record: { wins, trades } }
function coinCard({ lane, at, state, pnl, percent, label, invested, entry, current, facts, extra = {} }) {
  const c = new Card(SW, 700), L = 44, R = SW - 45, name = LANE[lane] || lane || 'Paper', T = c.scene(318, 103, [28, 318, SW - 56, 267], { clear: true }), col = pnl > 0.004 ? T.up : pnl < -0.004 ? T.down : T.textSoft;
  c.calm(16, 16, SW - 16, 306); if (!T.dark) c.calm(SW / 2 + 60, 594, SW - 12, 690);
  // the bot, what happened, and when
  c.circle(73, 72, 29, T.dot); c.text('bold30', initial(name), 73, 54, T.dotText || '#fefefe', { align: 'center' });
  c.text('bold22', name, 118, 42, T.ink);
  if (T.art) c.text('bold16', state, 118, 76, T.ink); else { const cw = c.measure('bold16', state) + 20; c.rect(118, 74, cw, 28, 6, T.chip, { alpha: T.dark && !T.night ? 0.6 : 1 }); c.text('bold16', state, 128, 78, T.chipText); }
  const t = new Date(at), day = o => t.toLocaleString('en-US', { timeZone: 'America/New_York', ...o });
  c.text('sans16', day({ month: 'short', day: 'numeric', year: 'numeric' }), R, 46, T.soft, { align: 'right' }); c.text('sans16', day({ hour: 'numeric', minute: '2-digit' }) + ' ET', R, 78, T.soft, { align: 'right' });
  const cell = (k, y, l, v, color, a = T.soft, b = T.ink) => { const x = 28 + (SW - 56) / 6 * (2 * k + 1), max = (SW - 56) / 3 - 14; c.text('sans16', l, x, y, a, { align: 'center', max }); c.text('bold22', v, x, y + 25, color || b, { align: 'center', max }); };
  facts.forEach(([l, v, tone], i) => cell(i % 3, 140 + (i / 3 | 0) * 84, l, v, tone && T[tone]));
  // the panel
  const nm = label, nw = Math.min(330, c.measure('bold30', nm)), x0 = (SW - nw - 46) / 2;
  if (extra.logo) c.picture(extra.logo, x0, 336, 34); else { c.circle(x0 + 17, 353, 17, T.badge); c.text('bold16', initial(nm), x0 + 17, 343, T.badgeText, { align: 'center' }); }
  c.text('bold30', nm, x0 + 46, 335, T.text, { max: 331 });
  const big = signed(pnl), bw = c.measure('bold44', big), pt = percent == null || !isFinite(percent) ? null : Math.abs(percent).toFixed(2) + '%', pw = pt ? c.measure('bold22', pt) : 0, x1 = (SW - bw - (pt ? pw + 62 : 0)) / 2;
  c.text('bold44', big, x1, 392, col);
  if (pt) {
    const x = x1 + bw + 20, up = percent >= 0; c.text('sans20', '(', x, 407, T.textSoft); c.text('bold22', pt, x + 29, 406, T.text); c.text('sans20', ')', x + 34 + pw, 407, T.textSoft);
    for (let k = 0; k < 24; k++) { const w = 15 * (up ? k + 1 : 24 - k) / 24; c.rect(x + 17 - w / 2, 413 + k / 2, w, 1, 0, col); }
  }
  c.rect(29, 473, SW - 58, 1, 0, T.line); for (const k of [1, 2]) c.rect(28 + (SW - 56) / 3 * k, 473, 1, 111, 0, T.line);
  for (const [k, l, v] of [[0, 'Invested', invested], [1, 'Avg. entry', entry], [2, ...current]]) cell(k, 494, l, v, null, T.textSoft, T.text);
  // the bottom
  const r = extra.record, rate = r?.trades ? Math.round(r.wins / r.trades * 100) + '%' : null;
  c.text('bold44', 'PAPER', L - 3, 616, T.footText);
  c.text('sans16', rate ? 'Win rate' : 'Not real money', R, 614, T.footText, { align: 'right' });
  if (rate) c.text('bold22', `${rate} of ${r.trades} trades`, R, 639, T.footText, { align: 'right' });
  return c.png();
}
// Entry and current market cap from the same supply, so they always move exactly as much as the price did.
const cap = (p, px) => p.entry_mcap > 0 && p.entry_price > 0 && px > 0 ? short(p.entry_mcap * px / p.entry_price) : price(px), best = p => p.peak_price > 0 ? (p.peak_price / p.entry_price - 1) * 100 : null;
const tint = n => n > 0.05 ? 'good' : n < -0.05 ? 'bad' : null;

// side: buy | partial | sell. p: position row, e: { at, fill, quote, qty, usd, pnl, reasonText, fraction, logo, record }
export const tradeCard = card('tradeCard', drawTrade), positionCard = card('positionCard', drawPosition), dailyCard = card('dailyCard', drawDaily), signalCard = card('signalCard', drawSignal), sheet = card('sheet', drawSheet);
function drawTrade(side, p, e) {
  const at = e.at || Date.now(), cost = p.cost_usd, amount = side === 'add' ? p.remaining : side === 'buy' ? e.qty ?? p.qty : side === 'partial' ? (p.qty || 0) - (e.qty || 0) : p.qty;
  const value = side === 'buy' || side === 'add' ? (amount && e.quote ? amount * e.quote : e.usd ?? cost) : side === 'partial' ? amount * (e.fill || 0) : p.proceeds_usd;
  const pnl = side === 'sell' ? e.pnl ?? value - cost : side === 'partial' ? value + (e.usd || 0) - cost : value - cost, held = ['Held', dur(at - p.opened_at)], peak = best(p);
  const have = ['Coins', coins(amount)], stop = [p.tp1_done ? 'Trailing stop' : 'Stop', price(p.stop_price)], liq = ['Liquidity', short(side === 'buy' ? p.entry_liq : p.last_liq ?? p.entry_liq)], top = ['Highest', pct(peak), tint(peak)];
  const facts = side === 'buy' ? [['Worth now', money(value)], have, stop, liq, p.conviction ? ['First buy', money(p.first_usd)] : ['Score', e.score != null ? Math.round(e.score) + ' of 100' : '--'], ['Setup', e.setup && e.setup !== 'none' ? e.setup : 'None']]
    : side === 'add' ? [['Added', money(e.usd), 'good'], ['Buys', `${(p.adds || 0) + 1}`], held, ['Worth now', money(value)], stop, liq]
    : side === 'partial' ? [['Cashed out', money(e.usd), 'good'], ['Sold', Math.round(e.fraction * 100) + '% of it'], held, ['Still worth', money(value)], top, liq]
    : [['Got back', money(value)], held, ['Why', e.reasonText || 'closed'], have, top, liq];
  return coinCard({ lane: p.lane, at, state: side === 'buy' ? (p.conviction ? 'Conviction buy' : 'Bought') : side === 'add' ? 'Added more' : side === 'partial' ? 'Took profit' : 'Sold', pnl, percent: cost ? pnl / cost * 100 : null, label: coinLabel(p), invested: money(cost), entry: cap(p, p.entry_price),
    current: side === 'sell' ? ['Sold at', cap(p, e.fill)] : ['Current', cap(p, side === 'partial' ? e.fill : e.quote ?? p.entry_price)], facts, extra: e });
}
// One position. p: positionOut() row. extra: { logo, record }
function drawPosition(p, extra = {}, now = Date.now()) {
  const open = p.status === 'open', held = ['Held', dur((p.closed_at || now) - p.opened_at)], peak = best(p), top = ['Highest', pct(peak), tint(peak)], old = open && (!p.last_seen || now - p.last_seen > 5 * 60e3);
  const facts = open ? [['Worth now', money(p.value)], held, top, p.tp1_done && p.proceeds_usd > 0 ? ['Cashed out', money(p.proceeds_usd), 'good'] : ['Coins', coins(p.remaining)], [p.tp1_done ? 'Trailing stop' : 'Stop', price(p.stop_price)],
      old ? ['Price from', p.last_seen ? dur(now - p.last_seen) + ' ago' : 'the buy', 'bad'] : p.mood ? ['Hold check', p.mood[0].toUpperCase() + p.mood.slice(1), p.mood === 'strong' ? 'good' : p.mood === 'weak' ? 'bad' : null] : ['Liquidity', short(p.last_liq)]]
    : [['Got back', money(p.proceeds_usd)], held, ['Why', p.exitText || 'closed'], ['Coins', coins(p.qty)], top, ['Liquidity', short(p.last_liq)]];
  return coinCard({ lane: p.lane, at: now, state: open ? 'Open' : 'Sold', pnl: p.pnl, percent: p.pnlPct, label: coinLabel(p), invested: money(p.cost_usd), entry: cap(p, p.entry_price), current: [open ? 'Current' : 'Sold at', cap(p, p.last_price)], facts, extra });
}

// lanes: [{ id, name, equity, start, today, trades, winRate, open }], series: [[t, equity]] of the balance
function drawDaily({ at, lanes, series, title = 'Daily P&L', note, span = 'today' }) {
  const W = 900, H = 376 + 46 * lanes.length, c = frame(W, H, null, at, 'Paper desk');
  const main = lanes.find(l => l.id === 'main') || lanes[0];
  const today = lanes.reduce((a, l) => a + l.today, 0);
  c.text('mono13', title.toUpperCase(), 44, 96, C.ink3, { spacing: 2 });
  c.text('bold64', signed(today), 44, 118, today >= 0 ? C.up : C.down);
  c.text('sans16', (span === 'today' ? 'from trades closed today' : span) + (note ? ' · ' + note : ''), 44, 196, C.ink2, { max: 430 });
  // Balance chart, right side
  const cx = 500, cy = 96, cw = 356, ch = 120;
  c.text('mono11', 'BALANCE · ' + money(main.equity), cx, cy, C.ink3, { spacing: 1.4 });
  if (series && series.length > 1) {
    const vs = series.map(p => p[1]), lo = Math.min(...vs, main.start), hi = Math.max(...vs, main.start), span = hi - lo || 1;
    const t0 = series[0][0], t1 = series[series.length - 1][0];
    const pts = series.map(([t, v]) => [cx + (t - t0) / Math.max(1, t1 - t0) * cw, cy + 22 + (1 - (v - lo) / span) * (ch - 26)]);
    const by = cy + 22 + (1 - (main.start - lo) / span) * (ch - 26);
    for (let x = cx; x < cx + cw; x += 8) c.rect(x, by, 4, 1, 0, C.line);
    const col = main.equity >= main.start ? C.up : C.down;
    c.area(pts, cy + ch, col, 0.14); c.path(pts, col, 2.4); c.circle(pts[pts.length - 1][0], pts[pts.length - 1][1], 4.5, col);
  } else c.text('sans14', 'Chart fills in as the desk records equity.', cx, cy + 40, C.ink3);
  // the numbers
  const y0 = 252, cols = [44, 250, 420, 590, 720];
  c.rect(44, y0 - 10, W - 88, 1, 0, C.line);
  ['', 'Balance', span === 'today' ? 'Today' : 'P&L', 'Trades', 'Win rate'].forEach((h, i) => c.text('mono11', h.toUpperCase(), i ? cols[i] + 120 : cols[i], y0, C.ink3, { spacing: 1.4, align: i ? 'right' : 'left' }));
  lanes.forEach((l, k) => {
    const y = y0 + 30 + k * 46;
    c.rect(44, y - 12, W - 88, 1, 0, C.line);
    c.circle(52, y + 12, 5, C.lane[l.id] || C.ink3);
    c.text('bold22', l.name, 66, y, C.ink);
    c.text('sans20', money(l.equity), cols[1] + 120, y + 2, C.ink, { align: 'right' });
    c.text('sans20', signed(l.today), cols[2] + 120, y + 2, l.today > 0 ? C.up : l.today < 0 ? C.down : C.ink2, { align: 'right' });
    c.text('sans20', String(l.trades), cols[3] + 120, y + 2, C.ink, { align: 'right' });
    c.text('sans20', l.winRate == null ? '--' : Math.round(l.winRate * 100) + '%', cols[4] + 120, y + 2, C.ink, { align: 'right' });
  });
  footer(c, 'Simulated paper results');
  return c.png();
}

// The Analyst's reasoning, step by step, for a BUY signal.
function drawSignal(d, steps) {
  const W = 900, H = 120 + 70 + steps.length * 46 + 70, c = frame(W, H, null, d.at, 'Buy signal');
  c.text('bold44', c.fit('bold44', coinLabel(d), 440), 44, 92, C.ink);
  c.text('bold44', String(Math.round(d.score)), W - 44, 92, C.up, { align: 'right' });
  c.text('mono11', 'SCORE', W - 44 - c.measure('bold44', String(Math.round(d.score))) - 12, 112, C.ink3, { spacing: 1.4, align: 'right' });
  c.text('sans16', `${short(d.mcap)} market cap · ${d.setup || 'no'} setup`, 44, 148, C.ink2);
  steps.forEach((s, i) => {
    const y = 196 + i * 46, col = s.state === 'ok' ? C.up : s.state === 'fail' ? C.down : '#b07a00';
    c.circle(56, y + 11, 11, '#ffffff'); c.rect(45, y, 22, 22, 11, '#ffffff', { border: col });
    c.text('mono11', String(i + 1), 56, y + 4, col, { align: 'center' });
    c.text('bold16', s.name, 80, y + 1, C.ink);
    c.text('sans14', s.text, 190, y + 3, C.ink2, { max: W - 234 });
  });
  footer(c, 'Paper desk analysis · not financial advice');
  return c.png();
}

/* ---------- sheets: every other message, in HQ's report layout ----------
   640 wide, so text stays readable on a phone. A long sheet becomes several pictures, because Discord shrinks tall ones.
   Blocks: { head } { text, color, font } { list } { facts: [[label, value, color]] } { rows: [[left, right, color, note]] }
   { steps: [{ state, name, text }] } { bars: [[value or null]] } { trades: [{ side, usd, when, note }] } { report: { logo, score, name, label, rug } } { rule } */
const PAGE = 560, ART = 158;   // the open landscape above a sheet's text
const TONE = { ok: C.up, fail: C.down, warn: '#b07a00', wait: '#b07a00' };
const RUG = { pass: ['#e9f6f0', '#0a6b4c'], caution: ['#fff4e0', '#8a5300'], fail: ['#fde9ec', '#a3203a'], unverified: ['#eef1f6', '#44536a'] };
const ruler = new Card(1, 1);
export function wrap(font, text, max, lines = 99) {
  const out = []; let line = '';
  const push = w => { while (ruler.measure(font, w) > max) { let n = w.length - 1; while (n > 1 && ruler.measure(font, w.slice(0, n)) > max) n--; out.push(w.slice(0, n)); w = w.slice(n); } line = w; };
  for (const w of clean(text).split(/\s+/).filter(Boolean)) { const next = line ? line + ' ' + w : w; if (ruler.measure(font, next) <= max) line = next; else { if (line) out.push(line); push(w); } }
  if (line) out.push(line);
  if (out.length > lines) { out.length = lines; out[lines - 1] = ruler.fit(font, out[lines - 1] + ' …………', max).replace(/[ …]+$/, '…'); }
  return out;
}
const LINE = { sans14: 20, sans16: 23, sans20: 28, bold16: 23, bold22: 30 };
// Each block becomes pieces { h, draw(card, top) } that are never cut in half.
function pieces(b) {
  const para = (font, text, color, x, max, lines) => { const L = wrap(font, text, max, lines), lh = LINE[font]; return { h: L.length * lh, draw: (c, y) => L.forEach((t, i) => c.text(font, t, x, y + i * lh, color)) }; };
  if (b.rule) return [{ h: 9, draw: (c, y) => c.rect(IN, y + 4, IW, 1, 0, C.line) }];
  if (b.head) return [{ h: 32, keep: true, draw: (c, y) => c.text('bold22', b.head, IN, y + 2, C.ink, { max: IW }) }];
  if (b.text) return [para(b.font || 'sans20', b.text, b.color || C.ink2, IN, IW, b.lines)];
  if (b.list) return b.list.map(t => { const p = para('sans20', t, C.ink2, IN + 22, IW - 22, 3); return { h: p.h + 4, draw: (c, y) => { c.circle(IN + 7, y + 13, 3.5, C.ink2); p.draw(c, y); } }; });
  if (b.facts) {
    const out = [], n = b.cols || 2;
    for (let i = 0; i < b.facts.length; i += n) out.push({ h: 60, draw: (c, y) => b.facts.slice(i, i + n).forEach(([k, v, col], j) => {
      const x = IN + j * (IW / n + (n === 2 ? 8 : 0)), max = IW / n - 8; c.text('mono13', String(k).toUpperCase(), x, y, C.ink3, { spacing: 1.4, max });
      const font = ruler.measure('bold22', v) <= max ? 'bold22' : 'bold16'; c.text(font, v, x, y + (font === 'bold22' ? 21 : 25), col || C.ink, { max });
    }) });
    return out;
  }
  if (b.rows) return b.rows.map(([l, r, col, note, dot]) => {
    const rw = Math.min(IW * 0.6, ruler.measure('bold16', r ?? '')), n = note ? wrap('sans16', note, IW - (dot ? 22 : 0), 2) : [];
    return { h: 34 + n.length * 22, draw: (c, y) => {
      c.rect(IN, y, IW, 1, 0, C.line); if (dot) c.circle(IN + 7, y + 19, 6, dot);
      const x = IN + (dot ? 22 : 0); c.text(b.strong || note ? 'bold16' : 'sans16', l, x, y + 9, C.ink, { max: IN + IW - rw - 14 - x }); c.text('bold16', r ?? '', IN + IW, y + 9, col || C.ink, { align: 'right', max: IW * 0.6 });
      n.forEach((t, i) => c.text('sans16', t, x, y + 32 + i * 22, C.ink2));
    } };
  });
  // Buys and sells, laid out like Fomo's transactions list (John's screenshot, Dec 31).
  if (b.trades) return b.trades.map(t => ({ h: 62, draw: (c, y) => {
    const buy = t.side === 'buy', col = buy ? C.up : C.down, w = c.measure('bold16', buy ? 'Buy' : 'Sell') + 18;
    c.rect(IN, y, w, 28, 7, col, { alpha: 0.2 }); c.text('bold16', buy ? 'Buy' : 'Sell', IN + 9, y + 3, col);
    c.text('bold22', (buy ? '+' : '−') + money(t.usd), IN + IW, y - 1, C.ink, { align: 'right' });
    c.text('sans16', t.when, IN, y + 32, C.ink2); c.text('sans16', t.note, IN + IW, y + 32, C.ink2, { align: 'right', max: IW - 190 });
  } }));
  if (b.steps) return b.steps.map((s, i) => {
    const L = wrap('sans16', s.text || '--', IW - 40, 4), col = TONE[s.state] || C.ink3;
    const h = 28 + L.length * 22 + 14;
    return { h, draw: (c, y) => { if (i < b.steps.length - 1) c.rect(IN + 12.5, y + 26, 1, h - 26, 0, '#bbcce4'); c.rect(IN, y, 26, 26, 13, '#ffffff', { border: col }); c.text('mono13', String((b.from || 0) + i + 1), IN + 13, y + 5, col, { align: 'center' }); c.text('bold16', s.name, IN + 40, y + 2, C.ink, { max: IW - 40 }); L.forEach((t, k) => c.text('sans16', t, IN + 40, y + 26 + k * 22, C.ink2)); } };
  });
  if (b.bars) return [{ h: 130, draw: (c, y) => { const max = Math.max(1, ...b.bars.map(v => v || 0)), w = IW / b.bars.length; b.bars.forEach((v, i) => { const h = v == null ? 2 : Math.max(2, v / max * 116); c.rect(IN + i * w, y + 118 - h, Math.max(2, w - 4), h, Math.min(3, h / 2), v == null ? '#c2c8d0' : '#387bcc'); }); } }];
  if (b.report) {
    const { logo, score, name, label, rug } = b.report, [soft, dark] = RUG[String(rug).toLowerCase()] || RUG.unverified;
    return [{ h: 104, draw: (c, y) => {
      let x = IN;
      if (logo) { c.circle(x + 38, y + 46, 40, '#dfe8f4'); c.circle(x + 38, y + 46, 38, '#ffffff'); c.picture(logo, x + 3, y + 11, 70); x += 92; }
      const s = String(score), sw = c.measure('bold44', s) + c.measure('sans20', '/10') + 36, pill = rug === 'Fail' ? '#fde9ec' : rug === 'Pass' ? '#e9f6f0' : '#eef4fc', ink = rug === 'Fail' ? '#a3203a' : rug === 'Pass' ? '#0a5a41' : C.ink;
      c.rect(x, y + 10, sw, 72, 18, pill); c.text('bold44', s, x + 16, y + 17, ink); c.text('sans20', '/10', x + sw - 16, y + 36, C.ink3, { align: 'right' }); x += sw + 20;
      const max = IN + IW - x;
      c.text('sans16', 'Score · ' + name, x, y, C.ink3, { max }); c.text(ruler.measure('bold30', label) <= max ? 'bold30' : 'bold22', label, x, y + 24, C.ink, { max });
      const cw = c.measure('sans16', 'Rug check · ') + c.measure('bold16', rug) + 26; c.rect(x, y + 66, cw, 30, 15, soft); c.text('sans16', 'Rug check · ', x + 13, y + 70, dark); c.text('bold16', rug, x + cw - 13, y + 70, dark, { align: 'right' });
    } }];
  }
  return [];
}
// What a drawn card says, so the website can show the same thing as text (posts.mjs).
// The color of the bar Discord draws beside a picture, taken from that picture.
export const barOf = png => bars.get(png) ?? 0x1e1f22, setBar = (png, color) => { bars.set(png, color); return png; };
const specs = new WeakMap(), said = ({ kicker, title, side, sideColor, sub, foot, blocks = [] }) => ({ kicker, title, side, sideColor, sub, foot, blocks: blocks.filter(Boolean) });
export const specOf = png => specs.get(png) || null;
function drawSheet(o) {
  const { kicker, title, tag, side, sideColor, sub, blocks = [], foot, at = Date.now() } = o;
  const T = title ? wrap('bold30', title, IW - (side ? Math.min(230, ruler.measure('bold30', side)) + 16 : 0), 2) : [], U = sub ? wrap('sans16', sub, IW, 3) : [];
  const headH = 74 + (T.length ? T.length * 38 + 4 : 0) + (U.length ? U.length * 23 + 6 : 0), tail = foot ? 52 : 30;
  const all = blocks.filter(Boolean).flatMap(b => pieces(b).map((p, i, a) => ({ ...p, gap: i === a.length - 1 ? 12 : 0 })));
  const pages = [[]]; let y = headH;
  all.forEach((p, i) => {
    const need = p.h + (p.keep && all[i + 1] ? all[i + 1].h : 0);
    // A few leftover lines stay on this card: a nearly empty last card looks broken.
    const rest = all.slice(i).reduce((n, q) => n + q.h + q.gap, 0);
    if (pages.at(-1).length && y + need + tail > PAGE && y + rest + tail > PAGE + 130) { pages.push([]); y = 74; }
    pages.at(-1).push([y, p]); y += p.h + p.gap;
  });
  const out = pages.map((page, n) => {
    const last = page.at(-1), H = Math.round(Math.max(150, (last ? last[0] + last[1].h : headH) + tail + 6)), c = new Card(SW, H + ART + 44);
    c.scene(ART, 60, [22, ART - 12, SW - 44, H - 20]); c.down = ART - 24;
    const right = pages.length > 1 ? `${n + 1} OF ${pages.length}` : stamp(at), rw = c.measure('mono13', right, 1);
    c.text('mono13', right, SW - IN, 36, C.ink3, { spacing: 1, align: 'right' });
    c.text('mono13', String(n ? title || kicker : kicker || '').toUpperCase(), IN, 36, C.ink3, { spacing: 1.4, max: IW - rw - 20 });
    if (!n) {
      T.forEach((t, i) => { const w = c.text('bold30', t, IN, 66 + i * 38, C.ink); if (tag && i === T.length - 1) { const tw = c.measure('mono13', tag[0], 1.6) + 22, x = Math.min(IN + w + 12, SW - IN - tw); c.rect(x, 71 + i * 38, tw, 27, 8, tag[1] === 'ok' ? C.upSoft : tag[1] === 'fail' ? C.downSoft : C.ambSoft); c.text('mono13', tag[0], x + 11, 76 + i * 38, tag[1] === 'ok' ? C.up : tag[1] === 'fail' ? C.down : C.amb, { spacing: 1.6 }); } }); if (side) c.text('bold30', side, SW - IN, 66, sideColor || C.ink, { align: 'right', max: 230 });
      U.forEach((t, i) => c.text('sans16', t, IN, 72 + T.length * 38 + i * 23, C.ink2));
    }
    for (const [top, p] of page) p.draw(c, top);
    if (foot) c.text('mono11', foot.toUpperCase(), IN, H - 44, C.ink3, { spacing: 1, max: IW });
    return c.png();
  });
  if (out[0]) specs.set(out[0], said(o));
  return out;
}
export const colors = C, sinceText = ms => dur(Math.max(0, ms));
