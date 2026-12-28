// The trade diary. For every coin it buys, the desk writes down why, and when it sells, what happened, what it could have
// known beforehand, how often that went wrong before, and what it does with that. Saved in the desk database, posted in logs.
//   One coin is one entry, however many lanes traded it.
//   One bad trade is a story, not a rule. Scores move through tradeLessons (hold.mjs) and the long look (study.mjs), and a
//   warning sign becomes a hard "do not buy" (learnStops) only when it lost clearly in both the older and the newer half of
//   the trades, and did worse than coins without it. The Random lane ignores these, so it keeps testing whether they are right.
//   A day or more after a sale it looks once more: a coin that ran 50% higher after being sold gets a second entry.
import { db, kv, settings, CHAINS, LANES } from './desk.mjs';
import { traits, LABEL } from './study.mjs';
import { fromTrades, tradeLessons } from './hold.mjs';
import { reasonText } from './executor.mjs';
import { sheet, coinLabel, colors as C, money, signed, pct, sinceText } from './cards.mjs';

const DAY = 864e5, SINCE = 'debrief-since';
const parse = (s, d) => { try { return JSON.parse(s) ?? d; } catch { return d; } };
export function table() { db.exec('CREATE TABLE IF NOT EXISTS debriefs (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER, kind TEXT, coin TEXT, symbol TEXT, positions TEXT, pnl REAL, cause TEXT, entry TEXT)'); }

// Warning signs that were visible at the moment of buying.
const SIGNS = [
  ['lock', 'the liquidity was not proven to be locked', f => f.chain && !(f.lpLocked >= 50)],
  ['who', 'nobody could say who held it', f => f.safety && !(f.holders > 0)],
  ['few', 'it had under 300 holders', f => f.holders > 0 && f.holders < 300],
  ['new', 'the pool was under an hour old', f => f.ageMin != null && f.ageMin < 60],
  ['thin', 'the pool held under $25k', f => f.liq != null && f.liq < 25e3],
  ['whales', 'ten wallets held over 30% of it', f => f.top10 > 30],
  ['bundle', 'linked or insider wallets were found', f => f.insiders > 0 || f.networkWallets > 0],
  ['quiet', 'it had no socials or website', f => f.socials === 0],
  ['copy', 'a bigger coin already had the same name', f => f.copies >= 1 && !f.leader],
  ['late', 'it had already run over 50% in the hour', f => f.run > 50],
  ['nosetup', 'the chart showed no clear entry', f => f.setup === 'none'],
];
export const signs = f => SIGNS.filter(([, , t]) => t(f || {})).map(([id, text]) => ({ id, text }));

// Every finished coin so far: its result, and which signs it showed.
function past(before = Infinity) {
  const coins = new Map();
  for (const r of db.prepare(`SELECT p.*, d.features FROM positions p LEFT JOIN decisions d ON d.id = p.decision_id WHERE p.status = 'closed' AND p.cost_usd > 0 AND p.pnl_usd IS NOT NULL AND COALESCE(p.exit_reason,'') NOT IN ('DATA_LOST','RESET','CLOSED_BY_YOU') ORDER BY p.closed_at`).all()) {
    if (r.closed_at >= before) continue;
    const k = r.chain + ':' + r.token, x = coins.get(k) || { pnl: 0, cost: 0, f: parse(r.features, {}), at: r.closed_at, pulled: false, reason: r.exit_reason }; x.pnl += r.pnl_usd; x.cost += r.cost_usd; x.pulled ||= r.exit_reason === 'LIQUIDITY_PULLED'; coins.set(k, x);
  }
  return [...coins.values()];
}
/* ---------- rules it makes for itself ---------- */
const NEED = 20, EACH = 8, LOSS = -0.08, WORSE = 0.08, MOST = 3;
export function learnStops(now = Date.now()) {
  const all = past().filter(x => x.at > now - 90 * DAY).map(x => ({ ...x, net: Math.max(-1, Math.min(1.5, x.pnl / x.cost)) })), half = all.length >> 1, avg = a => a.reduce((n, x) => n + x.net, 0) / (a.length || 1), out = [];
  for (const [id, text, test] of SIGNS) {
    const parts = [all.slice(0, half), all.slice(half)].map(h => [h.filter(x => test(x.f)), h.filter(x => !test(x.f))]), yes = parts.flatMap(p => p[0]);
    if (yes.length < NEED || !parts.every(([y, n]) => y.length >= EACH && n.length >= EACH && avg(y) < LOSS && avg(y) < avg(n) - WORSE)) continue;
    out.push({ id, text, n: yes.length, lost: yes.filter(x => x.pnl <= 0).length, net: avg(yes), rest: avg(parts.flatMap(p => p[1])) });
  }
  return out.sort((a, b) => a.net - b.net).slice(0, MOST);
}
// The rule that forbids this coin, or null.
export function stopped(f) { const on = kv.get('diary-stops', []); return on.length ? on.find(x => SIGNS.find(s => s[0] === x.id)?.[2](f || {})) || null : null; }
function stopsCard(old, on) {
  const added = on.filter(x => !old.some(y => y.id === x.id)), gone = old.filter(x => !on.some(y => y.id === x.id)); if (!added.length && !gone.length) return null;
  const lines = [...added.map(x => ['I stop buying these', `Coins where ${x.text}. ${x.lost} of ${x.n} lost money, ${pct(x.net * 100, 0)} on average. Coins without that: ${pct(x.rest * 100, 0)}.`]), ...gone.map(x => ['Allowed again', `Coins where ${x.text}. The newer trades no longer show it is a problem.`])];
  return { files: sheet({ kicker: 'Trade diary · my own rules', title: added.length ? 'New rule from my trades' : 'I dropped a rule', sub: 'True in both the older and the newer half of the trades.', foot: 'The Random lane still buys them, to keep testing this', blocks: lines.flatMap(([h, t]) => [{ head: h }, { text: t }]) }), alt: `My own rules changed. ${lines.map(([h, t]) => `${h}: ${t}`).join(' ')}`, color: 0x075abe };
}
const cap = s => s[0].toUpperCase() + s.slice(1), list = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a.at(-1);

/* ---------- when it buys ---------- */
export function buyEntry(rows) {
  const p = rows[0], d = p.decision_id ? db.prepare('SELECT * FROM decisions WHERE id = ?').get(p.decision_id) : null, f = parse(d?.features, {}), bad = signs(f);
  const why = [d?.setup && d.setup !== 'none' && `a ${d.setup} on the chart`, f.buyShare >= 0.55 && `${Math.round(f.buyShare * 100)}% of trades were buys`, f.volPace >= 1.3 && 'volume was speeding up', f.news >= 1 && 'it was in the news', f.trending && 'it was trending', f.socials >= 2 && 'it has socials and a website', f.safety === 'clean' && 'the safety check was clean'].filter(Boolean);
  const only = rows.every(x => x.lane === 'random');
  return { kind: 'buy', title: `Bought ${coinLabel(p)}`, lines: [
    ['Why', only ? 'Picked at random, to compare the bot with luck.' : why.length ? cap(list(why.slice(0, 4))) + `. Score ${Math.round(d?.score ?? p.score ?? 0)} of 100.` : `Score ${Math.round(d?.score ?? p.score ?? 0)} of 100.`],
    ['Worries', bad.length ? cap(list(bad.slice(0, 3).map(x => x.text))) + '.' : 'None of the usual warning signs.'],
    ...(p.conviction ? [['Conviction buy', `${money(p.first_usd)} instead of the normal size, because it has ${list(p.conviction.split(', ').slice(0, 6))}. A best guess, not proven yet.`]] : []),
    ['Plan', `Out at −${settings().stopLossPct}%, or at once if the liquidity drops.${only || !(settings().addUsd > 0) ? '' : ` If it climbs, add ${money(settings().addUsd)} at each +${settings().addStepPct}% and raise the stop.`}`]], signs: bad.map(x => x.id) };
}
/* ---------- when it sells ---------- */
export function sellEntry(rows, now = Date.now()) {
  const p = rows.slice().sort((a, b) => b.closed_at - a.closed_at)[0], f = parse(p.decision_id && db.prepare('SELECT features FROM decisions WHERE id = ?').get(p.decision_id)?.features, {});
  const pnl = rows.reduce((a, x) => a + x.pnl_usd, 0), cost = rows.reduce((a, x) => a + x.cost_usd, 0), peak = p.peak_price && p.entry_price ? (Math.max(...rows.map(x => x.peak_price || 0)) / p.entry_price - 1) * 100 : null, held = sinceText(p.closed_at - Math.min(...rows.map(x => x.opened_at)));
  const bad = signs(f), before = past(Math.min(...rows.map(x => x.closed_at))), won = pnl > 0, liqDrop = p.entry_liq && p.last_liq != null ? (1 - p.last_liq / p.entry_liq) * 100 : null;
  const R = p.exit_reason, cause = R === 'LIQUIDITY_PULLED' ? 'pulled' : won ? 'won' : peak >= 20 ? 'gave back' : R === 'STOP_LOSS' ? 'fell' : 'went nowhere';
  const what = { pulled: `The money in the pool was taken out${liqDrop > 0 ? ` (${Math.round(liqDrop)}% gone)` : ''} ${held} after buying. There was nothing left to sell into.`,
    won: `It rose ${pct(peak, 0)} at its best and was sold after ${held}: ${reasonText(R)}.`, 'gave back': `It was up ${pct(peak, 0)} at its best, then fell back. Sold after ${held}: ${reasonText(R)}.`,
    fell: `It went ${peak > 3 ? `up ${pct(peak, 0)} at most, then` : 'straight'} down to the stop, ${held} after buying.`, 'went nowhere': `Nothing happened. Sold after ${held}: ${reasonText(R)}.` }[cause];
  // How coins with the same sign did before this one. The most telling sign is the one that went wrong most often.
  const seen = bad.map(x => { const same = before.filter(y => SIGNS.find(s => s[0] === x.id)[2](y.f)); return { ...x, n: same.length, lost: same.filter(y => y.pnl <= 0).length, pulled: same.filter(y => y.pulled).length }; });
  const key = (cause === 'pulled' && seen.find(x => ['who', 'lock'].includes(x.id))) || seen.filter(x => x.n >= 5).sort((a, b) => b.lost / b.n - a.lost / a.n)[0] || seen[0];
  const known = won ? (bad.length ? `It worked even though ${list(bad.slice(0, 2).map(x => x.text))}.` : 'The signs were good and it worked.') : bad.length ? cap(list(bad.slice(0, 3).map(x => x.text))) + '.' : 'Nothing looked wrong beforehand. Some losses are just the price of playing.';
  const count = key ? key.n ? `Before this, ${key.lost} of ${key.n} coins where ${key.text} lost money${key.pulled ? `, ${key.pulled} of them drained` : ''}.` : `This is the first finished coin where ${key.text}.` : `Before this, ${before.filter(x => x.pnl > 0).length} of ${before.length} coins made money.`;
  const pts = fromTrades({ ...f, chain: p.chain }, kv.get('trade-lessons', null), p.name, p.symbol), n = kv.get('trade-lessons', null)?.chains?.[p.chain]?.n || 0, need = 20, where = CHAINS[p.chain]?.label || p.chain;
  const guarded = p.chain !== 'solana' && bad.some(x => x.id === 'who' || (x.id === 'lock' && (f.ageMin < 1440 || f.liq < 50e3 || f.holders < 300)));
  const rule = bad.map(x => kv.get('diary-stops', []).find(y => y.id === x.id)).find(Boolean);
  const change = rule && !won ? `I no longer buy coins where ${rule.text}: ${rule.lost} of ${rule.n} lost money.`
    : guarded && !won ? 'A coin like this is no longer bought: without proof of a lock it must be a day old with 300 holders and $50k in the pool.'
    : Math.abs(pts) >= 0.5 ? `Compared with my other ${n} trades on ${where}, coins like this did ${pts > 0 ? 'better' : 'worse'}, so they score ${Math.abs(pts).toFixed(1)} points ${pts > 0 ? 'higher' : 'lower'}.`
    : n < need ? `Nothing yet. I have ${n} finished coins on ${where} and change scores after ${need}.` : 'Nothing. One trade is not a pattern, so it is counted and the rules stay.';
  return { kind: 'sell', title: cause === 'pulled' ? `${coinLabel(p)} was drained` : `${coinLabel(p)}: ${won ? 'what went right' : 'what went wrong'}`, pnl, cost, cause, lines: [['What happened', what], [won ? 'What I saw' : 'What I could have known', known], ['Seen before', count], ['What changes', change]], signs: bad.map(x => x.id) };
}
const save = (kind, rows, e, at) => db.prepare('INSERT INTO debriefs (at, kind, coin, symbol, positions, pnl, cause, entry) VALUES (?,?,?,?,?,?,?,?)').run(at, kind, rows[0].chain + ':' + rows[0].token, coinLabel(rows[0]), JSON.stringify(rows.map(x => x.id)), e.pnl ?? null, e.cause || null, JSON.stringify(e));

export function entryCard(e, rows) {
  const lanes = rows.map(x => LANES[x.lane]?.name || x.lane), sum = rows.reduce((a, x) => a + x.cost_usd, 0);
  return { files: sheet({ kicker: e.kind === 'buy' ? 'Trade diary · bought' : e.kind === 'later' ? 'Trade diary · looking back' : 'Trade diary · sold', title: e.title, side: e.kind === 'sell' ? signed(e.pnl) : null, sideColor: e.pnl > 0 ? C.up : C.down, sub: `${CHAINS[rows[0].chain]?.label || rows[0].chain} · ${list(lanes)} · ${money(sum)} of paper money`, blocks: e.lines.flatMap(([h, t]) => [{ head: h }, { text: t }]) }),
    alt: `${e.title}. ${e.lines.map(([h, t]) => `${h}: ${t}`).join(' ')}`, color: e.kind === 'buy' ? 0x075abe : (e.pnl ?? 1) > 0 ? 0x027756 : 0xbd3549, sale: e.kind === 'sell', token: rows[0].token, chain: rows[0].chain };
}
// One round: new buys, new sales, then sales worth a second look. Returns the cards to post.
export function round(now = Date.now(), wait = 45e3) {
  table();
  const since = kv.get(SINCE, null) ?? (kv.set(SINCE, now), now), out = [];
  const done = new Set(db.prepare("SELECT kind, positions FROM debriefs WHERE at > ?").all(now - 40 * DAY).flatMap(r => parse(r.positions, []).map(id => r.kind + id)));
  const group = rows => Object.values(Object.groupBy(rows, r => r.chain + ':' + r.token));
  for (const rows of group(db.prepare('SELECT * FROM positions WHERE opened_at > ? AND opened_at < ? ORDER BY id').all(Math.max(since, now - 2 * DAY), now - wait).filter(p => !done.has('buy' + p.id)))) { const e = buyEntry(rows); save('buy', rows, e, now); out.push(entryCard(e, rows)); }
  for (const rows of group(db.prepare("SELECT * FROM positions WHERE status = 'closed' AND pnl_usd IS NOT NULL AND closed_at > ? AND closed_at < ? ORDER BY id").all(now - 40 * DAY, now - wait).filter(p => !done.has('sell' + p.id) && p.exit_reason !== 'RESET'))) {
    const e = sellEntry(rows, now), at = Math.max(...rows.map(x => x.closed_at)); save('sell', rows, e, at); if (at > since - 3600e3) out.push(entryCard(e, rows));   // older trades are written down, not posted one by one
  }
  let ran = []; try { ran = db.prepare("SELECT p.*, a.high, a.sold, a.high_at FROM positions p JOIN after_sale a ON a.position_id = p.id WHERE a.checked - p.closed_at > ? AND a.high > a.sold * 1.5 AND p.closed_at > ?").all(DAY, since).filter(p => !done.has('later' + p.id)); } catch { /* not started yet */ }
  for (const rows of group(ran)) {
    const p = rows[0], up = (p.high / p.sold - 1) * 100, e = { kind: 'later', title: `${coinLabel(p)} ran after I sold`, lines: [['What happened', `It went ${pct(up, 0)} above my selling price, ${sinceText(p.high_at - p.closed_at)} later. I had sold because of: ${reasonText(p.exit_reason)}.`], ['What it means', 'Counted in the test of selling rules. If this keeps happening, a looser rule wins that test.']] };
    save('later', rows, e, now); out.push(entryCard(e, rows));
  }
  return out;
}
export const diary = (limit = 20) => { table(); return db.prepare("SELECT at, kind, symbol, pnl, entry FROM debriefs WHERE kind != 'buy' ORDER BY at DESC, id DESC LIMIT ?").all(limit).map(r => ({ ...r, ...parse(r.entry, {}), at: r.at })); };

/* ---------- all trades together, once a week ---------- */
export function lessonsCard() {
  table();
  const all = past(), name = { pulled: 'Pool was drained', won: 'Made money', 'gave back': 'Was up 20%, gave it back', fell: 'Went straight to the stop', 'went nowhere': 'Went nowhere' };
  const by = Object.entries(Object.groupBy(db.prepare("SELECT cause, pnl FROM debriefs WHERE kind = 'sell'").all(), r => r.cause)).map(([k, v]) => ({ k, n: v.length, pnl: v.reduce((a, x) => a + x.pnl, 0) })).sort((a, b) => a.pnl - b.pnl);
  const sg = SIGNS.map(([id, text, t]) => { const x = all.filter(y => t(y.f)); return { text, n: x.length, won: x.filter(y => y.pnl > 0).length, net: x.reduce((a, y) => a + y.pnl, 0) / (x.reduce((a, y) => a + y.cost, 0) || 1) * 100 }; }).filter(x => x.n >= 5).sort((a, b) => a.net - b.net);
  const total = by.reduce((a, x) => a + x.pnl, 0), n = by.reduce((a, x) => a + x.n, 0);
  return { n, files: sheet({ kicker: 'Trade diary', title: `What ${n} finished trades taught me`, side: signed(total), sideColor: total > 0 ? C.up : C.down, foot: 'Paper trades · one line per coin', blocks: [{ head: 'How they ended' }, { rows: by.map(x => [`${name[x.k] || x.k} · ${x.n}`, signed(x.pnl), x.pnl > 0 ? C.up : C.down]) }, sg.length && { head: 'What I could see when buying' }, sg.length && { rows: sg.map(x => [cap(x.text), `${x.won} of ${x.n} won · ${pct(x.net, 0)}`, x.net > 0 ? C.up : C.down]) }] }),
    alt: `${n} finished trades, ${signed(total)}. Ended: ${by.map(x => `${x.k} ${x.n} ${signed(x.pnl)}`).join('; ')}. Signs (won/coins/result): ${sg.map(x => `${x.text} ${x.won}/${x.n}/${pct(x.net, 0)}`).join('; ')}.`, color: 0x075abe };
}
export function startDebriefs({ post }) {
  let looked = 0;
  const go = () => { try {
    const news = round(); for (const c of news) post(c);
    // Right after every sale, not on a timer: the next coin is scored with this one's lesson already in.
    if (news.some(c => c.sale)) { kv.set('trade-lessons', tradeLessons()); looked = 0; }
    if (Date.now() - looked > 30 * 60e3) { looked = Date.now(); const old = kv.get('diary-stops', []), on = learnStops(), c = stopsCard(old, on); kv.set('diary-stops', on); if (c) post(c); }
    if (Date.now() - kv.get('lessons-sent', 0) > 7 * DAY) { const c = lessonsCard(); if (c.n) { kv.set('lessons-sent', Date.now()); post(c); } }
  } catch (e) { console.error('trade diary', e.message); } };
  if (kv.get(SINCE, null) == null) kv.set(SINCE, Date.now() - 6 * 3600e3);   // the first time, today's trades are posted too
  setTimeout(go, 50e3).unref(); setInterval(go, 60e3).unref();
}
