// Performance audit: where the desk lost money or left it on the table, so it is visible and the Brain
// and you can act on it. Read-only: it only looks at what the other bots recorded.
//   Missed      coins the Analyst passed on that went up 50%+ within 4 hours
//   Late        buys that filled well above the price the Analyst saw (the move had already started)
//   Execution   orders that expired or failed, and the average price impact plus slippage paid
//   Liquidity   positions closed because the pool was pulled
//   Losses      the biggest losing trades and what closed them
import { db } from './desk.mjs';

export function audit(days = 7) {
  const since = Date.now() - days * 864e5;
  const missed = db.prepare(`SELECT id, symbol, chain, token, verdict, score, peak_4h, at FROM decisions
    WHERE at >= ? AND taken = 0 AND verdict IN ('WATCH','REJECT') AND peak_4h >= 1.5 ORDER BY peak_4h DESC LIMIT 8`).all(since);   // peak_4h is the best price / signal price
  const buys = db.prepare(`SELECT p.id, p.symbol, p.lane, p.entry_price, d.price dp FROM positions p JOIN decisions d ON d.id = p.decision_id WHERE p.opened_at >= ? AND d.price > 0`).all(since);
  const late = buys.map(b => ({ ...b, gap: (b.entry_price / b.dp - 1) * 100 })).filter(b => b.gap > 3).sort((a, b) => b.gap - a.gap);
  const avgGap = buys.length ? buys.reduce((a, b) => a + (b.entry_price / b.dp - 1) * 100, 0) / buys.length : null;
  const ord = db.prepare(`SELECT status, COUNT(*) n FROM orders WHERE at >= ? GROUP BY status`).all(since);
  const orders = Object.fromEntries(ord.map(o => [o.status, o.n]));
  const fills = db.prepare(`SELECT AVG(impact_pct) imp, COUNT(*) n, SUM(fee_usd) fees FROM fills WHERE at >= ?`).get(since);
  const pulled = db.prepare(`SELECT symbol, lane, pnl_usd FROM positions WHERE closed_at >= ? AND exit_reason = 'LIQUIDITY_PULLED'`).all(since);
  const losses = db.prepare(`SELECT symbol, lane, pnl_usd, exit_reason, (proceeds_usd / cost_usd - 1) * 100 pct FROM positions WHERE closed_at >= ? AND pnl_usd < 0 ORDER BY pnl_usd LIMIT 5`).all(since);
  const notes = [];
  if (missed.length) notes.push(`${missed.length} passed-on coin${missed.length > 1 ? 's' : ''} went up 50%+ within 4 hours.`);
  if (late.length) notes.push(`${late.length} buy${late.length > 1 ? 's' : ''} filled more than 3% above the signal price (late entries).`);
  if ((orders.cancelled || 0) + (orders.failed || 0)) notes.push(`${(orders.cancelled || 0) + (orders.failed || 0)} orders expired or failed before filling.`);
  if (pulled.length) notes.push(`${pulled.length} position${pulled.length > 1 ? 's' : ''} closed because liquidity was pulled.`);
  if (!notes.length) notes.push('Nothing stands out yet.');
  return {
    days, notes,
    missed: missed.map(m => ({ id: m.id, symbol: m.symbol, verdict: m.verdict, score: m.score, gainPct: (m.peak_4h - 1) * 100 })),
    late: late.slice(0, 8).map(b => ({ id: b.id, symbol: b.symbol, lane: b.lane, gapPct: +b.gap.toFixed(1) })), avgEntryGapPct: avgGap,
    orders, avgImpactPct: fills.imp ?? null, fills: fills.n, feesUsd: fills.fees || 0,
    pulled, losses,
  };
}

export function auditText(a = audit()) {
  const L = [`Audit, last ${a.days} days`];
  for (const n of a.notes) L.push('  - ' + n);
  if (a.missed.length) L.push('  Missed: ' + a.missed.map(m => `${m.symbol} +${(m.gainPct || 0).toFixed(0)}% (${m.verdict})`).join(', '));
  if (a.late.length) L.push('  Late entries: ' + a.late.map(b => `${b.symbol} +${b.gapPct}%`).join(', '));
  L.push(`  Fills: ${a.fills}, average price impact ${a.avgImpactPct == null ? '--' : a.avgImpactPct.toFixed(2) + '%'}, fees $${a.feesUsd.toFixed(2)}; average entry vs signal ${a.avgEntryGapPct == null ? '--' : a.avgEntryGapPct.toFixed(1) + '%'}`);
  if (a.losses.length) L.push('  Biggest losses: ' + a.losses.map(l => `${l.symbol} ${l.pct.toFixed(0)}% (${l.exit_reason})`).join(', '));
  return L.join('\n');
}
