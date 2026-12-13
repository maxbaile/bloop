/**
 * Cardiovascular strain on a 0–21 log scale.
 *
 * - Intensity: Karvonen heart-rate reserve, %HRR = (HR − RHR) / (HRmax − RHR).
 * - Load: Edwards (1993) TRIMP — minutes × zone weight 1…5 at 50/60/70/80/90 %HRR, plus a
 *   small 0.1 weight for light activity (30–50 %HRR, e.g. walking) so ordinary days register.
 * - Scale: strain = 21 · ln(TRIMP + 1) / ln(7201); 7200 = weight 5 sustained for 24 h ↦ 21.0.
 *
 * Zones shown to the user follow the common %HRmax convention (50/60/70/80/90 %).
 * Calories: Keytel (2005) HR-based active expenditure above a light-activity threshold,
 * Mifflin–St Jeor BMR otherwise and for time without data.
 */
import type { HRSample, Profile } from './types';

const D = 7201;
const MAX_DT = 5; // seconds; larger gaps are strap-off, not exercise

export const tanakaMaxHr = (age: number) => Math.round(208 - 0.7 * age);

export function effectiveMaxHr(profile: Profile, observedPeak?: number | null): number {
  if (profile.maxHrOverride) return profile.maxHrOverride;
  return Math.max(tanakaMaxHr(profile.age), Math.round(observedPeak ?? 0));
}

export const strainFromTrimp = (trimp: number) => (21 * Math.log(trimp + 1)) / Math.log(D);

/** Per-sample durations in seconds (gap to the next sample, capped). */
function durations(hr: HRSample[]): number[] {
  const out = new Array<number>(hr.length);
  for (let i = 0; i < hr.length; i++) {
    const dt = i + 1 < hr.length ? hr[i + 1].ts - hr[i].ts : 1;
    out[i] = dt > 0 && dt <= MAX_DT ? dt : 1;
  }
  return out;
}

export function edwardsTrimp(hr: HRSample[], restingHr: number, maxHr: number): number {
  const hrr = maxHr - restingHr;
  if (hrr <= 0) return 0;
  const dts = durations(hr);
  let trimp = 0;
  for (let i = 0; i < hr.length; i++) {
    const pct = (hr[i].bpm - restingHr) / hrr;
    const w =
      pct >= 0.9 ? 5 : pct >= 0.8 ? 4 : pct >= 0.7 ? 3 : pct >= 0.6 ? 2 : pct >= 0.5 ? 1 : pct >= 0.3 ? 0.1 : 0;
    trimp += (w * dts[i]) / 60;
  }
  return trimp;
}

export function strain(hr: HRSample[], restingHr: number, maxHr: number): number {
  return Math.min(21, strainFromTrimp(edwardsTrimp(hr, restingHr, maxHr)));
}

/** Zone 0–5 by % of max HR (50/60/70/80/90), as WHOOP's live view. */
export function hrZone(hr: number | null, maxHr: number): number {
  if (!hr) return 0;
  const p = hr / maxHr;
  return p >= 0.9 ? 5 : p >= 0.8 ? 4 : p >= 0.7 ? 3 : p >= 0.6 ? 2 : p >= 0.5 ? 1 : 0;
}

/** Seconds in %HRmax zones 1–5 (50/60/70/80/90 %). */
export function zoneSeconds(hr: HRSample[], maxHr: number): number[] {
  const z = [0, 0, 0, 0, 0];
  const dts = durations(hr);
  for (let i = 0; i < hr.length; i++) {
    // Integer comparison: 10·bpm vs k·maxHr, no floating-point rounding at the boundaries.
    const b = hr[i].bpm * 10;
    if (b < 5 * maxHr) continue;
    const zone = b >= 9 * maxHr ? 4 : b >= 8 * maxHr ? 3 : b >= 7 * maxHr ? 2 : b >= 6 * maxHr ? 1 : 0;
    z[zone] += dts[i];
  }
  return z;
}

export function bmrKcalPerDay(p: Profile): number {
  const base = 10 * p.weightKg + 6.25 * p.heightCm - 5 * p.age;
  return p.sex === 'male' ? base + 5 : base - 161;
}

function keytelKcalPerMin(hr: number, p: Profile): number {
  const v =
    p.sex === 'male'
      ? -55.0969 + 0.6309 * hr + 0.1988 * p.weightKg + 0.2017 * p.age
      : -20.4022 + 0.4472 * hr - 0.1263 * p.weightKg + 0.074 * p.age;
  return v / 4.184;
}

/**
 * Energy over a window of `windowSeconds`. Time not covered by HR samples is billed at BMR so a
 * day with the strap off still shows a sensible total.
 */
export function calories(
  hr: HRSample[],
  p: Profile,
  restingHr: number,
  maxHr: number,
  windowSeconds: number,
  /** When given, effort is billed only in seconds where the wrist moves (a still arm at a high HR
   * is driving, stress or sensor noise, not exercise: Keytel would bill it as running). */
  moving?: (ts: number) => boolean,
): number {
  const bmrPerSec = bmrKcalPerDay(p) / 86400;
  const activeFrom = restingHr + 0.3 * (maxHr - restingHr);
  const dts = durations(hr);
  let covered = 0;
  let kcal = 0;
  for (let i = 0; i < hr.length; i++) {
    covered += dts[i];
    const rest = bmrPerSec * dts[i];
    const effort = hr[i].bpm >= activeFrom && (!moving || moving(hr[i].ts));
    kcal += effort ? Math.max(rest, (keytelKcalPerMin(hr[i].bpm, p) / 60) * dts[i]) : rest;
  }
  return kcal + Math.max(0, windowSeconds - covered) * bmrPerSec;
}
