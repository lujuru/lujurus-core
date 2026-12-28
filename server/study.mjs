// The long look: what became of every coin the desk ever judged, days later. The Brain only follows a coin for 4 hours,
// which says nothing about holding. This compares the price when a coin was judged with the price now, a day or more after,
// and learns which coins held up: story, theme, socials, safety, holders, liquidity, never the price move itself.
//   Held up   worth at least what it cost that day, with a pool left that you could still sell into.
//   Honest    one result per coin. A trait counts only if it points the same way in the older and the newer half. The whole
//             score is tried on coins it has not seen; if it cannot tell good from bad there, it is not used.
//   Per chain every chain learns from its own coins only. A chain with too few coins gets no points either way.
import { db, kv, pairs, buckets, BUCKET_LABEL, CHAINS } from './desk.mjs';
import { sheet, colors as C } from './cards.mjs';

const DAY = 864e5, FOLLOW = 21 * DAY, AGAIN = 12 * 3600e3, NEED = 200, MIN_N = 25, K = 30, BATCH = 30;
const LABEL = { ...BUCKET_LABEL, theme: 'Theme of the name', people: 'Number of holders', dev: 'Developer still holds', locked: 'Liquidity locked', linked: 'Linked wallets', score: "The Analyst's score" };
const THEMES = [['animals', /dog|inu|shib|cat|kitty|pepe|frog|bull|bear|ape|monkey|hamster|penguin|duck|goat|bird|fish|whale|wolf|fox|lion|tiger|panda/], ['AI', /\bai\b|\bagi\b|gpt|agent|robot|neural|claude|grok|openai/],
  ['politics', /trump|biden|maga|elon|musk|president|vance|america|politic|senat/], ['stocks and money', /stock|bank|fund|etf|wall ?st|nasdaq|dollar|gold|rich|money|bitcoin|btc/], ['games', /game|play|arcade|pixel|quest/], ['internet jokes', /meme|wojak|chad|gigachad|based|rizz|brain ?rot|sigma|skibidi|lol|moon|pump/]];
export const theme = (name, symbol) => { const t = `${name || ''} ${symbol || ''}`.toLowerCase(); return THEMES.find(([, r]) => r.test(t))?.[0] || 'something else'; };
const tier = (v, cuts, names) => v == null || !Number.isFinite(+v) ? null : names[cuts.findIndex(c => +v < c)] ?? names.at(-1);
export function traits(f = {}, name = '', symbol = '') {
  const { chain, run, h1, ...b } = buckets(f);
  const t = { ...b, theme: theme(name, symbol), people: tier(f.holders, [300, 1000, 5000], ['under 300', '300-1,000', '1,000-5,000', 'over 5,000']), dev: tier(f.devPct, [0.1, 4], ['nothing', 'under 4%', '4% or more']),
    locked: tier(f.lpLocked, [50, 95], ['under half', 'most of it', 'all of it']), linked: tier(f.networkWallets, [1, 10], ['none', '1-9', '10 or more']) };
  return Object.fromEntries(Object.entries(t).filter(([, v]) => v != null && v !== 'unknown'));
}

/* ---------- collecting ---------- */
function table() {
  db.exec('CREATE TABLE IF NOT EXISTS long_view (key TEXT PRIMARY KEY, chain TEXT, token TEXT, decision_id INTEGER, at INTEGER, ratio REAL, liq REAL, best REAL, gone INTEGER DEFAULT 0, checked INTEGER DEFAULT 0)');
}
// One row per coin: the first time it was judged with a safety answer, else the first time at all.
export function enlist(now = Date.now()) {
  table();
  return db.prepare(`INSERT INTO long_view (key, chain, token, decision_id, at) SELECT x.chain || ':' || x.token, x.chain, x.token, x.id, x.at FROM decisions x JOIN (
      SELECT chain, token, COALESCE(MIN(CASE WHEN features LIKE '%"safety":"%' THEN id END), MIN(id)) id FROM decisions WHERE price > 0 AND at < ? GROUP BY chain, token) y ON y.id = x.id
    WHERE true ON CONFLICT(key) DO NOTHING`).run(now - DAY).changes;
}
export async function step(now = Date.now()) {
  table();
  const c = db.prepare('SELECT chain FROM long_view WHERE at > ? AND checked < ? AND gone < 3 ORDER BY checked LIMIT 1').get(now - FOLLOW, now - AGAIN);
  if (!c) return false;
  const rows = db.prepare(`SELECT v.*, d.price FROM long_view v JOIN decisions d ON d.id = v.decision_id WHERE v.chain = ? AND v.at > ? AND v.checked < ? AND v.gone < 3 ORDER BY v.checked LIMIT ${BATCH}`).all(c.chain, now - FOLLOW, now - AGAIN);
  if (!rows.length) { db.prepare('DELETE FROM long_view WHERE decision_id NOT IN (SELECT id FROM decisions)').run(); return true; }
  let got; try { got = await pairs(c.chain, rows.map(r => r.token), null); } catch { return true; }   // no answer is not a result: try again later
  const listed = got.size > 0;
  for (const r of rows) {
    const p = got.get(r.token), x = p && +p.priceUsd / r.price;
    if (p && x > 0 && x < 5000) db.prepare('UPDATE long_view SET ratio = ?, liq = ?, best = MAX(COALESCE(best, 0), ?), gone = 0, checked = ? WHERE key = ?').run(x, +p.liquidity?.usd || 0, x, now, r.key);
    else if (listed || rows.length < 5) db.prepare('UPDATE long_view SET gone = gone + 1, checked = ? WHERE key = ?').run(now, r.key);
    else db.prepare('UPDATE long_view SET checked = ? WHERE key = ?').run(now - AGAIN + 600e3, r.key);
  }
  return true;
}

/* ---------- learning ---------- */
const logit = p => Math.log(Math.max(1e-3, p) / Math.max(1e-3, 1 - p)), rate = a => a.length ? a.filter(x => x.y).length / a.length : 0;
// What a dollar became. Capped at 10x so one lottery ticket cannot make a bad group look good; an empty pool pays nothing.
const money = a => a.length ? a.reduce((s, x) => s + (x.sellable ? Math.min(10, x.ratio) : 0), 0) / a.length : 0;
function weigh(rows) {
  const p = rate(rows), s = {}, w = {};
  for (const x of rows) for (const [k, v] of Object.entries(x.t)) { const y = ((s[k] ||= {})[v] ||= { n: 0, w: 0 }); y.n++; if (x.y) y.w++; }
  for (const k in s) for (const v in s[k]) { const y = s[k][v]; (w[k] ||= {})[v] = y.n >= MIN_N / 2 ? logit((y.w + K * p) / (y.n + K)) - logit(p) : 0; }
  return { p, s, w };
}
const sum = (w, t) => Object.entries(t).reduce((a, [k, v]) => a + (w[k]?.[v] || 0), 0);
export function fit(rows) {
  rows = [...rows].sort((a, b) => a.at - b.at);
  const half = rows.length >> 1, a = weigh(rows.slice(0, half)), b = weigh(rows.slice(half)), all = weigh(rows), weights = {}, list = [];
  for (const k in all.w) for (const v in all.w[k]) {
    const n = all.s[k][v].n, x = all.w[k][v], same = Math.sign(a.w[k]?.[v] || 0) === Math.sign(x) && Math.sign(b.w[k]?.[v] || 0) === Math.sign(x);
    if (n < MIN_N || !same || Math.abs(x) < 0.05) continue;
    (weights[k] ||= {})[v] = +x.toFixed(3); list.push({ k, v, n, held: all.s[k][v].w / n, w: +x.toFixed(3) });
  }
  // The fair test: learn on the older half only, then rank the newer half and see what really happened to it.
  const test = rows.slice(half).map(x => ({ ...x, g: sum(a.w, x.t) })).sort((x, y) => y.g - x.g), third = Math.floor(test.length / 3), top = test.slice(0, third), low = test.slice(-third), pt = rate(top), pl = rate(low);
  const se = Math.sqrt(pt * (1 - pt) / Math.max(1, third) + pl * (1 - pl) / Math.max(1, third)), works = rows.length >= NEED && pt > pl && (pt - pl) / (se || 1) > 2 && pt >= rate(test) * 1.15;
  const spread = rows.map(x => sum(weights, x.t)).sort((x, y) => x - y), scale = Math.max(0.2, Math.abs(spread[Math.floor(spread.length * 0.9)] || 0), Math.abs(spread[Math.floor(spread.length * 0.1)] || 0));
  return { n: rows.length, held: all.p, money: money(rows), works, scale, weights, traits: list.sort((x, y) => Math.abs(y.w) - Math.abs(x.w)), test: { n: test.length, top: pt, low: pl, all: rate(test), topMoney: money(top), lowMoney: money(low), allMoney: money(test) } };
}
export function rowsFor(chain = null, now = Date.now()) {
  table();
  return db.prepare(`SELECT v.*, d.features, d.name, d.symbol, d.verdict, d.score, d.liq liq0, d.steps FROM long_view v JOIN decisions d ON d.id = v.decision_id WHERE v.checked > 0 AND v.checked - v.at >= ? AND (v.ratio IS NOT NULL OR v.gone >= 1) ${chain ? 'AND v.chain = ?' : ''}`).all(...[DAY, chain].filter(Boolean)).map(r => {
    let f = {}; try { f = JSON.parse(r.features || '{}'); } catch { /* none */ }
    const sellable = !r.gone && r.liq >= Math.max(5e3, 0.25 * (r.liq0 || 0));
    return { ...r, f, t: traits(f, r.name, r.symbol), sellable, y: sellable && r.ratio >= 1, ratio: r.ratio || 0, days: (r.checked - r.at) / DAY };
  });
}
export function learn(now = Date.now()) {
  const chains = {}; for (const id of Object.keys(CHAINS)) { const rows = rowsFor(id, now); if (rows.length) chains[id] = fit(rows); }
  const out = { at: now, waiting: db.prepare('SELECT COUNT(*) n FROM long_view WHERE checked = 0').get().n, chains }; kv.set('long-view', out); return out;
}
// Points for one coin, -12 to 12, from its own chain only. Zero until that chain has enough coins and passed the fair test.
export function holdPoints(f, name, symbol, v = kv.get('long-view', null)) {
  const m = v?.chains?.[f?.chain]; if (!m?.works) return 0;
  return Math.max(-12, Math.min(12, sum(m.weights, traits(f, name, symbol)) / m.scale * 8));
}

/* ---------- the report ---------- */
const pc = x => Math.round(x * 100) + '%', back = x => '$' + (x * 100).toFixed(0);
const line = t => `${LABEL[t.k] || t.k}: ${t.v}`;
export function report(v = learn()) {
  const all = rowsFor(), n = all.length, days = n ? all.reduce((a, x) => a + x.days, 0) / n : 0, main = Object.entries(v.chains).sort((a, b) => b[1].n - a[1].n)[0], m = main?.[1];
  const groups = (name, f) => { const g = Object.groupBy(all.filter(x => f(x) != null), f); return Object.entries(g).filter(([, x]) => x.length >= 10).map(([k, x]) => ({ name, k, n: x.length, held: rate(x), money: money(x), dbl: x.filter(y => y.sellable && y.ratio >= 2).length })); };
  const why = x => { const s = (() => { try { return JSON.parse(x.steps || '[]').find(y => y.name === 'Safety' && y.state === 'fail')?.text; } catch { return null; } })(); return s ? s.replace(/^[^:]*:\s*/, '').split(';')[0].replace(/\d[\d,]*(\.\d+)?/g, '#').replace(/\.$/, '').slice(0, 60) : null; };
  const chain = groups('chain', x => x.chain), verdict = groups('verdict', x => x.verdict), score = groups('score', x => x.f.safety && x.score > 0 ? (x.score >= 62 ? '62 and up' : x.score >= 47 ? '47-61' : 'under 47') : null), safety = groups('safety', x => x.f.safety), refused = groups('refused', why).sort((a, b) => b.n - a.n).slice(0, 8), themes = groups('theme', x => theme(x.name, x.symbol));
  const say = g => g.map(x => `${x.k} ${x.n}/${pc(x.held)}/${back(x.money)}/${x.dbl}`).join('; ');
  const row = x => [CHAINS[x.k]?.label || x.k, `${pc(x.held)} of ${x.n} · $100 became ${back(x.money)}`, x.money >= 1 ? C.up : C.down];
  const good = m?.traits.filter(t => t.w > 0).slice(0, 6) || [], bad = m?.traits.filter(t => t.w < 0).slice(0, 6) || [];
  const alts = [`Long look: ${n} coins, ${days.toFixed(1)} days on average, ${v.waiting} not checked yet. Format: group coins/held up/what $100 became/doubled. Chain: ${say(chain)}. Verdict: ${say(verdict)}. Score: ${say(score)}. Safety: ${say(safety)}.`,
    m ? `${main[0]}: test on ${m.test.n} unseen coins: top third held ${pc(m.test.top)} ($100 became ${back(m.test.topMoney)}), bottom third ${pc(m.test.low)} (${back(m.test.lowMoney)}), all ${pc(m.test.all)} (${back(m.test.allMoney)}). Used: ${m.works}. ${m.traits.slice(0, 16).map(t => `${t.k}=${t.v} ${t.n}/${pc(t.held)}/${t.w}`).join('; ')}` : 'No chain has data yet.',
    `Refused for safety: ${say(refused)}. Themes: ${say(themes)}.`];
  const files = [
    sheet({ kicker: 'A week of scanning', title: n ? `${pc(rate(all))} of ${n} coins held up` : 'Still looking coins up', sub: `Every coin the bot judged, checked again ${days.toFixed(1)} days later on average. Held up: worth at least the same, and still possible to sell.`, foot: 'Real prices · no money was in most of these', blocks: [{ head: 'By chain' }, { rows: chain.map(row) }, { head: 'By what the bot said' }, { rows: verdict.map(row) }, score.length && { head: 'By score' }, score.length && { rows: score.map(row) }] }),
    m && sheet({ kicker: CHAINS[main[0]].label, title: m.works ? 'It can tell which coins hold up' : 'No clear pattern yet', sub: `Learned on the older half, tested on ${m.test.n} newer coins it had not seen.`, blocks: [{ rows: [['Best third by hold score', `${pc(m.test.top)} held · $100 became ${back(m.test.topMoney)}`, C.up], ['Worst third', `${pc(m.test.low)} held · $100 became ${back(m.test.lowMoney)}`, C.down]] },
      good.length && { head: 'Coins that held up more often' }, good.length && { rows: good.map(t => [line(t), `${pc(t.held)} of ${t.n}`, C.up]) }, bad.length && { head: 'Coins that faded' }, bad.length && { rows: bad.map(t => [line(t), `${pc(t.held)} of ${t.n}`, C.down]) }, { text: m.works ? 'These traits now add or take points when it buys, and count when it decides to keep holding.' : 'So it changes nothing for now. It keeps checking.', font: 'sans16' }] }),
    refused.length && sheet({ kicker: 'Was the safety check right?', title: 'Coins it refused', blocks: [{ rows: refused.map(row) }] })];
  return { files: files.filter(Boolean).flat(), alts, n };
}

export function startStudy({ post = null } = {}) {
  let busy = false, learned = 0, first = 0;
  setInterval(async () => {
    if (busy) return; busy = true;
    try {
      if (!first) { first = Date.now(); enlist(); }
      const more = await step();
      if (!more || Date.now() - learned > 3600e3) { if (!more) enlist(); if (Date.now() - learned > 1800e3 || (!more && !kv.get('study-sent', false))) { learned = Date.now(); const v = learn(); if (!more && post && !kv.get('study-sent', false) && Object.keys(v.chains).length) post(report(v), () => kv.set('study-sent', true)); } }
    } catch (e) { console.error('long look', e.message); }
    finally { busy = false; }
  }, 2500).unref();
}
