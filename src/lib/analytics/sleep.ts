/**
 * Sleep detection + approximate 4-stage hypnogram from 1 Hz HR, R-R and gravity.
 *
 * 1. Wake/sleep spine: actigraphy. A sample is "still" when the gravity vector moves < 0.01 g.
 *    An epoch is sleep-like when ≥ 70 % of the surrounding 15 min is still.
 * 2. Sessions: sleep-like runs, bridging brief awakenings (≤ 15 min), broken by data gaps
 *    (> 20 min). HR-confirmed against the day's median. Lying still awake in bed (phone in hand,
 *    before sleep or after waking) is still for the accelerometer: 5-min blocks at the edges whose
 *    HR sits well above the session's sleeping HR are trimmed off. ≥ 3 h = night, else nap.
 * 3. Staging per 30 s epoch: a small hidden-Markov model over session-normalized HR, HR
 *    variability, wrist movement and night position, fitted on wrist data scored against
 *    polysomnography (see stageEpochs).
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
 * Stage model, fitted on the 31 nights of the PhysioNet "sleep-accel" dataset (Walch et al.,
 * Sleep 2019, ODC-By 1.0: wrist HR and accelerometer against polysomnography), with our own
 * features and code. Classes: wake, light (N1+N2), deep (N3), REM. Features per 30-s epoch:
 *   0. HR (±5 epochs mean), z-scored over the session
 *   1. HR variability: log(SD of HR over ±10 epochs + 0.3), z-scored over the session
 *   2. Wrist movement: log(mean per-second gravity change over ±2 epochs + 0.002)
 *   3. HR against its local baseline: (HR − median over ±60 epochs) / session HR SD
 * Diagonal Gaussian emissions per class, a prior per fifth of the night (deep early, REM late),
 * a hidden-Markov transition matrix decoded with Viterbi, and class offsets so the stage shares
 * match the dataset's. Leave-one-night-out on the dataset: 61 % epoch agreement, Cohen's κ 0.38;
 * deep recall 47 %, REM 55 % (the previous rule set: 52 %, κ 0.14, deep 3 %, REM 29 %). R-R is
 * not used: the dataset has none.
 */
const STAGES: Stage[] = ['wake', 'light', 'deep', 'rem'];
const MODEL = {
  /** Per-class log offset, tuned so the stage shares match the dataset's (wake, light, deep, REM). */
  bias: [0.592, -0.22, 0.063, 0.427],
  mu: [
    [0.362, 0.768, -4.228, 0.564],
    [-0.278, -0.107, -5.331, -0.081],
    [0.125, -0.773, -5.438, 0.056],
    [0.494, 0.474, -5.32, 0.341],
  ],
  va: [
    [2.005, 0.986, 1.686, 1.268],
    [0.767, 0.933, 0.559, 0.273],
    [0.768, 0.863, 0.325, 0.124],
    [0.864, 0.406, 0.55, 0.457],
  ],
  /** P(stage) per fifth of the session. */
  prior: [
    [0.17, 0.499, 0.298, 0.032],
    [0.046, 0.537, 0.23, 0.187],
    [0.049, 0.611, 0.096, 0.244],
    [0.059, 0.599, 0.061, 0.28],
    [0.079, 0.556, 0.024, 0.34],
  ],
  /** P(next epoch's stage | this epoch's stage). */
  trans: [
    [0.7634, 0.2185, 0.0005, 0.0176],
    [0.0241, 0.9488, 0.0122, 0.0148],
    [0.013, 0.0357, 0.951, 0.0003],
    [0.0129, 0.0295, 0.0002, 0.9574],
  ],
};

/** Statistic of the valid (non-NaN) values of xs in [i − half, i + half]. */
function rolling(xs: number[], half: number, f: (v: number[]) => number): number[] {
  return xs.map((_, i) => {
    const v: number[] = [];
    for (let j = Math.max(0, i - half); j <= Math.min(xs.length - 1, i + half); j++) if (!Number.isNaN(xs[j])) v.push(xs[j]);
    return v.length ? f(v) : NaN;
  });
}
const avg = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
const popSd = (v: number[]) => {
  const m = avg(v);
  return Math.sqrt(avg(v.map((x) => (x - m) ** 2)));
};

export function stageEpochs(ep: Epoch[]): Stage[] {
  const n = ep.length;
  if (n === 0) return [];
  const hr = ep.map((e) => e.hr);
  const hr5 = rolling(hr, 5, avg);
  const lsd = rolling(hr, 10, popSd).map((v) => Math.log(v + 0.3));
  const mv = rolling(
    ep.map((e) => e.move),
    2,
    avg,
  );
  const local = rolling(hr5, 60, (v) => v.slice().sort((a, b) => a - b)[v.length >> 1]);
  const ok = (xs: number[]) => xs.filter((v) => !Number.isNaN(v));
  const m1 = ok(hr5).length ? avg(ok(hr5)) : NaN;
  const s1 = ok(hr5).length ? popSd(ok(hr5)) || 1 : 1;
  const m2 = ok(lsd).length ? avg(ok(lsd)) : NaN;
  const s2 = ok(lsd).length ? popSd(ok(lsd)) || 1 : 1;

  const ll = ep.map((e, i) => {
    if (!e.hasData) return STAGES.map((st) => (st === 'wake' ? 0 : -Infinity));
    const f = [(hr5[i] - m1) / s1, (lsd[i] - m2) / s2, Math.log((Number.isNaN(mv[i]) ? 0 : mv[i]) + 0.002), (hr5[i] - local[i]) / s1];
    const bin = Math.min(4, Math.floor((i / Math.max(1, n - 1)) * 5));
    return STAGES.map((_, c) => {
      let sc = Math.log(MODEL.prior[bin][c]) + MODEL.bias[c];
      f.forEach((v, j) => {
        if (Number.isNaN(v)) return;
        const va = MODEL.va[c][j];
        sc += -0.5 * Math.log(va) - (v - MODEL.mu[c][j]) ** 2 / (2 * va);
      });
      return sc;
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
    restingHr: restingHrOf(window(hr, start, end), start, end),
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
