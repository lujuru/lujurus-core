// Slash commands, answered with picture cards in HQ's look that everyone in the server can see.
//   /research    any coin: score, rug check, holders, volume (lookup.mjs). Anyone may use it. Nothing to do with the trade bot.
//   /positions   open paper positions, one card at a time, with a menu to switch and a "Why it bought" button
//   /coin        what the trade bot decided about a coin, and why
//   /bots        what each trade bot is doing right now, and any trouble
//   /sold        what coins did after the desk sold them (aftermath.mjs)
// Discord calls POST /discord/interactions on this server, and every call must carry Discord's signature.
// Commands only read: nothing here can buy, sell or change a setting.
import { asFile } from './pictures.mjs';
import { drawn } from './drawing.mjs';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { db, kv, settings, laneStats, LANES, pairs, CHAINS, wakingUp, etStamp, parse } from './desk.mjs';
import { barOf, positionCard, coinLabel, sheet, colors as C, sinceText, signed, pct, short, money, coins } from './cards.mjs';
import { positionOut, DESK_BOTS } from './bridge.mjs';
import { bot, cards } from './bots.mjs';
import { buying, buyingBlocks, buyingText } from './buying.mjs';
import { alertSettings, notify, copyButton } from './alerts.mjs';
import { look, coinLogo, researchCards, researchLinks, netName, NETWORKS, PAGES } from './lookup.mjs';
import { normalize } from './token-check.mjs';
import { findings, soldCards } from './aftermath.mjs';
import { selling, untried } from './study.mjs';
import { caller } from './channels.mjs';

const API = 'https://discord.com/api/v10', PATH = '/discord/interactions';
const OWNER = { type: 1, default_member_permissions: '0', contexts: [0] };
const ADDRESS = { type: 3, name: 'address', description: 'The coin\'s contract address', required: true, min_length: 20, max_length: 60 };
export const COMMANDS = [
  { ...OWNER, name: 'positions', description: 'Open paper positions, live from the trade bot' },
  { ...OWNER, name: 'bots', description: 'What the Scanner, Analyst, Risk and the other bots are doing right now' },
  { ...OWNER, name: 'coin', description: 'What the trade bot decided about a coin, and why', options: [ADDRESS] },
  { ...OWNER, name: 'sold', description: 'What coins did after the trade bot sold them' },
  { type: 1, contexts: [0], default_member_permissions: null, name: 'research', description: 'Check any coin: score, rug check, holders and volume', options: [
    { ...ADDRESS, required: false, max_length: 300, description: 'Contract address or DEX Screener link. Leave empty to get a form.' },
    { type: 3, name: 'network', description: 'Leave empty to detect it', required: false, choices: NETWORKS.map(([value, name]) => ({ name, value })) }] },
];
const PRIVATE = 64;   // only the person who asked sees the answer: refusals, and the address to copy
let publicKey = null, me = null;

/* ---------- what the messages say ----------
   Every answer is { files: pictures, alt: the same in a few words, components }. */
const clip = (s, n) => { s = String(s ?? ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const laneName = id => LANES[id]?.name || (id ? id[0].toUpperCase() + id.slice(1) : '');
const row = (...components) => ({ type: 1, components });
const link = (label, url) => ({ type: 2, style: 5, label: clip(label, 80), url });
const button = (label, custom_id, style = 2) => ({ type: 2, style, label, custom_id });
const dex = p => link('DEX Screener', `https://dexscreener.com/${encodeURIComponent(p.chain)}/${encodeURIComponent(p.token)}`);
const profit = p => `${signed(p.pnl)} (${pct(p.pnlPct)})`;
const tone = n => n > 0 ? C.up : n < 0 ? C.down : C.ink2;
const say = (title, text, extra = {}) => ({ files: sheet({ kicker: 'Paper desk', title, blocks: [text && { text }], ...extra }), alt: `${title}. ${text || ''}`, components: [] });
const MENU = 25;   // Discord's limit for one menu

// The same card with the coin's picture on it.
export async function positionsReply(id = null) {
  const p = db.prepare(id == null ? "SELECT chain, token FROM positions WHERE status = 'open' ORDER BY opened_at DESC" : 'SELECT chain, token FROM positions WHERE id = ?').get(...(id == null ? [] : [id]));
  return positionsMessage(id, p ? await coinLogo(p.chain, p.token) : null);
}
export function positionsMessage(id = null, logo = null) {
  const open = db.prepare("SELECT * FROM positions WHERE status = 'open' ORDER BY opened_at DESC").all().map(positionOut);
  let p = id == null ? open[0] : open.find(x => x.id === id);
  if (!p && id != null) { const r = db.prepare('SELECT * FROM positions WHERE id = ?').get(id); if (r) p = positionOut(r); }
  if (!p) return say('No open paper positions', 'The bot buys when a coin passes every check.');
  const shown = open.slice(0, MENU), list = open.slice(0, 10), rows = [];
  if (shown.length > 1 || (shown.length && shown[0].id !== p.id)) rows.push(row({ type: 3, custom_id: 'pos-pick', placeholder: 'Show another position', options: shown.map(x => ({ label: clip(x.symbol || 'coin', 90), value: String(x.id), description: clip(profit(x), 100), default: x.id === p.id })) }));
  rows.push(row(...(p.decision_id ? [button('Why it bought', 'why:' + p.id, 1)] : []), copyButton(p.token), button('History', 'hist:' + p.id), button('Refresh', 'pos:' + p.id), dex(p)));
  const all = open.length > 1 ? sheet({ kicker: 'Paper desk', title: `${open.length} open positions`, side: signed(open.reduce((n, x) => n + x.pnl, 0)), sideColor: tone(open.reduce((n, x) => n + x.pnl, 0)), foot: 'Simulated paper trades', blocks: [
    { rows: list.map(x => [coinLabel(x), profit(x), tone(x.pnl)]) }, open.length > list.length && { text: `and ${open.length - list.length} more in the menu${open.length > MENU ? ' and on the site' : ''}`, font: 'sans16' }] }) : [];
  return { files: [positionCard(p, { logo, record: laneStats(p.lane) }), all].flat(), alt: `${p.symbol}: ${profit(p)}. ${open.length} open.`, components: rows };
}

// Every buy and sell of one position, newest first, like Fomo's transactions list.
export function historyMessage(posId) {
  const r = db.prepare('SELECT * FROM positions WHERE id = ?').get(posId); if (!r) return say('That position is gone');
  const p = positionOut(r), open = p.status === 'open', fills = db.prepare('SELECT * FROM fills WHERE position_id = ? ORDER BY at DESC, id DESC').all(p.id), name = coinLabel(p);
  const cap = x => p.entry_mcap > 0 && p.entry_price > 0 && x > 0 ? short(p.entry_mcap * x / p.entry_price) + ' MC' : x > 0 ? '$' + x.toPrecision(4) : 'unknown price';
  const when = t => { const d = new Date(t), z = o => d.toLocaleString('en-US', { timeZone: 'America/New_York', ...o }); return `${z({ month: 'short', day: 'numeric' })} at ${z({ hour: 'numeric', minute: '2-digit' })}`; };
  const trades = fills.slice(0, 25).map(f => ({ side: f.side, usd: f.usd, when: when(f.at), note: `${coins(f.qty)} at ${cap(f.fill_price)}` }));
  return { files: sheet({ kicker: 'Paper desk · history', title: name, side: signed(p.pnl), sideColor: tone(p.pnl), sub: `${open ? 'Still open' : 'Sold'} · ${pct(p.pnlPct)}. Times are Eastern.`, foot: 'Simulated paper trades', blocks: [
    { facts: [[open ? 'Worth now' : 'Got back', money(open ? p.value + p.proceeds_usd : p.proceeds_usd)], ['Invested', money(p.cost_usd)], ['Avg. entry', cap(p.entry_price)], [open ? 'Coins held' : 'Coins bought', coins(open ? p.remaining : p.qty)]] },
    { head: `Transactions (${fills.length})` }, trades.length ? { trades } : { text: 'No saved transactions for this one.', font: 'sans16' }] }),
    alt: clip(`${p.symbol}: ${fills.length} transactions. ${trades.map(t => `${t.side === 'buy' ? 'Buy' : 'Sell'} ${money(t.usd)}, ${t.when}, ${t.note}`).join('; ')}`, 1000), components: [row(copyButton(p.token), dex(p))] };
}

export function whyMessage(posId) {
  const p = db.prepare('SELECT * FROM positions WHERE id = ?').get(posId), d = p && p.decision_id && db.prepare('SELECT * FROM decisions WHERE id = ?').get(p.decision_id);
  return d ? reasoning(d, p) : say('No saved reason for this position');
}

export async function coinMessage(address) {
  const token = String(address || '').trim();
  if (!/^[A-Za-z0-9]{20,60}$/.test(token)) return say('That is not a coin address', 'Copy the contract address from DEX Screener or Fomo.');
  // Solana addresses are case-sensitive; the 0x ones are not.
  const same = token.startsWith('0x') ? 'lower(token) = lower(?)' : 'token = ?';
  const all = db.prepare(`SELECT COUNT(*) n, MIN(at) first, MAX(score) best, SUM(verdict = 'BUY') buys FROM decisions WHERE ${same}`).get(token);
  if (!all.n) {
    // Coins that fail the basics leave no decision, so say what the pool noted and what the rules make of it now.
    const seen = db.prepare(`SELECT symbol, first_seen, checked_at, note FROM candidates WHERE ${same}`).get(token);
    if (seen && seen.checked_at) return say(`${seen.symbol || 'This coin'} was refused at the basics`, `${seen.note}. Checked ${ago(seen.checked_at)}.`);
    if (seen) return say(`${seen.symbol || 'This coin'} is waiting to be checked`, `The Scanner found it ${ago(seen.first_seen)}.`);
    return unseen(token);
  }
  // The latest buy signal if there was one, otherwise the closest it came.
  const d = db.prepare(`SELECT * FROM decisions WHERE ${same} ORDER BY verdict = 'BUY' DESC, score DESC, at DESC LIMIT 1`).get(token);
  return reasoning(d, null, `Checked ${all.n} time${all.n === 1 ? '' : 's'} since ${etStamp(all.first)}, ${all.buys || 0} buy signal${all.buys === 1 ? '' : 's'}. Showing ${d.verdict === 'BUY' ? 'a buy signal' : 'its best score'}.`);
}

async function unseen(token) {
  const s = settings(), title = 'The bot has no decision saved for this coin', lost = 'The Scanner never picked it up, or refused it at the basics and has since dropped it.';
  let p = null;
  for (const chain of token.startsWith('0x') ? Object.keys(CHAINS).filter(c => c !== 'solana') : ['solana']) { try { p = (await pairs(chain, [token], null)).values().next().value; } catch { /* the price source did not answer */ } if (p) break; }
  if (!p) return say(title, lost);
  const days = p.pairCreatedAt ? (Date.now() - p.pairCreatedAt) / 864e5 : null, limit = s.maxAgeHours / 24, cap = p.marketCap || p.fdv, why = [];
  if (!s.chains.includes(p.chainId)) why.push(`the bot does not trade on ${CHAINS[p.chainId]?.label || p.chainId}`);
  if (days > limit && !wakingUp({ liq: p.liquidity?.usd, vol: p.volume, tx: p.txns, pc: p.priceChange })) why.push(`a coin over ${+limit.toFixed(1)} days old must be moving right now, and it is not`);
  if ((p.liquidity?.usd || 0) < s.minLiquidity) why.push('its liquidity is under your minimum');
  if (cap > s.maxMcap) why.push('its market cap is over your maximum'); else if (cap < s.minMcap) why.push('its market cap is under your minimum');
  const age = days == null ? 'unknown' : days < 1 ? Math.round(days * 24) + ' hours' : days.toFixed(1) + ' days', rule = why.length ? 'Under your rules: ' + why.join('; ') + '.' : 'It passes the size and age rules today.';
  return { ...say(title, lost, { kicker: p.baseToken.symbol, blocks: [{ text: lost }, { cols: 3, facts: [['Pool age', age], ['Market cap', short(cap)], ['Liquidity', short(p.liquidity?.usd)]] }, { text: rule }] }),
    alt: `${title}. ${p.baseToken.symbol}: pool ${age} old, cap ${short(cap)}. ${rule}`, components: [row(copyButton(token), button('Research this coin', `r:report:${p.chainId}:${token}`), dex({ chain: p.chainId, token }))] };
}

const ago = t => t ? sinceText(Date.now() - t) + ' ago' : 'not yet';
// These answers are public in the server: no addresses, links or long ids from an error message.
const safe = (s, n) => clip(String(s ?? '').replace(/https?:\/\/\S+/g, 'a website').replace(/\b\d{1,3}(\.\d{1,3}){3}\b/g, 'an address').replace(/\d{15,}/g, 'an id').replace(/channel …\d+/g, 'the channel'), n);
// Same rule as HQ's pipeline: quiet for 10 minutes is down, an error in the last 10 minutes is a warning.
const state = (b, now) => b.paused ? ['Paused', C.ink3] : !b.lastBeat || now - b.lastBeat > 600e3 ? ['Not responding', C.down] : b.lastError && now - b.lastError.at < 600e3 ? ['Had an error', '#b07a00'] : ['Running', C.up];
export async function botsMessage(id = null, now = Date.now()) {
  const list = (await cards()).filter(b => DESK_BOTS.includes(b.id)).sort((a, b) => DESK_BOTS.indexOf(a.id) - DESK_BOTS.indexOf(b.id));
  if (!list.length) return say('The bots are still starting', 'Try again in a minute.');
  const one = list.find(b => b.id === id), bad = list.filter(b => !b.paused && state(b, now)[0] !== 'Running').length;
  const title = one ? one.name : bad ? `${bad} of ${list.length} bots need a look` : `All ${list.length} trade bots are ${list.some(b => b.paused) ? 'running or paused' : 'running'}`;
  const desk = one ? null : buying(now);
  const files = one ? sheet({ kicker: 'Trade bots', title, side: state(one, now)[0], sideColor: state(one, now)[1], sub: safe(one.does, 300), at: now, blocks: [
    { head: 'Doing now' }, { text: safe(one.task, 300) || '--' }, { cols: 3, facts: [['Last sign of life', ago(one.lastBeat)], ['Rounds, 24 h', String(one.runs24h ?? '--')], ['Errors, 24 h', String(one.errors24h ?? '--')]] },
    one.lastError && { head: 'Last error' }, one.lastError && { text: `${safe(one.lastError.message, 300)} (${ago(one.lastError.at)})`, font: 'sans16' }] })
    : sheet({ kicker: 'Trade bots', title, at: now, blocks: [{ rows: list.map(b => [b.name, state(b, now)[0], state(b, now)[1], safe(b.task, 160) || '--', state(b, now)[1]]) }, ...buyingBlocks(desk)] });
  return { files, alt: `${title}. ${(one ? [one] : list).map(b => `${b.name}: ${state(b, now)[0]}, ${safe(b.task, 80)}${one?.lastError ? '. Last error: ' + safe(one.lastError.message, 200) : ''}`).join('; ')}${desk ? '. ' + buyingText(desk) : ''}`, components: [
    row({ type: 3, custom_id: 'bot-pick', placeholder: 'Look at one bot', options: [{ label: 'All bots', value: 'all', default: !one }, ...list.map(b => ({ label: b.name, value: b.id, description: state(b, now)[0], default: b.id === id }))] }), row(button('Refresh', 'bot:' + (one ? id : 'all')))] };
}

// HQ's "Why it bought" window as cards.
function reasoning(d, p = null, intro = null) {
  const buy = p && db.prepare("SELECT reason FROM fills WHERE position_id = ? AND side = 'buy' ORDER BY id LIMIT 1").get(p.id), steps = parse(d.steps, []);
  const lane = p && [p.was_lane === 'random' ? 'Picked at random from coins that passed safety, to compare with the bot\'s real picks.' : '', buy?.reason && buy.reason[0].toUpperCase() + buy.reason.slice(1) + '.'].filter(Boolean).join(' ');
  const move = v => v == null ? '--' : pct(v * 100), after = [['After 15 min', d.out_15m], ['After 1 hour', d.out_1h], ['After 4 hours', d.out_4h], ['Best', d.peak_4h != null ? d.peak_4h - 1 : null], ['Worst', d.trough_4h != null ? d.trough_4h - 1 : null]];
  const ending = !d.done ? 'The Brain is still following this coin (4 hours in total).' : d.label === 1 ? 'It reached your take-profit level before your stop.' : d.label === 0 ? 'It hit your stop level before your target.' : 'It hit neither level within 4 hours.';
  const trades = db.prepare('SELECT * FROM positions WHERE decision_id = ? ORDER BY id LIMIT 8').all(d.id).map(positionOut), lanes = Object.entries(parse(d.lanes, {}) || {});
  const brain = d.brain_adj ? ` (${d.base_score} ${d.brain_adj > 0 ? '+' : '−'} ${Math.abs(d.brain_adj).toFixed(1)} from the Brain)` : '';
  const links = steps.flatMap(s => s.links || []).filter(l => /^https?:\/\/[^\s()]+$/.test(l.url) && l.url.length <= 512).slice(0, 5);
  const files = sheet({ kicker: p ? 'Why it bought' : 'What the bot decided', title: coinLabel(d), tag: [d.verdict, d.verdict === 'BUY' ? 'ok' : d.verdict === 'REJECT' ? 'fail' : 'warn'], sub: `${etStamp(d.at)} · score ${d.score}${brain} · cap ${short(d.mcap)}`, blocks: [
    intro && { text: intro, font: 'sans16' }, lane && { text: lane, font: 'sans16' }, { rule: true }, { steps },
    lanes.length && { head: 'Risk' }, lanes.length && { rows: lanes.map(([k, v]) => [laneName(k), '', null, String(v), C.lane[k] || C.ink3]) },
    { head: 'What happened next' }, { cols: 3, facts: after.map(([l, v]) => [l, move(v), tone(v || 0)]) }, { text: ending, font: 'sans16' },
    trades.length && { head: 'Trades from this decision' }, trades.length && { rows: trades.map(t => [`${money(t.cost_usd)} in`, profit(t), tone(t.pnl), t.status === 'open' ? 'Still open' : 'Sold: ' + t.exitText, C.lane[t.lane]]) }] });
  return { files, alt: clip(`${d.symbol}: ${d.verdict}, score ${d.score}. ${intro || lane || ''} ${steps.map(s => s.name + ': ' + s.text).join(' ')}`, 1000), components: [row(copyButton(d.token), button('Research this coin', `r:report:${d.chain}:${d.token}`), dex(d)), ...(links.length ? [row(...links.map(l => link(l.title || 'Source', l.url)))] : [])] };
}

/* ---------- /research: HQ's Token research page, for anyone in the server ---------- */
const FORM = { type: 9, data: { custom_id: 'research', title: 'Token research', components: [
  { type: 18, label: 'Contract address or DEX Screener link', component: { type: 4, custom_id: 'address', style: 1, min_length: 20, max_length: 300, required: true, placeholder: 'Paste it here' } },
  { type: 18, label: 'Network', component: { type: 3, custom_id: 'network', required: false, placeholder: 'Auto-detect', options: NETWORKS.map(([value, label]) => ({ label, value })) } }] } };
export async function researchMessage(address, network = 'auto', page = 'report') {
  const r = await look(address, network || 'auto'), again = button('Look up another coin', 'research');
  if (r.error) return { ...say(r.error, null, { kicker: 'Token research' }), components: [row(again)] };
  if (r.nets) { const a = normalize(address); return { ...say('Which network?', 'This address has a coin on more than one network.', { kicker: 'Token research' }), components: [row(...r.nets.slice(0, 5).map(n => button(netName(n), `r:report:${n}:${a}`, 1)))] }; }
  const g = r.grade;
  return { files: researchCards(r, page), alt: `${r.name} ($${r.symbol}): ${g.score}/10, ${g.label}. Rug check: ${g.rug}.${r.story && page === 'report' ? ' ' + (r.story.by === 'ai' ? 'Story: ' : 'Story, own words: ') + r.story.text : ''}`.slice(0, 900), components: [
    row(...PAGES.map(([id, label]) => button(label, `r:${id}:${r.chain}:${r.addr}`, id === page ? 1 : 2))), row(copyButton(r.addr), ...researchLinks(r).map(x => link(...x))), row(again)] };
}
const soldMessage = () => { const f = findings(), test = { done: selling().n, left: untried() }; return { files: soldCards(f, test), alt: `${f.coins.filter(c => c.up >= 20).length} of ${f.coins.length} coins went up 20% or more after being sold. Selling rules tried on ${test.done} coins, ${test.left} to go.`, components: [row(button('Refresh', 'sold'))] }; };

/* ---------- Discord calls in ---------- */
export function signedByDiscord(key, signature, timestamp, raw, now = Date.now()) {
  try {
    if (!key || !/^[0-9a-f]{128}$/i.test(signature) || !(Math.abs(now / 1000 - +timestamp) < 300)) return false;
    const pub = crypto.createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(key, 'hex')]), format: 'der', type: 'spki' });
    return crypto.verify(null, Buffer.concat([Buffer.from(String(timestamp)), raw]), pub, Buffer.from(signature, 'hex'));
  } catch { return false; }
}

// What to answer at once, and the message to fill in after (Discord wants the first answer within 3 seconds).
// Everyone in the server sees the answers. Anyone may use /research and copy an address; the trade bot's own commands are John's.
export function answer(i, owner = kv.get('ping-user', null)) {
  if (i.type === 1) return { now: { type: 1 } };
  const no = content => ({ now: { type: 4, data: { content, flags: PRIVATE } } });
  const post = then => ({ now: { type: 5 }, then }), change = then => ({ now: { type: 6 }, then });
  const [what, ...rest] = String(i.data?.custom_id ?? '').split(':'), opt = name => i.data.options?.find(o => o.name === name)?.value;
  if (i.type === 2 && i.data?.name === 'research') return opt('address') ? post(() => researchMessage(opt('address'), opt('network'))) : { now: FORM };
  if (i.type === 5 && what === 'research') {
    const field = Object.fromEntries((i.data.components || []).map(c => c.component || c.components?.[0]).filter(Boolean).map(c => [c.custom_id, c.value ?? c.values?.[0]]));
    return post(() => researchMessage(field.address, field.network));
  }
  if (i.type === 3 && what === 'research') return { now: FORM };
  if (i.type === 3 && what === 'r') return change(() => researchMessage(rest[2], rest[1], rest[0]));
  if (i.type === 3 && what === 'copy' && /^[A-Za-z0-9]{20,66}$/.test(rest[0])) return no(rest[0]);
  const user = i.member?.user?.id || i.user?.id;
  if (!owner) return no('The bot is still starting. Try again in a minute.');
  if (user !== owner) return no('Only the owner of this server can use this.');
  if (i.type === 2) {
    const make = { positions: () => positionsReply(), bots: () => botsMessage(), coin: () => coinMessage(opt('address')), sold: soldMessage }[i.data?.name];
    if (make) return post(make);
  }
  if (i.type === 3) {
    const id = rest[0], pick = i.data.values?.[0];
    if (what === 'pos-pick') return change(() => positionsReply(+pick));
    if (what === 'pos') return change(() => positionsReply(+id));
    if (what === 'bot-pick') return change(() => botsMessage(pick));
    if (what === 'bot') return change(() => botsMessage(id));
    if (what === 'sold') return change(soldMessage);
    if (what === 'why') return post(() => whyMessage(+id));
    if (what === 'hist') return post(() => historyMessage(+(id || pick)));
  }
  return no('That button or command is no longer in use.');
}

// Discord turns away calls without a proper bot User-Agent.
const HEADERS = { 'User-Agent': 'DiscordBot (https://github.com/lujuru/lujurus-core, 1.0)' };
const wait = ms => new Promise(r => setTimeout(r, ms));
async function fill(i, message, tries = 4) {
  const { alt, components = [], content = '' } = message, files = (await drawn(message.files)).slice(0, 10), name = k => asFile(files[k], `card-${k}.png`).name;
  const json = JSON.stringify({ content, components, allowed_mentions: { parse: [] }, embeds: files.map((f, k) => ({ color: barOf(f), image: { url: 'attachment://' + name(k) } })), attachments: files.map((_, k) => ({ id: k, filename: name(k), description: k ? undefined : clip(alt, 1000) })) });
  for (let n = 1; ; n++) {
    let send = json, headers = { ...HEADERS, 'Content-Type': 'application/json' };
    if (files.length) { send = new FormData(); send.append('payload_json', json); files.forEach((f, k) => send.append(`files[${k}]`, new Blob([f], { type: asFile(f, '').type }), name(k))); headers = HEADERS; }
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
const noPicture = m => ({ components: m.components, content: clip(m.alt, 1900) });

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
    catch (e) { problem = e; if (m.files?.length) await fill(i, noPicture(m)); else throw e; }
  } catch (e) {
    problem = e;
    // A failed button keeps the message it was on; a failed command says so.
    if (now.type === 5) await fill(i, { content: 'The trade bot could not load that. Try again in a minute.' }, 1).catch(() => {});
  }
  forget(i);
  if (problem) me?.fail(problem, 'A command had trouble'); else me?.done('Answered ' + (i.data?.name ? '/' + i.data.name : 'a button'));
  if (problem) { console.error('command failed:', problem.message); notify('A command had trouble', clip(problem.message, 500)); }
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
  if (late > 2.5) { console.error('slow command answer:', late.toFixed(1), 's'); if (Date.now() - slowTold > 30 * 60e3) { slowTold = Date.now(); notify('The server is answering slowly', `A command took about ${Math.round(late)} seconds to reach an answer. Discord allows 3.`); } }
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
  // The Discord bot on HQ's Bots page. Alerts watches it like the others, so John hears when it stops.
  me = bot('commands', { name: 'Discord bot', does: 'Answers the commands in your Discord server: /research, /positions, /bots, /coin and /sold.' });
  let told = null, ready = false;
  me.beat('Checking its commands with Discord'); setInterval(() => ready && me.beat(), 60e3).unref();
  const go = async () => {
    try {
      const host = process.env.PUBLIC_HOST || fs.readFileSync('/srv/lujurus/hostname', 'utf8').trim();
      await register({ token, alertId: alertSettings().channelId, url: `https://${host}${PATH}` });
      ready = true; me.done('Ready for commands'); console.log('commands ready');
    } catch (e) {
      console.error('commands', e.message); me.fail(e, 'Could not set up the commands; trying again');
      if (!e.transient && e.name !== 'TimeoutError' && e.name !== 'TypeError' && told !== e.message) { told = e.message; notify('Commands are not set up yet', `${e.message}\nIt tries again every 10 minutes.`); }
      setTimeout(go, told === e.message ? 10 * 60e3 : 60e3).unref();
    }
  };
  setTimeout(go, 2e3).unref();
  setTimeout(() => finishPending().catch(e => console.error('commands', e.message)), 5e3).unref();
}
