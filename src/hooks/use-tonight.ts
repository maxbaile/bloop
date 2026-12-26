import { useEffect, useState } from 'react';

import { dayKey } from '@/lib/dates';
import { loadPlanDay, loadSleepHabits, type PlanDay, type SleepHabits } from '@/lib/data/plan-day';
import { currentDb } from '@/lib/data/repo';
import { useApp } from '@/lib/store';

/** Usual wake time and sleep efficiency (see loadSleepHabits). */
export function useSleepHabits(day: string): SleepHabits | null {
  const version = useApp((s) => s.dataVersion);
  const mode = useApp((s) => s.mode);
  const [habits, setHabits] = useState<SleepHabits | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      const h = await loadSleepHabits(await currentDb(), day);
      if (alive) setHabits(h);
    })().catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [day, version, mode]);

  return habits;
}

/** The day tonight is planned from (see loadPlanDay), re-read at midnight and noon. `now`: unix s. */
export function usePlanDay(now: number): PlanDay | null {
  const version = useApp((s) => s.dataVersion);
  const mode = useApp((s) => s.mode);
  const [plan, setPlan] = useState<PlanDay | null>(null);
  const d = new Date(now * 1000);
  const half = `${dayKey(d)} ${d.getHours() < 12 ? 'am' : 'pm'}`;

  useEffect(() => {
    let alive = true;
    (async () => {
      const p = await loadPlanDay(await currentDb());
      if (alive) setPlan(p);
    })().catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [half, version, mode]);

  return plan;
}
