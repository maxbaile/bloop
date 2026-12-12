/**
 * Sleep Need, as WHOOP describes it: a baseline, plus a strain adjustment, plus sleep debt, minus
 * naps. WHOOP publishes the parts, not the numbers: every number here is our choice, kept in NEED.
 *
 *  - Baseline: the profile's value. After NEED.learnAfter nights of data, blended half and half
 *    with a learned baseline: the median time asleep of the user's unconstrained nights (ended
 *    without the strap's alarm), once there are NEED.minFree of them, clamped to NEED.learnedRange.
 *    An unconstrained night also repays debt, so the blend never trusts it alone.
 *  - Strain: the day before's strain above 10 adds 5 min per point, up to 45 min.
 *  - Sleep debt: 30 % of the need the night before left unslept (main sleep), up to 60 min.
 *  - Naps: a nap taken since the last main sleep reduces the coming night's need by its time asleep
 *    (WHOOP Locker), but not below half the baseline.
 */
import { median } from './stats';
import type { DayMetrics, NeedParts, Profile } from './types';

export const NEED = {
  learnAfter: 14,
  minFree: 4,
  learnWeight: 0.5,
  learnedRange: [360, 600],
  strainFrom: 10,
  strainPerPoint: 5,
  strainMax: 45,
  debtShare: 0.3,
  debtMax: 60,
  /** Nap credit at most this share of the baseline. */
  napMaxShare: 0.5,
} as const;

/** What the need reads from earlier days. */
export type NeedDay = Pick<DayMetrics, 'strain' | 'sleepNeed' | 'sleepMinutes' | 'mainSleep' | 'unconstrained'>;

/** Median time asleep of the unconstrained nights, once the history is long enough; else null. */
export function learnedBaseline(history: Pick<NeedDay, 'mainSleep' | 'unconstrained'>[]): number | null {
  const nights = history.filter((h) => h.mainSleep != null);
  if (nights.length < NEED.learnAfter) return null;
  const free = nights.filter((h) => h.unconstrained).map((h) => h.mainSleep!);
  if (free.length < NEED.minFree) return null;
  const [lo, hi] = NEED.learnedRange;
  return Math.min(hi, Math.max(lo, median(free)!));
}

/**
 * The night's sleep need by source. `prev`: the day before (its strain, need and sleep); `history`:
 * earlier days, oldest first (for the learned baseline); `naps`: minutes asleep in naps since the
 * last main sleep.
 */
export function sleepNeedParts(
  profile: Profile,
  prev: Partial<NeedDay> | undefined | null,
  history: Pick<NeedDay, 'mainSleep' | 'unconstrained'>[] = [],
  naps = 0,
): NeedParts {
  const own = profile.sleepNeedHours * 60;
  const learned = learnedBaseline(history);
  const base = learned === null ? own : (1 - NEED.learnWeight) * own + NEED.learnWeight * learned;
  const strain =
    prev?.strain != null && prev.strain > NEED.strainFrom
      ? Math.min(NEED.strainMax, (prev.strain - NEED.strainFrom) * NEED.strainPerPoint)
      : 0;
  // The main sleep alone: naps already lower the next need (older rows only have the total).
  const slept = prev?.mainSleep ?? prev?.sleepMinutes;
  const debt =
    prev?.sleepNeed != null && slept != null
      ? Math.min(NEED.debtMax, Math.max(0, NEED.debtShare * (prev.sleepNeed - slept)))
      : 0;
  return {
    base: Math.round(base),
    learned: learned !== null,
    strain: Math.round(strain),
    debt: Math.round(debt),
    naps: Math.round(Math.min(Math.max(0, naps), NEED.napMaxShare * base)),
  };
}

export const needTotal = (p: NeedParts) => p.base + p.strain + p.debt - p.naps;

export function sleepNeedMinutes(
  profile: Profile,
  prev: Partial<NeedDay> | undefined | null,
  history: Pick<NeedDay, 'mainSleep' | 'unconstrained'>[] = [],
  naps = 0,
): number {
  return needTotal(sleepNeedParts(profile, prev, history, naps));
}

/**
 * Tonight's need, planned from today's row (its strain, need and sleep: tomorrow's `prev`), with
 * today's base (learned or not) and the naps taken since this morning's sleep.
 */
export function nextNeedParts(
  profile: Profile,
  today: (Partial<NeedDay> & { needParts?: NeedParts | null }) | null | undefined,
  naps = 0,
): NeedParts {
  const p = sleepNeedParts(profile, today, [], naps);
  return today?.needParts ? { ...p, base: today.needParts.base, learned: today.needParts.learned } : p;
}
