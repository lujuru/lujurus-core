// Everything the bot posts in Discord by itself is also kept here, so HQ's Log page shows the same feed.
// Saved when a card is sent, by the one function that sends cards (pump in alerts.mjs), so nothing can be in one place only.
// If Discord refuses a card it is still saved here. Answers to slash commands are not kept.
import { db, kv, CHAINS, parse } from './desk.mjs';
import { specOf } from './cards.mjs';

const KEEP = 3000, CHANNELS = ['activity', 'conviction', 'logs', 'green'];
export function table() { db.exec('CREATE TABLE IF NOT EXISTS posts (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER, channel TEXT, title TEXT, text TEXT, cards TEXT, position INTEGER, chain TEXT, token TEXT); CREATE INDEX IF NOT EXISTS posts_at ON posts (channel, at)'); }
export function savePost({ at = Date.now(), channel, title, text = '', cards = [], position = null, chain = null, token = null }) {
  table();
  db.prepare('INSERT INTO posts (at, channel, title, text, cards, position, chain, token) VALUES (?,?,?,?,?,?,?,?)').run(at, CHANNELS.includes(channel) ? channel : 'activity', String(title || '').slice(0, 300), String(text).slice(0, 2000), JSON.stringify(cards), position, chain, token);
  db.prepare('DELETE FROM posts WHERE id <= (SELECT MAX(id) FROM posts) - ?').run(KEEP);
}
// A card on its way to Discord, as a saved post.
export function keep({ msg = {}, png, filename }, channel) {
  const cards = [png || []].flat(3).map(specOf).filter(Boolean), said = String(msg.content || '').replace(/<@\d+>\s*/g, '').trim(), alt = msg.alt || msg.embed?.description || '';
  savePost({ channel, cards, title: said || cards[0]?.title || msg.embed?.title || alt.split('. ')[0] || filename, text: cards.length ? '' : alt.replace(/`/g, ''), position: msg.position ?? null, chain: msg.chain || null, token: msg.token || null });
}
// Newest first, and one post per coin in each channel, as in Discord. The older ones stay saved.
export function posts(channel, limit = 60, before = Infinity) {
  table(); const ok = CHANNELS.includes(channel);
  const rows = db.prepare(`SELECT * FROM posts WHERE at < ? AND id IN (SELECT MAX(id) FROM posts GROUP BY channel, COALESCE(token, id)) ${ok ? 'AND channel = ?' : ''} ORDER BY at DESC, id DESC LIMIT ?`).all(...[Number.isFinite(before) ? before : 9e15, ...(ok ? [channel] : []), Math.max(1, Math.min(200, limit))]);
  return rows.map(r => { return { ...r, cards: parse(r.cards, []), chainLabel: CHAINS[r.chain]?.label || r.chain }; });
}
// Once: what was posted before this existed, rebuilt from the desk's own records.
export function backfill(reports = []) {
  // The wins channel became conviction: its conviction trades come along, the other wins are in activity already.
  if (!kv.get('posts-conviction', false)) { table(); db.exec("UPDATE posts SET channel = 'conviction' WHERE channel = 'wins' AND position IN (SELECT id FROM positions WHERE conviction IS NOT NULL AND COALESCE(was_lane, '') != 'random')"); kv.set('posts-conviction', true); }
  if (kv.get('posts-filled', false)) return; table();
  const since = Date.now() - 7 * 864e5;
  for (const e of db.prepare("SELECT at, kind, text, ref FROM events WHERE kind IN ('buy','sell','partial') AND at > ? ORDER BY id").all(since)) {
    const p = e.ref ? db.prepare('SELECT chain, token, symbol, pnl_usd, was_lane, conviction FROM positions WHERE id = ?').get(+e.ref) : null, base = { at: e.at, position: p ? +e.ref : null, chain: p?.chain, token: p?.token };
    savePost({ ...base, channel: 'activity', title: e.text });
    if (p && e.kind === 'sell' && p.pnl_usd >= 0.005) savePost({ ...base, channel: 'green', title: `I sold ${p.symbol} for +$${p.pnl_usd.toFixed(2)}.` });
    if (p?.conviction && p.was_lane !== 'random') savePost({ ...base, channel: 'conviction', title: e.text });
  }
  let old = []; try { old = db.prepare('SELECT * FROM debriefs WHERE at > ? ORDER BY at').all(since); } catch { /* no diary yet */ }
  for (const d of old) { const e = JSON.parse(d.entry), i = d.coin.indexOf(':'); savePost({ at: d.at, channel: 'logs', title: e.title, position: JSON.parse(d.positions)[0] ?? null, chain: d.coin.slice(0, i), token: d.coin.slice(i + 1), cards: [{ kicker: 'Trade diary', title: e.title, blocks: (e.lines || []).flatMap(([h, t]) => [{ head: h }, { text: t }]) }] }); }
  for (const r of reports) { try { const x = r(); if (x) keep({ msg: { alt: x.alt }, png: x.files, filename: 'report' }, 'logs'); } catch (e) { console.error('old report', e.message); } }
  kv.set('posts-filled', true);
}
