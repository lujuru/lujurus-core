// Alerts: posts paper-trade cards (PNG pictures in the site's theme) to one Discord channel through the bot
// already in your server. Messages carry the coin, its contract address and the result. They never link to
// HQ or name it: the pictures say "Paper desk" and nothing else.
import { bot, cards } from './bots.mjs';
import { db, kv, settings, lane, laneStats, LANES, events, etDay, etParts, etDayStart, REVIEWABLE, exitRules, NOT_OLD, IS_OLD } from './desk.mjs';
import { tradeCard, dailyCard, signalCard, sheet, money, signed } from './cards.mjs';
import { startAftermath } from './aftermath.mjs';
import { buyingMessage } from './buying.mjs';
import { reasonText } from './executor.mjs';
import { setUpChannels, channelId, ownerId } from './channels.mjs';

const API = 'https://discord.com/api/v10';
export const ALERT_DEFAULTS = { on: true, channelId: '1583180536955015351', buys: true, sells: true, partials: true, signals: false, daily: true, dailyHour: 20, health: true };
const parse = (x, d) => { try { return x ? JSON.parse(x) : d; } catch { return d; } };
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
const usd = n => (n < 0 ? '-$' : '$') + Math.abs(n).toFixed(2);

// The only plain text is a ping (buyPing, winPing) and the contract address in a copy box. Everything else is a picture card.
// On a phone the box is hard to copy from, so "Copy address" answers with a message that holds only the address.
// Link buttons open the chart and the coin's page. Nothing links to HQ.
export const copyButton = token => ({ type: 2, style: 1, label: 'Copy address', custom_id: 'copy:' + token });
const CHART = { solana: 'solana', bsc: 'bsc', base: 'base', robinhood: 'robinhood' };
function coinBits(chain, token, color) {
  const chart = `https://dexscreener.com/${CHART[chain] || chain}/${token}`;
  const btn = [copyButton(token), { type: 2, style: 5, label: 'Chart', url: chart }];
  if (chain === 'solana') btn.push({ type: 2, style: 5, label: 'Solscan', url: `https://solscan.io/token/${token}` });
  if (chain === 'solana' && /pump$/i.test(token)) btn.push({ type: 2, style: 5, label: 'pump.fun', url: `https://pump.fun/coin/${token}` });
  return { embed: { description: '```\n' + token + '\n```', color }, components: [{ type: 1, components: btn }] };
}
async function send(msg, png, filename, to = alertSettings().channelId) {
  if (!token) throw new Error('DISCORD_TOKEN is not set on the server');
  const fd = new FormData();
  // png: one picture, or a list for a report that needs several.
  const files = [png || []].flat(), name = k => k ? `${k + 1}-${filename}` : filename;
  const embeds = files.length ? files.map((_, k) => ({ ...(k ? { color: msg.embed?.color } : msg.embed), image: { url: 'attachment://' + name(k) } })) : [msg.embed || {}];
  fd.append('payload_json', JSON.stringify({ content: msg.content || '', embeds, components: msg.components || [], allowed_mentions: { parse: [], users: msg.ping ? [msg.ping] : [] }, attachments: files.map((_, k) => ({ id: k, filename: name(k), description: k ? undefined : msg.alt?.slice(0, 1000) })) }));
  files.forEach((f, k) => fd.append(`files[${k}]`, new Blob([f], { type: 'image/png' }), name(k)));
  const r = await fetch(`${API}/channels/${to}/messages`, { method: 'POST', headers: { Authorization: 'Bot ' + token, 'User-Agent': 'DiscordBot (paper-desk, 1.0)' }, body: fd, signal: AbortSignal.timeout(15000) });
  if (r.status === 429) { const j = await r.json().catch(() => ({})); const e = new Error('Discord asked to wait'); e.wait = (j.retry_after || 5) * 1000; throw e; }
  if (r.status >= 500) throw Object.assign(new Error('Discord temporarily unavailable'), { transient: true });
  if (!r.ok) {
    const j = await r.json().catch(() => ({}));
    if (r.status === 403 || j.code === 50013 || j.code === 50001) throw new Error('The bot cannot post in that channel. In Discord, open the channel → Edit Channel → Permissions, add the bot, and allow View Channel, Send Messages and Attach Files.');
    if (r.status === 404 || j.code === 10003) throw new Error('Discord does not know that channel id. Check the channel id in Trade bot → Settings → Alerts.');
    if (r.status === 401) throw new Error('Discord refused the bot token (401).');
    throw new Error(`Discord said ${r.status}${j.message ? ': ' + j.message : ''}`);
  }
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
async function pump() {
  if (busy) return; busy = true;
  try {
    while (queue.length) {
      const job = queue[0];
      try { const { msg, png, filename, to } = await job(); await send(msg, png, filename, to); queue.shift(); job.sent?.(); me?.done(`Sent ${filename}`); }
      catch (e) {
        if (e.wait || e.transient) {
          job.retries = (job.retries || 0) + 1;
          if (job.retries <= 3) {
            await new Promise(r => setTimeout(r, e.wait || 1000 * 2 ** job.retries));
            continue;
          }
        }
        queue.shift(); kv.set('alert-error', { at: Date.now(), text: e.message }); me?.fail(e, 'Could not post a card to Discord');
      }
      await new Promise(r => setTimeout(r, 1000));
    }
  } finally { busy = false; }
}

// Card for a buy / sell / partial event (ref = position id).
export function eventFill(fills, side, at) {
  // Queued partial-sale cards may render after the final sale.
  const match = [...fills].reverse().find(x => x.at <= at && x.side === (side === 'buy' ? 'buy' : 'sell'));
  if (!match) throw new Error('No matching fill for this event');
  return match;
}
export function tradeJob(kind, posId, at = Date.now()) {
  return async () => {
    const p = db.prepare('SELECT * FROM positions WHERE id = ?').get(posId);
    if (!p) throw new Error('position ' + posId + ' is gone');
    const side = kind === 'buy' ? 'buy' : kind === 'partial' ? 'partial' : 'sell';
    const fills = db.prepare('SELECT * FROM fills WHERE position_id = ? ORDER BY at, id').all(posId);
    const f = eventFill(fills, side, at);
    const d = p.decision_id ? db.prepare('SELECT setup, score FROM decisions WHERE id = ?').get(p.decision_id) : null;
    const pnl = side === 'sell' ? p.pnl_usd : null;
    const png = tradeCard(side, p, { at, usd: f.usd || p.cost_usd, pnl, fill: f.fill_price, quote: f.quote_price, qty: f.qty, fraction: p.qty ? f.qty / p.qty : 0.5,
      reasonText: reasonText(f.reason || p.exit_reason || ''), setup: p.setup || d?.setup, score: p.score ?? d?.score, s: exitRules(p.lane, settings()) });
    const col = side === 'buy' ? 0x075abe : side === 'partial' || pnl >= 0 ? 0x027756 : 0xbd3549;
    const alt = `Paper trade, ${p.lane} lane. ${side === 'buy' ? 'Bought' : side === 'partial' ? 'Took profit on part of' : 'Sold'} ${coinName(p)}. Invested ${money(p.cost_usd)}.${side === 'sell' ? ` Result ${signed(pnl)}, ${reasonText(f.reason || p.exit_reason || '')}.` : ''}`;
    return { msg: { ...coinBits(p.chain, p.token, col), alt }, png, filename: `${side}-${(p.symbol || 'coin').replace(/[^\w-]/g, '').slice(0, 20) || 'coin'}-${p.id}.png` };
  };
}
// Pings John. The rule is his (Dec 28, second version): a call in the wins channel the moment the bot buys, like a call-out.
//   Buy    every coin a lane chose to buy, once per coin. The text says how similar past coins did (same setup, score within
//          10 points, one result per coin, last 30 days), good or bad, so he can judge how much to trust it.
//   Sale   every whole trade that closed with a profit, any lane: a card in the wins channel always pings (Dec 28, replaces the $10 rule).
// No buy call for the Random lane (a control group that buys without an opinion), and none once the news is over 2 minutes old.
export const SIMILAR = 20;
const coinName = p => String(p.symbol || '').replace(/[^\p{L}\p{N} $._-]/gu, '').slice(0, 30) || 'a coin';
const pingable = (p, at, user) => p && user && Date.now() - at <= 120e3;
// Same measure as the Brain: the first target reached before the stop is a win, the stop first is a loss.
export function evidence(p, s = settings()) {
  if (!p.setup || p.setup === 'none' || p.score == null) return null;
  const seen = new Map();
  for (const r of db.prepare(`SELECT chain, token, label FROM decisions WHERE done = 1 AND label IS NOT NULL AND ${REVIEWABLE} AND ${p.lane === 'revival' ? IS_OLD : NOT_OLD} AND setup = ? AND score BETWEEN ? AND ? AND at > ? AND at < ? ORDER BY at DESC`)
    .all(p.setup, p.score - 10, p.score + 10, p.opened_at - 30 * 864e5, p.opened_at)) if (!seen.has(r.chain + r.token)) seen.set(r.chain + r.token, r.label);
  const all = [...seen.values()], n = all.length, wins = all.filter(x => x === 1).length, losses = all.filter(x => x === 0).length, cost = 2 * s.feePct + 2 * s.slipPct;
  return { n, wins, up: s.tp1Pct, down: s.stopLossPct, average: n ? (wins * s.tp1Pct - losses * s.stopLossPct) / n - cost : 0 };
}
const track = e => !e || e.n < SIMILAR ? 'Too few similar coins so far to say how these usually go.'
  : `${e.wins} of ${e.n} similar coins gained ${e.up}% before losing ${e.down}%, which ${e.average > 0 ? 'makes' : 'loses'} money on average after costs.`;
export function buyPing(posId, at, user = kv.get('ping-user', null)) {
  const p = db.prepare('SELECT * FROM positions WHERE id = ?').get(posId);
  if (!pingable(p, at, user) || p.lane === 'random') return null;
  if (db.prepare("SELECT 1 FROM positions WHERE chain = ? AND token = ? AND lane != 'random' AND id < ? AND opened_at > ?").get(p.chain, p.token, p.id, p.opened_at - 30 * 60e3)) return null;
  return { ping: user, content: `<@${user}> Just bought ${coinName(p)}${p.entry_mcap ? ` at $${short(p.entry_mcap)} market cap` : ''}. ${track(evidence(p))} Paper trade.` };
}
export function winPing(posId, at, user = kv.get('ping-user', null)) {
  const p = db.prepare('SELECT * FROM positions WHERE id = ?').get(posId);
  return pingable(p, at, user) && p.pnl_usd >= 0.005 ? { ping: user, content: `<@${user}> ${coinName(p)} closed with +${usd(p.pnl_usd)} profit. Paper trade.` } : null;
}
// The call goes to the wins channel. Until that channel exists, the ping goes with the card in the main one.
const buyJob = (posId, at) => async () => {
  const card = await tradeJob('buy', posId, at)();
  return channelId(kv, 'wins') ? card : { ...card, msg: { ...card.msg, ...buyPing(posId, at) } };
};
export function callJob(posId, at) {
  const to = channelId(kv, 'wins');
  return to && buyPing(posId, at) ? async () => { const card = await tradeJob('buy', posId, at)(); return { ...card, to, msg: { ...card.msg, ...buyPing(posId, at) } }; } : null;
}
// The wins channel gets a second copy of the card when a whole trade closed with a profit, part-sales included.
export function winJob(posId, at) {
  const to = channelId(kv, 'wins'), p = to && db.prepare('SELECT pnl_usd FROM positions WHERE id = ?').get(posId);
  return p && p.pnl_usd >= 0.005 ? async () => {
    const card = await tradeJob('sell', posId, at)();
    return { ...card, to, msg: { ...card.msg, ...winPing(posId, at) } };
  } : null;
}
function short(n) { n = +n || 0; return n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'K' : n.toFixed(0); }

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
    return { msg: { embed: { color: (main.today || 0) >= 0 ? 0x027756 : 0xbd3549 } }, png, filename: 'daily-pnl.png' };
  };
}
function signalJob(decId) {
  return async () => {
    const d = db.prepare('SELECT * FROM decisions WHERE id = ?').get(decId);
    if (!d) throw new Error('decision gone');
    return { msg: coinBits(d.chain, d.token, 0x075abe), png: signalCard(d, parse(d.steps, [])), filename: `signal-${d.id}.png` };
  };
}

// A notice as a card. A link inside it becomes a button, because a picture cannot be clicked.
export function noticeJob(title, description, good = false) {
  const url = String(description).match(/https:\/\/\S+/)?.[0], text = url ? description.replace(url, 'use the button below.') : description, color = good ? 0x027756 : 0xbd3549, alt = `${title}. ${text}`;
  const components = url ? [{ type: 1, components: [{ type: 2, style: 5, label: 'Open the link', url }] }] : [];
  return async () => {
    try { return { png: sheet({ kicker: 'Paper desk', title, side: good ? 'Back' : null, sideColor: '#027756', blocks: text.split('\n').map(t => ({ text: t })) }), filename: 'notice.png', msg: { alt, components, embed: { color } } }; }
    catch { return { png: null, filename: 'notice', msg: { components, embed: { color, title, description: text } } }; }   // a notice must arrive even if drawing fails
  };
}
export const notify = (title, description, good) => enqueue(noticeJob(title, description, good));
export function testAlert() { return { queued: enqueue(dailyJob('Test card · Daily P&L')) }; }
export function alertPreview(kind) {
  const p = db.prepare('SELECT id FROM positions ORDER BY id DESC LIMIT 1').get();
  return (kind === 'trade' && p ? tradeJob('buy', p.id) : dailyJob())();
}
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
  // John asked on Dec 28 why it buys less. One report, sent once; /bots shows the same any time.
  if (token && !kv.get('buying-sent', false)) setTimeout(() => enqueue(Object.assign(async () => { const m = buyingMessage(); return { png: m.files, filename: 'buying.png', msg: { alt: m.alt, embed: { color: 0x075abe } } }; }, { sent: () => kv.set('buying-sent', true) })), 60e3).unref();
  if (token) startAftermath({ post: (cards, sent) => enqueue(Object.assign(async () => ({ png: cards(), filename: 'after-the-sale.png', msg: { embed: { color: 0x075abe } } }), { sent })) });
  // Dec 28: John saw a win without a ping. The latest win goes out once more in the new layout, with a ping, so he can see both work.
  if (token && !kv.get('new-cards-shown', false)) setTimeout(() => {
    const to = channelId(kv, 'wins'), user = kv.get('ping-user', null), p = db.prepare("SELECT id, closed_at FROM positions WHERE status = 'closed' AND pnl_usd > 0 ORDER BY closed_at DESC LIMIT 1").get();
    if (to && user && p) enqueue(Object.assign(async () => { const card = await tradeJob('sell', p.id, p.closed_at + 5e3)(); return { ...card, to, msg: { ...card.msg, ping: user, content: `<@${user}> Your latest win again, in the new card layout. Wins and buys the bot chose ping you here. Paper trade.` } }; }, { sent: () => kv.set('new-cards-shown', true) }));
  }, 40e3).unref();
  // Start from now: never flood the channel with old trades.
  // One card by itself after this update, so John can see alerts reach Discord without pressing anything.
  // It shows the real results so far. Sent once; a later restart does not repeat it.
  if (token && !kv.get('alert-hello-2', false)) { kv.set('alert-hello-2', true); setTimeout(() => enqueue(dailyJob('Paper desk results so far', true)), 45e3).unref(); }
  if (kv.get('alert-last', null) == null) kv.set('alert-last', db.prepare('SELECT COALESCE(MAX(id),0) m FROM events').get().m);
  let tick = 0;
  setInterval(() => {
    const a = alertSettings(), report = tick++ % 10 === 0;
    if (!a.on || !token) { if (report) me.beat(!token ? 'No Discord token on the server' : 'Alerts are off'); return; }
    let last = kv.get('alert-last', 0);
    const rows = db.prepare("SELECT * FROM events WHERE id > ? AND kind IN ('buy','sell','partial','signal') ORDER BY id LIMIT 20").all(last);
    for (const e of rows) {
      if (queue.length >= capacity - 1) break; // A buy or a win needs two places. Keep the cursor before unscheduled alerts.
      last = e.id;
      if (e.kind === 'buy' && a.buys && e.ref) {
        enqueue(buyJob(+e.ref, e.at), true);
        const call = callJob(+e.ref, e.at);
        if (call) enqueue(call, true);   // ahead of the plain card: it is the one that pings
      }
      else if (e.kind === 'sell' && e.ref) {
        if (a.sells) enqueue(tradeJob('sell', +e.ref, e.at));
        const win = winJob(+e.ref, e.at);
        if (win) enqueue(win);
      }
      else if (e.kind === 'partial' && a.partials && e.ref) enqueue(tradeJob('partial', +e.ref, e.at));
      else if (e.kind === 'signal' && a.signals && e.ref) enqueue(signalJob(+e.ref));
    }
    kv.set('alert-last', last);
    // Daily card once a day at the chosen Eastern-time hour.
    const dayKey = etDay();
    if (a.daily && etParts().h === a.dailyHour && kv.get('alert-daily', '') !== dayKey) { if (enqueue(dailyJob())) kv.set('alert-daily', dayKey); }
    const err = kv.get('alert-error', null);
    if (!err && report) me.beat(`Watching for trades · channel …${a.channelId.slice(-4)}`);
  }, 1e3).unref();   // a fill reaches Discord within a second or two
}
