import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmd-test-'));
const { openDesk } = await import('../desk.mjs'); openDesk(dir);
const { db, kv } = await import('../desk.mjs');
const c = await import('../commands.mjs');
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const now = Date.now(), names = ['Scanner', 'Basics', 'Chart', 'Safety', 'Story', 'Memory', 'Decision'];
const dec = (text = 'Looks fine.') => +db.prepare("INSERT INTO decisions (at, chain, token, symbol, verdict, score, base_score, brain_adj, setup, mcap, steps, out_15m, peak_4h) VALUES (?,'solana','T','Peccy','REJECT',15,15,0,'none',29200,?,0.12,1.455)").run(now, JSON.stringify(names.map((name, i) => ({ name, state: i === 2 ? 'warn' : 'ok', text, links: i === 4 ? [{ title: 'News', url: 'https://example.com/a' }, { title: 'bad', url: 'javascript:x' }] : undefined })))).lastInsertRowid;
// The numbers on John's screenshot: $40.70 in, half sold, stop above entry.
const add = (symbol, o = {}) => { const id = +db.prepare("INSERT INTO positions (lane, chain, token, symbol, name, opened_at, entry_price, entry_mcap, entry_liq, cost_usd, qty, remaining, peak_price, stop_price, tp1_done, last_price, last_mcap, last_liq, last_seen, status, proceeds_usd, decision_id, setup, score) VALUES (?,'solana','T',?,?,?,0.00002839,29200,11000,40.70,1433603,716801,0.00004131,0.00003305,1,0.0000365,37400,12700,?,'open',27.98,?,'none',15)").run(o.lane || 'random', symbol, symbol, o.opened || now - 172 * 60e3, now - 4000, o.dec ?? dec()).lastInsertRowid;
  db.prepare("INSERT INTO fills (position_id, at, side, reason) VALUES (?,?,'buy','random match for Main''s DOG')").run(id, now); return id; };

test('says so when nothing is open', () => { const m = c.positionsMessage(); assert.match(m.embeds[0].title, /No open/); assert.equal(m.png, undefined); });
test('shows the newest position, every other one in the menu, and the same profit as HQ', async () => {
  const { positionOut } = await import('../bridge.mjs');
  const a = add('Peccy'), b = add('D_O*G', { lane: 'main', opened: now - 5e3 });
  const m = c.positionsMessage(), rows = m.components;
  assert.match(m.embeds[0].title, /^2 open paper positions$/); assert.ok(m.png.length > 5000);
  assert.deepEqual(rows[0].components[0].options.map(o => [o.value, o.default]), [[String(b), true], [String(a), false]]);
  assert.ok(m.embeds[0].description.includes('D\\_O\\*G'));
  const hq = positionOut(db.prepare('SELECT * FROM positions WHERE id = ?').get(a));
  assert.ok(m.embeds[0].description.includes(`+$${hq.pnl.toFixed(2)} (+${hq.pnlPct.toFixed(1)}%) · Random`));
  assert.deepEqual(c.positionsMessage(a).components[1].components.map(x => x.custom_id || x.url), ['why:' + a, 'pos:' + a, 'https://dexscreener.com/solana/T']);
  db.prepare("UPDATE positions SET status='closed', closed_at=?, pnl_usd=5, exit_reason='TRAILING_STOP', remaining=0, proceeds_usd=45.70 WHERE id=?").run(now, a);
  assert.ok(c.positionsMessage(a).png, 'a position that closed since still opens');
});
test('a menu never passes 25 positions', () => { for (let i = 0; i < 30; i++) add('C' + i); assert.equal(c.positionsMessage().components[0].components[0].options.length, 25); });
test('Why it bought has every step, and fits Discord even when the text is long', () => {
  const f = c.whyMessage(add('Peccy')).embeds[0].fields;
  assert.deepEqual(f.slice(1, 8).map(x => x.name.replace(/^\S+ \d\. /, '')), names);
  assert.match(f[0].value, /at random[\s\S]*DOG/); assert.match(f[3].name, /🟡/);
  assert.ok(f[5].value.includes('(https://example.com/a)') && !f[5].value.includes('javascript'));
  assert.match(f.find(x => x.name === 'What happened next').value, /\+12\.0%.*\+45\.5%/);
  const e = c.whyMessage(add('L', { dec: dec('word '.repeat(900)) })).embeds[0];
  assert.ok(e.title.length + e.description.length + e.fields.reduce((n, x) => n + x.name.length + x.value.length, 0) <= 6000);
  assert.ok(e.fields.every(x => x.value.length <= 1024 && x.value)); assert.match(c.whyMessage(99999).embeds[0].title, /No saved/);
});
test('only the owner gets an answer', () => {
  const cmd = id => ({ type: 2, data: { name: 'positions' }, member: { user: { id } } });
  assert.equal(c.answer(cmd('1'), '77').then, undefined); assert.equal(c.answer(cmd('77'), '77').now.type, 5);
  assert.equal(c.answer(cmd('77'), null).then, undefined);
  assert.equal(c.answer({ type: 3, data: { custom_id: 'why:1' }, member: { user: { id: '1' } } }, '77').then, undefined);
});
test('end to end: signed calls are answered, forged and old ones are refused', async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const hex = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex'), calls = [];
  const world = { 'GET /applications/@me': { id: '5', verify_key: hex, interactions_endpoint_url: null }, 'GET /channels/2': { guild_id: '9' }, 'GET /applications/5/commands': [], 'GET /applications/5/guilds/9/commands': [] };
  const request = async (u, o) => { const k = o.method + ' ' + u.split('/v10')[1]; if (o.method !== 'GET') calls.push([k, JSON.parse(o.body)]); return Response.json(world[k] || {}); };
  const reg = () => c.register({ token: 't', alertId: '2', url: 'https://h/discord/interactions', request });
  await reg();
  assert.equal(calls[0][0], 'PATCH /applications/@me'); assert.deepEqual(calls.slice(1).map(x => x[1].name), ['positions', 'bots', 'coin']);
  world['GET /applications/@me'].interactions_endpoint_url = 'https://other/x'; calls.length = 0;
  await assert.rejects(reg(), /something else/); assert.equal(calls.length, 0);
  kv.set('ping-user', '77');
  const srv = http.createServer(c.interactions).listen(0); await new Promise(r => srv.once('listening', r));
  const real = globalThis.fetch, filled = [];
  globalThis.fetch = async (u, o) => String(u).startsWith('https://discord.com') ? (filled.push([o.method, String(u), JSON.parse(o.body.get('payload_json')), o.body.get('files[0]')]), new Response('{}')) : real(u, o);
  const post = (o, t = Math.floor(Date.now() / 1000), key = privateKey) => { const b = JSON.stringify(o); return real(`http://127.0.0.1:${srv.address().port}`, { method: 'POST', body: b, headers: { 'X-Signature-Timestamp': String(t), 'X-Signature-Ed25519': crypto.sign(null, Buffer.from(t + b), key).toString('hex') } }); };
  try {
    assert.deepEqual(await (await post({ type: 1 })).json(), { type: 1 });
    assert.equal(kv.get('discord-key'), hex, 'kept, so commands work right after a restart');
    assert.equal((await post({ type: 1 }, 1000)).status, 401);
    assert.equal((await post({ type: 1 }, undefined, crypto.generateKeyPairSync('ed25519').privateKey)).status, 401);
    assert.equal((await real(`http://127.0.0.1:${srv.address().port}`, { method: 'POST', body: '{}' })).status, 401);
    assert.deepEqual(await (await post({ type: 2, application_id: '5', token: 'tok', data: { name: 'positions' }, member: { user: { id: '77' } } })).json(), { type: 5 });
    for (let n = 0; n < 50 && !filled.length; n++) await new Promise(r => setTimeout(r, 100));
    assert.match(filled[0][1], /webhooks\/5\/tok\/messages\/@original$/); assert.equal(filled[0][3].type, 'image/png'); assert.equal(filled[0][2].attachments.length, 1);
  } finally { globalThis.fetch = real; srv.close(); }
});

test('/bots lists only the trade bots, flags trouble, and opens one', async () => {
  const { bot } = await import('../bots.mjs');
  for (const id of ['scanner', 'analyst', 'risk']) bot(id, { name: id, does: 'Does ' + id }).beat('Working on ' + id);
  bot('private-collector', { name: 'Private server name' }).beat('secret');
  const all = await c.botsMessage(), text = JSON.stringify(all);
  assert.deepEqual(all.embeds[0].fields.map(f => f.name), ['🟢 scanner', '🟢 analyst', '🟢 risk']); assert.ok(!/secret|Private server/.test(text));
  bot('risk', { name: 'risk' }).fail(new Error('No answer'));
  assert.match((await c.botsMessage()).embeds[0].title, /1 of 3/);
  const one = await c.botsMessage('risk'); assert.match(one.embeds[0].title, /risk: Had an error/); assert.match(JSON.stringify(one.embeds), /No answer/);
  assert.match((await c.botsMessage(null, Date.now() + 700e3)).embeds[0].fields[0].name, /🔴/);
});
test('/coin explains the closest call, a refusal at the basics, or the rules for a coin it never saw', async () => {
  const A = 'So11111111111111111111111111111111111111112', real = globalThis.fetch; let list = [];
  const ask = async a => (await c.coinMessage(a)).embeds[0];
  globalThis.fetch = async () => Response.json(list);
  try {
    assert.match((await ask('hello')).title, /not a coin address/);
    assert.match((await ask(A)).title, /no decision saved/);
    list = [{ chainId: 'solana', pairAddress: 'P', priceUsd: '1', baseToken: { address: A, symbol: 'SKY' }, pairCreatedAt: Date.now() - 14 * 864e5, marketCap: 3.8e6, liquidity: { usd: 140e3 } }];
    assert.match((await ask(A)).description, /14\.0 days old, cap \$3\.80M[\s\S]*4-day limit, so only Revival/);
    db.prepare("INSERT INTO candidates (key, chain, token, symbol, first_seen, last_seen, checked_at, verdict, note) VALUES (?,'solana',?,'SKY',?,?,?,'BASICS','older than 96 hours and not waking up')").run('solana:' + A, A, now, now, now);
    const no = await ask(A); assert.match(no.title, /refused at the basics/); assert.match(no.description, /not waking up/);
    const put = (verdict, score) => db.prepare("INSERT INTO decisions (at, chain, token, symbol, verdict, score, steps) VALUES (?,'solana',?,'SKY',?,?,?)").run(now, A, verdict, score, JSON.stringify([{ name: 'Basics', state: 'fail', text: 'Too thin.' }]));
    put('REJECT', 0); put('WATCH', 55);
    const m = await ask(' ' + A + ' ');
    assert.match(m.title, /SKY · WATCH/); assert.match(m.description, /Checked 2 times.*0 buy signals.*best score/); assert.match(m.fields[0].value, /Too thin/);
  } finally { globalThis.fetch = real; }
});
test('an answer Discord refuses is tried again, then sent without the picture, and never left hanging', async () => {
  kv.set('ping-user', '77');
  const real = globalThis.fetch, seen = []; let plan = [];
  globalThis.fetch = async (u, o) => { const pic = o.body instanceof FormData; seen.push([pic, o.headers['User-Agent'], pic ? JSON.parse(o.body.get('payload_json')) : JSON.parse(o.body)]); const code = plan.shift() ?? 200; if (code === 0) throw new Error('down'); return new Response('{"retry_after":0.01}', { status: code }); };
  const hold = () => kv.set('commands-pending', [{ at: Date.now(), i: { type: 2, token: 't', application_id: '5', data: { name: 'positions' }, member: { user: { id: '77' } } } }]);
  const go = async codes => { seen.length = 0; plan = codes; hold(); await c.finishPending(); assert.deepEqual(kv.get('commands-pending'), []); return seen.map(x => x[0]); };
  try {
    assert.deepEqual(await go([200]), [true]); assert.match(seen[0][1], /^DiscordBot \(https/);
    assert.deepEqual(await go([404, 429, 200]), [true, true, true]);
    assert.deepEqual(await go([400, 200]), [true, false]); assert.equal(seen[1][2].embeds[0].image, undefined); assert.ok(seen[1][2].embeds[0].description);
    assert.deepEqual(await go([400, 400, 200]), [true, false, false]); assert.match(seen[2][2].content, /could not load/);
    kv.set('commands-pending', [{ at: Date.now() - 20 * 60e3, i: { token: 'old' } }]); seen.length = 0; await c.finishPending(); assert.equal(seen.length, 0);
  } finally { globalThis.fetch = real; }
});
