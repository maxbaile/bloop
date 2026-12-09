/**
 * Retroactive activity detection: sustained bouts where, minute after minute, the mean HR stays
 * above RHR + 40 % of heart-rate reserve AND the wrist moves, for ≥ 15 min (gaps < 3 min merged).
 * The motion check is what keeps driving out: road vibration and a still arm push the optical HR
 * up for long stretches (seen on a real drive: ~115 bpm reported, no movement). The cost is
 * that a very still effort (some cycling) can be missed; Live tracks those by hand.
 */
import { calories, strain, zoneSeconds } from './strain';
import { max, mean, window } from './stats';
import type { GravitySample, HRSample, Profile, Workout } from './types';

const MIN_BOUT = 15 * 60;
/** Mean per-second gravity change (g) above which the wrist counts as moving; as stress. */
export const MOVING_G = 0.06;
const MERGE_GAP = 3 * 60;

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

  const active: [number, number][] = [];
  for (let t = from; t < to; t += 60) {
    const bin = window(hr, t, t + 60);
    if (bin.length < 20) continue;
    if (mean(bin.map((s) => s.bpm))! < threshold) continue;
    if (!moving(gravity, t, t + 60)) continue;
    const last = active[active.length - 1];
    if (last && t - last[1] <= MERGE_GAP) last[1] = t + 60;
    else active.push([t, t + 60]);
  }

  return active
    .filter(([a, b]) => b - a >= MIN_BOUT)
    .map(([start, end]) => {
      const bout = window(hr, start, end);
      const bpm = bout.map((s) => s.bpm);
      return {
        start,
        end,
        avgHr: Math.round(mean(bpm)!),
        maxHr: max(bpm)!,
        strain: Math.round(strain(bout, restingHr, maxHr) * 10) / 10,
        calories: Math.round(calories(bout, profile, restingHr, maxHr, end - start, movingByMinute(gravity, start, end))),
        zones: zoneSeconds(bout, maxHr),
      };
    });
}

/** Whether the wrist moved during [from, to): mean change between consecutive 1-s gravity samples. */
export function moving(gravity: GravitySample[], from: number, to: number): boolean {
  const g = window(gravity, from, to);
  if (g.length < 10) return false;
  let sum = 0;
  let n = 0;
  for (let i = 1; i < g.length; i++) {
    if (g[i].ts - g[i - 1].ts > 2) continue;
    sum += Math.hypot(g[i].x - g[i - 1].x, g[i].y - g[i - 1].y, g[i].z - g[i - 1].z);
    n++;
  }
  return n >= 10 && sum / n > MOVING_G;
}

/** Predicate: did the wrist move during the minute containing `ts`? Computed once per minute. */
export function movingByMinute(gravity: GravitySample[], from: number, to: number): (ts: number) => boolean {
  const moved = new Set<number>();
  for (let t = from - (from % 60); t < to; t += 60) if (moving(gravity, t, t + 60)) moved.add(t);
  return (ts) => moved.has(ts - (ts % 60));
}
