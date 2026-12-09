/** What the sleep screen says about a night (WHOOP's insufficient / sufficient / optimal). */
import { STRESS_BUCKET_S } from '@/lib/analytics/stress';
import { percentile, sd } from '@/lib/analytics/stats';
import type { StageSegment } from '@/lib/analytics/types';

export type SleepLevel = 'low' | 'ok' | 'optimal';
export const SLEEP_LEVELS: SleepLevel[] = ['low', 'ok', 'optimal'];
export const SLEEP_LEVEL_LABEL: Record<SleepLevel, string> = { low: 'Insuffisant', ok: 'Suffisant', optimal: 'Optimal' };

/** `[ok, optimal]` thresholds; `lowerIsBetter` flips the comparison. */
export const levelOf = (v: number, [ok, optimal]: [number, number], lowerIsBetter = false): SleepLevel =>
  lowerIsBetter ? (v <= optimal ? 'optimal' : v <= ok ? 'ok' : 'low') : v >= optimal ? 'optimal' : v >= ok ? 'ok' : 'low';

export const THRESHOLDS = {
  performance: [70, 85],
  hours: [70, 85],
  consistency: [65, 80],
  efficiency: [80, 90],
  highStress: [15, 5],
} as const satisfies Record<string, [number, number]>;

const minuteOfDay = (ts: number) => {
  const d = new Date(ts * 1000);
  return d.getHours() * 60 + d.getMinutes();
};

/**
 * 0–100 regularity of bed and wake times over the given nights (WHOOP looks at the last 4): 100
 * minus 0.9 × the mean of the two standard deviations in minutes. Null with fewer than 2 nights.
 */
export function consistency(nights: { start: number; end: number }[]): number | null {
  if (nights.length < 2) return null;
  // Bedtimes after midnight continue the evening (00:30 → 24:30) so they sit next to 23:30.
  const bed = nights.map((n) => {
    const m = minuteOfDay(n.start);
    return m < 12 * 60 ? m + 1440 : m;
  });
  const wake = nights.map((n) => minuteOfDay(n.end));
  const spread = ((sd(bed) ?? 0) + (sd(wake) ?? 0)) / 2;
  return Math.round(Math.max(0, Math.min(100, 100 - 0.9 * spread)));
}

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

/** "Ta performance sommeil est suffisante, mais peut encore s'améliorer : …" */
export function sleepInsight(level: SleepLevel, factors: SleepFactor[]): string {
  const rank = { low: 0, ok: 1, optimal: 2 } as const;
  const weakest = factors
    .filter((f): f is { level: SleepLevel; better: string } => f.level !== null && f.level !== 'optimal')
    .sort((a, b) => rank[a.level] - rank[b.level])[0];
  if (level === 'optimal')
    return weakest
      ? `Ta performance sommeil est optimale. Pour la garder, vise ${weakest.better}.`
      : 'Ta performance sommeil est optimale : tu as dormi ce dont ton corps avait besoin.';
  const start =
    level === 'ok'
      ? "Ta performance sommeil est suffisante, mais peut encore s'améliorer"
      : 'Ta performance sommeil est insuffisante';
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

/** Bed / wake time as minutes after 18:00 (so a night reads top to bottom on one axis). */
export const eveningMinutes = (ts: number) => (minuteOfDay(ts) - 18 * 60 + 1440) % 1440;
