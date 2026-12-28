// Manager: watches every open paper position every 20 seconds and calls the exits for the Executor.
//   Liquidity pulled   pool liquidity fell 40% under entry: get out now (rug warning)
//   Stop loss          price at or under the stop (fills at the real price, so gaps show as they would)
//   Take profit        up your target: sell part, move the stop to break-even
//   Trailing stop      after taking profit, the stop follows the peak at your trailing distance
//   Went nowhere       still under +10% after your time limit: free the money for something better
//   Held too long      your maximum hold time, unless the coin is still strong and in profit
//   Turned weak        nothing behind it any more (hold.mjs) and losing money after the first hour
// A strong coin is not sold for standing still and gets a looser trailing stop. The stop loss is the same for every coin.
// A missing price never triggers a sell (an outage is not a crash); only after 6 hours without data does it close
// at the last known price. Also saves each lane's equity every 5 minutes for the charts.
import { bot } from './bots.mjs';
import { holdPoints } from './study.mjs';
import { addMore } from './conviction.mjs';
import { health, smooth, mood, fromTrades, STRONG, EVERY } from './hold.mjs';
import { db, settings, pairs, matchesPool, kv, lane, LANES, exitRules, parse } from './desk.mjs';

const ROUND = 20e3, SNAP = 5 * 60e3, LOST = 6 * 3600e3;
let me = null, busy = false;

export function startManager() {
  me = bot('manager', { name: 'Manager', does: 'Watches every open paper position and calls the exits: stop loss, take profit, trailing stop, time limits and pulled liquidity.' });
  setInterval(round, ROUND).unref();
}

function exit(pos, reason, fraction = 1) {
  const waiting = db.prepare("SELECT id, fraction FROM orders WHERE position_id = ? AND side = 'sell' AND status = 'pending'").get(pos.id);
  // A part-sale still waiting for a price must not hold up getting out completely.
  if (waiting) { if (fraction > waiting.fraction) db.prepare('UPDATE orders SET fraction = ?, reason = ? WHERE id = ?').run(fraction, reason, waiting.id); return; }
  db.prepare(`INSERT INTO orders (at, lane, side, position_id, chain, token, pair, symbol, name, fraction, reason) VALUES (?, ?, 'sell', ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(Date.now(), pos.lane, pos.id, pos.chain, pos.token, pos.pair, pos.symbol, pos.name, fraction, reason);
}
export const closeByYou = id => { const p = db.prepare("SELECT * FROM positions WHERE id = ? AND status = 'open'").get(id); if (!p) return false; exit(p, 'CLOSED_BY_YOU'); return true; };

// The stop for this price, and what to do now. r: the lane's exit rules.
export function decide(p, price, liq, r, now, paused = false) {
  const peak = Math.max(p.peak_price || 0, price), age = now - p.opened_at, entry = p.entry_price;
  const strong = p.mood === 'strong', trail = strong ? Math.max(r.trailPct, STRONG.trailPct) : r.trailPct;
  let stop = p.stop_price;
  // A coin bought under the short-lived 30% stop for strong coins gets the normal one back.
  if (!paused && !p.tp1_done && stop < entry) stop = Math.max(stop, entry * (1 - r.stopLossPct / 100));
  if (!paused && (p.tp1_done || (r.trailFrom && peak >= entry * (1 + r.trailFrom / 100)))) stop = Math.max(stop, p.tp1_done ? 0 : entry * 1.02, peak * (1 - trail / 100));
  const call = (reason, fraction = 1) => ({ peak, stop, reason, fraction });
  if (liq != null && p.entry_liq && liq < p.entry_liq * 0.6) return call('LIQUIDITY_PULLED');
  if (price <= stop) return call(!p.tp1_done && stop < entry ? 'STOP_LOSS' : stop > entry * 1.03 ? 'TRAILING_STOP' : 'BREAKEVEN_STOP');
  if (!p.tp1_done && price >= entry * (1 + r.tp1Pct / 100)) return call('TAKE_PROFIT', r.tp1SellPct / 100);
  if (p.mood === 'weak' && age > 3600e3 && price < entry * 0.98) return call('TURNED_WEAK');
  if (!strong && !p.tp1_done && age > r.timeStopMin * 60e3 && price < entry * 1.1) return call('TIME_STOP');
  if (age > r.maxHoldHours * 3600e3 && !(strong && price > entry)) return call('MAX_HOLD');
  return call(null);
}

// Looks at what is behind the coin and remembers the verdict with the position.
export function judge(p, d, now = Date.now()) {
  const f = parse(p.decision_id && db.prepare('SELECT features FROM decisions WHERE id = ?').get(p.decision_id)?.features, {});
  const held = holdPoints(f, p.name, p.symbol), h = health(d, p, f, Math.max(-1.5, Math.min(1.5, fromTrades(f, kv.get('trade-lessons', null), p.name, p.symbol) / 8 + held / 10)));
  if (!h) return;
  p.health = smooth(p.health, h.points); p.mood = mood(p.health, p.mood); if (p.mood === 'strong' && held < STRONG.points) p.mood = 'normal'; p.health_at = now;
  p.health_why = (p.mood === 'weak' ? h.bad : p.mood === 'strong' ? h.good : [...h.bad.slice(0, 2), ...h.good.slice(0, 1)]).slice(0, 3).join(', ');
  db.prepare('UPDATE positions SET health = ?, health_at = ?, mood = ?, health_why = ? WHERE id = ?').run(p.health, now, p.mood, p.health_why, p.id);
}

export async function round() {
  if (busy) return;
  busy = true;
  try {
    const s = settings(), now = Date.now();
    const open = db.prepare("SELECT * FROM positions WHERE status = 'open'").all();
    // The Manager keeps protecting open positions even while paused: pausing only stops it from tightening stops.
    const byChain = {};
    for (const p of open) (byChain[p.chain] = byChain[p.chain] || []).push(p);
    for (const [chain, ps] of Object.entries(byChain)) {
      let got = new Map();
      try { got = await pairs(chain, [...new Set(ps.map(p => p.token))], me, Object.fromEntries(ps.map(p => [p.token, p.pair]))); } catch (e) { me.fail(e, 'Prices did not come back; positions held'); continue; }
      for (const p of ps) {
        if (!db.prepare("SELECT 1 FROM positions WHERE id = ? AND status = 'open' AND remaining = ?").get(p.id, p.remaining)) continue;
        const d = matchesPool(p, got.get(p.token)) ? got.get(p.token) : null, price = d && +d.priceUsd, liq = d && d.liquidity && d.liquidity.usd;
        if (!price) { if (now - (p.last_seen || p.opened_at) > LOST) exit(p, 'DATA_LOST'); continue; }
        if (now - (p.health_at || 0) >= EVERY) judge(p, d, now);
        const x = decide(p, price, liq, exitRules(p.lane, s), now, me.paused), mcap = d.marketCap || d.fdv || null;
        db.prepare('UPDATE positions SET last_price = ?, last_liq = ?, last_mcap = ?, last_seen = ?, peak_price = ?, stop_price = ? WHERE id = ?').run(price, liq ?? p.last_liq, mcap, now, x.peak, x.stop, p.id);
        if (x.reason) exit(p, x.reason, x.fraction);
        else if (!me.paused) {
          const [more, why] = addMore({ ...p, stop_price: x.stop }, price, liq, d, s, now);
          if (more) db.prepare(`INSERT INTO orders (at, lane, side, decision_id, position_id, chain, token, pair, symbol, name, usd, reason) VALUES (?, ?, 'buy', ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(now, p.lane, p.decision_id, p.id, p.chain, p.token, p.pair, p.symbol, p.name, more, why);
        }
      }
    }
    if (now - kv.get('equity-at', 0) >= SNAP) {
      kv.set('equity-at', now);
      for (const id of Object.keys(LANES)) {
        if (!s.lanes[id] && !db.prepare('SELECT 1 FROM positions WHERE lane = ? LIMIT 1').get(id)) continue;
        const L = lane(id, s);
        db.prepare('INSERT INTO equity (at, lane, equity, cash, open_value) VALUES (?, ?, ?, ?, ?)').run(now, id, L.equity, L.cash, L.openValue);
      }
    }
    const n = open.length;
    me.done(n ? `Watching ${n} open position${n === 1 ? '' : 's'}` : 'No open positions');
  } catch (e) { me.fail(e, 'Round failed'); }
  finally { busy = false; }
}
