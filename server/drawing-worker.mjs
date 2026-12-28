// The thread that draws. See drawing.mjs.
import { parentPort } from 'node:worker_threads';
import * as cards from './cards.mjs';
parentPort.on('message', ({ id, name, args }) => {
  try { parentPort.postMessage({ id, out: cards[name](...args) }); } catch (e) { parentPort.postMessage({ id, error: String(e?.message || e) }); }
});
