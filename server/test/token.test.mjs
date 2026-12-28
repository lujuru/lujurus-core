// Replacing the bot token from HQ: only a working token of the same bot, kept private, and secrets.env still wins later.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadToken, replaceToken } from '../token.mjs';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'token-test-')), real = globalThis.fetch, file = path.join(dir, 'bot-token.json');
test.after(() => { globalThis.fetch = real; delete process.env.DISCORD_TOKEN; fs.rmSync(dir, { recursive: true, force: true }); });
const make = (id, end) => [Buffer.from(id).toString('base64').replace(/=+$/, ''), 'AAAAAA', end.repeat(38)].join('.');
test('bot token replacement', async () => {
  const ID = '157898446315560141', old = make(ID, 'a'), fresh = make(ID, 'b'); let restarts = 0; const go = () => restarts++;
  assert.match((await replaceToken(fresh, go)).error, /still starting/);
  process.env.DISCORD_TOKEN = old; loadToken(dir); assert.equal(process.env.DISCORD_TOKEN, old);
  assert.match((await replaceToken('hello', go)).error, /does not look like/);
  const reply = (status, body) => { globalThis.fetch = async () => Response.json(body, { status }); };
  reply(401, {}); assert.match((await replaceToken(fresh, go)).error, /refused/);
  reply(200, { bot: true, id: '999999999999999999' }); assert.match((await replaceToken(fresh, go)).error, /different bot/);
  globalThis.fetch = async () => { throw new Error('down'); }; assert.match((await replaceToken(fresh, go)).error, /did not answer/);
  assert.equal(restarts, 0); assert.ok(!fs.existsSync(file));
  reply(200, { bot: true, id: ID }); const r = await replaceToken(' Bot ' + fresh, go); assert.deepEqual(r, { ok: true }); assert.equal(restarts, 1);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  loadToken(dir); assert.equal(process.env.DISCORD_TOKEN, fresh);
  const later = make(ID, 'c'); process.env.DISCORD_TOKEN = later; loadToken(dir); assert.equal(process.env.DISCORD_TOKEN, later, 'a newer secrets.env wins');
});
