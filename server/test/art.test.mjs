// John's painted scenes (art.mjs): all in the deck, readable, and never able to stop a card.
import assert from 'node:assert';
import { test } from 'node:test';
import { NAMES, load, artTheme, GLASS } from '../art.mjs';
import { deckOf, force, contrast } from '../scene.mjs';
import { tradeCard, barOf } from '../cards.mjs';
import { readPicture, isJpeg } from '../pictures.mjs';
test('the painted scenes: all fifty are in the deck, readable, and a missing file falls back to a drawn one', () => {
  assert.equal(NAMES.length, 50); assert.equal(GLASS, 0.44); assert.equal(deckOf().filter(d => d[0] === 'art').length, 50);
  const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)), now = Date.now(), p = { lane: 'main', symbol: 'X', opened_at: now - 9e5, entry_price: 1, peak_price: 1.2, qty: 30, cost_usd: 30, last_liq: 5e4, entry_mcap: 1e5 };
  for (const n of NAMES) {
    const img = load(n); assert(img && img.w >= 600, n); const T = artTheme(img);
    force({ kind: 'art', mood: n, seed: 5 }); const a = tradeCard('sell', p, { at: now, fill: 1.1, pnl: 3, reasonText: 'trailing stop' }); assert(isJpeg(a) && a.length < 900e3, `${n}: ${a.length}`); assert.equal(barOf(a), T.bar);
    // the glass itself, at a spot without text, against the profit colors
    const im = readPicture(a, 9000), at = (x, y) => { const s = [0, 0, 0]; for (let j = 0; j < 8; j++) for (let i = 0; i < 40; i++) for (let c = 0; c < 3; c++) s[c] += im.rgba[((y + j) * im.w + x + i) * 4 + c] / 320; return s; };
    for (const x of [90, 300, 640, 980, 1140]) for (const y of [650, 930]) for (const col of [T.text, T.up, T.down]) assert(contrast(rgb(col), at(x, y)) >= 3.5, `${n}: ${col} at ${x},${y} is ${contrast(rgb(col), at(x, y)).toFixed(1)}`);
  }
  force({ kind: 'art', mood: 'not-there', seed: 5 }); assert(isJpeg(tradeCard('sell', p, { at: now, fill: 1.1, pnl: 3 })));
});
