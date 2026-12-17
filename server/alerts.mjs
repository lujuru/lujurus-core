// Alerts: posts paper-trade cards (PNG pictures in the site's theme) to one Discord channel through the bot
// already in your server. Messages carry the coin, its contract address and the result. They never link to
// HQ or name it: the pictures say "Paper desk" and nothing else.
import { bot } from './bots.mjs';
import { db, kv, settings, lane, laneStats, LANES, events } from './desk.mjs';
import { tradeCard, dailyCard, signalCard } from './cards.mjs';
import { reasonText } from './executor.mjs';

const API = 'https://discord.com/api/v10';
export const ALERT_DEFAULTS = { on: true, channelId: '1583180536955015351', buys: true, sells: true, partials: true, signals: false, daily: true, dailyHour: 23 };
const parse = (x, d) => { try { return x ? JSON.parse(x) : d; } catch { return d; } };
export const alertSettings = () => ({ ...ALERT_DEFAULTS, ...kv.get('alerts', {}) });
export function saveAlerts(b) {
  const cur = alertSettings(), out = { ...cur };
  for (const k of ['on', 'buys', 'sells', 'partials', 'signals', 'daily']) if (k in b) out[k] = !!b[k];
  if ('dailyHour' in b) out.dailyHour = Math.max(0, Math.min(23, Math.round(+b.dailyHour) || 0));
  if ('channelId' in b && /^\d{15,25}$/.test(String(b.channelId).trim())) out.channelId = String(b.channelId).trim();
  kv.set('alerts', out);
  return out;
}

let me = null, token = null, busy = false;
const queue = [];
const usd = n => (n < 0 ? '-$' : '$') + Math.abs(n).toFixed(2);

async function send(content, png, filename) {
  const a = alertSettings();
  if (!token) throw new Error('DISCORD_TOKEN is not set on the server');
  const fd = new FormData();
  fd.append('payload_json', JSON.stringify({ content, allowed_mentions: { parse: [] }, attachments: [{ id: 0, filename }] }));
  fd.append('files[0]', new Blob([png], { type: 'image/png' }), filename);
  const r = await fetch(`${API}/channels/${a.channelId}/messages`, { method: 'POST', headers: { Authorization: 'Bot ' + token, 'User-Agent': 'DiscordBot (paper-desk, 1.0)' }, body: fd });
  if (r.status === 429) { const j = await r.json().catch(() => ({})); const e = new Error('Discord asked to wait'); e.wait = (j.retry_after || 5) * 1000; throw e; }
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

function enqueue(job) { if (queue.length < 40) queue.push(job); pump(); }
async function pump() {
  if (busy) return; busy = true;
  try {
    while (queue.length) {
      const job = queue[0];
      try { const { content, png, filename } = await job(); await send(content, png, filename); queue.shift(); me.done(`Sent ${filename}`); }
      catch (e) {
        if (e.wait) { await new Promise(r => setTimeout(r, Math.min(e.wait, 60e3))); continue; }
        queue.shift(); kv.set('alert-error', { at: Date.now(), text: e.message }); me.fail(e, 'Could not post a card to Discord');
      }
      await new Promise(r => setTimeout(r, 2000));
    }
  } finally { busy = false; }
}

// Card for a buy / sell / partial event (ref = position id).
export function tradeJob(kind, posId, at = Date.now()) {
  return async () => {
    const p = db.prepare('SELECT * FROM positions WHERE id = ?').get(posId);
    if (!p) throw new Error('position ' + posId + ' is gone');
    const side = kind === 'buy' ? 'buy' : kind === 'partial' ? 'partial' : 'sell';
    const fills = db.prepare('SELECT * FROM fills WHERE position_id = ? ORDER BY at').all(posId);
    const f = side === 'buy' ? fills.find(x => x.side === 'buy') : [...fills].reverse().find(x => x.side !== 'buy') || {};
    const d = p.decision_id ? db.prepare('SELECT setup, score FROM decisions WHERE id = ?').get(p.decision_id) : null;
    const pnl = side === 'sell' ? p.pnl_usd : null;
    const png = tradeCard(side, p, { at, usd: f.usd || p.cost_usd, pnl, fill: f.fill_price, fraction: p.cost_usd ? (f.usd || 0) / p.cost_usd : 0.5,
      reasonText: reasonText(p.exit_reason || f.reason || ''), setup: p.setup || d?.setup, score: p.score ?? d?.score, s: settings() });
    const lineTop = side === 'buy' ? `🟦 **Paper buy · ${p.symbol}** · ${usd(f.usd || p.cost_usd)} at ~$${short(p.entry_mcap)} cap`
      : side === 'partial' ? `🟩 **Paper take-profit · ${p.symbol}** · ${usd(f.usd || 0)} back`
      : `${pnl >= 0 ? '🟩' : '🟥'} **Paper sell · ${p.symbol}** · ${pnl >= 0 ? '+' : ''}${usd(pnl)} (${((p.proceeds_usd / p.cost_usd - 1) * 100).toFixed(1)}%) · ${reasonText(p.exit_reason)}`;
    return { content: `${lineTop}\n${p.chain} CA: \`${p.token}\``, png, filename: `${side}-${(p.symbol || 'coin').replace(/[^\w-]/g, '').slice(0, 20) || 'coin'}-${p.id}.png` };
  };
}
function short(n) { n = +n || 0; return n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'K' : n.toFixed(0); }

export function dailyJob(title = 'Daily P&L') {
  return async () => {
    const s = settings(), since = Date.now() - 24 * 3600e3;
    const lanes = Object.entries(LANES).filter(([id]) => s.lanes[id]).map(([id, l]) => {
      const a = lane(id, s), st = laneStats(id, since);
      return { id, name: l.name, equity: a.equity, start: a.start, today: st.pnl, trades: st.trades, winRate: st.winRate, open: a.open };
    });
    const series = db.prepare("SELECT at, equity FROM equity WHERE lane = 'main' AND at >= ? ORDER BY at").all(since).map(r => [r.at, r.equity]);
    const png = dailyCard({ at: Date.now(), lanes, series, title });
    const main = lanes.find(l => l.id === 'main') || lanes[0] || { today: 0, equity: 0 };
    return { content: `📊 **${title}** · main lane ${main.today >= 0 ? '+' : ''}${usd(main.today || 0)} in 24h · equity ${usd(main.equity || 0)}`, png, filename: 'daily-pnl.png' };
  };
}
function signalJob(decId) {
  return async () => {
    const d = db.prepare('SELECT * FROM decisions WHERE id = ?').get(decId);
    if (!d) throw new Error('decision gone');
    return { content: `🔎 **Buy signal · ${d.symbol}** · score ${Math.round(d.score)}\n${d.chain} CA: \`${d.token}\``, png: signalCard(d, parse(d.steps, [])), filename: `signal-${d.id}.png` };
  };
}

export function testAlert() { enqueue(dailyJob('Test card · Daily P&L')); return { queued: true }; }
export function alertPreview(kind) {
  const p = db.prepare('SELECT id FROM positions ORDER BY id DESC LIMIT 1').get();
  return (kind === 'trade' && p ? tradeJob('buy', p.id) : dailyJob())();
}
export function alertStatus() { return { settings: alertSettings(), token: !!token, lastSent: kv.get('alert-sent', null), lastError: kv.get('alert-error', null), queued: queue.length }; }

export function startAlerts() {
  token = process.env.DISCORD_TOKEN || null;
  me = bot('alerts', { name: 'Alerts', does: 'Posts paper-trade picture cards (coin, contract address, P&L) to your Discord channel.' });
  // Start from now: never flood the channel with old trades.
  if (kv.get('alert-last', null) == null) kv.set('alert-last', db.prepare('SELECT COALESCE(MAX(id),0) m FROM events').get().m);
  setInterval(() => {
    const a = alertSettings();
    if (!a.on || !token) { me.beat(!token ? 'No Discord token on the server' : 'Alerts are off'); return; }
    let last = kv.get('alert-last', 0);
    const rows = db.prepare("SELECT * FROM events WHERE id > ? AND kind IN ('buy','sell','partial','signal') ORDER BY id LIMIT 20").all(last);
    for (const e of rows) {
      last = e.id;
      if (e.kind === 'buy' && a.buys && e.ref) enqueue(tradeJob('buy', +e.ref, e.at));
      else if (e.kind === 'sell' && a.sells && e.ref) enqueue(tradeJob('sell', +e.ref, e.at));
      else if (e.kind === 'partial' && a.partials && e.ref) enqueue(tradeJob('partial', +e.ref, e.at));
      else if (e.kind === 'signal' && a.signals && e.ref) enqueue(signalJob(+e.ref));
    }
    kv.set('alert-last', last);
    // Daily card once a day at the chosen UTC hour.
    const now = new Date(), dayKey = now.toISOString().slice(0, 10);
    if (a.daily && now.getUTCHours() === a.dailyHour && kv.get('alert-daily', '') !== dayKey) { kv.set('alert-daily', dayKey); enqueue(dailyJob()); }
    const err = kv.get('alert-error', null);
    if (!err) me.beat(`Watching for trades · channel …${a.channelId.slice(-4)}`);
  }, 10e3).unref();
}
