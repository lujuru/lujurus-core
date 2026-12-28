// Executor: fills paper orders. Buys come from Risk, sells from the Manager (or from you in HQ).
// Every fill asks for a fresh price first, so the delay between deciding and filling is real, then charges the
// fee, the price impact your order size would have on that pool's liquidity, and a little slippage.
// Paper only: it records numbers in the desk database. There is no wallet or real order code.
import { bot, post } from './bots.mjs';
import { check } from './risk.mjs';
import { addStop, MOST } from './conviction.mjs';
import { db, settings, running, log, lane, pairs, matchesPool, version, fillBuy, fillSell, usd } from './desk.mjs';

const ROUND = 5e3;
let me = null, busy = false;

export function startExecutor() {
  me = bot('executor', { name: 'Executor', does: 'Fills paper buy and sell orders at a fresh price, with fees, price impact and slippage included.' });
  setInterval(round, ROUND).unref();
}

export async function round() {
  if (busy) return;
  // Sells always run, even when the desk is stopped, so a stop never leaves an exit unfilled.
  const stopped = me.paused || !running();
  const list = db.prepare(`SELECT * FROM orders WHERE status = 'pending' ${stopped ? "AND side = 'sell'" : ''} ORDER BY side DESC, id LIMIT 40`).all();
  if (!list.length) { me.beat(stopped ? (me.paused ? 'Paused (sells still go through)' : 'Desk stopped (sells still go through)') : 'No orders waiting'); return; }
  busy = true;
  let filled = 0;
  try {
    const byChain = {};
    for (const o of list) (byChain[o.chain] = byChain[o.chain] || []).push(o);
    for (const [chain, os] of Object.entries(byChain)) {
      let got = new Map();
      try { got = await pairs(chain, [...new Set(os.map(o => o.token))], me, Object.fromEntries(os.filter(o => o.pair).map(o => [o.token, o.pair]))); }
      catch (e) { me.fail(e, 'No fresh prices; orders wait'); }
      for (const o of os) {
        if (o.side === 'buy' && (me.paused || !running())) continue;
        const p = matchesPool(o, got.get(o.token)) ? got.get(o.token) : null, price = p && +p.priceUsd, liq = p && p.liquidity && p.liquidity.usd;
        try { if (settle(o, price, liq)) filled++; }
        catch (e) { me.fail(e, `Order ${o.id} failed`); db.prepare("UPDATE orders SET status = 'failed', note = ? WHERE id = ?").run(String(e.message).slice(0, 200), o.id); }
      }
    }
    me.done(filled ? `Filled ${filled} order${filled === 1 ? '' : 's'}` : 'Waiting for prices');
  } catch (e) { me.fail(e, 'Order cycle failed'); } finally { busy = false; }
}

function giveUp(o, note) { db.prepare("UPDATE orders SET status = 'cancelled', note = ?, done_at = ? WHERE id = ?").run(note, Date.now(), o.id); }

// After the network wait, validate and commit all accounting as one synchronous unit.
export function settle(o, price, liq) {
  if (!db.prepare("SELECT 1 FROM orders WHERE id = ? AND status = 'pending'").get(o.id)) return false;
  const s = settings();
  db.exec('BEGIN IMMEDIATE');
  try {
    const filled = o.side === 'buy' ? buy(o, price, liq, s) : sell(o, price, liq, s);
    db.exec('COMMIT');
    return filled;
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

function buy(o, price, liq, s) {
  if (o.position_id) return add(o, price, liq, s);
  if (!running() || me?.paused) return false;
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(liq) || liq < 0) {
    db.prepare('UPDATE orders SET tries = tries + 1 WHERE id = ?').run(o.id);
    if (o.tries >= 4) giveUp(o, 'no fresh price after 5 tries');
    return false;
  }
  if (Date.now() - o.at > 3 * 60e3) { giveUp(o, 'too old: the signal went stale before a price came back'); return false; }
  if (liq < s.minLiquidity) { giveUp(o, 'pool below minimum liquidity at fill'); return false; }
  const signal = db.prepare('SELECT at, version, score, setup FROM decisions WHERE id = ?').get(o.decision_id);
  if (!signal || signal.version !== version(s) || (o.lane !== 'random' && Date.now() - signal.at > 180000)) {
    giveUp(o, 'signal expired or strategy changed'); return false;
  }
  const [ok, reason, cap] = check(o.lane, { ...o, ...signal, liq }, s, true);
  if (!ok) { giveUp(o, reason); return false; }
  o = { ...o, usd: Math.min(o.usd, cap) };
  db.prepare('UPDATE orders SET usd = ? WHERE id = ?').run(o.usd, o.id);
  const f = fillBuy(o.usd, price, liq, s);
  const stop = f.fill * (1 - s.stopLossPct / 100);
  const dec = o.decision_id ? db.prepare('SELECT mcap, setup, score, version FROM decisions WHERE id = ?').get(o.decision_id) : null;
  const mcap = dec && dec.mcap && dec.mcap > 0 ? dec.mcap : null;
  const r = db.prepare(`INSERT INTO positions (lane, chain, token, pair, symbol, name, opened_at, entry_price, entry_mcap, entry_liq, size_usd, qty, remaining, cost_usd,
    peak_price, stop_price, last_price, last_liq, last_seen, decision_id, version, setup, score, first_usd, conviction) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(o.lane, o.chain, o.token, o.pair, o.symbol, o.name, Date.now(), f.fill, mcap, liq, o.usd, f.qty, f.qty, o.usd, price, stop, price, liq, Date.now(),
      o.decision_id, dec ? dec.version : null, dec ? dec.setup : null, dec ? dec.score : null, o.usd, o.conviction || null);
  const pid = Number(r.lastInsertRowid);
  db.prepare("INSERT INTO fills (position_id, at, side, quote_price, fill_price, qty, usd, fee_usd, impact_pct, reason) VALUES (?, ?, 'buy', ?, ?, ?, ?, ?, ?, ?)")
    .run(pid, Date.now(), price, f.fill, f.qty, o.usd, f.fee, f.impact * 100, o.reason);
  db.prepare("UPDATE orders SET status = 'filled', position_id = ?, done_at = ? WHERE id = ?").run(pid, Date.now(), o.id);
  if (o.decision_id) db.prepare('UPDATE decisions SET taken = 1 WHERE id = ?').run(o.decision_id);
  const text = `${o.lane} lane bought ${usd(o.usd)} of ${o.symbol} at ${price.toPrecision(4)} (fill ${f.fill.toPrecision(4)}, fee ${usd(f.fee)}, impact ${(f.impact * 100).toFixed(2)}%).`;
  log('executor', 'buy', text, pid);
  post('executor', 'trade', { side: 'buy', lane: o.lane, symbol: o.symbol, chain: o.chain, token: o.token, usd: o.usd, price, position: pid, reason: o.reason });
  return true;
}

// More money into a coin that keeps going up: one position, a new average entry, and a higher stop.
function add(o, price, liq, s) {
  if (!running() || me?.paused) return false;
  const p = db.prepare('SELECT * FROM positions WHERE id = ?').get(o.position_id);
  if (!p || p.status !== 'open' || p.tp1_done) { giveUp(o, 'position closed or already taking profit'); return false; }
  if (Date.now() - o.at > 3 * 60e3) { giveUp(o, 'too old: the price moved on'); return false; }
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(liq)) return false;
  const last = db.prepare("SELECT quote_price FROM fills WHERE position_id = ? AND side = 'buy' ORDER BY id DESC LIMIT 1").get(p.id);
  if (liq < s.minLiquidity || (p.entry_liq && liq < p.entry_liq * 0.9)) { giveUp(o, 'the pool shrank'); return false; }
  if (!last || price < last.quote_price * (1 + s.addStepPct / 200)) { giveUp(o, 'the price fell back'); return false; }
  const L = lane(p.lane, s), money = Math.min(o.usd, L.cash, MOST - p.cost_usd);
  if (money < 1) { giveUp(o, 'no cash left'); return false; }
  const f = fillBuy(money, price, liq, s), qty = p.remaining + f.qty, avg = (p.remaining * p.entry_price + f.qty * f.fill) / qty, total = p.cost_usd + money;
  const stop = addStop(p, avg, total, s);
  if (stop >= price * 0.97) { giveUp(o, 'the stop would sit too close to the price'); return false; }
  db.prepare('UPDATE positions SET entry_price = ?, entry_mcap = CASE WHEN entry_mcap > 0 THEN entry_mcap * ? ELSE entry_mcap END, qty = qty + ?, remaining = ?, cost_usd = ?, size_usd = ?, stop_price = ?, adds = COALESCE(adds, 0) + 1, last_price = ?, last_seen = ? WHERE id = ?')
    .run(avg, avg / p.entry_price, f.qty, qty, total, total, stop, price, Date.now(), p.id);
  db.prepare("INSERT INTO fills (position_id, at, side, quote_price, fill_price, qty, usd, fee_usd, impact_pct, reason) VALUES (?, ?, 'buy', ?, ?, ?, ?, ?, ?, ?)").run(p.id, Date.now(), price, f.fill, f.qty, money, f.fee, f.impact * 100, o.reason);
  db.prepare("UPDATE orders SET status = 'filled', usd = ?, done_at = ? WHERE id = ?").run(money, Date.now(), o.id);
  log('executor', 'add', `${p.lane} lane added ${usd(money)} to ${p.symbol}: ${o.reason}. ${usd(total)} in now, stop raised.`, p.id);
  post('executor', 'trade', { side: 'add', lane: p.lane, symbol: p.symbol, chain: p.chain, token: p.token, usd: money, price, position: p.id, reason: o.reason });
  return true;
}

function sell(o, price, liq, s) {
  const pos = db.prepare('SELECT * FROM positions WHERE id = ?').get(o.position_id);
  if (!pos || pos.status !== 'open') { giveUp(o, 'position already closed'); return false; }
  let note = null;
  if (!Number.isFinite(price) || price <= 0) {
    db.prepare('UPDATE orders SET tries = tries + 1 WHERE id = ?').run(o.id);
    if (Date.now() - (pos.last_seen || pos.opened_at) < 6 * 3600e3) return false;
    price = pos.last_price; liq = pos.last_liq || pos.entry_liq; note = 'no fresh price; filled at the last known price';
  }
  if (!Number.isFinite(price) || price <= 0) return false;
  const qty = o.fraction >= 0.999 ? pos.remaining : pos.remaining * o.fraction;
  const f = fillSell(qty, price, liq ?? pos.entry_liq, s);
  const remaining = Math.max(0, pos.remaining - qty), closing = remaining <= pos.qty * 1e-9;
  const proceeds = pos.proceeds_usd + f.usd;
  db.prepare("INSERT INTO fills (position_id, at, side, quote_price, fill_price, qty, usd, fee_usd, impact_pct, reason) VALUES (?, ?, 'sell', ?, ?, ?, ?, ?, ?, ?)")
    .run(pos.id, Date.now(), price, f.fill, qty, f.usd, f.fee, f.impact * 100, o.reason);
  if (closing) {
    db.prepare("UPDATE positions SET remaining = 0, proceeds_usd = ?, status = 'closed', closed_at = ?, exit_reason = ?, pnl_usd = ?, last_price = ? WHERE id = ?")
      .run(proceeds, Date.now(), o.reason, proceeds - pos.cost_usd, price, pos.id);
  } else {
    const tp = o.reason === 'TAKE_PROFIT';
    db.prepare('UPDATE positions SET remaining = ?, proceeds_usd = ?, tp1_done = CASE WHEN ? THEN 1 ELSE tp1_done END, stop_price = CASE WHEN ? THEN MAX(stop_price, entry_price * 1.02) ELSE stop_price END WHERE id = ?')
      .run(remaining, proceeds, tp ? 1 : 0, tp ? 1 : 0, pos.id);
  }
  db.prepare("UPDATE orders SET status = 'filled', done_at = ?, note = ? WHERE id = ?").run(Date.now(), note, o.id);
  const pnl = closing ? proceeds - pos.cost_usd : null;
  const text = closing
    ? `${pos.lane} lane sold ${pos.symbol} (${reasonText(o.reason)}). P&L ${pnl >= 0 ? '+' : ''}${usd(pnl)} (${((proceeds / pos.cost_usd - 1) * 100).toFixed(1)}%).`
    : `${pos.lane} lane took profit on ${Math.round(o.fraction * 100)}% of ${pos.symbol}: ${usd(f.usd)} back. Stop moved to break-even.`;
  log('executor', closing ? 'sell' : 'partial', text + (note ? ` (${note})` : ''), pos.id);
  post('executor', 'trade', { side: closing ? 'sell' : 'partial', lane: pos.lane, symbol: pos.symbol, chain: pos.chain, token: pos.token, usd: f.usd, pnl, reason: o.reason, position: pos.id });
  return true;
}

export const reasonText = r => ({ STOP_LOSS: 'stop loss', TAKE_PROFIT: 'take profit', TRAILING_STOP: 'trailing stop', BREAKEVEN_STOP: 'break-even stop', TIME_STOP: 'went nowhere',
  MAX_HOLD: 'held too long', TURNED_WEAK: 'turned weak', LIQUIDITY_PULLED: 'liquidity pulled', DATA_LOST: 'price data lost', CLOSED_BY_YOU: 'closed by you', RESET: 'reset' }[r] || r);
