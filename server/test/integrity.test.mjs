import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDesk, db, kv, etDayStart, settings, saveSettings, version, pairs } from '../desk.mjs';
import { check, startRisk } from '../risk.mjs';
import { settle } from '../executor.mjs';
import { track, relearn } from '../brain.mjs';
import { orderFlow } from '../bridge.mjs';
import { freshSample } from '../analyst.mjs';
import { audit } from '../audit.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'paper-check-'));
openDesk(dir);
startRisk();
const real = globalThis.fetch;
test.afterEach(() => { globalThis.fetch = real; });
test.after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
test.beforeEach(() => {
  for (const t of ['kv','events','decisions','orders','fills','positions']) db.exec('DELETE FROM ' + t);
});
const decision = (token='A', age=0) => db.prepare(`INSERT INTO decisions
  (at,chain,token,pair,price,features,version,verdict,symbol) VALUES (?,'solana',?,'Pool',1,'{}',?,'WATCH',?)`).run(Date.now()-age,token,version(),token).lastInsertRowid;
function order(token='A', age=0) {
  const id = db.prepare(`INSERT INTO orders (at,lane,side,chain,token,pair,usd,decision_id,symbol,reason)
    VALUES (?,'main','buy','solana',?,'Pool',40,?,?,'test')`).run(Date.now(),token,decision(token,age),token).lastInsertRowid;
  return db.prepare('SELECT * FROM orders WHERE id=?').get(id);
}
const quote = (address,pairAddress,priceUsd) => ({baseToken:{address},pairAddress,priceUsd});
const mock = list => { globalThis.fetch = async () => Response.json(list); };

test('never substitutes a different pool, token case on Solana or invalid price', async () => {
  mock([quote('A','Other',3),quote('a','Pool',55),quote('A','Pool','Infinity'),quote('A','Pool',0)]);
  assert.equal((await pairs('solana',['A'],null,{A:'Pool'})).size,0);
  mock([quote('A','Pool',2),quote('A','Other',3)]);
  assert.equal((await pairs('solana',['A'],null,{A:'Pool'})).get('A').priceUsd,2);
  assert.equal((await pairs('base',['a'],null,{a:'pool'})).get('a').priceUsd,2);
});
test('scan timestamps must be recent and price positive', () => {
  assert.equal(freshSample('[[1,2]]',180002),false);
  assert.equal(freshSample('[[1,2]]',180001),true);
  assert.equal(freshSample('[[1,0]]',2),false);
  assert.equal(freshSample('bad'),false);
});
test('midnight follows Eastern daylight transitions', () => {
  assert.equal(etDayStart(Date.parse('2026-03-08T20:00Z')),Date.parse('2026-03-08T05:00Z'));
  assert.equal(etDayStart(Date.parse('2026-11-01T20:00Z')),Date.parse('2026-11-01T04:00Z'));
});
test('pending orders reserve both cash and slots', () => {
  saveSettings({maxOpen:1}); order();
  const b={chain:'solana',token:'B'};
  assert.equal(check('main',b,settings())[0],false);
  saveSettings({maxOpen:10});
  db.exec('UPDATE orders SET usd=999');
  assert.match(check('main',b,settings())[1],/cash/);
});
test('daily stop survives recovery until Eastern midnight', () => {
  db.exec("INSERT INTO positions (lane,status,remaining,last_price,cost_usd,proceeds_usd) VALUES ('main','open',1,1,200,0)");
  const b={chain:'solana',token:'B'};
  assert.match(check('main',b,settings())[1],/daily/);
  db.exec('UPDATE positions SET last_price=250');
  assert.match(check('main',b,settings())[1],/daily/);
  kv.set('daystop-main',etDayStart()-86400000);
  assert.equal(check('main',b,settings())[0],true);
});
test('recheck paused desk, current settings, age and pool liquidity at fill', () => {
  const a=order(); kv.set('running',false);
  assert.equal(settle(a,1,50000),false); kv.set('running',true);
  assert.equal(settle(a,1,100),false);
  assert.equal(settle(order('B',190000),1,50000),false);
  const c=order('C'); saveSettings({lanes:{main:false}});
  assert.equal(settle(c,1,50000),false);
  assert.equal(orderFlow(0).reasons.length,3);
});
test('atomic fill, no duplicate, distinguish buy and sell fills and blocked signals', () => {
  const a=order();
  db.exec("CREATE TRIGGER fail_fill BEFORE INSERT ON fills BEGIN SELECT RAISE(ABORT, 'test rollback'); END");
  assert.throws(()=>settle(a,1,50000),/rollback/);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM positions').get().n,0);
  db.exec('DROP TRIGGER fail_fill');
  assert.equal(settle(a,1,50000),true);
  assert.equal(settle(a,1,50000),false);
  db.prepare('UPDATE decisions SET lanes=?').run(JSON.stringify({early:'refused: daily loss limit reached'}));
  db.exec("INSERT INTO fills (at,side) VALUES (1,'sell'),(1,'sell')");
  const f=orderFlow(0);
  assert.deepEqual([f.buyOrders,f.buys,f.sells,f.fills,f.blocked[0].n],[1,1,2,3,1]);
});
test('network failure is not a loss, missing pool preserves first hit', async () => {
  decision(); db.exec('UPDATE decisions SET label=1, misses=29');
  globalThis.fetch=async()=>{throw new Error('offline')};
  await track();
  assert.equal(db.prepare('SELECT misses FROM decisions').get().misses,29);
  mock([]); await track();
  assert.equal(db.prepare('SELECT label FROM decisions').get().label,1);
  assert.equal(relearn().samples,0);
});
test('extreme observations do not corrupt missed winners or training and history stays intact', async () => {
  decision('A'); mock([quote('A','Pool',2e7)]); await track();
  assert.equal(db.prepare('SELECT peak_4h FROM decisions').get().peak_4h,null);
  db.exec('UPDATE decisions SET peak_4h=20000000,label=1,done=1');
  decision('B'); db.exec("UPDATE decisions SET peak_4h=2,label=1,done=1 WHERE token='B'");
  const b=relearn();
  assert.equal(b.samples,1); assert.equal(b.missed.length,1);
  assert.equal(audit().missed[0].symbol,'B');
  assert.equal(db.prepare('SELECT MAX(peak_4h) n FROM decisions').get().n,2e7);
});
test('late observations cannot backfill short horizons', async () => {
  decision('A',4*3600000); mock([quote('A','Pool',1.2)]); await track();
  const r=db.prepare('SELECT * FROM decisions').get();
  assert.equal(r.out_15m,null); assert.equal(r.out_1h,null); assert.equal(r.label,2);
});

import { sizeFor, history } from '../sizing.mjs';
import { eventFill } from '../alerts.mjs';
function seed(n, net, setup='climb', offset=0, s=settings()) {
  const insert=db.prepare(`INSERT INTO positions
    (chain,token,version,lane,status,opened_at,closed_at,setup,score,cost_usd,pnl_usd,exit_reason)
    VALUES ('solana',?,?,'main','closed',?,?,?,72,100,?,'STOP_LOSS')`);
  for(let i=0;i<n;i++) insert.run('coin'+(offset+i),version(s),Date.now()-60000,Date.now()-30000,setup,net*100);
}
const size=(s=settings(),equity=1000,cash=1000,liq=100000,lane='main') =>
  sizeFor(lane,{at:Date.now(),setup:'climb',score:74},s,equity,cash,liq)[0];

test('adaptive learning needs distinct closed assets and a matching cohort', () => {
  seed(11,0.4); seed(19,0.4,'breakout',11); seed(12,0.4);
  assert.equal(history('main',settings(),Date.now()).length,30);
  // Replace all repeats with an unambiguous smaller cohort.
  db.exec("UPDATE positions SET setup='breakout' WHERE token='coin11'");
  assert.equal(size(),40);
  seed(1,0.4,'climb',31);
  assert.ok(size()>40);
  assert.equal(size(settings(),1000,1000,100000,'random'),40);
  assert.equal(size({...settings(),learning:false}),40);
  assert.equal(size({...settings(),adaptiveSizing:false}),40);
});
test('strong outcomes scale up only within dollar, cash and liquidity caps', () => {
  const s=saveSettings({maxPositionUsd:1000,positionPct:10}).settings;
  assert.equal(s.maxPositionUsd,250);
  seed(30,0.5);
  assert.equal(size(s,2000),250);
  assert.equal(size(s,2000,51),51);
  assert.equal(size(s,2000,1000,8500),85);
  assert.equal(size(s,2000,0.8),0.8);
  assert.equal(saveSettings({maxPositionUsd:1}).settings.maxPositionUsd,1);
  assert.equal(size(),1);
});
test('weak results scale down and estimated exits or future closes cannot train', () => {
  seed(30,-0.2);
  assert.ok(size()<40);
  db.exec("UPDATE positions SET exit_reason='DATA_LOST' WHERE token='coin1'");
  assert.equal(size(),40);
  db.exec('UPDATE positions SET closed_at=closed_at+600000');
  assert.equal(history('main',settings(),Date.now()).length,0);
});
test('one exceptional winner cannot cause a size increase', () => {
  seed(29,0); seed(1,500,'climb',30);
  assert.ok(size()<=40);
});
test('queued partial notifications use the fill at event time', () => {
  const fills=[{at:1,side:'buy'},{at:2,side:'sell'},{at:4,side:'sell'}];
  assert.equal(eventFill(fills,'partial',3).at,2);
  assert.equal(eventFill(fills,'sell',4).at,4);
});
test('entry impact is not reported as a late signal and quotes cannot force early stale exits', () => {
  const a=order();
  assert.equal(settle(a,1,10000),true);
  db.exec('UPDATE positions SET entry_price=1.1');
  assert.equal(audit().late.length,0);
  const id=db.prepare("INSERT INTO orders (at,side,position_id,tries,fraction,reason) SELECT ?, 'sell',id,20,1,'STOP_LOSS' FROM positions").run(Date.now()).lastInsertRowid;
  const sell=db.prepare('SELECT * FROM orders WHERE id=?').get(id);
  assert.equal(settle(sell,null,null),false);
  assert.equal(settle(sell,0.8,20000),true);
});

test('executor enforces learned sizing on a real queued paper order', () => {
  seed(30,-0.2);
  // Historical losses are spread over earlier days, with matching returned cash.
  db.exec("UPDATE positions SET opened_at=opened_at-172800000, closed_at=closed_at-172800000, proceeds_usd=cost_usd+pnl_usd");
  const a=order('new');
  db.prepare("UPDATE decisions SET setup='climb',score=74 WHERE id=?").run(a.decision_id);
  assert.equal(settle(a,1,50000),true);
  const pos=db.prepare("SELECT cost_usd FROM positions WHERE token='new'").get();
  assert.ok(pos.cost_usd >= 1 && pos.cost_usd < 40);
  assert.equal(db.prepare('SELECT usd FROM fills').get().usd,pos.cost_usd);
});
