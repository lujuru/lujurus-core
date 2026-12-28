// Regression tests for the paper desk. Run: node --test server/test/*.test.mjs
// They use a throwaway database and fake network answers: nothing leaves the machine.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-test-'));
const desk = await import('../desk.mjs');
desk.openDesk(dir);
const { db, fillBuy, fillSell, settings, saveSettings, lane, laneStats, etDayStart, etDay, get, rpc } = desk;
const { verify } = await import('../analyst.mjs');
const { audit } = await import('../audit.mjs');
const { tradeCard, dailyCard } = await import('../cards.mjs');
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('a buy then an immediate sell loses fees, impact and slippage, never gains', () => {
  const s = settings();
  const b = fillBuy(40, 0.001, 50000, s);
  assert.ok(b.fill > 0.001, 'buys fill above the quote');
  const x = fillSell(b.qty, 0.001, 50000, s);
  assert.ok(x.fill < 0.001, 'sells fill below the quote');
  assert.ok(x.usd < 40 && x.usd > 38, `round trip returns ${x.usd}`);
});
test('price impact is capped on a tiny pool', () => {
  assert.ok(fillBuy(1000, 1, 10).impact <= 0.5);
  assert.ok(fillSell(1000, 1, 10).impact <= 0.5);
});
test('settings are clamped to safe ranges and bad input is refused', () => {
  assert.equal(saveSettings({ stopLossPct: 500 }).settings.stopLossPct, 60);
  assert.equal(saveSettings({ stopLossPct: 1 }).settings.stopLossPct, 3);
  assert.ok(saveSettings({ stopLossPct: 'abc' }).error);
  saveSettings({ stopLossPct: 15 });
});
test('the desk day starts at midnight Eastern, summer and winter', () => {
  assert.equal(new Date(etDayStart(Date.parse('2026-12-18T04:44:00Z'))).toISOString(), '2026-12-17T05:00:00.000Z');
  assert.equal(new Date(etDayStart(Date.parse('2026-07-01T03:00:00Z'))).toISOString(), '2026-06-30T04:00:00.000Z');
  assert.equal(etDay(Date.parse('2026-12-18T04:44:00Z')), '2026-12-17');
});
test('lane accounting: cash, open value and closed P&L add up', () => {
  const start = lane('main').start;
  db.prepare(`INSERT INTO positions (lane, chain, token, symbol, opened_at, entry_price, size_usd, qty, remaining, cost_usd, status, closed_at, proceeds_usd, pnl_usd, exit_reason)
    VALUES ('main','solana','T1','WIN', ?, 1, 40, 40, 0, 40, 'closed', ?, 52, 12, 'TAKE_PROFIT')`).run(Date.now() - 3600e3, Date.now());
  db.prepare(`INSERT INTO positions (lane, chain, token, symbol, opened_at, entry_price, size_usd, qty, remaining, cost_usd, status, last_price)
    VALUES ('main','solana','T2','OPEN', ?, 1, 40, 40, 40, 40, 'open', 1.5)`).run(Date.now());
  const a = lane('main');
  assert.equal(+(a.cash).toFixed(2), +(start - 80 + 52).toFixed(2));
  assert.equal(a.openValue, 60);
  assert.equal(+(a.equity - start).toFixed(2), 32);
  const st = laneStats('main');
  assert.equal(st.trades, 1); assert.equal(st.wins, 1);
});
test('safety: the blockchain overrules a report that says mint authority is off', () => {
  const rc = { status: 'fulfilled', value: { state: 'clean', detail: 'ok', source: 'RugCheck', mint: false, freeze: false } };
  const bad = verify(rc, { status: 'fulfilled', value: { mint: true, freeze: false } });
  assert.equal(bad.state, 'danger');
  const good = verify(rc, { status: 'fulfilled', value: { mint: false, freeze: false } });
  assert.equal(good.state, 'clean'); assert.ok(good.chainVerified);
  assert.equal(verify({ status: 'rejected', reason: new Error('x') }, { status: 'fulfilled', value: { mint: false, freeze: true } }).state, 'danger');
  assert.throws(() => verify({ status: 'rejected', reason: new Error('down') }, { status: 'rejected', reason: new Error('down') }));
});
test('identical requests at the same moment share one network call', async () => {
  const real = globalThis.fetch; let calls = 0;
  globalThis.fetch = async () => { calls++; await new Promise(r => setTimeout(r, 20)); return new Response('{"ok":1}', { status: 200 }); };
  try {
    const [a, b] = await Promise.all([get('https://x.test/a', 'dex'), get('https://x.test/a', 'dex')]);
    assert.deepEqual(a, b); assert.equal(calls, 1);
  } finally { globalThis.fetch = real; }
});
test('a refusal is marked so bots rest instead of reporting an error', async () => {
  const real = globalThis.fetch;
  globalThis.fetch = async () => new Response('no', { status: 429 });
  try { await assert.rejects(get('https://x.test/r', 'news'), e => e.refused === true); } finally { globalThis.fetch = real; }
});
test('chain checks fall back to the second public RPC', async () => {
  const real = globalThis.fetch; let n = 0;
  globalThis.fetch = async () => (++n === 1 ? new Response('busy', { status: 503 }) : new Response('{"jsonrpc":"2.0","id":1,"result":{"ok":true}}', { status: 200 }));
  try { assert.deepEqual(await rpc('getHealth', []), { ok: true }); assert.equal(n, 2); } finally { globalThis.fetch = real; }
});
test('audit finds missed coins and late entries', () => {
  const now = Date.now();
  db.prepare("INSERT INTO decisions (at, chain, token, symbol, verdict, score, price, taken, peak_4h) VALUES (?, 'solana', 'M1', 'MISSED', 'WATCH', 55, 1, 0, 2.1)").run(now);
  const d = db.prepare("INSERT INTO decisions (at, chain, token, symbol, verdict, score, price, taken) VALUES (?, 'solana', 'L1', 'LATE', 'BUY', 70, 1, 1)").run(now).lastInsertRowid;
  db.prepare("INSERT INTO positions (lane, chain, token, symbol, opened_at, entry_price, cost_usd, status, decision_id) VALUES ('early','solana','L1','LATE', ?, 1.08, 40, 'open', ?)").run(now, d);
  const a = audit(7);
  assert.equal(a.missed[0].symbol, 'MISSED'); assert.equal(Math.round(a.missed[0].gainPct), 110);
  assert.equal(a.late[0].symbol, 'LATE'); assert.equal(a.late[0].gapPct, 8);
});
test('cards render as PNG pictures', () => {
  const p = { symbol: 'TEST', lane: 'main', chain: 'solana', token: 'So11111111111111111111111111111111111111112', entry_mcap: 50000, entry_liq: 20000, entry_price: 1, cost_usd: 40, proceeds_usd: 50, opened_at: Date.now() - 6e5, last_mcap: 62000 };
  const sig = [0x89, 0x50, 0x4e, 0x47];
  for (const png of [tradeCard('buy', p, { usd: 40, s: settings() }), tradeCard('sell', p, { pnl: 10, reasonText: 'take profit', s: settings() }),
    dailyCard({ at: Date.now(), lanes: [{ id: 'main', name: 'Main', equity: 1010, start: 1000, today: 10, trades: 1, winRate: 1 }], series: [] })])
    assert.deepEqual([...png.subarray(0, 4)], sig);
});
test('a bot that goes quiet gets one red Discord notice, then a green one when it is back', async () => {
  const { bot } = await import('../bots.mjs');
  process.env.DISCORD_TOKEN = 'test-token';
  const { startAlerts, healthWatch } = await import('../alerts.mjs');
  startAlerts();
  const real = globalThis.fetch, sent = [];
  globalThis.fetch = async (u, init) => { const fd = init.body; sent.push(JSON.parse(fd.get('payload_json')).embeds[0].title); return new Response('{}', { status: 200 }); };
  try {
    const x = bot('quiet-test', { name: 'Quiet test' });
    await healthWatch(); await healthWatch();               // never beat: exactly one notice
    await new Promise(r => setTimeout(r, 300));
    x.beat('working'); await healthWatch();
    await new Promise(r => setTimeout(r, 2600));
    assert.deepEqual(sent.filter(t => /Quiet test/.test(t)), ['🔴 Quiet test stopped', '🟢 Quiet test is running again']);
  } finally { globalThis.fetch = real; delete process.env.DISCORD_TOKEN; }
});
test('the wins channel gets closed trades with a profit, and nothing else', async () => {
  const { winJob } = await import('../alerts.mjs');
  const add = pnl => { const at = Date.now(); const id = +db.prepare("INSERT INTO positions (lane, chain, token, symbol, opened_at, entry_price, size_usd, qty, remaining, cost_usd, status, closed_at, proceeds_usd, pnl_usd) VALUES ('main','solana','W1','WIN',?,1,40,40,0,40,'closed',?,?,?)").run(at - 6e4, at, 40 + (pnl || 0), pnl).lastInsertRowid;
    db.prepare("INSERT INTO fills (position_id, at, side, fill_price, qty, usd, reason) VALUES (?,?,'sell',1,40,40,'TP')").run(id, at); return id; };
  const win = add(12);
  assert.equal(winJob(win, Date.now()), null, 'nothing before the channel exists');
  desk.kv.set('channel-jobs', { x: { done: 1, channels: { wins: '555' } } });
  const card = await winJob(win, Date.now())();
  assert.equal(card.to, '555'); assert.equal(card.msg.embed.color, 0x027756); assert.ok(card.png.length > 1000);
  for (const pnl of [-5, 0, 0.001, null]) assert.equal(winJob(add(pnl), Date.now()), null);
});
test('a buy pings John once per coin, only when every check is green', async () => {
  const { buyPing } = await import('../alerts.mjs');
  const now = Date.now(), names = ['Scanner', 'Basics', 'Chart', 'Safety', 'Story', 'Memory', 'Decision'];
  const why = steps => +db.prepare('INSERT INTO decisions (at, steps) VALUES (?, ?)').run(now, JSON.stringify(steps)).lastInsertRowid;
  const green = why(names.map(name => ({ name, state: 'ok' })));
  const add = (lane, token, sym = 'PSY', d = green) => +db.prepare("INSERT INTO positions (lane, chain, token, symbol, opened_at, entry_price, cost_usd, status, setup, score, decision_id) VALUES (?,'solana',?,?,?,1,40,'open','breakout',78,?)").run(lane, token, sym, now, d).lastInsertRowid;
  for (const [i, bad] of names.entries()) assert.equal(buyPing(add('main', 'Y' + i, 'YEL', why(names.map(name => ({ name, state: name === bad ? 'warn' : 'ok' })))), now, '77'), null, bad + ' is yellow');
  assert.equal(buyPing(add('main', 'Y8', 'CUT', why([{ name: 'Decision', state: 'ok' }])), now, '77'), null, 'missing checks are not green');
  assert.equal(buyPing(add('main', 'Y9', 'NONE', null), now, '77'), null);
  assert.ok(buyPing(add('early', 'Y0'), now, '77'), 'an earlier yellow buy does not hide a green one');
  const a = add('main', 'P1');
  assert.deepEqual(buyPing(a, now, '77'), { ping: '77', content: '<@77> Just bought PSY. I think it can go up. All 7 checks are green: breakout setup, score 78 of 100. Paper trade.' });
  assert.equal(buyPing(add('early', 'P1'), now, '77'), null, 'second lane, same coin');
  assert.equal(buyPing(add('random', 'P2'), now, '77'), null);
  assert.ok(buyPing(add('main', 'P2'), now, '77'), 'a Random buy does not hide a real one');
  assert.equal(buyPing(a, now - 180e3, '77'), null);
  assert.equal(buyPing(a, now, null), null);
  assert.ok(!buyPing(add('main', 'P3', '@everyone <@1>'), now, '77').content.slice(5).includes('@'));
});
