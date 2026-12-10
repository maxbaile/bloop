/**
 * What the stress monitor screen shows, from the stored 5-min stress series: the rolling 24-h
 * curve, the day's time per level (whole day, outside sleep and activities, during sleep), the
 * "typical" same weekday to compare with, and the one-line summary.
 */
import { ACTIVITY, STRESS_BUCKET_S, stressLevel, type StressDay, type StressLevel } from './stress';

export type LevelMinutes = Record<StressLevel, number>;
export type Breakdown = { total: LevelMinutes; nonActivity: LevelMinutes; sleep: LevelMinutes };
export type Span = { start: number; end: number };
/**
 * One 5-min bucket of the curve; `v` null = no value (not worn, not synced, or activity).
 * `moving`: the bucket has no value because the wearer was moving, not because data is missing.
 */
export type CurvePoint = { ts: number; v: number | null; moving?: boolean };

const BUCKET_MIN = STRESS_BUCKET_S / 60;
const zero = (): LevelMinutes => ({ low: 0, medium: 0, high: 0 });
const inAny = (ts: number, spans: Span[]) => spans.some((s) => ts >= s.start && ts < s.end);

/**
 * Minutes per level over the day's measured buckets, split by sleep (activities have no value).
 * `until`: seconds after midnight to stop at, so a typical day compares with today so far.
 */
export function breakdown(stress: StressDay, dayStart: number, sleeps: Span[], until = Infinity): Breakdown {
  const b: Breakdown = { total: zero(), nonActivity: zero(), sleep: zero() };
  stress.series.forEach((v, i) => {
    if (v < 0 || i * STRESS_BUCKET_S >= until) return;
    const level = stressLevel(v);
    const mid = dayStart + i * STRESS_BUCKET_S + STRESS_BUCKET_S / 2;
    b.total[level] += BUCKET_MIN;
    b[inAny(mid, sleeps) ? 'sleep' : 'nonActivity'][level] += BUCKET_MIN;
  });
  return b;
}

/** Mean of several days' breakdowns, or null without any. */
export function typical(days: Breakdown[]): Breakdown | null {
  if (days.length === 0) return null;
  const mean = (k: keyof Breakdown): LevelMinutes => {
    const m = zero();
    for (const d of days) for (const l of ['low', 'medium', 'high'] as const) m[l] += d[k][l] / days.length;
    return m;
  };
  return { total: mean('total'), nonActivity: mean('nonActivity'), sleep: mean('sleep') };
}

/** Relative change vs. typical in %, or null when there is nothing typical to compare with. */
export function change(now: number, usual: number): number | null {
  if (usual < BUCKET_MIN) return null;
  return Math.round(((now - usual) / usual) * 100);
}

/** 5-min points from consecutive days' series covering [from, to). */
export function curve(days: { start: number; stress: StressDay | null | undefined }[], from: number, to: number): CurvePoint[] {
  const pts: CurvePoint[] = [];
  for (let ts = Math.floor(from / STRESS_BUCKET_S) * STRESS_BUCKET_S; ts < to; ts += STRESS_BUCKET_S) {
    let v: number | null = null;
    let moving = false;
    for (const d of days) {
      const i = Math.floor((ts - d.start) / STRESS_BUCKET_S);
      const s = d.stress?.series;
      if (s && i >= 0 && i < s.length) {
        v = s[i] >= 0 ? s[i] : null;
        if (s[i] === ACTIVITY) moving = true;
        break;
      }
    }
    pts.push(moving ? { ts, v, moving } : { ts, v });
  }
  return pts;
}

/** Extra time to load before a chart's window, so the line can cross movement at its left edge. */
export const CURVE_MARGIN_S = 3600;

/** Movement up to this long between two scored buckets is drawn across, as if measured. */
export const BRIDGE_S = 15 * 60;

/**
 * A piece of the drawn line. `measured`: scored buckets, with short movement interpolated in (a
 * single point is a lone bucket between gaps, drawn as a dot). `moving`: a link across longer
 * movement that is not a detected workout, from the last scored bucket to the next one.
 */
export type CurveRun = { kind: 'measured' | 'moving'; points: { ts: number; v: number }[] };

/**
 * How to draw the curve so that holes mean something. Stress is not scored while the wrist moves
 * (the heart beats faster for a reason that is not stress), and the engine leaves those buckets
 * empty. Inside a detected workout the chart shows a band, so the line stops there. Outside one,
 * the movement is fidgeting, a few steps or getting up: a hole would read as missing data. The
 * line crosses it, straight when short (5-min resolution, within noise), as a `moving` link when
 * longer. Missing data (strap off, not synced) always breaks the line.
 */
export function curveRuns(points: CurvePoint[], workouts: Span[]): CurveRun[] {
  const runs: CurveRun[] = [];
  let cur: { ts: number; v: number }[] = [];
  const close = () => {
    if (cur.length) runs.push({ kind: 'measured', points: cur });
    cur = [];
  };
  const inWorkout = (ts: number) => workouts.some((w) => ts < w.end && ts + STRESS_BUCKET_S > w.start);
  let i = 0;
  while (i < points.length) {
    // A workout is a band whatever its buckets hold: the engine scores by HR and motion, not by
    // workout times, so a light stretch of a workout can carry values.
    if (inWorkout(points[i].ts)) {
      close();
      i++;
      continue;
    }
    const v = points[i].v;
    if (v !== null) {
      cur.push({ ts: points[i].ts, v });
      i++;
      continue;
    }
    let j = i;
    while (j < points.length && points[j].v === null && !inWorkout(points[j].ts)) j++;
    const prev = cur.at(-1);
    const next = points[j];
    const crossable =
      prev && next?.v != null && !inWorkout(next.ts) && points.slice(i, j).every((p) => p.moving);
    if (!crossable) close();
    else if ((j - i) * STRESS_BUCKET_S <= BRIDGE_S) {
      const n = j - i + 1;
      for (let k = i; k < j; k++) cur.push({ ts: points[k].ts, v: prev.v + ((next.v! - prev.v) * (k - i + 1)) / n });
    } else {
      close();
      runs.push({ kind: 'moving', points: [prev, { ts: next.ts, v: next.v! }] });
    }
    i = j;
  }
  close();
  return runs;
}

export type Summary = {
  /** Level where most of the measured time went, and its share (%). */
  level: StressLevel;
  pct: number;
  /** Longest uninterrupted high-stress period. */
  longestHigh: { start: number; minutes: number } | null;
};

export function summary(stress: StressDay, dayStart: number): Summary | null {
  const t = zero();
  let measured = 0;
  let best: Summary['longestHigh'] = null;
  let run: { start: number; n: number } | null = null;
  stress.series.forEach((v, i) => {
    const high = v >= 2;
    if (high) run = run ?? { start: dayStart + i * STRESS_BUCKET_S, n: 0 };
    if (run && high) run.n++;
    if (run && (!high || i === stress.series.length - 1)) {
      if (!best || run.n * BUCKET_MIN > best.minutes) best = { start: run.start, minutes: run.n * BUCKET_MIN };
      run = null;
    }
    if (v < 0 || v === ACTIVITY) return;
    t[stressLevel(v)] += BUCKET_MIN;
    measured += BUCKET_MIN;
  });
  if (measured === 0) return null;
  const level = (['low', 'medium', 'high'] as const).reduce((a, b) => (t[b] > t[a] ? b : a));
  return { level, pct: Math.round((t[level] / measured) * 100), longestHigh: best };
}
