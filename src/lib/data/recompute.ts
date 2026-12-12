/**
 * Turn stored raw streams into daily results. Days are processed oldest → newest so each day's
 * baselines include every earlier day.
 */
import { analyzeDay, SLEEP_CONFIRM, type DayHistory } from '@/lib/analytics/engine';
import { spanOf } from '@/lib/analytics/sleep-edits';
import { effectiveMaxHr } from '@/lib/analytics/strain';
import type { DayMetrics, Profile, SleepSession } from '@/lib/analytics/types';
import { addDays, dayBounds, daysBetween } from '@/lib/dates';
import {
  eventTimes,
  loadDays,
  loadLabels,
  loadManualWorkouts,
  loadSleepEdits,
  loadSleeps,
  loadStreams,
  saveDay,
  type DB,
} from '@/lib/db/database';
import { EventNum } from '@/lib/protocol/parse';

const HISTORY_DAYS = 30;
const LOOKBACK = 12 * 3600;

/** Robust observed peak: the 2nd-highest daily max over the history (one artifact can't win). */
export function observedPeak(days: DayMetrics[]): number | null {
  const maxes = days.map((d) => d.maxHr).filter((v): v is number => v !== null).sort((a, b) => b - a);
  return maxes.length >= 2 ? maxes[1] : null;
}

const toHistory = (d: DayMetrics): DayHistory => ({
  day: d.day,
  hrv: d.hrv,
  restingHr: d.restingHr,
  strain: d.strain,
  sleepNeed: d.sleepNeed,
  sleepMinutes: d.sleepMinutes,
  awakeRestHr: d.awakeRestHr ?? null,
  mainSleep: d.mainSleep ?? null,
  unconstrained: d.unconstrained ?? null,
});

/** Days before a day whose sleeps it reads: Sleep Consistency compares 4 days, read noon to noon. */
const RECENT_SLEEP_DAYS = 4;

export async function recomputeDays(
  db: DB,
  fromDay: string,
  toDay: string,
  profile: Profile,
  now = Math.floor(Date.now() / 1000),
  onProgress?: (done: number, total: number) => void,
  /** Last moment the user was seen using the app (unix s): with the alarm, it closes the night. */
  seenAwakeAt: number | null = null,
): Promise<void> {
  const keys = daysBetween(fromDay, toDay);
  const [labels, edits] = await Promise.all([loadLabels(db), loadSleepEdits(db)]);
  for (let i = 0; i < keys.length; i++) {
    const day = keys[i];
    const [dayStart, dayEnd] = dayBounds(day);
    const prior = await loadDays(db, addDays(day, -HISTORY_DAYS), addDays(day, -1));
    const manual = await loadManualWorkouts(db, dayStart, dayEnd);
    // A timed session that runs past the night's hour of confirmation is scored to its end.
    const to = Math.min(Math.max(dayEnd + SLEEP_CONFIRM, ...manual.map((m) => m.end)), now);
    // A sleep the user set that ends today is rebuilt from its own start, however early.
    const from = Math.min(
      dayStart - LOOKBACK,
      ...edits.map(spanOf).flatMap((sp) => (sp && sp.end >= dayStart && sp.end < dayEnd ? [sp.start] : [])),
    );
    const [streams, saved, alarms, recent] = await Promise.all([
      loadStreams(db, from, to),
      loadSleeps(db, day, day),
      eventTimes(db, EventNum.ALARM_FIRED, dayStart - LOOKBACK, to),
      loadSleeps(db, addDays(day, -RECENT_SLEEP_DAYS), addDays(day, -1)),
    ]);
    onProgress?.(i, keys.length);
    if (streams.hr.length === 0) continue;

    const result = analyzeDay({
      day,
      dayStart,
      dayEnd,
      now,
      ...streams,
      profile,
      maxHr: effectiveMaxHr(profile, observedPeak(prior)),
      history: prior.map(toHistory),
      previous: saved.map(({ day: _, ...s }): SleepSession => s),
      alarms,
      seenAwakeAt,
      manual,
      labels,
      sleepEdits: edits,
      recentSleeps: recent,
    });
    // Yield between days so the UI thread stays responsive during long recomputes.
    await new Promise((r) => setTimeout(r, 0));
    await saveDay(db, result.metrics, result.sleeps, result.workouts, result.dismissed);
  }
  onProgress?.(keys.length, keys.length);
}
