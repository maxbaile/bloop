# Motion analysis (gravity2)

1. `BLOOP_DEVICE=<id> tools/motion/pull-db.sh /tmp/bloop-db` copies the app DB from the cabled iPhone (never commit it).
2. Write labels, one per line: `HH:MM-HH:MM label YYYY-MM-DD` (local time; walk/drive/sleep/still).
3. `bun tools/motion/gravity2.ts <db-path> <label-file>` prints per-label tables and overall stats.
4. Read-only; reports if `gravity2` is empty or missing, whether it is a copy of `gravity`, and coverage.
5. Goal: find a feature of gravity2 that separates walking, driving and sleeping.
