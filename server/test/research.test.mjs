// /research, coin pictures, and the check on what coins did after the desk sold them.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'research-test-'));
const D = await import('../desk.mjs'); D.openDesk(dir); const { db } = D;
const c = await import('../commands.mjs'), a = await import('../aftermath.mjs'), { readPng, readPicture } = await import('../pictures.mjs'), { Card } = await import('../cards.mjs'), al = await import('../alerts.mjs');
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const SOL = 'So11111111111111111111111111111111111111112', EVM = '0x' + 'ab'.repeat(20), now = Date.now(), H = 3600e3, real = globalThis.fetch;
test.afterEach(() => { globalThis.fetch = real; });
const pair = (chainId, address) => ({ chainId, pairAddress: address, priceUsd: '0.01', baseToken: { address, symbol: 'SKY', name: 'Skynet' }, quoteToken: { symbol: 'SOL' }, pairCreatedAt: now - 14 * 864e5, marketCap: 3.8e6, liquidity: { usd: 140e3 }, volume: { h24: 9e5 }, priceChange: { h24: 5 }, txns: { h24: { buys: 900, sells: 800 } },
  info: { imageUrl: 'https://cdn.dexscreener.com/cms/images/x?format=auto', websites: [{ label: 'Website', url: 'https://sky.example' }], socials: [{ type: 'telegram', url: 'https://t.me/sky' }] } });
let calls = [];
const world = chains => { calls = []; globalThis.fetch = async u => { u = String(u); calls.push(u);
  if (u.includes('cdn.dexscreener')) return new Response(new Card(20, 20).png());
  if (u.includes('dexscreener')) return Response.json({ pairs: chains.map(x => pair(x, x === 'solana' ? SOL : EVM)) });
  return new Response('no', { status: 503 }); }; };

test('research shows the score, five pages, links without Telegram, and asks the sources once', async () => {
  world(['solana']);
  const m = await c.researchMessage(SOL); assert.match(m.alt, /Skynet \(\$SKY\): [\d.]+\/10.*Rug check/); assert.ok(m.files[0].length > 10000);
  assert.deepEqual(m.components[0].components.map(x => x.label), ['Report', 'Risk', 'Holders', '30 days', 'Score']); assert.ok(m.components.flatMap(r => r.components).every(x => !x.custom_id || x.custom_id.length <= 100));
  const labels = m.components[1].components.map(x => x.label); assert.ok(labels.includes('Copy address') && labels.includes('Website') && !labels.some(x => /telegram/i.test(x)));
  const n = calls.length; for (const p of ['risk', 'holders', 'volume', 'score']) assert.ok((await c.researchMessage(SOL, 'solana', p)).files.length); assert.equal(calls.length, n);
});
test('research asks which network when there are several, and explains a bad address', async () => {
  world(['bsc', 'base']);
  const m = await c.researchMessage(EVM); assert.deepEqual(m.components[0].components.map(x => [x.label, x.custom_id]), [['BNB Chain', 'r:report:bsc:' + EVM], ['Base', 'r:report:base:' + EVM]]);
  assert.match((await c.researchMessage('hello there my friends')).alt, /Paste one token address/);
});
test('coin pictures: PNGs are read, anything broken or oversized is skipped', () => {
  const k = new Card(4, 4); k.circle(2, 2, 3, '#ff0000'); const p = readPng(k.png()); assert.deepEqual([p.w, p.h, ...p.rgba.slice(((4 * 8) + 4) * 4, ((4 * 8) + 4) * 4 + 4)], [8, 8, 255, 0, 0, 255]);
  const png = k.png(); assert.equal(readPng(png.subarray(0, 50)), null); assert.equal(readPng(Buffer.from('nope')), null); const big = Buffer.from(png); big.writeUInt32BE(9000, 16); assert.equal(readPng(big), null);
});
test('coin pictures: progressive JPEGs, the kind DEX Screener sends', () => {
  const b = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0//wgARCAAYABgDASIAAhEBAxEB/8QAFwABAQEBAAAAAAAAAAAAAAAAAAIDBP/EABYBAQEBAAAAAAAAAAAAAAAAAAUBBP/aAAwDAQACEAMQAAAB4pqZvgLFayEqwFiv/8QAFhABAQEAAAAAAAAAAAAAAAAAARAA/9oACAEBAAEFAs1rP//EABcRAAMBAAAAAAAAAAAAAAAAAAEEEDP/2gAIAQMBAT8BZyMZyM//xAAXEQADAQAAAAAAAAAAAAAAAAABBBAz/9oACAECAQE/AVtRFtRP/8QAFBABAAAAAAAAAAAAAAAAAAAAMP/aAAgBAQAGPwIf/8QAFhABAQEAAAAAAAAAAAAAAAAAEEEA/9oACAEBAAE/IdLLJ//aAAwDAQACAAMAAAAQrAjA/8QAFhEBAQEAAAAAAAAAAAAAAAAAsQEQ/9oACAEDAQE/EAMwDM//xAAWEQEBAQAAAAAAAAAAAAAAAACxARD/2gAIAQIBAT8QQXEFz//EABQQAQAAAAAAAAAAAAAAAAAAADD/2gAIAQEAAT8QGr//2Q==', 'base64');
  const p = readPicture(b), at = (x, y) => [...p.rgba.slice((y * 24 + x) * 4, (y * 24 + x) * 4 + 3)], near = (a, w) => a.every((v, i) => Math.abs(v - w[i]) < 12);
  assert.ok(p.w === 24 && near(at(2, 2), [200, 40, 40]) && near(at(21, 21), [40, 60, 200]));
  assert.doesNotThrow(() => { for (let n = 0; n < b.length; n += 9) readPicture(b.subarray(0, n)); });
});
test('a notice with a link gets a button', async () => { const n = await al.noticeJob('Setup', 'Open this: https://discord.com/x\nLater.')(); assert.equal(n.msg.components[0].components[0].url, 'https://discord.com/x'); assert.ok(!n.msg.alt.includes('https')); });

// Prices every 15 minutes, starting when the coin was bought at 1.
const path15 = (start, f, hours) => Array.from({ length: hours * 4 }, (_, i) => ({ t: start + i * 900e3, c: f(i / 4), v: 1000 }));
const s = D.settings(), buy = { opened_at: now - 72 * H, closed_at: now - 71 * H, entry_price: 1 };
test('after the sale: finds the peak, ignores thin trades and a chart that prices something else', () => {
  const cs = path15(buy.opened_at, h => h < 1 ? 1 : h < 10 ? 0.8 : 4, 60); cs.push({ t: buy.opened_at + 61 * H, c: 90, v: 3 });
  const m = a.measure(cs, buy, 0.85, s, now); assert.equal(m.high, 4); assert.equal(m.low, 0.8); assert.equal(m.high_at, buy.opened_at + 10 * H);
  assert.equal(a.measure(path15(buy.opened_at, () => 150, 60), buy, 0.85, s, now), null);
  assert.equal(a.measure(cs, { ...buy, opened_at: now - 5 * H, closed_at: now - 4 * H }, 4, s, now).plans, null, 'too recent to compare rules');
});
test('replays the same buy under other rules', () => {
  const rise = path15(buy.opened_at, h => Math.min(10, 1 + h * 0.4), 40), fall = path15(buy.opened_at, h => Math.max(0.1, 1 - h * 0.3), 40);
  assert.ok(a.replay(rise, buy, a.PLANS.find(p => p[0] === 'runner')[2](s), s) > a.replay(rise, buy, s, s)); assert.ok(a.replay(fall, buy, s, s) < -14 && a.replay(fall, buy, s, s) > -30);
});
test('works through closed trades once, one line per coin, and only recommends rules that won in both halves', async () => {
  const add = (sym, lane, why) => +db.prepare("INSERT INTO positions (lane,chain,token,pair,symbol,opened_at,closed_at,entry_price,cost_usd,pnl_usd,last_price,status,exit_reason,qty,remaining) VALUES (?,'solana',?,?,?,?,?,1,40,-6,.85,'closed',?,40,0)").run(lane, sym, 'P' + sym, sym, buy.opened_at, buy.closed_at, why).lastInsertRowid;
  for (const l of ['main', 'random']) add('RUN', l, 'STOP_LOSS'); db.exec("UPDATE positions SET was_lane = lane"); add('DEAD', 'main', 'STOP_LOSS'); add('GONE', 'main', 'TIME_STOP');
  let n = 0; globalThis.fetch = async u => { n++; u = String(u); if (u.includes('PGONE')) return new Response('', { status: 404 }); const f = u.includes('PRUN') ? h => h < 3 ? 0.85 : 5 : () => 0.85; return Response.json({ data: { attributes: { ohlcv_list: path15(buy.opened_at, f, 70).map(x => [x.t / 1000, x.c, x.c, x.c, x.c, x.v]) } } }); };
  while (await a.step(now)) if (n > 20) break;
  assert.equal(n, 7, 'two pools read once, the missing one given up after five tries');
  let f = a.findings(); assert.equal(f.checked, 3); assert.equal(f.coins.length, 2); assert.equal(Math.round(f.coins[0].up), 488); assert.equal(f.tests, 2); assert.equal(f.better, null);
  assert.ok(a.soldCards(f).length); assert.match(c.answer({ type: 2, data: { name: 'sold' }, member: { user: { id: '77' } } }, '77').now.type + '', /5/);
  for (let i = 0; i < 40; i++) { const id = add('X' + i, 'main', 'TIME_STOP'); db.prepare('UPDATE positions SET opened_at = ? WHERE id = ?').run(buy.opened_at + i * 60e3, id); db.prepare('INSERT INTO after_sale (position_id,sold,high,checked,plans) VALUES (?,1,1.1,?,?)').run(id, now, JSON.stringify({ now: 1, wide: i < 20 ? 9 : -1, patient: 0, runner: 2, before: 0 })); }
  f = a.findings(); assert.equal(f.better.id, 'runner', 'the wider stop won on average but lost in the newer half');
});

test('a score with a source missing says so, is tried again, and HQ gets the same check', async () => {
  const { inspectFor, look, researchCards } = await import('../lookup.mjs');
  const T = '7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs'; let down = 1, asked = 0;
  globalThis.fetch = async u => { u = String(u);
    if (u.includes('cdn.dex')) return new Response(new Card(20, 20).png());
    if (u.includes('dexscreener')) return Response.json({ pairs: [pair('solana', T)] });
    if (u.includes('goplus')) { asked++; if (asked <= down) throw new Error('busy'); return Response.json({ code: 1, result: { [T]: { mintable: { status: '0' }, freezable: { status: '0' }, non_transferable: '0', balance_mutable_authority: { status: '0' }, holders: [] } } }); }
    if (u.includes('rugcheck')) return Response.json({ mint: T, risks: [], markets: [], topHolders: [] });
    return new Response('', { status: 503 }); };
  const a = await inspectFor(T, ''); assert.deepEqual(a.grade.missing, []); assert.equal(asked, 2, 'the second try filled it in');
  assert.equal(a.logo, undefined); assert.equal((await look(T)).grade.score, a.grade.score); assert.equal(asked, 2, 'Discord reuses the same check'); JSON.stringify(a);
  const later = Date.now() + 6 * 60e3; down = 99; const low = await look(T, 'auto', later); assert.deepEqual(low.grade.missing, ['GoPlus']); assert.ok(low.grade.score < a.grade.score);
  assert.ok(researchCards(low)[0].length); down = 0; assert.deepEqual((await look(T, 'auto', later + 60e3)).grade.missing, [], 'an incomplete check is kept under a minute');
});
test('the buying report counts each coin once, at the check where it got furthest', async () => {
  const { buying, buyingText, gate } = await import('../buying.mjs'); db.exec('DELETE FROM decisions');
  const add = (token, at, score, base, step, text, o = {}) => db.prepare("INSERT INTO decisions (at, chain, token, symbol, verdict, score, base_score, steps, lanes, taken) VALUES (?,'solana',?,?,?,?,?,?,?,?)").run(at, token, token, o.v || 'WATCH', score, base, JSON.stringify([{ name: step, state: o.state || 'wait', text }]), o.lanes ? JSON.stringify(o.lanes) : null, o.taken || 0);
  add('A', now - H, 0, 0, 'Chart', 'No candles yet'); add('A', now - H / 2, 40, 45, 'Decision', 'REJECT'); add('B', now - H, 55, 70, 'Decision', 'WATCH');
  add('C', now - H, 70, 70, 'Decision', 'BUY', { v: 'BUY', lanes: { main: 'refused: 5 open and 0 pending (max 5)' } }); add('D', now - H, 70, 70, 'Decision', 'BUY', { v: 'BUY', taken: 1 });
  for (let d = 2; d < 9; d++) for (let k = 0; k < 10; k++) add('W' + k, now - d * 864e5 + H, 0, 0, 'Basics', 'x', { state: 'fail' });
  const b = buying(now); assert.equal(b.checked, 4); assert.equal(Math.round(b.usualChecked), 10);
  assert.deepEqual(Object.fromEntries(b.reasons), { 'Score too low': 1, 'Score lowered by the Brain': 1, 'Wanted, but a limit said no': 1 }); assert.deepEqual(b.lost, [['full (max 5)', 1]]);
  assert.match(buyingText(b), /4 coins checked/);
});
test('without trades it posts an update every 30 minutes, and says when it is switched off', async () => {
  const { updateCard } = await import('../buying.mjs'), { kv } = await import('../desk.mjs'); db.exec('DELETE FROM events; DELETE FROM decisions; DELETE FROM candidates'); kv.set('quiet-sent', 0); kv.set('running', true);
  const trade = at => db.prepare("INSERT INTO events (at, bot, kind, text) VALUES (?, 'executor', 'sell', 'x')").run(at), M = 60e3;
  trade(now - 10 * M); assert.equal(updateCard(now), null, 'a trade card was just posted');
  assert.match(updateCard(now + 25 * M).alt, /no coin was checked/);
  db.prepare("INSERT INTO candidates (key, chain, token, symbol, first_seen, last_seen, checked_at) VALUES ('solana:A','solana','A','A',?,?,?)").run(now, now, now);
  db.prepare("INSERT INTO decisions (at, chain, token, symbol, verdict, score, base_score, steps, features) VALUES (?,'solana','A','A','WATCH',55,55,?,'{\"old\":true}')").run(now, JSON.stringify([{ name: 'Decision', state: 'wait', text: 'WATCH' }]));
  const q = updateCard(now + 25 * M); assert.ok([q.files].flat()[0].length > 5000); assert.match(q.alt, /Looked at 1 coin, bought none.*1 older coin started moving.*A 55 of 100 \(score too low\)/);
  kv.set('quiet-sent', now + 25 * M); assert.equal(updateCard(now + 50 * M), null); assert.ok(updateCard(now + 56 * M));
  kv.set('running', false); assert.equal(updateCard(now + 56 * M), null); assert.match(updateCard(now + 7 * H).alt, /switched off/); kv.set('running', true);
});
