import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hold-')); process.env.DATA_DIR = dir;
const desk = await import('../desk.mjs'); desk.openDesk(process.env.DATA_DIR); const { db, kv, settings, DEFAULTS } = desk;
const { health, smooth, mood, tradeLessons, fromTrades } = await import('../hold.mjs'), { decide, judge } = await import('../manager.mjs');
test.after(() => { fs.rmSync(dir, { recursive: true, force: true }); setTimeout(() => process.exit(), 200).unref(); });
const H = 3600e3, DAY = 24 * H, pair = (liq, buys, sells, h6, h24) => ({ liquidity: { usd: liq }, volume: { h6, h24 }, txns: { h6: { buys, sells } } });
const alive = pair(100e3, 300, 200, 40e3, 120e3), dying = pair(40e3, 10, 30, 200, 9e3), p0 = { entry_price: 1, entry_liq: 95e3, peak_price: 1, stop_price: 0.85, tp1_done: 0, opened_at: 0 };
const at = (m, price, age, more) => decide({ ...p0, mood: m, ...more }, price, 100e3, settings(), age);

test('the verdict comes from what is behind the coin, never from its price', () => {
  const f = { safety: 'clean', socials: 2 }; assert.equal(health(alive, p0, f).points, 5); assert.ok(health(dying, p0, {}).points <= 1);
  assert.deepEqual(health({ ...alive, priceUsd: '9' }, p0, f), health({ ...alive, priceUsd: '0.1' }, p0, f));
  assert.equal(health({ liquidity: { usd: 5 } }, p0, f), null, 'missing data is not a verdict');
  assert.equal(mood(smooth(5, 0), 'strong'), 'strong', 'one bad reading changes nothing'); assert.equal(mood(3.2, 'normal'), 'normal'); assert.equal(mood(3.2, 'strong'), 'strong'); assert.equal(mood(1, 'normal'), 'weak');
});
test('a strong coin that stands still is held for days, an ordinary one is let go after two', () => {
  assert.equal(at('strong', 1.02, 9 * DAY).reason, null); assert.equal(at('normal', 1.02, 1.5 * DAY).reason, null); assert.equal(at('normal', 1.02, 2.1 * DAY).reason, 'TIME_STOP');
  assert.equal(at('strong', 1.5, 15 * DAY, { tp1_done: 1, stop_price: 1.02, peak_price: 1.5 }).reason, null, 'strong and in profit has no end date');
  assert.equal(at('strong', 0.98, 31 * DAY).reason, 'MAX_HOLD');
});
test('real losses are still cut', () => {
  assert.equal(at('strong', 0.8, DAY).reason, 'STOP_LOSS', 'strong coins get no extra room to fall'); assert.equal(at('normal', 0.84, DAY).reason, 'STOP_LOSS');
  assert.equal(at('normal', 0.8, DAY, { stop_price: 0.7 }).reason, 'STOP_LOSS', 'an old 30% stop is raised back to normal');
  assert.equal(at('weak', 0.95, 2 * H).reason, 'TURNED_WEAK'); assert.equal(at('weak', 0.95, 0.5 * H).reason, null); assert.equal(at('weak', 1.05, 2 * H).reason, null);
  assert.equal(at('strong', 1.01, DAY, { tp1_done: 1, stop_price: 1.02, peak_price: 1.4 }).reason, 'BREAKEVEN_STOP');
});
const decision = f => +db.prepare("INSERT INTO decisions (at, chain, token, features, verdict) VALUES (1,'solana','x',?,'BUY')").run(JSON.stringify(f)).lastInsertRowid;
const trade = (token, net, f, lane = 'main', why = 'STOP_LOSS') => db.prepare("INSERT INTO positions (lane, chain, token, symbol, opened_at, entry_price, cost_usd, status, closed_at, pnl_usd, exit_reason, decision_id) VALUES (?,'solana',?,?,1,1,40,'closed',?,?,?,?)").run(lane, token, token, Date.now(), net * 40, why, decision(f));
test('it learns from what it really bought, one lesson per coin, and stays careful', () => {
  for (let i = 0; i < 9; i++) trade('good' + i, 0.6, { setup: 'dip', socials: 2 });
  assert.equal(fromTrades({ setup: 'dip', socials: 2 }, tradeLessons()), 0, 'nothing before 20 coins');
  for (let i = 0; i < 12; i++) for (const lane of ['main', 'runner', 'random']) trade('bad' + i, -0.15, { setup: 'pump', socials: 0 }, lane);
  for (const why of ['CLOSED_BY_YOU', 'DATA_LOST']) trade('skip' + why, -1, { setup: 'dip' }, 'main', why);
  const t = tradeLessons(); assert.equal(t.n, 21); assert.equal(t.won, 9);
  const good = fromTrades({ setup: 'dip', socials: 2 }, t), bad = fromTrades({ setup: 'pump', socials: 0 }, t);
  assert.ok(good > 0 && good <= 8 && bad < 0 && bad >= -8, `${good} ${bad}`); assert.ok(t.lessons.some(l => /12 coins made money, −15% on average/.test(l.text)), JSON.stringify(t.lessons));
});
test('the verdict is saved with the position', () => {
  const id = +db.prepare("INSERT INTO positions (lane, chain, token, symbol, opened_at, entry_price, entry_liq, cost_usd, status, decision_id) VALUES ('main','solana','J','J',1,1,95000,40,'open',?)").run(decision({ safety: 'clean', socials: 2 })).lastInsertRowid, get = () => db.prepare('SELECT * FROM positions WHERE id = ?').get(id);
  kv.set('trade-lessons', null); judge(get(), alive); assert.equal(get().mood, 'normal', 'no evidence, so not strong');
  kv.set('long-view', { chains: { solana: { works: true, scale: 1, weights: { socials: { '2 or more': 1 } } } } }); db.prepare('UPDATE decisions SET features = ? WHERE id = ?').run(JSON.stringify({ chain: 'solana', safety: 'clean', socials: 2 }), get().decision_id);
  judge(get(), alive); assert.equal(get().mood, 'strong'); assert.match(get().health_why, /pool kept its money/);
  for (let i = 0; i < 12; i++) judge(get(), dying); assert.notEqual(get().mood, 'strong');
});
test('new limits are the default', () => { assert.equal(DEFAULTS.maxHoldHours, 720); assert.equal(DEFAULTS.trailPct, 35); assert.equal(DEFAULTS.timeStopMin, 2880); });
test('a part-sale that is still waiting never holds up a full exit', async () => {
  const { closeByYou } = await import('../manager.mjs');
  const id = +db.prepare("INSERT INTO positions (lane, chain, token, symbol, opened_at, entry_price, cost_usd, qty, remaining, status) VALUES ('main','solana','part','PART',1,1,40,40,40,'open')").run().lastInsertRowid;
  db.prepare("INSERT INTO orders (at, lane, side, chain, token, position_id, fraction, reason, status) VALUES (?,'main','sell','solana','part',?,0.5,'TAKE_PROFIT','pending')").run(Date.now(), id);
  closeByYou(id); closeByYou(id);
  assert.deepEqual(db.prepare('SELECT fraction, reason FROM orders WHERE position_id = ?').all(id).map(o => ({ ...o })), [{ fraction: 1, reason: 'CLOSED_BY_YOU' }], 'one order, now for everything');
});
test('one reader for every news feed', async () => {
  const { newsItems } = await import('../feeds.mjs');
  assert.deepEqual(newsItems('<rss><item><title><![CDATA[Cat &amp; Dog]]></title><link>https://a.b/?x=1&amp;y=2</link><pubDate>Mon, 28 Dec 2026 10:00:00 GMT</pubDate></item><item><title>No date</title></item></rss>'),
    [{ title: 'Cat & Dog', url: 'https://a.b/?x=1&y=2', at: Date.parse('2026-12-28T10:00:00Z') }, { title: 'No date', url: '', at: null }]); assert.deepEqual(newsItems(null), []);
});
test('signs of life tell an early coin from filler, at any age', async () => {
  const { signsOfLife } = await import('../life.mjs'), { stopped } = await import('../debrief.mjs');
  const d = { image: 'x', socials: 2, liq: 50e3, vol: { h1: 20e3 }, tx: { h1: { buys: 120, sells: 70 } } }, f = { ageMin: 40, holders: 800, lpLocked: 100, devPct: 1, insiders: 0, networkWallets: 0, top10: 18 };
  assert.ok(signsOfLife(d, f).ok, 'a strong coin under an hour old');
  for (const x of [{ holders: 60 }, { lpLocked: null }, { devPct: 9 }, { networkWallets: 20 }]) assert.ok(!signsOfLife(d, { ...f, ...x }).ok, JSON.stringify(x));
  const blank = { ...d, image: null, socials: 0 }; assert.ok(!signsOfLife(blank, f).ok); assert.ok(signsOfLife(blank, { ...f, ageMin: 9e4 }).ok, 'no picture alone does not rule a coin out');
  assert.ok(!signsOfLife(blank, { ...f, ageMin: 9e4, holders: 100 }).ok, 'blank and few holders is filler'); assert.ok(!signsOfLife({}, {}).ok);
  kv.set('diary-stops', [{ id: 'new', text: 'x', n: 48, lost: 43 }]); assert.ok(stopped({ ageMin: 40 })); assert.equal(stopped({ ageMin: 40, early: true }), null); kv.set('diary-stops', []);
});
test('an old coin is noticed when it jumps, and when it builds for hours', () => {
  const w = (h1, h6, h24, p1, p6) => desk.wakingUp({ liq: 60e3, vol: { h1, h6, h24 }, tx: { h1: { buys: 90, sells: 50 } }, pc: { h1: p1, h6: p6, m5: 1 } });
  assert.ok(w(20e3, 24e3, 60e3, 15, 16)); assert.ok(w(12e3, 60e3, 90e3, 4, 40), 'building'); assert.ok(!w(5e3, 30e3, 120e3, 4, 5), 'an ordinary day'); assert.ok(!w(20e3, 24e3, 60e3, -10, -12), 'falling');
});
