// The places on the cards, each in the mood of a show John likes, drawn from scratch: only scenery, never a character or a logo.
//   top: behind the lane and the six facts, so the interesting part stays low and soft. foot: the strip along the bottom.
// b: brush (scene.mjs), T: colors, x(u)/y(v): spots in the box from 0 to 1, U: size unit. flip mirrors a place now and then.
import { mix3, ease, roof, pagoda, torii, ship, wheel, water, rocks, dunes, specks } from './scene.mjs';
const box = (b, x, y, w, h, c, a = 1) => b.poly([[x, y - h], [x + w, y - h], [x + w, y], [x, y]], c, a);
const line = (b, x1, y1, x2, y2, t, c, a = 1) => { const d = Math.hypot(x2 - x1, y2 - y1) || 1, p = -(y2 - y1) / d * t / 2, q = (x2 - x1) / d * t / 2; b.poly([[x1 + p, y1 + q], [x2 + p, y2 + q], [x2 - p, y2 - q], [x1 - p, y1 - q]], c, a); };
const sag = (b, x1, y1, x2, y2, drop, t, c, a) => { for (let i = 0; i < 24; i++) { const f = i / 24, g = (i + 1) / 24, at = k => [x1 + (x2 - x1) * k, y1 + (y2 - y1) * k + drop * 4 * k * (1 - k)]; line(b, ...at(f), ...at(g), t, c, a); } };
const dome = (b, x, y, r, c, a = 1, tall = 1) => b.poly(Array.from({ length: 25 }, (_, i) => { const t = Math.PI * i / 24; return [x - Math.cos(t) * r, y - Math.sin(t) * r * tall]; }), c, a);
const lamp = (b, x, y, r, T, a = 0.9) => b.disc(x, y, r, T.lamp, { glow: 3, alpha: a });
const blob = (b, x, y, r, c, a = 1) => { const { range } = b.m; for (let i = 0; i < 11; i++) b.disc(x + range(-0.75, 0.75) * r, y + range(-0.45, 0.4) * r, r * range(0.35, 0.6), c, { alpha: a }); };
const palm = (b, x, y, h, c, a = 1) => { const { range } = b.m, lean = range(-0.1, 0.1) * h; for (let i = 0; i < 12; i++) { const f = i / 12, g = (i + 1.1) / 12; line(b, x + lean * f * f, y - h * f, x + lean * g * g, y - h * g, h * 0.045 * (1.2 - f * 0.5), c, a); } for (let i = 0; i < 11; i++) { const t = Math.PI * (1.06 - i * 1.12 / 10), r = h * range(0.24, 0.32); let px = x + lean, py = y - h; for (let k = 1; k <= 7; k++) { const nx = x + lean + Math.cos(t) * r * k / 7, ny = y - h - Math.sin(t) * r * 0.62 * k / 7 + r * 0.75 * (k / 7) ** 2; line(b, px, py, nx, ny, h * 0.034 * (1.25 - k / 7), c, a); px = nx; py = ny; } } };
const windows = (b, x, y, w, h, T, step, share, a) => { const { rnd } = b.m; for (let wy = y - h + step; wy < y - step * 0.6; wy += step * 1.4) for (let wx = x + step * 0.7; wx < x + w - step * 0.8; wx += step * 1.15) if (rnd() < share) b.poly([[wx, wy], [wx + step * 0.42, wy], [wx + step * 0.42, wy + step * 0.6], [wx, wy + step * 0.6]], T.lamp, a); };
const lights = (b, y0, y1, n, T, a) => { const { range } = b.m; for (let i = 0; i < n; i++) { const f = Math.pow(b.m.rnd(), 1.6), y = b.y0 + (y0 + (y1 - y0) * f) * b.h; b.disc(b.x0 + range(0, b.w), y, 0.8 + f * 1.3, T.lamp, { alpha: a * range(0.25, 1) }); } };
const rain = (b, n, T, a) => { const { range } = b.m; for (let i = 0; i < n; i++) { const x = b.x0 + range(0, b.w), y = b.y0 + range(0, b.h), l = range(14, 40); line(b, x, y, x - l * 0.16, y + l, 1.1, T.cloud, a * range(0.3, 1)); } };
const cumulus = (b, x, y, r, c, a) => { const { range } = b.m; const n = Array.from({ length: 46 }, () => { const d = range(-1, 1), q = r * range(0.14, 0.34) * (1.2 - Math.abs(d) * 0.6); return [x + d * r * 1.7, y - (1 - d * d) * r * range(0, 0.8), q]; });
  // One soft shape, not separate circles: every spot takes the strongest puff there, lit from above.
  for (let py = Math.floor(y - r * 1.25); py < y + r * 0.3; py += 3) for (let px = Math.floor(x - r * 2.1); px < x + r * 2.1; px += 3) { let m = 0; for (const [X, Y, q] of n) { const d = 1 - Math.hypot(px - X, py - Y) / q; if (d > m) m = d; } if (m > 0) { const v = a * 1.5 * ease(0, 0.4, m) * ease(y + r * 0.3, y - r * 0.5, py); for (let j = 0; j < 9; j++) b.dot(px + j % 3, py + (j / 3 | 0), c, v); } } };
const reflect = (b, at, a, T) => { const y0 = Math.floor(b.y0 + at * b.h); for (let y = y0; y < b.y1; y++) { const from = 2 * y0 - y - 1; if (from < b.y0) break; const wob = Math.round(Math.sin(y * 0.55) * (1 + (y - y0) / 26)), fade = a * (1 - (y - y0) / (b.y1 - y0) * 0.7); for (let x = b.x0 + 4; x < b.x1 - 4; x++) { const o = (from * b.W + x + wob) * 3, c = [b.p[o], b.p[o + 1], b.p[o + 2]]; b.dot(x, y, mix3(c, T.near, 0.12), fade); } } };

export const PLACES = {
  // Naruto: the village in the leaves, under its great cliff.
  leaf: {
    top({ b, T, of, shade, x, y, U, mid, far, range, rnd }) {
      const s = range(0, 99), n2 = b.m.n2, c0 = b.m.flip ? 0.36 : 0.64;
      b.ridge(0.86, 0.22, 380, T.far, T.mist, b.h * 0.2);
      b.shape(px => { const u = px / b.w, d = Math.abs(u - c0) / 0.3; return b.h * (0.97 - 0.5 * ease(1.12, 0.86, d) - 0.05 * n2(s + px / 60, 2) - 0.018 * Math.floor(n2(s + px / 90, 8) * 4)); }, of('rock', 0.12), T.mist, b.h * 0.62, { rough: 0.3 });
      for (let i = 0; i < 26; i++) { const u = c0 + range(-0.25, 0.25), h = range(0.08, 0.3); line(b, b.x0 + u * b.w, y(0.56 + range(0, 0.12)), b.x0 + (u + range(-0.006, 0.006)) * b.w, y(0.6 + h), range(1.5, 4), shade('rock', 0.35), 0.22); }
      for (let i = 0; i < 60; i++) blob(b, b.x0 + (c0 + range(-0.245, 0.245)) * b.w, y(0.495 + range(-0.006, 0.012)), range(6, 11) * U, of('leaf', 0.25), 0.7);
      b.mistBand(0.84, 0.13, T.mist, 0.75);
      const hut = (u, h, r, c, haze) => { const X = x(u), B = y(1.02), top = B - h * b.h; b.poly([[X - r, B], [X - r * 0.94, top], [X + r * 0.94, top], [X + r, B]], c); b.poly([[X - r * 1.35, top + 3], [X - r * 0.5, top - r * 0.62], [X + r * 0.5, top - r * 0.62], [X + r * 1.35, top + 3]], of('roof', haze)); box(b, X - r * 0.28, top - r * 0.6, r * 0.56, r * 0.4, c); dome(b, X, top - r * 0.98, r * 0.42, of('roof', haze), 1, 0.6); for (let k = -1; k <= 1; k++) if (rnd() < 0.8) b.disc(X + k * r * 0.5, top + r * 0.62, r * 0.13, T.lamp, { alpha: 0.7 }); };
      for (let i = 0; i < 13; i++) hut((i + rnd() * 0.7) / 12.6, range(0.08, 0.2) * (0.55 + Math.abs(2 * i / 12 - 1) * 0.75), range(24, 38) * U, of('wall', 0.22), 0.12);
      for (const u of [0.05, 0.24, 0.79, 0.97]) line(b, x(u), y(1), x(u), y(0.72), 3.4, mid, 0.9);
      for (const [p, q] of [[0.05, 0.24], [0.79, 0.97]]) for (const k of [0.73, 0.76]) sag(b, x(p), y(k), x(q), y(k), 15, 1.5, mid, 0.8);
      for (const u of [0, 0.02, 0.98, 1]) blob(b, x(u), y(0.98), range(40, 62) * U, shade('leaf', 0.15));
    },
    foot({ b, T, of, shade, x, y, U, near, dark, range }) {
      for (let i = 0; i < 34; i++) blob(b, x(i / 33), y(range(0.5, 0.66)), range(18, 30) * U, of('leaf', 0.45), 0.6);
      b.mistBand(0.66, 0.2, T.mist, 0.6);
      const X = x(0.5), g = shade('roof', 0.2); for (const s of [-1, 1]) { box(b, X + s * 74 * U - 9 * U, y(1), 18 * U, 0.62 * b.h, g); b.poly([[X + s * 30 * U, y(1)], [X + s * 30 * U, y(0.5)], [X + s * 64 * U, y(0.46)], [X + s * 64 * U, y(1)]], shade('wall', 0.45), 0.92); }
      roof(b, X, y(0.4), 190 * U, 30 * U, g); box(b, X - 74 * U, y(0.47), 148 * U, 7 * U, g); for (const s of [-1, 1]) lamp(b, X + s * 92 * U, y(0.66), 4 * U, T);
      for (let i = 0; i < 30; i++) { const s = i % 2, d = range(0, 0.34); blob(b, x(s ? 1 - d : d), y(1.04 - range(0, 0.2) * (1 - d * 2)), range(22, 38) * U, shade('leaf', 0.6), 0.95); }
    },
  },
  // Naruto: the hidden rain city, all pipes and steel towers.
  rain: {
    top({ b, T, of, shade, x, y, U, mid, far, range, rnd }) {
      const tower = (u, w, h, c, lit) => { const X = x(u), B = y(0.95), H = h * b.h, r = w / 2; box(b, X - r, B, w, H, c); box(b, X - r * 1.25, B - H * 0.62, w * 1.25, H * 0.05, c); box(b, X - r * 1.35, B - H * 0.95, w * 1.35, H * 0.045, c); dome(b, X, B - H, r, c, 1, 0.85); line(b, X, B - H, X, B - H - w * 1.15, 2, c); line(b, X + r * 0.5, B - H, X + r * 0.5, B - H - w * 0.8, 1.6, c); for (const s of [-1, 1]) line(b, X + s * r * 1.12, B, X + s * r * 1.12, B - H * range(0.4, 0.85), 3.4, lit ? of('accent', 0.1) : c); if (lit) windows(b, X - r, B, w, H * 0.9, T, 11 * U, 0.16, 0.65); };
      for (let i = 0; i < 15; i++) tower((i + rnd()) / 15, range(20, 38) * U, range(0.16, 0.36), of('wall', 0.62), false);
      b.mistBand(0.8, 0.2, T.mist, 0.8);
      const list = [0.03, 0.11, 0.2, 0.3, 0.7, 0.8, 0.89, 0.97].map(u => [u + range(-0.015, 0.015), range(34, 56) * U, range(0.26, 0.42) * (0.6 + 0.5 * Math.abs(2 * u - 1))]);
      for (let i = 0; i + 1 < list.length; i++) if (i !== 3) for (const k of [0.55, 0.62]) sag(b, x(list[i][0]), y(0.95 - list[i][2] * k), x(list[i + 1][0]), y(0.95 - list[i + 1][2] * k), 6, 4, of('accent', 0.2), 0.9);
      for (const [u, w, h] of list) tower(u, w, h, of('wall', 0.05), true);
      water(b, 0.94, T); b.mistBand(0.94, 0.05, T.mist, 0.5); rain(b, 330, T, 0.34);
    },
    foot({ b, T, of, shade, x, y, U, near, dark, range, rnd }) {
      const S = [[0.33, 26, 0.36], [0.4, 40, 0.52], [0.47, 30, 0.44], [0.55, 46, 0.6], [0.62, 28, 0.4]]; for (let i = 0; i < 20; i++) box(b, x(rnd()), y(0.62), range(14, 30) * U, range(0.1, 0.34) * b.h, near(0.2), 0.7);
      for (const [u, w, h] of S) { const X = x(u), H = h * b.h; box(b, X - w * U / 2, y(0.62), w * U, H, dark(0.2)); dome(b, X, y(0.62) - H, w * U / 2, dark(0.2), 1, 0.9); line(b, X, y(0.62) - H, X, y(0.62) - H - 22 * U, 1.8, dark(0.2)); windows(b, X - w * U / 2, y(0.62), w * U, H, T, 10 * U, 0.3, 0.8); }
      for (let i = 0; i < 4; i++) sag(b, x(S[i][0]), y(0.42), x(S[i + 1][0]), y(0.4), 5, 3.4, shade('accent', 0.3), 0.95);
      water(b, 0.62, T); reflect(b, 0.62, 0.6, T); for (let i = 0; i < 16; i++) { const X = b.x0 + range(0, b.w), Y = y(range(0.72, 0.98)), r = range(6, 17) * U; for (let k = 0; k < 40; k++) { const t = k / 20 * Math.PI; b.dot(Math.round(X + Math.cos(t) * r), Math.round(Y + Math.sin(t) * r * 0.28), T.cloud, 0.5); } } rain(b, 150, T, 0.32);
    },
  },
  // BoJack Horseman: the glass house on the hill, the pool, and Los Angeles below.
  hills: {
    top({ b, T, of, shade, x, y, U, mid, far, near, range, rnd }) {
      b.ridge(0.84, 0.3, 460, T.far, T.mist, b.h * 0.2, { sides: 0.6 });
      for (let i = 0; i < 9; i++) box(b, x(0.36) + (i - 4.5) * 10 * U, y(0.735) + Math.sin(i * 1.3) * 2, 6.6 * U, 11 * U, T.snow, 0.55);   // the sign on the hill, too far away to read
      b.mistBand(0.88, 0.1, T.mist, 0.6); for (let i = 0; i < 26; i++) { const c = Math.exp(-(((i / 25 - 0.42) / 0.09) ** 2)); box(b, x(i / 25), y(0.93), range(12, 24) * U, (0.02 + c * 0.13 * range(0.5, 1)) * b.h, far(0.22), 0.8); }
      lights(b, 0.89, 1, 240, T, 0.75);
      const hill = T.hill, X = u => x(u), base = v => y(v);
      b.poly([[X(1.02), base(0.6)], [X(0.93), base(0.64)], [X(0.8), base(0.78)], [X(0.7), base(0.88)], [X(0.6), base(1.02)], [X(1.02), base(1.02)]], hill);
      const L = 0.69, R = 0.93, wall = of('wall', 0.1), dk = T.trim;
      b.poly([[X(L + 0.02), base(0.755)], [X(R), base(0.755)], [X(R), base(0.65)], [X(L + 0.02), base(0.65)]], mix3(T.lamp, wall, 0.2), 0.95);
      for (let u = L + 0.02; u <= R; u += 0.026) line(b, X(u), base(0.65), X(u), base(0.755), 2.4, dk);
      b.poly([[X(L - 0.015), base(0.652)], [X(R + 0.02), base(0.652)], [X(R + 0.02), base(0.63)], [X(L - 0.015), base(0.63)]], dk);
      b.poly([[X(0.79), base(0.63)], [X(0.9), base(0.63)], [X(0.9), base(0.56)], [X(0.79), base(0.56)]], wall); b.poly([[X(0.775), base(0.562)], [X(0.915), base(0.562)], [X(0.915), base(0.546)], [X(0.775), base(0.546)]], dk); b.poly([[X(0.81), base(0.615)], [X(0.88), base(0.615)], [X(0.88), base(0.58)], [X(0.81), base(0.58)]], T.lamp, 0.8);
      b.poly([[X(0.57), base(0.775)], [X(R), base(0.775)], [X(R), base(0.755)], [X(0.57), base(0.755)]], dk); b.poly([[X(0.578), base(0.757)], [X(0.68), base(0.757)], [X(0.68), base(0.746)], [X(0.578), base(0.746)]], T.pool, 0.95);
      for (const u of [0.59, 0.64, 0.69, 0.74]) line(b, X(u), base(0.77), X(u + 0.012), base(0.99), 4, dk);
      for (const [u, h] of [[0.955, 0.3], [0.985, 0.38], [0.52, 0.2], [0.03, 0.34], [0.075, 0.26]]) palm(b, X(u), base(u > 0.9 ? 0.68 : 1.01), h * b.h, T.leaf, 0.95);
    },
    foot({ b, T, of, shade, x, y, U, near, dark, range }) {
      b.ridge(0.6, 0.3, 300, near(0.1), T.mist, b.h * 0.4, { sides: 0.3 }); lights(b, 0.5, 0.8, 300, T, 0.95);
      box(b, b.x0, y(1), b.w, 0.24 * b.h, dark(0.35)); const P = T.pool; b.poly([[x(0.36), y(0.95)], [x(0.4), y(0.79)], [x(0.62), y(0.79)], [x(0.66), y(0.95)]], P, 0.8);
      for (let i = 0; i < 16; i++) { const v = range(0.81, 0.93), u = range(0.42, 0.6); line(b, x(u), y(v), x(u + 0.03), y(v), 1.6, T.snow, 0.5); }
      for (const u of [0.3, 0.7]) { line(b, x(u) - 17 * U, y(0.89), x(u) + 13 * U, y(0.89), 4, dark(0.9)); line(b, x(u) + 13 * U, y(0.89), x(u) + 25 * U, y(0.79), 4, dark(0.9)); }
      for (const [u, h] of [[0.02, 0.85], [0.07, 0.62], [0.93, 0.66], [0.985, 0.9]]) palm(b, x(u), y(1.02), h * b.h, shade('leaf', 0.5));
    },
  },
  // Gintama: old Edo with the giant tower and the ships overhead.
  edo: {
    top({ b, T, of, shade, x, y, U, mid, far, range, rnd }) {
      const X = x(0.335), c = of('tower', 0.15); b.ridge(0.92, 0.2, 420, T.far, T.mist, b.h * 0.2);
      b.poly([[X - 46 * U, y(0.98)], [X - 17 * U, y(0.72)], [X - 12 * U, y(0.36)], [X - 3 * U, y(0.27)], [X + 3 * U, y(0.27)], [X + 12 * U, y(0.36)], [X + 17 * U, y(0.72)], [X + 46 * U, y(0.98)]], c); line(b, X, y(0.28), X, y(0.13), 3, c);
      for (const [v, w] of [[0.4, 25], [0.55, 34], [0.7, 46]]) { b.poly([[X - w * U, y(v)], [X - w * 0.7 * U, y(v + 0.022)], [X + w * 0.7 * U, y(v + 0.022)], [X + w * U, y(v)], [X + w * 0.6 * U, y(v - 0.018)], [X - w * 0.6 * U, y(v - 0.018)]], shade('tower', 0.2)); for (let k = -3; k <= 3; k++) b.disc(X + k * w * 0.24 * U, y(v + 0.004), 1.7, T.lamp, { alpha: 0.8 }); }
      const boat = (u, v, w, a) => { const q = x(u), t = y(v); b.poly([[q - w, t - w * 0.1], [q - w * 0.7, t + w * 0.16], [q + w * 0.62, t + w * 0.16], [q + w * 1.1, t - w * 0.16], [q + w * 0.35, t - w * 0.08], [q + w * 0.3, t - w * 0.36], [q - w * 0.36, t - w * 0.36], [q - w * 0.4, t - w * 0.08]], of('roof', 0.2), a); for (let k = -2; k <= 2; k++) b.disc(q + k * w * 0.22, t + w * 0.03, 1.5, T.lamp, { alpha: a }); };
      boat(0.665, 0.33, 34 * U, 0.8); boat(0.15, 0.56, 26 * U, 0.7); boat(0.655, 0.6, 20 * U, 0.65);
      b.mistBand(0.86, 0.14, T.mist, 0.75);
      const row = (v, haze, n, w0, w1, lit) => { for (let i = 0; i < n; i++) { const u = (i + rnd() * 0.5) / (n - 0.6), w = range(w0, w1) * U, Y = y(v - rnd() * 0.035 - 0.05 * Math.abs(2 * u - 1)); box(b, x(u) - w * 0.42, y(1.02), w * 0.84, y(1.02) - Y, of('wall', haze)); roof(b, x(u), Y, w, w * 0.34, of('roof', haze), 1); if (lit && Y < y(0.97)) for (let k = -1; k <= 1; k++) if (rnd() < 0.7) box(b, x(u) + k * w * 0.22 - 4 * U, Y + 15 * U, 8 * U, 9 * U, T.lamp, 0.6); } };
      row(0.93, 0.45, 19, 46, 74, false); row(1.0, 0.08, 13, 80, 118, true);
    },
    foot({ b, T, of, shade, x, y, U, near, dark, range, rnd }) {
      for (let i = 0; i < 19; i++) { const w = range(44, 80) * U, Y = y(range(0.5, 0.6)); box(b, x(i / 18) - w * 0.4, y(0.74), w * 0.8, y(0.74) - Y, T.wall); roof(b, x(i / 18), Y, w, w * 0.32, T.roof, 1); if (rnd() < 0.8) box(b, x(i / 18) - 6 * U, Y + 15 * U, 11 * U, 9 * U, T.lamp, 0.8); }
      water(b, 0.72, T); reflect(b, 0.72, 0.6, T);
      const arch = k => [x(0.32 + 0.36 * k), y(0.86) - Math.sin(Math.PI * k) * 0.34 * b.h]; for (let i = 0; i < 40; i++) { const p = arch(i / 40), q = arch((i + 1.05) / 40); line(b, ...p, ...q, 10 * U, shade('accent', 0.25)); line(b, p[0], p[1] - 15 * U, q[0], q[1] - 15 * U, 3, shade('accent', 0.1)); if (i % 4 === 0) { line(b, p[0], p[1], p[0], p[1] - 19 * U, 3.4, shade('accent', 0.1)); if (i > 4 && i < 36) line(b, p[0], p[1], p[0], y(0.96), 5, dark(0.6)); } }
      for (const u of [0.31, 0.69]) { line(b, x(u), y(0.98), x(u), y(0.56), 3.4, dark(0.7)); lamp(b, x(u), y(0.58), 6 * U, T); }
    },
  },
  // One Piece: open sea, a tall ship, islands and big clouds.
  sea: {
    top({ b, T, of, shade, x, y, U, mid, far, range }) {
      cumulus(b, x(0.14), y(0.8), 120 * U, mix3(T.cloud, T.glow, 0.25), 0.3); cumulus(b, x(0.86), y(0.78), 150 * U, mix3(T.cloud, T.glow, 0.25), 0.3); cumulus(b, x(0.6), y(0.8), 80 * U, T.cloud, 0.24);
      const X = x(0.9), c = of('leaf', 0.25); b.poly([[X - 105 * U, y(0.84)], [X - 62 * U, y(0.72)], [X - 38 * U, y(0.58)], [X - 6 * U, y(0.52)], [X + 24 * U, y(0.6)], [X + 70 * U, y(0.7)], [X + 130 * U, y(0.84)]], c, 0.95); for (const s of [-50, 34, 62]) palm(b, X + s * U, y(0.76), 0.13 * b.h, shade('leaf', 0.3), 0.9);
      water(b, 0.83, T); const B = T.hull; ship(b, x(0.335), y(0.95), 170 * U, B, 0.97, T.sail); line(b, x(0.335) + 95 * U, y(0.95) - 32 * U, x(0.335) + 128 * U, y(0.95) - 52 * U, 4, B);
      for (const [u, v] of [[0.62, 0.55], [0.655, 0.58], [0.6, 0.6]]) for (const s of [-1, 1]) line(b, x(u), y(v), x(u) + s * 10 * U, y(v) - 5 * U, 2.4, mid, 0.8);
      b.mistBand(0.83, 0.04, T.mist, 0.5);
    },
    foot({ b, T, of, shade, x, y, U, near, dark, range }) {
      const { n2 } = b.m; water(b, 0.42, T);
      for (let k = 0; k < 4; k++) { const s = range(0, 99), base = 0.62 + k * 0.13, c = k < 2 ? mix3(T.water[0], T.water[1], 0.25 + k * 0.3) : mix3(T.water[1], T.tree, k === 2 ? 0.1 : 0.45); b.shape(px => { const w = px / (170 + 40 * k) + s; return b.h * (base - 0.13 * Math.pow(Math.abs(Math.sin(w)), 1.8) - 0.05 * n2(px / 50, s)); }, c, mix3(c, T.mist, 0.18), b.h * 0.5, { rough: 0.16 }); for (let px = 0; px < b.w; px += 2) { const w = px / (170 + 40 * k) + s, t = b.h * (base - 0.13 * Math.pow(Math.abs(Math.sin(w)), 1.8) - 0.05 * n2(px / 50, s)); if (Math.abs(Math.sin(w)) > 0.75) for (let d = 0; d < 5; d++) b.dot(b.x0 + px, Math.round(b.y0 + t + d + n2(px / 5, k) * 5), T.snow, 0.42 - d * 0.07); } if (k === 1) ship(b, x(0.5), y(0.68), 96 * U, T.hull, 1, T.sail); }
    },
  },
  // Dragon Ball: rock towers on a dry plain and round dome houses.
  plains: {
    top({ b, T, of, shade, x, y, U, mid, far, range, rnd }) {
      b.keep(b.x0 + 0.335 * b.w, y(0.55), 30 * U); b.disc(b.x0 + 0.335 * b.w, y(0.55), 30 * U, T.snow, { glow: 1.8, alpha: 0.6 }); rocks(b, 0.93, 0.34, of('rock', 0.5), T.mist, 0.7); b.mistBand(0.87, 0.1, T.mist, 0.6); rocks(b, 1.0, 0.42, of('rock', 0.05), T.mist, 0.95);
      for (const [u, r] of [[0.3, 40], [0.385, 27], [0.66, 34]]) { const X = x(u), B = y(0.99), c = of('wall', 0.05); dome(b, X, B, r * U, c); box(b, X - r * 0.17 * U, B, r * 0.34 * U, r * 0.42 * U, T.lamp, 0.7); for (const s of [-1, 1]) b.disc(X + s * r * 0.55 * U, B - r * 0.4 * U, r * 0.14 * U, T.lamp, { alpha: 0.75 }); line(b, X, B - r * U, X, B - r * 1.4 * U, 2.4, c); }
      b.ridge(1.05, 0.08, 300, shade('rock', 0.2), T.mist, b.h * 0.2, { sides: 0.4 });
    },
    foot({ b, T, of, shade, x, y, U, near, dark, range }) {
      rocks(b, 0.86, 0.6, of('rock', 0.35), T.mist, 0.4); b.mistBand(0.74, 0.16, T.mist, 0.5);
      for (const [u, r] of [[0.4, 34], [0.52, 50], [0.61, 28]]) { const X = x(u), B = y(0.96), c = T.wall; dome(b, X, B, r * U, shade('wall', 0.3)); dome(b, X - r * 0.12 * U, B, r * 0.86 * U, c, 0.8); box(b, X - r * 0.15 * U, B, r * 0.3 * U, r * 0.4 * U, T.lamp, 0.9); for (const s of [-1, 1]) b.disc(X + s * r * 0.55 * U, B - r * 0.42 * U, r * 0.13 * U, T.lamp, { alpha: 0.95 }); line(b, X, B - r * U, X, B - r * 1.4 * U, 2.4, c); }
      dunes(b, 1.02, 0.12, shade('rock', 0.45), shade('rock', 0.6)); rocks(b, 1.06, 0.7, shade('rock', 0.62), shade('rock', 0.7), 1);
    },
  },
  // Bungo Stray Dogs: the port of Yokohama at night.
  harbor: {
    top({ b, T, of, shade, x, y, U, mid, far, range, rnd }) {
      for (let i = 0; i < 30; i++) box(b, x((i + rnd()) / 30) - 12 * U, y(0.9), range(18, 36) * U, range(0.05, 0.2) * b.h, of('wall', 0.6), 0.75); b.mistBand(0.82, 0.12, T.mist, 0.6);
      const c = of('wall', 0.08); for (const [u, w, h] of [[0.72, 34, 0.3], [0.77, 38, 0.26], [0.82, 42, 0.22], [0.9, 62, 0.46], [0.97, 40, 0.24], [0.05, 46, 0.22], [0.11, 34, 0.16]]) { const X = x(u) - w * U / 2; box(b, X, y(0.9), w * U, h * b.h, c); if (h > 0.4) { box(b, X + 8 * U, y(0.9 - h), (w - 16) * U, 0.05 * b.h, c); } else if (w < 40) dome(b, x(u), y(0.9 - h), w * U / 2, c, 1, 0.5); windows(b, X, y(0.9), w * U, h * b.h, T, 11 * U, 0.3, 0.6); }
      wheel(b, x(0.335), y(0.9) - 74 * U, 58 * U, of('accent', 0.15), 0.9); for (let k = 0; k < 24; k++) { const t = k / 12 * Math.PI; b.disc(x(0.335) + Math.cos(t) * 58 * U, y(0.9) - 74 * U + Math.sin(t) * 58 * U, 2.2, T.accent2, { alpha: 0.9 }); }
      water(b, 0.9, T); reflect(b, 0.9, 0.5, T); b.mistBand(0.9, 0.04, T.mist, 0.4);
    },
    foot({ b, T, of, shade, x, y, U, near, dark, range, rnd }) {
      for (let i = 0; i < 50; i++) box(b, x(rnd()), y(0.7), range(10, 26) * U, range(0.05, 0.24) * b.h, of('wall', 0.35), 0.8); lights(b, 0.56, 0.7, 120, T, 0.7);
      const c = dark(0.2), P = [0.36, 0.64]; line(b, b.x0, y(0.6), b.x1, y(0.6), 6 * U, c); for (const u of P) for (const s of [-1, 1]) line(b, x(u) + s * 7 * U, y(0.74), x(u) + s * 5 * U, y(0.14), 5 * U, c); for (const u of P) for (const v of [0.2, 0.4]) line(b, x(u) - 7 * U, y(v), x(u) + 7 * U, y(v), 4 * U, c);
      sag(b, x(P[0]), y(0.15), x(P[1]), y(0.15), 0.4 * b.h, 3, c); sag(b, x(P[0]), y(0.15), x(0.08), y(0.58), 0.08 * b.h, 3, c); sag(b, x(P[1]), y(0.15), x(0.92), y(0.58), 0.08 * b.h, 3, c); for (let k = 1; k < 22; k++) { const f = k / 22; line(b, x(P[0] + 0.28 * f), y(0.15) + 0.4 * b.h * 4 * f * (1 - f), x(P[0] + 0.28 * f), y(0.6), 1.2, c, 0.7); b.disc(x(P[0] + 0.28 * f), y(0.585), 1.7, T.lamp, { alpha: 0.9 }); }
      water(b, 0.72, T); reflect(b, 0.72, 0.7, T);
    },
  },
  // Spirited, quiet places: a shrine gate in the lake.
  torii: {
    top({ b, T, of, shade, x, y, U, mid, far, range }) {
      b.keep(b.x0 + 0.335 * b.w, y(0.52), 34 * U); b.disc(b.x0 + 0.335 * b.w, y(0.52), 34 * U, T.snow, { glow: 1.8, alpha: 0.6 }); b.ridge(0.86, 0.3, 420, T.far, T.mist, b.h * 0.2); b.mistBand(0.84, 0.1, T.mist, 0.6); water(b, 0.85, T); torii(b, x(0.835), y(0.965), 128 * U, T.accent, 0.96); reflect(b, 0.965, 0.4, T);
      for (let i = 0; i < 7; i++) { const u = 0.02 + i * 0.045; line(b, x(u), y(1), x(u), y(0.88 - i * 0.004), 3.4, T.near); lamp(b, x(u), y(0.875 - i * 0.004), 4.4 * U, T, 0.8); } specks(b, 30, T.petal, 6.5 * U, 0.85);
    },
    foot({ b, T, of, shade, x, y, U, near, dark, range }) {
      b.ridge(0.7, 0.36, 260, of('leaf', 0.3), T.mist, b.h * 0.5, { sides: 0.6, pines: 9 * U }); for (let k = 4; k >= 0; k--) { const s = 1 - k * 0.17; torii(b, x(0.5), y(0.98 - k * 0.045), 118 * U * s, mix3(T.accent, T.mist, k * 0.1), 1); } b.poly([[x(0.455), y(1)], [x(0.492), y(0.78)], [x(0.508), y(0.78)], [x(0.545), y(1)]], mix3(T.mist, T.lamp, 0.3), 0.45);
      for (const s of [-1, 1]) for (const [d, v] of [[92, 0.93], [70, 0.84]]) { box(b, x(0.5) + s * d * U - 5 * U, y(v), 10 * U, 0.16 * b.h, dark(0.4)); lamp(b, x(0.5) + s * d * U, y(v - 0.12), 5 * U, T); } for (let i = 0; i < 18; i++) { const d = b.m.rnd() * 0.3; b.pine(b.x0 + (i % 2 ? 1 - d : d) * b.w, y(1.03), range(0.4, 0.85) * b.h * (1 - d * 1.7), shade('leaf', 0.65), 0.95); } specks(b, 30, T.petal, 5 * U, 0.85);
    },
  },
  // Demon Slayer: a bamboo forest under a big moon.
  bamboo: {
    top({ b, T, of, shade, x, y, U, mid, far, range }) {
      b.keep(b.x0 + 0.335 * b.w, y(0.56), 46 * U); b.disc(b.x0 + 0.335 * b.w, y(0.56), 46 * U, T.snow, { glow: 1.7, alpha: 0.6 }); b.ridge(0.95, 0.2, 400, T.far, T.mist, b.h * 0.24);
      const cane = (u, w, c, a) => { const X = x(u), lean = range(-10, 10) * U; for (let v = 1.02; v > -0.02; v -= 0.13) { const f = 1 - v, g = f + 0.122; line(b, X + lean * f, y(1 - f), X + lean * g, y(1 - g), w, c, a); if (b.m.rnd() < 0.5) for (let k = 0; k < 4; k++) { const t = range(0.2, 1) * (b.m.rnd() < 0.5 ? 1 : -1), r = range(20, 40) * U; b.poly([[X + lean * f, y(1 - f)], [X + lean * f + t * r * 0.5, y(1 - f) + r * 0.05], [X + lean * f + t * r, y(1 - f) + r * 0.42], [X + lean * f + t * r * 0.45, y(1 - f) + r * 0.22]], c, a); } } };
      for (let i = 0; i < 30; i++) { const s = i % 2, d = Math.pow(b.m.rnd(), 1.3) * 0.2; cane(s ? 1 - d : d, range(5, 9) * U, of('leaf', 0.5), 0.4); } b.mistBand(0.75, 0.3, T.mist, 0.5);
      for (const u of [0.004, 0.036, 0.963, 0.995]) cane(u, range(12, 17) * U, T.trunk, 0.92); b.ridge(1.05, 0.12, 200, shade('leaf', 0.2), T.mist, b.h * 0.2, { sides: 0.9 });
    },
    foot({ b, T, of, shade, x, y, U, near, dark, range }) {
      for (let i = 0; i < 60; i++) { const u = b.m.rnd(); line(b, x(u), y(1), x(u + range(-0.006, 0.006)), y(0), range(4, 9) * U, of('trunk', 0.2 + b.m.rnd() * 0.4), 0.55); } b.mistBand(0.6, 0.45, T.mist, 0.55); b.poly([[x(0.4), y(1)], [x(0.485), y(0.5)], [x(0.515), y(0.5)], [x(0.6), y(1)]], T.mist, 0.5);
      for (const s of [-1, 1]) for (let k = 0; k < 4; k++) { const X = x(0.5) + s * (34 + k * 30) * U, h = (0.2 + k * 0.1) * b.h; box(b, X - (2 + k) * U, y(0.72 + k * 0.08), (4 + 2 * k) * U, h, dark(0.4)); lamp(b, X, y(0.72 + k * 0.08) - h, (3 + k * 1.4) * U, T); } for (let i = 0; i < 14; i++) { const d = b.m.rnd() * 0.24, X = x(i % 2 ? 1 - d : d); line(b, X, y(1), X, y(0), range(10, 16) * U, T.dark ? shade('trunk', 0.45) : of('trunk', 0.45), 0.95); }
    },
  },
  // A quiet countryside: a lone tree, a railway and power lines.
  fields: {
    top({ b, T, of, shade, x, y, U, mid, far, range }) {
      cumulus(b, x(0.84), y(0.82), 170 * U, mix3(T.cloud, T.glow, 0.3), 0.32); cumulus(b, x(0.1), y(0.84), 110 * U, T.cloud, 0.28); b.ridge(0.92, 0.14, 420, T.far, T.mist, b.h * 0.2); dunes(b, 0.97, 0.1, of('grass', 0.25), T.mist);
      const X = x(0.12), c = shade('trunk', 0.1); line(b, X, y(1), X + 5 * U, y(0.76), 13 * U, c); line(b, X + 3 * U, y(0.85), X + 34 * U, y(0.74), 6 * U, c); for (const [dx, v, r] of [[-26, 0.73, 38], [18, 0.68, 46], [48, 0.75, 32], [-4, 0.62, 34]]) blob(b, X + dx * U, y(v), r * U, T.leaf, 0.97);
      const P = [0.42, 0.58, 0.74, 0.9]; P.forEach((u, i) => { const h = 0.17 + i * 0.045; line(b, x(u), y(1), x(u), y(1 - h), 3 + i * 0.6, c); for (const k of [0.02, 0.05]) line(b, x(u) - (13 + i * 3) * U, y(1 - h + k), x(u) + (13 + i * 3) * U, y(1 - h + k), 3, c); if (i) sag(b, x(P[i - 1]), y(1 - 0.17 - (i - 1) * 0.045 + 0.02), x(u), y(1 - h + 0.02), 12, 1.5, c, 0.85); });
      const Y = y(0.955); for (let i = 0; i < 4; i++) { const q = x(0.5) + (i - 2) * 62 * U; box(b, q, Y, 58 * U, 24 * U, T.wall); box(b, q, Y - 3 * U, 58 * U, 4 * U, T.accent); for (let k = 0; k < 4; k++) box(b, q + (6 + k * 13) * U, Y - 9 * U, 9 * U, 8 * U, T.lamp, 0.85); } b.ridge(1.04, 0.07, 260, shade('grass', 0.2), T.mist, b.h * 0.2, { sides: 0.5, pines: 6 * U });
    },
    foot({ b, T, of, shade, x, y, U, near, dark, range }) {
      dunes(b, 0.68, 0.16, of('grass', 0.35), T.mist); b.mistBand(0.62, 0.14, T.mist, 0.5); dunes(b, 0.84, 0.16, T.grass, T.mist); const X = x(0.5), c = T.trunk; line(b, X, y(0.86), X + 4 * U, y(0.4), 9 * U, c); for (const [dx, v, r] of [[-26, 0.36, 28], [16, 0.28, 36], [44, 0.4, 24], [0, 0.44, 24]]) blob(b, X + dx * U, y(v), r * U, shade('leaf', 0.1), 0.97);
      dunes(b, 1.02, 0.18, shade('grass', 0.35), shade('grass', 0.5)); for (let i = 0; i < 260; i++) { const q = b.x0 + range(0, b.w), h = range(8, 26) * U; line(b, q, y(1), q + range(-5, 5), y(1) - h, 1.6, shade('grass', 0.7), 0.8); } specks(b, 30, T.lamp, 3.4 * U, 0.85);
    },
  },
  // Deep space: a ringed world, a small moon, and the ground of another one.
  space: {
    top({ b, T, x, y, U, of, shade, range }) {
      b.world(b.x0 + 0.335 * b.w, y(range(0.53, 0.58)), range(40, 50) * U, T.planet, T.planet2, T, T.ring); b.world(b.x0 + 0.655 * b.w, y(range(0.2, 0.3)), range(13, 19) * U, T.rock, T.snowShade, T); b.world(x(0.98), y(0.98), 120 * U, T.planet2, T.nebula[1], T);
      for (let i = 0; i < 2; i++) { const X = x(range(0.1, 0.55)), Y = y(range(0.08, 0.3)), l = range(70, 130) * U; for (let k = 0; k < 40; k++) b.disc(X + l * k / 40, Y + l * 0.32 * k / 40, 1.3 * (1 - k / 40) + 0.3, T.snow, { alpha: 0.7 * (1 - k / 40) }); }
      b.ridge(0.98, 0.18, 240, T.far, T.mist, b.h * 0.2, { sides: 0.5 }); b.ridge(1.06, 0.16, 180, T.near, T.far, b.h * 0.2, { sides: 0.6 });
    },
    foot({ b, T, x, y, U, dark, range }) {
      b.world(x(0.5), y(0.72), 62 * U, T.planet2, T.planet, T); b.ridge(0.86, 0.3, 220, T.far, T.mist, b.h * 0.5, { sides: 0.5 }); b.ridge(1.0, 0.24, 160, dark(0.15), T.near, b.h * 0.5, { sides: 0.2 });
      for (const [u, r] of [[0.64, 17], [0.36, 13]]) { dome(b, x(u), y(0.9), r * U, T.rock, 0.95); dome(b, x(u), y(0.9), r * 0.8 * U, T.lamp, 0.5); line(b, x(u), y(0.9) - r * U, x(u), y(0.9) - r * 1.8 * U, 2, T.rock); }
      for (let i = 0; i < 12; i++) { const X = x(range(0, 1)), Y = y(range(0.9, 0.99)), r = range(8, 24) * U; b.poly(Array.from({ length: 20 }, (_, k) => [X + Math.cos(k / 10 * Math.PI) * r, Y + Math.sin(k / 10 * Math.PI) * r * 0.2]), dark(0.75), 0.8); }
    },
  },
  // The Milky Way over a mountain lake.
  starlake: {
    top({ b, T, U, y }) {
      b.ridge(0.84, 0.36, 380, T.far, T.mist, b.h * 0.22); b.ridge(0.88, 0.2, 260, T.near, mix3(T.near, T.mist, 0.4), b.h * 0.1, { sides: 0.9, pines: 12 * U }); b.mistBand(0.86, 0.04, T.mist, 0.5); water(b, 0.865, T); reflect(b, 0.865, 0.6, T);
    },
    foot({ b, T, x, y, U, dark, shade, range }) {
      b.peak(0.5, 0.62, 0.52, 0.22, T); b.ridge(0.62, 0.28, 220, T.near, T.mist, b.h * 0.3, { sides: 0.8, pines: 10 * U }); water(b, 0.6, T); reflect(b, 0.6, 0.6, T);
      const X = x(0.5), Y = y(0.84); b.poly([[X - 34 * U, Y - 7 * U], [X + 34 * U, Y - 7 * U], [X + 24 * U, Y + 4 * U], [X - 24 * U, Y + 4 * U]], dark(0.9)); line(b, X + 22 * U, Y - 6 * U, X + 22 * U, Y - 24 * U, 2, dark(0.9)); lamp(b, X + 22 * U, Y - 25 * U, 4 * U, T);
    },
  },
};
