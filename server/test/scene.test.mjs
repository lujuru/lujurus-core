// Every card has its own landscape: no combination comes twice in a deck, both looks are readable, and the picture is a real JPEG.
import assert from 'node:assert';
import { test } from 'node:test';
import { pick, deckOf, theme, KINDS, force, hex, contrast } from '../scene.mjs';
import { PALETTES } from '../palettes.mjs';
import { PLACES } from '../places.mjs';
import { tradeCard, sheet, barOf } from '../cards.mjs';
import { drawInBackground, drawn } from '../drawing.mjs';
import { readPicture, isJpeg } from '../pictures.mjs';
test('landscapes: never the same twice in a deck, readable, real pictures', () => {
const moods = KINDS.flatMap(k => PALETTES[k].map((_, m) => [k, m])), all = deckOf().length, seen = new Set(), seeds = new Set();
assert.deepEqual(KINDS.filter(k => k !== 'peaks').sort(), Object.keys(PLACES).filter(k => k !== 'peaks').sort(), 'every place has colors and every color set has a place');
for (let i = 0; i < all; i++) { const c = pick(); seen.add(c.kind + c.mood); seeds.add(c.seed); }
assert.equal(seen.size, all, 'a landscape came back before the deck was finished'); assert.equal(seeds.size, all);
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)), gap = (a, b) => contrast(rgb(a), rgb(b));
for (const [k, m] of moods) {
  const T = theme(k, m);
  for (const [n, a, b, min] of [['text on glass', T.text, hex(T.panel), 7], ['label on glass', T.textSoft, hex(T.panel), 4.5], ['profit', T.up, hex(T.panel), 4.5], ['loss', T.down, hex(T.panel), 4.5], ['badge', T.badgeText, T.badge, 4.5], ['state', T.chipText, T.chip, 4.5]])
    assert(gap(a, b) >= min, `${k} ${m}: ${n} is hard to read (${gap(a, b).toFixed(1)})`);
}
const now = Date.now(), p = { lane: 'main', symbol: 'X', opened_at: now - 9e5, entry_price: 1, peak_price: 1.2, qty: 30, cost_usd: 30, last_liq: 5e4, entry_mcap: 1e5 };
const bars = new Set();
for (const [kind, mood] of moods) {
  force({ kind, mood, seed: 5 }); const a = tradeCard('sell', p, { at: now, fill: 1.1, pnl: 3, reasonText: 'trailing stop' }), T = theme(kind, mood);
  assert(isJpeg(a) && a.length < 500e3, `${kind}: ${a.length}`); const im = readPicture(a, 9000); assert(im && im.w > 1000, kind);
  assert.equal(barOf(a), T.bar); bars.add(T.bar);
}
assert(bars.size > moods.length * 0.9, 'the side bar follows the picture');
force({ kind: 'peaks', mood: 0, seed: 5 }); assert(isJpeg(sheet({ title: 'T', blocks: [{ text: 'x' }] })[0]));
});
test('the side bar color survives drawing in the background', async () => {
  drawInBackground(); try { const [a] = await drawn(sheet({ title: 'T', blocks: [{ text: 'x' }] })); assert(isJpeg(a)); assert.notEqual(barOf(a), barOf(Buffer.alloc(1))); } finally { drawInBackground(false); }
});
