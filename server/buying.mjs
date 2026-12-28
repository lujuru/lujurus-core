// Why the desk is or is not buying: the last 24 hours, against the week before. Shown under /bots.
// Every coin counts once, at the check where it got furthest. It only reads.
import { db, kv, settings, running, LANES, etDayStart, exitRules, NOT_OLD } from './desk.mjs';
import { sheet } from './cards.mjs';

const DAY = 864e5, parse = (x, d) => { try { return x ? JSON.parse(x) : d; } catch { return d; } };
const REASONS = { chart: 'No chart yet', spike: 'Spiking, or already ran too far', safety: 'Failed the safety check', wait: 'Safety check did not load', setup: 'Good score, no clean entry', bench: 'Setup benched by the Brain', brain: 'Score lowered by the Brain', score: 'Score too low', limit: 'Wanted, but a limit said no', basics: 'Too small, thin or old', bought: 'Bought' };
const RANK = ['basics', 'chart', 'spike', 'safety', 'wait', 'score', 'brain', 'setup', 'bench', 'limit', 'bought'];
export function gate(d, s) {
  const last = parse(d.steps, []).at(-1) || {}, text = last.text || '';
  if (d.taken) return 'bought';
  if (last.name === 'Basics') return 'basics';
  if (last.name === 'Chart') return /No candles/.test(text) ? 'chart' : 'spike';
  if (last.name === 'Safety') return last.state === 'fail' ? 'safety' : 'wait';
  if (d.verdict === 'BUY' || /refused/.test(d.lanes || '')) return 'limit';
  if (/benched/.test(text)) return 'bench';
  if (d.score >= s.minScore) return 'setup';
  return d.base_score >= s.minScore ? 'brain' : 'score';
}
export function buying(now = Date.now()) {
  const s = settings(), best = new Map(), lost = {};
  for (const d of db.prepare(`SELECT chain, token, symbol, verdict, score, base_score, steps, lanes, taken FROM decisions WHERE at > ? AND ${NOT_OLD}`).iterate(now - DAY)) {
    const g = gate(d, s), k = d.chain + d.token, was = best.get(k);
    if (!was || RANK.indexOf(g) > RANK.indexOf(was)) best.set(k, g);
    for (const v of Object.values(parse(d.lanes, {}) || {})) if (/^refused: /.test(v)) { const why = v.slice(9).replace(/\d+ min ago/, 'recently').replace(/^\d+ open and \d+ pending/, 'full'); lost[why] = (lost[why] || 0) + 1; }
  }
  const count = {}; for (const g of best.values()) count[g] = (count[g] || 0) + 1;
  const buys = (a, b, own) => db.prepare(`SELECT COUNT(DISTINCT chain || token) n FROM positions WHERE opened_at > ? AND opened_at <= ? AND lane ${own ? '!=' : '='} 'random'`).get(a, b).n;
  const seen = (a, b) => db.prepare('SELECT COUNT(DISTINCT chain || token) n FROM decisions WHERE at > ? AND at <= ?').get(a, b).n;
  const first = db.prepare('SELECT MIN(at) t FROM decisions').get().t || now, days = Math.min(7, Math.floor((now - DAY - first) / DAY));
  let weekSeen = 0; for (let k = 1; k <= days; k++) weekSeen += seen(now - (k + 1) * DAY, now - k * DAY);
  const brain = kv.get('brain', {}) || {}, today = etDayStart();
  return { on: running(), checked: best.size, usualChecked: days ? weekSeen / days : null, bought: buys(now - DAY, now, true), usualBought: days ? buys(now - (days + 1) * DAY, now - DAY, true) / days : null, random: buys(now - DAY, now, false), days,
    reasons: RANK.filter(g => g !== 'bought' && count[g]).map(g => [REASONS[g], count[g]]).sort((a, b) => b[1] - a[1]), lost: Object.entries(lost).sort((a, b) => b[1] - a[1]).slice(0, 4),
    stopped: Object.keys(LANES).filter(id => s.lanes[id] && kv.get('daystop-' + id) === today).map(id => LANES[id].name), benched: s.benchLosers ? brain.benched || [] : [], minScore: s.minScore,
    lanes: Object.keys(LANES).filter(id => s.lanes[id]).map(id => [LANES[id].name, db.prepare("SELECT COUNT(*) n FROM positions WHERE lane = ? AND status = 'open'").get(id).n, exitRules(id, s).maxOpen]) };
}
export function buyingBlocks(b = buying()) {
  const usual = n => n == null ? '' : ` · usual ${n < 10 ? n.toFixed(1) : Math.round(n)}`;
  const notes = [!b.on && 'The desk is switched off, so nothing is bought.', b.stopped.length && `Stopped until midnight Eastern after its daily loss limit: ${b.stopped.join(', ')}.`, b.benched.length && `Benched because they lose money after costs: ${b.benched.join(', ')} setups.`].filter(Boolean);
  return [{ head: 'Buying, last 24 hours' }, { facts: [['Coins checked', b.checked + usual(b.usualChecked)], ['Coins bought', b.bought + usual(b.usualBought)]] }, ...notes.map(text => ({ text, font: 'sans16' })),
    b.reasons.length && { head: 'Why the others were not bought' }, b.reasons.length && { rows: b.reasons.map(([k, n]) => [k, String(n)]) },
    b.lost.length && { head: 'Limits that said no' }, b.lost.length && { rows: b.lost.map(([k, n]) => [k[0].toUpperCase() + k.slice(1), String(n)]) }];
}
export const buyingText = b => `Last 24 hours: ${b.checked} coins checked (usual ${b.usualChecked == null ? 'unknown' : Math.round(b.usualChecked)}), ${b.bought} bought (usual ${b.usualBought == null ? 'unknown' : b.usualBought.toFixed(1)}), ${b.random} by Random. Desk ${b.on ? 'on' : 'off'}. ${b.stopped.length ? 'Loss limit: ' + b.stopped.join(', ') + '. ' : ''}${b.benched.length ? 'Benched: ' + b.benched.join(', ') + '. ' : ''}${b.reasons.map(([k, n]) => `${k} ${n}`).join('; ')}. ${b.lost.map(([k, n]) => `${k} ${n}`).join('; ')}`;
export function buyingMessage(now = Date.now()) {
  const b = buying(now);
  return { files: sheet({ kicker: 'Paper desk', title: b.on ? 'The bot is running' : 'The bot is switched off', at: now, foot: `Each coin counts once · buys need a score of ${b.minScore}`, blocks: buyingBlocks(b) }), alt: buyingText(b) };
}
