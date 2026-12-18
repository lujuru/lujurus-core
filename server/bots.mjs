// Bot hub: every bot on this server reports here, and they share what they find through one feed.
//   Status card per bot: heartbeat, current task, runs and errors in the last 24 hours, uptime, and how
//   many requests it made to each outside source in the last hour (so free limits are easy to watch).
//   Feed: bots post findings ("holdings", "discord-mention", "research") and read each other's posts.
// Everything is kept in memory and saved to DATA_DIR/bots.json, so a restart keeps the history.
import fs from 'node:fs';
import path from 'node:path';

const DAY = 864e5, HOUR = 36e5;
const bots = new Map();
const feed = [];
const FEED_MAX = 600;
let file = null, dirty = false;

export function startHub(dataDir) {
  file = path.join(dataDir, 'bots.json');
  try {
    const s = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const x of s.feed || []) feed.push(x);
    for (const [id, b] of Object.entries(s.bots || {})) bots.set(id, { ...blank(id), ...b, lastError: b.lastError && /refused|slow down/i.test(b.lastError.message) ? null : b.lastError, task: b.paused ? 'Paused' : 'Starting', started: Date.now() });
  } catch {}
  setInterval(saveNow, 60e3).unref();
}
function saveNow() {
  if (!file || !dirty) return;
  dirty = false;
  const keep = Object.fromEntries([...bots].map(([id, b]) => [id, { name: b.name, does: b.does, paused: b.paused, runs: b.runs, errors: b.errors, lastError: b.lastError, lastBeat: b.lastBeat }]));
  try { fs.writeFileSync(file + '.tmp', JSON.stringify({ bots: keep, feed })); fs.renameSync(file + '.tmp', file); } catch (e) { console.error('bot hub save failed:', e.message); }
}
const blank = id => ({ id, name: id, does: '', paused: false, task: 'Starting', lastBeat: 0, started: Date.now(), runs: [], errors: [], lastError: null, sources: [] });
const trim = (list, age) => { const cut = Date.now() - age; while (list.length && list[0] < cut) list.shift(); };

// A bot gets a handle: beat() while working, done() after a good round, fail() after a bad one,
// use(source) for every outside request, and paused to check before working.
export function bot(id, info = {}) {
  const b = bots.get(id) || blank(id);
  Object.assign(b, { name: info.name || b.name, does: info.does || b.does, control: info.control || null });
  bots.set(id, b);
  return {
    get paused() { return b.paused; },
    beat(task) { b.lastBeat = Date.now(); if (task) b.task = task; dirty = true; },
    done(task) { b.lastBeat = Date.now(); b.runs.push(Date.now()); if (b.lastError && Date.now() - b.lastError.at > 30 * 60e3) b.lastError = null; trim(b.runs, DAY); if (task) b.task = task; dirty = true; },
    fail(err, task) {
      b.lastBeat = Date.now(); b.errors.push(Date.now()); trim(b.errors, DAY);
      b.lastError = { at: Date.now(), message: String(err && err.message || err).slice(0, 200) };
      if (task) b.task = task; dirty = true;
    },
    use(source) { b.sources.push([Date.now(), source]); while (b.sources.length && b.sources[0][0] < Date.now() - HOUR) b.sources.shift(); },
  };
}

// Bots whose status lives elsewhere (the Discord collector) report through a reader instead.
const readers = new Map();
export function external(id, info, read) { readers.set(id, read); bot(id, info); }

export async function cards() {
  const out = [];
  for (const [id, b] of bots) {
    trim(b.runs, DAY); trim(b.errors, DAY);
    let extra = {};
    if (readers.has(id)) { try { extra = await readers.get(id)(); } catch (e) { extra = { task: 'Status unavailable: ' + e.message }; } }
    const sources = {};
    for (const [t, s] of b.sources) if (t > Date.now() - HOUR) sources[s] = (sources[s] || 0) + 1;
    const runs = extra.runs ?? b.runs.length, errors = extra.errors ?? b.errors.length;
    out.push({
      id, name: b.name, does: b.does, paused: extra.paused ?? b.paused, canPause: !!b.control || !readers.has(id),
      task: extra.task || b.task, lastBeat: extra.lastBeat || b.lastBeat || null, uptimeSec: Math.round((Date.now() - b.started) / 1000),
      runs24h: runs, errors24h: errors, errorRate: runs + errors ? +(errors / (runs + errors)).toFixed(3) : 0,
      lastError: extra.lastError !== undefined ? extra.lastError : b.lastError, sourcesLastHour: extra.sources || sources, details: extra.details || null,
    });
  }
  return out;
}

export async function control(id, action) {
  const b = bots.get(id);
  if (!b || !['pause', 'resume'].includes(action)) return { error: 'Unknown bot or action' };
  if (b.control) { const r = await b.control(action); if (r && r.error) return r; }
  b.paused = action === 'pause'; b.task = b.paused ? 'Paused' : 'Resuming'; dirty = true; saveNow();
  return { ok: true };
}

// Shared feed. Items with the same key replace the older one, so a bot can update what it posted.
export function post(from, kind, data, key) {
  const item = { at: Date.now(), from, kind, key: key || null, data };
  if (key) { const i = feed.findIndex(x => x.kind === kind && x.key === key); if (i >= 0) feed.splice(i, 1); }
  feed.push(item);
  if (feed.length > FEED_MAX) feed.splice(0, feed.length - FEED_MAX);
  dirty = true;
  return item;
}
export function read(kind, since = 0) { return feed.filter(x => (!kind || x.kind === kind) && x.at > since); }
export function latest(kind) { for (let i = feed.length - 1; i >= 0; i--) if (feed[i].kind === kind) return feed[i]; return null; }
