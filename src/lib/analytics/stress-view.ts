/**
 * What the stress monitor screen shows, from the stored 5-min stress series: the rolling 24-h
 * curve, the day's time per level (whole day, outside sleep and activities, during sleep), the
 * "typical" same weekday to compare with, and the one-line summary.
 */
import { ACTIVITY, STRESS_BUCKET_S, stressLevel, type StressDay, type StressLevel } from './stress';

export type LevelMinutes = Record<StressLevel, number>;
export type Breakdown = { total: LevelMinutes; nonActivity: LevelMinutes; sleep: LevelMinutes };
export type Span = { start: number; end: number };
/** One 5-min bucket of the curve; `v` null = no value (not worn, not synced, or activity). */
export type CurvePoint = { ts: number; v: number | null };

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
    for (const d of days) {
      const i = Math.floor((ts - d.start) / STRESS_BUCKET_S);
      const s = d.stress?.series;
      if (s && i >= 0 && i < s.length) {
        v = s[i] >= 0 ? s[i] : null;
        break;
      }
    }
    pts.push({ ts, v });
  }
  return pts;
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
