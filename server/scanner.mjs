// Scanner: finds coins people are paying attention to right now and keeps them in a live pool for the Analyst.
//   Where it looks (all free, no account):
//     DEX Screener   newest boosts, most-boosted, newest token profiles, community takeovers  (every 2 min)
//     GeckoTerminal  trending pools on each chain you trade                                    (every 5 min)
//                    brand-new pools on each chain, to get in early                            (every 3 min)
//                    the busiest pools on each chain, every exchange, and each launchpad      (one page a minute)
//     Pump.fun       its most active coins and the one closest to graduating (Solana)          (every 2 min)
//     Its own memory: solid coins it saw before, checked again for a comeback (every 5 min, for the Revival lane)
//   New coins still have to pass the Analyst's age, liquidity and safety checks before anything is bought.
//   Every minute it refreshes price, liquidity, volume and buyer/seller counts for the whole pool and keeps
//   its own price history per coin, so the Analyst can see the move without waiting for a chart warm-up.
//   Coins that drop off every list for 6 hours leave the pool, unless the Trader holds them.
import { bot, post } from './bots.mjs';
import { db, get, pairs, settings, running, log, CHAINS, num, wakingUp, OLD_MAX_DAYS } from './desk.mjs';

const ROUND = 60e3, META_EVERY = 2 * 60e3, TREND_EVERY = 5 * 60e3, KEEP_MS = 6 * 3600e3, SAMPLES = 180;
let me = null, lastMeta = 0, lastPump = 0;
const lastTrend = {}, lastNew = {}, lastComeback = {}, lastBusy = {}, busyPage = {};
// Launchpads with real trading, by GeckoTerminal's name for them. A coin that leaves one for an exchange is found by the busiest-pools pages.
export const PADS = { solana: ['stonkfun', 'raydium-launchlab', 'letsbonk-fun', 'meteora-dbc', 'bags-fm', 'pump-fun'], bsc: ['four-meme'], base: ['zora-base', 'virtuals-base', 'bankr'], robinhood: ['pons-v3', 'virtuals-robinhood', 'clanker-robinhood'], ethereum: [] };
const BUSY_PAGES = 5;
// GeckoTerminal's free limit is shared by every chain, so each round asks for one chain: the one that has waited longest.
export const turn = (last, chains, every, now) => { const c = chains.filter(x => now - (last[x] || 0) > every).sort((a, b) => (last[a] || 0) - (last[b] || 0))[0]; if (c) last[c] = now; return c ? [c] : []; };
const NEW_EVERY = 3 * 60e3, PUMP_EVERY = 2 * 60e3;

export function startScanner() {
  me = bot('scanner', { name: 'Scanner', does: 'Finds coins people are paying attention to (DEX Screener boosts, profiles, takeovers and GeckoTerminal trending) and keeps live prices on them.' });
  setTimeout(round, 8e3);
  setInterval(round, ROUND).unref();
}

async function discover(s) {
  const found = new Map();   // chain:token -> { chain, token, sources:Set, boosted, takeover, trending }
  const add = (chain, token, src, extra = {}) => {
    if (!s.chains.includes(chain) || !token) return;
    const k = chain + ':' + token;
    const f = found.get(k) || { chain, token, sources: new Set() };
    f.sources.add(src); Object.assign(f, extra); found.set(k, f);
  };
  const now = Date.now();
  if (now - lastMeta > META_EVERY) {
    lastMeta = now;
    const feeds = [['token-boosts/latest/v1', 'boost', { boosted: true }], ['token-boosts/top/v1', 'top boost', { boosted: true }],
      ['token-profiles/latest/v1', 'new profile', {}], ['community-takeovers/latest/v1', 'takeover', { takeover: true }]];
    for (const [p, src, extra] of feeds) {
      try { const list = await get('https://api.dexscreener.com/' + p, 'dexMeta', me); for (const x of Array.isArray(list) ? list : []) add(x.chainId, x.tokenAddress, src, extra); }
      catch (e) { if (!e.refused && !e.budget) me.fail(e, 'A DEX Screener list did not answer'); }
    }
  }
  {
    for (const chain of turn(lastTrend, s.chains, TREND_EVERY, now)) {
      try {
        const j = await get(`https://api.geckoterminal.com/api/v2/networks/${CHAINS[chain].gecko}/trending_pools?page=1`, 'gecko', me);
        for (const p of j.data || []) {
          const id = p.relationships && p.relationships.base_token && p.relationships.base_token.data && p.relationships.base_token.data.id;
          if (id) add(chain, id.slice(id.indexOf('_') + 1), 'trending', { trending: true });
        }
      } catch (e) { if (!e.budget && !e.refused) me.fail(e, 'GeckoTerminal trending did not answer'); }
    }
  }
  {
    for (const chain of turn(lastNew, s.chains, NEW_EVERY, now)) {
      try {
        const j = await get(`https://api.geckoterminal.com/api/v2/networks/${CHAINS[chain].gecko}/new_pools?page=1`, 'gecko', me);
        for (const p of j.data || []) {
          const a = p.attributes || {}, id = p.relationships && p.relationships.base_token && p.relationships.base_token.data && p.relationships.base_token.data.id;
          if (id && +a.reserve_in_usd >= s.minLiquidity / 2) add(chain, id.slice(id.indexOf('_') + 1), 'new pool', { fresh: true });
        }
      } catch (e) { if (!e.budget && !e.refused) me.fail(e, 'GeckoTerminal new pools did not answer'); }
    }
  }
  // The pools with the most trades today on a whole chain: PancakeSwap, Uniswap, Aerodrome, pump.fun and every other exchange or
  // launchpad there. One page of 20 a minute, chains in turn: 5 pages of busiest pools, then each launchpad's own list. This is how a coin nobody paid to promote is still found.
  for (const chain of turn(lastBusy, s.chains, 55e3, now)) {
    const pads = PADS[chain] || [], page = busyPage[chain] = (busyPage[chain] || 0) % (BUSY_PAGES + pads.length) + 1, pad = pads[page - BUSY_PAGES - 1];
    try {
      const j = await get(`https://api.geckoterminal.com/api/v2/networks/${CHAINS[chain].gecko}/${pad ? `dexes/${pad}/pools?page=1&sort=h24_volume_usd_desc` : `pools?page=${page}&sort=h24_tx_count_desc`}`, 'gecko', me);
      for (const p of j.data || []) {
        const a = p.attributes || {}, id = p.relationships?.base_token?.data?.id, born = Date.parse(a.pool_created_at);
        if (id && +a.reserve_in_usd >= s.minLiquidity / 2 && !(now - born > OLD_MAX_DAYS * 864e5)) add(chain, id.slice(id.indexOf('_') + 1), pad ? 'launchpad' : 'busy pool');
      }
    } catch (e) { if (!e.budget && !e.refused) me.fail(e, 'GeckoTerminal busiest pools did not answer'); }
  }
  if (s.chains.includes('solana') && now - lastPump > PUMP_EVERY) {
    lastPump = now;
    // Pump.fun's own site feed is unofficial and moves between addresses. Try each known address; a 404 or a
    // refusal is not an error (DEX Screener's lists still carry pump.fun coins), it only rests this source.
    const H = { headers: { Origin: 'https://pump.fun', Referer: 'https://pump.fun/', Accept: 'application/json' } };
    const FEEDS = [
      ['pump.fun active', ['https://frontend-api-v3.pump.fun/coins/currently-live?offset=0&limit=50&includeNsfw=false', 'https://frontend-api-v3.pump.fun/coins?offset=0&limit=50&sort=last_trade_timestamp&order=DESC&includeNsfw=false', 'https://frontend-api.pump.fun/coins?offset=0&limit=50&sort=last_trade_timestamp&order=DESC&includeNsfw=false']],
      ['pump.fun king of the hill', ['https://frontend-api-v3.pump.fun/coins/king-of-the-hill?includeNsfw=false', 'https://frontend-api.pump.fun/coins/king-of-the-hill?includeNsfw=false']],
    ];
    let any = false;
    for (const [src, urls] of FEEDS) {
      for (const u of urls) {
        try {
          const j = await get(u, 'pump', me, H);
          const list = Array.isArray(j) ? j : Array.isArray(j && j.coins) ? j.coins : j && j.mint ? [j] : [];
          for (const c of list) if (c.mint && (+c.usd_market_cap || 0) >= Math.min(s.minMcap, 25000)) add('solana', c.mint, src, { pump: true });
          any = true; break;
        } catch (e) { if (e.budget || e.refused) break; }
      }
    }
    if (!any) lastPump = now + 6 * 3600e3 - PUMP_EVERY; // rest pump.fun for 6 hours, quietly
  }
  await comebacks(s, add);
  return found;
}

// Older coins that trade again. Two free ways to notice them: GeckoTerminal's fastest risers of the last hour, and
// coins this Scanner saw before with real liquidity and socials. Only coins past Main's age limit are added here.
const COMEBACK_EVERY = 5 * 60e3, RECHECK = 300;
export async function comebacks(s, add, force = false) {
  const now = Date.now(), limit = s.maxAgeHours * 3600e3;
  if (!s.lanes.revival) return;
  const old = created => created && now - created > limit && now - created <= OLD_MAX_DAYS * 864e5;
  for (const chain of force ? s.chains : turn(lastComeback, s.chains, COMEBACK_EVERY, now)) {
    try {
      const j = await get(`https://api.geckoterminal.com/api/v2/networks/${CHAINS[chain].gecko}/trending_pools?page=1&duration=1h`, 'gecko', me);
      for (const p of j.data || []) { const id = p.relationships?.base_token?.data?.id; if (id && old(Date.parse(p.attributes?.pool_created_at))) add(chain, id.slice(id.indexOf('_') + 1), 'rising again'); }
    } catch (e) { if (!e.budget && !e.refused) me.fail(e, 'GeckoTerminal risers did not answer'); }
    const rows = db.prepare("SELECT key, token FROM known WHERE chain = ? AND created < ? AND created >= ? AND key NOT IN (SELECT key FROM candidates) ORDER BY checked LIMIT ?").all(chain, now - limit, now - OLD_MAX_DAYS * 864e5, RECHECK);
    if (!rows.length) continue;
    try {
      const got = await pairs(chain, rows.map(r => r.token), me);
      for (const r of rows) {
        const p = got.get(r.token);
        db.prepare('UPDATE known SET checked = ? WHERE key = ?').run(now, r.key);
        if (p && old(p.pairCreatedAt) && wakingUp(snapshot(p, {}))) add(chain, r.token, 'waking up');
      }
    } catch (e) { if (!e.budget && !e.refused) me.fail(e, 'Older coins did not refresh'); }
  }
  db.prepare('DELETE FROM known WHERE created < ?').run(now - OLD_MAX_DAYS * 864e5);
}
// Worth remembering: real liquidity, a real size and someone behind it.
const remember = (r, d, now) => { if (d.created && d.liq >= 25e3 && d.mcap >= 100e3 && d.socials >= 1) db.prepare('INSERT INTO known (key, chain, token, seen, created) VALUES (?, ?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET seen = excluded.seen').run(r.key, r.chain, r.token, now, d.created); };

function snapshot(p, f) {
  const info = p.info || {};
  const socials = (info.socials || []).filter(x => x && x.url);
  const sites = (info.websites || []).filter(x => x && x.url && !/(^|\.)(x|twitter)\.com\//i.test(x.url));
  return {
    price: num(p.priceUsd), liq: num(p.liquidity && p.liquidity.usd), mcap: num(p.marketCap) ?? num(p.fdv), fdv: num(p.fdv),
    created: p.pairCreatedAt || null, pc: p.priceChange || {}, tx: p.txns || {}, vol: p.volume || {},
    socials: socials.length + (sites.length ? 1 : 0), socialTypes: socials.map(x => x.type).filter(Boolean), site: sites[0] ? sites[0].url : null,
    dex: p.dexId, quote: p.quoteToken && p.quoteToken.symbol, url: p.url, image: info.imageUrl || null,
    boosted: !!(f.boosted || (p.boosts && p.boosts.active)), takeover: !!f.takeover, trending: !!f.trending,
  };
}

let busy = false;
export async function round() {
  if (busy) return;
  busy = true;
  try { await cycle(); }
  catch (e) { me.fail(e, 'Round failed; retrying next cycle'); }
  finally { busy = false; }
}

async function cycle() {
  if (me.paused || !running()) { me.beat(me.paused ? 'Paused' : 'Desk stopped'); return; }
  const s = settings();
  try {
    me.beat('Looking for coins people are watching');
    const found = await discover(s);
    const now = Date.now();
    // Merge new finds into the pool.
    const up = db.prepare(`INSERT INTO candidates (key, chain, token, first_seen, last_seen, sources) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET last_seen = excluded.last_seen, sources = excluded.sources`);
    let fresh = 0;
    for (const [k, f] of found) {
      const old = db.prepare('SELECT sources, data FROM candidates WHERE key = ?').get(k);
      const src = new Set([...(old ? JSON.parse(old.sources || '[]') : []), ...f.sources]);
      if (!old) fresh++;
      up.run(k, f.chain, f.token, now, now, JSON.stringify([...src]));
      if (old && old.data) { const d = JSON.parse(old.data); d.boosted = d.boosted || !!f.boosted; d.takeover = d.takeover || !!f.takeover; d.trending = !!f.trending || d.trending; db.prepare('UPDATE candidates SET data = ? WHERE key = ?').run(JSON.stringify(d), k); }
      else if (!old) db.prepare('UPDATE candidates SET data = ? WHERE key = ?').run(JSON.stringify({ boosted: !!f.boosted, takeover: !!f.takeover, trending: !!f.trending }), k);
    }
    // Drop coins nobody lists any more, except ones the Trader holds.
    const held = new Set(db.prepare("SELECT chain || ':' || token k FROM positions WHERE status = 'open'").all().map(r => r.k));
    for (const r of db.prepare('SELECT key FROM candidates WHERE last_seen < ?').all(now - KEEP_MS)) if (!held.has(r.key)) db.prepare('DELETE FROM candidates WHERE key = ?').run(r.key);
    // Refresh live numbers for the whole pool, one chain at a time.
    me.beat('Refreshing prices for the pool');
    let refreshed = 0;
    for (const chain of Object.keys(CHAINS)) {
      const rows = db.prepare('SELECT key, token, pair, data, samples FROM candidates WHERE chain = ?').all(chain);
      if (!rows.length) continue;
      const want = Object.fromEntries(rows.filter(r => r.pair).map(r => [r.token, r.pair]));
      let got;
      try { got = await pairs(chain, rows.map(r => r.token), me, want); } catch (e) { me.fail(e, 'Prices did not refresh'); continue; }
      for (const r of rows) {
        const p = got.get(r.token); if (!p) continue;
        const prev = r.data ? JSON.parse(r.data) : {};
        const snap = snapshot(p, prev);
        if (snap.price == null) continue;
        const samples = r.samples ? JSON.parse(r.samples) : [];
        samples.push([Date.now(), snap.price, Math.round(snap.liq || 0)]);
        while (samples.length > SAMPLES) samples.shift();
        db.prepare('UPDATE candidates SET pair = ?, symbol = ?, name = ?, data = ?, samples = ? WHERE key = ?')
          .run(r.pair || p.pairAddress, p.baseToken.symbol || '', p.baseToken.name || '', JSON.stringify(snap), JSON.stringify(samples), r.key);
        remember({ ...r, chain }, snap, Date.now());
        refreshed++;
      }
    }
    const pool = db.prepare('SELECT COUNT(*) n FROM candidates').get().n;
    if (fresh) log('scanner', 'found', `Found ${fresh} new coin${fresh === 1 ? '' : 's'}. Watching ${pool} in total.`);
    post('scanner', 'scanner', { pool, fresh, refreshed, chains: s.chains }, 'scanner-round');
    me.done(`Watching ${pool} coins · ${fresh} new this round`);
  } catch (e) { me.fail(e, 'Round failed; trying again in a minute'); }
}
