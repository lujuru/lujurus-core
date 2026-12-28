// The narrative behind a coin for /research and HQ's Token research page: what it is about and who is behind it.
// It reads what the coin itself links to (the X post it was made from, its X profile, its website, its description) and
// recent news, all free and without accounts. FxTwitter reads public X posts. HQ's free Cloudflare AI turns that into two or
// three sentences; when it is not available, the coin's own words are shown instead. Nothing here is guessed: "who" is built
// from facts only, and a sentence with a number that is not in the sources is dropped.
import dns from 'node:dns/promises';
import net from 'node:net';

const HQ = () => process.env.HQ_URL || 'https://claude-hq.lujurus.workers.dev';
const UA = 'Mozilla/5.0 (compatible; lujurus-core/1.0)', KEEP = 12 * 3600e3, KEEP_PLAIN = 20 * 60e3, AI_PER_DAY = 40;
const saved = new Map(); let ai = { day: '', n: 0 };
const clean = (s, n = 600) => String(s || '').replace(/[\u0000-\u001f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const maybe = p => Promise.resolve(p).catch(() => null);

/* ---------- reading pages a stranger chose: public addresses only ---------- */
export function isPrivate(ip) {
  if (net.isIPv6(ip)) { const x = ip.toLowerCase(), v4 = x.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/); return v4 ? isPrivate(v4[1]) : !/^[23]/.test(x) || /^2001:(0{0,3}|0?db8):|^2002:/.test(x); }
  const [a, b] = ip.split('.').map(Number);
  return !net.isIPv4(ip) || a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && (b === 168 || b === 0)) || (a === 198 && (b === 18 || b === 19));
}
async function page(url, max = 300e3, hops = 0) {
  const u = new URL(url);
  if (u.protocol !== 'https:' || u.port || u.username || net.isIP(u.hostname.replace(/[[\]]/g, '')) || !u.hostname.includes('.')) return null;
  const ips = await dns.lookup(u.hostname, { all: true }); if (!ips.length || ips.some(x => isPrivate(x.address))) return null;
  const r = await fetch(u, { headers: { 'User-Agent': UA, Accept: 'text/html,application/json' }, redirect: 'manual', signal: AbortSignal.timeout(5000) });
  if (r.status >= 300 && r.status < 400) { r.body?.cancel(); return hops < 2 && r.headers.get('location') ? page(new URL(r.headers.get('location'), u).href, max, hops + 1) : null; }
  if (!r.ok || !r.body) return null;
  const parts = []; let n = 0; for await (const b of r.body) { parts.push(b); n += b.length; if (n > max) break; }
  return Buffer.concat(parts).toString('utf8');
}
const SOCIAL = /(^|\.)(x|twitter|t|telegram|instagram|tiktok|youtube|youtu|reddit|discord|facebook|google|pump|dexscreener|linktr)\.(com|me|gg|be|fun|ee)$/i;
const words = s => clean(s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#x27;|&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"').replace(/&[a-z#0-9]+;/gi, ' '), 4000);
export function siteText(html) {
  const meta = k => (html.match(new RegExp(`<meta[^>]+(?:name|property)=["']${k}["'][^>]*>`, 'i'))?.[0].match(/content=(["'])([\s\S]*?)\1/i) || [])[2] || '';
  const about = words(meta('description') || meta('og:description')), body = words(html.replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' '));
  return clean([about, body].filter(Boolean).join(' · '), 1200);
}

/* ---------- X, through FxTwitter's free public reader ---------- */
export const xLink = s => { s = String(s || ''); const m = (/^https?:/i.test(s) ? s.replace(/^https?:\/\/(www\.|mobile\.)?(x|twitter)\.com\//i, '') : s).match(/^@?(\w{1,15})(?:\/status\/(\d{5,25}))?(?![\w.:])/i); return m && !/^(i|home|search|intent|share|https?)$/i.test(m[1]) ? { user: m[1], id: m[2] || null } : null; };
async function fx(path) { const r = await fetch('https://api.fxtwitter.com/' + path, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(5000) }); return r.ok ? r.json() : null; }

/* ---------- news ---------- */
const decode = s => words(s.replace(/<!\[CDATA\[|\]\]>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/<[^>]+>/g, ' '));
const PRICE_PAGE = /\bprice\b|live chart|market ?cap|how to buy|convert|to usd|listing|calculator|prediction|exchange rate|indicators?\b|convert|\b1 \w+ to \w+|\blive\b|coinglass|coingecko|coinmarketcap|- (binance|bybit|mexc|okx|bitget|kucoin|kraken|coinbase)$/i;
export function headlines(xml, r) {
  const esc = s => s.replace(/[^\w ]/g, '').trim(), name = esc(r.name), re = name.length >= 3 ? new RegExp('\\b' + name + '\\b', 'i') : null, out = [];
  for (const it of String(xml || '').split('<item>').slice(1, 30)) {
    const title = decode((it.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || ''), url = decode((it.match(/<link>([\s\S]*?)<\/link>/) || [])[1] || ''), at = Date.parse((it.match(/<pubDate>([\s\S]*?)<\/pubDate>/) || [])[1] || '');
    if (re?.test(title) && /coin|token|crypto|solana|memecoin|bnb|ethereum|\$[A-Z]/i.test(title) && !PRICE_PAGE.test(title) && /^https:/.test(url)) out.push({ title: title.slice(0, 160), url, at: at || null });
    if (out.length === 3) break;
  }
  return out;
}
async function news(r) {
  const q = `"${r.name.replace(/["\n]/g, '')}" (memecoin OR crypto OR token) when:60d`;
  const x = await fetch('https://news.google.com/rss/search?' + new URLSearchParams({ q, hl: 'en-US', gl: 'US', ceid: 'US:en' }), { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(5000) });
  return x.ok ? headlines(await x.text(), r) : [];
}

/* ---------- putting it together ---------- */
export async function gather(r) {
  const seen = r.seen || {}, handles = [...(r.links || []).map(x => x.url).filter(u => /\/\/(www\.)?(x|twitter)\.com\//i.test(u)), seen.solana?.twitter, seen.listing?.twitter].map(xLink).filter(Boolean);
  const post = handles.find(x => x.id), who = handles.find(x => !x.id);
  const site = [...(r.links || []).filter(x => /website/i.test(x.label)).map(x => x.url), seen.listing?.site].find(u => { try { return !SOCIAL.test(new URL(u).hostname); } catch { return false; } });
  const [p, u, html, meta, heads] = await Promise.all([post && maybe(fx(`${post.user}/status/${post.id}`)), who && maybe(fx(who.user)), site && maybe(page(site)), !r.description && r.metadata ? maybe(page(r.metadata, 60e3)) : null, maybe(news(r))]);
  let told = r.description; if (!told && meta) try { told = clean(JSON.parse(meta).description); } catch { /* not a description */ }
  const t = p?.tweet, a = u?.user;
  return { missed: !!((post && !t) || (who && !a) || (site && !html)), post: t ? { by: clean(t.author?.screen_name, 20), followers: +t.author?.followers || 0, text: clean(t.text, 700), at: (+t.created_timestamp || 0) * 1000, url: `https://x.com/${post.user}/status/${post.id}` } : null,
    profile: a ? { by: clean(a.screen_name, 20), followers: +a.followers || 0, text: clean(a.description, 400), joined: Date.parse(a.joined) || null } : null,
    site: html ? { host: new URL(site).hostname.replace(/^www\./, ''), text: siteText(html) } : null, description: clean(told, 900), news: heads || [] };
}
const count = n => n.toLocaleString('en-US');
// Who is behind it, from facts only. A linked account is not proof of who made the coin, and it says so.
export function behind(r, g) {
  const out = [], s = r.seen || {}, made = s.solana?.made, a = r.creator || r.assessment?.actor, gap = g.post && r.launched ? Math.round((r.launched - g.post.at) / 60e3) : null;
  const when = gap == null || Math.abs(gap) > 2 * 1440 ? '' : gap >= 0 ? `, posted ${gap < 120 ? gap + ' minutes' : Math.round(gap / 60) + ' hours'} before trading began` : '';
  if (g.post) out.push(`It links to an X post by @${g.post.by} (${count(g.post.followers)} followers)${when}. That does not prove they made it.`);
  if (g.profile) out.push(`Its X account is @${g.profile.by} (${count(g.profile.followers)} followers${g.profile.joined ? ', since ' + new Date(g.profile.joined).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }) : ''}).`);
  if (s.ads?.takeover) out.push('DEX Screener lists it as a community takeover, so the first team is probably gone.');
  out.push((a ? `Launched by wallet ${a.slice(0, 5)}…${a.slice(-4)}${r.launchpad ? ` on ${r.launchpad}` : ''}` : `${r.launchpad ? `Launched on ${r.launchpad}. ` : ''}The launching wallet is not reported`) + (made >= 1000 ? `. A wallet tied to the launch has made ${count(made)} coins, so that is a launch service` : made > 1 ? `. That developer has made ${count(made)} coins` : '') + '. No real name is confirmed.');
  return out;
}
// Only sentences whose numbers are all in the sources are kept.
export function checked(text, facts) {
  const src = facts.replace(/[,\s]/g, ''), t = clean(text, 700).replace(/[*_#`]|https?:\/\/\S+/g, '').replace(/\s*[—–]\s*/g, ', ').replace(/\s+/g, ' ').trim();
  if (!t || /^\W*unknown\b/i.test(t)) return null;
  const keep = (t.match(/[^.!?]+(?:[.!?]+(?=\s|$)|$)|\S+/g) || []).map(x => x.trim()).filter(x => x && (x.match(/\d[\d,]*/g) || []).every(n => src.includes(n.replace(/,/g, '')))).join(' ').trim();
  return keep.length >= 30 ? keep : null;
}
async function write(r, g) {
  const day = new Date().toISOString().slice(0, 10); if (ai.day !== day) ai = { day, n: 0 };
  if (!process.env.CORE_KEY || ai.n >= AI_PER_DAY) return null;
  ai.n++;
  const facts = JSON.stringify({ name: r.name, symbol: r.symbol, description: g.description || undefined, linkedPost: g.post?.text, xProfile: g.profile?.text, website: g.site?.text, news: g.news.map(x => x.title), themes: r.seen?.listing?.themes }).slice(0, 6000);
  const x = await fetch(HQ() + '/api/story', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Core-Key': process.env.CORE_KEY }, body: JSON.stringify({ facts }), signal: AbortSignal.timeout(12000) });
  return x.ok ? checked((await x.json()).text, facts) : null;
}
export async function story(r) {
  const key = r.chain + ':' + r.addr, hit = saved.get(key), now = Date.now(); if (hit && now - hit.at < (hit.v.by === 'ai' ? KEEP : KEEP_PLAIN)) return hit.v;
  const g = await gather(r), any = g.description || g.post?.text || g.profile?.text || g.site?.text || g.news.length;
  let text = any ? await maybe(write(r, g)) : null; const by = text ? 'ai' : 'own';
  if (!text) text = g.description ? `In its own words: ${g.description.length > 420 ? g.description.slice(0, 420).replace(/\s\S*$/, '') + '…' : g.description}` : g.post?.text ? `It comes from this post by @${g.post.by}: “${g.post.text.replace(/\s*https?:\/\/\S+/g, '').slice(0, 320)}”`
    : g.site?.text ? `From its website: ${g.site.text.slice(0, 320).replace(/\s\S*$/, '')}…` : g.profile?.text ? `From its X profile: ${g.profile.text}` : g.missed ? 'Its pages could not be read this time, so the story is unknown. Ask again later.' : 'No story found. It has no description, readable website, linked post or news, which is a weak sign for a memecoin.';
  const v = { text, by, who: behind(r, g), read: [g.description && 'its description', g.post && 'the linked X post', g.profile && 'its X profile', g.site && g.site.host, g.news.length && 'Google News'].filter(Boolean), post: g.post?.url || null, news: g.news };
  for (const [k, x] of saved) if (now - x.at > KEEP) saved.delete(k); while (saved.size > 300) saved.delete(saved.keys().next().value);
  saved.set(key, { at: now, v }); return v;
}
