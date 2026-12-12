/**
 * Recovery 0–100: z-scores of tonight vs. your own baseline, squashed by a logistic.
 *
 * HRV dominates (0.60), resting HR (0.20, lower is better) and sleep performance (0.15).
 * z = 0 maps to ~58 %, roughly the population average; ±2 z spans the red→green band.
 * This is a transparent approximation, not a reproduction of any proprietary model.
 */
import { mean, sd } from './stats';
import type { BaselineStatus } from './types';

export type Baseline = { mean: number; sd: number; n: number };

/** Nights with HRV, tonight included, before the first Recovery (as the calibration tile says). */
const MIN_NIGHTS = 4;
const TRUST_NIGHTS = 14;
const SD_FLOOR = { hrv: 5, rhr: 2 };

export function baselineStatus(n: number): BaselineStatus {
  return n < MIN_NIGHTS ? 'calibrating' : n < TRUST_NIGHTS ? 'provisional' : 'trusted';
}

/**
 * Trailing-window baseline over the last `n` valid nights before tonight (most recent last). Tonight
 * is the MIN_NIGHTS-th night once MIN_NIGHTS − 1 came before it: requiring MIN_NIGHTS before it put
 * the first Recovery a night after the one the calibration countdown announced.
 */
export function rollingBaseline(values: (number | null)[], kind: 'hrv' | 'rhr', n = 30): Baseline | null {
  const valid = values.filter((v): v is number => v !== null && Number.isFinite(v)).slice(-n);
  if (valid.length < MIN_NIGHTS - 1) return null;
  return { mean: mean(valid)!, sd: Math.max(SD_FLOOR[kind], sd(valid) ?? 0), n: valid.length };
}

export function recoveryScore(input: {
  hrv: number | null;
  restingHr: number | null;
  sleepPerformance: number | null;
  hrvBaseline: Baseline | null;
  rhrBaseline: Baseline | null;
}): number | null {
  const { hrv, restingHr, sleepPerformance, hrvBaseline, rhrBaseline } = input;
  // HRV is the anchor: no honest score without it.
  if (hrv === null || !hrvBaseline) return null;

  const terms: [number, number][] = [[0.6, (hrv - hrvBaseline.mean) / hrvBaseline.sd]];
  if (restingHr !== null && rhrBaseline) {
    terms.push([0.2, (rhrBaseline.mean - restingHr) / rhrBaseline.sd]);
  }
  if (sleepPerformance !== null) terms.push([0.15, (sleepPerformance - 0.85) / 0.12]);

  const wSum = terms.reduce((s, [w]) => s + w, 0);
  const z = terms.reduce((s, [w, v]) => s + w * Math.max(-4, Math.min(4, v)), 0) / wSum;
  const score = 100 / (1 + Math.exp(-1.6 * (z + 0.2)));
  return Math.round(Math.max(1, Math.min(99, score)));
}

export type RecoveryBand = 'red' | 'yellow' | 'green';
export const recoveryBand = (score: number): RecoveryBand =>
  score >= 67 ? 'green' : score >= 34 ? 'yellow' : 'red';

/** Suggested day strain range from the morning's recovery. */
export function strainTarget(recovery: number | null): [number, number] | null {
  if (recovery === null) return null;
  const band = recoveryBand(recovery);
  return band === 'green' ? [14, 18] : band === 'yellow' ? [10, 14] : [4, 10];
}
