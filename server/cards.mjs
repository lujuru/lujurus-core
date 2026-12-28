// Alert cards: small PNG images in HQ's look (light studio theme, Schibsted Grotesk and IBM Plex Mono),
// drawn with plain Node (no packages): a tiny canvas with anti-aliased shapes, pre-rendered glyphs from
// assets/fonts.bin, and a PNG encoder. Cards never contain links, contract addresses or the HQ name.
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
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;

// The fonts hold plain Latin letters only: straighten quotes, drop accents and emoji, mark the rest with a question mark.
export const clean = s => String(s ?? '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/↗/g, '').replace(/[\p{Extended_Pictographic}\u200b-\u200f\ufe0f\u{1f1e6}-\u{1f1ff}\u{1f3fb}-\u{1f3ff}]/gu, '').replace(/[À-ɏ]/g, ch => ch.normalize('NFD')[0]).replace(/\s+/g, ' ');

// What to call a coin on a card: its symbol, or its name or address when the fonts cannot draw the symbol.
export const coinLabel = p => [p.symbol, p.name].find(x => x && /[A-Za-z0-9]/.test(clean(x)) && !/[^\x20-\x7e·−→•≥…×]/.test(clean(x).trim())) || (p.token ? p.token.slice(0, 6) + '…' : '?');

export class Card {
  constructor(w, h) { this.w = w; this.h = h; this.W = w * S; this.H = h * S; this.px = new Uint8Array(this.W * this.H * 3).fill(255); }
  blend(i, c, a) { if (a <= 0) return; if (a > 1) a = 1; const p = this.px, o = i * 3; p[o] += (c[0] - p[o]) * a; p[o + 1] += (c[1] - p[o + 1]) * a; p[o + 2] += (c[2] - p[o + 2]) * a; }
  gradient(c1, c2) {
    const a = rgb(c1), b = rgb(c2);
    for (let y = 0; y < this.H; y++) for (let x = 0; x < this.W; x++) {
      const t = clamp((x / this.W) * 0.35 + (y / this.H) * 0.65, 0, 1), o = (y * this.W + x) * 3;
      this.px[o] = a[0] + (b[0] - a[0]) * t; this.px[o + 1] = a[1] + (b[1] - a[1]) * t; this.px[o + 2] = a[2] + (b[2] - a[2]) * t;
    }
  }
  // Rounded rectangle with soft edges; optional border.
  rect(x, y, w, h, r, color, { border = null, alpha = 1 } = {}) {
    x *= S; y *= S; w *= S; h *= S; r *= S;
    const c = rgb(color), bc = border && rgb(border);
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
    cx *= S; cy *= S; r *= S; const c = rgb(color);
    for (let y = Math.floor(cy - r - 1); y <= cy + r + 1; y++) for (let x = Math.floor(cx - r - 1); x <= cx + r + 1; x++) {
      if (x < 0 || y < 0 || x >= this.W || y >= this.H) continue;
      this.blend(y * this.W + x, c, clamp(r - Math.hypot(x + 0.5 - cx, y + 0.5 - cy) + 0.5, 0, 1) * alpha);
    }
  }
  // Thick anti-aliased polyline. pts in 1× units.
  line(pts, color, width = 2, alpha = 1) {
    const c = rgb(color), hw = width * S / 2;
    for (let k = 1; k < pts.length; k++) {
      const ax = pts[k - 1][0] * S, ay = pts[k - 1][1] * S, bx = pts[k][0] * S, by = pts[k][1] * S;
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
    const c = rgb(color);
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
    const n = Math.round(size * S), side = Math.min(img.w, img.h), ox = (img.w - side) >> 1, oy = (img.h - side) >> 1, X = Math.round(x * S), Y = Math.round(y * S);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const cover = clamp(n / 2 - Math.hypot(i + 0.5 - n / 2, j + 0.5 - n / 2) + 0.5, 0, 1); if (!cover || X + i >= this.W || Y + j >= this.H) continue;
      const x0 = Math.floor(i / n * side), x1 = Math.max(x0 + 1, Math.floor((i + 1) / n * side)), y0 = Math.floor(j / n * side), y1 = Math.max(y0 + 1, Math.floor((j + 1) / n * side));
      let r = 0, g = 0, b = 0, a = 0;
      for (let v = y0; v < y1; v++) for (let u = x0; u < x1; u++) { const o = ((v + oy) * img.w + u + ox) * 4, k = img.rgba[o + 3]; r += img.rgba[o] * k; g += img.rgba[o + 1] * k; b += img.rgba[o + 2] * k; a += k; }
      if (a) this.blend((Y + j) * this.W + X + i, [r / a, g / a, b / a], cover * a / ((x1 - x0) * (y1 - y0) * 255));
    }
  }
  // Text with its top at y (1× units). align: left, right, center.
  text(font, text, x, y, color, { spacing = 0, align = 'left', max = null } = {}) {
    const f = fonts()[font], c = rgb(color);
    text = max ? this.fit(font, text, max, spacing) : clean(text);
    let w = this.measure(font, text, spacing);
    let pen = (align === 'right' ? x - w : align === 'center' ? x - w / 2 : x) * S;
    const top = y * S;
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
const LANE = { main: 'Main', runner: 'Runner', revival: 'Revival', early: 'Early', momentum: 'Momentum', random: 'Random' };

const SW = 640, IN = 36, IW = SW - IN * 2;   // phone-friendly cards: width, margin, inner width
function frame(w, h, lane, at, label) {
  const c = new Card(w, h);
  c.gradient(C.bg1, C.bg2);
  c.rect(20, 20, w - 40, h - 40, 22, C.card, { border: C.line });
  // header: PAPER badge, lane, time
  const F = w < 900 ? 'mono13' : 'mono11', L = w < 900 ? IN : 44, bw = c.measure(F, 'PAPER', 1.6) + 22;
  c.rect(L, 40, bw, 28, 14, C.paper);
  c.text(F, 'PAPER', L + 11, w < 900 ? 45 : 47, C.paperInk, { spacing: 1.6 });
  let x = L + bw + 16;
  if (lane) { c.circle(x + 4, 54, 4.5, C.lane[lane] || C.ink3); x += 16; x += c.text(F, (LANE[lane] || lane).toUpperCase() + (w < 900 ? '' : ' LANE'), x, w < 900 ? 45 : 47, C.ink2, { spacing: 1.6 }) + 14; }
  if (label) c.text(F, label.toUpperCase(), x, w < 900 ? 45 : 47, C.ink3, { spacing: 1.6 });
  c.text(F, stamp(at), w - L, w < 900 ? 45 : 47, C.ink3, { spacing: 1, align: 'right' });
  return c;
}
function footer(c, text) { const L = c.w < 900 ? IN : 44; c.text('mono11', text.toUpperCase(), L, c.h - 52, C.ink3, { spacing: 1, max: c.w - L * 2 }); }
const stats = (c, y, list) => list.forEach(([l, v, k], i) => { const x = IN + (i % 3) * (IW / 3), top = y + Math.floor(i / 3) * 62; c.text('mono13', l.toUpperCase(), x, top, C.ink3, { spacing: 1.2 }); c.text('bold22', v, x, top + 21, k || C.ink, { max: (i === list.length - 1 && i % 3 === 0 ? IW : IW / 3) - 10 }); });
// Stop · entry · target rail, like the Positions tab.
function rail(c, x, y, w, { stopPct, tpPct, nowPct }) {
  const lo = -stopPct * 1.25, hi = tpPct * 1.25, at = v => x + clamp((v - lo) / (hi - lo), 0, 1) * w;
  c.rect(x, y, at(0) - x, 6, 3, '#f3c9cf'); c.rect(at(0), y, x + w - at(0), 6, 3, '#c5e9db');
  c.rect(at(-stopPct) - 1, y - 7, 2, 20, 1, C.down); c.rect(at(0) - 1, y - 7, 2, 20, 1, C.ink3); c.rect(at(tpPct) - 1, y - 7, 2, 20, 1, C.up);
  if (nowPct != null) { c.circle(at(nowPct), y + 3, 10, '#ffffff'); c.circle(at(nowPct), y + 3, 7.5, nowPct >= 0 ? C.up : C.down); }
  c.text('mono13', 'STOP ' + pct(-stopPct, 0), at(-stopPct), y + 22, C.down, { align: 'center' });
  c.text('mono13', 'ENTRY', at(0), y + 22, C.ink3, { spacing: 1, align: 'center' });
  c.text('mono13', 'TARGET ' + pct(tpPct, 0), at(tpPct), y + 22, C.up, { align: 'center' });
}

/* ---------- the cards ---------- */
// The holding block, laid out like John's Fomo app: value and profit on top, coins and percent under them, then entry and invested.
export const coins = n => n == null || !isFinite(n) ? '--' : n >= 1e9 ? +(n / 1e9).toPrecision(4) + 'B' : n >= 1e6 ? +(n / 1e6).toPrecision(4) + 'M' : n >= 1e3 ? +(n / 1e3).toPrecision(4) + 'K' : String(+n.toPrecision(4));
function holding(c, y, { value, pnl, percent, amount, label, entryCap, entryPrice, invested }) {
  const R = c.w - IN, col = pnl > 0.004 ? C.up : pnl < -0.004 ? C.down : C.ink2, big = signed(pnl), bw = c.measure('bold44', big), pt = percent == null || !isFinite(percent) ? '--' : Math.abs(percent).toFixed(2) + '%', pw = c.measure('sans20', pt);
  c.text('bold44', money(value), IN, y, C.ink, { max: IW - bw - 16 }); c.text('bold44', big, R, y, col, { align: 'right' });
  c.text('sans20', `${coins(amount)} ${label}`, IN, y + 56, C.ink2, { max: IW - pw - 50 }); c.text('sans20', pt, R, y + 56, C.ink2, { align: 'right' });
  const tx = R - pw - 20, ty = y + 64, up = percent >= 0;   // the small triangle, drawn row by row
  for (let k = 0; k < 9; k++) { const w = 1 + (up ? k : 8 - k) * 1.5; c.rect(tx + 6 - w / 2, ty + k, w, 1.2, 0, col); }
  for (let x = IN; x < R; x += 10) c.rect(x, y + 98, 4, 1.5, 0, C.line);
  const e = entryCap ? short(entryCap) + ' MC' : price(entryPrice), l = c.text('sans16', 'Avg. entry', IN, y + 118, C.ink3), inv = money(invested), iw = c.text('bold22', inv, R, y + 113, C.ink, { align: 'right' }) ?? c.measure('bold22', inv);
  c.text('bold22', e, IN + (l || c.measure('sans16', 'Avg. entry')) + 14, y + 113, C.ink); c.text('sans16', 'Invested', R - c.measure('bold22', inv) - 14, y + 118, C.ink3, { align: 'right' });
}
const price = n => n == null || !isFinite(n) ? '--' : n >= 1 ? '$' + n.toFixed(4) : '$' + n.toPrecision(4);
const MOOD = { strong: 'Strong, worth holding', normal: 'Normal, your exit settings apply', weak: 'Weak, sold if it keeps losing' };

// side: buy | partial | sell. p: position row, extra: { fill, quote, qty, usd, pnl, reason, setup, score, s(settings) }
export function tradeCard(side, p, e) {
  const W = SW, H = side === 'buy' ? 518 : 580, c = frame(W, H, p.lane, e.at || Date.now(), null), label = coinLabel(p), at = e.at || Date.now();
  const cost = p.cost_usd, amount = side === 'buy' ? e.qty ?? p.qty : side === 'partial' ? (p.qty || 0) - (e.qty || 0) : p.qty;
  const value = side === 'buy' ? (amount && e.quote ? amount * e.quote : e.usd ?? cost) : side === 'partial' ? amount * (e.fill || 0) : p.proceeds_usd;
  const pnl = side === 'sell' ? e.pnl ?? value - cost : side === 'partial' ? value + (e.usd || 0) - cost : value - cost, percent = cost ? pnl / cost * 100 : null;
  const word = side === 'buy' ? 'BOUGHT' : side === 'partial' ? 'TOOK PROFIT' : 'SOLD', wc = side === 'buy' ? C.amb : pnl >= 0 ? C.up : C.down, tw = c.measure('mono13', word, 2) + 24;
  c.rect(IN, 88, tw, 28, 8, side === 'buy' ? C.ambSoft : pnl >= 0 ? C.upSoft : C.downSoft); c.text('mono13', word, IN + 12, 94, wc, { spacing: 2 });
  c.text('bold22', label, IN + tw + 14, 88, C.ink, { max: IW - tw - 14 });
  holding(c, 134, { value, pnl, percent, amount, label, entryCap: p.entry_mcap, entryPrice: p.entry_price, invested: cost });
  const held = ['Held', dur(at - p.opened_at)], exit = ['Why', e.reasonText || '--'];
  stats(c, 298, side === 'buy' ? [['Liquidity', short(p.entry_liq)], ['Score', e.score != null ? String(Math.round(e.score)) : '--'], ['Setup', e.setup || '--']]
    : side === 'partial' ? [['Cashed out', money(e.usd), C.up], ['Sold', Math.round(e.fraction * 100) + '% of it'], held, exit] : [['Got back', money(p.proceeds_usd)], held, ['Peak', p.peak_price ? pct((p.peak_price / p.entry_price - 1) * 100) : '--', C.up], exit]);
  rail(c, IN + 22, H - 124, IW - 44, { stopPct: e.s.stopLossPct, tpPct: e.s.tp1Pct, nowPct: side === 'partial' ? (e.fill / p.entry_price - 1) * 100 : side === 'sell' ? percent : 0 });
  footer(c, side === 'partial' ? 'Paper trade · still holding the rest' : 'Paper trade · fees and slippage included');
  return c.png();
}

// One position. p: positionOut() row, s: the lane's exit rules.
export function positionCard(p, s, now = Date.now()) {
  const W = SW, open = p.status === 'open', H = open && p.mood && p.tp1_done ? 654 : 610, c = frame(W, H, p.lane, now, open ? null : 'Closed'), label = coinLabel(p);
  const w = c.text('bold22', label, IN, 88, C.ink, { max: IW });
  if (p.name && p.name.toLowerCase() !== label.toLowerCase() && w < IW * 0.6) c.text('sans16', p.name, IN + w + 12, 93, C.ink3, { max: IW - w - 12 });
  holding(c, 134, { value: open ? p.value : p.proceeds_usd, pnl: p.pnl, percent: p.pnlPct, amount: open ? p.remaining : p.qty, label, entryCap: p.entry_mcap, entryPrice: p.entry_price, invested: p.cost_usd });
  // stop, entry and target on the same scale as HQ
  const x = IN, y = 306, rw = IW, target = p.entry_price * (1 + s.tp1Pct / 100);
  const lo = Math.min(p.stop_price ?? Infinity, p.entry_price * (1 - s.stopLossPct / 100)), hi = target * (p.tp1_done ? 1.6 : 1);
  const at = v => x + clamp((v - lo) / (hi - lo), 0, 1) * rw, e = at(p.entry_price);
  c.rect(x, y, e - x, 6, 3, '#f3c9cf'); c.rect(e, y, x + rw - e, 6, 3, '#c5e9db');
  c.rect(at(p.stop_price) - 1, y - 8, 2, 22, 1, C.down); c.rect(e - 1, y - 8, 2, 22, 1, C.ink3);
  if (!p.tp1_done) c.rect(at(target) - 1, y - 8, 2, 22, 1, C.up);
  const dot = clamp(at(p.last_price || p.entry_price), x + 9, x + rw - 9); c.circle(dot, y + 3, 11, '#ffffff'); c.circle(dot, y + 3, 8, C.ink);
  c.text('mono13', 'stop ' + price(p.stop_price), x, y + 24, C.ink2); c.text('mono13', 'entry ' + price(p.entry_price), W / 2, y + 24, C.ink2, { align: 'center' });
  c.text('mono13', p.tp1_done ? 'trailing' : 'target ' + price(target), W - IN, y + 24, C.ink2, { align: 'right' });
  const peak = (p.peak_price / p.entry_price - 1) * 100;
  stats(c, 366, [[open ? 'Cap now' : 'Last cap', short(p.last_mcap)], ['Held', dur((p.closed_at || now) - p.opened_at)], ['Peak', pct(peak), C.up],
    ['Liquidity', short(p.last_liq)], ['Setup', p.setup || '--'], ['Score', String(p.score ?? '--')]]);
  const out = p.tp1_done && p.proceeds_usd > 0 ? `${money(p.proceeds_usd)} already cashed out and counted in the profit.` : null;
  const lines = open ? [p.mood && `${MOOD[p.mood]}: ${p.health_why || ''}.`, out] : ['Sold: ' + (p.exitText || 'closed') + '.'];
  lines.filter(Boolean).forEach((t, i) => wrap('sans16', t, IW, 2).forEach((l, k) => c.text('sans16', l, IN, 502 + i * 46 + k * 22, C.ink2)));
  const age = p.last_seen ? Math.max(0, Math.round((now - p.last_seen) / 1000)) : null;
  footer(c, 'Paper trade · ' + (!open ? 'final result' : age == null ? 'no price yet, showing entry' : 'price from ' + (age < 90 ? age + 's' : dur(age * 1000)) + ' ago'));
  return c.png();
}

// lanes: [{ id, name, equity, start, today, trades, winRate, open }], series: [[t, equity]] for Main, totals
export function dailyCard({ at, lanes, series, title = 'Daily P&L', note, span = 'today' }) {
  const W = 900, H = 376 + 46 * Math.max(4, lanes.length), c = frame(W, H, null, at, 'Paper desk');
  const main = lanes.find(l => l.id === 'main') || lanes[0];
  const today = lanes.filter(l => l.id !== 'random').reduce((a, l) => a + l.today, 0);
  c.text('mono13', title.toUpperCase(), 44, 96, C.ink3, { spacing: 2 });
  c.text('bold64', signed(today), 44, 118, today >= 0 ? C.up : C.down);
  c.text('sans16', span + ' across every lane except Random' + (note ? ' · ' + note : ''), 44, 196, C.ink2, { max: 430 });
  // Main lane equity chart, right side
  const cx = 500, cy = 96, cw = 356, ch = 120;
  c.text('mono11', 'MAIN LANE · ' + money(main.equity), cx, cy, C.ink3, { spacing: 1.4 });
  if (series && series.length > 1) {
    const vs = series.map(p => p[1]), lo = Math.min(...vs, main.start), hi = Math.max(...vs, main.start), span = hi - lo || 1;
    const t0 = series[0][0], t1 = series[series.length - 1][0];
    const pts = series.map(([t, v]) => [cx + (t - t0) / Math.max(1, t1 - t0) * cw, cy + 22 + (1 - (v - lo) / span) * (ch - 26)]);
    const by = cy + 22 + (1 - (main.start - lo) / span) * (ch - 26);
    for (let x = cx; x < cx + cw; x += 8) c.rect(x, by, 4, 1, 0, C.line);
    const col = main.equity >= main.start ? C.up : C.down;
    c.area(pts, cy + ch, col, 0.14); c.path(pts, col, 2.4); c.circle(pts[pts.length - 1][0], pts[pts.length - 1][1], 4.5, col);
  } else c.text('sans14', 'Chart fills in as the desk records equity.', cx, cy + 40, C.ink3);
  // lane table
  const y0 = 252, cols = [44, 250, 420, 590, 720];
  c.rect(44, y0 - 10, W - 88, 1, 0, C.line);
  ['Lane', 'Balance', span === 'today' ? 'Today' : 'P&L', 'Trades', 'Win rate'].forEach((h, i) => c.text('mono11', h.toUpperCase(), i ? cols[i] + 120 : cols[i], y0, C.ink3, { spacing: 1.4, align: i ? 'right' : 'left' }));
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
  footer(c, 'Simulated paper results · Random lane is the control group');
  return c.png();
}

// The Analyst's reasoning, step by step, for a BUY signal.
export function signalCard(d, steps) {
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
   { steps: [{ state, name, text }] } { bars: [[value or null]] } { report: { logo, score, name, label, rug } } { rule } */
const PAGE = 560;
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
export function sheet({ kicker, title, tag, side, sideColor, sub, blocks = [], foot, at = Date.now() }) {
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
  return pages.map((page, n) => {
    const last = page.at(-1), H = Math.round(Math.max(150, (last ? last[0] + last[1].h : headH) + tail + 6)), c = new Card(SW, H);
    c.gradient(C.bg1, C.bg2); c.rect(12, 12, SW - 24, H - 24, 22, C.card, { border: C.line });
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
}
export const colors = C, sinceText = ms => dur(Math.max(0, ms));
