// Channel setup: makes categories and channels in John's Discord server with the bot he already runs, when he asks.
// To make more, add a job with a new id to JOBS. Each job runs once, then John's own changes in Discord win.
// It only adds and moves, and renames where a job says so. It never deletes, and a moved channel keeps its own permissions.
// New categories and channels copy the alert channel's permissions, so the same people can see them.
// This repo is public: do not put a private channel name here without asking John.
const API = 'https://discord.com/api/v10';
const TEXT = 0, CATEGORY = 4, NEWS = 5;

// rename: old name to new name, only while the channel still has the old name.
// category: found by name or created. move: a word in the name of one existing text channel. create: new text channels.
export const JOBS = [
  { id: '2026-12-28-tradebot', category: 'TradeBot', move: ['hq'], create: [] },
  { id: '2026-12-28-wins', category: 'TradeBot', move: [], create: ['wins'] },   // alerts.mjs posts winning trades here
  { id: '2026-12-28-commands', category: 'TradeBot', move: [], create: ['bot-commands'] },   // a place to use the slash commands
  { id: '2026-12-28-activity-logs', category: 'TradeBot', move: [], create: ['logs'], rename: { hq: 'activity' } },   // trades stay in activity; reports and notices go to logs
  { id: '2026-12-31-green', category: 'TradeBot', move: [], create: ['green'] },   // only coins that are in profit (greenRound in alerts.mjs)
  { id: '2026-12-31-conviction', category: 'TradeBot', move: [], create: [], rename: { wins: 'conviction' } },   // only coins the bot believes in, winning or losing
  { id: '2026-12-31-wins-again', category: 'TradeBot', move: [], create: ['wins'] },   // every win, and the open positions each half hour
];

const same = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
const words = name => String(name).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

// The one channel John means, or an error. Guessing could move the wrong channel.
export function pick(channels, word, alertId) {
  const hits = channels.filter(c => (c.type === TEXT || c.type === NEWS) && words(c.name).includes(word));
  const exact = hits.filter(c => [word, word + '-chat'].includes(words(c.name).join('-')));
  const one = hits.find(c => c.id === alertId) || (exact.length === 1 ? exact[0] : hits.length === 1 ? hits[0] : null);
  if (one) return one;
  throw new Error(hits.length ? `More than one channel has "${word}" in its name, so none was moved.` : `No text channel has "${word}" in its name.`);
}

export function caller(token, request = fetch, forbidden = 'The bot needs the Manage Channels permission, and must be able to see the channel.') {
  return async (method, path, body) => {
    const r = await request(API + path, { method, headers: { Authorization: 'Bot ' + token, 'User-Agent': 'DiscordBot (lujurus-core, 1.0)', 'Content-Type': 'application/json' }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(15000) });
    const j = await r.json().catch(() => ({}));
    if (r.ok) return j;
    if (r.status === 429 || r.status >= 500) throw Object.assign(new Error('Discord is busy.'), { transient: true });
    throw Object.assign(new Error(r.status === 403 ? forbidden : `Discord said ${r.status}${j.message ? ': ' + j.message : ''}`), { status: r.status });
  };
}

// The user id of whoever owns the server the alert channel is in: John, so buys can ping him.
export async function ownerId({ token, alertId, request }) {
  const call = caller(token, request);
  const { guild_id } = await call('GET', '/channels/' + alertId);
  return (await call('GET', '/guilds/' + guild_id)).owner_id;
}

export async function runJob(job, { token, alertId, request }) {
  const call = caller(token, request);
  const { guild_id: guild } = await call('GET', '/channels/' + alertId);
  if (!guild) throw new Error('The alert channel is not in a server.');
  const channels = await call('GET', `/guilds/${guild}/channels`);
  // Find every channel to move first, so a wrong name changes nothing.
  const permission_overwrites = (channels.find(c => c.id === alertId)?.permission_overwrites || []).map(({ id, type, allow, deny }) => ({ id, type, allow, deny }));
  const named = to => channels.find(c => c.type === TEXT && same(c.name, to) && (c.id === alertId || channels.some(g => g.id === c.parent_id && same(g.name, job.category))));   // already has the new name
  const renaming = Object.entries(job.rename || {}).filter(([, to]) => !named(to)).map(([from, to]) => [pick(channels, from, alertId), to]);
  const moving = job.move.map(w => pick(channels, w, alertId));
  const category = channels.find(c => c.type === CATEGORY && same(c.name, job.category)) || await call('POST', `/guilds/${guild}/channels`, { name: job.category, type: CATEGORY, permission_overwrites });
  for (const c of moving) if (c.parent_id !== category.id) await call('PATCH', '/channels/' + c.id, { parent_id: category.id });
  for (const [c, name] of renaming) await call('PATCH', '/channels/' + c.id, { name });
  const made = Object.fromEntries(Object.values(job.rename || {}).map(to => [to, (renaming.find(([, n]) => n === to)?.[0] || named(to)).id]));
  for (const name of job.create) {
    const c = channels.find(c => c.type === TEXT && c.parent_id === category.id && same(c.name, name)) || await call('POST', `/guilds/${guild}/channels`, { name, type: TEXT, parent_id: category.id, permission_overwrites });
    made[name] = c.id;
  }
  return made;
}

// The id of a channel a finished job made, or null. The newest job counts: the first wins channel is now called conviction.
export const channelId = (kv, name) => Object.values(kv.get('channel-jobs', {})).map(j => j.channels?.[name]).reverse().find(Boolean) || null;

// Retries every 10 minutes until a job works, and says once in the alert channel why it has not.
export async function setUpChannels({ kv, token, alertId, notice, jobs = JOBS, request }) {
  const state = kv.get('channel-jobs', {});
  for (const job of jobs) {
    if (state[job.id]?.done) continue;
    try { const channels = await runJob(job, { token, alertId, request }); state[job.id] = { done: Date.now(), channels }; console.log('channel setup done:', job.id); }
    catch (e) {
      console.error('channel setup', job.id, e.message);
      if (!e.transient && e.name !== 'TimeoutError' && e.name !== 'TypeError' && state[job.id]?.error !== e.message) {
        state[job.id] = { error: e.message };
        notice(`${job.category} channel setup is waiting`, `${e.message} It tries again every 10 minutes.`);
      }
    }
    kv.set('channel-jobs', state);
  }
  return jobs.every(j => state[j.id]?.done);
}
