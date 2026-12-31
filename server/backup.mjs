// Backup: keeps the trading desk's history safe and the database healthy.
//   Every hour     a complete, consistent copy of the desk (SQLite VACUUM INTO) in DATA/desk-backups; keeps the last 24.
//   Every 30 min   a plain-text review (balance, open positions, recent trades, the Brain's lessons) in
//                  DATA/desk-reviews, kept 7 days, so the story survives even if the database does not.
//   Every hour     also a quick integrity check; a problem shows on its card and in the desk log.
//   Every day      tidies up: finished outcomes older than 60 days, log lines older than 30 days, old filled orders.
import fs from 'node:fs';
import path from 'node:path';
import { bot } from './bots.mjs';
import { auditText } from './audit.mjs';
import { db, kv, log, lane, laneStats, LANES, settings, version, usd, etStamp } from './desk.mjs';

const HOUR = 3600e3, KEEP = 24;
let me = null, dir = null, rdir = null;

export function startBackup(dataDir) {
  dir = path.join(dataDir, 'desk-backups');
  rdir = path.join(dataDir, 'desk-reviews');
  fs.mkdirSync(dir, { recursive: true }); fs.mkdirSync(rdir, { recursive: true });
  me = bot('backup', { name: 'Backup', does: 'Backs up the trading desk every hour, writes a plain-text review every 30 minutes, checks the database and tidies old records.' });
  setTimeout(round, 60e3);
  setInterval(round, 5 * 60e3).unref();
}
export function backups() {
  try { return fs.readdirSync(dir).filter(f => f.endsWith('.sqlite')).sort().reverse().map(f => ({ file: f, sizeMB: +(fs.statSync(path.join(dir, f)).size / 1e6).toFixed(2) })); } catch { return []; }
}

function round() {
  if (me.paused) { me.beat('Paused'); return; }
  const now = Date.now();
  try {
    if (now - kv.get('backup-check', 0) >= HOUR) {
      const r = db.prepare('PRAGMA quick_check').get();
      kv.set('backup-check', now);
      const ok = r && Object.values(r)[0] === 'ok';
      kv.set('backup-health', ok ? 'ok' : String(Object.values(r || {})[0]));
      if (!ok) { log('backup', 'health', 'Database check found a problem: ' + Object.values(r || {})[0]); me.fail('Database check failed'); }
    }
    if (now - kv.get('review-at', 0) >= 30 * 60e3) { kv.set('review-at', now); review(now); }
    if (now - kv.get('backup-at', 0) >= HOUR) {
      me.beat('Saving a backup');
      const name = 'desk-' + new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '') + '.sqlite';
      const file = path.join(dir, name);
      try { fs.rmSync(file, { force: true }); } catch {}
      db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
      kv.set('backup-at', now);
      const all = backups();
      for (const b of all.slice(KEEP)) fs.rmSync(path.join(dir, b.file), { force: true });
      log('backup', 'backup', `Saved backup ${name} (${all[0] ? all[0].sizeMB : '?'} MB). Keeping the last ${KEEP}.`);
    }
    if (now - kv.get('tidy-at', 0) >= 24 * HOUR) {
      kv.set('tidy-at', now);
      db.prepare('DELETE FROM decisions WHERE done = 1 AND taken = 0 AND at < ?').run(now - 60 * 864e5);
      db.prepare('DELETE FROM events WHERE at < ?').run(now - 30 * 864e5);
      db.prepare("DELETE FROM orders WHERE status != 'pending' AND at < ?").run(now - 30 * 864e5);
      db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    }
    const last = kv.get('backup-at', 0);
    me.done(`Last backup ${last ? Math.round((now - last) / 60e3) + ' min ago' : 'pending'} · database ${kv.get('backup-health', 'not checked yet')}`);
  } catch (e) { me.fail(e, 'Backup round failed'); }
}

export function reviewText(now = Date.now()) {
  const s = settings(), L = [];
  const pct = x => x == null ? '--' : (x * 100).toFixed(0) + '%';
  L.push(`Lujurus paper desk review · ${etStamp(now)} · strategy ${version(s)} · PAPER ONLY`);
  L.push('');
  for (const id of Object.keys(LANES)) {
    const a = lane(id, s), st = laneStats(id), d = laneStats(id, now - 864e5);
    if (!st.trades && !a.open && !s.lanes[id]) continue;
    L.push(`${LANES[id].name.padEnd(9)} equity ${usd(a.equity).padStart(9)}  (${((a.equity / a.start - 1) * 100).toFixed(1)}%)  open ${a.open}  trades ${st.trades}  win ${pct(st.winRate)}  P&L ${usd(st.pnl)}  last 24h ${usd(d.pnl)} over ${d.trades}`);
  }
  L.push('', 'Open positions:');
  const open = db.prepare("SELECT * FROM positions WHERE status = 'open' ORDER BY opened_at").all();
  for (const p of open) L.push(`  ${p.lane.padEnd(9)} ${String(p.symbol).padEnd(12)} in ${usd(p.cost_usd)} at ${p.entry_price.toPrecision(4)}, now ${p.last_price ? p.last_price.toPrecision(4) : '?'} (${p.last_price ? ((p.last_price / p.entry_price - 1) * 100).toFixed(1) : '?'}%), stop ${p.stop_price.toPrecision(4)}`);
  if (!open.length) L.push('  none');
  L.push('', 'Last 10 closed trades:');
  for (const p of db.prepare("SELECT * FROM positions WHERE status = 'closed' ORDER BY closed_at DESC LIMIT 10").all())
    L.push(`  ${new Date(p.closed_at).toISOString().slice(5, 16).replace('T', ' ')} ${p.lane.padEnd(9)} ${String(p.symbol).padEnd(12)} ${p.exit_reason.padEnd(16)} ${p.pnl_usd >= 0 ? '+' : ''}${usd(p.pnl_usd)} (${((p.proceeds_usd / p.cost_usd - 1) * 100).toFixed(1)}%)`);
  const b = kv.get('brain', {});
  L.push('', `Brain: ${b.samples || 0} finished outcomes, ${b.ready ? 'adjusting scores' : 'still learning'}${(b.benched || []).length ? ', benched: ' + b.benched.join(', ') : ''}.`);
  for (const l of b.lessons || []) L.push('  ' + (l.good ? '+ ' : '- ') + l.text);
  L.push('', 'Last 15 desk events:');
  for (const e of db.prepare('SELECT * FROM events ORDER BY id DESC LIMIT 15').all()) L.push(`  ${new Date(e.at).toISOString().slice(11, 16)} ${e.bot.padEnd(8)} ${e.text}`);
  L.push('', auditText());
  return L.join('\n') + '\n';
}
function review(now) {
  const name = 'review-' + new Date(now).toISOString().slice(0, 16).replace(/[-:T]/g, '') + '.txt';
  fs.writeFileSync(path.join(rdir, name), reviewText(now));
  for (const f of fs.readdirSync(rdir)) { try { if (now - fs.statSync(path.join(rdir, f)).mtimeMs > 7 * 864e5) fs.rmSync(path.join(rdir, f)); } catch {} }
}
