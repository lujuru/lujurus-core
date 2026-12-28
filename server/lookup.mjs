// /research: HQ's Token research page in Discord. Same checks and score (token-check.mjs is copied from HQ), drawn as cards.
// Public market data only. It has nothing to do with the trade bot, John's wallets or his positions.
import { inspect } from './token-check.mjs';
import { sheet, colors as C, money, pct } from './cards.mjs';
import { pairs } from './desk.mjs';
import { readPicture } from './pictures.mjs';
import { story } from './story.mjs';

export const NETWORKS = [['auto', 'Auto-detect'], ['solana', 'Solana'], ['robinhood', 'Robinhood'], ['bsc', 'BNB Chain'], ['base', 'Base'], ['ethereum', 'Ethereum'], ['arbitrum', 'Arbitrum'], ['polygon', 'Polygon']];
const netName = id => NETWORKS.find(n => n[0] === id)?.[1] || id;
export const PAGES = [['report', 'Report'], ['risk', 'Risk'], ['holders', 'Holders'], ['volume', '30 days'], ['score', 'Score']];
const KEEP = 5 * 60e3, KEEP_PARTIAL = 45e3, PER_MINUTE = 6;   // the free sources are shared with the trade bot
const saved = new Map(); let looked = [];

async function logo(url) {
  try {
    const u = new URL(url); if (u.protocol !== 'https:' || !/^(cdn|dd)\.dexscreener\.com$/.test(u.hostname)) return null;
    if (u.pathname.startsWith('/cms/')) { u.searchParams.set('width', '160'); u.searchParams.set('height', '160'); u.searchParams.set('format', 'png'); }
    const r = await fetch(u, { headers: { Accept: 'image/png', 'User-Agent': 'lujurus-core/1.0' }, redirect: 'error', signal: AbortSignal.timeout(5000) });
    if (!r.ok || +r.headers.get('content-length') > 3e6) return null;
    const b = Buffer.from(await r.arrayBuffer()); return b.length < 3e6 ? readPicture(b) : null;
  } catch { return null; }
}
// The coin's own picture for a trade card. A card never waits more than 6 seconds for it; without one it shows the first letter.
const logos = new Map();
export async function coinLogo(chain, token) {
  const key = chain + ':' + token; if (logos.has(key)) return logos.get(key);
  const find = (async () => { const u = (await pairs(chain, [token], null)).get(token)?.info?.imageUrl; return u ? logo(u) : null; })().catch(() => null);
  const img = await Promise.race([find, new Promise(f => setTimeout(f, 6e3, null).unref())]);
  if (img) { logos.set(key, img); if (logos.size > 60) logos.delete(logos.keys().next().value); }
  return img;
}
// One look per coin every 5 minutes, so switching pages is instant.
// HQ's Token research page asks here too (GET /api/inspect), so both always show the same score.
const life = r => r.grade?.missing?.length ? KEEP_PARTIAL : KEEP;
export async function look(address, network = 'auto', now = Date.now(), limit = PER_MINUTE) {
  address = String(address || '').trim(); network = network === 'auto' ? '' : network;
  const key = network + '|' + address, hit = saved.get(key);
  if (hit && now - hit.at < life(hit.r)) return hit.r;
  looked = looked.filter(t => now - t < 60e3);
  if (looked.length >= limit) return { error: 'A lot of coins were just looked up. Try again in a minute.' };
  looked.push(now);
  const r = await inspect(address, network).catch(() => ({ error: 'Market data unavailable. Try again shortly.' }));
  if (r.error || r.nets) return r;
  if (r.grade.missing?.length && Date.now() - now < 5000) {   // one more try before showing a score that is too low
    await new Promise(f => setTimeout(f, 1200));
    const again = await inspect(r.addr, r.chain).catch(() => null);
    if (again?.grade && again.grade.missing.length < r.grade.missing.length) Object.assign(r, again, again.answered.GeckoTerminal ? {} : { days: r.days, answered: { ...again.answered, GeckoTerminal: r.answered.GeckoTerminal } });
  }
  // The narrative may be slow. The report never waits more than 16 seconds for it.
  [r.logo, r.story] = await Promise.all([r.image ? logo(r.image) : null, Promise.race([story(r).catch(() => null), new Promise(f => setTimeout(f, 16e3, null).unref())])]);
  for (const [k, x] of saved) if (now - x.at > KEEP) saved.delete(k);
  while (saved.size > 40) saved.delete(saved.keys().next().value);
  saved.set(key, { at: now, r }); saved.set(r.chain + '|' + r.addr, { at: now, r });
  return r;
}

// Only what needs a look gets its own line; everything that passed is one sentence.
const checkBlocks = checks => {
  const ok = checks.filter(x => x[1] === 'Not flagged').map(x => x[0]), rest = checks.filter(x => x[1] !== 'Not flagged').sort((a, b) => (b[1] === 'Flagged') - (a[1] === 'Flagged'));
  return [rest.length && { rows: rest.map(([k, v]) => [k, v === 'Flagged' ? 'Yes, be careful' : v === 'Unknown' ? 'Could not check' : v, v === 'Flagged' ? C.down : C.ink2]) }, ok.length && { text: `Checked and clear (${ok.length}): ${ok.join(', ').toLowerCase()}.`, font: 'sans16', color: C.up }].filter(Boolean);
};
const usd = n => money(n, 0), short = a => a ? a.slice(0, 6) + '…' + a.slice(-4) : 'Unknown';
const px = n => '$' + Number(n).toLocaleString('en-US', { maximumSignificantDigits: 6, maximumFractionDigits: 20 });
export function researchCards(r, page = 'report') {
  const a = r.assessment || {}, g = r.grade, top = { kicker: `${netName(r.chain)} / ${r.quote}`, title: `${r.name} · $${r.symbol}`, at: r.at }, foot = 'Public data · not financial advice';
  if (page === 'risk') return sheet({ ...top, foot, blocks: [
    { text: a.verdict, font: 'bold22', color: /^Avoid/.test(a.verdict) ? C.down : C.ink },
    a.reasons?.length && { list: a.reasons.slice(0, 8) }, a.gaps?.length && { text: 'Missing evidence: ' + a.gaps.join(', '), font: 'sans16' },
    { text: a.gaps?.length || a.reasons?.length ? 'I would hold off until the risks and missing checks are resolved.' : 'I would verify liquidity locks and test sellability before considering a purchase.', font: 'sans16' },
    { head: 'Contract checks' }, ...checkBlocks(r.checks)] });
  if (page === 'holders') return sheet({ ...top, foot, blocks: [
    { text: a.total == null ? 'Top holders unavailable' : `Largest ${a.holders.length} accounts hold ${a.total.toFixed(2)}% of supply`, font: 'bold22', color: C.ink },
    a.holderCount && { text: `${a.holderCount.toLocaleString('en-US')} holders · from ${a.holderSource}`, font: 'sans16' },
    { rows: [['Reported creator', short(a.actor)], [a.ownerLabel || 'Owner', short(a.owner)]] }, a.holders?.length && { rows: a.holders.map((h, i) => [`${i + 1}. ${short(h.address)}${h.tag ? ' · ' + h.tag : ''}`, h.pct.toFixed(2) + '%']) },
    { text: 'Accounts can include pools, exchanges and burn addresses. One person can hold several.', font: 'sans16', color: C.ink3 }] });
  if (page === 'volume') {
    const known = r.days.filter(d => d.length === 6), full = known.length === 30, hi = Math.max(...known.map(d => d[2])), lo = Math.min(...known.map(d => d[3]));
    return sheet({ ...top, foot: 'Full UTC days at this pool · buys and sells combined', blocks: [
      { text: `${full ? '30-day' : 'Partial'} pool volume · ${known.length ? usd(known.reduce((n, d) => n + d[5], 0)) : 'unavailable'}`, font: 'bold22', color: C.ink }, { bars: r.days.map(d => d.length === 6 ? d[5] : null) },
      { facts: [['Price now', px(r.px)], ['Days with data', known.length + ' of 30'], ...(full ? [['30-day low', `${px(lo)} · ${pct((lo / r.px - 1) * 100)}`], ['30-day high', `${px(hi)} · ${pct((hi / r.px - 1) * 100)}`]] : [])] },
      { text: full ? 'Past range, not a prediction.' : r.answered.GeckoTerminal ? 'Too few days for a price range. Grey bars have no data.' : 'GeckoTerminal, the source for daily prices, did not answer. Try again in a few minutes.', font: 'sans16', color: C.ink3 }] });
  }
  if (page === 'score') return sheet({ ...top, side: `${g.score}/10`, foot, blocks: [
    { rows: g.parts.map(p => [p.label, p.max ? `${p.pts}/${p.max}` : 'left out', p.pts >= p.max * 0.7 ? C.up : p.pts <= p.max * 0.25 ? C.down : C.ink, p.note]) },
    { text: Object.entries(r.answered).filter(([, v]) => v !== null).map(([k, v]) => k + (v ? ' answered' : ' did not answer')).join(' · '), font: 'sans16', color: C.ink3 },
    { text: 'Unknowns score low on purpose. A good score is not a guarantee.', font: 'sans16', color: C.ink3 }] });
  const age = r.launched ? Math.floor((Date.now() - r.launched) / 864e5) : null;
  return sheet({ ...top, foot, blocks: [
    { report: { logo: r.logo, score: g.score, name: r.name, label: g.label, rug: g.rug } },
    g.missing?.length && { text: `Not final: ${g.missing.join(' and ')} did not answer, so this score is lower than a full check would give. Ask again in a minute.`, font: 'sans16' },
    g.rugReasons.length ? { list: g.rugReasons.slice(0, 5) } : { text: 'No rug signals in the checks that could be read.' },
    ...(r.story ? [{ head: 'The story' }, { text: r.story.text }, { text: r.story.who.join(' '), font: 'sans16', color: C.ink3 }] : []),
    ...(g.take?.length ? [{ head: 'My read' }, { text: g.take.join(' ') }, { head: 'Numbers' }] : []),
    { facts: [['Price', px(r.px)], ['Launched', r.launched ? new Date(r.launched).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) + (age < 1 ? ' · today' : ` · ${age}d ago`) : 'Unknown'],
      ['Market cap', r.cap ? usd(r.cap) : 'Unknown'], ['Liquidity', usd(r.liq)], ['Liquidity locked', r.lpLocked == null ? 'Unknown' : Math.round(r.lpLocked) + '%'], ['Holders', a.holderCount ? a.holderCount.toLocaleString('en-US') : 'Unknown'],
      ['Top 10, no pools', a.topOutside == null ? 'Unknown' : a.topOutside.toFixed(1) + '%'], ['24h volume', r.vol24 ? usd(r.vol24) + (r.chg24 != null ? ' · ' + pct(r.chg24) : '') : 'Unknown', undefined],
      ['Created by', short(r.creator || a.actor) + (r.creatorPct != null ? ` · ${r.creatorPct.toFixed(1)}%` : '')], ['24h buys / sells', `${(r.buys ?? '--').toLocaleString('en-US')} / ${(r.sells ?? '--').toLocaleString('en-US')}`]] }] });
}
const SOCIAL = x => !/telegram|t\.me\//i.test(x.label + ' ' + x.url);
export const researchLinks = r => [['DEX Screener', r.sources['DEX Screener']], ...(r.links || []).filter(SOCIAL).map(x => [x.label[0].toUpperCase() + x.label.slice(1), x.url]), ...(r.assessment?.actorUrl ? [['Creator', r.assessment.actorUrl]] : [])].filter(x => x[1].length <= 512).slice(0, 4);
export { netName };

// The same check for HQ's page. The picture data stays here; HQ loads the coin picture itself.
export async function inspectFor(address, network) { const { logo, ...r } = await look(address, network || 'auto', Date.now(), 20); return r; }
