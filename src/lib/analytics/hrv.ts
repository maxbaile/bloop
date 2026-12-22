/**
 * HRV from R-R intervals, Task Force (1996) definitions.
 *
 * Beat continuity is tracked end to end: a successive difference is only taken between two beats
 * that really followed each other. A beat starts a new run when an earlier beat was removed (HR
 * anchoring, range, ectopic filter) or when time jumped (the strap stored no beat in between).
 * Without this, two survivors on either side of a removed beat form an artificial pair and HRV
 * grows with data loss alone.
 *
 * Cleaning: HR anchoring (below), physiological range, then Malik (1989) 20 % rejection against
 * the median of up to 2 neighbours each side within the same run (the beat itself excluded).
 */
import type { HRSample, RRSample } from './types';

const RR_MIN = 300; // 200 bpm
const RR_MAX = 2000; // 30 bpm
const ECTOPIC = 0.2;
const RADIUS = 2;
/** Minimum successive pairs for a short-window RMSSD. */
export const MIN_BEATS = 20;

/** Does beat i directly follow beat i−1? (Records are 1-s resolution: allow 1 s of rounding.) */
export function linked(rr: RRSample[], i: number): boolean {
  if (i <= 0) return false;
  const b = rr[i];
  return !b.gap && b.ts - rr[i - 1].ts <= b.ms / 1000 + 1;
}

/** Cleaned beats aligned with the input: v[i] is NaN when rejected; brk[i] = 1 when beat i starts a run. */
export type Clean = { v: Float64Array; brk: Uint8Array };

export function cleanRR(rr: RRSample[]): Clean {
  const n = rr.length;
  const v = new Float64Array(n);
  const brk = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    brk[i] = linked(rr, i) ? 0 : 1;
    const ms = rr[i].ms;
    v[i] = ms >= RR_MIN && ms <= RR_MAX ? ms : NaN;
  }
  const out = Float64Array.from(v);
  const nb: number[] = [];
  let runStart = 0;
  for (let i = 0; i < n; i++) {
    if (brk[i]) runStart = i;
    if (Number.isNaN(v[i])) continue;
    nb.length = 0;
    for (let j = Math.max(runStart, i - RADIUS); j < i; j++) if (!Number.isNaN(v[j])) nb.push(v[j]);
    for (let j = i + 1; j <= i + RADIUS && j < n && !brk[j]; j++) if (!Number.isNaN(v[j])) nb.push(v[j]);
    if (nb.length < 2) continue; // nothing to compare against: kept, but pairs still need a neighbour
    // Four values at most, sorted in place: this runs for every beat of every window of the night,
    // and Array.sort with a comparator took a third of the whole analysis.
    for (let a = 1; a < nb.length; a++) {
      const x = nb[a];
      let b = a - 1;
      for (; b >= 0 && nb[b] > x; b--) nb[b + 1] = nb[b];
      nb[b + 1] = x;
    }
    const k = nb.length;
    const local = k % 2 ? nb[k >> 1] : (nb[(k >> 1) - 1] + nb[k >> 1]) / 2;
    if (Math.abs(v[i] - local) > ECTOPIC * local) out[i] = NaN;
  }
  return { v: out, brk };
}

/** Is (i−1, i) a valid successive pair of cleaned beats? */
export const isPair = (c: Clean, i: number) =>
  i > 0 && !c.brk[i] && !Number.isNaN(c.v[i]) && !Number.isNaN(c.v[i - 1]);

/** RMSSD over beats [from, to) of a cleaned series, counting only real successive pairs. */
export function rmssdOf(c: Clean, from = 0, to = c.v.length): { value: number | null; pairs: number } {
  let s = 0;
  let k = 0;
  for (let i = from + 1; i < to; i++) {
    if (!isPair(c, i)) continue;
    const d = c.v[i] - c.v[i - 1];
    s += d * d;
    k++;
  }
  return { value: k ? Math.sqrt(s / k) : null, pairs: k };
}

/** RMSSD of an uninterrupted NN sequence. */
export function rmssd(nn: number[]): number | null {
  if (nn.length < 2) return null;
  let s = 0;
  for (let i = 1; i < nn.length; i++) {
    const d = nn[i] - nn[i - 1];
    s += d * d;
  }
  return Math.sqrt(s / (nn.length - 1));
}

/** Cleaned RMSSD, or null when fewer than `minPairs` real successive pairs remain. */
export function hrvRmssd(rr: RRSample[], minPairs = MIN_BEATS): number | null {
  const r = rmssdOf(cleanRR(rr));
  return r.pairs >= minPairs ? r.value : null;
}

/** Contiguous beats from plain intervals (tests, simulations): timestamps follow the beats. */
export function beatsOf(ms: number[], t0 = 0): RRSample[] {
  let t = t0 * 1000;
  return ms.map((m) => {
    t += m;
    return { ts: Math.floor(t / 1000), ms: m };
  });
}

/** Tolerance between an R-R interval and the strap's own HR for that second. */
export const HR_ANCHOR = 0.25;

const consistent = (ms: number, bpm: number, tolerance: number) =>
  ms > 0 && bpm > 0 && Math.abs(60000 / ms - bpm) <= tolerance * bpm;

/**
 * Keep only intervals consistent with the strap's heart rate at the same second (±25 %).
 *
 * The WHOOP 4.0 stores optical (PPG) beat detections. Measured on a real strap during the day,
 * only 14 % of stored R-R were within 10 bpm of the HR it reported for that second: missed beats
 * (one interval spanning two or three beats) and fragments. The strap's HR is a robust average, so
 * it is the reference. Intervals without an HR sample within 2 s are dropped. The beat after a
 * dropped one is flagged `gap`: it no longer follows its predecessor in the output.
 */
export function anchorRR(rr: RRSample[], hr: HRSample[], tolerance = HR_ANCHOR): RRSample[] {
  const out: RRSample[] = [];
  let j = 0;
  let dropped = false;
  for (const r of rr) {
    while (j < hr.length - 1 && Math.abs(hr[j + 1].ts - r.ts) <= Math.abs(hr[j].ts - r.ts)) j++;
    const h = hr[j];
    if (!h || Math.abs(h.ts - r.ts) > 2 || !consistent(r.ms, h.bpm, tolerance)) {
      dropped = true;
      continue;
    }
    out.push(dropped && !r.gap ? { ...r, gap: true } : r);
    dropped = false;
  }
  return out;
}

/** Window of synced beats behind the live HRV tile. */
export const RECENT_WINDOW_S = 300;
/** Newest synced beat older than this: no live value from history. */
export const RECENT_MAX_AGE_S = 600;

/**
 * HRV of the last 5 minutes of the strap's synced beats (`rr` ending at its newest beat, `hr` over
 * the same span), anchored to HR. Null when the newest beat is over 10 min old or fewer than 20
 * successive pairs remain. `at` is the window end (unix s).
 */
export function recentHrv(rr: RRSample[], hr: HRSample[], now: number): { value: number; at: number } | null {
  if (!rr.length) return null;
  const at = rr[rr.length - 1].ts;
  if (now - at > RECENT_MAX_AGE_S) return null;
  const from = at - RECENT_WINDOW_S;
  const v = hrvRmssd(
    anchorRR(
      rr.filter((b) => b.ts > from),
      hr,
    ),
    MIN_BEATS,
  );
  return v === null ? null : { value: Math.round(v), at };
}

/** French caption age for a live HRV window end: '5 dernières min', or 'il y a N min' past 90 s. */
export function hrvCaption(at: number | null, now: number): string {
  const age = at === null ? 0 : now - at;
  return age > 90 ? `RMSSD · il y a ${Math.round(age / 60)} min` : 'RMSSD · 5 dernières min';
}

/** Live variant: one realtime packet's intervals checked against its HR, stamped `ts`. */
export function anchorLive(
  rr: number[],
  bpm: number,
  ts: number,
  startGap = false,
  tolerance = HR_ANCHOR,
): { beats: RRSample[]; endsDropped: boolean } {
  const beats: RRSample[] = [];
  let dropped = startGap;
  for (const ms of rr) {
    if (!consistent(ms, bpm, tolerance)) {
      dropped = true;
      continue;
    }
    beats.push(dropped ? { ts, ms, gap: true } : { ts, ms });
    dropped = false;
  }
  return { beats, endsDropped: dropped };
}
