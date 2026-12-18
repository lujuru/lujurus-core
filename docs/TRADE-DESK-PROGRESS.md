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

## Also done
- Local end-to-end test passed (Scanner → Analyst → decisions; seeded demo trades for UI screenshots).
- HQ: /api/trader proxy in claude-hq/src/worker.js (Origin check on POST); public/trader.js Trader tab
  (Overview, Positions with live charts, Trades, Scanner with decision replay, Brain, Settings, Log),
  styled for the light studio theme; nav, RENDER, afterRender and script tag added in index.html;
  the Bots tab feed renders trade/signal/lesson/scanner/risk items.

## Next
1. After deploy: check /trader live; watch the first real decisions; tune thresholds from the Brain tab.
2. Later: optional Discord alerts; HQ market radar from Scanner data (John wants HQ to evolve with it).

## 2026-12-18 checkpoint
- Discord alerts live in server/alerts.mjs (Bridge starts it). Channel 1583180536955015351, existing bot via DISCORD_TOKEN.
  Messages are image embeds only: ▸ title linked to DEX Screener, CA in a copy box, Chart/Solscan/pump.fun link buttons. No HQ links or name.
- Everything on the desk uses Eastern time (desk.mjs etDayStart/etDay/etStamp). The daily card goes out at an Eastern hour (default 20).
- HQ: "Trade bot" in the top nav; the Overview shows a live pipeline; Settings → Discord alerts has a test button.
- Expected refusals (Reddit 403, pump.fun 404/403) rest quietly instead of showing errors. Old errors clear after a good round.
- HQ sign-in now clears the read-only share cookie.
