// The thread that draws. See drawing.mjs.
import { parentPort } from 'node:worker_threads';
import * as cards from './cards.mjs';
const pack = x => { const out = [x].flat(); return { out, bars: out.map(cards.barOf) }; };
parentPort.on('message', ({ id, name, args }) => {
  try { parentPort.postMessage({ id, ...pack(cards[name](...args)) }); } catch (e) { parentPort.postMessage({ id, error: String(e?.message || e) }); }
});
