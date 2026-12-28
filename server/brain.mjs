// Brain: the desk's memory. It follows every coin the Analyst judged (bought, watched or rejected) for 4 hours
// and records what really happened, then learns from it.
//   Outcome   price at +15 min, +1 h and +4 h, the high and low in between, and whether it would have hit your
//             take-profit before your stop ("win"), the stop first ("loss"), or neither. Missing prices are not evidence of a loss.
//   Learning  every feature (liquidity, age, setup, news, buyers…) in buckets. Buckets that win more often than
//             average add points to the Analyst's score; ones that lose more take points away. Small samples are
//             pulled toward the average, so a lucky streak cannot fool it. It only adjusts once it has enough outcomes.
//   Benching  a setup whose expected result per trade is clearly negative is benched (Main stops buying it) until
//             the numbers recover. It never benches every setup.
//   Reviews   which rejections saved money, which ones missed winners, and lessons written in plain words.
import { bot, post } from './bots.mjs';
import { tradeLessons } from './hold.mjs';
import { db, kv, settings, running, log, pairs, matchesPool, REVIEWABLE, buckets, BUCKET_LABEL, NOT_OLD } from './desk.mjs';

const ROUND = 60e3, LEARN_EVERY = 10 * 60e3, NEED = 40, K = 25, MIN_N = 8;
let me = null, busy = false, lastLearn = 0;

export function startBrain() {
  me = bot('brain', { name: 'Brain', does: 'Follows what happened to every coin the Analyst judged, bought or not, learns which signals really win, and feeds that back into scoring.' });
  setTimeout(() => learn(true), 30e3);
  setInterval(round, ROUND).unref();
}

export async function track() {
  const s = settings(), now = Date.now();
  const list = db.prepare('SELECT * FROM decisions WHERE done = 0 AND at > ? AND price > 0').all(now - 4.3 * 3600e3);
  // Anything older than the window that never finished is closed with what it has.
  db.prepare("UPDATE decisions SET done = 1 WHERE done = 0 AND at <= ?").run(now - 4.3 * 3600e3);
  if (!list.length) return 0;
  const byChain = {};
  for (const d of list) (byChain[d.chain] = byChain[d.chain] || new Map()).set(d.token, d.pair);
  const prices = new Map(), unavailable = new Set();
  for (const [chain, toks] of Object.entries(byChain)) {
    try { const got = await pairs(chain, [...toks.keys()], me, Object.fromEntries(toks)); for (const [t, p] of got) prices.set(chain + ':' + t, p); }
    catch (e) { unavailable.add(chain); me?.fail(e, 'Could not check outcomes this minute'); }
  }
  const up = db.prepare(`UPDATE decisions SET peak_1h = ?, trough_1h = ?, peak_4h = ?, trough_4h = ?, out_15m = ?, out_1h = ?, out_4h = ?, last_ratio = ?, label = ?, done = ?, checked_at = ?, misses = ? WHERE id = ?`);
  let n = 0;
  for (const d of list) {
    if (unavailable.has(d.chain)) continue;
    const quote = prices.get(d.chain + ':' + d.token), age = now - d.at;
    const price = matchesPool(d, quote) ? +quote.priceUsd : null;
    if (!price) {
      const misses = d.misses + 1;
      // No quote on this pool is inconclusive. Preserve any observed first hit.
      up.run(d.peak_1h, d.trough_1h, d.peak_4h, d.trough_4h, d.out_15m, d.out_1h, d.out_4h, d.last_ratio, d.label, misses >= 30 ? 1 : 0, now, misses, d.id);
      continue;
    }
    const r = price / d.price;
    if (!Number.isFinite(r) || r >= 1000 || r <= 0.001) continue;
    const in1h = age <= 3600e3;
    const p1 = in1h ? Math.max(d.peak_1h || r, r) : d.peak_1h, t1 = in1h ? Math.min(d.trough_1h || r, r) : d.trough_1h;
    const p4 = Math.max(d.peak_4h || r, r), t4 = Math.min(d.trough_4h || r, r);
    let label = d.label;
    if (label == null) { if (r <= 1 - s.stopLossPct / 100) label = 0; else if (r >= 1 + s.tp1Pct / 100) label = 1; }
    const o15 = d.out_15m ?? (age >= 15 * 60e3 && age < 18 * 60e3 ? r - 1 : null), o1 = d.out_1h ?? (age >= 3600e3 && age < 63 * 60e3 ? r - 1 : null), o4 = age >= 4 * 3600e3 ? r - 1 : null;
    const done = o4 != null ? 1 : 0;
    if (done && label == null) label = 2;
    up.run(p1, t1, p4, t4, o15, o1, o4, r, label, done, now, 0, d.id);
    n++;
  }
  return n;
}

const logit = p => Math.log(Math.max(1e-4, p) / Math.max(1e-4, 1 - p));
function learn(quiet) {
  const s = settings();
  const rows = db.prepare(`SELECT * FROM decisions WHERE done = 1 AND label IS NOT NULL AND ${REVIEWABLE} AND ${NOT_OLD} AND at > ?`).all(Date.now() - 30 * 864e5);
  const n = rows.length, wins = rows.filter(r => r.label === 1).length;
  const p = n ? wins / n : 0;
  const stats = {};   // key -> value -> { n, w, ret }
  for (const r of rows) {
    const b = buckets(JSON.parse(r.features || '{}'));
    for (const [k, v] of Object.entries(b)) {
      const x = ((stats[k] = stats[k] || {})[v] = stats[k][v] || { n: 0, w: 0, ret: 0, observed: 0 });
      x.n++; if (r.label === 1) x.w++; if (Number.isFinite(r.out_1h)) { x.ret += r.out_1h; x.observed++; }
    }
  }
  const weights = {}, table = [];
  for (const [k, vals] of Object.entries(stats)) for (const [v, x] of Object.entries(vals)) {
    const shrunk = (x.w + K * p) / (x.n + K);
    const w = x.n >= MIN_N && n >= NEED ? Math.max(-8, Math.min(8, 10 * (logit(shrunk) - logit(p)))) : 0;
    (weights[k] = weights[k] || {})[v] = +w.toFixed(2);
    table.push({ key: k, label: BUCKET_LABEL[k] || k, value: v, n: x.n, winRate: x.w / x.n, avg1h: x.observed ? x.ret / x.observed : null, weight: +w.toFixed(2) });
  }
  // Expected result per trade if every coin in a setup were bought with your exits.
  const fee = 2 * s.feePct + 2 * s.slipPct;
  const setups = {};
  for (const r of rows) { const k = r.setup || 'none'; const x = (setups[k] = setups[k] || { n: 0, w: 0, l: 0, flat: 0 }); x.n++; if (r.label === 1) x.w++; else if (r.label === 0) x.l++; else x.flat++; }
  for (const x of Object.values(setups)) { x.winRate = x.w / x.n; x.expectancy = (x.w * s.tp1Pct - x.l * s.stopLossPct) / x.n - fee; }
  const overall = n ? (wins * s.tp1Pct - rows.filter(r => r.label === 0).length * s.stopLossPct) / n - fee : 0;
  const ranked = Object.entries(setups).filter(([k, x]) => k !== 'none' && x.n >= 30).sort((a, b) => b[1].expectancy - a[1].expectancy);
  const benched = s.benchLosers ? ranked.slice(1).filter(([, x]) => x.expectancy < 0 && x.expectancy < overall - 5).map(([k]) => k) : [];
  // Verdict review: did rejecting save money, did watching miss winners?
  const verdicts = {};
  for (const r of rows) { const x = (verdicts[r.verdict] = verdicts[r.verdict] || { n: 0, w: 0, l: 0, sumPeak: 0 }); x.n++; if (r.label === 1) x.w++; if (r.label === 0) x.l++; x.sumPeak += (r.peak_4h || 1) - 1; }
  const missed = db.prepare(`SELECT id, at, symbol, chain, token, verdict, score, peak_4h, out_4h, setup FROM decisions WHERE done = 1 AND ${REVIEWABLE} AND label = 1 AND peak_4h > 1 AND verdict != 'BUY' AND taken = 0 AND at > ? ORDER BY peak_4h DESC LIMIT 8`).all(Date.now() - 3 * 864e5);
  const dodged = db.prepare(`SELECT id, at, symbol, chain, token, verdict, score, trough_4h, out_4h, misses FROM decisions WHERE done = 1 AND ${REVIEWABLE} AND label = 0 AND taken = 0 AND trough_4h < 1 AND verdict = 'REJECT' AND at > ? ORDER BY trough_4h ASC LIMIT 8`).all(Date.now() - 3 * 864e5);
  // Lessons in plain words: the clearest differences with enough samples.
  const lessons = table.filter(x => x.n >= 15 && n >= NEED && Math.abs(x.winRate - p) >= 0.06).sort((a, b) => Math.abs(b.winRate - p) * Math.sqrt(b.n) - Math.abs(a.winRate - p) * Math.sqrt(a.n)).slice(0, 8)
    .map(x => ({ good: x.winRate > p, text: `${x.label}: ${x.value} won ${Math.round(x.winRate * 100)}% of ${x.n} coins, against ${Math.round(p * 100)}% overall.` }));
  for (const k of benched) lessons.unshift({ good: false, text: `${k} setups are benched: about ${setups[k].expectancy.toFixed(1)}% per trade after costs over ${setups[k].n} coins.` });
  const prev = kv.get('brain', {}), t = tradeLessons(); kv.set('trade-lessons', t);   // and from what the desk really bought and sold
  const brain = { at: Date.now(), ready: n >= NEED, samples: n, need: NEED, winRate: p, expectancy: overall, breakeven: (s.stopLossPct + fee) / (s.tp1Pct + s.stopLossPct), weights, table, setups, benched, verdicts, missed, dodged, lessons };
  kv.set('brain', brain);
  if (!quiet && brain.ready && !prev.ready) log('brain', 'lesson', `The Brain has ${n} finished outcomes and now adjusts the Analyst's scores.`);
  for (const k of benched) if (!(prev.benched || []).includes(k)) log('brain', 'bench', `Benched ${k} setups: they lose on average after costs. Main lane stops buying them until that changes.`);
  for (const k of prev.benched || []) if (!benched.includes(k)) log('brain', 'bench', `${k} setups are back: their results recovered.`);
  if (lessons.length && JSON.stringify(lessons) !== JSON.stringify(prev.lessons)) post('brain', 'lesson', { lessons: lessons.slice(0, 3).map(l => l.text), samples: n }, 'brain-lessons');
  return brain;
}

async function round() {
  if (busy) return;
  if (me.paused || !running()) { me.beat(me.paused ? 'Paused' : 'Desk stopped'); return; }
  busy = true;
  try {
    me.beat('Checking what happened to earlier picks');
    const n = await track();
    if (Date.now() - lastLearn > LEARN_EVERY) { lastLearn = Date.now(); me.beat('Learning from outcomes'); learn(false); }
    const b = kv.get('brain', {});
    me.done(`Following ${n} coins · ${b.samples || 0} finished outcomes${b.ready ? ' · adjusting scores' : ` · learns after ${NEED}`}`);
  } catch (e) { me.fail(e, 'Round failed'); }
  finally { busy = false; }
}
export const relearn = () => learn(true);
