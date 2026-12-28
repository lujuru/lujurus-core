// Bridge: connects the trading desk to HQ's Trader tab, and starts the other seven bots.
// HQ checks your password, then asks here with the shared server key. Everything is read from the desk
// database; controls (start, stop, settings, close a position, reset) are the only things that change it.
import { bot, cards } from './bots.mjs';
import { db, kv, openDesk, settings, saveSettings, version, running, log, events, lane, laneStats, LANES, CHAINS, DEFAULTS, health, buckets, etDayStart, exitRules } from './desk.mjs';
import { startScanner } from './scanner.mjs';
import { startAnalyst } from './analyst.mjs';
import { history, MIN_LANE, MIN_GROUP } from './sizing.mjs';
import { startRisk } from './risk.mjs';
import { startExecutor, reasonText } from './executor.mjs';
import { startManager, closeByYou } from './manager.mjs';
import { startBrain, relearn } from './brain.mjs';
import { diary } from './debrief.mjs';
import { posts } from './posts.mjs';
import { startBackup, backups, reviewText } from './backup.mjs';
import { audit } from './audit.mjs';
import { replaceToken } from './token.mjs';
import { startAlerts, alertStatus, saveAlerts, testAlert, alertPreview } from './alerts.mjs';

export const DESK_BOTS = ['bridge', 'scanner', 'analyst', 'risk', 'executor', 'manager', 'brain', 'backup', 'alerts'];
let me = null, lastAsk = 0;

export function startDesk(dataDir, { searchDiscord } = {}) {
  openDesk(dataDir);
  me = bot('bridge', { name: 'Bridge', does: 'Connects the trading desk to HQ (your Trader tab) and to the shared bot feed.' });
  me.beat('Waiting for HQ');
  setInterval(() => me.beat(lastAsk && Date.now() - lastAsk < 10 * 60e3 ? `HQ connected · last asked ${Math.round((Date.now() - lastAsk) / 1000)} s ago` : 'Ready; HQ has not asked in a while'), 60e3).unref();
  startScanner(); startAnalyst({ searchDiscord }); startRisk(); startExecutor(); startManager(); startBrain(); startBackup(dataDir);
  try { startAlerts(); } catch (e) { console.error('alerts did not start', e); }
}

const startOfDay = () => etDayStart();
const parse = (x, d) => { try { return x ? JSON.parse(x) : d; } catch { return d; } };
export function positionOut(p) {
  const { stopLossPct, tp1Pct } = exitRules(p.lane, settings());
  const value = p.status === 'open' ? p.remaining * (p.last_price || p.entry_price) : 0;
  const pnl = p.status === 'open' ? value + p.proceeds_usd - p.cost_usd : p.pnl_usd;
  return { ...p, rules: { stopLossPct, tp1Pct }, value, pnl, pnlPct: p.cost_usd ? pnl / p.cost_usd * 100 : null, move: p.last_price ? (p.last_price / p.entry_price - 1) * 100 : null, exitText: p.exit_reason ? reasonText(p.exit_reason) : null };
}

export function orderFlow(since) {
  const fills = db.prepare(`SELECT COUNT(*) fills, COUNT(CASE WHEN side='buy' THEN 1 END) buys,
    COUNT(CASE WHEN side='sell' THEN 1 END) sells FROM fills WHERE at >= ?`).get(since);
  const orders = db.prepare(`SELECT COUNT(*) orders, COUNT(CASE WHEN side='buy' THEN 1 END) buyOrders
    FROM orders WHERE at >= ?`).get(since);
  const reasons = db.prepare(`SELECT COALESCE(note,status) reason, COUNT(*) n FROM orders
    WHERE at >= ? AND side='buy' AND status IN ('cancelled','failed') GROUP BY COALESCE(note,status) ORDER BY n DESC LIMIT 4`).all(since);
  const blocked = new Map();
  for (const row of db.prepare('SELECT lanes FROM decisions WHERE at >= ? AND lanes IS NOT NULL').all(since)) {
    for (const note of Object.values(parse(row.lanes, {}) || {})) {
      if (typeof note !== 'string' || !note.startsWith('refused: ')) continue;
      const reason = note.slice(9).replace(/^sold this coin .*/, 'cooldown').replace(/^only .*/, 'cash reserved or insufficient').replace(/^.* open and .* pending .*/, 'position limit');
      blocked.set(reason, (blocked.get(reason) || 0) + 1);
    }
  }
  return { ...fills, ...orders, reasons, blocked: [...blocked].map(([reason,n]) => ({ reason,n })).sort((a,b) => b.n-a.n).slice(0,4) };
}

async function overview() {
  const s = settings(), since = startOfDay();
  const lanes = Object.entries(LANES).map(([id, l]) => {
    const a = lane(id, s), all = laneStats(id), today = laneStats(id, since);
    const openNow = db.prepare("SELECT COALESCE(SUM(remaining * COALESCE(last_price, entry_price) + proceeds_usd - cost_usd),0) u FROM positions WHERE lane = ? AND status = 'open'").get(id).u;
    return { id, ...l, enabled: !!s.lanes[id], ...a, stats: all, today: { ...today, pnl: today.pnl + openNow } };
  });
  const open = db.prepare("SELECT * FROM positions WHERE status = 'open' ORDER BY opened_at DESC").all().map(positionOut);
  const counts = db.prepare("SELECT verdict, COUNT(*) n FROM decisions WHERE at >= ? GROUP BY verdict").all(since);
  const pool = db.prepare('SELECT COUNT(*) n FROM candidates').get().n;
  const b = kv.get('brain', {});
  const all = await cards();
  return {
    at: Date.now(), running: running(), version: version(s), paper: true, settings: s,
    lanes, open, pool, today: Object.fromEntries(counts.map(c => [c.verdict, c.n])),
    bots: DESK_BOTS.map(id => all.find(c => c.id === id)).filter(Boolean),
    events: events(50).map(e => ({ ...e })),
    brain: { ready: !!b.ready, samples: b.samples || 0, need: b.need || 40, winRate: b.winRate ?? null, benched: b.benched || [], lessons: (b.lessons || []).slice(0, 3) },
    sources: health,
    // What each bot handed to the next one today: drawn as the pipeline in HQ.
    flow: {
      pool, analysed: counts.reduce((a, c) => a + c.n, 0), buySignals: (counts.find(c => c.verdict === 'BUY') || {}).n || 0,
      ...orderFlow(since),
      sizing: { active: s.learning && s.adaptiveSizing, minLane: MIN_LANE, minGroup: MIN_GROUP, cap: s.maxPositionUsd,
        counts: Object.fromEntries(lanes.filter(l => l.enabled && l.id !== 'random').map(l => [l.name,history(l.id,s,Date.now()).length])) },
      open: open.length, closedToday: db.prepare("SELECT COUNT(*) n FROM positions WHERE status = 'closed' AND closed_at >= ?").get(since).n,
      learned: b.samples || 0, alertsSent: kv.get('alert-sent', null),
    },
  };
}

function decisionsList(q) {
  const where = [], args = [];
  if (q.get('verdict')) { where.push('verdict = ?'); args.push(q.get('verdict')); }
  if (q.get('before')) { where.push('id < ?'); args.push(+q.get('before')); }
  if (q.get('taken') === '1') where.push('taken = 1');
  const limit = Math.min(200, +q.get('limit') || 80);
  return db.prepare(`SELECT id, at, chain, token, pair, symbol, name, verdict, score, base_score, brain_adj, setup, price, mcap, liq, taken, lanes, out_15m, out_1h, out_4h, peak_4h, trough_4h, label, done
    FROM decisions ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT ?`).all(...args, limit).map(d => ({ ...d, lanes: parse(d.lanes, null) }));
}

function brainOut() {
  const b = kv.get('brain', {}), s = settings();
  const laneCompare = Object.keys(LANES).map(id => ({ id, name: LANES[id].name, ...laneStats(id) }));
  const versions = db.prepare("SELECT version, lane, COUNT(*) n, SUM(CASE WHEN pnl_usd > 0 THEN 1 ELSE 0 END) w, SUM(pnl_usd) pnl FROM positions WHERE status = 'closed' GROUP BY version, lane ORDER BY MAX(closed_at) DESC LIMIT 30").all();
  return { ...b, trades: kv.get('trade-lessons', null), diary: diary(20), stops: kv.get('diary-stops', []), audit: audit(7), laneCompare, versions, current: version(s), settings: { stopLossPct: s.stopLossPct, tp1Pct: s.tp1Pct, feePct: s.feePct, slipPct: s.slipPct } };
}

function reset(what) {
  const s = settings();
  const ids = what === 'all' ? Object.keys(LANES) : LANES[what] ? [what] : null;
  if (!ids) return { error: 'Unknown lane' };
  for (const id of ids) {
    const pids = db.prepare('SELECT id FROM positions WHERE lane = ?').all(id).map(r => r.id);
    for (const pid of pids) db.prepare('DELETE FROM fills WHERE position_id = ?').run(pid);
    kv.set('daystop-' + id, null);
    db.prepare('DELETE FROM positions WHERE lane = ?').run(id);
    db.prepare('DELETE FROM orders WHERE lane = ?').run(id);
    db.prepare('DELETE FROM equity WHERE lane = ?').run(id);
    kv.set('start-' + id, s.startBalance);
  }
  log('bridge', 'reset', `${what === 'all' ? 'All lanes' : LANES[what].name + ' lane'} reset to ${'$' + s.startBalance.toLocaleString('en-US')} by you. The Brain keeps what it learned.`);
  return { ok: true };
}

// Returns [status, body] for /api/trader/*.
export async function traderApi(method, pathname, query, body) {
  lastAsk = Date.now();
  me.beat('HQ connected');
  const p = pathname.replace(/^\/api\/trader/, '') || '/';
  if (method === 'GET') {
    if (p === '/' || p === '') return [200, await overview()];
    if (p === '/positions') {
      const status = query.get('status') === 'closed' ? 'closed' : 'open', ln = query.get('lane');
      const rows = db.prepare(`SELECT * FROM positions WHERE status = ? ${ln && LANES[ln] ? 'AND lane = ?' : ''} ORDER BY ${status === 'open' ? 'opened_at' : 'closed_at'} DESC LIMIT ?`)
        .all(...[status, ...(ln && LANES[ln] ? [ln] : []), Math.min(500, +query.get('limit') || 200)]);
      return [200, { positions: rows.map(positionOut) }];
    }
    let m = p.match(/^\/position\/(\d+)$/);
    if (m) {
      const pos = db.prepare('SELECT * FROM positions WHERE id = ?').get(+m[1]);
      if (!pos) return [404, { error: 'Not found' }];
      const fills = db.prepare('SELECT * FROM fills WHERE position_id = ? ORDER BY at').all(pos.id);
      const dec = pos.decision_id ? db.prepare('SELECT * FROM decisions WHERE id = ?').get(pos.decision_id) : null;
      return [200, { position: positionOut(pos), fills, decision: dec && { ...dec, steps: parse(dec.steps, []), features: parse(dec.features, {}), lanes: parse(dec.lanes, null) } }];
    }
    if (p === '/decisions') return [200, { decisions: decisionsList(query) }];
    m = p.match(/^\/decision\/(\d+)$/);
    if (m) {
      const d = db.prepare('SELECT * FROM decisions WHERE id = ?').get(+m[1]);
      if (!d) return [404, { error: 'Not found' }];
      const f = parse(d.features, {});
      const positions = db.prepare('SELECT * FROM positions WHERE decision_id = ?').all(d.id).map(positionOut);
      return [200, { decision: { ...d, steps: parse(d.steps, []), features: f, buckets: buckets(f), lanes: parse(d.lanes, null) }, positions }];
    }
    if (p === '/pool') {
      const rows = db.prepare('SELECT key, chain, token, pair, symbol, name, first_seen, last_seen, sources, data, checked_at, score, verdict, note FROM candidates WHERE data IS NOT NULL').all()
        .map(r => { const d = parse(r.data, {}); return { ...r, data: undefined, sources: parse(r.sources, []), price: d.price, liq: d.liq, mcap: d.mcap, created: d.created, pc: d.pc, tx: d.tx, vol: d.vol, socials: d.socials, url: d.url, image: d.image, boosted: d.boosted, trending: d.trending, takeover: d.takeover }; })
        .filter(r => r.price != null);
      return [200, { pool: rows }];
    }
    if (p === '/brain') return [200, brainOut()];
    if (p === '/equity') {
      const hours = Math.min(24 * 90, +query.get('hours') || 72), since = Date.now() - hours * 3600e3;
      const rows = db.prepare('SELECT at, lane, equity FROM equity WHERE at >= ? ORDER BY at').all(since);
      const out = {};
      for (const r of rows) (out[r.lane] = out[r.lane] || []).push([r.at, +r.equity.toFixed(2)]);
      return [200, { equity: out, start: Object.fromEntries(Object.keys(LANES).map(id => [id, kv.get('start-' + id, settings().startBalance)])) }];
    }
    if (p === '/events') return [200, { events: events(Math.min(300, +query.get('limit') || 100), +query.get('since') || 0) }];
    if (p === '/posts') return [200, { posts: posts(query.get('channel'), +query.get('limit') || 60, +query.get('before') || Infinity) }];
    if (p === '/review') return [200, { text: reviewText(), backups: backups() }];
    if (p === '/alerts') return [200, alertStatus()];
    if (p === '/settings') return [200, { settings: settings(), defaults: DEFAULTS, chains: CHAINS, lanes: LANES, version: version() }];
    return [404, { error: 'Unknown request' }];
  }
  if (method === 'POST') {
    if (p === '/settings') { const r = saveSettings(body || {}); return [r.error ? 400 : 200, r]; }
    if (p === '/alerts') return [200, { settings: saveAlerts(body || {}) }];
    if (p === '/alerts/token') { const r = await replaceToken(body?.token); return [r.error ? 400 : 200, r]; }
    if (p === '/alerts/test') { if (!process.env.DISCORD_TOKEN) return [400, { error: 'DISCORD_TOKEN is not set on the server.' }]; return [200, testAlert()]; }
    if (p === '/control') {
      const a = body && body.action;
      if (a === 'start' || a === 'stop') { kv.set('running', a === 'start'); log('bridge', a, a === 'start' ? 'Desk started by you.' : 'Desk stopped by you. Open positions are still protected by their exits.'); return [200, { ok: true, running: a === 'start' }]; }
      if (a === 'close') return closeByYou(+body.id) ? [200, { ok: true }] : [400, { error: 'That position is not open' }];
      if (a === 'reset') { if (db.prepare("SELECT 1 FROM orders WHERE status = 'pending'").get()) return [409, { error: 'Orders are filling right now. Try again in a few seconds.' }]; const r = reset(body.lane || 'all'); return [r.error ? 400 : 200, r]; }
      if (a === 'forget') { kv.set('sizing-since', Date.now()); db.exec('DELETE FROM decisions WHERE taken = 0'); db.prepare("UPDATE decisions SET label = NULL, done = 1 WHERE taken = 1").run(); kv.set('brain', {}); relearn(); log('bridge', 'forget', 'The Brain forgot everything it learned, by your request. It starts learning again from new coins.'); return [200, { ok: true }]; }
      return [400, { error: 'Unknown action' }];
    }
    return [404, { error: 'Unknown request' }];
  }
  return [405, { error: 'Method not allowed' }];
}
