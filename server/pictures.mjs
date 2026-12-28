// Reads a coin picture (PNG or JPEG) for the research card, without packages. Anything unusual returns null, and the card goes without it.
import zlib from 'node:zlib';
const MAX = 1024;
export function readPng(b) {
  try {
    if (b.length < 45 || b.readUInt32BE(0) !== 0x89504e47) return null;
    let w, h, depth, type, pal, trns; const data = [];
    for (let i = 8; i + 12 <= b.length;) {
      const len = b.readUInt32BE(i), kind = b.toString('latin1', i + 4, i + 8), d = b.subarray(i + 8, i + 8 + len);
      if (kind === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); depth = d[8]; type = d[9]; if (!w || !h || w > MAX || h > MAX || d[12] || ![8, 16].includes(depth) && type !== 3 && type !== 0) return null; }
      else if (kind === 'PLTE') pal = d; else if (kind === 'tRNS') trns = d; else if (kind === 'IDAT') data.push(d); else if (kind === 'IEND') break;
      i += 12 + len;
    }
    const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type]; if (!ch) return null;
    const bpp = Math.max(1, ch * depth >> 3), row = Math.ceil(w * ch * depth / 8), raw = zlib.inflateSync(Buffer.concat(data), { maxOutputLength: (row + 1) * h + 64 });
    if (raw.length < (row + 1) * h) return null;
    const px = Buffer.alloc(row * h), rgba = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) {
      const f = raw[y * (row + 1)];
      for (let x = 0; x < row; x++) {
        const a = x >= bpp ? px[y * row + x - bpp] : 0, up = y ? px[(y - 1) * row + x] : 0, c = x >= bpp && y ? px[(y - 1) * row + x - bpp] : 0, p = a + up - c, pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c);
        px[y * row + x] = raw[y * (row + 1) + 1 + x] + (f === 1 ? a : f === 2 ? up : f === 3 ? (a + up) >> 1 : f === 4 ? (pa <= pb && pa <= pc ? a : pb <= pc ? up : c) : 0);
      }
      const at = (x, k) => depth === 8 ? px[y * row + x * ch + k] : depth === 16 ? px[y * row + (x * ch + k) * 2] : (px[y * row + (x * depth >> 3)] >> (8 - depth - (x * depth & 7))) & ((1 << depth) - 1);
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        if (type === 3) { const n = at(x, 0); rgba.set([pal[n * 3], pal[n * 3 + 1], pal[n * 3 + 2], trns && n < trns.length ? trns[n] : 255], o); }
        else if (ch < 3) { const v = depth < 8 ? at(x, 0) * 255 / ((1 << depth) - 1) : at(x, 0); rgba.set([v, v, v, ch === 2 ? at(x, 1) : 255], o); }
        else rgba.set([at(x, 0), at(x, 1), at(x, 2), ch === 4 ? at(x, 3) : 255], o);
      }
    }
    return { w, h, rgba };
  } catch { return null; }
}

// JPEG, ordinary and progressive (DEX Screener sends progressive). Reference: ITU-T T.81.
const ZIG = [0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63];
const COS = Array.from({ length: 8 }, (_, x) => Array.from({ length: 8 }, (_, u) => (u ? 1 : Math.SQRT1_2) * Math.cos((2 * x + 1) * u * Math.PI / 16) / 2));
export function readJpeg(b) {
  try {
    if (b[0] !== 0xff || b[1] !== 0xd8) return null;
    const qt = [], dc = [], ac = []; let f = null, every = 0, pos = 2;
    while (pos + 4 <= b.length) {
      if (b[pos] !== 0xff) { pos++; continue; }
      const m = b[pos + 1]; if (m === 0xff || m === 0 || (m >= 0xd0 && m <= 0xd8)) { pos += m === 0xff ? 1 : 2; continue; } if (m === 0xd9) break;
      const len = b.readUInt16BE(pos + 2), end = pos + 2 + len; let i = pos + 4;
      if (m === 0xdb) while (i < end) { const t = b[i++], q = qt[t & 15] = new Uint16Array(64); for (let k = 0; k < 64; k++) { q[ZIG[k]] = t >> 4 ? b.readUInt16BE(i) : b[i]; i += t >> 4 ? 2 : 1; } }
      else if (m === 0xc4) while (i < end) {
        const t = b[i++], counts = b.subarray(i, i += 16), codes = new Map(); let code = 0;
        for (let n = 1; n <= 16; n++, code <<= 1) for (let k = 0; k < counts[n - 1]; k++) codes.set(1 << n | code++, b[i++]);
        (t >> 4 ? ac : dc)[t & 15] = codes;
      }
      else if (m === 0xdd) every = b.readUInt16BE(i);
      else if (m >= 0xc0 && m <= 0xc2) {
        const h = b.readUInt16BE(i + 1), w = b.readUInt16BE(i + 3), n = b[i + 5]; if (f || b[i] !== 8 || !w || !h || w > MAX || h > MAX || (n !== 1 && n !== 3)) return null;
        f = { w, h, prog: m === 0xc2, c: Array.from({ length: n }, (_, k) => ({ id: b[i + 6 + k * 3], h: b[i + 7 + k * 3] >> 4, v: b[i + 7 + k * 3] & 15, q: b[i + 8 + k * 3] })) };
        if (f.c.some(c => !c.h || !c.v || c.h > 4 || c.v > 4)) return null;
        f.hm = Math.max(...f.c.map(c => c.h)); f.vm = Math.max(...f.c.map(c => c.v)); f.mx = Math.ceil(w / 8 / f.hm); f.my = Math.ceil(h / 8 / f.vm);
        for (const c of f.c) { c.bw = Math.ceil(Math.ceil(w * c.h / f.hm) / 8); c.bh = Math.ceil(Math.ceil(h * c.v / f.vm) / 8); c.row = f.mx * c.h; c.data = new Int16Array(c.row * f.my * c.v * 64); }
      }
      else if (m > 0xc2 && m < 0xd0 && m !== 0xc8 && m !== 0xcc) return null;
      else if (m === 0xda) { if (!f) return null; pos = scan(b, i, end, f, dc, ac, every); continue; }
      pos = end;
    }
    if (!f) return null;
    for (const c of f.c) paint(c, qt[c.q]);
    const rgba = new Uint8ClampedArray(f.w * f.h * 4), at = (c, x, y) => c.px[Math.floor(y * c.v / f.vm) * c.row * 8 + Math.floor(x * c.h / f.hm)];
    for (let y = 0, o = 0; y < f.h; y++) for (let x = 0; x < f.w; x++, o += 4) {
      const Y = at(f.c[0], x, y), B = f.c[1] ? at(f.c[1], x, y) - 128 : 0, R = f.c[2] ? at(f.c[2], x, y) - 128 : 0;
      rgba[o] = Y + 1.402 * R; rgba[o + 1] = Y - 0.344136 * B - 0.714136 * R; rgba[o + 2] = Y + 1.772 * B; rgba[o + 3] = 255;
    }
    return { w: f.w, h: f.h, rgba };
  } catch { return null; }
}
function scan(b, i, start, f, dc, ac, every) {
  const n = b[i++], cs = []; for (let k = 0; k < n; k++, i += 2) { const c = f.c.find(x => x.id === b[i]); c.dc = dc[b[i + 1] >> 4]; c.ac = ac[b[i + 1] & 15]; c.pred = 0; cs.push(c); }
  const from = b[i], to = b[i + 1], high = b[i + 2] >> 4, low = b[i + 2] & 15, plus = 1 << low, minus = -1 << low; let p = start, hold = 0, left = 0, run = 0;
  const bit = () => { if (!left) { if (p >= b.length || (b[p] === 0xff && b[p + 1] !== 0)) return 0; hold = b[p++]; if (hold === 0xff) p++; left = 8; } return hold >> --left & 1; };
  const bits = k => { let v = 0; while (k--) v = v << 1 | bit(); return v; }, signed = k => { if (!k) return 0; const v = bits(k); return v < 1 << (k - 1) ? v - (1 << k) + 1 : v; };
  const huff = t => { let c = 1; for (let k = 0; k < 16; k++) { c = c << 1 | bit(); const v = t.get(c); if (v !== undefined) return v; } throw new Error('bad code'); };
  const block = (c, o) => {
    const d = c.data; let k = from;
    const fix = z => { if (bit() && !(Math.abs(d[z]) & plus)) d[z] += d[z] > 0 ? plus : minus; };
    if (!f.prog || !from) {
      if (high) { if (bit()) d[o] |= plus; } else d[o] = (c.pred += signed(huff(c.dc))) * plus;
      if (f.prog) return;
      for (k = 1; k < 64; k++) { const rs = huff(c.ac), s = rs & 15, r = rs >> 4; if (!s) { if (r < 15) break; k += 15; continue; } k += r; d[o + ZIG[k]] = signed(s); }
    } else if (!high) {
      if (run) { run--; return; }
      for (; k <= to; k++) { const rs = huff(c.ac), s = rs & 15, r = rs >> 4; if (!s) { if (r < 15) { run = (1 << r) - 1 + bits(r); break; } k += 15; continue; } k += r; d[o + ZIG[k]] = signed(s) * plus; }
    } else {
      if (!run) for (; k <= to; k++) {
        const rs = huff(c.ac); let r = rs >> 4, v = 0;
        if (rs & 15) v = bit() ? plus : minus; else if (r < 15) { run = (1 << r) + bits(r); break; }
        for (; k <= to; k++) { const z = o + ZIG[k]; if (d[z]) fix(z); else if (--r < 0) break; }
        if (v && k <= to) d[o + ZIG[k]] = v;
      }
      if (run) { for (; k <= to; k++) { const z = o + ZIG[k]; if (d[z]) fix(z); } run--; }
    }
  };
  const one = n === 1 && cs[0], total = one ? one.bw * one.bh : f.mx * f.my;
  for (let m = 0; m < total; m++) {
    if (every && m && m % every === 0) { left = 0; run = 0; while (p < b.length - 1 && !(b[p] === 0xff && b[p + 1] >= 0xd0 && b[p + 1] <= 0xd7)) { if (b[p] === 0xff && b[p + 1] > 0 && b[p + 1] !== 0xff) return p; p++; } p += 2; for (const c of cs) c.pred = 0; }
    if (one) block(one, (Math.floor(m / one.bw) * one.row + m % one.bw) * 64);
    else for (const c of cs) for (let v = 0; v < c.v; v++) for (let h = 0; h < c.h; h++) block(c, ((Math.floor(m / f.mx) * c.v + v) * c.row + m % f.mx * c.h + h) * 64);
  }
  while (p < b.length - 1 && !(b[p] === 0xff && b[p + 1] > 0 && b[p + 1] !== 0xff && !(b[p + 1] >= 0xd0 && b[p + 1] <= 0xd7))) p++;
  return p;
}
function paint(c, q) {
  const wide = c.row * 8, tmp = new Float64Array(64); c.px = new Uint8ClampedArray(c.data.length);
  for (let o = 0, n = 0; o < c.data.length; o += 64, n++) {
    for (let v = 0; v < 8; v++) for (let x = 0; x < 8; x++) { let s = 0; for (let u = 0; u < 8; u++) { const k = c.data[o + v * 8 + u]; if (k) s += k * q[v * 8 + u] * COS[x][u]; } tmp[v * 8 + x] = s; }
    const base = Math.floor(n / c.row) * 8 * wide + n % c.row * 8;
    for (let x = 0; x < 8; x++) for (let y = 0; y < 8; y++) { let s = 128; for (let v = 0; v < 8; v++) s += tmp[v * 8 + x] * COS[y][v]; c.px[base + y * wide + x] = s; }
  }
}
export const readPicture = b => readPng(b) || readJpeg(b);
