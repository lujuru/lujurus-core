# Lujurus Core

Code for John's own server (Oracle Cloud Always Free: 4 Arm cores, 24 GB memory, 200 GB disk). Public on purpose: it holds code only. Messages, photos, keys, and secrets live on the server, never here.

- `deploy/cloud-init.sh` is pasted once when the server is created. It installs Node and Caddy, opens ports 80/443, and starts the updater.
- `deploy/update.sh` runs every 2 minutes, pulls `main`, and runs `deploy/apply.sh` when the code changed.
- `deploy/apply.sh` sets up the app user, the HTTPS address (`<ip>.sslip.io` through Caddy), and the `lujurus` service.
- `server/` is the app. Secrets go in `/etc/lujurus/secrets.env` on the server.
