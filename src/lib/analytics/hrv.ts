/**
 * HRV from R-R intervals, Task Force (1996) definitions.
 * Cleaning: physiological range filter + Malik (1989) 20 % local-median ectopic rejection.
 */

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
