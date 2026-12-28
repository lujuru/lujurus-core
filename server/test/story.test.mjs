// The narrative, the wider checks behind the score, and the safety check for BNB, Base and Robinhood.
import test from 'node:test';
import assert from 'node:assert/strict';
import { isPrivate, siteText, xLink, headlines, behind, checked } from '../story.mjs';
import { goplusVerdict } from '../analyst.mjs';
import { turn } from '../scanner.mjs';
import { grade } from '../token-check.mjs';

test('strangers\' links can only reach public addresses', () => {
  for (const ip of ['127.0.0.1', '10.0.0.4', '169.254.169.254', '192.168.1.1', '172.20.0.1', '100.64.0.1', '0.0.0.0', '::1', 'fe80::1', 'fd00::1', '::ffff:10.0.0.1']) assert.ok(isPrivate(ip), ip);
  for (const ip of ['8.8.8.8', '172.15.0.1', '2606:4700::1111']) assert.ok(!isPrivate(ip), ip);
});
test('X links, website text and headlines are read correctly', () => {
  assert.deepEqual(xLink('https://x.com/dev/status/2081414045689852002?s=20'), { user: 'dev', id: '2081414045689852002' });
  assert.deepEqual(xLink('dev/status/2081414045689852002'), { user: 'dev', id: '2081414045689852002' }); assert.deepEqual(xLink('https://x.com/dev'), { user: 'dev', id: null });
  for (const bad of ['https://x.com/i/communities/123', 'https://evil.example/a', '', null]) assert.equal(xLink(bad), null, String(bad));
  assert.equal(siteText('<meta name="description" content="A cat&#39;s coin"><script>bad()</script><p>Hello <b>cats</b></p>'), "A cat's coin · Hello cats");
  const item = t => `<item><title>${t}</title><link>https://news.google.com/a</link><pubDate>Mon, 28 Dec 2026 10:00:00 GMT</pubDate></item>`;
  assert.deepEqual(headlines(['x', item('Skynet Price Today | Live'), item('1 SKYNET to SOL - Skynet to Solana Live Exchange Rate'), item('Skynet film returns to cinemas'), item('Skynet memecoin jumps after AI joke')].join(''), { name: 'Skynet' }).map(x => x.title), ['Skynet memecoin jumps after AI joke']);
});
test('the AI text loses any number that is not in the sources, and links', () => {
  const facts = JSON.stringify({ d: 'A cat coin started in 2026 with 7,245 followers' });
  assert.equal(checked('It is a cat coin from 2026. It has 9000 holders. See https://bad.example now, it copies the dog coin idea.', facts), 'It is a cat coin from 2026. See now, it copies the dog coin idea.');
  assert.equal(checked('UNKNOWN', facts), null); assert.equal(checked('', facts), null);
});
test('who is behind it: facts only, and a linked post is not proof', () => {
  const at = Date.now(), w = behind({ launched: at, creator: '12cQ8tQsQNT4mNkRxjdYbmftbNR2q1ayygjF9wKrx6Jz', launchpad: 'Pump.Fun', seen: { ads: { takeover: true }, solana: { made: 24755 } } }, { post: { by: 'dev', followers: 7245, at: at - 5 * 60e3 } }).join(' ');
  assert.match(w, /@dev \(7,245 followers\), posted 5 minutes before trading began\. That does not prove/); assert.match(w, /community takeover/); assert.match(w, /24,755 coins, so that is a launch service/);
});
const good = { is_honeypot: '0', cannot_sell_all: '0', is_open_source: '1', sell_tax: '0', buy_tax: '0', creator_percent: '0.001', holder_count: '900', owner_address: '0x' + '0'.repeat(40), holders: Array.from({ length: 10 }, (_, i) => ({ address: '0x' + String(i + 1).repeat(40).slice(0, 40), percent: '0.01', is_contract: 0, is_locked: 0 })), lp_holders: [{ address: '0x000000000000000000000000000000000000dead', percent: '1', is_locked: 0 }] };
test('Robinhood, BNB and Base coins get a real safety verdict', () => {
  assert.equal(goplusVerdict(good).state, 'clean'); assert.equal(goplusVerdict(good).lpLocked, 100); assert.equal(goplusVerdict(undefined).state, 'unknown'); assert.equal(goplusVerdict({ holder_count: '3' }).state, 'unknown');
  const owner = '0x' + 'ab'.repeat(20);
  for (const [x, why] of [[{ is_honeypot: '1' }, /cannot be sold/], [{ sell_tax: '0.2' }, /sell tax 20%/], [{ is_open_source: '0' }, /hidden/], [{ is_mintable: '1', owner_address: owner }, /print more/], [{ creator_percent: '0.3' }, /developer still holds 30%/], [{ holders: [{ address: owner, percent: '0.4' }] }, /one wallet holds 40%/]]) { const v = goplusVerdict({ ...good, ...x }); assert.equal(v.state, 'danger'); assert.match(v.detail, why); }
  assert.equal(goplusVerdict({ ...good, transfer_pausable: '1', owner_address: owner }).state, 'warnings'); assert.equal(goplusVerdict({ ...good, is_mintable: '1' }).state, 'clean', 'nobody left to print');
  assert.equal(goplusVerdict({ ...good, holders: [{ address: owner, percent: '0.4', is_contract: 1 }] }).biggest, null, 'pools are not people');
});
test('every chain gets its turn within the shared limit', () => {
  const last = {}, seen = {}, c = ['solana', 'bsc', 'base', 'robinhood']; let now = 1e12;
  for (let i = 0; i < 20; i++, now += 60e3) { const t = turn(last, c, 3 * 60e3, now); assert.ok(t.length <= 1); for (const x of t) seen[x] = (seen[x] || 0) + 1; }
  assert.ok(c.every(x => seen[x] >= 4), JSON.stringify(seen)); assert.deepEqual(turn({}, ['solana'], 1, now), ['solana']);
});
test('the score weighs evidence, and prices that did not load do not count against a coin', () => {
  const day = 86400, days = Array.from({ length: 30 }, (_, i) => [i * day, 1, 1, 1, 1, 100]);
  const r = { px: 1, liq: 3e5, lpLocked: 100, lockedAll: 100, launched: Date.now() - 200 * 864e5, buys: 900, sells: 900, vol24: 2e5, days, checks: [['Honeypot', 'Not flagged']], warnings: [], links: [{ label: 'Website', url: 'https://a.example' }, { label: 'twitter', url: 'https://x.com/a' }], assessment: { verdict: 'No major flags found', topOutside: 10, reasons: [] }, seen: { solana: { real: 60, verified: true } }, answered: { GeckoTerminal: true } };
  assert.equal(grade(r).score, 10); assert.equal(grade({ ...r, days: [], answered: { GeckoTerminal: false } }).score, 10);
  assert.ok(grade({ ...r, seen: { solana: { real: 5, verified: true } } }).score < 9.6); assert.ok(grade({ ...r, lockedAll: 30 }).score < 10); assert.ok(grade({ ...r, linked: { wallets: 6000, pct: 50 } }).take.some(x => /6,000 wallets/.test(x)));
  assert.ok(grade({ ...r, px: .1 }).take.some(x => /lost 90%/.test(x))); assert.ok(grade({ ...r, assessment: { ...r.assessment, verdict: 'Avoid · high risk', reasons: ['Honeypot: a test sale failed'] } }).score <= 2);
});
