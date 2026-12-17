// Live holdings for HQ, read straight from John's wallets (the same wallets his fomo account trades from).
// Nothing is hardcoded per coin: every token the wallets hold is found and priced on each read,
// so a switched position shows up on its own.
//   Solana: Jupiter's free holdings API lists every token account.
//   Base and Robinhood Chain: Blockscout lists every token balance.
//   BNB:    free nodes cannot list token history, so this server watches every new block range for
//           tokens arriving at the wallet and remembers them (plus the tokens he is known to hold).
// Prices: DEX Screener, deepest pool per token. The wallets get flooded with airdropped junk, so a token only
// counts when it has a real market and a real position (thresholds below), or when it is a known position.
import fs from 'node:fs';
import path from 'node:path';
import { bot, post } from './bots.mjs';

export const WALLETS = { evm: '0x2deB7EbfE21f0Cb396cc2c5BE6869aBf04F89D3a', sol: '7eEyuz895Dn7bKqRBk8vvE16qkc9JzErL9JCM3zE8LiY' };
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const KNOWN_BSC = [
  '0x6ff45323817d1d53bbb8a8dfba9245ae74057777', // memestock
  '0x46ceefda28dd7207059ed19b0acdc026955bb15c'  // GMEB (memestock rewards)
];
const BSC_READ = ['https://bsc-rpc.publicnode.com', 'https://bsc-dataseed.bnbchain.org'];
const BSC_WATCH = ['https://rpc-bsc.48.club', 'https://bsc-rpc.publicnode.com'];
const BLOCKSCOUT = { base: ['https://base.blockscout.com', 'https://base-rpc.publicnode.com'], robinhood: ['https://robinhoodchain.blockscout.com', 'https://rpc.mainnet.chain.robinhood.com'] };
// Positions John holds on purpose (from fomo). These always count, whatever the thresholds say.
const KNOWN = new Set(['bsc:0x6ff45323817d1d53bbb8a8dfba9245ae74057777', 'solana:Ai66LHZG9MCzg1WKdawwqduVAXpNDUuV8M3uyq5ppump', 'robinhood:0x98096d17e191b3da1d5f99a6d7b3584351b11e18']);
const SOL_RPC = 'https://solana-rpc.publicnode.com';
const MIN_LIQ = 50000; // USD in the deepest pool; airdropped junk rarely has this much
const MIN_VALUE = 25;   // USD; airdrops and leftovers below this are left out

const timeout = (ms) => AbortSignal.timeout(ms);
const getJSON = async (u, ms = 12000) => { const r = await fetch(u, { signal: timeout(ms), headers: { accept: 'application/json' } }); if (!r.ok) throw new Error(u.split('/')[2] + ' ' + r.status); return r.json(); };
async function rpc(urls, method, params) {
  let last;
  for (const u of [].concat(urls)) {
    try {
      const r = await fetch(u, { method: 'POST', signal: timeout(10000), headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
      const j = await r.json();
      if (j.error) throw new Error(j.error.message);
      return j.result;
    } catch (e) { last = e; }
  }
  throw last;
}
const pad = a => a.slice(2).toLowerCase().padStart(64, '0');
const units = (hex, dec) => { const v = BigInt(hex && hex !== '0x' ? hex : '0x0'); const d = 10n ** BigInt(dec); return Number(v / d) + Number(v % d) / Number(d); };

/* ---------- BNB token watcher ---------- */
let stateFile = null, state = { bsc: [...KNOWN_BSC], lastBlock: 0 };
let me = null;
function save() { if (!stateFile) return; try { fs.writeFileSync(stateFile + '.tmp', JSON.stringify(state)); fs.renameSync(stateFile + '.tmp', stateFile); } catch (e) { console.error('holdings save failed:', e.message); } }
async function watchBsc() {
  if (me.paused) { me.beat('Paused · wallet reads for HQ still answer'); return; }
  me.beat('Watching BNB blocks for new tokens');
  me.use('bnb-node');
  try {
    const head = parseInt(await rpc(BSC_WATCH, 'eth_blockNumber', []), 16);
    const from = Math.max(head - 240, state.lastBlock + 1);
    if (from > head) return;
    const logs = await rpc(BSC_WATCH, 'eth_getLogs', [{ fromBlock: '0x' + from.toString(16), toBlock: '0x' + head.toString(16), topics: [TRANSFER, null, '0x' + pad(WALLETS.evm)] }]);
    let added = 0;
    for (const l of logs || []) { const a = String(l.address).toLowerCase(); if (!state.bsc.includes(a)) { state.bsc.push(a); added++; } }
    state.lastBlock = head;
    if (added) console.log('holdings: new BNB token(s) seen', added);
    save();
    me.done(added ? `Found ${added} new BNB token${added === 1 ? '' : 's'}` : 'Watching BNB blocks · up to date');
  } catch (e) { me.fail(e, 'BNB watch missed a round; the next one covers it'); /* a gap only matters for a token first received inside it */ }
}
export function startHoldings(dataDir) {
  me = bot('holdings', { name: 'Holdings watcher', does: 'Finds and prices every token in your wallets, and tells the other bots which coins you hold.' });
  stateFile = path.join(dataDir, 'holdings.json');
  try { const s = JSON.parse(fs.readFileSync(stateFile, 'utf8')); state = { ...state, ...s, bsc: [...new Set([...KNOWN_BSC, ...(s.bsc || [])])] }; } catch {}
  watchBsc();
  setInterval(watchBsc, 60e3);
}

/* ---------- balances per chain ---------- */
async function solana() {
  const j = await getJSON('https://lite-api.jup.ag/ultra/v1/holdings/' + WALLETS.sol);
  const tokens = Object.entries(j.tokens || {}).map(([mint, accts]) => ({ chain: 'solana', address: mint, amount: accts.reduce((n, a) => n + (+a.uiAmount || 0), 0) })).filter(t => t.amount > 0);
  let sol = +j.uiAmount;
  if (!isFinite(sol)) sol = (await rpc(SOL_RPC, 'getBalance', [WALLETS.sol])).value / 1e9;
  return { tokens, native: { chain: 'solana', symbol: 'SOL', amount: sol } };
}
async function bsc() {
  const call = (to, data) => rpc(BSC_READ, 'eth_call', [{ to, data }, 'latest']);
  const tokens = (await Promise.all(state.bsc.map(async a => {
    try {
      const [bal, dec] = await Promise.all([call(a, '0x70a08231' + pad(WALLETS.evm)), call(a, '0x313ce567')]);
      return { chain: 'bsc', address: a, amount: units(bal, parseInt(dec, 16)) };
    } catch { return null; }
  }))).filter(t => t && t.amount > 0);
  const bnb = units(await rpc(BSC_READ, 'eth_getBalance', [WALLETS.evm, 'latest']), 18);
  return { tokens, native: { chain: 'bsc', symbol: 'BNB', amount: bnb } };
}
async function blockscout(chain, tracked = []) {
  const [explorer, node] = BLOCKSCOUT[chain];
  const eth = units(await rpc(node, 'eth_getBalance', [WALLETS.evm, 'latest']), 18);
  const balances = new Map();
  let note;
  try {
    const list = await getJSON(`${explorer}/api/v2/addresses/${WALLETS.evm}/token-balances`);
    for (const {token, value} of list) {
      if (token?.type !== 'ERC-20' || BigInt(value || 0) <= 0n) continue;
      const address = String(token.address_hash || token.address).toLowerCase();
      balances.set(address, units(value, Number(token.decimals ?? 18)));
    }
  } catch { note = 'explorer unavailable, known positions only'; }
  const known = new Set([...tracked, ...[...KNOWN].filter(k => k.startsWith(chain + ':')).map(k => k.split(':')[1])]);
  const call = (to, data) => rpc(node, 'eth_call', [{ to, data }, 'latest']);
  const errors = [];
  await Promise.all([...known].map(async address => {
    try {
      const [bal, dec] = await Promise.all([call(address, '0x70a08231' + pad(WALLETS.evm)), call(address, '0x313ce567')]);
      if (![bal, dec].every(v => /^0x[0-9a-f]{1,64}$/i.test(v)) || Number(dec) > 255) throw Error('invalid result');
      balances.set(address, units(bal, Number(dec)));
    } catch { errors.push({chain, error:'balance verification unavailable'}); }
  }));
  const tokens = [...balances].filter(([, amount]) => amount > 0).map(([address, amount]) => ({chain, address, amount}));
  return {tokens, native: {chain, symbol:'ETH', amount:eth}, note, errors};
}

/* ---------- prices ---------- */
async function price(chain, addrs) {
  const out = {};
  for (let i = 0; i < addrs.length; i += 30) {
    const pairs = await getJSON(`https://api.dexscreener.com/tokens/v1/${chain}/${addrs.slice(i, i + 30).join(',')}`);
    for (const p of pairs || []) {
      const a = chain === 'solana' ? p.baseToken.address : p.baseToken.address.toLowerCase();
      const liq = +(p.liquidity && p.liquidity.usd) || 0;
      if (!out[a] || liq > out[a].liq) out[a] = { liq, px: +p.priceUsd, symbol: p.baseToken.symbol, name: p.baseToken.name, chg: p.priceChange ? +p.priceChange.h24 : null, mc: +(p.marketCap || p.fdv) || null, pair: p.url };
    }
  }
  return out;
}

const NATIVE_IDS = { SOL: 'solana', BNB: 'binancecoin', ETH: 'ethereum' };
const CHAIN_TAG = { solana: 'SOL', bsc: 'BNB', base: 'BASE', robinhood: 'HOOD' };
let cache = null, inflight = null;
async function compute(tracked) {
  const [s, b, ba, rh, mkt] = await Promise.allSettled([solana(), bsc(), blockscout('base'), blockscout('robinhood', tracked), getJSON('https://api.coingecko.com/api/v3/simple/price?ids=solana,binancecoin,ethereum&vs_currencies=usd&include_24hr_change=true')]);
  const chains = [['solana', s], ['bsc', b], ['base', ba], ['robinhood', rh]];
  const failed = chains.filter(([, r]) => r.status === 'rejected').map(([c, r]) => ({ chain: c, error: String(r.reason && r.reason.message || r.reason).slice(0, 120) }));
  const hold = [], gas = [], notes = [];
  for (const [chain, r] of chains) {
    if (r.status !== 'fulfilled') continue;
    if (r.value.note) notes.push({ chain, note: r.value.note });
    failed.push(...(r.value.errors || []));
    const toks = r.value.tokens;
    let px = {};
    try { px = await price(chain, toks.map(t => t.address)); } catch (e) { failed.push({ chain, error: 'prices: ' + e.message }); }
    for (const t of toks) {
      const p = px[t.address];
      if (!p || !isFinite(p.px)) continue;
      const value = t.amount * p.px, known = KNOWN.has(chain + ':' + t.address) || (chain === 'robinhood' && tracked.includes(t.address));
      if (!known && (!(p.liq >= MIN_LIQ) || value < MIN_VALUE)) continue;
      hold.push({ id: chain + ':' + t.address, name: p.symbol, full: p.name, chain, tag: CHAIN_TAG[chain], address: t.address, amount: t.amount, price: p.px, value, chg: p.chg, mc: p.mc, liq: p.liq, pair: p.pair });
    }
    const n = r.value.native, m = mkt.status === 'fulfilled' ? mkt.value[NATIVE_IDS[n.symbol]] : null;
    if (m && n.amount > 0) gas.push({ name: n.symbol, chain, tag: 'gas', amount: n.amount, price: m.usd, value: n.amount * m.usd, chg: m.usd_24h_change });
  }
  hold.sort((x, y) => y.value - x.value);
  const all = [...hold, ...gas];
  return { at: new Date().toISOString(), wallets: WALLETS, total: all.reduce((n, h) => n + h.value, 0), hold, gas, failed, notes, complete: failed.length === 0 && mkt.status === 'fulfilled' };
}
// Reads are shared for 30 seconds so several open HQ tabs don't multiply the requests.
let registryKey;
export async function holdings(header = '') {
  const tracked = [...new Set(header.toLowerCase().split(',').filter(a => /^0x[a-f0-9]{40}$/.test(a)))].sort().slice(0, 30);
  const key = tracked.join(',');
  if (registryKey !== key) {
    registryKey = key;
    cache = inflight = null;
  }
  if (cache && Date.now() - Date.parse(cache.at) < 30e3) return cache;
  if (!inflight) inflight = compute(tracked).then(r => {
    if (registryKey === key) cache = r;
    me.use('wallet-reads');
    post('holdings', 'holdings', { total: r.total, complete: r.complete, coins: r.hold.map(h => ({ id: h.id, name: h.name, chain: h.chain, address: h.address, value: h.value, mc: h.mc })) }, 'latest');
    if (r.complete) me.done(`Read ${r.hold.length} positions worth $${Math.round(r.total).toLocaleString('en-US')}`);
    else me.fail(r.failed.map(f => f.chain + ': ' + f.error).join('; ') || 'Market prices did not load', `Read ${r.hold.length} positions (some chains failed)`);
    return r;
  }).catch(e => { me.fail(e, 'Wallet read failed'); throw e; }).finally(() => { if (registryKey === key) inflight = null; });
  return inflight;
}
