import { Database } from 'bun:sqlite';
import { describe, expect, mock, test } from 'bun:test';

import { DEFAULT_PROFILE } from '@/lib/analytics/types';
import { manualWorkout } from '@/lib/analytics/workouts';
import {
  activeAt,
  activeSeconds,
  counts,
  demoFill,
  demoHr,
  mergeSamples,
  pausedTotal,
  remainingStretches,
  tickGap,
  type SessionClock,
} from '@/lib/live-session';

const T0 = 1_765_000_000;
const run = (from: number, to: number, bpm = 130) =>
  Array.from({ length: to - from + 1 }, (_, i) => ({ ts: from + i, bpm: bpm + (i % 5) }));
const session = (patch: Partial<SessionClock> = {}): SessionClock => ({
  start: T0,
  pausedAt: null,
  pausedSec: 0,
  pauses: [],
  end: null,
  ...patch,
});

describe('session clock: wall-clock time, only the user pauses', () => {
  test('a background gap is active time, not a pause', () => {
    const a = session();
    // Ticks at T0+0…4, then none for 90 s (phone locked), then T0+94.
    expect(tickGap(T0 + 4, T0 + 94, T0)).toEqual([T0 + 5, T0 + 93]);
    expect(activeSeconds(a, T0 + 94)).toBe(94);
  });

  test('ordinary ticks, even a skipped second, are not gaps', () => {
    expect(tickGap(T0 + 10, T0 + 11, T0)).toBeNull();
    expect(tickGap(T0 + 10, T0 + 13, T0)).toBeNull();
    // First tick of a session: from its start, not from an old idle tick.
    expect(tickGap(T0 - 500, T0 + 1, T0)).toBeNull();
    expect(tickGap(T0 - 500, T0 + 40, T0)).toEqual([T0, T0 + 39]);
  });

  test("the user's pauses are left out, closed or still open", () => {
    const a = session({ pauses: [[T0 + 100, T0 + 160]], pausedSec: 60, pausedAt: T0 + 300 });
    expect(activeSeconds(a, T0 + 400)).toBe(240);
    expect(counts(a, T0 + 99, T0 + 400)).toBe(true);
    expect(counts(a, T0 + 100, T0 + 400)).toBe(false);
    expect(counts(a, T0 + 160, T0 + 400)).toBe(true);
    expect(counts(a, T0 + 300, T0 + 400)).toBe(false);
    expect(counts(a, T0 - 1, T0 + 400)).toBe(false);
    expect(pausedTotal(a.pauses)).toBe(60);
  });
});

describe('catch-up of the samples a suspended ticker missed', () => {
  test('stored HR is merged in order, without duplicates, outside the pauses', () => {
    const a = session({ pauses: [[T0 + 50, T0 + 60]], pausedSec: 10 });
    const own = [...run(T0, T0 + 4), ...run(T0 + 94, T0 + 96)];
    const stored = run(T0 + 3, T0 + 95, 150); // overlaps both ends, crosses the pause
    const merged = mergeSamples(own, stored, (t) => counts(a, t, T0 + 96));
    const ts = merged.map((s) => s.ts);
    expect(ts).toEqual([...new Set(ts)].sort((x, y) => x - y));
    expect(ts.length).toBe(97 - 10);
    expect(ts.some((t) => t >= T0 + 50 && t < T0 + 60)).toBe(false);
    // A second the ticker sampled keeps its own sample.
    expect(merged.find((s) => s.ts === T0 + 3)).toEqual(own[3]);
    expect(merged.find((s) => s.ts === T0 + 94)).toEqual(own[5]);
  });

  test('nothing new: the same array (no re-render)', () => {
    const own = run(T0, T0 + 10);
    expect(mergeSamples(own, [], () => true)).toBe(own);
    expect(mergeSamples(own, run(T0 + 2, T0 + 5), () => true)).toBe(own);
  });

  test('a hole stays queued, narrowed to what the store leaves uncovered, until covered', () => {
    const hole: [number, number] = [T0 + 5, T0 + 93];
    expect(remainingStretches([hole], [], 0)).toEqual([hole]);
    // Live HR written up to T0+60 only (the next minute's write is not in yet).
    expect(remainingStretches([hole], run(T0 + 5, T0 + 60), 0)).toEqual([[T0 + 61, T0 + 93]]);
    expect(remainingStretches([hole], run(T0 + 5, T0 + 92), 0)).toEqual([]);
    // The stream's ordinary jitter (a few seconds missing) is not a hole.
    const jitter = run(T0 + 5, T0 + 93).filter((s) => s.ts % 4 !== 0);
    expect(remainingStretches([hole], jitter, 0)).toEqual([]);
  });

  test('live HR back after a disconnect does not settle the seconds before it', () => {
    // Signal lost T0+100…T0+399; live HR stored again from T0+390: the strap's history may still
    // bring T0+100…T0+389 at the next sync, so that part stays queued.
    const lost: [number, number] = [T0 + 100, T0 + 399];
    expect(remainingStretches([lost], run(T0 + 390, T0 + 420), 0)).toEqual([[T0 + 100, T0 + 389]]);
    // A partial sync brought part of it: only the rest stays queued.
    const partial = [...run(T0 + 100, T0 + 200), ...run(T0 + 390, T0 + 420)];
    expect(remainingStretches([lost], partial, 0)).toEqual([[T0 + 201, T0 + 389]]);
    // A history sync ran to completion after it: all there is is in (strap off the rest).
    expect(remainingStretches([lost], partial, T0 + 500)).toEqual([]);
    // One that completed before the stretch ended settles nothing.
    expect(remainingStretches([lost], partial, T0 + 300)).toEqual([[T0 + 201, T0 + 389]]);
  });

  test("demo: past seconds are regenerated as effort from their active time, whatever the state now", () => {
    // Paused now (and a closed pause earlier): the stretch it ran is still a workout, not rest.
    const a = session({ pauses: [[T0 + 100, T0 + 200]], pausedSec: 100, pausedAt: T0 + 600 });
    expect(activeAt(a, T0 + 50)).toBe(50);
    expect(activeAt(a, T0 + 150)).toBe(100);
    expect(activeAt(a, T0 + 400)).toBe(300);
    expect(activeAt(a, T0 + 900)).toBe(500);
    const filled = demoFill([T0, T0 + 599], (t) => counts(a, t, T0 + 900), (t) => demoHr(t, activeAt(a, t)));
    expect(filled.length).toBe(500);
    const late = filled.filter((s) => s.ts >= T0 + 300);
    expect(Math.min(...late.map((s) => s.bpm))).toBeGreaterThan(100); // resting demo HR is ~62
    // Ended (an interrupted save recovered at launch): same, up to its end.
    const ended = session({ end: T0 + 400 });
    expect(activeAt(ended, T0 + 900)).toBe(400);
    const done = demoFill([T0, T0 + 400], (t) => counts(ended, t, T0 + 900), (t) => demoHr(t, activeAt(ended, t)));
    expect(Math.min(...done.filter((s) => s.ts >= T0 + 200).map((s) => s.bpm))).toBeGreaterThan(100);
  });

  test('demo: the gap is regenerated for the active seconds only', () => {
    const a = session({ pauses: [[T0 + 20, T0 + 30]], pausedSec: 10 });
    const filled = demoFill([T0 + 5, T0 + 93], (t) => counts(a, t, T0 + 94), () => 140);
    expect(filled.length).toBe(89 - 10);
    expect(filled.every((s) => s.bpm === 140)).toBe(true);
  });
});

describe('stored timed workout', () => {
  const span = { start: T0, end: T0 + 1800, paused: 600, pauses: [[T0 + 600, T0 + 1200]] as [number, number][] };
  const hr = [...run(T0, T0 + 599, 150), ...run(T0 + 600, T0 + 1199, 70), ...run(T0 + 1200, T0 + 1799, 150)];

  test("covers [start, end] minus the user's pauses", () => {
    const w = manualWorkout(hr, span, 55, 190, DEFAULT_PROFILE)!;
    expect(w.start).toBe(T0);
    expect(w.end).toBe(T0 + 1800);
    expect(w.paused).toBe(600);
    // The paused stretch (70 bpm) is not in the averages, zones or Strain.
    expect(w.avgHr).toBeGreaterThanOrEqual(150);
    expect(w.zones.reduce((s, v) => s + v, 0)).toBe(1200);
    const whole = manualWorkout(hr, { ...span, pauses: undefined }, 55, 190, DEFAULT_PROFILE)!;
    expect(whole.paused).toBeUndefined();
    expect(whole.avgHr).toBeLessThan(w.avgHr);
  });

  test('a background stretch is scored from the stored HR like the rest', () => {
    const w = manualWorkout(hr, { start: T0, end: T0 + 1800, paused: 0 }, 55, 190, DEFAULT_PROFILE)!;
    expect(w.zones.reduce((s, v) => s + v, 0)).toBe(1200); // 70 bpm is below zone 1
    expect(w.calories).toBeGreaterThan(0);
  });
});

mock.module('expo-sqlite', () => ({ openDatabaseAsync: async () => null }));
const dbm = await import('@/lib/db/database');

describe('timed workout pauses in the database', () => {
  test('kept through a save; sessions saved before the migration load without them', async () => {
    const raw = new Database(':memory:');
    const migrate = (from: number, to: number) => {
      for (let v = from; v < to; v++) raw.exec(`BEGIN; ${dbm.MIGRATIONS[v]} PRAGMA user_version = ${v + 1}; COMMIT;`);
    };
    migrate(0, 12);
    raw.exec(`INSERT INTO manual_workout (start, end, paused) VALUES (${T0 - 5000}, ${T0 - 4000}, 120)`);
    migrate(12, dbm.MIGRATIONS.length);
    const args = (p: unknown[]) => p as never[];
    const db = {
      runAsync: async (sql: string, ...p: unknown[]) => void raw.prepare(sql).run(...args(p)),
      getAllAsync: async (sql: string, ...p: unknown[]) => raw.prepare(sql).all(...args(p)),
    } as unknown as Parameters<typeof dbm.addManualWorkout>[0];
    await dbm.addManualWorkout(db, { start: T0, end: T0 + 1800, paused: 600, pauses: [[T0 + 600, T0 + 1200]] });
    expect(await dbm.loadManualWorkouts(db, T0 - 6000, T0 + 2000)).toEqual([
      { start: T0 - 5000, end: T0 - 4000, paused: 120 },
      { start: T0, end: T0 + 1800, paused: 600, pauses: [[T0 + 600, T0 + 1200]] },
    ]);
  });
});
