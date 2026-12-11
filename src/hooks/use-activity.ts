import { useEffect, useState } from 'react';

import { effectiveMaxHr } from '@/lib/analytics/strain';
import type { HRSample, Workout } from '@/lib/analytics/types';
import { addDays } from '@/lib/dates';
import { observedPeak } from '@/lib/data/recompute';
import { currentDb } from '@/lib/data/repo';
import { hrRange, loadDays, loadDismissed, loadWorkouts } from '@/lib/db/database';
import { useApp } from '@/lib/store';

/** HR shown around an activity, before and after it. */
export const CONTEXT_S = 600;

export type ActivityData = {
  workout: Workout & { day: string };
  /** HR over the workout ± CONTEXT_S. */
  hr: HRSample[];
  /** The max HR its zones were computed against. */
  maxHr: number;
};

/**
 * One workout of `day`, listed or dismissed, found by its span: a recompute after an answer may
 * move its edges a little, so the best-overlapping one is taken when none starts at `start`.
 */
export function useActivity(day: string, start: number, end: number): { data: ActivityData | null; loading: boolean } {
  const version = useApp((s) => s.dataVersion);
  const mode = useApp((s) => s.mode);
  const profile = useApp((s) => s.profile);
  const [data, setData] = useState<ActivityData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    (async () => {
      const db = await currentDb();
      const [listed, dismissed, prior] = await Promise.all([
        loadWorkouts(db, day, day),
        loadDismissed(db, day, day),
        loadDays(db, addDays(day, -30), addDays(day, -1)),
      ]);
      const all = [...listed, ...dismissed];
      const overlap = (w: Workout) => Math.min(w.end, end) - Math.max(w.start, start);
      const workout =
        all.find((w) => w.start === start) ??
        all.filter((w) => overlap(w) > 0).sort((a, b) => overlap(b) - overlap(a))[0] ??
        null;
      const hr = workout ? await hrRange(db, workout.start - CONTEXT_S, workout.end + CONTEXT_S) : [];
      if (!alive) return;
      setData(workout ? { workout, hr, maxHr: effectiveMaxHr(profile, observedPeak(prior)) } : null);
      setLoading(false);
    })().catch(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [day, start, end, version, mode, profile]);

  return { data, loading };
}
