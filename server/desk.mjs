// Trading desk: the shared room John's paper-trading bots work in. Paper money only: there is no wallet,
// key, signing or real order code anywhere in these bots, and nothing here can move real funds.
//   Scanner   finds coins everywhere it can see them and keeps live prices on them.          (scanner.mjs)
//   Analyst   thinks each coin through (basics, chart, safety, story) and says BUY, WATCH or REJECT. (analyst.mjs)
//   Risk      decides which lanes may take a signal and how big: limits, cooldowns, daily loss.  (risk.mjs)
//   Executor  fills paper orders at a fresh price with fees, price impact and slippage.         (executor.mjs)
//   Manager   watches every open position and calls the exits: stop, take profit, trailing.     (manager.mjs)
//   Brain     follows what happened next to every coin judged, bought or not, learns from it,
//             and feeds that back to the Analyst; also benches setups that keep losing.        (brain.mjs)
//   Backup    copies the desk to safe backups and checks the database stays healthy.          (backup.mjs)
//   Bridge    connects the desk to HQ (the Trade bot page) and to the bot hub feed.               (bridge.mjs)
// One bot with one pot of paper money (John, Dec 31). Until then six "lanes" traded side by side with $1,000 each; oneBot() below joined them.
// Its trades are stored under the lane id 'main', and was_lane says which part made an older one.
// Hand-offs go through this desk's tables: candidates → decisions → orders → positions → outcomes.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const DEFAULTS = {
  chains: ['solana'],
  startBalance: 1000,
  positionPct: 4, maxPositionUsd: 80, maxOpen: 12,
  minLiquidity: 8000, minMcap: 10000, maxMcap: 8000000, minAgeMin: 15, maxAgeHours: 96,
  maxRunPct: 140,            // how far above its 60-minute low a coin may already be
  stopLossPct: 15, tp1Pct: 35, tp1SellPct: 50, trailPct: 35, timeStopMin: 2880, maxHoldHours: 720,
  adaptiveSizing: true, minScore: 62, requireChart: true, requireSafety: true, cooldownHours: 12, dailyLossPct: 12,
  convictionUsd: 250, addUsd: 30, addStepPct: 15, maxAdds: 3,   // conviction.mjs
  feePct: 1, slipPct: 0.5, learning: true, benchLosers: true,
  lanes: { main: true },
};
// What each setting may be. Anything else sent to the desk is ignored.
const RULES = {
  convictionUsd: [0, 500], addUsd: [0, 100], addStepPct: [5, 100], maxAdds: [0, 5],
  startBalance: [100, 1e6], positionPct: [0.5, 25], maxPositionUsd: [1, 250], maxOpen: [1, 20],
  minLiquidity: [1000, 1e7], minMcap: [1000, 1e9], maxMcap: [1e4, 1e11], minAgeMin: [0, 1440], maxAgeHours: [1, 24 * 90],
  maxRunPct: [10, 2000], stopLossPct: [3, 60], tp1Pct: [5, 500], tp1SellPct: [10, 100], trailPct: [3, 60],
  timeStopMin: [10, 10080], maxHoldHours: [1, 1440], minScore: [30, 95], cooldownHours: [0, 168], dailyLossPct: [2, 100],
  feePct: [0, 5], slipPct: [0, 5],
};
const BOOLS = ['adaptiveSizing', 'requireChart', 'requireSafety', 'learning', 'benchLosers'];
// The one bot. wants() in risk.mjs holds the ways it finds a coin.
export const LANES = {
  main: { name: 'Bot', does: 'Buys what the Analyst calls BUY, older coins that suddenly wake up included, and a coin just under the score when it is both early and moving. Sells part at your target and lets the rest ride; conviction plays get more room.' },
};
// How a trade is sold. Every trade uses the exit settings, except a conviction play, which gets room for a big run:
// a quarter is sold at +100%, and once it has been up 50% the stop follows 35% under the peak.
export const RIDE = { tp1Pct: 100, tp1SellPct: 25, trailPct: 35, trailFrom: 50, timeStopMin: 3 * 1440, maxHoldHours: 30 * 24 };
export const exitRules = (p, s) => p?.conviction ? { ...s, ...RIDE } : s;
// No coin is too old. Past maxAgeHours it must be waking up (wakingUp), and then it may be bought. Its decision carries "old":true.
// d: the Scanner's snapshot of a coin. Quiet coins that suddenly trade again show it in the last hour.
export function wakingUp(d) {
  const v = d.vol || {}, tx = (d.tx && d.tx.h1) || {}, trades = (tx.buys || 0) + (tx.sells || 0), pc = d.pc || {};
  // Sudden: this hour is 3 times the day's average. Building: the last 6 hours are 3 times the 18 before, and it is still going.
  const sudden = v.h24 > 0 && v.h1 / (v.h24 / 24) >= 3 && (+pc.h1 || 0) >= 8;
  const building = v.h6 > 0 && v.h24 > v.h6 && (v.h6 / 6) / ((v.h24 - v.h6) / 18) >= 3 && v.h1 >= v.h6 / 6 && (+pc.h6 || 0) >= 15 && (+pc.h1 || 0) >= 3;
  return (d.liq || 0) >= 25e3 && (v.h1 || 0) >= 5e3 && (sudden || building) && (+pc.m5 || 0) > -5 && trades >= 30 && tx.buys / trades >= 0.55;
}
export const CHAINS = { solana: { gecko: 'solana', label: 'Solana' }, bsc: { gecko: 'bsc', label: 'BNB Chain', hp: 56 }, base: { gecko: 'base', label: 'Base', hp: 8453 }, robinhood: { gecko: 'robinhood', label: 'Robinhood Chain' }, ethereum: { gecko: 'eth', label: 'Ethereum', hp: 1 } };
// The settings that change how it trades; a change gives a new strategy version so results stay comparable.
const STRATEGY = ['adaptiveSizing', 'feePct', 'slipPct', 'positionPct', 'maxPositionUsd', 'maxOpen', 'minLiquidity', 'minMcap', 'maxMcap', 'minAgeMin', 'maxAgeHours', 'maxRunPct',
  'stopLossPct', 'tp1Pct', 'tp1SellPct', 'trailPct', 'timeStopMin', 'maxHoldHours', 'minScore', 'requireChart', 'requireSafety', 'chains', 'learning', 'benchLosers'];

export let db = null;
// Entry market caps used to be saved from the moment of deciding, not of buying. Put right once, from the same decision's price.
export const fixEntryCaps = () => db.prepare(`UPDATE positions SET entry_mcap = (SELECT d.mcap * positions.entry_price / d.price FROM decisions d WHERE d.id = positions.decision_id)
  WHERE entry_price > 0 AND EXISTS (SELECT 1 FROM decisions d WHERE d.id = positions.decision_id AND d.mcap > 0 AND d.price > 0)`).run().changes;
export function openDesk(dataDir) {
  if (db) return db;
  db = new DatabaseSync(path.join(dataDir, 'desk.sqlite'));
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT);
    CREATE TABLE IF NOT EXISTS candidates (key TEXT PRIMARY KEY, chain TEXT, token TEXT, pair TEXT, symbol TEXT, name TEXT, first_seen INTEGER, last_seen INTEGER,
      sources TEXT, data TEXT, samples TEXT, checked_at INTEGER DEFAULT 0, score REAL, verdict TEXT, note TEXT);
    CREATE TABLE IF NOT EXISTS decisions (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER, chain TEXT, token TEXT, pair TEXT, symbol TEXT, name TEXT,
      verdict TEXT, score REAL, base_score REAL, brain_adj REAL, setup TEXT, price REAL, mcap REAL, liq REAL, features TEXT, steps TEXT, version TEXT,
      taken INTEGER DEFAULT 0, lane TEXT, peak_1h REAL, trough_1h REAL, peak_4h REAL, trough_4h REAL, out_15m REAL, out_1h REAL, out_4h REAL,
      last_ratio REAL, label INTEGER, done INTEGER DEFAULT 0, checked_at INTEGER DEFAULT 0, misses INTEGER DEFAULT 0);
    CREATE INDEX IF NOT EXISTS d_at ON decisions (at);
    CREATE INDEX IF NOT EXISTS d_open ON decisions (done, at);
    CREATE INDEX IF NOT EXISTS d_tok ON decisions (token, at);
    CREATE TABLE IF NOT EXISTS positions (id INTEGER PRIMARY KEY AUTOINCREMENT, lane TEXT, chain TEXT, token TEXT, pair TEXT, symbol TEXT, name TEXT,
      opened_at INTEGER, entry_price REAL, entry_mcap REAL, entry_liq REAL, size_usd REAL, qty REAL, remaining REAL, cost_usd REAL,
      peak_price REAL, stop_price REAL, tp1_done INTEGER DEFAULT 0, last_price REAL, last_mcap REAL, last_liq REAL, last_seen INTEGER,
      status TEXT DEFAULT 'open', closed_at INTEGER, exit_reason TEXT, proceeds_usd REAL DEFAULT 0, pnl_usd REAL, decision_id INTEGER, version TEXT, setup TEXT, score REAL);
    CREATE TABLE IF NOT EXISTS known (key TEXT PRIMARY KEY, chain TEXT, token TEXT, seen INTEGER, created INTEGER, checked INTEGER DEFAULT 0);
    CREATE INDEX IF NOT EXISTS p_sizing ON positions (lane, version, status, closed_at);
    CREATE INDEX IF NOT EXISTS p_status ON positions (status, lane);
    CREATE TABLE IF NOT EXISTS fills (id INTEGER PRIMARY KEY AUTOINCREMENT, position_id INTEGER, at INTEGER, side TEXT, quote_price REAL, fill_price REAL,
      qty REAL, usd REAL, fee_usd REAL, impact_pct REAL, reason TEXT);
    CREATE TABLE IF NOT EXISTS equity (at INTEGER, lane TEXT, equity REAL, cash REAL, open_value REAL);
    CREATE INDEX IF NOT EXISTS e_at ON equity (lane, at);
    CREATE TABLE IF NOT EXISTS orders (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER, lane TEXT, side TEXT, decision_id INTEGER, position_id INTEGER,
      chain TEXT, token TEXT, pair TEXT, symbol TEXT, name TEXT, usd REAL, fraction REAL, reason TEXT, status TEXT DEFAULT 'pending', note TEXT, tries INTEGER DEFAULT 0, done_at INTEGER);
    CREATE INDEX IF NOT EXISTS o_status ON orders (status);
    CREATE INDEX IF NOT EXISTS o_position ON orders (position_id, side);
    CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER, bot TEXT, kind TEXT, text TEXT, ref TEXT);`);
  try { db.exec('ALTER TABLE decisions ADD COLUMN lanes TEXT'); } catch { /* already there */ }
  for (const c of ['health REAL', 'health_at INTEGER', 'mood TEXT', 'health_why TEXT']) try { db.exec('ALTER TABLE positions ADD COLUMN ' + c); } catch { /* already there */ }
  for (const c of ['conviction TEXT', 'first_usd REAL', 'adds INTEGER DEFAULT 0', 'was_lane TEXT']) try { db.exec('ALTER TABLE positions ADD COLUMN ' + c); } catch { /* already there */ }
  for (const c of ['big REAL', 'conviction TEXT']) try { db.exec('ALTER TABLE orders ADD COLUMN ' + c); } catch { /* already there */ }
  if (!kv.get('entry-caps', false)) { fixEntryCaps(); kv.set('entry-caps', true); }
  // Dec 28: John wants coins held for days or weeks. Saved settings still at the old defaults move to the new ones, once.
  if (!kv.get('longer-holds', false)) {
    const s = kv.get('settings', null), old = { maxHoldHours: 24, timeStopMin: 60, maxOpen: 5 };
    if (s) { for (const [k, v] of Object.entries(old)) if (s[k] === v) s[k] = DEFAULTS[k]; kv.set('settings', s); }
    kv.set('longer-holds', true);
  }
  // Dec 28: he also wants every chain where coins really run. He had switched the other three on himself; Ethereum joins them, once.
  if (!kv.get('ethereum-on', false)) {
    const s = kv.get('settings', null);
    if (s?.chains?.length > 1 && !s.chains.includes('ethereum')) kv.set('settings', { ...s, chains: [...s.chains, 'ethereum'] });
    kv.set('ethereum-on', true);
  }
  if (!kv.get('one-bot', false)) oneBot(dataDir);
  // Dec 31: more money in the coins it believes in. A saved 100 is the old default, not a choice.
  if (!kv.get('conviction-250', false)) { const s = kv.get('settings', null); if (s?.convictionUsd === 100) kv.set('settings', { ...s, convictionUsd: 250 }); kv.set('conviction-250', true); }
  return db;
}

// Dec 31: John wants one bot instead of six parts that could hold the same coin twice. Runs once.
// The money of all parts becomes one pot, two open trades in one coin become one, and the balance history is added up.
// A full copy of the desk is saved first, as desk-before-one-bot.sqlite, so nothing is lost.
const PARTS = ['main', 'runner', 'revival', 'early', 'momentum', 'random'];
export function oneBot(dataDir) {
  const s = kv.get('settings', null), used = db.prepare('SELECT 1 FROM positions LIMIT 1').get() || db.prepare('SELECT 1 FROM equity LIMIT 1').get();
  if (!used) { kv.set('one-bot', Date.now()); return; }
  const copy = path.join(dataDir, 'desk-before-one-bot.sqlite');
  if (!fs.existsSync(copy)) { fs.rmSync(copy + '.part', { force: true }); db.exec(`VACUUM INTO '${(copy + '.part').replace(/'/g, "''")}'`); fs.renameSync(copy + '.part', copy); }
  db.exec('BEGIN IMMEDIATE');
  try {
    const each = s?.startBalance ?? 1000, start = Object.fromEntries(PARTS.map(id => [id, kv.get('start-' + id, each)])), total = PARTS.reduce((n, id) => n + start[id], 0);
    db.prepare("UPDATE orders SET status = 'cancelled', note = 'the bot became one', done_at = ? WHERE status = 'pending'").run(Date.now());   // the Manager asks again for a sale within seconds
    db.exec('UPDATE positions SET was_lane = lane WHERE was_lane IS NULL');
    for (const list of Object.values(Object.groupBy(db.prepare("SELECT * FROM positions WHERE status = 'open' ORDER BY cost_usd DESC, id").all(), p => p.chain + ':' + p.token))) if (list.length > 1) joinOpen(list);
    // Balance history: every moment is the sum of the parts. A part that did not exist yet counts with its starting money.
    const at = new Map(); for (const r of db.prepare('SELECT at, lane, equity, cash, open_value FROM equity ORDER BY at').all()) at.set(r.at, { ...at.get(r.at), [r.lane]: r });
    db.exec('DELETE FROM equity'); const put = db.prepare("INSERT INTO equity (at, lane, equity, cash, open_value) VALUES (?, 'main', ?, ?, ?)"), add = (m, k, or) => PARTS.reduce((n, id) => n + (m[id]?.[k] ?? or(id)), 0);
    for (const [t, m] of at) put.run(t, add(m, 'equity', id => start[id]), add(m, 'cash', id => start[id]), add(m, 'open_value', () => 0));
    db.exec("UPDATE positions SET lane = 'main'; UPDATE orders SET lane = 'main'");
    kv.set('start-main', total); kv.set('daystop-main', null); kv.set('positions-sent', 0);
    // The rest of a winner now rides like Runner's did; the first part is still sold at the target in settings.
    if (s) kv.set('settings', { ...s, lanes: { main: s.lanes?.main !== false }, startBalance: total, trailPct: Math.max(35, s.trailPct || 0), maxHoldHours: Math.max(720, s.maxHoldHours || 0) });
    // Results saved under "your exit settings" were tested with the old ones.
    for (const t of ['after_sale', 'long_plans']) try { db.exec(`UPDATE ${t} SET plans = REPLACE(plans, '"now":', '"before":') WHERE plans IS NOT NULL`); } catch { /* no such table yet */ }
    try { db.exec("UPDATE posts SET channel = 'green' WHERE channel = 'wins'"); } catch { /* no posts yet */ }
    db.prepare("INSERT INTO events (at, bot, kind, text) VALUES (?, 'desk', 'settings', ?)").run(Date.now(), `All parts became one bot with one pot of paper money, started with $${total}.`);
    kv.set('one-bot', Date.now()); db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}
// Several open trades in one coin become the biggest one: same money in, same coins held, same profit to the cent.
function joinOpen([p, ...rest]) {
  const all = [p, ...rest], sum = k => all.reduce((n, x) => n + (x[k] || 0), 0), qty = sum('qty'), entry = all.reduce((n, x) => n + x.qty * x.entry_price, 0) / qty, tp1 = Math.max(...all.map(x => x.tp1_done || 0));
  // The loosest of their stops, as the rest now rides further; the Manager raises it again from the peak.
  db.prepare(`UPDATE positions SET qty = ?, remaining = ?, cost_usd = ?, size_usd = ?, proceeds_usd = ?, first_usd = ?, adds = ?, opened_at = ?, entry_price = ?, entry_mcap = CASE WHEN entry_mcap > 0 THEN entry_mcap * ? ELSE entry_mcap END,
    peak_price = ?, stop_price = ?, tp1_done = ?, conviction = ? WHERE id = ?`)
    .run(qty, sum('remaining'), sum('cost_usd'), sum('size_usd'), sum('proceeds_usd'), all.reduce((n, x) => n + (x.first_usd || x.cost_usd), 0), Math.max(...all.map(x => x.adds || 0)), Math.min(...all.map(x => x.opened_at)), entry, entry / p.entry_price,
      Math.max(...all.map(x => x.peak_price || 0)), Math.min(...all.map(x => x.stop_price || Infinity)), tp1, all.find(x => x.conviction)?.conviction ?? null, p.id);
  const moved = kv.get('moved-over', {}), key = p.chain + ':' + p.token;
  for (const x of rest) {
    db.prepare('UPDATE fills SET position_id = ? WHERE position_id = ?').run(p.id, x.id); db.prepare('UPDATE orders SET position_id = ? WHERE position_id = ?').run(p.id, x.id);
    db.prepare("UPDATE events SET ref = ? WHERE bot = 'executor' AND ref = ?").run(String(p.id), String(x.id));
    try { db.prepare('UPDATE posts SET position = ? WHERE position = ?').run(p.id, x.id); } catch { /* no posts yet */ }
    db.prepare('DELETE FROM positions WHERE id = ?').run(x.id);
  }
  if (moved[key]) { moved[key].id = p.id; kv.set('moved-over', moved); }
}

export const kv = {
  get(k, d = null) { const r = db.prepare('SELECT v FROM kv WHERE k = ?').get(k); if (!r) return d; try { return JSON.parse(r.v); } catch { return d; } },
  set(k, v) { db.prepare('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run(k, JSON.stringify(v)); },
};

export function settings() {
  const saved = kv.get('settings', {}), s = { ...DEFAULTS, ...saved, lanes: { main: saved.lanes?.main !== false } };
  s.maxPositionUsd = Math.min(250, s.maxPositionUsd);
  return s;
}
export function saveSettings(input) {
  const cur = settings(), out = { ...cur }, changed = [];
  for (const [k, [lo, hi]] of Object.entries(RULES)) {
    if (input[k] === undefined || input[k] === '') continue;
    const n = Number(input[k]);
    if (!Number.isFinite(n)) return { error: `${k} must be a number` };
    const v = Math.min(hi, Math.max(lo, n));
    if (v !== cur[k]) { out[k] = v; changed.push(k); }
  }
  for (const k of BOOLS) if (typeof input[k] === 'boolean' && input[k] !== cur[k]) { out[k] = input[k]; changed.push(k); }
  if (input.lanes && typeof input.lanes === 'object') {
    const l = { ...cur.lanes };
    for (const k of Object.keys(LANES)) if (typeof input.lanes[k] === 'boolean') l[k] = input.lanes[k];
    if (JSON.stringify(l) !== JSON.stringify(cur.lanes)) { out.lanes = l; changed.push('lanes'); }
  }
  if (Array.isArray(input.chains)) {
    const c = [...new Set(input.chains.filter(x => CHAINS[x]))];
    if (!c.length) return { error: 'Pick at least one chain' };
    if (c.join() !== cur.chains.join()) { out.chains = c; changed.push('chains'); }
  }
  if (out.minMcap >= out.maxMcap) return { error: 'The lowest market cap must be below the highest' };
  kv.set('settings', out);
  if (changed.length) log('desk', 'settings', `Settings changed: ${changed.join(', ')}. Strategy ${version(out)}.`);
  return { ok: true, settings: out, version: version(out), changed };
}
export function version(s = settings()) {
  const pick = { rules: 3, ...Object.fromEntries(STRATEGY.map(k => [k, s[k]])) };   // rules: raised when the way it sells changes
  return 'v' + crypto.createHash('sha1').update(JSON.stringify(pick)).digest('hex').slice(0, 6);
}
// The desk is running unless John stopped it. Each bot also has its own pause on the Bots tab.
export const running = () => kv.get('running', true);

export function log(botId, kind, text, ref = null) {
  db.prepare('INSERT INTO events (at, bot, kind, text, ref) VALUES (?, ?, ?, ?, ?)').run(Date.now(), botId, kind, String(text).slice(0, 400), ref == null ? null : String(ref));
}
export function events(limit = 60, since = 0) {
  return db.prepare('SELECT * FROM events WHERE id > ? ORDER BY id DESC LIMIT ?').all(since, limit);
}

/* ---------- outside sources, each with its own budget so free limits always hold ---------- */
const UA = 'Mozilla/5.0 (compatible; lujurus-desk/1.0)';
const BUDGET = { dex: 200, dexMeta: 40, gecko: 7, rug: 20, honeypot: 15, goplus: 12, news: 3, pump: 6, chain: 30 };   // requests per minute
// GeckoTerminal refuses bursts (measured Jan 2: one every 6 s is fine, several at once is a 429), and each refusal used to cost two
// minutes without charts or lists. Requests to it are spaced out instead. Lists wait for their turn. A chart waits only for a coin whose own
// price history is still too short to stand in. patient: true, or the most it may wait in ms.
// GoPlus turns away everything past about 15 a minute. The server's address gets a little less from GeckoTerminal than others do.
const GAP = { gecko: 8000, goplus: 5000 }, REST = { gecko: 60e3 }, turnAt = {};
export const gapFor = (source, patient, now = Date.now()) => { const g = GAP[source]; if (!g) return 0; const at = Math.max(now, turnAt[source] || 0), wait = at - now; if (wait > (patient === true ? 45e3 : +patient || 0)) return null; turnAt[source] = at + g; return wait; };
const spent = {}, cool = {};
export const health = {};   // per source: ok and error counts today, last error
export function canUse(source) {
  const now = Date.now();
  if (cool[source] && cool[source] > now) return false;
  const list = spent[source] || (spent[source] = []);
  while (list.length && list[0] < now - 60e3) list.shift();
  return list.length < (BUDGET[source] || 30);
}
// John's clock: everything the desk shows or counts by day uses Eastern time (New York, with daylight saving).
export const TZ = 'America/New_York';
const ETF = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
export function etParts(t = Date.now()) { const o = {}; for (const p of ETF.formatToParts(new Date(t))) o[p.type] = +p.value; return { y: o.year, m: o.month, d: o.day, h: o.hour % 24, mi: o.minute }; }
export function etDayStart(t = Date.now()) {
  // Midnight can have a different offset from the current hour on DST change days.
  const p = etParts(t);
  const midnight = Date.UTC(p.y, p.m - 1, p.d);
  let guess = midnight + 5 * 3600e3;
  for (let i = 0; i < 2; i++) {
    const local = etParts(guess);
    guess += midnight - Date.UTC(local.y, local.m - 1, local.d, local.h, local.mi);
  }
  return guess;
}
export const etDay = (t = Date.now()) => { const p = etParts(t); return `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`; };
export const etStamp = t => new Date(t).toLocaleString('en-US', { timeZone: TZ, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' ET';
const day = () => etDay();
function mark(source, ok, err) {
  const h = health[source] || (health[source] = { day: day(), ok: 0, err: 0, last: null, cooling: 0 });
  if (h.day !== day()) Object.assign(h, { day: day(), ok: 0, err: 0 });
  if (ok) h.ok++; else { h.err++; h.last = { at: Date.now(), message: String(err).slice(0, 160) }; }
  h.cooling = cool[source] && cool[source] > Date.now() ? cool[source] : 0;
}
// A source that answers but says it is too busy: counted as an error, so /bots and the updates show it.
export const broke = (source, why) => { if (health[source]?.ok) health[source].ok--; cool[source] = Date.now() + 60e3; mark(source, false, why); };
// get(url, source, me): me is the calling bot's hub handle, so its card shows its own source use.
// Two bots asking for the same address at the same moment share one request (and one unit of budget).
const inflight = new Map();
export function get(url, source, me, opt = {}) {
  const key = source + ' ' + url;
  if (inflight.has(key)) return inflight.get(key);
  const p = getOnce(url, source, me, opt).finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}
// Independent check straight from the Solana blockchain (public RPC, free, no key), so the desk does not
// have to take a third-party safety report on trust.
const RPCS = ['https://api.mainnet-beta.solana.com', 'https://solana-rpc.publicnode.com'];
export async function rpc(method, params, me) {
  let last;
  for (const u of RPCS) {
    if (!canUse('chain')) { const e = new Error('chain checks are resting to stay inside the free limit'); e.budget = true; throw e; }
    spent.chain.push(Date.now()); if (me) me.use('chain');
    try {
      const r = await fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': UA }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(10000) });
      if (!r.ok) throw new Error('chain RPC answered ' + r.status);
      const j = await r.json(); if (j.error) throw new Error('chain RPC: ' + (j.error.message || 'error'));
      mark('chain', true); return j.result;
    } catch (e) { last = e; mark('chain', false, e.message); }
  }
  throw last;
}
async function getOnce(url, source, me, { as = 'json', ms = 12000, headers = {}, patient = true, missing = false } = {}) {
  if (!canUse(source)) { const e = new Error(source + ' is resting to stay inside its free limit'); e.budget = true; throw e; }
  const wait = gapFor(source, patient);
  if (wait === null) { const e = new Error(source + ' is busy with other questions'); e.budget = true; throw e; }
  spent[source].push(Date.now() + wait);
  if (wait) await new Promise(r => setTimeout(r, wait));
  if (me) me.use(source);
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: as === 'json' ? 'application/json' : '*/*', ...headers }, signal: AbortSignal.timeout(ms) });
    if (r.status === 429 || r.status === 403) { const rest = r.status === 403 ? 30 * 60e3 : REST[source] || 120e3; cool[source] = Date.now() + rest; const e = new Error(`${source} refused (${r.status}); resting ${Math.round(rest / 60e3)} min`); e.refused = true; throw e; }
    if (missing && r.status === 404) { mark(source, true); return null; }   // "I do not know this one" is an answer, not a failure
    if (!r.ok) throw new Error(`${source} answered ${r.status}`);
    const out = as === 'json' ? await r.json() : await r.text();
    mark(source, true);
    return out;
  } catch (e) { mark(source, false, e.message); throw e; }
}

// Historical extremes without independent confirmation stay in SQLite for review.
// This is a quality screen for statistics only, never a trading rule.
export const REVIEWABLE = '(peak_4h IS NULL OR peak_4h < 1000) AND (trough_4h IS NULL OR trough_4h > 0.001) AND COALESCE(misses,0) < 30';
export const sameAddress = (chain, a, b) => chain === 'solana' ? a === b : a?.toLowerCase() === b?.toLowerCase();
export const matchesPool = (row, quote) => !!quote && (!row.pair || sameAddress(row.chain, row.pair, quote.pairAddress));

// Current pair data for many tokens on one chain (30 per request). Picks each token's deepest pool, or the given pair.
export async function pairs(chain, tokens, me, want = {}) {
  const out = new Map();
  const same = (a, b) => sameAddress(chain, a, b);
  for (let i = 0; i < tokens.length; i += 30) {
    const batch = tokens.slice(i, i + 30);
    const list = await get(`https://api.dexscreener.com/tokens/v1/${chain}/${batch.join(',')}`, 'dex', me);
    if (!Array.isArray(list)) throw new Error('Invalid pair response');
    for (const p of list) {
      if (!p || (p.chainId && p.chainId !== chain) || !p.pairAddress ||
          !Number.isFinite(+p.priceUsd) || +p.priceUsd <= 0) continue;
      const t = p.baseToken && p.baseToken.address; if (!t) continue;
      const key = batch.find(x => same(x, t)); if (!key) continue;
      const prev = out.get(key), pin = want[key];
      if (pin) { if (same(p.pairAddress, pin)) out.set(key, p); continue; }
      if (!prev || (p.liquidity?.usd || 0) > (prev.liquidity?.usd || 0)) out.set(key, p);
    }
  }
  return out;
}

/* ---------- paper fills: fee, price impact from pool depth, and a little slippage, on every buy and sell ---------- */
export function fillBuy(usd, price, liq, s = settings()) {
  const fee = usd * s.feePct / 100;
  const impact = Math.min(0.5, (usd - fee) / Math.max(1, liq / 2));
  const fill = price * (1 + impact) * (1 + s.slipPct / 100);
  return { fee, impact, fill, qty: (usd - fee) / fill };
}
export function fillSell(qty, price, liq, s = settings()) {
  const gross0 = qty * price;
  const impact = Math.min(0.5, gross0 / Math.max(1, liq / 2));
  const fill = price * (1 - impact) * (1 - s.slipPct / 100);
  const gross = qty * fill, fee = gross * s.feePct / 100;
  return { fee, impact, fill, usd: gross - fee };
}

/* ---------- features in buckets, used by the Analyst for scoring and by the Brain for learning ---------- */
const tier = (v, cuts, names) => { if (v == null || !Number.isFinite(v)) return 'unknown'; for (let i = 0; i < cuts.length; i++) if (v < cuts[i]) return names[i]; return names[names.length - 1]; };
export const BUCKET_LABEL = {
  chain: 'Chain', liq: 'Liquidity', mcap: 'Market cap', age: 'Age', run: 'Already up from 60-min low', h1: '1-hour change', buys: 'Buyers vs sellers (1 h)',
  vol: 'Volume pace', setup: 'Setup', socials: 'Socials and website', heat: 'Same-name coins (48 h)', news: 'News about the name', attention: 'Paid attention',
  safety: 'Safety check', holders: 'Holder spread', insiders: 'Insider wallets', chart: 'Chart data', trending: 'Trending lists', discord: 'Mentioned in your Discord',
};
export function buckets(f) {
  return {
    chain: f.chain,
    liq: tier(f.liq, [25e3, 60e3, 150e3, 500e3], ['under $25k', '$25k–60k', '$60k–150k', '$150k–500k', 'over $500k']),
    mcap: tier(f.mcap, [100e3, 300e3, 1e6, 5e6], ['under $100k', '$100k–300k', '$300k–1M', '$1M–5M', 'over $5M']),
    age: tier(f.ageMin, [60, 360, 1440, 4320, 86400], ['under 1 h', '1–6 h', '6–24 h', '1–3 days', '3–60 days', 'over 60 days']),
    run: tier(f.run, [20, 50, 100, 200], ['under 20%', '20–50%', '50–100%', '100–200%', 'over 200%']),
    h1: tier(f.h1, [-10, 5, 25, 60], ['down over 10%', 'flat', 'up 5–25%', 'up 25–60%', 'up over 60%']),
    buys: tier(f.buyShare, [0.45, 0.55, 0.65], ['more sellers', 'even', 'more buyers', 'mostly buyers']),
    vol: tier(f.volPace, [0.7, 1.3, 2.5], ['slowing', 'steady', 'speeding up', 'surging']),
    setup: f.setup || 'none',
    socials: f.socials >= 2 ? '2 or more' : f.socials === 1 ? 'one' : 'none',
    heat: f.copies == null ? 'unknown' : f.copies === 0 ? 'only one' : f.leader ? 'several, this one leads' : 'several, a copy',
    news: f.news == null ? 'unknown' : f.news >= 3 ? '3 or more stories' : f.news >= 1 ? '1–2 stories' : 'none',
    attention: f.boosted ? 'boosted' : f.takeover ? 'community takeover' : 'none',
    safety: f.safety || 'unknown',
    chart: f.chart ? 'candles' : 'no candles',
    trending: f.trending ? 'trending' : 'not trending',
    discord: f.discord ? 'yes' : 'no',
    holders: tier(f.top10, [15, 25, 35], ['top 10 under 15%', 'top 10 15–25%', 'top 10 25–35%', 'top 10 over 35%']),
    insiders: f.insiders == null ? 'unknown' : f.insiders === 0 ? 'none' : 'some',
  };
}

// A lane's money: cash = start − money spent on buys + money back from sells; equity adds open positions at the last price.
export function lane(laneId, s = settings()) {
  const start = kv.get('start-' + laneId, s.startBalance);
  const r = db.prepare(`SELECT COALESCE(SUM(cost_usd),0) spent, COALESCE(SUM(proceeds_usd),0) back,
    COALESCE(SUM(CASE WHEN status='open' THEN remaining * COALESCE(last_price, entry_price) ELSE 0 END),0) openv,
    COALESCE(SUM(CASE WHEN status='closed' THEN pnl_usd ELSE 0 END),0) realized,
    SUM(CASE WHEN status='open' THEN 1 ELSE 0 END) open FROM positions WHERE lane = ?`).get(laneId);
  const cash = start - r.spent + r.back;
  return { lane: laneId, start, cash, openValue: r.openv, equity: cash + r.openv, realized: r.realized, open: r.open || 0 };
}
// Closed-trade numbers for a lane. A take-profit part-sale and the final sale count as one trade.
export function laneStats(laneId, since = 0) {
  const rows = db.prepare("SELECT * FROM positions WHERE lane = ? AND status = 'closed' AND closed_at >= ? ORDER BY closed_at").all(laneId, since);
  const wins = rows.filter(r => r.pnl_usd > 0), losses = rows.filter(r => r.pnl_usd <= 0);
  const gw = wins.reduce((a, r) => a + r.pnl_usd, 0), gl = -losses.reduce((a, r) => a + r.pnl_usd, 0);
  const pct = r => (r.proceeds_usd / r.cost_usd - 1) * 100;
  const reasons = {};
  for (const r of rows) reasons[r.exit_reason] = (reasons[r.exit_reason] || 0) + 1;
  // Worst fall from a high point in the lane's equity history.
  let peak = -Infinity, dd = 0;
  for (const e of db.prepare('SELECT equity FROM equity WHERE lane = ? AND at >= ? ORDER BY at').all(laneId, since)) { peak = Math.max(peak, e.equity); dd = Math.max(dd, peak > 0 ? (peak - e.equity) / peak : 0); }
  return {
    trades: rows.length, wins: wins.length, winRate: rows.length ? wins.length / rows.length : null,
    pnl: gw - gl, profitFactor: gl > 0 ? gw / gl : null, avgPnl: rows.length ? (gw - gl) / rows.length : null,
    avgWinPct: wins.length ? wins.reduce((a, r) => a + pct(r), 0) / wins.length : null, avgLossPct: losses.length ? losses.reduce((a, r) => a + pct(r), 0) / losses.length : null,
    best: rows.length ? Math.max(...rows.map(pct)) : null, worst: rows.length ? Math.min(...rows.map(pct)) : null,
    avgHoldMin: rows.length ? rows.reduce((a, r) => a + (r.closed_at - r.opened_at), 0) / rows.length / 60e3 : null, reasons, maxDrawdown: dd,
  };
}
// Saved JSON, or d when it is missing or broken.
export const parse = (x, d = null) => { try { return x ? JSON.parse(x) ?? d : d; } catch { return d; } };
export const num = x => { if (x == null || x === "") return null; const n = Number(x); return Number.isFinite(n) ? n : null; };
export const usd = n => n == null ? '--' : (n < 0 ? '-$' : '$') + Math.abs(n).toLocaleString('en-US', { maximumFractionDigits: Math.abs(n) < 10 ? 2 : 0 });
