#!/bin/bash
# Runs every 2 minutes on the server (systemd timer). Pulls the latest code and applies it when it changed.
set -euo pipefail
APP=/srv/lujurus/app
cd "$APP"
git fetch -q origin main
git reset -q --hard origin/main
NEW=$(git rev-parse HEAD)
if [ "$(cat /srv/lujurus/.deployed 2>/dev/null || true)" != "$NEW" ]; then
  bash "$APP/deploy/apply.sh"
  echo "$NEW" > /srv/lujurus/.deployed
  echo "$(date -u +%FT%TZ) deployed $NEW" >> /srv/lujurus/deploy.log
fi
