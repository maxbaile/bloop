/**
 * Retroactive activity detection: sustained bouts of WALKING minutes (or running: same wrist
 * signature, stronger) whose mean HR stays above RHR + 40 % of heart-rate reserve, for ≥ 10 min
 * (gaps ≤ 3 min merged). A bout starts at its first walking minute and ends at its last, so a drive
 * before or after a walk is never part of it.
 *
 * Why a walk rule rather than "the wrist moves": road vibration and steering move the wrist too, and
 * the optical HR drifts up while driving. On a real day the old gate (mean per-second gravity change
 * > 0.06 g) flagged 100 % of the moving-wrist drive minutes, and a 67-min "activity" (strain 8,
 * 521 kcal) was ~13 min of walking inside a drive. See isWalking for the rule and its numbers.
 *
 * The cost: efforts whose wrist doesn't swing like a walk (cycling, rowing, most weights) are not
 * detected, nor billed as exercise calories; Live tracks those by hand.
 */
import { calories, strain, zoneSeconds } from './strain';
import { lowerBound, max, mean, median, window } from './stats';
import type { GravitySample, HRSample, Profile, Workout } from './types';

/** Shortest activity. 10 min, not 15: the walk rule is specific enough, and the real walk was ~13 min. */
const MIN_BOUT = 10 * 60;
const MERGE_GAP = 3 * 60;
/**
 * Share of a bout's measured minutes that must be walking. Merging gaps could otherwise chain the
 * few drive minutes that pass the walk rule (~6 %) into a bout; a real walk, even with stops at
 * crossings, is mostly walking.
 */
const MIN_WALK_SHARE = 0.6;

/**
 * Walk rule, per minute, on the per-second change of the 1 Hz low-passed gravity vector (|Δg|, g):
 *   median |Δg| > WALK_MEDIAN_G  AND  share of seconds with |Δg| > WALK_FAST_G ≥ WALK_FAST_SHARE.
 * Fitted on one real day (2026-12-09), minute classes as p10/p50/p90:
 *   median |Δg|: sleep .001/.001/.004, home .006/.015/.059, walk .19/.33/.47,
 *                drive (still wrist) .005/.011/.025, drive (moving wrist) .04/.11/.15
 *   fast share:  sleep 0, home 0/.08/.42, walk .70/.88/.97,
 *                drive (still wrist) 0/.03/.12, drive (moving wrist) .20/.52/.67
 * Minutes passing: walk 100 %, sleep 0 %, home 7 %, still-wrist drive 6 %, moving-wrist drive 6 %.
 * One person, one day: a slow stroll may fail it.
 */
export const WALK_MEDIAN_G = 0.15;
export const WALK_FAST_G = 0.1;
export const WALK_FAST_SHARE = 0.6;

export function detectWorkouts(
  hr: HRSample[],
  restingHr: number,
  maxHr: number,
  profile: Profile,
  gravity: GravitySample[],
): Workout[] {
  if (hr.length < 600 || maxHr <= restingHr) return [];
  const threshold = restingHr + 0.4 * (maxHr - restingHr);
  const from = hr[0].ts - (hr[0].ts % 60);
  const to = hr[hr.length - 1].ts;

  // [start, end, walking minutes]
  const bouts: [number, number, number][] = [];
  for (let t = from; t < to; t += 60) {
    const bin = window(hr, t, t + 60);
    if (bin.length < 20) continue;
    if (mean(bin.map((s) => s.bpm))! < threshold || !isWalking(gravity, t, t + 60)) continue;
    const last = bouts[bouts.length - 1];
    if (last && t - last[1] <= MERGE_GAP) {
      last[1] = t + 60;
      last[2]++;
    } else bouts.push([t, t + 60, 1]);
  }

  // followsMovement (effort HR must drop when the wrist stops) is gone: it caught steering, which
  // the walk rule now rejects minute by minute, and it would drop a walk whose HR stays up while
  // waiting at a crossing. Its job against chained drive minutes is now MIN_WALK_SHARE's.
  return bouts
    .filter(([a, b, walked]) => b - a >= MIN_BOUT && walked >= MIN_WALK_SHARE * measuredMinutes(hr, a, b))
    .map(([start, end]) => {
      const bout = window(hr, start, end);
      const bpm = bout.map((s) => s.bpm);
      return {
        start,
        end,
        avgHr: Math.round(mean(bpm)!),
        maxHr: max(bpm)!,
        strain: Math.round(strain(bout, restingHr, maxHr) * 10) / 10,
        calories: Math.round(calories(bout, profile, restingHr, maxHr, end - start, walkingByMinute(gravity, start, end))),
        zones: zoneSeconds(bout, maxHr),
      };
    });
}

/** Minutes of [from, to) with enough HR to judge (≥ 20 samples). */
function measuredMinutes(hr: HRSample[], from: number, to: number): number {
  let n = 0;
  for (let t = from; t < to; t += 60) if (window(hr, t, t + 60).length >= 20) n++;
  return n;
}

/** Whether [from, to) (one minute) passes the walk rule; needs ≥ 30 one-second gravity steps. */
export function isWalking(gravity: GravitySample[], from: number, to: number): boolean {
  const deltas: number[] = [];
  for (let i = Math.max(1, lowerBound(gravity, from)); i < gravity.length && gravity[i].ts < to; i++) {
    const a = gravity[i - 1];
    const b = gravity[i];
    if (a.ts < from || b.ts - a.ts > 2) continue;
    deltas.push(Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z));
  }
  if (deltas.length < 30) return false;
  const fast = deltas.filter((d) => d > WALK_FAST_G).length / deltas.length;
  return fast >= WALK_FAST_SHARE && median(deltas)! > WALK_MEDIAN_G;
}

/**
 * Predicate: was the minute containing `ts` a walking minute? Computed once per minute. Calories
 * bill effort only in these minutes (engine.ts, detectWorkouts): a high HR while driving (artifact
 * of vibration) or fidgeting at home is not exercise, and Keytel would bill it as running. The
 * stress "activity" bucket keeps its own looser motion check (stress.ts): there the question is
 * whether HR is raised by something other than stress, and a drive's inflated optical HR is better
 * left unscored than read as stress.
 */
export function walkingByMinute(gravity: GravitySample[], from: number, to: number): (ts: number) => boolean {
  const walked = new Set<number>();
  for (let t = from - (from % 60); t < to; t += 60) if (isWalking(gravity, t, t + 60)) walked.add(t);
  return (ts) => walked.has(ts - (ts % 60));
}
