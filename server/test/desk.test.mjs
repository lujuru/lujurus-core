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
test('cards render as pictures', () => {
  const p = { symbol: 'TEST', lane: 'main', chain: 'solana', token: 'So11111111111111111111111111111111111111112', entry_mcap: 50000, entry_liq: 20000, entry_price: 1, cost_usd: 40, proceeds_usd: 50, opened_at: Date.now() - 6e5, last_mcap: 62000 };
  const sig = [0xff, 0xd8, 0xff];
  for (const png of [tradeCard('buy', p, { usd: 40, s: settings() }), tradeCard('sell', p, { pnl: 10, reasonText: 'take profit', s: settings() }),
    dailyCard({ at: Date.now(), lanes: [{ id: 'main', name: 'Main', equity: 1010, start: 1000, today: 10, trades: 1, winRate: 1 }], series: [] })])
    assert.deepEqual([...png.subarray(0, 3)], sig);
});
test('a bot that goes quiet gets one red Discord notice, then a green one when it is back', async () => {
  const { bot } = await import('../bots.mjs');
  process.env.DISCORD_TOKEN = 'test-token';
  const { startAlerts, healthWatch } = await import('../alerts.mjs');
  startAlerts();
  const real = globalThis.fetch, sent = [];
  globalThis.fetch = async (u, init) => { const fd = init.body; sent.push(JSON.parse(fd.get('payload_json')).attachments[0]?.description); return new Response('{}', { status: 200 }); };
  try {
    const x = bot('quiet-test', { name: 'Quiet test' });
    await healthWatch(); await healthWatch();               // never beat: exactly one notice
    await new Promise(r => setTimeout(r, 300));
    x.beat('working'); await healthWatch();
    await new Promise(r => setTimeout(r, 2600));
    assert.deepEqual(sent.filter(t => /Quiet test/.test(t)).map(t => t.split('.')[0]), ['Quiet test stopped', 'Quiet test is running again']);
  } finally { globalThis.fetch = real; delete process.env.DISCORD_TOKEN; }
});
test('the conviction channel follows a conviction coin, winning or losing, and nothing else', async () => {
  const { followJob, moveRound } = await import('../alerts.mjs'), now = Date.now();
  const add = (lane, token, why, pnl) => { const id = +db.prepare("INSERT INTO positions (lane, chain, token, symbol, opened_at, entry_price, size_usd, qty, remaining, cost_usd, status, closed_at, proceeds_usd, pnl_usd, conviction) VALUES (?,'solana',?,'WIN',?,1,40,40,0,40,'closed',?,?,?,?)").run(lane, token, now - 6e4, now, 40 + pnl, pnl, why).lastInsertRowid;
    db.prepare("INSERT INTO fills (position_id, at, side, fill_price, qty, usd, reason) VALUES (?,?,'sell',1,40,40,'TP')").run(id, now); return id; };
  const loser = add('main', 'W1', 'x', -12);
  assert.equal(followJob('sell', loser, now), null, 'nothing before the channel exists');
  desk.kv.set('channel-jobs', { x: { done: 1, channels: { conviction: '555', green: '777' } } });
  const card = await followJob('sell', loser, now)(); assert.equal(card.to, '555'); assert.equal(card.msg.content, 'I sold WIN for −$12.00.'); assert.ok(!card.msg.ping); assert.ok(card.png.length > 1000);
  for (const id of [add('main', 'W2', null, 50), add('random', 'W3', null, 50), add('random', 'W4', 'x', 50), add('runner', 'W1', 'x', 9)]) assert.equal(followJob('sell', id, now), null, 'a normal or random win, or a second lane');
  // A random buy that proves itself is moved over once, and its sale follows.
  db.exec("UPDATE positions SET status = 'closed' WHERE status = 'open'"); desk.kv.set('moved-over', {});
  const good = { safety: 'clean', lpLocked: 100, holders: 900, top10: 15, devPct: 0 }, judge = f => db.prepare("INSERT INTO decisions (at, chain, token, features) VALUES (?,'solana','M1',?)").run(now, JSON.stringify(f));
  const m = +db.prepare("INSERT INTO positions (lane, chain, token, symbol, opened_at, entry_price, last_price, qty, remaining, cost_usd, proceeds_usd, status, mood, entry_liq, last_liq) VALUES ('random','solana','M1','MOV',?,1,1.6,40,40,40,0,'open','normal',50000,60000)").run(now).lastInsertRowid;
  assert.equal(moveRound(), 0, 'nothing known about it'); judge({ ...good, devPct: 20 }); assert.equal(moveRound(), 0, 'a developer with too much'); judge(good);
  const set = (k, v) => db.prepare(`UPDATE positions SET ${k} = ? WHERE id = ?`).run(v, m);
  set('last_price', 1.1); assert.equal(moveRound(), 0, 'not up enough'); set('last_price', 1.6); set('mood', 'weak'); assert.equal(moveRound(), 0); set('mood', 'strong'); set('last_liq', 30000); assert.equal(moveRound(), 0, 'the pool shrank'); set('last_liq', 60000);
  const real = globalThis.fetch, sent = []; process.env.DISCORD_TOKEN = 't'; globalThis.fetch = async (u, init) => { if (init?.body?.get) sent.push([String(u), JSON.parse(init.body.get('payload_json')).content]); return new Response('{}', { status: 200 }); };
  try { assert.equal(followJob('sell', m, now), null); assert.equal(moveRound(), 1); assert.equal(moveRound(), 0, 'once'); for (let k = 0; k < 60 && !sent.some(x => /MOV/.test(x[1])); k++) await new Promise(r => setTimeout(r, 100)); } finally { globalThis.fetch = real; delete process.env.DISCORD_TOKEN; }
  const said = sent.find(x => /MOV/.test(x[1])); if (said) { assert.match(said[0], /555/); assert.match(said[1], /MOV was bought randomly\. Now I think it's a conviction play: up 60%/); }
  db.prepare("INSERT INTO fills (position_id, at, side, fill_price, qty, usd, reason) VALUES (?,?,'sell',1.6,20,32,'TP1')").run(m, now); assert.equal((await followJob('partial', m, now)()).msg.content, 'I took profit on part of MOV.');
  assert.ok(said, 'the message was sent'); db.exec("UPDATE positions SET status = 'closed' WHERE status = 'open'");
});
test('one post per coin in a channel: later news changes that post, and the positions update replaces the last one', async () => {
  const al = await import('../alerts.mjs'), now = Date.now(), real = globalThis.fetch, calls = []; let n = 100, gone = false;
  desk.kv.set('coin-posts', {}); desk.kv.set('channel-jobs', { a: { channels: { wins: '555' } }, b: { channels: { conviction: '555' } } });
  assert.equal(al.positionsRound(now), 0, 'never in conviction'); desk.kv.set('channel-jobs', { a: { channels: { wins: '555' } }, b: { channels: { conviction: '555' } }, c: { channels: { wins: '888' } } });
  desk.kv.set('past-wins-sent', false); desk.kv.set('positions-sent', 0);
  const id = +db.prepare("INSERT INTO positions (lane, chain, token, symbol, opened_at, entry_price, size_usd, qty, remaining, cost_usd, status, closed_at, proceeds_usd, pnl_usd) VALUES ('random','solana','ONE1','ONE',?,1,40,40,0,40,'closed',?,52,12)").run(now - 6e4, now).lastInsertRowid;
  db.prepare("INSERT INTO fills (position_id, at, side, fill_price, qty, usd, reason) VALUES (?,?,'sell',1.3,40,52,'TP')").run(id, now);
  const sell = () => db.prepare("INSERT INTO events (at, bot, kind, text, ref) VALUES (?, 'executor', 'sell', 'x', ?)").run(Date.now(), String(id)).lastInsertRowid;
  globalThis.fetch = async (u, o = {}) => { const m = o.method || 'GET', p = String(u).split('/v10')[1]; if (!p) return new Response('{}'); if (m === 'GET') return Response.json(p.includes('/888/') ? [{ id: '7', components: [{ components: [{ custom_id: 'copy:OLD1' }] }] }] : []);
    calls.push([m, p, o.body?.get ? JSON.parse(o.body.get('payload_json')).content : '']); if (m === 'PATCH' && gone) { gone = false; return Response.json({}, { status: 404 }); } return Response.json({ id: String(++n) }); };
  process.env.DISCORD_TOKEN = 't'; const wait = async f => { for (let k = 0; k < 150 && !f(); k++) await new Promise(r => setTimeout(r, 100)); assert.ok(f(), JSON.stringify(calls)); };
  try {
    const wins = () => calls.filter(c => c[1].includes('/888/') && /ONE/.test(c[2])), again = async k => { const e = Number(sell()); desk.kv.set('alert-last', e); desk.kv.set('alert-pending', [{ key: e + 'win', id: e, at: Date.now() }]); al.resume(); await wait(() => wins().length === k); };
    await again(1); await again(2); gone = true; await again(4);
    assert.deepEqual(wins().map(c => c[0]), ['POST', 'PATCH', 'PATCH', 'POST'], 'changed in place; a deleted one is posted again'); assert.ok(desk.kv.get('coin-posts')['888'].OLD1, 'older posts are found');
    // As on the server: cards are orders for the drawing thread here, not pictures.
    const { drawInBackground } = await import('../drawing.mjs'); drawInBackground();
    try { al.positionsRound(now); assert.equal(al.positionsRound(now + 6e4), 0, 'every half hour'); al.positionsRound(now + 31 * 6e4); await wait(() => calls.some(c => c[0] === 'DELETE')); } finally { drawInBackground(false); }
    assert.equal(calls.filter(c => c[1] === '/channels/888/messages' && !c[2]).length, 3, 'the past wins once, and two updates'); assert.equal(calls.filter(c => c[0] === 'DELETE').length, 1);
  } finally { globalThis.fetch = real; delete process.env.DISCORD_TOKEN; }
});
test('only a conviction buy pings, once per coin, in one plain sentence', async () => {
  const { buyPing, callJob, followJob } = await import('../alerts.mjs'), now = Date.now();
  const add = (lane, token, why = null, sym = 'PSY') => +db.prepare("INSERT INTO positions (lane, chain, token, symbol, opened_at, entry_price, cost_usd, first_usd, status, conviction) VALUES (?,'solana',?,?,?,1,100,100,'open',?)").run(lane, token, sym, now, why).lastInsertRowid;
  const plain = add('main', 'P1'), a = add('momentum', 'P1', 'locked liquidity');
  assert.equal(buyPing(plain, now, '77'), null, 'a normal buy never pings');
  assert.deepEqual(buyPing(a, now, '77'), { ping: '77', content: '<@77> I bought PSY. Conviction buy: $100.00.' }, 'a normal buy before it does not hide it');
  assert.equal(buyPing(add('runner', 'P1', 'x'), now, '77'), null, 'second lane, same coin');
  assert.equal(buyPing(a, now - 180e3, '77'), null); assert.equal(buyPing(a, now, null), null);
  assert.ok(!buyPing(add('main', 'P3', 'x', '@everyone <@1>'), now, '77').content.slice(5).includes('@'));
  desk.kv.set('ping-user', '77');
  for (const id of [plain, a]) db.prepare("INSERT INTO fills (position_id, at, side, fill_price, qty, usd, reason) VALUES (?,?,'buy',1,40,40,'x'), (?,?,'sell',2,40,80,'x')").run(id, now, id, now);
  assert.equal(callJob(plain, now), null); const call = await callJob(a, now)(); assert.equal(call.to, '555'); assert.equal(call.msg.ping, '77'); assert.ok(call.png.length > 1000);
  db.prepare("UPDATE positions SET status = 'closed', closed_at = ?, pnl_usd = 27.4 WHERE id = ?").run(now, a); const win = await followJob('sell', a, now)();
  assert.equal(win.msg.content, 'I sold PSY for +$27.40.'); assert.equal(win.msg.ping, undefined, 'a sale is posted without a ping'); desk.kv.set('ping-user', null);
});
test('a card still waiting when the server restarts is sent afterwards, once', async () => {
  const { resume } = await import('../alerts.mjs'), at = Date.now(), real = globalThis.fetch, sent = [];
  const id = +db.prepare("INSERT INTO positions (lane, chain, token, symbol, opened_at, entry_price, size_usd, qty, remaining, cost_usd, status, closed_at, proceeds_usd, pnl_usd) VALUES ('main','solana','R1','LOSTCARD',?,1,40,40,0,40,'closed',?,30,-10)").run(at - 9e5, at).lastInsertRowid;
  db.prepare("INSERT INTO fills (position_id, at, side, fill_price, qty, usd, reason) VALUES (?,?,'sell',0.75,40,30,'STOP_LOSS')").run(id, at);
  const ev = (t, ref) => +db.prepare("INSERT INTO events (at, bot, kind, text, ref) VALUES (?, 'executor', 'sell', 'x', ?)").run(t, String(ref)).lastInsertRowid, a = ev(at, id), old = ev(at - 2 * 3600e3, id);
  desk.kv.set('alert-last', old); // the normal loop has already seen both
  desk.kv.set('alert-pending', [{ key: a + 'card', id: a, at }, { key: old + 'card', id: old, at: at - 2 * 3600e3 }]);
  globalThis.fetch = async (u, init) => { if (init?.body?.get) sent.push(JSON.parse(init.body.get('payload_json')).attachments[0]?.description); return new Response('{}', { status: 200 }); };
  try { assert.equal(resume(), 1); for (let i = 0; i < 60 && desk.kv.get('alert-pending', []).length; i++) await new Promise(r => setTimeout(r, 100)); }
  finally { globalThis.fetch = real; }
  assert.equal(sent.filter(t => /LOSTCARD/.test(t)).length, 1); assert.deepEqual(desk.kv.get('alert-pending'), []); assert.equal(resume(), 0);
});
test('the green channel gets a coin the moment it is in profit, once per step, and never a red one', async () => {
  const { greenRound, greenJob } = await import('../alerts.mjs'); desk.kv.set('green', {}); db.exec("UPDATE positions SET status = 'closed' WHERE status = 'open'");
  const add = (lane, price) => +db.prepare("INSERT INTO positions (lane, chain, token, symbol, opened_at, entry_price, last_price, qty, remaining, cost_usd, proceeds_usd, status) VALUES (?,'solana','G1','GRN',?,1,?,40,40,40,0,'open')").run(lane, Date.now(), price).lastInsertRowid;
  const a = add('main', 0.95), set = (id, x) => db.prepare('UPDATE positions SET last_price = ? WHERE id = ?').run(x, id);
  desk.kv.set('channel-jobs', { x: { done: 1, channels: { conviction: '555' } } }); set(a, 1.1); assert.equal(greenRound(), 0, 'no channel yet');
  desk.kv.set('channel-jobs', { x: { done: 1, channels: { conviction: '555', green: '777' } } });
  set(a, 0.95); assert.equal(greenRound(), 0, 'red'); set(a, 1.01); assert.equal(greenRound(), 1, 'just green'); assert.equal(greenRound(), 0, 'once');
  set(a, 0.9); greenRound(); set(a, 1.05); assert.equal(greenRound(), 0, 'back and forth is one card'); set(a, 1.6); assert.equal(greenRound(), 1, 'a step up');
  const b = add('runner', 1.55); assert.equal(greenRound(), 0, 'a second lane in the same coin adds nothing'); set(b, 2.1); assert.equal(greenRound(), 1);
  db.prepare("INSERT INTO fills (position_id, at, side, fill_price, qty, usd, reason) VALUES (?,?,'sell',1.6,20,32,'TP1')").run(a, Date.now());
  const c = await greenJob('partial', a, Date.now())(); assert.equal(c.to, '777'); assert.equal(c.msg.bar, 0x1fae6b); assert.ok(!c.msg.ping); assert.ok(c.png);
  set(a, 0.5); assert.equal(greenJob('partial', a, Date.now()), null);
  db.exec("UPDATE positions SET status = 'closed', pnl_usd = -3"); assert.equal(greenJob('sell', a, Date.now()), null); assert.equal(greenRound(), 0); assert.deepEqual(desk.kv.get('green'), {});
});
