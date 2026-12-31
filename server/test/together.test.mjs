// The whole desk on a made-up market: Scanner, Analyst, Risk, Executor, Manager, Brain, HQ's page, Discord cards and commands.
// SKY is 14 days old and wakes up. DOG is 5 hours old and breaks out. OLD is 14 days old and asleep.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'all-test-'));
delete process.env.DISCORD_TOKEN;
const now = Date.now(), H = 3600e3, coins = {
  SKY: { t: 'Sky1111111111111111111111111111111111111111', age: 14 * 24 * H, price: 0.002, cap: 2e6, liq: 160e3, h1: 25, v1: 90e3, v24: 240e3 },
  DOG: { t: 'Dog1111111111111111111111111111111111111111', age: 5 * H, price: 0.0002, cap: 2e5, liq: 60e3, h1: 30, v1: 60e3, v24: 160e3 },
  OLD: { t: 'od11111111111111111111111111111111111111111', age: 14 * 24 * H, price: 0.001, cap: 1e6, liq: 90e3, h1: 0, v1: 1e3, v24: 40e3 },
};
const pair = (s, c) => ({ chainId: 'solana', pairAddress: 'P' + s, dexId: 'x', url: 'https://dexscreener.com/x', priceUsd: String(c.price), baseToken: { address: c.t, symbol: s, name: s + ' coin' }, quoteToken: { symbol: 'SOL' }, pairCreatedAt: now - c.age, marketCap: c.cap, liquidity: { usd: c.liq },
  priceChange: { m5: 4, h1: c.h1, h6: 40, h24: 50 }, volume: { h1: c.v1, h6: c.v1 * 2.2, h24: c.v24 }, txns: { h1: { buys: 700, sells: 300 } }, info: { socials: [{ type: 'twitter', url: 'https://x.com/a' }, { type: 'telegram', url: 'https://t.me/a' }] } });
const by = t => Object.entries(coins).find(([, c]) => c.t === t), sent = [];
globalThis.fetch = async (u, o) => {
  u = String(u); const J = x => Response.json(x);
  if (u.includes('discord.com')) { sent.push(JSON.parse(o.body.get('payload_json'))); return J({}); }
  if (u.includes('token-boosts/latest')) return J([{ chainId: 'solana', tokenAddress: coins.DOG.t }]);
  if (u.includes('duration=')) return J({ data: ['SKY', 'OLD', 'DOG'].map(s => ({ attributes: { pool_created_at: new Date(now - coins[s].age).toISOString() }, relationships: { base_token: { data: { id: 'solana_' + coins[s].t } } } })) });
  if (u.includes('tokens/v1/solana/')) return J(u.split('solana/')[1].split(',').map(by).filter(Boolean).map(([s, c]) => pair(s, c)));
  if (u.includes('/ohlcv/')) { const c = coins[u.match(/pools\/P(\w+)/)[1]]; return J({ data: { attributes: { ohlcv_list: Array.from({ length: 90 }, (_, i) => { const back = 89 - i, p = c.price * (1 - back * 0.004); return [Math.floor(Date.now() / 1000) - back * 60, p, p * 1.001, p * 0.998, p, back < 10 ? 3000 : 800]; }) } } }); }
  if (u.includes('rugcheck')) return J({ risks: [], topHolders: Array.from({ length: 10 }, (_, i) => ({ address: 'h' + i, pct: 1.5 })), totalHolders: 4000, token: { supply: 1e9 }, creatorBalance: 0, markets: [{ lp: { lpLockedPct: 100 } }] });
  if (u.includes('dex/search')) return J({ pairs: [] });
  if (u.includes('news.google')) return new Response('<rss></rss>');
  if (o?.method === 'POST') return J({ result: { value: { data: { parsed: { info: { mintAuthority: null, freezeAuthority: null, supply: '1000000000' } } } } } });
  return J([]);
};
const desk = await import('../desk.mjs'); desk.openDesk(dir); const { db, kv } = desk;
const { startDesk, traderApi } = await import('../bridge.mjs'); startDesk(dir, {});
const scan = (await import('../scanner.mjs')).round, think = (await import('../analyst.mjs')).round, risk = (await import('../risk.mjs')).round, fill = (await import('../executor.mjs')).round, manage = (await import('../manager.mjs')).round;
const c = await import('../commands.mjs'), alerts = await import('../alerts.mjs');
test.after(() => { fs.rmSync(dir, { recursive: true, force: true }); setTimeout(() => process.exit(), 200).unref(); });
const open = () => db.prepare("SELECT lane, symbol FROM positions WHERE status = 'open' ORDER BY id").all().map(r => r.lane + ' ' + r.symbol).sort();

test('each coin reaches the right lanes, and no others', async () => {
  await scan(); await think(); await risk(); await fill();
  const d = s => db.prepare('SELECT * FROM decisions WHERE symbol = ? ORDER BY id DESC').get(s);
  assert.equal(d('DOG').verdict, 'BUY', d('DOG').steps); assert.equal(d('SKY').verdict, 'BUY', d('SKY').steps); assert.match(d('SKY').steps, /-day-old coin that just started moving/);
  assert.equal(d('OLD'), undefined);
  const got = open(); for (const x of ['main DOG', 'runner DOG', 'main SKY', 'runner SKY', 'revival SKY']) assert.ok(got.includes(x), got.join());
  assert.ok(!got.includes('revival DOG'), 'Revival takes older coins only');
});
test('Discord, HQ and the commands agree about it', async () => {
  const [, hq] = await traderApi('GET', '/api/trader/positions', new URLSearchParams('status=open'));
  const sky = hq.positions.find(p => p.symbol === 'SKY' && p.lane === 'revival'); assert.deepEqual(sky.rules, { stopLossPct: 15, tp1Pct: 100 });
  const m = c.positionsMessage(sky.id); assert.ok(m.files.length && /SKY, Revival lane/.test(m.alt));
  assert.match(c.whyMessage(sky.id).alt, /older coin that suddenly moves/);
  assert.match((await c.coinMessage(coins.SKY.t)).alt, /^SKY/);
  assert.match((await c.coinMessage(coins.OLD.t)).alt, /not moving right now/);
  assert.equal((await c.botsMessage()).components[0].components[0].options.length, 10);
  const [, o] = await traderApi('GET', '/api/trader', new URLSearchParams()); assert.deepEqual(o.lanes.map(l => l.id), ['main', 'runner', 'revival', 'early', 'momentum', 'random']);
  assert.ok((await alerts.tradeJob('buy', sky.id)()).png.length > 1000);
});
test('on a 4x run Main sells while Runner and Revival keep riding, then lock in the gain', async () => {
  const step = async k => { for (const x of ['SKY', 'DOG']) coins[x].price = { SKY: 0.002, DOG: 0.0002 }[x] * k; await manage(); await fill(); };
  for (const k of [1.4, 1.1, 2.1, 4, 2.2]) await step(k);
  const pos = l => db.prepare('SELECT * FROM positions WHERE lane = ? ORDER BY id').get(l);
  for (const l of ['main', 'runner', 'revival']) { assert.equal(pos(l).status, 'closed', l); assert.ok(pos(l).pnl_usd > 0, l); }
  assert.equal(pos('runner').exit_reason, 'TRAILING_STOP'); assert.ok(pos('runner').pnl_usd > pos('main').pnl_usd, `${pos('runner').pnl_usd} ${pos('main').pnl_usd}`);
  kv.set('channel-jobs', { w: { channels: { conviction: '555' } } }); kv.set('ping-user', '77');
  db.prepare("UPDATE positions SET conviction = 'x' WHERE id = ?").run(pos('revival').id); const win = await alerts.followJob('sell', pos('revival').id, Date.now())(); assert.equal(win.to, '555'); assert.match(win.msg.content, /^I sold SKY for \+\$/);
});
test('the Scanner notices a coin it once knew when it wakes up, and the Brain learns from old coins too', async () => {
  assert.ok(db.prepare("SELECT 1 FROM known WHERE token = ?").get(coins.SKY.t));
  db.exec('DELETE FROM candidates');
  const found = []; await (await import('../scanner.mjs')).comebacks(desk.settings(), (chain, token, why) => found.push(by(token)[0] + ' ' + why), true);
  assert.deepEqual(found.sort(), ['OLD rising again', 'SKY rising again', 'SKY waking up']);
  assert.equal(desk.wakingUp(pairSnap(coins.SKY)), true); assert.equal(desk.wakingUp(pairSnap(coins.OLD)), false);
  db.prepare("INSERT INTO decisions (at, chain, token, features, label, done) VALUES (?,'solana','a','{\"old\":true}',1,1), (?,'solana','b','{}',1,1)").run(now, now);
  (await import('../brain.mjs')).relearn(); assert.equal(kv.get('brain').samples, db.prepare(`SELECT COUNT(*) n FROM decisions WHERE done = 1 AND label IS NOT NULL`).get().n);
});
const pairSnap = c => { const p = pair('X', c); return { liq: c.liq, vol: p.volume, tx: p.txns, pc: p.priceChange }; };
