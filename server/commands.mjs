// Slash commands: John asks in Discord, the desk answers with the same numbers as HQ's Trade bot page.
//   /coin        what the bot decided about any coin, from its address, and why
//   /bots        what each trade bot is doing right now, and any trouble
//   /positions   every open paper position, one card at a time, with a menu to switch and a "Why it bought" button
// Discord calls POST /discord/interactions on this server. Every call must carry Discord's signature, and only the
// server's owner gets an answer. Commands only read: nothing here can buy, sell or change a setting.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { db, kv, settings, LANES, exitRules, pairs, CHAINS, OLD_MAX_DAYS } from './desk.mjs';
import { positionCard, signed, pct, short, money } from './cards.mjs';
import { positionOut, DESK_BOTS } from './bridge.mjs';
import { cards } from './bots.mjs';
import { alertSettings, notify } from './alerts.mjs';
import { caller } from './channels.mjs';

const API = 'https://discord.com/api/v10', PATH = '/discord/interactions';
const OWNER = { type: 1, default_member_permissions: '0', contexts: [0] };
export const COMMANDS = [
  { ...OWNER, name: 'positions', description: 'Your open paper positions, live from the trade bot' },
  { ...OWNER, name: 'bots', description: 'What the Scanner, Analyst, Risk and the other bots are doing right now' },
  { ...OWNER, name: 'coin', description: 'What the bot decided about a coin, and why', options: [{ type: 3, name: 'address', description: 'The coin\'s contract address', required: true, min_length: 20, max_length: 60 }] },
];
const PRIVATE = 64;   // only the person who asked sees the answer
let publicKey = null;

/* ---------- what the messages say ---------- */
const parse = (x, d) => { try { return x ? JSON.parse(x) : d; } catch { return d; } };
const clip = (s, n) => { s = String(s ?? ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const plain = s => String(s ?? '').replace(/([\\*_~`|>#\[\]()<@])/g, '\\$1');
const laneName = id => LANES[id]?.name || id;
const dex = p => `https://dexscreener.com/${encodeURIComponent(p.chain)}/${encodeURIComponent(p.token)}`;
const link = p => ({ type: 2, style: 5, label: 'DEX Screener', url: dex(p) });
const profit = p => `${signed(p.pnl)} (${pct(p.pnlPct)})`;
const MENU = 25;   // Discord's limit for one menu

export function positionsMessage(id = null) {
  const open = db.prepare("SELECT * FROM positions WHERE status = 'open' ORDER BY opened_at DESC").all().map(positionOut);
  let p = id == null ? open[0] : open.find(x => x.id === id);
  if (!p && id != null) { const row = db.prepare('SELECT * FROM positions WHERE id = ?').get(id); if (row) p = positionOut(row); }
  if (!p) return { embeds: [{ color: 0x075abe, title: 'No open paper positions', description: 'The lanes buy when a coin passes every check.' }], components: [], attachments: [] };
  const shown = open.slice(0, MENU);
  const lines = shown.map(x => `${x.id === p.id ? '**▸ ' : ''}${plain(clip(x.symbol, 30))} ${profit(x)}${x.id === p.id ? '**' : ''} · ${laneName(x.lane)}`);
  if (open.length > MENU) lines.push(`and ${open.length - MENU} older ones on the site`);
  const rows = [];
  if (shown.length > 1 || (shown.length && shown[0].id !== p.id)) rows.push({ type: 1, components: [{ type: 3, custom_id: 'pos-pick', placeholder: 'Show another position', options: shown.map(x => ({ label: clip(x.symbol || 'coin', 90), value: String(x.id), description: clip(`${profit(x)} · ${laneName(x.lane)}`, 100), default: x.id === p.id })) }] });
  rows.push({ type: 1, components: [...(p.decision_id ? [{ type: 2, style: 1, label: 'Why it bought', custom_id: 'why:' + p.id }] : []), { type: 2, style: 2, label: 'Refresh', custom_id: 'pos:' + p.id }, link(p)] });
  return { png: positionCard(p, exitRules(p.lane, settings())), embeds: [{ color: p.pnl >= 0 ? 0x027756 : 0xbd3549, title: `${open.length} open paper position${open.length === 1 ? '' : 's'}`, description: lines.join('\n') || undefined, image: { url: 'attachment://position.png' } }], components: rows };
}

const MARK = { ok: '🟢', warn: '🟡', wait: '🟡', fail: '🔴' };
// Everything in HQ's "Why it bought" window. Discord allows 6,000 characters in all, so long steps are cut.
export function whyMessage(posId) {
  const p = db.prepare('SELECT * FROM positions WHERE id = ?').get(posId), d = p && p.decision_id && db.prepare('SELECT * FROM decisions WHERE id = ?').get(p.decision_id);
  return d ? reasoning(d, p) : say('No saved reason for this position');
}
const say = (title, description, color = 0xbd3549) => ({ embeds: [{ color, title, description }], components: [], attachments: [] });

export async function coinMessage(address) {
  const token = String(address || '').trim();
  if (!/^[A-Za-z0-9]{20,60}$/.test(token)) return say('That is not a coin address', 'Copy the contract address from DEX Screener or Fomo.');
  // Solana addresses are case-sensitive; the 0x ones are not.
  const same = token.startsWith('0x') ? 'lower(token) = lower(?)' : 'token = ?';
  const all = db.prepare(`SELECT COUNT(*) n, MIN(at) first, MAX(score) best, SUM(verdict = 'BUY') buys FROM decisions WHERE ${same}`).get(token);
  if (!all.n) {
    // Coins that fail the basics leave no decision, so say what the pool noted and what the rules make of it now.
    const seen = db.prepare(`SELECT symbol, first_seen, checked_at, note FROM candidates WHERE ${same}`).get(token);
    if (seen && seen.checked_at) return say(`${plain(seen.symbol) || 'This coin'} was refused at the basics`, `${plain(seen.note)}.\nChecked <t:${Math.floor(seen.checked_at / 1000)}:R>.`);
    if (seen) return say(`${plain(seen.symbol) || 'This coin'} is waiting to be checked`, `The Scanner found it <t:${Math.floor(seen.first_seen / 1000)}:R>.`, 0x075abe);
    return unseen(token);
  }
  // The latest buy signal if there was one, otherwise the closest it came.
  const d = db.prepare(`SELECT * FROM decisions WHERE ${same} ORDER BY verdict = 'BUY' DESC, score DESC, at DESC LIMIT 1`).get(token);
  const m = reasoning(d);
  m.embeds[0].description = `Checked ${all.n} time${all.n === 1 ? '' : 's'} since <t:${Math.floor(all.first / 1000)}:D>, ${all.buys || 0} buy signal${all.buys === 1 ? '' : 's'}. Showing ${d.verdict === 'BUY' ? 'a buy signal' : 'its best score'}.\n` + m.embeds[0].description;
  return m;
}

async function unseen(token) {
  const s = settings(), title = 'The bot has no decision saved for this coin', lost = 'The Scanner never picked it up, or refused it at the basics and has since dropped it.';
  let p = null;
  for (const chain of token.startsWith('0x') ? Object.keys(CHAINS).filter(c => c !== 'solana') : ['solana']) { try { p = (await pairs(chain, [token], null)).values().next().value; } catch { /* the price source did not answer */ } if (p) break; }
  if (!p) return say(title, lost);
  const days = p.pairCreatedAt ? (Date.now() - p.pairCreatedAt) / 864e5 : null, limit = s.maxAgeHours / 24, cap = p.marketCap || p.fdv, why = [];
  if (!s.chains.includes(p.chainId)) why.push(`the bot does not trade on ${CHAINS[p.chainId]?.label || p.chainId}`);
  if (days > OLD_MAX_DAYS) why.push(`it is over ${OLD_MAX_DAYS} days old`); else if (days > limit) why.push(`it is past Main's ${+limit.toFixed(1)}-day limit, so only Revival can buy it, and only while it is waking up`);
  if ((p.liquidity?.usd || 0) < s.minLiquidity) why.push('its liquidity is under your minimum');
  if (cap > s.maxMcap) why.push('its market cap is over your maximum'); else if (cap < s.minMcap) why.push('its market cap is under your minimum');
  const m = say(title, `${lost}\n\n**${plain(p.baseToken.symbol)} right now:** pool ${days == null ? 'age unknown' : days < 1 ? Math.round(days * 24) + ' hours old' : days.toFixed(1) + ' days old'}, cap ${short(cap)}, liquidity ${short(p.liquidity?.usd)}.\n${why.length ? 'Under your rules: ' + why.join('; ') + '.' : 'It passes the size and age rules today.'}`);
  m.components = [{ type: 1, components: [link({ chain: p.chainId, token })] }];
  return m;
}

const ago = t => t ? `<t:${Math.floor(t / 1000)}:R>` : 'not yet';
// Same rule as HQ's pipeline: quiet for 10 minutes is down, an error in the last 10 minutes is a warning.
const state = (b, now) => b.paused ? ['⏸️', 'Paused'] : !b.lastBeat || now - b.lastBeat > 600e3 ? ['🔴', 'Not responding'] : b.lastError && now - b.lastError.at < 600e3 ? ['🟡', 'Had an error'] : ['🟢', 'Running'];
export async function botsMessage(id = null, now = Date.now()) {
  const list = (await cards()).filter(b => DESK_BOTS.includes(b.id)).sort((a, b) => DESK_BOTS.indexOf(a.id) - DESK_BOTS.indexOf(b.id));
  if (!list.length) return say('The bots are still starting', 'Try again in a minute.');
  const one = list.find(b => b.id === id), bad = list.filter(b => !b.paused && state(b, now)[1] !== 'Running').length;
  const embed = one ? { title: `${state(one, now)[0]} ${one.name}: ${state(one, now)[1]}`, description: clip(plain(one.does), 500), fields: [
    { name: 'Doing now', value: clip(plain(one.task), 300) || '--' }, { name: 'Last sign of life', value: ago(one.lastBeat), inline: true }, { name: 'Rounds, 24 h', value: String(one.runs24h), inline: true }, { name: 'Errors, 24 h', value: String(one.errors24h), inline: true },
    ...(one.lastError ? [{ name: 'Last error', value: `${clip(plain(one.lastError.message), 300)} (${ago(one.lastError.at)})` }] : [])] }
    : { title: bad ? `${bad} of ${list.length} bots need a look` : `All ${list.length} trade bots are ${list.some(b => b.paused) ? 'running or paused' : 'running'}`, fields: list.map(b => ({ name: `${state(b, now)[0]} ${b.name}`, value: `${clip(plain(b.task), 160) || '--'}\n${ago(b.lastBeat)}` })) };
  return { embeds: [{ color: bad ? 0xbd3549 : 0x027756, ...embed }], attachments: [], components: [
    { type: 1, components: [{ type: 3, custom_id: 'bot-pick', placeholder: 'Look at one bot', options: [{ label: 'All bots', value: 'all', default: !one }, ...list.map(b => ({ label: b.name, value: b.id, description: state(b, now)[1], default: b.id === id }))] }] },
    { type: 1, components: [{ type: 2, style: 2, label: 'Refresh', custom_id: 'bot:' + (one ? id : 'all') }] }] };
}

function reasoning(d, p = null) {
  const buy = p && db.prepare("SELECT reason FROM fills WHERE position_id = ? AND side = 'buy' ORDER BY id LIMIT 1").get(p.id);
  const lane = p?.lane === 'random' ? 'Picked at random from coins that passed safety, to compare with the bot\'s real picks.' : '';
  const fields = !p ? [] : [{ name: `${laneName(p.lane)} lane`, value: clip([lane, buy?.reason && plain(buy.reason) + '.'].filter(Boolean).join('\n') || '--', 500) }];
  parse(d.steps, []).forEach((s, i) => {
    let value = clip(plain(s.text), 420) || '--';
    for (const l of (s.links || []).slice(0, 3)) { const a = `\n[${plain(clip(l.title, 70))}](${l.url})`; if (/^https?:\/\/[^\s()]+$/.test(l.url) && value.length + a.length <= 900) value += a; }
    fields.push({ name: `${MARK[s.state] || '⚪'} ${i + 1}. ${clip(s.name, 60)}`, value });
  });
  const lanes = Object.entries(parse(d.lanes, {}) || {});
  if (lanes.length) fields.push({ name: 'Lanes and Risk', value: clip(lanes.map(([k, v]) => `**${laneName(k)}** ${plain(v)}`).join('\n'), 600) });
  const move = v => v == null ? '--' : pct(v * 100);
  const after = [['15 min', d.out_15m], ['1 hour', d.out_1h], ['4 hours', d.out_4h], ['Best', d.peak_4h != null ? d.peak_4h - 1 : null], ['Worst', d.trough_4h != null ? d.trough_4h - 1 : null]];
  const ending = !d.done ? 'The Brain is still following this coin (4 hours in total).' : d.label === 1 ? 'It reached your take-profit level before your stop.' : d.label === 0 ? 'It hit your stop level before your target.' : 'It hit neither level within 4 hours.';
  fields.push({ name: 'What happened next', value: after.map(([l, v]) => `${l} **${move(v)}**`).join(' · ') + '\n' + ending });
  const trades = db.prepare('SELECT * FROM positions WHERE decision_id = ? ORDER BY id LIMIT 8').all(d.id).map(positionOut);
  if (trades.length) fields.push({ name: 'Trades from this decision', value: clip(trades.map(t => `${laneName(t.lane)}: ${money(t.cost_usd)} → ${profit(t)} · ${t.status === 'open' ? 'still open' : t.exitText}`).join('\n'), 600) });
  const brain = d.brain_adj ? ` (${d.base_score} ${d.brain_adj > 0 ? '+' : '−'} ${Math.abs(d.brain_adj).toFixed(1)} from the Brain)` : '';
  const embed = { color: 0x075abe, title: clip(`${plain(d.symbol)} · ${d.verdict}`, 200), description: `Checked <t:${Math.floor(d.at / 1000)}:f> · score ${d.score}${brain} · cap ${short(d.mcap)}`, fields };
  const size = () => embed.title.length + embed.description.length + fields.reduce((n, f) => n + f.name.length + f.value.length, 0);
  for (let max = 380; size() > 5900 && max > 60; max -= 40) for (const f of fields) f.value = clip(f.value, max);
  return { embeds: [embed], components: [{ type: 1, components: [link(d)] }], attachments: [] };
}

/* ---------- Discord calls in ---------- */
export function signedByDiscord(key, signature, timestamp, raw, now = Date.now()) {
  try {
    if (!key || !/^[0-9a-f]{128}$/i.test(signature) || !(Math.abs(now / 1000 - +timestamp) < 300)) return false;
    const pub = crypto.createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(key, 'hex')]), format: 'der', type: 'spki' });
    return crypto.verify(null, Buffer.concat([Buffer.from(String(timestamp)), raw]), pub, Buffer.from(signature, 'hex'));
  } catch { return false; }
}

// What to answer at once, and the message to fill in after (Discord wants the first answer within 3 seconds).
export function answer(i, owner = kv.get('ping-user', null)) {
  if (i.type === 1) return { now: { type: 1 } };
  const no = content => ({ now: { type: 4, data: { content, flags: PRIVATE } } });
  const user = i.member?.user?.id || i.user?.id;
  if (!owner) return no('The bot is still starting. Try again in a minute.');
  if (user !== owner) return no('Only the owner of this server can use this.');
  if (i.type === 2 && i.data?.name === 'positions') return { now: { type: 5 }, then: () => positionsMessage() };
  if (i.type === 2 && i.data?.name === 'bots') return { now: { type: 5 }, then: () => botsMessage() };
  if (i.type === 2 && i.data?.name === 'coin') return { now: { type: 5 }, then: () => coinMessage(i.data.options?.[0]?.value) };
  if (i.type === 3) {
    const [what, id] = String(i.data?.custom_id).split(':');
    if (what === 'pos-pick') return { now: { type: 6 }, then: () => positionsMessage(+i.data.values?.[0]) };
    if (what === 'pos') return { now: { type: 6 }, then: () => positionsMessage(+id) };
    if (what === 'bot-pick') return { now: { type: 6 }, then: () => botsMessage(i.data.values?.[0]) };
    if (what === 'bot') return { now: { type: 6 }, then: () => botsMessage(id) };
    if (what === 'why') return { now: { type: 5, data: { flags: PRIVATE } }, then: () => whyMessage(+id) };
  }
  return no('That button or command is no longer in use.');
}

// Discord turns away calls without a proper bot User-Agent.
const HEADERS = { 'User-Agent': 'DiscordBot (https://github.com/lujuru/lujurus-core, 1.0)' };
const wait = ms => new Promise(r => setTimeout(r, ms));
async function fill(i, message, tries = 4) {
  const { png, ...body } = message, json = JSON.stringify({ ...body, allowed_mentions: { parse: [] }, attachments: png ? [{ id: 0, filename: 'position.png' }] : [] });
  for (let n = 1; ; n++) {
    let send = json, headers = { ...HEADERS, 'Content-Type': 'application/json' };
    if (png) { send = new FormData(); send.append('payload_json', json); send.append('files[0]', new Blob([png], { type: 'image/png' }), 'position.png'); headers = HEADERS; }
    let error, again = true, pause = 500 * 2 ** n;
    try {
      const r = await fetch(`${API}/webhooks/${i.application_id}/${i.token}/messages/@original`, { method: 'PATCH', headers, body: send, signal: AbortSignal.timeout(15000) });
      if (r.ok) return;
      const text = await r.text().catch(() => '');
      error = new Error(`Discord said ${r.status} ${clip(text, 200)}`);
      // 404: Discord has not registered the first answer yet. 429: asked to wait.
      again = r.status === 404 || r.status === 429 || r.status >= 500;
      if (r.status === 429) pause = Math.min(10e3, (+parse(text, {})?.retry_after || 1) * 1000 + 200);
    } catch (e) { error = new Error('Discord did not answer: ' + (e.cause?.code || e.message)); }
    if (!again || n >= tries) throw error;
    await wait(pause);
  }
}
const noPicture = ({ png, ...m }) => ({ ...m, embeds: m.embeds?.map(({ image, ...e }) => e) });

// Unfinished answers are written down first, so one cut off by a restart is finished after it. Discord allows 15 minutes.
const FRESH = 14 * 60e3, pending = () => kv.get('commands-pending', []).filter(x => Date.now() - x.at < FRESH);
const forget = i => kv.set('commands-pending', pending().filter(x => x.i.token !== i.token));
async function finish(i) {
  const { now, then } = answer(i);
  if (!then) return forget(i);
  let problem = null;
  try {
    const m = await then();
    try { await fill(i, m); }
    catch (e) { problem = e; if (m.png) await fill(i, noPicture(m)); else throw e; }
  } catch (e) {
    problem = e;
    // A failed button keeps the message it was on; a failed command says so.
    if (now.type === 5) await fill(i, { content: 'The trade bot could not load that. Try again in a minute.' }, 1).catch(() => {});
  }
  forget(i);
  if (problem) { console.error('command failed:', problem.message); notify('🔴 A command had trouble', clip(plain(problem.message), 500)); }
}
export const finishPending = () => Promise.all(pending().map(x => finish(x.i)));

let slowTold = 0;
export async function interactions(req, res) {
  const send = (code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (req.method !== 'POST') return send(405, { error: 'POST only' });
  const parts = []; let size = 0;
  for await (const c of req) { parts.push(c); if ((size += c.length) > 262144) return send(413, { error: 'Too large' }); }
  const raw = Buffer.concat(parts);
  publicKey ||= kv.get('discord-key', null);   // kept from the last run, so commands work right after a restart
  if (!signedByDiscord(publicKey, req.headers['x-signature-ed25519'], req.headers['x-signature-timestamp'], raw)) return send(401, { error: 'Bad signature' });
  let i; try { i = JSON.parse(raw); } catch { return send(400, { error: 'Bad JSON' }); }
  const { now, then } = answer(i);
  if (then) kv.set('commands-pending', [...pending(), { at: Date.now(), i: { type: i.type, token: i.token, application_id: i.application_id, data: i.data, member: { user: { id: i.member?.user?.id || i.user?.id } } } }].slice(-20));
  send(200, now);
  // Discord gives up after 3 seconds. Its clock is in the signature, so a late answer can be measured and reported.
  const late = Date.now() / 1000 - +req.headers['x-signature-timestamp'];
  if (late > 2.5) { console.error('slow command answer:', late.toFixed(1), 's'); if (Date.now() - slowTold > 30 * 60e3) { slowTold = Date.now(); notify('🔴 The server is answering slowly', `A command took about ${Math.round(late)} seconds to reach an answer. Discord allows 3.`); } }
  if (then) { await wait(250); await finish(i); }
}

/* ---------- telling Discord about the commands ---------- */
export async function register({ token, alertId, url, request, onKey = k => { publicKey = k; kv.set('discord-key', k); } }) {
  const call = caller(token, request, 'Discord refused access');
  const app = await call('GET', '/applications/@me');
  onKey(app.verify_key);
  const { guild_id: guild } = await call('GET', '/channels/' + alertId);
  const list = `/applications/${app.id}/guilds/${guild}/commands`;
  if (app.interactions_endpoint_url !== url) {
    // Do not take over commands that something else already answers.
    let others;
    try { others = [...await call('GET', `/applications/${app.id}/commands`), ...await call('GET', list)].filter(c => !COMMANDS.some(x => x.name === c.name)); } catch (e) { if (e.transient) throw e; others = []; }
    if (app.interactions_endpoint_url || others.length) throw new Error('This bot already has commands that something else answers, so none were changed.');
    await call('PATCH', '/applications/@me', { interactions_endpoint_url: url });
  }
  for (const c of COMMANDS) {
    try { await call('POST', list, c); }
    catch (e) { throw e.status === 403 ? new Error(`Open this link once so the bot may add commands: https://discord.com/oauth2/authorize?client_id=${app.id}&scope=applications.commands`) : e; }
  }
}

export function startCommands() {
  const token = process.env.DISCORD_TOKEN;
  if (!token) return;
  let told = null;
  const go = async () => {
    try {
      const host = process.env.PUBLIC_HOST || fs.readFileSync('/srv/lujurus/hostname', 'utf8').trim();
      await register({ token, alertId: alertSettings().channelId, url: `https://${host}${PATH}` });
      console.log('commands ready');
    } catch (e) {
      console.error('commands', e.message);
      if (!e.transient && e.name !== 'TimeoutError' && e.name !== 'TypeError' && told !== e.message) { told = e.message; notify('🔴 Commands are not set up yet', `${e.message}\nIt tries again every 10 minutes.`); }
      setTimeout(go, told === e.message ? 10 * 60e3 : 60e3).unref();
    }
  };
  setTimeout(go, 2e3).unref();
  setTimeout(() => finishPending().catch(e => console.error('commands', e.message)), 5e3).unref();
}
