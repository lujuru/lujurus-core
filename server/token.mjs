// The bot token when John replaces it from HQ (Trade bot > Settings). Discord switches the old token off the moment a new
// one is made, and /etc/lujurus/secrets.env can only be changed on the server itself. The new one is kept in the data folder,
// readable by this app alone. It is never logged, shown, or sent anywhere except to Discord.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const FILE = 'bot-token.json', mark = t => crypto.createHash('sha256').update(String(t || '')).digest('hex');
let dir = null, original = '';
// Call before anything reads DISCORD_TOKEN. A token changed later in secrets.env wins over the saved one.
export function loadToken(dataDir) {
  dir = dataDir; original = process.env.DISCORD_TOKEN || '';
  try { const x = JSON.parse(fs.readFileSync(path.join(dir, FILE), 'utf8')); if (x.token && x.replaces === mark(original)) process.env.DISCORD_TOKEN = x.token; } catch { /* none saved */ }
}
const botId = t => { try { const id = Buffer.from(String(t).split('.')[0], 'base64').toString(); return /^\d{15,25}$/.test(id) ? id : null; } catch { return null; } };
// Only a working token of the same bot is accepted. The app then restarts, so every bot picks it up.
export async function replaceToken(input, restart = () => setTimeout(() => process.exit(0), 800)) {
  const token = String(input || '').trim().replace(/^Bot\s+/i, '');
  if (!dir) return { error: 'The server is still starting. Try again in a minute.' };
  if (!/^[\w-]{20,40}\.[\w-]{4,10}\.[\w-]{20,60}$/.test(token)) return { error: 'That does not look like a bot token. In the Discord developer portal it is on the Bot page, under Token.' };
  const mine = botId(original) || botId(process.env.DISCORD_TOKEN);
  let r, me;
  try { r = await fetch('https://discord.com/api/v10/users/@me', { headers: { Authorization: 'Bot ' + token, 'User-Agent': 'DiscordBot (https://github.com/lujuru/lujurus-core, 1.0)' }, signal: AbortSignal.timeout(10000) }); me = await r.json(); }
  catch { return { error: 'Discord did not answer. Try again in a minute.' }; }
  if (r.status === 401) return { error: 'Discord refused this token. It may be an older one: only the newest works.' };
  if (!r.ok || !me.bot) return { error: 'Discord could not check this token. Try again in a minute.' };
  if (mine && me.id !== mine) return { error: 'This token belongs to a different bot.' };
  const file = path.join(dir, FILE), tmp = file + '.new';
  fs.writeFileSync(tmp, JSON.stringify({ token, replaces: mark(original), at: Date.now() }), { mode: 0o600 }); fs.renameSync(tmp, file);
  restart();
  return { ok: true };
}
