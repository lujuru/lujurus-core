// Is a coin worth holding? Judged on what is behind it, not on its price: money in the pool, buyers, activity, safety and story.
// The Manager asks every 5 minutes for each open position and keeps a slow average, so one odd reading changes nothing.
//   Strong   no "went nowhere" limit and a looser trailing stop when it runs. The stop loss stays the same: of 1,358 coins judged,
//            3% kept their value for 6 days (study.mjs), so more room to fall mostly means a bigger loss.
//            Only a coin whose kind really did hold up on its own chain can be strong. No evidence means normal.
//   Normal   your exit settings
//   Weak     sold once it is losing money after the first hour
// It also holds the lessons from the desk's own closed trades: what the winners and the losers had in common when bought.
import { db, buckets } from './desk.mjs';
import { traits, LABEL } from './study.mjs';

export const STRONG = { trailPct: 35, points: 2 }, EVERY = 5 * 60e3;
// d: the live DEX Screener pair, p: the position, f: what the Analyst knew when it bought, learned: -1 to 1 from past trades.
export function health(d, p, f = {}, learned = 0) {
  const liq = +d?.liquidity?.usd, v = d?.volume || {}, h24 = +v.h24 || 0, h6 = +v.h6 || 0, tx = d?.txns?.h6 || {}, n = (+tx.buys || 0) + (+tx.sells || 0);
  if (!(liq > 0) || !d?.volume || !d?.txns) return null;   // no data is not bad news
  const good = [], bad = [], is = (ok, yes, no) => (ok ? good : bad).push(ok ? yes : no);
  is(liq >= 20e3 && liq >= 0.85 * (p.entry_liq || 0), 'the pool kept its money', 'money is leaving the pool');
  is(n >= 60 && tx.buys / n >= 0.5, 'more buyers than sellers', n < 60 ? 'hardly anyone trades it' : 'more sellers than buyers');
  is(h24 >= 0.3 * liq && h6 / 6 >= 0.5 * h24 / 24, 'trading is still busy', 'trading is drying up');
  is(f.safety === 'clean', 'a clean safety check', 'open safety warnings');
  is(f.news >= 1 || f.discord || f.takeover || f.socials >= 2 || (f.copies >= 1 && f.leader), 'a real story behind it', 'no clear story');
  return { points: Math.max(0, Math.min(5, good.length + learned)), good, bad };
}
export const smooth = (old, now) => old == null ? now : old * 0.75 + now * 0.25;
// A strong coin has to fall clearly before it loses that status, so the stop does not jump back and forth.
export const mood = (h, was) => h == null ? null : h >= 3.5 || (was === 'strong' && h >= 3) ? 'strong' : h <= 1.5 ? 'weak' : 'normal';

/* ---------- lessons from real trades ---------- */
const K = 15, MIN_N = 6, NEED = 20;
const seenAtBuy = (f, name, symbol) => ({ ...buckets(f || {}), ...traits(f || {}, name, symbol) });
export function tradeLessons(now = Date.now()) {
  const rows = db.prepare(`SELECT p.chain, p.token, p.name, p.symbol, p.pnl_usd, p.cost_usd, d.features FROM positions p JOIN decisions d ON d.id = p.decision_id
    WHERE p.status = 'closed' AND p.cost_usd > 0 AND p.pnl_usd IS NOT NULL AND p.closed_at > ? AND COALESCE(p.exit_reason,'') NOT IN ('DATA_LOST','RESET','CLOSED_BY_YOU')`).all(now - 90 * 864e5);
  // Several lanes often buy the same coin. That is one lesson, not five.
  const coins = new Map();
  for (const r of rows) { const net = r.pnl_usd / r.cost_usd; if (!Number.isFinite(net) || net < -1 || net > 50) continue; const k = r.chain + ':' + r.token, x = coins.get(k) || { ...r, nets: [] }; x.nets.push(Math.min(1.5, net)); coins.set(k, x); }
  const all = [...coins.values()].map(x => { let f = {}; try { f = JSON.parse(x.features || '{}'); } catch { /* unknown */ } return { chain: x.chain, net: x.nets.reduce((a, b) => a + b, 0) / x.nets.length, b: seenAtBuy(f, x.name, x.symbol) }; });
  // Each chain learns from its own trades. The list for reading covers all of them.
  const chains = Object.fromEntries(Object.entries(Object.groupBy(all, x => x.chain)).map(([k, v]) => { const { n, weights } = weigh(v); return [k, { n, weights }]; }));
  return { ...weigh(all), chains };
}
function weigh(all) {
  const n = all.length, avg = n ? all.reduce((a, x) => a + x.net, 0) / n : 0, stats = {}, weights = {}, table = [];
  for (const x of all) for (const [k, v] of Object.entries(x.b)) { if (v === 'unknown' || v == null) continue; const y = ((stats[k] ||= {})[v] ||= { n: 0, sum: 0, won: 0 }); y.n++; y.sum += x.net; if (x.net > 0) y.won++; }
  for (const [k, vs] of Object.entries(stats)) for (const [v, y] of Object.entries(vs)) {
    const edge = (y.sum + K * avg) / (y.n + K) - avg, w = n >= NEED && y.n >= MIN_N ? Math.max(-4, Math.min(4, edge * 40)) : 0;
    (weights[k] ||= {})[v] = +w.toFixed(2); if (w) table.push({ w, n: y.n, net: y.sum / y.n, text: `${LABEL[k] || k}, ${v}: ${y.won} of ${y.n} coins made money, ${y.sum >= 0 ? '+' : '−'}${Math.abs(y.sum / y.n * 100).toFixed(0)}% on average.` });
  }
  return { n, need: NEED, avg, won: all.filter(x => x.net > 0).length, weights, lessons: table.filter(x => Math.abs(x.w) >= 0.5).sort((a, b) => Math.abs(b.w) - Math.abs(a.w)).slice(0, 6) };
}
// Points for a coin's score, at most 8 either way.
export function fromTrades(f, t, name = '', symbol = '') {
  const m = f?.chain && t?.chains ? t.chains[f.chain] : t;
  if (!m || m.n < t.need) return 0;
  let sum = 0; for (const [k, v] of Object.entries(seenAtBuy(f, name, symbol))) sum += m.weights?.[k]?.[v] || 0;
  return Math.max(-8, Math.min(8, sum));
}
