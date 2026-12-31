// What happened after the desk sold: did the coin go up again, how far, and which selling rules would have done better?
// It works through every closed trade in the background, a pool every 30 seconds so the free price source is not
// overused, follows each coin for 7 days after the sale, and posts one report when the first pass is done.
// Prices are 15-minute closes with at least $500 traded, so one odd trade does not count as a peak. It changes no setting.
import { db, kv, get, settings, RIDE, CHAINS, sameAddress } from './desk.mjs';
import { decide } from './manager.mjs';
import { tradeLessons } from './hold.mjs';
import { sheet, coinLabel, colors as C, pct } from './cards.mjs';

const DAY = 864e5, FOLLOW = 7 * DAY, STEP = 15 * 60e3, MIN_VOL = 500, ENOUGH = 30;
// Tried on every judged coin by study.mjs, next to the ones above.
export const MORE_PLANS = [['quick', 'Quick: all out at +25%', s => ({ ...s, tp1Pct: 25, tp1SellPct: 100, timeStopMin: 60 })], ['half', 'Half out at +35%, hold the rest for days', s => ({ ...s, tp1SellPct: 50, trailPct: 50, timeStopMin: 1e9, maxHoldHours: 336 })],
  ['tight', 'Tighter stop (8%), hold winners', s => ({ ...s, stopLossPct: 8, trailPct: 35, timeStopMin: 1440, maxHoldHours: 336 })], ['hour', 'Old rules: 1 hour, 24 hours', s => ({ ...s, timeStopMin: 60, maxHoldHours: 24 })]];
export const PLANS = [['now', 'Your exit settings', s => s], ['wide', 'Wider stop (25%)', s => ({ ...s, stopLossPct: 25 })],
  ['patient', 'More patient', s => ({ ...s, tp1Pct: 60, tp1SellPct: 33, trailPct: 30, timeStopMin: 240, maxHoldHours: 72 })], ['runner', 'Conviction rules: hold for a big run', s => ({ ...s, ...RIDE })],
  ['before', 'Rules before Dec 31', s => ({ ...s, trailPct: 20, timeStopMin: 2880, maxHoldHours: 336 })]];
const table = () => db.exec('CREATE TABLE IF NOT EXISTS after_sale (position_id INTEGER PRIMARY KEY, sold REAL, high REAL, high_at INTEGER, low REAL, last REAL, trades INTEGER, plans TEXT, checked INTEGER, tries INTEGER DEFAULT 0)');

// The same buy, sold by other rules, on the same prices. Result in % after fees and slippage; both sides cost the same for every plan.
export function replay(candles, p, r, s) {
  const x = { opened_at: p.opened_at, entry_price: p.entry_price, entry_liq: null, peak_price: 0, stop_price: p.entry_price * (1 - r.stopLossPct / 100), tp1_done: 0 }, cost = (s.feePct + s.slipPct) / 100;
  let left = 1, got = 0, price = p.entry_price;
  for (const c of candles) {
    if (c.t + STEP <= p.opened_at) continue;
    price = c.c; const d = decide(x, price, null, r, c.t + STEP); x.peak_price = d.peak; x.stop_price = d.stop;
    if (!d.reason) continue;
    got += left * d.fraction * price; left *= 1 - d.fraction;
    if (d.reason === 'TAKE_PROFIT') { x.tp1_done = 1; x.stop_price = Math.max(x.stop_price, x.entry_price * 1.02); }
    if (left < 1e-6) break;
  }
  return ((got + left * price) * (1 - cost) / p.entry_price - 1) * 100;   // entry_price already holds the cost of buying
}
export function measure(candles, p, sold, s, now = Date.now()) {
  const near = candles.filter(c => Math.abs(c.t - p.closed_at) <= 3600e3);
  // A chart that prices the other coin of the pair, or a different scale, is not evidence.
  if (near.length && !near.some(c => c.c > sold / 5 && c.c < sold * 5)) return null;
  const after = candles.filter(c => c.t >= p.closed_at && c.t < p.closed_at + FOLLOW && c.v >= MIN_VOL);
  const top = after.reduce((a, c) => !a || c.c > a.c ? c : a, null), before = after.filter(c => top && c.t <= top.t);
  const whole = candles.length && candles[0].t <= p.opened_at + STEP && now - p.opened_at >= 2 * DAY;
  return { high: top?.c ?? null, high_at: top?.t ?? null, low: before.length ? Math.min(...before.map(c => c.c)) : null, last: after.at(-1)?.c ?? null, trades: after.length,
    plans: whole ? Object.fromEntries(PLANS.map(([id, , f]) => [id, +replay(candles.filter(c => c.t < p.opened_at + FOLLOW), p, f(s), s).toFixed(2)])) : null };
}

const waiting = (now, limit = 1) => db.prepare(`SELECT p.chain, p.pair, MIN(COALESCE(a.checked, 0)) seen, MAX(p.closed_at) closed FROM positions p LEFT JOIN after_sale a ON a.position_id = p.id
  WHERE p.status = 'closed' AND p.pair IS NOT NULL AND p.closed_at < ? AND COALESCE(a.tries, 0) < 5 AND (a.checked IS NULL OR (a.checked < ? AND a.checked < p.closed_at + ?)) GROUP BY p.chain, p.pair ORDER BY seen, closed LIMIT ?`).all(now - STEP * 2, now - DAY / 2, FOLLOW, limit);
export async function step(now = Date.now()) {
  table();
  const [w] = waiting(now); if (!w) return false;
  const rows = db.prepare("SELECT * FROM positions WHERE status = 'closed' AND chain = ? AND pair = ?").all(w.chain, w.pair), s = settings();
  const miss = () => { for (const p of rows) db.prepare('INSERT INTO after_sale (position_id, tries) VALUES (?, 1) ON CONFLICT(position_id) DO UPDATE SET tries = tries + 1').run(p.id); };
  let j;
  try {
    const until = Math.min(now, Math.max(...rows.map(p => p.closed_at)) + FOLLOW);
    j = await get(`https://api.geckoterminal.com/api/v2/networks/${CHAINS[w.chain].gecko}/pools/${w.pair}/ohlcv/minute?aggregate=15&limit=1000&currency=usd&token=base&before_timestamp=${Math.ceil(until / 1000)}`, 'gecko', null);
  } catch (e) { if (!e.budget && !e.refused) miss(); return true; }
  if (j.meta?.base?.address && !sameAddress(w.chain, j.meta.base.address, rows[0].token)) { miss(); return true; }
  const candles = (j.data?.attributes?.ohlcv_list || []).map(c => ({ t: c[0] * 1000, c: +c[4], v: +c[5] })).filter(c => c.c > 0).sort((a, b) => a.t - b.t);
  for (const p of rows) {
    const sold = db.prepare("SELECT quote_price q FROM fills WHERE position_id = ? AND side = 'sell' ORDER BY id DESC LIMIT 1").get(p.id)?.q || p.last_price;
    const m = sold > 0 ? measure(candles, p, sold, s, now) : null;
    if (!m) { db.prepare('INSERT INTO after_sale (position_id, tries) VALUES (?, 1) ON CONFLICT(position_id) DO UPDATE SET tries = tries + 1').run(p.id); continue; }
    db.prepare(`INSERT INTO after_sale (position_id, sold, high, high_at, low, last, trades, plans, checked) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(position_id) DO UPDATE SET
      sold = excluded.sold, high = excluded.high, high_at = excluded.high_at, low = excluded.low, last = excluded.last, trades = excluded.trades, plans = COALESCE(excluded.plans, plans), checked = excluded.checked`)
      .run(p.id, sold, m.high, m.high_at, m.low, m.last, m.trades, m.plans && JSON.stringify(m.plans), now);
  }
  return true;
}

const mean = a => a.reduce((x, y) => x + y, 0) / (a.length || 1);
const WHY = { STOP_LOSS: 'Stop loss', TIME_STOP: 'Went nowhere', TRAILING_STOP: 'Trailing stop', BREAKEVEN_STOP: 'Break-even stop', LIQUIDITY_PULLED: 'Liquidity pulled', MAX_HOLD: 'Held too long', TURNED_WEAK: 'Turned weak' };
export function findings() {
  table();
  const rows = db.prepare(`SELECT p.id, p.was_lane, p.symbol, p.name, p.chain, p.token, p.opened_at, p.closed_at, p.exit_reason, p.pnl_usd, p.cost_usd, a.* FROM positions p JOIN after_sale a ON a.position_id = p.id WHERE p.status = 'closed' AND a.checked IS NOT NULL ORDER BY p.closed_at`).all();
  const total = db.prepare("SELECT COUNT(*) n FROM positions WHERE status = 'closed'").get().n;
  const up = r => r.high ? (r.high / r.sold - 1) * 100 : null;
  // One line per coin: the sale it ran furthest from.
  const best = new Map(); for (const r of rows) { const k = r.chain + r.token, v = up(r); if (!best.has(k) || (v ?? -1e9) > (up(best.get(k)) ?? -1e9)) best.set(k, r); }
  const coins = [...best.values()].map(r => ({ ...r, up: up(r) })).sort((a, b) => (b.up ?? -1e9) - (a.up ?? -1e9));
  const reasons = Object.entries(Object.groupBy(rows, r => r.exit_reason)).map(([k, v]) => ({ k, n: v.length, ran: v.filter(r => up(r) >= 50).length })).filter(x => x.n >= 5).sort((a, b) => b.n - a.n).slice(0, 5);
  // Plans: one buy per coin and hour, no random picks. A plan must beat today's rules in the older half and the newer half.
  const buys = new Map(); for (const r of rows) if (r.plans && r.was_lane !== 'random') { const k = r.chain + r.token + Math.floor(r.opened_at / 3600e3); if (!buys.has(k)) buys.set(k, JSON.parse(r.plans)); }
  const tests = [...buys.values()].filter(t => PLANS.every(([id]) => Number.isFinite(t[id]))), half = tests.length >> 1;
  const plans = PLANS.map(([id, name]) => ({ id, name, avg: mean(tests.map(t => t[id])), old: mean(tests.slice(0, half).map(t => t[id])), recent: mean(tests.slice(half).map(t => t[id])) })), base = plans[0];
  const better = tests.length >= ENOUGH ? plans.slice(1).filter(p => p.old > base.old && p.recent > base.recent).sort((a, b) => b.avg - a.avg)[0] || null : null;
  return { total, checked: rows.length, coins, reasons, tests: tests.length, plans, better };
}
const tone = v => v > 0 ? C.up : v < 0 ? C.down : C.ink2;
export function soldCards(f = findings(), test = null) {
  const n = f.coins.length, over = x => f.coins.filter(c => c.up >= x).length;
  if (!n) return sheet({ kicker: 'After the sale', title: 'Still collecting prices', sub: `${f.total} closed trades to go back over. This fills in on its own.` });
  const ran = f.coins.filter(c => c.up >= 20).slice(0, 8), t = tradeLessons();
  return sheet({ kicker: 'After the sale', title: over(20) ? `${over(20)} of ${n} coins went up 20% or more after being sold` : `None of ${n} coins went up 20% after being sold`, sub: `Highest price within 7 days of the sale. ${f.checked} of ${f.total} closed trades checked so far.`, foot: 'Paper trades · 15-minute prices · nobody sells at the exact top', blocks: [
    { facts: [['Up 50% or more', `${over(50)} of ${n}`], ['Doubled or more', `${over(100)} of ${n}`], ['Up 10x or more', `${over(900)} of ${n}`], ['Never rose above sale', `${f.coins.filter(c => !(c.up > 0)).length} of ${n}`]] },
    ran.length && { head: 'Biggest runs after selling' }, ran.length && { rows: ran.map(c => [coinLabel(c), pct(c.up, 0), C.up, `Trade made ${pct(c.pnl_usd / c.cost_usd * 100)} · sold: ${(WHY[c.exit_reason] || 'closed').toLowerCase()} · peak ${((c.high_at - c.closed_at) / 3600e3).toFixed(1)} h later`]) },
    f.reasons.length && { head: 'Rose 50% or more, by why it sold' }, f.reasons.length && { rows: f.reasons.map(x => [WHY[x.k] || x.k, `${x.ran} of ${x.n}`]) },
    { head: 'The same buys with other selling rules' }, f.tests ? { rows: f.plans.map(p => [p.name, pct(p.avg) + ' a trade', tone(p.avg)]) } : null,
    { text: !f.tests ? 'Needs trades at least 2 days old.' : f.tests < ENOUGH ? `Only ${f.tests} buys so far. ${ENOUGH} are needed before this means much.` : f.better ? `${f.better.name} beat your exit settings in both the older and the newer half of ${f.tests} buys.` : `No other plan beat your exit settings in both halves of ${f.tests} buys.`, font: 'sans16' },
    test && { text: `The bigger test of selling rules has tried ${test.done} coins that passed the safety check${test.left ? `, ${test.left} to go` : ''}. The report goes to logs.`, font: 'sans16' },
    { head: 'What its own trades taught it' }, t.lessons.length ? { list: t.lessons.map(x => x.text) } : null, { text: t.n < t.need ? `${t.n} coins bought and sold so far. It starts adjusting after ${t.need}.` : `From ${t.n} coins bought and sold, ${t.won} made money. These add or take points when it buys and when it decides to hold.`, font: 'sans16' }] });
}

export function startAftermath({ post }) {
  table();
  let busy = false, tried = 0;
  setInterval(async () => {
    if (busy) return; busy = true;
    try { const more = await step(); if (!more && !kv.get('after-sale-sent', false) && Date.now() - tried > 30 * 60e3 && findings().checked) { tried = Date.now(); post(() => soldCards(), () => kv.set('after-sale-sent', true)); } }
    catch (e) { console.error('after-sale check', e.message); }
    finally { busy = false; }
  }, 30e3).unref();
}
