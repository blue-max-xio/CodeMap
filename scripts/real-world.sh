#!/usr/bin/env bash
# Scans a pinned checkout of a real, public multi-service system so the numbers
# in docs/real-world.md can be reproduced. Requires network on first run.
#
#   scripts/real-world.sh            # immich, pinned commit
#   CODEMAP_WORK=/tmp/x scripts/real-world.sh
set -euo pipefail

REPO=https://github.com/immich-app/immich.git
COMMIT=c1404a48f30751361513a640122b3201df9e4852
WORK="${CODEMAP_WORK:-/tmp/codemap-real-world}"
SRC="$WORK/src"
SYS="$WORK/system"

mkdir -p "$WORK"
if [ ! -d "$SRC/.git" ]; then
  git clone --filter=blob:none --sparse "$REPO" "$SRC"
  git -C "$SRC" sparse-checkout set server machine-learning web
fi
git -C "$SRC" fetch -q origin "$COMMIT"
git -C "$SRC" checkout -q "$COMMIT"

rm -rf "$SYS"
mkdir -p "$SYS/.codemap"
for svc in server machine-learning web; do
  cp -r "$SRC/$svc" "$SYS/$svc"
done

cat > "$SYS/.codemap/config.yaml" <<'YAML'
version: 1
name: immich
roots:
  - path: server
    name: server
  - path: machine-learning
    name: machine-learning
  - path: web
    name: web
YAML

node bin/codemap.js scan "$SYS" --no-open
echo
echo "map: $SYS/.codemap/map.json"
