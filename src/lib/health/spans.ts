/** Pure conversions from Bloop's data to Apple Health spans ([startSec, endSec, value]). */
import type { DayMetrics, HRSample, SleepSession, Stage, Workout } from '@/lib/analytics/types';
import type { Span } from '@modules/bloop-health';

/** One sample per minute (mean bpm), like most wearables write to Health. */
export function minuteHr(hr: HRSample[]): Span[] {
  const out: Span[] = [];
  let minute = -1;
  let sum = 0;
  let n = 0;
  const flush = () => {
    if (n) out.push([minute, minute + 60, Math.round(sum / n)]);
  };
  for (const s of hr) {
    if (s.bpm <= 0) continue;
    const m = Math.floor(s.ts / 60) * 60;
    if (m !== minute) {
      flush();
      minute = m;
      sum = 0;
      n = 0;
    }
    sum += s.bpm;
    n++;
  }
  flush();
  return out;
}

const STAGE_CODE: Record<Stage, number> = { wake: 1, light: 2, deep: 3, rem: 4 };

/** In-bed span for each session, plus its stage segments. */
export function sleepSpans(sleeps: SleepSession[]): Span[] {
  return sleeps.flatMap((s) => [
    [s.start, s.end, 0] as Span,
    ...s.stages.filter((g) => g.end > g.start).map((g) => [g.start, g.end, STAGE_CODE[g.stage]] as Span),
  ]);
}

export function workoutSpans(workouts: Workout[]): Span[] {
  return workouts.map((w) => [w.start, w.end, Math.round(w.calories)]);
}

export type NightVitals = { restingHeartRate: Span[]; hrv: Span[]; respiratoryRate: Span[] };

/** Night values stamped at the end of each day's main sleep (the longest non-nap session). */
export function nightVitals(days: DayMetrics[], sleeps: (SleepSession & { day: string })[]): NightVitals {
  const out: NightVitals = { restingHeartRate: [], hrv: [], respiratoryRate: [] };
  for (const d of days) {
    const main = sleeps
      .filter((s) => s.day === d.day && !s.isNap)
      .sort((a, b) => b.end - b.start - (a.end - a.start))[0];
    if (!main) continue;
    const at: [number, number] = [main.end, main.end];
    if (d.restingHr) out.restingHeartRate.push([...at, d.restingHr]);
    if (d.hrv) out.hrv.push([...at, d.hrv]);
    if (d.respRate) out.respiratoryRate.push([...at, d.respRate]);
  }
  return out;
}
