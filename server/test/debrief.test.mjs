import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'diary-'));
const { openDesk, db, kv } = await import('../desk.mjs'); openDesk(dir); const { db: D } = await import('../desk.mjs');
const dbr = await import('../debrief.mjs'), { unproven } = await import('../analyst.mjs');
test.after(() => { fs.rmSync(dir, { recursive: true, force: true }); setTimeout(() => process.exit(), 200).unref(); });
const now = Date.now(), DAY = 864e5;
const buy = (sym, f, o = {}) => { const d = +D.prepare("INSERT INTO decisions (at, chain, token, symbol, verdict, score, setup, features) VALUES (?,?,?,?,'BUY',70,'climb',?)").run(now, o.chain || 'bsc', sym, sym, JSON.stringify({ chain: o.chain || 'bsc', setup: 'climb', ...f })).lastInsertRowid;
  return (o.lanes || ['momentum']).map(l => +D.prepare("INSERT INTO positions (lane, chain, token, symbol, opened_at, entry_price, entry_liq, last_liq, peak_price, cost_usd, status, decision_id, closed_at, exit_reason, pnl_usd) VALUES (?,?,?,?,?,1,20000,?,?,26,?,?,?,?,?)").run(l, o.chain || 'bsc', sym, sym, (o.at ?? now - 2 * 60e3) - 3 * 60e3, o.liq ?? 20000, o.peak || 1, o.reason ? 'closed' : 'open', d, o.reason ? o.at ?? now - 2 * 60e3 : null, o.reason || null, o.pnl ?? null).lastInsertRowid); };
const text = c => c.alt;
test('a drained coin gets one honest entry for all its lanes, saved for good', () => {
  kv.set('debrief-since', now - 3600e3);
  buy('ULc', { safety: 'clean', holders: null, lpLocked: null, ageMin: 30, liq: 20000, socials: 0 }, { lanes: ['early', 'momentum'], liq: 0.16, reason: 'LIQUIDITY_PULLED', pnl: -26 });
  const cards = dbr.round(now); assert.equal(cards.length, 2, 'one for buying, one for selling');
  assert.match(text(cards[0]), /Bought ULc.*Worries: The liquidity was not proven to be locked, nobody could say who held it/);
  assert.match(text(cards[1]), /ULc was drained.*100% gone.*first finished coin where.*no longer bought/); assert.ok(cards.every(c => c.files.length));
  assert.equal(dbr.round(now).length, 0, 'never twice'); assert.equal(dbr.diary()[0].pnl, -52); assert.equal(dbr.diary()[0].signs[0], 'lock');
});
test('it counts what went wrong before, and one trade does not change a rule', () => {
  for (let i = 0; i < 6; i++) buy('OLD' + i, { safety: 'clean', holders: 900, lpLocked: 100, socials: 0 }, { chain: 'solana', reason: 'STOP_LOSS', pnl: i ? -4 : 9, at: now - 3 * DAY });
  assert.equal(dbr.round(now).length, 0, 'older trades are saved quietly');
  buy('NEW', { safety: 'clean', holders: 900, lpLocked: 100, socials: 0 }, { chain: 'solana', reason: 'STOP_LOSS', pnl: -4 });
  const c = dbr.round(now).at(-1); assert.match(text(c), /5 of 6 coins where it had no socials or website lost money/); assert.match(text(c), /Nothing yet\. I have 0 finished coins on Solana/);
  buy('WIN', { safety: 'clean', holders: 900, lpLocked: 100, socials: 2 }, { chain: 'solana', reason: 'TRAILING_STOP', pnl: 12, peak: 1.6 }); assert.match(text(dbr.round(now).at(-1)), /what went right.*\+60%/);
  const l = dbr.lessonsCard(); assert.equal(l.n, 9); assert.match(l.alt, /pulled 1 −\$52/);
});
test('missing safety facts are no longer good news', () => {
  const f = { ageMin: 30, holders: null, lpLocked: null };
  assert.match(unproven('bsc', 'x', f, 9e4).text, /who holds it/); assert.match(unproven('bsc', 'x', { ...f, holders: 50 }, 9e4).text, /not proven/);
  assert.equal(unproven('ethereum', 'x', { ageMin: 3000, holders: 820, lpLocked: null }, 9e4), null); assert.equal(unproven('bsc', 'x', { ageMin: 30, holders: 50, lpLocked: 99 }, 2e4), null); assert.equal(unproven('solana', 'x', f, 1), null);
  assert.ok(unproven('bsc', 'Unilever Plc Tokenized Stock (Coinbase)', { ageMin: 9e3, holders: 9e3, lpLocked: 100 }, 9e5).fail);
});

test('a sign that keeps losing in both halves becomes a rule, a lucky or one-off sign does not', async () => {
  D.exec('DELETE FROM positions'); const { wants } = await import('../risk.mjs');
  for (let i = 0; i < 48; i++) buy('R' + i, { safety: 'clean', holders: 900, lpLocked: 100, socials: i % 2 ? 0 : 2, run: i < 24 && i % 3 === 0 ? 90 : 5 }, { chain: 'solana', reason: 'STOP_LOSS', pnl: i % 2 ? -5 : 1, at: now - (60 - i) * 3600e3 });
  const on = dbr.learnStops(now); assert.deepEqual(on.map(x => x.id), ['quiet']); assert.equal(on[0].lost, 24);
  kv.set('diary-stops', on); assert.equal(dbr.stopped({ socials: 0 }).id, 'quiet'); assert.equal(dbr.stopped({ socials: 2 }), null);
  assert.equal(wants('main', { verdict: 'BUY' }, { blocked: 'x' }, {})[0], false); kv.set('diary-stops', []);
});
