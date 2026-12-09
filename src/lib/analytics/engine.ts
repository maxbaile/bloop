/**
 * Pure, DB-free daily analysis. Given a local day and the raw streams around it, produce the
 * day's metrics, its sleep sessions and detected workouts.
 *
 * Day model (simple and predictable):
 *  - Sleep & recovery of day D come from the main sleep that ENDS on D.
 *  - Strain, calories and zones of day D cover local midnight → midnight (or now).
 */
import { baselineStatus, recoveryScore, rollingBaseline } from './recovery';
import { anchorRR } from './hrv';
import { detectSleep } from './sleep';
import { calories, strain, zoneSeconds } from './strain';
import { max, mean, percentile, window } from './stats';
import { stressDay } from './stress';
import { detectWorkouts } from './workouts';
import type { DayMetrics, GravitySample, HRSample, Profile, RRSample, SkinSample, SleepSession, Workout } from './types';
import { nightRespRate, nightSkinRaw } from './vitals';

export type DayHistory = Pick<DayMetrics, 'day' | 'hrv' | 'restingHr' | 'strain' | 'sleepNeed' | 'sleepMinutes'>;

export type DayInput = {
  day: string;
  dayStart: number;
  dayEnd: number;
  now: number;
  hr: HRSample[];
  rr: RRSample[];
  gravity: GravitySample[];
  /** Raw skin temperature (optional: older data and some layouts have none). */
  skin?: SkinSample[];
  profile: Profile;
  maxHr: number;
  /** Previous days, oldest first, NOT including `day`. */
  history: DayHistory[];
};

export type DayResult = {
  metrics: DayMetrics;
  sleeps: SleepSession[];
  workouts: Workout[];
};

const LOOKBACK = 12 * 3600;
/** Data after midnight read to confirm a sleep that ends late in the evening is over. */
export const SLEEP_CONFIRM = 3600;

export function sleepNeedMinutes(profile: Profile, prev: DayHistory | undefined): number {
  let need = profile.sleepNeedHours * 60;
  if (prev?.strain != null && prev.strain > 10) need += Math.min(45, (prev.strain - 10) * 5);
  if (prev?.sleepNeed != null && prev.sleepMinutes != null) {
    need += Math.min(60, Math.max(0, 0.3 * (prev.sleepNeed - prev.sleepMinutes)));
  }
  return Math.round(need);
}

export function analyzeDay(input: DayInput): DayResult {
  const { day, dayStart, dayEnd, now, profile, maxHr, history } = input;
  const until = Math.min(dayEnd, now);
  const winFrom = dayStart - LOOKBACK;
  // Every R-R consumer (sleep HRV, stress, respiration) gets HR-anchored intervals only.
  const rr = anchorRR(input.rr, input.hr);

  // Sleep: sessions that end inside this day and are over: 15 min of data after their end, so a
  // night is never "analysed" while its owner may still be asleep.
  // Detection reads up to an hour past midnight, so a session ending at 23:50 can be confirmed and
  // one running across midnight is seen whole (and left to the next day, which owns its end).
  const detectTo = Math.min(dayEnd + SLEEP_CONFIRM, now);
  const lastData = input.hr.length ? Math.min(detectTo, input.hr[input.hr.length - 1].ts) : until;
  const sessions = detectSleep(
    winFrom,
    detectTo,
    window(input.hr, winFrom, detectTo),
    window(rr, winFrom, detectTo),
    window(input.gravity, winFrom, detectTo),
  ).filter((s) => s.end >= dayStart && s.end <= until && s.end <= lastData - 900);

  const nights = sessions.filter((s) => !s.isNap);
  const main = nights.reduce<SleepSession | null>((b, s) => (!b || s.asleep > b.asleep ? s : b), null);
  const sleeps = sessions.map((s) => (s === main ? s : { ...s, isNap: true }));
  const napMinutes = sleeps.filter((s) => s.isNap).reduce((m, s) => m + s.asleep, 0);

  const prev = history[history.length - 1];
  const sleepNeed = main ? sleepNeedMinutes(profile, prev) : null;
  const sleepPerformance = main && sleepNeed ? Math.min(1, (main.asleep + napMinutes) / sleepNeed) : null;

  const hrvBaseline = rollingBaseline(
    history.map((h) => h.hrv),
    'hrv',
  );
  const rhrBaseline = rollingBaseline(
    history.map((h) => h.restingHr),
    'rhr',
  );
  const nightsOfData = history.filter((h) => h.hrv !== null).length + (main?.hrv != null ? 1 : 0);

  const hrv = main?.hrv ?? null;
  const restingHr = main?.restingHr ?? null;
  const recovery = recoveryScore({
    hrv,
    restingHr,
    sleepPerformance,
    hrvBaseline,
    rhrBaseline,
  });

  // Strain & energy over the calendar day.
  const dayHr = window(input.hr, dayStart, until);
  const bpm = dayHr.map((s) => s.bpm);
  const rhrForLoad =
    restingHr ?? (rhrBaseline ? Math.round(rhrBaseline.mean) : null) ?? Math.round(percentile(bpm, 5) ?? 60);
  const dayStrain = dayHr.length > 0 ? Math.round(strain(dayHr, rhrForLoad, maxHr) * 10) / 10 : null;

  const metrics: DayMetrics = {
    day,
    recovery,
    strain: dayStrain,
    sleepPerformance: sleepPerformance === null ? null : Math.round(sleepPerformance * 100),
    sleepNeed,
    sleepMinutes: main ? Math.round(main.asleep + napMinutes) : null,
    hrv,
    restingHr,
    calories: Math.round(calories(dayHr, profile, rhrForLoad, maxHr, until - dayStart)),
    avgHr: bpm.length ? Math.round(mean(bpm)!) : null,
    maxHr: max(bpm),
    zones: zoneSeconds(dayHr, maxHr),
    baselineStatus: baselineStatus(hrvBaseline?.n ?? 0),
    nightsOfData,
    respRate: main ? nightRespRate(window(rr, main.start, main.end), main.start, main.end) : null,
    skinRaw: main && input.skin ? nightSkinRaw(input.skin, main.start, main.end) : null,
    // Stress needs a resting reference from at least one night; without one it would be noise.
    stress:
      dayHr.length && (rhrBaseline || restingHr !== null)
        ? stressDay({
            from: dayStart,
            to: until,
            hr: dayHr,
            rr: window(rr, dayStart, until),
            gravity: window(input.gravity, dayStart, until),
            restingHr: rhrBaseline?.mean ?? restingHr ?? rhrForLoad,
            baselineHrv: hrvBaseline?.mean ?? hrv,
            maxHr,
          })
        : null,
  };

  return {
    metrics,
    sleeps,
    workouts: detectWorkouts(dayHr, rhrForLoad, maxHr, profile),
  };
}
