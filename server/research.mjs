// Research bot: watches every coin in John's wallets, using only free sources that need no account or key.
//   Market   DEX Screener: price, volume and liquidity moves on the coin's deepest pool.
//   Trades   GeckoTerminal: single trades over $2,000 on that pool (big buyers and sellers).
//   News     Google News search feed for the coin's name and ticker.
//   Reddit   public search for the ticker (Reddit sometimes refuses servers; the bot then waits 6 hours).
//   Website  the coin's own site, checked for changes.
//   Discord  new messages in John's archived servers that mention the coin (from the Discord collector).
// The coin list comes from the holdings watcher through the bot hub, so a new position is picked up on its own.
// Each finding is tagged bullish, bearish or notable from plain keyword and number rules. It never writes a thesis.
// Pacing: one coin per round, a round every 2 minutes, slower sources on longer timers, so every free limit holds.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { bot, post, latest } from './bots.mjs';

const ROUND_MS = 2 * 60e3;
const EVERY = { market: 6 * 60e3, trades: 6 * 60e3, news: 30 * 60e3, reddit: 45 * 60e3, site: 6 * 3600e3, discord: 10 * 60e3 };
const BIG_TRADE = 2000;          // USD
const KEEP = 500;                 // findings kept in total
const UA = 'Mozilla/5.0 (compatible; lujurus-research/1.0)';
const GT_NET = { solana: 'solana', bsc: 'bsc', base: 'base', robinhood: 'robinhood', ethereum: 'eth' };
// Names that are ordinary words get extra words so news searches stay about the coin.
const SEARCH = {
  MEMESTOCK: '"memestock" (crypto OR token OR GMEB OR BNB)',
  CATE: '"CATE" (cat OR coin OR token OR solana)',
  BONER: '"BONER" (coin OR token OR "Robinhood Chain" OR HIMS)',
  JUGGERNAUT: '"JUGGERNAUT" (coin OR token OR "Robinhood Chain")',
};

const BULL = /\b(list(ed|ing)s?|partner(ship)?s?|launch(es|ed)?|integrat(es|ed|ion)|burn(s|ed)?|buy ?back|all[- ]time high|ath|surg(e|es|ed|ing)|rall(y|ies|ied)|soar(s|ed|ing)?|breakout|pump(s|ed|ing)?|bullish|record|milestone|approv(al|ed)|upgrade|airdrop|whale(s)? (buy|accumulat)|trending)\b/i;
const BEAR = /\b(rug(ged| pull)?|scam|hack(ed)?|exploit(ed)?|delist(ed|ing)?|dump(s|ed|ing)?|crash(es|ed)?|plung(e|es|ed)|lawsuit|sec (charges|sues)|investigation|bearish|sell[- ]off|drain(ed)?|warning|liquidity (removed|pulled))\b/i;
const tag = text => BEAR.test(text) ? 'bearish' : BULL.test(text) ? 'bullish' : 'notable';

let file = null, store = { findings: [], coins: {} }, me = null, discordSearch = null, holdingsRead = null;

export function startResearch(dataDir, { searchDiscord, readHoldings }) {
  file = path.join(dataDir, 'research.json');
  try { store = { ...store, ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch {}
  discordSearch = searchDiscord; holdingsRead = readHoldings;
  me = bot('research', { name: 'Research bot', does: 'Watches your coins for news, Reddit posts, big trades, price and liquidity moves, website changes and Discord mentions.' });
  setTimeout(round, 20e3);
  setInterval(round, ROUND_MS).unref();
}
function save() { try { fs.writeFileSync(file + '.tmp', JSON.stringify(store)); fs.renameSync(file + '.tmp', file); } catch (e) { console.error('research save failed:', e.message); } }

async function get(url, source, { as = 'json', ms = 12000, headers = {} } = {}) {
  me.use(source);
  const r = await fetch(url, { headers: { 'User-Agent': UA, ...headers }, signal: AbortSignal.timeout(ms), redirect: 'follow' });
  if (r.status === 403 || r.status === 429) { const e = new Error(source + ' refused (' + r.status + ')'); e.refused = true; throw e; }
  if (!r.ok) throw new Error(source + ' answered ' + r.status);
  return as === 'json' ? r.json() : r.text();
}

// The coins to watch: what the holdings watcher last posted to the hub, or a fresh read.
async function coins() {
  let h = latest('holdings');
  if (!h || Date.now() - h.at > 20 * 60e3) { try { await holdingsRead(); } catch {} h = latest('holdings'); }
  return (h && h.data.coins) || Object.values(store.coins).map(c => c.coin).filter(Boolean);
}

function add(coin, f) {
  const id = crypto.createHash('sha1').update(coin.id + '|' + f.source + '|' + (f.ref || f.url || f.title)).digest('hex').slice(0, 16);
  if (store.findings.some(x => x.id === id)) return false;
  const item = { id, coin: coin.name, coinId: coin.id, at: f.at || Date.now(), seen: Date.now(), source: f.source, title: String(f.title).slice(0, 300), url: f.url || null, tag: f.tag || tag(f.title), detail: f.detail || null };
  store.findings.push(item);
  store.findings.sort((a, b) => a.at - b.at);
  if (store.findings.length > KEEP) store.findings.splice(0, store.findings.length - KEEP);
  post('research', 'research', item, id);
  return true;
}
const due = (st, k) => Date.now() - (st['t_' + k] || 0) >= EVERY[k] && Date.now() >= (st['wait_' + k] || 0);

let turn = 0, busy = false;
async function round() {
  if (busy || me.paused) { if (me.paused) me.beat('Paused'); return; }
  busy = true;
  try {
    const list = await coins();
    if (!list.length) { me.beat('Waiting for the holdings watcher to list your coins'); return; }
    const coin = list[turn++ % list.length];
    const st = store.coins[coin.id] || (store.coins[coin.id] = {});
    st.coin = { id: coin.id, name: coin.name, chain: coin.chain, address: coin.address };
    let found = 0, errors = [];
    for (const [k, fn] of [['market', market], ['trades', trades], ['news', news], ['reddit', reddit], ['site', site], ['discord', discord]]) {
      if (me.paused || !due(st, k)) continue;
      me.beat(`Checking ${k} for ${coin.name}`);
      try { found += await fn(coin, st); st['t_' + k] = Date.now(); st['err_' + k] = null; }
      catch (e) {
        st['t_' + k] = Date.now(); st['err_' + k] = e.message;
        if (e.refused) st['wait_' + k] = Date.now() + (k === 'reddit' ? 6 * 3600e3 : 15 * 60e3);
        if (!e.refused) errors.push(e.message);
      }
    }
    save();
    const task = `Checked ${coin.name}${found ? ` · ${found} new` : ''} · next: ${list[turn % list.length].name}`;
    if (errors.length) me.fail(errors.join('; '), task); else me.done(task);
  } catch (e) { me.fail(e, 'Round failed: ' + e.message); }
  finally { busy = false; }
}

async function market(coin, st) {
  const pairs = await get(`https://api.dexscreener.com/tokens/v1/${coin.chain}/${coin.address}`, 'dexscreener');
  const same = a => coin.chain === 'solana' ? a === coin.address : String(a).toLowerCase() === coin.address.toLowerCase();
  const p = (pairs || []).filter(x => x.chainId === coin.chain && same(x.baseToken && x.baseToken.address)).sort((a, b) => (b.liquidity?.usd || 0) - (a.liquidity?.usd || 0))[0];
  if (!p) return 0;
  st.pool = p.pairAddress; st.site = (p.info?.websites || [])[0]?.url || st.site || null;
  const ch = p.priceChange || {}, vol = p.volume || {}, liq = +p.liquidity?.usd || 0;
  let n = 0;
  const day = new Date().toISOString().slice(0, 13);
  if (Math.abs(ch.h1) >= 15) n += add(coin, { source: 'market', ref: 'h1:' + day, title: `${coin.name} ${ch.h1 > 0 ? 'up' : 'down'} ${Math.abs(ch.h1).toFixed(1)}% in the last hour`, url: p.url, tag: ch.h1 > 0 ? 'bullish' : 'bearish' });
  const hourAvg = (+vol.h24 || 0) / 24;
  if (+vol.h1 > 3 * hourAvg && +vol.h1 > 5000) n += add(coin, { source: 'market', ref: 'vol:' + day, title: `${coin.name} volume spike: $${Math.round(vol.h1).toLocaleString('en-US')} this hour, ${(vol.h1 / hourAvg).toFixed(1)}× the 24h hourly average`, url: p.url, tag: 'notable' });
  if (st.liq && liq) {
    const d = (liq - st.liq) / st.liq;
    if (Math.abs(d) >= 0.2) n += add(coin, { source: 'market', ref: 'liq:' + day, title: `${coin.name} pool liquidity ${d > 0 ? 'added' : 'pulled'}: ${(d * 100).toFixed(0)}% to $${Math.round(liq).toLocaleString('en-US')}`, url: p.url, tag: d > 0 ? 'bullish' : 'bearish' });
  }
  st.liq = liq; st.price = +p.priceUsd; st.mc = +(p.marketCap || p.fdv) || null;
  return n;
}

async function trades(coin, st) {
  if (!st.pool) return 0;
  const j = await get(`https://api.geckoterminal.com/api/v2/networks/${GT_NET[coin.chain] || coin.chain}/pools/${st.pool}/trades?trade_volume_in_usd_greater_than=${BIG_TRADE}`, 'geckoterminal');
  let n = 0;
  const since = st.lastTrade || Date.now() - 24 * 3600e3;
  for (const t of (j.data || []).map(x => x.attributes)) {
    const at = Date.parse(t.block_timestamp); if (!(at > since)) continue;
    const usd = +t.volume_in_usd, buy = t.kind === 'buy';
    n += add(coin, { source: 'trades', ref: t.tx_hash, at, title: `Big ${buy ? 'buy' : 'sell'}: $${Math.round(usd).toLocaleString('en-US')} of ${coin.name}`, url: null, tag: buy ? 'bullish' : 'bearish', detail: { wallet: t.tx_from_address, tx: t.tx_hash } });
    st.lastTrade = Math.max(st.lastTrade || 0, at);
  }
  return n;
}

const decode = s => s.replace(/<!\[CDATA\[|\]\]>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/<[^>]+>/g, '').trim();
async function news(coin) {
  const q = SEARCH[coin.name.toUpperCase()] || `"${coin.name}" (crypto OR token OR coin)`;
  const xml = await get('https://news.google.com/rss/search?' + new URLSearchParams({ q: q + ' when:7d', hl: 'en-US', gl: 'US', ceid: 'US:en' }), 'google-news', { as: 'text' });
  let n = 0;
  for (const it of xml.split('<item>').slice(1, 21)) {
    const title = decode((it.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || ''), url = decode((it.match(/<link>([\s\S]*?)<\/link>/) || [])[1] || '');
    const at = Date.parse((it.match(/<pubDate>([\s\S]*?)<\/pubDate>/) || [])[1] || '') || Date.now();
    if (title && url) n += add(coin, { source: 'news', ref: url, at, title, url });
  }
  return n;
}

async function reddit(coin) {
  const j = await get('https://www.reddit.com/search.json?' + new URLSearchParams({ q: `"${coin.name}"`, sort: 'new', t: 'week', limit: '25' }), 'reddit');
  let n = 0;
  for (const c of (j.data?.children || []).map(x => x.data)) {
    const text = c.title + ' ' + (c.selftext || '').slice(0, 400);
    if (!new RegExp('\\b' + coin.name.replace(/[^\w]/g, '') + '\\b', 'i').test(text)) continue;
    n += add(coin, { source: 'reddit', ref: c.id, at: c.created_utc * 1000, title: `r/${c.subreddit}: ${c.title}`, url: 'https://www.reddit.com' + c.permalink, tag: tag(text) });
  }
  return n;
}

async function site(coin, st) {
  if (!st.site || !/^https?:\/\//.test(st.site)) return 0;
  const html = (await get(st.site, 'website', { as: 'text', ms: 10000, headers: { Accept: 'text/html' } })).slice(0, 400000);
  const text = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const hash = crypto.createHash('sha1').update(text).digest('hex');
  const changed = st.siteHash && st.siteHash !== hash;
  st.siteHash = hash;
  return changed ? add(coin, { source: 'website', ref: hash, title: `${coin.name}'s website changed`, url: st.site, tag: 'notable' }) : 0;
}

async function discord(coin, st) {
  if (!discordSearch) return 0;
  const since = st.lastDiscord || new Date(Date.now() - 3 * 864e5).toISOString();
  const hits = await discordSearch(coin.name, since);
  let n = 0;
  for (const m of hits) {
    n += add(coin, { source: 'discord', ref: m.id, at: Date.parse(m.at), title: `${m.server} · ${m.author}: ${String(m.content).slice(0, 220)}`, url: null });
    post('research', 'discord-mention', { coin: coin.name, ...m }, m.id);
    if (m.at > (st.lastDiscord || '')) st.lastDiscord = m.at;
  }
  return n;
}

// For HQ and the Vault: newest first, optionally for one coin (name or chain:address).
export function findings(coin, limit = 60) {
  const c = String(coin || '').toLowerCase();
  const list = store.findings.filter(f => !c || f.coin.toLowerCase() === c || f.coinId.toLowerCase() === c);
  const sources = {};
  for (const [id, st] of Object.entries(store.coins)) if (!c || st.coin?.name?.toLowerCase() === c || id.toLowerCase() === c)
    for (const k of Object.keys(EVERY)) sources[k] = { last: st['t_' + k] || null, error: st['err_' + k] || null };
  return { at: Date.now(), coin: coin || null, sources, findings: list.slice(-limit).reverse() };
}
