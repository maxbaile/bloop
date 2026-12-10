# Motion analysis (gravity2)

1. `BLOOP_DEVICE=<id> tools/motion/pull-db.sh /tmp/bloop-db` copies the app DB from the cabled iPhone (never commit it).
2. Write labels, one per line: `HH:MM-HH:MM label YYYY-MM-DD` (local time; walk/drive/sleep/still).
3. `bun tools/motion/gravity2.ts <db-path> <label-file>` prints per-label tables and overall stats.
4. Read-only; reports if `gravity2` is empty or missing, whether it is a copy of `gravity`, and coverage.
5. Goal: find a feature of gravity2 that separates walking, driving and sleeping.
6. Result (2026-12-09): gravity2 is a byte-for-byte copy of gravity (max difference 0 over 69,200 s). The app no longer captures it and migration 8 drops the table, so this script now reports it missing.
