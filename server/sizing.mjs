// Paper sizing only. Never turns a rejected signal into a buy.
import { db, kv, version } from './desk.mjs';
export const MIN_LANE = 30, MIN_GROUP = 12;
const band = score => Math.floor(score / 10);
const clip = (x, a, b) => Math.max(a, Math.min(b, x));

// One most recent closed outcome per asset per strategy, before this decision.
// Skip estimated exits, missing data and extreme price anomalies.
export function history(lane, s, before) {
  const since = Math.max(before - 90 * 86400000, kv.get('sizing-since', 0));
  const rows = db.prepare(`SELECT p.chain,p.token,p.score,p.setup,p.pnl_usd,p.cost_usd
    FROM positions p WHERE p.lane=? AND p.version=? AND p.status='closed'
    AND p.closed_at < ? AND p.opened_at >= ? AND p.cost_usd>0 AND p.pnl_usd IS NOT NULL
    AND p.score IS NOT NULL AND p.setup IS NOT NULL AND p.exit_reason != 'DATA_LOST'
    AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.position_id=p.id AND o.side='sell'
      AND o.status='filled' AND o.note LIKE 'no fresh price%')
    ORDER BY p.closed_at DESC, p.id DESC`).all(lane,version(s),before,since);
  const seen = new Set(), clean = [];
  for (const r of rows) {
    const key = r.chain + ':' + (r.chain === 'solana' ? r.token : r.token.toLowerCase());
    const net = r.pnl_usd / r.cost_usd;
    if (seen.has(key) || !Number.isFinite(net) || net < -1 || net >= 999) continue;
    seen.add(key);
    clean.push({ setup:r.setup, score:r.score, net });
  }
  return clean;
}

export function sizeFor(lane, d, s, equity, available, liquidity) {
  const base = equity * s.positionPct / 100;
  const cap = Math.min(250, s.maxPositionUsd, equity * 0.25);
  if (base < 1) return [0, 'below minimum'];
  const result = (amount, why) => [Math.floor((Math.min(amount, cap) + 1e-9) * 100) / 100, why];
  if (!s.adaptiveSizing || !s.learning || lane === 'random' || !Number.isFinite(d.score))
    return result(base, 'fixed size');
  const rows = history(lane === 'runner' ? 'main' : lane, s, d.at);   // Runner copies Main's bets, so it sizes on Main's results
  const group = rows.filter(x => x.setup === d.setup && band(x.score) === band(d.score));
  if (rows.length < MIN_LANE || group.length < MIN_GROUP)
    return result(base, `base size · learning: ${rows.length}/${MIN_LANE} assets, ${group.length}/${MIN_GROUP} similar`);

  // Temper outliers and shrink toward zero with 20 neutral observations.
  // Require a positive margin after a variability penalty before sizing up.
  const returns = group.map(x => clip(x.net, -1, 0.5));
  const n = returns.length, mean = returns.reduce((a,b) => a+b,0) / n;
  const uncertainty = Math.sqrt(returns.reduce((a,b) => a+(b-mean)**2,0) / (n*(n-1)));
  const edge = (mean - uncertainty) * n / (n + 20);
  const factor = clip(1 + edge * 5, 0.25, 2);
  // Limit simulated price impact to roughly 2% of one side of the pool.
  const amount = Math.min(available, liquidity * 0.01, Math.max(1,base * factor));
  return result(amount, `${d.setup} · score band ${band(d.score)*10}s · ${n} distinct assets · adjusted net ${(100*edge).toFixed(1)}% · ${factor.toFixed(2)}× base before limits`);
}
