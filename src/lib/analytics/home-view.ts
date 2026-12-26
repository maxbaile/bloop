/** What the home screen derives: tonight's bedtime, the day's outlook, the last stress reading. */
import { needTotal, nextNeedParts } from '@/lib/analytics/sleep-need';
import { goalMinutes, type SleepGoal } from '@/lib/analytics/sleep-score';
import { recoveryBand, strainTarget } from '@/lib/analytics/recovery';
import { median } from '@/lib/analytics/stats';
import { STRESS_BUCKET_S, type StressDay } from '@/lib/analytics/stress';
import type { DayMetrics, Profile } from '@/lib/analytics/types';
import { hhmm } from '@/lib/dates';

const DAY_MIN = 1440;

/** Minutes after local midnight of a unix time. */
export const clockMinutes = (ts: number) => {
  const d = new Date(ts * 1000);
  return d.getHours() * 60 + d.getMinutes();
};

/** "06:20" from minutes after midnight (wrapped into the day). */
export const clockOf = (min: number) => {
  const m = ((Math.round(min) % DAY_MIN) + DAY_MIN) % DAY_MIN;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

/** Usual wake time: median of the recent nights' ends, past midnight (null under 3 nights). */
export function usualWake(ends: number[]): number | null {
  if (ends.length < 3) return null;
  return median(ends.map(clockMinutes));
}

/** Time to spend in bed to sleep `sleep` minutes, at the usual efficiency (0–1): time awake in bed does not count. */
export const inBedMinutes = (sleep: number, efficiency: number | null) =>
  sleep / Math.min(0.98, Math.max(0.75, efficiency ?? 0.9));

export type Tonight = {
  /** Sleep to get tonight to cover the need of tomorrow, minutes. */
  need: number;
  /** The share of it the chosen goal asks for (Sleep Coach), minutes. */
  sleep: number;
  goal: SleepGoal;
  /** In bed by, minutes after midnight (may be after midnight: < wake). */
  bedtime: number;
  wake: number;
  /** True when bedtime has come: WHOOP's "Now". */
  now: boolean;
};

/**
 * Tonight's plan, as WHOOP's Sleep Planner: tomorrow's need (base + today's strain + the debt left
 * by last night − today's naps), the share of it the goal asks for (Peak 100 %, Perform 85 %, Get By
 * 75 %), stretched by the usual efficiency since time awake in bed does not count, counted back from
 * the wake time. `naps`: minutes asleep in naps since this morning's sleep.
 */
export function tonight(
  profile: Profile,
  today: (Pick<DayMetrics, 'strain' | 'sleepNeed' | 'sleepMinutes'> & Partial<Pick<DayMetrics, 'mainSleep' | 'needParts'>>) | null,
  wake: number,
  efficiency: number | null,
  nowMin: number,
  goal: SleepGoal = 'peak',
  naps = 0,
): Tonight {
  const need = needTotal(nextNeedParts(profile, today, naps));
  const sleep = goalMinutes(need, goal);
  const inBed = inBedMinutes(sleep, efficiency);
  const bedtime = (((wake - inBed) % DAY_MIN) + DAY_MIN) % DAY_MIN;
  // "Now" from bedtime to the wake time, across midnight.
  const since = (((nowMin - bedtime) % DAY_MIN) + DAY_MIN) % DAY_MIN;
  return { need, sleep, goal, bedtime, wake, now: since < inBed };
}

/** The last measured stress of a day and when (unix s), for "1,6 · MOYEN · 13:40". */
export function lastStress(stress: StressDay | null | undefined, dayStart: number): { value: number; ts: number } | null {
  if (!stress) return null;
  for (let i = stress.series.length - 1; i >= 0; i--) {
    if (stress.series[i] >= 0) return { value: stress.series[i], ts: dayStart + i * STRESS_BUCKET_S };
  }
  return null;
}

const fr1 = (v: number) => v.toFixed(1).replace('.', ',');

/**
 * The short text behind "Ton aperçu du jour" (morning) or "Ton bilan de la journée" (evening, or a
 * past day): what the recovery allows, where the strain stands, when to go to bed.
 */
export function outlook(p: {
  recovery: number | null;
  strain: number | null;
  evening: boolean;
  tonight: Tonight | null;
}): string {
  const target = strainTarget(p.recovery);
  const parts: string[] = [];
  if (p.recovery === null) {
    parts.push("Pas encore de Recovery aujourd'hui : elle est calculée au réveil, après une nuit avec le bracelet.");
  } else {
    const band = recoveryBand(p.recovery);
    parts.push(
      band === 'green'
        ? `Recovery de ${p.recovery} % : ton corps est prêt à encaisser de l'effort.`
        : band === 'yellow'
          ? `Recovery de ${p.recovery} % : tu peux t'entraîner, en restant à l'écoute.`
          : `Recovery de ${p.recovery} % : ton corps a besoin de récupérer, privilégie le calme.`,
    );
  }
  if (target) {
    const range = `${fr1(target[0])} à ${fr1(target[1])}`;
    if (!p.evening || p.strain === null) parts.push(`Objectif de Strain du jour : ${range}.`);
    else if (p.strain < target[0]) parts.push(`Strain de ${fr1(p.strain)}, sous ton objectif (${range}) : une journée légère.`);
    else if (p.strain > target[1]) parts.push(`Strain de ${fr1(p.strain)}, au-dessus de ton objectif (${range}) : soigne ta nuit.`);
    else parts.push(`Strain de ${fr1(p.strain)}, dans ton objectif (${range}).`);
  }
  if (p.tonight) {
    parts.push(
      p.tonight.now
        ? `C'est l'heure d'aller te coucher pour dormir ${hhmm(p.tonight.sleep)} avant ${clockOf(p.tonight.wake)}.`
        : `Ce soir, au lit vers ${clockOf(p.tonight.bedtime)} pour dormir ${hhmm(p.tonight.sleep)} avant ${clockOf(p.tonight.wake)}.`,
    );
  }
  return parts.join(' ');
}
