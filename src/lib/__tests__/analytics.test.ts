/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';

import { analyzeDay, type DayHistory } from '../analytics/engine';
import { beatsOf, cleanRR, hrvRmssd, recentHrv, rmssd } from '../analytics/hrv';
import { recoveryBand, recoveryScore } from '../analytics/recovery';
import { stageEpochs } from '../analytics/sleep';
import { strainFromTrimp } from '../analytics/strain';
import { DEFAULT_PROFILE, type DayMetrics, type GravitySample, type HRSample, type RRSample } from '../analytics/types';
import { dayKey } from '../dates';
import { planDays, simulate } from '../demo/simulate';

describe('hrv', () => {
  test('rmssd textbook', () => {
    expect(rmssd([800, 810, 790, 820])).toBeCloseTo(Math.sqrt((100 + 400 + 900) / 3), 6);
  });
  test('ectopic beats are removed', () => {
    expect(Array.from(cleanRR(beatsOf([800, 805, 810, 400, 815, 812, 808])).v)).not.toContain(400);
  });
  test('no successive difference across a removed beat (two plateaux)', () => {
    // Audit case: 800 ms then 950 ms plateaux split by an invalid interval gave 24 ms of RMSSD.
    const rr = beatsOf([...Array(30).fill(800), 3000, ...Array(30).fill(950)]);
    expect(hrvRmssd(rr)).toBe(0);
  });
  test('the beat itself is not part of its local median', () => {
    const c = cleanRR(beatsOf([2000, 2000, 1600, 1600, 300, 300, 300]));
    expect(Array.from(c.v).filter((v) => !Number.isNaN(v)).length).toBeLessThan(7);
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
    // The simulator's rhr is the sleeping floor (its deep sleep sits 1 bpm below, light 3 above);
    // resting HR is a deep-sleep average, as WHOOP's, so it lands at or a little above the floor. The
    // stage model finds less deep sleep here than simulated: its stages are simpler than real ones.
    for (const r of results) {
      expect(r.metrics.restingHr! - r.truth.rhr).toBeGreaterThanOrEqual(-1);
      expect(r.metrics.restingHr! - r.truth.rhr).toBeLessThanOrEqual(5);
    }
  });

  test('calibrates first, then scores recovery', () => {
    expect(results[0].metrics.recovery).toBeNull();
    expect(results[0].metrics.baselineStatus).toBe('calibrating');
    expect(results.slice(5).every((r) => r.metrics.recovery !== null)).toBe(true);
  });

  test('the first Recovery comes on the fourth night, as the countdown says', () => {
    const fourth = results.findIndex((r) => r.metrics.nightsOfData === 4);
    expect(fourth).toBeGreaterThan(0);
    expect(results.slice(0, fourth).every((r) => r.metrics.recovery === null)).toBe(true);
    expect(results[fourth].metrics.recovery).not.toBeNull();
    expect(results[fourth].metrics.baselineStatus).toBe('provisional');
  });

  test("a workout's Strain does not drop after a night at a raised HR", () => {
    // A workout day with a baseline: raise last night's HR by 15 bpm (alcohol, say) and score again.
    const i = results.findIndex((r, k) => k >= 4 && k < results.length - 1 && r.truth.workout && r.mainStart);
    expect(i).toBeGreaterThan(0);
    const r = results[i];
    const input = {
      day: dayKey(new Date(r.truth.dayStart * 1000)),
      dayStart: r.truth.dayStart,
      dayEnd: r.truth.dayStart + 86400,
      now: Math.floor(now.getTime() / 1000),
      profile: DEFAULT_PROFILE,
      maxHr: 187,
      history: history.slice(0, i),
    };
    const raised = streams.hr.map((s) => (s.ts >= r.mainStart! && s.ts < r.mainEnd! ? { ...s, bpm: s.bpm + 15 } : s));
    const base = analyzeDay({ ...input, ...streams });
    const bad = analyzeDay({ ...input, ...streams, hr: raised });
    expect(bad.metrics.restingHr!).toBeGreaterThan(base.metrics.restingHr! + 5);
    const strainOf = (w: { strain: number }[]) => Math.max(...w.map((x) => x.strain));
    expect(base.workouts.length).toBeGreaterThan(0);
    expect(strainOf(bad.workouts)).toBe(strainOf(base.workouts));
  });

  test('workout days strain more than rest days', () => {
    const done = results.slice(0, -1); // today is partial
    const wo = done.filter((r) => r.truth.workout).map((r) => r.metrics.strain!);
    const rest = done.filter((r) => !r.truth.workout).map((r) => r.metrics.strain!);
    if (wo.length && rest.length) expect(Math.min(...wo)).toBeGreaterThan(Math.max(...rest));
  });
});

describe('day boundary', () => {
  // A sleep from 19:50 to 23:50, then awake: confirmed by data after midnight.
  const dayStart = 1_700_000_000 - (1_700_000_000 % 86400);
  const dayEnd = dayStart + 86400;
  const sleepFrom = dayEnd - 4 * 3600 - 600;
  const sleepTo = dayEnd - 600;
  const hr: HRSample[] = [];
  const gravity: GravitySample[] = [];
  const rr: RRSample[] = [];
  for (let t = dayStart + 12 * 3600; t < dayEnd + 3600; t++) {
    const asleep = t >= sleepFrom && t < sleepTo;
    hr.push({ ts: t, bpm: asleep ? 52 + (t % 7 === 0 ? 1 : 0) : 78 + (t % 5) });
    gravity.push(asleep ? { ts: t, x: 0, y: 0, z: 1 } : { ts: t, x: (t % 2) * 0.4, y: 0.1, z: 0.9 });
    if (asleep) rr.push({ ts: t, ms: 1150 + (t % 3) * 10 });
  }
  test('a sleep ending in the last 15 minutes of the day is kept', () => {
    const res = analyzeDay({
      day: dayKey(new Date(dayStart * 1000)),
      dayStart,
      dayEnd,
      now: dayEnd + 7200,
      hr,
      rr,
      gravity,
      profile: DEFAULT_PROFILE,
      maxHr: 187,
      history: [],
    });
    const main = res.sleeps.find((s) => !s.isNap);
    expect(main).toBeDefined();
    expect(Math.abs(main!.end - sleepTo)).toBeLessThan(1800);
  });
});

describe('sleep stage model', () => {
  // 7 h: a flat, low HR early (deep-like), an irregular, higher HR late (REM-like), still wrist.
  const n = 7 * 120;
  const ep = Array.from({ length: n }, (_, i) => {
    const late = i > n / 2;
    const wobble = late ? 6 * Math.sin(i / 3) : 0.3 * Math.sin(i / 7);
    return { ts: i * 30, hasData: i < n - 20, still: 1, move: 0.0015, hr: (late ? 60 : 52) + wobble };
  });
  const stages = stageEpochs(ep);
  const share = (st: string, a: number, b: number) => stages.slice(a, b).filter((s) => s === st).length / (b - a);
  test('deep sits early, REM late', () => {
    expect(share('deep', 0, n / 2)).toBeGreaterThan(share('deep', n / 2, n));
    expect(share('rem', n / 2, n)).toBeGreaterThan(share('rem', 0, n / 2));
  });
  test('epochs without data are wake', () => {
    expect(stages.slice(n - 20).every((s) => s === 'wake')).toBe(true);
  });
});

describe('recentHrv', () => {
  const t0 = 1_800_000_000;
  // 400 beats of ~800 ms alternating +-20 ms: RMSSD 40, all within 25 % of the 75 bpm HR.
  const rr = beatsOf(Array.from({ length: 400 }, (_, i) => (i % 2 ? 820 : 780)), t0);
  const hr: HRSample[] = Array.from({ length: 340 }, (_, i) => ({ ts: t0 + i, bpm: 75 }));
  const end = rr[rr.length - 1].ts;

  test('clean 5-min window gives a value stamped at the newest beat', () => {
    const r = recentHrv(rr, hr, end + 30);
    expect(r?.at).toBe(end);
    expect(r?.value).toBeGreaterThan(30);
    expect(r?.value).toBeLessThan(50);
  });
  test('data older than 10 min gives null', () => {
    expect(recentHrv(rr, hr, end + 601)).toBeNull();
  });
  test('too few beats gives null', () => {
    expect(recentHrv(rr.slice(0, 15), hr, rr[14].ts + 5)).toBeNull();
  });
});
