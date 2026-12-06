// Generated from claude-hq/src/wardrobe.js by tools/sync-discord.sh. Edit the original, then re-run the script.
import { DurableObject } from './do-shim.mjs';

/* Lujurus HQ · Outfit Studio storage
   One SQLite object holds the wardrobe, gallery, generation history, uploaded photos, and try-on previews.
   Runs in Cloudflare until the own server has a full copy, then on the server (see wardrobeStub in worker.js). */
const json = (d, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

const CHUNK = 1900000; // SQLite values must stay under 2 MB
export class Wardrobe extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS doc (k TEXT PRIMARY KEY, v TEXT);
      CREATE TABLE IF NOT EXISTS history (core TEXT PRIMARY KEY, last INTEGER, n INTEGER);
      CREATE TABLE IF NOT EXISTS blob (key TEXT, part INTEGER, data BLOB, PRIMARY KEY (key, part));
      CREATE TABLE IF NOT EXISTS blobmeta (key TEXT PRIMARY KEY, type TEXT, size INTEGER, parts INTEGER, created INTEGER);
      CREATE TABLE IF NOT EXISTS preview (hash TEXT PRIMARY KEY, data TEXT);`);
  }
  get(k) { const r = this.sql.exec('SELECT v FROM doc WHERE k = ?', k).toArray()[0]; return r ? JSON.parse(r.v) : null; }
  set(k, v) { this.sql.exec('INSERT OR REPLACE INTO doc (k, v) VALUES (?, ?)', k, JSON.stringify(v)); }
  async fetch(req) {
    const url = new URL(req.url), p = url.pathname.split('/').filter(Boolean), m = req.method;
    try {
      if (p[0] === 'state') {
        const items = this.get('items');
        return json({
          seeded: !!items, items: items || [], outfits: this.get('outfits') || [], refs: this.get('refs') || [],
          history: this.sql.exec('SELECT core, last, n FROM history').toArray(),
          previews: Object.fromEntries(this.sql.exec('SELECT hash, data FROM preview').toArray().map(r => [r.hash, JSON.parse(r.data)]))
        });
      }
      // Moving to the own server: export everything here, import it there.
      if (p[0] === 'migrated') return json({ migrated: !!this.get('migrated') });
      if (p[0] === 'blobkeys') return json({ keys: this.sql.exec('SELECT key FROM blobmeta').toArray().map(r => r.key) });
      if (p[0] === 'export') {
        return json({
          docs: this.sql.exec('SELECT k, v FROM doc').toArray(),
          history: this.sql.exec('SELECT core, last, n FROM history').toArray(),
          previews: this.sql.exec('SELECT hash, data FROM preview').toArray(),
          keys: this.sql.exec('SELECT key FROM blobmeta').toArray().map(r => r.key)
        });
      }
      if (p[0] === 'import' && m === 'POST') {
        const d = await req.json();
        for (const r of d.docs || []) if (r.k !== 'migrated') this.sql.exec('INSERT OR REPLACE INTO doc (k, v) VALUES (?, ?)', r.k, r.v);
        for (const r of d.history || []) this.sql.exec('INSERT OR REPLACE INTO history (core, last, n) VALUES (?, ?, ?)', r.core, r.last, r.n);
        for (const r of d.previews || []) this.sql.exec('INSERT OR REPLACE INTO preview (hash, data) VALUES (?, ?)', r.hash, r.data);
        this.set('migrated', true);
        return json({ ok: true });
      }
      if (p[0] === 'seed' && m === 'POST') {
        if (this.get('items')) return json({ ok: true, already: true });
        const d = await req.json();
        this.set('items', d.items); this.set('outfits', d.outfits); this.set('refs', d.refs);
        return json({ ok: true });
      }
      // items: POST creates, PATCH /items/:id merges fields
      if (p[0] === 'items') {
        const items = this.get('items') || [];
        if (m === 'POST') {
          const it = await req.json();
          const prefix = { top: 'TOP', layer: 'LAY', pants: 'PNT', shoes: 'SHO', accessory: 'ACC' }[it.category] || 'ITM';
          const n = Math.max(0, ...items.filter(x => x.id.startsWith(prefix + '-')).map(x => +x.id.split('-')[1] || 0)) + 1;
          it.id = `${prefix}-${String(n).padStart(2, '0')}`; it.v = 1; it.status = it.status || 'active';
          items.push(it); this.set('items', items); return json(it);
        }
        if (m === 'PATCH' && p[1]) {
          const it = items.find(x => x.id === p[1]); if (!it) return json({ error: 'No such item' }, 404);
          const patch = await req.json(); delete patch.id;
          Object.assign(it, patch, { v: (it.v || 1) + 1 }); this.set('items', items); return json(it);
        }
      }
      if (p[0] === 'refs' && m === 'PUT') { const refs = await req.json(); this.set('refs', refs); return json({ ok: true }); }
      if (p[0] === 'outfits') {
        const outfits = this.get('outfits') || [];
        if (m === 'POST') {
          const o = await req.json();
          o.id = 'OF-' + Date.now().toString(36).toUpperCase(); o.created = new Date().toISOString(); o.source = o.source || 'generated';
          outfits.unshift(o); this.set('outfits', outfits); return json(o);
        }
        const o = outfits.find(x => x.id === p[1]); if (!o) return json({ error: 'No such outfit' }, 404);
        if (m === 'PATCH') { const patch = await req.json(); for (const k of ['name', 'why', 'preview']) if (k in patch) o[k] = patch[k]; this.set('outfits', outfits); return json(o); }
        if (m === 'DELETE') { this.set('outfits', outfits.filter(x => x.id !== p[1])); return json({ ok: true }); }
      }
      if (p[0] === 'history' && m === 'POST') {
        const { core } = await req.json();
        this.sql.exec('INSERT INTO history (core, last, n) VALUES (?, ?, 1) ON CONFLICT(core) DO UPDATE SET last = excluded.last, n = n + 1', core, Date.now());
        return json({ ok: true });
      }
      if (p[0] === 'history' && m === 'DELETE') { this.sql.exec('DELETE FROM history'); return json({ ok: true }); }
      if (p[0] === 'preview' && m === 'PUT') { const d = await req.json(); this.sql.exec('INSERT OR REPLACE INTO preview (hash, data) VALUES (?, ?)', p[1], JSON.stringify(d)); return json({ ok: true }); }
      if (p[0] === 'blob') {
        const key = decodeURIComponent(p.slice(1).join('/'));
        if (m === 'PUT') {
          const buf = new Uint8Array(await req.arrayBuffer());
          if (!buf.length) return json({ error: 'Empty upload' }, 400);
          this.sql.exec('DELETE FROM blob WHERE key = ?', key);
          let parts = 0;
          for (let i = 0; i < buf.length; i += CHUNK, parts++) this.sql.exec('INSERT INTO blob (key, part, data) VALUES (?, ?, ?)', key, parts, buf.slice(i, i + CHUNK));
          this.sql.exec('INSERT OR REPLACE INTO blobmeta (key, type, size, parts, created) VALUES (?, ?, ?, ?, ?)', key, req.headers.get('Content-Type') || 'application/octet-stream', buf.length, parts, Date.now());
          return json({ ok: true, key, size: buf.length });
        }
        const meta = this.sql.exec('SELECT type, size FROM blobmeta WHERE key = ?', key).toArray()[0];
        if (!meta) return new Response('Not found', { status: 404 });
        const rows = this.sql.exec('SELECT data FROM blob WHERE key = ? ORDER BY part', key).toArray();
        const out = new Uint8Array(meta.size); let o = 0;
        for (const r of rows) { const b = new Uint8Array(r.data); out.set(b, o); o += b.length; }
        return new Response(out, { headers: { 'Content-Type': meta.type } });
      }
      return json({ error: 'Unknown request' }, 404);
    } catch (e) { return json({ error: String(e && e.message || e) }, 500); }
  }
}

