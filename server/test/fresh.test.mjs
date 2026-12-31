import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fresh-test-')); process.env.DISCORD_TOKEN = 't';
const sent = []; let n = 0;
globalThis.fetch = async (u, o = {}) => { u = String(u);
  if (u.includes('discord.com')) { if ((o.method || 'GET') === 'GET') return Response.json(/messages/.test(u) ? [{ id: '5', components: [{ components: [{ custom_id: 'copy:A' }] }] }] : []); if (o.body?.get) sent.push([o.method, u.match(/channels\/(\d+)/)[1], JSON.parse(o.body.get('payload_json')).attachments[0]?.description || '']); return Response.json({ id: String(++n) }); }
  if (u.includes('tokens/v1/solana/')) return Response.json(u.split('solana/')[1].split(',').map(t => ({ chainId: 'solana', pairAddress: 'P' + t, priceUsd: t === 'A' ? '3.6' : '0.9', baseToken: { address: t, symbol: t }, quoteToken: { symbol: 'SOL' }, liquidity: { usd: 80e3 }, marketCap: 1e5 })));
  return Response.json([]); };
const desk = await import('../desk.mjs'); desk.openDesk(dir); const { db, kv, lane, settings } = desk;
test.after(() => { fs.rmSync(dir, { recursive: true, force: true }); setTimeout(() => process.exit(), 200).unref(); });
test('a fresh start closes everything, posts a card for each coin, then runs again with a clean balance, once', async () => {
  const t = Date.now(), add = (s, status = 'open') => +db.prepare("INSERT INTO positions (lane, chain, token, pair, symbol, opened_at, entry_price, entry_liq, qty, remaining, cost_usd, proceeds_usd, last_price, last_seen, status, closed_at, pnl_usd) VALUES ('main','solana',?,?,?,?,1,80000,40,40,40,0,1,?,?,?,?)").run(s, 'P' + s, s, t - 9e6, t, status, status === 'closed' ? t - 9e5 : null, status === 'closed' ? -5 : null).lastInsertRowid;
  add('A'); add('B'); add('OLD', 'closed'); kv.set('start-main', 6000); kv.set('channel-jobs', { x: { channels: { green: '777', logs: '888' } } }); kv.set('past-wins-green', true); kv.set('positions-sent', t); kv.set('alert-last', 0);
  const { startDesk } = await import('../bridge.mjs'), { check } = await import('../risk.mjs'), { freshRound } = await import('../fresh.mjs'); startDesk(dir, {});
  assert.equal(kv.get('running'), false, 'no new buys while it closes');
  const { round } = await import('../executor.mjs');
  for (let k = 0; k < 250 && !(kv.get('fresh-start')?.done && sent.some(x => /Fresh start/.test(x[2]))); k++) { if (k % 20 === 0) await round(); await new Promise(r => setTimeout(r, 100)); }
  assert.ok(kv.get('fresh-start').done); assert.equal(kv.get('running'), true); assert.equal(db.prepare("SELECT COUNT(*) n FROM positions WHERE status = 'open'").get().n, 0);
  const L = lane('main'); assert.equal(L.equity, 6000); assert.equal(L.cash, 6000); assert.equal(desk.laneStats('main').trades, 0); assert.equal(db.prepare('SELECT COUNT(*) n FROM positions').get().n, 3, 'nothing is deleted');
  const cards = sent.filter(x => /Sold [AB]\./.test(x[2])); assert.deepEqual(cards.map(x => x[0]), ['POST', 'POST', 'POST'], JSON.stringify(sent)); assert.equal(cards.filter(x => x[1] === '777').length, 1, 'only the winner is also in green');
  assert.match(sent.find(x => /Fresh start/.test(x[2]))[2], /Closed 2 trades.*A \+\$.*B −\$/s);
  assert.match(check('main', { chain: 'solana', token: 'A', at: t, liq: 9e4, score: 70 }, settings())[1], /already bought/); assert.equal(freshRound(), true); assert.equal(kv.get('running'), true);
});
