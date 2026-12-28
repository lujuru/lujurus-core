// Every card has its own landscape: no combination comes twice in a deck, both looks are readable, and the picture is a real JPEG.
import assert from 'node:assert';
import { test } from 'node:test';
import { pick, USE, theme, KINDS, HUES, force, hex, contrast } from '../scene.mjs';
import { tradeCard, sheet } from '../cards.mjs';
import { readPicture, isJpeg } from '../pictures.mjs';
test('landscapes: never the same twice in a deck, readable, real pictures', () => {
const all = KINDS.length * USE.length, seen = new Set(), seeds = new Set();
for (let i = 0; i < all; i++) { const c = pick(); seen.add([c.kind, c.hue, c.dark].join()); seeds.add(c.seed); assert.equal(c.dark, true, 'John wants no bright cards'); }
assert.equal(seen.size, all, 'a landscape came back before the deck was finished'); assert.equal(seeds.size, all);
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)), gap = (a, b) => contrast(rgb(a), rgb(b));
for (const h of Object.keys(HUES)) for (const d of [true, false]) {
  const T = theme(h, d);
  for (const [n, a, b, min] of [['title on sky', T.ink, hex(T.skyTop), 4.5], ['label on sky', T.soft, hex(T.skyTop), 3], ['text on glass', T.text, hex(T.panel), 7], ['label on glass', T.textSoft, hex(T.panel), 4.5], ['profit', T.up, hex(T.panel), 4.5], ['loss', T.down, hex(T.panel), 4.5], ['gain on sky', T.good, hex(T.skyLow), 3]])
    assert(gap(a, b) >= min, `${h} ${d ? 'dark' : 'light'}: ${n} is hard to read (${gap(a, b).toFixed(1)})`);
}
const now = Date.now(), p = { lane: 'main', symbol: 'X', opened_at: now - 9e5, entry_price: 1, peak_price: 1.2, qty: 30, cost_usd: 30, last_liq: 5e4, entry_mcap: 1e5 };
for (const dark of [true, false]) for (const kind of KINDS) {
  force({ kind, hue: 'blue', dark, seed: 5 }); const a = tradeCard('sell', p, { at: now, fill: 1.1, pnl: 3, reasonText: 'trailing stop' });
  assert(isJpeg(a) && a.length < 500e3, `${kind}: ${a.length}`); const im = readPicture(a, 9000); assert(im && im.w > 1000, kind);
}
force({ kind: 'peaks', hue: 'blue', dark: true, seed: 5 }); assert(isJpeg(sheet({ title: 'T', blocks: [{ text: 'x' }] })[0]));
});
