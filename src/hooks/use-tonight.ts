import { useEffect, useState } from 'react';

import { usualWake } from '@/lib/analytics/home-view';
import { mean } from '@/lib/analytics/stats';
import { addDays, dayKey } from '@/lib/dates';
import { loadPlanDay, type PlanDay } from '@/lib/data/plan-day';
import { currentDb } from '@/lib/data/repo';
import { loadSleeps } from '@/lib/db/database';
import { useApp } from '@/lib/store';

/** Usual wake time (minutes after midnight) and sleep efficiency (0–1) over the last 10 main nights. */
export function useSleepHabits(day: string): { wake: number | null; efficiency: number | null } | null {
  const version = useApp((s) => s.dataVersion);
  const mode = useApp((s) => s.mode);
  const [habits, setHabits] = useState<{ wake: number | null; efficiency: number | null } | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      const nights = (await loadSleeps(await currentDb(), addDays(day, -10), day)).filter((s) => !s.isNap);
      if (alive)
        setHabits({
          wake: usualWake(nights.map((n) => n.end)),
          efficiency: mean(nights.map((n) => n.efficiency)),
        });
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
