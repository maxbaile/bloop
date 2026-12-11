/// <reference types="bun" />
/**
 * Answers to "C'était quoi ?" on detected activities: matching a label to a bout, the effect of each
 * answer on the day, and the k-NN that learns from them.
 */
import { describe, expect, test } from 'bun:test';

import {
  AUTO_DIST,
  boutFeatures,
  classify,
  labelFor,
  labelWorkouts,
  SUGGEST_DIST,
  withAnswer,
} from '@/lib/analytics/activity-learn';
import { analyzeDay, type DayHistory } from '@/lib/analytics/engine';
import { ACTIVITY } from '@/lib/analytics/stress';
import {
  DEFAULT_PROFILE,
  type GravitySample,
  type HRSample,
  type LabelAnswer,
  type Workout,
  type WorkoutLabel,
} from '@/lib/analytics/types';

const D = 1_796_857_200; // a local midnight; only differences matter
const H = 3600;
const M = 60;
const at = (h: number, m = 0) => D + h * H + m * M;

/** 40 min at 150 bpm with a walking wrist (as a hot shower or a drive can look). */
const BOUT = [at(17), at(17, 40)];

function day(): { hr: HRSample[]; gravity: GravitySample[] } {
  const hr: HRSample[] = [];
  const gravity: GravitySample[] = [];
  for (let t = D; t < at(19); t++) {
    const inBout = t >= BOUT[0] && t < BOUT[1];
    hr.push({ ts: t, bpm: inBout ? 150 : 65 });
    gravity.push({ ts: t, x: (t % 2) * (inBout ? 0.4 : 0.05), y: 0, z: 1 });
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

const streams = day();
const analyze = (labels?: WorkoutLabel[]) =>
  analyzeDay({
    day: '2026-12-10',
    dayStart: D,
    dayEnd: D + 24 * H,
    now: at(19),
    ...streams,
    rr: [],
    profile: DEFAULT_PROFILE,
    maxHr: 190,
    history,
    labels,
  });

const label = (answer: LabelAnswer, start: number, end: number, features: number[] | null = null, at = 0): WorkoutLabel => ({
  ...answer,
  start,
  end,
  features,
  at,
});
const SHOWER: LabelAnswer = { kind: 'not', type: 'shower' };
const DRIVE: LabelAnswer = { kind: 'not', type: 'drive' };
const WALK: LabelAnswer = { kind: 'activity', type: 'walk' };
const bucket = (ts: number) => (ts - D) / 300;

describe('label matching', () => {
  test('a label belongs to a bout overlapping ≥ 50 % of the shorter span, edges moved or not', () => {
    const w = { start: 1000, end: 3400 };
    expect(labelFor(w, [label(SHOWER, 1000, 3400)])).not.toBeNull();
    // Recompute moved the edges a couple of minutes.
    expect(labelFor(w, [label(SHOWER, 1120, 3520)])).not.toBeNull();
    // A short label inside a longer bout: the shorter span is the reference.
    expect(labelFor(w, [label(SHOWER, 2000, 2600)])).not.toBeNull();
    // Overlapping less than half the shorter span, or not at all.
    expect(labelFor(w, [label(SHOWER, 2500, 6000)])).toBeNull();
    expect(labelFor(w, [label(SHOWER, 3400, 5000)])).toBeNull();
  });

  test('the best-overlapping label wins', () => {
    const w = { start: 1000, end: 3400 };
    const best = label(WALK, 1100, 3400);
    expect(labelFor(w, [label(SHOWER, 1000, 2400), best])).toBe(best);
  });
});

describe('effects of an answer on the day', () => {
  const plain = analyze();

  test('unlabelled, the bout is a listed workout, unconfirmed, with features', () => {
    expect(plain.workouts.map((w) => [w.start, w.end])).toEqual([BOUT]);
    const w = plain.workouts[0];
    expect(w.labelled).toBeUndefined();
    expect(w.features).toHaveLength(9);
    expect(plain.dismissed).toEqual([]);
  });

  test('"activity / walk" keeps the workout and gives it its type', () => {
    const r = analyze([label(WALK, BOUT[0] + 60, BOUT[1] + 60)]);
    expect(r.workouts).toHaveLength(1);
    expect(r.workouts[0]).toMatchObject({ type: 'walk', labelled: 'user' });
    expect(r.metrics.strain).toBe(plain.metrics.strain);
  });

  test('"not / shower" drops the listing only: strain, calories and stress stay', () => {
    const r = analyze([label(SHOWER, BOUT[0], BOUT[1])]);
    expect(r.workouts).toEqual([]);
    expect(r.dismissed).toHaveLength(1);
    expect(r.dismissed[0]).toMatchObject({ dismissed: 'shower', labelled: 'user' });
    expect(r.metrics.strain).toBe(plain.metrics.strain);
    expect(r.metrics.calories).toBe(plain.metrics.calories);
    expect(r.metrics.maxHr).toBe(plain.metrics.maxHr);
    expect(r.metrics.stress).toEqual(plain.metrics.stress);
  });

  test('"not / drive" drops it and takes its HR out of strain, calories and zones; stress stays blank', () => {
    const r = analyze([label(DRIVE, BOUT[0], BOUT[1])]);
    expect(r.workouts).toEqual([]);
    expect(r.dismissed[0]).toMatchObject({ dismissed: 'drive' });
    expect(r.metrics.strain!).toBeLessThan(plain.metrics.strain! - 3);
    // 40 min of effort billed at BMR instead.
    expect(r.metrics.calories!).toBeLessThan(plain.metrics.calories! - 200);
    expect(r.metrics.maxHr).toBe(65);
    expect(r.metrics.zones.reduce((a, b) => a + b, 0)).toBe(0);
    for (let t = BOUT[0]; t < BOUT[1]; t += 300) expect(r.metrics.stress!.series[bucket(t)]).toBe(ACTIVITY);
    expect(r.metrics.stress!.series[bucket(at(18))]).toBeGreaterThanOrEqual(0);
  });

  test('a timed session takes a type, never "not an activity"', () => {
    const manual: Workout = { start: 0, end: 600, avgHr: 120, maxHr: 130, strain: 5, calories: 80, zones: [0, 0, 0, 0, 0], manual: true };
    expect(labelWorkouts([manual], [label({ kind: 'activity', type: 'strength' }, 0, 600)])[0]).toMatchObject({ type: 'strength' });
    const w = labelWorkouts([manual], [label(SHOWER, 0, 600)])[0];
    expect(w.dismissed).toBeUndefined();
    expect(withAnswer(manual, SHOWER, 'user').dismissed).toBeUndefined();
  });
});

describe('features', () => {
  test('a walking bout: hour, duration, HR reserve, wrist motion', () => {
    const f = boutFeatures(streams.hr, streams.gravity, BOUT[0], BOUT[1], 55, 190, D)!;
    const hour = ((Math.atan2(f[0], f[1]) * 12) / Math.PI + 24) % 24;
    expect(hour).toBeCloseTo(17, 5);
    expect(f[2]).toBe(40);
    expect(f[3]).toBeCloseTo((150 - 55) / 135, 5);
    expect(f[6]).toBeCloseTo(0.4, 5);
    expect(f[7]).toBe(1);
    // The wrist keeps one mean orientation from minute to minute.
    expect(f[8]).toBeLessThan(0.01);
  });

  test('no gravity: no features', () => {
    expect(boutFeatures(streams.hr, [], BOUT[0], BOUT[1], 55, 190, D)).toBeNull();
  });
});

describe('k-NN', () => {
  // Features are 9-dimensional; FEATURE_SCALE floors make small shifts meaningful.
  const x = [0, 1, 40, 0.6, 0.7, 3, 0.3, 0.8, 0.1];
  /** x moved by `z` floor units on every feature (distance ≈ z). */
  const near = (z: number) => {
    const floor = [0.3, 0.3, 5, 0.05, 0.05, 2, 0.03, 0.1, 0.05];
    return x.map((v, i) => v + z * floor[i]);
  };
  const L = (a: LabelAnswer, f: number[], i: number) => label(a, i * 10_000, i * 10_000 + 2400, f, i);

  test('fewer than two labels: nothing', () => {
    expect(classify(x, [L(SHOWER, x, 0)])).toBeNull();
  });

  test('two close agreeing labels: suggested, not applied', () => {
    const v = classify(x, [L(SHOWER, near(0.1), 0), L(SHOWER, near(-0.1), 1)]);
    expect(v).toMatchObject({ answer: SHOWER, auto: false });
  });

  test('three close agreeing labels: applied automatically', () => {
    const v = classify(x, [L(SHOWER, near(0.1), 0), L(SHOWER, near(-0.1), 1), L(SHOWER, near(0.05), 2)]);
    expect(v).toMatchObject({ answer: SHOWER, auto: true });
  });

  test('three agreeing labels beyond the auto distance but within the suggest one: suggested only', () => {
    const mid = (AUTO_DIST + SUGGEST_DIST) / 2;
    const labels = [L(SHOWER, near(mid), 0), L(SHOWER, near(-mid), 1), L(SHOWER, near(mid * 1.05), 2)];
    expect(classify(x, labels)).toMatchObject({ answer: SHOWER, auto: false });
  });

  test('nearest labels disagree, or are far: nothing', () => {
    expect(classify(x, [L(SHOWER, near(0.1), 0), L(WALK, near(-0.1), 1)])).toBeNull();
    // Both on one side: around x, labels spread on either side would widen the scale itself.
    const far = SUGGEST_DIST * 1.5;
    expect(classify(x, [L(SHOWER, near(far), 0), L(SHOWER, near(far * 1.1), 1)])).toBeNull();
  });

  test('a third disagreeing neighbour keeps the suggestion but blocks the automatic answer', () => {
    const v = classify(x, [L(SHOWER, near(0.05), 0), L(SHOWER, near(-0.05), 1), L(WALK, near(0.1), 2), L(SHOWER, near(2), 3)]);
    expect(v).toMatchObject({ answer: SHOWER, auto: false });
  });
});

describe('learning on the day', () => {
  const features = analyze().workouts[0].features!;
  /** Three earlier bouts answered "shower", with the same features as today's. */
  const showers = [1, 2, 3].map((d) => label(SHOWER, BOUT[0] - d * 24 * H, BOUT[1] - d * 24 * H, features, d));

  test('three matching shower labels classify today’s bout automatically', () => {
    const r = analyze(showers);
    expect(r.workouts).toEqual([]);
    expect(r.dismissed[0]).toMatchObject({ dismissed: 'shower', labelled: 'auto' });
  });

  test('two only suggest it: still listed, unconfirmed', () => {
    const r = analyze(showers.slice(0, 2));
    expect(r.workouts[0]).toMatchObject({ suggest: SHOWER });
    expect(r.workouts[0].labelled).toBeUndefined();
  });

  test('an explicit label beats the automatic one', () => {
    const r = analyze([...showers, label(WALK, BOUT[0], BOUT[1], features, 9)]);
    expect(r.dismissed).toEqual([]);
    expect(r.workouts[0]).toMatchObject({ type: 'walk', labelled: 'user' });
    expect(r.workouts[0].suggest).toBeUndefined();
  });
});
