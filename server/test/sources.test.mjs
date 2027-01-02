// Jan 2: what the outside sources really answer, so a false "scam", a test that never ran or a busy source cannot pass for a verdict again.
import test from 'node:test';
import assert from 'node:assert/strict';
import { sellVerdict, settleSale, hot, queue } from '../analyst.mjs';
import { gapFor } from '../desk.mjs';
const ok = { simulationSuccess: true, honeypotResult: { isHoneypot: false }, simulationResult: { buyTax: 0, sellTax: 0 } };
const doubt = { simulationSuccess: true, honeypotResult: { isHoneypot: true, honeypotReason: 'HONEYPOT DETECTED' }, simulationResult: { buyTax: 0, sellTax: 0 }, holderAnalysis: { holders: '6433', successful: '6390', failed: '43', siphoned: '0', highestTax: 0 } };
test('a sell test that could not run is unknown, never clean', () => {
  assert.equal(sellVerdict(null).state, 'unknown'); assert.equal(sellVerdict({ simulationSuccess: false }).state, 'unknown'); assert.equal(sellVerdict({}).state, 'unknown');
  assert.equal(sellVerdict(ok).state, 'clean'); assert.equal(sellVerdict({ ...ok, simulationResult: { buyTax: 1, sellTax: 30 } }).state, 'danger');
});
test('a "honeypot" that thousands can sell is a warning only when GoPlus agrees; real traps stay a no', () => {
  const d = sellVerdict(doubt), go = state => ({ source: 'GoPlus', state }); assert.equal(d.state, 'disputed');
  assert.equal(settleSale([go('clean'), d])[1].state, 'warnings'); assert.equal(settleSale([d])[0].state, 'danger'); assert.equal(settleSale([go('danger'), d])[1].state, 'danger');
  const h = x => ({ ...doubt, holderAnalysis: { ...doubt.holderAnalysis, ...x } });
  for (const bad of [{ ...doubt, holderAnalysis: null }, h({ successful: '60', failed: '0' }), h({ failed: '900' }), h({ siphoned: '4' }), h({ siphoned: undefined }), h({ highestTax: 90 }), { ...doubt, simulationSuccess: false }, { ...doubt, simulationResult: null }, { ...doubt, honeypotResult: { isHoneypot: true, honeypotReason: 'execution reverted: STF' } }]) assert.equal(sellVerdict(bad).state, 'danger', JSON.stringify(bad));
});
test('coins that move get every other place, and the others still get their turn', () => {
  const up = { tx: { h1: { buys: 60, sells: 30 } }, pc: { h1: 20, m5: 2 }, vol: { h1: 9000, h6: 12000 } }; assert.equal(hot(up), true); assert.equal(hot({}), false); assert.equal(hot({ ...up, pc: { h1: -5, m5: 1 } }), false);
  const row = (k, d) => ({ key: k, data: JSON.stringify(d) });
  assert.deepEqual(queue([row('a', {}), row('b', {}), row('c', up), row('d', up), row('e', {})]).map(r => r.key), ['c', 'a', 'd', 'b', 'e']);
});
test('GeckoTerminal is asked one thing at a time', () => {
  const t = 1e12; assert.equal(gapFor('gecko', true, t), 0); assert.equal(gapFor('gecko', false, t + 100), null, 'a chart does not wait'); assert.equal(gapFor('gecko', true, t + 500), 6000); assert.equal(gapFor('gecko', true, t + 1000), 12000); assert.equal(gapFor('dex', false, t), 0);
  assert.equal(gapFor('gecko', false, t + 60e3), 0);
});
