// Draws cards in a separate thread. A card takes half a second or more, and Discord gives a command only 3 seconds to answer,
// so the desk itself never waits for a picture. While this is on, a card function in cards.mjs returns an order for a card
// ({ later, args }), and drawn() turns orders into pictures right before they are sent.
import { Worker } from 'node:worker_threads';
import * as cards from './cards.mjs';

let worker = null, id = 0; const waiting = new Map();
const TIMEOUT = 45e3;
export const drawInBackground = (on = true) => cards.setLater(on);
function start() {
  worker = new Worker(new URL('./drawing-worker.mjs', import.meta.url));
  const w = worker, lost = e => { if (worker === w) worker = null; for (const [k, x] of waiting) if (x.w === w) { waiting.delete(k); x.no(e instanceof Error ? e : new Error('the drawing thread stopped')); } };
  w.on('message', m => { const x = waiting.get(m.id); if (!x) return; waiting.delete(m.id); m.error ? x.no(new Error(m.error)) : x.ok(m.out.map((b, k) => cards.setBar(Buffer.from(b), m.bars[k]))); });
  w.on('error', lost); w.on('exit', lost); w.unref();   // after the listeners, which would hold the program open again
}
const ask = o => new Promise((ok, no) => {
  if (!worker) start();
  const k = ++id, t = setTimeout(() => { waiting.delete(k); no(new Error('drawing took too long')); }, TIMEOUT);
  waiting.set(k, { w: worker, ok: x => { clearTimeout(t); ok(x); }, no: e => { clearTimeout(t); no(e); } });
  try { worker.postMessage({ id: k, name: o.later, args: o.args }); } catch (e) { waiting.delete(k); clearTimeout(t); no(e); }
});
// Pictures and orders in, pictures out, in the same sequence. If the thread fails, the card is drawn here instead.
export async function drawn(files) {
  const out = [];
  for (const f of [files || []].flat(4).filter(Boolean)) {
    if (!f.later) { out.push(f); continue; }
    try { out.push(...await ask(f)); } catch (e) { console.error('drawing thread:', e.message); out.push(...[cards.now(f.later, f.args)].flat()); }
  }
  return out;
}
