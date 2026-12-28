// Lujurus Core: runs the Discord archive 24/7, reads live wallet holdings, and answers HQ's heavy requests.
// HQ on Cloudflare checks the password and GitHub sign-in, then forwards /api/d/* here with the shared CORE_KEY.
// Nothing private is shown without that key. Plain Node, no outside packages.
import { drawInBackground } from './drawing.mjs';
import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { Namespace } from './do-shim.mjs';
import { DiscordArchive, discordApi, discordScheduled } from './discord.mjs';
import { startHoldings, holdings } from './holdings.mjs';
import { startHub, external, cards, control, read } from './bots.mjs';
import { startResearch, findings } from './research.mjs';
import { startDesk, traderApi } from './bridge.mjs';
import { startCommands, interactions } from './commands.mjs';
import { inspectFor } from './lookup.mjs';
import { loadToken } from './token.mjs';

const PORT = +process.env.PORT || 8080;
const DATA = process.env.DATA_DIR || '/srv/lujurus/data';
const started = Date.now();

loadToken(DATA);
const env = { ...process.env, CORE_TRUSTED: true };
env.DISCORD = new Namespace(DiscordArchive, env, path.join(DATA, 'objects'));
// The fitting room was removed from HQ (Dec 12). Its stored wardrobe, photos, and looks are deleted for good.
try { fs.rmSync(path.join(DATA, 'wardrobe'), { recursive: true, force: true }); } catch (e) { console.error('wardrobe cleanup failed:', e); }
const objects = env.DISCORD.boot();
console.log('objects restored:', objects);
startHub(DATA);
startHoldings(DATA);

/* ---------- the Discord collector on the bot hub ---------- */
const dapi = async (p, body) => {
  const u = new URL('https://core.local/api/d' + p);
  const r = await discordApi(new Request(u, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-HQ': '1' }, body: JSON.stringify(body) }), env, u);
  return r.json();
};
let discordPausedIds = [];
external('discord', {
  name: 'Discord collector', does: 'Reads your Discord servers and saves every message, photo and video. Tells the research bot when your coins are mentioned.',
  control: async action => {
    const servers = (await dapi('/status')).servers || [];
    if (action === 'pause') {
      discordPausedIds = servers.filter(s => s.running).map(s => s.id);
      for (const id of discordPausedIds) await dapi(`/s/${id}/stop`, {});
    } else {
      const ids = discordPausedIds.length ? discordPausedIds : servers.filter(s => s.totals && s.totals.channelsPicked > 0).map(s => s.id);
      for (const id of ids) { const r = await dapi(`/s/${id}/start`, {}); if (r.error) return r; }
      discordPausedIds = [];
    }
    return { ok: true };
  }
}, async () => {
  const servers = (await dapi('/status')).servers || [];
  const on = servers.filter(s => s.running);
  const last = Math.max(0, ...servers.map(s => Math.max(+new Date(s.lastRun || 0) || 0, +s.lastSync || 0)));
  const errs = servers.filter(s => s.lastError);
  const requests = servers.reduce((n, s) => n + ((s.today && s.today.requests) || 0), 0);
  return {
    paused: !on.length, lastBeat: on.length ? Math.max(last, Date.now() - 60e3) : last || null,
    task: on.length ? on.map(s => `${(s.guild && s.guild.name) || s.name || s.id}: ${s.phase}`).join(' · ') : 'Paused',
    runs: requests, errors: errs.length,
    lastError: errs.length ? { at: last, message: errs.map(s => ((s.guild && s.guild.name) || s.id) + ': ' + s.lastError).join('; ').slice(0, 200) } : null,
    sources: { 'discord (today)': requests },
    details: servers.map(s => ({ name: (s.guild && s.guild.name) || s.name || s.id, running: !!s.running, messages: s.totals ? s.totals.messages : 0, photosSaved: s.media ? s.media.saved : 0, photosToGo: s.media ? s.media.pending : 0 })),
  };
});
async function searchDiscord(name, since) {
  const servers = ((await dapi('/status')).servers || []).filter(s => s.totals && s.totals.messages);
  const out = [];
  for (const s of servers) {
    const u = new URL(`https://core.local/api/d/s/${s.id}/search`);
    u.search = new URLSearchParams({ q: name, after: since, limit: '20', order: 'old' });
    const r = await (await discordApi(new Request(u), env, u)).json().catch(() => ({}));
    for (const m of r.results || []) if (!m.bot) out.push({ id: m.id, at: m.at, author: m.author, content: m.content, channel: m.channelName, server: (s.guild && s.guild.name) || s.id });
  }
  return out;
}
// John asked (Dec 17) for these channels to be gone for good from the archive: messages, files, and future syncs.
const forgetMark = path.join(DATA, 'forgot-2026-12-17');
if (!fs.existsSync(forgetMark)) setTimeout(async () => {
  try {
    const r = await dapi('/s/823825736703017020/forget', { names: ['school', 'trades', 'bucket list room', 'outfit codes', 'farming kills'] });
    console.log('channels removed:', JSON.stringify(r));
    if (!r.error) fs.writeFileSync(forgetMark, JSON.stringify({ at: new Date().toISOString(), ...r }));
  } catch (e) { console.error('channel removal failed:', e); }
}, 5e3);
startResearch(DATA, { searchDiscord, readHoldings: () => holdings('') });
// Paper-trading desk: eight bots (Bridge, Scanner, Analyst, Risk, Executor, Manager, Brain, Backup). Paper money only.
drawInBackground();   // before the desk starts, so no card ever holds up a command
try { startDesk(DATA, { searchDiscord }); } catch (e) { console.error('trading desk failed to start:', e); }
try { startCommands(); } catch (e) { console.error('commands failed to start:', e); }
// One bot's mistake must never take the others down.
process.on('unhandledRejection', e => console.error('unhandled:', e));
process.on('uncaughtException', e => console.error('uncaught:', e));
const cron = () => discordScheduled(env).catch(e => console.error('safety check failed:', e));
setTimeout(cron, 15e3);
setInterval(cron, 30 * 60e3);

function disk() {
  try { const s = fs.statfsSync(DATA); return { totalGB: +(s.blocks * s.bsize / 1e9).toFixed(1), freeGB: +(s.bavail * s.bsize / 1e9).toFixed(1) }; }
  catch { return null; }
}
const deployed = () => { try { return fs.readFileSync('/srv/lujurus/.deployed', 'utf8').trim().slice(0, 7); } catch { return null; } };
function status() {
  return {
    ok: true, service: 'lujurus-core', version: deployed(),
    uptimeSec: Math.round((Date.now() - started) / 1000), serverUptimeSec: Math.round(os.uptime()),
    cpus: os.cpus().length, load: os.loadavg().map(x => +x.toFixed(2)),
    memoryGB: { total: +(os.totalmem() / 1e9).toFixed(1), free: +(os.freemem() / 1e9).toFixed(1) },
    disk: disk(), node: process.version, discord: { token: !!env.DISCORD_TOKEN, linked: !!env.CORE_KEY }, time: new Date().toISOString()
  };
}
const page = s => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>Lujurus Core</title><style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0f0e0d;color:#efe9e1;font:15px/1.5 ui-sans-serif,system-ui,-apple-system,sans-serif}
main{width:min(560px,90vw)}h1{font-size:44px;letter-spacing:-.04em;margin:0 0 6px}em{font-family:Georgia,serif;color:#e2b56a}
.m{font:11px ui-monospace,monospace;letter-spacing:.08em;text-transform:uppercase;color:#8b847a}
dl{display:grid;grid-template-columns:auto 1fr;gap:8px 24px;margin:28px 0 0}dt{color:#8b847a}dd{margin:0}
i{display:inline-block;width:8px;height:8px;border-radius:50%;background:#4fd8a3;margin-right:8px}</style></head><body><main>
<div class="m">Lujurus Core · ${s.version || 'starting'}</div><h1>Online. <em>Always.</em></h1><p><i></i>Running on your own server.</p>
<dl><dt>Cores</dt><dd>${s.cpus}</dd><dt>Memory</dt><dd>${s.memoryGB.free} GB free of ${s.memoryGB.total} GB</dd>
<dt>Disk</dt><dd>${s.disk ? `${s.disk.freeGB} GB free of ${s.disk.totalGB} GB` : '--'}</dd><dt>Server up</dt><dd>${Math.round(s.serverUptimeSec / 3600)} h</dd>
<dt>Bot</dt><dd>${s.discord.token ? 'Token saved' : 'Waiting for token'} · ${s.discord.linked ? 'linked to HQ' : 'not linked to HQ yet'}</dd><dt>Node</dt><dd>${s.node}</dd></dl>
</main></body></html>`;

const keyOk = h => {
  if (!env.CORE_KEY || typeof h !== 'string') return false;
  const a = Buffer.from(h), b = Buffer.from(env.CORE_KEY);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'https://core.local');
    if (url.pathname === '/api/status') { res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); return res.end(JSON.stringify(status())); }
    if (url.pathname === '/') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); return res.end(page(status())); }
    if (url.pathname === '/discord/interactions') return await interactions(req, res);   // checks Discord's own signature
    if (url.pathname === '/api/inspect') {   // HQ's Token research page
      if (!keyOk(req.headers['x-core-key'])) { res.writeHead(403, { 'Content-Type': 'application/json' }); return res.end('{"error":"Forbidden"}'); }
      const r = await inspectFor(url.searchParams.get('address') || '', url.searchParams.get('network') || '');
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify(r));
    }
    if (url.pathname === '/api/holdings') {
      if (!keyOk(req.headers['x-core-key'])) { res.writeHead(403, { 'Content-Type': 'application/json' }); return res.end('{"error":"Forbidden"}'); }
      const h = await holdings(req.headers['x-tracked-robinhood']);
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify(h));
    }
    if (url.pathname === '/api/bots' || url.pathname.startsWith('/api/bots/') || url.pathname === '/api/research') {
      if (!keyOk(req.headers['x-core-key'])) { res.writeHead(403, { 'Content-Type': 'application/json' }); return res.end('{"error":"Forbidden"}'); }
      const send = (o, code = 200) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); };
      if (url.pathname === '/api/research') return send(findings(url.searchParams.get('coin'), Math.min(200, +url.searchParams.get('limit') || 60)));
      if (url.pathname === '/api/bots') return send({ at: Date.now(), server: status(), bots: await cards(), feed: read(null).slice(-60).reverse() });
      const m = url.pathname.match(/^\/api\/bots\/([a-z-]+)\/(pause|resume)$/);
      if (m && req.method === 'POST') { const r = await control(m[1], m[2]); return send(r, r.error ? 400 : 200); }
      return send({ error: 'Unknown request' }, 404);
    }
    if (url.pathname === '/api/trader' || url.pathname.startsWith('/api/trader/')) {
      if (!keyOk(req.headers['x-core-key'])) { res.writeHead(403, { 'Content-Type': 'application/json' }); return res.end('{"error":"Forbidden"}'); }
      let body = null;
      if (req.method === 'POST') {
        let raw = '';
        for await (const c of req) { raw += c; if (raw.length > 65536) { res.writeHead(413); return res.end('{"error":"Too large"}'); } }
        try { body = raw ? JSON.parse(raw) : {}; } catch { res.writeHead(400, { 'Content-Type': 'application/json' }); return res.end('{"error":"Bad JSON"}'); }
      }
      const [code, out] = await traderApi(req.method, url.pathname, url.searchParams, body);
      res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify(out));
    }
    if (url.pathname.startsWith('/api/d/')) {
      if (!keyOk(req.headers['x-core-key'])) { res.writeHead(403, { 'Content-Type': 'application/json' }); return res.end('{"error":"Forbidden"}'); }
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string' && !k.startsWith(':') && k !== 'x-core-key') headers.set(k, v);
      const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
      const wreq = new Request(url, { method: req.method, headers, body: hasBody ? Readable.toWeb(req) : undefined, duplex: hasBody ? 'half' : undefined });
      const r = await discordApi(wreq, env, url);
      const out = {}; r.headers.forEach((v, k) => { out[k] = v; });
      res.writeHead(r.status, out);
      if (!r.body) return res.end();
      const body = Readable.fromWeb(r.body);
      body.on('error', () => res.destroy());
      req.on('close', () => body.destroy());
      return body.pipe(res);
    }
    res.writeHead(404); res.end('Not found');
  } catch (e) {
    console.error('request failed:', e);
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end('{"error":"Server error"}');
  }
}).listen(PORT, '127.0.0.1', () => console.log('lujurus-core on', PORT));
