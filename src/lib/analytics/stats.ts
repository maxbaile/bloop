export function mean(xs: number[]): number | null {
  if (xs.length === 0) return null;
  let s = 0;
  for (const x of xs) s += x;
  return s / xs.length;
}

/** Sample standard deviation (ddof = 1). */
export function sd(xs: number[]): number | null {
  if (xs.length < 2) return null;
  const m = mean(xs)!;
  let s = 0;
  for (const x of xs) s += (x - m) * (x - m);
  return Math.sqrt(s / (xs.length - 1));
}

/** Linear-interpolated percentile, p in [0, 100]. */
export function percentile(xs: number[], p: number): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const idx = (p / 100) * (s.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return s[lo] + (s[hi] - s[lo]) * (idx - lo);
}

export const median = (xs: number[]) => percentile(xs, 50);

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Lower bound: first index i with arr[i].ts >= ts (arr sorted by ts). */
export function lowerBound<T extends { ts: number }>(arr: T[], ts: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid].ts < ts) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Slice of a ts-sorted array within [from, to). */
export function window<T extends { ts: number }>(arr: T[], from: number, to: number): T[] {
  return arr.slice(lowerBound(arr, from), lowerBound(arr, to));
}

/** Max without spreading (safe for 100k+ element arrays). */
export function max(xs: number[]): number | null {
  if (xs.length === 0) return null;
  let m = xs[0];
  for (const x of xs) if (x > m) m = x;
  return m;
}

/** O(n) median for integer-valued samples in [0, 255] (e.g. bpm), via a histogram. */
export function medianInt(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const h = new Uint32Array(256);
  for (const x of xs) h[Math.max(0, Math.min(255, Math.round(x)))]++;
  const target = (xs.length - 1) / 2;
  let acc = 0;
  let lo = -1;
  for (let v = 0; v < 256; v++) {
    acc += h[v];
    if (lo < 0 && acc > Math.floor(target)) lo = v;
    if (acc > Math.ceil(target)) return (lo + v) / 2;
  }
  return lo;
}

/**
 * Highest sustained HR: the highest median over 15 s. One beat misread by the optical sensor is not a
 * maximum, and the maximum sets the zones, the Strain and the calories of the following days. Falls back
 * to the highest sample when no 15 s hold at least 3.
 */
export function peakHr(hr: { ts: number; bpm: number }[]): number | null {
  let best = -1;
  for (let i = 0; i < hr.length; i++) {
    if (hr[i].bpm <= best) continue; // the best window can always start on a sample at or above its median
    const w: number[] = [];
    for (let j = i; j < hr.length && hr[j].ts < hr[i].ts + 15; j++) w.push(hr[j].bpm);
    if (w.length < 3) continue;
    best = Math.max(best, w.sort((a, b) => a - b)[(w.length - 1) >> 1]);
  }
  return best >= 0 ? best : max(hr.map((s) => s.bpm));
}
