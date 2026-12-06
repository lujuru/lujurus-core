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
- Secrets live only in `/etc/lujurus/secrets.env` on the server: `DISCORD_TOKEN`, `CORE_KEY`.
- Private chapter headlines and findings go in `/srv/lujurus/data/story.json` and `findings.json`, never in this repo.
