/**
 * Sleep detection + approximate 4-stage hypnogram from 1 Hz HR, R-R and gravity.
 *
 * 1. Wake/sleep spine: actigraphy. A sample is "still" when the gravity vector moves < 0.01 g.
 *    An epoch is sleep-like when ≥ 70 % of the surrounding 15 min is still.
 * 2. Sessions: sleep-like runs, bridging brief awakenings (≤ 15 min), broken by data gaps
 *    (> 20 min). HR-confirmed against the day's median. Lying still awake in bed (phone in hand,
 *    before sleep or after waking) is still for the accelerometer: 5-min blocks at the edges whose
 *    HR sits well above the session's sleeping HR are trimmed off. Two real sleeps less than 1 h apart
 *    are then one sleep with an awakening. ≥ 3 h = night, else nap.
 * 3. Staging per 30 s epoch: a small neural network + hidden-Markov model over drift-robust HR level,
 *    HR variability, wrist movement and night position, fitted on laboratory polysomnography
 *    (see stageEpochs). A movement with a rise in HR is then an awakening.
 *
 * EEG-free staging tops out around 65–73 % epoch agreement in the literature: treat stages,
 * especially deep minutes, as estimates.
 */
import { cleanRR, rmssdOf } from './hrv';
import { STAGE_MODEL } from './sleep-model';
import { clamp, mean, median, medianInt, percentile, window } from './stats';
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
/** HR samples (1 h at 1 Hz) needed outside the still spells to compare their HR with it. */
const MIN_ACTIVE_HR = 3600;
const EDGE_BLOCK = 10; // epochs (5 min) tested at the session edges
const AWAKE_HR = 1.12; // edge block HR above 112 % of the sleeping HR (and +7 bpm): awake in bed
const AWAKE_BPM = 7;
const AWAKE_SHARE = 0.75; // share of awake blocks in a trimmed edge stretch
const MAX_STILL_AWAKE = 12; // edge blocks (1 h): a longer, motionless "awake" stretch is sleep at a raised HR
const MOTIONLESS = 0.95; // block share of still seconds that rules out lying awake (phone, fidgeting)
const STILL_SHARE = 0.6; // share of motionless blocks that makes a long edge stretch sleep
const UP_STILL = 0.5; // block share of still seconds under which the wearer was up and about
const MIN_NAP = 20; // min
const JOLT_G = 0.05; // g in one second: a limb moved (breathing at the wrist stays under 0.03)
const WAKE_JOLTS = 12; // s of it in an epoch, with
const WAKE_HR_RISE = 3; // bpm over the minutes before: an awakening
const JOIN_GAP = 120; // epochs (1 h): two sleeps closer than this are one sleep with an awakening
const JOIN_ASLEEP = 60; // min asleep on each side to join them: a doze on the sofa is not the start of the night

export type Epoch = {
  ts: number;
  hasData: boolean;
  still: number; // fraction of gravity samples that were still, NaN without gravity
  move: number; // mean per-second gravity change (g), NaN with < 10 consecutive pairs
  hr: number; // mean HR in epoch, NaN if none
  jolts: number; // seconds with a gravity change over JOLT_G
};

export function buildEpochs(from: number, to: number, hr: HRSample[], grav: GravitySample[]): Epoch[] {
  const n = Math.max(0, Math.floor((to - from) / EPOCH));
  const stillCnt = new Float64Array(n);
  const gravCnt = new Float64Array(n);
  const hrSum = new Float64Array(n);
  const hrCnt = new Float64Array(n);
  const moveSum = new Float64Array(n);
  const moveCnt = new Float64Array(n);
  const jolts = new Float64Array(n);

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
      if (d > JOLT_G) jolts[e]++;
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
      jolts: jolts[e],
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

const asleepMinutes = (stages: Stage[]) => (stages.filter((s) => s !== 'wake').length * EPOCH) / 60;

/**
 * Joins trimmed runs that are one sleep with an awakening in between, so that it is staged as a whole: the
 * second half of a night, staged alone, reads as the start of another. A hand resting on the chest is enough to
 * break a run: breathing moves the wrist by 0.01–0.03 g for as long as it stays there. Both sides must be real
 * sleep, as staged alone: the still evening hour before bed is not part of the night.
 */
function joinBroken(ep: Epoch[], runs: Run[]): Run[] {
  const out: (Run & { asleep: number })[] = [];
  for (const run of runs) {
    const asleep = asleepMinutes(stageEpochs(ep.slice(run.a, run.b)));
    const last = out[out.length - 1];
    if (last && run.a - last.b <= JOIN_GAP && Math.min(last.asleep, asleep) >= JOIN_ASLEEP) {
      last.b = run.b;
      last.asleep += asleep;
    } else out.push({ a: run.a, b: run.b, asleep });
  }
  return out;
}

/**
 * Stage model: a small neural network (two nets of one hidden layer, their log-probabilities averaged)
 * over per-epoch features, smoothed by a hidden-Markov transition matrix (Viterbi). Classes: wake,
 * light (N1+N2), deep (N3), REM. The weights are in sleep-model.ts, written by tools/psg/train.py.
 *
 * Trained only on nights scored by a technician from laboratory polysomnography (PSG): "sleep-accel",
 * Walch et al., Sleep 2019, on PhysioNet under the ODC-By 1.0 license (attribution: cite the dataset).
 * Features (HR is the epoch mean of the 1 Hz stream; the dataset has no R-R, so HRV is not used):
 *   HR level, relative to a rolling baseline so a slow drift (alcohol, a late fever) doesn't read
 *   as a stage: HR (±5 epochs) − median over ±30 min / − median over ±1 h / − minimum over ±30 min,
 *   HR (±20 epochs) − median over ±30 min, percentile among ±1 h, and the 10- vs 30-min HR trend
 *   (all over the residual SD); HR variability: log SD of HR over ±3, ±10 and ±30 epochs and of HR
 *   around its 10-epoch trend (z-scored over the session); wrist movement: log mean gravity change
 *   over ±2 and ±10 epochs, share of moving epochs, stillness, log time since / until the last
 *   movement; night position: fraction and hours elapsed (and their squares), time since onset;
 *   context: the HR and movement features again, 10 and 30 min before and after the epoch.
 * Naps are not in the dataset: short sleeps cut out of the nights stand in for them.
 * Stage shares are calibrated to the PSG shares, nights and short sleeps apart. Scores and limits: docs/SLEEP-MODEL.md.
 */
const STAGES: Stage[] = ['wake', 'light', 'deep', 'rem'];
/** Minutes in bed up to which a sleep is calibrated as a nap, and from which as a night. */
const NAP_SHARES = 45;
const NIGHT_SHARES = 240;
/** Standardized features are clipped to ±4 SD: the model must not extrapolate past its data. */
const CLIP = 4;
/** The first features of an epoch (HR and movement, not night position) are repeated at these offsets, in epochs. */
const CONTEXT = [-20, 20, -60, 60];
const CONTEXT_FEATURES = 16;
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
  const own = ep.map((_, i) => {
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
      Math.exp(-i / 20),
      Math.exp(-i / 60),
      Math.max(0, 1 - i / 90),
    ];
  });
  // Past the ends of the session, the context is its first or last epoch.
  return own.map((f, i) => [...f, ...CONTEXT.flatMap((d) => own[Math.max(0, Math.min(n - 1, i + d))].slice(0, CONTEXT_FEATURES))]);
}

/** Emission score per class for one epoch's features: scaled, share-calibrated mean log-probability of the nets. */
function emission(features: number[], offset: number[]): number[] {
  const { mean, sd, nets, scale } = STAGE_MODEL;
  const z = features.map((v, j) => (Number.isNaN(v) ? 0 : Math.max(-CLIP, Math.min(CLIP, (v - mean[j]) / sd[j]))));
  const sum = [0, 0, 0, 0];
  for (const net of nets) {
    // One row per unit: its weights, then its bias.
    const layer = (rows: number[][], x: number[]) =>
      rows.map((w) => {
        let a = w[x.length];
        for (let j = 0; j < x.length; j++) a += w[j] * x[j];
        return a;
      });
    const logit = layer(net.out, layer(net.hidden, z).map(Math.tanh));
    const top = Math.max(...logit);
    const norm = top + Math.log(logit.reduce((a, v) => a + Math.exp(v - top), 0));
    logit.forEach((v, c) => (sum[c] += v - norm));
  }
  return sum.map((v, c) => scale * (v / nets.length + offset[c]));
}

/**
 * Share calibration for a sleep of `minutes` in bed. A nap holds other stages than a night: each has its own,
 * blended in between, so that a minute more in bed never switches from one to the other.
 */
export function shareOffset(minutes: number): number[] {
  const night = clamp((minutes - NAP_SHARES) / (NIGHT_SHARES - NAP_SHARES), 0, 1);
  return STAGE_MODEL.offset.map((v, c) => night * v + (1 - night) * STAGE_MODEL.shortOffset[c]);
}

/**
 * A short awakening: the wrist moves for several seconds while the HR rises over its level of 1.5 to 5 min before.
 * The transitions of the model smooth these away. On the laboratory nights, with models that never saw the person,
 * the awakenings found go from 20 % to 36 %, and as large a share of the time called awake is right as before.
 * Movement alone is not enough: sleepers turn over.
 */
function awakens(ep: Epoch[], i: number): boolean {
  if (ep[i].jolts < WAKE_JOLTS) return false;
  const before = median(valid(ep.slice(Math.max(0, i - 10), Math.max(0, i - 2)).map((e) => e.hr)));
  const now = valid(ep.slice(i, i + 2).map((e) => e.hr));
  return before !== null && now.length > 0 && Math.max(...now) - before >= WAKE_HR_RISE;
}

export function stageEpochs(ep: Epoch[]): Stage[] {
  const n = ep.length;
  if (n === 0) return [];
  const feats = stageFeatures(ep);
  const offset = shareOffset((n * EPOCH) / 60);
  const ll = ep.map((e, i) => (e.hasData ? emission(feats[i], offset) : STAGES.map((st) => (st === 'wake' ? 0 : -Infinity))));

  // Viterbi.
  const lt = STAGE_MODEL.trans.map((row) => row.map(Math.log));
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
  return path.map((c, i) => (awakens(ep, i) ? 'wake' : STAGES[c]));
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

/** Mean HR of each whole bin of `binS` seconds over [from, to), bins under 60 % covered left out. */
function hrBins(hr: HRSample[], from: number, to: number, binS: number): number[] {
  const out: number[] = [];
  for (let t = from; t + binS <= to; t += binS) {
    const bin = window(hr, t, t + binS);
    if (bin.length >= 0.6 * binS) out.push(mean(bin.map((x) => x.bpm))!);
  }
  return out;
}

/**
 * Resting HR of a night over [from, to): the median of its 1-min HR. WHOOP describes an average over deep
 * sleep, but a wrist sensor finds deep sleep too loosely to lean on it. On the laboratory nights this median
 * lands 1.7 bpm from the HR of the sleep scored deep; the former average over the model's own deep sleep
 * landed 1.9 bpm away, and jumped several bpm when the model found little of it.
 */
export function restingHrOf(hr: HRSample[], from: number, to: number): number | null {
  const m = median(hrBins(hr, from, to, 60));
  return m === null ? null : Math.round(m);
}

/** Lowest sustained HR over [from, to): the minimum of its 5-min means. For naps: too short for a median to settle. */
export function lowestHrOf(hr: HRSample[], from: number, to: number): number | null {
  const bins = hrBins(hr, from, to, 300);
  return bins.length ? Math.round(Math.min(...bins)) : null;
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
    restingHr: (isNap ? lowestHrOf : restingHrOf)(window(hr, start, end), start, end),
    hrv: sessionHrv(window(rr, start, end), segs),
    stages: segs,
    isNap,
  };
}

/**
 * A sleep over bounds the user set (sleep-edits.ts): the user's bounds win, with no minimum length or
 * HR check. Inside them, the still stretches are staged as detection stages them and the rest is awake:
 * stage features are relative to the sleep, so the active minutes around a loosely bounded nap would
 * otherwise make it read as awake. Epochs without any data count as light sleep (the user says they
 * slept; the strap can't say how). `isNap` null: by duration, as detection.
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
  const runs = joinBroken(sub, findRuns(sub, sleepLike(sub)).map((run) => trimAwakeEdges(sub, run)));
  const stages: Stage[] = runs.length ? sub.map(() => 'wake') : stageEpochs(sub);
  for (const { a, b } of runs) stageEpochs(sub.slice(a, b)).forEach((st, i) => (stages[a + i] = st));
  sub.forEach((e, i) => {
    if (!e.hasData) stages[i] = 'light';
  });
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
  const runs = findRuns(ep, sleepLike(ep));
  // Sleeping HR is not above the HR of the active hours. Only theirs, and only with enough of it: compared with
  // its own HR, or with the other half of a broken night, a restless night worn alone was dropped.
  const active = hr.filter((s) => !runs.some((r) => s.ts >= ep[r.a].ts && s.ts < ep[r.b - 1].ts + EPOCH));
  const awakeHr = active.length >= MIN_ACTIVE_HR ? medianInt(active.map((s) => s.bpm)) : null;

  const sleeps = runs.map((raw) => trimAwakeEdges(ep, raw)).filter((run) => {
    if (((run.b - run.a) * EPOCH) / 60 < MIN_NAP) return false;
    const sub = ep.slice(run.a, run.b);
    const runHr = valid(sub.map((e) => e.hr));
    // Worn evidence: a strap left on a table is perfectly still but records no HR (hr = 0 is
    // dropped at decode). Without HR on most of the run it is not sleep.
    if (runHr.length < MIN_HR_COVERAGE * sub.length) return false;
    return awakeHr === null || runHr.length < 10 || mean(runHr)! <= 1.05 * awakeHr;
  });
  return joinBroken(ep, sleeps).map(({ a, b }) => {
    const sub = ep.slice(a, b);
    return summarize(sub, stageEpochs(sub), hr, rr, (sub.length * EPOCH) / 60 < MIN_NIGHT);
  });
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

/** Start of the last block of [lo, hi) spent up and about, walking back from `hi`; null without one. */
function lastUpBlock(ep: Epoch[], lo: number, hi: number): number | null {
  for (let s = hi - EDGE_BLOCK; s >= lo; s -= EDGE_BLOCK) {
    const v = valid(ep.slice(s, s + EDGE_BLOCK).map((e) => e.still));
    if (v.length && mean(v)! < UP_STILL) return s;
  }
  return null;
}

/**
 * Where the night starts (head) or ends (tail) once the trimmed stretch [lo, hi) is weighed: it stays
 * trimmed up to MAX_STILL_AWAKE blocks or when mostly moving; otherwise only its moving blocks at
 * the outer edge are, and the night resumes at the first motionless one. A head stretch that fails that
 * test may start with a long evening on the sofa: it is weighed again from the last block up and about.
 */
function keepStillSleep(ep: Epoch[], lo: number, hi: number, edge: 'head' | 'tail'): number {
  const trimmed = edge === 'head' ? hi : lo;
  const blocks = Math.floor((hi - lo) / EDGE_BLOCK);
  if (blocks <= MAX_STILL_AWAKE) return trimmed;
  // Block starts from the outer edge inwards.
  const starts = Array.from({ length: blocks }, (_, k) => (edge === 'head' ? lo + k * EDGE_BLOCK : hi - (k + 1) * EDGE_BLOCK));
  const still = starts.filter((s) => motionless(ep, s));
  if (still.length < STILL_SHARE * blocks) {
    const up = edge === 'head' ? lastUpBlock(ep, lo, hi) : null;
    return up === null ? trimmed : keepStillSleep(ep, up + EDGE_BLOCK, hi, edge);
  }
  return edge === 'head' ? still[0] : still[0] + EDGE_BLOCK;
}
