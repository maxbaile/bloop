/// <reference types="bun" />
/**
 * The morning after: from the alarm to the night shown, recomputed after every sync. Reproduces
 * 2026-12-10: woken at 09:00, the app showed no night at 09:05, then the night at 09:22, lost it
 * at 09:41 (lying still in bed was bridged into it, so it was "not over" again) and got it back
 * at 10:11 with an end at 09:56.
 */
import { describe, expect, test } from 'bun:test';

import { analyzeDay, ownedSleeps, sleepIsOver } from '@/lib/analytics/engine';
import { trimAwakeEdges } from '@/lib/analytics/sleep';
import { DEFAULT_PROFILE, type GravitySample, type HRSample, type SleepSession } from '@/lib/analytics/types';

const D = 1_796_857_200; // a local midnight; only differences matter
const H = 3600;
const M = 60;

type Phase = { until: number; bpm: (t: number) => number; still: boolean };

/** 1 Hz HR and gravity from D − 4 h through phases (each runs until `until`, relative to D). */
function streams(phases: Phase[]): { hr: HRSample[]; gravity: GravitySample[] } {
  const hr: HRSample[] = [];
  const gravity: GravitySample[] = [];
  let p = 0;
  for (let t = -4 * H; t < phases[phases.length - 1].until; t++) {
    while (t >= phases[p].until) p++;
    const ph = phases[p];
    hr.push({ ts: D + t, bpm: Math.round(ph.bpm(t)) });
    gravity.push(ph.still ? { ts: D + t, x: 0, y: 0, z: 1 } : { ts: D + t, x: Math.sin(t) * 0.3, y: 0.1, z: 0.9 });
  }
  return { hr, gravity };
}

/** Sleeping HR around 58 (51–65): the median a real night had. */
const asleep = (t: number) => 58 + 7 * Math.sin(t / 1500);

type Run = { now: number; main: SleepSession | null };

/** Recompute the day every 5 min over [from, to], as syncs would, each run seeing the last result. */
function mornings(
  s: { hr: HRSample[]; gravity: GravitySample[] },
  from: number,
  to: number,
  opts: { chain: boolean; alarm?: number; seenAt?: number },
): Run[] {
  const runs: Run[] = [];
  let previous: SleepSession[] = [];
  for (let now = D + from; now <= D + to; now += 5 * M) {
    const res = analyzeDay({
      day: '2026-12-10',
      dayStart: D,
      dayEnd: D + 24 * H,
      now,
      hr: s.hr.filter((x) => x.ts < now),
      rr: [],
      gravity: s.gravity.filter((x) => x.ts < now),
      profile: DEFAULT_PROFILE,
      maxHr: 190,
      history: [],
      previous: opts.chain ? previous : [],
      alarms: opts.alarm !== undefined && D + opts.alarm < now ? [D + opts.alarm] : [],
      seenAwakeAt: opts.seenAt !== undefined && D + opts.seenAt <= now ? D + opts.seenAt : null,
    });
    previous = res.sleeps;
    runs.push({ now, main: res.sleeps.find((x) => !x.isNap) ?? null });
  }
  return runs;
}

/** Recompute times where a night shown before is gone. */
const vanished = (runs: Run[]) => runs.filter((r, i) => !r.main && runs.slice(0, i).some((p) => p.main)).map((r) => r.now);

describe('morning: awake but still in bed', () => {
  // Asleep 01:30 → 09:00, then an hour lying still with the phone (HR 66–81, a few blocks barely
  // above the sleeping HR), then up and moving.
  const inBed = [73, 77, 75, 72, 81, 81, 70, 72, 69, 68, 69, 68];
  const s = streams([
    { until: 1.5 * H, bpm: () => 82, still: false },
    { until: 9 * H, bpm: asleep, still: true },
    { until: 10 * H, bpm: (t) => inBed[Math.floor((t - 9 * H) / 300)], still: true },
    { until: 11 * H, bpm: () => 95, still: false },
  ]);

  test('the night ends at the wake, not when the person gets up', () => {
    const runs = mornings(s, 10.5 * H, 10.5 * H, { chain: false });
    expect(runs[0].main).not.toBeNull();
    expect(Math.abs(runs[0].main!.end - (D + 9 * H))).toBeLessThanOrEqual(10 * M);
    expect(Math.abs(runs[0].main!.start - (D + 1.5 * H))).toBeLessThanOrEqual(10 * M);
  });

  test('once shown, the night never disappears as more data comes in', () => {
    const runs = mornings(s, 8.5 * H, 11 * H, { chain: true });
    expect(vanished(runs)).toEqual([]);
    // Shown 15 min after the wake, with no app open and no alarm.
    const first = runs.find((r) => r.main)!;
    expect(first.now).toBeLessThanOrEqual(D + 9 * H + 25 * M);
    // And its end never moves into the hour in bed.
    for (const r of runs.filter((x) => x.main)) expect(r.main!.end).toBeLessThanOrEqual(D + 9 * H + 10 * M);
  });
});

describe('morning: dozing off again after the alarm', () => {
  // Asleep 23:00 → 07:00. The alarm rings at 07:00, 8 min up (moving), the app opened at 07:05,
  // back in bed asleep 07:08 → 08:00 (short enough a wake to be bridged), then up for good.
  const s = streams([
    { until: -1 * H, bpm: () => 82, still: false },
    { until: 7 * H, bpm: asleep, still: true },
    { until: 7 * H + 8 * M, bpm: () => 78, still: false },
    { until: 8 * H, bpm: asleep, still: true },
    { until: 10 * H, bpm: () => 95, still: false },
  ]);
  const hints = { alarm: 7 * H, seenAt: 7 * H + 5 * M };

  test('the night is shown as soon as the alarm woke its owner and they opened the app', () => {
    const runs = mornings(s, 7 * H + 5 * M, 7 * H + 5 * M, { chain: true, ...hints });
    expect(runs[0].main).not.toBeNull();
    expect(Math.abs(runs[0].main!.end - (D + 7 * H))).toBeLessThanOrEqual(5 * M);
  });

  test('reproduces the flicker: without the previous result the night vanishes while the doze runs', () => {
    expect(vanished(mornings(s, 6.5 * H, 9 * H, { chain: false, ...hints })).length).toBeGreaterThan(0);
  });

  test('the shown night stays until the longer one is over, which then replaces it', () => {
    const runs = mornings(s, 6.5 * H, 9 * H, { chain: true, ...hints });
    expect(vanished(runs)).toEqual([]);
    const last = runs[runs.length - 1].main!;
    expect(Math.abs(last.start - (D - 1 * H))).toBeLessThanOrEqual(10 * M);
    expect(Math.abs(last.end - (D + 8 * H))).toBeLessThanOrEqual(10 * M);
  });
});

describe('when a sleep is over', () => {
  const night = { start: D - H, end: D + 7 * H };

  test('15 min of data after its end', () => {
    expect(sleepIsOver(night, D + 7 * H + 14 * M)).toBe(false);
    expect(sleepIsOver(night, D + 7 * H + 15 * M)).toBe(true);
  });

  test('or the alarm rang and the user opened the app since it ended', () => {
    const lastData = D + 7 * H + 3 * M;
    expect(sleepIsOver(night, lastData, [D + 7 * H], D + 7 * H + 2 * M)).toBe(true);
    // Opening the app at 3 am, with no alarm: still the night.
    expect(sleepIsOver({ start: D - H, end: D + 3 * H }, D + 3 * H + 2 * M, [], D + 3 * H + 2 * M)).toBe(false);
    // Yesterday's alarm doesn't count, nor an app opened before the sleep ended.
    expect(sleepIsOver(night, lastData, [D - 15 * H], D + 7 * H + 2 * M)).toBe(false);
    expect(sleepIsOver(night, lastData, [D + 7 * H], D + 6 * H)).toBe(false);
  });
});

describe('owned sleeps', () => {
  const ses = (start: number, end: number): SleepSession => ({
    start, end, inBed: 0, asleep: 0, light: 0, deep: 0, rem: 0, awake: 0, efficiency: 0,
    disturbances: 0, restingHr: null, hrv: null, stages: [], isNap: false,
  });
  const shown = ses(D - H, D + 7 * H);
  const longer = ses(D - H, D + 7.5 * H);
  const done = (s: SleepSession) => s.end <= D + 7 * H;

  test('a running sleep keeps the version already shown', () => {
    expect(ownedSleeps([longer], D, D + 8 * H, done, [shown])).toEqual([shown]);
  });

  test('the longer version replaces it once over', () => {
    expect(ownedSleeps([longer], D, D + 8 * H, () => true, [shown])).toEqual([longer]);
  });

  test('a shown sleep the data no longer supports is dropped', () => {
    expect(ownedSleeps([], D, D + 8 * H, done, [shown])).toEqual([]);
    expect(ownedSleeps([ses(D + 9 * H, D + 9.5 * H)], D, D + 10 * H, done, [shown])).toEqual([]);
  });
});

describe('edge trim needs an awake edge', () => {
  // 30-s epochs: 10 blocks of 5 min, HR 58 except as set per block.
  const epochs = (blockHr: number[]) =>
    blockHr.flatMap((bpm, k) =>
      Array.from({ length: 10 }, (_, i) => ({ ts: D + (k * 10 + i) * 30, hasData: true, still: 1, move: 0.001, hr: bpm, jolts: 0 })),
    );
  test('a sleeping last block is kept even if the three before it are awake', () => {
    const ep = epochs([58, 58, 58, 58, 58, 58, 80, 80, 80, 58]);
    expect(trimAwakeEdges(ep, { a: 0, b: ep.length })).toEqual({ a: 0, b: ep.length });
  });
  test('an awake last stretch is still trimmed', () => {
    const ep = epochs([58, 58, 58, 58, 58, 58, 58, 80, 80, 80]);
    expect(trimAwakeEdges(ep, { a: 0, b: ep.length }).b).toBe(70);
  });
});

describe('a raised sleeping HR is not lying awake', () => {
  // 5-min blocks of 30-s epochs; `still` is the share of still seconds in the block.
  const epochs = (blocks: { hr: number; still: number }[]) =>
    blocks.flatMap((b, k) =>
      Array.from({ length: 10 }, (_, i) => ({ ts: D + (k * 10 + i) * 30, hasData: true, still: b.still, move: 0.002, hr: b.hr, jolts: 0 })),
    );
  const block = (hr: number, still = 1) => ({ hr, still });
  // After drinks: 3 h of motionless sleep at 88–94 bpm, then the usual 70s.
  const raised = Array.from({ length: 36 }, (_, k) => block(94 - k * 0.2));
  const usual = Array.from({ length: 60 }, () => block(72));

  test('three motionless hours at a raised HR stay in the night', () => {
    const ep = epochs([...raised, ...usual]);
    expect(trimAwakeEdges(ep, { a: 0, b: ep.length }).a).toBe(0);
  });

  test('only the moving blocks at its edge are trimmed', () => {
    const ep = epochs([block(96, 0.8), ...raised, ...usual]);
    expect(trimAwakeEdges(ep, { a: 0, b: ep.length }).a).toBe(10);
  });

  test('a long restless stretch at a raised HR is still awake', () => {
    const restless = Array.from({ length: 16 }, () => block(90, 0.8));
    const ep = epochs([...restless, ...usual]);
    expect(trimAwakeEdges(ep, { a: 0, b: ep.length }).a).toBe(160);
  });

  test('a long evening before getting up does not trim the still stretch after it', () => {
    const evening = Array.from({ length: 24 }, () => block(90, 0.8));
    const inBed = Array.from({ length: 20 }, () => block(80));
    const ep = epochs([...evening, block(95, 0.3), ...inBed, ...usual]);
    expect(trimAwakeEdges(ep, { a: 0, b: ep.length }).a).toBe(250);
  });

  test('a short motionless awake stretch is trimmed as before', () => {
    const ep = epochs([...Array.from({ length: 6 }, () => block(85)), ...usual]);
    expect(trimAwakeEdges(ep, { a: 0, b: ep.length }).a).toBe(60);
  });
});
