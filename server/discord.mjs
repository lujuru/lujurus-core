// Generated from claude-hq/src/discord.js by tools/sync-discord.sh. Edit the original, then re-run the script.
import { DurableObject } from './do-shim.mjs';
import { FINDINGS } from './overrides.mjs';
import { STORY } from './overrides.mjs';

/* Lujurus HQ · Discord archive
   One read-only bot. Each server it is in gets its own SQLite Durable Object, so data from different servers never mixes.
   The collector runs on Durable Object alarms in Cloudflare, so nothing depends on John's computer or phone.
   Access needs the HQ password AND a second lock: the Discord password (DISCORD_PASSWORD) or,
   if that isn't set, a GitHub sign-in as the allowed account.

   Secrets (Cloudflare dashboard > Workers > claude-hq > Settings > Variables and Secrets, type Secret):
     DISCORD_TOKEN         bot token from the Discord developer portal
     DISCORD_PASSWORD      the archive's own password (when set, it replaces the GitHub sign-in)
     GITHUB_CLIENT_ID      from the GitHub OAuth app
     GITHUB_CLIENT_SECRET  from the GitHub OAuth app
*/

const API = 'https://discord.com/api/v10';
const UA = 'DiscordBot (https://claude-hq.lujurus.workers.dev, 1.0)';
const GH_COOKIE = 'hq_gh';
const GH_HOURS = 12;
const PW_COOKIE = 'hq_dpw';
const PW_DAYS = 30;
const allowedUser = env => String(env.GITHUB_USER || 'lujuru').toLowerCase();

const MSG_TYPES = new Set([0, 2, 5, 10, 11, 12, 13]);   // channels that hold messages
const THREAD_PARENTS = new Set([0, 5, 15, 16]);         // channels that can hold threads
const THREAD_TYPES = new Set([10, 11, 12]);
const SYNC_EVERY = 30 * 60e3;        // refresh channel list and active threads
const LIVE_EVERY = 3 * 60e3;         // check open channels for new messages
const LIVE_ARCHIVED = 6 * 3600e3;    // check archived threads for new messages
// On the own server there are no per-run limits, so these can be raised with environment settings.
const ENV = (globalThis.process && globalThis.process.env) || {};
const FAST = +ENV.DISCORD_FAST_MS || 6000, IDLE = 150e3;     // working: a run every 6 s; idle: every 2.5 min (live checks are every 3 min anyway)
// Daily budget for this server's archive. Cloudflare's free plan allows 5M rows read, 100k rows written, and 100k requests a day
// for the whole account, so each server keeps well under half and leaves room for HQ and the photo storage.
const BUDGET = { soft: { r: 1.5e6, w: 30000, q: 25000 }, hard: { r: 2.0e6, w: 40000, q: 32000 } };
const BATCH = +ENV.DISCORD_BATCH || 24;                     // Discord calls per run (Cloudflare free allows 50 outbound requests per run)
const MEDIA_MAX_FILE = 250 * 1024 * 1024;    // originals are streamed in pieces, so big videos fit; larger ones are listed but not saved
const SHARD_CAP = 900 * 1024 * 1024;          // each storage object holds up to 1 GB on the free plan; keep a margin
const MEDIA_CAP = 2 * SHARD_CAP;               // per server: two storage objects, so both servers stay inside the 5 GB free total
const MEDIA_PER_RUN = +ENV.DISCORD_MEDIA_PER_RUN || 3, MEDIA_BYTES_PER_RUN = (+ENV.DISCORD_MEDIA_MB_PER_RUN || 120) * 1024 * 1024;
const SCAN_VERSION = 2;
const CHUNK = 1900000;                       // SQLite values must stay under 2 MB

const json = (d, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });
const readCookie = (req, name) => { const m = (req.headers.get('Cookie') || '').match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)')); return m ? m[1] : null; };
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const big = s => BigInt(s);
const maxId = (a, b) => !a ? b : !b ? a : (big(a) > big(b) ? a : b);
const minId = (a, b) => !a ? b : !b ? a : (big(a) < big(b) ? a : b);

/* ---------- GitHub sign-in (second lock) ---------- */
// Requests HQ let in through its read-only share link. Only the Worker can add to this set, so it cannot be forged.
export const shareRequests = new WeakSet();
async function hmacKey(env) {
  return crypto.subtle.importKey('raw', new TextEncoder().encode('hq-discord:' + env.GITHUB_CLIENT_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}
// Password lock: the cookie is signed with a key made from the password, so changing the password signs everyone out.
async function pwKey(env) {
  return crypto.subtle.importKey('raw', new TextEncoder().encode('hq-discord-pw:' + env.DISCORD_PASSWORD), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}
async function pwSignedIn(req, env) {
  if (!env.DISCORD_PASSWORD) return false;
  const c = readCookie(req, PW_COOKIE); if (!c) return false;
  const [exp, sig] = c.split('.'); if (!/^\d{13}$/.test(exp || '') || !sig || +exp < Date.now()) return false;
  try {
    const raw = Uint8Array.from(atob(sig.replace(/-/g, '+').replace(/_/g, '/')), x => x.charCodeAt(0));
    return await crypto.subtle.verify('HMAC', await pwKey(env), raw, new TextEncoder().encode('discord:' + exp));
  } catch { return false; }
}
const lockInfo = env => ({ locked: true, password: !!env.DISCORD_PASSWORD, github: !env.DISCORD_PASSWORD && !!(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET) });
async function signedIn(req, env) {
  if (shareRequests.has(req) && req.method === 'GET') return true;
  if (await pwSignedIn(req, env)) return true;
  if (env.DISCORD_PASSWORD || !env.GITHUB_CLIENT_SECRET) return false;
  const c = readCookie(req, GH_COOKIE); if (!c) return false;
  const [body, sig] = c.split('.'); if (!body || !sig) return false;
  try {
    const raw = Uint8Array.from(atob(sig.replace(/-/g, '+').replace(/_/g, '/')), x => x.charCodeAt(0));
    if (!await crypto.subtle.verify('HMAC', await hmacKey(env), raw, new TextEncoder().encode(body))) return false;
    const d = JSON.parse(atob(body.replace(/-/g, '+').replace(/_/g, '/')));
    return d.u === allowedUser(env) && d.exp > Date.now();
  } catch { return false; }
}
const cookie = (name, val, maxAge) => `${name}=${val}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;

export async function discordAuth(req, env, url) {
  const step = url.pathname.slice('/discord/auth/'.length);
  if (step === 'out') {
    const h = new Headers({ Location: '/discord' });
    h.append('Set-Cookie', cookie(GH_COOKIE, '', 0)); h.append('Set-Cookie', cookie(PW_COOKIE, '', 0));
    return new Response(null, { status: 302, headers: h });
  }
  if (step === 'password') {
    const back = msg => new Response(null, { status: 303, headers: { Location: '/discord' + (msg ? '?lock=' + msg : '') } });
    if (req.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
    if (req.headers.get('Origin') !== url.origin) return new Response('Bad request', { status: 403 });
    if (!env.DISCORD_PASSWORD) return back('unset');
    const ip = req.headers.get('CF-Connecting-IP') || 'unknown';
    if (env.HQ_LOGIN_LIMIT && !(await env.HQ_LOGIN_LIMIT.limit({ key: 'discord:' + ip })).success) return back('slow');
    const typed = String((await req.formData().catch(() => null))?.get('password') || '').slice(0, 256);
    const digest = v => crypto.subtle.digest('SHA-256', new TextEncoder().encode(v));
    const [a, b] = await Promise.all([digest(typed), digest(env.DISCORD_PASSWORD)]);
    if (!typed || !crypto.subtle.timingSafeEqual(a, b)) return back('wrong');
    const exp = String(Date.now() + PW_DAYS * 86400e3);
    const sig = b64u(await crypto.subtle.sign('HMAC', await pwKey(env), new TextEncoder().encode('discord:' + exp)));
    return new Response(null, { status: 303, headers: { Location: '/discord', 'Set-Cookie': cookie(PW_COOKIE, exp + '.' + sig, PW_DAYS * 86400) } });
  }
  if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET) return new Response('GitHub sign-in is not set up yet.', { status: 503 });
  const redirect = url.origin + '/discord/auth/callback';
  if (step === 'start') {
    const state = b64u(crypto.getRandomValues(new Uint8Array(18)));
    const to = 'https://github.com/login/oauth/authorize?' + new URLSearchParams({ client_id: env.GITHUB_CLIENT_ID, redirect_uri: redirect, state, allow_signup: 'false' });
    return new Response(null, { status: 302, headers: { Location: to, 'Set-Cookie': cookie('hq_gh_state', state, 600) } });
  }
  if (step === 'callback') {
    const state = url.searchParams.get('state'), code = url.searchParams.get('code');
    if (!state || state !== readCookie(req, 'hq_gh_state') || !code) return new Response('Sign-in expired. Go back to HQ and try again.', { status: 400 });
    const tok = await (await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET, code, redirect_uri: redirect })
    })).json().catch(() => ({}));
    if (!tok.access_token) return new Response('GitHub did not confirm the sign-in. Try again.', { status: 401 });
    const user = await (await fetch('https://api.github.com/user', { headers: { Authorization: 'Bearer ' + tok.access_token, 'User-Agent': 'lujurus-hq', Accept: 'application/vnd.github+json' } })).json().catch(() => ({}));
    const login = String(user.login || '').toLowerCase();
    if (login !== allowedUser(env)) return new Response('This GitHub account is not allowed into the Discord archive.', { status: 403 });
    const body = b64u(new TextEncoder().encode(JSON.stringify({ u: login, exp: Date.now() + GH_HOURS * 3600e3 })));
    const sig = b64u(await crypto.subtle.sign('HMAC', await hmacKey(env), new TextEncoder().encode(body)));
    const h = new Headers({ Location: '/discord' });
    h.append('Set-Cookie', cookie(GH_COOKIE, body + '.' + sig, GH_HOURS * 3600));
    h.append('Set-Cookie', cookie('hq_gh_state', '', 0));
    return new Response(null, { status: 302, headers: h });
  }
  return new Response('Not found', { status: 404 });
}

/* ---------- API for the HQ page ---------- */
const archive = (env, name) => env.DISCORD.get(env.DISCORD.idFromName(name));
const call = async (stub, path, body) => (await stub.fetch('https://d' + path, body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) })).json();

// When the own server is linked (CORE_URL + CORE_KEY), HQ only checks the locks here and hands the request to it.
// The server holds the archive and runs the bot 24/7, so none of Cloudflare's daily storage limits apply.
async function toCore(req, env, url) {
  if (!env.CORE_TRUSTED && !await signedIn(req, env)) return json(lockInfo(env), 401);
  if (req.method === 'POST' && req.headers.get('X-HQ') !== '1') return json({ error: 'Bad request' }, 400);
  const h = new Headers({ 'X-Core-Key': env.CORE_KEY });
  for (const k of ['Range', 'Content-Type', 'X-HQ']) { const v = req.headers.get(k); if (v) h.set(k, v); }
  try {
    const r = await fetch(env.CORE_URL.replace(/\/$/, '') + url.pathname + url.search, { method: req.method, headers: h, body: req.method === 'POST' ? req.body : null });
    const out = new Headers(r.headers); out.set('X-Robots-Tag', 'noindex');
    return new Response(r.body, { status: r.status, headers: out });
  } catch { return json({ error: 'Your server did not answer. It may be restarting; try again in a minute.' }, 502); }
}

export async function discordApi(req, env, url) {
  if (env.CORE_URL && env.CORE_KEY) return toCore(req, env, url);
  if (!env.CORE_TRUSTED && !await signedIn(req, env)) return json(lockInfo(env), 401);
  if (req.method === 'POST' && req.headers.get('X-HQ') !== '1') return json({ error: 'Bad request' }, 400);
  const path = url.pathname.slice('/api/d'.length);
  const reg = archive(env, '_registry');
  try {
    if (path === '/status') {
      const servers = (await call(reg, '/servers')).servers || [];
      const full = url.searchParams.get('full') === '1' ? '?full=1' : '';
      const out = await Promise.all(servers.map(async s => ({ ...s, ...(await call(archive(env, s.id), '/status' + full)) })));
      return json({ token: !!env.DISCORD_TOKEN, servers: out, findings: FINDINGS, user: allowedUser(env) });
    }
    if (path === '/discover' && req.method === 'POST') {
      if (!env.DISCORD_TOKEN) return json({ error: 'The bot token is not saved in Cloudflare yet.' }, 400);
      const r = await fetch((env.DISCORD_API || API) + '/users/@me/guilds', { headers: { Authorization: 'Bot ' + env.DISCORD_TOKEN, 'User-Agent': UA } });
      if (r.status === 401) return json({ error: 'Discord rejected the bot token. Reset it in the developer portal and save the new one in Cloudflare.' }, 400);
      if (!r.ok) return json({ error: 'Discord said ' + r.status + '. Try again in a minute.' }, 502);
      const guilds = (await r.json()).map(g => ({ id: g.id, name: g.name, icon: g.icon || '' }));
      await call(reg, '/servers', { guilds });
      for (const g of guilds) { const stub = archive(env, g.id); await call(stub, '/init', g); await call(stub, '/sync', {}).catch(() => null); }
      return json({ ok: true, found: guilds.length });
    }
    const m = path.match(/^\/s\/(\d{1,25})\/([a-z]+)$/);
    if (m) {
      const known = ((await call(reg, '/servers')).servers || []).some(s => s.id === m[1]);
      if (!known) return json({ error: 'Unknown server' }, 404);
      const stub = archive(env, m[1]);
      const range = req.headers.get('Range');
      return stub.fetch('https://d/' + m[2] + url.search, { method: req.method, headers: range ? { Range: range } : {}, body: req.method === 'POST' ? await req.text() : null });
    }
    return json({ error: 'Unknown request' }, 404);
  } catch (e) { return json({ error: String(e && e.message || e) }, 500); }
}

// Safety net every 30 minutes: any server switched on gets its collector timer back if it was lost.
export async function discordScheduled(env) {
  if (!env.DISCORD) return;
  const servers = (await call(archive(env, '_registry'), '/servers')).servers || [];
  // Once the own server runs the bot, the old Cloudflare collector is switched off so nothing runs twice.
  if (env.CORE_URL && env.CORE_KEY) { for (const s of servers) await call(archive(env, s.id), '/stop', {}).catch(() => null); return; }
  for (const s of servers) await call(archive(env, s.id), '/kick', {});
}

/* ---------- secrets in messages ---------- */
// Anything that looks like a live credential is masked before it is stored, so it never sits in the archive or search.
const SECRET_RES = [
  /\b[MNO][A-Za-z\d_-]{23,27}\.[\w-]{6}\.[\w-]{27,40}\b/g,            // Discord tokens
  /\b(?:sk|pk|rk)[-_](?:live|test|proj)?[-_]?[A-Za-z0-9]{20,}\b/g,     // API keys
  /\bgh[pousr]_[A-Za-z0-9]{30,}\b/g, /\bAKIA[0-9A-Z]{16}\b/g, /\bAIza[0-9A-Za-z_-]{35}\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g,
  /\b0x[a-fA-F0-9]{64}\b/g,                                            // EVM private keys
  /\b[1-9A-HJ-NP-Za-km-z]{85,90}\b/g                                   // Solana private keys
];
const PASS_RE = /\b(pass(?:word|wd|code)?|pwd|pin|2fa|otp|login)\s*(?:is|:|=|-)\s*(\S{3,})/gi;
const HINT_RE = /\b(seed phrase|recovery phrase|secret phrase|mnemonic|private key|password|passcode|backup code|2fa code)\b/i;
const maskTok = s => s.slice(0, 3) + '•••';
function scrub(text) {
  let s = String(text || ''), sens = 0;
  for (const re of SECRET_RES) s = s.replace(re, t => { sens = 1; return maskTok(t); });
  s = s.replace(PASS_RE, (all, k, v) => { sens = 1; return all.slice(0, all.length - v.length) + maskTok(v); });
  if (!sens && HINT_RE.test(s)) sens = 2;
  return { text: s, sens };
}

/* ---------- CRC-32 (needed by ZIP files) ---------- */
const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(crc, b) { crc = ~crc >>> 0; for (let i = 0; i < b.length; i++) crc = CRC_T[(crc ^ b[i]) & 0xFF] ^ (crc >>> 8); return ~crc >>> 0; }
function dosTime(iso) {
  const d = new Date(new Date(iso).getTime() - 7 * 3600e3); // Arizona local time, no daylight saving
  return { time: (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | Math.floor(d.getUTCSeconds() / 2), date: (Math.max(0, d.getUTCFullYear() - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate() };
}

/* ---------- reading a channel's purpose from its name and contents ---------- */
const cap = s => (s.charAt(0).toUpperCase() + s.slice(1)).replace(/\bi\b/g, 'I');
function classify(name, st) {
  const n = name.toLowerCase(), has = re => re.test(n), ratio = st.media / st.n;
  if (has(/trad|crypto|coin|meme|degen|alpha|calls|chart|wallet|pump|token/)) return 'trading';
  if (has(/journey|progress|glow|transform|before|after|gym|hair|skin|log/)) return ratio > 0 ? 'sequence' : 'notes';
  if (has(/own|things|stuff|collection|gear|closet|wardrobe|fits|outfit|pc|build|setup|parts|car/)) return 'collection';
  if (has(/bucket|goal|todo|to-do|what-to|wish|plan|ideas|list/)) return 'list';
  if (has(/web|site|link|resource|tool|read|article|bookmark/) || st.links / st.n >= 0.5) return 'links';
  if (ratio >= 0.6) return 'sequence';
  if (ratio >= 0.3) return 'gallery';
  return 'notes';
}

/* ---------- one archive per server ---------- */
export class DiscordArchive extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    const raw = ctx.storage.sql;
    // Any change to the channel table refreshes the cached channel summary.
    // Also counts rows read and written, so usage against the free daily limits is visible in Manage.
    this.use = { reads: 0, writes: 0, since: Date.now() };
    this.sql = { exec: (q, ...a) => {
      if (/^\s*(UPDATE|INSERT INTO|DELETE FROM) ch\b/.test(q)) this.touch();
      const c = raw.exec(q, ...a), u = this.use;
      u.writes += c.rowsWritten || 0;
      const ta = c.toArray.bind(c), on = c.one.bind(c);
      c.toArray = () => { const r = ta(); u.reads += c.rowsRead; return r; };
      c.one = () => { const r = on(); u.reads += c.rowsRead; return r; };
      return c;
    } };
    this.sql.exec(`CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT);
      CREATE TABLE IF NOT EXISTS ch (id TEXT PRIMARY KEY, name TEXT, type INTEGER, parent_id TEXT, position INTEGER DEFAULT 0,
        is_thread INTEGER DEFAULT 0, archived INTEGER DEFAULT 0, removed INTEGER DEFAULT 0, selected INTEGER DEFAULT 0,
        oldest_id TEXT, newest_id TEXT, done INTEGER DEFAULT 0, count INTEGER DEFAULT 0, oldest_ts TEXT, newest_ts TEXT,
        last_checked INTEGER DEFAULT 0, error TEXT, threads_done INTEGER DEFAULT 0, threads_before TEXT, pages INTEGER DEFAULT 0);
      CREATE TABLE IF NOT EXISTS messages (rid INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE, channel_id TEXT, author_id TEXT, author TEXT,
        bot INTEGER, ts TEXT, edited TEXT, type INTEGER, content TEXT, reply_to TEXT, attachments TEXT, embeds TEXT, sens INTEGER DEFAULT 0);
      CREATE INDEX IF NOT EXISTS m_ch_ts ON messages (channel_id, ts);
      CREATE INDEX IF NOT EXISTS m_ts ON messages (ts);
      CREATE INDEX IF NOT EXISTS m_sens ON messages (sens);
      CREATE TABLE IF NOT EXISTS events (at INTEGER, kind TEXT, text TEXT);
      CREATE TABLE IF NOT EXISTS att (id TEXT PRIMARY KEY, msg_id TEXT, channel_id TEXT, ts TEXT, name TEXT, type TEXT, size INTEGER, url TEXT,
        w INTEGER, h INTEGER, saved INTEGER DEFAULT 0, note TEXT, tries INTEGER DEFAULT 0);
      CREATE INDEX IF NOT EXISTS att_msg ON att (msg_id);
      CREATE INDEX IF NOT EXISTS att_q ON att (saved, note);
      CREATE TABLE IF NOT EXISTS blob (key TEXT, part INTEGER, data BLOB, PRIMARY KEY (key, part));`);
    for (const col of ['media_done INTEGER DEFAULT 0', 'media_before TEXT']) { try { this.sql.exec('ALTER TABLE ch ADD COLUMN ' + col); } catch {} }
    try { this.sql.exec('ALTER TABLE messages ADD COLUMN extra TEXT'); } catch {}
    try { this.sql.exec('CREATE INDEX IF NOT EXISTS att_ch ON att (channel_id)'); } catch {}
    for (const col of ['proxy TEXT', 'thumb INTEGER DEFAULT 0', 'crc INTEGER', 'shard INTEGER', 'ttype TEXT', 'ptries INTEGER DEFAULT 0']) { try { this.sql.exec('ALTER TABLE att ADD COLUMN ' + col); } catch {} }
    try { this.sql.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS msg_fts USING fts5(content, author, tokenize='unicode61 remove_diacritics 2')`); this.fts = true; }
    catch { this.fts = false; }
  }
  // Settings and counters are kept in memory and written back only when they change, to stay well inside the free read/write limits.
  get(k, d = null) {
    if (!this.mem) this.mem = new Map();
    if (!this.mem.has(k)) { const r = this.sql.exec('SELECT v FROM kv WHERE k = ?', k).toArray()[0]; this.mem.set(k, r ? r.v : null); }
    const v = this.mem.get(k); return v == null ? d : JSON.parse(v);
  }
  set(k, v) {
    if (!this.mem) this.mem = new Map();
    const j = JSON.stringify(v); if (this.mem.get(k) === j) return;
    this.mem.set(k, j); (this.dirty || (this.dirty = new Set())).add(k);
  }
  // Today's usage (UTC day, the same day Cloudflare counts), kept in one small record.
  today() {
    const d = new Date().toISOString().slice(0, 10);
    let t = this.get('day'); if (!t || t.d !== d) t = { d, r: 0, w: 0, q: 0 };
    const u = this.use, last = this.lastUse || { reads: 0, writes: 0 };
    t.r += u.reads - last.reads; t.w += u.writes - last.writes; this.lastUse = { reads: u.reads, writes: u.writes };
    return t;
  }
  budget() { const t = this.get('day'); const d = new Date().toISOString().slice(0, 10); if (!t || t.d !== d) return 'normal'; const k = +this.env.DISCORD_BUDGET_SCALE || 1; const over = l => t.r > l.r * k || t.w > l.w * k || t.q > l.q * k; return over(BUDGET.hard) ? 'paused' : over(BUDGET.soft) ? 'saver' : 'normal'; }
  flush() {
    const t = this.today(); this.set('day', t);
    if (!this.dirty || !this.dirty.size) return;
    for (const k of this.dirty) this.sql.exec('INSERT OR REPLACE INTO kv (k, v) VALUES (?, ?)', k, this.mem.get(k));
    this.dirty.clear();
  }
  // Running totals so nothing has to be recounted on every status check.
  tot() {
    let t = this.get('tot');
    if (!t) { const r = this.sql.exec('SELECT COUNT(*) AS n, MIN(ts) AS first, MAX(ts) AS last, SUM(sens > 0) AS f FROM messages').one(); t = { n: r.n || 0, first: r.first, last: r.last, flagged: r.f || 0 }; this.set('tot', t); }
    return t;
  }
  mtot(force) {
    let t = this.get('mtot');
    if (!t || force) {
      const r = this.sql.exec(`SELECT COUNT(*) AS total, COALESCE(SUM(saved), 0) AS saved, COALESCE(SUM(CASE WHEN saved = 1 THEN size ELSE 0 END), 0) AS bytes,
        COALESCE(SUM(CASE WHEN saved = 0 AND note IS NULL THEN 1 ELSE 0 END), 0) AS pending, COALESCE(SUM(CASE WHEN note IS NOT NULL THEN 1 ELSE 0 END), 0) AS skipped FROM att`).one();
      t = { ...r, at: Date.now() }; this.set('mtot', t);
    }
    return t;
  }
  bump(key, patch) { const t = key === 'tot' ? this.tot() : this.mtot(); for (const [k, v] of Object.entries(patch)) t[k] = (t[k] || 0) + v; this.set(key, t); }
  log(kind, text) {
    this.sql.exec('INSERT INTO events (at, kind, text) VALUES (?, ?, ?)', Date.now(), kind, text);
    this.sql.exec('DELETE FROM events WHERE rowid NOT IN (SELECT rowid FROM events ORDER BY at DESC LIMIT 60)');
  }

  async fetch(req) {
    const url = new URL(req.url), p = url.pathname.split('/').filter(Boolean)[0], post = req.method === 'POST';
    const body = post && p !== 's-put' ? await req.json().catch(() => ({})) : {};
    { const t = this.today(); t.q++; this.set('day', t); }
    try {
      // registry instance only
      if (p === 'servers') {
        if (post) {
          const old = this.get('servers', []), ids = new Set(body.guilds.map(g => g.id));
          const merged = body.guilds.map(g => ({ ...g, present: true })).concat(old.filter(o => !ids.has(o.id)).map(o => ({ ...o, present: false })));
          this.set('servers', merged); return json({ ok: true });
        }
        return json({ servers: this.get('servers', []) });
      }
      if (p === 'init') { this.set('guild', body); return json({ ok: true }); }
      if (p === 'status') return json(this.status(url.searchParams.get('full') === '1'));
      if (p === 'start' && post) {
        if (!this.env.DISCORD_TOKEN) return json({ error: 'The bot token is not saved in Cloudflare yet.' }, 400);
        this.set('running', true); this.set('stopped_by_user', false); this.set('run', { ...this.get('run', {}), error: null, pause: 0 });
        this.log('start', 'Switched on');
        await this.ctx.storage.setAlarm(Date.now() + 200);
        return json(this.status(true));
      }
      if (p === 'stop' && post) {
        this.set('running', false); this.set('stopped_by_user', true);
        await this.ctx.storage.deleteAlarm();
        this.log('stop', 'Switched off');
        return json(this.status(true));
      }
      if (p === 'kick') {
        if (this.get('running') && !(await this.ctx.storage.getAlarm())) { await this.ctx.storage.setAlarm(Date.now() + 1000); this.log('info', 'Collector timer restarted by the safety check'); }
        return json({ ok: true });
      }
      if (p === 'sync' && post) {
        if (!this.env.DISCORD_TOKEN) return json({ error: 'The bot token is not saved in Cloudflare yet.' }, 400);
        const ops = { n: 0 }; await this.syncChannels(ops); return json(this.status(true));
      }
      if (p === 'select' && post) {
        const v = body.selected ? 1 : 0;
        if (body.all) this.sql.exec('UPDATE ch SET selected = ? WHERE is_thread = 0 AND type IN (0,2,5,13,15,16)', v);
        else for (const id of (body.ids || []).slice(0, 500)) this.sql.exec('UPDATE ch SET selected = ? WHERE id = ? AND is_thread = 0', v, String(id));
        this.touch();
        this.log('select', v ? 'Channels added to reading list' : 'Channels removed from reading list');
        if (this.get('running')) await this.ctx.storage.setAlarm(Date.now() + 500);
        return json(this.status(true));
      }
      if (p === 'forget' && post) return json(await this.forget(body.names || []));
      if (p === 's-del' && post) { const ids = (body.ids || []).slice(0, 500); for (const id of ids) this.sql.exec('DELETE FROM blob WHERE key = ? OR key = ?', String(id), String(id) + ':t'); return json({ ok: true }); }
      if (p === 'search') return json(this.search(url.searchParams));
      if (p === 'export') return json(this.exportPage(url.searchParams));
      if (p === 'insights') return json(this.insights());
      if (p === 'story') return json(this.story());
      if (p === 'chapter') return json(this.chapter(url.searchParams));
      if (p === 'media') return await this.media(url.searchParams.get('id'), req.headers.get('Range'), url.searchParams);
      if (p === 's-store' && post) return json(await this.shardStore(body));
      if (p === 's-put' && post) { this.sql.exec('INSERT OR REPLACE INTO blob (key, part, data) VALUES (?, ?, ?)', url.searchParams.get('id'), +url.searchParams.get('part'), new Uint8Array(await req.arrayBuffer())); return json({ ok: true }); }
      if (p === 's-get') {
        const id = url.searchParams.get('id'); let size = +url.searchParams.get('size');
        if (!size) { const r = this.sql.exec('SELECT data FROM blob WHERE key = ? AND part = 0', id).toArray()[0]; return r ? new Response(new Uint8Array(r.data)) : new Response('Not found', { status: 404 }); }
        const b = this.shardBlob(id, req.headers.get('Range'), size);
        if (b.status === 416) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
        const h = { 'Accept-Ranges': 'bytes', 'Content-Length': String(b.end - b.start + 1) };
        if (b.partial) h['Content-Range'] = `bytes ${b.start}-${b.end}/${size}`;
        return new Response(b.stream, { status: b.partial ? 206 : 200, headers: h });
      }
      if (p === 'photos') return json(this.photos(url.searchParams));
      if (p === 'zip') return await this.zip(url.searchParams);
      return json({ error: 'Unknown request' }, 404);
    } catch (e) { return json({ error: String(e && e.message || e) }, 500); }
    finally { this.flush(); }
  }

  /* ----- status for HQ ----- */
  // Channel table is small; its summary is cached in memory and rebuilt only after channels change.
  chans() {
    if (this.chCache && this.chCache.v === this.chVer) return this.chCache.rows;
    const rows = this.sql.exec(`SELECT id, name, type, parent_id, position, is_thread, archived, selected, done, count, oldest_ts, newest_ts, last_checked, error, threads_done, media_done, removed FROM ch`).toArray();
    const byId = new Map(rows.map(r => [r.id, r]));
    for (const r of rows) r.parent_selected = r.parent_id && byId.has(r.parent_id) ? byId.get(r.parent_id).selected : 0;
    this.chCache = { v: this.chVer, rows }; return rows;
  }
  // Removes channels for good, by name: their messages, search entries, photos and stored files, plus any
  // threads and channels under them. They are remembered, so a later channel sync never brings them back.
  async forget(names) {
    const norm = x => String(x || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '');
    const want = new Set(names.map(norm).filter(Boolean));
    const all = this.sql.exec('SELECT id, name, parent_id FROM ch').toArray();
    const ids = new Set(all.filter(c => want.has(norm(c.name))).map(c => c.id));
    for (let grew = true; grew;) { grew = false; for (const c of all) if (c.parent_id && ids.has(c.parent_id) && !ids.has(c.id)) { ids.add(c.id); grew = true; } }
    const out = { channels: [], messages: 0, files: 0 };
    for (const id of ids) {
      out.channels.push(all.find(c => c.id === id).name);
      const atts = this.sql.exec('SELECT id, shard FROM att WHERE channel_id = ?', id).toArray();
      const byShard = {};
      for (const a of atts) { this.sql.exec('DELETE FROM blob WHERE key = ? OR key = ?', a.id, a.id + ':t'); if (a.shard != null) (byShard[a.shard] || (byShard[a.shard] = [])).push(a.id); }
      for (const [k, list] of Object.entries(byShard)) for (let i = 0; i < list.length; i += 400) await this.shardStub(+k).fetch('https://d/s-del', { method: 'POST', body: JSON.stringify({ ids: list.slice(i, i + 400) }) });
      if (this.fts) this.sql.exec('DELETE FROM msg_fts WHERE rowid IN (SELECT rid FROM messages WHERE channel_id = ?)', id);
      out.messages += this.sql.exec('SELECT COUNT(*) AS n FROM messages WHERE channel_id = ?', id).one().n;
      out.files += atts.length;
      this.sql.exec('DELETE FROM messages WHERE channel_id = ?', id);
      this.sql.exec('DELETE FROM att WHERE channel_id = ?', id);
      this.sql.exec('DELETE FROM ch WHERE id = ?', id);
      this.set('cls:' + id, null);
    }
    if (ids.size) {
      this.set('forgotten', [...new Set([...this.get('forgotten', []), ...ids])]);
      this.set('tot', null); this.tot(); this.mtot(true); this.touch();
      this.log('info', `Removed for good: ${out.channels.map(n => '#' + n).join(', ')} (${out.messages} messages, ${out.files} files)`);
      this.flush && this.flush();
    }
    return out;
  }
  touch() { this.chVer = (this.chVer || 0) + 1; }
  status(full) {
    const chans = this.chans().filter(c => !c.removed);
    const active = chans.filter(c => c.is_thread ? c.parent_selected === 1 : (c.selected === 1 && MSG_TYPES.has(c.type)));
    const backlog = active.filter(c => !c.done && !c.error).length;
    const threadScan = chans.filter(c => !c.is_thread && c.selected === 1 && THREAD_PARENTS.has(c.type) && !c.threads_done && !c.error).length;
    const tot = this.tot(), running = !!this.get('running'), run = this.get('run', {});
    const out = {
      guild: this.get('guild', {}), running, stoppedByUser: !!this.get('stopped_by_user'),
      phase: !running ? 'Off' : this.budget() === 'paused' ? 'Resting until 5 PM (daily budget)' : (backlog || threadScan) ? 'Collecting history' : active.length ? 'Watching for new messages' : 'No channels picked',
      lastRun: run.last || null, lastError: run.error || null, lastSync: this.get('last_sync', 0),
      totals: { messages: tot.n || 0, first: tot.first, last: tot.last, flagged: tot.flagged || 0, channelsPicked: chans.filter(c => !c.is_thread && c.selected && c.type !== 4).length,
        reading: active.length, historyDone: active.filter(c => c.done).length, backlog, threadScan, noAccess: active.filter(c => c.error).length },
      search: this.fts ? 'full-text' : 'basic',
      media: (({ total, saved, bytes, pending, skipped }) => ({ total, saved, bytes, pending, skipped }))(this.mtot()),
      privateThreadsBlocked: !!this.get('private_threads_blocked'),
      mediaScan: active.filter(c => c.done && !c.media_done).length,
      rev: [tot.n, this.mtot().saved].join(':'),
      usage: this.use,
      today: (({ r, w, q }) => ({ reads: r, writes: w, requests: q }))(this.today()), budget: this.budget(),
      budgetLimits: BUDGET.hard
    };
    if (full) {
      out.channels = chans.sort((a, b) => a.is_thread - b.is_thread || a.position - b.position || String(a.name).localeCompare(b.name)).map(c => ({ id: c.id, name: c.name, type: c.type, parent: c.parent_id, thread: !!c.is_thread, archived: !!c.archived,
        selected: !!c.selected, reads: c.is_thread ? c.parent_selected === 1 : (!!c.selected && MSG_TYPES.has(c.type)), done: !!c.done, count: c.count,
        first: c.oldest_ts, last: c.newest_ts, checked: c.last_checked, error: c.error }));
      out.events = this.sql.exec('SELECT at, kind, text FROM events ORDER BY at DESC LIMIT 20').toArray();
    }
    return out;
  }

  /* ----- search ----- */
  search(q) {
    const where = [], args = [];
    const text = (q.get('q') || '').trim().slice(0, 200);
    const limit = Math.min(100, +q.get('limit') || 40), offset = Math.max(0, +q.get('offset') || 0);
    if (q.get('channel')) { where.push('m.channel_id = ?'); args.push(q.get('channel')); }
    if (q.get('from')) { where.push('m.ts >= ?'); args.push(q.get('from')); }
    if (q.get('to')) { where.push('m.ts <= ?'); args.push(q.get('to') + 'T23:59:59.999Z'); }
    if (q.get('flagged') === '1') where.push('m.sens > 0');
    if (q.get('before')) { where.push('m.ts < ?'); args.push(q.get('before')); }
    if (q.get('after')) { where.push('m.ts > ?'); args.push(q.get('after')); }
    if (q.get('author')) { where.push('m.author LIKE ?'); args.push('%' + q.get('author') + '%'); }
    let sql;
    if (text && this.fts) {
      const match = text.split(/\s+/).filter(Boolean).map(t => '"' + t.replace(/"/g, '""') + '"').join(' ');
      sql = `SELECT m.* FROM msg_fts f JOIN messages m ON m.rid = f.rowid WHERE msg_fts MATCH ?${where.length ? ' AND ' + where.join(' AND ') : ''}`;
      args.unshift(match);
    } else {
      if (text) { where.push('(m.content LIKE ? OR m.author LIKE ?)'); args.push('%' + text + '%', '%' + text + '%'); }
      sql = `SELECT m.* FROM messages m${where.length ? ' WHERE ' + where.join(' AND ') : ''}`;
    }
    const order = q.get('order') === 'old' ? 'ASC' : 'DESC';
    const rows = this.sql.exec(`${sql} ORDER BY m.ts ${order} LIMIT ? OFFSET ?`, ...args, limit + 1, offset).toArray();
    const names = Object.fromEntries(this.sql.exec('SELECT id, name FROM ch').toArray().map(c => [c.id, c.name]));
    return { more: rows.length > limit, results: rows.slice(0, limit).map(r => this.shape(r, names)) };
  }
  shape(r, names) {
    return { id: r.id, channel: r.channel_id, channelName: names[r.channel_id] || r.channel_id, author: r.author, authorId: r.author_id, bot: !!r.bot, at: r.ts, edited: r.edited,
      content: r.content, replyTo: r.reply_to, attachments: JSON.parse(r.attachments || '[]'), embeds: JSON.parse(r.embeds || '[]'), flagged: r.sens, extra: r.extra ? JSON.parse(r.extra) : null };
  }
  // Plain counting over the archive, no AI. Cached until the message count changes.
  insights() {
    const total = this.tot().n;
    const cached = this.get('insights');
    if (cached && (cached.total === total || Date.now() - cached.at < 24 * 3600e3)) return cached;
    const names = Object.fromEntries(this.sql.exec('SELECT id, name FROM ch').toArray().map(c => [c.id, c.name]));
    const months = this.sql.exec("SELECT substr(ts, 1, 7) AS m, COUNT(*) AS n FROM messages GROUP BY m ORDER BY m").toArray();
    const channels = this.sql.exec('SELECT channel_id AS id, COUNT(*) AS n, MIN(ts) AS first, MAX(ts) AS last FROM messages GROUP BY channel_id ORDER BY n DESC LIMIT 12').toArray().map(c => ({ ...c, name: names[c.id] || c.id }));
    const people = this.sql.exec('SELECT author, author_id AS id, bot, COUNT(*) AS n, MIN(ts) AS first, MAX(ts) AS last FROM messages GROUP BY author_id ORDER BY n DESC LIMIT 10').toArray();
    // Arizona has no daylight saving: always UTC-7
    const hours = Array(24).fill(0);
    for (const r of this.sql.exec("SELECT CAST(substr(ts, 12, 2) AS INTEGER) AS h, COUNT(*) AS n FROM messages GROUP BY h").toArray()) hours[(r.h + 17) % 24] = r.n;
    const tick = {}, dom = {}, terms = {};
    const TERMS = ['memestock', 'meme', 'memecoin', 'pump', 'pump.fun', 'solana', 'sol', 'bnb', 'bsc', 'base', 'eth', 'bitcoin', 'btc', 'phantom', 'fomo', 'dex', 'rug', 'airdrop', 'wallet', 'cate', 'cinu', 'trade', 'trading', 'buy', 'sell', 'profit', 'loss'];
    const termSet = new Set(TERMS);
    const rows = this.sql.exec('SELECT ts, content FROM messages WHERE content != \'\' ORDER BY ts DESC LIMIT 40000').toArray();
    for (let i = rows.length - 1; i >= 0; i--) {
      const { ts, content } = rows[i];
      for (const m of content.matchAll(/\$([A-Za-z][A-Za-z0-9]{1,9})\b/g)) { const k = '$' + m[1].toUpperCase(); const t = tick[k] || (tick[k] = { k, n: 0, first: ts }); t.n++; t.last = ts; }
      for (const m of content.matchAll(/https?:\/\/(?:www\.)?([^\/\s?#]+)/gi)) { const k = m[1].toLowerCase(); const d = dom[k] || (dom[k] = { k, n: 0, first: ts }); d.n++; d.last = ts; }
      const words = new Set(content.toLowerCase().match(/[a-z][a-z0-9.]{1,15}/g) || []);
      for (const w of words) if (termSet.has(w)) { const t = terms[w] || (terms[w] = { k: w, n: 0, first: ts }); t.n++; t.last = ts; }
    }
    const top = (o, k = 12) => Object.values(o).sort((a, b) => b.n - a.n).slice(0, k);
    const first = this.sql.exec('SELECT * FROM messages ORDER BY ts ASC LIMIT 1').toArray()[0];
    const out = { at: Date.now(), total, scanned: rows.length, months, channels, people, hours, tickers: top(tick), links: top(dom), terms: top(terms, 16),
      first: first ? this.shape(first, names) : null };
    this.set('insights', out);
    return out;
  }
  exportPage(q) {
    const after = Math.max(0, +q.get('after') || 0);
    const rows = this.sql.exec('SELECT * FROM messages WHERE rid > ? ORDER BY rid LIMIT 2000', after).toArray();
    const names = Object.fromEntries(this.sql.exec('SELECT id, name FROM ch').toArray().map(c => [c.id, c.name]));
    return { next: rows.length === 2000 ? rows[rows.length - 1].rid : null, messages: rows.map(r => this.shape(r, names)) };
  }

  /* ----- talking to Discord ----- */
  async api(path, ops) {
    ops.n++;
    const r = await fetch((this.env.DISCORD_API || API) + path, { headers: { Authorization: 'Bot ' + this.env.DISCORD_TOKEN, 'User-Agent': UA } });
    const remaining = r.headers.get('x-ratelimit-remaining'), reset = parseFloat(r.headers.get('x-ratelimit-reset-after') || '0');
    if (remaining === '0' && reset > 0) ops.pause = Math.max(ops.pause || 0, Date.now() + reset * 1000);
    if (r.status === 429) {
      const d = await r.json().catch(() => ({}));
      ops.pause = Date.now() + Math.ceil((d.retry_after || reset || 5) * 1000) + 250;
      const e = new Error('rate'); e.rate = true; throw e;
    }
    if (r.status === 401) { const e = new Error('Discord rejected the bot token. Reset it in the developer portal and save the new one in Cloudflare.'); e.fatal = true; throw e; }
    if (r.status === 403 || r.status === 404) { const e = new Error(r.status === 403 ? 'No access' : 'Not found'); e.access = true; throw e; }
    if (!r.ok) throw new Error('Discord said ' + r.status);
    return r.json();
  }

  upsertChannel(c, extra = {}) {
    // Channels John removed for good never come back, and neither do their threads.
    const gone = this.get('forgotten', []);
    if (gone.includes(c.id) || (c.parent_id && gone.includes(c.parent_id))) return;
    const thread = THREAD_TYPES.has(c.type) ? 1 : 0;
    const archived = thread ? (c.thread_metadata && c.thread_metadata.archived ? 1 : 0) : 0;
    const was = (this.chans() || []).find(x => x.id === c.id);
    if (was && was.name === (c.name || c.id) && was.type === c.type && (was.parent_id || null) === (c.parent_id || null) && was.position === (c.position || 0) && was.archived === (extra.archived ?? archived) && !was.removed) return;
    this.touch();
    this.sql.exec(`INSERT INTO ch (id, name, type, parent_id, position, is_thread, archived, removed) VALUES (?, ?, ?, ?, ?, ?, ?, 0)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name, type = excluded.type, parent_id = excluded.parent_id, position = excluded.position,
        archived = excluded.archived, removed = 0`, c.id, c.name || c.id, c.type, c.parent_id || null, c.position || 0, thread, extra.archived ?? archived);
  }

  async syncChannels(ops) {
    const gid = this.get('guild', {}).id;
    const list = await this.api(`/guilds/${gid}/channels`, ops);
    const seen = new Set();
    for (const c of list) { this.upsertChannel(c); seen.add(c.id); }
    for (const o of this.chans()) if (!o.is_thread && !o.removed && !seen.has(o.id)) { this.sql.exec('UPDATE ch SET removed = 1 WHERE id = ?', o.id); this.touch(); }
    // retry channels that had no access, in case permissions were fixed
    for (const o of this.chans()) if (!o.is_thread && o.error === 'No access') { this.sql.exec('UPDATE ch SET error = NULL WHERE id = ?', o.id); this.touch(); }
    const act = await this.api(`/guilds/${gid}/threads/active`, ops);
    for (const t of act.threads || []) this.upsertChannel(t, { archived: 0 });
    this.set('last_sync', Date.now());
    if (!this.get('synced_once')) { this.set('synced_once', true); this.log('info', `Found ${list.length} channels`); }
  }

  // archived public threads under a picked channel, newest first, in pages
  async scanThreads(parent, ops) {
    const tb = parent.threads_before || '';
    const priv = tb === 'private' || tb.startsWith('p:');
    const before = tb === 'private' ? '' : priv ? tb.slice(2) : tb;
    let path = `/channels/${parent.id}/threads/archived/${priv ? 'private' : 'public'}?limit=100`;
    if (before) path += '&before=' + encodeURIComponent(before);
    try {
      const d = await this.api(path, ops);
      const ts = d.threads || [];
      for (const t of ts) this.upsertChannel(t, { archived: 1 });
      const last = ts.length ? ts[ts.length - 1].thread_metadata.archive_timestamp : null;
      if (!d.has_more || !last) {
        if (!priv && parent.type !== 15 && parent.type !== 16) this.sql.exec("UPDATE ch SET threads_before = 'private' WHERE id = ?", parent.id);
        else this.sql.exec('UPDATE ch SET threads_done = 1 WHERE id = ?', parent.id);
      } else this.sql.exec('UPDATE ch SET threads_before = ? WHERE id = ?', (priv ? 'p:' : '') + last, parent.id);
    } catch (e) {
      if (!e.access) throw e;
      // Private threads need the bot's "Manage Threads" permission; without it, those are skipped and the rest is still read.
      if (priv) { this.sql.exec('UPDATE ch SET threads_done = 1 WHERE id = ?', parent.id); this.set('private_threads_blocked', true); }
      else this.sql.exec('UPDATE ch SET threads_done = 1 WHERE id = ?', parent.id);
    }
  }

  // Everything a message carries: its own files, files inside a forwarded message, GIFs and link-preview images, and stickers.
  // Each one is treated like an attachment so the original gets saved.
  mediaOf(m) {
    const out = [], seen = new Set();
    const add = (id, name, type, size, url, proxy, w, h) => { if (!url || seen.has(url)) return; seen.add(url); out.push({ id, filename: name, content_type: type, size: size || 0, url, proxy_url: proxy || null, width: w || null, height: h || null }); };
    const snap = (m.message_snapshots || []).map(x => x.message || {});
    for (const src of [m, ...snap]) for (const a of src.attachments || []) add(a.id, a.filename, a.content_type || '', a.size, a.url || a.proxy_url, a.proxy_url, a.width, a.height);
    let k = 0;
    for (const src of [m, ...snap]) for (const e of src.embeds || []) {
      const v = e.video, im = e.image || (!v ? e.thumbnail : null);
      if (v && (e.type === 'gifv' || /\.(mp4|webm|mov)(\?|$)/i.test(v.url || ''))) add(`e${m.id}_${k++}`, (e.provider && e.provider.name ? e.provider.name.toLowerCase() + '-' : '') + 'clip.mp4', 'video/mp4', 0, v.proxy_url || v.url, e.thumbnail && e.thumbnail.proxy_url, v.width, v.height);
      else if (im) { const u = im.proxy_url || im.url; const ext = (/\.(png|gif|webp|jpe?g)(\?|$)/i.exec(im.url || '') || [, 'jpg'])[1].toLowerCase(); add(`e${m.id}_${k++}`, `link-image.${ext}`, 'image/' + (ext === 'jpg' ? 'jpeg' : ext), 0, u, im.proxy_url, im.width, im.height); }
    }
    for (const st of m.sticker_items || []) {
      if (st.format_type === 3) continue; // Lottie stickers are animations data, not images
      const ext = st.format_type === 4 ? 'gif' : 'png';
      add(`s${m.id}_${st.id}`, `sticker-${st.name}.${ext}`, 'image/' + ext, 0, `https://media.discordapp.net/stickers/${st.id}.${ext}?size=320`, null, 320, 320);
    }
    return out;
  }
  saveAtt(channelId, m) {
    for (const a of this.mediaOf(m)) {
      const url = a.url || a.proxy_url || null;
      const had = this.sql.exec('SELECT saved, url, note FROM att WHERE id = ?', a.id).toArray()[0];
      if (!had) {
        this.sql.exec(`INSERT INTO att (id, msg_id, channel_id, ts, name, type, size, url, w, h, proxy) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          a.id, m.id, channelId, m.timestamp, a.filename, a.content_type || '', a.size || 0, url, a.width || null, a.height || null, a.proxy_url || null);
        this.bump('mtot', { total: 1, pending: 1 });
      } else if (!had.saved && (had.url !== url || had.note === 'Discord would not hand over the file')) {
        this.sql.exec('UPDATE att SET url = ?, proxy = ?, note = NULL WHERE id = ?', url, a.proxy_url || null, a.id);
        if (had.note) this.bump('mtot', { skipped: -1, pending: 1 });
      }
    }
  }

  // Saves new messages and refreshes ones already saved (edits, forwards, stickers, polls). Returns how many were new.
  save(channelId, msgs) {
    let written = 0;
    for (const m of msgs) {
      const snap = (m.message_snapshots || []).map(x => x.message || {})[0];
      const raw = m.content || (snap && snap.content) || '';
      const { text, sens } = scrub(raw);
      const author = (m.author && (m.author.global_name || m.author.username)) || 'unknown';
      const files = this.mediaOf(m);
      const att = files.map(a => ({ id: a.id, name: a.filename, size: a.size, type: a.content_type || '', w: a.width, h: a.height }));
      this.saveAtt(channelId, m);
      const emb = [...(m.embeds || []), ...((snap && snap.embeds) || [])].slice(0, 6).map(e => ({ title: scrub(e.title).text, url: e.url || '', text: scrub((e.description || '').slice(0, 600)).text, site: e.provider ? e.provider.name || '' : '' })).filter(e => e.title || e.url || e.text);
      const extra = {};
      if (snap) extra.forwarded = true;
      if ((m.sticker_items || []).length) extra.stickers = m.sticker_items.map(x => x.name);
      if (m.poll) extra.poll = { q: scrub(m.poll.question && m.poll.question.text).text, a: (m.poll.answers || []).map(x => scrub(x.poll_media && x.poll_media.text).text) };
      if (m.pinned) extra.pinned = true;
      if (m.type === 46 || m.type === 19 || m.type === 0) {} else extra.kind = m.type;
      const had = this.sql.exec('SELECT rid, content, edited, attachments, embeds, extra, author FROM messages WHERE id = ?', m.id).toArray()[0];
      const exJ = Object.keys(extra).length ? JSON.stringify(extra) : null, attJ = JSON.stringify(att), embJ = JSON.stringify(emb);
      if (had && had.content === text && had.edited === (m.edited_timestamp || null) && had.attachments === attJ && had.embeds === embJ && had.extra === exJ && had.author === author) continue;
      this.sql.exec(`INSERT INTO messages (id, channel_id, author_id, author, bot, ts, edited, type, content, reply_to, attachments, embeds, sens, extra)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET edited = excluded.edited, content = excluded.content, attachments = excluded.attachments, embeds = excluded.embeds, sens = excluded.sens, extra = excluded.extra, author = excluded.author`,
        m.id, channelId, m.author ? m.author.id : '', author, m.author && m.author.bot ? 1 : 0,
        m.timestamp, m.edited_timestamp || null, m.type, text, m.message_reference ? m.message_reference.message_id || null : null,
        attJ, embJ, sens, exJ);
      if (!had) {
        written++;
        const t = this.tot(); t.n++; if (sens) t.flagged = (t.flagged || 0) + 1;
        if (!t.first || m.timestamp < t.first) t.first = m.timestamp; if (!t.last || m.timestamp > t.last) t.last = m.timestamp;
        this.set('tot', { ...t });
        if (this.fts && text) {
          const rid = this.sql.exec('SELECT rid FROM messages WHERE id = ?', m.id).one().rid;
          this.sql.exec('INSERT INTO msg_fts (rowid, content, author) VALUES (?, ?, ?)', rid, text, author);
        }
      } else if (this.fts && had.content !== text) {
        this.sql.exec('DELETE FROM msg_fts WHERE rowid = ?', had.rid);
        if (text) this.sql.exec('INSERT INTO msg_fts (rowid, content, author) VALUES (?, ?, ?)', had.rid, text, author);
      }
    }
    return written;
  }
  record(c, msgs, written, extra = {}) {
    let oldest = c.oldest_id, newest = c.newest_id, ots = c.oldest_ts, nts = c.newest_ts;
    for (const m of msgs) {
      if (oldest !== minId(oldest, m.id)) { oldest = m.id; ots = m.timestamp; }
      if (newest !== maxId(newest, m.id)) { newest = m.id; nts = m.timestamp; }
    }
    this.sql.exec(`UPDATE ch SET oldest_id = ?, newest_id = ?, oldest_ts = ?, newest_ts = ?, count = count + ?, pages = pages + 1, last_checked = ?, error = NULL${extra.done ? ', done = 1' : ''} WHERE id = ?`,
      oldest, newest, ots, nts, written, extra.recheck ? 0 : Date.now(), c.id);
  }

  async backfill(c, ops) {
    const path = `/channels/${c.id}/messages?limit=100` + (c.oldest_id ? '&before=' + c.oldest_id : '');
    const msgs = await this.api(path, ops);
    const written = this.save(c.id, msgs);
    const done = msgs.length < 100;
    this.record(c, msgs, written, { done });
    if (done) this.log('done', `History complete: #${c.name} (${(c.count + written).toLocaleString('en-US')} messages)`);
    return written;
  }
  async live(c, ops) {
    const path = `/channels/${c.id}/messages?limit=100` + (c.newest_id ? '&after=' + c.newest_id : '');
    const msgs = await this.api(path, ops);
    const written = this.save(c.id, msgs);
    this.record(c, msgs, written, { recheck: msgs.length === 100 });
    return written;
  }


  /* ----- the story: each channel becomes a chapter, laid out by what it holds ----- */
  story() {
    const rev = this.tot().n + ':' + this.mtot().saved + ':' + (this.chVer || 0);
    if (this.storyMem && this.storyMem.rev === rev) return this.storyMem.out;
    const out = this.buildStory(); this.storyMem = { rev, out }; return out;
  }
  buildStory() {
    const gid = (this.get('guild', {}) || {}).id;
    const cfg = (STORY && STORY[gid]) || {};
    const over = cfg.chapters || {};
    const chans = this.sql.exec(`SELECT c.*, p.selected AS psel FROM ch c LEFT JOIN ch p ON p.id = c.parent_id WHERE c.removed = 0`).toArray();
    const tops = chans.filter(c => !c.is_thread && c.selected && c.type !== 4);
    const cats = Object.fromEntries(chans.filter(c => c.type === 4).map(c => [c.id, c.name]));
    const chapters = [];
    for (const c of tops) {
      const ids = [c.id, ...chans.filter(t => t.is_thread && t.parent_id === c.id).map(t => t.id)];
      const ph = ids.map(() => '?').join(',');
      // counts come from the channel table; the deeper look used to pick a layout is cached until the channel grows a lot
      const members = chans.filter(t => ids.includes(t.id));
      const st = { n: members.reduce((t, x) => t + (x.count || 0), 0), first: members.map(x => x.oldest_ts).filter(Boolean).sort()[0] || null, last: members.map(x => x.newest_ts).filter(Boolean).sort().pop() || null };
      if (!st.n) continue;
      const o = over[c.id] || over[c.name] || {};
      if (o.hide) continue;
      let cls = this.get('cls:' + c.id);
      if (!cls || st.n > cls.n * 1.5 + 20) {
        const x = this.sql.exec(`SELECT SUM(CASE WHEN content LIKE '%http%' THEN 1 ELSE 0 END) AS links, AVG(LENGTH(content)) AS len FROM messages WHERE channel_id IN (${ph})`, ...ids).one();
        const med = this.sql.exec(`SELECT COUNT(DISTINCT msg_id) AS n FROM att WHERE channel_id IN (${ph}) AND (type LIKE 'image/%' OR type LIKE 'video/%')`, ...ids).one().n;
        cls = { n: st.n, med, layout: classify(c.name, { n: st.n, media: med, links: x.links || 0, len: x.len || 0 }) }; this.set('cls:' + c.id, cls);
      }
      const med = cls.med;
      const layout = o.layout || cls.layout;
      const rows = this.sql.exec(`SELECT * FROM messages WHERE channel_id IN (${ph}) ORDER BY ts DESC LIMIT 400`, ...ids).toArray().reverse();
      const items = this.items(rows, c.id, chans);
      const words = c.name.replace(/[-_]+/g, ' ').trim();
      const split = words.lastIndexOf(' ');
      chapters.push({ id: c.id, name: c.name, category: cats[c.parent_id] || '', layout, order: o.order ?? 1000 + (c.position || 0),
        title: o.title || (split > 0 ? cap(words.slice(0, split)) : cap(words)), italic: o.italic ?? (split > 0 ? words.slice(split + 1) : ''), sub: o.sub || '',
        n: st.n, first: st.first, last: st.last, mediaCount: med, items, more: Math.max(0, st.n - rows.length) });
    }
    chapters.sort((a, b) => a.order - b.order);
    const tot = this.tot();
    return { guild: this.get('guild', {}), intro: cfg.intro || null, outro: cfg.outro || null, total: tot.n, first: tot.first, last: tot.last, chapters };
  }
  // A ZIP of original files, streamed straight to the browser's download manager (nothing is re-compressed).
  // ?ids=a,b,c  or  ?month=2021-05  or  ?year=2021  or  ?all=1
  async zip(q) {
    let where = "a.saved = 1 AND (a.type LIKE 'image/%' OR a.type LIKE 'video/%')", args = [], label = 'photos';
    if (q.get('ids')) { const ids = q.get('ids').split(',').slice(0, 2000); where += ` AND a.id IN (${ids.map(() => '?').join(',')})`; args = ids; label = ids.length + '-photos'; }
    else if (q.get('month')) { where += ' AND substr(datetime(a.ts, \'-7 hours\'), 1, 7) = ?'; args = [q.get('month')]; label = q.get('month'); }
    else if (q.get('year')) { where += ' AND substr(datetime(a.ts, \'-7 hours\'), 1, 4) = ?'; args = [q.get('year')]; label = q.get('year'); }
    else if (q.get('all') !== '1') return new Response('Pick photos to download', { status: 400 });
    const files = this.sql.exec(`SELECT a.id, a.name, a.ts, a.size, a.crc, a.shard FROM att a WHERE ${where} ORDER BY a.ts ASC`, ...args).toArray();
    if (!files.length) return new Response('Nothing to download', { status: 404 });
    const used = new Set();
    for (const f of files) {
      const day = new Date(new Date(f.ts).getTime() - 7 * 3600e3).toISOString().slice(0, 10);
      let name = `${day} ${f.name || f.id}`.replace(/[\\/:*?"<>|]+/g, '_'), k = 1;
      const dot = name.lastIndexOf('.');
      while (used.has(name.toLowerCase())) name = (dot > 0 ? name.slice(0, dot) : name).replace(/ \(\d+\)$/, '') + ` (${++k})` + (dot > 0 ? name.slice(dot) : '');
      used.add(name.toLowerCase()); f.zipName = new TextEncoder().encode(name);

    }
    // older files may lack a checksum; work it out once (reading the file) and remember it
    for (const f of files) if (f.crc == null) {
      let c = 0;
      if (f.shard != null) { const r = await this.shardStub(f.shard).fetch(`https://d/s-get?id=${encodeURIComponent(f.id)}&size=${f.size}`); const rd = r.body.getReader(); for (;;) { const { done, value } = await rd.read(); if (done) break; c = crc32(c, value); } }
      else for (const r of this.sql.exec('SELECT data FROM blob WHERE key = ? ORDER BY part', f.id)) c = crc32(c, new Uint8Array(r.data));
      f.crc = c; this.sql.exec('UPDATE att SET crc = ? WHERE id = ?', c, f.id);
    }
    const guild = (this.get('guild', {}).name || 'discord').replace(/[^\w-]+/g, '-');
    const total = files.reduce((t, f) => t + 30 + f.zipName.length + f.size + 46 + f.zipName.length, 22);
    const { readable, writable } = new TransformStream();
    const w = writable.getWriter(), sql = this.sql;
    const out = async () => {
      const cd = []; let off = 0;
      const put = async b => { await w.ready; await w.write(b); off += b.length; };
      for (const f of files) {
        const { time, date } = dosTime(f.ts), h = new DataView(new ArrayBuffer(30));
        h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
        h.setUint16(10, time, true); h.setUint16(12, date, true); h.setUint32(14, f.crc >>> 0, true); h.setUint32(18, f.size, true); h.setUint32(22, f.size, true);
        h.setUint16(26, f.zipName.length, true); h.setUint16(28, 0, true);
        const at = off;
        await put(new Uint8Array(h.buffer)); await put(f.zipName);
        if (f.shard != null) { const r = await this.shardStub(f.shard).fetch(`https://d/s-get?id=${encodeURIComponent(f.id)}&size=${f.size}`); const rd = r.body.getReader(); for (;;) { const { done, value } = await rd.read(); if (done) break; await put(value); } }
        else for (const r of sql.exec('SELECT data FROM blob WHERE key = ? ORDER BY part', f.id)) await put(new Uint8Array(r.data));
        cd.push({ f, at, time, date });
      }
      const cdStart = off;
      for (const { f, at, time, date } of cd) {
        const c = new DataView(new ArrayBuffer(46));
        c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
        c.setUint16(12, time, true); c.setUint16(14, date, true); c.setUint32(16, f.crc >>> 0, true); c.setUint32(20, f.size, true); c.setUint32(24, f.size, true);
        c.setUint16(28, f.zipName.length, true); c.setUint32(42, at, true);
        await put(new Uint8Array(c.buffer)); await put(f.zipName);
      }
      const e = new DataView(new ArrayBuffer(22));
      e.setUint32(0, 0x06054b50, true); e.setUint16(8, cd.length, true); e.setUint16(10, cd.length, true); e.setUint32(12, off - cdStart, true); e.setUint32(16, cdStart, true);
      await put(new Uint8Array(e.buffer));
      await w.close();
    };
    this.ctx.waitUntil(out().catch(err => w.abort(err)));
    return new Response(readable, { headers: { 'Content-Type': 'application/zip', 'Content-Length': String(total), 'Content-Disposition': `attachment; filename="${guild}-${label}.zip"`, 'Cache-Control': 'no-store' } });
  }

  // Every saved photo and video, newest first, for the library.
  photos(q) {
    const before = q.get('before') || '9999';
    const rows = this.sql.exec(`SELECT a.id, a.msg_id, a.channel_id, a.ts, a.name, a.type, a.size, a.w, a.h, a.thumb, m.content, c.name AS ch
      FROM att a LEFT JOIN messages m ON m.id = a.msg_id LEFT JOIN ch c ON c.id = a.channel_id
      WHERE a.saved = 1 AND (a.type LIKE 'image/%' OR a.type LIKE 'video/%') AND a.ts < ? ORDER BY a.ts DESC, a.id DESC LIMIT 301`, before).toArray();
    const tot = this.sql.exec(`SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN type LIKE 'video/%' THEN 1 ELSE 0 END), 0) AS v FROM att WHERE saved = 1 AND (type LIKE 'image/%' OR type LIKE 'video/%')`).one();
    return { total: tot.n, videos: tot.v, more: rows.length > 300, items: rows.slice(0, 300).map(r => ({ id: r.id, at: r.ts, name: r.name, type: r.type, size: r.size, w: r.w, h: r.h, thumb: !!r.thumb, text: r.content || '', channel: r.ch || '' })) };
  }
  items(rows, chId, chans) {
    const atts = this.attFor(rows.map(r => r.id));
    const threadNames = Object.fromEntries(chans.filter(t => t.is_thread).map(t => [t.id, t.name]));
    return rows.map(r => ({ id: r.id, at: r.ts, author: r.author, authorId: r.author_id, content: r.content, flagged: r.sens,
      thread: r.channel_id !== chId ? threadNames[r.channel_id] || null : null, extra: r.extra ? JSON.parse(r.extra) : null,
      embeds: JSON.parse(r.embeds || '[]'), media: atts[r.id] || [] }));
  }
  // Older messages of one chapter, 400 at a time, so every message can be reached.
  chapter(q) {
    const id = String(q.get('id') || ''), before = q.get('before') || '9999';
    const chans = this.sql.exec('SELECT * FROM ch WHERE removed = 0').toArray();
    const ids = [id, ...chans.filter(t => t.is_thread && t.parent_id === id).map(t => t.id)];
    const rows = this.sql.exec(`SELECT * FROM messages WHERE channel_id IN (${ids.map(() => '?').join(',')}) AND ts < ? ORDER BY ts DESC LIMIT 401`, ...ids, before).toArray();
    return { more: rows.length > 400, items: this.items(rows.slice(0, 400).reverse(), id, chans) };
  }
  attFor(ids) {
    const out = {};
    for (let i = 0; i < ids.length; i += 90) {
      const part = ids.slice(i, i + 90);
      for (const a of this.sql.exec(`SELECT id, msg_id, name, type, size, w, h, saved, note, thumb FROM att WHERE msg_id IN (${part.map(() => '?').join(',')})`, ...part).toArray())
        (out[a.msg_id] || (out[a.msg_id] = [])).push({ id: a.id, name: a.name, type: a.type, size: a.size, w: a.w, h: a.h, saved: !!a.saved, note: a.note, thumb: !!a.thumb });
    }
    return out;
  }

  /* ----- photos and videos ----- */
  // Re-check pass: pages through a whole channel again, saving anything missing and refreshing what is there.
  async mediaScan(c, ops) {
    const msgs = await this.api(`/channels/${c.id}/messages?limit=100` + (c.media_before ? '&before=' + c.media_before : ''), ops);
    const added = this.save(c.id, msgs);
    if (added) { this.sql.exec('UPDATE ch SET count = count + ? WHERE id = ?', added, c.id); this.log('info', `Re-check found ${added} missing message${added === 1 ? '' : 's'} in #${c.name}`); }
    let oldest = c.media_before; for (const m of msgs) oldest = minId(oldest, m.id);
    if (msgs.length < 100) { this.sql.exec('UPDATE ch SET media_done = 1 WHERE id = ?', c.id); c.media_done = 1; }
    else { this.sql.exec('UPDATE ch SET media_before = ? WHERE id = ?', oldest, c.id); c.media_before = oldest; }
  }

  // Files live in separate storage objects ("shards"), each kept under 1 GB, because that is the per-object limit on the free plan.
  shardStub(k) { const gid = (this.get('guild', {}) || {}).id; return this.env.DISCORD.get(this.env.DISCORD.idFromName(`${gid}~m${k}`)); }
  caps() { const sc = this.env.DISCORD_SHARD_MB ? +this.env.DISCORD_SHARD_MB * 1048576 : SHARD_CAP; return { shard: sc, total: 2 * sc }; }
  pickShard(size) {
    const cap = this.caps();
    const sh = this.get('shards', [{ k: 0, bytes: 0 }]);
    let s = sh.find(x => x.bytes + size <= cap.shard);
    if (!s) { if (sh.length >= Math.ceil(cap.total / cap.shard)) return null; s = { k: sh.length, bytes: 0 }; sh.push(s); this.set('shards', sh); }
    return s;
  }
  addShardBytes(k, b) { const sh = this.get('shards', [{ k: 0, bytes: 0 }]); const s = sh.find(x => x.k === k); if (s) s.bytes += b; this.set('shards', sh); }

  async downloadOne(a, ops) {
    const m = this.mtot();
    if (a.size > MEDIA_MAX_FILE) { this.skip(a.id, `Too large to save (${Math.round(a.size / 1048576)} MB)`); return 0; }
    if (m.bytes + (a.size || 0) > this.caps().total) { this.skip(a.id, 'Storage limit reached'); return 0; }
    if (a.tries >= 4) { this.skip(a.id, 'Could not save after several tries'); return 0; }
    const sh = this.pickShard(a.size || 5e6);
    if (!sh) { this.skip(a.id, 'Storage limit reached'); return 0; }
    this.sql.exec('UPDATE att SET tries = tries + 1 WHERE id = ?', a.id);
    ops.n++;
    let r;
    try {
      const res = await this.shardStub(sh.k).fetch('https://d/s-store', { method: 'POST', body: JSON.stringify({ id: a.id, url: a.url, proxy: a.proxy, type: a.type, w: a.w, h: a.h, max: MEDIA_MAX_FILE }) });
      r = await res.json();
    } catch { return 0; }
    if (r.gone) { this.sql.exec('UPDATE att SET url = NULL WHERE id = ?', a.id); return 0; }
    if (r.tooBig) { this.skip(a.id, `Too large to save (${Math.round(r.tooBig / 1048576)} MB+)`); return 0; }
    if (!r.ok) return 0;
    this.sql.exec("UPDATE att SET saved = 1, size = ?, crc = ?, shard = ?, thumb = ?, ttype = ?, type = COALESCE(NULLIF(type, ''), ?) WHERE id = ?", r.size, r.crc, sh.k, r.thumb ? 1 : 0, r.ttype || null, r.type || 'application/octet-stream', a.id);
    this.addShardBytes(sh.k, r.size);
    this.bump('mtot', { saved: 1, pending: -1, bytes: r.size });
    return r.size;
  }
  skip(id, note) { this.sql.exec('UPDATE att SET note = ? WHERE id = ?', note, id); this.bump('mtot', { pending: -1, skipped: 1 }); }
  // Files saved before shards existed are moved out of the main archive, a little each run.
  async migrateOne(a, ops) {
    const sh = this.pickShard(a.size); if (!sh) return false;
    const stub = this.shardStub(sh.k);
    const rows = this.sql.exec('SELECT part FROM blob WHERE key = ? ORDER BY part', a.id).toArray();
    for (const { part } of rows) {
      const d = this.sql.exec('SELECT data FROM blob WHERE key = ? AND part = ?', a.id, part).one().data;
      ops.n++;
      const res = await stub.fetch(`https://d/s-put?id=${encodeURIComponent(a.id)}&part=${part}`, { method: 'POST', body: d });
      if (!res.ok) return false;
    }
    const t = this.sql.exec('SELECT data FROM blob WHERE key = ? AND part = 0', a.id + ':t').toArray()[0];
    if (t) { ops.n++; await stub.fetch(`https://d/s-put?id=${encodeURIComponent(a.id + ':t')}&part=0`, { method: 'POST', body: t.data }); }
    this.sql.exec('DELETE FROM blob WHERE key = ? OR key = ?', a.id, a.id + ':t');
    this.sql.exec('UPDATE att SET shard = ?, ttype = COALESCE(ttype, ?) WHERE id = ?', sh.k, this.get('thumbtype:' + a.id, null), a.id);
    this.addShardBytes(sh.k, a.size);
    return true;
  }
  // Expired link: ask Discord for the message again, which comes back with fresh links.
  async refreshAtt(a, ops) {
    try { const m = await this.api(`/channels/${a.channel_id}/messages/${a.msg_id}`, ops); this.saveAtt(a.channel_id, m); }
    catch (e) { if (!e.access) throw e; const n = this.sql.exec("SELECT COUNT(*) AS n FROM att WHERE msg_id = ? AND saved = 0 AND note IS NULL", a.msg_id).one().n; this.sql.exec("UPDATE att SET note = 'Message was deleted' WHERE msg_id = ? AND saved = 0 AND note IS NULL", a.msg_id); this.bump('mtot', { pending: -n, skipped: n }); }
  }
  async mediaWork(ops, chans) {
    for (const c of chans) {
      if (ops.n >= BATCH || ops.pause) break;
      if (c.removed || !c.done || c.media_done || c.error) continue;
      try { while (!c.media_done && ops.n < BATCH && !ops.pause) await this.mediaScan(c, ops); }
      catch (e) { if (!e.access) throw e; this.sql.exec('UPDATE ch SET media_done = 1 WHERE id = ?', c.id); c.media_done = 1; }
    }
    // one look at the queue per run (uses the saved/note index)
    const queue = this.sql.exec('SELECT * FROM att WHERE saved = 0 AND note IS NULL LIMIT 60').toArray();
    queue.sort((x, y) => (/^image\//.test(y.type) - /^image\//.test(x.type)) || String(y.ts).localeCompare(String(x.ts)));
    let count = 0, bytes = 0;
    for (const a of queue) {
      if (ops.pause || count >= MEDIA_PER_RUN || bytes > MEDIA_BYTES_PER_RUN) break;
      if (a.url) { const b = await this.downloadOne(a, ops); if (b > 0) { count++; bytes += b; } }
      else if (ops.n < BATCH + 6) { if (a.tries >= 3) this.skip(a.id, 'Discord would not hand over the file'); else await this.refreshAtt(a, ops); }
    }
    if (!this.get('migrated')) {
      const old = this.sql.exec('SELECT id, size FROM att WHERE saved = 1 AND shard IS NULL LIMIT 4').toArray();
      if (!old.length) this.set('migrated', true);
      for (const a of old) { if (ops.n > BATCH + 30) break; if (!(await this.migrateOne(a, ops))) break; }
    }
    const previewsLeft = count < MEDIA_PER_RUN && !ops.pause && !this.get('previews_done') ? await this.previewWork(ops) : false;
    return queue.length > count || chans.some(c => !c.removed && c.done && !c.media_done && !c.error) || !this.get('migrated') || previewsLeft;
  }

  // Saved photos and videos that have no small preview get one, a few each run, so the library grid
  // shows previews instead of loading every original. Each file gets two tries; the original is never touched.
  async previewWork(ops) {
    const rows = this.sql.exec(`SELECT id, msg_id, channel_id, type, w, h, shard FROM att WHERE saved = 1 AND thumb = 0 AND shard IS NOT NULL
      AND COALESCE(ptries, 0) < 2 AND (type LIKE 'image/%' OR type LIKE 'video/%') ORDER BY ts DESC LIMIT 4`).toArray();
    for (const a of rows) {
      if (ops.pause || ops.n >= BATCH) return true;
      this.sql.exec('UPDATE att SET ptries = COALESCE(ptries, 0) + 1 WHERE id = ?', a.id);
      let m;
      try { m = await this.api(`/channels/${a.channel_id}/messages/${a.msg_id}`, ops); }
      catch (e) { if (!e.access) throw e; this.sql.exec('UPDATE att SET ptries = 9 WHERE id = ?', a.id); continue; }
      const src = this.mediaOf(m).find(x => x.id === a.id);
      if (!src || !src.proxy_url) continue;
      try {
        const w = 640, h = a.w && a.h ? Math.round(w * a.h / a.w) : 640;
        const t = await fetch(src.proxy_url + (src.proxy_url.includes('?') ? '&' : '?') + `width=${w}&height=${h}` + (/^video\//.test(a.type) ? '&format=webp' : ''));
        const ct = t.headers.get('Content-Type') || '';
        if (!t.ok || !/^image\//.test(ct)) continue;
        const d = new Uint8Array(await t.arrayBuffer());
        if (!d.length || d.length > CHUNK) continue;
        ops.n++;
        const res = await this.shardStub(a.shard).fetch(`https://d/s-put?id=${encodeURIComponent(a.id + ':t')}&part=0`, { method: 'POST', body: d });
        if (res.ok) this.sql.exec('UPDATE att SET thumb = 1, ttype = ? WHERE id = ?', ct, a.id);
      } catch {}
    }
    // Checked again with the twice-a-day recount, so files saved later without a preview are picked up too.
    if (!rows.length) { this.set('previews_done', true); return false; }
    return true;
  }

  /* ----- a storage shard (same class, different name) ----- */
  async shardStore(b) {
    let r;
    try { r = await fetch(b.url); } catch { return { ok: false }; }
    if (!r.ok || !r.body) return { gone: true };
    this.sql.exec('DELETE FROM blob WHERE key = ?', b.id);
    const reader = r.body.getReader();
    let buf = new Uint8Array(CHUNK), fill = 0, parts = 0, total = 0, crc = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      crc = crc32(crc, value);
      let off = 0;
      while (off < value.length) {
        const take = Math.min(CHUNK - fill, value.length - off);
        buf.set(value.subarray(off, off + take), fill); fill += take; off += take; total += take;
        if (fill === CHUNK) { this.sql.exec('INSERT INTO blob (key, part, data) VALUES (?, ?, ?)', b.id, parts++, buf); buf = new Uint8Array(CHUNK); fill = 0; }
      }
      if (total > b.max) { reader.cancel(); this.sql.exec('DELETE FROM blob WHERE key = ?', b.id); return { tooBig: total }; }
    }
    if (fill) this.sql.exec('INSERT INTO blob (key, part, data) VALUES (?, ?, ?)', b.id, parts++, buf.slice(0, fill));
    // small preview from Discord's resizer, for fast grids; the original stays untouched
    let thumb = false, ttype = null;
    if (b.proxy && /^(image|video)\//.test(b.type || '')) {
      try {
        const w = 640, h = b.w && b.h ? Math.round(w * b.h / b.w) : 640;
        const t = await fetch(b.proxy + (b.proxy.includes('?') ? '&' : '?') + `width=${w}&height=${h}` + (/^video\//.test(b.type) ? '&format=webp' : ''));
        const ct = t.headers.get('Content-Type') || '';
        if (t.ok && /^image\//.test(ct)) { const d = new Uint8Array(await t.arrayBuffer()); if (d.length <= CHUNK) { this.sql.exec('INSERT OR REPLACE INTO blob (key, part, data) VALUES (?, 0, ?)', b.id + ':t', d); thumb = true; ttype = ct; } }
      } catch {}
    }
    return { ok: true, size: total, crc, thumb, ttype, type: r.headers.get('Content-Type') || '' };
  }
  shardBlob(id, range, size) {
    let start = 0, end = size - 1, partial = false;
    const m = /^bytes=(\d*)-(\d*)$/.exec(range || '');
    if (m) { partial = true; if (m[1] === '') { start = Math.max(0, size - +m[2]); } else { start = +m[1]; if (m[2] !== '') end = Math.min(size - 1, +m[2]); } }
    if (start > end || start >= size) return { status: 416, start, end };
    return { start, end, partial, stream: this.blobStream(id, start, end) };
  }
  blobStream(id, start, end) {
    const sql = this.sql, p0 = Math.floor(start / CHUNK), p1 = Math.floor(end / CHUNK);
    let part = p0;
    return new ReadableStream({
      pull(ctrl) {
        if (part > p1) { ctrl.close(); return; }
        const r = sql.exec('SELECT data FROM blob WHERE key = ? AND part = ?', id, part).toArray()[0];
        if (!r) { ctrl.close(); return; }
        const b = new Uint8Array(r.data), base = part * CHUNK;
        ctrl.enqueue(b.subarray(Math.max(0, start - base), Math.min(b.length, end - base + 1)));
        part++;
      }
    });
  }

  // Serves a saved file (or its preview) with range support so videos can seek.
  async media(id, range, q = new URLSearchParams()) {
    const a = this.sql.exec('SELECT type, size, name, thumb, shard, ttype FROM att WHERE id = ? AND saved = 1', String(id || '')).toArray()[0];
    if (!a) return new Response('Not saved', { status: 404 });
    if (a.shard != null) {
      const u = `https://d/s-get?id=${encodeURIComponent(q.get('thumb') === '1' && a.thumb ? id + ':t' : id)}&size=${q.get('thumb') === '1' && a.thumb ? 0 : a.size}`;
      const r = await this.shardStub(a.shard).fetch(u, { headers: range && q.get('thumb') !== '1' ? { Range: range } : {} });
      const h = new Headers(r.headers);
      h.set('Content-Type', q.get('thumb') === '1' && a.thumb ? (a.ttype || 'image/jpeg') : (a.type || 'application/octet-stream'));
      h.set('Cache-Control', 'private, max-age=31536000, immutable');
      if (q.get('dl') === '1') h.set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(a.name || 'file')}`);
      return new Response(r.body, { status: r.status, headers: h });
    }
    // files still in the main archive (before they are moved to a shard)
    if (q.get('thumb') === '1' && a.thumb) {
      const r = this.sql.exec('SELECT data FROM blob WHERE key = ? AND part = 0', id + ':t').toArray()[0];
      if (r) return new Response(new Uint8Array(r.data), { headers: { 'Content-Type': a.ttype || this.get('thumbtype:' + id, 'image/jpeg'), 'Cache-Control': 'private, max-age=31536000, immutable' } });
    }
    const b = this.shardBlob(id, range, a.size);
    if (b.status === 416) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${a.size}` } });
    const h = { 'Content-Type': a.type || 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Content-Length': String(b.end - b.start + 1), 'Cache-Control': 'private, max-age=31536000, immutable' };
    if (b.partial) h['Content-Range'] = `bytes ${b.start}-${b.end}/${a.size}`;
    if (q.get('dl') === '1') h['Content-Disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(a.name || 'file')}`;
    return new Response(b.stream, { status: b.partial ? 206 : 200, headers: h });
  }

  // The collector. Each run does a batch, saves its place, and sets the next timer.
  async alarm(info) {
    if (!this.get('running')) return;
    { const t = this.today(); t.q++; this.set('day', t); }
    const mode = this.budget();
    if (mode === 'paused') {
      const mid = new Date(); mid.setUTCHours(24, 5, 0, 0);
      if (!this.get('budget_logged')) { this.log('warn', 'Daily free budget reached. Resting until 5 PM Arizona time, then picking up where it stopped.'); this.set('budget_logged', true); }
      this.flush(); await this.ctx.storage.setAlarm(mid.getTime()); return;
    }
    this.set('budget_logged', false);
    const ops = { n: 0, pause: 0 }, now = Date.now(), run = this.get('run', {});
    let saved = 0, fresh = 0, note = '', next = IDLE;
    if (run.pause > now) { await this.ctx.storage.setAlarm(run.pause + 100); return; }
    // Each time saving gets better, every channel is read once more from the start so older messages get the improvement too.
    if (this.get('scan_version', 1) < SCAN_VERSION) {
      this.sql.exec('UPDATE ch SET media_done = 0, media_before = NULL WHERE media_done = 1 OR media_before IS NOT NULL');
      this.sql.exec("UPDATE ch SET threads_done = 0, threads_before = NULL WHERE is_thread = 0 AND selected = 1");
      this.set('scan_version', SCAN_VERSION);
      this.log('info', 'Re-checking every channel from the start for forwards, GIFs, link images, stickers, polls, and private threads');
    }
    // keep the running totals honest twice a day
    if (now - (this.get('recount', 0)) > 12 * 3600e3) { this.set('previews_done', false); this.set('tot', null); this.tot(); this.mtot(true); this.set('recount', now); }
    try {
      if (now - this.get('last_sync', 0) > SYNC_EVERY) await this.syncChannels(ops);
      const chans = this.chans().filter(c => !c.removed);
      const isActive = c => !c.error && (c.is_thread ? c.parent_selected === 1 : (c.selected === 1 && [0, 2, 5, 13].includes(c.type)));
      // 1. thread lists under picked channels
      for (const parent of chans.filter(c => !c.is_thread && c.selected === 1 && THREAD_PARENTS.has(c.type) && !c.threads_done && !c.error)) {
        while (ops.n < BATCH && !ops.pause) {
          await this.scanThreads(parent, ops);
          const now2 = this.sql.exec('SELECT threads_done, threads_before FROM ch WHERE id = ?', parent.id).one();
          Object.assign(parent, now2); if (parent.threads_done) break;
        }
        if (ops.n >= BATCH || ops.pause) break;
      }
      // 2. history, oldest-checked first
      const list = this.chans().filter(c => !c.removed && isActive(c));
      for (const c of list.filter(c => !c.done).sort((a, b) => a.last_checked - b.last_checked || a.is_thread - b.is_thread || a.position - b.position)) {
        while (!c.done && ops.n < BATCH && !ops.pause) {
          try { saved += await this.backfill(c, ops); Object.assign(c, this.sql.exec('SELECT done, oldest_id, newest_id, count, oldest_ts, newest_ts FROM ch WHERE id = ?', c.id).one()); }
          catch (e) { if (!e.access) throw e; this.sql.exec('UPDATE ch SET error = ?, last_checked = ? WHERE id = ?', e.message, Date.now(), c.id); c.error = e.message; this.log('warn', `#${c.name}: ${e.message}`); break; }
        }
        if (ops.n >= BATCH || ops.pause) break;
      }
      // 3. live: new messages in finished channels
      const liveMs = +this.env.DISCORD_LIVE_MS || LIVE_EVERY;
      for (const c of list.filter(c => c.done && c.last_checked < now - (c.archived ? LIVE_ARCHIVED : liveMs)).sort((a, b) => a.last_checked - b.last_checked)) {
        if (ops.n >= BATCH || ops.pause) break;
        try { const w = await this.live(c, ops); saved += w; fresh += w; }
        catch (e) { if (!e.access) throw e; this.sql.exec('UPDATE ch SET error = ?, last_checked = ? WHERE id = ?', e.message, Date.now(), c.id); }
      }
      // 4. photos and videos
      const mediaPending = mode === 'saver' ? false : await this.mediaWork(ops, this.chans().filter(c => !c.removed && isActive(c)));
      const after = this.chans().filter(c => !c.removed);
      const pending = mediaPending || after.some(c => isActive(c) && !c.done) || after.some(c => !c.is_thread && c.selected === 1 && THREAD_PARENTS.has(c.type) && !c.threads_done && !c.error);
      next = pending ? FAST : IDLE;
      if (mode === 'saver') next = Math.max(next, 10 * 60e3);
      run.error = null;
    } catch (e) {
      if (e.rate) note = 'Waiting on Discord rate limit';
      else if (e.fatal) { this.set('running', false); this.set('run', { ...run, error: e.message, last: { at: now, requests: ops.n, saved, note: 'Stopped' } }); this.log('error', e.message); this.flush(); return; }
      else { run.error = String(e.message || e); this.log('error', run.error); next = 60e3; }
    }
    if (ops.pause) { run.pause = ops.pause; next = Math.max(next === FAST ? 0 : next, ops.pause - Date.now() + 100); } else run.pause = 0;
    run.last = { at: now, requests: ops.n, saved, note };
    this.set('run', run);
    if (fresh > 0) this.log('new', `${fresh} new message${fresh === 1 ? '' : 's'} saved`);
    this.flush();
    if (this.get('running')) await this.ctx.storage.setAlarm(Date.now() + Math.max(1000, next));
  }

}
