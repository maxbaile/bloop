/**
 * Retroactive activity detection: sustained bouts where the 1-min mean HR stays above
 * RHR + 40 % of heart-rate reserve for ≥ 10 min (gaps < 3 min merged). HR-only on purpose:
 * wrist motion under-reads cycling, rowing or lifting.
 */
import { calories, strain, zoneSeconds } from './strain';
import { max, mean, window } from './stats';
import type { HRSample, Profile, Workout } from './types';

const MIN_BOUT = 10 * 60;
const MERGE_GAP = 3 * 60;

export function detectWorkouts(
  hr: HRSample[],
  restingHr: number,
  maxHr: number,
  profile: Profile,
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
        calories: Math.round(calories(bout, profile, restingHr, maxHr, end - start)),
        zones: zoneSeconds(bout, maxHr),
      };
    });
}
