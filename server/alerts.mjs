// Alerts: posts paper-trade cards (PNG pictures in the site's theme) to one Discord channel through the bot
// already in your server. Messages carry the coin, its contract address and the result. They never link to
// HQ or name it: the pictures say "Paper desk" and nothing else.
import { bot, cards } from './bots.mjs';
import { db, kv, settings, lane, laneStats, LANES, events, etDay, etParts, etDayStart, exitRules, parse } from './desk.mjs';
import { barOf, tradeCard, positionCard, dailyCard, signalCard, sheet, money, signed } from './cards.mjs';
import { startAftermath } from './aftermath.mjs';
import { startStudy, report } from './study.mjs';
import { keep, backfill } from './posts.mjs';
import { startDebriefs, lessonsCard } from './debrief.mjs';
import { asFile } from './pictures.mjs';
import { drawn } from './drawing.mjs';
import { reasonText } from './executor.mjs';
import { coinLogo } from './lookup.mjs';
import { updateCard } from './buying.mjs';
import { positionOut } from './bridge.mjs';
import { provenItself } from './conviction.mjs';
import { positionsCard, pastWins } from './wins.mjs';
import { setUpChannels, channelId, ownerId } from './channels.mjs';

const API = 'https://discord.com/api/v10';
export const ALERT_DEFAULTS = { on: true, channelId: '1583180536955015351', buys: true, sells: true, partials: true, signals: false, daily: true, dailyHour: 20, health: true };
export const alertSettings = () => ({ ...ALERT_DEFAULTS, ...kv.get('alerts', {}) });
export function saveAlerts(b) {
  const cur = alertSettings(), out = { ...cur };
  for (const k of ['on', 'buys', 'sells', 'partials', 'signals', 'daily', 'health']) if (k in b) out[k] = !!b[k];
  if ('dailyHour' in b) out.dailyHour = Math.max(0, Math.min(23, Math.round(+b.dailyHour) || 0));
  if ('channelId' in b && /^\d{15,25}$/.test(String(b.channelId).trim())) out.channelId = String(b.channelId).trim();
  kv.set('alerts', out);
  return out;
}

let me = null, token = null, busy = false;
const queue = [];

// The only plain text is the one line above a card in the conviction channel. Everything else is a picture card, with a side bar in that picture's color.
// "Copy address" answers with a message that holds only the address, which is easy to copy on a phone.
// Link buttons open the chart and the coin's page. Nothing links to HQ.
export const copyButton = token => ({ type: 2, style: 1, label: 'Copy address', custom_id: 'copy:' + token });
function coinBits(chain, token) {
  const btn = [copyButton(token), { type: 2, style: 5, label: 'Chart', url: `https://dexscreener.com/${chain}/${token}` }];
  if (chain === 'solana') btn.push({ type: 2, style: 5, label: 'Solscan', url: `https://solscan.io/token/${token}` });
  if (chain === 'solana' && /pump$/i.test(token)) btn.push({ type: 2, style: 5, label: 'pump.fun', url: `https://pump.fun/coin/${token}` });
  return { chain, token, components: [{ type: 1, components: btn }] };
}
// One post per coin in each channel (John, Dec 31: "never post the same coin twice anywhere"). The first card about a coin is a message;
// everything after that changes that same message, which rings no bell. kv coin-posts: channel -> coin address -> message id.
// The first time, it reads what is already in the channel: the address is in the Copy button of every coin card.
const SEEN = 'coin-posts', coinKey = t => /^0x/i.test(t) ? t.toLowerCase() : t;
const discord = (method, path, body) => fetch(API + path, { method, headers: { Authorization: 'Bot ' + token, 'User-Agent': 'DiscordBot (paper-desk, 1.0)' }, body, signal: AbortSignal.timeout(15000) });
async function postOf(to, coin) {
  const all = kv.get(SEEN, {});
  if (!all[to]) {
    const r = await discord('GET', `/channels/${to}/messages?limit=100`); if (r.status === 429 || r.status >= 500) throw Object.assign(new Error('Discord temporarily unavailable'), { transient: true });
    const list = r.ok ? await r.json().catch(() => []) : [], map = {};
    for (const m of (Array.isArray(list) ? list : []).reverse()) for (const b of (m.components || []).flatMap(x => x.components || [])) if (String(b.custom_id).startsWith('copy:')) map[coinKey(b.custom_id.slice(5))] = m.id;   // the newest one counts
    all[to] = map; kv.set(SEEN, all);
  }
  return all[to][coinKey(coin)] || null;
}
function remember(to, coin, id) {
  const all = kv.get(SEEN, {}), map = all[to] ||= {}; delete map[coinKey(coin)]; if (id) map[coinKey(coin)] = id;
  for (const k of Object.keys(map).slice(0, -1500)) delete map[k];
  kv.set(SEEN, all);
}
async function send(msg, png, filename, to = alertSettings().channelId, replace = null) {
  if (!token) throw new Error('DISCORD_TOKEN is not set on the server');
  const old = msg.token ? await postOf(to, msg.token) : null;
  const fd = new FormData();
  // png: one picture, or a list for a report that needs several.
  const files = await drawn(png), name = k => asFile(files[k], k ? `${k + 1}-${filename}` : filename).name;
  const embeds = files.length ? files.map((_, k) => ({ color: msg.bar ?? barOf(files[k]), image: { url: 'attachment://' + name(k) } })) : [msg.embed || {}];
  fd.append('payload_json', JSON.stringify({ content: msg.content || '', embeds, components: msg.components || [], allowed_mentions: { parse: [], users: msg.ping ? [msg.ping] : [] }, attachments: files.map((_, k) => ({ id: k, filename: name(k), description: (msg.alts?.[k] ?? (k ? undefined : msg.alt))?.slice(0, 1000) })) }));
  files.forEach((f, k) => fd.append(`files[${k}]`, new Blob([f], { type: asFile(f, '').type }), name(k)));
  const r = await discord(old ? 'PATCH' : 'POST', `/channels/${to}/messages${old ? '/' + old : ''}`, fd);
  if (old && r.status === 404) { remember(to, msg.token, null); return send(msg, png, filename, to, replace); }   // John deleted it: a new one
  if (r.status === 429) { const j = await r.json().catch(() => ({})); const e = new Error('Discord asked to wait'); e.wait = (j.retry_after || 5) * 1000; throw e; }
  if (r.status >= 500) throw Object.assign(new Error('Discord temporarily unavailable'), { transient: true });
  if (!r.ok) {
    const j = await r.json().catch(() => ({}));
    if (r.status === 403 || j.code === 50013 || j.code === 50001) throw new Error('The bot cannot post in that channel. In Discord, open the channel → Edit Channel → Permissions, add the bot, and allow View Channel, Send Messages and Attach Files.');
    if (r.status === 404 || j.code === 10003) throw new Error('Discord does not know that channel id. Check the channel id in Trade bot → Settings → Alerts.');
    if (r.status === 401) throw new Error('Discord refused the bot token (401).');
    throw new Error(`Discord said ${r.status}${j.message ? ': ' + j.message : ''}`);
  }
  const id = (await r.json().catch(() => ({}))).id;
  if (msg.token && id && !old) remember(to, msg.token, id);
  // A repeating update takes the place of the one before it, so the channel holds only the newest.
  if (replace && id) { const before = kv.get('replace-' + replace, null); kv.set('replace-' + replace, { to, id }); if (before?.id && before.to === to) await discord('DELETE', `/channels/${to}/messages/${before.id}`).catch(() => {}); }
  kv.set('alert-sent', { at: Date.now(), what: filename });
  kv.set('alert-error', null);
}

const capacity = 40;
function enqueue(job, first = false) {
  if (queue.length >= capacity) return false;
  if (first) queue.splice(busy ? 1 : 0, 0, job); else queue.push(job);   // place 0 is being sent
  pump().catch(e => me?.fail(e, 'Alert queue interrupted'));
  return true;
}
// Trade cards waiting to be sent are written down, so a restart (every update is one) does not lose them.
const PENDING = 'alert-pending', settled = job => { if (job.key) kv.set(PENDING, kv.get(PENDING, []).filter(x => x.key !== job.key)); };
function event(e, a, only = null) {
  const add = (part, job, first = false) => {
    const key = e.id + part; if (!job || (only && !only.has(key))) return;
    if (enqueue(Object.assign(job, { key }), first) && !only) kv.set(PENDING, [...kv.get(PENDING, []), { key, id: e.id, at: e.at }]);
  };
  if (!e.ref) return;
  const ref = +e.ref;
  if (e.kind === 'buy' && a.buys) { add('card', buyJob(ref, e.at), true); add('call', callJob(ref, e.at), true); }   // the call goes ahead of the plain card: it is the one that pings
  else if (e.kind === 'sell') { if (a.sells) add('card', tradeJob('sell', ref, e.at)); add('follow', followJob('sell', ref, e.at)); add('win', winJob(ref, e.at)); add('green', greenJob('sell', ref, e.at)); }
  else if (e.kind === 'add') { if (a.buys) add('card', tradeJob('add', ref, e.at)); add('follow', followJob('add', ref, e.at)); }
  else if (e.kind === 'partial') { if (a.partials) add('card', tradeJob('partial', ref, e.at)); add('follow', followJob('partial', ref, e.at)); add('green', greenJob('partial', ref, e.at)); }
  else if (e.kind === 'signal' && a.signals) add('card', signalJob(ref));
}
// After a restart: send what was still waiting, unless it is over an hour old.
export function resume(now = Date.now()) {
  const left = kv.get(PENDING, []).filter(x => now - x.at < 3600e3), keys = new Set(left.map(x => x.key)); kv.set(PENDING, left);
  for (const id of new Set(left.map(x => x.id))) { const e = db.prepare('SELECT * FROM events WHERE id = ?').get(id); if (e) event(e, alertSettings(), keys); }
  return left.length;
}
async function pump() {
  if (busy) return; busy = true;
  try {
    while (queue.length) {
      const job = queue[0];
      try {
        const { msg, png, filename, to, replace } = await job();
        // Also on the website (posts.mjs). A retry does not save it twice.
        if (!job.kept && !replace) { job.kept = true; try { keep({ msg, png, filename }, ['conviction', 'wins', 'logs', 'green'].find(n => to && to === channelId(kv, n)) || 'activity'); } catch (e) { console.error('keeping a post', e.message); } }
        await send(msg, png, filename, to, replace); queue.shift(); settled(job); job.sent?.(); me?.done(`Sent ${filename}`); }
      catch (e) {
        if (e.wait || e.transient) {
          job.retries = (job.retries || 0) + 1;
          if (job.retries <= 3) {
            await new Promise(r => setTimeout(r, e.wait || 1000 * 2 ** job.retries));
            continue;
          }
        }
        queue.shift(); settled(job); kv.set('alert-error', { at: Date.now(), text: e.message }); me?.fail(e, 'Could not post a card to Discord');
      }
      await new Promise(r => setTimeout(r, 1000));
    }
  } finally { busy = false; }
}

// Card for a buy / sell / partial event (ref = position id).
export function eventFill(fills, side, at) {
  // Queued partial-sale cards may render after the final sale.
  const match = [...fills].reverse().find(x => x.at <= at && x.side === (side === 'buy' || side === 'add' ? 'buy' : 'sell'));
  if (!match) throw new Error('No matching fill for this event');
  return match;
}
export function tradeJob(kind, posId, at = Date.now()) {
  return async () => {
    const p = db.prepare('SELECT * FROM positions WHERE id = ?').get(posId);
    if (!p) throw new Error('position ' + posId + ' is gone');
    const side = kind === 'buy' || kind === 'add' ? kind : kind === 'partial' ? 'partial' : 'sell';
    const fills = db.prepare('SELECT * FROM fills WHERE position_id = ? ORDER BY at, id').all(posId);
    const f = eventFill(fills, side, at);
    const d = p.decision_id ? db.prepare('SELECT setup, score FROM decisions WHERE id = ?').get(p.decision_id) : null;
    const pnl = side === 'sell' ? p.pnl_usd : null;
    const st = laneStats(p.lane), png = tradeCard(side, p, { at, logo: await coinLogo(p.chain, p.token), record: { wins: st.wins, trades: st.trades }, usd: f.usd || p.cost_usd, pnl, fill: f.fill_price, quote: f.quote_price, qty: f.qty, fraction: p.qty ? f.qty / p.qty : 0.5,
      reasonText: reasonText(f.reason || p.exit_reason || ''), setup: p.setup || d?.setup, score: p.score ?? d?.score, s: exitRules(p.lane, settings()) });
    const alt = `Paper trade, ${p.lane} lane. ${side === 'buy' ? (p.conviction ? 'Conviction buy:' : 'Bought') : side === 'add' ? `Added ${money(f.usd)} to` : side === 'partial' ? 'Took profit on part of' : 'Sold'} ${coinName(p)}. Invested ${money(p.cost_usd)}.${side === 'sell' ? ` Result ${signed(pnl)}, ${reasonText(f.reason || p.exit_reason || '')}.` : ''}`;
    return { msg: { ...coinBits(p.chain, p.token), alt, position: p.id }, png, filename: `${side}-${(p.symbol || 'coin').replace(/[^\w-]/g, '').slice(0, 20) || 'coin'}-${p.id}.png` };
  };
}
// The conviction channel (once called wins; John, Dec 31): only coins the bot believes in, from what it found out and from its own past
// results. Everything about such a coin is posted there, winning or losing: the buy, money added, profit taken and the sale.
// Every other buy is only in activity. Only conviction plays ping John ("nothing else"), once per coin, and not once the news is over
// 2 minutes old. Several lanes often buy the same coin: the first one stands for it. The card holds the details.
//   Moved over   a coin bought normally, or by the Random lane, that goes well and now looks right (provenItself in conviction.mjs)
//                is posted there too, and the message says it was not a conviction buy. Its label and money stay as they were.
const coinName = p => String(p.symbol || '').replace(/[^\p{L}\p{N} $._-]/gu, '').slice(0, 30) || 'a coin';
const row = id => db.prepare('SELECT * FROM positions WHERE id = ?').get(id), pinged = (user, text) => user ? { ping: user, content: `<@${user}> ${text}` } : { content: text };
const isCall = p => !!p?.conviction && p.lane !== 'random' && !db.prepare("SELECT 1 FROM positions WHERE chain = ? AND token = ? AND conviction IS NOT NULL AND lane != 'random' AND id < ? AND opened_at > ?").get(p.chain, p.token, p.id, p.opened_at - 30 * 60e3);
const moved = p => kv.get('moved-over', {})[p.chain + ':' + p.token]?.id === p.id;
export function buyPing(posId, at, user = kv.get('ping-user', null)) {
  const p = row(posId);
  return user && isCall(p) && Date.now() - at <= 120e3 ? pinged(user, `I bought ${coinName(p)}. Conviction buy: ${money(p.first_usd)}.`) : null;
}
// Until the channel exists, the ping goes with the card in the main one.
const buyJob = (posId, at) => async () => {
  const card = await tradeJob('buy', posId, at)();
  return channelId(kv, 'conviction') ? card : { ...card, msg: { ...card.msg, ...buyPing(posId, at) } };
};
export function callJob(posId, at) {
  const to = channelId(kv, 'conviction'), p = to && row(posId);
  return p && isCall(p) ? async () => { const card = await tradeJob('buy', posId, at)(); return { ...card, to, msg: { ...card.msg, content: `I bought ${coinName(p)}. Conviction buy: ${money(p.first_usd)}.`, ...buyPing(posId, at) } }; } : null;
}
// What happened next with a coin that is in the conviction channel. kind: add, partial or sell. No ping.
export function followJob(kind, posId, at) {
  const to = channelId(kv, 'conviction'), p = to && row(posId);
  return p && (isCall(p) || moved(p)) ? async () => {
    const card = await tradeJob(kind, posId, at)(), n = coinName(p);
    return { ...card, to, msg: { ...card.msg, content: kind === 'sell' ? `I sold ${n} for ${signed(p.pnl_usd)}.` : kind === 'add' ? `I added money to ${n}.` : `I took profit on part of ${n}.` } };
  } : null;
}
// The wins channel: every trade that closed with a profit, whichever part of the bot made it. No pings.
const winsTo = () => { const to = channelId(kv, 'wins'); return to && to !== channelId(kv, 'conviction') ? to : null; };   // until it is made, the old one is conviction
export function winJob(posId, at) {
  const to = winsTo(), p = to && row(posId);
  return p && p.pnl_usd >= 0.005 ? async () => { const card = await tradeJob('sell', posId, at)(); return { ...card, to, msg: { ...card.msg, content: `I sold ${coinName(p)} for ${signed(p.pnl_usd)}.` } }; } : null;
}
// The open positions each half hour, and once a list of the wins from before this channel.
export function positionsRound(now = Date.now()) {
  const to = winsTo(); if (!to) return 0;
  if (!kv.get('past-wins-sent', false)) { const w = pastWins(); if (!w) kv.set('past-wins-sent', true); else if (enqueue(async () => ({ to, png: w.files, filename: 'wins.png', msg: { alt: w.alt } }))) kv.set('past-wins-sent', true); }
  if (now - kv.get('positions-sent', 0) < 30 * 60e3) return 0;
  const c = positionsCard(now), ok = enqueue(async () => ({ to, png: c.files, filename: 'positions.png', msg: { alt: c.alt }, replace: 'positions' })); if (ok) kv.set('positions-sent', now);
  return ok ? 1 : 0;
}
export function moveRound() {
  const to = channelId(kv, 'conviction'); if (!to) return 0;
  const was = kv.get('moved-over', {}), open = db.prepare("SELECT * FROM positions WHERE status = 'open' AND last_price > 0").all().map(positionOut), held = new Set(open.map(p => p.chain + ':' + p.token));
  const now = Object.fromEntries(Object.entries(was).filter(([k, v]) => held.has(k) || Date.now() - v.at < 864e5)); let n = 0;
  for (const p of [...open].sort((a, b) => b.pnlPct - a.pnlPct)) {
    const k = p.chain + ':' + p.token; if (now[k] || open.some(q => q.conviction && q.chain === p.chain && q.token === p.token)) continue;
    const r = provenItself(p, settings()); if (!r.ok) continue;
    const text = `${coinName(p)} was ${p.lane === 'random' ? 'bought randomly' : 'a normal buy'}. Now I think it's a conviction play: up ${p.pnlPct.toFixed(0)}%, ${r.why}.`;
    const job = async () => ({ to, png: positionCard(p, { logo: await coinLogo(p.chain, p.token), record: laneStats(p.lane) }), filename: `conviction-${p.id}.png`,
      msg: { ...coinBits(p.chain, p.token), ...pinged(kv.get('ping-user', null), text), position: p.id, alt: `Paper trade, ${p.lane} lane. ${coinName(p)} is up ${signed(p.pnl)} (+${p.pnlPct.toFixed(1)}%), still open. Invested ${money(p.cost_usd)}.` } });
    if (enqueue(job)) { now[k] = { id: p.id, at: Date.now() }; n++; }
  }
  if (JSON.stringify(now) !== JSON.stringify(was)) kv.set('moved-over', now);
  return n;
}

// The green channel (John, Dec 31): only coins that are in profit. One card the moment a coin goes into profit, one at each
// step further up, one when profit is taken, one when it closes with a profit. No pings.
// Several lanes often hold the same coin: the one that is up the most stands for it. Dollars and % are what the card shows.
const GREEN = 0x1fae6b, STEPS = [0, 25, 50, 100, 150, 200, 300, 400, 500, 750, 1000, 1500, 2000, 3000, 5000, 10000];
export function greenRound() {
  const to = channelId(kv, 'green'); if (!to) return 0;
  const coins = new Map(), was = kv.get('green', {}), now = {}; let n = 0;
  for (const p of db.prepare("SELECT * FROM positions WHERE status = 'open' AND last_price > 0").all().map(positionOut)) { const k = p.chain + ':' + p.token; coins.set(k, [...(coins.get(k) || []), p]); }
  for (const [k, list] of coins) {
    const best = list.reduce((a, b) => b.pnlPct > a.pnlPct ? b : a), up = best.pnl >= 0.005 ? STEPS.filter(x => best.pnlPct >= x).length : 0;
    now[k] = was[k] || 0;
    if (up <= now[k]) continue;
    const job = async () => ({ to, png: positionCard(best, { logo: await coinLogo(best.chain, best.token), record: laneStats(best.lane) }), filename: `green-${best.id}.png`,
      msg: { ...coinBits(best.chain, best.token), bar: GREEN, position: best.id, alt: `Paper trade, ${best.lane} lane. ${coinName(best)} is up ${signed(best.pnl)} (+${best.pnlPct.toFixed(1)}%), still open. Invested ${money(best.cost_usd)}.` } });
    if (enqueue(job)) { now[k] = up; n++; }
  }
  if (JSON.stringify(now) !== JSON.stringify(was)) kv.set('green', now);
  return n;
}
// Profit taken on part of a coin, or a whole trade closed with a profit.
export function greenJob(kind, posId, at) {
  const to = channelId(kv, 'green'), p = to && db.prepare('SELECT * FROM positions WHERE id = ?').get(posId);
  return p && positionOut(p).pnl >= 0.005 ? async () => { const card = await tradeJob(kind, posId, at)(); return { ...card, to, msg: { ...card.msg, bar: GREEN } }; } : null;
}

// allTime: the whole run so far (balance change, open positions included) instead of today's closed trades.
export function dailyJob(title = 'Daily P&L', allTime = false) {
  return async () => {
    const s = settings(), since = allTime ? 0 : etDayStart();
    const lanes = Object.entries(LANES).filter(([id]) => s.lanes[id]).map(([id, l]) => {
      const a = lane(id, s), st = laneStats(id, since);
      return { id, name: l.name, equity: a.equity, start: a.start, today: allTime ? a.equity - a.start : st.pnl, trades: st.trades, winRate: st.winRate, open: a.open };
    });
    const series = db.prepare("SELECT at, equity FROM equity WHERE lane = 'main' AND at >= ? ORDER BY at").all(since).map(r => [r.at, r.equity]);
    const png = dailyCard({ at: Date.now(), lanes, series, title, span: allTime ? 'so far' : 'today' });
    const main = lanes.find(l => l.id === 'main') || lanes[0] || { today: 0, equity: 0 };
    const alt = `${title}. ${lanes.map(l => `${l.name}: ${signed(l.today)} ${allTime ? 'so far' : 'today'}, ${l.trades} closed trades, ${l.open} open, ${money(l.equity)} in total`).join('. ')}.`;
    return { msg: { alt }, png, filename: 'daily-pnl.png' };
  };
}
function signalJob(decId) {
  return async () => {
    const d = db.prepare('SELECT * FROM decisions WHERE id = ?').get(decId);
    if (!d) throw new Error('decision gone');
    return { msg: { ...coinBits(d.chain, d.token), alt: `Signal: ${d.symbol}, ${d.verdict}, score ${Math.round(d.score || 0)}` }, png: signalCard(d, parse(d.steps, [])), filename: `signal-${d.id}.png` };
  };
}

// A notice as a card. A link inside it becomes a button, because a picture cannot be clicked.
export function noticeJob(title, description, good = false) {
  const url = String(description).match(/https:\/\/\S+/)?.[0], text = url ? description.replace(url, 'use the button below.') : description, alt = `${title}. ${text}`;
  const components = url ? [{ type: 1, components: [{ type: 2, style: 5, label: 'Open the link', url }] }] : [];
  return async () => {
    try { return { png: sheet({ kicker: 'Paper desk', title, side: good ? 'Back' : null, sideColor: '#027756', blocks: text.split('\n').map(t => ({ text: t })) }), filename: 'notice.png', msg: { alt, components } }; }
    catch { return { png: null, filename: 'notice', msg: { components, embed: { title, description: text } } }; }   // a notice must arrive even if drawing fails
  };
}
// Reports and notices go to the logs channel. Until it exists they go where the trade cards go.
const asLog = job => Object.assign(async () => ({ ...await job(), to: channelId(kv, 'logs') || undefined }), { sent: job.sent });
export const notify = (title, description, good) => enqueue(asLog(noticeJob(title, description, good)));
export function testAlert() { return { queued: enqueue(asLog(dailyJob('Test card · Daily P&L'))) }; }
export function alertStatus() { return { settings: alertSettings(), token: !!token, lastSent: kv.get('alert-sent', null), lastError: kv.get('alert-error', null), queued: queue.length }; }

// Health watch: every bot on this server (trade desk, research, holdings, Discord collector) sends heartbeats. If one
// goes quiet for 20 minutes, a red notice goes to the channel; a green one when it is back. One notice per
// change, so a stopped bot does not repeat every minute.
const QUIET = 20 * 60e3, QUIET_FOR = { discord: 3 * 3600e3 };   // the Discord collector syncs in bursts
export async function healthWatch() {
  const a = alertSettings();
  if (!a.on || !a.health || !token) return;
  const state = kv.get('health-state', {}), now = Date.now();
  for (const c of await cards()) {
    if (c.id === 'alerts' || c.paused) { delete state[c.id]; continue; }
    const quiet = !c.lastBeat || now - c.lastBeat > (QUIET_FOR[c.id] || QUIET), was = state[c.id] && state[c.id].down;
    if (queue.length >= capacity) break;
    if (quiet && !was) {
      state[c.id] = { down: true, at: now };
      const mins = c.lastBeat ? Math.round((now - c.lastBeat) / 60e3) : null;
      const err = c.lastError && (c.lastError.message || c.lastError.text);
      notify(`${c.name} stopped`, `No heartbeat ${mins != null ? `for ${mins} min` : 'yet'}.${c.task ? `\nLast task: ${String(c.task).slice(0, 160)}` : ''}${err ? `\nLast error: ${String(err).slice(0, 200)}` : ''}`);
    } else if (!quiet && was) {
      const down = Math.round((now - state[c.id].at) / 60e3); delete state[c.id];
      notify(`${c.name} is running again`, `Back after about ${down} min.`, true);
    }
  }
  kv.set('health-state', state);
}

export function startAlerts() {
  token = process.env.DISCORD_TOKEN || null;
  me = bot('alerts', { name: 'Alerts', does: 'Posts paper-trade picture cards (coin, contract address, P&L) to your Discord channel.' });
  // Give every bot five minutes to report in after a restart before judging its health.
  setTimeout(() => { healthWatch().catch(e => console.error('health watch', e.message)); setInterval(() => healthWatch().catch(e => console.error('health watch', e.message)), 60e3).unref(); }, 5 * 60e3).unref();
  // Categories and channels John asked for (channels.mjs).
  if (token) {
    const setUp = () => setUpChannels({ kv, token, alertId: alertSettings().channelId, notice: notify })
      .catch(e => { console.error('channel setup', e.message); return false; })
      .then(done => { if (!done) setTimeout(setUp, 10 * 60e3).unref(); });
    setTimeout(setUp, 20e3).unref();
    const findOwner = () => ownerId({ token, alertId: alertSettings().channelId }).then(id => kv.set('ping-user', id))
      .catch(e => { console.error('ping user', e.message); setTimeout(findOwner, 10 * 60e3).unref(); });
    if (!kv.get('ping-user', null)) setTimeout(findOwner, 5e3).unref();
  }
  try { backfill([() => { const c = lessonsCard(); return c.n ? c : null; }, () => kv.get('study-sent', false) ? { files: report().files } : null]); } catch (e) { console.error('older posts', e.message); }
  startDebriefs({ post: c => token && enqueue(asLog(async () => ({ png: c.files, filename: 'diary.png', msg: { alt: c.alt, ...(c.token ? coinBits(c.chain, c.token) : {}) } }))) });
  startStudy({ post: token ? (r, sent) => enqueue(asLog(Object.assign(async () => ({ png: r.files, filename: 'long-look.png', msg: { alts: r.alts } }), { sent }))) : null });
  if (token) startAftermath({ post: (cards, sent) => enqueue(asLog(Object.assign(async () => ({ png: cards(), filename: 'after-the-sale.png', msg: {} }), { sent }))) });
  // Start from now: never flood the channel with old trades.
  if (kv.get('alert-last', null) == null) kv.set('alert-last', db.prepare('SELECT COALESCE(MAX(id),0) m FROM events').get().m);
  if (token) resume();
  let tick = 0;
  setInterval(() => {
    const a = alertSettings(), report = tick++ % 10 === 0;
    if (!a.on || !token) { if (report) me.beat(!token ? 'No Discord token on the server' : 'Alerts are off'); return; }
    let last = kv.get('alert-last', 0);
    const rows = db.prepare("SELECT * FROM events WHERE id > ? AND kind IN ('buy','add','sell','partial','signal') ORDER BY id LIMIT 20").all(last);
    for (const e of rows) {
      if (queue.length >= capacity - 3) break; // A sale can need four places. Keep the cursor before unscheduled alerts.
      last = e.id;
      event(e, a);
    }
    kv.set('alert-last', last);
    if (tick % 3 === 0) greenRound();
    if (tick % 15 === 0) moveRound();
    if (tick % 30 === 0) try { positionsRound(); } catch (e) { console.error('positions update', e.message); }
    // Daily card once a day at the chosen Eastern-time hour.
    const dayKey = etDay();
    if (a.daily && etParts().h === a.dailyHour && kv.get('alert-daily', '') !== dayKey) { if (enqueue(asLog(dailyJob()))) kv.set('alert-daily', dayKey); }
    if (tick % 60 === 0 && tick >= 180) { const c = updateCard(); if (c && enqueue(asLog(async () => ({ png: c.files, filename: 'update.png', msg: { alt: c.alt } })))) kv.set('quiet-sent', Date.now()); }
    const err = kv.get('alert-error', null);
    if (!err && report) me.beat(`Watching for trades · channel …${a.channelId.slice(-4)}`);
  }, 1e3).unref();   // a fill reaches Discord within a second or two
}
