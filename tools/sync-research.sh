#!/bin/bash
# Copies HQ's token check, so /research in Discord uses the same checks and score as HQ's Token research page.
# Usage: tools/sync-research.sh /path/to/claude-hq
set -euo pipefail
SRC="${1:?path to claude-hq}/public/token-check.js"
OUT="$(dirname "$0")/../server/token-check.mjs"
{ echo "// Generated from claude-hq/public/token-check.js by tools/sync-research.sh. Edit the original, then re-run the script."
  sed -e "s#lujurus-hq/1.0 (+https://claude-hq.lujurus.workers.dev)#lujurus-core/1.0#" "$SRC"; } > "$OUT"
grep -q "^export async function inspect(" "$OUT" && ! grep -q "workers.dev" "$OUT" || { echo "sync failed: patterns changed"; exit 1; }
echo "wrote $OUT"
