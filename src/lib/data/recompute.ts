/**
 * Turn stored raw streams into daily results. Days are processed oldest → newest so each day's
 * baselines include every earlier day.
 */
import { analyzeDay, SLEEP_CONFIRM, type DayHistory } from '@/lib/analytics/engine';
import { effectiveMaxHr } from '@/lib/analytics/strain';
import type { DayMetrics, Profile, SleepSession } from '@/lib/analytics/types';
import { addDays, dayBounds, daysBetween } from '@/lib/dates';
import {
  eventTimes,
  loadDays,
  loadLabels,
  loadManualWorkouts,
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
});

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
  const labels = await loadLabels(db);
  for (let i = 0; i < keys.length; i++) {
    const day = keys[i];
    const [dayStart, dayEnd] = dayBounds(day);
    const prior = await loadDays(db, addDays(day, -HISTORY_DAYS), addDays(day, -1));
    const manual = await loadManualWorkouts(db, dayStart, dayEnd);
    // A timed session that runs past the night's hour of confirmation is scored to its end.
    const to = Math.min(Math.max(dayEnd + SLEEP_CONFIRM, ...manual.map((m) => m.end)), now);
    const [streams, saved, alarms] = await Promise.all([
      loadStreams(db, dayStart - LOOKBACK, to),
      loadSleeps(db, day, day),
      eventTimes(db, EventNum.ALARM_FIRED, dayStart - LOOKBACK, to),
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
    });
    // Yield between days so the UI thread stays responsive during long recomputes.
    await new Promise((r) => setTimeout(r, 0));
    await saveDay(db, result.metrics, result.sleeps, result.workouts, result.dismissed);
  }
  onProgress?.(keys.length, keys.length);
}
