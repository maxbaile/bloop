/**
 * Night vitals for the Health Monitor.
 *
 * Respiratory rate from heart rhythm: breathing modulates the beat-to-beat interval (respiratory
 * sinus arrhythmia), so the dominant oscillation of the R-R tachogram in the 6–27 /min band is the
 * breathing rate. Per 2-min window of still sleep: interpolate R-R at 4 Hz, remove the mean, scan
 * the power spectrum 0.1–0.45 Hz; the night value is the median of confident windows.
 *
 * Skin temperature: the WHOOP 4.0 field is a raw ADC with a per-strap offset (documented by NOOP:
 * no-contact floor ~509, saturation 2047, worn band differs between straps). Only the change from
 * the user's own baseline is meaningful, converted with a provisional 0.05 °C per unit.
 */
import { cleanRR } from './hrv';
import { median } from './stats';
import type { RRSample, SkinSample } from './types';

const FS = 4;
const WINDOW_S = 120;
const MIN_HZ = 0.1;
const MAX_HZ = 0.45;
const FINE_HZ = 0.002;

/** Breathing rate (breaths/min) of one window of R-R intervals in ms, or null if unclear. */
export function windowRespRate(rrMs: number[]): number | null {
  const clean = rrMs.filter((v) => v >= 300 && v <= 2000);
  if (clean.length < 60) return null;
  // Tachogram: beat times (s) → interval value, resampled evenly.
  const t: number[] = [];
  let acc = 0;
  for (const v of clean) {
    acc += v / 1000;
    t.push(acc);
  }
  const n = Math.floor((t[t.length - 1] - t[0]) * FS);
  if (n < FS * 60) return null;
  const x = new Float64Array(n);
  let j = 0;
  for (let i = 0; i < n; i++) {
    const ti = t[0] + i / FS;
    while (j < t.length - 2 && t[j + 1] < ti) j++;
    const f = (ti - t[j]) / (t[j + 1] - t[j]);
    x[i] = clean[j] + f * (clean[j + 1] - clean[j]);
  }
  let m = 0;
  for (let i = 0; i < n; i++) m += x[i];
  m /= n;
  for (let i = 0; i < n; i++) x[i] -= m;

  // Power at each frequency (0.01 Hz steps) of the Hann-windowed series. A rotating phasor
  // replaces per-sample trig: this runs for every 2-min window of every night.
  for (let i = 0; i < n; i++) x[i] *= 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
  const power = (f: number) => {
    const step = (2 * Math.PI * f) / FS;
    const cs = Math.cos(step);
    const sn = Math.sin(step);
    let c = 1;
    let s = 0;
    let re = 0;
    let im = 0;
    for (let i = 0; i < n; i++) {
      re += x[i] * c;
      im -= x[i] * s;
      const c2 = c * cs - s * sn;
      s = s * cs + c * sn;
      c = c2;
    }
    return re * re + im * im;
  };
  let best = 0;
  let coarse = 0;
  let total = 0;
  for (let k = Math.round(MIN_HZ * 100); k <= Math.round(MAX_HZ * 100); k++) {
    const p = power(k / 100);
    total += p;
    if (p > best) {
      best = p;
      coarse = k / 100;
    }
  }
  // Confident only when one frequency clearly dominates the band.
  if (total === 0 || best / total < 0.25) return null;
  // 0.01 Hz is 0.6 breaths/min: one step could put a night out of its normal range. Refined around the peak.
  let bestF = coarse;
  for (let k = -4; k <= 4; k++) {
    const p = power(coarse + k * FINE_HZ);
    if (p > best) {
      best = p;
      bestF = coarse + k * FINE_HZ;
    }
  }
  return bestF * 60;
}

/**
 * Longest run of consecutive clean beats. The tachogram's time axis is rebuilt by summing intervals,
 * which is only true when no beat is missing in between.
 */
export function longestRun(rr: RRSample[]): number[] {
  const c = cleanRR(rr);
  let best: number[] = [];
  let cur: number[] = [];
  for (let k = 0; k < rr.length; k++) {
    if (Number.isNaN(c.v[k])) {
      cur = [];
      continue;
    }
    if (c.brk[k]) cur = [];
    cur.push(c.v[k]);
    if (cur.length > best.length) best = cur;
  }
  return best;
}

/** Night respiratory rate (breaths/min, 1 decimal) over [from, to), or null. */
export function nightRespRate(rr: RRSample[], from: number, to: number): number | null {
  const rates: number[] = [];
  let i = 0;
  while (i < rr.length && rr[i].ts < from) i++;
  for (let w = from; w + WINDOW_S <= to; w += WINDOW_S) {
    const i0 = i;
    for (; i < rr.length && rr[i].ts < w + WINDOW_S; i++);
    const r = windowRespRate(longestRun(rr.slice(i0, i)));
    if (r !== null) rates.push(r);
  }
  if (rates.length < 5) return null;
  return Math.round(median(rates)! * 10) / 10;
}

/** Plausible worn band of the raw skin-temperature register (no-contact floor ~509, saturation 2047). */
export const SKIN_WORN_MIN = 550;
export const SKIN_WORN_MAX = 2040;
/** Provisional °C per raw unit. */
export const SKIN_C_PER_RAW = 0.05;

/** Median worn raw skin temperature over [from, to), or null. */
export function nightSkinRaw(skin: SkinSample[], from: number, to: number): number | null {
  const v = skin.filter((s) => s.ts >= from && s.ts < to && s.raw >= SKIN_WORN_MIN && s.raw <= SKIN_WORN_MAX);
  return v.length >= 60 ? Math.round(median(v.map((s) => s.raw))!) : null;
}

// ── Health Monitor ranges ───────────────────────────────────────────────────

export type VitalKey = 'restingHr' | 'hrv' | 'respRate' | 'skinTemp';

export type VitalStatus = {
  key: VitalKey;
  /** Tonight's value (skin temperature: °C deviation from baseline). */
  value: number | null;
  /** Personal normal range, null while calibrating. */
  range: [number, number] | null;
  inRange: boolean | null;
};

/** Minimum spread of the normal band, per metric (avoids an absurdly tight band). */
const FLOOR: Record<VitalKey, number> = { restingHr: 3, hrv: 6, respRate: 0.8, skinTemp: 0.3 };
const MIN_NIGHTS = 4;
/** Decimals shown. Limits are rounded to them, so that a value equal to the limit on screen is in range. */
const DIGITS: Record<VitalKey, number> = { restingHr: 0, hrv: 0, respRate: 1, skinTemp: 1 };

/**
 * Normal range = mean ± max(1.5 × SD, floor) of the previous 30 nights. Skin temperature is
 * handled as a deviation: its history is raw, its range is centred on 0 °C.
 */
export function vitalStatus(key: VitalKey, value: number | null, history: (number | null)[]): VitalStatus {
  const h = history.filter((v): v is number => v !== null && Number.isFinite(v)).slice(-30);
  if (h.length < MIN_NIGHTS) return { key, value: key === 'skinTemp' ? null : value, range: null, inRange: null };
  const mean = h.reduce((a, b) => a + b, 0) / h.length;
  const round = (v: number) => Math.round(v * 10 ** DIGITS[key]) / 10 ** DIGITS[key];
  const sd = Math.sqrt(h.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, h.length - 1));
  if (key === 'skinTemp') {
    const half = round(Math.max(1.5 * sd * SKIN_C_PER_RAW, FLOOR.skinTemp));
    const dev = value === null ? null : Math.round((value - mean) * SKIN_C_PER_RAW * 10) / 10;
    return { key, value: dev, range: [-half, half], inRange: dev === null ? null : Math.abs(dev) <= half };
  }
  const half = Math.max(1.5 * sd, FLOOR[key]);
  const range: [number, number] = [round(mean - half), round(mean + half)];
  return { key, value, range, inRange: value === null ? null : value >= range[0] && value <= range[1] };
}
