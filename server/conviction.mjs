// Bigger bets on the best coins, and adding to coins that keep going up (John, Dec 28). Paper money only.
//   Conviction buy   around $250 (John, Dec 31: "good amounts of money", no set number). From about $190 to $375: more for a deep
//                    pool and for a kind of coin its own results favor. Every check below must pass, or it is a normal buy.
//   Adding           each time a coin is another 15% above the last buy, put in $30 more (a conviction play: 30% of its first buy), at most 3 times, before profit is taken.
//                    The stop moves up with every add, so the planned loss stays about what the first buy risked.
// This is a best guess. No past result shows yet that these coins do better, so the diary keeps conviction trades apart.
import { db, kv, lane, etDayStart, parse } from './desk.mjs';
import { holdPoints } from './study.mjs';
import { fromTrades } from './hold.mjs';

export const MOST = 700;   // dollars in one coin, whatever the settings say
const features = id => id ? parse(db.prepare('SELECT features FROM decisions WHERE id = ?').get(id)?.features, {}) : {};

// d: the decision. Returns { ok, usd, why: [], missing: [] }.
export function conviction(d, f, s) {
  if (!(s.convictionUsd > 0) || !f) return { ok: false, usd: 0, why: [], missing: ['turned off'] };
  const liq = +(d.liq ?? 0), own = fromTrades(f, kv.get('trade-lessons', null), d.name, d.symbol), held = holdPoints(f, d.name, d.symbol);
  const checks = [
    [d.setup && d.setup !== 'none', 'a real setup on the chart'],
    [f.safety === 'clean' && !f.blocked, 'a clean safety check'],
    [f.lpLocked >= 50, 'locked liquidity'],
    [f.holders >= 300, 'at least 300 holders'],
    [f.top10 != null && f.top10 < 30, 'no small group holding it'],
    [liq >= 50e3, 'at least $50k in the pool'],
    [f.ageMin >= 60, 'at least an hour old'],
    [f.buyShare >= 0.55, 'more buyers than sellers'],
    [(f.run ?? 999) <= 50, 'early: not already run up'],
    [f.devPct != null && f.devPct <= 4 && !(f.insiders > 0) && !(f.networkWallets >= 4), 'a clean developer'],
    [f.socials >= 1 && !(f.copies >= 1 && !f.leader) && (f.news >= 1 || f.discord || f.takeover || f.trending || (f.copies >= 1 && f.leader)), 'a real story behind it'],   // its own links, not a copy, and people talking about it
    [own >= 0 && held >= 0, 'no bad record for coins like it'],
  ];
  const missing = checks.filter(c => !c[0]).map(c => c[1]), ok = !missing.length, much = Math.max(0.75, Math.min(1.5, 1 + (own + held) / 20 + (liq >= 200e3 ? 0.2 : liq >= 100e3 ? 0.1 : -0.15)));
  return { ok, usd: ok ? Math.min(MOST, Math.round(s.convictionUsd * much / 5) * 5) : 0, why: checks.filter(c => c[0]).map(c => c[1]), missing };
}

// A coin that was not a conviction buy: has it earned that name since? It must be clearly up, still look healthy to the Manager's
// own check, and pass what a conviction buy needs on safety, holders, developer and past results. "Early" cannot count any more.
export function provenItself(p, s) {
  const newest = db.prepare('SELECT features FROM decisions WHERE chain = ? AND token = ? ORDER BY id DESC LIMIT 1').get(p.chain, p.token), f = parse(newest?.features, {});
  const strong = p.mood === 'strong';
  const ok = p.pnlPct >= 25 && (strong || (p.mood !== 'weak' && p.pnlPct >= 50)) && f.safety === 'clean' && !f.blocked && f.lpLocked >= 50 && f.holders >= 300 && f.top10 != null && f.top10 < 30
    && f.devPct != null && f.devPct <= 4 && !(f.insiders > 0) && !(f.networkWallets >= 4) && p.last_liq >= s.minLiquidity && !(p.entry_liq && p.last_liq < p.entry_liq * 0.9)
    && fromTrades(f, kv.get('trade-lessons', null), p.name, p.symbol) >= 0 && holdPoints(f, p.name, p.symbol) >= 0;
  return { ok, why: `${strong ? 'still strong, ' : ''}clean safety check, ${f.holders} holders, and its pool has not shrunk` };
}

// The stop after an add. First-buy dollars at the normal stop distance is all the whole position may lose, costs aside.
export const addStop = (p, avg, total, s) => Math.max(p.stop_price || 0, avg * (1 - s.stopLossPct / 100 * Math.min(1, (p.first_usd || p.cost_usd) / total)));

// May this position get more money now? d: the live DEX Screener pair. Returns [dollars, reason].
export function addMore(p, price, liq, d, s, now = Date.now()) {
  const no = why => [0, why];
  if (!(s.addUsd > 0) || !(s.maxAdds > 0)) return no('off');
  if (!s.lanes[p.lane] || !s.chains.includes(p.chain)) return no('buying or this chain is off');
  if (p.tp1_done || p.mood === 'weak') return no('profit taken, or the coin looks weak');
  const buys = db.prepare("SELECT at, quote_price FROM fills WHERE position_id = ? AND side = 'buy' ORDER BY id").all(p.id), last = buys.at(-1);
  if (!last || buys.length > s.maxAdds) return no('added enough');
  if (!(price >= last.quote_price * (1 + s.addStepPct / 100))) return no('not up enough since the last buy');
  if (price > last.quote_price * 2) return no('jumped too far at once');
  if (now - last.at < 5 * 60e3) return no('too soon');
  if (db.prepare("SELECT 1 FROM orders WHERE position_id = ? AND status = 'pending'").get(p.id)) return no('an order is waiting');
  const h = d?.txns?.h1 || {}, n = (+h.buys || 0) + (+h.sells || 0);
  if (!(n >= 30 && h.buys / n >= 0.52) || !(+d?.priceChange?.h1 > 0)) return no('buyers are not ahead');
  if (!(liq >= s.minLiquidity) || (p.entry_liq && liq < p.entry_liq * 0.9)) return no('the pool shrank');
  if (features(p.decision_id).safety !== 'clean') return no('safety was not clean');
  const newer = db.prepare('SELECT features FROM decisions WHERE chain = ? AND token = ? ORDER BY id DESC LIMIT 1').get(p.chain, p.token), f = parse(newer?.features, {});
  if (f.blocked || (newer && f.safety !== 'clean')) return no('a newer check found a problem');
  if (kv.get('daystop-' + p.lane) === etDayStart()) return no('daily loss limit reached');
  const L = lane(p.lane, s), wait = db.prepare("SELECT COALESCE(SUM(usd),0) n FROM orders WHERE lane = ? AND side = 'buy' AND status = 'pending'").get(p.lane).n;
  const step = p.conviction ? Math.max(s.addUsd, Math.round((p.first_usd || 0) * 0.3)) : s.addUsd;
  const usd = Math.floor(Math.min(step, liq * 0.01, L.cash - wait, Math.min(MOST, L.equity * 0.25) - p.cost_usd) * 100) / 100;
  return usd >= Math.min(10, s.addUsd) ? [usd, `up another ${Math.round((price / last.quote_price - 1) * 100)}% with buyers ahead`] : no('no room left for this coin');
}
