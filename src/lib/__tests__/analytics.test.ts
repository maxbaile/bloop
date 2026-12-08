/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';

import { analyzeDay, type DayHistory } from '../analytics/engine';
import { cleanRR, rmssd } from '../analytics/hrv';
import { recoveryBand, recoveryScore } from '../analytics/recovery';
import { strainFromTrimp } from '../analytics/strain';
import { DEFAULT_PROFILE, type DayMetrics } from '../analytics/types';
import { dayKey } from '../dates';
import { planDays, simulate } from '../demo/simulate';

describe('hrv', () => {
  test('rmssd textbook', () => {
    expect(rmssd([800, 810, 790, 820])).toBeCloseTo(Math.sqrt((100 + 400 + 900) / 3), 6);
  });
  test('ectopic beats are removed', () => {
    expect(cleanRR([800, 805, 810, 400, 815, 812, 808])).not.toContain(400);
  });
});

describe('scores', () => {
  test('strain scale anchors', () => {
    expect(strainFromTrimp(0)).toBe(0);
    expect(strainFromTrimp(7200)).toBeCloseTo(21, 6);
  });
  test('recovery is null without a baseline, rises with HRV', () => {
    const base = { mean: 60, sd: 8, n: 10 };
    const rhr = { mean: 52, sd: 2, n: 10 };
    expect(recoveryScore({ hrv: 60, restingHr: 52, sleepPerformance: 0.9, hrvBaseline: null, rhrBaseline: rhr })).toBeNull();
    const low = recoveryScore({ hrv: 40, restingHr: 56, sleepPerformance: 0.7, hrvBaseline: base, rhrBaseline: rhr })!;
    const mid = recoveryScore({ hrv: 60, restingHr: 52, sleepPerformance: 0.85, hrvBaseline: base, rhrBaseline: rhr })!;
    const high = recoveryScore({ hrv: 80, restingHr: 49, sleepPerformance: 1, hrvBaseline: base, rhrBaseline: rhr })!;
    expect(recoveryBand(low)).toBe('red');
    expect(recoveryBand(mid)).toBe('yellow');
    expect(recoveryBand(high)).toBe('green');
  });
});

describe('engine on simulated strap data', () => {
  const now = new Date(2026, 11, 8, 21, 0, 0);
  const plan = planDays(10, now, 3);
  const streams = simulate(plan, Math.floor(now.getTime() / 1000), 5);
  const history: DayHistory[] = [];
  const results: { truth: (typeof plan)[number]; metrics: DayMetrics; mainStart?: number; mainEnd?: number }[] = [];
  for (const d of plan) {
    const res = analyzeDay({
      day: dayKey(new Date(d.dayStart * 1000)),
      dayStart: d.dayStart,
      dayEnd: d.dayStart + 86400,
      now: Math.floor(now.getTime() / 1000),
      ...streams,
      profile: DEFAULT_PROFILE,
      maxHr: 187,
      history,
    });
    const main = res.sleeps.find((s) => !s.isNap);
    results.push({ truth: d, metrics: res.metrics, mainStart: main?.start, mainEnd: main?.end });
    history.push({ ...res.metrics });
  }

  test('finds every night within 30 min of truth', () => {
    for (const r of results) {
      expect(r.mainStart).toBeDefined();
      expect(Math.abs(r.mainStart! - r.truth.bedtime)).toBeLessThan(1800);
      expect(Math.abs(r.mainEnd! - r.truth.wake)).toBeLessThan(1800);
    }
  });

  test('resting HR tracks truth', () => {
    for (const r of results) expect(Math.abs(r.metrics.restingHr! - r.truth.rhr)).toBeLessThanOrEqual(3);
  });

  test('calibrates first, then scores recovery', () => {
    expect(results[0].metrics.recovery).toBeNull();
    expect(results[0].metrics.baselineStatus).toBe('calibrating');
    expect(results.slice(5).every((r) => r.metrics.recovery !== null)).toBe(true);
  });

  test('workout days strain more than rest days', () => {
    const done = results.slice(0, -1); // today is partial
    const wo = done.filter((r) => r.truth.workout).map((r) => r.metrics.strain!);
    const rest = done.filter((r) => !r.truth.workout).map((r) => r.metrics.strain!);
    if (wo.length && rest.length) expect(Math.min(...wo)).toBeGreaterThan(Math.max(...rest));
  });
});
