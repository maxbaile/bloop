#!/usr/bin/env bash
# Download the PhysioNet sleep-accel dataset (heart_rate/, labels/, motion/; ~2.4 GB).
# Usage: tools/psg/download.sh <dest-dir>
set -euo pipefail
DEST="${1:?usage: download.sh <dest-dir>}"
BASE="https://physionet.org/files/sleep-accel/1.0.0"
for d in heart_rate labels motion; do
  mkdir -p "$DEST/$d"
  curl -fsS "$BASE/$d/" | grep -o 'href="[0-9][0-9]*_[^"]*\.txt"' | sed 's/^href="//; s/"$//' |
    xargs -P 6 -I{} sh -c '[ -s "$1/$2/$3" ] || { curl -fsSL -o "$1/$2/$3.part" "$4/$2/$3" && mv "$1/$2/$3.part" "$1/$2/$3"; }' _ "$DEST" "$d" {} "$BASE"
done
echo "done: $DEST"
