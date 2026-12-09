/**
 * Sleep detection + approximate 4-stage hypnogram from 1 Hz HR, R-R and gravity.
 *
 * 1. Wake/sleep spine: actigraphy. A sample is "still" when the gravity vector moves < 0.01 g.
 *    An epoch is sleep-like when ≥ 70 % of the surrounding 15 min is still.
 * 2. Sessions: sleep-like runs, bridging brief awakenings (≤ 15 min), broken by data gaps
 *    (> 20 min). HR-confirmed against the day's median. Lying still awake in bed (phone in hand,
 *    before sleep or after waking) is still for the accelerometer: 5-min blocks at the edges whose
 *    HR sits well above the session's sleeping HR are trimmed off. ≥ 3 h = night, else nap.
 * 3. Staging per 30 s epoch, from session-relative percentiles of 5-min HR, RMSSD and HR
 *    variability plus movement (deep = still + high vagal tone + low HR; REM = still +
 *    activated / irregular HR; wake = moving + activated). Then majority smoothing and
 *    physiology constraints (no REM in the first 15 min, deep biased to the first 60 %).
 *
 * EEG-free staging tops out around 65–73 % epoch agreement in the literature: treat stages,
 * especially deep minutes, as estimates.
 */
import { cleanRR, isPair, rmssdOf } from './hrv';
import { lowerBound, mean, median, medianInt, percentile, window } from './stats';
import type { GravitySample, HRSample, RRSample, SleepSession, Stage, StageSegment } from './types';

const EPOCH = 30;
const STILL_G = 0.01;
const STILL_WIN = 30; // epochs (15 min)
const STILL_FRAC = 0.7;
const BRIDGE = 30; // epochs (15 min) of wake bridged inside a session
const GAP = 20 * 60; // s: data gap that breaks a session
const MIN_NIGHT = 180; // min in bed: a shorter session is a nap (a 47-min doze before bed was taken for the night)
/** Share of a session's epochs that must carry HR (off-wrist stillness has none). */
const MIN_HR_COVERAGE = 0.5;
const EDGE_BLOCK = 10; // epochs (5 min) tested at the session edges
const AWAKE_HR = 1.2; // edge block HR above 120 % of the sleeping HR (and +10 bpm): awake in bed
const MIN_NAP = 20; // min

export type Epoch = {
  ts: number;
  hasData: boolean;
  still: number; // fraction of gravity samples that were still, NaN without gravity
  hr: number; // mean HR in epoch, NaN if none
};

function buildEpochs(from: number, to: number, hr: HRSample[], grav: GravitySample[]): Epoch[] {
  const n = Math.max(0, Math.floor((to - from) / EPOCH));
  const stillCnt = new Float64Array(n);
  const gravCnt = new Float64Array(n);
  const hrSum = new Float64Array(n);
  const hrCnt = new Float64Array(n);

  for (let i = 1; i < grav.length; i++) {
    const a = grav[i - 1];
    const b = grav[i];
    if (b.ts - a.ts > 10) continue;
    const e = Math.floor((b.ts - from) / EPOCH);
    if (e < 0 || e >= n) continue;
    const d = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    gravCnt[e]++;
    if (d < STILL_G) stillCnt[e]++;
  }
  for (const s of hr) {
    const e = Math.floor((s.ts - from) / EPOCH);
    if (e < 0 || e >= n || s.bpm < 25 || s.bpm > 230) continue;
    hrSum[e] += s.bpm;
    hrCnt[e]++;
  }

  const out: Epoch[] = new Array(n);
  for (let e = 0; e < n; e++) {
    out[e] = {
      ts: from + e * EPOCH,
      hasData: gravCnt[e] > 0 || hrCnt[e] > 0,
      still: gravCnt[e] > 0 ? stillCnt[e] / gravCnt[e] : NaN,
      hr: hrCnt[e] > 0 ? hrSum[e] / hrCnt[e] : NaN,
    };
  }
  return out;
}

/** Sleep-like flag per epoch from rolling stillness (prefix sums: O(n)). */
function sleepLike(ep: Epoch[]): boolean[] {
  const half = STILL_WIN >> 1;
  const n = ep.length;
  const sum = new Float64Array(n + 1);
  const cnt = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    const v = ep[i].still;
    sum[i + 1] = sum[i] + (Number.isNaN(v) ? 0 : v);
    cnt[i + 1] = cnt[i] + (Number.isNaN(v) ? 0 : 1);
  }
  const out = new Array<boolean>(n);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - half);
    const b = Math.min(n, i + half);
    const c = cnt[b] - cnt[a];
    out[i] = c >= STILL_WIN * 0.5 && (sum[b] - sum[a]) / c >= STILL_FRAC;
  }
  return out;
}

export type Run = { a: number; b: number }; // epoch indices, inclusive a, exclusive b

function findRuns(ep: Epoch[], like: boolean[]): Run[] {
  const runs: Run[] = [];
  let cur: Run | null = null;
  let lastSleep = -1;
  let lastData = -1;
  for (let i = 0; i < ep.length; i++) {
    if (ep[i].hasData) {
      if (cur && lastData >= 0 && (i - lastData) * EPOCH > GAP) {
        runs.push({ a: cur.a, b: lastSleep + 1 });
        cur = null;
      }
      lastData = i;
    }
    if (!like[i]) continue;
    if (cur && i - lastSleep > BRIDGE) {
      runs.push({ a: cur.a, b: lastSleep + 1 });
      cur = null;
    }
    if (!cur) cur = { a: i, b: i + 1 };
    lastSleep = i;
  }
  if (cur) runs.push({ a: cur.a, b: lastSleep + 1 });
  return runs;
}

/** Rolling mean / SD over valid (non-NaN) values in [i-half, i+half], via prefix sums. */
function rollingStats(xs: number[], half: number): { mean: number[]; sd: number[] } {
  const n = xs.length;
  const s1 = new Float64Array(n + 1);
  const s2 = new Float64Array(n + 1);
  const c = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    const v = xs[i];
    const ok = !Number.isNaN(v);
    s1[i + 1] = s1[i] + (ok ? v : 0);
    s2[i + 1] = s2[i] + (ok ? v * v : 0);
    c[i + 1] = c[i] + (ok ? 1 : 0);
  }
  const mean = new Array<number>(n);
  const sdv = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - half);
    const b = Math.min(n, i + half + 1);
    const k = c[b] - c[a];
    const m = k ? (s1[b] - s1[a]) / k : NaN;
    mean[i] = m;
    sdv[i] = k >= 2 ? Math.sqrt(Math.max(0, (s2[b] - s2[a] - k * m * m) / (k - 1))) : NaN;
  }
  return { mean, sd: sdv };
}

/**
 * RMSSD per epoch over a ±2.5 min window. R-R is cleaned ONCE for the whole session, then the
 * squared differences of real successive pairs are prefix-summed so each epoch is O(log n).
 */
function epochRmssd(ep: Epoch[], rr: RRSample[]): number[] {
  const c = cleanRR(rr);
  const n = rr.length;
  const sq = new Float64Array(n + 1); // sq[k]: Σ d² of valid pairs (i−1, i) with i < k
  const cnt = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) {
    const ok = isPair(c, i);
    const d = ok ? c.v[i] - c.v[i - 1] : 0;
    sq[i + 1] = sq[i] + d * d;
    cnt[i + 1] = cnt[i] + (ok ? 1 : 0);
  }
  return ep.map((e) => {
    const a = lowerBound(rr, e.ts - 135);
    const b = lowerBound(rr, e.ts + 165);
    if (b - a < 2) return NaN;
    // Pairs whose both beats lie in [a, b): i from a+1 to b−1.
    const pairs = cnt[b] - cnt[a + 1];
    if (pairs < 10) return NaN;
    return Math.sqrt((sq[b] - sq[a + 1]) / pairs);
  });
}

function stageSession(ep: Epoch[], rr: RRSample[]): Stage[] {
  const n = ep.length;
  const hrSeries = ep.map((e) => e.hr);
  const hr5 = rollingStats(hrSeries, 5).mean;
  const hrVar = rollingStats(hrSeries, 10).sd;
  const rm = epochRmssd(ep, rr);
  const move = ep.map((e) => (Number.isNaN(e.still) ? 0 : 1 - e.still));

  const valid = (xs: number[]) => xs.filter((v) => !Number.isNaN(v));
  const hrV = valid(hr5);
  const rmV = valid(rm);
  const varV = valid(hrVar);
  const hrP15 = percentile(hrV, 15) ?? NaN;
  const hrP25 = percentile(hrV, 25) ?? NaN;
  const hrP60 = percentile(hrV, 60) ?? NaN;
  const rmP40 = percentile(rmV, 40) ?? NaN;
  const rmP70 = percentile(rmV, 70) ?? NaN;
  const varP35 = percentile(varV, 35) ?? NaN;
  const varP65 = percentile(varV, 65) ?? NaN;

  const raw: Stage[] = ep.map((e, i) => {
    const h = hr5[i];
    const r = rm[i];
    const v = hrVar[i];
    const m = move[i];
    if (!e.hasData) return 'wake';
    if (m >= 0.35 || (m >= 0.15 && (Number.isNaN(h) || h >= hrP60))) return 'wake';
    const deep = !Number.isNaN(r)
      ? m <= 0.05 && r >= rmP70 && h <= hrP25
      : m <= 0.05 && h <= hrP15 && v <= varP35;
    if (deep) return 'deep';
    if (m <= 0.1 && h >= hrP60 && (v >= varP65 || (!Number.isNaN(r) && r <= rmP40))) return 'rem';
    return 'light';
  });

  // Majority vote over 5 epochs.
  const smooth: Stage[] = raw.map((s, i) => {
    const counts = new Map<Stage, number>();
    for (let j = Math.max(0, i - 2); j <= Math.min(n - 1, i + 2); j++) {
      counts.set(raw[j], (counts.get(raw[j]) ?? 0) + 1);
    }
    let best = s;
    let bestN = counts.get(s) ?? 0;
    for (const [k, c] of counts) if (c > bestN) [best, bestN] = [k, c];
    return best;
  });

  // Physiology: no REM in the first 15 min; deep concentrated early in the night.
  const deepCutoff = Math.floor(n * 0.6);
  return smooth.map((s, i) => {
    if (s === 'rem' && i < 30) return 'light';
    if (s === 'deep' && i > deepCutoff) return 'light';
    return s;
  });
}

function toSegments(ep: Epoch[], stages: Stage[]): StageSegment[] {
  const segs: StageSegment[] = [];
  for (let i = 0; i < stages.length; i++) {
    const last = segs[segs.length - 1];
    if (last && last.stage === stages[i]) last.end = ep[i].ts + EPOCH;
    else segs.push({ stage: stages[i], start: ep[i].ts, end: ep[i].ts + EPOCH });
  }
  return segs;
}

/** Lowest sustained HR: minimum of 5-min bin means (bins need ≥ 60 % coverage). */
export function restingHrOf(hr: HRSample[], from: number, to: number): number | null {
  let best: number | null = null;
  for (let t = from; t + 300 <= to; t += 300) {
    const bin = window(hr, t, t + 300);
    if (bin.length < 180) continue;
    const m = mean(bin.map((s) => s.bpm))!;
    if (best === null || m < best) best = m;
  }
  return best === null ? null : Math.round(best);
}

/**
 * Median RMSSD over 5-min tumbling windows of asleep time. Windows run over continuous sleep, across
 * light/deep/REM boundaries (staging is heuristic; it shouldn't decide which windows count), and
 * need 60 real successive pairs.
 */
function sessionHrv(rr: RRSample[], segs: StageSegment[]): number | null {
  const spans: [number, number][] = [];
  for (const s of segs) {
    if (s.stage === 'wake') continue;
    const last = spans[spans.length - 1];
    if (last && s.start <= last[1]) last[1] = Math.max(last[1], s.end);
    else spans.push([s.start, s.end]);
  }
  const vals: number[] = [];
  for (const [from, to] of spans) {
    for (let t = from; t + 300 <= to; t += 300) {
      const r = rmssdOf(cleanRR(window(rr, t, t + 300)));
      if (r.pairs >= 60) vals.push(r.value!);
    }
  }
  if (vals.length === 0) return null;
  // Median of windows resists a few noisy ones.
  return Math.round(median(vals)!);
}

export function detectSleep(
  from: number,
  to: number,
  hr: HRSample[],
  rr: RRSample[],
  grav: GravitySample[],
): SleepSession[] {
  const ep = buildEpochs(from, to, hr, grav);
  if (ep.length === 0) return [];
  const like = sleepLike(ep);
  const dayMedianHr = hr.length >= 30 ? medianInt(hr.map((s) => s.bpm)) : null;

  const sessions: SleepSession[] = [];
  for (const raw of findRuns(ep, like)) {
    const run = trimAwakeEdges(ep, raw);
    const minutes = ((run.b - run.a) * EPOCH) / 60;
    if (minutes < MIN_NAP) continue;
    const sub = ep.slice(run.a, run.b);
    const runHr = valid(sub.map((e) => e.hr));
    // Worn evidence: a strap left on a table is perfectly still but records no HR (hr = 0 is
    // dropped at decode). Without HR on most of the run it is not sleep.
    if (runHr.length < MIN_HR_COVERAGE * sub.length) continue;
    if (dayMedianHr !== null && runHr.length >= 10 && mean(runHr)! > 1.05 * dayMedianHr) continue;

    const start = sub[0].ts;
    const end = sub[sub.length - 1].ts + EPOCH;
    const sessRR = window(rr, start - 300, end + 300);
    const stages = stageSession(sub, sessRR);
    const segs = toSegments(sub, stages);

    const minsOf = (st: Stage) => (stages.filter((s) => s === st).length * EPOCH) / 60;
    const awake = minsOf('wake');
    const inBed = (end - start) / 60;
    const asleep = inBed - awake;
    const interior = segs.slice(1, -1);
    sessions.push({
      start,
      end,
      inBed,
      asleep,
      light: minsOf('light'),
      deep: minsOf('deep'),
      rem: minsOf('rem'),
      awake,
      efficiency: inBed > 0 ? asleep / inBed : 0,
      disturbances: interior.filter((s) => s.stage === 'wake').length,
      restingHr: restingHrOf(window(hr, start, end), start, end),
      hrv: sessionHrv(window(rr, start, end), segs),
      stages: segs,
      isNap: minutes < MIN_NIGHT,
    });
  }
  return sessions;
}

const valid = (xs: number[]) => xs.filter((v) => !Number.isNaN(v));

/** Mean HR of epochs [a, b), NaN without HR. */
function blockHr(ep: Epoch[], a: number, b: number): number {
  const v = valid(ep.slice(a, b).map((e) => e.hr));
  return v.length ? mean(v)! : NaN;
}

/**
 * Remove 5-min blocks at either end of a run while their HR is clearly above the run's sleeping
 * HR (median epoch HR): awake but still, e.g. scrolling in bed. Measured on a real morning: HR
 * 74–85 for 40 min after waking at ~10:20 against 58–64 asleep, with no movement.
 */
export function trimAwakeEdges(ep: Epoch[], run: Run): Run {
  const hrs = valid(ep.slice(run.a, run.b).map((e) => e.hr));
  if (hrs.length < 2 * EDGE_BLOCK) return run;
  const ref = median(hrs)!;
  const limit = Math.max(ref * AWAKE_HR, ref + 10);
  let { a, b } = run;
  while (b - a > 2 * EDGE_BLOCK && blockHr(ep, b - EDGE_BLOCK, b) > limit) b -= EDGE_BLOCK;
  while (b - a > 2 * EDGE_BLOCK && blockHr(ep, a, a + EDGE_BLOCK) > limit) a += EDGE_BLOCK;
  return { a, b };
}
