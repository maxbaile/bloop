/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';

import { restingHrOf, stageEpochs, type Epoch } from '../analytics/sleep';
import type { HRSample, StageSegment } from '../analytics/types';

/** Deterministic noise in [−1, 1]. */
function noise(seed: number) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s / 2147483647) * 2 - 1;
  };
}

/**
 * A synthetic 8-h night of 90-min cycles: early cycles carry a long, flat, low-HR stretch (deep),
 * later ones a long, irregular, higher-HR stretch (REM) ended by a turn of the wrist; light sleep
 * in between. `drift` adds a slowly easing HR offset (bpm at lights-out, gone after `driftH` h),
 * as after a few drinks.
 */
function night(seed: number, drift = 0, driftH = 4): Epoch[] {
  const rnd = noise(seed);
  const n = 8 * 120;
  return Array.from({ length: n }, (_, i) => {
    const cycle = Math.floor(i / 180);
    const k = i % 180;
    const deepLen = Math.max(0, 70 - cycle * 18);
    const remLen = 15 + cycle * 9;
    const deep = k >= 20 && k < 20 + deepLen;
    const rem = k >= 180 - remLen - 6 && k < 174;
    const turn = k >= 174 && k < 177;
    const base = 54 + (deep ? -4 : rem ? 5 : 0) + Math.max(0, drift * (1 - i / (driftH * 120)));
    const wobble = deep ? 0.4 * rnd() : rem ? 4 * rnd() + 3 * Math.sin(i / 2) : 1.5 * rnd();
    return {
      ts: i * 30,
      hasData: true,
      still: turn ? 0.4 : 1,
      move: turn ? 0.08 : rem ? 0.003 + 0.002 * Math.abs(rnd()) : 0.0015 + 0.0005 * Math.abs(rnd()),
      hr: base + wobble,
    };
  });
}

const shares = (stages: string[]) => {
  const asleep = stages.filter((s) => s !== 'wake').length;
  const of = (st: string) => stages.filter((s) => s === st).length / asleep;
  return { wake: stages.filter((s) => s === 'wake').length / stages.length, light: of('light'), deep: of('deep'), rem: of('rem') };
};

describe('stage model on a synthetic night', () => {
  for (const seed of [1, 7, 42]) {
    test(`stage shares stay plausible (seed ${seed})`, () => {
      const s = shares(stageEpochs(night(seed)));
      expect(s.wake).toBeLessThan(0.2);
      expect(s.light).toBeGreaterThan(0.3);
      expect(s.light).toBeLessThan(0.75);
      // Calibrated toward WHOOP / EEG-headband shares: deep ~20 % of sleep, REM ~20–30 %.
      expect(s.deep).toBeGreaterThan(0.12);
      expect(s.deep).toBeLessThan(0.32);
      expect(s.rem).toBeGreaterThan(0.1);
      expect(s.rem).toBeLessThan(0.38);
    });
  }

  test('a slowly easing raised HR (alcohol) still leaves REM in the second half', () => {
    const stages = stageEpochs(night(3, 20, 4));
    const half = stages.length / 2;
    const remLate = stages.slice(half).filter((s) => s === 'rem').length / half;
    expect(remLate).toBeGreaterThan(0.08);
    expect(shares(stages).rem).toBeGreaterThan(0.05);
  });

  test('a 10-h night stages well within budget', () => {
    const ep = [...night(5), ...night(6).slice(0, 240)].map((e, i) => ({ ...e, ts: i * 30 }));
    stageEpochs(ep); // warm-up
    const t0 = performance.now();
    stageEpochs(ep);
    expect(performance.now() - t0).toBeLessThan(300);
  });
});

describe('sleep onset', () => {
  test('a still sleeper whose HR eases down is not in deep sleep from the first minutes', () => {
    // Deep-looking from the first epoch: the synthetic night minus its first 10 min of light sleep.
    const stages = stageEpochs(night(7, 12, 1).slice(20));
    expect(stages.slice(0, 20)).not.toContain('deep');
    expect(stages.slice(20, 120)).toContain('deep'); // it still comes, later
  });
});

describe('resting HR', () => {
  // 8 h at 1 Hz: light at 70 bpm, an early deep period at 50, a late one at 60.
  const t0 = 1_800_000_000;
  const H = 3600;
  const early: [number, number] = [t0 + 0.5 * H, t0 + 1.5 * H];
  const late: [number, number] = [t0 + 5 * H, t0 + 5 * H + 40 * 60];
  const inside = (t: number, [a, b]: [number, number]) => t >= a && t < b;
  const hr: HRSample[] = Array.from({ length: 8 * H }, (_, i) => {
    const ts = t0 + i;
    return { ts, bpm: inside(ts, early) ? 50 : inside(ts, late) ? 60 : 70 };
  });
  const seg = (stage: StageSegment['stage'], start: number, end: number): StageSegment => ({ stage, start, end });
  const segs = [
    seg('light', t0, early[0]),
    seg('deep', ...early),
    seg('light', early[1], late[0]),
    seg('deep', ...late),
    seg('light', late[1], t0 + 8 * H),
  ];

  test('is the deep-sleep HR, weighted toward the last deep period', () => {
    const rhr = restingHrOf(hr, t0, t0 + 8 * H, segs)!;
    expect(rhr).toBeGreaterThan(55); // nearer the last deep period's 60 than the early one's 50
    expect(rhr).toBeLessThan(60);
  });
  test('falls back to the lowest 5-min HR without deep sleep', () => {
    const noDeep = segs.map((s) => ({ ...s, stage: 'light' as const }));
    expect(restingHrOf(hr, t0, t0 + 8 * H, noDeep)).toBe(50);
    expect(restingHrOf(hr, t0, t0 + 8 * H)).toBe(50);
  });
  test('stays within a few bpm of the night floor when deep sleep sits at a raised HR', () => {
    // Only the early deep period, at 80 bpm, over a night that settles at 50: capped at 50 + 8.
    const raised = hr.map((s) => (inside(s.ts, early) ? { ...s, bpm: 80 } : inside(s.ts, late) ? { ...s, bpm: 50 } : s));
    const earlyOnly = segs.map((s) => (s.start === late[0] ? { ...s, stage: 'light' as const } : s));
    expect(restingHrOf(raised, t0, t0 + 8 * H, earlyOnly)).toBe(58);
  });
  test('falls back when deep sleep holds too little HR', () => {
    const sparse = hr.filter((s) => !inside(s.ts, early) && !inside(s.ts, late));
    expect(restingHrOf(sparse, t0, t0 + 8 * H, segs)).toBe(70);
  });
});
