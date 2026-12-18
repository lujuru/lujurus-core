// Manager: watches every open paper position every 20 seconds and calls the exits for the Executor.
//   Liquidity pulled   pool liquidity fell 40% under entry: get out now (rug warning)
//   Stop loss          price at or under the stop (fills at the real price, so gaps show as they would)
//   Take profit        up your target: sell part, move the stop to break-even
//   Trailing stop      after taking profit, the stop follows the peak at your trailing distance
//   Went nowhere       still under +10% after your time limit: free the money for something better
//   Held too long      your maximum hold time
// A missing price never triggers a sell (an outage is not a crash); only after 6 hours without data does it close
// at the last known price. Also saves each lane's equity every 5 minutes for the charts.
import { bot } from './bots.mjs';
import { db, settings, pairs, matchesPool, kv, lane, LANES } from './desk.mjs';

const ROUND = 20e3, SNAP = 5 * 60e3, LOST = 6 * 3600e3;
let me = null, busy = false;

export function startManager() {
  me = bot('manager', { name: 'Manager', does: 'Watches every open paper position and calls the exits: stop loss, take profit, trailing stop, time limits and pulled liquidity.' });
  setInterval(round, ROUND).unref();
}

function exit(pos, reason, fraction = 1) {
  if (db.prepare("SELECT 1 FROM orders WHERE position_id = ? AND side = 'sell' AND status = 'pending'").get(pos.id)) return;
  db.prepare(`INSERT INTO orders (at, lane, side, position_id, chain, token, pair, symbol, name, fraction, reason) VALUES (?, ?, 'sell', ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(Date.now(), pos.lane, pos.id, pos.chain, pos.token, pos.pair, pos.symbol, pos.name, fraction, reason);
}
export const closeByYou = id => { const p = db.prepare("SELECT * FROM positions WHERE id = ? AND status = 'open'").get(id); if (!p) return false; exit(p, 'CLOSED_BY_YOU'); return true; };

async function round() {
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
        const peak = Math.max(p.peak_price || 0, price);
        const mcap = d.marketCap || d.fdv || null;
        let stop = p.stop_price;
        if (p.tp1_done && !me.paused) stop = Math.max(stop, peak * (1 - s.trailPct / 100));
        db.prepare('UPDATE positions SET last_price = ?, last_liq = ?, last_mcap = ?, last_seen = ?, peak_price = ?, stop_price = ? WHERE id = ?').run(price, liq ?? p.last_liq, mcap, now, peak, stop, p.id);
        const age = now - p.opened_at;
        if (liq != null && p.entry_liq && liq < p.entry_liq * 0.6) exit(p, 'LIQUIDITY_PULLED');
        else if (price <= stop) exit(p, p.tp1_done ? (stop > p.entry_price * 1.03 ? 'TRAILING_STOP' : 'BREAKEVEN_STOP') : 'STOP_LOSS');
        else if (!p.tp1_done && price >= p.entry_price * (1 + s.tp1Pct / 100)) exit(p, 'TAKE_PROFIT', s.tp1SellPct / 100);
        else if (!p.tp1_done && age > s.timeStopMin * 60e3 && price < p.entry_price * 1.1) exit(p, 'TIME_STOP');
        else if (age > s.maxHoldHours * 3600e3) exit(p, 'MAX_HOLD');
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
