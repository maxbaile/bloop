import { useEffect, useState } from 'react';

import { mean } from '@/lib/analytics/stats';
import { zoneGroups } from '@/lib/analytics/strain-view';
import type { DayMetrics } from '@/lib/analytics/types';
import { addDays } from '@/lib/dates';
import { currentDb } from '@/lib/data/repo';
import { loadDays } from '@/lib/db/database';
import { useApp } from '@/lib/store';

const FIELDS = {
  zLow: (d: DayMetrics) => (d.strain !== null ? zoneGroups(d.zones).low : null),
  zHigh: (d: DayMetrics) => (d.strain !== null ? zoneGroups(d.zones).high : null),
  calories: (d: DayMetrics) => d.calories,
  maxHr: (d: DayMetrics) => d.maxHr,
  hrv: (d: DayMetrics) => d.hrv,
  restingHr: (d: DayMetrics) => d.restingHr,
  respRate: (d: DayMetrics) => d.respRate ?? null,
  sleepPerformance: (d: DayMetrics) => d.sleepPerformance,
};

/** 30-day averages before `day` of what the detail screens compare with (null: no data). */
export type Usual = Record<keyof typeof FIELDS, number | null>;

export function useUsual(day: string): Usual | null {
  const version = useApp((s) => s.dataVersion);
  const mode = useApp((s) => s.mode);
  const [usual, setUsual] = useState<Usual | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      const days = await loadDays(await currentDb(), addDays(day, -30), addDays(day, -1));
      const out = {} as Usual;
      for (const [k, f] of Object.entries(FIELDS) as [keyof Usual, (d: DayMetrics) => number | null][]) {
        out[k] = mean(days.map(f).filter((v): v is number => v !== null));
      }
      if (alive) setUsual(out);
    })().catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [day, version, mode]);

  return usual;
}
