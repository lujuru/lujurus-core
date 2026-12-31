import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'posts-'));
const dk = await import('../desk.mjs'); dk.openDesk(dir); const { sheet } = await import('../cards.mjs'), P = await import('../posts.mjs');
test.after(() => { fs.rmSync(dir, { recursive: true, force: true }); setTimeout(() => process.exit(), 200).unref(); });
test('older posts are rebuilt once from the desk records', () => {
  const id = +dk.db.prepare("INSERT INTO positions (lane, chain, token, symbol, opened_at, entry_price, cost_usd, status, closed_at, pnl_usd, conviction) VALUES ('main','bsc','0x1','CAT',?,1,20,'closed',?,5,'x')").run(Date.now(), Date.now()).lastInsertRowid;
  dk.log('executor', 'sell', 'main lane sold CAT', id); P.backfill(); P.backfill();
  assert.deepEqual(P.posts('activity').map(x => [x.title, x.position]), [['main lane sold CAT', id]]); assert.equal(P.posts('conviction')[0].title, 'main lane sold CAT');
});
test('a card is kept with everything it says, without the ping', () => {
  P.keep({ msg: {}, png: [sheet({ kicker: 'Trade diary', title: 'CAT was drained', side: '−$5', blocks: [{ head: 'What happened' }, { text: 'Gone.' }, null] }), null], filename: 'x.png' }, 'logs');
  P.keep({ msg: { content: '<@123456789012345678> I bought CAT.', alt: 'Paper trade, main lane.', position: 3, chain: 'bsc', token: '0x1' }, png: Buffer.from('x'), filename: 'y.png' }, 'conviction');
  const [l] = P.posts('logs'); assert.equal(l.title, 'CAT was drained'); assert.deepEqual(l.cards[0].blocks[1], { text: 'Gone.' });
  const [w] = P.posts('conviction'); assert.equal(w.title, 'I bought CAT.'); assert.equal(w.text, 'Paper trade, main lane.'); assert.equal(w.chainLabel, 'BNB Chain');
  assert.equal(P.posts(null).length, 4); assert.equal(P.posts("x' OR 1").length, 4);
});
