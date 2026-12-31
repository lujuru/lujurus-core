import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'conv-test-'));
const desk = await import('../desk.mjs'); desk.openDesk(dir);
const { db, kv, settings, version, lane, saveSettings } = desk;
const { conviction, addMore, addStop } = await import('../conviction.mjs');
const { check } = await import('../risk.mjs'); const { settle } = await import('../executor.mjs'); const { decide } = await import('../manager.mjs');
const { tradeCard } = await import('../cards.mjs'); const { buyPing } = await import('../alerts.mjs'); const { buyEntry } = await import('../debrief.mjs');
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
kv.set('running', true);
const good = { chain: 'solana', safety: 'clean', lpLocked: 100, holders: 900, top10: 15, ageMin: 300, buyShare: 0.6, run: 20, socials: 3, devPct: 1, insiders: 0, news: 2 };
const live = { txns: { h1: { buys: 60, sells: 40 } }, priceChange: { h1: 12 } };
let n = 0;
function decision(f = good, liq = 80e3) {
  const token = 'T' + ++n, r = db.prepare("INSERT INTO decisions (at, chain, token, pair, symbol, name, price, liq, mcap, verdict, setup, score, features, version) VALUES (?, 'solana', ?, 'P', ?, ?, 1, ?, 1e5, 'BUY', 'breakout', 75, ?, ?)").run(Date.now(), token, 'C' + n, 'C' + n, liq, JSON.stringify(f), version(settings()));
  return db.prepare('SELECT * FROM decisions WHERE id = ?').get(Number(r.lastInsertRowid));
}
function order(laneId, d, usd, big = null) {
  const r = db.prepare("INSERT INTO orders (at, lane, side, decision_id, chain, token, pair, symbol, name, usd, reason, big, conviction) VALUES (?, ?, 'buy', ?, 'solana', ?, 'P', ?, ?, ?, 'test', ?, ?)").run(Date.now(), laneId, d.id, d.token, d.symbol, d.name, usd, big, big ? 'locked liquidity, more buyers than sellers' : null);
  return db.prepare('SELECT * FROM orders WHERE id = ?').get(Number(r.lastInsertRowid));
}
const pos0 = (d, usd) => { const id = 9000 + ++n; db.prepare("INSERT INTO fills (position_id, at, side, quote_price) VALUES (?, ?, 'buy', 1)").run(id, Date.now() - 6e5); return { id, lane: 'main', chain: 'solana', token: d.token, decision_id: d.id, cost_usd: usd, first_usd: usd, entry_liq: 80e3 }; };
const pos = d => db.prepare('SELECT * FROM positions WHERE token = ? ORDER BY id DESC').get(d.token);
test('a conviction coin gets around $250, more when it is stronger, and any missing fact means a normal buy', () => {
  kv.set('start-main', 6000); const s = settings(), d = decision(), c = conviction(d, good, s);
  assert.equal(c.ok, true, c.missing.join()); assert.ok(c.usd >= 200 && c.usd < 250, String(c.usd)); assert.ok(conviction({ ...d, liq: 250e3 }, good, s).usd >= 300);
  assert.equal(addMore({ ...pos0(d, 250), conviction: 'x' }, 1.2, 80e3, live, s)[0], 75); assert.equal(addMore(pos0(d, 80), 1.2, 80e3, live, s)[0], 30, 'a normal buy adds the usual');
  for (const bad of [{ lpLocked: null }, { holders: 40 }, { safety: 'unknown' }, { ageMin: 20 }, { buyShare: 0.4 }, { run: 90 }, { socials: 0 }, { devPct: null }, { devPct: 9 }, { networkWallets: 12 }, { news: 0 }, { copies: 2, leader: false }, { blocked: 'x' }, { top10: null }]) assert.equal(conviction(d, { ...good, ...bad }, s).usd, 0, JSON.stringify(bad));
  assert.equal(conviction({ ...d, liq: 20e3 }, good, s).usd, 0); assert.equal(conviction(d, good, { ...s, convictionUsd: 0 }).ok, false);
  assert.equal(check('main', { ...d, big: 100 }, s)[2], 100); assert.equal(check('main', d, s)[2], 80);
  assert.equal(check('main', { ...d, big: 100, liq: 9000 }, s)[2], 90, 'never more than 1% of the pool');
});
test('it buys, adds three times on the way up, never risks more than the first buy, and the money adds up', () => {
  kv.set('start-main', 6000); const s = settings(), d = decision(), start = lane('main', s).cash;
  assert.equal(settle(order('main', d, 100, 100), 1, 80e3), true);
  let p = pos(d); assert.equal(p.cost_usd, 100); assert.equal(p.first_usd, 100); assert.ok(p.conviction);
  kv.set('ping-user', '9'); assert.match(buyPing(p.id, Date.now()).content, /I bought C\d+\. Conviction buy: \$100\.00\.$/); assert.match(JSON.stringify(buyEntry([p]).lines), /not proven yet/);
  const later = () => { db.prepare('UPDATE fills SET at = at - 600000 WHERE position_id = ?').run(p.id); p = pos(d); };
  assert.equal(addMore(p, 1.2, 80e3, live, s)[0], 0, 'too soon'); later();
  assert.equal(addMore(p, 1.1, 80e3, live, s)[0], 0, 'not up enough');
  assert.equal(addMore(p, 1.2, 60e3, live, s)[0], 0, 'pool shrank'); assert.equal(addMore({ ...p, mood: 'weak' }, 1.2, 80e3, live, s)[0], 0);
  assert.equal(addMore(p, 1.2, 80e3, { ...live, txns: { h1: { buys: 40, sells: 60 } } }, s)[0], 0, 'sellers ahead');
  let price = 1;
  for (let k = 1; k <= 3; k++) {
    price *= 1.16; const [usd, why] = addMore(p, price, 80e3, live, s); assert.equal(usd, 30, why);
    const o = db.prepare("INSERT INTO orders (at, lane, side, decision_id, position_id, chain, token, pair, symbol, name, usd, reason) VALUES (?, 'main', 'buy', ?, ?, 'solana', ?, 'P', ?, ?, ?, ?)").run(Date.now(), d.id, p.id, d.token, d.symbol, d.name, usd, why);
    const was = p.stop_price; assert.equal(settle(db.prepare('SELECT * FROM orders WHERE id = ?').get(Number(o.lastInsertRowid)), price, 80e3), true);
    p = pos(d); assert.equal(p.cost_usd, 100 + 30 * k); assert.equal(p.adds, k); assert.ok(p.stop_price > was && p.stop_price < price); assert.ok(p.entry_price < price);
    assert.ok(p.cost_usd - p.remaining * p.stop_price <= 100 * 0.15 + 0.02 * p.cost_usd, 'a stop now would lose more than the first buy risked'); 
    assert.equal(decide(p, price, 80e3, desk.exitRules(p, s), Date.now()).reason, null); assert.ok(tradeCard('add', p, { usd: 30, quote: price, fill: price }).length > 1000);
    later();
  }
  assert.equal(addMore(p, price * 1.2, 80e3, live, s)[0], 0, 'three adds is the most');
  const bought = db.prepare("SELECT SUM(usd) usd, SUM(qty) qty FROM fills WHERE position_id = ? AND side = 'buy'").get(p.id); assert.equal(bought.usd, 190); assert.ok(Math.abs(bought.qty - p.remaining) < 1e-9);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM positions WHERE token = ?").get(d.token).n, 1);
  db.prepare("INSERT INTO orders (at, lane, side, position_id, chain, token, pair, symbol, name, fraction, reason) VALUES (?, 'main', 'sell', ?, 'solana', ?, 'P', 'C', 'C', 1, 'TRAILING_STOP')").run(Date.now(), p.id, d.token);
  assert.equal(settle(db.prepare("SELECT * FROM orders WHERE side = 'sell' ORDER BY id DESC").get(), 2, 80e3), true);
  p = pos(d); const back = db.prepare("SELECT SUM(usd) n FROM fills WHERE position_id = ? AND side = 'sell'").get(p.id).n;
  assert.ok(Math.abs(p.pnl_usd - (back - 190)) < 1e-6); assert.ok(p.pnl_usd > 0); assert.ok(Math.abs(lane('main', s).cash - (start + p.pnl_usd)) < 1e-6);
});
test('an add is refused when the coin fell back, closed, or took profit; and a newer warning stops it', () => {
  const s = settings(), d = decision(); settle(order('main', d, 40), 1, 80e3); const p = pos(d); db.prepare('UPDATE fills SET at = at - 600000 WHERE position_id = ?').run(p.id);
  const add = price => settle(db.prepare('SELECT * FROM orders WHERE id = ?').get(Number(db.prepare("INSERT INTO orders (at, lane, side, decision_id, position_id, chain, token, usd, reason) VALUES (?, 'main', 'buy', ?, ?, 'solana', ?, 30, 'x')").run(Date.now(), d.id, p.id, d.token).lastInsertRowid)), price, 80e3);
  assert.equal(add(1.0), false); assert.equal(pos(d).cost_usd, 40);
  assert.equal(addMore(p, 1.2, 80e3, live, s)[0], 30, 'a normal coin that pumps gets more too');
  db.prepare("INSERT INTO decisions (at, chain, token, features) VALUES (?, 'solana', ?, ?)").run(Date.now(), d.token, JSON.stringify({ ...good, safety: 'danger' })); assert.equal(addMore(p, 1.2, 80e3, live, s)[0], 0);
  db.prepare('UPDATE positions SET tp1_done = 1 WHERE id = ?').run(p.id); assert.equal(add(1.3), false); assert.equal(pos(d).cost_usd, 40);
  const v = version(settings()); saveSettings({ addUsd: 0 }); assert.equal(version(settings()), v, 'these settings do not reset what it learned'); assert.equal(addMore(pos(d), 2, 80e3, live, settings())[1], 'off');
});
test('the entry market cap belongs to the price it really paid', () => {
  const d = decision(); db.prepare('UPDATE decisions SET price = 1, mcap = 400000 WHERE id = ?').run(d.id);
  assert.equal(settle(order('main', d, 40), 1.2, 80e3), true); const p = db.prepare("SELECT * FROM positions WHERE decision_id = ? AND lane = 'main'").get(d.id);
  assert.ok(Math.abs(p.entry_mcap / 400000 - p.entry_price) < 1e-9 && p.entry_mcap > 480000, String(p.entry_mcap));
  db.prepare('UPDATE positions SET entry_mcap = 400000 WHERE id = ?').run(p.id); assert.ok(desk.fixEntryCaps() >= 1);
  assert.ok(Math.abs(desk.db.prepare('SELECT entry_mcap m FROM positions WHERE id = ?').get(p.id).m - p.entry_mcap) < 1e-6, 'older trades are put right');
});
test('it buys a coin once, ever', () => {
  const s = settings(), d = decision(), later = { ...d, id: d.id + 9000 };
  db.prepare("INSERT INTO positions (lane, chain, token, symbol, opened_at, closed_at, status, decision_id, cost_usd, pnl_usd) VALUES ('main','solana',?,'X',1,2,'closed',?,30,0)").run(d.token, d.id);
  assert.match(check('main', later, s)[1], /already bought this coin once/, 'long after it was sold');
});
