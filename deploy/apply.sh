#!/bin/bash
# Applies the current code: app user, dependencies, web server config, and the app service.
set -euo pipefail
APP=/srv/lujurus/app
DATA=/srv/lujurus/data
id lujurus >/dev/null 2>&1 || useradd --system --home /srv/lujurus --shell /usr/sbin/nologin lujurus
mkdir -p "$DATA"

# Small servers (1 GB memory) get a 2 GB swap file as a safety cushion
if [ ! -f /swapfile ] && [ "$(free -m | awk '/Mem:/{print $2}')" -lt 4000 ]; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile && echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi
chown -R lujurus:lujurus "$DATA"

# Dependencies for the app, if it declares any
if [ -f "$APP/server/package.json" ]; then
  cd "$APP/server" && npm ci --omit=dev --no-audit --no-fund >/dev/null 2>&1 || npm install --omit=dev --no-audit --no-fund >/dev/null
fi

# Web ports open above Oracle's default "reject everything else" rule (self-heals on every deploy)
for P in 80 443; do iptables -C INPUT -p tcp --dport $P -j ACCEPT 2>/dev/null || iptables -I INPUT 1 -p tcp --dport $P -j ACCEPT; done
netfilter-persistent save >/dev/null 2>&1 || true

# Public address: <ip-with-dashes>.sslip.io gives a free hostname, so Caddy can get a real HTTPS certificate
IP=$(curl -s -m 10 https://api.ipify.org || curl -s -m 10 https://ifconfig.me)
HOST="${IP//./-}.sslip.io"
echo "$HOST" > /srv/lujurus/hostname
cat > /etc/caddy/Caddyfile <<CADDY
$HOST {
  encode zstd gzip
  reverse_proxy 127.0.0.1:8080
  header {
    Strict-Transport-Security "max-age=31536000"
    X-Content-Type-Options nosniff
    Referrer-Policy no-referrer
    X-Robots-Tag "noindex, nofollow"
  }
}
CADDY
systemctl reload caddy || systemctl restart caddy

# The app itself
install -m 644 "$APP/deploy/lujurus.service" /etc/systemd/system/lujurus.service
systemctl daemon-reload
systemctl enable lujurus >/dev/null 2>&1
systemctl restart lujurus
