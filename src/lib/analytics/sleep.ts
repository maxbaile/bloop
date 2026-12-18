/**
 * Sleep detection + approximate 4-stage hypnogram from 1 Hz HR, R-R and gravity.
 *
 * 1. Wake/sleep spine: actigraphy. A sample is "still" when the gravity vector moves < 0.01 g.
 *    An epoch is sleep-like when ≥ 70 % of the surrounding 15 min is still.
 * 2. Sessions: sleep-like runs, bridging brief awakenings (≤ 15 min), broken by data gaps
 *    (> 20 min). HR-confirmed against the day's median. Lying still awake in bed (phone in hand,
 *    before sleep or after waking) is still for the accelerometer: 5-min blocks at the edges whose
 *    HR sits well above the session's sleeping HR are trimmed off. ≥ 3 h = night, else nap.
 * 3. Staging per 30 s epoch: a small softmax + hidden-Markov model over drift-robust HR level,
 *    HR variability, wrist movement and night position, fitted on open wrist datasets scored
 *    against polysomnography and an EEG headband (see stageEpochs).
 *
 * EEG-free staging tops out around 65–73 % epoch agreement in the literature: treat stages,
 * especially deep minutes, as estimates.
 */
import { cleanRR, rmssdOf } from './hrv';
import { mean, median, medianInt, percentile, window } from './stats';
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
const AWAKE_HR = 1.12; // edge block HR above 112 % of the sleeping HR (and +7 bpm): awake in bed
const AWAKE_BPM = 7;
const AWAKE_SHARE = 0.75; // share of awake blocks in a trimmed edge stretch
const MAX_STILL_AWAKE = 12; // edge blocks (1 h): a longer, motionless "awake" stretch is sleep at a raised HR
const MOTIONLESS = 0.95; // block share of still seconds that rules out lying awake (phone, fidgeting)
const STILL_SHARE = 0.6; // share of motionless blocks that makes a long edge stretch sleep
const MIN_NAP = 20; // min

export type Epoch = {
  ts: number;
  hasData: boolean;
  still: number; // fraction of gravity samples that were still, NaN without gravity
  move: number; // mean per-second gravity change (g), NaN with < 10 consecutive pairs
  hr: number; // mean HR in epoch, NaN if none
};

function buildEpochs(from: number, to: number, hr: HRSample[], grav: GravitySample[]): Epoch[] {
  const n = Math.max(0, Math.floor((to - from) / EPOCH));
  const stillCnt = new Float64Array(n);
  const gravCnt = new Float64Array(n);
  const hrSum = new Float64Array(n);
  const hrCnt = new Float64Array(n);
  const moveSum = new Float64Array(n);
  const moveCnt = new Float64Array(n);

  for (let i = 1; i < grav.length; i++) {
    const a = grav[i - 1];
    const b = grav[i];
    if (b.ts - a.ts > 10) continue;
    const e = Math.floor((b.ts - from) / EPOCH);
    if (e < 0 || e >= n) continue;
    const d = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    gravCnt[e]++;
    if (d < STILL_G) stillCnt[e]++;
    if (b.ts - a.ts <= 2) {
      moveSum[e] += d;
      moveCnt[e]++;
    }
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
      move: moveCnt[e] >= 10 ? moveSum[e] / moveCnt[e] : NaN,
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

/**
 * Stage model: a softmax over 20 per-epoch features, smoothed by a hidden-Markov transition matrix
 * (Viterbi). Classes: wake, light (N1+N2), deep (N3), REM. Fitted with our own code and features on
 * two open datasets of Apple Watch HR + accelerometer recordings, both on PhysioNet under the Open
 * Data Commons Attribution License 1.0 (attribution: cite the dataset):
 *   - "sleep-accel", Walch et al., Sleep 2019: 31 nights scored from polysomnography (PSG);
 *   - "bidsleep", Song et al., PhysioNet 2026 / IEEE TBME 2026: one night from each of 24 of its 47
 *     healthy adults, scored by a sleep expert from a Dreem 2 EEG headband (not full PSG).
 * Features (HR is the epoch mean of the 1 Hz stream; R-R is not used: neither dataset has it):
 *   HR level, relative to a rolling baseline so a slow drift (alcohol, a late fever) doesn't read
 *   as a stage: HR (±5 epochs) − median over ±30 min / − median over ±1 h / − minimum over ±30 min,
 *   HR (±20 epochs) − median over ±30 min, percentile among ±1 h, and the 10- vs 30-min HR trend
 *   (all over the residual SD); HR variability: log SD of HR over ±3, ±10 and ±30 epochs and of HR
 *   around its 10-epoch trend (z-scored over the session); wrist movement: log mean gravity change
 *   over ±2 and ±10 epochs, share of moving epochs, stillness, log time since / until the last
 *   movement; night position: fraction and hours elapsed (and their squares).
 * Stage shares are calibrated, on purpose, to WHOOP-like levels rather than to PSG: the class
 * offsets are set so that, inside the session, the PSG nights come out at wake 9 / light 52 /
 * deep 20 / REM 19 %. Deep sleep is ~22 % of sleep, as in the headband labels (23–25 %) and WHOOP's
 * reports (~21–24 %), where PSG N3 is ~15 %; REM stays near PSG's level.
 * Scores: leave-one-subject-out on the 31 PSG nights (each night scored by a model fitted without
 * its subject; the headband nights stay in training), over every scored epoch of the recording
 * (epochs outside the detected session count as wake): 61.4 % agreement, Cohen's κ 0.42; recall
 * wake 65 / light 63 / deep 68 / REM 51 %, precision 35 / 74 / 51 / 64 %. Calibrated to the PSG
 * shares instead, the same model scores 63.4 %, κ 0.43 (deep recall 56 %, precision 60 %): the
 * WHOOP-like deep share costs ~0.01 κ and labels some PSG light sleep as deep. The previous model
 * (diagonal Gaussians over 4 session-z-scored features, same protocol): 59.3 %, κ 0.36, deep
 * recall 43 %, REM 53 %; per night, κ +0.05 ± 0.02 (better on 22 of 31 nights). On the headband
 * nights (8-fold by subject): κ 0.40 against 0.32 for the previous model. Literature reference:
 * WHOOP's own 4-stage κ 0.47 against PSG (Miller et al. 2020).
 */
const STAGES: Stage[] = ['wake', 'light', 'deep', 'rem'];
/** Standardized features are clipped to ±4 SD: a linear model must not extrapolate past its data. */
const CLIP = 4;
const MODEL = {
  /** Feature standardization (training mean and SD). */
  mean: [0.1279, 0.0918, 1.7711, 0.1268, 0.496, -0.0014, -0.0064, -0.0069, -0.0044, -0.0076, -5.1738, -4.9234, 0.0588, 0.9663, 2.7528, 2.7495, 0.4984, 0.3301, 3.3655, 1.5709],
  sd: [0.9965, 1.0018, 1.4155, 0.6193, 0.2811, 0.6565, 0.9954, 0.9943, 0.9927, 0.995, 0.8979, 0.7785, 0.0817, 0.0766, 1.2685, 1.2615, 0.2859, 0.2943, 2.0935, 1.589],
  /** Softmax weights per class (wake, light, deep, REM); last column: intercept with offsets folded in. */
  w: [
    [0.2615, -0.1559, -0.0729, 0.0786, -0.0492, -0.0276, 0.1373, -0.1015, 0.219, 0.047, -0.2609, 0.2111, 0.3872, -0.3838, -0.6161, 0.1783, -1.4223, 1.4155, -1.0908, 0.9572, 0.8516],
    [0.2032, -0.1918, -0.1374, -0.028, -0.1707, -0.1211, -0.1053, 0.0329, 0.0019, 0.0614, 0.1035, -0.0452, 0.0407, 0.1524, -0.2084, 0.2787, -0.1314, -0.074, 0.6161, -0.1273, 2.1557],
    [0.4559, -0.5009, 0.286, -0.1572, -0.1343, 0.0167, -0.4299, -0.303, -0.2646, -0.0922, 0.3516, 0.0626, -0.2401, 0.1218, 0.7976, -0.3481, 0.5396, -0.5935, -0.2182, -0.5634, 0.7719],
    [-0.7858, 0.736, -0.033, 0.0925, 0.3335, 0.1365, 0.3924, 0.3698, 0.0642, -0.0095, -0.2037, -0.2306, -0.2154, 0.1427, -0.0688, -0.1148, 0.8042, -0.5674, 0.6627, -0.1937, 0.9849],
  ],
  /** P(next epoch's stage | this epoch's stage). */
  trans: [
    [0.8345, 0.153, 0.0028, 0.0097],
    [0.0197, 0.9499, 0.013, 0.0174],
    [0.0088, 0.0284, 0.9603, 0.0024],
    [0.0073, 0.0325, 0.0009, 0.9592],
  ],
};

/**
 * Deep sleep doesn't start at lights out, but the model has no feature for it: a still sleeper whose
 * HR is easing down reads as deep from the first minutes. On the 31 PSG nights nobody is in deep
 * sleep in the first 20 min of the detected session (≤ 1 % of epochs), where the model put 8–21 % of
 * them, and 46 % of the first hour against 27 % in truth. So there is no deep sleep in the first
 * `none` minutes (same score with 0 to 20), and the deep logit starts `logit` lower and recovers
 * linearly over `minutes`. The last two chosen on the PSG nights (leave-one-subject-out: the
 * same pair in 29 of 31 folds), model weights unchanged: full pipeline κ 0.427 → 0.439, first hour
 * 0.43 → 0.52, deep precision 52 → 57 %, recall 70 → 67 %; better on 21 nights,
 * worse on 6. It also takes about a tenth off the deep share described above.
 */
const DEEP_ONSET = { none: 10, logit: 3, minutes: 45 };

/** Mean (or population SD) of the valid values of xs in [i − h, i + h] (prefix sums: O(n)). */
function rollStat(xs: number[], h: number, sd = false): number[] {
  const n = xs.length;
  const s = new Float64Array(n + 1);
  const q = new Float64Array(n + 1);
  const c = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    const ok = !Number.isNaN(xs[i]);
    s[i + 1] = s[i] + (ok ? xs[i] : 0);
    q[i + 1] = q[i] + (ok ? xs[i] * xs[i] : 0);
    c[i + 1] = c[i] + (ok ? 1 : 0);
  }
  return xs.map((_, i) => {
    const a = Math.max(0, i - h);
    const b = Math.min(n, i + h + 1);
    const k = c[b] - c[a];
    if (!k) return NaN;
    const m = (s[b] - s[a]) / k;
    return sd ? Math.sqrt(Math.max(0, (q[b] - q[a]) / k - m * m)) : m;
  });
}
/** Lowest index of a sorted array whose value is ≥ x. */
function lowerBound(v: number[], x: number): number {
  let lo = 0;
  let hi = v.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (v[m] < x) lo = m + 1;
    else hi = m;
  }
  return lo;
}
/** Sorted valid values of xs in a window sliding over [i − h, i + h]: f(window, i) per epoch. */
function rollSorted(xs: number[], h: number, f: (win: number[], i: number) => number): number[] {
  const win: number[] = [];
  const add = (v: number) => !Number.isNaN(v) && win.splice(lowerBound(win, v), 0, v);
  const drop = (v: number) => !Number.isNaN(v) && win.splice(lowerBound(win, v), 1);
  for (let j = 0; j < Math.min(h, xs.length); j++) add(xs[j]);
  return xs.map((_, i) => {
    if (i + h < xs.length) add(xs[i + h]);
    if (i - h - 1 >= 0) drop(xs[i - h - 1]);
    return win.length ? f(win, i) : NaN;
  });
}
const validOf = (xs: number[]) => xs.filter((v) => !Number.isNaN(v));
const avg = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
const popSd = (v: number[]) => {
  const m = avg(v);
  return Math.sqrt(avg(v.map((x) => (x - m) ** 2)));
};
const zScore = (xs: number[]) => {
  const v = validOf(xs);
  if (!v.length) return xs.map(() => NaN);
  const m = avg(v);
  const s = popSd(v) || 1;
  return xs.map((x) => (x - m) / s);
};

/** Per-epoch stage features of one session (see the model comment); NaN where undefined. */
export function stageFeatures(ep: Epoch[]): number[][] {
  const n = ep.length;
  const hr = ep.map((e) => e.hr);
  const move = ep.map((e) => e.move);
  const hr5 = rollStat(hr, 5);
  const hr20 = rollStat(hr, 20);
  const hr60 = rollStat(hr, 60);
  const trend = rollStat(hr, 10);
  const median = (w: number[]) => w[w.length >> 1];
  const base30 = rollSorted(hr5, 60, median);
  const base60 = rollSorted(hr5, 120, median);
  const r30 = hr5.map((h, i) => h - base30[i]);
  const r60 = hr5.map((h, i) => h - base60[i]);
  const rs30 = Math.max(1, popSd(validOf(r30)));
  const rs60 = Math.max(1, popSd(validOf(r60)));
  const min30 = rollSorted(hr5, 60, (w) => w[0]);
  const rank60 = rollSorted(hr5, 120, (w, i) => (Number.isNaN(hr5[i]) ? NaN : lowerBound(w, hr5[i]) / w.length));
  const logSd = (xs: number[], h: number) => zScore(rollStat(xs, h, true).map((v) => Math.log(v + 0.3)));
  const sd3 = logSd(hr, 3);
  const sd10 = logSd(hr, 10);
  const sd30 = logSd(hr, 30);
  const resid = logSd(
    hr.map((h, i) => h - trend[i]),
    5,
  );
  const logMove = (v: number) => Math.log((Number.isNaN(v) ? 0 : v) + 0.002);
  const mv2 = rollStat(move, 2);
  const mv10 = rollStat(move, 10);
  const moved = move.map((m) => (m > 0.02 ? 1 : 0)); // NaN compares false
  const movedShare = rollStat(moved, 10);
  const still2 = rollStat(
    ep.map((e) => e.still),
    2,
  );
  const since = new Array<number>(n);
  const until = new Array<number>(n);
  for (let i = 0, last = -1000; i < n; i++) {
    if (moved[i]) last = i;
    since[i] = Math.log1p(Math.min(120, i - last));
  }
  for (let i = n - 1, last = n + 1000; i >= 0; i--) {
    if (moved[i]) last = i;
    until[i] = Math.log1p(Math.min(120, last - i));
  }
  return ep.map((_, i) => {
    const pos = n > 1 ? i / (n - 1) : 0;
    const hours = (i * EPOCH) / 3600;
    return [
      r30[i] / rs30,
      r60[i] / rs60,
      (hr5[i] - min30[i]) / rs30,
      (hr20[i] - base30[i]) / rs30,
      rank60[i],
      (hr20[i] - hr60[i]) / rs30,
      sd3[i],
      sd10[i],
      sd30[i],
      resid[i],
      logMove(mv2[i]),
      logMove(mv10[i]),
      movedShare[i],
      Number.isNaN(still2[i]) ? 1 : still2[i],
      since[i],
      until[i],
      pos,
      pos * pos,
      hours,
      Math.min(hours, 9) ** 2 / 10,
    ];
  });
}

export function stageEpochs(ep: Epoch[]): Stage[] {
  const n = ep.length;
  if (n === 0) return [];
  const feats = stageFeatures(ep);
  const F = MODEL.mean.length;
  // Emission score per class: the softmax logit (the log-sum-exp is common to the classes, so
  // Viterbi doesn't need it); `w[F]` holds the intercept, the class-prior and share offsets folded in.
  const ll = ep.map((e, i) => {
    if (!e.hasData) return STAGES.map((st) => (st === 'wake' ? 0 : -Infinity));
    const z = feats[i].map((v, j) => (Number.isNaN(v) ? 0 : Math.max(-CLIP, Math.min(CLIP, (v - MODEL.mean[j]) / MODEL.sd[j]))));
    const min = (i * EPOCH) / 60;
    const onset = min < DEEP_ONSET.none ? Infinity : DEEP_ONSET.logit * Math.max(0, 1 - min / DEEP_ONSET.minutes);
    return MODEL.w.map((w, c) => {
      let a = w[F] - (STAGES[c] === 'deep' ? onset : 0);
      for (let j = 0; j < F; j++) a += w[j] * z[j];
      return a;
    });
  });

  // Viterbi.
  const lt = MODEL.trans.map((row) => row.map(Math.log));
  let dp = ll[0].slice();
  const back: Int8Array[] = [];
  for (let i = 1; i < n; i++) {
    const next = new Array<number>(4);
    const bp = new Int8Array(4);
    for (let c = 0; c < 4; c++) {
      let best = -Infinity;
      let arg = 0;
      for (let p = 0; p < 4; p++) {
        const v = dp[p] + lt[p][c];
        if (v > best) [best, arg] = [v, p];
      }
      next[c] = best + ll[i][c];
      bp[c] = arg;
    }
    back.push(bp);
    dp = next;
  }
  const path = new Array<number>(n);
  path[n - 1] = dp.indexOf(Math.max(...dp));
  for (let i = n - 1; i > 0; i--) path[i - 1] = back[i - 1][path[i]];
  return path.map((c) => STAGES[c]);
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

/**
 * Resting HR as WHOOP describes it: a dynamic average of the HR during deep (slow-wave) sleep,
 * weighted toward the night's last deep period. 1-min bins inside deep segments (≥ 60 % covered);
 * a bin weighs 1 + late × its position in the night (0 at the start, 1 at the end), times `last`
 * inside the last deep period (the last deep segment of ≥ 5 min); bins outside the interquartile
 * fences (motion, a swallowed artefact) are dropped.
 */
export const RHR_WEIGHTING = {
  binS: 60,
  minCover: 0.6,
  /** A bin at the night's end weighs 1 + late (3×) one at its start, linearly in between. */
  late: 2,
  /** Bins inside the last deep period weigh this many times more. */
  last: 2,
  /** Shortest deep segment that counts as the last deep period, s. */
  minLastS: 300,
  /** Fewer deep bins than this (10 min): no deep-sleep RHR, the fallback applies. */
  minBins: 10,
  fence: 1.5,
  /**
   * At most this many bpm above the night's lowest sustained HR (ours): when all the deep sleep sits
   * early at a raised HR (after alcohol, say), the deep-sleep average alone would read a resting HR
   * far above anything the night actually settled at.
   */
  maxAboveFloor: 8,
} as const;

/**
 * Resting HR of a sleep over [from, to): the deep-sleep weighted average (RHR_WEIGHTING) when `segs`
 * carry enough deep sleep, else the lowest sustained HR (minimum of 5-min bin means, bins ≥ 60 %
 * covered): naps, nights without deep sleep or with too little HR in it. The deep-sleep value is
 * capped at that lowest HR + RHR_WEIGHTING.maxAboveFloor.
 */
export function restingHrOf(hr: HRSample[], from: number, to: number, segs?: StageSegment[]): number | null {
  let best: number | null = null;
  for (let t = from; t + 300 <= to; t += 300) {
    const bin = window(hr, t, t + 300);
    if (bin.length < 180) continue;
    const m = mean(bin.map((x) => x.bpm))!;
    if (best === null || m < best) best = m;
  }
  const floor = best === null ? null : Math.round(best);
  const deep = (segs ?? []).filter((s) => s.stage === 'deep' && s.end > from && s.start < to);
  if (deep.length) {
    const W = RHR_WEIGHTING;
    const lastDeep = [...deep].reverse().find((d) => d.end - d.start >= W.minLastS) ?? deep[deep.length - 1];
    const span = Math.max(1, to - from);
    const bins: { v: number; w: number }[] = [];
    for (const d of deep) {
      for (let t = Math.max(from, d.start); t + W.binS <= Math.min(to, d.end); t += W.binS) {
        const bin = window(hr, t, t + W.binS);
        if (bin.length < W.minCover * W.binS) continue;
        const position = (t + W.binS / 2 - from) / span;
        bins.push({ v: mean(bin.map((x) => x.bpm))!, w: (1 + W.late * position) * (d === lastDeep ? W.last : 1) });
      }
    }
    if (bins.length >= W.minBins) {
      const vs = bins.map((b) => b.v);
      const q1 = percentile(vs, 25)!;
      const q3 = percentile(vs, 75)!;
      const fence = W.fence * Math.max(1, q3 - q1);
      const kept = bins.filter((b) => b.v >= q1 - fence && b.v <= q3 + fence);
      const w = kept.reduce((a, b) => a + b.w, 0);
      if (w > 0) {
        const v = Math.round(kept.reduce((a, b) => a + b.v * b.w, 0) / w);
        return floor === null ? v : Math.min(v, floor + W.maxAboveFloor);
      }
    }
  }
  return floor;
}

/**
 * Nightly HRV as WHOOP describes it (WHOOP support, community thread "HRV extreme spikes"): RMSSD in
 * 5-min windows stepped every 30 s across the sleep, wake periods removed, then a weighted average
 * that favours slow-wave (deep) sleep and the later part of the night. WHOOP publishes the method,
 * not the weights: HRV_WEIGHTING is ours. A window needs 60 real successive pairs; windows outside
 * Tukey's fences (1.5 × IQR) of the night's windows are dropped first, so a few noisy ones (missed
 * beats, a movement) don't pull the average. The fences are taken on log RMSSD (HRV is log-normal)
 * with the spread counted as at least a factor 2: deep-sleep windows, often twice the light ones,
 * must never be fenced out of a night that is mostly light sleep.
 */
export const HRV_WEIGHTING = {
  windowS: 300,
  stepS: 30,
  minPairs: 60,
  /** A window all in deep sleep weighs 1 + deep (3×) a window without any. */
  deep: 2,
  /** The night's last window weighs 1 + late (2×) its first, linearly in between. */
  late: 1,
  fence: 1.5,
  /** Smallest interquartile spread of log RMSSD the fences use. */
  minLogIqr: Math.LN2,
} as const;

export function sessionHrv(rr: RRSample[], segs: StageSegment[]): number | null {
  if (!segs.length) return null;
  const spans: [number, number][] = [];
  for (const s of segs) {
    if (s.stage === 'wake') continue;
    const last = spans[spans.length - 1];
    if (last && s.start <= last[1]) last[1] = Math.max(last[1], s.end);
    else spans.push([s.start, s.end]);
  }
  const deep = segs.filter((s) => s.stage === 'deep');
  const first = segs[0].start;
  const night = Math.max(1, segs[segs.length - 1].end - first);
  const { windowS, stepS, minPairs } = HRV_WEIGHTING;
  const vals: { v: number; w: number }[] = [];
  for (const [from, to] of spans) {
    for (let t = from; t + windowS <= to; t += stepS) {
      const r = rmssdOf(cleanRR(window(rr, t, t + windowS)));
      if (r.pairs < minPairs) continue;
      let inDeep = 0;
      for (const d of deep) inDeep += Math.max(0, Math.min(d.end, t + windowS) - Math.max(d.start, t));
      const position = (t + windowS / 2 - first) / night;
      vals.push({
        v: r.value!,
        w: (1 + HRV_WEIGHTING.deep * (inDeep / windowS)) * (1 + HRV_WEIGHTING.late * position),
      });
    }
  }
  if (vals.length === 0) return null;
  // RMSSD under 1 ms (constant R-R) is floored so its log stays finite.
  const logs = vals.map((x) => Math.log(Math.max(1, x.v)));
  const q1 = percentile(logs, 25)!;
  const q3 = percentile(logs, 75)!;
  const fence = HRV_WEIGHTING.fence * Math.max(HRV_WEIGHTING.minLogIqr, q3 - q1);
  const kept = vals.filter((_, i) => logs[i] >= q1 - fence && logs[i] <= q3 + fence);
  const w = kept.reduce((a, x) => a + x.w, 0);
  if (!(w > 0)) return null;
  return Math.round(kept.reduce((a, x) => a + x.v * x.w, 0) / w);
}

/** A session over the epochs `sub` (non-empty) from the streams over its span. */
function summarize(sub: Epoch[], stages: Stage[], hr: HRSample[], rr: RRSample[], isNap: boolean): SleepSession {
  const start = sub[0].ts;
  const end = sub[sub.length - 1].ts + EPOCH;
  const segs = toSegments(sub, stages);
  const minsOf = (st: Stage) => (stages.filter((s) => s === st).length * EPOCH) / 60;
  const awake = minsOf('wake');
  const inBed = (end - start) / 60;
  const asleep = inBed - awake;
  const interior = segs.slice(1, -1);
  return {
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
    // Naps keep the lowest-bin RHR: little or no deep sleep, and nap plausibility compares it with the night's.
    restingHr: restingHrOf(window(hr, start, end), start, end, isNap ? undefined : segs),
    hrv: sessionHrv(window(rr, start, end), segs),
    stages: segs,
    isNap,
  };
}

/**
 * A sleep over bounds the user set (sleep-edits.ts): no detection, edge trimming or HR checks, the
 * user's bounds win. Stages, HRV and resting HR from the streams over [start, end); epochs without
 * any data count as light sleep (the user says they slept; the strap can't say how). `isNap` null:
 * by duration, as detection.
 */
export function sessionFromSpan(
  start: number,
  end: number,
  hr: HRSample[],
  rr: RRSample[],
  grav: GravitySample[],
  isNap: boolean | null = null,
): SleepSession | null {
  const sub = buildEpochs(start, end, window(hr, start, end), window(grav, start, end));
  if (sub.length === 0) return null;
  const stages = stageEpochs(sub).map((st, i) => (sub[i].hasData ? st : 'light'));
  return summarize(sub, stages, hr, rr, isNap ?? (sub.length * EPOCH) / 60 < MIN_NIGHT);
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

    sessions.push(summarize(sub, stageEpochs(sub), hr, rr, minutes < MIN_NIGHT));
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
 * Remove the awake stretch at either end of a run: awake but still, e.g. scrolling in bed. Its
 * 5-min blocks sit above the run's sleeping HR (median epoch HR), most of them clearly so. Measured
 * mornings: HR 74–85 for 40 min after waking at ~10:20 against 58–64 asleep; HR 67–81 for an hour
 * after a 09:00 alarm against 51–64 asleep (median 58). Under the former limit (120 %, +10 bpm:
 * 69.6) the 68–69 blocks of that hour passed for sleep, the night ended at 09:56, and each sync
 * moved its end, hiding it as "not over" again.
 *
 * The stretch is the longest edge run of blocks, starting on an awake block, of which at least
 * AWAKE_SHARE are awake: one calmer block in it does not end it, as it did when trimming stopped at
 * the first block under the limit.
 */
export function trimAwakeEdges(ep: Epoch[], run: Run): Run {
  const hrs = valid(ep.slice(run.a, run.b).map((e) => e.hr));
  if (hrs.length < 2 * EDGE_BLOCK) return run;
  const ref = median(hrs)!;
  const limit = Math.max(ref * AWAKE_HR, ref + AWAKE_BPM);
  const awake = (a: number) => blockHr(ep, a, a + EDGE_BLOCK) > limit;
  let { a, b } = run;
  // Tail: blocks [b − k·EDGE_BLOCK, b), walking inwards.
  let seen = 0;
  let up = 0;
  for (let s = b - EDGE_BLOCK; s - a >= 2 * EDGE_BLOCK; s -= EDGE_BLOCK) {
    seen++;
    if (!awake(s)) {
      if (seen === 1) break; // the edge itself sleeps: nothing to trim, whatever lies inside
      continue;
    }
    up++;
    if (up >= AWAKE_SHARE * seen) b = s;
  }
  // Head: blocks [a, a + k·EDGE_BLOCK), walking inwards, never past the trimmed tail.
  seen = 0;
  up = 0;
  let head = a;
  for (let s = a; b - (s + EDGE_BLOCK) >= 2 * EDGE_BLOCK; s += EDGE_BLOCK) {
    seen++;
    if (!awake(s)) {
      if (seen === 1) break;
      continue;
    }
    up++;
    if (up >= AWAKE_SHARE * seen) head = s + EDGE_BLOCK;
  }
  // Alcohol, a late meal or a warm room keep the HR up for hours after falling asleep, easing down
  // through the night (3 drinks: 88–94 bpm for the first three hours, still to the second, against
  // a night median of 72). Under the HR test alone the whole stretch passed for lying awake and the
  // night started at 04:45 instead of 01:25. Lying awake for over an hour is not that still: a
  // longer trimmed stretch made mostly of motionless blocks only loses its moving blocks at the edge.
  a = keepStillSleep(ep, a, head, 'head');
  b = keepStillSleep(ep, b, run.b, 'tail');
  return { a, b };
}

const motionless = (ep: Epoch[], s: number) => {
  const v = valid(ep.slice(s, s + EDGE_BLOCK).map((e) => e.still));
  return v.length > 0 && mean(v)! >= MOTIONLESS;
};

/**
 * Where the night starts (head) or ends (tail) once the trimmed stretch [lo, hi) is weighed: it stays
 * trimmed up to MAX_STILL_AWAKE blocks or when mostly moving; otherwise only its moving blocks at
 * the outer edge are, and the night resumes at the first motionless one.
 */
function keepStillSleep(ep: Epoch[], lo: number, hi: number, edge: 'head' | 'tail'): number {
  const trimmed = edge === 'head' ? hi : lo;
  const blocks = Math.floor((hi - lo) / EDGE_BLOCK);
  if (blocks <= MAX_STILL_AWAKE) return trimmed;
  // Block starts from the outer edge inwards.
  const starts = Array.from({ length: blocks }, (_, k) => (edge === 'head' ? lo + k * EDGE_BLOCK : hi - (k + 1) * EDGE_BLOCK));
  const still = starts.filter((s) => motionless(ep, s));
  if (still.length < STILL_SHARE * blocks) return trimmed;
  return edge === 'head' ? still[0] : still[0] + EDGE_BLOCK;
}
