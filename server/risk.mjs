// Risk: reads every new decision from the Analyst and decides if the bot wants it, then checks the
// limits before anything is bought. Approved ones become paper buy orders for the Executor.
//   Limits: open positions, one buy per coin, ever, a daily loss limit that stops new buys for the rest of the day, and enough cash.
//   Size: your position % of the balance, capped at your maximum dollars per position.
import { sizeFor } from './sizing.mjs';
import { conviction, MOST } from './conviction.mjs';
import { bot, post } from './bots.mjs';
import { db, kv, settings, running, log, lane, LANES, etDayStart } from './desk.mjs';

const ROUND = 10e3, FRESH = 3 * 60e3;
let me = null;

export function startRisk() {
  me = bot('risk', { name: 'Risk', does: 'Decides which signals to take and how much to put in: position limits, one buy per coin, a daily loss stop and cash checks.' });
  setInterval(round, ROUND).unref();
}

// Does the bot want this coin? One decision out of what used to be five separate buyers.
// A BUY from the Analyst is enough on its own. A coin up to 10 points under the score is taken only when it is both early
// (young, clean holders, buyers ahead, not yet run) and moving (up 25%+ in an hour with volume): alone, each of those lost the most.
const early = f => f.ageMin != null && f.ageMin < 360 && (f.mcap || 0) < 300e3 && f.safety === 'clean' && (f.chain !== 'solana' || (f.insiders === 0 && f.top10 != null && f.top10 < 30)) && (f.buyShare || 0) >= 0.55 && (f.run ?? 0) <= 80;
const moving = (f, s) => (f.h1 || 0) >= 25 && f.trendUp && (f.volPace || 0) >= 1.5 && (f.run ?? 0) <= s.maxRunPct;
export function wants(laneId, d, f, s) {
  if (f.blocked) return [false, f.blocked];   // never past a missing safety fact or a rule from its own trades
  const signs = [f.old && 'an older coin that suddenly moves', early(f) && 'early with clean holders', moving(f, s) && 'already moving with volume behind it'].filter(Boolean);
  if (d.verdict === 'BUY') return [true, ['Analyst said BUY', ...signs].join(', ')];
  if (d.score >= s.minScore - 10 && early(f) && moving(f, s)) return [true, 'just under the score, but ' + signs.join(' and ')];
  return [false, 'not a BUY'];
}

function today() { return etDayStart(); }
export function check(laneId, d, s, filling = false) {
  if (!s.lanes[laneId] || !s.chains.includes(d.chain)) return [false, 'buying or this chain is off'];
  if (kv.get('daystop-' + laneId) === today()) return [false, 'daily loss limit reached'];
  const pending = filling ? { n: 0, usd: 0 } : db.prepare("SELECT COUNT(*) n, COALESCE(SUM(usd),0) usd FROM orders WHERE lane = ? AND side = 'buy' AND status = 'pending'").get(laneId);
  const L = lane(laneId, s);
  if (L.open + pending.n >= s.maxOpen) return [false, `${L.open} open and ${pending.n} pending (max ${s.maxOpen})`];
  if (db.prepare("SELECT 1 FROM positions WHERE chain = ? AND token = ? AND status = 'open'").get(d.chain, d.token)) return [false, 'already holds this coin'];
  if (!filling && db.prepare("SELECT 1 FROM orders WHERE lane = ? AND chain = ? AND token = ? AND status = 'pending'").get(laneId, d.chain, d.token)) return [false, 'an order for this coin is already waiting'];
  // One buy per coin, ever (John, Dec 31). Adding $30 as a coin climbs is not a new buy.
  if (db.prepare('SELECT 1 FROM positions WHERE chain = ? AND token = ?').get(d.chain, d.token)) return [false, 'already bought this coin once'];
  const day = db.prepare("SELECT COALESCE(SUM(pnl_usd),0) p FROM positions WHERE lane = ? AND status = 'closed' AND closed_at >= ?").get(laneId, today()).p;
  const unreal = db.prepare("SELECT COALESCE(SUM(remaining * COALESCE(last_price, entry_price) - (cost_usd - proceeds_usd)),0) u FROM positions WHERE lane = ? AND status = 'open'").get(laneId).u;
  if (day + Math.min(0, unreal) <= -L.start * s.dailyLossPct / 100) {
    const k = 'daystop-' + laneId;
    if (kv.get(k) !== today()) { kv.set(k, today()); log('risk', 'limit', `The bot hit its ${s.dailyLossPct}% daily loss limit. No new buys until midnight Eastern.`); }
    return [false, 'daily loss limit reached'];
  }
  let [size, sizing] = sizeFor(laneId, d, s, L.equity, L.cash - pending.usd, d.liq ?? 0);
  if (!Number.isFinite(size)) return [false, 'invalid size'];
  if (size < 1) return [false, 'position would be under $1'];
  // A conviction coin gets more, unless the bot's own results just made the normal size smaller.
  if (d.big > size && size >= Math.min(L.equity * s.positionPct / 100, s.maxPositionUsd) * 0.9) {
    const more = Math.floor(Math.min(d.big, MOST, L.equity * 0.25, L.cash - pending.usd, (d.liq ?? 0) * 0.01) * 100) / 100;
    if (more > size) { size = more; sizing = `conviction buy, normally ${sizing}`; }
  }
  if (L.cash - pending.usd < size) return [false, `only $${(L.cash - pending.usd).toFixed(2)} unreserved cash left`];
  return [true, '', size, sizing];
}

function order(laneId, d, size, reason) {
  const big = reason.includes('conviction buy');
  db.prepare(`INSERT INTO orders (at, lane, side, decision_id, chain, token, pair, symbol, name, usd, reason, big, conviction) VALUES (?, ?, 'buy', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(Date.now(), laneId, d.id, d.chain, d.token, d.pair, d.symbol, d.name, size, reason, big ? d.big : null, big ? d.whyBig : null);
}

export async function round() {
  if (me.paused || !running()) { me.beat(me.paused ? 'Paused' : 'Desk stopped'); return; }
  try {
    const s = settings();
    const from = kv.get('risk-last', 0);
    const list = db.prepare('SELECT * FROM decisions WHERE id > ? ORDER BY id LIMIT 200').all(from);
    if (!list.length) { me.beat('Waiting for the Analyst'); return; }
    let approved = 0, refused = 0;
    for (const d of list) {
      if (Date.now() - d.at > FRESH) { kv.set('risk-last', d.id); continue; }   // stale signal: the price has moved on
      let f;
      try { f = JSON.parse(d.features || '{}') || {}; }
      catch { log('risk', 'refused', 'Skipped malformed decision ' + d.id, d.id); kv.set('risk-last', d.id); continue; }
      const c = conviction(d, f, s); d.big = c.usd; d.whyBig = c.why.join(', ');
      db.exec('BEGIN IMMEDIATE');
      try {
        const out = {};
        for (const id of Object.keys(LANES)) {
          if (!s.lanes[id]) continue;
          const [want, why] = wants(id, d, f, s);
          if (!want) continue;
          const [ok, no, size, sizing] = check(id, d, s);
          if (ok) { order(id, d, size, why + ' · ' + sizing); out[id] = `approved ${size.toFixed(2)}: ${why} · ${sizing}`; approved++; }
          else { out[id] = 'refused: ' + no; refused++; log('risk', 'refused', `${d.symbol}: wanted it, but ${no}.`, d.id); }
        }
        if (Object.keys(out).length) db.prepare('UPDATE decisions SET lanes = ? WHERE id = ?').run(JSON.stringify(out), d.id);
        kv.set('risk-last', d.id);
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
    }
    if (approved) post('risk', 'risk', { approved, refused }, 'risk-round');
    me.done(approved || refused ? `Approved ${approved}, refused ${refused}` : 'Wanted none of the latest signals');
  } catch (e) { me.fail(e, 'Round failed'); }
}
