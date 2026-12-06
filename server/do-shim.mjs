// Stand-in for Cloudflare Durable Objects, so the same collector code runs on this server.
// Each object gets its own SQLite file in DATA_DIR/objects. Alarms survive restarts.
// Covers only what the Discord archive uses: sql.exec (toArray, one, iterate, rowsRead/Written),
// setAlarm/getAlarm/deleteAlarm, waitUntil, and stub.fetch.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export class DurableObject {
  constructor(ctx, env) { this.ctx = ctx; this.env = env; }
}

const READS = /^\s*(SELECT|WITH|PRAGMA|EXPLAIN)\b/i;
const conv = a => a === undefined ? null : typeof a === 'boolean' ? (a ? 1 : 0) : a instanceof ArrayBuffer ? new Uint8Array(a) : a;

class Cursor {
  constructor(rows, written) { this.rows = rows; this.rowsRead = rows.length; this.rowsWritten = written; }
  toArray() { return this.rows; }
  one() {
    if (this.rows.length !== 1) throw new Error('Expected exactly one result from SQL query, but got ' + this.rows.length);
    return this.rows[0];
  }
  raw() { return this.rows.map(r => Object.values(r))[Symbol.iterator](); }
  [Symbol.iterator]() { return this.rows[Symbol.iterator](); }
}

class Storage {
  constructor(file, host) {
    this.host = host;
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;');
    this.db.exec('CREATE TABLE IF NOT EXISTS _alarm (id INTEGER PRIMARY KEY CHECK (id = 1), at INTEGER)');
    this.cache = new Map();
    this.sql = { exec: (q, ...args) => this.exec(q, args) };
  }
  exec(q, args) {
    // Several statements without parameters (table setup) run as one script.
    if (!args.length && /;\s*\S/.test(q.trim().replace(/;\s*$/, ''))) { this.db.exec(q); return new Cursor([], 0); }
    let st = this.cache.get(q);
    if (!st) { st = this.db.prepare(q); if (this.cache.size > 500) this.cache.clear(); this.cache.set(q, st); }
    const a = args.map(conv);
    if (READS.test(q) || /\bRETURNING\b/i.test(q)) return new Cursor(st.all(...a), 0);
    const r = st.run(...a);
    return new Cursor([], Number(r.changes) || 0);
  }
  alarmAt() { const r = this.db.prepare('SELECT at FROM _alarm WHERE id = 1').get(); return r ? r.at : null; }
  async setAlarm(t) {
    const at = +t;
    this.db.prepare('INSERT OR REPLACE INTO _alarm (id, at) VALUES (1, ?)').run(at);
    this.host.schedule(at);
  }
  async getAlarm() { return this.alarmAt(); }
  async deleteAlarm() { this.db.prepare('DELETE FROM _alarm WHERE id = 1').run(); this.host.schedule(null); }
}

class Host {
  constructor(Cls, name, env, dir) {
    this.name = name;
    this.storage = new Storage(path.join(dir, encodeURIComponent(name) + '.sqlite'), this);
    const ctx = {
      storage: this.storage,
      id: { name, toString: () => name },
      waitUntil: p => { Promise.resolve(p).catch(e => console.error('[' + name + '] background task failed:', e)); },
      blockConcurrencyWhile: f => f()
    };
    this.obj = new Cls(ctx, env);
    this.at = null; this.timer = null; this.running = false; this.again = false;
  }
  schedule(at) {
    clearTimeout(this.timer); this.timer = null; this.at = at;
    if (at == null) return;
    const wait = Math.max(0, at - Date.now());
    this.timer = setTimeout(() => this.fire(), Math.min(wait, 2 ** 31 - 1));
  }
  async fire() {
    if (this.running) { this.again = true; return; }
    if (this.at == null) return;
    if (this.at > Date.now() + 5) { this.schedule(this.at); return; }
    this.running = true; this.again = false;
    // Like Cloudflare: the alarm is cleared before the handler runs; the handler may set a new one.
    this.storage.db.prepare('DELETE FROM _alarm WHERE id = 1').run(); this.at = null;
    try { if (this.obj.alarm) await this.obj.alarm({ retryCount: 0, isRetry: false }); }
    catch (e) {
      console.error('[' + this.name + '] alarm failed:', e);
      if (this.at == null) await this.storage.setAlarm(Date.now() + 60e3);
    } finally {
      this.running = false;
      if (this.again && this.at != null) this.fire();
    }
  }
}

export class Namespace {
  constructor(Cls, env, dir) {
    this.Cls = Cls; this.env = env; this.dir = dir; this.hosts = new Map();
    fs.mkdirSync(dir, { recursive: true });
  }
  idFromName(name) { return String(name); }
  host(name) {
    let h = this.hosts.get(name);
    if (!h) { h = new Host(this.Cls, name, this.env, this.dir); this.hosts.set(name, h); }
    return h;
  }
  get(id) {
    const h = this.host(String(id));
    return { fetch: (url, init) => h.obj.fetch(url instanceof Request ? url : new Request(url, init)) };
  }
  // On start: open every saved object and put its pending alarm back on the clock.
  boot() {
    for (const f of fs.readdirSync(this.dir)) {
      if (!f.endsWith('.sqlite')) continue;
      const h = this.host(decodeURIComponent(f.slice(0, -7)));
      const at = h.storage.alarmAt();
      if (at != null) h.schedule(at);
    }
    return this.hosts.size;
  }
}
