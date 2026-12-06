#!/bin/bash
# Copies the Discord collector from the claude-hq repo and adapts it to run on this server.
# Usage: tools/sync-discord.sh /path/to/claude-hq
set -euo pipefail
SRC="${1:?path to claude-hq}/src/discord.js"
OUT="$(dirname "$0")/../server/discord.mjs"
{
  echo "// Generated from claude-hq/src/discord.js by tools/sync-discord.sh. Edit the original, then re-run the script."
  sed -e "s#^import { DurableObject } from 'cloudflare:workers';#import { DurableObject } from './do-shim.mjs';#" \
      -e "s#^import FINDINGS from './findings.json';#import { FINDINGS } from './overrides.mjs';#" \
      -e "s#^import STORY from './story.json';#import { STORY } from './overrides.mjs';#" \
      -e "s#if (!await signedIn(req, env)) return json#if (!env.CORE_TRUSTED \&\& !await signedIn(req, env)) return json#" \
      "$SRC"
} > "$OUT"
grep -q "from './do-shim.mjs'" "$OUT" && grep -q "env.CORE_TRUSTED" "$OUT" && ! grep -q "cloudflare:workers\|\.json';" "$OUT" || { echo "sync failed: patterns changed"; exit 1; }
echo "wrote $OUT"
W="$(dirname "$0")/../server/wardrobe.mjs"
{ echo "// Generated from claude-hq/src/wardrobe.js by tools/sync-discord.sh. Edit the original, then re-run the script."
  sed -e "s#^import { DurableObject } from 'cloudflare:workers';#import { DurableObject } from './do-shim.mjs';#" "${1}/src/wardrobe.js"; } > "$W"
grep -q "from './do-shim.mjs'" "$W" || { echo "wardrobe sync failed"; exit 1; }
echo "wrote $W"
