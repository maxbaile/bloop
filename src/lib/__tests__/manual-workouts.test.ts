/// <reference types="bun" />
/**
 * Activities timed by hand in Live. Reproduces 2026-12-10: a strength session timed 12:55–13:50
 * (HR 110–150, little walking) that detection alone found as 13:09–13:43, the walking part.
 */
import { describe, expect, test } from 'bun:test';

import { analyzeDay, type DayHistory } from '@/lib/analytics/engine';
import { ACTIVITY, stressDay } from '@/lib/analytics/stress';
import { manualWorkout } from '@/lib/analytics/workouts';
import { DEFAULT_PROFILE, type GravitySample, type HRSample, type ManualSpan } from '@/lib/analytics/types';

const D = 1_796_857_200; // a local midnight; only differences matter
const H = 3600;
const M = 60;
const at = (h: number, m = 0) => D + h * H + m * M;

const SESSION: ManualSpan = { start: at(12, 55), end: at(13, 50), paused: 120 };
const WALK_IN_SESSION = [at(13, 9), at(13, 43)];
const EVENING_WALK = [at(17), at(17, 40)];

/** Awake day at 65 bpm with a fidgeting wrist; the session at 118 bpm, walking in parts at 140; a run at 160. */
function day(): { hr: HRSample[]; gravity: GravitySample[] } {
  const hr: HRSample[] = [];
  const gravity: GravitySample[] = [];
  const inside = (t: number, [a, b]: number[]) => t >= a && t < b;
  for (let t = D; t < at(18); t++) {
    const walking = inside(t, WALK_IN_SESSION) || inside(t, EVENING_WALK);
    const session = inside(t, [SESSION.start, SESSION.end]);
    hr.push({ ts: t, bpm: inside(t, EVENING_WALK) ? 160 : walking ? 140 : session ? 118 : 65 });
    // |Δg| 0.4 g a second walking (passes the walk rule), 0.05 g otherwise (awake, not walking).
    gravity.push({ ts: t, x: (t % 2) * (walking ? 0.4 : 0.05), y: 0, z: 1 });
  }
  return { hr, gravity };
}

const history: DayHistory[] = Array.from({ length: 7 }, (_, i) => ({
  day: `2026-12-0${i + 1}`,
  hrv: 60,
  restingHr: 55,
  strain: 8,
  sleepNeed: 465,
  sleepMinutes: 450,
  awakeRestHr: 66,
}));

function analyze(manual?: ManualSpan[]) {
  return analyzeDay({
    day: '2026-12-10',
    dayStart: D,
    dayEnd: D + 24 * H,
    now: at(18),
    ...day(),
    rr: [],
    profile: DEFAULT_PROFILE,
    maxHr: 190,
    history,
    manual,
  });
}

describe('activities timed in Live', () => {
  const auto = analyze();
  const timed = analyze([SESSION]);

  test('detection alone finds the walking part of the session only', () => {
    expect(auto.workouts.map((w) => [w.start, w.end])).toEqual([WALK_IN_SESSION, EVENING_WALK]);
    expect(auto.workouts.some((w) => w.manual)).toBe(false);
  });

  test('a timed span is a workout over its whole span, with stats from the stored HR', () => {
    const w = timed.workouts.find((x) => x.manual)!;
    expect([w.start, w.end]).toEqual([SESSION.start, SESSION.end]);
    expect(w.maxHr).toBe(140);
    expect(w.avgHr).toBeGreaterThanOrEqual(118);
    expect(w.avgHr).toBeLessThanOrEqual(140);
    // Pauses are not cut out: every second of the span has a zone.
    expect(w.zones.reduce((a, b) => a + b, 0)).toBe(SESSION.end - SESSION.start);
    const inner = auto.workouts[0];
    expect(w.strain).toBeGreaterThan(inner.strain);
    expect(w.calories).toBeGreaterThan(inner.calories);
  });

  test('a detected bout overlapping a timed span is dropped, the others kept', () => {
    expect(timed.workouts.map((w) => [w.start, w.end, !!w.manual])).toEqual([
      [SESSION.start, SESSION.end, true],
      [...EVENING_WALK, false],
    ]);
  });

  test('timed minutes are billed as effort even where the wrist does not walk', () => {
    // 21 still minutes at 118 bpm (12:55–13:09, 13:43–13:50) now count as exercise.
    expect(timed.metrics.calories!).toBeGreaterThan(auto.metrics.calories! + 100);
    // Strain was never gated by motion.
    expect(timed.metrics.strain).toBe(auto.metrics.strain);
  });

  test('stress is not scored during a timed span', () => {
    const bucket = (ts: number) => (ts - D) / 300;
    const still = bucket(at(13)); // 13:00–13:05: still wrist at 118 bpm, below the effort HR
    expect(auto.metrics.stress!.series[still]).toBeGreaterThanOrEqual(0);
    expect(timed.metrics.stress!.series[still]).toBe(ACTIVITY);
    expect(timed.metrics.stress!.series[bucket(at(13, 45))]).toBe(ACTIVITY);
    expect(timed.metrics.stress!.series[bucket(at(14))]).toBeGreaterThanOrEqual(0);
  });

  test('a timed span the day does not own (started the day before) still bills effort and blanks stress', () => {
    const before: ManualSpan = { start: D - 30 * M, end: D + 30 * M, paused: 0 };
    const hr = Array.from({ length: 2 * H }, (_, i) => ({ ts: D - H + i, bpm: 118 }));
    const gravity = hr.map((h) => ({ ts: h.ts, x: (h.ts % 2) * 0.05, y: 0, z: 1 }));
    const run = (manual: ManualSpan[]) =>
      analyzeDay({
        day: '2026-12-10',
        dayStart: D,
        dayEnd: D + 24 * H,
        now: D + H,
        hr,
        rr: [],
        gravity,
        profile: DEFAULT_PROFILE,
        maxHr: 190,
        history,
        manual,
      });
    const owned = run([before]);
    expect(owned.workouts).toEqual([]);
    expect(owned.metrics.calories!).toBeGreaterThan(run([]).metrics.calories!);
    expect(owned.metrics.stress!.series[0]).toBe(ACTIVITY);
  });

  test('no stored HR over the span: no workout yet', () => {
    expect(manualWorkout([], SESSION, 55, 190, DEFAULT_PROFILE)).toBeNull();
  });

  test('stressDay marks buckets touching a workout as activity', () => {
    const hr = Array.from({ length: 3600 }, (_, i) => ({ ts: i, bpm: 100 }));
    const base = { from: 0, to: 3600, hr, rr: [], gravity: [], restingHr: 55, stressRef: 66, baselineHrv: null, maxHr: 190 };
    expect(stressDay(base).active).toBe(0);
    const d = stressDay({ ...base, workouts: [[610, 1210]] });
    expect(d.series.slice(1, 5)).toEqual([expect.any(Number), ACTIVITY, ACTIVITY, ACTIVITY]);
    expect(d.series[1]).toBeGreaterThanOrEqual(0);
    expect(d.active).toBe(15);
  });
});
