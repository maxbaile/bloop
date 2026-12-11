/**
 * Stress, 0–3 (Whoop-style scale): how far the autonomic state sits from the user's own resting
 * baseline while NOT exercising.
 *
 *   heart-rate term  (HR − awake resting HR) / 12 bpm → +12 bpm ≈ 1, +24 ≈ 2, +36 ≈ 3
 *
 * The reference is the AWAKE resting HR (still, awake minutes), not the sleeping minimum: an awake
 * heart sits 15–35 bpm above its night floor, which pinned every calm daytime minute at "high".
 *   HRV term         log2(baseline RMSSD / RMSSD) × 1.5 → half the usual HRV ≈ 1.5
 *
 * Stress is the mean of both terms (HR alone when too few beats), clamped to 0–3. Buckets where the
 * body is moving (gravity), the heart works above 50 % of its reserve, or that touch a workout are
 * "activity", not stress: exercise raises HR for a reason that is not stress (a strength session
 * sits at 110–150 bpm with a fairly still wrist). A heuristic, not a clinical measure.
 */
import { hrvRmssd } from './hrv';
import { lowerBound } from './stats';
import type { GravitySample, HRSample, RRSample } from './types';

export const STRESS_BUCKET_S = 300;
/** Series codes for buckets without a stress value. */
export const NO_DATA = -1;
export const ACTIVITY = -2;

export type StressDay = {
  /** One value per 5-min bucket from local midnight: 0–3 (1 decimal), NO_DATA or ACTIVITY. */
  series: number[];
  /** Mean stress over the measured, non-active buckets. */
  avg: number | null;
  /** Minutes in low (< 1), medium (1–2), high (≥ 2) stress and in activity. */
  low: number;
  medium: number;
  high: number;
  active: number;
};

export type StressLevel = 'low' | 'medium' | 'high';
export const stressLevel = (v: number): StressLevel => (v < 1 ? 'low' : v < 2 ? 'medium' : 'high');

/** Instant stress from a heart rate (and optional RMSSD) against the user's baseline. */
export function stressValue(hr: number, rmssd: number | null, restingHr: number, baselineHrv: number | null): number {
  const hrTerm = clamp((hr - restingHr) / 12);
  const hrvTerm = rmssd && baselineHrv ? clamp(Math.log2(baselineHrv / rmssd) * 1.5) : null;
  const v = hrvTerm === null ? hrTerm : (hrTerm + hrvTerm) / 2;
  return Math.round(v * 10) / 10;
}

const clamp = (v: number) => Math.max(0, Math.min(3, v));

/** Mean beat-to-beat gravity change above which the wearer counts as moving (g). */
const MOVING_G = 0.06;
/**
 * Mean per-second gravity change over a 5-min bucket above which it is activity, not stress.
 * Higher than MOVING_G: on a real evening on the couch, fidgeting gave a median of 0.07 and
 * blanked half the buckets as "activity"; walking, cooking or driving sit at 0.15–0.45.
 */
const ACTIVE_G = 0.15;

export function stressDay(input: {
  from: number;
  to: number;
  hr: HRSample[];
  rr: RRSample[];
  gravity: GravitySample[];
  /** Sleeping resting HR: sets the effort threshold. */
  restingHr: number;
  /** Awake resting HR that stress 0 refers to (defaults to restingHr). */
  stressRef?: number;
  baselineHrv: number | null;
  maxHr: number;
  /** Workout spans [start, end): a bucket touching one is activity. */
  workouts?: [number, number][];
}): StressDay {
  const { from, to, hr, rr, gravity, restingHr, baselineHrv, maxHr } = input;
  const workouts = input.workouts ?? [];
  const ref = input.stressRef ?? restingHr;
  const series: number[] = [];
  const out: StressDay = { series, avg: null, low: 0, medium: 0, high: 0, active: 0 };
  let sum = 0;
  let n = 0;
  const activeHr = restingHr + 0.5 * (maxHr - restingHr);

  let hi = lowerBound(hr, from);
  let ri = lowerBound(rr, from);
  let gi = lowerBound(gravity, from);
  for (let t = from; t < to; t += STRESS_BUCKET_S) {
    const end = Math.min(to, t + STRESS_BUCKET_S);
    let hs = 0;
    let hn = 0;
    for (; hi < hr.length && hr[hi].ts < end; hi++) {
      hs += hr[hi].bpm;
      hn++;
    }
    const r0 = ri;
    for (; ri < rr.length && rr[ri].ts < end; ri++);
    const beats = rr.slice(r0, ri);
    let motion = 0;
    let gn = 0;
    for (; gi < gravity.length && gravity[gi].ts < end; gi++) {
      if (gi > 0 && gravity[gi - 1].ts >= t) {
        const a = gravity[gi - 1];
        const b = gravity[gi];
        motion += Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
        gn++;
      }
    }
    // At least one HR sample per 5 s of the bucket: a few seconds don't make 5 minutes.
    const span = end - t;
    if (hn < Math.max(3, span * 0.2)) {
      series.push(NO_DATA);
      continue;
    }
    const meanHr = hs / hn;
    const inWorkout = workouts.some(([a, b]) => t < b && end > a);
    if (inWorkout || meanHr >= activeHr || (gn >= 10 && motion / gn > ACTIVE_G)) {
      series.push(ACTIVITY);
      out.active += span / 60;
      continue;
    }
    const v = stressValue(meanHr, hrvRmssd(beats), ref, baselineHrv);
    series.push(v);
    out[stressLevel(v)] += span / 60;
    sum += v;
    n++;
  }
  out.avg = n ? Math.round((sum / n) * 10) / 10 : null;
  return out;
}

/** Latest measured stress at or before `ts` within the series (for "now"). */
export function latestStress(day: StressDay, dayStart: number, ts: number, maxAge = 1800): number | null {
  const last = Math.min(day.series.length - 1, Math.floor((ts - dayStart) / STRESS_BUCKET_S));
  for (let i = last; i >= 0 && ts - (dayStart + i * STRESS_BUCKET_S) <= maxAge + STRESS_BUCKET_S; i--) {
    if (day.series[i] >= 0) return day.series[i];
  }
  return null;
}

/**
 * Awake resting HR over [from, to): 10th percentile of the 5-min mean HR of buckets that are awake
 * and at rest (outside `excluded` spans: sleeps, workouts), still (no wrist motion) and below the
 * effort threshold. Null with fewer than six such buckets.
 */
export function awakeRestingHr(
  hr: HRSample[],
  gravity: GravitySample[],
  from: number,
  to: number,
  excluded: [number, number][],
  activeHr: number,
): number | null {
  const means: number[] = [];
  let hi = lowerBound(hr, from);
  let gi = lowerBound(gravity, from);
  for (let t = from; t + STRESS_BUCKET_S <= to; t += STRESS_BUCKET_S) {
    const end = t + STRESS_BUCKET_S;
    let hs = 0;
    let hn = 0;
    for (; hi < hr.length && hr[hi].ts < end; hi++) {
      hs += hr[hi].bpm;
      hn++;
    }
    let motion = 0;
    let gn = 0;
    for (; gi < gravity.length && gravity[gi].ts < end; gi++) {
      if (gi > 0 && gravity[gi - 1].ts >= t) {
        const a = gravity[gi - 1];
        const b = gravity[gi];
        motion += Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
        gn++;
      }
    }
    if (hn < STRESS_BUCKET_S * 0.5 || gn < 10 || motion / gn > MOVING_G) continue;
    if (excluded.some(([a, b]) => end > a && t < b)) continue;
    const m = hs / hn;
    if (m >= activeHr) continue;
    means.push(m);
  }
  if (means.length < 6) return null;
  means.sort((a, b) => a - b);
  return Math.round(means[Math.floor(0.1 * (means.length - 1))]);
}
