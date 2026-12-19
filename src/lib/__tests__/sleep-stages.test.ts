/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';

import { lowestHrOf, restingHrOf, shareOffset, stageEpochs, type Epoch } from '../analytics/sleep';
import { STAGE_MODEL } from '../analytics/sleep-model';
import { peakHr } from '../analytics/stats';
import type { HRSample } from '../analytics/types';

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
      jolts: 0,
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
      // Deep fills about a quarter of this night; the model is calibrated to laboratory shares, not to it.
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

describe('resting HR', () => {
  const t0 = 1_800_000_000;
  const H = 3600;
  // 8 h at 1 Hz: 3 h at 50 bpm, then 5 h at 56.
  const hr: HRSample[] = Array.from({ length: 8 * H }, (_, i) => ({ ts: t0 + i, bpm: i < 3 * H ? 50 : 56 }));

  test('is the median of the night', () => {
    expect(restingHrOf(hr, t0, t0 + 8 * H)).toBe(56);
    expect(lowestHrOf(hr, t0, t0 + 8 * H)).toBe(50);
  });
  test('an awakening or a burst of misread beats does not move it', () => {
    const awake = hr.map((s) => (s.ts >= t0 + 4 * H && s.ts < t0 + 5 * H ? { ...s, bpm: 95 } : s));
    const misread = hr.map((s) => (s.ts >= t0 + 2 * H && s.ts < t0 + 2 * H + 600 ? { ...s, bpm: 30 } : s));
    expect(restingHrOf(awake, t0, t0 + 8 * H)).toBe(56);
    expect(restingHrOf(misread, t0, t0 + 8 * H)).toBe(56);
  });
  test('is null without HR, and leaves out minutes with too little of it', () => {
    expect(restingHrOf([], t0, t0 + 8 * H)).toBeNull();
    const sparse = hr.filter((s) => s.ts < t0 + 3 * H || s.ts % 60 < 10);
    expect(restingHrOf(sparse, t0, t0 + 8 * H)).toBe(50);
  });
});

describe('peak HR', () => {
  const at = (bpm: (i: number) => number, n = 600): HRSample[] => Array.from({ length: n }, (_, i) => ({ ts: 1_800_000_000 + i, bpm: bpm(i) }));

  test('ignores a few misread beats, keeps a sustained effort', () => {
    expect(peakHr(at((i) => (i >= 100 && i < 105 ? 215 : 120)))).toBe(120);
    expect(peakHr(at((i) => (i >= 100 && i < 130 ? 180 : 120)))).toBe(180);
  });
  test('uses the highest sample when the stream is too sparse, null without HR', () => {
    expect(peakHr([{ ts: 0, bpm: 90 }, { ts: 60, bpm: 110 }])).toBe(110);
    expect(peakHr([])).toBeNull();
  });
});

describe('nap and night calibration', () => {
  test('goes from one to the other without a step', () => {
    const at = Array.from({ length: 600 }, (_, m) => shareOffset(m));
    expect(at[20]).toEqual(STAGE_MODEL.shortOffset);
    expect(at[480]).toEqual(STAGE_MODEL.offset);
    for (let m = 1; m < at.length; m++) at[m].forEach((v, c) => expect(Math.abs(v - at[m - 1][c])).toBeLessThan(0.02));
  });
});

describe('short awakenings', () => {
  const at = 400;
  const moved = (rise: number, jolts: number) => {
    const ep = night(3);
    for (let i = at - 10; i < at; i++) ep[i] = { ...ep[i], hr: 56, jolts: 0 };
    ep[at] = { ...ep[at], hr: 56 + rise, jolts };
    ep[at + 1] = { ...ep[at + 1], hr: 56 };
    return ep;
  };
  // Only the awakening rule tells these nights apart: the model does not read `jolts`.
  const stage = (rise: number, jolts: number) => stageEpochs(moved(rise, jolts))[at];
  test('moving for several seconds while the HR rises', () => {
    expect(stage(8, 0)).not.toBe('wake');
    expect(stage(8, 12)).toBe('wake');
  });
  test('turning over without a rise in HR is sleep', () => {
    expect(stage(0, 12)).not.toBe('wake');
  });
});
