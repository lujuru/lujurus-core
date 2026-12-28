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
    for (const ch of String(text)) { const g = f.g[ch] || f.g['?']; w += g[0] + spacing * S; }
    return (w - (text.length ? spacing * S : 0)) / S;
  }
  fit(font, text, max, spacing = 0) {
    text = String(text);
    if (this.measure(font, text, spacing) <= max) return text;
    while (text.length > 1 && this.measure(font, text + '…', spacing) > max) text = text.slice(0, -1);
    return text.trimEnd() + '…';
  }
  // Text with its top at y (1× units). align: left, right, center.
  text(font, text, x, y, color, { spacing = 0, align = 'left', max = null } = {}) {
    const f = fonts()[font], c = rgb(color);
    text = max ? this.fit(font, text, max, spacing) : String(text);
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
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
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

function frame(w, h, lane, at, label) {
  const c = new Card(w, h);
  c.gradient(C.bg1, C.bg2);
  c.rect(20, 20, w - 40, h - 40, 22, C.card, { border: C.line });
  // header: PAPER badge, lane, time
  const bw = c.measure('mono11', 'PAPER', 1.6) + 22;
  c.rect(44, 42, bw, 24, 12, C.paper);
  c.text('mono11', 'PAPER', 44 + 11, 47, C.paperInk, { spacing: 1.6 });
  let x = 44 + bw + 16;
  if (lane) { c.circle(x + 4, 54, 4.5, C.lane[lane] || C.ink3); x += 16; x += c.text('mono11', (LANE[lane] || lane).toUpperCase() + ' LANE', x, 47, C.ink2, { spacing: 1.6 }) + 14; }
  if (label) c.text('mono11', label.toUpperCase(), x, 47, C.ink3, { spacing: 1.6 });
  c.text('mono11', stamp(at), w - 44, 47, C.ink3, { spacing: 1.2, align: 'right' });
  return c;
}
function footer(c, text) { c.text('mono11', text.toUpperCase(), 44, c.h - 52, C.ink3, { spacing: 1.4, max: c.w - 88 }); }
// Stop · entry · target rail, like the Positions tab.
function rail(c, x, y, w, { stopPct, tpPct, nowPct }) {
  const lo = -stopPct * 1.25, hi = tpPct * 1.25, at = v => x + clamp((v - lo) / (hi - lo), 0, 1) * w;
  c.rect(x, y, at(0) - x, 6, 3, '#f3c9cf'); c.rect(at(0), y, x + w - at(0), 6, 3, '#c5e9db');
  c.rect(at(-stopPct) - 1, y - 7, 2, 20, 1, C.down); c.rect(at(0) - 1, y - 7, 2, 20, 1, C.ink3); c.rect(at(tpPct) - 1, y - 7, 2, 20, 1, C.up);
  if (nowPct != null) { c.circle(at(nowPct), y + 3, 10, '#ffffff'); c.circle(at(nowPct), y + 3, 7.5, nowPct >= 0 ? C.up : C.down); }
  c.text('mono11', 'STOP ' + pct(-stopPct, 0), at(-stopPct), y + 22, C.down, { spacing: 1, align: 'center' });
  c.text('mono11', 'ENTRY', at(0), y + 22, C.ink3, { spacing: 1, align: 'center' });
  c.text('mono11', 'TARGET ' + pct(tpPct, 0), at(tpPct), y + 22, C.up, { spacing: 1, align: 'center' });
}
function stat(c, x, y, label, value, color = C.ink) { c.text('mono11', label.toUpperCase(), x, y, C.ink3, { spacing: 1.4 }); c.text('bold22', value, x, y + 20, color); }

/* ---------- the cards ---------- */
// side: buy | partial | sell. p: position row, extra: { fill, usd, pnl, reason, setup, score, s(settings) }
export function tradeCard(side, p, e) {
  const W = 900, H = 440, c = frame(W, H, p.lane, e.at || Date.now(), null);
  const word = side === 'buy' ? 'BOUGHT' : side === 'partial' ? 'TOOK PROFIT' : 'SOLD';
  const wc = side === 'buy' ? C.amb : side === 'partial' ? C.up : (e.pnl >= 0 ? C.up : C.down);
  const tw = c.measure('mono13', word, 2) + 24;
  c.rect(44, 92, tw, 28, 8, side === 'buy' ? C.ambSoft : side === 'partial' || e.pnl >= 0 ? C.upSoft : C.downSoft);
  c.text('mono13', word, 56, 98, wc, { spacing: 2 });
  c.text('bold64', c.fit('bold64', p.symbol || '?', 470), 44, 132, C.ink);
  if (p.token) c.text('mono11', c.fit('mono11', (p.chain ? p.chain.toUpperCase() + '  ' : '') + 'CA ' + p.token, 520, 1), 44, 206, C.ink2, { spacing: 1 });
  if (side === 'buy') {
    c.text('bold44', money(e.usd), W - 44, 140, C.ink, { align: 'right' });
    c.text('sans16', 'paper position', W - 44, 196, C.ink3, { align: 'right' });
    stat(c, 44, 236, 'Entry cap', short(p.entry_mcap)); stat(c, 230, 236, 'Liquidity', short(p.entry_liq)); stat(c, 416, 236, 'Setup', e.setup || '--'); stat(c, 602, 236, 'Score', e.score != null ? String(Math.round(e.score)) : '--');
    rail(c, 60, 318, W - 120, { stopPct: e.s.stopLossPct, tpPct: e.s.tp1Pct, nowPct: 0 });
  } else {
    const ppct = side === 'partial' ? (e.fill / p.entry_price - 1) * 100 : (p.proceeds_usd / p.cost_usd - 1) * 100;
    const big = side === 'partial' ? '+' + money(e.usd) : signed(e.pnl);
    c.text('bold64', big, W - 44, 126, wc, { align: 'right' });
    c.text('bold22', side === 'partial' ? 'back · price ' + pct(ppct) : pct(ppct), W - 44, 202, wc, { align: 'right' });
    stat(c, 44, 236, 'In', money(p.cost_usd)); stat(c, 230, 236, side === 'partial' ? 'Sold' : 'Out', side === 'partial' ? Math.round(e.fraction * 100) + '%' : money(p.proceeds_usd));
    stat(c, 416, 236, 'Held', dur((e.at || Date.now()) - p.opened_at)); stat(c, 602, 236, 'Exit', e.reasonText || '--', side === 'partial' ? C.up : C.ink);
    rail(c, 60, 318, W - 120, { stopPct: e.s.stopLossPct, tpPct: e.s.tp1Pct, nowPct: ppct });
  }
  footer(c, 'Simulated paper trade · fees, price impact and slippage included');
  return c.png();
}

// One position, laid out like the Positions tab in HQ. p: positionOut() row, s: settings.
const price = n => n == null || !isFinite(n) ? '--' : n >= 1 ? '$' + n.toFixed(4) : '$' + n.toPrecision(4);
export function positionCard(p, s, now = Date.now()) {
  const W = 900, H = 560, open = p.status === 'open', c = frame(W, H, p.lane, now, open ? null : 'Closed');
  const col = p.pnl >= 0 ? C.up : C.down;
  const w = c.text('bold44', c.fit('bold44', p.symbol || '?', 520), 44, 84, C.ink);
  if (p.name && p.name.toLowerCase() !== String(p.symbol).toLowerCase() && w < 480) c.text('sans16', p.name, 44 + w + 14, 106, C.ink3, { max: W - 102 - w });
  const pw = c.text('bold44', signed(p.pnl), 44, 138, col);
  c.text('bold22', pct(p.pnlPct), 44 + pw + 14, 158, col);
  // stop, entry and target on the same scale as HQ
  const x = 44, y = 220, rw = W - 88, target = p.entry_price * (1 + s.tp1Pct / 100);
  const lo = p.entry_price * (1 - s.stopLossPct / 100), hi = target * (p.tp1_done ? 1.6 : 1);
  const at = v => x + clamp((v - lo) / (hi - lo), 0, 1) * rw, e = at(p.entry_price);
  c.rect(x, y, e - x, 6, 3, '#f3c9cf'); c.rect(e, y, x + rw - e, 6, 3, '#c5e9db');
  c.rect(at(p.stop_price) - 1, y - 8, 2, 22, 1, C.down); c.rect(e - 1, y - 8, 2, 22, 1, C.ink3);
  if (!p.tp1_done) c.rect(at(target) - 1, y - 8, 2, 22, 1, C.up);
  const dot = clamp(at(p.last_price || p.entry_price), x + 9, x + rw - 9); c.circle(dot, y + 3, 11, '#ffffff'); c.circle(dot, y + 3, 8, C.ink);
  c.text('mono13', 'stop ' + price(p.stop_price), x, y + 24, C.ink2); c.text('mono13', 'entry ' + price(p.entry_price), W / 2, y + 24, C.ink2, { align: 'center' });
  c.text('mono13', p.tp1_done ? 'trailing' : 'target ' + price(target), W - 44, y + 24, C.ink2, { align: 'right' });
  const peak = (p.peak_price / p.entry_price - 1) * 100;
  [['In', money(p.cost_usd)], [open ? 'Worth now' : 'Out', money(p.value + p.proceeds_usd)], ['Held', dur((p.closed_at || now) - p.opened_at)],
    ['Entry cap', short(p.entry_mcap)], [open ? 'Cap now' : 'Last cap', short(p.last_mcap)], ['Peak', pct(peak), C.up],
    ['Setup', p.setup || '--'], ['Score', String(p.score ?? '--')], ['Liquidity', short(p.last_liq)]]
    .forEach(([l, v, k], i) => stat(c, 44 + (i % 3) * 280, 280 + Math.floor(i / 3) * 62, l, v, k));
  const note = !open ? 'Sold: ' + (p.exitText || 'closed') + '.' : p.tp1_done ? 'Profit taken on part; the rest rides with a trailing stop.' : null;
  if (note) c.text('sans16', note, 44, 470, C.ink2, { max: W - 88 });
  const age = p.last_seen ? Math.max(0, Math.round((now - p.last_seen) / 1000)) : null;
  footer(c, 'Simulated paper trade · ' + (!open ? 'final result' : age == null ? 'no price yet, showing entry' : 'price from ' + (age < 90 ? age + 's' : dur(age * 1000)) + ' ago'));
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
  c.text('bold44', c.fit('bold44', d.symbol || '?', 440), 44, 92, C.ink);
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
