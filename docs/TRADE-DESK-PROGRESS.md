# Trade desk: progress checkpoint (resume here)

Paper trading only. Runs on John's Oracle server (lujurus-core), not Cloudflare.
John's own bot names are used: Bridge, Scanner, Analyst, Risk, Executor, Manager, Brain, Backup.

## Done (on branch claude/eloquent-rubin-raax9x, not yet on main)
- server/desk.mjs: shared desk DB (DATA/desk.sqlite), settings and limits, lanes (main, early, momentum, random),
  source budgets, paper fill simulation (fee, impact, slippage), feature buckets, lane equity and stats.
- server/scanner.mjs: DEX Screener boosts/profiles/takeovers, GeckoTerminal trending and new pools, pump.fun feeds;
  refreshes prices every minute and keeps its own price history.
- server/analyst.mjs: 7 steps (Scanner, Basics, Chart, Safety, Story, Memory, Decision), saved for replay.
  Safety on Solana uses the RugCheck full report (insiders, top 10 holders, mint/freeze); honeypot.is on BNB/Base.
- server/risk.mjs: lane rules, limits, cooldowns, daily loss stop, sizing; random lane matched to Main.
- server/executor.mjs: fills orders at fresh prices. server/manager.mjs: exits every 20 s plus equity snapshots.
- server/brain.mjs: 4-hour outcome tracking for every decision, learning weights, benching, lessons, missed/dodged.
- server/backup.mjs: hourly DB backup (keeps 24), 30-minute text reviews (DATA/desk-reviews), integrity check, tidy.
- server/bridge.mjs: /api/trader API (overview, positions, position/:id, decisions, decision/:id, pool, brain,
  equity, events, review, settings; POST settings, control start/stop/close/reset/forget). Starts all bots.
- server/main.mjs: startDesk wired; /api/trader routes behind X-Core-Key.

## Next
1. Local test run (DATA_DIR in scratchpad, CORE_KEY=testkey…, PORT=18080) and fix bugs.
2. HQ: proxy /api/trader/* in claude-hq/src/worker.js (same as bots(); POST needs an Origin check).
3. HQ: public/trader.js, a Trader tab with sub-tabs Overview, Positions, Trades, Scanner (pool plus decision
   replay), Brain, Settings, Log. Same look as bots.js and the HQ tokens. Reuse live-chart.js for positions.
   Add a nav entry, RENDER, afterRender and a script tag in index.html. Bots tab feed: render trade/signal/lesson items.
4. Push main for both repos; verify the deploy.
5. Later: optional Discord alerts; HQ market radar from Scanner data (John wants HQ to evolve with it).
