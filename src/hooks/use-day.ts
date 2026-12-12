import { useEffect, useState } from 'react';

import { completion } from '@/lib/analytics/journal';
import { mean } from '@/lib/analytics/stats';
import type { DayMetrics, HRSample, SleepSession, Workout } from '@/lib/analytics/types';
import { addDays, dayBounds } from '@/lib/dates';
import { currentDb } from '@/lib/data/repo';
import { hrRange, journalFor, loadDays, loadDismissed, loadSleeps, loadTracked, loadWorkouts } from '@/lib/db/database';
import { useApp } from '@/lib/store';

export type DayData = {
  day: string;
  metrics: DayMetrics | null;
  sleep: SleepSession | null;
  naps: SleepSession[];
  workouts: (Workout & { day: string })[];
  /** Bouts answered (or classified) "not an activity". */
  dismissed: (Workout & { day: string })[];
  /** 7 days ending at `day` (oldest first); null entries for days without data. */
  week: (DayMetrics | null)[];
  weekKeys: string[];
  /** 30-day averages before `day`, for "vs. usual" comparisons. */
  avg30: Partial<Record<'hrv' | 'restingHr' | 'calories' | 'sleepMinutes' | 'strain' | 'recovery', number>>;
  hr: HRSample[];
  /** Tracked journal behaviours answered for this day, out of `journalTotal`. */
  journal: number;
  journalTotal: number;
};

const AVG_KEYS = ['hrv', 'restingHr', 'calories', 'sleepMinutes', 'strain', 'recovery'] as const;

export function useDay(day: string, withHr = false): { data: DayData | null; loading: boolean } {
  const version = useApp((s) => s.dataVersion);
  const mode = useApp((s) => s.mode);
  const [data, setData] = useState<DayData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true);
      const db = await currentDb();
      const weekKeys = Array.from({ length: 7 }, (_, i) => addDays(day, i - 6));
      const [days, sleeps, workouts, dismissed, history, journal, tracked] = await Promise.all([
        loadDays(db, weekKeys[0], day),
        loadSleeps(db, day, day),
        loadWorkouts(db, day, day),
        loadDismissed(db, day, day),
        loadDays(db, addDays(day, -30), addDays(day, -1)),
        journalFor(db, day),
        loadTracked(db),
      ]);
      const [from, to] = dayBounds(day);
      const main = sleeps.find((s) => !s.isNap) ?? null;
      const hr = withHr ? await hrRange(db, main ? Math.min(main.start - 1800, from) : from, to) : [];
      const byDay = new Map(days.map((d) => [d.day, d]));
      const avg30: DayData['avg30'] = {};
      for (const k of AVG_KEYS) {
        const m = mean(history.map((h) => h[k]).filter((v): v is number => v !== null));
        if (m !== null) avg30[k] = m;
      }
      if (!alive) return;
      setData({
        day,
        metrics: byDay.get(day) ?? null,
        sleep: main,
        naps: sleeps.filter((s) => s.isNap),
        workouts,
        dismissed,
        week: weekKeys.map((k) => byDay.get(k) ?? null),
        weekKeys,
        avg30,
        hr,
        journal: completion(tracked, Object.keys(journal)).done,
        journalTotal: tracked.length,
      });
      setLoading(false);
    })().catch(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [day, version, mode, withHr]);

  return { data, loading };
}
