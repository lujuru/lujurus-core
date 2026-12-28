// Reads a coin picture (PNG or JPEG) for the research card, without packages. Anything unusual returns null, and the card goes without it.
import zlib from 'node:zlib';
const SMALL = 1024;   // coin pictures; art.mjs allows more
export function readPng(b, MAX = SMALL) {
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
export function readJpeg(b, MAX = SMALL) {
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
export const readPicture = (b, max) => readPng(b, max) || readJpeg(b, max);

/* ---------- writing JPEG ----------
   A card with a picture behind it is 3 to 5 MB as PNG and Discord takes 10 MB a message. Baseline JPEG, full colour detail, so text stays sharp. */
const QY = [16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99];
const QC = [17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99].concat(Array(32).fill(99));
const DCB = [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0], DCV = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const ACB = [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 125];
const ACV = [...Buffer.from('01020300041105122131410613516107227114328191a1082342b1c11552d1f02433627282090a161718191a25262728292a3435363738393a434445464748494a535455565758595a636465666768696a737475767778797a838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae1e2e3e4e5e6e7e8e9eaf1f2f3f4f5f6f7f8f9fa', 'hex')];
const codes = (bits, vals) => { const out = []; let code = 0, k = 0; for (let n = 0; n < 16; n++) { for (let i = 0; i < bits[n]; i++) out[vals[k++]] = [code++, n + 1]; code <<= 1; } return out; };
const HDC = codes(DCB, DCV), HAC = codes(ACB, ACV), CT = Float32Array.from(COS.flat());
export function writeJpeg(px, W, H, quality = 88) {
  const sc = quality < 50 ? 5000 / quality : 200 - quality * 2, q = t => t.map(v => Math.max(1, Math.min(255, Math.floor((v * sc + 50) / 100)))), qy = q(QY), qc = q(QC);
  let out = Buffer.allocUnsafe(W * H + 4096), n = 0, acc = 0, cnt = 0;
  const byte = v => { if (n + 8 > out.length) { const b = Buffer.allocUnsafe(out.length * 2); out.copy(b, 0, 0, n); out = b; } out[n++] = v; };
  const word = v => { byte(v >> 8); byte(v & 255); }, bits = (v, len) => { acc = (acc << len) | (v & ((1 << len) - 1)); cnt += len; while (cnt >= 8) { const b = (acc >> (cnt - 8)) & 255; byte(b); if (b === 255) byte(0); cnt -= 8; } acc &= (1 << cnt) - 1; };
  word(0xffd8); for (const [i, t] of [[0, qy], [1, qc]]) { word(0xffdb); word(67); byte(i); for (let k = 0; k < 64; k++) byte(t[ZIG[k]]); }
  word(0xffc0); word(17); byte(8); word(H); word(W); byte(3); for (const [i, t] of [[1, 0], [2, 1], [3, 1]]) { byte(i); byte(0x11); byte(t); }
  for (const [id, b, v] of [[0, DCB, DCV], [16, ACB, ACV]]) { word(0xffc4); word(19 + v.length); byte(id); b.forEach(byte); v.forEach(byte); }
  word(0xffda); word(12); byte(3); for (const i of [1, 2, 3]) { byte(i); byte(0); } byte(0); byte(63); byte(0);
  const blk = [new Float32Array(64), new Float32Array(64), new Float32Array(64)], tmp = new Float32Array(64), zz = new Int32Array(64), last = [0, 0, 0], size = v => 32 - Math.clz32(v < 0 ? -v : v);
  for (let by = 0; by < H; by += 8) for (let bx = 0; bx < W; bx += 8) {
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
      const o = (Math.min(H - 1, by + y) * W + Math.min(W - 1, bx + x)) * 3, R = px[o], G = px[o + 1], B = px[o + 2], k = y * 8 + x;
      blk[0][k] = 0.299 * R + 0.587 * G + 0.114 * B - 128; blk[1][k] = -0.168736 * R - 0.331264 * G + 0.5 * B; blk[2][k] = 0.5 * R - 0.418688 * G - 0.081312 * B;
    }
    for (let c = 0; c < 3; c++) {
      const b = blk[c], t = c ? qc : qy;
      for (let y = 0; y < 8; y++) for (let u = 0; u < 8; u++) { let s = 0; for (let x = 0; x < 8; x++) s += b[y * 8 + x] * CT[x * 8 + u]; tmp[y * 8 + u] = s; }
      for (let v = 0; v < 8; v++) for (let u = 0; u < 8; u++) { let s = 0; for (let y = 0; y < 8; y++) s += tmp[y * 8 + u] * CT[y * 8 + v]; b[v * 8 + u] = s; }
      let end = 0; for (let k = 0; k < 64; k++) { zz[k] = Math.round(b[ZIG[k]] / t[ZIG[k]]); if (zz[k] && k) end = k; }
      const d = zz[0] - last[c]; last[c] = zz[0]; let s = size(d); bits(HDC[s][0], HDC[s][1]); if (s) bits(d < 0 ? d + (1 << s) - 1 : d, s);
      let run = 0; for (let k = 1; k <= end; k++) { const v = zz[k]; if (!v) { run++; continue; } while (run > 15) { bits(HAC[0xf0][0], HAC[0xf0][1]); run -= 16; } s = size(v); const h = HAC[run << 4 | s]; bits(h[0], h[1]); bits(v < 0 ? v + (1 << s) - 1 : v, s); run = 0; }
      if (end < 63) bits(HAC[0][0], HAC[0][1]);
    }
  }
  if (cnt) bits((1 << (8 - cnt)) - 1, 8 - cnt);
  word(0xffd9); return out.subarray(0, n);
}
// How to send a drawn card: its type and file name.
export const isJpeg = b => b?.[0] === 0xff && b[1] === 0xd8;
export const asFile = (b, name) => isJpeg(b) ? { type: 'image/jpeg', name: name.replace(/\.png$/, '.jpg') } : { type: 'image/png', name };
