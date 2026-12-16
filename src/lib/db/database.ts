/**
 * On-device SQLite store. Two databases with the same schema: the real one (strap data) and a
 * demo one (simulated streams run through the same analytics), so demo never pollutes real data.
 */
import * as SQLite from 'expo-sqlite';

import { withSeq } from './seq';
import type {
  DayMetrics,
  GravitySample,
  HRSample,
  ManualSpan,
  RRSample,
  SkinSample,
  SleepEdit,
  SleepSession,
  Workout,
  WorkoutLabel,
} from '@/lib/analytics/types';

export type DB = SQLite.SQLiteDatabase;

const MIGRATION_1 = `
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS hr (ts INTEGER PRIMARY KEY NOT NULL, bpm INTEGER NOT NULL) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS rr (ts INTEGER NOT NULL, ms INTEGER NOT NULL, PRIMARY KEY (ts, ms)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS gravity (ts INTEGER PRIMARY KEY NOT NULL, x REAL NOT NULL, y REAL NOT NULL, z REAL NOT NULL) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS battery (ts INTEGER PRIMARY KEY NOT NULL, pct REAL, mv INTEGER, charging INTEGER) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS event (ts INTEGER NOT NULL, kind INTEGER NOT NULL, PRIMARY KEY (ts, kind)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS day_metric (day TEXT PRIMARY KEY NOT NULL, json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sleep_session (start INTEGER PRIMARY KEY NOT NULL, day TEXT NOT NULL, json TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS sleep_day ON sleep_session(day);
CREATE TABLE IF NOT EXISTS workout (start INTEGER PRIMARY KEY NOT NULL, day TEXT NOT NULL, json TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS workout_day ON workout(day);
CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);
`;

const MIGRATION_2 = `
CREATE TABLE IF NOT EXISTS journal (day TEXT NOT NULL, key TEXT NOT NULL, value INTEGER NOT NULL, PRIMARY KEY (day, key)) WITHOUT ROWID;
`;

const MIGRATION_3 = `
CREATE TABLE IF NOT EXISTS skin (ts INTEGER PRIMARY KEY NOT NULL, raw INTEGER NOT NULL) WITHOUT ROWID;
`;

/** Technical monitoring: battery levels, link, sync stats (key, ts) → value. */
const MIGRATION_4 = `
CREATE TABLE IF NOT EXISTS metric (key TEXT NOT NULL, ts INTEGER NOT NULL, value REAL NOT NULL, PRIMARY KEY (key, ts)) WITHOUT ROWID;
`;

/**
 * R-R keyed by (ts, seq) instead of (ts, ms): the old key re-sorted the beats of one second by
 * value, scrambling beat order (and HRV is computed from successive differences). The original
 * order of already-stored beats is lost; they keep a value order.
 */
const MIGRATION_5 = `
CREATE TABLE rr_v2 (ts INTEGER NOT NULL, seq INTEGER NOT NULL, ms INTEGER NOT NULL, PRIMARY KEY (ts, seq)) WITHOUT ROWID;
INSERT INTO rr_v2 (ts, seq, ms) SELECT ts, ROW_NUMBER() OVER (PARTITION BY ts ORDER BY ms) - 1, ms FROM rr;
DROP TABLE rr;
ALTER TABLE rr_v2 RENAME TO rr;
`;

/** History records of a layout Bloop can't decode yet, kept raw (hex) instead of being trimmed away. */
const MIGRATION_6 = `
CREATE TABLE IF NOT EXISTS raw_frame (ts INTEGER NOT NULL, hex TEXT NOT NULL);
`;

/** The biometric layout's second accelerometer triplet, captured to learn what it measures. */
const MIGRATION_7 = `
CREATE TABLE IF NOT EXISTS gravity2 (ts INTEGER PRIMARY KEY NOT NULL, x REAL NOT NULL, y REAL NOT NULL, z REAL NOT NULL) WITHOUT ROWID;
`;

/** gravity2 turned out to be a byte-for-byte copy of gravity (max difference 0 over 69,200 s): dropped. */
const MIGRATION_8 = `
DROP TABLE IF EXISTS gravity2;
`;

/** Activities timed by hand in Live (unix s): input to the analysis, unlike `workout` (its output). */
const MIGRATION_9 = `
CREATE TABLE IF NOT EXISTS manual_workout (start INTEGER PRIMARY KEY NOT NULL, end INTEGER NOT NULL, paused INTEGER NOT NULL) WITHOUT ROWID;
`;

/**
 * The user's answers to "C'était quoi ?" on a workout (input to the analysis), on the span the
 * workout had then: `kind` 'activity' | 'not', `type` its ActivityType / NotActivityType, `features`
 * the bout's feature vector (JSON, activity-learn.ts) the k-NN learns from. Workouts answered "not
 * an activity" are kept in `workout`, `hidden`, out of every list.
 */
const MIGRATION_10 = `
CREATE TABLE IF NOT EXISTS workout_label (start INTEGER PRIMARY KEY NOT NULL, end INTEGER NOT NULL, kind TEXT NOT NULL, type TEXT NOT NULL, features TEXT, at INTEGER NOT NULL) WITHOUT ROWID;
ALTER TABLE workout ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;
`;

/**
 * Customisable journal: follow-up amounts on an answer (`amount`: servings, drinks…; `time`: of the
 * last one, minutes after midnight), the behaviours the user tracks (in question order, the ten
 * questions asked so far by default) and the ones they created. Existing answers keep their keys.
 */
const MIGRATION_11 = `
ALTER TABLE journal ADD COLUMN amount REAL;
ALTER TABLE journal ADD COLUMN time INTEGER;
CREATE TABLE IF NOT EXISTS journal_tracked (key TEXT PRIMARY KEY NOT NULL, pos INTEGER NOT NULL) WITHOUT ROWID;
INSERT OR IGNORE INTO journal_tracked (key, pos) VALUES ('alcohol', 0), ('caffeine_late', 1), ('late_meal', 2), ('screens', 3), ('evening_workout', 4), ('stressful_day', 5), ('reading', 6), ('meditation', 7), ('hydrated', 8), ('shared_bed', 9);
CREATE TABLE IF NOT EXISTS journal_custom (key TEXT PRIMARY KEY NOT NULL, label TEXT NOT NULL, question TEXT NOT NULL, icon TEXT NOT NULL, created INTEGER NOT NULL) WITHOUT ROWID;
`;

/**
 * The user's sleep edits (input to the analysis, sleep-edits.ts), on spans so they survive
 * re-detection: `kind` 'adjust' | 'add' | 'delete'; `det_start`/`det_end` the detected span it was
 * made on (null for an added sleep), `start`/`end` the user's (null for a deletion); `nap` an added
 * sleep's kind (null: by duration). Kept as labelled examples for detection.
 */
const MIGRATION_12 = `
CREATE TABLE IF NOT EXISTS sleep_edit (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, det_start INTEGER, det_end INTEGER, start INTEGER, end INTEGER, nap INTEGER, at INTEGER NOT NULL);
`;

/** The user's pauses of a timed activity, [[from, to], …] as JSON (null: saved before, scored whole). */
const MIGRATION_13 = `
ALTER TABLE manual_workout ADD COLUMN pauses TEXT;
`;

export const MIGRATIONS = [
  MIGRATION_1,
  MIGRATION_2,
  MIGRATION_3,
  MIGRATION_4,
  MIGRATION_5,
  MIGRATION_6,
  MIGRATION_7,
  MIGRATION_8,
  MIGRATION_9,
  MIGRATION_10,
  MIGRATION_11,
  MIGRATION_12,
  MIGRATION_13,
];

const cache = new Map<string, Promise<DB>>();

export function openDb(name: 'bloop.db' | 'bloop-demo.db'): Promise<DB> {
  let p = cache.get(name);
  if (!p) {
    p = (async () => {
      const db = await SQLite.openDatabaseAsync(name);
      const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
      const from = row?.user_version ?? 0;
      // One transaction per step, version bump included: an interrupted migration rolls back whole
      // and simply runs again at the next launch.
      // The schema version is the number of migrations: appending one is all it takes to run it.
      for (let v = from; v < MIGRATIONS.length; v++) {
        try {
          await db.execAsync(`BEGIN IMMEDIATE; ${MIGRATIONS[v]} PRAGMA user_version = ${v + 1}; COMMIT;`);
        } catch (e) {
          await db.execAsync('ROLLBACK').catch(() => undefined);
          throw e;
        }
      }
      return db;
    })();
    cache.set(name, p);
  }
  return p;
}

/** Multi-row INSERT OR IGNORE in chunks: one native call per chunk instead of per row. */
async function bulkInsert(db: DB, table: string, cols: string[], rows: (number | string | null)[][]) {
  if (rows.length === 0) return;
  const per = Math.max(1, Math.floor(900 / cols.length));
  const tuple = `(${cols.map(() => '?').join(',')})`;
  for (let i = 0; i < rows.length; i += per) {
    const chunk = rows.slice(i, i + per);
    const sql = `INSERT OR IGNORE INTO ${table} (${cols.join(',')}) VALUES ${chunk.map(() => tuple).join(',')}`;
    await db.runAsync(sql, chunk.flat());
  }
}

export type StreamBatch = {
  hr?: HRSample[];
  rr?: RRSample[];
  gravity?: GravitySample[];
  skin?: SkinSample[];
  battery?: { ts: number; pct?: number; mv?: number; charging?: boolean }[];
  events?: { ts: number; kind: number }[];
  raw?: { ts: number; hex: string }[];
};

/**
 * Every transaction on the shared connection goes through this queue: expo-sqlite has one
 * connection, so a live flush starting BEGIN while a history chunk or saveDay is mid-transaction
 * would fail, and its rollback could abort the other writer.
 */
let writes: Promise<unknown> = Promise.resolve();
export function serialWrite<T>(fn: () => Promise<T>): Promise<T> {
  const run = writes.then(fn, fn);
  writes = run.catch(() => undefined);
  return run;
}

export async function insertStreams(db: DB, b: StreamBatch) {
  await serialWrite(() => db.withTransactionAsync(async () => {
    await bulkInsert(db, 'hr', ['ts', 'bpm'], (b.hr ?? []).map((s) => [s.ts, s.bpm]));
    await bulkInsert(db, 'rr', ['ts', 'seq', 'ms'], withSeq(b.rr ?? []));
    await bulkInsert(db, 'gravity', ['ts', 'x', 'y', 'z'], (b.gravity ?? []).map((s) => [s.ts, s.x, s.y, s.z]));
    await bulkInsert(db, 'skin', ['ts', 'raw'], (b.skin ?? []).map((s) => [s.ts, s.raw]));
    await bulkInsert(
      db,
      'battery',
      ['ts', 'pct', 'mv', 'charging'],
      (b.battery ?? []).map((s) => [s.ts, s.pct ?? null, s.mv ?? null, s.charging == null ? null : s.charging ? 1 : 0]),
    );
    await bulkInsert(db, 'event', ['ts', 'kind'], (b.events ?? []).map((e) => [e.ts, e.kind]));
    await bulkInsert(db, 'raw_frame', ['ts', 'hex'], (b.raw ?? []).map((r) => [r.ts, r.hex]));
  }));
}

export async function loadStreams(db: DB, from: number, to: number) {
  const [hr, rr, gravity, skin] = await Promise.all([
    db.getAllAsync<HRSample>('SELECT ts, bpm FROM hr WHERE ts >= ? AND ts < ? ORDER BY ts', from, to),
    db.getAllAsync<RRSample>('SELECT ts, ms FROM rr WHERE ts >= ? AND ts < ? ORDER BY ts, seq', from, to),
    db.getAllAsync<GravitySample>('SELECT ts, x, y, z FROM gravity WHERE ts >= ? AND ts < ? ORDER BY ts', from, to),
    db.getAllAsync<SkinSample>('SELECT ts, raw FROM skin WHERE ts >= ? AND ts < ? ORDER BY ts', from, to),
  ]);
  return { hr, rr, gravity, skin };
}

export async function hrRange(db: DB, from: number, to: number): Promise<HRSample[]> {
  return db.getAllAsync<HRSample>('SELECT ts, bpm FROM hr WHERE ts >= ? AND ts < ? ORDER BY ts', from, to);
}

/** Last `windowS` s of R-R ending at the newest stored beat, with HR over the same span (±2 s). */
export async function recentRrHr(db: DB, windowS: number): Promise<{ rr: RRSample[]; hr: HRSample[] }> {
  const last = await db.getFirstAsync<{ ts: number | null }>('SELECT MAX(ts) AS ts FROM rr');
  if (last?.ts == null) return { rr: [], hr: [] };
  const from = last.ts - windowS;
  const [rr, hr] = await Promise.all([
    db.getAllAsync<RRSample>('SELECT ts, ms FROM rr WHERE ts > ? ORDER BY ts, seq', from),
    hrRange(db, from - 2, last.ts + 3),
  ]);
  return { rr, hr };
}

export async function latestHrTs(db: DB): Promise<number | null> {
  const r = await db.getFirstAsync<{ ts: number | null }>('SELECT MAX(ts) AS ts FROM hr');
  return r?.ts ?? null;
}

export async function oldestHrTs(db: DB): Promise<number | null> {
  const r = await db.getFirstAsync<{ ts: number | null }>('SELECT MIN(ts) AS ts FROM hr');
  return r?.ts ?? null;
}

// ── Derived results ───────────────────────────────────────────────────────────

/**
 * Replace a day's results. Rows are upserted first and stale ones deleted after: withTransactionAsync
 * shares the one connection, so a screen reading mid-transaction sees its uncommitted writes. With
 * delete-then-insert it could catch the day with no sleep at all; now it sees the old rows or the new.
 */
export async function saveDay(
  db: DB,
  m: DayMetrics,
  sleeps: SleepSession[],
  workouts: Workout[],
  /** Bouts answered "not an activity": stored hidden. */
  dismissed: Workout[] = [],
) {
  const keep = (starts: number[]) => (starts.length ? `AND start NOT IN (${starts.map(() => '?').join(',')})` : '');
  await serialWrite(() => db.withTransactionAsync(async () => {
    await db.runAsync('INSERT OR REPLACE INTO day_metric (day, json) VALUES (?, ?)', m.day, JSON.stringify(m));
    for (const s of sleeps) {
      await db.runAsync('INSERT OR REPLACE INTO sleep_session (start, day, json) VALUES (?, ?, ?)', s.start, m.day, JSON.stringify(s));
    }
    const all = [...workouts, ...dismissed];
    for (const w of all) {
      await db.runAsync(
        'INSERT OR REPLACE INTO workout (start, day, json, hidden) VALUES (?, ?, ?, ?)',
        w.start,
        m.day,
        JSON.stringify(w),
        w.dismissed ? 1 : 0,
      );
    }
    const ss = sleeps.map((s) => s.start);
    const ws = all.map((w) => w.start);
    await db.runAsync(`DELETE FROM sleep_session WHERE day = ? ${keep(ss)}`, m.day, ...ss);
    await db.runAsync(`DELETE FROM workout WHERE day = ? ${keep(ws)}`, m.day, ...ws);
  }));
}

/** Times of one strap event kind in [from, to) (e.g. the alarm ringing). */
export async function eventTimes(db: DB, kind: number, from: number, to: number): Promise<number[]> {
  const rows = await db.getAllAsync<{ ts: number }>('SELECT ts FROM event WHERE kind = ? AND ts >= ? AND ts < ? ORDER BY ts', kind, from, to);
  return rows.map((r) => r.ts);
}

export async function loadDays(db: DB, fromDay: string, toDay: string): Promise<DayMetrics[]> {
  const rows = await db.getAllAsync<{ json: string }>(
    'SELECT json FROM day_metric WHERE day >= ? AND day <= ? ORDER BY day',
    fromDay,
    toDay,
  );
  return rows.map((r) => JSON.parse(r.json));
}

export async function loadSleeps(db: DB, fromDay: string, toDay: string): Promise<(SleepSession & { day: string })[]> {
  const rows = await db.getAllAsync<{ day: string; json: string }>(
    'SELECT day, json FROM sleep_session WHERE day >= ? AND day <= ? ORDER BY start',
    fromDay,
    toDay,
  );
  return rows.map((r) => ({ ...JSON.parse(r.json), day: r.day }));
}

export async function loadWorkouts(db: DB, fromDay: string, toDay: string): Promise<(Workout & { day: string })[]> {
  const rows = await db.getAllAsync<{ day: string; json: string }>(
    'SELECT day, json FROM workout WHERE day >= ? AND day <= ? AND hidden = 0 ORDER BY start',
    fromDay,
    toDay,
  );
  return rows.map((r) => ({ ...JSON.parse(r.json), day: r.day }));
}

/** Bouts answered (or classified) "not an activity". */
export async function loadDismissed(db: DB, fromDay: string, toDay: string): Promise<(Workout & { day: string })[]> {
  const rows = await db.getAllAsync<{ day: string; json: string }>(
    'SELECT day, json FROM workout WHERE day >= ? AND day <= ? AND hidden = 1 ORDER BY start',
    fromDay,
    toDay,
  );
  return rows.map((r) => ({ ...JSON.parse(r.json), day: r.day }));
}

// ── Activities timed by hand ─────────────────────────────────────────────────

export async function addManualWorkout(db: DB, w: ManualSpan) {
  await serialWrite(() =>
    db.runAsync(
      'INSERT OR REPLACE INTO manual_workout (start, end, paused, pauses) VALUES (?, ?, ?, ?)',
      w.start,
      w.end,
      w.paused,
      w.pauses ? JSON.stringify(w.pauses) : null,
    ),
  );
}

/** Timed activities overlapping [from, to). */
export async function loadManualWorkouts(db: DB, from: number, to: number): Promise<ManualSpan[]> {
  const rows = await db.getAllAsync<Omit<ManualSpan, 'pauses'> & { pauses: string | null }>(
    'SELECT start, end, paused, pauses FROM manual_workout WHERE start < ? AND end > ? ORDER BY start',
    to,
    from,
  );
  return rows.map(({ pauses, ...w }) => (pauses ? { ...w, pauses: JSON.parse(pauses) } : w));
}

export async function deleteManualWorkout(db: DB, start: number) {
  await serialWrite(() => db.runAsync('DELETE FROM manual_workout WHERE start = ?', start));
}

/** Stores one workout row as is (demo: a timed activity scored from the live samples, or relabelled). */
export async function addWorkout(db: DB, day: string, w: Workout) {
  await serialWrite(() =>
    db.runAsync(
      'INSERT OR REPLACE INTO workout (start, day, json, hidden) VALUES (?, ?, ?, ?)',
      w.start,
      day,
      JSON.stringify(w),
      w.dismissed ? 1 : 0,
    ),
  );
}

export async function deleteWorkout(db: DB, start: number) {
  await serialWrite(() => db.runAsync('DELETE FROM workout WHERE start = ?', start));
}

// ── Workout labels ───────────────────────────────────────────────────────────

type LabelRow = { start: number; end: number; kind: string; type: string; features: string | null; at: number };

export async function loadLabels(db: DB): Promise<WorkoutLabel[]> {
  const rows = await db.getAllAsync<LabelRow>('SELECT start, end, kind, type, features, at FROM workout_label ORDER BY start');
  return rows.map((r) => ({ ...r, features: r.features ? JSON.parse(r.features) : null }) as WorkoutLabel);
}

/** Stores an answer, replacing those it supersedes (`replaces`: their starts, see labelFor). */
export async function saveLabel(db: DB, label: WorkoutLabel, replaces: number[] = []) {
  await serialWrite(() =>
    db.withTransactionAsync(async () => {
      for (const start of replaces) await db.runAsync('DELETE FROM workout_label WHERE start = ?', start);
      await db.runAsync(
        'INSERT OR REPLACE INTO workout_label (start, end, kind, type, features, at) VALUES (?, ?, ?, ?, ?, ?)',
        label.start,
        label.end,
        label.kind,
        label.type,
        label.features ? JSON.stringify(label.features) : null,
        label.at,
      );
    }),
  );
}

export async function deleteLabels(db: DB, starts: number[]) {
  if (!starts.length) return;
  await serialWrite(() =>
    db.runAsync(`DELETE FROM workout_label WHERE start IN (${starts.map(() => '?').join(',')})`, ...starts),
  );
}

// ── Sleep edits ──────────────────────────────────────────────────────────────

type SleepEditRow = {
  id: number;
  kind: SleepEdit['kind'];
  det_start: number | null;
  det_end: number | null;
  start: number | null;
  end: number | null;
  nap: number | null;
  at: number;
};

/** Every sleep edit (a short table: one row per correction), by time. */
export async function loadSleepEdits(db: DB): Promise<SleepEdit[]> {
  const rows = await db.getAllAsync<SleepEditRow>(
    'SELECT id, kind, det_start, det_end, start, end, nap, at FROM sleep_edit ORDER BY COALESCE(start, det_start)',
  );
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    detStart: r.det_start,
    detEnd: r.det_end,
    start: r.start,
    end: r.end,
    nap: r.nap === null ? null : r.nap === 1,
    at: r.at,
  }));
}

/** Stores an edit (replacing the one with its `id`); returns its id. */
export async function saveSleepEdit(db: DB, e: SleepEdit): Promise<number> {
  return serialWrite(async () => {
    const args = [e.kind, e.detStart, e.detEnd, e.start, e.end, e.nap === null ? null : e.nap ? 1 : 0, e.at];
    if (e.id != null) {
      await db.runAsync(
        'INSERT OR REPLACE INTO sleep_edit (id, kind, det_start, det_end, start, end, nap, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        e.id,
        ...args,
      );
      return e.id;
    }
    await db.runAsync('INSERT INTO sleep_edit (kind, det_start, det_end, start, end, nap, at) VALUES (?, ?, ?, ?, ?, ?, ?)', ...args);
    const r = await db.getFirstAsync<{ id: number }>('SELECT last_insert_rowid() AS id');
    return r?.id ?? 0;
  });
}

export async function deleteSleepEdit(db: DB, id: number) {
  await serialWrite(() => db.runAsync('DELETE FROM sleep_edit WHERE id = ?', id));
}

/** Stores one sleep row as is (the edited sleep shown at once, before or without a recompute). */
export async function putSleep(db: DB, day: string, s: SleepSession) {
  await serialWrite(() =>
    db.runAsync('INSERT OR REPLACE INTO sleep_session (start, day, json) VALUES (?, ?, ?)', s.start, day, JSON.stringify(s)),
  );
}

export async function deleteSleepRow(db: DB, start: number) {
  await serialWrite(() => db.runAsync('DELETE FROM sleep_session WHERE start = ?', start));
}

// ── Key/value ────────────────────────────────────────────────────────────────

export async function kvGet<T>(db: DB, key: string): Promise<T | null> {
  const r = await db.getFirstAsync<{ value: string }>('SELECT value FROM kv WHERE key = ?', key);
  return r ? (JSON.parse(r.value) as T) : null;
}

export async function kvSet(db: DB, key: string, value: unknown) {
  await db.runAsync('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)', key, JSON.stringify(value));
}

export async function wipe(db: DB) {
  await db.execAsync(
    'DELETE FROM hr; DELETE FROM rr; DELETE FROM gravity; DELETE FROM battery; DELETE FROM event; DELETE FROM day_metric; DELETE FROM sleep_session; DELETE FROM workout; DELETE FROM manual_workout; DELETE FROM workout_label; DELETE FROM sleep_edit; DELETE FROM journal; DELETE FROM journal_tracked; DELETE FROM journal_custom; DELETE FROM skin; DELETE FROM metric; DELETE FROM raw_frame; DELETE FROM kv WHERE key LIKE \'diag%\';',
  );
}

// ── Journal ──────────────────────────────────────────────────────────────────

export async function journalFor(db: DB, day: string): Promise<Record<string, 0 | 1>> {
  const rows = await db.getAllAsync<{ key: string; value: 0 | 1 }>('SELECT key, value FROM journal WHERE day = ?', day);
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

/** Saves an answer (null: clears it); `amount` / `time` are its optional follow-ups. */
export async function setJournal(
  db: DB,
  day: string,
  key: string,
  value: 0 | 1 | null,
  amount: number | null = null,
  time: number | null = null,
) {
  if (value === null) await db.runAsync('DELETE FROM journal WHERE day = ? AND key = ?', day, key);
  else
    await db.runAsync(
      'INSERT OR REPLACE INTO journal (day, key, value, amount, time) VALUES (?, ?, ?, ?, ?)',
      day,
      key,
      value,
      amount,
      time,
    );
}

export type JournalRow = { day: string; key: string; value: 0 | 1; amount: number | null; time: number | null };

export async function allJournal(db: DB): Promise<JournalRow[]> {
  return db.getAllAsync('SELECT day, key, value, amount, time FROM journal ORDER BY day');
}

/** Tracked behaviour keys, in question order. */
export async function loadTracked(db: DB): Promise<string[]> {
  const rows = await db.getAllAsync<{ key: string }>('SELECT key FROM journal_tracked ORDER BY pos, key');
  return rows.map((r) => r.key);
}

export async function saveTracked(db: DB, keys: string[]) {
  await serialWrite(() =>
    db.withTransactionAsync(async () => {
      await db.runAsync('DELETE FROM journal_tracked');
      for (let i = 0; i < keys.length; i++)
        await db.runAsync('INSERT OR IGNORE INTO journal_tracked (key, pos) VALUES (?, ?)', keys[i], i);
    }),
  );
}

export type CustomBehaviorRow = { key: string; label: string; question: string; icon: string };

export async function loadCustomBehaviors(db: DB): Promise<CustomBehaviorRow[]> {
  return db.getAllAsync('SELECT key, label, question, icon FROM journal_custom ORDER BY created');
}

export async function addCustomBehavior(db: DB, b: CustomBehaviorRow, created: number) {
  await db.runAsync(
    'INSERT OR REPLACE INTO journal_custom (key, label, question, icon, created) VALUES (?, ?, ?, ?, ?)',
    b.key,
    b.label,
    b.question,
    b.icon,
    created,
  );
}

/** Deletes a custom behaviour with its answers, and stops tracking it. */
export async function deleteCustomBehavior(db: DB, key: string) {
  await serialWrite(() =>
    db.withTransactionAsync(async () => {
      await db.runAsync('DELETE FROM journal_custom WHERE key = ?', key);
      await db.runAsync('DELETE FROM journal_tracked WHERE key = ?', key);
      await db.runAsync('DELETE FROM journal WHERE key = ?', key);
    }),
  );
}

// ── Technical metrics ────────────────────────────────────────────────────────

export type MetricPoint = { ts: number; value: number };

export async function addMetrics(db: DB, rows: { key: string; ts: number; value: number }[]) {
  if (!rows.length) return;
  await bulkInsert(db, 'metric', ['key', 'ts', 'value'], rows.map((r) => [r.key, r.ts, r.value]));
}

export async function loadMetrics(db: DB, keys: string[], from: number): Promise<Record<string, MetricPoint[]>> {
  const rows = await db.getAllAsync<{ key: string; ts: number; value: number }>(
    `SELECT key, ts, value FROM metric WHERE key IN (${keys.map(() => '?').join(',')}) AND ts >= ? ORDER BY ts`,
    ...keys,
    from,
  );
  const out: Record<string, MetricPoint[]> = Object.fromEntries(keys.map((k) => [k, []]));
  for (const r of rows) out[r.key].push({ ts: r.ts, value: r.value });
  return out;
}

export async function pruneMetrics(db: DB, before: number) {
  await db.runAsync('DELETE FROM metric WHERE ts < ?', before);
}

/** Seconds with HR and number of stored R-R intervals since `from`. */
export async function streamCounts(db: DB, from: number): Promise<{ hr: number; rr: number }> {
  const [hr, rr] = await Promise.all([
    db.getFirstAsync<{ n: number }>('SELECT COUNT(*) n FROM hr WHERE ts >= ?', from),
    db.getFirstAsync<{ n: number }>('SELECT COUNT(*) n FROM rr WHERE ts >= ?', from),
  ]);
  return { hr: hr?.n ?? 0, rr: rr?.n ?? 0 };
}

