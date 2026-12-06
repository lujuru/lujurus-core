#!/bin/bash
# Pasted once into Oracle's "cloud-init script" box when the server is created. Installs the base and the auto-updater.
set -e
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y git curl ca-certificates gnupg debian-keyring debian-archive-keyring apt-transport-https netfilter-persistent
curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
apt-get install -y nodejs
curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt -o /etc/apt/sources.list.d/caddy-stable.list
apt-get update
apt-get install -y caddy
iptables -C INPUT -p tcp --dport 443 -j ACCEPT 2>/dev/null || iptables -I INPUT 1 -p tcp --dport 443 -j ACCEPT
iptables -C INPUT -p tcp --dport 80 -j ACCEPT 2>/dev/null || iptables -I INPUT 1 -p tcp --dport 80 -j ACCEPT
netfilter-persistent save
mkdir -p /etc/lujurus /srv/lujurus
touch /etc/lujurus/secrets.env
chmod 600 /etc/lujurus/secrets.env
git clone https://github.com/lujuru/lujurus-core /srv/lujurus/app
cat > /etc/systemd/system/lujurus-update.service <<'UNIT'
[Unit]
Description=Lujurus Core updater
[Service]
Type=oneshot
ExecStart=/bin/bash /srv/lujurus/app/deploy/update.sh
UNIT
cat > /etc/systemd/system/lujurus-update.timer <<'UNIT'
[Unit]
Description=Check for Lujurus Core updates every 2 minutes
[Timer]
OnBootSec=30s
OnUnitActiveSec=2min
[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload
systemctl enable --now lujurus-update.timer
