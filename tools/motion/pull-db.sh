#!/usr/bin/env bash
# Copy the app's SQLite folder from the cabled iPhone. Usage: BLOOP_DEVICE=<id> pull-db.sh <dest-dir>
set -euo pipefail
: "${BLOOP_DEVICE:?set BLOOP_DEVICE to the device id (xcrun devicectl list devices)}"
DEST="${1:?usage: pull-db.sh <dest-dir>}"
mkdir -p "$DEST"
xcrun devicectl device copy from --device "$BLOOP_DEVICE" --domain-type appDataContainer \
  --domain-identifier app.bloop.companion --source Documents/SQLite --destination "$DEST"
