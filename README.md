# Lujurus Core

Code for John's own server (Oracle Cloud Always Free: 4 Arm cores, 24 GB memory, 200 GB disk). Public on purpose: it holds code only. Messages, photos, keys, and secrets live on the server, never here.

- `deploy/cloud-init.sh` is pasted once when the server is created. It installs Node and Caddy, opens ports 80/443, and starts the updater.
- `deploy/update.sh` runs every 2 minutes, pulls `main`, and runs `deploy/apply.sh` when the code changed.
- `deploy/apply.sh` sets up the app user, the HTTPS address (`<ip>.sslip.io` through Caddy), and the `lujurus` service.
- `server/` is the app. Secrets go in `/etc/lujurus/secrets.env` on the server.

## Discord archive (server side)
- `server/main.mjs` runs the Discord collector 24/7 and answers HQ's `/api/d/*` requests. HQ on Cloudflare checks the password and GitHub sign-in first, then forwards with the shared `CORE_KEY`. Without the key the server shows nothing private.
- `server/discord.mjs` is generated from `claude-hq/src/discord.js` by `tools/sync-discord.sh`. Edit the original, then re-run the script.
- `server/do-shim.mjs` stands in for Cloudflare Durable Objects: one SQLite file per object in `/srv/lujurus/data/objects`, alarms survive restarts.
- Secrets live only on the server, in `/etc/lujurus/secrets.env`: `DISCORD_TOKEN`, `CORE_KEY`. After a token reset, John pastes the new one in HQ (Trade bot > Settings); `server/token.mjs` checks it and keeps it in the data folder.
- Private chapter headlines and findings go in `/srv/lujurus/data/story.json` and `findings.json`, never in this repo.

## Discord channels
- `server/channels.mjs` makes categories and channels, and moves channels, with the bot's own token. Add a job to `JOBS` and push; the server runs it once within about 3 minutes. The bot's role needs Manage Channels.
- Each coin has one post per channel. Later news changes that post in place (`send` in `server/alerts.mjs`), so nothing is posted twice.
- `green` gets every coin in profit, every trade closed with a profit, and all open positions once an hour; the new list replaces the last one (`server/wins.mjs`).
- `conviction` (once called wins) holds only conviction plays, winning or losing: the buy, with a ping and once per coin, then money added, profit taken and the sale. A normal or random buy that proves itself later (`provenItself` in `server/conviction.mjs`) is moved over with a ping that says so. Every trade card goes to `activity` (the alert channel, once called hq). Reports, notices and the daily card go to `logs`.
- `green` holds only coins in profit (`greenRound` in `server/alerts.mjs`): a card the moment a coin goes into profit, at each step up, when profit is taken and when it closes with a profit. No pings.
- Only conviction buys ping the server's owner (`buyPing` in `server/alerts.mjs`). Nothing else does.
- New channels copy the alert channel's permissions.
- It never deletes or renames. If a job cannot finish, it says why once in the alert channel and keeps trying.

## Discord commands
- `server/commands.mjs` answers slash commands. `/positions` shows open paper positions with the same numbers as HQ, and "Why it bought" shows the Analyst's full reasoning.
- `/bots` shows what each trade bot is doing. `/coin` shows what the bot decided about a coin, from its address. It also shows why it is or is not buying (`server/buying.mjs`).
- Without a trade, `updateCard` in `server/buying.mjs` posts to `logs` every 30 minutes, without a ping: how many coins it looked at, the closest ones and why not, and open positions.
- `/sold` shows what coins did after the desk sold them (`server/aftermath.mjs`). It reads 15-minute prices for 7 days after each sale and replays the same buys under other selling rules. It changes no setting. One report is posted in HQ chat when the first pass is done.
- `/research` is HQ's Token research page: paste an address, pick a network or let it find one. `server/token-check.mjs` is a copy of HQ's `public/token-check.js`; after changing that file, run `tools/sync-research.sh /path/to/claude-hq`. HQ's page asks this server first (`GET /api/inspect`, needs the shared key), so both show the same check and score.
- `server/story.mjs` finds a coin's narrative: its description, website, linked X post and profile (FxTwitter), and Google News. HQ's `POST /api/story` (shared key) writes it up with Cloudflare's free AI, at most 40 a day; otherwise the coin's own words are shown. Pages chosen by strangers are only read over https from public addresses.
- The trade bot's safety check: RugCheck and the chain itself for Solana; GoPlus for BNB, Base and Robinhood; honeypot.is as well for BNB and Base.
- Answers are public pictures drawn by `server/cards.mjs`: a glass panel over a landscape, after John's two sample cards. `server/scene.mjs` paints a new one each time, `server/places.mjs` holds the places (space, a mountain lake, and one or more per show he likes, never characters), and `server/palettes.mjs` holds their colors: two or three hand-picked moods per place, mostly dark with a few soft bright ones. Never one tint over a whole picture. The same shuffled deck also holds John's 50 painted scenes (`server/assets/art`, one file each, handled by `server/art.mjs`): they fill the whole card, with glass at 44% on profit and loss cards only, his choice; logs, research and every other card keep the nearly solid panel. To add or remove one, add or delete its file and change the count in `art.test.mjs`. The bar Discord draws beside a picture takes its color from that picture. `server/drawing.mjs` draws in a separate thread, so a command is answered in time; while it is on, card functions return an order, not a picture, so pass their result to `drawn()` and never spread, slice or measure it. Only the server owner can use the trade bot commands. Anyone can use `/research` and "Copy address", which answers privately with only the address so it can be long-pressed on a phone.
- Discord calls `https://<host>/discord/interactions`. Each call must carry Discord's signature, and only the server's owner gets an answer. Commands only read.
- On start the server saves that address on the bot and adds the commands. To add one, extend `COMMANDS` and `answer`.

## The trade bot
- One bot with one pot of paper money since Dec 31. Before that six parts ("lanes") traded side by side. `oneBot` in `server/desk.mjs` joined them once, after saving `desk-before-one-bot.sqlite` in the data folder. `was_lane` says which part made an older trade; everything is stored under the id `main`.
- `server/study.mjs` looks every judged coin up again a day or more later (for 21 days), learns per chain which traits held up, and tests that on coins it has not seen before it may add points. It also replays each coin with several ways of selling. Each first result is posted once.
- `server/debrief.mjs` is the trade diary: why it bought, what happened, what it could have known, how often that went wrong
  before, and what changes. Saved in the `debriefs` table, posted to `logs`, shown on HQ's Brain tab. A weekly card sums it up.
  Scores move only through patterns over many coins, never one trade. `learnStops` turns a warning sign into "do not buy"
  when it lost in both halves of the trades and did worse than coins without it (at most 3 rules, rechecked every 30 minutes).
- `server/posts.mjs` keeps every card the bot posts in Discord by itself, with its full text. HQ's Log page shows the same feed.
- `unproven` in `server/analyst.mjs`: outside Solana, a coin with no holder data is not bought, and one without a proven
  liquidity lock must be a day old with 300 holders and $50k in the pool. Coins named after company stocks are refused.
- `wants` in `server/risk.mjs` decides what to buy: a BUY from the Analyst, or a coin up to 10 points under the score that is both early and moving. One buy per coin, ever (`check`).
- `exitRules` in `server/desk.mjs`: every trade uses the exit settings (half sold at the target, the rest 35% under the peak). A conviction play sells a quarter at +100% instead.
- `server/hold.mjs` judges every open coin every 5 minutes on pool, buyers, activity, safety and story, never on price. Strong coins (only kinds that held up before on their chain) skip the "went nowhere" limit, with the same stop loss; weak ones are sold once they lose money. It also turns the bot's own closed trades into score points (after 20 coins, at most 8 either way).
- No coin is too old. Past `maxAgeHours` it must be waking up (`wakingUp` in `server/desk.mjs`: a jump, or hours of building), and then it may be bought.
- `server/life.mjs` counts 8 signs of life. Every coin needs 4, a blank one 6, and one under an hour old 7, with holders, a lock and a clean developer always among them.
- `server/drawing.mjs` draws cards in a separate thread, right before they are sent, so a picture never holds up a command (Discord allows 3 seconds).
- `server/conviction.mjs`: conviction buys (around $250, from about $190 to $375 by how strong the coin looks) and adding $30, or 30% of the first buy for a conviction play, at each +15%, at most 3 times and before profit is taken. Every fact must check out or it is a normal buy. The stop rises with each add, so the planned loss stays near what the first buy risked. At most $700, 25% of the balance, or 1% of the pool per coin. A best guess: no result proves it yet.
- `server/test/together.test.mjs` runs every bot, HQ's data, the Discord cards and the commands on one made-up market.
