// Two lists for the wins channel (John, Dec 31): every open position, each half hour, and once all the wins from before the channel.
// Paper trades only. His real holdings never go to Discord.
import { db, lane, LANES, settings } from './desk.mjs';
import { positionOut } from './bridge.mjs';
import { sheet, coinLabel, colors as C, money, signed, pct, sinceText } from './cards.mjs';

const laneName = l => LANES[l]?.name || l, tint = n => n > 0.004 ? C.up : n < -0.004 ? C.down : null, day = t => new Date(t).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric' });
const byCoin = rows => Object.values(Object.groupBy(rows, p => p.chain + ':' + p.token)), sum = (rows, f) => rows.reduce((a, x) => a + (f(x) || 0), 0);

// One line per coin, all parts of the bot that hold it together. Best first.
export function positionsCard(now = Date.now()) {
  const s = settings(), coins = byCoin(db.prepare("SELECT * FROM positions WHERE status = 'open' ORDER BY id").all().map(positionOut)).map(L => ({ L, pnl: sum(L, p => p.pnl), cost: sum(L, p => p.cost_usd), old: L.some(p => !p.last_seen || now - p.last_seen > 10 * 60e3) })).sort((a, b) => b.pnl - a.pnl);
  const all = sum(coins, c => c.pnl), title = coins.length ? `${coins.length} coin${coins.length === 1 ? '' : 's'} open` : 'Nothing open right now';
  const ids = Object.keys(LANES).filter(id => s.lanes[id]), have = sum(ids, id => lane(id, s).equity), start = sum(ids, id => lane(id, s).start), sub = `All lanes together: ${money(have)}, started with ${money(start)}. Paper money.`;
  const rows = coins.slice(0, 15).map(c => [coinLabel(c.L[0]), `${signed(c.pnl)} (${pct(c.cost ? c.pnl / c.cost * 100 : 0)})`, tint(c.pnl), `${c.L.map(p => laneName(p.lane)).join(', ')} · ${money(c.cost)} in · held ${sinceText(now - Math.min(...c.L.map(p => p.opened_at)))}${c.old ? ' · old price' : ''}`]);
  return { files: sheet({ kicker: 'Open positions', title, side: coins.length ? signed(all) : null, sideColor: tint(all), sub, at: now, foot: 'New update every 30 minutes', blocks: [rows.length && { rows }, coins.length > 15 && { text: `And ${coins.length - 15} more.` }].filter(Boolean) }),
    alt: `${title}${coins.length ? `, ${signed(all)}` : ''}. ${sub} ${rows.map(r => `${r[0]} ${r[1]}`).join('; ')}` };
}
// Every coin with a trade closed in profit so far, once each, biggest first. Only the winning trades are added up.
export function pastWins() {
  const coins = byCoin(db.prepare("SELECT * FROM positions WHERE status = 'closed' AND pnl_usd >= 0.005 ORDER BY closed_at").all()).map(L => ({ L, pnl: sum(L, p => p.pnl_usd) })).sort((a, b) => b.pnl - a.pnl).slice(0, 55);   // Discord takes ten pictures in one message
  if (!coins.length) return null;
  const all = sum(coins, c => c.pnl), title = `${coins.length} coins won so far`, lost = db.prepare("SELECT COALESCE(SUM(pnl_usd), 0) n FROM positions WHERE status = 'closed' AND pnl_usd < 0").get().n, sub = `Winning trades only. The losing trades came to ${money(lost)}. Paper money.`;
  const rows = coins.map(c => [coinLabel(c.L[0]), signed(c.pnl), C.up, `${[...new Set(c.L.map(p => laneName(p.lane)))].join(', ')} · sold ${day(c.L.at(-1).closed_at)}`]);
  return { files: sheet({ kicker: 'All wins', title, side: signed(all), sideColor: C.up, sub, blocks: [{ rows }] }), alt: `${title}, ${signed(all)}. ${sub}` };
}
