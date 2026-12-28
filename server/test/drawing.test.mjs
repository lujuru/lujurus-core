import test from 'node:test';
import assert from 'node:assert/strict';
import { drawInBackground, drawn } from '../drawing.mjs';
import { sheet, tradeCard, specOf } from '../cards.mjs';
import { isJpeg } from '../pictures.mjs';
const p = { lane: 'main', symbol: 'X', opened_at: Date.now() - 9e5, entry_price: 1, peak_price: 1.2, qty: 30, cost_usd: 30, last_liq: 5e4, entry_mcap: 1e5 };
const long = { title: 'Long', kicker: 'Report', blocks: Array.from({ length: 40 }, (_, i) => ({ text: 'Line ' + i })) };
test('cards are drawn aside: the desk stays free, the order is kept, and the website still gets the text', async () => {
  drawInBackground(); let worst = 0, last = performance.now(); const clock = setInterval(() => { const t = performance.now(); worst = Math.max(worst, t - last); last = t; }, 5);
  try {
    const t0 = performance.now(), one = tradeCard('sell', p, { fill: 1.1, pnl: 3, reasonText: 'trailing stop', logo: null }), many = sheet(long); assert.ok(performance.now() - t0 < 50);
    assert.equal(specOf(many).title, 'Long'); assert.equal(specOf(many).blocks.length, 40);
    last = performance.now(); const out = await drawn([one, many]);
    assert.ok(out.length >= 3 && out.every(isJpeg), String(out.length)); assert.ok(worst < 250, `the desk was held up for ${Math.round(worst)} ms`);
    assert.ok(isJpeg((await drawn(sheet({ title: 'No copy', blocks: [{ text: 'x', extra: () => 1 }] })))[0]), 'what cannot be sent to the thread is drawn here');
    assert.deepEqual(await drawn(undefined), []); assert.equal((await drawn(out[0]))[0], out[0]);
    await assert.rejects(async () => drawn(sheet({ title: 'Broken', blocks: [{ rows: 5 }] })));
  } finally { clearInterval(clock); drawInBackground(false); }
  assert.ok(isJpeg(sheet({ title: 'Direct', blocks: [] })[0]));
});
