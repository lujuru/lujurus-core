// A fresh start (John, Dec 31): once, the bot stops buying, closes every open paper trade, posts a closing card for each,
// then starts again with a clean balance. Nothing is deleted: the older trades move to the lane 'before', so the bot still
// learns from them and still never buys the same coin twice.
import { db, kv, log, settings, usd } from './desk.mjs';
import { closeByYou } from './manager.mjs';
import { signed as sign } from './cards.mjs';
import { notify } from './alerts.mjs';

const KEY = 'fresh-start', PATIENCE = 10 * 60e3;
const count = sql => db.prepare(sql).get().n;
export function freshRound(now = Date.now()) {
  const was = kv.get(KEY, null); if (was?.done) return true;
  if (!was) {
    if (!count('SELECT COUNT(*) n FROM positions')) { kv.set(KEY, { done: now }); return true; }   // a new desk is fresh already
    kv.set('running', false); kv.set(KEY, { at: now });
    log('bridge', 'stop', 'Stopped for a moment: closing every trade for a fresh start.');
    db.prepare("UPDATE orders SET status = 'cancelled', note = 'fresh start', done_at = ? WHERE status = 'pending' AND side = 'buy'").run(now);
  }
  const open = db.prepare("SELECT id FROM positions WHERE status = 'open'").all();
  for (const p of open) closeByYou(p.id);
  if (open.length || count("SELECT COUNT(*) n FROM orders WHERE status = 'pending'")) return false;
  // The closing cards need the trades as they are. Give them time to reach Discord.
  const { at } = kv.get(KEY), last = count("SELECT COALESCE(MAX(id), 0) n FROM events WHERE kind = 'sell'");
  if ((kv.get('alert-last', last) < last || kv.get('alert-pending', []).length) && now - at < PATIENCE) return false;
  const closed = db.prepare("SELECT symbol, pnl_usd FROM positions WHERE exit_reason = 'CLOSED_BY_YOU' AND closed_at >= ? ORDER BY pnl_usd DESC").all(at), total = closed.reduce((n, p) => n + p.pnl_usd, 0), start = kv.get('start-main', settings().startBalance);
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const t of ['positions', 'orders', 'equity']) db.exec(`UPDATE ${t} SET lane = 'before' WHERE lane = 'main'`);
    kv.set('start-main', start); kv.set('daystop-main', null); kv.set('moved-over', {}); kv.set('green', {}); kv.set('positions-sent', 0); kv.set('equity-at', 0);
    kv.set('running', true); kv.set(KEY, { at, done: now });
    log('bridge', 'start', `Fresh start with ${usd(start)}. The older trades are kept, so it still learns from them.`);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  notify('Fresh start', `Closed ${closed.length} trade${closed.length === 1 ? '' : 's'}, ${sign(total)} in total.\n${closed.map(p => `${p.symbol} ${sign(p.pnl_usd)}`).join(', ')}\nThe bot is running again with ${usd(start)} of paper money.`, true);
  return true;
}
export function startFresh() {
  const go = () => { try { return freshRound(); } catch (e) { console.error('fresh start', e.message); return false; } };
  if (!go()) { const t = setInterval(() => { if (go()) clearInterval(t); }, 5e3); t.unref(); }
}
