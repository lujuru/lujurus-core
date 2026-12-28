import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-test-'));
const desk = await import('../desk.mjs'); desk.openDesk(dir);
const { settings, exitRules, kv, version, DEFAULTS } = desk;
const { decide } = await import('../manager.mjs');
const { wants } = await import('../risk.mjs');
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const MIN = 60e3;
// Plays a price path (one price every 10 minutes) through a lane's exit rules. Costs are left out.
function play(lane, prices) {
  const r = exitRules(lane, settings()), p = { entry_price: 1, stop_price: 1 - r.stopLossPct / 100, tp1_done: 0, opened_at: 0, peak_price: 1, entry_liq: 100 };
  let left = 1, back = 0;
  for (const [i, price] of prices.entries()) {
    const x = decide(p, price, 100, r, (i + 1) * 10 * MIN); p.peak_price = x.peak; p.stop_price = x.stop;
    if (!x.reason) continue;
    back += left * x.fraction * price; left *= 1 - x.fraction;
    if (x.fraction === 1) return { back, reason: x.reason };
    p.tp1_done = 1; p.stop_price = Math.max(p.stop_price, 1.02);
  }
  return { back: back + left * prices.at(-1), reason: null };
}
test('Runner is on by default, even with lanes saved before it existed, and leaves the strategy version alone', () => {
  const before = version(); kv.set('settings', { lanes: { main: true, early: false, momentum: true, random: true } });
  assert.equal(settings().lanes.runner, true); assert.equal(settings().lanes.early, false); assert.equal(version(), before);
  kv.set('settings', { lanes: { ...DEFAULTS.lanes, runner: false } }); assert.equal(settings().lanes.runner, false); kv.set('settings', {});
});
test('Runner wants exactly what Main wants', () => { for (const verdict of ['BUY', 'WATCH', 'REJECT']) assert.equal(wants('runner', { verdict }, {}, settings())[0], wants('main', { verdict }, {}, settings())[0]); });
test('the other lanes keep their exits', () => {
  assert.deepEqual(exitRules('main', settings()), settings());
  assert.equal(play('main', [0.84]).reason, 'STOP_LOSS'); assert.equal(play('main', Array(100).fill(1.05)).reason, null); assert.equal(play('main', Array(289).fill(1.05)).reason, 'TIME_STOP');
  assert.equal(play('main', [1.36, 1.01]).reason, 'TRAILING_STOP');
});
test('a coin that runs 20x with 30% dips pays Runner far more than Main', () => {
  const path = []; for (let v = 1; v < 20; v *= 1.5) path.push(v, v * 1.5, v * 1.5 * 0.72);
  path.push(20, 9);
  const main = play('main', path), run = play('runner', path);
  assert.ok(run.back > main.back * 3, `${run.back} against ${main.back}`);
});
test('Runner still cuts losers, and gives back less than a full loss after a good start', () => {
  assert.equal(play('runner', [0.84]).reason, 'STOP_LOSS');
  const x = play('runner', [1.6, 1.0]); assert.equal(x.reason, 'TRAILING_STOP');
  assert.equal(play('runner', Array(433).fill(1.05)).reason, 'TIME_STOP'); assert.equal(play('runner', Array(400).fill(1.05)).reason, null);
});
test('holding longer costs money on a small pop that fades', () => { assert.ok(play('main', [1.36, 1.2, 1.0, 0.8]).back > play('runner', [1.36, 1.2, 1.0, 0.8]).back); });
