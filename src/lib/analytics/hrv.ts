/**
 * HRV from R-R intervals, Task Force (1996) definitions.
 * Cleaning: HR anchoring (below), physiological range filter + Malik (1989) 20 % local-median
 * ectopic rejection.
 */
import type { HRSample, RRSample } from './types';

const RR_MIN = 300; // 200 bpm
const RR_MAX = 2000; // 30 bpm
const ECTOPIC = 0.2;
const RADIUS = 2;
export const MIN_BEATS = 20;

export function cleanRR(rr: number[]): number[] {
  const inRange = rr.filter((v) => v >= RR_MIN && v <= RR_MAX);
  const out: number[] = [];
  const buf = new Float64Array(2 * RADIUS + 1); // reused: no per-beat allocation
  for (let i = 0; i < inRange.length; i++) {
    const lo = Math.max(0, i - RADIUS);
    const hi = Math.min(inRange.length, i + RADIUS + 1);
    const k = hi - lo;
    if (k < 3) {
      out.push(inRange[i]);
      continue;
    }
    // Insertion sort of ≤ 5 values, then take the median.
    for (let j = 0; j < k; j++) {
      const v = inRange[lo + j];
      let p = j - 1;
      while (p >= 0 && buf[p] > v) {
        buf[p + 1] = buf[p];
        p--;
      }
      buf[p + 1] = v;
    }
    const local = k % 2 ? buf[k >> 1] : (buf[(k >> 1) - 1] + buf[k >> 1]) / 2;
    if (Math.abs(inRange[i] - local) <= ECTOPIC * local) out.push(inRange[i]);
  }
  return out;
}

export function rmssd(nn: number[]): number | null {
  if (nn.length < 2) return null;
  let s = 0;
  for (let i = 1; i < nn.length; i++) {
    const d = nn[i] - nn[i - 1];
    s += d * d;
  }
  return Math.sqrt(s / (nn.length - 1));
}

/** Cleaned RMSSD, or null when fewer than MIN_BEATS usable intervals remain. */
export function hrvRmssd(rr: number[], minBeats = MIN_BEATS): number | null {
  const nn = cleanRR(rr);
  return nn.length >= minBeats ? rmssd(nn) : null;
}

/** Tolerance between an R-R interval and the strap's own HR for that second. */
export const HR_ANCHOR = 0.25;

/**
 * Keep only intervals consistent with the strap's heart rate at the same second (±25 %).
 *
 * The WHOOP 4.0 stores optical (PPG) beat detections. Measured on a real strap during the day,
 * only 14 % of stored R-R were within 10 bpm of the HR it reported for that second: missed beats
 * (one interval spanning two or three beats) and fragments. The strap's HR is a robust average, so
 * it is the reference; neighbour-median cleaning alone fails when the neighbours are noise too.
 * Intervals without an HR sample within 2 s are dropped (nothing to check them against).
 */
export function anchorRR(rr: RRSample[], hr: HRSample[], tolerance = HR_ANCHOR): RRSample[] {
  const out: RRSample[] = [];
  let j = 0;
  for (const r of rr) {
    while (j < hr.length - 1 && Math.abs(hr[j + 1].ts - r.ts) <= Math.abs(hr[j].ts - r.ts)) j++;
    const h = hr[j];
    if (!h || Math.abs(h.ts - r.ts) > 2 || h.bpm <= 0) continue;
    if (Math.abs(60000 / r.ms - h.bpm) <= tolerance * h.bpm) out.push(r);
  }
  return out;
}

/** Live variant: intervals checked against one current HR. */
export const anchorLive = (rr: number[], bpm: number, tolerance = HR_ANCHOR) =>
  rr.filter((ms) => ms > 0 && Math.abs(60000 / ms - bpm) <= tolerance * bpm);
