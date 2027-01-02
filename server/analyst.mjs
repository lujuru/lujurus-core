// Analyst: takes coins from the Scanner's pool and thinks each one through, step by step, saving every step
// so HQ can replay exactly what it saw and why it decided. Verdicts: BUY (hand to Risk), WATCH, REJECT.
//   1 Scanner      where the coin was found and how old it is
//   2 Basics     liquidity, market cap, age, sellers present (no network needed)
//   3 Chart      1-minute candles (GeckoTerminal), or the Scanner's own price history: how far it already ran,
//                trend, volume pace, and which setup it is in: breakout, pullback or steady climb.
//                Coins that already ran too far are refused: buying after the move is how paper bots lose.
//   4 Safety     Solana: RugCheck (mint and freeze authority, holder concentration, liquidity lock).
//                BNB, Base and Robinhood: GoPlus (contract powers, holders, developer, liquidity lock).
//                BNB and Base also: honeypot.is (tries a real buy and sale). Danger is a hard no.
//   5 Story      is there a real reason people care: socials and website, news about the name in the last
//                2 days, whether it is the leading coin of a hot name or a late copy, trending lists,
//                paid boosts, community takeovers, mentions in your Discord archive, research bot findings.
//   6 Memory     what the Brain has learned from earlier outcomes: adds or takes away points, and can bench a
//                setup that keeps losing.
//   7 Decision   score against your minimum; BUY needs a setup and a clean safety step.
// A missing source is "unknown", never a fail; only measured problems reject.
import { stopped } from './debrief.mjs';
import { bot, post } from './bots.mjs';
import { newsItems } from './feeds.mjs';
import { signsOfLife } from './life.mjs';
import { fromTrades } from './hold.mjs';
import { holdPoints } from './study.mjs';
import { db, get, broke, settings, running, log, kv, version, buckets, CHAINS, num, usd, rpc, wakingUp, parse } from './desk.mjs';

const ROUND = 30e3, PER_ROUND = 12, LOOKS = 250;   // full checks a round; and how many coins get the quick first look, which asks nobody anything
const RECHECK = { BUY: 10 * 60e3, WATCH: 3 * 60e3, REJECT: 8 * 60e3, BASICS: 2 * 60e3 };
let me = null, discordSearch = null;
const cache = new Map();   // url-ish key -> { at, v }
const cached = async (key, ms, fn) => { const c = cache.get(key); if (c && Date.now() - c.at < ms) return c.v; const v = await fn(); cache.set(key, { at: Date.now(), v }); return v; };
setInterval(() => { const cut = Date.now() - 3 * 3600e3; for (const [k, c] of cache) if (c.at < cut) cache.delete(k); }, 30 * 60e3).unref();

export function startAnalyst({ searchDiscord } = {}) {
  discordSearch = searchDiscord;
  me = bot('analyst', { name: 'Analyst', does: 'Checks each coin the Scanner finds: basics, chart, safety and the story behind it, then decides BUY, WATCH or REJECT and saves its reasoning.' });
  setTimeout(round, 20e3);
  setInterval(round, ROUND).unref();
}

/* ---------- chart math ---------- */
const ema = (xs, n) => { const k = 2 / (n + 1); let e = xs[0]; for (const x of xs) e = x * k + e * (1 - k); return e; };
async function candles(chain, pair, patient) {
  return cached('c:' + chain + ':' + pair, 150e3, async () => {
    const j = await get(`https://api.geckoterminal.com/api/v2/networks/${CHAINS[chain].gecko}/pools/${pair}/ohlcv/minute?aggregate=1&limit=90&currency=usd`, 'gecko', me, { patient });
    const list = (j.data && j.data.attributes && j.data.attributes.ohlcv_list) || [];
    return list.map(c => ({ t: c[0] * 1000, o: +c[1], h: +c[2], l: +c[3], c: +c[4], v: +c[5] })).sort((a, b) => a.t - b.t);
  });
}
function chartRead(cs, price, s) {
  // cs: candles oldest first (1-minute). Works with the Scanner's samples too (as close-only candles).
  const last60 = cs.filter(c => c.t > Date.now() - 62 * 60e3);
  const use = last60.length >= 15 ? last60 : cs;
  const lows = use.map(c => c.l), highs = use.map(c => c.h), closes = cs.map(c => c.c);
  const low = Math.min(...lows), high = Math.max(...highs);
  const run = low > 0 ? (price / low - 1) * 100 : null;
  const fromHigh = high > 0 ? (1 - price / high) * 100 : null;
  const e9 = ema(closes.slice(-40), 9), e21 = ema(closes.slice(-60), 21);
  const trendUp = e9 > e21 && price >= e21 * 0.98;
  const recent = closes.slice(-4);
  const rising = recent.length >= 3 && recent[recent.length - 1] >= recent[0];
  const vols = cs.map(c => c.v || 0);
  const vNow = vols.slice(-10).reduce((a, b) => a + b, 0) / 10, vBefore = vols.slice(-60, -10).reduce((a, b) => a + b, 0) / Math.max(1, vols.slice(-60, -10).length);
  const volPace = vBefore > 0 ? vNow / vBefore : null;
  const priorHigh = Math.max(...cs.slice(-40, -4).map(c => c.h).concat([0]));
  let setup = 'none', why = 'No clean setup: not breaking out, not a healthy pullback, not a steady climb.';
  if (priorHigh > 0 && price >= priorHigh && (volPace == null || volPace >= 1.3) && run != null && run <= s.maxRunPct) { setup = 'breakout'; why = `Breaking above its 40-minute high on ${volPace ? volPace.toFixed(1) + '× ' : ''}normal volume.`; }
  else if (fromHigh != null && fromHigh >= 15 && fromHigh <= 40 && trendUp && rising) { setup = 'pullback'; why = `Pulled back ${fromHigh.toFixed(0)}% from its high, trend still up and buyers stepping back in.`; }
  else if (trendUp && fromHigh != null && fromHigh < 8 && run != null && run >= 10 && run <= 60) { setup = 'climb'; why = `Steady climb: up ${run.toFixed(0)}% from its low, holding near the high with the trend up.`; }
  return { run, fromHigh, trendUp, rising, volPace, setup, why, candles: cs.length };
}

/* ---------- safety ---------- */
async function safety(chain, token) {
  if (chain === 'solana') {
    const [rc, ch] = await Promise.allSettled([rugReport(token), chainFacts(token)]);
    return verify(rc, ch);
  }
  return otherSafety(chain, token);
}

// What the blockchain itself says: mint and freeze switches and supply. Free public RPC.
function chainFacts(token) {
  return cached('c:' + token, 20 * 60e3, async () => {
    const acc = await rpc('getAccountInfo', [token, { encoding: 'jsonParsed', commitment: 'confirmed' }], me);
    const info = acc && acc.value && acc.value.data && acc.value.data.parsed && acc.value.data.parsed.info;
    if (!info) throw new Error('not a token on chain');
    return { mint: !!info.mintAuthority, freeze: !!info.freezeAuthority, supply: +info.supply || null };
  });
}
// RugCheck's report checked against the chain. If they disagree, the chain wins and the coin is refused.
export function verify(rc, ch) {
  const c = ch.status === 'fulfilled' ? ch.value : null;
  if (rc.status !== 'fulfilled') {
    if (c && (c.mint || c.freeze)) return { state: 'danger', source: 'Blockchain', detail: c.mint ? 'mint authority is on (more coins can be printed)' : 'freeze authority is on (coins can be frozen)', mint: c.mint, freeze: c.freeze };
    throw rc.reason;
  }
  const r = { ...rc.value };
  if (!c) { r.detail += '; not yet confirmed on chain'; return r; }
  const lies = [];
  if (c.mint && !r.mint) lies.push('the chain shows mint authority ON (the report said off)');
  if (c.freeze && !r.freeze) lies.push('the chain shows freeze authority ON (the report said off)');
  if (lies.length) return { ...r, state: 'danger', source: 'Blockchain check', detail: lies.join('; ') };
  r.chainVerified = true; r.detail += '; mint and freeze confirmed on chain';
  return r;
}
function rugReport(token) {
    return cached('r:' + token, 20 * 60e3, async () => {
      // Full report: risks plus holders, so it can see insiders and wallets that hold too much.
      const j = await get(`https://api.rugcheck.xyz/v1/tokens/${token}/report`, 'rug', me, { ms: 20000 });
      const risks = (j.risks || []).map(r => ({ name: r.name, level: r.level }));
      const pools = new Set((j.markets || []).flatMap(m => [m.pubkey, m.liquidityA, m.liquidityB, m.lp && m.lp.lpMint].filter(Boolean)));
      const holders = (j.topHolders || []).filter(h => !pools.has(h.address) && !pools.has(h.owner));
      const top10 = holders.slice(0, 10).reduce((a, h) => a + (+h.pct || 0), 0);
      const biggest = holders.length ? Math.max(...holders.map(h => +h.pct || 0)) : null;
      const insiders = holders.filter(h => h.insider).length + (+j.graphInsidersDetected || 0);
      const out = { source: 'RugCheck', top10: holders.length ? +top10.toFixed(1) : null, biggest, insiders, holders: j.totalHolders || null,
        mint: !!j.mintAuthority, freeze: !!j.freezeAuthority, rugged: !!j.rugged };
      const danger = risks.filter(r => r.level === 'danger').map(r => r.name);
      if (out.rugged) danger.unshift('marked as rugged');
      if (out.mint) danger.push('mint authority still on (more coins can be printed)');
      if (out.freeze) danger.push('freeze authority on (your coins can be frozen)');
      if (biggest != null && biggest > 15) danger.push(`one wallet holds ${biggest.toFixed(0)}%`);
      if (top10 > 45) danger.push(`top 10 wallets hold ${top10.toFixed(0)}%`);
      if (insiders >= 3) danger.push(`${insiders} insider wallets found`);
      const warn = risks.filter(r => r.level === 'warn').map(r => r.name);
      // Developer wallet: how much of the supply the creator still holds.
      const supply = +(j.token && j.token.supply) || 0, dev = supply && j.creatorBalance != null ? +j.creatorBalance / supply * 100 : null;
      out.devPct = dev != null && isFinite(dev) ? +dev.toFixed(1) : null;
      if (out.devPct != null && out.devPct > 10) danger.push(`the developer still holds ${out.devPct.toFixed(0)}%`);
      else if (out.devPct != null && out.devPct > 4) warn.push(`developer holds ${out.devPct.toFixed(0)}%`);
      // Liquidity lock: share of the pool's LP that is locked or burned, so it cannot be pulled.
      const locks = (j.markets || []).map(m => m.lp && +m.lp.lpLockedPct).filter(x => isFinite(x));
      out.lpLocked = locks.length ? +Math.max(...locks).toFixed(0) : null;
      if (out.lpLocked != null && out.lpLocked < 50) warn.push(`only ${out.lpLocked}% of liquidity locked`);
      // Insider networks: groups of wallets funded together (snipers and bundlers usually show up here).
      const nets = Array.isArray(j.insiderNetworks) ? j.insiderNetworks : [];
      out.networkWallets = nets.reduce((a, n) => a + (+n.size || (Array.isArray(n.wallets) ? n.wallets.length : 0) || 0), 0);
      if (out.networkWallets >= 10) danger.push(`a network of ${out.networkWallets} linked wallets (snipers or bundlers)`);
      else if (out.networkWallets >= 4) warn.push(`${out.networkWallets} linked wallets`);
      const facts = [out.holders ? `${out.holders.toLocaleString('en-US')} holders` : null, out.top10 != null ? `top 10 hold ${out.top10}%` : null, `${insiders} insiders`, out.devPct != null ? `dev ${out.devPct}%` : null, out.lpLocked != null ? `LP ${out.lpLocked}% locked` : null].filter(Boolean).join(', ');
      return { ...out, state: danger.length ? 'danger' : warn.length || top10 > 30 || insiders ? 'warnings' : 'clean', detail: danger.length ? danger.join('; ') : `${facts}${warn.length ? '; ' + warn.slice(0, 3).join(', ') : '; no risks listed'}` };
    });
}
// BNB and Base: honeypot.is tries a real buy and sale. Every EVM chain, Robinhood included: GoPlus reads the contract and holders.
// The worse answer counts. If only one of the two answers, that one is used; if neither does, the coin is not bought.
async function otherSafety(chain, token) {
  const parts = [goplusReport(chain, token)];
  if (CHAINS[chain]?.hp) parts.push(sellTest(chain, token));
  const all = await Promise.allSettled(parts), got = settleSale(all.filter(x => x.status === 'fulfilled' && x.value.state !== 'unknown').map(x => x.value));
  if (!got.length) { const bad = all.find(x => x.status === 'rejected'); if (bad) throw bad.reason; return all[0].value; }
  const rank = { danger: 2, warnings: 1, clean: 0 }, worst = got.slice().sort((a, b) => rank[b.state] - rank[a.state])[0];
  return { ...Object.assign({}, ...got.slice().reverse()), state: worst.state, source: got.map(x => x.source).join(' + '), detail: worst.state === 'danger' ? worst.detail : got.map(x => x.detail).join('; ') };
}
// honeypot.is's answer as a verdict. Jan 2: it said "honeypot" about coins that sell all day (KEYCAT with 818,000 holders, SOL on BNB),
// with no tax and no failed sale, and that alone rejected them. Its own replay of real holders' sales tells those apart from a trap:
// when at least 500 holders could sell, under 5% could not and nothing was siphoned, the verdict is only 'disputed', and GoPlus has to agree
// that it can be sold. A test that could not run used to count as clean. It is unknown.
export function sellVerdict(j) {
  const source = 'honeypot.is', unknown = detail => ({ state: 'unknown', detail, source });
  if (!j) return unknown('honeypot.is cannot test this kind of pool');
  const hp = j.honeypotResult?.isHoneypot, sell = num(j.simulationResult?.sellTax), buy = num(j.simulationResult?.buyTax), h = j.holderAnalysis || {}, sold = +h.successful || 0, stuck = +h.failed || 0;
  if (sell != null && sell > 10) return { state: 'danger', detail: `Sell tax ${sell.toFixed(0)}%`, source };
  if (hp) {
    const fine = j.simulationSuccess === true && sell != null && buy != null && buy <= 10 && !/revert/i.test(j.honeypotResult.honeypotReason || '') && sold >= 500 && stuck / (sold + stuck) < 0.05 && h.siphoned != null && !(+h.siphoned > 0) && !(+h.highestTax > 10);
    return fine ? { state: 'disputed', detail: `honeypot.is doubts it, but ${sold.toLocaleString('en-US')} of ${(sold + stuck).toLocaleString('en-US')} holders could sell`, source } : { state: 'danger', detail: 'Cannot be sold (honeypot)', source };
  }
  if (j.simulationSuccess !== true || hp == null) return unknown('honeypot.is could not run its test sale');
  return { state: (sell || 0) > 3 || (buy || 0) > 3 ? 'warnings' : 'clean', detail: `Buy tax ${buy ?? '?'}%, sell tax ${sell ?? '?'}%`, source };
}
const sellTest = (chain, token) => cached('h:' + chain + token, 30 * 60e3, async () => sellVerdict(await get(`https://api.honeypot.is/v2/IsHoneypot?address=${token}&chainID=${CHAINS[chain].hp}`, 'honeypot', me, { missing: true })));
// A disputed sell test is a warning when GoPlus looked too and found nothing dangerous. Otherwise it stays a no.
export function settleSale(list) {
  const other = list.some(x => x.source === 'GoPlus' && (x.state === 'clean' || x.state === 'warnings'));
  return list.map(x => x.state !== 'disputed' ? x : other ? { ...x, state: 'warnings' } : { ...x, state: 'danger', detail: 'Cannot be sold (honeypot)' });
}
const GOPLUS = { bsc: 56, base: 8453, robinhood: 4663, ethereum: 1 };
function goplusReport(chain, token) {
  if (!GOPLUS[chain]) return Promise.resolve({ state: 'unknown', detail: 'No free safety check for this chain', source: null });
  return cached('g:' + chain + token, 20 * 60e3, async () => {
    const j = await get(`https://api.gopluslabs.io/api/v1/token_security/${GOPLUS[chain]}?contract_addresses=${token}`, 'goplus', me, { patient: 15e3 });
    if (j.code !== 1) { broke('goplus', `GoPlus answered code ${j.code}`); throw new Error('GoPlus is busy'); }
    return goplusVerdict(Object.values(j.result || {})[0]);
  });
}
// What must be known before buying, on top of the safety report. Returns null when it is fine.
export function unproven(chain, name, f, liq) {
  if (/tokeni[sz]ed stock|\b(plc|inc|corp)\b.*\(|\(coinbase\)|xstock/i.test(name || '')) return { fail: true, text: 'the name copies a company stock, which is either a fake or not a coin that runs' };
  if (chain === 'solana') return null;   // RugCheck always reports holders and the lock, and an unlocked pool already fails there
  if (!(f.holders > 0)) return { text: 'no data yet on who holds it, so it is not bought' };
  if (f.lpLocked >= 50) return null;
  const ok = f.ageMin >= 1440 && f.holders >= 300 && liq >= 50e3;
  return ok ? null : { text: `the liquidity is ${f.lpLocked == null ? 'not proven to be' : 'not'} locked, so it must first be a day old with 300 holders and $50k in the pool` };
}
// GoPlus's facts turned into the same limits the Solana check uses.
export function goplusVerdict(v) {
  const source = 'GoPlus', on = k => String(v[k]) === '1';
  if (!v || !['0', '1'].includes(String(v.is_honeypot))) return { state: 'unknown', detail: 'GoPlus has not finished checking this coin', source };
  const gone = a => !a || /^0x0{40}$|^0x0{36}dead$/i.test(a), owned = !gone(v.owner_address);
  const people = (v.holders || []).filter(h => !gone(h.address) && String(h.is_contract) !== '1' && String(h.is_locked) !== '1').map(h => 100 * h.percent).filter(isFinite);
  const top10 = people.slice(0, 10).reduce((a, b) => a + b, 0), biggest = people.length ? Math.max(...people) : null, dev = v.creator_percent === '' || v.creator_percent == null ? null : 100 * v.creator_percent;
  const sell = v.sell_tax === '' || v.sell_tax == null ? null : 100 * v.sell_tax, buy = v.buy_tax === '' || v.buy_tax == null ? null : 100 * v.buy_tax;
  const lp = (v.lp_holders || []).length ? Math.min(100, 100 * v.lp_holders.reduce((n, h) => n + (String(h.is_locked) === '1' || gone(h.address) ? +h.percent || 0 : 0), 0)) : null;
  const danger = [], warn = [];
  if (on('is_honeypot') || on('cannot_sell_all')) danger.push('cannot be sold (honeypot)');
  if (on('cannot_buy')) danger.push('buying is blocked');
  if (on('owner_change_balance')) danger.push('the owner can change balances');
  if (on('hidden_owner')) danger.push('hidden owner'); if (on('can_take_back_ownership')) danger.push('ownership can be taken back');
  if (on('is_mintable') && owned) danger.push('the owner can print more coins');
  if (on('selfdestruct')) danger.push('the contract can delete itself');
  if (sell > 10) danger.push(`sell tax ${sell.toFixed(0)}%`);
  if (String(v.is_open_source) === '0') danger.push('the contract code is hidden');
  if (biggest > 15) danger.push(`one wallet holds ${biggest.toFixed(0)}%`);
  if (top10 > 45) danger.push(`top 10 wallets hold ${top10.toFixed(0)}%`);
  if (dev > 10) danger.push(`the developer still holds ${dev.toFixed(0)}%`); else if (dev > 4) warn.push(`developer holds ${dev.toFixed(0)}%`);
  if (owned && on('transfer_pausable')) warn.push('the owner can pause transfers');
  if (owned && on('is_blacklisted')) warn.push('the owner can block wallets');
  if (owned && on('slippage_modifiable')) warn.push('the owner can change the tax');
  if (on('is_proxy')) warn.push('the contract can be replaced');
  if (on('honeypot_with_same_creator')) danger.push('the same creator made a honeypot before');
  if (sell > 3 || buy > 3) warn.push(`buy tax ${buy?.toFixed(0) ?? '?'}%, sell tax ${sell?.toFixed(0) ?? '?'}%`);
  if (lp != null && lp < 50) warn.push(`only ${lp.toFixed(0)}% of liquidity locked`);
  const facts = [v.holder_count ? `${(+v.holder_count).toLocaleString('en-US')} holders` : null, people.length ? `top 10 hold ${top10.toFixed(1)}%` : null, dev != null ? `dev ${dev.toFixed(1)}%` : null, lp != null ? `LP ${lp.toFixed(0)}% locked` : null].filter(Boolean).join(', ');
  return { source, top10: people.length ? +top10.toFixed(1) : null, biggest, holders: +v.holder_count || null, devPct: dev == null ? null : +dev.toFixed(1), lpLocked: lp == null ? null : +lp.toFixed(0),
    state: danger.length ? 'danger' : warn.length || top10 > 30 ? 'warnings' : 'clean', detail: danger.length ? danger.join('; ') : `${facts}${warn.length ? '; ' + warn.slice(0, 3).join(', ') : '; no risks listed'}` };
}

/* ---------- story ---------- */
async function copies(symbol, token) {
  return cached('s:' + symbol.toLowerCase(), 30 * 60e3, async () => {
    const j = await get(`https://api.dexscreener.com/latest/dex/search?q=${encodeURIComponent(symbol)}`, 'dex', me);
    const same = new Map();
    for (const p of j.pairs || []) {
      if (!p.baseToken || String(p.baseToken.symbol).toLowerCase() !== symbol.toLowerCase()) continue;
      const a = p.baseToken.address, liq = (p.liquidity && p.liquidity.usd) || 0;
      const x = same.get(a) || { liq: 0, created: p.pairCreatedAt || 0 };
      x.liq = Math.max(x.liq, liq); x.created = Math.min(x.created || Infinity, p.pairCreatedAt || Infinity); same.set(a, x);
    }
    return [...same].map(([a, x]) => ({ a, ...x }));
  }).then(list => {
    const recent = list.filter(x => x.created > Date.now() - 48 * 3600e3);
    const lead = list.slice().sort((a, b) => b.liq - a.liq)[0];
    return { copies: Math.max(0, recent.length - 1), leader: !!lead && lead.a.toLowerCase() === token.toLowerCase() };
  });
}
async function news(name) {
  const q = String(name).trim();
  if (q.length < 3) return { n: null, items: [] };
  return cached('n:' + q.toLowerCase(), 2 * 3600e3, async () => {
    const xml = await get(`https://news.google.com/rss/search?q=${encodeURIComponent('"' + q + '" when:2d')}&hl=en-US&gl=US&ceid=US:en`, 'news', me, { as: 'text' });
    const items = newsItems(xml).map(({ title, url }) => ({ title, url }));
    return { n: items.length, items: items.slice(0, 4) };
  });
}

/* ---------- one coin, start to finish ---------- */
export function freshSample(samples, now = Date.now()) {
  try {
    const last = JSON.parse(samples).at(-1);
    return !!last && Number.isFinite(last[0]) && now >= last[0] && now - last[0] <= 180000 && Number.isFinite(last[1]) && last[1] > 0;
  } catch { return false; }
}

async function think(row, s, brain) {
  const d = JSON.parse(row.data || '{}');
  const samples = JSON.parse(row.samples || '[]');
  const sources = JSON.parse(row.sources || '[]');
  const steps = [], f = { chain: row.chain };
  const step = (name, state, text, extra) => steps.push({ name, state, text, ...(extra || {}) });
  const price = d.price, ageMin = d.created ? (Date.now() - d.created) / 60e3 : null;
  Object.assign(f, { liq: d.liq, mcap: d.mcap, ageMin, h1: num(d.pc.h1), boosted: d.boosted, takeover: d.takeover, trending: d.trending, socials: d.socials || 0 });
  const tx1 = (d.tx && d.tx.h1) || {}, buys = tx1.buys || 0, sells = tx1.sells || 0;
  f.buyShare = buys + sells ? buys / (buys + sells) : null;
  f.volPace = d.vol && d.vol.h6 ? (d.vol.h1 || 0) / (d.vol.h6 / 6) : null;
  const done = (verdict, score, reason, extra = {}) => ({ verdict, score, reason, steps, features: f, price, ...extra });

  // 1 Scanner
  step('Scanner', 'ok', `Found on ${sources.join(', ') || 'a list'}. ${ageMin != null ? `Pool is ${ageMin < 90 ? Math.round(ageMin) + ' minutes' : ageMin < 2880 ? (ageMin / 60).toFixed(1) + ' hours' : Math.round(ageMin / 1440) + ' days'} old.` : 'Pool age unknown.'}`);

  // 2 Basics
  const basics = [];
  if (price == null) basics.push('no price');
  if ((d.liq || 0) < s.minLiquidity) basics.push(`liquidity ${usd(d.liq)} is under your ${usd(s.minLiquidity)} minimum`);
  if (d.mcap != null && d.mcap < s.minMcap) basics.push(`market cap ${usd(d.mcap)} is under ${usd(s.minMcap)}`);
  if (d.mcap != null && d.mcap > s.maxMcap) basics.push(`market cap ${usd(d.mcap)} is over ${usd(s.maxMcap)}`);
  if (ageMin != null && ageMin < s.minAgeMin) basics.push(`only ${Math.round(ageMin)} minutes old (minimum ${s.minAgeMin})`);
  if (ageMin != null && ageMin > s.maxAgeHours * 60) {
    if (wakingUp(d)) f.old = true;   // age is no limit, but an older coin must be moving now
    else basics.push(`${Math.round(ageMin / 1440)} days old and not moving right now`);
  }
  if (buys >= 10 && sells === 0) basics.push('nobody has sold in the last hour (possible honeypot)');
  if (d.liq && d.mcap && d.liq / d.mcap < 0.03) basics.push('liquidity is under 3% of market cap, too thin to get out');
  if (basics.length) { step('Basics', 'fail', basics.join('; ') + '.'); return done('REJECT', 0, basics[0], { basics: true }); }
  step('Basics', 'ok', `Liquidity ${usd(d.liq)}, market cap ${usd(d.mcap)}, ${buys} buys and ${sells} sells in the last hour.`);

  // 3 Chart
  let chart = null; const ownChart = samples.length >= 20 && samples[samples.length - 1][0] - samples[0][0] > 25 * 60e3;
  if (row.pair) {
    try { const cs = await candles(row.chain, row.pair, ownChart ? 0 : 14e3); if (cs.length >= 20 && cs.at(-1).t >= Date.now() - 5 * 60e3 && cs.at(-1).t <= Date.now() && cs.every(c => [c.o,c.h,c.l,c.c].every(v => Number.isFinite(v) && v > 0))) { chart = chartRead(cs, price, s); f.chart = true; } } catch (e) { /* falls back below */ }
  }
  if (!chart && ownChart) {
    chart = chartRead(samples.map(([t, p]) => ({ t, o: p, h: p, l: p, c: p, v: 0 })), price, s);
    chart.volPace = null; chart.own = true;
  }
  let score = 0;
  if (!chart) {
    if (s.requireChart) { step('Chart', 'wait', 'No candles yet and not enough of the Scanner\'s own price history. Waiting rather than guessing.'); return done('WATCH', 0, 'no chart yet'); }
    step('Chart', 'warn', 'No chart available; judging from 5-minute and 1-hour changes only.');
    f.run = null; f.setup = 'none';
  } else {
    f.run = chart.run; f.setup = chart.setup; f.trendUp = chart.trendUp; if (chart.volPace != null) f.volPace = chart.volPace;
    const tail = `${chart.own ? 'From the Scanner\'s own price history' : `From ${chart.candles} one-minute candles`}: up ${chart.run.toFixed(0)}% from its 60-minute low, ${chart.fromHigh.toFixed(0)}% under the high, trend ${chart.trendUp ? 'up' : 'not up'}.`;
    if (chart.run > s.maxRunPct) { step('Chart', 'fail', `${tail} It already ran more than your ${s.maxRunPct}% limit. Buying now would be chasing.`); return done('REJECT', 0, `already up ${chart.run.toFixed(0)}%`); }
    const m5 = num(d.pc.m5);
    if (m5 != null && m5 > 25) { step('Chart', 'wait', `${tail} Spiking ${m5.toFixed(0)}% in 5 minutes. Waiting for it to settle.`); return done('WATCH', 0, 'spiking right now'); }
    step('Chart', chart.setup === 'none' ? 'warn' : 'ok', `${tail} ${chart.why}`);
    score += { breakout: 18, pullback: 16, climb: 12, none: 0 }[chart.setup];
    if (chart.trendUp) score += 6;
  }
  // momentum from the pair numbers
  const h1 = f.h1, m5 = num(d.pc.m5);
  if (h1 != null) score += h1 >= 5 && h1 <= 60 ? 8 : h1 > 60 ? 3 : h1 < -10 ? -5 : 0;
  if (m5 != null && m5 > 0 && m5 <= 15) score += 4;
  if (f.buyShare != null) score += f.buyShare >= 0.65 ? 8 : f.buyShare >= 0.55 ? 6 : f.buyShare < 0.45 ? -6 : 0;
  if (f.volPace != null) score += f.volPace >= 2.5 ? 8 : f.volPace >= 1.3 ? 5 : f.volPace < 0.7 ? -4 : 0;
  score += (d.liq >= 150e3 ? 9 : d.liq >= 60e3 ? 6 : 2) + (d.mcap && d.liq / d.mcap >= 0.08 && d.liq / d.mcap <= 0.6 ? 3 : 0);

  // 4 Safety
  let safe;
  try { safe = await safety(row.chain, row.token); } catch (e) { safe = { state: 'unknown', detail: e.budget ? 'Safety source is resting (free limit)' : 'Safety source did not answer', source: null }; }
  f.safety = safe.state; f.top10 = safe.top10 ?? null; f.insiders = safe.insiders ?? null; f.holders = safe.holders ?? null; f.devPct = safe.devPct ?? null; f.lpLocked = safe.lpLocked ?? null; f.networkWallets = safe.networkWallets ?? null; f.chainVerified = !!safe.chainVerified;
  if (safe.state === 'danger') { step('Safety', 'fail', `${safe.source}: ${safe.detail}.`); return done('REJECT', score, 'failed safety: ' + safe.detail); }
  if (safe.state === 'unknown' && s.requireSafety) { step('Safety', 'wait', `${safe.detail}. Your settings need a safety check before buying.`); return done('WATCH', score, 'waiting for a safety check'); }
  // Dec 28: ULc, a 30-minute-old fake stock on BNB, was bought because GoPlus had no holder or lock data and nothing looked wrong.
  // It was drained in 3 minutes. Missing facts are not good news.
  const gap = unproven(row.chain, row.name, f, d.liq);
  if (gap) { const no = gap.fail; step('Safety', no ? 'fail' : 'wait', `${gap.text}.`); f.safety = no ? 'danger' : 'unknown'; f.blocked = gap.text; return done(no ? 'REJECT' : 'WATCH', score, (no ? 'failed safety: ' : '') + gap.text); }
  const life = signsOfLife(d, f); f.life = life.n; f.picture = !!d.image;
  if (!life.ok) { f.lifeless = true; f.blocked = `only ${life.n} of ${life.of} signs of life, ${life.need} needed${life.young ? ' under an hour old' : life.blank ? ' for a blank coin' : ''}`; step('Life', 'wait', `${f.blocked}. Missing: ${life.no.join(', ')}.`); return done('WATCH', score, f.blocked); }
  f.early = life.young;
  step('Life', 'ok', `${life.n} of ${life.of} signs of life: ${life.yes.join(', ')}.`);
  const rule = stopped(f);
  if (rule) { f.blocked = `my own trades: ${rule.lost} of ${rule.n} coins where ${rule.text} lost money`; step('Own trades', 'wait', `${rule.lost} of ${rule.n} coins where ${rule.text} lost money. Not bought.`); return done('WATCH', score, f.blocked); }
  step('Safety', safe.state === 'clean' ? 'ok' : 'warn', `${safe.source ? safe.source + ': ' : ''}${safe.detail}.`);
  score += safe.state === 'clean' ? 4 : safe.state === 'warnings' ? -2 : -4;

  // 5 Story
  const story = [];
  if (d.socials >= 2) { score += 6; story.push(`${d.socials} socials/website (${(d.socialTypes || []).join(', ') || 'site'})`); } else if (d.socials === 1) { score += 3; story.push('one social link'); } else { score -= 3; story.push('no socials'); }
  const sym = row.symbol || '';
  if (sym && score >= s.minScore - 30) {
    try { const c = await copies(sym, row.token); f.copies = c.copies; f.leader = c.leader;
      if (c.copies >= 2 && c.leader) { score += 6; story.push(`${c.copies} other ${sym} coins appeared in 48 h and this one leads them: a hot name`); }
      else if (c.copies >= 1 && !c.leader) { score -= 12; story.push(`a copy: another ${sym} coin has more liquidity`); }
      else story.push(c.copies ? `${c.copies} other ${sym} coin` : 'the only coin with this name');
    } catch { /* unknown */ }
  }
  let stories = [];
  if (row.name && score >= s.minScore - 20) {
    try { const n = await news(row.name); f.news = n.n; stories = n.items;
      if (n.n >= 3) { score += 10; story.push(`${n.n} news stories about "${row.name}" in 2 days`); } else if (n.n >= 1) { score += 6; story.push(`${n.n} news ${n.n === 1 ? 'story' : 'stories'} about "${row.name}"`); } else story.push('no news about the name');
    } catch { /* unknown */ }
  }
  if (d.trending) { score += 5; story.push('on GeckoTerminal trending'); }
  if (d.boosted) { score += 2; story.push('boosted (someone paid for attention)'); }
  if (d.takeover) { score += 4; story.push('community takeover'); }
  if (discordSearch && row.name && score >= s.minScore - 15) {
    try { const hits = await cached('dc:' + row.name.toLowerCase(), 30 * 60e3, () => discordSearch(row.name, new Date(Date.now() - 3 * 864e5).toISOString())); f.discord = hits.length > 0; if (hits.length) { score += 6; story.push(`mentioned ${hits.length}× in your Discord in 3 days`); } } catch {}
  }
  step('Story', story.some(x => /copy|no socials/.test(x)) ? 'warn' : 'ok', story.join('; ') + '.', stories.length ? { links: stories } : undefined);

  // 6 Memory
  const base = Math.max(0, Math.min(100, Math.round(score)));
  let adj = 0; const notes = [];
  // What it learned on one chain says little about another: a chain needs 100 finished outcomes of its own first.
  const seen = brain?.table?.find(x => x.key === 'chain' && x.value === row.chain)?.n || 0;
  if (s.learning && brain && brain.ready && seen >= 100) {
    const b = buckets(f);
    for (const [k, v] of Object.entries(b)) { const w = brain.weights[k] && brain.weights[k][v]; if (w && Math.abs(w) >= 0.5) { adj += w; notes.push(`${v} ${k === 'setup' ? 'setups' : ''} ${w > 0 ? '+' : ''}${w.toFixed(1)}`.replace(/\s+/g, ' ')); } }
    const own = fromTrades(f, kv.get('trade-lessons', null), row.name, row.symbol); if (Math.abs(own) >= 0.5) { adj += own; notes.unshift(`its own past trades ${own > 0 ? '+' : ''}${own.toFixed(1)}`); }
    const hold = holdPoints(f, row.name, row.symbol); if (Math.abs(hold) >= 0.5) { adj += hold; notes.unshift(`coins like this ${hold > 0 ? 'held up' : 'faded'} over days ${hold > 0 ? '+' : ''}${hold.toFixed(1)}`); }
    adj = Math.max(-20, Math.min(20, adj));
    step('Memory', adj > 0 ? 'ok' : adj < 0 ? 'warn' : 'ok', notes.length ? `From ${brain.samples} past outcomes: ${notes.slice(0, 5).join(', ')}. Net ${adj > 0 ? '+' : ''}${adj.toFixed(1)} points.` : `Nothing learned applies to this coin yet (${brain.samples} outcomes so far).`);
  } else step('Memory', 'ok', s.learning ? brain?.ready ? `Only ${seen} finished outcomes on this chain; it needs 100 before past coins change the score.` : `Still learning: ${brain ? brain.samples : 0} finished outcomes, needs ${brain ? brain.need : 40} before it adjusts scores.` : 'Learning is off in settings.');
  const total = Math.max(0, Math.min(100, Math.round(base + adj)));

  // 7 Decision
  const benched = s.benchLosers && brain && (brain.benched || []).includes(f.setup);
  let verdict, reason;
  if (total >= s.minScore && f.setup !== 'none' && !benched) { verdict = 'BUY'; reason = `score ${total} ≥ ${s.minScore} with a ${f.setup} setup`; }
  else if (benched && total >= s.minScore) { verdict = 'WATCH'; reason = `the Brain benched ${f.setup} setups (they keep losing)`; }
  else if (total >= s.minScore - 15) { verdict = 'WATCH'; reason = f.setup === 'none' && total >= s.minScore ? 'good score but no entry setup yet' : `score ${total}, needs ${s.minScore}`; }
  else { verdict = 'REJECT'; reason = `score ${total} is well under ${s.minScore}`; }
  if (f.old) reason += `; a ${Math.round(ageMin / 1440)}-day-old coin that just started moving`;
  step('Decision', verdict === 'BUY' ? 'ok' : verdict === 'WATCH' ? 'wait' : 'fail', `${verdict}: ${reason}.`);
  return { verdict, score: total, base, adj, reason, steps, features: f, price };
}

// Who is looked at next. Coins with buyers pushing the price up right now take every other place; the rest keep their turn, so none waits
// for ever. Before Jan 2 a coin waited its turn for an hour or more, and a move is over by then.
export function hot(d) {
  const t = d.tx?.h1 || {}, n = (t.buys || 0) + (t.sells || 0), v = d.vol || {}, h1 = +d.pc?.h1 || 0, m5 = +d.pc?.m5 || 0;
  return n >= 30 && t.buys / n >= 0.53 && h1 >= 3 && h1 <= 150 && m5 > -3 && m5 <= 25 && v.h6 > 0 && (v.h1 || 0) / (v.h6 / 6) >= 1.2;
}
export function queue(rows) {
  const fast = [], rest = [], out = [];
  for (const r of rows) (hot(parse(r.data, {})) ? fast : rest).push(r);
  for (let i = 0; out.length < LOOKS && (i < fast.length || i < rest.length); i++) { if (fast[i]) out.push(fast[i]); if (rest[i]) out.push(rest[i]); }
  return out;
}

let busy = false;
export const isNew = (last, out, now) => !last || last.verdict !== out.verdict || out.verdict === 'BUY' || now - last.at >= 15 * 60e3;

export async function round() {
  if (busy) return;
  busy = true;
  try { await cycle(); }
  catch (e) { me.fail(e, 'Round failed; retrying next cycle'); }
  finally { busy = false; }
}

async function cycle() {
  if (me.paused || !running()) { me.beat(me.paused ? 'Paused' : 'Desk stopped'); return; }
  const s = settings(), now = Date.now(), v = version(s);
  const brain = kv.get('brain', null);
  // Due coins: never checked first, then attention (trending/boosted), then oldest check.
  const older = s.maxAgeHours * 3600e3, moves = new Map(), moving = r => { if (!moves.has(r.key)) { const d = parse(r.data, {}); moves.set(r.key, d.created && now - d.created > older && wakingUp(d) ? 1 : 0); } return moves.get(r.key); };
  const rows = db.prepare('SELECT * FROM candidates WHERE data IS NOT NULL AND samples IS NOT NULL').all()
    .filter(r => s.chains.includes(r.chain) && freshSample(r.samples, now))
    .filter(r => { const wait = r.verdict === 'BASICS' ? RECHECK.BASICS : RECHECK[r.verdict] || 0; return now - (r.checked_at || 0) >= (wait > RECHECK.WATCH && moving(r) ? RECHECK.WATCH : wait); })   // a sudden move is looked at now, not 20 minutes later
    .sort((a, b) => moving(b) - moving(a) || (a.checked_at ? 1 : 0) - (b.checked_at ? 1 : 0) || (JSON.parse(b.data).trending ? 1 : 0) - (JSON.parse(a.data).trending ? 1 : 0) || a.checked_at - b.checked_at);
  const line = queue(rows);
  if (!rows.length) { me.done('Nothing due; waiting for the Scanner'); return; }
  let buys = 0, n = 0, full = 0;
  for (const r of line) {
    if (me.paused || !running() || full >= PER_ROUND) break;
    me.beat(`Thinking about ${r.symbol || r.token.slice(0, 6)}`);
    let out;
    try { out = await think(r, s, brain); } catch (e) { me.fail(e, `Could not finish ${r.symbol}`); db.prepare('UPDATE candidates SET checked_at = ? WHERE key = ?').run(now, r.key); continue; }
    if (me.paused || !running() || version() !== v) break;
    if (!freshSample(r.samples)) continue;
    n++; if (!out.basics) full++;
    const tag = out.basics ? 'BASICS' : out.verdict;
    db.prepare('UPDATE candidates SET checked_at = ?, score = ?, verdict = ?, note = ? WHERE key = ?').run(Date.now(), out.score, tag, out.reason, r.key);
    if (out.basics) continue;   // not worth a decision record; the pool shows the reason
    // One record per coin per 15 minutes unless the verdict changed or it is a BUY.
    const last = db.prepare('SELECT verdict, at FROM decisions WHERE chain = ? AND token = ? ORDER BY id DESC LIMIT 1').get(r.chain, r.token);
    if (!isNew(last, out, now)) continue;
    const d = JSON.parse(r.data);
    const res = db.prepare(`INSERT INTO decisions (at, chain, token, pair, symbol, name, verdict, score, base_score, brain_adj, setup, price, mcap, liq, features, steps, version)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(Date.now(), r.chain, r.token, r.pair, r.symbol, r.name, out.verdict, out.score, out.base ?? out.score, out.adj || 0,
      out.features.setup || 'none', out.price, d.mcap, d.liq, JSON.stringify(out.features), JSON.stringify(out.steps), v);
    if (out.verdict === 'BUY') {
      buys++;
      log('analyst', 'signal', `BUY signal: ${r.symbol} scored ${out.score} (${out.reason}).`, res.lastInsertRowid);
      post('analyst', 'signal', { id: Number(res.lastInsertRowid), symbol: r.symbol, chain: r.chain, token: r.token, score: out.score, setup: out.features.setup, reason: out.reason }, r.chain + ':' + r.token);
    } else if (out.verdict === 'WATCH' && out.score >= s.minScore - 5) log('analyst', 'watch', `Watching ${r.symbol}: ${out.reason}.`, res.lastInsertRowid);
  }
  me.done(`Checked ${n} coin${n === 1 ? '' : 's'}${buys ? ` · ${buys} BUY signal${buys === 1 ? '' : 's'}` : ''}`);
}
