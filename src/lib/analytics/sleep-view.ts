/** What the sleep screen says about a night (WHOOP's insufficient / sufficient / optimal). */
import { STRESS_BUCKET_S } from '@/lib/analytics/stress';
import { CONSISTENCY, PERFORMANCE_BANDS } from '@/lib/analytics/sleep-score';
import { percentile } from '@/lib/analytics/stats';
import type { StageSegment } from '@/lib/analytics/types';

export type SleepLevel = 'low' | 'ok' | 'optimal';
export const SLEEP_LEVELS: SleepLevel[] = ['low', 'ok', 'optimal'];
export const SLEEP_LEVEL_LABEL: Record<SleepLevel, string> = { low: 'Insuffisant', ok: 'Suffisant', optimal: 'Optimal' };

/** `[ok, optimal]` thresholds; `lowerIsBetter` flips the comparison. */
export const levelOf = (v: number, [ok, optimal]: readonly [number, number], lowerIsBetter = false): SleepLevel =>
  lowerIsBetter ? (v <= optimal ? 'optimal' : v <= ok ? 'ok' : 'low') : v >= optimal ? 'optimal' : v >= ok ? 'ok' : 'low';

/**
 * `[ok, optimal]` per value. Performance and hours: Sleep Performance's bands (sleep-score.ts,
 * PERFORMANCE_BANDS); consistency: WHOOP's 90 %+ optimal, ok from 70 % (ours); efficiency and high
 * stress: ours.
 */
export const THRESHOLDS = {
  performance: [PERFORMANCE_BANDS.sufficient, PERFORMANCE_BANDS.optimal],
  hours: [PERFORMANCE_BANDS.sufficient, PERFORMANCE_BANDS.optimal],
  consistency: [70, CONSISTENCY.optimal],
  efficiency: [80, 90],
  highStress: [15, 5],
} as const satisfies Record<string, readonly [number, number]>;

const minuteOfDay = (ts: number) => {
  const d = new Date(ts * 1000);
  return d.getHours() * 60 + d.getMinutes();
};

/** % of the measured stress buckets inside the sleep that were high (≥ 2); null if none measured. */
export function highStressShare(
  days: { start: number; series: number[] }[],
  sleep: { start: number; end: number },
): number | null {
  let measured = 0;
  let high = 0;
  for (const d of days) {
    d.series.forEach((v, i) => {
      const mid = d.start + (i + 0.5) * STRESS_BUCKET_S;
      if (v < 0 || mid < sleep.start || mid >= sleep.end) return;
      measured++;
      if (v >= 2) high++;
    });
  }
  return measured ? Math.round((high / measured) * 100) : null;
}

export type SleepFactor = { level: SleepLevel | null; better: string };

/** "Ta performance de sommeil est suffisante, mais peut encore s'améliorer : …" */
export function sleepInsight(level: SleepLevel, factors: SleepFactor[]): string {
  const rank = { low: 0, ok: 1, optimal: 2 } as const;
  const weakest = factors
    .filter((f): f is { level: SleepLevel; better: string } => f.level !== null && f.level !== 'optimal')
    .sort((a, b) => rank[a.level] - rank[b.level])[0];
  if (level === 'optimal')
    return weakest
      ? `Ta performance de sommeil est optimale. Pour la garder, vise ${weakest.better}.`
      : 'Ta performance de sommeil est optimale : tu as dormi ce dont ton corps avait besoin.';
  const start =
    level === 'ok'
      ? "Ta performance de sommeil est suffisante, mais peut encore s'améliorer"
      : 'Ta performance de sommeil est insuffisante';
  return weakest
    ? `${start} : ${weakest.better} pourrait t'aider à atteindre un sommeil optimal.`
    : `${start} : dors plus longtemps pour couvrir ton besoin de sommeil.`;
}

/** The usual band of a value: 25th–75th percentile, null with fewer than 3 values. */
export function typicalRange(xs: number[]): [number, number] | null {
  if (xs.length < 3) return null;
  return [percentile(xs, 25)!, percentile(xs, 75)!];
}

/** The night cut into alternating asleep / awake spans (merged stages), in order. */
export function wakeSpans(stages: StageSegment[]): { awake: boolean; start: number; end: number }[] {
  const out: { awake: boolean; start: number; end: number }[] = [];
  for (const st of stages) {
    const awake = st.stage === 'wake';
    const last = out[out.length - 1];
    if (last && last.awake === awake && last.end >= st.start - 1) last.end = st.end;
    else out.push({ awake, start: st.start, end: st.end });
  }
  return out;
}

/** s shown either side of the night on its stress chart. */
const NIGHT_MARGIN_S = 1800;

/** The night's stress chart window: 30 min either side, never past `now` (just out of bed). */
export const nightWindow = (night: { start: number; end: number }, now: number) => ({
  from: night.start - NIGHT_MARGIN_S,
  to: Math.max(night.end, Math.min(night.end + NIGHT_MARGIN_S, now)),
});

/** Bed / wake time as minutes after 18:00 (so a night reads top to bottom on one axis). */
export const eveningMinutes = (ts: number) => (minuteOfDay(ts) - 18 * 60 + 1440) % 1440;
