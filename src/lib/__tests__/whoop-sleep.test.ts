/// <reference types="bun" />
/**
 * WHOOP's sleep features: Sleep Performance as a composite, Sleep Consistency over 4 days, the
 * need by source (learned base, nap credit), nightly HRV weighted toward deep sleep and the end of
 * the night, the user's sleep edits applied over detection, the planner and goal alarm, the
 * sleep-edit migration and the demo that shows it all.
 */
import { Database } from 'bun:sqlite';
import { beforeEach, describe, expect, mock, test } from 'bun:test';

import { bankedSleep, goalWake, GOAL_GRACE_S } from '@/lib/alarm';
import { analyzeDay, type DayInput } from '@/lib/analytics/engine';
import { clockOf, tonight } from '@/lib/analytics/home-view';
import { beatsOf } from '@/lib/analytics/hrv';
import { sessionHrv } from '@/lib/analytics/sleep';
import {
  applySleepEdits,
  clampSpan,
  editErrors,
  editLimits,
  editOf,
  nextEdit,
  reshapeSession,
  stepTime,
} from '@/lib/analytics/sleep-edits';
import { learnedBaseline, NEED, needTotal, nextNeedParts, sleepNeedParts } from '@/lib/analytics/sleep-need';
import {
  goalMinutes,
  hoursVsNeeded,
  latencyOf,
  PERFORMANCE_WEIGHTS,
  previousDayStarts,
  restorativeOf,
  sleepConsistency,
  sleepPerformanceOf,
  sleepStressShare,
  stageShare,
} from '@/lib/analytics/sleep-score';
import { median } from '@/lib/analytics/stats';
import {
  DEFAULT_PROFILE,
  type GravitySample,
  type HRSample,
  type RRSample,
  type SleepEdit,
  type SleepSession,
  type StageSegment,
} from '@/lib/analytics/types';

// database.ts imports expo-sqlite (native); the tests drive it with bun:sqlite instead.
mock.module('expo-sqlite', () => ({ openDatabaseAsync: async () => null }));
const dbm = await import('@/lib/db/database');
const { runningSleep } = await import('@/lib/alarm-goal');

const H = 3600;
const M = 60;
/** Local midnight of 10 Dec 2026, whatever the test machine's time zone. */
const D = new Date(2026, 11, 10).getTime() / 1000;
const profile = { ...DEFAULT_PROFILE, sleepNeedHours: 7.5 };

const session = (start: number, end: number, extra: Partial<SleepSession> = {}): SleepSession => ({
  start,
  end,
  inBed: (end - start) / 60,
  asleep: (end - start) / 60,
  light: (end - start) / 60,
  deep: 0,
  rem: 0,
  awake: 0,
  efficiency: 1,
  disturbances: 0,
  restingHr: 55,
  hrv: 50,
  stages: [{ stage: 'light', start, end }],
  isNap: false,
  ...extra,
});

describe('Sleep Performance composite', () => {
  test('weights the four components and renormalizes over those measured', () => {
    expect(PERFORMANCE_WEIGHTS.hours + PERFORMANCE_WEIGHTS.consistency + PERFORMANCE_WEIGHTS.efficiency + PERFORMANCE_WEIGHTS.stress).toBeCloseTo(1);
    expect(sleepPerformanceOf({ hours: 100, consistency: 100, efficiency: 100, stress: 0 })).toBe(100);
    // 0.6·80 + 0.15·90 + 0.15·90 + 0.1·(100 − 10) = 84
    expect(sleepPerformanceOf({ hours: 80, consistency: 90, efficiency: 90, stress: 10 })).toBe(84);
    // Without consistency and stress: (0.6·80 + 0.15·90) / 0.75 = 82
    expect(sleepPerformanceOf({ hours: 80, consistency: null, efficiency: 90, stress: null })).toBe(82);
    expect(sleepPerformanceOf({ hours: null, consistency: 90, efficiency: 90, stress: 0 })).toBe(null);
  });

  test('hours vs. needed is capped at 100 %', () => {
    expect(hoursVsNeeded(400, 480)).toBe(83);
    expect(hoursVsNeeded(540, 480)).toBe(100);
    expect(hoursVsNeeded(400, 0)).toBe(null);
  });

  test('sleep stress is the share of measured buckets at 2 or more', () => {
    expect(sleepStressShare({ series: [0.2, 2.4, -1, 1.1, 2, -2], avg: null, low: 0, medium: 0, high: 0, active: 0 })).toBe(50);
    expect(sleepStressShare({ series: [-1, -1], avg: null, low: 0, medium: 0, high: 0, active: 0 })).toBe(null);
  });

  test('restorative sleep, latency and stage shares', () => {
    const s = session(0, 8 * H, { asleep: 450, inBed: 480, awake: 30, light: 240, deep: 90, rem: 120 });
    expect(restorativeOf(s)).toEqual({ minutes: 210, pct: 47 });
    expect(stageShare(s, 'deep')).toBe(20);
    expect(stageShare(s, 'awake')).toBe(6);
    const stages: StageSegment[] = [
      { stage: 'wake', start: 0, end: 900 },
      { stage: 'light', start: 900, end: 4000 },
      { stage: 'wake', start: 4000, end: 4100 },
    ];
    expect(latencyOf(stages)).toBe(15);
    // Starts asleep: the time awake before was not seen.
    expect(latencyOf([{ stage: 'light', start: 0, end: 60 }])).toBeNull();
  });
});

describe('Sleep Consistency', () => {
  const days = previousDayStarts(D, 4);
  const night = (k: number, bed: number, wake: number) => ({ start: days[k] + bed * H, end: days[k] + wake * H });

  test('the 4 days are the local midnights before, oldest first', () => {
    expect(days).toHaveLength(4);
    expect(days[3]).toBe(D);
    expect(new Date(days[0] * 1000).getDate()).toBe(7);
  });

  test('the same hours every night score 100 %', () => {
    const sleeps = [0, 1, 2, 3].map((k) => night(k, -1, 7));
    expect(sleepConsistency(sleeps, days, D + 12 * H)).toBe(100);
  });

  test('one night an hour late scores ~89 %, two hours ~80 %', () => {
    const late = (h: number) => [night(0, -1, 7), night(1, -1, 7), night(2, -1, 7), night(3, -1 + h, 7 + h)];
    // Slots asleep on any day: 36 (an hour later than the other nights at both ends); the 8 off by one
    // night agree on 3 of the 6 day pairs: (28 + 8 × 0.5) / 36.
    expect(sleepConsistency(late(1), days, D + 12 * H)).toBe(Math.round((32 / 36) * 100));
    expect(sleepConsistency(late(2), days, D + 12 * H)).toBe(80);
  });

  test('naps count: a nap at the same time each day keeps it, one alone lowers it', () => {
    const nights = [0, 1, 2, 3].map((k) => night(k, -1, 7));
    // A nap is in the window of the next day (noon to noon): the 11:00 nap of day k is in day k's.
    const naps = [0, 1, 2, 3].map((k) => night(k, 10, 10.5));
    expect(sleepConsistency([...nights, ...naps], days, D + 12 * H)).toBe(100);
    expect(sleepConsistency([...nights, naps[3]], days, D + 12 * H)).toBeLessThan(100);
  });

  test('days without a sleep are left out; fewer than 2 days: null; slots after now are unknown', () => {
    expect(sleepConsistency([night(3, -1, 7)], days, D + 12 * H)).toBe(null);
    expect(sleepConsistency([night(2, -1, 7), night(3, -1, 7)], days, D + 12 * H)).toBe(100);
    // At 06:00, the last night's wake at 07:00 is not known yet: only slots before are compared.
    const sleeps = [night(0, -1, 6), night(1, -1, 6), night(2, -1, 6), night(3, -1, 7)];
    expect(sleepConsistency(sleeps, days, D + 6 * H)).toBe(100);
    expect(sleepConsistency(sleeps, days, D + 12 * H)).toBeLessThan(100);
  });
});

describe('Sleep Need by source', () => {
  const nights = (n: number, mainSleep: number, unconstrained: boolean) =>
    Array.from({ length: n }, () => ({ mainSleep, unconstrained }));

  test('baseline: the profile until 14 nights, then blended with the unconstrained nights', () => {
    expect(learnedBaseline(nights(13, 510, true))).toBe(null);
    expect(learnedBaseline([...nights(11, 420, false), ...nights(3, 510, true)])).toBe(null);
    expect(learnedBaseline([...nights(10, 420, false), ...nights(4, 510, true)])).toBe(510);
    // Clamped to 6–10 h.
    expect(learnedBaseline(nights(14, 700, true))).toBe(NEED.learnedRange[1]);
    const p = sleepNeedParts(profile, undefined, [...nights(10, 420, false), ...nights(4, 510, true)]);
    expect(p).toEqual({ base: 480, learned: true, strain: 0, debt: 0, naps: 0 }); // (450 + 510) / 2
  });

  test('strain, debt (from the main sleep), and the nap credit', () => {
    const prev = { strain: 16, sleepNeed: 480, sleepMinutes: 470, mainSleep: 380 };
    const p = sleepNeedParts(profile, prev, [], 40);
    // Strain 16 → 30 min; debt 30 % of the 100 min the main sleep left: 30 min; 40 min of nap.
    expect(p).toEqual({ base: 450, learned: false, strain: 30, debt: 30, naps: 40 });
    expect(needTotal(p)).toBe(470);
    // Caps: strain 45 min, debt 60 min, nap credit half the base.
    expect(sleepNeedParts(profile, { strain: 21, sleepNeed: 600, mainSleep: 200 }, [], 600)).toMatchObject({
      strain: 45,
      debt: 60,
      naps: 225,
    });
  });

  test("tonight's need from today's row keeps today's base", () => {
    const today = { strain: 12, sleepNeed: 480, mainSleep: 480, needParts: { base: 495, learned: true, strain: 0, debt: 0, naps: 0 } };
    expect(nextNeedParts(profile, today, 30)).toEqual({ base: 495, learned: true, strain: 10, debt: 0, naps: 30 });
  });
});

describe('nightly HRV, weighted as WHOOP', () => {
  /** Beats alternating ±d ms around 1000 ms from t0 for `s` seconds: RMSSD 2d. */
  const alternating = (t0: number, s: number, d: number): RRSample[] =>
    beatsOf(Array.from({ length: Math.floor(s / 1.0) }, (_, i) => 1000 + (i % 2 ? d : -d)), t0);

  test('deep-sleep windows weigh more than the plain median', () => {
    const segs: StageSegment[] = [
      { stage: 'light', start: 0, end: 2 * H },
      { stage: 'deep', start: 2 * H, end: 3 * H },
      { stage: 'light', start: 3 * H, end: 6 * H },
    ];
    const rr = [...alternating(0, 2 * H, 15), ...alternating(2 * H, H, 30), ...alternating(3 * H, 3 * H, 15)];
    const hrv = sessionHrv(rr, segs)!;
    // Light: RMSSD 30, deep: 60; the median of windows is 30 (five hours of six are light).
    expect(hrv).toBeGreaterThan(36);
    expect(hrv).toBeLessThan(60);
  });

  test('later windows weigh more', () => {
    const segs: StageSegment[] = [{ stage: 'light', start: 0, end: 6 * H }];
    const early = sessionHrv([...alternating(0, 3 * H, 30), ...alternating(3 * H, 3 * H, 10)], segs)!;
    const late = sessionHrv([...alternating(0, 3 * H, 10), ...alternating(3 * H, 3 * H, 30)], segs)!;
    // Same windows, swapped halves: the night ending high reads higher.
    expect(late).toBeGreaterThan(40);
    expect(early).toBeLessThan(40);
  });

  test('wake is removed and a few noisy windows do not pull it', () => {
    const segs: StageSegment[] = [
      { stage: 'light', start: 0, end: 3 * H },
      { stage: 'wake', start: 3 * H, end: 3 * H + 30 * M },
      { stage: 'light', start: 3 * H + 30 * M, end: 6 * H },
    ];
    const rr = [
      ...alternating(0, 2 * H, 15),
      // Five noisy minutes (missed-beat jitter within the ectopic filter's 20 %).
      ...alternating(2 * H, 5 * M, 90),
      ...alternating(2 * H + 5 * M, H - 5 * M, 15),
      // Awake: high RMSSD, ignored.
      ...alternating(3 * H, 30 * M, 80),
      ...alternating(3 * H + 30 * M, 2.5 * H, 15),
    ];
    expect(sessionHrv(rr, segs)).toBeLessThanOrEqual(33);
    expect(sessionHrv([], segs)).toBe(null);
  });

  test('perfectly regular beats give a finite value, not NaN', () => {
    const segs: StageSegment[] = [{ stage: 'light', start: 0, end: 2 * H }];
    const rr = [...alternating(0, H, 0), ...alternating(H, H, 15)];
    const hrv = sessionHrv(rr, segs);
    expect(Number.isFinite(hrv)).toBe(true);
    expect(sessionHrv(alternating(0, 2 * H, 0), segs)).toBe(0);
  });
});

// ── Edits applied over detection ─────────────────────────────────────────────

type Phase = { until: number; bpm: (t: number) => number; still: boolean; rr?: number };

/** 1 Hz HR and gravity from D − 14 h through phases (relative to D), R-R where a phase has `rr` (±ms). */
function streams(phases: Phase[]): { hr: HRSample[]; gravity: GravitySample[]; rr: RRSample[] } {
  const hr: HRSample[] = [];
  const gravity: GravitySample[] = [];
  const rr: RRSample[] = [];
  let p = 0;
  let beat = (D - 14 * H) * 1000;
  for (let t = -14 * H; t < phases[phases.length - 1].until; t++) {
    while (t >= phases[p].until) p++;
    const ph = phases[p];
    const bpm = Math.round(ph.bpm(t));
    hr.push({ ts: D + t, bpm });
    gravity.push(ph.still ? { ts: D + t, x: 0, y: 0, z: 1 } : { ts: D + t, x: Math.sin(t) * 0.3, y: 0.1, z: 0.9 });
    if (ph.rr !== undefined) {
      for (let k = 0; beat < (D + t + 1) * 1000; k++) {
        const ms = 60000 / bpm + (Math.floor(beat / 1000) % 2 ? ph.rr : -ph.rr);
        if (beat >= (D + t) * 1000) rr.push({ ts: Math.floor(beat / 1000), ms: Math.round(ms) });
        beat += ms;
      }
    } else beat = (D + t + 1) * 1000;
  }
  return { hr, gravity, rr };
}

const asleep = (t: number) => 55 + 4 * Math.sin(t / 1500);
// Day before (awake), asleep 23:00 → 07:00, up, a 15-min doze at 13:00 (too short to detect), up.
const S = streams([
  { until: -1 * H, bpm: () => 78, still: false },
  { until: 7 * H, bpm: asleep, still: true, rr: 20 },
  { until: 13 * H, bpm: () => 80, still: false },
  { until: 13 * H + 15 * M, bpm: () => 60, still: true, rr: 25 },
  { until: 16 * H, bpm: () => 82, still: false },
]);

function day(edits: SleepEdit[] = [], dayStart = D): ReturnType<typeof analyzeDay> {
  const input: DayInput = {
    day: dayStart === D ? '2026-12-10' : '2026-12-09',
    dayStart,
    dayEnd: dayStart + 24 * H,
    now: D + 16 * H,
    hr: S.hr,
    rr: S.rr,
    gravity: S.gravity,
    profile,
    maxHr: 190,
    history: [],
    sleepEdits: edits,
  };
  return analyzeDay(input);
}

const edit = (e: Partial<SleepEdit>): SleepEdit => ({ kind: 'adjust', detStart: null, detEnd: null, start: null, end: null, nap: null, at: 0, ...e });

describe('sleep edits over detection', () => {
  const base = day();
  const night = base.sleeps.find((s) => !s.isNap)!;

  test('detection alone: the night, no nap', () => {
    expect(Math.abs(night.start - (D - H))).toBeLessThanOrEqual(10 * M);
    expect(Math.abs(night.end - (D + 7 * H))).toBeLessThanOrEqual(10 * M);
    expect(base.sleeps.filter((s) => s.isNap)).toHaveLength(0);
    expect(base.metrics.sleepPerformance).not.toBeNull();
    expect(night.hrv).not.toBeNull();
  });

  test('moved bounds win, the night is rebuilt from the streams, and survive re-detection', () => {
    // Made on a detection 10 min off from today's: still the same sleep.
    const moved = edit({ detStart: night.start + 10 * M, detEnd: night.end - 10 * M, start: D - 1.5 * H, end: D + 6 * H });
    const r = day([moved]);
    const mains = r.sleeps.filter((s) => !s.isNap);
    expect(mains).toHaveLength(1);
    const m = mains[0];
    expect(m.edited).toBe(true);
    expect([m.start, m.end]).toEqual([D - 1.5 * H, D + 6 * H]);
    // The half hour added before was awake and moving: in bed, not asleep (latency), and an hour off the end.
    expect(latencyOf(m.stages)).toBeGreaterThan(15);
    expect(m.asleep).toBeLessThan(night.asleep);
    expect(m.restingHr).not.toBeNull();
    expect(m.hrv).not.toBeNull();
    expect(r.metrics.mainSleep).toBe(Math.round(m.asleep));
    expect(r.metrics.sleepScore!.hours!).toBeLessThan(base.metrics.sleepScore!.hours! + 1);
  });

  test('an added nap counts as a nap, built from what was recorded', () => {
    const r = day([edit({ kind: 'add', start: D + 12 * H + 55 * M, end: D + 13 * H + 20 * M, nap: true })]);
    const naps = r.sleeps.filter((s) => s.isNap);
    expect(naps).toHaveLength(1);
    expect(naps[0].edited).toBe(true);
    expect(naps[0].asleep).toBeGreaterThan(0);
    expect(r.metrics.napMinutes).toBe(Math.round(naps[0].asleep));
    // It doesn't change last night's score: the night's need came before it.
    expect(r.metrics.sleepPerformance).toBe(base.metrics.sleepPerformance);
  });

  test('a deleted sleep stays out, and takes the night scores with it', () => {
    const r = day([edit({ kind: 'delete', detStart: night.start, detEnd: night.end })]);
    expect(r.sleeps).toHaveLength(0);
    expect(r.metrics.sleepPerformance).toBe(null);
    expect(r.metrics.sleepNeed).toBe(null);
    expect(r.metrics.hrv).toBe(null);
  });

  test('a sleep moved to end before midnight leaves this day for the day before', () => {
    const moved = edit({ detStart: night.start, detEnd: night.end, start: D - 3 * H, end: D - 10 * M });
    expect(day([moved]).sleeps.filter((s) => !s.isNap)).toHaveLength(0);
    const before = day([moved], D - 24 * H).sleeps;
    expect(before.map((s) => [s.start, s.end])).toEqual([[D - 3 * H, D - 10 * M]]);
  });

  test('of two overlapping edited spans the newer wins, and the shown sleep finds its edit', () => {
    const older = edit({ id: 1, kind: 'add', start: D + 13 * H, end: D + 14 * H, nap: true, at: 1 });
    const newer = edit({ id: 2, kind: 'add', start: D + 13.5 * H, end: D + 14.5 * H, nap: true, at: 2 });
    const built = (start: number, end: number) => session(start, end, { isNap: true });
    const out = applySleepEdits([], [older, newer], D, D + 24 * H, built);
    expect(out.map((x) => [x.start, x.end])).toEqual([[D + 13.5 * H, D + 14.5 * H]]);
    expect(editOf({ start: D + 13.5 * H, end: D + 14.5 * H }, [older, newer])).toBe(newer);
    // A shown span a few seconds off its edit still finds it.
    expect(editOf({ start: D + 13 * H, end: D + 14 * H - 20 }, [older])).toBe(older);
  });

  test('applySleepEdits keeps sleeps no edit touches', () => {
    const a = session(D - H, D + 7 * H);
    const b = session(D + 14 * H, D + 15 * H, { isNap: true });
    const out = applySleepEdits([a, b], [edit({ kind: 'delete', detStart: b.start, detEnd: b.end })], D, D + 24 * H, () => null);
    expect(out).toEqual([a]);
  });
});

describe('edit records', () => {
  const shown = { start: 1000, end: 9000 };

  test('a first adjustment keeps the detected span; a second one keeps it too', () => {
    const first = nextEdit(shown, null, { start: 700, end: 9000 }, 5)!;
    expect(first).toEqual({ kind: 'adjust', detStart: 1000, detEnd: 9000, start: 700, end: 9000, nap: null, at: 5 });
    const again = nextEdit({ start: 700, end: 9000, edited: true }, { ...first, id: 3 }, { start: 600, end: 9300 }, 6)!;
    expect(again).toEqual({ id: 3, kind: 'adjust', detStart: 1000, detEnd: 9000, start: 600, end: 9300, nap: null, at: 6 });
    expect(nextEdit({ start: 600, end: 9300, edited: true }, again, null, 7)).toMatchObject({ id: 3, kind: 'delete', detStart: 1000, detEnd: 9000 });
  });

  test('an added sleep deleted again leaves nothing', () => {
    const added = edit({ id: 4, kind: 'add', start: 1000, end: 2000, nap: true });
    expect(nextEdit({ start: 1000, end: 2000, edited: true }, added, null, 1)).toBe(null);
    expect(nextEdit({ start: 1000, end: 2000, edited: true }, added, { start: 900, end: 2000 }, 1)).toMatchObject({ kind: 'add', nap: true });
  });

  test('editErrors reports how far detection usually is (minutes)', () => {
    const edits = [
      edit({ detStart: 0, detEnd: 8 * H, start: -30 * M, end: 8 * H }),
      edit({ detStart: 0, detEnd: 8 * H, start: -10 * M, end: 8 * H + 20 * M }),
      edit({ detStart: 0, detEnd: 8 * H, start: 20 * M, end: 8 * H + 40 * M }),
      edit({ kind: 'add', start: 0, end: H }),
      edit({ kind: 'delete', detStart: 0, detEnd: H }),
    ];
    const e = editErrors(edits);
    expect(e.n).toBe(3);
    expect(e.onset).toEqual({ median: -10, meanAbs: 20 });
    expect(e.offset).toEqual({ median: 30, meanAbs: 30 });
    expect(editErrors([]).onset).toBe(null);
  });

  test('a stored sleep fitted to new bounds without its streams', () => {
    const s = session(1000, 1000 + 4 * H, {
      stages: [
        { stage: 'deep', start: 1000, end: 1000 + H },
        { stage: 'wake', start: 1000 + H, end: 1000 + H + 600 },
        { stage: 'rem', start: 1000 + H + 600, end: 1000 + 4 * H },
      ],
    });
    const r = reshapeSession(s, 1000 - 1800, 1000 + 2 * H);
    expect(r.edited).toBe(true);
    expect([r.inBed, r.light, r.deep, r.awake, r.rem]).toEqual([150, 30, 60, 10, 50]);
    expect(r.asleep).toBe(140);
    expect(r.disturbances).toBe(1);
  });

  test('the editor moves bounds by 5 min within sensible limits', () => {
    expect(stepTime(D + 7 * M, 5)).toBe(D + 10 * M);
    const dayB: [number, number] = [D, D + 24 * H];
    const orig = { start: D - H, end: D + 7 * H };
    const now = D + 10 * H;
    // The end at most 6 h from where it was found, and not after now.
    expect(editLimits(orig, dayB, now, orig.end).end).toEqual([D + H, now]);
    // A sleep of at least 20 min.
    expect(clampSpan({ start: D + 6 * H + 50 * M, end: D + 7 * H }, orig, dayB, now).start).toBe(D + 5 * H);
    expect(clampSpan({ start: D + 3 * H, end: D + 7 * H }, orig, dayB, now).start).toBe(D + 3 * H);
    // An added sleep ends in its day, at most 16 h long.
    const added = clampSpan({ start: D - 20 * H, end: D + 30 * H }, null, dayB, D + 40 * H);
    expect(added).toEqual({ start: D + 24 * H - 60 - 16 * H, end: D + 24 * H - 60 });
  });
});

describe('planner and goal alarm', () => {
  test('the goal sets the bedtime: Peak 100 %, Perform 85 %, Get By 75 %', () => {
    const today = { strain: 14, sleepNeed: 480, sleepMinutes: 480 };
    const peak = tonight(profile, today, 7 * 60, 0.9, 15 * 60);
    const perform = tonight(profile, today, 7 * 60, 0.9, 15 * 60, 'perform');
    const getby = tonight(profile, today, 7 * 60, 0.9, 15 * 60, 'getby');
    expect([peak.sleep, perform.sleep, getby.sleep]).toEqual([470, 400, 353]);
    expect(clockOf(perform.bedtime)).toBe('23:36'); // 7:00 − 400 / 0.9 min
    expect(goalMinutes(480, 'getby')).toBe(360);
    // An afternoon nap lowers tonight's need, so the bedtime moves later.
    expect(tonight(profile, today, 7 * 60, 0.9, 15 * 60, 'peak', 30).need).toBe(440);
  });

  test('banked sleep counts past the last sync for 30 min at most', () => {
    expect(bankedSleep({ asleep: 300, efficiency: 0.9 }, 1000, 1000 + 600)).toBeCloseTo(309);
    expect(bankedSleep({ asleep: 300, efficiency: 0.9 }, 1000, 1000 + 7200)).toBeCloseTo(327);
  });

  test('goal alarm: wakes once the goal is banked, at a light moment or after the grace', () => {
    const base = { need: 480, goal: 'perform' as const, now: 10_000 };
    expect(goalWake({ ...base, banked: 400, goodMoment: true, metSince: null })).toEqual({ met: false, wake: false });
    expect(goalWake({ ...base, banked: 410, goodMoment: true, metSince: null })).toEqual({ met: true, wake: true });
    expect(goalWake({ ...base, banked: 410, goodMoment: false, metSince: null })).toEqual({ met: true, wake: false });
    expect(goalWake({ ...base, banked: 410, goodMoment: false, metSince: 10_000 - GOAL_GRACE_S })).toEqual({ met: true, wake: true });
    expect(goalWake({ ...base, banked: null, goodMoment: true, metSince: null }).wake).toBe(false);
  });

  test('the running sleep is the one ending at the last data', () => {
    const a = session(0, 2 * H, { isNap: true });
    const b = session(5 * H, 12 * H);
    expect(runningSleep([a, b], 12 * H + 5 * M)).toBe(b);
    expect(runningSleep([a, b], 14 * H)).toBe(null);
  });
});

// ── Database ─────────────────────────────────────────────────────────────────

/** The expo-sqlite calls database.ts makes, on bun:sqlite. */
function adapter(raw: Database) {
  const args = (p: unknown[]) => (p.length === 1 && Array.isArray(p[0]) ? p[0] : p) as never[];
  const db = {
    execAsync: async (sql: string) => void raw.exec(sql),
    runAsync: async (sql: string, ...p: unknown[]) => void raw.prepare(sql).run(...args(p)),
    getAllAsync: async (sql: string, ...p: unknown[]) => raw.prepare(sql).all(...args(p)),
    getFirstAsync: async (sql: string, ...p: unknown[]) => raw.prepare(sql).get(...args(p)) ?? null,
    withTransactionAsync: async (fn: () => Promise<void>) => {
      raw.exec('BEGIN');
      try {
        await fn();
        raw.exec('COMMIT');
      } catch (e) {
        raw.exec('ROLLBACK');
        throw e;
      }
    },
  };
  return db as unknown as Parameters<typeof dbm.saveSleepEdit>[0];
}

describe('sleep edit migration', () => {
  let raw: Database;
  const migrate = (from: number, to: number) => {
    for (let v = from; v < to; v++) raw.exec(`BEGIN; ${dbm.MIGRATIONS[v]} PRAGMA user_version = ${v + 1}; COMMIT;`);
  };
  beforeEach(() => {
    raw = new Database(':memory:');
  });

  test('adds the sleep_edit table and keeps the stored sleeps', async () => {
    migrate(0, 11);
    raw.exec(`INSERT INTO sleep_session (start, day, json) VALUES (100, '2026-12-10', '{"start":100}')`);
    migrate(11, dbm.MIGRATIONS.length);
    expect(dbm.MIGRATIONS.length).toBe(13);
    const db = adapter(raw);
    expect((await dbm.loadSleeps(db, '2026-12-10', '2026-12-10')).map((s) => s.start)).toEqual([100]);
    expect(await dbm.loadSleepEdits(db)).toEqual([]);
  });

  test('stores, replaces and deletes edits; wipe empties them', async () => {
    migrate(0, dbm.MIGRATIONS.length);
    const db = adapter(raw);
    const id = await dbm.saveSleepEdit(db, edit({ detStart: 100, detEnd: 900, start: 50, end: 900, at: 1 }));
    const added = await dbm.saveSleepEdit(db, edit({ kind: 'add', start: 2000, end: 3000, nap: true, at: 2 }));
    expect(await dbm.loadSleepEdits(db)).toEqual([
      { id, kind: 'adjust', detStart: 100, detEnd: 900, start: 50, end: 900, nap: null, at: 1 },
      { id: added, kind: 'add', detStart: null, detEnd: null, start: 2000, end: 3000, nap: true, at: 2 },
    ]);
    await dbm.saveSleepEdit(db, edit({ id, kind: 'delete', detStart: 100, detEnd: 900, at: 3 }));
    expect((await dbm.loadSleepEdits(db)).find((e) => e.id === id)).toMatchObject({ kind: 'delete', start: null });
    await dbm.deleteSleepEdit(db, added);
    expect(await dbm.loadSleepEdits(db)).toHaveLength(1);
    await dbm.wipe(db);
    expect(await dbm.loadSleepEdits(db)).toEqual([]);
  });
});

describe('demo', () => {
  test('shows every new element: components, learned need, nap credit, edits', async () => {
    const raw = new Database(':memory:');
    for (let v = 0; v < dbm.MIGRATIONS.length; v++) raw.exec(`BEGIN; ${dbm.MIGRATIONS[v]} PRAGMA user_version = ${v + 1}; COMMIT;`);
    const db = adapter(raw);
    const { seedDemo } = await import('@/lib/demo/seed');
    await seedDemo(db, DEFAULT_PROFILE);
    const days = await dbm.loadDays(db, '2000-01-01', '2100-01-01');
    const last = days[days.length - 1];
    expect(days.length).toBe(21);
    expect(last.sleepScore).toMatchObject({ hours: expect.any(Number), consistency: expect.any(Number), efficiency: expect.any(Number) });
    expect(last.needParts?.learned).toBe(true);
    expect(days.some((d) => (d.needParts?.naps ?? 0) > 0)).toBe(true);
    expect(last.restorative).toBeGreaterThan(0);
    const sleeps = await dbm.loadSleeps(db, '2000-01-01', '2100-01-01');
    const lastNight = sleeps.filter((s) => !s.isNap).pop()!;
    expect(lastNight.edited).toBe(true);
    expect(latencyOf(lastNight.stages)).toBeGreaterThan(0);
    expect((await dbm.loadSleepEdits(db)).map((e) => e.kind)).toContain('adjust');
    // The weighted HRV is a typical value of the demo's nights.
    expect(median(days.map((d) => d.hrv).filter((v): v is number => v !== null))!).toBeGreaterThan(20);
  }, 60_000);
});
