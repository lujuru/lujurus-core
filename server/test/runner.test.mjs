import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-test-'));
const desk = await import('../desk.mjs'); desk.openDesk(dir);
const { db, settings, exitRules, kv, lane, laneStats, LANES } = desk;
const { decide } = await import('../manager.mjs');
const { wants, check } = await import('../risk.mjs');
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const MIN = 60e3;
// Plays a price path (one price every 10 minutes) through exit rules. Costs are left out.
function play(r, prices) {
  const p = { entry_price: 1, stop_price: 1 - r.stopLossPct / 100, tp1_done: 0, opened_at: 0, peak_price: 1, entry_liq: 100 };
  let left = 1, back = 0;
  for (const [i, price] of prices.entries()) {
    const x = decide(p, price, 100, r, (i + 1) * 10 * MIN); p.peak_price = x.peak; p.stop_price = x.stop;
    if (!x.reason) continue;
    back += left * x.fraction * price; left *= 1 - x.fraction;
    if (x.fraction === 1) return { back, reason: x.reason };
    p.tp1_done = 1; p.stop_price = Math.max(p.stop_price, 1.02);
  }
  return { back: back + left * prices.at(-1), reason: null };
}
const now = () => settings(), old = () => ({ ...settings(), trailPct: 20 });
test('there is one bot, whatever was saved before', () => {
  kv.set('settings', { lanes: { main: true, early: false, momentum: true, random: true } });
  assert.deepEqual(settings().lanes, { main: true }); assert.deepEqual(Object.keys(LANES), ['main']); assert.deepEqual(exitRules(null, settings()), settings()); kv.set('settings', {});
});
test('one decision: a BUY, or just under the score when it is both early and moving', () => {
  const s = settings(), f = { ageMin: 60, mcap: 1e5, safety: 'clean', chain: 'solana', insiders: 0, top10: 20, buyShare: 0.6, run: 40, h1: 30, trendUp: true, volPace: 2 }, w = (d, x = {}) => wants('main', d, { ...f, ...x }, s);
  assert.equal(w({ verdict: 'BUY', score: 70 })[0], true); assert.match(w({ verdict: 'BUY', score: 70 }, { old: true })[1], /older coin that suddenly moves/);
  const near = { verdict: 'WATCH', score: s.minScore - 5 }; assert.equal(w(near)[0], true); assert.equal(w(near, { h1: 5 })[0], false, 'early alone'); assert.equal(w(near, { ageMin: 9e3 })[0], false, 'moving alone');
  assert.equal(w({ ...near, score: s.minScore - 11 })[0], false); assert.equal(w({ verdict: 'BUY', score: 90 }, { blocked: 'x' })[0], false);
});
test('it cuts losers, banks part of a winner, and never lets it turn into a loss', () => {
  assert.equal(play(now(), [0.84]).reason, 'STOP_LOSS'); assert.equal(play(now(), Array(100).fill(1.05)).reason, null); assert.equal(play(now(), Array(289).fill(1.05)).reason, 'TIME_STOP');
  const x = play(now(), [1.36, 1.01]); assert.equal(x.reason, 'BREAKEVEN_STOP'); assert.ok(x.back > 1.1);
});
test('a conviction play gets more room, with the same stop loss', () => {
  const r = exitRules({ conviction: 'x' }, settings()); assert.equal(exitRules({}, settings()).tp1Pct, 35); assert.equal(play(r, [0.84]).reason, 'STOP_LOSS'); assert.equal(play(r, [1.4, 1.3]).back, 1.3, 'nothing sold at +35%'); assert.equal(play(r, [1.6, 1.0]).reason, 'TRAILING_STOP');
});
test('a coin that runs 20x with 30% dips pays far more than under the old trailing stop', () => {
  const path = []; for (let v = 1; v < 20; v *= 1.5) path.push(v, v * 1.5, v * 1.5 * 0.72);
  path.push(20, 9); const a = play(now(), path), b = play(old(), path); assert.ok(a.back > b.back * 3, `${a.back} against ${b.back}`);
});
test('the six parts become one: same money to the cent, one trade per coin, a copy kept', () => {
  const t = Date.now(), add = (l, token, o = {}) => { const p = { opened_at: t - 9e5, entry_price: 1, qty: 40, remaining: 40, cost_usd: 40, first_usd: 40, proceeds_usd: 0, last_price: 1, peak_price: 1, stop_price: 0.85, tp1_done: 0, adds: 0, status: 'open', entry_mcap: 1e5, ...o }, k = Object.keys(p);
    const id = +db.prepare(`INSERT INTO positions (lane, chain, token, symbol, ${k}) VALUES (?, 'solana', ?, ?, ${k.map(() => '?')})`).run(l, token, token, ...Object.values(p)).lastInsertRowid; db.prepare("INSERT INTO fills (position_id, at, side, quote_price) VALUES (?, ?, 'buy', 1)").run(id, t); return id; };
  const a = add('runner', 'SATP', { cost_usd: 124, first_usd: 124, qty: 124, remaining: 93, proceeds_usd: 70, last_price: 3.8, peak_price: 4.2, stop_price: 2.7, tp1_done: 1 }), b = add('main', 'SATP', { cost_usd: 60, first_usd: 30, qty: 50, remaining: 25, proceeds_usd: 40, entry_price: 1.2, last_price: 3.8, peak_price: 4.1, stop_price: 3.3, tp1_done: 1, opened_at: t - 2e6 }), z = add('random', 'ZOGE', { last_price: 1.1 });
  const gone = add('main', 'OLD', { status: 'closed', closed_at: t, remaining: 0, proceeds_usd: 25, pnl_usd: -15 }); add('early', 'OLD', { status: 'closed', closed_at: t, remaining: 0, proceeds_usd: 52, pnl_usd: 12 });
  const ev = +db.prepare("INSERT INTO events (at, bot, kind, text, ref) VALUES (?, 'executor', 'buy', 'x', ?)").run(t, String(b)).lastInsertRowid;
  db.prepare("INSERT INTO orders (at, lane, side, position_id, status) VALUES (?, 'main', 'sell', ?, 'pending')").run(t, b);
  for (const [l, e] of [['main', 632], ['runner', 851]]) db.prepare('INSERT INTO equity (at, lane, equity, cash, open_value) VALUES (?, ?, ?, ?, 0)').run(t, l, e, e);
  kv.set('settings', { trailPct: 20, maxHoldHours: 336, tp1SellPct: 40, startBalance: 1000, lanes: { main: true, random: true } }); kv.set('moved-over', { 'solana:SATP': { id: b, at: t } }); kv.set('one-bot', false);
  const parts = ['main', 'runner', 'revival', 'early', 'momentum', 'random'], before = parts.map(l => lane(l)), sum = k => before.reduce((n, x) => n + x[k], 0);
  desk.oneBot(dir);
  const L = lane('main'); for (const k of ['start', 'cash', 'equity', 'openValue', 'realized']) assert.ok(Math.abs(L[k] - sum(k)) < 1e-6, `${k}: ${L[k]} and ${sum(k)}`);
  assert.equal(L.start, 6000); assert.equal(L.open, 2); assert.equal(laneStats('main').trades, 2);
  const p = db.prepare("SELECT * FROM positions WHERE token = 'SATP'").all(); assert.equal(p.length, 1); assert.equal(p[0].id, a); assert.equal(p[0].cost_usd, 184); assert.equal(p[0].remaining, 118); assert.equal(p[0].stop_price, 2.7); assert.equal(p[0].tp1_done, 1); assert.equal(p[0].opened_at, t - 2e6); assert.equal(p[0].was_lane, 'runner');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM fills WHERE position_id = ?').get(a).n, 2); assert.equal(db.prepare('SELECT ref FROM events WHERE id = ?').get(ev).ref, String(a)); assert.equal(kv.get('moved-over')['solana:SATP'].id, a);
  assert.equal(db.prepare('SELECT was_lane w FROM positions WHERE id = ?').get(z).w, 'random'); assert.equal(db.prepare("SELECT COUNT(*) n FROM orders WHERE status = 'pending'").get().n, 0); assert.ok(gone);
  assert.deepEqual(db.prepare('SELECT lane, equity FROM equity').all().map(r => ({ ...r })), [{ lane: 'main', equity: 632 + 851 + 4000 }]);
  const s = settings(); assert.equal(s.trailPct, 35); assert.equal(s.maxHoldHours, 720); assert.equal(s.tp1SellPct, 40, 'his own setting stays'); assert.equal(s.startBalance, 6000);
  assert.ok(fs.existsSync(path.join(dir, 'desk-before-one-bot.sqlite')));
  assert.match(check('main', { chain: 'solana', token: 'OLD', liq: 9e4, score: 70 }, s)[1], /already bought this coin once/); assert.match(check('main', { chain: 'solana', token: 'ZOGE', liq: 9e4, score: 70 }, s)[1], /already holds/); assert.equal(check('main', { chain: 'solana', token: 'NEW', at: t, liq: 9e4, score: 70 }, s)[0], true);
});
test('luck is measured against safe coins it passed on, one result per coin', async () => {
  const { luck } = await import('../audit.mjs'), t = Date.now(), put = (token, taken, v, f = 'clean') => +db.prepare("INSERT INTO decisions (at, chain, token, taken, out_4h, done, price, peak_4h, trough_4h, last_ratio, features) VALUES (?, 'solana', ?, ?, ?, 1, 1, 1.1, 0.9, 1, ?)").run(t, token, taken, v, JSON.stringify({ safety: f })).lastInsertRowid;
  put('a', 1, 0.1); put('a', 0, 0.9); put('b', 1, -0.3); put('c', 0, -0.2); put('d', 0, -0.4); put('e', 0, 5, 'danger');
  const r = put('f', 1, 3); db.prepare("INSERT INTO positions (lane, was_lane, token, decision_id, status) VALUES ('main', 'random', 'f', ?, 'closed')").run(r);
  const x = luck(); assert.equal(x.bought.n, 2); assert.ok(Math.abs(x.bought.mid + 10) < 1e-9); assert.equal(x.passed.n, 2); assert.ok(Math.abs(x.passed.mid + 30) < 1e-9);
});
