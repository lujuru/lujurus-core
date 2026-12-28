import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'study-'));
const desk = await import('../desk.mjs'); desk.openDesk(dir); const { db, kv } = desk, st = await import('../study.mjs');
test.after(() => { fs.rmSync(dir, { recursive: true, force: true }); setTimeout(() => process.exit(), 200).unref(); });
const now = Date.now(), DAY = 864e5, real = globalThis.fetch, fate = {};
const judge = (token, f, o = {}) => db.prepare("INSERT INTO decisions (at, chain, token, symbol, name, price, liq, score, verdict, features, steps) VALUES (?,?,?,?,?,1,50000,?,?,?,?)").run(o.at ?? now - 3 * DAY, o.chain || 'solana', token, token, o.name || token, o.score ?? 50, 'REJECT', JSON.stringify({ chain: o.chain || 'solana', ...f }), JSON.stringify([{ name: 'Safety', state: 'fail', text: 'RugCheck: 5 insider wallets found.' }]));
let r = 7; const rnd = () => (r = r * 16807 % 2147483647) / 2147483647;
test('it checks every coin once, days later, and forgives a source that does not answer', async () => {
  for (let i = 0; i < 600; i++) { const good = i % 2, up = rnd() < (good ? 0.55 : 0.15); judge('T' + i, { safety: 'clean', socials: good ? 2 : 0, news: rnd() < 0.5 ? 1 : 0 }, { at: now - 6 * DAY + i * 6e5 }); fate['T' + i] = up ? [2, 60000] : [0.2, 60000]; }
  judge('T1', { socials: 0 }); judge('NEW', {}, { at: now - 3600e3 }); judge('DRY', { safety: 'clean' }, { at: now - 9 * DAY }); fate.DRY = [3, 900]; judge('GONE', { safety: 'clean' }, { at: now - 9 * DAY });
  judge('0xB', { safety: 'clean', socials: 2 }, { chain: 'bsc' }); fate['0xB'] = [1.5, 60000];
  assert.equal(st.enlist(now), 603, 'one row per coin, none under a day old'); assert.equal(st.enlist(now), 0);
  globalThis.fetch = async () => { throw new Error('offline') }; await st.step(now); assert.equal(st.rowsFor(null, now).length, 0);
  globalThis.fetch = async u => Response.json(String(u).split('/').at(-1).split(',').filter(t => fate[t]).map(t => ({ chainId: String(u).split('/').at(-2), pairAddress: 'P', baseToken: { address: t }, priceUsd: String(fate[t][0]), liquidity: { usd: fate[t][1] } })));
  for (let i = 0; i < 40 && await st.step(now); i++); globalThis.fetch = real;
  const rows = st.rowsFor(null, now), by = t => rows.find(x => x.token === t); assert.equal(rows.length, 603);
  assert.equal(by('DRY').y, false, 'a price without a pool is not money'); assert.equal(by('GONE').y, false);
});
test('it finds the real pattern, ignores the noise, and keeps chains apart', () => {
  const v = st.learn(now), m = v.chains.solana; assert.ok(m.works, JSON.stringify(m.test)); assert.ok(m.test.top > m.test.low);
  assert.ok(m.weights.socials['2 or more'] > 0 && m.weights.socials.none < 0);
  assert.ok(st.holdPoints({ chain: 'solana', socials: 2 }, 'x', 'x') > 0); assert.ok(st.holdPoints({ chain: 'solana', socials: 0 }, 'x', 'x') < 0); assert.ok(st.holdPoints({ chain: 'solana', socials: 2 }) <= 12);
  assert.equal(v.chains.bsc.works, false); assert.equal(st.holdPoints({ chain: 'bsc', socials: 2 }), 0, 'one BNB coin proves nothing, and Solana does not speak for it');
  const rep = st.report(v); assert.ok(rep.files.length >= 3); assert.match(rep.alts[0], /solana 602/); assert.match(rep.alts[2], /# insider wallets found 603/); for (const a of rep.alts) assert.ok(a.length < 1500);
});
test('pure luck does not pass the fair test', () => {
  let passed = 0; for (let k = 0; k < 40; k++) if (st.fit(Array.from({ length: 400 }, (_, i) => ({ at: i, t: { a: 'v' + (rnd() * 4 | 0), b: 'v' + (rnd() * 4 | 0) }, y: rnd() < 0.3, sellable: true, ratio: 1 }))).works) passed++;
  assert.ok(passed <= 4, passed + ' of 40');
});
test('themes come from the name', () => { assert.equal(st.theme('Doge Killer'), 'animals'); assert.equal(st.theme('memestock'), 'stocks and money'); assert.equal(st.theme('Grok AI'), 'AI'); assert.equal(st.theme('Zzz'), 'something else'); });

test('it tries every way of selling on real prices, once per coin', async () => {
  db.prepare("UPDATE decisions SET pair = 'P' WHERE token IN ('T3','T5')").run(); const at = db.prepare("SELECT at FROM decisions WHERE token = 'T3'").get().at;
  globalThis.fetch = async () => Response.json({ data: { attributes: { ohlcv_list: [1, 1.1, 1.4, 3, 6, 2].map((c, i) => [Math.floor(at / 1000) + i * 900, c, c, c, c, 9999]) } } });
  const before = st.untried(now); assert.ok(before > 0); for (let i = 0; i < 4; i++) await st.trySelling(now); globalThis.fetch = real; assert.ok(st.untried(now) < before);
  const x = st.selling(); assert.ok(x.n >= 1); const by = id => x.plans.find(p => p.id === id); assert.ok(by('half').avg > by('quick').avg, 'letting a big winner run beats selling early'); assert.ok(st.sellingReport(x).files.length);
});
