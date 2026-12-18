/**
 * Pure, DB-free daily analysis. Given a local day and the raw streams around it, produce the
 * day's metrics, its sleep sessions and detected workouts.
 *
 * Day model (simple and predictable):
 *  - Sleep & recovery of day D come from the main sleep that ENDS on D, after the user's sleep edits
 *    (sleep-edits.ts): an edited sleep's bounds win over detection.
 *  - Strain, calories and zones of day D cover local midnight → midnight (or now).
 *  - Workouts of day D: the sessions timed by hand in Live that START on D, plus the detected ones
 *    that overlap no timed session, labelled with the user's answers (activity-learn.ts). Bouts
 *    answered "not an activity" are returned apart (`dismissed`); a drive's HR is a sensor artifact
 *    (a still, steering wrist inflates the optical HR) and is left out of the day's load.
 */
import { boutFeatures, labelWorkouts } from './activity-learn';
import { baselineStatus, recoveryScore, rollingBaseline } from './recovery';
import { anchorRR } from './hrv';
import { detectSleep, sessionFromSpan } from './sleep';
import { applySleepEdits } from './sleep-edits';
import { needTotal, sleepNeedParts } from './sleep-need';
import { hoursVsNeeded, previousDayStarts, restorativeOf, CONSISTENCY, sleepConsistency, sleepPerformanceOf, sleepStressShare } from './sleep-score';
import { calories, strain, zoneSeconds } from './strain';
import { mean, peakHr, percentile, window } from './stats';
import { awakeRestingHr, stressDay } from './stress';
import { detectWorkouts, inPauses, manualWorkout, walkingByMinute, withManual } from './workouts';
import type {
  DayMetrics,
  GravitySample,
  HRSample,
  ManualSpan,
  Profile,
  RRSample,
  SkinSample,
  SleepComponents,
  SleepEdit,
  SleepSession,
  Workout,
  WorkoutLabel,
} from './types';
import { nightRespRate, nightSkinRaw } from './vitals';

export type DayHistory = Pick<DayMetrics, 'day' | 'hrv' | 'restingHr' | 'strain' | 'sleepNeed' | 'sleepMinutes' | 'awakeRestHr'> &
  Partial<Pick<DayMetrics, 'mainSleep' | 'unconstrained'>>;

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
  /** This day's sleeps from the previous analysis (as saved): a night already shown stays shown. */
  previous?: SleepSession[];
  /** When the strap's alarm rang (unix s). */
  alarms?: number[];
  /** Last moment the user was seen awake, using the app (unix s). */
  seenAwakeAt?: number | null;
  /**
   * Sessions timed by hand in Live that overlap the day (also one that started the day before).
   * Scored from `hr`: one running past the loaded streams (an hour after midnight) is cut there.
   */
  manual?: ManualSpan[];
  /**
   * The user's answers to "C'était quoi ?", all of them: those overlapping this day's bouts apply
   * to them, every one with features trains the k-NN that classifies the unanswered ones.
   */
  labels?: WorkoutLabel[];
  /**
   * The user's sleep edits, all those near the day (also one made on a sleep another day owns: its
   * detected sleep must go here too). `hr`/`rr`/`gravity` must cover the edited spans ending today.
   */
  sleepEdits?: SleepEdit[];
  /**
   * Sleeps (nights and naps) of the 4 days before, as saved: Sleep Consistency compares the last 4
   * days, and naps since the last night lower tonight's need.
   */
  recentSleeps?: Pick<SleepSession, 'start' | 'end' | 'isNap' | 'asleep'>[];
};

export type DayResult = {
  metrics: DayMetrics;
  sleeps: SleepSession[];
  workouts: Workout[];
  /** Detected bouts answered (or classified) "not an activity": stored apart, never listed. */
  dismissed: Workout[];
};

/** Spans of `hr` removed (half-open [start, end)). */
function without(hr: HRSample[], spans: [number, number][]): HRSample[] {
  return spans.length ? hr.filter((s) => !spans.some(([a, b]) => s.ts >= a && s.ts < b)) : hr;
}

const LOOKBACK = 12 * 3600;
/** Data after midnight read to confirm a sleep that ends late in the evening is over. */
export const SLEEP_CONFIRM = 3600;

export { sleepNeedMinutes, sleepNeedParts } from './sleep-need';

/** s of data after a sleep's end before it is over: a shorter wake is bridged into the sleep. */
const OVER_AFTER = 900;

/**
 * Whether a sleep is over, so its owner can't still be in it. Either 15 min of data follow its end
 * (a shorter wake would be bridged back into it), or the strap's alarm rang during it and its owner
 * has opened the app since it ended: up for the day, not a wake in the night. The alarm is required:
 * checking the time at 3 am must not close the night (and send the morning summary).
 */
export function sleepIsOver(
  s: Pick<SleepSession, 'start' | 'end'>,
  lastData: number,
  alarms: number[] = [],
  seenAwakeAt: number | null = null,
): boolean {
  if (s.end <= lastData - OVER_AFTER) return true;
  return seenAwakeAt !== null && seenAwakeAt >= s.end && alarms.some((a) => a > s.start && a <= seenAwakeAt);
}

const overlaps = (a: Pick<SleepSession, 'start' | 'end'>, b: Pick<SleepSession, 'start' | 'end'>) =>
  a.start < b.end && b.start < a.end;

/**
 * The sleeps a day owns: those that end inside it and are over. A sleep that is not over yet but
 * that grows one already shown (the owner dozed off again, or lay still in bed long enough to be
 * bridged in) keeps the version shown until the longer one is over: a night never disappears
 * because more data came in.
 */
export function ownedSleeps(
  detected: SleepSession[],
  from: number,
  until: number,
  isOver: (s: SleepSession) => boolean,
  previous: SleepSession[] = [],
): SleepSession[] {
  const inDay = detected.filter((s) => s.end >= from && s.end <= until);
  const over = inDay.filter(isOver);
  const running = inDay.filter((s) => !over.includes(s));
  const kept = previous.filter((p) => running.some((r) => overlaps(p, r)) && !over.some((o) => overlaps(p, o)));
  return [...over, ...kept].sort((a, b) => a.start - b.start);
}

/** bpm a nap's sleeping HR may sit above the resting reference. */
const NAP_HR_MARGIN = 12;
/**
 * Share of a nap's span the stager must score asleep. Sitting still in front of a film is still for
 * the accelerometer, and the HR margin let it through: 21:58–23:15 at 70–85 bpm became a "nap" with
 * 4.5 min asleep in 76.5 (6 %), and 23:59–00:42 another with 2 in 43, before the night at 01:43.
 */
const NAP_MIN_EFFICIENCY = 0.5;

/**
 * Drops naps that are not sleep (not the user's own): sleeping HR too far above the resting
 * reference, or mostly scored awake.
 */
export function plausibleSleeps(sessions: SleepSession[], restRef: number | null): SleepSession[] {
  const hrOk = (s: SleepSession) => restRef == null || s.restingHr == null || s.restingHr <= restRef + NAP_HR_MARGIN;
  return sessions.filter((s) => s.edited || !s.isNap || (s.efficiency >= NAP_MIN_EFFICIENCY && hrOk(s)));
}

/** s after a sleep's end the strap's alarm may ring and still be what ended it. */
const ALARM_AFTER = 900;

export function analyzeDay(input: DayInput): DayResult {
  const { day, dayStart, dayEnd, now, profile, maxHr, history } = input;
  const until = Math.min(dayEnd, now);
  const winFrom = dayStart - LOOKBACK;
  // Every R-R consumer (sleep HRV, stress, respiration) gets HR-anchored intervals only.
  const rr = anchorRR(input.rr, input.hr);

  // Sleep: sessions that end inside this day and are over (sleepIsOver), so a night is never
  // "analysed" while its owner may still be asleep.
  // Detection reads up to an hour past midnight, so a session ending at 23:50 can be confirmed and
  // one running across midnight is seen whole (and left to the next day, which owns its end).
  const detectTo = Math.min(dayEnd + SLEEP_CONFIRM, now);
  const lastData = input.hr.length ? Math.min(detectTo, input.hr[input.hr.length - 1].ts) : until;
  const detected = detectSleep(
    winFrom,
    detectTo,
    window(input.hr, winFrom, detectTo),
    window(rr, winFrom, detectTo),
    window(input.gravity, winFrom, detectTo),
  );
  const edits = input.sleepEdits ?? [];
  const sessions = applySleepEdits(
    ownedSleeps(
      detected,
      dayStart,
      until,
      (s) => sleepIsOver(s, lastData, input.alarms, input.seenAwakeAt ?? null),
      // A sleep shown with the user's bounds is not detection's to keep.
      input.previous?.filter((s) => !s.edited),
    ),
    edits,
    dayStart,
    until,
    (start, end, nap) => sessionFromSpan(start, end, input.hr, rr, input.gravity, nap),
  );

  // A nap must look like sleep: its sleeping HR close to the person's resting HR. Lying on the
  // sofa or sitting still in the evening was taken for a nap (22 min at 90 bpm vs. 53 at night).
  const restRef =
    sessions.filter((s) => !s.isNap && s.restingHr != null).map((s) => s.restingHr!)[0] ??
    rollingBaseline(history.map((h) => h.restingHr), 'rhr')?.mean ??
    percentile(window(input.hr, dayStart, until).map((s) => s.bpm), 5);
  const plausible = plausibleSleeps(sessions, restRef);
  const nights = plausible.filter((s) => !s.isNap);
  const main = nights.reduce<SleepSession | null>((b, s) => (!b || s.asleep > b.asleep ? s : b), null);
  const sleeps = plausible.map((s) => (s === main ? s : { ...s, isNap: true }));
  const napMinutes = sleeps.filter((s) => s.isNap).reduce((m, s) => m + s.asleep, 0);

  // Need: naps since the last night (the day before's afternoon, or a doze before this one) lower it.
  const prev = history[history.length - 1];
  const recent = input.recentSleeps ?? [];
  const lastNightEnd = main
    ? Math.max(main.start - 86400, ...recent.filter((s) => !s.isNap && s.end <= main.start).map((s) => s.end))
    : 0;
  const napsBefore = main
    ? [...recent, ...sleeps]
        .filter((s) => s.isNap && s.end > lastNightEnd && s.end <= main.start)
        .reduce((m, s) => m + s.asleep, 0)
    : 0;
  const needParts = main ? sleepNeedParts(profile, prev, history, napsBefore) : null;
  const sleepNeed = needParts ? needTotal(needParts) : null;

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

  const dayHr = window(input.hr, dayStart, until);
  // Effort is measured against the usual resting HR (the baseline of past nights), not last night's:
  // a bad night (alcohol, illness) raises that one value and would shrink every Strain of the day.
  const rhrForLoad =
    (rhrBaseline ? Math.round(rhrBaseline.mean) : null) ??
    restingHr ??
    Math.round(percentile(dayHr.map((s) => s.bpm), 5) ?? 60);
  const dayGravity = window(input.gravity, dayStart, until);
  const manual = (input.manual ?? []).filter((m) => m.start < until && m.end > dayStart);
  const classified = labelWorkouts(
    withManual(
      manual
        .filter((m) => m.start >= dayStart && m.start < dayEnd)
        .map((m) => manualWorkout(input.hr, m, rhrForLoad, maxHr, profile))
        .filter((w): w is Workout => w !== null),
      detectWorkouts(dayHr, rhrForLoad, maxHr, profile, dayGravity).map((w) => {
        const features = boutFeatures(dayHr, dayGravity, w.start, w.end, rhrForLoad, maxHr, dayStart);
        return features ? { ...w, features } : w;
      }),
      manual,
    ),
    input.labels ?? [],
  );
  const workouts = classified.filter((w) => !w.dismissed);
  const dismissed = classified.filter((w) => w.dismissed);
  // Also a timed session the day doesn't own (started the evening before, ran past midnight), and
  // the dismissed bouts: their HR was raised for a reason that is not stress (as before the answer).
  const workoutSpans = [...classified, ...manual].map((w): [number, number] => [w.start, w.end]);

  // Strain & energy over the calendar day, without the HR of drives: an artifact, not load.
  const artifacts = dismissed.filter((w) => w.dismissed === 'drive').map((w): [number, number] => [w.start, w.end]);
  const loadHr = without(dayHr, artifacts);
  const bpm = loadHr.map((s) => s.bpm);
  const dayStrain = loadHr.length > 0 ? Math.round(strain(loadHr, rhrForLoad, maxHr) * 10) / 10 : null;
  // Calories bill effort in walking minutes only: a drive or fidgeting at a high HR is not exercise.
  // A session timed by hand counts whole: the user said they were exercising (weights barely walk).
  // A drive's seconds, without HR here, are billed at BMR.
  const isWalking = walkingByMinute(dayGravity, dayStart, until);
  const effort = (ts: number) =>
    isWalking(ts) || manual.some((m) => ts >= m.start && ts < m.end && !inPauses(m.pauses ?? [], ts));

  // Stress reference: the awake resting HR, averaged over recent days once there are three.
  const awakeRestHr = awakeRestingHr(
    dayHr,
    dayGravity,
    dayStart,
    until,
    // Every sleep is excluded, also one this day doesn't own (running across midnight, still going),
    // and every workout: a weights session can be still at a raised HR.
    [...plausible, ...detected.filter((s) => !sessions.includes(s))]
      .map((s): [number, number] => [s.start, s.end])
      .concat(workoutSpans),
    rhrForLoad + 0.5 * (maxHr - rhrForLoad),
  );
  const pastAwake = history.map((h) => h.awakeRestHr).filter((v): v is number => v != null).slice(-14);
  const stressRef =
    pastAwake.length >= 3
      ? Math.round(mean(pastAwake)!)
      : (awakeRestHr ?? (restingHr ?? rhrBaseline?.mean ?? rhrForLoad) + 10);

  // Sleep Performance (sleep-score.ts): hours vs. needed, consistency over the last 4 days (naps
  // included), efficiency, and the share of the sleep in high stress, measured over its own span.
  const stressBase = rhrBaseline?.mean ?? restingHr;
  const nightStress =
    main && stressBase !== null
      ? stressDay({
          from: main.start,
          to: main.end,
          hr: window(input.hr, main.start, main.end),
          rr: window(rr, main.start, main.end),
          gravity: window(input.gravity, main.start, main.end),
          restingHr: stressBase,
          stressRef,
          baselineHrv: hrvBaseline?.mean ?? hrv,
          maxHr,
        })
      : null;
  const sleepScore: SleepComponents | null =
    main && sleepNeed
      ? {
          hours: hoursVsNeeded(main.asleep, sleepNeed),
          consistency: sleepConsistency(
            [...recent, ...sleeps],
            previousDayStarts(dayStart, CONSISTENCY.days),
            Math.min(now, until),
          ),
          efficiency: Math.round(main.efficiency * 100),
          stress: nightStress ? sleepStressShare(nightStress) : null,
        }
      : null;
  const sleepPerformance = sleepScore ? sleepPerformanceOf(sleepScore) : null;
  const recovery = recoveryScore({
    hrv,
    restingHr,
    sleepPerformance: sleepPerformance === null ? null : sleepPerformance / 100,
    hrvBaseline,
    rhrBaseline,
  });
  const restorative = main ? restorativeOf(main) : null;

  const metrics: DayMetrics = {
    day,
    recovery,
    strain: dayStrain,
    sleepPerformance,
    sleepScore,
    sleepNeed,
    needParts,
    sleepMinutes: main ? Math.round(main.asleep + napMinutes) : null,
    mainSleep: main ? Math.round(main.asleep) : null,
    napMinutes: Math.round(napMinutes),
    // No alarm record (demo, tests): unconstrained.
    unconstrained: main ? !(input.alarms ?? []).some((a) => a >= main.start && a <= main.end + ALARM_AFTER) : null,
    restorative: restorative ? Math.round(restorative.minutes) : null,
    restorativePct: restorative?.pct ?? null,
    hrv,
    restingHr,
    calories: Math.round(calories(loadHr, profile, rhrForLoad, maxHr, until - dayStart, effort)),
    avgHr: bpm.length ? Math.round(mean(bpm)!) : null,
    maxHr: peakHr(loadHr),
    zones: zoneSeconds(loadHr, maxHr),
    baselineStatus: baselineStatus((hrvBaseline?.n ?? 0) + (hrvBaseline && main?.hrv != null ? 1 : 0)),
    nightsOfData,
    awakeRestHr,
    stressRef,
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
            stressRef,
            baselineHrv: hrvBaseline?.mean ?? hrv,
            maxHr,
            workouts: workoutSpans,
          })
        : null,
  };

  return { metrics, sleeps, workouts, dismissed };
}
