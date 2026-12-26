/** What tonight's sleep is planned from (home, sleep planner, bedtime notification). */
import { usualWake } from '@/lib/analytics/home-view';
import { mean } from '@/lib/analytics/stats';
import type { DayMetrics } from '@/lib/analytics/types';
import { addDays, dayKey } from '@/lib/dates';
import { loadDays, loadSleeps, type DB } from '@/lib/db/database';

export type PlanDay = {
  day: string;
  metrics: DayMetrics | null;
  /** Minutes asleep in naps since that day's main sleep: they lower tonight's need. */
  naps: number;
};

/**
 * Today, except when still up past midnight: until noon, or until a night ends today, the night to
 * come still follows yesterday. Today's row is only minutes old then, without yesterday's strain,
 * debt, learned base or naps.
 */
export async function loadPlanDay(db: DB, now = new Date()): Promise<PlanDay> {
  const today = dayKey(now);
  const yesterday = addDays(today, -1);
  const [days, sleeps] = await Promise.all([loadDays(db, yesterday, today), loadSleeps(db, yesterday, today)]);
  const slept = sleeps.some((s) => s.day === today && !s.isNap);
  const day = slept || now.getHours() >= 12 ? today : yesterday;
  const main = sleeps.find((s) => s.day === day && !s.isNap);
  const naps = sleeps
    .filter((s) => s.isNap && s.day >= day && (!main || s.end > main.end))
    .reduce((t, s) => t + s.asleep, 0);
  return { day, metrics: days.find((d) => d.day === day) ?? null, naps };
}

/** Usual wake time (minutes after midnight) and sleep efficiency (0–1). */
export type SleepHabits = { wake: number | null; efficiency: number | null };

/** Habits over the main nights of the 10 days up to `day`. */
export async function loadSleepHabits(db: DB, day: string): Promise<SleepHabits> {
  const nights = (await loadSleeps(db, addDays(day, -10), day)).filter((s) => !s.isNap);
  return { wake: usualWake(nights.map((n) => n.end)), efficiency: mean(nights.map((n) => n.efficiency)) };
}
