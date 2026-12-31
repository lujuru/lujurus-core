// The painted scenes John made with ChatGPT and picked in his Card studio (Dec 31). They take turns with the drawn landscapes of
// scene.mjs. Each file in assets/art is one scene; the name is the file name. No characters, no words, nothing private: this repo is public.
import fs from 'node:fs';
import { readJpeg } from './pictures.mjs';
import { mix3, hex } from './scene.mjs';
const DIR = new URL('./assets/art/', import.meta.url);
export const GLASS = 0.44;   // how dark the glass is on profit cards; John chose 44%. Every other card keeps a nearly solid panel
export const NAMES = (() => { try { return fs.readdirSync(DIR).filter(f => f.endsWith('.jpg')).map(f => f.slice(0, -4)).sort(); } catch { return []; } })();
export const load = name => { try { return readJpeg(fs.readFileSync(new URL(name + '.jpg', DIR)), 2048); } catch { return null; } };

// The scene's own strongest color, for the bar beside the picture and small details.
export function accent(img) {
  const sum = Array.from({ length: 12 }, () => [0, 0, 0, 0]);
  for (let i = 0; i < img.rgba.length; i += 4 * 37) {
    const [r, g, b] = img.rgba.subarray(i, i + 3), hi = Math.max(r, g, b), d = hi - Math.min(r, g, b); if (d < 20 || hi < 60) continue;
    const h = hi === r ? ((g - b) / d + 6) % 6 : hi === g ? (b - r) / d + 2 : (r - g) / d + 4, s = sum[Math.floor(h * 2) % 12], w = d * d / hi;
    s[0] += r * w; s[1] += g * w; s[2] += b * w; s[3] += w;
  }
  const s = sum.sort((a, b) => b[3] - a[3])[0]; if (!s[3]) return [130, 140, 155];
  const c = s.slice(0, 3).map(v => v / s[3]), k = Math.max(c[0], c[1], c[2]); return c.map(v => v * Math.max(1, 170 / k));
}
export function artTheme(img) {
  const E = accent(img), panel = mix3(E, [8, 12, 20], 0.84), pale = mix3(E, [255, 255, 255], 0.9);
  return { art: true, dark: true, night: true, skyMid: [10, 14, 22], panel, panelDeep: mix3(panel, [0, 0, 0], 0.3), page: mix3(panel, [0, 0, 0], 0.45), edge: E, bar: parseInt(hex(E).slice(1), 16),
    ink: '#fefefe', soft: '#fefefe', text: '#fefefe', textSoft: '#f1f3f6', footText: '#fefefe', up: '#74f0b8', down: '#ff9c9c', good: '#74f0b8', bad: '#ff9c9c',
    line: '#8f98a6', dot: '#fefefe', dotText: '#11273e', badge: hex(mix3(E, [8, 12, 20], 0.62)), badgeText: hex(pale), chip: hex(mix3(E, [8, 12, 20], 0.62)), chipText: hex(pale) };
}
// Fills the whole card with the scene, enlarged smoothly and cut to the card's shape. px: RGB, W by H.
export function cover(px, W, H, img) {
  const k = Math.min(img.w / W, img.h / H), ox = (img.w - W * k) / 2, oy = (img.h - H * k) / 2;
  const taps = (n, o, size) => Array.from({ length: n }, (_, i) => {   // Catmull-Rom: sharper than plain blending
    const s = o + (i + 0.5) * k - 0.5, b = Math.floor(s), t = s - b, q = t * t, c = q * t, at = j => Math.max(0, Math.min(size - 1, b + j));
    return [at(-1), at(0), at(1), at(2), (-c + 2 * q - t) / 2, (3 * c - 5 * q + 2) / 2, (-3 * c + 4 * q + t) / 2, (c - q) / 2];
  });
  const X = taps(W, ox, img.w), Y = taps(H, oy, img.h), rows = new Float32Array(W * img.h * 3), src = img.rgba;
  for (let y = 0; y < img.h; y++) for (let x = 0; x < W; x++) { const t = X[x], r = y * img.w, o = (y * W + x) * 3; for (let c = 0; c < 3; c++) rows[o + c] = src[(r + t[0]) * 4 + c] * t[4] + src[(r + t[1]) * 4 + c] * t[5] + src[(r + t[2]) * 4 + c] * t[6] + src[(r + t[3]) * 4 + c] * t[7]; }
  for (let y = 0; y < H; y++) { const t = Y[y], a = t[0] * W * 3, b = t[1] * W * 3, c = t[2] * W * 3, d = t[3] * W * 3, o = y * W * 3; for (let i = 0; i < W * 3; i++) { const v = rows[a + i] * t[4] + rows[b + i] * t[5] + rows[c + i] * t[6] + rows[d + i] * t[7]; px[o + i] = v < 0 ? 0 : v > 255 ? 255 : v; } }
}
// Three quick averages in a row look like a soft blur. a: one value per pixel (or n), w by h.
export function soften(a, w, h, r, n = 1) {
  const b = new Float32Array(a.length), run = (from, to, len, lines, step, line) => {
    for (let l = 0; l < lines; l++) for (let c = 0; c < n; c++) {
      const o = l * line + c; let s = 0; for (let i = -r; i <= r; i++) s += from[o + Math.max(0, Math.min(len - 1, i)) * step];
      for (let i = 0; i < len; i++) { to[o + i * step] = s / (2 * r + 1); s += from[o + Math.min(len - 1, i + r + 1) * step] - from[o + Math.max(0, i - r) * step]; }
    }
  };
  for (let k = 0; k < 3; k++) { run(a, b, w, h, n, w * n); run(b, a, h, w, w * n, n); }
  return a;
}
