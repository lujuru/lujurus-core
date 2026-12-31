import test from 'node:test';
import assert from 'node:assert/strict';
import { setUpChannels, pick, channelId, JOBS as ALL } from '../channels.mjs';
const JOBS = ALL.slice(0, 1), who = [{ id: '9', type: 0, allow: '0', deny: '1024' }];
const base = () => [{ id: '1', type: 4, name: 'Lujurus' }, { id: '2', type: 0, name: 'hq-chat', parent_id: '1', permission_overwrites: who }, { id: '3', type: 0, name: 'general', parent_id: '1' }, { id: '4', type: 2, name: 'HQ voice' }];
function setup(channels, fail = {}) {
  const calls = [], notes = [], store = {};
  const request = async (url, o) => {
    const path = url.split('/v10')[1], key = o.method + ' ' + path, body = o.body && JSON.parse(o.body);
    if (fail[o.method]) return Response.json({ message: 'no' }, { status: fail[o.method] });
    if (key === 'GET /channels/2') return Response.json({ id: '2', guild_id: '9' });
    if (key === 'GET /guilds/9/channels') return Response.json(channels);
    calls.push([key, body]);
    if (o.method === 'POST') { const c = { id: String(100 + calls.length), ...body }; channels.push(c); return Response.json(c); }
    Object.assign(channels.find(c => path.endsWith('/' + c.id)), body); return Response.json({});
  };
  const kv = { get: (k, d) => store[k] ?? d, set: (k, v) => { store[k] = structuredClone(v); } };
  return { calls, notes, fail, kv, run: (jobs = JOBS) => setUpChannels({ kv, token: 't', alertId: '2', notice: (...n) => notes.push(n), request, jobs }) };
}
test('makes TradeBot, moves only the HQ chat, and runs once', async () => {
  const ch = base(), s = setup(ch);
  assert.equal(await s.run(), true);
  assert.deepEqual(s.calls, [['POST /guilds/9/channels', { name: 'TradeBot', type: 4, permission_overwrites: who }], ['PATCH /channels/2', { parent_id: '101' }]]);
  ch[1].parent_id = '1';                                   // John moves it back by hand
  assert.equal(await s.run(), true); assert.equal(s.calls.length, 2); assert.equal(ch[1].parent_id, '1');
});
test('uses a category that already exists', async () => {
  const s = setup([...base(), { id: '7', type: 4, name: 'tradebot' }]);
  await s.run(); assert.deepEqual(s.calls, [['PATCH /channels/2', { parent_id: '7' }]]);
});
test('a missing permission is reported once, then works after it is granted', async () => {
  const s = setup(base(), { POST: 403 });
  assert.equal(await s.run(), false); await s.run();
  assert.equal(s.notes.length, 1); assert.match(s.notes[0][1], /Manage Channels/);
  s.fail.POST = 0; assert.equal(await s.run(), true);
});
test('a busy Discord is retried quietly', async () => {
  const s = setup(base(), { GET: 503 }); assert.equal(await s.run(), false); assert.equal(s.notes.length, 0);
});
test('no match or an unclear match changes nothing', async () => {
  const s = setup(base().filter(c => c.id !== '2')); await s.run(); assert.equal(s.calls.length, 0); assert.equal(s.notes.length, 1);
  const c = (id, name) => ({ id, type: 0, name });
  assert.throws(() => pick([c('5', 'hq-a'), c('6', 'hq-b')], 'hq', '2'), /More than one/);
  assert.equal(pick([c('5', 'hq-a'), c('6', '💬│hq')], 'hq', '2').id, '6');
  assert.equal(pick([c('5', 'hq'), c('2', 'hq-alerts')], 'hq', '2').id, '2');
});
test('makes the wins channel in the same category, then names it conviction', async () => {
  const ch = base(), s = setup(ch);
  assert.equal(await s.run(ALL), true); assert.equal(await s.run(ALL), true);
  const wins = ch.filter(c => c.name === 'conviction');
  assert.equal(ch.filter(c => c.type === 4).length, 2); assert.equal(wins.length, 1);
  assert.equal(wins[0].parent_id, '101'); assert.deepEqual(wins[0].permission_overwrites, who);
  assert.equal(channelId(s.kv, 'conviction'), wins[0].id); assert.equal(channelId(s.kv, 'wins'), ch.find(c => c.name === 'wins').id); assert.notEqual(channelId(s.kv, 'wins'), wins[0].id, 'a new wins channel');
  assert.deepEqual(ch.filter(c => c.parent_id === '101').map(c => c.name), ['activity', 'conviction', 'bot-commands', 'logs', 'green', 'wins']);
  // John renamed it himself first: nothing to do, and the bot finds it.
  const ch2 = [...base(), { id: '7', type: 4, name: 'TradeBot' }, { id: '8', type: 0, name: 'Conviction', parent_id: '7' }], s2 = setup(ch2); assert.equal(await s2.run(ALL.filter(j => j.id.endsWith('-conviction'))), true); assert.equal(s2.calls.length, 0); assert.equal(channelId(s2.kv, 'conviction'), '8');
});
test('finds the server owner to ping', async () => {
  const { ownerId } = await import('../channels.mjs');
  const request = async u => Response.json(u.endsWith('/channels/2') ? { guild_id: '9' } : u.endsWith('/guilds/9') ? { owner_id: '77' } : {});
  assert.equal(await ownerId({ token: 't', alertId: '2', request }), '77');
});

test('renames the HQ chat to activity and makes logs, once', async () => {
  const ch = base(), s = setup(ch), job = ALL.filter(j => j.id.endsWith('activity-logs')); ch.push({ id: '7', type: 4, name: 'TradeBot' });
  assert.equal(await s.run(job), true); assert.equal(ch[1].name, 'activity'); assert.ok(channelId(s.kv, 'logs')); assert.equal(ch.filter(c => c.name === 'logs').length, 1);
  ch[1].name = 'mine'; const n = s.calls.length; await s.run(job); assert.equal(s.calls.length, n, 'his own rename stays');
});
